/** Notification admin: log viewer, resend (audited), template editor with versioning + placeholder validation. */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { getPool, sql } from '../../db/pool.js';

export const notificationRouter = Router();

const ALLOWED_PLACEHOLDERS = new Set(['customerName', 'roNumber', 'device', 'store', 'status', 'comment']);

notificationRouter.get('/notifications', async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  r.input('limit', sql.Int, Math.min(Number(req.query.limit ?? 100), 500));
  const rows = await r.query(`
    SELECT TOP (@limit) n.notification_id, n.repair_order_id, n.note_code, n.channel, n.recipient, n.cc_recipient,
           n.status, n.rendered_body, n.error_detail, n.attempted_at, ro.ro_number
    FROM rms.Notification_Log n
    LEFT JOIN rms.Repair_Order ro ON ro.repair_order_id = n.repair_order_id
    ORDER BY n.notification_id DESC`);
  res.json({ items: rows.recordset });
});

/** Resend: re-emit the domain event through the outbox; the attempt is audited. */
notificationRouter.post('/notifications/:id/resend', requireRole('CX_AGENT'), async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  r.input('id', sql.BigInt, Number(req.params.id));
  const orig = (await r.query('SELECT repair_order_id, note_code FROM rms.Notification_Log WHERE notification_id = @id')).recordset[0];
  if (!orig?.repair_order_id) throw new ApiError(404, 'NOT_FOUND', 'Notification not found');
  const ob = pool.request();
  ob.input('payload', sql.NVarChar(sql.MAX), JSON.stringify({ repairOrderId: orig.repair_order_id, noteCode: orig.note_code, resend: true }));
  await ob.query(`INSERT INTO rms.Event_Outbox (event_type, payload_json) VALUES ('NotificationResend', @payload)`);
  const audit = pool.request();
  audit.input('actor', sql.BigInt, req.user!.userId);
  audit.input('entity', sql.BigInt, Number(req.params.id));
  audit.input('after', sql.NVarChar(sql.MAX), JSON.stringify({ noteCode: orig.note_code }));
  await audit.query(`
    INSERT INTO rms.Audit_Event (actor_user_id, action, entity_type, entity_id, after_json)
    VALUES (@actor, 'NOTIFICATION_RESEND', 'Notification_Log', @entity, @after)`);
  res.status(202).json({ queued: true });
});

notificationRouter.get('/templates', async (_req, res) => {
  const pool = await getPool();
  const rows = await pool.request().query(`
    SELECT template_id, note_code, audience, channel, language, version, subject, body, active
    FROM rms.Notification_Template ORDER BY note_code, audience, channel, version DESC`);
  res.json({ items: rows.recordset });
});

const TemplateSchema = z.object({
  noteCode: z.string().regex(/^NOTE_0[1-6]$/),
  audience: z.enum(['INDIVIDUAL', 'CORPORATE']),
  channel: z.enum(['SMS', 'EMAIL']),
  language: z.enum(['EN', 'FR']).default('EN'),
  subject: z.string().max(200).optional(),
  body: z.string().min(5),
});

/** Save = create a new active version (versioned, audited); placeholders validated. */
notificationRouter.post('/templates', requireRole('ADMIN'), async (req, res) => {
  const t = TemplateSchema.parse(req.body);
  const bad = [...t.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).filter((p) => !ALLOWED_PLACEHOLDERS.has(p!));
  if (bad.length) throw new ApiError(400, 'VALIDATION_FAILED', `Unknown placeholders: ${bad.join(', ')}`);

  const pool = await getPool();
  const vq = pool.request();
  vq.input('code', sql.VarChar(10), t.noteCode);
  vq.input('aud', sql.VarChar(10), t.audience);
  vq.input('ch', sql.VarChar(6), t.channel);
  vq.input('lang', sql.Char(2), t.language);
  const cur = (await vq.query(`
    SELECT MAX(version) AS v FROM rms.Notification_Template
    WHERE note_code = @code AND audience = @aud AND channel = @ch AND language = @lang`)).recordset[0];
  const version = (cur?.v ?? 0) + 1;

  const ins = pool.request();
  ins.input('code', sql.VarChar(10), t.noteCode);
  ins.input('aud', sql.VarChar(10), t.audience);
  ins.input('ch', sql.VarChar(6), t.channel);
  ins.input('lang', sql.Char(2), t.language);
  ins.input('v', sql.Int, version);
  ins.input('subject', sql.NVarChar(200), t.subject ?? null);
  ins.input('body', sql.NVarChar(sql.MAX), t.body);
  const insRes = await ins.query(`
    INSERT INTO rms.Notification_Template (note_code, audience, channel, language, version, subject, body, active)
    OUTPUT INSERTED.template_id VALUES (@code, @aud, @ch, @lang, @v, @subject, @body, 1)`);

  const audit = pool.request();
  audit.input('actor', sql.BigInt, req.user!.userId);
  audit.input('entity', sql.BigInt, insRes.recordset[0].template_id);
  audit.input('after', sql.NVarChar(sql.MAX), JSON.stringify({ ...t, version }));
  await audit.query(`
    INSERT INTO rms.Audit_Event (actor_user_id, action, entity_type, entity_id, after_json)
    VALUES (@actor, 'TEMPLATE_EDIT', 'Notification_Template', @entity, @after)`);

  res.status(201).json({ templateId: insRes.recordset[0].template_id, version });
});
