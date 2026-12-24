import { describe, expect, it } from 'vitest';
import { generateWaKeyPair, initAuthCreds, type WaCreds } from '../../src/waweb/WaCreds.js';
import { prefixKeyInPublicKey, SignalStore } from '../../src/signal/SignalStore.js';
import { SessionBuilder, type DeviceBundle } from '../../src/signal/SessionBuilder.js';
import { SessionCipher } from '../../src/signal/SessionCipher.js';

const aliceJid = '111111111111:0@lid';
const bobJid = '222222222222:0@lid';

function bundleFor(creds: WaCreds, preKeyId: number): DeviceBundle {
  const preKey = creds.preKeys?.[String(preKeyId)];
  if (!preKey) throw new Error('test prekey missing');
  return {
    registrationId: creds.registrationId,
    identityKey: prefixKeyInPublicKey(creds.signedIdentityKey.public),
    signedPreKey: {
      keyId: creds.signedPreKey.keyId,
      publicKey: prefixKeyInPublicKey(creds.signedPreKey.keyPair.public),
      signature: creds.signedPreKey.signature,
    },
    preKey: {
      keyId: preKeyId,
      publicKey: prefixKeyInPublicKey(preKey.public),
    },
  };
}

async function establishPair() {
  const aliceCreds = initAuthCreds();
  const bobCreds = initAuthCreds();
  bobCreds.preKeys = { '7': generateWaKeyPair() };
  const aliceStore = new SignalStore(aliceCreds);
  const bobStore = new SignalStore(bobCreds);
  const alice = new SessionCipher(aliceStore, bobJid);
  const bob = new SessionCipher(bobStore, aliceJid);

  await new SessionBuilder(aliceStore, bobJid).initOutgoing(bundleFor(bobCreds, 7));

  // Bootstrap X3DH, then exchange one reply so Alice clears pendingPreKey and
  // later frames are normal `msg` ciphertexts rather than fresh pkmsg bundles.
  const first = await alice.encrypt(Buffer.from('bootstrap'));
  expect(first.type).toBe('pkmsg');
  expect((await bob.decryptPreKeyWhisperMessage(first.body)).toString()).toBe('bootstrap');
  const reply = await bob.encrypt(Buffer.from('reply'));
  expect((await alice.decryptWhisperMessage(reply.body)).toString()).toBe('reply');

  return { alice, bob };
}

describe('Signal decrypt transactions', () => {
  it('does not consume a message key when MAC verification fails', async () => {
    const { alice, bob } = await establishPair();
    const wire = await alice.encrypt(Buffer.from('must survive a bad duplicate'));
    expect(wire.type).toBe('msg');

    const tampered = Buffer.from(wire.body);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
    await expect(bob.decryptWhisperMessage(tampered)).rejects.toThrow();

    // The same authentic ciphertext must still decrypt afterwards. Before the
    // transactional fix the failed attempt deleted the chain key in memory and
    // this retry permanently failed with “Key used already or never filled”.
    await expect(bob.decryptWhisperMessage(Buffer.from(wire.body))).resolves.toEqual(
      Buffer.from('must survive a bad duplicate'),
    );
  });
});
