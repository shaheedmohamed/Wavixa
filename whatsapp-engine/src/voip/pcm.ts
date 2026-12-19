/**
 * PCM helpers for the call-audio WebSocket bridge.
 *
 * Wire format (unchanged from the legacy Puppeteer call bridge, so mobile and
 * web clients need no audio-path changes):
 *   binary frame [0x01 | PCM16LE mono @16 kHz] in both directions.
 *
 * The zapo voip media plane works in Float32 mono @16 kHz (MLow codec rate),
 * so conversion is a straight rescale — no resampling anywhere on the path.
 */

/** Float32 (-1..1) → PCM16LE bytes. */
export function float32ToPcm16(pcm: Float32Array): Buffer {
  const out = Buffer.allocUnsafe(pcm.length * 2);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    out.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  return out;
}

/** PCM16LE bytes → Float32 (-1..1). */
export function pcm16ToFloat32(buf: Buffer | Uint8Array): Float32Array {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = Math.floor(b.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = b.readInt16LE(i * 2);
    out[i] = v / (v < 0 ? 0x8000 : 0x7fff);
  }
  return out;
}

/** Wrap PCM16 bytes in the wire frame: [0x01 | pcm]. */
export function encodeAudioFrame(pcm16: Buffer): Buffer {
  return Buffer.concat([Buffer.from([1]), pcm16]);
}

/** Unwrap a wire frame; returns null for non-audio or malformed frames. */
export function decodeAudioFrame(frame: Buffer | Uint8Array): Buffer | null {
  if (!frame || frame.byteLength < 3) return null;
  if (frame[0] !== 1) return null;
  return Buffer.from(frame.buffer, frame.byteOffset + 1, frame.byteLength - 1);
}
