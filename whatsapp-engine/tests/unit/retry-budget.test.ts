import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { initAuthCreds } from '../../src/waweb/WaCreds.js';
import { WaClient } from '../../src/waweb/WaClient.js';
import type { BinaryNode } from '../../src/protocol/binary/BinaryNode.js';

const cleanup: string[] = [];

function makeClient(sessionId: string) {
  const creds = initAuthCreds();
  creds.me = { id: '1234567890123:0@lid', name: 'test' };
  const client = new WaClient(creds, { sessionId }) as unknown as {
    sendNode: (node: BinaryNode) => Promise<void>;
    sendRetryRequest: (node: BinaryNode, force?: boolean) => Promise<void>;
    flushRetryRequestCounters: () => void;
    sent: BinaryNode[];
  };
  client.sent = [];
  client.sendNode = async (node) => {
    client.sent.push(node);
  };
  return client;
}

function stanza(id: string, encCount?: number): BinaryNode {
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
        attrs: { type: 'msg', ...(encCount ? { count: String(encCount) } : {}) },
        content: Buffer.from([1, 2, 3]),
      },
    ],
  };
}

function budgetFile(sessionId: string): string {
  return path.join(process.cwd(), 'data', 'retry-counters', `${sessionId}.json`);
}

afterEach(() => {
  for (const file of cleanup.splice(0)) fs.rmSync(file, { force: true });
});

describe('incoming decrypt retry budget', () => {
  it('sends at most five retry requests for the same stanza', async () => {
    const sid = `test_retry_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    cleanup.push(budgetFile(sid));
    const client = makeClient(sid);

    for (let i = 0; i < 7; i++) await client.sendRetryRequest(stanza('M1'));

    expect(client.sent).toHaveLength(5);
    expect(
      client.sent.map((n) => {
        const retry = (n.content as BinaryNode[]).find((c) => c.tag === 'retry');
        return retry?.attrs.count;
      }),
    ).toEqual(['1', '2', '3', '4', '5']);
  });

  it('continues from the retry count already carried by the resent ciphertext', async () => {
    const sid = `test_retry_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    cleanup.push(budgetFile(sid));
    const client = makeClient(sid);

    await client.sendRetryRequest(stanza('M2', 4));
    await client.sendRetryRequest(stanza('M2', 5));

    expect(client.sent).toHaveLength(1);
    const retry = (client.sent[0]!.content as BinaryNode[]).find((c) => c.tag === 'retry');
    expect(retry?.attrs.count).toBe('5');
  });

  it('shares one budget between fanout and PN/LID pairwise resend forms', async () => {
    const sid = `test_retry_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    cleanup.push(budgetFile(sid));
    const client = makeClient(sid);
    const fanout = stanza('M_ALIAS');
    fanout.attrs.participant_pn = '201097165563';
    fanout.attrs.participant_lid = '999888777:0@lid';
    const pairwise = stanza('M_ALIAS');
    delete pairwise.attrs.participant;
    pairwise.attrs.from = '999888777:0@lid';

    for (let i = 0; i < 3; i++) await client.sendRetryRequest(fanout);
    for (let i = 0; i < 5; i++) await client.sendRetryRequest(pairwise);

    expect(client.sent).toHaveLength(5);
  });

  it('keeps the budget across socket/client restarts', async () => {
    const sid = `test_retry_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const file = budgetFile(sid);
    cleanup.push(file);
    const first = makeClient(sid);
    await first.sendRetryRequest(stanza('M3'));
    first.flushRetryRequestCounters();
    expect(fs.existsSync(file)).toBe(true);

    const second = makeClient(sid);
    await second.sendRetryRequest(stanza('M3'));
    expect(second.sent).toHaveLength(1);
    const retry = (second.sent[0]!.content as BinaryNode[]).find((c) => c.tag === 'retry');
    expect(retry?.attrs.count).toBe('2');
  });
});
