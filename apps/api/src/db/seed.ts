/**
 * Demo seed — Architecture §6: 3 stores, 2 repair centers, 4 suppliers,
 * 60 devices (valid Luhn IMEIs), 25 ROs across workflow types and statuses,
 * loan pool + active loans, an SLA-red cluster, one user per role, Note_01–06 templates.
 * Synthetic data only (CLAUDE.md). Idempotent: skips if stores already exist.
 */
import argon2 from 'argon2';
import { makeImei } from '@rms/shared';
import { closePool, getPool, sql } from './pool.js';

const PASSWORD = 'Emtel@2026';

async function run(): Promise<void> {
  const pool = await getPool();
  const existing = await pool.request().query('SELECT COUNT(*) AS n FROM rms.Store');
  if (existing.recordset[0].n > 0) {
    console.log('seed: data already present, skipping');
    return;
  }

  // ── Masters ────────────────────────────────────────────────
  await pool.request().query(`
    INSERT INTO rms.Store (code, name, location_tag, contact_email) VALUES
      ('QB1', N'Emtel Store Quatre Bornes', 'STORE:1', 'qb1.store@emtel.example'),
      ('PL1', N'Emtel Store Port Louis',    'STORE:2', 'pl1.store@emtel.example'),
      ('GB1', N'Emtel Store Grand Baie',    'STORE:3', 'gb1.store@emtel.example');
    INSERT INTO rms.Supplier (code, name, contact_email) VALUES
      ('SAMS', N'Samsung Gulf Electronics', 'service@samsung.example'),
      ('APPL', N'Apple Authorised Dist.',   'repairs@apple-dist.example'),
      ('XIAO', N'Xiaomi Indian Ocean',      'support@xiaomi-io.example'),
      ('NOKI', N'HMD Global (Nokia)',       'care@hmd.example');
    -- External service-centre partners (Emtel is NOT a repair centre; HO refers units out)
    INSERT INTO rms.Repair_Center (code, name, location_tag, supplier_id) VALUES
      ('SC_SAMSUNG', N'Samsung Authorised Service Centre',  'CENTER:1', 1),
      ('SC_APPLE',   N'Apple Authorised Service Centre',    'CENTER:2', 2),
      ('SC_XIAOMI',  N'Xiaomi Service Centre',              'CENTER:3', 3),
      ('SC_HUAWEI',  N'Huawei Service Centre',              'CENTER:4', NULL),
      ('SC_NOKIA',   N'HMD / Nokia Service Centre',         'CENTER:5', 4),
      ('SC_MULTI',   N'FoneCare Multi-brand Service Centre', 'CENTER:6', NULL);
    INSERT INTO rms.Sla_Policy (workflow_type, supplier_id, target_business_days, amber_pct) VALUES
      ('WARRANTY', NULL, 10, 70), ('OOW', NULL, 3, 70), ('OBF', NULL, 2, 70);
    INSERT INTO rms.Holiday_Calendar (holiday_date, name) VALUES
      ('2026-01-01', N'New Year''s Day'), ('2026-01-02', N'New Year Holiday'),
      ('2026-02-01', N'Abolition of Slavery'), ('2026-03-12', N'Independence Day'),
      ('2026-05-01', N'Labour Day'), ('2026-11-02', N'Arrival of Indentured Labourers'),
      ('2026-12-25', N'Christmas Day');
  `);

  // ── Users (one per role) ───────────────────────────────────
  const hash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
  const users: [string, string, string, number | null, number | null][] = [
    ['store.agent', 'Priya Beeharry', 'STORE_AGENT', 1, null],
    ['cx.agent', 'Jean-Luc Ramsamy', 'CX_AGENT', null, null],
    ['warehouse.mgr', 'Ashok Gopaul', 'WAREHOUSE_MANAGER', null, null],
    ['ho.team', 'Marie Latour (HO Repair Team)', 'REPAIR_CENTER_STAFF', null, null],
    ['admin', 'Sandrine Wong', 'ADMIN', null, null],
    ['auditor', 'Vikram Auditor', 'AUDITOR', null, null],
  ];
  for (const [username, fullName, role, storeId, centerId] of users) {
    const req = pool.request();
    req.input('u', sql.VarChar(60), username);
    req.input('n', sql.NVarChar(160), fullName);
    req.input('e', sql.NVarChar(160), `${username}@emtel.example`);
    req.input('h', sql.VarChar(200), hash);
    req.input('s', sql.BigInt, storeId);
    req.input('c', sql.BigInt, centerId);
    req.input('r', sql.VarChar(30), role);
    req.input('p', sql.VarChar(20), role === 'ADMIN' ? '23052990000' : null);
    await req.query(`
      INSERT INTO rms.App_User (username, full_name, email, password_hash, store_id, repair_center_id, phone)
      VALUES (@u, @n, @e, @h, @s, @c, @p);
      INSERT INTO rms.User_Role (app_user_id, role_code) VALUES (SCOPE_IDENTITY(), @r);`);
  }

  // ── Notification templates Note_01..06 ─────────────────────
  const templates: [string, string, string][] = [
    ['NOTE_01', 'Dear {{customerName}}, your repair order {{roNumber}} for {{device}} has been registered at {{store}}. We will keep you informed. - Emtel', 'Repair order {{roNumber}} registered'],
    ['NOTE_02', 'Dear {{customerName}}, your device ({{roNumber}}) is now under repair. - Emtel', 'Your device is under repair'],
    ['NOTE_03', 'Update on {{roNumber}}: {{comment}} - Emtel', 'Update on your repair {{roNumber}}'],
    ['NOTE_04', 'Good news {{customerName}}! Your device ({{roNumber}}) is ready for pickup at {{store}}. Please bring your receipt and ID. - Emtel', 'Your device is ready for pickup'],
    ['NOTE_05', 'Dear {{customerName}}, regarding {{roNumber}}: your device could not be repaired. Please collect it at {{store}}. - Emtel', 'Please collect your device'],
    ['NOTE_06', 'Dear {{customerName}}, your out-of-box failure case {{roNumber}} is being processed at {{store}}. - Emtel', 'OBF case {{roNumber}} update'],
  ];
  for (const [code, body, subject] of templates) {
    for (const audience of ['INDIVIDUAL', 'CORPORATE']) {
      for (const channel of ['SMS', 'EMAIL']) {
        const req = pool.request();
        req.input('code', sql.VarChar(10), code);
        req.input('aud', sql.VarChar(10), audience);
        req.input('ch', sql.VarChar(6), channel);
        req.input('subject', sql.NVarChar(200), channel === 'EMAIL' ? subject : null);
        req.input('body', sql.NVarChar(sql.MAX), audience === 'CORPORATE' ? body + ' (Your account manager has been copied.)' : body);
        await req.query(`
          INSERT INTO rms.Notification_Template (note_code, audience, channel, language, version, subject, body)
          VALUES (@code, @aud, @ch, 'EN', 1, @subject, @body)`);
      }
    }
  }

  // ── Devices: 60 with valid Luhn IMEIs ──────────────────────
  const models: [string, string, number][] = [
    ['Samsung', 'Galaxy S25', 1], ['Samsung', 'Galaxy A56', 1],
    ['Apple', 'iPhone 16', 2], ['Apple', 'iPhone 15', 2],
    ['Xiaomi', 'Redmi Note 14', 3], ['Nokia', 'G42', 4],
  ];
  const deviceImeis: string[] = [];
  for (let i = 0; i < 60; i++) {
    const [brand, model, supplierId] = models[i % models.length]!;
    const imei = makeImei(`3542${String(10000000 + i * 137).padStart(8, '0')}${String(i % 100).padStart(2, '0')}`);
    deviceImeis.push(imei);
    const saleDaysAgo = 30 + i * 11;
    const req = pool.request();
    req.input('imei', sql.VarChar(15), imei);
    req.input('brand', sql.NVarChar(60), brand);
    req.input('model', sql.NVarChar(120), model);
    req.input('inv', sql.VarChar(40), `INV-2025-${String(40000 + i)}`);
    req.input('sale', sql.Date, new Date(Date.now() - saleDaysAgo * 86_400_000));
    req.input('wend', sql.Date, new Date(Date.now() + (365 - saleDaysAgo) * 86_400_000));
    req.input('sup', sql.BigInt, supplierId);
    await req.query(`
      INSERT INTO rms.Device_Master (imei, brand, model, pos_invoice_no, sale_date, warranty_end, supplier_id)
      VALUES (@imei, @brand, @model, @inv, @sale, @wend, @sup)`);
  }

  // ── Customers ──────────────────────────────────────────────
  const customers: [string, string, string, string | null, string | null][] = [
    ['INDIVIDUAL', 'Anisha Ramgoolam', '23052100001', null, null],
    ['INDIVIDUAL', 'Kevin Chan Yip', '23052100002', null, null],
    ['INDIVIDUAL', 'Fatima Joomun', '23052100003', null, null],
    ['INDIVIDUAL', 'David Maurel', '23052100004', null, null],
    ['CORPORATE', 'Rakesh Seetul', '23052100005', 'MCB Group Ltd', 'am.mcb@emtel.example'],
    ['CORPORATE', 'Stéphanie Lee', '23052100006', 'IBL Together', 'am.ibl@emtel.example'],
  ];
  for (const [type, name, msisdn, corp, am] of customers) {
    const req = pool.request();
    req.input('t', sql.VarChar(12), type);
    req.input('clm', sql.VarChar(40), `CLM-${msisdn}`);
    req.input('n', sql.NVarChar(160), name);
    req.input('m', sql.VarChar(15), msisdn);
    req.input('e', sql.NVarChar(160), `${name.toLowerCase().replace(/[^a-z]/g, '.')}@mail.example`);
    req.input('c', sql.NVarChar(160), corp);
    req.input('am', sql.NVarChar(160), am);
    await req.query(`
      INSERT INTO rms.Customer (customer_type, clm_ref, full_name, msisdn, email, corporate_name, account_manager_email)
      VALUES (@t, @clm, @n, @m, @e, @c, @am)`);
  }

  // ── Loan pool ──────────────────────────────────────────────
  for (let i = 0; i < 8; i++) {
    const imei = makeImei(`8600${String(20000000 + i * 311).padStart(8, '0')}${String(i).padStart(2, '0')}`);
    const req = pool.request();
    req.input('imei', sql.VarChar(15), imei);
    req.input('brand', sql.NVarChar(60), 'Samsung');
    req.input('model', sql.NVarChar(120), i < 4 ? 'Galaxy A16 (Loaner)' : 'Galaxy S24 (Loaner)');
    req.input('tier', sql.VarChar(10), i < 4 ? 'ENTRY' : 'FLAGSHIP');
    await req.query(`
      INSERT INTO rms.Loan_Pool_Device (imei, brand, model, tier, pool_status)
      VALUES (@imei, @brand, @model, @tier, 'AVAILABLE')`);
  }

  // ── 25 ROs across statuses (with history + ledger + SLA mix) ──
  type SeedRo = { status: string; wf: string; daysAgo: number; sla: string };
  const seedRos: SeedRo[] = [
    // SLA-red cluster (aged, still open)
    { status: 'AT_SERVICE_CENTER', wf: 'WARRANTY', daysAgo: 21, sla: 'RED' },
    { status: 'AT_SERVICE_CENTER', wf: 'WARRANTY', daysAgo: 18, sla: 'RED' },
    { status: 'UNDER_DIAGNOSIS', wf: 'WARRANTY', daysAgo: 16, sla: 'RED' },
    { status: 'QUOTE_SENT', wf: 'OOW', daysAgo: 15, sla: 'RED' },
    // amber
    { status: 'UNDER_TESTING', wf: 'WARRANTY', daysAgo: 8, sla: 'AMBER' },
    { status: 'AT_SERVICE_CENTER', wf: 'WARRANTY', daysAgo: 7, sla: 'AMBER' },
    { status: 'AWAITING_QUOTE', wf: 'OOW', daysAgo: 2, sla: 'AMBER' },
    // green spread across the revised lifecycle
    { status: 'REPAIR_CAPTURED', wf: 'WARRANTY', daysAgo: 0, sla: 'GREEN' },
    { status: 'DISPATCHED_TO_HO', wf: 'WARRANTY', daysAgo: 1, sla: 'GREEN' },
    { status: 'HO_RECEIVED', wf: 'WARRANTY', daysAgo: 2, sla: 'GREEN' },
    { status: 'UNDER_DIAGNOSIS', wf: 'WARRANTY', daysAgo: 2, sla: 'GREEN' },
    { status: 'UNDER_REPAIR', wf: 'WARRANTY', daysAgo: 3, sla: 'GREEN' },
    { status: 'REFERRED_TO_SC', wf: 'WARRANTY', daysAgo: 3, sla: 'GREEN' },
    { status: 'AT_SERVICE_CENTER', wf: 'WARRANTY', daysAgo: 4, sla: 'GREEN' },
    { status: 'UNDER_TESTING', wf: 'WARRANTY', daysAgo: 4, sla: 'GREEN' },
    { status: 'REPAIRED', wf: 'WARRANTY', daysAgo: 5, sla: 'GREEN' },
    { status: 'NOT_REPAIRED', wf: 'WARRANTY', daysAgo: 6, sla: 'GREEN' },
    { status: 'AWAITING_CUSTOMER_PICKUP', wf: 'WARRANTY', daysAgo: 6, sla: 'GREEN' },
    { status: 'REPAIR_CLOSED', wf: 'WARRANTY', daysAgo: 12, sla: 'GREEN' },
    { status: 'AWAITING_QUOTE', wf: 'OOW', daysAgo: 1, sla: 'GREEN' },
    { status: 'QUOTE_APPROVED', wf: 'OOW', daysAgo: 3, sla: 'GREEN' },
    { status: 'EXCHANGE_PROPOSED', wf: 'WARRANTY', daysAgo: 4, sla: 'GREEN' },
    { status: 'REFUND_INITIATED', wf: 'WARRANTY', daysAgo: 3, sla: 'GREEN' },
    { status: 'REPAIR_CAPTURED', wf: 'OBF', daysAgo: 0, sla: 'GREEN' },
    { status: 'REPAIR_CAPTURED', wf: 'OBF', daysAgo: 1, sla: 'AMBER' },
  ];

  // Canonical path to walk for history rows up to each status (revised HO flow)
  const INTAKE = ['REPAIR_CAPTURED', 'DISPATCHED_TO_HO', 'HO_RECEIVED', 'UNDER_DIAGNOSIS'];
  const PATHS: Record<string, string[]> = {
    REPAIR_CAPTURED: ['REPAIR_CAPTURED'],
    DISPATCHED_TO_HO: ['REPAIR_CAPTURED', 'DISPATCHED_TO_HO'],
    HO_RECEIVED: ['REPAIR_CAPTURED', 'DISPATCHED_TO_HO', 'HO_RECEIVED'],
    UNDER_DIAGNOSIS: INTAKE,
    UNDER_REPAIR: [...INTAKE, 'UNDER_REPAIR'],
    REFERRED_TO_SC: [...INTAKE, 'REFERRED_TO_SC'],
    AT_SERVICE_CENTER: [...INTAKE, 'REFERRED_TO_SC', 'AT_SERVICE_CENTER'],
    UNDER_TESTING: [...INTAKE, 'UNDER_REPAIR', 'UNDER_TESTING'],
    REPAIRED: [...INTAKE, 'UNDER_REPAIR', 'UNDER_TESTING', 'REPAIRED'],
    NOT_REPAIRED: [...INTAKE, 'REFERRED_TO_SC', 'AT_SERVICE_CENTER', 'NOT_REPAIRED'],
    AWAITING_CUSTOMER_PICKUP: [...INTAKE, 'UNDER_REPAIR', 'UNDER_TESTING', 'REPAIRED', 'AWAITING_CUSTOMER_PICKUP'],
    REPAIR_CLOSED: [...INTAKE, 'UNDER_REPAIR', 'UNDER_TESTING', 'REPAIRED', 'AWAITING_CUSTOMER_PICKUP', 'REPAIR_CLOSED'],
    AWAITING_QUOTE: [...INTAKE, 'AWAITING_QUOTE'],
    QUOTE_SENT: [...INTAKE, 'AWAITING_QUOTE', 'QUOTE_SENT'],
    QUOTE_APPROVED: [...INTAKE, 'AWAITING_QUOTE', 'QUOTE_SENT', 'QUOTE_APPROVED'],
    EXCHANGE_PROPOSED: [...INTAKE, 'REFERRED_TO_SC', 'AT_SERVICE_CENTER', 'EXCHANGE_PROPOSED'],
    EXCHANGE_APPROVED: [...INTAKE, 'REFERRED_TO_SC', 'AT_SERVICE_CENTER', 'EXCHANGE_PROPOSED', 'EXCHANGE_APPROVED'],
    REFUND_INITIATED: [...INTAKE, 'REFERRED_TO_SC', 'AT_SERVICE_CENTER', 'NOT_REPAIRED', 'REFUND_INITIATED'],
  };

  const faultCats = ['SCREEN', 'BATTERY', 'CHARGING', 'NO_POWER', 'SOFTWARE'];
  for (let i = 0; i < seedRos.length; i++) {
    const s = seedRos[i]!;
    const imei = deviceImeis[i]!;
    const createdAt = new Date(Date.now() - s.daysAgo * 86_400_000);
    const seqRes = await pool.request().query('SELECT NEXT VALUE FOR rms.Seq_RO AS n');
    const roNumber = `RO-2026-${String(seqRes.recordset[0].n).padStart(6, '0')}`;
    const req = pool.request();
    req.input('rn', sql.VarChar(20), roNumber);
    req.input('wf', sql.VarChar(12), s.wf);
    req.input('st', sql.VarChar(30), s.status);
    req.input('cust', sql.BigInt, (i % 6) + 1);
    req.input('dev', sql.BigInt, i + 1);
    req.input('imei', sql.VarChar(15), imei);
    req.input('store', sql.BigInt, (i % 3) + 1);
    req.input('center', sql.BigInt, s.status === 'REPAIR_CAPTURED' ? null : (i % 2) + 1);
    req.input('fc', sql.VarChar(40), faultCats[i % faultCats.length]);
    req.input('fd', sql.NVarChar(1000), `Customer reports ${faultCats[i % faultCats.length]!.toLowerCase().replace('_', ' ')} issue.`);
    req.input('pay', sql.VarChar(10), s.wf === 'OOW' ? 'UNPAID' : null);
    req.input('sla', sql.VarChar(6), s.sla);
    req.input('due', sql.DateTime2, new Date(createdAt.getTime() + 10 * 86_400_000));
    req.input('created', sql.DateTime2, createdAt);
    req.input('closed', sql.DateTime2, s.status === 'REPAIR_CLOSED' ? new Date(createdAt.getTime() + 7 * 86_400_000) : null);
    const roRes = await req.query(`
      INSERT INTO rms.Repair_Order (ro_number, workflow_type, status, customer_id, device_id, current_imei,
        store_id, repair_center_id, fault_category, fault_description, payment_status, sla_state, sla_due_at, created_by, created_at, closed_at)
      OUTPUT INSERTED.repair_order_id
      VALUES (@rn, @wf, @st, @cust, @dev, @imei, @store, @center, @fc, @fd, @pay, @sla, @due, 1, @created, @closed)`);
    const roId: number = roRes.recordset[0].repair_order_id;

    // history walk
    const path = PATHS[s.status] ?? ['REPAIR_CAPTURED'];
    let prev: string | null = null;
    for (let h = 0; h < path.length; h++) {
      const hr = pool.request();
      hr.input('ro', sql.BigInt, roId);
      hr.input('from', sql.VarChar(30), prev);
      hr.input('to', sql.VarChar(30), path[h]);
      hr.input('ev', sql.VarChar(60), h === 0 ? 'CAPTURE' : `SEED_${path[h]}`);
      hr.input('at', sql.DateTime2, new Date(createdAt.getTime() + h * 3_600_000 * 8));
      await hr.query(`
        INSERT INTO rms.Repair_Status_History (repair_order_id, from_status, to_status, event_name, actor_user_id, actor_role, occurred_at)
        VALUES (@ro, @from, @to, @ev, 1, 'STORE_AGENT', @at)`);
      prev = path[h]!;
    }

    // ledger: device received from customer
    const lr = pool.request();
    lr.input('imei', sql.VarChar(15), imei);
    lr.input('ro', sql.BigInt, roId);
    lr.input('store', sql.VarChar(60), `STORE:${(i % 3) + 1}`);
    lr.input('ref', sql.VarChar(60), roNumber);
    lr.input('at', sql.DateTime2, createdAt);
    await lr.query(`
      INSERT INTO rms.Stock_Ledger (imei, movement_type, from_location, to_location, repair_order_id, reference, actor_user_id, posted_at)
      VALUES (@imei, 'CUSTOMER_IN', 'CUSTOMER', @store, @ro, @ref, 1, @at)`);
  }

  // Active loans on two open ROs
  for (const [roId, loanDeviceId] of [[1, 1], [5, 2]] as const) {
    const lq = pool.request();
    lq.input('ro', sql.BigInt, roId);
    lq.input('ld', sql.BigInt, loanDeviceId);
    await lq.query(`
      INSERT INTO rms.Loan_Record (repair_order_id, loan_device_id, issued_by, approved_by)
      VALUES (@ro, @ld, 1, 3);
      UPDATE rms.Loan_Pool_Device SET pool_status = 'ON_LOAN' WHERE loan_device_id = @ld;
      UPDATE rms.Repair_Order SET loan_active = 1 WHERE repair_order_id = @ro;`);
  }

  console.log('seed: complete — users store.agent/cx.agent/warehouse.mgr/ho.team/admin/auditor, password Emtel@2026');
}

run()
  .then(() => closePool())
  .catch((e) => {
    console.error('seed failed:', e.message);
    process.exitCode = 1;
    return closePool();
  });
