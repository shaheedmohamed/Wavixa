import crypto from 'crypto';
import net from 'net';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import axios from 'axios';
import { logger } from '../config/Logger.js';

export type MediaType =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'voice'
  | 'history'
  | 'appstate';

export interface EncryptedMedia {
  ciphertext: Buffer;
  fileSha256: Buffer;
  fileEncSha256: Buffer;
  mediaKey: Buffer;
  fileLength: number;
}

export class MediaManager {
  private static readonly MEDIA_KEY_INFO: Record<MediaType, string> = {
    image: 'WhatsApp Image Keys',
    video: 'WhatsApp Video Keys',
    audio: 'WhatsApp Audio Keys',
    document: 'WhatsApp Document Keys',
    voice: 'WhatsApp Audio Keys',
    history: 'WhatsApp History Keys',
    // Encrypted ExternalBlobReference payloads offloaded by app-state patches.
    appstate: 'WhatsApp App State Keys',
  };

  /**
   * Encrypt raw media file bytes using WhatsApp media keys
   */
  public static encryptMedia(rawBytes: Buffer, type: MediaType): EncryptedMedia {
    const mediaKey = crypto.randomBytes(32);
    const infoStr = MediaManager.MEDIA_KEY_INFO[type];

    // Derive iv (16), cipherKey (32), macKey (32) = 112 bytes total
    const derived = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        mediaKey,
        Buffer.alloc(32),
        Buffer.from(infoStr, 'utf8'),
        112,
      ),
    );

    const iv = derived.subarray(0, 16);
    const cipherKey = derived.subarray(16, 48);
    const macKey = derived.subarray(48, 80);

    const cipher = crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
    const ciphertext = Buffer.concat([cipher.update(rawBytes), cipher.final()]);

    const macInput = Buffer.concat([iv, ciphertext]);
    const mac = crypto.createHmac('sha256', macKey).update(macInput).digest();
    const truncatedMac = mac.subarray(0, 10);

    const finalCiphertext = Buffer.concat([ciphertext, truncatedMac]);

    const fileSha256 = crypto.createHash('sha256').update(rawBytes).digest();
    const fileEncSha256 = crypto.createHash('sha256').update(finalCiphertext).digest();

    return {
      ciphertext: finalCiphertext,
      fileSha256,
      fileEncSha256,
      mediaKey,
      fileLength: rawBytes.length,
    };
  }

  /**
   * Decrypt WhatsApp encrypted media buffer
   */
  public static decryptMedia(
    encryptedBuffer: Buffer,
    mediaKey: Buffer,
    type: MediaType,
  ): Buffer {
    if (encryptedBuffer.length < 26) {
      throw new Error(`Media buffer too short: ${encryptedBuffer.length} bytes`);
    }

    const infoStr = MediaManager.MEDIA_KEY_INFO[type];
    const derived = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        mediaKey,
        Buffer.alloc(32),
        Buffer.from(infoStr, 'utf8'),
        112,
      ),
    );

    const iv = derived.subarray(0, 16);
    const cipherKey = derived.subarray(16, 48);
    const macKey = derived.subarray(48, 80);

    const ciphertext = encryptedBuffer.subarray(0, encryptedBuffer.length - 10);
    const receivedMac = encryptedBuffer.subarray(encryptedBuffer.length - 10);

    const macInput = Buffer.concat([iv, ciphertext]);
    const expectedMac = crypto.createHmac('sha256', macKey).update(macInput).digest().subarray(0, 10);

    if (!crypto.timingSafeEqual(receivedMac, expectedMac)) {
      throw new Error('Media MAC authentication failure: corrupted or tampered media file');
    }

    const decipher = crypto.createDecipheriv('aes-256-cbc', cipherKey, iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  /**
   * Anti-SSRF check: Prevents downloading media from localhost or private network ranges
   */
  public static isSafeUrl(urlString: string): boolean {
    try {
      const parsed = new URL(urlString);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }

      const hostname = parsed.hostname.toLowerCase();
      if (
        hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '0.0.0.0' ||
        hostname === '::1'
      ) {
        return false;
      }

      if (net.isIP(hostname)) {
        const parts = hostname.split('.').map(Number);
        if (parts.length === 4) {
          const [a, b] = parts;
          if (a === 10) return false; // 10.0.0.0/8
          if (a === 172 && (b ?? 0) >= 16 && (b ?? 0) <= 31) return false; // 172.16.0.0/12
          if (a === 192 && b === 168) return false; // 192.168.0.0/16
          if (a === 127) return false; // 127.0.0.0/8
          if (a === 169 && b === 254) return false; // Link-local
        }
      }

      return true;
    } catch {
      return false;
    }
  }

  /**
   * Download encrypted WhatsApp media from CDN, decrypt with mediaKey, and save to local public storage
   */
  public static async downloadAndSaveMedia(opts: {
    directPath?: string;
    url?: string;
    mediaKey: Buffer | Uint8Array;
    type: MediaType;
    mimetype?: string;
  }): Promise<string | null> {
    try {
      const candidates = [
        opts.directPath ? `https://mmg.whatsapp.net${opts.directPath}` : undefined,
        opts.url,
      ].filter((u): u is string => Boolean(u));

      let encryptedBuf: Buffer | null = null;
      let lastErr: unknown = null;
      for (const downloadUrl of candidates) {
        try {
          const resp = await axios.get(downloadUrl, {
            responseType: 'arraybuffer',
            timeout: 45000,
            maxContentLength: 100 * 1024 * 1024,
          });
          encryptedBuf = Buffer.from(resp.data);
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!encryptedBuf) {
        if (lastErr) throw lastErr;
        return null;
      }

      const mediaKeyBuf = Buffer.from(opts.mediaKey);
      const decrypted = MediaManager.decryptMedia(encryptedBuf, mediaKeyBuf, opts.type);

      let ext = 'bin';
      if (opts.type === 'image') ext = 'jpg';
      else if (opts.type === 'video') ext = 'mp4';
      else if (opts.type === 'audio' || opts.type === 'voice') ext = 'ogg';
      else if (opts.mimetype) {
        if (opts.mimetype.includes('jpeg') || opts.mimetype.includes('jpg')) ext = 'jpg';
        else if (opts.mimetype.includes('png')) ext = 'png';
        else if (opts.mimetype.includes('webp')) ext = 'webp';
        else if (opts.mimetype.includes('pdf')) ext = 'pdf';
        else if (opts.mimetype.includes('mp4')) ext = 'mp4';
        else if (opts.mimetype.includes('ogg')) ext = 'ogg';
        else if (opts.mimetype.includes('mp3')) ext = 'mp3';
      }

      const filename = `media_${crypto.createHash('sha256').update(decrypted).digest('hex').slice(0, 32)}.${ext}`;
      const storageDir = '/var/www/Wavixa/backend/public/storage/crm_media';
      if (!fs.existsSync(storageDir)) {
        fs.mkdirSync(storageDir, { recursive: true });
      }
      const filePath = path.join(storageDir, filename);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
        await fs.promises.writeFile(filePath, decrypted);
      }

      return `/storage/crm_media/${filename}`;
    } catch (err) {
      logger.warn({ err }, 'Failed to download and decrypt media');
      return null;
    }
  }

  /**
   * Persist a copy of OUTBOUND media bytes next to the inbound cache so the
   * CRM can play what it sent. The engine already serves /storage/crm_media
   * via the main backend's public dir. Returns the public path or null.
   */
  /**
   * Parse a webp sticker's dimensions + animation flag straight from the RIFF
   * chunks — WhatsApp clients size sticker bubbles from these fields, so
   * outgoing stickerMessage payloads should carry the real numbers instead of
   * a hardcoded 512x512. Supports VP8X (extended/animated), VP8 (lossy) and
   * VP8L (lossless) bitstreams; returns null for non-webp bytes.
   */
  public static parseWebpInfo(buf: Buffer): { width: number; height: number; animated: boolean } | null {
    try {
      if (buf.length < 30) return null;
      if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
      const fourcc = buf.toString('ascii', 12, 16);
      if (fourcc === 'VP8X') {
        // VP8X chunk: flags byte at offset 20 — bit 1 (0x02) = animation.
        // Canvas size minus one, 24-bit LE at offsets 24-26 / 27-29.
        const flags = buf[20]!;
        const width = (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16)) + 1;
        const height = (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16)) + 1;
        return { width, height, animated: (flags & 0x02) !== 0 };
      }
      if (fourcc === 'VP8L') {
        // Lossless: signature byte 0x2f at 20, then 14-bit width/height minus
        // one packed little-endian into the next 4 bytes.
        if (buf[20] !== 0x2f) return null;
        const bits = buf.readUInt32LE(21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        return { width, height, animated: false };
      }
      if (fourcc === 'VP8 ') {
        // Lossy: frame tag 3 bytes, then start code 9d 01 2a, then 16-bit LE
        // width/height with the low 14 bits significant.
        if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        return { width, height, animated: false };
      }
      return null;
    } catch {
      return null;
    }
  }

  public static saveLocalCopy(rawBytes: Buffer, type: string, mimetype?: string): string | null {
    try {
      let ext = 'bin';
      if (type === 'image') ext = mimetype?.includes('png') ? 'png' : 'jpg';
      else if (type === 'video') ext = 'mp4';
      else if (type === 'audio' || type === 'voice') {
        ext = mimetype?.includes('ogg') || mimetype?.includes('opus') ? 'ogg'
          : mimetype?.includes('mpeg') || mimetype?.includes('mp3') ? 'mp3'
          : mimetype?.includes('mp4') || mimetype?.includes('aac') || mimetype?.includes('m4a') ? 'm4a'
          : 'ogg';
      } else if (mimetype) {
        const tail = mimetype.split('/')[1]?.split(';')[0];
        if (tail && /^[a-z0-9]{2,5}$/i.test(tail)) ext = tail.toLowerCase();
      }
      const filename = `media_${crypto.createHash('sha256').update(rawBytes).digest('hex').slice(0, 32)}.${ext}`;
      const storageDir = '/var/www/Wavixa/backend/public/storage/crm_media';
      if (!fs.existsSync(storageDir)) {
        fs.mkdirSync(storageDir, { recursive: true });
      }
      const filePath = path.join(storageDir, filename);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
        fs.writeFileSync(filePath, rawBytes);
      }
      return `/storage/crm_media/${filename}`;
    } catch (err) {
      logger.warn({ err }, 'Failed to save outbound media copy');
      return null;
    }
  }

  /**
   * Build the 64-byte amplitude waveform WhatsApp voice notes (ptt) carry.
   * Decodes the audio to 8kHz mono PCM via ffmpeg and folds it into 64 RMS
   * buckets scaled to 0-255. Without this field modern clients render the
   * voice bubble but refuse to play it. Returns undefined on any failure —
   * callers must never let waveform generation break a send.
   */
  public static async computeWaveform(audio: Buffer): Promise<Buffer | undefined> {
    if (!audio || !audio.length) return undefined;
    return new Promise((resolve) => {
      let done = false;
      const finish = (v?: Buffer) => {
        if (!done) { done = true; resolve(v); }
      };
      const ff = spawn('ffmpeg', [
        '-v', 'error', '-i', 'pipe:0',
        '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1',
      ]);
      const timer = setTimeout(() => { try { ff.kill('SIGKILL'); } catch { /* noop */ } finish(undefined); }, 15_000);
      const chunks: Buffer[] = [];
      ff.stdout.on('data', (c: Buffer) => chunks.push(c));
      ff.on('error', () => { clearTimeout(timer); finish(undefined); });
      ff.on('close', () => {
        clearTimeout(timer);
        try {
          const pcm = Buffer.concat(chunks);
          const sampleCount = Math.floor(pcm.length / 2);
          if (sampleCount === 0) return finish(undefined);
          const BUCKETS = 64;
          const out = Buffer.alloc(BUCKETS);
          const per = Math.max(1, Math.floor(sampleCount / BUCKETS));
          let peak = 0;
          const rms: number[] = new Array(BUCKETS).fill(0);
          for (let b = 0; b < BUCKETS; b++) {
            let sum = 0, n = 0;
            const start = b * per;
            const end = Math.min(start + per, sampleCount);
            for (let i = start; i < end; i++) {
              const s = pcm.readInt16LE(i * 2);
              sum += s * s;
              n++;
            }
            const v = n ? Math.sqrt(sum / n) : 0;
            rms[b] = v;
            if (v > peak) peak = v;
          }
          if (peak <= 0) return finish(undefined);
          for (let b = 0; b < BUCKETS; b++) {
            out[b] = Math.min(255, Math.round(((rms[b] ?? 0) / peak) * 100));
          }
          finish(out);
        } catch {
          finish(undefined);
        }
      });
      ff.stdin.on('error', () => { clearTimeout(timer); finish(undefined); });
      ff.stdin.write(audio);
      ff.stdin.end();
    });
  }

  /**
   * Probe an audio/video buffer's duration in whole seconds via ffprobe
   * (stdin). WhatsApp renders audio/ptt bubbles without a duration as
   * unplayable, so sends must include `seconds`. Returns undefined when
   * ffprobe is unavailable or cannot parse the buffer.
   */
  public static async probeDurationSeconds(media: Buffer): Promise<number | undefined> {
    if (!media || !media.length) return undefined;
    // ffprobe can't parse duration from piped input for formats like ogg
    // that need seeking — write to a temp file instead.
    const tmp = path.join(
      fs.existsSync('/tmp') ? '/tmp' : '.',
      `wavixa_probe_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    );
    try {
      fs.writeFileSync(tmp, media);
    } catch {
      return undefined;
    }
    try {
      return await new Promise((resolve) => {
        let done = false;
        const finish = (v?: number) => {
          if (!done) { done = true; resolve(v); }
        };
        const fp = spawn('ffprobe', [
          '-v', 'error', '-show_entries', 'format=duration',
          '-of', 'csv=p=0', tmp,
        ]);
        const timer = setTimeout(() => { try { fp.kill('SIGKILL'); } catch { /* noop */ } finish(undefined); }, 15_000);
        let out = '';
        fp.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); });
        fp.on('error', () => { clearTimeout(timer); finish(undefined); });
        fp.on('close', () => {
          clearTimeout(timer);
          const secs = Math.round(parseFloat(out.trim()));
          finish(Number.isFinite(secs) && secs > 0 ? secs : undefined);
        });
      });
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* noop */ }
    }
  }
}
