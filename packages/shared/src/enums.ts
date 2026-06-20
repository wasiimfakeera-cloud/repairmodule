/**
 * Canonical lifecycle + branch statuses.
 * Revised flow (2026-06-11): the shop logs the request and dispatches the phone to
 * Head Office; HO does the first diagnostic. Minor fixes are repaired in-house;
 * everything else is referred to an external service centre (Emtel is NOT a repair
 * centre — partners have no system access, HO records their updates), followed up
 * until the unit returns, then the customer collects.
 * REPAIR_ACCEPTED is a legacy status kept for pre-revision rows only.
 */
export const RO_STATUSES = [
  'REPAIR_CAPTURED',
  'DISPATCHED_TO_HO',
  'HO_RECEIVED',
  'UNDER_DIAGNOSIS',
  'UNDER_REPAIR',
  'REFERRED_TO_SC',
  'AT_SERVICE_CENTER',
  'UNDER_TESTING',
  'REPAIRED',
  'NOT_REPAIRED',
  'DISPATCHED_TO_SHOWROOM',
  'AT_SHOWROOM',
  'REPAIR_CLOSED',
  'AWAITING_QUOTE',
  'QUOTE_SENT',
  'QUOTE_APPROVED',
  'QUOTE_REJECTED',
  'EXCHANGE_PROPOSED',
  'EXCHANGE_APPROVED',
  'EXCHANGE_COMPLETED',
  'REFUND_INITIATED',
  'CREDIT_NOTE_ISSUED',
  'AWAITING_CUSTOMER_PICKUP',
  'REPAIR_ACCEPTED',
] as const;
export type RoStatus = (typeof RO_STATUSES)[number];

export const RO_STATUS_LABELS: Record<RoStatus, string> = {
  REPAIR_CAPTURED: 'Captured at shop',
  DISPATCHED_TO_HO: 'In transit to HO',
  HO_RECEIVED: 'Received at HO',
  UNDER_DIAGNOSIS: 'Under diagnosis',
  UNDER_REPAIR: 'In-house repair',
  REFERRED_TO_SC: 'Referred to service centre',
  AT_SERVICE_CENTER: 'At service centre',
  UNDER_TESTING: 'QC testing',
  REPAIRED: 'Repaired',
  NOT_REPAIRED: 'Not repaired',
  DISPATCHED_TO_SHOWROOM: 'In transit to showroom',
  AT_SHOWROOM: 'At showroom',
  REPAIR_CLOSED: 'Closed',
  AWAITING_QUOTE: 'Awaiting quote',
  QUOTE_SENT: 'Quote sent',
  QUOTE_APPROVED: 'Quote approved',
  QUOTE_REJECTED: 'Quote rejected',
  EXCHANGE_PROPOSED: 'Exchange proposed',
  EXCHANGE_APPROVED: 'Exchange approved',
  EXCHANGE_COMPLETED: 'Exchange completed',
  REFUND_INITIATED: 'Refund initiated',
  CREDIT_NOTE_ISSUED: 'Credit note issued',
  AWAITING_CUSTOMER_PICKUP: 'Awaiting pickup',
  REPAIR_ACCEPTED: 'Accepted (legacy)',
};

export const ROLES = [
  'STORE_AGENT',
  'CX_AGENT',
  'WAREHOUSE_MANAGER',
  'REPAIR_CENTER_STAFF',
  'ADMIN',
  'AUDITOR',
] as const;
export type Role = (typeof ROLES)[number];

/** REPAIR_CENTER_STAFF code is kept for DB compatibility; it is the HO repair/diagnostic team. */
export const ROLE_LABELS: Record<Role, string> = {
  STORE_AGENT: 'Store Agent',
  CX_AGENT: 'CX Agent',
  WAREHOUSE_MANAGER: 'Warehouse Manager',
  REPAIR_CENTER_STAFF: 'HO Repair Team',
  ADMIN: 'Admin',
  AUDITOR: 'Auditor',
};

export const WORKFLOW_TYPES = ['WARRANTY', 'OOW', 'OBF'] as const;
export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

export const SLA_STATES = ['GREEN', 'AMBER', 'RED'] as const;
export type SlaState = (typeof SLA_STATES)[number];

export const CUSTOMER_TYPES = ['INDIVIDUAL', 'CORPORATE'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const PAYMENT_STATUSES = ['UNPAID', 'PAID', 'WAIVED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const MOVEMENT_TYPES = [
  'CUSTOMER_IN',
  'CUSTOMER_OUT',
  'DISPATCH_TO_HQ',
  'HQ_RECEIVE',
  'DISPATCH_TO_STORE',
  'DISPATCH_TO_CENTER',
  'RETURN_FROM_CENTER',
  'EXCHANGE_NEW_OUT',
  'EXCHANGE_OLD_FAULTY',
  'OBF_REPLACEMENT_OUT',
  'OBF_FAULTY_IN',
  'LOAN_OUT',
  'LOAN_IN',
  'SUPPLIER_RETURN_OUT',
  'REQUISITION_TRANSFER',
  'ADJUSTMENT',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const NOTE_CODES = ['NOTE_01', 'NOTE_02', 'NOTE_03', 'NOTE_04', 'NOTE_05', 'NOTE_06'] as const;
export type NoteCode = (typeof NOTE_CODES)[number];

export const FAULT_CATEGORIES = [
  'SCREEN',
  'BATTERY',
  'CHARGING',
  'AUDIO',
  'CAMERA',
  'NETWORK',
  'LIQUID_DAMAGE',
  'PHYSICAL_DAMAGE',
  'SOFTWARE',
  'NO_POWER',
  'OTHER',
] as const;
export type FaultCategory = (typeof FAULT_CATEGORIES)[number];

/** Problem+json stable error codes — Architecture §5. */
export const ERROR_CODES = {
  RO_INVALID_TRANSITION: 'RO_INVALID_TRANSITION',
  RO_NOT_FOUND: 'RO_NOT_FOUND',
  ROLE_FORBIDDEN: 'ROLE_FORBIDDEN',
  IMEI_INVALID: 'IMEI_INVALID',
  IMEI_LOCKED: 'IMEI_LOCKED',
  LOAN_BLOCKS_CLOSURE: 'LOAN_BLOCKS_CLOSURE',
  PAYMENT_BLOCKS_CLOSURE: 'PAYMENT_BLOCKS_CLOSURE',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  AUTH_INVALID: 'AUTH_INVALID',
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL: 'INTERNAL',
} as const;
export type ErrorCode = keyof typeof ERROR_CODES;
