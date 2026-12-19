// Builds the outbound adapters for the handlers from process.env, and picks the fixture ones in local mode (design D9).
// shortcut: handlers call these instead of receiving adapters, and table and bucket names are read per call so tests can set them late; replaced by the composition roots in src/main/ in tasks 9.3 and 9.4
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { SSMClient } from '@aws-sdk/client-ssm';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { S3Client } from '@aws-sdk/client-s3';
import { cognitoIdentity } from '../adapters/outbound/cognito/identity.js';
import { createDynamoClient } from '../adapters/outbound/dynamodb/client.js';
import { dynamoHistory } from '../adapters/outbound/dynamodb/history.js';
import { dynamoMerchants } from '../adapters/outbound/dynamodb/merchants.js';
import { dynamoOffers } from '../adapters/outbound/dynamodb/offers.js';
import { dynamoRedemptions } from '../adapters/outbound/dynamodb/redemptions.js';
import { fixtureIdentity } from '../adapters/outbound/fixture/identity.js';
import { fixtureQrKey } from '../adapters/outbound/fixture/qrKey.js';
import { createS3Client } from '../adapters/outbound/s3/client.js';
import { s3Images } from '../adapters/outbound/s3/images.js';
import { ssmQrKey } from '../adapters/outbound/ssm/qrKey.js';
import type { Identity } from '../application/ports/identity.js';
import type { QrKeyStore } from '../application/ports/qrKey.js';
import { isLocalMode, type Env } from '../identity/localMode.js';

const env = (name: string) => process.env[name] || undefined;

function required(name: string): string {
  const value = env(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let dynamo: DynamoDBDocumentClient | undefined;
let s3: S3Client | undefined;
let s3Presign: S3Client | undefined;

// Locally DYNAMODB_ENDPOINT and the S3 endpoints come from local/env.json.
export function dynamoClient(): DynamoDBDocumentClient {
  dynamo ??= createDynamoClient(env('DYNAMODB_ENDPOINT'));
  return dynamo;
}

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

// Fail fast: an empty base would turn imageUrl into a bare key that no client can load.
export const imageBaseUrl = () => required('IMAGE_BASE_URL');
export const tableName = () => required('TABLE_NAME');

export const merchants = () => dynamoMerchants(dynamoClient(), tableName());
export const offers = () => dynamoOffers(dynamoClient(), tableName());
export const redemptions = () => dynamoRedemptions(dynamoClient(), tableName());
export const history = () => dynamoHistory(dynamoClient(), tableName());
export const images = () => s3Images({ client: s3Client(), presignClient: s3PresignClient(), bucket: required('IMAGE_BUCKET') });

// QR_KEY from local/env.json is public, so only local mode may use it.
export function qrKeyStore(env: Env, ssm: SSMClient): QrKeyStore {
  return isLocalMode(env) && env.QR_KEY ? fixtureQrKey(env.QR_KEY) : ssmQrKey(ssm, env.QR_KEY_PARAMETER ?? '');
}

let qrStore: QrKeyStore | undefined;

export function qrKey(): Promise<Buffer> {
  qrStore ??= qrKeyStore(process.env, new SSMClient({}));
  return qrStore.qrKey();
}

export function identityFor(env: Env): Identity {
  return isLocalMode(env)
    ? fixtureIdentity
    : cognitoIdentity(new CognitoIdentityProviderClient({}), {
        consumerPoolId: env.CONSUMER_USER_POOL_ID ?? '',
        merchantPoolId: env.MERCHANT_USER_POOL_ID ?? '',
      });
}

let cachedIdentity: Identity | undefined;

export function identity(): Identity {
  cachedIdentity ??= identityFor(process.env);
  return cachedIdentity;
}
