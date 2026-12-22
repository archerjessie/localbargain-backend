// Builds the outbound adapters from process.env, and picks the fixture ones in local mode (design D9).
// shortcut: env is read per request, and table and bucket names per call, so tests can set TABLE_NAME and local mode late; read it once per cold start when the tests build handlers from explicit config
import type { FindLocalUser } from '../adapters/inbound/http/caller.js';
import { cognitoIdentity, createCognitoClient } from '../adapters/outbound/cognito/identity.js';
import { createDynamoClient } from '../adapters/outbound/dynamodb/client.js';
import { dynamoHistory } from '../adapters/outbound/dynamodb/history.js';
import { dynamoMerchants } from '../adapters/outbound/dynamodb/merchants.js';
import { dynamoOffers } from '../adapters/outbound/dynamodb/offers.js';
import { dynamoRedemptions } from '../adapters/outbound/dynamodb/redemptions.js';
import { createS3Client } from '../adapters/outbound/s3/client.js';
import { s3Images } from '../adapters/outbound/s3/images.js';
import { fixtureIdentity } from '../adapters/outbound/fixture/identity.js';
import { fixtureQrKey } from '../adapters/outbound/fixture/qrKey.js';
import { findFixtureUser } from '../adapters/outbound/fixture/users.js';
import { createSsmClient, ssmQrKey } from '../adapters/outbound/ssm/qrKey.js';
import type { Identity } from '../application/ports/identity.js';
import type { QrKeyStore } from '../application/ports/qrKey.js';

export type Env = Record<string, string | undefined>;

// Design D9: local mode needs both flags. A deployed stack never has AWS_SAM_LOCAL, so it can't switch on there.
export function isLocalMode(env: Env = process.env): boolean {
  return env.LOCAL_AUTH === '1' && env.AWS_SAM_LOCAL === 'true';
}

// In local mode the caller comes from the x-debug-sub header and the fixture users, deployed from the verified token.
export const localUsers = (env: Env = process.env): FindLocalUser | undefined => (isLocalMode(env) ? findFixtureUser : undefined);

export const optionalEnv = (name: string) => process.env[name] || undefined;

export function requiredEnv(name: string): string {
  const value = optionalEnv(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

let dynamo: ReturnType<typeof createDynamoClient> | undefined;

// Locally DYNAMODB_ENDPOINT comes from local/env.json.
export function dynamoClient() {
  dynamo ??= createDynamoClient(optionalEnv('DYNAMODB_ENDPOINT'));
  return dynamo;
}

// Fail fast: an empty base would turn imageUrl into a bare key that no client can load.
export const imageBaseUrl = () => requiredEnv('IMAGE_BASE_URL');
export const tableName = () => requiredEnv('TABLE_NAME');

export const merchants = () => dynamoMerchants(dynamoClient(), tableName());
export const offers = () => dynamoOffers(dynamoClient(), tableName());
export const redemptions = () => dynamoRedemptions(dynamoClient(), tableName());
export const history = () => dynamoHistory(dynamoClient(), tableName());

type S3 = ReturnType<typeof createS3Client>;
let s3: S3 | undefined;
let s3Presign: S3 | undefined;

const s3For = (endpoint: string | undefined) =>
  createS3Client(
    endpoint ? { endpoint, accessKeyId: optionalEnv('S3_ACCESS_KEY_ID') ?? '', secretAccessKey: optionalEnv('S3_SECRET_ACCESS_KEY') ?? '' } : undefined,
  );

// For HeadObject and DeleteObject. Locally this is MinIO on the Docker network.
export function s3Client(): S3 {
  s3 ??= s3For(optionalEnv('S3_ENDPOINT'));
  return s3;
}

// For presigned POSTs. Locally this is MinIO at the address the emulator can reach (http://10.0.2.2:9000).
function s3PresignClient(): S3 {
  s3Presign ??= s3For(optionalEnv('S3_PUBLIC_ENDPOINT') ?? optionalEnv('S3_ENDPOINT'));
  return s3Presign;
}

export const images = () => s3Images({ client: s3Client(), presignClient: s3PresignClient(), bucket: requiredEnv('IMAGE_BUCKET') });

// QR_KEY from local/env.json is public, so only local mode may use it.
export function qrKeyStore(env: Env, ssm: Parameters<typeof ssmQrKey>[0]): QrKeyStore {
  return isLocalMode(env) && env.QR_KEY ? fixtureQrKey(env.QR_KEY) : ssmQrKey(ssm, env.QR_KEY_PARAMETER ?? '');
}

let qrStore: QrKeyStore | undefined;

export function qrKey(): Promise<Buffer> {
  qrStore ??= qrKeyStore(process.env, createSsmClient());
  return qrStore.qrKey();
}

export function identityFor(env: Env): Identity {
  return isLocalMode(env)
    ? fixtureIdentity
    : cognitoIdentity(createCognitoClient(), {
        consumerPoolId: env.CONSUMER_USER_POOL_ID ?? '',
        merchantPoolId: env.MERCHANT_USER_POOL_ID ?? '',
      });
}

let cachedIdentity: Identity | undefined;

export function identity(): Identity {
  cachedIdentity ??= identityFor(process.env);
  return cachedIdentity;
}
