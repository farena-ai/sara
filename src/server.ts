// HTTP API + static web UI. No framework; node:http only.
import { mcpOAuthCallback } from './routes/mcp-signin.ts';
import { isHomeChat } from './home-chat.ts';
import { nextModelViewChecked } from './conv-model.ts';
import { compressedFile, compressible, encodedEtag, etagMatches, pickEncoding } from './static-compress.ts';
import { cacheFor, staticModules, VERSIONED_PATH, versionPage, webBuildId } from './static-version.ts';
import { assertNotHeld, isLegalHold, LegalHoldError } from './legal-hold.ts';
import { needsYouMap, wireNeedsYou, type NeedsYou } from './needs-you.ts';
import { countModels } from './model-names.ts';
import { serveMyApp } from './my-apps.ts';
import { adultModeOn, usePathOf } from './settings.ts';
import { clearTodayCache } from './today.ts';
import { mailAccountsForState } from './mail/accounts.ts';
import { netFetch, privateLocalOn } from './net-guard.ts';
import { createReadStream, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { appLanguage, disclosureUnnamed, en, trOwner } from './i18n.ts';
import { progressText } from './tool-progress.ts';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { qrSvg } from './qr.ts';
import { DemoCallGate } from './demo-calls.ts';
import { newChallenge, verifyAssertion, verifyRegistration } from './webauthn.ts';
import { Updater } from './updates.ts';
import { LiveCall, type ConnectUpstream } from './live.ts';
import { CallBroker } from './calls.ts';
import { speechOf } from './speech.ts';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { DEVICE_TOKEN_PREFIX, deviceLabel, LoginLimiter, OwnerAuth, SESSION_COOKIE } from './auth.ts';
import { createDeviceGate } from './device-gate.ts';
import { createRecoveryRoutes } from './routes/recovery.ts';
import { hostedView } from './hosted.ts';
import { cleanLimits as cleanMemberLimits, COST_LIMITS, HouseholdError, INVITE_HOURS, LEAVING_DAYS, MESSAGE_LIMITS, memberRouteCheck, type MemberRecord, type ModelPick, type PairRegistry } from './household.ts';
import type { FirstClaim } from './claim.ts';
import { cleanScope, DeviceFlow } from './device-flow.ts';
import { handleOpenAI } from './openai-api.ts';
import { responsesUpgrade } from './open-responses-ws.ts';
import { handleMcp } from './mcp-server.ts';
import { cleanScopes, type McpScope } from './mcp-scopes.ts';
import { AlexaService } from './alexa.ts';
import { DEFAULT_APP_NAME, KeyLimiter } from './other-apps.ts';
import { usageLine } from './usage.ts';
import { planTurnOpts } from './work-plan.ts';
import { cleanMore } from './budget.ts';
import { forgetConversationFiles } from './bridges/media.ts';
import { MAX_IMAGES_PER_MESSAGE, UploadError } from './uploads.ts';
import { TogetherStore } from './together.ts';
import { contextFill, primeBudget, runTurn, type TurnOptions, type AppContext, type ChatEvent } from './chat.ts';
import { realOf } from './companion-access.ts';
import { PENDING_LINES, PendingInputs, pendingFor, whileBusySettings } from './pending.ts';
import { NeverStoredChats, neverStoredContext } from './never-stored.ts';
import { answerAside } from './btw.ts';
import { suggestNextAsk } from './next-ask.ts';
import { nextSession, parseCommand, runCommand, type BridgeAdapter } from './bridges/commands.ts';
import { roomChip, roomOfConversation, roomsByKey } from './bridges/rooms.ts';
import { passChatFilesToCall } from './live-files.ts';
import { cameraState, FRAME_MAX_BYTES, SAFETY_PAUSE_MS, VideoSessions, videoSettings } from './video.ts';
import { disclosureText } from './safety.ts';
import { needsName } from './name-first.ts';
import { personalize } from './identity.ts';
import { stripTypeScriptTypes } from 'node:module';
import { identityOf } from './persona.ts';
import { appFaceOf } from './app-face.ts';
import { appIconInfo, manifestIcons, serveAppIcon } from './app-icon.ts';
import { serveAlive } from './alive-serve.ts';
import { cleanTags, CONVERSATION_MODES, Store, type Conversation, type ConversationMode, type StoredMessage } from './store.ts';
import { titleView } from './titles.ts';
import { clampBanter, GROUP_CHANNEL, groupRooms, isGroupChannel, MAX_MEMBERS, MIN_MEMBERS, TURN_STYLES, type GroupRoom, type TurnStyle } from './group.ts';
import { runGroupRound, type RoundMember } from './group-round.ts';
import { voiceRooms } from './voice-room.ts';
import { changeMembers, MembersError } from './group-members.ts';
import { householdRoomRoute, householdRoomOf, streamHouseholdRound } from './household-room-routes.ts';
import { linkablePlacesAll, linkApp, linkNotes } from './bridges/group-room.ts';
import { ToolRegistry } from './tools/registry.ts';
import { clip } from './tools/types.ts';
import { exportAll } from './export.ts';
import { type AppInfo } from './health.ts';
import { summarizeConversation } from './memory-worker.ts';
import { audit } from './audit-trail.ts';
import { cleanClientKey, InFlightKeys, messageWithKey, serverIdOf } from './offline-keys.ts';
import { cleanOfflineAnswer, offlineAnswerAllowed, storeOfflineAnswer } from './offline-answer.ts';
import { helpMediaExists, helpMediaFile, MEDIA_TYPES } from './help-media.ts';
import { as400, bodyKeys, clientIp, cookies, fromPhoneApp, HttpError, isSameOrigin, MAX_BODY, MIME, PHOTO_BODY, readJson, readRaw, safeDecode, SECURITY_HEADERS, send, validWorkspace } from './http.ts';
import { NEXT, type ActiveTurn, type RouteCtx } from './routes/context.ts';
import { createLibraryRoutes } from './routes/library.ts';
import { createCodingRoutes } from './routes/coding.ts';
import { createDeliveryRoutes } from './routes/deliveries.ts';
import { OperationsMonitor } from './operations.ts';
import { DISK_FULL_TEXT, failureText, isDiskFull } from './plain-failures.ts';
import { Telemetry } from './telemetry/index.ts';
import { readiness, serveMetrics } from './telemetry/endpoint.ts';
import { createTelemetryRoutes } from './routes/telemetry.ts';
import { createOperationsRoutes } from './routes/operations.ts';
import { createEvalRoutes } from './routes/evals.ts';
import { createSkillRoutes } from './routes/skills.ts';
import { createPluginRoutes } from './routes/plugins.ts';
import { createAgentRoutes } from './routes/agents.ts';
import { createHookRoutes } from './routes/hooks.ts';
import { createPersistRoutes } from './routes/persist.ts';
import { createPreciseRoutes } from './routes/precise.ts';
import { createSecondOpinionRoutes } from './routes/second-opinion.ts';
import { createLeanRoutes } from './routes/lean.ts';
import { createGetStartedRoutes } from './routes/get-started.ts';
import { createEasyStartRoutes } from './routes/easy-start.ts';
import { featureRoutes } from './features/index.ts';
import { DOOR_COMPANION, tailnodes } from './tailscale-nodes.ts';
import { aliasHeaders } from './header-alias.ts';
import { sharedReleases } from './download.ts';
import { createWorkProfileRoutes } from './routes/work-profile.ts';
import { compactNow, foldView, listFolds } from './compact.ts';
import { ensureLeanTables, setChatPin, setLeanOff, toolsView } from './lean.ts';
import { createSafetyCheckRoutes } from './routes/safety-check.ts';
import { createReadinessRoutes } from './routes/readiness.ts';
import { createSelfTestRoutes } from './routes/self-test.ts';
import { createRoutineRoutes } from './routes/routines.ts';
import { createTimelineRoutes } from './routes/timeline.ts';
import { createContinueHereRoutes } from './routes/continue-here.ts';
import { createAutomationRoutes } from './routes/automations.ts';
import { createErrandRoutes } from './routes/errands.ts';
import { createLongGoalRoutes } from './routes/long-goals.ts';
import { createStudyRoutes } from './routes/study.ts';
import { createMediaRoutes } from './routes/media.ts';
import { createTravelRoutes } from './routes/travel.ts';
import { createMoneyRoutes } from './routes/money.ts';
import { createHealthLogRoutes } from './routes/health-log.ts';
import { createDocStudioRoutes } from './routes/doc-studio.ts';
import { createPhoneCallRoutes, phoneUpgrade, phoneWebhook } from './routes/phone-calls.ts';
import { createFamilyRoutes } from './routes/family.ts';
import { createInboxRoutes } from './routes/inbox.ts';
import { createWaitingRoutes } from './routes/waiting.ts';
import { createWatchRoutes } from './routes/watches.ts';
import { familyScreenRoutes } from './family-screen.ts';
import { serveWsView } from './documents/workspace-view.ts';
import { createMessagesRoutes } from './routes/messages.ts';
import { createSupportRoutes, handleSupportPeer } from './routes/support.ts';
import { createRemoteRepairRoutes, handleRepairPeer } from './routes/remote-repair.ts';
import { createSharedProjectRoutes, handleSharedProjectPeer } from './routes/shared-projects.ts';
import { createFriendTimeRoutes, handleFriendTimePeer } from './routes/friend-time.ts';
import { createCarryRoutes, handleCarryPeer } from './routes/carry.ts';
import { createMarketRoutes, handleMarketPeer } from './routes/market.ts';
import { createRepairRoutes } from './routes/repair.ts';
import { createSelfCodeRoutes } from './routes/self-code.ts';
import { createDashboardRoutes } from './routes/dashboard.ts';
import { createDataSourceRoutes } from './routes/data-sources.ts';
import { createResearchRoutes } from './routes/research.ts';
import { createRecordsRoutes } from './routes/records.ts';
import { createLearnRoutes } from './routes/learn.ts';
import { learnAskCommand } from './learn.ts';
import { webSearchOff } from './web-search-auto.ts';
import { createMeetingRoutes } from './routes/meetings.ts';
import { createBizRoutes } from './routes/biz.ts';
import { createBizPackRoutes } from './routes/bizpack.ts';
import { createMyDetailsRoutes } from './routes/my-details.ts';
import { createMyDayRoutes } from './routes/my-day.ts';
import { createWritingRoutes } from './routes/writing.ts';
import { createFactsRoutes } from './routes/facts.ts';
import { createWorkRoutes } from './routes/work.ts';
import { createCrewRoutes } from './routes/crews.ts';
import { createTeamRunRoutes } from './routes/team-runs.ts';
import { createWorkerRoutes } from './routes/workers.ts';
import { createTriggerRoutes } from './routes/triggers.ts';
import { createMemoryTidyRoutes } from './routes/memory-tidy.ts';
import { createWorkingStyleRoutes } from './routes/working-style.ts';
import { createDecisionRoutes } from './routes/decisions.ts';
import { createRecallRoutes } from './routes/recall.ts';
import { createSessionContinuityRoutes } from './routes/session-continuity.ts';
import { sceneChipFor } from './shared-scenes-policy.ts';
import { createSceneRoutes } from './routes/scenes.ts';
import { pickupsFor } from './pickup.ts';
import { createAgendaRoutes } from './routes/agenda.ts';
import { createPlannerRoutes } from './routes/planner.ts';
import { createBoardRoutes, DEMO_CARD_ACTIONS } from './routes/board.ts';
import { createMemoryRoutes } from './routes/memory.ts';
import { createPeopleRoutes } from './routes/people.ts';
import { createRoomRoutes } from './routes/rooms.ts';
import { createConnectionsRoutes, createHomeAssistantApi } from './routes/connections.ts';
import { createAdminRoutes } from './routes/admin.ts';
import { createGovernanceRoutes } from './routes/governance.ts';
import { createSharePublic, createShareRoutes } from './routes/share.ts';
import { createProjectPublic } from './routes/project-public.ts';
import { createChatExportRoutes } from './routes/chat-export.ts';
import { createLegacyPublic } from './routes/legacy.ts';
import { createExtensionRoutes } from './routes/extension.ts';
import { ssoOwnerRoute, ssoPeople, ssoPublicRoute } from './routes/sso.ts';
import { HomeSso } from './home-sso.ts';
import { extOrigin } from './extension.ts';
import { createBookingPublic, createBookingRoutes } from './routes/booking.ts';
import { createReceptionPublic } from './routes/reception.ts';
import { createMcpAppRoutes } from './routes/mcp-apps.ts';
import { createEditorRoutes } from './routes/editor.ts';
import { createWorktreeRoutes } from './routes/worktrees.ts';
import { cleanEditorLink } from './editor-link.ts';
import { policy } from './policy-profile.ts';
import { shares } from './share.ts';
import { createUsageReportRoutes } from './routes/usage-report.ts';
import { createCompanionAccessRoutes } from './routes/companion-access.ts';
import { createExclusivityRoutes } from './routes/exclusivity.ts';
import { createTrustReportRoutes } from './routes/trust-report.ts';
import { createMemberToolsRoutes } from './routes/member-tools.ts';
import { createPhoneHelperRoutes } from './routes/phone-helper.ts';
import { createPhoneRoutes } from './routes/phone.ts';
import { createShortcutRoutes } from './routes/shortcuts.ts';
import { badgeCount } from './shortcuts.ts';
import { phoneMayApprove } from './phone-actions.ts';
import type { ReportSource, UsageBudgets } from './usage-report.ts';
import { createModelsRoutes } from './routes/models.ts';
import { createModelTestsRoutes } from './routes/model-tests.ts';
import { createHerRoutes } from './routes/her.ts';
import { createVoiceRoutes } from './routes/voice.ts';
import { createLiveUpgrade } from './routes/live.ts';
import { refuseUpgrade } from './ws.ts';
import { createHandsRoutes, createHandsUpgrade } from './routes/hands.ts';
import { PROXY_BLOCKED_MESSAGE } from './hands.ts';
import { createMoveInPublic, createMoveInRoutes, serveCollector, serveMoveInFile } from './routes/movein.ts';
import { createHubRoutes } from './routes/hub.ts';
import { createOwnerCheckRoutes } from './routes/owner-checks.ts';
import { createWhatsNewRoutes } from './routes/whats-new.ts';
import { createStoreRoutes } from './routes/store.ts';
import { createSpendRoutes } from './routes/spend.ts';
import { createPrereqRoutes } from './routes/prereqs.ts';
import { createPackRoutes } from './routes/packs.ts';
import { createWakeRoutes } from './routes/wake.ts';
import { createAppUpdateRoutes } from './routes/app-updates.ts';
import { everyJob } from './tick-jobs.ts';

// Kept exported from here for main.ts and the tests.
export { clientIp, fromPhoneApp, fromSaraApp, proxyTrust } from './http.ts';
export { HA_CHANNEL } from './routes/connections.ts';

function validMode(v: unknown): ConversationMode {
  if (!CONVERSATION_MODES.includes(v as ConversationMode)) throw new HttpError(400, 'mode must be chat or coding');
  return v as ConversationMode;
}

function tagsOrThrow(v: unknown): string[] {
  try {
    return cleanTags(v);
  } catch (err) {
    throw as400(err);
  }
}

export interface ServerOptions extends UsageReportOptions {
  /** R2: the download page's release lookup (tests pass a fixture; default: one shared cache per process). */
  releases?: { get(): Promise<import('./download.ts').ReleaseInfo> };
  app: AppContext;
  auth: OwnerAuth;
  webDir: string;
  /** Version info for the health page. */
  info?: AppInfo;
  /** Send the Secure flag on cookies (set when served over HTTPS / behind a TLS proxy). */
  secureCookies?: boolean;
  /** R4: how long Ask Sara waits before "I'm on it" (tests use a short one). */
  shortcutAskBudgetMs?: number;
  /** R4: where the owner's iCloud links for the ready-made shortcuts are kept (the owner's data folder; every space reads the same). */
  shortcutLinksDir?: string;
  /**
   * Trust X-Forwarded-For from a local reverse proxy (SARA_TRUST_PROXY=1). Security review (L7):
   * `{ secret }` trusts it only on requests carrying the X-Sara-Proxy header with that per-install
   * secret (Caddy adds it); `{ secret: '' }` never trusts it (tailscale serve can't add a header),
   * so rate limits count by connection. X-Forwarded-Proto is trusted either way.
   */
  trustProxy?: boolean | { secret: string };
  /** Tests: a fake voice service for live calls. */
  liveConnect?: ConnectUpstream;
  /** Demo server for app review and trying Sara out (SARA_DEMO=1, Phase 16). */
  demo?: boolean;
  /** Tests: where to look for the sara-updater.path unit (default /etc/systemd/system). */
  updaterUnitDir?: string;
  /** Tests: which system's way of updating to use (default: this one's; linux when updaterUnitDir is set). */
  updaterPlatform?: NodeJS.Platform;
  /** Tests: a stand-in for the network when checking for a new release (Windows/macOS). */
  updaterFetch?: typeof fetch;
  /** Demo: messages per day for everyone together (SARA_DEMO_DAILY, default 300). */
  demoDaily?: number;
  /** Demo: the reviewer code that unlocks live calls (SARA_DEMO_CALL_CODE; unset = no calls in the demo). */
  demoCallCode?: string;
  /** Demo: minutes of live calls per day for everyone together (SARA_DEMO_CALL_MINUTES_PER_DAY, default 30). */
  demoCallMinutesPerDay?: number;
  /** Tests: the demo call limits (per call, clock). */
  demoCallPerCallMs?: number;
  /** Accept reports from other Sara servers and apps (the app developer's inbox, Phase 19). */
  reportInbox?: boolean;
  /** Where this server sends reports for the developer (SARA_REPORT_TO; "off" = never). */
  reportTo?: string;
  /** Phase 31: all companions on this server (the app above is one of them). */
  companions?: import('./companions.ts').CompanionManager;
  /** Phase 59: first sign-in in the browser on a new server (src/claim.ts); shared by every companion. */
  claim?: FirstClaim;
  /**
   * Phase 71: household mode. `member` is set for a member's space (their record, read live), and
   * makes this server answer only the member routes (src/household.ts → MEMBER_ROUTES). `household`
   * is set for the owner's space: the admin page and joining with an invite.
   */
  member?: MemberHooks;
  household?: HouseholdHooks;
  /** Phase 71: sign-in registries shared by every space (device codes, pairing codes, passkey challenges). */
  deviceFlow?: DeviceFlow;
  pairs?: PairRegistry;
  challenges?: Map<string, { purpose: 'signin' | 'register' | 'confirm'; expires: number }>;
  /** Phase 71: the space this server belongs to ('owner' or a member id), for the shared registries. */
  spaceId?: string;
  /** Phase 71: whether anyone on this server has a passkey (the sign-in page offers passkey sign-in). */
  anyPasskeys?: () => boolean;
  /** T70 (tests): how the recovery emails go out (default: the owner's own mailbox, src/routes/recovery.ts). */
  recoveryMail?: (m: { to: string; subject: string; body: string }) => Promise<void>;
  /** V0.8: OpenID Connect sign-in shared by every space (src/home-sso.ts; made here when absent). */
  sso?: HomeSso;
  /** Phase 72: her Alexa skill, shared by every space (main.ts routes each linked Alexa to its person). */
  alexa?: AlexaService;
}

/** Phase 71: what a member's space needs from main.ts. */
/** EC15: what the owner's space reads for usage reports (every person), set by main.ts. */
export interface UsageReportOptions {
  usageSources?: () => ReportSource[];
  usageBudgets?: UsageBudgets;
}

export interface MemberHooks {
  record: () => MemberRecord | undefined;
  /** Every companion of this member, for their own export and usage. */
  apps: () => AppContext[];
  /** Deletes this member's whole space (asked by the member, re-authenticated). */
  deleteSelf: () => Promise<void>;
}

/** Phase 71: the owner's household admin, implemented in main.ts (it builds and stops spaces). */
export interface HouseholdHooks {
  store: import('./household.ts').HouseholdStore;
  /** The owner's chat models a member may be given. */
  models: () => (ModelPick & { label: string })[];
  /** Uses an invite: makes the member's space; returns their token (shown once) and a session cookie value. */
  join: (code: string, confirm18: unknown, deviceLabel: string) => Promise<{ token: string; session: { value: string; maxAgeSeconds: number } }>;
  usage: (id: string) => ReturnType<typeof import('./household.ts').memberUsage> | null;
  /** Deletes a member's space now (after Remove). */
  deleteNow: (id: string) => Promise<void>;
  /** Signs a member out everywhere (suspend, remove). */
  signOutAll: (id: string) => void;
  /** V0.8: a new session in a member's space (OpenID Connect sign-in mapped to them). */
  sessionFor?: (id: string, label: string) => { value: string; maxAgeSeconds: number; id: string } | undefined;
  /** W2.3: a notification to a hosted friend's own devices (e.g. their space is closing). */
  tellHosted?: (id: string, title: string, body: string, params?: Record<string, string | number>) => void;
}

/** A soft square picture with a companion's initial (until she has a look of her own). */
export function initialPicture(name: string): string {
  const letter = ([...name.trim()][0] ?? '?').toUpperCase().replace(/[<>&"']/g, '?');
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},55%,72%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360},50%,52%)"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><text x="256" y="256" dy="0.35em" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="240" font-weight="600" fill="#fff">${letter}</text></svg>`;
}

/** The cookie (and header) naming the companion the app is talking to. */
export const COMPANION_COOKIE = 'sara_companion';

/**
 * Phase 31: which companion a request is for. A conversation in the path decides (so links and
 * notifications from any companion open in the right place); otherwise the app's choice, from
 * the x-sara-companion header or the sara_companion cookie; otherwise the first companion.
 */
export function pickCompanion(companions: import('./companions.ts').CompanionManager, req: IncomingMessage): import('./companions.ts').Companion {
  // T89: a request through a companion's own Tailscale door is hers, whatever it asks for.
  const door = (req as unknown as Record<symbol, string | undefined>)[DOOR_COMPANION];
  if (door) {
    const own = companions.get(door);
    if (own) return own;
  }
  const path = (req.url ?? '/').split('?')[0];
  const conv = /^\/api\/(?:conversations|live)\/([0-9a-f-]{36})(?:\/|$)/.exec(path)?.[1];
  if (conv) {
    const owner = companions.byConversation(conv);
    if (owner) return owner;
  }
  const ring = /^\/api\/calls\/([\w-]{6,64})\/(?:decline|cancel)$/.exec(path)?.[1];
  if (ring) {
    const owner = companions.byRing(ring);
    if (owner) return owner;
  }
  // T88: the phone provider's webhooks and media stream name a non-main companion's own line (?c=<id>).
  if (path.startsWith('/tel/twilio/')) {
    const c = new URL(req.url ?? '/', 'http://x').searchParams.get('c');
    const owner = c ? companions.get(c) : undefined;
    if (owner) return owner;
  }
  const h = req.headers['x-sara-companion'];
  const want = (Array.isArray(h) ? h[0] : h) || cookies(req)[COMPANION_COOKIE];
  return companions.get(want) ?? companions.main;
}

// Pairing codes: 12 letters/digits without look-alikes (about 59 bits), shown as XXXX-XXXX-XXXX.
/** 3.49.1: why a sign-in ended, in the 401 body and on the sign-in page (translated in the apps). */
export const SIGNED_OUT_IDLE = en('You were signed out because this device was not used for 30 days. Sign in again to continue.');
export const SIGNED_OUT_REMOVED = en('This device was signed out (under Devices and sign-in, or when the owner token was reset). Sign in again to continue.');

const PAIR_ALPHABET ='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PAIR_LEN = 12;
const PAIR_MS = 10 * 60_000;
export function newPairCode(): string {
  let s = '';
  // Rejection sampling keeps every character equally likely.
  while (s.length < PAIR_LEN) for (const b of randomBytes(PAIR_LEN)) if (b < 248 && s.length < PAIR_LEN) s += PAIR_ALPHABET[b % 31];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
/** Typing is forgiving: lower case, spaces and dashes are fine; O→0 and I/L→1 aren't in the alphabet. */
export const normalizePairCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** T43 (C3): a chat's own thinking level; null or '' gives it back to the level in Settings. */
function thinkingOrThrow(v: unknown): 'quick' | 'balanced' | 'thorough' | 'max' | null {
  if (v === null || v === '') return null;
  if (v === 'quick' || v === 'balanced' || v === 'thorough' || v === 'max') return v;
  throw new HttpError(400, 'Pick Quick, Balanced, Thorough or Max.');
}

export function createSaraServer(opts: ServerOptions): Server {
  const { app, auth } = opts;
  const operations = new OperationsMonitor();
  // EC3: metrics and traces for operators (src/telemetry/, docs/ops/EC3_DESIGN.md); off by default.
  const telemetry = new Telemetry({ version: opts.info?.version ?? 'dev' });
  const limiter = new LoginLimiter();
  // Device-code start/poll get their own budget: an app (or a flood of them) can't lock the owner
  // out of signing in, and sign-in failures don't block apps.
  const deviceLimiter = new LoginLimiter(20);
  const releaseCache = opts.releases ?? sharedReleases();
  const active = new Map<string, ActiveTurn>();
  app.isBusy = (id) => active.has(id);
  // 3.0.3: a waiting approval starting or ending tells the sidebar (the needs-you dot).
  wireNeedsYou(app);
  const webRoot = resolve(opts.webDir);
  const indexHtml = join(webRoot, 'index.html');
  const identitySrc = join(webRoot, '..', 'src', 'identity.ts');
  // Built-in wording names the owner's companion (written for "Sara"/she, see identity.ts).
  const me = (t: string) => personalize(t, identityOf(app.persona));
  // Her voice and hearing (Grok voice key or sign-in, speech APIs, the on-server voice).
  const speech = speechOf(app);
  const grokSignedIn = () => speech.grokSignedIn();
  const xaiKeySync = () => speech.xaiKeySync();
  const xaiKey = () => speech.xaiKey();
  // Phase 11: one live call at a time.
  let liveCall: LiveCall | undefined;
  // Phase 26: Sara calls you (rings every signed-in app; the first to answer gets the call).
  app.calls ??= new CallBroker(app, { canCall: () => speech.hasXai(), canSpeak: () => speech.canSendNotes() || ((app.settings.get().voice?.tts ?? 'local') === 'local' && Boolean(app.voice)) });
  app.calls.setInCall(() => Boolean(liveCall && !liveCall.ended));
  // T178: chat apps pass the owner's photos and documents into the live call too (src/live-files.ts).
  app.liveCallNow = () => (liveCall && !liveCall.ended ? liveCall : undefined);
  // Phase 69: video calls (the owner's optional camera): limits and, for classic calls, the newest
  // picture, in memory only (src/video.ts).
  const videos = new VideoSessions();
  // identity.ts is shared with the browser: served with its types stripped (no build step).
  let identityJs: string | undefined;

  // Secure when configured, or (Phase 24) whenever the page is served over https: directly, or
  // through a trusted reverse proxy that says so.
  const isHttps = (req: IncomingMessage) => Boolean((req.socket as { encrypted?: boolean }).encrypted) || (Boolean(opts.trustProxy) && String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https');
  const cookieFor = (req: IncomingMessage) => (value: string, maxAge: number) =>
    `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${opts.secureCookies || isHttps(req) ? '; Secure' : ''}`;

  // V0.8: OpenID Connect sign-in (never in the demo; a member's space only signs its own sessions out).
  const homeSso = opts.demo ? undefined : (opts.sso ?? (opts.member ? undefined : new HomeSso({ dataDir: app.dataDir, vault: app.vault, people: () => ssoPeople(app.settings.get().ownerName ?? '', opts.household?.store), privateLocal: privateLocalOn })));
  // C15: approve a new device from chat (src/device-gate.ts).
  const gate = createDeviceGate({ app, auth, demo: Boolean(opts.demo), member: Boolean(opts.member), ...(opts.trustProxy ? { trustProxy: opts.trustProxy } : {}) });

  /** 3.49.1: why this request's sign-in (a cookie, or an app's device token) no longer works, if it is one that ended. */
  function signedOutWhy(req: IncomingMessage): 'idle' | 'removed' | undefined {
    const header = req.headers.authorization;
    if (header?.startsWith(`Bearer ${DEVICE_TOKEN_PREFIX}`)) return auth.deviceTokenReason(header.slice(7));
    if (header) return undefined;
    return auth.signedOutReason(cookies(req)[SESSION_COOKIE]);
  }

  function isAuthed(req: IncomingMessage): boolean {
    const header = req.headers.authorization;
    // Phase 52: an app the owner approved with a device code (it was approved while signed in, so
    // it works with two-step sign-in on too; signing it out under Devices ends it).
    if (header?.startsWith(`Bearer ${DEVICE_TOKEN_PREFIX}`)) {
      // Phase 57: an API key for another app only works on /v1 and /mcp, never on the app's own API.
      const id = opts.demo ? undefined : auth.deviceTokenId(header.slice(7));
      // Phase 100: an agent's key (A2A) only works on /a2a.
      return id !== undefined && auth.deviceKind(id) !== 'api' && auth.deviceKind(id) !== 'a2a';
    }
    // Phase 24: with two-step sign-in on, the owner token alone is no longer enough.
    if (header?.startsWith('Bearer ')) {
      // C15: with new-device approval on, the owner token as a header works only on this computer
      // (from elsewhere it would skip the approval: sign in, or use a device code or an API key).
      const ok = !auth.twoStepOn && auth.verifyToken(header.slice(7)) && gate.ownerTokenOk(req);
      // Phase 59: the owner token was used, so the server has its owner: browser setup ends.
      if (ok) auth.markSignedIn();
      return ok;
    }
    return auth.verifySession(cookies(req)[SESSION_COOKIE]);
  }

  function projectOrThrow(raw: unknown) {
    const id = Number(raw);
    const p = app.planner?.projects(true).find((x) => x.id === id);
    if (!p) throw new HttpError(400, 'That project does not exist.');
    return p;
  }

  function savePhotos(raw: unknown): string[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new HttpError(400, 'images must be a list.');
    if (raw.length > MAX_IMAGES_PER_MESSAGE) throw new HttpError(400, 'Send up to {n} photos at a time.', { params: { n: MAX_IMAGES_PER_MESSAGE } });
    if (raw.length && !app.uploads) throw new HttpError(400, 'Photos are not available on this server.');
    try {
      return raw.map((d) => app.uploads!.save(String(d)).id);
    } catch (err) {
      if (err instanceof UploadError) throw new HttpError(400, err.message);
      throw err;
    }
  }

  function requireDisclosure(req: IncomingMessage): void {
    if (opts.demo ? !demoAccepted.has(visitorKey(req)) : !app.settings.get().disclosureAcceptedAt) throw new HttpError(403, 'Accept the disclosure first.');
  }

  // ---------- Demo server (Phase 16, SARA_DEMO=1) ----------
  // For app review and trying Sara out. Every visitor gets their own conversations, kept only in
  // memory (off the record: never on disk, no memory, no tools) and gone after a few idle hours.
  // Settings and everything else that changes the server are refused. Each visitor accepts the
  // AI disclosure themselves. Daily message limits keep the model bill small.
  const DEMO_IDLE_MS = 6 * 3600_000;
  const DEMO_TURNS_PER_VISITOR = 40;
  const DEMO_TURNS_PER_DAY = opts.demoDaily ?? 300;
  const demoAccepted = new Set<string>();
  const demoOwner = new Map<string, string>(); // conversation id → visitor
  const demoTurns = new Map<string, number>();
  let demoDay = '';
  let demoTotal = 0;
  // Live calls in the demo, for app review: only with the reviewer code, 5 minutes a call, and a
  // daily budget of minutes for everyone together.
  const demoCalls = new DemoCallGate({ code: opts.demo ? opts.demoCallCode : undefined, ...(opts.demoCallMinutesPerDay !== undefined ? { minutesPerDay: opts.demoCallMinutesPerDay } : {}), ...(opts.demoCallPerCallMs !== undefined ? { perCallMs: opts.demoCallPerCallMs } : {}), now: Date.now });
  if (demoCalls.refused) console.warn(`demo calls: ${demoCalls.refused}`);
  /** Who is asking: the signed-in device (cookie), or the owner token. */
  const visitorKey = (req: IncomingMessage): string => auth.sessionId(cookies(req)[SESSION_COOKIE]) ?? 'token';
  function demoTurnAllowed(req: IncomingMessage): void {
    if (!opts.demo) return;
    const day = new Date().toISOString().slice(0, 10);
    if (day !== demoDay) {
      demoDay = day;
      demoTotal = 0;
      demoTurns.clear();
    }
    const k = visitorKey(req);
    const n = demoTurns.get(k) ?? 0;
    if (n >= DEMO_TURNS_PER_VISITOR || demoTotal >= DEMO_TURNS_PER_DAY) throw new HttpError(429, 'That’s all for the demo today. Install {brand} on your own server for unlimited use.');
    demoTurns.set(k, n + 1);
    demoTotal++;
  }
  /** What a demo visitor may change: their own conversations, signing out. Everything else is read-only. */
  // Phase 99: 'boards' (the demo's sample board, per visitor, in memory) and its card actions below.
  const DEMO_WRITES = new Set(['conversations', 'disclosure', 'logout', 'demo', 'reports', 'boards']);
  /** Security review: routes an app signed in with a device code may not use (sign-in settings, devices, approving apps). */
  // Phase 100: 'agents' (A2A keys and peers) too. EC4/EC5: the audit trail and the policy.
  const DEVICE_TOKEN_DENIED = new Set(['devices', 'device', 'security', 'passkey', 'two-step', 'owner-token', 'pair', 'other-apps', 'hands', 'agents', 'hooks', 'deliveries', 'operations', 'audit', 'policy', 'prereqs', 'isolation', 'crews', 'team-runs', 'workers', 'triggers', 'secrets', 'data-rights', 'readiness', 'phone-helper', 'app-updates', 'member-tools', 'sso', 'recovery']);
  /**
   * X0: what an app signed in with a device code may read but not change: what runs on the server
   * (tool servers start a program, add-ons, tool permissions, code changes) and backups, which hold
   * the vault and its key (so no download either). A stolen app token is not the owner.
   */
  const DEVICE_TOKEN_READ_ONLY = new Set(['mcp', 'plugins', 'tools', 'self-code', 'backups']);
  /**
   * EC4: route groups whose changes get an audit row. Approvals are recorded by the chat (with the
   * tool name) and policy changes by the policy store, so each action writes exactly one row.
   */
  const AUDITED = new Set(['support', 'remote-repair', 'repair', 'team-runs', 'messages', 'family', 'booking', 'accounting', 'work', 'inbox', 'login', 'logout', 'sso', 'passkey', 'two-step', 'owner-token', 'pair', 'device', 'devices', 'security', 'claim', 'household', 'settings', 'tools', 'providers', 'subscriptions', 'local-models', 'private-local', 'adult', 'store', 'plugins', 'packs', 'skills', 'mcp', 'search', 'backups', 'export', 'import', 'history-import', 'movein', 'bridges', 'chats', 'alexa', 'agents', 'hooks', 'other-apps', 'hands', 'computer', 'google', 'mail', 'spotify', 'companion-access', 'github', 'github-watch', 'ssh', 'home', 'access', 'desktop-apps', 'safety-check', 'sandbox', 'security-pass', 'threat-model', 'redteam', 'budgets', 'precise', 'persist', 'lean', 'operations', 'deliveries', 'companions', 'voice', 'push', 'phone', 'wake', 'audit', 'isolation', 'crews', 'workers', 'triggers', 'automations', 'errands', 'goal-plans', 'money', 'bizpack', 'phone-calls', 'my-details', 'writing', 'facts', 'memory-tidy', 'working-style', 'readiness', 'worktrees', 'coding-depth', 'workspaces', 'app-updates', 'trips', 'data-sources', 'doc-studio', 'extension', 'market', 'records', 'recovery', 'my-day']);
  const VERB: Record<string, string> = { POST: 'do', PUT: 'change', PATCH: 'change', DELETE: 'remove' };
  const auditRequest = (req: IncomingMessage, res: ServerResponse, method: string, parts: string[]) => {
    const dev = deviceTokenOf(req);
    const st = res.statusCode;
    const ua = String(req.headers['user-agent'] ?? '');
    const target = parts.slice(1, 3).filter((p) => /^[\w.:@-]{1,80}$/.test(p)).join('/');
    audit({
      action: `${parts[0]}.${VERB[method] ?? 'do'}`,
      ...(target ? { target } : {}),
      role: opts.member ? 'member' : dev ? 'device' : 'owner',
      who: opts.member ? `member:${spaceId}` : dev ? `device:${dev.slice(0, 12)}` : 'owner',
      channel: dev ? `app:${auth.deviceKind(dev) ?? 'app'}` : /SaraPhone\//.test(ua) ? 'phone' : /SaraDesktop\//.test(ua) ? 'desktop' : 'web',
      outcome: st < 400 ? 'ok' : st === 401 || st === 403 || st === 409 || st === 429 ? 'refused' : 'failed',
      ...(bodyKeys(req) ? { keys: bodyKeys(req) } : {}),
    });
  };
  /**
   * Phase 24 (security review): what a demo visitor may read. Everyone on the demo is "signed in",
   * so owner-only pages (backups, files, health details, accounts, devices…) must be listed out,
   * not left open.
   */
  const DEMO_READS = new Set(['live', 'session', 'conversations', 'events', 'persona', 'look', 'sara', 'memories', 'memory', 'projects', 'tasks', 'notes', 'reminders', 'planner', 'scrapbook', 'today', 'tags', 'find', 'approvals', 'jobs', 'setup', 'checklist', 'review', 'briefing', 'providers', 'tools', 'settings', 'uploads', 'reports', 'boards']);
  if (opts.demo) {
    everyJob('demo sweep', 10 * 60_000, () => {
      const cutoff = Date.now() - DEMO_IDLE_MS;
      for (const c of offStore.listConversations()) if (Date.parse(c.updatedAt) < cutoff && !active.has(c.id)) (offStore.deleteConversation(c.id), demoOwner.delete(c.id));
      // Demo sign-ins last a day.
      for (const d of auth.devices()) {
        if (Date.parse(d.createdAt) >= Date.now() - 24 * 3600_000) continue;
        auth.signOut(d.id);
        // Hardening L3: the reviewer-code unlock (and the accepted notice) end with the session.
        demoCalls.forget(d.id);
        demoAccepted.delete(d.id);
      }
      prunePush();
    });
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse, asked: string): Promise<void> {
    // Z4 (src/static-version.ts): /v/<id>/x.js is x.js, and when <id> is the current set of scripts
    // and stylesheets the browser may keep it without asking again. Nothing else lives under /v/.
    const buildId = webBuildId(webRoot, [identitySrc]);
    let pathname = asked;
    let keep = 'no-cache';
    if (asked.startsWith('/v/')) {
      const m = VERSIONED_PATH.exec(asked);
      if (!m) throw new HttpError(404, 'Not found');
      keep = cacheFor(m[1] === buildId);
      pathname = `/${m[2]}`;
    }
    const versioned = pathname !== asked;
    if (pathname === '/identity.js') {
      identityJs ??= stripTypeScriptTypes(readFileSync(identitySrc, 'utf8'));
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': keep, ...SECURITY_HEADERS });
      return void res.end(req.method === 'HEAD' ? undefined : identityJs);
    }
    // Ownicon: the companion's app icon at any size, and as a .ico (src/app-icon.ts).
    if (pathname === '/app-icon.png' || pathname === '/app-icon.ico') return serveAppIcon(req, res, pathname, isAuthed(req) && !opts.demo ? app : undefined, webRoot);
    if (pathname === '/manifest.webmanifest') {
      // The installed app is named after the companion (only for the signed-in owner).
      const m = JSON.parse(readFileSync(join(webRoot, 'manifest.webmanifest'), 'utf8')) as Record<string, unknown>;
      if (isAuthed(req)) m.name = m.short_name = app.persona.name;
      // Ownicon: her own icons while signed in (src/app-icon.ts), Sara's art for the sign-in page.
      if (isAuthed(req) && !opts.demo) m.icons = manifestIcons(appFaceOf(app).tag);
      res.writeHead(200, { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache', ...SECURITY_HEADERS });
      return void res.end(req.method === 'HEAD' ? undefined : JSON.stringify(m));
    }
    // W2.5: the how-to clips under docs/media (src/help-media.ts; nothing else from docs/).
    if (pathname.startsWith('/docs/media/')) {
      const file = helpMediaFile(webRoot, pathname);
      if (!helpMediaExists(file)) throw new HttpError(404, 'Not found');
      res.writeHead(200, { 'content-type': MEDIA_TYPES[file.split('.').pop()!], 'cache-control': 'public, max-age=86400', ...SECURITY_HEADERS });
      return void (req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res));
    }
    // 3.52 Alive look (src/alive-serve.ts): her loops from this companion's look/alive/, signed in only,
    // with byte ranges; only files the manifest names; an adults-only look's loops need Adult mode.
    if (pathname.startsWith('/sara/alive/')) {
      const name = safeDecode(pathname.slice('/sara/alive/'.length));
      const look = isAuthed(req) && !opts.demo ? app.look : undefined;
      if (!look?.custom || !serveAlive(req, res, look.dir, name, { adultOk: adultModeOn(app.settings.get()) && !fromPhoneApp(req) })) throw new HttpError(404, 'Not found');
      return;
    }
    const rel = pathname === '/' ? 'index.html' : pathname === '/pair' ? 'pair.html' : pathname === '/device' ? 'device.html' : pathname === '/privacy' ? 'privacy.html' : pathname === '/support' ? 'support.html' : pathname === '/help' ? 'help.html' : pathname === '/download' ? 'download.html' : pathname === '/family-screen' ? 'family-screen.html' : safeDecode(pathname).replace(/^\/+/, '');
    // Phase 31: a companion without a look of her own yet shows her initial, not Sara's face.
    if (app.companionId && app.companionId !== 'main' && isAuthed(req) && !app.look?.custom && /^(sara-portrait|sara-avatar)\.jpg$|^sara\/[\w-]+\.jpg$/.test(rel)) {
      const svg = initialPicture(app.persona.name);
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-cache', ...SECURITY_HEADERS });
      return void res.end(req.method === 'HEAD' ? undefined : svg);
    }
    // A1: the built-in look's face landmarks don't fit a custom look (or a companion's initial): the
    // living portrait then finds them from that look's own frames (web/avatar-gl.js).
    if (rel === 'sara/face.json' && isAuthed(req) && (app.look?.custom || (app.companionId && app.companionId !== 'main'))) throw new HttpError(404, 'Not found');
    // A custom look replaces the built-in art for the signed-in owner.
    // The he/they default look (when no custom look exists) also comes from fileOrDefault.
    const custom = isAuthed(req) ? app.look?.fileOrDefault(rel) : undefined;
    if (!custom && isAuthed(req) && app.look?.missing(rel)) throw new HttpError(404, 'Not found');
    if (custom) {
      const cs = statSync(custom);
      const ctag = `"l${cs.size.toString(36)}-${Math.floor(cs.mtimeMs).toString(36)}"`;
      if (req.headers['if-none-match'] === ctag) {
        res.writeHead(304, { etag: ctag, 'cache-control': 'no-cache', ...SECURITY_HEADERS });
        return void res.end();
      }
      const head = readFileSync(custom).subarray(0, 4);
      res.writeHead(200, { 'content-type': custom.endsWith('.json') ? 'application/json' : head[0] === 0x89 ? 'image/png' : head[0] === 0x52 ? 'image/webp' : 'image/jpeg', 'cache-control': 'no-cache', etag: ctag, ...SECURITY_HEADERS });
      if (req.method === 'HEAD') return void res.end();
      return void createReadStream(custom).pipe(res);
    }
    const file = resolve(webRoot, normalize(rel));
    if (file !== webRoot && !file.startsWith(webRoot + sep)) throw new HttpError(404, 'Not found');
    const found = existsSync(file) && statSync(file).isFile();
    if (versioned && !found) throw new HttpError(404, 'Not found'); // a missing script is missing, never the page
    const target = found ? file : indexHtml;
    const st = statSync(target);
    // Z4: the app's page goes out with its scripts and stylesheets pointed at /v/<id>/ (the id is part
    // of its ETag). offline.html and the small pages keep plain addresses (web/sw.js stores by those).
    const asPage = target === indexHtml ? (raw: Buffer): Buffer => Buffer.from(versionPage(raw.toString('utf8'), buildId, (entry) => staticModules(webRoot, entry, buildId, ['identity.js']))) : undefined;
    // The page and plain addresses are checked on every load; unchanged files cost a 304.
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}${asPage ? `-${buildId}` : ''}"`;
    // X2 (src/static-compress.ts): text files go out compressed, each compressed once per version.
    const enc = compressible(target, st.size) && !req.headers.range ? pickEncoding(req.headers['accept-encoding']) : undefined;
    const sentTag = encodedEtag(etag, enc);
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.writeHead(304, { etag: sentTag, 'cache-control': keep, vary: 'accept-encoding', ...SECURITY_HEADERS });
      return void res.end();
    }
    const head = {
      'content-type': MIME[extname(target)] ?? 'application/octet-stream',
      'cache-control': keep,
      etag: sentTag,
      vary: 'accept-encoding',
      ...SECURITY_HEADERS,
    };
    if (enc) {
      let body: Buffer | undefined;
      try {
        body = compressedFile(target, etag, enc, asPage);
      } catch {
        body = undefined; // unreadable just now: fall through to the plain stream, which reports it
      }
      if (body) {
        res.writeHead(200, { ...head, 'content-encoding': enc, 'content-length': body.length });
        return void res.end(req.method === 'HEAD' ? undefined : body);
      }
    }
    res.writeHead(200, { ...head, etag });
    if (req.method === 'HEAD') return void res.end();
    if (asPage) return void res.end(asPage(readFileSync(target)));
    createReadStream(target).pipe(res);
  }

  /**
   * Runs a turn. The turn keeps going if the browser disconnects (reload, closed tab); only the
   * Stop endpoint cancels it. Progress is visible through `activity` on the conversation.
   */
  /**
   * Runs one turn with activity tracking (busy state, activity bar, approvals, Stop). Used by the
   * web stream and by the chat bridges (Telegram, Discord) via app.runTracked.
   */
  // Off the record (Phase 14): conversations kept only in this process's memory. Nothing is
  // written to disk (so nothing reaches backups); no memory notes, no mood changes, no tools (they
  // could leave files), no photos. Closing it, or a server restart, makes it gone for good.
  // The safety layer (disclosure, crisis help, the minor block) works exactly as usual.
  class OffRecordStore extends Store {
    // How long she's known the owner still comes from the real history.
    override firstOwnerMessageAt() {
      return app.store.firstOwnerMessageAt();
    }
  }
  const offStore = new OffRecordStore(':memory:', app.now);
  const noTools = new ToolRegistry([]);
  // Demo: every visitor's conversations share this store, so what she reads through her context
  // ("lately in your other conversations") must never list them: another visitor's chat would
  // reach her chat or call. The demo's own routes use offStore directly and filter by visitor.
  const ctxStore: OffRecordStore = opts.demo
    ? new Proxy(offStore, {
        get: (t, k) => {
          if (k === 'listConversations') return () => [];
          const v = Reflect.get(t, k, t) as unknown;
          return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(t) : v;
        },
      })
    : offStore;
  // Phase 78: off the record means no run snapshots either (`runs` unset: nothing is recorded).
  const offOverrides: Partial<AppContext> = { offRecord: true, runs: undefined, store: ctxStore, memory: undefined, inner: undefined, tools: noTools, uploads: undefined, moments: undefined, momentsWorker: undefined, together: app.together ? new TogetherStore(offStore.db, app.now) : undefined };
  const offApp = new Proxy(app, { get: (t, k: string) => (k in offOverrides ? offOverrides[k as keyof AppContext] : t[k as keyof AppContext]) }) as AppContext;
  // Phase 116 (BR2 B5): the one queue. Its turns never meet the 409 (the server's busy test is
  // shared), and web items without a runner of their own run in the background (the open page
  // follows them through its watch path). Off-the-record chats keep theirs in memory, unpublished.
  const offPending = new PendingInputs(offStore.db, app.now);
  offOverrides.pending = offPending;
  // T101 (C5): never-stored chats live in the same in-memory store but run in a context built from
  // an allowlist (src/never-stored.ts): nothing that writes is there. Temporary tables stay in memory too.
  offStore.db.exec('PRAGMA temp_store = MEMORY');
  const neverIds = new NeverStoredChats();
  const neverApp = neverStoredContext(app, { store: ctxStore, tools: noTools, runs: undefined, pending: offPending, ...(offOverrides.together ? { together: offOverrides.together } : {}) });
  /** The context a conversation lives in (off-the-record ones are only in memory). */
  const ctxOf = (id: string): AppContext => (offStore.getConversation(id) ? (neverIds.has(id) ? neverApp : offApp) : app);
  for (const [cx, p] of [[app, pendingFor(app)], [offApp, offPending]] as const) {
    p.externalBusy = (id) => active.has(id) && (ctxOf(id) === app) === (cx === app);
    if (cx === app) p.publish ??= (ev) => app.events?.publish(ev);
    // Phase 118 (PERSIST §4.9): an owner message between a goal's rounds runs as the next round.
    p.defaultRunner = (convId) => (item) => (cx === app ? app.goals?.adopt(convId, item) : undefined)?.() ?? runBackground(convId, item.content, { ...(item.meta.images?.length ? { images: item.meta.images } : {}), ...(Array.isArray(item.meta.docs) && item.meta.docs.length ? { docs: item.meta.docs as never } : {}), pendingId: item.id });
  }
  const pendOf = (id: string) => (ctxOf(id) === app ? pendingFor(app) : offPending);

  async function runTracked(conversationId: string, content: string, onEvent: (ev: ChatEvent) => void, opts: TurnOptions = {}): Promise<void> {
    if (active.has(conversationId)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
    const controller = new AbortController();
    const turn: ActiveTurn = { controller, startedAt: app.now().toISOString(), status: 'thinking', detail: '', approvals: new Map() };
    active.set(conversationId, turn);
    let lastText = '';
    let failed = false;
    const cx = ctxOf(conversationId);
    // Other devices showing this conversation follow along (never for off-the-record ones).
    const shared = cx === app;
    // T101 (C5): a never-stored chat leaves no trace outside its own memory (no notifications, no health line).
    const quiet = neverIds.has(conversationId);
    if (shared) app.events?.publish({ type: 'turn', conversationId, state: 'started' });
    const partner = Boolean(cx.store.getConversation(conversationId)?.partner);
    const started = Date.now();
    let firstToken = 0;
    // EC3: the turn's metrics and trace (never its text); `outcome` stays 'error' if the turn throws.
    const watch = telemetry.turn(cx, conversationId);
    let outcome: 'ok' | 'error' | 'stopped' = 'error';
    try {
      for await (const ev of watch.wrap(runTurn(cx, conversationId, content, controller.signal, opts))) {
        watch.event(ev);
        trackActivity(turn, ev);
        onEvent(ev);
        // Phase 30: how long until her reply starts (health history).
        if (ev.type === 'token' && !firstToken) firstToken = Date.now() - started;
        if (ev.type === 'token') lastText += ev.text;
        if (ev.type === 'tool_call' || ev.type === 'tool_result') lastText = '';
        if (ev.type === 'error') failed = true;
        // She needs the owner's OK: a notification (shown only when the app isn't in front).
        // N5b: plain cards get Approve/Decline on the notification; computer use and choice cards stay in the app.
        if (ev.type === 'approval' && !partner && !quiet) void app.push?.notifyOwner(trOwner('Sara needs your OK', app.settings.get(), undefined, identityOf(app.persona)), ev.summary, conversationId, `ok-${ev.id}`, phoneMayApprove(ev) ? { kind: 'approval', id: ev.approvalId, conv: conversationId, companion: app.companionId ?? 'main', acts: ['approve', 'decline'] } : undefined).catch(() => {});
      }
      // A long job finished while the owner may be away.
      const secs = (app.now().getTime() - Date.parse(turn.startedAt)) / 1000;
      // T101: an off-the-record reply's words never go into a notification (the phone keeps those); a never-stored chat sends none.
      if (!partner && !quiet && !failed && !controller.signal.aborted && secs >= 60 && !opts.persist) void app.push?.notifyOwner(trOwner('Sara finished', app.settings.get(), undefined, identityOf(app.persona)), (shared && lastText.trim()) || trOwner('Done.', app.settings.get()), conversationId, `done-${conversationId}`).catch(() => {});
      if (!quiet) app.healthHistory?.turn(firstToken || null, failed);
      outcome = failed ? 'error' : controller.signal.aborted ? 'stopped' : 'ok';
    } finally {
      watch.end(controller.signal.aborted && !failed ? 'stopped' : outcome);
      active.delete(conversationId);
      // Phase 116: the next queued message (or a note she got after her last step) runs now.
      try {
        pendOf(conversationId).drain(conversationId);
      } catch (err) {
        console.warn(`pending: ${(err as Error).message}`);
      }
      // Phase 109 (CH3): the title check runs after the turn (never for off-the-record chats).
      if (shared && !opts.replay) void app.titles?.afterTurn(conversationId);
      // Phase 49: her testing browser closes with the turn.
      void app.browsers?.close(conversationId).catch(() => {});
      if (shared) app.events?.publish({ type: 'turn', conversationId, state: 'ended' });
    }
  }
  app.runTracked = runTracked;
  // Phase 99: a card's Stop ends the turn working it (the same as Stop in the chat).
  app.stopTurn = (conversationId) => {
    const t = active.get(conversationId);
    if (!t) return false;
    t.controller.abort(new Error('stopped'));
    return true;
  };
  // Planned shutdown (restart, update): stop running turns so they save what they have.
  app.stopAllTurns = async () => {
    app.goals?.abortChecks();
    for (const t of active.values()) t.controller.abort(new Error('restart'));
    for (let i = 0; i < 40 && active.size; i++) await new Promise((r) => setTimeout(r, 50));
  };

  // Phase 57: a change another app asked for (an MCP write tool) that needs the owner's OK: an
  // approval card in that app's conversation, like her own actions. It runs only after Allow, and
  // what happened is posted there (and fed to her as an app note).
  const externalTurns = new Map<string, number>();
  // C3: `onDone` hears how it ended (MCP Apps hand the result back to the app that asked).
  function requestApproval(conversationId: string, name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>, onDone?: (r: { ok: boolean; status: string; text: string }) => void): void {
    let turn = active.get(conversationId);
    if (turn && !externalTurns.has(conversationId)) throw new Error(me('Sara is busy in that conversation: try again when she has answered.'));
    if (!turn) {
      turn = { controller: new AbortController(), startedAt: app.now().toISOString(), status: 'waiting', detail: summary, approvals: new Map() };
      active.set(conversationId, turn);
      externalTurns.set(conversationId, 0);
      app.events?.publish({ type: 'turn', conversationId, state: 'started' });
    }
    if (turn.approvals.size >= 10) throw new Error('Ten changes are already waiting for the owner there.');
    const t = turn;
    const { id, decision } = app.approvals.request(conversationId, t.controller.signal);
    const callId = `app-${id}`;
    t.approvals.set(callId, { type: 'approval', approvalId: id, id: callId, name, summary, args });
    todayNeeds();
    t.status = 'waiting';
    t.detail = summary;
    externalTurns.set(conversationId, (externalTurns.get(conversationId) ?? 0) + 1);
    void app.push?.notifyOwner(trOwner('Sara needs your OK', app.settings.get(), undefined, identityOf(app.persona)), summary, conversationId, `ok-${id}`, phoneMayApprove({ name }) ? { kind: 'approval', id, conv: conversationId, companion: app.companionId ?? 'main', acts: ['approve', 'decline'] } : undefined).catch(() => {});
    void decision
      .then(async (ok) => {
        let text: string;
        let status = ok ? 'ok' : 'stopped';
        try {
          text = ok ? await run() : `Declined: ${summary}`;
        } catch (err) {
          text = `Couldn't do it (${summary}): ${(err as Error).message}`;
          status = 'error';
        }
        const msg = app.store.addMessage(conversationId, 'notice', `job:${text}`, { status });
        app.events?.publish({ type: 'message', conversationId, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: { status } }, reason: 'job' });
        onDone?.({ ok: status === 'ok', status, text });
      })
      .finally(() => {
        t.approvals.delete(callId);
        todayNeeds();
        const n = (externalTurns.get(conversationId) ?? 1) - 1;
        if (n > 0) return void externalTurns.set(conversationId, n);
        externalTurns.delete(conversationId);
        if (active.get(conversationId) === t) active.delete(conversationId);
        app.events?.publish({ type: 'turn', conversationId, state: 'ended' });
      });
  }
  // Phase 57: other apps (OpenAI-compatible /v1, MCP /mcp): per-key limits.
  const appLimiter = new KeyLimiter(60);
  // Feature 4: outbox keys being sent right now.
  const outboxKeys = new InFlightKeys();

  /** Runs a turn with nobody streaming it; her reply is published as a message (→ notifications). */
  async function runBackground(conversationId: string, content: string, opts: TurnOptions = {}): Promise<void> {
    const cx = ctxOf(conversationId);
    let replyId = 0;
    try {
      await runTracked(conversationId, content, (ev) => {
        if (ev.type === 'done') replyId = ev.messageId;
      }, opts);
    } catch (err) {
      console.warn(`background reply: ${(err as Error).message}`);
      return;
    }
    const msg = replyId ? cx.store.messages(conversationId).find((m) => m.id === replyId) : undefined;
    if (!msg || msg.role !== 'assistant' || !msg.content.trim() || cx !== app) return;
    // Marked so the Android app's regular check shows it too.
    app.store.updateMessageMeta(msg.id, { background: true });
    app.events?.publish({ type: 'message', conversationId, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: { ...(msg.meta ?? {}), background: true } }, reason: 'reply' });
  }

  async function streamChat(req: IncomingMessage, res: ServerResponse, conversationId: string, content: string, opts: TurnOptions = {}, tap?: (ev: ChatEvent) => void): Promise<void> {
    if (active.has(conversationId)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
      ...SECURITY_HEADERS,
    });
    const write = (chunk: string) => {
      if (!res.destroyed && !res.writableEnded) res.write(chunk);
    };
    // Heartbeat keeps proxies from timing out during long tool runs.
    const heartbeat = setInterval(() => write(': ping\n\n'), 15_000);
    try {
      await runTracked(conversationId, content, (ev) => {
        tap?.(ev);
        write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      }, opts);
    } catch (err) {
      // T189: a turn that threw after the stream started (a full disk while saving her words) ends with
      // an error the app shows, not a stream that just stops. The turn already logged it (noteTurnError).
      if (!isDiskFull(err)) console.error(err);
      const ev: ChatEvent = { type: 'error', message: failureText(err), ...(isDiskFull(err) ? { errorClass: 'DiskFull' } : {}) };
      tap?.(ev);
      write(`event: error\ndata: ${JSON.stringify(ev)}\n\n`);
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  }

  // ---------- Phase 66: group chats (see src/group.ts, docs/GROUP_CHATS.md) ----------
  const rooms = () => groupRooms(app.rootDir ?? app.dataDir);
  const companionApp = (id: string): AppContext | undefined => opts.companions?.get(id)?.app ?? (id === (app.companionId ?? 'main') ? app : undefined);
  /** A room as the apps see it: members with their name and colour (a removed companion is marked gone). */
  const roomView = (room: GroupRoom) => ({
    id: room.id,
    title: room.title,
    turnStyle: room.turnStyle,
    banter: room.banter,
    private: room.private,
    createdAt: room.createdAt,
    members: room.members.map((id, i) => {
      const a = companionApp(id);
      return { id, name: a?.persona.name ?? '?', color: i, ...(a ? {} : { gone: true }) };
    }),
    // C24: the Telegram groups and Discord channels linked to it (T78: with plain notes for the room settings).
    links: (room.links ?? []).map((l) => ({ bridge: l.bridge, key: l.key, title: l.title, notes: linkNotes(opts.companions?.main.app ?? app, l), via: { id: l.via ?? 'main', name: linkApp(opts.companions?.main.app ?? app, l)?.persona.name ?? null } })),
  });
  /** The room a group conversation belongs to, with each member's own copy of it. */
  function roomOf(conv: Conversation): { room: GroupRoom; members: RoundMember[] } | undefined {
    if (!isGroupChannel(conv.channel)) return undefined;
    const room = rooms().get(conv.channelKey);
    if (!room) return undefined;
    const members = room.members.flatMap((id, i): RoundMember[] => {
      const a = companionApp(id);
      const copy = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
      return a && copy ? [{ id, app: a, convId: copy.id, speaker: { id, name: a.persona.name, color: i } }] : [];
    });
    return { room, members };
  }
  /** R1B3: the "In scene" chip, for the owner's own companion only (never members, demo or off-record). */
  const sceneInfo = (cx: AppContext, conv: Conversation) => {
    if (cx !== app || opts.member || opts.demo || app.member || app.demo || app.offRecord || spaceId !== 'owner') return {};
    const chip = sceneChipFor(app, conv.id);
    return chip ? { scene: chip } : {};
  };
  const groupInfo = (conv: Conversation) => {
    const room = isGroupChannel(conv.channel) ? rooms().get(conv.channelKey) : undefined;
    if (room) return { group: roomView(room) };
    // C25 (T191): a household group chat (people of this server together).
    const hr = householdRoomOf(conv, spaceId);
    return hr ? { group: hr.view } : {};
  };
  /** One round in a group chat, streamed like a turn (each reply starts with a `speaker` event). */
  async function streamGroup(res: ServerResponse, conv: Conversation, content: string, photos: string[] = [], onCall = false): Promise<void> {
    // C25 (T191): a household group chat streams through its own round (people of this server together).
    if (isGroupChannel(conv.channel) && !rooms().get(conv.channelKey) && householdRoomOf(conv, spaceId)) {
      if (active.has(conv.id)) throw new HttpError(409, 'The group is still answering. Wait for them or press Stop.');
      const controller = new AbortController();
      active.set(conv.id, { controller, startedAt: app.now().toISOString(), status: 'thinking', detail: '', approvals: new Map() });
      try {
        return await streamHouseholdRound({ res, conv, app, spaceId, content, photos, controller, copyPhotos: groupPhotos });
      } finally {
        active.delete(conv.id);
      }
    }
    const r = roomOf(conv);
    if (!r) throw new HttpError(404, 'This group chat is gone.');
    // C24: a companion who left the room keeps her copy to read, but nobody answers there.
    if (!r.room.members.includes(app.companionId ?? 'main')) throw new HttpError(409, 'She left this group chat. Open it from one of its members to write there.');
    if (r.members.length < MIN_MEMBERS) throw new HttpError(400, 'This group chat needs at least two of its companions.');
    const rs = rooms();
    if (rs.isBusy(r.room.id) || active.has(conv.id)) throw new HttpError(409, 'The group is still answering. Wait for them or press Stop.');
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive', ...SECURITY_HEADERS });
    const write = (chunk: string) => {
      if (!res.destroyed && !res.writableEnded) res.write(chunk);
    };
    const heartbeat = setInterval(() => write(': ping\n\n'), 15_000);
    const controller = new AbortController();
    const turn: ActiveTurn = { controller, startedAt: app.now().toISOString(), status: 'thinking', detail: '', approvals: new Map() };
    rs.setBusy(r.room.id, controller);
    active.set(conv.id, turn);
    app.events?.publish({ type: 'turn', conversationId: conv.id, state: 'started' });
    try {
      // C24: photos: the viewer's copy has them already; every other member keeps a copy of her own.
      const images = photos.length ? groupPhotos(r.members, photos) : undefined;
      for await (const ev of runGroupRound({ room: r.room, rooms: rs, members: r.members, viewerId: app.companionId ?? 'main', text: content, signal: controller.signal, ...(images ? { images } : {}), ...(onCall ? { voice: voiceRooms.call(r.room.id, app.settings.get().ownerName?.trim() || 'the owner') } : {}) })) {
        if (ev.type === 'speaker') {
          turn.status = 'thinking';
          turn.detail = ev.speaker?.name ?? '';
        } else if (ev.type !== 'retract' && ev.type !== 'group_done' && ev.type !== 'voice_ahead') trackActivity(turn, ev);
        write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      }
    } finally {
      clearInterval(heartbeat);
      rs.setBusy(r.room.id, null);
      active.delete(conv.id);
      app.events?.publish({ type: 'turn', conversationId: conv.id, state: 'ended' });
      if (!res.writableEnded) res.end();
    }
  }

  /** C24: the viewer's saved photos, copied into each other member's own uploads (upload ids per member). */
  function groupPhotos(members: RoundMember[], photos: string[]): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const m of members) {
      if (m.app === app) {
        out[m.id] = photos;
        continue;
      }
      out[m.id] = photos.flatMap((id) => {
        const f = app.uploads?.get(id);
        if (!f || !m.app.uploads) return [];
        try {
          return [m.app.uploads.saveBytes(readFileSync(f.path)).id];
        } catch {
          return [];
        }
      });
    }
    return out;
  }

  function trackActivity(turn: ActiveTurn, ev: ChatEvent): void {
    switch (ev.type) {
      case 'token':
        turn.status = 'writing';
        turn.detail = '';
        break;
      case 'tool_call':
        turn.status = 'running';
        turn.detail = ev.summary;
        break;
      case 'tool_progress':
        turn.status = 'writing';
        turn.detail = ev.path ? `writing ${ev.path} (${Math.round(ev.chars / 1024)} KB so far)` : `preparing ${ev.name} (${Math.round(ev.chars / 1024)} KB so far)`;
        break;
      case 'tool_building':
        // Phase 63: a call still being written (another device watching sees what).
        turn.status = 'writing';
        turn.detail = ev.path ? `writing ${ev.path}${ev.lines ? ` (${ev.lines} lines so far)` : ''}` : `preparing ${ev.name}`;
        break;
      case 'approval':
        turn.status = 'waiting';
        turn.detail = ev.summary;
        turn.approvals.set(ev.id, ev);
        todayNeeds();
        break;
      case 'tool_running':
        turn.approvals.delete(ev.id);
        todayNeeds();
        turn.status = 'running';
        turn.detail = ev.summary;
        turn.step = ev.summary;
        break;
      case 'step_progress':
        // T180: another device watching sees how far the step is ("SSH: copy … · 45 MB of 120 MB (37%)").
        turn.detail = `${turn.step ?? ev.name} · ${progressText(ev, 'en')}`;
        break;
      case 'sandbox_running':
        // Phase 80: the command is being tried in a throwaway copy first.
        turn.approvals.delete(ev.id);
        todayNeeds();
        turn.status = 'running';
        turn.detail = 'trying it in a sandbox copy';
        break;
      case 'tool_result':
        turn.approvals.delete(ev.id);
        todayNeeds();
        turn.status = 'thinking';
        turn.detail = '';
        break;
    }
  }

  /** Phase 111 (TD1): an approval arrived or was answered: Today's Needs you reloads (at most every 1.5 s on the page). */
  function todayNeeds(): void {
    app.events?.publish({ type: 'today', part: 'needs' });
  }

  function activityView(conversationId: string) {
    const t = active.get(conversationId);
    return t ? { status: t.status, detail: t.detail, startedAt: t.startedAt, approvals: [...t.approvals.values()] } : null;
  }

  let pairing: { hash: Buffer; expires: number } | undefined;
  /**
   * Uses a sign-in code (one use, a few minutes). Phase 71: with the shared registry a code only works in
   * the space it was made in. Y1: one place for /api/pair/redeem and a code typed on the sign-in page.
   */
  const takePairCode = (typed: string): boolean => {
    const given = normalizePairCode(typed);
    if (given.length !== PAIR_LEN) return false;
    const ok = opts.pairs ? opts.pairs.take(spaceId, given) : Boolean(pairing && pairing.expires > Date.now() && timingSafeEqual(createHash('sha256').update(given).digest(), pairing.hash));
    if (ok) pairing = undefined;
    return ok;
  };
  /** Phase 71: whose space this server is ('owner' or a member id), for the shared sign-in registries. */
  const spaceId = opts.spaceId ?? 'owner';
  // Phase 52: device-code sign-in requests (in memory, 10 minutes).
  const deviceFlow = opts.deviceFlow ?? new DeviceFlow();
  /** The device id when the request came with a device token (apps can't approve other apps). */
  const deviceTokenOf = (req: IncomingMessage) => {
    const h = req.headers.authorization;
    return h?.startsWith(`Bearer ${DEVICE_TOKEN_PREFIX}`) ? auth.deviceTokenId(h.slice(7)) : undefined;
  };
  // Phase 24: passkey challenges (one use, 5 minutes).
  const challenges = opts.challenges ?? new Map<string, { purpose: 'signin' | 'register' | 'confirm'; expires: number }>();
  const issueChallenge = (purpose: 'signin' | 'register' | 'confirm') => {
    const now = Date.now();
    for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
    // Separate room for sign-in and for adding passkeys, so a flood of one can't block the other.
    if ([...challenges.values()].filter((v) => v.purpose === purpose).length >= 200) throw new HttpError(429, 'Too many passkey requests. Try again in a few minutes.');
    const c = newChallenge();
    challenges.set(c, { purpose, expires: now + 5 * 60_000 });
    return c;
  };
  const takeChallenge = (c: string, purpose: 'signin' | 'register' | 'confirm'): string => {
    const v = challenges.get(c);
    challenges.delete(c);
    if (!v || v.purpose !== purpose || v.expires < Date.now()) throw new Error('This passkey request has expired. Try again.');
    return c;
  };
  const clientChallenge = (clientDataJSON: unknown): string => {
    try {
      return String((JSON.parse(Buffer.from(String(clientDataJSON ?? ''), 'base64url').toString('utf8')) as { challenge?: string }).challenge ?? '');
    } catch {
      return '';
    }
  };
  /** The site a passkey belongs to: the page's own origin (which must be this server). */
  const passkeySite = (req: IncomingMessage): { origin: string; rpId: string } => {
    const origin = String(req.headers.origin ?? '');
    let u: URL;
    try {
      u = new URL(origin);
    } catch {
      throw new HttpError(400, 'Passkeys work from the web page only.');
    }
    if (u.host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused.');
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') throw new HttpError(400, 'Passkeys need a secure (https) address.');
    return { origin: u.origin, rpId: u.hostname };
  };
  /**
   * Security review: proof it's really the owner (the token, the current two-step code, or a passkey
   * assertion where allowed), not only a session cookie. U5.30: route files get it through the ctx.
   */
  const confirmIdentityFor = (req: IncomingMessage, body: Record<string, unknown>, opt: { passkey?: boolean } = {}) => {
    const ip = clientIp(req, opts.trustProxy);
    if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
    let ok = false;
    // A passkey assertion made just now for this purpose (where the route allows one).
    const pk = body.passkey as Record<string, unknown> | undefined;
    if (opt.passkey && pk && typeof pk === 'object') {
      const id = String(pk.id ?? '');
      const key = auth.passkey(id);
      try {
        if (!key) throw new Error('unknown passkey');
        const count = verifyAssertion(
          { id, clientDataJSON: String(pk.clientDataJSON ?? ''), authenticatorData: String(pk.authenticatorData ?? ''), signature: String(pk.signature ?? '') },
          key,
          { challenge: takeChallenge(clientChallenge(pk.clientDataJSON), 'confirm'), ...passkeySite(req) },
        );
        auth.usedPasskey(id, count);
        ok = true;
      } catch {
        ok = false;
      }
    } else ok = auth.twoStepOn ? auth.checkTwoStep(String(body.code ?? '')) : auth.verifyToken(String(body.token ?? ''));
    if (!ok) {
      limiter.fail(ip);
      throw new HttpError(403, auth.twoStepOn ? 'Enter the current code from your authenticator app to confirm.' : opts.member ? en('Enter your member token to confirm.') : 'Enter your owner token to confirm.', { confirm: auth.twoStepOn ? 'code' : 'token' });
    }
  };
  // Phase 23: updates from Settings.
  // Phase 31: the server's own folder (each companion's app.dataDir is her own folder).
  const rootDir = app.rootDir ?? app.dataDir;
  // Phase 72: her Alexa skill. main.ts hands every space one shared service (links name a person and
  // a companion); a server built alone (tests) answers for its own companions.
  const alexa =
    opts.alexa ??
    new AlexaService({
      dir: rootDir,
      skillId: () => app.settings.get().alexa?.skillId,
      quick: () => app.settings.get().alexa?.quick === true,
      resolve: (l) => (l.space !== spaceId ? undefined : (opts.companions?.get(l.companion)?.app ?? (l.companion === (app.companionId ?? 'main') ? app : undefined))),
    });
  const updater = new Updater({ dataDir: rootDir, version: opts.info?.version ?? 'dev', platform: opts.updaterPlatform ?? (opts.updaterUnitDir ? 'linux' : process.platform), ...(opts.updaterFetch ? { fetch: opts.updaterFetch } : {}), ...(opts.updaterUnitDir ? { unitDir: opts.updaterUnitDir, statusDir: rootDir } : {}) });
  const info = opts.info ?? { version: 'dev', revision: null, startedAt: new Date().toISOString() };
  /** After sign-outs: notifications stop for devices that are no longer signed in. */
  const prunePush = () => app.push?.prune(new Set(auth.devices().map((d) => d.id)));

  // ---------- Wave 3: route modules (src/routes/*.ts), built once from this closure ----------
  const ctx: RouteCtx = {
    active,
    app,
    me,
    offStore,
    opts,
    projectOrThrow,
    rootDir,
    alexa,
    auth,
    ctxOf,
    neverStored: (id) => neverIds.has(id),
    demoOwner,
    spaceId,
    visitorKey,
    webRoot,
    prunePush,
    requireDisclosure,
    runBackground,
    streamChat,
    info,
    updater,
    demoCalls,
    grokSignedIn,
    speech,
    videos,
    xaiKey,
    xaiKeySync,
    get liveCall() {
      return liveCall;
    },
    set liveCall(v) {
      liveCall = v;
    },
    demoAccepted,
    isAuthed,
    askFirst: (req, action) => gate.askFirst(req, action),
    confirmIdentity: confirmIdentityFor,
    offApp,
    requestApproval,
  };
  const libraryRoutes = createLibraryRoutes(ctx);
  const codingRoutes = createCodingRoutes(ctx);
  const evalRoutes = createEvalRoutes(ctx);
  const skillRoutes = createSkillRoutes(ctx);
  const pluginRoutes = createPluginRoutes(ctx);
  const agentRoutes = createAgentRoutes(ctx);
  const hookRoutes = createHookRoutes(ctx);
  // Phase 103 (ST8): her own agenda (src/routes/agenda.ts).
  const agendaRoutes = createAgendaRoutes(ctx);
  // Phase 118: keep going until it's done, and repeats (src/routes/persist.ts).
  const persistRoutes = createPersistRoutes(ctx);
  // Phase 120: checks after her edits and @-references (src/routes/precise.ts).
  const preciseRoutes = createPreciseRoutes(ctx);
  // D8: a second opinion on one of her replies (src/routes/second-opinion.ts).
  const secondOpinionRoutes = createSecondOpinionRoutes(ctx);
  // Phase 123: the lean tool list and /compact (src/routes/lean.ts).
  const leanRoutes = createLeanRoutes(ctx);
  // R2: the guided setup, the sample space and the starter packs (src/routes/get-started.ts).
  const getStartedRoutes = createGetStartedRoutes(ctx);
  // F5: Easy start, Ollama and the right models for this computer from the first-run guide (src/routes/easy-start.ts).
  const easyStartRoutes = createEasyStartRoutes(ctx);
  // D3: the routes of the features in src/features/ (T89 Tailscale, T95 Calendar, F7 Read together…):
  // each answers only its own /api/<family>, so one place in the chain serves them all.
  const featureRouteHandler = featureRoutes(ctx);
  const workProfileRoutes = createWorkProfileRoutes(ctx);
  // Phase 121: the safety check-up and the routines gallery (src/routes/safety-check.ts, src/routes/routines.ts).
  const safetyCheckRoutes = createSafetyCheckRoutes(ctx);
  const routineRoutes = createRoutineRoutes(ctx);
  // V5.1: the action timeline with Revert (src/routes/timeline.ts).
  const timelineRoutes = createTimelineRoutes(ctx);
  // W1.3: continue on another device (src/routes/continue-here.ts).
  const continueHereRoutes = createContinueHereRoutes(ctx);
  // N2: automations, one place, each person's own (src/routes/automations.ts).
  const automationRoutes = createAutomationRoutes(ctx);
  const errandRoutes = createErrandRoutes(ctx);
  const longGoalRoutes = createLongGoalRoutes(ctx);
  const studyRoutes = createStudyRoutes(ctx);
  const mediaRoutes = createMediaRoutes(ctx);
  const travelRoutes = createTravelRoutes(ctx);
  const moneyRoutes = createMoneyRoutes(ctx);
  const healthLogRoutes = createHealthLogRoutes(ctx);
  const docStudioRoutes = createDocStudioRoutes(ctx);
  const phoneCallRoutes = createPhoneCallRoutes(ctx);
  const familyRoutes = createFamilyRoutes(ctx);
  // N3: from your inbox, each person's own (src/routes/inbox.ts).
  const inboxRoutes = createInboxRoutes(ctx);
  const waitingRoutes = createWaitingRoutes(ctx);
  // E4: file/log watches, the owner's only (src/routes/watches.ts).
  const watchRoutes = createWatchRoutes(ctx);
  // S9a: private messages between linked servers' owners (src/routes/messages.ts; docs/MESSAGES.md).
  const messagesRoutes = createMessagesRoutes(ctx);
  // S9b: the support link on top of a messages link (src/routes/support.ts; docs/SUPPORT_LINK.md).
  const supportRoutes = createSupportRoutes(ctx);
  const remoteRepairRoutes = createRemoteRepairRoutes(ctx); // T5: fix passes (docs/REMOTE_REPAIR.md)
  const sharedProjectRoutes = createSharedProjectRoutes(ctx); // U4.26 (docs/SHARED_PROJECTS.md)
  const friendTimeRoutes = createFriendTimeRoutes(ctx); // V2.10 (docs/design/V2SCHEDULE.md)
  const carryRoutes = createCarryRoutes(ctx); // W5.3 (docs/design/W5BACKUP.md), before admin's /api/backups
  const marketRoutes = createMarketRoutes(ctx); // U4.27: the community marketplace (docs/MARKETPLACE.md)
  // ROADMAP_T: self-repair (src/routes/repair.ts; docs/SELF_REPAIR.md), owner only.
  const repairRoutes = createRepairRoutes(ctx);
  // T3: her own code changes, the owner's only (src/routes/self-code.ts; docs/SELF_CODE.md).
  const selfCodeRoutes = createSelfCodeRoutes(ctx);
  const dashboardRoutes = createDashboardRoutes(ctx);
  // E1: Settings → Data sources and the live-data watches, each person's own (src/routes/data-sources.ts).
  const dataSourceRoutes = createDataSourceRoutes(ctx);
  // EC6: research runs with a report, the owner's only (src/routes/research.ts).
  const researchRoutes = createResearchRoutes(ctx);
  // W4.6: public-records reports, the owner's only (src/routes/records.ts).
  const recordsRoutes = createRecordsRoutes(ctx);
  // C6: learn a topic, the owner's only (src/routes/learn.ts).
  const learnRoutes = createLearnRoutes(ctx);
  // EC19: meeting rooms and meeting notes, the owner's only (src/routes/meetings.ts).
  const meetingRoutes = createMeetingRoutes(ctx);
  // E6: Settings → Business details, each person's own (src/routes/biz.ts).
  const bizRoutes = createBizRoutes(ctx);
  // U4.29: the Business place, each person's own (src/routes/bizpack.ts).
  const bizPackRoutes = createBizPackRoutes(ctx);
  // N4: Settings → You → My details, each person's own (src/routes/my-details.ts).
  const myDetailsRoutes = createMyDetailsRoutes(ctx);
  // T76: the person's own day (src/routes/my-day.ts).
  const myDayRoutes = createMyDayRoutes(ctx);
  // S11: Write like a person, each person's own (src/routes/writing.ts).
  const writingRoutes = createWritingRoutes(ctx);
  // N6: Settings → You → What Sara knows, each person's own (src/routes/facts.ts).
  const factsRoutes = createFactsRoutes(ctx);
  // N7: Today's timer Stop and the work tiles' data, each person's own (src/routes/work.ts).
  const workRoutes = createWorkRoutes(ctx);
  // EC12: crews, the owner's only (src/routes/crews.ts).
  const crewRoutes = createCrewRoutes(ctx);
  const teamRunRoutes = createTeamRunRoutes(ctx);
  // C10: workers that stay, the owner's only (src/routes/workers.ts).
  const workerRoutes = createWorkerRoutes(ctx);
  // C4: "When this happens" event triggers, the owner's only (src/routes/triggers.ts).
  const triggerRoutes = createTriggerRoutes(ctx);
  // EC13: the overnight memory tidy of this space (src/routes/memory-tidy.ts).
  const tidyRoutes = createMemoryTidyRoutes(ctx);
  // C12: how she works with you, this space's own (src/routes/working-style.ts).
  const workingStyleRoutes = createWorkingStyleRoutes(ctx);
  // E5: saved decisions, this space's own (src/routes/decisions.ts).
  const decisionRoutes = createDecisionRoutes(ctx);
  // Phase 119: when it comes up, and picking a chat up in another app (src/routes/recall.ts).
  const recallRoutes = createRecallRoutes(ctx);
  const sessionContinuityRoutes = createSessionContinuityRoutes(ctx);
  const sceneRoutes = createSceneRoutes(ctx);
  // Phase 100: her address on the Agent Card is the one the peer used (https behind a trusted proxy).
  if (app.a2a) app.a2a.baseOf = (req) => `${isHttps(req) ? 'https' : 'http'}://${String(req.headers.host ?? 'localhost')}`;
  const plannerRoutes = createPlannerRoutes(ctx);
  const boardRoutes = createBoardRoutes(ctx);
  const memoryRoutes = createMemoryRoutes(ctx);
  // Phase 101 (ST6): people cards (src/routes/people.ts).
  const peopleRoutes = createPeopleRoutes(ctx);
  // Phase 110 (CH4): keeping up with rooms (src/routes/rooms.ts).
  const roomRoutes = createRoomRoutes(ctx);
  const connectionsRoutes = createConnectionsRoutes(ctx);
  const adminRoutes = createAdminRoutes(ctx);
  // EC4/EC5: the audit trail and the policy profile (src/routes/governance.ts).
  const governanceRoutes = createGovernanceRoutes(ctx);
  // EC11: shared conversation links (src/routes/share.ts); the public page is /s/<token>.
  const shareRoutes = createShareRoutes(ctx);
  // T117 (G13): Export this chat as Markdown or JSON (src/routes/chat-export.ts).
  const chatExportRoutes = createChatExportRoutes(ctx);
  // C3: MCP Apps in the chat (src/routes/mcp-apps.ts).
  const mcpAppRoutes = createMcpAppRoutes(ctx);
  // EC14: editors (ACP): editor sessions and the editor's answers (src/routes/editor.ts).
  const editorRoutes = createEditorRoutes(ctx);
  // C13: task worktrees, the co-author setting and the Workspace view (src/routes/worktrees.ts).
  const worktreeRoutes = createWorktreeRoutes(ctx);
  // EC15: usage and cost reports and budgets (src/routes/usage-report.ts).
  const usageReportRoutes = createUsageReportRoutes(ctx);
  const companionAccessRoutes = createCompanionAccessRoutes(ctx);
  // 2026-11-28: her romantic and sexual exclusivity (src/routes/exclusivity.ts).
  const exclusivityRoutes = createExclusivityRoutes(ctx);
  // C8: spend limits and Token Saver, the owner's only (src/routes/spend.ts).
  const spendRoutes = createSpendRoutes(ctx);
  // EC25: the trust report (src/routes/trust-report.ts).
  const trustReportRoutes = createTrustReportRoutes(ctx);
  // R7: tool rules for household members (src/routes/member-tools.ts).
  const memberToolsRoutes = createMemberToolsRoutes(ctx);
  // EC24: phone as a helper device (src/routes/phone-helper.ts).
  const phoneHelperRoutes = createPhoneHelperRoutes(ctx);
  // N5b: notification quick actions and Share to Sara (src/routes/phone.ts).
  const phoneRoutes = createPhoneRoutes(ctx);
  // R4: Apple Shortcuts on an iPhone (Share to Sara, Ask Sara, the widget) with a per-device token.
  const shortcutRoutes = createShortcutRoutes({ ...ctx, ...(opts.shortcutAskBudgetMs ? { askBudgetMs: opts.shortcutAskBudgetMs } : {}), ...(opts.shortcutLinksDir ? { linksDir: opts.shortcutLinksDir } : {}) });
  // R4: the installed web app's badge (iPhone and Android): approvals and inbox cards waiting.
  if (app.push && !app.push.badge) app.push.badge = () => badgeCount(active, app);
  const sharePublic = createSharePublic({ opts, ownerLang: () => appLanguage(app.settings.get()) });
  // T208 F: a shared project page (/pp/), the public feedback form (/fb/) and the site preview (/sp/).
  const projectPublic = createProjectPublic({ opts, app, ownerLang: () => appLanguage(app.settings.get()) });
  // V5.3: the page a trusted person gets (src/routes/legacy.ts).
  const legacyPublic = createLegacyPublic({ opts, app, ownerLang: () => appLanguage(app.settings.get()) });
  // R6 (docs/WORK_APPS.md): booking pages and accounting exports (src/routes/booking.ts).
  const bookingPublic = createBookingPublic({ opts, ownerLang: () => appLanguage(app.settings.get()) });
  const bookingRoutes = createBookingRoutes(ctx);
  // V3.5 (docs/RECEPTION.md): the website receptionist's public chat (src/routes/reception.ts).
  const receptionPublic = createReceptionPublic({ opts, ownerLang: () => appLanguage(app.settings.get()), webDir: opts.webDir });
  const deliveryRoutes = createDeliveryRoutes(ctx);
  const operationsRoutes = createOperationsRoutes(ctx, operations);
  // EC28: the readiness and recovery center (src/routes/readiness.ts).
  const readinessRoutes = createReadinessRoutes(ctx, operations);
  const selfTestRoutes = createSelfTestRoutes(ctx);
  const telemetryRoutes = createTelemetryRoutes(ctx, telemetry);
  const modelsRoutes = createModelsRoutes(ctx);
  const modelTestsRoutes = createModelTestsRoutes(ctx);
  const herRoutes = createHerRoutes(ctx);
  const voiceRoutes = createVoiceRoutes(ctx);
  const homeAssistantApi = createHomeAssistantApi(ctx);
  // U4.25: the browser extension (src/routes/extension.ts; docs/EXTENSION.md).
  const extensionRoutes = createExtensionRoutes(ctx);
  // Phase 87: computer use (src/routes/hands.ts); a Stop pressed on the computer stops the turn here.
  const handsRoutes = createHandsRoutes(ctx);
  // Phase 104: move in from another agent (src/routes/movein.ts); the collector's `send` uses a move-in code.
  const moveInRoutes = createMoveInRoutes(ctx);
  const moveInPublic = createMoveInPublic(ctx);
  // Phase 113: the daily check-in's settings, Report a problem and My reports (src/routes/hub.ts).
  const hubRoutes = createHubRoutes(ctx);
  // U1.5: Help → Try these, the owner's checklist (src/routes/owner-checks.ts).
  const ownerCheckRoutes = createOwnerCheckRoutes(ctx);
  // U5.32: What's new after an update (src/routes/whats-new.ts).
  const whatsNewRoutes = createWhatsNewRoutes(ctx);
  // Phase 124: the Sara Store's reader (src/routes/store.ts).
  const storeRoutes = createStoreRoutes(ctx);
  // PRQ: the programs add-ons need and *Install it for me* (src/routes/prereqs.ts).
  const prereqRoutes = createPrereqRoutes(ctx);
  // Phase 126: Hey Sara (src/routes/wake.ts).
  const wakeRoutes = createWakeRoutes(ctx);
  // The Sara apps' versions and Update it (src/routes/app-updates.ts).
  const appUpdateRoutes = createAppUpdateRoutes(ctx);
  // Phase 127: companion packs (src/routes/packs.ts).
  const packRoutes = createPackRoutes(ctx);
  // T70 (F11): "Lost your token?" (src/routes/recovery.ts, src/recovery.ts).
  const recoveryRoutes = createRecoveryRoutes({ app, auth, opts, spaceId, limiter, gate, prunePush, confirmIdentity: confirmIdentityFor });
  app.hands?.onStop((conversationId) => active.get(conversationId)?.controller.abort());

  async function api(req: IncomingMessage, res: ServerResponse, method: string, parts: string[]): Promise<void> {
    const [a, b, c] = parts;
    const cookie = cookieFor(req);
    /** For routes that run before the sign-in check: a JSON request from this site only. */
    const sameSiteOnly = () => {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Expected application/json');
      if (!isSameOrigin(req) && !(a === 'device' && extOrigin(req.headers.origin))) throw new HttpError(403, 'Cross-origin request refused.');
    };

    if (a === 'health' && !b && method === 'GET') return send(res, 200, { ok: true });
    // 3.3.0: "Can my phone reach Sara?" Sara asks herself through her outside address; the answer
    // is signed with a secret of this process, so another server can't pass for her (src/reach.ts).
    if (a === 'health' && b === 'reach' && !c && method === 'GET') {
      const n = String(new URL(req.url ?? '/', 'http://x').searchParams.get('n') ?? '').slice(0, 64);
      if (!/^[a-f0-9]{8,64}$/.test(n)) throw new HttpError(400, 'Not found');
      const { reachSignature } = await import('./reach.ts');
      res.setHeader('cache-control', 'no-store');
      return send(res, 200, { ok: true, reach: reachSignature(n) });
    }
    // EC3: readiness for load balancers and orchestrators (fixed names only).
    if (a === 'health' && b === 'ready' && !c && method === 'GET') {
      const r = opts.demo || opts.member ? { ok: true } : readiness(app, operations);
      res.setHeader('cache-control', 'no-store');
      return send(res, r.ok ? 200 : 503, r);
    }
    // R2: the public download page's installers (the latest public release, cached; no sign-in).
    if (a === 'public' && b === 'release' && !c && method === 'GET') {
      res.setHeader('cache-control', 'public, max-age=300');
      return send(res, 200, await releaseCache.get());
    }
    // The developer's report inbox: open to every Sara server and app, but small and rate-limited.
    if (a === 'public' && b === 'report' && method === 'POST' && opts.reportInbox && app.reports) {
      const body = await readJson(req, 16 * 1024);
      try {
        if (!app.reports.receive(clientIp(req, opts.trustProxy), body)) throw new HttpError(429, 'Too many reports from here. Try again later.');
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw as400(err);
      }
      return send(res, 202, { ok: true });
    }

    // Phase 52: device-code sign-in for the terminal client and the VS Code extension. The app
    // asks for a code (counted like a cheap sign-in attempt) and polls with its secret.
    if (a === 'device' && (b === 'start' || b === 'poll') && method === 'POST' && !opts.demo) {
      sameSiteOnly();
      const ip = clientIp(req, opts.trustProxy);
      if (deviceLimiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      const body = await readJson(req);
      if (b === 'start') {
        if (body.scope === 'hands' && (opts.member || !app.hands)) throw new HttpError(403, 'Only the owner can pair Linux hands on this server.');
        deviceLimiter.fail(ip, Date.now(), 1);
        let r;
        try {
          // Hardening M4: an app may ask for less than full access (Home Assistant asks for its own scope).
          r = deviceFlow.start(body.name, deviceLabel(req.headers['user-agent']), ip, cleanScope(body.scope));
        } catch (err) {
          throw new HttpError(429, (err as Error).message);
        }
        const origin = `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
        app.events?.publish({ type: 'device', pending: deviceFlow.pending().length });
        // Security review: no code in the link: the owner types the code the app shows.
        return send(res, 200, { ...r, verifyUrl: `${origin}/device`, approveIn: 'Settings → Connections → Devices and sign-in' });
      }
      const r = deviceFlow.poll(String(body.pollToken ?? ''));
      if (r.status === 'expired') deviceLimiter.fail(ip, Date.now(), 0.2);
      return send(res, r.status === 'expired' ? 410 : 200, r.status === 'approved' ? { status: 'approved', token: r.token, deviceId: r.deviceId, ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}) } : { status: r.status });
    }

    if (a === 'login' && method === 'POST') {
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      const body = await readJson(req);
      if (!auth.verifyToken(String(body.token ?? ''))) {
        // Y1: a sign-in code typed where the token goes signs this device in, the same as /pair does.
        // (The sign-in page offered only the token on computers, so that is where codes were typed.)
        if (takePairCode(String(body.token ?? ''))) {
          limiter.reset(ip);
          const session = auth.createSession(deviceLabel(req.headers['user-agent']));
          res.setHeader('set-cookie', cookie(session.value, session.maxAgeSeconds));
          return send(res, 200, { ok: true });
        }
        limiter.fail(ip);
        throw new HttpError(401, 'Wrong owner token.');
      }
      // Phase 24: two-step sign-in asks for the code from the authenticator app too.
      if (auth.twoStepOn) {
        if (!body.code) throw new HttpError(401, 'Enter the 6-digit code from your authenticator app.', { twoStep: true });
        if (!auth.checkTwoStep(String(body.code))) {
          limiter.fail(ip);
          throw new HttpError(401, 'That code is wrong or was already used. Wait for the next one.', { twoStep: true });
        }
      }
      limiter.reset(ip);
      // Phase 59: the owner has signed in: browser setup (src/claim.ts) closes for good.
      auth.markSignedIn();
      // The token has been used: the copy kept for the installer to show isn't needed any more.
      rmSync(join(app.dataDir, 'first-token.txt'), { force: true });
      // C15: from a remote address, the new device waits for the owner's approval.
      return gate.signIn(req, res, cookie);
    }

    // Phase 71: joining with an invite (docs/HOUSEHOLD.md). Only the owner's space answers it; the
    // invite code is the proof (one use, expires), and the new member confirms 18+.
    if (a === 'household' && b === 'join' && !c && opts.household && !opts.member && !opts.demo && (method === 'GET' || method === 'POST')) {
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      if (method === 'GET') {
        const inv = opts.household.store.checkInvite(new URL(req.url ?? '/', 'http://x').searchParams.get('code') ?? '');
        if (!inv) {
          limiter.fail(ip, Date.now(), 0.5);
          throw new HttpError(404, 'That invite is wrong, was already used, or has expired. Ask for a new one.');
        }
        return send(res, 200, { invite: inv });
      }
      sameSiteOnly();
      const body = await readJson(req);
      let joined;
      try {
        joined = await opts.household.join(String(body.code ?? ''), body.confirm18, deviceLabel(req.headers['user-agent']));
      } catch (err) {
        if (err instanceof HouseholdError) {
          if (err.status === 404) limiter.fail(ip);
          throw new HttpError(err.status, err.message);
        }
        throw err;
      }
      limiter.reset(ip);
      res.setHeader('set-cookie', cookie(joined.session.value, joined.session.maxAgeSeconds));
      return send(res, 200, { ok: true, token: joined.token });
    }

    // Phase 59: first sign-in in the browser on a new server (src/claim.ts, docs/THREAT_MODEL.md).
    // GET tells the sign-in page whether setup is open; POST claims the server: a new owner token
    // (the one in the log stops working), shown once, and this browser is signed in.
    if (a === 'claim' && !b && !opts.demo && (method === 'GET' || method === 'POST')) {
      const claim = opts.claim;
      if (method === 'GET') return send(res, 200, claim ? claim.status() : { open: false });
      sameSiteOnly();
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      const body = await readJson(req);
      if (!claim) throw new HttpError(404, 'This server already has an owner. Sign in with the owner token.');
      const check = claim.check(ip, body.code);
      if (!check.ok) {
        if (check.wrongCode) {
          limiter.fail(ip);
          claim.failed();
        }
        throw new HttpError(check.status, check.message);
      }
      claim.finish();
      // A fresh token, without setupPending: setup never reopens on this server.
      const token = auth.resetToken();
      limiter.reset(ip);
      rmSync(join(app.dataDir, 'first-token.txt'), { force: true });
      const session = auth.createSession(deviceLabel(req.headers['user-agent']));
      res.setHeader('set-cookie', cookie(session.value, session.maxAgeSeconds));
      console.log(`Sara was set up in the browser (${claim.mode === 'browser' ? 'behind the platform login' : 'with the setup code'}) from ${ip}. The owner token printed earlier no longer works.`);
      return send(res, 200, { ok: true, token });
    }

    // V0.8: OpenID Connect sign-in (src/routes/sso.ts); the owner token and passkeys stay as they are.
    const ssoDeps = () => ({ sso: homeSso!, auth, gate, limiter, ...(opts.household ? { household: opts.household } : {}), cookie: cookieFor, isHttps, secureCookies: Boolean(opts.secureCookies), ip: (r: IncomingMessage) => clientIp(r, opts.trustProxy), sameSiteOnly });
    if (a === 'sso' && homeSso && !opts.member && (b === 'callback' || b === 'start' || b === 'finish') && (await ssoPublicRoute(ssoDeps(), req, res, method, b))) return;
    // Phase 24: passkey sign-in (no token, no code: the passkey checks it's you).
    if (a === 'passkey' && (b === 'signin-options' || b === 'signin') && method === 'POST') {
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      const site = passkeySite(req);
      const body = await readJson(req);
      if (b === 'signin-options') {
        limiter.fail(ip, Date.now(), 0.2); // asking is cheap but not free: 50 asks = one failed sign-in budget
        if (!(opts.anyPasskeys?.() ?? auth.passkeys().length > 0)) throw new HttpError(404, 'No passkeys yet: sign in with the owner token, then add one in Settings → Devices and sign-in.');
        return send(res, 200, { challenge: issueChallenge('signin'), rpId: site.rpId, userVerification: 'required', timeout: 120_000 });
      }
      const id = String(body.id ?? '');
      const key = auth.passkey(id);
      try {
        if (!key) throw new Error("This passkey isn't registered here (it may have been removed).");
        const count = verifyAssertion(
          { id, clientDataJSON: String(body.clientDataJSON ?? ''), authenticatorData: String(body.authenticatorData ?? ''), signature: String(body.signature ?? '') },
          key,
          { challenge: takeChallenge(clientChallenge(body.clientDataJSON), 'signin'), ...site },
        );
        auth.usedPasskey(id, count);
      } catch (err) {
        limiter.fail(ip);
        throw new HttpError(401, (err as Error).message);
      }
      limiter.reset(ip);
      return gate.signIn(req, res, cookie);
    }

    // Phase 16: sign in a new phone or computer with a one-time code (or by scanning its QR code)
    // instead of typing the owner token. Codes last 10 minutes and work once.
    if (a === 'pair' && b === 'redeem' && method === 'POST') {
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      const body = await readJson(req);
      if (!takePairCode(String(body.code ?? ''))) {
        limiter.fail(ip);
        throw new HttpError(401, 'That code is wrong or has expired. Make a new one in Settings → Devices and sign-in.');
      }
      limiter.reset(ip);
      const session = auth.createSession(deviceLabel(req.headers['user-agent']));
      res.setHeader('set-cookie', cookie(session.value, session.maxAgeSeconds));
      return send(res, 200, { ok: true });
    }

    // T70 (F11): getting back in without the token (recovery codes, a link by email, a code in her chat).
    if (a === 'recovery' && (await recoveryRoutes.publicRoutes(req, res, method, parts, cookie))) return;

    if (a === 'logout' && method === 'POST') {
      sameSiteOnly();
      // Signing out forgets this device, so the old cookie can't be reused.
      const id = auth.sessionId(cookies(req)[SESSION_COOKIE]);
      if (id) auth.signOut(id);
      res.setHeader('set-cookie', cookie('', 0));
      // V0.8: a session that came from the provider also offers the provider's own sign-out page.
      const endSession = await homeSso?.signedOut(spaceId, id).catch(() => undefined);
      return send(res, 200, { ok: true, ...(endSession ? { endSession } : {}) });
    }

    if (a === 'session' && method === 'GET') {
      const authed = isAuthed(req);
      return send(res, 200, {
        authenticated: authed,
        // The companion's name is private to the owner; the sign-in page stays generic.
        disclosure: !authed ? disclosureUnnamed('en') : needsName(app.settings.get()) ? disclosureUnnamed(appLanguage(app.settings.get())) : disclosureText(app.persona.name, appLanguage(app.settings.get())),
        disclosureAccepted: authed ? (opts.demo ? demoAccepted.has(visitorKey(req)) : Boolean(app.settings.get().disclosureAcceptedAt)) : false,
        ...(opts.demo ? { demo: true } : {}),
        // 3.49.1: the sign-in page says why this device was signed out.
        ...(!authed && !opts.demo ? (() => {
          const why = signedOutWhy(req);
          return why ? { signedOut: why } : {};
        })() : {}),
        // C15: a device waiting for the owner's approval shows its code.
        ...(!authed && !opts.demo ? (() => {
          const p = gate.pendingOf(req);
          return p ? { pendingApproval: p } : {};
        })() : {}),
        // Phase 24: the sign-in page offers "Sign in with a passkey" when one exists.
        ...(!authed && !opts.demo && (opts.anyPasskeys?.() ?? auth.passkeys().length > 0) ? { passkeys: true } : {}),
        // V0.8: "Sign in with <provider>" when OpenID Connect sign-in is on.
        ...(!authed && homeSso && !opts.member && homeSso.status().enabled ? { sso: homeSso.status() } : {}),
        // Phase 71: who is signed in (the owner, or a household member and their account's state).
        ...(authed && !opts.demo ? (opts.member ? { role: 'member', member: (({ name, status, deleteAfter, limits, child, hosted }) => ({ name, status, deleteAfter: deleteAfter ?? null, voice: limits.voice, pictures: limits.pictures, ...(child ? { child: true } : {}), ...(hosted ? { hosted: true } : {}) }))(opts.member.record() ?? ({ name: '', status: 'suspended', limits: { voice: false, pictures: false } } as unknown as MemberRecord)) } : { role: 'owner', ...(opts.household ? { household: true } : {}) }) : {}),
        // Phase 59: a new server that can be set up in the browser (only while nobody has signed in).
        ...(() => {
          const st = !authed && !opts.demo && auth.setupPending ? opts.claim?.status() : undefined;
          return st && (st.open || st.closed) ? { claim: st } : {};
        })(),
        ...(authed ? { identity: identityOf(app.persona) } : {}),
        // T126: a new install's owner names her first (src/name-first.ts); members never see this.
        ...(authed && !opts.demo && !opts.member && needsName(app.settings.get()) ? { needsName: true } : {}),
        // 3.5.2: which picture is her face, for the desktop apps' icons (src/app-face.ts).
        ...(authed && !opts.demo ? { face: { ...appFaceOf(app), icon: '/app-icon.png', iconVersion: appIconInfo(app).version } } : {}),
        // Feature 4: whose offline copy this page may keep (per server and per person on it).
        ...(authed && !opts.demo ? { serverId: serverIdOf(app.rootDir ?? app.dataDir), space: spaceId } : {}),
        // Phase 67: the header badge while nothing may leave this computer.
        ...(authed && privateLocalOn() ? { privateLocal: true } : {}),
        // W5.2: what the person allowed while it is on (open pages check for updates only if allowed).
        ...(authed && privateLocalOn() ? { localAllow: (app.privateLocal?.get().allow ?? []) } : {}),
        // 2.18: the version this server runs, so open pages notice an update and reload (web/update-check.js). Not in the demo.
        ...(authed && !opts.demo ? { version: info.version } : {}),
        // Phase 53: the app language (the page loads its translations before showing anything).
        ...(authed ? { language: app.settings.get().language ?? 'auto', appLanguage: appLanguage(app.settings.get()) } : {}),
        // Phase 16: servers that had adult content before the switch existed ask once (web only).
        ...(authed && app.settings.get().adultMode?.ask && !fromPhoneApp(req) ? { adultAsk: true } : {}),
      });
    }

    // Google sends the browser back here after the owner allowed (or refused) access. The session
    // cookie is SameSite=Strict, so it isn't sent on this cross-site return: the one-time `state`
    // (made for the signed-in owner, 10 minutes) is what proves it. The small page then forwards
    // to the app as a same-site navigation, so the owner arrives signed in.
    if (a === 'google' && b === 'callback' && method === 'GET' && app.google) {
      const url = new URL(req.url ?? '/', 'http://x');
      let result = 'connected';
      const error = url.searchParams.get('error');
      if (error) result = error === 'access_denied' ? 'refused' : 'failed';
      else {
        try {
          // MULTIMAIL: whichever Google account started this sign-in (the first one, or one added later).
          // T88: and whichever companion's own sign-in it is (the session cookies don't come back on this return).
          const state = url.searchParams.get('state') ?? '';
          const whose = (opts.companions?.all() ?? []).map((cx) => realOf(cx.app.googleAccounts)).find((gl) => gl?.hasPending(state));
          const done = await (whose ?? realOf(app.googleAccounts) ?? realOf(app.google)!).finish(url.searchParams.get('code') ?? '', state);
          // MAILMULTI: a different address was added next to the others (never in place of one).
          if ('added' in done && done.added) result = 'added';
          // Phase 111: every companion's Today reads Google again.
          for (const cx of opts.companions?.all() ?? [{ app }]) clearTodayCache(cx.app);
        } catch (err) {
          result = 'failed';
          console.warn(`google sign-in: ${(err as Error).message}`);
        }
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS });
      return void res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/#google=${result}"><title>Google</title><p>Back to the app… <a href="/#google=${result}">continue</a></p>`);
    }

    // M1: Microsoft sends the browser back here (the same one-time `state` proof as Google above).
    if (a === 'mail' && b === 'microsoft' && parts[2] === 'callback' && method === 'GET' && app.mailAccounts) {
      const url = new URL(req.url ?? '/', 'http://x');
      // A household member's sign-in ends here too: the one-time `state` says whose mailboxes it joins.
      const accts = mailAccountsForState(url.searchParams.get('state') ?? '') ?? realOf(app.mailAccounts);
      let result = 'connected';
      const error = url.searchParams.get('error');
      if (error) result = error === 'access_denied' ? 'refused' : 'failed';
      else {
        try {
          const tokens = await accts.ms.finish(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '');
          accts.addMicrosoft(tokens);
          if (accts === realOf(app.mailAccounts)) for (const cx of opts.companions?.all() ?? [{ app }]) clearTodayCache(cx.app);
        } catch (err) {
          result = 'failed';
          console.warn(`microsoft sign-in: ${(err as Error).message}`);
        }
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS });
      return void res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/#microsoft=${result}"><title>Microsoft</title><p>Back to the app… <a href="/#microsoft=${result}">continue</a></p>`);
    }

    // C14: Spotify sends the browser back here (same one-time `state` proof as Google above).
    if (a === 'spotify' && b === 'callback' && method === 'GET' && app.spotify) {
      const url = new URL(req.url ?? '/', 'http://x');
      let result = 'connected';
      const error = url.searchParams.get('error');
      if (error) result = error === 'access_denied' ? 'refused' : 'failed';
      else {
        try {
          // T88: the companion whose own Spotify sign-in this is.
          const state = url.searchParams.get('state') ?? '';
          const whose = (opts.companions?.all() ?? []).map((cx) => realOf(cx.app.spotify)).find((sp) => sp?.hasPending(state));
          await (whose ?? realOf(app.spotify)).finish(url.searchParams.get('code') ?? '', state);
        } catch (err) {
          result = 'failed';
          console.warn(`spotify sign-in: ${(err as Error).message}`);
        }
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS });
      return void res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/#spotify=${result}"><title>Spotify</title><p>Back to the app… <a href="/#spotify=${result}">continue</a></p>`);
    }

    // G7 (T114): a hosted tool server's sign-in comes back here (only the one-time `state` opens it).
    if (a === 'mcp-oauth' && b === 'callback' && method === 'GET' && app.mcp?.oauth) return void (await mcpOAuthCallback([app.mcp.oauth], req, res));

    if (a === 'demo' && b === 'start' && method === 'POST' && opts.demo) {
      sameSiteOnly();
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      limiter.fail(ip); // counts toward the same per-address limit as sign-ins
      const session = auth.createSession(`Demo · ${deviceLabel(req.headers['user-agent'])}`);
      res.setHeader('set-cookie', cookie(session.value, Math.min(session.maxAgeSeconds, 24 * 3600)));
      return send(res, 200, { ok: true });
    }

    // Phase 104: the collector's `send` (a move-in code, the upload routes only) comes before sign-in.
    if (a === 'movein' && !isAuthed(req) && (await moveInPublic(req, res, method, parts)) !== NEXT) return;
    // A computer's hands connection that arrived as a plain request: the web server in front of Sara
    // dropped its WebSocket upgrade (only the hands channel ever sends a hands token). Say so to the
    // app (426 + a code it shows) and remember it for pc_devices and the Computer use page.
    if (a === 'hands' && !b && method === 'GET' && app.hands && !opts.demo) {
      const h = String(req.headers.authorization ?? '');
      const id = h.startsWith('Bearer sara_hands.') ? auth.handsTokenId(h.slice(7).trim()) : undefined;
      if (id) {
        app.hands.noteBlocked(id, auth.deviceLabelOf(id) ?? "Sara's hands");
        throw new HttpError(426, PROXY_BLOCKED_MESSAGE, { code: 'proxy_no_websocket' });
      }
    }
    // N5b: a notification's one-time action token is its own credential (no cookie in the service worker).
    if (a === 'phone' && (await phoneRoutes.publicRoutes(req, res, method, parts)) !== NEXT) return;
    // R4: a Shortcuts token is its own credential, for /api/shortcuts/{share,ask,widget} only.
    if (a === 'shortcuts' && (await shortcutRoutes.publicRoutes(req, res, method, parts)) !== NEXT) return;
    // W4.5: the family screen's own token is its credential, for /api/family-screen/* only (src/family-screen.ts).
    if (a === 'family-screen') return familyScreenRoutes(app, req, res, method, parts, clientIp(req, opts.trustProxy));
    // T121: a workspace page in the viewer and the files beside it; its unguessable key is the credential (src/documents/workspace-view.ts).
    if (a === 'wsview' && !opts.demo && !opts.member) return serveWsView(req, res, method, parts);
    // C15: the asking device checks its own request before (and after) it is signed in.
    if (await gate.publicRoutes(req, res, method, parts)) return;
    if (!isAuthed(req)) {
      // 3.49.1: say why when a sign-in this server made has ended (the apps show the message).
      const why = opts.demo ? undefined : signedOutWhy(req);
      throw new HttpError(401, why === 'idle' ? SIGNED_OUT_IDLE : why === 'removed' ? SIGNED_OUT_REMOVED : 'Sign in first.', why ? { signedOut: why } : undefined);
    }
    // 3.49.1: a sign-in in use stays signed in: its cookie gets a fresh 30 days (once a day). A route
    // that sets its own cookie later (signing out) replaces this one.
    if (!opts.demo && !req.headers.authorization) {
      const renewed = auth.renewSession(cookies(req)[SESSION_COOKIE]);
      if (renewed) res.setHeader('set-cookie', cookie(renewed.value, renewed.maxAgeSeconds));
    }
    // Phase 126: Hey Sara isn't on the demo server (WAKE.md §11).
    if (opts.demo && a === 'wake') throw new HttpError(404, 'Not found');
    // Phase 71: a household member's space answers only the member routes (src/household.ts).
    if (opts.member) {
      const chk = memberRouteCheck(opts.member.record(), method, parts);
      if (chk) throw new HttpError(chk.status, chk.message, chk.ownerOnly ? { ownerOnly: true } : undefined);
    }
    // Security review: an app signed in with a device code (terminal, VS Code) can chat and work,
    // but can't change how you sign in, list or sign out devices, make pairing codes or let in
    // other apps: those need you in the web app.
    if (deviceTokenOf(req) && DEVICE_TOKEN_DENIED.has(a) && !(a === 'device' && (b === 'logout' || b === 'whoami'))) {
      throw new HttpError(403, 'Apps signed in with a device code can\'t change sign-in settings or devices. Use the web app (Settings → Devices and sign-in).');
    }
    if (deviceTokenOf(req) && DEVICE_TOKEN_READ_ONLY.has(a) && (method !== 'GET' || (a === 'backups' && Boolean(b)))) {
      throw new HttpError(403, 'Apps signed in with a device code can\'t change tool servers, add-ons, tool permissions or code changes, or take backups. Use the web app.');
    }
    if (deviceTokenOf(req) && ((a === 'jobs' && (c === 'recovery' || c === 'continue')) || (a === 'team' && c === 'resume'))) {
      throw new HttpError(403, 'Review interrupted work in the owner web app.');
    }
    // Hardening M4: Home Assistant's token only talks with her in the conversations it made.
    {
      const devId = deviceTokenOf(req);
      if (devId && auth.deviceKind(devId) === 'home-assistant') return homeAssistantApi(req, res, method, parts, devId);
      if (devId && auth.deviceKind(devId) === 'extension') return extensionRoutes.api(req, res, method, parts, devId);
    }
    // C15: approving devices and the switch: the web app only (not apps signed in with a device code).
    if (a === 'device-approvals' || a === 'device-approval') {
      if (deviceTokenOf(req)) throw new HttpError(403, 'Apps signed in with a device code can\'t change sign-in settings or devices. Use the web app (Settings → Devices and sign-in).');
      if (await gate.routes(req, res, method, parts)) return;
    }
    // Phase 69: the camera is off on the demo server (video calls show her picture only).
    if (opts.demo && a === 'video') {
      if (method !== 'GET') {
        await readRaw(req, FRAME_MAX_BYTES + 1).catch(() => undefined);
        throw new HttpError(403, 'The camera is off on the demo server.');
      }
      return send(res, 200, { camera: cameraState({ demo: true, privateLocal: privateLocalOn(), now: Date.now(), target: { kind: 'none' } }), settings: videoSettings(), session: null });
    }
    if (opts.demo && method !== 'GET' && !DEMO_WRITES.has(a) && !(a === 'tasks' && parts[2] && DEMO_CARD_ACTIONS.has(parts[2]))) throw new HttpError(403, 'Not available in the demo.');
    if (opts.demo && method === 'GET' && !DEMO_READS.has(a)) throw new HttpError(403, 'Not available in the demo.');

    // Cross-site request guard (in addition to SameSite=Strict cookies).
    // N5b: a share-target navigation arrives with `Origin: null` (no referrer is sent); the session
    // cookie is SameSite=Strict, so another site's form can't sign in here anyway.
    // U4.25: the browser extension's own page posts with its chrome-extension:// origin (bearer token only, no cookies).
    if (method !== 'GET' && !isSameOrigin(req) && !(a === 'phone' && b === 'share' && req.headers.origin === 'null') && !((a === 'ext' || a === 'device') && extOrigin(req.headers.origin) && !cookie)) throw new HttpError(403, 'Cross-origin request refused.');
    // T70: recovery codes, the recovery address and "This wasn't me" (the web app only; not on the demo).
    if (a === 'recovery' && (await recoveryRoutes.routes(req, res, method, parts))) return;

    // Demo (app review): the reviewer code unlocks live calls for this demo session.
    if (a === 'demo' && b === 'call-code' && method === 'POST' && opts.demo) {
      const body = await readJson(req);
      if (!demoCalls.enabled) throw new HttpError(403, 'Live calls are off in the demo.');
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      // Hardening L3: a daily cap on wrong codes from all addresses together.
      if (demoCalls.lockedToday) throw new HttpError(429, 'Too many wrong reviewer codes today. Try again tomorrow.');
      if (!demoCalls.unlock(visitorKey(req), body.code)) {
        limiter.fail(ip);
        throw new HttpError(403, 'That reviewer code is not right.');
      }
      return send(res, 200, { ok: true, demo: demoCalls.view(visitorKey(req)) });
    }

    if (a === 'disclosure' && b === 'accept' && method === 'POST') {
      if (opts.demo) {
        demoAccepted.add(visitorKey(req));
        return send(res, 200, { ok: true });
      }
      app.settings.update({ disclosureAcceptedAt: app.now().toISOString() });
      return send(res, 200, { ok: true });
    }

    // Models: providers, model jobs, subscriptions, local models, private local mode, usage: src/routes/models.ts.
    if ((await usageReportRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await companionAccessRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await exclusivityRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await spendRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await trustReportRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await phoneHelperRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await phoneRoutes.routes(req, res, method, parts)) !== NEXT) return;
    if ((await shortcutRoutes.routes(req, res, method, parts)) !== NEXT) return;
    if ((await modelsRoutes(req, res, method, parts)) !== NEXT) return;
    // Model tests ("Test my models"): src/routes/model-tests.ts.
    if ((await modelTestsRoutes(req, res, method, parts)) !== NEXT) return;
    // Admin: settings, backups, logs, doctor, status, health history, updates, access, desktop apps, safety stats, search, tools, MCP, checklist: src/routes/admin.ts.
    if ((await carryRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await adminRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await governanceRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await memberToolsRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await shareRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await chatExportRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await mcpAppRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await editorRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await worktreeRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await deliveryRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await operationsRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await readinessRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await selfTestRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await telemetryRoutes(req, res, method, parts)) !== NEXT) return;

    // Coding: workspaces, approvals, jobs, starters, GitHub, code projects, code map, recipes, team, previews, SSH: src/routes/coding.ts.
    if ((await codingRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 84: the eval loop (owner-only; src/routes/evals.ts).
    if ((await evalRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 96: skills (Settings → Skills & tools → Skills; each person's own; src/routes/skills.ts).
    if ((await skillRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 98: plugins (Settings → Skills & tools → Plugins; the owner's only; src/routes/plugins.ts).
    if ((await pluginRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 100: other agents (A2A; Settings → Connections → Apps and services → Other agents; the owner's only; src/routes/agents.ts).
    if ((await agentRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await hookRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await agendaRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await persistRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await preciseRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await secondOpinionRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await leanRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await getStartedRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await easyStartRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await featureRouteHandler(req, res, method, parts)) !== NEXT) return;
    if ((await workProfileRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await safetyCheckRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await routineRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await timelineRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await continueHereRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await automationRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await errandRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await longGoalRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await studyRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await mediaRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await travelRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await moneyRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await healthLogRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await docStudioRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await phoneCallRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await bookingRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await familyRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await inboxRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await waitingRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await watchRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await messagesRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await supportRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await remoteRepairRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await sharedProjectRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await friendTimeRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await marketRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await repairRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await selfCodeRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await dashboardRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await dataSourceRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await researchRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await recordsRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await learnRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await meetingRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await bizRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await bizPackRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await myDetailsRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await myDayRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await extensionRoutes.routes(req, res, method, parts)) !== NEXT) return;
    if ((await writingRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await factsRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await workRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await crewRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await teamRunRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await workerRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await triggerRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await tidyRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await workingStyleRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await decisionRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await recallRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await sessionContinuityRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await sceneRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 87: computer use: the computers, the live view, step thumbnails (src/routes/hands.ts).
    if ((await handsRoutes(req, res, method, parts)) !== NEXT) return;

    // Connections: Google, Home Assistant, chat bridges, Alexa, other apps, reports, the event stream: src/routes/connections.ts.
    if ((await connectionsRoutes(req, res, method, parts)) !== NEXT) return;

    // Her: persona, character files and cards, look, avatar, together, gallery, adult mode, companions, phone widgets: src/routes/her.ts.
    if ((await herRoutes(req, res, method, parts)) !== NEXT) return;

    // Voice: voice settings and notes, calls (ringing), video frames, push notifications, live-call status: src/routes/voice.ts.
    // Phase 126: Hey Sara: phrases, devices, the claim and the wake turn: src/routes/wake.ts.
    if ((await wakeRoutes(req, res, method, parts)) !== NEXT) return;
    // The Sara apps' versions (Settings → Devices) and Update it: src/routes/app-updates.ts.
    if ((await appUpdateRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await voiceRoutes(req, res, method, parts)) !== NEXT) return;

    // Planner: tasks, projects, places, reminders, notes, Today, briefing, review, leave-by, story: src/routes/planner.ts.
    // Phase 99 (ST4): boards, columns and card actions (before the planner's task routes): src/routes/board.ts.
    if ((await boardRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await plannerRoutes(req, res, method, parts)) !== NEXT) return;

    // Phase 104: move in from another agent (owner only; never in the demo): src/routes/movein.ts.
    if ((await moveInRoutes(req, res, method, parts)) !== NEXT) return;
    // Document library, chat-history imports and data export/import: src/routes/library.ts.
    if ((await libraryRoutes(req, res, method, parts)) !== NEXT) return;

    // Memory: memories, scrapbook, moments, photos, uploads, find: src/routes/memory.ts.
    if ((await memoryRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await roomRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await peopleRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await hubRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await ownerCheckRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await whatsNewRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await storeRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await prereqRoutes(req, res, method, parts)) !== NEXT) return;
    if ((await packRoutes(req, res, method, parts)) !== NEXT) return;
    // Phase 16: Adult mode. Off by default; on only from a web browser with the 18+ confirmation.
    if (a === 'pair' && !b && method === 'POST') {
      // A new code replaces any earlier one.
      const code = newPairCode();
      pairing = { hash: createHash('sha256').update(normalizePairCode(code)).digest(), expires: opts.pairs ? opts.pairs.issue(spaceId, code) : Date.now() + PAIR_MS };
      const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `http://${req.headers.host}`;
      const url = `${origin}/pair#${code}`;
      // 3.3.0: the QR codes carry an address another device can really reach (never 127.0.0.1):
      // the phone's opens the Sara app paired (https://backstagecoding.com/sara/pair#s=…&c=…), the
      // computer's opens /pair there. Without such an address there is no QR, and the app says why.
      const { browserOrigin, computerPairLink, listenPort, phonePairLink, resolveReach } = await import('./reach.ts');
      // T89: a companion with her own Tailscale device pairs the phone with her own address.
      const reach = await resolveReach({ origin: browserOrigin(req), dataDir: app.dataDir, port: listenPort(req), ownUrl: tailnodes.addressOf(app.dataDir) });
      const svg = (s: string) => `data:image/svg+xml;base64,${Buffer.from(qrSvg(s)).toString('base64')}`;
      const phoneAt = reach.awayAddress ?? reach.address;
      const phone = phoneAt ? { address: phoneAt, link: phonePairLink(phoneAt, code), away: Boolean(reach.awayAddress) } : null;
      const computer = reach.address ? { address: reach.address, url: computerPairLink(reach.address, code) } : null;
      return send(res, 200, {
        code,
        url,
        expiresAt: new Date(pairing.expires).toISOString(),
        reachable: Boolean(phone),
        reach: { address: reach.address, kind: reach.kind, away: reach.away, https: reach.https },
        ...(phone ? { phone: { ...phone, qr: svg(phone.link) }, qr: svg(phone.link) } : {}),
        ...(computer ? { computer: { ...computer, qr: svg(computer.url) } } : {}),
      });
    }
    if (a === 'pair' && !b && method === 'DELETE') {
      pairing = undefined;
      opts.pairs?.clear(spaceId);
      return send(res, 200, { ok: true });
    }
    /**
     * Security review: changing how you sign in needs proof it's really you, not only a session
     * cookie (which could have been taken from an unlocked device): the owner token, or the
     * current code when two-step sign-in is on.
     */
    const confirmIdentity = (body: Record<string, unknown>, opt: { passkey?: boolean } = {}) => confirmIdentityFor(req, body, opt);
    // ---------- Phase 71: household mode (docs/HOUSEHOLD.md) ----------
    if (a === 'household') {
      if (opts.demo) throw new HttpError(403, 'Not available in the demo.');
      const herr = (err: unknown): never => {
        if (err instanceof HouseholdError) throw new HttpError(err.status, err.message, err.message.includes('{n}') ? { params: { n: 20 } } : undefined);
        throw err;
      };
      // A member's own account (memberRouteCheck already limited this space to household/me…).
      if (opts.member) {
        const rec = opts.member.record();
        if (!rec || b !== 'me') throw new HttpError(404, 'Not found');
        if (!c && method === 'GET') {
          const models = app.settings.get().providers;
          return send(res, 200, {
            name: rec.name,
            status: rec.status,
            createdAt: rec.createdAt,
            deleteAfter: rec.deleteAfter ?? null,
            limits: { ...rec.limits, models: rec.limits.models.map((m) => ({ ...m, label: models.find((p) => p.id === m.providerId)?.label ?? m.providerId })) },
            today: app.member?.today() ?? { messages: 0, usd: 0 },
            companions: opts.member.apps().length,
            ...(rec.hosted ? { hosted: true } : {}),
          });
        }
        if (c === 'export' && !parts[3] && method === 'GET') {
          const file = {
            format: 'sara-member-export',
            version: 1,
            exportedAt: app.now().toISOString(),
            companions: opts.member.apps().map((x) => ({ id: x.companionId ?? 'main', name: x.persona.name, persona: x.persona, data: exportAll(x) })),
          };
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="sara-my-data-${app.now().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store', ...SECURITY_HEADERS });
          return void res.end(JSON.stringify(file, null, 2));
        }
        if (c === 'delete' && !parts[3] && method === 'POST') {
          // Deleting everything needs proof it's really them (their member token, two-step code or a passkey).
          confirmIdentity(await readJson(req), { passkey: true });
          res.setHeader('set-cookie', cookie('', 0));
          send(res, 200, { ok: true });
          await opts.member.deleteSelf().catch((err: Error) => console.warn(`household: deleting an account failed: ${err.message}`));
          return;
        }
        throw new HttpError(404, 'Not found');
      }
      const H = opts.household;
      if (!H) throw new HttpError(404, 'Not found');
      const memberView = (m: MemberRecord) => ({ id: m.id, name: m.name, status: m.status, createdAt: m.createdAt, deleteAfter: m.deleteAfter ?? null, limits: m.limits, child: m.child ?? null, usage: H.usage(m.id) });
      const view = () => ({
        members: H.store.members().map(memberView),
        invites: H.store.invites().filter((i) => !i.hosted),
        // W2.3: hosted friends (totals only) and their pending invites.
        hosted: H.store.hosted().map((m) => hostedView(m, H.usage(m.id))),
        hostedInvites: H.store.invites().filter((i) => i.hosted),
        models: H.models(),
        options: { hours: INVITE_HOURS, messages: MESSAGE_LIMITS, cost: COST_LIMITS, leavingDays: LEAVING_DAYS },
      });
      const inviteLink = (code: string) => {
        const origin = typeof req.headers.origin === 'string' && req.headers.origin !== 'null' ? req.headers.origin : `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
        const url = `${origin}/#join=${code}`;
        return { url, qr: `data:image/svg+xml;base64,${Buffer.from(qrSvg(url)).toString('base64')}` };
      };
      if (!b && method === 'GET') return send(res, 200, view());
      // W2.3 (docs/HOSTING_FRIENDS.md): a Sara hosted for a friend. The owner gets totals, pause and remove (after an export window).
      if (b === 'hosted') {
        const d = parts[3];
        try {
          if (c === 'invites' && !d && method === 'POST') {
            const body = await readJson(req);
            const { code, invite } = H.store.invite({ name: body.name, hours: body.hours, confirm18: body.confirm18, limits: { models: [], messagesPerDay: 0, costPerDay: 0, voice: true, pictures: true }, hosted: true });
            return send(res, 200, { code, ...inviteLink(code), invite, ...view() });
          }
          if (!c && method === 'GET') return send(res, 200, { hosted: view().hosted, hostedInvites: view().hostedInvites });
          const cur = c ? H.store.get(c) : undefined;
          if (!c || !cur?.hosted) throw new HttpError(404, 'No such friend.');
          if (!d && method === 'GET') return send(res, 200, hostedView(cur, H.usage(c)));
          if (!d && method === 'PUT') {
            const body = await readJson(req);
            if (body.status === 'active' || body.status === 'suspended') H.store.setStatus(c, body.status);
            if (body.name !== undefined) H.store.rename(c, body.name);
            return send(res, 200, view());
          }
          if (d === 'remove' && !parts[4] && method === 'POST') {
            await readJson(req);
            H.store.markLeaving(c);
            H.tellHosted?.(c, en('Your {brand} on this server is closing'), en('Download your data in Settings → Your account within {n} days. After that it is deleted.'), { n: LEAVING_DAYS });
            return send(res, 200, view());
          }
          if (!d && method === 'DELETE') {
            if (cur.status !== 'leaving') throw new HttpError(409, 'Remove them first (they get a few days to download their data).');
            await H.deleteNow(c);
            return send(res, 200, view());
          }
        } catch (err) {
          if (err instanceof HttpError) throw err;
          return herr(err);
        }
        throw new HttpError(404, 'Not found');
      }
      if (b === 'invites' && !c && method === 'POST') {
        const body = await readJson(req);
        try {
          const limits = cleanMemberLimits(body.limits, H.models());
          const { code, invite } = H.store.invite({ name: body.name, hours: body.hours, confirm18: body.confirm18, limits, ...(body.child ? { child: body.child, confirmGuardian: body.confirmGuardian } : {}) });
          return send(res, 200, { code, ...inviteLink(code), invite, ...view() });
        } catch (err) {
          return herr(err);
        }
      }
      if (b === 'invites' && c && !parts[3] && method === 'DELETE') {
        if (!H.store.revokeInvite(c)) throw new HttpError(404, 'That invite is gone.');
        return send(res, 200, view());
      }
      if (b === 'members' && c) {
        const d = parts[3];
        const cur = H.store.get(c);
        if (!cur || cur.hosted) throw new HttpError(404, 'No such member.');
        try {
          if (!d && method === 'PUT') {
            const body = await readJson(req);
            if (body.limits !== undefined) H.store.setLimits(c, cleanMemberLimits(body.limits, H.models(), cur.limits));
            if (body.name !== undefined) H.store.rename(c, body.name);
            // R8 (docs/FAMILY.md): kid-safe member mode on, changed or off.
            if (body.child !== undefined) H.store.setChild(c, body.child);
            return send(res, 200, view());
          }
          if ((d === 'suspend' || d === 'resume') && !parts[4] && method === 'POST') {
            await readJson(req);
            H.store.setStatus(c, d === 'suspend' ? 'suspended' : 'active');
            return send(res, 200, view());
          }
          if (d === 'remove' && !parts[4] && method === 'POST') {
            await readJson(req);
            H.store.markLeaving(c);
            return send(res, 200, view());
          }
          if (!d && method === 'DELETE') {
            if (cur.status !== 'leaving') throw new HttpError(409, 'Remove them first (they get a few days to download their data).');
            await H.deleteNow(c);
            return send(res, 200, view());
          }
        } catch (err) {
          return herr(err);
        }
      }
      throw new HttpError(404, 'Not found');
    }

    // Phase 24: passkeys and two-step sign-in (Settings → Devices and sign-in).
    if (a === 'security' && !b && method === 'GET') return send(res, 200, { passkeys: auth.passkeys(), twoStep: auth.twoStepOn });
    if (a === 'sso' && homeSso && !opts.member && (await ssoOwnerRoute({ ...ssoDeps(), askFirst: () => gate.askFirst(req, 'password') }, req, res, method, b))) return;
    // Security review: a passkey can confirm it's you (approving an app's device code).
    if (a === 'passkey' && b === 'confirm-options' && method === 'POST') {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const site = passkeySite(req);
      await readJson(req);
      if (!auth.passkeys().length) throw new HttpError(404, 'No passkeys yet.');
      return send(res, 200, { challenge: issueChallenge('confirm'), rpId: site.rpId, userVerification: 'required', timeout: 120_000 });
    }
    if (a === 'passkey' && b === 'register-options' && method === 'POST') {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const site = passkeySite(req);
      confirmIdentity(await readJson(req));
      const owner = app.settings.get().ownerName?.trim() || 'Owner';
      return send(res, 200, {
        challenge: issueChallenge('register'),
        rp: { id: site.rpId, name: `${app.persona.name} (Sara)` },
        // One owner per server: a fixed user handle, so a new passkey replaces an old one on the same device.
        user: { id: Buffer.from(`sara-owner:${site.rpId}`).toString('base64url'), name: owner, displayName: owner },
        pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })),
        excludeCredentials: auth.passkeys().map((p) => ({ type: 'public-key', id: p.id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: 120_000,
      });
    }
    if (a === 'passkey' && b === 'register' && method === 'POST') {
      const site = passkeySite(req);
      const body = await readJson(req);
      try {
        const k = verifyRegistration({ clientDataJSON: String(body.clientDataJSON ?? ''), attestationObject: String(body.attestationObject ?? '') }, { challenge: takeChallenge(clientChallenge(body.clientDataJSON), 'register'), ...site });
        auth.addPasskey({ ...k, label: String(body.label ?? '').trim() || deviceLabel(req.headers['user-agent']) });
      } catch (err) {
        throw as400(err);
      }
      return send(res, 200, { passkeys: auth.passkeys(), twoStep: auth.twoStepOn });
    }
    if (a === 'passkey' && b === 'remove' && !c && method === 'POST') {
      const body = await readJson(req);
      confirmIdentity(body);
      if (!auth.removePasskey(String(body.id ?? ''))) throw new HttpError(404, 'No such passkey');
      return send(res, 200, { passkeys: auth.passkeys(), twoStep: auth.twoStepOn });
    }
    if (a === 'two-step') {
      if (opts.demo) throw new HttpError(403, 'Not in the demo.');
      const body = method === 'POST' ? await readJson(req) : {};
      if (b === 'start' && method === 'POST') {
        confirmIdentity(body);
        try {
          const t = auth.startTwoStep(app.settings.get().ownerName?.trim() || 'owner');
          return send(res, 200, { secret: t.secret, url: t.url, qr: `data:image/svg+xml;base64,${Buffer.from(qrSvg(t.url)).toString('base64')}` });
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
      }
      if (b === 'confirm' && method === 'POST') {
        if (auth.twoStepOn) throw new HttpError(409, 'Two-step sign-in is already on.');
        if (!auth.checkTwoStep(String(body.code ?? ''))) throw new HttpError(400, "That code doesn't match. Check the time on your phone and use the newest code.");
        // Devices that signed in with the token alone are signed out; this one stays.
        const me = auth.sessionId(cookies(req)[SESSION_COOKIE]);
        const signedOut = auth.signOut('others', me);
        prunePush();
        return send(res, 200, { twoStep: true, signedOut });
      }
      if (b === 'stop' && method === 'POST') {
        try {
          auth.stopTwoStep(String(body.code ?? ''));
        } catch (err) {
          throw as400(err);
        }
        return send(res, 200, { twoStep: false });
      }
    }
    // Phase 52: device-code requests waiting for the owner (Settings → Devices, or /device with the typed code).
    if (a === 'device') {
      if (b === 'logout' && method === 'POST') {
        const id = deviceTokenOf(req);
        if (!id) throw new HttpError(400, 'Only an app signed in with a device code can sign itself out here.');
        auth.signOut(id);
        prunePush();
        return send(res, 200, { ok: true });
      }
      if (b === 'whoami' && method === 'GET') {
        const id = deviceTokenOf(req);
        const d = id ? auth.devices().find((x) => x.id === id) : undefined;
        return send(res, 200, { companion: app.persona.name, device: d ? { id: d.id, label: d.label, scope: d.kind === 'home-assistant' ? 'home-assistant' : d.kind === 'extension' ? 'extension' : 'full' } : null, disclosureAccepted: Boolean(app.settings.get().disclosureAcceptedAt), disclosure: disclosureText(app.persona.name, appLanguage(app.settings.get())) });
      }
      // Approving needs the owner in a browser (or the owner token): an app can't let in another app.
      if (deviceTokenOf(req)) throw new HttpError(403, 'Approve new apps in the web app (Settings → Devices and sign-in).');
      if (b === 'pending' && method === 'GET') {
        const code = new URL(req.url ?? '/', 'http://x').searchParams.get('code');
        if (code) {
          const p = deviceFlow.find(code);
          if (!p) throw new HttpError(404, 'That code is wrong, was already used, or has expired. Start the sign-in again in the app.');
          return send(res, 200, { request: p });
        }
        // Phase 71: a member types the code their app shows; the server's waiting list is the owner's.
        return send(res, 200, { pending: opts.member ? [] : deviceFlow.pending() });
      }
      if ((b === 'approve' || b === 'deny') && method === 'POST') {
        const body = await readJson(req);
        const code = String(body.code ?? '');
        if (b === 'deny') {
          if (!deviceFlow.deny(code)) throw new HttpError(404, 'That request is no longer waiting.');
          app.events?.publish({ type: 'device', pending: deviceFlow.pending().length });
          return send(res, 200, { ok: true });
        }
        // Security review: a session cookie alone isn't enough to let in an app that keeps a token
        // for weeks: confirm with the owner token, the current two-step code, or a passkey.
        if (!deviceFlow.find(code)) throw new HttpError(404, 'That code is wrong, was already used, or has expired. Start the sign-in again in the app.');
        confirmIdentity(body.confirmation && typeof body.confirmation === 'object' ? body.confirmation as Record<string, unknown> : body, { passkey: true });
        const r = deviceFlow.approve(code, (name, scope) => {
          if (scope === 'hands') {
            if (opts.member || !app.hands) throw new HttpError(403, 'Only the owner can pair Linux hands on this server.');
            return auth.createHandsToken(`Sara's hands on ${name}`);
          }
          return auth.createDeviceToken(name, scope === 'home-assistant' ? 'home-assistant' : scope === 'extension' ? 'extension' : undefined);
        });
        if (!r) throw new HttpError(404, 'That request is no longer waiting (it may have expired).');
        app.events?.publish({ type: 'device', pending: deviceFlow.pending().length });
        return send(res, 200, { ok: true, name: r.name });
      }
    }
    // Phase 57: an API key for another app (shown once). Like letting in an app: prove it's you.
    if (a === 'devices' && b === 'api-key' && !c && method === 'POST') {
      // W3.2: kids never get a key for other apps (their space has no /v1 or /mcp either).
      if (opts.member?.record()?.child) throw new HttpError(403, 'A parent turned this off for you.');
      const body = await readJson(req);
      confirmIdentity(body, { passkey: true });
      const label = String(body.label ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || DEFAULT_APP_NAME;
      let scopes: McpScope[] | undefined;
      try {
        scopes = cleanScopes(body.scopes);
      } catch {
        throw new HttpError(400, 'Pick at least one thing this app may use.');
      }
      try {
        const k = auth.createApiKey(label, scopes);
        return send(res, 200, { key: k.token, id: k.id, label, scopes: scopes ?? null });
      } catch (err) {
        throw as400(err);
      }
    }
    // Phase 87: Sara's hands on this computer (docs/design/COMPUTER_USE.md §3.2). The desktop app's
    // signed-in page asks for the token after the owner switched on "Let Sara use this computer";
    // like letting in an app, it needs proof it's really you. The token goes to the app's native
    // part (DPAPI / Keychain) and is never shown. Members only with the owner's switch on.
    if (a === 'hands' && (b === 'pair' || b === 'renew') && !c && method === 'POST') {
      if (opts.demo || !app.hands) throw new HttpError(404, 'Not found');
      if (opts.member && !app.hands.allowed()) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
      const body = await readJson(req);
      if (b === 'renew') {
        const r = auth.renewHandsToken(String(body.token ?? ''));
        if (!r) throw new HttpError(401, 'That computer is no longer signed in: switch "Let Sara use this computer" off and on again.');
        return send(res, 200, r);
      }
      // Being signed in as the owner on this computer is enough (no token prompt); from a device
      // signed in elsewhere it waits for an OK like every other sensitive switch (new-device approval).
      gate.askFirst(req, 'hands');
      const computer = String(body.name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'this computer';
      try {
        const r = auth.createHandsToken(`Sara's hands on ${computer}`);
        app.hands.forgetMissing();
        return send(res, 200, { ...r, label: `Sara's hands on ${computer}` });
      } catch (err) {
        throw as400(err);
      }
    }
    if (a === 'devices') {
      const current = auth.sessionId(cookies(req)[SESSION_COOKIE]);
      if (!b && method === 'GET') return send(res, 200, { devices: auth.devices().map((d) => ({ ...d, current: d.id === current })) });
      if (b === 'others' && method === 'DELETE') {
        const n = auth.signOut('others', current);
        app.hands?.forgetMissing();
        prunePush();
        return send(res, 200, { signedOut: n });
      }
      if (b && method === 'DELETE') {
        const n = auth.signOut(b);
        app.hands?.forgetMissing();
        prunePush();
        if (b === current) res.setHeader('set-cookie', cookie('', 0));
        return send(res, 200, { signedOut: n });
      }
    }
    if (a === 'owner-token' && b === 'rotate' && method === 'POST') {
      gate.askFirst(req, 'password');
      // A new owner token: every device is signed out; this one gets a fresh session.
      const body = await readJson(req);
      const ip = clientIp(req, opts.trustProxy);
      if (limiter.blocked(ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
      let token: string;
      if (!body.current && (body.passkey || body.code)) {
        // T70 (F11): signed in with a passkey and no token at hand: a passkey (or the two-step code) confirms it.
        confirmIdentityFor(req, body, { passkey: true });
        token = auth.rotateTokenConfirmed({ clearPasskeys: !body.passkey && body.keepPasskeys !== true });
      } else {
        try {
          token = auth.rotateToken(String(body.current ?? ''), { clearPasskeys: body.keepPasskeys !== true });
        } catch (err) {
          limiter.fail(ip);
          throw as400(err);
        }
      }
      const session = auth.createSession(deviceLabel(req.headers['user-agent']));
      prunePush();
      res.setHeader('set-cookie', cookie(session.value, session.maxAgeSeconds));
      return send(res, 200, { token });
    }
    if (a === 'setup') {
      // First-run guide: is setup needed, and what can be found on this machine without typing.
      if (!b && method === 'GET') {
        const s = app.settings.get();
        // Phase 71: a member's models are set up by the owner: no first-run guide.
        if (opts.member) return send(res, 200, { done: true, ownerName: s.ownerName ?? '', companionOff: s.companion?.on === false, usePath: usePathOf(s.usePath), ollama: [], subscriptions: { grok: false, claude: false, chatgpt: false } });
        const done = Boolean(s.setupDone) || (s.providers.length > 0 && Boolean(s.ownerName));
        // Phase 114 (F4): `models` counts the models on that computer (as Models & usage → On this computer
        // does); `cloud` the Ollama Cloud tags it also has.
        const ollama: { url: string; models: number; cloud: number }[] = [];
        if (!done || /[?&]detect\b/.test(req.url ?? '')) {
          const hosts = ['127.0.0.1', 'host.docker.internal'];
          await Promise.all(
            hosts.map(async (h) => {
              try {
                const r = await netFetch(`http://${h}:11434/api/tags`, { signal: AbortSignal.timeout(1500) });
                if (!r.ok) return;
                const j = (await r.json()) as { models?: { name: string }[] };
                const n = countModels((j.models ?? []).map((m) => m.name));
                ollama.push({ url: `http://${h}:11434/v1`, models: n.here, cloud: n.cloud });
              } catch {
                /* not there */
              }
            }),
          );
        }
        const subs = app.subscriptions;
        return send(res, 200, {
          done,
          ownerName: s.ownerName ?? '',
          // Phase 114 (PL1b): the use choice from step 1 (shown again when the wizard is reopened).
          usePath: usePathOf(s.usePath),
          // T54: the companion side is switched off (the screen hides its parts).
          companionOff: s.companion?.on === false,
          // 3.3.0: not picked yet: the wizard preselects Company (talk, plan, remember), not Both.
          usePathSet: Boolean(s.usePath),
          ollama: ollama.slice(0, 1),
          // E7: this computer has a graphics card (null: not checked yet). Without one the guide
          // prefers an Ollama Cloud model over a big model on the processor.
          gpu: app.modelContext?.hardwareKnown ? Boolean(app.modelContext.vramGb) : null,
          subscriptions: { grok: subs?.grokStatus().signedIn ?? false, claude: subs?.claudeStatus().signedIn ?? false, chatgpt: Boolean(subs?.chatgpt.status().signedIn) },
        });
      }
      if (b === 'done' && method === 'POST') {
        app.settings.update({ setupDone: true });
        return send(res, 200, { done: true });
      }
    }
    if (a === 'tags' && !b && method === 'GET') return send(res, 200, { tags: app.store.allTags() });
    // Phase 66: group chats (two to four companions in one conversation).
    if (a === 'groups') {
      const cm = opts.companions;
      if (!cm || opts.demo) throw new HttpError(403, 'Not available in the demo.');
      // C25 (T191): household group chats (people of this server together): /api/groups/household…, and a household room's own id.
      const hh = await householdRoomRoute({ req, res, method, parts, app, spaceId, member: opts.member?.record() });
      if (hh) return;
      if (!b && method === 'GET') return send(res, 200, { rooms: rooms().list().map(roomView), styles: TURN_STYLES });
      // C24: the Telegram groups and Discord channels she has been in, for linking (T87: every companion's own bots).
      if (b === 'places' && !c && method === 'GET') return send(res, 200, { places: linkablePlacesAll(cm.all().map((x) => x.app), rooms()) });
      if (!b && method === 'POST') {
        const body = await readJson(req);
        const ids = Array.isArray(body.members) ? [...new Set(body.members.map((x) => String(x)))] : [];
        if (ids.length < MIN_MEMBERS || ids.length > MAX_MEMBERS) throw new HttpError(400, 'Pick 2 to 4 companions.');
        if (ids.some((id) => !cm.get(id))) throw new HttpError(400, 'No such companion.');
        const title = String(body.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Group chat';
        const turnStyle: TurnStyle = (TURN_STYLES as readonly string[]).includes(String(body.turnStyle)) ? (String(body.turnStyle) as TurnStyle) : 'fits';
        const room = rooms().create({ title, members: ids, turnStyle, banter: clampBanter(body.banter), private: body.private === true }, app.now());
        const copies = ids.map((id) => cm.get(id)!.app.store.createConversation({ title, channel: GROUP_CHANNEL, channelKey: room.id, private: room.private }));
        const mine = ids.indexOf(app.companionId ?? 'main');
        // Made from a companion who isn't in it: the app switches to the first member.
        return send(res, 201, { room: roomView(room), conversationId: copies[Math.max(0, mine)].id, companion: mine >= 0 ? null : ids[0] });
      }
      if (b && !c && method === 'PATCH') {
        const room = rooms().get(b);
        if (!room) throw new HttpError(404, 'This group chat is gone.');
        const body = await readJson(req);
        const title = body.title !== undefined ? String(body.title).replace(/\s+/g, ' ').trim().slice(0, 80) || room.title : undefined;
        const turnStyle = body.turnStyle !== undefined && (TURN_STYLES as readonly string[]).includes(String(body.turnStyle)) ? (String(body.turnStyle) as TurnStyle) : undefined;
        let updated = rooms().update(b, { ...(title ? { title } : {}), ...(turnStyle ? { turnStyle } : {}), ...(body.banter !== undefined ? { banter: clampBanter(body.banter) } : {}) })!;
        // C24: who is in it can change (2 to 4; a new member's copy starts now, a removed one keeps hers).
        if (Array.isArray(body.members)) {
          try {
            updated = changeMembers(rooms(), updated, body.members.map((x) => String(x)), (id) => cm.get(id)?.app).room;
          } catch (err) {
            if (err instanceof MembersError) throw new HttpError(400, err.message);
            throw err;
          }
        }
        if (title) for (const id of room.members) {
          const a = companionApp(id);
          const copy = a?.store.findChannelConversation(GROUP_CHANNEL, room.id);
          if (a && copy) a.store.updateConversation(copy.id, { title });
        }
        return send(res, 200, { room: roomView(updated) });
      }
      // C24: link a Telegram group or Discord channel to the room, or unlink it.
      if (b && c === 'links' && (method === 'POST' || method === 'DELETE')) {
        const room = rooms().get(b);
        if (!room) throw new HttpError(404, 'This group chat is gone.');
        const body = await readJson(req);
        const bridge = String(body.bridge ?? '');
        const key = String(body.key ?? '');
        if (method === 'DELETE') {
          const had = (room.links ?? []).find((l) => l.bridge === bridge && l.key === key);
          if (!had) throw new HttpError(404, 'That chat is not linked to this group chat.');
          rooms().unlink(bridge, key);
          // T78: the channel's webhook goes with the link; the Server Members intent follows the links (T87: on the bot that carried it).
          if (bridge === 'discord') await linkApp(cm.main.app, had)?.bridges?.discord?.roomUnlinked(key).catch(() => undefined);
          return send(res, 200, { room: roomView(rooms().get(b)!) });
        }
        // T87: linked through the bot of the companion that has been there (the one asked for, or the first that has).
        const places = linkablePlacesAll(body.via ? [cm.get(String(body.via))?.app].filter((x): x is NonNullable<typeof x> => Boolean(x)) : cm.all().map((x) => x.app), rooms());
        const place = places.find((x) => x.bridge === bridge && x.key === key);
        if (!place) throw new HttpError(400, 'She has not been in that group or channel yet. Write to her there once, then link it.');
        const linked = rooms().link(b, { bridge: place.bridge, key: place.key, title: place.title, via: place.via }, app.now())!;
        // T78: a Discord channel's webhook is made (or found) now, so the settings say how each companion will post.
        if (place.bridge === 'discord') await cm.get(place.via)?.app.bridges?.discord?.prepareRoom(place.key).catch(() => undefined);
        return send(res, 200, { room: roomView(rooms().get(b) ?? linked) });
      }
    }
    if (a === 'conversations') {
      if (!b && method === 'GET') {
        const mine = (id: string) => !opts.demo || demoOwner.get(id) === visitorKey(req);
        const off = offStore.listConversations().filter((c) => mine(c.id)).map((c) => ({ ...c, offRecord: true, ...neverIds.tag(c.id), working: active.has(c.id) }));
        // Phase 108 (CH2): each bridge session carries its room chip (B3: "DM", "#general · My Server", "Book club (group)").
        const roomMap = opts.demo ? undefined : roomsByKey(app);
        // 3.0.3: what needs the person in each chat (a waiting approval, her question, a failed run not seen yet).
        const needs = opts.demo ? new Map<string, NeedsYou>() : needsYouMap(app);
        const view = (c: Conversation) => {
          const chip = roomMap && roomChip(roomOfConversation(app, c, roomMap));
          const n = needs.get(c.id);
          // Y5: her home chat (what she sends on her own) is marked, so the app keeps it first in the list.
          return { ...c, working: active.has(c.id) || (isGroupChannel(c.channel) && (rooms().isBusy(String(c.channelKey)) || Boolean(householdRoomOf(c, spaceId)?.busy()))), ...groupInfo(c), ...(chip ? { room: chip } : {}), ...(n ? { needsYou: n } : {}), ...(isHomeChat(c) ? { home: true } : {}) };
        };
        const q = new URL(req.url ?? '/', 'http://x').searchParams;
        const activeProjects = () => (app.planner?.projects() ?? []).map((p) => p.id);
        // Phase 108: one page of one sidebar group (See more past what the app holds): newest first, with how many are left.
        if (q.has('project')) {
          const pr = q.get('project') ?? '';
          const project = pr === 'none' || pr === 'archived' ? pr : Number(pr);
          if (typeof project === 'number' && !(Number.isInteger(project) && project > 0)) throw new HttpError(400, "That list doesn't exist.");
          const lim = Math.max(1, Math.min(200, Number(q.get('limit') ?? 20) || 20));
          const bf = q.get('before');
          const cut = bf ? bf.lastIndexOf(',') : -1;
          const before = bf && cut > 0 ? { updatedAt: bf.slice(0, cut), id: bf.slice(cut + 1) } : undefined;
          if (opts.demo) return send(res, 200, { conversations: [], more: 0 });
          const page = app.store.conversationPage({ project, projects: activeProjects(), limit: lim, ...(before ? { before } : {}) });
          return send(res, 200, { conversations: page.conversations.map(view), more: page.more });
        }
        // Phase 108: ?cap=N: every group's newest N only (a phone never draws thousands of rows), plus each group's full count.
        if (q.has('cap')) {
          const cap = Math.max(20, Math.min(1000, Number(q.get('cap')) || 200));
          const known = new Set(opts.demo ? [] : activeProjects());
          const totals: Record<string, number> = { none: off.length };
          const out: unknown[] = [...off];
          // The same order as the pages (newest first, then id), so See more continues exactly where this stops.
          const all = opts.demo ? [] : app.store.listConversations().sort((x, y) => (x.updatedAt === y.updatedAt ? (x.id < y.id ? 1 : -1) : x.updatedAt < y.updatedAt ? 1 : -1));
          for (const c of all) {
            const key = c.archivedAt ? 'archived' : c.projectId !== null && known.has(c.projectId) ? `p${c.projectId}` : 'none';
            const n = (totals[key] = (totals[key] ?? 0) + 1);
            if (n <= cap) out.push(view(c));
          }
          return send(res, 200, { conversations: out, totals, cap });
        }
        return send(res, 200, opts.demo ? off : [...off, ...app.store.listConversations().map(view)]);
      }
      if (!b && method === 'POST') {
        const body = await readJson(req);
        if (body.offRecord || body.neverStored || opts.demo) {
          // T101 (C5): a never-stored chat is an off-the-record one that runs in the allowlisted context.
          const never = body.neverStored === true && !opts.demo;
          const conv = offStore.createConversation({ title: opts.demo ? 'New conversation' : never ? 'Never stored' : 'Off the record' });
          if (opts.demo) demoOwner.set(conv.id, visitorKey(req));
          if (never) neverIds.add(conv.id);
          return send(res, 201, { ...conv, offRecord: true, ...neverIds.tag(conv.id) });
        }
        const project = body.projectId !== undefined && body.projectId !== null ? projectOrThrow(body.projectId) : null;
        return send(
          res,
          201,
          app.store.createConversation({
            providerId: body.providerId ? String(body.providerId) : null,
            model: body.model ? String(body.model) : null,
            projectId: project?.id ?? null,
            // A project's workspace is the default for its new conversations.
            ...(body.workspace !== undefined ? { workspace: validWorkspace(body.workspace) } : project?.workspace ? { workspace: project.workspace } : {}),
            ...(body.mode !== undefined ? { mode: validMode(body.mode) } : {}),
            ...(body.private !== undefined ? { private: Boolean(body.private) } : {}),
            // 3.3.0: the first-run guide names the first chat ("Chat with Sara").
            ...(typeof body.title === 'string' && body.title.trim() ? { title: body.title.replace(/\s+/g, ' ').trim().slice(0, 80) } : {}),
          }),
        );
      }
      if (b) {
        const cx = ctxOf(b);
        const offRecord = cx !== app;
        // Demo visitors only ever see their own conversations.
        if (opts.demo && (!offRecord || demoOwner.get(b) !== visitorKey(req))) throw new HttpError(404, 'Conversation not found');
        const conv = cx.store.getConversation(b);
        if (!conv) throw new HttpError(404, 'Conversation not found');
        // Phase 107 (CH1): how full the history is (the info panel's bar; the same number /status gives).
        if (c === 'fill' && !parts[3] && method === 'GET') {
          // Phase 123: the fold and the tool numbers ride along (the ring's sheet).
          if (offRecord || opts.demo) return send(res, 200, { ...contextFill(cx, conv), fold: null, tools: null });
          let tools: Record<string, unknown> | null = null;
          if (!opts.member && !conv.partner) {
            const v = toolsView(cx, conv);
            tools = { lean: v.lean, offered: (v.offered as unknown[]).length, eligible: v.eligible, offeredTokens: v.offeredTokens, eligibleTokens: v.eligibleTokens };
          }
          await primeBudget(cx, conv);
          return send(res, 200, { ...contextFill(cx, conv), fold: foldView(cx, conv), tools });
        }
        // Phase 123 (LEAN §5.13): Tidy this chat (409 while a turn runs: the app queues it).
        if (c === 'compact' && !parts[3] && method === 'POST') {
          if (opts.demo || offRecord) throw new HttpError(404, 'Not found');
          const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
          if (cx.isBusy?.(b)) throw new HttpError(409, "She's working; I'll tidy when she's done.", { errorKey: "She's working; I'll tidy when she's done." });
          const r = await compactNow(cx, conv, { ...(typeof body.focus === 'string' && body.focus.trim() ? { focus: body.focus } : {}), trigger: body.button ? 'button' : 'command', place: 'web' });
          return send(res, 200, r);
        }
        if (c === 'compactions' && !parts[3] && method === 'GET') {
          if (opts.demo || offRecord) return send(res, 200, { folds: [] });
          return send(res, 200, { folds: listFolds(cx, b) });
        }
        // Phase 123 (LEAN §4.13): this chat's tools (offered with reasons, deferred families, pins).
        if (c === 'tools' && !parts[3] && (method === 'GET' || method === 'PUT')) {
          if (opts.demo || offRecord || opts.member) throw new HttpError(404, 'Not found');
          if (method === 'PUT') {
            const body = await readJson(req);
            ensureLeanTables(cx.store.db);
            if (body.lean === 'off' || body.lean === 'follow') setLeanOff(cx.store.db, b, body.lean === 'off');
            const turn = cx.store.messages(b).filter((m) => m.role === 'user').at(-1)?.id ?? 0;
            if (typeof body.pin === 'string' && body.pin.trim()) setChatPin(cx.store.db, b, body.pin.trim().slice(0, 80), true, turn, cx.now().toISOString());
            if (typeof body.unpin === 'string' && body.unpin.trim()) setChatPin(cx.store.db, b, body.unpin.trim().slice(0, 80), false, turn, cx.now().toISOString());
          }
          return send(res, 200, toolsView(cx, conv));
        }
        // T63: the model this chat's next message uses (the model chip in the message box).
        if (c === 'model' && !parts[3] && method === 'GET') return send(res, 200, await nextModelViewChecked(cx, conv));
        // Phase 107: every session of this chat ("Earlier sessions of this chat").
        if (c === 'sessions' && !parts[3] && method === 'GET') return send(res, 200, { sessions: offRecord ? [] : cx.store.sessionsOf(conv).map((x) => ({ id: x.id, title: x.title, createdAt: x.createdAt, endedAt: x.endedAt ?? null, current: x.id === b })) });
        // Phase 109 (CH3): "Name it now": she names it from what it covered (budget-checked; his own titles stay).
        if (c === 'retitle' && !parts[3] && method === 'POST') {
          if (opts.demo || offRecord || !app.titles) throw new HttpError(400, "This chat keeps its title.", { errorKey: 'This chat keeps its title.' });
          const r = await app.titles.nameNow(b);
          const now = app.store.getConversation(b);
          return send(res, 200, { changed: Boolean(r?.changed), title: now?.title ?? conv.title, ...(r?.skipped ? { skipped: r.skipped } : {}), ...(now ? titleView(app, now, app.store.titleState(b)) : {}) });
        }
        // Phase 107: "Start a new session from here": the same as /new (the old one is kept and summarised).
        if ((c === 'new' || c === 'command') && !parts[3] && method === 'POST') {
          if (opts.demo || offRecord) throw new HttpError(400, "Commands don't work in this conversation.");
          const body = await readJson(req);
          const cmd = c === 'new' ? { name: 'new' as const, args: '', form: 'native' as const } : (parseCommand(String(body.text ?? ''), { herName: app.persona.name, namePrefix: false }) ?? learnAskCommand(String(body.text ?? '')));
          if (!cmd) throw new HttpError(400, 'That is not one of her commands. Send /help to see them.');
          if (opts.member && (cmd.name === 'model' || cmd.name === 'remember' || cmd.name === 'goal' || cmd.name === 'loop')) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
          // An ended bridge session: the command acts on the chat's open one.
          const open = () => (conv.endedAt && conv.channelKey ? (app.store.currentChannelConversation(conv.channel, conv.channelKey, conv.partner ? 'partner' : 'owner') ?? conv) : app.store.getConversation(b));
          const adapter: BridgeAdapter = {
            currentSession: open,
            startSession: (prev) => (prev ? nextSession(app, prev, prev.channel === 'web' || !prev.channelKey ? { title: 'New conversation' } : {}) : app.store.createConversation()),
            stopTurn: (id) => app.stopTurn?.(id) ?? false,
            clearQueue: (id) => pendOf(id).clear(id),
          };
          const r = await runCommand({ app, bridge: 'web', place: 'owner-dm', who: 'owner', lang: appLanguage(app.settings.get()), cmd, adapter });
          // 3.3.0: /learn without web search answers with the Turn on web search button (never nothing).
          const webOff = cmd.name === 'learn' && r.refused ? webSearchOff(app, 'search the web') : null;
          return send(res, 200, { reply: r.text, command: cmd.name, ...(webOff ? { webSearch: webOff } : {}), ...(r.opened ? { opened: r.opened } : {}), ...(r.choices ? { choices: r.choices } : {}), ...(r.approval ? { approvalId: r.approval.id } : {}), ...(r.refused ? { refused: true } : {}), ...(r.report ? { report: r.report } : {}) });
        }
        const view = (m: StoredMessage) => ({
          ...m,
          content: m.role === 'notice' ? m.content.replace(/^\w+:/, '') : m.role === 'tool' ? clip(app.redactor.redact(m.content), 4000) : m.content,
          ...(m.meta ? { meta: app.redactor.redactValue(m.meta) } : {}),
          kind: m.role === 'notice' ? m.content.split(':')[0] : undefined,
        });
        const pageOpts = () => {
          const sp = new URL(req.url ?? '/', 'http://x').searchParams;
          const limit = sp.has('limit') ? Math.min(1000, Math.max(20, Number(sp.get('limit')) || 150)) : undefined;
          const before = sp.has('before') ? Number(sp.get('before')) || undefined : undefined;
          return { limit, before };
        };
        // Phase 22: pins (shown above the conversation, wherever they are in it).
        const pins = () => cx.store.pinnedMessages(b).map((m) => ({ id: m.id, role: m.role, snippet: m.content.replace(/\s+/g, ' ').slice(0, 160), createdAt: m.createdAt }));
        // Phase 37: what you're doing together in this conversation.
        if (c === 'together' && cx.together) {
          if (method === 'GET') return send(res, 200, { activity: cx.together.activity(b) ?? null });
          if (method === 'POST') {
            const body = await readJson(req);
            if (conv.partner) throw new HttpError(400, 'Not in chats with other people.');
            try {
              cx.together.start(b, String(body.kind ?? ''), typeof body.topic === 'string' ? body.topic : undefined);
            } catch (err) {
              throw as400(err);
            }
            return send(res, 200, { activity: cx.together.activity(b) });
          }
          if (method === 'DELETE') {
            cx.together.end(b);
            return send(res, 200, { activity: null });
          }
        }
        if (!c && method === 'GET') {
          // Phase 22: ?limit=N sends only the latest N messages (long conversations load fast);
          // without it, everything (phone apps and older clients).
          const { limit } = pageOpts();
          const page = limit ? cx.store.messagesPage(b, { limit }) : { messages: cx.store.messages(b), earlier: 0 };
          const ts = cx.store.titleState(b);
          // 3.0.3: opening it is seeing it: a failed run here no longer needs the person (other tabs follow).
          if (!offRecord && app.runs?.markSeen(b)) app.events?.publish({ type: 'needs', conversationId: b });
          return send(res, 200, { ...conv, ...(offRecord ? { offRecord: true, ...neverIds.tag(b) } : {}), ...titleView(cx, conv, ts), ...(offRecord ? { titleNever: 'off-record' } : {}), ...groupInfo(conv), ...sceneInfo(cx, conv), messages: page.messages.map(view), earlier: page.earlier, pinned: pins(), activity: activityView(b), together: cx.together?.activity(b) ?? null, pending: pendOf(b).list(b) });
        }
        // 3.0.3: the open chat watched her turn end (a failure seen live doesn't light the needs-you dot).
        if (c === 'seen' && !parts[3] && method === 'POST') {
          if (!offRecord && app.runs?.markSeen(b)) app.events?.publish({ type: 'needs', conversationId: b });
          return send(res, 200, { ok: true });
        }
        if (c === 'messages' && !parts[3] && method === 'GET') {
          const { limit, before } = pageOpts();
          const page = cx.store.messagesPage(b, { limit: limit ?? 150, ...(before ? { before } : {}) });
          return send(res, 200, { messages: page.messages.map(view), earlier: page.earlier });
        }
        if (c === 'messages' && parts[3] && !parts[4] && method === 'PATCH') {
          const body = await readJson(req);
          const m = cx.store.messageById(Number(parts[3]));
          if (!m || m.conversationId !== b) throw new HttpError(404, 'Message not found');
          if (body.pinned !== undefined) {
            if (m.role !== 'user' && m.role !== 'assistant') throw new HttpError(400, 'Only messages from you or her can be pinned.');
            if (body.pinned === true && cx.store.pinnedMessages(b).length >= 50) throw new HttpError(400, 'Up to 50 pinned messages per conversation.');
            cx.store.updateMessageMeta(m.id, { pinned: body.pinned === true });
          }
          return send(res, 200, { pinned: pins() });
        }
        if (!c && method === 'PATCH') {
          const body = await readJson(req);
          // Phase 109 (CH3): a title he types (or picks from the earlier ones) is his: never changed by her.
          if (body.title !== undefined && String(body.title).trim()) {
            const typed = String(body.title).replace(/\s+/g, ' ').trim().slice(0, 120);
            cx.store.setTitle(b, typed, { source: 'owner' });
            if (!offRecord) app.events?.publish({ type: 'title', conversationId: b, title: typed, source: 'owner' });
          } else if (body.keepTitle === true) {
            // "Keep this title": her title becomes his (no history entry: the title didn't change).
            cx.store.setTitle(b, conv.title, { source: 'owner', record: false });
          } else if (body.titleSource === 'auto') {
            // "Let her name it again": back to hers; the next check names it from the whole session.
            if (offRecord) throw new HttpError(400, "Off-the-record chats keep their title.");
            cx.store.setTitle(b, conv.title, { source: 'auto', through: null, record: false });
          }
          // Phase 66: renaming a group chat renames the room and every member's copy.
          const grp = roomOf(conv);
          if (grp && body.title !== undefined && String(body.title).trim()) {
            const title = String(body.title).replace(/\s+/g, ' ').trim().slice(0, 80);
            rooms().update(grp.room.id, { title });
            for (const m of grp.members) if (m.convId !== b) m.app.store.updateConversation(m.convId, { title });
          }
          return send(
            res,
            200,
            cx.store.updateConversation(b, {
              // Phase 109: the title itself was saved above (as his, without counting as activity, so the row keeps its place).
              ...(body.title !== undefined && !String(body.title).trim() ? { title: String(body.title).slice(0, 120) } : {}),
              // Demo visitors keep the model the demo was set up with.
              ...(body.providerId !== undefined && !opts.demo ? { providerId: body.providerId ? String(body.providerId) : null } : {}),
              ...(body.model !== undefined && !opts.demo ? { model: body.model ? String(body.model) : null } : {}),
              ...(body.workspace !== undefined ? { workspace: validWorkspace(body.workspace) } : {}),
              ...(body.mode !== undefined ? { mode: validMode(body.mode) } : {}),
              ...(body.private !== undefined ? { private: Boolean(body.private) } : {}),
              ...(body.projectId !== undefined ? { projectId: body.projectId === null ? null : projectOrThrow(body.projectId).id } : {}),
              ...(body.archived !== undefined ? { archived: Boolean(body.archived) } : {}),
              ...(body.tags !== undefined ? { tags: tagsOrThrow(body.tags) } : {}),
              ...(body.thinking !== undefined ? { thinking: thinkingOrThrow(body.thinking) } : {}),
            }),
          );
        }
        if (!c && method === 'DELETE') {
          // EC17: refuse before anything stops or is cleared when this chat is under a legal hold.
          const grp = roomOf(conv);
          for (const db of [cx.store.db, ...(grp?.members ?? []).map((m) => m.app.store.db)]) assertNotHeld(db);
          active.get(b)?.controller.abort();
          // Phase 66: deleting a group chat deletes it for every companion in it (and what each learned there, if asked).
          if (grp) {
            const forget = new URL(req.url ?? '/', 'http://x').searchParams.get('forget') === '1';
            let forgotten = 0;
            for (const m of grp.members) {
              if (forget && m.app.memory) forgotten += m.app.memory.deleteForConversation(m.convId);
              m.app.store.deleteConversation(m.convId);
              m.app.events?.publish({ type: 'memory', conversationId: m.convId });
            }
            rooms().remove(grp.room.id);
            return send(res, 200, { ok: true, forgotten });
          }
          // What she learned from it stays unless the owner asks her to forget it too.
          const forgotten = new URL(req.url ?? '/', 'http://x').searchParams.get('forget') === '1' && cx.memory ? cx.memory.deleteForConversation(b) : 0;
          pendOf(b).clear(b);
          // Phase 118: its goal stops and its repeats go with it.
          if (cx === app) {
            const g = app.goals?.standing(b);
            if (g) app.goals!.stop(g.id);
            for (const l of app.loops?.standing(b) ?? []) app.loops!.stop(l.id, 'owner', false);
            app.goals?.forget(b);
            app.loops?.forget(b);
            // Phase 119: its pickups go (either end), and the reminders set in it end.
            pickupsFor(app)?.forget(b);
            app.planner?.forgetMentionsOf(b);
          }
          cx.store.deleteConversation(b);
          neverIds.delete(b);
          // EC11: its shared links stop working.
          shares()?.revokeConversation(spaceId, cx.companionId ?? 'main', b);
          // Documents read once in it go too (kept ones stay in her library).
          cx.library?.deleteForConversation(b);
          // Phase 115 (BR1): the pictures and files that crossed a chat app in it go too.
          if (cx === app) forgetConversationFiles(app, b);
          app.uploads?.prune(app.store.imagesInUse());
          app.events?.publish({ type: 'memory', conversationId: b });
          return send(res, 200, { ok: true, forgotten });
        }
        if (c === 'memories' && method === 'GET') return send(res, 200, { count: cx.memory?.countForConversation(b) ?? 0 });
        // Phase 52: tokens and estimated cost of this conversation (the line under the chat).
        if (c === 'usage' && method === 'GET') {
          const u = cx.usage?.forConversation(b);
          return send(res, 200, u ? { ...u, line: usageLine(u) } : { calls: 0, line: '' });
        }
        if (c === 'remember' && method === 'POST') {
          if (!cx.memory) throw new HttpError(404, 'Memory is not available');
          if (active.has(b)) throw new HttpError(409, me('Sara is still working in this conversation.'), { errorKey: 'Sara is still working in this conversation.' });
          const r = await summarizeConversation(cx, cx.memory, b);
          if (r.error) throw new HttpError(502, 'Couldn\'t write the summary: {error}', { params: { error: r.error } });
          return send(res, 200, r);
        }
        if (c === 'stop' && method === 'POST') {
          const t = active.get(b);
          t?.controller.abort();
          // Phase 66: Stop in a group chat ends the whole round, from any member's copy.
          const roundStopped = isGroupChannel(conv.channel) && (rooms().stop(String(conv.channelKey)) || Boolean(householdRoomOf(conv, spaceId)?.stop()));
          return send(res, 200, { stopped: Boolean(t) || roundStopped });
        }
        if (c === 'messages' && method === 'POST' && isGroupChannel(conv.channel)) {
          requireDisclosure(req);
          const body = await readJson(req);
          // C24: photos work in group chats (each member sees them); documents not yet.
          if (Array.isArray(body.docs) && body.docs.length) throw new HttpError(400, 'Documents can’t be sent in group chats yet.');
          if (body.background === true) throw new HttpError(400, 'Group chats answer in the app only for now.');
          const typed = String(body.content ?? '').trim();
          const hasPhotos = Array.isArray(body.images) && body.images.length > 0;
          if (!typed && !hasPhotos) throw new HttpError(400, 'Message is empty');
          if (typed.length > 100_000) throw new HttpError(413, 'Message too long');
          return streamGroup(res, conv, typed || '(photo)', savePhotos(body.images), body.voice === true);
        }
        // C19 (T186): a voice room: the page finished speaking the newest reply, the next companion may start.
        if (c === 'spoken' && method === 'POST' && isGroupChannel(conv.channel)) return send(res, 200, { ok: voiceRooms.heard(String(conv.channelKey)) });
        if ((c === 'retry' || c === 'continue') && method === 'POST' && isGroupChannel(conv.channel)) throw new HttpError(400, 'Regenerate, edit and continue aren’t available in group chats yet.');
        // Phase 116 (BR2 §5.10): what waits while she works, and side questions.
        if (c === 'pending' && !parts[3] && method === 'GET') {
          const pd = pendOf(b);
          const steerAt = pd.live(b) ? (active.get(b)?.status === 'waiting' ? 'approval' : active.get(b)?.status === 'running' ? 'step' : 'next') : null;
          // Interrupt now: what she is stopping (the model call: at once; a tool that changes things: when it returns; a card: Allow or Deny first).
          const ph = pd.interrupting(b) && pd.live(b) ? pd.phase(b) : undefined;
          const interrupt = ph ? (steerAt === 'approval' || ph.kind === 'approval' ? { state: 'approval' } : ph.kind === 'tool' ? { state: 'tool', tool: ph.tool ?? '', summary: ph.summary ?? '', stoppable: ph.stoppable === true } : { state: 'interrupting' }) : pd.interrupting(b) && pd.live(b) ? { state: 'interrupting' } : null;
          return send(res, 200, { pending: pd.list(b), steerAt, detail: active.get(b)?.detail ?? '', interrupt });
        }
        // Interrupt now: "Stop the command" on the pill (the command's own cancel; only commands).
        if (c === 'pending' && parts[3] === 'stop-tool' && !parts[4] && method === 'POST') {
          if (!pendOf(b).stopTool(b)) throw new HttpError(404, 'No command is running now.');
          return send(res, 200, { ok: true });
        }
        if (c === 'pending' && parts[3] && !parts[4] && method === 'DELETE') {
          if (!pendOf(b).cancel(b, parts[3])) throw new HttpError(404, 'That message is no longer waiting.');
          return send(res, 200, { ok: true, pending: pendOf(b).list(b) });
        }
        if (c === 'pending' && parts[3] && parts[4] === 'interrupt' && !parts[5] && method === 'POST') {
          const it = pendOf(b).interrupt(b, parts[3]);
          if (!it) throw new HttpError(404, 'That message is no longer waiting.');
          return send(res, 200, { item: it, pending: pendOf(b).list(b) });
        }
        if (c === 'pending' && parts[3] && parts[4] === 'now' && method === 'POST') {
          const it = pendOf(b).promote(b, parts[3]);
          if (!it) throw new HttpError(404, 'That message is no longer waiting.');
          return send(res, 200, { item: it, pending: pendOf(b).list(b) });
        }
        if (c === 'btw' && !parts[3] && method === 'POST') {
          requireDisclosure(req);
          if (opts.demo) throw new HttpError(400, "Side questions aren't available in the demo.");
          const body = await readJson(req);
          const q = String(body.question ?? '').trim();
          if (!q) throw new HttpError(400, 'Ask your side question after /btw.');
          if (q.length > 4000) throw new HttpError(413, 'Message too long');
          const r = await answerAside(cx, conv, q, { owner: !conv.partner });
          if (!r.ok) throw new HttpError(r.status, r.key);
          return send(res, 200, { text: r.text, model: r.model, local: r.local, ...(r.crisis ? { crisis: true } : {}) });
        }
        // T77: Suggest my next message: one short guess after her last reply (src/next-ask.ts). Never sends anything.
        if (c === 'next-ask' && !parts[3] && method === 'POST') {
          requireDisclosure(req);
          if (opts.demo) return send(res, 200, { text: null, why: 'off' });
          return send(res, 200, await suggestNextAsk(cx, conv, { offRecord }));
        }
        if (c === 'messages' && method === 'POST') {
          requireDisclosure(req);
          // Photos are refused off the record and in the demo, so those never need the big limit.
          const body = await readJson(req, offRecord || opts.demo ? MAX_BODY : PHOTO_BODY);
          if (offRecord && Array.isArray(body.images) && body.images.length) throw new HttpError(400, "Photos can't be sent off the record (they would be saved).");
          const images = savePhotos(body.images);
          // Phase 44: documents uploaded to her library (or for this chat) just before sending.
          const docs = Array.isArray(body.docs)
            ? body.docs.slice(0, 10).flatMap((v) => {
                const d = app.library?.get(Number(v));
                return d && (d.keep || d.conversationId === b) ? [{ id: d.id, name: d.name, keep: d.keep }] : [];
              })
            : [];
          const content = String(body.content ?? '').trim() || (images.length ? '(photo)' : docs.length ? '(document)' : '');
          if (!content) throw new HttpError(400, 'Message is empty');
          if (content.length > 100_000) throw new HttpError(413, 'Message too long');
          demoTurnAllowed(req);
          // Feature 4: an outbox item (written offline) is stored once, however often it is sent.
          const clientKey = cleanClientKey(body.clientKey);
          // V5.6: the phone's own small model answered it while the server was away (needs the key).
          const offlineAnswer = cleanOfflineAnswer(body.offlineAnswer);
          if (offlineAnswer && !clientKey) throw new HttpError(400, 'That offline answer is not valid.');
          const keyHeld = clientKey ? outboxKeys.hold(`chat:${b}`, clientKey) : undefined;
          if (clientKey) {
            const sent = messageWithKey(cx.store.db, b, clientKey);
            if (sent !== undefined || !keyHeld) {
              keyHeld?.();
              if (sent === undefined) throw new HttpError(409, 'This message is already being sent.');
              return send(res, 200, { duplicate: true, messageId: sent });
            }
          }
          if (offlineAnswer && clientKey && offlineAnswerAllowed(cx, conv, { offRecord })) {
            try {
              return send(res, 200, { ok: true, offlineAnswer: true, ...storeOfflineAnswer(cx.store, b, content, clientKey, offlineAnswer) });
            } finally {
              keyHeld?.();
            }
          }
          let handedOff = false; // a background turn lets go of the key when it ends
          try {
            const keyOpts = clientKey ? { clientKey } : {};
            // EC14: a turn linked to an editor (ACP): her file and command tools run in the editor.
            // The owner's only; the policy can pin editors off. It shares like another app (G21).
            const editor = body.editor !== undefined ? cleanEditorLink(body.editor) : undefined;
            if (editor) {
              if (opts.member || cx.member || opts.demo) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
              if (!policy().editorsOn) throw policy().refusal('editors');
            }
            const editorOpts = editor ? { editor, externalApp: true } : {};
            // T173: photos and documents sent while a live call runs here reach the call too (src/live-files.ts).
            if ((images.length || docs.length) && cx === app && !offRecord && liveCall && !liveCall.ended && liveCall.conversationId === b) void passChatFilesToCall(app, liveCall, conv, images, docs.map((d) => d.id), content);
            // Phase 69: a classic video call: the newest camera picture goes with this message (in memory
            // only, never saved), unless the camera was paused by a safety block meanwhile.
            const blockedAt = cx.store.lastSafetyEventAt('minor_sexual_block', b)?.getTime();
            const frameBuf = body.liveFrame === true && !(blockedAt !== undefined && app.now().getTime() - blockedAt < SAFETY_PAUSE_MS) ? videos.take(b, app.now().getTime()) : undefined;
            const liveFrame = frameBuf ? { liveFrame: { image: { mime: 'image/jpeg', data: frameBuf.toString('base64') }, ask: body.liveFrameAsk === true } } : body.videoCall === true ? { videoCall: true } : {};
            // Phase 116 (BR2 §5.7): while she works, a client that sends `whileBusy` gets a 202 with the
            // waiting item (a steer for the owner and members, or a queued turn); older clients keep the 409.
            const pend = pendOf(b);
            if ((active.has(b) || pend.busy(b)) && (body.whileBusy === 'steer' || body.whileBusy === 'queue' || body.whileBusy === 'interrupt')) {
              const sender = conv.partner ? 'person' : opts.member ? 'member' : 'owner';
              const cfg = whileBusySettings(cx);
              const r = pend.add(b, { kind: body.whileBusy, content, sender, meta: { source: 'web', ...(images.length ? { images } : {}), ...(docs.length ? { docs } : {}) } }, undefined, { queueMax: cfg.queueMax });
              if (!r.ok) throw new HttpError(429, r.reason === 'steers' ? PENDING_LINES.steers : PENDING_LINES.full, { params: { max: cfg.queueMax } });
              return send(res, 202, { pending: { id: r.item.id, kind: r.item.kind, state: r.item.state }, waiting: r.waiting, items: pend.list(b) });
            }
            if (pend.busy(b) && !active.has(b)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
            // Phase 18: from a notification's Reply box or the share sheet, the phone doesn't wait.
            // The reply arrives like her other messages: as an event, so as a notification too.
            if (body.background === true) {
              if (active.has(b)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
              handedOff = true;
              const release = keyHeld;
              void runBackground(b, content, { ...(images.length ? { images } : {}), ...(docs.length ? { docs } : {}), ...keyOpts, ...(body.car === true ? { car: true } : {}), ...(body.talk === true ? { talk: true } : {}) }).finally(() => release?.());
              return send(res, 202, { ok: true });
            }
            return await streamChat(req, res, b, content, { ...(images.length ? { images } : {}), ...(docs.length ? { docs } : {}), ...liveFrame, ...editorOpts, ...keyOpts, ...(body.car === true ? { car: true } : {}), ...(body.talk === true ? { talk: true } : {}), ...planTurnOpts(body.plan, conv) });
          } finally {
            if (!handedOff) keyHeld?.();
          }
        }
        // Regenerate the last reply, or edit the last owner message and answer it again.
        if (c === 'retry' && method === 'POST') {
          requireDisclosure(req);
          if (active.has(b)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
          const body = await readJson(req);
          const lastUser = cx.store.messages(b).filter((m) => m.role === 'user').at(-1);
          if (!lastUser) throw new HttpError(400, 'There is no message to answer again.');
          const content = body.content !== undefined ? String(body.content) : lastUser.content;
          if (!content.trim()) throw new HttpError(400, 'Message is empty');
          if (content.length > 100_000) throw new HttpError(413, 'Message too long');
          // Photos stay with the message when it is regenerated or edited.
          const images = Array.isArray(lastUser.meta?.images) ? (lastUser.meta.images as string[]) : [];
          cx.store.deleteMessagesFrom(b, lastUser.id);
          return streamChat(req, res, b, content, images.length ? { images } : {});
        }
        // Continue a reply that was cut off (restart, error, stop) without a new message.
        if (c === 'continue' && method === 'POST') {
          requireDisclosure(req);
          const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
          const lastUser = cx.store.messages(b).filter((m) => m.role === 'user').at(-1);
          if (!lastUser) throw new HttpError(400, 'Nothing to continue.');
          // Phase 79: "Continue with N more" after a reply stopped at its budget: an explicit override
          // with exactly that amount, recorded on the reply that stopped and on the new run.
          if (body.budget !== undefined) {
            const more = cleanMore(body.budget);
            if (!more) throw new HttpError(400, 'Say how much more: tokens, steps, dollars or minutes.');
            if (active.has(b)) throw new HttpError(409, me('Sara is still working on this conversation. Wait for her or press Stop.'), { errorKey: 'Sara is still working on this conversation. Wait for her or press Stop.' });
            const stoppedAt = cx.store.messages(b).filter((m) => m.role === 'assistant' && m.id > lastUser.id).findLast((m) => (m.meta?.budget as { stage?: string } | undefined)?.stage === 'reached');
            if (!stoppedAt) throw new HttpError(400, 'The last reply didn\'t stop at its budget, so there is nothing to continue with more.');
            cx.store.updateMessageMeta(stoppedAt.id, { budget: { ...(stoppedAt.meta!.budget as object), continued: { more, at: app.now().toISOString() } } });
            // Phase 118 (PERSIST §4.7): a goal paused at this round's budget goes on with it; the check runs after.
            const goalOn = cx === app ? app.goals?.continuing(b) : undefined;
            if (goalOn) {
              await streamChat(req, res, b, lastUser.content, { resume: true, budgetMore: more, ...goalOn.opts }, goalOn.tap);
              await goalOn.finish();
              return;
            }
            return streamChat(req, res, b, lastUser.content, { resume: true, budgetMore: more });
          }
          return streamChat(req, res, b, lastUser.content, { resume: true });
        }
      }
    }

    throw new HttpError(404, 'Not found');
  }

  const server = createServer(async (req, res) => {
    aliasHeaders(req); // T128: x-noetrel-* is read as x-sara-*
    operations.track(req, res);
    const method = req.method ?? 'GET';
    // C15: a foreign Host straight to this computer (DNS rebinding) is not answered; a signed-in
    // device's connection is remembered so signing it out cuts it.
    if (!gate.hostOk(req)) return send(res, 421, { error: en('This server does not answer to that address. Add it under Settings → Devices and sign-in → Allowed addresses.') });
    if (req.url === '/api/events') res.once('close', gate.track(req, () => res.end()));
    // Over https, browsers are told to keep using https for this site (a year).
    if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      // Phase 49: app previews, authorised by the token in the address only (never the session
      // cookie), from the raw request target (not normalised). See src/preview.ts.
      const rawTarget = req.url ?? '/';
      if (rawTarget === '/preview' || rawTarget.startsWith('/preview/') || rawTarget.startsWith('/preview?')) {
        if (!app.previews || opts.demo) throw new HttpError(404, 'Not found');
        return await app.previews.handle(req, res, rawTarget);
      }
      // V3.1 My apps: kept apps, authorised by the token in the address only (src/my-apps.ts).
      if (rawTarget.startsWith('/myapp/')) {
        if (opts.demo) throw new HttpError(404, 'Not found');
        return await serveMyApp(app, req, res, rawTarget);
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      // Phase 57: other apps, with an API key: the OpenAI-compatible API and the MCP server.
      // Phase 71: a paused or leaving member's API keys stop working.
      if (opts.member && (url.pathname === '/v1' || url.pathname.startsWith('/v1/') || url.pathname === '/mcp' || url.pathname === '/mcp/') && opts.member.record()?.status !== 'active') throw new HttpError(403, 'This account is paused on this server.');
      // W3.2: kids never reach other apps' addresses (OpenAI-compatible /v1 and MCP /mcp).
      if (opts.member?.record()?.child && (url.pathname === '/v1' || url.pathname.startsWith('/v1/') || url.pathname === '/mcp' || url.pathname === '/mcp/')) throw new HttpError(403, 'A parent turned this off for you.');
      if (url.pathname === '/v1' || url.pathname.startsWith('/v1/')) {
        return await handleOpenAI(req, res, url.pathname, { app, auth, ...(opts.companions ? { companions: opts.companions } : {}), demo: Boolean(opts.demo), limiter: appLimiter });
      }
      // Phase 72: Alexa (signed by Amazon; checked in src/alexa.ts before anything is read).
      if (url.pathname === '/alexa' || url.pathname === '/alexa/') return await alexa.handle(req, res, { demo: Boolean(opts.demo) });
      // Phase 100 (STAPLES §8.2): A2A. The public card and /a2a/v1 exist only when the owner switched
      // "Let other agents reach her" on, never on the demo or in a household member's space.
      if (url.pathname === '/.well-known/agent-card.json' || url.pathname === '/a2a/v1' || url.pathname.startsWith('/a2a/')) {
        if (app.a2a && !opts.member && !opts.demo && (await app.a2a.handle(req, res, url.pathname))) return;
        await readRaw(req, 64 * 1024).catch(() => undefined);
        throw new HttpError(404, 'Not found');
      }
      // S9a (docs/MESSAGES.md): other linked servers deliver messages here, signed with the link's key.
      // Never on the demo or in a household member's space.
      if (url.pathname.startsWith('/msg/v1/support/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleSupportPeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/market/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleMarketPeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/repair/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleRepairPeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/sproj/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleSharedProjectPeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/carry/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleCarryPeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/ftime/')) {
        if (app.messages && !opts.member && !opts.demo) return await handleFriendTimePeer(ctx, req, res, url.pathname);
      }
      if (url.pathname.startsWith('/msg/v1/')) {
        if (app.messages && !opts.member && !opts.demo) return await app.messages.handlePeer(req, res, url.pathname);
        await readRaw(req, 64 * 1024).catch(() => undefined);
        return send(res, 404, { error: 'Not found' });
      }
      // Phase 102 (STAPLES §10.2): webhooks. The URL and the signature are the only keys: no cookie,
      // no session, no CSRF token ever counts here. Never on the demo or in a household member's space.
      if (url.pathname === '/hook' || url.pathname.startsWith('/hook/')) {
        const token = url.pathname.slice(6);
        if (app.hooks && !opts.member && !opts.demo && token && !token.includes('/')) return await app.hooks.receive(req, res, token, clientIp(req, opts.trustProxy));
        await readRaw(req, 256 * 1024).catch(() => undefined);
        return send(res, 404, { error: 'Not found' });
      }
      // R5 (docs/PHONE_CALLS.md): the phone provider's webhooks; its signature is the key. Never on the demo or in a member's space.
      if (url.pathname.startsWith('/tel/')) {
        if (!opts.member && !opts.demo) return await phoneWebhook(app, req, res, url.pathname, url.search);
        await readRaw(req, 64 * 1024).catch(() => undefined);
        return send(res, 404, { error: 'Not found' });
      }
      // EC3: Prometheus scrape endpoint (404 unless switched on; token or allowlisted address).
      if (url.pathname === '/metrics') return serveMetrics(req, res, { app, metrics: telemetry.metrics, operations, info, closed: Boolean(opts.demo || opts.member), ...(opts.trustProxy ? { trustProxy: opts.trustProxy } : {}) });
      if (url.pathname === '/mcp' || url.pathname === '/mcp/') {
        return await handleMcp(req, res, { app, auth, demo: Boolean(opts.demo), version: info.version, limiter: appLimiter, requestApproval });
      }
      // Phase 104: the move-in collector, plain source (the Move in page shows its SHA-256). Not on the demo.
      if (url.pathname === '/movein/sara-movein.py' && (method === 'GET' || method === 'HEAD') && !opts.demo) return serveCollector(res);
      if (url.pathname.startsWith('/movein/') && method === 'GET' && !opts.demo && !opts.member && serveMoveInFile(req, res, url.pathname)) return;
      // EC11: a shared conversation (read-only, no sign-in, never indexed).
      if (url.pathname.startsWith('/s/') && sharePublic(req, res, url.pathname)) return;
      if (/^\/(pp|fb|sp|ws)(\/|$)/.test(url.pathname) && (await projectPublic(req, res, url.pathname))) return;
      if (url.pathname.startsWith('/legacy/') && (await legacyPublic(req, res, url.pathname))) return;
      // R6: a public booking page (no sign-in; off unless its owner turned it on).
      if (url.pathname.startsWith('/book/') && (await bookingPublic(req, res, url.pathname))) return;
      if ((url.pathname === '/reception.js' || url.pathname.startsWith('/reception/')) && (await receptionPublic(req, res, url.pathname))) return;
      // V2.4: the private briefing podcast feed (no sign-in; its token is the key; off unless made).
      if (url.pathname.startsWith('/feed/briefing/') && method === 'GET' && !opts.demo && !opts.member && (await import('./briefing-audio.ts')).serveFeed(app, url.pathname, `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`, res)) return;
      if (url.pathname.startsWith('/api/')) {
        const parts = url.pathname.slice(5).split('/').filter(Boolean).map(safeDecode);
        // EC4: one audit row per sensitive change (who, what, where, outcome; field names, never values).
        // (an app's check-in every few minutes is not an action: only Update it is recorded)
        if (method !== 'GET' && method !== 'HEAD' && AUDITED.has(parts[0]) && !opts.demo && !(parts[0] === 'app-updates' && parts[1] === 'checkin')) res.once('finish', () => auditRequest(req, res, method, parts));
        await api(req, res, method, parts);
      } else if (method === 'GET' || method === 'HEAD') {
        await serveStatic(req, res, url.pathname);
      } else {
        throw new HttpError(405, 'Method not allowed');
      }
    } catch (err) {
      // Phase 71: a member's attempt to change the owner's keys (src/household.ts memberVault) is a 403.
      // EC17: a delete refused by a legal hold (our check or the database trigger) is a 409.
      const held = isLegalHold(err);
      // T189: a full disk is 507 with plain words (nothing was saved; it works again once there is space).
      const full = !held && !(err instanceof HttpError) && isDiskFull(err);
      const status = held ? 409 : err instanceof HttpError ? err.status : err instanceof HouseholdError ? err.status : full ? 507 : 500;
      if (status === 500) console.error(err);
      else if (full) console.warn(`${method} ${(req.url ?? '').split('?')[0].split('/').slice(0, 3).join('/')}: ${(err as Error).message}`);
      if (!res.headersSent) send(res, status, { error: held ? new LegalHoldError().message : full ? DISK_FULL_TEXT : status === 500 ? en('Internal error') : (err as Error).message, ...(held ? { legalHold: true } : {}), ...(full ? { diskFull: true } : {}), ...(err instanceof HttpError ? err.extra : err instanceof HouseholdError ? { ownerOnly: true } : {}) });
      else res.end();
    }
  });

  // Keep idle connections longer than Node's 5 s default: apps (SillyTavern, the API, MCP clients,
  // a reverse proxy) reuse a connection between messages, and a reuse racing the server's close
  // fails with "connection reset". 65 s is longer than common proxies' own idle limit.
  server.once('close', () => (operations.close(), telemetry.close()));
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  // Live voice calls: /api/live/<conversation id> upgrades to a WebSocket (src/routes/live.ts).
  // Phase 87: /api/hands is the hands channel (src/routes/hands.ts); everything else is a live call.
  const liveUpgrade = createLiveUpgrade(ctx);
  const handsUpgrade = createHandsUpgrade(ctx);
  server.on('upgrade', (req, socket, head) => {
    aliasHeaders(req);
    if (!gate.hostOk(req)) return void socket.destroy();
    socket.once('close', gate.track(req, () => socket.destroy()));
    const path = (req.url ?? '').split('?')[0];
    // T143: hot-reload sockets of a preview, authorised like its pages (src/preview.ts).
    if (path.startsWith('/preview/')) {
      if (!app.previews || opts.demo) return refuseUpgrade(socket, 404, 'Not Found');
      return void app.previews.handleUpgrade(req, socket, head, req.url ?? '/').catch(() => socket.destroy());
    }
    // T149: the Open Responses WebSocket transport (the /v1 rules: a paused member or a kid gets none).
    if (path === '/v1/responses') {
      if (opts.member && (opts.member.record()?.status !== 'active' || opts.member.record()?.child)) return refuseUpgrade(socket, 403, 'Forbidden');
      return responsesUpgrade(req, socket, head, { app, auth, ...(opts.companions ? { companions: opts.companions } : {}), demo: Boolean(opts.demo), limiter: appLimiter });
    }
    // R5: the phone provider's media stream (only while phone calls are set up and on).
    if (path === '/tel/twilio/stream') return phoneUpgrade(app, req, socket, head, Boolean(opts.member || opts.demo));
    (path === '/api/hands' ? handsUpgrade : liveUpgrade)(req, socket, head);
  });
  return server;
}
