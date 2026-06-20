import { describe, expect, it } from 'vitest';
import { allowedEvents, evaluateTransition, repairMachine, TRANSITIONS } from '../machines/repairMachine.js';
import type { RoGuardContext } from '../machines/repairMachine.js';
import { isValidImei, makeImei, maskMsisdn } from '../imei.js';
import { RO_STATUSES } from '../enums.js';

const base: RoGuardContext = {
  workflowType: 'WARRANTY',
  loanActive: false,
  paymentStatus: null,
  dispositionRecorded: true,
};

describe('repair machine — every transition', () => {
  for (const t of TRANSITIONS) {
    for (const from of t.from) {
      it(`${t.event}: ${from} → ${t.to} allowed for ${t.roles[0]}`, () => {
        const ctx: RoGuardContext = t.guards?.includes('requiresOow')
          ? { ...base, workflowType: 'OOW' }
          : t.guards?.includes('requiresObf')
            ? { ...base, workflowType: 'OBF' }
            : base;
        const res = evaluateTransition(from, t.event, [t.roles[0]!], ctx);
        expect(res.ok).toBe(true);
      });
    }
  }

  it('rejects illegal transition', () => {
    const res = evaluateTransition('REPAIR_CAPTURED', 'MARK_REPAIRED', ['ADMIN'], base);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.failure.code).toBe('RO_INVALID_TRANSITION');
  });

  it('rejects wrong role', () => {
    const res = evaluateTransition('REPAIR_CAPTURED', 'DISPATCH_TO_HO', ['AUDITOR'], base);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.failure.code).toBe('ROLE_FORBIDDEN');
  });

  it('ADMIN can fire any legal transition', () => {
    const res = evaluateTransition('REPAIR_CAPTURED', 'DISPATCH_TO_HO', ['ADMIN'], base);
    expect(res.ok).toBe(true);
  });

  it('HO can choose in-house repair or service-centre referral from diagnosis', () => {
    const inHouse = evaluateTransition('UNDER_DIAGNOSIS', 'REPAIR_IN_HOUSE', ['REPAIR_CENTER_STAFF'], base);
    const refer = evaluateTransition('UNDER_DIAGNOSIS', 'REFER_TO_SERVICE_CENTER', ['REPAIR_CENTER_STAFF'], base);
    expect(inHouse.ok).toBe(true);
    expect(refer.ok).toBe(true);
  });

  it('service-centre outcome routes to QC or not-repaired', () => {
    expect(evaluateTransition('AT_SERVICE_CENTER', 'RECEIVE_REPAIRED_FROM_SC', ['REPAIR_CENTER_STAFF'], base).ok).toBe(true);
    expect(evaluateTransition('AT_SERVICE_CENTER', 'RECEIVE_UNREPAIRED_FROM_SC', ['REPAIR_CENTER_STAFF'], base).ok).toBe(true);
    expect(evaluateTransition('AT_SERVICE_CENTER', 'PROPOSE_EXCHANGE', ['REPAIR_CENTER_STAFF'], base).ok).toBe(true);
  });

  it('store agent cannot perform HO diagnosis steps', () => {
    const res = evaluateTransition('HO_RECEIVED', 'START_DIAGNOSIS', ['STORE_AGENT'], base);
    expect(res.ok).toBe(false);
  });

  it('closure blocked by active loan', () => {
    const res = evaluateTransition('AWAITING_CUSTOMER_PICKUP', 'CLOSE_REPAIR', ['STORE_AGENT'], {
      ...base,
      loanActive: true,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.failure.code).toBe('LOAN_BLOCKS_CLOSURE');
  });

  it('closure blocked by unpaid OOW', () => {
    const res = evaluateTransition('AWAITING_CUSTOMER_PICKUP', 'CLOSE_REPAIR', ['STORE_AGENT'], {
      ...base,
      workflowType: 'OOW',
      paymentStatus: 'UNPAID',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.failure.code).toBe('PAYMENT_BLOCKS_CLOSURE');
  });

  it('quote flow rejected for WARRANTY orders', () => {
    const res = evaluateTransition('UNDER_DIAGNOSIS', 'REQUEST_QUOTE', ['REPAIR_CENTER_STAFF'], base);
    expect(res.ok).toBe(false);
  });

  it('allowedEvents exposes disabled closure with reason', () => {
    const evts = allowedEvents('AWAITING_CUSTOMER_PICKUP', ['STORE_AGENT'], { ...base, loanActive: true });
    const close = evts.find((e) => e.event === 'CLOSE_REPAIR');
    expect(close?.enabled).toBe(false);
    expect(close?.disabledReason).toContain('loan');
  });

  it('xstate machine covers all canonical statuses', () => {
    const ids = Object.keys(repairMachine.config.states ?? {});
    for (const s of RO_STATUSES) expect(ids).toContain(s);
  });
});

describe('imei', () => {
  it('accepts digit IMEIs without a checksum', () => {
    const imei = makeImei('35420911234567');
    expect(isValidImei(imei)).toBe(true);
    // Checksum no longer enforced — any 14–16 digit string is accepted.
    expect(isValidImei('123456789012345')).toBe(true);
    expect(isValidImei('abc')).toBe(false);
    expect(isValidImei('123')).toBe(false);
  });
  it('masks msisdn', () => {
    expect(maskMsisdn('23052971234')).toBe('230****1234');
  });
});
