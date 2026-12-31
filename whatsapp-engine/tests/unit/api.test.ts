import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import { createRoutes } from '../../src/api/routes.js';
import { MemorySessionStore } from '../../src/session/SessionStore.js';
import { KeyStore } from '../../src/identity/KeyStore.js';
import { Session } from '../../src/session/Session.js';
import { MessageManager } from '../../src/message/MessageManager.js';
import { MessageRateLimiter } from '../../src/safety/MessageRateLimiter.js';
import { ConsentManager } from '../../src/safety/ConsentManager.js';
import { IdempotencyManager } from '../../src/safety/IdempotencyManager.js';
import { HealthMonitor } from '../../src/monitoring/HealthMonitor.js';
import { MetricsCollector } from '../../src/monitoring/MetricsCollector.js';
import {
  bareWireJid,
  encMediaType,
  incomingDecryptCacheKey,
  isHostedOrVirtualDevice,
  isConsumedPairwiseError,
  isConsumedSkmsgError,
  parseGroupParticipant,
  participantListHashV2,
  protocolEditAttribute,
  shouldForceRetrySessionReplace,
  shouldIncludeDeviceIdentityForType,
} from '../../src/waweb/WaClient.js';
import http from 'http';

describe('Internal REST API & Endpoint Contracts', () => {
  const store = new MemorySessionStore();
  const keyStore = new KeyStore('3'.repeat(64));
  const activeSessions = new Map<string, Session>();
  const messageManager = new MessageManager();
  const rateLimiter = new MessageRateLimiter();
  const consentManager = new ConsentManager();
  const idempotencyManager = new IdempotencyManager(24 * 60 * 60 * 1000, null);
  const healthMonitor = new HealthMonitor();
  const metrics = MetricsCollector.getInstance();

  const app = express();
  app.use(express.json());
  const router = createRoutes({
    store,
    keyStore,
    activeSessions,
    messageManager,
    rateLimiter,
    consentManager,
    idempotencyManager,
    healthMonitor,
    metrics,
    workerId: 'test-worker',
  });
  app.use('/', router);

  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /health returns public cluster health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.engine).toBe('wavixa-independent-engine');
  });

  it('Protected routes reject requests without valid Bearer token', async () => {
    const res = await fetch(`${baseUrl}/internal/sessions`);
    expect(res.status).toBe(401);
  });

  it('POST /internal/sessions creates a session slot', async () => {
    const res = await fetch(`${baseUrl}/internal/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wavixa-local-api-key-2026',
      },
      body: JSON.stringify({ sessionId: 'session_api_test_1', userId: '10' }),
    });

    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.data.sessionId).toBe('session_api_test_1');
  });

  it('POST /internal/messages/send rejects send when no WhatsApp session is connected', async () => {
    const sendPayload = {
      sessionId: 'session_api_test_1',
      to: '201011679726',
      message: 'Hello API test',
      clientMessageId: 'unique_uuid_test_999',
    };

    // The engine must NOT report a send as successful without a live,
    // authenticated WhatsApp session — it must honestly refuse.
    const res1 = await fetch(`${baseUrl}/internal/messages/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wavixa-local-api-key-2026',
      },
      body: JSON.stringify(sendPayload),
    });

    const data1 = await res1.json();
    expect(res1.status).toBe(409);
    expect(data1.success).toBe(false);
    expect(data1.message).toMatch(/not connected/i);
  });

  it('GET /internal/idempotency/:sessionId/:token reports token lifecycle state', async () => {
    const authHeaders = { Authorization: 'Bearer wavixa-local-api-key-2026' };

    const unknownRes = await fetch(`${baseUrl}/internal/idempotency/sess_x/tok_missing`, { headers: authHeaders });
    expect(unknownRes.status).toBe(200);
    expect(await unknownRes.json()).toMatchObject({ success: true, state: 'unknown', messageId: null });

    idempotencyManager.acquire('sess_x', 'tok_1');
    const sendingRes = await fetch(`${baseUrl}/internal/idempotency/sess_x/tok_1`, { headers: authHeaders });
    expect(await sendingRes.json()).toMatchObject({ success: true, state: 'sending', messageId: null });

    idempotencyManager.markSent('sess_x', 'tok_1', '3EB0ABC123');
    const sentRes = await fetch(`${baseUrl}/internal/idempotency/sess_x/tok_1`, { headers: authHeaders });
    expect(await sentRes.json()).toMatchObject({ success: true, state: 'sent', messageId: '3EB0ABC123' });
  });

  it('WaClient protocol helpers enforce device-identity, group JID preservation, and retry safety', () => {
    expect(shouldIncludeDeviceIdentityForType('pkmsg')).toBe(true);
    expect(shouldIncludeDeviceIdentityForType('msg')).toBe(false);
    expect(shouldIncludeDeviceIdentityForType('skmsg')).toBe(false);

    // Revokes/edits must keep their top-level edit attribute on BOTH the
    // pairwise and group sender-key paths — without it phones ignore the
    // protocolMessage entirely.
    expect(protocolEditAttribute('REVOKE')).toBe('7');
    expect(protocolEditAttribute(0)).toBe('7');
    expect(protocolEditAttribute('MESSAGE_EDIT')).toBe('1');
    expect(protocolEditAttribute(14)).toBe('1');
    expect(protocolEditAttribute(undefined)).toBeUndefined();

    expect(shouldForceRetrySessionReplace(true, 1)).toBe(false);
    expect(shouldForceRetrySessionReplace(true, 2)).toBe(true);
    expect(shouldForceRetrySessionReplace(false, 1)).toBe(true);

    expect(bareWireJid('62685265805312:0@lid')).toBe('62685265805312@lid');
    const fanoutKey = incomingDecryptCacheKey({
      id: 'AC850150CD656253B96A244B9BA6A740',
      from: 'status@broadcast',
      participant: '62685265805312:0@lid',
    });
    const pairwiseResendKey = incomingDecryptCacheKey({
      id: 'AC850150CD656253B96A244B9BA6A740',
      from: '62685265805312:0@lid',
    });
    expect(fanoutKey).toBe('AC850150CD656253B96A244B9BA6A740|62685265805312@lid');
    expect(pairwiseResendKey).toBe(fanoutKey);
    expect(isConsumedSkmsgError('skmsg iteration 7 already consumed (at 8) (keyId=1 msgIter=7 stateIter=8)')).toBe(true);
    expect(isConsumedSkmsgError('No sender key for status@broadcast::1:0@lid')).toBe(false);
    expect(isConsumedPairwiseError('Key used already')).toBe(true);
    expect(isConsumedPairwiseError('No matching session: Key used already; Bad MAC')).toBe(true);
    expect(isConsumedPairwiseError('Key never filled')).toBe(false);
    expect(isConsumedPairwiseError('Bad MAC')).toBe(false);
    expect(
      incomingDecryptCacheKey(
        { id: 'M', from: '62685265805312:0@lid' },
        () => '201097165563@s.whatsapp.net',
      ),
    ).toBe('M|201097165563@s.whatsapp.net');

    expect(encMediaType({ imageMessage: { mimetype: 'image/jpeg' } })).toBe('image');
    expect(encMediaType({ videoMessage: { mimetype: 'video/mp4' } })).toBe('video');
    expect(encMediaType({ videoMessage: { gifPlayback: true } })).toBe('gif');
    expect(encMediaType({ audioMessage: { ptt: true } })).toBe('ptt');
    expect(encMediaType({ documentMessage: { fileName: 'x.pdf' } })).toBe('document');
    expect(encMediaType({ viewOnceMessage: { message: { imageMessage: {} } } })).toBe('image');
    expect(encMediaType({ extendedTextMessage: { text: 'x' } })).toBeUndefined();
    expect(
      encMediaType({ extendedTextMessage: { text: 'x', matchedText: 'https://example.com' } }),
    ).toBe('url');

    expect(participantListHashV2(['222:1@lid', '111:0@lid'])).toBe('2:3C9duKCP');
    expect(participantListHashV2(['111:0@lid', '222:1@lid'])).toBe('2:3C9duKCP');
    expect(isHostedOrVirtualDevice('104823458390096:99@hosted.lid')).toBe(true);
    expect(isHostedOrVirtualDevice('201154465554:99@s.whatsapp.net')).toBe(true);
    expect(isHostedOrVirtualDevice('215998300987565:0@lid')).toBe(false);

    expect(parseGroupParticipant({ jid: '194209881571452:0@lid', type: 'admin' })).toEqual({
      jid: '194209881571452@lid',
      lid: '194209881571452@lid',
      pn: undefined,
      admin: true,
      superadmin: false,
    });
    expect(
      parseGroupParticipant({ jid: '201012345678:4@s.whatsapp.net', lid: '111222333:0@lid', phone_number: '201012345678' }),
    ).toEqual({
      jid: '201012345678@s.whatsapp.net',
      lid: '111222333@lid',
      pn: '201012345678@s.whatsapp.net',
      admin: false,
      superadmin: false,
    });
  });

  it('POST /internal/messages/send releases idempotency lock on 429 rate-limit and 400 validation failure', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer wavixa-local-api-key-2026',
    };
    const fakeSession = {
      sessionId: 'sess_ready_1',
      getState: () => 'READY',
      getClient: () => ({ seedLidMappings: () => {} }),
    } as unknown as Session;
    activeSessions.set('sess_ready_1', fakeSession);

    try {
      // 1. 400 invalid interactive payload must mark idempotency failed so retry works
      const res400 = await fetch(`${baseUrl}/internal/messages/send`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          sessionId: 'sess_ready_1',
          to: '201011679726@s.whatsapp.net',
          type: 'interactive',
          content: { body: 'hi', buttons: [] },
          clientMessageId: 'tok_400_test',
        }),
      });
      expect(res400.status).toBe(400);
      expect(idempotencyManager.get('sess_ready_1', 'tok_400_test')?.state).toBe('failed');

      // 2. Exhaust rate limit (30/min) then verify 31st request returns 429 AND unlocks token
      for (let i = 0; i < 30; i++) {
        rateLimiter.checkLimit('device:sess_ready_1', { maxRequests: 30, windowMs: 60000 });
      }
      const res429 = await fetch(`${baseUrl}/internal/messages/send`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          sessionId: 'sess_ready_1',
          to: '201011679726@s.whatsapp.net',
          message: 'rate test',
          clientMessageId: 'tok_429_test',
        }),
      });
      expect(res429.status).toBe(429);
      const body429 = await res429.json();
      expect(body429.code).toBe('RATE_LIMITED');
      expect(idempotencyManager.get('sess_ready_1', 'tok_429_test')?.state).toBe('failed');
    } finally {
      activeSessions.delete('sess_ready_1');
    }
  });

  it('POST /internal/messages/send separates pre-send transport failures from post-write ones', async () => {
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer wavixa-local-api-key-2026',
    };
    const makeFake = (sessionId: string, failWith: Error) =>
      ({
        sessionId,
        getState: () => 'READY',
        getClient: () => ({ seedLidMappings: () => {} }),
        sendTextMessage: async () => {
          throw failWith;
        },
      }) as unknown as Session;

    // Socket died before the stanza was written (device lookup) — safe to retry.
    const preSendErr = Object.assign(new Error('Connection was lost'), { preSend: true });
    activeSessions.set('sess_presend_1', makeFake('sess_presend_1', preSendErr));
    // Socket died while awaiting the ack — the stanza may have gone out.
    const postWriteErr = new Error('Connection was lost');
    activeSessions.set('sess_postwrite_1', makeFake('sess_postwrite_1', postWriteErr));

    try {
      const pre = await fetch(`${baseUrl}/internal/messages/send`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          sessionId: 'sess_presend_1',
          to: '201011679726@s.whatsapp.net',
          message: 'pre-send retryable',
          clientMessageId: 'tok_presend_1',
        }),
      });
      expect(pre.status).toBe(503);
      expect((await pre.json()).code).toBe('SESSION_NOT_CONNECTED');

      const post = await fetch(`${baseUrl}/internal/messages/send`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          sessionId: 'sess_postwrite_1',
          to: '201011679726@s.whatsapp.net',
          message: 'post-write ambiguous',
          clientMessageId: 'tok_postwrite_1',
        }),
      });
      expect(post.status).toBe(504);
      expect((await post.json()).code).toBe('SEND_AMBIGUOUS');
    } finally {
      activeSessions.delete('sess_presend_1');
      activeSessions.delete('sess_postwrite_1');
    }
  });
});
