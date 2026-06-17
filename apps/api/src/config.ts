import { config as loadEnv } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';

// Load the nearest .env walking up from cwd (workspace scripts run from apps/api)
let dir = process.cwd();
for (let i = 0; i < 4; i++) {
  const candidate = path.join(dir, '.env');
  if (fs.existsSync(candidate)) {
    loadEnv({ path: candidate });
    break;
  }
  dir = path.dirname(dir);
}

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var ${name}`);
  return v;
}

export const config = {
  port: Number(env('API_PORT', '4000')),
  nodeEnv: env('NODE_ENV', 'development'),
  logLevel: env('LOG_LEVEL', 'info'),
  db: {
    host: env('DB_HOST'),
    port: Number(env('DB_PORT', '1433')),
    user: env('DB_USER'),
    password: env('DB_PASSWORD'),
    database: env('DB_NAME'),
    schema: env('DB_SCHEMA', 'rms'),
    encrypt: env('DB_ENCRYPT', 'false') === 'true',
    trustCert: env('DB_TRUST_CERT', 'true') === 'true',
  },
  cacheMode: env('CACHE_MODE', 'memory') as 'memory' | 'redis',
  redisUrl: process.env.REDIS_URL ?? '',
  jwt: {
    privateKeyPath: path.resolve(env('JWT_PRIVATE_KEY_PATH', './keys/jwt_private.pem')),
    publicKeyPath: path.resolve(env('JWT_PUBLIC_KEY_PATH', './keys/jwt_public.pem')),
    accessTtl: env('JWT_ACCESS_TTL', '15m'),
    refreshTtl: env('JWT_REFRESH_TTL', '7d'),
  },
  integrationMode: env('INTEGRATION_MODE', 'mock') as 'mock' | 'live',
  // Live SMS gateway (real sends).
  sms: {
    live: env('SMS_LIVE', 'true') === 'true',
    url: env('SMS_URL', 'http://172.26.23.97/sendAPI/comm.php'),
    from: env('SMS_FROM', 'EMTEL'),
    timeoutMs: Number(env('SMS_TIMEOUT_MS', '12000')),
  },
  // Live email via SMTP relay (Microsoft Exchange, plain on :25).
  email: {
    live: env('EMAIL_LIVE', 'false') === 'true',
    host: env('EMAIL_HOST', '172.26.12.20'),
    port: Number(env('EMAIL_PORT', '25')),
    secure: env('EMAIL_SECURE', 'false') === 'true',
    fromAddress: env('EMAIL_FROM', 'ITCSD_Repair@emtel.com'),
    fromName: env('EMAIL_FROM_NAME', 'ITCSD_Repair'),
    // optional SMTP AUTH (leave blank for IP-allowed anonymous relay)
    user: process.env.EMAIL_USER ?? '',
    pass: process.env.EMAIL_PASS ?? '',
    timeoutMs: Number(env('EMAIL_TIMEOUT_MS', '15000')),
  },
  crm: {
    url: env('CRM_URL', 'http://10.80.1.24:8080/services/BcServices'),
    login: env('CRM_LOGIN', 'selfcareCDRQry'),
    password: process.env.CRM_PASSWORD ?? '', // from .env (git-ignored) — never hardcode
    beid: env('CRM_BEID', '101'),
    remoteIp: env('CRM_REMOTE_IP', '10.80.3.201'),
    timeoutMs: Number(env('CRM_TIMEOUT_MS', '12000')),
  },
  // Oracle POS (production, read-only) — handset IMEI / sales verification
  oracle: {
    enabled: env('ORA_ENABLED', 'true') === 'true',
    user: process.env.ORA_USER ?? '',
    password: process.env.ORA_PASSWORD ?? '',
    connectString: env('ORA_CONNECT_STRING', '172.26.64.55:1521/EMORAPDB'),
    poolMin: Number(env('ORA_POOL_MIN', '0')),
    poolMax: Number(env('ORA_POOL_MAX', '3')),
    queryTimeoutMs: Number(env('ORA_QUERY_TIMEOUT_MS', '15000')),
    warrantyDays: Number(env('ORA_WARRANTY_DAYS', '365')),
    rowCap: Number(env('ORA_ROW_CAP', '50')),
  },
  dmsStoreDir: path.resolve(env('DMS_STORE_DIR', './mocks/dms-store')),
  workerInline: env('WORKER_INLINE', 'true') === 'true',
  outboxPollMs: Number(env('OUTBOX_POLL_MS', '2000')),
  slaScanMs: Number(env('SLA_SCAN_MS', '300000')),
};
