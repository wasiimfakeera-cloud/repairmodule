/**
 * Adds brand-based external service centres to the live UAT DB (idempotent).
 * Fresh installs get these from the updated seed instead.
 */
import { closePool, getPool, sql } from '../src/db/pool.js';

const pool = await getPool();

const centres: [string, string, string, number | null][] = [
  ['SC_SAMSUNG', 'Samsung Authorised Service Centre', 'CENTER:1', 1],
  ['SC_APPLE', 'Apple Authorised Service Centre', 'CENTER:2', 2],
  ['SC_XIAOMI', 'Xiaomi Service Centre', 'CENTER:3', 3],
  ['SC_HUAWEI', 'Huawei Service Centre', 'CENTER:4', null],
  ['SC_NOKIA', 'HMD / Nokia Service Centre', 'CENTER:5', 4],
  ['SC_MULTI', 'FoneCare Multi-brand Service Centre', 'CENTER:6', null],
];

let added = 0;
for (const [code, name, loc, supplierId] of centres) {
  const r = pool.request();
  r.input('code', sql.VarChar(20), code);
  r.input('name', sql.NVarChar(160), name);
  r.input('loc', sql.VarChar(60), loc);
  r.input('sup', sql.BigInt, supplierId);
  const res = await r.query(`
    IF NOT EXISTS (SELECT 1 FROM rms.Repair_Center WHERE code = @code)
      INSERT INTO rms.Repair_Center (code, name, location_tag, supplier_id)
      VALUES (@code, @name, @loc, @sup);`);
  if (res.rowsAffected[0] === 1) added++;
}
console.log(`service centres: ${added} added, ${centres.length - added} already present`);

await closePool();
