-- 0006: revised Head Office flow — new lifecycle statuses + HQ stock movement types.
-- Shop dispatches to HO; HO diagnoses; minor repairs in-house, else referral to an
-- external service centre (Repair_Center now models external service centres).
-- Old statuses remain valid so existing rows are untouched (forward-only).

ALTER TABLE rms.Repair_Order DROP CONSTRAINT CK_RO_status;
GO
ALTER TABLE rms.Repair_Order ADD CONSTRAINT CK_RO_status CHECK (status IN (
  'REPAIR_CAPTURED','DISPATCHED_TO_HO','HO_RECEIVED','UNDER_DIAGNOSIS',
  'UNDER_REPAIR','REFERRED_TO_SC','AT_SERVICE_CENTER','UNDER_TESTING',
  'REPAIRED','NOT_REPAIRED','REPAIR_CLOSED',
  'AWAITING_QUOTE','QUOTE_SENT','QUOTE_APPROVED','QUOTE_REJECTED',
  'EXCHANGE_PROPOSED','EXCHANGE_APPROVED','EXCHANGE_COMPLETED',
  'REFUND_INITIATED','CREDIT_NOTE_ISSUED','AWAITING_CUSTOMER_PICKUP',
  'REPAIR_ACCEPTED'));
GO

-- Stock_Ledger movement_type CHECK is unnamed — drop it dynamically, re-add with HQ types.
DECLARE @ck NVARCHAR(200);
SELECT @ck = name FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID('rms.Stock_Ledger') AND definition LIKE '%movement_type%';
IF @ck IS NOT NULL EXEC('ALTER TABLE rms.Stock_Ledger DROP CONSTRAINT [' + @ck + ']');
GO
ALTER TABLE rms.Stock_Ledger ADD CONSTRAINT CK_Ledger_movement CHECK (movement_type IN (
  'CUSTOMER_IN','CUSTOMER_OUT','DISPATCH_TO_HQ','HQ_RECEIVE',
  'DISPATCH_TO_CENTER','RETURN_FROM_CENTER',
  'EXCHANGE_NEW_OUT','EXCHANGE_OLD_FAULTY','OBF_REPLACEMENT_OUT','OBF_FAULTY_IN',
  'LOAN_OUT','LOAN_IN','SUPPLIER_RETURN_OUT','REQUISITION_TRANSFER','ADJUSTMENT'));
GO
