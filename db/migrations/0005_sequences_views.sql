-- 0005: business-number sequences + IMEI location view
CREATE SEQUENCE rms.Seq_RO START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE rms.Seq_QT START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE rms.Seq_CN START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE rms.Seq_RQ START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE rms.Seq_MF START WITH 1 INCREMENT BY 1;
GO

-- Current location of any IMEI = latest ledger to_location (single source of truth)
CREATE VIEW rms.vw_Imei_Location AS
SELECT l.imei, l.to_location AS current_location, l.posted_at AS as_of, l.movement_type
FROM rms.Stock_Ledger l
INNER JOIN (
  SELECT imei, MAX(ledger_id) AS max_id
  FROM rms.Stock_Ledger
  GROUP BY imei
) latest ON latest.imei = l.imei AND latest.max_id = l.ledger_id;
GO
