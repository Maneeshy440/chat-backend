import { Router } from 'express';
import { asyncHandler } from '../http';
import * as s from '../schemas';
import * as chats from '../services/chatService';
import * as messages from '../services/messageService';

export const chatRouter = Router();

// 1. Create or get 1:1 chat
chatRouter.post('/create', asyncHandler(async (req, res) => {
  const { userAId, userBId } = s.createChatBody.parse(req.body);
  const { chatId, created } = await chats.createOrGetDirectChat(userAId, userBId);
  res.status(created ? 201 : 200).json({ chatId });
}));

// Bonus: group chats
chatRouter.post('/group', asyncHandler(async (req, res) => {
  const { name, creatorId, memberIds } = s.createGroupBody.parse(req.body);
  res.status(201).json(await chats.createGroupChat(name, creatorId, memberIds));
}));

chatRouter.post('/:chatId/members', asyncHandler(async (req, res) => {
  const { chatId } = s.chatParams.parse(req.params);
  const { requesterId, userId } = s.addMemberBody.parse(req.body);
  res.json(await chats.addGroupMember(chatId, requesterId, userId));
}));

chatRouter.delete('/:chatId/members/:userId', asyncHandler(async (req, res) => {
  const { chatId, userId } = s.chatMemberParams.parse(req.params);
  const { requesterId } = s.removeMemberQuery.parse(req.query);
  const chat = await chats.removeGroupMember(chatId, requesterId, userId);
  res.json(chat ?? { deleted: true });
}));

// 2. Send message
chatRouter.post('/:chatId/message/send', asyncHandler(async (req, res) => {
  const { chatId } = s.chatParams.parse(req.params);
  const { senderId, text } = s.sendMessageBody.parse(req.body);
  res.status(201).json(await messages.sendMessage(chatId, senderId, text));
}));

// 3. Get messages (oldest -> newest within the returned window)
chatRouter.get('/:chatId/messages', asyncHandler(async (req, res) => {
  const { chatId } = s.chatParams.parse(req.params);
  const { limit, before, userId } = s.getMessagesQuery.parse(req.query);
  res.json(await messages.getMessages(chatId, limit, before, userId));
}));

// 4. Mark message read
chatRouter.post('/:chatId/message/:messageId/read', asyncHandler(async (req, res) => {
  const { chatId, messageId } = s.chatMessageParams.parse(req.params);
  const { userId } = s.userIdBody.parse(req.body);
  res.json(await messages.markRead(chatId, messageId, userId));
}));

// 5. Update last seen message
chatRouter.post('/:chatId/lastseen', asyncHandler(async (req, res) => {
  const { chatId } = s.chatParams.parse(req.params);
  const { userId, messageId } = s.lastSeenBody.parse(req.body);
  res.json(await messages.updateLastSeen(chatId, userId, messageId));
}));

chatRouter.get('/:chatId/lastseen', asyncHandler(async (req, res) => {
  const { chatId } = s.chatParams.parse(req.params);
  res.json({ lastSeen: await messages.getLastSeen(chatId) });
}));

// Bonus: edit / delete message
chatRouter.patch('/:chatId/message/:messageId', asyncHandler(async (req, res) => {
  const { chatId, messageId } = s.chatMessageParams.parse(req.params);
  const { userId, text } = s.editMessageBody.parse(req.body);
  res.json(await messages.editMessage(chatId, messageId, userId, text));
}));

chatRouter.delete('/:chatId/message/:messageId', asyncHandler(async (req, res) => {
  const { chatId, messageId } = s.chatMessageParams.parse(req.params);
  const { userId } = s.userIdQuery.parse(req.query);
  res.json(await messages.deleteMessage(chatId, messageId, userId));
}));
