import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, ArrowRight, BatteryCharging, Building2, Camera, Check, CheckCircle2, ClipboardCheck,
  Droplet, MoreHorizontal, Package, Pencil, Plug, Power, QrCode, ReceiptText, ScanLine, Search,
  Settings, ShieldCheck, Smartphone, User, Volume2, Wifi, WifiOff, X,
} from 'lucide-react';
import { api, ApiProblem } from '../lib/api';
import { isValidImei, FAULT_CATEGORIES } from '@rms/shared';
import type { DeviceType, WorkflowType } from '@rms/shared';
import '../styles/wizard.css';

interface PosDevice {
  imei: string; brand: string; model: string; deviceType?: DeviceType | null; salesTxnNo?: string | null;
  posInvoiceNo?: string | null; saleDate: string | null; warrantyEnd: string | null;
  inWarranty: boolean; warrantyDaysRemaining: number;
}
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

const STEPS = [
  { bg: 'var(--emtel-red)', cta: 'bc-r', num: '01', title: 'Identify the device', hint: 'Scan the IMEI or look up by sales transaction to identify the unit being brought in for repair.' },
  { bg: 'var(--wf-warranty)', cta: 'bc-t', num: '02', title: 'Look up the customer', hint: 'Search by mobile number to pull CRM account details, then confirm who we should contact about the repair.' },
  { bg: 'var(--wf-oow)', cta: 'bc-p', num: '03', title: 'Fault & condition', hint: 'Categorise the fault, describe what the customer reported, and record the physical condition on drop-off.' },
  { bg: 'var(--wf-obf)', cta: 'bc-l', num: '04', title: 'Route the repair', hint: 'Select the repair workflow. The system auto-recommends based on warranty — override if needed.' },
];
const STEP_LABELS = ['Device', 'Customer', 'Fault & condition', 'Workflow'];

const FAULT_META: Record<string, { icon: React.ReactNode; theme: string }> = {
  SCREEN: { icon: <Smartphone size={16} />, theme: 't-purple' },
  BATTERY: { icon: <BatteryCharging size={16} />, theme: 't-red' },
  CHARGING: { icon: <Plug size={16} />, theme: 't-gold' },
  AUDIO: { icon: <Volume2 size={16} />, theme: 't-teal' },
  CAMERA: { icon: <Camera size={16} />, theme: 't-blue' },
  NETWORK: { icon: <WifiOff size={16} />, theme: 't-coral' },
  LIQUID_DAMAGE: { icon: <Droplet size={16} />, theme: 't-teal' },
  PHYSICAL_DAMAGE: { icon: <Package size={16} />, theme: 't-coral' },
  SOFTWARE: { icon: <Settings size={16} />, theme: 't-lime' },
  NO_POWER: { icon: <Power size={16} />, theme: 't-red' },
  OTHER: { icon: <MoreHorizontal size={16} />, theme: 't-gray' },
};

function OptBtn({ theme, active, icon, label, sub, onClick }: { theme: string; active: boolean; icon: React.ReactNode; label: string; sub?: string; onClick: () => void }) {
  return (
    <button type="button" className={`ob ${theme} ${active ? 'active' : ''}`} onClick={onClick}>
      <span className="ob-check"><Check size={11} strokeWidth={3} /></span>
      <div className="ob-ic">{icon}</div>
      <div className="ob-lbl">{label}</div>
      {sub && <div className="ob-sub">{sub}</div>}
    </button>
  );
}

export function CreateRepair() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);

  // ── Device ──
  const [deviceType, setDeviceType] = useState<DeviceType>('HANDSET');
  const [lookupMode, setLookupMode] = useState<LookupMode>('IMEI');
  const [imei, setImei] = useState('');
  const [salesTxnNo, setSalesTxnNo] = useState('');
  const [txnMsg, setTxnMsg] = useState('');
  const [manualBrand, setManualBrand] = useState('');
  const [manualModel, setManualModel] = useState('');

  const [faultCategory, setFaultCategory] = useState('SCREEN');
  const [faultDescription, setFaultDescription] = useState('');
  const [workflowType, setWorkflowType] = useState<WorkflowType>('WARRANTY');
  const [warrantyOverride, setWarrantyOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [condition, setCondition] = useState({ screen: 'OK', housing: 'OK', buttons: 'OK', liquidIndicator: 'CLEAR', powersOn: true });
  const [error, setError] = useState('');

  // ── Customer (CRM) ──
  const [msisdn, setMsisdn] = useState('');
  const [crm, setCrm] = useState<CrmCustomer | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualMsisdn, setManualMsisdn] = useState('');
  const [lookupMsg, setLookupMsg] = useState('');

  // ── Repair contact ──
  const [contactName, setContactName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  const imeiValid = isValidImei(imei);
  const isHandset = deviceType === 'HANDSET';
  const stockPath = isHandset ? 'handset' : 'router';
  const idParam = isHandset ? 'imei' : 'serial';

  const stockQ = useQuery({
    queryKey: ['pos-stock', stockPath, imei],
    queryFn: () => api<PosHandset>(`/api/v1/pos/${stockPath}?${idParam}=${imei}`),
    enabled: imeiValid && lookupMode === 'IMEI',
  });

  const [txnLines, setTxnLines] = useState<PosTxnLines | null>(null);
  const [selectedImei, setSelectedImei] = useState('');
  const stockTxn = useMutation({
    mutationFn: () => api<PosTxnLines>(`/api/v1/pos/${stockPath}/by-sales-txn?txn=${encodeURIComponent(salesTxnNo)}`),
    onSuccess: (r) => {
      setTxnLines(r);
      setTxnMsg(r.found ? '' : (r.message ?? 'No sale found for this transaction.'));
      if (r.found && r.lines.length === 1) { setSelectedImei(r.lines[0]!.imei); setImei(r.lines[0]!.imei); }
      else setSelectedImei('');
    },
    onError: (e) => { setTxnLines(null); setTxnMsg(e instanceof ApiProblem ? e.message : 'POS lookup failed.'); },
  });
  const selectLine = (line: PosTxnLine) => { setSelectedImei(line.imei); setImei(line.imei); };
  const selectedLine = txnLines?.lines.find((l) => l.imei === selectedImei) ?? null;

  const resolvedDevice: PosDevice | null =
    lookupMode === 'MANUAL'
      ? (manualBrand.trim() && manualModel.trim()
          ? { imei, brand: manualBrand.trim(), model: manualModel.trim(), deviceType, salesTxnNo: salesTxnNo || null, posInvoiceNo: null, saleDate: null, warrantyEnd: null, inWarranty: false, warrantyDaysRemaining: 0 }
          : null)
      : lookupMode === 'IMEI'
        ? (stockQ.data?.found ? stockQ.data.device : null)
        : (selectedLine?.device ?? null);

  const effectiveSalesTxn =
    salesTxnNo || (lookupMode === 'IMEI' ? stockQ.data?.sales?.[0]?.TRANS_NUM : undefined) || resolvedDevice?.salesTxnNo || undefined;

  useMemo(() => {
    if (resolvedDevice && lookupMode !== 'MANUAL') setWorkflowType(resolvedDevice.inWarranty ? 'WARRANTY' : 'OOW');
  }, [resolvedDevice, lookupMode]);

  const switchMode = (m: LookupMode) => {
    setLookupMode(m); setError('');
    if (m !== 'SALES_TXN') { setTxnMsg(''); setTxnLines(null); setSelectedImei(''); }
    if (m !== 'IMEI' && m !== 'MANUAL') setImei('');
  };

  const lookup = useMutation({
    mutationFn: () => api<CrmCustomer>(`/api/v1/customers/lookup?msisdn=${msisdn.replace(/\D/g, '')}`),
    onSuccess: (c) => {
      if (c.found) { setCrm(c); setManualMode(false); setLookupMsg(''); setContactName(c.fullName ?? ''); setContactNumber(c.msisdn ?? ''); setContactEmail(c.email ?? ''); }
      else { setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, '')); setLookupMsg('No customer found in CRM — capture the details manually.'); }
    },
    onError: (e) => { setCrm(null); setManualMode(true); setManualMsisdn(msisdn.replace(/\D/g, '')); setLookupMsg(e instanceof ApiProblem ? `${e.message} — capture manually.` : 'CRM unavailable — capture manually.'); },
  });
  const resetCustomer = () => { setCrm(null); setManualMode(false); setLookupMsg(''); setManualName(''); setManualEmail(''); setContactName(''); setContactNumber(''); setContactEmail(''); };

  const resolvedCustomer = crm?.found
    ? { customerType: crm.customerType, clmRef: crm.crmCustId ?? undefined, fullName: crm.fullName ?? '', msisdn: crm.msisdn, email: crm.email ?? undefined, corporateName: crm.corporateName ?? undefined }
    : manualMode ? { customerType: 'INDIVIDUAL' as const, fullName: manualName, msisdn: manualMsisdn.replace(/\D/g, '') || undefined, email: manualEmail || undefined } : null;
  const resolvedContact = crm?.found
    ? { name: contactName, msisdn: contactNumber.replace(/\D/g, '') || undefined, email: contactEmail || undefined }
    : manualMode ? { name: manualName, msisdn: manualMsisdn.replace(/\D/g, '') || undefined, email: manualEmail || undefined } : null;

  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const capture = useMutation({
    mutationFn: () => api<{ repairOrderId: number; roNumber: string }>('/api/v1/repair-orders', {
      method: 'POST', idempotencyKey,
      body: {
        imei, deviceType, salesTxnNo: effectiveSalesTxn, workflowType, faultCategory, faultDescription,
        condition: { ...condition, accessories: [] },
        warrantyOverride, overrideReason: warrantyOverride ? overrideReason : undefined,
        customer: resolvedCustomer,
        repairContact: resolvedContact && resolvedContact.name.length >= 2 ? resolvedContact : undefined,
        device: { brand: resolvedDevice?.brand ?? 'Unknown', model: resolvedDevice?.model ?? 'Unknown', posInvoiceNo: resolvedDevice?.posInvoiceNo ?? undefined, saleDate: resolvedDevice?.saleDate ?? undefined, warrantyEnd: resolvedDevice?.warrantyEnd ?? undefined },
      },
    }),
    onSuccess: (res) => navigate(`/repairs/${res.repairOrderId}`),
    onError: (err) => setError(err instanceof ApiProblem ? err.message : 'Capture failed'),
  });

  const customerReady = Boolean(resolvedCustomer && (resolvedCustomer.fullName?.length ?? 0) >= 2);
  const contactReady = Boolean(resolvedContact && resolvedContact.name.length >= 2);
  const deviceReady = imeiValid && Boolean(resolvedDevice);
  const faultReady = faultDescription.trim().length >= 5;
  const overrideOk = !warrantyOverride || overrideReason.length >= 5;
  const stepValid = [deviceReady, customerReady && contactReady, faultReady, deviceReady && customerReady && contactReady && faultReady && overrideOk && !capture.isPending];

  const cfg = STEPS[step]!;
  const handleCta = () => { if (step < 3) setStep(step + 1); else capture.mutate(); };
  const cardClass = (i: number) => `wiz-card ${i === step ? 'v' : i < step ? 'hl' : 'hr'}`;

  const initials = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const condSeverity = (v: string) => (v === 'OK' || v === 'CLEAR' ? 'ok' : v === 'SCRATCHED' ? 'warn' : 'bad');
  const condRow = (label: string, field: keyof typeof condition, icon: React.ReactNode, opts: [string, string][]) => (
    <div className="crow">
      <span className="clbl">{icon} {label}</span>
      <div className="cseg">
        {opts.map(([val, lbl]) => (
          <button key={val} type="button" className={`csb ${condition[field] === val ? condSeverity(val) : ''}`} onClick={() => setCondition((c) => ({ ...c, [field]: val }))}>{lbl}</button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="wiz wiz-page flex items-stretch justify-center">
      <div className="wiz-shell">
        {/* ── LEFT ── */}
        <div className="wiz-left" style={{ background: cfg.bg }}>
          <div className="wiz-left-inner wiz-logo-row">
            <ShieldCheck size={26} color="rgba(255,255,255,0.92)" />
            <div>
              <div className="wiz-logo-wordmark">EMTEL</div>
              <span className="wiz-logo-tagline">Feel Free</span>
            </div>
          </div>
          <div className="wiz-left-inner">
            <div className="wiz-step-number">{cfg.num}</div>
            <div className="wiz-step-title">{cfg.title}</div>
            <div className="wiz-step-hint">{cfg.hint}</div>
          </div>
          <div className="wiz-left-inner wiz-snav">
            {STEP_LABELS.map((lbl, i) => (
              <div key={lbl}>
                <button type="button" className={`wiz-snav-item ${i === step ? 'active' : i < step ? 'done' : ''}`} onClick={() => { if (i < step) setStep(i); }}>
                  <div className="wiz-snav-dot" /><div className="wiz-snav-lbl">{lbl}</div>
                </button>
                {i < STEP_LABELS.length - 1 && <div className="wiz-snav-line" />}
              </div>
            ))}
          </div>
        </div>

        {/* ── RIGHT ── */}
        <div className="wiz-right">
          <div className="wiz-rh">
            <span className="wiz-rh-title">New repair order</span>
            <div className="wiz-rh-r">
              <span className="wiz-rh-ts">{new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              <button type="button" className="wiz-rh-cancel" onClick={() => navigate('/queue')}><X size={12} /> Discard</button>
            </div>
          </div>
          <div className="wiz-progress-rail"><div className="wiz-progress-bar" style={{ width: `${(step + 1) / 4 * 100}%`, background: cfg.bg }} /></div>

          <div className="wiz-cards">
            {/* STEP 1 — DEVICE */}
            <div className={cardClass(0)}>
              <div className="c-title">What device are we repairing?</div>
              <div className="c-sub">Select type, then identify the unit by IMEI, sales transaction, or manual entry.</div>

              <div className="field">
                <span className="flbl">Device type</span>
                <div className="og">
                  <OptBtn theme="t-red" active={deviceType === 'HANDSET'} icon={<Smartphone size={17} />} label="Handset" sub="Phone · Tablet · Wearable" onClick={() => setDeviceType('HANDSET')} />
                  <OptBtn theme="t-teal" active={deviceType === 'FIXED_WIRELESS'} icon={<Wifi size={17} />} label="Fixed Wireless" sub="Router · Camera · Extender" onClick={() => setDeviceType('FIXED_WIRELESS')} />
                </div>
              </div>

              <div className="field">
                <span className="flbl">Find device by</span>
                <div className="og">
                  <OptBtn theme="t-purple" active={lookupMode === 'IMEI'} icon={<ScanLine size={17} />} label="IMEI / Serial" sub="Device code" onClick={() => switchMode('IMEI')} />
                  <OptBtn theme="t-gold" active={lookupMode === 'SALES_TXN'} icon={<ReceiptText size={17} />} label="Transaction" sub="Sales order ref" onClick={() => switchMode('SALES_TXN')} />
                  <OptBtn theme="t-gray" active={lookupMode === 'MANUAL'} icon={<Pencil size={17} />} label="Manual entry" sub="Type details" onClick={() => switchMode('MANUAL')} />
                </div>
              </div>

              {lookupMode === 'IMEI' && (
                <div className="field">
                  <span className="flbl">{isHandset ? 'IMEI' : 'Serial / IMEI'}</span>
                  <div className="irow">
                    <input className="ew-in" value={imei} maxLength={16} placeholder={isHandset ? 'Scan or type IMEI…' : 'Scan or type serial…'} onChange={(e) => setImei(e.target.value.replace(/\D/g, ''))} />
                  </div>
                  {stockQ.isFetching && <div className="skeleton" style={{ height: 56, marginTop: 8 }} />}
                  {imeiValid && !stockQ.isFetching && stockQ.data && (stockQ.data.found ? <DeviceFound device={resolvedDevice!} sale={stockQ.data.sales[0]} /> : <NoMatch text={isHandset ? 'IMEI not found in POS stock.' : 'Serial not found in POS router stock.'} onManual={() => switchMode('MANUAL')} />)}
                  {stockQ.isError && <NoMatch text="POS lookup unavailable — capture manually." onManual={() => switchMode('MANUAL')} />}
                </div>
              )}

              {lookupMode === 'SALES_TXN' && (
                <div className="field">
                  <span className="flbl">Sales transaction number</span>
                  <div className="irow">
                    <input className="ew-in tc" value={salesTxnNo} placeholder="e.g. 2SLS/000549960/26" onChange={(e) => { setSalesTxnNo(e.target.value); setTxnMsg(''); setTxnLines(null); setSelectedImei(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && salesTxnNo) stockTxn.mutate(); }} />
                    <button type="button" className="icon-btn" disabled={!salesTxnNo || stockTxn.isPending} onClick={() => stockTxn.mutate()}><Search size={13} /> {stockTxn.isPending ? 'Querying…' : 'Query'}</button>
                  </div>
                  {txnLines?.found && txnLines.lines.length > 1 && (
                    <div className="og" style={{ flexDirection: 'column', marginTop: 8 }}>
                      {txnLines.lines.map((l) => (
                        <button key={l.imei} type="button" className={`found ${selectedImei === l.imei ? 'f-red' : 'f-info'}`} style={{ width: '100%', cursor: 'pointer' }} onClick={() => selectLine(l)}>
                          <div className="f-ic r"><Smartphone size={17} /></div>
                          <div><div className="f-name">{l.productName}</div><div className="f-sub mono">{l.imei}</div></div>
                        </button>
                      ))}
                    </div>
                  )}
                  {selectedLine && <DeviceFound device={selectedLine.device} line={selectedLine} />}
                  {txnMsg && <NoMatch text={txnMsg} onManual={() => switchMode('MANUAL')} />}
                </div>
              )}

              {lookupMode === 'MANUAL' && (
                <>
                  <div className="field"><span className="flbl">Brand &amp; model</span>
                    <div className="irow">
                      <input className="ew-in" value={manualBrand} placeholder="Brand (e.g. Samsung)" onChange={(e) => setManualBrand(e.target.value)} />
                      <input className="ew-in" value={manualModel} placeholder="Model (e.g. Galaxy S25)" onChange={(e) => setManualModel(e.target.value)} />
                    </div>
                  </div>
                  <div className="field"><span className="flbl">IMEI</span>
                    <input className="ew-in" value={imei} maxLength={16} placeholder="Type IMEI…" onChange={(e) => setImei(e.target.value.replace(/\D/g, ''))} />
                  </div>
                </>
              )}
            </div>

            {/* STEP 2 — CUSTOMER */}
            <div className={cardClass(1)}>
              <div className="c-title">Who&rsquo;s the customer?</div>
              <div className="c-sub">Look up the CRM account by mobile number, or register a walk-in.</div>

              {!crm?.found && !manualMode && (
                <div className="field"><span className="flbl">Mobile number</span>
                  <div className="irow">
                    <input className="ew-in tc" value={msisdn} maxLength={15} placeholder="e.g. 57271967" onChange={(e) => setMsisdn(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && msisdn.replace(/\D/g, '').length >= 7) lookup.mutate(); }} />
                    <button type="button" className="icon-btn" disabled={msisdn.replace(/\D/g, '').length < 7 || lookup.isPending} onClick={() => lookup.mutate()}><Search size={13} /> {lookup.isPending ? 'Looking up…' : 'Look up'}</button>
                  </div>
                  {lookupMsg && <div className="f-sub" style={{ marginTop: 8 }}>{lookupMsg}</div>}
                </div>
              )}

              {crm?.found && (
                <div className="field">
                  <div className="found f-teal" style={{ justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="avatar" style={{ background: crm.customerType === 'CORPORATE' ? '#6F2C91' : '#00A599' }}>{crm.customerType === 'CORPORATE' ? <Building2 size={16} /> : initials(crm.fullName ?? '')}</div>
                      <div>
                        <div className="f-name">{crm.fullName}</div>
                        <div className="f-sub">{crm.msisdn}{crm.accountType ? ` · ${crm.accountType}` : ''}{crm.status ? ` · ${crm.status}` : ''}</div>
                        <div className="f-pill t"><CheckCircle2 size={10} /> CRM verified · {crm.customerType === 'CORPORATE' ? 'Corporate' : 'Individual'}</div>
                      </div>
                    </div>
                    <button type="button" className="icon-btn" onClick={resetCustomer}><Pencil size={12} /> Change</button>
                  </div>
                </div>
              )}

              {manualMode && !crm?.found && (
                <div className="field"><span className="flbl">Walk-in customer details</span>
                  <div className="irow" style={{ marginBottom: 8 }}>
                    <input className="ew-in" value={manualName} placeholder="Full name" onChange={(e) => setManualName(e.target.value)} />
                    <input className="ew-in" value={manualMsisdn} maxLength={15} placeholder="Mobile" onChange={(e) => setManualMsisdn(e.target.value.replace(/\D/g, ''))} />
                  </div>
                  <input className="ew-in" type="email" value={manualEmail} placeholder="Email" onChange={(e) => setManualEmail(e.target.value)} />
                  <button type="button" className="icon-btn" style={{ marginTop: 8 }} onClick={resetCustomer}><ArrowLeft size={12} /> Back to CRM lookup</button>
                </div>
              )}

              {/* Repair contact — notification channel (CRM case) */}
              {crm?.found && (
                <div className="field"><span className="flbl">Repair contact — receives all SMS / email updates</span>
                  <div className="irow" style={{ marginBottom: 8 }}>
                    <input className="ew-in tc" value={contactName} placeholder="Contact person" onChange={(e) => setContactName(e.target.value)} />
                    <input className="ew-in tc" value={contactNumber} maxLength={15} placeholder="Mobile" onChange={(e) => setContactNumber(e.target.value.replace(/\D/g, ''))} />
                  </div>
                  <input className="ew-in tc" type="email" value={contactEmail} placeholder="Email" onChange={(e) => setContactEmail(e.target.value)} />
                  {!contactReady && <div className="f-sub" style={{ color: '#CC0000', marginTop: 6 }}>A repair contact person is required.</div>}
                </div>
              )}
            </div>

            {/* STEP 3 — FAULT */}
            <div className={cardClass(2)}>
              <div className="c-title">What&rsquo;s the fault?</div>
              <div className="c-sub">Select the category, describe the issue, and assess physical condition.</div>

              <div className="field"><span className="flbl">Fault category</span>
                <div className="og-grid">
                  {FAULT_CATEGORIES.map((c) => {
                    const m = FAULT_META[c]!;
                    return <OptBtn key={c} theme={m.theme} active={faultCategory === c} icon={m.icon} label={c.replace('_', ' ')} onClick={() => setFaultCategory(c)} />;
                  })}
                </div>
              </div>

              <div className="field"><span className="flbl">Description <span style={{ textTransform: 'none', letterSpacing: 0, color: '#CC0000' }}>*</span></span>
                <textarea className="ew-in pc" rows={2} value={faultDescription} placeholder="Describe what the customer reported (min 5 chars)…" onChange={(e) => setFaultDescription(e.target.value)} />
              </div>

              <div className="field"><span className="flbl">Physical condition on drop-off</span>
                <div className="cond-section">
                  {condRow('Screen', 'screen', <Smartphone size={13} color="#C8A0DE" />, [['OK', 'OK'], ['SCRATCHED', 'Scratched'], ['CRACKED', 'Cracked']])}
                  {condRow('Housing', 'housing', <Package size={13} color="#C8A0DE" />, [['OK', 'OK'], ['SCRATCHED', 'Scratched'], ['DENTED', 'Dented']])}
                  {condRow('Liquid indicator', 'liquidIndicator', <Droplet size={13} color="#C8A0DE" />, [['CLEAR', 'Clear'], ['TRIGGERED', 'Triggered']])}
                </div>
              </div>
            </div>

            {/* STEP 4 — WORKFLOW */}
            <div className={cardClass(3)}>
              <div className="c-title">Route the repair</div>
              <div className="c-sub">Workflow is auto-suggested based on warranty status. Override if needed.</div>

              <div className="sum-row">
                <div className="sc sc-r">Device<span>{resolvedDevice?.model ?? '—'}</span></div>
                <div className="sc sc-t">Customer<span>{resolvedCustomer?.fullName || '—'}</span></div>
                <div className="sc sc-p">Fault<span>{faultCategory.replace('_', ' ')}</span></div>
                <div className="sc sc-g">Warranty<span>{resolvedDevice?.inWarranty ? 'In warranty' : 'Out of warranty'}</span></div>
              </div>

              {([
                { w: 'WARRANTY', icon: <ShieldCheck size={18} />, ic: 'background:#FFF8E0;color:#A07800', t: 'Warranty repair', d: 'Dispatched to head office for diagnostics — no charge to customer.' },
                { w: 'OOW', icon: <ReceiptText size={18} />, ic: 'background:#FFF0F0;color:#CC0000', t: 'Out of warranty', d: 'Customer pays. Quotation required before work begins.' },
                { w: 'OBF', icon: <Package size={18} />, ic: 'background:#F3EAF9;color:#6F2C91', t: 'Out-of-box failure', d: 'Failed within 7 days of purchase — immediate replacement eligible.' },
              ] as const).map((o) => {
                const [bg, color] = o.ic.split(';').map((s) => s.split(':')[1]);
                return (
                  <div key={o.w} className={`wfc ${workflowType === o.w ? 'sel' : ''}`} onClick={() => setWorkflowType(o.w)}>
                    <div className="wf-ic" style={{ background: bg, color }}>{o.icon}</div>
                    <div>
                      <div className="wf-t">{o.t}{resolvedDevice && ((o.w === 'WARRANTY' && resolvedDevice.inWarranty) || (o.w === 'OOW' && !resolvedDevice.inWarranty)) && <span className="rec-pill">Recommended</span>}</div>
                      <div className="wf-d">{o.d}</div>
                    </div>
                  </div>
                );
              })}

              <div className="field" style={{ marginTop: 12 }}>
                <label className="clbl" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={warrantyOverride} onChange={(e) => setWarrantyOverride(e.target.checked)} /> Override warranty decision (logged)
                </label>
                {warrantyOverride && <input className="ew-in" style={{ marginTop: 8 }} value={overrideReason} placeholder="Mandatory override reason" onChange={(e) => setOverrideReason(e.target.value)} />}
              </div>

              {error && <div className="found f-red" style={{ marginTop: 12 }}><div className="f-ic r"><X size={16} /></div><div className="f-name" style={{ color: '#CC0000' }}>{error}</div></div>}
            </div>
          </div>

          <div className="card-nav">
            <div>{step > 0 && <button type="button" className="btn-back" onClick={() => setStep(step - 1)}><ArrowLeft size={14} /> Back</button>}</div>
            <button type="button" className={`btn-cta ${cfg.cta}`} disabled={!stepValid[step]} onClick={handleCta}>
              {step < 3 ? <>Continue <ArrowRight size={15} /></> : <><ClipboardCheck size={15} /> {capture.isPending ? 'Capturing…' : 'Capture repair order'}</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DeviceFound({ device, sale, line }: { device: PosDevice; sale?: PosSalesRow; line?: PosTxnLine }) {
  const inW = device.inWarranty;
  const soldInfo = sale ? `Sold ${sale.TRANS_DATE.slice(0, 10)} · ${sale.CUSTOMERNAME ?? ''}` : line ? `Sold ${line.saleDate ?? '—'} · ${line.customerName ?? ''}` : null;
  return (
    <div className="found f-red" style={{ marginTop: 8 }}>
      <div className="f-ic r"><Smartphone size={18} /></div>
      <div>
        <div className="f-name">{device.model}</div>
        <div className="f-sub mono">{device.imei}{soldInfo ? <span style={{ fontFamily: 'Asap', marginLeft: 8 }}>· {soldInfo}</span> : null}</div>
        <div className={`f-pill ${inW ? 't' : 'r'}`}><ShieldCheck size={10} /> {device.saleDate ? (inW ? `In warranty — ${device.warrantyDaysRemaining} days left` : 'Out of warranty') : 'Warranty unknown'}</div>
      </div>
    </div>
  );
}

function NoMatch({ text, onManual }: { text: string; onManual: () => void }) {
  return (
    <div className="found f-info" style={{ marginTop: 8, justifyContent: 'space-between' }}>
      <span className="f-sub">{text}</span>
      <button type="button" className="icon-btn" onClick={onManual}><Pencil size={12} /> Enter manually</button>
    </div>
  );
}
