import { Router } from 'express';
import { asyncHandler } from '../http';
import * as s from '../schemas';
import { listUserChats } from '../services/chatService';
import { createUser, getUser } from '../services/userService';

export const userRouter = Router();

// Helper endpoints so the API can be exercised end-to-end without seeding SQL by hand.
userRouter.post('/users', asyncHandler(async (req, res) => {
  const { name } = s.createUserBody.parse(req.body);
  res.status(201).json(await createUser(name));
}));

userRouter.get('/users/:userId', asyncHandler(async (req, res) => {
  const { userId } = s.userParams.parse(req.params);
  res.json(await getUser(userId));
}));

// 6. List user chats
userRouter.get('/user/:userId/chats', asyncHandler(async (req, res) => {
  const { userId } = s.userParams.parse(req.params);
  res.json({ chats: await listUserChats(userId) });
}));
