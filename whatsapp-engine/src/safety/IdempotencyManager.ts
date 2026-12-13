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

  constructor(ttlMs: number = 24 * 60 * 60 * 1000) {
    this.ttlMs = ttlMs;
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
        return { kind: 'new' };
      }
      return { kind: 'duplicate', record: existing };
    }

    this.cache.set(key, { state: 'sending', expiry: now + this.ttlMs });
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
    }
  }

  /** Free the token for a clean retry while keeping the record visible. */
  public markFailed(sessionId: string, clientMessageId: string): void {
    const key = `message:${sessionId}:${clientMessageId}`;
    const rec = this.cache.get(key);
    if (rec && rec.state === 'sending') {
      rec.state = 'failed';
    }
  }

  public release(sessionId: string, clientMessageId: string): void {
    const key = `message:${sessionId}:${clientMessageId}`;
    this.cache.delete(key);
  }

  public cleanup(): void {
    const now = Date.now();
    for (const [key, rec] of this.cache.entries()) {
      if (rec.expiry <= now) {
        this.cache.delete(key);
      }
    }
  }
}
