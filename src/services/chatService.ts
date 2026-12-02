import { randomUUID } from 'node:crypto';
import { HttpError, mysqlCode } from '../errors';
import { execute, query, withTransaction } from '../db/pool';
import { assertUsersExist } from './userService';

export type ChatType = 'direct' | 'group';
export type MemberRole = 'admin' | 'member';

export interface ChatSummary {
  id: string;
  type: ChatType;
  name: string | null;
  memberIds: string[];
  createdAt: string;
}

interface ChatRow {
  id: string;
  type: ChatType;
  name: string | null;
  created_at: Date;
}

interface MemberRow {
  chat_id: string;
  user_id: string;
}

const directKey = (a: string, b: string): string => [a, b].sort().join(':');

/** Loads member ids for the given chats in one query (avoids GROUP_CONCAT length limits). */
async function withMembers(chats: ChatRow[]): Promise<ChatSummary[]> {
  if (chats.length === 0) return [];
  const members = await query<MemberRow>(
    'SELECT chat_id, user_id FROM chat_members WHERE chat_id IN (?) ORDER BY joined_at, user_id',
    [chats.map((c) => c.id)],
  );
  const byChat = new Map<string, string[]>();
  for (const m of members) {
    const list = byChat.get(m.chat_id);
    if (list) list.push(m.user_id);
    else byChat.set(m.chat_id, [m.user_id]);
  }
  return chats.map((c) => ({
    id: c.id,
    type: c.type,
    name: c.name,
    memberIds: byChat.get(c.id) ?? [],
    createdAt: c.created_at.toISOString(),
  }));
}

/** Returns the existing 1:1 chat for the pair, or creates it. Race-safe via UNIQUE(direct_key). */
export async function createOrGetDirectChat(userAId: string, userBId: string): Promise<{ chatId: string; created: boolean }> {
  if (userAId === userBId) throw new HttpError(400, 'Cannot create a chat with yourself');
  await assertUsersExist([userAId, userBId]);
  const key = directKey(userAId, userBId);

  return withTransaction(async (conn) => {
    const chatId = randomUUID();
    try {
      await execute(
        `INSERT INTO chats (id, type, direct_key, created_by) VALUES (?, 'direct', ?, ?)`,
        [chatId, key, userAId],
        conn,
      );
      await execute(
        'INSERT INTO chat_members (chat_id, user_id) VALUES ?',
        [[[chatId, userAId], [chatId, userBId]]],
        conn,
      );
      return { chatId, created: true };
    } catch (err) {
      if (mysqlCode(err) !== 'ER_DUP_ENTRY') throw err;
      // Another request created it first -> return that one (FOR SHARE = current read, sees committed row).
      const existing = (await query<{ id: string }>('SELECT id FROM chats WHERE direct_key = ? FOR SHARE', [key], conn))[0];
      if (!existing) throw new HttpError(500, 'Failed to resolve chat');
      return { chatId: existing.id, created: false };
    }
  });
}

/** Throws 404 if the chat doesn't exist, 403 if the user isn't a member. */
export async function requireMember(chatId: string, userId: string): Promise<{ type: ChatType; role: MemberRole }> {
  const rows = await query<{ type: ChatType; role: MemberRole | null }>(
    `SELECT c.type, m.role
     FROM chats c LEFT JOIN chat_members m ON m.chat_id = c.id AND m.user_id = ?
     WHERE c.id = ?`,
    [userId, chatId],
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, 'Chat not found');
  if (!row.role) throw new HttpError(403, 'User is not a member of this chat');
  return { type: row.type, role: row.role };
}

export async function requireChat(chatId: string): Promise<void> {
  const rows = await query<{ id: string }>('SELECT id FROM chats WHERE id = ?', [chatId]);
  if (!rows[0]) throw new HttpError(404, 'Chat not found');
}

export async function getChatSummary(chatId: string): Promise<ChatSummary> {
  const rows = await query<ChatRow>('SELECT id, type, name, created_at FROM chats WHERE id = ?', [chatId]);
  const [summary] = await withMembers(rows);
  if (!summary) throw new HttpError(404, 'Chat not found');
  return summary;
}

export async function listUserChats(userId: string): Promise<ChatSummary[]> {
  const exists = await query<{ id: string }>('SELECT id FROM users WHERE id = ?', [userId]);
  if (!exists[0]) throw new HttpError(404, 'User not found');
  const rows = await query<ChatRow>(
    `SELECT c.id, c.type, c.name, c.created_at
     FROM chat_members m JOIN chats c ON c.id = m.chat_id
     WHERE m.user_id = ?
     ORDER BY c.created_at DESC, c.id`,
    [userId],
  );
  return withMembers(rows);
}

// ---------------- Bonus: group chats ----------------

export async function createGroupChat(name: string, creatorId: string, memberIds: string[]): Promise<ChatSummary> {
  const all = [...new Set([creatorId, ...memberIds])];
  if (all.length < 2) throw new HttpError(400, 'A group needs at least 2 distinct members');
  await assertUsersExist(all);

  const chatId = randomUUID();
  await withTransaction(async (conn) => {
    await execute(`INSERT INTO chats (id, type, name, created_by) VALUES (?, 'group', ?, ?)`, [chatId, name, creatorId], conn);
    await execute(
      'INSERT INTO chat_members (chat_id, user_id, role) VALUES ?',
      [all.map((u) => [chatId, u, u === creatorId ? 'admin' : 'member'])],
      conn,
    );
  });
  return getChatSummary(chatId);
}

export async function addGroupMember(chatId: string, requesterId: string, userId: string): Promise<ChatSummary> {
  const { type, role } = await requireMember(chatId, requesterId);
  if (type !== 'group') throw new HttpError(400, 'Members can only be added to group chats');
  if (role !== 'admin') throw new HttpError(403, 'Only group admins can add members');
  await assertUsersExist([userId]);
  await execute('INSERT IGNORE INTO chat_members (chat_id, user_id) VALUES (?, ?)', [chatId, userId]);
  return getChatSummary(chatId);
}

/** Admins can remove anyone; any member can remove themselves (leave). */
export async function removeGroupMember(chatId: string, requesterId: string, userId: string): Promise<ChatSummary | null> {
  const { type, role } = await requireMember(chatId, requesterId);
  if (type !== 'group') throw new HttpError(400, 'Members can only be removed from group chats');
  if (requesterId !== userId && role !== 'admin') throw new HttpError(403, 'Only group admins can remove other members');

  const remaining = await withTransaction(async (conn) => {
    const deleted = await execute('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?', [chatId, userId], conn);
    if (deleted.affectedRows === 0) throw new HttpError(404, 'User is not a member of this chat');

    const members = await query<{ user_id: string; role: MemberRole }>(
      'SELECT user_id, role FROM chat_members WHERE chat_id = ? ORDER BY joined_at, user_id FOR UPDATE',
      [chatId],
      conn,
    );
    // If the last admin left, promote the longest-standing member so the group stays manageable.
    const oldest = members[0];
    if (oldest && !members.some((m) => m.role === 'admin')) {
      await execute(`UPDATE chat_members SET role = 'admin' WHERE chat_id = ? AND user_id = ?`, [chatId, oldest.user_id], conn);
    }
    return members.length;
  });

  return remaining === 0 ? null : getChatSummary(chatId);
}
