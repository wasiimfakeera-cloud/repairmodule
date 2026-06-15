/** Notification admin: log viewer, resend (audited), template editor with versioning + placeholder validation. */
import { Router } from 'express';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { getPool, sql } from '../../db/pool.js';
import { getNotifyAdapter, getDmsAdapter } from '../../adapters/index.js';
import { logger } from '../../logger.js';
import { maskMsisdn, RO_STATUSES } from '@rms/shared';
import { buildDraft, KEY_STEPS, SPECIAL_INTENTS, loadRoForDraft, type DraftIntent } from './draft.js';

export const notificationRouter = Router();

const VALID_INTENTS = new Set<string>([...RO_STATUSES, ...SPECIAL_INTENTS]);

// ── On-demand composer: generate an editable draft for a key step ──
notificationRouter.get('/repair-orders/:id/notification-draft', async (req, res) => {
  const ro = await loadRoForDraft(Number(req.params.id));
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');
  const intentParam = String(req.query.intent ?? ro.status);
  const intent = (VALID_INTENTS.has(intentParam) ? intentParam : ro.status) as DraftIntent;
  res.json({
    intent,
    keySteps: KEY_STEPS,
    // repair contact is the primary channel; fall back to the account holder
    recipient: { sms: ro.contact_msisdn ?? ro.msisdn, email: ro.contact_email ?? ro.email },
    contactName: ro.contact_name ?? ro.full_name,
    cc: ro.customer_type === 'CORPORATE' ? ro.account_manager_email : null,
    draft: buildDraft(intent, ro),
  });
});

const AttachmentSchema = z.object({
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(120),
  contentBase64: z.string().min(1), // base64, no data: prefix
});
const MAX_ATTACH_BYTES = 8 * 1024 * 1024; // 8 MB total

const SendSchema = z
  .object({
    channels: z.array(z.enum(['SMS', 'EMAIL'])).min(1),
    intent: z.string().max(40).optional(),
    smsBody: z.string().max(640).optional(),
    emailSubject: z.string().max(200).optional(),
    emailBody: z.string().max(4000).optional(),
    attachments: z.array(AttachmentSchema).max(5).optional(),
  })
  .refine((v) => !v.channels.includes('SMS') || (v.smsBody && v.smsBody.trim().length > 0), {
    message: 'smsBody required when SMS selected',
    path: ['smsBody'],
  })
  .refine((v) => !v.channels.includes('EMAIL') || (v.emailBody && v.emailBody.trim().length > 0), {
    message: 'emailBody required when EMAIL selected',
    path: ['emailBody'],
  });

/** Manually send a (user-edited) notification on a key step. Logged + audited. */
notificationRouter.post(
  '/repair-orders/:id/send-notification',
  requireRole('STORE_AGENT', 'CX_AGENT', 'REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'),
  async (req, res) => {
    const input = SendSchema.parse(req.body);
    const ro = await loadRoForDraft(Number(req.params.id));
    if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');
    const cc = ro.customer_type === 'CORPORATE' ? ro.account_manager_email : null;
    const notify = getNotifyAdapter();
    const pool = await getPool();
    const results: { channel: string; status: string; recipient: string | null }[] = [];

    // Save any attachments once (to DMS + Document_Metadata) — emailed as the quotation, etc.
    const emailAttachments: { filename: string; mimeType: string; dmsRef: string; content: Buffer }[] = [];
    if (input.attachments?.length && input.channels.includes('EMAIL')) {
      let totalBytes = 0;
      const dms = getDmsAdapter();
      for (const a of input.attachments) {
        const content = Buffer.from(a.contentBase64, 'base64');
        totalBytes += content.length;
        if (totalBytes > MAX_ATTACH_BYTES) throw new ApiError(400, 'VALIDATION_FAILED', 'Attachments exceed 8 MB total');
        const { dmsRef } = await dms.uploadDocument({ fileName: a.filename, mimeType: a.mimeType, content });
        emailAttachments.push({ filename: a.filename, mimeType: a.mimeType, dmsRef, content });
        const doc = pool.request();
        doc.input('ro', sql.BigInt, ro.repair_order_id);
        doc.input('ref', sql.VarChar(120), dmsRef);
        doc.input('type', sql.VarChar(30), 'SC_QUOTE');
        doc.input('name', sql.NVarChar(255), a.filename);
        doc.input('mime', sql.VarChar(80), a.mimeType);
        doc.input('by', sql.BigInt, req.user!.userId);
        await doc.query(`
          INSERT INTO rms.Document_Metadata (repair_order_id, dms_ref, doc_type, file_name, mime_type, uploaded_by)
          VALUES (@ro, @ref, @type, @name, @mime, @by)`);
      }
    }
    const attachNote = emailAttachments.length ? `\n\n[Attachments: ${emailAttachments.map((a) => a.filename).join(', ')}]` : '';

    for (const channel of input.channels) {
      const recipient = channel === 'SMS' ? (ro.contact_msisdn ?? ro.msisdn) : (ro.contact_email ?? ro.email);
      if (!recipient) {
        results.push({ channel, status: 'NO_RECIPIENT', recipient: null });
        continue;
      }
      const baseBody = channel === 'SMS' ? input.smsBody! : input.emailBody!;
      const body = channel === 'EMAIL' ? baseBody + attachNote : baseBody;
      let status: 'SENT' | 'FAILED' = 'SENT';
      let gatewayMsgId: string | null = null;
      let errorDetail: string | null = null;
      try {
        const result =
          channel === 'SMS'
            ? await notify.sendSMS({ to: recipient, body })
            : await notify.sendEmail({ to: recipient, cc: cc ?? undefined, subject: input.emailSubject ?? '', body: baseBody, attachments: emailAttachments });
        gatewayMsgId = result.gatewayMsgId;
      } catch (err) {
        status = 'FAILED';
        errorDetail = (err as Error).message;
      }

      const log = pool.request();
      log.input('ro', sql.BigInt, ro.repair_order_id);
      log.input('code', sql.VarChar(10), 'MANUAL');
      log.input('ch', sql.VarChar(6), channel);
      log.input('rcpt', sql.NVarChar(160), recipient);
      log.input('cc', sql.NVarChar(160), channel === 'EMAIL' ? cc : null);
      log.input('hash', sql.Char(64), createHash('sha256').update(body).digest('hex'));
      log.input('body', sql.NVarChar(sql.MAX), body);
      log.input('status', sql.VarChar(10), status);
      log.input('gw', sql.VarChar(80), gatewayMsgId);
      log.input('err', sql.NVarChar(400), errorDetail);
      await log.query(`
        INSERT INTO rms.Notification_Log
          (repair_order_id, note_code, channel, recipient, cc_recipient, template_version, body_hash, rendered_body, status, gateway_msg_id, error_detail)
        VALUES (@ro, @code, @ch, @rcpt, @cc, 0, @hash, @body, @status, @gw, @err)`);

      const audit = pool.request();
      audit.input('actor', sql.BigInt, req.user!.userId);
      audit.input('entity', sql.BigInt, ro.repair_order_id);
      audit.input('after', sql.NVarChar(sql.MAX), JSON.stringify({ channel, intent: input.intent ?? ro.status, status, attachments: channel === 'EMAIL' ? emailAttachments.map((a) => a.filename) : [] }));
      await audit.query(`
        INSERT INTO rms.Audit_Event (actor_user_id, action, entity_type, entity_id, after_json)
        VALUES (@actor, 'MANUAL_NOTIFICATION', 'Repair_Order', @entity, @after)`);

      logger.info(
        { ro: ro.ro_number, channel, to: channel === 'SMS' ? maskMsisdn(recipient) : '[email masked]', status },
        'manual notification sent',
      );
      results.push({ channel, status, recipient });
    }

    res.status(202).json({ results });
  },
);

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
