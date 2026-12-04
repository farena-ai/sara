// D3 (docs/FEATURE_REGISTRY.md): one feature in one place. The lists the rest of Sara reads are now made from
// src/features/*.ts; these tests pin them to what they were before the move (3.57.0), so routes,
// settings defaults, companion keys, view ids and the web lists are unchanged.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OwnerAuth } from '../src/auth.ts';
import { COMPANION_KEYS, CompanionSettings, INHERIT_KEYS } from '../src/companions.ts';
import { FEATURES, featureBackupSkip, featureDefaults, featureRoutes, featureSettingsPatch, featureSettingsView, featureTools, insertAfter, type Feature } from '../src/features/index.ts';
import { featuresJs } from '../src/features/web.ts';
import { VIEW_TITLES } from '../src/guide-howto.ts';
import { MEMBER_ROUTES, OWNER_SETTINGS } from '../src/household.ts';
import { HttpError } from '../src/http.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore, type Settings } from '../src/settings.ts';
import { createReadingPointTool } from '../src/tools/reading-point.ts';
import { createShippingTools } from '../src/shipping/tools.ts';
import { platform } from '../src/features/platform.ts';
import { createPlatformTools } from '../src/platform/tools.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';
import { navModule } from './web-nav.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const web = async (f: string): Promise<Any> => import(pathToFileURL(join(ROOT, 'web', f)).href);

// ---- The lists as they were written out by hand in 3.57.0 ----
const OLD_VIEW_TITLES = { chat: 'Chat', today: 'Today', planner: 'Planner', calendar: 'Calendar', board: 'Board', /* T207 */ create: 'Create', /* T212 E */ av: 'Audio and video', /* T212 D */ images: 'Image studio', 'planner-reminders': 'Planner → Reminders', 'planner-repeats': 'Planner → Repeats', 'planner-routines': 'Planner → Routines', memory: 'Memory', library: 'Library', /* T207 */ later: 'Read later', scrapbook: 'Scrapbook', moments: 'Our moments', story: 'Your story', team: 'Team', findings: 'Findings', evals: 'Evals', /* T207 */ habits: 'Habits', /* T212 F */ desk: 'Work desk', /* T212 K */ runs: 'Runs and approvals', /* T212 J */ house: 'Home dashboard' };
const OLD_COMPANION_KEYS = ['persona', 'voice', 'adultMode', 'memory', 'proactive', 'calls', 'briefing', 'weeklyReview', 'leaveBy', 'disclosureAcceptedAt', 'photos', 'wardrobe', 'faceLock', 'companionModel', 'story', 'moments', 'presence', 'skillLearning', 'plugins', 'agenda', 'usePath', 'companion', 'workProfile', 'appearance', 'exclusivity', 'aliveAuto', 'discord', 'telegram', 'chats', 'ownProviders', 'home', 'phoneCalls', /* T119 */ 'ntfy', 'tickers'];
const OLD_INHERIT_KEYS = ['routes', 'defaultModel', 'defaultProviderId', 'defaultFallbacks', 'autoJobs', 'fallbackAfterSec', 'modelAutoSwitch', 'thinking', 'lookFirst', 'precise', 'toolPermissions', 'mcpPolicy', /* T131 */ 'quotaMeters', /* T134 */ 'quotaHidden'];
const OLD_OWNER_SETTINGS = ['providers', 'prices', 'mcpServers', 'search', 'offsite', 'backup', 'discord', 'telegram', 'chats', 'home', 'githubWatch', 'helpers', 'teamLimits', 'jobBudget', 'turnBudgets', 'longRuns', 'sandboxGate', 'securityPass', 'threatModel', 'redteam', 'computerUse', 'evalSchedule', 'shellNetwork', 'isolation', 'egress', 'modelLists', 'modelAutoSwitch', 'safetyClassifier', 'claimJudge', 'toolPermissions', 'mcpPolicy', 'alexa', 'presence', 'libraryLimits', 'plugins', 'a2a', 'hooks', 'safetyCheck', 'lean', 'store', 'wakeServer', /* T208 A */ 'intent', /* T212 */ 'gpu', /* T212 A */ 'devLoop', /* T212 D */ 'imageStudio', /* T212 E */ 'av', /* T212 K */ 'autoSubsFirst', 'offlineFallback', 'overnight', /* T212 G */ 'langs', /* T212 H */ 'visual'];
const OLD_DESTS = ['today', 'planner', 'calendar', 'board', /* T207 */ 'create', /* T212 E */ 'av', /* T212 D */ 'images', /* T209 D */ 'projects', /* T212 K */ 'runs', 'errands', 'goals', /* T207 */ 'habits', 'trips', 'money', 'bizpack', /* T212 F */ 'desk', 'health', 'family', /* T212 J */ 'house', 'msgs', 'memory', 'library', /* T207 */ 'later', 'scrapbook', 'moments', 'story', 'team', 'findings', 'evals', 'addons'];
const OLD_DEFAULT_PINS = ['today', 'planner', 'calendar', 'board', 'projects', 'create', 'library', 'addons', 'memory', 'moments']; // T209 D: Projects, Create and Memory added
const OLD_VIEW_HOWTO = { today: '#today .td-hero', planner: '#planner', calendar: '#calendar .cal-foot', 'planner-reminders': '#planner .tab-panel[data-panel="reminders"]', 'planner-repeats': '#planner .tab-panel[data-panel="repeats"]', 'planner-routines': '#planner .tab-panel[data-panel="routines"]', memory: '#memory', library: '#lib-home', /* T207 */ later: '#later', scrapbook: '#scrapbook', moments: '#moments', story: '#story', team: '#team', findings: '#findings', evals: '#evals', /* T207 */ habits: '#habits', /* T207: after the Board, which has none, so last */ create: '#create .cr-foot', /* T212 E: after Create */ av: '#av .av-foot', /* T212 D */ images: '#images .is-foot', /* T212 F */ desk: '#desk', /* T212 K */ runs: '#runs', /* T212 J */ house: '#house' };
const OLD_TAILSCALE_WORDS = ['tailscale', 'tailnet', 'away from home', 'use on my phone outside', 'outside the house', 'from anywhere', 'remote access', 'magicdns', 'vpn', 'her own address'];

test('D3.1 the guide index, companion keys and owner settings read from the registry are the old lists', () => {
  assert.deepEqual(Object.entries(VIEW_TITLES), Object.entries(OLD_VIEW_TITLES), 'same views, same names, same order');
  assert.deepEqual([...COMPANION_KEYS].sort(), [...OLD_COMPANION_KEYS].sort());
  assert.equal(new Set(COMPANION_KEYS).size, COMPANION_KEYS.length);
  assert.deepEqual([...INHERIT_KEYS].sort(), [...OLD_INHERIT_KEYS].sort());
  assert.equal(new Set(INHERIT_KEYS).size, INHERIT_KEYS.length);
  assert.deepEqual([...OWNER_SETTINGS], OLD_OWNER_SETTINGS);
  for (const f of ['calendar', 'tailscale', 'read-together']) assert.equal(MEMBER_ROUTES.has(f), false, `${f} stays the owner's`);
});

test('D3.2 the web lists made from web/features.js are the old ones; web/features.js is current', async () => {
  const nav = await navModule();
  assert.deepEqual(nav.DESTS, OLD_DESTS);
  assert.deepEqual(nav.DEFAULT_PINS, OLD_DEFAULT_PINS);
  const howto = await web('howto.js');
  assert.deepEqual(Object.entries(howto.VIEW_HOWTO), Object.entries(OLD_VIEW_HOWTO));
  const search = await web('settings-search.js');
  assert.deepEqual(search.SETTINGS_KEYWORDS['co-tailscale'], OLD_TAILSCALE_WORDS);
  const services = await web('settings-services.js');
  assert.equal(services.tileMark('co-tailscale', 'Tailscale'), 'Ts');
  assert.equal(services.tileMark('co-spotify', 'Spotify'), 'Sp', 'the other tiles keep theirs');
  const f = await web('features.js');
  assert.deepEqual(f.viewMap('key'), { calendar: 'Alt+C', board: 'Alt+K' }, 'Ctrl K shows Alt+C for the Calendar, Alt+K for the Board');
  assert.deepEqual(f.viewMap('icon'), { calendar: 'calendar', board: 'board', habits: 'target', later: 'book', create: 'sparkle', /* T212 E */ av: 'video', /* T212 D */ images: 'image', /* T212 F */ desk: 'job', /* T212 K */ runs: 'moon', /* T212 J */ house: 'home' });
  assert.deepEqual(f.viewMap('dialog'), { calendar: 'calendar', board: 'planner', habits: 'habits', later: 'later', create: 'create', /* T212 E */ av: 'av', /* T212 D */ images: 'images', /* T212 F */ desk: 'desk', /* T212 K */ runs: 'runs', /* T212 J */ house: 'house' });
  const { ICONS } = await web('icons.js');
  for (const v of f.FEATURE_VIEWS) if (v.icon) assert.ok(v.icon in ICONS, `${v.id}: icon ${v.icon} is in web/icons.js`);
  const onDisk = readFileSync(join(ROOT, 'web', 'features.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(onDisk, featuresJs(), 'web/features.js is out of date: run node scripts/gen-features.ts');
});

test('D3.4 feature settings: the defaults, GET and PUT are what /api/settings did before', () => {
  const empty: Settings = { providers: [] };
  // T212 K: autoSubsFirst, offlineFallback and overnight (src/features/platform-plus.ts).
  const k = { autoSubsFirst: true, offlineFallback: { on: true, private: false }, overnight: { cores: 2, cpuStopPct: 90, maxUsd: 5, reportAt: '07:00' } };
  assert.deepEqual(featureDefaults(), { lookFirst: 'auto', grokWebSearch: false, quotaMeters: true, quotaHidden: [], /* T208 A */ intent: { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true }, ...k });
  assert.deepEqual(featureSettingsView(empty), { lookFirst: 'auto', grokWebSearch: false, quotaMeters: true, quotaHidden: [], intent: { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true }, ...k });
  assert.deepEqual(featureSettingsView({ providers: [], lookFirst: 'off', grokWebSearch: true }), { lookFirst: 'off', grokWebSearch: true, quotaMeters: true, quotaHidden: [], intent: { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true }, ...k });
  assert.deepEqual(featureSettingsView({ providers: [], lookFirst: 'nonsense' as never }), { lookFirst: 'auto', grokWebSearch: false, quotaMeters: true, quotaHidden: [], intent: { restateWords: 60, checkinDays: 14, drift: true, decisions: true, brainstorm: true }, ...k });
  assert.deepEqual(featureSettingsPatch({ lookFirst: 'offer', other: 1 }, empty), { lookFirst: 'offer' });
  assert.deepEqual(featureSettingsPatch({}, empty), {}, 'nothing sent, nothing changed');
  const bad = (body: Record<string, unknown>, msg: string) =>
    assert.throws(() => featureSettingsPatch(body, empty), (e: unknown) => e instanceof HttpError && e.status === 400 && e.message === msg);
  bad({ lookFirst: 'always' }, 'Pick Look it up first, Offer to look it up or Off.');
  bad({ grokWebSearch: 'yes' }, 'Grok searching the web itself is on or off.');
});

test('D3.5 a companion still follows the main companion on lookFirst until it is hers (INHERIT_DEFAULTS from the feature)', () => {
  const { dir, cleanup } = tempDir();
  try {
    const base = new SettingsStore(dir);
    mkdirSync(join(dir, 'c1'));
    const her = new CompanionSettings(join(dir, 'c1'), base);
    // A page saving the shown default is no choice of her own.
    her.update({ lookFirst: 'auto' });
    assert.deepEqual(her.ownKeys(), []);
    base.update({ lookFirst: 'offer' });
    assert.equal(her.get().lookFirst, 'offer', 'she follows the main companion');
    her.update({ lookFirst: 'off' });
    assert.deepEqual(her.ownKeys(), ['lookFirst']);
    assert.equal(base.get().lookFirst, 'offer', "hers alone; the main companion's is kept");
  } finally {
    cleanup();
  }
});

test('D3.6 backups leave out exactly what they did (a companion’s own Tailscale device)', () => {
  const skip = (rel: string) => featureBackupSkip().some((r) => r.test(rel));
  assert.equal(skip('tailscale-node'), true);
  assert.equal(skip('companions/c1/tailscale-node'), true);
  assert.equal(skip('companions/c1/tailscale-node-old'), false);
  assert.equal(skip('members/m1/tailscale-node'), false);
  assert.equal(skip('sara.db'), false);
});

test('D3.7 feature routes: each family goes to its own route file, made once with the server ctx; others pass by', async () => {
  let made = 0;
  const seen: string[][] = [];
  const fake: Feature = {
    id: 'fake',
    task: 'D3',
    routes: {
      families: ['fake', 'fake2'],
      load: async () => (ctx: RouteCtx) => {
        made++;
        assert.equal((ctx as Any).tag, 'this server');
        return async (_req, _res, _m, parts) => (parts[1] === 'pass' ? NEXT : (seen.push(parts), 'done'));
      },
    },
  };
  const h = featureRoutes({ tag: 'this server' } as Any, [fake]);
  const req = {} as IncomingMessage;
  const res = {} as ServerResponse;
  assert.equal(await h(req, res, 'GET', ['other']), NEXT);
  assert.equal(made, 0, 'not loaded for another family');
  assert.equal(await h(req, res, 'GET', ['fake']), 'done');
  assert.equal(await h(req, res, 'GET', ['fake2', 'x']), 'done');
  assert.equal(await h(req, res, 'GET', ['fake', 'pass']), NEXT, 'its NEXT goes on down the chain');
  assert.equal(made, 1, 'made once');
  assert.deepEqual(seen, [['fake'], ['fake2', 'x']]);
  // The real registry: every family belongs to one feature only.
  const fams = FEATURES.flatMap((f) => f.routes?.families ?? []);
  assert.deepEqual([...fams].sort(), ['asks', 'av', 'batches', 'build', 'calendar', 'creations', 'creative', 'day', 'day-recall', 'desk', 'devlog', 'devloop', 'doc-formats', 'doc-projects', 'gpu', 'habits', 'home-dash', 'infra', 'intent', 'langs', 'later', 'next', 'ntfy', 'offline', 'overnight', 'own-tests', 'phone-hub', 'platform', 'project-ease', 'project-home', 'project-plan', 'project-templates', 'quota', 'read-together', 'shipping', 'studio', 'tailscale', 'thinking', 'tickers', 'todo-sync', 'ui-level', 'visual', 'week-plan', 'writing-projects']);
  assert.equal(new Set(fams).size, fams.length);
});

test('D3.8 through the server: the moved routes answer as before; an unknown family is still 404', async (t) => {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ disclosureAcceptedAt: '2026-11-01T00:00:00Z', timeZone: 'America/Chicago' });
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.57.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as Any };
  };
  const cal = await call('/api/calendar?from=2026-11-01&to=2026-12-01');
  assert.equal(cal.status, 200);
  assert.ok(Array.isArray(cal.json.items), 'the Calendar answers with its items');
  assert.equal((await call('/api/no-such-family')).status, 404);
  // Settings through the real route: the feature fields are where they were.
  const got = (await call('/api/settings')).json;
  assert.equal(got.lookFirst, 'auto');
  assert.equal(got.grokWebSearch, false);
  assert.equal((await call('/api/settings', 'PUT', { lookFirst: 'always' })).status, 400);
  assert.equal((await call('/api/settings', 'PUT', { lookFirst: 'offer' })).status, 200);
  assert.equal(app.settings.get().lookFirst, 'offer');
});

test('D3.9 the tools a feature lists are real tool names', () => {
  // T207: the new features' tools.
  assert.deepEqual(featureTools().sort(), ['api_contract', 'api_request', 'app_assets', 'app_level', 'av_jobs', 'brainstorm_to_brief', 'brand_kit', 'brief_page', 'build_card', 'build_recipes', 'build_run', 'calendar_update', 'capture', 'character_save', 'character_sheet', 'check_in', 'code_diagram', 'code_impact', 'compare_table', 'creative_project', 'data_model', 'day_recall', 'db_connections', 'db_query', 'debugger', 'design_system', 'desk_inbox', 'desk_reply_send', 'desk_unsubscribe', 'dev_log', 'do_not_disturb', 'doc_project', 'document_starter', 'done_means_tests', 'explain_change', 'find_creations', 'focus', 'game_check', 'gpu_queue', 'gpu_status', 'habit_add', 'habit_check', 'habit_list', 'home_routine', 'home_routine_push', 'home_scene', 'home_scene_run', 'image_make', 'image_studio', 'infra_apply', 'infra_plan', 'language_pack', 'later_list', 'later_mark', 'later_save', 'make_3d', 'make_another', 'make_chart', 'match_look', 'meeting_agenda', 'mock_api', 'mock_api_run', 'music_make', 'my_tests', 'notebook_kernel', 'offline_status', 'overnight_batch', 'overnight_run', 'overnight_runs', 'page_from_picture', 'phone_emulator', 'photo_cleanup', 'plan_my_day', 'podcast_make', 'print_ready', 'profile_code', 'project_api_docs', 'project_blog', 'project_brief', 'project_brief_item', 'project_budget', 'project_done_means', 'project_feedback', 'project_from_mine', 'project_home', 'project_import', 'project_lesson', 'project_options', 'project_plan', 'project_preview', 'project_reference', 'project_report', 'project_report_send', 'project_secrets', 'project_share', 'project_share_make', 'project_site', 'project_site_host', 'project_status', 'project_view', 'quality_pass', 'reading_point', 'restate', 'shape_it', 'sheet', 'ship_check_packages', 'ship_ci_rerun', 'ship_ci_watch', 'ship_deploy', 'ship_release', 'ship_release_draft', 'ship_security_check', 'ship_status', 'ship_update_packages', 'ship_watch_pr', 'ship_watch_url', 'social_post_now', 'social_posts', 'store_helper', 'style_train', 'support_desk', 'support_reply', 'thinking_board', 'todo_sync', 'toolchain_check', 'toolchain_install', 'video_edit', 'video_tutorial', 'vision_check', 'voice_studio', 'week_plan', 'whats_next', 'workflow_check', 'wrap_up', 'writing_project']);
  assert.equal(createReadingPointTool(() => undefined).spec.name, 'reading_point');
  // T207 B: the shipping tools the feature lists are the ones it makes.
  assert.deepEqual(createShippingTools(() => undefined as never).map((t) => t.spec.name).sort(), featureTools().filter((n) => n.startsWith('ship_')).sort());
  // T208 D: the platform tools the feature lists are the ones it makes.
  assert.deepEqual(createPlatformTools(() => undefined as never).map((t) => t.spec.name).sort(), [...platform.tools!].sort());
});

test('D3.10 insertAfter keeps order, places after the named entry, puts an unknown one last and never twice', () => {
  assert.deepEqual(insertAfter(['a', 'b', 'c'], [{ item: 'x', after: 'a' }]), ['a', 'x', 'b', 'c']);
  assert.deepEqual(insertAfter(['a', 'b'], [{ item: 'x', after: 'zz' }]), ['a', 'b', 'x']);
  assert.deepEqual(insertAfter(['a', 'x'], [{ item: 'x', after: 'a' }]), ['a', 'x']);
});
