# 03 — Data Model (SQL Server 2022)

Conventions: PKs are `BIGINT IDENTITY` surrogate keys named `<table>_id`; business keys (RO number, IMEI) get unique indexes; money in `INT` cents (MUR); timestamps `DATETIME2(3)` UTC named `*_at`; soft enums are `VARCHAR` codes constrained by CHECK + a `Ref_Code` lookup for labels; append-only tables have no UPDATE/DELETE in code and a DENY trigger in production. JSON detail columns use `NVARCHAR(MAX)` with `ISJSON` checks.

## Entity overview

```
Customer ──< Repair_Order >── Device_Master(read-mostly POS mirror)
                 │ ├──< Repair_Status_History (append-only)
                 │ ├──< Repair_Comments
                 │ ├──< Quote ──< Quote_Line
                 │ ├──< Exchange_Record
                 │ ├──< Credit_Note
                 │ ├──< Loan_Record >── Loan_Pool_Device
                 │ ├──< Document_Metadata (DMS refs)
                 │ ├──< Notification_Log (append-only)
                 │ └──< Stock_Ledger entries (append-only, also non-RO)
Supplier ──< Repair_Center ──< Repair_Order (assignment)
Stock_Requisition (OBF) · Dispatch_Manifest ──< Manifest_Line
App_User ──< User_Role · Audit_Event (append-only) · Event_Outbox
Sla_Policy · Holiday_Calendar · Notification_Template
```

## Core DDL

```sql
CREATE TABLE Customer (
  customer_id      BIGINT IDENTITY PRIMARY KEY,
  customer_type    VARCHAR(12) NOT NULL CHECK (customer_type IN ('INDIVIDUAL','CORPORATE')),
  clm_ref          VARCHAR(40) NULL,            -- Tecnotree CLM id
  full_name        NVARCHAR(160) NOT NULL,
  msisdn           VARCHAR(15) NULL,
  email            NVARCHAR(160) NULL,
  corporate_name   NVARCHAR(160) NULL,
  account_manager_email NVARCHAR(160) NULL,     -- CC target for corporate
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Customer_msisdn ON Customer(msisdn);

CREATE TABLE Device_Master (                    -- mirror of POS device data, read-mostly
  device_id        BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL,
  brand            NVARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  pos_invoice_no   VARCHAR(40) NULL,
  sale_date        DATE NULL,
  warranty_end     DATE NULL,
  supplier_id      BIGINT NULL REFERENCES Supplier(supplier_id),
  pos_synced_at    DATETIME2(3) NULL,
  CONSTRAINT UQ_Device_imei UNIQUE (imei)
);

CREATE TABLE Repair_Order (
  repair_order_id  BIGINT IDENTITY PRIMARY KEY,
  ro_number        VARCHAR(20) NOT NULL,        -- e.g. RO-2026-000123
  case_group_id    UNIQUEIDENTIFIER NULL,       -- groups multi-device drop-offs
  workflow_type    VARCHAR(12) NOT NULL CHECK (workflow_type IN
                   ('WARRANTY','OOW','OBF')),
  status           VARCHAR(30) NOT NULL,        -- machine-managed, see CHECK below
  customer_id      BIGINT NOT NULL REFERENCES Customer(customer_id),
  device_id        BIGINT NOT NULL REFERENCES Device_Master(device_id),
  current_imei     VARCHAR(15) NOT NULL,        -- changes on exchange
  store_id         BIGINT NOT NULL REFERENCES Store(store_id),
  repair_center_id BIGINT NULL REFERENCES Repair_Center(repair_center_id),
  fault_category   VARCHAR(40) NOT NULL,
  fault_description NVARCHAR(1000) NOT NULL,
  condition_json   NVARCHAR(MAX) NULL CHECK (condition_json IS NULL OR ISJSON(condition_json)=1),
  warranty_override BIT NOT NULL DEFAULT 0,
  override_reason  NVARCHAR(400) NULL,
  payment_status   VARCHAR(10) NULL CHECK (payment_status IN ('UNPAID','PAID','WAIVED')),
  loan_active      BIT NOT NULL DEFAULT 0,
  sla_due_at       DATETIME2(3) NULL,
  sla_state        VARCHAR(6) NOT NULL DEFAULT 'GREEN' CHECK (sla_state IN ('GREEN','AMBER','RED')),
  created_by       BIGINT NOT NULL REFERENCES App_User(app_user_id),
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
CREATE INDEX IX_RO_imei      ON Repair_Order(current_imei) INCLUDE (status, ro_number);
CREATE INDEX IX_RO_status    ON Repair_Order(status, sla_state, store_id);
CREATE INDEX IX_RO_customer  ON Repair_Order(customer_id);
CREATE INDEX IX_RO_center    ON Repair_Order(repair_center_id, status);

CREATE TABLE Repair_Status_History (            -- APPEND-ONLY
  history_id       BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  from_status      VARCHAR(30) NULL,
  to_status        VARCHAR(30) NOT NULL,
  event_name       VARCHAR(60) NOT NULL,        -- machine event that caused it
  actor_user_id    BIGINT NOT NULL REFERENCES App_User(app_user_id),
  actor_role       VARCHAR(30) NOT NULL,
  reason           NVARCHAR(600) NULL,
  metadata_json    NVARCHAR(MAX) NULL CHECK (metadata_json IS NULL OR ISJSON(metadata_json)=1),
  occurred_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_RSH_ro ON Repair_Status_History(repair_order_id, occurred_at);

CREATE TABLE Stock_Ledger (                     -- APPEND-ONLY, double-entry style
  ledger_id        BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL,
  movement_type    VARCHAR(30) NOT NULL CHECK (movement_type IN (
    'CUSTOMER_IN','CUSTOMER_OUT','DISPATCH_TO_CENTER','RETURN_FROM_CENTER',
    'EXCHANGE_NEW_OUT','EXCHANGE_OLD_FAULTY','OBF_REPLACEMENT_OUT','OBF_FAULTY_IN',
    'LOAN_OUT','LOAN_IN','SUPPLIER_RETURN_OUT','REQUISITION_TRANSFER','ADJUSTMENT')),
  from_location    VARCHAR(60) NOT NULL,        -- STORE:QB1, WAREHOUSE:MAIN, CENTER:RC1, CUSTOMER, SUPPLIER, POOL:LOAN, POOL:FAULTY...
  to_location      VARCHAR(60) NOT NULL,
  repair_order_id  BIGINT NULL REFERENCES Repair_Order(repair_order_id),
  reference        VARCHAR(60) NULL,            -- manifest no, requisition no, POS doc no
  actor_user_id    BIGINT NOT NULL,
  posted_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Ledger_imei ON Stock_Ledger(imei, posted_at);

CREATE TABLE Repair_Comments (
  comment_id       BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  author_user_id   BIGINT NOT NULL REFERENCES App_User(app_user_id),
  body             NVARCHAR(2000) NOT NULL,
  customer_visible BIT NOT NULL DEFAULT 0,      -- drives Note_03
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Quote (
  quote_id         BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  quote_number     VARCHAR(20) NOT NULL UNIQUE,
  total_cents      INT NOT NULL,
  valid_until      DATE NOT NULL,
  status           VARCHAR(10) NOT NULL CHECK (status IN ('DRAFT','SENT','APPROVED','REJECTED','EXPIRED')),
  decision_channel VARCHAR(20) NULL,            -- IN_STORE, PHONE, EMAIL
  decided_at       DATETIME2(3) NULL,
  pdf_document_id  BIGINT NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE TABLE Quote_Line (
  quote_line_id BIGINT IDENTITY PRIMARY KEY,
  quote_id      BIGINT NOT NULL REFERENCES Quote(quote_id),
  line_type     VARCHAR(8) NOT NULL CHECK (line_type IN ('PART','LABOUR','OTHER')),
  description   NVARCHAR(300) NOT NULL,
  qty           INT NOT NULL DEFAULT 1,
  unit_cents    INT NOT NULL
);

CREATE TABLE Exchange_Record (
  exchange_id      BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  old_imei         VARCHAR(15) NOT NULL,
  new_imei         VARCHAR(15) NOT NULL,
  supplier_ref     VARCHAR(60) NULL,
  warranty_mode    VARCHAR(12) NOT NULL CHECK (warranty_mode IN ('INHERIT','FRESH')),
  approved_by      BIGINT NOT NULL REFERENCES App_User(app_user_id),
  completed_at     DATETIME2(3) NULL
);

CREATE TABLE Credit_Note (
  credit_note_id   BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  cn_number        VARCHAR(24) NOT NULL UNIQUE,
  scenario         VARCHAR(10) NOT NULL CHECK (scenario IN ('INTERNAL','EXTERNAL')),
  pos_return_ref   VARCHAR(40) NULL,            -- internal scenario
  amount_cents     INT NOT NULL,
  approved_by      BIGINT NOT NULL,
  issued_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Loan_Pool_Device (
  loan_device_id   BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL UNIQUE,
  brand            NVARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  tier             VARCHAR(10) NOT NULL,        -- ENTRY/MID/FLAGSHIP
  pool_status      VARCHAR(14) NOT NULL CHECK (pool_status IN ('AVAILABLE','ON_LOAN','REFURB_CHECK','RETIRED'))
);
CREATE TABLE Loan_Record (
  loan_id          BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  loan_device_id   BIGINT NOT NULL REFERENCES Loan_Pool_Device(loan_device_id),
  issued_by        BIGINT NOT NULL,
  approved_by      BIGINT NOT NULL,             -- Warehouse Manager
  condition_out_json NVARCHAR(MAX) NULL,
  condition_in_json  NVARCHAR(MAX) NULL,
  undertaking_doc_id BIGINT NULL,
  issued_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  returned_at      DATETIME2(3) NULL,
  damage_noted     BIT NOT NULL DEFAULT 0
);

CREATE TABLE Stock_Requisition (                -- OBF parallel transfer
  requisition_id   BIGINT IDENTITY PRIMARY KEY,
  req_number       VARCHAR(20) NOT NULL UNIQUE,
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  from_location    VARCHAR(60) NOT NULL,
  to_location      VARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  status           VARCHAR(12) NOT NULL CHECK (status IN ('RAISED','APPROVED','IN_TRANSIT','RECEIVED','CANCELLED')),
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Dispatch_Manifest (
  manifest_id      BIGINT IDENTITY PRIMARY KEY,
  manifest_number  VARCHAR(20) NOT NULL UNIQUE,
  direction        VARCHAR(16) NOT NULL CHECK (direction IN ('TO_CENTER','FROM_CENTER','TO_SUPPLIER')),
  from_location    VARCHAR(60) NOT NULL,
  to_location      VARCHAR(60) NOT NULL,
  status           VARCHAR(12) NOT NULL CHECK (status IN ('OPEN','DISPATCHED','RECEIVED')),
  created_by       BIGINT NOT NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE TABLE Manifest_Line (
  manifest_line_id BIGINT IDENTITY PRIMARY KEY,
  manifest_id      BIGINT NOT NULL REFERENCES Dispatch_Manifest(manifest_id),
  repair_order_id  BIGINT NOT NULL REFERENCES Repair_Order(repair_order_id),
  imei             VARCHAR(15) NOT NULL
);

CREATE TABLE Document_Metadata (
  document_id      BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NULL REFERENCES Repair_Order(repair_order_id),
  dms_ref          VARCHAR(120) NOT NULL,       -- DMS pointer; binary lives in DMS
  doc_type         VARCHAR(30) NOT NULL,        -- PHOTO, RECEIPT, QUOTE_PDF, UNDERTAKING, ID_PROOF, CREDIT_NOTE_PDF
  file_name        NVARCHAR(255) NOT NULL,
  mime_type        VARCHAR(80) NOT NULL,
  uploaded_by      BIGINT NOT NULL,
  uploaded_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Notification_Log (                 -- APPEND-ONLY
  notification_id  BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NULL REFERENCES Repair_Order(repair_order_id),
  note_code        VARCHAR(10) NOT NULL,        -- NOTE_01..NOTE_06
  channel          VARCHAR(6) NOT NULL CHECK (channel IN ('SMS','EMAIL')),
  recipient        NVARCHAR(160) NOT NULL,      -- masked in logs, full here (role-gated)
  cc_recipient     NVARCHAR(160) NULL,
  template_version INT NOT NULL,
  body_hash        CHAR(64) NOT NULL,
  status           VARCHAR(10) NOT NULL CHECK (status IN ('QUEUED','SENT','FAILED','RETRYING')),
  gateway_msg_id   VARCHAR(80) NULL,
  error_detail     NVARCHAR(400) NULL,
  attempted_at     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Notification_Template (
  template_id      BIGINT IDENTITY PRIMARY KEY,
  note_code        VARCHAR(10) NOT NULL,
  audience         VARCHAR(10) NOT NULL CHECK (audience IN ('INDIVIDUAL','CORPORATE')),
  channel          VARCHAR(6) NOT NULL,
  language         CHAR(2) NOT NULL DEFAULT 'EN',
  version          INT NOT NULL,
  subject          NVARCHAR(200) NULL,
  body             NVARCHAR(MAX) NOT NULL,      -- {{placeholders}} validated on save
  active           BIT NOT NULL DEFAULT 1,
  CONSTRAINT UQ_Template UNIQUE (note_code, audience, channel, language, version)
);

CREATE TABLE App_User (
  app_user_id BIGINT IDENTITY PRIMARY KEY,
  username    VARCHAR(60) NOT NULL UNIQUE,
  full_name   NVARCHAR(160) NOT NULL,
  email       NVARCHAR(160) NOT NULL,
  password_hash VARCHAR(200) NOT NULL,          -- argon2id; swap to SSO later
  store_id    BIGINT NULL,
  repair_center_id BIGINT NULL,
  active      BIT NOT NULL DEFAULT 1
);
CREATE TABLE User_Role (
  app_user_id BIGINT NOT NULL REFERENCES App_User(app_user_id),
  role_code   VARCHAR(30) NOT NULL CHECK (role_code IN
    ('STORE_AGENT','CX_AGENT','WAREHOUSE_MANAGER','REPAIR_CENTER_STAFF','ADMIN','AUDITOR')),
  PRIMARY KEY (app_user_id, role_code)
);

CREATE TABLE Audit_Event (                      -- APPEND-ONLY
  audit_id    BIGINT IDENTITY PRIMARY KEY,
  actor_user_id BIGINT NOT NULL,
  action      VARCHAR(60) NOT NULL,             -- WARRANTY_OVERRIDE, TEMPLATE_EDIT, ROLE_GRANT...
  entity_type VARCHAR(40) NOT NULL,
  entity_id   BIGINT NOT NULL,
  before_json NVARCHAR(MAX) NULL,
  after_json  NVARCHAR(MAX) NULL,
  ip_address  VARCHAR(45) NULL,
  occurred_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE Event_Outbox (
  event_id    BIGINT IDENTITY PRIMARY KEY,
  event_uuid  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID(),
  event_type  VARCHAR(60) NOT NULL,
  payload_json NVARCHAR(MAX) NOT NULL,
  created_at  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  dispatched_at DATETIME2(3) NULL
);
CREATE INDEX IX_Outbox_pending ON Event_Outbox(dispatched_at) WHERE dispatched_at IS NULL;
```

Supporting masters: `Store`, `Supplier`, `Repair_Center`, `Sla_Policy(workflow_type, supplier_id NULL, target_business_days, amber_pct)`, `Holiday_Calendar(holiday_date, name)`, `Ref_Code(domain, code, label_en, label_fr, sort)`.

## Integrity notes for implementation

- RO number sequence: `SEQUENCE Seq_RO` formatted `RO-{yyyy}-{000000}`; same pattern for quotes (`QT-`), credit notes (`CN-`), requisitions (`RQ-`), manifests (`MF-`).
- Exchange completion = one transaction: update `Repair_Order.current_imei`, insert `Exchange_Record`, two `Stock_Ledger` rows, status history row, outbox events (`ExchangeCompleted`, `StockMovementPosted`). Wrapped in IMEI locks.
- Closure guard query: no open `Loan_Record` (returned_at NULL), payment_status satisfied for approved OOW, disposition recorded.
- Current stock location of any IMEI = latest `Stock_Ledger.to_location` (view `vw_Imei_Location`); pool counts derive from the same view — single source of truth, no denormalized stock table to drift.
