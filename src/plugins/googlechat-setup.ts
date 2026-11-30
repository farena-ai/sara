// G14: the Google Chat plugin's server side (the Teams pattern, without a stepper of its own: the
// plugin's settings are on its card in Plugins). Owner only: these live under the `plugins` family.
//   GET  /api/plugins/googlechat/setup?companion=   her address for Google Chat, what is set, linked chats
//   POST /api/plugins/googlechat/hook               { companion, projectNumber? } makes (or keeps) her
//                                                   bridge hook, the project number as the audience Sara
//                                                   checks on every call from Google
// Saving the plugin's settings with a project number makes the hook too (src/routes/plugins.ts).
import type { AppContext } from '../chat.ts';
import { HttpError } from '../http.ts';
import { privateLocalOn } from '../net-guard.ts';
import { accessInfo } from '../platform.ts';
import { projectNumberOk } from './google-chat-auth.ts';
import type { PluginManager } from './manager.ts';

export const GC = 'googlechat';

/** Where Google Chat calls: the installer's door or domain (SARA_HOOK_URL), else nothing yet. */
export const hookBase = (): string | null => accessInfo().hookUrl ?? null;

export async function setupState(app: AppContext, pm: PluginManager, companion: string): Promise<Record<string, unknown>> {
  const row = pm.store.get(GC);
  const on = Boolean(row && pm.enabledFor(GC, companion));
  const isRunning = on && pm.processOf(GC, companion)?.state === 'ready';
  const settings = row ? pm.settingsView(GC, companion) : undefined;
  const value = (k: string) => String(settings?.settings.find((s) => s.key === k)?.value ?? '');
  const keySet = Boolean(settings?.settings.find((s) => s.key === 'serviceAccount')?.set);
  const hooks = app.hooks;
  const hook = hooks?.bridgeHookFor(GC, companion);
  const hs = hook && hooks ? hooks.bridgeState(hook.id) : undefined;
  const base = hookBase();
  const view = row ? pm.bridgeView(GC, companion) : undefined;
  return {
    installed: Boolean(row),
    on,
    running: isRunning,
    state: privateLocalOn() && row ? 'paused' : (view?.state ?? 'off'),
    detail: view?.detail ?? '',
    projectNumber: value('projectNumber'),
    keySet,
    endpoint: hook && hooks && base ? `${base}${hooks.bridgePath(hook.id)}` : null,
    hookPath: hook && hooks ? hooks.bridgePath(hook.id) : null,
    publicAddress: Boolean(base),
    lastCall: hs?.lastAccepted ?? null,
    badSignatures: hs?.badSignatures ?? 0,
    linked: settings?.bridge?.ownerChats ?? [],
  };
}

/** Her bridge hook, its audience the project number (typed now or saved in the settings). */
export async function useHook(app: AppContext, pm: PluginManager, companion: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  if (!pm.store.get(GC)) throw new HttpError(400, 'Add Google Chat first.');
  if (!app.hooks) throw new HttpError(400, 'Webhooks are not available here.');
  const typed = typeof body.projectNumber === 'string' ? body.projectNumber.trim() : '';
  const project = typed || String(pm.settingsView(GC, companion).settings.find((s) => s.key === 'projectNumber')?.value ?? '').trim();
  if (!projectNumberOk(project)) throw new HttpError(400, 'Type her Google Cloud project number first (digits only, on the project’s Dashboard).');
  if (typed) await pm.putSettings(GC, companion, { projectNumber: typed });
  app.hooks.ensureBridgeHook(GC, companion, project, 'google');
  return setupState(app, pm, companion);
}

/** After the settings are saved: a valid project number makes (or updates) the hook; nothing else changes. */
export function afterSettings(app: AppContext, pm: PluginManager, companion: string): void {
  if (!app.hooks || !pm.store.get(GC)) return;
  const project = String(pm.settingsView(GC, companion).settings.find((s) => s.key === 'projectNumber')?.value ?? '').trim();
  if (projectNumberOk(project)) app.hooks.ensureBridgeHook(GC, companion, project, 'google');
}
