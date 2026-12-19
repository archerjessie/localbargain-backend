// Offer image storage (design D11).
export type ImageContentType = 'image/jpeg' | 'image/png' | 'image/webp';

// Every key issued for an offer starts with this, so a caller can check that a key belongs to the offer.
export const imageKeyPrefix = (merchantId: string, offerId: string) => `offers/${merchantId}/${offerId}/`;

export interface ImageUpload {
  imageKey: string;
  upload: { url: string; fields: Record<string, string> };
  expiresAt: string;
}

export interface ImageStore {
  createImageUpload(merchantId: string, offerId: string, contentType: ImageContentType): Promise<ImageUpload>;
  imageExists(key: string): Promise<boolean>;
  // Never raises: a failed delete only leaves an orphan.
  deleteImage(key: string): Promise<void>;
}
