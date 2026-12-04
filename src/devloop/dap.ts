// T212 group A item C2: a Debug Adapter Protocol client (https://microsoft.github.io/debug-adapter-protocol/).
// The wire: messages framed by "Content-Length: N\r\n\r\n" and a JSON body, over the adapter's stdio
// (netcoredbg --interpreter=vscode, lldb-dap, debugpy's adapter) or a TCP socket (js-debug's
// dapDebugServer). Requests get their response by `request_seq`; events go to `onEvent`; a reverse
// request from the adapter (runInTerminal, startDebugging) is answered "not supported" so it never hangs.
import { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';

export interface DapMessage {
  seq: number;
  type: 'request' | 'response' | 'event';
  command?: string;
  event?: string;
  request_seq?: number;
  success?: boolean;
  message?: string;
  body?: Record<string, unknown>;
  arguments?: Record<string, unknown>;
}

/** Splits a byte stream into DAP messages (bodies can arrive in pieces or several at once). */
export class DapFramer {
  #buf = Buffer.alloc(0);
  /** Adds bytes; returns every whole message now complete. */
  push(chunk: Buffer): DapMessage[] {
    this.#buf = Buffer.concat([this.#buf, chunk]);
    const out: DapMessage[] = [];
    for (;;) {
      const head = this.#buf.indexOf('\r\n\r\n');
      if (head < 0) break;
      const len = /Content-Length:\s*(\d+)/i.exec(this.#buf.subarray(0, head).toString('ascii'))?.[1];
      if (len === undefined) {
        // Not a header (stray output): drop up to it.
        this.#buf = this.#buf.subarray(head + 4);
        continue;
      }
      const end = head + 4 + Number(len);
      if (this.#buf.length < end) break;
      const body = this.#buf.subarray(head + 4, end).toString('utf8');
      this.#buf = this.#buf.subarray(end);
      try {
        out.push(JSON.parse(body) as DapMessage);
      } catch {
        /* a broken message is skipped */
      }
    }
    if (this.#buf.length > 64 * 1024 * 1024) this.#buf = Buffer.alloc(0);
    return out;
  }
}

export function frame(msg: object): Buffer {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

export class DapError extends Error {}

/** One adapter connection. */
export class DapClient extends EventEmitter {
  #seq = 1;
  readonly #out: Writable;
  readonly #waiting = new Map<number, { resolve: (m: DapMessage) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  #closed = false;
  readonly timeoutMs: number;

  constructor(input: Readable, output: Writable, o: { timeoutMs?: number } = {}) {
    super();
    this.#out = output;
    this.timeoutMs = o.timeoutMs ?? 30_000;
    const framer = new DapFramer();
    input.on('data', (b: Buffer) => {
      for (const m of framer.push(b)) this.#take(m);
    });
    input.on('close', () => this.close('The debug adapter closed its connection.'));
    input.on('error', () => this.close('The debug adapter connection failed.'));
  }

  #take(m: DapMessage): void {
    if (m.type === 'response' && m.request_seq !== undefined) {
      const w = this.#waiting.get(m.request_seq);
      if (!w) return;
      this.#waiting.delete(m.request_seq);
      clearTimeout(w.timer);
      if (m.success === false) w.reject(new DapError(m.message || `${m.command ?? 'request'} failed`));
      else w.resolve(m);
    } else if (m.type === 'event') {
      this.emit('event', m);
      if (m.event) this.emit(m.event, m.body ?? {});
    } else if (m.type === 'request') {
      // Reverse requests (runInTerminal, startDebugging): not supported here, answered at once.
      this.#write({ type: 'response', request_seq: m.seq, success: false, command: m.command, message: 'Not supported by this client.' });
    }
  }

  #write(msg: Record<string, unknown>): void {
    if (this.#closed) return;
    this.#out.write(frame({ seq: this.#seq++, ...msg }));
  }

  /** Sends a request; resolves with the response body (rejects on failure, close or time-out). */
  request<T = Record<string, unknown>>(command: string, args?: Record<string, unknown>, timeoutMs = this.timeoutMs): Promise<T> {
    if (this.#closed) return Promise.reject(new DapError('The debug session has ended.'));
    const seq = this.#seq++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(seq);
        reject(new DapError(`The debug adapter did not answer ${command} in time.`));
      }, timeoutMs);
      timer.unref?.();
      this.#waiting.set(seq, { resolve: (m) => resolve((m.body ?? {}) as T), reject, timer });
      this.#out.write(frame({ seq, type: 'request', command, ...(args ? { arguments: args } : {}) }));
    });
  }

  /** Waits for one event (rejects after the time-out). */
  waitEvent(name: string, timeoutMs = this.timeoutMs): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off(name, on);
        reject(new DapError(`No ${name} event from the debug adapter in time.`));
      }, timeoutMs);
      timer.unref?.();
      const on = (body: Record<string, unknown>) => {
        clearTimeout(timer);
        resolve(body);
      };
      this.once(name, on);
    });
  }

  get closed(): boolean {
    return this.#closed;
  }

  close(why = 'The debug session has ended.'): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const [, w] of this.#waiting) {
      clearTimeout(w.timer);
      w.reject(new DapError(why));
    }
    this.#waiting.clear();
    this.emit('closed', why);
  }
}
