import net from 'net';
import { ITransport, MessageCallback, CloseCallback, ErrorCallback } from './ITransport.js';

export interface TcpTransportOptions {
  host?: string;
  port?: number;
  connectTimeoutMs?: number;
}

/**
 * Raw TCP transport for the WhatsApp mobile endpoint (g.whatsapp.net:443).
 * Primary devices speak the same Noise + WABinary framing as the web socket —
 * the only difference is the transport: plain TCP instead of a websocket.
 * Byte framing (3-byte length prefix) is handled by WaNoise exactly like on
 * the web transport, so incoming chunks are forwarded as-is.
 */
export class TcpTransport implements ITransport {
  private socket: net.Socket | null = null;
  private messageCallbacks: MessageCallback[] = [];
  private closeCallbacks: CloseCallback[] = [];
  private errorCallbacks: ErrorCallback[] = [];
  private open = false;

  constructor(private readonly options: TcpTransportOptions = {}) {}

  public get isConnected(): boolean {
    return this.open && this.socket !== null && !this.socket.destroyed;
  }

  public async connect(url: string): Promise<void> {
    if (this.isConnected) {
      return;
    }

    // Accept either explicit options or a tcp://host:port style url.
    let host = this.options.host;
    let port = this.options.port;
    const m = url.match(/^tcp:\/\/([^:/]+):(\d+)$/);
    if (m) {
      host = host || m[1];
      port = port || Number(m[2]);
    }
    if (!host || !port) {
      throw new Error('TcpTransport requires a host and port');
    }

    const timeoutMs = this.options.connectTimeoutMs ?? 20_000;

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      const socket = net.createConnection({ host, port });
      this.socket = socket;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(new Error(`TCP connection timeout after ${timeoutMs}ms`));
        }
      }, timeoutMs);

      socket.once('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.open = true;
          resolve();
        }
      });

      socket.on('data', (data: Buffer) => {
        for (const cb of this.messageCallbacks) {
          try {
            cb(data);
          } catch (err) {
            this.notifyError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      });

      socket.on('close', (hadError: boolean) => {
        this.open = false;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`TCP closed before connect (hadError=${hadError})`));
        }
        for (const cb of this.closeCallbacks) {
          try {
            cb(hadError ? 1006 : 1000, hadError ? 'abnormal' : 'closed');
          } catch (err) {
            this.notifyError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      });

      socket.on('error', (err: Error) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        this.notifyError(err);
      });
    });
  }

  public async disconnect(): Promise<void> {
    const socket = this.socket;
    this.open = false;
    this.socket = null;
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
  }

  public async send(data: Buffer): Promise<void> {
    if (!this.isConnected || !this.socket) {
      throw new Error('Cannot send data: TCP socket is not open');
    }
    return new Promise<void>((resolve, reject) => {
      // socket.write() callbacks can stall forever on a half-dead
      // connection (peer stopped reading but never FIN/RST) — bounded
      // writes surface the failure and destroying the socket triggers
      // the close handler so the session reconnects.
      const timer = setTimeout(() => {
        this.socket?.destroy();
        reject(new Error('TCP write timed out'));
      }, 15_000);
      this.socket!.write(data, (err) => {
        clearTimeout(timer);
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  public onMessage(callback: MessageCallback): void {
    this.messageCallbacks.push(callback);
  }

  public onClose(callback: CloseCallback): void {
    this.closeCallbacks.push(callback);
  }

  public onError(callback: ErrorCallback): void {
    this.errorCallbacks.push(callback);
  }

  private notifyError(error: Error): void {
    for (const cb of this.errorCallbacks) {
      try {
        cb(error);
      } catch {
        // avoid unhandled nested error
      }
    }
  }
}
