/**
 * WaVoipAdapter — bridges the custom Wavixa WhatsApp engine onto the
 * `@zapo-js/voip` call stack (signaling + MLow/SRTP media) so ONE multi-device
 * pairing carries both messages and voice calls. The zapo plugin expects a
 * zapo-js host client; this module fabricates that host surface (deps, stores,
 * logger, incoming-handler registry) over the engine's own primitives:
 *
 *   lowLevelCoordinator.sendNode      → WaClient.sendNode
 *   authClient.getCurrentCredentials  → engine creds (me.jid/lid + signed identity)
 *   signalDeviceSync                  → engine usync device-list + LID resolution
 *   sessionResolver/signalProtocol    → engine SignalStore + SessionCipher
 *   messageDispatch.syncSignalSession → device-list + assertSessions
 *
 * BinaryNode shapes are structurally identical ({tag,attrs,content}) and the
 * engine encoder already accepts Uint8Array content, so zapo-built stanzas
 * serialize unmodified.
 */
import crypto from 'crypto';
import { EventEmitter } from 'events';
import { voipPlugin } from '@zapo-js/voip';
import type { BinaryNode } from '../protocol/binary/BinaryNode.js';
import { SessionCipher } from '../signal/SessionCipher.js';
import type { SignalStore } from '../signal/SignalStore.js';
import { logger } from '../config/Logger.js';

// ---------------------------------------------------------------------------
// zapo Logger over pino
// ---------------------------------------------------------------------------
type ZapoLogger = {
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error';
  trace(msg: string, ctx?: object): void;
  debug(msg: string, ctx?: object): void;
  info(msg: string, ctx?: object): void;
  warn(msg: string, ctx?: object): void;
  error(msg: string, ctx?: object): void;
  child(bindings: object, options?: { level?: ZapoLogger['level'] }): ZapoLogger;
};

function makeZapoLogger(bindings: Record<string, unknown> = {}): ZapoLogger {
  const wrap = (lvl: 'trace' | 'debug' | 'info' | 'warn' | 'error') =>
    (msg: string, ctx?: object) => {
      try {
        (logger as any)[lvl === 'trace' ? 'trace' : lvl]({ scope: 'voip', ...bindings, ...(ctx || {}) }, msg);
      } catch {
        /* logging must never break a call */
      }
    };
  return {
    level: 'debug',
    trace: wrap('trace'),
    debug: wrap('debug'),
    info: wrap('info'),
    warn: wrap('warn'),
    error: wrap('error'),
    child: (b: object) => makeZapoLogger({ ...bindings, ...(b as Record<string, unknown>) }),
  };
}

// ---------------------------------------------------------------------------
// Host surface the adapter consumes — wired inside WaClient so private
// engine internals never leak beyond the construction site.
// ---------------------------------------------------------------------------
export interface VoipHostHooks {
  sendNode: (node: BinaryNode) => Promise<void>;
  query: (node: BinaryNode, timeoutMs?: number) => Promise<BinaryNode>;
  getCreds: () => {
    me?: { id: string; name?: string; lid?: string };
    account?: unknown;
    mobile?: boolean;
  };
  signalStore: SignalStore;
  assertSessions: (jids: string[]) => Promise<void>;
  getDeviceList: (jids: string[]) => Promise<string[]>;
  resolveCounterparts: (jids: string[]) => Promise<Map<string, string>>;
  /** Serialize per-JID signal ratchet access (shared with message decrypt). */
  cryptoLock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  /** tctoken bytes cached per sender jid, for offer privacy tokens. */
  lookupTcToken: (bareJid: string) => Buffer | undefined;
  /**
   * Cached LID-user → PN-user reverse mapping (no network). Call peers are
   * LID-keyed on migrated accounts while the CRM chat model keys contacts by
   * phone number — events/state surface the PN form whenever one is known.
   */
  lidUserToPn?: (user: string) => string;
}

interface SignalAddressLike {
  user: string;
  server?: string;
  device: number;
}

interface RegisteredHandler {
  tag: string;
  handler: (node: BinaryNode) => Promise<boolean>;
}

export type VoipCallState =
  | 'idle'
  | 'dialing'
  | 'ringing'
  | 'incoming'
  | 'connecting'
  | 'active';

export interface VoipStateEvent {
  callId: string;
  callState: VoipCallState;
  prevState?: VoipCallState;
  peer: string;
  direction: 'in' | 'out';
  video: boolean;
  answered: boolean;
  duration: number;
  reason?: string;
}

/**
 * Events emitted:
 *  - 'state'  (VoipStateEvent) — mapped call lifecycle for the webhook layer
 *  - 'audio'  ({ callId, pcm: Float32Array }) — inbound remote voice, 16 kHz mono
 */
export class WaVoipAdapter extends EventEmitter {
  private readonly hooks: VoipHostHooks;
  private coordinator: any = null;
  private readonly handlers: RegisteredHandler[] = [];
  private readonly zapoLogger = makeZapoLogger();
  private initError: string | null = null;

  /** callId → tracking for end-event mapping */
  private readonly calls = new Map<
    string,
    {
      peer: string;
      direction: 'in' | 'out';
      video: boolean;
      answered: boolean;
      connectedAt: number;
      lastState: VoipCallState;
      idlePosted: boolean;
    }
  >();
  /** Original jid strings keyed `user@server#device` — the zapo SignalAddress
   *  parse loses the bare-vs-`:0` distinction, and the engine's session store
   *  keys records by the exact device-list form. */
  private readonly jidFormCache = new Map<string, string>();
  private readonly externalAudioCalls = new Set<string>();

  constructor(hooks: VoipHostHooks) {
    super();
    this.hooks = hooks;
    try {
      this.setupPlugin();
    } catch (err) {
      this.initError = err instanceof Error ? err.message : String(err);
      logger.error({ err: this.initError }, 'voip plugin setup failed');
    }
  }

  // ------------------------------------------------------------------
  // jid helpers
  // ------------------------------------------------------------------
  private rememberJidForm(jid: string): void {
    const at = jid.indexOf('@');
    if (at < 0) return;
    const colon = jid.indexOf(':');
    const hasDevice = colon > -1 && colon < at;
    const user = jid.slice(0, hasDevice ? colon : at);
    const server = jid.slice(at + 1);
    const device = hasDevice ? parseInt(jid.slice(colon + 1, at), 10) || 0 : 0;
    this.jidFormCache.set(`${user}@${server}#${device}`, jid);
  }

  private addressToJid(addr: SignalAddressLike): string {
    const server = addr.server || 's.whatsapp.net';
    const key = `${addr.user}@${server}#${addr.device}`;
    const cached = this.jidFormCache.get(key);
    if (cached) return cached;
    return addr.device
      ? `${addr.user}:${addr.device}@${server}`
      : `${addr.user}@${server}`;
  }

  private static bareJid(jid: string): string {
    const at = jid.indexOf('@');
    if (at < 0) return jid;
    const colon = jid.indexOf(':');
    if (colon > -1 && colon < at) {
      return jid.slice(0, colon) + jid.slice(at);
    }
    return jid;
  }

  // ------------------------------------------------------------------
  // zapo host fabrication
  // ------------------------------------------------------------------
  private setupPlugin(): void {
    const hooks = this.hooks;
    const self = this;

    const deps = {
      lowLevelCoordinator: {
        sendNode: (node: BinaryNode) => hooks.sendNode(node),
      },
      authClient: {
        getCurrentCredentials: () => {
          const creds = hooks.getCreds();
          return {
            meJid: creds.me?.id,
            meLid: creds.me?.lid,
            signedIdentity: creds.account,
          };
        },
      },
      signalDeviceSync: {
        queryLidsByPhoneJids: async (phoneJids: readonly string[]) => {
          const out: object[] = [];
          for (const pnJid of phoneJids) {
            try {
              const map = await hooks.resolveCounterparts([pnJid]);
              const lid = map.get(pnJid) || null;
              out.push({
                queriedJid: pnJid,
                phoneJid: pnJid,
                lidJid: lid,
                exists: true,
                invalid: false,
                status: lid ? 'in' : 'out',
              });
            } catch (err) {
              out.push({
                queriedJid: pnJid,
                phoneJid: pnJid,
                lidJid: null,
                exists: false,
                invalid: false,
                status: 'error',
                error: { text: err instanceof Error ? err.message : String(err) },
              });
            }
          }
          return out;
        },
        syncDeviceList: async (userJids: readonly string[]) => {
          const out: Array<{ jid: string; deviceJids: string[] }> = [];
          for (const jid of userJids) {
            let devices: string[] = [];
            try {
              devices = await hooks.getDeviceList([jid]);
            } catch (err) {
              logger.warn({ jid, err }, 'voip device-list resolution failed');
            }
            for (const d of devices) self.rememberJidForm(d);
            out.push({ jid, deviceJids: devices });
          }
          return out;
        },
      },
      signalProtocol: {
        decryptMessage: async (
          address: SignalAddressLike,
          envelope: { type: string; ciphertext: Uint8Array },
        ) => {
          const jid = self.addressToJid(address);
          return hooks.cryptoLock(`sig:${jid}`, async () => {
            const cipher = new SessionCipher(hooks.signalStore, jid);
            const buf = Buffer.from(envelope.ciphertext);
            const pt =
              envelope.type === 'pkmsg'
                ? await cipher.decryptPreKeyWhisperMessage(buf)
                : await cipher.decryptWhisperMessage(buf);
            return new Uint8Array(pt.buffer, pt.byteOffset, pt.byteLength);
          });
        },
        encryptMessagesBatch: async (
          requests: ReadonlyArray<{ address: SignalAddressLike; plaintext: Uint8Array }>,
        ) => {
          const out: Array<{ type: 'msg' | 'pkmsg'; ciphertext: Uint8Array; baseKey: null }> = [];
          for (const req of requests) {
            const jid = self.addressToJid(req.address);
            const entry = await hooks.cryptoLock(`sig:${jid}`, async () => {
              const cipher = new SessionCipher(hooks.signalStore, jid);
              const { type, body } = await cipher.encrypt(Buffer.from(req.plaintext));
              return {
                type,
                ciphertext: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
                baseKey: null,
              };
            });
            out.push(entry);
          }
          return out;
        },
      },
      sessionResolver: {
        ensureSessionsBatch: async (targetJids: readonly string[]) => {
          for (const jid of targetJids) self.rememberJidForm(jid);
          await hooks.assertSessions([...targetJids]);
          return targetJids.map((jid) => {
            const at = jid.indexOf('@');
            const colon = jid.indexOf(':');
            const hasDevice = colon > -1 && colon < at;
            return {
              jid,
              address: {
                user: jid.slice(0, hasDevice ? colon : at),
                server: jid.slice(at + 1),
                device: hasDevice ? parseInt(jid.slice(colon + 1, at), 10) || 0 : 0,
              },
              // The real session record lives in the engine SignalStore — the
              // zapo side only threads this object back into encrypt batch,
              // which reads it nowhere in this adapter.
              session: {},
            };
          });
        },
      },
      messageDispatch: {
        syncSignalSession: async (jid: string) => {
          try {
            const bare = WaVoipAdapter.bareJid(jid);
            const devices = await hooks.getDeviceList([bare]);
            for (const d of devices) self.rememberJidForm(d);
            if (devices.length) await hooks.assertSessions(devices);
          } catch (err) {
            logger.debug({ jid, err }, 'voip syncSignalSession best-effort failed');
          }
        },
      },
      isMobilePrimary: () => !!hooks.getCreds().mobile,
    };

    const stores = {
      privacyToken: {
        getByJid: async (jid: string) => {
          const token = hooks.lookupTcToken(jid);
          return token ? { tcToken: token } : null;
        },
      },
    };

    // The plugin only uses ctx.client for listener bookkeeping of the inbound
    // audio forwarder — a dedicated emitter keeps that off the WaClient.
    const clientEmu = new EventEmitter();
    clientEmu.setMaxListeners(50);
    const registrations: RegisteredHandler[] = this.handlers;

    const ctx: Record<string, unknown> = {
      client: clientEmu,
      options: {},
      logger: this.zapoLogger,
      stores,
      deps,
      emit: (event: string, ...args: unknown[]) => this.onVoipEvent(event, args),
      on: clientEmu.on.bind(clientEmu),
      off: clientEmu.off.bind(clientEmu),
      once: clientEmu.once.bind(clientEmu),
      queryWithContext: (_ctxName: string, node: BinaryNode, timeoutMs?: number) =>
        hooks.query(node, timeoutMs),
      registerIncomingHandler: (reg: { tag: string; handler: (n: BinaryNode) => Promise<boolean> }) => {
        registrations.push({ tag: reg.tag, handler: reg.handler });
        return () => {
          const idx = registrations.indexOf(reg as RegisteredHandler);
          if (idx >= 0) registrations.splice(idx, 1);
        };
      },
      registerIncomingStanzaFilter: () => () => undefined,
      registerDispose: () => undefined,
    };

    const plugin = voipPlugin({ maxConcurrentCalls: 2 }) as unknown as {
      setup: (c: unknown) => unknown;
    };
    this.coordinator = plugin.setup(ctx);

    // Inbound audio forwarding inside the plugin keys off listener counts on
    // the ctx client — pin one listener so pcm always flows to our emitter.
    clientEmu.on('voip_call_inbound_audio', () => undefined);
  }

  private onVoipEvent(event: string, args: unknown[]): boolean {
    try {
      if (event === 'voip_call_inbound_audio') {
        const payload = args[0] as { call?: unknown; pcm?: Float32Array } | undefined;
        const call = payload?.call as { callId?: string } | undefined;
        if (call?.callId && payload?.pcm) {
          this.emit('audio', { callId: call.callId, pcm: payload.pcm });
        }
        return true;
      }
      if (event === 'voip_call_incoming' || event === 'voip_call_state') {
        const call = args[0] as any;
        this.trackAndEmit(call, false);
        return true;
      }
      if (event === 'voip_call_ended') {
        const call = args[0] as any;
        this.trackAndEmit(call, true);
        return true;
      }
      if (event === 'voip_call_error') {
        logger.warn({ err: String(args[0]) }, 'voip call error event');
        return true;
      }
    } catch (err) {
      logger.warn({ err, event }, 'voip event translation failed');
    }
    return false;
  }

  // ------------------------------------------------------------------
  // zapo state → bridge-vocabulary state events
  // ------------------------------------------------------------------
  private static mapState(zapoState: string): VoipCallState | null {
    switch (zapoState) {
      case 'initiating':
      case 'ringing':
        return 'ringing';
      case 'incoming_ringing':
        return 'incoming';
      case 'connecting':
        return 'connecting';
      case 'active':
      case 'on_hold':
        return 'active';
      case 'ended':
        return 'idle';
      default:
        return null;
    }
  }

  private trackAndEmit(call: any, endedEvent: boolean): void {
    if (!call?.callId) return;
    const callId: string = call.callId;
    const zapoState: string = call.stateData?.state || '';
    const mapped = WaVoipAdapter.mapState(zapoState);
    if (!mapped) return;

    const rawPeerJid = String(call.callerPn || call.peerJid || call.callCreator || '');
    let peerUser = (rawPeerJid.split('@')[0] || '').split(':')[0] || '';
    if (peerUser && rawPeerJid.endsWith('@lid') && this.hooks.lidUserToPn) {
      peerUser = this.hooks.lidUserToPn(peerUser);
    }
    const direction: 'in' | 'out' = call.direction === 'incoming' ? 'in' : 'out';

    const existing = this.calls.get(callId);
    const track = existing ?? {
      peer: peerUser,
      direction,
      video: call.mediaType === 'video',
      answered: false,
      connectedAt: 0,
      lastState: 'idle' as VoipCallState,
      idlePosted: false,
    };
    if (!existing) {
      this.calls.set(callId, track);
    }

    if (mapped === 'active' && !track.answered) {
      track.answered = true;
      track.connectedAt = Date.now();
    }

    if (mapped === 'idle') {
      if (track.idlePosted) return;
      track.idlePosted = true;
      const duration = track.connectedAt ? Math.max(0, Math.round((Date.now() - track.connectedAt) / 1000)) : 0;
      const prevState = track.lastState === 'idle' ? (direction === 'in' ? 'incoming' : 'ringing') : track.lastState;
      this.emit('state', {
        callId,
        callState: 'idle',
        prevState,
        peer: track.peer,
        direction: track.direction,
        video: track.video,
        answered: track.answered,
        duration,
        reason: call.stateData?.endReason ? String(call.stateData.endReason) : undefined,
      } satisfies VoipStateEvent);
      // Retire the tracking entry shortly after — late duplicate terminates
      // for the same call must not re-log the bubble.
      setTimeout(() => this.calls.delete(callId), 60_000).unref?.();
      return;
    }

    // ringing/connecting/active/incoming — suppress duplicate emissions of
    // the same state, but always let the first incoming ring through.
    if (track.lastState === mapped && mapped !== 'incoming') return;
    track.lastState = mapped;
    this.emit('state', {
      callId,
      callState: mapped,
      peer: track.peer,
      direction: track.direction,
      video: track.video,
      answered: track.answered,
      duration: 0,
    } satisfies VoipStateEvent);

    if (endedEvent) {
      // call_ended fired while the state mapping saw a non-ended state — the
      // manager emits a terminal state separately; nothing more to do here.
    }
  }

  // ------------------------------------------------------------------
  // outgoing-call device tracking — the cancel-ring terminate fanout.
  // zapo ends a ringing call with one terminate to the bare peer jid, which
  // the server never delivers to companion devices ("a bare user never
  // reaches a companion"): every device that rung keeps ringing until it
  // times out. Track the devices that preaccept so endCall can reach them.
  // ------------------------------------------------------------------
  private outgoingRingDevices = new Map<string, Set<string>>();
  private outgoingAccepted = new Set<string>();

  // ------------------------------------------------------------------
  // incoming stanza routing (called from WaClient.dispatchStanza)
  // ------------------------------------------------------------------
  /**
   * zapo's stanza router (signaling/bridge.js) has NO case for `<reject>` —
   * a callee declining our outgoing call vanished silently and the caller
   * kept ringing forever (production evidence 2026-12-21: reject logged at
   * the stanza layer, zero state events after it). Synthesize the terminal
   * idle emission here and end the call inside zapo so its ringing session
   * does not leak until timeout. Rejects only ever flow callee→caller, so
   * direction 'out' is a formality — anything else is ignored.
   */
  private handleRemoteReject(callId: string, from: string): void {
    const track = this.calls.get(callId);
    if (!track || track.direction !== 'out' || track.idlePosted) return;
    logger.info({ callId, from, prevState: track.lastState }, 'callee rejected outgoing call — ending ring');
    track.idlePosted = true;
    const duration = track.connectedAt ? Math.max(0, Math.round((Date.now() - track.connectedAt) / 1000)) : 0;
    this.emit('state', {
      callId,
      callState: 'idle',
      prevState: track.lastState === 'idle' ? 'ringing' : track.lastState,
      peer: track.peer,
      direction: track.direction,
      video: track.video,
      answered: track.answered,
      duration,
      reason: 'declined',
    } satisfies VoipStateEvent);
    setTimeout(() => this.calls.delete(callId), 60_000).unref?.();
    // Free zapo's ringing session — best-effort, the UI already ended.
    try {
      void this.coordinator?.endCall?.(callId)?.catch?.(() => undefined);
    } catch {
      /* cleanup must never break the terminal emission above */
    }
  }

  public async handleIncomingStanza(node: BinaryNode): Promise<boolean> {
    if (!this.coordinator) return false;
    try {
      const inner = Array.isArray(node.content)
        ? (node.content.find((c) => typeof c === 'object' && c !== null) as
            | { tag?: string; attrs?: Record<string, unknown> }
            | undefined)
        : undefined;
      const callId = inner?.attrs?.['call-id'] as string | undefined;
      const from = typeof node.attrs?.from === 'string' ? node.attrs.from : '';
      if (callId && inner?.tag === 'preaccept' && this.outgoingRingDevices.has(callId)) {
        this.outgoingRingDevices.get(callId)!.add(from);
      }
      if (callId && inner?.tag === 'accept') {
        this.outgoingAccepted.add(callId);
      }
      if (callId && inner?.tag === 'reject') {
        this.handleRemoteReject(callId, from);
      }
    } catch {
      /* tracking must never break routing */
    }
    for (const reg of this.handlers) {
      if (reg.tag !== node.tag) continue;
      try {
        if (await reg.handler(node)) return true;
      } catch (err) {
        logger.warn({ err, tag: node.tag }, 'voip incoming handler failed');
      }
    }
    return false;
  }

  public get available(): boolean {
    return !!this.coordinator && !this.initError;
  }

  public get unavailableReason(): string | null {
    return this.initError;
  }

  // ------------------------------------------------------------------
  // call control surface
  // ------------------------------------------------------------------
  private requireCoordinator(): any {
    if (!this.coordinator) {
      throw new Error(this.initError ? `voip unavailable: ${this.initError}` : 'voip unavailable');
    }
    return this.coordinator;
  }

  public async startCall(peerJid: string, video = false): Promise<string> {
    const callId = await this.requireCoordinator().startCall({ peerJid, isVideo: video });
    this.outgoingRingDevices.set(callId, new Set());
    return callId;
  }

  public async acceptCall(callId: string): Promise<void> {
    return this.requireCoordinator().acceptCall(callId);
  }

  public async rejectCall(callId: string): Promise<void> {
    return this.requireCoordinator().rejectCall(callId);
  }

  public async endCall(callId: string): Promise<void> {
    await this.requireCoordinator().endCall(callId);
    try {
      const devices = this.outgoingRingDevices.get(callId);
      const wasAccepted = this.outgoingAccepted.has(callId);
      if (devices?.size && !wasAccepted) {
        const creds = this.hooks.getCreds();
        const creator = creds.me?.lid || creds.me?.id || '';
        for (const deviceJid of devices) {
          if (!deviceJid) continue;
          const stanza = {
            tag: 'call',
            attrs: {
              to: deviceJid,
              id: crypto.randomBytes(16).toString('hex').toUpperCase(),
            },
            content: [
              {
                tag: 'terminate',
                attrs: { 'call-id': callId, 'call-creator': creator },
              },
            ],
          } as unknown as BinaryNode;
          void this.hooks
            .sendNode(stanza)
            .catch((err) => logger.debug({ err, deviceJid, callId }, 'terminate fanout failed'));
        }
        logger.info({ callId, devices: devices.size }, 'cancel-ring terminate fanned out to ringing devices');
      }
    } catch (err) {
      logger.debug({ err, callId }, 'terminate fanout skipped');
    } finally {
      this.outgoingRingDevices.delete(callId);
      this.outgoingAccepted.delete(callId);
    }
  }

  public setMute(callId: string, muted: boolean): void {
    this.requireCoordinator().setMute(callId, muted);
  }

  public setExternalAudioMode(callId: string, enabled: boolean): void {
    try {
      this.requireCoordinator().setExternalAudioMode(callId, enabled);
      if (enabled) this.externalAudioCalls.add(callId);
      else this.externalAudioCalls.delete(callId);
    } catch (err) {
      logger.debug({ err, callId }, 'setExternalAudioMode failed');
    }
  }

  public feedLiveAudio(callId: string, pcm: Float32Array): void {
    if (!this.externalAudioCalls.has(callId)) {
      this.setExternalAudioMode(callId, true);
    }
    try {
      this.requireCoordinator().feedLiveAudio(callId, pcm);
    } catch {
      /* feeding an ended call is a no-op */
    }
  }

  /** Snapshot for the REST state endpoint. */
  public getState(): {
    callState: VoipCallState;
    callId: string | null;
    peer: string | null;
    direction: 'in' | 'out' | null;
    video: boolean;
    muted: boolean;
    incomingSince?: number;
  } {
    const base = {
      callState: 'idle' as VoipCallState,
      callId: null,
      peer: null,
      direction: null,
      video: false,
      muted: false,
    };
    if (!this.coordinator) return base;
    try {
      const calls = this.coordinator.getCalls() as any[];
      const live = (calls || []).find((c) => c?.stateData?.state && c.stateData.state !== 'ended');
      if (!live) return base;
      const mapped = WaVoipAdapter.mapState(String(live.stateData.state)) || 'idle';
      const direction = live.direction === 'incoming' ? 'in' : 'out';
      const createdMs = live.createdAt ? new Date(live.createdAt).getTime() : null;
      return {
        callState: mapped,
        callId: live.callId || null,
        peer: (String(live.callerPn || live.peerJid || '').split('@')[0] || '').split(':')[0] || null,
        direction,
        video: live.mediaType === 'video',
        muted: !!live.stateData.audioMuted,
        // the mobile app guards phantom rings on cold launch with this
        ...(direction === 'in' && createdMs ? { incomingSince: createdMs } : {}),
      };
    } catch {
      return base;
    }
  }

  /** The live (non-ended) call id, when one exists. */
  public activeCallId(): string | null {
    return this.getState().callId;
  }
}
