// Consumer Lambda routes: the signed-in consumer's profile, QR codes, history, and account deletion (design D2).
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { deleteAccount, offerQrValue } from '../../../application/consumer.js';
import type { RedemptionHistory } from '../../../application/ports/history.js';
import { consumerRedemptionView } from '../../../domain/views.js';
import { getCaller, type FindLocalUser } from './caller.js';
import { historyRoute } from './historyRoute.js';
import { errorResponse, json, noContent } from './responses.js';
import { router } from './router.js';

// Called per request, so a route builds only the adapters it uses.
export interface ConsumerDeps {
  findLocalUser: () => FindLocalUser | undefined;
  account: () => Parameters<typeof deleteAccount>[0];
  qr: () => Parameters<typeof offerQrValue>[0];
  history: () => Pick<RedemptionHistory, 'consumerHistory'>;
}

export function consumerRoutes(deps: ConsumerDeps) {
  const consumer = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => getCaller(event, 'consumer', deps.findLocalUser());

  return router({
    // The profile lives in Cognito, so the ID token claims are the whole answer (design D4).
    'GET /me': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      const { sub, email, displayName } = caller.caller;
      return json(200, { userId: sub, email, displayName: displayName ?? null });
    },

    'DELETE /me': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      await deleteAccount(deps.account(), caller.caller.sub);
      return noContent();
    },

    'GET /me/redemptions': historyRoute(consumer, (sub, cursor) => deps.history().consumerHistory(sub, cursor), consumerRedemptionView),

    'GET /merchants/{merchantId}/offers/{offerId}/qr': async (event) => {
      const caller = consumer(event);
      if (!caller.ok) return caller.response;
      const qrValue = await offerQrValue(deps.qr(), caller.caller.sub, event.pathParameters?.merchantId ?? '', event.pathParameters?.offerId ?? '');
      if (!qrValue) return errorResponse(404, 'not_found', 'Offer not found or not active');
      return json(200, { qrValue });
    },
  });
}
