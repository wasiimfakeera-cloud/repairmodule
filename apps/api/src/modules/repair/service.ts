import type {
  CreateRepairOrderInput,
  Role,
  RoStatus,
  TransitionRequest,
} from '@rms/shared';
import { evaluateTransition, allowedEvents, isValidImei } from '@rms/shared';
import { withImeiLock } from '../../cache.js';
import { withTransaction, getPool, sql } from '../../db/pool.js';
import { ApiError } from '../../middleware/error.js';
import type { AuthUser } from '../../middleware/auth.js';
import { getPosAdapter } from '../../adapters/index.js';
import * as repo from './repository.js';

/** Add business days skipping weekends + Mauritius holidays — PRD §4. */
async function addBusinessDays(start: Date, days: number): Promise<Date> {
  const pool = await getPool();
  const res = await pool.request().query('SELECT holiday_date FROM rms.Holiday_Calendar');
  const holidays = new Set(
    res.recordset.map((r: { holiday_date: Date }) => new Date(r.holiday_date).toISOString().slice(0, 10)),
  );
  const d = new Date(start);
  let remaining = days;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (holidays.has(d.toISOString().slice(0, 10))) continue;
    remaining--;
  }
  return d;
}

async function slaTargetDays(workflowType: string): Promise<number> {
  const pool = await getPool();
  const req = pool.request();
  req.input('wf', sql.VarChar(12), workflowType);
  const res = await req.query(
    'SELECT TOP 1 target_business_days FROM rms.Sla_Policy WHERE workflow_type = @wf AND supplier_id IS NULL',
  );
  return res.recordset[0]?.target_business_days ?? 10;
}

export async function createRepairOrder(
  input: CreateRepairOrderInput,
  user: AuthUser,
): Promise<{ repairOrderId: number; roNumber: string; status: RoStatus }> {
  if (!isValidImei(input.imei)) throw new ApiError(400, 'IMEI_INVALID', 'IMEI failed validation');

  return withImeiLock(input.imei, async () => {
    // Guard: one open RO per IMEI (CLAUDE.md rule 1 — one RO = one device)
    const pool = await getPool();
    const dupReq = pool.request();
    dupReq.input('imei', sql.VarChar(15), input.imei);
    const dup = await dupReq.query(
      `SELECT TOP 1 ro_number FROM rms.Repair_Order WHERE current_imei = @imei AND status <> 'REPAIR_CLOSED'`,
    );
    if (dup.recordset[0]) {
      throw new ApiError(409, 'RO_INVALID_TRANSITION', `An open repair order (${dup.recordset[0].ro_number}) already exists for this IMEI`);
    }

    const dueAt = await addBusinessDays(new Date(), await slaTargetDays(input.workflowType));

    return withTransaction(async (tx) => {
      const customerId = await repo.upsertCustomer(input.customer, tx);
      const deviceId = await repo.upsertDevice({ imei: input.imei, ...input.device }, tx);
      const roNumber = await repo.nextNumber('RO', tx);

      const req = tx.request();
      req.input('roNumber', sql.VarChar(20), roNumber);
      req.input('caseGroup', sql.UniqueIdentifier, input.caseGroupId ?? null);
      req.input('wf', sql.VarChar(12), input.workflowType);
      req.input('customer', sql.BigInt, customerId);
      req.input('device', sql.BigInt, deviceId);
      req.input('imei', sql.VarChar(15), input.imei);
      req.input('store', sql.BigInt, user.storeId ?? 1);
      req.input('faultCat', sql.VarChar(40), input.faultCategory);
      req.input('faultDesc', sql.NVarChar(1000), input.faultDescription);
      req.input('cond', sql.NVarChar(sql.MAX), JSON.stringify(input.condition));
      req.input('override', sql.Bit, input.warrantyOverride);
      req.input('overrideReason', sql.NVarChar(400), input.overrideReason ?? null);
      req.input('payment', sql.VarChar(10), input.workflowType === 'OOW' ? 'UNPAID' : null);
      req.input('due', sql.DateTime2, dueAt);
      req.input('createdBy', sql.BigInt, user.userId);
      // Enhancement 1/2: repair contact (notification channel) + device type / sales txn
      const contact = input.repairContact ?? {
        name: input.customer.fullName,
        msisdn: input.customer.msisdn,
        email: input.customer.email,
      };
      req.input('contactName', sql.NVarChar(160), contact.name ?? null);
      req.input('contactMsisdn', sql.VarChar(15), contact.msisdn ?? null);
      req.input('contactEmail', sql.NVarChar(160), contact.email ?? null);
      req.input('deviceType', sql.VarChar(16), input.deviceType ?? 'HANDSET');
      req.input('salesTxn', sql.VarChar(40), input.salesTxnNo ?? null);
      const res = await req.query(`
        INSERT INTO rms.Repair_Order
          (ro_number, case_group_id, workflow_type, status, customer_id, device_id, current_imei, store_id,
           fault_category, fault_description, condition_json, warranty_override, override_reason,
           payment_status, sla_due_at, created_by,
           repair_contact_name, repair_contact_msisdn, repair_contact_email, device_type, sales_txn_no)
        OUTPUT INSERTED.repair_order_id
        VALUES (@roNumber, @caseGroup, @wf, 'REPAIR_CAPTURED', @customer, @device, @imei, @store,
                @faultCat, @faultDesc, @cond, @override, @overrideReason, @payment, @due, @createdBy,
                @contactName, @contactMsisdn, @contactEmail, @deviceType, @salesTxn)`);
      const repairOrderId: number = res.recordset[0].repair_order_id;

      await repo.insertHistory(
        {
          repairOrderId,
          fromStatus: null,
          toStatus: 'REPAIR_CAPTURED',
          eventName: 'CAPTURE',
          actorUserId: user.userId,
          actorRole: user.roles[0] ?? 'STORE_AGENT',
          reason: input.warrantyOverride ? `Warranty override: ${input.overrideReason}` : null,
        },
        tx,
      );
      await repo.insertLedger(
        {
          imei: input.imei,
          movementType: 'CUSTOMER_IN',
          fromLocation: 'CUSTOMER',
          toLocation: `STORE:${user.storeId ?? 1}`,
          repairOrderId,
          reference: roNumber,
          actorUserId: user.userId,
        },
        tx,
      );
      await repo.insertOutbox(
        'RepairCaptured',
        { repairOrderId, roNumber, noteCode: input.workflowType === 'OBF' ? 'NOTE_06' : 'NOTE_01' },
        tx,
      );
      if (input.warrantyOverride) {
        await repo.insertOutbox('WarrantyOverridden', { repairOrderId, reason: input.overrideReason }, tx);
      }
      return { repairOrderId, roNumber, status: 'REPAIR_CAPTURED' as RoStatus };
    });
  });
}

export async function applyTransition(
  roId: number,
  body: TransitionRequest,
  user: AuthUser,
): Promise<{ status: RoStatus; allowed: ReturnType<typeof allowedEvents> }> {
  const ro = await repo.getRoById(roId);
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');

  const guardCtx = {
    workflowType: ro.workflow_type,
    loanActive: Boolean(ro.loan_active),
    paymentStatus: ro.payment_status,
    dispositionRecorded: Boolean(ro.disposition),
  };
  const evalRes = evaluateTransition(ro.status as RoStatus, body.event, user.roles as Role[], guardCtx);
  if (!evalRes.ok) {
    const status = evalRes.failure.code === 'ROLE_FORBIDDEN' ? 403 : 409;
    throw new ApiError(status, evalRes.failure.code, evalRes.failure.detail);
  }
  const def = evalRes.def;
  const payload = def.payload ? def.payload.parse(body.payload ?? {}) : (body.payload ?? {});

  const lockImeis: string[] = [ro.current_imei];
  if (def.event === 'COMPLETE_EXCHANGE' || def.event === 'COMPLETE_OBF_REPLACEMENT') {
    lockImeis.push(String((payload as { newImei: string }).newImei));
  }

  return withImeiLock(lockImeis, async () => {
    const newStatus = await withTransaction(async (tx) => {
      // Status write happens only here, driven by the machine — CLAUDE.md rule 2
      const upd = tx.request();
      upd.input('id', sql.BigInt, roId);
      upd.input('from', sql.VarChar(30), ro.status);
      upd.input('to', sql.VarChar(30), def.to);
      const updRes = await upd.query(`
        UPDATE rms.Repair_Order SET status = @to,
          closed_at = CASE WHEN @to = 'REPAIR_CLOSED' THEN SYSUTCDATETIME() ELSE closed_at END
        WHERE repair_order_id = @id AND status = @from`);
      if (updRes.rowsAffected[0] !== 1) {
        throw new ApiError(409, 'RO_INVALID_TRANSITION', 'Repair order changed concurrently — reload and retry');
      }

      await repo.insertHistory(
        {
          repairOrderId: roId,
          fromStatus: ro.status,
          toStatus: def.to,
          eventName: def.event,
          actorUserId: user.userId,
          actorRole: user.roles[0] ?? 'ADMIN',
          reason: body.reason ?? null,
          metadata: body.payload,
        },
        tx,
      );

      await applySideEffects(def.event, ro, payload as Record<string, unknown>, user, tx);

      for (const evt of def.emits) {
        await repo.insertOutbox(evt, {
          repairOrderId: roId,
          roNumber: ro.ro_number,
          event: def.event,
          from: ro.status,
          to: def.to,
          // Attach the customer note to the canonical StatusChanged event only, so a
          // transition that emits several events sends the customer message just once.
          noteCode: evt === 'StatusChanged' ? (def.notify ?? null) : null,
          actorUserId: user.userId,
        }, tx);
      }
      return def.to;
    });

    return {
      status: newStatus,
      allowed: allowedEvents(newStatus, user.roles as Role[], { ...guardCtx }),
    };
  });
}

/** Event-specific atomic side effects (exchange swap, quote insert, credit note, closure ledger). */
async function applySideEffects(
  event: string,
  ro: repo.RoRow,
  payload: Record<string, unknown>,
  user: AuthUser,
  tx: import('mssql').Transaction,
): Promise<void> {
  if (event === 'DISPATCH_TO_HO') {
    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'DISPATCH_TO_HQ',
        fromLocation: `STORE:${ro.store_id}`,
        toLocation: 'HQ:MAIN',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'RETURN_TO_SHOWROOM') {
    // Repaired unit leaves HQ back to the showroom that logged the request.
    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'DISPATCH_TO_STORE',
        fromLocation: 'HQ:MAIN',
        toLocation: `STORE:${ro.store_id}`,
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'REFER_TO_SERVICE_CENTER') {
    // bind the chosen external service centre to the RO
    const req = tx.request();
    req.input('id', sql.BigInt, ro.repair_order_id);
    req.input('sc', sql.BigInt, Number(payload.serviceCenterId));
    const upd = await req.query(`
      UPDATE ro SET repair_center_id = rc.repair_center_id
      FROM rms.Repair_Order ro
      JOIN rms.Repair_Center rc ON rc.repair_center_id = @sc AND rc.active = 1
      WHERE ro.repair_order_id = @id`);
    if (upd.rowsAffected[0] !== 1) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Unknown or inactive service centre');
    }
  }

  if (event === 'SEND_TO_SERVICE_CENTER') {
    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'DISPATCH_TO_CENTER',
        fromLocation: 'HQ:MAIN',
        toLocation: `CENTER:${ro.repair_center_id ?? 1}`,
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'RECEIVE_REPAIRED_FROM_SC' || event === 'RECEIVE_UNREPAIRED_FROM_SC') {
    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'RETURN_FROM_CENTER',
        fromLocation: `CENTER:${ro.repair_center_id ?? 1}`,
        toLocation: 'HQ:MAIN',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'SEND_QUOTE') {
    const lines = payload.lines as { lineType: string; description: string; qty: number; unitCents: number }[];
    const validDays = (payload.validDays as number) ?? 14;
    const total = lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
    const quoteNumber = await repo.nextNumber('QT', tx);
    const validUntil = new Date();
    validUntil.setUTCDate(validUntil.getUTCDate() + validDays);
    const req = tx.request();
    req.input('ro', sql.BigInt, ro.repair_order_id);
    req.input('qn', sql.VarChar(20), quoteNumber);
    req.input('total', sql.Int, total);
    req.input('valid', sql.Date, validUntil);
    const res = await req.query(`
      INSERT INTO rms.Quote (repair_order_id, quote_number, total_cents, valid_until, status)
      OUTPUT INSERTED.quote_id VALUES (@ro, @qn, @total, @valid, 'SENT')`);
    const quoteId: number = res.recordset[0].quote_id;
    for (const l of lines) {
      const lr = tx.request();
      lr.input('q', sql.BigInt, quoteId);
      lr.input('lt', sql.VarChar(8), l.lineType);
      lr.input('desc', sql.NVarChar(300), l.description);
      lr.input('qty', sql.Int, l.qty);
      lr.input('unit', sql.Int, l.unitCents);
      await lr.query('INSERT INTO rms.Quote_Line (quote_id, line_type, description, qty, unit_cents) VALUES (@q, @lt, @desc, @qty, @unit)');
    }
  }

  if (event === 'APPROVE_QUOTE' || event === 'REJECT_QUOTE') {
    const req = tx.request();
    req.input('ro', sql.BigInt, ro.repair_order_id);
    req.input('st', sql.VarChar(10), event === 'APPROVE_QUOTE' ? 'APPROVED' : 'REJECTED');
    req.input('ch', sql.VarChar(20), String(payload.decisionChannel ?? 'IN_STORE'));
    await req.query(`
      UPDATE rms.Quote SET status = @st, decision_channel = @ch, decided_at = SYSUTCDATETIME()
      WHERE quote_id = (SELECT MAX(quote_id) FROM rms.Quote WHERE repair_order_id = @ro AND status = 'SENT')`);
  }

  if (event === 'COMPLETE_EXCHANGE') {
    const newImei = String(payload.newImei);
    if (!isValidImei(newImei)) throw new ApiError(400, 'IMEI_INVALID', 'New IMEI must be 14–16 digits');
    const pos = getPosAdapter();
    const known = await pos.lookupDeviceByIMEI(newImei);
    if (!known) throw new ApiError(400, 'IMEI_INVALID', 'New IMEI not found in POS exchange stock pool');

    // Atomic swap — CLAUDE.md rule 4
    const req = tx.request();
    req.input('id', sql.BigInt, ro.repair_order_id);
    req.input('newImei', sql.VarChar(15), newImei);
    await req.query('UPDATE rms.Repair_Order SET current_imei = @newImei WHERE repair_order_id = @id');

    const xr = tx.request();
    xr.input('ro', sql.BigInt, ro.repair_order_id);
    xr.input('old', sql.VarChar(15), ro.current_imei);
    xr.input('new', sql.VarChar(15), newImei);
    xr.input('ref', sql.VarChar(60), (payload.supplierRef as string) ?? null);
    xr.input('wm', sql.VarChar(12), String(payload.warrantyMode ?? 'INHERIT'));
    xr.input('by', sql.BigInt, user.userId);
    await xr.query(`
      INSERT INTO rms.Exchange_Record (repair_order_id, old_imei, new_imei, supplier_ref, warranty_mode, approved_by, completed_at)
      VALUES (@ro, @old, @new, @ref, @wm, @by, SYSUTCDATETIME())`);

    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'EXCHANGE_OLD_FAULTY',
        fromLocation: 'CUSTOMER',
        toLocation: 'POOL:FAULTY',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
    await repo.insertLedger(
      {
        imei: newImei,
        movementType: 'EXCHANGE_NEW_OUT',
        fromLocation: 'POOL:EXCHANGE',
        toLocation: 'CUSTOMER',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'COMPLETE_OBF_REPLACEMENT') {
    const newImei = String(payload.newImei);
    if (!isValidImei(newImei)) throw new ApiError(400, 'IMEI_INVALID', 'New IMEI must be 14–16 digits');

    const req = tx.request();
    req.input('id', sql.BigInt, ro.repair_order_id);
    req.input('newImei', sql.VarChar(15), newImei);
    await req.query('UPDATE rms.Repair_Order SET current_imei = @newImei WHERE repair_order_id = @id');

    const xr = tx.request();
    xr.input('ro', sql.BigInt, ro.repair_order_id);
    xr.input('old', sql.VarChar(15), ro.current_imei);
    xr.input('new', sql.VarChar(15), newImei);
    xr.input('ref', sql.VarChar(60), (payload.requisitionRef as string) ?? null);
    xr.input('by', sql.BigInt, user.userId);
    await xr.query(`
      INSERT INTO rms.Exchange_Record (repair_order_id, old_imei, new_imei, supplier_ref, warranty_mode, approved_by, completed_at)
      VALUES (@ro, @old, @new, @ref, 'FRESH', @by, SYSUTCDATETIME())`);

    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'OBF_FAULTY_IN',
        fromLocation: 'CUSTOMER',
        toLocation: 'POOL:OBF_FAULTY',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
    await repo.insertLedger(
      {
        imei: newImei,
        movementType: 'OBF_REPLACEMENT_OUT',
        fromLocation: `STORE:${ro.store_id}`,
        toLocation: 'CUSTOMER',
        repairOrderId: ro.repair_order_id,
        reference: ro.ro_number,
        actorUserId: user.userId,
      },
      tx,
    );
  }

  if (event === 'ISSUE_CREDIT_NOTE') {
    const cnNumber = await repo.nextNumber('CN', tx);
    const scenario = String(payload.scenario ?? 'EXTERNAL');
    let posRef: string | null = (payload.posReturnRef as string) ?? null;
    if (scenario === 'INTERNAL' && !posRef) {
      const pos = getPosAdapter();
      const ret = await pos.createSalesReturn({
        invoiceNo: 'UNKNOWN',
        imei: ro.current_imei,
        amountCents: Number(payload.amountCents),
      });
      posRef = ret.creditNoteRef;
    }
    const req = tx.request();
    req.input('ro', sql.BigInt, ro.repair_order_id);
    req.input('cn', sql.VarChar(24), cnNumber);
    req.input('sc', sql.VarChar(10), scenario);
    req.input('ref', sql.VarChar(40), posRef);
    req.input('amt', sql.Int, Number(payload.amountCents));
    req.input('by', sql.BigInt, user.userId);
    await req.query(`
      INSERT INTO rms.Credit_Note (repair_order_id, cn_number, scenario, pos_return_ref, amount_cents, approved_by)
      VALUES (@ro, @cn, @sc, @ref, @amt, @by)`);
  }

  if (event === 'CLOSE_REPAIR') {
    const disposition = String(payload.disposition ?? 'RETURNED_TO_CUSTOMER');
    const req = tx.request();
    req.input('id', sql.BigInt, ro.repair_order_id);
    req.input('disp', sql.VarChar(30), disposition);
    await req.query('UPDATE rms.Repair_Order SET disposition = @disp WHERE repair_order_id = @id');
    // Determine where the unit is collected from: if it was routed back to the
    // originating showroom (collection route 2), it leaves the store; else from HQ.
    const locReq = tx.request();
    locReq.input('id', sql.BigInt, ro.repair_order_id);
    const locRes = await locReq.query(
      `SELECT TOP 1 1 AS atStore FROM rms.Stock_Ledger
       WHERE repair_order_id = @id AND movement_type = 'DISPATCH_TO_STORE'`,
    );
    const fromLocation = locRes.recordset[0] ? `STORE:${ro.store_id}` : 'HQ:MAIN';
    await repo.insertLedger(
      {
        imei: ro.current_imei,
        movementType: 'CUSTOMER_OUT',
        fromLocation,
        toLocation: disposition === 'RETAINED_FAULTY' ? 'POOL:FAULTY' : 'CUSTOMER',
        repairOrderId: ro.repair_order_id,
        actorUserId: user.userId,
      },
      tx,
    );
  }
}

export async function getDetail(roId: number, user: AuthUser): Promise<Record<string, unknown>> {
  const ro = await repo.getRoById(roId);
  if (!ro) throw new ApiError(404, 'RO_NOT_FOUND', 'Repair order not found');
  const [history, comments, notifications, ledger, flows] = await Promise.all([
    repo.getHistory(roId),
    repo.getComments(roId),
    repo.getNotifications(roId),
    repo.getLedger(roId),
    repo.getFlows(roId),
  ]);
  const allowed = allowedEvents(ro.status as RoStatus, user.roles as Role[], {
    workflowType: ro.workflow_type,
    loanActive: Boolean(ro.loan_active),
    paymentStatus: ro.payment_status,
    dispositionRecorded: Boolean(ro.disposition),
  });
  return { ...ro, history, comments, notifications, ledger, ...flows, allowedEvents: allowed };
}
