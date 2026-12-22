// Discovery Lambda entry point (design D2).
import { discoveryRoutes } from '../adapters/inbound/http/discoveryRoutes.js';
import { imageBaseUrl, localUsers, merchants } from './adapters.js';

export const handler = discoveryRoutes({
  findLocalUser: () => localUsers(),
  shopReads: () => ({ merchants: merchants(), imageBaseUrl: imageBaseUrl() }),
});
