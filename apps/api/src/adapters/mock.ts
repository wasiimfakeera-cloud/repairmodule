/**
 * Mock adapters — Architecture §4. POS/CLM mocks are backed by seeded rms tables
 * (Device_Master / Customer) so demos use realistic, consistent data.
 */
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getPool, sql } from '../db/pool.js';
import { config } from '../config.js';
import { findBySalesTxn, findByImeiInMock, type MockPosDevice } from './mockPosData.js';
import type { ClmAdapter, ClmSubscriber, DmsAdapter, NotifyAdapter, PosAdapter, PosDeviceInfo } from './types.js';

function fromMock(d: MockPosDevice): PosDeviceInfo {
  const daysRemaining = Math.ceil((new Date(d.warrantyEnd).getTime() - Date.now()) / 86_400_000);
  return {
    imei: d.imei,
    brand: d.brand,
    model: d.model,
    deviceType: d.deviceType,
    salesTxnNo: d.salesTxnNo,
    posInvoiceNo: d.posInvoiceNo,
    saleDate: d.saleDate,
    warrantyEnd: d.warrantyEnd,
    storeOfSale: 'STORE:QB1',
    inWarranty: daysRemaining > 0,
    warrantyDaysRemaining: Math.max(0, daysRemaining),
    supplierCode: null,
  };
}

export const mockPos: PosAdapter = {
  async lookupDeviceByIMEI(imei): Promise<PosDeviceInfo | null> {
    // Curated test devices first, then the seeded Device_Master mirror
    const mock = findByImeiInMock(imei);
    if (mock) return fromMock(mock);

    const pool = await getPool();
    const req = pool.request();
    req.input('imei', sql.VarChar(15), imei);
    const res = await req.query(`
      SELECT d.imei, d.brand, d.model, d.pos_invoice_no, d.sale_date, d.warranty_end, s.code AS supplier_code
      FROM rms.Device_Master d
      LEFT JOIN rms.Supplier s ON s.supplier_id = d.supplier_id
      WHERE d.imei = @imei`);
    const row = res.recordset[0];
    if (!row) return null;
    const today = new Date();
    const warrantyEnd = row.warranty_end ? new Date(row.warranty_end) : null;
    const daysRemaining = warrantyEnd
      ? Math.ceil((warrantyEnd.getTime() - today.getTime()) / 86_400_000)
      : 0;
    return {
      imei: row.imei,
      brand: row.brand,
      model: row.model,
      deviceType: null,
      salesTxnNo: null,
      posInvoiceNo: row.pos_invoice_no,
      saleDate: row.sale_date ? new Date(row.sale_date).toISOString().slice(0, 10) : null,
      warrantyEnd: warrantyEnd ? warrantyEnd.toISOString().slice(0, 10) : null,
      storeOfSale: 'STORE:QB1',
      inWarranty: daysRemaining > 0,
      warrantyDaysRemaining: Math.max(0, daysRemaining),
      supplierCode: row.supplier_code,
    };
  },
  async lookupDeviceBySalesTxn(salesTxnNo): Promise<PosDeviceInfo | null> {
    const mock = findBySalesTxn(salesTxnNo);
    return mock ? fromMock(mock) : null;
  },
  async postStockMovement({ reference }) {
    return { posRef: `POSMV-${reference}-${randomUUID().slice(0, 8)}` };
  },
  async createSalesReturn({ invoiceNo }) {
    return { creditNoteRef: `POSCN-${invoiceNo}-${randomUUID().slice(0, 6)}` };
  },
  async getExchangePoolStock(model) {
    const pool = await getPool();
    const req = pool.request();
    req.input('model', sql.NVarChar(120), model);
    // Devices never attached to an RO act as the supplier exchange pool in mock mode
    const res = await req.query(`
      SELECT TOP 5 d.imei, d.model FROM rms.Device_Master d
      WHERE d.model = @model
        AND NOT EXISTS (SELECT 1 FROM rms.Repair_Order ro WHERE ro.device_id = d.device_id)
        AND NOT EXISTS (SELECT 1 FROM rms.Stock_Ledger l WHERE l.imei = d.imei)`);
    return res.recordset.map((r: { imei: string; model: string }) => ({ imei: r.imei, model: r.model }));
  },
};

export const mockClm: ClmAdapter = {
  async getSubscriberByMSISDN(msisdn): Promise<ClmSubscriber | null> {
    const pool = await getPool();
    const req = pool.request();
    req.input('msisdn', sql.VarChar(15), msisdn);
    const res = await req.query(`
      SELECT TOP 1 clm_ref, full_name, msisdn, email, customer_type, corporate_name, account_manager_email
      FROM rms.Customer WHERE msisdn = @msisdn ORDER BY customer_id DESC`);
    const row = res.recordset[0];
    if (!row) return null;
    return {
      clmRef: row.clm_ref ?? `CLM-${msisdn}`,
      fullName: row.full_name,
      msisdn: row.msisdn,
      email: row.email,
      customerType: row.customer_type,
      corporateName: row.corporate_name,
      accountManagerEmail: row.account_manager_email,
      segment: row.customer_type === 'CORPORATE' ? 'ENTERPRISE' : 'CONSUMER',
    };
  },
};

export const mockDms: DmsAdapter = {
  async uploadDocument({ fileName, content }) {
    fs.mkdirSync(config.dmsStoreDir, { recursive: true });
    const dmsRef = `DMS-${createHash('sha256').update(content).digest('hex').slice(0, 16)}`;
    fs.writeFileSync(path.join(config.dmsStoreDir, `${dmsRef}__${fileName}`), content);
    return { dmsRef };
  },
  async getDocumentLink(dmsRef) {
    return `/api/v1/documents/mock/${dmsRef}`;
  },
};

export const mockNotify: NotifyAdapter = {
  async sendSMS() {
    return { gatewayMsgId: `SMS-${randomUUID()}` };
  },
  async sendEmail() {
    return { gatewayMsgId: `EML-${randomUUID()}` };
  },
};
