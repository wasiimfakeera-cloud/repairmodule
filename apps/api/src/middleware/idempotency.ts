/** Idempotency-Key replay protection on all mutating endpoints — CLAUDE.md rule 6. */
import type { NextFunction, Request, Response } from 'express';
import { getIdempotentResponse, saveIdempotentResponse } from '../cache.js';

export async function idempotency(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const key = req.header('Idempotency-Key');
  if (!key) {
    next();
    return;
  }
  const scoped = `${req.user?.userId ?? 'anon'}:${req.method}:${req.path}:${key}`;
  const cached = await getIdempotentResponse(scoped);
  if (cached) {
    res.setHeader('Idempotency-Replayed', 'true');
    res.status(cached.status).json(cached.body);
    return;
  }
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 500) {
      void saveIdempotentResponse(scoped, res.statusCode, body);
    }
    return originalJson(body);
  };
  next();
}
