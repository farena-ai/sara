// T212 W12 (Noetrel 4.0.0): Home Assistant scenes and routines made by chat, and the household
// dashboard. A scene is a named list of device changes ("Movie night": dim the lights to 20%, close the
// blinds); a routine is a time, sunrise/sunset or device trigger plus a scene or its own changes, which
// she writes into Home Assistant as an automation so Home Assistant runs it (no timers here). Making,
// changing or removing them here changes nothing at home. Running a scene, a change from the dashboard,
// and writing a routine into Home Assistant (or taking it out) each happen only after the owner's OK
// on an approval card, through the existing Home Assistant path (src/tools/home.ts: haClient,
// serviceFor, haChange). The dashboard reads states and groups them; names from Home Assistant are
// information only. The owner's only. Tables: home_scenes, home_routines.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { netFetch } from './net-guard.ts';
import { haChange, haClient, homeConnected, HOME_ACTIONS, HOME_ENTITY, HOME_UNTRUSTED, serviceFor, type HaState, type HomeAction } from './tools/home.ts';
import { ToolError, type Tool } from './tools/types.ts';

export const HOME = { scenes: 50, routines: 50, steps: 20 } as const;
export interface SceneStep {
  entity: string;
  action: HomeAction;
  brightness?: number;
  temperature?: number;
}
export interface HomeScene {
  id: number;
  name: string;
  steps: SceneStep[];
  createdAt: string;
}
export type TriggerKind = 'time' | 'sun' | 'state';
export interface RoutineTrigger {
  kind: TriggerKind;
  /** time: HH:MM */
  at?: string;
  /** sun: sunrise or sunset, with minutes before (negative) or after. */
  event?: 'sunrise' | 'sunset';
  offsetMin?: number;
  /** state: when this entity turns to this state (e.g. binary_sensor.front_door → on). */
  entity?: string;
  to?: string;
}
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export interface HomeRoutine {
  id: number;
  name: string;
  trigger: RoutineTrigger;
  /** Empty: every day. */
  days: string[];
  sceneId: number | null;
  steps: SceneStep[];
  /** Its automation id in Home Assistant once written there. */
  haId: string | null;
  pushedAt: string | null;
  createdAt: string;
}
export class HomeError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
type HaCall = ReturnType<typeof haClient>;
/** Test seam: the Home Assistant calls of the dashboard routes. */
export const homeDeps: { fetch: FetchLike } = { fetch: (u, i) => netFetch(u, i) };

const SCHEMA = defineSchema('home-scenes', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS home_scenes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, steps TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS home_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS home_routines (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, trig TEXT NOT NULL, days TEXT NOT NULL DEFAULT '[]', scene_id INTEGER, steps TEXT NOT NULL DEFAULT '[]', ha_id TEXT, pushed_at TEXT, created_at TEXT NOT NULL);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};
const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** Steps as given: a real entity id and an action that applies to it (checked with serviceFor). */
export function cleanSteps(v: unknown): SceneStep[] {
  const out: SceneStep[] = [];
  for (const raw of Array.isArray(v) ? v.slice(0, HOME.steps) : []) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const entity = clip(o.entity ?? o.entity_id, 170).toLowerCase();
    const action = clip(o.action, 30) as HomeAction;
    if (!HOME_ENTITY.test(entity)) throw new HomeError(400, `"${entity || '?'}" is not an entity id (like light.kitchen).`);
    if (!HOME_ACTIONS.includes(action)) throw new HomeError(400, `"${action || '?'}" is not an action. Use one of: ${HOME_ACTIONS.join(', ')}.`);
    try {
      serviceFor(entity, action);
    } catch (err) {
      throw new HomeError(400, (err as Error).message);
    }
    const step: SceneStep = { entity, action };
    if (action === 'set_brightness') step.brightness = Math.min(100, Math.max(1, Math.round(Number(o.brightness) || 100)));
    if (action === 'set_temperature') {
      const t = Number(o.temperature);
      if (!Number.isFinite(t)) throw new HomeError(400, `Give the temperature for ${entity}.`);
      step.temperature = t;
    }
    out.push(step);
  }
  return out;
}

export function cleanTrigger(v: unknown): RoutineTrigger {
  const o = (v ?? {}) as Record<string, unknown>;
  if (o.kind === 'sun') {
    if (o.event !== 'sunrise' && o.event !== 'sunset') throw new HomeError(400, 'Say sunrise or sunset.');
    const off = Math.round(Number(o.offsetMin) || 0);
    return { kind: 'sun', event: o.event, offsetMin: Math.max(-180, Math.min(180, off)) };
  }
  if (o.kind === 'state') {
    const entity = clip(o.entity, 170).toLowerCase();
    if (!HOME_ENTITY.test(entity)) throw new HomeError(400, 'Which device starts it? An entity id like binary_sensor.front_door.');
    const to = clip(o.to, 40);
    if (!to) throw new HomeError(400, 'Say which state starts it (like on, open or home).');
    return { kind: 'state', entity, to };
  }
  const at = clip(o.at, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new HomeError(400, 'Give the time as HH:MM, like 07:30.');
  return { kind: 'time', at };
}

const stepAction = (s: SceneStep) => {
  const { domain, service } = serviceFor(s.entity, s.action);
  const data: Record<string, unknown> = {};
  if (s.action === 'set_brightness') data.brightness_pct = s.brightness ?? 100;
  if (s.action === 'set_temperature') data.temperature = s.temperature;
  return { service: `${domain}.${service}`, target: { entity_id: s.entity }, ...(Object.keys(data).length ? { data } : {}) };
};
const minutesText = (m: number) => `${m < 0 ? '-' : ''}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}:00`;

/** The Home Assistant automation a routine becomes (its own id, so writing again replaces it). */
export function automationOf(r: HomeRoutine, scene: HomeScene | undefined): Record<string, unknown> {
  const t = r.trigger;
  const trigger = t.kind === 'time' ? [{ platform: 'time', at: `${t.at}:00` }] : t.kind === 'sun' ? [{ platform: 'sun', event: t.event, ...(t.offsetMin ? { offset: minutesText(t.offsetMin) } : {}) }] : [{ platform: 'state', entity_id: t.entity, to: t.to }];
  const steps = [...(scene?.steps ?? []), ...r.steps];
  return {
    id: r.haId ?? `noetrel_routine_${r.id}`,
    alias: r.name,
    description: 'Made with Noetrel. Change it there or here.',
    trigger,
    condition: r.days.length && r.days.length < 7 ? [{ condition: 'time', weekday: r.days }] : [],
    action: steps.map(stepAction),
    mode: 'single',
  };
}

interface SceneRow {
  id: number;
  name: string;
  steps: string;
  created_at: string;
}
interface RoutineRow {
  id: number;
  name: string;
  trig: string;
  days: string;
  scene_id: number | null;
  steps: string;
  ha_id: string | null;
  pushed_at: string | null;
  created_at: string;
}

export class HomeScenes {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #db() {
    return db(this.#app);
  }
  scenes(): HomeScene[] {
    return (this.#db().prepare('SELECT * FROM home_scenes ORDER BY name').all() as unknown as SceneRow[]).map((r) => ({ id: r.id, name: r.name, steps: JSON.parse(r.steps) as SceneStep[], createdAt: r.created_at }));
  }
  scene(id: number): HomeScene {
    const s = this.scenes().find((x) => x.id === id);
    if (!s) throw new HomeError(404, 'That scene is not here.');
    return s;
  }
  saveScene(v: { name?: unknown; steps?: unknown }, id?: number): HomeScene {
    const name = clip(v.name, 80);
    if (!name) throw new HomeError(400, 'Give the scene a name.');
    const steps = cleanSteps(v.steps);
    if (!steps.length) throw new HomeError(400, 'Add at least one change (a device and what to do).');
    if (id) {
      this.scene(id);
      this.#db().prepare('UPDATE home_scenes SET name = ?, steps = ? WHERE id = ?').run(name, JSON.stringify(steps), id);
      return this.scene(id);
    }
    if (this.scenes().length >= HOME.scenes) throw new HomeError(409, 'You have as many scenes as this keeps. Remove one first.');
    const r = this.#db().prepare('INSERT INTO home_scenes (name, steps, created_at) VALUES (?, ?, ?)').run(name, JSON.stringify(steps), this.#app.now().toISOString());
    return this.scene(Number(r.lastInsertRowid));
  }
  removeScene(id: number): void {
    this.scene(id);
    if (this.routines().some((r) => r.sceneId === id)) throw new HomeError(409, 'A routine uses this scene. Change or remove that routine first.');
    this.#db().prepare('DELETE FROM home_scenes WHERE id = ?').run(id);
  }
  #routine(r: RoutineRow): HomeRoutine {
    return { id: r.id, name: r.name, trigger: JSON.parse(r.trig) as RoutineTrigger, days: JSON.parse(r.days) as string[], sceneId: r.scene_id, steps: JSON.parse(r.steps) as SceneStep[], haId: r.ha_id, pushedAt: r.pushed_at, createdAt: r.created_at };
  }
  routines(): HomeRoutine[] {
    return (this.#db().prepare('SELECT * FROM home_routines ORDER BY name').all() as unknown as RoutineRow[]).map((r) => this.#routine(r));
  }
  routine(id: number): HomeRoutine {
    const r = this.#db().prepare('SELECT * FROM home_routines WHERE id = ?').get(id) as RoutineRow | undefined;
    if (!r) throw new HomeError(404, 'That routine is not here.');
    return this.#routine(r);
  }
  saveRoutine(v: { name?: unknown; trigger?: unknown; days?: unknown; sceneId?: unknown; steps?: unknown }, id?: number): HomeRoutine {
    const name = clip(v.name, 80);
    if (!name) throw new HomeError(400, 'Give the routine a name.');
    const trigger = cleanTrigger(v.trigger);
    const days = (Array.isArray(v.days) ? v.days : []).map((d) => String(d).toLowerCase().slice(0, 3)).filter((d): d is (typeof WEEKDAYS)[number] => (WEEKDAYS as readonly string[]).includes(d));
    const sceneId = v.sceneId === undefined || v.sceneId === null || v.sceneId === '' ? null : Number(v.sceneId);
    if (sceneId !== null) this.scene(sceneId);
    const steps = cleanSteps(v.steps);
    if (sceneId === null && !steps.length) throw new HomeError(400, 'Pick a scene or add at least one change.');
    const uniq = [...new Set(days)];
    if (id) {
      this.routine(id);
      this.#db().prepare('UPDATE home_routines SET name = ?, trig = ?, days = ?, scene_id = ?, steps = ? WHERE id = ?').run(name, JSON.stringify(trigger), JSON.stringify(uniq), sceneId, JSON.stringify(steps), id);
      return this.routine(id);
    }
    if (this.routines().length >= HOME.routines) throw new HomeError(409, 'You have as many routines as this keeps. Remove one first.');
    const r = this.#db().prepare('INSERT INTO home_routines (name, trig, days, scene_id, steps, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(name, JSON.stringify(trigger), JSON.stringify(uniq), sceneId, JSON.stringify(steps), this.#app.now().toISOString());
    return this.routine(Number(r.lastInsertRowid));
  }
  removeRoutine(id: number): void {
    const r = this.routine(id);
    if (r.haId) throw new HomeError(409, 'This routine is in Home Assistant. Take it out of Home Assistant first.');
    this.#db().prepare('DELETE FROM home_routines WHERE id = ?').run(id);
  }

  // ---------------------------------------------------------------- after his OK only
  /** Runs a scene's changes, one by one (each read back). */
  async runScene(id: number, ha: HaCall = haClient(this.#app, homeDeps.fetch)): Promise<string> {
    const s = this.scene(id);
    const done: string[] = [];
    for (const step of s.steps) {
      try {
        done.push(`- ${await haChange(ha, step)}`);
      } catch (err) {
        done.push(`- ${step.entity}: not done (${(err as Error).message})`);
      }
    }
    return `${HOME_UNTRUSTED}\nScene “${s.name}”:\n${done.join('\n')}`;
  }
  /** Writes the routine into Home Assistant as an automation and reloads automations. */
  async pushRoutine(id: number, ha: HaCall = haClient(this.#app, homeDeps.fetch)): Promise<string> {
    const r = this.routine(id);
    const auto = automationOf(r, r.sceneId ? this.scene(r.sceneId) : undefined);
    await ha(`/api/config/automation/config/${String(auto.id)}`, { method: 'POST', body: auto });
    await ha('/api/services/automation/reload', { method: 'POST', body: {} }).catch(() => undefined);
    this.#db().prepare('UPDATE home_routines SET ha_id = ?, pushed_at = ? WHERE id = ?').run(String(auto.id), this.#app.now().toISOString(), id);
    return `Routine “${r.name}” is in Home Assistant now (automation ${String(auto.id)}); Home Assistant runs it.`;
  }
  /** Takes the routine's automation out of Home Assistant (the routine stays here). */
  async unpushRoutine(id: number, ha: HaCall = haClient(this.#app, homeDeps.fetch)): Promise<string> {
    const r = this.routine(id);
    if (!r.haId) return `Routine “${r.name}” is not in Home Assistant.`;
    await ha(`/api/config/automation/config/${r.haId}`, { method: 'DELETE' }).catch((err: Error) => {
      if (!/404/.test(err.message)) throw err;
    });
    await ha('/api/services/automation/reload', { method: 'POST', body: {} }).catch(() => undefined);
    this.#db().prepare('UPDATE home_routines SET ha_id = NULL, pushed_at = NULL WHERE id = ?').run(id);
    return `Took routine “${r.name}” out of Home Assistant.`;
  }

  // ---------------------------------------------------------------- the approval cards' words
  sceneSummary(id: number): string {
    const s = this.scene(id);
    return `HOME: run the scene “${s.name}”\n${s.steps.map((x) => `- ${stepText(x)}`).join('\n')}`;
  }
  routineSummary(id: number, out = false): string {
    const r = this.routine(id);
    if (out) return `HOME: take the routine “${r.name}” out of Home Assistant`;
    const scene = r.sceneId ? this.scene(r.sceneId) : undefined;
    return `HOME: write the routine “${r.name}” into Home Assistant\nWhen: ${triggerText(r.trigger)}${r.days.length && r.days.length < 7 ? ` (${r.days.join(', ')})` : ''}\n${[...(scene?.steps ?? []), ...r.steps].map((x) => `- ${stepText(x)}`).join('\n')}`;
  }
}

export function stepText(s: SceneStep): string {
  return `${s.action.replace(/_/g, ' ')} ${s.entity}${s.brightness ? ` to ${s.brightness}%` : ''}${s.temperature !== undefined ? ` to ${s.temperature}°` : ''}`;
}
export function triggerText(t: RoutineTrigger): string {
  if (t.kind === 'time') return `at ${t.at}`;
  if (t.kind === 'sun') return `${t.offsetMin ? `${Math.abs(t.offsetMin)} min ${t.offsetMin < 0 ? 'before' : 'after'} ` : 'at '}${t.event}`;
  return `when ${t.entity} turns ${t.to}`;
}

export const homeScenesFor = (app: AppContext): HomeScenes => new HomeScenes(app);

/** The Home chat, where the dashboard's approval cards wait (made once, kept). */
export function homeChat(app: AppContext): string {
  const r = db(app).prepare("SELECT value FROM home_kv WHERE key = 'chat'").get() as { value: string } | undefined;
  if (r && app.store.getConversation(r.value)) return r.value;
  const c = app.store.createConversation({ title: 'Home' });
  db(app).prepare("INSERT INTO home_kv (key, value) VALUES ('chat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(c.id);
  return c.id;
}

// ---------------------------------------------------------------- the household dashboard

export interface DashEntity {
  id: string;
  name: string;
  state: string;
  unit: string;
  /** The changes that fit it (empty: read only). */
  actions: HomeAction[];
  extra: string;
}
export interface Dashboard {
  connected: boolean;
  people: DashEntity[];
  climate: DashEntity[];
  lights: DashEntity[];
  switches: DashEntity[];
  locks: DashEntity[];
  covers: DashEntity[];
  sensors: DashEntity[];
  media: DashEntity[];
  haScenes: DashEntity[];
  scenes: HomeScene[];
  routines: HomeRoutine[];
  error?: string;
}
type DashGroups = Pick<Dashboard, 'people' | 'climate' | 'lights' | 'switches' | 'locks' | 'covers' | 'sensors' | 'media' | 'haScenes'>;
const GROUPS: Record<string, keyof DashGroups> = { person: 'people', climate: 'climate', water_heater: 'climate', light: 'lights', switch: 'switches', fan: 'switches', input_boolean: 'switches', lock: 'locks', cover: 'covers', valve: 'covers', sensor: 'sensors', binary_sensor: 'sensors', media_player: 'media', scene: 'haScenes', script: 'haScenes' };
const ACTS: Record<string, HomeAction[]> = { light: ['toggle', 'set_brightness'], switch: ['toggle'], fan: ['toggle'], input_boolean: ['toggle'], lock: ['lock', 'unlock'], cover: ['open', 'close'], valve: ['open', 'close'], climate: ['set_temperature'], water_heater: ['set_temperature'], media_player: ['toggle'], scene: ['run'], script: ['run'] };
const SENSOR_CLASSES = new Set(['temperature', 'humidity', 'battery', 'power', 'energy', 'door', 'window', 'motion', 'moisture', 'smoke', 'carbon_monoxide', 'occupancy', 'presence']);

/** The household dashboard from Home Assistant's states (sensors: only the useful kinds, at most 30). */
export function dashboardOf(states: HaState[]): DashGroups {
  const out: DashGroups = { people: [], climate: [], lights: [], switches: [], locks: [], covers: [], sensors: [], media: [], haScenes: [] };
  for (const s of states) {
    const domain = s.entity_id.split('.')[0];
    const group = GROUPS[domain];
    if (!group || s.state === 'unavailable') continue;
    const a = s.attributes ?? {};
    if ((domain === 'sensor' || domain === 'binary_sensor') && !SENSOR_CLASSES.has(String(a.device_class ?? ''))) continue;
    const bits: string[] = [];
    if (typeof a.brightness === 'number' && s.state === 'on') bits.push(`${Math.round((a.brightness / 255) * 100)}%`);
    if (a.current_temperature !== undefined) bits.push(`${String(a.current_temperature)}°`);
    if (a.temperature !== undefined && domain === 'climate') bits.push(`→ ${String(a.temperature)}°`);
    if (typeof a.current_position === 'number') bits.push(`${a.current_position}%`);
    out[group].push({ id: s.entity_id, name: clip(a.friendly_name ?? s.entity_id, 80), state: clip(s.state, 40), unit: clip(a.unit_of_measurement, 12), actions: ACTS[domain] ?? [], extra: bits.join(' ') });
  }
  for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] = out[k].sort((x, y) => x.name.localeCompare(y.name)).slice(0, k === 'sensors' ? 30 : 60);
  return out;
}

export async function dashboard(app: AppContext, fetchImpl: FetchLike = homeDeps.fetch): Promise<Dashboard> {
  const h = homeScenesFor(app);
  const base = { scenes: h.scenes(), routines: h.routines() };
  const empty = dashboardOf([]);
  if (!homeConnected(app)) return { connected: false, ...empty, ...base };
  try {
    const states = await haClient(app, fetchImpl)<HaState[]>('/api/states');
    return { connected: true, ...dashboardOf(Array.isArray(states) ? states : []), ...base };
  } catch (err) {
    return { connected: true, ...empty, ...base, error: (err as Error).message };
  }
}

// ---------------------------------------------------------------- her tools

export function createHomeSceneTools(app: AppContext, ha: ReturnType<typeof haClient>): Tool[] {
  const on = () => homeConnected(app) && !app.member && !app.demo;
  const h = () => homeScenesFor(app);
  const guard = async (f: () => Promise<string> | string): Promise<string> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof HomeError) throw new ToolError(err.message);
      throw err;
    }
  };
  const STEPS = { type: 'array', items: { type: 'object' }, description: 'The changes: [{"entity": "light.kitchen", "action": "set_brightness", "brightness": 30}]. Actions: turn_on, turn_off, toggle, lock, unlock, open, close, stop, set_temperature, set_brightness, run. Look the entities up with home_status first.' };
  return [
    {
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      spec: {
        name: 'home_scene',
        description: 'Home scenes saved here (nothing at home changes): list; show (id); save (name, steps; id to change one); remove (id). Running one is home_scene_run, after his OK. They also show on the Home dashboard.',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'show', 'save', 'remove'] }, id: { type: 'number' }, name: { type: 'string' }, steps: STEPS }, required: ['action'] },
      },
      summarize: (a) => `Home scene: ${String(a.action ?? 'list')}${a.name ? ` “${String(a.name).slice(0, 40)}”` : ''}`,
      run: (a) =>
        guard(() => {
          const x = h();
          if (a.action === 'save') {
            const s = x.saveScene(a, a.id ? Number(a.id) : undefined);
            return `Saved scene #${s.id} “${s.name}”: ${s.steps.map(stepText).join('; ')}. Nothing changed at home yet; ask before running it (home_scene_run).`;
          }
          if (a.action === 'remove') {
            x.removeScene(Number(a.id));
            return `Removed scene #${String(a.id)}.`;
          }
          if (a.action === 'show') {
            const s = x.scene(Number(a.id));
            return `Scene #${s.id} “${s.name}”:\n${s.steps.map((st) => `- ${stepText(st)}`).join('\n')}`;
          }
          const all = x.scenes();
          return all.length ? all.map((s) => `- #${s.id} “${s.name}” (${s.steps.length} changes)`).join('\n') : 'No scenes yet.';
        }),
    },
    {
      defaultPermission: 'ask',
      isAvailable: on,
      spec: { name: 'home_scene_run', description: 'Run one saved home scene (its id) now, after his OK on the card: each change through Home Assistant, read back.', parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] } },
      summarize: (a) => {
        try {
          return h().sceneSummary(Number(a.id));
        } catch {
          return `HOME: run scene #${String(a.id ?? '')}`;
        }
      },
      run: (a) => guard(() => h().runScene(Number(a.id), ha)),
    },
    {
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      spec: {
        name: 'home_routine',
        description: 'Home routines saved here (nothing at home changes): list; save (name, trigger {kind time, at HH:MM} | {kind sun, event sunrise|sunset, offsetMin} | {kind state, entity, to}, days [mon..sun] or empty for every day, sceneId and/or steps; id to change one); remove (id). Putting it into Home Assistant (which then runs it) is home_routine_push, after his OK.',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'save', 'remove'] }, id: { type: 'number' }, name: { type: 'string' }, trigger: { type: 'object' }, days: { type: 'array', items: { type: 'string' } }, sceneId: { type: 'number' }, steps: STEPS }, required: ['action'] },
      },
      summarize: (a) => `Home routine: ${String(a.action ?? 'list')}${a.name ? ` “${String(a.name).slice(0, 40)}”` : ''}`,
      run: (a) =>
        guard(() => {
          const x = h();
          if (a.action === 'save') {
            const r = x.saveRoutine(a, a.id ? Number(a.id) : undefined);
            return `Saved routine #${r.id} “${r.name}” (${triggerText(r.trigger)}).${r.haId ? ' It is in Home Assistant: push it again to update it there.' : ' It is not in Home Assistant yet; ask before putting it there (home_routine_push).'}`;
          }
          if (a.action === 'remove') {
            x.removeRoutine(Number(a.id));
            return `Removed routine #${String(a.id)}.`;
          }
          const all = x.routines();
          return all.length ? all.map((r) => `- #${r.id} “${r.name}”: ${triggerText(r.trigger)}${r.days.length && r.days.length < 7 ? ` (${r.days.join(', ')})` : ''}, ${r.haId ? 'in Home Assistant' : 'not in Home Assistant'}`).join('\n') : 'No routines yet.';
        }),
    },
    {
      defaultPermission: 'ask',
      isAvailable: on,
      spec: { name: 'home_routine_push', description: 'Write one saved routine (its id) into Home Assistant as an automation so Home Assistant runs it, or take it out (remove: true). After his OK on the card.', parameters: { type: 'object', properties: { id: { type: 'number' }, remove: { type: 'boolean' } }, required: ['id'] } },
      summarize: (a) => {
        try {
          return h().routineSummary(Number(a.id), a.remove === true);
        } catch {
          return `HOME: routine #${String(a.id ?? '')} in Home Assistant`;
        }
      },
      run: (a) => guard(() => (a.remove === true ? h().unpushRoutine(Number(a.id), ha) : h().pushRoutine(Number(a.id), ha))),
    },
  ];
}
