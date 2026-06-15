/**
 * Live notification adapter — real SMS via the Emtel HTTP SMS gateway.
 * Email stays on the mock implementation until an email gateway is provided.
 */
import fs from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { maskMsisdn } from '@rms/shared';
import { normalizeMsisdn } from './crm.js';
import { mockNotify } from './mock.js';
import type { EmailAttachment, NotifyAdapter } from './types.js';

async function sendSmsViaGateway(rawTo: string, body: string): Promise<{ gatewayMsgId: string }> {
  const to = normalizeMsisdn(rawTo); // bare local number the gateway expects
  const url = `${config.sms.url}?from=${encodeURIComponent(config.sms.from)}&to=${encodeURIComponent(to)}&text=${encodeURIComponent(body)}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.sms.timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const text = await res.text();
    let parsed: { status?: string; gateway_response?: string; message?: string } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      // non-JSON response — treat HTTP 2xx as accepted
    }
    const accepted = res.ok && (parsed.status === 'success' || /accepted/i.test(parsed.gateway_response ?? text));
    if (!accepted) {
      throw new Error(`SMS gateway rejected (HTTP ${res.status}): ${(parsed.message || parsed.gateway_response || text).slice(0, 200)}`);
    }
    logger.info({ to: maskMsisdn(to), gw: parsed.gateway_response }, 'SMS sent via gateway');
    return { gatewayMsgId: (parsed.gateway_response ?? `SMS-${Date.now()}`).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// ── Email via SMTP relay (Microsoft Exchange) ──────────────
let transporter: Transporter | null = null;
function getTransport(): Transporter {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: config.email.host,
    port: config.email.port,
    secure: config.email.secure, // plain :25 → false
    auth: config.email.user ? { user: config.email.user, pass: config.email.pass } : undefined,
    connectionTimeout: config.email.timeoutMs,
    greetingTimeout: config.email.timeoutMs,
    tls: { rejectUnauthorized: false },
  });
  return transporter;
}

/** Resolve attachment bytes from the in-memory content or the DMS store. */
function resolveAttachment(a: EmailAttachment): { filename: string; content: Buffer; contentType: string } | null {
  if (a.content) return { filename: a.filename, content: a.content, contentType: a.mimeType };
  if (a.dmsRef) {
    try {
      const file = fs.readdirSync(config.dmsStoreDir).find((f) => f.startsWith(`${a.dmsRef}__`));
      if (file) return { filename: a.filename, content: fs.readFileSync(path.join(config.dmsStoreDir, file)), contentType: a.mimeType };
    } catch {
      /* fall through */
    }
  }
  return null;
}

async function sendEmailViaRelay(args: { to: string; cc?: string; subject: string; body: string; attachments?: EmailAttachment[] }): Promise<{ gatewayMsgId: string }> {
  const attachments = (args.attachments ?? []).map(resolveAttachment).filter((a): a is NonNullable<typeof a> => a !== null);
  const info = await getTransport().sendMail({
    from: { name: config.email.fromName, address: config.email.fromAddress },
    to: args.to,
    cc: args.cc,
    subject: args.subject,
    text: args.body,
    attachments,
  });
  logger.info({ to: '[email masked]', messageId: info.messageId, accepted: info.accepted?.length ?? 0 }, 'email sent via relay');
  return { gatewayMsgId: String(info.messageId ?? `EML-${Date.now()}`).slice(0, 80) };
}

export const liveNotify: NotifyAdapter = {
  sendSMS: ({ to, body }) => sendSmsViaGateway(to, body),
  // Live SMTP relay when enabled; else mock (logged in the dev outbox viewer).
  sendEmail: (args) => (config.email.live ? sendEmailViaRelay(args) : mockNotify.sendEmail(args)),
};
