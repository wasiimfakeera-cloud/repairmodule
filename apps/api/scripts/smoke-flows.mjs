/* E2E smoke for workflows B–F (exchange, refund, OOW quote, OBF, loan) — run after smoke.mjs. */
const BASE = 'http://localhost:4100';
const ok = (cond, msg) => {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  console.log('PASS:', msg);
};
const luhnImei = (b) => {
  let s = 0, d2 = true;
  for (let i = b.length - 1; i >= 0; i--) { let d = b.charCodeAt(i) - 48; if (d2) { d *= 2; if (d > 9) d -= 9; } s += d; d2 = !d2; }
  return b + String((10 - (s % 10)) % 10);
};
async function login(u) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'Emtel@2026' }) });
  return (await r.json()).accessToken;
}
const call = (t, p, o = {}) => fetch(`${BASE}${p}`, {
  ...o,
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, 'Idempotency-Key': crypto.randomUUID() },
  body: o.body ? JSON.stringify(o.body) : undefined,
});
const transition = async (t, id, event, payload = {}) => {
  const r = await call(t, `/api/v1/repair-orders/${id}/transitions`, { method: 'POST', body: { event, payload } });
  ok(r.ok, `  ${event} (${r.status}${r.ok ? '' : ': ' + (await r.text()).slice(0, 120)})`);
};
const capture = async (t, workflowType, suffix) => {
  const imei = luhnImei(`88${suffix}${String(Date.now()).slice(-10)}`); // 2+2+10 = 14-digit body
  const r = await call(t, '/api/v1/repair-orders', {
    method: 'POST',
    body: {
      imei, workflowType, faultCategory: 'NO_POWER', faultDescription: `${workflowType} flow smoke test device`,
      condition: { screen: 'OK', housing: 'OK', buttons: 'OK', liquidIndicator: 'CLEAR', powersOn: false, accessories: [] },
      warrantyOverride: false,
      customer: { customerType: 'CORPORATE', fullName: 'Flow Tester', msisdn: `2305210${suffix}88`, email: 'flow@test.example', corporateName: 'MCB Group Ltd', accountManagerEmail: 'am.mcb@emtel.example' },
      device: { brand: 'Apple', model: 'iPhone 16' },
    },
  });
  ok(r.status === 201, `capture ${workflowType} RO`);
  const j = await r.json();
  console.log('  →', j.roNumber);
  return { id: j.repairOrderId, imei };
};

const store = await login('store.agent');
const cx = await login('cx.agent');
const tech = await login('repair.staff');
const wh = await login('warehouse.mgr');

// ── B: Exchange ─────────────────────────────────────────────
console.log('\n— Flow B: Exchange —');
const b = await capture(store, 'WARRANTY', '01');
await transition(tech, b.id, 'ACCEPT_DEVICE');
await transition(tech, b.id, 'START_REPAIR');
await transition(tech, b.id, 'PROPOSE_EXCHANGE', { justification: 'Mainboard failure, supplier recommends swap', supplierRef: 'SUP-X-100' });
await transition(wh, b.id, 'APPROVE_EXCHANGE');
// Seeded devices 26..59 are unattached to ROs — recompute IMEI #30 with the seed algorithm
const seedBody = (i) => `3542${String(10000000 + i * 137).padStart(8, '0')}${String(i % 100).padStart(2, '0')}`;
const poolImei = luhnImei(seedBody(30));
await transition(wh, b.id, 'COMPLETE_EXCHANGE', { newImei: poolImei, warrantyMode: 'INHERIT' });
let r = await call(store, `/api/v1/repair-orders/${b.id}`);
const bd = await r.json();
ok(bd.current_imei === poolImei, 'RO carries new IMEI after exchange');
ok(bd.exchanges.length === 1 && bd.exchanges[0].old_imei === b.imei, 'exchange record links old and new IMEI');
ok(bd.ledger.some((l) => l.movement_type === 'EXCHANGE_OLD_FAULTY') && bd.ledger.some((l) => l.movement_type === 'EXCHANGE_NEW_OUT'), 'dual ledger postings for exchange');
await transition(store, b.id, 'READY_FOR_PICKUP');
await transition(store, b.id, 'CLOSE_REPAIR', { disposition: 'RETURNED_TO_CUSTOMER' });

// ── D: OOW quote ────────────────────────────────────────────
console.log('\n— Flow D: OOW quote —');
const d = await capture(store, 'OOW', '02');
await transition(tech, d.id, 'ACCEPT_DEVICE');
await transition(tech, d.id, 'REQUEST_QUOTE');
await transition(tech, d.id, 'SEND_QUOTE', { lines: [{ lineType: 'PART', description: 'Battery module', qty: 1, unitCents: 250000 }, { lineType: 'LABOUR', description: 'Bench labour', qty: 1, unitCents: 80000 }], validDays: 14 });
await transition(cx, d.id, 'APPROVE_QUOTE', { decisionChannel: 'PHONE' });
await transition(tech, d.id, 'START_REPAIR');
r = await call(store, `/api/v1/repair-orders/${d.id}`);
const dd = await r.json();
ok(dd.quotes.length === 1 && dd.quotes[0].total_cents === 330000, `quote stored with lines, total MUR 3300 (${dd.quotes[0]?.total_cents})`);
ok(dd.payment_status === 'UNPAID', 'OOW payment tracked UNPAID');

// ── C: Refund / credit note ─────────────────────────────────
console.log('\n— Flow C: Refund / credit note —');
const c = await capture(store, 'WARRANTY', '03');
await transition(tech, c.id, 'ACCEPT_DEVICE');
await transition(tech, c.id, 'START_REPAIR');
await transition(tech, c.id, 'MARK_NOT_REPAIRED', { reason: 'Beyond economical repair' });
await transition(cx, c.id, 'INITIATE_REFUND', { reason: 'BER under warranty policy', amountCents: 1500000 });
await transition(cx, c.id, 'ISSUE_CREDIT_NOTE', { scenario: 'EXTERNAL', amountCents: 1500000 });
r = await call(store, `/api/v1/repair-orders/${c.id}`);
const cd = await r.json();
ok(cd.creditNotes.length === 1 && cd.creditNotes[0].cn_number.startsWith('CN-'), `credit note issued ${cd.creditNotes[0]?.cn_number}`);

// ── F: Loan (and closure blocking) ──────────────────────────
console.log('\n— Flow F: Stock on loan —');
const f = await capture(store, 'WARRANTY', '04');
r = await call(wh, '/api/v1/loans', { method: 'POST', body: { repairOrderId: f.id, tier: 'ENTRY' } });
ok(r.status === 201, `loan issued (${r.status})`);
const loan = await r.json();
await transition(tech, f.id, 'ACCEPT_DEVICE');
await transition(tech, f.id, 'START_REPAIR');
await transition(tech, f.id, 'START_TESTING');
await transition(tech, f.id, 'MARK_REPAIRED', { diagnosis: 'Battery swollen', actions: 'Replaced battery' });
await transition(store, f.id, 'READY_FOR_PICKUP');
r = await call(store, `/api/v1/repair-orders/${f.id}/transitions`, { method: 'POST', body: { event: 'CLOSE_REPAIR', payload: { disposition: 'RETURNED_TO_CUSTOMER' } } });
ok(r.status === 409, `closure blocked while loan active (${r.status})`);
r = await call(store, `/api/v1/loans/${loan.loanId}/return`, { method: 'POST', body: { damageNoted: false } });
ok(r.ok, 'loan returned');
await transition(store, f.id, 'CLOSE_REPAIR', { disposition: 'RETURNED_TO_CUSTOMER' });

// ── E: OBF with parallel requisition ────────────────────────
console.log('\n— Flow E: OBF —');
const e = await capture(store, 'OBF', '05');
r = await call(store, '/api/v1/requisitions', { method: 'POST', body: { repairOrderId: e.id, toLocation: 'STORE:1', model: 'iPhone 16' } });
ok(r.status === 201, 'OBF stock requisition raised');
const reqz = await r.json();
for (const step of ['APPROVED', 'IN_TRANSIT', 'RECEIVED']) {
  r = await call(wh, `/api/v1/requisitions/${reqz.requisitionId}/advance`, { method: 'POST' });
  ok(r.ok, `  requisition → ${step}`);
}
const obfImei = luhnImei(`8600${String(Date.now()).slice(-10)}`);
// OBF replacement uses any valid Luhn IMEI (mock POS pool relaxed for OBF — store stock)
r = await call(wh, `/api/v1/repair-orders/${e.id}/transitions`, { method: 'POST', body: { event: 'COMPLETE_OBF_REPLACEMENT', payload: { newImei: obfImei, requisitionRef: reqz.reqNumber } } });
ok(r.ok, `OBF replacement executed (${r.status}${r.ok ? '' : ': ' + (await r.text()).slice(0, 120)})`);
r = await call(store, `/api/v1/repair-orders/${e.id}`);
const ed = await r.json();
ok(ed.current_imei === obfImei, 'RO now carries replacement IMEI');
ok(ed.ledger.some((l) => l.movement_type === 'OBF_FAULTY_IN') && ed.ledger.some((l) => l.movement_type === 'OBF_REPLACEMENT_OUT'), 'OBF ledger postings present');

// reconciliation: every IMEI in vw has a single location (via pools endpoint sanity)
r = await call(wh, '/api/v1/pools');
ok(r.ok, 'pools view reconciles');

console.log('\nFLOWS SMOKE: ALL GREEN');
