/* E2E smoke: warranty lifecycle (flow A, revised HO flow) — shop → HO diagnostic → in-house repair → pickup. */
const BASE = 'http://localhost:4100';
const ok = (cond, msg) => {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  console.log('PASS:', msg);
};

async function login(username) {
  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'Emtel@2026' }),
  });
  ok(r.ok, `login ${username}`);
  return (await r.json()).accessToken;
}

function luhnImei(body14) {
  let sum = 0, dbl = true;
  for (let i = body14.length - 1; i >= 0; i--) {
    let d = body14.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d; dbl = !dbl;
  }
  return body14 + String((10 - (sum % 10)) % 10);
}

const call = (token, path, opts = {}) =>
  fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(opts.idem ? { 'Idempotency-Key': opts.idem } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

const store = await login('store.agent');
const ho = await login('ho.team');
const auditor = await login('auditor');

// 1. capture at shop
const imei = luhnImei(`9911${String(Date.now()).slice(-10)}`);
const createBody = {
  imei, workflowType: 'WARRANTY', faultCategory: 'SCREEN',
  faultDescription: 'Smoke test — cracked screen after drop',
  condition: { screen: 'CRACKED', housing: 'OK', buttons: 'OK', liquidIndicator: 'CLEAR', powersOn: true, accessories: [] },
  warrantyOverride: false,
  customer: { customerType: 'INDIVIDUAL', fullName: 'Smoke Tester', msisdn: '23052109999', email: 'smoke@test.example' },
  device: { brand: 'Samsung', model: 'Galaxy S25' },
};
const idem = crypto.randomUUID();
let r = await call(store, '/api/v1/repair-orders', { method: 'POST', body: createBody, idem });
ok(r.status === 201, 'capture RO at shop');
const { repairOrderId, roNumber } = await r.json();
console.log('  RO:', roNumber);

// 2. idempotency replay
r = await call(store, '/api/v1/repair-orders', { method: 'POST', body: createBody, idem });
const replay = await r.json();
ok(r.headers.get('idempotency-replayed') === 'true' && replay.roNumber === roNumber, 'idempotent replay returns same RO');

// 3. wrong role rejected
r = await call(auditor, `/api/v1/repair-orders/${repairOrderId}/transitions`, { method: 'POST', body: { event: 'DISPATCH_TO_HO' } });
ok(r.status === 403, 'auditor cannot dispatch (role guard)');

// 4. illegal transition rejected
r = await call(ho, `/api/v1/repair-orders/${repairOrderId}/transitions`, { method: 'POST', body: { event: 'MARK_REPAIRED' } });
ok(r.status === 409, 'illegal transition rejected');

// 5. drive the revised lifecycle: shop → HO → diagnosis → in-house repair → QC → pickup → close
const steps = [
  [store, 'DISPATCH_TO_HO', {}],
  [ho, 'RECEIVE_AT_HO', {}],
  [ho, 'START_DIAGNOSIS', {}],
  [ho, 'REPAIR_IN_HOUSE', { diagnosis: 'Loose display connector — minor fix at Emtel' }],
  [ho, 'START_TESTING', {}],
  [ho, 'MARK_REPAIRED', { diagnosis: 'Connector reseated', actions: 'Reseated display flex, QC passed' }],
  [ho, 'READY_FOR_PICKUP', {}],
  [store, 'CLOSE_REPAIR', { disposition: 'RETURNED_TO_CUSTOMER' }],
];
for (const [token, event, payload] of steps) {
  r = await call(token, `/api/v1/repair-orders/${repairOrderId}/transitions`, {
    method: 'POST', body: { event, payload }, idem: crypto.randomUUID(),
  });
  ok(r.ok, `transition ${event} (${r.status}${r.ok ? '' : ': ' + (await r.text()).slice(0, 120)})`);
}

// 6. auditor: can read, cannot mutate
r = await call(auditor, `/api/v1/repair-orders/${repairOrderId}`);
ok(r.ok, 'auditor can read RO');
r = await call(auditor, `/api/v1/repair-orders/${repairOrderId}/comments`, { method: 'POST', body: { body: 'x', customerVisible: false } });
ok(r.status === 403, 'auditor mutation blocked');

// 7. wait for outbox → notifications
await new Promise((res) => setTimeout(res, 5000));
r = await call(store, `/api/v1/repair-orders/${repairOrderId}`);
const detail = await r.json();
ok(detail.status === 'REPAIR_CLOSED', 'RO closed');
ok(detail.history.length >= 9, `history rows written (${detail.history.length})`);
ok(detail.ledger.some((l) => l.movement_type === 'DISPATCH_TO_HQ'), 'shop→HQ ledger posting present');
ok(detail.ledger.some((l) => l.movement_type === 'CUSTOMER_OUT' && l.from_location === 'HQ:MAIN'), 'customer collected at HO');
ok(detail.notifications.length >= 1, `notifications logged (${detail.notifications.length})`);

// 8. search
r = await call(store, `/api/v1/search?q=${imei}`);
const s = await r.json();
ok(s.repairOrders.some((x) => x.ro_number === roNumber), 'search by IMEI finds RO');

console.log('\nSMOKE: ALL GREEN —', roNumber);
