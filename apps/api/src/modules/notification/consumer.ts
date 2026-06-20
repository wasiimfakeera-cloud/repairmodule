/**
 * Notification module — consumes domain events from the outbox and renders
 * Note_01…Note_06 templates; every attempt logged in Notification_Log (rule 7).
 */
import { createHash } from 'node:crypto';
import { getPool, sql } from '../../db/pool.js';
import { getNotifyAdapter } from '../../adapters/index.js';
import { logger } from '../../logger.js';
import { maskMsisdn } from '@rms/shared';

interface RoNotifyInfo {
  repair_order_id: number;
  ro_number: string;
  status: string;
  brand: string;
  model: string;
  store_name: string;
  store_email: string | null;
  full_name: string;
  msisdn: string | null;
  email: string | null;
  customer_type: 'INDIVIDUAL' | 'CORPORATE';
  account_manager_email: string | null;
  contact_name: string | null;
  contact_msisdn: string | null;
  contact_email: string | null;
}

async function loadRo(repairOrderId: number): Promise<RoNotifyInfo | null> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, repairOrderId);
  const res = await req.query(`
    SELECT ro.repair_order_id, ro.ro_number, ro.status, d.brand, d.model, s.name AS store_name,
           s.contact_email AS store_email,
           c.full_name, c.msisdn, c.email, c.customer_type, c.account_manager_email,
           ro.repair_contact_name AS contact_name, ro.repair_contact_msisdn AS contact_msisdn,
           ro.repair_contact_email AS contact_email
    FROM rms.Repair_Order ro
    JOIN rms.Customer c ON c.customer_id = ro.customer_id
    JOIN rms.Device_Master d ON d.device_id = ro.device_id
    JOIN rms.Store s ON s.store_id = ro.store_id
    WHERE ro.repair_order_id = @id`);
  return (res.recordset[0] as RoNotifyInfo) ?? null;
}

function render(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);
}

async function loadTemplate(
  noteCode: string,
  audience: string,
  channel: string,
): Promise<{ version: number; subject: string | null; body: string } | null> {
  const pool = await getPool();
  const req = pool.request();
  req.input('code', sql.VarChar(10), noteCode);
  req.input('aud', sql.VarChar(10), audience);
  req.input('ch', sql.VarChar(6), channel);
  const res = await req.query(`
    SELECT TOP 1 version, subject, body FROM rms.Notification_Template
    WHERE note_code = @code AND audience = @aud AND channel = @ch AND language = 'EN' AND active = 1
    ORDER BY version DESC`);
  return res.recordset[0] ?? null;
}

async function logSend(args: {
  repairOrderId: number;
  noteCode: string;
  channel: 'SMS' | 'EMAIL';
  recipient: string;
  cc: string | null;
  version: number;
  body: string;
  status: 'SENT' | 'FAILED';
  gatewayMsgId: string | null;
  error?: string;
}): Promise<void> {
  const pool = await getPool();
  const req = pool.request();
  req.input('ro', sql.BigInt, args.repairOrderId);
  req.input('code', sql.VarChar(10), args.noteCode);
  req.input('ch', sql.VarChar(6), args.channel);
  req.input('rcpt', sql.NVarChar(160), args.recipient);
  req.input('cc', sql.NVarChar(160), args.cc);
  req.input('ver', sql.Int, args.version);
  req.input('hash', sql.Char(64), createHash('sha256').update(args.body).digest('hex'));
  req.input('body', sql.NVarChar(sql.MAX), args.body);
  req.input('status', sql.VarChar(10), args.status);
  req.input('gw', sql.VarChar(80), args.gatewayMsgId);
  req.input('err', sql.NVarChar(400), args.error ?? null);
  await req.query(`
    INSERT INTO rms.Notification_Log
      (repair_order_id, note_code, channel, recipient, cc_recipient, template_version, body_hash, rendered_body, status, gateway_msg_id, error_detail)
    VALUES (@ro, @code, @ch, @rcpt, @cc, @ver, @hash, @body, @status, @gw, @err)`);
}

export async function handleNotificationEvent(eventType: string, payload: Record<string, unknown>): Promise<void> {
  const noteCode = payload.noteCode as string | null;
  if (!noteCode) return;
  const repairOrderId = Number(payload.repairOrderId);
  const ro = await loadRo(repairOrderId);
  if (!ro) return;

  const vars: Record<string, string> = {
    customerName: ro.contact_name ?? ro.full_name,
    roNumber: ro.ro_number,
    device: `${ro.brand} ${ro.model}`,
    store: ro.store_name,
    status: ro.status,
    comment: String(payload.comment ?? ''),
  };
  const cc = ro.customer_type === 'CORPORATE' ? ro.account_manager_email : null;
  const notify = getNotifyAdapter();

  for (const channel of ['SMS', 'EMAIL'] as const) {
    // notify the repair contact (primary channel), falling back to the account holder
    const target = channel === 'SMS' ? (ro.contact_msisdn ?? ro.msisdn) : (ro.contact_email ?? ro.email);
    if (!target) continue;
    const tpl = await loadTemplate(noteCode, ro.customer_type, channel);
    if (!tpl) continue;
    const body = render(tpl.body, vars);
    try {
      const result =
        channel === 'SMS'
          ? await notify.sendSMS({ to: target, body })
          : await notify.sendEmail({ to: target, cc: cc ?? undefined, subject: render(tpl.subject ?? '', vars), body });
      await logSend({
        repairOrderId, noteCode, channel, recipient: target, cc, version: tpl.version,
        body, status: 'SENT', gatewayMsgId: result.gatewayMsgId,
      });
      logger.info(
        { ro: ro.ro_number, noteCode, channel, to: channel === 'SMS' ? maskMsisdn(target) : '[email masked]' },
        'notification sent',
      );
    } catch (err) {
      await logSend({
        repairOrderId, noteCode, channel, recipient: target, cc, version: tpl.version,
        body, status: 'FAILED', gatewayMsgId: null, error: (err as Error).message,
      });
    }
  }
}

/** Admin recipients — every active ADMIN user (email always, SMS when a phone is on file). */
async function loadAdmins(): Promise<{ email: string; phone: string | null }[]> {
  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT u.email, u.phone
    FROM rms.App_User u
    JOIN rms.User_Role r ON r.app_user_id = u.app_user_id AND r.role_code = 'ADMIN'
    WHERE u.active = 1`);
  return res.recordset as { email: string; phone: string | null }[];
}

/** Send one ops message on a channel to a recipient and log it (best-effort). */
async function sendOps(args: {
  repairOrderId: number;
  noteCode: string;
  channel: 'SMS' | 'EMAIL';
  to: string;
  subject?: string;
  body: string;
}): Promise<void> {
  const notify = getNotifyAdapter();
  try {
    const result =
      args.channel === 'SMS'
        ? await notify.sendSMS({ to: args.to, body: args.body })
        : await notify.sendEmail({ to: args.to, subject: args.subject ?? '', body: args.body });
    await logSend({
      repairOrderId: args.repairOrderId, noteCode: args.noteCode, channel: args.channel,
      recipient: args.to, cc: null, version: 1, body: args.body, status: 'SENT', gatewayMsgId: result.gatewayMsgId,
    });
    logger.info(
      { ro: args.repairOrderId, noteCode: args.noteCode, channel: args.channel, to: args.channel === 'SMS' ? maskMsisdn(args.to) : '[email masked]' },
      'ops notification sent',
    );
  } catch (err) {
    await logSend({
      repairOrderId: args.repairOrderId, noteCode: args.noteCode, channel: args.channel,
      recipient: args.to, cc: null, version: 1, body: args.body, status: 'FAILED', gatewayMsgId: null, error: (err as Error).message,
    });
  }
}

/**
 * Operational notifications to internal stakeholders (admins + showrooms),
 * distinct from the customer-facing Note_xx flow:
 *  - RepairCaptured      → email + SMS to all admins
 *  - DISPATCHED_TO_HO    → email to all admins
 *  - RepairClosed        → email + SMS to all admins
 *  - ReturnedToShowroom  → email to the originating showroom
 */
export async function handleOpsNotificationEvent(eventType: string, payload: Record<string, unknown>): Promise<void> {
  const dispatchedToHo = eventType === 'StatusChanged' && payload.to === 'DISPATCHED_TO_HO';
  const isCaptured = eventType === 'RepairCaptured';
  const isClosed = eventType === 'RepairClosed';
  const isReturnToShowroom = eventType === 'ReturnedToShowroom';
  if (!isCaptured && !isClosed && !isReturnToShowroom && !dispatchedToHo) return;

  const repairOrderId = Number(payload.repairOrderId);
  const ro = await loadRo(repairOrderId);
  if (!ro) return;
  const device = `${ro.brand} ${ro.model}`;

  // ── Showroom email when a unit is routed back to its originating store ──
  if (isReturnToShowroom) {
    if (!ro.store_email) {
      logger.warn({ ro: ro.ro_number, store: ro.store_name }, 'no showroom email on file — skipping return notification');
      return;
    }
    await sendOps({
      repairOrderId, noteCode: 'STORE_RET', channel: 'EMAIL', to: ro.store_email,
      subject: `Repair ${ro.ro_number} is on its way back to ${ro.store_name}`,
      body: `Repair order ${ro.ro_number} (${device}) has been dispatched from Head Office back to ${ro.store_name}. Please receive the unit in the portal on arrival and notify the customer to collect. - Emtel RMS`,
    });
    return;
  }

  // ── Admin notifications ──
  const admins = await loadAdmins();
  if (admins.length === 0) return;

  let noteCode: string;
  let subject: string;
  let body: string;
  let withSms: boolean;
  if (isCaptured) {
    noteCode = 'ADMIN_CAP';
    subject = `New repair captured — ${ro.ro_number}`;
    body = `A new repair request ${ro.ro_number} (${device}) was captured at ${ro.store_name}. - Emtel RMS`;
    withSms = true;
  } else if (dispatchedToHo) {
    noteCode = 'ADMIN_HO';
    subject = `Repair ${ro.ro_number} dispatched to Head Office`;
    body = `Repair order ${ro.ro_number} (${device}) has been dispatched from ${ro.store_name} to Head Office. - Emtel RMS`;
    withSms = false;
  } else {
    noteCode = 'ADMIN_CLS';
    subject = `Repair ${ro.ro_number} closed`;
    body = `Repair order ${ro.ro_number} (${device}) has been closed. - Emtel RMS`;
    withSms = true;
  }

  for (const admin of admins) {
    await sendOps({ repairOrderId, noteCode, channel: 'EMAIL', to: admin.email, subject, body });
    if (withSms && admin.phone) {
      await sendOps({ repairOrderId, noteCode, channel: 'SMS', to: admin.phone, body });
    }
  }
}
