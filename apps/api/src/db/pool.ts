import sql from 'mssql';
import { config } from '../config.js';

let pool: sql.ConnectionPool | null = null;

export async function getPool(): Promise<sql.ConnectionPool> {
  if (pool?.connected) return pool;
  pool = await new sql.ConnectionPool({
    server: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    pool: { max: 10, min: 1 },
    options: {
      encrypt: config.db.encrypt,
      trustServerCertificate: config.db.trustCert,
      enableArithAbort: true,
    },
    requestTimeout: 30000,
  }).connect();
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.close();
    pool = null;
  }
}

/** Run fn inside a SQL transaction; rolls back on throw. */
export async function withTransaction<T>(fn: (tx: sql.Transaction) => Promise<T>): Promise<T> {
  const p = await getPool();
  const tx = new sql.Transaction(p);
  await tx.begin();
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // already rolled back / aborted — original error wins
    }
    throw err;
  }
}

export { sql };
