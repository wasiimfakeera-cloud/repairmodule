/**
 * On Loan module — POS-backed loaner devices (Customer Ops, CUSOPSL).
 * Eligibility is read live from Oracle POS; allocation state is owned by the
 * repair module so a device can't be loaned twice until released.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Building2, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Download, History, Pencil,
  RefreshCw, Search, Smartphone, Undo2, User, UserPlus,
} from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { EmptyState, ErrorState, MonoId, SkeletonRows } from '../components/ui';
import { useAuthStore } from '../lib/auth';

interface PoolDevice {
  imei: string; productName: string; productCode: string; itemCategory: string; subStatus: string;
  locationName: string; costPrice: number; onLoan: boolean;
  loan: { deviceLoanId: number; borrowerName: string; borrowerMsisdn: string | null; borrowerEmail: string | null; issuedAt: string; expectedReturnAt: string | null } | null;
}
interface DeviceHistory {
  imei: string; productName: string | null; totalLoans: number; timesReturned: number; currentlyOnLoan: boolean;
  items: LoanRow[];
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
interface CrmCustomer {
  found: boolean; msisdn: string; fullName: string | null; email: string | null;
  customerType: 'INDIVIDUAL' | 'CORPORATE'; corporateName: string | null; brn: string | null;
  crmCustId: string | null; address: string | null; accountType: string | null; status: string | null; resultDesc?: string;
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-MU', { timeZone: 'Indian/Mauritius', dateStyle: 'medium' }) : '—');
const up = (s: string | null | undefined) => (s ?? '').toUpperCase();
const brandOf = (name: string) => ((name || '').trim().split(/\s+/)[0] ?? '').toUpperCase();
const PAGE = 12;

/** Build + download a CSV (Excel-friendly, UTF-8 BOM). */
function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

type Tab = 'available' | 'onloan' | 'history';

export function DeviceLoans() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canLoan = user?.roles.some((r) => ['STORE_AGENT', 'CX_AGENT', 'WAREHOUSE_MANAGER', 'ADMIN'].includes(r));
  const [tab, setTab] = useState<Tab>('available');
  const [q, setQ] = useState('');
  const [brand, setBrand] = useState('');
  const [condition, setCondition] = useState('');
  const [page, setPage] = useState(0);
  const [grantFor, setGrantFor] = useState<PoolDevice | null>(null);
  const [returnFor, setReturnFor] = useState<LoanRow | null>(null);
  const [historyImei, setHistoryImei] = useState<string | null>(null);

  useEffect(() => { setPage(0); }, [q, brand, condition, tab]);

  const summary = useQuery({ queryKey: ['dl-summary'], queryFn: () => api<Summary>('/api/v1/device-loans/summary'), refetchInterval: 60_000 });
  const pool = useQuery({ queryKey: ['dl-pool'], queryFn: () => api<{ items: PoolDevice[] }>(`/api/v1/device-loans/pool`), enabled: tab === 'available' });
  const active = useQuery({ queryKey: ['dl-active'], queryFn: () => api<{ items: LoanRow[] }>(`/api/v1/device-loans?status=ON_LOAN`), enabled: tab === 'onloan' });
  const history = useQuery({ queryKey: ['dl-history'], queryFn: () => api<{ items: LoanRow[] }>(`/api/v1/device-loans?status=RETURNED`), enabled: tab === 'history' });

  const refreshAll = () => ['dl-summary', 'dl-pool', 'dl-active', 'dl-history'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const s = summary.data;
  const util = s && s.eligibleTotal > 0 ? Math.round((s.onLoan / s.eligibleTotal) * 100) : 0;

  // ── filtering (client-side over the loaded list) ──
  const matchText = (hay: string[], needle: string) => !needle || hay.some((h) => (h || '').toLowerCase().includes(needle.toLowerCase()));

  const availFiltered = useMemo(() => (pool.data?.items ?? []).filter((d) =>
    matchText([d.imei, d.productName], q) && (!brand || brandOf(d.productName) === brand) && (!condition || up(d.subStatus) === condition)
  ), [pool.data, q, brand, condition]);

  const filterLoans = (rows: LoanRow[]) => rows.filter((l) =>
    matchText([l.imei, l.product_name, l.borrower_name], q) && (!brand || brandOf(l.product_name) === brand)
  );
  const activeFiltered = useMemo(() => filterLoans(active.data?.items ?? []), [active.data, q, brand]); // eslint-disable-line react-hooks/exhaustive-deps
  const historyFiltered = useMemo(() => filterLoans(history.data?.items ?? []), [history.data, q, brand]); // eslint-disable-line react-hooks/exhaustive-deps

  // brand + condition options from the active tab's data
  const brands = useMemo(() => {
    const names = tab === 'available' ? (pool.data?.items ?? []).map((d) => d.productName)
      : tab === 'onloan' ? (active.data?.items ?? []).map((l) => l.product_name)
        : (history.data?.items ?? []).map((l) => l.product_name);
    return [...new Set(names.map(brandOf))].filter(Boolean).sort();
  }, [tab, pool.data, active.data, history.data]);
  const conditions = useMemo(() => [...new Set((pool.data?.items ?? []).map((d) => up(d.subStatus)))].filter(Boolean).sort(), [pool.data]);

  const rows = tab === 'available' ? availFiltered : tab === 'onloan' ? activeFiltered : historyFiltered;
  const pageRows = rows.slice(page * PAGE, page * PAGE + PAGE);

  /** Export the current (filtered) tab to CSV — on-loan rows carry borrower + loan date. */
  const exportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    if (tab === 'available') {
      downloadCsv(`device-loans-all-${stamp}.csv`,
        ['IMEI/Serial', 'Product', 'Category', 'Condition', 'Status', 'Borrower', 'Borrower mobile', 'Borrower email', 'Loan date', 'Expected return'],
        availFiltered.map((d) => [
          d.imei, up(d.productName), up(d.itemCategory), up(d.subStatus), d.onLoan ? 'ON LOAN' : 'AVAILABLE',
          d.loan ? up(d.loan.borrowerName) : '', d.loan?.borrowerMsisdn ?? '', d.loan?.borrowerEmail ?? '',
          d.loan ? fmt(d.loan.issuedAt) : '', d.loan?.expectedReturnAt ? fmtDate(d.loan.expectedReturnAt) : '',
        ]));
    } else if (tab === 'onloan') {
      downloadCsv(`device-loans-onloan-${stamp}.csv`,
        ['IMEI/Serial', 'Product', 'Borrower', 'Mobile', 'Email', 'Loan date', 'Expected return', 'Days out', 'Overdue', 'Issued by', 'Reason'],
        activeFiltered.map((l) => [
          l.imei, up(l.product_name), up(l.borrower_name), l.borrower_msisdn ?? '', l.borrower_email ?? '',
          fmt(l.issued_at), l.expected_return_at ? fmtDate(l.expected_return_at) : '', l.days_out, l.overdue ? 'YES' : '', l.issued_by_name, l.reason ?? '',
        ]));
    } else {
      downloadCsv(`device-loans-history-${stamp}.csv`,
        ['IMEI/Serial', 'Product', 'Borrower', 'Mobile', 'Loan date', 'Return date', 'Duration (days)', 'Damage', 'Issued by', 'Returned by'],
        historyFiltered.map((l) => [
          l.imei, up(l.product_name), up(l.borrower_name), l.borrower_msisdn ?? '',
          fmt(l.issued_at), fmt(l.returned_at), l.days_out, l.damage_noted ? 'YES' : '', l.issued_by_name, l.returned_by_name ?? '',
        ]));
    }
  };

  const tabBtn = (t: Tab, label: string, count?: number) => (
    <button key={t} type="button" className="px-4 py-1.5 rounded-full text-sm font-medium inline-flex items-center gap-2"
      style={{ background: tab === t ? 'var(--emtel-black)' : 'var(--surface-1)', color: tab === t ? '#fff' : 'var(--ink-600)', border: '1px solid var(--line)' }}
      onClick={() => { setTab(t); setBrand(''); setCondition(''); }}>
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
        <button type="button" className="btn-secondary ml-auto inline-flex items-center gap-2 text-sm" onClick={refreshAll}><RefreshCw size={14} /> Refresh</button>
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

      {/* Tabs */}
      <div className="flex gap-1">
        {tabBtn('available', 'Available', s?.available)}
        {tabBtn('onloan', 'On loan', s?.onLoan)}
        {tabBtn('history', 'History', s?.returnedTotal)}
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative w-72">
          <Search size={15} className="absolute left-3 top-2.5" style={{ color: 'var(--ink-400)' }} />
          <input className="pl-9" placeholder="Search device / IMEI / borrower" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="text-sm inline-flex items-center gap-2">
          <span style={{ color: 'var(--ink-600)' }}>Brand</span>
          <select className="w-44" value={brand} onChange={(e) => setBrand(e.target.value)}>
            <option value="">All brands</option>
            {brands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        {tab === 'available' && (
          <label className="text-sm inline-flex items-center gap-2">
            <span style={{ color: 'var(--ink-600)' }}>Condition</span>
            <select className="w-40" value={condition} onChange={(e) => setCondition(e.target.value)}>
              <option value="">All</option>
              {conditions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        {(q || brand || condition) && (
          <button type="button" className="btn-secondary text-xs" onClick={() => { setQ(''); setBrand(''); setCondition(''); }}>Clear</button>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs" style={{ color: 'var(--ink-400)' }}>
            {rows.length > 0 ? `Showing ${page * PAGE + 1}–${Math.min((page + 1) * PAGE, rows.length)} of ${rows.length}` : ''}
          </span>
          <button type="button" className="btn-secondary text-sm inline-flex items-center gap-2" disabled={rows.length === 0} onClick={exportCsv}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      {/* Tables */}
      {tab === 'available' && (
        <TableShell loading={pool.isLoading} error={pool.isError} onRetry={() => pool.refetch()} empty={rows.length === 0} emptyText="No matching devices"
          head={['Device', 'IMEI / serial', 'Condition', 'Status', '']}>
          {(pageRows as PoolDevice[]).map((d) => (
            <tr key={d.imei} className="border-t" style={{ borderColor: 'var(--line)' }}>
              <td className="px-3 py-2">
                <button type="button" className="font-medium text-left hover:underline inline-flex items-center gap-1" onClick={() => setHistoryImei(d.imei)} title="View loan history">
                  {up(d.productName)} <History size={12} style={{ color: 'var(--ink-400)' }} />
                </button>
                <div className="text-xs" style={{ color: 'var(--ink-400)' }}>{up(d.itemCategory)}</div>
              </td>
              <td className="px-3 py-2"><MonoId value={d.imei} /></td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{up(d.subStatus)}</td>
              <td className="px-3 py-2">
                {d.onLoan
                  ? <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: 'var(--wf-oow-tint)', color: 'var(--wf-oow)' }}>ON LOAN · {up(d.loan?.borrowerName)}</span>
                  : <span className="px-2 py-0.5 rounded-full text-xs font-semibold" style={{ background: 'var(--wf-warranty-tint)', color: 'var(--sla-good)' }}>AVAILABLE</span>}
              </td>
              <td className="px-3 py-2 text-right">
                {canLoan && !d.onLoan && <button type="button" className="btn-primary text-xs inline-flex items-center gap-1" onClick={() => setGrantFor(d)}><UserPlus size={13} /> Grant loan</button>}
              </td>
            </tr>
          ))}
        </TableShell>
      )}

      {tab === 'onloan' && (
        <TableShell loading={active.isLoading} error={active.isError} onRetry={() => active.refetch()} empty={rows.length === 0} emptyText="No devices currently on loan"
          head={['Device', 'Borrower', 'Issued', 'Expected return', '']}>
          {(pageRows as LoanRow[]).map((l) => (
            <tr key={l.device_loan_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
              <td className="px-3 py-2">
                <button type="button" className="font-medium text-left hover:underline inline-flex items-center gap-1" onClick={() => setHistoryImei(l.imei)} title="View loan history">
                  {up(l.product_name)} <History size={12} style={{ color: 'var(--ink-400)' }} />
                </button>
                <div><MonoId value={l.imei} /></div>
              </td>
              <td className="px-3 py-2">{up(l.borrower_name)}{l.borrower_msisdn ? <span className="mono text-xs ml-1" style={{ color: 'var(--ink-400)' }}>{l.borrower_msisdn}</span> : null}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.issued_at)} · {l.days_out}d</td>
              <td className="px-3 py-2">{l.expected_return_at ? fmtDate(l.expected_return_at) : '—'}{l.overdue ? <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>OVERDUE</span> : null}</td>
              <td className="px-3 py-2 text-right">{canLoan && <button type="button" className="btn-secondary text-xs inline-flex items-center gap-1" onClick={() => setReturnFor(l)}><Undo2 size={13} /> Return</button>}</td>
            </tr>
          ))}
        </TableShell>
      )}

      {tab === 'history' && (
        <TableShell loading={history.isLoading} error={history.isError} onRetry={() => history.refetch()} empty={rows.length === 0} emptyText="No loan history yet"
          head={['Device', 'Borrower', 'Issued', 'Returned', 'Duration']}>
          {(pageRows as LoanRow[]).map((l) => (
            <tr key={l.device_loan_id} className="border-t" style={{ borderColor: 'var(--line)' }}>
              <td className="px-3 py-2">
                <button type="button" className="font-medium text-left hover:underline inline-flex items-center gap-1" onClick={() => setHistoryImei(l.imei)} title="View loan history">
                  {up(l.product_name)} <History size={12} style={{ color: 'var(--ink-400)' }} />
                </button>
                <div><MonoId value={l.imei} /></div>
              </td>
              <td className="px-3 py-2">{up(l.borrower_name)}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.issued_at)}</td>
              <td className="px-3 py-2" style={{ color: 'var(--ink-600)' }}>{fmt(l.returned_at)}{l.damage_noted ? <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>DAMAGE</span> : null}</td>
              <td className="px-3 py-2">{l.days_out} day(s)</td>
            </tr>
          ))}
        </TableShell>
      )}

      {/* Pager */}
      {rows.length > PAGE && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeft size={15} /> Prev</button>
          <span className="text-sm" style={{ color: 'var(--ink-600)' }}>Page {page + 1} of {Math.ceil(rows.length / PAGE)}</span>
          <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight size={15} /></button>
        </div>
      )}

      {grantFor && <GrantModal device={grantFor} onClose={() => setGrantFor(null)} onDone={() => { setGrantFor(null); refreshAll(); }} />}
      {returnFor && <ReturnModal loan={returnFor} onClose={() => setReturnFor(null)} onDone={() => { setReturnFor(null); refreshAll(); }} />}
      {historyImei && <DeviceHistoryModal imei={historyImei} onClose={() => setHistoryImei(null)} />}
    </div>
  );
}

/** Per-device loan timeline — loaned / returned / re-loaned / re-returned … */
function DeviceHistoryModal({ imei, onClose }: { imei: string; onClose: () => void }) {
  const h = useQuery({ queryKey: ['dl-device-history', imei], queryFn: () => api<DeviceHistory>(`/api/v1/device-loans/device/${encodeURIComponent(imei)}/history`) });
  const d = h.data;
  return (
    <ModalShell title="Device loan history" onClose={onClose}>
      <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
        <div className="font-semibold">{up(d?.productName) || 'Device'}</div>
        <div style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={imei} /></div>
        {d && (
          <div className="flex gap-4 mt-2 text-xs" style={{ color: 'var(--ink-600)' }}>
            <span><b style={{ color: 'var(--ink-900)' }}>{d.totalLoans}</b> total loans</span>
            <span><b style={{ color: 'var(--ink-900)' }}>{d.timesReturned}</b> returned</span>
            <span style={{ color: d.currentlyOnLoan ? 'var(--wf-oow)' : 'var(--sla-good)' }}>{d.currentlyOnLoan ? 'Currently ON LOAN' : 'Currently available'}</span>
          </div>
        )}
      </div>
      {h.isLoading && <SkeletonRows rows={3} />}
      {d && d.items.length === 0 && <EmptyState title="No loan history for this device" hint="It has never been loaned out." />}
      {d && d.items.length > 0 && (
        <div className="flex flex-col gap-3 max-h-[55vh] overflow-auto pr-1">
          {d.items.map((l, i) => {
            const onLoan = l.status === 'ON_LOAN';
            const accent = onLoan ? 'var(--wf-oow)' : 'var(--sla-good)';
            return (
              <div key={l.device_loan_id} className="flex gap-3">
                <div className="flex flex-col items-center pt-1">
                  <div className="w-3 h-3 rounded-full" style={{ background: accent }} />
                  {i < d.items.length - 1 && <div className="w-px flex-1 mt-1" style={{ background: 'var(--line)' }} />}
                </div>
                <div className="pb-2 flex-1 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{up(l.borrower_name)}</span>
                    {l.borrower_msisdn && <span className="mono text-xs" style={{ color: 'var(--ink-400)' }}>{l.borrower_msisdn}</span>}
                    <span className="px-1.5 py-0.5 rounded text-[11px] font-bold" style={{ background: onLoan ? 'var(--wf-oow-tint)' : 'var(--wf-warranty-tint)', color: accent }}>
                      {onLoan ? 'ON LOAN' : 'RETURNED'}
                    </span>
                    {l.damage_noted ? <span className="px-1.5 py-0.5 rounded text-[11px] font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>DAMAGE</span> : null}
                  </div>
                  <div style={{ color: 'var(--ink-600)' }}>
                    {fmt(l.issued_at)} → {l.returned_at ? fmt(l.returned_at) : 'now'} · {l.days_out} day(s)
                  </div>
                  <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
                    Issued by {l.issued_by_name}{l.returned_by_name ? ` · returned to ${l.returned_by_name}` : ''}{l.reason ? ` · ${l.reason}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex justify-end"><button type="button" className="btn-secondary" onClick={onClose}>Close</button></div>
    </ModalShell>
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

function Donut({ available, onLoan }: { available: number; onLoan: number }) {
  const total = available + onLoan || 1;
  const r = 30, c = 2 * Math.PI * r;
  const onLoanLen = (onLoan / total) * c;
  return (
    <svg viewBox="0 0 80 80" width="80" height="80" aria-label="Loan pool split">
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--wf-warranty)" strokeWidth="12" />
      <circle cx="40" cy="40" r={r} fill="none" stroke="var(--wf-oow)" strokeWidth="12" strokeDasharray={`${onLoanLen} ${c - onLoanLen}`} strokeDashoffset={c / 4} transform="rotate(-90 40 40)" />
      <text x="40" y="44" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--ink-900)">{total}</text>
    </svg>
  );
}

function TableShell({ loading, error, onRetry, empty, emptyText, head, children }: {
  loading: boolean; error: boolean; onRetry: () => void; empty: boolean; emptyText: string; head: string[]; children: React.ReactNode;
}) {
  return (
    <div className="card overflow-hidden">
      {loading && <SkeletonRows rows={8} />}
      {error && <ErrorState message="Could not load data" onRetry={onRetry} />}
      {!loading && !error && empty && <EmptyState title={emptyText} hint="Adjust the search or filters." />}
      {!loading && !error && !empty && (
        <table className="w-full text-sm">
          <thead><tr style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }} className="text-left">
            {head.map((h, i) => <th key={i} className="px-3 py-2 font-medium">{h}</th>)}
          </tr></thead>
          <tbody>{children}</tbody>
        </table>
      )}
    </div>
  );
}

/** Grant modal — CRM customer lookup (same as Create Repair) + manual fallback. */
function GrantModal({ device, onClose, onDone }: { device: PoolDevice; onClose: () => void; onDone: () => void }) {
  const [msisdn, setMsisdn] = useState('');
  const [crm, setCrm] = useState<CrmCustomer | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualMsisdn, setManualMsisdn] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [lookupMsg, setLookupMsg] = useState('');
  const [expectedReturnAt, setExpectedReturnAt] = useState('');
  const [reason, setReason] = useState('');
  const [conditionOut, setConditionOut] = useState('');
  const [error, setError] = useState('');

  const lookup = useMutation({
    mutationFn: () => api<CrmCustomer>(`/api/v1/customers/lookup?msisdn=${msisdn.replace(/\D/g, '')}`),
    onSuccess: (c) => {
      if (c.found) { setCrm(c); setManualMode(false); setLookupMsg(''); }
      else { setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, '')); setLookupMsg('No customer found in CRM — capture the borrower manually.'); }
    },
    onError: (e) => { setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, '')); setLookupMsg(e instanceof ApiProblem ? `${e.message} — capture manually.` : 'CRM unavailable — capture manually.'); },
  });
  const reset = () => { setCrm(null); setManualMode(false); setLookupMsg(''); setManualName(''); setManualEmail(''); };

  const borrower = crm?.found
    ? { name: crm.fullName ?? '', msisdn: crm.msisdn || undefined, email: crm.email ?? undefined }
    : { name: manualName, msisdn: manualMsisdn.replace(/\D/g, '') || undefined, email: manualEmail || undefined };
  const borrowerReady = borrower.name.trim().length >= 2;

  const grant = useMutation({
    mutationFn: () => api('/api/v1/device-loans', {
      method: 'POST', idempotencyKey: crypto.randomUUID(),
      body: {
        imei: device.imei, borrowerName: borrower.name, borrowerMsisdn: borrower.msisdn, borrowerEmail: borrower.email,
        expectedReturnAt: expectedReturnAt || undefined, reason: reason || undefined, conditionOut: conditionOut || undefined,
      },
    }),
    onSuccess: onDone,
    onError: (e) => setError(e instanceof ApiProblem ? e.message : 'Grant failed'),
  });

  return (
    <ModalShell title="Grant loan" onClose={onClose}>
      <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
        <div className="font-semibold">{up(device.productName)}</div>
        <div style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={device.imei} /> · {up(device.itemCategory)}</div>
      </div>

      {/* Borrower — CRM lookup */}
      <div className="text-sm font-medium">Borrower</div>
      {!crm?.found && !manualMode && (
        <div className="flex items-end gap-2">
          <label className="text-sm font-medium flex-1">Mobile number (CRM lookup)
            <input className="mono" value={msisdn} maxLength={15} placeholder="e.g. 57271967" onChange={(e) => setMsisdn(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && msisdn.replace(/\D/g, '').length >= 7) lookup.mutate(); }} />
          </label>
          <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={msisdn.replace(/\D/g, '').length < 7 || lookup.isPending} onClick={() => lookup.mutate()}>
            <Search size={15} /> {lookup.isPending ? 'Looking up…' : 'Look up'}
          </button>
        </div>
      )}
      {lookupMsg && !crm?.found && <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }}>{lookupMsg}</div>}

      {crm?.found && (
        <div className="rounded-lg p-3 flex flex-col gap-2" style={{ background: 'var(--surface-2)' }}>
          <div className="flex items-center gap-2">
            <div className="flex items-center justify-center w-8 h-8 rounded-full text-white" style={{ background: crm.customerType === 'CORPORATE' ? 'var(--wf-oow)' : 'var(--wf-warranty)' }}>
              {crm.customerType === 'CORPORATE' ? <Building2 size={16} /> : <User size={16} />}
            </div>
            <div className="flex-1">
              <div className="font-semibold flex items-center gap-2">{crm.fullName}<span className="inline-flex items-center gap-1 text-xs" style={{ color: 'var(--sla-good)' }}><Check size={12} /> Found in CRM</span></div>
              <div className="text-xs" style={{ color: 'var(--ink-400)' }}>{crm.customerType === 'CORPORATE' ? 'Corporate' : 'Individual'} customer</div>
            </div>
            <button type="button" className="btn-secondary text-xs inline-flex items-center gap-1" onClick={reset}><Pencil size={12} /> Change</button>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <div><span className="text-xs" style={{ color: 'var(--ink-400)' }}>Mobile</span><div><MonoId value={crm.msisdn} /></div></div>
            <div><span className="text-xs" style={{ color: 'var(--ink-400)' }}>Email</span><div>{crm.email ?? '—'}</div></div>
          </div>
        </div>
      )}

      {manualMode && !crm?.found && (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium">Full name <span style={{ color: 'var(--emtel-red-text)' }}>*</span><input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Borrower name" /></label>
            <label className="text-sm font-medium">Mobile<input className="mono" value={manualMsisdn} onChange={(e) => setManualMsisdn(e.target.value.replace(/\D/g, ''))} /></label>
            <label className="text-sm font-medium col-span-2">Email<input type="email" value={manualEmail} onChange={(e) => setManualEmail(e.target.value)} /></label>
          </div>
          <button type="button" className="btn-secondary text-xs self-start" onClick={reset}>← Back to CRM lookup</button>
        </div>
      )}

      {/* Loan details */}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-medium">Expected return<input type="date" value={expectedReturnAt} onChange={(e) => setExpectedReturnAt(e.target.value)} /></label>
        <label className="text-sm font-medium">Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. handset in for repair" /></label>
      </div>
      <label className="text-sm font-medium">Condition on issue<textarea rows={2} value={conditionOut} onChange={(e) => setConditionOut(e.target.value)} placeholder="Cosmetic condition, accessories handed over…" /></label>

      {error && <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>}
      <ModalButtons onClose={onClose} onSubmit={() => grant.mutate()} submitLabel={grant.isPending ? 'Granting…' : 'Grant loan'} disabled={!borrowerReady || grant.isPending} />
      {!borrowerReady && <div className="text-xs" style={{ color: 'var(--ink-400)' }}>Look up or enter the borrower to grant the loan.</div>}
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
        <div className="font-semibold">{up(loan.product_name)}</div>
        <div style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={loan.imei} /> · borrowed by {up(loan.borrower_name)}</div>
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
      <div className="card p-6 w-[34rem] max-h-[92vh] overflow-auto flex flex-col gap-3" onClick={(e) => e.stopPropagation()}>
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
