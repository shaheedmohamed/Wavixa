/**
 * Wavixa WhatsApp Engine - Idempotency & Deduplication Manager
 * Prevents duplicate message dispatches using unique client tokens.
 *
 * Each token carries a lifecycle: 'sending' → 'sent' (with the real WA
 * messageId) or 'failed'. A duplicate submission for a SENT token returns
 * the original messageId (the caller adopts it — no second stanza); a
 * 'sending' token is rejected as in-flight; a 'failed' token may be
 * re-acquired so a genuinely dead attempt can retry cleanly.
 */
import * as fs from 'fs';
import * as path from 'path';

export type IdempotencyState = 'sending' | 'sent' | 'failed';

export interface IdempotencyRecord {
  state: IdempotencyState;
  messageId?: string;
  expiry: number;
}

export type AcquireResult =
  | { kind: 'new' }
  | { kind: 'duplicate'; record: IdempotencyRecord };

export class IdempotencyManager {
  private cache: Map<string, IdempotencyRecord> = new Map();
  private ttlMs: number;
  private dirty = false;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(ttlMs: number = 24 * 60 * 60 * 1000) {
    this.ttlMs = ttlMs;
    this.load();
  }

  // A restart used to wipe the token map — a job retrying into a fresh
  // process could then emit a SECOND stanza for a send that already went
  // out. Persisted to data/idempotency.json (same tmp+rename pattern as
  // WaClient's sentcache) so dedupe survives restarts.
  private storeFile(): string {
    return path.join('data', 'idempotency.json');
  }

  private load(): void {
    const file = this.storeFile();
    if (!fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, IdempotencyRecord>;
      const now = Date.now();
      for (const [key, rec] of Object.entries(raw)) {
        if (rec?.expiry && rec.expiry > now) {
          // A 'sending' record orphaned by the crash is demoted to 'failed'
          // — its stanza's fate is unknown, and 'failed' lets a retry
          // re-acquire while still deduping an acked 'sent' twin.
          this.cache.set(key, { ...rec, state: rec.state === 'sent' ? 'sent' : 'failed' });
        }
      }
    } catch {
      // corrupt store is not fatal — dedupe just covers less history
    }
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 200);
    this.saveTimer.unref?.();
  }

  private save(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const file = this.storeFile();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const out: Record<string, IdempotencyRecord> = {};
      const now = Date.now();
      for (const [key, rec] of this.cache.entries()) {
        if (rec.expiry > now) out[key] = rec;
      }
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // best-effort persistence
    }
  }

  /**
   * Acquire idempotency key.
   * 'new' when the caller may proceed; 'duplicate' with the existing record
   * when a live record already covers this token. A record stuck on 'failed'
   * is flipped back to 'sending' so the retry proceeds.
   */
  public acquire(sessionId: string, clientMessageId: string): AcquireResult {
    const key = `message:${sessionId}:${clientMessageId}`;
    const now = Date.now();

    const existing = this.cache.get(key);
    if (existing && existing.expiry > now) {
      if (existing.state === 'failed') {
        existing.state = 'sending';
        existing.expiry = now + this.ttlMs;
        this.scheduleSave();
        return { kind: 'new' };
      }
      return { kind: 'duplicate', record: existing };
    }

    this.cache.set(key, { state: 'sending', expiry: now + this.ttlMs });
    this.scheduleSave();
    return { kind: 'new' };
  }

  /** Stamp the real WhatsApp messageId once the stanza was acked. */
  public markSent(sessionId: string, clientMessageId: string, messageId: string): void {
    const key = `message:${sessionId}:${clientMessageId}`;
    const rec = this.cache.get(key);
    if (rec) {
      rec.state = 'sent';
      rec.messageId = messageId;
      rec.expiry = Date.now() + this.ttlMs;
      this.scheduleSave();
    }
  }

  /** Free the token for a clean retry while keeping the record visible. */
  public markFailed(sessionId: string, clientMessageId: string): void {
    const key = `message:${sessionId}:${clientMessageId}`;
    const rec = this.cache.get(key);
    if (rec && rec.state === 'sending') {
      rec.state = 'failed';
      this.scheduleSave();
    }
  }

  public release(sessionId: string, clientMessageId: string): void {
    const key = `message:${sessionId}:${clientMessageId}`;
    if (this.cache.delete(key)) {
      this.scheduleSave();
    }
  }

  public cleanup(): void {
    const now = Date.now();
    for (const [key, rec] of this.cache.entries()) {
      if (rec.expiry <= now) {
        this.cache.delete(key);
        this.dirty = true;
      }
    }
    if (this.dirty) {
      this.save();
    }
  }
}
