/** Warehouse console — dispatch manifests, OBF stock requisitions, pools from vw_Imei_Location. */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { getPool, sql, withTransaction } from '../../db/pool.js';
import { insertLedger, nextNumber } from '../repair/repository.js';

export const warehouseRouter = Router();

// ── Stock requisitions (OBF parallel transfer) ──────────────
const ReqSchema = z.object({
  // coerce: BIGINT ids serialize as strings through the mssql driver
  repairOrderId: z.coerce.number().int().positive(),
  fromLocation: z.string().max(60).default('WAREHOUSE:MAIN'),
  toLocation: z.string().max(60),
  model: z.string().max(120),
});

warehouseRouter.get('/requisitions', async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT rq.*, ro.ro_number FROM rms.Stock_Requisition rq
    JOIN rms.Repair_Order ro ON ro.repair_order_id = rq.repair_order_id
    ORDER BY rq.requisition_id DESC`);
  res.json({ items: r.recordset });
});

warehouseRouter.post('/requisitions', requireRole('STORE_AGENT', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const input = ReqSchema.parse(req.body);
  const result = await withTransaction(async (tx) => {
    const reqNumber = await nextNumber('RQ', tx);
    const r = tx.request();
    r.input('rn', sql.VarChar(20), reqNumber);
    r.input('ro', sql.BigInt, input.repairOrderId);
    r.input('from', sql.VarChar(60), input.fromLocation);
    r.input('to', sql.VarChar(60), input.toLocation);
    r.input('model', sql.NVarChar(120), input.model);
    const ins = await r.query(`
      INSERT INTO rms.Stock_Requisition (req_number, repair_order_id, from_location, to_location, model, status)
      OUTPUT INSERTED.requisition_id VALUES (@rn, @ro, @from, @to, @model, 'RAISED')`);
    return { requisitionId: ins.recordset[0].requisition_id, reqNumber };
  });
  res.status(201).json(result);
});

const REQ_FLOW: Record<string, string> = { RAISED: 'APPROVED', APPROVED: 'IN_TRANSIT', IN_TRANSIT: 'RECEIVED' };

warehouseRouter.post('/requisitions/:id/advance', requireRole('WAREHOUSE_MANAGER'), async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  r.input('id', sql.BigInt, Number(req.params.id));
  const cur = await r.query('SELECT requisition_id, req_number, status, from_location, to_location FROM rms.Stock_Requisition WHERE requisition_id = @id');
  const row = cur.recordset[0];
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Requisition not found');
  const next = REQ_FLOW[row.status as string];
  if (!next) throw new ApiError(409, 'RO_INVALID_TRANSITION', `Requisition is ${row.status} — no further step`);
  const upd = pool.request();
  upd.input('id', sql.BigInt, row.requisition_id);
  upd.input('next', sql.VarChar(12), next);
  await upd.query('UPDATE rms.Stock_Requisition SET status = @next WHERE requisition_id = @id');
  res.json({ status: next });
});

// ── Dispatch manifests (scan-driven) ────────────────────────
const ManifestSchema = z.object({
  direction: z.enum(['TO_CENTER', 'FROM_CENTER', 'TO_SUPPLIER']),
  fromLocation: z.string().max(60),
  toLocation: z.string().max(60),
});

warehouseRouter.get('/manifests', async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT m.*, (SELECT COUNT(*) FROM rms.Manifest_Line l WHERE l.manifest_id = m.manifest_id) AS line_count
    FROM rms.Dispatch_Manifest m ORDER BY m.manifest_id DESC`);
  res.json({ items: r.recordset });
});

warehouseRouter.post('/manifests', requireRole('WAREHOUSE_MANAGER', 'STORE_AGENT'), async (req, res) => {
  const input = ManifestSchema.parse(req.body);
  const result = await withTransaction(async (tx) => {
    const number = await nextNumber('MF', tx);
    const r = tx.request();
    r.input('mn', sql.VarChar(20), number);
    r.input('dir', sql.VarChar(16), input.direction);
    r.input('from', sql.VarChar(60), input.fromLocation);
    r.input('to', sql.VarChar(60), input.toLocation);
    r.input('by', sql.BigInt, req.user!.userId);
    const ins = await r.query(`
      INSERT INTO rms.Dispatch_Manifest (manifest_number, direction, from_location, to_location, status, created_by)
      OUTPUT INSERTED.manifest_id VALUES (@mn, @dir, @from, @to, 'OPEN', @by)`);
    return { manifestId: ins.recordset[0].manifest_id, manifestNumber: number };
  });
  res.status(201).json(result);
});

/** Scan an IMEI onto an open manifest — must belong to an open RO. */
warehouseRouter.post('/manifests/:id/lines', requireRole('WAREHOUSE_MANAGER', 'STORE_AGENT'), async (req, res) => {
  const imei = String((req.body as { imei?: string }).imei ?? '');
  const manifestId = Number(req.params.id);
  const pool = await getPool();
  const mq = pool.request();
  mq.input('id', sql.BigInt, manifestId);
  const m = (await mq.query('SELECT manifest_id, status FROM rms.Dispatch_Manifest WHERE manifest_id = @id')).recordset[0];
  if (!m) throw new ApiError(404, 'NOT_FOUND', 'Manifest not found');
  if (m.status !== 'OPEN') throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Manifest is no longer open');
  const rq = pool.request();
  rq.input('imei', sql.VarChar(15), imei);
  const ro = (await rq.query(`SELECT TOP 1 repair_order_id, ro_number FROM rms.Repair_Order WHERE current_imei = @imei AND status <> 'REPAIR_CLOSED'`)).recordset[0];
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'No open repair order for this IMEI');
  const ins = pool.request();
  ins.input('m', sql.BigInt, manifestId);
  ins.input('ro', sql.BigInt, ro.repair_order_id);
  ins.input('imei', sql.VarChar(15), imei);
  await ins.query('INSERT INTO rms.Manifest_Line (manifest_id, repair_order_id, imei) VALUES (@m, @ro, @imei)');
  res.status(201).json({ roNumber: ro.ro_number });
});

/** Dispatch (OPEN→DISPATCHED) or receive (DISPATCHED→RECEIVED) — posts ledger per line. */
warehouseRouter.post('/manifests/:id/advance', requireRole('WAREHOUSE_MANAGER', 'STORE_AGENT', 'REPAIR_CENTER_STAFF'), async (req, res) => {
  const manifestId = Number(req.params.id);
  const pool = await getPool();
  const mq = pool.request();
  mq.input('id', sql.BigInt, manifestId);
  const m = (await mq.query('SELECT * FROM rms.Dispatch_Manifest WHERE manifest_id = @id')).recordset[0];
  if (!m) throw new ApiError(404, 'NOT_FOUND', 'Manifest not found');
  const next = m.status === 'OPEN' ? 'DISPATCHED' : m.status === 'DISPATCHED' ? 'RECEIVED' : null;
  if (!next) throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Manifest already received');

  await withTransaction(async (tx) => {
    const upd = tx.request();
    upd.input('id', sql.BigInt, manifestId);
    upd.input('next', sql.VarChar(12), next);
    await upd.query('UPDATE rms.Dispatch_Manifest SET status = @next WHERE manifest_id = @id');
    if (next === 'DISPATCHED') {
      const lines = await (async () => {
        const lr = tx.request();
        lr.input('id', sql.BigInt, manifestId);
        return (await lr.query('SELECT repair_order_id, imei FROM rms.Manifest_Line WHERE manifest_id = @id')).recordset;
      })();
      const movement =
        m.direction === 'TO_CENTER' ? 'DISPATCH_TO_CENTER' : m.direction === 'FROM_CENTER' ? 'RETURN_FROM_CENTER' : 'SUPPLIER_RETURN_OUT';
      for (const line of lines) {
        await insertLedger(
          {
            imei: line.imei,
            movementType: movement,
            fromLocation: m.from_location,
            toLocation: m.to_location,
            repairOrderId: line.repair_order_id,
            reference: m.manifest_number,
            actorUserId: req.user!.userId,
          },
          tx,
        );
      }
    }
  });
  res.json({ status: next });
});

// ── Pools: live IMEI locations from the ledger view ─────────
warehouseRouter.get('/pools', async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT current_location, COUNT(*) AS n FROM rms.vw_Imei_Location GROUP BY current_location ORDER BY current_location`);
  const detail = await pool.request().query(`
    SELECT TOP 200 imei, current_location, movement_type, as_of FROM rms.vw_Imei_Location
    WHERE current_location LIKE 'POOL:%' ORDER BY as_of DESC`);
  res.json({ counts: r.recordset, poolDevices: detail.recordset });
});
