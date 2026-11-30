import axios from 'axios';
import crypto from 'crypto';
import {
  MOBILE_REGISTRATION_ENDPOINT,
  REG_TOKEN_MAC_KEY_B64,
  REG_TOKEN_CERT_DER_B64,
  REG_ANDROID_DEX_MD5_HEX,
  REG_ANDROID_USERAGENT,
} from '../waweb/WaConstants.js';
import { PHONE_NUMBER_MCC } from './phonenumber-mcc.js';
import {
  buildGs,
  buildGp,
  buildGe,
  getIntegrityCache,
  getIntegrityFresh,
  encEnvelope,
} from './integrity.js';
import type { WaCreds } from '../waweb/WaCreds.js';
import { logger } from '../config/Logger.js';

/**
 * Native implementation of the WhatsApp account-registration API — the same
 * HTTPS calls the phone app makes when a number signs up:
 *
 *   POST /v2/code     → trigger the OTP (sms | voice)
 *   POST /v2/register → redeem the OTP, returns the account login
 *   POST /v2/exist    → is this number already on WhatsApp?
 *
 * Wire format (reversed from WhatsApp Android 2.26.x): the parameters are sent
 * twice — percent-encoded in the URL query AND AES-256-GCM-encrypted inside the
 * `ENC` body envelope (ephemeral X25519 against REGISTRATION_PUBLIC_KEY,
 * zero IV, no KDF). The `H`/`Authorization` keystore-attestation pair is
 * absent on attestation-off paths (emulator/stock-without-Play-Integrity
 * profile, matching the error-form integrity blocks we send).
 */

type Registration = NonNullable<WaCreds['registration']>;

export interface ParsedPhone {
  /** E.164 digits without '+' */
  phoneNumber: string;
  countryCode: string;
  nationalNumber: string;
  /** mobile country code derived from the country calling code */
  mcc: string;
}

export interface RegisterResponse {
  login?: string;
  status?: string;
  reason?: string;
  [key: string]: unknown;
}

/** RFC3986 unreserved chars pass through, everything else → %XX UPPERCASE
 *  (the app's HSJ.A00 byte-value encoding). */
const urlencode = (str: string): string =>
  str.replace(/-/g, '%2d').replace(/_/g, '%5f').replace(/~/g, '%7e');

const convertBufferToUrlHex = (buffer: Buffer): string => {
  let id = '';
  for (const x of buffer) {
    id += `%${x.toString(16).padStart(2, '0')}`;
  }
  return id;
};

const REG_MAC_KEY = Buffer.from(REG_TOKEN_MAC_KEY_B64, 'base64');
const REG_CERT_DER = Buffer.from(REG_TOKEN_CERT_DER_B64, 'base64');
const REG_DEX_MD5 = Buffer.from(REG_ANDROID_DEX_MD5_HEX, 'hex');

/**
 * The anti-fraud token: b64std( HMAC-SHA1( macKey, certDER || md5dex || in ) ).
 * Deterministic per number — recomputed on every /v2/code call like the app.
 */
export function registrationToken(nationalNumber: string): string {
  return crypto
    .createHmac('sha1', REG_MAC_KEY)
    .update(Buffer.concat([REG_CERT_DER, REG_DEX_MD5, Buffer.from(nationalNumber, 'utf8')]))
    .digest('base64');
}

/**
 * Split an international phone number ("2010xxxxxxx" or "+20 10x...") into
 * country-code / national-number using the longest matching calling code.
 */
export function parsePhoneNumber(phone: string): ParsedPhone {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (!digits) {
    throw new Error('Invalid phone number');
  }
  for (const len of [3, 2, 1]) {
    const cc = digits.slice(0, len);
    if (PHONE_NUMBER_MCC[cc] !== undefined) {
      return {
        phoneNumber: digits,
        countryCode: cc,
        nationalNumber: digits.slice(len),
        mcc: String(PHONE_NUMBER_MCC[cc]),
      };
    }
  }
  return {
    phoneNumber: digits,
    countryCode: digits.slice(0, 1),
    nationalNumber: digits.slice(1),
    mcc: '000',
  };
}

export function buildRegistration(phone: string, opts: {
  mcc?: string;
  mnc?: string;
  method?: 'sms' | 'voice';
} = {}): { parsed: ParsedPhone; registration: Registration } {
  const parsed = parsePhoneNumber(phone);
  return {
    parsed,
    registration: {
      phoneNumber: parsed.phoneNumber,
      phoneNumberCountryCode: parsed.countryCode,
      phoneNumberNationalNumber: parsed.nationalNumber,
      phoneNumberMobileCountryCode: String(opts.mcc || parsed.mcc || '000').padStart(3, '0'),
      phoneNumberMobileNetworkCode: String(opts.mnc || '001').padStart(3, '0'),
      method: opts.method || 'sms',
    },
  };
}

/** Identity material common to all registration requests. */
function ident(creds: WaCreds, registration: Registration) {
  const eRegid = Buffer.alloc(4);
  eRegid.writeInt32BE(creds.registrationId);
  const nn = registration.phoneNumberNationalNumber.replace(/[/-\s)(]/g, '').trim();
  const cc = registration.phoneNumberCountryCode.replace('+', '').trim();
  return {
    nn,
    cc,
    mcc: String(registration.phoneNumberMobileCountryCode).padStart(3, '0'),
    mnc: String(registration.phoneNumberMobileNetworkCode || '001').padStart(3, '0'),
    id: convertBufferToUrlHex(creds.identityId || crypto.randomBytes(20)),
    backupToken: convertBufferToUrlHex(creds.backupToken || crypto.randomBytes(20)),
    eIdent: Buffer.from(creds.signedIdentityKey.public).toString('base64url'),
    eSkeySig: Buffer.from(creds.signedPreKey.signature).toString('base64url'),
    eSkeyVal: Buffer.from(creds.signedPreKey.keyPair.public).toString('base64url'),
    eRegid: eRegid.toString('base64url'),
    authkey: Buffer.from(creds.noiseKey.public).toString('base64url'),
    fdid: creds.phoneId || '',
    expid: creds.deviceId || '',
  };
}

/** /v2/code — the exact live-wire order (50 params, attestation-off profile). */
function codeParams(creds: WaCreds, registration: Registration): [string, string][] {
  const I = ident(creds, registration);
  const cached = getIntegrityCache(creds);
  const fresh = getIntegrityFresh(creds);
  return [
    ['method', registration.method || 'sms'],
    ['backup_token', I.backupToken],
    ['_gs', encodeURIComponent(fresh.gs)],
    ['sim_mnc', '000'],
    ['id', I.id],
    ['mnc', I.mnc],
    ['_gg', encodeURIComponent(fresh.gg)],
    ['network_radio_type', '1'],
    ['lg', 'en'],
    ['rc', '0'],
    ['pid', String(20000 + Math.floor(Math.random() * 12000))],
    ['_ge', encodeURIComponent(buildGe())],
    ['cellular_strength', '5'],
    ['gpia', encodeURIComponent(fresh.gpia)],
    ['hasinrc', '1'],
    ['aid', encodeURIComponent(cached.aid)],
    ['mcc', I.mcc],
    ['_gp', encodeURIComponent(buildGp())],
    ['hasav', '2'],
    ['device_ram', '3%2C56'],
    ['db', '1'],
    ['sim_type', '0'],
    ['prefer_sms_over_flash', 'false'],
    ['access_session_id', cached.accessSessionId],
    ['sim_mcc', '000'],
    ['roaming_type', '0'],
    ['mistyped', '7'],
    ['airplane_mode_type', '0'],
    ['e_ident', I.eIdent],
    ['e_skey_sig', I.eSkeySig],
    ['entrypoint', 'suma'],
    ['token', encodeURIComponent(registrationToken(I.nn))],
    ['in', I.nn],
    ['expid', I.expid],
    ['simnum', '0'],
    ['cc', I.cc],
    ['education_screen_displayed', 'false'],
    ['e_skey_val', I.eSkeyVal],
    ['authkey', I.authkey],
    ['e_keytype', 'BQ'],
    ['e_regid', I.eRegid],
    ['client_metrics', encodeURIComponent('{"attempts":0}')],
    ['_gi', encodeURIComponent(cached.gi)],
    ['e_skey_id', 'AAAA'],
    ['feo2_query_status', 'client_capabilities_cached'],
    ['reason', ''],
    ['fdid', I.fdid],
    ['recaptcha', encodeURIComponent('{"stage":"ABPROP_DISABLED"}')],
    ['_ga', encodeURIComponent(cached.ga)],
    ['lc', 'GB'],
  ];
}

/** /v2/register — the exact live-wire order (49 params). */
function registerParams(creds: WaCreds, registration: Registration, code: string): [string, string][] {
  const I = ident(creds, registration);
  const cached = getIntegrityCache(creds);
  const fresh = getIntegrityFresh(creds);
  return [
    ['code', code.replace(/[-\s]/g, '')],
    ['backup_token', I.backupToken],
    ['sim_mnc', '000'],
    ['_gs', encodeURIComponent(fresh.gs)],
    ['id', I.id],
    ['device_ram', '3%2C56'],
    ['db', '1'],
    ['_gg', encodeURIComponent(fresh.gg)],
    ['sim_operator_name', ''],
    ['passkey_login_status', 'not_attempted'],
    ['lg', 'en'],
    ['rc', '0'],
    ['network_radio_type', '1'],
    ['pid', String(20000 + Math.floor(Math.random() * 12000))],
    ['_ge', encodeURIComponent(buildGe())],
    ['cellular_strength', '5'],
    ['gpia', encodeURIComponent(fresh.gpia)],
    ['hasinrc', '1'],
    ['aid', encodeURIComponent(cached.aid)],
    ['network_operator_name', ''],
    ['mcc', I.mcc],
    ['_gp', encodeURIComponent(buildGp())],
    ['mnc', I.mnc],
    ['entered', '1'],
    ['access_session_id', cached.accessSessionId],
    ['sim_mcc', '000'],
    ['roaming_type', '0'],
    ['mistyped', '7'],
    ['airplane_mode_type', '0'],
    ['has_play_store', 'true'],
    ['sim_type', '0'],
    ['e_ident', I.eIdent],
    ['e_skey_sig', I.eSkeySig],
    ['entrypoint', 'suma'],
    ['in', I.nn],
    ['expid', I.expid],
    ['simnum', '0'],
    ['cc', I.cc],
    ['e_skey_val', I.eSkeyVal],
    ['authkey', I.authkey],
    ['e_keytype', 'BQ'],
    ['e_regid', I.eRegid],
    ['_gi', encodeURIComponent(cached.gi)],
    ['client_metrics', encodeURIComponent('{"attempts":0}')],
    ['e_skey_id', 'AAAA'],
    ['fdid', I.fdid],
    ['recaptcha', encodeURIComponent('{"stage":"ABPROP_DISABLED"}')],
    ['_ga', encodeURIComponent(cached.ga)],
    ['lc', 'GB'],
  ];
}

/** /v2/exist — the same identity envelope (no token needed). */
function existParams(creds: WaCreds, registration: Registration): [string, string][] {
  const I = ident(creds, registration);
  const cached = getIntegrityCache(creds);
  return [
    ['cc', I.cc],
    ['in', I.nn],
    ['_gs', encodeURIComponent(buildGs())],
    ['id', I.id],
    ['mcc', I.mcc],
    ['mnc', I.mnc],
    ['_gp', encodeURIComponent(buildGp())],
    ['_ge', encodeURIComponent(buildGe())],
    ['aid', encodeURIComponent(cached.aid)],
    ['access_session_id', cached.accessSessionId],
    ['authkey', I.authkey],
    ['e_ident', I.eIdent],
    ['e_regid', I.eRegid],
    ['e_keytype', 'BQ'],
    ['e_skey_id', 'AAAA'],
    ['e_skey_val', I.eSkeyVal],
    ['e_skey_sig', I.eSkeySig],
    ['fdid', I.fdid],
    ['expid', I.expid],
    ['lg', 'en'],
    ['lc', 'GB'],
    ['_gi', encodeURIComponent(cached.gi)],
    ['_ga', encodeURIComponent(cached.ga)],
  ];
}

export class RegistrationApiError extends Error {
  constructor(
    message: string,
    public readonly response: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RegistrationApiError';
  }
}

/**
 * A fully-built registration request — the query string (sent verbatim in the
 * URL AND inside ENC) plus the ENC envelope itself. The ENC string is what the
 * device-side TEE signs (H = ECDSA over ASCII(enc)), so it must be generated
 * once and replayed byte-identical.
 */
export interface PreparedRequest {
  query: string;
  enc: string;
}

/**
 * Device-attached keystore attestation material, produced by a real Android
 * device's TEE (see the WaAttestation RN module):
 *   authorization — b64std(DER cert chain root→…→leaf), the Authorization header
 *   h             — b64url(DER ECDSA-P256-SHA256 sig over ASCII(enc))
 */
export interface RequestAttestation {
  authorization?: string;
  h?: string;
}

export function prepareCodeRequest(
  creds: WaCreds,
  registration: Registration,
): PreparedRequest {
  const query = codeParams(creds, registration)
    .map(([k, v]) => `${k}=${urlencode(v)}`)
    .join('&');
  return { query, enc: encEnvelope(query) };
}

export function prepareRegisterRequest(
  creds: WaCreds,
  registration: Registration,
  code: string,
): PreparedRequest {
  const query = registerParams(creds, registration, code)
    .map(([k, v]) => `${k}=${urlencode(v)}`)
    .join('&');
  return { query, enc: encEnvelope(query) };
}

async function registrationSend(
  path: string,
  prepared: PreparedRequest,
  attestation?: RequestAttestation,
): Promise<RegisterResponse> {
  const url = `${MOBILE_REGISTRATION_ENDPOINT}${path}?${prepared.query}`;
  const body = `ENC=${prepared.enc}${attestation?.h ? `&H=${attestation.h}` : ''}`;

  const headers: Record<string, string> = {
    'User-Agent': REG_ANDROID_USERAGENT,
    WaMsysRequest: '1',
    request_token: crypto.randomUUID().toUpperCase(),
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (attestation?.authorization) {
    headers.Authorization = attestation.authorization;
  }

  const response = await axios.post(url, body, {
    headers,
    timeout: 30_000,
    validateStatus: () => true,
  });

  const json = (typeof response.data === 'object' ? response.data : {}) as Record<string, unknown>;

  logger.debug({ path, status: response.status, json }, 'registration api response');

  if (response.status > 300 || json.reason) {
    throw new RegistrationApiError(
      `Registration API ${path} failed: ${json.reason || response.status}`,
      json,
    );
  }
  if (json.status && !['ok', 'sent'].includes(String(json.status))) {
    throw new RegistrationApiError(
      `Registration API ${path} rejected: ${json.status} ${json.reason || ''}`.trim(),
      json,
    );
  }
  return json;
}

/** Send a previously-prepared request verbatim (the ENC the device signed). */
export async function sendPrepared(
  path: '/code' | '/register' | '/exist',
  prepared: PreparedRequest,
  attestation?: RequestAttestation,
): Promise<RegisterResponse> {
  return registrationSend(path, prepared, attestation);
}

/** POST /v2/code — ask WhatsApp to send the OTP to the number. */
export async function requestRegistrationCode(
  creds: WaCreds,
  registration: Registration,
  attestation?: RequestAttestation,
): Promise<RegisterResponse> {
  return registrationSend('/code', prepareCodeRequest(creds, registration), attestation);
}

/** POST /v2/register — redeem the OTP and mint the account. */
export async function registerNumber(
  creds: WaCreds,
  registration: Registration,
  code: string,
  attestation?: RequestAttestation,
): Promise<RegisterResponse> {
  return registrationSend('/register', prepareRegisterRequest(creds, registration, code), attestation);
}

/** POST /v2/exist — is this number already a WhatsApp account? */
export async function checkNumberExists(
  creds: WaCreds,
  registration: Registration,
): Promise<RegisterResponse> {
  const query = existParams(creds, registration)
    .map(([k, v]) => `${k}=${urlencode(v)}`)
    .join('&');
  return registrationSend('/exist', { query, enc: encEnvelope(query) });
}
