import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BinaryNode } from '../../src/protocol/binary/BinaryNode.js';
import { WaProto } from '../../src/protocol/proto/WaProto.js';
import { SessionCipher } from '../../src/signal/SessionCipher.js';
import { initAuthCreds } from '../../src/waweb/WaCreds.js';
import { WaClient } from '../../src/waweb/WaClient.js';

type TestClient = WaClient & {
  dispatchStanza: (node: BinaryNode) => Promise<void>;
  ackMessageNode: (node: BinaryNode) => Promise<void>;
  sendRetryRequest: (node: BinaryNode, force?: boolean) => Promise<void>;
};

function makeClient(): { client: TestClient; retrySpy: ReturnType<typeof vi.fn> } {
  const creds = initAuthCreds();
  creds.me = { id: '1234567890123:0@lid', name: 'test' };
  const client = new WaClient(creds, { sessionId: 'test_decrypt_replay' }) as TestClient;
  client.ackMessageNode = async () => undefined;
  const retrySpy = vi.fn(async () => undefined);
  client.sendRetryRequest = retrySpy;
  return { client, retrySpy };
}

function encryptedStanza(id: string, type = 'msg'): BinaryNode {
  return {
    tag: 'message',
    attrs: {
      id,
      from: 'status@broadcast',
      participant: '999888777:0@lid',
      t: '1798100000',
    },
    content: [
      {
        tag: 'enc',
        attrs: { type },
        content: Buffer.from([9, 9, 9]),
      },
    ],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('incoming decrypt replay suppression', () => {
  it('does not request a retry for a consumed pairwise key', async () => {
    const { client, retrySpy } = makeClient();
    vi.spyOn(SessionCipher.prototype, 'decryptWhisperMessage').mockRejectedValue(
      new Error('Key used already'),
    );

    await client.dispatchStanza(encryptedStanza('CONSUMED_PAIRWISE'));

    expect(retrySpy).not.toHaveBeenCalled();
  });

  it('still requests a retry when the pairwise key was never filled', async () => {
    const { client, retrySpy } = makeClient();
    vi.spyOn(SessionCipher.prototype, 'decryptWhisperMessage').mockRejectedValue(
      new Error('Key never filled'),
    );

    await client.dispatchStanza(encryptedStanza('NEVER_FILLED'));

    expect(retrySpy).toHaveBeenCalledTimes(1);
  });

  it('suppresses a duplicate failure after another copy decrypted successfully', async () => {
    const { client, retrySpy } = makeClient();
    const encoded = await WaProto.encodeMessage({ conversation: 'hello' });
    const padded = Buffer.concat([encoded, Buffer.from([1])]);
    const decryptSpy = vi
      .spyOn(SessionCipher.prototype, 'decryptWhisperMessage')
      .mockResolvedValueOnce(padded)
      .mockRejectedValue(new Error('Key used already'));

    await client.dispatchStanza(encryptedStanza('DUPLICATE_AFTER_SUCCESS'));
    await client.dispatchStanza(encryptedStanza('DUPLICATE_AFTER_SUCCESS'));

    expect(decryptSpy).toHaveBeenCalledTimes(1);
    expect(retrySpy).not.toHaveBeenCalled();
  });

  it('does not request a retry for a consumed sender-key iteration', async () => {
    const { client, retrySpy } = makeClient();
    const cipher = (client as unknown as { senderKeyCipher: { decrypt: unknown } }).senderKeyCipher;
    cipher.decrypt = vi.fn().mockRejectedValue(new Error('skmsg iteration 2 already consumed (at 3)'));

    await client.dispatchStanza(encryptedStanza('CONSUMED_SKMSG', 'skmsg'));

    expect(retrySpy).not.toHaveBeenCalled();
  });

  it('still buffers and retries a genuinely missing sender key', async () => {
    const { client, retrySpy } = makeClient();
    const cipher = (client as unknown as { senderKeyCipher: { decrypt: unknown } }).senderKeyCipher;
    cipher.decrypt = vi.fn().mockRejectedValue(new Error('No sender key for status@broadcast::999@lid'));
    const bufferSpy = vi.spyOn(
      client as unknown as { bufferUndecryptable: (node: BinaryNode) => void },
      'bufferUndecryptable',
    );

    await client.dispatchStanza(encryptedStanza('MISSING_SKMSG', 'skmsg'));

    expect(bufferSpy).toHaveBeenCalledTimes(1);
    expect(retrySpy).toHaveBeenCalledTimes(1);
  });
});
