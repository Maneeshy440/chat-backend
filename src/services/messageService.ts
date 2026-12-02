import { FieldPath, FieldValue, Timestamp, type DocumentSnapshot } from 'firebase-admin/firestore';
import { firestore } from '../firebase';
import { HttpError } from '../errors';
import { requireChat, requireMember } from './chatService';

/**
 * Firestore layout
 *   chats/{chatId}/messages/{messageId}  -> MessageDoc  (readBy map = read receipts)
 *   chats/{chatId}/lastSeen/{userId}     -> LastSeenDoc
 */
interface MessageDoc {
  senderId: string;
  text: string;
  createdAt: Timestamp;
  editedAt: Timestamp | null;
  deleted: boolean;
  readBy: Record<string, Timestamp>;
}

interface LastSeenDoc {
  messageId: string;
  messageCreatedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  text: string | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  readBy: Record<string, string>;
}

export interface LastSeen {
  userId: string;
  messageId: string;
  updatedAt: string;
}

const messagesCol = (chatId: string) => firestore.collection('chats').doc(chatId).collection('messages');
const lastSeenCol = (chatId: string) => firestore.collection('chats').doc(chatId).collection('lastSeen');
const iso = (ts: Timestamp): string => ts.toDate().toISOString();

function toMessage(chatId: string, snap: DocumentSnapshot): Message {
  const data = snap.data() as MessageDoc | undefined;
  if (!data) throw new HttpError(404, 'Message not found');
  const readBy: Record<string, string> = {};
  for (const [uid, ts] of Object.entries(data.readBy ?? {})) readBy[uid] = iso(ts);
  return {
    id: snap.id,
    chatId,
    senderId: data.senderId,
    text: data.deleted ? null : data.text,
    createdAt: iso(data.createdAt),
    editedAt: data.editedAt ? iso(data.editedAt) : null,
    deleted: data.deleted,
    readBy,
  };
}

export async function sendMessage(chatId: string, senderId: string, text: string): Promise<Message> {
  await requireMember(chatId, senderId);
  const ref = messagesCol(chatId).doc();
  await ref.set({
    senderId,
    text,
    createdAt: FieldValue.serverTimestamp(), // server-side time => consistent ordering across clients
    editedAt: null,
    deleted: false,
    readBy: {},
  });
  return toMessage(chatId, await ref.get());
}

export async function getMessages(
  chatId: string,
  limit: number,
  before?: string,
  userId?: string,
): Promise<{ messages: Message[]; nextCursor: string | null }> {
  if (userId) await requireMember(chatId, userId);
  else await requireChat(chatId);

  // Newest-first for efficient "last N" paging; reversed below so output is oldest -> newest.
  let q = messagesCol(chatId)
    .orderBy('createdAt', 'desc')
    .orderBy(FieldPath.documentId(), 'desc')
    .limit(limit);

  if (before) {
    const cursor = await messagesCol(chatId).doc(before).get();
    if (!cursor.exists) throw new HttpError(400, 'Cursor message not found');
    q = q.startAfter(cursor);
  }

  const snap = await q.get();
  const messages = snap.docs.map((d) => toMessage(chatId, d)).reverse();
  const nextCursor = snap.size === limit ? (snap.docs[snap.docs.length - 1]?.id ?? null) : null;
  return { messages, nextCursor };
}

export async function markRead(
  chatId: string,
  messageId: string,
  userId: string,
): Promise<{ messageId: string; userId: string; alreadyRead: boolean; readAt: string | null }> {
  await requireMember(chatId, userId);
  const ref = messagesCol(chatId).doc(messageId);

  const changed = await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as MessageDoc | undefined;
    if (!data) throw new HttpError(404, 'Message not found');
    if (data.senderId === userId) throw new HttpError(400, 'Cannot mark your own message as read');
    if (data.readBy?.[userId]) return false; // idempotent: keep the first read time
    tx.update(ref, new FieldPath('readBy', userId), FieldValue.serverTimestamp());
    return true;
  });

  const after = (await ref.get()).data() as MessageDoc | undefined;
  const readAt = after?.readBy?.[userId];
  return { messageId, userId, alreadyRead: !changed, readAt: readAt ? iso(readAt) : null };
}

export async function updateLastSeen(chatId: string, userId: string, messageId: string): Promise<LastSeen> {
  await requireMember(chatId, userId);
  const msgSnap = await messagesCol(chatId).doc(messageId).get();
  const msg = msgSnap.data() as MessageDoc | undefined;
  if (!msg) throw new HttpError(404, 'Message not found');

  const ref = lastSeenCol(chatId).doc(userId);
  await firestore.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() as LastSeenDoc | undefined;
    // Only move the marker forward; late/out-of-order requests must not rewind it.
    if (current && current.messageCreatedAt.toMillis() > msg.createdAt.toMillis()) return;
    tx.set(ref, { messageId, messageCreatedAt: msg.createdAt, updatedAt: FieldValue.serverTimestamp() });
  });

  const final = (await ref.get()).data() as LastSeenDoc | undefined;
  if (!final) throw new HttpError(500, 'Failed to update last seen');
  return { userId, messageId: final.messageId, updatedAt: iso(final.updatedAt) };
}

export async function getLastSeen(chatId: string): Promise<LastSeen[]> {
  await requireChat(chatId);
  const snap = await lastSeenCol(chatId).get();
  return snap.docs.map((d) => {
    const data = d.data() as LastSeenDoc;
    return { userId: d.id, messageId: data.messageId, updatedAt: iso(data.updatedAt) };
  });
}

// ---------------- Bonus: edit / delete ----------------

async function mutateOwnMessage(
  chatId: string,
  messageId: string,
  userId: string,
  apply: (data: MessageDoc) => Record<string, unknown> | null,
): Promise<Message> {
  await requireMember(chatId, userId);
  const ref = messagesCol(chatId).doc(messageId);
  await firestore.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() as MessageDoc | undefined;
    if (!data) throw new HttpError(404, 'Message not found');
    if (data.senderId !== userId) throw new HttpError(403, 'You can only modify your own messages');
    const patch = apply(data);
    if (patch) tx.update(ref, patch);
  });
  return toMessage(chatId, await ref.get());
}

export function editMessage(chatId: string, messageId: string, userId: string, text: string): Promise<Message> {
  return mutateOwnMessage(chatId, messageId, userId, (data) => {
    if (data.deleted) throw new HttpError(409, 'Cannot edit a deleted message');
    return { text, editedAt: FieldValue.serverTimestamp() };
  });
}

/** Soft delete: keeps the doc so ordering/cursors/read receipts stay intact; content is wiped. */
export function deleteMessage(chatId: string, messageId: string, userId: string): Promise<Message> {
  return mutateOwnMessage(chatId, messageId, userId, (data) =>
    data.deleted ? null : { text: '', deleted: true, deletedAt: FieldValue.serverTimestamp() },
  );
}
