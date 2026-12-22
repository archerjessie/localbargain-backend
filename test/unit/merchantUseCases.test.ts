import { describe, expect, it } from 'vitest';
import { createOffer, deleteOffer, offerImageUpload, scanRedemption, updateOffer } from '../../src/application/merchant.js';
import type { ImageStore } from '../../src/application/ports/images.js';
import { OfferChangedError, type OfferRepository } from '../../src/application/ports/offers.js';
import { OfferUnavailableError } from '../../src/application/ports/redemptions.js';
import { signQr } from '../../src/domain/qr.js';
import type { Consumer, MerchantProfile, Offer, Redemption } from '../../src/domain/types.js';

const shop: MerchantProfile = {
  merchantId: 'm1', name: 'Bean There', shopType: 'cafe', street: '1 St', suburb: 'Melbourne', state: 'VIC', postcode: '3000',
  lat: -37.8, lng: 144.9, geohash: 'r1r0', createdAt: '2026-01-01T00:00:00Z',
};
const offer = (patch: Partial<Offer> = {}): Offer => ({
  offerId: 'o1', merchantId: 'm1', productName: 'Flat white', categoryId: 'coffee', percentOff: 20, originalPriceCents: 450,
  active: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...patch,
});

// In-memory offers keyed by merchant and offer, with the same create and updatedAt checks as the DynamoDB adapter.
function memoryOffers(initial: Offer[] = []) {
  const store = new Map(initial.map((o) => [`${o.merchantId}/${o.offerId}`, o]));
  const repo: OfferRepository = {
    getOffer: async (merchantId, offerId) => store.get(`${merchantId}/${offerId}`),
    putOffer: async (o, write) => {
      const current = store.get(`${o.merchantId}/${o.offerId}`);
      if ('create' in write ? current : current?.updatedAt !== write.expectedUpdatedAt) throw new OfferChangedError();
      store.set(`${o.merchantId}/${o.offerId}`, o);
    },
    listOffers: async (merchantId) => [...store.values()].filter((o) => o.merchantId === merchantId),
    deleteOffer: async (merchantId, offerId) => {
      const found = store.get(`${merchantId}/${offerId}`);
      store.delete(`${merchantId}/${offerId}`);
      return found;
    },
  };
  return { repo, store };
}

function memoryImages(existing: string[] = []) {
  const deleted: string[] = [];
  const images: ImageStore = {
    createImageUpload: async (merchantId, offerId) => ({
      imageKey: `offers/${merchantId}/${offerId}/k.png`, upload: { url: 'u', fields: {} }, expiresAt: 'e',
    }),
    imageExists: async (key) => existing.includes(key),
    deleteImage: async (key) => void deleted.push(key),
  };
  return { images, deleted };
}

describe('createOffer', () => {
  const fields = { productName: 'Flat white', categoryId: 'coffee' as const, percentOff: 20, originalPriceCents: 450, active: true };

  it('stores a new offer under the merchant, without an empty description', async () => {
    const { repo, store } = memoryOffers();
    const created = await createOffer({ merchants: { merchantProfileExists: async () => true }, offers: repo }, 'm1', { ...fields, description: null });
    expect(created).toMatchObject({ ...fields, merchantId: 'm1' });
    expect(created).not.toHaveProperty('description');
    expect(created!.createdAt).toBe(created!.updatedAt);
    expect(store.get(`m1/${created!.offerId}`)).toEqual(created);
  });

  it('keeps a description', async () => {
    const { repo } = memoryOffers();
    const created = await createOffer({ merchants: { merchantProfileExists: async () => true }, offers: repo }, 'm1', { ...fields, description: 'Oat milk' });
    expect(created!.description).toBe('Oat milk');
  });

  it('returns null and stores nothing when the merchant has no shop profile', async () => {
    const { repo, store } = memoryOffers();
    expect(await createOffer({ merchants: { merchantProfileExists: async () => false }, offers: repo }, 'm1', fields)).toBeNull();
    expect(store.size).toBe(0);
  });
});

describe('updateOffer', () => {
  const key = 'offers/m1/o1/new.png';

  it('merges the changes, drops a null description, and sets updatedAt', async () => {
    const { repo, store } = memoryOffers([offer({ description: 'Old' })]);
    const result = await updateOffer({ offers: repo, images: memoryImages().images }, 'm1', 'o1', { percentOff: 30, productName: undefined, description: null });
    expect(result).toMatchObject({ ok: true, offer: { percentOff: 30, productName: 'Flat white' } });
    expect(store.get('m1/o1')).not.toHaveProperty('description');
    expect(store.get('m1/o1')!.updatedAt).not.toBe('2026-01-01T00:00:00Z');
  });

  it('answers not_found for an offer of another merchant', async () => {
    const { repo } = memoryOffers([offer()]);
    expect(await updateOffer({ offers: repo, images: memoryImages().images }, 'm2', 'o1', { active: false })).toEqual({ ok: false, error: 'not_found' });
  });

  it.each([['a key of another offer', 'offers/m1/o2/new.png', ['offers/m1/o2/new.png']], ['a key with no upload', key, []]])(
    'rejects %s as invalid_image and changes nothing',
    async (_, imageKey, existing) => {
      const { repo, store } = memoryOffers([offer()]);
      const result = await updateOffer({ offers: repo, images: memoryImages(existing).images }, 'm1', 'o1', { imageKey });
      expect(result).toEqual({ ok: false, error: 'invalid_image' });
      expect(store.get('m1/o1')).toEqual(offer());
    },
  );

  it('sets an uploaded image and deletes the replaced one after the write', async () => {
    const { repo, store } = memoryOffers([offer({ imageKey: 'offers/m1/o1/old.png' })]);
    const { images, deleted } = memoryImages([key]);
    expect(await updateOffer({ offers: repo, images }, 'm1', 'o1', { imageKey: key })).toMatchObject({ ok: true });
    expect(store.get('m1/o1')!.imageKey).toBe(key);
    expect(deleted).toEqual(['offers/m1/o1/old.png']);
  });

  it('removes the image with null', async () => {
    const { repo, store } = memoryOffers([offer({ imageKey: 'offers/m1/o1/old.png' })]);
    const { images, deleted } = memoryImages();
    await updateOffer({ offers: repo, images }, 'm1', 'o1', { imageKey: null });
    expect(store.get('m1/o1')).not.toHaveProperty('imageKey');
    expect(deleted).toEqual(['offers/m1/o1/old.png']);
  });

  it('answers conflict when the offer changed since the read, and deletes no image', async () => {
    const { repo, store } = memoryOffers([offer({ imageKey: 'offers/m1/o1/old.png' })]);
    const { images, deleted } = memoryImages();
    const racing: OfferRepository = {
      ...repo,
      getOffer: async (m, o) => {
        const found = await repo.getOffer(m, o);
        store.set('m1/o1', offer({ updatedAt: '2026-02-02T00:00:00Z' }));
        return found;
      },
    };
    expect(await updateOffer({ offers: racing, images }, 'm1', 'o1', { imageKey: null })).toEqual({ ok: false, error: 'conflict' });
    expect(deleted).toEqual([]);
  });

  it('answers not_found when the offer was deleted since the read', async () => {
    const { repo, store } = memoryOffers([offer()]);
    const racing: OfferRepository = {
      ...repo,
      getOffer: async (m, o) => {
        const found = await repo.getOffer(m, o);
        store.delete('m1/o1');
        return found;
      },
    };
    expect(await updateOffer({ offers: racing, images: memoryImages().images }, 'm1', 'o1', { active: false })).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('deleteOffer', () => {
  it('deletes the offer and its image', async () => {
    const { repo, store } = memoryOffers([offer({ imageKey: 'offers/m1/o1/a.png' })]);
    const { images, deleted } = memoryImages();
    expect(await deleteOffer({ offers: repo, images }, 'm1', 'o1')).toBe(true);
    expect(store.size).toBe(0);
    expect(deleted).toEqual(['offers/m1/o1/a.png']);
  });

  it('returns false for an unknown offer', async () => {
    const { repo } = memoryOffers([offer()]);
    const { images, deleted } = memoryImages();
    expect(await deleteOffer({ offers: repo, images }, 'm2', 'o1')).toBe(false);
    expect(deleted).toEqual([]);
  });
});

describe('offerImageUpload', () => {
  it('presigns an upload for an offer of this merchant', async () => {
    const { repo } = memoryOffers([offer()]);
    const upload = await offerImageUpload({ offers: repo, images: memoryImages().images }, 'm1', 'o1', 'image/png');
    expect(upload?.imageKey).toBe('offers/m1/o1/k.png');
  });

  it('returns null for another merchant', async () => {
    const { repo } = memoryOffers([offer()]);
    expect(await offerImageUpload({ offers: repo, images: memoryImages().images }, 'm2', 'o1', 'image/png')).toBeNull();
  });
});

describe('scanRedemption', () => {
  const qrKeyBytes = Buffer.alloc(32, 9);
  function setup(opts: { offers?: Offer[]; shop?: MerchantProfile | undefined; consumers?: (Consumer | null)[]; record?: () => Promise<void> } = {}) {
    const calls: string[] = [];
    const lookups = [...(opts.consumers ?? [{ sub: 'c1', displayName: 'Alex' }, { sub: 'c1', displayName: 'Alex' }])];
    const recorded: Redemption[] = [];
    const deps = {
      qrKeys: { qrKey: async () => qrKeyBytes },
      offers: { getOffer: memoryOffers(opts.offers ?? [offer()]).repo.getOffer },
      merchants: { getMerchantProfile: async () => ('shop' in opts ? opts.shop : shop) },
      identity: { getConsumer: async (sub: string) => (calls.push(`lookup ${sub}`), lookups.shift() ?? null) },
      redemptions: {
        recordRedemption: opts.record ?? (async (r: Redemption) => void (calls.push('record'), recorded.push(r))),
        removeRedemption: async (r: Redemption) => void (calls.push('remove'), recorded.splice(recorded.indexOf(r), 1)),
      },
    };
    return { deps, calls, recorded };
  }
  const qr = (offerId = 'o1') => signQr(qrKeyBytes, 'c1', offerId);

  it('records a snapshot of the offer and the consumer', async () => {
    const { deps, calls, recorded } = setup();
    const result = await scanRedemption(deps, 'm1', qr());
    expect(result).toMatchObject({ ok: true, redemption: { merchantId: 'm1', userId: 'c1', displayName: 'Alex', discountedPriceCents: 360 } });
    expect(recorded).toHaveLength(1);
    expect(calls).toEqual(['lookup c1', 'record', 'lookup c1']);
  });

  it('answers invalid_qr for a bad signature before any read', async () => {
    const { deps, calls } = setup();
    expect(await scanRedemption(deps, 'm1', signQr(Buffer.alloc(32, 1), 'c1', 'o1'))).toEqual({ ok: false, error: 'invalid_qr' });
    expect(calls).toEqual([]);
  });

  it('answers no_shop when the merchant has no profile', async () => {
    const { deps } = setup({ shop: undefined });
    expect(await scanRedemption(deps, 'm1', qr())).toEqual({ ok: false, error: 'no_shop' });
  });

  it.each([['an inactive offer', [offer({ active: false })], 'o1'], ['an unknown offer', [offer()], 'o2']])(
    'answers offer_unavailable for %s before looking up the consumer',
    async (_, offers, offerId) => {
      const { deps, calls } = setup({ offers });
      expect(await scanRedemption(deps, 'm1', qr(offerId))).toEqual({ ok: false, error: 'offer_unavailable' });
      expect(calls).toEqual([]);
    },
  );

  it('answers consumer_not_found and records nothing for a gone consumer', async () => {
    const { deps, calls } = setup({ consumers: [null] });
    expect(await scanRedemption(deps, 'm1', qr())).toEqual({ ok: false, error: 'consumer_not_found' });
    expect(calls).toEqual(['lookup c1']);
  });

  it('answers offer_unavailable when the offer is deactivated during the write', async () => {
    const { deps } = setup({ record: async () => { throw new OfferUnavailableError(); } });
    expect(await scanRedemption(deps, 'm1', qr())).toEqual({ ok: false, error: 'offer_unavailable' });
  });

  it('rethrows other write errors', async () => {
    const { deps } = setup({ record: async () => { throw new Error('throttled'); } });
    await expect(scanRedemption(deps, 'm1', qr())).rejects.toThrow('throttled');
  });

  it('removes the redemption when the consumer was deleted during the scan', async () => {
    const { deps, calls, recorded } = setup({ consumers: [{ sub: 'c1' }, null] });
    expect(await scanRedemption(deps, 'm1', qr())).toEqual({ ok: false, error: 'consumer_not_found' });
    expect(calls).toEqual(['lookup c1', 'record', 'lookup c1', 'remove']);
    expect(recorded).toEqual([]);
  });
});
