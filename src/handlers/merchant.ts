// Merchant Lambda: the signed-in merchant's shop, offers, and redemptions (design D2).
import { randomUUID } from 'node:crypto';
import { imageKeyPrefix } from '../application/ports/images.js';
import { OfferChangedError } from '../application/ports/offers.js';
import { OfferUnavailableError } from '../application/ports/redemptions.js';
import { errorResponse, json, noContent } from '../adapters/inbound/http/responses.js';
import { verifyQr } from '../domain/qr.js';
import { snapshotRedemption } from '../domain/snapshot.js';
import type { Offer } from '../domain/types.js';
import { imageUploadRequest, offerCreate, offerUpdate, parseJsonBody, redemptionCreate } from '../adapters/inbound/http/validation.js';
import { merchantRedemptionView, merchantView, offerView } from '../domain/views.js';
import { getCaller, images } from './wiring.js';
import { historyRoute } from '../adapters/inbound/http/historyRoute.js';
import { router } from '../adapters/inbound/http/router.js';
import { history, identity, imageBaseUrl, merchants, offers, qrKey, redemptions } from '../main/adapters.js';

const offerNotFound = () => errorResponse(404, 'not_found', 'Offer not found');

export const handler = router({
  'GET /merchant/me': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    // merchantId is the merchant pool sub (design D3).
    const profile = await merchants().getMerchantProfile(caller.caller.sub);
    if (!profile) return errorResponse(404, 'not_found', 'No shop profile for this merchant account');
    return json(200, merchantView(profile));
  },

  'GET /merchant/offers': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    const shopOffers = await offers().listOffers(caller.caller.sub);
    return json(200, { items: shopOffers.map((offer) => offerView(offer, imageBaseUrl())) });
  },

  'POST /merchant/offers': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    const body = parseJsonBody(offerCreate, event.body, event.isBase64Encoded);
    if (!body.ok) return body.response;
    // An offer without a shop profile would never show in discovery.
    if (!(await merchants().merchantProfileExists(caller.caller.sub))) {
      return errorResponse(404, 'not_found', 'No shop profile for this merchant account');
    }
    const now = new Date().toISOString();
    const { description, ...fields } = body.data;
    const offer: Offer = {
      ...fields,
      ...(description ? { description } : {}),
      offerId: randomUUID(),
      merchantId: caller.caller.sub,
      createdAt: now,
      updatedAt: now,
    };
    await offers().putOffer(offer, { create: true });
    return json(201, offerView(offer, imageBaseUrl()));
  },

  'PATCH /merchant/offers/{offerId}': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    const body = parseJsonBody(offerUpdate, event.body, event.isBase64Encoded);
    if (!body.ok) return body.response;
    const current = await offers().getOffer(caller.caller.sub, event.pathParameters?.offerId ?? '');
    if (!current) return offerNotFound();
    const { description, imageKey, ...fields } = body.data;
    if (typeof imageKey === 'string' && imageKey !== current.imageKey) {
      // Only a key issued for this merchant and offer, and only once its upload exists (design D11).
      if (!imageKey.startsWith(imageKeyPrefix(current.merchantId, current.offerId)) || !(await images().imageExists(imageKey))) {
        return errorResponse(400, 'validation_error', 'imageKey was not issued for this offer, or its upload does not exist');
      }
    }
    // zod types optional keys as `T | undefined`. Dropping undefined values lets the merge satisfy exactOptionalPropertyTypes.
    const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Offer>;
    const updated: Offer = { ...current, ...changes, updatedAt: new Date().toISOString() };
    if (description === null) delete updated.description;
    else if (description !== undefined) updated.description = description;
    if (imageKey === null) delete updated.imageKey;
    else if (imageKey !== undefined) updated.imageKey = imageKey;
    try {
      await offers().putOffer(updated, { expectedUpdatedAt: current.updatedAt });
    } catch (error) {
      if (!(error instanceof OfferChangedError)) throw error;
      // Deleted or changed by another request since the read above.
      if (!(await offers().getOffer(current.merchantId, current.offerId))) return offerNotFound();
      return errorResponse(409, 'conflict', 'The offer changed while this update was in progress. Fetch it again and retry.');
    }
    // Only after the write succeeds, so a failed write never leaves the offer pointing at a deleted image.
    if (current.imageKey && current.imageKey !== updated.imageKey) await images().deleteImage(current.imageKey);
    return json(200, offerView(updated, imageBaseUrl()));
  },

  'DELETE /merchant/offers/{offerId}': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    // Redemptions copied the offer's values at scan time, so deleting it leaves them unchanged.
    const deleted = await offers().deleteOffer(caller.caller.sub, event.pathParameters?.offerId ?? '');
    if (!deleted) return offerNotFound();
    if (deleted.imageKey) await images().deleteImage(deleted.imageKey);
    return noContent();
  },

  'POST /merchant/offers/{offerId}/image': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    const body = parseJsonBody(imageUploadRequest, event.body, event.isBase64Encoded);
    if (!body.ok) return body.response;
    const offer = await offers().getOffer(caller.caller.sub, event.pathParameters?.offerId ?? '');
    if (!offer) return offerNotFound();
    return json(201, await images().createImageUpload(offer.merchantId, offer.offerId, body.data.contentType));
  },

  'GET /merchant/redemptions': historyRoute((event) => getCaller(event, 'merchant'), (merchantId, cursor) => history().shopHistory(merchantId, cursor), merchantRedemptionView),

  // Design D10 order: signature (400), then the offer under this shop (422), then the consumer (404), then one write.
  'POST /merchant/redemptions': async (event) => {
    const caller = getCaller(event, 'merchant');
    if (!caller.ok) return caller.response;
    const body = parseJsonBody(redemptionCreate, event.body, event.isBase64Encoded);
    if (!body.ok) return body.response;
    const scanned = verifyQr(await qrKey(), body.data.qrValue);
    if (!scanned) return errorResponse(400, 'invalid_qr', 'The QR value is malformed or its signature is wrong');
    // Looking in the scanning shop's own partition covers foreign, deleted, and deactivated offers in one check.
    const [offer, merchant] = await Promise.all([offers().getOffer(caller.caller.sub, scanned.offerId), merchants().getMerchantProfile(caller.caller.sub)]);
    if (!merchant) return errorResponse(404, 'not_found', 'No shop profile for this merchant account');
    const unavailable = () => errorResponse(422, 'offer_unavailable', 'This offer is not an active offer of this shop');
    if (!offer?.active) return unavailable();
    const consumerGone = () => errorResponse(404, 'consumer_not_found', 'The consumer account no longer exists');
    const consumer = await identity().getConsumer(scanned.sub);
    if (!consumer) return consumerGone();
    const redemption = snapshotRedemption({ redemptionId: randomUUID(), redeemedAt: new Date().toISOString(), merchant, offer, consumer });
    try {
      await redemptions().recordRedemption(redemption);
    } catch (error) {
      if (error instanceof OfferUnavailableError) return unavailable();
      throw error;
    }
    // DELETE /me disables the account before anonymising (design D5). Looking again after the write catches a deletion
    // that started during this scan, so no redemption stays linked to an account that is going away.
    // Accepted risk: a deletion that starts after this second lookup and misses the new item in a lagging GSI1 read.
    if (!(await identity().getConsumer(scanned.sub))) {
      await redemptions().removeRedemption(redemption);
      return consumerGone();
    }
    return json(201, merchantRedemptionView(redemption));
  },
});
