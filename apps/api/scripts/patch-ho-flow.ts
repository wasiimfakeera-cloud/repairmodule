/**
 * One-off UAT data patch for the revised HO flow (idempotent):
 * - adds the ho.team user (HO Repair Team)
 * - rebrands Repair_Center rows as external service-centre partners + adds a third
 * Fresh installs get all of this from the updated seed instead.
 */
import argon2 from 'argon2';
import { closePool, getPool, sql } from '../src/db/pool.js';

const pool = await getPool();

const existing = await pool.request().query(`SELECT app_user_id FROM rms.App_User WHERE username = 'ho.team'`);
if (!existing.recordset[0]) {
  const hash = await argon2.hash('Emtel@2026', { type: argon2.argon2id });
  const r = pool.request();
  r.input('h', sql.VarChar(200), hash);
  await r.query(`
    INSERT INTO rms.App_User (username, full_name, email, password_hash)
    VALUES ('ho.team', N'Marie Latour (HO Repair Team)', 'ho.team@emtel.example', @h);
    INSERT INTO rms.User_Role (app_user_id, role_code) VALUES (SCOPE_IDENTITY(), 'REPAIR_CENTER_STAFF');`);
  console.log('added user ho.team');
} else {
  console.log('ho.team already present');
}

await pool.request().query(`
  UPDATE rms.Repair_Center SET name = N'FoneCare Service Centre Port Louis' WHERE code IN ('RC1','SC1');
  UPDATE rms.Repair_Center SET name = N'TechFix Service Centre Ebène' WHERE code IN ('RC2','SC2');
  IF NOT EXISTS (SELECT 1 FROM rms.Repair_Center WHERE code IN ('RC3','SC3'))
    INSERT INTO rms.Repair_Center (code, name, location_tag, supplier_id)
    VALUES ('SC3', N'iCare Service Centre Curepipe', 'CENTER:3', 3);`);
console.log('service centres rebranded (external partners)');

await closePool();
