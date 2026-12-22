// What the merchant and admin handlers still need beyond src/main/adapters.ts: S3 and env-based caller extraction.
// shortcut: handlers call these instead of receiving adapters; replaced by the composition roots in src/main/ in task 9.4
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import type { S3Client } from '@aws-sdk/client-s3';
import { getCaller as callerFrom } from '../adapters/inbound/http/caller.js';
import { createS3Client } from '../adapters/outbound/s3/client.js';
import { s3Images } from '../adapters/outbound/s3/images.js';
import type { Pool } from '../application/ports/identity.js';
import { localUsers, optionalEnv as env, requiredEnv as required } from '../main/adapters.js';

export const getCaller = (event: APIGatewayProxyEventV2WithJWTAuthorizer, pool: Pool) => callerFrom(event, pool, localUsers());

let s3: S3Client | undefined;
let s3Presign: S3Client | undefined;

const s3For = (endpoint: string | undefined) =>
  createS3Client(endpoint ? { endpoint, accessKeyId: env('S3_ACCESS_KEY_ID') ?? '', secretAccessKey: env('S3_SECRET_ACCESS_KEY') ?? '' } : undefined);

// For HeadObject and DeleteObject. Locally this is MinIO on the Docker network.
export function s3Client(): S3Client {
  s3 ??= s3For(env('S3_ENDPOINT'));
  return s3;
}

// For presigned POSTs. Locally this is MinIO at the address the emulator can reach (http://10.0.2.2:9000).
function s3PresignClient(): S3Client {
  s3Presign ??= s3For(env('S3_PUBLIC_ENDPOINT') ?? env('S3_ENDPOINT'));
  return s3Presign;
}

export const images = () => s3Images({ client: s3Client(), presignClient: s3PresignClient(), bucket: required('IMAGE_BUCKET') });
