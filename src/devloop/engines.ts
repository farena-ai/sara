// T212 group A item C2: the two ways a debug session talks to a program, behind one interface.
// - DapEngine: a debug adapter over the Debug Adapter Protocol (src/devloop/dap.ts): netcoredbg for
//   .NET, lldb-dap (or codelldb) for Rust, debugpy for Python, js-debug for node when it is there.
// - InspectorEngine: node's own inspector (node --inspect-brk, the Chrome DevTools protocol over a
//   WebSocket), so node programs debug with nothing to install.
// Both: breakpoints by file and line, continue, step over, in and out, pause, the stack, the
// variables of a frame (one level of children) and evaluating an expression in a paused frame.
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openWebSocket } from '../net-guard.ts';
import { DapClient, DapError } from './dap.ts';

export interface DebugFrame {
  /** The frame index (0 = where it stopped). */
  index: number;
  name: string;
  /** An absolute path ('' when the frame has no file, e.g. node internals). */
  file: string;
  line: number;
}
export interface DebugVar {
  name: string;
  value: string;
  type?: string;
  /** One level of children of an object or array (first 40). */
  children?: DebugVar[];
}
export interface StopInfo {
  reason: string;
  frames: DebugFrame[];
}

export interface EngineEvents {
  stopped: (s: StopInfo) => void;
  continued: () => void;
  output: (text: string) => void;
  ended: (why: string) => void;
}

export interface DebugEngine {
  /** Starts the program with these breakpoints (absolute file → lines) and runs to the first one. */
  start(breakpoints: Map<string, number[]>, o: { stopOnEntry?: boolean }): Promise<void>;
  setBreakpoints(file: string, lines: number[]): Promise<{ line: number; verified: boolean }[]>;
  resume(): Promise<void>;
  next(): Promise<void>;
  stepIn(): Promise<void>;
  stepOut(): Promise<void>;
  pause(): Promise<void>;
  variables(frame: number): Promise<DebugVar[]>;
  evaluate(expression: string, frame: number): Promise<string>;
  stop(): Promise<void>;
}

const short = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------------------------------------------------------------- DAP

export interface DapLaunch {
  /** The adapter id the adapter expects in `initialize` (e.g. coreclr, lldb, python, pwa-node). */
  adapterId: string;
  /** The `launch` request's arguments (program, args, cwd and the adapter's own fields). */
  launch: Record<string, unknown>;
}

export class DapEngine implements DebugEngine {
  readonly #c: DapClient;
  readonly #on: EngineEvents;
  readonly #launch: DapLaunch;
  #thread = 1;
  #frames: { id: number; frame: DebugFrame }[] = [];

  constructor(input: Readable, output: Writable, launch: DapLaunch, on: EngineEvents, o: { timeoutMs?: number } = {}) {
    this.#c = new DapClient(input, output, o);
    this.#on = on;
    this.#launch = launch;
    this.#c.on('stopped', (b: Record<string, unknown>) => {
      if (typeof b.threadId === 'number') this.#thread = b.threadId;
      void this.#stack().then((frames) => on.stopped({ reason: String(b.reason ?? 'pause'), frames }), (err: Error) => on.output(`[debugger] ${err.message}\n`));
    });
    this.#c.on('continued', () => on.continued());
    this.#c.on('output', (b: Record<string, unknown>) => {
      if (b.category !== 'telemetry') on.output(String(b.output ?? ''));
    });
    this.#c.on('terminated', () => on.ended('The program ended.'));
    this.#c.on('exited', (b: Record<string, unknown>) => on.ended(`The program ended (exit code ${String(b.exitCode ?? '?')}).`));
    this.#c.on('closed', (why: string) => on.ended(why));
  }

  get client(): DapClient {
    return this.#c;
  }

  async start(breakpoints: Map<string, number[]>, o: { stopOnEntry?: boolean }): Promise<void> {
    // Listened for first: adapters often send `initialized` in the same write as the answer.
    const initialized = this.#c.waitEvent('initialized');
    initialized.catch(() => undefined);
    await this.#c.request('initialize', { clientID: 'noetrel', clientName: 'Noetrel', adapterID: this.#launch.adapterId, linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsVariableType: true, supportsRunInTerminalRequest: false });
    // Many adapters answer `launch` only after configurationDone, so it is not awaited here.
    const launched = this.#c.request('launch', { ...this.#launch.launch, ...(o.stopOnEntry ? { stopOnEntry: true, stopAtEntry: true } : {}) }, 60_000);
    launched.catch(() => undefined);
    await initialized;
    for (const [file, lines] of breakpoints) await this.setBreakpoints(file, lines);
    await this.#c.request('setExceptionBreakpoints', { filters: [] }).catch(() => undefined);
    await this.#c.request('configurationDone').catch((err: Error) => {
      if (!(err instanceof DapError)) throw err;
    });
    await launched;
  }

  async setBreakpoints(file: string, lines: number[]): Promise<{ line: number; verified: boolean }[]> {
    const r = await this.#c.request<{ breakpoints?: { line?: number; verified?: boolean }[] }>('setBreakpoints', { source: { path: file }, breakpoints: lines.map((line) => ({ line })), lines });
    return (r.breakpoints ?? []).map((b, i) => ({ line: b.line ?? lines[i], verified: b.verified !== false }));
  }

  async resume(): Promise<void> {
    await this.#c.request('continue', { threadId: this.#thread });
    this.#on.continued();
  }
  async next(): Promise<void> {
    await this.#c.request('next', { threadId: this.#thread });
  }
  async stepIn(): Promise<void> {
    await this.#c.request('stepIn', { threadId: this.#thread });
  }
  async stepOut(): Promise<void> {
    await this.#c.request('stepOut', { threadId: this.#thread });
  }
  async pause(): Promise<void> {
    await this.#c.request('pause', { threadId: this.#thread });
  }

  async #stack(): Promise<DebugFrame[]> {
    const r = await this.#c.request<{ stackFrames?: { id: number; name: string; line: number; source?: { path?: string } }[] }>('stackTrace', { threadId: this.#thread, startFrame: 0, levels: 20 });
    this.#frames = (r.stackFrames ?? []).map((f, index) => ({ id: f.id, frame: { index, name: f.name, file: f.source?.path ?? '', line: f.line } }));
    return this.#frames.map((f) => f.frame);
  }

  async #children(ref: number, depth: number): Promise<DebugVar[]> {
    const r = await this.#c.request<{ variables?: { name: string; value: string; type?: string; variablesReference?: number }[] }>('variables', { variablesReference: ref });
    const out: DebugVar[] = [];
    for (const v of (r.variables ?? []).slice(0, 40)) {
      const kids = depth > 0 && v.variablesReference ? await this.#children(v.variablesReference, depth - 1).catch(() => undefined) : undefined;
      out.push({ name: v.name, value: short(v.value), ...(v.type ? { type: v.type } : {}), ...(kids?.length ? { children: kids } : {}) });
    }
    return out;
  }

  async variables(frame: number): Promise<DebugVar[]> {
    const f = this.#frames[frame];
    if (!f) return [];
    const r = await this.#c.request<{ scopes?: { name: string; variablesReference: number; expensive?: boolean }[] }>('scopes', { frameId: f.id });
    const out: DebugVar[] = [];
    for (const s of (r.scopes ?? []).filter((x) => !x.expensive && !/^globals?$/i.test(x.name)).slice(0, 3)) out.push(...(await this.#children(s.variablesReference, 1)));
    return out.slice(0, 80);
  }

  async evaluate(expression: string, frame: number): Promise<string> {
    const f = this.#frames[frame];
    const r = await this.#c.request<{ result?: string }>('evaluate', { expression, ...(f ? { frameId: f.id } : {}), context: 'watch' });
    return short(String(r.result ?? ''), 2000);
  }

  async stop(): Promise<void> {
    if (this.#c.closed) return;
    await this.#c.request('disconnect', { terminateDebuggee: true }, 5000).catch(() => undefined);
    this.#c.close();
  }
}

// ---------------------------------------------------------------- node inspector

interface CdpFrame {
  callFrameId: string;
  functionName: string;
  url: string;
  location: { scriptId: string; lineNumber: number };
  scopeChain: { type: string; object: { objectId?: string } }[];
}
interface RemoteObject {
  type: string;
  subtype?: string;
  value?: unknown;
  description?: string;
  objectId?: string;
}

const show = (o: RemoteObject | undefined): string => {
  if (!o) return 'undefined';
  if (o.type === 'string') return JSON.stringify(o.value);
  if (o.type === 'undefined') return 'undefined';
  if ('value' in o && o.type !== 'object') return String(o.value);
  if (o.subtype === 'null') return 'null';
  return o.description ?? o.type;
};

/** A minimal Chrome DevTools protocol connection (node's own WebSocket). */
class Cdp {
  readonly #ws: WebSocket;
  #id = 1;
  readonly #waiting = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  readonly #handlers = new Map<string, (p: Record<string, unknown>) => void>();
  readonly opened: Promise<void>;
  onClose?: () => void;

  constructor(url: string) {
    this.#ws = openWebSocket(url);
    this.opened = new Promise((resolve, reject) => {
      this.#ws.addEventListener('open', () => resolve(), { once: true });
      this.#ws.addEventListener('error', () => reject(new DapError('Could not reach node’s inspector.')), { once: true });
    });
    this.#ws.addEventListener('message', (ev) => {
      let m: { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string } };
      try {
        m = JSON.parse(String(ev.data)) as typeof m;
      } catch {
        return;
      }
      if (m.id !== undefined) {
        const w = this.#waiting.get(m.id);
        this.#waiting.delete(m.id);
        if (m.error) w?.reject(new DapError(m.error.message));
        else w?.resolve(m.result ?? {});
      } else if (m.method) this.#handlers.get(m.method)?.(m.params ?? {});
    });
    this.#ws.addEventListener('close', () => {
      for (const [, w] of this.#waiting) w.reject(new DapError('The debug session has ended.'));
      this.#waiting.clear();
      this.onClose?.();
    });
  }

  on(method: string, fn: (p: Record<string, unknown>) => void): void {
    this.#handlers.set(method, fn);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.#id++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new DapError(`node did not answer ${method} in time.`));
      }, 30_000);
      timer.unref?.();
      this.#waiting.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.#ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.#waiting.delete(id);
        clearTimeout(timer);
        reject(err as Error);
      }
    });
  }

  close(): void {
    try {
      this.#ws.close();
    } catch {
      /* closed */
    }
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fileOf = (url: string): string => {
  if (!url.startsWith('file:')) return '';
  try {
    return fileURLToPath(url);
  } catch {
    return '';
  }
};

/** A node program under node's inspector (the WebSocket address read from its "Debugger listening on" line). */
export class InspectorEngine implements DebugEngine {
  readonly #url: Promise<string>;
  readonly #on: EngineEvents;
  #cdp: Cdp | undefined;
  #frames: CdpFrame[] = [];
  #bps = new Map<string, string[]>();
  #entry = true;
  #stopOnEntry = false;
  /** Script ids to their URLs (newer node leaves a call frame's url empty). */
  #scripts = new Map<string, string>();

  /** `url`: resolves with the ws:// address node printed. */
  constructor(url: Promise<string>, on: EngineEvents) {
    this.#url = url;
    this.#on = on;
  }

  async start(breakpoints: Map<string, number[]>, o: { stopOnEntry?: boolean }): Promise<void> {
    this.#stopOnEntry = o.stopOnEntry === true;
    const cdp = new Cdp(await this.#url);
    this.#cdp = cdp;
    cdp.onClose = () => this.#on.ended('The program ended.');
    await cdp.opened;
    cdp.on('Debugger.scriptParsed', (p) => {
      if (typeof p.url === 'string' && p.url.startsWith('file:')) this.#scripts.set(String(p.scriptId), p.url);
    });
    cdp.on('Debugger.paused', (p) => {
      this.#frames = (p.callFrames as CdpFrame[]) ?? [];
      const reason = String(p.reason ?? 'pause');
      // --inspect-brk stops on the first line: go on to the first breakpoint unless asked to stop there.
      if (this.#entry) {
        this.#entry = false;
        if (!this.#stopOnEntry && reason === 'Break on start') {
          void cdp.send('Debugger.resume').catch(() => undefined);
          return;
        }
      }
      const hit = (p.hitBreakpoints as string[] | undefined)?.length ? 'breakpoint' : reason === 'other' ? 'step' : reason;
      this.#on.stopped({ reason: hit, frames: this.#frames.slice(0, 20).map((f, index) => ({ index, name: f.functionName || '(anonymous)', file: fileOf(f.url || this.#scripts.get(f.location.scriptId) || ''), line: f.location.lineNumber + 1 })) });
    });
    cdp.on('Debugger.resumed', () => this.#on.continued());
    cdp.on('Runtime.consoleAPICalled', (p) => this.#on.output(`${((p.args as RemoteObject[]) ?? []).map(show).join(' ')}\n`));
    cdp.on('Runtime.exceptionThrown', (p) => this.#on.output(`${String((p.exceptionDetails as { text?: string })?.text ?? 'Exception')}\n`));
    await cdp.send('Runtime.enable');
    await cdp.send('Debugger.enable');
    for (const [file, lines] of breakpoints) await this.setBreakpoints(file, lines);
    await cdp.send('Runtime.runIfWaitingForDebugger');
  }

  async setBreakpoints(file: string, lines: number[]): Promise<{ line: number; verified: boolean }[]> {
    const cdp = this.#cdp!;
    for (const id of this.#bps.get(file) ?? []) await cdp.send('Debugger.removeBreakpoint', { breakpointId: id }).catch(() => undefined);
    const ids: string[] = [];
    const out: { line: number; verified: boolean }[] = [];
    const url = pathToFileURL(file).href;
    for (const line of lines) {
      try {
        const r = await cdp.send<{ breakpointId: string; locations: unknown[] }>('Debugger.setBreakpointByUrl', { lineNumber: line - 1, urlRegex: `^${escapeRe(url)}$|${escapeRe(file.replace(/\\/g, '/'))}$` });
        ids.push(r.breakpointId);
        out.push({ line, verified: true });
      } catch {
        out.push({ line, verified: false });
      }
    }
    this.#bps.set(file, ids);
    return out;
  }

  async resume(): Promise<void> {
    await this.#cdp!.send('Debugger.resume');
  }
  async next(): Promise<void> {
    await this.#cdp!.send('Debugger.stepOver');
  }
  async stepIn(): Promise<void> {
    await this.#cdp!.send('Debugger.stepInto');
  }
  async stepOut(): Promise<void> {
    await this.#cdp!.send('Debugger.stepOut');
  }
  async pause(): Promise<void> {
    await this.#cdp!.send('Debugger.pause');
  }

  async #props(objectId: string, depth: number): Promise<DebugVar[]> {
    const r = await this.#cdp!.send<{ result?: { name: string; value?: RemoteObject }[] }>('Runtime.getProperties', { objectId, ownProperties: true, generatePreview: false });
    const out: DebugVar[] = [];
    for (const p of (r.result ?? []).filter((x) => x.value && x.name !== '__proto__').slice(0, 40)) {
      const kids = depth > 0 && p.value?.objectId && p.value.type === 'object' && p.value.subtype !== 'null' ? await this.#props(p.value.objectId, depth - 1).catch(() => undefined) : undefined;
      out.push({ name: p.name, value: short(show(p.value)), type: p.value?.subtype ?? p.value?.type, ...(kids?.length ? { children: kids } : {}) });
    }
    return out;
  }

  async variables(frame: number): Promise<DebugVar[]> {
    const f = this.#frames[frame];
    if (!f) return [];
    const out: DebugVar[] = [];
    for (const s of f.scopeChain.filter((x) => x.type === 'local' || x.type === 'block' || x.type === 'closure').slice(0, 3)) {
      if (s.object.objectId) out.push(...(await this.#props(s.object.objectId, 1)));
    }
    return out.slice(0, 80);
  }

  async evaluate(expression: string, frame: number): Promise<string> {
    const f = this.#frames[frame];
    const r = f
      ? await this.#cdp!.send<{ result?: RemoteObject; exceptionDetails?: { text?: string } }>('Debugger.evaluateOnCallFrame', { callFrameId: f.callFrameId, expression, silent: true })
      : await this.#cdp!.send<{ result?: RemoteObject; exceptionDetails?: { text?: string } }>('Runtime.evaluate', { expression, silent: true });
    if (r.exceptionDetails) return short(`Error: ${r.result?.description ?? r.exceptionDetails.text ?? 'failed'}`, 2000);
    return short(show(r.result), 2000);
  }

  async stop(): Promise<void> {
    this.#cdp?.close();
  }
}
