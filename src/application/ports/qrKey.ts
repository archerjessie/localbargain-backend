// The HMAC key that signs and verifies QR values (design D10).
export interface QrKeyStore {
  qrKey(): Promise<Buffer>;
}
