/** RFC 7807 problem+json error handling with stable codes — Architecture §5. */
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ImeiLockedError } from '../cache.js';
import { logger } from '../logger.js';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public title: string,
    public detail?: string,
  ) {
    super(detail ?? title);
  }
}

export function problem(res: Response, status: number, code: string, title: string, detail?: string): void {
  res
    .status(status)
    .type('application/problem+json')
    .json({ type: 'about:blank', status, code, title, detail });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    problem(res, err.status, err.code, err.title, err.detail);
    return;
  }
  if (err instanceof ZodError) {
    problem(res, 400, 'VALIDATION_FAILED', 'Request validation failed', JSON.stringify(err.flatten().fieldErrors));
    return;
  }
  if (err instanceof ImeiLockedError) {
    problem(res, 409, 'IMEI_LOCKED', 'Device is locked by another operation', err.message);
    return;
  }
  logger.error({ err }, 'unhandled error');
  problem(res, 500, 'INTERNAL', 'Internal server error');
}
