// T212 C17 (owner, 2026-12-04): language packs. Go, Java, Kotlin, PHP and Python, installed the way the
// .NET SDK and Rust are (src/devtools.ts): ALWAYS after the owner's OK on the approval card, then
//   - helper: a Linux server with the root updater: the request "langs" with the packs; the updater
//     runs deploy/install-devtools.sh --langs in the background (low priority, two cores, two hours at
//     most) and writes langs.json, which this list reads;
//   - programs: Windows and macOS: the program installer (winget / Homebrew; src/prereqs), one program
//     after the other (Kotlin on Windows is a link: there is no winget package for kotlinc);
//   - manual: Docker and a Linux run without the root helper: the exact lines.
// No Swift and nothing that needs a Mac (the owner parked the Mac build). Each pack also says whether its
// language server (src/lsp.ts) is there, so code reading in that language works.
import type { AppContext } from '../chat.ts';
import { devtoolsHow, DevtoolsError, LANG_PACK_IDS, manualLangLines, readLangsRecord, requestLangPacks, type LangPackId, type LangsRecord } from '../devtools.ts';
import { findOnPath } from '../lsp.ts';
import type { ProgramId } from '../prereqs/catalog.ts';
import { prereqService } from '../routes/prereqs.ts';
import { getConfig, setConfig } from '../platform/common.ts';
import { LangError } from './store.ts';

export interface PackInfo {
  id: LangPackId;
  name: string;
  /** The programs the pack is (the installer's ids). */
  programs: ProgramId[];
  /** Its language server (src/lsp.ts), when there is one. */
  lsp?: string;
  /** For her (English; the page has its own words). */
  what: string;
}

export const PACKS: Record<LangPackId, PackInfo> = {
  go: { id: 'go', name: 'Go', programs: ['go'], lsp: 'gopls', what: 'the Go toolchain (go build, go test)' },
  java: { id: 'java', name: 'Java', programs: ['jdk'], lsp: 'jdtls', what: 'a Java JDK (javac, Gradle and Maven builds)' },
  kotlin: { id: 'kotlin', name: 'Kotlin', programs: ['jdk', 'kotlin'], lsp: 'kotlin-language-server', what: 'a JDK and the Kotlin compiler (Kotlin projects build with Gradle)' },
  php: { id: 'php', name: 'PHP', programs: ['php'], lsp: 'intelephense', what: 'PHP with Composer' },
  python: { id: 'python', name: 'Python', programs: ['python'], lsp: 'pyright-langserver', what: 'Python 3 with venv and pip' },
};

export type PackState = 'ok' | 'missing' | 'old' | 'installing';
export interface PackStatus {
  id: LangPackId;
  name: string;
  what: string;
  state: PackState;
  version?: string;
  /** Each program of the pack and whether it is there. */
  programs: { id: ProgramId; name: string; found: boolean; version?: string }[];
  lsp?: { bin: string; found: boolean };
  /** The last server run's note for this pack (helper only). */
  note?: string;
}
export interface PacksView {
  how: 'helper' | 'programs' | 'manual';
  packs: PackStatus[];
  /** The last language pack run of the root helper. */
  record: LangsRecord | null;
  /** manual: the lines for all missing packs. */
  lines?: string[];
}

/** The packs and what is there (cached a few seconds by the installer service). */
export function packsView(app: AppContext): PacksView {
  const svc = prereqService(app);
  const how = devtoolsHow();
  const record = how === 'helper' ? readLangsRecord(app.now()) : null;
  const asked = getConfig<LangPackId[]>(app, 0, 'langs-asked') ?? [];
  const packs = LANG_PACK_IDS.map((id): PackStatus => {
    const info = PACKS[id];
    const programs = info.programs.map((pid) => {
      const d = svc.detect(pid);
      const st = svc.status([pid])[0];
      return { id: pid, name: st.name, found: d.found && !d.old, ...(d.version ? { version: d.version } : {}) };
    });
    const any = info.programs.map((pid) => svc.detect(pid));
    const r = record?.packs[id];
    const installing = record?.state === 'running' && asked.includes(id) && !r;
    // Kotlin is usable with a JDK (Gradle brings Kotlin); kotlinc only adds scripts and small programs.
    const needed = id === 'kotlin' ? programs.filter((p) => p.id === 'jdk') : programs;
    const state: PackState = installing ? 'installing' : needed.every((p) => p.found) ? 'ok' : any.some((d) => d.old) ? 'old' : 'missing';
    const version = programs.find((p) => p.id !== 'jdk' && p.version)?.version ?? programs[0]?.version;
    return { id, name: info.name, what: info.what, state, ...(version ? { version } : {}), programs, ...(info.lsp ? { lsp: { bin: info.lsp, found: Boolean(findOnPath(info.lsp)) } } : {}), ...(r?.note ? { note: r.note } : {}) };
  });
  const missing = packs.filter((p) => p.state !== 'ok').map((p) => p.id);
  return { how, packs, record, ...(how === 'manual' && missing.length ? { lines: manualLangLines(missing) } : {}) };
}

/** Clean pack ids from a request (refuses unknown ones and Swift with a plain reason). */
export function cleanPacks(raw: unknown): LangPackId[] {
  const list = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[\s,]+/)).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  if (list.some((x) => x === 'swift')) throw new LangError('Swift needs a Mac, and the Mac build is parked. Go, Java, Kotlin, PHP and Python can be installed here.', 400);
  const bad = list.filter((x) => !(LANG_PACK_IDS as readonly string[]).includes(x));
  if (bad.length) throw new LangError(`Unknown language pack: ${bad.join(', ')}. There are: ${LANG_PACK_IDS.join(', ')}.`);
  if (!list.length) throw new LangError(`Pick a language pack: ${LANG_PACK_IDS.join(', ')}.`);
  return [...new Set(list)] as LangPackId[];
}

/** The approval card's line (the caller asks first; nothing installs before the OK). */
export function packsSummary(packs: LangPackId[]): string {
  const how = devtoolsHow();
  const names = packs.map((p) => PACKS[p].name).join(', ');
  return how === 'helper' ? `Install the language packs ${names} on this server (in the background, with the package manager)` : `Install the language packs ${names} on this computer (with the program installer)`;
}

/**
 * Installs the packs. Called only after the owner's OK (the route's approval card, or her tool's card).
 * Returns one plain line per step.
 */
export async function installPacks(app: AppContext, packs: LangPackId[], who = 'owner'): Promise<string> {
  const how = devtoolsHow();
  if (how === 'manual') return `This server installs language packs by hand: ${manualLangLines(packs).join(' ; ')}`;
  if (how === 'helper') {
    try {
      requestLangPacks(app, packs, app.now());
      setConfig(app, 0, 'langs-asked', packs);
    } catch (err) {
      if (err instanceof DevtoolsError) throw new LangError(err.message, err.status);
      throw err;
    }
    return `The language packs (${packs.map((p) => PACKS[p].name).join(', ')}) are installing on the server in the background. The Toolchain card shows the result.`;
  }
  const svc = prereqService(app);
  const out: string[] = [];
  const seen = new Set<ProgramId>();
  for (const pack of packs) {
    for (const id of PACKS[pack].programs) {
      if (seen.has(id)) continue;
      seen.add(id);
      const d = svc.detect(id);
      if (d.found && !d.old) {
        out.push(`${svc.status([id])[0].name}: already there.`);
        continue;
      }
      const card = svc.propose(id, who);
      if (!('id' in card)) {
        out.push(`${card.name}: install by hand${card.manual ? ` (${card.manual.url})` : ''}.`);
        continue;
      }
      const job = svc.approve(card.id, who);
      const end = await svc.settled(job.id);
      out.push(`${card.name}: ${!end ? 'installing' : end.state === 'ok' ? 'installed' : `ended ${end.state}`}.`);
    }
  }
  return out.join(' ');
}

/** Her words for the packs. */
export function packsText(v: PacksView): string {
  const lines = v.packs.map((p) => `- ${p.name}: ${p.state}${p.version ? ` (${p.version})` : ''}: ${p.what}${p.lsp ? `; language server ${p.lsp.bin}: ${p.lsp.found ? 'there' : 'not installed'}` : ''}${p.note ? `. ${p.note}` : ''}`);
  const how = v.how === 'helper' ? 'On this server they install in the background through the root updater.' : v.how === 'programs' ? 'Here they install with the program installer.' : `Here they are installed by hand${v.lines ? `: ${v.lines.join(' ; ')}` : '.'}`;
  return [`Language packs (${how} Swift is not offered: it needs a Mac, which is parked.)`, ...lines, 'Install with language_pack action install (asks the owner first).'].join('\n');
}
