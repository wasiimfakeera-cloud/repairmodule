import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { JourneyRail } from '../components/JourneyRail';
import type { HistoryEntry } from '../components/JourneyRail';
import { ErrorState, MonoId, SkeletonRows, SlaChip, WorkflowChip } from '../components/ui';
import type { RoStatus, SlaState, WorkflowType } from '@rms/shared';

interface AllowedEvent { event: string; label: string; to: RoStatus; enabled: boolean; disabledReason?: string }
interface Detail {
  repair_order_id: number;
  ro_number: string;
  status: RoStatus;
  workflow_type: WorkflowType;
  sla_state: SlaState;
  sla_due_at: string | null;
  loan_active: boolean;
  current_imei: string;
  fault_category: string;
  fault_description: string;
  payment_status: string | null;
  customer_name: string;
  customer_type: string;
  msisdn: string | null;
  email: string | null;
  account_manager_email: string | null;
  brand: string;
  model: string;
  store_name: string;
  center_name: string | null;
  created_at: string;
  history: (HistoryEntry & { history_id: number; event_name: string; from_status: string | null })[];
  comments: { comment_id: number; body: string; customer_visible: boolean; created_at: string; author_name: string }[];
  notifications: { notification_id: number; note_code: string; channel: string; recipient: string; status: string; attempted_at: string }[];
  ledger: { ledger_id: number; imei: string; movement_type: string; from_location: string; to_location: string; posted_at: string }[];
  quotes: { quote_id: number; quote_number: string; total_cents: number; valid_until: string; status: string; decision_channel: string | null; lines: { quote_line_id: number; line_type: string; description: string; qty: number; unit_cents: number }[] }[];
  exchanges: { exchange_id: number; old_imei: string; new_imei: string; supplier_ref: string | null; warranty_mode: string; completed_at: string | null }[];
  creditNotes: { credit_note_id: number; cn_number: string; scenario: string; pos_return_ref: string | null; amount_cents: number; issued_at: string }[];
  loans: { loan_id: number; issued_at: string; returned_at: string | null; damage_noted: boolean; loan_imei: string; brand: string; model: string; tier: string }[];
  allowedEvents: AllowedEvent[];
}

const mur = (cents: number) => `MUR ${(cents / 100).toLocaleString('en-MU', { minimumFractionDigits: 2 })}`;

const fmtMU = (iso: string) =>
  new Date(iso).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium', timeStyle: 'short' });

/** Events that need a payload: minimal inline prompts for the v1 console. */
function payloadFor(event: string): Record<string, unknown> | null {
  switch (event) {
    case 'MARK_REPAIRED': {
      const diagnosis = prompt('Diagnosis:');
      const actions = prompt('Repair actions taken:');
      return diagnosis && actions ? { diagnosis, actions } : null;
    }
    case 'MARK_NOT_REPAIRED': {
      const reason = prompt('Reason (BER / no fault found / parts unavailable…):');
      return reason ? { reason } : null;
    }
    case 'REPAIR_IN_HOUSE': {
      const diagnosis = prompt('Diagnostic finding (minor fault repairable at Emtel):');
      return diagnosis ? { diagnosis } : null;
    }
    // REFER_TO_SERVICE_CENTER is handled by the ReferModal (dropdown selection), not here.
    case 'RECEIVE_REPAIRED_FROM_SC': {
      const scReport = prompt('Service centre report (optional):');
      return { scReport: scReport || undefined };
    }
    case 'RECEIVE_UNREPAIRED_FROM_SC': {
      const reason = prompt('Service centre reason (BER / parts unavailable…):');
      return reason ? { reason } : null;
    }
    case 'PROPOSE_EXCHANGE': {
      const justification = prompt('Exchange justification:');
      return justification ? { justification } : null;
    }
    case 'COMPLETE_EXCHANGE': {
      const newImei = prompt('New device IMEI (15 digits):');
      return newImei ? { newImei, warrantyMode: 'INHERIT' } : null;
    }
    case 'APPROVE_QUOTE':
      return { decisionChannel: 'IN_STORE' };
    case 'REJECT_QUOTE': {
      const reason = prompt('Rejection reason:');
      return reason ? { decisionChannel: 'IN_STORE', reason } : null;
    }
    case 'SEND_QUOTE': {
      const desc = prompt('Quote line description (e.g. Screen replacement):');
      const amount = prompt('Amount (MUR):');
      return desc && amount
        ? { lines: [{ lineType: 'PART', description: desc, qty: 1, unitCents: Math.round(Number(amount) * 100) }], validDays: 14 }
        : null;
    }
    case 'INITIATE_REFUND': {
      const reason = prompt('Refund reason:');
      const amount = prompt('Amount (MUR):');
      return reason && amount ? { reason, amountCents: Math.round(Number(amount) * 100) } : null;
    }
    case 'ISSUE_CREDIT_NOTE': {
      const amount = prompt('Credit note amount (MUR):');
      return amount ? { scenario: 'EXTERNAL', amountCents: Math.round(Number(amount) * 100) } : null;
    }
    case 'CLOSE_REPAIR':
      return { disposition: 'RETURNED_TO_CUSTOMER' };
    default:
      return {};
  }
}

export function RoDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const [customerVisible, setCustomerVisible] = useState(false);
  const [actionError, setActionError] = useState('');
  const [referOpen, setReferOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);

  const { data: ro, isLoading, isError, refetch } = useQuery({
    queryKey: ['ro', id],
    queryFn: () => api<Detail>(`/api/v1/repair-orders/${id}`),
  });

  const transition = useMutation({
    mutationFn: ({ event, payload }: { event: string; payload: Record<string, unknown> }) =>
      api(`/api/v1/repair-orders/${id}/transitions`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { event, payload },
      }),
    onSuccess: () => {
      setActionError('');
      void qc.invalidateQueries({ queryKey: ['ro', id] });
    },
    onError: (err) => setActionError(err instanceof ApiProblem ? err.message : 'Transition failed'),
  });

  const addComment = useMutation({
    mutationFn: () =>
      api(`/api/v1/repair-orders/${id}/comments`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { body: comment, customerVisible },
      }),
    onSuccess: () => {
      setComment('');
      setCustomerVisible(false);
      void qc.invalidateQueries({ queryKey: ['ro', id] });
    },
  });

  /** Single chronological activity feed — status changes + comments + notifications + ledger. */
  const feed = useMemo(() => {
    if (!ro) return [];
    type FeedItem = { at: string; kind: string; node: React.ReactNode };
    const items: FeedItem[] = [];
    for (const h of ro.history) {
      items.push({
        at: h.occurred_at,
        kind: 'status',
        node: (
          <div>
            <span className="font-semibold">{h.to_status.replaceAll('_', ' ')}</span>
            <span style={{ color: 'var(--ink-600)' }}> — {h.actor_name} ({(h.actor_role ?? '').replaceAll('_', ' ')})</span>
            {h.reason && <div className="text-sm" style={{ color: 'var(--ink-600)' }}>{h.reason}</div>}
          </div>
        ),
      });
    }
    for (const c of ro.comments) {
      items.push({
        at: c.created_at,
        kind: 'comment',
        node: (
          <div>
            <span className="font-semibold">{c.author_name}</span>
            {c.customer_visible && (
              <span className="ml-2 px-1.5 py-0.5 rounded text-[11px] font-bold" style={{ background: 'var(--wf-loan)', color: 'var(--ink-900)' }}>
                CUSTOMER-VISIBLE
              </span>
            )}
            <div className="text-sm">{c.body}</div>
          </div>
        ),
      });
    }
    for (const n of ro.notifications) {
      items.push({
        at: n.attempted_at,
        kind: 'notify',
        node: (
          <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
            {n.note_code} via {n.channel} to <span className="mono">{n.recipient}</span> —{' '}
            <span style={{ color: n.status === 'SENT' ? 'var(--sla-good)' : 'var(--emtel-red-text)', fontWeight: 600 }}>{n.status}</span>
          </div>
        ),
      });
    }
    for (const l of ro.ledger) {
      items.push({
        at: l.posted_at,
        kind: 'ledger',
        node: (
          <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
            Stock: {l.movement_type.replaceAll('_', ' ')} · {l.from_location} → {l.to_location} (<span className="mono">{l.imei}</span>)
          </div>
        ),
      });
    }
    return items.sort((a, b) => a.at.localeCompare(b.at));
  }, [ro]);

  if (isLoading) return <SkeletonRows rows={10} />;
  if (isError || !ro) return <ErrorState message="Could not load repair order" onRetry={() => refetch()} />;

  const kindDot: Record<string, string> = {
    status: 'var(--wf-warranty)',
    comment: 'var(--ink-400)',
    notify: 'var(--sla-amber)',
    ledger: 'var(--wf-oow)',
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="card p-5">
        <div className="flex items-center gap-4 flex-wrap">
          <h1 className="text-xl font-bold mono">{ro.ro_number}</h1>
          <WorkflowChip type={ro.workflow_type} />
          <SlaChip state={ro.sla_state} />
          {ro.payment_status && (
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold border" style={{ borderColor: 'var(--line)' }}>
              Payment: {ro.payment_status}
            </span>
          )}
          <div className="ml-auto text-sm" style={{ color: 'var(--ink-600)' }}>
            {ro.store_name}{ro.center_name ? ` → ${ro.center_name}` : ''} · captured {fmtMU(ro.created_at)}
          </div>
        </div>
        <div className="flex gap-6 mt-2 text-sm flex-wrap">
          <span>{ro.customer_name}{ro.customer_type === 'CORPORATE' ? ' (Corporate)' : ''}</span>
          {ro.msisdn && <MonoId value={ro.msisdn} />}
          <span>{ro.brand} {ro.model}</span>
          <span>IMEI <MonoId value={ro.current_imei} /></span>
        </div>
        <JourneyRail
          status={ro.status}
          workflowType={ro.workflow_type}
          slaState={ro.sla_state}
          loanActive={Boolean(ro.loan_active)}
          history={ro.history}
          size="full"
        />
      </div>

      <div className="flex gap-4 items-start">
        {/* Activity feed — 60% */}
        <div className="card p-5 flex-[3] flex flex-col gap-3">
          <h2 className="font-semibold">Activity</h2>
          <div className="flex flex-col gap-3">
            {feed.map((f, i) => (
              <div key={i} className="flex gap-3">
                <div className="flex flex-col items-center pt-1.5">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: kindDot[f.kind] }} />
                  {i < feed.length - 1 && <div className="w-px flex-1 mt-1" style={{ background: 'var(--line)' }} />}
                </div>
                <div className="pb-1 flex-1">
                  {f.node}
                  <div className="text-xs mono" style={{ color: 'var(--ink-400)' }}>{fmtMU(f.at)}</div>
                </div>
              </div>
            ))}
          </div>
          {/* Composer */}
          <div className="border-t pt-3 flex flex-col gap-2" style={{ borderColor: 'var(--line)' }}>
            <textarea rows={2} placeholder="Add a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="w-auto" checked={customerVisible} onChange={(e) => setCustomerVisible(e.target.checked)} />
                Customer-visible (sends Note_03 SMS)
              </label>
              <button type="button" className="btn-secondary ml-auto" disabled={!comment.trim() || addComment.isPending} onClick={() => addComment.mutate()}>
                Post
              </button>
            </div>
          </div>
        </div>

        {/* Actions panel — 40%, rendered from machine's allowed events */}
        <div className="flex-[2] flex flex-col gap-4">
          <div className="card p-5 flex flex-col gap-2">
            <h2 className="font-semibold">Actions</h2>
            {ro.allowedEvents.length === 0 && (
              <div className="text-sm" style={{ color: 'var(--ink-400)' }}>
                {ro.status === 'REPAIR_CLOSED' ? 'This repair order is closed.' : 'No actions available for your role at this stage.'}
              </div>
            )}
            {ro.allowedEvents.map((a) => (
              <div key={a.event}>
                <button
                  type="button"
                  className={a.enabled ? 'btn-primary w-full' : 'btn-secondary w-full opacity-60 cursor-not-allowed'}
                  disabled={!a.enabled || transition.isPending}
                  onClick={() => {
                    if (a.event === 'REFER_TO_SERVICE_CENTER') {
                      setReferOpen(true);
                      return;
                    }
                    const payload = payloadFor(a.event);
                    if (payload !== null) transition.mutate({ event: a.event, payload });
                  }}
                >
                  {a.label}
                </button>
                {!a.enabled && a.disabledReason && (
                  <div className="text-xs mt-1" style={{ color: 'var(--emtel-red-text)' }}>{a.disabledReason}</div>
                )}
              </div>
            ))}
            {actionError && (
              <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>
                {actionError}
              </div>
            )}
          </div>
          {/* Customer notification — compose, edit & send at any step */}
          <div className="card p-5 flex flex-col gap-2">
            <h2 className="font-semibold">Customer notification</h2>
            <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
              Send an SMS or email update. The message is auto-drafted for the current step and fully editable before sending.
            </div>
            <button type="button" className="btn-secondary inline-flex items-center justify-center gap-2" onClick={() => setNotifyOpen(true)}>
              <Send size={15} /> Compose &amp; send notification
            </button>
          </div>
          {ro.quotes.length > 0 && (
            <div className="card p-5">
              <h2 className="font-semibold mb-2">Quote</h2>
              {ro.quotes.map((q) => (
                <div key={q.quote_id} className="text-sm flex flex-col gap-1 mb-2">
                  <div className="flex justify-between">
                    <MonoId value={q.quote_number} />
                    <span className="font-semibold">{q.status}</span>
                  </div>
                  {q.lines.map((l) => (
                    <div key={l.quote_line_id} className="flex justify-between" style={{ color: 'var(--ink-600)' }}>
                      <span>{l.qty}× {l.description} ({l.line_type})</span>
                      <span className="mono">{mur(l.qty * l.unit_cents)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-semibold border-t pt-1" style={{ borderColor: 'var(--line)' }}>
                    <span>Total · valid until {q.valid_until?.slice(0, 10)}</span>
                    <span className="mono">{mur(q.total_cents)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          {ro.exchanges.length > 0 && (
            <div className="card p-5">
              <h2 className="font-semibold mb-2">Exchange</h2>
              {ro.exchanges.map((x) => (
                <div key={x.exchange_id} className="text-sm flex flex-col gap-1">
                  <div>Old IMEI <MonoId value={x.old_imei} /> → faulty pool</div>
                  <div>New IMEI <MonoId value={x.new_imei} /> → customer</div>
                  <div style={{ color: 'var(--ink-600)' }}>
                    Warranty: {x.warranty_mode} {x.supplier_ref ? `· ref ${x.supplier_ref}` : ''} {x.completed_at ? `· ${fmtMU(x.completed_at)}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
          {ro.creditNotes.length > 0 && (
            <div className="card p-5">
              <h2 className="font-semibold mb-2">Credit note</h2>
              {ro.creditNotes.map((cn) => (
                <div key={cn.credit_note_id} className="text-sm flex justify-between">
                  <span><MonoId value={cn.cn_number} /> · {cn.scenario}{cn.pos_return_ref ? ` · POS ${cn.pos_return_ref}` : ''}</span>
                  <span className="mono font-semibold">{mur(cn.amount_cents)}</span>
                </div>
              ))}
            </div>
          )}
          {ro.loans.length > 0 && (
            <div className="card p-5">
              <h2 className="font-semibold mb-2">Loan device</h2>
              {ro.loans.map((l) => (
                <div key={l.loan_id} className="text-sm flex flex-col gap-1">
                  <div>{l.brand} {l.model} ({l.tier}) — <MonoId value={l.loan_imei} /></div>
                  <div style={{ color: 'var(--ink-600)' }}>
                    Issued {fmtMU(l.issued_at)} · {l.returned_at ? `returned ${fmtMU(l.returned_at)}${l.damage_noted ? ' (damage noted)' : ''}` : 'outstanding'}
                  </div>
                  {!l.returned_at && (
                    <button
                      type="button"
                      className="btn-secondary self-start"
                      onClick={() =>
                        api(`/api/v1/loans/${l.loan_id}/return`, {
                          method: 'POST',
                          idempotencyKey: crypto.randomUUID(),
                          body: { damageNoted: confirm('Damage noted on the loan device? OK = yes, Cancel = no') },
                        }).then(() => qc.invalidateQueries({ queryKey: ['ro', id] }))
                      }
                    >
                      Record loan return
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="card p-5">
            <h2 className="font-semibold mb-2">SLA</h2>
            <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
              Due {ro.sla_due_at ? fmtMU(ro.sla_due_at) : '—'} · clock pauses during quote approval and customer pickup.
            </div>
          </div>
        </div>
      </div>

      {referOpen && (
        <ReferModal
          deviceBrand={ro.brand}
          onClose={() => setReferOpen(false)}
          onSubmit={(payload) => {
            setReferOpen(false);
            transition.mutate({ event: 'REFER_TO_SERVICE_CENTER', payload });
          }}
        />
      )}

      {notifyOpen && (
        <NotifyModal
          roId={id!}
          onClose={() => setNotifyOpen(false)}
          onSent={() => {
            setNotifyOpen(false);
            void qc.invalidateQueries({ queryKey: ['ro', id] });
          }}
        />
      )}
    </div>
  );
}

interface DraftResponse {
  intent: RoStatus;
  keySteps: { intent: RoStatus; label: string }[];
  recipient: { sms: string | null; email: string | null };
  cc: string | null;
  draft: { sms: string; emailSubject: string; emailBody: string };
}

/** Notification composer — pick step + channel(s), edit the auto-draft, send. */
function NotifyModal({ roId, onClose, onSent }: { roId: string; onClose: () => void; onSent: () => void }) {
  const [intent, setIntent] = useState<RoStatus | ''>('');
  const [channels, setChannels] = useState<('SMS' | 'EMAIL')[]>([]);
  const [smsBody, setSmsBody] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['notif-draft', roId, intent],
    queryFn: () => api<DraftResponse>(`/api/v1/repair-orders/${roId}/notification-draft${intent ? `?intent=${intent}` : ''}`),
  });

  // Prefill draft text whenever a fresh draft arrives and the user hasn't edited it
  useMemo(() => {
    if (data && !edited) {
      setSmsBody(data.draft.sms);
      setEmailSubject(data.draft.emailSubject);
      setEmailBody(data.draft.emailBody);
      if (channels.length === 0) {
        const initial: ('SMS' | 'EMAIL')[] = [];
        if (data.recipient.sms) initial.push('SMS');
        if (data.recipient.email) initial.push('EMAIL');
        setChannels(initial);
      }
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useMutation({
    mutationFn: () =>
      api<{ results: { channel: string; status: string }[] }>(`/api/v1/repair-orders/${roId}/send-notification`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: { channels, intent, smsBody, emailSubject, emailBody },
      }),
    onSuccess: (r) => {
      const failed = r.results.filter((x) => x.status !== 'SENT');
      if (failed.length) setError(`Some channels did not send: ${failed.map((f) => `${f.channel}=${f.status}`).join(', ')}`);
      else onSent();
    },
    onError: (e) => setError(e instanceof ApiProblem ? e.message : 'Send failed'),
  });

  const toggle = (ch: 'SMS' | 'EMAIL') =>
    setChannels((cur) => (cur.includes(ch) ? cur.filter((c) => c !== ch) : [...cur, ch]));

  const smsMissing = channels.includes('SMS') && !data?.recipient.sms;
  const emailMissing = channels.includes('EMAIL') && !data?.recipient.email;
  const canSend =
    channels.length > 0 && !smsMissing && !emailMissing &&
    (!channels.includes('SMS') || smsBody.trim().length > 0) &&
    (!channels.includes('EMAIL') || emailBody.trim().length > 0) &&
    !send.isPending;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center" style={{ background: 'rgb(17 17 17 / 0.4)' }} onClick={onClose}>
      <div className="card p-6 w-[40rem] max-h-[90vh] overflow-auto flex flex-col gap-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold text-lg">Send customer notification</h2>

        <label className="text-sm font-medium">
          Step / message
          {isLoading && !data ? (
            <div className="skeleton h-9 w-full mt-1" />
          ) : (
            <select
              value={intent || data?.intent || ''}
              onChange={(e) => { setIntent(e.target.value as RoStatus); setEdited(false); }}
            >
              {data?.keySteps.map((s) => (
                <option key={s.intent} value={s.intent}>{s.label}</option>
              ))}
            </select>
          )}
        </label>

        <div className="flex gap-3">
          {(['SMS', 'EMAIL'] as const).map((ch) => {
            const target = ch === 'SMS' ? data?.recipient.sms : data?.recipient.email;
            return (
              <label
                key={ch}
                className="flex items-center gap-2 text-sm px-3 py-2 rounded-lg border flex-1"
                style={{
                  borderColor: channels.includes(ch) ? 'var(--emtel-red)' : 'var(--line)',
                  background: channels.includes(ch) ? 'var(--emtel-red-tint)' : 'var(--surface-1)',
                  opacity: target ? 1 : 0.5,
                }}
              >
                <input type="checkbox" className="w-auto" checked={channels.includes(ch)} disabled={!target} onChange={() => toggle(ch)} />
                <span className="font-medium">{ch === 'SMS' ? 'SMS' : 'Email'}</span>
                <span className="mono text-xs ml-auto" style={{ color: 'var(--ink-400)' }}>
                  {target ?? 'no address on file'}
                </span>
              </label>
            );
          })}
        </div>
        {data?.cc && (
          <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
            Corporate customer — email will CC the account manager ({data.cc}).
          </div>
        )}

        {channels.includes('SMS') && (
          <label className="text-sm font-medium">
            SMS message <span style={{ color: 'var(--ink-400)' }}>({smsBody.length} chars)</span>
            <textarea rows={3} value={smsBody} onChange={(e) => { setSmsBody(e.target.value); setEdited(true); }} />
          </label>
        )}
        {channels.includes('EMAIL') && (
          <>
            <label className="text-sm font-medium">
              Email subject
              <input value={emailSubject} onChange={(e) => { setEmailSubject(e.target.value); setEdited(true); }} />
            </label>
            <label className="text-sm font-medium">
              Email body
              <textarea rows={7} value={emailBody} onChange={(e) => { setEmailBody(e.target.value); setEdited(true); }} />
            </label>
          </>
        )}

        {error && (
          <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>
        )}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={!canSend} onClick={() => send.mutate()}>
            <Send size={15} /> {send.isPending ? 'Sending…' : `Send ${channels.join(' + ') || 'notification'}`}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ServiceCenter {
  repair_center_id: number;
  code: string;
  name: string;
}

/** Service-centre referral dialog — dropdown selection + reason (replaces the old prompt). */
function ReferModal({
  deviceBrand,
  onClose,
  onSubmit,
}: {
  deviceBrand: string;
  onClose: () => void;
  onSubmit: (payload: { serviceCenterId: number; reason: string }) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['service-centers'],
    queryFn: () => api<{ items: ServiceCenter[] }>('/api/v1/service-centers'),
  });
  const centers = data?.items ?? [];
  const [serviceCenterId, setServiceCenterId] = useState<number | ''>('');
  const [reason, setReason] = useState('');

  // Best-practice default: pre-select the centre matching the device brand
  useMemo(() => {
    if (serviceCenterId === '' && centers.length) {
      const match = centers.find((c) => c.name.toLowerCase().includes(deviceBrand.toLowerCase()));
      setServiceCenterId((match ?? centers[0]!).repair_center_id);
    }
  }, [centers, deviceBrand, serviceCenterId]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center"
      style={{ background: 'rgb(17 17 17 / 0.4)' }}
      onClick={onClose}
    >
      <div className="card p-6 w-[28rem] flex flex-col gap-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold text-lg">Refer to service centre</h2>
        <p className="text-sm" style={{ color: 'var(--ink-600)' }}>
          Emtel cannot repair this {deviceBrand} unit in-house. Choose an external partner — the HO team will
          coordinate updates until the device is returned.
        </p>
        <label className="text-sm font-medium">
          Service centre
          {isLoading ? (
            <div className="skeleton h-9 w-full mt-1" />
          ) : (
            <select
              value={serviceCenterId}
              onChange={(e) => setServiceCenterId(Number(e.target.value))}
              autoFocus
            >
              {centers.map((c) => (
                <option key={c.repair_center_id} value={c.repair_center_id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="text-sm font-medium">
          Referral reason
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Board-level fault beyond first-line diagnostic; mainboard replacement required"
          />
        </label>
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={serviceCenterId === '' || reason.trim().length < 3}
            onClick={() => onSubmit({ serviceCenterId: Number(serviceCenterId), reason: reason.trim() })}
          >
            Refer &amp; dispatch
          </button>
        </div>
      </div>
    </div>
  );
}
