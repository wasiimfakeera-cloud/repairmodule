import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiProblem } from '../lib/api';
import { MonoId } from '../components/ui';
import { isValidImei, FAULT_CATEGORIES } from '@rms/shared';
import type { WorkflowType } from '@rms/shared';

interface Lookup {
  pos: {
    imei: string; brand: string; model: string; posInvoiceNo: string | null; saleDate: string | null;
    warrantyEnd: string | null; inWarranty: boolean; warrantyDaysRemaining: number;
  } | null;
  clm: {
    clmRef: string; fullName: string; msisdn: string; email: string | null;
    customerType: 'INDIVIDUAL' | 'CORPORATE'; corporateName: string | null; accountManagerEmail: string | null;
  } | null;
}

export function CreateRepair() {
  const navigate = useNavigate();
  const [imei, setImei] = useState('');
  const [msisdn, setMsisdn] = useState('');
  const [faultCategory, setFaultCategory] = useState('SCREEN');
  const [faultDescription, setFaultDescription] = useState('');
  const [workflowType, setWorkflowType] = useState<WorkflowType>('WARRANTY');
  const [warrantyOverride, setWarrantyOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [condition, setCondition] = useState({
    screen: 'OK', housing: 'OK', buttons: 'OK', liquidIndicator: 'CLEAR', powersOn: true,
  });
  const [error, setError] = useState('');

  const imeiValid = isValidImei(imei);

  const { data: lookup, isFetching } = useQuery({
    queryKey: ['lookup', imei, msisdn],
    queryFn: () =>
      api<Lookup>(`/api/v1/lookup/device/${imei}${msisdn ? `?msisdn=${msisdn}` : ''}`),
    enabled: imeiValid,
  });

  // auto-fill from CLM
  useMemo(() => {
    if (lookup?.clm) {
      setCustomerName(lookup.clm.fullName);
      setCustomerEmail(lookup.clm.email ?? '');
    }
  }, [lookup?.clm]);

  // auto-suggest workflow from warranty verdict
  useMemo(() => {
    if (lookup?.pos) setWorkflowType(lookup.pos.inWarranty ? 'WARRANTY' : 'OOW');
  }, [lookup?.pos]);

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
          customer: {
            customerType: lookup?.clm?.customerType ?? 'INDIVIDUAL',
            clmRef: lookup?.clm?.clmRef,
            fullName: customerName,
            msisdn: msisdn || undefined,
            email: customerEmail || undefined,
            corporateName: lookup?.clm?.corporateName ?? undefined,
            accountManagerEmail: lookup?.clm?.accountManagerEmail ?? undefined,
          },
          device: {
            brand: lookup?.pos?.brand ?? 'Unknown',
            model: lookup?.pos?.model ?? 'Unknown',
            posInvoiceNo: lookup?.pos?.posInvoiceNo ?? undefined,
            saleDate: lookup?.pos?.saleDate ?? undefined,
            warrantyEnd: lookup?.pos?.warrantyEnd ?? undefined,
          },
        },
      }),
    onSuccess: (res) => navigate(`/repairs/${res.repairOrderId}`),
    onError: (err) => setError(err instanceof ApiProblem ? err.message : 'Capture failed'),
  });

  const canCapture =
    imeiValid && customerName.length >= 2 && faultDescription.length >= 5 &&
    (!warrantyOverride || overrideReason.length >= 5) && !capture.isPending;

  const checklistOption = (
    field: keyof typeof condition, value: string, label: string,
  ) => (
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
        {isFetching && <div className="skeleton h-16 w-full" />}
        {imeiValid && lookup && (
          lookup.pos ? (
            <div className="rounded-lg p-4 flex flex-col gap-1" style={{ background: 'var(--surface-2)' }}>
              <div className="font-semibold">{lookup.pos.brand} {lookup.pos.model}</div>
              <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
                Invoice <MonoId value={lookup.pos.posInvoiceNo ?? '—'} /> · sold {lookup.pos.saleDate ?? '—'}
              </div>
              <div
                className="mt-1 px-3 py-2 rounded-lg text-sm font-semibold"
                style={{
                  background: lookup.pos.inWarranty ? 'var(--surface-1)' : 'var(--sla-red-bg)',
                  color: lookup.pos.inWarranty ? 'var(--sla-good)' : 'var(--emtel-red-text)',
                  border: `1px solid ${lookup.pos.inWarranty ? 'var(--sla-good)' : 'var(--sla-red)'}`,
                }}
              >
                {lookup.pos.inWarranty
                  ? `In warranty — ${lookup.pos.warrantyDaysRemaining} days remaining`
                  : 'Out of warranty'}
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

      {/* 2 — Customer */}
      <section className="card p-5 flex flex-col gap-3">
        <h2 className="font-semibold">2 · Customer</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            MSISDN (CLM lookup)
            <input className="mono" value={msisdn} maxLength={15} onChange={(e) => setMsisdn(e.target.value.replace(/\D/g, ''))} placeholder="230521…" />
          </label>
          <label className="text-sm font-medium">
            Full name
            <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
          </label>
          <label className="text-sm font-medium col-span-2">
            Email
            <input type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} />
          </label>
        </div>
        {lookup?.clm?.customerType === 'CORPORATE' && (
          <div className="text-sm px-3 py-2 rounded-lg inline-flex items-center gap-2" style={{ background: 'var(--surface-2)' }}>
            <span className="px-2 py-0.5 rounded-full text-xs font-bold text-white" style={{ background: 'var(--wf-oow)' }}>CORPORATE</span>
            {lookup.clm.corporateName} — notifications CC {lookup.clm.accountManagerEmail}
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
          {workflowType === 'WARRANTY' && 'Routes to the repair center under supplier warranty — no charge to the customer.'}
          {workflowType === 'OOW' && 'Repair center will diagnose and issue a quote for customer approval before repair starts.'}
          {workflowType === 'OBF' && 'Routes to the Cust Ops OBF queue for verification and immediate replacement.'}
        </div>
      </section>

      {/* 5 — Capture */}
      {error && (
        <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>
      )}
      <button type="button" className="btn-primary self-start px-8 py-3 text-base" disabled={!canCapture} onClick={() => capture.mutate()}>
        {capture.isPending ? 'Capturing…' : 'Capture repair order'}
      </button>
    </div>
  );
}
