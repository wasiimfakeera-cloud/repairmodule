/**
 * SLA scanner — recomputes sla_state for open ROs every SLA_SCAN_MS (Architecture §7).
 * Clock pauses in QUOTE_SENT / AWAITING_CUSTOMER_PICKUP (PRD §4) — those stay at their last color.
 * Also expires quotes past validity.
 */
import { getPool, sql } from '../db/pool.js';
import { logger } from '../logger.js';
import { config } from '../config.js';

export async function scanOnce(): Promise<void> {
  const pool = await getPool();
  // amber threshold per policy amber_pct (default 70%) of the capture→due window
  await pool.request().query(`
    UPDATE ro SET sla_state =
      CASE
        WHEN SYSUTCDATETIME() > ro.sla_due_at THEN 'RED'
        WHEN DATEDIFF(second, ro.created_at, SYSUTCDATETIME()) >=
             DATEDIFF(second, ro.created_at, ro.sla_due_at) * ISNULL(p.amber_pct, 70) / 100 THEN 'AMBER'
        ELSE 'GREEN'
      END
    FROM rms.Repair_Order ro
    LEFT JOIN rms.Sla_Policy p ON p.workflow_type = ro.workflow_type AND p.supplier_id IS NULL
    WHERE ro.status NOT IN ('REPAIR_CLOSED', 'QUOTE_SENT', 'AWAITING_CUSTOMER_PICKUP')
      AND ro.sla_due_at IS NOT NULL`);

  const expired = await pool.request().query(`
    UPDATE rms.Quote SET status = 'EXPIRED'
    OUTPUT INSERTED.quote_number
    WHERE status = 'SENT' AND valid_until < CAST(SYSUTCDATETIME() AS DATE)`);
  if (expired.recordset.length) {
    logger.info({ quotes: expired.recordset.map((q: { quote_number: string }) => q.quote_number) }, 'quotes expired');
  }
}

let timer: NodeJS.Timeout | null = null;

export function startSlaScanner(): void {
  if (timer) return;
  const tick = async (): Promise<void> => {
    try {
      await scanOnce();
    } catch (err) {
      logger.error({ err }, 'sla scan failed');
    }
    timer = setTimeout(tick, config.slaScanMs);
  };
  timer = setTimeout(tick, 10_000);
  logger.info({ scanMs: config.slaScanMs }, 'sla scanner started');
}
