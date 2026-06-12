/**
 * Mock POS test dataset — used until the Main POS query/API is supplied.
 * Lets both lookup paths return realistic output: by IMEI and by Sales
 * Transaction Number. IMEIs are Luhn-valid (computed at load).
 */
import { makeImei } from '@rms/shared';
import type { DeviceType } from '@rms/shared';

export interface MockPosDevice {
  salesTxnNo: string;
  imei: string;
  brand: string;
  model: string;
  deviceType: DeviceType;
  posInvoiceNo: string;
  saleDate: string; // ISO date
  warrantyEnd: string; // ISO date
}

const iso = (daysFromNow: number): string =>
  new Date(Date.now() + daysFromNow * 86_400_000).toISOString().slice(0, 10);

interface Seed {
  salesTxnNo: string; brand: string; model: string; deviceType: DeviceType;
  invoice: string; soldDaysAgo: number; warrantyDays: number; body: string;
}

const SEEDS: Seed[] = [
  // ── Handsets (Mobile Phones, Tablets, Wearables) ──
  { salesTxnNo: 'SO-2026-1001', brand: 'Samsung', model: 'Galaxy S25', deviceType: 'HANDSET', invoice: 'INV-2026-5001', soldDaysAgo: 60, warrantyDays: 365, body: '35799001000011' },
  { salesTxnNo: 'SO-2026-1002', brand: 'Apple', model: 'iPhone 16 Pro', deviceType: 'HANDSET', invoice: 'INV-2026-5002', soldDaysAgo: 30, warrantyDays: 365, body: '35799001000029' },
  { salesTxnNo: 'SO-2026-1003', brand: 'Samsung', model: 'Galaxy Tab S10', deviceType: 'HANDSET', invoice: 'INV-2025-4003', soldDaysAgo: 400, warrantyDays: 365, body: '35799001000037' },
  { salesTxnNo: 'SO-2026-1004', brand: 'Apple', model: 'Apple Watch Series 10', deviceType: 'HANDSET', invoice: 'INV-2026-5004', soldDaysAgo: 90, warrantyDays: 365, body: '35799001000045' },
  // ── Fixed Wireless (Router, Camera, Wifi Extenders) ──
  { salesTxnNo: 'SO-2026-2001', brand: 'Huawei', model: 'B535 4G Router', deviceType: 'FIXED_WIRELESS', invoice: 'INV-2026-6001', soldDaysAgo: 45, warrantyDays: 730, body: '86012345000017' },
  { salesTxnNo: 'SO-2026-2002', brand: 'TP-Link', model: 'Tapo C200 Camera', deviceType: 'FIXED_WIRELESS', invoice: 'INV-2026-6002', soldDaysAgo: 120, warrantyDays: 365, body: '86012345000025' },
  { salesTxnNo: 'SO-2026-2003', brand: 'TP-Link', model: 'RE650 Wifi Extender', deviceType: 'FIXED_WIRELESS', invoice: 'INV-2025-3003', soldDaysAgo: 500, warrantyDays: 365, body: '86012345000033' },
];

export const MOCK_POS_DEVICES: MockPosDevice[] = SEEDS.map((s) => ({
  salesTxnNo: s.salesTxnNo,
  imei: makeImei(s.body),
  brand: s.brand,
  model: s.model,
  deviceType: s.deviceType,
  posInvoiceNo: s.invoice,
  saleDate: iso(-s.soldDaysAgo),
  warrantyEnd: iso(s.warrantyDays - s.soldDaysAgo),
}));

export function findBySalesTxn(txn: string): MockPosDevice | undefined {
  const key = txn.trim().toUpperCase();
  return MOCK_POS_DEVICES.find((d) => d.salesTxnNo.toUpperCase() === key);
}

export function findByImeiInMock(imei: string): MockPosDevice | undefined {
  return MOCK_POS_DEVICES.find((d) => d.imei === imei);
}
