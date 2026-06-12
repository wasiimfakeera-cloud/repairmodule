import { Router } from 'express';
import { CommentSchema, CreateRepairOrderSchema, TransitionRequestSchema } from '@rms/shared';
import { requireRole } from '../../middleware/auth.js';
import { getPool, sql } from '../../db/pool.js';
import * as service from './service.js';
import * as repo from './repository.js';
import { getPosAdapter, getClmAdapter } from '../../adapters/index.js';
import { ApiError } from '../../middleware/error.js';

export const repairRouter = Router();

/** Device + subscriber lookup for the capture screen (POS + CLM adapters). */
repairRouter.get('/lookup/device/:imei', async (req, res) => {
  const imei = String(req.params.imei);
  const pos = await getPosAdapter().lookupDeviceByIMEI(imei);
  let clm = null;
  if (req.query.msisdn) {
    clm = await getClmAdapter().getSubscriberByMSISDN(String(req.query.msisdn));
  }
  res.json({ pos, clm });
});

/**
 * Lookup a device by POS Sales Transaction Number.
 * The Main POS query/API is not yet available (Enhancement 2); until then this
 * resolves against a curated mock POS dataset so the flow can be verified. When
 * the real POS API lands, only the adapter's lookupDeviceBySalesTxn changes.
 */
repairRouter.get('/lookup/sales-txn/:txn', async (req, res) => {
  const txn = String(req.params.txn);
  const device = await getPosAdapter().lookupDeviceBySalesTxn(txn);
  res.json({
    salesTxnNo: txn,
    found: Boolean(device),
    device,
    message: device
      ? null
      : 'No device found for this sales transaction number. Try IMEI search or enter the device details manually.',
  });
});

/** External service-centre partners (for the HO referral decision). */
repairRouter.get('/service-centers', async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT repair_center_id, code, name FROM rms.Repair_Center WHERE active = 1 ORDER BY name',
  );
  res.json({ items: r.recordset });
});

repairRouter.post('/repair-orders', requireRole('STORE_AGENT', 'CX_AGENT'), async (req, res) => {
  const input = CreateRepairOrderSchema.parse(req.body);
  const result = await service.createRepairOrder(input, req.user!);
  res.status(201).json(result);
});

repairRouter.get('/repair-orders', async (req, res) => {
  const rows = await repo.listQueue({
    status: req.query.status ? String(req.query.status) : undefined,
    slaState: req.query.sla ? String(req.query.sla) : undefined,
    storeId: req.query.storeId ? Number(req.query.storeId) : undefined,
    centerId: req.query.centerId ? Number(req.query.centerId) : undefined,
    workflowType: req.query.workflowType ? String(req.query.workflowType) : undefined,
    open: req.query.open === 'true',
    limit: req.query.limit ? Number(req.query.limit) : undefined,
  });
  res.json({ items: rows });
});

repairRouter.get('/repair-orders/:id', async (req, res) => {
  const detail = await service.getDetail(Number(req.params.id), req.user!);
  res.json(detail);
});

repairRouter.post('/repair-orders/:id/transitions', async (req, res) => {
  // role + guard enforcement happens inside the machine evaluation
  const body = TransitionRequestSchema.parse(req.body);
  const result = await service.applyTransition(Number(req.params.id), body, req.user!);
  res.json(result);
});

repairRouter.post('/repair-orders/:id/comments', requireRole('STORE_AGENT', 'CX_AGENT', 'REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const { body, customerVisible } = CommentSchema.parse(req.body);
  const roId = Number(req.params.id);
  const ro = await repo.getRoById(roId);
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');
  const pool = await getPool();
  const ins = pool.request();
  ins.input('ro', sql.BigInt, roId);
  ins.input('author', sql.BigInt, req.user!.userId);
  ins.input('body', sql.NVarChar(2000), body);
  ins.input('vis', sql.Bit, customerVisible);
  const result = await ins.query(`
    INSERT INTO rms.Repair_Comments (repair_order_id, author_user_id, body, customer_visible)
    OUTPUT INSERTED.comment_id VALUES (@ro, @author, @body, @vis)`);
  if (customerVisible) {
    const ob = pool.request();
    ob.input('type', sql.VarChar(60), 'CustomerVisibleComment');
    ob.input('payload', sql.NVarChar(sql.MAX), JSON.stringify({ repairOrderId: roId, roNumber: ro.ro_number, noteCode: 'NOTE_03', comment: body }));
    await ob.query('INSERT INTO rms.Event_Outbox (event_type, payload_json) VALUES (@type, @payload)');
  }
  res.status(201).json({ commentId: result.recordset[0].comment_id });
});
