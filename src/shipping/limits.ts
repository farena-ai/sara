// T212 B (owner rule "no runaway processes"): every long job ship quality starts on this computer (the
// security scan's semgrep, an imported repository's install and tests, package updates) runs with a
// time limit (the caller's timeoutMs) and a CPU cap: at most 2 cores (taskset where Linux has it) at a
// lower priority (nice). Windows has neither, so there only the time limit holds.
import { sh } from './common.ts';

/** The most cores a ship-quality job may use. */
export const MAX_CORES = 2;

/** The command wrapped so it stays on at most MAX_CORES cores at a lower priority. */
export function cappedCommand(command: string, o: { platform?: NodeJS.Platform; has?: (bin: string) => boolean } = {}): string {
  const platform = o.platform ?? process.platform;
  if (platform === 'win32') return command;
  const pin = platform === 'linux' && (o.has?.('taskset') ?? false) ? `taskset -c 0-${MAX_CORES - 1} ` : '';
  return `${pin}nice -n 10 sh -c ${sh(command)}`;
}
