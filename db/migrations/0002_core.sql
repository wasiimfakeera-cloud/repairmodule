-- 0002: customer, device, repair order, history, comments, ledger
CREATE TABLE rms.Customer (
  customer_id      BIGINT IDENTITY PRIMARY KEY,
  customer_type    VARCHAR(12) NOT NULL CHECK (customer_type IN ('INDIVIDUAL','CORPORATE')),
  clm_ref          VARCHAR(40) NULL,
  full_name        NVARCHAR(160) NOT NULL,
  msisdn           VARCHAR(15) NULL,
  email            NVARCHAR(160) NULL,
  corporate_name   NVARCHAR(160) NULL,
  account_manager_email NVARCHAR(160) NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE INDEX IX_Customer_msisdn ON rms.Customer(msisdn);
GO

CREATE TABLE rms.Device_Master (
  device_id        BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL,
  brand            NVARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  pos_invoice_no   VARCHAR(40) NULL,
  sale_date        DATE NULL,
  warranty_end     DATE NULL,
  supplier_id      BIGINT NULL REFERENCES rms.Supplier(supplier_id),
  pos_synced_at    DATETIME2(3) NULL,
  CONSTRAINT UQ_Device_imei UNIQUE (imei)
);
GO

CREATE TABLE rms.Repair_Order (
  repair_order_id  BIGINT IDENTITY PRIMARY KEY,
  ro_number        VARCHAR(20) NOT NULL,
  case_group_id    UNIQUEIDENTIFIER NULL,
  workflow_type    VARCHAR(12) NOT NULL CHECK (workflow_type IN ('WARRANTY','OOW','OBF')),
  status           VARCHAR(30) NOT NULL,
  customer_id      BIGINT NOT NULL REFERENCES rms.Customer(customer_id),
  device_id        BIGINT NOT NULL REFERENCES rms.Device_Master(device_id),
  current_imei     VARCHAR(15) NOT NULL,
  store_id         BIGINT NOT NULL REFERENCES rms.Store(store_id),
  repair_center_id BIGINT NULL REFERENCES rms.Repair_Center(repair_center_id),
  fault_category   VARCHAR(40) NOT NULL,
  fault_description NVARCHAR(1000) NOT NULL,
  condition_json   NVARCHAR(MAX) NULL CHECK (condition_json IS NULL OR ISJSON(condition_json)=1),
  warranty_override BIT NOT NULL DEFAULT 0,
  override_reason  NVARCHAR(400) NULL,
  payment_status   VARCHAR(10) NULL CHECK (payment_status IN ('UNPAID','PAID','WAIVED')),
  loan_active      BIT NOT NULL DEFAULT 0,
  disposition      VARCHAR(30) NULL,
  sla_due_at       DATETIME2(3) NULL,
  sla_state        VARCHAR(6) NOT NULL DEFAULT 'GREEN' CHECK (sla_state IN ('GREEN','AMBER','RED')),
  created_by       BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  closed_at        DATETIME2(3) NULL,
  CONSTRAINT UQ_RO_number UNIQUE (ro_number),
  CONSTRAINT CK_RO_status CHECK (status IN (
    'REPAIR_CAPTURED','REPAIR_ACCEPTED','UNDER_REPAIR','UNDER_TESTING',
    'REPAIRED','NOT_REPAIRED','REPAIR_CLOSED',
    'AWAITING_QUOTE','QUOTE_SENT','QUOTE_APPROVED','QUOTE_REJECTED',
    'EXCHANGE_PROPOSED','EXCHANGE_APPROVED','EXCHANGE_COMPLETED',
    'REFUND_INITIATED','CREDIT_NOTE_ISSUED','AWAITING_CUSTOMER_PICKUP'))
);
GO
CREATE INDEX IX_RO_imei      ON rms.Repair_Order(current_imei) INCLUDE (status, ro_number);
CREATE INDEX IX_RO_status    ON rms.Repair_Order(status, sla_state, store_id);
CREATE INDEX IX_RO_customer  ON rms.Repair_Order(customer_id);
CREATE INDEX IX_RO_center    ON rms.Repair_Order(repair_center_id, status);
GO

CREATE TABLE rms.Repair_Status_History (        -- APPEND-ONLY
  history_id       BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  from_status      VARCHAR(30) NULL,
  to_status        VARCHAR(30) NOT NULL,
  event_name       VARCHAR(60) NOT NULL,
  actor_user_id    BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  actor_role       VARCHAR(30) NOT NULL,
  reason           NVARCHAR(600) NULL,
  metadata_json    NVARCHAR(MAX) NULL CHECK (metadata_json IS NULL OR ISJSON(metadata_json)=1),
  occurred_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE INDEX IX_RSH_ro ON rms.Repair_Status_History(repair_order_id, occurred_at);
GO

CREATE TABLE rms.Stock_Ledger (                 -- APPEND-ONLY, double-entry style
  ledger_id        BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL,
  movement_type    VARCHAR(30) NOT NULL CHECK (movement_type IN (
    'CUSTOMER_IN','CUSTOMER_OUT','DISPATCH_TO_CENTER','RETURN_FROM_CENTER',
    'EXCHANGE_NEW_OUT','EXCHANGE_OLD_FAULTY','OBF_REPLACEMENT_OUT','OBF_FAULTY_IN',
    'LOAN_OUT','LOAN_IN','SUPPLIER_RETURN_OUT','REQUISITION_TRANSFER','ADJUSTMENT')),
  from_location    VARCHAR(60) NOT NULL,
  to_location      VARCHAR(60) NOT NULL,
  repair_order_id  BIGINT NULL REFERENCES rms.Repair_Order(repair_order_id),
  reference        VARCHAR(60) NULL,
  actor_user_id    BIGINT NOT NULL,
  posted_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE INDEX IX_Ledger_imei ON rms.Stock_Ledger(imei, posted_at);
GO

CREATE TABLE rms.Repair_Comments (
  comment_id       BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  author_user_id   BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  body             NVARCHAR(2000) NOT NULL,
  customer_visible BIT NOT NULL DEFAULT 0,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
