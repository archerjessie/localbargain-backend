import { describe, expect, it } from 'vitest';
import { discoverMerchants, getMerchantDetail, searchLocations } from '../../src/application/discovery.js';
import type { MerchantRepository } from '../../src/application/ports/merchants.js';
import type { MerchantProfile, Offer } from '../../src/domain/types.js';

const centre = { lat: -37.8136, lng: 144.9631 };
const base = 'https://cdn.example/';
// 0.009 degrees of latitude is about 1 km.
const shopAtKm = (merchantId: string, km: number): MerchantProfile => ({
  merchantId, name: `Shop ${merchantId}`, shopType: 'cafe', street: '1 Main St', suburb: 'Melbourne', state: 'VIC',
  postcode: '3000', lat: centre.lat + 0.009 * km, lng: centre.lng, geohash: 'r1r0fsnzv', createdAt: '2026-01-01T00:00:00Z',
});
const offer = (merchantId: string, offerId: string, patch: Partial<Offer> = {}): Offer => ({
  offerId, merchantId, productName: 'Flat white', categoryId: 'coffee', percentOff: 20, originalPriceCents: 450,
  active: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...patch,
});

// In-memory fake: holds the table's profiles and offers, and answers the two discovery reads from them.
function fakeMerchants(profiles: MerchantProfile[], offers: Offer[]): Pick<MerchantRepository, 'discoveryCandidates' | 'merchantPartition'> {
  return {
    discoveryCandidates: async () => ({ profiles, offers: offers.filter((o) => o.active) }),
    merchantPartition: async (merchantId) => ({
      profile: profiles.find((p) => p.merchantId === merchantId),
      offers: offers.filter((o) => o.merchantId === merchantId),
    }),
  };
}

describe('searchLocations', () => {
  it('finds the localities of postcode 3121', () => {
    const items = searchLocations('3121');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((l) => l.postcode === '3121')).toBe(true);
  });

  it('returns no localities for a query below the minimum length', () => {
    expect(searchLocations('R')).toEqual([]);
  });
});

describe('discoverMerchants', () => {
  const merchants = fakeMerchants(
    [shopAtKm('far', 8), shopAtKm('near', 1)],
    [offer('far', 'o8'), offer('near', 'o1', { imageKey: 'offers/near/o1/a.jpg' }), offer('near', 'off', { active: false })],
  );

  it('lists nearby shops with their active offers, distance, and image URLs', async () => {
    const items = await discoverMerchants({ merchants, imageBaseUrl: base }, { ...centre, radiusMetres: 5000 });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ merchantId: 'near', name: 'Shop near', distanceMetres: expect.any(Number) });
    expect(items[0]!.offers).toEqual([expect.objectContaining({ offerId: 'o1', imageUrl: 'https://cdn.example/offers/near/o1/a.jpg' })]);
    expect(items[0]).not.toHaveProperty('geohash');
  });
});

describe('getMerchantDetail', () => {
  const merchants = fakeMerchants([shopAtKm('m1', 0)], [offer('m1', 'on'), offer('m1', 'off', { active: false }), offer('m2', 'other')]);

  it("returns the shop with only its active offers", async () => {
    const detail = await getMerchantDetail({ merchants, imageBaseUrl: base }, 'm1');
    expect(detail).toMatchObject({ merchantId: 'm1', offers: [expect.objectContaining({ offerId: 'on', imageUrl: null })] });
    expect(detail?.offers).toHaveLength(1);
  });

  it('returns null for an unknown shop', async () => {
    expect(await getMerchantDetail({ merchants, imageBaseUrl: base }, 'nope')).toBeNull();
  });
});
