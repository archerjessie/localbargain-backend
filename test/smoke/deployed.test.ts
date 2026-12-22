// End-to-end smoke test of the deployed stack (task 8.2). Run with `npm run test:smoke`; see vitest.smoke.config.ts.
// Needs AWS credentials with execute-api:Invoke and the Cognito admin calls, and a stack deployed with
// EnableSmokeTestAuth=true. It creates throwaway @example.com accounts and deletes them in afterAll.
//
// Deviation from the spec: the consumer signs up with SignUp, but is confirmed with AdminConfirmSignUp instead of the
// emailed code, because example.com addresses cannot receive mail (owner decision, "option B").
//
// Left behind after a run: the merchant's DynamoDB profile (no Cognito user, no offers) and one anonymised redemption.
// The deployer policy has no DynamoDB delete rights, by design.
import {
  AdminConfirmSignUpCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminRespondToAuthChallengeCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  SignUpCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectContract } from '../support/contract.js';

const REGION = 'ap-southeast-2';
const STACK = process.env.SMOKE_STACK ?? 'localbargain-dev';
const cognito = new CognitoIdentityProviderClient({ region: REGION });

// A valid 1x1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const LOCATION = { lat: -37.5622, lng: 143.8503 }; // Ballarat VIC, away from the owner's test merchant.
const DISPLAY_NAME = 'Smoke';

// Meets both pools' policy (upper, lower, digit, 8+). Never printed.
const password = () => `${randomBytes(18).toString('base64url')}Aa1!`;

const stamp = Date.now();
const merchantEmail = `smoke-merchant-${stamp}@example.com`;
const consumerEmail = `smoke-consumer-${stamp}@example.com`;

type Outputs = Record<'ApiUrl' | 'MerchantUserPoolId' | 'MerchantAppClientId' | 'ConsumerUserPoolId' | 'ConsumerAppClientId', string>;
let out: Outputs;
const state: {
  merchantId?: string;
  merchantToken?: string | undefined;
  consumerSignedUp?: boolean;
  consumerToken?: string | undefined;
  offerId?: string;
  qrValue?: string;
  redemptionId?: string;
} = {};

function readOutputs(): Outputs {
  const json = execFileSync(
    'aws',
    ['cloudformation', 'describe-stacks', '--region', REGION, '--stack-name', STACK, '--query', 'Stacks[0].Outputs', '--output', 'json'],
    { encoding: 'utf8' },
  );
  return Object.fromEntries((JSON.parse(json) as { OutputKey: string; OutputValue: string }[]).map((o) => [o.OutputKey, o.OutputValue])) as Outputs;
}

async function call(method: string, path: string, token: string | undefined, body?: unknown) {
  const response = await fetch(`${out.ApiUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  console.log(`[smoke] ${method} ${path} -> ${response.status}`);
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

// Signs the admin call with SigV4 through the operator script, exactly as an admin would create a merchant.
function adminCreateMerchant(body: unknown): { merchantId: string } {
  const dir = mkdtempSync(join(tmpdir(), 'lb-smoke-'));
  const file = join(dir, 'merchant.json').replaceAll('\\', '/');
  try {
    writeFileSync(file, JSON.stringify(body));
    const stdout = execFileSync('bash', ['scripts/admin-create-merchant.sh', file, STACK], { encoding: 'utf8' });
    // The script uses awscurl --fail-with-body, so reaching here means a 2xx, and 201 is the only 2xx in the contract.
    console.log('[smoke] POST /admin/merchants (SigV4) -> 201');
    return JSON.parse(stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function signIn(poolId: string, clientId: string, email: string, pass: string) {
  return cognito.send(
    new AdminInitiateAuthCommand({
      UserPoolId: poolId,
      ClientId: clientId,
      AuthFlow: 'ADMIN_USER_PASSWORD_AUTH',
      AuthParameters: { USERNAME: email, PASSWORD: pass },
    }),
  );
}

beforeAll(() => {
  out = readOutputs();
  for (const key of ['ApiUrl', 'MerchantUserPoolId', 'MerchantAppClientId', 'ConsumerUserPoolId', 'ConsumerAppClientId'] as const) {
    expect(out[key], `stack output ${key}`).toBeTruthy();
  }
  out.ApiUrl = out.ApiUrl.replace(/\/$/, '');
});

afterAll(async () => {
  const errors: unknown[] = [];
  const attempt = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      errors.push(error);
      console.error(`[smoke] cleanup ${name} failed: ${(error as Error).message}`);
    }
  };
  if (state.offerId && state.merchantToken) {
    await attempt('delete offer', async () => {
      const { status } = await call('DELETE', `/merchant/offers/${state.offerId}`, state.merchantToken);
      if (status !== 204 && status !== 404) throw new Error(`DELETE offer returned ${status}`);
    });
  }
  if (state.consumerToken) {
    await attempt('DELETE /me', async () => {
      const { status } = await call('DELETE', '/me', state.consumerToken);
      if (status !== 204) throw new Error(`DELETE /me returned ${status}`);
    });
  } else if (state.consumerSignedUp) {
    await attempt('delete consumer user', () =>
      cognito.send(new AdminDeleteUserCommand({ UserPoolId: out.ConsumerUserPoolId, Username: consumerEmail })),
    );
  }
  if (state.merchantId) {
    await attempt('delete merchant user', () =>
      cognito.send(new AdminDeleteUserCommand({ UserPoolId: out.MerchantUserPoolId, Username: merchantEmail })),
    );
  }
  if (errors.length) throw new Error(`${errors.length} cleanup step(s) failed`);
});

describe('deployed stack smoke test', () => {
  it('1. admin creates a merchant (SigV4)', () => {
    const body = adminCreateMerchant({
      name: `Smoke Test Shop ${stamp}`,
      shopType: 'cafe',
      street: '1 Smoke Test St',
      suburb: 'Ballarat',
      state: 'VIC',
      postcode: '3350',
      ...LOCATION,
      email: merchantEmail,
    });
    expectContract('POST', '/admin/merchants', 201, body);
    state.merchantId = body.merchantId;
  });

  it('2. merchant signs in with a temporary password and sets a new one', async () => {
    const temporary = password();
    await cognito.send(
      new AdminSetUserPasswordCommand({ UserPoolId: out.MerchantUserPoolId, Username: merchantEmail, Password: temporary, Permanent: false }),
    );
    const first = await signIn(out.MerchantUserPoolId, out.MerchantAppClientId, merchantEmail, temporary);
    expect(first.ChallengeName).toBe('NEW_PASSWORD_REQUIRED');
    const answered = await cognito.send(
      new AdminRespondToAuthChallengeCommand({
        UserPoolId: out.MerchantUserPoolId,
        ClientId: out.MerchantAppClientId,
        ChallengeName: 'NEW_PASSWORD_REQUIRED',
        Session: first.Session,
        ChallengeResponses: { USERNAME: merchantEmail, NEW_PASSWORD: password() },
      }),
    );
    state.merchantToken = answered.AuthenticationResult?.IdToken;
    expect(state.merchantToken).toBeTruthy();

    const me = await call('GET', '/merchant/me', state.merchantToken);
    expect(me.status).toBe(200);
    expectContract('GET', '/merchant/me', 200, me.body);
    expect(me.body.merchantId).toBe(state.merchantId);
  });

  it('3. merchant creates an offer with a price', async () => {
    const created = await call('POST', '/merchant/offers', state.merchantToken, {
      productName: 'Smoke test flat white',
      categoryId: 'coffee',
      percentOff: 25,
      originalPriceCents: 550,
    });
    expect(created.status).toBe(201);
    expectContract('POST', '/merchant/offers', 201, created.body);
    expect(created.body).toMatchObject({ originalPriceCents: 550, discountedPriceCents: 413, imageUrl: null, active: true });
    state.offerId = created.body.offerId;
  });

  it('4. merchant uploads and attaches an image (D11)', async () => {
    const path = `/merchant/offers/${state.offerId}/image`;
    const presigned = await call('POST', path, state.merchantToken, { contentType: 'image/png' });
    expect(presigned.status).toBe(201);
    expectContract('POST', '/merchant/offers/{offerId}/image', 201, presigned.body);

    const form = new FormData();
    for (const [name, value] of Object.entries(presigned.body.upload.fields as Record<string, string>)) form.append(name, value);
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'smoke.png');
    const upload = await fetch(presigned.body.upload.url, { method: 'POST', body: form });
    console.log(`[smoke] POST <presigned S3 upload> -> ${upload.status}`);
    expect(upload.ok, await upload.text()).toBe(true);

    const patched = await call('PATCH', `/merchant/offers/${state.offerId}`, state.merchantToken, { imageKey: presigned.body.imageKey });
    expect(patched.status).toBe(200);
    expectContract('PATCH', '/merchant/offers/{offerId}', 200, patched.body);
    expect(patched.body.imageUrl).toEqual(expect.any(String));
  });

  it('5. consumer signs up and is confirmed (AdminConfirmSignUp, not the email code)', async () => {
    const pass = password();
    await cognito.send(
      new SignUpCommand({
        ClientId: out.ConsumerAppClientId,
        Username: consumerEmail,
        Password: pass,
        UserAttributes: [
          { Name: 'email', Value: consumerEmail },
          { Name: 'given_name', Value: DISPLAY_NAME },
        ],
      }),
    );
    state.consumerSignedUp = true;
    await cognito.send(new AdminConfirmSignUpCommand({ UserPoolId: out.ConsumerUserPoolId, Username: consumerEmail }));
    const auth = await signIn(out.ConsumerUserPoolId, out.ConsumerAppClientId, consumerEmail, pass);
    state.consumerToken = auth.AuthenticationResult?.IdToken;
    expect(state.consumerToken).toBeTruthy();

    const me = await call('GET', '/me', state.consumerToken);
    expect(me.status).toBe(200);
    expectContract('GET', '/me', 200, me.body);
    expect(me.body).toMatchObject({ email: consumerEmail, displayName: DISPLAY_NAME });
  });

  it('6. discovery shows the offer with both prices and an image that loads through CloudFront', async () => {
    const found = await call('GET', `/discovery?lat=${LOCATION.lat}&lng=${LOCATION.lng}&radiusMetres=1000`, state.consumerToken);
    expect(found.status).toBe(200);
    expectContract('GET', '/discovery', 200, found.body);
    const merchant = found.body.items.find((m: { merchantId: string }) => m.merchantId === state.merchantId);
    expect(merchant, 'merchant in discovery').toBeDefined();
    const offer = merchant.offers.find((o: { offerId: string }) => o.offerId === state.offerId);
    expect(offer).toMatchObject({ originalPriceCents: 550, discountedPriceCents: 413, imageUrl: expect.any(String) });

    const image = await fetch(offer.imageUrl);
    console.log(`[smoke] GET <imageUrl> -> ${image.status} ${image.headers.get('content-type')} via ${image.headers.get('via')}`);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('via') ?? image.headers.get('x-cache') ?? '').toMatch(/cloudfront/i);
    expect(Buffer.from(await image.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('7. consumer gets the QR value for the offer', async () => {
    const qr = await call('GET', `/merchants/${state.merchantId}/offers/${state.offerId}/qr`, state.consumerToken);
    expect(qr.status).toBe(200);
    expectContract('GET', '/merchants/{merchantId}/offers/{offerId}/qr', 200, qr.body);
    state.qrValue = qr.body.qrValue;
  });

  it('8. merchant scans the QR value and records a redemption', async () => {
    const recorded = await call('POST', '/merchant/redemptions', state.merchantToken, { qrValue: state.qrValue });
    expect(recorded.status).toBe(201);
    expectContract('POST', '/merchant/redemptions', 201, recorded.body);
    expect(recorded.body).toMatchObject({ offerId: state.offerId, originalPriceCents: 550, discountedPriceCents: 413, displayName: DISPLAY_NAME });
    state.redemptionId = recorded.body.redemptionId;
  });

  it('9. both histories show the redemption, and the merchant view has no consumer email', async () => {
    const mine = await call('GET', '/me/redemptions', state.consumerToken);
    expect(mine.status).toBe(200);
    expectContract('GET', '/me/redemptions', 200, mine.body);
    expect(mine.body.items.map((r: { redemptionId: string }) => r.redemptionId)).toContain(state.redemptionId);

    const shop = await call('GET', '/merchant/redemptions', state.merchantToken);
    expect(shop.status).toBe(200);
    expectContract('GET', '/merchant/redemptions', 200, shop.body);
    const item = shop.body.items.find((r: { redemptionId: string }) => r.redemptionId === state.redemptionId);
    expect(item).toMatchObject({ displayName: DISPLAY_NAME });
    expect(JSON.stringify(shop.body)).not.toContain(consumerEmail);
  });
});
