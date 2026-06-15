/**
 * Oracle POS (production) adapter — HANDSET IMEI + sales-transaction verification.
 *
 * Read-only by construction (SELECT only, bind variables, no DML/locks). Load on
 * the production DB is bounded: small pool, FIRST_ROWS hints, FETCH FIRST row caps,
 * per-call timeout, and statement caching. node-oracledb runs in Thin mode (no
 * Oracle Instant Client required).
 */
import { config } from '../config.js';
import { logger } from '../logger.js';

// oracledb is imported lazily so the API still boots if the driver/DB is absent.
type OracleDb = (typeof import('oracledb'))['default'];
let oracledb: OracleDb | null = null;
let pool: import('oracledb').Pool | null = null;
let initFailed = false;

async function getPool(): Promise<import('oracledb').Pool | null> {
  if (!config.oracle.enabled || initFailed) return null;
  if (pool) return pool;
  try {
    oracledb = (await import('oracledb')).default;
    oracledb.fetchAsString = [oracledb.CLOB];
    pool = await oracledb.createPool({
      user: config.oracle.user,
      password: config.oracle.password,
      connectString: config.oracle.connectString,
      poolMin: config.oracle.poolMin,
      poolMax: config.oracle.poolMax,
      poolTimeout: 60,
      stmtCacheSize: 40,
      queueTimeout: 10_000,
    });
    logger.info({ connectString: config.oracle.connectString }, 'Oracle POS pool created');
    return pool;
  } catch (err) {
    initFailed = true;
    logger.error({ err: (err as Error).message }, 'Oracle POS pool init failed');
    return null;
  }
}

export class PosUnavailableError extends Error {}

async function query<T = Record<string, unknown>>(sql: string, binds: Record<string, unknown>, maxRows = config.oracle.rowCap): Promise<T[]> {
  const p = await getPool();
  if (!p || !oracledb) throw new PosUnavailableError('Oracle POS is not available');
  const conn = await p.getConnection();
  try {
    conn.callTimeout = config.oracle.queryTimeoutMs; // cap runaway queries → no sustained load
    const res = await conn.execute<T>(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      maxRows,
    });
    return res.rows ?? [];
  } finally {
    await conn.close(); // return to pool promptly
  }
}

const SUB_STATUS_CASE = `CASE SI.SUB_STATUS_V
    WHEN 'CON' THEN 'CONSIGNMENT' WHEN 'CUS' THEN 'CUSTOMERLOAN' WHEN 'GIF' THEN 'CONSIGNMENT'
    WHEN 'INT' THEN 'INTERNAL' WHEN 'LOS' THEN 'LOST' WHEN 'REF' THEN 'REFURBISHED'
    WHEN 'REP' THEN 'REPAIRED' WHEN 'SAM' THEN 'SAMPLE' WHEN 'SEA' THEN 'SEALED'
    WHEN 'UNS' THEN 'UNSEALED' ELSE 'OTHERS' END`;

/** Handset master — verify the IMEI exists in Emtel stock and get product + stock transaction. */
const MASTER_SQL = `SELECT /*+ FIRST_ROWS(20) */
    SI.TRANSACTION_NUM_V AS TRANSACTION_NUM, SI.IMEI_NUM_V AS IMEI,
    LOC.LOCATION_CODE_V AS LOCATIONCODE, LOC.LOCATION_V AS LOCATIONNAME,
    SI.COST_PRICE_N AS COST_PRICE, SI.STATUS_V AS STOCK_STATUS,
    ${SUB_STATUS_CASE} AS SUBSTATUS,
    IM.ITEM_CODE_N AS ITEM_CODE, IM.ITEM_IDENTIFIER_V AS PRODUCTCODE, IM.ITEM_DESC_V AS PRODUCTNAME,
    IM.STATUS_V AS ITEMSTATUS, IM.ITEM_GROUP_CODE_V AS ITEMGROUPCODE, IM.ITEM_CAT_DESC_V AS ITEMCATEGORY
  FROM gsm_imei_master SI
  JOIN INV_ITEM_MASTER IM ON SI.ITEM_CODE_N = IM.ITEM_CODE_N
  JOIN CB_RETAIL_OUTLETS LOC ON SI.LOCATION_CODE_N = LOC.LOCATION_CODE_N
  WHERE SI.IMEI_NUM_V = :imei
  FETCH FIRST 20 ROWS ONLY`;

/** Sales transaction lines for a given POS transaction + IMEI (START serial). */
const SALES_SQL = `SELECT /*+ FIRST_ROWS(20) */
    'TT_POS_SALES' AS SALESCHANNEL, P.USER_CODE_N AS USER_CODE, U.USER_NAME_V AS USER_NAME,
    TO_CHAR(P.TRANS_DATE_DT, 'DD-MM-YYYY HH24:MI:SS') AS TRANS_DATE,
    P.TRANSACTION_NUM_V AS TRANS_NUM, P.RECEIPT_TRANS_NUM_V AS RCPT_TRANS_NUM,
    P.PAYMENT_METHOD_V AS PAYMENT_METHOD_V, PAY.PAYMENT_DESC_V AS PAYMENT_METHOD,
    CASE P.CUSTOMER_TYPE_V WHEN 'W' THEN 'PROSPECT' WHEN 'S' THEN 'SUBSCRIBER' WHEN 'D' THEN 'DEALER' ELSE 'OTHERS' END AS CUSTOMERTYPE,
    P.SERVICE_NUMBER_V AS SERVICE_NO, P.ACCOUNT_LINK_CODE_N AS ACCOUNTLINKCODE,
    P.LOCATION_CODE_N AS LOCATIONCODE, LOC.LOCATION_V AS LOCATION, P.NAME_V AS CUSTOMERNAME,
    P.AMOUNT_N / 100 AS TRANS_AMT, P.DISC_AMOUNT_N / 100 AS TRANS_DISC_AMT,
    P.TAX_AMT1_N / 100 AS TRANS_TAX_AMT, P.TOTAL_AMOUNT_N / 100 AS TRANS_TOTAL_AMT,
    PD.ITEM_CODE_N AS ITEM_CODE, I.ITEM_IDENTIFIER_V AS ITEM_IDENTIFIER, I.ITEM_DESC_V AS ITEM_DESC,
    I.ITEM_GROUP_CODE_V AS PRODUCTFAMILY, PD.START_NO_V AS START_SERIAL, PD.END_NO_V AS END_SERIAL,
    PD.PRICE_N / 100 AS ITEM_PRICE, PD.QUANTITY_N AS QUANTITY, PD.PAYMENT_METHOD_V AS PAYMENT_METHOD_CODE,
    PD.AMOUNT_WT_N / 100 AS LINE_ITEM_AMT, PD.DISC_AMOUNT_N / 100 AS LINE_ITEM_DISC,
    PD.TAX_AMT1_N / 100 AS LINE_ITEM_TAX, PD.TAX_FRML_CODE_V AS TAX_CODE,
    CAN.TRANSACTION_NUM_V AS CANCELLATION_TRANS_NO, US.USER_NAME_V AS CANCELLEDBY
  FROM CB_POS_TRANSACTIONS P
    INNER JOIN CB_POS_TRANS_DTLS PD ON P.TRANSACTION_NUM_V = PD.TRANSACTION_NUM_V
    INNER JOIN CB_USERS U ON P.USER_CODE_N = U.USER_CODE_N
    INNER JOIN INV_ITEM_MASTER I ON PD.ITEM_CODE_N = I.ITEM_CODE_N
    INNER JOIN CB_RETAIL_OUTLETS LOC ON P.LOCATION_CODE_N = LOC.LOCATION_CODE_N
    LEFT JOIN CB_PAYMENT_METHODS PAY ON P.PAYMENT_METHOD_V = PAY.PAYMENT_CODE_V
    LEFT JOIN CB_POS_CANCELLATIONS CAN ON CAN.POS_TRANSACTION_NUM_V = P.TRANSACTION_NUM_V
    LEFT JOIN CB_USERS US ON CAN.USER_CODE_N = US.USER_CODE_N
  WHERE P.TRANSACTION_NUM_V = :txn AND PD.START_NO_V = :imei
  FETCH FIRST 20 ROWS ONLY`;

/** Sales lines for a transaction number alone — HANDSET lines only (exclude accessories). */
const SALES_BY_TXN_SQL = SALES_SQL.replace(
  'WHERE P.TRANSACTION_NUM_V = :txn AND PD.START_NO_V = :imei',
  "WHERE P.TRANSACTION_NUM_V = :txn AND PD.START_NO_V IS NOT NULL AND PD.START_NO_V <> ' ' AND I.ITEM_GROUP_CODE_V = 'HANDSETS'",
);

/** Router (Fixed Wireless) master — verify the serial in stock + get product/transaction.
 *  ROUTER_NUM_V aliased AS IMEI so the row shape matches the handset master. */
const ROUTER_MASTER_SQL = `SELECT /*+ FIRST_ROWS(20) */
    SI.TRANSACTION_NUM_V AS TRANSACTION_NUM, SI.ROUTER_NUM_V AS IMEI,
    LOC.LOCATION_CODE_V AS LOCATIONCODE, LOC.LOCATION_V AS LOCATIONNAME,
    SI.COST_PRICE_N AS COST_PRICE, SI.STATUS_V AS STOCK_STATUS,
    ${SUB_STATUS_CASE} AS SUBSTATUS,
    IM.ITEM_CODE_N AS ITEM_CODE, IM.ITEM_IDENTIFIER_V AS PRODUCTCODE, IM.ITEM_DESC_V AS PRODUCTNAME,
    IM.STATUS_V AS ITEMSTATUS, IM.ITEM_GROUP_CODE_V AS ITEMGROUPCODE, IM.ITEM_CAT_DESC_V AS ITEMCATEGORY
  FROM inv_router_master SI
  JOIN INV_ITEM_MASTER IM ON SI.ITEM_CODE_N = IM.ITEM_CODE_N
  JOIN CB_RETAIL_OUTLETS LOC ON SI.LOCATION_CODE_N = LOC.LOCATION_CODE_N
  WHERE SI.ROUTER_NUM_V = :imei
  FETCH FIRST 20 ROWS ONLY`;

/** Sales lines for a transaction alone — ROUTER lines only (serial exists in router master). */
const SALES_BY_TXN_ROUTER_SQL = SALES_SQL.replace(
  'WHERE P.TRANSACTION_NUM_V = :txn AND PD.START_NO_V = :imei',
  "WHERE P.TRANSACTION_NUM_V = :txn AND PD.START_NO_V IS NOT NULL AND EXISTS (SELECT 1 FROM inv_router_master rm WHERE rm.router_num_v = PD.START_NO_V)",
);

export interface HandsetMasterRow {
  TRANSACTION_NUM: string; IMEI: string; LOCATIONCODE: string; LOCATIONNAME: string;
  COST_PRICE: number; STOCK_STATUS: string; SUBSTATUS: string; ITEM_CODE: number;
  PRODUCTCODE: string; PRODUCTNAME: string; ITEMSTATUS: string; ITEMGROUPCODE: string; ITEMCATEGORY: string;
}
export interface SalesRow {
  SALESCHANNEL: string; USER_NAME: string; TRANS_DATE: string; TRANS_NUM: string; RCPT_TRANS_NUM: string;
  PAYMENT_METHOD: string | null; CUSTOMERTYPE: string; SERVICE_NO: string | null; CUSTOMERNAME: string | null;
  LOCATION: string; TRANS_TOTAL_AMT: number; ITEM_DESC: string; ITEM_IDENTIFIER: string; PRODUCTFAMILY: string;
  START_SERIAL: string; ITEM_PRICE: number; QUANTITY: number; LINE_ITEM_AMT: number;
  CANCELLATION_TRANS_NO: string | null; CANCELLEDBY: string | null;
}

/** Loan-eligible devices at a Customer-Ops loan location (default CUSOPSL). */
const LOAN_POOL_SQL = `SELECT /*+ FIRST_ROWS(100) */
    SI.TRANSACTION_NUM_V AS TRANSACTION_NUM, SI.IMEI_NUM_V AS IMEI,
    LOC.LOCATION_CODE_V AS LOCATIONCODE, LOC.LOCATION_V AS LOCATIONNAME,
    SI.COST_PRICE_N AS COST_PRICE, SI.STATUS_V AS STOCK_STATUS,
    ${SUB_STATUS_CASE} AS SUBSTATUS,
    IM.ITEM_CODE_N AS ITEM_CODE, IM.ITEM_IDENTIFIER_V AS PRODUCTCODE, IM.ITEM_DESC_V AS PRODUCTNAME,
    IM.ITEM_CAT_DESC_V AS ITEMCATEGORY
  FROM gsm_imei_master SI
  JOIN INV_ITEM_MASTER IM ON SI.ITEM_CODE_N = IM.ITEM_CODE_N
  JOIN CB_RETAIL_OUTLETS LOC ON SI.LOCATION_CODE_N = LOC.LOCATION_CODE_N
  WHERE LOC.LOCATION_CODE_V = :loc
  FETCH FIRST 1000 ROWS ONLY`;

export interface LoanEligibleRow {
  IMEI: string; PRODUCTNAME: string; PRODUCTCODE: string; ITEMCATEGORY: string;
  SUBSTATUS: string; STOCK_STATUS: string; COST_PRICE: number;
  LOCATIONCODE: string; LOCATIONNAME: string;
}

// Short in-memory cache to avoid repeated load on the production DB.
let loanCache: { loc: string; at: number; rows: LoanEligibleRow[] } | null = null;
const LOAN_CACHE_MS = 60_000;

export async function lookupLoanEligible(location = 'CUSOPSL', force = false): Promise<LoanEligibleRow[]> {
  if (!force && loanCache && loanCache.loc === location && Date.now() - loanCache.at < LOAN_CACHE_MS) {
    return loanCache.rows;
  }
  const rows = await query<LoanEligibleRow>(LOAN_POOL_SQL, { loc: location }, 1000);
  loanCache = { loc: location, at: Date.now(), rows };
  return rows;
}

export async function lookupHandsetMaster(imei: string): Promise<HandsetMasterRow[]> {
  return query<HandsetMasterRow>(MASTER_SQL, { imei });
}

export async function lookupRouterMaster(serial: string): Promise<HandsetMasterRow[]> {
  return query<HandsetMasterRow>(ROUTER_MASTER_SQL, { imei: serial });
}

export async function lookupSales(txn: string, imei: string): Promise<SalesRow[]> {
  return query<SalesRow>(SALES_SQL, { txn, imei });
}

export async function lookupSalesByTxn(txn: string): Promise<SalesRow[]> {
  return query<SalesRow>(SALES_BY_TXN_SQL, { txn });
}

export async function lookupRouterSalesByTxn(txn: string): Promise<SalesRow[]> {
  return query<SalesRow>(SALES_BY_TXN_ROUTER_SQL, { txn });
}

export async function closeOraclePool(): Promise<void> {
  if (pool) { await pool.close(5); pool = null; }
}
