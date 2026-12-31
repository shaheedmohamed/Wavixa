import { EventEmitter } from 'events';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { WebSocketTransport } from '../transport/WebSocketTransport.js';
import { TcpTransport } from '../transport/TcpTransport.js';
import type { ITransport } from '../transport/ITransport.js';
import { WaNoise } from './WaNoise.js';
import { WaProto, type IKeyPair } from '../protocol/proto/WaProto.js';
import { BinaryEncoder } from '../protocol/binary/Encoder.js';
import {
  BinaryNode,
  getBinaryNodeChild,
  getBinaryNodeChildren,
} from '../protocol/binary/BinaryNode.js';
import { jidDecode, jidEncode } from '../protocol/binary/jid.js';
import { SignalStore, prefixKeyInPublicKey } from '../signal/SignalStore.js';
import { SessionBuilder, type DeviceBundle } from '../signal/SessionBuilder.js';
import { SessionCipher } from '../signal/SessionCipher.js';
import { SenderKeyStore } from '../signal/SenderKeyStore.js';
import { SenderKeyCipher } from '../signal/SenderKeyCipher.js';
import {
  KEEP_ALIVE_INTERVAL_MS,
  MOBILE_DICT_VERSION,
  MOBILE_ENDPOINT,
  MOBILE_NOISE_HEADER,
  MOBILE_PORT,
  QR_TTL_MS,
  QR_TTL_SUBSEQUENT_MS,
  S_WHATSAPP_NET,
  WA_ORIGIN,
  WA_WEBSOCKET_URL,
} from './WaConstants.js';
import { V2_TABLES } from '../protocol/binary/TokenDictionaryV2.js';
import {
  buildPairingQRData,
  configureSuccessfulPairing,
  encodeBigEndian,
  generateLoginNode,
  generateMdTagPrefix,
  generateMobileNode,
  generateRegistrationNode,
  getCompanionPlatformDisplay,
  getCompanionPlatformId,
  xmppPreKey,
  xmppSignedPreKey,
} from './WaPayloads.js';
import { generateWaKeyPair, BufferJSON, type WaCreds } from './WaCreds.js';
import {
  AppStateProcessor,
  CollectionState,
  FlatRecord,
  OutgoingMutation,
} from './AppStateProcessor.js';
import { MediaManager, type MediaType } from '../message/MediaManager.js';
import {
  normalizeMessageContent,
  processHistorySyncNotification,
  unwrapMessage,
  type NormalizedMedia,
  type NormalizedMessage,
  type ParsedHistorySync,
} from '../message/HistorySyncProcessor.js';
import { WaVoipAdapter } from '../voip/WaVoipAdapter.js';
import { logger } from '../config/Logger.js';

const DEBUG_STANZAS = process.env.ENGINE_DEBUG_STANZAS === '1';

/**
 * Errors that mean the WhatsApp socket itself is down: the stanza was never
 * written (or its fate is unknown). These must never be misreported as a
 * recipient-side condition like "No reachable devices" — the recipient is
 * fine, the connection blipped.
 */
export const isTransportError = (e: unknown): boolean => {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /Connection Closed|Connection was lost|Connection Terminated|socket not open|write ECANCELED|Stream Errored/i.test(
    msg,
  );
};

const stanzaSummary = (n: BinaryNode): unknown => ({
  tag: n.tag,
  attrs: n.attrs,
  children: Array.isArray(n.content)
    ? n.content.map((c) => ({
        tag: c.tag,
        attrs: c.attrs,
        kids: Array.isArray(c.content) ? c.content.map((g) => g.tag) : typeof c.content,
      }))
    : typeof n.content,
});

export type WaConnectionState = 'connecting' | 'qr' | 'paired' | 'open' | 'close';

export interface WaClientEvents {
  qr: (qr: string) => void;
  open: (me: { id: string; lid?: string }) => void;
  message: (msg: {
    jid: string;
    sender: string;
    senderPn?: string;
    senderLid?: string;
    notify?: string;
    id: string;
    timestamp?: number;
    fromMe?: boolean;
    edited?: boolean;
    editTargetId?: string;
    viewOnce?: boolean;
    poll?: NormalizedMessage['poll'];
    event?: NormalizedMessage['event'];
    invite?: NormalizedMessage['invite'];
    button?: NormalizedMessage['button'];
    text?: string;
    type?: string;
    body?: string;
    media?: NormalizedMedia;
    latitude?: number;
    longitude?: number;
    quotedMessageId?: string;
    quotedParticipant?: string;
    quotedRemoteJid?: string;
    adContext?: NormalizedMessage['adContext'];
    isForwarded?: boolean;
    mentionedJids?: string[];
    pin?: { action: 'pin' | 'unpin'; messageId?: string; remoteJid?: string };
    raw: unknown;
  }) => void;
  'chat.read': (data: { jid: string; lidJid?: string; read: boolean; lastMessageTimestamp?: number }) => void;
  'chats.read_reconcile': (data: {
    reads: Array<{ jid: string; lidJid?: string; read: boolean; lastMessageTimestamp?: number }>;
  }) => void;
  'chat.archived': (data: { jid: string; archived: boolean }) => void;
  'chat.pinned': (data: { jid: string; pinned: boolean }) => void;
  'history.sync': (payload: ParsedHistorySync) => void;
  'contacts.sync': (payload: {
    contacts: Array<{ jid: string; name: string; firstName?: string }>;
  }) => void;
  'stickers.sync': (payload: {
    stickers: Array<{
      mediaUrl: string;
      width?: number;
      height?: number;
      mimetype?: string;
      animated?: boolean;
    }>;
  }) => void;
  'message.revoked': (revoke: {
    jid: string;
    messageId: string;
    fromMe?: boolean;
    revoker?: string;
  }) => void;
  close: (info: { reason?: string; statusCode?: number; shouldReconnect: boolean }) => void;
  'creds.update': (update: Partial<WaCreds>) => void;
  'pairing-code': (code: string) => void;
  stanza: (node: BinaryNode) => void;
  error: (err: Error) => void;
  __raw_frame: (frame: Uint8Array | BinaryNode) => void;
}

export declare interface WaClient {
  on<E extends keyof WaClientEvents>(event: E, listener: WaClientEvents[E]): this;
  emit<E extends keyof WaClientEvents>(event: E, ...args: Parameters<WaClientEvents[E]>): boolean;
}

const aesEncryptCTR = (plaintext: Uint8Array, key: Uint8Array, iv: Uint8Array): Buffer => {
  const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
};

const derivePairingCodeKey = async (pairingCode: string, salt: Buffer): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(
      pairingCode,
      salt,
      2 << 16,
      32,
      'sha256',
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
};

const CROCKFORD_CHARACTERS = '123456789ABCDEFGHJKLMNPQRSTVWXYZ';
export const bytesToCrockford = (buffer: Buffer): string => {
  let value = 0;
  let bitCount = 0;
  const crockford: string[] = [];
  for (const element of buffer) {
    value = (value << 8) | (element & 0xff);
    bitCount += 8;
    while (bitCount >= 5) {
      crockford.push(CROCKFORD_CHARACTERS.charAt((value >>> (bitCount - 5)) & 31));
      bitCount -= 5;
    }
  }
  if (bitCount > 0) {
    crockford.push(CROCKFORD_CHARACTERS.charAt((value << (5 - bitCount)) & 31));
  }
  return crockford.join('');
};

// FROZEN (2026-12-14 incident): <device-identity> must ride ONLY on pkmsg
// (session-bootstrap) stanzas. Attaching it to 'msg'/'skmsg' makes WhatsApp
// silently drop the message at the recipient AND at our own linked devices
// while still ACKing it — 35-55% of sends stuck on single-tick. Guarded by
// tests/unit/api.test.ts — do not widen this condition.
export const shouldIncludeDeviceIdentityForType = (type: string): boolean => type === 'pkmsg';

/**
 * WhatsApp clients only apply protocol payloads when the stanza declares
 * its kind in the top-level `edit` attribute: 1 = edit, 7 = sender revoke,
 * 8 = admin revoke. Without it the ciphertext decrypts but phones ignore
 * the protocolMessage (or render a broken shell) — most visibly in groups,
 * whose sender-key path must carry the same attribute as pairwise sends.
 */
export const protocolEditAttribute = (type: unknown): '1' | '7' | undefined =>
  type === 'REVOKE' || type === 0
    ? '7'
    : type === 'MESSAGE_EDIT' || type === 14
      ? '1'
      : undefined;

export const shouldForceRetrySessionReplace = (isGroup: boolean, attempts: number): boolean =>
  !isGroup || attempts >= 2;

/** Strip only the multi-device `:device` suffix; PN/LID server identity stays intact. */
export const bareWireJid = (jid: unknown): string => {
  const raw = String(jid || '');
  const decoded = jidDecode(raw);
  return decoded ? jidEncode(decoded.user, decoded.server) : raw.replace(/:\d+(?=@)/, '');
};

/**
 * Retry resends often change transport shape: an skmsg arrives from
 * status@broadcast with the author in participant, while its pairwise resend
 * arrives directly from that author. The decrypt dedupe key must therefore use
 * the author identity, not the transport `from`.
 */
export const incomingDecryptCacheKey = (
  attrs: Record<string, unknown>,
  normalizeAuthor?: (jid: string) => string,
): string | null => {
  const id = String(attrs.id || '');
  const bareAuthor = bareWireJid(
    attrs.participant || attrs.participant_pn || attrs.participant_lid || attrs.from,
  );
  const author = normalizeAuthor ? normalizeAuthor(bareAuthor) : bareAuthor;
  return id && author ? `${id}|${author}` : null;
};

/**
 * Sender-key iterations are committed only after plaintext verification.
 * "already consumed" therefore means another copy of this stanza already
 * decrypted — a retry cannot rewind that iteration and only manufactures
 * more poisoned copies.
 */
export const isConsumedSkmsgError = (message: unknown): boolean =>
  typeof message === 'string' && /^skmsg iteration \d+ already consumed/.test(message);

/** Pairwise message keys are deleted only after a verified successful decrypt. */
export const isConsumedPairwiseError = (message: unknown): boolean =>
  typeof message === 'string' && message.includes('Key used already');

/** Media type carried on the outer encrypted node, following WA Web's mediaTypeFromProtobuf. */
export const encMediaType = (message: unknown, depth = 0): string | undefined => {
  if (!message || typeof message !== 'object' || depth > 10) return undefined;
  const m = message as Record<string, any>;
  const wrapped =
    m.deviceSentMessage ||
    m.ephemeralMessage ||
    m.groupMentionedMessage ||
    m.viewOnceMessageV2Extension ||
    m.viewOnceMessage ||
    m.viewOnceMessageV2 ||
    m.documentWithCaptionMessage ||
    m.spoilerMessage ||
    m.botInvokeMessage ||
    m.associatedChildMessage ||
    m.pollCreationOptionImageMessage ||
    m.groupStatusMessageV2 ||
    m.groupStatusMessage;
  if (wrapped) return encMediaType(wrapped.message, depth + 1);
  if (m.imageMessage) return 'image';
  if (m.stickerMessage) return 'sticker';
  if (m.documentMessage) return 'document';
  if (m.audioMessage) return m.audioMessage.ptt ? 'ptt' : 'audio';
  if (m.videoMessage) return m.videoMessage.gifPlayback ? 'gif' : 'video';
  if (m.ptvMessage) return 'ptv';
  if (m.locationMessage) return m.locationMessage.isLive ? 'livelocation' : 'location';
  if (m.liveLocationMessage) return 'livelocation';
  if (m.contactMessage) return 'vcard';
  if (m.contactsArrayMessage) return 'contact_array';
  if (m.groupInviteMessage || m.eventInviteMessage) return 'url';
  if (m.extendedTextMessage?.matchedText?.trim?.()) return 'url';
  return undefined;
};

const fullDeviceAddress = (jid: string): string | null => {
  const decoded = jidDecode(jid);
  if (!decoded) return null;
  const server = decoded.server === 'c.us' ? 's.whatsapp.net' : decoded.server;
  return `${decoded.user}.0:${decoded.device ?? 0}@${server}`;
};

/**
 * Participant hash WhatsApp servers compare with their own fanout expansion:
 * version 2, SHA-256 over the sorted full recipient-device addresses, first
 * 6 bytes. The sending device itself is not a recipient and is not hashed.
 */
export const participantListHashV2 = (deviceJids: string[]): string => {
  const addresses = new Set<string>();
  for (const jid of deviceJids) {
    const full = fullDeviceAddress(jid);
    if (full) addresses.add(full);
  }
  const digest = crypto
    .createHash('sha256')
    .update(Buffer.from([...addresses].sort().join('')))
    .digest();
  return `2:${digest.subarray(0, 6).toString('base64')}`;
};

/** Hosted device 99 is not a normal companion target for sender-key distribution. */
export const isHostedOrVirtualDevice = (jid: string): boolean => {
  const decoded = jidDecode(jid);
  return !!decoded && ((decoded.device ?? 0) === 99 || decoded.server.startsWith('hosted'));
};

export function parseGroupParticipant(attrs: Record<string, unknown>): {
  jid: string;
  lid?: string;
  pn?: string;
  admin: boolean;
  superadmin: boolean;
} {
  const rawJid = String(attrs.jid || '');
  const decoded = jidDecode(rawJid);
  const bare = decoded ? jidEncode(decoded.user, decoded.server) : rawJid.replace(/:\d+(?=@)/, '');
  const rawLid = attrs.lid ? String(attrs.lid) : undefined;
  const lidDecoded = rawLid ? jidDecode(rawLid) : undefined;
  const lid = lidDecoded
    ? jidEncode(lidDecoded.user, lidDecoded.server)
    : bare.endsWith('@lid')
      ? bare
      : undefined;
  const pn = attrs.phone_number
    ? `${String(attrs.phone_number).replace(/\D/g, '')}@s.whatsapp.net`
    : bare.endsWith('@s.whatsapp.net')
      ? bare
      : undefined;
  const type = String(attrs.type || '');
  return {
    jid: bare,
    lid,
    pn,
    admin: type === 'admin' || type === 'superadmin',
    superadmin: type === 'superadmin',
  };
}

/**
 * WaClient — a real WhatsApp Web multi-device client implementing the
 * live wire protocol: Noise_XX handshake, WABinary stanzas, QR pairing,
 * phone-number pairing, pre-key upload, keepalive, and stanza routing.
 */
export class WaClient extends EventEmitter {
  private transport: ITransport | null = null;
  private noise: WaNoise | null = null;
  private encoder = new BinaryEncoder();
  private readonly uqTagId = generateMdTagPrefix();
  private epoch = 1;

  private pendingQueries = new Map<string, { resolve: (n: BinaryNode) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private qrTimer: NodeJS.Timeout | null = null;
  private lastDateRecv = 0;
  private closed = true;
  private expectsRestartAfterPairing = false;

  public state: WaConnectionState = 'close';
  public readonly signalStore: SignalStore;
  public readonly senderKeyStore: SenderKeyStore;
  /** Voice/video calling over the same pairing — see src/voip/WaVoipAdapter. */
  public readonly voip: WaVoipAdapter;
  private readonly senderKeyCipher: SenderKeyCipher;
  private readonly decryptQueues = new Map<string, Promise<unknown>>();

  private withDecryptLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.decryptQueues.get(key) || Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.then(() => undefined, () => undefined);
    this.decryptQueues.set(key, tail);
    tail.then(() => {
      if (this.decryptQueues.get(key) === tail) {
        this.decryptQueues.delete(key);
      }
    });
    return run;
  }

  /**
   * Per-collection syncd integrity state (version + LtHash over mutation
   * value MACs + indexMac→valueMac map). Rebuilt on every connect from the
   * version-0 resync replay; required for the WRITE path — the server
   * rejects patches whose snapshotMac/patchMac don't chain on its state.
   */
  private appState = new Map<string, {
    version: number;
    hash: Buffer;
    macs: Map<string, Buffer>;
    keyId?: Buffer;
  }>();
  private lastAppStateKeyId: Buffer | undefined;
  private appStateSendChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly creds: WaCreds,
    private readonly opts: {
      url?: string;
      connectTimeoutMs?: number;
      sessionId?: string;
      onCredsUpdate?: (creds: WaCreds) => void;
    } = {},
  ) {
    super();
    this.signalStore = new SignalStore(
      creds as WaCreds & { signalSessions?: Record<string, import('../signal/SessionTypes.js').SessionRecordData> },
      () => this.saveCreds(),
    );
    this.senderKeyStore = new SenderKeyStore(
      creds as WaCreds & { signalSenderKeys?: Record<string, import('../signal/SenderKeyStore.js').SenderKeyStateData> },
      () => this.saveCreds(),
    );
    this.senderKeyCipher = new SenderKeyCipher(this.senderKeyStore);
    this.loadSentCache();
    this.loadRetryRequestCounters();
    // Voice calls ride the SAME multi-device session as messages — one QR
    // pairing activates both. The adapter wraps the @zapo-js/voip signaling +
    // media stack, bridging it onto this client's signal/transport primitives.
    this.voip = new WaVoipAdapter({
      sendNode: (node) => this.sendNode(node),
      query: (node, timeoutMs) => this.query(node, timeoutMs),
      getCreds: () => ({
        me: this.creds.me,
        account: this.creds.account,
        mobile: this.creds.mobile,
      }),
      signalStore: this.signalStore,
      assertSessions: (jids) => this.assertSessions(jids),
      getDeviceList: (jids) => this.getDeviceList(jids),
      resolveCounterparts: (jids) => this.resolveLidUsers(jids),
      lidUserToPn: (user) => this.lidUserToPnUser(user),
      cryptoLock: (key, fn) => this.withDecryptLock(key, fn),
      lookupTcToken: (bareJid) => {
        const direct = this.tcTokenCache.get(bareJid);
        if (direct) return direct;
        const bareUser = bareJid.split('@')[0];
        for (const [jid, token] of this.tcTokenCache) {
          if (!token) continue;
          if ((jid.split('@')[0] || '').split(':')[0] === bareUser) return token;
        }
        return undefined;
      },
    });
  }

  public get isOpen(): boolean {
    return this.transport?.isConnected === true && !this.closed;
  }

  private generateMessageTag(): string {
    return `${this.uqTagId}${this.epoch++}`;
  }

  // ------------------------------------------------------------------
  // Connection lifecycle
  // ------------------------------------------------------------------

  public async connect(): Promise<void> {
    if (!this.closed) {
      return;
    }
    this.closed = false;
    this.state = 'connecting';

    const ephemeralKeyPair: IKeyPair = generateWaKeyPair();

    // Primary devices (registered accounts) live on the mobile TCP endpoint
    // with the WA\x05 protocol + dictionary v2; companions keep the web socket.
    const isMobile = this.creds.mobile === true;
    const tables = isMobile && MOBILE_DICT_VERSION === 2 ? V2_TABLES : undefined;
    this.noise = new WaNoise(ephemeralKeyPair, {
      waHeader: isMobile ? MOBILE_NOISE_HEADER : undefined,
      tables,
    });
    if (isMobile) {
      this.encoder = new BinaryEncoder(tables);
    }
    const noise = this.noise;
    const eph = ephemeralKeyPair;

    this.transport = isMobile
      ? new TcpTransport({
          host: MOBILE_ENDPOINT,
          port: MOBILE_PORT,
          connectTimeoutMs: this.opts.connectTimeoutMs ?? 20_000,
        })
      : new WebSocketTransport({
          origin: WA_ORIGIN,
          pingIntervalMs: 0, // keepalive handled at stanza level
          connectTimeoutMs: this.opts.connectTimeoutMs ?? 20_000,
        });

    this.transport.onMessage((data: Buffer) => {
      this.lastDateRecv = Date.now();
      noise.decodeFrame(data, (frame) => void this.onFrame(frame));
    });

    this.transport.onClose((code, reason) => {
      void this.end(new Error(`Connection Terminated (${code}: ${reason})`));
    });

    this.transport.onError((err) => {
      // Node kills the process when 'error' is emitted with no listener —
      // a socket dying mid-flight used to take the whole engine down and
      // flap every session through the reconnect loop.
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      } else {
        logger.warn({ err: String(err) }, 'transport error');
      }
    });

    await this.transport.connect(
      isMobile
        ? `tcp://${MOBILE_ENDPOINT}:${MOBILE_PORT}`
        : this.opts.url || WA_WEBSOCKET_URL,
    );
    await this.validateConnection(eph);
  }

  private async validateConnection(ephemeralKeyPair: IKeyPair): Promise<void> {
    const noise = this.noise!;

    // -> e
    const helloBytes = await WaProto.encodeHandshakeMessage({
      clientHello: { ephemeral: ephemeralKeyPair.public },
    });

    const result = await this.awaitNextFrame(helloBytes);
    const handshake = await WaProto.decodeHandshakeMessage(Buffer.from(result));

    // <- e, ee, s, es + cert validation; -> keyEnc
    const keyEnc = await noise.processHandshake(handshake.serverHello, this.creds.noiseKey);

    // -> s, se, clientPayload
    const clientPayload = this.creds.mobile && this.creds.me
      ? await generateMobileNode(this.creds)
      : this.creds.me
        ? await generateLoginNode(this.creds.me.id)
        : await generateRegistrationNode(this.creds);

    const payloadEnc = noise.encrypt(clientPayload);
    await this.sendRawMessage(
      await WaProto.encodeHandshakeMessage({
        clientFinish: { static: keyEnc, payload: payloadEnc },
      }),
    );

    noise.finishInit();
    this.startKeepAlive();
  }

  private awaitNextFrame(sendMsg?: Uint8Array): Promise<Uint8Array> {
    const timeoutMs = this.opts.connectTimeoutMs ?? 20_000;
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off('__raw_frame', onFrame);
        reject(new Error('Timed out waiting for handshake response'));
      }, timeoutMs);

      const onFrame = (frame: Uint8Array | BinaryNode) => {
        clearTimeout(timer);
        this.off('__raw_frame', onFrame);
        resolve(frame as Uint8Array);
      };

      this.on('__raw_frame', onFrame);

      if (sendMsg) {
        this.sendRawMessage(sendMsg).catch((err) => {
          clearTimeout(timer);
          this.off('__raw_frame', onFrame);
          reject(err);
        });
      }
    });
  }

  private async onFrame(frame: Uint8Array | BinaryNode): Promise<void> {
    // Pre-transport frames (handshake) arrive as raw bytes
    if (frame instanceof Uint8Array || Buffer.isBuffer(frame)) {
      this.emit('__raw_frame', frame);
      return;
    }

    this.dispatchStanza(frame).catch((err) => {
      // Same unhandled-'error' guard as onError: e.g. an ack send hitting a
      // just-closed socket throws 'Connection Closed' inside dispatch —
      // fatal before, now logged and the reconnect flow owns recovery.
      const error = err instanceof Error ? err : new Error(String(err));
      if (this.listenerCount('error') > 0) {
        this.emit('error', error);
      } else {
        logger.warn({ err: error.message, tag: frame.tag }, 'stanza dispatch failed');
      }
    });
  }

  private async dispatchStanza(node: BinaryNode): Promise<void> {
    const msgId = node.attrs.id;

    if (DEBUG_STANZAS) {
      logger.info({ me: this.creds.me?.id, in: stanzaSummary(node) }, 'stanza <<');
    }

    // resolve pending query
    if (msgId && this.pendingQueries.has(msgId)) {
      const q = this.pendingQueries.get(msgId)!;
      this.pendingQueries.delete(msgId);
      clearTimeout(q.timer);
      q.resolve(node);
      return;
    }

    // Incoming stanzas may carry a tctoken — the sender's consent token we
    // need to presence-subscribe to a non-contact (privacy requirement).
    if (node.attrs.tctoken && node.attrs.from) {
      if (this.tcTokenCache.size >= WaClient.TC_TOKEN_CACHE_MAX) {
        this.tcTokenCache.clear();
      }
      this.tcTokenCache.set(
        node.attrs.from,
        Buffer.from(String(node.attrs.tctoken), 'base64'),
      );
    }

    const child0 = Array.isArray(node.content) ? node.content[0]?.tag : '';

    switch (node.tag) {
      case 'xmlstreamend':
        await this.end(new Error('Connection Terminated by Server'));
        return;

      case 'stream:error': {
        const [reasonNode] = getBinaryNodeChildren(node);
        const code = node.attrs.code ? +node.attrs.code : undefined;
        await this.end(
          Object.assign(new Error(`Stream Errored (${reasonNode?.tag || node.attrs.code || 'unknown'})`), {
            statusCode: code,
          }),
        );
        return;
      }

      case 'failure': {
        const reason = +(node.attrs.reason || 500);
        await this.end(Object.assign(new Error('Connection Failure'), { statusCode: reason }));
        return;
      }

      case 'success': {
        await this.onLoginSuccess(node);
        return;
      }

      case 'iq': {
        if (node.attrs.type === 'set' && child0 === 'pair-device') {
          await this.onPairDeviceIq(node);
        } else if (child0 === 'pair-success') {
          await this.onPairSuccess(node);
        }
        break;
      }

      case 'ib': {
        if (child0 === 'offline_preview') {
          // Echo the pending count back — the server keeps the socket in
          // "draining backlog" mode until the full queue is acked, and
          // won't push live messages while it thinks items remain.
          const preview = getBinaryNodeChild(node, 'offline_preview');
          const count = preview?.attrs?.count || '100';
          await this.sendNode({
            tag: 'ib',
            attrs: {},
            content: [{ tag: 'offline_batch', attrs: { count } }],
          });
        } else if (child0 === 'edge_routing') {
          const edgeRoutingNode = getBinaryNodeChild(node, 'edge_routing');
          const routingInfo = getBinaryNodeChild(edgeRoutingNode, 'routing_info');
          if (routingInfo?.content && Buffer.isBuffer(routingInfo.content)) {
            this.creds.routingInfo = Buffer.from(routingInfo.content);
            this.saveCreds();
            // The server expects the routing info echoed back to complete
            // edge-routing setup — without the echo it never marks the
            // socket fully live and holds message pushes for reconnect.
            await this.sendNode({
              tag: 'ib',
              attrs: {},
              content: [
                {
                  tag: 'edge_routing',
                  attrs: {},
                  content: [
                    {
                      tag: 'routing_info',
                      attrs: {},
                      content: routingInfo.content,
                    },
                  ],
                },
              ],
            });
          }
        } else if (child0 === 'dirty') {
          // Server tells us an app-state collection is dirty — resync so
          // the device is marked current and eligible for live pushes.
          void this.resyncAppState().catch(() => undefined);
        } else if (child0 === 'downgrade_webclient') {
          await this.end(new Error('Multi-device beta not joined'));
          return;
        }
        break;
      }

      // WhatsApp now delivers contact statuses as top-level <status>
      // stanzas (not <message>). Unhandled they were never acked — the
      // server then stalls the whole offline backlog and can close the
      // socket with stream:error <ack class='status'/>. Route them through
      // the identical message pipeline: the transport ack mirrors
      // class=node.tag so it emits <ack class='status'>.
      case 'status':
      case 'message': {
        this.emit('stanza', node);
        // Ack immediately — decrypt/LID-resolution must not hold up the
        // server ack or WhatsApp will re-queue and redeliver the stanza.
        void this.ackMessageNode(node).catch(() => undefined);
        // decrypt enc payloads and emit 'message' event (process pkmsg/msg before skmsg so
        // inline SKDM distributions land before group payload decryption).
        const encNodes = getBinaryNodeChildren(node, 'enc').slice().sort((a, b) => {
          const rank = (t?: string) => (t === 'pkmsg' ? 0 : t === 'msg' ? 1 : 2);
          return rank(a.attrs.type) - rank(b.attrs.type);
        });
        let decryptedAny = false;
        let sawConsumedDecryptFailure = false;
        let sawOtherDecryptFailure = false;
        const decryptCacheKey = this.incomingDecryptCacheKeyForNode(node);
        const priorSuccessfulTypes = this.successfulEncTypes(decryptCacheKey);
        for (const encNode of encNodes) {
          try {
            const encType = String(encNode.attrs.type || '');
            if (priorSuccessfulTypes.has(encType)) {
              continue;
            }
            const ciphertext = encNode.content as Buffer;
            if (!Buffer.isBuffer(ciphertext)) continue;
            // LID-era group stanzas carry participant_pn/participant_lid
            // instead of a plain participant attr — never fall through to
            // the group JID or the stored `from` becomes the group itself.
            const from =
              node.attrs.participant ||
              node.attrs.participant_pn ||
              node.attrs.participant_lid ||
              node.attrs.from!;
            const lockKey =
              encType === 'skmsg'
                ? `sk:${node.attrs.from}|${from}`
                : `sig:${from}`;
            const { plaintext, decoded } = await this.withDecryptLock(lockKey, async () => {
              const cipher = new SessionCipher(this.signalStore, from);
              const pt =
                encType === 'pkmsg'
                  ? await cipher.decryptPreKeyWhisperMessage(ciphertext)
                  : encType === 'msg'
                    ? await cipher.decryptWhisperMessage(ciphertext)
                    : encType === 'skmsg'
                      ? await this.senderKeyCipher.decrypt(
                          ciphertext,
                          String(node.attrs.from),
                          from,
                        )
                      : undefined;
              if (!pt) return { plaintext: undefined, decoded: undefined };
              // The Signal key is consumed at this point even if protobuf
              // decoding or our content normalization later fails — retries
              // cannot make that key decryptable again.
              this.markSuccessfulEncType(decryptCacheKey, encType);
              // strip random pad (last byte = pad length)
              const padLen = pt[pt.length - 1]!;
              const unpadded =
                padLen > 0 && padLen <= pt.length
                  ? pt.subarray(0, pt.length - padLen)
                  : pt;
              const dec = await WaProto.decodeMessage(Buffer.from(unpadded));

              // A pairwise-encrypted message may carry a sender-key distribution
              // for a group/broadcast the author posts to — await it here so a
              // companion skmsg in the same stanza (or next microtask) sees it.
              await this.processSenderKeyDistribution(dec, from).catch((e) =>
                logger.debug({ err: e }, 'sender-key distribution processing failed'),
              );
              return { plaintext: pt, decoded: dec };
            });
            if (!plaintext || !decoded) continue;
            decryptedAny = true;
            this.markSuccessfulEncType(decryptCacheKey, encType);

            // Protocol-level payloads (history sync, key shares, edits) are
            // not chat messages — route them to their own handlers. Own-phone
            // stanzas wrap the protocolMessage inside deviceSentMessage (and
            // possibly ephemeral/view-once shells), so peel until it
            // surfaces — unwrapMessage would consume the edit payload itself.
            const PROTO_PEEL = [
              'deviceSentMessage',
              'ephemeralMessage',
              'viewOnceMessage',
              'viewOnceMessageV2',
              'viewOnceMessageV2Extension',
              'documentWithCaptionMessage',
              'editedMessage',
            ];
            let protocol = decoded.protocolMessage;
            for (let hop = 0, cur: any = decoded; !protocol && hop < 8; hop++) {
              cur = PROTO_PEEL.map((w) => cur?.[w]?.message).find(Boolean);
              if (!cur) break;
              protocol = cur.protocolMessage;
            }
            if (protocol?.historySyncNotification) {
              void this.handleHistorySyncNotification(protocol.historySyncNotification);
              continue;
            }
            // The primary pushes the keys that decrypt the owner's address
            // book (ContactAction mutations in the app-state collections).
            if (protocol?.appStateSyncKeyShare) {
              void this.handleAppStateKeyShare(protocol.appStateSyncKeyShare).catch((e) =>
                logger.debug({ err: e }, 'app-state key share handling failed'),
              );
              continue;
            }
            // Our app-state is declared corrupt/stale server-side — re-pull.
            if (protocol?.appStateFatalExceptionNotification) {
              void this.resyncAppState().catch(() => undefined);
              continue;
            }
            // "Delete for everyone" arrives as protocolMessage{type: REVOKE,
            // key: <the deleted message's key>}. Surface it so Laravel can
            // flag the row instead of deleting it (anti-delete).
            if (
              protocol &&
              (protocol.type === 0 || protocol.type === 'REVOKE') &&
              protocol.key?.id
            ) {
              try {
                const revokedKey = protocol.key;
                const stripDeviceJid = (jid: string | undefined): string | undefined => {
                  if (!jid) return jid;
                  const d = jidDecode(jid);
                  return d ? jidEncode(d.user, d.server) : jid;
                };
                let revokeChat =
                  stripDeviceJid(revokedKey.remoteJid) ||
                  stripDeviceJid(node.attrs.from!)!;
                const senderPnAttr =
                  node.attrs.sender_pn || node.attrs.participant_pn;
                if (revokeChat.endsWith('@lid')) {
                  if (senderPnAttr) {
                    this.seedLidMappings([
                      { lid: revokeChat, pn: `${String(senderPnAttr).split('@')[0]}@s.whatsapp.net` },
                    ]);
                    revokeChat = `${String(senderPnAttr).split('@')[0]}@s.whatsapp.net`;
                  } else {
                    try {
                      const pn = (await this.resolveLidUsers([revokeChat])).get(revokeChat);
                      if (pn) revokeChat = pn;
                    } catch { /* keep the LID form */ }
                  }
                }
                this.emit('message.revoked', {
                  jid: revokeChat,
                  messageId: revokedKey.id,
                  fromMe: !!revokedKey.fromMe,
                  revoker: stripDeviceJid(node.attrs.from),
                });
              } catch (revErr) {
                logger.debug({ err: revErr }, 'revoke handling failed');
              }
              continue;
            }
            // Edits arrive as protocolMessage.editedMessage — let them fall
            // through to normal content handling; all other protocol frames
            // (key shares, ephemeral settings) are dropped.
            if (protocol && !protocol.editedMessage) {
              const pdoResponse = protocol.peerDataOperationRequestResponseMessage;
              if (pdoResponse) {
                const results = (pdoResponse.peerDataOperationResult || []).map((r: any) => ({
                  fullHistoryResponseCode:
                    r?.fullHistorySyncOnDemandRequestResponse?.responseCode,
                  chunkRetry: r?.historySyncChunkRetryResponse
                    ? {
                        syncType: r.historySyncChunkRetryResponse.syncType,
                        chunkOrder: r.historySyncChunkRetryResponse.chunkOrder,
                        responseCode: r.historySyncChunkRetryResponse.responseCode,
                      }
                    : undefined,
                }));
                logger.info(
                  { requestType: pdoResponse.peerDataOperationRequestType, results },
                  'Peer data operation response received',
                );
                // SEND_RECENT_STICKER_BOOTSTRAP answer — each result carries a
                // full stickerMessage with CDN coords. Download every tiny
                // webp (sticker keys == image keys) and fan the local URLs out
                // to the CRM sticker library.
                if (
                  Number(pdoResponse.peerDataOperationRequestType) === 1 ||
                  pdoResponse.peerDataOperationRequestType === 'SEND_RECENT_STICKER_BOOTSTRAP'
                ) {
                  void (async () => {
                    try {
                      const stickers: Array<{
                        mediaUrl: string;
                        width?: number;
                        height?: number;
                        mimetype?: string;
                        animated?: boolean;
                      }> = [];
                      const rows = (pdoResponse.peerDataOperationResult || [])
                        .map((r: any) => r?.stickerMessage)
                        .filter((s: any) => s?.directPath && s?.mediaKey);
                      const downloads = await Promise.allSettled(
                        rows.slice(0, 60).map(async (s: any) => {
                          const mediaUrl = await MediaManager.downloadAndSaveMedia({
                            directPath: s.directPath,
                            url: s.url,
                            mediaKey: Buffer.isBuffer(s.mediaKey)
                              ? s.mediaKey
                              : Buffer.from(s.mediaKey),
                            type: 'image',
                            mimetype: s.mimetype || 'image/webp',
                          });
                          if (!mediaUrl) return null;
                          return {
                            mediaUrl,
                            width: s.width != null ? Number(s.width) : undefined,
                            height: s.height != null ? Number(s.height) : undefined,
                            mimetype: s.mimetype || 'image/webp',
                            animated: s.isAnimated === true,
                          };
                        }),
                      );
                      for (const d of downloads) {
                        if (d.status === 'fulfilled' && d.value) stickers.push(d.value);
                      }
                      if (stickers.length) {
                        logger.info({ count: stickers.length }, 'sticker bootstrap downloaded');
                        this.emit('stickers.sync', { stickers });
                      }
                    } catch (err) {
                      logger.warn({ err }, 'sticker bootstrap handling failed');
                    }
                  })();
                }
              } else {
                logger.debug(
                  { protocolType: protocol.type, keys: Object.keys(protocol).filter((k) => protocol[k]) },
                  'Dropping non-chat protocol message',
                );
              }
              continue;
            }

            const { message: unwrapped, fromMe, destinationJid, edited } =
              unwrapMessage(decoded);
            if (edited) {
              logger.info(
                { msgId, from: node.attrs.from, targetId: protocol?.key?.id },
                'edit stanza received',
              );
            }
            // Forensic: attribute fromMe echoes to the originating linked
            // device (`from`/`participant` carry <account>:<device> on MD
            // fanout). Temporary — remove once the replay client is found.
            if (fromMe) {
              logger.info(
                {
                  msgId,
                  from: node.attrs.from,
                  participant: node.attrs.participant,
                  recipient: node.attrs.recipient,
                  senderPn: node.attrs.sender_pn,
                  senderLid: node.attrs.sender_lid,
                  destinationJid,
                  contentKeys: Object.keys(unwrapped || {}).filter(
                    (k) => (unwrapped as any)[k] != null,
                  ),
                },
                'fromMe echo stanza',
              );
            }
            if (unwrapped.audioMessage) {
              const am = unwrapped.audioMessage as Record<string, unknown>;
              logger.info(
                {
                  from: node.attrs.from,
                  mimetype: am.mimetype,
                  seconds: am.seconds,
                  ptt: am.ptt,
                  fileLength: am.fileLength,
                  hasUrl: !!am.url,
                  hasDirectPath: !!am.directPath,
                  viewOnce: am.viewOnce,
                },
                'incoming audioMessage',
              );
            }
            const norm = normalizeMessageContent(unwrapped);
            // senderKeyDistributionMessage and other content-less frames must
            // not surface as empty chat bubbles.
            if (!norm) {
              // Broadcast stanzas feed the CRM story feed — a silent drop here
              // is a missing status, so log what the frame actually carried.
              if (node.attrs.from === 'status@broadcast') {
                logger.info(
                  {
                    msgId,
                    from: node.attrs.from,
                    participant: node.attrs.participant,
                    fromMe,
                    destinationJid,
                    contentKeys: Object.keys(unwrapped || {}).filter(
                      (k) => (unwrapped as any)[k] != null,
                    ),
                  },
                  'status stanza dropped: no displayable content',
                );
              }
              continue;
            }

            // Strip the :device suffix so one contact maps to one chat —
            // 40141267726363:11@lid and :7@lid are the same conversation.
            const stripDevice = (jid: string | undefined): string | undefined => {
              if (!jid) return jid;
              const d = jidDecode(jid);
              return d ? jidEncode(d.user, d.server) : jid;
            };

            // Resolve LID-addressed 1:1 chats to the PN identity — sender_pn
            // when present, else a usync 'lid' lookup — so one contact stays
            // one conversation instead of splitting across PN/LID twins.
            const senderPnRaw = node.attrs.sender_pn || node.attrs.participant_pn;
            const senderLidAttr = node.attrs.sender_lid || node.attrs.participant_lid;
            let chatJid = destinationJid || stripDevice(node.attrs.from!)!;
            let lidJid: string | undefined;
            if (chatJid.endsWith('@lid') && !chatJid.includes('@g.us')) {
              if (senderPnRaw) {
                lidJid = chatJid;
                chatJid = `${String(senderPnRaw).split('@')[0]}@s.whatsapp.net`;
                this.seedLidMappings([{ lid: lidJid, pn: chatJid }]);
              } else {
                try {
                  const pn = (await this.resolveLidUsers([chatJid])).get(chatJid);
                  if (pn) {
                    lidJid = chatJid;
                    chatJid = pn;
                  }
                } catch { /* keep the LID form */ }
              }
            }
            // Group senders ride as `participant` — their pn/lid twin attrs
            // seed the mapping cache the same way 1:1 chat senders do.
            if (senderPnRaw && senderLidAttr) {
              this.seedLidMappings([
                {
                  lid: stripDevice(senderLidAttr),
                  pn: `${String(senderPnRaw).split('@')[0]}@s.whatsapp.net`,
                },
              ]);
            }

            this.emit('message', {
              jid: chatJid,
              sender: stripDevice(from)!,
              senderPn: senderPnRaw,
              senderLid: lidJid || stripDevice(senderLidAttr),
              notify: node.attrs.notify,
              id: msgId || '',
              timestamp: +(node.attrs.t || 0) || undefined,
              fromMe,
              edited,
              // The protocol stanza carries its OWN message id — the key
              // inside it points at the message being edited, which is the
              // row Laravel must update. `protocol` is the same node found
              // above (peeled through deviceSentMessage/ephemeral shells).
              editTargetId: edited ? protocol?.key?.id : undefined,
              viewOnce: norm.viewOnce,
              poll: norm.poll,
              event: norm.event,
              invite: norm.invite,
              button: norm.button,
              text: norm.type === 'text' ? norm.body : undefined,
              type: norm.type,
              body: norm.body,
              media: norm.media,
              latitude: norm.latitude,
              longitude: norm.longitude,
              quotedMessageId: norm.quotedMessageId,
              quotedParticipant: norm.quotedParticipant,
              quotedRemoteJid: norm.quotedRemoteJid,
              adContext: norm.adContext,
              isForwarded: norm.isForwarded,
              mentionedJids: norm.mentionedJids,
              pin: norm.pin,
              raw: decoded,
            });
          } catch (decErr) {
            const decryptErrorMessage = decErr instanceof Error ? decErr.message : String(decErr);
            if (
              isConsumedSkmsgError(decryptErrorMessage) ||
              isConsumedPairwiseError(decryptErrorMessage)
            ) {
              sawConsumedDecryptFailure = true;
            } else {
              sawOtherDecryptFailure = true;
            }
            logger.debug(
              { from: node.attrs.from, id: node.attrs.id, err: decErr },
              'incoming message decrypt failed',
            );
            // "No sender key" skmsg — the author's group key rotates in and
            // the stanza dies here even though the distribution usually lands
            // moments later inside their next pairwise message. Buffer the
            // stanza and re-dispatch it on key arrival instead of losing the
            // message (the same recovery "Waiting for this message" rows get).
            if (encNode.attrs.type === 'skmsg' && !isConsumedSkmsgError(decryptErrorMessage)) {
              this.bufferUndecryptable(node);
            }
          }
        }
        // Every enc payload failed (missing/stale session, consumed prekey):
        // ask the sender to re-encrypt with fresh keys. Without this the
        // message is silently lost — the sender sees it delivered, we see nothing.
        if (encNodes.length && !decryptedAny) {
          // A concurrent copy may have finished AFTER this stanza entered
          // its decrypt lock — consult the live cache again, not only the
          // snapshot taken before the loop.
          const latestSuccessfulTypes = this.successfulEncTypes(decryptCacheKey);
          // Enc payloads are alternate copies of the same wire message (or a
          // pairwise SKDM companion). Once ANY copy decrypted, a duplicate
          // that now fails is key-consumption noise — asking the peer for yet
          // another resend only multiplies the storm.
          const isDuplicateOfDecryptedCopy = latestSuccessfulTypes.size > 0;
          if (isDuplicateOfDecryptedCopy) {
            logger.debug(
              { id: node.attrs.id, from: node.attrs.from },
              'duplicate decrypted stanza skipped — no new retry request',
            );
            break;
          }
          if (sawConsumedDecryptFailure && !sawOtherDecryptFailure) {
            logger.debug(
              { id: node.attrs.id, from: node.attrs.from },
              'consumed-key replay suppressed — cannot be healed by retry',
            );
            break;
          }
          // One delayed re-attempt — a send that fails during a socket flap
          // otherwise drops the request (and the message) permanently. If
          // that also fails the node is queued and flushed on the next
          // reconnect — the backlog push right after a reconnect is exactly
          // when both pile up together.
          void this.sendRetryRequest(node).catch(() =>
            setTimeout(() => {
              void this.sendRetryRequest(node, true).catch(() =>
                this.queueRetryRequest(node),
              );
            }, 2500),
          );
        }
        break;
      }

      case 'receipt': {
        // Call-signaling receipts (offer/accept/terminate/transport/…) belong
        // to the voip stack, which sends its own ack shape — never the generic
        // receipt ack below.
        if (await this.voip.handleIncomingStanza(node)) {
          break;
        }
        void this.ackStanza(node);
        // A peer device that could not decrypt our message asks for a resend
        // with fresh key material attached. Without this the recipient sees
        // "Waiting for this message. Check your phone." forever.
        if (node.attrs.type === 'retry') {
          logger.info(
            {
              retryNode: JSON.stringify(node, (_k, v) =>
                Buffer.isBuffer(v) || v instanceof Uint8Array
                  ? `<b64:${Buffer.from(v).length}b>`
                  : v,
              ),
            },
            'retry receipt received',
          );
          void this.handleRetryReceipt(node).catch((err) =>
            logger.warn({ err }, 'retry receipt handling failed'),
          );
        } else if (node.attrs.type === 'read-self') {
          // Primary phone / companion read incoming messages in this chat.
          const stripDev = (j?: string) => {
            if (!j) return undefined;
            const d = jidDecode(j);
            return d ? jidEncode(d.user, d.server) : j;
          };
          const meBare = stripDev(this.creds.me?.id);
          const meLidBare = stripDev(this.creds.me?.lid);
          let rawChat = stripDev(node.attrs.from);
          if (rawChat && (rawChat === meBare || rawChat === meLidBare) && node.attrs.recipient) {
            rawChat = stripDev(node.attrs.recipient);
          }
          if (rawChat && !rawChat.endsWith('@broadcast')) {
            void (async () => {
              let chatJid = rawChat!;
              let lidJid: string | undefined;
              const senderPn = node.attrs.sender_pn || node.attrs.recipient_pn;
              if (chatJid.endsWith('@lid') && !chatJid.endsWith('@g.us')) {
                lidJid = chatJid;
                if (senderPn) {
                  chatJid = `${String(senderPn).split('@')[0]}@s.whatsapp.net`;
                } else {
                  try {
                    const pn = (await this.resolveLidUsers([chatJid])).get(chatJid);
                    if (pn) chatJid = pn;
                  } catch { /* keep LID */ }
                }
              }
              this.emit('chat.read', { jid: chatJid, lidJid, read: true });
            })();
          }
        }
        this.emit('stanza', node);
        break;
      }

      case 'notification': {
        void this.ackStanza(node);
        if (node.attrs.type === 'w:gp2' && node.attrs.from) {
          this.groupMetaCache.delete(node.attrs.from);
        }
        // A peer reporting media fetch/decrypt failure asks us to re-upload;
        // log it verbatim so the failure mode is visible instead of silent.
        if (
          node.attrs.type === 'mediaretry' ||
          node.attrs.type === 'server-error'
        ) {
          logger.warn(
            {
              from: node.attrs.from,
              type: node.attrs.type,
              id: node.attrs.id,
              participant: node.attrs.participant,
              children: getBinaryNodeChildren(node).map((c) => c.tag),
            },
            'peer reported media/message failure',
          );
        }
        // App-state notifications arrive either with inline <patch> blobs or as
        // a bare <collection name="regular_low" version="…"/> server_sync poke
        // asking us to pull delta patches from our stored version.
        const collNodes = getBinaryNodeChildren(node, 'collection');
        if (collNodes.length) {
          const hasInlinePatches = collNodes.some(
            (c) =>
              getBinaryNodeChild(c, 'patch') ||
              getBinaryNodeChild(c, 'patches') ||
              getBinaryNodeChild(c, 'snapshot'),
          );
          if (hasInlinePatches) {
            void this.processAppStateResult(node).catch(() => undefined);
          } else {
            const names = collNodes
              .map((c) => String(c.attrs?.name || ''))
              .filter(Boolean);
            if (names.length) {
              void this.syncAppStateCollections(names).catch(() => undefined);
            }
          }
        }
        this.emit('stanza', node);
        break;
      }
      case 'call':
      case 'ack': {
        // <call> stanzas (offer/accept/transport/terminate/…) and call-class
        // acks are the voip signaling channel — the adapter acks and routes
        // them internally. A stanza it declines falls through to upper layers.
        const callChild = Array.isArray(node.content)
          ? (node.content.find((c) => typeof c === 'object' && c !== null) as
              | { tag?: string }
              | undefined)
          : undefined;
        logger.debug(
          {
            tag: node.tag,
            inner: callChild?.tag,
            from: node.attrs.from,
            class: node.attrs.class,
            type: node.attrs.type,
            callId: (callChild as { attrs?: Record<string, unknown> } | undefined)?.attrs?.[
              'call-id'
            ],
            innerAttrs: (callChild as { attrs?: Record<string, unknown> } | undefined)?.attrs,
            sessionId: this.opts.sessionId,
          },
          'call-plane stanza received',
        );
        if (await this.voip.handleIncomingStanza(node)) {
          break;
        }
        this.emit('stanza', node);
        break;
      }
      case 'presence':
      case 'chatstate':
        // emit for upper layers
        this.emit('stanza', node);
        break;
    }
  }

  // ------------------------------------------------------------------
  // Decrypt-failure retries
  // ------------------------------------------------------------------

  /** Recently sent payloads, kept so a retry receipt can trigger a resend. */
  private readonly sentMessageCache = new Map<
    string,
    {
      destinationJid: string;
      message: Record<string, unknown>;
      stanzaType: string;
      ts: number;
      /** Peer/protocol traffic — resend keeps the bare-enc category='peer'
       *  shape and must NOT wrap the payload in deviceSentMessage. */
      peer?: boolean;
    }
  >();
  private readonly retryAttempts = new Map<string, number>();

  /**
   * Enc types that already decrypted successfully for an incoming message.
   * WhatsApp retry resends arrive in several transport copies; once one copy
   * consumed the Signal key, every duplicate necessarily fails with
   * "key already consumed". Treating that as a fresh decrypt failure starts
   * another retry round — the status@broadcast storm that starved live chats.
   */
  private readonly decryptedEncTypeCache = new Map<
    string,
    { types: Set<string>; at: number }
  >();
  private static readonly DECRYPTED_ENC_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  private static readonly MAX_DECRYPTED_ENC_CACHE_ENTRIES = 10000;
  private lastDecryptedEncCachePrune = 0;

  /** Prefer the phone-number identity so PN fanout and LID pairwise resends dedupe together. */
  private incomingDecryptCacheKeyForNode(node: BinaryNode): string | null {
    const pnAttr = node.attrs.sender_pn || node.attrs.participant_pn;
    const lidAttr = node.attrs.sender_lid || node.attrs.participant_lid;
    if (pnAttr && lidAttr) {
      this.seedLidMappings([
        {
          pn: `${String(pnAttr).split('@')[0]}@s.whatsapp.net`,
          lid: bareWireJid(lidAttr),
        },
      ]);
    }
    return incomingDecryptCacheKey(node.attrs, (author) => {
      if (!author.endsWith('@lid')) return author;
      const pn = this.lidToPnCache.get(author);
      return pn ? bareWireJid(pn) : author;
    });
  }

  private successfulEncTypes(key: string | null): Set<string> {
    if (!key) return new Set();
    const now = Date.now();
    if (now - this.lastDecryptedEncCachePrune > 60_000) {
      this.lastDecryptedEncCachePrune = now;
      const cutoff = now - WaClient.DECRYPTED_ENC_CACHE_TTL_MS;
      for (const [k, entry] of this.decryptedEncTypeCache) {
        if (entry.at < cutoff) this.decryptedEncTypeCache.delete(k);
      }
    }
    const entry = this.decryptedEncTypeCache.get(key);
    if (!entry) return new Set();
    entry.at = now;
    return entry.types;
  }

  private markSuccessfulEncType(key: string | null, type: string): void {
    if (!key || !type) return;
    const now = Date.now();
    let entry = this.decryptedEncTypeCache.get(key);
    if (!entry) {
      entry = { types: new Set(), at: now };
      this.decryptedEncTypeCache.set(key, entry);
    }
    entry.types.add(type);
    entry.at = now;
    while (this.decryptedEncTypeCache.size > WaClient.MAX_DECRYPTED_ENC_CACHE_ENTRIES) {
      const oldest = this.decryptedEncTypeCache.keys().next().value;
      if (!oldest) break;
      this.decryptedEncTypeCache.delete(oldest);
    }
  }

  private sentCacheDirty = false;
  private sentCacheTimer: NodeJS.Timeout | null = null;
  private static readonly SENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

  /** Retry receipts can arrive long after a restart — persist the resend payloads. */
  private sentCacheFile(): string | null {
    if (!this.opts.sessionId) return null;
    return path.join('data', 'sentcache', `${this.opts.sessionId}.json`);
  }

  private loadSentCache(): void {
    const file = this.sentCacheFile();
    if (!file || !fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(
        fs.readFileSync(file, 'utf8'),
        BufferJSON.reviver,
      ) as Record<string, { destinationJid: string; message: Record<string, unknown>; stanzaType: string; ts: number }>;
      const cutoff = Date.now() - WaClient.SENT_CACHE_TTL_MS;
      for (const [id, entry] of Object.entries(raw)) {
        if (entry?.ts && entry.ts > cutoff && entry.message) {
          this.sentMessageCache.set(id, entry);
        }
      }
    } catch {
      // corrupt cache is not fatal — retries for those ids just won't resolve
    }
  }

  private saveSentCache(): void {
    const file = this.sentCacheFile();
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const cutoff = Date.now() - WaClient.SENT_CACHE_TTL_MS;
      const out: Record<string, unknown> = {};
      for (const [id, entry] of this.sentMessageCache) {
        if (entry.ts > cutoff) out[id] = entry;
      }
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out, BufferJSON.replacer), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // best-effort persistence
    }
  }

  private scheduleSentCacheSave(): void {
    if (this.sentCacheTimer) return;
    this.sentCacheTimer = setTimeout(() => {
      this.sentCacheTimer = null;
      if (this.sentCacheDirty) {
        this.sentCacheDirty = false;
        this.saveSentCache();
      }
    }, 3000);
  }

  private cacheSentMessage(
    msgId: string,
    destinationJid: string,
    message: Record<string, unknown>,
    stanzaType: string,
    peer = false,
  ): void {
    this.sentMessageCache.set(msgId, {
      destinationJid,
      message,
      stanzaType,
      ts: Date.now(),
      ...(peer ? { peer: true } : {}),
    });
    // Keep the cache bounded — entries are only useful while WhatsApp may
    // still issue retry receipts for them.
    if (this.sentMessageCache.size > 500) {
      for (const k of this.sentMessageCache.keys()) {
        if (this.sentMessageCache.size <= 400) break;
        this.sentMessageCache.delete(k);
      }
    }
    this.sentCacheDirty = true;
    this.scheduleSentCacheSave();
  }

  /**
   * A recipient (often one of our own devices) failed to decrypt a message we
   * sent. Its retry receipt carries the device's current key bundle — rebuild
   * the signal session from it and re-encrypt the cached payload.
   */
  private async handleRetryReceipt(node: BinaryNode): Promise<void> {
    const msgId = node.attrs.id;
    if (!msgId) return;

    // Requester resolution:
    //  - `participant` names the requesting member device on group retries.
    //  - Our own phone's retry for a deviceSentMessage copy arrives with
    //    `from` = OUR account (bare @lid = primary :0) and `recipient` =
    //    the ORIGINAL destination (the customer) — NOT the requester.
    //    Taking `recipient` there resends the message to the customer
    //    instead of healing the phone's copy, and — worse — would store
    //    the phone's <keys> bundle under the customer's session address.
    //    When `from` is our own account the requester is `from` (:0).
    //  - Otherwise `recipient` (own-device legacy shape) then `from`.
    const fromDecodedSelf = jidDecode((node.attrs.from || '') as string);
    const meUserSelf = jidDecode(this.creds.me?.id || '')?.user;
    const meLidUserSelf = jidDecode(this.creds.me?.lid || '')?.user;
    const fromIsSelf =
      !!fromDecodedSelf &&
      (fromDecodedSelf.user === meUserSelf || fromDecodedSelf.user === meLidUserSelf);
    const rawRequester = (node.attrs.participant ||
      (fromIsSelf ? node.attrs.from : node.attrs.recipient || node.attrs.from) ||
      '') as string;
    const decoded = jidDecode(rawRequester);
    if (!decoded) return;
    const requesterJid = jidEncode(decoded.user, decoded.server, decoded.device ?? 0);

    const attemptKey = `${msgId}|${requesterJid}`;
    const attempts = (this.retryAttempts.get(attemptKey) || 0) + 1;
    this.retryAttempts.set(attemptKey, attempts);
    if (attempts > 5) {
      logger.warn({ msgId, requesterJid }, 'retry receipt ignored — too many attempts');
      return;
    }

    const cached = this.sentMessageCache.get(msgId);
    if (!cached) {
      // Cached payload was evicted or lost to a restart — the recipient will
      // keep showing "Waiting for this message" until the message is resent.
      logger.warn({ msgId, requesterJid }, 'retry receipt for unknown/expired message');
      return;
    }
    logger.info(
      {
        msgId,
        requesterJid,
        attempts,
        group: cached.destinationJid.endsWith('@g.us'),
        keysAttached: !!getBinaryNodeChild(node, 'keys'),
      },
      'retry receipt: processing',
    );

    // The <keys> node carries the requester's fresh bundle in the same shape
    // as an encrypt-IQ <user> entry. <registration> may sit on the receipt.
    const keysNode = getBinaryNodeChild(node, 'keys') || node;
    const extractKey = (n: BinaryNode | undefined) => {
      if (!n) return undefined;
      const idNode = getBinaryNodeChild(n, 'id');
      const valueNode = getBinaryNodeChild(n, 'value');
      if (!idNode?.content || !valueNode?.content) return undefined;
      return {
        keyId: (idNode.content as Buffer).readUIntBE(0, 3),
        publicKey: prefixKeyInPublicKey(valueNode.content as Buffer),
        signature: getBinaryNodeChild(n, 'signature')?.content as Buffer | undefined,
      };
    };

    const registration =
      (getBinaryNodeChild(node, 'registration')?.content as Buffer | undefined) ||
      (getBinaryNodeChild(keysNode, 'registration')?.content as Buffer | undefined);
    const identityContent = getBinaryNodeChild(keysNode, 'identity')?.content as
      | Buffer
      | undefined;
    const skeyParsed = extractKey(getBinaryNodeChild(keysNode, 'skey'));
    const keyParsed =
      extractKey(getBinaryNodeChild(keysNode, 'key')) ||
      extractKey(getBinaryNodeChild(keysNode, 'prekey'));

    if (registration && identityContent && skeyParsed?.signature) {
      const bundle: DeviceBundle = {
        registrationId: registration.readUInt32BE(0),
        identityKey: prefixKeyInPublicKey(identityContent),
        signedPreKey: {
          keyId: skeyParsed.keyId,
          publicKey: skeyParsed.publicKey,
          signature: skeyParsed.signature,
        },
        preKey: keyParsed ? { keyId: keyParsed.keyId, publicKey: keyParsed.publicKey } : undefined,
      };
      // Replace whatever stale session we had — that staleness is why the
      // device could not decrypt in the first place.
      await new SessionBuilder(this.signalStore, requesterJid).initOutgoing(bundle);
    } else {
      // No key material attached — for 1:1 retries or repeated group retries
      // (attempts >= 2), pull a fresh bundle and replace the stored session.
      // For a FIRST group retry without keys, the member usually just lacked
      // our group SenderKey — force-replacing their healthy 1:1 session would
      // break concurrent 1:1 DMs, so only initialize when missing.
      const isGroupRetry =
        cached.destinationJid.endsWith('@g.us') ||
        cached.destinationJid === 'status@broadcast';
      const forceReplace = shouldForceRetrySessionReplace(isGroupRetry, attempts);
      const result = await this.query({
        tag: 'iq',
        attrs: { xmlns: 'encrypt', type: 'get', to: S_WHATSAPP_NET },
        content: [
          {
            tag: 'key',
            attrs: {},
            content: [{ tag: 'user', attrs: { jid: requesterJid } }],
          },
        ],
      });
      await this.injectE2ESessions(result, forceReplace);
      if (!this.signalStore.hasSession(requesterJid)) {
        logger.warn({ msgId, requesterJid }, 'retry receipt: session fetch yielded no usable bundle');
        return;
      }
    }

    // Group retries: the requester lacks our SENDER KEY. Real WhatsApp Web
    // answers with ONE pairwise message that embeds the SKDM inside the
    // original payload — { ...message, senderKeyDistributionMessage } —
    // encrypted pairwise straight onto the stanza (no <participants>
    // wrapper), with `participant` naming the requesting device. The
    // recipient stores our sender key from the embedded SKDM, then
    // decrypts the buffered skmsg and the "Waiting" bubble fills.
    // status@broadcast retries are the SAME shape — statuses are broadcast
    // skmsg too, and without the embedded SKDM the resend is unreadable
    // noise: the device retries five times, gives up, and the story never
    // renders for them (owner-reported 2026-12-25).
    if (
      cached.destinationJid.endsWith('@g.us') ||
      cached.destinationJid === 'status@broadcast'
    ) {
      const gid = cached.destinationJid;
      const meIdStr = this.creds.me?.id || '';
      const meDevice = jidDecode(meIdStr)?.device ?? 0;
      const meLid = jidDecode(this.creds.me?.lid || '')?.user;
      const wantLid = decoded.server === 'lid' || decoded.server === 'hosted.lid';
      const senderIdentity =
        wantLid && meLid ? jidEncode(meLid, 'lid', meDevice) : meIdStr;
      const state = this.senderKeyStore.load(SenderKeyStore.name(gid, senderIdentity));

      const messageToSend: Record<string, unknown> = { ...cached.message };
      if (state?.skdm) {
        messageToSend.senderKeyDistributionMessage = {
          groupId: gid,
          axolotlSenderKeyDistributionMessage: Buffer.from(state.skdm, 'base64'),
        };
      } else {
        logger.warn({ msgId, requesterJid, senderIdentity }, 'group retry: no sender-key state to embed');
      }

      const isOwnDevice =
        decoded.user === jidDecode(meIdStr)?.user || decoded.user === meLid;
      const payload = isOwnDevice
        ? { deviceSentMessage: { destinationJid: gid, message: messageToSend } }
        : messageToSend;

      const bytes = await this.encodeWAMessage(payload);
      const cipher = new SessionCipher(this.signalStore, requesterJid);
      const { type, body } = await cipher.encrypt(bytes);

      const retryCount = getBinaryNodeChild(node, 'retry')?.attrs.count;
      const stanza: BinaryNode = {
        tag: 'message',
        attrs: {
          id: msgId,
          to: gid,
          type: cached.stanzaType,
          participant: requesterJid,
          addressing_mode: wantLid ? 'lid' : 'pn',
        },
        content: [
          {
            tag: 'enc',
            attrs: {
              v: '2',
              type,
              ...(retryCount ? { count: String(retryCount) } : {}),
            },
            content: body,
          },
        ],
      };
      if (type === 'pkmsg' && this.creds.account) {
        const account = { ...(this.creds.account as Record<string, unknown>) };
        if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
          account.accountSignatureKey = null;
        }
        (stanza.content as BinaryNode[]).push({
          tag: 'device-identity',
          attrs: {},
          content: await WaProto.encodeADVSignedDeviceIdentity(account),
        });
      }
      logger.info({ msgId, requesterJid, encType: type }, 'retry receipt: sending group resend');
      await this.sendNode(stanza);
      logger.info({ msgId, requesterJid, attempts }, 're-sent group message with embedded SKDM');
      return;
    }

    // Peer/protocol resends keep their original shape — a bare <enc> on a
    // category='peer' stanza, never wrapped in <participants> or
    // deviceSentMessage. Wrapping would deliver an undisplayable protocol
    // blob to the requesting own-device.
    if (cached.peer) {
      const bytes = await this.encodeWAMessage(cached.message);
      const cipher = new SessionCipher(this.signalStore, requesterJid);
      const { type, body } = await cipher.encrypt(bytes);
      await this.sendNode({
        tag: 'message',
        attrs: {
          id: msgId,
          to: jidEncode(decoded.user, decoded.server),
          type: 'text',
          category: 'peer',
          push_priority: 'high_force',
        },
        content: [
          { tag: 'enc', attrs: { v: '2', type }, content: body },
          { tag: 'meta', attrs: { appdata: 'default' } },
        ],
      });
      logger.info({ msgId, requesterJid, encType: type, attempts }, 're-sent peer message after retry receipt');
      return;
    }

    const meUser = jidDecode(this.creds.me?.id || '')?.user;
    const meLidUser = jidDecode(this.creds.me?.lid || '')?.user;
    const isOwnDevice = decoded.user === meUser || decoded.user === meLidUser;
    const payload = isOwnDevice
      ? { deviceSentMessage: { destinationJid: cached.destinationJid, message: cached.message } }
      : cached.message;

    const bytes = await this.encodeWAMessage(payload);
    const cipher = new SessionCipher(this.signalStore, requesterJid);
    const { type, body } = await cipher.encrypt(bytes);

    const stanza: BinaryNode = {
      tag: 'message',
      attrs: {
        id: msgId,
        to: cached.destinationJid,
        type: cached.stanzaType,
        // Re-sent revokes need the same `edit=7` marker as the original.
        ...(
          (cached.message as { protocolMessage?: { type?: unknown } })
            ?.protocolMessage?.type === 'REVOKE'
            ? { edit: '7' }
            : {}
        ),
      },
      content: [
        {
          tag: 'participants',
          attrs: {},
          content: [
            {
              tag: 'to',
              attrs: { jid: requesterJid },
              content: [{ tag: 'enc', attrs: { v: '2', type }, content: body }],
            },
          ],
        },
      ],
    };

    if (type === 'pkmsg' && this.creds.account) {
      const account = { ...(this.creds.account as Record<string, unknown>) };
      if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
        account.accountSignatureKey = null;
      }
      (stanza.content as BinaryNode[]).push({
        tag: 'device-identity',
        attrs: {},
        content: await WaProto.encodeADVSignedDeviceIdentity(account),
      });
    }

    logger.info({ msgId, requesterJid, encType: type }, 'retry receipt: sending pairwise resend');
    await this.sendNode(stanza);
    logger.info({ msgId, requesterJid, attempts }, 're-encrypted message after retry receipt');
  }

  /**
   * How many retry requests we sent per message+device (loop guard). This is
   * deliberately durable: a reconnect/process restart must not reset the
   * budget, or an undecryptable stanza and its peer resend feedback-loop
   * forever. The value also continues from the `<enc count>` carried by the
   * peer's resend, matching WhatsApp Web/Baileys behavior.
   */
  private readonly retryRequestsSent = new Map<string, { count: number; at: number }>();
  private retryCountersDirty = false;
  private retryCountersTimer: NodeJS.Timeout | null = null;
  private static readonly MAX_INCOMING_RETRY_REQUESTS = 5;
  private static readonly RETRY_COUNTER_TTL_MS = 2 * 60 * 60 * 1000;
  private static readonly MAX_RETRY_COUNTER_ENTRIES = 5000;
  private static readonly RETRY_COUNTER_SAVE_INTERVAL_MS = 2000;

  /** Stanzas whose retry request failed to send (socket flap) — kept until
   *  the next reconnect drains them. The backlog flush right after a
   *  reconnect is exactly when undecryptable stanzas pile up AND when the
   *  socket is least reliable; without this queue those messages are lost
   *  permanently — the stanza was already acked, the server won't resend
   *  it, and the peer never knows we couldn't read it. */
  private readonly pendingRetryNodes = new Map<string, { node: BinaryNode; at: number }>();
  private static readonly MAX_PENDING_RETRIES = 200;
  private static readonly PENDING_RETRY_TTL_MS = 30 * 60 * 1000;

  /**
   * We failed to decrypt an incoming message — ask the sender's device to
   * re-encrypt. The receipt carries our registration id and (periodically)
   * our current key bundle so the peer can rebuild a session from scratch.
   */
  /**
   * Store sender keys that arrive piggybacked on pairwise messages. A contact
   * who posts to a group or their status first sends each of our devices a
   * SenderKeyDistributionMessage inside a msg/pkmsg payload; every subsequent
   * group/status message then arrives as a single `skmsg` ciphertext. The
   * distribution message may sit on the top-level Message or inside a
   * deviceSentMessage wrapper.
   */
  private async processSenderKeyDistribution(decoded: any, authorJid: string): Promise<void> {
    const candidates = [
      decoded,
      decoded?.deviceSentMessage?.message,
      decoded?.protocolMessage?.editedMessage,
    ];
    for (const m of candidates) {
      for (const field of ['senderKeyDistributionMessage', 'fastRatchetKeySenderKeyDistributionMessage']) {
        const skdm = m?.[field];
        const groupJid = skdm?.groupId;
        const axolotl = skdm?.axolotlSenderKeyDistributionMessage;
        if (!groupJid || !axolotl) continue;
        const buf = Buffer.isBuffer(axolotl) ? axolotl : Buffer.from(axolotl);
        try {
          await this.senderKeyCipher.processDistribution(String(groupJid), authorJid, buf);
          logger.info({ groupJid, authorJid, field }, 'stored sender key distribution');
          // The missing key just landed — any group stanzas that failed
          // "No sender key" decrypt moments ago can now be recovered.
          this.flushUndecryptable(String(groupJid), authorJid);
        } catch (e) {
          logger.warn(
            {
              err: e, groupJid, authorJid, len: buf.length,
              b64: buf.toString('base64'),
              field, keys: Object.keys(m || {}),
            },
            'sender-key distribution decode failed',
          );
        }
      }
    }
  }

  /** Stanzas that failed decrypt on "No sender key", parked until the
   * author's sender-key distribution arrives. WhatsApp clients recover
   * "Waiting for this message" bubbles the same way — re-decrypt the raw
   * stanza once the key material lands instead of losing the row. */
  private readonly undecryptableStanzas = new Map<string, { node: BinaryNode; at: number }[]>();
  private static readonly MAX_UNDECRYPTABLE_KEYS = 150;
  private static readonly MAX_UNDECRYPTABLE_PER_KEY = 8;
  private static readonly UNDECRYPTABLE_TTL_MS = 20 * 60 * 1000;

  private bufferUndecryptable(node: BinaryNode): void {
    const groupJid = String(node.attrs.from ?? '');
    const author = String(
      node.attrs.participant ||
        node.attrs.participant_pn ||
        node.attrs.participant_lid ||
        '',
    );
    if (!groupJid || !author) return;
    const key = `${groupJid}|${author}`;
    const now = Date.now();
    let list = this.undecryptableStanzas.get(key);
    if (!list) {
      list = [];
      if (this.undecryptableStanzas.size >= WaClient.MAX_UNDECRYPTABLE_KEYS) {
        let oldestKey: string | null = null;
        let oldestAt = Infinity;
        for (const [k, entries] of this.undecryptableStanzas) {
          const at = entries[0]?.at ?? 0;
          if (at < oldestAt) {
            oldestAt = at;
            oldestKey = k;
          }
        }
        if (oldestKey) this.undecryptableStanzas.delete(oldestKey);
      }
      this.undecryptableStanzas.set(key, list);
    }
    // Dedupe on stanza id — ack loss makes the server redeliver the same
    // stanza, and a buffered copy must not pile up next to it.
    const id = String(node.attrs.id ?? '');
    if (id && list.some((e) => String(e.node.attrs.id) === id)) return;
    list.push({ node, at: now });
    while (list.length > WaClient.MAX_UNDECRYPTABLE_PER_KEY) list.shift();
  }

  private flushUndecryptable(groupJid: string, authorJid: string): void {
    const now = Date.now();
    // Device-suffixed participant forms (…:39@lid) and bare jids both resolve
    // to the same author identity — match on user+server only.
    const norm = (j: string) => {
      const d = jidDecode(j);
      return d ? jidEncode(d.user, d.server) : j;
    };
    const wanted = norm(authorJid);
    for (const [k, entries] of this.undecryptableStanzas) {
      if (!k.startsWith(`${groupJid}|`)) continue;
      const author = k.slice(groupJid.length + 1);
      if (norm(author) !== wanted) continue;
      this.undecryptableStanzas.delete(k);
      for (const e of entries) {
        if (now - e.at > WaClient.UNDECRYPTABLE_TTL_MS) continue;
        void this.dispatchStanza(e.node).catch((err) =>
          logger.debug({ err, id: e.node.attrs.id }, 'buffered stanza re-dispatch failed'),
        );
      }
    }
  }

  private retryCountersFile(): string | null {
    if (!this.opts.sessionId) return null;
    const safe = this.opts.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join('data', 'retry-counters', `${safe}.json`);
  }

  private loadRetryRequestCounters(): void {
    const file = this.retryCountersFile();
    if (!file || !fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
        string,
        { count?: unknown; at?: unknown }
      >;
      const now = Date.now();
      for (const [key, entry] of Object.entries(raw || {})) {
        const count = Number(entry?.count);
        const at = Number(entry?.at);
        if (!Number.isFinite(count) || count <= 0) continue;
        if (!Number.isFinite(at) || now - at > WaClient.RETRY_COUNTER_TTL_MS) continue;
        this.retryRequestsSent.set(key, { count, at });
      }
      this.pruneRetryRequestCounters(now);
    } catch {
      // A corrupt budget file is non-fatal — the wire retry count still caps loops.
    }
  }

  private pruneRetryRequestCounters(now = Date.now()): void {
    let changed = false;
    for (const [key, entry] of this.retryRequestsSent) {
      if (now - entry.at > WaClient.RETRY_COUNTER_TTL_MS) {
        this.retryRequestsSent.delete(key);
        changed = true;
      }
    }
    if (this.retryRequestsSent.size > WaClient.MAX_RETRY_COUNTER_ENTRIES) {
      const oldest = [...this.retryRequestsSent.entries()].sort((a, b) => a[1].at - b[1].at);
      const excess = this.retryRequestsSent.size - WaClient.MAX_RETRY_COUNTER_ENTRIES;
      for (const [key] of oldest.slice(0, excess)) {
        this.retryRequestsSent.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this.retryCountersDirty = true;
      this.scheduleRetryCountersSave();
    }
  }

  private scheduleRetryCountersSave(): void {
    if (this.retryCountersTimer || !this.retryCountersFile()) return;
    this.retryCountersTimer = setTimeout(() => {
      this.retryCountersTimer = null;
      if (this.retryCountersDirty) this.saveRetryRequestCounters();
    }, WaClient.RETRY_COUNTER_SAVE_INTERVAL_MS);
  }

  private saveRetryRequestCounters(): void {
    const file = this.retryCountersFile();
    if (!file) return;
    try {
      this.pruneRetryRequestCounters();
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const out: Record<string, { count: number; at: number }> = {};
      for (const [key, entry] of this.retryRequestsSent) out[key] = entry;
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
      fs.renameSync(tmp, file);
      this.retryCountersDirty = false;
    } catch {
      // Best-effort durability — memory + the peer's wire count still bound the loop.
    }
  }

  private flushRetryRequestCounters(): void {
    if (this.retryCountersTimer) {
      clearTimeout(this.retryCountersTimer);
      this.retryCountersTimer = null;
    }
    if (this.retryCountersDirty) this.saveRetryRequestCounters();
  }

  /** Highest positive integer `count` on incoming `<enc>` children, or 0. */
  private incomingEncRetryCount(node: BinaryNode): number {
    let maxCount = 0;
    for (const enc of getBinaryNodeChildren(node, 'enc')) {
      const parsed = Number(enc.attrs.count);
      if (Number.isInteger(parsed) && parsed > maxCount) maxCount = parsed;
    }
    return maxCount;
  }

  /**
   * Atomically continue the per-message retry budget. The peer's own wire
   * count is a lower bound, so restarting the process (or losing the tail of
   * the tiny durable cache) can never start a fresh five-request round for a
   * message WhatsApp already re-encrypted at the limit.
   */
  private nextRetryRequestCount(key: string, wireCount = 0): number | null {
    const now = Date.now();
    this.pruneRetryRequestCounters(now);
    const stored = this.retryRequestsSent.get(key)?.count || 0;
    const base = Math.max(stored, wireCount);
    if (base >= WaClient.MAX_INCOMING_RETRY_REQUESTS) return null;
    const next = base + 1;
    this.retryRequestsSent.set(key, { count: next, at: now });
    this.retryCountersDirty = true;
    this.scheduleRetryCountersSave();
    return next;
  }

  private async sendRetryRequest(node: BinaryNode, forceIncludeKeys = false): Promise<void> {
    const msgId = node.attrs.id;
    const from = node.attrs.from;
    if (!msgId || !from || !this.creds.me) return;

    const rawSender = (node.attrs.participant as string) || from;
    const sender = jidDecode(rawSender);
    if (!sender) return;

    const pnAttr = node.attrs.sender_pn || node.attrs.participant_pn;
    const lidAttr = node.attrs.sender_lid || node.attrs.participant_lid;
    if (pnAttr && lidAttr) {
      this.seedLidMappings([
        {
          pn: `${String(pnAttr).split('@')[0]}@s.whatsapp.net`,
          lid: bareWireJid(lidAttr),
        },
      ]);
    }
    // The same message arrives first as group/status fanout (author in
    // participant) and then as a pairwise resend (author in from). Canonical
    // PN-preferred identity keeps one retry budget across both shapes.
    const bareSender = bareWireJid(rawSender);
    const canonicalSender = bareSender.endsWith('@lid')
      ? bareWireJid(this.lidToPnCache.get(bareSender) || bareSender)
      : bareSender;
    const key = `${msgId}|${canonicalSender}`;
    const count = this.nextRetryRequestCount(key, this.incomingEncRetryCount(node));
    if (count === null) {
      logger.debug(
        { msgId, from, wireCount: this.incomingEncRetryCount(node) },
        'decryption retry suppressed — budget exhausted',
      );
      return;
    }

    // WhatsApp Web's staged recovery: the first retry asks the peer to reuse
    // the current session; later retries carry a fresh key bundle so it can
    // recreate a broken session. Never clear/restart the counter — that was
    // the infinite status retry storm.
    const includeKeys = forceIncludeKeys || count > 1;

    const content: BinaryNode[] = [
      {
        tag: 'retry',
        attrs: {
          count: String(count),
          id: msgId,
          t: node.attrs.t || String(Math.floor(Date.now() / 1000)),
          v: '1',
        },
      },
      {
        tag: 'registration',
        attrs: {},
        content: encodeBigEndian(this.creds.registrationId),
      },
    ];

    if (includeKeys) {
      // Upload fresh one-time prekey so the peer's new pkmsg session resolves —
      // store it locally as well or we still won't be able to decrypt the resend.
      const preKeyId = this.creds.nextPreKeyId++;
      const preKey = generateWaKeyPair();
      // Retry-issued keys go in their own bounded map: they are only valid
      // for the peer's immediate resend, so pruning old ones is safe. The
      // server-published bulk keys in creds.preKeys must NEVER be evicted —
      // a peer can hold a fetched bundle for weeks, and deleting the key it
      // references makes every message from it permanently undecryptable
      // (the previous single-map eviction did exactly that).
      this.creds.retryPreKeys = this.creds.retryPreKeys || {};
      this.creds.retryPreKeys[preKeyId.toString()] = preKey;
      const retryIds = Object.keys(this.creds.retryPreKeys);
      if (retryIds.length > WaClient.MAX_STORED_RETRY_PREKEYS) {
        retryIds.sort((a, b) => Number(a) - Number(b));
        for (const id of retryIds.slice(0, retryIds.length - WaClient.MAX_STORED_RETRY_PREKEYS)) {
          delete this.creds.retryPreKeys[id];
        }
      }
      this.saveCreds();

      const keysChildren: BinaryNode[] = [
        { tag: 'type', attrs: {}, content: Buffer.from([5]) },
        { tag: 'identity', attrs: {}, content: this.creds.signedIdentityKey.public },
        xmppPreKey(preKey, preKeyId),
        xmppSignedPreKey(this.creds.signedPreKey),
      ];
      if (this.creds.account) {
        const account = { ...(this.creds.account as Record<string, unknown>) };
        if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
          account.accountSignatureKey = null;
        }
        keysChildren.push({
          tag: 'device-identity',
          attrs: {},
          content: await WaProto.encodeADVSignedDeviceIdentity(account),
        });
      }
      content.push({ tag: 'keys', attrs: {}, content: keysChildren });
    }

    const receipt: BinaryNode = {
      tag: 'receipt',
      attrs: { to: from, id: msgId, type: 'retry' },
      content,
    };
    if (node.attrs.participant) receipt.attrs.participant = node.attrs.participant;
    if (node.attrs.recipient) receipt.attrs.recipient = node.attrs.recipient;

    await this.sendNode(receipt);
    logger.info({ msgId, from, count }, 'sent decryption retry request');
  }

  /** Park a stanza whose retry request failed (socket down) — flushed by
   *  flushRetryRequests() on the next successful login. */
  private queueRetryRequest(node: BinaryNode): void {
    const id = String(node.attrs.id ?? '');
    const from = String(node.attrs.from ?? '');
    if (!id || !from) return;
    const key = `${from}|${id}`;
    if (this.pendingRetryNodes.has(key)) return;
    if (this.pendingRetryNodes.size >= WaClient.MAX_PENDING_RETRIES) {
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [k, e] of this.pendingRetryNodes) {
        if (e.at < oldestAt) { oldestAt = e.at; oldestKey = k; }
      }
      if (oldestKey) this.pendingRetryNodes.delete(oldestKey);
    }
    this.pendingRetryNodes.set(key, { node, at: Date.now() });
    logger.info({ id, from }, 'queued retry request for reconnect flush');
  }

  /** Drain parked retry requests once the socket is live again. Entries
   *  older than the TTL are dropped — peers stop honoring ancient retry
   *  receipts and the message is gone either way. */
  private async flushRetryRequests(): Promise<void> {
    if (!this.pendingRetryNodes.size) return;
    const now = Date.now();
    let sent = 0;
    for (const [key, e] of [...this.pendingRetryNodes.entries()]) {
      if (now - e.at > WaClient.PENDING_RETRY_TTL_MS) {
        this.pendingRetryNodes.delete(key);
        continue;
      }
      try {
        // forceIncludeKeys — the backlog flush needs fresh key material or
        // the peer's resend lands on the same broken session.
        await this.sendRetryRequest(e.node, true);
        this.pendingRetryNodes.delete(key);
        sent++;
      } catch {
        // Still flapping — leave it queued for the next reconnect.
      }
    }
    if (sent) logger.info({ sent }, 'flushed queued decryption retry requests');
  }

  /** Dedupes history-sync notifications so repeated deliveries skip the download. */
  private readonly handledHistorySync = new Set<string>();

  private async handleHistorySyncNotification(notif: any): Promise<void> {
    const dedupeKey = `${notif?.syncType}:${notif?.chunkOrder}:${notif?.originalMessageId || notif?.directPath || 'inline'}`;
    if (this.handledHistorySync.has(dedupeKey)) return;
    if (this.handledHistorySync.size > 200) this.handledHistorySync.clear();
    this.handledHistorySync.add(dedupeKey);

    try {
      logger.info(
        {
          syncType: notif.syncType,
          chunkOrder: notif.chunkOrder,
          progress: notif.progress,
          hasInlinePayload: !!notif.initialHistBootstrapInlinePayload,
          directPath: notif.directPath,
          fileLength: notif.fileLength != null ? Number(notif.fileLength) : undefined,
        },
        'History sync notification received',
      );
      const parsed = await processHistorySyncNotification(notif);
      if (!parsed) return;
      logger.info(
        {
          syncType: parsed.syncType,
          chunkOrder: parsed.chunkOrder,
          progress: parsed.progress,
          conversations: parsed.conversations.length,
          pushnames: parsed.pushnames.length,
        },
        'History sync chunk processed',
      );
      this.emit('history.sync', parsed);
    } catch (err) {
      logger.warn({ err }, 'History sync notification processing failed');
    }
  }

  private async ackMessageNode(node: BinaryNode): Promise<void> {
    const msgId = node.attrs.id;
    if (!msgId || !node.attrs.from) return;
    const ack: BinaryNode = {
      tag: 'ack',
      attrs: { id: msgId, to: node.attrs.from, class: 'message' },
    };
    if (node.attrs.participant) ack.attrs.participant = node.attrs.participant;
    if (node.attrs.recipient) ack.attrs.recipient = node.attrs.recipient;
    await this.sendNode(ack).catch(() => undefined);
  }

  private async ackStanza(node: BinaryNode): Promise<void> {
    const id = node.attrs.id;
    const to = node.attrs.from;
    if (!id || !to) return;
    const ack: BinaryNode = {
      tag: 'ack',
      attrs: { id, to, class: node.tag },
    };
    if (node.attrs.type) ack.attrs.type = node.attrs.type;
    if (node.attrs.participant) ack.attrs.participant = node.attrs.participant;
    if (node.attrs.recipient) ack.attrs.recipient = node.attrs.recipient;
    await this.sendNode(ack).catch(() => undefined);
  }

  private async onPairDeviceIq(stanza: BinaryNode): Promise<void> {
    // acknowledge the iq
    await this.sendNode({
      tag: 'iq',
      attrs: { to: S_WHATSAPP_NET, type: 'result', id: stanza.attrs.id! },
    });

    const pairDeviceNode = getBinaryNodeChild(stanza, 'pair-device');
    const refNodes = getBinaryNodeChildren(pairDeviceNode, 'ref');

    const noiseKeyB64 = Buffer.from(this.creds.noiseKey.public).toString('base64');
    const identityKeyB64 = Buffer.from(this.creds.signedIdentityKey.public).toString('base64');
    const advB64 = this.creds.advSecretKey;

    let qrMs = QR_TTL_MS;
    const genPairQR = () => {
      if (!this.isOpen) return;
      const refNode = refNodes.shift();
      if (!refNode) {
        void this.end(new Error('QR refs attempts ended'));
        return;
      }
      const ref = (refNode.content as Buffer).toString('utf-8');
      const qr = buildPairingQRData(ref, noiseKeyB64, identityKeyB64, advB64);
      this.state = 'qr';
      this.emit('qr', qr);
      this.qrTimer = setTimeout(genPairQR, qrMs);
      qrMs = QR_TTL_SUBSEQUENT_MS;
    };

    genPairQR();
  }

  private async onPairSuccess(stanza: BinaryNode): Promise<void> {
    try {
      const { reply, credsUpdate } = await configureSuccessfulPairing(stanza, this.creds);
      Object.assign(this.creds, credsUpdate);
      this.creds.registered = true;
      this.saveCreds();

      this.state = 'paired';
      await this.sendNode(reply);

      // The server now restarts the connection; on reconnect we log in
      // with the registered identity.
      this.expectsRestartAfterPairing = true;
    } catch (error) {
      await this.end(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private async onLoginSuccess(node: BinaryNode): Promise<void> {
    if (this.qrTimer) {
      clearTimeout(this.qrTimer);
      this.qrTimer = null;
    }

    if (node.attrs.lid && this.creds.me) {
      this.creds.me.lid = node.attrs.lid;
      this.saveCreds();
    }

    this.state = 'open';
    // A fresh socket deserves a fresh device-query state: jids that timed out
    // while the old socket was dying are perfectly reachable again.
    this.deadDeviceJids.clear();
    this.emit('open', { id: this.creds.me!.id, lid: this.creds.me?.lid });

    // Post-login housekeeping (best-effort; must not block the open event)
    void (async () => {
      try {
        await this.uploadPreKeysToServerIfRequired();
        await this.sendPassiveIq('active');
        // Mark the device online — without this the server treats us as
        // offline and queues incoming messages as reconnect backlog
        // instead of pushing them live.
        await this.sendPresenceUpdate('available');
        // Retry requests that died on the last flap go out now — this is
        // the moment the peer's resend can actually heal the lost message.
        await this.flushRetryRequests().catch(() => undefined);
        await this.digestKeyBundle().catch(() => undefined);
        await this.sendUnifiedSession().catch(() => undefined);
        await this.resyncAppState().catch(() => undefined);
        await this.reconcileReadStates().catch(() => undefined);
      } catch {
        // non-fatal
      }
    })();
  }

  // ------------------------------------------------------------------
  // I/O primitives
  // ------------------------------------------------------------------

  private async sendRawMessage(data: Uint8Array | Buffer): Promise<void> {
    if (!this.transport?.isConnected) {
      throw new Error('Connection Closed');
    }
    await this.transport.send(this.noise!.encodeFrame(Buffer.from(data)));
  }

  public async sendNode(node: BinaryNode): Promise<void> {
    if (DEBUG_STANZAS) {
      logger.info({ me: this.creds.me?.id, out: stanzaSummary(node) }, 'stanza >>');
    }
    const buff = this.encoder.encode(node);
    await this.sendRawMessage(buff);
  }

  public async query(node: BinaryNode, timeoutMs = 60_000): Promise<BinaryNode> {
    if (!node.attrs.id) {
      node.attrs.id = this.generateMessageTag();
    }
    const msgId = node.attrs.id;

    return new Promise<BinaryNode>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingQueries.delete(msgId);
        reject(new Error(`Query ${msgId} timed out`));
      }, timeoutMs);

      this.pendingQueries.set(msgId, {
        resolve: (n) => {
          // surface stream errors inside iq results and message acks
          const errAttr = n.attrs.error || n.attrs.code;
          const errChild = Array.isArray(n.content)
            ? n.content.find((c) => c.tag === 'error')
            : undefined;
          if (n.attrs.type === 'error' || errChild || (errAttr && n.tag === 'ack')) {
            reject(
              Object.assign(
                new Error(`Stanza error (${errAttr || errChild?.attrs.code || 'unknown'})`),
                { statusCode: +(errAttr || errChild?.attrs.code || 500), node: n },
              ),
            );
            return;
          }
          resolve(n);
        },
        reject,
        timer,
      });

      this.sendNode(node).catch((err) => {
        this.pendingQueries.delete(msgId);
        clearTimeout(timer);
        // The write itself failed — the node never reached the server. The
        // send route uses this to tell a safe pre-send retry apart from a
        // connection loss while awaiting the ack (fate unknown).
        if (err && typeof err === 'object') (err as { preSend?: boolean }).preSend = true;
        reject(err);
      });
    });
  }

  // ------------------------------------------------------------------
  // Pairing code (phone-number linking)
  // ------------------------------------------------------------------

  public async requestPairingCode(phoneNumber: string, customPairingCode?: string): Promise<string> {
    const pairingCode = customPairingCode ?? bytesToCrockford(crypto.randomBytes(5));
    if (customPairingCode && customPairingCode.length !== 8) {
      throw new Error('Custom pairing code must be exactly 8 chars');
    }

    this.creds.pairingCode = pairingCode;
    this.creds.me = {
      id: jidEncode(phoneNumber, 's.whatsapp.net'),
      name: '~',
    };
    this.saveCreds();

    const generatePairingKey = async () => {
      const salt = crypto.randomBytes(32);
      const randomIv = crypto.randomBytes(16);
      const key = await derivePairingCodeKey(pairingCode, salt);
      const ciphered = aesEncryptCTR(this.creds.pairingEphemeralKeyPair.public, key, randomIv);
      return Buffer.concat([salt, randomIv, ciphered]);
    };

    try {
      // MUST await the iq result — a fire-and-forget send shows the user a
      // code WhatsApp never registered (guaranteed "Couldn't link device").
      await this.query({
      tag: 'iq',
      attrs: {
        to: S_WHATSAPP_NET,
        type: 'set',
        id: this.generateMessageTag(),
        xmlns: 'md',
      },
      content: [
        {
          tag: 'link_code_companion_reg',
          attrs: {
            jid: this.creds.me!.id,
            stage: 'companion_hello',
            should_show_push_notification: 'true',
          },
          content: [
            {
              tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
              attrs: {},
              content: await generatePairingKey(),
            },
            {
              tag: 'companion_server_auth_key_pub',
              attrs: {},
              content: this.creds.noiseKey.public,
            },
            {
              tag: 'companion_platform_id',
              attrs: {},
              content: getCompanionPlatformId(),
            },
            {
              tag: 'companion_platform_display',
              attrs: {},
              content: getCompanionPlatformDisplay(),
            },
            {
              tag: 'link_code_pairing_nonce',
              attrs: {},
              content: '0',
            },
          ],
        },
      ],
    }, 30_000);
    } catch (err) {
      // Roll back the claimed identity — leaving creds.me poisoned makes the
      // next connect() take the "already paired" path and the session wedges
      // forever (the resurrected-creds trap). A retry must be able to re-run
      // link_code_companion_reg.
      delete this.creds.pairingCode;
      delete this.creds.me;
      this.saveCreds();
      throw err;
    }

    const display = pairingCode.match(/.{1,4}/g)?.join('-') || pairingCode;
    this.emit('pairing-code', display);
    return display;
  }

  // ------------------------------------------------------------------
  // Post-login operations
  // ------------------------------------------------------------------

  private sendPassiveIq(tag: 'passive' | 'active'): Promise<BinaryNode> {
    return this.query({
      tag: 'iq',
      attrs: { to: S_WHATSAPP_NET, xmlns: 'passive', type: 'set' },
      content: [{ tag, attrs: {} }],
    });
  }

  /**
   * Issue the app-state collection handshake WhatsApp Web performs on
   * connect. The server only marks a companion 'synced' — and starts
   * pushing live messages instead of queueing them for reconnect — once
   * the collections have been requested. The returned patches also carry
   * the owner's address book (encrypted ContactAction mutations), so the
   * result is decoded into a 'contacts.sync' event.
   */
  private async resyncAppState(): Promise<void> {
    await this.syncAppStateCollections([
      'critical_block',
      'critical_unblock_low',
      'regular_high',
      'regular_low',
      'regular',
    ]);
  }

  /**
   * Pull app-state deltas until every collection drains (has_more_patches
   * clears). Requests start at the persisted version — a v0 collection
   * replays full history, so its chat.* events are suppressed (ancient
   * mutations, not fresh signals). Contacts still import either way.
   */
  private async syncAppStateCollections(names: string[]): Promise<void> {
    const pending = new Set(names);
    const initialSync = new Set<string>();
    // Pages can be small — regular_low on a busy account is dozens of
    // rounds. 60 is generous headroom, not an infinite loop.
    let guard = 0;
    while (pending.size && guard++ < 60) {
      const nodes = [...pending].map((name) => {
        const st = this.appStateState(name);
        if (!st.version) initialSync.add(name);
        return {
          tag: 'collection',
          attrs: {
            name,
            version: String(st.version),
            // Always patch replay — snapshots arrive as CDN ExternalBlobReference
            // blobs this decoder doesn't unpack; v0 replays build the same state.
            return_snapshot: 'false',
          },
        };
      });
      const result = await this.query({
        tag: 'iq',
        attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'w:sync:app:state' },
        content: [{ tag: 'sync', attrs: {}, content: nodes }],
      });
      let collections: CollectionState[] = [];
      try {
        collections = await this.processAppStateResult(result, initialSync);
      } catch (err) {
        logger.warn({ err }, 'app-state collection decode failed');
      }
      for (const name of [...pending]) {
        const st = collections.find((c) => c.name === name);
        if (!st || !st.hasMore) pending.delete(name);
      }
    }
    if (pending.size) {
      logger.warn({ remaining: [...pending] }, 'app-state resync stopped before draining all collections');
    }
  }

  /** Drop local state for one collection and replay it from v0 (409 recovery). */
  private async fullResyncCollection(name: string): Promise<void> {
    this.appState.delete(name);
    if (this.creds.appStateCollections) delete this.creds.appStateCollections[name];
    await this.syncAppStateCollections([name]);
  }

  /**
   * Persist the app-state keys the primary shares, then re-pull the
   * collections — mutations that previously lacked a key now decrypt.
   */
  private async handleAppStateKeyShare(share: {
    keys?: Array<{
      keyId?: { keyId?: Buffer | Uint8Array };
      keyData?: { keyData?: Buffer | Uint8Array };
    }>;
  }): Promise<void> {
    const keys = share?.keys || [];
    if (!keys.length) return;

    this.creds.appStateKeys = this.creds.appStateKeys || {};
    let added = 0;
    for (const k of keys) {
      const id = k?.keyId?.keyId;
      const data = k?.keyData?.keyData;
      if (!id || !data) continue;
      const idB64 = Buffer.from(id).toString('base64');
      if (!this.creds.appStateKeys[idB64]) added++;
      this.creds.appStateKeys[idB64] = Buffer.from(data).toString('base64');
    }
    this.saveCreds();
    logger.info({ shared: keys.length, added }, 'App-state sync keys stored');
    if (added > 0) {
      void this.resyncAppState()
        .then(() => this.reconcileReadStates())
        .catch(() => undefined);
    }
  }

  /**
   * Replay regular_low from v0 (read-only) to extract the latest phone-side
   * MarkChatAsReadAction + lastMessageTimestamp per chat, then emit
   * 'chats.read_reconcile' so Laravel zeroes stale unread counts on chats the
   * owner already read on WhatsApp while preserving genuinely newer unreads.
   */
  public async reconcileReadStates(): Promise<
    Array<{ jid: string; lidJid?: string; read: boolean; lastMessageTimestamp?: number }>
  > {
    if (!this.isOpen) return [];
    const keyMap = new Map<string, Buffer>();
    for (const [id, b64] of Object.entries(this.creds.appStateKeys || {})) {
      try {
        keyMap.set(id, Buffer.from(b64, 'base64'));
      } catch { /* skip */ }
    }
    if (!keyMap.size) return [];

    const allRecords: FlatRecord[] = [];
    for (const collName of ['regular_low', 'regular_high', 'regular']) {
      let version = 0;
      let guard = 0;
      while (guard++ < 60) {
        const result = await this.query({
          tag: 'iq',
          attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'w:sync:app:state' },
          content: [
            {
              tag: 'sync',
              attrs: {},
              content: [
                {
                  tag: 'collection',
                  attrs: { name: collName, version: String(version), return_snapshot: 'false' },
                },
              ],
            },
          ],
        });
        const { records, collections } = await AppStateProcessor.collectRecords(result);
        allRecords.push(...records);
        const st = collections.find((c) => c.name === collName);
        if (st?.version && st.version > version) version = st.version;
        if (!st || !st.hasMore) break;
      }
    }

    const entries = await AppStateProcessor.extractChatReads(allRecords, keyMap, true);
    if (!entries.length) return [];

    const lidJids = entries.map((e) => e.jid).filter((j) => j.endsWith('@lid') && !j.endsWith('@g.us'));
    const lidMap = new Map<string, string>();
    if (lidJids.length) {
      try {
        const resolved = await this.resolveLidUsers(lidJids);
        for (const [lid, pn] of resolved) lidMap.set(lid, pn);
      } catch { /* keep LID forms */ }
    }

    const normalized = entries.map((e) => ({
      jid: lidMap.get(e.jid) || e.jid,
      lidJid: e.jid.endsWith('@lid') ? e.jid : undefined,
      read: e.read,
      lastMessageTimestamp: e.lastMessageTimestamp,
    }));

    this.emit('chats.read_reconcile', { reads: normalized });
    logger.info({ chats: normalized.length, records: allRecords.length }, 'app-state chat reads reconciled');
    return normalized;
  }

  /**
   * Decode the app-state sync result: pull every ContactAction mutation,
   * emit 'contacts.sync' for Laravel, and ask the primary for any keys we
   * still lack (its share arrives asynchronously and re-triggers a resync).
   */
  private async processAppStateResult(
    result: BinaryNode,
    suppressEventCollections?: Set<string>,
  ): Promise<CollectionState[]> {
    const { records, collections } = await AppStateProcessor.collectRecords(result);
    if (!records.length && !collections.length) return collections;
    this.trackAppState(records, collections);

    const keyMap = new Map<string, Buffer>();
    for (const [id, b64] of Object.entries(this.creds.appStateKeys || {})) {
      try {
        keyMap.set(id, Buffer.from(b64, 'base64'));
      } catch {
        /* malformed stored key — skip */
      }
    }

    // "Read on another device" patches — keep the CRM unread badge in sync
    // with the phone instead of only resetting when the chat is opened here.
    // suppressEventCollections gates this to fresh deltas: on a from-v0
    // replay every markChatAsRead ever written would zero badges on chats
    // that have legitimately gone unread since.
    try {
      const emitOk = (c?: string) => !suppressEventCollections?.has(c ?? '');
      const reads = await AppStateProcessor.extractChatReads(records, keyMap);
      for (const r of reads) if (emitOk(r.collection)) this.emit('chat.read', r);
      const archives = await AppStateProcessor.extractChatArchives(records, keyMap);
      for (const a of archives) if (emitOk(a.collection)) this.emit('chat.archived', a);
      const pins = await AppStateProcessor.extractChatPins(records, keyMap);
      for (const p2 of pins) if (emitOk(p2.collection)) this.emit('chat.pinned', p2);
    } catch { /* best effort */ }

    const { contacts, missingKeyIds } = await AppStateProcessor.extractContacts(records, keyMap);
    if (contacts.length) {
      this.emit('contacts.sync', { contacts });
      logger.info({ contacts: contacts.length, records: records.length }, 'app-state contacts decoded');
    }
    if (missingKeyIds.length && this.creds.me) {
      await this.requestAppStateKeys(missingKeyIds.map((b64) => Buffer.from(b64, 'base64'))).catch(
        (err) => logger.debug({ err, missing: missingKeyIds.length }, 'app-state key request failed'),
      );
    }
    return collections;
  }

  private appStateState(name: string) {
    let st = this.appState.get(name);
    if (!st) {
      const persisted = this.creds.appStateCollections?.[name];
      const hash = persisted?.hash ? Buffer.from(persisted.hash, 'base64') : null;
      st = {
        version: hash && hash.length === AppStateProcessor.LT_HASH_SIZE ? (persisted?.version ?? 0) : 0,
        hash: hash && hash.length === AppStateProcessor.LT_HASH_SIZE
          ? hash
          : Buffer.alloc(AppStateProcessor.LT_HASH_SIZE),
        macs: new Map(),
      };
      this.appState.set(name, st);
    }
    return st;
  }

  /**
   * Feed decoded snapshot/patch records into the LtHash tracker, in wire
   * order: SET replaces its index's value-MAC contribution, REMOVE drops
   * it. Records whose previous SET we never saw can't be subtracted — a
   * drifted hash only costs a 409+retry on our next write.
   * Version+hash persist into creds so resyncs fetch deltas only; the
   * macs map stays in memory and rebuilds on full replays.
   */
  private trackAppState(records: FlatRecord[], collections: CollectionState[]): void {
    // A snapshot is the complete live state — reset before applying.
    // The persisted entry must go too or the lazy seeder restores it.
    for (const c of collections) {
      if (c.hadSnapshot) {
        this.appState.delete(c.name);
        if (this.creds.appStateCollections) delete this.creds.appStateCollections[c.name];
      }
    }
    for (const rec of records) {
      if (!rec.indexMac || !rec.collection) continue;
      const st = this.appStateState(rec.collection);
      const idx = rec.indexMac.toString('base64');
      if (rec.operation === 1) {
        const prev = st.macs.get(idx);
        if (prev) {
          AppStateProcessor.ltHashOp(st.hash, [prev], true);
          st.macs.delete(idx);
        }
        continue;
      }
      const vm = rec.value && rec.value.length >= 32
        ? rec.value.subarray(rec.value.length - 32)
        : undefined;
      if (!vm) continue;
      const prev = st.macs.get(idx);
      if (prev) AppStateProcessor.ltHashOp(st.hash, [prev], true);
      AppStateProcessor.ltHashOp(st.hash, [vm], false);
      st.macs.set(idx, vm);
      if (rec.keyId) {
        st.keyId = rec.keyId;
        this.lastAppStateKeyId = rec.keyId;
      }
    }
    for (const c of collections) {
      const hasRecords = c.hadSnapshot || records.some((r) => r.collection === c.name);
      if (c.version && hasRecords) {
        const st = this.appStateState(c.name);
        if (c.version > st.version) st.version = c.version;
      }
    }
    if (collections.length) {
      this.creds.appStateCollections = this.creds.appStateCollections || {};
      for (const c of collections) {
        const st = this.appStateState(c.name);
        this.creds.appStateCollections[c.name] = {
          version: st.version,
          hash: st.hash.toString('base64'),
        };
      }
      this.saveCreds();
    }
  }

  /**
   * Write a markChatAsRead mutation to regular_low — the only mechanism
   * that clears the unread badge on the owner's other devices (the phone).
   * Read receipts only turn the SENDER's ticks blue.
   */
  public async markChatAsRead(chatJid: string, read = true): Promise<void> {
    const jid = chatJid.includes('@')
      ? chatJid
      : jidEncode(chatJid.replace(/\D/g, ''), 's.whatsapp.net');
    await this.queueAppStateSend('regular_low', [{
      index: ['markChatAsRead', jid],
      version: 3,
      value: {
        markChatAsReadAction: {
          read,
          messageRange: { lastMessageTimestamp: Math.floor(Date.now() / 1000) },
        },
      },
    }]);
  }

  /** Serialise app-state writes — concurrent patches must chain versions. */
  private queueAppStateSend(
    collection: string,
    mutations: OutgoingMutation[],
  ): Promise<void> {
    const run = this.appStateSendChain.then(() => this.sendAppStatePatch(collection, mutations, true));
    this.appStateSendChain = run.catch(() => undefined);
    return run;
  }

  private async sendAppStatePatch(
    collection: string,
    mutations: OutgoingMutation[],
    allowRetry: boolean,
  ): Promise<void> {
    if (!this.isOpen) throw new Error('socket not open');
    const st = this.appStateState(collection);
    // The newest key id seen anywhere is the active one — a stale
    // collection-local key id produces MACs the server can't verify.
    let keyId = this.lastAppStateKeyId ?? st.keyId;
    if (!keyId) {
      const first = Object.keys(this.creds.appStateKeys || {})[0];
      if (first) keyId = Buffer.from(first, 'base64');
    }
    if (!keyId) throw new Error('no app-state sync key available');
    const keyDataB64 = this.creds.appStateKeys?.[keyId.toString('base64')];
    if (!keyDataB64) throw new Error('missing key data for app-state key');

    const encoded = await AppStateProcessor.encodePatch({
      collection,
      version: st.version,
      hash: st.hash,
      keyId,
      keyData: Buffer.from(keyDataB64, 'base64'),
      mutations,
      getPrevValueMac: (idx) => st.macs.get(idx.toString('base64')),
    });

    const resp = await this.query({
      tag: 'iq',
      attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'w:sync:app:state' },
      content: [
        {
          tag: 'sync',
          attrs: {},
          content: [
            {
              tag: 'collection',
              attrs: {
                name: collection,
                version: String(st.version),
                return_snapshot: 'false',
              },
              content: [{ tag: 'patch', attrs: {}, content: encoded.patchBytes }],
            },
          ],
        },
      ],
    }, 20_000);

    const syncNode = getBinaryNodeChild(resp, 'sync');
    const coll = syncNode
      ? getBinaryNodeChild(syncNode, 'collection')
      : getBinaryNodeChild(resp, 'collection');
    const errNode = getBinaryNodeChild(coll ?? resp, 'error') ?? getBinaryNodeChild(resp, 'error');
    if (errNode || coll?.attrs?.type === 'error') {
      if (allowRetry && errNode?.attrs?.code === '409') {
        // Version/hash drift — replay the collection from scratch so the
        // next patch chains on the server's real state.
        logger.warn({ collection }, 'app-state patch conflicted, resyncing then retrying');
        await this.fullResyncCollection(collection).catch(() => undefined);
        return this.sendAppStatePatch(collection, mutations, false);
      }
      throw new Error(`app-state ${collection} rejected (${JSON.stringify(errNode?.attrs || {})})`);
    }

    // Accepted — advance local integrity state to the new version.
    st.version = encoded.version;
    st.hash = encoded.hash;
    st.keyId = keyId;
    for (const { indexMac, valueMac } of encoded.mutationMacs) {
      st.macs.set(indexMac.toString('base64'), valueMac);
    }
  }

  /**
   * Ask the primary phone to share the app-state keys we are missing —
   * APP_STATE_SYNC_KEY_REQUEST peer protocol message to own devices.
   */
  private async requestAppStateKeys(keyIds: Buffer[]): Promise<void> {
    if (!keyIds.length) return;
    await this.sendPeerProtocolMessage({
      appStateSyncKeyRequest: { keyIds: keyIds.map((keyId) => ({ keyId })) },
      type: 7, // APP_STATE_SYNC_KEY_REQUEST
    });
  }

  private async getAvailablePreKeysOnServer(): Promise<number> {
    const result = await this.query({
      tag: 'iq',
      attrs: {
        id: this.generateMessageTag(),
        xmlns: 'encrypt',
        type: 'get',
        to: S_WHATSAPP_NET,
      },
      content: [{ tag: 'count', attrs: {} }],
    });
    const countChild = getBinaryNodeChild(result, 'count');
    return +(countChild?.attrs.value || 0);
  }

  private async uploadPreKeys(count = 30): Promise<void> {
    const startId = this.creds.nextPreKeyId;
    const preKeys: BinaryNode[] = [];
    this.creds.preKeys = this.creds.preKeys || {};
    for (let i = startId; i < startId + count; i++) {
      const kp = generateWaKeyPair();
      this.creds.preKeys[i.toString()] = kp;
      preKeys.push(xmppPreKey({ public: kp.public }, i));
    }

    const node: BinaryNode = {
      tag: 'iq',
      attrs: {
        id: this.generateMessageTag(),
        xmlns: 'encrypt',
        type: 'set',
        to: S_WHATSAPP_NET,
      },
      content: [
        { tag: 'registration', attrs: {}, content: this.encodeRegId() },
        { tag: 'type', attrs: {}, content: Buffer.from([5]) },
        { tag: 'identity', attrs: {}, content: this.creds.signedIdentityKey.public },
        {
          tag: 'list',
          attrs: {},
          content: preKeys,
        },
        xmppSignedPreKey(this.creds.signedPreKey),
      ],
    };

    await this.query(node);
    this.creds.nextPreKeyId = startId + count;
    this.creds.firstUnuploadedPreKeyId = this.creds.nextPreKeyId;
    this.creds.lastPreKeyUploadAt = Date.now();
    // Safety bound only — server-published keys must live until a peer uses
    // them, so the cap is generous (8k keys ≈ ~1.5 MB, years of uploads).
    const bulkIds = Object.keys(this.creds.preKeys || {});
    if (bulkIds.length > WaClient.MAX_STORED_BULK_PREKEYS) {
      bulkIds.sort((a, b) => Number(a) - Number(b));
      for (const id of bulkIds.slice(0, bulkIds.length - WaClient.MAX_STORED_BULK_PREKEYS)) {
        delete this.creds.preKeys![id];
      }
    }
    this.saveCreds();
  }

  private encodeRegId(): Buffer {
    const a = Buffer.alloc(4);
    let e = this.creds.registrationId;
    for (let i = 3; i >= 0; i--) {
      a[i] = 255 & e;
      e >>>= 8;
    }
    return a;
  }

  private async uploadPreKeysToServerIfRequired(): Promise<void> {
    try {
      const preKeyCount = await this.getAvailablePreKeysOnServer();
      // The server count alone can't detect a pool uploaded under a dead
      // creds generation (private halves we no longer hold) — force a full
      // bundle rewrite when we've never stamped an upload or the last one
      // is over a week old, so stale pools get replaced instead of living
      // forever and producing permanent "waiting for this message" on peers.
      const lastUpload = this.creds.lastPreKeyUploadAt || 0;
      const stale = Date.now() - lastUpload > 7 * 24 * 60 * 60 * 1000;
      if (preKeyCount <= 5 || stale) {
        await this.uploadPreKeys(preKeyCount === 0 || stale ? 812 : 30);
      }
    } catch {
      // non-fatal
    }
  }

  /** Force-replace the server's one-time prekey pool with fresh keys.
   *  Needed when stored prekeys were lost/evicted: the server keeps handing
   *  out the stale pool to new bundle-fetches, so every peer that fetches
   *  gets a key we can no longer resolve — replacing the list heals them. */
  public async refreshServerPreKeys(count = 812): Promise<number> {
    await this.uploadPreKeys(count);
    return count;
  }

  private async digestKeyBundle(): Promise<void> {
    const res = await this.query({
      tag: 'iq',
      attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
      content: [{ tag: 'digest', attrs: {} }],
    });
    const digestNode = getBinaryNodeChild(res, 'digest');
    if (!digestNode) {
      throw new Error('encrypt/get digest returned no digest node');
    }
  }

  private serverTimeOffsetMs = 0;
  private async sendUnifiedSession(): Promise<void> {
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now() + this.serverTimeOffsetMs;
    const id = ((now + 3 * 24 * 60 * 60 * 1000) % weekMs).toString();
    await this.sendNode({
      tag: 'ib',
      attrs: {},
      content: [{ tag: 'unified_session', attrs: { id } }],
    });
  }

  // ------------------------------------------------------------------
  // Messaging — real Signal-encrypted sends
  // ------------------------------------------------------------------

  private readonly lidToPnCache = new Map<string, string | null>();

  /**
   * Cached reverse mapping only: `<user>` of a `<user>@lid` → `<user>` of
   * its phone-number jid, when a mapping was already learned (no network).
   * Returns the input unchanged for PN users or unknown LIDs. Voip peers
   * surface as LIDs — the CRM chat model needs the phone-number form.
   */
  public lidUserToPnUser(user: string): string {
    const hit = this.lidToPnCache.get(`${user}@lid`);
    if (!hit) return user;
    const pnUser = hit.split('@')[0];
    return pnUser || user;
  }

  /**
   * Resolve LID JIDs (4014...@lid) to their phone-number JIDs via a usync
   * 'lid' protocol query. Results are cached — unknown/unresolvable LIDs
   * cache as null so repeated lookups stay cheap.
   */
  public async resolveLidUsers(
    lidJids: string[],
    timeoutMs = WaClient.LID_RESOLVE_TIMEOUT_MS,
  ): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    const toFetch: string[] = [];
    for (const jid of lidJids) {
      // Skip malformed local-format jids (e.g. 01024520482@s.whatsapp.net) —
      // the server silently drops queries for them, wasting the full timeout.
      const user = jid.split('@')[0]?.split(':')[0] ?? '';
      if (!/^\d+$/.test(user) || user.startsWith('0')) continue;
      const cached = this.lidToPnCache.get(jid);
      if (cached) {
        resolved.set(jid, cached);
      } else if (cached === undefined) {
        toFetch.push(jid);
      }
    }
    if (!toFetch.length) return resolved;

    // One unresolvable <user> node (stale @lid, malformed PN, non-migrated
    // account) makes WhatsApp silently drop the WHOLE iq — no result stanza
    // ever comes back, so a single poison in a big batch used to stall every
    // resolution for the full timeout. Query in small chunks; a timed-out
    // chunk retries member-by-member in parallel, and terminal single misses
    // cache `null` just like the success path does — a dead jid pays ONE
    // timeout, not one per send.
    const runQuery = async (jids: string[]): Promise<Map<string, string>> => {
      const found = new Map<string, string>();
      const result = await this.query(
        {
          tag: 'iq',
          attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'usync' },
          content: [
            {
              tag: 'usync',
              attrs: {
                context: 'interactive',
                mode: 'query',
                sid: this.generateMessageTag(),
                last: 'true',
                index: '0',
              },
              content: [
                {
                  tag: 'query',
                  attrs: {},
                  content: [{ tag: 'lid', attrs: {} }],
                },
                {
                  tag: 'list',
                  attrs: {},
                  content: jids.map((jid) => ({ tag: 'user', attrs: { jid } })),
                },
              ],
            },
          ],
        },
        timeoutMs,
      );

      if (DEBUG_STANZAS) {
        logger.info(
          {
            lidResolveResult: JSON.stringify(result, (_k, v) =>
              Buffer.isBuffer(v) || v instanceof Uint8Array
                ? `<b64:${Buffer.from(v).toString('base64').slice(0, 24)}>`
                : v,
            ),
          },
          'lid usync result',
        );
      }

      const usync = getBinaryNodeChild(result, 'usync');
      const list = getBinaryNodeChild(usync, 'list');
      const users = getBinaryNodeChildren(list, 'user');
      const byLid = new Map<string, string>();
      const byPn = new Map<string, string>();
      for (const userNode of users) {
        const lidNode = getBinaryNodeChild(userNode, 'lid');
        const lidVal = lidNode?.attrs?.val || lidNode?.attrs?.jid;
        const userJid = userNode.attrs.jid;
        if (lidVal && userJid && !userJid.endsWith('@lid')) {
          const dLid = jidDecode(lidVal);
          const dPn = jidDecode(userJid);
          if (dLid && dPn) {
            const lidJid = jidEncode(dLid.user, dLid.server);
            const pnJid = jidEncode(dPn.user, dPn.server);
            byLid.set(lidJid, pnJid);
            byPn.set(pnJid, lidJid);
          }
        }
      }
      for (const jid of jids) {
        const counterpart = (jid.endsWith('@lid') ? byLid : byPn).get(jid) || null;
        this.lidToPnCache.set(jid, counterpart);
        if (counterpart) {
          found.set(jid, counterpart);
          this.lidToPnCache.set(counterpart, jid);
        }
      }
      return found;
    };

    const isTimeout = (e: unknown) =>
      e instanceof Error && e.message.includes('timed out');

    for (let i = 0; i < toFetch.length; i += WaClient.LID_RESOLVE_CHUNK) {
      const chunk = toFetch.slice(i, i + WaClient.LID_RESOLVE_CHUNK);
      try {
        for (const [k, v] of await runQuery(chunk)) resolved.set(k, v);
      } catch (e) {
        if (!isTimeout(e)) {
          logger.warn({ err: e, lids: chunk }, 'LID resolution query failed');
          continue;
        }
        if (chunk.length === 1) {
          this.lidToPnCache.set(chunk[0]!, null);
          continue;
        }
        const singles = await Promise.all(
          chunk.map(async (jid) => {
            try {
              return await runQuery([jid]);
            } catch (se) {
              if (isTimeout(se)) this.lidToPnCache.set(jid, null);
              return null;
            }
          }),
        );
        for (const m of singles) {
          if (m) for (const [k, v] of m) resolved.set(k, v);
        }
      }
    }
    return resolved;
  }

  /**
   * Feed PN↔LID pairs learned outside the usync path (history-sync
   * lidMappings, inbound sender_pn/sender_lid stanza attrs, caller hints)
   * straight into the resolution cache — the live `lid` query drops whole
   * batches on one bad user node, so known-good pairs must never re-query.
   */
  public seedLidMappings(
    pairs: Array<{ lid?: string | null; pn?: string | null }>,
  ): void {
    for (const m of pairs) {
      const dl = m.lid ? jidDecode(String(m.lid)) : undefined;
      const dp = m.pn ? jidDecode(String(m.pn)) : undefined;
      if (!dl || !dp) continue;
      const lidJid = jidEncode(dl.user, 'lid');
      const pnJid = jidEncode(dp.user, 's.whatsapp.net');
      this.lidToPnCache.set(lidJid, pnJid);
      this.lidToPnCache.set(pnJid, lidJid);
    }
  }

  /**
   * Fetch WhatsApp @usernames for the given JIDs via a usync 'username'
   * query — the protocol WhatsApp Web uses to render handles in place of
   * phone numbers. Contacts without a username simply return no node.
   */
  public async fetchUsernames(jids: string[]): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    const toFetch = jids
      .map((j) => String(j || ''))
      .filter((j) => {
        if (!j.endsWith('@s.whatsapp.net') && !j.endsWith('@lid')) return false;
        const user = j.split('@')[0]?.split(':')[0] ?? '';
        return /^\d+$/.test(user) && !user.startsWith('0');
      })
      .slice(0, 100);
    if (!toFetch.length) return resolved;

    try {
      const result = await this.query(
        {
          tag: 'iq',
          attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'usync' },
          content: [
            {
              tag: 'usync',
              attrs: {
                context: 'interactive',
                mode: 'query',
                sid: this.generateMessageTag(),
                last: 'true',
                index: '0',
              },
              content: [
                {
                  tag: 'query',
                  attrs: {},
                  content: [{ tag: 'username', attrs: {} }],
                },
                {
                  tag: 'list',
                  attrs: {},
                  content: toFetch.map((jid) => ({ tag: 'user', attrs: { jid } })),
                },
              ],
            },
          ],
        },
        25_000,
      );

      if (DEBUG_STANZAS) {
        logger.info(
          {
            usernamesResult: JSON.stringify(result, (_k, v) =>
              Buffer.isBuffer(v) || v instanceof Uint8Array
                ? `<b64:${Buffer.from(v).toString('base64').slice(0, 24)}>`
                : v,
            ),
          },
          'usernames usync result',
        );
      }

      const usync = getBinaryNodeChild(result, 'usync');
      const list = getBinaryNodeChild(usync, 'list');
      for (const userNode of getBinaryNodeChildren(list, 'user')) {
        const un = getBinaryNodeChild(userNode, 'username');
        // The handle rides as the node's binary payload — attrs only carry
        // a state flag, so decode Buffer/Uint8Array/string contents too.
        let val: string | undefined =
          (un?.attrs?.val as string | undefined) ||
          (un?.attrs?.username as string | undefined);
        const c = un?.content;
        if (!val && c) {
          if (typeof c === 'string') val = c;
          else if (Buffer.isBuffer(c)) val = c.toString();
          else if (c instanceof Uint8Array) val = Buffer.from(c).toString();
        }
        if (userNode.attrs?.jid && val) {
          resolved.set(String(userNode.attrs.jid), val);
        }
      }
    } catch (e) {
      logger.warn({ err: e, jids: toFetch }, 'Username usync query failed');
    }
    return resolved;
  }

  /**
   * Pull a contact's WhatsApp Business profile via the `w:biz` IQ — the same
   * query WhatsApp Web fires when opening a business chat's info panel.
   * Personal accounts return a bare <profile> node with no fields, so null
   * means "no published business profile". The address/latitude/longitude
   * fields carry whatever the business itself published.
   */
  public async getBusinessProfile(jid: string): Promise<Record<string, unknown> | null> {
    let target = String(jid || '');
    if (target.endsWith('@lid')) {
      try {
        const pn = (await this.resolveLidUsers([target])).get(target);
        if (pn) target = pn;
      } catch { /* keep the LID form — the query will fail harmlessly */ }
    }
    if (!target.endsWith('@s.whatsapp.net')) {
      const user = target.split('@')[0]?.split(':')[0] ?? '';
      if (!/^\d+$/.test(user)) return null;
      target = `${user}@s.whatsapp.net`;
    }

    try {
      const result = await this.query(
        {
          tag: 'iq',
          attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'w:biz' },
          content: [
            {
              tag: 'business_profile',
              attrs: { v: '244' },
              content: [{ tag: 'profile', attrs: { jid: target } }],
            },
          ],
        },
        20_000,
      );

      const biz = getBinaryNodeChild(result, 'business_profile');
      const profile = getBinaryNodeChild(biz, 'profile');
      if (!profile) return null;

      const nodeText = (node: BinaryNode | undefined): string | undefined => {
        const c = node?.content;
        if (c == null) return undefined;
        if (typeof c === 'string') return c;
        if (Buffer.isBuffer(c)) return c.toString();
        if (c instanceof Uint8Array) return Buffer.from(c).toString();
        return undefined;
      };
      const childText = (name: string) => nodeText(getBinaryNodeChild(profile, name));
      const childrenText = (name: string) =>
        getBinaryNodeChildren(profile, name)
          .map((n) => nodeText(n))
          .filter((v): v is string => typeof v === 'string' && v.length > 0);
      const categories = getBinaryNodeChildren(getBinaryNodeChild(profile, 'categories'), 'category')
        .map((n) => nodeText(n) ?? (n.attrs?.id ? String(n.attrs.id) : undefined))
        .filter((v): v is string => typeof v === 'string' && v.length > 0);

      const lat = parseFloat(childText('latitude') ?? '');
      const lng = parseFloat(childText('longitude') ?? '');
      return {
        jid: target,
        address: childText('address'),
        description: childText('description'),
        email: childText('email'),
        websites: childrenText('website'),
        categories,
        memberSince: childText('member_since_text'),
        latitude: Number.isFinite(lat) ? lat : undefined,
        longitude: Number.isFinite(lng) ? lng : undefined,
      };
    } catch (e) {
      logger.warn({ err: e, jid: target }, 'Business profile query failed');
      return null;
    }
  }

  /**
   * Fetch profile picture URLs for the given JIDs. WhatsApp serves these
   * through a per-user `w:profile:picture` IQ (same call WhatsApp Web makes
   * when rendering the chat list), so we fan out bounded queries.
   */
  public async resolveProfilePics(jids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const fetchList = jids
      .filter((j) => {
        if (!j || j.endsWith('@broadcast')) return false;
        const user = j.split('@')[0] ?? '';
        // WhatsApp JIDs are full international format — a leading 0 marks a
        // malformed local-format number that the server will never answer.
        return /^\d+$/.test(user) && !user.startsWith('0');
      })
      .slice(0, 60);

    const fetchOne = async (jid: string) => {
      try {
        const result = await this.query({
          tag: 'iq',
          attrs: {
            to: S_WHATSAPP_NET,
            target: jid,
            type: 'get',
            xmlns: 'w:profile:picture',
          },
          content: [
            {
              tag: 'picture',
              attrs: { query: 'url', type: 'image' },
            },
          ],
        }, 10_000);
        const pic = getBinaryNodeChild(result, 'picture');
        const url = pic?.attrs?.url;
        if (url) out.set(jid, String(url));
      } catch {
        // 401/404 = no picture or privacy-blocked — cache nothing.
      }
    };

    // Small batches keep the socket responsive for message traffic.
    for (let i = 0; i < fetchList.length; i += 10) {
      await Promise.all(fetchList.slice(i, i + 10).map(fetchOne));
    }
    return out;
  }

  /**
   * Group metadata via the `w:g2` info-query — same call WhatsApp Web makes
   * for the group-info drawer. Returns subject/owner plus every current
   * participant with its admin flag. Participant `jid` may arrive as a
   * PN JID, a @lid JID, or device-suffixed (`:N`) — callers get the raw
   * form plus `pn`/`lid` companion attrs the server started including for
   * migrated members.
   */
  private groupMetaCache = new Map<string, { meta: any; expires: number }>();

  public async getGroupMetadata(jid: string, force = false): Promise<{
    id: string;
    subject?: string;
    owner?: string;
    createdAt?: number;
    announce?: boolean;
    restrict?: boolean;
    addressingMode?: string;
    ephemeralExpiration?: number;
    memberAddMode?: string;
    joinApprovalMode?: boolean;
    participants: Array<{
      jid: string;
      lid?: string;
      pn?: string;
      admin: boolean;
      superadmin: boolean;
    }>;
  }> {
    const gid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 'g.us');

    if (!force) {
      const cached = this.groupMetaCache.get(gid);
      if (cached && cached.expires > Date.now()) {
        return cached.meta;
      }
    }

    const result = await this.query(
      {
        tag: 'iq',
        attrs: { to: gid, type: 'get', xmlns: 'w:g2' },
        content: [{ tag: 'query', attrs: { request: 'interactive' } }],
      },
      15_000,
    );

    const group = getBinaryNodeChild(result, 'group');
    if (!group) {
      throw new Error('Group metadata not returned by server');
    }

    const participants = getBinaryNodeChildren(group, 'participant').map(
      (p) => parseGroupParticipant(p.attrs as Record<string, unknown>),
    );

    const meta = {
      id: gid,
      subject: group.attrs.subject ? String(group.attrs.subject) : undefined,
      owner: group.attrs.owner
        ? String(group.attrs.owner)
        : group.attrs.creator
          ? String(group.attrs.creator)
          : undefined,
      createdAt: group.attrs.creation
        ? Number(group.attrs.creation)
        : undefined,
      // Current group settings — child markers inside the same group node.
      announce: !!getBinaryNodeChild(group, 'announcement'),
      restrict: !!getBinaryNodeChild(group, 'locked'),
      ephemeralExpiration: getBinaryNodeChild(group, 'ephemeral')?.attrs.expiration
        ? Number(getBinaryNodeChild(group, 'ephemeral')!.attrs.expiration)
        : undefined,
      memberAddMode: getBinaryNodeChild(group, 'member_add_mode')?.content
        ? String(getBinaryNodeChild(group, 'member_add_mode')!.content)
        : undefined,
      joinApprovalMode: !!getBinaryNodeChild(group, 'membership_approval_mode'),
      // 'lid' for LID-addressed groups — decides which own identity signs
      // our sender key and lands as `addressing_mode` on the stanza.
      addressingMode: group.attrs.addressing_mode ? String(group.attrs.addressing_mode) : undefined,
      participants,
    };
    this.groupMetaCache.set(gid, { meta, expires: Date.now() + 2 * 60_000 });
    if (this.groupMetaCache.size > 200) this.groupMetaCache.clear();
    return meta;
  }

  /** Rename a group — <subject> set-query with the raw utf-8 body. */
  public async updateGroupSubject(jid: string, subject: string): Promise<void> {
    await this.query(
      {
        tag: 'iq',
        attrs: { to: jid, type: 'set', xmlns: 'w:g2' },
        content: [
          { tag: 'subject', attrs: {}, content: Buffer.from(subject, 'utf-8') },
        ],
      },
      15_000,
    );
  }

  /**
   * Create a WhatsApp group — the same `w:g2` <create> set-query WhatsApp
   * Web issues from the "New group" panel. `participants` accepts PN JIDs,
   * LID JIDs, or bare digit strings. The result carries the new group JID
   * plus per-participant status: '200' added, an error code (403 privacy,
   * 404 not on WhatsApp…), or `invite` when the server queued an add
   * request instead of adding them directly.
   */
  public async createGroup(
    subject: string,
    participants: string[],
  ): Promise<{
    id: string;
    subject?: string;
    createdAt?: number;
    participants: Array<{ jid: string; status: string; invited: boolean }>;
  }> {
    const content: BinaryNode[] = participants.map((raw) => {
      const jid = raw.includes('@')
        ? raw
        : jidEncode(raw.replace(/\D/g, ''), 's.whatsapp.net');
      return { tag: 'participant', attrs: { jid } };
    });

    const result = await this.query(
      {
        tag: 'iq',
        attrs: { to: jidEncode('', 'g.us'), type: 'set', xmlns: 'w:g2' },
        content: [
          {
            tag: 'create',
            attrs: {
              subject,
              key: bytesToCrockford(crypto.randomBytes(10)),
            },
            content,
          },
        ],
      },
      30_000,
    );

    const group = getBinaryNodeChild(result, 'group');
    if (!group?.attrs.id) {
      const errNode = getBinaryNodeChild(result, 'error');
      throw new Error(
        `Group create failed${errNode?.attrs.code ? ` (${errNode.attrs.code})` : ''}`,
      );
    }

    // Server returns the id as bare digits — append the domain like
    // extractGroupMetadata does so the jid is usable for follow-up iqs.
    const rawId = String(group.attrs.id);
    const id = rawId.includes('@') ? rawId : jidEncode(rawId, 'g.us');
    return {
      id,
      subject: group.attrs.subject ? String(group.attrs.subject) : undefined,
      createdAt: group.attrs.creation ? Number(group.attrs.creation) : undefined,
      participants: getBinaryNodeChildren(group, 'participant').map((p) => ({
        jid: String(p.attrs.jid || '').split(':')[0]!,
        status: p.attrs.error ? String(p.attrs.error) : '200',
        invited: !!getBinaryNodeChild(p, 'add_request'),
      })),
    };
  }

  /** Group privacy switches — same tags WhatsApp Web toggles in group settings. */
  public async updateGroupSetting(
    jid: string,
    setting:
      | 'announcement'
      | 'not_announcement'
      | 'locked'
      | 'unlocked'
      | 'member_add_mode'
      | 'membership_approval_mode',
    value?: string,
  ): Promise<void> {
    const child: BinaryNode = { tag: setting, attrs: {} };
    if (setting === 'member_add_mode' && value) {
      child.content = value;
    } else if (setting === 'membership_approval_mode' && value) {
      child.content = [{ tag: 'group_join', attrs: { state: value } }];
    }
    await this.query(
      {
        tag: 'iq',
        attrs: { to: jid, type: 'set', xmlns: 'w:g2' },
        content: [child],
      },
      15_000,
    );
  }

  /** Disappearing-messages timer for a group; 0 disables it. */
  public async updateGroupEphemeral(jid: string, seconds: number): Promise<void> {
    await this.query(
      {
        tag: 'iq',
        attrs: { to: jid, type: 'set', xmlns: 'w:g2' },
        content: [
          seconds > 0
            ? { tag: 'ephemeral', attrs: { expiration: String(seconds) } }
            : { tag: 'not_ephemeral', attrs: {} },
        ],
      },
      15_000,
    );
  }

  /**
   * Set a group's profile picture — `w:profile:picture` set-query with the
   * group JID as `target` and the resized JPEG as raw <picture> content.
   */
  public async updateGroupPicture(jid: string, jpeg: Buffer): Promise<void> {
    await this.query(
      {
        tag: 'iq',
        attrs: {
          to: S_WHATSAPP_NET,
          type: 'set',
          xmlns: 'w:profile:picture',
          target: jid,
        },
        content: [
          {
            tag: 'picture',
            attrs: { type: 'image' },
            content: jpeg,
          },
        ],
      },
      30_000,
    );
  }

  /** Fetch the device list for the given users via a usync query. */
  /** Short-lived device-list cache — a usync roundtrip per send adds ~300-800ms. */
  private deviceListCache = new Map<string, { devices: string[]; expires: number }>();

  // Jids whose <user> node makes the server drop the whole usync iq with no
  // reply (same poison class as resolveLidUsers, 2026-12-06) — a devices
  // query has no protocol filter to guard it, so one stale member stalled
  // EVERY send (1:1 AND group) for the full 60s query timeout while the
  // CRM's 30s curl died first ("فشل — cURL error 28" on forwards,
  // 2026-12-10). Dead jids are cached 10min so they pay one short timeout.
  private deadDeviceJids = new Map<string, number>();

  /**
   * Remember a jid whose device query timed out so repeated sends don't each
   * pay the full query timeout. Two guards keep a transient blip from turning
   * into a blackout: the socket must look healthy (a silent socket makes
   * EVERY query time out, which used to blacklist whole contact lists for 10
   * minutes), and the TTL is short — the cache is also cleared on reconnect.
   */
  private markDeviceJidDead(jid: string): void {
    if (!this.isOpen || Date.now() - this.lastDateRecv > KEEP_ALIVE_INTERVAL_MS) {
      return;
    }
    this.deadDeviceJids.set(jid, Date.now() + WaClient.DEVICE_DEAD_TTL_MS);
  }

  private async getDeviceList(jids: string[]): Promise<string[]> {
    const key = jids.slice().sort().join(',');
    const cached = this.deviceListCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.devices;

    const now = Date.now();
    const wanted = jids.filter((jid) => {
      // Local-format / malformed user nodes are known poisons — the server
      // silently drops the whole query (resolveLidUsers guards the same).
      const user = jid.split('@')[0]?.split(':')[0] ?? '';
      if (!/^\d+$/.test(user) || user.startsWith('0')) return false;
      const dead = this.deadDeviceJids.get(jid);
      return !dead || dead <= now;
    });
    if (!wanted.length) return [];

    const deviceJids: string[] = [];
    for (let i = 0; i < wanted.length; i += WaClient.DEVICE_LIST_CHUNK) {
      const chunk = wanted.slice(i, i + WaClient.DEVICE_LIST_CHUNK);
      try {
        deviceJids.push(...(await this.queryDeviceList(chunk, WaClient.DEVICE_LIST_TIMEOUT_MS)));
      } catch (e) {
        // A dead/closed socket is a transport failure, not "this recipient
        // has no devices" — surface it so the send reports a retryable
        // connection error instead of a permanent NO_REACHABLE_DEVICES.
        if (isTransportError(e)) throw e;
        if (!(e instanceof Error && e.message.includes('timed out'))) {
          logger.warn({ err: e, jids: chunk }, 'device-list usync failed');
          continue;
        }
        if (chunk.length === 1) {
          this.markDeviceJidDead(chunk[0]!);
          continue;
        }
        // Isolate the poison — per-jid queries in parallel; each dead jid
        // pays ONE short timeout then gets skipped briefly.
        const singles = await Promise.all(
          chunk.map(async (jid) => {
            try {
              return await this.queryDeviceList([jid], WaClient.DEVICE_LIST_SINGLE_TIMEOUT_MS);
            } catch (se) {
              if (isTransportError(se)) throw se;
              if (se instanceof Error && se.message.includes('timed out')) {
                this.markDeviceJidDead(jid);
                logger.warn({ jid }, 'usync devices poison jid isolated');
              }
              return [] as string[];
            }
          }),
        );
        for (const list of singles) deviceJids.push(...list);
      }
    }

    if (deviceJids.length > 0) {
      this.deviceListCache.set(key, { devices: deviceJids, expires: Date.now() + 5 * 60_000 });
      if (this.deviceListCache.size > 500) this.deviceListCache.clear();
    }
    return deviceJids;
  }

  private async queryDeviceList(jids: string[], timeoutMs: number): Promise<string[]> {
    const result = await this.query({
      tag: 'iq',
      attrs: {
        to: S_WHATSAPP_NET,
        type: 'get',
        xmlns: 'usync',
      },
      content: [
        {
          tag: 'usync',
          attrs: {
            context: 'interactive',
            mode: 'query',
            sid: this.generateMessageTag(),
            last: 'true',
            index: '0',
          },
          content: [
            {
              tag: 'query',
              attrs: {},
              content: [{ tag: 'devices', attrs: { version: '2' } }],
            },
            {
              tag: 'list',
              attrs: {},
              content: jids.map((jid) => ({ tag: 'user', attrs: { jid } })),
            },
          ],
        },
      ],
    }, timeoutMs);

    if (DEBUG_STANZAS) {
      logger.info({ usyncResult: JSON.stringify(result, (_k, v) => Buffer.isBuffer(v) || v instanceof Uint8Array ? `<b64:${Buffer.from(v).toString('base64').slice(0, 24)}>` : v) }, 'usync result');
    }

    const usync = getBinaryNodeChild(result, 'usync');
    const list = getBinaryNodeChild(usync, 'list');
    const users = getBinaryNodeChildren(list, 'user');
    const deviceJids: string[] = [];

    const meId = this.creds.me?.id;
    const meLid = this.creds.me?.lid;
    const meUser = meId ? jidDecode(meId)?.user : undefined;
    const meDevice = meId ? jidDecode(meId)?.device : undefined;
    const meLidUser = meLid ? jidDecode(meLid)?.user : undefined;

    for (const userNode of users) {
      const id = userNode.attrs.jid;
      const decoded = jidDecode(id);
      if (!decoded) continue;
      const devices = getBinaryNodeChild(userNode, 'devices');
      const deviceList = getBinaryNodeChild(devices, 'device-list');
      const deviceNodes = getBinaryNodeChildren(deviceList, 'device');
      for (const d of deviceNodes) {
        const device = +(d.attrs.id || 0);
        const isMe = decoded.user === meUser || decoded.user === meLidUser;
        if (isMe && device === meDevice) continue; // skip our own exact device
        if (device !== 0 && d.attrs['key-index'] === undefined) continue;
        const isHosted = d.attrs.is_hosted === 'true';
        const server = isHosted
          ? decoded.server === 'lid'
            ? 'hosted.lid'
            : 'hosted'
          : (decoded.server as 's.whatsapp.net');
        deviceJids.push(jidEncode(decoded.user, server, device));
      }
    }
    return deviceJids;
  }

  /** Parse an encrypt IQ result and build signal sessions for each user. */
  private async injectE2ESessions(node: BinaryNode, force = false): Promise<void> {
    if (DEBUG_STANZAS) {
      logger.info({ encryptResult: JSON.stringify(node, (_k, v) => Buffer.isBuffer(v) || v instanceof Uint8Array ? `<b64:${Buffer.from(v).toString('base64').slice(0, 24)}>` : v) }, 'encrypt result');
    }
    const list = getBinaryNodeChild(node, 'list');
    const users = getBinaryNodeChildren(list, 'user');

    for (const user of users) {
      const jid = user.attrs.jid!;
      const errorNode = getBinaryNodeChild(user, 'error');
      if (errorNode) continue;

      const registration = getBinaryNodeChild(user, 'registration');
      const identity = getBinaryNodeChild(user, 'identity');
      const skey = getBinaryNodeChild(user, 'skey');
      const key = getBinaryNodeChild(user, 'key');
      if (!registration?.content || !identity?.content || !skey) continue;

      const extract = (n: BinaryNode | undefined) => {
        if (!n) return undefined;
        const idNode = getBinaryNodeChild(n, 'id');
        const valueNode = getBinaryNodeChild(n, 'value');
        if (!idNode?.content || !valueNode?.content) return undefined;
        return {
          keyId: (idNode.content as Buffer).readUIntBE(0, 3),
          publicKey: prefixKeyInPublicKey(valueNode.content as Buffer),
          signature: getBinaryNodeChild(n, 'signature')?.content as Buffer | undefined,
        };
      };

      const skeyParsed = extract(skey);
      const keyParsed = extract(key);
      if (!skeyParsed?.signature) continue;

      const bundle: DeviceBundle = {
        registrationId: (registration.content as Buffer).readUInt32BE(0),
        identityKey: prefixKeyInPublicKey(identity.content as Buffer),
        signedPreKey: {
          keyId: skeyParsed.keyId,
          publicKey: skeyParsed.publicKey,
          signature: skeyParsed.signature,
        },
        preKey: keyParsed ? { keyId: keyParsed.keyId, publicKey: keyParsed.publicKey } : undefined,
      };

      if (force || !this.signalStore.hasSession(jid)) {
        await new SessionBuilder(this.signalStore, jid).initOutgoing(bundle);
      }
    }
  }

  /**
   * Drop every pairwise session record toward a peer account. A diverged
   * outbound session produces stanzas the peer can't decrypt while it stays
   * silent (offline, chat never opened — no retry receipt ever arrives), so
   * the CRM rows sit on "sent" forever. Deleting our records forces the next
   * send to initOutgoing against the peer's CURRENT published bundle — a
   * fresh pkmsg the peer always builds a working session from. Called by the
   * Laravel stuck-send watchdog via POST /internal/sessions/:id/peer/reset.
   */
  public async resetPeerSessions(jid: string): Promise<{ removed: string[] }> {
    const dest = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');
    if (dest.endsWith('@g.us') || dest.endsWith('@broadcast')) {
      return { removed: [] };
    }
    const destUser = jidDecode(dest)?.user;
    const meUser = jidDecode(this.creds.me?.id || '')?.user;
    const meLidUser = jidDecode(this.creds.me?.lid || '')?.user;
    if (destUser && (destUser === meUser || destUser === meLidUser)) {
      // Own-device lanes are reset deliberately, not through the watchdog.
      return { removed: [] };
    }
    const queries = new Set<string>([dest]);
    const cached = this.lidToPnCache.get(dest);
    if (cached) queries.add(cached);
    try {
      const mapped = await this.resolveLidUsers([dest], 8_000).catch(
        () => new Map<string, string>(),
      );
      for (const v of mapped.values()) queries.add(v);
    } catch {
      // The lid usync protocol can die mid-flight — device enumeration on
      // the dest + the user-part scan below still cover the records.
    }
    const users = new Set<string>();
    if (destUser) users.add(destUser);
    for (const q of queries) {
      try {
        for (const d of await this.getDeviceList([q])) {
          const dd = jidDecode(d);
          if (dd?.user) users.add(dd.user);
        }
      } catch {
        // One identity form failing must not abort the reset — session keys
        // for the other form are still matched by the user-part scan.
      }
    }
    // Session keys also cover bare account jids and stale device ids a
    // current device-list may no longer return — match on user part so no
    // record toward the peer survives.
    const removed: string[] = [];
    for (const addr of this.signalStore.sessionAddresses()) {
      const da = jidDecode(addr);
      if (da?.user && users.has(da.user) && this.signalStore.deleteSession(addr)) {
        removed.push(addr);
      }
    }
    logger.info({ dest, removed }, 'peer sessions reset');
    return { removed };
  }

  /** Ensure signal sessions exist for the given device jids. */
  private async assertSessions(jids: string[]): Promise<void> {
    const missing = jids.filter((j) => !this.signalStore.hasSession(j));
    if (!missing.length) return;

    const result = await this.query({
      tag: 'iq',
      attrs: { xmlns: 'encrypt', type: 'get', to: S_WHATSAPP_NET },
      content: [
        {
          tag: 'key',
          attrs: {},
          content: missing.map((jid) => ({ tag: 'user', attrs: { jid } })),
        },
      ],
    });
    await this.injectE2ESessions(result);
  }

  /** '#RRGGBB' / '#AARRGGBB' / number → ARGB fixed32 for status styling. */
  private static parseArgb(color: string | number): number {
    if (typeof color === 'number') {
      return color > 0 ? color : 0xffffffff + Number(color) + 1;
    }
    let hex = color.trim().replace('#', '');
    if (hex.length <= 6) {
      hex = 'FF' + hex.padStart(6, '0');
    }
    return parseInt(hex, 16);
  }

  private generateMessageId(): string {
    const data = Buffer.alloc(8 + 20 + 16);
    data.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)));
    const me = this.creds.me?.id;
    if (me) {
      const user = jidDecode(me)?.user;
      if (user) {
        data.write(user, 8);
        data.write('@c.us', 8 + user.length);
      }
    }
    crypto.randomBytes(16).copy(data, 28);
    return '3EB0' + crypto.createHash('sha256').update(data).digest('hex').toUpperCase().substring(0, 18);
  }

  private encodeWAMessage(message: Record<string, unknown>): Promise<Buffer> {
    return WaProto.encodeMessage(message).then((encoded) => {
      const pad = crypto.randomBytes(1)[0]! & 0x0f;
      const padLength = pad + 1;
      return Buffer.concat([encoded, Buffer.alloc(padLength, padLength)]);
    });
  }

  /**
   * Send a 1:1 text message — fetches devices, builds signal sessions,
   * encrypts per device, relays the stanza, and resolves on server ack.
   */
  public async sendTextMessage(
    jid: string,
    text: string,
    contextInfo?: Record<string, unknown>,
  ): Promise<{ id: string }> {
    return this.sendWAMessage(jid, { conversation: text }, 'text', contextInfo);
  }

  /**
   * Send an arbitrary proto.Message payload (text, media, contact, location)
   * to a 1:1 chat. Encrypts for every recipient device and resolves on ack.
   */
  /**
   * Attach a proto.ContextInfo (quote / forwarded flag) to the innermost
   * message-type key. Plain `conversation` texts have no contextInfo field,
   * so they are promoted to extendedTextMessage — exactly what official
   * clients send for quoted replies.
   */
  private injectContextInfo(
    message: Record<string, unknown>,
    ctx: Record<string, unknown>,
  ): Record<string, unknown> {
    if (!ctx || !Object.keys(ctx).length) return message;
    if (typeof message.conversation === 'string') {
      return {
        extendedTextMessage: { text: message.conversation, contextInfo: ctx },
      };
    }
    for (const key of Object.keys(message)) {
      if (
        /Message$/.test(key) &&
        typeof message[key] === 'object' &&
        message[key] !== null
      ) {
        return {
          ...message,
          [key]: { ...(message[key] as Record<string, unknown>), contextInfo: ctx },
        };
      }
    }
    return message;
  }

  public async sendWAMessage(
    jid: string,
    message: Record<string, unknown>,
    stanzaType?: 'text' | 'media',
    contextInfo?: Record<string, unknown>,
    sendOpts?: {
      aiLabel?: boolean;
      aiVariant?: string;
      // Extra stanza-level nodes (e.g. <meta is_status_mention/>) appended
      // after <participants> — same slot the <bot>/<biz> markers use.
      additionalNodes?: BinaryNode[];
    },
  ): Promise<{ id: string }> {
    if (!this.creds.me) {
      throw new Error('Not authenticated — pair the device first');
    }
    if (contextInfo) {
      message = this.injectContextInfo(message, contextInfo);
    }

    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');

    // Groups don't send per-device fan-out — they need the sender-key
    // (skmsg) path with an SKDM distributed to every member device.
    if (destinationJid.endsWith('@g.us')) {
      return this.sendGroupMessage(destinationJid, message, stanzaType);
    }

    const meId = this.creds.me.id;
    const meUser = jidDecode(meId)!.user;

    // enumerate devices for target + self — usync expects the bare account
    // JID; passing our own device-qualified id returns no own devices
    const meJid = jidEncode(meUser, 's.whatsapp.net');

    // LID-migrated contacts key their signal sessions under the @lid
    // identity — a PN-addressed cipher lands as "Waiting for this message".
    // Encrypt for BOTH address forms (same physical devices either way) and
    // keep the stanza `to` on the PN form, which the server always accepts.
    const meLidUser = jidDecode(this.creds.me.lid || '')?.user;
    const meLidJid = meLidUser ? jidEncode(meLidUser, 'lid') : undefined;
    let stanzaTo = destinationJid;
    // Self-chat on a LID-migrated account: `to` is the account's routing
    // identity (@lid — consistent with the participant device nodes), while
    // deviceSentMessage.destinationJid stays PN (the phone keys "Message
    // yourself" by PN). PN `to` + lid pkmsg nodes → ack 400.
    if (jidDecode(destinationJid)?.user === meUser && meLidJid) {
      stanzaTo = meLidJid;
    }
    const destUser = jidDecode(destinationJid)?.user;
    const isSelfChat = !!destUser && (destUser === meUser || destUser === meLidUser);
    const cachedCounterpart = this.lidToPnCache.get(destinationJid);
    const baseQueries = Array.from(
      new Set([
        destinationJid,
        meJid,
        ...(meLidJid ? [meLidJid] : []),
        ...(cachedCounterpart ? [cachedCounterpart] : []),
      ]),
    );
    let destCounterpart: string | undefined;
    let deviceQueryJids: string[] = [...baseQueries];
    let meRecipients: string[] = [];
    let otherRecipients: string[] = [];

    const resolveRecipients = async (): Promise<void> => {
      const queryJids = [...baseQueries];
      let lidMap: Map<string, string>;
      let baseDeviceLists: string[][];
      try {
        [lidMap, ...baseDeviceLists] = await Promise.all([
          this.resolveLidUsers([destinationJid], 2000).catch(() => new Map<string, string>()),
          ...baseQueries.map((q) => this.getDeviceList([q])),
        ]);
      } catch (e) {
        // Device enumeration died with the socket — nothing was written yet,
        // so this is a pre-send transport failure (safe to retry), not a
        // recipient-side "no devices" verdict.
        if (isTransportError(e)) (e as { preSend?: boolean }).preSend = true;
        throw e;
      }
      const deviceSet = new Set<string>();
      for (const list of baseDeviceLists) {
        for (const d of list) deviceSet.add(d);
      }
      let counterpart = lidMap.get(destinationJid);
      if (counterpart) {
        // A migrated account is addressed by its @lid form end-to-end:
        // stanza `to` AND participant jids must share one identity form,
        // mixing PN and LID in one stanza gets ack error 400. Self-chat is
        // the exception — the phone keys "Message yourself" by the PN, so
        // `to` stays PN while participant device nodes remain @lid.
        if (!destinationJid.endsWith('@lid') && jidDecode(destinationJid)?.user !== meUser) {
          stanzaTo = counterpart;
        }
        if (!baseQueries.includes(counterpart)) {
          queryJids.push(counterpart);
          try {
            for (const d of await this.getDeviceList([counterpart])) deviceSet.add(d);
          } catch (e) {
            // Only a transport failure aborts the send; one failing identity
            // form must not kill the other.
            if (isTransportError(e)) {
              (e as { preSend?: boolean }).preSend = true;
              throw e;
            }
          }
        }
      }
      const devices = [...deviceSet];
      // Fallback migration evidence: when the dedicated `lid` usync dies
      // mid-flight, the devices response itself can still reveal the migrated
      // identity — a PN query on a migrated account can answer under its @lid
      // user node, putting every non-me device in lid form. Treat that as
      // resolved: prefer lid addressing and seed the cache so later sends
      // skip the dead query entirely.
      if (!counterpart && !destinationJid.endsWith('@lid')) {
        const nonMe = devices.filter((d) => {
          const dd = jidDecode(d);
          if (!dd) return false;
          return dd.user !== meUser && dd.user !== meLidUser;
        });
        const isLidForm = (d: string) => {
          const s = d.split('@')[1] || '';
          return s === 'lid' || s === 'hosted.lid';
        };
        if (nonMe.length && nonMe.every(isLidForm)) {
          const lidUser = jidDecode(nonMe[0])!.user;
          counterpart = jidEncode(lidUser, 'lid');
          stanzaTo = counterpart;
          this.lidToPnCache.set(destinationJid, counterpart);
          this.lidToPnCache.set(counterpart, destinationJid);
        }
      }
      // Exactly one address form per account in <participants>: a stanza
      // listing the same device under BOTH its PN and LID jid is rejected
      // (ack error 400). LID-migrated accounts take the @lid form (their
      // signal sessions live there), everyone else keeps PN. A destination
      // already in @lid form IS migrated by definition — resolveLidUsers
      // returns no PN counterpart for privacy-hidden accounts, and without
      // this clause their lid-form devices all get filtered out below, so
      // the stanza goes to our own devices only and the customer receives
      // nothing while everything reports success.
      const destIsLidMigrated = !!counterpart || destinationJid.endsWith('@lid');
      const meIsLidMigrated = !!meLidUser;
      const me: string[] = [];
      const other: string[] = [];
      for (const dJid of devices) {
        const d = jidDecode(dJid)!;
        const isMe = d.user === meUser || d.user === meLidUser;
        const isLidForm = d.server === 'lid' || d.server === 'hosted.lid';
        const preferLid = isMe ? meIsLidMigrated : destIsLidMigrated;
        if (preferLid !== isLidForm) continue;
        (isMe ? me : other).push(dJid);
      }
      destCounterpart = counterpart;
      deviceQueryJids = queryJids;
      meRecipients = me;
      otherRecipients = other;
    };

    await resolveRecipients();
    // An empty device list on a healthy socket is usually a usync hiccup or a
    // stale dead-jid entry — retrying once after dropping the caches spares
    // the agent a manual retry on a contact that is perfectly reachable.
    if (!otherRecipients.length && !isSelfChat) {
      for (const q of [...baseQueries, ...(destCounterpart ? [destCounterpart] : [])]) {
        this.deadDeviceJids.delete(q);
      }
      this.deviceListCache.clear();
      await new Promise((resolve) => setTimeout(resolve, 400));
      await resolveRecipients();
      if (!otherRecipients.length) {
        logger.warn(
          {
            destinationJid,
            deviceQueryJids,
            destCounterpart,
            meRecipients,
            deadJids: [...this.deadDeviceJids.keys()].slice(0, 10),
          },
          'no reachable devices for recipient after re-query',
        );
      }
    }

    // usync does not enumerate own-account devices, so the own-device query
    // above typically returns the bare account node without the primary
    // phone. Address device :0 explicitly on EVERY send — it carries the
    // deviceSentMessage copy that makes CRM sends appear in the agent's own
    // WhatsApp app. Without it the stanza syncs only to companions (us) and
    // the primary never renders the message (2026-12-08: "الرسايل مش موجوده
    // على الواتس العادى" on a LID-migrated session).
    const selfPrimary = meLidUser
      ? jidEncode(meLidUser, 'lid', 0)
      : jidEncode(meUser, 's.whatsapp.net', 0);
    if (!meRecipients.includes(selfPrimary)) meRecipients.push(selfPrimary);

    const allRecipients = [...meRecipients, ...otherRecipients];
    if (!allRecipients.length) {
      throw new Error('No devices found for recipient');
    }
    // A stanza carrying only our own device nodes syncs the message to the
    // owner's phone but delivers NOTHING to the customer — that's the
    // phantom "sent, never arrived" case. Fail loudly instead (self-chat
    // is the only legitimate no-peer-recipient send).
    if (!otherRecipients.length && !isSelfChat) {
      throw new Error(
        `No reachable devices for recipient ${destinationJid} (queried ${deviceQueryJids.length} identity forms)`,
      );
    }

    await this.assertSessions(allRecipients);

    const meMsg = {
      deviceSentMessage: { destinationJid: stanzaTo, message },
    };

    let shouldIncludeDeviceIdentity = false;
    const encErrors: string[] = [];
    const encryptFor = async (deviceJid: string, msg: Record<string, unknown>): Promise<BinaryNode | null> => {
      try {
        const bytes = await this.encodeWAMessage(msg);
        const cipher = new SessionCipher(this.signalStore, deviceJid);
        const { type, body } = await cipher.encrypt(bytes);
        if (shouldIncludeDeviceIdentityForType(type)) shouldIncludeDeviceIdentity = true;
        return {
          tag: 'to',
          attrs: { jid: deviceJid },
          content: [{ tag: 'enc', attrs: { v: '2', type }, content: body }],
        };
      } catch (e) {
        encErrors.push(`${deviceJid}: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    };

    const meNodes = (
      await Promise.all(meRecipients.map((j) => encryptFor(j, meMsg)))
    ).filter((n): n is BinaryNode => n !== null);
    const otherNodes = (
      await Promise.all(otherRecipients.map((j) => encryptFor(j, message)))
    ).filter((n): n is BinaryNode => n !== null);

    if (encErrors.length) {
      logger.warn(
        { destinationJid, encErrors, meOk: meNodes.length, otherOk: otherNodes.length },
        'some recipient devices failed encryption',
      );
    }
    if (stanzaType === 'media' || message.audioMessage || message.imageMessage || message.documentMessage || message.videoMessage) {
      logger.info(
        { destinationJid, meRecipients, otherRecipients, meOk: meNodes.length, otherOk: otherNodes.length },
        'media send recipients',
      );
    }
    const participants = [...meNodes, ...otherNodes];
    if (!participants.length) {
      throw new Error(
        `Failed to encrypt message for recipient devices (devices=${allRecipients.length}): ${encErrors.join(' | ') || 'no recipient devices'}`,
      );
    }
    // All customer-device encrypts failing but our own succeeding leaves a
    // me-only stanza — same phantom "sent, never arrives" as an empty
    // recipient list. Fail the send so the caller marks it failed.
    if (!otherNodes.length && !isSelfChat) {
      throw new Error(
        `Failed to encrypt for any recipient device (devices=${otherRecipients.length}): ${encErrors.join(' | ') || 'all recipient enc nodes empty'}`,
      );
    }
    const msgId = this.generateMessageId();
    this.cacheSentMessage(
      msgId,
      stanzaTo,
      message,
      stanzaType ??
        (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
    );
    // Protocol stanzas must declare their kind via the `edit` attribute or
    // recipients drop/render them raw: 1 = message edit, 7 = sender revoke,
    // 8 = group-admin revoke (WhatsApp Web's editAttribute values). A plain
    // MESSAGE_EDIT stanza without edit="1" decrypts fine but the client
    // renders the protocolMessage itself as an undisplayable "couldn't load"
    // bubble instead of applying the edit.
    const protocolType = (
      message.protocolMessage as { type?: unknown } | undefined
    )?.type;
    const editAttr = protocolEditAttribute(protocolType);
    // `to` carries the routing identity (@lid for migrated accounts), so the
    // PN form rides along as peer_recipient_pn — the server needs both to
    // route a LID-addressed DM (whatsapp-web behavior for all migrated sends,
    // self-chat included).
    let peerRecipientPn: string | undefined;
    if (stanzaTo.endsWith('@lid')) {
      peerRecipientPn = destinationJid.endsWith('@lid')
        ? this.lidToPnCache.get(destinationJid) ?? undefined
        : destinationJid;
    }
    const stanza: BinaryNode = {
      tag: 'message',
      attrs: {
        id: msgId,
        to: stanzaTo,
        type:
          stanzaType ??
          (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
        ...(peerRecipientPn ? { peer_recipient_pn: peerRecipientPn } : {}),
        ...(editAttr ? { edit: editAttr } : {}),
      },
      content: [{ tag: 'participants', attrs: {}, content: participants }],
    };

    // AI badge — a <bot biz_bot='1'/> stanza node is how WhatsApp marks
    // business AI replies (the "AI ✦" label under the bubble). It MUST ride
    // with an empty <biz/> sibling — a bare <bot> without biz gets the
    // message silently dropped server-side (acked as sent, never fanned
    // out). 1:1 sends only; groups take sendGroupMessage.
    if (sendOpts?.aiLabel) {
      const privacyTs = String(Math.floor(Date.now() / 1000) - 86400 * 7);
      const bizAttrs = { actual_actors: '2', host_storage: '2', privacy_mode_ts: privacyTs };
      switch (sendOpts.aiVariant) {
        // biz carries biz_bot as its own attribute (Message-Secrets doc lists
        // biz_bot among biz attrs) — no separate <bot> node at all.
        case 'bizattr':
          (stanza.content as BinaryNode[]).push({ tag: 'biz', attrs: { ...bizAttrs, biz_bot: '1' } });
          break;
        // <bot> nested INSIDE <biz> with full biz attrs.
        case 'botchild':
          (stanza.content as BinaryNode[]).push({
            tag: 'biz',
            attrs: bizAttrs,
            content: [{ tag: 'bot', attrs: { biz_bot: '1' } }],
          });
          break;
        // bot sibling BEFORE biz (whatsapp-rust order), biz fully attributed.
        case 'botbiz':
          (stanza.content as BinaryNode[]).push({ tag: 'bot', attrs: { biz_bot: '1' } });
          (stanza.content as BinaryNode[]).push({ tag: 'biz', attrs: bizAttrs });
          break;
        // Default: the bare <bot> marker only — what the Baileys forks ship.
        default:
          (stanza.content as BinaryNode[]).push({ tag: 'bot', attrs: { biz_bot: '1' } });
      }
    }

    if (shouldIncludeDeviceIdentity && this.creds.account) {
      const account = { ...(this.creds.account as Record<string, unknown>) };
      if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
        account.accountSignatureKey = null;
      }
      (stanza.content as BinaryNode[]).push({
        tag: 'device-identity',
        attrs: {},
        content: await WaProto.encodeADVSignedDeviceIdentity(account),
      });
    }

    if (sendOpts?.additionalNodes?.length) {
      for (const node of sendOpts.additionalNodes) {
        (stanza.content as BinaryNode[]).push(node);
      }
    }

    if (isSelfChat) {
      logger.info(
        {
          msgId,
          stanzaTo,
          meJid,
          meLidJid,
          meRecipientJids: meRecipients,
          encTypes: participants.map(
            (n) => `${(n.attrs as Record<string, string>).jid}:${((getBinaryNodeChild(n, 'enc')?.attrs) || {}).type}`,
          ),
        },
        'outgoing self-chat stanza',
      );
    }

    // await the server ack for this message id
    await this.query(stanza, 25_000);
    return { id: msgId };
  }

  /**
   * Group message path — one `skmsg` ciphertext for the whole group. The
   * sender key is created on first send; its SenderKeyDistributionMessage
   * is fanned out pairwise-encrypted (`to` nodes inside <participants>) to
   * every member device that hasn't received it, in the same stanza as the
   * content — exactly how WhatsApp Web sends to groups.
   */
  private async sendGroupMessage(
    gid: string,
    message: Record<string, unknown>,
    stanzaType?: 'text' | 'media',
  ): Promise<{ id: string }> {
    if (!this.creds.me) {
      throw new Error('Not authenticated — pair the device first');
    }

    const meId = this.creds.me.id;
    const meDevice = jidDecode(meId)?.device ?? 0;
    const meLid = this.creds.me.lid;
    const meLidUser = meLid ? jidDecode(meLid)?.user : undefined;

    const meta = await this.getGroupMetadata(gid);
    const addressingMode = meta.addressingMode === 'lid' ? 'lid' : 'pn';
    // Sender-key author identity must match the `participant` form the
    // server stamps on our stanza — LID groups know us by our LID device.
    const senderIdentity =
      addressingMode === 'lid' && meLidUser
        ? jidEncode(meLidUser, 'lid', meDevice)
        : meId;

    // Member devices — own devices included so they keep a synced copy.
    // Query each member under the group's OWN addressing form: the stamped
    // `jid` can disagree with `addressing_mode` (mixed-form metadata), and a
    // member queried in the wrong form returns devices that the one-form
    // filter below drops — silently cutting them out of the SKDM fan-out so
    // they can never decrypt our messages.
    const wantLid = addressingMode === 'lid';
    const memberJids = meta.participants
      .map((p) => (wantLid ? p.lid || p.jid : p.pn || p.jid))
      .filter((j): j is string => !!j);
    const deviceJids = new Set<string>();
    // One usync <list> carries every member — the old per-member loop fired
    // a sequential query per participant (each up to the 60s query timeout)
    // and pushed first sends to big groups past the caller's HTTP timeout.
    try {
      for (const d of await this.getDeviceList(memberJids)) deviceJids.add(d);
    } catch {
      // A rejected query shouldn't kill the fan-out — degrade to per-member.
      for (const q of memberJids) {
        try {
          for (const d of await this.getDeviceList([q])) deviceJids.add(d);
        } catch { /* one bad member form must not kill the send */ }
      }
    }
    for (const q of [jidEncode(jidDecode(meId)!.user, 's.whatsapp.net'),
      ...(meLidUser ? [jidEncode(meLidUser, 'lid')] : [])]) {
      try {
        for (const d of await this.getDeviceList([q])) deviceJids.add(d);
      } catch { /* own-device enumeration is best-effort */ }
    }
    // usync never returns the primary phone for own-account queries — add
    // device :0 explicitly (correct address form for the group's mode) so
    // the SKDM copy reaches it and group sends render on the agent's own
    // WhatsApp app like every other linked-device send.
    deviceJids.add(
      wantLid && meLidUser
        ? jidEncode(meLidUser, 'lid', 0)
        : jidEncode(jidDecode(meId)!.user, 's.whatsapp.net', 0),
    );
    // One address form per stanza: LID-addressed groups only accept @lid
    // `to` jids — mixing PN forms gets nodes silently dropped.
    for (const d of [...deviceJids]) {
      const server = d.split('@')[1] || '';
      const isLidForm = server === 'lid' || server === 'hosted.lid';
      if (wantLid !== isLidForm) deviceJids.delete(d);
    }

    const encoded = await this.encodeWAMessage(message);
    const { ciphertext, skdm, state } = await this.senderKeyCipher.encryptForGroup(
      gid,
      senderIdentity,
      encoded,
    );

    // SKDM fan-out — pairwise enc for every device that never got it.
    const distributedTo = state.distributedTo || {};
    const targets = [...deviceJids].filter(
      (d) => !distributedTo[d] && !d.endsWith(':99@s.whatsapp.net'),
    );
    const participantNodes: BinaryNode[] = [];
    const distributedNow: string[] = [];
    let includeDeviceIdentity = false;
    if (targets.length) {
      const skdmBytes = await this.encodeWAMessage({
        senderKeyDistributionMessage: {
          groupId: gid,
          axolotlSenderKeyDistributionMessage: skdm,
        },
      });
      await this.assertSessions(targets);
      const encrypted = await Promise.all(
        targets.map(async (deviceJid) => {
          try {
            const cipher = new SessionCipher(this.signalStore, deviceJid);
            const { type, body } = await cipher.encrypt(skdmBytes);
            return { deviceJid, type, body };
          } catch (e) {
            logger.debug({ deviceJid, err: e }, 'skdm encrypt failed for device');
            return null;
          }
        }),
      );
      for (const item of encrypted) {
        if (!item) continue;
        if (item.type === 'pkmsg') includeDeviceIdentity = true;
        participantNodes.push({
          tag: 'to',
          attrs: { jid: item.deviceJid },
          content: [{ tag: 'enc', attrs: { v: '2', type: item.type }, content: item.body }],
        });
        distributedNow.push(item.deviceJid);
      }
    }

    const msgId = this.generateMessageId();
    this.cacheSentMessage(
      msgId,
      gid,
      message,
      stanzaType ?? (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
    );

    const content: BinaryNode[] = [];
    if (participantNodes.length) {
      content.push({ tag: 'participants', attrs: {}, content: participantNodes });
    }
    content.push({ tag: 'enc', attrs: { v: '2', type: 'skmsg' }, content: ciphertext });
    if (includeDeviceIdentity && this.creds.account) {
      const account = { ...(this.creds.account as Record<string, unknown>) };
      if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
        account.accountSignatureKey = null;
      }
      content.push({
        tag: 'device-identity',
        attrs: {},
        content: await WaProto.encodeADVSignedDeviceIdentity(account),
      });
    }

    const editAttr = protocolEditAttribute(
      (message.protocolMessage as { type?: unknown } | undefined)?.type,
    );
    const stanza: BinaryNode = {
      tag: 'message',
      attrs: {
        id: msgId,
        to: gid,
        type:
          stanzaType ??
          (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
        addressing_mode: addressingMode,
        ...(editAttr ? { edit: editAttr } : {}),
      },
      content,
    };
    logger.info(
      {
        msgId,
        gid,
        addressingMode,
        senderIdentity,
        devices: deviceJids.size,
        skdmTargets: targets.length,
        skdmNodes: participantNodes.length,
        stanza: JSON.stringify(stanza, (_k, v) =>
          Buffer.isBuffer(v) || v instanceof Uint8Array
            ? `<buf:${Buffer.from(v).length}B>`
            : v,
        ),
      },
      'outgoing group stanza',
    );
    await this.query(stanza, 25_000);
    // Mark the SKDM as delivered ONLY after the stanza is acked — marking
    // pre-send meant a timed-out/flapped send burnt the keys: those devices
    // were flagged distributed forever and could never decrypt any of our
    // future group messages (permanently blind members).
    if (distributedNow.length) {
      for (const d of distributedNow) distributedTo[d] = true;
      state.distributedTo = distributedTo;
      this.senderKeyStore.store(SenderKeyStore.name(gid, senderIdentity), state);
    }
    return { id: msgId };
  }

  /**
   * Post a Status update (story) — `to=status@broadcast`. Same sender-key
   * shape as a group send: ONE skmsg ciphertext under the status sender key,
   * plus the SenderKeyDistributionMessage fanned out pairwise in <to> nodes
   * to every audience device that hasn't received the key yet. There is no
   * server-side member list for a broadcast JID — the audience is defined by
   * which devices get the `<to>` SKDM nodes (and per-contact read receipts
   * later confirm who actually watched). `statusJidList` are account JIDs
   * (PN or LID); LID-migrated contacts only expose devices under their @lid
   * form, so each PN entry is resolved through the LID cache before the
   * usync device query.
   */
  public async sendStatusMessage(
    message: Record<string, unknown>,
    opts: {
      statusJidList: string[];
      stanzaType?: 'text' | 'media';
      // Up to 5 account jids mentioned in this status (WhatsApp's picker
      // cap — WASmaxStatusPublishPostBroadcastStatusRPC REPEATED_CHILD 1..5).
      mentions?: string[];
      // Wire privacy mode: contacts / allowlist / denylist / customlist / closefriends.
      statusSetting?: string;
      // Temporary internal A/B probe knobs used while diagnosing status fanout.
      wireTest?: {
        omitPhash?: boolean;
        omitAddressingMode?: boolean;
        omitMeta?: boolean;
        omitMediaType?: boolean;
      };
    },
  ): Promise<{ id: string }> {
    if (!this.creds.me) {
      throw new Error('Not authenticated — pair the device first');
    }

    const gid = 'status@broadcast';
    const meId = this.creds.me.id;
    const meDevice = jidDecode(meId)?.device ?? 0;
    const meLidUser = jidDecode(this.creds.me.lid || '')?.user;
    // Status senders stamp under their LID identity on migrated accounts —
    // the delivered stanza carries participant=<lid>, so the SKDM author
    // must be the LID device or recipients key the wrong sender record.
    const senderIdentity = meLidUser ? jidEncode(meLidUser, 'lid', meDevice) : meId;

    // Audience account jids → ONE canonical form each. A PN entry for a
    // migrated contact returns an EMPTY device list — its devices live under
    // @lid — and mixing PN+LID forms of the same account in one stanza gets
    // ack error 400.
    const audience = new Set<string>();
    for (const raw of opts.statusJidList) {
      const user = String(raw).split('@')[0]?.split(':')[0] ?? '';
      if (!/^\d+$/.test(user)) continue;
      const jid = raw.includes('@') ? String(raw) : jidEncode(user, 's.whatsapp.net');
      // Canonical form only: a cached PN→LID means the account migrated and
      // its devices live under @lid; the reverse (LID→PN) must NOT swap —
      // the PN form of a migrated account holds no sessions.
      const alt = jid.endsWith('@s.whatsapp.net') ? this.lidToPnCache.get(jid) : null;
      audience.add(alt || jid);
    }

    // Mentions — same canonical normalization as the audience, then unioned
    // IN: a mentioned contact must actually receive the story (the picker
    // is audience-filtered upstream, this just backstops it).
    const mentionSet = new Set<string>();
    for (const raw of (opts.mentions ?? []).slice(0, 5)) {
      const user = String(raw).split('@')[0]?.split(':')[0] ?? '';
      if (!/^\d+$/.test(user)) continue;
      const jid = raw.includes('@') ? String(raw) : jidEncode(user, 's.whatsapp.net');
      if (jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue;
      const alt = jid.endsWith('@s.whatsapp.net') ? this.lidToPnCache.get(jid) : null;
      const canonical = alt || jid;
      mentionSet.add(canonical);
      audience.add(canonical);
    }
    const mentions = [...mentionSet];
    const unresolved = [...audience].filter(
      (j) => j.endsWith('@s.whatsapp.net') && !this.lidToPnCache.has(j),
    );
    for (let i = 0; i < unresolved.length; i += 40) {
      try {
        const mapped = await this.resolveLidUsers(unresolved.slice(i, i + 40), 8_000);
        for (const [k, v] of mapped) {
          if (v && v.endsWith('@lid')) {
            audience.delete(k);
            audience.add(v);
          }
        }
      } catch { /* one failed batch just leaves PN forms */ }
    }

    // Devices for the whole audience in one chunked query; own devices join
    // so the story also renders on our other paired devices — under ONE
    // identity form (LID for migrated accounts, else PN).
    const deviceJids = new Set<string>();
    try {
      for (const d of await this.getDeviceList([...audience])) deviceJids.add(d);
    } catch { /* device-list failures degrade to own-device-only */ }
    const mePnJid = jidEncode(jidDecode(meId)!.user, 's.whatsapp.net');
    const ownAccountJid = meLidUser ? jidEncode(meLidUser, 'lid') : mePnJid;
    try {
      for (const d of await this.getDeviceList([ownAccountJid])) deviceJids.add(d);
    } catch { /* own-device enumeration is best-effort */ }
    // usync never returns the primary phone for own-account queries.
    deviceJids.add(
      meLidUser ? jidEncode(meLidUser, 'lid', 0) : jidEncode(mePnJid.split('@')[0]!, 's.whatsapp.net', 0),
    );

    const encoded = await this.encodeWAMessage(message);
    const { ciphertext, skdm, state } = await this.senderKeyCipher.encryptForGroup(
      gid,
      senderIdentity,
      encoded,
    );

    // SKDM fan-out — pairwise enc for EVERY audience device on EVERY post.
    // The <participants> section is not just key distribution — it IS the
    // fanout list the server uses to decide who receives the status at all
    // (Baileys #3277: "statusJidList is empty, so nobody will see this
    // status"). Filtering to only devices missing the key — the old
    // optimization — meant the first post after a key rotation reached
    // everyone and every later post reached almost NOBODY: zero viewer
    // receipts, nothing on the owner's own phone. Group sends may use
    // key-memory because the server fans those out by group membership;
    // statuses have no server-side roster, so there is no shortcut here.
    const distributedTo = state.distributedTo || {};
    const targets = [...deviceJids].filter(
      (d) => d !== senderIdentity && !isHostedOrVirtualDevice(d),
    );
    const participantNodes: BinaryNode[] = [];
    const distributedNow: string[] = [];
    let includeDeviceIdentity = false;
    if (targets.length) {
      const skdmBytes = await this.encodeWAMessage({
        senderKeyDistributionMessage: {
          groupId: gid,
          axolotlSenderKeyDistributionMessage: skdm,
        },
      });
      await this.assertSessions(targets);
      const encrypted = await Promise.all(
        targets.map(async (deviceJid) => {
          try {
            const cipher = new SessionCipher(this.signalStore, deviceJid);
            const { type, body } = await cipher.encrypt(skdmBytes);
            return { deviceJid, type, body };
          } catch (e) {
            logger.debug({ deviceJid, err: e }, 'status skdm encrypt failed for device');
            return null;
          }
        }),
      );
      for (const item of encrypted) {
        if (!item) continue;
        if (item.type === 'pkmsg') includeDeviceIdentity = true;
        participantNodes.push({
          tag: 'to',
          attrs: { jid: item.deviceJid },
          content: [{ tag: 'enc', attrs: { v: '2', type: item.type }, content: item.body }],
        });
        distributedNow.push(item.deviceJid);
      }
    }

    const msgId = this.generateMessageId();
    this.cacheSentMessage(
      msgId,
      gid,
      message,
      opts.stanzaType ?? (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
    );

    const content: BinaryNode[] = [];
    if (participantNodes.length) {
      content.push({ tag: 'participants', attrs: {}, content: participantNodes });
    }
    const statusSetting = ['contacts', 'allowlist', 'denylist', 'customlist', 'closefriends'].includes(
      String(opts.statusSetting || ''),
    )
      ? String(opts.statusSetting)
      : 'contacts';
    // WASmaxStatusPublishPostBroadcastStatusRPC — the status privacy mode is
    // part of the publish envelope, not just a local composer preference.
    // Without it the server can ack the broadcast but not treat it as a
    // visible status update.
    if (!opts.wireTest?.omitMeta) {
      content.push({
        tag: 'meta',
        attrs: { status_setting: statusSetting, session_scope: 'status' },
        content: mentions.length
          ? [
              {
                tag: 'mentioned_users',
                attrs: {},
                content: mentions.map((j) => ({ tag: 'to', attrs: { jid: j } })),
              },
            ]
          : undefined,
      });
    }
    const mediaType = encMediaType(message);
    content.push({
      tag: 'enc',
      attrs: {
        v: '2',
        type: 'skmsg',
        ...(mediaType && !opts.wireTest?.omitMediaType ? { mediatype: mediaType } : {}),
      },
      content: ciphertext,
    });
    if (includeDeviceIdentity && this.creds.account) {
      const account = { ...(this.creds.account as Record<string, unknown>) };
      if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
        account.accountSignatureKey = null;
      }
      content.push({
        tag: 'device-identity',
        attrs: {},
        content: await WaProto.encodeADVSignedDeviceIdentity(account),
      });
    }

    const phash = participantListHashV2(targets);
    const lidAddressed = targets.length > 0 && targets.every((d) => d.endsWith('@lid'));
    const stanza: BinaryNode = {
      tag: 'message',
      attrs: {
        id: msgId,
        to: gid,
        type:
          opts.stanzaType ??
          (message.conversation || message.extendedTextMessage ? 'text' : 'media'),
        ...(opts.wireTest?.omitPhash ? {} : { phash }),
        ...(lidAddressed && !opts.wireTest?.omitAddressingMode ? { addressing_mode: 'lid' } : {}),
      },
      content,
    };
    logger.info(
      {
        msgId,
        audience: audience.size,
        devices: deviceJids.size,
        skdmTargets: targets.length,
        senderIdentity,
        mediaType,
        phash,
        lidAddressed,
        statusSetting,
        stanzaBytes: this.encoder.encode(stanza).length,
      },
      'outgoing status stanza',
    );
    const statusAck = await this.query(stanza, 25_000);
    logger.info({ msgId, ackAttrs: statusAck.attrs }, 'status server ack');
    // Mark the SKDM delivered only after the server acked the stanza —
    // same burn-guard as group sends.
    if (distributedNow.length) {
      for (const d of distributedNow) distributedTo[d] = true;
      state.distributedTo = distributedTo;
      this.senderKeyStore.store(SenderKeyStore.name(gid, senderIdentity), state);
    }

    // Each mention target gets a personal notice — statusMentionMessage
    // wrapping protocolMessage{key→status, STATUS_MENTION_MESSAGE} under
    // <meta is_status_mention="true"/>. Failures don't undo the status.
    for (const target of mentions) {
      try {
        await this.sendWAMessage(
          target,
          {
            statusMentionMessage: {
              message: {
                protocolMessage: {
                  key: { remoteJid: 'status@broadcast', fromMe: true, id: msgId },
                  type: 'STATUS_MENTION_MESSAGE',
                },
              },
            },
          },
          'text',
          undefined,
          { additionalNodes: [{ tag: 'meta', attrs: { is_status_mention: 'true' } }] },
        );
      } catch (e) {
        logger.warn({ msgId, target, err: e }, 'status mention notice failed');
      }
    }
    return { id: msgId };
  }

  /**
   * Status media upload + broadcast — encrypts and uploads the bytes exactly
   * like a 1:1 media send, then relays the built message through
   * sendStatusMessage. Audio statuses need ptt+backgroundColor to render on
   * phones (Baileys #2633): callers pass those via `extra`.
   */
  public async sendStatusMediaMessage(
    opts: {
      type: 'image' | 'video' | 'document' | 'audio' | 'voice' | 'sticker';
      buffer: Buffer;
      mimetype?: string;
      caption?: string;
      fileName?: string;
      seconds?: number;
      waveform?: Buffer;
      backgroundColor?: string;
      font?: number;
      statusJidList: string[];
      mentions?: string[];
      statusSetting?: string;
      wireTest?: {
        omitPhash?: boolean;
        omitAddressingMode?: boolean;
        omitMeta?: boolean;
        omitMediaType?: boolean;
      };
    },
  ): Promise<{ id: string }> {
    const waType: MediaType =
      opts.type === 'voice' ? 'voice' : opts.type === 'sticker' ? 'image' : (opts.type as MediaType);
    const mediaPath =
      waType === 'voice' || waType === 'audio' ? 'audio' : opts.type === 'sticker' ? 'image' : waType;

    const enc = MediaManager.encryptMedia(opts.buffer, waType);
    let conn = await this.getMediaConn();
    let uploaded: { url: string; directPath: string };
    try {
      uploaded = await this.uploadMedia(enc.ciphertext, enc.fileEncSha256, mediaPath, conn);
    } catch {
      this.mediaConnCache = null;
      conn = await this.getMediaConn(true);
      uploaded = await this.uploadMedia(enc.ciphertext, enc.fileEncSha256, mediaPath, conn);
    }

    const base = {
      url: uploaded.url,
      directPath: uploaded.directPath,
      mediaKey: enc.mediaKey,
      mediaKeyTimestamp: Math.floor(Date.now() / 1000),
      fileSha256: enc.fileSha256,
      fileEncSha256: enc.fileEncSha256,
      fileLength: enc.fileLength,
      mimetype: opts.mimetype || 'application/octet-stream',
      ...(opts.backgroundColor ? { backgroundArgb: WaClient.parseArgb(opts.backgroundColor) } : {}),
      ...(opts.font !== undefined ? { font: opts.font } : {}),
    };

    let message: Record<string, unknown>;
    switch (opts.type) {
      case 'image':
        message = { imageMessage: { ...base, caption: opts.caption || undefined } };
        break;
      case 'video':
        message = { videoMessage: { ...base, caption: opts.caption || undefined } };
        break;
      case 'document':
        message = {
          documentMessage: {
            ...base,
            fileName: opts.fileName || 'document',
            caption: opts.caption || undefined,
          },
        };
        break;
      default: {
        let seconds = opts.seconds;
        let waveform: Buffer | undefined =
          opts.waveform && opts.waveform.length === 64 ? opts.waveform : undefined;
        try {
          if (!seconds) {
            seconds = await MediaManager.probeDurationSeconds(opts.buffer);
          }
          if (!waveform) {
            waveform = await MediaManager.computeWaveform(opts.buffer);
          }
        } catch (err) {
          logger.warn({ err }, 'status audio waveform/duration derivation failed');
        }
        message = {
          audioMessage: {
            ...base,
            ptt: opts.type === 'voice',
            seconds: seconds || undefined,
            waveform,
          },
        };
        break;
      }
    }

    return this.sendStatusMessage(message, {
      statusJidList: opts.statusJidList,
      stanzaType: 'media',
      mentions: opts.mentions,
      statusSetting: opts.statusSetting,
      wireTest: opts.wireTest,
    });
  }

  /**
   * Status like/reaction — NOT a broadcast: WhatsApp sends these as a
   * directed pairwise fan-out to the status poster's devices plus our own
   * other devices (deviceSentMessage), an empty <enc skmsg/>, and
   * <meta content_type='add_on'/>. The reaction key points at the status:
   * remoteJid=status@broadcast, participant=poster (LID form when mapped).
   */
  public async sendStatusReaction(opts: {
    posterJid: string;
    messageId: string;
    emoji: string;
  }): Promise<{ id: string }> {
    if (!this.creds.me) {
      throw new Error('Not authenticated — pair the device first');
    }
    const gid = 'status@broadcast';
    const meId = this.creds.me.id;
    const meLidUser = jidDecode(this.creds.me.lid || '')?.user;

    // Poster canonical identity — LID form when mapped. Only PN inputs get
    // remapped: an @lid input IS already canonical (swapping to its PN twin
    // queries a device-less identity for migrated accounts).
    let poster = opts.posterJid.includes('@')
      ? opts.posterJid
      : jidEncode(opts.posterJid.replace(/\D/g, ''), 's.whatsapp.net');
    if (poster.endsWith('@s.whatsapp.net')) {
      try {
        const mapped = (await this.resolveLidUsers([poster])).get(poster);
        if (mapped && mapped.endsWith('@lid')) poster = mapped;
      } catch { /* keep the passed form */ }
    }

    // Poster devices + our other devices (deviceSentMessage copy so our own
    // phone shows the like we made from the CRM).
    const deviceJids = new Set<string>();
    for (const d of await this.getDeviceList([poster]).catch(() => [] as string[])) {
      deviceJids.add(d);
    }
    const mePnJid = jidEncode(jidDecode(meId)!.user, 's.whatsapp.net');
    const ownAccountJid = meLidUser ? jidEncode(meLidUser, 'lid') : mePnJid;
    for (const d of await this.getDeviceList([ownAccountJid]).catch(() => [] as string[])) {
      deviceJids.add(d);
    }
    deviceJids.add(
      meLidUser ? jidEncode(meLidUser, 'lid', 0) : jidEncode(mePnJid.split('@')[0]!, 's.whatsapp.net', 0),
    );

    const reaction = {
      reactionMessage: {
        key: {
          remoteJid: gid,
          fromMe: false,
          id: opts.messageId,
          participant: poster,
        },
        text: opts.emoji,
        senderTimestampMs: Date.now(),
      },
    };
    const ownCopy = {
      deviceSentMessage: {
        destinationJid: gid,
        message: reaction,
      },
    };
    const posterBytes = await this.encodeWAMessage(reaction);
    const ownBytes = await this.encodeWAMessage(ownCopy);

    const meUser = jidDecode(meId)!.user;
    const allJids = [...deviceJids];
    await this.assertSessions(allJids);
    const participantNodes: BinaryNode[] = [];
    let includeDeviceIdentity = false;
    for (const deviceJid of allJids) {
      try {
        const dd = jidDecode(deviceJid);
        const isOwn = !!dd && (dd.user === meUser || (meLidUser && dd.user === meLidUser));
        const cipher = new SessionCipher(this.signalStore, deviceJid);
        const { type, body } = await cipher.encrypt(isOwn ? ownBytes : posterBytes);
        if (type === 'pkmsg') includeDeviceIdentity = true;
        participantNodes.push({
          tag: 'to',
          attrs: { jid: deviceJid },
          content: [
            {
              tag: 'enc',
              // decrypt-fail='hide' — devices that can't decrypt a status
              // add-on must not surface "waiting for this message".
              attrs: { v: '2', type, 'decrypt-fail': 'hide' },
              content: body,
            },
          ],
        });
      } catch (e) {
        logger.debug({ deviceJid, err: e }, 'status reaction encrypt failed for device');
      }
    }

    const msgId = this.generateMessageId();
    const content: BinaryNode[] = [
      { tag: 'participants', attrs: {}, content: participantNodes },
      { tag: 'enc', attrs: { v: '2', type: 'skmsg' } },
      { tag: 'meta', attrs: { content_type: 'add_on' } },
    ];
    if (includeDeviceIdentity && this.creds.account) {
      const account = { ...(this.creds.account as Record<string, unknown>) };
      if (!account.accountSignatureKey || !(account.accountSignatureKey as Buffer).length) {
        account.accountSignatureKey = null;
      }
      content.push({
        tag: 'device-identity',
        attrs: {},
        content: await WaProto.encodeADVSignedDeviceIdentity(account),
      });
    }
    const stanza: BinaryNode = {
      tag: 'message',
      attrs: { id: msgId, to: gid, type: 'text' },
      content,
    };
    await this.query(stanza, 25_000);
    return { id: msgId };
  }

  /**
   * Send a protocol message to our own account. This is how a companion asks
   * the primary phone for history syncs, app-state key shares, message
   * resends and similar peer traffic — encrypted for the primary device.
   */
  private async sendPeerProtocolMessage(
    protocolMessage: Record<string, unknown>,
  ): Promise<{ id: string }> {
    if (!this.creds.me) {
      throw new Error('Not authenticated — pair the device first');
    }

    const meId = this.creds.me.id;
    const meUser = jidDecode(meId)!.user;
    const meLid = this.creds.me.lid;
    const meLidUser = meLid ? jidDecode(meLid)?.user : undefined;

    const bytes = await this.encodeWAMessage({ protocolMessage });

    // Peer messages target the primary device (device 0) directly — the
    // server does not enumerate own-account devices via usync. LID-migrated
    // accounts may only accept the request on the LID identity, so when a
    // LID is known we address that; otherwise the PN identity.
    const targets: { user: string; server: 'lid' | 's.whatsapp.net' }[] = [];
    if (meLidUser) targets.push({ user: meLidUser, server: 'lid' });
    targets.push({ user: meUser, server: 's.whatsapp.net' });

    let lastId = '';
    let sent = false;
    for (const t of targets) {
      const primaryJid = jidEncode(t.user, t.server, 0);
      try {
        await this.assertSessions([primaryJid]);
        const cipher = new SessionCipher(this.signalStore, primaryJid);
        const { type, body } = await cipher.encrypt(bytes);

        const msgId = this.generateMessageId();
        this.cacheSentMessage(msgId, jidEncode(t.user, t.server), { protocolMessage }, 'text', true);
        await this.query(
          {
            tag: 'message',
            attrs: {
              id: msgId,
              to: jidEncode(t.user, t.server),
              type: 'text',
              category: 'peer',
              push_priority: 'high_force',
            },
            content: [
              // Peer messages carry the bare <enc> node — no <participants> wrap.
              { tag: 'enc', attrs: { v: '2', type }, content: body },
              { tag: 'meta', attrs: { appdata: 'default' } },
            ],
          },
          25_000,
        );
        lastId = msgId;
        sent = true;
        // One delivered copy is enough — LID and PN route to the same
        // primary device. Trying the second target after a success just
        // pays a doomed prekey fetch (LID-primary accounts publish no PN
        // bundle → guaranteed "No sessions" warn storm, ~830/day).
        break;
      } catch (e) {
        logger.warn({ target: primaryJid, err: e }, 'Peer data request to target failed');
      }
    }
    if (!sent) {
      throw new Error('Failed to deliver peer data request to any own identity');
    }
    return { id: lastId };
  }

  private async sendPeerDataOperation(
    pdoMessage: Record<string, unknown>,
  ): Promise<{ id: string }> {
    return this.sendPeerProtocolMessage({
      peerDataOperationRequestMessage: pdoMessage,
      type: 16, // PEER_DATA_OPERATION_REQUEST_MESSAGE
    });
  }

  /**
   * Ask the primary phone for an on-demand FULL history sync. The phone
   * streams history chunks back as history-sync notifications, which the
   * regular notification handler decodes and emits as 'history.sync'.
   */
  public async requestFullHistorySync(): Promise<{ id: string }> {
    const requestId = crypto.randomBytes(8).toString('hex').toUpperCase();
    return this.sendPeerDataOperation({
      peerDataOperationRequestType: 6, // FULL_HISTORY_SYNC_ON_DEMAND
      fullHistorySyncOnDemandRequest: {
        requestMetadata: { requestId },
        historySyncConfig: {
          fullSyncDaysLimit: 3650,
          fullSyncSizeMbLimit: 100,
          storageQuotaMb: 10240,
          inlineInitialPayloadInE2EeMsg: true,
          supportRecentSyncChunkMessageCountTuning: true,
          supportMessageAssociation: true,
          supportCagReactionsAndPolls: true,
          onDemandReady: true,
        },
      },
    });
  }

  /**
   * Ask the primary phone for the account's sticker collection —
   * SEND_RECENT_STICKER_BOOTSTRAP. The phone answers asynchronously with a
   * peerDataOperationRequestResponseMessage whose results carry full
   * stickerMessage payloads; the protocol handler downloads each webp and
   * emits 'stickers.sync' with local mediaUrls.
   */
  public async requestStickerBootstrap(): Promise<{ id: string }> {
    return this.sendPeerDataOperation({
      peerDataOperationRequestType: 1, // SEND_RECENT_STICKER_BOOTSTRAP
    });
  }

  /**
   * Ask the primary phone for an on-demand history sync of ONE chat. Works on
   * regular accounts (unlike the full-history pull) but requires anchoring to
   * an existing message key in that chat.
   */
  public async requestChatHistory(
    chatJid: string,
    oldestMsgId: string,
    oldestMsgFromMe: boolean,
    oldestMsgTimestampMs: number,
    count = 50,
  ): Promise<{ id: string }> {
    return this.sendPeerDataOperation({
      peerDataOperationRequestType: 3, // HISTORY_SYNC_ON_DEMAND
      historySyncOnDemandRequest: {
        chatJid,
        oldestMsgId,
        oldestMsgFromMe,
        oldestMsgTimestampMs,
        onDemandMsgCount: count,
      },
    });
  }

  /**
   * Ask the primary phone to resend a specific message by its key —
   * PLACEHOLDER_MESSAGE_RESEND. Works for stanzas that arrived but could not
   * be decrypted (e.g. statuses pushed before sender-key support existed).
   */
  public async requestMessageResend(
    keys: Array<{ remoteJid: string; id: string; fromMe?: boolean; participant?: string }>,
  ): Promise<{ id: string }> {
    return this.sendPeerDataOperation({
      peerDataOperationRequestType: 4, // PLACEHOLDER_MESSAGE_RESEND
      placeholderMessageResendRequest: keys.map((k) => ({
        messageKey: {
          remoteJid: k.remoteJid,
          id: k.id,
          fromMe: k.fromMe ?? false,
          ...(k.participant ? { participant: k.participant } : {}),
        },
      })),
    });
  }

  /**
   * Ask the primary phone to regenerate and resend a specific history-sync
   * chunk — e.g. INITIAL_STATUS_V3 (syncType 1) carries the status
   * conversation, so this pulls current stories without a full resync.
   */
  public async requestHistoryChunkRetry(
    syncType: number,
    chunkOrder = 0,
    regenerateChunk = true,
  ): Promise<{ id: string }> {
    return this.sendPeerDataOperation({
      peerDataOperationRequestType: 10, // HISTORY_SYNC_CHUNK_RETRY
      historySyncChunkRetryRequest: {
        syncType,
        chunkOrder,
        regenerateChunk,
      },
    });
  }

  /**
   * Check whether a phone number is registered on WhatsApp. Uses the usync
   * devices query (same call used for message routing): a registered number
   * always reports at least one device, an unregistered one reports none.
   */
  public async onWhatsApp(phone: string): Promise<{ exists: boolean | null; jid?: string }> {
    const userJid = jidEncode(phone.replace(/\D/g, ''), 's.whatsapp.net');
    try {
      const devices = await this.getDeviceList([userJid]);
      return { exists: devices.length > 0, jid: userJid };
    } catch {
      return { exists: null };
    }
  }

  /**
   * Subscribe to a contact's presence — required for WhatsApp to push their
   * typing chatstate stanzas to this device at all. WhatsApp Web does this
   * when a chat opens; subscriptions die with the socket, so callers should
   * re-fire periodically (the route layer dedupes bursts).
   *
   * Numbers NOT in our address book need a <tctoken> (trusted-contact
   * token, fetched via usync) or WA silently rejects the subscription for
   * privacy — most CRM customers are exactly that case.
   */
  public async presenceSubscribe(jid: string): Promise<void> {
    if (!this.isOpen) return;
    const to = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');
    await this.sendNode({
      tag: 'presence',
      // The id attr matters: WA drops subscribe stanzas without a stanza tag.
      attrs: { to, type: 'subscribe', id: this.generateMessageTag() },
      content: this.tcTokenCache.get(to)
        ? [{ tag: 'tctoken', attrs: {}, content: this.tcTokenCache.get(to)! }]
        : undefined,
    });
  }

  /**
   * Trusted-contact tokens — WhatsApp's consent token proving the peer knows
   * us. WA attaches them as `tctoken` attrs on incoming stanzas; attaching one
   * on presence subscribe is required for contacts whose privacy hides
   * online/typing from non-contacts — i.e. most CRM customers.
   */
  private readonly tcTokenCache = new Map<string, Buffer | null>();
  private static readonly TC_TOKEN_CACHE_MAX = 2000;
  private static readonly LID_RESOLVE_TIMEOUT_MS = 15_000;
  private static readonly LID_RESOLVE_CHUNK = 10;
  private static readonly DEVICE_LIST_TIMEOUT_MS = 15_000;
  private static readonly DEVICE_LIST_SINGLE_TIMEOUT_MS = 10_000;
  private static readonly DEVICE_LIST_CHUNK = 15;
  /** How long a timed-out device query keeps a jid out of usync batches. */
  private static readonly DEVICE_DEAD_TTL_MS = 60_000;

  /**
   * Presence updates: 'composing'/'paused' are per-chat chatstate stanzas,
   * 'available'/'unavailable' are global presence stanzas.
   */
  public async sendPresenceUpdate(
    type: 'available' | 'unavailable' | 'composing' | 'paused',
    toJid?: string,
  ): Promise<void> {
    if (!this.isOpen) return;

    if (type === 'composing' || type === 'paused') {
      if (!toJid) return;
      const jid = toJid.includes('@')
        ? toJid
        : jidEncode(toJid.replace(/\D/g, ''), 's.whatsapp.net');
      await this.sendNode({
        tag: 'chatstate',
        attrs: { to: jid },
        content: [{ tag: type, attrs: {} }],
      });
      return;
    }

    // Global presence — WhatsApp Web's exact shape: no `to`, carries the
    // pushname. With a `to` the server silently drops it, the device never
    // registers "online", and no chatstate/presence pushes reach us.
    await this.sendNode({
      tag: 'presence',
      attrs: { type, name: this.creds.me?.name || '' },
    });
  }

  /**
   * Mark messages read on WhatsApp — sends <receipt type='read'> so the
   * sender's ticks turn blue. `messageIds` are WhatsApp stanza ids; the last
   * one goes in the top-level id attr, the rest inside <list>.
   */
  public async sendReadReceipt(
    chatJid: string,
    messageIds: string[],
    participant?: string,
  ): Promise<void> {
    if (!this.isOpen || !messageIds.length) return;
    const jid = chatJid.includes('@')
      ? chatJid
      : jidEncode(chatJid.replace(/\D/g, ''), 's.whatsapp.net');
    const [last, ...rest] = [...messageIds].reverse();
    const attrs: Record<string, string> = { to: jid, id: last!, type: 'read' };
    if (participant) attrs.participant = participant;
    await this.sendNode({
      tag: 'receipt',
      attrs,
      content: rest.length
        ? [
            {
              tag: 'list',
              attrs: {},
              content: rest.map((id) => ({ tag: 'item', attrs: { id } })),
            },
          ]
        : undefined,
    });
  }

  private mediaConnCache: { auth: string; hosts: string[]; expires: number } | null = null;

  /** Fetch a media upload ticket (auth + upload hosts) from the server. */
  private async getMediaConn(forceRefresh = false): Promise<{ auth: string; hosts: string[] }> {
    if (!forceRefresh && this.mediaConnCache && this.mediaConnCache.expires > Date.now()) {
      return { auth: this.mediaConnCache.auth, hosts: this.mediaConnCache.hosts };
    }
    const res = await this.query({
      tag: 'iq',
      attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'w:m' },
      content: [{ tag: 'media_conn', attrs: {} }],
    });
    const mediaConn = getBinaryNodeChild(res, 'media_conn');
    const auth = mediaConn?.attrs?.auth;
    const hosts = getBinaryNodeChildren(mediaConn, 'host')
      .map((h) => h.attrs.hostname)
      .filter((h): h is string => !!h);
    if (!auth || !hosts.length) {
      throw new Error('media_conn query returned no auth/host');
    }
    const ttlSec = Math.min(300, Math.max(30, Number(mediaConn?.attrs?.ttl) || 240));
    this.mediaConnCache = { auth, hosts, expires: Date.now() + ttlSec * 1000 };
    return { auth, hosts };
  }

  /** Upload encrypted media bytes to a WhatsApp media host. */
  private async uploadMedia(
    ciphertext: Buffer,
    fileEncSha256: Buffer,
    mediaPath: string,
    conn: { auth: string; hosts: string[] },
  ): Promise<{ url: string; directPath: string }> {
    const token = fileEncSha256
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    let lastError: unknown;
    for (const host of conn.hosts) {
      try {
        const resp = await axios.post(
          `https://${host}/mms/${mediaPath}/${token}?auth=${encodeURIComponent(conn.auth)}&token=${token}`,
          ciphertext,
          {
            headers: {
              'Content-Type': 'application/octet-stream',
              Origin: WA_ORIGIN,
            },
            timeout: 60_000,
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
          },
        );
        const data = resp.data as { url?: string; direct_path?: string };
        if (data?.url && data?.direct_path) {
          return { url: data.url, directPath: data.direct_path };
        }
        lastError = new Error(`unexpected upload response from ${host}`);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Media upload failed on all hosts');
  }

  /**
   * Send a media message (image, video, document, audio/voice note).
   * Encrypts the bytes, uploads them to the WhatsApp media servers, then
   * relays the media message stanza through the encrypted session.
   */
  public async sendMediaMessage(
    jid: string,
    opts: {
      type: 'image' | 'video' | 'document' | 'audio' | 'voice' | 'sticker';
      buffer: Buffer;
      mimetype?: string;
      caption?: string;
      fileName?: string;
      seconds?: number;
      waveform?: Buffer;
      contextInfo?: Record<string, unknown>;
    },
  ): Promise<{ id: string }> {
    const waType: MediaType =
      opts.type === 'voice' ? 'voice' : opts.type === 'sticker' ? 'image' : (opts.type as MediaType);
    const mediaPath =
      waType === 'voice' || waType === 'audio' ? 'audio' : opts.type === 'sticker' ? 'image' : waType;

    const enc = MediaManager.encryptMedia(opts.buffer, waType);
    let conn = await this.getMediaConn();
    let uploaded: { url: string; directPath: string };
    try {
      uploaded = await this.uploadMedia(enc.ciphertext, enc.fileEncSha256, mediaPath, conn);
    } catch {
      this.mediaConnCache = null;
      conn = await this.getMediaConn(true);
      uploaded = await this.uploadMedia(enc.ciphertext, enc.fileEncSha256, mediaPath, conn);
    }

    const base = {
      url: uploaded.url,
      directPath: uploaded.directPath,
      mediaKey: enc.mediaKey,
      mediaKeyTimestamp: Math.floor(Date.now() / 1000),
      fileSha256: enc.fileSha256,
      fileEncSha256: enc.fileEncSha256,
      fileLength: enc.fileLength,
      mimetype: opts.mimetype || 'application/octet-stream',
    };

    let message: Record<string, unknown>;
    switch (opts.type) {
      case 'image':
        message = { imageMessage: { ...base, caption: opts.caption || undefined } };
        break;
      case 'video':
        message = { videoMessage: { ...base, caption: opts.caption || undefined } };
        break;
      case 'document':
        message = {
          documentMessage: {
            ...base,
            fileName: opts.fileName || 'document',
            caption: opts.caption || undefined,
          },
        };
        break;
      case 'sticker': {
        const webp = MediaManager.parseWebpInfo(opts.buffer);
        message = {
          stickerMessage: {
            ...base,
            mimetype: 'image/webp',
            width: webp?.width || undefined,
            height: webp?.height || undefined,
            isAnimated: webp?.animated || undefined,
            // Real clients always emit contextInfo on media messages — its
            // absence makes phones render the shell but never fetch media
            // (same hard-earned lesson as the audio branch below).
            contextInfo: opts.contextInfo ? undefined : {},
          },
        };
        break;
      }
      default: {
        // Modern WhatsApp clients render a ptt bubble without waveform or
        // duration as unplayable — derive both from the raw audio bytes.
        let seconds = opts.seconds;
        let waveform: Buffer | undefined =
          opts.waveform && opts.waveform.length === 64 ? opts.waveform : undefined;
        try {
          if (!seconds) {
            seconds = await MediaManager.probeDurationSeconds(opts.buffer);
          }
          if (!waveform) {
            waveform = await MediaManager.computeWaveform(opts.buffer);
          }
        } catch (err) {
          logger.warn({ err }, 'audio waveform/duration derivation failed; sending without');
        }
        message = {
          audioMessage: {
            ...base,
            ptt: opts.type === 'voice',
            // WhatsApp refuses/ptt-renders badly without a duration.
            seconds: seconds || undefined,
            waveform,
            // Real clients always emit contextInfo on media messages —
            // empty when there is no reply/forward context. Its absence
            // makes phones render the ptt shell but never fetch media.
            contextInfo: opts.contextInfo ? undefined : {},
          },
        };
        logger.info(
          {
            destinationJid: jid,
            mimetype: (message.audioMessage as Record<string, unknown>).mimetype,
            seconds: (message.audioMessage as Record<string, unknown>).seconds,
            ptt: (message.audioMessage as Record<string, unknown>).ptt,
            hasWaveform: !!(message.audioMessage as Record<string, unknown>).waveform,
            waveformLen: ((message.audioMessage as Record<string, unknown>).waveform as Buffer | undefined)?.length,
            fileLength: (message.audioMessage as Record<string, unknown>).fileLength,
            hasUrl: !!(message.audioMessage as Record<string, unknown>).url,
            hasDirectPath: !!(message.audioMessage as Record<string, unknown>).directPath,
          },
          'outgoing audioMessage fields',
        );
        break;
      }
    }

    return this.sendWAMessage(jid, message, 'text', opts.contextInfo);
  }

  /** Send a contact card (vCard) message. */
  public async sendContactMessage(
    jid: string,
    contact: { displayName: string; phone: string },
  ): Promise<{ id: string }> {
    const cleanPhone = contact.phone.replace(/\D/g, '');
    const vcard =
      'BEGIN:VCARD\n' +
      'VERSION:3.0\n' +
      `FN:${contact.displayName}\n` +
      `TEL;type=CELL;type=VOICE;waid=${cleanPhone}:+${cleanPhone}\n` +
      'END:VCARD';
    return this.sendWAMessage(
      jid,
      { contactMessage: { displayName: contact.displayName, vcard } },
      'text',
    );
  }

  /** Send a location pin message. */
  public async sendLocationMessage(
    jid: string,
    location: { latitude: number; longitude: number; name?: string; address?: string },
  ): Promise<{ id: string }> {
    return this.sendWAMessage(
      jid,
      {
        locationMessage: {
          degreesLatitude: location.latitude,
          degreesLongitude: location.longitude,
          name: location.name || undefined,
          address: location.address || undefined,
        },
      },
      'text',
    );
  }

  /** Send a reaction emoji to a message. */
  public async sendReactionMessage(
    jid: string,
    opts: {
      messageId: string;
      emoji: string;
      fromMe?: boolean;
      /** Group reactions must name the original sender in key.participant
       *  or recipients silently drop the stanza. */
      participant?: string;
    },
  ): Promise<{ id: string }> {
    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');
    const forms = [destinationJid];
    try {
      const other = (await this.resolveLidUsers([destinationJid])).get(
        destinationJid,
      );
      if (other) forms.push(other);
    } catch { /* best-effort */ }

    let lastId = { id: '' };
    for (const form of forms) {
      const message = {
        reactionMessage: {
          key: {
            remoteJid: form,
            fromMe: opts.fromMe ?? false,
            id: opts.messageId,
            ...(opts.participant ? { participant: opts.participant } : {}),
          },
          text: opts.emoji,
          senderTimestampMs: Date.now(),
        },
      };
      lastId = await this.sendWAMessage(form, message, 'text');
    }
    return lastId;
  }

  /**
   * "Delete for everyone" — sends protocolMessage{type: REVOKE} referencing
   * the original stanza key so every recipient wipes that message.
   */
  public async sendRevokeMessage(
    jid: string,
    opts: { messageId: string; fromMe?: boolean },
  ): Promise<{ id: string }> {
    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');

    // A migrated account is addressed by its @lid form end-to-end: stanza `to`
    // must share the identity form the recipient sessions live under (same
    // rule sendWAMessage applies internally — mixing PN and LID in one stanza
    // gets ack error 400).
    let stanzaTo = destinationJid;
    let counterpart: string | undefined;
    try {
      counterpart = (await this.resolveLidUsers([destinationJid])).get(
        destinationJid,
      );
      if (counterpart && !destinationJid.endsWith('@lid')) {
        stanzaTo = counterpart;
      }
    } catch { /* resolution is best-effort */ }

    // The original message may have been keyed under EITHER the PN or the LID
    // remoteJid (pre- vs post-migration) — send a revoke for every known key
    // form; a non-matching key is silently ignored by the recipient.
    const keyForms = new Set<string>([destinationJid]);
    if (counterpart) keyForms.add(counterpart);

    // Group revokes must name the original sender in key.participant (same
    // rule as group edits/reactions) — LID-mode groups stamp us under @lid.
    // Without it the recipient can't match the message and ignores the
    // revoke entirely (deletes "never arrive" in groups).
    const isGroup = destinationJid.endsWith('@g.us');
    const partForms = new Set<string>();
    if (isGroup && this.creds.me) {
      const meUser = jidDecode(this.creds.me.id)!.user;
      partForms.add(jidEncode(meUser, 's.whatsapp.net'));
      const meLidUser = jidDecode(this.creds.me.lid || '')?.user;
      if (meLidUser) partForms.add(jidEncode(meLidUser, 'lid'));
    }

    let lastId = { id: '' };
    let lastErr: unknown;
    for (const keyForm of keyForms) {
      const parts: readonly (string | undefined)[] =
        isGroup && partForms.size > 0 ? [...partForms] : [undefined];
      for (const part of parts) {
        try {
          const message = {
            protocolMessage: {
              key: {
                remoteJid: keyForm,
                fromMe: opts.fromMe ?? true,
                id: opts.messageId,
                ...(part ? { participant: part } : {}),
              },
              type: 'REVOKE',
            },
          };
          lastId = await this.sendWAMessage(stanzaTo, message, 'text');
        } catch (err) {
          lastErr = err;
        }
      }
    }
    if (!lastId.id && lastErr) throw lastErr;
    logger.info(
      { to: stanzaTo, keyForms: [...keyForms], messageId: opts.messageId },
      'revoke sent',
    );
    return lastId;
  }

  /**
   * "Edit message" — sends protocolMessage{type: MESSAGE_EDIT} carrying the
   * replacement text keyed at the original stanza id, so every device (ours
   * included) swaps the bubble content in place. Same PN/LID key-form fanout
   * as revoke: the original message may be keyed under either identity.
   */
  public async sendEditMessage(
    jid: string,
    opts: { messageId: string; text: string },
  ): Promise<{ id: string }> {
    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');

    let stanzaTo = destinationJid;
    let counterpart: string | undefined;
    try {
      counterpart = (await this.resolveLidUsers([destinationJid])).get(
        destinationJid,
      );
      if (counterpart && !destinationJid.endsWith('@lid')) {
        stanzaTo = counterpart;
      }
    } catch { /* resolution is best-effort */ }

    const keyForms = new Set<string>([destinationJid]);
    if (counterpart) keyForms.add(counterpart);

    // Group edits must name the original sender in key.participant (same
    // rule as group reactions) — LID-mode groups stamp us under our @lid.
    const isGroup = destinationJid.endsWith('@g.us');
    const partForms = new Set<string>();
    if (isGroup && this.creds.me) {
      const meUser = jidDecode(this.creds.me.id)!.user;
      partForms.add(jidEncode(meUser, 's.whatsapp.net'));
      const meLidUser = jidDecode(this.creds.me.lid || '')?.user;
      if (meLidUser) partForms.add(jidEncode(meLidUser, 'lid'));
    }

    let lastId = { id: '' };
    let lastErr: unknown;
    for (const keyForm of keyForms) {
      for (const part of isGroup ? partForms : [undefined] as const) {
        try {
          const message = {
            protocolMessage: {
              key: {
                remoteJid: keyForm,
                fromMe: true,
                id: opts.messageId,
                ...(part ? { participant: part } : {}),
              },
              type: 'MESSAGE_EDIT',
              editedMessage: { conversation: opts.text },
              timestampMs: Date.now(),
            },
          };
          lastId = await this.sendWAMessage(stanzaTo, message, 'text');
        } catch (err) {
          lastErr = err;
        }
      }
    }
    if (!lastId.id && lastErr) throw lastErr;
    logger.info(
      { to: stanzaTo, keyForms: [...keyForms], messageId: opts.messageId },
      'edit sent',
    );
    return lastId;
  }

  /**
   * "Delete for me" — writes a deleteMessageForMeAction syncd mutation to
   * regular_high (the collection Baileys/WA Web use for deletes). This is the
   * only mechanism that wipes the message on the primary phone and linked
   * devices — a plain local delete only hides it in the CRM.
   */
  public async deleteMessageForMe(
    jid: string,
    opts: {
      messageId: string;
      fromMe: boolean;
      timestamp?: number;
      deleteMedia?: boolean;
    },
  ): Promise<void> {
    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');

    // LID-migrated chats key the message under either identity form — emit a
    // mutation per known form (same rule sendRevokeMessage follows); a
    // non-matching index is silently ignored by the devices.
    const keyForms = new Set<string>([destinationJid]);
    try {
      const counterpart = (await this.resolveLidUsers([destinationJid])).get(
        destinationJid,
      );
      if (counterpart) keyForms.add(counterpart);
    } catch { /* resolution is best-effort */ }

    const ts = opts.timestamp ?? Math.floor(Date.now() / 1000);
    const mutations: OutgoingMutation[] = [...keyForms].map((keyForm) => ({
      // Wire format per WA Web: last index element is literally '0'.
      index: ['deleteMessageForMe', keyForm, opts.messageId, opts.fromMe ? '1' : '0', '0'],
      version: 3,
      value: {
        deleteMessageForMeAction: {
          deleteMedia: opts.deleteMedia ?? false,
          messageTimestamp: ts,
        },
      },
    }));
    await this.queueAppStateSend('regular_high', mutations);
    logger.info(
      { to: destinationJid, keyForms: [...keyForms], messageId: opts.messageId },
      'delete-for-me sent',
    );
  }

  /**
   * Pin / unpin a message inside a chat — proto.pinInChatMessage sent as a
   * normal stanza, exactly like WhatsApp Web's "Pin message". The duration
   * itself is a client-side concern; the stanza only carries the key.
   */
  public async sendPinMessage(
    jid: string,
    opts: {
      action: 'pin' | 'unpin';
      messageId: string;
      fromMe?: boolean;
      participant?: string;
    },
  ): Promise<{ id: string }> {
    const destinationJid = jid.includes('@')
      ? jid
      : jidEncode(jid.replace(/\D/g, ''), 's.whatsapp.net');

    // Same LID rule as sendRevokeMessage: when the chat is LID-migrated the
    // key's remoteJid must carry the @lid form — a PN key under a LID `to`
    // gets the stanza bounced (ack 479).
    let stanzaTo = destinationJid;
    try {
      const counterpart = (await this.resolveLidUsers([destinationJid])).get(
        destinationJid,
      );
      if (counterpart && !destinationJid.endsWith('@lid')) {
        stanzaTo = counterpart;
      }
    } catch { /* resolution is best-effort */ }

    // key.participant needs a FULL jid — callers pass bare `from` digits for
    // group senders; restore the server suffix before wiring it in.
    let participant: string | undefined;
    if (opts.participant) {
      const d = String(opts.participant).replace(/\D/g, '');
      participant = opts.participant.includes('@')
        ? String(opts.participant)
        : jidEncode(d, d.length >= 15 ? 'lid' : 's.whatsapp.net');
    }

    // The pinned key may be keyed under EITHER the author's PN or LID form
    // (same lesson as revokes) — try every candidate form; a non-matching
    // key is silently ignored / errors out, a matching one applies.
    const jidCandidates = new Set<string>([stanzaTo, destinationJid]);
    const participantForms: (string | undefined)[] = [participant];
    if (participant) {
      try {
        const cp = (await this.resolveLidUsers([participant])).get(participant);
        if (cp && cp !== participant) participantForms.push(cp);
      } catch { /* best effort */ }
    }

    let lastId = { id: '' };
    let lastErr: unknown;
    for (const remoteJid of jidCandidates) {
      for (const pForm of participantForms) {
        try {
          const message = {
            pinInChatMessage: {
              key: {
                remoteJid,
                fromMe: opts.fromMe ?? true,
                id: opts.messageId,
                ...(pForm ? { participant: pForm } : {}),
              },
              type: opts.action === 'unpin' ? 2 /* UNPIN_FOR_ALL */ : 1 /* PIN_FOR_ALL */,
              senderTimestampMs: Date.now(),
            },
          };
          const r = await this.sendWAMessage(stanzaTo, message, 'text');
          if (r?.id) {
            logger.info({ to: stanzaTo, remoteJid, participant: pForm, ...opts }, 'pin stanza sent');
            return r;
          }
        } catch (err) {
          lastErr = err;
        }
      }
    }
    if (!lastId.id && lastErr) throw lastErr;
    logger.info({ to: stanzaTo, ...opts }, 'pin stanza sent');
    return lastId;
  }

  // ------------------------------------------------------------------
  // Keepalive / shutdown
  // ------------------------------------------------------------------

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (!this.lastDateRecv) {
        this.lastDateRecv = Date.now();
      }
      const diff = Date.now() - this.lastDateRecv;
      if (diff > KEEP_ALIVE_INTERVAL_MS + 5000) {
        void this.end(new Error('Connection was lost'));
      } else if (this.isOpen) {
        this.query({
          tag: 'iq',
          attrs: {
            id: this.generateMessageTag(),
            to: S_WHATSAPP_NET,
            type: 'get',
            xmlns: 'w:p',
          },
          content: [{ tag: 'ping', attrs: {} }],
        }).catch(() => undefined);
      }
    }, KEEP_ALIVE_INTERVAL_MS);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  /**
   * One-time prekeys kept locally (for pkmsg decrypt of retried messages).
   * Unbounded growth livelocked the engine — see sendRetryRequest.
   */
  private static readonly MAX_STORED_RETRY_PREKEYS = 4096;
  private static readonly MAX_STORED_BULK_PREKEYS = 8192;

  /**
   * creds persistence serializes/writes a large JSON blob — signal-store
   * mutations fire it per stanza, so writes are throttled to one per
   * interval. Intermediate mutations coalesce into the next flush. The
   * interval is deliberately multi-second: even incremental serialization +
   * a 20MB write is too expensive to run sub-second, and graceful shutdown
   * always flushes the final state synchronously.
   */
  private static readonly CREDS_SAVE_INTERVAL_MS = Number(
    process.env.ENGINE_CREDS_SAVE_INTERVAL_MS || 10_000,
  );
  private credsSaveTimer: NodeJS.Timeout | null = null;

  private saveCreds(): void {
    if (this.credsSaveTimer) return;
    this.credsSaveTimer = setTimeout(() => {
      this.credsSaveTimer = null;
      this.flushSaveCreds();
    }, WaClient.CREDS_SAVE_INTERVAL_MS);
  }

  private flushSaveCreds(): void {
    if (this.credsSaveTimer) {
      clearTimeout(this.credsSaveTimer);
      this.credsSaveTimer = null;
    }
    this.opts.onCredsUpdate?.(this.creds);
    this.emit('creds.update', this.creds);
  }

  public async end(error?: Error): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.state = 'close';

    this.stopKeepAlive();
    if (this.qrTimer) {
      clearTimeout(this.qrTimer);
      this.qrTimer = null;
    }

    for (const [, q] of this.pendingQueries) {
      clearTimeout(q.timer);
      q.reject(error ?? new Error('Connection Closed'));
    }
    this.pendingQueries.clear();

    try {
      await this.transport?.disconnect(1000, 'Normal Closure');
    } catch {
      // ignore
    }
    this.transport = null;
    this.noise = null;
    this.flushSaveCreds();
    this.flushRetryRequestCounters();

    const statusCode = (error as { statusCode?: number })?.statusCode;
    const shouldReconnect =
      this.expectsRestartAfterPairing || (statusCode !== 401 && statusCode !== 403 && statusCode !== 419);

    this.emit('close', {
      reason: error?.message,
      statusCode,
      shouldReconnect,
    });
  }

  public get wasPairedRestart(): boolean {
    return this.expectsRestartAfterPairing;
  }

  public clearRestartFlag(): void {
    this.expectsRestartAfterPairing = false;
  }
}
