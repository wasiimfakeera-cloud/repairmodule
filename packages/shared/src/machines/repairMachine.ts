/**
 * Repair lifecycle state machine — revised flow (2026-06-11).
 *
 * Emtel is NOT a repair centre: the shop captures the request and dispatches the
 * phone to Head Office; the HO team does the first diagnostic. Minor faults are
 * repaired in-house; otherwise the phone is referred to one of many external
 * service centres (partners with no system access — the HO team records their
 * updates) and followed up until the unit returns. Repaired units pass HO QC,
 * then the customer collects at HO. Not-repaired units close as-is or branch to
 * exchange / refund per policy.
 *
 * The TRANSITIONS table below is the single declarative source of truth:
 * the XState v5 machine, the API's allowed-events endpoint, RBAC guards,
 * notification triggers and emitted domain events are all derived from it.
 * Note: the REPAIR_CENTER_STAFF role code is the HO repair/diagnostic team
 * (code kept for DB compatibility; see ASSUMPTIONS.md).
 */
import { createMachine } from 'xstate';
import { z } from 'zod';
import type { NoteCode, Role, RoStatus, WorkflowType } from '../enums.js';

/** Context the server supplies when evaluating guards. */
export interface RoGuardContext {
  workflowType: WorkflowType;
  loanActive: boolean;
  paymentStatus: 'UNPAID' | 'PAID' | 'WAIVED' | null;
  /** True when device disposition (returned / retained-as-faulty) is recorded. */
  dispositionRecorded: boolean;
}

export type GuardName = 'requiresOow' | 'requiresObf' | 'closureGuards';

export interface TransitionDef {
  /** Machine event name, e.g. DISPATCH_TO_HO. */
  event: string;
  from: RoStatus[];
  to: RoStatus;
  /** Roles allowed to fire this event (ADMIN is always allowed implicitly). */
  roles: Role[];
  /** Optional context guards evaluated server-side. */
  guards?: GuardName[];
  /** Zod schema for the transition payload. */
  payload?: z.ZodTypeAny;
  /** Notification template triggered by this transition. */
  notify?: NoteCode;
  /** Domain events written to the outbox. */
  emits: string[];
  /** Human description shown in the UI action panel. */
  label: string;
}

const reason = z.object({ reason: z.string().min(3).max(600) });

export const TRANSITIONS: TransitionDef[] = [
  // ── Shop → Head Office intake ──────────────────────────────
  {
    event: 'DISPATCH_TO_HO',
    from: ['REPAIR_CAPTURED'],
    to: 'DISPATCHED_TO_HO',
    roles: ['STORE_AGENT'],
    emits: ['StatusChanged'],
    label: 'Dispatch phone to head office',
  },
  {
    event: 'RECEIVE_AT_HO',
    from: ['DISPATCHED_TO_HO'],
    to: 'HO_RECEIVED',
    roles: ['REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    emits: ['StatusChanged'],
    label: 'Receive phone at head office',
  },
  {
    event: 'START_DIAGNOSIS',
    from: ['HO_RECEIVED', 'REPAIR_ACCEPTED'], // REPAIR_ACCEPTED = legacy intake bridge
    to: 'UNDER_DIAGNOSIS',
    roles: ['REPAIR_CENTER_STAFF'],
    notify: 'NOTE_02',
    emits: ['StatusChanged'],
    label: 'Start first diagnostic',
  },
  // ── HO decision: in-house vs refer out ─────────────────────
  {
    event: 'REPAIR_IN_HOUSE',
    from: ['UNDER_DIAGNOSIS', 'QUOTE_APPROVED'],
    to: 'UNDER_REPAIR',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: z.object({ diagnosis: z.string().min(3).max(1000) }),
    emits: ['StatusChanged'],
    label: 'Repair in-house at Emtel (minor fault)',
  },
  {
    event: 'REFER_TO_SERVICE_CENTER',
    from: ['UNDER_DIAGNOSIS', 'QUOTE_APPROVED'],
    to: 'REFERRED_TO_SC',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: z.object({
      serviceCenterId: z.coerce.number().int().positive(),
      reason: z.string().min(3).max(600),
    }),
    emits: ['StatusChanged', 'ReferredToServiceCenter'],
    label: 'Refer to external service centre',
  },
  {
    event: 'SEND_TO_SERVICE_CENTER',
    from: ['REFERRED_TO_SC'],
    to: 'AT_SERVICE_CENTER',
    roles: ['REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    emits: ['StatusChanged'],
    label: 'Dispatch unit to service centre',
  },
  // ── Service-centre outcome (recorded by HO team) ───────────
  {
    event: 'RECEIVE_REPAIRED_FROM_SC',
    from: ['AT_SERVICE_CENTER'],
    to: 'UNDER_TESTING',
    roles: ['REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    payload: z.object({ scReport: z.string().max(1000).optional() }),
    emits: ['StatusChanged'],
    label: 'Receive repaired unit — HO QC check',
  },
  {
    event: 'RECEIVE_UNREPAIRED_FROM_SC',
    from: ['AT_SERVICE_CENTER'],
    to: 'NOT_REPAIRED',
    roles: ['REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    payload: reason,
    emits: ['StatusChanged'],
    label: 'Receive unrepaired unit from service centre',
  },
  // ── In-house path + QC ─────────────────────────────────────
  {
    event: 'START_TESTING',
    from: ['UNDER_REPAIR'],
    to: 'UNDER_TESTING',
    roles: ['REPAIR_CENTER_STAFF'],
    emits: ['StatusChanged'],
    label: 'Move to QC testing',
  },
  {
    event: 'MARK_REPAIRED',
    from: ['UNDER_TESTING'],
    to: 'REPAIRED',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: z.object({ diagnosis: z.string().min(3).max(1000), actions: z.string().min(3).max(1000) }),
    emits: ['StatusChanged'],
    label: 'QC passed — mark repaired',
  },
  {
    event: 'MARK_NOT_REPAIRED',
    from: ['UNDER_TESTING', 'UNDER_REPAIR'],
    to: 'NOT_REPAIRED',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: reason,
    emits: ['StatusChanged'],
    label: 'Mark not repaired',
  },
  // ── Collection route 1: customer collects at HO ────────────
  {
    event: 'READY_FOR_PICKUP',
    from: ['REPAIRED', 'NOT_REPAIRED', 'EXCHANGE_COMPLETED', 'CREDIT_NOTE_ISSUED'],
    to: 'AWAITING_CUSTOMER_PICKUP',
    roles: ['STORE_AGENT', 'CX_AGENT', 'REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    notify: 'NOTE_04',
    emits: ['StatusChanged', 'ReadyForPickup'],
    label: 'Collect at HO — notify customer',
  },
  // ── Collection route 2: send back to the originating showroom ─
  {
    event: 'RETURN_TO_SHOWROOM',
    from: ['REPAIRED', 'NOT_REPAIRED', 'EXCHANGE_COMPLETED', 'CREDIT_NOTE_ISSUED'],
    to: 'DISPATCHED_TO_SHOWROOM',
    roles: ['REPAIR_CENTER_STAFF', 'WAREHOUSE_MANAGER'],
    emits: ['StatusChanged', 'ReturnedToShowroom'],
    label: 'Send back to originating showroom',
  },
  {
    event: 'RECEIVE_AT_SHOWROOM',
    from: ['DISPATCHED_TO_SHOWROOM'],
    to: 'AT_SHOWROOM',
    roles: ['STORE_AGENT'],
    emits: ['StatusChanged'],
    label: 'Receive unit at showroom',
  },
  {
    event: 'NOTIFY_SHOWROOM_PICKUP',
    from: ['AT_SHOWROOM'],
    to: 'AWAITING_CUSTOMER_PICKUP',
    roles: ['STORE_AGENT'],
    notify: 'NOTE_04',
    emits: ['StatusChanged', 'ReadyForPickup'],
    label: 'Inform customer to collect at showroom',
  },
  {
    event: 'CLOSE_REPAIR',
    from: ['AWAITING_CUSTOMER_PICKUP', 'REPAIRED', 'NOT_REPAIRED'],
    to: 'REPAIR_CLOSED',
    roles: ['STORE_AGENT', 'REPAIR_CENTER_STAFF'],
    guards: ['closureGuards'],
    payload: z.object({
      disposition: z.enum(['RETURNED_TO_CUSTOMER', 'RETAINED_FAULTY']),
      signOff: z.string().max(400).optional(),
    }),
    emits: ['StatusChanged', 'RepairClosed'],
    label: 'Close repair order',
  },
  // ── OOW quote branch (flow D) — quote built during HO diagnosis ──
  {
    event: 'REQUEST_QUOTE',
    from: ['UNDER_DIAGNOSIS'],
    to: 'AWAITING_QUOTE',
    roles: ['REPAIR_CENTER_STAFF'],
    guards: ['requiresOow'],
    emits: ['StatusChanged'],
    label: 'Prepare repair quote (OOW)',
  },
  {
    event: 'SEND_QUOTE',
    from: ['AWAITING_QUOTE'],
    to: 'QUOTE_SENT',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: z.object({
      lines: z
        .array(
          z.object({
            lineType: z.enum(['PART', 'LABOUR', 'OTHER']),
            description: z.string().min(2).max(300),
            qty: z.number().int().positive(),
            unitCents: z.number().int().nonnegative(),
          }),
        )
        .min(1),
      validDays: z.number().int().positive().max(90).default(14),
    }),
    notify: 'NOTE_03',
    emits: ['StatusChanged', 'QuoteSent'],
    label: 'Submit quote to customer',
  },
  {
    event: 'APPROVE_QUOTE',
    from: ['QUOTE_SENT'],
    to: 'QUOTE_APPROVED',
    roles: ['CX_AGENT', 'STORE_AGENT'],
    payload: z.object({ decisionChannel: z.enum(['IN_STORE', 'PHONE', 'EMAIL']) }),
    emits: ['StatusChanged', 'QuoteApproved'],
    label: 'Record customer approval',
  },
  {
    event: 'REJECT_QUOTE',
    from: ['QUOTE_SENT'],
    to: 'QUOTE_REJECTED',
    roles: ['CX_AGENT', 'STORE_AGENT'],
    payload: z.object({ decisionChannel: z.enum(['IN_STORE', 'PHONE', 'EMAIL']), reason: z.string().min(3).max(600) }),
    notify: 'NOTE_05',
    emits: ['StatusChanged', 'QuoteRejected'],
    label: 'Record customer rejection',
  },
  {
    event: 'RETURN_UNREPAIRED',
    from: ['QUOTE_REJECTED'],
    to: 'NOT_REPAIRED',
    roles: ['REPAIR_CENTER_STAFF', 'STORE_AGENT'],
    emits: ['StatusChanged'],
    label: 'Route device back (customer declined)',
  },
  // ── Exchange branch (flow B) — usually recommended by the service centre ──
  {
    event: 'PROPOSE_EXCHANGE',
    from: ['UNDER_DIAGNOSIS', 'UNDER_REPAIR', 'UNDER_TESTING', 'AT_SERVICE_CENTER', 'NOT_REPAIRED'],
    to: 'EXCHANGE_PROPOSED',
    roles: ['REPAIR_CENTER_STAFF'],
    payload: z.object({ justification: z.string().min(3).max(600), supplierRef: z.string().max(60).optional() }),
    emits: ['StatusChanged', 'ExchangeProposed'],
    label: 'Propose supplier exchange',
  },
  {
    event: 'APPROVE_EXCHANGE',
    from: ['EXCHANGE_PROPOSED'],
    to: 'EXCHANGE_APPROVED',
    roles: ['WAREHOUSE_MANAGER'],
    emits: ['StatusChanged', 'ExchangeApproved'],
    label: 'Approve exchange',
  },
  {
    event: 'COMPLETE_EXCHANGE',
    from: ['EXCHANGE_APPROVED'],
    to: 'EXCHANGE_COMPLETED',
    roles: ['WAREHOUSE_MANAGER', 'STORE_AGENT'],
    payload: z.object({
      newImei: z.string().regex(/^\d{15}$/),
      warrantyMode: z.enum(['INHERIT', 'FRESH']),
      supplierRef: z.string().max(60).optional(),
    }),
    notify: 'NOTE_04',
    emits: ['StatusChanged', 'ExchangeCompleted', 'StockMovementPosted'],
    label: 'Execute IMEI exchange',
  },
  // ── OBF replacement (flow E) — handled at shop level, no HO trip ──
  {
    event: 'COMPLETE_OBF_REPLACEMENT',
    from: ['REPAIR_CAPTURED'],
    to: 'EXCHANGE_COMPLETED',
    roles: ['WAREHOUSE_MANAGER', 'STORE_AGENT'],
    guards: ['requiresObf'],
    payload: z.object({
      newImei: z.string().regex(/^\d{15}$/),
      requisitionRef: z.string().max(60).optional(),
    }),
    notify: 'NOTE_06',
    emits: ['StatusChanged', 'ObfReplacementCompleted', 'StockMovementPosted'],
    label: 'Issue OBF replacement unit',
  },
  // ── Refund / credit note branch (flow C) ───────────────────
  {
    event: 'INITIATE_REFUND',
    from: ['NOT_REPAIRED', 'UNDER_TESTING', 'EXCHANGE_PROPOSED', 'AT_SERVICE_CENTER'],
    to: 'REFUND_INITIATED',
    roles: ['CX_AGENT', 'STORE_AGENT'],
    payload: z.object({ reason: z.string().min(3).max(600), amountCents: z.number().int().positive() }),
    emits: ['StatusChanged', 'RefundInitiated'],
    label: 'Initiate refund / credit note',
  },
  {
    event: 'ISSUE_CREDIT_NOTE',
    from: ['REFUND_INITIATED'],
    to: 'CREDIT_NOTE_ISSUED',
    roles: ['WAREHOUSE_MANAGER', 'CX_AGENT'],
    payload: z.object({
      scenario: z.enum(['INTERNAL', 'EXTERNAL']),
      posReturnRef: z.string().max(40).optional(),
      amountCents: z.number().int().positive(),
    }),
    notify: 'NOTE_04',
    emits: ['StatusChanged', 'CreditNoteIssued'],
    label: 'Issue credit note',
  },
];

export const TERMINAL_STATUS: RoStatus = 'REPAIR_CLOSED';

export function findTransition(event: string): TransitionDef | undefined {
  return TRANSITIONS.find((t) => t.event === event);
}

export type GuardFailure =
  | { code: 'RO_INVALID_TRANSITION'; detail: string }
  | { code: 'ROLE_FORBIDDEN'; detail: string }
  | { code: 'LOAN_BLOCKS_CLOSURE'; detail: string }
  | { code: 'PAYMENT_BLOCKS_CLOSURE'; detail: string };

/** Evaluate a transition without applying it. Pure — usable on FE and BE. */
export function evaluateTransition(
  current: RoStatus,
  event: string,
  roles: Role[],
  ctx: RoGuardContext,
): { ok: true; def: TransitionDef } | { ok: false; failure: GuardFailure } {
  const def = findTransition(event);
  if (!def || !def.from.includes(current)) {
    return {
      ok: false,
      failure: { code: 'RO_INVALID_TRANSITION', detail: `Event ${event} is not legal from ${current}` },
    };
  }
  const allowed = roles.includes('ADMIN') || def.roles.some((r) => roles.includes(r));
  if (!allowed) {
    return { ok: false, failure: { code: 'ROLE_FORBIDDEN', detail: `Roles ${roles.join(',')} cannot fire ${event}` } };
  }
  for (const g of def.guards ?? []) {
    if (g === 'requiresOow' && ctx.workflowType !== 'OOW') {
      return { ok: false, failure: { code: 'RO_INVALID_TRANSITION', detail: 'Quote flow applies to OOW orders only' } };
    }
    if (g === 'requiresObf' && ctx.workflowType !== 'OBF') {
      return { ok: false, failure: { code: 'RO_INVALID_TRANSITION', detail: 'OBF replacement applies to OBF orders only' } };
    }
    if (g === 'closureGuards') {
      if (ctx.loanActive) {
        return {
          ok: false,
          failure: { code: 'LOAN_BLOCKS_CLOSURE', detail: 'Closure blocked — loan device not returned' },
        };
      }
      if (ctx.workflowType === 'OOW' && ctx.paymentStatus === 'UNPAID') {
        return {
          ok: false,
          failure: { code: 'PAYMENT_BLOCKS_CLOSURE', detail: 'Closure blocked — OOW repair unpaid' },
        };
      }
    }
  }
  return { ok: true, def };
}

/** Allowed events for a role set in the current status (drives the UI Actions panel). */
export function allowedEvents(
  current: RoStatus,
  roles: Role[],
  ctx: RoGuardContext,
): { event: string; label: string; to: RoStatus; enabled: boolean; disabledReason?: string }[] {
  return TRANSITIONS.filter((t) => t.from.includes(current))
    .filter((t) => roles.includes('ADMIN') || t.roles.some((r) => roles.includes(r)))
    .map((t) => {
      const res = evaluateTransition(current, t.event, roles, ctx);
      return {
        event: t.event,
        label: t.label,
        to: t.to,
        enabled: res.ok,
        disabledReason: res.ok ? undefined : res.failure.detail,
      };
    });
}

/** XState v5 machine generated from the TRANSITIONS table (spec requirement). */
function buildStates(): Record<string, { on?: Record<string, string>; type?: 'final' }> {
  const states: Record<string, { on?: Record<string, string>; type?: 'final' }> = {};
  for (const t of TRANSITIONS) {
    for (const from of t.from) {
      states[from] ??= {};
      states[from].on ??= {};
      states[from].on![t.event] = t.to;
    }
    states[t.to] ??= {};
  }
  states[TERMINAL_STATUS] = { type: 'final' };
  return states;
}

export const repairMachine = createMachine({
  id: 'repair',
  initial: 'REPAIR_CAPTURED',
  states: buildStates(),
});
