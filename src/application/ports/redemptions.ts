import type { Redemption } from '../../domain/types.js';

// Raised by recordRedemption when the offer is no longer active.
export class OfferUnavailableError extends Error {}

export interface RedemptionRepository {
  // Writes the redemption only while its offer is still active, otherwise raises OfferUnavailableError.
  recordRedemption(redemption: Redemption): Promise<void>;
  removeRedemption(redemption: Redemption): Promise<void>;
  // Unlinks every redemption from the consumer (DELETE /me). Safe to repeat.
  anonymiseConsumer(sub: string): Promise<void>;
}
