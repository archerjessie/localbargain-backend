// S3 clients. Locally (design D9) they point at MinIO, which takes its root user from local/env.json.
import { S3Client } from '@aws-sdk/client-s3';

export interface LocalS3 {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function createS3Client(local?: LocalS3): S3Client {
  if (!local) return new S3Client({});
  const { endpoint, accessKeyId, secretAccessKey } = local;
  return new S3Client({ endpoint, region: 'ap-southeast-2', credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true });
}
