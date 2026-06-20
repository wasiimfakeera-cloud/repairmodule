/**
 * Transactional outbox dispatcher — Architecture §3.
 * Polls undispatched events (READPAST to skip locked rows), publishes to
 * in-process consumers, marks dispatched. At-least-once; consumers idempotent.
 */
import { getPool } from '../db/pool.js';
import { logger } from '../logger.js';
import { config } from '../config.js';
import { handleNotificationEvent, handleOpsNotificationEvent } from '../modules/notification/consumer.js';
import { getPosAdapter } from '../adapters/index.js';

interface OutboxRow {
  event_id: number;
  event_uuid: string;
  event_type: string;
  payload_json: string;
}

type Consumer = (eventType: string, payload: Record<string, unknown>) => Promise<void>;

const consumers: Consumer[] = [
  // notification module — renders + logs Note_xx (customer-facing)
  async (type, payload) => handleNotificationEvent(type, payload),
  // ops notifications — admins (capture / dispatch-to-HO / close) + showroom returns
  async (type, payload) => handleOpsNotificationEvent(type, payload),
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
  // Atomically CLAIM up to 20 undispatched events in a single statement: stamp
  // dispatched_at and OUTPUT the claimed rows. This makes claiming exclusive even
  // if more than one worker/process polls concurrently — each event is handled
  // exactly once, eliminating duplicate notifications (READPAST skips locked rows).
  const res = await pool.request().query(`
    UPDATE TOP (20) rms.Event_Outbox WITH (READPAST)
      SET dispatched_at = SYSUTCDATETIME()
      OUTPUT INSERTED.event_id, INSERTED.event_uuid, INSERTED.event_type, INSERTED.payload_json
    WHERE dispatched_at IS NULL`);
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
