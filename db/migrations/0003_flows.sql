-- 0003: quote, exchange, credit note, loan, requisition, manifest, documents
CREATE TABLE rms.Quote (
  quote_id         BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  quote_number     VARCHAR(20) NOT NULL UNIQUE,
  total_cents      INT NOT NULL,
  valid_until      DATE NOT NULL,
  status           VARCHAR(10) NOT NULL CHECK (status IN ('DRAFT','SENT','APPROVED','REJECTED','EXPIRED')),
  decision_channel VARCHAR(20) NULL,
  decided_at       DATETIME2(3) NULL,
  pdf_document_id  BIGINT NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE rms.Quote_Line (
  quote_line_id BIGINT IDENTITY PRIMARY KEY,
  quote_id      BIGINT NOT NULL REFERENCES rms.Quote(quote_id),
  line_type     VARCHAR(8) NOT NULL CHECK (line_type IN ('PART','LABOUR','OTHER')),
  description   NVARCHAR(300) NOT NULL,
  qty           INT NOT NULL DEFAULT 1,
  unit_cents    INT NOT NULL
);
GO

CREATE TABLE rms.Exchange_Record (
  exchange_id      BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  old_imei         VARCHAR(15) NOT NULL,
  new_imei         VARCHAR(15) NOT NULL,
  supplier_ref     VARCHAR(60) NULL,
  warranty_mode    VARCHAR(12) NOT NULL CHECK (warranty_mode IN ('INHERIT','FRESH')),
  approved_by      BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  completed_at     DATETIME2(3) NULL
);
GO

CREATE TABLE rms.Credit_Note (
  credit_note_id   BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  cn_number        VARCHAR(24) NOT NULL UNIQUE,
  scenario         VARCHAR(10) NOT NULL CHECK (scenario IN ('INTERNAL','EXTERNAL')),
  pos_return_ref   VARCHAR(40) NULL,
  amount_cents     INT NOT NULL,
  approved_by      BIGINT NOT NULL,
  issued_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE rms.Loan_Pool_Device (
  loan_device_id   BIGINT IDENTITY PRIMARY KEY,
  imei             VARCHAR(15) NOT NULL UNIQUE,
  brand            NVARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  tier             VARCHAR(10) NOT NULL,
  pool_status      VARCHAR(14) NOT NULL CHECK (pool_status IN ('AVAILABLE','ON_LOAN','REFURB_CHECK','RETIRED'))
);
GO
CREATE TABLE rms.Loan_Record (
  loan_id          BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  loan_device_id   BIGINT NOT NULL REFERENCES rms.Loan_Pool_Device(loan_device_id),
  issued_by        BIGINT NOT NULL,
  approved_by      BIGINT NOT NULL,
  condition_out_json NVARCHAR(MAX) NULL,
  condition_in_json  NVARCHAR(MAX) NULL,
  undertaking_doc_id BIGINT NULL,
  issued_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  returned_at      DATETIME2(3) NULL,
  damage_noted     BIT NOT NULL DEFAULT 0
);
GO

CREATE TABLE rms.Stock_Requisition (
  requisition_id   BIGINT IDENTITY PRIMARY KEY,
  req_number       VARCHAR(20) NOT NULL UNIQUE,
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  from_location    VARCHAR(60) NOT NULL,
  to_location      VARCHAR(60) NOT NULL,
  model            NVARCHAR(120) NOT NULL,
  status           VARCHAR(12) NOT NULL CHECK (status IN ('RAISED','APPROVED','IN_TRANSIT','RECEIVED','CANCELLED')),
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE rms.Dispatch_Manifest (
  manifest_id      BIGINT IDENTITY PRIMARY KEY,
  manifest_number  VARCHAR(20) NOT NULL UNIQUE,
  direction        VARCHAR(16) NOT NULL CHECK (direction IN ('TO_CENTER','FROM_CENTER','TO_SUPPLIER')),
  from_location    VARCHAR(60) NOT NULL,
  to_location      VARCHAR(60) NOT NULL,
  status           VARCHAR(12) NOT NULL CHECK (status IN ('OPEN','DISPATCHED','RECEIVED')),
  created_by       BIGINT NOT NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE rms.Manifest_Line (
  manifest_line_id BIGINT IDENTITY PRIMARY KEY,
  manifest_id      BIGINT NOT NULL REFERENCES rms.Dispatch_Manifest(manifest_id),
  repair_order_id  BIGINT NOT NULL REFERENCES rms.Repair_Order(repair_order_id),
  imei             VARCHAR(15) NOT NULL
);
GO

CREATE TABLE rms.Document_Metadata (
  document_id      BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NULL REFERENCES rms.Repair_Order(repair_order_id),
  dms_ref          VARCHAR(120) NOT NULL,
  doc_type         VARCHAR(30) NOT NULL,
  file_name        NVARCHAR(255) NOT NULL,
  mime_type        VARCHAR(80) NOT NULL,
  uploaded_by      BIGINT NOT NULL,
  uploaded_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
