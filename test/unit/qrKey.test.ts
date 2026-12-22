import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it, vi } from 'vitest';
import { fixtureQrKey } from '../../src/adapters/outbound/fixture/qrKey.js';
import { ssmQrKey } from '../../src/adapters/outbound/ssm/qrKey.js';
import { qrKeyStore } from '../../src/handlers/wiring.js';

const localKey = Buffer.alloc(32, 1).toString('base64');
const ssmKey = Buffer.alloc(32, 2).toString('base64');

function fakeSsm(...answers: (string | Error)[]) {
  const send = vi.fn<(command: unknown) => Promise<{ Parameter: { Value: string | undefined } }>>(async () => {
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return { Parameter: { Value: answer } };
  });
  return { client: { send } as unknown as SSMClient, send };
}

describe('ssmQrKey', () => {
  it('reads the parameter with decryption, once per cold start', async () => {
    const { client, send } = fakeSsm(ssmKey);
    const store = ssmQrKey(client, '/k');
    expect(await store.qrKey()).toEqual(Buffer.alloc(32, 2));
    expect(await store.qrKey()).toEqual(Buffer.alloc(32, 2));
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]![0] as unknown as GetParameterCommand;
    expect(command.input).toEqual({ Name: '/k', WithDecryption: true });
  });

  it('retries on the next call after a failed load', async () => {
    const { client, send } = fakeSsm(new Error('throttled'), ssmKey);
    const store = ssmQrKey(client, '/k');
    await expect(store.qrKey()).rejects.toThrow('throttled');
    expect(await store.qrKey()).toEqual(Buffer.alloc(32, 2));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('refuses a parameter with no value', async () => {
    await expect(ssmQrKey(fakeSsm('').client, '/k').qrKey()).rejects.toThrow(/no value/);
  });

  it('refuses a key that does not decode to 32 bytes', async () => {
    await expect(ssmQrKey(fakeSsm('c2hvcnQ=').client, '/k').qrKey()).rejects.toThrow(/32 bytes/);
  });
});

describe('fixtureQrKey', () => {
  it('decodes the local key', async () => {
    expect(await fixtureQrKey(localKey).qrKey()).toEqual(Buffer.alloc(32, 1));
  });

  it('refuses a key that does not decode to 32 bytes', async () => {
    await expect(fixtureQrKey('c2hvcnQ=').qrKey()).rejects.toThrow(/32 bytes/);
  });
});

describe('qrKeyStore', () => {
  it('uses QR_KEY in local mode', async () => {
    const { client, send } = fakeSsm(ssmKey);
    const store = qrKeyStore({ LOCAL_AUTH: '1', AWS_SAM_LOCAL: 'true', QR_KEY: localKey }, client);
    expect(await store.qrKey()).toEqual(Buffer.alloc(32, 1));
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores QR_KEY when deployed and reads SSM instead', async () => {
    const { client, send } = fakeSsm(ssmKey);
    const store = qrKeyStore({ LOCAL_AUTH: '1', QR_KEY: localKey, QR_KEY_PARAMETER: '/k' }, client);
    expect(await store.qrKey()).toEqual(Buffer.alloc(32, 2));
    expect((send.mock.calls[0]![0] as unknown as GetParameterCommand).input.Name).toBe('/k');
  });
});
