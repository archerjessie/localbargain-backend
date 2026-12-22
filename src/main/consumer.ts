// Consumer Lambda entry point (design D2).
import { consumerRoutes } from '../adapters/inbound/http/consumerRoutes.js';
import { history, identity, localUsers, offers, qrKey, redemptions } from './adapters.js';

export const handler = consumerRoutes({
  findLocalUser: () => localUsers(),
  account: () => ({ identity: identity(), redemptions: redemptions() }),
  qr: () => ({ offers: offers(), qrKeys: { qrKey } }),
  history: () => history(),
});
