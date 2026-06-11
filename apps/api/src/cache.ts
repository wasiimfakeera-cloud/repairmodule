/**
 * Pluggable lock + idempotency providers — CLAUDE.md rules 4 & 6.
 * memory: single-process dev/UAT (see ASSUMPTIONS.md); redis: ioredis when REDIS_URL set.
 */
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { config } from './config.js';

export interface KvStore {
  /** SET key value NX PX ttl — returns true if acquired. */
  setNx(key: string, value: string, ttlMs: number): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  /** Delete only if value matches (token release). */
  delIfMatch(key: string, value: string): Promise<void>;
}

class MemoryStore implements KvStore {
  private map = new Map<string, { value: string; expires: number }>();

  private sweep(key: string): void {
    const e = this.map.get(key);
    if (e && e.expires < Date.now()) this.map.delete(key);
  }
  async setNx(key: string, value: string, ttlMs: number): Promise<boolean> {
    this.sweep(key);
    if (this.map.has(key)) return false;
    this.map.set(key, { value, expires: Date.now() + ttlMs });
    return true;
  }
  async get(key: string): Promise<string | null> {
    this.sweep(key);
    return this.map.get(key)?.value ?? null;
  }
  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.map.set(key, { value, expires: Date.now() + ttlMs });
  }
  async delIfMatch(key: string, value: string): Promise<void> {
    this.sweep(key);
    if (this.map.get(key)?.value === value) this.map.delete(key);
  }
}

class RedisStore implements KvStore {
  constructor(private redis: Redis) {}
  async setNx(key: string, value: string, ttlMs: number): Promise<boolean> {
    const res = await this.redis.set(key, value, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }
  async get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }
  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.redis.set(key, value, 'PX', ttlMs);
  }
  async delIfMatch(key: string, value: string): Promise<void> {
    // atomic compare-and-delete
    await this.redis.eval(
      `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
      1,
      key,
      value,
    );
  }
}

let store: KvStore | null = null;
export function getStore(): KvStore {
  if (!store) {
    store =
      config.cacheMode === 'redis' && config.redisUrl
        ? new RedisStore(new Redis(config.redisUrl))
        : new MemoryStore();
  }
  return store;
}

export class ImeiLockedError extends Error {
  constructor(public imei: string) {
    super(`IMEI ${imei} is locked by another operation`);
  }
}

/**
 * Acquire locks for one or more IMEIs (sorted to prevent deadlock — Architecture §5),
 * run fn, always release. Throws ImeiLockedError if any lock is contended.
 */
export async function withImeiLock<T>(imeis: string | string[], fn: () => Promise<T>): Promise<T> {
  const keys = [...new Set(Array.isArray(imeis) ? imeis : [imeis])].sort();
  const token = randomUUID();
  const kv = getStore();
  const acquired: string[] = [];
  try {
    for (const imei of keys) {
      const ok = await kv.setNx(`lock:imei:${imei}`, token, 30_000);
      if (!ok) throw new ImeiLockedError(imei);
      acquired.push(imei);
    }
    return await fn();
  } finally {
    for (const imei of acquired) {
      await kv.delIfMatch(`lock:imei:${imei}`, token);
    }
  }
}

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export async function getIdempotentResponse(key: string): Promise<{ status: number; body: unknown } | null> {
  const raw = await getStore().get(`idem:${key}`);
  return raw ? (JSON.parse(raw) as { status: number; body: unknown }) : null;
}

export async function saveIdempotentResponse(key: string, status: number, body: unknown): Promise<void> {
  await getStore().set(`idem:${key}`, JSON.stringify({ status, body }), IDEMPOTENCY_TTL_MS);
}
