import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { BufferJSON, FileCredsStore, initAuthCreds } from '../../src/waweb/WaCreds.js';
import { SenderKeyStore } from '../../src/signal/SenderKeyStore.js';

const dirs: string[] = [];

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavixa-creds-test-'));
  dirs.push(dir);
  return { dir, store: new FileCredsStore(dir) };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('FileCredsStore incremental serialization', () => {
  it('matches full JSON.stringify output and honors copy-on-write entry replacement', () => {
    const { dir, store } = tempStore();
    const creds = initAuthCreds() as ReturnType<typeof initAuthCreds> & {
      signalSessions: Record<string, unknown>;
      signalSenderKeys: Record<string, unknown>;
    };
    creds.signalSessions = {
      'peer:0@lid': { version: 'v1', _sessions: { a: { marker: 'one' } } },
      'other:0@lid': { version: 'v1', _sessions: { b: { marker: 'cached' } } },
    };
    creds.signalSenderKeys = {
      'status@broadcast::peer:0@lid': {
        keyId: 1,
        iteration: 1,
        chainKey: 'aa=',
        signingKey: 'bb=',
        messageKeys: { '1': 'cc=' },
      },
    };

    store.saveSync('s', creds);
    const file = path.join(dir, 's.json');
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(creds, BufferJSON.replacer));

    // Mutations of the large maps are committed by replacing the entry object;
    // the next save must emit the replacement while retaining untouched peers.
    creds.signalSessions['peer:0@lid'] = { version: 'v1', _sessions: { a: { marker: 'two' } } };
    const senderName = 'status@broadcast::peer:0@lid';
    const senderStore = new SenderKeyStore(creds);
    const senderState = senderStore.load(senderName)!;
    senderState.iteration = 2;
    const beforeCommit = creds.signalSenderKeys[senderName];
    senderStore.store(senderName, senderState);
    expect(creds.signalSenderKeys[senderName]).not.toBe(beforeCommit);
    store.saveSync('s', creds);
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(creds, BufferJSON.replacer));
  });
});
