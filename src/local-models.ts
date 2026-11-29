// Phase 67: a model on this computer. Finds Ollama (http://127.0.0.1:11434: /api/version and
// /api/tags), looks at the hardware (an NVIDIA GPU through nvidia-smi, T79: AMD and Intel graphics through the Windows registry or /sys/class/drm, a Mac's
// unified memory through sysctl, the RAM through os.totalmem), recommends a model from a small
// table (docs/CHOOSING_A_MODEL.md), and downloads it with Ollama's /api/pull, with progress and
// Cancel. Nothing is installed without the owner pressing a button; on Windows the optional
// "Install Ollama with winget" runs only after an explicit click.
import { execFile, spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { arch, cpus, platform, totalmem } from 'node:os';
import { assertOnline, netFetch } from './net-guard.ts';
import type { ProviderConfig } from './providers/types.ts';
import { isCloudModelName, EMBED_MODEL_NAME } from './model-names.ts';

export const DEFAULT_OLLAMA = 'http://127.0.0.1:11434';
export const OLLAMA_DOWNLOAD = 'https://ollama.com/download';

const GB = 1024 ** 3;

export interface Hardware {
  platform: string;
  arch: string;
  /** RAM in GB (rounded to one decimal). */
  ramGb: number;
  /** W2.2: the processor (name of the first core and the number of logical cores). */
  cpu?: { name: string; cores: number };
  /** T79: the graphics card Ollama will run models on (NVIDIA, AMD or Intel), sized by its own memory. */
  gpu?: { name: string; vramGb: number; vendor?: GpuVendor; runs?: GpuRuns };
  /**
   * T79: the best graphics found, also when Ollama can't use it (it shares the main memory, its memory
   * could not be read, an Intel Mac): the guide says in plain words why the model is sized for the processor.
   */
  graphics?: Graphics;
  /** Apple silicon: the GPU shares the main memory. */
  appleSilicon?: boolean;
  /** The memory the recommendation is based on (VRAM, part of unified memory, or RAM). */
  budgetGb: number;
  /** What the budget is: 'gpu' (VRAM), 'unified' (Apple silicon) or 'cpu' (no GPU found). */
  basis: 'gpu' | 'unified' | 'cpu';
}

export type GpuVendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
/** How Ollama runs models on it: CUDA (NVIDIA), ROCm (AMD's own), Vulkan (most other AMD and Intel cards), Metal (Apple silicon), or not at all. */
export type GpuRuns = 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'none';

export interface Graphics {
  name: string;
  /** Its own memory in GB (0: could not be read). Apple silicon: the share of the main memory a model may use. */
  vramGb: number;
  vendor: GpuVendor;
  /** Built into the processor: it shares the main memory. */
  shared: boolean;
  runs: GpuRuns;
  /** Ollama runs models on it here (else the model is sized for the processor). */
  used: boolean;
}

/** One row of the table: from `minGb` of model memory up, this model. Sizes are the download. */
export interface ModelTier {
  minGb: number;
  model: string;
  /** Approximate download size in GB. */
  sizeGb: number;
  /** English (translated by the app). */
  note: string;
}

/**
 * GPU memory (or the Mac's share of unified memory) → model. Follows docs/CHOOSING_A_MODEL.md:
 * roughly 0.6 GB per billion parameters at 4 bits, plus room for the conversation.
 */
export const GPU_TIERS: readonly ModelTier[] = [
  { minGb: 0, model: 'qwen3.5:2b', sizeGb: 2.7, note: 'Small and quick: fine for short chats and memory notes; weak at tools.' },
  { minGb: 4, model: 'qwen3.5:4b', sizeGb: 3.4, note: 'Fine for everyday chat and quick jobs; weak at coding.' },
  { minGb: 8, model: 'qwen3.5:9b', sizeGb: 6.6, note: 'Usable chat and simple tools.' },
  { minGb: 12, model: 'gemma4:12b', sizeGb: 7.7, note: 'Good chat, decent tools, can see pictures.' },
  { minGb: 16, model: 'gpt-oss:20b', sizeGb: 14, note: 'Good chat and tools.' },
  { minGb: 24, model: 'qwen3.8:27b', sizeGb: 18, note: 'Strong chat, coding and tools: what the published results used.' },
];

/** No GPU found: the model runs on the processor, so smaller is kinder. */
export const CPU_TIERS: readonly ModelTier[] = [
  { minGb: 0, model: 'qwen3.5:2b', sizeGb: 2.7, note: 'Runs on the processor: slow but usable for short chats.' },
  { minGb: 16, model: 'qwen3.5:4b', sizeGb: 3.4, note: 'Runs on the processor: expect a few words a second.' },
];

/** Apple silicon: the share of unified memory left for a model next to macOS and your apps. */
export const UNIFIED_SHARE = 0.45;

export function memoryBudget(hw: Pick<Hardware, 'ramGb' | 'gpu' | 'appleSilicon'>): { budgetGb: number; basis: Hardware['basis'] } {
  if (hw.gpu) return { budgetGb: hw.gpu.vramGb, basis: 'gpu' };
  if (hw.appleSilicon) return { budgetGb: Math.round(hw.ramGb * UNIFIED_SHARE * 10) / 10, basis: 'unified' };
  return { budgetGb: hw.ramGb, basis: 'cpu' };
}

/** The biggest tier that fits the budget. */
export function recommendModel(hw: Pick<Hardware, 'budgetGb' | 'basis'>): ModelTier {
  const table = hw.basis === 'cpu' ? CPU_TIERS : GPU_TIERS;
  let pick = table[0];
  for (const t of table) if (hw.budgetGb >= t.minGb) pick = t;
  return pick;
}

type Exec = (file: string, args: string[], timeoutMs?: number) => Promise<string>;
const execText: Exec = (file, args, timeoutMs = 5000) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });

/** "NVIDIA GeForce RTX 4070, 12282" lines (MiB) → the biggest GPU. */
export function parseNvidiaSmi(out: string): { name: string; vramGb: number } | undefined {
  let best: { name: string; vramGb: number } | undefined;
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(.+?)\s*,\s*(\d+(?:\.\d+)?)\s*$/.exec(line);
    if (!m) continue;
    const vramGb = Math.round((Number(m[2]) / 1024) * 10) / 10;
    if (!best || vramGb > best.vramGb) best = { name: m[1], vramGb };
  }
  return best;
}

// ---------------------------------------------------------------- T79: AMD, Intel and Apple graphics
// Ollama's own support (docs.ollama.com/gpu, checked 2026-11): NVIDIA through CUDA; AMD through ROCm
// v7 for the cards listed below (fewer on Windows than on Linux); other AMD and Intel cards through
// Vulkan, which Ollama turns on by itself on Windows and Linux when the driver has it (on Linux the
// Vulkan driver may need installing); Apple silicon through Metal. An Intel Mac runs models on the
// processor. Graphics built into the processor share the main memory: the model is sized for the
// processor unless the computer set aside at least 4 GB for them.

const GB_ROUND = (bytes: number) => Math.round((bytes / GB) * 10) / 10;
const PCI_VENDORS: Record<string, GpuVendor> = { '10de': 'nvidia', '1002': 'amd', '1022': 'amd', '8086': 'intel', '106b': 'apple' };

/** The maker, from the PCI vendor id ("PCI\VEN_1002&…", "0x1002") or the name. */
export function vendorOf(name: string, pciId = ''): GpuVendor {
  const id = /(?:ven_|^0x)([0-9a-f]{4})/i.exec(pciId.replace(/^pci\\/i, ''))?.[1]?.toLowerCase();
  if (id && PCI_VENDORS[id]) return PCI_VENDORS[id];
  if (/nvidia|geforce|quadro|tesla/i.test(name)) return 'nvidia';
  if (/\b(amd|ati|radeon|instinct)\b/i.test(name)) return 'amd';
  if (/\bintel\b|\barc\b|iris|uhd graphics/i.test(name)) return 'intel';
  return 'other';
}

/** Built into the processor (it shares the main memory): Intel UHD/Iris/Arc in a laptop chip, AMD's "Radeon Graphics" / 780M / 8060S. */
export function sharedGraphics(name: string, vendor: GpuVendor, vramGb: number): boolean {
  if (vendor === 'intel') return !/\bArc(?:\(TM\))?\s+(?:Pro\s+)?[AB]\d{2,3}[A-Z]?\b/i.test(name) || (vramGb > 0 && vramGb < 2);
  if (vendor === 'amd') return !/\b(RX|PRO|Pro|Instinct|VII|FirePro|WX|MI\d{3}[A-Z]?)\b/.test(name) || (vramGb > 0 && vramGb < 2);
  return vendor === 'apple';
}

/** AMD cards Ollama runs through ROCm (docs.ollama.com/gpu). */
const ROCM_LINUX = /\bRX\s*(9070|9060|7900|7800|7700|7600|6950|6900|6800)|AI PRO R9[67]00|\bPRO\s+(W7[5-9]00|W6900X|W6800X?|V620)\b|Instinct|\bMI(350|300|250|210|100)/i;
const ROCM_WINDOWS = /\bRX\s*(7900|7800 XT|7700 XT|7600)|\bPRO\s+W7[5-9]00\b/i;
/** Ryzen AI processors whose built-in Radeon Ollama runs through ROCm on Linux (by the processor's name). */
const ROCM_RYZEN_AI = /Ryzen AI (Max\+? 3(95|90|85)|9 (HX )?(475|470|465|375|370|365))\b/i;

/** How Ollama runs models on this graphics on this system. */
export function ollamaRuns(g: { name: string; vendor: GpuVendor; shared: boolean }, plat: string, cpuName = ''): GpuRuns {
  if (g.vendor === 'apple') return plat === 'darwin' ? 'metal' : 'none';
  if (plat === 'darwin') return 'none';
  if (plat !== 'win32' && plat !== 'linux') return 'none';
  if (g.vendor === 'nvidia') return 'cuda';
  if (g.vendor === 'amd') {
    if (plat === 'linux' && (ROCM_LINUX.test(g.name) || (g.shared && ROCM_RYZEN_AI.test(cpuName)))) return 'rocm';
    if (plat === 'win32' && ROCM_WINDOWS.test(g.name)) return 'rocm';
    return 'vulkan';
  }
  if (g.vendor === 'intel') return 'vulkan';
  return 'none';
}

/** One graphics adapter as found, with how Ollama would use it. */
export function graphicsOf(name: string, vramGb: number, vendor: GpuVendor, plat: string, cpuName = ''): Graphics {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  const shared = sharedGraphics(clean, vendor, vramGb);
  const runs = ollamaRuns({ name: clean, vendor, shared }, plat, cpuName);
  // Too little (or unknown) memory of its own: the processor is the honest size.
  return { name: clean, vramGb, vendor, shared, runs, used: runs !== 'none' && vramGb >= 4 };
}

/** The one to size for: one Ollama uses first, then the most memory, a card before built-in graphics. */
export function bestGraphics(list: Graphics[]): Graphics | undefined {
  return [...list].sort((a, b) => Number(b.used) - Number(a.used) || b.vramGb - a.vramGb || Number(a.shared) - Number(b.shared))[0];
}

/**
 * Windows: the display adapters' own memory from the registry (`HardwareInformation.qwMemorySize`;
 * WMI's AdapterRAM stops at 4 GB), only adapters that are there now (Win32_VideoController).
 * One line each: "name|PCI\VEN_…|qwMemorySize|MemorySize".
 */
export const WINDOWS_GRAPHICS_PS = String.raw`$live = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }); $k = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'; Get-ChildItem -LiteralPath $k -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object { $p = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue; $m = $p.'HardwareInformation.MemorySize'; if ($m -is [byte[]]) { $m = [BitConverter]::ToUInt32($m, 0) }; if ($p.DriverDesc -and ($live.Count -eq 0 -or $live -contains $p.DriverDesc)) { '{0}|{1}|{2}|{3}' -f $p.DriverDesc, $p.MatchingDeviceId, $p.'HardwareInformation.qwMemorySize', $m } }; exit 0`;

/** The lines of WINDOWS_GRAPHICS_PS → the adapters (virtual and basic display adapters are 'other' and never used). */
export function parseWindowsGraphics(out: string, cpuName = ''): Graphics[] {
  const list: Graphics[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [name, id = '', q = '', m = ''] = line.split('|');
    if (!name?.trim()) continue;
    const bytes = Number(q) > 0 ? Number(q) : Number(m) > 0 ? Number(m) : 0;
    list.push(graphicsOf(name, GB_ROUND(bytes), vendorOf(name, id), 'win32', cpuName));
  }
  return list;
}

/** What Linux tells about the graphics: /sys/class/drm (tests pass a fake). */
export interface SysFs {
  list: (dir: string) => string[];
  read: (path: string) => string | null;
}
const realSysFs: SysFs = {
  list: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
  read: (path) => {
    try {
      return readFileSync(path, 'utf8').trim();
    } catch {
      return null;
    }
  },
};

/** `lspci -mm` lines (slot "class" "vendor" "device" …) → slot → the maker and the name in brackets ("Navi 21 [Radeon RX 6800/6800 XT / 6900 XT]"). */
export function parseLspci(out: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of out.split(/\r?\n/)) {
    const f = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    if (f.length < 3 || !/VGA|3D|Display/i.test(f[0])) continue;
    const vendor = /\[(AMD|ATI|AMD\/ATI)\]/.test(f[1]) ? 'AMD' : /intel/i.test(f[1]) ? 'Intel' : /nvidia/i.test(f[1]) ? 'NVIDIA' : '';
    const inner = /\[([^\]]+)\]\s*$/.exec(f[2])?.[1] ?? f[2];
    names.set(line.slice(0, line.indexOf(' ')).trim(), `${vendor} ${inner}`.trim());
  }
  return names;
}

/** `rocm-smi --showproductname --json` → the cards' names in order. */
export function parseRocmSmi(out: string): string[] {
  try {
    const j = JSON.parse(out) as Record<string, Record<string, string>>;
    return Object.keys(j)
      .filter((k) => /^card\d+$/.test(k))
      .map((k) => j[k]['Card Series'] || j[k]['Card series'] || j[k]['Card Model'] || '')
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Linux: every /sys/class/drm/cardN with its PCI vendor, AMD's own memory (mem_info_vram_total), the name from rocm-smi or lspci. */
export async function linuxGraphics(run: Exec, fs: SysFs = realSysFs, cpuName = ''): Promise<Graphics[]> {
  const cards = fs.list('/sys/class/drm').filter((c) => /^card\d+$/.test(c)).sort();
  if (!cards.length) return [];
  const rocm = parseRocmSmi(await run('rocm-smi', ['--showproductname', '--json']).catch(() => ''));
  const pci = parseLspci(await run('lspci', ['-mm']).catch(() => ''));
  const list: Graphics[] = [];
  let amdSeen = 0;
  for (const c of cards) {
    const dev = `/sys/class/drm/${c}/device`;
    const vendorId = fs.read(`${dev}/vendor`) ?? '';
    const vendor = vendorOf('', vendorId);
    if (vendor === 'nvidia' || vendor === 'other') continue; // NVIDIA: nvidia-smi already looked
    const slot = (fs.read(`${dev}/uevent`) ?? '').match(/PCI_SLOT_NAME=(?:[0-9a-f]{4}:)?(\S+)/i)?.[1] ?? '';
    const vram = Number(fs.read(`${dev}/mem_info_vram_total`) ?? 0);
    const own = fs.read(`${dev}/product_name`) || '';
    const name = own || (vendor === 'amd' ? rocm[amdSeen] : '') || pci.get(slot) || (vendor === 'amd' ? 'AMD graphics' : 'Intel graphics');
    if (vendor === 'amd') amdSeen++;
    list.push(graphicsOf(name, vram > 0 ? GB_ROUND(vram) : 0, vendor, 'linux', cpuName));
  }
  return list;
}

let graphicsCache: { at: number; key: string; list: Graphics[] } | undefined;

/** Looks at this computer. Never fails: what it can't find is left out. */
export async function detectHardware(opts: { exec?: Exec; platform?: string; arch?: string; totalmem?: number; cpus?: { model: string }[]; sysfs?: SysFs } = {}): Promise<Hardware> {
  const run = opts.exec ?? execText;
  const plat = opts.platform ?? platform();
  const cpu = opts.arch ?? arch();
  let ram = opts.totalmem ?? totalmem();
  let gpu: Hardware['gpu'];
  let graphics: Graphics | undefined;
  let appleSilicon = false;
  const cores = (() => {
    try {
      return opts.cpus ?? cpus();
    } catch {
      return [];
    }
  })();
  const cpuName = String(cores[0]?.model ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (plat === 'darwin') {
    appleSilicon = cpu === 'arm64';
    const mem = await run('sysctl', ['-n', 'hw.memsize']).catch(() => '');
    if (Number(mem.trim()) > 0) ram = Number(mem.trim());
  } else {
    const out = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']).catch(() => '');
    const nv = parseNvidiaSmi(out);
    if (nv) {
      gpu = { ...nv, vendor: 'nvidia', runs: 'cuda' };
      graphics = { ...nv, vendor: 'nvidia', shared: false, runs: 'cuda', used: true };
    } else if (plat === 'win32' || plat === 'linux') {
      // No NVIDIA card: AMD or Intel (read once every ten minutes; it costs a PowerShell start on Windows).
      const key = `${plat}|${cpuName}`;
      const cached = !opts.exec && graphicsCache && graphicsCache.key === key && Date.now() - graphicsCache.at < 600_000 ? graphicsCache.list : undefined;
      const list =
        cached ??
        (plat === 'win32'
          ? parseWindowsGraphics(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_GRAPHICS_PS], 20_000).catch(() => ''), cpuName)
          : await linuxGraphics(run, opts.sysfs, cpuName).catch(() => []));
      if (!opts.exec) graphicsCache = { at: Date.now(), key, list };
      graphics = bestGraphics(list);
      if (graphics?.used) gpu = { name: graphics.name, vramGb: graphics.vramGb, vendor: graphics.vendor, runs: graphics.runs };
    }
  }
  const proc = cores.length ? { cpu: { name: cpuName, cores: cores.length } } : {};
  const base = { platform: plat, arch: cpu, ramGb: Math.round((ram / GB) * 10) / 10, ...proc, ...(gpu ? { gpu } : {}), ...(appleSilicon ? { appleSilicon } : {}) };
  const budget = memoryBudget(base);
  // Apple silicon: the graphics share the main memory; the share a model may use counts as its graphics memory.
  if (appleSilicon) {
    const brand = (await run('sysctl', ['-n', 'machdep.cpu.brand_string']).catch(() => '')).trim();
    graphics = { name: (brand || cpuName || 'Apple silicon').slice(0, 80), vramGb: budget.budgetGb, vendor: 'apple', shared: true, runs: 'metal', used: true };
  }
  return { ...base, ...(graphics ? { graphics } : {}), ...budget };
}

export interface OllamaModel {
  name: string;
  sizeGb: number;
  /** Runs on Ollama's servers (Ollama Cloud), not this computer. */
  cloud: boolean;
}

export interface OllamaStatus {
  found: boolean;
  url: string;
  version?: string;
  models: OllamaModel[];
}

/** Ollama's own address (no /v1) for a provider, or the default. */
export function ollamaRoot(providers: ProviderConfig[]): string {
  const p = providers.find((x) => x.kind === 'openai-compatible' && /^https?:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\]):11434\b/i.test(x.baseUrl));
  return p ? p.baseUrl.replace(/\/v1\/?$/, '').replace(/\/+$/, '') : DEFAULT_OLLAMA;
}

export async function detectOllama(root = DEFAULT_OLLAMA, fetchImpl: typeof fetch = netFetch): Promise<OllamaStatus> {
  try {
    const v = await fetchImpl(`${root}/api/version`, { signal: AbortSignal.timeout(3000) });
    if (!v.ok) return { found: false, url: root, models: [] };
    const version = String(((await v.json().catch(() => ({}))) as { version?: unknown }).version ?? '') || undefined;
    const t = await fetchImpl(`${root}/api/tags`, { signal: AbortSignal.timeout(5000) });
    const j = (await t.json().catch(() => ({}))) as { models?: { name?: string; model?: string; size?: number; remote_host?: string }[] };
    const models = (j.models ?? []).map((m) => {
      const name = String(m.name ?? m.model ?? '');
      return { name, sizeGb: Math.round(((m.size ?? 0) / GB) * 10) / 10, cloud: Boolean(m.remote_host) || isCloudModelName(name) };
    });
    return { found: true, url: root, ...(version ? { version } : {}), models: models.filter((m) => m.name) };
  } catch {
    return { found: false, url: root, models: [] };
  }
}

/** Models that really run here (not Ollama Cloud, not embedding-only). */
export const chatModels = (models: OllamaModel[]): OllamaModel[] => models.filter((m) => !m.cloud && !EMBED_MODEL_NAME.test(m.name));

// ---------- downloading a model ----------

export interface PullStatus {
  model: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  /** 0..100 (whole download), or null before the sizes are known. */
  percent: number | null;
  completedBytes: number;
  totalBytes: number;
  /** Ollama's latest status line ("pulling 3f8e…", "verifying sha256 digest"…). */
  stage: string;
  error?: string;
  startedAt: string;
}

/**
 * Reads Ollama's /api/pull stream: one JSON object a line, per layer `digest`, `total`,
 * `completed`; `{"status":"success"}` at the end, `{"error":…}` on failure.
 */
export class PullProgress {
  readonly #layers = new Map<string, { total: number; completed: number }>();
  #buf = '';
  stage = '';
  done = false;
  error: string | undefined;

  /** Feeds a piece of the stream (lines may be split anywhere). */
  push(chunk: string): void {
    this.#buf += chunk;
    let i: number;
    while ((i = this.#buf.indexOf('\n')) >= 0) {
      this.line(this.#buf.slice(0, i));
      this.#buf = this.#buf.slice(i + 1);
    }
  }

  /** The end of the stream (a last line without a newline). */
  end(): void {
    if (this.#buf.trim()) this.line(this.#buf);
    this.#buf = '';
  }

  line(raw: string): void {
    const text = raw.trim();
    if (!text) return;
    let j: { status?: unknown; digest?: unknown; total?: unknown; completed?: unknown; error?: unknown };
    try {
      j = JSON.parse(text) as typeof j;
    } catch {
      return; // not JSON: ignored
    }
    if (typeof j.error === 'string' && j.error) {
      this.error = j.error.slice(0, 300);
      return;
    }
    if (typeof j.status === 'string') this.stage = j.status.slice(0, 120);
    if (typeof j.digest === 'string' && Number(j.total) > 0) {
      const prev = this.#layers.get(j.digest);
      const completed = Math.max(prev?.completed ?? 0, Number(j.completed) || 0);
      this.#layers.set(j.digest, { total: Number(j.total), completed: Math.min(completed, Number(j.total)) });
    }
    if (j.status === 'success') this.done = true;
  }

  get totalBytes(): number {
    let n = 0;
    for (const l of this.#layers.values()) n += l.total;
    return n;
  }

  get completedBytes(): number {
    let n = 0;
    for (const l of this.#layers.values()) n += l.completed;
    return n;
  }

  get percent(): number | null {
    if (this.done) return 100;
    const t = this.totalBytes;
    return t ? Math.min(99, Math.floor((this.completedBytes / t) * 100)) : null;
  }
}

/** One download at a time for the whole server. */
export class ModelPuller {
  #status: PullStatus | undefined;
  #ctl: AbortController | undefined;
  readonly #fetch: typeof fetch;
  /** Called once a download finished (the server then picks the model). */
  onDone: ((model: string) => void) | undefined;

  constructor(fetchImpl: typeof fetch = netFetch) {
    this.#fetch = fetchImpl;
  }

  status(): PullStatus | undefined {
    return this.#status ? { ...this.#status } : undefined;
  }

  get running(): boolean {
    return this.#status?.state === 'running';
  }

  /** Starts downloading; returns at once. The progress is in status(). */
  start(root: string, model: string): PullStatus {
    if (this.running) throw new Error('A download is already running.');
    if (!/^[\w.\-/:]{1,200}$/.test(model) || isCloudModelName(model)) throw new Error('That is not a model name Ollama can download here.');
    const ctl = new AbortController();
    this.#ctl = ctl;
    const st: PullStatus = { model, state: 'running', percent: null, completedBytes: 0, totalBytes: 0, stage: 'starting', startedAt: new Date().toISOString() };
    this.#status = st;
    void this.#run(root, model, st, ctl.signal);
    return { ...st };
  }

  cancel(): boolean {
    if (!this.running) return false;
    this.#ctl?.abort();
    return true;
  }

  async #run(root: string, model: string, st: PullStatus, signal: AbortSignal): Promise<void> {
    const prog = new PullProgress();
    const sync = () => {
      st.percent = prog.percent;
      st.completedBytes = prog.completedBytes;
      st.totalBytes = prog.totalBytes;
      st.stage = prog.stage || st.stage;
    };
    try {
      const res = await this.#fetch(`${root}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true }), signal });
      if (!res.ok || !res.body) throw new Error(`Ollama answered HTTP ${res.status}.`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        prog.push(dec.decode(value, { stream: true }));
        sync();
        if (prog.error) break;
      }
      prog.end();
      sync();
      if (prog.error) throw new Error(prog.error);
      if (!prog.done) throw new Error('The download stopped before Ollama said it was finished.');
      st.state = 'done';
      st.percent = 100;
      this.onDone?.(model);
    } catch (err) {
      if (signal.aborted) st.state = 'cancelled';
      else {
        st.state = 'error';
        st.error = (err as Error).message.slice(0, 300);
      }
    }
  }
}

// ---------- installing Ollama on Windows (only after an explicit click) ----------

export interface InstallStatus {
  state: 'running' | 'done' | 'error';
  output: string;
}

let install: InstallStatus | undefined;

export const installStatus = (): InstallStatus | undefined => (install ? { ...install } : undefined);

/** `winget install Ollama.Ollama` (Windows only). Never called without the owner's click. */
export function installOllamaWithWinget(run: typeof spawn = spawn): InstallStatus {
  if (platform() !== 'win32') throw new Error('winget is only on Windows. Download Ollama from ollama.com/download.');
  assertOnline('Installing Ollama');
  if (install?.state === 'running') return { ...install };
  const st: InstallStatus = { state: 'running', output: '' };
  install = st;
  const p = run('winget', ['install', '-e', '--id', 'Ollama.Ollama', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const take = (d: Buffer) => (st.output = (st.output + d.toString('utf8')).replace(/[\r\b]+/g, '\n').slice(-4000));
  p.stdout?.on('data', take);
  p.stderr?.on('data', take);
  p.on('error', (err) => {
    st.state = 'error';
    st.output += `\n${err.message}`;
  });
  p.on('close', (code) => {
    if (st.state === 'running') st.state = code === 0 ? 'done' : 'error';
  });
  return { ...st };
}
