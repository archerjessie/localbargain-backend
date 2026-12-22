import type { Offer } from '../../domain/types.js';

// Raised by putOffer when the stored offer is not the one the write expected.
export class OfferChangedError extends Error {}

export type OfferWrite = { create: true } | { expectedUpdatedAt: string };

export interface OfferRepository {
  // Offers are keyed by merchant, so another merchant's offerId finds nothing.
  getOffer(merchantId: string, offerId: string): Promise<Offer | undefined>;
  // A create fails if the offer exists, a replace fails unless updatedAt still matches. Both raise OfferChangedError.
  putOffer(offer: Offer, write: OfferWrite): Promise<void>;
  listOffers(merchantId: string): Promise<Offer[]>;
  // Returns the deleted offer, or undefined when there was none.
  deleteOffer(merchantId: string, offerId: string): Promise<Offer | undefined>;
}
