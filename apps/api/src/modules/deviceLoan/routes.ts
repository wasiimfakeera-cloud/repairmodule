/**
 * On Loan module — POS-backed loaner devices (Customer Ops, CUSOPSL).
 * Eligibility is read live from Oracle POS; allocation state is owned here so a
 * device cannot be loaned twice until released (unique active index in the DB).
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { getPool, sql, withTransaction } from '../../db/pool.js';
import { withImeiLock } from '../../cache.js';
import { lookupLoanEligible, PosUnavailableError, type LoanEligibleRow } from '../../adapters/posOracle.js';

export const deviceLoanRouter = Router();

const LOAN_ROLES = ['STORE_AGENT', 'CX_AGENT', 'WAREHOUSE_MANAGER', 'ADMIN'] as const;

interface ActiveLoan {
  device_loan_id: number; borrower_name: string; borrower_msisdn: string | null; borrower_email: string | null;
  issued_at: Date; expected_return_at: Date | null;
}
async function activeLoanMap(): Promise<Map<string, ActiveLoan>> {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT device_loan_id, imei, borrower_name, borrower_msisdn, borrower_email, issued_at, expected_return_at
    FROM rms.Device_Loan WHERE status = 'ON_LOAN'`);
  const m = new Map<string, ActiveLoan>();
  for (const row of r.recordset) m.set(row.imei, row);
  return m;
}

/** GET /device-loans/pool — eligible devices annotated with current loan status. */
deviceLoanRouter.get('/device-loans/pool', async (req, res) => {
  let eligible: LoanEligibleRow[];
  try {
    eligible = await lookupLoanEligible('CUSOPSL', req.query.refresh === 'true');
  } catch (err) {
    if (err instanceof PosUnavailableError) throw new ApiError(503, 'INTERNAL', 'POS loan pool is temporarily unavailable');
    throw err;
  }
  const active = await activeLoanMap();
  const q = String(req.query.q ?? '').trim().toLowerCase();

  const items = eligible
    .map((d) => {
      const loan = active.get(d.IMEI);
      return {
        imei: d.IMEI,
        productName: d.PRODUCTNAME,
        productCode: d.PRODUCTCODE,
        itemCategory: d.ITEMCATEGORY,
        subStatus: d.SUBSTATUS,
        locationName: d.LOCATIONNAME,
        costPrice: d.COST_PRICE,
        onLoan: Boolean(loan),
        loan: loan ? {
          deviceLoanId: loan.device_loan_id, borrowerName: loan.borrower_name,
          borrowerMsisdn: loan.borrower_msisdn, borrowerEmail: loan.borrower_email,
          issuedAt: loan.issued_at, expectedReturnAt: loan.expected_return_at,
        } : null,
      };
    })
    .filter((d) => !q || d.imei.toLowerCase().includes(q) || d.productName.toLowerCase().includes(q));

  res.json({ items, total: eligible.length, available: items.filter((d) => !d.onLoan).length, fetchedAt: new Date().toISOString() });
});

/** GET /device-loans/summary — dashboard counts + simple breakdowns. */
deviceLoanRouter.get('/device-loans/summary', async (_req, res) => {
  let eligible: LoanEligibleRow[] = [];
  let posOk = true;
  try {
    eligible = await lookupLoanEligible('CUSOPSL');
  } catch {
    posOk = false;
  }
  const pool = await getPool();
  const counts = (await pool.request().query(`
    SELECT
      SUM(CASE WHEN status = 'ON_LOAN' THEN 1 ELSE 0 END) AS on_loan,
      SUM(CASE WHEN status = 'RETURNED' THEN 1 ELSE 0 END) AS returned,
      SUM(CASE WHEN status = 'ON_LOAN' AND expected_return_at IS NOT NULL AND expected_return_at < SYSUTCDATETIME() THEN 1 ELSE 0 END) AS overdue
    FROM rms.Device_Loan`)).recordset[0];
  const onLoan = Number(counts.on_loan ?? 0);

  // category breakdown of the eligible pool
  const byCategory: Record<string, number> = {};
  for (const d of eligible) byCategory[d.ITEMCATEGORY] = (byCategory[d.ITEMCATEGORY] ?? 0) + 1;

  res.json({
    posOk,
    eligibleTotal: eligible.length,
    onLoan,
    available: Math.max(0, eligible.length - onLoan),
    returnedTotal: Number(counts.returned ?? 0),
    overdue: Number(counts.overdue ?? 0),
    byCategory: Object.entries(byCategory).map(([category, n]) => ({ category, n })).sort((a, b) => b.n - a.n),
  });
});

/** GET /device-loans?status=ON_LOAN|RETURNED&q= — allocation list / history. */
deviceLoanRouter.get('/device-loans', async (req, res) => {
  const pool = await getPool();
  const r = pool.request();
  const where: string[] = [];
  if (req.query.status) { r.input('status', sql.VarChar(12), String(req.query.status)); where.push('dl.status = @status'); }
  if (req.query.q) { r.input('q', sql.NVarChar(200), `%${String(req.query.q)}%`); where.push('(dl.imei LIKE @q OR dl.borrower_name LIKE @q OR dl.product_name LIKE @q)'); }
  const rows = await r.query(`
    SELECT TOP 500 dl.device_loan_id, dl.imei, dl.product_name, dl.item_category, dl.location_name,
           dl.borrower_name, dl.borrower_msisdn, dl.borrower_email, dl.repair_order_id, dl.reason,
           dl.expected_return_at, dl.issued_at, dl.returned_at, dl.damage_noted, dl.status,
           ui.full_name AS issued_by_name, ur.full_name AS returned_by_name,
           CASE WHEN dl.status = 'ON_LOAN' AND dl.expected_return_at IS NOT NULL AND dl.expected_return_at < SYSUTCDATETIME() THEN 1 ELSE 0 END AS overdue,
           DATEDIFF(day, dl.issued_at, ISNULL(dl.returned_at, SYSUTCDATETIME())) AS days_out
    FROM rms.Device_Loan dl
    JOIN rms.App_User ui ON ui.app_user_id = dl.issued_by
    LEFT JOIN rms.App_User ur ON ur.app_user_id = dl.returned_by
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY dl.issued_at DESC`);
  res.json({ items: rows.recordset });
});

/** GET /device-loans/device/:imei/history — full loan timeline for one device. */
deviceLoanRouter.get('/device-loans/device/:imei/history', async (req, res) => {
  const imei = String(req.params.imei).trim();
  const pool = await getPool();
  const r = pool.request();
  r.input('imei', sql.VarChar(20), imei);
  const rows = await r.query(`
    SELECT dl.device_loan_id, dl.imei, dl.product_name, dl.item_category,
           dl.borrower_name, dl.borrower_msisdn, dl.borrower_email, dl.reason, dl.repair_order_id,
           dl.expected_return_at, dl.issued_at, dl.returned_at, dl.damage_noted, dl.status,
           ui.full_name AS issued_by_name, ur.full_name AS returned_by_name,
           DATEDIFF(day, dl.issued_at, ISNULL(dl.returned_at, SYSUTCDATETIME())) AS days_out
    FROM rms.Device_Loan dl
    JOIN rms.App_User ui ON ui.app_user_id = dl.issued_by
    LEFT JOIN rms.App_User ur ON ur.app_user_id = dl.returned_by
    WHERE dl.imei = @imei
    ORDER BY dl.issued_at DESC`);
  res.json({
    imei,
    productName: rows.recordset[0]?.product_name ?? null,
    totalLoans: rows.recordset.length,
    timesReturned: rows.recordset.filter((x: { status: string }) => x.status === 'RETURNED').length,
    currentlyOnLoan: rows.recordset.some((x: { status: string }) => x.status === 'ON_LOAN'),
    items: rows.recordset,
  });
});

const GrantSchema = z.object({
  imei: z.string().min(4).max(20),
  borrowerName: z.string().min(2).max(160),
  borrowerMsisdn: z.string().regex(/^\d{7,15}$/).optional(),
  borrowerEmail: z.string().email().max(160).optional(),
  repairOrderId: z.coerce.number().int().positive().optional(),
  reason: z.string().max(400).optional(),
  conditionOut: z.string().max(2000).optional(),
  expectedReturnAt: z.string().optional(),
});

/** POST /device-loans — grant a loan (device must be eligible & not already on loan). */
deviceLoanRouter.post('/device-loans', requireRole(...LOAN_ROLES), async (req, res) => {
  const input = GrantSchema.parse(req.body);

  let eligible: LoanEligibleRow[];
  try {
    eligible = await lookupLoanEligible('CUSOPSL');
  } catch {
    throw new ApiError(503, 'INTERNAL', 'POS loan pool is temporarily unavailable — try again shortly.');
  }
  const device = eligible.find((d) => d.IMEI === input.imei);
  if (!device) throw new ApiError(400, 'VALIDATION_FAILED', 'This device is not in the Customer Ops loan pool.');

  const result = await withImeiLock(input.imei, () =>
    withTransaction(async (tx) => {
      // guard: not already on loan (the unique active index is the hard backstop)
      const dup = tx.request();
      dup.input('imei', sql.VarChar(20), input.imei);
      const existing = await dup.query(`SELECT TOP 1 device_loan_id FROM rms.Device_Loan WHERE imei = @imei AND status = 'ON_LOAN'`);
      if (existing.recordset[0]) throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Device is already on loan — release it first.');

      const r = tx.request();
      r.input('imei', sql.VarChar(20), input.imei);
      r.input('pname', sql.NVarChar(200), device.PRODUCTNAME);
      r.input('pcode', sql.VarChar(40), device.PRODUCTCODE);
      r.input('cat', sql.NVarChar(120), device.ITEMCATEGORY);
      r.input('lcode', sql.VarChar(40), device.LOCATIONCODE);
      r.input('lname', sql.NVarChar(120), device.LOCATIONNAME);
      r.input('cost', sql.BigInt, device.COST_PRICE ?? null);
      r.input('bname', sql.NVarChar(160), input.borrowerName);
      r.input('bmsisdn', sql.VarChar(15), input.borrowerMsisdn ?? null);
      r.input('bemail', sql.NVarChar(160), input.borrowerEmail ?? null);
      r.input('ro', sql.BigInt, input.repairOrderId ?? null);
      r.input('reason', sql.NVarChar(400), input.reason ?? null);
      r.input('cond', sql.NVarChar(sql.MAX), input.conditionOut ?? null);
      r.input('exp', sql.DateTime2, input.expectedReturnAt ? new Date(input.expectedReturnAt) : null);
      r.input('by', sql.BigInt, req.user!.userId);
      const ins = await r.query(`
        INSERT INTO rms.Device_Loan
          (imei, product_name, product_code, item_category, location_code, location_name, cost_price_n,
           borrower_name, borrower_msisdn, borrower_email, repair_order_id, reason, condition_out, expected_return_at, issued_by)
        OUTPUT INSERTED.device_loan_id
        VALUES (@imei, @pname, @pcode, @cat, @lcode, @lname, @cost,
                @bname, @bmsisdn, @bemail, @ro, @reason, @cond, @exp, @by)`);
      return { deviceLoanId: ins.recordset[0].device_loan_id, imei: input.imei, product: device.PRODUCTNAME };
    }),
  );
  res.status(201).json(result);
});

const ReturnSchema = z.object({
  damageNoted: z.boolean().default(false),
  conditionIn: z.string().max(2000).optional(),
});

/** POST /device-loans/:id/return — release a device back to the pool. */
deviceLoanRouter.post('/device-loans/:id/return', requireRole(...LOAN_ROLES), async (req, res) => {
  const input = ReturnSchema.parse(req.body);
  const pool = await getPool();
  const r = pool.request();
  r.input('id', sql.BigInt, Number(req.params.id));
  r.input('dmg', sql.Bit, input.damageNoted);
  r.input('cond', sql.NVarChar(sql.MAX), input.conditionIn ?? null);
  r.input('by', sql.BigInt, req.user!.userId);
  const upd = await r.query(`
    UPDATE rms.Device_Loan
    SET status = 'RETURNED', returned_at = SYSUTCDATETIME(), returned_by = @by, damage_noted = @dmg, condition_in = @cond
    WHERE device_loan_id = @id AND status = 'ON_LOAN'`);
  if (upd.rowsAffected[0] !== 1) throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Loan not found or already returned.');
  res.json({ returned: true });
});
