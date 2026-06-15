/**
 * On Loan module — POS-backed loaner devices (Customer Ops, CUSOPSL).
 * Eligibility is read live from Oracle POS; allocation state is owned by the
 * repair module so a device can't be loaned twice until released.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, CheckCircle2, Clock, RefreshCw, Search, Smartphone, Undo2, UserPlus,
} from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { EmptyState, ErrorState, MonoId, SkeletonRows } from '../components/ui';
import { useAuthStore } from '../lib/auth';

interface PoolDevice {
  imei: string; productName: string; productCode: string; itemCategory: string; subStatus: string;
  locationName: string; costPrice: number; onLoan: boolean;
  loan: { deviceLoanId: number; borrowerName: string; issuedAt: string; expectedReturnAt: string | null } | null;
}
interface Summary {
  posOk: boolean; eligibleTotal: number; available: number; onLoan: number; returnedTotal: number; overdue: number;
  byCategory: { category: string; n: number }[];
}
interface LoanRow {
  device_loan_id: number; imei: string; product_name: string; item_category: string; location_name: string;
  borrower_name: string; borrower_msisdn: string | null; borrower_email: string | null; repair_order_id: number | null;
  reason: string | null; expected_return_at: string | null; issued_at: string; returned_at: string | null;
  damage_noted: boolean; status: string; issued_by_name: string; returned_by_name: string | null;
  overdue: number; days_out: number;
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium' }) : '—');

type Tab = 'available' | 'onloan' | 'history';

export function DeviceLoans() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canLoan = user?.roles.some((r) => ['STORE_AGENT', 'CX_AGENT', 'WAREHOUSE_MANAGER', 'ADMIN'].includes(r));
  const [tab, setTab] = useState<Tab>('available');
  const [q, setQ] = useState('');
  const [grantFor, setGrantFor] = useState<PoolDevice | null>(null);
  const [returnFor, setReturnFor] = useState<LoanRow | null>(null);

  const summary = useQuery({ queryKey: ['dl-summary'], queryFn: () => api<Summary>('/api/v1/device-loans/summary'), refetchInterval: 60_000 });
  const pool = useQuery({ queryKey: ['dl-pool', q], queryFn: () => api<{ items: PoolDevice[]; total: number; available: number }>(`/api/v1/device-loans/pool?q=${encodeURIComponent(q)}`), enabled: tab === 'available' });
  const active = useQuery({ queryKey: ['dl-active', q], queryFn: () => api<{ items: LoanRow[] }>(`/api/v1/device-loans?status=ON_LOAN&q=${encodeURIComponent(q)}`), enabled: tab === 'onloan' });
  const history = useQuery({ queryKey: ['dl-history', q], queryFn: () => api<{ items: LoanRow[] }>(`/api/v1/device-loans?status=RETURNED&q=${encodeURIComponent(q)}`), enabled: tab === 'history' });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ['dl-summary'] });
    void qc.invalidateQueries({ queryKey: ['dl-pool'] });
    void qc.invalidateQueries({ queryKey: ['dl-active'] });
    void qc.invalidateQueries({ queryKey: ['dl-history'] });
  };

  const s = summary.data;
  const util = s && s.eligibleTotal > 0 ? Math.round((s.onLoan / s.eligibleTotal) * 100) : 0;

  const tabBtn = (t: Tab, label: string, count?: number) => (
    <button
      key={t}
      type="button"
      className="px-4 py-1.5 rounded-full text-sm font-medium inline-flex items-center gap-2"
      style={{ background: tab === t ? 'var(--emtel-black)' : 'var(--surface-1)', color: tab === t ? '#fff' : 'var(--ink-600)', border: '1px solid var(--line)' }}
      onClick={() => setTab(t)}
    >
      {label}{count !== undefined && <span className="text-xs opacity-80">({count})</span>}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div>
          <h1 className="text-xl font-bold">Device loans</h1>
          <p className="text-sm" style={{ color: 'var(--ink-600)' }}>Loaner handsets from Customer Ops (CUSOPSL) — live from POS, allocation tracked here.</p>
        </div>
        <button type="button" className="btn-secondary ml-auto inline-flex items-center gap-2 text-sm" onClick={refreshAll}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {/* Dashboard + visual */}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8 grid grid-cols-4 gap-4">
          <StatTile label="Eligible pool" value={s?.eligibleTotal ?? '—'} icon={<Smartphone size={16} />} color="var(--ink-900)" onClick={() => setTab('available')} />
          <StatTile label="Available" value={s?.available ?? '—'} icon={<CheckCircle2 size={16} />} color="var(--sla-good)" onClick={() => setTab('available')} />
          <StatTile label="On loan" value={s?.onLoan ?? '—'} icon={<Clock size={16} />} color="var(--wf-oow)" onClick={() => setTab('onloan')} />
          <StatTile label="Overdue" value={s?.overdue ?? '—'} icon={<AlertTriangle size={16} />} color="var(--emtel-red-text)" onClick={() => setTab('onloan')} />
        </div>
        <div className="col-span-4 card p-4 flex items-center gap-4">
          <Donut available={s?.available ?? 0} onLoan={s?.onLoan ?? 0} />
          <div className="text-sm">
            <div className="font-semibold">Pool utilisation</div>
            <div className="text-3xl font-bold" style={{ color: util > 80 ? 'var(--emtel-red-text)' : 'var(--wf-oow)' }}>{util}%</div>
            <div style={{ color: 'var(--ink-600)' }}>{s?.onLoan ?? 0} of {s?.eligibleTotal ?? 0} on loan</div>
            {s && !s.posOk && <div className="text-xs mt-1" style={{ color: 'var(--emtel-red-text)' }}>POS pool unavailable</div>}
          </div>
        </div>
      </div>

      {/* Tabs + search */}
      <div className="flex items-center gap-3">
        <div className="flex gap-1">
          {tabBtn('available', 'Available', s?.available)}
          {tabBtn('onloan', 'On loan', s?.onLoan)}
          {tabBtn('history', 'History', s?.returnedTotal)}
        </div>
        <div className="relative ml-auto w-80">
          <Search size={15} className="absolute left-3 top-2.5" style={{ color: 'var(--ink-400)' }} />
          <input className="pl-9" placeholder="Search device / IMEI / borrower" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {/* Available */}
      {tab === 'available' && (
        <div className="card overflow-hidden">
          {pool.isLoading && <SkeletonRows rows={8} />}
          {pool.isError && <ErrorState message="Could not load the loan pool" onRetry={() => pool.refetch()} />}
          {pool.data?.items.length === 0 && <EmptyState title="No matching devices" hint="Clear the search to see the full pool." />}
          {(pool.data?.items.length ?? 0) > 0 && (
            <table className="w-full text-sm">
              <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
                <th className="px-3 py-2 font-medium">Device</th><th className="px-3 py-2 font-medium">IMEI / serial</th>
                <th className="px-3 py-2 font-medium">Condition</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2" />
              </tr></thead>
              <tbody>
                {pool.data!.items.map((d) => (
                  <tr key={d.imei} className="border-t" style={{ borderColor: 'var(--line)' }}>
                    <td className="px-3 py-2"><div className="font-medium">{d.productName}</div><div className="text-xs" style={{ color: 'var(--ink-400)' }}>{d.itemCategory}</div></td>
                    <td className="px-3 py-2"><MonoId value={d.imei} /></td>
                    <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{d.subStatus}</td>
                    <td className="px-3 py-2">
                      {d.onLoan
                        ? <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: 'var(--wf-oow-tint)', color: 'var(--wf-oow)' }}>On loan · {d.loan?.borrowerName}</span>
                        : <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: 'var(--wf-warranty-tint)', color: 'var(--sla-good)' }}>Available</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canLoan && !d.onLoan && (
                        <button type="button" className="btn-primary text-xs inline-flex items-center gap-1" onClick={() => setGrantFor(d)}><UserPlus size={13} /> Grant loan</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* On loan */}
      {tab === 'onloan' && (
        <LoanTable
          query={active}
          empty="No devices currently on loan"
          columns={['Device', 'Borrower', 'Issued', 'Expected return', '']}
          render={(l) => (
            <tr key={l.device_loan_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
              <td className="px-3 py-2"><div className="font-medium">{l.product_name}</div><MonoId value={l.imei} /></td>
              <td className="px-3 py-2">{l.borrower_name}{l.borrower_msisdn ? <span className="mono text-xs ml-1" style={{ color: 'var(--ink-400)' }}>{l.borrower_msisdn}</span> : null}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.issued_at)} · {l.days_out}d</td>
              <td className="px-3 py-2">
                {l.expected_return_at ? fmtDate(l.expected_return_at) : '—'}
                {l.overdue ? <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>Overdue</span> : null}
              </td>
              <td className="px-3 py-2 text-right">
                {canLoan && <button type="button" className="btn-secondary text-xs inline-flex items-center gap-1" onClick={() => setReturnFor(l)}><Undo2 size={13} /> Return</button>}
              </td>
            </tr>
          )}
        />
      )}

      {/* History */}
      {tab === 'history' && (
        <LoanTable
          query={history}
          empty="No loan history yet"
          columns={['Device', 'Borrower', 'Issued', 'Returned', 'Duration']}
          render={(l) => (
            <tr key={l.device_loan_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
              <td className="px-3 py-2"><div className="font-medium">{l.product_name}</div><MonoId value={l.imei} /></td>
              <td className="px-3 py-2">{l.borrower_name}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.issued_at)}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.returned_at)}{l.damage_noted ? <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>Damage</span> : null}</td>
              <td className="px-3 py-2">{l.days_out} day(s)</td>
            </tr>
          )}
        />
      )}

      {grantFor && <GrantModal device={grantFor} onClose={() => setGrantFor(null)} onDone={() => { setGrantFor(null); refreshAll(); }} />}
      {returnFor && <ReturnModal loan={returnFor} onClose={() => setReturnFor(null)} onDone={() => { setReturnFor(null); refreshAll(); }} />}
    </div>
  );
}

function StatTile({ label, value, icon, color, onClick }: { label: string; value: number | string; icon: React.ReactNode; color: string; onClick: () => void }) {
  return (
    <button type="button" className="card p-4 text-left hover:shadow-md" onClick={onClick}>
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-600)' }}>{icon} {label}</div>
      <div className="text-3xl font-bold mt-1" style={{ color }}>{value}</div>
    </button>
  );
}

/** Minimal SVG donut: available (teal) vs on-loan (purple). */
function Donut({ available, onLoan }: { available: number; onLoan: number }) {
  const total = available + onLoan || 1;
  const r = 30, c = 2 * Math.PI * r;
  const onLoanLen = (onLoan / total) * c;
  return (
    <svg viewBox="0 0 80 80" width="80" height="80" aria-label="Loan pool split">
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--wf-warranty)" strokeWidth="12" />
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--wf-oow)" strokeWidth="12"
        strokeDasharray={`${onLoanLen} ${c - onLoanLen}`} strokeDashoffset={c / 4} transform="rotate(-90 40 40)" />
      <text x="40" y="44" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--ink-900)">{total}</text>
    </svg>
  );
}

function LoanTable({ query, empty, columns, render }: {
  query: { isLoading: boolean; isError: boolean; data?: { items: LoanRow[] }; refetch: () => void };
  empty: string; columns: string[]; render: (l: LoanRow) => React.ReactNode;
}) {
  return (
    <div className="card overflow-hidden">
      {query.isLoading && <SkeletonRows rows={6} />}
      {query.isError && <ErrorState message="Could not load loans" onRetry={() => query.refetch()} />}
      {query.data?.items.length === 0 && <EmptyState title={empty} />}
      {(query.data?.items.length ?? 0) > 0 && (
        <table className="w-full text-sm">
          <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
            {columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}
          </tr></thead>
          <tbody>{query.data!.items.map(render)}</tbody>
        </table>
      )}
    </div>
  );
}

function GrantModal({ device, onClose, onDone }: { device: PoolDevice; onClose: () => void; onDone: () => void }) {
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerMsisdn, setBorrowerMsisdn] = useState('');
  const [borrowerEmail, setBorrowerEmail] = useState('');
  const [expectedReturnAt, setExpectedReturnAt] = useState('');
  const [reason, setReason] = useState('');
  const [conditionOut, setConditionOut] = useState('');
  const [error, setError] = useState('');

  const grant = useMutation({
    mutationFn: () => api('/api/v1/device-loans', {
      method: 'POST', idempotencyKey: crypto.randomUUID(),
      body: {
        imei: device.imei, borrowerName,
        borrowerMsisdn: borrowerMsisdn.replace(/\D/g, '') || undefined,
        borrowerEmail: borrowerEmail || undefined,
        expectedReturnAt: expectedReturnAt || undefined,
        reason: reason || undefined, conditionOut: conditionOut || undefined,
      },
    }),
    onSuccess: onDone,
    onError: (e) => setError(e instanceof ApiProblem ? e.message : 'Grant failed'),
  });

  return (
    <ModalShell title="Grant loan" onClose={onClose}>
      <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
        <div className="font-semibold">{device.productName}</div>
        <div style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={device.imei} /> · {device.itemCategory}</div>
      </div>
      <label className="text-sm font-medium">Borrower name <span style={{ color: 'var(--emtel-red-text)' }}>*</span><input value={borrowerName} onChange={(e) => setBorrowerName(e.target.value)} placeholder="Customer / staff name" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-medium">Mobile<input className="mono" value={borrowerMsisdn} onChange={(e) => setBorrowerMsisdn(e.target.value.replace(/\D/g, ''))} /></label>
        <label className="text-sm font-medium">Expected return<input type="date" value={expectedReturnAt} onChange={(e) => setExpectedReturnAt(e.target.value)} /></label>
      </div>
      <label className="text-sm font-medium">Email<input type="email" value={borrowerEmail} onChange={(e) => setBorrowerEmail(e.target.value)} /></label>
      <label className="text-sm font-medium">Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. handset in for repair" /></label>
      <label className="text-sm font-medium">Condition on issue<textarea rows={2} value={conditionOut} onChange={(e) => setConditionOut(e.target.value)} placeholder="Cosmetic condition, accessories handed over…" /></label>
      {error && <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>}
      <ModalButtons onClose={onClose} onSubmit={() => grant.mutate()} submitLabel={grant.isPending ? 'Granting…' : 'Grant loan'} disabled={borrowerName.trim().length < 2 || grant.isPending} />
    </ModalShell>
  );
}

function ReturnModal({ loan, onClose, onDone }: { loan: LoanRow; onClose: () => void; onDone: () => void }) {
  const [damageNoted, setDamageNoted] = useState(false);
  const [conditionIn, setConditionIn] = useState('');
  const ret = useMutation({
    mutationFn: () => api(`/api/v1/device-loans/${loan.device_loan_id}/return`, { method: 'POST', idempotencyKey: crypto.randomUUID(), body: { damageNoted, conditionIn: conditionIn || undefined } }),
    onSuccess: onDone,
  });
  return (
    <ModalShell title="Return loan device" onClose={onClose}>
      <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
        <div className="font-semibold">{loan.product_name}</div>
        <div style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={loan.imei} /> · borrowed by {loan.borrower_name}</div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="w-auto" checked={damageNoted} onChange={(e) => setDamageNoted(e.target.checked)} /> Damage noted on return</label>
      <label className="text-sm font-medium">Condition on return<textarea rows={2} value={conditionIn} onChange={(e) => setConditionIn(e.target.value)} placeholder="Any damage / missing accessories…" /></label>
      <ModalButtons onClose={onClose} onSubmit={() => ret.mutate()} submitLabel={ret.isPending ? 'Returning…' : 'Confirm return'} disabled={ret.isPending} />
    </ModalShell>
  );
}

function ModalShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center" style={{ background: 'rgb(17 17 17 / 0.4)' }} onClick={onClose}>
      <div className="card p-6 w-[32rem] max-h-[90vh] overflow-auto flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-semibold text-lg">{title}</h2>
        {children}
      </div>
    </div>
  );
}
function ModalButtons({ onClose, onSubmit, submitLabel, disabled }: { onClose: () => void; onSubmit: () => void; submitLabel: string; disabled: boolean }) {
  return (
    <div className="flex gap-2 justify-end pt-1">
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={disabled} onClick={onSubmit}>{submitLabel}</button>
    </div>
  );
}
