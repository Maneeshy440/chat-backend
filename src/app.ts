import express, { type Express } from 'express';
import { errorHandler } from './http';
import { chatRouter } from './routes/chat';
import { userRouter } from './routes/user';

export function createApp(): Express {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/chat', chatRouter);
  app.use('/', userRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });
  app.use(errorHandler);
  return app;
}
