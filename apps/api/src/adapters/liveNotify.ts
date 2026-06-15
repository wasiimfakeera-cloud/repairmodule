/**
 * Live notification adapter — real SMS via the Emtel HTTP SMS gateway.
 * Email stays on the mock implementation until an email gateway is provided.
 */
import { config } from '../config.js';
import { logger } from '../logger.js';
import { maskMsisdn } from '@rms/shared';
import { normalizeMsisdn } from './crm.js';
import { mockNotify } from './mock.js';
import type { NotifyAdapter } from './types.js';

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

export const liveNotify: NotifyAdapter = {
  sendSMS: ({ to, body }) => sendSmsViaGateway(to, body),
  // No live email gateway yet — fall back to the mock (logged in the dev outbox viewer).
  sendEmail: (args) => mockNotify.sendEmail(args),
};
