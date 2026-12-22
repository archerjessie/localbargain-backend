// Admin Lambda routes: creates merchant accounts. Called with SigV4 through the IAM authorizer (design D3).
import type { APIGatewayProxyEventV2WithIAMAuthorizer } from 'aws-lambda';
import { createMerchant, type CreateMerchantDeps } from '../../../application/admin.js';
import { errorResponse, json } from './responses.js';
import { router } from './router.js';
import { merchantCreate, parseJsonBody } from './validation.js';

type AdminEvent = APIGatewayProxyEventV2WithIAMAuthorizer;

// Called per request, so a route builds only the adapters it uses.
export interface AdminDeps {
  createMerchant: () => CreateMerchantDeps;
}

export function adminRoutes(deps: AdminDeps) {
  return router<AdminEvent>({
    'POST /admin/merchants': async (event) => {
      const body = parseJsonBody(merchantCreate, event.body, event.isBase64Encoded);
      if (!body.ok) return body.response;
      const { email, ...shop } = body.data;
      const created = await createMerchant(deps.createMerchant(), email, shop);
      if (!created) return errorResponse(409, 'conflict', 'A merchant with this login email already exists');
      return json(201, created);
    },
  });
}
