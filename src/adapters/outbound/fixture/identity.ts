// Local mode (design D9): the fixture users in local/users.json stand in for Cognito.
import type { Identity } from '../../../application/ports/identity.js';
import { findFixtureUser } from '../../../identity/fixture.js';

export const fixtureIdentity: Identity = {
  async getConsumer(sub) {
    const user = findFixtureUser(sub, 'consumer');
    return user ? { sub: user.sub, displayName: user.displayName } : null;
  },
  // shortcut: local DELETE /me anonymises redemptions but keeps the fixture user, so the account can sign in again locally
  async disableConsumer() {},
  async deleteConsumer() {},
  async createMerchant() {
    throw new Error('Admin routes are not used in local mode; seed-local.ts writes merchants directly');
  },
  async findMerchantSub() {
    return null;
  },
  async deleteMerchant() {},
};
