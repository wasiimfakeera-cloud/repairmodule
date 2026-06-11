-- 0001: rms schema + master tables
IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'rms')
    EXEC('CREATE SCHEMA rms');
GO

CREATE TABLE rms.Store (
  store_id    BIGINT IDENTITY PRIMARY KEY,
  code        VARCHAR(20) NOT NULL UNIQUE,
  name        NVARCHAR(120) NOT NULL,
  location_tag VARCHAR(60) NOT NULL,          -- STORE:QB1 etc, used in Stock_Ledger
  active      BIT NOT NULL DEFAULT 1
);
GO

CREATE TABLE rms.Supplier (
  supplier_id BIGINT IDENTITY PRIMARY KEY,
  code        VARCHAR(20) NOT NULL UNIQUE,
  name        NVARCHAR(160) NOT NULL,
  contact_email NVARCHAR(160) NULL,
  warranty_mode_default VARCHAR(12) NOT NULL DEFAULT 'INHERIT'
    CHECK (warranty_mode_default IN ('INHERIT','FRESH')),
  active      BIT NOT NULL DEFAULT 1
);
GO

CREATE TABLE rms.Repair_Center (
  repair_center_id BIGINT IDENTITY PRIMARY KEY,
  code        VARCHAR(20) NOT NULL UNIQUE,
  name        NVARCHAR(160) NOT NULL,
  location_tag VARCHAR(60) NOT NULL,
  supplier_id BIGINT NULL REFERENCES rms.Supplier(supplier_id),
  active      BIT NOT NULL DEFAULT 1
);
GO

CREATE TABLE rms.App_User (
  app_user_id BIGINT IDENTITY PRIMARY KEY,
  username    VARCHAR(60) NOT NULL UNIQUE,
  full_name   NVARCHAR(160) NOT NULL,
  email       NVARCHAR(160) NOT NULL,
  password_hash VARCHAR(200) NOT NULL,
  store_id    BIGINT NULL REFERENCES rms.Store(store_id),
  repair_center_id BIGINT NULL REFERENCES rms.Repair_Center(repair_center_id),
  active      BIT NOT NULL DEFAULT 1
);
GO

CREATE TABLE rms.User_Role (
  app_user_id BIGINT NOT NULL REFERENCES rms.App_User(app_user_id),
  role_code   VARCHAR(30) NOT NULL CHECK (role_code IN
    ('STORE_AGENT','CX_AGENT','WAREHOUSE_MANAGER','REPAIR_CENTER_STAFF','ADMIN','AUDITOR')),
  PRIMARY KEY (app_user_id, role_code)
);
GO

CREATE TABLE rms.Ref_Code (
  domain   VARCHAR(40) NOT NULL,
  code     VARCHAR(40) NOT NULL,
  label_en NVARCHAR(120) NOT NULL,
  label_fr NVARCHAR(120) NULL,
  sort     INT NOT NULL DEFAULT 0,
  PRIMARY KEY (domain, code)
);
GO

CREATE TABLE rms.Sla_Policy (
  sla_policy_id BIGINT IDENTITY PRIMARY KEY,
  workflow_type VARCHAR(12) NOT NULL,
  supplier_id   BIGINT NULL REFERENCES rms.Supplier(supplier_id),
  target_business_days INT NOT NULL,
  amber_pct     INT NOT NULL DEFAULT 70
);
GO

CREATE TABLE rms.Holiday_Calendar (
  holiday_date DATE PRIMARY KEY,
  name         NVARCHAR(120) NOT NULL
);
GO
