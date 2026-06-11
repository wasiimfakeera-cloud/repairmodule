/** Stock on Loan — flow F. Issue requires Warehouse Manager approval; closure blocked until return. */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { getPool, sql, withTransaction } from '../../db/pool.js';
import { withImeiLock } from '../../cache.js';
import { insertLedger, insertOutbox } from '../repair/repository.js';

export const loanRouter = Router();

const IssueSchema = z.object({
  // coerce: BIGINT ids serialize as strings through the mssql driver
  repairOrderId: z.coerce.number().int().positive(),
  tier: z.enum(['ENTRY', 'MID', 'FLAGSHIP']).default('ENTRY'),
  conditionOut: z.record(z.unknown()).optional(),
});

loanRouter.get('/loan-pool', async (_req, res) => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT loan_device_id, imei, brand, model, tier, pool_status FROM rms.Loan_Pool_Device ORDER BY tier, model`);
  res.json({ items: r.recordset });
});

loanRouter.get('/loans', async (req, res) => {
  const pool = await getPool();
  const onlyActive = req.query.active !== 'false';
  const r = await pool.request().query(`
    SELECT lr.loan_id, lr.repair_order_id, lr.issued_at, lr.returned_at, lr.damage_noted,
           p.imei AS loan_imei, p.brand, p.model, p.tier,
           ro.ro_number, ro.status AS ro_status, c.full_name AS customer_name,
           DATEDIFF(day, lr.issued_at, SYSUTCDATETIME()) AS days_out
    FROM rms.Loan_Record lr
    JOIN rms.Loan_Pool_Device p ON p.loan_device_id = lr.loan_device_id
    JOIN rms.Repair_Order ro ON ro.repair_order_id = lr.repair_order_id
    JOIN rms.Customer c ON c.customer_id = ro.customer_id
    ${onlyActive ? 'WHERE lr.returned_at IS NULL' : ''}
    ORDER BY lr.issued_at ASC`);
  res.json({ items: r.recordset });
});

/** Issue a loan device against an open RO (Warehouse Manager approves & allocates). */
loanRouter.post('/loans', requireRole('WAREHOUSE_MANAGER'), async (req, res) => {
  const input = IssueSchema.parse(req.body);
  const pool = await getPool();

  const roReq = pool.request();
  roReq.input('id', sql.BigInt, input.repairOrderId);
  const roRes = await roReq.query(`SELECT repair_order_id, ro_number, status, loan_active FROM rms.Repair_Order WHERE repair_order_id = @id`);
  const ro = roRes.recordset[0];
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');
  if (ro.status === 'REPAIR_CLOSED') throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Cannot issue a loan on a closed RO');
  if (ro.loan_active) throw new ApiError(409, 'RO_INVALID_TRANSITION', 'A loan device is already active on this RO');

  const devReq = pool.request();
  devReq.input('tier', sql.VarChar(10), input.tier);
  const devRes = await devReq.query(`
    SELECT TOP 1 loan_device_id, imei FROM rms.Loan_Pool_Device WHERE pool_status = 'AVAILABLE' AND tier = @tier ORDER BY loan_device_id`);
  const device = devRes.recordset[0];
  if (!device) throw new ApiError(409, 'NOT_FOUND', `No ${input.tier} loan device available in the pool`);

  const result = await withImeiLock(device.imei, () =>
    withTransaction(async (tx) => {
      const ins = tx.request();
      ins.input('ro', sql.BigInt, input.repairOrderId);
      ins.input('dev', sql.BigInt, device.loan_device_id);
      ins.input('by', sql.BigInt, req.user!.userId);
      ins.input('cond', sql.NVarChar(sql.MAX), input.conditionOut ? JSON.stringify(input.conditionOut) : null);
      const insRes = await ins.query(`
        INSERT INTO rms.Loan_Record (repair_order_id, loan_device_id, issued_by, approved_by, condition_out_json)
        OUTPUT INSERTED.loan_id VALUES (@ro, @dev, @by, @by, @cond);`);
      const upd = tx.request();
      upd.input('dev', sql.BigInt, device.loan_device_id);
      upd.input('ro', sql.BigInt, input.repairOrderId);
      await upd.query(`
        UPDATE rms.Loan_Pool_Device SET pool_status = 'ON_LOAN' WHERE loan_device_id = @dev;
        UPDATE rms.Repair_Order SET loan_active = 1 WHERE repair_order_id = @ro;`);
      await insertLedger(
        {
          imei: device.imei,
          movementType: 'LOAN_OUT',
          fromLocation: 'POOL:LOAN',
          toLocation: 'CUSTOMER',
          repairOrderId: input.repairOrderId,
          reference: ro.ro_number,
          actorUserId: req.user!.userId,
        },
        tx,
      );
      await insertOutbox('LoanIssued', { repairOrderId: input.repairOrderId, roNumber: ro.ro_number, loanImei: device.imei }, tx);
      return { loanId: insRes.recordset[0].loan_id, loanImei: device.imei };
    }),
  );
  res.status(201).json(result);
});

const ReturnSchema = z.object({
  damageNoted: z.boolean().default(false),
  conditionIn: z.record(z.unknown()).optional(),
});

loanRouter.post('/loans/:id/return', requireRole('STORE_AGENT', 'WAREHOUSE_MANAGER'), async (req, res) => {
  const input = ReturnSchema.parse(req.body);
  const loanId = Number(req.params.id);
  const pool = await getPool();
  const lq = pool.request();
  lq.input('id', sql.BigInt, loanId);
  const lr = await lq.query(`
    SELECT lr.loan_id, lr.repair_order_id, lr.returned_at, lr.loan_device_id, p.imei, ro.ro_number
    FROM rms.Loan_Record lr
    JOIN rms.Loan_Pool_Device p ON p.loan_device_id = lr.loan_device_id
    JOIN rms.Repair_Order ro ON ro.repair_order_id = lr.repair_order_id
    WHERE lr.loan_id = @id`);
  const loan = lr.recordset[0];
  if (!loan) throw new ApiError(404, 'NOT_FOUND', 'Loan not found');
  if (loan.returned_at) throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Loan already returned');

  await withImeiLock(loan.imei, () =>
    withTransaction(async (tx) => {
      const upd = tx.request();
      upd.input('id', sql.BigInt, loanId);
      upd.input('dmg', sql.Bit, input.damageNoted);
      upd.input('cond', sql.NVarChar(sql.MAX), input.conditionIn ? JSON.stringify(input.conditionIn) : null);
      upd.input('dev', sql.BigInt, loan.loan_device_id);
      upd.input('ro', sql.BigInt, loan.repair_order_id);
      await upd.query(`
        UPDATE rms.Loan_Record SET returned_at = SYSUTCDATETIME(), damage_noted = @dmg, condition_in_json = @cond WHERE loan_id = @id;
        UPDATE rms.Loan_Pool_Device SET pool_status = 'REFURB_CHECK' WHERE loan_device_id = @dev;
        UPDATE rms.Repair_Order SET loan_active = 0 WHERE repair_order_id = @ro;`);
      await insertLedger(
        {
          imei: loan.imei,
          movementType: 'LOAN_IN',
          fromLocation: 'CUSTOMER',
          toLocation: 'POOL:REFURB',
          repairOrderId: loan.repair_order_id,
          reference: loan.ro_number,
          actorUserId: req.user!.userId,
        },
        tx,
      );
      await insertOutbox('LoanReturned', { repairOrderId: loan.repair_order_id, roNumber: loan.ro_number, damage: input.damageNoted }, tx);
    }),
  );
  res.json({ returned: true, damageNoted: input.damageNoted });
});

/** Refurb check passed — device re-enters the loan pool. */
loanRouter.post('/loan-pool/:deviceId/refurb-complete', requireRole('WAREHOUSE_MANAGER'), async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  r.input('id', sql.BigInt, Number(req.params.deviceId));
  const upd = await r.query(`UPDATE rms.Loan_Pool_Device SET pool_status = 'AVAILABLE' WHERE loan_device_id = @id AND pool_status = 'REFURB_CHECK'`);
  if (upd.rowsAffected[0] !== 1) throw new ApiError(409, 'NOT_FOUND', 'Device is not awaiting refurb check');
  res.json({ available: true });
});
