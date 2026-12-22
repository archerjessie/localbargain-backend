import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import type { Pool } from '../../../application/ports/identity.js';
import { json, type JsonResponse } from './responses.js';

export interface Caller {
  sub: string;
  email: string;
  displayName?: string;
}

export type CallerResult = { ok: true; caller: Caller } | { ok: false; response: JsonResponse };

// Local mode (design D9) only: finds a fixture user by the x-debug-sub header. main/ passes it in local mode, never deployed.
export type FindLocalUser = (sub: string, pool: Pool) => Caller | undefined;

// Same body API Gateway's JWT authorizer sends, so clients see one 401 shape locally and deployed.
const unauthorized: CallerResult = { ok: false, response: json(401, { message: 'Unauthorized' }) };

export function getCaller(event: APIGatewayProxyEventV2WithJWTAuthorizer, pool: Pool, findLocalUser?: FindLocalUser): CallerResult {
  if (findLocalUser) {
    // sam local title-cases header names (X-Debug-Sub), and deployed HTTP APIs lowercase them.
    const header = Object.entries(event.headers ?? {}).find(([name]) => name.toLowerCase() === 'x-debug-sub')?.[1];
    const user = findLocalUser(header ?? '', pool);
    return user ? { ok: true, caller: { sub: user.sub, email: user.email, ...(user.displayName ? { displayName: user.displayName } : {}) } } : unauthorized;
  }
  // The authorizer already checked the signature, issuer, and audience, so the pool is right (design D3).
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  // Only ID tokens carry email and given_name (openapi.yaml asks for the ID token).
  if (!claims || claims.token_use !== 'id' || typeof claims.sub !== 'string' || typeof claims.email !== 'string') {
    return unauthorized;
  }
  const displayName = typeof claims.given_name === 'string' ? claims.given_name : undefined;
  return { ok: true, caller: { sub: claims.sub, email: claims.email, ...(displayName ? { displayName } : {}) } };
}
