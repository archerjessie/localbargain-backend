// Use cases of the consumer Lambda: account deletion and QR codes (design D2).
import { signQr } from '../domain/qr.js';
import type { Identity } from './ports/identity.js';
import type { OfferRepository } from './ports/offers.js';
import type { QrKeyStore } from './ports/qrKey.js';
import type { RedemptionRepository } from './ports/redemptions.js';

// Design D5 order, plus a disable first: a disabled consumer counts as gone, so no scan can record a new linked
// redemption while the old ones are anonymised. A failure part-way leaves an account that can retry with its still-valid
// token, never personal data with no account. A retry finds nothing left to anonymise and deletes the user.
export async function deleteAccount(
  deps: { identity: Pick<Identity, 'disableConsumer' | 'deleteConsumer'>; redemptions: Pick<RedemptionRepository, 'anonymiseConsumer'> },
  sub: string,
): Promise<void> {
  await deps.identity.disableConsumer(sub);
  await deps.redemptions.anonymiseConsumer(sub);
  await deps.identity.deleteConsumer(sub);
}

// Design D10: the merchantId finds the offer, which is keyed by merchant. Only active offers get a code, otherwise null.
export async function offerQrValue(
  deps: { offers: Pick<OfferRepository, 'getOffer'>; qrKeys: QrKeyStore },
  sub: string,
  merchantId: string,
  offerId: string,
): Promise<string | null> {
  // Start the key load (SSM on a cold start) alongside the offer read. A 404 leaves it cached for the next request.
  const key = deps.qrKeys.qrKey();
  key.catch(() => {});
  const offer = await deps.offers.getOffer(merchantId, offerId);
  if (!offer?.active) return null;
  return signQr(await key, sub, offer.offerId);
}
