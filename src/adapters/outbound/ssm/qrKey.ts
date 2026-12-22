import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import type { QrKeyStore } from '../../../application/ports/qrKey.js';
import { decodeQrKey } from '../../../domain/qr.js';

// Read once per cold start (design D10).
export function ssmQrKey(client: SSMClient, parameterName: string): QrKeyStore {
  async function load(): Promise<Buffer> {
    const { Parameter } = await client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    if (!Parameter?.Value) throw new Error(`SSM parameter ${parameterName} has no value`);
    return decodeQrKey(Parameter.Value);
  }

  let cached: Promise<Buffer> | undefined;
  return {
    qrKey() {
      // Forget a failed load, so the next request retries instead of failing until the next cold start.
      cached ??= load().catch((error: unknown) => {
        cached = undefined;
        throw error;
      });
      return cached;
    },
  };
}

export const createSsmClient = () => new SSMClient({});
