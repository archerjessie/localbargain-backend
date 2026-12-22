// Mirrors the `Error.code` enum in openapi.yaml.
export type ErrorCode =
  | 'validation_error'
  | 'invalid_qr'
  | 'not_found'
  | 'consumer_not_found'
  | 'conflict'
  | 'offer_unavailable'
  | 'internal_error';
