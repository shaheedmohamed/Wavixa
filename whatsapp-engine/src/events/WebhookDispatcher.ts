import crypto from 'crypto';
import axios from 'axios';
import { EventBus, WebhookEventPayload } from './EventBus.js';
import { logger } from '../config/Logger.js';

export interface WebhookConfig {
  laravelBaseUrl: string;
  // Additional Laravel apps that receive the same webhook stream (e.g. the
  // separated CRM deployment). Failures are isolated per target.
  extraLaravelBaseUrls?: string[];
  serviceApiKey: string;
  timeoutMs?: number;
}

export class WebhookDispatcher {
  private config: WebhookConfig;

  // A reconnect dumps hundreds of receipt/status stanzas at once. Unbounded
  // concurrent POSTs saturate PHP-FPM so every request — including
  // interactive CRM sends — times out. Cap in-flight calls and queue the rest,
  // prioritizing live messages/media ahead of bulk history chunks.
  private static readonly MAX_INFLIGHT = 12;
  private inFlight = 0;
  private readonly waitQueue: Array<() => void> = [];

  // Delivered/read receipts are batched so a backlog becomes a handful of
  // requests instead of hundreds.
  private readonly statusBuffers = new Map<
    string,
    {
      ids: string[];
      sessionId: string;
      status: string;
      timestamp: number;
      from?: string;
      participant?: string;
      participantPn?: string;
      participantLid?: string;
      recipient?: string;
      timer?: NodeJS.Timeout;
    }
  >();

  constructor(config: WebhookConfig) {
    this.config = config;
    this.setupListeners();
  }

  private acquireSlot(highPriority = false): Promise<void> {
    if (this.inFlight < WebhookDispatcher.MAX_INFLIGHT) {
      this.inFlight++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      if (highPriority) this.waitQueue.unshift(resolve);
      else this.waitQueue.push(resolve);
    });
  }

  private releaseSlot(): void {
    const next = this.waitQueue.shift();
    if (next) next();
    else this.inFlight--;
  }

  private enqueueStatusReceipt(p: WebhookEventPayload): void {
    const status = p.data.status;
    // Status view receipts: from=status@broadcast participant=<viewer>. The
    // buffer must stay per-(from,participant) so a batch never merges two
    // different viewers' acks into one mis-attributed row.
    const from = String(p.from || '');
    const participant = String(p.data.participant || '');
    const recipient = String(p.data.recipient || '');
    const key = `${p.session_id}|${status}|${from}|${participant}|${String(p.data.participantLid || '')}`;
    let buf = this.statusBuffers.get(key);
    if (!buf) {
      buf = {
        ids: [],
        sessionId: p.session_id,
        status,
        timestamp: p.timestamp,
        from,
        participant,
        participantPn: String(p.data.participantPn || ''),
        participantLid: String(p.data.participantLid || ''),
        recipient,
      };
      this.statusBuffers.set(key, buf);
    }
    if (p.message_id) buf.ids.push(p.message_id);
    if (buf.ids.length >= 40) {
      this.flushStatusBuffer(key);
      return;
    }
    if (!buf.timer) {
      buf.timer = setTimeout(() => this.flushStatusBuffer(key), 1200);
    }
  }

  private flushStatusBuffer(key: string): void {
    const buf = this.statusBuffers.get(key);
    if (!buf) return;
    if (buf.timer) clearTimeout(buf.timer);
    this.statusBuffers.delete(key);
    if (!buf.ids.length) return;
    const endpoint =
      buf.status === 'delivered' ? 'whatsapp/message-delivered' : 'whatsapp/message-read';
    void this.notifyLaravel(endpoint, {
      userId: buf.sessionId,
      messageId: buf.ids[0],
      messageIds: buf.ids,
      ...(buf.from ? { from: buf.from } : {}),
      ...(buf.participant ? { participant: buf.participant } : {}),
      ...(buf.participantPn ? { participantPn: buf.participantPn } : {}),
      ...(buf.participantLid ? { participantLid: buf.participantLid } : {}),
      ...(buf.recipient ? { recipient: buf.recipient } : {}),
      timestamp: buf.timestamp,
    });
  }

  private setupListeners(): void {
    const bus = EventBus.getInstance();

    bus.on('session.connected', async (p) => {
      await this.notifyLaravel('whatsapp/connected', {
        userId: p.session_id,
        phoneNumber: p.data.phoneNumber,
        name: p.data.name,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('qr.generated', async (p) => {
      await this.notifyLaravel('whatsapp/qr-generated', {
        userId: p.session_id,
        qr: p.data.qr,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('session.disconnected', async (p) => {
      await this.notifyLaravel('whatsapp/disconnected', {
        userId: p.session_id,
        reason: p.data.reason || 'disconnected',
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('message.received', async (p) => {
      await this.notifyLaravel('whatsapp/message-received', {
        userId: p.session_id,
        from: p.from,
        senderPhone: p.data.senderPhone,
        senderName: p.data.senderName,
        senderLid: p.data.senderLid,
        fromMe: p.data.fromMe || false,
        to: p.to,
        body: p.data.body || '',
        type: p.data.type || 'text',
        mediaUrl: p.data.mediaUrl || null,
        mediaMeta: WebhookDispatcher.encodeMediaMeta(p.data.mediaMeta),
        mimeType: p.data.mimeType || null,
        messageId: p.message_id,
        isGroup: p.data.isGroup || false,
        latitude: p.data.latitude ?? null,
        longitude: p.data.longitude ?? null,
        replyToId: p.data.replyToId || null,
        adContext: p.data.adContext || null,
        isForwarded: p.data.isForwarded || false,
        mentionedJids: p.data.mentionedJids || [],
        pin: p.data.pin || null,
        edited: p.data.edited === true,
        editTargetId: p.data.editTargetId || null,
        viewOnce: p.data.viewOnce === true,
        poll: p.data.poll || null,
        event: p.data.event || null,
        invite: p.data.invite || null,
        button: p.data.button || null,
        msgTimestamp: p.data.msgTimestamp || null,
        timestamp: p.timestamp,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('chat.pinned', async (p) => {
      await this.notifyLaravel('whatsapp/chat-pinned', {
        userId: p.session_id,
        jid: p.from,
        pinned: p.data?.pinned !== false,
        timestamp: p.timestamp,
      });
    });

    bus.on('chat.archived', async (p) => {
      await this.notifyLaravel('whatsapp/chat-archived', {
        userId: p.session_id,
        jid: p.from,
        archived: p.data?.archived !== false,
        timestamp: p.timestamp,
      });
    });

    bus.on('chat.read', async (p) => {
      await this.notifyLaravel('whatsapp/chat-read', {
        userId: p.session_id,
        jid: p.from,
        lidJid: p.data?.lidJid || null,
        read: p.data?.read !== false,
        lastMessageTimestamp: p.data?.lastMessageTimestamp || null,
        timestamp: p.timestamp,
      });
    });

    bus.on('chats.read_reconcile', async (p) => {
      const reads = Array.isArray(p.data?.reads) ? p.data.reads : [];
      const CHUNK = 200;
      for (let i = 0; i < reads.length; i += CHUNK) {
        await this.notifyLaravel('whatsapp/chat-read', {
          userId: p.session_id,
          reconcile: true,
          reads: reads.slice(i, i + CHUNK),
          timestamp: p.timestamp,
        });
      }
    });

    bus.on('history.sync', async (p) => {
      const conversations = Array.isArray(p.data.conversations) ? p.data.conversations : [];
      // mediaKey arrives as a raw Buffer inside history messages — JSON would
      // serialize it as {type:'Buffer',data:[…]} which /internal/media/download
      // cannot decrypt. Normalize just the key to base64, keep other fields.
      for (const conv of conversations) {
        for (const m of conv?.messages || []) {
          const k = m?.media?.mediaKey;
          if (Buffer.isBuffer(k) || k instanceof Uint8Array) {
            m.media.mediaKey = Buffer.from(k).toString('base64');
          }
        }
      }
      // Fan large history chunks out into multiple requests so each POST
      // stays well under web-server body limits.
      const CHUNK = 15;
      for (let i = 0; i < Math.max(conversations.length, 1); i += CHUNK) {
        await this.notifyLaravel('whatsapp/history-sync', {
          userId: p.session_id,
          syncType: p.data.syncType,
          chunkOrder: p.data.chunkOrder ?? null,
          progress: p.data.progress ?? null,
          requestId: p.data.requestId ?? null,
          pushnames: p.data.pushnames || [],
          lidMappings: p.data.lidMappings || [],
          // Group "past participants" ship once with the first chunk — the
          // list is per-sync, not per-conversation.
          pastParticipants: i === 0 ? (p.data.pastParticipants || []) : [],
          // Sticker favorites ride only the bootstrap chunk — same first-chunk
          // gating as pastParticipants, and they are already local mediaUrls.
          stickers: i === 0 ? (p.data.stickers || []) : [],
          statusMessages: p.data.statusMessages || [],
          conversations: conversations.slice(i, i + CHUNK),
          chunkIndex: Math.floor(i / CHUNK),
          totalChunks: Math.max(Math.ceil(conversations.length / CHUNK), 1),
          timestamp: p.timestamp,
        });
      }
      await this.dispatchUnifiedWebhook(p);
    });

    // On-demand sticker bootstrap pull — the primary phone answered
    // SEND_RECENT_STICKER_BOOTSTRAP with the account's actual sticker
    // collection; engine already downloaded each webp to local media.
    bus.on('stickers.sync', async (p) => {
      await this.notifyLaravel('whatsapp/stickers-sync', {
        userId: p.session_id,
        stickers: Array.isArray(p.data.stickers) ? p.data.stickers : [],
        timestamp: p.timestamp,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    // The owner's address book decoded from app-state sync — the names the
    // user saved on their phone. Chunked like history-sync so big books
    // stay under body limits.
    bus.on('contacts.sync', async (p) => {
      const contacts = Array.isArray(p.data.contacts) ? p.data.contacts : [];
      const CHUNK = 500;
      for (let i = 0; i < Math.max(contacts.length, 1); i += CHUNK) {
        await this.notifyLaravel('whatsapp/contacts-sync', {
          userId: p.session_id,
          contacts: contacts.slice(i, i + CHUNK),
          chunkIndex: Math.floor(i / CHUNK),
          totalChunks: Math.max(Math.ceil(contacts.length / CHUNK), 1),
          timestamp: p.timestamp,
        });
      }
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('message.reaction', async (p) => {
      await this.notifyLaravel('whatsapp/message-reaction', {
        userId: p.session_id,
        from: p.from,
        senderPhone: p.data.senderPhone,
        // senderLid + fromMe were dropped here — a @lid reactor then reached
        // Laravel as raw lid digits and split one person into two viewer
        // rows (receipt under PN, reaction under LID).
        senderLid: p.data.senderLid,
        fromMe: p.data.fromMe || false,
        targetMessageId: p.data.targetMessageId,
        emoji: p.data.emoji,
        messageId: p.message_id,
        isGroup: p.data.isGroup || false,
        timestamp: p.timestamp,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    // Anti-delete: a contact revoked a message — Laravel keeps the row and
    // only stamps revoked_at so the CRM shows a "deleted by contact" badge.
    bus.on('message.revoked', async (p) => {
      await this.notifyLaravel('whatsapp/message-revoked', {
        userId: p.session_id,
        messageId: p.message_id,
        from: p.from,
        fromMe: p.data.fromMe || false,
        timestamp: p.timestamp,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('message.sent', async (p) => {
      await this.notifyLaravel('whatsapp/message-sent', {
        userId: p.session_id,
        messageId: p.message_id,
        to: p.to,
        message: p.data.message,
        messageType: p.data.messageType || 'text',
        ...(p.data.client_message_id ? { clientMessageId: p.data.client_message_id } : {}),
        ...(p.data.mediaUrl ? { mediaUrl: p.data.mediaUrl } : {}),
        ...(p.data.autoReply ? { autoReply: true } : {}),
        status: 'sent',
        timestamp: p.timestamp,
      });
      await this.dispatchUnifiedWebhook(p);
    });

    bus.on('message.status', (p) => {
      if (p.data.status === 'delivered' || p.data.status === 'read') {
        this.enqueueStatusReceipt(p);
      }
      void this.dispatchUnifiedWebhook(p);
    });

    // Own-phone status views (read-self/played-self on status@broadcast) —
    // Laravel marks the referenced rows viewed_at so the CRM viewer opens
    // at the first unseen story like WhatsApp.
    bus.on('status.self_read', (p) => {
      void this.notifyLaravel('whatsapp/status-self-read', {
        userId: p.session_id,
        messageIds: p.data.messageIds,
        ...(p.data.participant ? { participant: p.data.participant } : {}),
        ...(p.data.participantPn ? { participantPn: p.data.participantPn } : {}),
        ...(p.data.participantLid ? { participantLid: p.data.participantLid } : {}),
        timestamp: p.timestamp,
      });
    });

    // Media that finished decrypting after the message row was created —
    // Laravel patches media_url so the CRM can render the file.
    bus.on('message.media', async (p) => {
      await this.notifyLaravel('whatsapp/message-media', {
        userId: p.session_id,
        messageId: p.message_id,
        mediaUrl: p.data.mediaUrl,
        timestamp: p.timestamp,
      });
    });

    // Typing indicators — forwarded so the CRM can show "يكتب الآن…".
    bus.on('chatstate', async (p) => {
      await this.notifyLaravel('whatsapp/chatstate', {
        userId: p.session_id,
        from: p.data.from,
        participant: p.data.participant,
        state: p.data.state,
        timestamp: p.timestamp,
      });
    });

    // Peer online/offline presence — powers the CRM "متصل الآن" badge and
    // the agent-visible last-seen timestamp.
    bus.on('presence', async (p) => {
      await this.notifyLaravel('whatsapp/presence', {
        userId: p.session_id,
        from: p.data.from,
        state: p.data.state,
        last: p.data.last,
        timestamp: p.timestamp,
      });
    });

    // Voice-call lifecycle. Calls are a CRM feature, and the legacy bridge's
    // endpoint (/api/crm/call/event) lives ONLY on the CRM backend — so this
    // fans out to the extra targets (the separated CRM deployment) and never
    // to the main Laravel, which would just 404. The payload already carries
    // the exact bridge shape (event/callState/peer/direction/answered/…), so
    // the CRM controller needs no changes at all.
    bus.on('call.event', async (p) => {
      const targets = this.config.extraLaravelBaseUrls || [];
      await Promise.all(
        targets.map((base) => this.notifyOne(base, 'crm/call/event', { ...p.data })),
      );
    });
  }

  // Multi-app fan-out: when target B returns 404 "Session not found" for a
  // session owned by target A, suppress repeated high-frequency calls for 5m.
  private readonly unownedTargetCache = new Map<string, number>();
  private static readonly UNOWNED_TARGET_TTL_MS = 5 * 60 * 1000;

  private clearUnownedCacheForSession(sessionId: string): void {
    for (const key of this.unownedTargetCache.keys()) {
      if (key.endsWith(`|${sessionId}`)) {
        this.unownedTargetCache.delete(key);
      }
    }
  }

  public async notifyLaravel(endpoint: string, payload: Record<string, any>): Promise<void> {
    const targets = [
      this.config.laravelBaseUrl,
      ...(this.config.extraLaravelBaseUrls || []),
    ];
    const sid = payload?.userId ? String(payload.userId) : '';
    if (sid && (endpoint === 'whatsapp/connected' || endpoint === 'whatsapp/qr-generated')) {
      this.clearUnownedCacheForSession(sid);
    }
    await Promise.all(targets.map((base) => this.notifyOne(base, endpoint, payload)));
  }

  // mediaKey travels as a raw Buffer in the event payload — JSON.stringify
  // would emit {type:'Buffer',data:[…]} which Laravel cannot feed back to
  // /internal/media/download (it expects base64). Normalize here so the
  // stored media_meta stays usable for lazy decryption even when the
  // follow-up 'message.media' webhook is lost.
  private static encodeMediaMeta(meta: any): Record<string, any> | null {
    if (!meta || typeof meta !== 'object') return null;
    const k = meta.mediaKey;
    let mediaKey: string | null = null;
    if (Buffer.isBuffer(k) || k instanceof Uint8Array) {
      mediaKey = Buffer.from(k).toString('base64');
    } else if (k && typeof k === 'object' && Array.isArray((k as any).data)) {
      mediaKey = Buffer.from((k as any).data).toString('base64');
    } else if (typeof k === 'string') {
      mediaKey = k;
    }
    if (!mediaKey) return null;
    return {
      mediaKey,
      directPath: meta.directPath || null,
      url: meta.url || null,
      type: meta.type || null,
      mimetype: meta.mimetype || null,
      fileName: meta.fileName || null,
    };
  }

  private async notifyOne(base: string, endpoint: string, payload: Record<string, any>): Promise<void> {
    const sid = payload?.userId ? String(payload.userId) : '';
    const unownedKey = sid ? `${base}|${sid}` : '';
    if (
      unownedKey &&
      endpoint !== 'whatsapp/connected' &&
      endpoint !== 'whatsapp/qr-generated'
    ) {
      const suppressedUntil = this.unownedTargetCache.get(unownedKey);
      if (suppressedUntil && suppressedUntil > Date.now()) {
        return;
      }
    }

    const url = `${base.replace(/\/$/, '')}/${endpoint.replace(/^\//, '')}`;
    const bodyStr = JSON.stringify(payload);

    const signature = this.config.serviceApiKey
      ? crypto.createHmac('sha256', this.config.serviceApiKey).update(bodyStr).digest('hex')
      : '';

    // A dropped webhook is permanent data loss for some events (message.media
    // carries the only copy of the downloaded file's URL). Retry transient
    // failures — timeouts and 5xx — but not 4xx, which is a dead route.
    const highPriority =
      endpoint === 'whatsapp/message-received' ||
      endpoint === 'whatsapp/message-sent' ||
      endpoint === 'whatsapp/message-media';
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await this.acquireSlot(highPriority);
      try {
        await axios.post(url, bodyStr, {
          headers: {
            'Content-Type': 'application/json',
            'X-Service-Signature': signature,
          },
          timeout: this.config.timeoutMs || 8000,
        });
        if (unownedKey) this.unownedTargetCache.delete(unownedKey);
        logger.debug({ endpoint, url }, 'Successfully notified Laravel');
        return;
      } catch (err) {
        lastErr = err;
        const status = (err as any)?.response?.status as number | undefined;
        const bodyMsg = String((err as any)?.response?.data?.message || '');
        if (status === 404 && unownedKey && /session not found/i.test(bodyMsg)) {
          this.unownedTargetCache.set(unownedKey, Date.now() + WebhookDispatcher.UNOWNED_TARGET_TTL_MS);
          logger.debug({ endpoint, url, sessionId: sid }, 'Target Laravel does not own session — suppressed for 5m');
          return;
        }
        const retryable = !status || status >= 500;
        logger.warn(
          { endpoint, attempt, error: err instanceof Error ? err.message : String(err) },
          'Failed to notify Laravel webhook',
        );
        if (!retryable || attempt === 3) return;
      } finally {
        this.releaseSlot();
      }
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    void lastErr;
  }

  public async dispatchUnifiedWebhook(event: WebhookEventPayload): Promise<void> {
    // Optional unified event channel — only fired when Laravel exposes
    // POST {LARAVEL_API_URL}/webhooks/whatsapp and ENGINE_UNIFIED_WEBHOOK=1.
    if (process.env.ENGINE_UNIFIED_WEBHOOK !== '1') return;
    await this.notifyLaravel('webhooks/whatsapp', event);
  }
}
