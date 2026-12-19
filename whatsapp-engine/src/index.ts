import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import { WebSocketServer } from 'ws';
import { MemorySessionStore, ISessionStore } from './session/SessionStore.js';
import { RedisSessionStore } from './session/RedisSessionStore.js';
import { KeyStore } from './identity/KeyStore.js';
import { Session } from './session/Session.js';
import { MessageManager } from './message/MessageManager.js';
import { MessageRateLimiter } from './safety/MessageRateLimiter.js';
import { ConsentManager } from './safety/ConsentManager.js';
import { IdempotencyManager } from './safety/IdempotencyManager.js';
import { HealthMonitor } from './monitoring/HealthMonitor.js';
import { MetricsCollector } from './monitoring/MetricsCollector.js';
import { WebhookDispatcher } from './events/WebhookDispatcher.js';
import { createRoutes } from './api/routes.js';
import { logger } from './config/Logger.js';
import Redis from 'ioredis';

const PORT = parseInt(process.env.ENGINE_PORT || '3005', 10);
const HOST = process.env.ENGINE_HOST || '127.0.0.1';
const WORKER_ID = process.env.ENGINE_WORKER_ID || 'worker-1';

async function bootstrap() {
  logger.info({ workerId: WORKER_ID, port: PORT }, 'Initializing Wavixa WhatsApp Session Engine');

  let store: ISessionStore;
  if (process.env.REDIS_HOST) {
    try {
      const redis = new Redis({
        host: process.env.REDIS_HOST,
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || undefined,
        db: parseInt(process.env.REDIS_DB || '0', 10),
        lazyConnect: true,
      });
      await redis.connect();
      store = new RedisSessionStore(redis, process.env.REDIS_KEY_PREFIX || 'wavixa:wa:');
      logger.info('Connected to Redis for distributed session storage and locking');
    } catch (err) {
      logger.warn({ error: err }, 'Redis connection failed, falling back to MemorySessionStore');
      store = new MemorySessionStore();
    }
  } else {
    store = new MemorySessionStore();
  }

  const keyStore = new KeyStore(process.env.ENGINE_MASTER_KEY);
  const activeSessions = new Map<string, Session>();
  const messageManager = new MessageManager();
  const rateLimiter = new MessageRateLimiter();
  const consentManager = new ConsentManager();
  const idempotencyManager = new IdempotencyManager();
  const healthMonitor = new HealthMonitor();
  const metrics = MetricsCollector.getInstance();

  // Initialize Webhook Dispatcher to Laravel core
  new WebhookDispatcher({
    laravelBaseUrl: process.env.LARAVEL_API_URL || 'https://wavixa.net/api',
    // Comma-separated extra Laravel targets — the separated CRM backend
    // (own DB) receives a copy of every webhook through here.
    extraLaravelBaseUrls: (process.env.LARAVEL_API_URLS_EXTRA || '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean),
    serviceApiKey: process.env.WHATSAPP_SERVICE_API_KEY || 'wavixa-local-api-key-2026',
    timeoutMs: parseInt(process.env.LARAVEL_WEBHOOK_TIMEOUT_MS || '8000', 10),
  });

  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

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
    workerId: WORKER_ID,
  });

  app.use('/', router);

  const server = app.listen(PORT, HOST, () => {
    logger.info(`Wavixa WhatsApp Engine listening on http://${HOST}:${PORT}`);
  });

  // ------------------------------------------------------------------
  // Call-audio WebSocket bridge: /call-ws/<sessionId>?ticket=uid.exp.hmac
  // Clients (mobile app / CRM web) speak the exact legacy-bridge wire
  // protocol, so no client-side audio changes are needed. The HMAC ticket
  // is minted by the CRM backend with the shared CALL_WS_SECRET.
  // ------------------------------------------------------------------
  const callWss = new WebSocketServer({ noServer: true });

  const wsSecret = (): string | null => {
    if (process.env.CALL_WS_SECRET) return process.env.CALL_WS_SECRET;
    try {
      const f = '/var/www/Wavixa/whatsapp-callbridge/.wssecret';
      if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
    } catch {
      /* fall through */
    }
    return null;
  };

  const validCallTicket = (ticket: string): boolean => {
    const secret = wsSecret();
    if (!secret) return false;
    const parts = ticket.split('.');
    if (parts.length < 3) return false;
    const [uid, exp, sig] = [parts[0]!, parts[1]!, parts.slice(2).join('.')];
    const expected = crypto.createHmac('sha256', secret).update(`${uid}.${exp}`).digest('hex');
    if (sig.length !== expected.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    return Number(exp) > Date.now();
  };

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '', 'http://127.0.0.1');
      const match = url.pathname.match(/^\/call-ws\/([^/]+)$/);
      if (!match) {
        socket.destroy();
        return;
      }
      const sessionId = decodeURIComponent(match[1]!);
      const ticket = url.searchParams.get('ticket') || '';
      if (!validCallTicket(ticket)) {
        logger.warn({ sessionId }, 'call-ws rejected: invalid ticket');
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      const session = activeSessions.get(sessionId);
      if (!session) {
        logger.warn({ sessionId }, 'call-ws rejected: unknown session');
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      callWss.handleUpgrade(req, socket, head, (ws) => {
        session.attachCallAudioSocket(ws);
        logger.info({ sessionId }, 'call-ws client attached');
      });
    } catch (err) {
      logger.warn({ err }, 'call-ws upgrade failed');
      try {
        socket.destroy();
      } catch {
        /* already gone */
      }
    }
  });

  // Graceful shutdown handling
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down WhatsApp Session Engine gracefully');
    server.close();
    for (const [id, session] of activeSessions.entries()) {
      try {
        await session.disconnect('engine_shutdown');
      } catch (err) {
        logger.error({ sessionId: id, error: err }, 'Error disconnecting session during shutdown');
      }
    }
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  logger.fatal({ error: err }, 'Fatal error during engine startup');
  process.exit(1);
});
