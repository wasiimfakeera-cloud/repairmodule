/** Thin repository — hand-written parameterized SQL only (CLAUDE.md conventions). */
import type { Transaction } from 'mssql';
import { getPool, sql } from '../../db/pool.js';

type Queryable = { request(): import('mssql').Request };

async function q(tx?: Transaction): Promise<Queryable> {
  return tx ?? (await getPool());
}

export async function nextNumber(seq: 'RO' | 'QT' | 'CN' | 'RQ' | 'MF', tx?: Transaction): Promise<string> {
  const res = await (await q(tx)).request().query(`SELECT NEXT VALUE FOR rms.Seq_${seq} AS n`);
  const n: number = res.recordset[0].n;
  return `${seq}-${new Date().getUTCFullYear()}-${String(n).padStart(6, '0')}`;
}

export async function upsertCustomer(
  c: {
    customerType: string;
    clmRef?: string | null;
    fullName: string;
    msisdn?: string | null;
    email?: string | null;
    corporateName?: string | null;
    accountManagerEmail?: string | null;
  },
  tx?: Transaction,
): Promise<number> {
  const req = (await q(tx)).request();
  req.input('clmRef', sql.VarChar(40), c.clmRef ?? null);
  req.input('msisdn', sql.VarChar(15), c.msisdn ?? null);
  const existing = await req.query(`
    SELECT TOP 1 customer_id FROM rms.Customer
    WHERE (clm_ref = @clmRef AND @clmRef IS NOT NULL) OR (msisdn = @msisdn AND @msisdn IS NOT NULL)
    ORDER BY customer_id DESC`);
  if (existing.recordset[0]) return existing.recordset[0].customer_id;

  const ins = (await q(tx)).request();
  ins.input('type', sql.VarChar(12), c.customerType);
  ins.input('clmRef', sql.VarChar(40), c.clmRef ?? null);
  ins.input('name', sql.NVarChar(160), c.fullName);
  ins.input('msisdn', sql.VarChar(15), c.msisdn ?? null);
  ins.input('email', sql.NVarChar(160), c.email ?? null);
  ins.input('corp', sql.NVarChar(160), c.corporateName ?? null);
  ins.input('am', sql.NVarChar(160), c.accountManagerEmail ?? null);
  const res = await ins.query(`
    INSERT INTO rms.Customer (customer_type, clm_ref, full_name, msisdn, email, corporate_name, account_manager_email)
    OUTPUT INSERTED.customer_id
    VALUES (@type, @clmRef, @name, @msisdn, @email, @corp, @am)`);
  return res.recordset[0].customer_id;
}

export async function upsertDevice(
  d: {
    imei: string;
    brand: string;
    model: string;
    posInvoiceNo?: string | null;
    saleDate?: string | null;
    warrantyEnd?: string | null;
  },
  tx?: Transaction,
): Promise<number> {
  const req = (await q(tx)).request();
  req.input('imei', sql.VarChar(15), d.imei);
  const existing = await req.query('SELECT device_id FROM rms.Device_Master WHERE imei = @imei');
  if (existing.recordset[0]) return existing.recordset[0].device_id;

  const ins = (await q(tx)).request();
  ins.input('imei', sql.VarChar(15), d.imei);
  ins.input('brand', sql.NVarChar(60), d.brand);
  ins.input('model', sql.NVarChar(120), d.model);
  ins.input('inv', sql.VarChar(40), d.posInvoiceNo ?? null);
  ins.input('sale', sql.Date, d.saleDate ?? null);
  ins.input('wend', sql.Date, d.warrantyEnd ?? null);
  const res = await ins.query(`
    INSERT INTO rms.Device_Master (imei, brand, model, pos_invoice_no, sale_date, warranty_end)
    OUTPUT INSERTED.device_id
    VALUES (@imei, @brand, @model, @inv, @sale, @wend)`);
  return res.recordset[0].device_id;
}

export async function insertHistory(
  h: {
    repairOrderId: number;
    fromStatus: string | null;
    toStatus: string;
    eventName: string;
    actorUserId: number;
    actorRole: string;
    reason?: string | null;
    metadata?: unknown;
  },
  tx: Transaction,
): Promise<void> {
  const req = tx.request();
  req.input('ro', sql.BigInt, h.repairOrderId);
  req.input('from', sql.VarChar(30), h.fromStatus);
  req.input('to', sql.VarChar(30), h.toStatus);
  req.input('event', sql.VarChar(60), h.eventName);
  req.input('actor', sql.BigInt, h.actorUserId);
  req.input('role', sql.VarChar(30), h.actorRole);
  req.input('reason', sql.NVarChar(600), h.reason ?? null);
  req.input('meta', sql.NVarChar(sql.MAX), h.metadata ? JSON.stringify(h.metadata) : null);
  await req.query(`
    INSERT INTO rms.Repair_Status_History
      (repair_order_id, from_status, to_status, event_name, actor_user_id, actor_role, reason, metadata_json)
    VALUES (@ro, @from, @to, @event, @actor, @role, @reason, @meta)`);
}

export async function insertOutbox(eventType: string, payload: unknown, tx: Transaction): Promise<void> {
  const req = tx.request();
  req.input('type', sql.VarChar(60), eventType);
  req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(payload));
  await req.query('INSERT INTO rms.Event_Outbox (event_type, payload_json) VALUES (@type, @payload)');
}

export async function insertLedger(
  l: {
    imei: string;
    movementType: string;
    fromLocation: string;
    toLocation: string;
    repairOrderId?: number | null;
    reference?: string | null;
    actorUserId: number;
  },
  tx: Transaction,
): Promise<void> {
  const req = tx.request();
  req.input('imei', sql.VarChar(15), l.imei);
  req.input('mt', sql.VarChar(30), l.movementType);
  req.input('from', sql.VarChar(60), l.fromLocation);
  req.input('to', sql.VarChar(60), l.toLocation);
  req.input('ro', sql.BigInt, l.repairOrderId ?? null);
  req.input('ref', sql.VarChar(60), l.reference ?? null);
  req.input('actor', sql.BigInt, l.actorUserId);
  await req.query(`
    INSERT INTO rms.Stock_Ledger (imei, movement_type, from_location, to_location, repair_order_id, reference, actor_user_id)
    VALUES (@imei, @mt, @from, @to, @ro, @ref, @actor)`);
}

export interface RoRow {
  repair_order_id: number;
  ro_number: string;
  workflow_type: 'WARRANTY' | 'OOW' | 'OBF';
  status: string;
  customer_id: number;
  device_id: number;
  current_imei: string;
  store_id: number;
  repair_center_id: number | null;
  fault_category: string;
  fault_description: string;
  condition_json: string | null;
  warranty_override: boolean;
  override_reason: string | null;
  payment_status: 'UNPAID' | 'PAID' | 'WAIVED' | null;
  loan_active: boolean;
  disposition: string | null;
  repair_contact_name: string | null;
  repair_contact_msisdn: string | null;
  repair_contact_email: string | null;
  device_type: 'HANDSET' | 'FIXED_WIRELESS';
  sales_txn_no: string | null;
  sla_due_at: Date | null;
  sla_state: 'GREEN' | 'AMBER' | 'RED';
  created_at: Date;
  closed_at: Date | null;
  customer_name: string;
  customer_type: string;
  msisdn: string | null;
  email: string | null;
  account_manager_email: string | null;
  brand: string;
  model: string;
  store_name: string;
  center_name: string | null;
}

const RO_SELECT = `
  SELECT ro.*, c.full_name AS customer_name, c.customer_type, c.msisdn, c.email, c.account_manager_email,
         d.brand, d.model, s.name AS store_name, rc.name AS center_name
  FROM rms.Repair_Order ro
  JOIN rms.Customer c ON c.customer_id = ro.customer_id
  JOIN rms.Device_Master d ON d.device_id = ro.device_id
  JOIN rms.Store s ON s.store_id = ro.store_id
  LEFT JOIN rms.Repair_Center rc ON rc.repair_center_id = ro.repair_center_id`;

export async function getRoById(id: number, tx?: Transaction): Promise<RoRow | null> {
  const req = (await q(tx)).request();
  req.input('id', sql.BigInt, id);
  const res = await req.query(`${RO_SELECT} WHERE ro.repair_order_id = @id`);
  return (res.recordset[0] as RoRow) ?? null;
}

export async function listQueue(filters: {
  status?: string;
  slaState?: string;
  storeId?: number;
  centerId?: number;
  workflowType?: string;
  open?: boolean;
  limit?: number;
}): Promise<RoRow[]> {
  const pool = await getPool();
  const req = pool.request();
  const where: string[] = [];
  if (filters.status) {
    req.input('status', sql.VarChar(30), filters.status);
    where.push('ro.status = @status');
  }
  if (filters.open) where.push(`ro.status <> 'REPAIR_CLOSED'`);
  if (filters.slaState) {
    req.input('sla', sql.VarChar(6), filters.slaState);
    where.push('ro.sla_state = @sla');
  }
  if (filters.storeId) {
    req.input('store', sql.BigInt, filters.storeId);
    where.push('ro.store_id = @store');
  }
  if (filters.centerId) {
    req.input('center', sql.BigInt, filters.centerId);
    where.push('ro.repair_center_id = @center');
  }
  if (filters.workflowType) {
    req.input('wf', sql.VarChar(12), filters.workflowType);
    where.push('ro.workflow_type = @wf');
  }
  req.input('limit', sql.Int, Math.min(filters.limit ?? 100, 500));
  const res = await req.query(`
    ${RO_SELECT}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE ro.sla_state WHEN 'RED' THEN 0 WHEN 'AMBER' THEN 1 ELSE 2 END, ro.created_at ASC
    OFFSET 0 ROWS FETCH NEXT @limit ROWS ONLY`);
  return res.recordset as RoRow[];
}

export async function getHistory(roId: number): Promise<unknown[]> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, roId);
  const res = await req.query(`
    SELECT h.history_id, h.from_status, h.to_status, h.event_name, h.actor_role, h.reason, h.occurred_at,
           u.full_name AS actor_name
    FROM rms.Repair_Status_History h
    JOIN rms.App_User u ON u.app_user_id = h.actor_user_id
    WHERE h.repair_order_id = @id ORDER BY h.occurred_at ASC, h.history_id ASC`);
  return res.recordset;
}

export async function getComments(roId: number): Promise<unknown[]> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, roId);
  const res = await req.query(`
    SELECT cm.comment_id, cm.body, cm.customer_visible, cm.created_at, u.full_name AS author_name
    FROM rms.Repair_Comments cm
    JOIN rms.App_User u ON u.app_user_id = cm.author_user_id
    WHERE cm.repair_order_id = @id ORDER BY cm.created_at ASC`);
  return res.recordset;
}

export async function getNotifications(roId: number): Promise<unknown[]> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, roId);
  const res = await req.query(`
    SELECT notification_id, note_code, channel, recipient, cc_recipient, status, attempted_at
    FROM rms.Notification_Log WHERE repair_order_id = @id ORDER BY attempted_at ASC`);
  return res.recordset;
}

export async function getFlows(roId: number): Promise<{
  quotes: unknown[];
  exchanges: unknown[];
  creditNotes: unknown[];
  loans: unknown[];
}> {
  const pool = await getPool();
  const mk = () => {
    const r = pool.request();
    r.input('id', sql.BigInt, roId);
    return r;
  };
  const [quotes, lines, exchanges, creditNotes, loans] = await Promise.all([
    mk().query('SELECT * FROM rms.Quote WHERE repair_order_id = @id ORDER BY quote_id DESC'),
    mk().query(`SELECT l.* FROM rms.Quote_Line l JOIN rms.Quote q ON q.quote_id = l.quote_id WHERE q.repair_order_id = @id`),
    mk().query('SELECT * FROM rms.Exchange_Record WHERE repair_order_id = @id ORDER BY exchange_id DESC'),
    mk().query('SELECT * FROM rms.Credit_Note WHERE repair_order_id = @id ORDER BY credit_note_id DESC'),
    mk().query(`
      SELECT lr.loan_id, lr.issued_at, lr.returned_at, lr.damage_noted, p.imei AS loan_imei, p.brand, p.model, p.tier
      FROM rms.Loan_Record lr JOIN rms.Loan_Pool_Device p ON p.loan_device_id = lr.loan_device_id
      WHERE lr.repair_order_id = @id ORDER BY lr.loan_id DESC`),
  ]);
  const quotesWithLines = quotes.recordset.map((q: { quote_id: number }) => ({
    ...q,
    lines: lines.recordset.filter((l: { quote_id: number }) => l.quote_id === q.quote_id),
  }));
  return {
    quotes: quotesWithLines,
    exchanges: exchanges.recordset,
    creditNotes: creditNotes.recordset,
    loans: loans.recordset,
  };
}

export async function getLedger(roId: number): Promise<unknown[]> {
  const pool = await getPool();
  const req = pool.request();
  req.input('id', sql.BigInt, roId);
  const res = await req.query(`
    SELECT ledger_id, imei, movement_type, from_location, to_location, reference, posted_at
    FROM rms.Stock_Ledger WHERE repair_order_id = @id ORDER BY posted_at ASC`);
  return res.recordset;
}
