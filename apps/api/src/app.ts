import express from 'express';
import cors from 'cors';
import { authRouter } from './modules/auth/routes.js';
import { repairRouter } from './modules/repair/routes.js';
import { searchRouter } from './modules/search/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { auditorReadOnly, requireAuth } from './middleware/auth.js';
import { idempotency } from './middleware/idempotency.js';
import { errorHandler } from './middleware/error.js';
import { getPool } from './db/pool.js';
import { config } from './config.js';

export function buildApp(): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', async (_req, res) => {
    let db = false;
    try {
      const pool = await getPool();
      await pool.request().query('SELECT 1 AS ok');
      db = true;
    } catch {
      db = false;
    }
    res.status(db ? 200 : 503).json({
      status: db ? 'ok' : 'degraded',
      db,
      integrationMode: config.integrationMode,
      time: new Date().toISOString(),
    });
  });

  app.use('/api/v1/auth', authRouter);

  const api = express.Router();
  api.use(requireAuth, auditorReadOnly, idempotency);
  api.use(repairRouter);
  api.use(searchRouter);
  api.use(dashboardRouter);
  app.use('/api/v1', api);

  app.use(errorHandler);
  return app;
}
