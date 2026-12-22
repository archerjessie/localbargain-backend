// Merchant profiles and the offer reads around them (design D5, access patterns 1 and 2).
import type { MerchantProfile, Offer } from '../../domain/types.js';

export interface MerchantRepository {
  // Every profile and every active offer, for discovery to filter by distance.
  discoveryCandidates(): Promise<{ profiles: MerchantProfile[]; offers: Offer[] }>;
  // A merchant's profile and all of its offers, active or not.
  merchantPartition(merchantId: string): Promise<{ profile: MerchantProfile | undefined; offers: Offer[] }>;
  // Fails when the merchant already has a profile.
  putMerchantProfile(profile: MerchantProfile): Promise<void>;
  merchantProfileExists(merchantId: string): Promise<boolean>;
  getMerchantProfile(merchantId: string): Promise<MerchantProfile | undefined>;
}
