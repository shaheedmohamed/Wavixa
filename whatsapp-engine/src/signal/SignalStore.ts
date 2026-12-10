import { Curve25519 } from '../crypto/Curve25519.js';
import type { IKeyPair } from '../protocol/proto/WaProto.js';
import type { WaCreds, ISignedPreKey } from '../waweb/WaCreds.js';
import { SessionRecord, type SessionRecordData, type SignalKeyPair } from './SessionTypes.js';

export const prefixKeyInPublicKey = (pubKey: Buffer): Buffer => {
  if (pubKey.length === 33) return pubKey;
  return Buffer.concat([Buffer.from([5]), pubKey]);
};

export const toSignalKeyPair = (kp: IKeyPair): SignalKeyPair => ({
  privKey: kp.private,
  pubKey: prefixKeyInPublicKey(kp.public),
});

export const generateSignalKeyPair = (): SignalKeyPair => {
  const kp = Curve25519.generateKeyPair();
  return { privKey: kp.privateKey, pubKey: prefixKeyInPublicKey(kp.publicKey) };
};

/**
 * Signal storage — backed by WaCreds for identity/prekeys plus an
 * in-memory session map persisted back into creds.signalSessions.
 */
export class SignalStore {
  private sessions = new Map<string, SessionRecord>();
  private readonly onPersist: () => void;
  // Short-lived memory grace cache for just-consumed one-time prekeys so
  // concurrent burst pkmsgs referencing the same server-cached preKeyId
  // before our reply lands don't fail with "Invalid PreKey ID".
  private readonly recentlyRemovedPreKeys = new Map<string, { pair: IKeyPair; at: number }>();
  private static readonly REMOVED_PREKEY_TTL_MS = 30 * 60 * 1000;
  private static readonly MAX_REMOVED_PREKEYS = 256;

  constructor(
    private readonly creds: WaCreds & { signalSessions?: Record<string, SessionRecordData> },
    onPersist?: () => void,
  ) {
    this.onPersist = onPersist || (() => undefined);
    if (creds.signalSessions) {
      for (const [k, v] of Object.entries(creds.signalSessions)) {
        this.sessions.set(k, SessionRecord.deserialize(v));
      }
    }
  }

  // -- identity / registration -------------------------------------------

  public getOurIdentity(): SignalKeyPair {
    return toSignalKeyPair(this.creds.signedIdentityKey);
  }

  public getOurRegistrationId(): number {
    return this.creds.registrationId;
  }

  public isTrustedIdentity(_id: string, _key: Buffer): boolean {
    // Trust-on-first-use; identity changes are handled at the WA layer.
    return true;
  }

  // -- prekeys ------------------------------------------------------------

  public loadPreKey(preKeyId: number): IKeyPair | undefined {
    const id = preKeyId.toString();
    const live = this.creds.preKeys?.[id] ?? this.creds.retryPreKeys?.[id];
    if (live) return live;
    const recent = this.recentlyRemovedPreKeys.get(id);
    if (recent && Date.now() - recent.at < SignalStore.REMOVED_PREKEY_TTL_MS) {
      return recent.pair;
    }
    if (recent) this.recentlyRemovedPreKeys.delete(id);
    return undefined;
  }

  public preKeyIdRange(): string {
    const range = (ids: string[]): string => {
      if (!ids.length) return 'none';
      let min = Infinity;
      let max = -Infinity;
      for (const id of ids) {
        const n = Number(id);
        if (n < min) min = n;
        if (n > max) max = n;
      }
      return `${min}..${max} (${ids.length})`;
    };
    return `bulk=${range(Object.keys(this.creds.preKeys || {}))} retry=${range(Object.keys(this.creds.retryPreKeys || {}))}`;
  }

  public signedPreKeyId(): number | undefined {
    return this.creds.signedPreKey?.keyId;
  }

  public removePreKey(preKeyId: number): void {
    const id = preKeyId.toString();
    let removedPair: IKeyPair | undefined;
    if (this.creds.preKeys && id in this.creds.preKeys) {
      removedPair = this.creds.preKeys[id];
      delete this.creds.preKeys[id];
      this.onPersist();
    }
    if (this.creds.retryPreKeys && id in this.creds.retryPreKeys) {
      removedPair = removedPair ?? this.creds.retryPreKeys[id];
      delete this.creds.retryPreKeys[id];
      this.onPersist();
    }
    if (removedPair) {
      this.recentlyRemovedPreKeys.set(id, { pair: removedPair, at: Date.now() });
      if (this.recentlyRemovedPreKeys.size > SignalStore.MAX_REMOVED_PREKEYS) {
        const oldest = this.recentlyRemovedPreKeys.keys().next().value;
        if (oldest !== undefined) this.recentlyRemovedPreKeys.delete(oldest);
      }
    }
  }

  public loadSignedPreKey(keyId: number): ISignedPreKey | undefined {
    if (this.creds.signedPreKey?.keyId === keyId) return this.creds.signedPreKey;
    return undefined;
  }

  // -- sessions -------------------------------------------------------------

  public loadSession(addr: string): SessionRecord | undefined {
    return this.sessions.get(addr);
  }

  public storeSession(addr: string, record: SessionRecord): void {
    record.removeOldSessions();
    this.sessions.set(addr, record);
    this.creds.signalSessions = this.creds.signalSessions || {};
    this.creds.signalSessions[addr] = record.serialize();
    this.onPersist();
  }

  public hasSession(addr: string): boolean {
    const rec = this.sessions.get(addr);
    return !!rec && rec.haveOpenSession();
  }

  /** Drop one pairwise session — the next send re-inits via initOutgoing. */
  public deleteSession(addr: string): boolean {
    const existed = this.sessions.delete(addr);
    if (this.creds.signalSessions && addr in this.creds.signalSessions) {
      delete this.creds.signalSessions[addr];
    }
    if (existed) this.onPersist();
    return existed;
  }

  /** All held session addresses — lets peer-reset scans match by user part. */
  public sessionAddresses(): string[] {
    return [...this.sessions.keys()];
  }
}
