import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Building2, Check, CheckCircle2, Circle, GitBranch, Pencil, Phone, Search, Smartphone, User, Wrench, Wifi,
} from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { MonoId } from '../components/ui';
import { isValidImei, FAULT_CATEGORIES, DEVICE_TYPES, DEVICE_TYPE_LABELS, DEVICE_TYPE_DESCRIPTIONS } from '@rms/shared';
import type { DeviceType, WorkflowType } from '@rms/shared';

interface PosDevice {
  imei: string; brand: string; model: string; deviceType?: DeviceType | null; salesTxnNo?: string | null;
  posInvoiceNo?: string | null; saleDate: string | null; warrantyEnd: string | null;
  inWarranty: boolean; warrantyDaysRemaining: number;
}
interface PosLookup { pos: PosDevice | null }
interface TxnLookup { found: boolean; device: PosDevice | null; message: string | null }

// ── Real Oracle POS (handset) ──
interface PosSalesRow {
  TRANS_NUM: string; RCPT_TRANS_NUM: string; TRANS_DATE: string; USER_NAME: string;
  PAYMENT_METHOD: string | null; CUSTOMERTYPE: string; CUSTOMERNAME: string | null; SERVICE_NO: string | null;
  LOCATION: string; TRANS_TOTAL_AMT: number; ITEM_DESC: string; ITEM_PRICE: number; START_SERIAL: string;
  CANCELLATION_TRANS_NO: string | null; CANCELLEDBY: string | null;
}
interface PosHandset {
  found: boolean; imei: string; message?: string;
  handset: {
    productName: string; productCode: string; itemCode: number; itemCategory: string; itemGroupCode: string;
    stockStatus: string; subStatus: string; locationCode: string; locationName: string;
  } | null;
  stockRecords: { transactionNum: string; locationName: string; subStatus: string; stockStatus: string }[];
  sales: PosSalesRow[]; salesFound: boolean; salesMessage?: string | null;
  device: PosDevice | null;
}
interface PosTxnLine {
  imei: string; productName: string; productCode: string; productFamily: string; saleDate: string | null;
  transDate: string; customerName: string | null; customerType: string; serviceNo: string | null;
  location: string; itemPrice: number; cancelled: boolean; device: PosDevice;
}
interface PosTxnLines { found: boolean; txn: string; message: string | null; lines: PosTxnLine[] }

interface CrmCustomer {
  found: boolean; msisdn: string; fullName: string | null; email: string | null;
  customerType: 'INDIVIDUAL' | 'CORPORATE'; corporateName: string | null; brn: string | null;
  crmCustId: string | null; subscriberKey: string | null; address: string | null;
  accountType: string | null; status: string | null; resultDesc?: string;
}

type LookupMode = 'IMEI' | 'SALES_TXN' | 'MANUAL';

export function CreateRepair() {
  const navigate = useNavigate();
  // ── Device ─────────────────────────────────────────────────
  const [deviceType, setDeviceType] = useState<DeviceType>('HANDSET');
  const [lookupMode, setLookupMode] = useState<LookupMode>('IMEI');
  const [imei, setImei] = useState('');
  const [salesTxnNo, setSalesTxnNo] = useState('');
  const [txnDevice, setTxnDevice] = useState<PosDevice | null>(null);
  const [txnMsg, setTxnMsg] = useState('');
  const [manualBrand, setManualBrand] = useState('');
  const [manualModel, setManualModel] = useState('');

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

  // ── Repair contact (notification channel) ──────────────────
  const [contactName, setContactName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  const imeiValid = isValidImei(imei);
  const isHandset = deviceType === 'HANDSET';

  // Handset IMEI → real Oracle POS verification; Fixed Wireless → mock POS
  const handsetQ = useQuery({
    queryKey: ['pos-handset', imei],
    queryFn: () => api<PosHandset>(`/api/v1/pos/handset?imei=${imei}`),
    enabled: isHandset && imeiValid && lookupMode === 'IMEI',
  });
  const posQ = useQuery({
    queryKey: ['pos-lookup', imei],
    queryFn: () => api<PosLookup>(`/api/v1/lookup/device/${imei}`),
    enabled: !isHandset && imeiValid && lookupMode === 'IMEI',
  });

  // Sales-transaction lookups
  const [txnLines, setTxnLines] = useState<PosTxnLines | null>(null);
  const [selectedImei, setSelectedImei] = useState('');

  const handsetTxn = useMutation({
    mutationFn: () => api<PosTxnLines>(`/api/v1/pos/handset/by-sales-txn?txn=${encodeURIComponent(salesTxnNo)}`),
    onSuccess: (r) => {
      setTxnLines(r);
      setTxnMsg(r.found ? '' : (r.message ?? 'No handset sale found.'));
      if (r.found && r.lines.length === 1) { setSelectedImei(r.lines[0]!.imei); setImei(r.lines[0]!.imei); }
      else setSelectedImei('');
    },
    onError: (e) => { setTxnLines(null); setTxnMsg(e instanceof ApiProblem ? e.message : 'POS lookup failed.'); },
  });
  const txnLookup = useMutation({
    mutationFn: () => api<TxnLookup>(`/api/v1/lookup/sales-txn/${encodeURIComponent(salesTxnNo)}`),
    onSuccess: (r) => {
      if (r.found && r.device) { setTxnDevice(r.device); setImei(r.device.imei); setTxnMsg(''); }
      else { setTxnDevice(null); setTxnMsg(r.message ?? 'No device found.'); }
    },
  });
  const runTxnQuery = () => (isHandset ? handsetTxn.mutate() : txnLookup.mutate());
  const txnPending = isHandset ? handsetTxn.isPending : txnLookup.isPending;
  const selectLine = (line: PosTxnLine) => { setSelectedImei(line.imei); setImei(line.imei); };
  const selectedLine = txnLines?.lines.find((l) => l.imei === selectedImei) ?? null;

  /** Unified resolved device across modes + device types. */
  const resolvedDevice: PosDevice | null =
    lookupMode === 'MANUAL'
      ? (manualBrand.trim() && manualModel.trim()
          ? { imei, brand: manualBrand.trim(), model: manualModel.trim(), deviceType, salesTxnNo: salesTxnNo || null, posInvoiceNo: null, saleDate: null, warrantyEnd: null, inWarranty: false, warrantyDaysRemaining: 0 }
          : null)
      : lookupMode === 'IMEI'
        ? (isHandset ? (handsetQ.data?.found ? handsetQ.data.device : null) : (posQ.data?.pos ?? null))
        : (isHandset ? (selectedLine?.device ?? null) : txnDevice);

  /** Sales transaction number to persist with the RO. */
  const effectiveSalesTxn =
    salesTxnNo ||
    (isHandset && lookupMode === 'IMEI' ? handsetQ.data?.sales?.[0]?.TRANS_NUM : undefined) ||
    resolvedDevice?.salesTxnNo ||
    undefined;

  // auto-suggest workflow from a resolved POS device
  useMemo(() => {
    if (resolvedDevice && lookupMode !== 'MANUAL') {
      setWorkflowType(resolvedDevice.inWarranty ? 'WARRANTY' : 'OOW');
    }
  }, [resolvedDevice, lookupMode]);

  const switchMode = (m: LookupMode) => {
    setLookupMode(m);
    setError('');
    if (m !== 'SALES_TXN') { setTxnDevice(null); setTxnMsg(''); setTxnLines(null); setSelectedImei(''); }
    if (m !== 'IMEI' && m !== 'MANUAL') setImei('');
  };

  const lookup = useMutation({
    mutationFn: () => api<CrmCustomer>(`/api/v1/customers/lookup?msisdn=${msisdn.replace(/\D/g, '')}`),
    onSuccess: (c) => {
      if (c.found) {
        setCrm(c); setManualMode(false); setLookupMsg('');
        setContactName(c.fullName ?? ''); setContactNumber(c.msisdn ?? ''); setContactEmail(c.email ?? '');
      } else {
        setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, ''));
        setLookupMsg('No customer found for this number in CRM — capture the details manually below.');
      }
    },
    onError: (e) => {
      setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, ''));
      setLookupMsg(e instanceof ApiProblem ? `${e.message} — capture manually below.` : 'CRM unavailable — capture manually below.');
    },
  });

  const resetCustomer = () => {
    setCrm(null); setManualMode(false); setLookupMsg('');
    setManualName(''); setManualEmail('');
    setContactName(''); setContactNumber(''); setContactEmail('');
  };

  const resolvedCustomer =
    crm?.found
      ? { customerType: crm.customerType, clmRef: crm.crmCustId ?? undefined, fullName: crm.fullName ?? '', msisdn: crm.msisdn, email: crm.email ?? undefined, corporateName: crm.corporateName ?? undefined }
      : manualMode
        ? { customerType: 'INDIVIDUAL' as const, fullName: manualName, msisdn: manualMsisdn.replace(/\D/g, '') || undefined, email: manualEmail || undefined }
        : null;

  const resolvedContact = crm?.found
    ? { name: contactName, msisdn: contactNumber.replace(/\D/g, '') || undefined, email: contactEmail || undefined }
    : manualMode
      ? { name: manualName, msisdn: manualMsisdn.replace(/\D/g, '') || undefined, email: manualEmail || undefined }
      : null;

  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);

  const capture = useMutation({
    mutationFn: () =>
      api<{ repairOrderId: number; roNumber: string }>('/api/v1/repair-orders', {
        method: 'POST',
        idempotencyKey,
        body: {
          imei,
          deviceType,
          salesTxnNo: effectiveSalesTxn,
          workflowType,
          faultCategory,
          faultDescription,
          condition: { ...condition, accessories: [] },
          warrantyOverride,
          overrideReason: warrantyOverride ? overrideReason : undefined,
          customer: resolvedCustomer,
          repairContact: resolvedContact && resolvedContact.name.length >= 2 ? resolvedContact : undefined,
          device: {
            brand: resolvedDevice?.brand ?? 'Unknown',
            model: resolvedDevice?.model ?? 'Unknown',
            posInvoiceNo: resolvedDevice?.posInvoiceNo ?? undefined,
            saleDate: resolvedDevice?.saleDate ?? undefined,
            warrantyEnd: resolvedDevice?.warrantyEnd ?? undefined,
          },
        },
      }),
    onSuccess: (res) => navigate(`/repairs/${res.repairOrderId}`),
    onError: (err) => setError(err instanceof ApiProblem ? err.message : 'Capture failed'),
  });

  const customerReady = Boolean(resolvedCustomer && (resolvedCustomer.fullName?.length ?? 0) >= 2);
  const contactReady = Boolean(resolvedContact && resolvedContact.name.length >= 2);
  const deviceReady = imeiValid && Boolean(resolvedDevice);
  const faultReady = faultDescription.trim().length >= 5;
  const canCapture =
    deviceReady && customerReady && contactReady && faultReady &&
    (!warrantyOverride || overrideReason.length >= 5) && !capture.isPending;

  // Explicit list of what still blocks capture — shown next to the disabled button.
  const missing: string[] = [];
  if (!deviceReady) missing.push('a resolved device (IMEI / sales txn / manual)');
  if (!customerReady) missing.push('a customer (look up or enter manually)');
  if (crm?.found && !contactReady) missing.push('a repair contact person');
  if (!faultReady) missing.push('the fault description (free text, min 5 chars)');
  if (warrantyOverride && overrideReason.length < 5) missing.push('the warranty override reason');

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

  const seg = (active: boolean) => ({
    borderColor: active ? 'var(--emtel-red)' : 'var(--line)',
    background: active ? 'var(--emtel-red-tint)' : 'var(--surface-1)',
    fontWeight: active ? 600 : 400,
  });

  const deviceCard = (d: PosDevice) => (
    <div className="rounded-lg p-4 flex flex-col gap-1" style={{ background: 'var(--surface-2)' }}>
      <div className="font-semibold">{d.brand} {d.model}</div>
      <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
        IMEI <MonoId value={d.imei} /> · Invoice <MonoId value={d.posInvoiceNo ?? '—'} /> · sold {d.saleDate ?? '—'}
      </div>
      <div
        className="mt-1 px-3 py-2 rounded-lg text-sm font-semibold"
        style={{
          background: d.inWarranty ? 'var(--surface-1)' : 'var(--sla-red-bg)',
          color: d.inWarranty ? 'var(--sla-good)' : 'var(--emtel-red-text)',
          border: `1px solid ${d.inWarranty ? 'var(--sla-good)' : 'var(--sla-red)'}`,
        }}
      >
        {d.inWarranty ? `In warranty — ${d.warrantyDaysRemaining} days remaining` : 'Out of warranty'}
      </div>
    </div>
  );

  return (
    <div className="max-w-3xl flex flex-col gap-4 pb-24">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Create repair order</h1>
        <p className="text-sm" style={{ color: 'var(--ink-600)' }}>Capture a device, identify the customer, and log the fault — in under 90 seconds.</p>
      </div>

      {/* 1 — Device */}
      <Section num={1} title="Device" subtitle="Identify the unit to repair" accent="--wf-warranty" tint="--wf-warranty-tint" icon={<Smartphone size={18} />}>

        {/* Device type with descriptions */}
        <div>
          <div className="text-sm font-medium mb-1">Device type</div>
          <div className="grid grid-cols-2 gap-2">
            {DEVICE_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                className="px-4 py-3 rounded-lg border text-left flex items-start gap-3"
                style={seg(deviceType === t)}
                onClick={() => setDeviceType(t)}
              >
                <span className="mt-0.5">{t === 'HANDSET' ? <Smartphone size={18} /> : <Wifi size={18} />}</span>
                <span>
                  <span className="block text-sm font-semibold">{DEVICE_TYPE_LABELS[t]}</span>
                  <span className="block text-xs" style={{ color: 'var(--ink-600)' }}>{DEVICE_TYPE_DESCRIPTIONS[t]}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Lookup mode tabs */}
        <div>
          <div className="text-sm font-medium mb-1">Find device by</div>
          <div className="flex gap-2">
            {([['IMEI', 'IMEI'], ['SALES_TXN', 'Sales transaction'], ['MANUAL', 'Manual entry']] as const).map(([m, label]) => (
              <button key={m} type="button" className="px-4 py-2 rounded-lg border text-sm" style={seg(lookupMode === m)} onClick={() => switchMode(m)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* IMEI mode */}
        {lookupMode === 'IMEI' && (
          <>
            <label className="text-sm font-medium">
              IMEI (15 digits)
              <input className="mono text-lg tracking-wider" value={imei} autoFocus maxLength={15} onChange={(e) => setImei(e.target.value.replace(/\D/g, ''))} placeholder="354209…" />
            </label>
            {imei.length === 15 && !imeiValid && <div className="text-sm" style={{ color: 'var(--emtel-red-text)' }}>IMEI failed Luhn check — re-scan or re-type.</div>}
            {isHandset ? (
              <>
                {handsetQ.isFetching && <div className="skeleton h-24 w-full" />}
                {imeiValid && !handsetQ.isFetching && handsetQ.data && (
                  handsetQ.data.found
                    ? <HandsetResult data={handsetQ.data} />
                    : <NoPosMatch text="IMEI not found in Emtel POS stock." onManual={() => switchMode('MANUAL')} />
                )}
                {handsetQ.isError && <NoPosMatch text="POS lookup unavailable — capture the device manually." onManual={() => switchMode('MANUAL')} />}
              </>
            ) : (
              <>
                {posQ.isFetching && <div className="skeleton h-16 w-full" />}
                {imeiValid && !posQ.isFetching && (
                  posQ.data?.pos ? deviceCard(posQ.data.pos) : <NoPosMatch text="No device found in POS for this IMEI." onManual={() => switchMode('MANUAL')} />
                )}
              </>
            )}
          </>
        )}

        {/* Sales transaction mode */}
        {lookupMode === 'SALES_TXN' && (
          <>
            <label className="text-sm font-medium">
              Sales transaction number (Main POS)
              <div className="flex gap-2">
                <input className="mono" value={salesTxnNo} onChange={(e) => { setSalesTxnNo(e.target.value); setTxnDevice(null); setTxnMsg(''); setTxnLines(null); setSelectedImei(''); }} placeholder={isHandset ? 'e.g. 2SLS/000549960/26' : 'e.g. SO-2026-1001'} onKeyDown={(e) => { if (e.key === 'Enter' && salesTxnNo) runTxnQuery(); }} />
                <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={!salesTxnNo || txnPending} onClick={runTxnQuery}>
                  <Search size={15} /> {txnPending ? 'Querying…' : 'Query'}
                </button>
              </div>
            </label>
            {isHandset ? (
              <>
                {txnLines?.found && txnLines.lines.length > 1 && (
                  <SalesLinePicker lines={txnLines.lines} selectedImei={selectedImei} onSelect={selectLine} />
                )}
                {selectedLine && <HandsetLineResult line={selectedLine} />}
                {txnMsg && <NoPosMatch text={txnMsg} onManual={() => switchMode('MANUAL')} />}
              </>
            ) : (
              <>
                {txnDevice && deviceCard(txnDevice)}
                {txnMsg && <NoPosMatch text={txnMsg} onManual={() => switchMode('MANUAL')} />}
              </>
            )}
          </>
        )}

        {/* Manual entry mode */}
        {lookupMode === 'MANUAL' && (
          <div className="flex flex-col gap-3">
            <div className="text-sm rounded-lg p-3" style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }}>
              Manual capture — use this when the device is not found by IMEI or sales transaction.
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">Brand<input value={manualBrand} onChange={(e) => setManualBrand(e.target.value)} placeholder="e.g. Samsung" /></label>
              <label className="text-sm font-medium">Model<input value={manualModel} onChange={(e) => setManualModel(e.target.value)} placeholder="e.g. Galaxy S25" /></label>
            </div>
            <label className="text-sm font-medium">
              IMEI (15 digits)
              <input className="mono text-lg tracking-wider" value={imei} maxLength={15} onChange={(e) => setImei(e.target.value.replace(/\D/g, ''))} placeholder="354209…" />
            </label>
            {imei.length === 15 && !imeiValid && <div className="text-sm" style={{ color: 'var(--emtel-red-text)' }}>IMEI failed Luhn check — re-scan or re-type.</div>}
            <label className="text-sm font-medium">Sales transaction number (optional)<input className="mono" value={salesTxnNo} onChange={(e) => setSalesTxnNo(e.target.value)} placeholder="POS reference, if known" /></label>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="w-auto" checked={warrantyOverride} onChange={(e) => setWarrantyOverride(e.target.checked)} />
          Override warranty decision (logged & Admin-reportable)
        </label>
        {warrantyOverride && <input placeholder="Mandatory override reason" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />}
      </Section>

      {/* 2 — Customer (CRM lookup) */}
      <Section num={2} title="Customer" subtitle="Look up the account from CRM by mobile number" accent="--wf-oow" tint="--wf-oow-tint" icon={<User size={18} />}>

        {!crm?.found && !manualMode && (
          <div className="flex items-end gap-2">
            <label className="text-sm font-medium flex-1">
              Mobile number (CRM lookup)
              <input className="mono" value={msisdn} maxLength={15} placeholder="e.g. 57271967" onChange={(e) => setMsisdn(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && msisdn.replace(/\D/g, '').length >= 7) lookup.mutate(); }} />
            </label>
            <button type="button" className="btn-primary inline-flex items-center gap-2" disabled={msisdn.replace(/\D/g, '').length < 7 || lookup.isPending} onClick={() => lookup.mutate()}>
              <Search size={15} /> {lookup.isPending ? 'Looking up…' : 'Look up'}
            </button>
          </div>
        )}

        {lookupMsg && !crm?.found && <div className="text-sm px-3 py-2 rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--ink-600)' }}>{lookupMsg}</div>}

        {crm?.found && (
          <div className="rounded-lg p-4 flex flex-col gap-3" style={{ background: 'var(--surface-2)' }}>
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-9 h-9 rounded-full text-white" style={{ background: crm.customerType === 'CORPORATE' ? 'var(--wf-oow)' : 'var(--wf-warranty)' }}>
                {crm.customerType === 'CORPORATE' ? <Building2 size={18} /> : <User size={18} />}
              </div>
              <div>
                <div className="font-semibold flex items-center gap-2">
                  {crm.fullName}
                  <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--sla-good)' }}><Check size={13} /> Found in CRM</span>
                </div>
                <div className="text-xs" style={{ color: 'var(--ink-400)' }}>{crm.customerType === 'CORPORATE' ? 'Corporate customer' : 'Individual customer'}</div>
              </div>
              <button type="button" className="btn-secondary text-xs ml-auto inline-flex items-center gap-1" onClick={resetCustomer}><Pencil size={12} /> Change</button>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <Field label="Mobile"><MonoId value={crm.msisdn} /></Field>
              <Field label="Email">{crm.email ?? '—'}</Field>
              <Field label="CRM customer ID"><MonoId value={crm.crmCustId ?? '—'} /></Field>
              <Field label="Account type">{crm.accountType ?? '—'}{crm.status ? ` · ${crm.status}` : ''}</Field>
              {crm.brn && <Field label="Business reg. no."><MonoId value={crm.brn} /></Field>}
              {crm.address && <Field label="Address" wide>{crm.address}</Field>}
            </div>
          </div>
        )}

        {manualMode && !crm?.found && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">Mobile number<input className="mono" value={manualMsisdn} maxLength={15} onChange={(e) => setManualMsisdn(e.target.value.replace(/\D/g, ''))} /></label>
              <label className="text-sm font-medium">Full name<input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Customer full name" /></label>
              <label className="text-sm font-medium col-span-2">Email<input type="email" value={manualEmail} onChange={(e) => setManualEmail(e.target.value)} placeholder="name@example.com" /></label>
            </div>
            <button type="button" className="btn-secondary text-xs self-start" onClick={resetCustomer}>← Back to CRM lookup</button>
          </div>
        )}
      </Section>

      {/* 2b — Repair contact — only when a CRM customer is selected */}
      {crm?.found && (
        <Section
          badgeIcon={<Phone size={15} />}
          title="Repair contact"
          subtitle="Pre-filled from CRM, editable — all repair notifications (SMS / email) go here"
          accent="--wf-loan"
          tint="--wf-loan-tint"
          ink
          icon={<Phone size={18} />}
        >
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium">Repair contact person<input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Contact name" /></label>
            <label className="text-sm font-medium">Repair contact number<input className="mono" value={contactNumber} maxLength={15} onChange={(e) => setContactNumber(e.target.value.replace(/\D/g, ''))} placeholder="Mobile for updates" /></label>
            <label className="text-sm font-medium col-span-2">Repair contact email<input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="Email for updates" /></label>
          </div>
          {!contactReady && <div className="text-xs" style={{ color: 'var(--emtel-red-text)' }}>A repair contact person is required.</div>}
        </Section>
      )}

      {/* 3 — Fault & condition */}
      <Section num={3} title="Fault & condition" subtitle="What's wrong, and the device's condition on drop-off" accent="--wf-obf" tint="--wf-obf-tint" icon={<Wrench size={18} />}>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">
            Fault category
            <select value={faultCategory} onChange={(e) => setFaultCategory(e.target.value)}>
              {FAULT_CATEGORIES.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}
            </select>
          </label>
        </div>
        <label className="text-sm font-medium">
          Description <span style={{ color: 'var(--emtel-red-text)' }}>*</span>
          <textarea
            rows={2}
            value={faultDescription}
            onChange={(e) => setFaultDescription(e.target.value)}
            placeholder="Describe the reported fault (required, min 5 chars)…"
            style={{ borderColor: faultDescription.trim().length > 0 && faultDescription.trim().length < 5 ? 'var(--sla-red)' : undefined }}
          />
        </label>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Screen</span>{['OK', 'SCRATCHED', 'CRACKED'].map((v) => checklistOption('screen', v, v))}</div>
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Housing</span>{['OK', 'SCRATCHED', 'DENTED'].map((v) => checklistOption('housing', v, v))}</div>
          <div className="flex items-center gap-2"><span className="w-28" style={{ color: 'var(--ink-600)' }}>Liquid indicator</span>{['CLEAR', 'TRIGGERED'].map((v) => checklistOption('liquidIndicator', v, v))}</div>
        </div>
      </Section>

      {/* 4 — Workflow */}
      <Section num={4} title="Workflow" subtitle="How this repair is routed" accent="--ink-400" tint="--neutral-tint" icon={<GitBranch size={18} />}>
        <div className="flex gap-2">
          {(['WARRANTY', 'OOW', 'OBF'] as const).map((w) => (
            <button key={w} type="button" className="px-4 py-2 rounded-lg border font-medium text-sm" style={seg(workflowType === w)} onClick={() => setWorkflowType(w)}>
              {w === 'WARRANTY' ? 'Warranty' : w === 'OOW' ? 'Out of warranty' : 'Out-of-box failure'}
            </button>
          ))}
        </div>
        <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
          {workflowType === 'WARRANTY' && 'Phone is dispatched to head office for first diagnostic — no charge to the customer.'}
          {workflowType === 'OOW' && 'Head office diagnoses and issues a quote for customer approval before any repair starts.'}
          {workflowType === 'OBF' && 'Out-of-box failure — immediate replacement from store/requisitioned stock.'}
        </div>
      </Section>

      {error && <div className="px-4 py-3 rounded-lg text-sm" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>{error}</div>}

      {/* Sticky progress + capture bar */}
      <div
        className="sticky bottom-0 -mx-5 px-5 py-3 flex flex-col gap-2"
        style={{ background: 'color-mix(in srgb, var(--surface-1) 92%, transparent)', borderTop: '1px solid var(--line)', backdropFilter: 'blur(6px)' }}
      >
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <ReadyChip ok={deviceReady} label="Device" />
            <ReadyChip ok={customerReady} label="Customer" />
            {crm?.found && <ReadyChip ok={contactReady} label="Contact" />}
            <ReadyChip ok={faultDescription.length >= 5} label="Fault description" />
          </div>
          <button type="button" className="btn-primary ml-auto px-8 py-3 text-base" disabled={!canCapture} onClick={() => capture.mutate()}>
            {capture.isPending ? 'Capturing…' : 'Capture repair order'}
          </button>
        </div>
        {!canCapture && missing.length > 0 && (
          <div className="text-xs" style={{ color: 'var(--ink-600)' }}>
            Still needed: <span style={{ color: 'var(--emtel-red-text)', fontWeight: 600 }}>{missing.join(' · ')}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Section shell — coloured by step using very-light brand secondary tints. */
function Section({
  num, badgeIcon, title, subtitle, accent, tint, ink, icon, children,
}: {
  num?: number;
  badgeIcon?: React.ReactNode;
  title: string;
  subtitle?: string;
  accent: string;
  tint: string;
  ink?: boolean;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      className="card overflow-hidden"
      style={{ background: `var(${tint})`, borderLeft: `4px solid var(${accent})` }}
    >
      <header className="flex items-center gap-3 px-5 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
        <span
          className="w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold shrink-0"
          style={{ background: `var(${accent})`, color: ink ? 'var(--ink-900)' : '#fff' }}
        >
          {badgeIcon ?? num}
        </span>
        <div className="flex-1">
          <h2 className="font-semibold leading-tight">{title}</h2>
          {subtitle && <div className="text-xs" style={{ color: 'var(--ink-600)' }}>{subtitle}</div>}
        </div>
        {icon && <span style={{ color: `var(${accent})`, opacity: 0.85 }}>{icon}</span>}
      </header>
      <div className="px-5 pb-5 pt-4 flex flex-col gap-3">{children}</div>
    </section>
  );
}

/** Readiness pill in the sticky footer. */
function ReadyChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
      style={{
        background: ok ? 'var(--wf-warranty-tint)' : 'var(--surface-2)',
        color: ok ? 'var(--sla-good)' : 'var(--ink-400)',
      }}
    >
      {ok ? <CheckCircle2 size={14} /> : <Circle size={14} />}
      {label}
    </span>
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

const mur = (n: number) => `MUR ${(n ?? 0).toLocaleString('en-MU', { minimumFractionDigits: 2 })}`;

/** No-match well with a manual-entry shortcut. */
function NoPosMatch({ text, onManual }: { text: string; onManual: () => void }) {
  return (
    <div className="text-sm rounded-lg p-3 flex items-center justify-between gap-3" style={{ background: 'var(--surface-1)', color: 'var(--ink-600)', border: '1px solid var(--line)' }}>
      <span>{text}</span>
      <button type="button" className="btn-secondary text-xs shrink-0" onClick={onManual}>Enter manually</button>
    </div>
  );
}

/** Warranty verdict banner shared by POS result cards. */
function WarrantyBanner({ d }: { d: PosDevice }) {
  return (
    <div
      className="px-3 py-2 rounded-lg text-sm font-semibold"
      style={{
        background: d.inWarranty ? 'var(--surface-1)' : 'var(--sla-red-bg)',
        color: d.inWarranty ? 'var(--sla-good)' : 'var(--emtel-red-text)',
        border: `1px solid ${d.inWarranty ? 'var(--sla-good)' : 'var(--sla-red)'}`,
      }}
    >
      {d.saleDate
        ? (d.inWarranty ? `In warranty — ${d.warrantyDaysRemaining} days remaining` : 'Out of warranty')
        : 'Warranty unknown — no sale date'}
    </div>
  );
}

/** Rich result for a verified handset IMEI: product + POS stock + sales transaction. */
function HandsetResult({ data }: { data: PosHandset }) {
  const h = data.handset!;
  const sale = data.sales[0];
  const d = data.device!;
  return (
    <div className="rounded-lg overflow-hidden" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
      {/* Header: product identity */}
      <div className="p-4 flex flex-col gap-2" style={{ background: 'var(--surface-2)' }}>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-base">{h.productName}</span>
          <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--sla-good)' }}>
            <Check size={13} /> Verified in POS
          </span>
        </div>
        <div className="text-sm" style={{ color: 'var(--ink-600)' }}>
          IMEI <MonoId value={d.imei} /> · Code <MonoId value={h.productCode} /> · {h.itemCategory}
        </div>
        <WarrantyBanner d={d} />
      </div>
      {/* POS stock */}
      <div className="px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm" style={{ borderBottom: '1px solid var(--line)' }}>
        <Field label="Current location">{h.locationName}</Field>
        <Field label="Stock sub-status">{h.subStatus}</Field>
        {data.stockRecords.length > 1 && <Field label="Stock records" wide>{data.stockRecords.length} found</Field>}
      </div>
      {/* Sales transaction */}
      <div className="px-4 py-3">
        <div className="text-xs font-semibold mb-2 flex items-center gap-2" style={{ color: 'var(--ink-400)' }}>
          SALES TRANSACTION
          {sale?.CANCELLATION_TRANS_NO && (
            <span className="px-1.5 py-0.5 rounded text-[11px] font-bold" style={{ background: 'var(--sla-red-bg)', color: 'var(--emtel-red-text)' }}>
              CANCELLED{sale.CANCELLEDBY ? ` · ${sale.CANCELLEDBY}` : ''}
            </span>
          )}
        </div>
        {data.salesFound && sale ? (
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <Field label="Transaction no."><MonoId value={sale.TRANS_NUM} /></Field>
            <Field label="Receipt no."><MonoId value={sale.RCPT_TRANS_NUM} /></Field>
            <Field label="Date">{sale.TRANS_DATE}</Field>
            <Field label="Sold at">{sale.LOCATION}</Field>
            <Field label="Customer">{sale.CUSTOMERNAME ?? '—'} <span style={{ color: 'var(--ink-400)' }}>({sale.CUSTOMERTYPE})</span></Field>
            <Field label="Service no.">{sale.SERVICE_NO ?? '—'}</Field>
            <Field label="Payment">{sale.PAYMENT_METHOD ?? '—'}</Field>
            <Field label="Sold by">{sale.USER_NAME}</Field>
            <Field label="Item price">{mur(sale.ITEM_PRICE)}</Field>
            <Field label="Receipt total">{mur(sale.TRANS_TOTAL_AMT)}</Field>
          </div>
        ) : (
          <div className="text-sm rounded-lg p-3" style={{ background: 'var(--wf-obf-tint)', color: 'var(--ink-900)' }}>
            {data.salesMessage ?? 'No sales transaction found for this IMEI.'} The device is in Emtel stock and can still be captured.
          </div>
        )}
      </div>
    </div>
  );
}

/** Picker when a sales transaction contains more than one handset line. */
function SalesLinePicker({ lines, selectedImei, onSelect }: { lines: PosTxnLine[]; selectedImei: string; onSelect: (l: PosTxnLine) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium">This transaction has {lines.length} handsets — select one</div>
      {lines.map((l) => (
        <button
          key={l.imei}
          type="button"
          className="text-left rounded-lg p-3 border flex items-center gap-3"
          style={{
            borderColor: selectedImei === l.imei ? 'var(--emtel-red)' : 'var(--line)',
            background: selectedImei === l.imei ? 'var(--emtel-red-tint)' : 'var(--surface-1)',
          }}
          onClick={() => onSelect(l)}
        >
          <Smartphone size={18} style={{ color: 'var(--ink-400)' }} />
          <span className="flex-1">
            <span className="block text-sm font-semibold">{l.productName}</span>
            <span className="block text-xs mono" style={{ color: 'var(--ink-600)' }}>{l.imei}</span>
          </span>
          {l.cancelled && <span className="text-[11px] font-bold" style={{ color: 'var(--emtel-red-text)' }}>CANCELLED</span>}
        </button>
      ))}
    </div>
  );
}

/** Result card for a selected handset line from a sales-transaction lookup. */
function HandsetLineResult({ line }: { line: PosTxnLine }) {
  return (
    <div className="rounded-lg overflow-hidden" style={{ background: 'var(--surface-1)', border: '1px solid var(--line)' }}>
      <div className="p-4 flex flex-col gap-2" style={{ background: 'var(--surface-2)' }}>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-base">{line.productName}</span>
          <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--sla-good)' }}><Check size={13} /> Verified in POS</span>
        </div>
        <div className="text-sm" style={{ color: 'var(--ink-600)' }}>IMEI <MonoId value={line.imei} /> · Code <MonoId value={line.productCode} /></div>
        <WarrantyBanner d={line.device} />
      </div>
      <div className="px-4 py-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
        <Field label="Sold at">{line.location}</Field>
        <Field label="Date">{line.transDate}</Field>
        <Field label="Customer">{line.customerName ?? '—'} <span style={{ color: 'var(--ink-400)' }}>({line.customerType})</span></Field>
        <Field label="Service no.">{line.serviceNo ?? '—'}</Field>
        <Field label="Item price">{mur(line.itemPrice)}</Field>
        {line.cancelled && <Field label="Status"><span style={{ color: 'var(--emtel-red-text)', fontWeight: 600 }}>Cancelled</span></Field>}
      </div>
    </div>
  );
}
