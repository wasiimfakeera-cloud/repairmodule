import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Building2, Check, Pencil, Search, User } from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { MonoId } from '../components/ui';
import { isValidImei, FAULT_CATEGORIES } from '@rms/shared';
import type { WorkflowType } from '@rms/shared';

interface PosLookup {
  pos: {
    imei: string; brand: string; model: string; posInvoiceNo: string | null; saleDate: string | null;
    warrantyEnd: string | null; inWarranty: boolean; warrantyDaysRemaining: number;
  } | null;
}

interface CrmCustomer {
  found: boolean;
  msisdn: string;
  fullName: string | null;
  email: string | null;
  customerType: 'INDIVIDUAL' | 'CORPORATE';
  corporateName: string | null;
  brn: string | null;
  crmCustId: string | null;
  subscriberKey: string | null;
  address: string | null;
  accountType: string | null;
  status: string | null;
  resultDesc?: string;
}

export function CreateRepair() {
  const navigate = useNavigate();
  const [imei, setImei] = useState('');
  const [faultCategory, setFaultCategory] = useState('SCREEN');
  const [faultDescription, setFaultDescription] = useState('');
  const [workflowType, setWorkflowType] = useState<WorkflowType>('WARRANTY');
  const [warrantyOverride, setWarrantyOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [condition, setCondition] = useState({
    screen: 'OK', housing: 'OK', buttons: 'OK', liquidIndicator: 'CLEAR', powersOn: true,
  });
  const [error, setError] = useState('');

  // ── Customer (CRM lookup) ──────────────────────────────────
  const [msisdn, setMsisdn] = useState('');
  const [crm, setCrm] = useState<CrmCustomer | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualMsisdn, setManualMsisdn] = useState('');
  const [lookupMsg, setLookupMsg] = useState('');

  const imeiValid = isValidImei(imei);

  const posQ = useQuery({
    queryKey: ['pos-lookup', imei],
    queryFn: () => api<PosLookup>(`/api/v1/lookup/device/${imei}`),
    enabled: imeiValid,
  });
  const pos = posQ.data?.pos ?? null;

  // auto-suggest workflow from warranty verdict
  useMemo(() => {
    if (pos) setWorkflowType(pos.inWarranty ? 'WARRANTY' : 'OOW');
  }, [pos]);

  const lookup = useMutation({
    mutationFn: () => api<CrmCustomer>(`/api/v1/customers/lookup?msisdn=${msisdn.replace(/\D/g, '')}`),
    onSuccess: (c) => {
      if (c.found) {
        setCrm(c);
        setManualMode(false);
        setLookupMsg('');
      } else {
        setCrm(null);
        setManualMode(true);
        setManualMsisdn(msisdn.replace(/\D/g, ''));
        setLookupMsg('No customer found for this number in CRM — capture the details manually below.');
      }
    },
    onError: (e) => {
      setCrm(null);
      setManualMode(true);
      setManualMsisdn(msisdn.replace(/\D/g, ''));
      setLookupMsg(e instanceof ApiProblem ? `${e.message} — capture manually below.` : 'CRM unavailable — capture manually below.');
    },
  });

  const resetCustomer = () => {
    setCrm(null);
    setManualMode(false);
    setLookupMsg('');
    setManualName('');
    setManualEmail('');
  };

  /** The customer that will be submitted, from CRM or manual entry. */
  const resolvedCustomer =
    crm?.found
      ? {
          customerType: crm.customerType,
          clmRef: crm.crmCustId ?? undefined,
          fullName: crm.fullName ?? '',
          msisdn: crm.msisdn,
          email: crm.email ?? undefined,
          corporateName: crm.corporateName ?? undefined,
        }
      : manualMode
        ? {
            customerType: 'INDIVIDUAL' as const,
            fullName: manualName,
            msisdn: manualMsisdn.replace(/\D/g, '') || undefined,
            email: manualEmail || undefined,
          }
        : null;

  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);

  const capture = useMutation({
    mutationFn: () =>
      api<{ repairOrderId: number; roNumber: string }>('/api/v1/repair-orders', {
        method: 'POST',
        idempotencyKey,
        body: {
          imei,
          workflowType,
          faultCategory,
          faultDescription,
          condition: { ...condition, accessories: [] },
          warrantyOverride,
          overrideReason: warrantyOverride ? overrideReason : undefined,
          customer: resolvedCustomer,
          device: {
            brand: pos?.brand ?? 'Unknown',
            model: pos?.model ?? 'Unknown',
            posInvoiceNo: pos?.posInvoiceNo ?? undefined,
            saleDate: pos?.saleDate ?? undefined,
            warrantyEnd: pos?.warrantyEnd ?? undefined,
          },
        },
      }),
    onSuccess: (res) => navigate(`/repairs/${res.repairOrderId}`),
    onError: (err) => setError(err instanceof ApiProblem ? err.message : 'Capture failed'),
  });

  const customerReady = Boolean(resolvedCustomer && (resolvedCustomer.fullName?.length ?? 0) >= 2);
  const canCapture =
    imeiValid && customerReady && faultDescription.length >= 5 &&
    (!warrantyOverride || overrideReason.length >= 5) && !capture.isPending;

  const checklistOption = (field: keyof typeof condition, value: string, label: string) => (
    <button
      key={`${field}:${value}`}
      type="button"
      className="px-3 py-1.5 rounded-lg text-sm border"
      style={{
        borderColor: condition[field] === value ? 'var(--emtel-red)' : 'var(--line)',
        background: condition[field] === value ? 'var(--emtel-red-tint)' : 'var(--surface-1)',
        fontWeight: condition[field] === value ? 600 : 400,
      }}
      onClick={() => setCondition((c) => ({ ...c, [field]: value }))}
    >
      {label}
    </button>
  );

  return (
    <div className="max-w-3xl flex flex-col gap-4">
      <h1 className="text-xl font-bold">Create repair order</h1>

      {/* 1 — Device */}
      <section className="card p-5 flex flex-col gap-3">
        <h2 className="font-semibold">1 · Device</h2>
        <label className="text-sm font-medium">
          IMEI (15 digits)
          <input
            className="mono text-lg tracking-wider"
            value={imei}
            autoFocus
            maxLength={15}
            onChange={(e) => setImei(e.target.value.replace(/\D/g, ''))}
            placeholder="354209…"
          />
        </label>
        {imei.length === 15 && !imeiValid && (
          <div className="text-sm" style={{ color: 'var(--emtel-red-text)' }}>IMEI failed Luhn check — re-scan or re-type.</div>
        )}
        {posQ.isFetching && <div className="skeleton h-16 w-full" />}
        {imeiValid && !posQ.isFetching && (
          pos ? (
            <div className="rounded-lg p-4 flex flex-col gap-1" style={{ background: 'var(--surface-2)' }}>
              <div className="font-semibold">{pos.brand} {pos.model}</div>
              <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
                Invoice <MonoId value={pos.posInvoiceNo ?? '—'} /> · sold {pos.saleDate ?? '—'}
              </div>
              <div
                className="mt-1 px-3 py-2 rounded-lg text-sm font-semibold"
                style={{
                  background: pos.inWarranty ? 'var(--surface-1)' : 'var(--sla-red-bg)',
                  color: pos.inWarranty ? 'var(--sla-good)' : 'var(--emtel-red-text)',
                  border: `1px solid ${pos.inWarranty ? 'var(--sla-good)' : 'var(--sla-red)'}`,
                }}
              >
                {pos.inWarranty ? `In warranty — ${pos.warrantyDaysRemaining} days remaining` : 'Out of warranty'}
              </div>
            </div>
          ) : (
            <div className="text-sm rounded-lg p-3" style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }}>
              Device not found in POS — capture will register it manually (warranty verdict unavailable).
            </div>
          )
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="w-auto" checked={warrantyOverride} onChange={(e) => setWarrantyOverride(e.target.checked)} />
          Override warranty decision (logged & Admin-reportable)
        </label>
        {warrantyOverride && (
          <input placeholder="Mandatory override reason" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
        )}
      </section>

      {/* 2 — Customer (CRM lookup) */}
      <section className="card p-5 flex flex-col gap-3">
        <h2 className="font-semibold">2 · Customer</h2>

        {/* Lookup bar — hidden once a customer is resolved */}
        {!crm?.found && !manualMode && (
          <div className="flex items-end gap-2">
            <label className="text-sm font-medium flex-1">
              Mobile number (CRM lookup)
              <input
                className="mono"
                value={msisdn}
                maxLength={15}
                placeholder="e.g. 57271967"
                onChange={(e) => setMsisdn(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => { if (e.key === 'Enter' && msisdn.replace(/\D/g, '').length >= 7) lookup.mutate(); }}
              />
            </label>
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-2"
              disabled={msisdn.replace(/\D/g, '').length < 7 || lookup.isPending}
              onClick={() => lookup.mutate()}
            >
              <Search size={15} /> {lookup.isPending ? 'Looking up…' : 'Look up'}
            </button>
          </div>
        )}

        {lookupMsg && !crm?.found && (
          <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }}>{lookupMsg}</div>
        )}

        {/* Found in CRM — display card */}
        {crm?.found && (
          <div className="rounded-lg p-4 flex flex-col gap-3" style={{ background: 'var(--surface-2)' }}>
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-9 h-9 rounded-full text-white" style={{ background: crm.customerType === 'CORPORATE' ? 'var(--wf-oow)' : 'var(--wf-warranty)' }}>
                {crm.customerType === 'CORPORATE' ? <Building2 size={18} /> : <User size={18} />}
              </div>
              <div>
                <div className="font-semibold flex items-center gap-2">
                  {crm.fullName}
                  <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--sla-good)' }}>
                    <Check size={13} /> Found in CRM
                  </span>
                </div>
                <div className="text-xs" style={{ color: 'var(--ink-400)' }}>
                  {crm.customerType === 'CORPORATE' ? 'Corporate customer' : 'Individual customer'}
                </div>
              </div>
              <button type="button" className="btn-secondary text-xs ml-auto inline-flex items-center gap-1" onClick={resetCustomer}>
                <Pencil size={12} /> Change
              </button>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <Field label="Mobile"><MonoId value={crm.msisdn} /></Field>
              <Field label="Email">{crm.email ?? '—'}</Field>
              <Field label="CRM customer ID"><MonoId value={crm.crmCustId ?? '—'} /></Field>
              <Field label="Account type">{crm.accountType ?? '—'}{crm.status ? ` · ${crm.status}` : ''}</Field>
              {crm.brn && <Field label="Business reg. no."><MonoId value={crm.brn} /></Field>}
              {crm.address && <Field label="Address" wide>{crm.address}</Field>}
            </div>
            {crm.customerType === 'CORPORATE' && (
              <div className="text-xs" style={{ color: 'var(--ink-600)' }}>
                Corporate customer — notification CC to the account manager applies where configured.
              </div>
            )}
          </div>
        )}

        {/* Not found / fallback — manual entry */}
        {manualMode && !crm?.found && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">
                Mobile number
                <input className="mono" value={manualMsisdn} maxLength={15} onChange={(e) => setManualMsisdn(e.target.value.replace(/\D/g, ''))} />
              </label>
              <label className="text-sm font-medium">
                Full name
                <input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Customer full name" />
              </label>
              <label className="text-sm font-medium col-span-2">
                Email
                <input type="email" value={manualEmail} onChange={(e) => setManualEmail(e.target.value)} placeholder="name@example.com" />
              </label>
            </div>
            <button type="button" className="btn-secondary text-xs self-start" onClick={resetCustomer}>
              ← Back to CRM lookup
            </button>
          </div>
        )}
      </section>

      {/* 3 — Fault & condition */}
      <section className="card p-5 flex flex-col gap-3">
        <h2 className="font-semibold">3 · Fault & condition</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            Fault category
            <select value={faultCategory} onChange={(e) => setFaultCategory(e.target.value)}>
              {FAULT_CATEGORIES.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}
            </select>
          </label>
        </div>
        <label className="text-sm font-medium">
          Description
          <textarea rows={2} value={faultDescription} onChange={(e) => setFaultDescription(e.target.value)} placeholder="Customer reports…" />
        </label>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Screen</span>{['OK', 'SCRATCHED', 'CRACKED'].map((v) => checklistOption('screen', v, v))}</div>
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Housing</span>{['OK', 'SCRATCHED', 'DENTED'].map((v) => checklistOption('housing', v, v))}</div>
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Liquid indicator</span>{['CLEAR', 'TRIGGERED'].map((v) => checklistOption('liquidIndicator', v, v))}</div>
        </div>
      </section>

      {/* 4 — Workflow */}
      <section className="card p-5 flex flex-col gap-3">
        <h2 className="font-semibold">4 · Workflow</h2>
        <div className="flex gap-2">
          {(['WARRANTY', 'OOW', 'OBF'] as const).map((w) => (
            <button
              key={w}
              type="button"
              className="px-4 py-2 rounded-lg border font-medium text-sm"
              style={{
                borderColor: workflowType === w ? 'var(--emtel-red)' : 'var(--line)',
                background: workflowType === w ? 'var(--emtel-red-tint)' : 'var(--surface-1)',
              }}
              onClick={() => setWorkflowType(w)}
            >
              {w === 'WARRANTY' ? 'Warranty' : w === 'OOW' ? 'Out of warranty' : 'Out-of-box failure'}
            </button>
          ))}
        </div>
        <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
          {workflowType === 'WARRANTY' && 'Phone is dispatched to head office for first diagnostic — no charge to the customer.'}
          {workflowType === 'OOW' && 'Head office diagnoses and issues a quote for customer approval before any repair starts.'}
          {workflowType === 'OBF' && 'Out-of-box failure — immediate replacement from store/requisitioned stock.'}
        </div>
      </section>

      {/* 5 — Capture */}
      {error && (
        <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>
      )}
      {!customerReady && (
        <div className="text-sm" style={{ color: 'var(--ink-400)' }}>Look up or enter the customer to enable capture.</div>
      )}
      <button type="button" className="btn-primary self-start px-8 py-3 text-base" disabled={!canCapture} onClick={() => capture.mutate()}>
        {capture.isPending ? 'Capturing…' : 'Capture repair order'}
      </button>
    </div>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <div className="text-xs" style={{ color: 'var(--ink-400)' }}>{label}</div>
      <div>{children}</div>
    </div>
  );
}
