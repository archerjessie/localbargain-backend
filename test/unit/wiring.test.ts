import { describe, expect, it } from 'vitest';
import { fixtureIdentity } from '../../src/adapters/outbound/fixture/identity.js';
import { identityFor } from '../../src/handlers/wiring.js';

describe('identityFor', () => {
  it('uses the fixture identity in local mode', () => {
    expect(identityFor({ LOCAL_AUTH: '1', AWS_SAM_LOCAL: 'true' })).toBe(fixtureIdentity);
  });

  it('uses Cognito when deployed, even with LOCAL_AUTH set', () => {
    expect(identityFor({ LOCAL_AUTH: '1', CONSUMER_USER_POOL_ID: 'c', MERCHANT_USER_POOL_ID: 'm' })).not.toBe(fixtureIdentity);
  });
});
