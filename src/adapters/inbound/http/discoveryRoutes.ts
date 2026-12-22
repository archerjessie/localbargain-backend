// Discovery Lambda routes: reference data and finding merchants (design D2).
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { discoverMerchants, getMerchantDetail, searchLocations, type ShopReads } from '../../../application/discovery.js';
import { categories } from '../../../domain/reference/categories.js';
import { getCaller, type FindLocalUser } from './caller.js';
import { errorResponse, json } from './responses.js';
import { router } from './router.js';
import { discoveryQuery, locationsQuery, parseRequest } from './validation.js';

// Called per request, so a route builds only the adapters it uses.
export interface DiscoveryDeps {
  findLocalUser: () => FindLocalUser | undefined;
  shopReads: () => ShopReads;
}

export function discoveryRoutes(deps: DiscoveryDeps) {
  const consumer = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => getCaller(event, 'consumer', deps.findLocalUser());

  return router({
    'GET /categories': async () => json(200, { items: categories }),

    'GET /locations': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      const query = parseRequest(locationsQuery, event.queryStringParameters ?? {});
      if (!query.ok) return query.response;
      return json(200, { items: searchLocations(query.data.q) });
    },

    'GET /discovery': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      const query = parseRequest(discoveryQuery, event.queryStringParameters ?? {});
      if (!query.ok) return query.response;
      return json(200, { items: await discoverMerchants(deps.shopReads(), query.data) });
    },

    'GET /merchants/{merchantId}': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      const merchant = await getMerchantDetail(deps.shopReads(), event.pathParameters?.merchantId ?? '');
      if (!merchant) return errorResponse(404, 'not_found', 'Merchant not found');
      return json(200, merchant);
    },
  });
}
