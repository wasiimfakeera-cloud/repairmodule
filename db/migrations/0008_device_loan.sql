-- 0008: POS-backed device loans (On Loan module).
-- Eligible loaner devices are read live from Oracle POS (location CUSOPSL); the
-- repair module owns the allocation state here so a device cannot be loaned twice
-- until released. The unique filtered index enforces one ACTIVE loan per device.

CREATE TABLE rms.Device_Loan (
  device_loan_id   BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(20) NOT NULL,            -- IMEI or serial (POS identifier)
  product_name     NVARCHAR(200) NULL,              -- snapshot from POS at allocation
  product_code     VARCHAR(40) NULL,
  item_category    NVARCHAR(120) NULL,
  location_code    VARCHAR(40) NULL,
  location_name    NVARCHAR(120) NULL,
  cost_price_n     BIGINT NULL,
  borrower_name    NVARCHAR(160) NOT NULL,
  borrower_msisdn  VARCHAR(15) NULL,
  borrower_email   NVARCHAR(160) NULL,
  repair_order_id  BIGINT NULL REFERENCES rms.Repair_Order(repair_order_id),
  reason           NVARCHAR(400) NULL,
  condition_out    NVARCHAR(MAX) NULL,
  condition_in     NVARCHAR(MAX) NULL,
  expected_return_at DATETIME2(3) NULL,
  issued_by        BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  issued_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  returned_by      BIGINT NULL,
  returned_at      DATETIME2(3) NULL,
  damage_noted     BIT NOT NULL DEFAULT 0,
  status           VARCHAR(12) NOT NULL DEFAULT 'ON_LOAN' CHECK (status IN ('ON_LOAN','RETURNED'))
);
GO
-- one active loan per device (allows many historical RETURNED rows)
CREATE UNIQUE INDEX UX_DeviceLoan_active ON rms.Device_Loan(imei) WHERE status = 'ON_LOAN';
CREATE INDEX IX_DeviceLoan_status ON rms.Device_Loan(status, issued_at);
CREATE INDEX IX_DeviceLoan_imei ON rms.Device_Loan(imei);
GO
