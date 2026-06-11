/**
 * Transactional outbox dispatcher — Architecture §3.
 * Polls undispatched events (READPAST to skip locked rows), publishes to
 * in-process consumers, marks dispatched. At-least-once; consumers idempotent.
 */
import { getPool, sql } from '../db/pool.js';
import { logger } from '../logger.js';
import { config } from '../config.js';
import { handleNotificationEvent } from '../modules/notification/consumer.js';
import { getPosAdapter } from '../adapters/index.js';

interface OutboxRow {
  event_id: number;
  event_uuid: string;
  event_type: string;
  payload_json: string;
}

type Consumer = (eventType: string, payload: Record<string, unknown>) => Promise<void>;

const consumers: Consumer[] = [
  // notification module — renders + logs Note_xx
  async (type, payload) => handleNotificationEvent(type, payload),
  // POS sync — emit stock movement calls for exchange/stock events
  async (type, payload) => {
    if (type === 'StockMovementPosted' || type === 'ExchangeCompleted') {
      await getPosAdapter().postStockMovement({
        imei: String(payload.roNumber ?? ''),
        movement: type,
        reference: String(payload.roNumber ?? payload.repairOrderId ?? ''),
      });
    }
  },
];

export async function drainOutboxOnce(): Promise<number> {
  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT TOP 20 event_id, event_uuid, event_type, payload_json
    FROM rms.Event_Outbox WITH (READPAST, UPDLOCK, ROWLOCK)
    WHERE dispatched_at IS NULL ORDER BY event_id ASC`);
  const rows = res.recordset as OutboxRow[];
  for (const row of rows) {
    const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    for (const consume of consumers) {
      try {
        await consume(row.event_type, payload);
      } catch (err) {
        logger.error({ err, eventId: row.event_id, type: row.event_type }, 'outbox consumer failed');
      }
    }
    const upd = pool.request();
    upd.input('id', sql.BigInt, row.event_id);
    await upd.query('UPDATE rms.Event_Outbox SET dispatched_at = SYSUTCDATETIME() WHERE event_id = @id');
  }
  return rows.length;
}

let timer: NodeJS.Timeout | null = null;

export function startOutboxWorker(): void {
  if (timer) return;
  const tick = async (): Promise<void> => {
    try {
      let n = await drainOutboxOnce();
      while (n > 0) n = await drainOutboxOnce();
    } catch (err) {
      logger.error({ err }, 'outbox poll failed');
    }
    timer = setTimeout(tick, config.outboxPollMs);
  };
  timer = setTimeout(tick, config.outboxPollMs);
  logger.info({ pollMs: config.outboxPollMs }, 'outbox worker started');
}

export function stopOutboxWorker(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
