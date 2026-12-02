import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { HttpError, mysqlCode } from './errors';

/** Forwards rejected promises to Express' error middleware (Express 4 doesn't do it natively). */
export const asyncHandler =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Validation failed', details: err.issues });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const code = mysqlCode(err);
  if (code === 'ER_NO_REFERENCED_ROW_2') {
    res.status(404).json({ error: 'Referenced resource not found' });
    return;
  }
  if (code === 'ER_DUP_ENTRY') {
    res.status(409).json({ error: 'Resource already exists' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
};
