import { describe, expect, it, vi } from 'vitest';
import { createMerchant } from '../../src/application/admin.js';
import { MerchantEmailTakenError, type Identity } from '../../src/application/ports/identity.js';
import type { MerchantProfile } from '../../src/domain/types.js';

const shop = {
  name: 'Bean There', shopType: 'cafe' as const, street: '211 Swanston St', suburb: 'Melbourne', state: 'VIC',
  postcode: '3000', lat: -37.8136, lng: 144.9631,
};

// In-memory merchant accounts (by email) and shop profiles (by merchantId).
function setup(opts: { accounts?: Record<string, string>; profiles?: string[]; save?: () => Promise<void>; deleteMerchant?: () => Promise<void> } = {}) {
  const accounts = { ...opts.accounts };
  const profiles = new Map<string, MerchantProfile>((opts.profiles ?? []).map((id) => [id, { ...shop, merchantId: id, geohash: '', createdAt: '' }]));
  const identity: Pick<Identity, 'createMerchant' | 'findMerchantSub' | 'deleteMerchant'> = {
    createMerchant: async (email) => {
      if (accounts[email]) throw new MerchantEmailTakenError();
      accounts[email] = 'new-sub';
      return 'new-sub';
    },
    findMerchantSub: async (email) => accounts[email] ?? null,
    deleteMerchant: opts.deleteMerchant ?? (async (sub) => {
      for (const [email, id] of Object.entries(accounts)) if (id === sub) delete accounts[email];
    }),
  };
  const merchants = {
    putMerchantProfile: opts.save ?? (async (p: MerchantProfile) => void profiles.set(p.merchantId, p)),
    merchantProfileExists: async (id: string) => profiles.has(id),
  };
  const deps = { identity, merchants, now: () => '2026-11-01T00:00:00.000Z' };
  return { deps, accounts, profiles };
}

describe('createMerchant', () => {
  it('creates the account, then the profile with merchantId = sub and the geohash', async () => {
    const { deps, profiles } = setup();
    expect(await createMerchant(deps, 'owner@example.com', shop)).toEqual({ merchantId: 'new-sub' });
    expect(profiles.get('new-sub')).toEqual({ ...shop, merchantId: 'new-sub', geohash: 'r1r0fsnzv', createdAt: '2026-11-01T00:00:00.000Z' });
  });

  it('returns null for a taken email whose shop exists, and writes nothing', async () => {
    const { deps, profiles } = setup({ accounts: { 'owner@example.com': 'old-sub' }, profiles: ['old-sub'] });
    expect(await createMerchant(deps, 'owner@example.com', shop)).toBeNull();
    expect(profiles.get('old-sub')!.createdAt).toBe('');
  });

  it('repairs an account left without a shop, so a retry succeeds', async () => {
    const { deps, profiles } = setup({ accounts: { 'owner@example.com': 'old-sub' } });
    expect(await createMerchant(deps, 'owner@example.com', shop)).toEqual({ merchantId: 'old-sub' });
    expect(profiles.get('old-sub')).toMatchObject({ merchantId: 'old-sub', name: 'Bean There' });
  });

  it('deletes the new account and rethrows when the profile write fails', async () => {
    const { deps, accounts } = setup({ save: async () => { throw new Error('DynamoDB unavailable'); } });
    await expect(createMerchant(deps, 'owner@example.com', shop)).rejects.toThrow('DynamoDB unavailable');
    expect(accounts).toEqual({});
  });

  it('logs and still rethrows the write error when the rollback fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { deps } = setup({
      save: async () => { throw new Error('DynamoDB unavailable'); },
      deleteMerchant: async () => { throw new Error('Cognito throttled'); },
    });
    await expect(createMerchant(deps, 'owner@example.com', shop)).rejects.toThrow('DynamoDB unavailable');
    expect(log.mock.calls.flat().map(String).join(' ')).toContain('new-sub');
  });
});
