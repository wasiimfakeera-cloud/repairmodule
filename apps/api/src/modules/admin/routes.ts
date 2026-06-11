/** Admin masters: users, SLA policies, holiday calendar. Audit explorer + reports. */
import { Router } from 'express';
import { z } from 'zod';
import argon2 from 'argon2';
import { requireRole } from '../../middleware/auth.js';
import { getPool, sql } from '../../db/pool.js';

export const adminRouter = Router();

adminRouter.get('/admin/users', requireRole('ADMIN', 'AUDITOR'), async (_req, res) => {
  const pool = await getPool();
  const rows = await pool.request().query(`
    SELECT u.app_user_id, u.username, u.full_name, u.email, u.active, u.store_id, u.repair_center_id,
           (SELECT r.role_code + ',' FROM rms.User_Role r WHERE r.app_user_id = u.app_user_id FOR XML PATH('')) AS roles
    FROM rms.App_User u ORDER BY u.username`);
  res.json({
    items: rows.recordset.map((u: { roles: string | null }) => ({ ...u, roles: (u.roles ?? '').split(',').filter(Boolean) })),
  });
});

const UserSchema = z.object({
  username: z.string().min(2).max(60),
  fullName: z.string().min(2).max(160),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(['STORE_AGENT', 'CX_AGENT', 'WAREHOUSE_MANAGER', 'REPAIR_CENTER_STAFF', 'ADMIN', 'AUDITOR']),
});

adminRouter.post('/admin/users', requireRole('ADMIN'), async (req, res) => {
  const u = UserSchema.parse(req.body);
  const hash = await argon2.hash(u.password, { type: argon2.argon2id });
  const pool = await getPool();
  const r = pool.request();
  r.input('u', sql.VarChar(60), u.username);
  r.input('n', sql.NVarChar(160), u.fullName);
  r.input('e', sql.NVarChar(160), u.email);
  r.input('h', sql.VarChar(200), hash);
  r.input('role', sql.VarChar(30), u.role);
  const ins = await r.query(`
    INSERT INTO rms.App_User (username, full_name, email, password_hash) OUTPUT INSERTED.app_user_id VALUES (@u, @n, @e, @h);`);
  const userId = ins.recordset[0].app_user_id;
  const rr = pool.request();
  rr.input('id', sql.BigInt, userId);
  rr.input('role', sql.VarChar(30), u.role);
  await rr.query('INSERT INTO rms.User_Role (app_user_id, role_code) VALUES (@id, @role)');
  const audit = pool.request();
  audit.input('actor', sql.BigInt, req.user!.userId);
  audit.input('entity', sql.BigInt, userId);
  audit.input('after', sql.NVarChar(sql.MAX), JSON.stringify({ username: u.username, role: u.role }));
  await audit.query(`
    INSERT INTO rms.Audit_Event (actor_user_id, action, entity_type, entity_id, after_json)
    VALUES (@actor, 'ROLE_GRANT', 'App_User', @entity, @after)`);
  res.status(201).json({ userId });
});

adminRouter.get('/admin/sla-policies', async (_req, res) => {
  const pool = await getPool();
  const rows = await pool.request().query('SELECT * FROM rms.Sla_Policy ORDER BY workflow_type');
  res.json({ items: rows.recordset });
});

adminRouter.put('/admin/sla-policies/:id', requireRole('ADMIN'), async (req, res) => {
  const body = z.object({ targetBusinessDays: z.number().int().positive().max(60), amberPct: z.number().int().min(10).max(100) }).parse(req.body);
  const pool = await getPool();
  const r = pool.request();
  r.input('id', sql.BigInt, Number(req.params.id));
  r.input('days', sql.Int, body.targetBusinessDays);
  r.input('pct', sql.Int, body.amberPct);
  await r.query('UPDATE rms.Sla_Policy SET target_business_days = @days, amber_pct = @pct WHERE sla_policy_id = @id');
  res.json({ updated: true });
});

adminRouter.get('/admin/holidays', async (_req, res) => {
  const pool = await getPool();
  const rows = await pool.request().query('SELECT holiday_date, name FROM rms.Holiday_Calendar ORDER BY holiday_date');
  res.json({ items: rows.recordset });
});

adminRouter.post('/admin/holidays', requireRole('ADMIN'), async (req, res) => {
  const body = z.object({ date: z.string().date(), name: z.string().min(2).max(120) }).parse(req.body);
  const pool = await getPool();
  const r = pool.request();
  r.input('d', sql.Date, body.date);
  r.input('n', sql.NVarChar(120), body.name);
  await r.query('INSERT INTO rms.Holiday_Calendar (holiday_date, name) VALUES (@d, @n)');
  res.status(201).json({ created: true });
});

// ── Audit explorer ──────────────────────────────────────────
adminRouter.get('/audit-events', requireRole('ADMIN', 'AUDITOR'), async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  r.input('limit', sql.Int, Math.min(Number(req.query.limit ?? 200), 500));
  const where = req.query.action ? 'WHERE a.action = @action' : '';
  if (req.query.action) r.input('action', sql.VarChar(60), String(req.query.action));
  const rows = await r.query(`
    SELECT TOP (@limit) a.audit_id, a.action, a.entity_type, a.entity_id, a.before_json, a.after_json, a.occurred_at,
           u.username AS actor
    FROM rms.Audit_Event a JOIN rms.App_User u ON u.app_user_id = a.actor_user_id
    ${where} ORDER BY a.audit_id DESC`);
  res.json({ items: rows.recordset });
});

// ── Reports (PRD §8) ────────────────────────────────────────
adminRouter.get('/reports', async (_req, res) => {
  const pool = await getPool();
  const [bySupplier, mix, costs, loanUtil] = await Promise.all([
    pool.request().query(`
      SELECT s.name AS supplier, COUNT(*) AS total,
             AVG(CASE WHEN ro.closed_at IS NOT NULL THEN DATEDIFF(day, ro.created_at, ro.closed_at) END) AS avg_days,
             SUM(CASE WHEN ro.status IN ('EXCHANGE_PROPOSED','EXCHANGE_APPROVED','EXCHANGE_COMPLETED') THEN 1 ELSE 0 END) AS exchanges,
             SUM(CASE WHEN ro.workflow_type = 'OBF' THEN 1 ELSE 0 END) AS obf_count
      FROM rms.Repair_Order ro
      JOIN rms.Device_Master d ON d.device_id = ro.device_id
      LEFT JOIN rms.Supplier s ON s.supplier_id = d.supplier_id
      GROUP BY s.name`),
    pool.request().query(`SELECT workflow_type, COUNT(*) AS n FROM rms.Repair_Order GROUP BY workflow_type`),
    pool.request().query(`
      SELECT ISNULL(SUM(cn.amount_cents), 0) AS credit_note_cents, COUNT(*) AS credit_notes FROM rms.Credit_Note cn`),
    pool.request().query(`
      SELECT pool_status, COUNT(*) AS n FROM rms.Loan_Pool_Device GROUP BY pool_status`),
  ]);
  res.json({
    supplierPerformance: bySupplier.recordset,
    workflowMix: mix.recordset,
    costImpact: costs.recordset[0],
    loanUtilization: loanUtil.recordset,
  });
});
