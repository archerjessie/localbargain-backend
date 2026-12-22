import type { QrKeyStore } from '../../../application/ports/qrKey.js';
import { decodeQrKey } from '../../../domain/qr.js';

// QR_KEY from local/env.json is public, so only local mode may use it.
export function fixtureQrKey(encoded: string): QrKeyStore {
  return { qrKey: async () => decodeQrKey(encoded) };
}
