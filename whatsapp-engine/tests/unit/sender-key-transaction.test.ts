import { describe, expect, it } from 'vitest';
import { initAuthCreds } from '../../src/waweb/WaCreds.js';
import { SenderKeyCipher } from '../../src/signal/SenderKeyCipher.js';
import { SenderKeyStore } from '../../src/signal/SenderKeyStore.js';

const groupJid = 'status@broadcast';
const authorJid = '12345678901234:0@lid';

async function setupPair() {
  const authorCreds = initAuthCreds();
  const recipientCreds = initAuthCreds();
  const authorCipher = new SenderKeyCipher(new SenderKeyStore(authorCreds));
  const recipientStore = new SenderKeyStore(recipientCreds);
  const recipientCipher = new SenderKeyCipher(recipientStore);
  return { authorCipher, recipientCipher, recipientStore };
}

describe('Sender-key decrypt transactions', () => {
  it('does not consume the iteration when plaintext verification fails', async () => {
    const { authorCipher, recipientCipher } = await setupPair();
    const { ciphertext, skdm } = await authorCipher.encryptForGroup(
      groupJid,
      authorJid,
      Buffer.from('status payload must survive corrupt duplicates'),
    );
    await recipientCipher.processDistribution(groupJid, authorJid, Buffer.from(skdm, 'base64'));

    // A bit-flipped duplicate of the same frame (transport corruption or a
    // redelivery mangled in flight) must reject — without burning the chain.
    const tampered = Buffer.from(ciphertext);
    tampered[20] = tampered[20]! ^ 0xff;
    await expect(recipientCipher.decrypt(tampered, groupJid, authorJid)).rejects.toThrow();

    // The authentic redelivery of the SAME frame must still decrypt. Before
    // the transactional fix, the failed attempt had already ratcheted the
    // live state past this iteration, so the redelivery died with
    // "skmsg iteration 0 already consumed" — the dominant production noise
    // feeding the status decrypt-retry storm.
    const plain = await recipientCipher.decrypt(Buffer.from(ciphertext), groupJid, authorJid);
    expect(plain.toString()).toBe('status payload must survive corrupt duplicates');
  });

  it('still consumes the iteration after a SUCCESSFUL decrypt (forward secrecy)', async () => {
    const { authorCipher, recipientCipher } = await setupPair();
    const { ciphertext, skdm } = await authorCipher.encryptForGroup(
      groupJid,
      authorJid,
      Buffer.from('one-shot'),
    );
    await recipientCipher.processDistribution(groupJid, authorJid, Buffer.from(skdm, 'base64'));

    const plain = await recipientCipher.decrypt(Buffer.from(ciphertext), groupJid, authorJid);
    expect(plain.toString()).toBe('one-shot');

    // A replay of the same already-decrypted frame is expected to fail —
    // the key was legitimately consumed. This noise is harmless (the content
    // is already in hand) and must not be "fixed" by weakening forward secrecy.
    await expect(
      recipientCipher.decrypt(Buffer.from(ciphertext), groupJid, authorJid),
    ).rejects.toThrow(/already consumed/);
  });

  it('a corrupt LATER frame cannot burn the skipped keys of earlier ones', async () => {
    const { authorCipher, recipientCipher } = await setupPair();
    const first = await authorCipher.encryptForGroup(groupJid, authorJid, Buffer.from('m0'));
    await recipientCipher.processDistribution(groupJid, authorJid, Buffer.from(first.skdm, 'base64'));

    // Iteration 0 and 1 never arrive; a CORRUPT iteration-2 frame arrives
    // first. Walking the chain to iteration 2 stashes keys 0/1 — and the
    // failure must not wipe that stash, or the late originals can never read.
    const second = await authorCipher.encryptForGroup(groupJid, authorJid, Buffer.from('m1'));
    const third = await authorCipher.encryptForGroup(groupJid, authorJid, Buffer.from('m2'));
    const tamperedThird = Buffer.from(third.ciphertext);
    tamperedThird[20] = tamperedThird[20]! ^ 0xff;
    await expect(recipientCipher.decrypt(tamperedThird, groupJid, authorJid)).rejects.toThrow();

    // The late authentic iterations 0 and 1 must still decrypt.
    expect(
      (await recipientCipher.decrypt(Buffer.from(first.ciphertext), groupJid, authorJid)).toString(),
    ).toBe('m0');
    expect(
      (await recipientCipher.decrypt(Buffer.from(second.ciphertext), groupJid, authorJid)).toString(),
    ).toBe('m1');
    // And the authentic iteration-2 frame as well.
    expect(
      (await recipientCipher.decrypt(Buffer.from(third.ciphertext), groupJid, authorJid)).toString(),
    ).toBe('m2');
  });
});
