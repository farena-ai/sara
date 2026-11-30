// T87: `sara companion connect <name or id> <discord|telegram|plugin> --token-stdin` and
// `sara companion connections <name or id>`: a companion's own chat connections set on a server
// without the web page, and listed without any secret. The token is read from stdin (never an
// argument, so it is not in the shell history or the process list), stored under her own vault
// name, and never printed. A token another companion already has is refused, naming her.
import { BRAND } from './identity.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { CompanionSettings, companionDirs, MAIN_ID } from './companions.ts';
import { CHAT_KINDS, connectBot, ConnectError, connectionsOf, pluginSecretKey, setChatPeers, type ChatKind } from './bridges/own-bots.ts';
import type { SettingsStore } from './settings.ts';
import type { Vault } from './vault.ts';

export interface CompanionCliDeps {
  dataDir: string;
  /** The app's own folder (the built-in plugins' manifests are in plugins/<id>/). */
  root: string;
  settings: SettingsStore;
  vault: Vault;
  /** The main companion's name when she has no persona.json of her own. */
  defaultName: string;
  readStdin: () => Promise<string>;
  out: (line: string) => void;
  err: (line: string) => void;
}

interface Who {
  id: string;
  name: string;
  app: AppContext;
}

const nameIn = (file: string): string | undefined => {
  try {
    return existsSync(file) ? String((JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown }).name ?? '') || undefined : undefined;
  } catch {
    return undefined;
  }
};

/** Every companion of the owner's, the main one first, each as a small app (settings, vault, name). */
export function cliCompanions(d: Pick<CompanionCliDeps, 'dataDir' | 'settings' | 'vault' | 'defaultName'>): Who[] {
  const mk = (id: string, dir: string, name: string, settings: SettingsStore): Who => ({ id, name, app: { companionId: id, dataDir: dir, persona: { name }, settings, vault: d.vault } as unknown as AppContext });
  const out = [mk(MAIN_ID, d.dataDir, nameIn(join(d.dataDir, 'persona.json')) ?? d.defaultName, d.settings)];
  for (const c of companionDirs(d.dataDir)) out.push(mk(c.id, c.dir, nameIn(join(c.dir, 'persona.json')) ?? c.id, new CompanionSettings(c.dir, d.settings)));
  return out;
}

function find(list: Who[], q: string): Who | Who[] | undefined {
  const byId = list.find((c) => c.id === q);
  if (byId) return byId;
  const named = list.filter((c) => c.name.toLowerCase() === q.trim().toLowerCase());
  return named.length === 1 ? named[0] : named.length ? named : undefined;
}

/** A built-in plugin's secret settings (its manifest), for a plugin connection. */
function pluginSecrets(root: string, id: string): { name: string; keys: string[] } | undefined {
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(id)) return undefined;
  const f = join(root, 'plugins', id, 'sara-plugin.json');
  if (!existsSync(f)) return undefined;
  const m = JSON.parse(readFileSync(f, 'utf8')) as { name?: string; settings?: { key: string; type: string }[] };
  return { name: m.name ?? id, keys: (m.settings ?? []).filter((s) => s.type === 'secret').map((s) => s.key) };
}

const USAGE = [
  'Usage:',
  '  sara companion connect <name or id> <discord|telegram|signal|whatsapp|matrix|slack|teams|email|imessage> --token-stdin [--key <setting>]',
  '      reads the token from stdin, stores it as that companion\'s own and (Discord, Telegram) switches it on',
  '  sara companion connections <name or id>     lists what is set (never a secret)',
  '  sara companion list                          lists the companions',
];

export async function runCompanionCli(args: string[], d: CompanionCliDeps): Promise<number> {
  const [cmd, who, kind] = args;
  const list = cliCompanions(d);
  // Tokens are compared with every companion here (the running server compares again when it starts her bot).
  setChatPeers(() => list.map((c) => c.app));
  if (cmd === 'list') {
    for (const c of list) d.out(`${c.id}\t${c.name}${c.id === MAIN_ID ? ' (first companion)' : ''}`);
    return 0;
  }
  if ((cmd !== 'connect' && cmd !== 'connections') || !who) {
    for (const l of USAGE) d.err(l);
    return 2;
  }
  const hit = find(list, who);
  if (!hit) {
    d.err(`No companion called "${who}". These are here: ${list.map((c) => `${c.name} (${c.id})`).join(', ')}.`);
    return 1;
  }
  if (Array.isArray(hit)) {
    d.err(`More than one companion is called "${who}": use her id (${hit.map((c) => c.id).join(', ')}).`);
    return 1;
  }
  const c = hit;
  if (cmd === 'connections') {
    d.out(`${c.name} (${c.id}):`);
    for (const v of connectionsOf(c.app)) d.out(`  ${v.kind}: ${v.token ? 'token set' : 'no token'}, ${v.enabled ? 'on' : 'off'}, ${v.linked ? 'linked to the owner' : 'not linked yet'}`);
    const plugins = ((c.app.settings.get() as { plugins?: Record<string, { enabled?: boolean }> }).plugins ?? {}) as Record<string, { enabled?: boolean }>;
    for (const [id, p] of Object.entries(plugins)) {
      const sec = pluginSecrets(d.root, id);
      const set = sec?.keys.filter((k) => Boolean(d.vault.get(pluginSecretKey(id, k, c.id)))) ?? [];
      d.out(`  ${id}: ${p?.enabled ? 'on' : 'off'}${sec?.keys.length ? `, ${set.length ? `set: ${set.join(', ')}` : 'no secret set'}` : ''}`);
    }
    return 0;
  }
  if (!kind || !args.includes('--token-stdin')) {
    for (const l of USAGE) d.err(l);
    return 2;
  }
  const token = (await d.readStdin()).trim();
  if (!token) {
    d.err('Nothing came on stdin. Pipe the token in, for example: printf %s "$TOKEN" | sara companion connect Mia discord --token-stdin');
    return 2;
  }
  if ((CHAT_KINDS as readonly string[]).includes(kind)) {
    try {
      connectBot(c.app, kind as ChatKind, token);
    } catch (err) {
      if (err instanceof ConnectError) {
        d.err(err.message);
        return 1;
      }
      throw err;
    }
    d.out(`${kind === 'discord' ? 'Discord' : 'Telegram'} is set for ${c.name} and switched on. Restart ${BRAND} (or turn it off and on in her Settings) so her bot starts; then link it from her Settings page.`);
    return 0;
  }
  const sec = pluginSecrets(d.root, kind);
  if (!sec) {
    d.err(`"${kind}" is not a chat connection Sara knows. Use discord, telegram or a chat plugin's name (signal, whatsapp, matrix, slack, teams, email, imessage).`);
    return 1;
  }
  const ki = args.indexOf('--key');
  const key = ki >= 0 ? args[ki + 1] : sec.keys[0];
  if (!sec.keys.length) {
    d.err(`${sec.name} has no secret to store. Set its account in ${c.name}'s Settings → Plugins → ${sec.name}.`);
    return 1;
  }
  if (!key || !sec.keys.includes(key)) {
    d.err(`${sec.name}'s secret settings are: ${sec.keys.join(', ')}. Pick one with --key.`);
    return 1;
  }
  d.vault.set(pluginSecretKey(kind, key, c.id), token);
  d.out(`${sec.name} (${key}) is set for ${c.name}. Switch it on in her Settings → Plugins → ${sec.name} (add the plugin there first if it isn't yet).`);
  return 0;
}
