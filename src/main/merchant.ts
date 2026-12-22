// Merchant Lambda entry point (design D2).
import { merchantRoutes } from '../adapters/inbound/http/merchantRoutes.js';
import { history, identity, imageBaseUrl, images, localUsers, merchants, offers, qrKey, redemptions } from './adapters.js';

export const handler = merchantRoutes({
  findLocalUser: () => localUsers(),
  imageBaseUrl,
  merchants: () => merchants(),
  offers: () => offers(),
  offerImages: () => ({ offers: offers(), images: images() }),
  history: () => history(),
  scan: () => ({ qrKeys: { qrKey }, offers: offers(), merchants: merchants(), identity: identity(), redemptions: redemptions() }),
});
