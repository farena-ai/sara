// T128 (docs/ops/NOETREL_IDS.md): the product is now called Noetrel, and every setting that was
// `SARA_X` may also be given as `NOETREL_X`. The old name keeps working forever (compose files,
// systemd units, NAS templates and scripts all say SARA_X).
//
// One step at startup, before anything reads the environment: each NOETREL_X is copied over
// SARA_X (the new name wins when both are set). Every reader (about 230 names, many read at module
// load or handed to child processes through `{ ...process.env }`) keeps reading SARA_X, so nothing
// else changes and a child process (the updater, the code runner, plugins) sees the same values.
// Importing this module does it; entry points import it first, before any other module.

export const NEW_PREFIX = 'NOETREL_';
export const OLD_PREFIX = 'SARA_';

/**
 * Copies every NOETREL_X onto SARA_X in `env` (the new name wins). An empty NOETREL_X counts as
 * set, like an empty SARA_X does. Returns the names it set. Never removes or renames anything.
 */
export function applyEnvAliases(env: NodeJS.ProcessEnv = process.env): string[] {
  const set: string[] = [];
  for (const key of Object.keys(env)) {
    if (!key.startsWith(NEW_PREFIX) || key.length === NEW_PREFIX.length) continue;
    const value = env[key];
    if (value === undefined) continue;
    const old = OLD_PREFIX + key.slice(NEW_PREFIX.length);
    if (env[old] !== value) env[old] = value;
    set.push(old);
  }
  return set;
}

/** One setting by its short name (`envValue('PORT')`): NOETREL_PORT, else SARA_PORT. */
export function envValue(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[NEW_PREFIX + name] ?? env[OLD_PREFIX + name];
}

applyEnvAliases();
