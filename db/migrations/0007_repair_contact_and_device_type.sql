-- 0007: repair contact (primary comms channel) + device type / sales-transaction capture.
-- Enhancement 1: the repair module communicates with the customer via a dedicated
--   repair contact (person/number/email), pre-filled from CRM but editable per RO.
-- Enhancement 2: device type (handset / fixed-wireless) and the POS sales transaction
--   number used as an alternative lookup key to IMEI.

ALTER TABLE rms.Repair_Order ADD
  repair_contact_name   NVARCHAR(160) NULL,
  repair_contact_msisdn VARCHAR(15)   NULL,
  repair_contact_email  NVARCHAR(160) NULL,
  device_type           VARCHAR(16)   NOT NULL CONSTRAINT DF_RO_device_type DEFAULT 'HANDSET'
                          CONSTRAINT CK_RO_device_type CHECK (device_type IN ('HANDSET','FIXED_WIRELESS')),
  sales_txn_no          VARCHAR(40)   NULL;
GO
