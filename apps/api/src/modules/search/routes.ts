import { Router } from 'express';
import { getPool, sql } from '../../db/pool.js';

export const searchRouter = Router();

/** Global search: IMEI (exact) / RO number / MSISDN / customer name (fuzzy) — PRD §7. */
searchRouter.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) {
    res.json({ repairOrders: [], customers: [], devices: [] });
    return;
  }
  const pool = await getPool();

  const roReq = pool.request();
  roReq.input('exact', sql.VarChar(60), q);
  roReq.input('fuzzy', sql.NVarChar(170), `%${q}%`);
  const ros = await roReq.query(`
    SELECT TOP 20 ro.repair_order_id, ro.ro_number, ro.status, ro.sla_state, ro.workflow_type,
           ro.current_imei, c.full_name AS customer_name, d.brand, d.model, ro.created_at
    FROM rms.Repair_Order ro
    JOIN rms.Customer c ON c.customer_id = ro.customer_id
    JOIN rms.Device_Master d ON d.device_id = ro.device_id
    WHERE ro.current_imei = @exact OR ro.ro_number = @exact
       OR c.msisdn = @exact OR c.full_name LIKE @fuzzy
    ORDER BY ro.created_at DESC`);

  const custReq = pool.request();
  custReq.input('exact', sql.VarChar(60), q);
  custReq.input('fuzzy', sql.NVarChar(170), `%${q}%`);
  const customers = await custReq.query(`
    SELECT TOP 10 customer_id, full_name, msisdn, customer_type, corporate_name
    FROM rms.Customer WHERE msisdn = @exact OR full_name LIKE @fuzzy`);

  const devReq = pool.request();
  devReq.input('exact', sql.VarChar(60), q);
  const devices = await devReq.query(`
    SELECT TOP 10 device_id, imei, brand, model FROM rms.Device_Master WHERE imei = @exact OR pos_invoice_no = @exact`);

  res.json({ repairOrders: ros.recordset, customers: customers.recordset, devices: devices.recordset });
});
