// Offer images in S3 behind CloudFront (design D11). Locally the bucket is MinIO.
import { DeleteObjectCommand, HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { randomUUID } from 'node:crypto';
import { imageKeyPrefix, type ImageContentType, type ImageStore } from '../../../application/ports/images.js';

// shortcut: orphaned uploads (presigned but never attached, or failed deletes) are not swept; add an S3 lifecycle rule or sweep job if storage grows

const EXTENSION: Record<ImageContentType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 2 * 1024 * 1024;
const EXPIRES_SECONDS = 5 * 60;

// `client` serves HeadObject and DeleteObject. `presignClient` signs uploads for the address the app can reach,
// which locally is MinIO at http://10.0.2.2:9000 rather than its Docker-network name.
export function s3Images(config: { client: S3Client; presignClient: S3Client; bucket: string }): ImageStore {
  const { client, presignClient, bucket } = config;
  return {
    // POST, not PUT: only a POST policy can cap the size. A new key per upload means CloudFront never serves a stale image.
    // Accepted risk: a grant stays usable for its 5 minutes, so the same merchant could overwrite their own key in that
    // window (or recreate it after a delete, leaving an orphan). Only that merchant holds the grant.
    async createImageUpload(merchantId, offerId, contentType) {
      const imageKey = `${imageKeyPrefix(merchantId, offerId)}${randomUUID()}.${EXTENSION[contentType]}`;
      const expiresAt = new Date(Date.now() + EXPIRES_SECONDS * 1000).toISOString();
      const upload = await createPresignedPost(presignClient, {
        Bucket: bucket,
        Key: imageKey,
        Fields: { 'Content-Type': contentType },
        // createPresignedPost already adds an exact-match condition for every entry in Fields, Content-Type included.
        Conditions: [['content-length-range', 1, MAX_BYTES]],
        Expires: EXPIRES_SECONDS,
      });
      return { imageKey, upload: { url: upload.url, fields: upload.fields }, expiresAt };
    },

    async imageExists(key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        // The merchant role has s3:ListBucket on offers/, so a missing key is 404. A 403 is a real permission problem and is raised.
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status === 404) return false;
        throw error;
      }
    },

    // Called after the DynamoDB write. A failed delete only leaves an orphan, so it is logged, not raised (design D11).
    async deleteImage(key) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      } catch (error) {
        console.error(`Could not delete image ${key}`, error);
      }
    },
  };
}
