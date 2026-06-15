import express from 'express';
import cors from 'cors';
import { authRouter } from './modules/auth/routes.js';
import { repairRouter } from './modules/repair/routes.js';
import { searchRouter } from './modules/search/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { loanRouter } from './modules/loan/routes.js';
import { warehouseRouter } from './modules/warehouse/routes.js';
import { notificationRouter } from './modules/notification/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { customerRouter } from './modules/customer/routes.js';
import { posRouter } from './modules/pos/routes.js';
import { deviceLoanRouter } from './modules/deviceLoan/routes.js';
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
  api.use(loanRouter);
  api.use(warehouseRouter);
  api.use(notificationRouter);
  api.use(adminRouter);
  api.use(customerRouter);
  api.use(posRouter);
  api.use(deviceLoanRouter);
  app.use('/api/v1', api);

  app.use(errorHandler);
  return app;
}
