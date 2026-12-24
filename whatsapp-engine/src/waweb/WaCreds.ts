import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Curve25519 } from '../crypto/Curve25519.js';
import { Signature } from '../crypto/Signature.js';
import type { IKeyPair } from '../protocol/proto/WaProto.js';

export interface ISignedPreKey {
  keyId: number;
  keyPair: IKeyPair;
  signature: Buffer;
}

export interface SignalIdentity {
  identifier: { name: string; deviceId: number };
  identifierKey: Buffer;
}

export interface WaCreds {
  noiseKey: IKeyPair;
  pairingEphemeralKeyPair: IKeyPair;
  signedIdentityKey: IKeyPair;
  signedPreKey: ISignedPreKey;
  registrationId: number;
  advSecretKey: string; // base64
  nextPreKeyId: number;
  firstUnuploadedPreKeyId: number;
  accountSigKey?: Buffer;
  account?: unknown;
  me?: { id: string; name?: string; lid?: string };
  signalIdentities?: SignalIdentity[];
  platform?: string;
  routingInfo?: Buffer;
  pairingCode?: string;
  registered?: boolean;
  /** Uploaded one-time pre-keys, keyed by preKeyId — needed to accept inbound sessions.
   *  NEVER evict: a peer can hold a fetched server bundle for weeks. */
  preKeys?: Record<string, IKeyPair>;
  /** Pre-keys issued inside retry receipts — valid only for the peer's
   *  immediate resend, so bounded to the newest few hundred. */
  retryPreKeys?: Record<string, IKeyPair>;
  /** Last time we pushed a key bundle to the server — a missing/stale stamp
   *  means the served pool may predate this creds generation. */
  lastPreKeyUploadAt?: number;
  lastAccountSyncTimestamp?: number;
  myAppStateKeyId?: string;
  /** App-state sync keys pushed by the primary — keyId (base64) → keyData (base64). */
  appStateKeys?: Record<string, string>;
  /**
   * Per-collection syncd integrity state — version + LtHash (base64).
   * Persisted so resyncs fetch deltas instead of replaying history, and so
   * outgoing patches chain on the server's state. The indexMac→valueMac
   * map stays in memory; misses only cost a 409+full-resync retry.
   */
  appStateCollections?: Record<string, { version: number; hash: string }>;
  /** Signal double-ratchet session records, keyed by remote jid */
  signalSessions?: Record<string, unknown>;
  /** Sender-key (group/broadcast) ratchet state, keyed "groupJid::authorJid" */
  signalSenderKeys?: Record<string, unknown>;

  // --- Primary-device (hosted account) fields -------------------------------
  /** When true this creds set belongs to a PRIMARY device — registered via
   *  the v.whatsapp.net/v2 API and connecting on the mobile TCP endpoint
   *  instead of the companion websocket. */
  mobile?: boolean;
  /** Stable UUIDs minted at registration — the account's device identity. */
  phoneId?: string;
  deviceId?: string;
  /** Random blobs sent during registration (base64-URL-hex encoded on wire). */
  identityId?: Buffer;
  backupToken?: Buffer;
  /** The number + network params the account was registered under — reused
   *  for the mobile ClientPayload's mcc/mnc and for re-registration. */
  registration?: {
    phoneNumber?: string;
    phoneNumberCountryCode: string;
    phoneNumberNationalNumber: string;
    phoneNumberMobileCountryCode: string;
    phoneNumberMobileNetworkCode: string;
    method?: 'sms' | 'voice';
  };
}

export const generateRegistrationId = (): number =>
  Uint16Array.from(crypto.randomBytes(2))[0]! & 16383;

/** Convert our internal {privateKey, publicKey} pair to the WA {private, public} shape. */
export const toWaKeyPair = (kp: { privateKey: Buffer; publicKey: Buffer }): IKeyPair => ({
  private: kp.privateKey,
  public: kp.publicKey,
});

export const generateWaKeyPair = (): IKeyPair => toWaKeyPair(Curve25519.generateKeyPair());

export const signedKeyPair = (identityKeyPair: IKeyPair, keyId: number): ISignedPreKey => {
  const preKey = generateWaKeyPair();
  const pubKey = Signature.prefixedPubKey(preKey.public);
  const signature = Signature.sign(identityKeyPair.private, pubKey);
  return { keyPair: preKey, signature, keyId };
};

export const initAuthCreds = (): WaCreds => {
  const identityKey = generateWaKeyPair();
  return {
    noiseKey: generateWaKeyPair(),
    pairingEphemeralKeyPair: generateWaKeyPair(),
    signedIdentityKey: identityKey,
    signedPreKey: signedKeyPair(identityKey, 1),
    registrationId: generateRegistrationId(),
    advSecretKey: crypto.randomBytes(32).toString('base64'),
    nextPreKeyId: 1,
    firstUnuploadedPreKeyId: 1,
    signalIdentities: [],
  };
};

/**
 * Fresh credentials for a hosted PRIMARY device — same key material as a
 * companion, plus the stable device UUIDs and random blobs the registration
 * API requires (fdid/expid/id/backup_token). `mobile` marks the account as
 * primary so WaClient picks the TCP transport + mobile ClientPayload.
 */
export const initAuthCredsForMobile = (registration: WaCreds['registration']): WaCreds => ({
  ...initAuthCreds(),
  mobile: true,
  phoneId: crypto.randomUUID(),
  // expid is a 16-byte value base64url-encoded — the registration endpoint
  // rejects plain UUID strings as bad_param/bad_format.
  deviceId: Buffer.from(crypto.randomUUID().replace(/-/g, ''), 'hex').toString('base64url'),
  identityId: crypto.randomBytes(20),
  backupToken: crypto.randomBytes(20),
  registration,
});

/** JSON (de)serialization that round-trips Buffers — mirrors BufferJSON. */
export const BufferJSON = {
  replacer: (_k: string, value: unknown): unknown => {
    if (
      Buffer.isBuffer(value) ||
      value instanceof Uint8Array ||
      (value as { type?: string })?.type === 'Buffer'
    ) {
      return {
        type: 'Buffer',
        data: Buffer.from((value as { data?: number[] })?.data || (value as Buffer)).toString(
          'base64',
        ),
      };
    }
    return value;
  },

  reviver: (_k: string, value: unknown): unknown => {
    const v = value as { type?: string; data?: string } | null;
    if (typeof v === 'object' && v !== null && v.type === 'Buffer' && typeof v.data === 'string') {
      return Buffer.from(v.data, 'base64');
    }
    return value;
  },
};

/**
 * File-backed credential store — one JSON file per session,
 * written with 0600 permissions inside the engine data dir.
 */
export class FileCredsStore {
  private readonly dir: string;
  private readonly writeChains = new Map<string, Promise<void>>();
  private readonly pendingSnapshots = new Map<string, string>();
  /** Per-entry serialized fragments for the huge copy-on-write Signal maps. */
  private readonly serializationCache = new Map<
    string,
    Map<string, { source: unknown; json: string }>
  >();

  constructor(baseDir?: string) {
    this.dir =
      baseDir ||
      path.resolve(process.env.ENGINE_DATA_DIR || path.join(process.cwd(), 'data'), 'creds');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  /**
   * Serialize creds without reserializing every untouched Signal session.
   *
   * `signalSessions` can hold tens of MB across hundreds of peers; a naive
   * JSON.stringify of the whole creds object takes seconds and blocks the
   * WhatsApp event loop. Entries in those two maps are copy-on-write (a
   * mutation is always committed by replacing that entry object), so their
   * serialized fragments can be reused by object identity. All other fields
   * are small enough to serialize normally. The output is byte-for-byte the
   * same shape as JSON.stringify(creds, BufferJSON.replacer).
   */
  private serializeCreds(sessionId: string, creds: WaCreds): string {
    const previous = this.serializationCache.get(sessionId) || new Map();
    const next = new Map<string, { source: unknown; json: string }>();
    const parts: string[] = [];
    const incrementalMaps = new Set(['signalSessions', 'signalSenderKeys']);

    for (const [key, value] of Object.entries(creds as unknown as Record<string, unknown>)) {
      if (value === undefined) continue;
      let encoded: string | undefined;
      if (incrementalMaps.has(key) && value && typeof value === 'object' && !Buffer.isBuffer(value)) {
        const inner: string[] = [];
        for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
          if (entryValue === undefined) continue;
          const cacheKey = `${key}\n${entryKey}`;
          const cached = previous.get(cacheKey);
          const entryJson =
            cached && cached.source === entryValue
              ? cached.json
              : JSON.stringify(entryValue, BufferJSON.replacer);
          if (entryJson === undefined) continue;
          next.set(cacheKey, { source: entryValue, json: entryJson });
          inner.push(`${JSON.stringify(entryKey)}:${entryJson}`);
        }
        encoded = `{${inner.join(',')}}`;
      } else {
        encoded = JSON.stringify(value, BufferJSON.replacer);
      }
      if (encoded === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${encoded}`);
    }

    this.serializationCache.set(sessionId, next);
    return `{${parts.join(',')}}`;
  }

  private fileFor(sessionId: string): string {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dir, `${safe}.json`);
  }

  public load(sessionId: string): WaCreds | null {
    const file = this.fileFor(sessionId);
    if (!fs.existsSync(file)) {
      return null;
    }
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw, BufferJSON.reviver) as WaCreds;
  }

  public save(sessionId: string, creds: WaCreds): void {
    const json = this.serializeCreds(sessionId, creds);
    const queued = this.pendingSnapshots.has(sessionId);
    this.pendingSnapshots.set(sessionId, json);
    if (queued) return;

    const prev = this.writeChains.get(sessionId) || Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const latest = this.pendingSnapshots.get(sessionId);
        this.pendingSnapshots.delete(sessionId);
        if (!latest) return;
        const file = this.fileFor(sessionId);
        const tmp = `${file}.tmp`;
        await fs.promises.writeFile(tmp, latest, { mode: 0o600 });
        await fs.promises.rename(tmp, file);
      });
    this.writeChains.set(sessionId, next);
  }

  public saveSync(sessionId: string, creds: WaCreds): void {
    this.pendingSnapshots.delete(sessionId);
    const file = this.fileFor(sessionId);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, this.serializeCreds(sessionId, creds), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  public delete(sessionId: string): void {
    // Drop any queued write first — a pending snapshot flushing after the
    // unlink would silently resurrect the credentials we just removed.
    this.pendingSnapshots.delete(sessionId);
    this.serializationCache.delete(sessionId);
    const file = this.fileFor(sessionId);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }

  /** List session ids whose stored credentials belong to a paired account. */
  public listPaired(): string[] {
    if (!fs.existsSync(this.dir)) return [];
    const ids: string[] = [];
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const creds = JSON.parse(
          fs.readFileSync(path.join(this.dir, f), 'utf8'),
          BufferJSON.reviver,
        ) as WaCreds;
        if (creds?.me?.id) {
          ids.push(f.slice(0, -5));
        }
      } catch {
        // skip unreadable creds
      }
    }
    return ids;
  }
}
