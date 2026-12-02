import { z } from 'zod';

export const uuid = z.string().uuid();
/** Firestore auto-ids are alphanumeric; reject anything with slashes etc. */
export const messageId = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, 'Invalid message id');
const text = z.string().trim().min(1, 'text must not be empty').max(4000);

export const createUserBody = z.object({ name: z.string().trim().min(1).max(100) });

export const createChatBody = z.object({ userAId: uuid, userBId: uuid });

export const createGroupBody = z.object({
  name: z.string().trim().min(1).max(100),
  creatorId: uuid,
  memberIds: z.array(uuid).min(1).max(255),
});

export const addMemberBody = z.object({ requesterId: uuid, userId: uuid });
export const removeMemberQuery = z.object({ requesterId: uuid });

export const chatParams = z.object({ chatId: uuid });
export const chatMemberParams = z.object({ chatId: uuid, userId: uuid });
export const chatMessageParams = z.object({ chatId: uuid, messageId });
export const userParams = z.object({ userId: uuid });

export const sendMessageBody = z.object({ senderId: uuid, text });
export const editMessageBody = z.object({ userId: uuid, text });
export const userIdBody = z.object({ userId: uuid });
export const userIdQuery = z.object({ userId: uuid });
export const lastSeenBody = z.object({ userId: uuid, messageId });

export const getMessagesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Cursor: id of the oldest message from the previous page. */
  before: messageId.optional(),
  /** Optional: if provided, membership is verified. */
  userId: uuid.optional(),
});
