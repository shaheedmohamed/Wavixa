import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { requireInternalAuth } from './middleware/auth.js';
import { Session } from '../session/Session.js';
import { ISessionStore } from '../session/SessionStore.js';
import { KeyStore } from '../identity/KeyStore.js';
import { MessageManager } from '../message/MessageManager.js';
import { MessageRateLimiter } from '../safety/MessageRateLimiter.js';
import { ConsentManager } from '../safety/ConsentManager.js';
import { IdempotencyManager } from '../safety/IdempotencyManager.js';
import { HealthMonitor } from '../monitoring/HealthMonitor.js';
import { MetricsCollector } from '../monitoring/MetricsCollector.js';
import { EventBus } from '../events/EventBus.js';
import { MediaManager } from '../message/MediaManager.js';
import { FileCredsStore } from '../waweb/WaCreds.js';
import { RegistrationManager } from '../registration/RegistrationManager.js';
import { RegistrationApiError } from '../registration/RegistrationClient.js';
import { BinaryNode } from '../protocol/binary/BinaryNode.js';
import { logger } from '../config/Logger.js';

export interface RouteDependencies {
  store: ISessionStore;
  keyStore: KeyStore;
  activeSessions: Map<string, Session>;
  messageManager: MessageManager;
  rateLimiter: MessageRateLimiter;
  consentManager: ConsentManager;
  idempotencyManager: IdempotencyManager;
  healthMonitor: HealthMonitor;
  metrics: MetricsCollector;
  workerId: string;
}

export function createRoutes(deps: RouteDependencies): express.Router {
  const router = express.Router();
  const {
    store,
    keyStore,
    activeSessions,
    rateLimiter,
    consentManager,
    idempotencyManager,
    healthMonitor,
    metrics,
    workerId,
  } = deps;

  const eventBus = EventBus.getInstance();
  const registrationManager = new RegistrationManager();

  // Helper to get or create live Session instance
  function getOrCreateSession(sessionId: string, userId?: string): Session {
    let session = activeSessions.get(sessionId);
    if (!session) {
      session = new Session({
        sessionId,
        userId,
        store,
        keyStore,
        workerId,
      });
      session.onMessage(async (msg) => {
        const isGroup = (msg.jid || '').includes('@g.us');
        const raw = msg.raw as any;

        // Check for reaction message
        if (msg.type === 'reaction' || raw?.reactionMessage) {
          const reaction = raw?.reactionMessage;
          const targetMsgId = reaction?.key?.id;
          if (!targetMsgId) return;
          const emoji = reaction?.text || ''; // empty string means removed
          eventBus.emit('message.reaction', {
            event: 'message.reaction',
            session_id: sessionId,
            message_id: msg.id,
            from: msg.jid,
            to: session?.phoneNumber,
            timestamp: Math.floor(Date.now() / 1000),
            data: {
              senderPhone: (msg.senderPn || msg.sender || msg.jid || '').split('@')[0],
              targetMessageId: targetMsgId,
              emoji,
              isGroup,
              fromMe: msg.fromMe || false,
              senderLid: msg.senderLid || (msg.sender?.endsWith('@lid') ? msg.sender : undefined),
            },
          });
          return;
        }

        const mediaType = msg.type || (msg.text ? 'text' : 'other');
        const body = msg.body ?? msg.text ?? '';
        const mimeType = msg.media?.mimetype;

        // Emit immediately — media download must not delay the webhook or the
        // CRM shows messages seconds late. The file lands via a follow-up
        // 'message.media' event once it decrypts.
        const mediaMeta = msg.media?.mediaKey
          ? {
              mediaKey: msg.media.mediaKey,
              directPath: msg.media.directPath,
              url: msg.media.url,
              type:
                mediaType === 'voice' || mediaType === 'audio'
                  ? 'audio'
                  : mediaType === 'sticker'
                    ? 'image'
                    : mediaType,
              mimetype: mimeType,
            }
          : null;

        if (mediaMeta) {
          const msgId = msg.id;
          void MediaManager.downloadAndSaveMedia({
            directPath: msg.media!.directPath,
            url: msg.media!.url,
            mediaKey: msg.media!.mediaKey as Buffer,
            type: mediaMeta.type as 'image' | 'video' | 'audio' | 'document' | 'voice',
            mimetype: mimeType,
          })
            .then((mediaUrl) => {
              if (mediaUrl) {
                eventBus.emit('message.media', {
                  event: 'message.media',
                  session_id: sessionId,
                  message_id: msgId,
                  timestamp: Math.floor(Date.now() / 1000),
                  data: { mediaUrl },
                });
              }
            })
            .catch(() => undefined);
        }

        eventBus.emit('message.received', {
          event: 'message.received',
          session_id: sessionId,
          message_id: msg.id,
          from: msg.jid,
          to: session?.phoneNumber,
          timestamp: Math.floor(Date.now() / 1000),
          data: {
            senderPhone: (
              msg.senderPn ||
              (msg.jid?.endsWith('@s.whatsapp.net') ? msg.jid : msg.sender?.endsWith('@lid') ? '' : msg.sender) ||
              ''
            ).split('@')[0],
            // On fromMe messages the stanza's notify attr is the OWNER's
            // pushname — never the contact's name — so leave it empty.
            senderName: msg.fromMe ? undefined : msg.notify,
            senderLid: msg.senderLid || (msg.sender?.endsWith('@lid') ? msg.sender : undefined),
            fromMe: msg.fromMe || false,
            body,
            type: mediaType,
            mediaUrl: null,
            mediaMeta,
            mimeType,
            isGroup,
            latitude: (msg as any).latitude ?? null,
            longitude: (msg as any).longitude ?? null,
            replyToId: msg.quotedMessageId,
            replyToRemoteJid: (msg as any).quotedRemoteJid || null,
            adContext: (msg as any).adContext || null,
            isForwarded: (msg as any).isForwarded || false,
            mentionedJids: (msg as any).mentionedJids || [],
            pin: (msg as any).pin || null,
            edited: (msg as any).edited === true,
            editTargetId: (msg as any).editTargetId || null,
            viewOnce: (msg as any).viewOnce === true,
            poll: (msg as any).poll || null,
            event: (msg as any).event || null,
            invite: (msg as any).invite || null,
            button: (msg as any).button || null,
            msgTimestamp: msg.timestamp,
          },
        });
      });

      session.onChatPinned((r) => {
        eventBus.emit('chat.pinned', {
          event: 'chat.pinned',
          session_id: sessionId,
          message_id: '',
          from: r.jid,
          timestamp: Math.floor(Date.now() / 1000),
          data: { pinned: r.pinned !== false },
        });
      });

      session.onChatArchived((r) => {
        eventBus.emit('chat.archived', {
          event: 'chat.archived',
          session_id: sessionId,
          message_id: '',
          from: r.jid,
          timestamp: Math.floor(Date.now() / 1000),
          data: { archived: r.archived !== false },
        });
      });

      // "Read on the phone" (app-state markChatAsRead / read-self receipt) → zero the unread badge.
      session.onChatRead((r) => {
        eventBus.emit('chat.read', {
          event: 'chat.read',
          session_id: sessionId,
          message_id: '',
          from: r.jid,
          timestamp: Math.floor(Date.now() / 1000),
          data: {
            read: r.read !== false,
            lidJid: r.lidJid,
            lastMessageTimestamp: r.lastMessageTimestamp,
          },
        });
      });

      session.onChatReadReconcile((r) => {
        eventBus.emit('chats.read_reconcile', {
          event: 'chats.read_reconcile',
          session_id: sessionId,
          message_id: '',
          timestamp: Math.floor(Date.now() / 1000),
          data: { reads: r.reads || [] },
        });
      });

      // "Delete for everyone" — Laravel flags the stored row, never deletes.
      session.onRevoked((revoke) => {
        eventBus.emit('message.revoked', {
          event: 'message.revoked',
          session_id: sessionId,
          message_id: revoke.messageId,
          from: revoke.jid,
          timestamp: Math.floor(Date.now() / 1000),
          data: { fromMe: revoke.fromMe || false },
        });
      });

      // Receipts + chatstate arrive as raw stanzas — forward them so Laravel
      // can drive live ✓✓ ticks and "typing…" indicators in the CRM.
      session.onNode((node) => {
        try {
          if (node.tag === 'receipt') {
            const type = node.attrs.type;
            // Only a no-type/'delivery' receipt means the peer DEVICE got the
            // message; 'read'/'played' blue the ticks. Everything else is NOT
            // a delivery confirmation:
            //   'inactive'        — queued for an offline device (still ✓)
            //   'sender'          — bare server ack (still ✓)
            //   'retry'/'mediaretry'/'server-error' — re-encrypt requests,
            //                       handled in WaClient
            //   'read-self'/'played-self' — own-device reads of INCOMING msgs
            //   'peer_msg'/'hist_sync'/… — protocol plumbing
            // Forwarding any of those as 'delivered' shows a phantom ✓✓ while
            // WhatsApp itself still shows a single ✓.
            const status =
              type === 'read' || type === 'played'
                ? 'read'
                : !type || type === 'delivery'
                  ? 'delivered'
                  : undefined;
            // WhatsApp batches receipts: extra ids ride inside
            // <list><item id="…"/> children — forwarding only attrs.id leaves
            // earlier messages stuck on gray ticks.
            const ids = new Set<string>();
            if (node.attrs.id) ids.add(String(node.attrs.id));
            const children = Array.isArray(node.content) ? node.content : [];
            for (const child of children) {
              if (!child || typeof child !== 'object') continue;
              const items = Array.isArray((child as BinaryNode).content)
                ? ((child as BinaryNode).content as BinaryNode[])
                : [];
              for (const item of items) {
                const iid = item?.attrs?.id;
                if (iid) ids.add(String(iid));
              }
            }
            // Own-device status views: when statuses get watched on the
            // PRIMARY phone, it syncs the read position to linked devices
            // via read-self/played-self receipts (from=status@broadcast,
            // participant=<poster>). Laravel marks those rows viewed_at so
            // the viewer opens at the first UNSEEN story instead of
            // replaying already-watched ones — same as WhatsApp.
            if (
              !status &&
              (type === 'read-self' || type === 'played-self') &&
              (node.attrs.from === 'status@broadcast' ||
                node.attrs.recipient === 'status@broadcast')
            ) {
              if (ids.size) {
                eventBus.emit('status.self_read', {
                  event: 'status.self_read',
                  session_id: sessionId,
                  timestamp: Math.floor(Date.now() / 1000),
                  data: {
                    messageIds: [...ids],
                    participant: node.attrs.participant,
                    participantPn: node.attrs.participant_pn,
                    participantLid: node.attrs.participant_lid,
                  },
                });
              }
              return;
            }
            if (!status) return;
            for (const id of ids) {
              eventBus.emit('message.status', {
                event: 'message.status',
                session_id: sessionId,
                message_id: id,
                from: node.attrs.from,
                timestamp: Math.floor(Date.now() / 1000),
                data: {
                  status,
                  // Status view receipts arrive from=status@broadcast with
                  // participant=<viewer device jid> — the viewer identity is
                  // what the "who watched my story" sheet needs. LID-era
                  // stanzas may carry the identity as participant_lid/pn
                  // instead — forward all three so Laravel can resolve it.
                  participant: node.attrs.participant,
                  participantPn: node.attrs.participant_pn,
                  participantLid: node.attrs.participant_lid,
                  recipient: node.attrs.recipient,
                },
              });
            }
          } else if (node.tag === 'presence') {
            logger.debug(
              { from: node.attrs.from, type: node.attrs.type, sessionId },
              'presence stanza received',
            );
            // Peer presence (only reaches us for presence-subscribed
            // contacts): type 'unavailable' = went offline, absent = online;
            // `last` carries the last-seen epoch when privacy allows it.
            if (!node.attrs.from) return;
            eventBus.emit('presence', {
              event: 'presence',
              session_id: sessionId,
              timestamp: Math.floor(Date.now() / 1000),
              data: {
                from: node.attrs.from,
                state: node.attrs.type === 'unavailable' ? 'unavailable' : 'available',
                last: node.attrs.last ? Number(node.attrs.last) : undefined,
              },
            });
          } else if (node.tag === 'chatstate') {
            logger.debug(
              {
                from: node.attrs.from,
                participant: node.attrs.participant,
                children: Array.isArray(node.content)
                  ? node.content.map((c) => (typeof c === 'object' ? c?.tag : typeof c))
                  : node.content,
                sessionId,
              },
              'chatstate stanza received',
            );
            const children = Array.isArray(node.content) ? node.content : [];
            const child = children.find((c) => typeof c === 'object' && c !== null) as
              | { tag?: string }
              | undefined;
            const state = child?.tag;
            if (state !== 'composing' && state !== 'paused') return;
            eventBus.emit('chatstate', {
              event: 'chatstate',
              session_id: sessionId,
              timestamp: Math.floor(Date.now() / 1000),
              data: {
                from: node.attrs.from,
                participant: node.attrs.participant,
                state,
              },
            });
          }
        } catch {
          /* stanza fan-out must never throw */
        }
      });
      session.onHistorySync(async (payload) => {
        // Resolve LID conversation jids to PN identities before import — the
        // chunk's own lidMappings plus a usync lookup cover most accounts.
        const client = session?.getClient();
        const lidJids = payload.conversations
          .map((c) => c.jid)
          .filter((j) => j && j.endsWith('@lid'));
        const lidResolved = new Map<string, string>();
        if (client && lidJids.length) {
          try {
            const m = await client.resolveLidUsers(lidJids);
            for (const [lid, pn] of m) lidResolved.set(lid, pn);
          } catch { /* keep LID forms */ }
        }
        for (const m of payload.lidMappings || []) {
          if (m?.lid && m?.pn && !lidResolved.has(m.lid)) lidResolved.set(m.lid, m.pn);
        }
        // The history chunk's own PN↔LID pairs feed the live resolution
        // cache — later sends to those contacts never need a usync lookup.
        client?.seedLidMappings(payload.lidMappings || []);

        // Bound the payload before it is fanned out to webhooks — each
        // conversation carries at most its most recent messages.
        const bounded = {
          ...payload,
          lidMappings: [
            ...(payload.lidMappings || []),
            ...[...lidResolved.entries()].map(([lid, pn]) => ({ lid, pn })),
          ],
          conversations: payload.conversations.map((c) => ({
            ...c,
            jid: lidResolved.get(c.jid) || c.jid,
            lidJid: c.jid.endsWith('@lid') ? c.jid : undefined,
            messages: c.messages.slice(-60).map((m) => ({
              ...m,
              media: m.media
                ? {
                    ...m.media,
                    mediaKey: m.media.mediaKey
                      ? Buffer.from(m.media.mediaKey).toString('base64')
                      : undefined,
                    fileSha256: m.media.fileSha256
                      ? Buffer.from(m.media.fileSha256).toString('base64')
                      : undefined,
                  }
                : undefined,
            })),
          })),
          // INITIAL_STATUS_V3 items — same normalization (Buffer mediaKey → b64).
          statusMessages: (payload.statusMessages || []).map((m) => ({
            ...m,
            media: m.media
              ? {
                  ...m.media,
                  mediaKey: m.media.mediaKey
                    ? Buffer.from(m.media.mediaKey).toString('base64')
                    : undefined,
                  fileSha256: m.media.fileSha256
                    ? Buffer.from(m.media.fileSha256).toString('base64')
                    : undefined,
                }
              : undefined,
          })),
        };
        eventBus.emit('history.sync', {
          event: 'history.sync',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: bounded as unknown as Record<string, unknown>,
        });
      });
      session.onContactsSync((payload) => {
        eventBus.emit('contacts.sync', {
          event: 'contacts.sync',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: { contacts: payload.contacts },
        });
      });
      session.onStickersSync((payload) => {
        eventBus.emit('stickers.sync', {
          event: 'stickers.sync',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: { stickers: payload.stickers },
        });
      });
      session.onConnected((info) => {
        // Enforce a single live client per phone number — two sockets on one
        // account trigger a stream conflict that logs both devices out.
        // retire() also wipes the older session's stored credentials so the
        // boot-restorer and reconnect timers can never resurrect it.
        if (info.phoneNumber) {
          for (const [otherId, other] of activeSessions.entries()) {
            if (otherId !== sessionId && other.phoneNumber === info.phoneNumber) {
              logger.warn(
                { sessionId, replacedSessionId: otherId, phoneNumber: info.phoneNumber },
                'Duplicate phone session detected — retiring older session',
              );
              void other.retire('replaced_by_new_login').catch(() => undefined);
            }
          }
        }
        eventBus.emit('session.connected', {
          event: 'session.connected',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: {
            phoneNumber: info.phoneNumber,
            name: info.name,
          },
        });
      });
      session.onDisconnected((info) => {
        eventBus.emit('session.disconnected', {
          event: 'session.disconnected',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: { reason: info.reason || 'disconnected', loggedOut: info.loggedOut },
        });
      });
      session.onQrCode((qr) => {
        eventBus.emit('qr.generated', {
          event: 'qr.generated',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: { qr: qr.dataUrl || qr.raw },
        });
      });
      // Voice-call lifecycle — the payload intentionally mirrors the legacy
      // Puppeteer bridge's shape so the CRM backend endpoint, call-log
      // bubbles, pushes and broadcasts need zero changes.
      session.onCallEvent((ev) => {
        eventBus.emit('call.event', {
          event: 'call.event',
          session_id: sessionId,
          timestamp: Math.floor(Date.now() / 1000),
          data: {
            event: 'state',
            callState: ev.callState,
            prevState: ev.prevState,
            peer: ev.peer,
            direction: ev.direction,
            answered: ev.answered,
            duration: ev.duration,
            video: ev.video,
            reason: ev.reason,
            callId: ev.callId,
            bridgePhone: session?.phoneNumber || '',
          },
        });
      });
      activeSessions.set(sessionId, session);
    }
    return session;
  }

  // --- Public Health & Metrics ---
  router.get(['/health', '/api/health'], (_req: Request, res: Response) => {
    res.json({
      success: true,
      message: 'Wavixa WhatsApp Session Engine is running',
      engine: 'wavixa-independent-engine',
      cluster: healthMonitor.getClusterHealth(),
      workerId,
    });
  });

  router.get('/internal/health', (_req: Request, res: Response) => {
    res.json({
      success: true,
      status: 'UP',
      timestamp: Date.now(),
      cluster: healthMonitor.getClusterHealth(),
      activeMemorySessions: activeSessions.size,
    });
  });

  router.get('/internal/metrics', (_req: Request, res: Response) => {
    res.set('Content-Type', 'text/plain; version=0.0.4');
    res.send(metrics.toPrometheus());
  });

  // --- Protected Internal Routes (Item 23 in Spec) ---
  router.use(requireInternalAuth);

  // List all sessions
  router.get('/internal/sessions', async (_req: Request, res: Response) => {
    const list = await store.listSessions();
    res.json({ success: true, data: list });
  });

  // Create session slot
  router.post('/internal/sessions', async (req: Request, res: Response) => {
    const { sessionId, userId, phoneNumber } = req.body;
    if (!sessionId) {
      res.status(400).json({ success: false, message: 'sessionId is required' });
      return;
    }

    const session = getOrCreateSession(sessionId, userId);
    if (phoneNumber) session.phoneNumber = phoneNumber;

    res.status(201).json({
      success: true,
      message: 'Session slot initialized',
      data: {
        sessionId: session.sessionId,
        userId: session.userId,
        state: session.getState(),
      },
    });
  });

  // Get session status
  router.get(['/internal/sessions/:id', '/api/whatsapp/status/:id'], async (req: Request, res: Response) => {
    const sessionId = req.params.id!;
    const session = activeSessions.get(sessionId);

    if (session) {
      const state = session.getState();
      const qr = session.getQR();
      const pairing = session.getPairingCode();

      res.json({
        success: true,
        status: state === 'READY' ? 'connected' : state === 'AUTHENTICATING' ? 'pending' : state.toLowerCase(),
        mode: pairing ? 'phone' : qr ? 'qr' : null,
        phoneNumber: session.phoneNumber || null,
        name: session.pushName || null,
        qr: qr?.dataUrl || qr?.raw || null,
        pairingCode: pairing?.code || null,
      });
      return;
    }

    // Try store
    const stored = await store.loadSession(sessionId);
    if (stored) {
      res.json({
        success: true,
        status: stored.state === 'READY' ? 'connected' : stored.state.toLowerCase(),
        phoneNumber: stored.phoneNumber || null,
        name: stored.pushName || null,
      });
      return;
    }

    res.json({ success: true, status: 'disconnected' });
  });

  // Get QR directly
  router.get('/api/whatsapp/qr/:id', (req: Request, res: Response) => {
    const sessionId = req.params.id!;
    const session = activeSessions.get(sessionId);
    const qr = session?.getQR();

    if (qr) {
      res.json({ success: true, qr: qr.dataUrl || qr.raw });
    } else {
      res.status(404).json({ success: false, message: 'No QR code available' });
    }
  });

  // Connect session (Item 12 in Spec: Device Linking)
  router.post(['/internal/sessions/:id/connect', '/api/whatsapp/connect/:id'], async (req: Request, res: Response) => {
    const sessionId = req.params.id!;
    const phoneNumber = req.body.phone_number || req.body.phoneNumber || null;

    try {
      const session = getOrCreateSession(sessionId);

      if (session.getState() === 'READY') {
        res.json({
          success: true,
          message: 'Already connected',
          phoneNumber: session.phoneNumber,
        });
        return;
      }

      const connectionResult = await session.connect(phoneNumber);
      metrics.incConnected();

      res.json({
        success: true,
        message: 'Connection initialized',
        mode: connectionResult.mode,
        pairingCode: connectionResult.code || null,
        qr: connectionResult.qr || null,
      });
    } catch (err) {
      healthMonitor.recordError(sessionId);
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Failed to connect session',
      });
    }
  });

  // Re-request a pairing code for an in-flight session
  router.post('/internal/sessions/:id/pairing-code', async (req: Request, res: Response) => {
    const sessionId = req.params.id!;
    const phoneNumber = req.body.phone_number || req.body.phoneNumber;
    const session = activeSessions.get(sessionId);
    if (!session || !session.getClient()) {
      res.status(409).json({ success: false, message: 'Session is not in an active handshake' });
      return;
    }
    if (!phoneNumber) {
      res.status(400).json({ success: false, message: 'phone_number is required' });
      return;
    }
    try {
      const code = await session.requestPairingCode(phoneNumber);
      res.json({ success: true, pairingCode: code });
    } catch (err) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'pairing code failed' });
    }
  });

  // ------------------------------------------------------------------
  // Account registration — hosted PRIMARY devices (the engine IS the phone)
  // ------------------------------------------------------------------

  // Is this number already a WhatsApp account? Drives the unified onboarding
  // flow: registered → pairing code, unregistered → OTP registration.
  router.post('/internal/register/check', async (req: Request, res: Response) => {
    const phone = req.body.phone || req.body.phone_number || req.body.phoneNumber;
    if (!phone) {
      res.status(400).json({ success: false, message: 'phone is required' });
      return;
    }
    try {
      const result = await registrationManager.checkExists(String(phone));
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'check failed',
      });
    }
  });

  // Phase 1 — build the /v2/code request: mints registration creds under the
  // sessionId and returns the ENC string to be TEE-signed on a real device.
  router.post('/internal/register/prepare-code', async (req: Request, res: Response) => {
    const { sessionId, method, mcc, mnc } = req.body;
    const phone = req.body.phone || req.body.phone_number || req.body.phoneNumber;
    if (!sessionId || !phone) {
      res.status(400).json({ success: false, message: 'sessionId and phone are required' });
      return;
    }
    try {
      const result = await registrationManager.prepareCode(String(sessionId), String(phone), {
        method: method === 'voice' ? 'voice' : 'sms',
        mcc,
        mnc,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'prepare failed',
      });
    }
  });

  // Phase 2 — replay the prepared /v2/code request with the device's H
  // signature and Authorization attestation chain attached → OTP is sent.
  router.post('/internal/register/request-code', async (req: Request, res: Response) => {
    const { sessionId, authorization, h } = req.body;
    if (!sessionId) {
      res.status(400).json({ success: false, message: 'sessionId is required' });
      return;
    }
    try {
      const result = await registrationManager.requestCode(String(sessionId), {
        authorization: authorization ? String(authorization) : undefined,
        h: h ? String(h) : undefined,
      });
      res.json({ success: true, result });
    } catch (err) {
      const status = err instanceof RegistrationApiError ? 502 : 500;
      res.status(status).json({
        success: false,
        message: err instanceof Error ? err.message : 'code request failed',
        response: err instanceof RegistrationApiError ? err.response : undefined,
      });
    }
  });

  // Phase 3 — build the /v2/register request for a given OTP and return its
  // ENC string for on-device signing.
  router.post('/internal/register/prepare-register', async (req: Request, res: Response) => {
    const { sessionId, code } = req.body;
    if (!sessionId || !code) {
      res.status(400).json({ success: false, message: 'sessionId and code are required' });
      return;
    }
    try {
      const result = await registrationManager.prepareRegister(String(sessionId), String(code));
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'prepare failed',
      });
    }
  });

  // Redeem the OTP → mint the account → immediately log in on the mobile
  // endpoint as a primary device. The session then flows through the normal
  // connected/webhook path like any paired device.
  router.post('/internal/register/submit-code', async (req: Request, res: Response) => {
    const { sessionId, code, pushName, authorization, h } = req.body;
    if (!sessionId || !code) {
      res.status(400).json({ success: false, message: 'sessionId and code are required' });
      return;
    }
    try {
      const result = await registrationManager.submitCode(
        String(sessionId),
        String(code),
        { authorization: authorization ? String(authorization) : undefined, h: h ? String(h) : undefined },
        pushName ? String(pushName) : undefined,
      );

      const session = getOrCreateSession(String(sessionId));
      session.phoneNumber = result.phoneNumber;
      // creds.me is set — connect() logs straight in on the mobile endpoint.
      void session.connect().catch((err) => {
        logger.error({ sessionId, err }, 'post-registration connect failed');
      });

      res.json({ success: true, ...result, status: 'connecting' });
    } catch (err) {
      const status = err instanceof RegistrationApiError ? 502 : 500;
      res.status(status).json({
        success: false,
        message: err instanceof Error ? err.message : 'code submit failed',
        response: err instanceof RegistrationApiError ? err.response : undefined,
      });
    }
  });

  // Disconnect session
  router.post(
    [
      '/internal/sessions/:id/disconnect',
      '/api/whatsapp/disconnect/:id',
      '/api/whatsapp/delete-session/:id',
    ],
    async (req: Request, res: Response) => {
      const sessionId = req.params.id!;
      const session = activeSessions.get(sessionId);

      if (session) {
        await session.disconnect('manual_disconnect');
        activeSessions.delete(sessionId);
      }

      await store.deleteSession(sessionId);
      metrics.incDisconnected();

      eventBus.emit('session.disconnected', {
        event: 'session.disconnected',
        session_id: sessionId,
        timestamp: Math.floor(Date.now() / 1000),
        data: { reason: 'manual_disconnect' },
      });

      res.json({ success: true, message: 'Session disconnected and cleaned up successfully' });
    },
  );

  /**
   * Resolve a media payload into a buffer. `content` may be an http(s) URL,
   * a data URI, or raw base64.
   */
  async function resolveMediaBuffer(
    content: unknown,
  ): Promise<{ buffer: Buffer; mimetype?: string }> {
    if (Buffer.isBuffer(content)) {
      return { buffer: content };
    }
    if (typeof content !== 'string' || !content) {
      throw new Error('Media content is missing');
    }

    // Mimetypes may carry params (audio/ogg; codecs=opus) — anchor on the
    // `;base64,` marker instead of the first semicolon.
    const dataUri = content.match(/^data:(.+?);base64,(.+)$/s);
    if (dataUri) {
      return { buffer: Buffer.from(dataUri[2]!, 'base64'), mimetype: dataUri[1] };
    }

    if (/^https?:\/\//i.test(content)) {
      if (!MediaManager.isSafeUrl(content)) {
        throw new Error('Media URL rejected by safety policy');
      }
      const resp = await axios.get(content, {
        responseType: 'arraybuffer',
        timeout: 60_000,
        maxContentLength: 100 * 1024 * 1024,
      });
      return {
        buffer: Buffer.from(resp.data),
        mimetype: typeof resp.headers['content-type'] === 'string'
          ? resp.headers['content-type'].split(';')[0]
          : undefined,
      };
    }

    // Treat anything else as raw base64.
    return { buffer: Buffer.from(content, 'base64') };
  }

  // Send message endpoint (Item 13, 14, 15, 17, 18 in Spec)
  router.post(['/internal/messages/send', '/api/whatsapp/send-message', '/api/whatsapp/send-media'], async (req: Request, res: Response) => {
    const {
      userId,
      sessionId: reqSessionId,
      to,
      message,
      content,
      clientMessageId,
      type,
      caption,
      fileName,
      mimeType,
      seconds,
      replyTo,
      forwarded,
    } = req.body;
    const sessionId = reqSessionId || String(userId);
    const msgType: string = type || 'text';

    if (!sessionId || !to) {
      res.status(400).json({ success: false, message: 'sessionId and destination "to" are required' });
      return;
    }

    // Real send requires a live, authenticated WhatsApp session.
    const session = activeSessions.get(sessionId);

    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      logger.warn({ sessionId, to, sessionState }, 'send rejected: session not live');
      res.status(409).json({
        success: false,
        code: 'SESSION_NOT_CONNECTED',
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'}) — pair a device first`,
      });
      return;
    }

    // Callers that already know the destination's PN↔LID pair (the CRM's
    // whatsapp_lid_mappings table) pass it straight through — the live
    // `lid` usync lookup drops whole batches on one bad user node, so a
    // known-good mapping must seed the cache instead of re-querying.
    if (req.body.lid && req.body.pn) {
      session.getClient()?.seedLidMappings([
        { lid: String(req.body.lid), pn: String(req.body.pn) },
      ]);
    }

    // 1. Opt-in consent enforcement (Spec item 17)
    const consent = consentManager.canSend(to);
    if (!consent.allowed) {
      logger.warn({ sessionId, to, reason: consent.reason }, 'send rejected: consent');
      res.status(403).json({ success: false, code: 'CONSENT_REJECTED', message: `Opt-in check rejected: ${consent.reason}` });
      return;
    }

    // 2. Duplicate protection / Idempotency (Spec item 18). A resubmission of
    // an already-SENT token returns the original messageId instead of a 2nd
    // stanza — this is what makes CRM queue retries + heal resends safe: a
    // job killed mid-send (worker timeout, socket flap) retries into the
    // SAME token and adopts the stanza that already went out, so the customer
    // never receives the message twice.
    const messageToken = clientMessageId || req.body.messageId || String(Date.now());
    const acq = idempotencyManager.acquire(sessionId, messageToken);
    if (acq.kind === 'duplicate') {
      if (acq.record.state === 'sent' && acq.record.messageId) {
        logger.info(
          { sessionId, to, messageToken, messageId: acq.record.messageId },
          'send deduped: returning original messageId',
        );
        res.json({
          success: true,
          messageId: acq.record.messageId,
          ...(clientMessageId ? { clientMessageId: String(clientMessageId) } : {}),
          status: 'sent',
          deduped: true,
        });
        return;
      }
      logger.warn({ sessionId, to, messageToken }, 'send rejected: duplicate submission in flight');
      res.status(409).json({
        success: false,
        code: 'DUPLICATE_IN_FLIGHT',
        message: 'Duplicate message submission rejected',
      });
      return;
    }

    // 3. Multi-dimensional Rate Limiting (Spec item 15)
    const rateCheck = rateLimiter.checkLimit(`device:${sessionId}`, {
      maxRequests: 30,
      windowMs: 60000,
    });

    if (!rateCheck.allowed) {
      idempotencyManager.markFailed(sessionId, messageToken);
      logger.warn({ sessionId, to, resetMs: rateCheck.resetMs }, 'send rejected: rate limit');
      res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: 'Device sending rate limit reached. Delaying next message.',
        retryAfterMs: rateCheck.resetMs,
      });
      return;
    }

    // Quoted-reply / forwarded context — matches the proto.ContextInfo the
    // official client attaches inside each message type.
    const contextInfo: Record<string, unknown> = {};
    if (replyTo && typeof replyTo === 'object' && replyTo.stanzaId) {
      contextInfo.stanzaId = String(replyTo.stanzaId);
      if (replyTo.participant) contextInfo.participant = String(replyTo.participant);
      if (replyTo.remoteJid) contextInfo.remoteJid = String(replyTo.remoteJid);
      if (replyTo.quotedMessage && typeof replyTo.quotedMessage === 'object') {
        contextInfo.quotedMessage = replyTo.quotedMessage;
      }
    }
    if (forwarded) {
      contextInfo.isForwarded = true;
      contextInfo.forwardingScore = 1;
    }
    // @mentions — proto.ContextInfo.mentionedJid. The text carries the bare
    // "@<digits>" token; clients resolve the listed JIDs to display names.
    if (Array.isArray(req.body.mentions) && req.body.mentions.length) {
      contextInfo.mentionedJid = req.body.mentions.map(String).slice(0, 50);
    }
    const hasCtx = Object.keys(contextInfo).length > 0;

    // `ai: true` tags the stanza with <bot biz_bot='1'/> → the "AI" badge
    // under the bubble on the customer's phone. `autoReply: true` is echoed
    // back in the message-sent webhook so Laravel can tell bot sends apart
    // from human replies (human-takeover pause logic).
    const sendOpts = {
      aiLabel: Boolean(req.body.ai ?? req.body.aiLabel),
      aiVariant: typeof req.body.aiVariant === 'string' ? req.body.aiVariant : undefined,
    };
    const sentByBot = Boolean(req.body.autoReply ?? req.body.bot);

    try {
      let result: { id: string };
      let messageLabel: string;
      let outboundMediaUrl: string | null = null;

      if (msgType === 'contact') {
        const displayName =
          typeof content === 'object' && content !== null
            ? content.displayName || content.display_name || 'Contact'
            : String(content || 'Contact');
        const phone =
          typeof content === 'object' && content !== null
            ? String(content.phone || to)
            : String(to);
        result = await session.getClient()!.sendContactMessage(to, { displayName, phone });
        messageLabel = displayName;
      } else if (msgType === 'location') {
        const loc = typeof content === 'object' && content !== null ? content : {};
        result = await session.getClient()!.sendLocationMessage(to, {
          latitude: parseFloat(loc.latitude ?? loc.lat ?? 0),
          longitude: parseFloat(loc.longitude ?? loc.lng ?? 0),
          name: loc.name || undefined,
          address: loc.address || undefined,
        });
        messageLabel = loc.name || 'location';
      } else if (msgType === 'interactive' || msgType === 'buttons') {
        // Quick-reply buttons via the legacy ButtonsMessage proto — the
        // nativeFlow interactiveMessage renders as "couldn't load" for most
        // accounts (WhatsApp only honours native flows from approved
        // business senders), while buttonsMessage still displays tappable
        // buttons on phones. The customer tap returns a
        // buttonsResponseMessage carrying the buttonId back.
        const spec =
          typeof content === 'object' && content !== null
            ? content
            : typeof req.body.interactive === 'object' && req.body.interactive !== null
              ? req.body.interactive
              : {};
        const specButtons = Array.isArray((spec as any).buttons)
          ? (spec as any).buttons.slice(0, 3)
          : [];
        if (!specButtons.length) {
          idempotencyManager.markFailed(sessionId, messageToken);
          res.status(400).json({
            success: false,
            code: 'INVALID_INTERACTIVE',
            message: 'interactive message requires at least one button',
          });
          return;
        }
        const bodyText =
          (typeof (spec as any).body === 'string' && (spec as any).body) ||
          (typeof message === 'string' ? message : '') ||
          (typeof content === 'string' ? content : '');
        const titleText = (spec as any).title || (spec as any).header?.title;
        const payload: Record<string, unknown> = {
          buttonsMessage: {
            contentText: bodyText,
            ...(titleText
              ? { text: String(titleText).slice(0, 60), headerType: 'TEXT' }
              : { headerType: 'EMPTY' }),
            ...((spec as any).footer ? { footerText: String((spec as any).footer) } : {}),
            buttons: specButtons.map((b: any) => ({
              buttonId: String(b.id ?? ''),
              buttonText: {
                displayText: String(b.text || b.displayText || b.display_text || b.id || ''),
              },
              type: 'RESPONSE',
            })),
          },
        };
        // contextInfo rides through sendWAMessage → injectContextInfo. Stanza
        // type stays 'text' — button messages carry no media stream.
        result = await session.sendWAMessage(to, payload, hasCtx ? contextInfo : undefined, 'text', sendOpts);
        messageLabel = bodyText || '[buttons]';
      } else if (msgType === 'text' || !type) {
        const textContent = message || (typeof content === 'string' ? content : '') || '';
        result = await session.sendTextMessage(
          to,
          textContent,
          hasCtx ? contextInfo : undefined,
          sendOpts,
        );
        messageLabel = textContent;
      } else {
        let media: { buffer: Buffer; mimetype?: string };
        const localFilePath =
          typeof req.body.localFilePath === 'string' ? req.body.localFilePath : null;
        const resolvedLocal = localFilePath ? path.resolve(localFilePath) : null;
        if (
          resolvedLocal &&
          (resolvedLocal.startsWith('/var/www/WavixaCRM/backend/public/storage/crm_media/') ||
            resolvedLocal.startsWith('/var/www/Wavixa/backend/public/storage/crm_media/')) &&
          fs.existsSync(resolvedLocal)
        ) {
          media = { buffer: await fs.promises.readFile(resolvedLocal), mimetype: mimeType };
        } else {
          media = await resolveMediaBuffer(content);
        }
        const finalMime = mimeType || media.mimetype;
        const waveformBuf =
          typeof req.body.waveform === 'string' && req.body.waveform.length > 0
            ? Buffer.from(req.body.waveform, 'base64')
            : undefined;
        // Keep a local copy so the CRM bubble stays playable — the
        // message-sent webhook is the only row writer for engine-side
        // sends and it has no other way to reach these bytes.
        outboundMediaUrl = localFilePath ? null : MediaManager.saveLocalCopy(media.buffer, msgType, finalMime);
        result = await session.sendMediaMessage(to, {
          type: msgType as 'image' | 'video' | 'document' | 'audio' | 'voice',
          buffer: media.buffer,
          mimetype: finalMime,
          caption,
          fileName,
          seconds: typeof seconds === 'number' ? seconds : undefined,
          waveform: waveformBuf,
          contextInfo: hasCtx ? contextInfo : undefined,
        });
        messageLabel = caption || `[${msgType}]`;
      }

      metrics.incSent();
      healthMonitor.recordActivity(sessionId);
      idempotencyManager.markSent(sessionId, messageToken, result.id);

      eventBus.emit('message.sent', {
        event: 'message.sent',
        session_id: sessionId,
        message_id: result.id,
        to,
        timestamp: Math.floor(Date.now() / 1000),
        data: {
          message: messageLabel,
          messageType: msgType,
          ...(clientMessageId ? { client_message_id: String(clientMessageId) } : {}),
          ...(outboundMediaUrl ? { mediaUrl: outboundMediaUrl } : {}),
          ...(sentByBot ? { autoReply: true } : {}),
        },
      });

      res.json({
        success: true,
        messageId: result.id,
        ...(clientMessageId ? { clientMessageId: String(clientMessageId) } : {}),
        status: 'sent',
      });
    } catch (err) {
      idempotencyManager.markFailed(sessionId, messageToken);
      const errMsg = err instanceof Error ? err.message : 'Message send failed';
      let code = 'SEND_FAILED';
      let httpStatus = 500;
      const transportDown = /Connection Closed|socket not open|Connection Terminated|Connection was lost|write ECANCELED/i.test(
        errMsg,
      );
      const preSend = (err as { preSend?: boolean })?.preSend === true;
      if (transportDown && preSend) {
        // The socket died BEFORE the stanza was written (device lookup, or
        // the write itself) — nothing reached WhatsApp, so the caller may
        // retry the same row/key safely once the session reconnects.
        code = 'SESSION_NOT_CONNECTED';
        httpStatus = 503;
      } else if (transportDown) {
        // The stanza was already written when the socket dropped — its fate
        // is unknown (ack never arrived). Never let the caller treat this as
        // a clean failure and re-send blindly: it must reconcile first.
        code = 'SEND_AMBIGUOUS';
        httpStatus = 504;
      } else if (/Session is not connected|session not live/i.test(errMsg)) {
        // The session flipped to CONNECTING/RECONNECTING between the entry
        // check and the dispatch — again nothing was sent.
        code = 'SESSION_NOT_CONNECTED';
        httpStatus = 503;
      } else if (/No reachable devices|No devices found/i.test(errMsg)) {
        code = 'NO_REACHABLE_DEVICES';
        httpStatus = 422;
      } else if (/Failed to encrypt/i.test(errMsg)) {
        code = 'ENCRYPT_FAILED';
        httpStatus = 422;
      } else if (/Not authenticated/i.test(errMsg)) {
        code = 'NOT_AUTHENTICATED';
        httpStatus = 409;
      } else if (/timed out/i.test(errMsg)) {
        code = 'ENGINE_TIMEOUT';
        httpStatus = 504;
      }
      res.status(httpStatus).json({
        success: false,
        code,
        message: errMsg,
      });
    }
  });

  // Send Reaction endpoint
  router.post(['/internal/messages/reaction', '/api/whatsapp/send-reaction'], async (req: Request, res: Response) => {
    const { userId, sessionId: reqSessionId, to, messageId, emoji, fromMe, participant, lid, pn } = req.body;
    const sessionId = reqSessionId || String(userId);

    if (!sessionId || !to || !messageId) {
      res.status(400).json({ success: false, message: 'sessionId, to, and messageId are required' });
      return;
    }

    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }

    if (lid && pn) {
      session.getClient()?.seedLidMappings([
        { lid: String(lid), pn: String(pn) },
      ]);
    }

    try {
      const result = await session.sendReactionMessage(to, {
        messageId,
        emoji: emoji ?? '',
        fromMe: Boolean(fromMe),
        participant: typeof participant === 'string' && participant ? participant : undefined,
      });

      res.json({
        success: true,
        messageId: result.id,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Reaction failed',
      });
    }
  });

  // "Delete for everyone" endpoint — sends a protocolMessage REVOKE.
  router.post(['/internal/messages/delete', '/api/whatsapp/delete-message'], async (req: Request, res: Response) => {
    const { userId, sessionId: reqSessionId, to, messageId, lid, pn } = req.body;
    const sessionId = reqSessionId || String(userId);

    if (!sessionId || !to || !messageId) {
      res.status(400).json({ success: false, message: 'sessionId, to, and messageId are required' });
      return;
    }

    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }

    if (lid && pn) {
      session.getClient()?.seedLidMappings([
        { lid: String(lid), pn: String(pn) },
      ]);
    }

    try {
      const result = await session.sendRevokeMessage(to, { messageId, fromMe: true });
      res.json({ success: true, messageId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Delete failed',
      });
    }
  });

  // "Edit message" — protocolMessage{type: MESSAGE_EDIT} keyed at the
  // original stanza; every device swaps the bubble text in place.
  router.post(['/internal/messages/edit', '/api/whatsapp/edit-message'], async (req: Request, res: Response) => {
    const { userId, sessionId: reqSessionId, to, messageId, message, lid, pn } = req.body;
    const sessionId = reqSessionId || String(userId);

    if (!sessionId || !to || !messageId || typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ success: false, message: 'sessionId, to, messageId, and message are required' });
      return;
    }

    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }

    if (lid && pn) {
      session.getClient()?.seedLidMappings([
        { lid: String(lid), pn: String(pn) },
      ]);
    }

    try {
      const result = await session.getClient()!.sendEditMessage(to, {
        messageId,
        text: message,
      });
      res.json({ success: true, messageId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Edit failed',
      });
    }
  });

  // "Delete for me" — writes a deleteMessageForMe app-state mutation so the
  // message also disappears from the owner's phone and linked devices (the
  // CRM's local row delete alone only hides it in the CRM).
  router.post(['/internal/messages/delete-for-me', '/api/whatsapp/delete-message-for-me'], async (req: Request, res: Response) => {
    const { userId, sessionId: reqSessionId, to, messageId, fromMe, timestamp, deleteMedia } = req.body;
    const sessionId = reqSessionId || String(userId);

    if (!sessionId || !to || !messageId) {
      res.status(400).json({ success: false, message: 'sessionId, to, and messageId are required' });
      return;
    }

    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }

    try {
      await session.deleteMessageForMe(to, {
        messageId: String(messageId),
        fromMe: Boolean(fromMe),
        timestamp: typeof timestamp === 'number' && timestamp > 0 ? Math.floor(timestamp) : undefined,
        deleteMedia: Boolean(deleteMedia),
      });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Delete failed',
      });
    }
  });

  /**
   * Decrypt + store a WhatsApp CDN media blob on demand. Used by Laravel to
   * lazily resolve media for history-synced messages — the mediaKey arrives
   * base64-encoded.
   */
  router.post('/internal/prekeys/refresh', async (req: Request, res: Response) => {
    const { sessionId: reqSessionId, userId, count } = req.body || {};
    const sessionId = String(reqSessionId || userId || '');
    if (!sessionId) {
      res.status(400).json({ success: false, message: 'sessionId is required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({ success: false, message: 'Session is not connected to WhatsApp' });
      return;
    }
    try {
      const uploaded = await session.getClient()!.refreshServerPreKeys(count ? Number(count) : 812);
      res.json({ success: true, uploaded });
    } catch (err) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Prekey refresh failed' });
    }
  });

  router.post('/internal/pin', async (req: Request, res: Response) => {
    const { sessionId: reqSessionId, userId, to, messageId, fromMe, participant, action } = req.body || {};
    const sessionId = String(reqSessionId || userId || '');
    if (!sessionId || !to || !messageId) {
      res.status(400).json({ success: false, message: 'sessionId, to, and messageId are required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({ success: false, message: 'Session is not connected to WhatsApp' });
      return;
    }
    try {
      const r = await session.getClient()!.sendPinMessage(String(to), {
        action: action === 'unpin' ? 'unpin' : 'pin',
        messageId: String(messageId),
        fromMe: fromMe !== false,
        participant: participant ? String(participant) : undefined,
      });
      res.json({ success: true, id: r?.id });
    } catch (err) {
      res.status(500).json({ success: false, message: err instanceof Error ? err.message : 'Pin failed' });
    }
  });

    router.post('/internal/media/download', async (req: Request, res: Response) => {
    const { mediaKey, directPath, url, type, mimetype } = req.body || {};
    if (!mediaKey || (!directPath && !url)) {
      res.status(400).json({ success: false, message: 'mediaKey and directPath/url are required' });
      return;
    }
    try {
      const mediaUrl = await MediaManager.downloadAndSaveMedia({
        directPath: directPath || undefined,
        url: url || undefined,
        mediaKey: Buffer.from(String(mediaKey), 'base64'),
        type: (['image', 'video', 'audio', 'document', 'voice'].includes(type) ? type : 'document') as 'image' | 'video' | 'audio' | 'document' | 'voice',
        mimetype,
      });
      if (!mediaUrl) {
        res.status(502).json({ success: false, message: 'Media download/decryption failed' });
        return;
      }
      res.json({ success: true, mediaUrl });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Media download failed',
      });
    }
  });

  // Check Number existence — real usync query when a live session exists.
  router.post('/api/whatsapp/check-number', async (req: Request, res: Response) => {
    const to = String(req.body.to || '').replace(/\D/g, '');
    const sessionId = String(req.body.sessionId || req.body.userId || '');

    if (!to) {
      res.status(400).json({ success: false, message: '"to" is required' });
      return;
    }

    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(409).json({ success: false, message: 'WhatsApp session is not connected' });
      return;
    }

    const exists = await session.checkNumberOnWhatsApp(to);
    if (exists === null) {
      // Query unavailable — report success without a definitive answer so the
      // caller can fall back to its own policy.
      res.json({ success: true, registered: true, phone: to, verified: false });
      return;
    }

    res.json({ success: true, registered: exists, phone: to, verified: true });
  });

  // Resolve LID JIDs to phone-number JIDs via the usync 'lid' protocol.
  router.post('/internal/lid/resolve', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const lids: string[] = Array.isArray(req.body.lids) ? req.body.lids : [];
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const client = session.getClient();
    if (!client) {
      res.status(409).json({ success: false, message: 'Client not initialized' });
      return;
    }
    try {
      const map = await client.resolveLidUsers(lids.slice(0, 50).map(String));
      res.json({ success: true, mappings: Object.fromEntries(map) });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'LID resolution failed',
      });
    }
  });

  /**
   * Drop all pairwise session records toward a peer — the CRM's
   * whatsapp:heal-stuck-sends watchdog calls this before resending a row
   * stuck on "sent": a diverged session keeps producing undecryptable
   * stanzas while a silent peer (offline / chat never opened) never issues
   * a retry receipt, so nothing self-heals without a fresh initOutgoing.
   */
  router.post('/internal/sessions/:id/peer/reset', async (req: Request, res: Response) => {
    const sessionId = req.params.id!;
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const jid = String(req.body.jid || req.body.to || '');
    if (!jid) {
      res.status(400).json({ success: false, message: 'jid is required' });
      return;
    }
    try {
      const result = await session.getClient()!.resetPeerSessions(jid);
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'peer reset failed',
      });
    }
  });

  // ------------------------------------------------------------------
  // Voice calls — same multi-device pairing as messages. These endpoints
  // replace the legacy Puppeteer call bridge entirely: no second QR, no
  // per-number Chromium, one engine session carries both planes.
  // ------------------------------------------------------------------

  const callSession = (req: Request, res: Response): Session | null => {
    const sessionId = req.params.id!;
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        ok: false,
        success: false,
        err: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return null;
    }
    return session;
  };

  router.get('/internal/sessions/:id/call/state', (req: Request, res: Response) => {
    const session = callSession(req, res);
    if (!session) return;
    const st = session.callState();
    res.json({
      ok: true,
      ready: st.available,
      online: true,
      callState: st.callState,
      callId: st.callId,
      peer: st.peer,
      direction: st.direction,
      video: st.video,
      muted: st.muted,
    });
  });

  router.post('/internal/sessions/:id/call/dial', async (req: Request, res: Response) => {
    const session = callSession(req, res);
    if (!session) return;
    const to = String(req.body.to || '');
    if (!to) {
      res.status(400).json({ ok: false, err: 'missing number' });
      return;
    }
    try {
      const { callId } = await session.callDial(to, req.body.video === true);
      res.json({ ok: true, callId });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'dial failed';
      res.status(500).json({ ok: false, err: message });
    }
  });

  const callCtlHandler =
    (action: 'answer' | 'reject' | 'hangup' | 'mute') =>
    async (req: Request, res: Response) => {
      const session = callSession(req, res);
      if (!session) return;
      try {
        if (action === 'answer') await session.callAnswer();
        else if (action === 'reject') await session.callReject();
        else if (action === 'hangup') await session.callHangup();
        else session.callMute(req.body.mute !== false);
        res.json({ ok: true });
      } catch (err) {
        res.status(500).json({
          ok: false,
          err: err instanceof Error ? err.message : `${action} failed`,
        });
      }
    };

  router.post('/internal/sessions/:id/call/answer', callCtlHandler('answer'));
  router.post('/internal/sessions/:id/call/reject', callCtlHandler('reject'));
  router.post('/internal/sessions/:id/call/hangup', callCtlHandler('hangup'));
  router.post('/internal/sessions/:id/call/mute', callCtlHandler('mute'));

  // Inspect persisted/in-flight idempotency token state so Laravel can
  // reconcile timed-out or ambiguous sends deterministically before retrying.
  router.get('/internal/idempotency/:sessionId/:token', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    const token = String(req.params.token || '');
    if (!sessionId || !token) {
      res.status(400).json({ success: false, message: 'sessionId and token are required' });
      return;
    }
    const rec = idempotencyManager.get(sessionId, token);
    res.json({
      success: true,
      state: rec?.state ?? 'unknown',
      messageId: rec?.messageId ?? null,
      updatedAt: rec?.updatedAt ?? null,
    });
  });

  // Group metadata — subject, owner and the live participant list with
  // admin flags (w:g2 info query). Used by the CRM group-info panel and the
  // members export.
  router.post('/internal/group/metadata', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const jid = String(req.body.jid || '');
    if (!sessionId || !jid) {
      res.status(400).json({ success: false, message: 'sessionId and jid are required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const client = session.getClient();
    if (!client) {
      res.status(409).json({ success: false, message: 'Client not initialized' });
      return;
    }
    try {
      const meta = await client.getGroupMetadata(jid);
      res.json({ success: true, ...meta });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Group metadata failed',
      });
    }
  });

  // Group creation — the real w:g2 <create> set-query WhatsApp Web sends
  // from its "New group" flow, plus the same follow-up settings stanzas
  // (announcement/locked/ephemeral/approval mode) and the profile-picture
  // upload. Returns the new group JID plus per-participant add results so
  // the CRM can flag numbers WhatsApp refused (privacy / not registered).
  router.post(['/internal/group/create', '/api/whatsapp/create-group'], async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const subject = String(req.body.subject || '').trim().slice(0, 128);
    const participants: string[] = Array.isArray(req.body.participants)
      ? req.body.participants.map(String)
      : [];

    if (!sessionId || !subject || !participants.length) {
      res.status(400).json({
        success: false,
        message: 'sessionId, subject and participants are required',
      });
      return;
    }

    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const client = session.getClient();
    if (!client) {
      res.status(409).json({ success: false, message: 'Client not initialized' });
      return;
    }

    try {
      const meta = await client.createGroup(subject, participants.slice(0, 1024));
      const gid = meta.id;
      const warnings: string[] = [];

      // Optional follow-up settings — same iq stanzas WhatsApp Web sends
      // when you flip the toggles on the group-info screen. Failures are
      // reported as warnings; the group itself is already created.
      const tryStep = async (label: string, fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (err) {
          warnings.push(`${label}: ${err instanceof Error ? err.message : 'failed'}`);
        }
      };

      if (req.body.announceOnly) {
        await tryStep('announcement', () => client.updateGroupSetting(gid, 'announcement'));
      }
      if (req.body.infoEditAdminsOnly) {
        await tryStep('locked', () => client.updateGroupSetting(gid, 'locked'));
      }
      if (req.body.approvalMode) {
        await tryStep('membership_approval', () =>
          client.updateGroupSetting(gid, 'membership_approval_mode', 'on'),
        );
      }
      if (req.body.memberAddMode === 'admin_add' || req.body.memberAddMode === 'all_member_add') {
        await tryStep('member_add_mode', () =>
          client.updateGroupSetting(gid, 'member_add_mode', String(req.body.memberAddMode)),
        );
      }
      const ephemeral = Number(req.body.ephemeral ?? 0);
      if (Number.isFinite(ephemeral) && ephemeral > 0) {
        await tryStep('ephemeral', () => client.updateGroupEphemeral(gid, ephemeral));
      }
      if (typeof req.body.picture === 'string' && req.body.picture.length > 0) {
        try {
          const jpeg = Buffer.from(req.body.picture.replace(/^data:image\/\w+;base64,/, ''), 'base64');
          if (jpeg.length > 0 && jpeg.length <= 5 * 1024 * 1024) {
            await tryStep('picture', () => client.updateGroupPicture(gid, jpeg));
          }
        } catch {
          warnings.push('picture: invalid image data');
        }
      }

      res.json({
        success: true,
        group: meta,
        jid: gid,
        warnings,
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Group create failed',
      });
    }
  });

  // Update an existing group — subject, picture and the same settings
  // toggles WhatsApp Web exposes on the group-info screen.
  router.post('/internal/group/update', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const jid = String(req.body.jid || '');
    if (!sessionId || !jid.endsWith('@g.us')) {
      res.status(400).json({ success: false, message: 'sessionId and a @g.us jid are required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const client = session.getClient();
    if (!client) {
      res.status(409).json({ success: false, message: 'Client not initialized' });
      return;
    }

    const warnings: string[] = [];
    const applied: string[] = [];
    const tryStep = async (label: string, fn: () => Promise<void>) => {
      try {
        await fn();
        applied.push(label);
      } catch (err) {
        warnings.push(`${label}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    };

    if (typeof req.body.subject === 'string' && req.body.subject.trim()) {
      await tryStep('subject', () => client.updateGroupSubject(jid, req.body.subject.trim().slice(0, 128)));
    }
    if (typeof req.body.announceOnly === 'boolean') {
      await tryStep('announcement', () =>
        client.updateGroupSetting(jid, req.body.announceOnly ? 'announcement' : 'not_announcement'),
      );
    }
    if (typeof req.body.infoEditAdminsOnly === 'boolean') {
      await tryStep('locked', () =>
        client.updateGroupSetting(jid, req.body.infoEditAdminsOnly ? 'locked' : 'unlocked'),
      );
    }
    if (typeof req.body.approvalMode === 'boolean') {
      await tryStep('membership_approval', () =>
        client.updateGroupSetting(jid, 'membership_approval_mode', req.body.approvalMode ? 'on' : 'off'),
      );
    }
    if (req.body.memberAddMode === 'admin_add' || req.body.memberAddMode === 'all_member_add') {
      await tryStep('member_add_mode', () =>
        client.updateGroupSetting(jid, 'member_add_mode', String(req.body.memberAddMode)),
      );
    }
    if (req.body.ephemeral !== undefined && req.body.ephemeral !== null) {
      const ephemeral = Number(req.body.ephemeral);
      if (Number.isFinite(ephemeral) && ephemeral >= 0) {
        await tryStep('ephemeral', () => client.updateGroupEphemeral(jid, ephemeral));
      }
    }
    if (typeof req.body.picture === 'string' && req.body.picture.length > 0) {
      try {
        const jpeg = Buffer.from(req.body.picture.replace(/^data:image\/\w+;base64,/, ''), 'base64');
        if (jpeg.length > 0 && jpeg.length <= 5 * 1024 * 1024) {
          await tryStep('picture', () => client.updateGroupPicture(jid, jpeg));
        }
      } catch {
        warnings.push('picture: invalid image data');
      }
    }

    res.json({ success: true, jid, applied, warnings });
  });

  // Resolve profile picture URLs for a batch of JIDs via usync 'picture'.
  router.post('/internal/picture/resolve', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const jids = Array.isArray(req.body.jids) ? req.body.jids : [];
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const client = session.getClient();
    if (!client) {
      res.status(409).json({ success: false, message: 'Client not initialized' });
      return;
    }
    try {
      const map = await client.resolveProfilePics(jids.slice(0, 200).map(String));
      res.json({ success: true, pictures: Object.fromEntries(map) });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Picture resolution failed',
      });
    }
  });

  // Trigger an on-demand full history sync — the phone streams chunks back
  // asynchronously and each arrives at Laravel via whatsapp/history-sync.
  router.post(['/internal/history/sync', '/api/whatsapp/history-sync'], async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.requestFullHistorySync();
      res.json({ success: true, requestId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'History sync request failed',
      });
    }
  });

  // Pull the account's sticker collection from the primary phone —
  // answer arrives asynchronously at Laravel via whatsapp/stickers-sync.
  router.post(['/internal/stickers/sync', '/api/whatsapp/stickers-sync'], async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.requestStickerBootstrap();
      res.json({ success: true, requestId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Sticker sync request failed',
      });
    }
  });

  // Ask the phone to resend specific messages by key — recovers stanzas
  // that arrived but could not be decrypted (e.g. statuses posted before
  // sender-key support existed).
  router.post('/internal/messages/resend', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const keys = Array.isArray(req.body.keys) ? req.body.keys : [];
    if (!keys.length) {
      res.status(400).json({ success: false, message: 'keys[] required' });
      return;
    }
    try {
      const result = await session.requestMessageResend(keys.slice(0, 20).map((k: any) => ({
        remoteJid: String(k.remoteJid || ''),
        id: String(k.id || ''),
        fromMe: Boolean(k.fromMe),
        participant: k.participant ? String(k.participant) : undefined,
      })));
      res.json({ success: true, requestId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Resend request failed',
      });
    }
  });

  // Ask the phone to regenerate a history-sync chunk — used to pull the
  // status@broadcast conversation (INITIAL_STATUS_V3, syncType 1) on demand.
  router.post('/internal/history/chunk-retry', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.requestHistoryChunkRetry(
        Number(req.body.syncType ?? 1),
        Number(req.body.chunkOrder ?? 0),
        req.body.regenerateChunk !== false,
      );
      res.json({ success: true, requestId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Chunk retry request failed',
      });
    }
  });

  // On-demand history for a single chat — anchored at the oldest known
  // message key; the phone streams the chunk back via whatsapp/history-sync.
  router.post(['/internal/history/chat', '/api/whatsapp/history-sync-chat'], async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const chatJid = String(req.body.chatJid || '');
    const oldestMsgId = String(req.body.oldestMsgId || '');
    if (!chatJid) {
      res.status(400).json({ success: false, message: 'chatJid is required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.requestChatHistory(
        chatJid,
        oldestMsgId,
        Boolean(req.body.oldestMsgFromMe),
        Number(req.body.oldestMsgTimestampMs || 0),
        Number(req.body.count || 50),
      );
      res.json({ success: true, requestId: result.id });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Chat history request failed',
      });
    }
  });

  // Resolve WhatsApp @usernames for a batch of chat jids — Laravel calls
  // this lazily for conversations that predate username capture, or after
  // history chunks that did not carry the field.
  router.post('/internal/usernames', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const jids = Array.isArray(req.body.jids) ? req.body.jids.slice(0, 100).map(String) : [];
    try {
      const client = session.getClient();
      if (!client) throw new Error('Client not ready');
      const map = await client.fetchUsernames(jids);
      res.json({ success: true, usernames: Object.fromEntries(map) });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Username query failed',
      });
    }
  });

  // Pull one contact's WhatsApp Business profile (published address /
  // coordinates) — the only sender location WhatsApp exposes without the
  // user sharing a pin. Personal accounts return profile: null.
  router.post('/internal/business-profile', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    const jid = String(req.body.jid || '');
    if (!jid) {
      res.status(422).json({ success: false, message: 'jid is required' });
      return;
    }
    try {
      const client = session.getClient();
      if (!client) throw new Error('Client not ready');
      const profile = await client.getBusinessProfile(jid);
      res.json({ success: true, profile });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Business profile query failed',
      });
    }
  });

  // Send Presence (typing indicators / availability)
  router.post('/api/whatsapp/send-presence', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(409).json({ success: false, message: 'WhatsApp session is not connected' });
      return;
    }
    const state = ['composing', 'paused', 'available', 'unavailable'].includes(req.body.state)
      ? req.body.state
      : 'available';
    await session.sendPresenceUpdate(state, req.body.to);
    res.json({ success: true });
  });

  // Read receipts — marks messages read on WhatsApp (sender sees blue ticks)
  router.post('/internal/messages/read', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(409).json({ success: false, message: 'WhatsApp session is not connected' });
      return;
    }
    const chatJid = String(req.body.chatJid || req.body.to || '');
    const ids = Array.isArray(req.body.messageIds) ? req.body.messageIds.map(String) : [];
    if (!chatJid) {
      res.status(422).json({ success: false, message: 'chatJid is required' });
      return;
    }
    // Empty messageIds is valid: skip the tick-blueing receipt but still run
    // the markChatAsRead mutation below — replying in a chat clears the
    // phone's unread badge even when every incoming message already got a
    // receipt (or was phone-flagged unread with nothing new to receipt).
    if (ids.length) {
      await session.sendReadReceipt(chatJid, ids.slice(0, 50), req.body.participant);
    }
    // The receipt only blues the sender's ticks — the unread badge on the
    // owner's phone clears via the markChatAsRead app-state mutation.
    void session.markChatAsRead(chatJid).catch((err) =>
      logger.warn(
        {
          err: (err as Error)?.message,
          errAttrs: (err as { node?: { content?: unknown } })?.node?.content,
          sessionId,
          chatJid,
        },
        'markChatAsRead app-state write failed',
      ),
    );
    res.json({ success: true });
  });

  // ---- WhatsApp Status (stories) ----------------------------------------
  // Post a status update — text or media — broadcast to status@broadcast via
  // the sender-key + pairwise-SKDM fan-out WhatsApp uses for stories.
  // statusJidList = audience account jids (the CRM builds it from the
  // owner's status privacy setting + conversation list).
  router.post('/internal/status/send', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const statusJidList = Array.isArray(req.body.statusJidList)
      ? req.body.statusJidList.map(String).filter(Boolean).slice(0, 2000)
      : [];
    const mentions = Array.isArray(req.body.mentions)
      ? req.body.mentions.map(String).filter(Boolean).slice(0, 5)
      : [];
    const statusSetting = typeof req.body.statusSetting === 'string'
      ? req.body.statusSetting
      : undefined;
    const wireTest = req.body.wireTest && typeof req.body.wireTest === 'object'
      ? req.body.wireTest
      : undefined;
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }

    try {
      const msgType = String(req.body.type || 'text');
      let result: { id: string };
      if (msgType === 'text' || !req.body.type) {
        const text = String(req.body.message ?? req.body.text ?? req.body.content ?? '');
        if (!text.trim()) {
          res.status(400).json({ success: false, message: 'text status requires a body' });
          return;
        }
        const lp = req.body.linkPreview && typeof req.body.linkPreview === 'object'
          ? req.body.linkPreview
          : null;
        const message = {
          extendedTextMessage: {
            text,
            ...(req.body.backgroundColor
              ? {
                  backgroundArgb:
                    typeof req.body.backgroundColor === 'number'
                      ? req.body.backgroundColor
                      : parseInt(
                          'FF' + String(req.body.backgroundColor).trim().replace('#', '').padStart(6, '0'),
                          16,
                        ),
                }
              : {}),
            ...(req.body.font !== undefined ? { font: Number(req.body.font) } : {}),
            // WhatsApp's link card under a text status — same fields the
            // client fills after scraping the page's OG tags.
            ...(lp
              ? {
                  matchedText: String(lp.matchedText || ''),
                  canonicalUrl: String(lp.canonicalUrl || lp.matchedText || ''),
                  ...(lp.title ? { title: String(lp.title) } : {}),
                  ...(lp.description ? { description: String(lp.description) } : {}),
                  ...(typeof lp.thumbnailB64 === 'string' && lp.thumbnailB64
                    ? { jpegThumbnail: Buffer.from(lp.thumbnailB64, 'base64') }
                    : {}),
                }
              : {}),
          },
        };
        result = await session.sendStatusMessage(message, {
          statusJidList,
          stanzaType: 'text',
          mentions,
          statusSetting,
          wireTest,
        });
      } else {
        const localFilePath =
          typeof req.body.localFilePath === 'string' ? req.body.localFilePath : null;
        const resolvedLocal = localFilePath ? path.resolve(localFilePath) : null;
        let media: { buffer: Buffer; mimetype?: string };
        if (
          resolvedLocal &&
          (resolvedLocal.startsWith('/var/www/WavixaCRM/backend/public/storage/crm_media/') ||
            resolvedLocal.startsWith('/var/www/Wavixa/backend/public/storage/crm_media/')) &&
          fs.existsSync(resolvedLocal)
        ) {
          media = {
            buffer: await fs.promises.readFile(resolvedLocal),
            mimetype: req.body.mimeType ? String(req.body.mimeType) : undefined,
          };
        } else {
          media = await resolveMediaBuffer(req.body.content);
        }
        result = await session.sendStatusMediaMessage({
          type: msgType as 'image' | 'video' | 'document' | 'audio' | 'voice',
          buffer: media.buffer,
          mimetype: req.body.mimeType ? String(req.body.mimeType) : media.mimetype,
          caption: req.body.caption ? String(req.body.caption) : undefined,
          fileName: req.body.fileName ? String(req.body.fileName) : undefined,
          seconds: typeof req.body.seconds === 'number' ? req.body.seconds : undefined,
          waveform:
            typeof req.body.waveform === 'string' && req.body.waveform.length > 0
              ? Buffer.from(req.body.waveform, 'base64')
              : undefined,
          backgroundColor: req.body.backgroundColor,
          font: typeof req.body.font === 'number' ? req.body.font : undefined,
          statusJidList,
          mentions,
          statusSetting,
          wireTest,
        });
      }
      res.json({ success: true, messageId: result.id });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Status send failed';
      res.status(500).json({ success: false, message: errMsg });
    }
  });

  // Delete ("for everyone") one of OUR status updates — a REVOKE fanned out
  // to the original audience, which the CRM stores per-status.
  router.post('/internal/status/delete', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const statusJidList = Array.isArray(req.body.statusJidList)
      ? req.body.statusJidList.map(String).filter(Boolean).slice(0, 2000)
      : [];
    const messageId = String(req.body.messageId || '');
    if (!messageId) {
      res.status(400).json({ success: false, message: 'messageId is required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.sendStatusMessage(
        {
          protocolMessage: {
            key: { remoteJid: 'status@broadcast', fromMe: true, id: messageId },
            type: 'REVOKE',
          },
        },
        { statusJidList, stanzaType: 'text' },
      );
      res.json({ success: true, messageId: result.id });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Status delete failed';
      res.status(500).json({ success: false, message: errMsg });
    }
  });

  // Status like/reaction — directed pairwise fan-out to the poster (not a
  // broadcast). posterJid is the status poster's account jid.
  router.post('/internal/status/react', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const posterJid = String(req.body.posterJid || req.body.participant || '');
    const messageId = String(req.body.messageId || '');
    const emoji = String(req.body.emoji ?? '❤️');
    if (!posterJid || !messageId) {
      res.status(400).json({ success: false, message: 'posterJid and messageId are required' });
      return;
    }
    const session = activeSessions.get(sessionId);
    const sessionState = session?.getState();
    if (!session || !session.getClient() || (sessionState !== 'READY' && sessionState !== 'CONNECTED')) {
      res.status(409).json({
        success: false,
        message: `Session is not connected to WhatsApp (state: ${sessionState || 'missing'})`,
      });
      return;
    }
    try {
      const result = await session.sendStatusReaction({ posterJid, messageId, emoji });
      res.json({ success: true, messageId: result.id });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Status reaction failed';
      res.status(500).json({ success: false, message: errMsg });
    }
  });

  // Presence subscription — WhatsApp only pushes a contact's typing
  // chatstate stanzas to devices that subscribed to their presence. Laravel
  // re-fires this debounced (chat open / incoming message); the Session
  // dedupes per-jid so repeat calls are cheap.
  router.post('/internal/presence/subscribe', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(409).json({ success: false, message: 'WhatsApp session is not connected' });
      return;
    }
    const jids = (Array.isArray(req.body.jids) ? req.body.jids : [req.body.jid])
      .filter(Boolean)
      .map(String)
      .slice(0, 20);
    if (!jids.length) {
      res.status(422).json({ success: false, message: 'jid or jids is required' });
      return;
    }
    await session.subscribePresence(jids);
    res.json({ success: true });
  });

  // Reconcile phone-side read state from regular_low app-state collection
  router.post('/internal/chats/sync-reads', async (req: Request, res: Response) => {
    const sessionId = String(req.body.sessionId || req.body.userId || '');
    const session = activeSessions.get(sessionId);
    if (!session) {
      res.status(409).json({ success: false, message: 'WhatsApp session is not connected' });
      return;
    }
    try {
      const reads = await session.reconcileReadStates();
      res.json({ success: true, count: reads.length });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'Read reconciliation failed',
      });
    }
  });

  // Restore persisted (paired) sessions on boot — reconnect them staggered
  void (async () => {
    const paired = new FileCredsStore().listPaired();
    for (const sessionId of paired) {
      try {
        const session = getOrCreateSession(sessionId);
        session.connect().catch((err) => {
          logger.warn({ sessionId, err }, 'Persisted session reconnect failed');
        });
        await new Promise((r) => setTimeout(r, 3000));
      } catch (err) {
        logger.warn({ sessionId, err }, 'Failed to restore persisted session');
      }
    }
  })();

  return router;
}
