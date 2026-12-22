// Redemption history pages, newest first (design D5, access patterns 3 and 4).
import type { Redemption } from '../../domain/types.js';

// Raised when a cursor was not issued for this caller's history.
export class InvalidCursorError extends Error {}

export interface HistoryPage {
  items: Redemption[];
  nextCursor?: string;
}

export interface RedemptionHistory {
  consumerHistory(sub: string, cursor?: string): Promise<HistoryPage>;
  shopHistory(merchantId: string, cursor?: string): Promise<HistoryPage>;
}
