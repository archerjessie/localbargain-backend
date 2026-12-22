// Admin Lambda entry point (design D2).
import { adminRoutes } from '../adapters/inbound/http/adminRoutes.js';
import { identity, merchants } from './adapters.js';

// Built once per cold start, as before the refactor.
const merchantAccounts = identity();

export const handler = adminRoutes({
  createMerchant: () => ({ identity: merchantAccounts, merchants: merchants(), now: () => new Date().toISOString() }),
});
