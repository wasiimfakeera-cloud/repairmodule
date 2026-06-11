import { Router } from 'express';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { LoginSchema } from '@rms/shared';
import type { Role } from '@rms/shared';
import { getPool, sql } from '../../db/pool.js';
import { loadKeys } from '../../auth/keys.js';
import { config } from '../../config.js';
import { ApiError } from '../../middleware/error.js';
import { getStore } from '../../cache.js';
import { randomUUID } from 'node:crypto';

export const authRouter = Router();

interface UserRow {
  app_user_id: number;
  username: string;
  full_name: string;
  email: string;
  password_hash: string;
  store_id: number | null;
  repair_center_id: number | null;
  active: boolean;
}

async function loadUser(username: string): Promise<{ user: UserRow; roles: Role[] } | null> {
  const pool = await getPool();
  const req = pool.request();
  req.input('username', sql.VarChar(60), username);
  const res = await req.query('SELECT * FROM rms.App_User WHERE username = @username AND active = 1');
  const user = res.recordset[0] as UserRow | undefined;
  if (!user) return null;
  const rolesReq = pool.request();
  rolesReq.input('id', sql.BigInt, user.app_user_id);
  const rolesRes = await rolesReq.query('SELECT role_code FROM rms.User_Role WHERE app_user_id = @id');
  return { user, roles: rolesRes.recordset.map((r: { role_code: Role }) => r.role_code) };
}

function signTokens(user: UserRow, roles: Role[]): { accessToken: string; refreshToken: string } {
  const { privateKey } = loadKeys();
  const claims = {
    username: user.username,
    fullName: user.full_name,
    roles,
    storeId: user.store_id,
    repairCenterId: user.repair_center_id,
  };
  const accessToken = jwt.sign(claims, privateKey, {
    algorithm: 'RS256',
    subject: String(user.app_user_id),
    expiresIn: config.jwt.accessTtl as jwt.SignOptions['expiresIn'],
  });
  const refreshToken = jwt.sign({ ...claims, typ: 'refresh', jti: randomUUID() }, privateKey, {
    algorithm: 'RS256',
    subject: String(user.app_user_id),
    expiresIn: config.jwt.refreshTtl as jwt.SignOptions['expiresIn'],
  });
  return { accessToken, refreshToken };
}

authRouter.post('/login', async (req, res) => {
  const { username, password } = LoginSchema.parse(req.body);
  const found = await loadUser(username);
  if (!found || !(await argon2.verify(found.user.password_hash, password))) {
    throw new ApiError(401, 'AUTH_INVALID', 'Invalid username or password');
  }
  const tokens = signTokens(found.user, found.roles);
  res.json({
    ...tokens,
    user: {
      userId: found.user.app_user_id,
      username: found.user.username,
      fullName: found.user.full_name,
      roles: found.roles,
      storeId: found.user.store_id,
      repairCenterId: found.user.repair_center_id,
    },
  });
});

authRouter.post('/refresh', async (req, res) => {
  const token = String(req.body?.refreshToken ?? '');
  const { publicKey } = loadKeys();
  let claims: jwt.JwtPayload;
  try {
    claims = jwt.verify(token, publicKey, { algorithms: ['RS256'] }) as jwt.JwtPayload;
  } catch {
    throw new ApiError(401, 'AUTH_INVALID', 'Invalid refresh token');
  }
  if (claims['typ'] !== 'refresh' || !claims.jti) throw new ApiError(401, 'AUTH_INVALID', 'Not a refresh token');
  // rotation: refuse reuse of a rotated token
  const used = await getStore().get(`refresh:used:${claims.jti}`);
  if (used) throw new ApiError(401, 'AUTH_INVALID', 'Refresh token already used');
  await getStore().set(`refresh:used:${claims.jti}`, '1', 7 * 24 * 60 * 60 * 1000);
  const found = await loadUser(String(claims['username']));
  if (!found) throw new ApiError(401, 'AUTH_INVALID', 'User no longer active');
  res.json(signTokens(found.user, found.roles));
});

authRouter.post('/logout', async (req, res) => {
  const token = String(req.body?.refreshToken ?? '');
  try {
    const { publicKey } = loadKeys();
    const claims = jwt.verify(token, publicKey, { algorithms: ['RS256'] }) as jwt.JwtPayload;
    if (claims.jti) await getStore().set(`refresh:used:${claims.jti}`, '1', 7 * 24 * 60 * 60 * 1000);
  } catch {
    // ignore — logout is best-effort
  }
  res.status(204).end();
});
