import { describe, expect, it } from 'vitest';

process.env.DB_HOST ??= 'test';
process.env.DB_USER ??= 'test';
process.env.DB_PASSWORD ??= 'test';
process.env.DB_NAME ??= 'test';

const { withImeiLock, ImeiLockedError, getIdempotentResponse, saveIdempotentResponse } = await import('../cache.js');

describe('withImeiLock', () => {
  it('runs fn and releases the lock', async () => {
    const r1 = await withImeiLock('111111111111111', async () => 'first');
    expect(r1).toBe('first');
    const r2 = await withImeiLock('111111111111111', async () => 'second');
    expect(r2).toBe('second');
  });

  it('rejects concurrent lock on the same IMEI', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const holding = withImeiLock('222222222222222', async () => {
      await gate;
      return 'held';
    });
    await new Promise((r) => setTimeout(r, 10));
    await expect(withImeiLock('222222222222222', async () => 'nope')).rejects.toBeInstanceOf(ImeiLockedError);
    release();
    await expect(holding).resolves.toBe('held');
  });

  it('locks multiple IMEIs in sorted order and releases all', async () => {
    const r = await withImeiLock(['999999999999999', '333333333333333'], async () => 'both');
    expect(r).toBe('both');
    const again = await withImeiLock(['333333333333333', '999999999999999'], async () => 'again');
    expect(again).toBe('again');
  });
});

describe('idempotency store', () => {
  it('replays a stored response within TTL', async () => {
    await saveIdempotentResponse('k1', 201, { roNumber: 'RO-2026-000001' });
    const cached = await getIdempotentResponse('k1');
    expect(cached?.status).toBe(201);
    expect((cached?.body as { roNumber: string }).roNumber).toBe('RO-2026-000001');
  });

  it('returns null for unknown keys', async () => {
    expect(await getIdempotentResponse('missing')).toBeNull();
  });
});
