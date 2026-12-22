// Use cases of the merchant Lambda: offer changes, offer images, and scanning a QR code (design D2).
import { randomUUID } from 'node:crypto';
import { verifyQr } from '../domain/qr.js';
import { snapshotRedemption } from '../domain/snapshot.js';
import type { Offer, Redemption } from '../domain/types.js';
import type { Identity } from './ports/identity.js';
import { imageKeyPrefix, type ImageContentType, type ImageStore, type ImageUpload } from './ports/images.js';
import type { MerchantRepository } from './ports/merchants.js';
import { OfferChangedError, type OfferRepository } from './ports/offers.js';
import type { QrKeyStore } from './ports/qrKey.js';
import { OfferUnavailableError, type RedemptionRepository } from './ports/redemptions.js';

type Editable = 'productName' | 'categoryId' | 'percentOff' | 'originalPriceCents' | 'active';
// A null or missing description means none.
export type NewOffer = Pick<Offer, Editable> & { description?: string | null | undefined };
// undefined leaves a field as it is, null removes the description or the image.
export type OfferChanges = { [K in Editable]?: Offer[K] | undefined } & {
  description?: string | null | undefined;
  imageKey?: string | null | undefined;
};

export interface OfferImageDeps {
  offers: Pick<OfferRepository, 'getOffer' | 'putOffer' | 'deleteOffer'>;
  images: ImageStore;
}

// null when the merchant has no shop profile: an offer without one would never show in discovery.
export async function createOffer(
  deps: { merchants: Pick<MerchantRepository, 'merchantProfileExists'>; offers: Pick<OfferRepository, 'putOffer'> },
  merchantId: string,
  input: NewOffer,
): Promise<Offer | null> {
  if (!(await deps.merchants.merchantProfileExists(merchantId))) return null;
  const now = new Date().toISOString();
  const { description, ...fields } = input;
  const offer: Offer = { ...fields, ...(description ? { description } : {}), offerId: randomUUID(), merchantId, createdAt: now, updatedAt: now };
  await deps.offers.putOffer(offer, { create: true });
  return offer;
}

export type UpdateOfferResult = { ok: true; offer: Offer } | { ok: false; error: 'not_found' | 'invalid_image' | 'conflict' };

export async function updateOffer(deps: OfferImageDeps, merchantId: string, offerId: string, input: OfferChanges): Promise<UpdateOfferResult> {
  const current = await deps.offers.getOffer(merchantId, offerId);
  if (!current) return { ok: false, error: 'not_found' };
  const { description, imageKey, ...fields } = input;
  if (typeof imageKey === 'string' && imageKey !== current.imageKey) {
    // Only a key issued for this merchant and offer, and only once its upload exists (design D11).
    if (!imageKey.startsWith(imageKeyPrefix(current.merchantId, current.offerId)) || !(await deps.images.imageExists(imageKey))) {
      return { ok: false, error: 'invalid_image' };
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
    await deps.offers.putOffer(updated, { expectedUpdatedAt: current.updatedAt });
  } catch (error) {
    if (!(error instanceof OfferChangedError)) throw error;
    // Deleted or changed by another request since the read above.
    if (!(await deps.offers.getOffer(current.merchantId, current.offerId))) return { ok: false, error: 'not_found' };
    return { ok: false, error: 'conflict' };
  }
  // Only after the write succeeds, so a failed write never leaves the offer pointing at a deleted image.
  if (current.imageKey && current.imageKey !== updated.imageKey) await deps.images.deleteImage(current.imageKey);
  return { ok: true, offer: updated };
}

// false when the merchant has no such offer.
export async function deleteOffer(deps: OfferImageDeps, merchantId: string, offerId: string): Promise<boolean> {
  // Redemptions copied the offer's values at scan time, so deleting it leaves them unchanged.
  const deleted = await deps.offers.deleteOffer(merchantId, offerId);
  if (!deleted) return false;
  if (deleted.imageKey) await deps.images.deleteImage(deleted.imageKey);
  return true;
}

// null when the merchant has no such offer.
export async function offerImageUpload(
  deps: OfferImageDeps,
  merchantId: string,
  offerId: string,
  contentType: ImageContentType,
): Promise<ImageUpload | null> {
  const offer = await deps.offers.getOffer(merchantId, offerId);
  if (!offer) return null;
  return deps.images.createImageUpload(offer.merchantId, offer.offerId, contentType);
}

export interface ScanDeps {
  qrKeys: QrKeyStore;
  offers: Pick<OfferRepository, 'getOffer'>;
  merchants: Pick<MerchantRepository, 'getMerchantProfile'>;
  identity: Pick<Identity, 'getConsumer'>;
  redemptions: Pick<RedemptionRepository, 'recordRedemption' | 'removeRedemption'>;
}

export type ScanResult =
  | { ok: true; redemption: Redemption }
  | { ok: false; error: 'invalid_qr' | 'no_shop' | 'offer_unavailable' | 'consumer_not_found' };

// Design D10 order: signature, then the offer under this shop, then the consumer, then one write.
export async function scanRedemption(deps: ScanDeps, merchantId: string, qrValue: string): Promise<ScanResult> {
  const scanned = verifyQr(await deps.qrKeys.qrKey(), qrValue);
  if (!scanned) return { ok: false, error: 'invalid_qr' };
  // Looking in the scanning shop's own partition covers foreign, deleted, and deactivated offers in one check.
  const [offer, merchant] = await Promise.all([deps.offers.getOffer(merchantId, scanned.offerId), deps.merchants.getMerchantProfile(merchantId)]);
  if (!merchant) return { ok: false, error: 'no_shop' };
  if (!offer?.active) return { ok: false, error: 'offer_unavailable' };
  const consumer = await deps.identity.getConsumer(scanned.sub);
  if (!consumer) return { ok: false, error: 'consumer_not_found' };
  const redemption = snapshotRedemption({ redemptionId: randomUUID(), redeemedAt: new Date().toISOString(), merchant, offer, consumer });
  try {
    await deps.redemptions.recordRedemption(redemption);
  } catch (error) {
    if (error instanceof OfferUnavailableError) return { ok: false, error: 'offer_unavailable' };
    throw error;
  }
  // DELETE /me disables the account before anonymising (design D5). Looking again after the write catches a deletion
  // that started during this scan, so no redemption stays linked to an account that is going away.
  // Accepted risk: a deletion that starts after this second lookup and misses the new item in a lagging GSI1 read.
  if (!(await deps.identity.getConsumer(scanned.sub))) {
    await deps.redemptions.removeRedemption(redemption);
    return { ok: false, error: 'consumer_not_found' };
  }
  return { ok: true, redemption };
}
