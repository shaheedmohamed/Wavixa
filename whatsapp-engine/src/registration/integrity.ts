import crypto from 'crypto';
import { generateKeyPair, sharedKey } from 'curve25519-js';
import { REGISTRATION_PUBLIC_KEY } from '../waweb/WaConstants.js';
import type { WaCreds } from '../waweb/WaCreds.js';

/**
 * The underscore integrity parameters of the registration protocol
 * (libwhatsapp.so selector-16 map, reproduced natively):
 *
 *   _gs  — WASafe environment CSV, X25519+AES-GCM to the server key
 *   _ga  — open JSON {bi,ap,ai,mp,ae,mu} of install ages (bi AES-CBC blob)
 *   _gi  — AES-CBC JSON of install attestation (dex/lib/apk hashes, firmware)
 *   _gg  — AES-CBC Play Integrity result {code,token} (error form)
 *   gpia — AES-CBC GPI APK attestation (error form)
 *   _gp  — sha256 of the sorted requested-permission set (per-APK constant)
 *   _ge  — open JSON {"sb":false,"sv":false}
 *   aid  — b64(sha256(android_id))
 *   access_session_id — uuid v4 bytes, b64url
 *
 * The shared AES key for every encrypted blob is SHA256(ASCII(std-b64(authkey))).
 * JSON values escape '/' as '\/' before encryption, like the app's serializer.
 */

/** Per-impersonated-build constants (WhatsApp 2.26.34.81, base.apk). */
const APK_IS = 'SHWe5z0QZc3GYKOmVOE+dZlY14liwp11oZdIKIgqjo0='; // sha256(base.apk)
const APK_IST = 'MvvW5sn3vxrOvEtVBPM4gJi+eJG2cEzHjf1bO0FLWHk='; // sha256(first 10MiB)
const APK_ISB = '74341181'; // base.apk size
const APK_DH = 'U7RteaWDpcvkzxGcs3QmxJaNcJGmCESkSRoG6Mdz2/k='; // sha256(classes.dex)
const APK_ICR = 'OKD31QX+GP7GT780Psqq8xDb15k='; // sha1(signing cert)
const APK_LN = 'KMr1FDZ5Qv9UsYvUwaPmFmshuABXLq3rfxeELvAebKk='; // nativeLibraryDir fallback const
const APK_ILN = 'i7ls4vAnG2Bvmsp8NDKh7uREGcY4q8Hi4JtdCLix+Cc='; // sorted .so names hash
const APK_GP = 'uC15nUUlHWe7OftRaTqIt5A48+2CFz/yc6hjdmsZHlo='; // sorted permissions hash
const APK_FIRMWARE = 'TP1A.220624.014.A325FXXSBDXJ1'; // SM-A325F build display id
const APK_PACKAGE = 'com.whatsapp';
const APK_PATH = `/data/app/~~${crypto.randomBytes(8).toString('base64url')}/${APK_PACKAGE}-${crypto.randomBytes(8).toString('base64url')}/base.apk`;

/** sha256(ascii(std-b64(authkey))) — the shared blob key. */
export function integrityAesKey(authkey: Buffer): Buffer {
  return crypto.createHash('sha256').update(authkey.toString('base64'), 'ascii').digest();
}

/** base64.Std( IV16 || AES-256-CBC-PKCS7(plaintext) ) */
function encBlob(key: Buffer, plaintext: string): string {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, ct]).toString('base64');
}

/** The app's JSON serialization quirk: '/' escaped as '\/'. */
const slash = (json: string): string => json.replace(/\//g, '\\/');

/** X25519-ephemeral + AES-256-GCM(IV=0) envelope shared by ENC and _gs. */
export function encEnvelope(plaintext: string | Buffer): string {
  const eph = generateKeyPair(crypto.randomBytes(32));
  const shared = Buffer.from(sharedKey(eph.private, REGISTRATION_PUBLIC_KEY));
  const cipher = crypto.createCipheriv('aes-256-gcm', shared, Buffer.alloc(12));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([Buffer.from(eph.public), ct, cipher.getAuthTag()]).toString('base64url');
}

/**
 * The WASafe CSV: 19 fields — ver, 13 stat codes (clean-phone profile: only
 * /system/build.prop succeeds), XOR-obfuscated timestamps and markers.
 */
export function buildGsPlaintext(): string {
  const stat = [1010, 1011, 0, 1100, 1101, 1102, 1103, 1104, 1001, 1105, 1106, 1107, 1108];
  const now = new Date();
  const unix = Math.floor(now.getTime() / 1000);
  const usec = Math.floor(Math.random() * 1_000_000);
  const base = ((unix ^ usec) & 0xefff) + 0x1000;

  const fields: number[] = [1];
  for (let i = 0; i < 13; i++) {
    fields.push((stat[i] as number) ^ (base + i * 7));
  }
  fields.push(base);
  const rand31 = crypto.randomBytes(4).readUInt32BE(0) & 0x7fffffff;
  fields.push((rand31 ^ (base + 91)) | 0);
  const ms = Date.now();
  const lo = Math.floor(ms % 0x100000000);
  const hi = Math.floor(ms / 0x100000000);
  fields.push((lo ^ (base + 98)) | 0);
  fields.push((hi ^ (base + 105)) | 0);
  fields.push((1337 ^ (base + 112)) | 0);
  return fields.join(',');
}

/** _gs — {"em":"<b64url envelope>"} */
export function buildGs(): string {
  return `{"em":"${encEnvelope(buildGsPlaintext())}"}`;
}

/** bi — AES blob whose plaintext is the std-b64 of 32 random bytes. */
export function buildBi(key: Buffer): string {
  return encBlob(key, crypto.randomBytes(32).toString('base64'));
}

/** _ga — open JSON; ages are plausible seconds-since-install values. */
export function buildGa(bi: string): string {
  const ai = 800_000 + Math.floor(Math.random() * 900_000);
  const ap = 300_000 + Math.floor(Math.random() * 700_000);
  const ae = Math.max(0, ai - Math.floor(Math.random() * 60_000));
  return `{"bi":"${slash(bi)}","ap":${ap},"ai":${ai},"mp":false,"ae":${ae},"mu":false}`;
}

/** _gi — AES blob, 10 keys in the exact order of the native builder. */
export function buildGi(key: Buffer): string {
  const json =
    `{"_dh":"${slash(APK_DH)}","_iln":"${slash(APK_ILN)}","_isb":"${APK_ISB}",` +
    `"_ip":"${APK_PACKAGE}","did":"${APK_FIRMWARE}","_p":"${slash(APK_PATH)}",` +
    `"_ln":"${slash(APK_LN)}","_ist":"${slash(APK_IST)}","_icr":"${slash(APK_ICR)}","_is":"${slash(APK_IS)}"}`;
  return encBlob(key, json);
}

/** _gg — the Play Integrity result block; the error form a stock device
 *  without Play Integrity emits (same shape the live error cases produce). */
export function buildGg(key: Buffer): string {
  return encBlob(key, slash('{"_ic":1004,"_it":"undefined"}'));
}

/** gpia — AES blob, the 8-key APK attestation block (error form). */
export function buildGpia(key: Buffer): string {
  const json =
    `{"sizeInBytes":${APK_ISB},"packageName":"${APK_PACKAGE}","p":"${slash(APK_PATH)}",` +
    `"cert":"${slash(APK_ICR)}","sha256":"${slash(APK_IS)}","shatr":"${slash(APK_IST)}",` +
    `"code":1004,"token":"undefined"}`;
  return encBlob(key, json);
}

export const buildGp = (): string => APK_GP;
export const buildGe = (): string => '{"sb":false,"sv":false}';

/** aid — b64std(sha256(android_id)); the android_id is a persistent fake. */
export function buildAid(androidIdHex: string): string {
  return crypto.createHash('sha256').update(androidIdHex, 'utf8').digest('base64');
}

/** access_session_id — uuid v4 bytes as b64url (22 chars). */
export function buildAccessSessionId(): string {
  return Buffer.from(crypto.randomUUID().replace(/-/g, ''), 'hex').toString('base64url');
}

/**
 * The values that must stay IDENTICAL between /v2/code and /v2/register of
 * one registration — computed once, cached on the registration object.
 */
export interface IntegrityCache {
  aid: string;
  accessSessionId: string;
  bi: string;
  ga: string;
  gi: string;
}

export function getIntegrityCache(creds: WaCreds): IntegrityCache {
  const reg = creds.registration as Record<string, unknown> | undefined;
  const cached = reg?.integrityCache as IntegrityCache | undefined;
  if (cached) {
    return cached;
  }
  const key = integrityAesKey(Buffer.from(creds.noiseKey.public));
  const androidId = crypto.randomBytes(8).toString('hex');
  const bi = buildBi(key);
  const cache: IntegrityCache = {
    aid: buildAid(androidId),
    accessSessionId: buildAccessSessionId(),
    bi,
    ga: buildGa(bi),
    gi: buildGi(key),
  };
  if (reg) {
    reg.integrityCache = cache;
  }
  return cache;
}

/** Fresh-per-request values. */
export function getIntegrityFresh(creds: WaCreds): { gs: string; gg: string; gpia: string } {
  const key = integrityAesKey(Buffer.from(creds.noiseKey.public));
  return { gs: buildGs(), gg: buildGg(key), gpia: buildGpia(key) };
}
