import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@rms/shared';
import { loadKeys } from '../auth/keys.js';
import { ApiError } from './error.js';

export interface AuthUser {
  userId: number;
  username: string;
  fullName: string;
  roles: Role[];
  storeId: number | null;
  repairCenterId: number | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw new ApiError(401, 'AUTH_INVALID', 'Missing bearer token');
  }
  try {
    const { publicKey } = loadKeys();
    const claims = jwt.verify(header.slice(7), publicKey, { algorithms: ['RS256'] }) as jwt.JwtPayload;
    req.user = {
      userId: Number(claims.sub),
      username: String(claims['username']),
      fullName: String(claims['fullName']),
      roles: (claims['roles'] ?? []) as Role[],
      storeId: (claims['storeId'] as number | null) ?? null,
      repairCenterId: (claims['repairCenterId'] as number | null) ?? null,
    };
    next();
  } catch {
    throw new ApiError(401, 'AUTH_INVALID', 'Invalid or expired token');
  }
}

/** RBAC gate — ADMIN passes everything; AUDITOR is read-only (enforced in mutateGuard). */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) throw new ApiError(401, 'AUTH_INVALID', 'Not authenticated');
    if (user.roles.includes('ADMIN') || roles.some((r) => user.roles.includes(r))) {
      next();
      return;
    }
    throw new ApiError(403, 'ROLE_FORBIDDEN', 'Role not permitted for this action');
  };
}

/** Blocks all mutations for AUDITOR regardless of other roles — CLAUDE.md rule 8. */
export function auditorReadOnly(req: Request, _res: Response, next: NextFunction): void {
  if (req.method !== 'GET' && req.user?.roles.length === 1 && req.user.roles[0] === 'AUDITOR') {
    throw new ApiError(403, 'ROLE_FORBIDDEN', 'Auditor is strictly read-only');
  }
  next();
}
