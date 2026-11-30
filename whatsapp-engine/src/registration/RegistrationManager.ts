import { jidEncode } from '../protocol/binary/jid.js';
import {
  FileCredsStore,
  initAuthCredsForMobile,
} from '../waweb/WaCreds.js';
import {
  buildRegistration,
  checkNumberExists,
  prepareCodeRequest,
  prepareRegisterRequest,
  sendPrepared,
  requestRegistrationCode,
  RegistrationApiError,
  type PreparedRequest,
  type RegisterResponse,
  type RequestAttestation,
} from './RegistrationClient.js';
import { logger } from '../config/Logger.js';

/**
 * Orchestrates WhatsApp account registration for hosted primary sessions.
 *
 * The pending state is just the session's creds file — a half-finished
 * registration survives an engine restart, and once `/register` succeeds the
 * SAME creds become the session's login credentials (me.id is set), so the
 * normal Session.connect() path picks them up and logs in as a primary.
 *
 * Two-phase flow for attested requests: `prepareCode` builds the request and
 * stores the exact ENC on the creds; the caller (the Android app via the CRM
 * backend) signs that ENC on a real device's TEE, then `requestCode` replays
 * the stored ENC byte-identical with H + Authorization attached.
 */
export class RegistrationManager {
  constructor(private readonly credsStore: FileCredsStore = new FileCredsStore()) {}

  /**
   * Step 1a — mint the registration creds for a session id and PREPARE the
   * /v2/code request. Returns the ENC string to sign on-device plus the raw
   * authkey that must be embedded in the attestation challenge.
   */
  public async prepareCode(
    sessionId: string,
    phone: string,
    opts: { method?: 'sms' | 'voice'; mcc?: string; mnc?: string } = {},
  ): Promise<{ enc: string; authkey: string; phoneNumber: string }> {
    const { parsed, registration } = buildRegistration(phone, opts);
    const creds = initAuthCredsForMobile(registration);
    const prepared = prepareCodeRequest(creds, registration);
    (registration as Record<string, unknown>).pendingCode = prepared;
    this.credsStore.save(sessionId, creds);

    logger.info({ sessionId, phone: parsed.phoneNumber }, 'registration code request prepared');
    return {
      enc: prepared.enc,
      authkey: Buffer.from(creds.noiseKey.public).toString('base64'),
      phoneNumber: parsed.phoneNumber,
    };
  }

  /**
   * Step 1b — replay the stored /v2/code request with the device's H signature
   * and Authorization chain attached. Asks WhatsApp to send the OTP.
   */
  public async requestCode(
    sessionId: string,
    attestation?: RequestAttestation,
  ): Promise<RegisterResponse> {
    const creds = this.credsStore.load(sessionId);
    const prepared = (creds?.registration as Record<string, unknown> | undefined)
      ?.pendingCode as PreparedRequest | undefined;
    if (!creds?.registration || !prepared) {
      throw new Error('No prepared code request for this session — call prepare-code first');
    }
    return sendPrepared('/code', prepared, attestation);
  }

  /**
   * Legacy one-shot variant — fire /v2/code immediately without device
   * attestation (useful for probing; currently answered `blocked` by WhatsApp).
   */
  public async requestCodeDirect(
    sessionId: string,
    phone: string,
    opts: { method?: 'sms' | 'voice'; mcc?: string; mnc?: string } = {},
  ): Promise<RegisterResponse> {
    const { registration } = buildRegistration(phone, opts);
    const creds = initAuthCredsForMobile(registration);
    this.credsStore.save(sessionId, creds);
    return requestRegistrationCode(creds, registration);
  }

  /**
   * Step 2a — build the /v2/register request for a given OTP and return its
   * ENC string for on-device signing.
   */
  public async prepareRegister(
    sessionId: string,
    code: string,
  ): Promise<{ enc: string }> {
    const creds = this.credsStore.load(sessionId);
    if (!creds?.registration) {
      throw new Error('No pending registration for this session — request a code first');
    }
    const prepared = prepareRegisterRequest(creds, creds.registration, code);
    const reg = creds.registration as Record<string, unknown>;
    reg.pendingRegister = prepared;
    reg.pendingCodeValue = code;
    this.credsStore.save(sessionId, creds);
    return { enc: prepared.enc };
  }

  /**
   * Step 2b — replay the stored /v2/register request with the attestation
   * material. On success the creds file becomes a full primary-device identity
   * (me.id set) ready for Session.connect().
   */
  public async submitCode(
    sessionId: string,
    code: string,
    attestation?: RequestAttestation,
    pushName?: string,
  ): Promise<{ phoneNumber: string; login: string; me: string }> {
    const creds = this.credsStore.load(sessionId);
    if (!creds?.registration) {
      throw new Error('No pending registration for this session — request a code first');
    }
    const reg = creds.registration as Record<string, unknown>;
    const prepared = (reg.pendingRegister as PreparedRequest | undefined) ??
      prepareRegisterRequest(creds, creds.registration, code);

    const result = await sendPrepared('/register', prepared, attestation);
    const login = String(result.login || '');
    if (!login) {
      throw new Error('Registration response missing login');
    }

    creds.me = { id: jidEncode(login, 's.whatsapp.net'), name: pushName || '~' };
    creds.registered = true;
    delete reg.pendingCode;
    delete reg.pendingRegister;
    delete reg.pendingCodeValue;
    this.credsStore.save(sessionId, creds);

    const phoneNumber =
      creds.registration.phoneNumber ||
      `${creds.registration.phoneNumberCountryCode}${creds.registration.phoneNumberNationalNumber}`;

    logger.info({ sessionId, phoneNumber, login }, 'registration completed — account minted');
    return { phoneNumber, login, me: creds.me.id };
  }

  /**
   * Check whether a number is already a WhatsApp account (routes the unified
   * onboarding flow: registered → pairing code, unregistered → OTP path).
   * Uses throwaway creds — nothing is persisted.
   */
  public async checkExists(phone: string): Promise<{ exists: boolean; login?: string }> {
    const { registration } = buildRegistration(phone);
    const creds = initAuthCredsForMobile(registration);
    try {
      const result = await checkNumberExists(creds, registration);
      const login = result.login ? String(result.login) : undefined;
      return { exists: !!login, login };
    } catch (err) {
      // The modern /exist flow answers registered numbers with
      // {status:'fail', reason:'incorrect', login, fallback_methods:[…]} —
      // an error THROW that still carries a login means the account exists.
      if (err instanceof RegistrationApiError && err.response.login) {
        return { exists: true, login: String(err.response.login) };
      }
      return { exists: false };
    }
  }
}
