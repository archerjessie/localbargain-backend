// Merchant Lambda routes: the signed-in merchant's shop, offers, and redemptions (design D2).
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { createOffer, deleteOffer, offerImageUpload, scanRedemption, updateOffer, type OfferImageDeps, type ScanDeps } from '../../../application/merchant.js';
import type { RedemptionHistory } from '../../../application/ports/history.js';
import type { MerchantRepository } from '../../../application/ports/merchants.js';
import type { OfferRepository } from '../../../application/ports/offers.js';
import { merchantRedemptionView, merchantView, offerView } from '../../../domain/views.js';
import { getCaller, type FindLocalUser } from './caller.js';
import { historyRoute } from './historyRoute.js';
import { errorResponse, json, noContent } from './responses.js';
import { router } from './router.js';
import { imageUploadRequest, offerCreate, offerUpdate, parseJsonBody, redemptionCreate } from './validation.js';

// Called per request, so a route builds only the adapters it uses.
export interface MerchantDeps {
  findLocalUser: () => FindLocalUser | undefined;
  imageBaseUrl: () => string;
  merchants: () => Pick<MerchantRepository, 'getMerchantProfile' | 'merchantProfileExists'>;
  offers: () => Pick<OfferRepository, 'listOffers' | 'putOffer'>;
  offerImages: () => OfferImageDeps;
  history: () => Pick<RedemptionHistory, 'shopHistory'>;
  scan: () => ScanDeps;
}

const offerNotFound = () => errorResponse(404, 'not_found', 'Offer not found');
const noShop = () => errorResponse(404, 'not_found', 'No shop profile for this merchant account');

const scanErrors = {
  invalid_qr: () => errorResponse(400, 'invalid_qr', 'The QR value is malformed or its signature is wrong'),
  no_shop: noShop,
  offer_unavailable: () => errorResponse(422, 'offer_unavailable', 'This offer is not an active offer of this shop'),
  consumer_not_found: () => errorResponse(404, 'consumer_not_found', 'The consumer account no longer exists'),
};

export function merchantRoutes(deps: MerchantDeps) {
  const merchant = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => getCaller(event, 'merchant', deps.findLocalUser());
  const offerId = (event: APIGatewayProxyEventV2WithJWTAuthorizer) => event.pathParameters?.offerId ?? '';

  return router({
    'GET /merchant/me': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      // merchantId is the merchant pool sub (design D3).
      const profile = await deps.merchants().getMerchantProfile(caller.caller.sub);
      if (!profile) return noShop();
      return json(200, merchantView(profile));
    },

    'GET /merchant/offers': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      const shopOffers = await deps.offers().listOffers(caller.caller.sub);
      return json(200, { items: shopOffers.map((offer) => offerView(offer, deps.imageBaseUrl())) });
    },

    'POST /merchant/offers': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      const body = parseJsonBody(offerCreate, event.body, event.isBase64Encoded);
      if (!body.ok) return body.response;
      const offer = await createOffer({ merchants: deps.merchants(), offers: deps.offers() }, caller.caller.sub, body.data);
      if (!offer) return noShop();
      return json(201, offerView(offer, deps.imageBaseUrl()));
    },

    'PATCH /merchant/offers/{offerId}': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      const body = parseJsonBody(offerUpdate, event.body, event.isBase64Encoded);
      if (!body.ok) return body.response;
      const result = await updateOffer(deps.offerImages(), caller.caller.sub, offerId(event), body.data);
      if (result.ok) return json(200, offerView(result.offer, deps.imageBaseUrl()));
      if (result.error === 'not_found') return offerNotFound();
      if (result.error === 'invalid_image') {
        return errorResponse(400, 'validation_error', 'imageKey was not issued for this offer, or its upload does not exist');
      }
      return errorResponse(409, 'conflict', 'The offer changed while this update was in progress. Fetch it again and retry.');
    },

    'DELETE /merchant/offers/{offerId}': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      if (!(await deleteOffer(deps.offerImages(), caller.caller.sub, offerId(event)))) return offerNotFound();
      return noContent();
    },

    'POST /merchant/offers/{offerId}/image': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      const body = parseJsonBody(imageUploadRequest, event.body, event.isBase64Encoded);
      if (!body.ok) return body.response;
      const upload = await offerImageUpload(deps.offerImages(), caller.caller.sub, offerId(event), body.data.contentType);
      if (!upload) return offerNotFound();
      return json(201, upload);
    },

    'GET /merchant/redemptions': historyRoute(merchant, (merchantId, cursor) => deps.history().shopHistory(merchantId, cursor), merchantRedemptionView),

    'POST /merchant/redemptions': async (event) => {
      const caller = merchant(event);
      if (!caller.ok) return caller.response;
      const body = parseJsonBody(redemptionCreate, event.body, event.isBase64Encoded);
      if (!body.ok) return body.response;
      const result = await scanRedemption(deps.scan(), caller.caller.sub, body.data.qrValue);
      if (!result.ok) return scanErrors[result.error]();
      return json(201, merchantRedemptionView(result.redemption));
    },
  });
}
