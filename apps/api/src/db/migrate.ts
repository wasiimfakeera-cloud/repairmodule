/** Forward-only migration runner: applies db/migrations/NNNN_*.sql in order, tracked in rms._Migrations. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(here, '../../../../db/migrations');

/** Split a script on standalone GO batch separators (T-SQL, not part of the language). */
function splitBatches(script: string): string[] {
  return script
    .split(/^\s*GO\s*;?\s*$/gim)
    .map((b) => b.trim())
    .filter(Boolean);
}

export async function migrate(): Promise<string[]> {
  const pool = await getPool();
  await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'rms') EXEC('CREATE SCHEMA rms');
  `);
  await pool.request().query(`
    IF OBJECT_ID('rms._Migrations','U') IS NULL
      CREATE TABLE rms._Migrations (
        name VARCHAR(200) PRIMARY KEY,
        applied_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
      );
  `);

  const appliedRes = await pool.request().query('SELECT name FROM rms._Migrations');
  const applied = new Set<string>(appliedRes.recordset.map((r: { name: string }) => r.name));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();

  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const script = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const tx = (await import('mssql')).default.Transaction;
    const transaction = new tx(pool);
    await transaction.begin();
    try {
      for (const batch of splitBatches(script)) {
        await transaction.request().batch(batch);
      }
      const req = transaction.request();
      req.input('name', file);
      await req.query('INSERT INTO rms._Migrations(name) VALUES (@name)');
      await transaction.commit();
      ran.push(file);
      console.log(`applied  ${file}`);
    } catch (err) {
      await transaction.rollback();
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }
  if (ran.length === 0) console.log('migrations: up to date');
  return ran;
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  migrate()
    .then(() => closePool())
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
      return closePool();
    });
}
