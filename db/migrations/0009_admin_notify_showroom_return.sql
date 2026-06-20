-- 0009: admin/showroom operational notifications + return-to-showroom collection route.
--   * Store.contact_email     — showroom inbox for return notifications
--   * App_User.phone          — admin SMS channel (email always available)
--   * new lifecycle statuses  — DISPATCHED_TO_SHOWROOM, AT_SHOWROOM
--   * new ledger movement      — DISPATCH_TO_STORE (HQ -> originating showroom)
-- Forward-only; existing rows untouched. Demo data backfilled so already-seeded
-- UAT databases gain a showroom email + an admin phone without a re-seed.

-- ── New columns ───────────────────────────────────────────────
IF COL_LENGTH('rms.Store', 'contact_email') IS NULL
  ALTER TABLE rms.Store ADD contact_email NVARCHAR(160) NULL;
GO
IF COL_LENGTH('rms.App_User', 'phone') IS NULL
  ALTER TABLE rms.App_User ADD phone VARCHAR(20) NULL;
GO

-- ── Backfill demo data (synthetic only) ───────────────────────
UPDATE rms.Store SET contact_email = LOWER(code) + '.store@emtel.example'
WHERE contact_email IS NULL;
GO
UPDATE u SET u.phone = '23052990000'
FROM rms.App_User u
JOIN rms.User_Role r ON r.app_user_id = u.app_user_id AND r.role_code = 'ADMIN'
WHERE u.phone IS NULL;
GO

-- ── Lifecycle status CHECK — add the two showroom-return statuses ──
ALTER TABLE rms.Repair_Order DROP CONSTRAINT CK_RO_status;
GO
ALTER TABLE rms.Repair_Order ADD CONSTRAINT CK_RO_status CHECK (status IN (
  'REPAIR_CAPTURED','DISPATCHED_TO_HO','HO_RECEIVED','UNDER_DIAGNOSIS',
  'UNDER_REPAIR','REFERRED_TO_SC','AT_SERVICE_CENTER','UNDER_TESTING',
  'REPAIRED','NOT_REPAIRED','DISPATCHED_TO_SHOWROOM','AT_SHOWROOM','REPAIR_CLOSED',
  'AWAITING_QUOTE','QUOTE_SENT','QUOTE_APPROVED','QUOTE_REJECTED',
  'EXCHANGE_PROPOSED','EXCHANGE_APPROVED','EXCHANGE_COMPLETED',
  'REFUND_INITIATED','CREDIT_NOTE_ISSUED','AWAITING_CUSTOMER_PICKUP',
  'REPAIR_ACCEPTED'));
GO

-- ── Stock_Ledger movement CHECK — add DISPATCH_TO_STORE ───────
DECLARE @ck NVARCHAR(200);
SELECT @ck = name FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID('rms.Stock_Ledger') AND definition LIKE '%movement_type%';
IF @ck IS NOT NULL EXEC('ALTER TABLE rms.Stock_Ledger DROP CONSTRAINT [' + @ck + ']');
GO
ALTER TABLE rms.Stock_Ledger ADD CONSTRAINT CK_Ledger_movement CHECK (movement_type IN (
  'CUSTOMER_IN','CUSTOMER_OUT','DISPATCH_TO_HQ','HQ_RECEIVE','DISPATCH_TO_STORE',
  'DISPATCH_TO_CENTER','RETURN_FROM_CENTER',
  'EXCHANGE_NEW_OUT','EXCHANGE_OLD_FAULTY','OBF_REPLACEMENT_OUT','OBF_FAULTY_IN',
  'LOAN_OUT','LOAN_IN','SUPPLIER_RETURN_OUT','REQUISITION_TRANSFER','ADJUSTMENT'));
GO
