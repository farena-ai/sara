// C30 (docs/ROADMAP_AFTER_3.42.md): what keeps commands away from Sara's data folder and vault key
// on computers without a sealed sandbox (Windows, a Mac whose sandbox-exec fails), and the plain
// words for "How safe are commands here". Pure: no process is started here.
//
//   - The path guard turns away a command whose text names Sara's data folder (outside the
//     workspace) or her vault key. It reads text, so it is a guard, not a wall: a program that
//     builds the path itself gets past it. The words say so.
//   - The environment scrub keeps Sara's own secrets (SARA_MASTER_KEY and similar) and anything
//     pointing into her data folder out of a command's environment.
//   - commandSafety() names the level that is really active, from the sandbox found at startup.
import { withBrand } from '../identity.ts';
import { en } from '../i18n.ts';
import type { SandboxInfo } from './sandbox.ts';

/** The vault key's file name and the variable that can carry the key itself. */
export const VAULT_KEY_NAMES = ['master.key', 'SARA_MASTER_KEY'] as const;

/** Every spelling of a folder a command might use: C:\a\b, C:/a/b, /c/a/b (Git Bash), /mnt/c/a/b (WSL). */
export function pathSpellings(dir: string): string[] {
  const clean = dir.replace(/[\\/]+$/, '');
  const fwd = clean.replace(/\\/g, '/');
  const out = new Set([clean, fwd]);
  const drive = /^([A-Za-z]):\/(.*)$/.exec(fwd);
  if (drive) {
    out.add(`/${drive[1].toLowerCase()}/${drive[2]}`);
    out.add(`/mnt/${drive[1].toLowerCase()}/${drive[2]}`);
  }
  return [...out].filter(Boolean);
}

const norm = (s: string) => s.replace(/\\\\/g, '/').replace(/\\/g, '/').toLowerCase();

export interface GuardPlaces {
  /** Sara's data folder. Without it the guard does nothing (tests and tools that pass no data folder). */
  dataDir?: string;
  /** The command's own workspace (allowed even when it lies inside the data folder). */
  workspace: string;
  /** Other folders the command is given on purpose (a skill's own folder). */
  allowed?: string[];
}

/**
 * Why a command is turned away, or undefined when it may run. A mention of the data folder is
 * allowed only when it continues into the workspace (or another allowed folder).
 */
export function privatePathGuard(command: string, p: GuardPlaces): string | undefined {
  if (!p.dataDir) return undefined;
  const text = norm(String(command ?? ''));
  const okPrefixes = [p.workspace, ...(p.allowed ?? [])].flatMap(pathSpellings).map(norm);
  for (const spelling of pathSpellings(p.dataDir).map(norm)) {
    let at = text.indexOf(spelling);
    while (at >= 0) {
      const rest = text.slice(at);
      const next = rest.charAt(spelling.length);
      // C:/data is not C:/database: only a whole folder name counts.
      const whole = next === '' || /[\s/"'`;|&)<>]/.test(next);
      if (whole && !okPrefixes.some((ok) => rest.startsWith(ok) && /^($|[\s/"'`;|&)<>])/.test(rest.slice(ok.length)))) {
        // She reads this as the command's answer: the product's name, not {brand}.
        return withBrand(en("She can't run that here: it names {brand}'s own data folder, which commands may not touch on this computer."));
      }
      at = text.indexOf(spelling, at + 1);
    }
  }
  if (/(^|[^\w.-])master\.key\b/i.test(command) || /\bSARA_MASTER_KEY\b/.test(command)) {
    return en("She can't run that here: it names Sara's vault key, which commands may not touch on this computer.");
  }
  return undefined;
}

/** Sara's own variables that must never reach a command (her key, her tokens). */
const SARA_SECRET = /^(SARA_MASTER_KEY|SARA_.*(TOKEN|KEY|SECRET|PASS(WORD)?))$/i;

/**
 * A command's environment without Sara's secrets and without anything that points into her data
 * folder (except the workspace and its own temporary folder). Values Sara adds on purpose for this
 * one command (`keep`) stay.
 */
export function scrubCommandEnv(env: NodeJS.ProcessEnv, p: GuardPlaces & { keep?: Iterable<string> }): Record<string, string> {
  const keep = new Set(p.keep ?? []);
  const data = p.dataDir ? pathSpellings(p.dataDir).map(norm) : [];
  const ok = [p.workspace, ...(p.allowed ?? [])].flatMap(pathSpellings).map(norm);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (k === 'SARA_MASTER_KEY' || (SARA_SECRET.test(k) && !keep.has(k))) continue;
    if (!keep.has(k) && data.length) {
      // PATH-like values: drop only the parts inside the data folder.
      const parts = v.split(/;/);
      const inData = (x: string) => {
        const n = norm(x.trim());
        return data.some((d) => n === d || n.startsWith(`${d}/`)) && !ok.some((o) => n === o || n.startsWith(`${o}/`));
      };
      if (parts.length > 1) {
        const left = parts.filter((x) => !inData(x));
        if (left.length !== parts.length) {
          if (left.length) out[k] = left.join(';');
          continue;
        }
      } else if (inData(v)) continue;
    }
    out[k] = v;
  }
  return out;
}

export type SafetyLevel = 'sealed' | 'partial' | 'guarded' | 'open' | 'refused';

export interface CommandSafety {
  level: SafetyLevel;
  /** One plain sentence (or two) for Settings and the doctor. */
  text: string;
}

/** "How safe are commands here", from the sandbox commands really get. */
export function commandSafety(sb: SandboxInfo, platform: NodeJS.Platform = process.platform): CommandSafety {
  if (sb.refuse) return { level: 'refused', text: en('Commands are turned away: your admin requires a container and none works here.') };
  switch (sb.mode) {
    case 'container':
      return { level: 'sealed', text: en("Sealed: commands run in a container. They see only the workspace, not {brand}'s data, her vault key or your files.") };
    case 'bwrap':
      return { level: 'sealed', text: en("Sealed: commands run in a bubblewrap box. They see only the workspace, not {brand}'s data, her vault key or your home folder.") };
    case 'seatbelt':
      return { level: 'sealed', text: en("Sealed: the macOS sandbox. Commands can change only the workspace and can't read {brand}'s data, her vault key, your home folder or keychains.") };
    case 'user':
      return { level: 'partial', text: en("Partly sealed: commands run as a separate account. They can't read {brand}'s data or vault key, only the workspace and what any account may read.") };
    default:
      break;
  }
  if (platform === 'win32' && sb.lowRun?.dataHidden) {
    return { level: 'partial', text: en("Partly sealed: commands run at low integrity. They can't read {brand}'s data folder or vault key and can't change files outside the workspace, but they can still read your other files. She asks before every command.") };
  }
  if (platform === 'win32' || platform === 'darwin') {
    return { level: 'guarded', text: en("Not sealed: commands run as you. A guard turns away commands that name {brand}'s data folder or vault key, and they get a clean environment, but a program could still read them. She asks before every command.") };
  }
  return { level: 'open', text: en('Not sealed: commands run directly on this computer and could read her data. She asks before every command.') };
}
