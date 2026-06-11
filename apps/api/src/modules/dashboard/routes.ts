import { Router } from 'express';
import { getPool } from '../../db/pool.js';

export const dashboardRouter = Router();

dashboardRouter.get('/dashboard/summary', async (_req, res) => {
  const pool = await getPool();
  const [counts, funnel, aging] = await Promise.all([
    pool.request().query(`
      SELECT
        SUM(CASE WHEN status <> 'REPAIR_CLOSED' THEN 1 ELSE 0 END) AS open_count,
        SUM(CASE WHEN status <> 'REPAIR_CLOSED' AND sla_state = 'AMBER' THEN 1 ELSE 0 END) AS amber_count,
        SUM(CASE WHEN status <> 'REPAIR_CLOSED' AND sla_state = 'RED' THEN 1 ELSE 0 END) AS red_count,
        AVG(CASE WHEN closed_at IS NOT NULL THEN DATEDIFF(day, created_at, closed_at) END) AS avg_repair_days
      FROM rms.Repair_Order`),
    pool.request().query(`
      SELECT status, COUNT(*) AS n FROM rms.Repair_Order
      WHERE status <> 'REPAIR_CLOSED' GROUP BY status`),
    pool.request().query(`
      SELECT CASE
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 3 THEN '0-3'
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 7 THEN '4-7'
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 14 THEN '8-14'
          ELSE '15+' END AS bucket, COUNT(*) AS n
      FROM rms.Repair_Order WHERE status <> 'REPAIR_CLOSED'
      GROUP BY CASE
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 3 THEN '0-3'
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 7 THEN '4-7'
          WHEN DATEDIFF(day, created_at, SYSUTCDATETIME()) <= 14 THEN '8-14'
          ELSE '15+' END`),
  ]);
  res.json({
    kpis: counts.recordset[0],
    funnel: funnel.recordset,
    aging: aging.recordset,
  });
});
