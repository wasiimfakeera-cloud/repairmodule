/** Integration adapter contracts — Architecture §4. Each has mock + live implementations. */

export interface PosDeviceInfo {
  imei: string;
  brand: string;
  model: string;
  deviceType: 'HANDSET' | 'FIXED_WIRELESS' | null;
  salesTxnNo: string | null;
  posInvoiceNo: string | null;
  saleDate: string | null; // ISO date
  warrantyEnd: string | null;
  storeOfSale: string | null;
  inWarranty: boolean;
  warrantyDaysRemaining: number;
  supplierCode: string | null;
}

export interface PosAdapter {
  lookupDeviceByIMEI(imei: string): Promise<PosDeviceInfo | null>;
  lookupDeviceBySalesTxn(salesTxnNo: string): Promise<PosDeviceInfo | null>;
  postStockMovement(args: { imei: string; movement: string; reference: string }): Promise<{ posRef: string }>;
  createSalesReturn(args: { invoiceNo: string; imei: string; amountCents: number }): Promise<{ creditNoteRef: string }>;
  getExchangePoolStock(model: string): Promise<{ imei: string; model: string }[]>;
}

export interface ClmSubscriber {
  clmRef: string;
  fullName: string;
  msisdn: string;
  email: string | null;
  customerType: 'INDIVIDUAL' | 'CORPORATE';
  corporateName: string | null;
  accountManagerEmail: string | null;
  segment: string | null;
}

export interface ClmAdapter {
  getSubscriberByMSISDN(msisdn: string): Promise<ClmSubscriber | null>;
}

export interface DmsAdapter {
  uploadDocument(args: { fileName: string; mimeType: string; content: Buffer }): Promise<{ dmsRef: string }>;
  getDocumentLink(dmsRef: string): Promise<string>;
}

export interface EmailAttachment {
  filename: string;
  mimeType: string;
  /** DMS reference where the binary is stored (live adapter fetches it to attach). */
  dmsRef?: string;
  /** Raw content, when available at send time (avoids a DMS round-trip). */
  content?: Buffer;
}

export interface NotifyAdapter {
  sendSMS(args: { to: string; body: string }): Promise<{ gatewayMsgId: string }>;
  sendEmail(args: { to: string; cc?: string; subject: string; body: string; attachments?: EmailAttachment[] }): Promise<{ gatewayMsgId: string }>;
}
