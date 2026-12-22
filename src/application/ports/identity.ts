// The user directories: consumer lookups for scans and DELETE /me, merchant accounts for the admin route (design D4).
import type { Consumer } from '../../domain/types.js';

// The two user pools (design D3).
export type Pool = 'consumer' | 'merchant';

// Raised by createMerchant when the login email already has an account.
export class MerchantEmailTakenError extends Error {}

export interface Identity {
  // null when the consumer does not exist or is disabled.
  getConsumer(sub: string): Promise<Consumer | null>;
  disableConsumer(sub: string): Promise<void>;
  deleteConsumer(sub: string): Promise<void>;
  // Returns the new merchant's sub.
  createMerchant(email: string): Promise<string>;
  findMerchantSub(email: string): Promise<string | null>;
  deleteMerchant(sub: string): Promise<void>;
}
