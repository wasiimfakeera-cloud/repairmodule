/** Customer CRM lookup (Huawei CBS) for the capture screen. */
import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/error.js';
import { queryCustomerByMsisdn } from '../../adapters/crm.js';

export const customerRouter = Router();

/** GET /customers/lookup?msisdn=57271967 → normalized CRM customer (or found:false). */
customerRouter.get(
  '/customers/lookup',
  requireRole('STORE_AGENT', 'CX_AGENT', 'ADMIN', 'WAREHOUSE_MANAGER', 'REPAIR_CENTER_STAFF'),
  async (req, res) => {
    const msisdn = String(req.query.msisdn ?? '').replace(/\D/g, '');
    if (msisdn.length < 7) throw new ApiError(400, 'VALIDATION_FAILED', 'Enter a valid mobile number');
    try {
      const customer = await queryCustomerByMsisdn(msisdn);
      res.json(customer);
    } catch (err) {
      // CRM unreachable/timeout — let the UI fall back to manual capture gracefully
      throw new ApiError(502, 'INTERNAL', 'CRM lookup is temporarily unavailable', (err as Error).message);
    }
  },
);
