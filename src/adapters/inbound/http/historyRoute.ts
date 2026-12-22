// GET /me/redemptions and GET /merchant/redemptions differ only in whose history they read and how it is shown.
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { InvalidCursorError, type HistoryPage } from '../../../application/ports/history.js';
import type { Redemption } from '../../../domain/types.js';
import type { CallerResult } from './caller.js';
import { errorResponse, json } from './responses.js';
import type { Route } from './router.js';
import { cursorQuery, parseRequest } from './validation.js';

export function historyRoute(
  getCaller: (event: APIGatewayProxyEventV2WithJWTAuthorizer) => CallerResult,
  read: (sub: string, cursor?: string) => Promise<HistoryPage>,
  view: (redemption: Redemption) => object,
): Route {
  return async (event) => {
    const caller = getCaller(event);
    if (!caller.ok) return caller.response;
    const query = parseRequest(cursorQuery, event.queryStringParameters ?? {});
    if (!query.ok) return query.response;
    try {
      const { items, nextCursor } = await read(caller.caller.sub, query.data.cursor);
      return json(200, { items: items.map(view), ...(nextCursor ? { nextCursor } : {}) });
    } catch (error) {
      if (error instanceof InvalidCursorError) return errorResponse(400, 'validation_error', 'cursor is not a valid cursor for this history');
      throw error;
    }
  };
}
