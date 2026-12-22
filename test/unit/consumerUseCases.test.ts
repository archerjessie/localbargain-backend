import { describe, expect, it } from 'vitest';
import { deleteAccount, offerQrValue } from '../../src/application/consumer.js';
import type { Offer } from '../../src/domain/types.js';
import { verifyQr } from '../../src/domain/qr.js';

const key = Buffer.alloc(32, 7);
const offer = (offerId: string, active = true): Offer => ({
  offerId, merchantId: 'm1', productName: 'Flat white', categoryId: 'coffee', percentOff: 20, originalPriceCents: 450,
  active, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
});

describe('deleteAccount', () => {
  it('disables the consumer, anonymises their redemptions, then deletes the account (design D5)', async () => {
    const calls: string[] = [];
    await deleteAccount(
      {
        identity: {
          disableConsumer: async (sub) => void calls.push(`disable ${sub}`),
          deleteConsumer: async (sub) => void calls.push(`delete ${sub}`),
        },
        redemptions: { anonymiseConsumer: async (sub) => void calls.push(`anonymise ${sub}`) },
      },
      'c1',
    );
    expect(calls).toEqual(['disable c1', 'anonymise c1', 'delete c1']);
  });

  it('stops before deleting the account when anonymising fails, so a retry can finish', async () => {
    const calls: string[] = [];
    const run = deleteAccount(
      {
        identity: { disableConsumer: async () => void calls.push('disable'), deleteConsumer: async () => void calls.push('delete') },
        redemptions: { anonymiseConsumer: async () => { throw new Error('throttled'); } },
      },
      'c1',
    );
    await expect(run).rejects.toThrow('throttled');
    expect(calls).toEqual(['disable']);
  });
});

describe('offerQrValue', () => {
  const offers = { m1: { o1: offer('o1'), off: offer('off', false) } } as Record<string, Record<string, Offer>>;
  const getOffer = async (merchantId: string, offerId: string) => offers[merchantId]?.[offerId];

  it('signs the caller and the offer with the QR key', async () => {
    const value = await offerQrValue({ offers: { getOffer }, qrKeys: { qrKey: async () => key } }, 'c1', 'm1', 'o1');
    expect(verifyQr(key, value!)).toEqual({ sub: 'c1', offerId: 'o1' });
  });

  it.each([['an inactive offer', 'm1', 'off'], ['an unknown offer', 'm1', 'nope'], ['another merchant', 'm2', 'o1']])(
    'returns null for %s',
    async (_, merchantId, offerId) => {
      expect(await offerQrValue({ offers: { getOffer }, qrKeys: { qrKey: async () => key } }, 'c1', merchantId, offerId)).toBeNull();
    },
  );

  it('starts the key load before the offer read finishes', async () => {
    let keyStarted = false;
    const deps = {
      offers: { getOffer: async (m: string, o: string) => { expect(keyStarted).toBe(true); return getOffer(m, o); } },
      qrKeys: { qrKey: async () => { keyStarted = true; return key; } },
    };
    expect(await offerQrValue(deps, 'c1', 'm1', 'o1')).not.toBeNull();
  });

  it('returns null for a missing offer even when the key load fails, without an unhandled rejection', async () => {
    const deps = { offers: { getOffer }, qrKeys: { qrKey: async () => { throw new Error('ssm down'); } } };
    expect(await offerQrValue(deps, 'c1', 'm1', 'nope')).toBeNull();
  });
});
