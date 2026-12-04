// T212 group A item C2: which debugger runs which program, how it is found and how it is installed.
// node needs nothing (its own inspector); .NET uses netcoredbg, Rust lldb-dap (lldb-vscode on older
// LLVM), Python debugpy. The toolchain doctor (src/platform/toolchain.ts) lists the ones a project's
// stack needs under "For debugging" with the lines to install them; nothing is installed without the
// owner.
import { spawnSync } from 'node:child_process';
import { extname } from 'node:path';
import { findOnPath } from '../lsp.ts';

export type AdapterId = 'node' | 'dotnet' | 'rust' | 'python';
export const ADAPTERS: readonly AdapterId[] = ['node', 'dotnet', 'rust', 'python'];

export interface AdapterInfo {
  id: AdapterId;
  name: string;
  /** What the program field should name. */
  program: string;
  /** Found on this computer (node: always). */
  found: boolean;
  /** The command that runs the adapter (when found). */
  command?: string;
  /** Install lines for the toolchain doctor and her answers (when missing). */
  install?: { url: string; lines: string[] };
}

export const ADAPTER_INSTALL: Record<Exclude<AdapterId, 'node'>, { url: string; lines: Partial<Record<'linux' | 'win32' | 'darwin' | 'any', string[]>> }> = {
  python: { url: 'https://github.com/microsoft/debugpy', lines: { any: ['python3 -m pip install --user debugpy'], win32: ['py -m pip install --user debugpy'] } },
  dotnet: { url: 'https://github.com/Samsung/netcoredbg/releases', lines: { any: ['Download netcoredbg for your system from its releases page, unpack it and put the netcoredbg folder on your PATH.'] } },
  rust: { url: 'https://lldb.llvm.org/resources/lldbdap.html', lines: { linux: ['sudo apt install lldb   (or: sudo dnf install lldb)'], win32: ['winget install LLVM.LLVM'], darwin: ['xcode-select --install'] } },
};

/** The debugger for a program, from its file name (undefined: say which). */
export function adapterFor(program: string): AdapterId | undefined {
  const ext = extname(program).toLowerCase();
  if (['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'].includes(ext)) return 'node';
  if (ext === '.py') return 'python';
  if (ext === '.dll') return 'dotnet';
  if (ext === '' || ext === '.exe') return /(^|[\\/])target[\\/](debug|release)[\\/]/.test(program) ? 'rust' : undefined;
  return undefined;
}

/** Stand-ins for tests (a fake adapter command per id). */
export const adapterDeps: { override?: Partial<Record<AdapterId, { cmd: string; args: string[] }>>; python?: () => string | undefined } = {};

let pyCache: { at: number; cmd: string | undefined } | undefined;
/** A Python that has debugpy (cached a minute). */
function pythonWithDebugpy(): string | undefined {
  if (adapterDeps.python) return adapterDeps.python();
  if (pyCache && Date.now() - pyCache.at < 60_000) return pyCache.cmd;
  let cmd: string | undefined;
  for (const py of process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python']) {
    if (!findOnPath(py)) continue;
    const r = spawnSync(py, ['-c', 'import debugpy'], { timeout: 5000, windowsHide: true, stdio: 'ignore' });
    if (r.status === 0) {
      cmd = py;
      break;
    }
  }
  pyCache = { at: Date.now(), cmd };
  return cmd;
}

/** How to start an adapter here (undefined: not installed). node is not an adapter (the inspector). */
export function adapterCommand(id: Exclude<AdapterId, 'node'>): { cmd: string; args: string[] } | undefined {
  const o = adapterDeps.override?.[id];
  if (o) return o;
  if (id === 'dotnet') {
    const bin = findOnPath('netcoredbg');
    return bin ? { cmd: bin, args: ['--interpreter=vscode'] } : undefined;
  }
  if (id === 'rust') {
    const bin = findOnPath('lldb-dap') ?? findOnPath('lldb-vscode');
    return bin ? { cmd: bin, args: [] } : undefined;
  }
  const direct = findOnPath('debugpy-adapter');
  if (direct) return { cmd: direct, args: [] };
  const py = pythonWithDebugpy();
  return py ? { cmd: py, args: ['-m', 'debugpy.adapter'] } : undefined;
}

const installFor = (id: Exclude<AdapterId, 'node'>, os = process.platform): { url: string; lines: string[] } => {
  const x = ADAPTER_INSTALL[id];
  return { url: x.url, lines: x.lines[os as 'linux'] ?? x.lines.any ?? [] };
};

/** Every debugger and whether it is here (for the Debug card and her tool). */
export function adapterList(): AdapterInfo[] {
  const what: Record<AdapterId, [string, string]> = {
    node: ['node (built-in inspector)', 'a .js or .ts file, e.g. src/index.js'],
    dotnet: ['.NET (netcoredbg)', 'the built .dll, e.g. bin/Debug/net10.0/App.dll'],
    rust: ['Rust (lldb-dap)', 'the built program, e.g. target/debug/app'],
    python: ['Python (debugpy)', 'a .py file, e.g. app.py'],
  };
  return ADAPTERS.map((id) => {
    if (id === 'node') return { id, name: what[id][0], program: what[id][1], found: true, command: process.execPath };
    const c = adapterCommand(id);
    return { id, name: what[id][0], program: what[id][1], found: Boolean(c), ...(c ? { command: [c.cmd, ...c.args].join(' ') } : { install: installFor(id) }) };
  });
}

/** The `launch` arguments each adapter expects. */
export function launchArgs(id: Exclude<AdapterId, 'node'>, program: string, args: string[], cwd: string): { adapterId: string; launch: Record<string, unknown> } {
  if (id === 'dotnet') return { adapterId: 'coreclr', launch: { name: 'Noetrel', type: 'coreclr', request: 'launch', program, args, cwd, stopAtEntry: false, console: 'internalConsole' } };
  if (id === 'rust') return { adapterId: 'lldb', launch: { name: 'Noetrel', type: 'lldb', request: 'launch', program, args, cwd, stopOnEntry: false } };
  return { adapterId: 'python', launch: { name: 'Noetrel', type: 'python', request: 'launch', program, args, cwd, console: 'internalConsole', justMyCode: true, stopOnEntry: false } };
}
