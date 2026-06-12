/**
 * POS handset verification (real Oracle production DB, read-only).
 * Two-step flow per the master scripts: IMEI → handset master (+ stock txn) →
 * sales transaction. Handset device type only.
 */
import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { config } from '../../config.js';
import {
  lookupHandsetMaster, lookupSales, lookupSalesByTxn, PosUnavailableError,
  type HandsetMasterRow, type SalesRow,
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

/** GET /pos/handset?imei=… — verify IMEI in POS stock + resolve its sales transaction. */
posRouter.get('/pos/handset', requireRole(...CAPTURE_ROLES), async (req, res) => {
  const imei = String(req.query.imei ?? '').replace(/\D/g, '');
  if (imei.length < 14) throw new ApiError(400, 'IMEI_INVALID', 'Enter a valid IMEI');

  let master: HandsetMasterRow[];
  try {
    master = await lookupHandsetMaster(imei);
  } catch (err) {
    unavailable(err);
  }

  if (master.length === 0) {
    res.json({ found: false, imei, message: 'IMEI not found in Emtel POS stock.', handset: null, stockRecords: [], sales: [], salesFound: false, device: null });
    return;
  }

  const primary = master[0]!;
  const handset = {
    productName: primary.PRODUCTNAME, productCode: primary.PRODUCTCODE, itemCode: primary.ITEM_CODE,
    itemCategory: primary.ITEMCATEGORY, itemGroupCode: primary.ITEMGROUPCODE,
    stockStatus: primary.STOCK_STATUS, subStatus: primary.SUBSTATUS,
    locationCode: primary.LOCATIONCODE, locationName: primary.LOCATIONNAME,
  };

  // distinct stock transaction numbers → resolve their sales lines (cap to keep load low)
  const txns = [...new Set(master.map((m) => m.TRANSACTION_NUM).filter(Boolean))].slice(0, 5);
  let sales: SalesRow[] = [];
  try {
    for (const txn of txns) {
      const rows = await lookupSales(txn, imei);
      sales = sales.concat(rows);
    }
  } catch (err) {
    unavailable(err);
  }

  const saleDate = parseTransDate(sales[0]?.TRANS_DATE);
  res.json({
    found: true,
    imei,
    handset,
    stockRecords: master.map((m) => ({ transactionNum: m.TRANSACTION_NUM, locationName: m.LOCATIONNAME, subStatus: m.SUBSTATUS, stockStatus: m.STOCK_STATUS })),
    sales,
    salesFound: sales.length > 0,
    salesMessage: sales.length > 0 ? null : 'No sales transaction found for this IMEI.',
    device: deriveDevice(primary.PRODUCTNAME, imei, saleDate),
  });
});

/** GET /pos/handset/by-sales-txn?txn=… — handset line items for a POS sales transaction. */
posRouter.get('/pos/handset/by-sales-txn', requireRole(...CAPTURE_ROLES), async (req, res) => {
  const txn = String(req.query.txn ?? '').trim();
  if (txn.length < 3) throw new ApiError(400, 'VALIDATION_FAILED', 'Enter a sales transaction number');

  let rows: SalesRow[];
  try {
    rows = await lookupSalesByTxn(txn);
  } catch (err) {
    unavailable(err);
  }

  if (rows.length === 0) {
    res.json({ found: false, txn, lines: [], message: 'No handset sale found for this transaction number.' });
    return;
  }

  const lines = rows.map((r) => {
    const saleDate = parseTransDate(r.TRANS_DATE);
    return {
      imei: r.START_SERIAL,
      productName: r.ITEM_DESC,
      productCode: r.ITEM_IDENTIFIER,
      productFamily: r.PRODUCTFAMILY,
      saleDate,
      transDate: r.TRANS_DATE,
      customerName: r.CUSTOMERNAME,
      customerType: r.CUSTOMERTYPE,
      serviceNo: r.SERVICE_NO,
      location: r.LOCATION,
      itemPrice: r.ITEM_PRICE,
      cancelled: Boolean(r.CANCELLATION_TRANS_NO),
      device: deriveDevice(r.ITEM_DESC, r.START_SERIAL, saleDate),
    };
  });

  res.json({ found: true, txn, lines, message: null });
});
