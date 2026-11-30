import crypto from 'crypto';

/**
 * WhatsApp Web protocol constants.
 * Sourced from the public WhatsApp Web protocol specification.
 */

/** Active WhatsApp Web client version reported in ClientPayload */
export const WA_WEB_VERSION: [number, number, number] = [2, 3000, 1047447330];

/** WebSocket endpoint and HTTP origin */
export const WA_WEBSOCKET_URL = 'wss://web.whatsapp.com/ws/chat';
export const WA_ORIGIN = 'https://web.whatsapp.com';

/** Noise protocol identifier (>32 bytes → hashed) */
export const NOISE_MODE = 'Noise_XX_25519_AESGCM_SHA256\0\0\0\0';

/** WABinary token dictionary version — embedded in the intro header */
export const DICT_VERSION = 3;

/** Intro header sent as the first bytes of the first frame: 'WA' + 0x06 + dict version */
export const NOISE_WA_HEADER = Buffer.from([87, 65, 6, DICT_VERSION]);

/** 0x05 version byte prefixed to public keys in signal key bundles */
export const KEY_BUNDLE_TYPE = Buffer.from([5]);

/** ADV signature domain separators */
export const WA_ADV_ACCOUNT_SIG_PREFIX = Buffer.from([6, 0]);
export const WA_ADV_DEVICE_SIG_PREFIX = Buffer.from([6, 1]);
export const WA_ADV_HOSTED_ACCOUNT_SIG_PREFIX = Buffer.from([6, 5]);
export const WA_ADV_HOSTED_DEVICE_SIG_PREFIX = Buffer.from([6, 6]);

/** WhatsApp long-term noise certificate public key (pins the cert chain) */
export const WA_CERT_DETAILS = {
  SERIAL: 0,
  ISSUER: 'WhatsAppLongTerm1',
  PUBLIC_KEY: Buffer.from(
    '142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b',
    'hex',
  ),
};

/** Browser description: [os, clientName, version] */
export const WA_BROWSER: [string, string, string] = ['Mac OS', 'Chrome', '14.4.1'];

export const S_WHATSAPP_NET = '@s.whatsapp.net';

/** keepalive interval (ms) — server expects pings within this window */
export const KEEP_ALIVE_INTERVAL_MS = 30_000;

/** How long a QR ref stays displayable before rotating to the next ref (ms) */
export const QR_TTL_MS = 60_000;
export const QR_TTL_SUBSEQUENT_MS = 20_000;

// --- Mobile / primary-device endpoint -------------------------------------

/** Primary devices (the phone apps) live on the raw TCP chat endpoint, not
 *  the websocket. A hosted primary connects here with the WA\x05 protocol. */
export const MOBILE_ENDPOINT = 'g.whatsapp.net';
export const MOBILE_PORT = 443;

/** Intro header for the mobile socket: 'WA' + 0x05 + dictionary version.
 *  Dict v2 is what the reference mobile clients negotiate; v3 may also be
 *  accepted — switchable via WA_MOBILE_DICT_VERSION for live testing. */
export const MOBILE_DICT_VERSION = Number(process.env.WA_MOBILE_DICT_VERSION || '2');
export const MOBILE_NOISE_HEADER = Buffer.from([87, 65, 5, MOBILE_DICT_VERSION]);

// --- Account registration (v.whatsapp.net/v2) ------------------------------

/** HTTPS registration endpoints — the same ones the phone app hits when a
 *  number signs up. /code sends the OTP, /register redeems it. */
export const MOBILE_REGISTRATION_ENDPOINT = 'https://v.whatsapp.net/v2';

/** Registration-token material — the anti-fraud `token` param of /v2/code.
 *
 *  token = b64std( HMAC-SHA1( REG_TOKEN_MAC_KEY, certDER || md5(classes.dex) || nationalNumber ) )
 *
 *  REG_TOKEN_MAC_KEY is the 64-byte PBKDF2 product the app embeds natively
 *  (PBKDF2-HMAC-SHA1, 128 iter, salt=REG_TOKEN_SALT, password="com.whatsapp" ||
 *  res/drawable-xxhdpi-v4/about_logo.png). Constant across app versions —
 *  verified byte-for-byte against the live-capture value `sdvJhddp…`. */
export const REG_TOKEN_MAC_KEY_B64 =
  'sdvJhddpcZ+tuNfeaKAEhS+L3M1rg7jC3ka49uKKKbOnggnuN2gUAZLlhItnagVE7d0SPOTPPplfGOowd6240Q==';
/** 90-byte PBKDF2 salt (X/HV3.A00, classes9.dex) — kept for re-derivation. */
export const REG_TOKEN_SALT_B64 =
  'PkTwKSZqUfAUyR0rPQ8hYJ0wNsQQ3dW1+3SCnyTXIfEAxxS75FwkDf47wNv/c8pP3p0GXKR6OOQmhyERwx74fw1RYSU10I4r1gyBVDbRJ40pidjM41G1I1oN';
/** WhatsApp APK signing certificate (v2 block), 822-byte DER — constant across builds (CN=Brian Acton). */
export const REG_TOKEN_CERT_DER_B64 =
  'MIIDMjCCAvCgAwIBAgIETCU2pDALBgcqhkjOOAQDBQAwfDELMAkGA1UEBhMCVVMxEzARBgNVBAgTCkNhbGlmb3JuaWExFDASBgNVBAcTC1NhbnRhIENsYXJhMRYwFAYDVQQKEw1XaGF0c0FwcCBJbmMuMRQwEgYDVQQLEwtFbmdpbmVlcmluZzEUMBIGA1UEAxMLQnJpYW4gQWN0b24wHhcNMTAwNjI1MjMwNzE2WhcNNDQwMjE1MjMwNzE2WjB8MQswCQYDVQQGEwJVUzETMBEGA1UECBMKQ2FsaWZvcm5pYTEUMBIGA1UEBxMLU2FudGEgQ2xhcmExFjAUBgNVBAoTDVdoYXRzQXBwIEluYy4xFDASBgNVBAsTC0VuZ2luZWVyaW5nMRQwEgYDVQQDEwtCcmlhbiBBY3RvbjCCAbgwggEsBgcqhkjOOAQBMIIBHwKBgQD9f1OBHXUSKVLfSpwu7OTn9hG3UjzvRADDHj+AtlEmaUVdQCJR+1k9jVj6v8X1ujD2y5tVbNeBO4AdNG/yZmC3a5lQpaSfn+gEexAiwk+7qdf+t8Yb+DtX58aophUPBPuD9tPFHsMCNVQTWhaRMvZ1864rYdcq7/IiAxmd0UgBxwIVAJdgUI8VIwvMspK5gqLrhAvwWBz1AoGBAPfhoIXWmz3ey7yrXDa4V7l5lK+7+jrqgvlXTAs9B4JnUVlXjrrUWU/mcQcQgYC0SRZxI+hMKBYTt88JMozIpuE8FnqLVHyNKOCjrh4rs6Z1kW6jfwv6ITVi8ftiegEkO8yk8b6oUZCJqIPf4VrlnwaSi2ZegHtVJWQBTDv+z0kqA4GFAAKBgQDRGYtLgWh7zyRtQainJfCpiaUbzjJuhMgo4fVWZIvXHaSHBU1t5w//S0lDK2hiqkj8KpMWGywVov9eZxZy37V26dEqr/c2m5qZ0E+ynSu7sqUD7kGx/zeIcGT0H+KAVgkGNQCo5Uc0koLRWYHNtYoIvt5R3X6YZylbPftF/8ayWTALBgcqhkjOOAQDBQADLwAwLAIUAKYCp0d6z4QQdyN74JDfQ2WCyi8CFDUM4CaNB+ceVXdKtOrNTQcc0e+t';
/** The Android build we impersonate — the token's md5(classes.dex) input must
 *  match the version in the User-Agent or the server answers `bad_token`. */
export const REG_ANDROID_VERSION = '2.26.34.81';
export const REG_ANDROID_DEX_MD5_HEX = '8fac47f1cba606fec7b1ff3968a516e2';
export const REG_ANDROID_USERAGENT = `WhatsApp/${REG_ANDROID_VERSION} Android/13 Device/samsung-SM-A325F`;

/** The single WhatsApp registration server key (X/HV4.A00) — the X25519 public
 *  key the `ENC` envelope (and the `_gs` envelope) encrypts to:
 *  ENC = b64url(ephemeralPub32 || AES-256-GCM(shared, IV=0^12, query) || tag). */
export const REGISTRATION_PUBLIC_KEY = Buffer.from(
  '8e8c0f74c3ebc5d7a6865c6c3c843856b06121cce8ea774d22fb6f122512302d',
  'hex',
);

/** The persona the registration flow poses as — version-bound: WhatsApp
 *  checks the User-Agent version against the registration token, so these
 *  must stay in sync. Bump when the endpoint returns `old_version`. */
export const MOBILE_WA_VERSION = '2.26.30.80';

/** Registration token = fixed class string + md5(app version). The md5
 *  suffix is version-bound — the server validates it against the UA. */
export const MOBILE_TOKEN = Buffer.from(
  '0a1mLfGUIBVrMKF1RdvLI5lkRBvof6vn0fD2QRSM' +
    crypto.createHash('md5').update(MOBILE_WA_VERSION).digest('hex'),
);

/** User-Agent the registration endpoint expects — must match MOBILE_TOKEN's
 *  client version or the token check fails. */
export const MOBILE_USERAGENT = `WhatsApp/${MOBILE_WA_VERSION} iOS/18.3.1 Device/Apple-iPhone_15`;

/** Client version reported in the mobile ClientPayload (matches useragent). */
export const MOBILE_APP_VERSION: [number, number, number] = [2, 26, 30];
export const MOBILE_OS_VERSION = '18.3.1';
export const MOBILE_MANUFACTURER = 'Apple';
export const MOBILE_DEVICE = 'iPhone_15';
