/**
 * POS device verification (real Oracle production DB, read-only).
 * Two-step flow: serial/IMEI → stock master (+ stock txn) → sales transaction.
 *   • Handset       → gsm_imei_master
 *   • Fixed Wireless → inv_router_master
 */
import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { config } from '../../config.js';
import {
  lookupHandsetMaster, lookupRouterMaster, lookupSales, lookupSalesByTxn, lookupRouterSalesByTxn,
  PosUnavailableError, type HandsetMasterRow, type SalesRow,
} from '../../adapters/posOracle.js';

export const posRouter = Router();

/** Parse Oracle 'DD-MM-YYYY HH24:MI:SS' → ISO date (YYYY-MM-DD). */
function parseTransDate(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = s.match(/^(\d{2})-(\d{2})-(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function deriveDevice(productName: string, imei: string, saleDate: string | null) {
  const name = (productName ?? '').trim();
  const brand = name.split(/\s+/)[0] || 'Unknown';
  let warrantyEnd: string | null = null;
  let inWarranty = false;
  let warrantyDaysRemaining = 0;
  if (saleDate) {
    const end = new Date(saleDate);
    end.setDate(end.getDate() + config.oracle.warrantyDays);
    warrantyEnd = end.toISOString().slice(0, 10);
    warrantyDaysRemaining = Math.ceil((end.getTime() - Date.now()) / 86_400_000);
    inWarranty = warrantyDaysRemaining > 0;
  }
  return { brand, model: name || 'Unknown', imei, saleDate, warrantyEnd, inWarranty, warrantyDaysRemaining };
}

const CAPTURE_ROLES = ['STORE_AGENT', 'CX_AGENT', 'ADMIN', 'WAREHOUSE_MANAGER', 'REPAIR_CENTER_STAFF'] as const;

function unavailable(err: unknown): never {
  if (err instanceof PosUnavailableError) {
    throw new ApiError(503, 'INTERNAL', 'POS lookup is temporarily unavailable — capture the device manually.');
  }
  throw err;
}

/** Shared: master rows + sales → the verification response the UI renders. */
async function resolveStock(master: HandsetMasterRow[], serial: string, notFoundMsg: string): Promise<Record<string, unknown>> {
  if (master.length === 0) {
    return { found: false, imei: serial, message: notFoundMsg, handset: null, stockRecords: [], sales: [], salesFound: false, device: null };
  }
  const primary = master[0]!;
  const handset = {
    productName: primary.PRODUCTNAME, productCode: primary.PRODUCTCODE, itemCode: primary.ITEM_CODE,
    itemCategory: primary.ITEMCATEGORY, itemGroupCode: primary.ITEMGROUPCODE,
    stockStatus: primary.STOCK_STATUS, subStatus: primary.SUBSTATUS,
    locationCode: primary.LOCATIONCODE, locationName: primary.LOCATIONNAME,
  };
  const txns = [...new Set(master.map((m) => m.TRANSACTION_NUM).filter(Boolean))].slice(0, 5);
  let sales: SalesRow[] = [];
  for (const txn of txns) sales = sales.concat(await lookupSales(txn, serial));

  const saleDate = parseTransDate(sales[0]?.TRANS_DATE);
  return {
    found: true,
    imei: serial,
    handset,
    stockRecords: master.map((m) => ({ transactionNum: m.TRANSACTION_NUM, locationName: m.LOCATIONNAME, subStatus: m.SUBSTATUS, stockStatus: m.STOCK_STATUS })),
    sales,
    salesFound: sales.length > 0,
    salesMessage: sales.length > 0 ? null : 'No sales transaction found for this serial.',
    device: deriveDevice(primary.PRODUCTNAME, serial, saleDate),
  };
}

/** Shared: build the by-transaction line-item response. */
function buildTxnLines(rows: SalesRow[], txn: string, notFoundMsg: string): Record<string, unknown> {
  if (rows.length === 0) return { found: false, txn, lines: [], message: notFoundMsg };
  const lines = rows.map((r) => {
    const saleDate = parseTransDate(r.TRANS_DATE);
    return {
      imei: r.START_SERIAL, productName: r.ITEM_DESC, productCode: r.ITEM_IDENTIFIER, productFamily: r.PRODUCTFAMILY,
      saleDate, transDate: r.TRANS_DATE, customerName: r.CUSTOMERNAME, customerType: r.CUSTOMERTYPE,
      serviceNo: r.SERVICE_NO, location: r.LOCATION, itemPrice: r.ITEM_PRICE, cancelled: Boolean(r.CANCELLATION_TRANS_NO),
      device: deriveDevice(r.ITEM_DESC, r.START_SERIAL, saleDate),
    };
  });
  return { found: true, txn, lines, message: null };
}

function serialParam(req: Request): string {
  return String(req.query.serial ?? req.query.imei ?? '').replace(/\D/g, '');
}

// ── Handset ────────────────────────────────────────────────
posRouter.get('/pos/handset', requireRole(...CAPTURE_ROLES), async (req, res) => {
  const imei = serialParam(req);
  if (imei.length < 14) throw new ApiError(400, 'IMEI_INVALID', 'Enter a valid IMEI');
  try {
    const master = await lookupHandsetMaster(imei);
    res.json(await resolveStock(master, imei, 'IMEI not found in Emtel POS stock.'));
  } catch (err) { unavailable(err); }
});

posRouter.get('/pos/handset/by-sales-txn', requireRole(...CAPTURE_ROLES), async (req: Request, res: Response) => {
  const txn = String(req.query.txn ?? '').trim();
  if (txn.length < 3) throw new ApiError(400, 'VALIDATION_FAILED', 'Enter a sales transaction number');
  try {
    res.json(buildTxnLines(await lookupSalesByTxn(txn), txn, 'No handset sale found for this transaction number.'));
  } catch (err) { unavailable(err); }
});

// ── Fixed Wireless (router) ────────────────────────────────
posRouter.get('/pos/router', requireRole(...CAPTURE_ROLES), async (req, res) => {
  const serial = serialParam(req);
  if (serial.length < 6) throw new ApiError(400, 'IMEI_INVALID', 'Enter a valid serial / IMEI');
  try {
    const master = await lookupRouterMaster(serial);
    res.json(await resolveStock(master, serial, 'Serial not found in Emtel POS router stock.'));
  } catch (err) { unavailable(err); }
});

posRouter.get('/pos/router/by-sales-txn', requireRole(...CAPTURE_ROLES), async (req: Request, res: Response) => {
  const txn = String(req.query.txn ?? '').trim();
  if (txn.length < 3) throw new ApiError(400, 'VALIDATION_FAILED', 'Enter a sales transaction number');
  try {
    res.json(buildTxnLines(await lookupRouterSalesByTxn(txn), txn, 'No router sale found for this transaction number.'));
  } catch (err) { unavailable(err); }
});
