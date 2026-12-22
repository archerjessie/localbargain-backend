// Use cases of the discovery Lambda: finding localities and nearby shops (design D2).
import { discover } from '../domain/discovery.js';
import type { Point } from '../domain/geo.js';
import { searchLocalities, type Locality } from '../domain/localitySearch.js';
import localities from '../domain/reference/localities.json' with { type: 'json' };
import { merchantView, offerView } from '../domain/views.js';
import type { MerchantRepository } from './ports/merchants.js';

export interface ShopReads {
  merchants: Pick<MerchantRepository, 'discoveryCandidates' | 'merchantPartition'>;
  imageBaseUrl: string;
}

// A query below the minimum length finds nothing. The HTTP adapter rejects it with 400 first.
export const searchLocations = (q: string): Locality[] => searchLocalities(q, localities) ?? [];

export async function discoverMerchants(deps: ShopReads, query: Point & { radiusMetres: number }) {
  const { profiles, offers } = await deps.merchants.discoveryCandidates();
  return discover(profiles, offers, query, query.radiusMetres).map((found) => ({
    ...merchantView(found.merchant),
    offers: found.offers.map((offer) => offerView(offer, deps.imageBaseUrl)),
    distanceMetres: found.distanceMetres,
  }));
}

// null when the shop has no profile.
export async function getMerchantDetail(deps: ShopReads, merchantId: string) {
  const { profile, offers } = await deps.merchants.merchantPartition(merchantId);
  if (!profile) return null;
  return {
    ...merchantView(profile),
    offers: offers.filter((offer) => offer.active).map((offer) => offerView(offer, deps.imageBaseUrl)),
  };
}
