-- 0004: notifications, audit, outbox
CREATE TABLE rms.Notification_Log (             -- APPEND-ONLY
  notification_id  BIGINT IDENTITY PRIMARY KEY,
  repair_order_id  BIGINT NULL REFERENCES rms.Repair_Order(repair_order_id),
  note_code        VARCHAR(10) NOT NULL,
  channel          VARCHAR(6) NOT NULL CHECK (channel IN ('SMS','EMAIL')),
  recipient        NVARCHAR(160) NOT NULL,
  cc_recipient     NVARCHAR(160) NULL,
  template_version INT NOT NULL,
  body_hash        CHAR(64) NOT NULL,
  rendered_body    NVARCHAR(MAX) NULL,          -- mock-mode convenience: outbox viewer
  status           VARCHAR(10) NOT NULL CHECK (status IN ('QUEUED','SENT','FAILED','RETRYING')),
  gateway_msg_id   VARCHAR(80) NULL,
  error_detail     NVARCHAR(400) NULL,
  attempted_at     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE INDEX IX_Notif_ro ON rms.Notification_Log(repair_order_id, attempted_at);
GO

CREATE TABLE rms.Notification_Template (
  template_id      BIGINT IDENTITY PRIMARY KEY,
  note_code        VARCHAR(10) NOT NULL,
  audience         VARCHAR(10) NOT NULL CHECK (audience IN ('INDIVIDUAL','CORPORATE')),
  channel          VARCHAR(6) NOT NULL,
  language         CHAR(2) NOT NULL DEFAULT 'EN',
  version          INT NOT NULL,
  subject          NVARCHAR(200) NULL,
  body             NVARCHAR(MAX) NOT NULL,
  active           BIT NOT NULL DEFAULT 1,
  CONSTRAINT UQ_Template UNIQUE (note_code, audience, channel, language, version)
);
GO

CREATE TABLE rms.Audit_Event (                  -- APPEND-ONLY
  audit_id    BIGINT IDENTITY PRIMARY KEY,
  actor_user_id BIGINT NOT NULL,
  action      VARCHAR(60) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id   BIGINT NOT NULL,
  before_json NVARCHAR(MAX) NULL,
  after_json  NVARCHAR(MAX) NULL,
  ip_address  VARCHAR(45) NULL,
  occurred_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE TABLE rms.Event_Outbox (
  event_id    BIGINT IDENTITY PRIMARY KEY,
  event_uuid  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID(),
  event_type  VARCHAR(60) NOT NULL,
  payload_json NVARCHAR(MAX) NOT NULL,
  created_at  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  dispatched_at DATETIME2(3) NULL
);
GO
CREATE INDEX IX_Outbox_pending ON rms.Event_Outbox(dispatched_at) WHERE dispatched_at IS NULL;
GO
