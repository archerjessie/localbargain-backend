// Use case of the admin Lambda: creating a merchant account and its shop (design D3).
import { geohash } from '../domain/geo.js';
import type { MerchantProfile } from '../domain/types.js';
import { MerchantEmailTakenError, type Identity } from './ports/identity.js';
import type { MerchantRepository } from './ports/merchants.js';

export type ShopDetails = Omit<MerchantProfile, 'merchantId' | 'geohash' | 'createdAt'>;

export interface CreateMerchantDeps {
  identity: Pick<Identity, 'createMerchant' | 'findMerchantSub' | 'deleteMerchant'>;
  merchants: Pick<MerchantRepository, 'putMerchantProfile' | 'merchantProfileExists'>;
  now: () => string;
}

// null when the login email already belongs to a merchant with a shop.
export async function createMerchant(deps: CreateMerchantDeps, email: string, shop: ShopDetails): Promise<{ merchantId: string } | null> {
  const profileFor = (merchantId: string): MerchantProfile => ({
    ...shop,
    merchantId,
    geohash: geohash(shop.lat, shop.lng),
    createdAt: deps.now(),
  });

  let merchantId: string;
  try {
    // The merchant pool uses email as the username, so Cognito itself rejects a duplicate (design D5).
    merchantId = await deps.identity.createMerchant(email);
  } catch (error) {
    if (!(error instanceof MerchantEmailTakenError)) throw error;
    // A create that crashed after AdminCreateUser leaves an account with no shop. Repair it, so a retry succeeds.
    const existing = await deps.identity.findMerchantSub(email);
    if (!existing || (await deps.merchants.merchantProfileExists(existing))) return null;
    await deps.merchants.putMerchantProfile(profileFor(existing));
    return { merchantId: existing };
  }

  try {
    await deps.merchants.putMerchantProfile(profileFor(merchantId));
  } catch (error) {
    // No account without a shop: undo the sign-up, then let the caller answer 500 with the original error.
    // Accepted risk: Cognito has already emailed the temporary password for the account deleted here.
    try {
      await deps.identity.deleteMerchant(merchantId);
    } catch (rollbackError) {
      console.error(`Rollback failed: merchant account ${merchantId} has no shop profile`, rollbackError);
    }
    throw error;
  }
  return { merchantId };
}
