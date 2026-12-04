// Sara web client (no build step).
import { Call, Mic, Speaker } from './voice.js';
import { RoomCall, speakerLine } from './room-call.js';
import { carAnswer, carCommand, carOn, initCarMode, setCar, touchCar } from './car-mode.js';
import { LiveCall } from './live.js';
import { VideoCallView } from './video-call.js';
import { CallApprovals } from './call-approvals.js';
import { parse as parseMd, plainLine, toDom } from './markdown.js';
import { PALETTE_RESETS, customAccent, paletteDefaultAccent } from './accent.js';
import { herPictureNow, pictureMotion } from './v4-picture.js';
import { adoptPresence, avatarConfig, configureAvatar, initAvatar, reloadVrm } from './avatar.js';
import { currentTap, voiceTap } from './voice-tap.js';
import { clearFaceFit, initAvatarSettings, readFaceFit } from './avatar-settings.js';
import { decodeMarks } from './viseme-track.js';
import { faceBroker, setIconTag } from './her-face.js';
import { aliveCard } from './alive-card.js';
import './companion-keys.js';
/** T62: her picture and the appearance set, kept per companion on this device (web/companion-keys.js). */
const look = globalThis.saraKeys;
import { Presence, setLookVersion } from './presence.js';
import { openLightbox } from './lightbox.js';
import { dialRows as dialRowsOf, refreshDials, soFarText } from './dials.js';
import { CLOUD_TAG, countWords, modelCounts } from './model-count.js';
import { deviceStateText } from './cu-device-state.js';
import { browserLang, currentIdentity, currentLang, locale, nameNow, savedLang, setIdentity, setLanguage, serverText, t, toLang, translateOnly } from './naming.js';
import { initDefaultLook, renderDefaultLook } from './default-look.js';
import { autoSave, initDialogs, markDirty, onSave, runSave, saved } from './dialogs.js';
import { isDocFile, loadLibrarySettings, openArchives, openLibrary, saveLibrarySettings, uploadDoc, waitRead } from './library.js';
import { loadPhotoFolder } from './photo-folder.js';
import { initRooms, loadRoomList, openRoom } from './rooms.js';
import { collectServers as collectDiscordServers, renderServers as renderDiscordServers } from './discord-servers.js';
import { collectGroups as collectTelegramGroups, renderGroups as renderTelegramGroups } from './telegram-groups.js';
import { initProjectMap, resetProjectMap } from './codemap.js';
import { tabFromHash as projectTabFromHash } from './project-tabs-core.js';
import { initWorkspaceView, loadCoAuthor } from './workspace-view.js';
// T207: the project home (the project page's Home tab), its dev log and time, From my projects (web/project-home.js).
import { fillFromMine as fillStarterMine, initProjectHome, loadProjectHomeSettings, makeFromMine as makeStarterFromMine } from './project-home.js';
// T208 F: people, status and ease for every project (web/project-ease.js).
import { initProjectEase as initPeEase, loadProjectEaseSettings as loadPeSettings, projectChatView as peChatView, projectEaseEvent as peEvent, projectHealthDot as peHealthDot } from './project-ease.js';
import { fillHostRows, initWorkspaceHost, loadWorkspaceHosts, runsOnWords, saveHostRows } from './workspace-host.js';
import { initSkills, loadSkills, skillApproval } from './skills.js';
import { initLearning, learnCard, loadLearning } from './learned-skills.js';
import { loadWhatsAppPage } from './whatsapp.js';
import { loadMatrixPage } from './matrix.js';
import { loadIMessagePage } from './imessage.js';
import { loadSlackPage } from './slack.js';
import { loadTeamsPage } from './teams.js';
import { initPlugins, loadPlugins, pluginAskLine, pluginNotice, pluginResultCard, pluginStepWords } from './plugins.js';
import { loadMcpDiscovery } from './addons-discovery.js';
import { loadPrograms, wirePrograms } from './prereqs.js';
import { loadIsolation, wireIsolation } from './isolation.js';
import { loadSignalPage } from './signal.js';
import { loadEmailPage } from './email.js';
import { loadMailAccounts } from './mail-accounts.js';
import { loadCompanionAccess } from './companion-access.js';
import { loadExclusivity } from './exclusivity.js';
import { loadBusinessDetails, saveBusinessDetails } from './business-details.js';
import { loadMyDetails, saveMyDetails } from './my-details.js';
import { loadWritingStyle } from './writing-style.js';
import { initComesAcross, loadComesAcross } from './comes-across.js';
import { loadBrowserExt } from './browser-ext.js';
import { loadSso } from './sso-settings.js';
import { paintSsoLogin, ssoAfterLogout, ssoReturn } from './sso-signin.js';
import { initMarket, loadMarket } from './market.js';
import { dateCard, initFacts, loadFacts } from './facts.js';
import { renderTelegramSetup } from './telegram-setup.js';
import { initAgents, loadAgents } from './agents.js';
import { hookNotice, initHooks, loadHooks } from './hooks.js';
import { initEventTriggers, loadEventTriggers } from './event-triggers.js';
import { initAutomations, loadAutomations, renderAutomationsTile, wireAutomationsForm } from './automations.js';
import { initErrands, loadErrands, openErrands, renderErrandsTile, renderPlannerErrands } from './errands.js';
import { initWaiting, loadWaiting, openWaiting } from './waiting.js';
import { initGoals, loadGoals, openGoals, renderGoalsTile } from './long-goals.js';
import { initStudy, loadStudyPrefs, openStudy, renderStudyTile } from './study.js';
import { initGiftPrefs, loadGiftPrefs } from './gifts.js';
import { initScan, openScan } from './scan.js';
import { initJournal, openJournal } from './journal.js';
import { initRecords, openRecords } from './records.js';
import { drawDiagrams as drawMdDiagrams } from './diagrams.js';
import { initMyApps, openMyApps } from './my-apps.js';
import { initBriefingAudio, loadBriefingAudio } from './briefing-audio.js';
import { initMediaStudio, loadMediaSettings } from './media-studio.js';
import { loadMeetingPrefs, openMeetingsView, renderMeetingsTile } from './meetings.js';
import { initTrips, loadTrips, openTrips, renderTripsTile } from './trips.js';
import { initMoney, openMoney } from './money.js';
import { initBizPack, openBizPack } from './bizpack.js';
import { initDesk as initWorkDesk, openDesk as openWorkDesk } from './desk.js';
import { initHouse as initHouseDash, openHouse as openHouseDash } from './house.js';
import { initHealth, loadHealthSettings, openHealth } from './health.js';
import { openSimpleHome } from './simple-home.js'; // V5.4
import { initPhoneCalls, loadPhoneCalls } from './phone-calls.js';
import { initNtfy, loadNtfy } from './ntfy.js';
import { initTickers, startTickers } from './tickers.js';
import { dayFlowEvent, dayFlowQuiet, initDayFlow, loadDayFlowSettings, openCapture as openDayCapture, openDnd as openDayDnd, openFocus as openDayFocus, openPlan as openDayPlan, openWrap as openDayWrap, renderDayTile } from './day-flow.js';
import { initTickerSettings, loadTickerSettings } from './ticker-settings.js';
import { initFamily, loadFamily, loadPlanSettings, openFamily, renderFamilyTile } from './family.js';
import { initMessages, messagesChanged, messagesReconnected, openMessages, refreshMessagesBadge } from './messages.js';
import { initInboxHelper, loadInboxHelper, renderInboxTile } from './inbox-helper.js';
import { initWorkApps, loadWorkApps } from './workapps.js';
import { alwaysAllowButton, serverPolicyRows } from './tool-policy.js';
import { onPcRunEvent } from './pc-run-card.js';
import { initHandsFree, onHandsFreeEvent, refreshHandsFree } from './handsfree.js';
import { initAlwaysAllow, refreshAlwaysAllow } from './always-allow.js';
import { initPcRunSettings, renderPcRunPrefs } from './pc-run-settings.js';
import { initPcFilesSettings, renderPcFilesPrefs } from './pc-files-settings.js';
import { initMoveIn, loadMoveIn, moveInEvent } from './movein.js';
import { boardEvent, initBoard, openCardOnBoard, plannerView, rememberView } from './board.js';
import { checkPrompts as checkDevicePrompts, initDeviceApproval, loadDeviceApproval, waitForApproval, waitOnSignIn } from './device-approval.js';
import { agendaEvent, agendaNotice, agendaWhy, initAgenda, loadAgenda, openHerPlans, renderPlansTile } from './agenda.js';
import { initPeople, peopleEvent, peopleOnOpen, peopleShowAttention, showPerson } from './people.js';
import { renderPeopleDueTile } from './people-ties.js';
import { initOtherApps, keyUse, loadOtherApps } from './other-apps.js';
import { initMcpCatalog, loadMcpCatalog } from './mcp-catalog.js';
import { initAlexa, loadAlexa } from './alexa.js';
import { focusSshServer, initSsh, loadSsh } from './ssh.js';
import { initSpotify, loadSpotify } from './spotify.js';
import { mcpSignInReturn, mcpSignInRow } from './mcp-signin.js';
import { initPresence, loadPresence } from './home-presence.js';
import { initBring } from './bring.js';
import { initCards } from './cards.js';
import { docCard, madeItem } from './doc-card.js';
// T90: pictures and videos in the message itself; documents in the viewer beside the chat.
import { downloadUrl, inlineUrl, mediaKind, mediaRow } from './media-inline.js';
import { autoOpenOn, canView, canViewWs, initDocViewer, openViewer, viewerSwitched } from './doc-viewer.js';
import { initDrop } from './drop.js';
import { addSaveButtons, autoSaveMade, fillSaveSettings } from './save-to-pc.js';
import { initImport, loadImport } from './import.js';
import { initLocalModels, loadLocalModels, setPrivateBadge } from './local-models.js';
import { loadFreeModels } from './free-models.js';
import { faceUrl, groupStrip, groupTag, initGroups, isGroup, openGroupDialog, showGroupButton, speakerHeader, speakingNow } from './group.js';
import { appLink, inPhoneApp, phoneKind } from './pair-link.js';
import { turnReuse } from './turn-reuse.js';
import { byActivity, homeOf, recentOf, showRecent } from './conv-order.js';
import { DEVICES_PAGE, devicesPath } from './devices-path.js';
import { checkRecoveryNotice, initRecovery, loadRecoverySettings, paintLoginWhy, paintTodayNudge, recoverFromLink } from './token-recovery.js';
import { initReach, reachLine, renderPhoneConnect } from './reach.js';
import { renderTailscale, tailscaleFact, tsPageFor } from './tailscale.js';
// T207 item 25: the to-do sync pages (Todoist, Notion, Obsidian, Linear).
import { renderTodoSync as renderTodoSyncPage, todoSyncFacts as todoSyncTileFacts, SYNC_PAGES as TODO_SYNC_PAGES } from './todo-sync.js';
// T207: the four to-do sync pages (a function, so the settings code reads it without the map).
const isTodoSyncPage = (page) => Object.hasOwn(TODO_SYNC_PAGES, page);
import { STORY_RANGE_KEY, storyRange } from './story-range.js';
import { initLane, loadLane } from './memory-lane.js';
import { addToMomentsButton, initMoments, loadMoments, openMoments, renderTodayMoments, renderTodayPhotos } from './moments.js';
import { closeToday, drawSkeleton, initToday, reloadParts, renderToday, showToday, todayData, todayOpen, todayPartChanged } from './today.js';
import { editing as todayEditing, initTodayLayout, layoutPrefs, openSheet as openTodayCustomise, saveCollapsed as saveTodayCollapsed, savePrefs, setPrefs as setTodayPrefs, tileMenu, tileTitle } from './today-layout.js';
import { initBottomBar } from './bottom-bar.js';
import { startsOnToday } from './start-view.js';
import { DISMISS_KEY, SEEN_KEY, reloadNow, shouldCheck, shouldRemind, updatedNote, updatesShown, updateTone, versionChanged } from './update-check.js';
import { initHousehold, joinFromLink, loadAccount, loadHousehold, showPaused } from './household.js';
import { compactNotice, dimFolded, initLean, loadLean, paintSheet } from './lean.js';
import { initPersist, loadPersistSettings, loadRepeats, openGoalCard, openLoopCard, persistEvent, persistMessage, persistOpen, savePersistSettings } from './persist.js';
import { initRoutines, loadRoutines, openRoutinesAt, setRoutinesOpener, todayRoutineCards } from './routines.js';
import { initWatches, watchNotice } from './watches.js';
import { initShipping, loadShippingSettings, shipNotice } from './shipping.js';
// T208 A: Shape it, the intent cards, Start a project, the Today tile and its settings (web/intent.js).
import { initIntent as intentInit, intentNotice as intentNoticeCard, loadIntentSettings as intentLoadSettings, openStartProject as intentOpenStart, renderIntentTile as intentRenderTile } from './intent.js';
import { initDataSources, liveWatchNotice, loadDataSources, renderWatchingTile, saveDataSources } from './data-sources.js';
import { initStocks, renderStocksTile } from './stocks.js';
import { crewNotice, initCrews, loadCrews } from './crews.js';
import { initTeamRuns, loadTeamRuns, onTeamRunEvent, teamRunNotice } from './team-runs.js';
import { initWorkers, loadWorkers } from './workers.js';
import { initMemoryTidy, loadMemoryTidy, memoryTidyNotice } from './memory-tidy.js';
import { initWorkingStyle, loadWorkingStyle } from './working-style.js';
import { initMyDay, loadMyDay } from './my-day.js';
import { helperEvent, initPhoneHelper, loadPhoneHelper } from './phone-helper.js';
import { initReadTogether, readTogetherPointed, readTogetherSwitched } from './read-together.js';
import { initSafetyCheck, loadSafetyCheck, todaySafetyLine } from './safety-check.js';
import { initGovernance } from './governance.js';
import { initSharing, openShare } from './sharing.js';
import { initSelfCode } from './self-code.js';
import { initLegacy, loadLegacy } from './legacy.js'; // V5.3
import { initDashboard, loadDashboard } from './dashboard.js';
import { initOffline, offlineHint, offlineSawChat, offlineSawList, offlineSignOut, showOfflineSettings } from './offline-hook.js';
import { offlineAnswerChip } from './offline-answer.js';
import { initDataRights } from './data-rights.js';
import { initMemberTools } from './member-tools.js';
import { initShortcutsPage, renderInstallGuide } from './shortcuts-page.js';
import { initWearPage, loadWearPage } from './wear-page.js';
import { applyBadge, isStandalone, pushPossible } from './ios-web.js';
import { initWorkProfile } from './work-profile.js';
import { initUsageReport } from './usage-report.js';
import { initSpend, priceText, refreshSaverBadge, spendLines } from './spend.js';
import { initCostAutopilot } from './cost-autopilot.js';
import { initModelTests, modelTestsRoutes, modelTestsSettings, onModelTestsEvent } from './model-tests.js';
import { initModelCheckup, openCheckup } from './model-checkup.js';
import { initTrustReport } from './trust-report.js';
import { checksCard, checksChip, initRefs, loadPreciseSettings, refChipsSent, savePreciseSettings } from './refs.js';
import { OWN_PAGES, paintOwnChoices } from './own-choices.js';
import { askAside, guardLine, initBusy, refreshPending, renderPending, sayingFold, sendBusy, setBusy, setBusyDefault, steerBubble, typedBusy } from './busy.js';
import { initNav, placeRail, relabelNav, setMore, setPlaceSources } from './nav.js';
// T209 D: + New's menu and the Simple or Expert switch (web/main-nav.js, web/ui-level.js).
import { initMainNav, relabelMainNav } from './main-nav.js';
import { getLevel as uiLevelNow, initLevel as initUiLevel, setLevel as setUiLevel } from './ui-level.js';
import { initGetMore, initStore, loadGetMore, loadStorePrivacy } from './store.js';
import { decorateCompanionRows, initPacks } from './packs.js';
import { loadWakePage, renderStreamInstall, renderVoiceInstall, wakeEvent } from './wake.js';
import { initTalk, startTalk, syncTalkButton, talkEvent, talkOn, talkWake } from './talk.js';
import { initInterpreter, loadInterpreter } from './interpreter.js';
import { hubHash, initHub, loadPrivacy, openReport as openHubReport, reportThisButton } from './hub.js';
import { loadLedger } from './privacy-ledger.js';
import { initOwnerChecks, openTryThese } from './owner-checks.js';
import { initWhatsNew, openWhatsNew } from './whats-new.js';
import { createQueue, normPath, overlayCount, starterChips, todayAction } from './first-run.js';
import { emptyState, initTidy, overflowMenu } from './tidy.js';
import { howtoBlock, howtoForStep, loadHowto, mountViewHowtos, showMe } from './howto.js';
import { initHelpFind } from './help-find.js';
import { rankElsewhere } from './settings-search.js';
import { everydayMatches } from './everyday-words.js';
import { initSlash, loadSlash, slashCommands } from './slash.js';
import { NEXT_HIDDEN_KEY, nextSteps } from './next-steps.js';
import { markTried, triedSet, tryCards } from './try-cards.js';
import { choices } from './kit.js';
import { addStep, finishStep, hasSteps, memoryStep, pluginStep, progressStep, progressWords, recallStep, runLink, runStep, savedStep, setBudget, skillStep, stepLine, waitStep } from './steps.js';
import { budgetCard, budgetMeter, fillBudgetSelect, overrideNote } from './budget-view.js';
import { loadLearnBudget, saveLearnBudget } from './learn.js';
import { sandboxButtons, sandboxFirstNote, sandboxFlag, sandboxSection, teamSandboxRow } from './sandbox-view.js';
import { advisoryFlag, advisorySection, initFindings, openFindings, openRedTeam, redteamFlag, redteamGateSection, refreshFindings, securityCard, threatCard } from './findings-view.js';
import { openRunView } from './run-view.js';
import { recallChip, recallKindWords } from './recall-view.js';
import { initAsk, openAsk } from './ask-everything.js';
import { initWhen, loadWhenList, loadWhenSettings, saveWhenSettings, whenChip, whenFor } from './recall-when.js';
import { initSessionContinuity, loadSessionContinuitySettings, saveSessionContinuitySettings, loadConversationContinuity } from './session-continuity.js';
import { addToSceneAction, canonChip, initScenes, lineCanonChip, loadSceneSettings, renderSceneChip, saveSceneSettings } from './scenes.js';
import { initPickup, loadPickupSettings, pickupAfterReply, pickupNotice, pickupOpen, savePickupSettings } from './pickup.js';
import { continueOpen, initContinueHere, loadContinueSettings } from './continue-here.js';
import { initEvals, onEvalEvent, openEvals } from './evals-view.js';
import { renderCard, renderCards, setWorkspaceOpener } from './result-cards.js';
import { gmailApproval, gmailQuestion } from './gmail-view.js';
import { npmApproval, npmQuestion } from './npm-view.js';
import { initLook, setContextRing, setLookBusy } from './look.js';
import { closePanel, initHerPanel, openPanel, panelConv, panelFace, panelJobs, panelMessages, panelMood, panelNow, panelOpen, togglePanel } from './her-panel.js';
import { initCommandBar, openCommandBar, score as cmdScore } from './command-bar.js';
import { initV4, v4Kick } from './v4.js';
import { quotaKick, renderQuotaChoices } from './quota.js';
import { initMotion } from './v4-motion.js';
import { followTracker, glassPlan, nearBottom, paced, streamBlocks, streamFrame, watchModal } from './smooth.js';
import { icon, paintIcons, setIcon, TOOL_ICONS } from './icons.js';
import { byRoom, chains, cursorOf, groupKeyOf, mergePage, PAGE_KEY, PAGE_STEP, pageOf, pageSize } from './session-list.js';
import { createRecovery } from './recovery.js';
import { createOperations } from './operations.js';
import { createMonitoring } from './monitoring.js';
import { createSecretSources } from './secret-sources.js';
import { createReadiness } from './readiness.js';
import { createRestoreTest } from './restore-test.js';
import { renderProjectCheckpoint } from './project-checkpoints.js';
import { renderProjectLessons as renderProjectLessonsK } from './project-lessons.js';
import { projectNowOpen } from './project-now.js';
import { initSaveChip, initTocSpy } from './settings-look.js';
import { buildServices, tileCaption, tileMark } from './settings-services.js';
import { drawWhere } from './where-text.js';
import { loadHomeVoice, wireHomeVoice } from './home-voice.js';
import { buildOverview } from './settings-overview.js';
import { buildSettingsHome, buildSettingsNav, clearSettingsSearch, initSettingsNav, matchSettings, OLD_TABS, openGroupOf, paintCrumbs, paintElsewhere, paintSettingsResults, restoreSettingsOrder, setGroupOpen, settingsOrderOf, settingsPages } from './settings-nav.js';
import { closeOpenDialogs, initTours, offerFirstTour, queueTourOffer, runTour, tourFromHash } from './tours.js';
import { initGetStarted, paintToday as paintGetStarted, paintSettingsCard as paintGuideCard } from './get-started.js';
import { sharedEvents } from './shared-events.js';
import { initSidebar } from './sidebar.js';
import { initSetupWizard, openModelSetup, openSetup } from './setup-wizard.js';
import { paintEasyStart, stopEasyStart } from './easy-start.js';
import { failedReplyText, slowBubble, troubleBubble } from './trouble.js';
import { ring as progressRing, share as shareOf } from './viz.js';
import { durationWords, turnHeads } from './turn-meta.js';
// V4b (docs/ops/V4_DESIGN.md): her presence orb and the live run timeline.
import { initOrbs, orbMount, orbSignal } from './orb.js';
import { runApproval, runEvidence, runLatest, runTimeline, setRunUser } from './run-timeline.js';
import { planCommand, planGoRow, planSlash, runPlan } from './work-plan.js';
import { initMemoryMap } from './memory-map.js';
import { choiceCard } from './choice-card.js';
import { initRepair, loadRepair, saveRepair } from './repair.js';
import { loadTimeline } from './timeline.js';
import { initFixIssue, loadFixIssue } from './fix-issue.js';
import { initSharedProjects, loadSharedSettings, renderProjectShare, sharedChanged } from './shared-projects.js';
import { installPhoneSave } from './phone-save.js';
import { fillScreen, initScreen } from './screen-companion.js';
import { adoptAccess, currentAccess, initA11y } from './a11y-mode.js';
import { secondOpinionButton, secondOpinionOffer } from './second-opinion.js';
import { nudgeLine } from './nudges.js';
import { dayTimeHint, herWeekCard, initHerWeek, loadHerWeek } from './her-week.js';
import { initChatModel } from './chat-model.js';
import { initChatThink } from './chat-think.js';
import { fitHeight, keepFitted } from './composer-size.js';
import { keepFocusOnTap } from './tap-keep.js';
import { dateChip } from './date-chip.js';
import { initHerTabs, syncYouTwo } from './her-tabs.js';
import { basePlaceholder, initNextAsk, setBasePlaceholder, touchFirst } from './next-ask.js';
import { enterSend, enterSendsOn, setEnterSends } from './enter-send.js';
import { PAUSE, partBreaks, startPause, TYPING_KEY, typingOn } from './human-typing.js';
import { Drafts, busy, extraShortcut, menuKeys, msgWhen } from './paper-cuts.js';
import { viewMap } from './features.js';
// T207 (D, keeping track): habits, Read later, any day, what's next, next week's top three (names prefixed: no clashes).
import { initHabits as initHabitsPage, openHabits as openHabitsPage, renderHabitsTile as renderHabitsTodayTile } from './habits.js';
import { initReadLater as initReadLaterPage, offerFromShare as offerLaterFromShare, openLater as openLaterPage, renderLaterTile as renderLaterTodayTile } from './read-later.js';
import { initDayRecall as initDayRecallView, openDayRecall as openDayRecallView } from './day-recall.js';
import { initWhatsNext as initWhatsNextButton, paintWhatsNext as paintWhatsNextCard } from './whats-next.js';
import { initWeekPlan as initWeekPlanStep, weekPlanCard as weekPlanChatCard } from './week-plan.js';
import { initKeyList as initKeyListHelp } from './key-list.js';
import { initDensityToggles as initDevDensity } from './density-toggle.js';
import { initGpuConnect as initGpuHostCard, loadGpuSettings as loadGpuHostPage, gpuStripRows as gpuQueueStripRows, gpuEvent as gpuQueueEvent } from './gpu-connect.js';
// T212 K: Runs and approvals (P4, P7), cost on picks (P1), When the internet drops (P8), My tests (P6). Names prefixed.
import { initRuns as initRunsPlaceK, openRuns as openRunsPlaceK, runsEvent as runsPlaceEventK } from './runhub.js';
import { initPlatformPlus as initPlatformPlusK, loadMyTestsPage as loadMyTestsPageK, loadOfflinePage as loadOfflinePageK, pickCostText as pickCostTextK } from './platform-plus.js';
import { loadDevLoopSettings as loadDevLoopLimits } from './dev-loop.js'; // T212 group A
import { loadLangSettings as loadLangLimitsPage } from './langs.js'; // T212 group G
// T166: the Calendar's module once it has loaded (see loadCalendar).
let calendarMod = null;
let calendarLoad = null;
/** Phase 113: web/hub.js is wired (after the first sign-in). */
let getStartedReady = false;
let hubReady = false;
// Phase 114 (PL1b, F2): one first-run queue: the check-in notice, the hub's notice and the tour offer
// each wait until nothing else covers the page (web/first-run.js).
// While the wizard is about to open (it loads a moment first) the queue holds too.
const firstRun = createQueue({ doc: document, busy: () => Boolean(state.setupPending) || overlayCount(document) > 0 });
/** Phase 71: a household member (their own space; owner-only pages and loaders are left out). */
const isMember = () => document.body.classList.contains('member');
const $ = (sel) => document.querySelector(sel);

// 2.8: the chrome's line icons (web/icons.js) go in before anything reads or moves those buttons, and the
// aurora behind the app rests while nobody can see it (a hidden tab).
paintIcons(document);
const markHidden = () => document.documentElement.classList.toggle('page-hidden', document.visibilityState === 'hidden');
document.addEventListener('visibilitychange', markHidden);
markHidden();

const state = {
  conversations: [],
  currentId: null,
  providers: { presets: [], providers: [], defaultProviderId: null, defaultModel: null },
  streaming: null,
};

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  }).catch((err) => {
    // Feature 4: no server answered: the offline check runs now (web/offline-hook.js).
    if (err?.name !== 'AbortError') offlineHint();
    throw err;
  });
  if (opts.raw) return res;
  const data = await res.json().catch(() => ({}));
  // C15: a sensitive action from a remote device: wait for the owner's OK elsewhere, then once more.
  if (res.status === 428 && data.approval && !opts.approvalRetry && (await waitForApproval(data.approval))) return api(path, { ...opts, approvalRetry: true });
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { data, status: res.status });
  return data;
}

// Phase 24: WebAuthn needs bytes; the server speaks base64url.
const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)),
};
const passkeysWork = () => Boolean(window.PublicKeyCredential) && window.isSecureContext && !navigator.userAgent.includes('SaraPhone/');

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  // wintop: the app view's status strip is another colour at the top than the sign-in page.
  sayShellTheme();
}

// ---------- boot ----------
// The access QR (just the server address) opens this sign-in page on a phone: offer Sara's app
// first, with this server filled in (pair-link.js). Inside the phone app: point to the code page.
function offerPhoneApp(session) {
  const ua = navigator.userAgent;
  let gaveUp = false; // Android's fallback page said the app isn't installed (this tab only)
  try {
    gaveUp = sessionStorage.getItem('sara.noApp') === '1';
  } catch {
    /* private mode */
  }
  // iPhone: no app button until the app is in the App Store (IOS_APP_URL in pair-link.js).
  const kind = session.demo || gaveUp ? null : phoneKind(ua, navigator.maxTouchPoints);
  const link = kind ? appLink(kind, location.origin) : null;
  $('#login-app-block').hidden = !link;
  if (link) {
    $('#login-app').href = link;
    $('#login-app-note').textContent = t('The app opens with this server filled in; sign it in there with a code from {path}.', { path: devicesPath(t) });
  }
  // Y1: every device gets the way in with a code (it showed on phones only, so on a new computer the
  // sign-in page offered nothing but the owner token).
  $('#login-paircode').hidden = Boolean(session.demo);
}
let langReady;
async function boot() {
  // Phase 53: the page speaks the last language used on this device until the owner's pick is known.
  langReady ??= setLanguage(savedLang());
  await langReady;
  const session = await api('/session');
  $('#disclosure-text').textContent = session.disclosure;
  // Demo server (Phase 16): try it without signing in; demo-only parts of the app are hidden.
  document.body.classList.toggle('demo', Boolean(session.demo));
  $('#demo-start').hidden = $('#demo-note').hidden = !session.demo;
  $('#login-help').hidden = Boolean(session.demo);
  $('#demo-bar').hidden = !session.demo;
  $('#login-passkey').hidden = !(session.passkeys && passkeysWork());
  // V0.8: OpenID Connect sign-in (button, and the return from the provider).
  paintSsoLogin(session);
  if (/[?&]sso(-test)?=/.test(location.search)) {
    const back = await ssoReturn({ waitOnSignIn });
    if (back === 'stop') return;
    if (back === 'again') return boot();
  }
  if (session.demo) $('#login-intro').textContent = t('Have a sign-in token (for example for app review)? Enter it here. Or just try the demo.');
  if (!session.authenticated && session.demo && /[?&]demo=1/.test(location.search)) {
    await api('/demo/start', { method: 'POST', body: {} }).catch(() => {});
    history.replaceState(null, '', '/');
    return boot();
  }
  if (!session.authenticated) {
    // 3.49.1: why this device was signed out (30 days without use, or signed out under Devices).
    const why = $('#login-why');
    if (why) {
      why.textContent = session.signedOut === 'idle' ? t('You were signed out because this device was not used for 30 days. Sign in again to continue.') : session.signedOut === 'removed' ? t('This device was signed out (under Devices and sign-in, or when the owner token was reset). Sign in again to continue.') : '';
      why.hidden = !why.textContent;
      // T70 (F11): the way back in when the token is not at hand.
      paintLoginWhy(session.signedOut);
    }
    $('#login-lost').hidden = Boolean(session.demo);
    // T70: opened from the recovery email's link (#recover=…, taken out of the address at once).
    if (!session.demo) recoverFromLink();
    offerPhoneApp(session);
    showClaim(session.claim);
    // Phase 71: joining a household with an invite (not on the demo server).
    $('#join-open').hidden = Boolean(session.demo);
    if (!session.demo) joinFromLink();
    return show('login');
  }
  // T70: a recovery link opened on a device that is still signed in is not needed here (it stays unused).
  if (location.hash.startsWith('#recover=')) history.replaceState(null, '', '/');
  // Phase 71: the owner, or a household member in their own space.
  document.body.classList.toggle('member', session.role === 'member');
  setRunUser(session.role === 'member' ? `m${session.member?.id ?? ''}` : 'owner');
  buildSettingsNav(); // the nav was built before we knew who signed in: owner or member pages
  // C15: a device waiting for approval right now gets its prompt here.
  if (session.role === 'owner') void checkDevicePrompts();
  if (session.role === 'member' && session.member?.status !== 'active') return showPaused(session.member);
  const langChanged = await applyLanguage(session.language, session.appLanguage);
  // T126: not named yet: no default name anywhere (the tab title shows the product).
  setIdentity(session.needsName ? { ...session.identity, name: '' } : session.identity);
  // Phase 68: the apps name this server after her (until renamed) and show the server switcher.
  if (!session.needsName) void serversSignedIn(session.identity?.name);
  // Phase 67: the header shows when nothing may leave this computer.
  setPrivateBadge(Boolean(session.privateLocal));
  void loadCompanions();
  if (!session.disclosureAccepted) {
    // The AI notice is written by the server in the owner's language: fetch it again if that just changed.
    if (langChanged) $('#disclosure-text').textContent = (await api('/session').catch(() => session)).disclosure;
    return show('disclosure');
  }
  // T126: a new install's owner names her before anything else (src/name-first.ts).
  if (session.needsName) {
    show('naming');
    return void $('#naming-name').focus();
  }
  show('main');
  // Phone apps: the owner is signed in, so the app can save its widget sign-in and set up
  // notifications (iPhone).
  window.SaraPhone?.ready?.();
  // 2.18: "Sara was updated to X", the on-open update check and the version watch (web/update-check.js).
  initUpdates(session);
  startEvents();
  // T70 (F11): this device was signed in when the owner token was reset from the sign-in page.
  if (!session.demo) void checkRecoveryNotice();
  // Feature 4: this device's copy of the recent chats and notes, and the outbox (web/offline-hook.js).
  void initOffline({ session, t, current: () => state.currentId, onBack: () => void backFromOffline(), open: (id) => (state.currentId = id) });
  // W5.4: a kid's own bar (time left, ask for more time, transcript notice), web/kid-mode.js.
  // T130: the tickers that are on (none by default; never on the demo).
  if (!session.demo) void startTickers();
  // T209 D: Simple or Expert for the whole app (the owner's, from the server; a member's own stays on the device).
  void initUiLevel({ api, member: isMember });
  if (session.member?.child) void import('./kid-mode.js').then((m) => m.initKidBar({ api }), () => {});
  // EC24: a helper prompt that was asked before this page opened shows now (owner only).
  if (session.role === 'owner') void loadPhoneHelper();
  void api('/settings').then((s) => {
    applyAdminHelp(s.admin);
    // T93: which of her unmatched claims the chat shows (Settings → Check her edits).
    state.claimNotices = s.precise?.checks?.claims ?? 'clear';
    // V1: a device that never chose starts from "Use on all my devices"; otherwise the one-time notice.
    if (!adoptAppearance(s.appearance)) offerV1Notice(state.conversations.length > 0 || look.get('sara.theme') !== null);
  }, () => {});
  // Phase 116: what a message does while she works (Settings → You → While she's working).
  if (!session.demo) void api('/chats/while-busy').then((v) => setBusyDefault(v.settings.whileBusy), () => {});
  await Promise.all([loadConversations(), loadProviders()]);
  // 2.7.1: Today first, unless a link says where to go (web/start-view.js). Read before the
  // conversation link below is taken out of the address.
  const onToday = startsOnToday({ hash: location.hash, answering: Boolean(sessionStorage.getItem('sara.answer')), wizard: sessionStorage.getItem('sara.openWizard') === '1', demo: Boolean(session.demo) });
  // Opened from a notification: /#c=<conversation id>.
  const fromLink = /#c=([\w-]+)/.exec(location.hash)?.[1];
  // N5b: Share to Sara: the ready message and the files already in her library.
  const shared = fromLink ? sharedDraft(location.hash) : null;
  const talkLink = location.hash === '#talk';
  if (fromLink) history.replaceState(null, '', '/');
  if (talkLink) history.replaceState(null, '', '/');
  if (talkLink) setTimeout(() => !$('#mic').hidden && !voice.mic.recording && $('#mic').click(), 800);
  if (fromLink && (await openElsewhere(fromLink))) return;
  const first = state.conversations.find((c) => c.id === fromLink) ?? state.conversations.find((c) => !c.archivedAt) ?? state.conversations.find((c) => !String(c.channel ?? '').startsWith('import-'));
  if (first) await openConversation(first.id);
  else {
    $('#chat-title').textContent = t('Sara');
    renderMessages([]);
  }
  // The last conversation stays open underneath: Chat is one tap away.
  if (onToday) void openToday();
  if (first && shared) void applySharedDraft(shared);
  if (session.adultAsk) $('#adult-ask').showModal();
  // X2: the tool names load while /setup is asked, not after it (one round trip less before the first chips).
  const toolNamesReady = Promise.race([loadToolNames(), new Promise((r) => setTimeout(r, 1500))]); // E7: the empty chat's try chips
  const setup = await api('/setup').catch(() => ({ done: true }));
  state.usePath = normPath(setup.usePath);
  // 3.3.0 (ezplain): plain words on the main screens unless she is set up for coding only.
  document.documentElement.dataset.usePath = state.usePath;
  // T54: the companion side is off: its parts of the screen are hidden (web/v4.css).
  document.documentElement.dataset.companion = setup.companionOff ? 'off' : 'on';
  if (setup.companionOff) buildSettingsNav(); // its pages leave the Settings menu
  await toolNamesReady;
  if (!state.messages?.length) renderMessages([]); // the empty chat's chips follow the use choice
  if (!setup.done) {
    state.setupPending = true;
    openSetup(setup).finally(() => (state.setupPending = false));
  } else if (!state.providers.providers.length) openSettings('models');
  else if (!tourFromHash() && !/^#reports?\b/.test(location.hash)) {
    // The demo keeps its own start (the full tour offered after a moment); everyone else is offered
    // the short tour for their use choice after her first reply (Phase 114, F2).
    if (session.demo) setTimeout(offerFirstTour, 4000);
    else queueTourOffer();
  }
  // R2: the guided setup (web/get-started.js), offered once after the first sign-in through the queue.
  if (!session.demo && !getStartedReady) {
    getStartedReady = true;
    initGetStarted({ api, el, firstRun, isMember, openSettings, openToday, paintFitness, paintTryCards, state, startWin: async (text) => { await newConversation(); await runStarter({ kind: 'text', text }); } });
  }
  refreshSaraStatus();
  setInterval(refreshSaraStatus, 5 * 60_000);
  // 2.18: the update check starts once the first-run windows (setup, the tour offer) had their turn.
  startUpdateChecks();
  // Phase 113: the check-in's first-run notice and the hub's notices (shown once no window covers the
  // page), Report a problem and My reports (web/hub.js).
  if (!hubReady) {
    hubReady = true;
    initHub({ demo: Boolean(session.demo), openSettings, queue: firstRun });
    initOwnerChecks({ demo: Boolean(session.demo), ask: askInChat });
    void initWhatsNew({ demo: Boolean(session.demo), member: session.role === 'member', queue: firstRun, tryIt: (id) => openTryThese(id) });
    initStore({ demo: Boolean(session.demo) });
    initGetMore();
initPacks({ current: () => state.companions?.companions.find((c) => c.current)?.id ?? 'main', refresh: () => void renderCompanionsPage().catch(() => undefined) });
  }
  reportFromHash();
  initVoice();
  // Opened while she's ringing (e.g. from the "Sara is calling" notification): show the call.
  const answer = JSON.parse(sessionStorage.getItem('sara.answer') ?? 'null');
  sessionStorage.removeItem('sara.answer');
  api('/calls').then((d) => {
    if (d.ring?.state !== 'ringing') return;
    // Switched here to answer her call (Phase 31): answer straight away.
    if (answer?.ringId === d.ring.id) return window.saraAnswerRing(answer.ringId, answer.conversationId);
    onRing(d.ring);
  }, () => {});
}

/**
 * Phase 53: the owner's language pick ('auto' = this browser's language). While it's Automatic, the
 * server learns the browser language (for the AI notice and her replies) when it changed.
 */
/** M3: with no conversation open the header shows her (current) name. */
function setChatTitle() {
  if (!state.currentId) $('#chat-title').textContent = t('Sara');
}

async function applyLanguage(pick, serverLang) {
  const auto = !pick || pick === 'auto';
  const want = auto ? browserLang() : toLang(pick) ?? 'en';
  if (want !== currentLang()) await setLanguage(want);
  if (auto && serverLang !== undefined && serverLang !== want) {
    // Awaited so the AI notice that follows comes in this language.
    await api('/settings', { method: 'PUT', body: { languageDetected: want } }).catch(() => {});
    return true;
  }
  return false;
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    const code = $('#login-code').hidden ? undefined : $('#login-code').value.trim();
    const r = await api('/login', { method: 'POST', body: { token: $('#login-token').value.trim(), ...(code ? { code } : {}) } });
    $('#login-token').value = '';
    // C15: from elsewhere, this device waits for the owner's approval first.
    if (r.pendingApproval && !(await waitOnSignIn(r.pendingApproval))) return;
    $('#login-code').value = '';
    $('#login-code').hidden = true;
    await boot();
  } catch (err) {
    // Phase 24: two-step sign-in asks for the authenticator code next.
    if (err.data?.twoStep) {
      $('#login-code').hidden = false;
      $('#login-code').value = '';
      $('#login-code').focus();
    }
    $('#login-error').textContent = err.message;
  }
});

// Phase 24: passkey sign-in.
$('#login-passkey').addEventListener('click', async () => {
  $('#login-error').textContent = '';
  try {
    const o = await api('/passkey/signin-options', { method: 'POST', body: {} });
    const cred = await navigator.credentials.get({ publicKey: { challenge: b64u.dec(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout, allowCredentials: [] } });
    if (!cred) return;
    const r = await api('/passkey/signin', {
      method: 'POST',
      body: { id: cred.id, clientDataJSON: b64u.enc(cred.response.clientDataJSON), authenticatorData: b64u.enc(cred.response.authenticatorData), signature: b64u.enc(cred.response.signature) },
    });
    if (r.pendingApproval && !(await waitOnSignIn(r.pendingApproval))) return;
    await boot();
  } catch (err) {
    $('#login-error').textContent = err.name === 'NotAllowedError' ? t('Passkey sign-in was cancelled.') : err.message;
  }
});

// ---------- Phase 59: first sign-in in the browser (a new server, src/claim.ts) ----------
function showClaim(c) {
  const box = $('#claim');
  box.hidden = !c || (!c.open && !c.closed);
  if (box.hidden) {
    if (box.dataset.shown) $('#login-intro').textContent = t('Enter the owner token printed in the server log on first start.');
    delete box.dataset.shown;
    $('#login-form').classList.remove('claiming');
    return;
  }
  box.dataset.shown = '1';
  const browser = c.mode === 'browser';
  // Phase 114 (F10): while setup is open, the token sign-in waits behind "I already have a token".
  $('#login-form').classList.toggle('claiming', Boolean(c.open) && $('#claim-token-show').getAttribute('aria-expanded') !== 'true');
  $('#claim-token-show').hidden = !c.open;
  $('#claim-code-row').hidden = $('#claim-help').hidden = browser || !c.open;
  $('#claim-go').hidden = !c.open;
  $('#claim-intro').textContent = browser
    ? t('This server has no owner yet. Your server already checked who you are, so one click makes you its owner.')
    : t('This server has no owner yet. Enter the setup code {brand} showed when it started to become its owner.');
  $('#claim-closed').hidden = c.open;
  $('#claim-closed').textContent = c.closed === 'locked' ? t('Too many wrong setup codes. Restart {brand} for a new code, or sign in with the owner token from its log.') : t('Setup in the browser has timed out. Restart {brand} to open it again (with a new setup code), or sign in with the owner token from its log.');
  $('#login-intro').textContent = t('Already have the owner token? Enter it here.');
}
async function claimServer() {
  $('#login-error').textContent = '';
  const code = $('#claim-code-row').hidden ? undefined : $('#claim-code').value.trim();
  if (code === '') {
    $('#login-error').textContent = t('Enter the setup code from {brand}\'s log.');
    return $('#claim-code').focus();
  }
  try {
    const { token } = await api('/claim', { method: 'POST', body: code ? { code } : {} });
    $('#claim-code').value = '';
    $('#claimed-token').textContent = token;
    $('#claimed-saved').checked = false;
    $('#claimed-done').disabled = true;
    show('claimed');
  } catch (err) {
    $('#login-error').textContent = err.message;
    // Setup may have closed meanwhile (timed out, too many codes): show why.
    api('/claim').then((c) => c.open || showClaim(c.closed ? c : null), () => {});
  }
}
$('#claim-go').addEventListener('click', claimServer);
$('#claim-token-show').addEventListener('click', () => {
  $('#claim-token-show').setAttribute('aria-expanded', 'true');
  $('#login-form').classList.remove('claiming');
  $('#claim-token-show').hidden = true;
  $('#login-token').focus();
});
$('#claim-code').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  claimServer();
});
$('#claimed-copy').addEventListener('click', () => copyText($('#claimed-token').textContent, $('#claimed-copy')));
$('#claimed-saved').addEventListener('change', () => {
  $('#claimed-done').disabled = !$('#claimed-saved').checked;
});
$('#claimed-done').addEventListener('click', async () => {
  $('#claimed-token').textContent = '';
  await boot();
});

$('#disclosure-accept').addEventListener('click', async () => {
  await api('/disclosure/accept', { method: 'POST', body: {} });
  await boot();
});

// T126: the name she is called from now on (the setup guide keeps it, web/setup-wizard.js).
$('#naming-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#naming-name').value.trim();
  $('#naming-error').textContent = '';
  if (!name) {
    $('#naming-error').textContent = t('Type a name for your companion.');
    return $('#naming-name').focus();
  }
  $('#naming-go').disabled = true;
  try {
    await api('/persona/name', { method: 'POST', body: { name } });
    state.keepName = name;
  } catch (err) {
    $('#naming-error').textContent = err.message;
    return;
  } finally {
    $('#naming-go').disabled = false;
  }
  await boot();
});

$('#demo-start').addEventListener('click', async () => {
  try {
    await api('/demo/start', { method: 'POST', body: {} });
    await boot();
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

$('#logout').addEventListener('click', async () => {
  // Feature 4: signing out deletes this device's offline copy and outbox.
  await offlineSignOut();
  const out = await api('/logout', { method: 'POST', body: {} });
  if (ssoAfterLogout(out)) return;
  show('login');
});

// ---------- conversations ----------
// Phase 108 (CH2): each sidebar group gets its newest 200 from the server (?cap) and its full count;
// See more past that asks for the next page (?project=…&before=…), so a phone never draws thousands.
const LIST_CAP = 200;
async function loadConversations() {
  const [r] = await Promise.all([api(`/conversations?cap=${LIST_CAP}`), loadProjects()]);
  // An older server answers with the whole list.
  state.conversations = Array.isArray(r) ? r : r.conversations;
  state.unloaded = {};
  if (!Array.isArray(r) && r.totals) {
    const active = new Set((state.projects ?? []).filter((p) => p.status === 'active').map((p) => p.id));
    const loaded = {};
    for (const c of state.conversations) if (!c.offRecord) loaded[groupKeyOf(c, active)] = (loaded[groupKeyOf(c, active)] ?? 0) + 1;
    for (const [k, n] of Object.entries(r.totals)) if (k !== 'none' || n) state.unloaded[k] = Math.max(0, n - (loaded[k] ?? 0) - (k === 'none' ? state.conversations.filter((c) => c.offRecord).length : 0));
  }
  renderConversations();
  offlineSawList(state.conversations);
}
/** Feature 4: back online (the outbox was sent): the list and the open chat again. */
async function backFromOffline() {
  await loadConversations().catch(() => {});
  if (state.currentId && !state.streaming) await openConversation(state.currentId).catch(() => {});
}

// ---------- conversation list: channel projects, projects, no project, archived, hidden ----------
const collapsed = new Set(JSON.parse(localStorage.getItem('sara.collapsed') ?? '[]'));
const saveCollapsed = () => localStorage.setItem('sara.collapsed', JSON.stringify([...collapsed]));
/** Phase 108: rows shown per group (not saved: lists start short) and chats whose earlier sessions are open. */
const shownRows = new Map();
const openChains = new Set();
/** Phase 108: channel projects shown by room (Group by room, this device). */
const byRoomOn = (id) => (JSON.parse(localStorage.getItem('sara.byRoom') ?? '[]') ?? []).includes(id);
function setByRoom(id, on) {
  const s = new Set(JSON.parse(localStorage.getItem('sara.byRoom') ?? '[]') ?? []);
  on ? s.add(id) : s.delete(id);
  localStorage.setItem('sara.byRoom', JSON.stringify([...s]));
}

async function loadProjects() {
  try {
    // G15: and where each workspace runs (the "runs on <host>" words).
    [state.projects] = await Promise.all([api('/projects'), loadWorkspaceHosts()]);
  } catch {
    state.projects = [];
  }
}

/** Phase 108 (B3): a bridge session's room chip: "DM", "#general · My Server", "Book club (group)". */
function chipLabel(room) {
  if (!room) return '';
  if (room.kind === 'dm') return t('DM');
  if (room.kind === 'channel') return room.parent ? `#${room.title} · ${room.parent}` : `#${room.title}`;
  return t('{name} (group)', { name: room.title });
}
/** Phase 108: a bridge session's title without the channel's name, for rows inside its channel project. */
function channelTitle(c) {
  // Only the placeholder prefixes the bridges write ("Telegram: …", "Discord work: …", "<plugin>: …").
  const prefix = /^telegram/.test(c.channel) ? /^Telegram( work)?: / : /^discord/.test(c.channel) ? /^Discord( work)?: / : /^plugin-/.test(c.channel) ? /^[^:]{1,60}: / : null;
  const short = prefix ? c.title.replace(prefix, '').replace(/^the group "(.+)"$/, '$1').trim() : '';
  return short || c.title;
}
const channelIcon = (p) => (p?.channel?.kind === 'telegram' ? 'telegram' : p?.channel?.kind === 'discord' ? 'discord' : 'plug');

/** 3.0.3: why a chat needs you, in words (the red dot's label). */
function needsLabel(n) {
  return n.reason === 'approval' ? t('An approval is waiting for you') : n.reason === 'question' ? t('She asked you something') : t('Something failed here');
}

function convRow(c, o = {}) {
  const a = document.createElement('a');
  a.href = '#';
  a.className = `conv${c.id === state.currentId ? ' active' : ''}${o.isEarlier ? ' conv-earlier-row' : ''}`;
  a.draggable = true;
  a.dataset.id = c.id;
  // V4d: the row's state for its dot in the new look (working, ended, open, idle).
  a.dataset.state = c.working ? 'working' : c.endedAt ? 'ended' : c.id === state.currentId ? 'open' : 'idle';
  // Phase 108: inside its channel project a session drops the channel's name from its title ("Telegram: Maria" → "Maria").
  let shown = o.inChannel ? channelTitle(c) : c.title;
  // Under its room's heading (Group by room) a session named after the room says when it started instead.
  if (o.inRoom && c.room && (c.room.kind === 'dm' || shown.includes(c.room.title))) shown = t('Session of {date}', { date: new Date(c.createdAt).toLocaleDateString(locale(), { month: 'short', day: 'numeric' }) });
  const title = el('span', 'conv-title', shown);
  // T198: an Arabic or Hebrew title reads right to left.
  title.dir = 'auto';
  a.title = c.title; // P3FIXES: long names are cut with …; the full name shows on hover
  a.append(title);
  // Phase 66: a group chat shows who's in it.
  // Phase 108: an earlier session under its chat says when it was (its room is the chat's own).
  // Y5: in Recent a chat says which project it is in (the same row also sits in that project's folder).
  const inProject = o.recent && c.projectId !== null ? (state.projects ?? []).find((p) => p.id === c.projectId)?.name : null;
  if (inProject) a.append(el('span', 'channel-tag conv-room-chip conv-in-project', inProject));
  if (o.isEarlier) a.append(el('span', 'channel-tag conv-room-chip', new Date(c.createdAt).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })));
  else if (isGroup(c)) a.append(el('span', 'channel-tag group-tag', groupTag(c)));
  // Phase 108: a bridge session shows its room (inside its channel project the channel goes without saying),
  // unless the title already says it.
  else if (c.room && !o.inRoom) {
    const chip = chipLabel(c.room);
    if (o.inChannel) {
      if (c.room.kind === 'dm' || !shown.includes(c.room.title)) a.append(el('span', 'channel-tag conv-room-chip', chip));
      else if (c.room.kind === 'group') a.append(el('span', 'channel-tag conv-room-chip', t('group')));
    } else a.append(el('span', 'channel-tag conv-room-chip', `${c.channel.replace(/-work|-nsfw/g, '')} · ${chip}`));
  } else if (c.channel && c.channel !== 'web' && !o.inChannel) a.append(el('span', 'channel-tag', c.partner ? `${c.channel} · ${c.partner}` : c.channel));
  if (o.inChannel && /-work/.test(c.channel)) a.append(el('span', 'channel-tag conv-room-chip', t('your work')));
  // Phase 107: an ended session of a chat (/new opened a newer one).
  if (c.endedAt && c.channel && c.channel !== 'web') a.append(el('span', 'channel-tag ended-tag', t('ended')));
  if (c.offRecord) {
    a.classList.add('offrecord');
    title.prepend('🕶 ');
  }
  if (c.working) {
    const dot = el('span', 'working-dot');
    dot.title = t('Sara is working here');
    a.prepend(dot);
  }
  // 3.0.3: this chat needs you (an approval, her question, a failure you haven't seen): a red dot
  // with its reason for screen readers and on hover (the new look paints the row's own dot red).
  if (c.needsYou) {
    a.dataset.needs = c.needsYou.reason;
    const label = needsLabel(c.needsYou);
    const dot = el('span', 'conv-needs');
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', label);
    dot.title = label;
    a.title = a.title ? `${a.title} · ${label}` : label;
    title.after(dot);
  }
  // Phase 108: ended sessions of this chat sit under it, one press away.
  if (o.earlier?.length) {
    const n = o.earlier.length;
    const eb = el('button', 'conv-earlier-btn ghost', `${o.open ? '▾' : '▸'} ${n}`);
    eb.type = 'button';
    eb.setAttribute('aria-expanded', String(Boolean(o.open)));
    eb.title = n === 1 ? t('1 earlier session of this chat') : t('{n} earlier sessions of this chat', { n });
    eb.setAttribute('aria-label', eb.title);
    eb.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const root = c.sessionOf ?? c.id;
      openChains.has(root) ? openChains.delete(root) : openChains.add(root);
      renderConversations();
      document.querySelector(`#conversations a.conv[data-id="${c.id}"] .conv-earlier-btn`)?.focus();
    });
    a.append(eb);
  }
  // Phase 109: a title event rebuilds just this row with the same options.
  a.rowOpts = o;
  const more = el('button', 'conv-more ghost', '⋯');
  more.type = 'button';
  more.title = t('Move, archive or delete');
  more.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    convMenu(c, more);
    // P3FIXES: opened from the keyboard, the first item takes the focus (arrows move, Esc closes).
    if (e.detail === 0) document.querySelector('.pop-menu .pop-item')?.focus();
  });
  a.append(more);
  a.addEventListener('click', (e) => {
    e.preventDefault();
    closeSidebar();
    void openConversation(c.id).then(focusComposer);
  });
  a.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/sara-conv', c.id));
  return a;
}

/** Phase 108: one chat (its row, and its ended sessions under it when opened). */
function appendChain(box, ch, o) {
  const root = ch.head.sessionOf ?? ch.head.id;
  const open = openChains.has(root) || ch.earlier.some((c) => c.id === state.currentId);
  box.append(convRow(ch.head, { ...o, earlier: ch.earlier, open }));
  if (open && ch.earlier.length) {
    const sub = el('div', 'conv-earlier');
    sub.setAttribute('role', 'group');
    sub.setAttribute('aria-label', t('Earlier sessions of this chat'));
    for (const c of ch.earlier) sub.append(convRow(c, { ...o, earlier: undefined, isEarlier: true }));
    box.append(sub);
  }
}

/**
 * Phase 108: the newest rows of a group, then See more (n) and Show less. `o.project` is the
 * server's name for the group (a project id, none, archived) when it may hold more than the app
 * has; `o.groupKey` its key in state.unloaded.
 */
function appendPage(box, key, convs, o = {}) {
  const size = pageSize(localStorage);
  const shown = shownRows.get(key) ?? size;
  const unloaded = o.groupKey ? (state.unloaded?.[o.groupKey] ?? 0) : 0;
  const pg = pageOf(convs, { shown, total: convs.length + unloaded, size });
  const list = el('div', 'conv-page');
  list.dataset.pageKey = key;
  for (const ch of pg.rows) appendChain(list, ch, o);
  box.append(list);
  if (!pg.more && !pg.less) return;
  const row = el('div', 'conv-more-row');
  if (pg.more) {
    const b = el('button', 'ghost conv-see-more', t('See more ({n})', { n: pg.more }));
    b.type = 'button';
    b.setAttribute('aria-label', t('See more: {n} more in {group}', { n: pg.more, group: o.label ?? '' }));
    b.addEventListener('click', () => void seeMore(key, convs, o, pg.rows.length, b));
    row.append(b);
  }
  if (pg.less) {
    const l = el('button', 'ghost conv-show-less', t('Show less'));
    l.type = 'button';
    l.addEventListener('click', () => {
      shownRows.delete(key);
      renderConversations();
      document.querySelector(`#conversations [data-page-key="${CSS.escape(key)}"]`)?.closest('.conv-group')?.querySelector('.group-toggle')?.focus();
    });
    row.append(l);
  }
  box.append(row);
}

async function seeMore(key, convs, o, had, btn) {
  const size = pageSize(localStorage);
  const next = (shownRows.get(key) ?? size) + PAGE_STEP;
  shownRows.set(key, next);
  // Past what the app holds: the next page from the server, after the group's oldest loaded row.
  if (o.project !== undefined && o.groupKey && (state.unloaded?.[o.groupKey] ?? 0) > 0 && chains(convs).length < next) {
    btn.disabled = true;
    btn.textContent = t('Loading…');
    try {
      const r = await api(`/conversations?project=${encodeURIComponent(o.project)}&limit=${PAGE_STEP}&before=${encodeURIComponent(cursorOf(convs))}`);
      state.conversations = mergePage(state.conversations, r.conversations ?? []);
      state.unloaded[o.groupKey] = r.more ?? 0;
    } catch (err) {
      btn.disabled = false;
      btn.textContent = err.message;
      return;
    }
  }
  renderConversations();
  // Keyboard and screen readers land on the first new row.
  const rows = document.querySelectorAll(`#conversations [data-page-key="${CSS.escape(key)}"] > a.conv`);
  (rows[had] ?? rows[rows.length - 1])?.focus();
}

function group(key, label, convs, opts = {}) {
  const box = el('div', `conv-group${opts.builtin ? ' group-builtin' : ''}`);
  const head = el('div', 'group-head');
  const isCollapsed = collapsed.has(key);
  // V4d: one row per group. Sara Classic shows the arrow and capitals as before; the new look shows a
  // chevron, the folder (or channel) icon, the name and the count (v4-pages.css hides the other set).
  const toggle = el('button', 'group-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(!isCollapsed));
  toggle.append(el('span', 'group-arrow', isCollapsed ? '▸' : '▾'), document.createTextNode(' '), icon('chevron-down', 'group-chev') ?? '');
  const ic = opts.icon ? icon(opts.icon, 'group-icon') : opts.folder ? icon(opts.folder, 'group-icon group-folder') : null;
  if (ic) toggle.append(ic);
  // Sara Classic keeps the plain label (its row is laid out exactly as before).
  const nameEl = el('span', 'group-name', label);
  nameEl.dataset.raw = '';
  toggle.append(look.get('sara.palette') === 'classic' ? document.createTextNode(label) : nameEl);
  const unloaded = opts.groupKey ? (state.unloaded?.[opts.groupKey] ?? 0) : 0;
  toggle.append(el('small', 'muted group-n', ` ${convs.length + unloaded}`));
  // 3.0.3: how many chats in this folder need you (a small red count).
  const needing = convs.filter((c) => c.needsYou).length;
  if (needing) {
    const nb = el('small', 'group-needs', String(needing));
    const label = needing === 1 ? t('1 chat needs you') : t('{n} chats need you', { n: needing });
    nb.setAttribute('aria-label', label);
    nb.title = label;
    toggle.append(nb);
  }
  const flip = () => {
    collapsed.has(key) ? collapsed.delete(key) : collapsed.add(key);
    saveCollapsed();
    renderConversations();
    document.querySelector(`#conversations .conv-group[data-key="${CSS.escape(key)}"] .group-toggle`)?.focus();
  };
  toggle.addEventListener('click', flip);
  // Arrow keys as in a tree: right opens a folded group, left folds an open one.
  toggle.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowRight' && collapsed.has(key)) || (e.key === 'ArrowLeft' && !collapsed.has(key))) {
      e.preventDefault();
      flip();
    }
  });
  box.dataset.key = key;
  head.append(toggle);
  for (const b of opts.buttons ?? []) head.append(b);
  box.append(head);
  if (opts.dropProject !== undefined) {
    head.addEventListener('dragover', (e) => {
      if (e.dataTransfer.types.includes('text/sara-conv')) {
        e.preventDefault();
        head.classList.add('drop');
      }
    });
    head.addEventListener('dragleave', () => head.classList.remove('drop'));
    head.addEventListener('drop', async (e) => {
      e.preventDefault();
      head.classList.remove('drop');
      const id = e.dataTransfer.getData('text/sara-conv');
      if (id) await moveConversation(id, { projectId: opts.dropProject, archived: false });
    });
  }
  if (!isCollapsed) {
    if (!convs.length && !unloaded && opts.empty) {
      const hint = el('p', 'muted small group-empty', opts.empty);
      hint.title = opts.empty;
      box.append(hint);
    }
    const o = { inChannel: Boolean(opts.builtin), label, project: opts.project, groupKey: opts.groupKey, ...(opts.recent ? { recent: true } : {}) };
    // Phase 108: Group by room: a heading per room, each with its own See more.
    if (opts.byRoom && convs.length) {
      for (const r of byRoom(convs)) {
        box.append(el('div', 'conv-room-head', r.room ? chipLabel(r.room) : t('Other sessions')));
        appendPage(box, `${key}:r:${r.key}`, r.convs, { ...o, inRoom: Boolean(r.room), project: undefined, groupKey: undefined, label: r.room ? chipLabel(r.room) : label });
      }
    } else appendPage(box, key, convs, o);
  }
  return box;
}

/** Phase 108: the ⋯ menu of a channel project's heading (Group by room, Hide, Rename, its page). */
function builtinMenu(p, anchor) {
  closeMenus();
  const menu = el('div', 'pop-menu');
  const item = (label, fn) => {
    const b = el('button', 'pop-item', label);
    b.type = 'button';
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeMenus();
      await fn();
    });
    menu.append(b);
  };
  const rooms = byRoomOn(p.id);
  item(rooms ? `✓ ${t('Group by room')}` : t('Group by room'), () => {
    setByRoom(p.id, !rooms);
    renderConversations();
  });
  item(t('Hide from the sidebar'), async () => {
    await api(`/projects/${p.id}`, { method: 'PATCH', body: { hidden: true } });
    await loadConversations();
    $('#conversations .conv-group[data-key="hidden"] .group-toggle')?.focus();
  });
  item(t('Rename…'), async () => {
    const name = prompt(t('Rename project'), p.name)?.trim();
    if (!name || name === p.name) return;
    try {
      await api(`/projects/${p.id}`, { method: 'PATCH', body: { name } });
    } catch (err) {
      alert(err.message);
    }
    await loadConversations();
  });
  item(t('Project page'), () => openProjectPage(p.id));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
  menu.querySelector('button')?.focus();
}

/** Phase 108: "Hidden projects (n)" at the bottom brings a hidden channel project back. */
function hiddenGroup(hidden, live) {
  const box = el('div', 'conv-group hidden-projects');
  box.dataset.key = 'hidden';
  const head = el('div', 'group-head');
  const isCollapsed = collapsed.has('hidden');
  const toggle = el('button', 'group-toggle', `${isCollapsed ? '▸' : '▾'} ${t('Hidden projects ({n})', { n: hidden.length })}`);
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(!isCollapsed));
  toggle.addEventListener('click', () => {
    collapsed.has('hidden') ? collapsed.delete('hidden') : collapsed.add('hidden');
    saveCollapsed();
    renderConversations();
    $('#conversations .conv-group[data-key="hidden"] .group-toggle')?.focus();
  });
  head.append(toggle);
  box.append(head);
  if (isCollapsed) return box;
  for (const p of hidden) {
    const row = el('div', 'hidden-project');
    const open = el('button', 'ghost hidden-project-open', '');
    open.type = 'button';
    const ic = icon(channelIcon(p), 'group-icon');
    if (ic) open.append(ic);
    open.append(document.createTextNode(p.name), el('small', 'muted', ` ${live.filter((c) => c.projectId === p.id).length + (state.unloaded?.[`p${p.id}`] ?? 0)}`));
    open.title = t('Project page: conversations, to-dos, notes and files');
    open.addEventListener('click', () => openProjectPage(p.id));
    const show = el('button', 'ghost small hidden-project-show', t('Show'));
    show.type = 'button';
    show.setAttribute('aria-label', t('Show {name} in the sidebar', { name: p.name }));
    show.addEventListener('click', async () => {
      await api(`/projects/${p.id}`, { method: 'PATCH', body: { hidden: false } });
      await loadConversations();
      $(`#conversations .conv-group[data-key="p${p.id}"] .group-toggle`)?.focus();
    });
    row.append(open, show);
    box.append(row);
  }
  return box;
}

/** V4d: the project page button of a group row (▤ in Sara Classic, an icon in the new look). */
function pageBtn(p) {
  const b = smallBtn('▤', t('Project page: conversations, to-dos, notes and files'), () => openProjectPage(p.id));
  b.setAttribute('aria-label', t('Open the page of {name}', { name: p.name }));
  const ic = icon('project', 'gb-ic');
  if (ic) b.append(ic);
  return b;
}

function smallBtn(label, title, fn) {
  const b = el('button', 'ghost small group-btn', label);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function renderTagFilter() {
  const counts = new Map();
  for (const c of state.conversations) for (const tg of c.tags ?? []) counts.set(tg, (counts.get(tg) ?? 0) + 1);
  if (state.tagFilter && !counts.has(state.tagFilter)) state.tagFilter = null;
  const box = $('#tag-filter');
  box.hidden = !counts.size;
  box.replaceChildren(
    ...[...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tg, n]) => {
        const b = el('button', `tag-chip${state.tagFilter === tg ? ' on' : ''}`, `#${tg}`);
        b.type = 'button';
        b.title = state.tagFilter === tg ? t('Show all conversations') : t('Show only #{tg} ({n})', { tg, n });
        b.addEventListener('click', () => {
          state.tagFilter = state.tagFilter === tg ? null : tg;
          renderConversations();
        });
        return b;
      }),
  );
}

function renderConversations() {
  renderTagFilter();
  if ($('#conv-search')?.value.trim()) return void runSearch();
  const nav = $('#conversations');
  /** A folder of the list: its chats now, drawn later (the order is decided first). */
  const folder = (convs, key, label, o) => ({ key, convs, el: () => group(key, label, convs, o) });
  const all = state.tagFilter ? state.conversations.filter((c) => c.tags?.includes(state.tagFilter)) : state.conversations;
  // Y5 (web/conv-order.js): her home chat is its own first row; the folders below never list it.
  const home = state.tagFilter ? undefined : homeOf(all);
  const live = all.filter((c) => !c.archivedAt && c !== home);
  const archived = all.filter((c) => c.archivedAt);
  const projects = (state.projects ?? []).filter((p) => p.status === 'active');
  const known = new Set(projects.map((p) => p.id));
  // Phase 108: what the server holds beyond the app's copy counts only without a tag filter.
  const paging = (k, project) => (state.tagFilter ? {} : { groupKey: k, project });
  // Channel projects first (with their icon; an empty one stays out of the way), then his own.
  const channelGroups = projects
    .filter((p) => p.builtin && !p.hidden)
    .map((p) => {
      const convs = live.filter((c) => c.projectId === p.id);
      if (!convs.length && !(state.unloaded?.[`p${p.id}`] ?? 0)) return null;
      const menuBtn = smallBtn('⋯', t('Channel project options'), () => builtinMenu(p, menuBtn));
      return folder(convs, `p${p.id}`, p.name, {
        builtin: p,
        icon: channelIcon(p),
        dropProject: p.id,
        byRoom: byRoomOn(p.id),
        ...paging(`p${p.id}`, p.id),
        buttons: [pageBtn(p), menuBtn],
      });
    })
    .filter(Boolean);
  const groups = projects
    .filter((p) => !p.builtin)
    .map((p) =>
      folder(live.filter((c) => c.projectId === p.id), `p${p.id}`, p.name, {
        folder: 'folder',
        dropProject: p.id,
        empty: t('Empty: drag a conversation here, or press +.'),
        ...paging(`p${p.id}`, p.id),
        buttons: [peHealthDot(p.id), smallBtn('+', t('New conversation in {name}', { name: p.name }), () => newConversation(p.id)), pageBtn(p)],
      }),
    );
  const loose = live.filter((c) => c.projectId === null || !known.has(c.projectId));
  const looseGroup = folder(loose, 'none', projects.some((p) => !p.builtin) ? t('No project') : t('Conversations'), { folder: 'chat', dropProject: null, ...paging('none', 'none') });
  // Y5 (web/conv-order.js): her home chat first, then Recent (the newest chats from every folder), then
  // the folders with the one used last on top. Before, folders kept a fixed order.
  const folders = byActivity([...channelGroups, ...groups, looseGroup]);
  let firstSeen = false;
  for (const p of projects.filter((x) => !x.builtin && !x.hidden)) {
    const k = `p${p.id}`;
    if (collapsed.has(`${k}-init`)) continue;
    collapsed.add(`${k}-init`);
    if (!live.some((c) => c.projectId === p.id && c.id === state.currentId)) collapsed.add(k);
    firstSeen = true;
  }
  if (firstSeen) saveCollapsed();
  const parts = [];
  if (home) parts.push(homeRow(home));
  if (!state.tagFilter && showRecent(live, folders.filter((f) => f.convs.length).length)) parts.push(group('recent', t('Recent'), recentOf(live), { folder: 'recall', recent: true }));
  parts.push(...folders.map((f) => f.el()));
  // V4d: the V1 Projects section is gone: it listed his projects a second time (page only, no
  // channels, no No project). Each group above is that project's one row.
  if (archived.length || (!state.tagFilter && state.unloaded?.archived)) parts.push(group('archived', t('Archived'), archived, { folder: 'archive', ...paging('archived', 'archived') }));
  const hidden = projects.filter((p) => p.hidden);
  if (hidden.length) parts.push(hiddenGroup(hidden, live));
  for (const [k, init] of [['archived', 'archived-init'], ['hidden', 'hidden-init']]) {
    if (!collapsed.has(init)) {
      collapsed.add(k);
      collapsed.add(init);
      saveCollapsed();
    }
  }
  nav.replaceChildren(...parts);
}
/** Y5: her home chat as the list's first row (a normal chat row with its own mark). */
function homeRow(c) {
  const box = el('div', 'conv-home');
  const row = convRow(c);
  row.classList.add('conv-home-row');
  row.draggable = false;
  row.prepend(icon('sparkle', 'conv-home-icon') ?? '');
  box.append(row);
  return box;
}

// Phase 22: tags.
const tagsEdit = { conv: null, tags: [] };
async function openTags(c) {
  tagsEdit.conv = c;
  tagsEdit.tags = [...(c.tags ?? [])];
  $('#tags-status').textContent = '';
  const { tags } = await api('/tags').catch(() => ({ tags: [] }));
  tagsEdit.known = tags.map((x) => x.tag);
  renderTagChips();
  $('#tags-dialog').showModal();
}
function renderTagChips() {
  const all = [...new Set([...tagsEdit.tags, ...(tagsEdit.known ?? [])])];
  $('#tags-chips').replaceChildren(
    ...all.map((tg) => {
      const on = tagsEdit.tags.includes(tg);
      const b = el('button', `chip${on ? ' on' : ''}`, `#${tg}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(on));
      b.addEventListener('click', () => {
        tagsEdit.tags = on ? tagsEdit.tags.filter((x) => x !== tg) : [...tagsEdit.tags, tg];
        renderTagChips();
      });
      return b;
    }),
  );
  if (!all.length) $('#tags-chips').append(el('p', 'muted small', t('No tags yet: add one below.')));
}
$('#tags-add').addEventListener('click', () => {
  const tg = $('#tags-new').value.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
  if (!tg) return;
  if (!tagsEdit.tags.includes(tg)) tagsEdit.tags.push(tg);
  $('#tags-new').value = '';
  renderTagChips();
});
$('#tags-new').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#tags-add').click();
  }
});
$('#tags-save').addEventListener('click', async () => {
  try {
    await moveConversation(tagsEdit.conv.id, { tags: tagsEdit.tags });
    saved($('#tags-dialog'));
  } catch (err) {
    $('#tags-status').textContent = err.message;
  }
});

// P3FIXES: double-click the chat's title to rename it (the same as ⋯ → Rename…).
$('#chat-title').addEventListener('dblclick', async () => {
  const c = state.conv;
  if (!c?.id || document.body.classList.contains('demo')) return;
  const title = prompt(t('Rename conversation'), c.title)?.trim();
  if (!title || title === c.title) return;
  await moveConversation(c.id, { title });
  $('#chat-title').textContent = title;
});

async function moveConversation(id, patch) {
  const updated = await api(`/conversations/${id}`, { method: 'PATCH', body: patch });
  state.conversations = state.conversations.map((c) => (c.id === id ? { ...c, ...updated } : c));
  if (state.conv?.id === id) state.conv = { ...state.conv, ...updated };
  await loadProjects();
  renderConversations();
}

function closeMenus() {
  for (const m of document.querySelectorAll('.pop-menu')) m.remove();
}
document.addEventListener('click', closeMenus);
// P3FIXES: Esc closes an open ⋯ menu (not the window under it) and gives the focus back; arrows move.
window.addEventListener('keydown', (e) => {
  const menu = document.querySelector('.pop-menu');
  if (menu) menuKeys(menu, e);
}, true);
window.addEventListener('resize', closeMenus);

function convMenu(c, anchor) {
  closeMenus();
  const menu = el('div', 'pop-menu');
  const item = (label, fn, cls = '') => {
    const b = el('button', `pop-item ${cls}`, label);
    b.type = 'button';
    b.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeMenus();
      await fn();
    });
    menu.append(b);
  };
  menu.append(el('div', 'pop-label', t('Move to')));
  for (const p of (state.projects ?? []).filter((x) => x.status === 'active')) if (p.id !== c.projectId) item(`📁 ${p.name}`, () => moveConversation(c.id, { projectId: p.id }));
  if (c.projectId !== null) item(t('No project'), () => moveConversation(c.id, { projectId: null }));
  item(t('+ New project…'), () => openProjectDialog(null, c.id));
  menu.append(el('hr'));
  if (isGroup(c)) item(t('Group chat settings…'), () => openGroupDialog(c));
  item(t('Rename…'), async () => {
    const title = prompt(t('Rename conversation'), c.title)?.trim();
    if (!title || title === c.title) return;
    await moveConversation(c.id, { title });
    if (state.conv?.id === c.id) $('#chat-title').textContent = title;
  });
  if (!c.offRecord) item(c.tags?.length ? `Tags (${c.tags.map((x) => `#${x}`).join(' ')})…` : t('Tags…'), () => openTags(c));
  item(c.archivedAt ? t('Unarchive') : t('Archive'), () => moveConversation(c.id, { archived: !c.archivedAt }));
  item(t('Delete…'), () => openDeleteDialog(c), 'danger-text');
  document.body.append(menu);
  menu._anchor = anchor;
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
}

async function newConversation(projectId = null, offRecord = false, neverStored = false) {
  if (todayOpen()) closeToday({ focus: false });
  // Fresh pass: + New while the open chat is still empty (same project, nothing said yet) stays in it,
  // so pressing it twice doesn't leave a row of empty "New conversation" chats in the sidebar.
  const cur = state.conv;
  if (!offRecord && cur && cur.id === state.currentId && !cur.offRecord && (cur.projectId ?? null) === (projectId ?? null) && !state.messages?.length && !$('#messages')?.querySelector('.msg')) {
    $('#input').focus();
    return;
  }
  const prevId = state.currentId;
  const prevPrivate = Boolean(state.conv?.offRecord);
  // T101 (C5): Never stored is the stricter kind of off the record.
  const conv = await api('/conversations', { method: 'POST', body: neverStored ? { neverStored: true } : offRecord ? { offRecord: true } : projectId ? { projectId } : {} });
  state.conversations.unshift(conv);
  if (projectId) collapsed.delete(`p${projectId}`);
  state.currentId = conv.id;
  state.conv = conv;
  moveDraft(prevId, prevPrivate);
  renderConvSummary();
  $('#chat-title').textContent = conv.title;
  renderConversations();
  renderMessages([]);
  // Phase 119: a new chat right after another app's conversation gets the pickup banner.
  void pickupOpen(conv.id);
  $('#input').focus();
}

// Project dialog (new / edit). `thenMove` files a conversation into a newly created project.
let projectEditing = null;
let projectThenMove = null;
function openProjectDialog(p, thenMove = null) {
  projectEditing = p;
  projectThenMove = thenMove;
  $('#pd-title').textContent = p ? t('Project') : t('New project');
  $('#pd-name').value = p?.name ?? '';
  $('#pd-workspace').value = p?.workspace ?? '';
  $('#pd-error').textContent = '';
  $('#pd-delete').hidden = !p;
  $('#pd-archive').hidden = !p || Boolean(p.builtin);
  // Phase 108: a channel project takes a new name only; it can be deleted once its channel is off.
  const builtin = Boolean(p?.builtin);
  $('#pd-workspace-row').hidden = builtin;
  $('#pd-workspace-about').hidden = builtin;
  $('#pd-builtin-about').hidden = !builtin;
  void fillHostRows(p, builtin);
  $('#pd-delete').disabled = builtin && p.channel?.on === true;
  if (builtin) {
    const channel = p.channel?.name ?? p.name;
    $('#pd-builtin-about').textContent = p.channel?.on ? t('This project holds the {channel} chats. Rename it here, or hide it on its page. It can be deleted once {channel} is off.', { channel }) : t('{channel} is off, so this project can be deleted. Its chats move to No project.', { channel });
  }
  void loadProjectHooks(p);
  $('#project-dialog').showModal();
  $('#pd-name').focus();
}
// G18: the project's own commands (owner only; a channel project has none). Off until something is typed.
const HOOK_FIELDS = [['afterEdit', '#pd-hook-edit'], ['beforeCommit', '#pd-hook-commit'], ['whenDone', '#pd-hook-done']];
let projectHooksShown = null;
async function loadProjectHooks(p) {
  const box = $('#pd-hooks');
  projectHooksShown = null;
  for (const [, sel] of HOOK_FIELDS) $(sel).value = '';
  box.hidden = Boolean(p?.builtin) || isMember();
  box.open = false;
  if (box.hidden || !p) return;
  try {
    const h = await api(`/projects/${p.id}/hooks`);
    if (projectEditing !== p) return;
    for (const [k, sel] of HOOK_FIELDS) $(sel).value = h[k] ?? '';
    projectHooksShown = h;
    box.open = HOOK_FIELDS.some(([k]) => h[k]);
  } catch {
    box.hidden = true;
  }
}
async function saveProjectHooks(id) {
  if ($('#pd-hooks').hidden) return;
  const body = Object.fromEntries(HOOK_FIELDS.map(([k, sel]) => [k, $(sel).value.trim()]));
  const was = projectHooksShown ?? { afterEdit: '', beforeCommit: '', whenDone: '' };
  if (HOOK_FIELDS.every(([k]) => body[k] === (was[k] ?? ''))) return;
  projectHooksShown = await api(`/projects/${id}/hooks`, { method: 'PUT', body });
}
// T208 A: the one "Start a project" window (kind, name, idea, then Shape it); members and the demo get the plain one.
$('#new-project').addEventListener('click', () => (isMember() || document.body.classList.contains('demo') ? openProjectDialog(null) : intentOpenStart()));
// P3FIXES: Enter in the name saves; a second press while saving does nothing (no twin projects).
$('#pd-name').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    $('#pd-save').click();
  }
});
$('#pd-save').addEventListener('click', () => void busy($('#pd-save'), saveProject));
async function saveProject() {
  $('#pd-error').textContent = '';
  const body = projectEditing?.builtin ? { name: $('#pd-name').value.trim() } : { name: $('#pd-name').value.trim(), workspace: $('#pd-workspace').value.trim() || null };
  try {
    const wasNew = !projectEditing;
    const p = projectEditing ? await api(`/projects/${projectEditing.id}`, { method: 'PATCH', body }) : await api('/projects', { method: 'POST', body });
    if (!p.builtin) await saveProjectHooks(p.id);
    projectEditing = p;
    // G15: where its workspace runs (the server tries that machine first; an error keeps the dialog open).
    try {
      await saveHostRows(p.workspace);
    } catch (err) {
      $('#pd-error').textContent = err.message;
      await loadProjects();
      renderConversations();
      return;
    }
    if (!wasNew) saved($('#project-dialog'));
    else $('#project-dialog').close();
    if (projectThenMove) await moveConversation(projectThenMove, { projectId: p.id });
    await loadProjects();
    renderConversations();
  } catch (err) {
    $('#pd-error').textContent = err.message;
  }
}
$('#pd-archive').addEventListener('click', async () => {
  if (!projectEditing) return;
  if (!confirm(t('Archive "{name}"? Its conversations move to No project; its to-dos and notes stay in the Planner.', { name: projectEditing.name }))) return;
  for (const c of state.conversations.filter((x) => x.projectId === projectEditing.id)) await api(`/conversations/${c.id}`, { method: 'PATCH', body: { projectId: null } });
  await api(`/projects/${projectEditing.id}`, { method: 'PATCH', body: { status: 'archived' } });
  $('#project-dialog').close();
  await loadConversations();
});
$('#pd-delete').addEventListener('click', async () => {
  if (!projectEditing) return;
  if (!confirm(t('Delete the project "{name}"? Nothing else is deleted: its conversations move to No project and its to-dos stay (without a project).', { name: projectEditing.name }))) return;
  try {
    await api(`/projects/${projectEditing.id}`, { method: 'DELETE' });
  } catch (err) {
    // Phase 108: a channel project while its channel is on (409).
    $('#pd-error').textContent = err.message;
    return;
  }
  $('#project-dialog').close();
  await loadConversations();
});

// Delete dialog.
let deleting = null;
async function openDeleteDialog(c) {
  deleting = c;
  $('#dc-title').textContent = c.title;
  $('#dc-forget').checked = false;
  $('#dc-count').textContent = '';
  $('#delete-conv').showModal();
  try {
    const { count } = await api(`/conversations/${c.id}/memories`);
    $('#dc-count').textContent = count ? t('(memories from it: {n})', { n: count }) : t('(nothing saved from it yet)');
  } catch {
    /* ignore */
  }
}
$('#dc-archive').addEventListener('click', async () => {
  $('#delete-conv').close();
  if (deleting) await moveConversation(deleting.id, { archived: true });
});
// P3FIXES: a double click deletes once (the second DELETE used to fail out of sight); errors show in the window.
$('#dc-delete').addEventListener('click', () => void busy($('#dc-delete'), deleteConversationNow).catch((err) => { $('#dc-count').textContent = err.message; }));
async function deleteConversationNow() {
  if (!deleting) return;
  await api(`/conversations/${deleting.id}${$('#dc-forget').checked ? '?forget=1' : ''}`, { method: 'DELETE' });
  drafts.set(deleting.id, '');
  $('#delete-conv').close();
  state.conversations = state.conversations.filter((c) => c.id !== deleting.id);
  if (state.currentId === deleting.id) {
    const next = state.conversations.find((c) => !c.archivedAt);
    if (next) await openConversation(next.id);
    else {
      state.currentId = null;
      state.conv = null;
      renderMessages([]);
    }
  }
  renderConversations();
}

// Phase 22: long conversations load in pages (the latest PAGE messages; earlier ones on demand).
const PAGE = 150;
async function openConversation(id) {
  if (todayOpen()) closeToday({ focus: false });
  const prevId = state.currentId;
  const prevPrivate = Boolean(state.conv?.offRecord);
  stopWatching();
  const conv = await api(`/conversations/${id}?limit=${PAGE}`);
  // Phase 49: another conversation's app preview doesn't stay open beside this one.
  if (id !== state.currentId && state.previewUrl) closePreview();
  state.currentId = conv.id;
  // E5: reading together belongs to the chat it started in; it ends when another opens.
  readTogetherSwitched(conv.id);
  // T90: so does the viewer (and so a companion's documents never stay open in another's chat).
  viewerSwitched(conv.id);
  $('#chat-title').textContent = conv.title;
  state.conv = conv;
  moveDraft(prevId, prevPrivate);
  renderConvSummary();
  renderConversations();
  renderMessages(conv.messages, { busy: Boolean(conv.activity) });
  renderPins();
  // Phase 116: what waits for her here (chips above the composer).
  renderPending(conv.pending ?? []);
  if (conv.pending?.length) void refreshPending();
  // Phase 118: the goal and repeat chips (and whether the + menu offers them here).
  void persistOpen(conv.id);
  // Phase 119: was he just talking in another of his chats? (the pickup banner)
  void pickupOpen(conv.id);
  continueOpen(); // W1.3: this device is on this chat now
  // HANDSFREE: "Let her finish this task" banner and step log for this chat.
  void refreshHandsFree(conv.id);
  // R1C2: other chats of his active on this project (coding chats only; the server decides).
  void projectNowOpen(conv.id, { api, open: (other) => void openConversation(other), current: () => state.currentId });
  void peChatView(conv); // T208 F (48): a simple-view project's chat hides her tool steps
  if (conv.activity && !state.streaming) watchConversation(conv);
  void loadJobs();
  void updateConvUsage();
  // Phase 37: an activity you're doing together here.
  if (conv.together && !together.data) together.data = await api('/together').catch(() => null);
  renderTogetherBar();
}

/** Loads the next page of earlier messages, keeping the view where it was. */
async function loadEarlier() {
  if (state.loadingEarlier || !state.conv?.earlier || !state.messages?.length) return false;
  state.loadingEarlier = true;
  const id = state.currentId;
  try {
    const page = await api(`/conversations/${id}/messages?before=${state.messages[0].id}&limit=${PAGE}`);
    if (state.currentId !== id) return false;
    const box = $('#messages');
    const fromBottom = box.scrollHeight - box.scrollTop;
    state.conv.earlier = page.earlier;
    renderMessages([...page.messages, ...state.messages], { keepScroll: true, busy: Boolean(state.watch || state.streaming) });
    box.scrollTop = box.scrollHeight - fromBottom;
    return true;
  } finally {
    state.loadingEarlier = false;
  }
}
$('#messages').addEventListener('scroll', () => {
  if ($('#messages').scrollTop < 80 && state.conv?.earlier) void loadEarlier();
});

/** Scrolls to a message, loading earlier pages until it's there. */
async function jumpToMessage(id) {
  for (let i = 0; i < 40 && !document.querySelector(`#messages [data-id="${id}"]`); i++) if (!(await loadEarlier())) break;
  const target = document.querySelector(`#messages [data-id="${id}"]`);
  if (!target) return;
  target.scrollIntoView({ block: 'center' });
  target.classList.add('highlight');
  setTimeout(() => target.classList.remove('highlight'), 2500);
}

// Phase 22: pinned messages, shown above the conversation.
function renderPins() {
  const pins = state.conv?.pinned ?? [];
  $('#pins').hidden = !pins.length;
  $('#pins-count').textContent = `${pins.length} pinned`;
  $('#pins-list').replaceChildren(
    ...pins.map((p) => {
      const a = el('button', 'pin-item ghost small');
      a.type = 'button';
      a.append(el('span', 'muted', p.role === 'user' ? t('You: ') : `${t('Sara')}: `), p.snippet.replace(/[*_`#>~]+/g, ''));
      a.addEventListener('click', () => {
        $('#pins-list').hidden = true;
        void jumpToMessage(p.id);
      });
      return a;
    }),
  );
  if (!pins.length) $('#pins-list').hidden = true;
}
$('#pins-toggle').addEventListener('click', () => ($('#pins-list').hidden = !$('#pins-list').hidden));
async function setPinned(m, on, btn) {
  try {
    const r = await api(`/conversations/${state.currentId}/messages/${m.id}`, { method: 'PATCH', body: { pinned: on } });
    m.meta = { ...m.meta, pinned: on };
    state.conv.pinned = r.pinned;
    renderPins();
    // Phase 114 (V9): an icon button: the state is its label and colour, not new text.
    if (btn.classList.contains('msg-ic')) btn.setAttribute('aria-label', on ? t('Unpin') : t('Pin to the top of this conversation'));
    else btn.textContent = on ? t('📌 Pinned') : '📌';
    btn.title = on ? t('Unpin') : t('Pin to the top of this conversation');
    btn.classList.toggle('on', on);
  } catch (err) {
    btn.title = err.message;
  }
}

// C3: an app in the chat asked for something that needs the owner's OK: its approval card is shown
// (the same card as her own steps; answered through /approvals like every other).
window.addEventListener('sara-mcp-app-asked', async () => {
  if (!state.currentId) return;
  try {
    const c = await api(`/conversations/${state.currentId}?limit=1`);
    for (const ev of c.activity?.approvals ?? []) {
      if (!document.querySelector(`.approval[data-call="${CSS.escape(ev.id)}"]`)) append(approvalCard(ev));
    }
  } catch {
    /* the app hears how it went */
  }
});

// Follows a turn that is running on the server without our own stream (after a reload or from
// another device): polls the conversation until Sara is done.
function watchConversation(conv) {
  let count = conv.messages.length;
  const show = (c) => {
    setActivity(c.activity.status, c.activity.detail, Date.parse(c.activity.startedAt));
    for (const ev of c.activity.approvals) {
      if (document.querySelector(`#messages .approval[data-call="${CSS.escape(ev.id)}"]`)) continue;
      // 3.0.3: after a reload the waiting card comes back at the end of the chat, in view. Only a card in
      // the chat counts as shown (her panel's copy of it no longer hides the chat's own card).
      const card = approvalCard(ev);
      append(card);
      revealApproval(card);
    }
  };
  show(conv);
  setComposerBusy(true);
  state.watch = setInterval(async () => {
    if (state.currentId !== conv.id) return stopWatching();
    let c;
    try {
      c = await api(`/conversations/${conv.id}?limit=${PAGE}`);
    } catch {
      return;
    }
    state.conv = { ...state.conv, earlier: c.earlier, pinned: c.pinned };
    if (c.messages.length !== count) {
      count = c.messages.length;
      renderMessages(c.messages, { busy: Boolean(c.activity) });
      void refreshPending();
    }
    if (c.activity) show(c);
    else {
      stopWatching();
      renderMessages(c.messages);
      await loadConversations();
    }
  }, 2000);
}

function stopWatching() {
  if (state.watch) clearInterval(state.watch);
  state.watch = null;
  if (!state.streaming) {
    setActivity(null);
    setComposerBusy(false);
  }
}

function setComposerBusy(busy) {
  // Phase 116 (BR2 §5.5): while she works Send stays, as the split button (busy.js), where it can.
  setBusy(busy);
  $('#stop').hidden = !busy;
}
/** Phase 116: group chats keep "The group is still answering"; the demo has no queue. */
const busySendAllowed = () => !isGroup(state.conv) && !document.body.classList.contains('demo');

// ---------- activity indicator ----------
const ACTIVITY_LABEL = { thinking: 'Sara is thinking', writing: 'Sara is writing', running: 'Working', waiting: 'Waiting for your OK', listening: 'Listening', hearing: 'Hearing you', answering: 'Answering' };
const activity = { timer: null, startedAt: 0, stepAt: 0, status: '', detail: '' };

function fmtSecs(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setActivity(status, detail = '', startedAt) {
  const bar = $('#activity');
  orbSignal({ type: 'activity', status: status || '' });
  if (!status) {
    bar.hidden = true;
    clearInterval(activity.timer);
    activity.timer = null;
    activity.status = '';
    document.title = t('Sara');
    setLookBusy(null);
    panelNow(null);
    syncActivityAnswers();
    return;
  }
  if (!activity.timer) activity.startedAt = startedAt ?? Date.now();
  else if (startedAt) activity.startedAt = startedAt;
  if (status !== activity.status || detail !== activity.detail) {
    activity.stepAt = Date.now();
    activity.progress = '';
  }
  activity.status = status;
  activity.detail = detail;
  bar.hidden = false;
  bar.dataset.status = status;
  setLookBusy(status);
  renderActivity();
  if (!activity.timer) activity.timer = setInterval(renderActivity, 1000);
  document.title = (status === 'waiting' ? t('(!) Sara needs your OK') : t('Sara is working…'));
  syncActivityAnswers();
}

/** T180: the running step's progress after its line in the activity bar (cleared when the step changes). */
function setActivityProgress(words) {
  if (!words || activity.status !== 'running' || words === activity.progress) return;
  activity.progress = words;
  renderActivity();
}

function renderActivity() {
  const now = Date.now();
  // T198: the bar is a polite live region: it is written only when its words change, and the running
  // step's progress and the ticking times are on screen only (aria-hidden), so a screen reader isn't read
  // every second or every few megabytes (the step line says the progress at each quarter).
  const words = `${ACTIVITY_LABEL[activity.status] ? t(ACTIVITY_LABEL[activity.status]) : activity.status}${activity.detail ? `: ${/^.*?: (Remember|Add a to-do|Save a note): /.test(activity.detail) ? appApprovalText({ id: 'app-', summary: activity.detail }) : activity.detail}` : '…'}`;
  const prog = activity.status === 'running' && activity.progress ? ` · ${activity.progress}` : '';
  const text = $('#activity-text');
  if (!text._tail) {
    text._tail = el('span', 'activity-prog');
    text._tail.setAttribute('aria-hidden', 'true');
  }
  if (text._words !== words) {
    text._words = words;
    text.replaceChildren(words, text._tail);
  }
  if (text._tail.textContent !== prog) text._tail.textContent = prog;
  const step = activity.status === 'running' || activity.status === 'waiting' ? `${fmtSecs(now - activity.stepAt)} · ` : '';
  $('#activity-time').textContent = `${step}${t('total {time}', { time: fmtSecs(now - activity.startedAt) })}`;
  // Phase 75: her panel's "Now" says the same, in its own words.
  panelNow(activity.status, activity.status === 'answering' ? activity.detail : '', activity.startedAt);
}

$('#new-chat').addEventListener('click', () => newConversation());
$('#new-offrecord').addEventListener('click', () => newConversation(null, true));
// T101 (C5): the arrow beside Off the record: the two private kinds, each in one line.
$('#new-offrecord-more').addEventListener('click', (e) => {
  e.stopPropagation();
  const anchor = e.currentTarget;
  closeMenus();
  const menu = el('div', 'pop-menu private-menu');
  menu.setAttribute('role', 'menu');
  for (const [label, sub, never] of [[t('Off the record'), t('No memory, gone when you close it'), false], [t('Never stored'), t('Nothing written anywhere, not even a log line'), true]]) {
    const b = el('button', 'pop-item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.append(el('strong', '', label), el('span', 'muted small', sub));
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeMenus();
      void newConversation(null, true, never);
    });
    menu.append(b);
  }
  document.body.append(menu);
  menu._anchor = anchor;
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, r.bottom + 4)}px`;
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, r.left))}px`;
  menu.querySelector('button')?.focus();
});
for (const sel of ['#offrecord-end', '#never-end']) $(sel).addEventListener('click', async () => {
  const id = state.currentId;
  if (!state.conv?.offRecord || !confirm(t('Close this conversation? It is gone for good.'))) return;
  await api(`/conversations/${id}`, { method: 'DELETE' });
  state.conversations = state.conversations.filter((c) => c.id !== id);
  const next = state.conversations.find((c) => !c.archivedAt);
  if (next) await openConversation(next.id);
  else await newConversation();
});

const sidebarUI = initSidebar({ main: $('#main'), sidebar: $('#sidebar'), toggle: $('#toggle-sidebar'), close: $('#close-sidebar'), scrim: $('#sidebar-scrim') });
// The sidebar's places: pinned ones, the rest under More (web/nav.js).
initNav();
// T209 D: + New's menu (Chat, Project, Group chat, Off the record, Never stored) and the Simple or Expert switch.
initMainNav({ neverStored: () => void newConversation(null, true, true), closeMenus: () => closeMenus() });
// T209 D: All places lists the Library's own places too; Projects lists every project (web/nav.js).
setPlaceSources({
  extras: [
    { id: 'journal', section: 'life', icon: 'mic', label: () => t('Journal'), line: () => t('A one-minute voice journal, kept in your own sealed book'), run: () => void openJournal() },
    { id: 'study', section: 'life', icon: 'book', label: () => t('Study'), line: () => t('Flashcards and quizzes from your documents'), run: () => void openStudy() },
    { id: 'scan', section: 'life', icon: 'camera', label: () => t('Scan pages'), line: () => t('Photograph pages into one PDF in the Library'), run: () => void openScan() },
    { id: 'apps', section: 'make', icon: 'monitor', label: () => t('My apps'), line: () => t('The small apps she built for you'), run: () => void openMyApps() },
    { id: 'meetings', section: 'make', icon: 'group', label: () => t('Meetings'), line: () => t('Notes, decisions and action items from a meeting'), run: () => void openMeetingsView(), show: () => !isMember() },
    { id: 'waiting', section: 'plan', icon: 'reminder', label: () => t('Waiting on you'), line: () => t('Everything that waits on you, in one list'), run: () => void openWaiting() },
  ],
  projects: () => (state.projects ?? []).filter((p) => !p.builtin && !p.hidden && p.status === 'active').map((p) => ({ id: p.id, name: p.name, line: p.description ?? '' })),
  openProject: (id) => {
    closeSidebar();
    void openProjectPage(id);
  },
  newProject: () => $('#new-project').click(),
});
initTidy();
initSharedProjects({ openProject: (id) => { $('#settings')?.close(); void openProjectPage(id); } }); // U4.26
// docs/PERFORMANCE.md: html.modal-open while a window is open (the background rests; no page-wide :has()).
watchModal();
void loadHowto().then(() => mountViewHowtos(t));
initLook();
initOrbs();
// A1: her living picture (web/avatar.js): header, sidebar, Today, her panel, her page, calls.
initAvatar();
// W1.4: her picture on a device with no pick follows the persona style (web/comes-across.js).
addEventListener('sara-herface', () => state.lastFace && setFace(state.lastFace));
void initComesAcross();
// V4e: the counts and line draws that make Today feel alive (still with reduced motion or Motion: Off).
initMotion();
initMemoryMap({ api, openNote: (id) => void openMemory({ focus: id }) });
// Phase 75 (stage 2): her panel (web/her-panel.js) and the command bar (web/command-bar.js).
initHerPanel({
  api,
  conv: () => state.conv,
  messages: () => state.messages,
  isGroup,
  faceUrl,
  currentCompanion: () => state.companions?.companions.find((c) => c.current)?.id ?? null,
  convFacts,
  memKind: (k) => t(MEM_KIND_LABEL[k] ?? k),
  // Phase 85: "Remembered on her own" chips in the panel (web/recall-view.js).
  recallChip: (it, o = {}) => recallChip(it, { ...o, api }),
  openSara: () => openSara(),
  openToday: () => openToday(),
  openPlanner: (tab) => (tab ? openPlannerTab(tab) : $('#open-planner').click()),
  openConvSettings: () => $('#conv-settings-btn').click(),
  jumpTo: (convId, msgId) => openAtMessage(convId, msgId),
  openMemory: (text) => {
    $('#open-memory').click();
    setTimeout(() => {
      $('#mem-q').value = String(text ?? '').split(/\s+/).slice(0, 6).join(' ');
      $('#mem-q').dispatchEvent(new Event('input'));
    }, 60);
  },
});
/** A control can be used here (not hidden for this person, the demo or this device). */
const usable = (n) => Boolean(n) && !n.hidden && !n.closest('[hidden]:not(#side-more-menu):not(.side-tools)') && getComputedStyle(n).display !== 'none' && !(isMember() && n.closest('[data-owner-only]'));
/** A place's line under its name: its tooltip without the name or the shortcut again. */
const placeSub = (btn) => {
  const name = btn.querySelector('span')?.textContent?.trim() ?? '';
  const sub = btn.title.replace(/\s*\((Alt|Ctrl)\+[^)]*\)$/, '').trim();
  const rest = sub.toLowerCase().startsWith(`${name.toLowerCase()}:`) ? sub.slice(name.length + 1).trim() : sub;
  return rest.toLowerCase() === name.toLowerCase() ? '' : rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
};
// D3: a feature's own place brings its shortcut and icon (src/features/<name>.ts `view`; T95: Calendar).
const placeKey = { ...viewMap('key'), today: 'Alt+T', planner: 'Alt+P', memory: 'Alt+M', library: 'Alt+L', scrapbook: 'Alt+B', story: 'Alt+Y', team: 'Alt+G', findings: 'Alt+I', evals: 'Alt+V' };
// 2.8: icon names from web/icons.js (the command bar draws them as line icons).
/** V4a: a setting's current value for the command bar's preview (a list, a box, a switch). */
function settingPreview(n) {
  const c = n.querySelector('input, select, textarea') ?? n.nextElementSibling?.querySelector?.('input, select, textarea');
  if (!c) return null;
  const now = c.tagName === 'SELECT' ? (c.selectedOptions[0]?.textContent ?? '') : c.type === 'checkbox' ? (c.checked ? t('On') : t('Off')) : c.type === 'password' ? (c.value ? '••••' : t('Not set')) : (c.value || t('Not set'));
  return { kv: [[t('Now'), now.trim().slice(0, 60)]], lines: [t('Opens it with this setting highlighted.')] };
}
/** V4a: what a place holds, for the command bar's preview (only counts the app can read cheaply). */
async function placePreview(dest) {
  if (dest === 'today' || dest === 'planner') {
    const r = await api('/today?parts=day').catch(() => null);
    if (!r?.agenda) return null;
    return { kv: [[t('To-dos open'), r.agenda.tasks?.length ?? 0], [t('Reminders today'), r.agenda.reminders?.length ?? 0], [t('Done today'), r.agenda.doneToday ?? 0]] };
  }
  if (dest === 'team' && !isMember()) {
    const r = await api('/workers').catch(() => null);
    if (!r) return null;
    return { kv: [[t('Workers'), r.workers?.length ?? 0], [t('Working now'), (r.workers ?? []).filter((w) => w.running).length], [t('Failed jobs'), r.failed?.length ?? 0]] };
  }
  if (dest === 'memory' || dest === 'library') return { kv: [[t('Conversations'), state.conversations.filter((c) => !c.archivedAt).length], [t('Projects'), (state.projects ?? []).filter((p) => !p.builtin && !p.hidden).length]] };
  return null;
}
const PLACE_ICON = { ...viewMap('icon'), projects: 'project', today: 'today', planner: 'planner', memory: 'memory', library: 'library', scrapbook: 'scrapbook', moments: 'moments', story: 'story', team: 'team', addons: 'puzzle', findings: 'shield', evals: 'flask' };
initCommandBar({
  api,
  places: () => [
    ...[...document.querySelectorAll('#side-nav .side-dest')]
      .map((row) => ({ row, btn: row.querySelector('.side-go') }))
      .filter(({ row, btn }) => btn && !(isMember() && row.hasAttribute('data-owner-only')) && getComputedStyle(row).display !== 'none')
      .map(({ row, btn }) => ({ key: `place:${row.dataset.dest}`, icon: PLACE_ICON[row.dataset.dest] ?? 'dot', label: btn.querySelector('span')?.textContent?.trim() || row.dataset.dest, sub: placeSub(btn), hint: placeKey[row.dataset.dest] ?? '', run: () => btn.click(), preview: () => placePreview(row.dataset.dest) })),
    { key: 'place:her', icon: 'heart', label: t('Her page'), sub: t('Her day, mood and character'), hint: 'Alt+H', run: () => openSara() },
    { key: 'place:settings', icon: 'settings', label: t('Settings'), hint: 'Ctrl+,', run: () => openSettings() },
    { key: 'place:help', icon: 'help', label: t('Help'), sub: t('Tours and the guide'), run: () => $('#open-help').click() },
    // 3.1.1: Ctrl K finds the move-in by "move in", "import hermes", "import openclaw" (owner only).
    ...(isMember() ? [] : [{ key: 'place:movein', icon: 'heart', label: t('Move in from another agent'), sub: t('Bring her over from Hermes Agent or OpenClaw'), words: 'move in import hermes agent openclaw migrate bring her over old assistant', run: () => openSettings('dh-movein') }]),
    // Phase 111 (TD1): Customise Today (reorder, resize and hide its tiles).
    { key: 'place:today-customise', icon: 'sliders', label: t('Customize Today'), sub: t('Move, resize or hide tiles'), run: async () => { await openToday(); openTodayCustomise(); } },
  ],
  conversations: () =>
    state.conversations
      .filter((c) => !String(c.channel ?? '').startsWith('import-'))
      .sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)))
      .map((c) => ({ key: `conv:${c.id}`, icon: c.offRecord ? 'offrecord' : isGroup(c) ? 'group' : 'chat', label: c.title || t('New conversation'), sub: c.archivedAt ? t('Archived') : '', raw: true, run: () => { closeSidebar(); return openConversation(c.id); } })),
  // V3 §2: every project (its page), like the sidebar's Projects section.
  projects: () => (state.projects ?? []).filter((p) => !p.builtin && !p.hidden).map((p) => ({ key: `project:${p.id}`, icon: 'folder', label: p.name, sub: t('Project'), raw: true, run: () => { closeSidebar(); return openProjectPage(p.id); } })),
  settings: () => settingsPages().map((p) => ({ key: `settings:${p.dataset.page}`, icon: 'settings', label: t(p.dataset.title), sub: t(p.dataset.group), run: () => openSettings(p.dataset.page) })),
  // The Settings window's own tiered search for pages, plus every setting's label on its own.
  searchSettings: (q) => {
    nameNow(); // D7: Settings' words in her name and the app language before they are searched
    const pages = settingsPages();
    const pageItem = (p) => ({ key: `settings:${p.dataset.page}`, icon: 'settings', label: t(p.dataset.title), sub: t(p.dataset.group), run: () => openSettings(p.dataset.page) });
    // Pages: the ones whose name fits first, then the Settings window's tiered search.
    const named = pages.filter((p) => cmdScore(q, t(p.dataset.title), p.dataset.title));
    const tiered = matchSettings(q, pages).filter((p) => !named.includes(p));
    const seen = new Set();
    const labels = [];
    for (const p of pages) {
      for (const n of p.querySelectorAll('label, h3, h4, legend')) {
        // The label's own words: without the choices of a list inside it or its ? button.
        const words = n.cloneNode(true);
        for (const x of words.querySelectorAll('select, option, input, textarea, button, .muted')) x.remove();
        const text = words.textContent.replace(/\s+/g, ' ').replace(/[:：]\s*$/, '').trim();
        if (!text || text.length > 90 || seen.has(text)) continue;
        const sc = cmdScore(q, text);
        if (!sc) continue;
        seen.add(text);
        labels.push({ sc, key: `settings:${p.dataset.page}`, icon: 'sliders', label: text, sub: `${t(p.dataset.group)} → ${t(p.dataset.title)}`, preview: () => settingPreview(n), run: async () => {
          await openSettings(p.dataset.page);
          n.scrollIntoView({ block: 'center' });
          (n.querySelector('input, select, textarea') ?? n.nextElementSibling?.querySelector?.('input, select, textarea'))?.focus({ preventScroll: true });
          n.classList.add('cmd-found');
          setTimeout(() => n.classList.remove('cmd-found'), 2200);
        } });
      }
    }
    labels.sort((a, b) => b.sc - a.sc);
    const strong = labels.filter((x) => x.sc >= 3);
    const weak = labels.filter((x) => x.sc < 3);
    // Phase 128 (PL2b, N30): the same Elsewhere as the Settings search (Planner tabs, chat commands).
    const elsewhere = rankElsewhere(q, isMember() ? [] : slashCommands()).slice(0, 2).map((h) => ({ key: `elsewhere:${h.id}`, icon: h.id.startsWith('planner') ? 'calendar' : 'chat', label: h.label.map((x) => (x.startsWith('/') ? x : t(x))).join(' → '), sub: h.detail ?? t('Elsewhere'), run: () => openSearchPlace(h.id) }));
    // 3.3.0 (ezplain): everyday words ("bigger text", "delete a chat", "cost") answer first.
    const plain = everydayFor(q)
      .map((e) => (e.page ? pages.find((p) => p.dataset.page === e.page) : e))
      .filter(Boolean)
      .map((x) => (x.dataset ? pageItem(x) : { key: `elsewhere:${x.place}`, icon: 'chat', label: everydayText(x.place)[0], sub: everydayText(x.place)[1], run: () => openSearchPlace(x.place) }))
      // T45: the answer to the words typed, so its group leads the bar (command-bar.js orderGroups).
      .map((x) => ({ ...x, fit: 5 }));
    const keys = new Set(plain.map((x) => x.key));
    return [...plain, ...named.slice(0, 3).map(pageItem).filter((x) => !keys.has(x.key)), ...elsewhere.filter((x) => !keys.has(x.key)), ...strong.slice(0, 4), ...tiered.slice(0, 2).map(pageItem).filter((x) => !keys.has(x.key)), ...weak].slice(0, 6);
  },
  // V4a: any typed text can go to her as a message from the bar.
  ask: (q) => (q && !state.conv?.readOnly ? { key: 'ask', icon: 'chat', label: t('Ask {name}: “{q}”', { name: currentIdentity().name, q }), raw: true, preview: () => ({ lines: [t('She answers in this chat.')] }), run: async () => {
    await askInChat(q);
    $('#composer').requestSubmit();
  } } : null),
  actions: () => {
    const list = [];
    const add = (key, icon, label, run, hint = '', words = '', preview = undefined) => list.push({ key: `action:${key}`, icon, label, run, hint, words, ...(preview ? { preview } : {}) });
    // 3.0.3: a step waiting for your OK can always be answered from here, wherever its card is.
    for (const a of approvalAnswers()) add(`approval:${a.key}`, a.icon, a.label, a.run, '', t('waiting approvals approve allow deny ok'), () => ({ lines: [a.what] }));
    if (usable($('#new-chat'))) add('new', 'edit', t('New conversation'), () => $('#new-chat').click(), 'Alt+N');
    if (usable($('#new-project'))) add('project', 'project', t('New project'), () => $('#new-project').click());
    if (usable($('#new-offrecord'))) add('offrecord', 'offrecord', t('Off the record'), () => $('#new-offrecord').click(), '', t('private conversation not saved'));
    if (usable($('#new-offrecord'))) add('neverstored', 'offrecord', t('Never stored'), () => newConversation(null, true, true), '', t('private conversation nothing written no log'));
    if (usable($('#new-group'))) add('group', 'group', t('New group chat'), () => $('#new-group').click());
    if (usable($('#call'))) add('call', 'phone', t('Start a call'), () => $('#call').click(), '', t('voice talk'));
    if (usable($('#video-call-btn'))) add('video', 'video', t('Start a video call'), () => $('#video-call-btn').click());
    for (const c of state.companions?.companions ?? []) if (!c.current) add(`companion:${c.id}`, 'switch', t('Switch to {name}', { name: c.name }), () => switchCompanion(c.id), '', t('switch companion'));
    // T209 D: Simple or Expert for the whole app.
    const expertNow = uiLevelNow() === 'expert';
    add('level', 'sliders', expertNow ? t('Switch to Simple') : t('Switch to Expert'), () => void setUiLevel(expertNow ? 'simple' : 'expert').catch(() => {}), '', t('simple expert beginner advanced developer places show everything'), () => ({ change: { from: expertNow ? t('Expert view') : t('Simple view'), to: expertNow ? t('Simple view') : t('Expert view') }, lines: [t('Simple shows the everyday places; Expert shows everything.')] }));
    const light = document.documentElement.dataset.theme === 'light';
    add('theme', light ? 'moon' : 'sun', light ? t('Switch to Night') : t('Switch to Day'), () => {
      const sel = $('#ap-theme');
      sel.value = light ? 'dark' : 'light';
      sel.dispatchEvent(new Event('change'));
    }, '', t('switch theme dark light'), () => ({ change: { from: light ? t('Day') : t('Night'), to: light ? t('Night') : t('Day') }, lines: [t('The whole app on this device, at once.')] }));
    add('panel', 'panel', panelOpen() ? t('Fold her panel away') : t('Show her panel'), () => togglePanel(), 'Ctrl+\\', '', () => ({ change: { from: panelOpen() ? t('Shown') : t('Folded away'), to: panelOpen() ? t('Folded away') : t('Shown') } }));
    // V4a: the background field's motion (this device) and Token Saver (the owner's spend setting).
    const still = document.documentElement.dataset.motion === 'off';
    add('motion', 'sliders', still ? t('Turn background motion on') : t('Turn background motion off'), () => {
      const sel = $('#ap-motion');
      sel.value = still ? 'on' : 'off';
      sel.dispatchEvent(new Event('change'));
    }, '', t('background field animation motion still calm'), () => ({ change: { from: still ? t('Off') : t('On'), to: still ? t('On') : t('Off') }, lines: [t('The faint light behind the app. Your system’s reduce motion setting always stops it.')] }));
    if (!isMember() && !document.body.classList.contains('demo')) {
      add('saver', 'sliders', t('Token Saver on or off'), async () => {
        const r = await api('/spend');
        await api('/spend', { method: 'PUT', body: { tokenSaver: { mode: r.saver?.on ? 'off' : 'on' } } });
        $('#cmd-status').textContent = r.saver?.on ? t('Token Saver is off.') : t('Token Saver is on.');
      }, '', t('token saver cheaper shorter replies spend cost'), async () => {
        const r = await api('/spend');
        return { change: { from: r.saver?.on ? t('On') : t('Off'), to: r.saver?.on ? t('Off') : t('On') }, lines: [t('Shorter replies, a smaller history and a cheaper route. Change it any time in Data and health → Usage and costs.')] };
      });
    }
    add('colour', 'sliders', t('Change her color'), async () => {
      await openSettings('you-appearance');
      $('#ap-swatches')?.scrollIntoView({ block: 'center' });
    }, '', t('accent color color hue her color'), () => ({ kv: [[t('Now'), $('#ap-accent')?.selectedOptions?.[0]?.textContent ?? '']], lines: [t('One color for the whole app, her glow and the background. Text stays readable whatever you pick.')] }));
    // 3.0.3: making a sign-in code for a new phone or computer, from anywhere (it starts the code).
    if (!isMember() && !document.body.classList.contains('demo')) add('pair', 'phone', t('Add a phone or computer'), () => startPairing(), '', t('pair pairing code sign in another device add device add phone add computer desktop app QR'), () => ({ lines: [t('Makes a one-time code and QR that sign in your phone or another computer, without the owner token.')], kv: [[t('Where'), devicesPath(t)]] }));
    // 3.3.0: the phone app and away from home, from anywhere.
    if (!isMember() && !document.body.classList.contains('demo')) {
      add('away', 'phone', t('Use {brand} away from home'), () => openAway(), '', t('away from home tailscale use on my phone outside anywhere remote reach her from my phone when I am out'), () => ({ lines: [t('Three steps with Tailscale, a free app that links your own devices, so your phone reaches {brand} from anywhere.')], kv: [[t('Where'), t('Settings → Connections → Apps and services → Tailscale')]] }));
      add('phone-app', 'phone', t('Connect the {brand} phone app'), async () => {
        await openSettings('co-phone');
        $('#reach-phone')?.scrollIntoView({ block: 'start' });
      }, '', t('phone app android app get the app install on my phone connect my phone put her on my phone'));
    }
    // V3 §2: the Settings home, Appearance and Find a setting, wherever you are.
    add('settings-home', 'settings', t('All settings'), () => openSettings('home'), 'Ctrl+,', t('settings home index every page'));
    add('appearance', 'sliders', t('Appearance'), () => openSettings('you-appearance'), '', t('theme palette color dark light look'));
    add('accessibility', 'sliders', t('Accessibility'), () => openSettings('you-appearance'), '', t('accessibility dyslexia reduce motion large layout line focus screen reader'));
    add('reset-look', 'undo', t('Reset the look to the defaults'), async () => {
      await openSettings('you-appearance');
      $('#ap-reset').click();
    }, '', t('appearance theme defaults'));
    add('find-setting', 'search', t('Find a setting'), async () => {
      await openSettings('home');
      $('#settings-search').focus();
    });
    if (usable($('#server-btn'))) add('servers', 'server', t('Open Your Saras'), () => $('#server-btn').click(), '', t('servers switch'));
    // 3.0.3: outside Classic on wider screens the bar itself is the search (the sidebar box is gone).
    if (usable($('.side-search'))) add('search', 'search', t('Search messages, memories and notes'), () => {
      sidebarUI.open();
      $('#conv-search').focus();
    });
    add('tour', 'compass', t('Show me around'), () => runTour('first'), '', t('tour'));
    return list;
  },
});
// Navigation keeps focus with the page or dialog it opens.
const closeSidebar = () => sidebarUI.close({ restoreFocus: false });
// V4a (docs/ops/V4_DESIGN.md): the live status strip, At a glance and the background field (web/v4.js).
initV4({
  api,
  isMember,
  demo: () => document.body.classList.contains('demo'),
  messages: () => state.messages,
  conv: () => state.conv,
  streaming: () => Boolean(state.streaming || state.watch),
  panelOpen: () => panelOpen(),
  openPanel: () => openPanel({ focus: false }),
  openTeam: () => $('#open-team').click(),
  openResearch: async () => {
    await openLibrary();
    (await import('./research.js')).openResearch();
  },
  openConversation: (id) => openConversation(id),
  openRun: (id) => showRun(id),
  openSettings: (page) => openSettings(page),
  openSara: () => openSara(),
  openPlanner: () => $('#open-planner').click(),
  openMemory: () => openMemory(),
  openCommandBar: () => openCommandBar(),
});
// T63 (owner, 2026-11-28): the one model control, in the message box (web/chat-model.js).
const chatModel = initChatModel({
  api,
  conv: () => state.conv,
  providers: () => state.providers,
  isGroup,
  demo: () => document.body.classList.contains('demo'),
  streaming: () => Boolean(state.streaming),
  modelViewFor: (id) => modelViewFor(id),
  setConv: (patch) => {
    if (!state.conv) return;
    state.conv = { ...state.conv, ...patch };
    state.conversations = state.conversations.map((x) => (x.id === state.conv.id ? { ...x, ...patch } : x));
    renderConvSummary();
  },
  // Her panel's This conversation → Model names the same model as the chip.
  // T133: the header's "… thinking" follows whether the next model takes a level at all.
  changed: () => renderConvSummary(),
  notice: (text) => append(bubble('notice', text, 'command-reply')),
  error: (message) => append(bubble('error', message)),
  closeOthers: () => {
    closeComposerMenu();
    chatThink.close();
  },
});
function closeComposerMenu() {
  $('#composer-menu').hidden = true;
  $('#composer-plus').setAttribute('aria-expanded', 'false');
  $('#composer-plus').classList.remove('on');
}
// T133 (owner, 2026-11-30): the thinking switch beside the model chip (web/chat-think.js). It writes this
// chat's own level, the same value as Chat settings → Thinking and the header's "… thinking".
const chatThink = initChatThink({
  api,
  conv: () => state.conv,
  view: () => chatModel.view(),
  refresh: () => chatModel.refresh(),
  appLevel: () => state.providers?.thinking ?? 'balanced',
  isGroup,
  demo: () => document.body.classList.contains('demo'),
  setConv: (patch) => {
    if (!state.conv) return;
    state.conv = { ...state.conv, ...patch };
    state.conversations = state.conversations.map((x) => (x.id === state.conv.id ? { ...x, ...patch } : x));
    renderConvSummary();
  },
  error: (message) => append(bubble('error', message)),
  closeOthers: () => {
    closeComposerMenu();
    chatModel.close?.();
  },
});
// Phase 75 (stage 3): Today's tiles (web/today.js) and the phone's bottom bar (web/bottom-bar.js).
/** Phase 111: Today's date words, set once loadToday's helpers exist (initToday runs before them). */
const TODAY_FMT_LATE = { fmtDue: (iso) => fmtDue(iso), inDaysWords: (n) => inDaysWords(n) };
/** Puts words in the message box for the owner to check and send (smart-home asks from Today). */
async function askInChat(text) {
  if (!state.currentId || state.conv?.offRecord) await newConversation();
  $('#input').value = text;
  $('#input').dispatchEvent(new Event('input'));
  $('#input').focus();
}
// Phase 101 (ST6): Memory → People (web/people.js).
initPeople({ jumpTo: (convId, msgId) => openAtMessage(convId, msgId), openMemory: () => openMemory({ tab: 'people' }) });
// N6: Settings → You → What Sara knows (web/facts.js).
initFacts({ jumpTo: (convId, msgId) => openAtMessage(convId, msgId), ask: askInChat, openErrands: () => void openErrands() });
// Phase 110 (CH4): the room window opens the room's archive in the Library and the People cards it proposed.
initRooms({ openArchive: (roomId) => void openArchives(roomId), openPerson: (id) => void showPerson(id) });
initToday({
  api,
  status: (msg) => ($('#td-status').textContent = msg),
  member: isMember,
  demo: () => document.body.classList.contains('demo'),
  openConversation: (id) => openConversation(id),
  openSettings: (page) => openSettings(page),
  ask: askInChat,
  openCard: (boardId, ref) => openCardOnBoard(boardId, ref),
  // T207 (item 2): the Dev log tile opens a project's home.
  openProject: (id) => openProjectPage(id),
  openWaiting: () => (closeToday({ focus: false }), void openWaiting()),
  // Phase 103: Today's "Her plans" tile (web/agenda.js).
  renderPlans: (plans, head) => renderPlansTile(plans, head),
  renderWatching: (part, head) => renderWatchingTile(part, head),
  renderStocks: (part, head) => renderStocksTile(part, head),
  renderAutomations: (part, head) => renderAutomationsTile(part, head),
  renderErrands: (part, head) => renderErrandsTile(part, head),
  renderGoals: (part, head) => renderGoalsTile(part, head),
  renderStudy: (part, head) => renderStudyTile(part, head),
  renderHabits: (part, head) => renderHabitsTodayTile(part, head),
  renderLater: (part, head) => renderLaterTodayTile(part, head),
  renderPeopleDue: (part, head) => renderPeopleDueTile(part, head, () => (peopleShowAttention(), openMemory({ tab: 'people' }))),
  renderMeetings: (part, head) => renderMeetingsTile(part, head),
  renderTrips: (part, head) => renderTripsTile(part, head),
  renderFamily: (part, head) => renderFamilyTile(part, head),
  // T207 C: Focus and plan (web/day-flow.js).
  renderDayFlow: (head) => renderDayTile(head),
  renderIntent: (head) => void intentRenderTile(head),
  renderInbox: (part, head) => renderInboxTile(part, head, dateCard),
  renderPhotos: renderTodayPhotos,
  // Phase 111 (TD1): the tiles that moved here from loadToday, and the layout (web/today-layout.js).
  renderMoments: renderTodayMoments,
  showPerson: (id) => showPerson(id),
  openRoom: (id) => {
    closeToday({ focus: false });
    void openRoom(id);
  },
  openHerPlans: () => {
    closeToday({ focus: false });
    void openHerPlans();
  },
  modelText: (n) => `🔄 ${modelNoticeText(n)}`,
  tileMenu: (tile) => tileMenu(tile),
  savePrefs: (patch) => savePrefs(patch),
  reloadParts: (parts) => reloadParts(parts),
  editing: () => todayEditing(),
  fmt: TODAY_FMT_LATE,
  // Phase 112 (TD2): phones and tablets: open/closed sections per form factor, headings' names, pull to refresh.
  saveCollapsed: (form, list) => saveTodayCollapsed(form, list),
  tileTitle: (id) => tileTitle(id),
  refresh: () => loadToday(true),
});
initTodayLayout({ api, status: (msg) => ($('#td-status').textContent = msg), member: isMember, demo: () => document.body.classList.contains('demo'), data: () => todayData(), reloadParts: (parts) => reloadParts(parts) });
// Phase 103 (ST8): Planner → Her plans and the chat's "Why I'm writing" line (web/agenda.js).
initAgenda({
  api,
  openConversation: (id) => {
    $('#planner').close();
    void openConversation(id);
  },
  openPlanner: async (tab) => {
    if (!$('#planner').open) await openPlanner();
    document.querySelector(`#planner .tab[data-tab="${tab}"]`)?.click();
  },
  refreshToday: () => {
    if (todayOpen()) void loadToday();
  },
});
initBottomBar({
  openToday: () => openToday(),
  // T95: the bar's Chat leaves the Calendar too.
  closeToday: (o) => {
    closeCalendar({ focus: false });
    closeToday(o);
  },
  todayOpen,
  openPlanner: () => $('#open-planner').click(),
  openMore: () => {
    sidebarUI.open();
    setMore(true);
  },
  closeSidebar,
});

// ---------- messages ----------
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      // P3FIXES: keep the button's own nodes (an icon button lost its icon after "Copied").
      const was = [...btn.childNodes];
      btn.textContent = t('Copied');
      setTimeout(() => btn.replaceChildren(...was), 1200);
    }
  } catch {
    /* clipboard blocked */
  }
}

/** Renders an assistant reply's Markdown into its bubble (safe: DOM nodes only). */
function setReply(div, raw, { partial = false } = {}) {
  if (!partial) div._raw = raw;
  let body = div.querySelector(':scope > .md');
  if (!body) {
    body = el('div', 'md');
    div.prepend(body);
  }
  const md = (s) => toDom(parseMd(s.trimEnd()), document, { onCopy: copyText, copyLabel: t('Copy') });
  // LAGFIX (docs/design/LAGFIX.md): while she streams, finished blocks are drawn once; only the last one again.
  if (partial) return streamBlocks(body, raw, md);
  body._sb = null;
  body.replaceChildren(md(raw));
  // T207 item 8: ```mermaid blocks become diagrams (Mermaid loads the first time one is shown).
  drawMdDiagrams(body);
}

// While streaming, re-render at most once per frame.
// Phase 27: optional human-feeling typing (Settings → Appearance). A short pause before she
// starts, a varied pace, small pauses after commas and sentences; long replies catch up faster.
// C6 (web/human-typing.js): the first pause grows with the reply, a long one pauses after a
// paragraph or two, and never in a coding chat, a call or spoken replies.
const humanTyping = () =>
  typingOn({ choice: localStorage.getItem(TYPING_KEY), coding: $('#main')?.classList.contains('coding-chat'), voice: voiceOn(), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
function typeReply(div, raw) {
  div._raw = raw;
  if (div._typer) return;
  div._shown ??= 0;
  div._born ??= Date.now();
  const tick = () => {
    const target = div._raw ?? '';
    // "typing…" first, longer for a longer reply (more of it has arrived meanwhile).
    if (!div._shown && !document.hidden && Date.now() - div._born < startPause(target.length)) {
      div._typer = setTimeout(tick, 120);
      return;
    }
    if (div._shown >= target.length) {
      div._typer = null;
      for (const r of div._typed?.splice(0) ?? []) r();
      return;
    }
    const backlog = target.length - div._shown;
    const from = div._shown;
    // Nobody is watching (tab in the background, where timers crawl): show it all.
    if (document.hidden) div._shown = target.length;
    else div._shown = Math.min(target.length, div._shown + 1 + Math.floor(Math.random() * 3) + Math.floor(backlog / 250));
    // A long reply stops after a paragraph, as if the rest came as her next message.
    const part = document.hidden ? undefined : partBreaks(target).find((p) => p > from && p <= div._shown);
    if (part) div._shown = part;
    // P3FIXES: scrolled up to read? The text keeps coming without pulling the view down.
    // LAGFIX: block by block, and "at the newest line" from the scroll tracker (no layout read first).
    const box = $('#messages');
    streamFrame(box, () => setReply(div, target.slice(0, div._shown), { partial: true }), followTracker(box).at);
    const last = target[div._shown - 1];
    const delay = part ? PAUSE.partMs + Math.random() * 500 : backlog > 600 ? 20 : /[.!?…]/.test(last) ? 220 + Math.random() * 260 : /[,;:]/.test(last) ? 90 + Math.random() * 90 : last === '\n' ? 160 : 28 + Math.random() * 40;
    div._typer = setTimeout(tick, delay);
  };
  div._typer = setTimeout(tick, div._shown ? 0 : PAUSE.minMs);
}
/** Resolves when a typed reply has caught up (at once if it isn't typing). */
function typedOut(div) {
  return div?._typer ? new Promise((r) => (div._typed ??= []).push(r)) : Promise.resolve();
}
/** Show the whole reply now (a tool started, the reply was stopped…). */
function finishTyping(div) {
  if (!div?._typer) return;
  clearTimeout(div._typer);
  div._typer = null;
  div._shown = (div._raw ?? '').length;
  for (const r of div._typed?.splice(0) ?? []) r();
}

function queueReply(div, raw) {
  if (humanTyping()) return typeReply(div, raw);
  div._raw = raw;
  // LAGFIX (docs/design/LAGFIX.md): drawn ~20 times a second (not per token or frame), block by block, and
  // "is he at the newest line" comes from the scroll tracker, so a draw reads layout once (the scroll after it).
  const box = $('#messages');
  div._paint ??= paced(() => {
    if (!div.classList.contains('typing')) return; // the reply ended meanwhile: its full draw is there
    streamFrame(box, () => setReply(div, div._raw, { partial: true }), followTracker(box).at);
  });
  div._paint();
}

function bubble(role, text, kind, id, images = [], docs = []) {
  const div = document.createElement('div');
  if (id) div.dataset.id = id;
  div.className = `msg ${role}${kind ? ` ${kind}` : ''}`;
  // R9 (docs/ACCESSIBILITY.md): a screen reader says who wrote each message (#messages is aria-live polite).
  if (role === 'user' || role === 'assistant') {
    div.setAttribute('role', 'article');
    div.setAttribute('aria-label', role === 'user' ? t('You said') : t('{name} said', { name: currentIdentity().name || t('Sara') }));
  }
  if (role === 'assistant') setReply(div, text);
  else div.textContent = (text === '(photo)' && images.length) || (text === '(document)' && docs.length) ? '' : text;
  // Phase 113: "Report this" on an error notice opens Report a problem with the error filled in.
  if (role === 'error' && hubReady && !document.body.classList.contains('demo') && text) div.append(' ', reportThisButton(String(text), state.currentId));
  // Phase 44: documents shared with the message (open them in her library).
  if (docs.length) {
    const row = el('div', 'msg-docs');
    for (const d of docs) {
      const chip = el('button', 'doc-chip', `📄 ${d.name}`);
      chip.type = 'button';
      chip.title = d.keep ? t('In her library') : t('Shared in this chat only');
      // T90: it opens in the viewer beside the chat (the Library has it too).
      chip.addEventListener('click', () => openViewer({ type: 'lib', id: d.id, name: d.name }));
      row.append(chip);
    }
    div.prepend(row);
  }
  // T90: in the message, sized to the column; a tap shows it large with Download (web/media-inline.js).
  if (images.length) div.prepend(mediaRow(images.map((src) => ({ kind: 'image', src, download: src, name: role === 'user' ? t('Your photo') : t('Picture') })), `msg-photos${images.length === 1 ? ' one' : ''}`));
  return div;
}

function msgActions(div, m, { last, lastUser, other = false }) {
  const bar = el('div', 'msg-actions');
  // Phase 75: who and when, shown with the actions (on hover, long-press or the ⋯ button).
  const when = msgTime(m.createdAt);
  if (m.role === 'assistant' && !m.meta?.speaker) bar.append(el('span', 'msg-meta', when ? `${currentIdentity().name || t('Sara')} · ${when}` : currentIdentity().name || t('Sara')));
  else if (when) bar.append(el('span', 'msg-meta', when));
  // Phase 114 (PL1c, V9): one outline icon per action (icons.js), each with a label and a tooltip;
  // the model name is a quiet chip at the end.
  const act = (name, label, cls = '') => {
    const b = el('button', `ghost small msg-ic${cls ? ` ${cls}` : ''}`);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.append(icon(name) ?? label);
    return b;
  };
  if (m.role === 'assistant') {
    const copy = act('copy', t('Copy this reply'));
    copy.addEventListener('click', () => copyText(div._raw ?? m.content, copy));
    bar.append(copy);
    if (m.meta?.voiceNote) {
      // Phase 26: a missed call's message, in her voice.
      const play = act('play', t('Hear her message'));
      play.addEventListener('click', () => speaker.say(m.content));
      bar.prepend(play);
    }
    if (last) {
      const again = act('update', t('Ask Sara to answer your last message again'));
      again.addEventListener('click', () => regenerate());
      bar.append(again);
    }
    if (m.id) {
      // Phase 19: flag an offensive or harmful reply (kept on your server; sent to the app's developer).
      const flag = act('flag', m.meta?.reported ? t('⚑ Reported') : t('Report this reply'), m.meta?.reported ? 'on' : '');
      flag.disabled = Boolean(m.meta?.reported);
      flag.addEventListener('click', () => openReport(m, flag));
      bar.append(flag);
    }
    // D8: a second opinion from two other models (web/second-opinion.js).
    if (!state.conv?.offRecord && !state.conv?.partner && !other) { const so = secondOpinionButton(div, m, act, state.currentId); if (so) bar.append(so); }
    // fixreceipts: asked in words, her reply shows the same plan card for her previous reply.
    if (!state.conv?.offRecord && !state.conv?.partner && !other && m.meta?.secondOpinionOffer) secondOpinionOffer(div, m, state.currentId);
  }
  if (m.role === 'user' && m.content?.trim()) {
    // P3FIXES: his own message can be copied too (to reuse a long request).
    const copy = act('copy', t('Copy this message'));
    copy.addEventListener('click', () => copyText(m.content, copy));
    bar.append(copy);
  }
  if ((m.role === 'assistant' || m.role === 'user') && m.id && !state.conv?.partner) {
    // Phase 22: pin to the top of the conversation (📌 = pin).
    const on = m.meta?.pinned === true;
    const pin = act('pin', on ? t('Unpin') : t('Pin to the top of this conversation'), on ? 'on' : '');
    pin.addEventListener('click', () => setPinned(m, !(m.meta?.pinned === true), pin));
    bar.append(pin);
    // Another companion's line in a group chat is hers to keep, not this one's scrapbook moment (♡ = keep).
    if (!state.conv?.offRecord && !other) {
      const keep = act('heart', t('Keep this moment in your scrapbook'));
      keep.addEventListener('click', async () => {
        try {
          await api('/scrapbook', { method: 'POST', body: { messageId: m.id } });
          keep.classList.add('on');
          keep.setAttribute('aria-label', t('♥ Kept'));
          keep.title = t('♥ Kept');
          keep.disabled = true;
        } catch (err) {
          keep.title = err.message;
        }
      });
      bar.append(keep);
    }
    // Phase 70: a photo can go in "Our moments" by hand (e.g. from a private conversation).
    if (!state.conv?.offRecord && !other && Array.isArray(m.meta?.images) && m.meta.images.length) bar.append(addToMomentsButton(m.id));
  }
  // R1B3: the owner picks a line of a linked chat (his, hers or a guest's in the shared room) as canon.
  if (!other) { const sceneAdd = addToSceneAction(m, state.conv, act); if (sceneAdd) bar.append(sceneAdd); }
  if (m.role === 'assistant' && m.meta?.model) {
    const who = el('span', 'msg-model', m.meta.model);
    who.dataset.raw = '';
    who.title = m.meta.provider ? `${m.meta.model} · ${m.meta.provider}` : m.meta.model;
    // N1: Auto's pick says why (the reason line in the tooltip).
    if (m.meta.autoWhy) {
      who.textContent = t('{model} (Auto)', { model: m.meta.model });
      who.title += `\n${autoWhyText(m.meta.autoWhy)}`;
      if (m.meta.autoCost) who.title += `\n${t('Cost: {cost}.', { cost: pickCostTextK(m.meta.autoCost) })}`; // T212 P1
    }
    bar.append(who);
  }
  if (m.role === 'user' && lastUser) {
    const edit = act('edit', t('Change your last message and have Sara answer it again'));
    edit.addEventListener('click', () => startEdit(m.content));
    bar.append(edit);
  }
  if (bar.querySelector('button')) {
    // Phase 75: the row lives inside the message and shows on hover, focus, long-press or ⋯.
    const more = el('button', 'ghost small msg-more', '⋯');
    more.type = 'button';
    more.setAttribute('aria-label', t('Message actions'));
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMsgActions(div);
    });
    div.append(more, bar);
  }
  return bar;
}

/** Opens or closes one message's actions (touch: long-press or ⋯); only one is open at a time. */
function toggleMsgActions(div, open = !div.classList.contains('show-actions')) {
  for (const o of document.querySelectorAll('#messages .msg.show-actions')) {
    if (o === div) continue;
    o.classList.remove('show-actions');
    o.querySelector(':scope > .msg-more')?.setAttribute('aria-expanded', 'false');
  }
  div.classList.toggle('show-actions', open);
  div.querySelector(':scope > .msg-more')?.setAttribute('aria-expanded', String(open));
}

const msgTime = (iso) => {
  const d = iso ? new Date(String(iso).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(String(iso)) ? '' : 'Z')) : null;
  // P3FIXES: an older message says its day too ("Yesterday, 9:30 PM", "Nov 12, 8:00 AM").
  return d ? msgWhen(d, new Date(), locale()) : '';
};

// ---------- Phase 75: her messages, step lines and result cards ----------
const toolNamed = (name) => (TOOL_NAME[name] ? t(TOOL_NAME[name]) : '');
const newSteps = (live = false) => runTimeline(stepLine({ named: toolNamed, undo: addUndo }), { api, live });
/** Phase 78: the Run view of one reply's run. */
const showRun = (runId) => void openRunView(runId, { api, named: toolNamed });
/** Her small face at the start of a run of her messages (one companion; groups show the speaker). */
function herFace(div, start) {
  div.classList.add('her');
  if (!start || div.querySelector(':scope > .msg-face')) return;
  div.classList.add('run-start');
  const img = document.createElement('img');
  img.className = 'avatar msg-face';
  img.alt = '';
  img.src = document.querySelector('#chat-head .head-face')?.getAttribute('src') || '/sara-avatar.jpg';
  div.prepend(img, orbMount(28, { cls: 'v4-orb-face msg-orb' }));
}
const isHerBubble = (n) => n?.classList?.contains('msg') && n.classList.contains('assistant');
// V4c: a rename shows at once on this chat's earlier lines too (her name over her replies, the
// reply meta line and the AI notice); a reload draws them from the server the same way.
let shownHerName = '';
document.addEventListener('sara-identity', (e) => {
  const next = e.detail?.name;
  const prev = shownHerName;
  shownHerName = next || shownHerName;
  if (!prev || !next || prev === next) return;
  const swap = (s) => s.split(prev).join(next);
  for (const n of document.querySelectorAll('#messages .msg.assistant .msg-head-name')) if (n.textContent === prev) n.textContent = next;
  for (const n of document.querySelectorAll('#messages .msg.assistant .msg-meta')) if (n.textContent.startsWith(prev)) n.textContent = next + n.textContent.slice(prev.length);
  for (const n of document.querySelectorAll('#messages .msg.notice.disclosure')) {
    const walk = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let tn = walk.nextNode(); tn; tn = walk.nextNode()) if (tn.nodeValue.includes(prev)) tn.nodeValue = swap(tn.nodeValue);
  }
});
/**
 * V1 §5: the header's conversation chip. Sara Classic shows the long summary (mode · folder ·
 * model); the new look shows one model · workspace chip (CSS picks the span).
 */
function setConvSummary(full, chip) {
  $('#conv-summary').replaceChildren(el('span', 'cs-full', full), el('span', 'cs-chip', chip ?? full));
}
/** V1 §5: a turn's head line: name, the time (machine-readable) and how long she took. */
function turnHead(h) {
  const head = el('div', 'msg-head');
  head.dataset.raw = '';
  const time = document.createElement('time');
  time.className = 'msg-head-time';
  time.setAttribute('datetime', h.iso);
  time.textContent = msgTime(h.iso);
  head.append(el('strong', 'msg-head-name', h.name), time);
  const took = durationWords(h.ms, t);
  if (took) {
    const dur = el('span', 'msg-head-dur', took);
    dur.title = t('How long she took to answer');
    head.append(dur);
  }
  return head;
}

/** True when the conversation ends without Sara's answer (restart, error, Stop). */
function unfinished(messages) {
  const visible = messages.filter((m) => m.role !== 'notice');
  const lastMsg = visible.at(-1);
  if (!lastMsg) return false;
  if (lastMsg.role === 'user' || lastMsg.role === 'tool') return true;
  return lastMsg.role === 'assistant' && Boolean(lastMsg.meta?.toolCalls?.length || lastMsg.meta?.partial);
}

function renderMessages(messages, opts = {}) {
  // R1B3: "In scene: <title>" beside the title of a linked conversation (owner only).
  renderSceneChip(state.conv);
  const box = $('#messages');
  state.messages = messages;
  // Feature 4: what the chat shows now is kept on this device for offline reading (debounced).
  if (state.conv?.id && messages.length) offlineSawChat(state.conv, messages);
  if (!messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('Say hi to Sara.');
    // Phase 114 (F13): starter chips for the use choice (not on the demo, which has its own start).
    const chips = document.body.classList.contains('demo') || !state.providers?.providers?.length ? [] : starterChips(state.usePath, 'chat', t);
    // E7: two everyday starter cards as chips too (web/try-cards.js), until used or dismissed.
    if (chips.length) chips.push(...tryNow().slice(0, 2).map((x) => ({ kind: 'prefill', label: x.title, text: x.message, id: x.id, message: x.message })));
    if (chips.length) {
      empty.classList.add('empty-start');
      const row = el('div', 'chips empty-chips');
      row.append(...chips.map((c) => starterButton(c, () => runStarter(c))));
      empty.append(row);
    }
    // Phase 114 (PL1c, S3): the chat's own "How do I…?" under the starters (web/howto.json "chat").
    if (!document.body.classList.contains('demo')) {
      empty.classList.add('empty-start');
      void loadHowto().then(() => {
        const h = howtoBlock('chat', { t });
        if (h && empty.isConnected && !empty.querySelector('.howto')) empty.append(h);
      });
    }
    box.replaceChildren(empty);
    return;
  }
  const els = [];
  const lastAssistant = messages.findLast((m) => m.role === 'assistant' && m.content.trim());
  const lastUser = messages.findLast((m) => m.role === 'user');
  // Phase 75: what she did in a turn (tools, memories) becomes one step line under the reply that
  // ends it; result cards sit where the result came; the files she changed form one card.
  let turn = null;
  const newTurn = () => ({ steps: null, files: [], filesSlot: null, mem: new Set(), saved: new Set(), runId: 0, budget: null, budgetMsg: null });
  const flush = () => {
    if (!turn) return;
    if (turn.mem.size) memoryStep((turn.steps ??= newSteps()), turn.mem.size, { ids: [...turn.mem], open: (ids) => void openMemory({ focusIds: ids }) });
    // 3.0.3: the notes she saved from this turn (now or once the memory worker read it).
    if (turn.saved.size) savedStep((turn.steps ??= newSteps()), turn.saved.size, { ids: [...turn.saved], open: (ids) => void openMemory({ focusIds: ids }) });
    // Phase 79: the reply's budget meter on its step line.
    if (turn.budget && turn.steps) setBudget(turn.steps, budgetMeter(turn.budget, { compact: true }));
    // Phase 78: "Show the run" (not on the demo, which keeps no run history for visitors).
    if (turn.runId && turn.steps && !document.body.classList.contains('demo')) runLink(turn.steps, turn.runId, showRun);
    if (turn.filesSlot) {
      const card = renderCards(turn.files)[0];
      const at = els.indexOf(turn.filesSlot);
      if (card) els[at] = card;
      else els.splice(at, 1);
    }
    if (hasSteps(turn.steps)) els.push(turn.steps);
    if (turn.last && hasSteps(turn.steps)) runLatest(turn.steps);
    // Phase 79: "Budget reached" with what was dropped; Continue only on the latest reply (it answers the last message again).
    if (turn.budget?.stage === 'reached') {
      const latest = turn.budgetMsg === lastAssistant && lastAssistant.id > (lastUser?.id ?? 0) && !document.body.classList.contains('demo') && !isGroup(state.conv);
      els.push(budgetCard(turn.budget, latest ? { onContinue: (more) => void runStream(`/conversations/${state.currentId}/continue`, { budget: more }, null) } : {}));
    }
    // G3: Go under the latest Plan first reply (one tap runs the plan with the usual approvals).
    if (turn.planFirst && turn.last && lastAssistant.id > (lastUser?.id ?? 0) && !document.body.classList.contains('demo') && !isGroup(state.conv)) {
      els.push(planGoRow({ onGo: () => void send(t('Go'), { plan: 'go' }) }));
    }
    turn = null;
  };
  let prevBubble = null;
  // Y2 (web/turn-reuse.js, docs/design/LAGFIX.md #5): the chat is drawn turn by turn. A settled turn
  // (not one of the last two) that was drawn before and has not changed keeps its elements, so the
  // redraw after a reply builds two turns instead of the whole chat (the brief freeze after each reply).
  const reuse = turnReuse(box, state.conv?.id, messages, { on: opts.reuse === true });
  for (const group of reuse.turns) {
    if (reuse.take(group, els)) {
      prevBubble = group.at(-1);
      continue;
    }
    const from = els.length;
  for (const m of group) {
    if (m.role === 'user') flush();
    turn ??= newTurn();
    // G3: a Plan first message: its reply gets the Go button when it is the latest.
    if (m.role === 'user' && m.meta?.plan === 'first') turn.planFirst = true;
    if (m.role === 'assistant' && Array.isArray(m.meta?.memoryIds)) for (const id of m.meta.memoryIds) turn.mem.add(id);
    if (m.role === 'assistant' && Array.isArray(m.meta?.savedMemoryIds)) for (const id of m.meta.savedMemoryIds) turn.saved.add(id);
    if (m.role === 'assistant' && m.meta?.runId) turn.runId = m.meta.runId;
    if (m === lastAssistant) turn.last = true;
    // V4b: the turn's clean checks verify the files she wrote (web/run-model.js).
    if (m.role === 'assistant' && m.meta?.checks?.state && turn.steps) runEvidence(turn.steps, 'checks', m.meta.checks);
    // Phase 96: a skill loaded up front for this reply.
    if (m.role === 'assistant' && typeof m.meta?.autoSkill === 'string') skillStep((turn.steps ??= newSteps()), m.meta.autoSkill);
    // Phase 98: what plugins did in this turn ("Weather alerts added a note").
    if (m.role === 'assistant' && Array.isArray(m.meta?.plugins)) for (const pe of m.meta.plugins) pluginStep((turn.steps ??= newSteps()), pluginStepWords(pe), pe.what);
    if (m.role === 'assistant' && m.meta?.budget) {
      turn.budget = m.meta.budget;
      turn.budgetMsg = m;
    }
    // Phase 77: flags and finished stops of her plan check (`meta.contradictions`), under that step.
    if (m.role === 'assistant' && Array.isArray(m.meta?.contradictions)) for (const c of m.meta.contradictions) if (c?.note && c.status !== 'open') els.push(contradictionFlag(c));
    // Phase 85: notes she remembered on her own for that step ("Not useful" lowers that trigger).
    if (m.role === 'assistant' && Array.isArray(m.meta?.recall)) for (const it of m.meta.recall) if (it?.ref) {
      els.push(recallChip(it, { api, messageId: m.id }));
      // On the step line where it happened (after the step whose result set it off).
      recallStep((turn.steps ??= newSteps()), recallKindWords(it.kind));
    }
    // Phase 80: a command tried in a sandbox copy first (what it did and what you chose).
    if (m.role === 'tool' && m.meta?.sandbox?.decision) els.push(sandboxFlag({ ...m.meta.sandbox, callId: m.meta.toolCallId }));
    // Phase 81: an install the "Known vulnerability" card stopped, and your answer.
    if (m.role === 'tool' && m.meta?.advisory?.answer) els.push(advisoryFlag({ id: m.meta.toolCallId, state: m.meta.advisory.answer === 'override' ? 'override' : 'declined', packages: (m.meta.advisory.packages ?? []).map((p) => `${p.name} ${p.version}`) }));
    // Phase 116 (§5.8): a refusal by the loop guard keeps its line after a reload.
    if (m.role === 'tool' && m.meta?.guard?.kind) els.push(guardLine({ kind: m.meta.guard.kind, count: m.meta.guard.count ?? 3, paused: false }));
    // Phase 120: the first-time card of a project (Check her edits here / Not now / Never).
    if (m.role === 'tool' && m.meta?.checksCard) els.push(checksCard(m.meta.checksCard, state.currentId));
    // R1B3 follow-up: her own canon write in a scene chat, as a chip that opens the scene card.
    const canon = m.role === 'tool' ? canonChip(m, state.conv) : undefined;
    if (canon) {
      const row = el('div', 'canon-line');
      row.append(canon);
      els.push(row);
    }
    if (m.role === 'tool') {
      addStep((turn.steps ??= newSteps()), { id: m.meta?.toolCallId, name: m.meta?.name, summary: m.meta?.summary ?? m.meta?.name, args: m.meta?.args, status: m.meta?.status ?? 'ok', output: m.content, ms: m.meta?.ms, snapshotId: m.meta?.snapshotId, timedOut: m.meta?.timedOut });
      if (m.meta?.sandbox?.decision) runEvidence(turn.steps, 'sandbox', m.meta.sandbox, m.meta.toolCallId);
      // 3.0.3: an approval nobody answered in time stays visible as its quiet, resolved card.
      if (m.meta?.timedOut && m.meta?.status === 'denied') els.push(lateApprovalCard(m.meta));
      const card = (m.meta?.status ?? 'ok') === 'ok' ? m.meta?.card : null;
      // G3: the job's task list is a checklist inside the run, not a card under the step.
      if (card?.kind === 'plan') runPlan(turn.steps, card);
      else if (card?.kind === 'file') {
        turn.files.push(card);
        if (!turn.filesSlot) els.push((turn.filesSlot = { slot: true }));
      } else if (card) {
        const c = renderCard(card);
        if (c) els.push(c);
      }
      // Phase 98: cards plugins added under this step.
      for (const pc of Array.isArray(m.meta?.pluginCards) ? m.meta.pluginCards : []) els.push(pluginResultCard(pc));
      // Phase 49: a preview link she opened gets a card that opens it beside the chat.
      if (m.meta?.name === 'preview_start' && (m.meta?.status ?? 'ok') === 'ok') {
        const pc = previewCard(m.content);
        if (pc) els.push(pc);
      }
    } else if (m.role === 'notice' && m.kind === 'compact') {
      // Phase 123: the tidy divider (Show summary, Undo) (web/lean.js).
      els.push(compactNotice(m, messages));
    } else if (persistMessage(m)) {
      // Phase 118: a goal round / repeat line, or a folded "no change" tick.
      els.push(persistMessage(m));
    } else if (m.role === 'notice' && m.kind === 'pickup') {
      // Phase 119: "↪ Continued from Telegram" with Show and Undo (web/pickup.js).
      els.push(pickupNotice(m));
    } else if (m.role === 'notice' && m.kind === 'job') {
      els.push(jobCard(m.content, m.meta?.status, m.meta));
      // A background Gmail change: its result card (done, Undo) rides on the job's notice.
      if (m.meta?.card) {
        const rc = renderCard(m.meta.card);
        if (rc) els.push(rc);
      }
    } else if (m.role === 'notice' && m.kind === 'hook') {
      // Phase 102: a webhook delivery (or its result), labelled as the webhook's, never as her.
      els.push(hookNotice(m, { openSettings: (page) => void openSettings(page) }));
    } else if (m.role === 'notice' && m.kind === 'agenda') {
      // Phase 103: "Added to her plans" (or a goal she suggests) after her reply (web/agenda.js).
      els.push(agendaNotice(m));
    } else if (m.role === 'notice' && m.kind === 'plugin') {
      // Phase 98: a plugin's note or card (after her reply, or from its schedule), labelled as the plugin's.
      els.push(pluginNotice(m));
    } else if (m.role === 'notice' && (m.kind === 'skill' || m.kind === 'skillfix')) {
      // Phase 97: "make this a skill?" and "a fix for …?" (web/learned-skills.js), after her reply.
      els.push(learnCard(m));
    } else if (m.role === 'notice' && m.kind === 'websearch') {
      // 3.3.0: web search is off: she says so, with one button to turn it on (src/web-search-auto.ts).
      const n = bubble('notice', m.meta?.key ? t(m.meta.key) : m.content, 'websearch', m.id);
      n.append(' ', webSearchButton(Boolean(m.meta?.oneTap)));
      els.push(n);
    } else if (m.role === 'notice' && m.kind === 'command') {
      // Phase 107: /new, /reset, /stop… from a chat app or typed here (never a message to her).
      const cn = bubble('notice', commandNotice(m), 'command', m.id);
      if (m.content === 'learn' && m.meta?.webSearch) cn.append(' ', webSearchButton(Boolean(m.meta.webSearch.oneTap)));
      els.push(cn);
    } else if (m.role === 'notice' && m.kind === 'livewatch') {
      // E1: a "tell me when" watch fired (or paused), labelled as the app's (web/data-sources.js).
      els.push(liveWatchNotice(m));
    } else if (m.role === 'notice' && m.kind === 'watch') {
      // E4: a watched file's new matching line (or a paused watch), labelled as the app's (web/watches.js).
      els.push(watchNotice(m));
    } else if (m.role === 'notice' && m.kind === 'ship') {
      // T207 B: a red CI run, a site down, new log errors… with Ask her to fix it (web/shipping.js).
      els.push(shipNotice(m));
    } else if (m.role === 'notice' && m.kind === 'intent') {
      // T208 A: restate, the one-page brief, questions, suggestions, the check-in (web/intent.js).
      els.push(intentNoticeCard(m));
    } else if (m.role === 'notice' && m.kind === 'crew') {
      // EC12: a crew run's card (web/crews.js): its status, cards, receipts and the report file.
      els.push(crewNotice(m));
    } else if (m.role === 'notice' && m.kind === 'teamrun') {
      // S8: a team run's live card (web/team-runs.js): the plan to approve, progress, the final OK.
      els.push(teamRunNotice(m));
    } else if (m.role === 'notice' && m.kind === 'tidy') {
      // EC13: the overnight memory tidy's morning card (web/memory-tidy.js): Undo per change.
      els.push(memoryTidyNotice(m));
    } else if (m.role === 'notice' && m.kind === 'turnerror') {
      // Fred fix B: a turn that failed (kept by the server): her plain notice with Try again and Report it.
      const tr = m.meta?.trouble;
      const n = tr && typeof tr === 'object' && tr.key ? troubleNotice(tr, m.content) : turnErrorNotice(m.content, m.id, m.meta);
      n.dataset.saved = String(m.id);
      els.push(n);
    } else if (m.role === 'notice' && m.kind === 'call') {
      els.push(bubble('notice', `📞 ${t('Sara called you')}: ${m.content}`, 'call', m.id));
    } else if (m.role === 'assistant' && !m.content.trim() && !m.meta?.proof?.length) {
      continue;
    } else {
      // Phase 61: app notices with a template (a backup model took over) in the app language.
      const b = bubble(m.role, m.role === 'notice' && m.meta?.key ? serverText(m.meta, m.content) : m.role === 'assistant' && m.meta?.choice?.question ? m.meta.choice.question : m.content, m.kind, m.id, Array.isArray(m.meta?.images) ? m.meta.images.map((i) => `/api/uploads/${i}`) : [], Array.isArray(m.meta?.docs) ? m.meta.docs : []);
      // Phase 51: a reply from another assistant in imported history is labelled as theirs.
      if (m.role === 'assistant' && typeof m.meta?.importedFrom === 'string') {
        b.classList.add('imported');
        b.prepend(el('span', 'msg-from muted small', `${IMPORTED_NAMES[m.meta.importedFrom] ?? t('Another assistant')} ${t('said (imported)')}`));
      }
      // C24: someone else's line from a linked Telegram group or Discord channel is labelled as theirs.
      if (m.role === 'user' && m.meta?.guest?.name) {
        b.classList.add('guest-line');
        b.prepend(el('span', 'msg-from muted small', t('{name} on {app}', { name: m.meta.guest.name, app: m.meta.guest.platform === 'discord' ? 'Discord' : 'Telegram' })));
      }
      // Phase 102: what a webhook delivered is labelled as the webhook's, never as the owner's words.
      if (m.role === 'user' && m.meta?.hookFrom) {
        b.classList.add('from-hook');
        b.prepend(el('span', 'msg-from small', t('From the webhook {name}', { name: m.meta.hookFrom.name ?? '' })));
      }
      // Phase 83: an answer taken from a branch ("Use this answer") says it is a re-run.
      if (m.role === 'assistant' && m.meta?.rerun) {
        b.classList.add('rerun');
        b.prepend(el('span', 'msg-from muted small', t('Re-run from step {n} (a branch of an earlier reply)', { n: Number(m.meta.rerun.fromStep ?? 0) + 1 })));
      }
      // Phase 66: who said it, in a group chat (her face, name and colour).
      if (m.role === 'assistant' && m.meta?.speaker) speakerHeader(b, m.meta.speaker);
      if (m.meta?.unverified) flagClaims(b, m.meta.unverified);
      // Phase 120: what his @-references attached, and the checks chip under her reply.
      if (m.role === 'user' && Array.isArray(m.meta?.refs) && m.meta.refs.length) b.append(refChipsSent(m.meta.refs, m.id));
      if (m.role === 'assistant' && m.meta?.checks?.state) b.append(checksChip(m.meta.checks));
      // V5.6: an answer the phone's own small model gave while the server was away.
      if (m.role === 'assistant' && m.meta?.offlineAnswer) b.append(offlineAnswerChip(m, { t, her: currentIdentity().name || t('Sara'), last: m.id === messages.at(-1)?.id && !state.conv?.readOnly, again: () => void regenerate() }));
      // S10 (docs/CHOICES.md): her pick-an-answer card; open until answered or a later message.
      if (m.role === 'assistant' && m.meta?.choice?.options) b.append(choiceCard(m.meta.choice, { open: m.meta.choice.answered === undefined && m.id > (lastUser?.id ?? 0), t, send: (s) => void send(s), other: () => $('#input')?.focus() }));
      // R1B3 follow-up: a line picked into the scene's canon says so.
      const lineCanon = lineCanonChip(m, state.conv);
      if (lineCanon) b.append(lineCanon);
      // Phase 79: a reply that ran on extra budget the owner gave says so.
      const extra = m.role === 'assistant' ? overrideNote(m.meta?.budget) : null;
      if (extra) b.append(extra);
      if (Array.isArray(m.meta?.proof) && m.meta.proof.length) b.append(proofStrip(m.meta.proof));
      // Phase 115: files she shared, and where a photo came from.
      if (m.role === 'assistant' && Array.isArray(m.meta?.files) && m.meta.files.length) b.append(fileChips(m.meta.files));
      if (m.role === 'user' && m.meta?.steer) b.prepend(el('span', 'msg-from muted small steer-from', t('You, while she worked:')));
      if (m.role === 'assistant' && m.meta?.interrupted === 'steer') sayingFold(b);
      if (m.role === 'user' && m.meta?.via && Array.isArray(m.meta?.images) && m.meta.images.length) b.prepend(el('span', 'msg-from muted small via-badge', t('Photo from {app}', { app: VIA_NAMES[m.meta.via] ?? String(m.meta.via).replace(/^plugin-/, '') })));
      if (m.meta?.team?.id) {
        const tb = el('button', 'ghost small team-link', `👥 ${t('Team task')} #${m.meta.team.id}`);
        tb.type = 'button';
        tb.addEventListener('click', () => void openTeam(m.meta.team.id));
        b.append(tb);
        if (m.meta.team.status === 'limit') b.append(continueButton(`/team/${m.meta.team.id}/continue`, () => void openTeam(m.meta.team.id)));
      }
      // Phase 52: a job she stopped at its budget can carry on.
      if (m.meta?.budget && m.meta?.job && !isMember() && !document.body.classList.contains('demo')) b.append(restartReviewButton(m.meta.job));
      if (m.meta?.forgotten) b.classList.add('forgotten');
      if (m.meta?.reminder) b.classList.add('reminder');
      if (m.meta?.proactive) b.classList.add('proactive');
      // Phase 103: a message from her plans says why she wrote (tap → the plan on Her plans).
      if (m.role === 'assistant' && m.meta?.agenda) b.append(agendaWhy(m.meta.agenda));
      // W1.2: a nudge she sent on her own says why it came, with "Fewer like this" (web/nudges.js).
      if (m.role === 'assistant' && m.meta?.nudge?.why) b.append(nudgeLine(m.meta.nudge, api));
      if (m.meta?.call) b.classList.add('missed-call');
      if (m.role === 'assistant') {
        const sameRun = prevBubble?.role === 'assistant' && (prevBubble.meta?.speaker?.id ?? null) === (m.meta?.speaker?.id ?? null);
        if (!m.meta?.speaker) herFace(b, !sameRun);
        else b.classList.add('her', ...(sameRun ? [] : ['run-start']));
      }
      prevBubble = m;
      els.push(b);
      b._msg = m;
      // The reply that ends a turn (no tool calls after it) carries the turn's step line.
      if (m.role === 'assistant' && !m.meta?.toolCalls?.length) flush();
      // Phase 119: the ⏰ chip (a reminder that came up) and the card of one she set (web/recall-when.js).
      if (m.role === 'assistant') els.push(...whenFor(m));
      // G12: a pull request she reviewed when GitHub said it opened (web/pr-review.js).
      if (m.role === 'assistant' && m.meta?.prReview?.id && !isMember()) { const pc = renderCard({ kind: 'pr-review', id: m.meta.prReview.id }); if (pc) els.push(pc); }
      // N1: the weekly review's "How she did" card (owner only).
      if (m.role === 'assistant' && m.meta?.quality && !isMember()) els.push(qualityCard(m.meta.quality));
      // T207 (16): one more step under the weekly review: next week's top three (web/week-plan.js).
      if (m.role === 'assistant' && m.meta?.weeklyReview && !document.body.classList.contains('demo')) els.push(weekPlanChatCard());
      // W1.5: her weekly check-in card (web/her-week.js).
      if (m.role === 'assistant' && m.meta?.herWeek) els.push(herWeekCard(m.meta.herWeek, api, m.id));
      // Phase 81: her security pass over the files this turn changed (when it has finished).
      // Phase 86: "Red-team this" on the after-turn card (the threat card when there is one, else this one).
      const rtWs = (state.conversations ?? []).find((c) => c.id === state.currentId)?.workspace;
      if (m.role === 'assistant' && m.meta?.security && !document.body.classList.contains('demo')) els.push(securityCard(m.meta.security, { onOpen: (sum) => void openFindings(sum.runId ? { runId: sum.runId } : { conversationId: state.currentId }), redteam: !m.meta?.threats, workspace: rtWs, conversationId: state.currentId }));
      // Phase 82: the threat model of the same turn (entry point → dangerous line), with "Fix these".
      if (m.role === 'assistant' && m.meta?.threats && !document.body.classList.contains('demo')) els.push(threatCard(m.meta.threats, { onOpen: (sum) => void openFindings({ workspace: sum.workspace, tab: 'threats' }), onFixStarted: (sum) => void openFindings({ workspace: sum.workspace, source: 'threat' }), redteam: true, conversationId: state.currentId }));
    }
  }
    flush();
    reuse.built(group, els, from);
  }
  reuse.place(els);
  // Phase 123: the messages a tidy stands in for stay in place, dimmed.
  dimFolded(box, messages);
  for (const b of els) {
    if (!b._msg || reuse.kept(b)) continue;
    const m = b._msg;
    const solo = !isGroup(state.conv);
    msgActions(b, m, { last: solo && m === lastAssistant && lastAssistant.id > (lastUser?.id ?? 0), lastUser: solo && m === lastUser && !m.meta?.forgotten && !state.conv?.partner, other: Boolean(m.meta?.groupFrom) });
  }
  // V1 §5: name · time · how long she took, on your turns and the first part of each of her replies.
  const heads = turnHeads(messages, { herName: currentIdentity().name || t('Sara'), youName: t('You') });
  const at = new Map(messages.map((m, i) => [m, i]));
  for (const b of els) {
    const h = b._msg && !reuse.kept(b) && !isGroup(state.conv) ? heads.get(at.get(b._msg)) : null;
    if (!h) continue;
    const face = b.querySelector(':scope > .msg-face');
    if (face) face.after(turnHead(h));
    else b.prepend(turnHead(h));
  }
  if (!opts.busy && !state.conv?.partner && !isGroup(state.conv) && unfinished(messages)) box.append(continueBar());
  if (state.conv?.earlier) {
    const more = el('button', 'ghost small earlier-btn', t('Show earlier messages ({earlier})', { earlier: state.conv.earlier }));
    more.type = 'button';
    more.addEventListener('click', () => loadEarlier());
    box.prepend(more);
  }
  if (!opts.keepScroll) box.scrollTop = box.scrollHeight;
  updateContextRing();
  panelMessages();
}

/** 3.3.0: Turn on web search: one tap with the Ollama Cloud key she already has, else its Settings page. */
function webSearchButton(oneTap) {
  const b = el('button', 'small', t('Turn on web search'));
  b.type = 'button';
  b.addEventListener('click', async () => {
    if (!oneTap) return void openSettings('ab-search');
    b.disabled = true;
    try {
      await api('/search', { method: 'PUT', body: { provider: 'ollama', useProviderKey: true } });
      b.replaceWith(el('span', 'su-chip', t('Web search is on ✓ Ask me again.')));
    } catch (err) {
      b.disabled = false;
      b.title = err.message;
      void openSettings('ab-search');
    }
  });
  return b;
}

/** 3.3.0 (web/trouble.js): Fix it opens the page; Try again continues a half reply or asks again. */
function troubleNotice(tr, detail) {
  return troubleBubble(tr, {
    el,
    t,
    detail,
    onFix: (page) => void openSettings(page || 'models-providers'),
    onRetry: async (box) => {
      if (state.streaming || state.watch || !state.currentId) return;
      box.remove();
      document.querySelector('#messages .continue-bar')?.remove();
      const last = (state.messages ?? []).filter((m) => m.role !== 'notice').at(-1);
      if (last?.role === 'assistant' && last.meta?.partial) await runStream(`/conversations/${state.currentId}/continue`, {}, null);
      else await regenerate();
    },
  });
}

/** Fred fix B: a turn that ended in an error: the error in plain words, Try again and Report it. */
function turnErrorNotice(message, id, data) {
  const box = bubble('error', '', 'turnerror', id);
  // T47: a marked server error shows in the app language (its template and values ride along).
  box.replaceChildren(el('span', 'turnerror-text', failedReplyText(data, message, t)));
  const row = el('span', 'turnerror-actions');
  const retry = el('button', 'small', t('Try again'));
  retry.type = 'button';
  retry.addEventListener('click', async () => {
    if (state.streaming || state.watch || !state.currentId) return;
    box.remove();
    document.querySelector('#messages .continue-bar')?.remove();
    const last = (state.messages ?? []).filter((m) => m.role !== 'notice').at(-1);
    if (last?.role === 'assistant' && last.meta?.partial) await runStream(`/conversations/${state.currentId}/continue`, {}, null);
    else await regenerate();
  });
  row.append(' ', retry);
  if (hubReady && !document.body.classList.contains('demo')) {
    const rep = el('button', 'link small hub-report-this', t('Report it'));
    rep.type = 'button';
    rep.addEventListener('click', () => openHubReport({ kind: 'bug', error: String(message ?? ''), conversationId: state.currentId }));
    row.append(' ', rep);
  }
  box.append(row);
  return box;
}

function continueBar() {
  const bar = el('div', 'msg notice continue-bar', t("Sara didn't finish this reply (it was stopped, failed or the server restarted). "));
  const go = el('button', 'small', t('Continue'));
  go.type = 'button';
  go.addEventListener('click', () => {
    bar.remove();
    runStream(`/conversations/${state.currentId}/continue`, {}, null);
  });
  bar.append(go);
  // 3.3.0: when her AI service is the reason, say so (and offer the fix) instead of the generic line.
  void api('/health/trouble').then((r) => {
    const tr = (r?.trouble ?? []).find((x) => String(x.id).startsWith('model:'));
    if (tr && bar.isConnected) bar.replaceWith(troubleNotice(tr, ''));
  }).catch(() => {});
  return bar;
}

function append(el) {
  const box = $('#messages');
  box.querySelector('.empty')?.remove();
  box.append(el);
  box.scrollTop = box.scrollHeight;
}

/** Removes everything shown from the last owner message on (for regenerate / edit). */
function cutFromLastUser({ keepUser }) {
  const box = $('#messages');
  const users = [...box.querySelectorAll('.msg.user')];
  const lastU = users.at(-1);
  if (!lastU) return null;
  let n = lastU.nextSibling;
  while (n) {
    const next = n.nextSibling;
    n.remove();
    n = next;
  }
  if (!keepUser) {
    lastU.remove();
    return null;
  }
  return lastU;
}

async function regenerate() {
  if (state.streaming || state.watch || !state.currentId) return;
  const userBubble = cutFromLastUser({ keepUser: true });
  await runStream(`/conversations/${state.currentId}/retry`, {}, userBubble);
}

function startEdit(text) {
  if (state.streaming || state.watch) return;
  state.editing = true;
  $('#editing').hidden = false;
  $('#input').value = text;
  autosize();
  $('#input').focus();
}
function stopEdit() {
  state.editing = false;
  $('#editing').hidden = true;
}
$('#edit-cancel').addEventListener('click', () => {
  stopEdit();
  $('#input').value = '';
  autosize();
});

/** Phase 107: the notice a command left in a conversation. */
function commandNotice(m) {
  const meta = m.meta ?? {};
  const said = {
    new: meta.room ? t('the room got a fresh conversation too') : meta.to ? t('a new session started; this one is kept') : t('started a new session'),
    reset: t('cleared'),
    stop: t('stopped her reply'),
    model: meta.model ? t('this session uses {model}', { model: meta.model }) : t('back to the default model'),
    remember: t('saved in her memory'),
  }[m.content];
  if (m.content === 'offer') return t('She suggested /new: this chat is getting long');
  // 3.3.0: /learn keeps its answer in the chat (already in the owner's language).
  if (m.content === 'learn') return `/learn ${meta.args ?? ''} · ${meta.reply ?? ''}`.replace(/\s+·\s*$/, '');
  return said ? `/${m.content}${meta.room ? ' room' : ''} · ${said}` : `/${m.content}`;
}

/** Phase 107: her commands typed in the app: /new, /reset, /stop, /status, /help, /model, /remember. */
// Phase 113: /bug and /idea open the report sheet (the server answers with what to fill in).
// Phase 123: /compact and /tools.
// Phase 128 (PL2b): /problems from the / menu too.
const CHAT_COMMAND = /^\/(new|reset|stop|status|help|model|remember|bug|idea|when|continue|compact|tools|problems|learn|saver|standup|capture|focus|dnd|wrap)(?:\s[\s\S]*)?$/i;
/** C6: "learn about X" / "keep up with X" is /learn X (the server reads it the same way: learnAsk in src/learn.ts). */
const LEARN_ASK = /^\s*(?:(?:hey\s+\w+,?\s+)?(?:please\s+|can you\s+|could you\s+|would you\s+)?)(?:learn(?: all| everything)? about|keep up(?: to date)? (?:with|on)|study up on|read up on)\s+(.{2,200}?)\s*[.!?]*\s*$/i;
async function runChatCommand(text) {
  if (!state.currentId) {
    const conv = await api('/conversations', { method: 'POST', body: {} });
    state.conversations.unshift(conv);
    state.currentId = conv.id;
    state.conv = conv;
    renderConvSummary();
    $('#chat-title').textContent = conv.title;
    renderConversations();
  }
  append(bubble('user', text, 'command-line'));
  try {
    const r = await api(`/conversations/${state.currentId}/command`, { method: 'POST', body: { text } });
    // T63: /model typed here changes the same thing the message box's model chip shows.
    if (/^\/model\b/i.test(text)) void chatModel.refresh();
    if (r.opened && r.opened.id !== state.currentId) {
      if (!state.conversations.some((c) => c.id === r.opened.id)) state.conversations.unshift(r.opened);
      state.conversations = state.conversations.map((c) => (c.id === state.currentId ? { ...c, endedAt: c.endedAt ?? new Date().toISOString() } : c));
      await openConversation(r.opened.id);
    }
    if (r.report) openHubReport({ kind: r.report.kind, text: r.report.text });
    // Phase 119: /continue made a pickup here: its chip at the top of the thread.
    if (/^\/(continue|compact)\b/i.test(text)) {
      await openConversation(state.currentId);
      $('#pickup-banner').hidden = true;
    }
    const lines = (r.choices ?? []).map((m, i) => `${i + 1}. ${m.model} (${m.provider})`);
    const reply = bubble('notice', [r.reply, ...lines, ...(lines.length ? [t('Send /model and the number to pick one.')] : [])].filter(Boolean).join('\n'), 'command-reply');
    if (r.webSearch) reply.append(' ', webSearchButton(Boolean(r.webSearch.oneTap)));
    if (r.approvalId) {
      const row = el('div', 'actions-left');
      for (const [label, approved] of [[t('Allow'), true], [t('Deny'), false]]) {
        const b = el('button', approved ? 'small' : 'ghost small', label);
        b.type = 'button';
        b.addEventListener('click', async () => {
          row.remove();
          await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved } }).catch((err) => append(bubble('error', err.message)));
        });
        row.append(b);
      }
      reply.append(row);
    }
    append(reply);
  } catch (err) {
    // Phase 113: /bug and /idea open the sheet even where commands don't run (off the record).
    const m = /^\/(bug|idea)(?:\s+([\s\S]*))?$/i.exec(text.trim());
    if (m && !document.body.classList.contains('demo')) return openHubReport({ kind: m[1].toLowerCase(), text: (m[2] ?? '').trim() });
    append(bubble('error', err.message));
  }
}

/** A new chat gets its conversation now (the first message, an @ reference or a / command need one). */
async function ensureConversation() {
  if (state.currentId) return state.conv;
  const conv = await api('/conversations', { method: 'POST', body: {} });
  state.conversations.unshift(conv);
  state.currentId = conv.id;
  state.conv = conv;
  renderConvSummary();
  $('#chat-title').textContent = conv.title;
  renderConversations();
  return conv;
}

async function send(text, extra = {}) {
  // Phase 116: /btw is a side question (never a message); /steer and /queue with nothing running are a plain message.
  const typed = state.editing ? undefined : typedBusy(text);
  if (typed?.kind === 'btw') return askAside(typed.text);
  if (typed) {
    text = typed.text;
    if (!text) return;
  }
  // N5b: "car mode" / "car mode off" (typed or said) switch car mode; never a message.
  const carCmd = state.editing ? null : carCommand(text);
  if (carCmd) {
    $('#input').value = '';
    autosize();
    return setCar(carCmd === 'on');
  }
  // R5: in car mode, "approve" / "no" answer the card waiting in this chat (said aloud, never sent as a message).
  if (!state.editing && carOn() && (await carAnswer(text, { api, conversationId: state.currentId, waiting: Boolean($('#messages .approval button:not(:disabled)')), say: (l) => speaker.say(l) }))) {
    $('#input').value = '';
    autosize();
    return;
  }
  // Phase 128 (PL2b, N19): /goal and /loop from the / menu open their cards (the same as + → Keep
  // going… / Repeat this…), with what was typed after the command.
  const persistCmd = state.editing ? null : /^\/(goal|loop)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (persistCmd && !isMember()) {
    if (!state.currentId) await ensureConversation();
    $('#input').value = '';
    autosize();
    return persistCmd[1].toLowerCase() === 'goal' ? openGoalCard((persistCmd[2] ?? '').trim()) : openLoopCard((persistCmd[2] ?? '').trim());
  }
  // G3: /plan <what to do> in a coding chat: Plan first (she reads and plans; Go runs it).
  const planCmd = state.editing ? null : planCommand(text);
  if (planCmd && !isMember()) {
    if (state.conv?.mode !== 'coding') return append(bubble('notice', t('Plan first works in coding chats.'), 'command-reply'));
    if (!planCmd.task) return append(bubble('notice', t('Write what to plan after /plan, for example: /plan add a --json flag to the CLI'), 'command-reply'));
    text = planCmd.task;
    extra = { ...extra, plan: 'first' };
  }
  // Phase 107: a command never goes to her as a message (photos and documents need a real one).
  if ((CHAT_COMMAND.test(text.trim()) || LEARN_ASK.test(text)) && !state.editing && !state.photos.length && !state.docs.length && !state.conv?.partner) return runChatCommand(text.trim()).finally(() => /^\/saver\b/i.test(text.trim()) && void refreshSaverBadge());
  if (!state.currentId) {
    const conv = await api('/conversations', { method: 'POST', body: {} });
    state.conversations.unshift(conv);
    state.currentId = conv.id;
    state.conv = conv;
    // Show its label (workspace, model) and list entry right away, not only after reopening.
    renderConvSummary();
    $('#chat-title').textContent = conv.title;
    renderConversations();
  }
  $('#messages .continue-bar')?.remove();
  if (state.editing) {
    stopEdit();
    cutFromLastUser({ keepUser: false });
    const userBubble = bubble('user', text);
    append(userBubble);
    return runStream(`/conversations/${state.currentId}/retry`, { content: text }, userBubble);
  }
  const photos = state.photos.splice(0);
  const pending = state.docs.splice(0);
  renderAttachments();
  const refRow = $('#ref-chips');
  if (refRow) {
    refRow.hidden = true;
    refRow.replaceChildren();
  }
  // Phase 44: documents go up first (kept in her library, or for this chat only), then she reads
  // them, then the message goes with them.
  const docs = [];
  if (pending.length) {
    setComposerBusy(true);
    try {
      for (const p of pending) {
        setActivity('thinking', `${t('Sending')} ${p.file.name}…`);
        try {
          // N5b: a shared file is already in her library (Share to Sara).
          const d = p.uploaded ?? (await uploadDoc(p.file, { keep: p.keep, conversationId: state.currentId }));
          docs.push({ id: d.id, name: d.name, keep: d.keep });
        } catch (err) {
          append(bubble('error', `${p.file.name}: ${err.message}`));
        }
      }
      if (docs.length) await waitRead(docs.map((d) => d.id), (s) => setActivity('thinking', s));
    } finally {
      setActivity(null);
      setComposerBusy(false);
    }
    if (!docs.length && (text === '(document)' || !text)) return;
  }
  const userBubble = bubble('user', text, undefined, undefined, photos, docs);
  append(userBubble);
  // Phase 69: on a classic video call with the camera on, her answer may look at the newest picture.
  const onVideo = videoView.active && voice.call?.active && !voice.liveCall;
  const frame = onVideo ? { videoCall: true, ...(videoView.sendsFrames ? { liveFrame: true, ...(videoView.lookAsk ? { liveFrameAsk: true } : {}) } : {}) } : {};
  videoView.lookAsk = false;
  // N5b: in car mode she answers short and spoken, without computer use or long tasks.
  const car = carOn() ? (touchCar(), { car: true }) : {};
  const body = { content: text, ...(photos.length ? { images: photos } : {}), ...(docs.length ? { docs: docs.map((d) => d.id) } : {}), ...frame, ...car, ...(extra.plan === 'first' || extra.plan === 'go' ? { plan: extra.plan } : {}) };
  if (talkOn()) body.talk = true;
  // C19 (T186): a call in a group chat: the companions answer one at a time, each spoken before the next.
  if (voice.room?.active && voice.room.convId === state.currentId && isGroup(state.conv)) body.voice = true;
  if (videoView.active && (voice.call?.active || voice.room?.active)) videoView.you(text, true);
  return runStream(`/conversations/${state.currentId}/messages`, body, userBubble);
}

// ---------- photos ----------
state.photos = [];
const MAX_PHOTOS = 4;
/** Shrinks a photo to at most 1600 px on its long side as JPEG (keeps uploads small). */
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas.toDataURL('image/jpeg', 0.86);
}
async function addPhotos(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    if (state.photos.length >= MAX_PHOTOS) {
      append(bubble('error', t('Up to {MAX_PHOTOS} photos per message.', { MAX_PHOTOS })));
      break;
    }
    try {
      state.photos.push(await shrinkPhoto(f));
    } catch {
      append(bubble('error', f.name ? t("Couldn't read {name}.", { name: f.name }) : t("Couldn't read that photo.")));
    }
  }
  renderAttachments();
}
// Phase 44: documents waiting to go with the next message.
state.docs = [];
function addDocs(files) {
  for (const f of files) {
    if (state.docs.length >= 5) {
      append(bubble('error', t('Up to 5 documents per message. Add more on the Library page.')));
      break;
    }
    if (state.conv?.offRecord) {
      append(bubble('error', t("Off-the-record chats don't save files, so documents can't be shared here.")));
      break;
    }
    state.docs.push({ file: f, keep: true });
  }
  renderAttachments();
}
/** Photos go to addPhotos, documents to addDocs. */
function addFiles(files) {
  const list = [...files];
  const photos = list.filter((f) => f.type.startsWith('image/'));
  const docs = list.filter((f) => !f.type.startsWith('image/') && isDocFile(f));
  const other = list.filter((f) => !photos.includes(f) && !docs.includes(f));
  if (other.length) append(bubble('error', `${t("She can't read")} ${other.map((f) => f.name).join(', ')}. ${t('She reads PDF, Word, Excel, PowerPoint, e-books, web pages, text, Markdown and CSV files.')}`));
  if (photos.length) void addPhotos(photos);
  if (docs.length) addDocs(docs);
}
function renderAttachments() {
  const box = $('#attachments');
  box.hidden = !state.photos.length && !state.docs.length;
  const docChips = state.docs.map((d, i) => {
    const w = el('span', 'attachment doc');
    w.append(el('span', 'doc-name', `📄 ${d.file.name}`));
    const keep = document.createElement('select');
    keep.className = 'doc-keep';
    keep.setAttribute('aria-label', t('Keep it or read it once'));
    keep.title = t('Keep in her library: she remembers the key points and can look it up any time. Just read this once: only for this chat.');
    for (const [v, label] of [['1', t('Keep in her library')], ['0', t('Just read this once')]]) keep.append(new Option(label, v, false, (v === '1') === d.keep));
    keep.addEventListener('change', () => (d.keep = keep.value === '1'));
    keep.hidden = Boolean(d.uploaded);
    const x = el('button', 'ghost small', '×');
    x.type = 'button';
    x.title = t('Remove');
    x.addEventListener('click', () => {
      state.docs.splice(i, 1);
      renderAttachments();
    });
    w.append(keep, x);
    return w;
  });
  box.replaceChildren(...docChips,
    ...state.photos.map((src, i) => {
      const w = el('span', 'attachment');
      const img = document.createElement('img');
      img.src = src;
      img.alt = 'photo to send';
      const x = el('button', 'ghost small', '×');
      x.type = 'button';
      x.title = t('Remove');
      x.addEventListener('click', () => {
        state.photos.splice(i, 1);
        renderAttachments();
      });
      w.append(img, x);
      return w;
    }),
  );
}
$('#attach').addEventListener('click', () => $('#attach-file').click());
// Phase 92 (§1, §9.4): "Show Sara my screen" for web-only users: the browser's own prompt picks a
// window or the screen, one picture is taken and added to the message (nothing is sent until Send),
// and the capture stops at once.
$('#show-screen').hidden = !(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') || Boolean(window.SaraDesktop);
$('#show-screen').addEventListener('click', async () => {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    await new Promise((r) => setTimeout(r, 300));
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) throw new Error(t('No picture came from the screen.'));
    const scale = Math.min(1, 1600 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) throw new Error(t('No picture came from the screen.'));
    addFiles([new File([blob], 'screen.jpg', { type: 'image/jpeg' })]);
    $('#input').focus();
  } catch (err) {
    if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') alert(err.message || t('No picture came from the screen.'));
  } finally {
    for (const tr of stream?.getTracks() ?? []) tr.stop();
  }
});
// Phase 75: the + menu's Photo (a picker for pictures only; on phones it offers the camera too).
$('#attach-photo').addEventListener('click', () => $('#attach-photo-file').click());
$('#attach-photo-file').addEventListener('change', () => {
  addFiles($('#attach-photo-file').files);
  $('#attach-photo-file').value = '';
  $('#input').focus();
});
$('#attach-file').addEventListener('change', async () => {
  addFiles($('#attach-file').files);
  $('#attach-file').value = '';
  $('#input').focus();
});
$('#input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});
// Phase 75: files from the desktop apps (Explorer's Send To → Sara, `Sara.exe <files>`, the Mac Dock icon)
// land in the message box like a drop; nothing is sent until the owner presses Send. Refused while
// signed out (no conversation open) and on the demo; off-the-record chats refuse documents in addDocs.
window.saraDesktopAttach = (files) => {
  if (document.body.classList.contains('demo') || !state.currentId || !files?.length) return false;
  addFiles(files);
  $('#input').focus();
  return true;
};
// Drop anywhere on the window (web/drop.js): files, folders, pictures, text and links.
initDrop({ take: (files) => window.saraDesktopAttach(files), insertText: (s) => insertComposer(s), say: (msg) => append(bubble('error', msg)), isDoc: isDocFile, ready: () => !document.body.classList.contains('demo') });
function insertComposer(s) {
  const input = $('#input');
  const at = input.selectionStart ?? input.value.length;
  input.value = `${input.value.slice(0, at)}${s}${input.value.slice(input.selectionEnd ?? at)}`;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

/** Posts to a turn endpoint and shows the streamed reply, tools and approvals as they arrive. */
async function runStream(path, body, userBubble) {
  for (const bar of document.querySelectorAll('#messages .msg-actions, #messages .msg-more')) bar.remove();
  let reply = null;
  let pendingTyped = null;
  // Phase 75: this turn's step line (last in the turn: replies and cards go above it).
  let steps = null;
  const liveFiles = [];
  let filesEl = null;
  // T90: the first document she makes in this turn opens in the viewer by itself (unless turned off).
  let viewerOpened = false;
  const place = (node) => {
    if (!node) return;
    if (steps?.isConnected) {
      const box = $('#messages');
      const follow = nearBottom(box);
      steps.before(node);
      if (follow) box.scrollTop = box.scrollHeight;
    } else append(node);
  };
  const ensureSteps = () => {
    if (!steps) {
      steps = newSteps(true);
      append(steps);
    }
    return steps;
  };
  // Phase 63: tool calls still being written, by their place in the model step.
  const building = new Map();
  const dropBuilding = () => {
    for (const card of building.values()) card.remove();
    building.clear();
  };
  const controller = new AbortController();
  state.streaming = controller;
  v4Kick();
  // T77: a suggested next message goes when she starts; a new one may come when she is done.
  nextAsk.clear();
  const turnConv = state.currentId;
  let replied = false;
  setComposerBusy(true);
  setActivity('thinking');
  // Phase 66: in a group chat each reply starts with a "speaker" event (who is answering now).
  let groupSpeaker = null;
  const endReply = () => {
    finishTyping(reply);
    if (reply) setReply(reply, reply._raw ?? '');
    reply?.classList.remove('typing');
    reply = null;
  };

  try {
    const res = await api(path, { method: 'POST', body, raw: true, signal: controller.signal });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      userBubble?.remove();
      throw new Error(serverText(data, `HTTP ${res.status}`));
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
        if (!dataLine) continue;
        const ev = JSON.parse(dataLine.slice(6));
        talkEvent(ev);
        // C19 (T186): on a call in this group chat: whose reply comes, and "spoken" after each one.
        if (voice.room && voice.room.convId === turnConv) voice.room.event(ev);
        // T192: the next companion's first words, fetched ahead by the room call (never shown or said here).
        if (ev.type === 'voice_ahead') continue;
        if (ev.type === 'speaker') {
          if (voiceOn()) speaker.flush();
          endReply();
          groupSpeaker = ev.speaker;
          speakingNow(ev.speaker);
          speaker.voice = ev.speaker?.id ?? null;
          setActivity('answering', ev.speaker?.name ?? '');
          continue;
        }
        if (ev.type === 'retract') {
          // A banter reply with nothing to add is taken back.
          if (voiceOn()) speaker.stop();
          finishTyping(reply);
          (reply ?? [...document.querySelectorAll('#messages .msg.assistant')].pop())?.remove();
          reply = null;
          continue;
        }
        if (ev.type === 'group_done') {
          speakingNow(null);
          continue;
        }
        if (ev.type === 'notice') {
          // Phase 69: the AI notice and crisis help show on the video call screen too.
          if (videoView.active) videoView.notice(ev.kind, ev.key ? serverText(ev, ev.text) : ev.text);
          const n = bubble('notice', ev.key ? serverText(ev, ev.text) : ev.text, ev.kind);
          if (ev.kind === 'websearch') n.append(' ', webSearchButton(Boolean(ev.oneTap)));
          if (ev.kind === 'disclosure' && userBubble) userBubble.before(n);
          else append(n);
        } else if (ev.type === 'interrupted') {
          // Interrupt now: his message stopped her mid-reply; what she wrote folds under "She was saying…".
          if (voiceOn()) speaker.stop();
          const r = reply;
          endReply();
          if (r && ev.text) sayingFold(r);
          else r?.remove();
          setActivity('thinking');
          void refreshPending();
        } else if (ev.type === 'steer') {
          // Phase 116 (§5.4): his message was taken at the safe point: shown inside the turn.
          endReply();
          place(steerBubble(ev));
          void refreshPending();
        } else if (ev.type === 'loop_guard') {
          // Phase 116 (§5.8): the loop guard refused a repeat (or paused her tools).
          place(guardLine(ev));
        } else if (ev.type === 'tool_progress') {
          setActivity('writing', ev.path ? `writing ${ev.path} · ${Math.round(ev.chars / 1024)} KB so far` : `preparing ${ev.name} · ${Math.round(ev.chars / 1024)} KB so far`);
        } else if (ev.type === 'tool_building') {
          // Phase 63: the call as the model writes it; the finished call replaces it.
          if (voiceOn()) speaker.flush();
          endReply();
          const box = $('#messages');
          const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
          let card = building.get(ev.index);
          if (!card) {
            card = buildingCard();
            building.set(ev.index, card);
            place(card);
          }
          fillBuildingCard(card, ev);
          if (near) box.scrollTop = box.scrollHeight;
          setActivity('writing', ev.path || ev.name);
        } else if (ev.type === 'tool_call') {
          if (voiceOn()) speaker.flush();
          endReply();
          // The live card of this call (same id, else the oldest one) makes way for its step.
          const live = [...building.entries()].find(([, c]) => c.dataset.call === ev.id) ?? [...building.entries()].sort((x, y) => x[0] - y[0])[0];
          if (live) {
            building.delete(live[0]);
            live[1].remove();
          }
          // C8: a paid step says what it costs before it runs.
          if (ev.price) ev.summary = `${ev.summary} · ${priceText(ev.price)}`;
          addStep(ensureSteps(), { id: ev.id, name: ev.name, summary: ev.summary, args: ev.args, status: 'running' });
          setActivity('running', ev.summary);
        } else if (ev.type === 'budget') {
          // Phase 79: the meter on this turn's step line; at the limit, the "Budget reached" card
          // (the redraw after the turn adds its Continue button).
          if (steps || ev.state.stage !== 'meter') setBudget(ensureSteps(), budgetMeter(ev.state, { compact: true }));
          if (ev.state.stage === 'reached') place(budgetCard(ev.state));
          else if (ev.state.stage === 'smaller-model' || ev.state.stage === 'fewer-tools' || ev.state.stage === 'summarize-stop') setActivity('thinking', t('saving budget'));
        } else if (ev.type === 'approval') {
          if (steps && !ev.budget) waitStep(steps, ev.id);
          const card = approvalCard(ev);
          // V4b: her approval card sits inside the run it belongs to.
          if (ev.budget || !runApproval(steps, card)) place(card);
          revealApproval(card);
          setActivity('waiting', ev.summary);
          if (voice.call?.active) callApprovals.shown(ev.id, card);
        } else if (ev.type === 'contradiction') {
          // Phase 77: a flag (she mentions it), or how a stop ended (Do it anyway / Don't / Update the note).
          const old = document.querySelector(`.contradict-flag[data-call="${CSS.escape(ev.id)}"][data-mem="${ev.item.memoryId}"]`);
          const node = contradictionFlag(ev.item);
          if (old) old.replaceWith(node);
          else place(node);
        } else if (ev.type === 'skill') {
          // Phase 96: a skill that fits was loaded up front ("Used skill: …").
          skillStep(ensureSteps(), ev.name);
        } else if (ev.type === 'plugin') {
          // Phase 98: a plugin's note, card, stop, ask or skip (labelled with the plugin's name).
          if (ev.card) place(pluginResultCard(ev.card));
          else if (ev.what === 'followup') place(pluginNotice({ content: '', meta: { plugin: { name: ev.name, note: ev.text } } }));
          else pluginStep(ensureSteps(), pluginStepWords(ev), ev.what);
        } else if (ev.type === 'refs') {
          // Phase 120: what his @-references attached (under his message).
          const mine = userBubble?.isConnected ? userBubble : [...document.querySelectorAll('#messages .msg.user')].at(-1);
          mine?.querySelector('.ref-sent')?.remove();
          mine?.append(refChipsSent(ev.items ?? [], ev.messageId));
        } else if (ev.type === 'checks_card') {
          place(checksCard(ev.card, state.currentId));
        } else if (ev.type === 'checks') {
          const target = document.querySelector(`#messages .msg.assistant[data-id="${ev.messageId}"]`) ?? reply;
          if (target) target.append(checksChip(ev.chip));
          else place(checksChip(ev.chip));
          runEvidence(steps, 'checks', ev.chip);
        } else if (ev.type === 'mentions') {
          // Phase 119: reminders that came up in this reply (the ⏰ chip).
          for (const it of ev.items ?? []) place(whenChip(it));
          pickupAfterReply();
        } else if (ev.type === 'recall') {
          // Phase 85: a note she remembered on her own went into her next step.
          recallStep(ensureSteps(), recallKindWords(ev.item.kind));
          place(recallChip(ev.item, { api }));
        } else if (ev.type === 'sandbox_running') {
          // Phase 80: the command is being tried in a throwaway copy first.
          callApprovals.done(ev.id);
          document.querySelector(`.approval[data-call="${CSS.escape(ev.id)}"]`)?.remove();
          if (steps) runStep(steps, ev.id);
          setActivity('running', t('trying it in a sandbox copy'));
        } else if (ev.type === 'sandbox') {
          // Phase 80: what the try showed and what you chose, under her step.
          place(sandboxFlag({ ...ev.record, callId: ev.id }));
          runEvidence(steps, 'sandbox', ev.record, ev.id);
        } else if (ev.type === 'advisory') {
          // Phase 81: the install check's outcome (installed anyway, not installed, not checked: offline).
          place(advisoryFlag(ev));
        } else if (ev.type === 'redteam') {
          // Phase 86: "Red-team first" on the ship card: the run started, shipping waits for its report.
          place(redteamFlag(ev));
        } else if (ev.type === 'tool_running') {
          callApprovals.done(ev.id);
          document.querySelector(`.approval[data-call="${CSS.escape(ev.id)}"]`)?.remove();
          if (steps) runStep(steps, ev.id);
          setActivity('running', ev.summary);
        } else if (ev.type === 'step_progress') {
          // T180: how far a long step is (an SSH copy's bytes), on the step and in the activity line.
          setActivityProgress(steps ? progressStep(steps, ev) : progressWords(ev));
        } else if (ev.type === 'tool_result') {
          if (steps) finishStep(steps, ev);
          // F7: she pointed at a passage of what you read together: the panel scrolls there and marks it.
          if (ev.name === 'reading_point' && ev.status === 'ok') readTogetherPointed();
          // T209 D: she switched Simple or Expert: the app follows now.
          if (ev.name === 'app_level' && ev.status === 'ok') void initUiLevel({ api, member: isMember });
          // Phase 75: a result card from the tool's own result (the server's `card`).
          if (ev.card && ev.status === 'ok') {
            if (ev.card.kind === 'plan') runPlan(ensureSteps(), ev.card);
            else if (ev.card.kind === 'file') {
              liveFiles.push(ev.card);
              const fresh = renderCards(liveFiles)[0];
              if (filesEl?.isConnected) filesEl.replaceWith(fresh);
              else place(fresh);
              filesEl = fresh;
            } else place(renderCard(ev.card));
          }
          if (ev.name === 'preview_start' && ev.status === 'ok') {
            const card = previewCard(ev.output);
            if (card) {
              place(card);
              // The first preview of a conversation opens by itself (on wide screens).
              if (!state.previewUrl && matchMedia('(min-width: 761px)').matches) openPreview(card.dataset.url);
            }
          }
          // 3.0.3: an approval nobody answered in time stays as a quiet, resolved card.
          const asked = document.querySelector(`.approval[data-call="${CSS.escape(ev.id)}"]`);
          if (ev.timedOut && asked) approvalTimedOut(asked);
          else asked?.remove();
          callApprovals.done(ev.id);
          setActivity('thinking');
        } else if (ev.type === 'reasoning') {
          // The model is thinking before its first word (a model on your own computer can take a while).
          if (activity.status !== 'writing') setActivity('thinking', t('thinking it through'));
        } else if (ev.type === 'token') {
          if (groupSpeaker) setActivity('answering', groupSpeaker.name);
          else if (activity.status !== 'writing') setActivity('writing');
          if (!reply) {
            reply = bubble('assistant', '', 'typing');
            speakerHeader(reply, groupSpeaker);
            const before = steps?.isConnected ? steps.previousElementSibling : $('#messages').lastElementChild;
            if (!groupSpeaker) herFace(reply, !isHerBubble(before));
            else reply.classList.add('her', ...(isHerBubble(before) ? [] : ['run-start']));
            place(reply);
          }
          queueReply(reply, (reply._raw ?? '') + ev.text);
          if (voiceOn()) speaker.feed(ev.text);
          if (videoView.active && voice.call?.active) videoView.her(ev.text);
          // T192: a voice room on the video screen: her captions with her name, her own face's cue.
          else if (videoView.active && voice.room?.active && groupSpeaker) videoView.roomHer(groupSpeaker.id, ev.text);
        } else if (ev.type === 'claim_check') {
          if (voiceOn() && ev.correcting) speaker.stop();
          const r = reply;
          if (ev.correcting || !r?._typer) {
            endReply();
            if (r) flagClaims(r, ev.claims);
          } else {
            // Typed reply still being shown: mark the claims once it's all there.
            reply = null;
            void typedOut(r).then(() => {
              r.classList.remove('typing');
              flagClaims(r, ev.claims);
            });
            pendingTyped = r;
          }
          if (ev.correcting) setActivity('thinking', t('checking her claims'));
        } else if (ev.type === 'replace') {
          // Phase 28: her reply failed a safety check; show the replacement instead.
          if (voiceOn()) speaker.stop();
          const r = reply ?? [...document.querySelectorAll('#messages .msg.assistant')].pop();
          finishTyping(r);
          if (r) {
            r.classList.remove('typing');
            setReply(r, ev.text);
          }
          if (videoView.active && voice.call?.active) videoView.herDone(ev.text);
          reply = null;
          pendingTyped = null;
        } else if (ev.type === 'proof') {
          // Phase 49: a screenshot she took; the strip lands on her reply when it's done.
          place(proofStrip([ev.id], true));
        } else if (ev.type === 'file') {
          // Phase 115: a file she shared (send_file): a chip that downloads it.
          place(fileChips([ev]));
          if (ev.made?.id) void autoSaveMade(ev);
          if (ev.made?.id && !viewerOpened && autoOpenOn()) {
            viewerOpened = true;
            openViewer(madeItem(ev), { auto: true });
          }
        } else if (ev.type === 'image') {
          endReply();
          place(bubble('assistant', '', 'photo', undefined, [`/api/uploads/${ev.id}`]));
        } else if (ev.type === 'slow') {
          // 3.4.5: a slow model (an Ollama on the processor): her plain words, Fix it, Keep waiting, Stop.
          append(slowBubble(ev.trouble, { el, t, onFix: (page) => void openSettings(page || 'models-routes'), onStop: () => $('#stop')?.click() }));
        } else if (ev.type === 'error') {
          dropBuilding();
          // 3.3.0: a service problem (her AI service down, the key rejected…) in her plain words with Fix it and Try again.
          // Fred fix B: the server keeps every turn error as a notice (ev.messageId): Try again and Report it.
          const shown = ev.trouble && !ev.speaker ? troubleNotice(ev.trouble, ev.message) : ev.speaker ? bubble('error', `${ev.speaker.name}: ${serverText(ev, ev.message)}`) : turnErrorNotice(ev.message, undefined, ev);
          if (ev.messageId) shown.dataset.saved = String(ev.messageId);
          append(shown);
        }
        // A call that was dropped (a fallback, a blocked reply) never stays half-written.
        if (ev.type === 'notice' || ev.type === 'replace' || ev.type === 'claim_check' || ev.type === 'done') dropBuilding();
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') append(bubble('error', err.message));
  } finally {
    dropBuilding();
    // C24: nobody is writing any more (also after an error or Stop).
    if (groupSpeaker) speakingNow(null);
    callApprovals.settle();
    if (voiceOn()) speaker.flush();
    talkEvent({ type: 'end' });
    if (videoView.active && voice.call?.active) videoView.herDone();
    // A typed reply finishes typing before the chat is redrawn (stopping shows it all at once).
    if (!controller.signal.aborted) await Promise.all([typedOut(reply), typedOut(pendingTyped)]);
    else finishTyping(pendingTyped);
    endReply();
    speaker.voice = null;
    state.streaming = null;
    v4Kick();
    setActivity(null);
    setComposerBusy(false);
    await loadConversations();
    const current = state.conversations.find((c) => c.id === state.currentId);
    if (current) $('#chat-title').textContent = current.title;
    // Redraw from the server so every message has its id, model and buttons.
    try {
      // docs/PERFORMANCE.md: at the bottom the chat keeps a window of the last PAGE messages (earlier ones
      // come back on scrolling up), so a long session never grows the page; reading up keeps them all.
      const c = await api(`/conversations/${state.currentId}?limit=${nearBottom($('#messages')) ? PAGE : Math.max(PAGE, (state.messages?.length ?? 0) + 10)}`);
      if (!c.activity && !state.streaming) {
        state.conv = { ...state.conv, earlier: c.earlier, pinned: c.pinned };
        renderPins();
        const errors = [...document.querySelectorAll('#messages .msg.error')];
        // P3FIXES: reading higher up when she finished? The redraw keeps your place.
        const box = $('#messages');
        const reading = !nearBottom(box);
        const top = box.scrollTop;
        renderMessages(c.messages, { keepScroll: reading, reuse: true });
        if (reading) box.scrollTop = top;
        // T77: her answer is in: maybe a suggested next message (never in a group or off the record).
        replied = !controller.signal.aborted && c.messages.at(-1)?.role === 'assistant';
        // Fred fix B: an error the server kept (a turnerror notice) is drawn from the chat itself.
        for (const e of errors) if (!e.dataset.saved || !c.messages.some((m) => String(m.id) === e.dataset.saved)) append(e);
        if (errors.some((e) => e.classList.contains('trouble'))) document.querySelector('#messages .continue-bar')?.remove();
      } else if (c.activity && !state.streaming && !state.watch) {
        // Phase 116: a queued message (or a note she got after her last step) already runs: follow it.
        renderMessages(c.messages, { busy: true });
        watchConversation(c);
      }
      renderPending(c.pending ?? []);
    } catch {
      /* keep what is shown */
    }
    refreshSaraStatus();
    void updateConvUsage();
    if (replied && state.currentId === turnConv && !isGroup(state.conv) && !state.conv?.offRecord && !state.conv?.private) void nextAsk.offer(turnConv);
    // Phase 114 (F2): her first reply lets the tour offer through the first-run queue.
    if (state.messages?.some((m) => m.role === 'assistant' && m.content.trim())) {
      state.replied = true;
      firstRun.pump();
    }
  }
}

// ---------- P3FIXES: unsent text per chat, and the cursor back in the message box ----------
const drafts = new Drafts(globalThis.sessionStorage);
const finePointer = () => !globalThis.matchMedia?.('(pointer: coarse)').matches;
/** Puts the cursor in the message box on computers (on phones that would pop the keyboard up). */
function focusComposer() {
  const input = $('#input');
  if (finePointer() && input && !input.disabled && input.offsetParent && !document.querySelector('dialog[open]:not(#today)')) input.focus({ preventScroll: true });
}
/** Keeps what is typed for the open chat (never for off-the-record chats). */
function keepDraft() {
  if (state.currentId && !state.conv?.offRecord && !state.editing) drafts.set(state.currentId, $('#input')?.value ?? '');
}
/** Switching chats: the chat left keeps its unsent text and the chat opened gets its own back. */
function moveDraft(fromId, fromPrivate) {
  const input = $('#input');
  if (!input || state.editing) return;
  const typed = input.value;
  // The same chat drawn again (a reload, a deep link): an empty box gets its draft back.
  if (fromId === state.currentId) {
    if (!typed.trim() && !state.conv?.offRecord && drafts.get(state.currentId)) {
      input.value = drafts.get(state.currentId);
      autosize();
    }
    return;
  }
  nextAsk.clear();
  if (fromId && !fromPrivate) drafts.set(fromId, typed);
  const mine = state.conv?.offRecord ? '' : drafts.get(state.currentId);
  input.value = fromId ? mine : typed.trim() ? typed : mine;
  autosize();
}
let draftTimer = 0;
$('#input').addEventListener('input', () => {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(keepDraft, 400);
});
addEventListener('pagehide', keepDraft);

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const alt = state.altSend === true;
  const now = state.nowSend === true;
  state.altSend = false;
  state.nowSend = false;
  const text = $('#input').value.trim() || (state.photos.length ? '(photo)' : state.docs.length ? '(document)' : '');
  if (!text) return;
  if (state.streaming || state.watch) {
    // Phase 116 (BR2 §5.5): while she works: the default (Enter), the other one (Alt+Enter), Interrupt now
    // (Ctrl/Cmd+Enter), or /steer /now /queue /btw.
    if (!busySendAllowed() || state.docs.length) return;
    $('#input').value = '';
    autosize();
    const images = state.photos.splice(0);
    renderAttachments();
    void sendBusy(text, { alt, images, ...(now ? { kind: 'interrupt' } : {}) });
    return;
  }
  $('#input').value = '';
  autosize();
  send(text);
});
// P3FIXES: after a send the chat's draft is gone and the cursor is back in the box (also after clicking Send).
$('#composer').addEventListener('submit', () => {
  nextAsk.clear();
  clearTimeout(draftTimer);
  keepDraft();
  focusComposer();
});

// T100 (E4, web/tap-keep.js): on a phone a tap on + or Send no longer misses while the keyboard closes.
keepFocusOnTap([$('#composer-plus'), $('#send')], $('#input'));
// T151 (E2, P5/P6, web/her-tabs.js): Name and personality in three tabs.
initHerTabs();

// P1 (web/enter-send.js): Enter sends (Shift+Enter = new line; IME and phone keyboards safe). With
// "Enter sends the message" off, Ctrl/Cmd+Enter sends; on, Ctrl/Cmd+Enter is Interrupt now (Phase 116).
enterSend($('#input'), (e) => {
  state.altSend = Boolean(e.altKey);
  state.nowSend = Boolean((e.ctrlKey || e.metaKey) && enterSendsOn());
  $('#composer').requestSubmit();
});
$('#input').addEventListener('keydown', (e) => {
  // Esc in the empty message box while she works = Stop (the same as the Stop button).
  if (e.key === 'Escape' && !e.isComposing && state.streaming && !$('#input').value.trim() && $('#send-menu')?.hidden !== false) {
    e.preventDefault();
    $('#stop')?.click();
  }
});

// T77 (web/composer-size.js): the box fits its text when typed in, when its width changes (Stop and
// the split Send on a phone, turning it, the side panel) and when code sets its text.
function autosize() {
  fitHeight($('#input'));
}
keepFitted($('#input'));
// T77 (web/next-ask.js): Suggest my next message: greyed in the box (Tab takes it), a chip on phones.
const nextAsk = initNextAsk({
  input: $('#input'),
  chip: $('#next-ask-chip'),
  ask: (id) => api(`/conversations/${id}/next-ask`, { method: 'POST', body: {} }),
  current: () => state.currentId,
  busy: () => Boolean(state.streaming || state.watch || state.editing),
  touch: () => touchFirst(),
});

$('#stop').addEventListener('click', async () => {
  if (state.currentId) await api(`/conversations/${state.currentId}/stop`, { method: 'POST', body: {} }).catch(() => {});
  state.streaming?.abort();
});

// ---------- Phase 49: previews and proof ----------
const PREVIEW_RE = /\/preview\/[0-9a-f]{32}\/[^\s)"'<>]*/;
function previewCard(output) {
  const m = PREVIEW_RE.exec(String(output ?? ''));
  if (!m) return null;
  const card = el('div', 'preview-card');
  card.dataset.url = m[0];
  const port = /port (\d+)/.exec(String(output))?.[1];
  card.append(el('span', '', '🖥️'), el('span', 'muted', port ? t('Her app (port {port})', { port }) : t('Her app')));
  const open = el('button', 'small', t('Preview'));
  open.type = 'button';
  open.addEventListener('click', () => openPreview(m[0]));
  card.append(open);
  return card;
}

function openPreview(url) {
  if (!url || !PREVIEW_RE.test(url)) return;
  state.previewUrl = url;
  const pane = $('#preview-pane');
  pane.hidden = false;
  $('#main').classList.add('has-preview');
  $('#preview-frame').src = url;
  $('#preview-newtab').href = url;
  $('#preview-where').textContent = url.replace(/^\/preview\/[0-9a-f]{32}/, '') || '/';
}
function closePreview() {
  state.previewUrl = null;
  $('#preview-pane').hidden = true;
  $('#main').classList.remove('has-preview');
  $('#preview-frame').removeAttribute('src');
}
$('#preview-close').addEventListener('click', closePreview);
$('#preview-reload').addEventListener('click', () => {
  // A sandboxed frame can't be reached from here (on purpose): reload it by setting its address again.
  if (state.previewUrl) $('#preview-frame').src = state.previewUrl;
});
$('#preview-width').addEventListener('click', () => {
  const phone = $('#preview-stage').classList.toggle('phone');
  $('#preview-width').setAttribute('aria-pressed', String(phone));
  $('#preview-width').textContent = phone ? `🖥 ${t('Desktop')}` : `📱 ${t('Phone')}`;
});

/** Phase 115 (BR1): a chip per file she shared with send_file (name, size, download). */
const fileSize = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
function fileChips(files) {
  const box = el('div', 'file-chips');
  for (const f of files) {
    // make_document: a document she made gets its card (Download, Open, Make changes).
    if (f.made?.id) {
      box.append(docCard(f));
      continue;
    }
    // T90: a picture, video or sound she shared plays in the message; a page, PDF or text opens beside the chat.
    const media = mediaKind(f.mime, f.name);
    if (media) {
      box.append(mediaRow([{ kind: media, src: inlineUrl(f.id), download: downloadUrl(f.id), name: f.name ?? '' }], 'file-media'));
      continue;
    }
    if (canView(f.name)) {
      const open = el('button', 'ghost small file-chip-open', t('Open'));
      open.type = 'button';
      open.title = t('Open {name} beside the chat', { name: f.name ?? '' });
      open.addEventListener('click', () => openViewer({ type: 'file', id: f.id, name: f.name ?? t('File') }));
      box.append(open);
    }
    const a = el('a', 'file-chip');
    a.href = `/api/files/${encodeURIComponent(f.id)}`;
    a.setAttribute('download', f.name ?? 'file');
    a.append(el('span', 'file-chip-name', f.name ?? t('File')), el('span', 'file-chip-size muted small', fileSize(Number(f.bytes ?? 0))));
    a.title = t('Download {name}', { name: f.name ?? '' });
    box.append(a);
    addSaveButtons(box, { url: `/api/files/${encodeURIComponent(f.id)}`, name: f.name ?? 'file' });
  }
  return box;
}
const VIA_NAMES = { telegram: 'Telegram', discord: 'Discord' };

/** A small strip of screenshots she took while testing (proof for her claims). */
function proofStrip(ids, live = false) {
  const strip = el('div', live ? 'proof-strip msg notice' : 'proof-strip');
  strip.append(el('span', 'proof-label', live ? t('📸 Screenshot from her testing browser') : t('📸 What she saw while testing')));
  for (const id of ids) {
    const img = document.createElement('img');
    img.src = `/api/uploads/${id}`;
    img.alt = t('Screenshot from her testing browser');
    img.loading = 'lazy';
    img.addEventListener('click', () => window.open(img.src, '_blank', 'noopener'));
    strip.append(img);
  }
  return strip;
}

// ---------- receipts ----------
/**
 * T93: Settings → Check her edits → "Show unmatched claims": 'clear' (the default) shows only clear misses,
 * 'all' every possible one, 'off' none. Flags saved before T93 have no level and count as possible.
 */
function claimsToShow(claims) {
  const mode = state.claimNotices ?? 'clear';
  return mode === 'off' ? [] : mode === 'all' ? claims : claims.filter((c) => c.sure === true);
}
const clipSaid = (s) => (s.length > 90 ? `${s.slice(0, 88).trimEnd()}…` : s);

function flagClaims(el, claims) {
  claims = claimsToShow(claims ?? []);
  if (!claims.length) return;
  el.querySelector(':scope > .claim-flag')?.remove();
  // A quiet, collapsed line (not a failure): the sentence, and inside it what to do.
  const note = document.createElement('details');
  note.className = 'claim-flag';
  const head = document.createElement('summary');
  const first = claims[0];
  head.textContent = first.problem === 'contradicted' ? t('Her own step says otherwise: “{sentence}”', { sentence: clipSaid(first.sentence) }) : t('Couldn’t match this to a step: “{sentence}”', { sentence: clipSaid(first.sentence) });
  if (claims.length > 1) head.textContent += ` ${t('(+{n} more)', { n: claims.length - 1 })}`;
  note.append(head);
  const body = document.createElement('div');
  body.className = 'claim-flag-body';
  for (const c of claims) {
    const p = document.createElement('p');
    p.textContent = c.problem === 'contradicted' ? t('“{sentence}”: her own step says otherwise.', { sentence: c.sentence }) : t('“{sentence}”: no step in this chat matches it.', { sentence: c.sentence });
    if (c.sure !== true) {
      const maybe = document.createElement('span');
      maybe.className = 'muted';
      maybe.textContent = t('Possible only: it may be a recap of earlier work or a step with another name.');
      p.append(' ', maybe);
    }
    body.append(p);
  }
  if (!state.conv?.readOnly) {
    const ask = document.createElement('button');
    ask.type = 'button';
    ask.className = 'ghost small claim-ask';
    // 3.4.2: "I saved it" with no save: the button says what to do.
    ask.textContent = claims[0].kind === 'planner' ? t('Ask her to really save it') : t('Ask her to really do it');
    ask.addEventListener('click', async () => {
      ask.disabled = true;
      await askInChat(t('You said "{sentence}", but I don\'t see that it happened. Please really do it now, or tell me why you can\'t.', { sentence: claims[0].sentence }));
      $('#composer').requestSubmit();
    });
    body.append(ask);
  }
  note.append(body);
  el.append(note);
}

// ---------- tool activity ----------
const STATUS_LABEL = { running: 'running…', ok: 'done', error: 'failed', denied: 'declined' };

// Everyday tools read as plain words with an icon; code tools (files, shell, git) stay monospace.
/** A span holding one of web/icons.js's line icons (decorative; the words beside it say what it is). */
function iconSpan(cls, name) {
  const span = el('span', cls);
  span.setAttribute('aria-hidden', 'true');
  const svg = icon(name) ?? icon('tool');
  if (svg) span.append(svg);
  return span;
}
const CODE_TOOL = /^(shell|read_file|write_file|edit_file|list_dir|search|find_files|git|git_\w+|github_\w+|review_code|delegate_task)$/;
// T212 C11/C12: a deploy or an infrastructure apply reads as its line (with the cost note), then the plan or the commands.
const PLAN_CARD = /^(infra_apply|ship_deploy|ship_rollback)$/;
const planCardText = (ev) => [ev.summary, ...['plan', 'commands'].flatMap((k) => (Array.isArray(ev.args?.[k]) ? ['', ...ev.args[k].map(String)] : []))].join('\n');

function toolBlock({ name, summary, status, output, ms, snapshotId }) {
  const d = document.createElement('details');
  d.className = `tool ${status}`;
  const sum = document.createElement('summary');
  const label = document.createElement('span');
  const plain = name && !CODE_TOOL.test(name);
  label.className = plain ? 'tool-summary plain' : 'tool-summary';
  label.textContent = summary || name || 'tool';
  if (plain) setIcon(label, TOOL_ICONS[name] ?? 'tool');
  const st = document.createElement('span');
  st.className = 'tool-status';
  sum.append(label, st);
  const pre = document.createElement('pre');
  d.append(sum, pre);
  fillToolBlock(d, { status, output, ms, snapshotId });
  return d;
}

/** Phase 63: the live card of a tool call being written (file path, the text growing, a line count). */
function buildingCard() {
  const d = document.createElement('div');
  d.className = 'tool running building';
  const head = el('div', 'building-head');
  head.append(el('span', 'tool-summary'), el('span', 'tool-status'));
  const pre = el('pre', 'building-code');
  pre.append(document.createElement('code'));
  d.append(head, pre);
  return d;
}

function fillBuildingCard(d, ev) {
  if (ev.id) d.dataset.call = ev.id;
  d.classList.toggle('file', ev.kind === 'file');
  const plain = Boolean(ev.name && !CODE_TOOL.test(ev.name));
  const label = d.querySelector('.tool-summary');
  label.classList.toggle('plain', plain);
  // A file shows its path (the tool's name until the path can be read); other tools their name.
  label.textContent = ev.kind === 'file' && ev.path ? ev.path : ev.name;
  if (plain) setIcon(label, TOOL_ICONS[ev.name] ?? 'tool');
  label.title = `${ev.name}${ev.path ? ` ${ev.path}` : ''}`;
  // T179 (G9): a list of edits says which edit it is on (the text shown is that edit's).
  d.querySelector('.tool-status').textContent = ev.edits ? t('writing edit {n}…', { n: ev.edits }) : ev.kind === 'file' && ev.lines ? (ev.lines === 1 ? t('writing… 1 line') : t('writing… {n} lines', { n: ev.lines })) : t('writing…');
  const pre = d.querySelector('.building-code');
  pre.hidden = !ev.preview;
  pre.classList.toggle('cut', Boolean(ev.cut));
  pre.firstChild.textContent = ev.preview;
  pre.scrollTop = pre.scrollHeight;
}

function addUndo(d, snapshotId) {
  if (!snapshotId || d.querySelector('.undo') || !state.conv) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ghost undo';
  btn.textContent = t('Undo to before this step');
  btn.addEventListener('click', async () => {
    if (!confirm(t('Put every file in this workspace back the way it was before this step? Later changes are undone (you can undo the undo).'))) return;
    btn.disabled = true;
    try {
      const r = await api(`/workspaces/${encodeURIComponent(state.conv.workspace)}/snapshots/${snapshotId}/restore`, { method: 'POST', body: { conversationId: state.conv.id } });
      append(bubble('notice', r.restored === 1 ? t('Workspace restored: 1 file put back, {removed} removed.', { removed: r.removed }) : t('Workspace restored: {restored} files put back, {removed} removed.', { restored: r.restored, removed: r.removed }), 'restore'));
    } catch (err) {
      append(bubble('error', err.message));
      btn.disabled = false;
    }
  });
  d.append(btn);
}

function fillToolBlock(d, { status, output, ms, snapshotId }) {
  addUndo(d, snapshotId);
  d.className = `tool ${status}`;
  d.querySelector('.tool-status').textContent = `${STATUS_LABEL[status] ? t(STATUS_LABEL[status]) : status}${ms !== undefined && status !== 'running' ? ` · ${(ms / 1000).toFixed(1)}s` : ''}`;
  d.querySelector('pre').textContent = output ?? '';
}

/**
 * Approvals that came from another app (MCP write tools; their id starts with "app-") as
 * "Claude Code wants to remember: I like tea". The server's summary is "<key name>: <what>".
 */
/** A key nobody named is "Another app" on the server: shown in the app language. */
const appName = (name) => (name === 'Another app' ? t('Another app') : name);

function appApprovalText(ev) {
  if (!String(ev.id ?? '').startsWith('app-')) return '';
  const m = /^(.*?): (Remember|Add a to-do|Save a note): ([\s\S]*)$/.exec(String(ev.summary ?? ''));
  if (!m) {
    const g = /^(.*?): ([\s\S]+)$/.exec(String(ev.summary ?? ''));
    return g ? t('{app} wants to: {what}', { app: appName(g[1]), what: g[2] }) : String(ev.summary ?? '');
  }
  const [, name, verb, what] = m;
  const app = appName(name);
  if (verb === 'Remember') return t('{app} wants to remember: {what}', { app, what });
  if (verb === 'Add a to-do') return t('{app} wants to add a to-do: {what}', { app, what });
  return t('{app} wants to save a note: {what}', { app, what });
}

/** 3.0.3: the card's wait ran out: no buttons, one quiet line, kept where it was (it did not run). */
function approvalTimedOut(card) {
  card.classList.add('approval-resolved');
  card.dataset.late = '';
  for (const b of card.querySelectorAll('button')) b.remove();
  card.querySelector('.approval-late-note')?.remove();
  const note = el('p', 'approval-late-note muted small', t('Not approved in time, so it did not run. Ask her again if you still want it.'));
  note.setAttribute('role', 'status');
  card.append(note);
}
/** 3.0.3: the resolved card of a timed-out approval, drawn again from the saved step. */
function lateApprovalCard(meta) {
  const card = el('div', 'approval');
  card.dataset.call = meta.toolCallId ?? '';
  const title = el('p', 'approval-title');
  title.append(el('span', 'approval-what', TOOL_NAME[meta.name] ? t('{app} wants to: {what}', { app: currentIdentity().name || t('Sara'), what: t(TOOL_NAME[meta.name]) }) : t('{name} wants to use {tool}:', { name: currentIdentity().name || t('Sara'), tool: meta.name })));
  title.dataset.raw = '';
  card.append(title);
  approvalTimedOut(card);
  return card;
}
// ---------- 3.0.3: a waiting approval is always within reach ----------
/** Opens the run (and any fold) a waiting card sits in and scrolls it, with its buttons, into view. */
function revealApproval(card, { focus = false } = {}) {
  if (!card?.isConnected) return;
  for (let d = card.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
  const go = () => {
    card.scrollIntoView({ block: 'nearest' });
    // A card taller than the chat: its buttons win.
    card.querySelector(':scope > .row')?.scrollIntoView({ block: 'nearest' });
    if (focus) card.querySelector(':scope > .row > button:not([disabled])')?.focus({ preventScroll: true });
  };
  go();
  requestAnimationFrame(go);
  syncActivityAnswers();
}
/** The card's own two answers (the same buttons her panel mirrors), its plain words, and Show. */
function waitingCards() {
  // A card whose wait ran out (approval-resolved) is no longer waiting.
  return [...document.querySelectorAll('#messages .approval')].filter((c) => c.isConnected && !c.classList.contains('approval-resolved'));
}
/** Its Allow and Deny (marked on the card; else the row's first and last button). */
function answerButtons(card) {
  const row = [...card.querySelectorAll(':scope > .row > button')];
  return [card.querySelector(':scope > .row > button[data-answer="yes"]') ?? row[0], card.querySelector(':scope > .row > button[data-answer="no"]') ?? (row.length > 1 ? row.at(-1) : undefined)];
}
function cardWords(card) {
  return ((card.querySelector('.approval-what') ?? card.querySelector('p'))?.textContent ?? '').trim();
}
function approvalAnswers() {
  const card = waitingCards()[0];
  if (!card) return [];
  const what = cardWords(card) || t('She asks before a step.');
  const [yes, no] = answerButtons(card);
  const out = [{ key: 'show', icon: 'warn', label: t('Waiting for your OK: show it'), what, run: () => revealApproval(card, { focus: true }) }];
  if (yes && !yes.disabled) out.push({ key: 'yes', icon: 'check', label: `${yes.textContent.trim()}: ${what}`, what, run: () => yes.click() });
  if (no && !no.disabled) out.push({ key: 'no', icon: 'close', label: `${no.textContent.trim()}: ${what}`, what, run: () => no.click() });
  return out;
}
/**
 * 3.3.0 (ezplain): one approval in view at a time. Is the card's answer row inside the visible part
 * of the chat (and the window)? Then the line above the message box stays quiet.
 */
function cardInView(card) {
  const row = card.querySelector(':scope > .row') ?? card;
  if (!card.isConnected || !row.getClientRects().length) return false;
  const r = row.getBoundingClientRect();
  const b = ($('#messages') ?? document.body).getBoundingClientRect();
  const top = Math.max(b.top, 0);
  const bottom = Math.min(b.bottom, innerHeight);
  return r.bottom > top + 4 && r.top < bottom - 4;
}
let restoringCards = 0;
/** The server waits for an answer but no card is in the chat (it was never drawn): draw it again. */
async function restoreWaitingCards() {
  if (!state.currentId || Date.now() - restoringCards < 3000) return;
  restoringCards = Date.now();
  try {
    const c = await api(`/conversations/${state.currentId}?limit=1`);
    for (const ev of c.activity?.approvals ?? []) {
      if (document.querySelector(`#messages .approval[data-call="${CSS.escape(ev.id)}"]`)) continue;
      const card = approvalCard(ev);
      append(card);
      revealApproval(card);
    }
  } catch {
    /* the next activity update tries again */
  }
}
/**
 * The "Waiting for your OK" line above the box. While the card is on screen it only says so; when
 * the card is scrolled away (or folded inside a long run) it gets the card's two answers and Show me,
 * so a waiting step can always be answered from where you are.
 */
function syncActivityAnswers() {
  const box = $('#activity-act');
  if (!box) return;
  const card = waitingCards()[0];
  const offscreen = card ? !cardInView(card) : false;
  if (!card && activity.status === 'waiting') void restoreWaitingCards();
  box.hidden = !offscreen;
  $('#activity')?.classList.toggle('appr-away', offscreen);
  if (!offscreen) return box.replaceChildren();
  const [yes, no] = answerButtons(card);
  const mirror = (src, cls) => {
    const b = el('button', cls, src.textContent.trim());
    b.type = 'button';
    b.disabled = src.disabled;
    b.addEventListener('click', () => {
      b.disabled = true;
      src.click();
      setTimeout(syncActivityAnswers, 400);
    });
    return b;
  };
  const show = el('button', 'ghost small', t('Show me'));
  show.type = 'button';
  show.addEventListener('click', () => revealApproval(card, { focus: true }));
  box.replaceChildren(...(yes ? [mirror(yes, 'small')] : []), ...(no ? [mirror(no, 'ghost small')] : []), show);
}
// Scrolling the chat shows or hides the line's answers (the card came into view, or left it).
let apprScroll = 0;
$('#messages')?.addEventListener('scroll', () => {
  if (apprScroll || !waitingCards().length) return;
  apprScroll = requestAnimationFrame(() => {
    apprScroll = 0;
    syncActivityAnswers();
  });
}, { passive: true });
addEventListener('resize', () => waitingCards().length && syncActivityAnswers());

function approvalCard(ev, block) {
  const card = document.createElement('div');
  card.className = 'approval';
  // R9: a named group, so a screen reader announces the card and its Allow / Deny as one thing.
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', t('Approval needed'));
  card.dataset.call = ev.id;
  const title = document.createElement('p');
  const what = document.createElement('pre');
  const fromApp = appApprovalText(ev);
  if (fromApp) {
    // UX 8: a change another app (MCP) asked for: one plain sentence, no tool names or JSON.
    title.textContent = fromApp;
    title.dataset.raw = '';
    what.hidden = true;
  } else if (TOOL_NAME[ev.name]) {
    // UI cleanup (wave 2): a built-in tool reads as its plain name with an icon and one sentence
    // on what it does; the exact command or details stay below, the raw name in small print.
    card.classList.add('approval-tidy');
    title.className = 'approval-title';
    title.append(
      iconSpan('approval-icon', TOOL_ICONS[ev.name] ?? (CODE_TOOL.test(ev.name) ? 'terminal' : 'tool')),
      el('span', 'approval-what', t('{app} wants to: {what}', { app: currentIdentity().name || t('Sara'), what: t(TOOL_NAME[ev.name]) })),
    );
    title.dataset.raw = '';
    // Phase 99: a board step reads as one plain line ("Move “Fix login” (Website) from To do to Doing").
    // MULTIMAIL: with several mailboxes an email's card reads From / To / Subject (the mailbox it goes from).
    what.textContent = ev.name === 'shell' ? String(ev.args.command ?? '') : (/^(card_|alerts_route$|repair_fix$)/.test(ev.name) || WORKAPP_CARD.test(ev.name) || (/^mail_(send|draft)$/.test(ev.name) && /^(SEND email|Draft email)\nFrom: /.test(ev.summary ?? ''))) && ev.summary ? ev.summary : JSON.stringify(ev.args, null, 2);
  } else {
    title.textContent = t('{name} wants to use {tool}:', { name: currentIdentity().name || t('Sara'), tool: ev.name });
    title.dataset.raw = '';
    what.textContent = ev.name === 'shell' ? String(ev.args.command ?? '') : PLAN_CARD.test(ev.name) && ev.summary ? planCardText(ev) : JSON.stringify(ev.args, null, 2);
  }
  const row = document.createElement('div');
  row.className = 'row';
  const c = ev.contradiction;
  // Phase 79: "Ask me before going on": the budget is reached; going on is the owner's explicit OK.
  if (ev.budget) {
    title.textContent = t('Budget reached: keep going?');
    title.dataset.raw = '';
    what.hidden = true;
    card.classList.add('approval-budget');
  }
  const decide = async (approved, how) => {
    card.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      await api(`/approvals/${ev.approvalId}`, { method: 'POST', body: { approved, ...(how ? { how } : {}) } });
      card.remove();
      // Phase 77: "Update the note" opens that note so you can correct it.
      if (how === 'update' && c) void openMemory({ focus: c.memoryId });
    } catch (err) {
      title.textContent = err.message;
    }
  };
  // Phase 80: "Ran in a sandbox": what the try did in a throwaway copy; Apply / Discard / Run for real.
  if (ev.sandbox) {
    title.textContent = t('Ran in a sandbox: apply it to your workspace?');
    title.dataset.raw = '';
    card.classList.add('approval-sandbox');
    card.append(title, sandboxSection(ev.sandbox), sandboxButtons(ev.sandbox, decide));
    if (block) block.open = false;
    return card;
  }
  // Phase 96: a skill's script, a skill to save, or a change to one (web/skills.js).
  if (ev.skill) {
    skillApproval(card, title, ev, decide);
    if (block) block.open = false;
    return card;
  }
  // Phase 88: computer use: what she would do where, and only the answers this card allows.
  if (ev.computer) {
    computerApproval(card, title, ev.computer, decide);
    if (block) block.open = false;
    return card;
  }
  // Phase 98: a plugin asked to check this (normally automatic) step with the owner.
  if (ev.plugin) title.after(pluginAskLine(ev.plugin));
  // Phase 117 part B (§5.10): a turn that carries someone else's forwarded mail: every tool asks.
  const untrustedNote = ev.untrusted ? Object.assign(document.createElement('p'), { className: 'muted small', textContent: t("This email had someone else's text in it, so every step asks you first.") }) : null;
  // Phase 81: "Known vulnerability": installing a known-vulnerable version needs an explicit override.
  const adv = ev.advisory;
  if (adv && !c) {
    title.textContent = t('Known vulnerability: install anyway?');
    title.dataset.raw = '';
    card.classList.add('approval-advisory');
  }
  // Phase 86: "Red-team before shipping": Red-team first / Ship / Don't.
  const rtg = ev.redteam;
  if (rtg && !c && !adv) {
    title.textContent = rtg.mode === 'ask' ? t('Red-team before shipping?') : t('Ship after the red-team run?');
    title.dataset.raw = '';
    card.classList.add('approval-advisory');
  }
  const yes = document.createElement('button');
  yes.type = 'button';
  yes.textContent = c ? t('Do it anyway') : adv ? t('Install anyway') : rtg ? t('Ship without it') : ev.budget ? t('Keep going') : ev.sandboxFirst ? t('Try it in a copy') : t('Allow');
  yes.addEventListener('click', () => decide(true, c || adv ? 'override' : undefined));
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'ghost';
  no.textContent = c ? t("Don't") : adv ? t("Don't install") : ev.budget ? t('Wrap up') : t('Deny');
  no.addEventListener('click', () => decide(false, c || adv ? 'deny' : undefined));
  yes.dataset.answer = 'yes';
  no.dataset.answer = 'no';
  row.append(yes, no);
  // E7 (A1): a plain ask can be answered once for good (Undo on the card, or Settings → Tools).
  if (ev.alwaysOk && !c && !adv && !rtg && !ev.budget && !ev.sandboxFirst) yes.after(alwaysAllowButton(ev, card));
  if (rtg && !c && !adv && rtg.mode === 'ask') {
    const first = document.createElement('button');
    first.type = 'button';
    first.textContent = t('Red-team first');
    first.addEventListener('click', () => decide(false, 'redteam'));
    row.prepend(first);
    yes.className = 'ghost';
  }
  if (c) {
    const upd = document.createElement('button');
    upd.type = 'button';
    upd.className = 'ghost';
    upd.textContent = t('Update the note');
    upd.addEventListener('click', () => decide(false, 'update'));
    row.append(upd);
    card.classList.add('approval-contradict');
  }
  // Gmail organizing: the count-first card ("Archive 4,213 emails?", the search, a few of them).
  const gm = ev.detail?.kind === 'gmail' ? gmailApproval(ev.detail) : null;
  if (gm) {
    const q = title.querySelector('.approval-what');
    if (q) q.textContent = gmailQuestion(ev.detail);
    else title.textContent = gmailQuestion(ev.detail);
    what.hidden = true;
    card.classList.add('approval-gmail');
  }
  // T176 (C34): Install it for me for an npm package: the exact command, version, publisher and place.
  const npm = ev.detail?.kind === 'npm' ? npmApproval(ev.detail) : null;
  if (npm) {
    const q = title.querySelector('.approval-what');
    if (q) q.textContent = npmQuestion(ev.detail);
    else title.textContent = npmQuestion(ev.detail);
    what.hidden = true;
    if (ev.detail.lookAlike) card.classList.add('approval-advisory');
  }
  // T101 (C11): a tool server's tool that describes itself differently since it was allowed: one quiet line.
  const changedNote = /^mcp_/.test(ev.name ?? '') && String(ev.summary ?? '').startsWith('Changed since you allowed it.') ? el('p', 'muted small approval-changed', t('This tool describes itself differently than when you allowed it. Your OK allows the new version; it asks only this once.')) : null;
  // C8: what this step costs, and the spend limit it reached (Allow = this one call).
  card.append(title, ...(changedNote ? [changedNote] : []), ...(ev.price || ev.spend ? spendLines(ev) : []), ...(untrustedNote ? [untrustedNote] : []), ...(c ? [contradictionSection(c)] : []), ...(adv ? [advisorySection(adv)] : []), ...(rtg && !c && !adv ? [redteamGateSection(rtg)] : []), ...(ev.budget ? [budgetMeter(ev.budget)] : []), ...(gm ? [gm] : []), ...(npm ? [npm] : []), what, ...(ev.sandboxFirst ? [sandboxFirstNote(ev.sandboxFirst)] : []), row);
  if (card.classList.contains('approval-tidy')) {
    if (TOOL_WORDS[ev.name]) title.after(el('p', 'approval-about muted small', t(TOOL_WORDS[ev.name])));
    row.append(el('span', 'tool-raw approval-raw', ev.name));
  }
  if (block) block.open = false;
  return card;
}

// ---------- Phase 88: computer-use cards (docs/design/COMPUTER_USE.md §9.2) ----------
const CU_ROLE = {
  button: (n) => t('the button “{name}”', { name: n }),
  link: (n) => t('the link “{name}”', { name: n }),
  textbox: (n) => t('the field “{name}”', { name: n }),
  combobox: (n) => t('the list “{name}”', { name: n }),
  checkbox: (n) => t('the checkbox “{name}”', { name: n }),
  radio: (n) => t('the option “{name}”', { name: n }),
};
const cuTarget = (k) => (k.name ? (CU_ROLE[k.role] ?? ((n) => `“${n}”`))(k.name) : t('the page'));
const CU_ASK = {
  click: (a) => t('{name} wants to click {target} on {site}', a),
  type: (a) => t('{name} wants to type into {target} on {site}', a),
  select: (a) => t('{name} wants to choose in {target} on {site}', a),
  keys: (a) => t('{name} wants to press keys on {site}', a),
  upload: (a) => t('{name} wants to upload a file to {target} on {site}', a),
  login: (a) => t('{name} wants to sign in to {site} with your saved “{login}” login', a),
  // Phase 91: a login from the owner's own password manager on that computer.
  pmLogin: (a) => t('{name} wants to sign in to {site} with your password manager ({managers})', a),
};
const CU_TEXT = { type: (a) => t('Text: {text}', a), select: (a) => t('Option: {text}', a), keys: (a) => t('Keys: {text}', a), upload: (a) => t('File: {text}', a) };
const CU_KIND = { click: () => t('clicking'), type: () => t('typing'), select: () => t('choosing in lists'), keys: () => t('pressing keys'), upload: () => t('uploading files') };
function computerApproval(card, title, k, decide) {
  card.classList.add('approval-computer');
  card.classList.add('approval-tidy');
  if (k.risk === 'payment' || k.risk === 'account') card.classList.add('approval-advisory');
  title.className = 'approval-title';
  const managers = Array.isArray(k.managers) ? k.managers.join(', ') : '';
  const ask = (k.action === 'login' && managers ? CU_ASK.pmLogin : (CU_ASK[k.action] ?? CU_ASK.click))({ name: currentIdentity().name || t('Sara'), target: cuTarget(k), site: k.site, login: k.name || '', managers });
  title.replaceChildren(iconSpan('approval-icon', k.action === 'type' ? 'keyboard' : k.action === 'login' ? 'lock' : 'pointer'), el('span', 'approval-what', ask));
  title.dataset.raw = '';
  const where = el('p', 'approval-about muted small', t('In the {brand} browser on {computer}.', { computer: k.computer }));
  where.dataset.raw = '';
  const lines = [where];
  if (k.text && CU_TEXT[k.action]) {
    const tx = el('p', 'cu-card-text small', CU_TEXT[k.action]({ text: k.text }));
    tx.dataset.raw = '';
    lines.push(tx);
  }
  // Phase 90: a saved login fills on that computer only; she never sees the password.
  if (k.action === 'login') {
    const kept = el('p', 'muted small', t('The password stays on {computer}: Sara never sees it.', { computer: k.computer }));
    kept.dataset.raw = '';
    lines.push(kept);
  }
  if (k.action === 'login' && managers) {
    const unlock = el('p', 'muted small', t('If it is locked, you unlock it yourself in its own window there.'));
    unlock.dataset.raw = '';
    lines.push(unlock);
  }
  const why = k.risk === 'login' && managers ? t('Signing in with your password manager: this asks every time.') : k.risk === 'login' ? t('Using a saved login: this asks every time.') : k.risk === 'payment' ? t('A payment or purchase: this asks every time.') : k.risk === 'account' && k.choices.includes('task') ? t('Account or security settings: this asks once per task.') : k.risk === 'account' ? t('Passwords, two-step sign-in and recovery settings: this asks every time.') : k.risk === 'send' ? t('Sending something as you: this asks every time.') : k.choices.includes('task') ? t('Her first action on this site in this task.') : k.choices.includes('always') ? t('Every action asks (your setting).') : t('This asks every time.');
  lines.push(el('p', 'muted small', why));
  const row = el('div', 'row');
  const btn = (label, cls, fn) => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', fn);
    row.append(b);
    return b;
  };
  // HANDSFREE: "Let her finish this task": no more cards in this task (the hard limits still ask).
  if (k.choices.includes('free')) btn(t('Let her finish this task'), '', () => decide(true, 'free'));
  btn(t('Allow once'), k.choices.includes('free') ? 'ghost' : '', () => decide(true));
  if (k.choices.includes('task')) btn(t('Allow for this task'), 'ghost', () => decide(true, 'task'));
  if (k.choices.includes('always')) btn(t('Always on {site}', { site: k.site }), 'ghost', () => decide(true, 'always'));
  btn(t("Don't"), 'ghost', () => decide(false));
  card.append(title, ...lines, row);
}

// ---------- Phase 77: her plans checked against what you decided ----------
const contradictRule = {
  'push-branch': (x) => t('rule: no push to {branch}', { branch: x.join(', ') }),
  'no-push': () => t('rule: no pushing'),
  'force-push': () => t('rule: no force push'),
  'tests-first': (x) => (x[0] === 'commit' ? t('rule: tests before every commit') : t('rule: tests before every push')),
  path: (x) => t('rule: hands off {path}', { path: x.join(' ') }),
  'package-manager': (x) => t('rule: not {program}', { program: x.join(', ') }),
  command: (x) => t('rule: never {command}', { command: x.join(' ') }),
  fuzzy: (x) => t('shared words {words}', { words: x.map((w) => `“${w}”`).join(', ') }),
};
const sureWord = { high: () => t('high'), medium: () => t('medium'), low: () => t('low') };
/** The note's [why …; sure …] line, in the app language (the same format as her memory notes). */
function contradictBracket(c) {
  const reasons = [];
  if (c.words?.length && c.rule !== 'fuzzy') reasons.push(t('words {words}', { words: c.words.slice(0, 4).map((w) => `“${w}”`).join(', ') }));
  const rule = contradictRule[c.rule];
  if (rule) reasons.push(rule(Array.isArray(c.target) ? c.target : []));
  return `[${t('why: {reasons}; sure: {sure}', { reasons: reasons.join(' + '), sure: (sureWord[c.sure] ?? sureWord.low)() })}]`;
}
/** The approval card's "This goes against something you decided" section. */
function contradictionSection(c) {
  const box = el('div', 'contradict');
  const head = el('p', 'contradict-head');
  head.append(iconSpan('contradict-icon', 'warn'), el('strong', '', t('This goes against something you decided')));
  const note = el('blockquote', 'contradict-note', `“${c.note}”`);
  note.dataset.raw = '';
  const meta = el('p', 'contradict-meta muted small', [t('Decided on {date}', { date: memDay(c.decidedOn) }), c.quote ? t('Your words: “{quote}”', { quote: c.quote }) : ''].filter(Boolean).join(' · '));
  meta.dataset.raw = '';
  const why = el('p', 'contradict-why muted small', contradictBracket(c));
  why.dataset.raw = '';
  box.append(head, note, meta, why);
  // Other notes the same step goes against (one answer covers them all).
  for (const o of Array.isArray(c.also) ? c.also.slice(0, 3) : []) {
    const more = el('p', 'contradict-also small', t('Also: “{note}” ({date})', { note: o.note, date: memDay(o.decidedOn) }));
    more.dataset.raw = '';
    box.append(more);
  }
  return box;
}
/** A flag under her step: she was told and mentions it (or how a stop ended). */
function contradictionFlag(c) {
  const box = el('div', `contradict-flag${c.act === 'stop' ? ' contradict-stopped' : ''}`);
  box.dataset.call = c.callId ?? '';
  box.dataset.mem = String(c.memoryId);
  const head =
    c.act !== 'stop' ? t('This may go against something you decided:') : c.answer === 'override' ? t('You chose to do it anyway, against what you decided:') : c.answer === 'update' ? t('Stopped so you can update the note:') : t('Stopped: it goes against what you decided:');
  const body = el('div', 'contradict-flag-body');
  const q = el('span', 'contradict-flag-note', `“${c.note}”`);
  q.dataset.raw = '';
  const why = el('span', 'contradict-why muted small', contradictBracket(c));
  why.dataset.raw = '';
  body.append(el('span', 'contradict-flag-head', head), q, why);
  const open = el('button', 'linkish small', t('Open the note'));
  open.type = 'button';
  open.addEventListener('click', () => void openMemory({ focus: c.memoryId }));
  body.append(open);
  box.append(iconSpan('contradict-icon', 'warn'), body);
  return box;
}

// ---------- tools settings ----------
// L11: what each built-in tool is for, in plain words (her own instructions stay out of tooltips).
const TOOL_WORDS = {
  list_dir: 'See which files and folders are in her workspace.',
  read_file: 'Read a file in her workspace.',
  write_file: 'Create or replace a file in her workspace.',
  edit_file: 'Change part of a file in her workspace.',
  find_files: 'Find files in her workspace by name or pattern.',
  search: 'Search the files in her workspace for words.',
  shell: 'Run a command in her workspace (for example to build or test a project).',
  web_fetch: 'Open a public web page and read it.',
  web_search: 'Search the web.',
  todo: 'Your to-do list and projects.',
  todo_sync: 'Sync your to-dos with Todoist, Notion, Obsidian or Linear (the first sync asks you).',
  note: 'Notes she keeps for you.',
  remind: 'Reminders at a time or a place.',
  scrapbook: 'Your shared scrapbook of moments and inside jokes.',
  recall: 'Look back through your past conversations.',
  remember_fact: 'Save a note in her memory when you type /remember in a chat or a linked app.',
  library: 'Read the documents you gave her.',
  tune_personality: 'Change one of her personality dials when you ask her to.',
  change_setting: 'Change your text size, Night or Day, the color, her voice or your name when you ask her to (with Undo).',
  code_map: 'An overview of the code in her workspace.',
  code_find: 'Find code in her workspace by name or words.',
  code_refs: 'Find where something in the code is used.',
  code_deps: 'Which files use which other files.',
  recipe_save: 'Save how she did a tricky job, to do it again later.',
  skill_use: 'Open one of her skills (a how-to) to follow it.',
  skill_read: 'Read a file that comes with one of her skills.',
  skill_find: 'Look through her skills.',
  skill_run: 'Run a script that comes with one of her skills (asks you first).',
  skill_save: 'Save a new skill or change one (you see it in the steps and can undo it).',
  skill_update: 'Change one of her skills when a step was wrong (the old version is kept; you can undo it).',
  recipe_find: 'Look through the recipes she saved.',
  recipe_use: 'Follow a saved recipe.',
  share_photo: 'Send you one of her own pictures.',
  take_photo: 'Make a new picture of herself to send you.',
  ssh_servers: 'See the list of your servers she can reach over SSH.',
  ssh_connect: 'Add one of your servers to work on over SSH (you sign in to it in Settings).',
  ssh_run: 'Run a command on one of your servers over SSH.',
  ssh_upload: 'Copy a file from her workspace up to one of your servers.',
  ssh_download: 'Copy a file from one of your servers down into her workspace.',
  ssh_forget_password: 'Forget a saved server password.',
  ssh_revoke_key: 'Remove her SSH key from one of your servers.',
  ssh_remove_server: 'Remove a server from her list.',
  start_job: 'Start a long task in the background and keep talking.',
  job_status: 'Check on a background task.',
  job_input: 'Type into a running background task.',
  stop_job: 'Stop a background task.',
  git: 'Look at the project history and changes (read only).',
  git_commit: 'Save a checkpoint of the project (a commit).',
  git_branch: 'Start or switch to a separate line of work (a branch).',
  git_push: 'Send the saved work to GitHub.',
  delegate_task: 'Hand a coding job to Claude Code or Grok Build.',
  preview_start: 'Show you a web app she runs, next to the chat.',
  preview_stop: 'Close a preview.',
  browser_open: 'Open a page in her testing browser.',
  browser_screenshot: 'Take a picture of the page in her testing browser.',
  browser_click: 'Click something in her testing browser.',
  browser_type: 'Type into a box in her testing browser.',
  browser_read: 'Read the page in her testing browser.',
  browser_check: 'Check that a page in her testing browser works.',
  github_list: 'List issues and pull requests on GitHub.',
  github_read: 'Read an issue or pull request on GitHub.',
  github_create_issue: 'Open a new issue on GitHub.',
  github_comment: 'Comment on GitHub.',
  github_open_pr: 'Open a pull request on GitHub.',
  home_status: 'See your smart home (Home Assistant).',
  spotify_search: 'Search Spotify for songs, albums, artists and playlists.',
  spotify_now_playing: 'See what you are listening to on Spotify.',
  spotify_my_playlists: 'See your Spotify playlists.',
  spotify_top: 'See your most-played songs and artists on Spotify.',
  spotify_devices: 'See your Spotify devices (phone, computer, speakers).',
  spotify_playlist_create: 'Make a new private Spotify playlist.',
  spotify_playlist_add: 'Add songs to one of your Spotify playlists.',
  spotify_playback: 'Play, pause, skip, set the volume, shuffle and queue songs on Spotify, when you ask for music.',
  home_control: 'Switch things in your smart home (Home Assistant).',
  gmail_search: 'Search your Gmail.',
  gmail_read: 'Read an email.',
  gmail_thread: 'Read a whole email conversation.',
  gmail_needs_answer: 'Find emails waiting for your answer.',
  gmail_draft: 'Write an email draft for you to check and send.',
  gmail_send: 'Send an email when you clearly ask her to.',
  gmail_organize: 'Archive, mark read, label, star, trash or mark spam on many emails at once. Shows the count first; Undo for 30 days.',
  gmail_undo: 'Undo a change she made to your Gmail.',
  gmail_labels: 'See your Gmail labels.',
  gmail_senders: 'See who sends you the most email, to tidy up.',
  gmail_unsubscribe_info: 'Find the unsubscribe link of a sender (you open it yourself).',
  calendar_events: 'See your Google Calendar.',
  calendar_add: 'Add an event to your Google Calendar.',
  calendar_remove: 'Delete an event from your Google Calendar.',
  mail_accounts: 'See which mailboxes are connected.',
  mail_add_account: 'Show where to add another email account.',
  mail_search: 'Search any of your mailboxes (Gmail, Outlook, Yahoo, iCloud…).',
  mail_read: 'Read an email.',
  mail_thread: 'Read a whole email conversation.',
  mail_needs_answer: 'Find emails waiting for your answer.',
  mail_draft: 'Write an email draft for you to check and send.',
  mail_send: 'Send an email when you clearly ask her to.',
  mail_organize: 'Archive, mark read, flag, categorize, move, trash or mark spam on many emails at once. Shows the count first; Undo for 30 days.',
  mail_undo: 'Undo a change she made to your mail.',
  mail_folders: 'See the folders and categories of a mailbox.',
  mail_senders: 'See who sends you the most email, to tidy up.',
  mail_unsubscribe_info: 'Find the unsubscribe link of a sender (you open it yourself).',
  calendar_update: 'Change an event on your Outlook calendar.',
  team_task: 'Lead a team of helpers on a bigger job.',
  team_status: 'Check on a team task.',
  starter_create: 'Start a new project from a ready-made template.',
  project_note: 'Remember things about a coding project.',
  settings_guide: 'Look up how this app works, to help you with settings.',
  review_code: 'Review code changes and say what to fix.',
  github_post_review: 'Post her code review on GitHub.',
  work_on_issue: 'Have her team work a GitHub issue through to a pull request.',
  shared_list: 'Your shared lists: music, books and shows.',
  change_outfit: 'Change into another of her saved looks.',
  moments: 'Find and show photos from your album of moments.',
};
// UI cleanup: each tool with a plain name, an icon, a sentence on what it lets her do and its raw
// name in small print; grouped by topic, each group with a summary and "Set all to".
/** R6: work-app changes whose card text is her diff (old → new, + added lines). */
const WORKAPP_CARD = /^(gdoc_(append|replace_text)|gsheet_(update_range|append_rows)|excel_update_range|word_fill|slack_(post|react|status|remind)|teams_post|invoice_send)$/;
const TOOL_NAME = {
  alerts_route: 'Choose where alerts go',
  invoice_send: 'Email an invoice',
  repair_fix: 'Fix herself', repair_status: 'Check what is wrong',
  list_dir: 'See her files', read_file: 'Read files', write_file: 'Write files', edit_file: 'Edit files', search: 'Search her files', find_files: 'Find files',
  code_map: 'Code overview', code_find: 'Find code', code_refs: 'Where code is used', code_deps: 'How files connect',
  starter_create: 'Start a project from a template', project_note: 'Project notes', review_code: 'Review code',
  shell: 'Run commands', start_job: 'Start a background task', job_status: 'Check a background task', job_input: 'Type into a background task', stop_job: 'Stop a background task', delegate_task: 'Hand a job to a coding agent',
  git: 'Look at project history', git_commit: 'Save a checkpoint (commit)', git_branch: 'Make or switch a branch', git_push: 'Send work to GitHub (push)',
  github_list: 'List GitHub issues and pull requests', github_read: 'Read a GitHub issue or pull request', github_create_issue: 'Open a GitHub issue', github_comment: 'Comment on GitHub', github_open_pr: 'Open a pull request', github_post_review: 'Post a code review on GitHub',
  team_task: 'Lead a team on a big job', team_status: 'Check on the team', work_on_issue: 'Work a GitHub issue with the team',
  web_search: 'Search the web', web_fetch: 'Open web pages',
  preview_start: 'Show you an app she runs', preview_stop: 'Close a preview', browser_open: 'Open a page in her test browser', browser_screenshot: 'Screenshot her test browser', browser_click: 'Click in her test browser', browser_type: 'Type in her test browser', browser_read: 'Read her test browser', browser_check: 'Check a page works',
  todo: 'To-dos', todo_sync: 'Sync to-dos', note: 'Notes', remind: 'Reminders', shared_list: 'Shared lists',
  recall: 'Look back at past chats', remember_fact: 'Remember on command (/remember)', library: 'Read your documents', recipe_save: 'Save a recipe', recipe_find: 'Find a recipe', recipe_use: 'Follow a recipe',
  skill_use: 'Use a skill', skill_read: 'Read a skill\'s file', skill_find: 'Find a skill', skill_run: 'Run a skill\'s script', skill_save: 'Save a skill', skill_update: 'Change a skill',
  scrapbook: 'Scrapbook', moments: 'Our moments', share_photo: 'Send her pictures', take_photo: 'Make a new picture', change_outfit: 'Change her outfit',
  gmail_search: 'Search Gmail', gmail_read: 'Read an email', gmail_thread: 'Read an email conversation', gmail_needs_answer: 'Find emails to answer', gmail_draft: 'Draft an email', gmail_send: 'Send an email',
  gmail_organize: 'Organize your Gmail', gmail_undo: 'Undo a Gmail change', gmail_labels: 'See Gmail labels', gmail_senders: 'Gmail clean-up summary', gmail_unsubscribe_info: 'Find unsubscribe links',
  // R6 (docs/WORK_APPS.md): the card shows her own old → new lines (the summary), not the arguments.
  gdoc_append: 'Add to a Google doc', gdoc_replace_text: 'Change a Google doc', gsheet_update_range: 'Change cells in a Google sheet', gsheet_append_rows: 'Add rows to a Google sheet', excel_update_range: 'Change cells in an Excel workbook', word_fill: 'Fill in a Word file', slack_post: 'Post in Slack', slack_react: 'React in Slack', slack_status: 'Set your Slack status', slack_remind: 'Make a Slack reminder', teams_post: 'Post in Teams',
  calendar_events: 'See your calendar', calendar_add: 'Add a calendar event', calendar_remove: 'Delete a calendar event', calendar_update: 'Change a calendar event',
  mail_accounts: 'See your mailboxes', mail_add_account: 'Add an email account', mail_search: 'Search your mail', mail_read: 'Read an email', mail_thread: 'Read an email conversation', mail_needs_answer: 'Find emails to answer', mail_draft: 'Draft an email', mail_send: 'Send an email',
  mail_organize: 'Organize your mail', mail_undo: 'Undo a mail change', mail_folders: 'See mail folders', mail_senders: 'Mail clean-up summary', mail_unsubscribe_info: 'Find unsubscribe links',
  home_status: 'See your smart home', home_control: 'Switch things at home',
  spotify_search: 'Search Spotify', spotify_now_playing: 'What is playing', spotify_my_playlists: 'Your playlists', spotify_top: 'Your most-played music', spotify_devices: 'Your Spotify devices', spotify_playlist_create: 'Make a playlist', spotify_playlist_add: 'Add songs to a playlist', spotify_playback: 'Control playback',
  npm_install: 'Install a missing npm package (never for the whole computer)',
  ssh_servers: 'List your servers', ssh_connect: 'Add a server', ssh_run: 'Run commands on a server', ssh_upload: 'Copy a file to a server', ssh_download: 'Copy a file from a server', ssh_forget_password: 'Forget a server password', ssh_revoke_key: 'Remove her key from a server', ssh_remove_server: 'Remove a server',
  tune_personality: 'Adjust her personality', settings_guide: 'Look up how the app works', change_setting: 'Change an everyday setting',
  board_list: 'Look at your board', card_add: 'Put a card on your board', card_move: 'Move a card on your board', card_comment: 'Comment on a card', card_ask: 'Ask you about a card', card_assign: 'Assign a card',
  agenda_add: 'Added to her plans', agenda_goal: 'Suggest a goal', agenda_list: 'Look at her plans',
};
const TOOL_GROUP_OF = {
  todo: 'plan', todo_sync: 'plan', note: 'plan', remind: 'plan', shared_list: 'plan',
  board_list: 'plan', card_add: 'plan', card_move: 'plan', card_comment: 'plan', card_ask: 'plan', card_assign: 'plan',
  agenda_add: 'plan', agenda_goal: 'plan', agenda_list: 'plan',
  recall: 'memory', remember_fact: 'memory', library: 'memory', recipe_save: 'memory', recipe_find: 'memory', recipe_use: 'memory',
  skill_use: 'memory', skill_read: 'memory', skill_find: 'memory', skill_run: 'run', skill_save: 'memory', skill_update: 'memory',
  scrapbook: 'pictures', moments: 'pictures', share_photo: 'pictures', take_photo: 'pictures', change_outfit: 'pictures',
  web_search: 'web', web_fetch: 'web',
  gmail_search: 'mail', gmail_read: 'mail', gmail_thread: 'mail', gmail_needs_answer: 'mail', gmail_draft: 'mail', gmail_send: 'mail', calendar_events: 'mail', calendar_add: 'mail', calendar_remove: 'mail',
  gmail_organize: 'mail', gmail_undo: 'mail', gmail_labels: 'mail', gmail_senders: 'mail', gmail_unsubscribe_info: 'mail', calendar_update: 'mail',
  mail_accounts: 'mail', mail_add_account: 'mail', mail_search: 'mail', mail_read: 'mail', mail_thread: 'mail', mail_needs_answer: 'mail', mail_draft: 'mail', mail_send: 'mail', mail_organize: 'mail', mail_undo: 'mail', mail_folders: 'mail', mail_senders: 'mail', mail_unsubscribe_info: 'mail',
  home_status: 'home', home_control: 'home',
  list_dir: 'files', read_file: 'files', write_file: 'files', edit_file: 'files', search: 'files', find_files: 'files', code_map: 'files', code_find: 'files', code_refs: 'files', code_deps: 'files', starter_create: 'files', project_note: 'files', review_code: 'files',
  shell: 'run', npm_install: 'run', start_job: 'run', job_status: 'run', job_input: 'run', stop_job: 'run', delegate_task: 'run',
  git: 'git', git_commit: 'git', git_branch: 'git', git_push: 'git', github_list: 'git', github_read: 'git', github_create_issue: 'git', github_comment: 'git', github_open_pr: 'git', github_post_review: 'git',
  team_task: 'team', team_status: 'team', team_run: 'team', work_on_issue: 'team',
  preview_start: 'browser', preview_stop: 'browser', browser_open: 'browser', browser_screenshot: 'browser', browser_click: 'browser', browser_type: 'browser', browser_read: 'browser', browser_check: 'browser',
  ssh_servers: 'ssh', ssh_connect: 'ssh', ssh_run: 'ssh', ssh_upload: 'ssh', ssh_download: 'ssh', ssh_forget_password: 'ssh', ssh_revoke_key: 'ssh', ssh_remove_server: 'ssh',
  tune_personality: 'her', settings_guide: 'her', change_setting: 'her',
  spotify_search: 'music', spotify_now_playing: 'music', spotify_my_playlists: 'music', spotify_top: 'music', spotify_devices: 'music', spotify_playlist_create: 'music', spotify_playlist_add: 'music', spotify_playback: 'music',
};
const TOOL_GROUP_ORDER = ['plan', 'memory', 'pictures', 'web', 'mail', 'home', 'music', 'her', 'files', 'run', 'git', 'team', 'browser', 'ssh', 'mcp', 'other'];
const TOOL_GROUP_ICON = { plan: 'todo', memory: 'recall', pictures: 'photo', web: 'globe', mail: 'mail', home: 'home', music: 'music', her: 'sliders', files: 'folder', run: 'terminal', git: 'branch', team: 'team', browser: 'compass', ssh: 'server', mcp: 'puzzle', other: 'tool' };
const TOOL_GROUP_TEXT = {
  plan: 'Planner and notes', memory: 'Memory and know-how', pictures: 'Pictures and keepsakes', web: 'The web', mail: 'Email and calendar', home: 'Smart home', music: 'Music',
  her: 'Her and this app', files: 'Files and code', run: 'Running commands', git: 'Git and GitHub', team: 'Her team', browser: 'Test browser and previews',
  ssh: 'Servers over SSH', mcp: 'Other programs (MCP)', other: 'Other tools',
};
const TOOL_GROUP_ABOUT = {
  plan: 'Your to-dos, notes, reminders and shared lists.', memory: 'Looking back at your chats, your documents and how she did tricky jobs.', pictures: 'Her pictures, outfits, the scrapbook and your album.',
  web: 'Searching the web and reading public pages.', mail: 'Your Gmail and Google Calendar. Sending, organizing mail and adding events ask first.', home: 'Lights, sensors and switches through Home Assistant.', music: 'Spotify: search, what is playing, your playlists. Changing playlists asks first.',
  her: 'Changing her personality dials and looking up how the app works.', files: 'Reading and changing files in her workspace.', run: 'Commands and long tasks on this server.',
  git: 'Project history and GitHub: commits, branches, issues and pull requests.', team: 'Helpers she leads on bigger jobs.', browser: 'A browser without a window she tests her web apps in.',
  ssh: 'Your other servers over SSH. Commands ask first.', mcp: 'Tools from other programs you added.', other: 'Tools that fit no other group.',
};
// Why a tool can't be used yet, and the page that sets it up.
const TOOL_NEEDS = {
  web_search: 'search', github_list: 'github', github_read: 'github', github_create_issue: 'github', github_comment: 'github', github_open_pr: 'github', github_post_review: 'github', work_on_issue: 'github',
  gmail_search: 'google', gmail_read: 'google', gmail_thread: 'google', gmail_needs_answer: 'google', gmail_draft: 'google', gmail_send: 'google', calendar_events: 'google', calendar_add: 'google', calendar_remove: 'google',
  gmail_organize: 'google', gmail_undo: 'google', gmail_labels: 'google', gmail_senders: 'google', gmail_unsubscribe_info: 'google',
  mail_accounts: 'mail', mail_add_account: 'mail', mail_search: 'mail', mail_read: 'mail', mail_thread: 'mail', mail_needs_answer: 'mail', mail_draft: 'mail', mail_send: 'mail', mail_organize: 'mail', mail_undo: 'mail', mail_folders: 'mail', mail_senders: 'mail', mail_unsubscribe_info: 'mail', calendar_update: 'mail',
  spotify_search: 'spotify', spotify_now_playing: 'spotify', spotify_my_playlists: 'spotify', spotify_top: 'spotify', spotify_devices: 'spotify', spotify_playlist_create: 'spotify', spotify_playlist_add: 'spotify', spotify_playback: 'spotify',
  home_status: 'home', home_control: 'home', take_photo: 'pictures', change_outfit: 'looks', delegate_task: 'agents', moments: 'moments',
};
const TOOL_NEED_TEXT = {
  search: 'Needs a web search service first.', github: 'Needs your GitHub token first.', google: 'Needs Gmail and Calendar connected first.', mail: 'Needs a mailbox besides Gmail connected first (Outlook, Yahoo, iCloud…).', home: 'Needs Home Assistant connected first.', spotify: 'Needs Spotify connected first (playlists and playback need their tick too).',
  pictures: 'Needs pictures from her set up first.', looks: 'Needs saved looks in her closet first.', agents: 'Needs Claude Code or Grok Build signed in first.', moments: 'Our moments is off.', none: 'Not set up yet',
};
const TOOL_NEED_PAGE = { search: 'ab-search', github: 'ab-github', google: 'ab-google', mail: 'ab-mail', home: 'ab-home', spotify: 'co-spotify', pictures: 'her-pictures', looks: 'her-look', agents: 'models-subs' };
const PERM_LABEL = { auto: 'Allowed', ask: 'Ask me first', never: 'Off' };
const toolGroupsOpen = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem('sara.toolGroups') ?? '[]'));
  } catch {
    return new Set();
  }
};
function toolGroupSummary(box) {
  const sels = [...box.querySelectorAll('select[data-tool]')];
  const n = (p) => sels.filter((s) => s.value === p).length;
  const parts = [sels.length === 1 ? t('1 tool') : t('{n} tools', { n: sels.length })];
  if (n('auto')) parts.push(t('{n} allowed', { n: n('auto') }));
  if (n('ask')) parts.push(t('{n} ask first', { n: n('ask') }));
  if (n('never')) parts.push(t('{n} off', { n: n('never') }));
  box.querySelector('.tool-group-sum').textContent = parts.join(' · ');
}
function toolRow(tool) {
  const row = el('div', 'tool-perm');
  row.dataset.toolRow = tool.name;
  const builtIn = tool.source === 'built-in';
  const icon = iconSpan('tool-icon', builtIn ? (TOOL_ICONS[tool.name] ?? (CODE_TOOL.test(tool.name) ? 'terminal' : 'tool')) : 'puzzle');
  const text = el('div', 'tool-text');
  const title = el('span', 'tool-name', builtIn ? t(TOOL_NAME[tool.name] ?? tool.name) : tool.name);
  const words = builtIn ? t(TOOL_WORDS[tool.name] ?? '') : tool.description;
  // L11: the plain description is also the hover tip (her own instructions stay out of it).
  title.title = words;
  const what = el('span', 'tool-what', words);
  const raw = el('code', 'tool-raw', tool.name);
  if (!builtIn) raw.append(el('small', '', ` · ${tool.source}`));
  text.append(title, what);
  const meta = el('span', 'tool-meta');
  meta.append(raw);
  if (!tool.available) {
    row.classList.add('unavailable');
    const need = TOOL_NEEDS[tool.name] ?? 'none';
    const note = el('span', 'tool-need', t(TOOL_NEED_TEXT[need]));
    if (TOOL_NEED_PAGE[need]) {
      const go = el('button', 'linkish tool-need-go', t('Set it up'));
      go.type = 'button';
      go.addEventListener('click', () => showSettingsTab(TOOL_NEED_PAGE[need], { focus: true }));
      note.append(' ', go);
    }
    meta.append(note);
    row.title = t(TOOL_NEED_TEXT[need]);
  }
  text.append(meta);
  const sel = document.createElement('select');
  sel.dataset.tool = tool.name;
  sel.setAttribute('aria-label', builtIn ? t(TOOL_NAME[tool.name] ?? tool.name) : tool.name);
  for (const p of ['auto', 'ask', 'never']) sel.append(new Option(t(PERM_LABEL[p]), p));
  sel.value = tool.permission;
  sel.addEventListener('change', () => toolGroupSummary(row.closest('.tool-group')));
  row.append(icon, text, sel);
  return row;
}
async function loadTools() {
  const data = await api('/tools');
  // M9: the server's sandbox words are translated here (keys in i18n/_extra.json).
  $('#sandbox-status').textContent = `${data.sandbox.mode !== 'none' ? t('Sandbox: on.') : t('Sandbox: off.')} ${t(data.sandbox.note ? data.sandbox.detail.replace(data.sandbox.note, '').trim() : data.sandbox.detail)}`;
  // Phase 46: no sandbox (Windows): commands ask first unless you chose otherwise.
  // C30: how safe commands are here, in plain words.
  $('#sandbox-safety').hidden = !data.sandbox.safety;
  $('#sandbox-safety').textContent = data.sandbox.safety ? t('How safe are commands here: {text}', { text: t(data.sandbox.safety.text) }) : '';
  $('#sandbox-note').hidden = !data.sandbox.note;
  $('#sandbox-note').textContent = data.sandbox.note ? t('{note} You can still set a tool to Allowed below; then her commands run on this computer without asking.', { note: t(data.sandbox.note) }) : '';
  $('#shell-network').checked = data.shellNetwork;
  // EC8 + EC9: the sandbox backend and the sites sandboxed work may reach.
  void loadIsolation();
  // Phase 77: check her plans against what you decided.
  $('#contradict-on').checked = data.contradict?.on !== false;
  $('#contradict-mode').value = data.contradict?.mode ?? 'stop';
  $('#contradict-mode').disabled = !$('#contradict-on').checked;
  // Phase 49: the browser she tests web apps with.
  const br = data.browser ?? { found: false, how: '' };
  $('#browser-status').textContent = br.found ? `${t('Found')}: ${br.name}. ${t('She can open her previews in it, click through them and take desktop and phone screenshots.')}` : `${t('Not found.')} ${br.how}`;
  const byGroup = new Map();
  for (const tool of data.tools) {
    const g = tool.source !== 'built-in' ? 'mcp' : (TOOL_GROUP_OF[tool.name] ?? 'other');
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(tool);
  }
  const open = toolGroupsOpen();
  $('#tool-list').replaceChildren(
    ...TOOL_GROUP_ORDER.filter((g) => byGroup.has(g)).map((g) => {
      const box = document.createElement('details');
      box.className = 'tool-group';
      box.dataset.group = g;
      box.open = open.has(g);
      const sum = document.createElement('summary');
      const icon = iconSpan('tool-group-icon', TOOL_GROUP_ICON[g]);
      const head = el('span', 'tool-group-head');
      head.append(el('strong', 'tool-group-name', t(TOOL_GROUP_TEXT[g])), el('span', 'tool-group-about', t(TOOL_GROUP_ABOUT[g])));
      sum.append(icon, head, el('span', 'tool-group-sum'));
      box.append(sum);
      // "Set all to": one choice for the whole group (each tool can still be changed after).
      const bar = el('div', 'tool-group-bar');
      const set = document.createElement('select');
      set.className = 'tool-group-set';
      set.setAttribute('aria-label', t('Set every tool in {group} to', { group: t(TOOL_GROUP_TEXT[g]) }));
      set.append(new Option(t('Set all to…'), ''));
      for (const p of ['auto', 'ask', 'never']) set.append(new Option(t(PERM_LABEL[p]), p));
      set.addEventListener('change', () => {
        if (!set.value) return;
        for (const s of box.querySelectorAll('select[data-tool]')) s.value = set.value;
        set.value = '';
        toolGroupSummary(box);
        markSettingsArea('ab-tools');
      });
      const lab = el('label', 'tool-group-set-label');
      lab.append(el('span', 'muted small', t('Whole group:')), set);
      bar.append(lab);
      box.append(bar, ...(g === 'mcp' ? serverPolicyRows(data.servers, loadTools) : []), ...byGroup.get(g).map(toolRow));
      box.addEventListener('toggle', () => {
        const now = toolGroupsOpen();
        if (box.open) now.add(g);
        else now.delete(g);
        localStorage.setItem('sara.toolGroups', JSON.stringify([...now]));
      });
      toolGroupSummary(box);
      return box;
    }),
  );
}

$('#contradict-on').addEventListener('change', () => ($('#contradict-mode').disabled = !$('#contradict-on').checked));
$('#browser-recheck').addEventListener('click', async () => {
  $('#browser-status').textContent = t('Looking…');
  await api('/tools?recheck=1').catch(() => {});
  await loadTools().catch(() => {});
});

async function saveTools() {
  const permissions = {};
  for (const sel of document.querySelectorAll('#tool-list select[data-tool]')) permissions[sel.dataset.tool] = sel.value;
  await api('/tools', { method: 'PUT', body: { permissions, shellNetwork: $('#shell-network').checked, contradict: { on: $('#contradict-on').checked, mode: $('#contradict-mode').value } } });
}

// ---------- conversation settings ----------
/** Security review: live calls go through a cloud voice service, so private conversations show no call button. */
function syncCallButton() {
  // C19 (T186): a voice room ends when its group chat is no longer the one open.
  if (voice.room && voice.room.convId !== state.currentId) endRoomCall();
  const group = isGroup(state.conv);
  $('#call').hidden = group ? !voice.roomOk : !voice.callShown || (voice.live && Boolean(state.conv?.private));
  if (group) {
    voice.soloTitle ??= $('#call').title;
    $('#call').title = t('Call the group: talk, and they answer out loud one at a time');
  } else if (voice.soloTitle) {
    $('#call').title = voice.soloTitle;
    voice.soloTitle = null;
  }
  // Phase 69: a video call is the same call with her picture full size (not in group chats: CSS).
  $('#video-call-btn').hidden = $('#call').hidden || voice.webMic === false;
}
function renderConvSummary() {
  const c = state.conv;
  if (!c) return;
  syncCallButton();
  // T101: the never-stored bar (before the group branch, so it never stays up in another chat).
  $('#never-bar').hidden = !c.neverStored || document.body.classList.contains('demo');
  // Phase 66: no documents, calls, regenerate or edit in a group chat (yet); C24: photos work.
  $('#main').classList.toggle('in-group', isGroup(c));
  groupStrip(c);
  const input = $('#input');
  // T77: a suggested next message may stand in the placeholder's place (web/next-ask.js).
  input.dataset.solo ??= basePlaceholder(input);
  setBasePlaceholder(input, isGroup(c) ? t('Message the group…') : input.dataset.solo);
  if (isGroup(c)) {
    const style = { fits: t('Whoever fits'), everyone: t('Everyone answers'), turns: t('Take turns'), mention: t('@mention only') }[c.group?.turnStyle] ?? '';
    setConvSummary(`${groupTag(c)} · ${style}${c.group?.banter ? ` · ${t('Banter: {n}', { n: c.group.banter })}` : ''}`);
    chatModel.sync();
    panelConv();
    chatThink.paint();
    return;
  }
  const demo = document.body.classList.contains('demo');
  $('#offrecord-bar').hidden = !c.offRecord || Boolean(c.neverStored) || demo;
  $('#demo-bar').hidden = !demo;
  $('#main').classList.toggle('offrecord', Boolean(c.offRecord));
  // L11: "main" is the main folder of her workspaces.
  // Phase 71: members have no workspace folders (the file tools are the owner's), so no folder part.
  const ws = c.workspace === 'main' ? t('main folder') : c.workspace;
  // 3.3.0: Company mode talks about her AI service in plain words, never folders; an everyday chat in
  // the main folder doesn't name it either (it only matters for coding).
  const plain = state.usePath === 'company' && c.mode !== 'coding';
  const everyday = c.mode !== 'coding' && state.usePath !== 'coding' && c.workspace === 'main';
  const folder = isMember() || plain || everyday ? '' : `${ws} · `;
  // 3.0.3 (owner): a coding chat (or a chat in a coding project) is about the work: no mood line under
  // the title, and the AI notice as the short "AI" pill (web/style.css), never removed.
  $('#main').classList.toggle('coding-chat', c.mode === 'coding' || Boolean(c.projectId && (state.projects ?? []).find((p) => p.id === c.projectId)?.workspace));
  // G3: + → Plan first… in coding chats.
  $('#plan-first').hidden = c.mode !== 'coding' || isMember();
  // T63 (owner, 2026-11-28): the model is chosen and shown in the message box (web/chat-model.js), not
  // here: this button is the chat's settings (mode, folder, privacy, thinking, project) and names only those.
  // T101 (C3): a chat's own thinking level shows here, quietly, only when it differs from everywhere else.
  // T133: and only while the model of the next message takes a thinking level (the switch beside it shows then).
  const ownThink = c.thinking && c.thinking !== (state.providers?.thinking ?? 'balanced') && chatModel.view()?.thinking !== null ? thinkWord(c.thinking) : '';
  // G15: a workspace on another machine says so ("runs on web box").
  const words = [c.mode === 'coding' ? t('Coding') : '', folder ? ws : '', runsOnWords(c.workspace), ownThink].filter(Boolean).join(' · ') || t('Chat settings');
  setConvSummary(words, words);
  chatModel.sync();
  panelConv();
  chatThink.paint();
}

/** T101 (C3): a thinking level's short name. */
function thinkWord(level) {
  return { quick: t('Quick thinking'), balanced: t('Balanced thinking'), thorough: t('Thorough thinking'), max: t('Max thinking') }[level] ?? '';
}

/** Phase 75: "This conversation" in her panel: [label, value, class] rows from the same facts. */
function convFacts() {
  const c = state.conv;
  if (!c) return [];
  if (isGroup(c)) {
    const style = { fits: t('Whoever fits'), everyone: t('Everyone answers'), turns: t('Take turns'), mention: t('@mention only') }[c.group?.turnStyle] ?? '';
    return [
      [t('Who is here'), (c.group?.members ?? []).map((m) => m.name).join(', ')],
      ...(style ? [[t('Who answers'), style]] : []),
      [t('Privacy'), c.private ? t('Private: local models only, nothing leaves your server') : c.channel === 'a2a' ? t('Another agent: kept here, nothing is learned from it') : c.partner ? t('Other people: kept here, not in her memory of you') : t('Saved: she remembers what matters'), c.private ? 'hp-private' : ''],
    ];
  }
  const s = state.providers;
  // T63: what the next message uses, as the message box's model chip names it (her own model, Auto or the default too).
  const next = c.providerId ? null : chatModel.view()?.next;
  const prov = next?.providerId ?? c.providerId ?? s.defaultProviderId;
  const model = next?.model ?? c.model ?? (c.providerId ? null : s.defaultModel) ?? '';
  const label = s.providers.find((p) => p.id === prov)?.label ?? prov ?? t('no provider');
  const demo = document.body.classList.contains('demo');
  const privacy = c.neverStored ? [t('Never stored: nothing of it is written anywhere'), 'hp-offrecord'] : c.offRecord ? [t('Off the record: nothing is saved'), 'hp-offrecord'] : c.private ? [t('Private: local models only, nothing leaves your server'), 'hp-private'] : demo ? [t('Demo: not saved, gone after a few hours'), 'hp-offrecord'] : c.channel === 'a2a' ? [t('Another agent: kept here, nothing is learned from it'), 'hp-offrecord'] : c.partner ? [t('Other people: kept here, not in her memory of you'), 'hp-offrecord'] : [t('Saved: she remembers what matters'), ''];
  return [
    [t('Model'), model ? `${model} · ${label}` : label],
    // 3.3.0: the folder only matters for coding; Company mode and an everyday chat in the main folder skip it.
    ...(isMember() || demo || (state.usePath === 'company' && c.mode !== 'coding') || (c.mode !== 'coding' && state.usePath !== 'coding' && c.workspace === 'main') ? [] : [[t('Workspace'), c.workspace === 'main' ? t('main folder') : String(c.workspace ?? '')]]),
    ...(c.mode === 'coding' ? [[t('Mode'), t('Coding')]] : []),
    [t('Privacy'), privacy[0], privacy[1]],
  ];
}

$('#conv-settings-btn').addEventListener('click', async () => {
  if (!state.conv) return;
  if (isGroup(state.conv)) return openGroupDialog(state.conv);
  await loadProviders();
  const c = state.conv;
  $('#cs-error').textContent = '';
  $('#cs-mode').value = c.mode;
  $('#cs-workspace').value = c.workspace;
  $('#cs-project').replaceChildren(new Option(t('No project'), ''), ...(state.projects ?? []).filter((p) => p.status === 'active' || p.id === c.projectId).map((p) => new Option(p.name, String(p.id))));
  $('#cs-project').value = c.projectId === null || c.projectId === undefined ? '' : String(c.projectId);
  $('#cs-archive').textContent = c.archivedAt ? t('Unarchive') : t('Archive');
  // T117: never-stored chats are never exported.
  $('#cs-export').hidden = Boolean(c.neverStored);
  const ws = await api('/workspaces').catch(() => []);
  $('#cs-workspaces').replaceChildren(...ws.map((w) => new Option(w, w)));
  $('#cs-private').checked = Boolean(c.private);
  $('#cs-thinking').value = c.thinking ?? '';
  // T101 (C3): the first choice names the level it follows.
  const same = $('#cs-thinking').options[0];
  if (same) same.textContent = t('Same as everywhere ({level})', { level: thinkWord(state.providers?.thinking ?? 'balanced') });
  // T133: the levels the switch in the message box offers for this chat's model (all of them when that is not known yet).
  const offered = chatModel.view()?.thinking?.levels;
  for (const o of $('#cs-thinking').options) if (o.value) o.hidden = Boolean(offered) && !offered.includes(o.value) && o.value !== c.thinking;
  void loadConvFill(c);
  renderConvTitle(c);
  void loadConvTitle(c);
  void loadConvFiles(c);
  loadConversationContinuity(c);
  $('#conv-settings').showModal();
});

/** Phase 115 (BR1 §4.13): Files in this chat (in and out, with size and Remove). */
async function loadConvFiles(c) {
  const box = $('#cs-files-box');
  box.hidden = true;
  if (c.offRecord) return;
  try {
    const { files } = await api(`/conversations/${c.id}/files`);
    $('#cs-files').replaceChildren(
      ...files.map((f) => {
        const li = el('li', 'cs-file');
        const what = f.kind === 'file' ? f.name : f.direction === 'in' ? (f.sender === 'person' ? t('A picture from someone else') : t('A picture you sent')) : f.kind === 'proof' ? t('A screenshot she sent') : t('A picture she sent');
        const kept = f.kept ? fileSize(f.bytes) : f.status === 'refused' ? t('Refused') : t('No longer kept');
        li.append(el('span', 'cs-file-name', what), el('span', 'muted small', ` · ${kept} · ${new Date(f.createdAt).toLocaleDateString(locale())}`));
        if (f.kept && f.kind === 'file') {
          const rm = el('button', 'ghost small', t('Remove'));
          rm.type = 'button';
          rm.addEventListener('click', async () => {
            await api(`/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }).catch(() => undefined);
            void loadConvFiles(c);
          });
          li.append(document.createTextNode(' '), rm);
        }
        return li;
      }),
    );
    box.hidden = !files.length;
  } catch {
    /* not available here */
  }
}

/** Phase 107: "Context used" (the same number /status gives) and the earlier sessions of a bridge chat. */
async function loadConvFill(c) {
  $('#cs-fill-text').textContent = '';
  $('#cs-ended').hidden = !c.endedAt;
  $('#cs-new-row').hidden = !c.channelKey || c.channel === 'web' || isGroup(c) || Boolean(c.endedAt) || c.offRecord === true;
  const [f, s] = await Promise.all([api(`/conversations/${c.id}/fill`).catch(() => null), api(`/conversations/${c.id}/sessions`).catch(() => null)]);
  if (state.conv?.id !== c.id) return;
  $('#cs-fill').value = f?.percent ?? 0;
  $('#cs-fill-text').textContent = f ? `${t('{n}% of what she can keep in mind', { n: f.percent })}${f.tokens?.keep ? ` · ${t('about {used} of {keep} words', { used: (Math.round((f.tokens.used * 0.75) / 100) * 100).toLocaleString(), keep: (Math.round((f.tokens.keep * 0.75) / 100) * 100).toLocaleString() })}` : ''}${f.dropped ? ` · ${t('older parts left out')}` : ''}` : '';
  const list = s?.sessions ?? [];
  $('#cs-sessions-box').hidden = list.length < 2;
  $('#cs-sessions').replaceChildren(
    ...list.map((x) => {
      const li = el('li', x.current ? 'current' : '');
      const b = el('button', 'ghost small', `${x.title} · ${new Date(x.createdAt).toLocaleDateString()}${x.endedAt ? ` · ${t('ended')}` : ''}`);
      b.type = 'button';
      b.disabled = x.current;
      b.addEventListener('click', () => {
        $('#conv-settings').close();
        void openConversation(x.id);
      });
      li.append(b);
      return li;
    }),
  );
}
$('#cs-new').addEventListener('click', async () => {
  try {
    const r = await api(`/conversations/${state.conv.id}/new`, { method: 'POST', body: {} });
    $('#conv-settings').close();
    await loadConversations();
    if (r.opened) await openConversation(r.opened.id);
    if (r.reply) append(bubble('notice', r.reply, 'command-reply'));
  } catch (err) {
    $('#cs-error').textContent = err.message;
  }
});

// T63: the model isn't saved here: the message box's picker is its one place (web/chat-model.js).
onSave($('#conv-settings'), async () => {
  $('#cs-error').textContent = '';
  try {
    const conv = await api(`/conversations/${state.conv.id}`, {
      method: 'PATCH',
      body: {
        mode: $('#cs-mode').value,
        workspace: $('#cs-workspace').value.trim() || 'main',
        private: $('#cs-private').checked,
        thinking: $('#cs-thinking').value || null,
        projectId: $('#cs-project').value ? Number($('#cs-project').value) : null,
      },
    });
    state.conv = { ...state.conv, ...conv };
    state.conversations = state.conversations.map((x) => (x.id === conv.id ? { ...x, ...conv } : x));
    renderConvSummary();
    renderConversations();
  } catch (err) {
    $('#cs-error').textContent = err.message;
    throw err;
  }
});
autoSave($('#conv-settings'));

$('#cs-archive').addEventListener('click', async () => {
  $('#conv-settings').close();
  await moveConversation(state.conv.id, { archived: !state.conv.archivedAt });
});
// T117 (G13): Export this chat as Markdown or JSON (secrets scrubbed by the server).
async function exportChat(format) {
  const c = state.conv;
  if (!c) return;
  $('#cs-error').textContent = '';
  try {
    const res = await fetch(`/api/conversations/${encodeURIComponent(c.id)}/export?format=${format}`);
    if (!res.ok) throw new Error(serverText(await res.json().catch(() => ({})), `HTTP ${res.status}`));
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `chat.${format}`;
    const a = el('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  } catch (err) {
    $('#cs-error').textContent = err.message;
  }
}
$('#cs-export-md').addEventListener('click', () => void exportChat('md'));
$('#cs-export-json').addEventListener('click', () => void exportChat('json'));
$('#cs-share')?.addEventListener('click', () => {
  $('#conv-settings').close();
  void openShare(state.conv);
});
$('#cs-delete').addEventListener('click', () => {
  $('#conv-settings').close();
  openDeleteDialog(state.conv);
});

$('#cs-remember').addEventListener('click', async () => {
  $('#cs-status').textContent = t('Writing summary…');
  try {
    const r = await api(`/conversations/${state.conv.id}/remember`, { method: 'POST', body: {} });
    $('#cs-status').textContent = r.summaryId ? `${t('Saved a summary. New facts: {n}.', { n: r.factIds.length })}${r.droppedFacts ? ` ${t('Skipped because she could not show where they came from: {n}.', { n: r.droppedFacts })}` : ''}` : t('Nothing new to remember.');
  } catch (err) {
    $('#cs-status').textContent = err.message;
  }
});

// ---------- Sara: status, her day, inner life, character ----------
// Phase 104: a move-in (or its Undo) changed her personality: refresh her name everywhere.
document.addEventListener('sara:persona-changed', () => {
  // Phase 114 (B3): her new name everywhere at once (the sidebar label, the chat header), the way
  // a save in the Studio does it; there is no server push for persona changes.
  void api('/persona')
    .then((pe) => {
      if (!pe?.persona) return;
      setIdentity(pe.persona);
      setChatTitle();
    })
    .catch(() => undefined);
  void loadYours().catch(() => undefined);
  void refreshSaraStatus();
  void loadCompanions().catch(() => undefined);
});
async function refreshSaraStatus() {
  try {
    const st = await api('/sara/state');
    const el = $('#sara-status');
    el.hidden = !st.enabled;
    if (st.enabled) el.textContent = `${t(st.mood)} · ${t(st.energy)}`;
    setFace(st);
    panelMood(st);
    return st;
  } catch {
    return null;
  }
}
$('#sara-status').addEventListener('click', () => openSara());

// T62: whether the companion this page is has a look of her own (the main companion always does), so
// her picture starts as her portrait instead of the orb. Not known yet: asked once, then drawn again.
let ownLookAsked = false;
function herOwnLook() {
  if (look.current() === look.MAIN) return true;
  const me = state.companions?.companions.find((c) => c.current);
  if (me) return Boolean(me.main || me.ownLook);
  if (!ownLookAsked) {
    ownLookAsked = true;
    void loadCompanions().then(() => state.lastFace && setFace(state.lastFace), () => undefined);
  }
  return false;
}
// Her picture follows her mood (or the owner's own picture).
function setFace(st) {
  const own = st.customAvatar;
  // T125: companion mode off: the orb is her face everywhere; her picture and the pick stay as they are.
  const off = document.documentElement.dataset.companion === 'off';
  // V4d: Her portrait (Appearance) shows her mood pictures even when one of yours is uploaded.
  const pic = herPictureNow({ companionOff: off, classic: look.get('sara.palette') === 'classic', stored: look.get('sara.herPicture'), custom: Boolean(own), ownLook: !off && herOwnLook() });
  const custom = pic === 'portrait' || pic === 'still' || pic === 'vrm' ? null : own;
  const x = !off && st.expression && st.expression !== 'default' ? st.expression : null;
  // The look's version, so a new look is fetched instead of the copy the page already holds.
  const v = state.lookVersion ? `?v=${state.lookVersion}` : '';
  const avatar = custom ? `/api/sara/avatar?t=${Date.now() >> 16}` : x ? `/sara/avatar-${x}.jpg${v}` : `/sara-avatar.jpg${v}`;
  const portrait = custom ? avatar : x ? `/sara/portrait-${x}.jpg${v}` : `/sara-portrait.jpg${v}`;
  for (const img of document.querySelectorAll('img.avatar')) if (!img.src.endsWith(avatar)) img.src = avatar;
  state.expression = x ?? 'default';
  state.customAvatar = own ? `/api/sara/avatar?t=${Date.now() >> 16}` : null;
  document.documentElement.classList.toggle('v4-own-face', pic !== 'orb');
  document.documentElement.style.setProperty('--her-pic', `url("${avatar}")`);
  state.lastFace = st;
  if (!off && !look.get('sara.herPicture') && $('#ap-herpic')) $('#ap-herpic').value = pic;
  // The Today face copied whatever picture was up when Today drew first (a reload drew her look's portrait).
  if ($('#td-face') && $('#td-face').getAttribute('src') !== portrait) $('#td-face').src = portrait;
  panelFace({ avatar, portrait, expression: state.expression });
  // A1: how her picture moves (Classic keeps its own portrait behaviour, the orb has its own life).
  const fit = pic === 'own' ? readFaceFit() : null;
  const motion = look.get('sara.palette') === 'classic' ? null : pictureMotion(pic, { fitted: Boolean(fit), vrm: look.get('sara.vrm') === '1' });
  // T152: the talking mouth for your picture (off by default; needs the face fit).
  const talk = pic === 'own' && Boolean(fit) && look.get('sara.photoMouth') === '1';
  configureAvatar({ motion, expression: state.expression, custom: pic === 'own' ? avatar : null, version: v, fit, talk });
  for (const pr of [sdPresence, callPresence]) pr.setExpression(state.expression, state.customAvatar);
  if (videoView.open) videoView.backdrop();
  $('#avatar-reset').hidden = !own;
}
// M10: "Add documents", "Import a file"… are buttons that open their hidden file picker.
document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('button[data-pick]') : null;
  if (b) document.getElementById(b.dataset.pick)?.click();
});
$('#avatar-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const res = await fetch('/api/sara/avatar', { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: f });
  if (!res.ok) alert(serverText(await res.json().catch(() => ({})), t('Upload failed')));
  e.target.value = '';
  // A1: the face fit belongs to the old picture.
  if (res.ok) clearFaceFit();
  await refreshSaraStatus();
});
$('#avatar-reset').addEventListener('click', async () => {
  await api('/sara/avatar', { method: 'DELETE' });
  await refreshSaraStatus();
});
// T61 (owner, 2026-11-28): with more than one companion, her face and name at the bottom left switch between them.
$('#open-sara').addEventListener('click', (e) => {
  if ((state.companions?.companions.length ?? 0) < 2) return void openSara();
  e.stopPropagation();
  const menu = $('#side-companion-menu');
  menu.hidden = !menu.hidden;
  $('#open-sara').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector('button')?.focus();
});

const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);

async function loadThreads() {
  const list = await api('/sara/threads').catch(() => []);
  const box = $('#sd-threads');
  if (!list.length) {
    box.replaceChildren(el('li', 'muted small', t('Nothing yet: she picks something up after her first week with you, or add one.')));
    return;
  }
  box.replaceChildren(
    ...list.map((th) => {
      const li = el('li', th.status === 'done' ? 'done' : '');
      const title = el('strong', '', th.title);
      title.dataset.raw = '';
      li.append(title);
      if (th.status === 'done') li.append(el('span', 'muted small', ` · ${t('finished')}`));
      else if (th.byOwner) li.append(el('span', 'muted small', ` · ${t('from you')}`));
      const last = th.notes.at(-1);
      if (last) {
        const n = el('div', 'muted small', `${last.day}: ${last.text}`);
        n.dataset.raw = '';
        li.append(n);
      }
      const act = (label, fn) => {
        const b = el('button', 'ghost small', label);
        b.type = 'button';
        b.addEventListener('click', async () => {
          await fn();
          loadThreads();
        });
        return b;
      };
      li.append(
        act(t('Rename'), async () => {
          const v = prompt(t('What is it?'), th.title);
          if (v && v.trim() !== th.title) await api(`/sara/threads/${th.id}`, { method: 'PATCH', body: { title: v.trim() } });
        }),
        th.status === 'done' ? act(t('Pick it up again'), () => api(`/sara/threads/${th.id}`, { method: 'PATCH', body: { status: 'active' } })) : act(t('Finished'), () => api(`/sara/threads/${th.id}`, { method: 'PATCH', body: { status: 'done' } })),
        act(t('Remove'), async () => {
          if (confirm(t('Remove "{title}"?', { title: th.title }))) await api(`/sara/threads/${th.id}`, { method: 'DELETE' });
        }),
      );
      return li;
    }),
  );
}
$('#sd-thread-add').addEventListener('click', async () => {
  const title = $('#sd-thread-new').value.trim();
  if (!title) return;
  try {
    await api('/sara/threads', { method: 'POST', body: { title } });
    $('#sd-thread-new').value = '';
  } catch (err) {
    $('#sd-error').textContent = err.message;
  }
  loadThreads();
});

async function openSara() {
  void loadThreads();
  $('#sd-error').textContent = '';
  const [st, settings, pe] = await Promise.all([refreshSaraStatus(), api('/settings'), api('/persona')]);
  const p = pe.persona;
  $('#sd-title').textContent = p.name;
  $('#sd-status').textContent = st?.enabled ? t('Right now: {mood}, {energy}.', { mood: t(st.mood), energy: t(st.energy) }) : t('Inner life is off.');
  $('#sd-day').textContent = st?.day ?? (st?.enabled ? t('She hasn\'t started her day yet (written after 6 am, once you\'ve talked).') : '');
  // With inner life off there is no day to show: leave out the empty section (wave 2).
  $('#sd-day-box').hidden = !st?.enabled && !st?.day;
  $('#sd-inner').checked = settings.innerLife;
  $('#sd-typing').value = settings.typing ?? 'instant';
  const pr = settings.proactive;
  $('#sd-pro-enabled').checked = pr.enabled;
  $('#sd-pro-max').value = pr.maxPerDay;
  $('#sd-pro-qs').value = pr.quietStart;
  $('#sd-pro-qe').value = pr.quietEnd;
  $('#sd-pro-gap').value = pr.minGapHours;
  $('#pe-name').value = p.name;
  $('#pe-age').value = p.age;
  $('#pe-pronouns').value = p.pronouns ?? 'she';
  $('#pe-appearance').value = p.appearance ?? '';
  $('#pe-summary').value = p.summary;
  $('#pe-background').value = p.background.join('\n');
  $('#pe-personality').value = p.personality.join('\n');
  $('#pe-speech').value = p.speech.join('\n');
  $('#pe-boundaries').value = p.boundaries.join('\n');
  $('#pe-safety').textContent = pe.safetyBoundaries.join(' ');
  $('#pe-custom').textContent = pe.custom ? t('You have edited this character.') : t('This is the default character.');
  $('#sara-dialog').showModal();
}

$('#sd-reroll').addEventListener('click', async () => {
  await api('/sara/day', { method: 'DELETE' });
  $('#sd-day').textContent = t('She\'ll have a new day within about ten minutes.');
});

onSave($('#sara-dialog'), async () => {
  $('#sd-error').textContent = '';
  try {
    await api('/settings', {
      method: 'PUT',
      body: {
        innerLife: $('#sd-inner').checked,
        typing: $('#sd-typing').value,
        proactive: { enabled: $('#sd-pro-enabled').checked, maxPerDay: Number($('#sd-pro-max').value), quietStart: Number($('#sd-pro-qs').value), quietEnd: Number($('#sd-pro-qe').value), minGapHours: Number($('#sd-pro-gap').value) },
      },
    });
    const saved = await api('/persona', {
      method: 'PUT',
      body: {
        name: $('#pe-name').value,
        pronouns: $('#pe-pronouns').value,
        appearance: $('#pe-appearance').value,
        age: Number($('#pe-age').value),
        summary: $('#pe-summary').value,
        background: lines($('#pe-background').value),
        personality: lines($('#pe-personality').value),
        speech: lines($('#pe-speech').value),
        boundaries: lines($('#pe-boundaries').value),
      },
    });
    setIdentity(saved.persona);
    await refreshSaraStatus();
  } catch (err) {
    $('#sd-error').textContent = err.message;
    throw err;
  }
});
autoSave($('#sara-dialog'));

$('#pe-reset').addEventListener('click', async () => {
  if (!confirm(t('Reset her character to the default? Your edits are removed.'))) return;
  const reset = await api('/persona', { method: 'DELETE' });
  setIdentity(reset.persona);
  $('#sara-dialog').close();
  await openSara();
});

// ---------- model routing (Settings) ----------
// Phase 38: which model does what. One row per job (provider, model, Test, Compare, backups).
const jobsUi = { jobs: [], rows: new Map(), companion: null, defaults: [], classifier: null, costs: {}, pictures: {} };
function providerSelect(blank, filter = () => true) {
  const sel = document.createElement('select');
  sel.append(new Option(blank, ''), ...state.providers.providers.filter(filter).map((p) => new Option(p.label, p.id)));
  return sel;
}
/** A provider pick-list with its model chooser: {el, sel, chooser, value(), set(pid, model)}. */
function modelPick(blank, cur, filter, kind) {
  const sel = providerSelect(blank, filter);
  sel.value = cur?.providerId ?? '';
  const chooser = modelChooser(kind);
  void chooser.load(sel.value, cur?.model ?? '');
  sel.addEventListener('change', () => chooser.load(sel.value === '__auto' ? '' : sel.value));
  return {
    sel,
    chooser,
    value: () => (sel.value && chooser.value() ? { providerId: sel.value, model: chooser.value() } : null),
    async set(pid, model) {
      sel.value = pid;
      await chooser.load(pid, model);
    },
  };
}
/** N1: the jobs Auto can pick for (src/auto-route.ts AUTO_JOBS). */
const AUTO_JOB_IDS = ['chat', 'coding', 'vision', 'research'];
/** N1: Auto's English reason line, in the app's language ("Auto for talking: fast here, can use tools."). */
function autoWhyText(why) {
  const m = /^Auto for ([^:]+): (.*)\.$/.exec(why ?? '');
  if (!m) return why ?? '';
  const parts = m[2].split(', ').map((p) => {
    const sec = /^first word in (\d+) s here$/.exec(p);
    if (sec) return t('first word in {n} s here', { n: Number(sec[1]) });
    const slow = /^slow here \((\d+) s to the first word\)$/.exec(p);
    if (slow) return t('slow here ({n} s to the first word)', { n: Number(slow[1]) });
    const failed = /^failed (\d+)% of the time lately$/.exec(p);
    if (failed) return t('failed {n}% of the time lately', { n: Number(failed[1]) });
    const left = /^best left \((.*)\)$/.exec(p);
    if (left) return t('best left ({why})', { why: autoWords()[left[1]] ?? left[1] });
    return autoWords()[p] ?? p;
  });
  return t('Auto for {job}: {why}.', { job: autoWords()[m[1]] ?? m[1], why: parts.join(', ') });
}
/** N1: the fixed words of Auto's reason line (src/auto-route.ts), translated. */
function autoWords() {
  return {
    talking: t('talking'),
    'tools and long tasks': t('tools and long tasks'),
    'cheaper and good enough on your past tasks': t('cheaper and good enough on your past tasks'),
    pictures: t('pictures'),
    'web research': t('web research'),
    'can use tools': t('can use tools'),
    "can't use tools": t("can't use tools"),
    'can see pictures': t('can see pictures'),
    'strong with long tasks': t('strong with long tasks'),
    'quick model': t('quick model'),
    'too big for this processor': t('too big for this processor'),
    'on this computer': t('on this computer'),
    'the best match connected': t('the best match connected'),
    // T212 P1
    'your subscription first': t('your subscription first'),
    'subscription limit reached': t('subscription limit reached'),
  };
}
function jobHint(row, text, bad = false) {
  row.hint.replaceChildren();
  if (text) row.hint.append(bad ? el('span', 'bad', text) : document.createTextNode(text));
}
function costFor(pid, model) {
  const p = state.providers.providers.find((x) => x.id === pid);
  if (!p) return '';
  if (/(:|-)cloud\b/i.test(model ?? '')) return t('Ollama cloud: part of your Ollama plan');
  if (p.local) return t('Free: runs on your own hardware');
  if (['chatgpt', 'claude-code', 'grok-cli'].includes(p.kind)) return t('Uses your subscription');
  // T212 P1: the price per million tokens when it is known.
  const price = (jobsUi.prices ?? []).find((x) => x.model === model && (!x.providerId || x.providerId === pid));
  if (price) return t('Paid per use: about ${usd} per million tokens (your API key)', { usd: price.usdPerM.toFixed(2) });
  return t('Paid per use (your API key)');
}
function jobRow(job, cur, opts = {}) {
  const row = el('div', 'job-row');
  const name = el('span', 'job-name', t(job.label));
  const tip = el('button', 'tip', '?');
  tip.type = 'button';
  tip.dataset.tip = t(job.tip);
  name.append(tip);
  const pick = modelPick(opts.blank ?? t('Use default'), cur, opts.filter, opts.kind);
  // L6: screen readers hear which job each pick-list is for.
  pick.sel.setAttribute('aria-label', t('{job}: provider', { job: t(job.label) }));
  pick.chooser.el.querySelector('select')?.setAttribute('aria-label', t('{job}: model', { job: t(job.label) }));
  pick.chooser.el.querySelector('input')?.setAttribute('aria-label', t('{job}: model name', { job: t(job.label) }));
  const actions = el('span', 'job-actions');
  const test = el('button', 'ghost small', t('Test'));
  test.type = 'button';
  test.title = t('Try this model on this job: does it work, how fast is it?');
  actions.append(test);
  if (job.id !== 'embeddings' && !opts.noCompare) {
    const cmp = el('button', 'ghost small', t('Compare…'));
    cmp.type = 'button';
    cmp.title = t('Find the best model for this job: a short side-by-side test where you pick the winner.');
    cmp.addEventListener('click', () => openCompare(job));
    actions.append(cmp);
  }
  // T96 (F2): for the talking model, the model check-up (web/model-checkup.js) with this row's model.
  let hard;
  if (job.id === 'chat') {
    hard = el('button', 'ghost small', t('Check-up…'));
    hard.type = 'button';
    hard.title = t('A short test of this model: tools said your own way, a hard talk, her notes about you, staying herself. Says how many calls first.');
    actions.append(hard);
  }
  const hint = el('div', 'job-hint');
  // N1: Auto (recommended) for talking, tools and long tasks, pictures and research.
  if (AUTO_JOB_IDS.includes(job.id) && !opts.noAuto) {
    pick.sel.insertBefore(new Option(t('Auto (recommended)'), '__auto'), pick.sel.options[1] ?? null);
    if (jobsUi.autoOn?.includes(job.id)) pick.sel.value = '__auto';
  }
  row.append(name, pick.sel, pick.chooser.el, actions, hint);
  const r = { job, pick, hint, el: row, backups: [] };
  if (hard) {
    // No row choice means the default model does the talking.
    hard.addEventListener('click', () => openCheckup(pick.value() ?? ($('#default-provider')?.value && $('#default-model')?.value.trim() ? { providerId: $('#default-provider').value, model: $('#default-model').value.trim() } : null)));
  }
  if (!opts.noBackups) {
    const det = document.createElement('details');
    det.append(el('summary', 'muted', t('If it fails or is slow, try…')));
    for (let k = 0; k < 2; k++) {
      const b = modelPick(t('No backup'), cur?.fallbacks?.[k], opts.filter);
      b.sel.setAttribute('aria-label', t('{job}: backup {n}, provider', { job: t(job.label), n: k + 1 }));
      b.chooser.el.querySelector('select')?.setAttribute('aria-label', t('{job}: backup {n}, model', { job: t(job.label), n: k + 1 }));
      const line = el('div', 'route-row');
      line.append(el('span', '', `${k + 1}.`), b.sel, b.chooser.el);
      det.append(line);
      r.backups.push(b);
    }
    row.append(det);
    r.det = det;
  }
  // Backups only once a model is picked here (else the default model's backups apply).
  const showCost = () => {
    const auto = pick.sel.value === '__auto';
    pick.chooser.el.hidden = auto;
    test.hidden = auto;
    if (auto) {
      if (r.det) r.det.hidden = true;
      r.el.classList.add('job-own');
      const now = jobsUi.autoPicks?.[job.id]?.[0];
      return jobHint(r, now ? `${t('Auto picks from what is connected and switches once if a model is slow or fails. Now: {model}. {why}', { model: `${now.provider} (${now.model})`, why: autoWhyText(now.why) })}${now.cost ? ` ${t('Cost: {cost}.', { cost: pickCostTextK(now.cost) })}` : ''}` : t('Auto picks from what is connected and switches once if a model is slow or fails.'));
    }
    if (r.det) r.det.hidden = !pick.sel.value;
    // Phase 114 (PL1c, S10): the default is said once on top; a row only speaks when it overrides it.
    r.el.classList.toggle('job-own', Boolean(pick.sel.value));
    const line = $('#jobs-default-line');
    if (line) line.textContent = state.defaultModel ? t('Everything uses {model} unless you change a row.', { model: state.defaultModel }) : '';
    const kind = state.providers.providers.find((x) => x.id === pick.sel.value)?.kind;
    // 2.52.1: subscription command-line agents get text only, so a photo never reaches them.
    if ((job.id === 'vision' || job.id === 'screen') && ['claude-code', 'grok-cli'].includes(kind)) return jobHint(r, t("This one can't see pictures (subscription apps get text only), so photos go to the next model that can. Pick an API, ChatGPT or local model here."), true);
    // Leftover 6: a model its provider's list says takes no pictures is skipped the same way.
    const blind = jobsUi.pictures?.[job.id];
    if (blind && pick.sel.value === blind.providerId && pick.chooser.value() === blind.model) return jobHint(r, blind.usedModel ? t("This model can't take pictures, so photos go to {model}, the next one that can.", { model: `${blind.usedProvider} · ${blind.usedModel}` }) : t("This model can't take pictures, and nothing else connected can. Pick a model that can see here."), true);
    jobHint(r, pick.sel.value ? costFor(pick.sel.value, pick.chooser.value()) : '');
  };
  pick.sel.addEventListener('change', showCost);
  pick.chooser.el.addEventListener('change', showCost);
  r.refresh = showCost;
  showCost();
  test.addEventListener('click', async () => {
    const v = pick.value() ?? (state.defaultModel ? { providerId: state.defaultProviderId, model: state.defaultModel } : null);
    if (!v) return jobHint(r, t('Choose a provider and a model first.'), true);
    jobHint(r, t('Testing…'));
    test.disabled = true;
    try {
      const res = await api('/model-jobs/test', { method: 'POST', body: { job: job.testAs ?? job.id, ...v } });
      if (!res.ok) jobHint(r, `✗ ${res.error}`, true);
      else {
        const speed = { fast: t('Fast'), ok: t('OK speed'), slow: t('Slow') }[res.speed] ?? '';
        const secs = (res.firstMs / 1000).toFixed(1);
        jobHint(r, `✓ ${speed}: ${job.id === 'embeddings' ? `${secs} s` : `${t('first word in')} ${secs} s${res.wps ? `, ${res.wps} ${t('words/s')}` : ''}`} · ${res.cost}${res.sample ? ` · “${res.sample.replace(/\s+/g, ' ').slice(0, 140)}”` : ''}`);
      }
    } catch (err) {
      jobHint(r, `✗ ${err.message}`, true);
    }
    test.disabled = false;
  });
  jobsUi.rows.set(job.id, r);
  return row;
}
async function renderRoutes() {
  const [s, info, auto] = await Promise.all([api('/settings'), api('/model-jobs').catch(() => null), api('/model-jobs/auto').catch(() => null)]);
  jobsUi.autoOn = s.autoJobs ?? [];
  jobsUi.saved = s.routes ?? {};
  jobsUi.autoPicks = Object.fromEntries((auto?.jobs ?? []).map((j) => [j.job, j.picks]));
  state.defaultProviderId = s.defaultProviderId;
  state.defaultModel = s.defaultModel;
  jobsUi.jobs = info?.jobs ?? [];
  jobsUi.pictures = info?.pictures ?? {};
  jobsUi.prices = info?.prices ?? []; // T212 P1
  if ($('#jobs-subs-first')) $('#jobs-subs-first').checked = s.autoSubsFirst !== false;
  jobsUi.rows.clear();
  const adultOk = !/\bSaraPhone\/\d/.test(navigator.userAgent);
  // Her own model (this companion only), for talking.
  const comp = { id: 'companion', label: t('Her own model'), tip: t('The model this companion thinks with when you talk. Each companion can have her own; other jobs follow the rows below. Use default: the Talking row.') };
  $('#jobs-companion').replaceChildren(...jobRow(comp, s.companionModel, { noBackups: true, noCompare: true, blank: t('Same as Talking') }).childNodes);
  $('#jobs-companion').className = 'job-row';
  jobsUi.companion = jobsUi.rows.get('companion');
  jobsUi.rows.delete('companion');
  $('#jobs-list').replaceChildren(...jobsUi.jobs.filter((j) => !j.advanced).map((j) => jobRow(j, s.routes[j.id])));
  $('#jobs-advanced').replaceChildren(
    ...jobsUi.jobs
      .filter((j) => j.advanced && (j.id !== 'adult' || adultOk))
      .map((j) => jobRow(j, s.routes[j.id], { filter: j.id === 'private' ? (p) => p.local : undefined, noBackups: j.id === 'embeddings', noCompare: j.id === 'private' || j.id === 'adult', ...(j.id === 'embeddings' ? { kind: 'embedding', blank: t('Off') } : {}) })),
  );
  const v = info?.vectors;
  const emb = jobsUi.rows.get('embeddings');
  // T48: an embedding model too slow for this computer says so in one plain sentence.
  if (emb && v?.model && info?.meaningTooSlow) jobHint(emb, t('This embedding model is too slow for this computer, so meaning search is resting: pick a smaller one, such as nomic-embed-text.'), true);
  else if (emb && !v?.model && info?.meaningSkipped?.length) jobHint(emb, t('Not turned on by itself: {models} answered too slowly on this computer, so pick a smaller embedding model.', { models: info.meaningSkipped.join(', ') }), true);
  else if (emb && v?.model) jobHint(emb, v.error ? `${t('Not reachable')}: ${v.error}` : info?.meaningResting ? t('This model has been answering slowly, so for a few minutes she picks tools by your words alone. If it shares a graphics card with her chat model, let Ollama keep two models loaded (OLLAMA_MAX_LOADED_MODELS=2).') : `${v.indexed} ${t('of')} ${v.total} ${t('notes ready for meaning search')}`, Boolean(v.error) || Boolean(info?.meaningResting));
  // The safety and truth check (its own setting, kept as before).
  const cls = jobRow({ id: 'classifier', testAs: 'background', label: t('Safety and truth check'), tip: t('Optional small local model (for example a small Ollama model). It double-checks messages for crisis or minors in any language, and checks that she really did what she says she did. It can only add protection, never remove it. Off: the built-in checks still run (English, Spanish, French, German, Portuguese and Italian).') }, s.safetyClassifier, { noBackups: true, noCompare: true, blank: t('Off') });
  // Phase 62: the claim judge (off by default; only the model picked here, never filled in for you).
  const cj = jobRow({ id: 'claimjudge', testAs: 'background', label: t('Double-check her claims'), tip: t('Optional small model (best a local one) asked only when the built-in check is unsure whether she claims she did something (saved, sent, ran) that no tool did. It can only add a correction, never remove one. Off: the built-in check still runs. In our tests it catches about 9 in 10 such claims instead of 4 in 10.') }, s.claimJudge, { noBackups: true, noCompare: true, blank: t('Off') });
  $('#routes').replaceChildren(cls, cj);
  jobsUi.classifier = jobsUi.rows.get('classifier');
  jobsUi.rows.delete('classifier');
  jobsUi.claimJudge = jobsUi.rows.get('claimjudge');
  jobsUi.rows.delete('claimjudge');
  // Backups for the default model.
  jobsUi.defaults = [0, 1].map((k) => modelPick(t('No backup'), s.defaultFallbacks?.[k]));
  $('#jobs-default-backups').replaceChildren(
    ...jobsUi.defaults.map((b, k) => {
      b.sel.setAttribute('aria-label', t('Default model: backup {n}, provider', { n: k + 1 }));
      b.chooser.el.querySelector('select')?.setAttribute('aria-label', t('Default model: backup {n}, model', { n: k + 1 }));
      const line = el('div', 'route-row');
      line.append(el('span', '', `${k + 1}.`), b.sel, b.chooser.el);
      return line;
    }),
  );
  $('#jobs-after').value = String([30, 60, 120].includes(s.fallbackAfterSec) ? s.fallbackAfterSec : 60);
  // T139 (C8): an older server without the choice shows Automatic and sends nothing.
  $('#jobs-embed-cpu').value = ['auto', 'on', 'off'].includes(s.embedOnCpu) ? s.embedOnCpu : 'auto';
  $('#jobs-embed-cpu').dataset.had = s.embedOnCpu ?? '';
  // T179 (C8): Automatic's move to the processor (remembered across restarts) and a way back.
  $('#jobs-embed-cpu-auto').hidden = s.embedCpuAuto !== true;
  $('#jobs-status').textContent = '';
  // T49: the model tests tick and each row's score (web/model-tests.js).
  modelTestsRoutes(s);
}
async function saveRoutes() {
  const routes = {};
  const autoJobs = [];
  for (const [key, r] of jobsUi.rows) {
    if (r.pick.sel.value === '__auto') {
      autoJobs.push(key);
      const was = jobsUi.saved?.[key];
      if (was) routes[key] = was;
      continue;
    }
    const v = r.pick.value();
    if (!v) continue;
    const fallbacks = r.backups.map((b) => b.value()).filter(Boolean);
    routes[key] = { ...v, ...(fallbacks.length ? { fallbacks } : {}) };
  }
  const body = {
    routes,
    autoJobs,
    safetyClassifier: jobsUi.classifier?.pick.value() ?? null,
    claimJudge: jobsUi.claimJudge?.pick.value() ?? null,
    companionModel: jobsUi.companion?.pick.value() ?? null,
    defaultFallbacks: jobsUi.defaults.map((b) => b.value()).filter(Boolean),
    fallbackAfterSec: Number($('#jobs-after').value),
    ...($('#jobs-embed-cpu').dataset.had ? { embedOnCpu: $('#jobs-embed-cpu').value } : {}),
    ...modelTestsSettings(),
  };
  await api('/settings', { method: 'PUT', body });
}
$('#jobs-embed-cpu-reset').addEventListener('click', async () => {
  const b = $('#jobs-embed-cpu-reset');
  b.disabled = true;
  try {
    await api('/settings', { method: 'PUT', body: { embedCpuReset: true } });
    $('#jobs-embed-cpu-auto').hidden = true;
  } catch (err) {
    $('#jobs-status').textContent = err.message;
  } finally {
    b.disabled = false;
  }
});
$('#jobs-recommend').addEventListener('click', async () => {
  const st = $('#jobs-status');
  st.textContent = t('Looking at what is connected…');
  try {
    const { picks } = await api('/model-jobs/recommend');
    const done = [];
    for (const [job, p] of Object.entries(picks)) {
      const r = jobsUi.rows.get(job);
      if (!r || r.pick.value()) continue; // never overwrite your own choice
      await r.pick.set(p.providerId, p.model);
      r.refresh?.();
      jobHint(r, `✨ ${t(p.why)} · ${costFor(p.providerId, p.model)}`);
      r.el.classList.add('picked');
      done.push(t(r.job.label));
    }
    if (done.length) markDirty($('#settings'));
    st.textContent = done.length ? `${t('Filled in')}: ${done.join(', ')}.` : t('Nothing to add: every job already has a model, or nothing better is connected.');
  } catch (err) {
    st.textContent = err.message;
  }
});
for (const a of document.querySelectorAll('[data-page="models-routes"] [data-goto]'))
  a.addEventListener('click', (e) => {
    e.preventDefault();
    showSettingsTab(a.dataset.goto);
  });

// The side-by-side test: same task, answers without names, you pick.
const cmp = { job: null, slots: [] };
function openCompare(job) {
  cmp.job = job;
  $('#cmpx-job').textContent = t(job.label);
  const r = jobsUi.rows.get(job.id);
  const first = r?.pick.value() ?? (state.defaultModel ? { providerId: state.defaultProviderId, model: state.defaultModel } : null);
  cmp.slots = [0, 1, 2].map((k) => modelPick(k === 2 ? t('(optional)') : t('Choose…'), k === 0 ? first : undefined));
  $('#cmpx-slots').replaceChildren(
    ...cmp.slots.map((s, k) => {
      s.sel.setAttribute('aria-label', t('Model {n}: provider', { n: k + 1 }));
      s.chooser.el.querySelector('select')?.setAttribute('aria-label', t('Model {n}: model', { n: k + 1 }));
      const line = el('div', 'route-row');
      line.append(el('span', '', `${t('Model')} ${k + 1}`), s.sel, s.chooser.el);
      return line;
    }),
  );
  $('#cmpx-results').replaceChildren();
  $('#cmpx-prompt').hidden = true;
  $('#cmpx-status').textContent = '';
  $('#compare-dialog').showModal();
}
$('#cmpx-run').addEventListener('click', async () => {
  const cands = cmp.slots.map((s) => s.value()).filter(Boolean);
  if (cands.length < 2) return ($('#cmpx-status').textContent = t('Pick at least two models.'));
  $('#cmpx-status').textContent = t('Running… (up to a couple of minutes for big models)');
  $('#cmpx-run').disabled = true;
  $('#cmpx-results').replaceChildren();
  try {
    const { prompt, results } = await api('/model-jobs/compare', { method: 'POST', body: { job: cmp.job.id, candidates: cands } });
    $('#cmpx-prompt').textContent = `${t('The task')}: ${prompt}`;
    $('#cmpx-prompt').hidden = false;
    // Shuffled and unnamed, so you judge the answers, not the names.
    const order = results.map((x, k) => ({ x, k, r: Math.random() })).sort((p, q) => p.r - q.r);
    const cards = order.map(({ x }, n) => {
      const card = el('div', 'cmp-card');
      const head = el('strong', '', `${t('Answer')} ${'ABC'[n]}`);
      const body = el('div', 'cmp-text', x.ok ? x.sample : `✗ ${x.error}`);
      const meta = el('small', 'muted', '');
      const btn = el('button', '', t('Pick this one'));
      btn.type = 'button';
      btn.disabled = !x.ok;
      btn.addEventListener('click', async () => {
        for (const c of cards) c.card.classList.remove('won');
        card.classList.add('won');
        for (const c of cards) c.meta.textContent = `${c.x.model} · ${c.x.ok ? `${(c.x.totalMs / 1000).toFixed(1)} s · ` : ''}${c.x.cost}`;
        const r = jobsUi.rows.get(cmp.job.id);
        if (r) {
          await r.pick.set(x.providerId, x.model);
          r.refresh?.();
          jobHint(r, `🏆 ${t('Picked in the side-by-side test')} · ${x.cost}`);
          r.el.classList.add('picked');
        }
        $('#cmpx-status').textContent = `${t('Picked')}: ${x.model}.`;
        markDirty($('#settings'));
      });
      card.append(head, body, meta, btn);
      return { card, meta, x };
    });
    $('#cmpx-results').replaceChildren(...cards.map((c) => c.card));
    $('#cmpx-status').textContent = t('Which answer do you like best?');
  } catch (err) {
    $('#cmpx-status').textContent = err.message;
  }
  $('#cmpx-run').disabled = false;
});

// ---------- voice ----------
const voice = { cfg: null, mic: new Mic(), call: null };
const speaker = new Speaker(async (text, who, lang, local) => {
  // Phase 66: a group chat line goes to its companion's own voice (her settings), by the companion header.
  // T152: her picture's talking mouth on: ask for the provider's mouth timing (web/viseme-track.js).
  const marks = avatarConfig().talk === true;
  // T185: on a call her voice follows the feeling of the words (Settings → Voice → Expressive voice on calls).
  const call = Boolean(voice.call?.active);
  // T196: outside a call her reply read aloud is a `reply` (the feeling shows only if Settings → Voice says so).
  const res = await fetch('/api/voice/speak', { method: 'POST', headers: { 'content-type': 'application/json', ...(who ? { 'x-sara-companion': who } : {}) }, body: JSON.stringify({ text, ...(lang ? { lang } : {}), ...(local ? { local: true } : {}), ...(marks ? { marks: true } : {}), ...(call ? { call: true } : { reply: true }) }) });
  if (!res.ok) return null;
  const blob = await res.blob();
  const timed = marks ? decodeMarks(res.headers.get('x-voice-marks')) : null;
  if (timed) blob.marks = timed;
  return blob;
});
const voiceOn = () => localStorage.getItem('sara.speak') === '1' || Boolean(voice.call?.active) || Boolean(voice.room?.active) || talkOn();

/** 3.3.0: the first tap on the mic before her voice is set up: one plain offer in the chat. */
function offerVoiceSetup() {
  // Above the box (not in the messages, which redraw when her reply lands).
  if (document.querySelector('#composer-voice-offer')) return;
  const n = el('div', 'msg notice voice-offer', t('To talk out loud, she needs her voice set up first. It takes about a minute.'));
  n.id = 'composer-voice-offer';
  n.setAttribute('role', 'status');
  const go = el('button', 'small', t('Set up her voice (one minute)'));
  go.type = 'button';
  go.addEventListener('click', () => {
    n.remove();
    void openSettings('her-voice');
  });
  const no = el('button', 'ghost small', t('Not now'));
  no.type = 'button';
  no.addEventListener('click', () => n.remove());
  n.append(' ', go, ' ', no);
  $('#composer').before(n);
}

async function initVoice() {
  try {
    voice.cfg = await api('/voice');
  } catch {
    // The demo has no voice settings; live calls there are for app review (reviewer code).
    if (document.body.classList.contains('demo')) await initDemoCalls();
    return;
  }
  const { settings: v, local } = voice.cfg;
  const canHear = v.stt === 'openai' || (v.stt === 'local' && local.stt);
  const canSpeak = v.tts === 'openai' || v.tts === 'elevenlabs' || v.tts === 'xai' || (v.tts === 'local' && local.tts);
  const micOk = Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext;
  // Play 2.88: the phone apps run live calls natively (SaraPhone.startCall), so a server at home on
  // plain http (no secure context, no web microphone) still offers the call there.
  voice.nativeCalls = Boolean(window.SaraPhone?.startCall);
  // 3.3.0: the mic is there from the start (the owner's chats); before her voice is set up, the first
  // tap offers to set it up instead of failing quietly.
  voice.canHear = canHear;
  $('#mic').hidden = !micOk || (!canHear && (isMember() || document.body.classList.contains('demo')));
  $('#mic').classList.toggle('mic-setup', !canHear);
  // Live calls (Grok or OpenAI realtime voice) when available and chosen; otherwise classic calls.
  const live = await api('/live').catch(() => ({ available: false }));
  voice.live = live.available && (v.calls ?? 'live') === 'live';
  const engineName = live.engine === 'openai' ? 'OpenAI' : 'Grok voice';
  voice.callShown = (micOk && (voice.live || (canHear && canSpeak))) || (voice.nativeCalls && voice.live);
  voice.webMic = micOk;
  // C19 (T186): a call in a group chat is always the classic kind: her hearing and each companion's own voice.
  voice.roomOk = micOk && canHear && canSpeak;
  syncCallButton();
  // U4.24: Talk with Sara needs hearing and her voice in this page (web/talk.js).
  syncTalkButton(micOk && canHear && canSpeak);
  $('#call').title = voice.live ? t('Live call: just talk, interrupt any time ({engineName})', { engineName }) : t('Hands-free call: just talk, interrupt her any time');
  $('#v-calls-note').textContent = live.available
    ? t('Live calls talk back instantly and handle interruptions, using {engineName}. Classic calls use the voice and hearing chosen above, and can use her tools.', { engineName })
    : t('{message} Until then calls are classic.', { message: t(live.message ?? 'Live calls need Grok voice or an OpenAI API key.') });
  $('#v-live-note').textContent = live.available ? t('Live calls now use {engineName}, billed to {billedTo}.', { engineName, billedTo: t(live.billedTo ?? '') }) : t(live.message ?? '');
  $('#speak-toggle').hidden = !canSpeak;
  $('#speak-toggle').setAttribute('aria-pressed', String(localStorage.getItem('sara.speak') === '1'));
  setIcon($('#speak-toggle'), localStorage.getItem('sara.speak') === '1' ? 'speaker-on' : 'speaker');
}

/** Demo server: live calls only for app review, after the reviewer code (asked once per demo session). */
async function initDemoCalls() {
  const live = await api('/live').catch(() => ({ available: false }));
  const micOk = Boolean(window.SaraPhone?.startCall) || (Boolean(navigator.mediaDevices?.getUserMedia) && window.isSecureContext);
  voice.demo = live.demo ?? null;
  voice.live = Boolean(live.available && live.demo?.enabled);
  voice.callShown = micOk && voice.live;
  document.body.classList.toggle('demo-calls', voice.callShown);
  syncCallButton();
  if (voice.live) $('#call').title = (live.demo.perCallMinutes ?? 5) === 1 ? t('Live call (demo for app review, up to 1 minute)') : t('Live call (demo for app review, up to {minutes} minutes)', { minutes: live.demo.perCallMinutes ?? 5 });
}
/** True when a call may start: not the demo, or the reviewer code was already accepted. */
async function demoCallUnlocked() {
  if (!voice.demo || voice.demo.unlocked) return true;
  const code = prompt(t('Live calls in the demo are for app review. Enter the reviewer code:'));
  if (!code?.trim()) return false;
  try {
    const r = await api('/demo/call-code', { method: 'POST', body: { code: code.trim() } });
    voice.demo = r.demo ?? { ...voice.demo, unlocked: true };
    return true;
  } catch (err) {
    append(bubble('error', t(err.message)));
    return false;
  }
}

$('#speak-toggle').addEventListener('click', () => {
  const on = localStorage.getItem('sara.speak') !== '1';
  localStorage.setItem('sara.speak', on ? '1' : '0');
  $('#speak-toggle').setAttribute('aria-pressed', String(on));
  setIcon($('#speak-toggle'), on ? 'speaker-on' : 'speaker');
  if (!on) speaker.stop();
});

async function transcribe(wav) {
  const res = await fetch('/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(serverText(data, `HTTP ${res.status}`));
  return data.text ?? '';
}

// Push to talk: click to start, click again to send.
// On a phone the keyboard closing moves the box between press and release (the click can miss):
// before her voice is set up, the offer shows on the press itself.
$('#mic').addEventListener('pointerdown', (e) => {
  if (voice.canHear !== false || voice.mic.recording) return;
  e.preventDefault();
  offerVoiceSetup();
});
$('#mic').addEventListener('click', async () => {
  const btn = $('#mic');
  if (voice.canHear === false && !voice.mic.recording) return void offerVoiceSetup();
  if (!voice.mic.recording) {
    try {
      speaker.stop();
      await voice.mic.open();
      voice.mic.start();
      btn.classList.add('recording');
      setActivity('listening', t('click the mic again to send'));
    } catch (err) {
      append(bubble('error', t('Microphone: {message}', { message: err.message })));
    }
    return;
  }
  btn.classList.remove('recording');
  const wav = voice.mic.stop();
  voice.mic.close();
  setActivity(null);
  if (!wav) return;
  setActivity('thinking', 'listening back');
  try {
    const text = (await transcribe(wav)).trim();
    setActivity(null);
    if (text) await send(text);
  } catch (err) {
    setActivity(null);
    append(bubble('error', err.message));
  }
});

// Her animated portrait: on her page (breathes, blinks) and big during calls (also talks).
const sdPresence = new Presence($('#sd-presence'));
adoptPresence(sdPresence);
// Phase 36: tap her picture to see it large (expressions, outfits, the closet).
$('#sd-presence').classList.add('zoomable');
$('#sd-presence').title = t('See her picture large');
$('#sd-presence').addEventListener('click', () => void openHerPictures());
for (const img of document.querySelectorAll('.brand img.avatar')) {
  img.classList.add('zoomable');
  img.addEventListener('click', (e) => {
    e.stopPropagation();
    void openHerPictures();
  });
}
// Phase 36: the light on her picture follows the time of day (warmer evenings, dimmer nights).
function timeOfDayLight() {
  const h = new Date().getHours();
  const tod = h >= 21 || h < 6 ? 'tod-night' : h >= 18 ? 'tod-evening' : '';
  for (const n of [$('#sd-presence'), $('#call-presence'), ...document.querySelectorAll('img.avatar')]) {
    n?.classList.remove('tod-night', 'tod-evening');
    if (tod) n?.classList.add(tod);
  }
}
timeOfDayLight();
setInterval(timeOfDayLight, 5 * 60_000);
const callPresence = new Presence($('#call-presence'));
adoptPresence(callPresence);
// A1: her voice in chat moves her lips too: the shared Web Audio tap, made inside a click (a gesture).
const tapVoice = () => {
  if (look.get('sara.palette') !== 'classic') voiceTap(speaker.audio);
};
// A click (not pointerdown: on touch screens that is no user activation yet, the context would start
// suspended and silence her voice).
for (const type of ['click', 'keydown'])
  document.addEventListener(
    type,
    () => {
      if (avatarConfig().motion && navigator.userActivation?.isActive !== false) tapVoice();
    },
    { capture: true },
  );
// Phase 69: video calls: the call's portrait full size, your camera optional (web/video-call.js).
const videoView = new VideoCallView({
  presence: callPresence,
  home: $('#call-panel'),
  onEnd: () => {
    if (voice.room) endRoomCall();
    else if (voice.liveCall || voice.call?.active) $('#call').click();
    else videoView.hide();
  },
  onMute: (on) => {
    if (voice.room) voice.room.muted = on;
    else if (voice.liveCall && 'muted' in voice.liveCall) voice.liveCall.muted = on;
    else if (voice.call) voice.call.muted = on;
    else return false;
    return on;
  },
  onSound: (on) => {
    if (voice.liveCall?.setSound) return voice.liveCall.setSound(on);
    if (callPresence.vol) callPresence.vol.gain.value = on ? 1 : 0;
    else speaker.audio.muted = !on;
    return on;
  },
  onMinimize: () => {
    videoView.hide({ keepCall: true });
    $('#call-panel').hidden = false;
  },
  onLook: async () => {
    // Classic calls: the picture goes with a short question from you (live calls answer by themselves).
    videoView.lookAsk = !voice.liveCall;
    const went = await videoView.sendFrame(true);
    if (!went || voice.liveCall || !voice.call?.active) return void (videoView.lookAsk = false);
    if (state.streaming) await fetch(`/api/conversations/${state.currentId}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    while (state.streaming) await new Promise((r) => setTimeout(r, 100));
    speaker.stop();
    await send(t('What do you think of this?'));
  },
  onCue: (x) => callPresence.setExpression(x ?? state.expression, state.customAvatar),
  // R2b: cards still waiting when the call screen closes go back into the chat.
  onApprovalBack: (card) => $('#messages').append(card),
});
// R2b: an approval card during a call goes on the call screen with one spoken line; only a tap answers it.
const callApprovals = new CallApprovals({
  t,
  say: (text) => {
    if (voice.call?.active) speaker.say(text);
  },
  stop: () => {
    if (voice.call?.active && state.streaming) void fetch(`/api/conversations/${state.currentId}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  },
  show: (card) => {
    if (videoView.open) videoView.approval(card);
  },
  release: (card) => {
    if (card.closest?.('#vc-approvals')) card.remove();
  },
});
// U4.24 (docs/VOICE_FIRST.md): Talk with Sara, the voice-first mode (web/talk.js).
initInterpreter({ api, speaker, notice: (text) => append(bubble('notice', text)), startTalk: (o) => startTalk(o), settingsClose: () => $('#settings')?.close() });
initTalk({
  api,
  speaker,
  transcribe,
  speak: async (text) => {
    const res = await fetch('/api/voice/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, reply: true }) });
    return res.ok ? res.blob() : null;
  },
  send: (text) => send(text),
  stopTurn: () => {
    if (state.streaming && state.currentId) void fetch(`/api/conversations/${state.currentId}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  },
  idle: async () => {
    while (state.streaming) await new Promise((r) => setTimeout(r, 100));
  },
  conversation: () => state.currentId,
  open: (id) => void openConversation(id),
  voiceCfg: () => voice.cfg,
  name: () => currentIdentity().name || t('Sara'),
  ready: () => {
    if (voice.call?.active || voice.liveCall) return t('End the call first.');
    const v = voice.cfg?.settings;
    if (!v || voice.canHear === false) return t('To talk out loud, she needs her voice set up first. It takes about a minute.');
    if (voice.cfg?.privateLocal && (v.stt !== 'local' || v.tts !== 'local')) return t('Nothing leaves this computer is on: Talk with Sara needs hearing and her voice on this server (Settings → Sara → Voice).');
    return '';
  },
  notice: (text) => append(bubble('notice', text)),
  cardFor: (id) => document.querySelector(`#messages .approval[data-call="${CSS.escape(id)}"]`),
  putBack: (card) => $('#messages').append(card),
});
/** Opens the video call screen for the call going on (or about to). */
function openVideo() {
  if (!state.currentId) return;
  $('#call-panel').hidden = true;
  // T192: a voice room: everyone in the room with her own face (web/room-video.js).
  if (voice.room) {
    void videoView.show({ conversationId: state.currentId, demo: document.body.classList.contains('demo'), name: state.conv?.title ?? '', status: $('#call-status').textContent, room: roomCallMembers() });
    videoView.roomState(voice.room.state);
    callApprovals.reshow();
    return;
  }
  voice.liveCall?.setVideo?.(true);
  void videoView.show({ conversationId: state.currentId, demo: document.body.classList.contains('demo'), name: currentIdentity().name || t('Sara'), status: $('#call-status').textContent });
  // 3.52: a classic call is up already (its voice detection may not have said so yet): she greets.
  if (voice.call?.active && !voice.liveCall && !videoView.phases.vad) videoView.phase('listening', 'vad');
  callApprovals.reshow();
}
new MutationObserver(() => ($('#sara-dialog')?.open ? sdPresence.start() : sdPresence.stop())).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
speaker.onState = ((prev) => (on) => {
  prev?.(on);
  orbSignal({ type: 'speaking', on });
  if (on) callPresence.ctx?.resume?.();
  if (on) currentTap()?.ctx.resume?.().catch?.(() => {});
  if (voice.call?.active && !state.streaming) $('#call-status').textContent = on ? t('Speaking…') : t('Listening…');
  if (voice.call?.active && videoView.active) videoView.status(on ? t('Speaking…') : t('Listening…'));
  // 3.52: her picture on the video call (her loops between words, the rig while she speaks).
  if (voice.call?.active) videoView.phase(on ? 'speaking' : 'silent', 'voice');
})(speaker.onState);
function showCallPanel(on, video = false) {
  $('#call-panel').hidden = !on || video;
  // A call the phone app runs natively can't move its voice into the page: no video switch there.
  $('#call-to-video').hidden = Boolean(voice.liveCall?.native);
  if (on) {
    callPresence.attach(speaker.audio);
    callPresence.start();
    if (video) openVideo();
  } else {
    callPresence.stop();
    videoView.hide();
    orbSignal({ type: 'speaking', on: false });
  }
}
$('#call-to-video').addEventListener('click', () => openVideo());
$('#call-end').addEventListener('click', () => $('#call').click());

// Hands-free call.
const CALL_LABEL = { listening: 'Call: listening', hearing: 'Call: hearing you', thinking: 'Call: thinking', off: '' };
const CALL_STATUS = { listening: 'Listening…', hearing: 'Hearing you…', thinking: 'Thinking…', off: '' };
// Live call (Phase 11): Grok realtime voice through the server; transcripts go into the chat.
const LIVE_STATUS = { connecting: 'Connecting…', listening: 'Listening…', hearing: 'Hearing you…', speaking: 'Speaking…' };
/** T173: one quiet line on what reached the live call of the photos and documents sent in the chat. */
function callFilesLine(ev) {
  if (!ev.total) return '';
  if (!ev.passed) {
    if (ev.why === 'limit') return t('Not passed into the call: this call has used all its picture reads.');
    if (ev.why === 'noreader') return t('Not passed into the call: the call’s voice can’t see pictures and no model that can is set up. Pick one for “Looking at pictures” in Settings → Models & usage → Which model does what.');
    return t('Not passed into the call right now.');
  }
  const some = ev.passed < ev.total ? t('{n} of {total} also passed into the call.', { n: ev.passed, total: ev.total }) : t('Also passed into the call.');
  if (!ev.by) return some;
  return `${some} ${ev.paid ? t('{reader} read it for the call (paid per use).', { reader: ev.by }) : t('{reader} read it for the call.', { reader: ev.by })}`;
}

async function startLiveCall(ringId, { video = false } = {}) {
  if (!state.currentId) {
    const conv = await api('/conversations', { method: 'POST', body: {} });
    state.conversations.unshift(conv);
    state.currentId = conv.id;
    state.conv = conv;
    renderConvSummary();
    $('#chat-title').textContent = conv.title;
    renderConversations();
  }
  const convId = state.currentId;
  let said = null;
  let heard = null;
  const end = (reason) => {
    if (!voice.liveCall) return;
    // R2c: what waits for an OK is cancelled with the call (the server cancels it too).
    callApprovals.ended();
    toolsFallback(false);
    voice.liveCall = null;
    videoView.hide();
    callPresence.listen(null);
    $('#call').classList.remove('active');
    showCallPanel(false);
    setActivity(null);
    if (reason && reason !== 'You hung up.') append(bubble('notice', t(reason)));
    if (state.currentId === convId) void openConversation(convId);
  };
  const onEvent = (ev) => {
      // 3.52: her picture follows the call (kept while the video screen is closed, for when it opens).
      if (ev.type === 'status') videoView.phase(ev.state, 'live');
      // Phase 69: the video call screen shows the same call: status, notices, captions.
      if (videoView.active) {
        if (ev.type === 'status') videoView.status(t(LIVE_STATUS[ev.state] ?? ''));
        else if (ev.type === 'notice') videoView.notice(ev.kind, ev.text);
        else if (ev.type === 'you') videoView.you(ev.text, ev.final);
        else if (ev.type === 'caption') videoView.her(ev.text.replace(/\[(?:laugh|chuckle|sigh|breath|pause|long-pause|giggle|exhale|inhale|cough|gasp)\]|<\/?(?:whisper|soft|laugh-speak|emphasis|sing|slow|fast|loud|quiet)>/gi, ''), ev.text);
        else if (ev.type === 'said') videoView.herDone(ev.text + (ev.interrupted ? ' …' : ''));
      }
      // R2c: her tools on the live call: a card only a tap answers, what runs, and the fallback.
      if (ev.type === 'approval') {
        const card = approvalCard(ev);
        if (state.currentId === convId) append(card);
        callApprovals.shown(ev.id, card);
        return;
      }
      if (ev.type === 'approval_done') {
        callApprovals.done(ev.id);
        document.querySelector(`.approval[data-call="${CSS.escape(ev.id)}"]`)?.remove();
        return;
      }
      if (ev.type === 'tool') {
        if (ev.state === 'running') {
          $('#call-status').textContent = ev.summary;
          if (videoView.active) videoView.status(ev.summary);
        }
        return;
      }
      if (ev.type === 'tools') return void toolsFallback(ev.fallback === true);
      if (state.currentId !== convId) return;
      if (ev.type === 'status') {
        $('#call-status').textContent = LIVE_STATUS[ev.state] ?? '';
        setActivity(ev.state === 'speaking' ? 'writing' : ev.state === 'hearing' ? 'hearing' : 'listening', t('Live call'));
        orbSignal({ type: 'speaking', on: ev.state === 'speaking' });
      } else if (ev.type === 'notice') append(bubble('notice', ev.text, ev.kind));
      else if (ev.type === 'you') {
        // Live caption of what you're saying; the final words replace it.
        if (!heard) append((heard = bubble('user', '', 'typing')));
        heard.textContent = ev.text;
        if (ev.final) {
          heard.classList.remove('typing');
          heard = null;
        }
        $('#messages').scrollTop = $('#messages').scrollHeight;
      }
      else if (ev.type === 'caption') {
        if (!said) append((said = bubble('assistant', '', 'typing')));
        // Speech tags are for her voice only; also hide a tag that is still arriving ("[lau").
        said._tagged = (said._tagged ?? '') + ev.text;
        queueReply(said, said._tagged.replace(/\[(?:laugh|chuckle|sigh|breath|pause|long-pause|giggle|exhale|inhale|cough|gasp)\]|<\/?(?:whisper|soft|laugh-speak|emphasis|sing|slow|fast|loud|quiet)>/gi, '').replace(/[[<][\w-]{0,12}$/, ''));
        $('#messages').scrollTop = $('#messages').scrollHeight;
      } else if (ev.type === 'said') {
        if (!said) append((said = bubble('assistant', '')));
        setReply(said, ev.text + (ev.interrupted ? ' …' : ''));
        said.classList.remove('typing');
        said = null;
      } else if (ev.type === 'interrupt') {
        said?.classList.remove('typing');
      } else if (ev.type === 'files') {
        const line = callFilesLine(ev);
        if (line) append(bubble('notice', line));
      } else if (ev.type === 'error') append(bubble('error', ev.message));
      else if (ev.type === 'ended') end(ev.reason);
  };
  // Phase 18: in the phone apps the call runs natively, so it keeps going with the screen off.
  // Phase 69: a video call runs in the page instead (the screen is on anyway), so her lips follow her voice.
  if (window.SaraPhone?.startCall && !video) {
    window.saraCallEvent = (ev) => onEvent(ev);
    voice.liveCall = { analyser: null, native: true, hangUp: () => window.SaraPhone.hangUp() };
    if (ringId && window.SaraPhone.answerCall) window.SaraPhone.answerCall(convId, ringId);
    else {
      if (ringId) void api(`/calls/${encodeURIComponent(ringId)}/cancel`, { method: 'POST', body: {} }).catch(() => {});
      window.SaraPhone.startCall(convId);
    }
    $('#call').classList.add('active');
    $('#call-status').textContent = t('Connecting…');
    showCallPanel(true);
    return;
  }
  const call = new LiveCall({ conversationId: convId, onEvent, ringId, video });
  voice.liveCall = call;
  try {
    await call.start();
    callPresence.listen(call.analyser);
    $('#call').classList.add('active');
    $('#call-status').textContent = t('Connecting…');
    showCallPanel(true, video);
  } catch (err) {
    call.hangUp();
    voice.liveCall = null;
    append(bubble('error', err.name === 'NotAllowedError' ? t('Microphone: permission denied.') : err.message));
  }
}

/** R2c: on a voice service without tool calling, the call screen says so and offers a classic call. */
function toolsFallback(on) {
  $('#call-tools-note').hidden = !on;
  $('#call-classic').hidden = !on;
  $('#vc-classic').hidden = !on;
  if (on && videoView.active) videoView.notice('tools', t('On this voice, ask me in the chat to use tools.'));
}
async function switchToClassic() {
  const video = videoView.open;
  if (voice.liveCall) $('#call').click();
  await startClassicCall(video);
}
$('#call-classic').addEventListener('click', () => void switchToClassic());
$('#vc-classic').addEventListener('click', () => void switchToClassic());

$('#call').addEventListener('click', async () => {
  // C19 (T186): a call in a group chat is a voice room.
  if (voice.room) return endRoomCall();
  if (isGroup(state.conv) && !voice.liveCall && !voice.call?.active) return startRoomCall();
  if (voice.liveCall) {
    callApprovals.ended();
    toolsFallback(false);
    voice.liveCall.hangUp();
    voice.liveCall = null;
    callPresence.listen(null);
    $('#call').classList.remove('active');
    showCallPanel(false);
    setActivity(null);
    if (state.currentId) void openConversation(state.currentId);
    return;
  }
  if (voice.live && !voice.call?.active) {
    if (!(await demoCallUnlocked())) return;
    return startLiveCall();
  }
  if (voice.call?.active) {
    // R2b: hanging up cancels what waits for an OK (nothing runs after the call).
    callApprovals.ended();
    voice.call.stop();
    voice.call = null;
    speaker.stop();
    $('#call').classList.remove('active');
    showCallPanel(false);
    setActivity(null);
    return;
  }
  await startClassicCall(false);
});

/**
 * C19 (T186): a voice room: a hands-free call in a group chat (web/room-call.js). Your words go to the
 * room as a line; each companion who answers (the room's own turn rules) is spoken in her own voice,
 * one at a time; talking over whoever speaks stops her and the round.
 */
async function startRoomCall(video = false) {
  const convId = state.currentId;
  if (!convId) return;
  const stopRound = () => api(`/conversations/${convId}/stop`, { method: 'POST', body: {} }).catch(() => {});
  const room = new RoomCall({
    mic: new Mic(),
    speaker,
    transcribe,
    send: async (text) => {
      // Words while a card waits never answer it; they interrupt, which cancels it.
      callApprovals.heard();
      if (state.streaming) await stopRound();
      while (state.streaming) await new Promise((r) => setTimeout(r, 100));
      if (voice.room === room && state.currentId === convId) await send(text);
    },
    stop: () => {
      callApprovals.heard();
      return stopRound();
    },
    spoken: () => api(`/conversations/${convId}/spoken`, { method: 'POST', body: {} }).catch(() => {}),
    onChange: (s) => showRoomCall(s),
  });
  room.convId = convId;
  room.endRound = stopRound;
  voice.room = room;
  try {
    await room.start();
  } catch (err) {
    voice.room = null;
    append(bubble('error', t('Microphone: {message}', { message: err.message })));
    return;
  }
  const members = roomCallMembers();
  $('#call-room').replaceChildren(
    ...members.map((m) => {
      const li = el('li', `call-room-member spk-${Number(m.color) % 4}`);
      li.dataset.member = m.id;
      const img = el('img', 'spk-face');
      img.src = faceUrl(m.id);
      img.alt = '';
      li.append(img, el('span', 'spk-name', m.name));
      return li;
    }),
  );
  $('#call-room').hidden = false;
  $('#call-panel').classList.add('room-call');
  $('#call').classList.add('active');
  showCallPanel(true, video);
  showRoomCall(room.state);
}
/** T192: the companions on a voice room call (her face for the call screens). */
function roomCallMembers() {
  return (state.conv?.group?.members ?? []).filter((m) => !m.gone).map((m) => ({ id: m.id, name: m.name, color: Number(m.color) % 4, face: faceUrl(m.id) }));
}
/** The room call screen: whose voice you hear (ringed), who is answering, or what the call is doing. */
function showRoomCall(s) {
  const name = (id) => state.conv?.group?.members?.find((m) => m.id === id)?.name ?? '';
  for (const li of $('#call-room').children) {
    li.classList.toggle('speaking', li.dataset.member === s.speaking);
    li.classList.toggle('writing', li.dataset.member === s.writing?.id && li.dataset.member !== s.speaking);
  }
  // T198: who you hear now, said once per change to a screen reader (the panel's polite line).
  const heard = speakerLine(voice.room?.heard, s.speaking, name, t);
  // Your words start a new round: whoever answers it is said again, even the same companion.
  if (voice.room && (s.speaking || s.phase === 'hearing')) voice.room.heard = s.speaking;
  if (heard) $('#call-room-live').textContent = heard;
  if (s.phase === 'off') return;
  $('#call-status').textContent = s.speaking && name(s.speaking) ? t('{name} is speaking', { name: name(s.speaking) }) : s.phase !== 'hearing' && s.writing ? t('{name} is answering…', { name: s.writing.name }) : t(CALL_STATUS[s.phase] ?? '');
  // T192: the video call screen for the room shows the same.
  if (videoView.open) {
    videoView.roomState(s);
    videoView.status($('#call-status').textContent);
  }
}
function endRoomCall() {
  const room = voice.room;
  if (!room) return;
  voice.room = null;
  callApprovals.ended();
  room.stop();
  // Hanging up ends the round too: nobody goes on talking to an empty room.
  void room.endRound();
  $('#call-room').hidden = true;
  $('#call-room').replaceChildren();
  $('#call-room-live').textContent = '';
  $('#call-panel').classList.remove('room-call');
  $('#call').classList.remove('active');
  showCallPanel(false);
  setActivity(null);
}

/** A classic (hands-free) call: her voice and hearing from Settings → Voice; Phase 69: optionally as a video call. */
async function startClassicCall(video) {
  voice.call = new Call({
    mic: new Mic(),
    speaker,
    transcribe,
    onUtterance: async (text) => {
      // R2b: words while a card waits never answer it; they interrupt, which cancels it.
      callApprovals.heard();
      if (state.streaming) await fetch(`/api/conversations/${state.currentId}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      while (state.streaming) await new Promise((r) => setTimeout(r, 100));
      await send(text);
    },
    onInterrupt: () => {
      callApprovals.heard();
      if (state.streaming) void fetch(`/api/conversations/${state.currentId}/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    },
    onStatus: (s) => {
      videoView.phase(s, 'vad');
      if (!state.streaming && s !== 'off') setActivity(s === 'hearing' ? 'hearing' : 'listening', CALL_LABEL[s]);
      if (!speaker.speaking || s === 'hearing') {
        $('#call-status').textContent = t(CALL_STATUS[s] ?? '');
        if (videoView.active) videoView.status(t(CALL_STATUS[s] ?? ''));
      }
    },
  });
  try {
    await voice.call.start();
    $('#call').classList.add('active');
    showCallPanel(true, video);
  } catch (err) {
    voice.call = null;
    append(bubble('error', t('Microphone: {message}', { message: err.message })));
  }
}

// Phase 69: the video call button: a new call shown full size, or the call going on switched to video.
$('#video-call-btn').addEventListener('click', async () => {
  // T192: in a group chat: the voice room on the video call screen (everyone's face).
  if (voice.room) return openVideo();
  if (isGroup(state.conv) && !voice.liveCall && !voice.call?.active) return startRoomCall(true);
  if (voice.liveCall || voice.call?.active) return voice.liveCall?.native ? undefined : openVideo();
  if (voice.live) {
    if (!(await demoCallUnlocked())) return;
    return startLiveCall(undefined, { video: true });
  }
  await startClassicCall(true);
});

async function loadVoice() {
  const d = await api('/voice');
  voice.cfg = d;
  void loadInterpreter();
  const v = d.settings;
  $('#v-stt').value = v.stt;
  $('#v-tts').value = v.tts;
  $('#v-voice').replaceChildren(...(d.voices.length ? d.voices.map((x) => new Option(x.label, x.id)) : [new Option(t('Not installed on this server'), '')]));
  $('#v-voice').value = v.localVoice;
  $('#v-speed').value = v.speed;
  $('#v-expressive').value = v.expressive ?? 'subtle';
  $('#v-tone').value = v.tone ?? 'natural';
  $('#v-mood').checked = v.followMood !== false;
  $('#v-call-mood').checked = d.expressiveCalls === true;
  // T196: how strongly the feeling shows (missing: normal); voice notes and read-aloud replies (missing: off).
  $('#v-mood-strength').value = v.moodStrength ?? 'normal';
  $('#v-mood-outside').checked = v.moodOutsideCalls === true;
  $('#talk-fillers').checked = v.talk?.fillers !== false;
  $('#talk-voice-ok').checked = v.talk?.approveByVoice !== false;
  $('#talk-goodbye').checked = v.talk?.goodbye !== false;
  $('#talk-keep').value = String(v.talk?.keepLoaded ?? 10);
  $('#talk-hearing').value = v.talk?.hearing === 'streaming' ? 'streaming' : 'whole';
  voice.sample = d.expressiveSample;
  $('#v-calls').value = v.calls ?? 'live';
  $('#v-look-every').value = String(v.video?.lookEvery ?? 10);
  $('#v-look-cap').value = String(v.video?.perCall ?? 60);
  renderOpenAiLive(d);
  $('#v-notes').value = v.noteReplies ?? 'voice';
  $('#v-notes-note').textContent = [
    d.notes?.hear ? t('She can listen to your voice notes.') : t('To listen to voice notes she needs Grok voice (sign in to Grok) or a speech API.'),
    d.notes?.send ? t('She answers with her voice (the one chosen above).') : t('For voice notes from Sara, choose Grok voice, a speech API or ElevenLabs as her voice above (the on-server voice can only play in the app).'),
  ].join(' ');
  $('#v-oa-url').value = v.openai.baseUrl;
  $('#v-oa-stt').value = v.openai.sttModel;
  $('#v-oa-tts').value = v.openai.ttsModel;
  $('#v-oa-voice').value = v.openai.ttsVoice;
  $('#v-el-voice').value = v.elevenlabs.voiceId;
  $('#v-el-model').value = v.elevenlabs.model;
  $('#v-oa-key').placeholder = d.keys.openai ? t('saved (leave empty to keep)') : t('not set');
  $('#v-el-key').placeholder = d.keys.elevenlabs ? t('saved (leave empty to keep)') : t('not set');
  $('#v-xai-key').placeholder = d.keys.xai ? t('saved (leave empty to keep)') : d.keys.grokSubscription ? t('not needed: uses your Grok subscription') : d.keys.xaiShared ? t('using your xAI key from elsewhere in {brand}') : t('sign in to Grok, or paste an xAI API key');
  $('#v-xai-note').textContent = d.keys.xai
    ? t('Uses the xAI API key you saved here (billed per character by xAI). Clear it to use your Grok subscription instead.')
    : d.keys.grokSubscription
      ? t('Uses your Grok subscription (signed in under Models & usage → Providers and plans → Subscriptions): it counts toward your weekly Grok usage, no extra charge. You can also clone a voice in the xAI console and pick it here.')
      : t('Sign in to Grok (Models & usage → Providers and plans → Subscriptions) to use your subscription, or paste an xAI API key (billed per character).');
  voice.xaiKeySaved = d.keys.xai;
  $('#v-xai-lang').value = v.xai?.language ?? 'en';
  const xv = v.xai?.voiceId ?? 'eve';
  $('#v-xai-voice').replaceChildren(new Option(xv, xv));
  $('#v-xai-voice').value = xv;
  showXaiVoice();
  if (d.keys.xai || d.keys.xaiShared || d.keys.grokSubscription)
    api('/voice/xai-voices')
      .then(({ voices }) => {
        if (!voices.length) return;
        const opts = voices.map((o) => new Option(o.label === o.id ? o.id : `${o.label} (${o.id})`, o.id));
        if (!voices.some((o) => o.id === xv)) opts.unshift(new Option(xv, xv));
        $('#v-xai-voice').replaceChildren(...opts);
        $('#v-xai-voice').value = xv;
      })
      .catch(() => {});
  renderVoicePicker(d);
  // Phase 126 part C: Install hearing and voices on this computer (Windows and Mac servers).
  renderVoiceInstall(d);
  renderStreamInstall(d);
  $('#v-local').textContent = d.local.stt || d.local.tts
    ? `${d.local.stt ? t('On this server: hearing installed, voices: {n}.', { n: d.voices.length }) : t('On this server: hearing not installed, voices: {n}.', { n: d.voices.length })} ${t('Nothing leaves your server.')}`
    : d.localSupported === false
      ? d.localNote
      : t('Local voice is not installed on this server. Run deploy/install-voice.sh, or use a speech API key.');
}

// Phase 48: live calls with Grok or OpenAI; the OpenAI voice, model and key.
function renderOpenAiLive(d) {
  const v = d.settings;
  const r = v.openaiRealtime ?? {};
  const name = (id) => id.charAt(0).toUpperCase() + id.slice(1);
  $('#v-live').value = v.live ?? 'auto';
  const voices = d.openaiLive?.voices ?? ['marin'];
  $('#v-oalive-voice').replaceChildren(...voices.map((id) => new Option(id === 'marin' || id === 'cedar' ? t('{voice} (most natural)', { voice: name(id) }) : name(id), id)));
  $('#v-oalive-voice').value = voices.includes(r.voiceId) ? r.voiceId : voices[0];
  const models = d.openaiLive?.models ?? ['gpt-realtime-1.5'];
  const label = { 'gpt-realtime-1.5': 'gpt-realtime-1.5 (voice first)', 'gpt-realtime-2.1': 'gpt-realtime-2.1 (thinks first)', 'gpt-realtime-2.1-mini': 'gpt-realtime-2.1 mini (lowest cost)' };
  $('#v-oalive-model').replaceChildren(...models.map((id) => new Option(label[id] ?? id, id)));
  $('#v-oalive-model').value = models.includes(r.model) ? r.model : models[0];
  const k = d.keys.openaiRealtime;
  const oaSpeech = /^https:\/\/api\.openai\.com(\/|$)/.test(v.openai?.baseUrl ?? '');
  // The key box is the speech API key, so it only shows while that speech API is OpenAI's.
  $('#v-oalive-key-row').hidden = !oaSpeech;
  $('#v-oalive-key').placeholder = k?.source === 'voice' ? t('saved (leave empty to keep)') : k?.source === 'provider' ? t('not needed: uses the key of "{provider}" (Models)', { provider: k.provider }) : t('paste an OpenAI API key (sk-…)');
  $('#v-oalive-note').textContent = k
    ? `${k.source === 'voice' ? t('Billed per use to your OpenAI API account (the key saved here).') : t('Billed per use to your OpenAI API account (the key of "{provider}" in Models).', { provider: k.provider })} ${t("The sample is made with OpenAI's text-to-speech in the same voice, so it is close to, not exactly, how she sounds on a call.")}`
    : oaSpeech
      ? t('Needs an OpenAI API key (billed per use by OpenAI). A ChatGPT plan sign-in can\'t be used for live calls under OpenAI\'s terms.')
      : t('Needs an OpenAI API key: add an OpenAI model provider (Models), or set the speech API below to OpenAI. A ChatGPT plan sign-in can\'t be used for live calls.');
  $('#v-oalive-listen').disabled = !k;
}
let oaliveAudio = null;
$('#v-oalive-listen').addEventListener('click', async () => {
  const btn = $('#v-oalive-listen');
  oaliveAudio?.pause();
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await fetch(`/api/voice/openai-sample?voice=${encodeURIComponent($('#v-oalive-voice').value)}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(serverText(await res.json().catch(() => ({})), t('Could not play that voice.')));
    oaliveAudio = new Audio(URL.createObjectURL(await res.blob()));
    await oaliveAudio.play();
    $('#v-oalive-status').textContent = '';
  } catch (err) {
    $('#v-oalive-status').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = t('▶ Hear a sample');
  }
});

// The simple voice picker (Grok voice): listen to any voice, pick one, done.
let vgVoices = null;
function renderVoicePicker(d) {
  const ok = d.keys.grokSubscription || d.keys.xai || d.keys.xaiShared;
  $('#vg').hidden = !ok;
  if (!ok) return;
  const v = d.settings;
  const cur = v.xai?.voiceId ?? 'eve';
  const fill = (list) => {
    const opts = list.map((o) => new Option(o.label === o.id ? o.label : `${o.label}`, o.id));
    if (!list.some((o) => o.id === cur)) opts.unshift(new Option(cur, cur));
    $('#vg-voice').replaceChildren(...opts);
    $('#vg-voice').value = cur;
  };
  fill(vgVoices ?? [{ id: cur, label: cur }]);
  if (!vgVoices)
    api('/voice/xai-voices')
      .then(({ voices }) => {
        if (!voices.length) return;
        vgVoices = voices;
        fill(voices);
      })
      .catch(() => {});
  const usingGrok = v.tts === 'xai';
  $('#vg-use').hidden = usingGrok;
  $('#vg-note').textContent = usingGrok
    ? t('Live calls use this voice too.')
    : t('Her spoken replies use another voice right now (below). Live calls use the Grok voice chosen here. Press "Use Grok voice" to have her replies use it too.');
}
async function vgSave(extra = {}) {
  await api('/voice', { method: 'PUT', body: { xai: { voiceId: $('#vg-voice').value }, ...extra } });
  $('#vg-status').textContent = t('Saved');
  setTimeout(() => ($('#vg-status').textContent = ''), 2000);
  await loadVoice();
  initVoice();
}
$('#vg-voice').addEventListener('change', () => vgSave().catch((err) => ($('#vg-status').textContent = err.message)));
$('#vg-use').addEventListener('click', () => vgSave({ tts: 'xai' }).catch((err) => ($('#vg-status').textContent = err.message)));
let vgAudio = null;
$('#vg-listen').addEventListener('click', async () => {
  const btn = $('#vg-listen');
  vgAudio?.pause();
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const res = await fetch(`/api/voice/xai-sample?voice=${encodeURIComponent($('#vg-voice').value)}&lang=${encodeURIComponent($('#v-xai-lang').value || 'en')}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(serverText(await res.json().catch(() => ({})), t('Could not play that voice.')));
    vgAudio = new Audio(URL.createObjectURL(await res.blob()));
    await vgAudio.play();
  } catch (err) {
    $('#vg-status').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = t('▶ Listen');
  }
});

// Phase 37: hear the expressive voice and tone before saving.
$('#v-expressive-try').addEventListener('click', async () => {
  const btn = $('#v-expressive-try');
  btn.disabled = true;
  btn.textContent = t('Playing…');
  try {
    const res = await fetch('/api/voice/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: voice.sample ?? t('Haha, okay. *sighs* I needed that.'), expressive: $('#v-expressive').value, tone: $('#v-tone').value }) });
    if (!res.ok) throw new Error(serverText(await res.json().catch(() => ({})), t('Could not play the sample.')));
    const audio = new Audio(URL.createObjectURL(await res.blob()));
    await audio.play();
    await new Promise((r) => audio.addEventListener('ended', r, { once: true }));
  } catch (err) {
    $('#v-local').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = t('▶ Hear a sample');
  }
});

async function saveVoice() {
  const body = {
    stt: $('#v-stt').value,
    tts: $('#v-tts').value,
    ...($('#v-voice').value ? { localVoice: $('#v-voice').value } : {}),
    speed: Number($('#v-speed').value) || 1,
    expressive: $('#v-expressive').value,
    tone: $('#v-tone').value,
    followMood: $('#v-mood').checked,
    expressiveCalls: $('#v-call-mood').checked,
    moodStrength: $('#v-mood-strength').value,
    moodOutsideCalls: $('#v-mood-outside').checked,
    talk: { fillers: $('#talk-fillers').checked, approveByVoice: $('#talk-voice-ok').checked, goodbye: $('#talk-goodbye').checked, keepLoaded: Number($('#talk-keep').value), hearing: $('#talk-hearing').value },
    openai: { baseUrl: $('#v-oa-url').value.trim(), sttModel: $('#v-oa-stt').value.trim(), ttsModel: $('#v-oa-tts').value.trim(), ttsVoice: $('#v-oa-voice').value.trim() },
    elevenlabs: { voiceId: $('#v-el-voice').value.trim(), model: $('#v-el-model').value.trim() },
    xai: { voiceId: $('#v-xai-voice').value || 'eve', language: $('#v-xai-lang').value },
    calls: $('#v-calls').value,
    live: $('#v-live').value,
    video: { lookEvery: Number($('#v-look-every').value), perCall: Number($('#v-look-cap').value) },
    openaiRealtime: { voiceId: $('#v-oalive-voice').value || 'marin', model: $('#v-oalive-model').value || 'gpt-realtime-1.5' },
    noteReplies: $('#v-notes').value,
  };
  // Phase 48: the OpenAI key box on the live-calls card is the speech API key (OpenAI's).
  if (!$('#v-oalive-key-row').hidden && $('#v-oalive-key').value.trim()) body.openaiKey = $('#v-oalive-key').value.trim();
  if ($('#v-xai-key').value.trim()) body.xaiKey = $('#v-xai-key').value.trim();
  if ($('#v-oa-key').value.trim()) body.openaiKey = $('#v-oa-key').value.trim();
  if ($('#v-el-key').value.trim()) body.elevenlabsKey = $('#v-el-key').value.trim();
  await api('/voice', { method: 'PUT', body });
  $('#v-oa-key').value = '';
  $('#v-el-key').value = '';
  $('#v-xai-key').value = '';
  if (body.openaiKey) $('#v-oalive-key').value = '';
  await initVoice();
  // Who pays for live calls may have changed (a key was added): refresh that card only.
  if (voice.cfg?.openaiLive) renderOpenAiLive(voice.cfg);
}

$('#v-preview').addEventListener('click', async () => {
  try {
    await saveVoice();
    speaker.say(t("Hey, it's me. This is what I sound like. Do you like it?"));
  } catch (err) {
    $('#settings-error').textContent = err.message;
  }
});

// ---------- Telegram ----------
/** Phase 114 (PL1c, S11): the connection as a status chip (never a disabled checkbox). */
function botChip(chip, b, name) {
  const [state, text] = b.running ? ['ok', t('Connected as {bot}', { bot: name })] : b.error ? ['warn', t('Not connected')] : b.hasToken ? ['', t('Not connected')] : ['', t('Not set up')];
  chip.dataset.state = state;
  chip.textContent = text;
  // T43 (E5): why it is not connected, when the bridge said why.
  const why = !b.running && b.error ? String(b.error).slice(0, 200) : '';
  chip.title = why;
  if (why) chip.setAttribute('aria-label', `${text}: ${why}`);
  else chip.removeAttribute('aria-label');
}
/** T87: "This is Mia's own bot…" on the Telegram and Discord pages, when there is more than one companion. */
function ownBotLine(el, view) {
  if (!el) return;
  const many = (state.companions?.companions.length ?? 0) > 1;
  el.hidden = !many || !view.companion;
  el.textContent = many && view.companion ? t("This is {name}'s own bot. Each companion has her own bot, token and link.", { name: view.companion }) : '';
}
function renderTelegram(tg) {
  // T87: with more than one companion, the page says whose bot this is (each has her own).
  ownBotLine($('#tg-whose'), tg);
  $('#tg-enabled').checked = tg.enabled;
  $('#tg-mirror').checked = tg.mirror;
  $('#tg-others').checked = tg.allowOthers;
  $('#tg-token').placeholder = tg.hasToken ? t('saved (leave empty to keep)') : t('not set');
  $('#tg-status').textContent = tg.running ? (tg.linked ? t('Connected as {bot}, linked to you.', { bot: `@${tg.bot}` }) : t('Connected as {bot}, not linked yet.', { bot: `@${tg.bot}` })) : tg.error ? t('Not connected: {error}', { error: tg.error }) : tg.hasToken ? t('Not connected.') : '';
  $('#tg-link').hidden = !tg.running;
  botChip($('#tg-chip'), tg, `@${tg.bot}`);
  // Phase 110 (CH4): the groups she is in, each with Keep up with this room.
  void loadRoomList($('#tg-rooms'), 'telegram');
  $('#tg-unlink').hidden = !tg.linked;
  // Phase 43: more owners, owner work in groups, when she answers, adult groups (web only).
  $('#tg-owners').value = (tg.ownerUserIds ?? []).join(', ');
  $('#tg-work').checked = Boolean(tg.ownerWorkInGroups);
  $('#tg-name').checked = Boolean(tg.answerName);
  $('#tg-everyone').checked = Boolean(tg.answerEveryone);
  $('#tg-nsfw').closest('label').hidden = !tg.nsfwChatIds;
  $('#tg-nsfw').value = (tg.nsfwChatIds ?? []).join(', ');
  // T206: the groups she is in, each with its own setup.
  renderTelegramGroups(tg);
  // PL2a (N5): the setup card and its steps above the options.
  renderTelegramSetup(tg, { reload: loadTelegram });
}
async function loadTelegram() {
  try {
    renderTelegram(await api('/bridges/telegram'));
  } catch {
    /* bridge not available */
  }
}
async function saveTelegram(extra = {}) {
  const body = {
    enabled: $('#tg-enabled').checked,
    mirror: $('#tg-mirror').checked,
    allowOthers: $('#tg-others').checked,
    ownerUserIds: $('#tg-owners').value,
    ownerWorkInGroups: $('#tg-work').checked,
    answerName: $('#tg-name').checked,
    answerEveryone: $('#tg-everyone').checked,
    ...($('#tg-nsfw').closest('label').hidden ? {} : { nsfwChatIds: $('#tg-nsfw').value }),
    ...(collectTelegramGroups() ? { groups: collectTelegramGroups() } : {}),
    ...extra,
  };
  if ($('#tg-token').value.trim()) body.token = $('#tg-token').value.trim();
  renderTelegram(await api('/bridges/telegram', { method: 'PUT', body }));
  $('#tg-token').value = '';
}
$('#tg-link').addEventListener('click', async () => {
  try {
    const { code, bot } = await api('/bridges/telegram/link', { method: 'POST', body: {} });
    $('#tg-code').textContent = t('In Telegram, open @{bot} and send:  /link {code}   (valid for 10 minutes)', { bot, code });
  } catch (err) {
    $('#tg-code').textContent = err.message;
  }
});
$('#tg-unlink').addEventListener('click', async () => {
  if (!confirm(t('Unlink your Telegram? She will stop answering you there until you link again.'))) return;
  await saveTelegram({ unlink: true });
});

// ---------- Discord ----------
function renderDiscord(dc) {
  // T87: with more than one companion, the page says whose bot this is (each has her own).
  ownBotLine($('#dc-whose'), dc);
  $('#dc-enabled').checked = dc.enabled;
  $('#dc-mirror').checked = dc.mirror;
  $('#dc-servers').checked = dc.allowServers;
  $('#dc-token').placeholder = dc.hasToken ? t('saved (leave empty to keep)') : t('not set');
  $('#dc-status').textContent = dc.running ? (dc.linked ? t('Connected as {bot}, linked to you.', { bot: dc.bot }) : t('Connected as {bot}, not linked yet.', { bot: dc.bot })) : dc.error ? t('Not connected: {error}', { error: dc.error }) : dc.hasToken ? t('Not connected.') : '';
  botChip($('#dc-chip'), dc, dc.bot);
  $('#dc-link').hidden = !dc.running;
  void loadRoomList($('#dc-rooms'), 'discord');
  $('#dc-unlink').hidden = !dc.linked;
  // Phase 43: more owners, owner work in servers, when she answers, adult channels (web only).
  $('#dc-owners').value = (dc.ownerUserIds ?? []).join(', ');
  $('#dc-work').checked = Boolean(dc.ownerWorkInServers);
  $('#dc-name').checked = Boolean(dc.answerName);
  $('#dc-everyone').checked = Boolean(dc.answerEveryone);
  // Phase 47: other bots, with the loop guard.
  $('#dc-bots').checked = Boolean(dc.answerBots);
  $('#dc-bot-list').value = (dc.botAllowList ?? []).join(', ');
  $('#dc-bot-turns').value = String(dc.botTurnLimit ?? 2);
  $('#dc-bot-turns-n').textContent = String(dc.botTurnLimit ?? 2);
  const cap = String(dc.botHourlyCap ?? 20);
  if (![...$('#dc-bot-cap').options].some((o) => o.value === cap)) $('#dc-bot-cap').append(new Option(cap, cap));
  $('#dc-bot-cap').value = cap;
  $('#dc-bots-more').hidden = !dc.answerBots;
  $('#dc-nsfw').closest('label').hidden = !dc.nsfwChannelIds;
  $('#dc-nsfw').value = (dc.nsfwChannelIds ?? []).join(', ');
  // T205: the servers her bot is in, each with its own setup.
  renderDiscordServers(dc);
}
async function loadDiscord() {
  try {
    renderDiscord(await api('/bridges/discord'));
  } catch {
    /* bridge not available */
  }
}
async function saveDiscord(extra = {}) {
  const body = {
    enabled: $('#dc-enabled').checked,
    mirror: $('#dc-mirror').checked,
    allowServers: $('#dc-servers').checked,
    ownerUserIds: $('#dc-owners').value,
    ownerWorkInServers: $('#dc-work').checked,
    answerName: $('#dc-name').checked,
    answerEveryone: $('#dc-everyone').checked,
    answerBots: $('#dc-bots').checked,
    botAllowList: $('#dc-bot-list').value,
    botTurnLimit: Number($('#dc-bot-turns').value),
    botHourlyCap: Number($('#dc-bot-cap').value),
    ...($('#dc-nsfw').closest('label').hidden ? {} : { nsfwChannelIds: $('#dc-nsfw').value }),
    ...(collectDiscordServers() ? { servers: collectDiscordServers() } : {}),
    ...extra,
  };
  if ($('#dc-token').value.trim()) body.token = $('#dc-token').value.trim();
  renderDiscord(await api('/bridges/discord', { method: 'PUT', body }));
  $('#dc-token').value = '';
}
$('#dc-bots').addEventListener('change', () => ($('#dc-bots-more').hidden = !$('#dc-bots').checked));
$('#dc-bot-turns').addEventListener('input', () => ($('#dc-bot-turns-n').textContent = $('#dc-bot-turns').value));
$('#dc-link').addEventListener('click', async () => {
  try {
    const { code, bot } = await api('/bridges/discord/link', { method: 'POST', body: {} });
    $('#dc-code').textContent = t('In Discord, send {bot} a direct message:  !link {code}   (valid for 10 minutes)', { bot, code });
  } catch (err) {
    $('#dc-code').textContent = err.message;
  }
});
$('#dc-unlink').addEventListener('click', async () => {
  if (!confirm(t('Unlink your Discord?'))) return;
  await saveDiscord({ unlink: true });
});

// ---------- Phase 107: chat commands (Settings → Telegram / Discord → Commands) ----------
const CMD_WHO = { owner: 'Only you', dm: 'You, and others in their own chat', all: 'Everyone' };
const MENU_NAMES = ['new', 'reset', 'stop', 'status', 'help', 'model', 'remember'];
function menuState(menu) {
  if (!menu?.running) return t('Connect the bot to set its menu.');
  if (menu.error) return t("Couldn't set the command menu: {reason}", { reason: menu.error });
  if (!menu.at) return t('Menu not set yet.');
  const ms = Date.now() - Date.parse(menu.at);
  if (ms < 90_000) return t('Menu set just now');
  if (ms < 90 * 60_000) return t('Menu set {n} min ago', { n: Math.round(ms / 60_000) });
  if (ms < 36 * 3600_000) return t('Menu set {n} h ago', { n: Math.round(ms / 3600_000) });
  return t('Menu set {n} days ago', { n: Math.round(ms / 86_400_000) });
}
function renderChatCommands(v) {
  for (const [pre, bridge] of [['tg', 'telegram'], ['dc', 'discord']]) {
    $(`#${pre}-cmd-native`).checked = v.settings.native;
    $(`#${pre}-cmd-name`).checked = v.settings.namePrefix;
    $(`#${pre}-cmd-offer`).checked = v.settings.offerNew;
    const menu = v.menus?.[bridge];
    $(`#${pre}-cmd-state`).textContent = v.settings.native ? menuState(menu) : t('Menus are off: typed commands still work.');
    $(`#${pre}-cmd-register`).disabled = !menu?.running || !v.settings.native;
    $(`#${pre}-cmd-list`).replaceChildren(
      ...v.commands
        .filter((c) => MENU_NAMES.includes(c.name))
        .map((c) => {
          const who = c.places['partner-dm'].person && c.places.room.person ? CMD_WHO.all : c.places['partner-dm'].person ? CMD_WHO.dm : CMD_WHO.owner;
          const li = el('li', 'cmd-row');
          li.append(el('code', '', `/${c.name}`), el('span', 'cmd-desc', t(c.description)), el('span', 'cmd-who', t(who)));
          return li;
        }),
    );
  }
}
async function loadChatCommands() {
  try {
    renderChatCommands(await api('/chats/commands'));
  } catch {
    /* not available (demo, a member's space) */
  }
}
async function saveChatCommands(pre) {
  renderChatCommands(await api('/chats/commands', { method: 'PUT', body: { native: $(`#${pre}-cmd-native`).checked, namePrefix: $(`#${pre}-cmd-name`).checked, offerNew: $(`#${pre}-cmd-offer`).checked } }));
}
for (const [pre, bridge] of [['tg', 'telegram'], ['dc', 'discord']]) {
  $(`#${pre}-cmd-register`).addEventListener('click', async () => {
    $(`#${pre}-cmd-state`).textContent = t('Setting the menu…');
    try {
      await api('/chats/menus', { method: 'POST', body: { bridge } });
    } catch (err) {
      $(`#${pre}-cmd-state`).textContent = err.message;
      return;
    }
    await loadChatCommands();
  });
}

// ---------- Phase 115 (BR1): pictures and files, and the progress message (Settings → Telegram / Discord) ----------
const MEDIA_PAGES = [['tg', 'telegram'], ['dc', 'discord']];
/** A static preview of the progress message, in the app language (the same words the server sends). */
function progressPreview(final) {
  const working = [`⏳ ${t('Working on it')} · 0:42`, `✅ ${t('Read a file')} ×3`, `✅ ${t('Ran the tests')}`, `▸ ${t('Editing a file…')}`, `[ ⏹ ${t('Stop')} ]`];
  return [...working, '', final === 'delete' ? t('Then it is removed when she answers.') : `✅ ${t('Done · {n} steps · {time}', { n: 6, time: '1:12' })}`].join('\n');
}
function renderChatMedia(v) {
  for (const [pre, bridge] of MEDIA_PAGES) {
    $(`#${pre}-media-send`).checked = v.media.send;
    $(`#${pre}-media-others`).value = v.media.photosFromOthers;
    $(`#${pre}-media-proof`).checked = v.media.proof;
    $(`#${pre}-media-keep`).value = String(v.media.keepOthersDays);
    $(`#${pre}-prog-on`).checked = v.progress.on && v.progress.apps[bridge] !== false;
    $(`#${pre}-prog-where`).value = v.progress.where;
    $(`#${pre}-prog-after`).value = String(v.progress.afterSeconds);
    $(`#${pre}-prog-final`).value = v.progress.final;
    const c = v.today?.[bridge] ?? { photosIn: 0, othersIn: 0, picturesOut: 0, filesOut: 0 };
    $(`#${pre}-media-today`).textContent = t('Today: {mine} from you, {others} from other people; {pics} and {files} from her.', { mine: c.photosIn === 1 ? t('1 picture') : t('{n} pictures', { n: c.photosIn }), others: c.othersIn, pics: c.picturesOut === 1 ? t('1 picture') : t('{n} pictures', { n: c.picturesOut }), files: c.filesOut === 1 ? t('1 file') : t('{n} files', { n: c.filesOut }) });
    $(`#${pre}-prog-preview`).textContent = progressPreview(v.progress.final);
  }
}
async function loadChatMedia() {
  try {
    renderChatMedia(await api('/chats/media'));
  } catch {
    /* not available (demo, a member's space) */
  }
}
async function saveChatMedia(pre) {
  const bridge = pre === 'tg' ? 'telegram' : 'discord';
  renderChatMedia(
    await api('/chats/media', {
      method: 'PUT',
      body: {
        media: { send: $(`#${pre}-media-send`).checked, photosFromOthers: $(`#${pre}-media-others`).value, proof: $(`#${pre}-media-proof`).checked, keepOthersDays: Number($(`#${pre}-media-keep`).value) },
        progress: { apps: { [bridge]: $(`#${pre}-prog-on`).checked }, where: $(`#${pre}-prog-where`).value, afterSeconds: Number($(`#${pre}-prog-after`).value), final: $(`#${pre}-prog-final`).value },
      },
    }),
  );
}
for (const [pre, bridge] of MEDIA_PAGES) {
  $(`#${pre}-prog-final`).addEventListener('change', () => ($(`#${pre}-prog-preview`).textContent = progressPreview($(`#${pre}-prog-final`).value)));
  $(`#${pre}-media-test`).addEventListener('click', async () => {
    const state = $(`#${pre}-media-test-state`);
    state.textContent = t('Sending…');
    try {
      await api(`/bridges/${bridge}/test-picture`, { method: 'POST', body: {} });
      state.textContent = t('Sent. Check your chat with her.');
    } catch (err) {
      state.textContent = err.message;
    }
  });
}

// ---------- Phase 109 (CH3): titles that grow (Settings → You → Session titles) ----------
let titleCardOwner = false;
function renderTitleSettings(v) {
  titleCardOwner = v.owner !== false;
  $('#ti-auto').checked = v.settings.auto;
  $('#ti-model').value = v.settings.model;
  $('#ti-cap').min = String(v.limits?.min ?? 10);
  $('#ti-cap').max = String(v.limits?.max ?? 200);
  $('#ti-cap').value = String(v.settings.dailyCap);
  $('#ti-cap-out').textContent = String(v.settings.dailyCap);
  for (const id of ['#ti-auto', '#ti-model', '#ti-cap', '#ti-all']) $(id).disabled = !titleCardOwner;
  const used = v.today.cap === 1 ? t('Today: {n} of 1 title', { n: v.today.runs }) : t('Today: {n} of {cap} titles', { n: v.today.runs, cap: v.today.cap });
  const model = v.model ? t('Model: {model} ({label})', { model: v.model.model, label: v.model.label }) : v.settings.model === 'local' ? t('No model on this computer yet: titles stay as they are (chats from Telegram or Discord get a few topic words). Set one up in Models & usage → On this computer, or pick Quick helpers.') : t('No quick model is set: titles stay as they are.');
  $('#ti-state').textContent = `${used} · ${model}`;
}
async function loadTitleSettings() {
  try {
    $('#ti-card').hidden = false;
    renderTitleSettings(await api('/chats/titles'));
  } catch {
    $('#ti-card').hidden = true; // not available (the demo)
  }
}
async function saveTitleSettings() {
  if ($('#ti-card').hidden || !titleCardOwner) return;
  renderTitleSettings(await api('/chats/titles', { method: 'PUT', body: { auto: $('#ti-auto').checked, model: $('#ti-model').value, dailyCap: Number($('#ti-cap').value) } }));
}
$('#ti-cap').addEventListener('input', () => ($('#ti-cap-out').textContent = $('#ti-cap').value));

// ---------- Phase 116 (BR2 §5.5): While she's working (Settings → You → About you) ----------
let whileBusyOwner = false;
function renderWhileBusy(v) {
  whileBusyOwner = v.owner !== false;
  $('#wb-mode').value = v.settings.whileBusy;
  $('#wb-max').value = String(v.settings.queueMax);
  $('#wb-model').value = v.settings.btw.model;
  $('#wb-cap').value = String(v.settings.btw.dailyCap);
  for (const id of ['#wb-mode', '#wb-max', '#wb-model', '#wb-cap']) $(id).disabled = !whileBusyOwner;
  $('#wb-state').textContent = t('Side questions today: {n} of {cap}', { n: v.today?.btw ?? 0, cap: v.settings.btw.dailyCap });
  setBusyDefault(v.settings.whileBusy);
}
async function loadWhileBusy() {
  try {
    $('#wb-card').hidden = false;
    renderWhileBusy(await api('/chats/while-busy'));
  } catch {
    $('#wb-card').hidden = true; // not available (the demo)
  }
}
async function saveWhileBusy() {
  if ($('#wb-card').hidden || !whileBusyOwner) return;
  renderWhileBusy(await api('/chats/while-busy', { method: 'PUT', body: { whileBusy: $('#wb-mode').value, queueMax: Number($('#wb-max').value), btwModel: $('#wb-model').value, btwCap: Number($('#wb-cap').value) } }));
}
$('#ti-all').addEventListener('click', async () => {
  $('#ti-all').disabled = true;
  $('#ti-state').textContent = t('Naming your recent chats…');
  try {
    const r = await api('/chats/titles/retitle-all', { method: 'POST', body: {} });
    $('#ti-state').textContent = r.changed === 1 ? t('1 chat has a new title.') : t('{n} chats have a new title.', { n: r.changed });
    void loadConversations();
  } catch (err) {
    $('#ti-state').textContent = err.message;
  } finally {
    $('#ti-all').disabled = !titleCardOwner;
  }
});

/** The info panel's Title part: the current title and who named it, Keep / Let her / Name it now, earlier titles. */
const TITLE_SRC = { placeholder: 'from the first message', auto: 'named by her', owner: 'your title' };
function renderConvTitle(c) {
  const box = $('#cs-title-box');
  box.hidden = Boolean(c.offRecord) || isGroup(c);
  if (box.hidden) return;
  const src = c.titleSource ?? 'placeholder';
  const never = c.titleNever && c.titleNever !== 'owner' ? c.titleNever : null;
  $('#cs-title-text').textContent = c.title;
  $('#cs-title-src').textContent = t(TITLE_SRC[src] ?? TITLE_SRC.placeholder);
  $('#cs-title-keep').hidden = src === 'owner' || Boolean(never);
  $('#cs-title-auto').hidden = src !== 'owner' || Boolean(never);
  $('#cs-title-now').hidden = src === 'owner' || Boolean(never);
  $('#cs-title-state').textContent = never ? t('This chat keeps its title (it comes from where the chat started).') : '';
  const earlier = (c.titleHistory ?? []).filter((h) => h.title !== c.title).reverse();
  $('#cs-title-earlier').hidden = !earlier.length;
  $('#cs-title-history').replaceChildren(
    ...earlier.map((h) => {
      const li = el('li', 'cs-title-row');
      const when = new Date(h.at).toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
      li.append(el('span', 'cs-title-old', h.title), el('span', 'muted small', when));
      const use = el('button', 'ghost small', t('Use this title'));
      use.type = 'button';
      use.addEventListener('click', () => void setConvTitle({ title: h.title }));
      li.append(use);
      return li;
    }),
  );
}
async function loadConvTitle(c) {
  try {
    const full = await api(`/conversations/${c.id}?limit=20`);
    if (state.conv?.id !== c.id) return;
    state.conv = { ...state.conv, titleSource: full.titleSource, titleHistory: full.titleHistory, titleNever: full.titleNever, title: full.title };
    renderConvTitle(state.conv);
  } catch {
    $('#cs-title-box').hidden = true;
  }
}
/** Applies a title change from the info panel (his title, Keep, Let her name it again). */
async function setConvTitle(body) {
  $('#cs-title-state').textContent = '';
  try {
    const conv = await api(`/conversations/${state.conv.id}`, { method: 'PATCH', body });
    applyTitle(conv.id, conv.title);
    await loadConvTitle(state.conv);
  } catch (err) {
    $('#cs-title-state').textContent = err.message;
  }
}
$('#cs-title-keep').addEventListener('click', () => void setConvTitle({ keepTitle: true }));
$('#cs-title-auto').addEventListener('click', () => void setConvTitle({ titleSource: 'auto' }));
$('#cs-title-now').addEventListener('click', async () => {
  $('#cs-title-now').disabled = true;
  $('#cs-title-state').textContent = t('Naming it…');
  try {
    const r = await api(`/conversations/${state.conv.id}/retitle`, { method: 'POST', body: {} });
    applyTitle(state.conv.id, r.title);
    await loadConvTitle(state.conv);
    const why = { same: t('The title still fits.'), cap: t("Today's titles are used up; she names it tomorrow."), 'no-model': t('No model for titles is set up.'), empty: t('Nothing to name yet.') }[String(r.skipped ?? '').split(':')[0]];
    $('#cs-title-state').textContent = r.changed ? '' : (why ?? t("She kept the title: the new one didn't pass her checks."));
  } catch (err) {
    $('#cs-title-state').textContent = err.message;
  } finally {
    $('#cs-title-now').disabled = false;
  }
});

/**
 * A title changed (her retitle, another device): only that row's text changes, in place, once per
 * frame, so the list never jumps or redraws (rows keep their order: a title isn't activity).
 */
const pendingTitles = new Map();
let titleFrame = 0;
function applyTitle(id, title) {
  if (!title) return;
  state.conversations = (state.conversations ?? []).map((x) => (x.id === id ? { ...x, title } : x));
  if (state.conv?.id === id) state.conv = { ...state.conv, title };
  pendingTitles.set(id, title);
  if (titleFrame) return;
  titleFrame = requestAnimationFrame(() => {
    titleFrame = 0;
    for (const [cid] of pendingTitles) {
      for (const row of document.querySelectorAll(`#conversations a.conv[data-id="${CSS.escape(cid)}"]`)) {
        const c = state.conversations.find((x) => x.id === cid);
        if (!c || !row.rowOpts) continue;
        const fresh = convRow(c, row.rowOpts);
        fresh.classList.add('conv-retitled');
        row.replaceWith(fresh);
      }
      if (state.conv?.id === cid) {
        $('#chat-title').textContent = pendingTitles.get(cid);
        renderConvSummary();
      }
    }
    pendingTitles.clear();
  });
}

// ---------- app install + push notifications ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  const row = document.querySelector('#install-row');
  if (row) row.hidden = false;
});
$('#install-app').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $('#install-row').hidden = true;
});

const swReady = 'serviceWorker' in navigator && window.isSecureContext ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);
navigator.serviceWorker?.addEventListener('message', (e) => {
  const id = e.data?.type === 'open' && /#c=([\w-]+)/.exec(e.data.url ?? '')?.[1];
  if (id && state.conversations.some((c) => c.id === id)) void openConversation(id);
  else if (id) void openElsewhere(id);
});

function b64uToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${br} on ${os}`;
}
async function loadPush() {
  // R4: on an iPhone, notifications need Sara opened from the Home Screen (the guide shows how).
  renderInstallGuide($('#ph-install'));
  const reg = await swReady;
  let info;
  try {
    info = await api('/push');
  } catch {
    return;
  }
  $('#push-preview').checked = info.preview;
  const supported = pushPossible({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, standalone: isStandalone(window), hasPush: Boolean(reg?.pushManager) && 'Notification' in window });
  const sub = supported ? await reg.pushManager.getSubscription() : null;
  $('#push-on').hidden = !supported || Boolean(sub);
  $('#push-off').hidden = !sub;
  $('#push-test').hidden = !info.devices.length;
  $('#push-status').textContent = !supported
    ? t('This browser can’t do notifications here (on iPhone: open {brand} from the Home Screen).')
    : Notification.permission === 'denied'
      ? t('Notifications are blocked for this site in your browser settings.')
      : `${sub ? 'On for this device. ' : ''}${info.devices.length} device${info.devices.length === 1 ? '' : 's'} signed up.`;
}
async function savePush() {
  await api('/push', { method: 'PUT', body: { preview: $('#push-preview').checked } }).catch(() => undefined);
}
$('#push-on').addEventListener('click', async () => {
  try {
    const reg = await swReady;
    if ((await Notification.requestPermission()) !== 'granted') throw new Error(t('Notifications were not allowed.'));
    const { publicKey } = await api('/push');
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
    await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), label: deviceLabel() } });
  } catch (err) {
    $('#push-status').textContent = err.message;
    return;
  }
  await loadPush();
});
$('#push-off').addEventListener('click', async () => {
  const reg = await swReady;
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => undefined);
    await sub.unsubscribe();
  }
  await loadPush();
});
$('#push-test').addEventListener('click', async () => {
  const r = await api('/push/test', { method: 'POST', body: {} });
  $('#push-status').textContent = `${t('Devices it was sent to: {n}.', { n: r.sent })}${r.failed ? ` ${t('Failed: {n}.', { n: r.failed })}` : ''}${r.removed ? ` ${t('Expired and removed: {n}.', { n: r.removed })}` : ''} ${t('(If Sara is open in front, it shows here instead.)')}`;
});

// ---------- subscriptions ----------
// Phase 46c: admin commands in the words of the system she runs on (from GET /settings → admin).
let adminHelp = null;
// L11: on Windows/Mac the hint is plain words (the server's version names PATH and variables).
const agentsHint = () => {
  const h = adminHelp?.agents ?? t('Run deploy/install-agents.sh.');
  return /PATH/.test(h) ? t('Install it on this computer, then restart {brand}.') : t(h);
};
function applyAdminHelp(h) {
  if (!h) return;
  adminHelp = h;
  for (const el of document.querySelectorAll('[data-admin]')) if (h[el.dataset.admin]) el.textContent = h[el.dataset.admin];
  for (const el of document.querySelectorAll('[data-admin-when]')) el.hidden = el.dataset.adminWhen !== 'known';
}

function renderSubs(v) {
  const g = v.chatgpt;
  $('#sub-chatgpt-status').textContent = g.signedIn ? `${g.email ? t('signed in as {email}', { email: g.email }) : t('signed in')}${g.planUsage ? '' : ` ${t('(plan use not enabled)')}`}` : '';
  $('#sub-chatgpt-go').dataset.enable = g.signedIn && !g.planUsage ? '1' : '';
  $('#sub-chatgpt-go').textContent = g.signedIn && !g.planUsage ? t('Enable ChatGPT plan use') : t('Continue with ChatGPT');
  $('#sub-chatgpt-go').hidden = g.signedIn && g.planUsage;
  $('#sub-chatgpt-out').hidden = !g.signedIn;
  const c = v.claude;
  $('#sub-claude-status').textContent = !c.installed ? t('(Claude Code is not installed on this server. {agentsHint})', { agentsHint: agentsHint() }) : c.signedIn ? t('signed in') : '';
  $('#sub-claude-out').hidden = !c.signedIn;
  $('#sub-claude-go').hidden = c.signedIn || !c.installed;
  const k = v.grok;
  $('#sub-grok-status').textContent = !k.installed ? t('(Grok is not installed on this server. {agentsHint})', { agentsHint: agentsHint() }) : k.signedIn ? t('signed in') : '';
  $('#sub-grok-go').hidden = k.signedIn;
  $('#sub-grok-out').hidden = !k.signedIn;
  // F12: Grok's own web search, only once it is signed in (the setting itself comes with /settings).
  $('#sub-grok-search-row').hidden = !k.signedIn;
  // T134: one top-bar checkbox per signed-in subscription.
  void renderQuotaChoices($('#sub-quota-list'), api, subErr);
}
async function loadSubs() {
  try {
    renderSubs(await api('/subscriptions'));
  } catch {
    /* not available */
  }
}
const subErr = (err) => {
  $('#sub-error').textContent = err.message;
  $('#sub-error').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};
/** A Finish button says it's working while the server checks the code. */
async function busyButton(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('Checking…');
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}
$('#sub-chatgpt-go').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  try {
    const { url } = await api('/subscriptions/chatgpt/start', { method: 'POST', body: { enablePlan: $('#sub-chatgpt-go').dataset.enable === '1' } });
    window.open(url, '_blank', 'noopener');
    $('#sub-chatgpt-finish').hidden = false;
    $('#sub-chatgpt-url').focus();
  } catch (err) {
    subErr(err);
  }
});
$('#sub-chatgpt-done').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  try {
    const v = await busyButton($('#sub-chatgpt-done'), () => api('/subscriptions/chatgpt/complete', { method: 'POST', body: { url: $('#sub-chatgpt-url').value } }));
    $('#sub-chatgpt-url').value = '';
    $('#sub-chatgpt-finish').hidden = true;
    renderSubs(v);
    await loadProviders();
    if (v.chatgpt.planUsage && !v.chatgpt.welcomed) {
      $('#plan-welcome').showModal();
      await api('/subscriptions/chatgpt/welcomed', { method: 'POST', body: {} });
    }
  } catch (err) {
    subErr(err);
  }
});
$('#sub-chatgpt-out').addEventListener('click', async () => {
  if (!confirm(t('Sign out of ChatGPT in {brand}?'))) return;
  const v = await api('/subscriptions/chatgpt/signout', { method: 'POST', body: {} });
  renderSubs(v);
  if (!v.revoked) $('#sub-error').textContent = t('Signed out here, but ChatGPT did not confirm it; you can also disconnect {brand} in ChatGPT Settings.');
});
$('#sub-claude-go').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  $('#sub-claude-go').disabled = true;
  try {
    const v = await api('/subscriptions/claude/login', { method: 'POST', body: {} });
    $('#sub-claude-link').href = v.login.url;
    $('#sub-claude-finish').hidden = false;
    window.open(v.login.url, '_blank', 'noopener');
    $('#sub-claude-code').focus();
  } catch (err) {
    subErr(err);
  } finally {
    $('#sub-claude-go').disabled = false;
  }
});
$('#sub-claude-done').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  $('#sub-claude-done').disabled = true;
  try {
    renderSubs(await busyButton($('#sub-claude-done'), () => api('/subscriptions/claude/code', { method: 'POST', body: { code: $('#sub-claude-code').value } })));
    $('#sub-claude-code').value = '';
    $('#sub-claude-finish').hidden = true;
    await loadProviders();
  } catch (err) {
    subErr(err);
  } finally {
    $('#sub-claude-done').disabled = false;
  }
});
$('#sub-claude-save').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  try {
    renderSubs(await api('/subscriptions/claude', { method: 'PUT', body: { token: $('#sub-claude-token').value } }));
    $('#sub-claude-token').value = '';
    await loadProviders();
  } catch (err) {
    subErr(err);
  }
});
$('#sub-claude-out').addEventListener('click', async () => renderSubs(await api('/subscriptions/claude', { method: 'DELETE' })));
$('#sub-grok-go').addEventListener('click', async () => {
  $('#sub-error').textContent = '';
  try {
    const v = await api('/subscriptions/grok/login', { method: 'POST', body: {} });
    const p = $('#sub-grok-code');
    p.hidden = false;
    p.replaceChildren(document.createTextNode(t('Open ')), Object.assign(document.createElement('a'), { href: v.login.url, target: '_blank', rel: 'noopener', textContent: 'accounts.x.ai' }), document.createTextNode(` ${t('and confirm the code')} `), el('strong', '', v.login.code), document.createTextNode(t('. Waiting…')));
    for (let i = 0; i < 180; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const st = await api('/subscriptions/grok/check', { method: 'POST', body: {} });
      if (st.grok.signedIn || st.grok.login?.state !== 'waiting') {
        renderSubs(st);
        p.textContent = st.grok.signedIn ? t('Signed in to Grok.') : t('Sign-in did not finish: {error}', { error: st.grok.login?.error ?? '' });
        if (st.grok.signedIn) await loadProviders();
        return;
      }
    }
  } catch (err) {
    subErr(err);
  }
});
// F12: Let Grok search the web itself (off by default), saved on its own.
$('#sub-grok-search').addEventListener('change', async (e) => {
  try {
    await api('/settings', { method: 'PUT', body: { grokWebSearch: e.target.checked } });
  } catch (err) {
    e.target.checked = !e.target.checked;
    subErr(err);
  }
});
// T131: the quota meters in the top bar (on by default), saved on its own.
$('#sub-quota').addEventListener('change', async (e) => {
  try {
    await api('/settings', { method: 'PUT', body: { quotaMeters: e.target.checked } });
    void quotaKick();
  } catch (err) {
    e.target.checked = !e.target.checked;
    subErr(err);
  }
});
$('#sub-grok-out').addEventListener('click', async () => renderSubs(await api('/subscriptions/grok/logout', { method: 'POST', body: {} })));

// ---------- health + backups ----------
const fmtBytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
// Phase 46: how the owner reaches her (set by the installer), with a QR code for the phone.
async function loadAccess() {
  const a = await api('/access').catch(() => null);
  $('#access-box').hidden = !a;
  if (!a) return;
  // Phase 61: the server's labels are fixed English texts, shown in the app language.
  const label = t(a.label);
  $('#access-line').textContent = a.url ? `${label} — ${a.url}` : label;
  // 3.3.0: without an installer's setting, the line below (src/reach.ts) says where other devices
  // really reach her; "the address you use now" was 127.0.0.1 on a PC, which a phone can't open.
  $('#access-row').hidden = !a.url && !a.mode;
  void reachLine($('#reach-line'));
  $('#access-warn').hidden = !a.warning;
  $('#access-warn').textContent = a.warning ? t(a.warning) : '';
  $('#access-qr').hidden = $('#access-qr-how').hidden = !a.qr;
  if (a.qr) $('#access-qr').src = a.qr;
}
let healthTech = false;
async function loadHealth() {
  void loadAccess();
  let h;
  try {
    h = await api('/status');
  } catch {
    return;
  }
  // 3.3.0: in Company mode the technical checks (sandbox, command approvals, summaries, runs) fold away.
  const plain = state.usePath === 'company' && !healthTech;
  const techHidden = plain ? h.checks.filter((c) => c.tech).length : 0;
  $('#health-checks').replaceChildren(
    ...h.checks.filter((c) => !(plain && c.tech)).map((c) => {
      const li = el('li', c.ok ? 'ok' : 'bad');
      // UX 19: model lists/changes come with their facts (items): worded in the app language.
      // Phase 61: the other details come as a template (detailKey/params) or a fixed English text.
      // A `detail` value (e.g. the sandbox's own description) is fixed English sentences: each is looked up.
      const params = c.params ? Object.fromEntries(Object.entries(c.params).map(([k, v]) => [k, k === 'detail' && typeof v === 'string' ? v.split(/(?<=[.!?])\s+/).map((x) => t(x)).join(' ') : typeof v === 'string' && /^\d+\.\d$/.test(v) ? Number(v).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : v])) : undefined;
      const detail = Array.isArray(c.items) && c.items.length ? c.items.map(modelNoticeText).join(' ') : c.detailKey ? t(c.detailKey, params) : t(c.detail);
      const line = document.createTextNode(` ${detail}`);
      const name = el('strong', '', t(c.name));
      name.dataset.raw = '';
      const box = el('span', '');
      box.dataset.raw = '';
      box.append(line);
      li.append(el('span', 'mark', c.ok ? '✓' : '!'), name, box);
      return li;
    }),
  );
  if (techHidden) {
    const more = el('li', 'muted small health-tech');
    const show = el('button', 'linkish small', t('Show technical checks ({n})', { n: techHidden }));
    show.type = 'button';
    show.addEventListener('click', () => {
      healthTech = true;
      void loadHealth();
    });
    more.append(show);
    $('#health-checks').append(more);
  }
  const up = h.uptimeSeconds > 86400 ? `${Math.floor(h.uptimeSeconds / 86400)} d` : h.uptimeSeconds > 3600 ? `${Math.floor(h.uptimeSeconds / 3600)} h` : `${Math.floor(h.uptimeSeconds / 60)} min`;
  void loadHealthHistory();
  void loadProblems();
  void loadRuns();
  void loadLogLevel();
  $('#health-info').textContent = `Sara ${h.version}${h.revision ? ` (${h.revision})` : ''} · Node ${h.node} · ${t('up {time}', { time: up })} · ${t('database {size}', { size: fmtBytes(h.data.databaseBytes) })} · ${h.pushDevices === 1 ? t('1 notification device') : t('{n} notification devices', { n: h.pushDevices })}`;
}
// ---------- Phase 30: health history and recent problems ----------
/** A small bar chart (inline SVG, theme colours). values: numbers or null (no data). */
function miniChart(title, values, labels, { fmt = (v) => String(v), max, bad } = {}) {
  const box = el('figure', 'hh-chart');
  const W = 300;
  const H = 54;
  const top = Math.max(max ?? 0, ...values.map((v) => v ?? 0)) || 1;
  const bw = W / Math.max(1, values.length);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  const known = values.filter((v) => v !== null);
  svg.setAttribute('aria-label', `${title}: ${known.length ? t('latest {value}', { value: fmt(known.at(-1)) }) : t('no data yet')}`);
  values.forEach((v, i) => {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const h = v === null ? 2 : Math.max(2, (v / top) * (H - 4));
    r.setAttribute('x', String(i * bw + 0.5));
    r.setAttribute('y', String(H - h));
    r.setAttribute('width', String(Math.max(1, bw - 1)));
    r.setAttribute('height', String(h));
    r.setAttribute('class', v === null ? 'none' : bad?.(v) ? 'bad' : 'ok');
    const tip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    tip.textContent = `${labels[i]}: ${v === null ? t('no data') : fmt(v)}`;
    r.append(tip);
    svg.append(r);
  });
  const cap = el('figcaption', '', title);
  const axis = el('div', 'hh-axis');
  axis.append(el('span', '', labels[0] ?? ''), el('span', '', t('now')));
  box.append(cap, svg, axis);
  return box;
}
async function loadHealthHistory() {
  const range = $('#hh-range').value;
  let d;
  try {
    d = await api(range === '24h' ? '/health/history' : `/health/history?days=${range === '7d' ? 7 : 30}`);
  } catch {
    return;
  }
  const hourly = range === '24h';
  const labels = d.buckets.map((b) => (hourly ? new Date(b.t).toLocaleTimeString([], { hour: 'numeric' }) : new Date(b.t).toLocaleDateString([], { month: 'short', day: 'numeric' })));
  const known = d.buckets.filter((b) => b.up !== null);
  $('#hh-up').textContent = known.length ? `${t('Running')} ${(d.up * 100).toFixed(d.up < 1 ? 1 : 0)}% ${t('of the time')}` : t('The history starts now; check back in an hour.');
  $('#hh-charts').replaceChildren(
    miniChart(t('Running'), d.buckets.map((b) => (b.up === null ? null : Math.round(b.up * 100))), labels, { fmt: (v) => `${v}%`, max: 100, bad: (v) => v < 99 }),
    miniChart(t('Time until her reply starts'), d.buckets.map((b) => b.replyMs), labels, { fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`), bad: (v) => v > 15000 }),
    miniChart(t('Problems logged'), d.buckets.map((b) => (b.up === null ? null : b.problems)), labels, { bad: (v) => v > 0 }),
  );
}
$('#hh-range').addEventListener('change', loadHealthHistory);
// ---------- Phase 78: run history (retention, size, delete) ----------
async function loadRuns() {
  let r;
  try {
    r = await api('/runs/settings');
  } catch {
    return;
  }
  $('#runs-keep').value = String(r.keepDays);
  $('#runs-keep').dataset.loaded = '1';
  $('#runs-stats').textContent = t('Runs: {n}, {mb} MB', { n: r.stats.runs.toLocaleString(locale()), mb: r.stats.mb.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: r.stats.mb < 0.1 ? 2 : 1 }) });
}
// Settings → Privacy & system: the log level (owner only; SARA_LOG_LEVEL on the server wins).
function showLogLevel(r) {
  $('#log-level').value = r.saved ?? r.level;
  $('#log-level').dataset.loaded = '1';
  $('#log-level-env').hidden = !r.env;
  $('#log-level-env').textContent = r.env ? t('SARA_LOG_LEVEL={level} is set on the server and wins until it is removed.', { level: r.env }) : '';
}
async function loadLogLevel() {
  const r = await api('/logs/level').catch(() => null);
  if (r) showLogLevel(r);
}
async function saveLogLevel() {
  if (!$('#log-level').dataset.loaded) return;
  showLogLevel(await api('/logs/level', { method: 'PUT', body: { level: $('#log-level').value } }));
}
async function saveRuns() {
  // Only a value read from the server is sent back (never the list's first choice by accident).
  if (!$('#runs-keep').dataset.loaded) return;
  await api('/runs/settings', { method: 'PUT', body: { keepDays: Number($('#runs-keep').value) } });
  void loadRuns();
}
// ---------- Phase 80: "Try commands in a sandbox first" (Settings → Projects & building → Code safety checks) ----------
async function loadSandboxGate(recheck = false) {
  let r;
  try {
    r = await api(`/sandbox${recheck ? '?recheck=1' : ''}`);
  } catch {
    $('#sbx-form').hidden = true;
    return;
  }
  $('#sbx-form').hidden = false;
  $('#sbx-mode').value = r.mode;
  $('#sbx-network').checked = r.network;
  const fill = (sel, values, cur, word) => {
    sel.replaceChildren(...values.map((v) => new Option(word(v), String(v))));
    sel.value = String(cur);
  };
  fill($('#sbx-size'), r.choices.maxMB, r.maxMB, (v) => (v >= 1000 ? `${v / 1000} GB` : `${v} MB`));
  fill($('#sbx-time'), r.choices.timeLimitS, r.timeLimitS, (v) => (v >= 120 ? t('{n} minutes', { n: v / 60 }) : v === 1 ? t('1 second') : t('{n} seconds', { n: v })));
  const iso = r.isolation;
  const found = iso.found ? [iso.found.docker ? (iso.found.dockerImage ? t('Docker found') : t('Docker found, but its image isn\'t downloaded')) : t('no Docker'), iso.found.wsl ? (iso.found.wslBwrap ? t('WSL2 found') : t('WSL2 found, without bubblewrap')) : t('no WSL2')].join(' · ') : '';
  const line = $('#sbx-isolation');
  const how = {
    bwrap: () => t('bubblewrap: only the copy is writable; no network unless you allow it.'),
    seatbelt: () => t('the macOS sandbox: only the copy is writable; no network unless you allow it.'),
    docker: () => t('Docker: only the copy is mounted; no network unless you allow it.'),
    wsl: () => t('WSL2 with bubblewrap: only the copy is writable; no network unless you allow it.'),
    copy: () => t('commands run in a copy, but could still reach other files here. Writes outside the copy are watched and flagged, and nothing is applied until you choose.'),
  }[iso.driver] ?? (() => '');
  line.replaceChildren(el('strong', '', iso.isolated ? t('On this computer: isolated') : t('On this computer: not isolated')), document.createTextNode(` — ${how()}${found ? ` (${found})` : ''}`));
  // Phase 114 (PL1c, S12): not isolated is a warning callout (the Plugins page's tinted card with the warn icon), not orange body text.
  if (!iso.isolated) line.prepend(icon('warn', 'callout-ic') ?? '');
  line.classList.toggle('callout-warn', !iso.isolated);
  line.classList.toggle('sbx-warn', !iso.isolated);
  $('#sbx-form').dataset.loaded = '1';
}
async function saveSandboxGate() {
  // Only values read from the server go back (never a list's first choice by accident).
  if (!$('#sbx-form').dataset.loaded) return;
  await api('/sandbox', { method: 'PUT', body: { mode: $('#sbx-mode').value, network: $('#sbx-network').checked, maxMB: Number($('#sbx-size').value), timeLimitS: Number($('#sbx-time').value) } });
}
$('#sbx-recheck').addEventListener('click', () => void loadSandboxGate(true));
// ---------- Phase 81: the security pass (Settings → Projects & building → Code safety checks) ----------
async function loadSecPass() {
  let r;
  try {
    r = await api('/security-pass');
  } catch {
    $('#sec-form').hidden = true;
    return;
  }
  $('#sec-form').hidden = false;
  $('#sec-mode').value = r.mode;
  $('#sec-reviewer').checked = r.reviewer;
  $('#sec-advisories').checked = r.advisories;
  $('#sec-tests').checked = r.runTests;
  $('#sec-budget').replaceChildren(...r.choices.budgetTokens.map((v) => new Option(t('{n} tokens', { n: v.toLocaleString(locale()) }), String(v))));
  $('#sec-budget').value = String(r.budgetTokens);
  const notes = [r.reviewModel ? t('Reviewing model: set in Which model does what.') : t('Reviewing model: not set, so the Coding model does the second look.')];
  if (r.privateLocal) notes.push(t('Private local mode is on: dependencies are not checked online.'));
  $('#sec-status').textContent = notes.join(' ');
  $('#sec-form').dataset.loaded = '1';
}
async function saveSecPass() {
  if (!$('#sec-form').dataset.loaded) return;
  await api('/security-pass', { method: 'PUT', body: { mode: $('#sec-mode').value, reviewer: $('#sec-reviewer').checked, advisories: $('#sec-advisories').checked, budgetTokens: Number($('#sec-budget').value), runTests: $('#sec-tests').checked } });
}
// ---------- Phase 82: the threat model after coding turns (Settings → Projects & building → Code safety checks) ----------
async function loadThreatModel() {
  let r;
  try {
    r = await api('/threat-model');
  } catch {
    $('#thr-form').hidden = true;
    return;
  }
  $('#thr-form').hidden = false;
  $('#thr-mode').value = r.mode;
  $('#thr-mode').dataset.loaded = '1';
}
async function saveThreatModel() {
  if (!$('#thr-mode').dataset.loaded) return;
  await api('/threat-model', { method: 'PUT', body: { mode: $('#thr-mode').value } });
}
// ---------- Phase 86: red-team mode (Settings → Projects & building → Code safety checks) ----------
async function loadRedTeam() {
  let r;
  try {
    r = await api('/redteam');
  } catch {
    $('#rt-form').hidden = true;
    return;
  }
  $('#rt-form').hidden = false;
  $('#rt-ship').value = r.ship;
  $('#rt-scripts').replaceChildren(...r.choices.scripts.map((v) => new Option(v ? t('Up to {n}', { n: v }) : t('None'), String(v))));
  $('#rt-scripts').value = String(r.scripts);
  $('#rt-budget').replaceChildren(...r.choices.budgetTokens.map((v) => new Option(t('{n} tokens', { n: v.toLocaleString(locale()) }), String(v))));
  $('#rt-budget').value = String(r.budgetTokens);
  $('#rt-minutes').replaceChildren(...r.choices.minutes.map((v) => new Option(v === 1 ? t('1 minute') : t('{n} minutes', { n: v }), String(v))));
  $('#rt-minutes').value = String(r.minutes);
  const notes = [r.isolation?.isolated ? t('Runs isolated here ({how}).', { how: r.isolation.label }) : t('No OS sandbox here: runs in a copy, and probe scripts wait for your OK.')];
  notes.push(r.reviewModel ? t('Reviewing model: set in Which model does what.') : t('Reviewing model: not set, so the Coding model does the second look.'));
  $('#rt-status').textContent = notes.join(' ');
  $('#rt-form').dataset.loaded = '1';
}
async function saveRedTeam() {
  if (!$('#rt-form').dataset.loaded) return;
  await api('/redteam', { method: 'PUT', body: { ship: $('#rt-ship').value, scripts: Number($('#rt-scripts').value), budgetTokens: Number($('#rt-budget').value), minutes: Number($('#rt-minutes').value) } });
}
/** The packages live advisories would send (shown before they are switched on). */
async function loadSecPassPreview() {
  const r = await api('/security-pass?preview=1');
  const list = r.preview ?? [];
  $('#sec-preview-count').textContent = list.length ? t('Packages that would be sent: {n}', { n: list.length }) : t('No lockfiles in your projects yet: nothing would be sent now.');
  $('#sec-preview-list').replaceChildren(
    ...list.slice(0, 300).map((p) => {
      const li = el('li', 'small');
      li.dataset.raw = '';
      li.textContent = `${p.name} ${p.version} · ${p.ecosystem} · ${p.workspace}/${p.file}`;
      return li;
    }),
  );
  return list;
}
$('#sec-preview').addEventListener('toggle', () => {
  if ($('#sec-preview').open) void loadSecPassPreview().catch(() => {});
});
$('#sec-advisories').addEventListener('change', async (e) => {
  if (!e.isTrusted) return;
  if (e.target.checked) {
    // §7 #2: the package list is shown before anything is sent.
    let list = [];
    try {
      list = await loadSecPassPreview();
    } catch {
      /* shown empty */
    }
    $('#sec-preview').open = true;
    if (!confirm(t('From now on, the package names and versions in your projects\' lockfiles ({n} now) are sent to OSV.dev to look for known vulnerabilities. Never from private conversations or private local mode. Switch it on?', { n: list.length }))) {
      e.target.checked = false;
      return;
    }
  }
  markSettingsArea('pj-safety');
  markDirty($('#settings'));
});
$('#sec-open').addEventListener('click', () => {
  $('#settings').close();
  void openFindings();
});
// ---------- Phase 79: per-reply budgets (Settings → Models & usage → Usage and costs → Budgets) ----------
const BUDGET_KINDS = ['coding', 'chat'];
const BUDGET_LINES = ['tokens', 'steps', 'usd', 'minutes'];
async function loadBudgets() {
  let r;
  try {
    r = await api('/budgets');
  } catch {
    return;
  }
  for (const k of BUDGET_KINDS) {
    $(`#bud-${k}-on`).checked = r[k].on;
    for (const line of BUDGET_LINES) fillBudgetSelect($(`#bud-${k}-${line}`), line, r.choices[line], r[k][line]);
  }
  $('#bud-quick').checked = r.quick;
  $('#bud-on-limit').value = r.onLimit;
  // T110 (G2): longer coding replies on models with no per-use cost; an existing install sees one offer line.
  const long = r.long ?? { on: false, tokens: 1_000_000, steps: 120, offer: false };
  $('#bud-long-on').checked = long.on;
  fillBudgetSelect($('#bud-long-tokens'), 'tokens', r.choices.tokens, long.tokens);
  fillBudgetSelect($('#bud-long-steps'), 'steps', r.choices.steps, long.steps);
  $('#bud-long-offer').hidden = !long.offer;
  budLongWas = JSON.stringify(budLongNow());
  $('#bud-quick-note').textContent = [r.quickSet ? t('Uses your quick model from Which model does what.') : t('No quick model is set (Models & usage → Which model does what), so this step is skipped.'), long.on ? t('Not in coding chats while longer coding replies are on.') : ''].filter(Boolean).join(' ');
  $('#ab-budgets-form').dataset.loaded = '1';
  budgetLinesShown();
  void loadLearnBudget();
}
/** A switched-off kind greys out its pick-lists. */
function budgetLinesShown() {
  for (const k of BUDGET_KINDS) for (const line of BUDGET_LINES) $(`#bud-${k}-${line}`).disabled = !$(`#bud-${k}-on`).checked;
  for (const line of ['tokens', 'steps']) $(`#bud-long-${line}`).disabled = !$('#bud-long-on').checked;
}
$('#bud-long-on').addEventListener('change', budgetLinesShown);
/** The long-run controls as the page shows them (sent only when changed, so the offer line stays until answered). */
let budLongWas = '';
const budLongNow = () => ({ on: $('#bud-long-on').checked, tokens: Number($('#bud-long-tokens').value), steps: Number($('#bud-long-steps').value) });
/** T110 (G2): the offer line's two answers are saved at once (Use them turns it on; Not now hides the line for good). */
async function answerLongOffer(on) {
  try {
    await api('/budgets', { method: 'PUT', body: { long: on ? { on: true } : { offer: false } } });
  } catch (err) {
    return append(bubble('error', err.message));
  }
  await loadBudgets();
}
$('#bud-long-use').addEventListener('click', () => void answerLongOffer(true));
$('#bud-long-later').addEventListener('click', () => void answerLongOffer(false));
for (const k of BUDGET_KINDS) $(`#bud-${k}-on`).addEventListener('change', budgetLinesShown);
async function saveBudgets() {
  // Only values read from the server go back (never a list's first choice by accident).
  if (!$('#ab-budgets-form').dataset.loaded) return;
  const kind = (k) => ({ on: $(`#bud-${k}-on`).checked, ...Object.fromEntries(BUDGET_LINES.map((line) => [line, Number($(`#bud-${k}-${line}`).value)])) });
  await api('/budgets', { method: 'PUT', body: { coding: kind('coding'), chat: kind('chat'), quick: $('#bud-quick').checked, onLimit: $('#bud-on-limit').value, ...(JSON.stringify(budLongNow()) !== budLongWas ? { long: budLongNow() } : {}) } });
}
$('#runs-delete').addEventListener('click', async () => {
  if (!confirm(t('Delete the whole run history? Chats, memories and files stay.'))) return;
  try {
    await api('/runs', { method: 'DELETE' });
  } catch (err) {
    $('#runs-stats').textContent = err.message;
    return;
  }
  void loadRuns();
});
$('#export-runs').addEventListener('change', () => ($('#export-link').href = $('#export-runs').checked ? '/api/export?runs=1' : '/api/export'));
/** "Error: X\n    at f (file:///…)" → "X". */
function oneLineProblem(msg) {
  const first = String(msg ?? '').split('\n')[0].replace(/\s+at\s+(?:async\s+)?[\w.$<>]+\s+\((?:file|node):.*$/, '').replace(/^(?:Uncaught\s+)?(?:\w*Error):\s*/, '');
  return first.length > 300 ? `${first.slice(0, 299)}…` : first;
}
async function loadProblems() {
  const d = await api('/logs?problems=1').catch(() => ({ lines: [] }));
  $('#log-problems').replaceChildren(
    ...(d.lines.length
      ? d.lines.slice(0, 12).map((l) => {
          const li = el('li', l.level);
          // M7: one line per problem; the program's stack stays in the log file (Download the log).
          li.append(el('time', 'muted small', new Date(l.t).toLocaleString()), document.createTextNode(` ${oneLineProblem(l.msg)}`));
          return li;
        })
      : [el('li', 'muted small', t('None. All quiet.'))]),
  );
}

function renderBackups(d) {
  $('#bk-auto').checked = d.auto;
  $('#bk-keep').value = d.keep;
  $('#bk-list').replaceChildren(
    ...d.backups.slice(0, 10).map((b) => {
      const li = el('li');
      const a = el('a', '', b.name);
      a.href = `/api/backups/${encodeURIComponent(b.name)}`;
      a.download = b.name;
      li.append(a, document.createTextNode(` · ${fmtBytes(b.size)} `), btn(t('Delete'), async () => {
        if (!confirm(t('Delete {name}?', { name: b.name }))) return;
        renderBackups(await api(`/backups/${encodeURIComponent(b.name)}`, { method: 'DELETE' }));
      }));
      return li;
    }),
  );
  if (!d.backups.length) $('#bk-list').append(emptyState({ tag: 'li', icon: 'archive', text: t('No backups yet.'), why: t('She makes one every night by herself.'), action: { label: t('Back up now'), run: () => $('#bk-now').click() } }));
}
// U5.31: Backups → Test restores (web/restore-test.js).
const restoreTest = createRestoreTest({ api });
async function loadBackups() {
  void restoreTest.load();
  void import('./carry.js').then((m) => (m.initCarry(api), m.loadCarry(api))).catch(() => undefined); // W5.3 (web/carry.js)
  try {
    renderBackups(await api('/backups'));
  } catch {
    /* not available */
  }
}
async function saveBackups() {
  renderBackups(await api('/backups', { method: 'PUT', body: { auto: $('#bk-auto').checked, keep: Number($('#bk-keep').value) || 7 } }));
}
$('#bk-now').addEventListener('click', async () => {
  $('#bk-status').textContent = t('Backing up…');
  try {
    const r = await api('/backups', { method: 'POST', body: {} });
    $('#bk-status').textContent = r.files === 1 ? t('Done: {name} (1 file).', { name: r.name }) : t('Done: {name} ({files} files).', { name: r.name, files: r.files });
    renderBackups({ auto: $('#bk-auto').checked, keep: Number($('#bk-keep').value), backups: r.backups });
    void loadHealth();
  } catch (err) {
    $('#bk-status').textContent = err.message;
  }
});

// ---------- background jobs (Phase 13) ----------
/** A finished job's result in the conversation (first line = what happened; rest = details). */
/** Phase 52: "Continue with more budget" (the same budget again; the server says if it can't). */
function restartReviewButton(id) {
  const b = el('button', 'small', t('Review restart'));
  b.type = 'button';
  b.addEventListener('click', () => void recovery.reviewJob(id, b));
  return b;
}

function continueButton(path, after) {
  const b = el('button', 'small continue-budget', t('Continue with more budget'));
  b.type = 'button';
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(path, { method: 'POST', body: {} });
      b.textContent = t('Continuing ✓');
      after?.();
    } catch (err) {
      b.textContent = err.message;
    }
  });
  return b;
}

function jobCard(text, status, meta) {
  const [first, ...rest] = text.split('\n');
  // Phase 61: the server sends the first line as a template (meta.key/params) for the app language.
  const head = meta?.key ? serverText(meta, first) : first;
  return toolBlock({ name: 'job', summary: head, status: status === 'ok' ? 'ok' : status === 'stopped' || status === 'budget' ? 'denied' : 'error', output: rest.join('\n') });
}

const jobElapsed = (j) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(j.startedAt)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function renderJobs() {
  const strip = $('#jobs-strip');
  const mine = [...(state.jobs?.values() ?? [])].filter((j) => j.conversationId === state.currentId);
  // T212: the GPU queue's running and waiting jobs (every chat), each with Cancel.
  const gpuRows = gpuQueueStripRows();
  strip.hidden = !mine.length && !gpuRows.length;
  strip.replaceChildren(
    ...mine.map((j) => {
      const row = el('div', 'job-row');
      const last = j.tail.trim().split('\n').at(-1) ?? '';
      const label = el('span', 'job-label', `${t('Job #{id}', { id: j.id })} · ${j.label}${j.keep ? ` · ${t('keeps running')}` : ''}`);
      const jobIcon = icon('job');
      if (jobIcon) label.prepend(jobIcon);
      label.dataset.raw = '';
      const line = el('span', 'job-last muted small', last.slice(0, 160));
      line.dataset.raw = '';
      const stop = el('button', 'ghost small', t('Stop'));
      stop.type = 'button';
      stop.addEventListener('click', () => api(`/jobs/${j.id}/stop`, { method: 'POST', body: {} }));
      row.append(label, el('span', 'job-time muted small', jobElapsed(j)), line, stop);
      return row;
    }),
    ...gpuRows,
  );
  panelJobs([...(state.jobs?.values() ?? [])]);
  clearInterval(state.jobTimer);
  if (mine.length) state.jobTimer = setInterval(() => document.querySelectorAll('#jobs-strip .job-time').forEach((t, i) => (t.textContent = jobElapsed(mine[i]))), 1000);
}

async function loadJobs() {
  const list = await api(`/jobs?conversation=${encodeURIComponent(state.currentId ?? '')}`).catch(() => []);
  state.jobs ??= new Map();
  for (const j of list) if (j.status === 'running') state.jobs.set(j.id, j);
  renderJobs();
}

// ---------- the phone apps (Android: Phase 14, iPhone: Phase 17) ----------
// Store rules (Phase 19): adult mode is a web-browser setting, so the apps don't show it.
if (/\bSaraPhone\/\d/.test(navigator.userAgent)) document.body.classList.add('in-app');
installPhoneSave(); // U2.9: <a download> in the Android app goes to its bridge
// Inside the phone app, notifications come from the app itself, and it can place the widget.
if (window.SaraPhone) {
  const ios = window.SaraPhone.platform === 'ios';
  $('#phone-app').hidden = false;
  $('#push-web').hidden = true;
  if (ios) $('#phone-app-note').textContent = t('Her messages arrive here as notifications right away (once Apple notifications are set up on the server, below).');
  $('#phone-widget').addEventListener('click', () => {
    if (!window.SaraPhone.addWidget())
      alert(ios ? t('Touch and hold an empty spot on your Home Screen, tap Edit → Add Widget, and choose {brand}. For the Lock Screen: touch and hold it, tap Customize → Lock Screen → add a widget.') : t('Long-press an empty spot on your home screen, choose Widgets, and drag hers out.'));
  });
  $('#phone-server').addEventListener('click', () => (nativeServersApi() ? openServers() : window.SaraPhone.changeServer()));
}
// Shared to her from another app (Phase 18): text and photos land in the message box, ready to send.
window.saraShare = async ({ text = '', images = [] } = {}) => {
  if (text) {
    const box = $('#input');
    box.value = box.value ? `${box.value}\n${text}` : text;
    box.dispatchEvent(new Event('input'));
  }
  // Decoded here: the page's security policy doesn't allow fetch() on data: URLs.
  const toBlob = (d) => {
    const [head, b64] = d.split(',');
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return new Blob([bytes], { type: /data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg' });
  };
  if (images.length) await addPhotos(images.map(toBlob));
  $('#input').focus();
};
// Phone app settings kept on the phone (Phase 18): instant notifications (Android), hide text on
// the lock screen, lock the app with Face ID / fingerprint.
if (window.SaraPhone?.getPref) {
  const ios = window.SaraPhone.platform === 'ios';
  $('#phone-prefs').hidden = false;
  $('#phone-instant-row').hidden = ios;
  $('#phone-private-row').hidden = ios;
  $('#phone-private-ios').hidden = !ios;
  $('#phone-lock-label').textContent = ios ? t('Lock the app with Face ID (or your passcode)') : t('Lock the app with your fingerprint, face or screen lock');
  for (const [id, pref] of [['#phone-instant', 'instant'], ['#phone-private', 'lockPrivate'], ['#phone-lock', 'appLock']]) {
    $(id).checked = String(window.SaraPhone.getPref(pref)) === 'true';
    $(id).addEventListener('change', () => {
      const ok = window.SaraPhone.setPref(pref, $(id).checked);
      if (ok === false) $(id).checked = !$(id).checked;
      else saved($('#settings'));
    });
  }
  // Phase 29: place reminders (location stays on the phone; the server only hears "arrived at …").
  if (window.SaraPhone.placesStatus) {
    $('#phone-places-row').hidden = false;
    const showPlaces = () => {
      const st = window.SaraPhone.placesStatus();
      $('#phone-places').checked = st !== 'off';
      const note = $('#phone-places-note');
      note.replaceChildren();
      if (st === 'off') note.textContent = t('Your location stays on this phone. {brand} only tells your server "arrived at Store" or "left Work".');
      else if (st === 'on') note.textContent = t('On. Your location stays on this phone.');
      else {
        note.append(`${st === 'need-location' ? t('Sara needs location permission.') : t('For reminders when the app is closed, choose "Allow all the time".')} `, btn(t('Fix'), () => window.SaraPhone.fixPlacePermissions()));
      }
    };
    showPlaces();
    $('#phone-places').addEventListener('change', () => {
      window.SaraPhone.setPref('places', $('#phone-places').checked);
      setTimeout(showPlaces, 300);
    });
    window.saraPlacesChanged = showPlaces;
    document.addEventListener('visibilitychange', () => !document.hidden && showPlaces());
  }
}

// Opening /#c=<id> while Sara is already open (a notification or widget tap in the phone app).
window.addEventListener('hashchange', () => {
  const id = /#c=([\w-]+)/.exec(location.hash)?.[1];
  if (!id) return;
  history.replaceState(null, '', '/');
  if (state.conversations.some((c) => c.id === id)) void openConversation(id);
  // W4.3: a chat made a moment ago (Talk practice) is not in the list yet: reload it first.
  else void loadConversations().catch(() => {}).then(() => (state.conversations.some((c) => c.id === id) ? openConversation(id) : openElsewhere(id)));
});

// ---------- iPhone app notifications through Apple (Phase 17) ----------
async function loadApns() {
  const info = await api('/push').catch(() => null);
  const a = info?.apns;
  if (!a) return void ($('#apns-box').hidden = true);
  $('#apns-state').textContent = a.keySet ? t('Set up (key {keyId}, app {bundleId}).', { keyId: a.keyId, bundleId: a.bundleId }) : t('Not set up: the iPhone app can’t get notifications yet.');
  // iPhones that signed up for notifications, each removable.
  $('#apns-devices').replaceChildren(
    ...a.devices.map((d) => {
      const row = el('div', 'item small', `${d.label}${d.sandbox ? ` ${t('(test build)')}` : ''} · ${t('since {date}', { date: new Date(d.createdAt).toLocaleDateString() })}${d.lastOkAt ? '' : ` · ${t('nothing delivered yet')}`}`);
      const x = el('button', 'ghost small', t('Remove'));
      x.type = 'button';
      x.addEventListener('click', async () => {
        await api('/push/apns/remove', { method: 'POST', body: { id: d.id } });
        await loadApns();
      });
      row.append(x);
      return row;
    }),
  );
  $('#apns-remove').hidden = !a.keySet;
  if (a.bundleId) $('#apns-bundle').value = a.bundleId;
}
$('#apns-save').addEventListener('click', async () => {
  try {
    await api('/push/apns', { method: 'PUT', body: { keyId: $('#apns-keyid').value, teamId: $('#apns-team').value, bundleId: $('#apns-bundle').value, p8: $('#apns-p8').value } });
  } catch (err) {
    return alert(err.message);
  }
  $('#apns-p8').value = '';
  await loadApns();
  saved($('#settings'), t('Apple notifications set up ✓'));
});
$('#apns-p8-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  $('#apns-p8').value = await f.text();
  const kid = /AuthKey_([A-Z0-9]{10})\.p8$/i.exec(f.name)?.[1];
  if (kid && !$('#apns-keyid').value) $('#apns-keyid').value = kid.toUpperCase();
});
$('#apns-remove').addEventListener('click', async () => {
  if (!confirm(t('Remove the Apple notification key? The iPhone app stops getting notifications.'))) return;
  await api('/push/apns', { method: 'PUT', body: {} });
  await loadApns();
});

// ---------- Google: Gmail + Calendar (Phase 14) ----------
const gRedirect = () => `${location.origin}/api/google/callback`;
// HANDSFREE 3b: "Let her set it up for me": a new chat that starts the guided errand hands-free.
$('#g-auto')?.addEventListener('click', async () => {
  const st = $('#settings');
  if (st?.open) st.close();
  await newConversation();
  await send(t('Set up Google sign-in for me in your browser, just do it. Use pc_google_setup. My redirect address is {url}', { url: gRedirect() }));
});
async function loadGoogle() {
  const g = await api('/google').catch(() => null);
  if (!g) return;
  $('#g-redirect').textContent = gRedirect();
  // MAILMULTI: each account's row has Remove; the old one-account sign-out stays only without the list.
  $('#g-connected').hidden = !g.connected || Array.isArray(g.accounts);
  // Signed in before organizing existed: one more permission (gmail.modify) is needed.
  $('#g-organize').hidden = !(g.connected && g.gmail && !g.canOrganize);
  $('#g-connect').disabled = !g.configured;
  $('#g-connect').textContent = g.connected ? t('Add another Google account') : t('Sign in with Google');
  $('#g-forget').hidden = !g.configured;
  $('#g-client-id').value = g.clientId ?? '';
  $('#g-client-secret').placeholder = g.configured ? t('saved (leave empty to keep)') : 'GOCSPX-…';
  const parts = g.gmail && g.calendar ? t('Gmail and Calendar') : g.gmail ? 'Gmail' : g.calendar ? t('Calendar') : '';
  $('#g-status').textContent = (g.accounts?.length ?? 0) > 1
    ? t('{n} Google accounts are signed in through your Google app. Each one is listed above.', { n: g.accounts.length })
    : g.connected
    ? `${g.email ? t('Connected as {email}: {what}.', { email: g.email, what: parts || t('nothing allowed') }) : t('Connected: {what}.', { what: parts || t('nothing allowed') })} ${t('She can read; drafting, sending and adding events ask you first.')}${!g.gmail || !g.calendar ? ` ${t('(Sign in again and leave all boxes ticked to allow both.)')}` : ''}`
    : g.configured
      ? t('Your Google app is saved. Press "Sign in with Google" (step 7).')
      : t('Not set up.');
  // SETTINGS3: the steps are the page until Google is connected (open once; the person's toggle wins after).
  if (!$('#g-setup').dataset.shown) {
    $('#g-setup').dataset.shown = '1';
    $('#g-setup').open = !g.connected;
  }
}
$('#g-copy').addEventListener('click', () => navigator.clipboard?.writeText(gRedirect()));
$('#g-save').addEventListener('click', async () => {
  const clientId = $('#g-client-id').value.trim();
  const clientSecret = $('#g-client-secret').value.trim();
  try {
    if (!clientSecret) throw new Error(t('Paste the Client secret too.'));
    await api('/google/client', { method: 'PUT', body: { clientId, clientSecret } });
    $('#g-client-secret').value = '';
  } catch (err) {
    $('#g-status').textContent = err.message;
    return;
  }
  loadGoogle();
});
$('#g-connect').addEventListener('click', async () => {
  try {
    // MAILMULTI: once one is signed in, this button adds another (never re-signs the first by surprise).
    const g = await api('/google').catch(() => null);
    const { url } = await api('/google/connect', { method: 'POST', body: g?.connected ? { add: true } : {} });
    location.href = url;
  } catch (err) {
    $('#g-status').textContent = err.message;
  }
});
$('#g-reconnect').addEventListener('click', async () => {
  try {
    const { url } = await api('/google/connect', { method: 'POST', body: { id: 'google' } });
    location.href = url;
  } catch (err) {
    $('#g-status').textContent = err.message;
  }
});
$('#g-disconnect').addEventListener('click', async () => {
  await api('/google', { method: 'DELETE' });
  loadGoogle();
});
$('#g-forget').addEventListener('click', async () => {
  if (!confirm(t('Remove your Google app details from {brand}? (You can add them again.)'))) return;
  await api('/google/client', { method: 'DELETE' });
  loadGoogle();
});
// M1: coming back from Microsoft's sign-in page: Settings → Email and calendar says how it went.
if (/^#microsoft=\w+/.test(location.hash)) setTimeout(() => void openSettings('ab-mail'), 300);
globalThis.openSettingsPage = (page) => void openSettings(page);
// Coming back from Google's sign-in page.
{
  const m = /^#google=(\w+)/.exec(location.hash);
  if (m) {
    history.replaceState(null, '', location.pathname);
    const msg = { added: t('Another Google account was added next to the others. Settings → Email and calendar lists them all.'), connected: t('Google is connected. Try: "what\'s on my calendar tomorrow?"'), refused: t('Google sign-in was cancelled.'), failed: t("Google sign-in didn't work. Check the steps in Settings → Skills & tools → Gmail and Calendar and try again.") }[m[1]];
    if (msg) setTimeout(() => alert(msg), 600);
    // MAILMULTI: an added account shows in the one list right away.
    if (m[1] === 'added') setTimeout(() => void openSettings('ab-mail'), 300);
  }
}

// ---------- Home Assistant (Phase 29) ----------
async function loadHome() {
  const h = await api('/home').catch(() => ({ url: '', hasToken: false }));
  $('#ha-url').value = h.url ?? '';
  $('#ha-token').value = '';
  $('#ha-token').placeholder = h.hasToken ? 'saved (leave empty to keep)' : 'not set';
  $('#ha-clear').hidden = !h.url && !h.hasToken;
  $('#ha-status').textContent = !h.url || !h.hasToken ? t('Not connected.') : h.ok ? `${t('Connected: {what}.', { what: h.name || t('your home') })}${h.version ? ` (Home Assistant ${h.version})` : ''}` : (h.error ?? t('Saved, but it did not answer.'));
  // Phase 72: presence (its pickers come from Home Assistant).
  if (!isMember()) void loadPresence();
  if (!isMember()) void loadHomeVoice();
}
wireHomeVoice({ t, api, $ });
$('#ha-save').addEventListener('click', async () => {
  $('#ha-status').textContent = t('Checking…');
  try {
    await api('/home', { method: 'PUT', body: { url: $('#ha-url').value.trim(), token: $('#ha-token').value.trim() } });
    $('#ha-found').hidden = true;
  } catch (err) {
    $('#ha-status').textContent = err.message;
    return;
  }
  loadHome();
});
$('#ha-clear').addEventListener('click', async () => {
  await api('/home', { method: 'PUT', body: { remove: true } });
  loadHome();
});

// ---------- GitHub token (Phase 13) ----------
async function loadGitHub() {
  void loadCoAuthor();
  const g = await api('/github').catch(() => ({ hasToken: false }));
  $('#gh-token').value = '';
  $('#gh-token').placeholder = g.hasToken ? 'saved (leave empty to keep)' : 'not set';
  $('#gh-clear').hidden = !g.hasToken;
  $('#gh-status').textContent = !g.hasToken ? t('Not set: she can commit, but not push to GitHub.') : g.ok ? t('Works: GitHub account {login}.', { login: g.login }) : t('Saved, but GitHub did not accept it (expired or wrong?).');
  // Phase 40: watched repositories.
  const w = await api('/github-watch').catch(() => null);
  if (w) {
    $('#ghw-repos').value = w.repos.join('\n');
    $('#ghw-label').value = w.label ?? '';
    $('#ghw-every').value = String(w.everyMinutes ?? 0);
    $('#ghw-review').value = (w.reviewRepos ?? []).join('\n');
    $('#ghw-autopost').checked = w.reviewAutoPost === true;
    $('#ghw-status').textContent = w.error ? w.error : w.repos.length ? `${w.label ? t('Open issues labeled “{label}”: {n}.', { label: w.label, n: w.issues.length }) : t('Open issues: {n}.', { n: w.issues.length })}${w.lastCheck ? ` ${t('Last look: {date}.', { date: new Date(w.lastCheck).toLocaleString() })}` : ''}` : '';
  }
}
async function saveGitHubWatch() {
  await api('/github-watch', { method: 'PUT', body: { repos: $('#ghw-repos').value.split(/\s+/).filter(Boolean), label: $('#ghw-label').value, everyMinutes: Number($('#ghw-every').value) } });
}
// G12: repositories whose new pull requests she reviews (saved on change; nothing else changes).
async function saveReviewWatch() {
  try {
    await api('/github-watch', { method: 'PUT', body: { reviewRepos: $('#ghw-review').value.split(/\s+/).filter(Boolean), reviewAutoPost: $('#ghw-autopost').checked } });
    $('#ghw-review-status').textContent = t('Saved.');
  } catch (err) {
    $('#ghw-review-status').textContent = err.message;
  }
}
$('#ghw-review').addEventListener('change', () => void saveReviewWatch());
$('#ghw-autopost').addEventListener('change', () => void saveReviewWatch());
$('#ghw-check').addEventListener('click', async () => {
  try {
    await saveGitHubWatch();
    const r = await api('/github-watch/check', { method: 'POST' });
    $('#ghw-status').textContent = r.found ? t('New issues on your planner: {n}.', { n: r.found }) : t('Nothing new.');
  } catch (err) {
    $('#ghw-status').textContent = err.message;
  }
});
$('#gh-save').addEventListener('click', async () => {
  const token = $('#gh-token').value.trim();
  if (!token) return;
  try {
    await api('/github', { method: 'PUT', body: { token } });
  } catch (err) {
    $('#gh-status').textContent = err.message;
    return;
  }
  loadGitHub();
});
$('#gh-clear').addEventListener('click', async () => {
  await api('/github', { method: 'PUT', body: { token: '' } });
  loadGitHub();
});

// ---------- Phase 26: calls from her ----------
const ringer = { ring: null, ctx: null, timer: null };
/** A soft two-tone ring, made in the page (no sound file). */
function ringTone(on) {
  clearInterval(ringer.timer);
  ringer.timer = null;
  if (!on) return;
  try {
    ringer.ctx ??= new AudioContext();
    const beep = () => {
      const ctx = ringer.ctx;
      for (const [f, at] of [[880, 0], [660, 0.18], [880, 0.9], [660, 1.08]]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + at);
        o.stop(ctx.currentTime + at + 0.18);
      }
    };
    beep();
    ringer.timer = setInterval(beep, 3000);
  } catch {
    /* no sound: the screen still shows the call */
  }
}
function onRing(ring) {
  if (!ring) return;
  if (ring.state !== 'ringing') {
    window.SaraPhone?.ringEnded?.(ring.id, ring.state);
    if (ringer.ring?.id === ring.id) closeRing();
    return;
  }
  // Phase 33: the desktop app brings its window to the front for a call.
  window.SaraDesktop?.attention?.('ring');
  // Already on a call: the server doesn't ring then; ignore stray events.
  if (voice.liveCall) return;
  ringer.ring = ring;
  // iPhone app: the system's incoming call screen rings too (CallKit), so no second ring tone.
  const secondsLeft = Math.max(5, (Date.parse(ring.expiresAt) - Date.now()) / 1000 || 45);
  const nativeRing = window.SaraPhone?.ring?.(ring.id, ring.conversationId, secondsLeft) === true;
  $('#ring-title').textContent = t('Sara is calling');
  $('#ring-reason').textContent = ring.reason;
  $('#ring-face').src = $('.avatar')?.src || '/sara-avatar.jpg';
  // A modal dialog: shown above any open window (Settings, setup…).
  if (!$('#ring').open) $('#ring').showModal();
  ringTone(!nativeRing);
  if (document.hidden) notify(t('Sara is calling'), ring.reason);
}
function closeRing() {
  ringer.ring = null;
  ringTone(false);
  if ($('#ring').open) $('#ring').close();
}
$('#ring-answer').addEventListener('click', async () => {
  const ring = ringer.ring;
  closeRing();
  if (!ring) return;
  if (state.currentId !== ring.conversationId) await openConversation(ring.conversationId);
  await startLiveCall(ring.id);
});
// Phase 69: answer with video (her picture full size; your camera stays off until you turn it on).
$('#ring-video').addEventListener('click', async () => {
  const ring = ringer.ring;
  closeRing();
  if (!ring) return;
  if (state.currentId !== ring.conversationId) await openConversation(ring.conversationId);
  await startLiveCall(ring.id, { video: true });
});
$('#ring-decline').addEventListener('click', async () => {
  const ring = ringer.ring;
  closeRing();
  if (ring) window.SaraPhone?.ringEnded?.(ring.id, 'declined');
  if (ring) await api(`/calls/${encodeURIComponent(ring.id)}/decline`, { method: 'POST', body: {} }).catch(() => {});
});
// iPhone app: declined on the system call screen (the app told the server).
window.saraRingClosed = (id) => {
  if (ringer.ring?.id === id) closeRing();
};
// The phone apps ring natively; when the call is answered there, they tell the page.
window.saraShowRing = (ring) => onRing(ring);
// "Call Sara" (phone home-screen shortcut): a call in the conversation she's open on, or a new one.
window.saraStartCall = async () => {
  // Opened from the shortcut: the voice settings may still be loading.
  for (let i = 0; i < 40 && voice.live === undefined; i++) await new Promise((r) => setTimeout(r, 250));
  if (voice.liveCall) return;
  if (voice.live) {
    if (await demoCallUnlocked()) await startLiveCall();
  }
  else append(bubble('notice', t('Live calls need Grok voice: Settings → Voice.')));
};
// Phase 72: opened as the phone's digital assistant (Android ASSIST): start listening at once
// (push to talk: tap the mic to send), or put the cursor in the message box when she can't hear.
window.saraAssist = async () => {
  for (let i = 0; i < 40 && $('#mic').hidden && !state.currentId; i++) await new Promise((r) => setTimeout(r, 250));
  if (!$('#mic').hidden && !voice.mic.recording) $('#mic').click();
  else $('#input')?.focus();
};
window.saraAnswerRing = async (ringId, conversationId) => {
  closeRing();
  // Phase 31: another companion's call: switch to her and answer there.
  if (state.companions?.companions.length > 1 && !state.conversations.some((c) => c.id === conversationId)) {
    const owner = await api(`/companions/of/${conversationId}`).catch(() => null);
    const me = state.companions.companions.find((c) => c.current)?.id;
    if (owner && owner.id !== me) {
      sessionStorage.setItem('sara.answer', JSON.stringify({ ringId, conversationId }));
      return switchCompanion(owner.id);
    }
  }
  if (state.currentId !== conversationId) await openConversation(conversationId);
  await startLiveCall(ringId);
};

async function loadCalls() {
  let d;
  try {
    d = await api('/calls');
  } catch {
    return;
  }
  const r = d.rules;
  $('#cl-fullscreen').hidden = !(r.enabled && window.SaraPhone?.fullScreenCalls?.() === 'ask');
  $('#rem-call-row').hidden = !r.enabled;
  $('#cl-on').checked = r.enabled;
  $('#cl-rules').hidden = !r.enabled;
  $('#cl-rem').value = r.reminders;
  $('#cl-jobs').value = r.jobs;
  $('#cl-brief').value = r.briefing;
  $('#cl-qs').value = r.quietStart;
  $('#cl-qe').value = r.quietEnd;
  const max = $('#cl-max');
  if (![...max.options].some((o) => o.value === String(r.maxPerDay))) max.append(new Option(String(r.maxPerDay)));
  max.value = String(r.maxPerDay);
  const ring = $('#cl-ring');
  if (![...ring.options].some((o) => o.value === String(r.ringSeconds))) ring.append(new Option(`${r.ringSeconds} seconds`, String(r.ringSeconds)));
  ring.value = String(r.ringSeconds);
}
async function saveCalls() {
  try {
    await api('/calls', {
      method: 'PUT',
      body: { enabled: $('#cl-on').checked, reminders: $('#cl-rem').value, jobs: $('#cl-jobs').value, briefing: $('#cl-brief').value, quietStart: $('#cl-qs').value, quietEnd: $('#cl-qe').value, maxPerDay: Number($('#cl-max').value), ringSeconds: Number($('#cl-ring').value) },
    });
    $('#cl-status').textContent = t('Saved');
    setTimeout(() => ($('#cl-status').textContent = ''), 2000);
  } catch (err) {
    $('#cl-status').textContent = err.message;
  }
  $('#cl-rules').hidden = !$('#cl-on').checked;
  $('#rem-call-row').hidden = !$('#cl-on').checked;
}
$('#cl-fs-open').addEventListener('click', () => window.SaraPhone?.openFullScreenSettings?.());
// Back from Android's settings: check again.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && window.SaraPhone?.fullScreenCalls) $('#cl-fullscreen').hidden = !($('#cl-on').checked && window.SaraPhone.fullScreenCalls() === 'ask');
});
for (const id of ['#cl-on', '#cl-rem', '#cl-jobs', '#cl-brief', '#cl-qs', '#cl-qe', '#cl-max', '#cl-ring']) $(id).addEventListener('change', saveCalls);
$('#cl-test').addEventListener('click', async () => {
  $('#cl-status').textContent = '';
  try {
    await api('/calls/test', { method: 'POST', body: { conversationId: state.currentId ?? undefined } });
    $('#cl-status').textContent = t('Ringing…');
  } catch (err) {
    $('#cl-status').textContent = err.message;
  }
});

// ---------- live events (reminders, proactive messages) ----------
/** 3.0.3: redraw the open chat in place (same length, scroll kept) after its memories landed. */
async function redrawSaved(id) {
  try {
    const box = $('#messages');
    const top = box.scrollTop;
    const c = await api(`/conversations/${id}?limit=${Math.max(PAGE, state.messages?.length ?? 0)}`);
    if (id !== state.currentId || state.streaming || state.watch || c.activity) return;
    renderMessages(c.messages);
    box.scrollTop = top;
  } catch {
    /* the next open shows it */
  }
}
/** 3.0.3: the sidebar's needs-you dots follow at most every 1.5 s (board and team events come in bursts). */
let needsTimer = 0;
function needsReload() {
  if (needsTimer) return;
  needsTimer = setTimeout(() => {
    needsTimer = 0;
    void loadConversations().catch(() => {});
  }, 1500);
}
// R4: the installed app's badge (iPhone Home Screen web app, Android, desktop): approvals and inbox
// cards waiting. The service worker sets it from each notification too.
async function refreshBadge() {
  if (typeof navigator.setAppBadge !== 'function') return;
  const r = await api('/phone/badge').catch(() => null);
  if (r) await applyBadge(navigator, r.count);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.events) void refreshBadge();
});
function startEvents() {
  if (state.events) return;
  void refreshBadge();
  // B1 follow-up: one stream for all tabs (browsers allow six connections per server).
  const es = sharedEvents('/api/events');
  state.events = es;
  es.addEventListener('message', async (e) => {
    const ev = JSON.parse(e.data);
    if (ev.conversationId === state.currentId && !state.streaming) {
      const b = bubble('assistant', ev.message.content, undefined, ev.message.id);
      if (ev.reason === 'reminder') b.classList.add('reminder');
      if (ev.reason === 'proactive') b.classList.add('proactive');
      if (ev.message.role === 'assistant' && ev.message.meta?.agenda) b.append(agendaWhy(ev.message.meta.agenda));
      if (ev.message.role === 'notice') {
        b.className = `msg notice ${ev.message.meta?.kind ?? ''}`;
      }
      if (ev.message.meta?.call) b.classList.add('missed-call');
      if (ev.message.role === 'notice' && ev.message.content.startsWith('agenda:')) append(agendaNotice(ev.message));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('watch:')) append(watchNotice({ ...ev.message, content: ev.message.content.slice(6) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('ship:')) append(shipNotice({ ...ev.message, content: ev.message.content.slice(5) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('intent:')) append(intentNoticeCard({ ...ev.message, content: ev.message.content.slice(7) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('livewatch:')) append(liveWatchNotice(ev.message));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('crew:')) append(crewNotice({ ...ev.message, content: ev.message.content.slice(5) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('teamrun:')) append(teamRunNotice({ ...ev.message, content: ev.message.content.slice(8) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('tidy:')) append(memoryTidyNotice({ ...ev.message, content: ev.message.content.slice(5) }));
      else if (ev.message.role === 'notice' && ev.message.content.startsWith('job:')) {
        append(jobCard(ev.message.content.slice(4), ev.message.meta?.status, ev.message.meta));
        const rc = ev.message.meta?.card ? renderCard(ev.message.meta.card) : null;
        if (rc) append(rc);
      }
      else append(b);
    }
    await loadConversations();
    if (ev.message.role !== 'notice' && voiceOn() && ev.conversationId === state.currentId) speaker.say(ev.message.content.replace(/^Reminder: /, t('Reminder: ')));
    if (ev.message.role !== 'notice' && (document.hidden || ev.conversationId !== state.currentId)) notify(ev.reason === 'reminder' ? t('Reminder from Sara') : t('Sara'), ev.message.content.replace(/^Reminder: /, ''), ev.conversationId);
  });
  // T212: the GPU queue changed (web/gpu-connect.js keeps its rows; the strip redraws).
  es.addEventListener('gpu', (e) => gpuQueueEvent(JSON.parse(e.data).job));
  es.addEventListener('job', (e) => {
    const { job } = JSON.parse(e.data);
    state.jobs ??= new Map();
    // G4: the status strip's jobs chip follows a job starting or ending (not every progress line).
    const changed = state.jobs.has(job.id) !== (job.status === 'running');
    if (job.status === 'running') state.jobs.set(job.id, job);
    else state.jobs.delete(job.id);
    renderJobs();
    if (changed) v4Kick();
  });
  // Phase 98: a plugin was added, switched, crashed or asks to use a tool: the Plugins page refreshes.
  es.addEventListener('plugins', () => {
    if (document.querySelector('[data-page="ab-plugins"]:not([hidden])')) void loadPlugins();
    if (document.querySelector('[data-page="co-signal"]:not([hidden])')) void loadSignalPage();
    if (document.querySelector('[data-page="co-email"]:not([hidden])')) void loadEmailPage();
    if (document.querySelector('[data-page="co-whatsapp"]:not([hidden])')) void loadWhatsAppPage();
    if (document.querySelector('[data-page="co-matrix"]:not([hidden])')) void loadMatrixPage();
    if (document.querySelector('[data-page="co-imessage"]:not([hidden])')) void loadIMessagePage();
    if (document.querySelector('[data-page="co-slack"]:not([hidden])')) void loadSlackPage();
    if (document.querySelector('[data-page="co-teams"]:not([hidden])')) void loadTeamsPage();
  });
  // Phase 102: a webhook got a delivery or changed: the Webhooks page refreshes.
  es.addEventListener('hooks', () => {
    if (document.querySelector('[data-page="co-hooks"]:not([hidden])')) void loadHooks();
  });
  // N2: an automation ran, waits for an OK or changed: its page refreshes.
  es.addEventListener('automations', () => {
    if (document.querySelector('[data-page="you-automations"]:not([hidden])')) void loadAutomations();
  });
  // C4: a trigger ran or skipped: the "When this happens" list refreshes.
  es.addEventListener('triggers', () => {
    if (document.querySelector('[data-page="co-hooks"]:not([hidden])')) void loadEventTriggers();
  });
  es.addEventListener('library', () => window.dispatchEvent(new Event('sara:library')));
  // Phase 53: a look back is ready (or failed).
  // Phase 70: photos added to the album or captions written.
  es.addEventListener('moments', () => {
    if ($('#moments').open) void loadMoments();
  });
  es.addEventListener('story', () => {
    if ($('#story').open) void loadStory();
  });
  // Phase 51: an import or its learning moved on.
  es.addEventListener('history-import', (e) => renderHistStatus(JSON.parse(e.data).status));
  // Phase 104: a move-in's upload, check, read or import moved on.
  es.addEventListener('movein', (e) => moveInEvent(JSON.parse(e.data)));
  // S9a: a private-messages chat changed (its id only).
  es.addEventListener('pm', (e) => (({ chat, notice }) => (String(chat).startsWith('sproj:') ? sharedChanged() : messagesChanged(chat, notice)))(JSON.parse(e.data)));
  // MSGPOP: (re)connected: messages that came while the stream was down get the notice card.
  es.addEventListener('open', () => messagesReconnected());
  // Phase 111 (TD1): a part of Today changed (Mail after a Gmail clean-up, Needs you, Running now…): only that part reloads.
  es.addEventListener('today', (e) => {
    const part = JSON.parse(e.data).part;
    todayPartChanged(part);
    // T95: the calendar's own parts (calendars, family, trips, her plans, inbox) moved: the open Calendar follows.
    if (['day', 'coming', 'plans', 'trips', 'family', 'inbox', 'money'].includes(part)) calendarChanged();
    if (part === 'needs' || part === 'errands') void refreshBadge();
    // R3: an errand moved: its page refreshes while it is open.
    if (part === 'errands' && $('#errands')?.open) void loadErrands();
    if (part === 'goals' && $('#goals')?.open) void loadGoals();
    if (part === 'trips' && $('#trips')?.open) void loadTrips();
    if (part === 'family' && $('#family')?.open) void loadFamily();
  });
  es.addEventListener('job', () => todayPartChanged('work'));
  // T207 C: Your day moved on (capture, focus, do not disturb, the plan, the wrap-up).
  es.addEventListener('day', (e) => dayFlowEvent(JSON.parse(e.data)));
  es.addEventListener('planner', () => {
    todayPartChanged('day');
    if ($('#planner').open) loadPlanner();
    window.dispatchEvent(new Event('sara:planner'));
    boardEvent();
  });
  // Phase 99: a board changed (another tab, her work on a card, a shared board): the open board follows.
  let todayBoardTimer = 0;
  // C15: a device asks to sign in (or for a sensitive action): the prompt on this device.
  es.addEventListener('device-approval', () => void checkDevicePrompts());
  es.addEventListener('token-recovered', () => void checkRecoveryNotice());
  es.addEventListener('board', () => {
    boardEvent();
    // Today's "On the board" tile (waiting cards, her work) follows too, at most every 2 s.
    if (todayOpen() && !todayBoardTimer) todayBoardTimer = setTimeout(() => ((todayBoardTimer = 0), todayPartChanged('board')), 500);
  });
  // Phase 103 (ST8): her plans changed (planned, sent, edited, switched): Her plans and Today follow.
  let todayPlansTimer = 0;
  es.addEventListener('agenda', () => {
    agendaEvent();
    if (todayOpen() && !todayPlansTimer) todayPlansTimer = setTimeout(() => ((todayPlansTimer = 0), todayPartChanged('plans')), 500);
  });
  // Phase 101 (ST6): people cards changed (her memory worker, another tab): the open People page follows.
  es.addEventListener('people', () => peopleEvent());
  // Phase 126: a Hey Sara device switched on, off or paused (no text): the open Hey Sara page follows.
  es.addEventListener('wake', (e) => (wakeEvent(), talkWake(JSON.parse(e.data))));
  // Phase 118: a goal or a repeat changed (the chip, Planner → Repeats).
  es.addEventListener('goal', (e) => persistEvent('goal', JSON.parse(e.data)));
  es.addEventListener('loop', (e) => persistEvent('loop', JSON.parse(e.data)));
  es.addEventListener('ring', (e) => onRing(JSON.parse(e.data).ring));
  // EC24: Sara asks this device for its camera, location or screen (only helper devices get these).
  es.addEventListener('helper', (e) => helperEvent(JSON.parse(e.data)));
  // Phase 87: her hands on a computer: live-view frames, Stop pressed there, computers coming and going.
  es.addEventListener('computer', (e) => onComputerEvent(JSON.parse(e.data)));
  // A turn started or ended somewhere else (another device, Telegram, Discord): follow along.
  // Phase 109 (CH3): a session got a new title: its row changes in place (no list reload).
  es.addEventListener('title', (e) => {
    const ev = JSON.parse(e.data);
    applyTitle(ev.conversationId, ev.title);
    if (ev.conversationId === state.currentId && state.conv) state.conv = { ...state.conv, titleSource: ev.source };
  });
  // Phase 116: a message waiting for her here changed (another device, a bridge, the turn took it).
  es.addEventListener('pending', (e) => {
    const ev = JSON.parse(e.data);
    if (ev.conversationId !== state.currentId) return;
    void refreshPending();
    if (ev.line === 'moved' && ev.item?.kind === 'steer') append(bubble('notice', t("She'd already finished; she'll answer your note now."), 'pending-moved'));
  });
  // 3.0.3: the memory worker saved notes from the open chat: its run cards show "Saved n new memories".
  es.addEventListener('memory', (e) => {
    const ev = JSON.parse(e.data);
    if (ev.saved > 0 && ev.conversationId === state.currentId && !state.streaming && !state.watch) void redrawSaved(ev.conversationId);
  });
  // 3.0.3: what needs you changed (an approval waits or ended, a chat was opened elsewhere); her
  // questions on board cards and team checkpoints come with the board and team events.
  es.addEventListener('needs', () => needsReload());
  es.addEventListener('board', () => needsReload());
  es.addEventListener('team', () => needsReload());
  es.addEventListener('turn', (e) => {
    const { conversationId, state: turnState } = JSON.parse(e.data);
    // 3.0.3: a turn that failed while this chat was open in front of you has been seen.
    if (turnState === 'ended' && conversationId === state.currentId && !document.hidden) void api(`/conversations/${conversationId}/seen`, { method: 'POST', body: {} }).catch(() => {});
    void loadConversations();
    // Phase 111: Today stays open (it is often left open on a second screen); the chat underneath reloads when he goes back to it.
    if (conversationId === state.currentId && !state.streaming && !state.watch) {
      if (todayOpen()) state.reopenAfterToday = conversationId;
      else void openConversation(conversationId);
    }
  });
  // Phase 81: findings changed (a security pass ended, a fix moved on): the open window and the chat follow.
  es.addEventListener('findings', (e) => {
    const ev = JSON.parse(e.data);
    void refreshFindings();
    if (ev.summary && ev.conversationId === state.currentId && !state.streaming && !state.watch) {
      if (todayOpen()) state.reopenAfterToday = ev.conversationId;
      else void openConversation(ev.conversationId);
    }
  });
  // Phase 84: an eval moved on (a replay finished, the judge, the result).
  es.addEventListener('eval', (e) => onEvalEvent(JSON.parse(e.data)));
  // Phase 39: a team task moved on.
  es.addEventListener('team', (e) => {
    onTeamEvent(JSON.parse(e.data).task);
    v4Kick();
  });
  // S8: a team run moved on (web/team-runs.js: its chat card and the Team dialog).
  es.addEventListener('team-run', (e) => onTeamRunEvent(JSON.parse(e.data).run));
  // T208 F: the open project's Right now card and the sidebar's health dots follow these.
  for (const ty of ['project', 'brief', 'board', 'job', 'turn', 'team-run']) es.addEventListener(ty, (e) => peEvent(ty, e.data));
  // T49: a model test run moved on (web/model-tests.js).
  es.addEventListener('model-tests', (e) => onModelTestsEvent(JSON.parse(e.data)));
  // Phase 52: an app (terminal, VS Code) asks to sign in: the Devices page shows it.
  es.addEventListener('device', (e) => {
    const { pending } = JSON.parse(e.data);
    if ($('#settings').open) void loadDevices().catch(() => {});
    if (pending > 0 && !$('#settings').open) notify(t('An app asks to sign in'), t('Approve it in {path} if you just started it.', { path: devicesPath(t) }));
  });
  // Phase 36: she changed outfit (dressing for the scenario, or her own choice).
  es.addEventListener('look', () => {
    lookChanged();
    if (!$('[data-page="her-look"]')?.hidden) refreshLook();
  });
  // 3.52 P5: "Bring her to life" moved on (one step of her pictures or videos): the Look page's list follows.
  es.addEventListener('look-progress', (e) => herAlive.onProgress(JSON.parse(e.data)));
  // Phase 31: another companion sent a message or is calling.
  es.addEventListener('other', (e) => {
    const n = JSON.parse(e.data);
    if (n.kind === 'ring') {
      if (n.ring.state !== 'ringing') return hideOtherNote(n.companion);
      showOtherNote(n.companion, `📞 ${t('{name} is calling', { name: n.name })}`, t('Answer'), true);
      notify(t('{name} is calling', { name: n.name }), n.ring.reason ?? '');
      window.SaraDesktop?.attention?.('ring');
    } else {
      showOtherNote(n.companion, `💬 ${n.name}: ${n.preview || 'a new message'}`, t('Open'), false, n.conversationId);
      notify(n.name, n.preview || '', n.conversationId);
    }
  });
  // 2.18: back after a restart (an update?): a new server version reloads this page or offers to.
  es.addEventListener('open', () => void checkServerVersion());
  es.onerror = () => {
    // EventSource reconnects by itself; if the session expired, stop.
    if (es.readyState === EventSource.CLOSED) state.events = null;
  };
}

// Pick up where you left off: back on this device (phone app resumed, laptop woken), catch up on
// what was said elsewhere, and after a longer break open the conversation used most recently.
let hiddenSince = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenSince = Date.now();
    return;
  }
  const away = hiddenSince ? Date.now() - hiddenSince : 0;
  hiddenSince = 0;
  if (away < 20_000 || $('#main').hidden) return;
  void catchUp(away);
});
async function catchUp(away) {
  if (!state.events || state.events.readyState === EventSource.CLOSED) {
    state.events = null;
    startEvents();
  }
  await loadConversations().catch(() => {});
  if (!isMember()) void loadPhoneHelper();
  if (state.streaming || state.watch) return;
  const latest = state.conversations.find((c) => !c.archivedAt && !c.partner);
  const typing = $('#input').value.trim();
  if (away >= 10 * 60_000 && latest && latest.id !== state.currentId && !typing) return void openConversation(latest.id);
  if (state.currentId) await openConversation(state.currentId).catch(() => {});
}

// ---------- Phase 31: companions ----------
const COMPANION_COOKIE = 'sara_companion';
// Phase 66: group chats (web/group.js).
initGroups({ api, openConversation, loadConversations, switchCompanion: (id, convId) => switchCompanion(id, convId), companions: () => state.companions?.companions ?? [], current: () => state.companions?.companions.find((c) => c.current)?.id ?? null,
  // The open chat follows its room's settings right away (the line under the title).
  onRoom: (room) => {
    if (state.conv?.group?.id !== room.id) return;
    state.conv = { ...state.conv, group: room, title: room.title };
    $('#chat-title').textContent = room.title;
    renderConvSummary();
  },
});
/** Switches the whole app to another companion (the page reloads as her). */
function switchCompanion(id, convId) {
  document.cookie = `${COMPANION_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
  if (convId) {
    location.hash = `c=${convId}`;
    location.reload();
  } else location.href = '/';
}
/** Phase 31: a link to another companion's conversation switches to her and opens it there. */
async function openElsewhere(convId) {
  if (state.conversations.some((c) => c.id === convId)) return false;
  const owner = await api(`/companions/of/${convId}`).catch(() => null);
  const me = state.companions?.companions.find((c) => c.current)?.id ?? (await loadCompanions())?.companions.find((c) => c.current)?.id;
  if (!owner || owner.id === me) return false;
  switchCompanion(owner.id, convId);
  return true;
}
function showOtherNote(id, text, action, ring = false, convId = '') {
  const box = $('#other-note');
  box.dataset.companion = id;
  box.dataset.conv = convId;
  box.classList.toggle('ringing', ring);
  $('#other-note-text').textContent = text;
  $('#other-note-go').textContent = t(action);
  box.hidden = false;
}
function hideOtherNote(id) {
  if (!id || $('#other-note').dataset.companion === id) $('#other-note').hidden = true;
}
$('#other-note-go').addEventListener('click', () => switchCompanion($('#other-note').dataset.companion, $('#other-note').dataset.conv));
$('#other-note-x').addEventListener('click', () => hideOtherNote());
/** One button per companion: her face, her name, a tick on the one you are talking to (both companion menus). */
function companionItems(d) {
  return d.companions.map((c) => {
    // UI cleanup (wave 2): each companion with her face; a tick marks the one you're talking to.
    const b = el('button', c.current ? 'current cm-item' : 'cm-item');
    // T125: companion mode off for her: the orb, not her picture.
    const face = c.companionOff ? orbMount(28, { cls: 'cm-face cm-orb', name: c.name }) : el('img', 'cm-face');
    if (!c.companionOff) {
      face.src = faceUrl(c.id);
      face.alt = '';
    }
    const who = el('span', 'cm-name', c.name);
    b.append(face, who);
    // Phase 67: her model isn't on this computer while nothing may leave it.
    if (c.pausedLocal) who.append(el('span', 'muted small', ` · ${t('paused in private local mode')}`));
    if (c.current) b.append(el('span', 'cm-tick', '✓'));
    b.setAttribute('aria-current', String(Boolean(c.current)));
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    if (!c.current) b.addEventListener('click', () => switchCompanion(c.id));
    return b;
  });
}
async function loadCompanions() {
  const d = await api('/companions').catch(() => null);
  if (!d) return null;
  state.companions = d;
  const many = d.companions.length > 1;
  $('#companion-switch').hidden = !many;
  showGroupButton(d.companions.length);
  const menu = $('#companion-menu');
  // T61: the bottom-left face opens the same list (with her page first among the extras).
  const side = $('#open-sara');
  side.classList.toggle('many', many);
  if (many) {
    side.setAttribute('aria-haspopup', 'menu');
    side.setAttribute('aria-expanded', 'false');
    side.title = t('Talk to another companion');
  } else {
    side.removeAttribute('aria-haspopup');
    side.removeAttribute('aria-expanded');
    side.title = t('Her page: her day, mood, character (Alt+H)');
  }
  const sideItem = (label, go) => {
    const b = el('button', 'ghost', label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.addEventListener('click', () => {
      $('#side-companion-menu').hidden = true;
      go();
    });
    return b;
  };
  $('#side-companion-menu').replaceChildren(...companionItems(d), sideItem(t('Her page'), () => void openSara()), sideItem(t('Add or manage companions…'), () => openSettings('her-companions')));
  menu.replaceChildren(
    ...companionItems(d),
    (() => {
      const b = el('button', 'ghost', t('Add or manage companions…'));
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => {
        menu.hidden = true;
        openSettings('her-companions');
      });
      return b;
    })(),
  );
  return d;
}
$('#companion-switch').addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = $('#companion-menu');
  menu.hidden = !menu.hidden;
  $('#companion-switch').setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', (e) => {
  if (!$('#companion-menu').hidden && !e.target.closest('#companion-menu')) $('#companion-menu').hidden = true;
  if (!$('#side-companion-menu').hidden && !e.target.closest('#side-companion-menu')) closeSideCompanions();
});
/** T61: the bottom-left companion list closes on Escape too, and gives the focus back to her face. */
function closeSideCompanions(focus = false) {
  $('#side-companion-menu').hidden = true;
  $('#open-sara').setAttribute('aria-expanded', 'false');
  if (focus) $('#open-sara').focus();
}
$('#side-companion-menu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
    closeSideCompanions(true);
  }
});
async function renderCompanionsPage() {
  const d = await loadCompanions();
  if (!d) return;
  $('#cmp-list').replaceChildren(
    ...d.companions.map((c) => {
      const li = el('li');
      li.dataset.id = c.id;
      const name = el('strong', '', c.name);
      li.append(name);
      if (c.current) li.append(el('span', 'muted small', ` ${t('talking to now')}`));
      else {
        const sw = el('button', 'ghost small', t('Switch'));
        sw.type = 'button';
        sw.addEventListener('click', () => switchCompanion(c.id));
        li.append(' ', sw);
      }
      if (!c.main) {
        const rm = el('button', 'ghost small danger', t('Remove'));
        rm.type = 'button';
        rm.addEventListener('click', async () => {
          if (!confirm(`${t('Remove')} ${c.name}? ${t('She disappears from the app. Her conversations and memories stay in a folder on the server (companions/.removed-…) in case you change your mind.')}`)) return;
          try {
            await api(`/companions/${c.id}`, { method: 'DELETE' });
            if (c.current) return switchCompanion('main');
            renderCompanionsPage();
          } catch (err) {
            $('#cmp-status').textContent = err.message;
          }
        });
        li.append(' ', rm);
      }
      return li;
    }),
  );
  // Phase 127: each row's pack line and ⋯ menu (Share her, Update from a file, …).
  if (!state.demo) void decorateCompanionRows($('#cmp-list'), { refresh: () => void renderCompanionsPage(), member: isMember() });
  const from = $('#cmp-from');
  from.replaceChildren(new Option(t('A new character (shape them afterwards)'), ''), ...d.companions.map((c) => new Option(`${t('A copy of')} ${c.name}`, c.id)));
  $('#cmp-planner').value = d.planner;
}
// Phase 128 (PL2b, N16): the Store has companions too.
$('#cmp-store').addEventListener('click', () => showSettingsTab('ab-store', { focus: true }));
$('#cmp-add').addEventListener('click', async () => {
  const name = $('#cmp-name').value.trim();
  if (!name) return ($('#cmp-status').textContent = t('Give them a name first.'));
  $('#cmp-add').disabled = true;
  try {
    const r = await api('/companions', { method: 'POST', body: { name, pronouns: $('#cmp-pronouns').value, from: $('#cmp-from').value || undefined } });
    $('#cmp-name').value = '';
    $('#cmp-status').textContent = '';
    await renderCompanionsPage();
    const go = el('button', 'small', `${t('Switch to')} ${name}`);
    go.type = 'button';
    go.addEventListener('click', () => switchCompanion(r.id));
    const shape = el('button', 'small', `✨ ${t('Switch and shape')} ${name}`);
    shape.type = 'button';
    shape.addEventListener('click', () => {
      sessionStorage.setItem('sara.openWizard', '1');
      switchCompanion(r.id);
    });
    $('#cmp-status').replaceChildren(`${t('Added')} ${name}. `, shape, ' ', go);
  } catch (err) {
    $('#cmp-status').textContent = err.message;
  } finally {
    $('#cmp-add').disabled = false;
  }
});
$('#cmp-planner').addEventListener('change', async () => {
  const r = await api('/companions/planner', { method: 'PUT', body: { planner: $('#cmp-planner').value } }).catch((err) => ({ error: err.message }));
  $('#cmp-planner-note').textContent = r.error ?? (r.restart ? t('Saved. This applies after the next restart or update.') : t('Saved.'));
});

function notify(title, body, conversationId = '') {
  // T207 C: do not disturb holds the page's own notifications too (the server keeps them for the summary).
  if (dayFlowQuiet()) return;
  // Phase 33: in the desktop app, the app shows it (only when its window isn't in front).
  if (window.SaraDesktop) return void window.SaraDesktop.notify(title, body, conversationId);
  if (localStorage.getItem('sara.notify') !== '1' || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag: 'sara' });
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

// ---------- planner ----------
const fmtDue = (iso, withTime = true) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) });

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(label, fn, ghost = true) {
  const b = el('button', ghost ? 'ghost' : '', label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
async function plannerCall(fn) {
  $('#planner-error').textContent = '';
  try {
    await fn();
    await loadPlanner();
  } catch (err) {
    $('#planner-error').textContent = err.message;
  }
}

async function openPlanner() {
  $('#rem-notify').checked = localStorage.getItem('sara.notify') === '1';
  await loadPlanner();
  void renderPlannerErrands();
  $('#planner').showModal();
  // Phase 99: the list stays the default until the owner picks the Board; then his last choice opens.
  if (plannerView() === 'board') document.querySelector('#planner .tab[data-tab="board"]')?.click();
}
$('#open-planner').addEventListener('click', openPlanner);
// T207: the Board has its own place in the sidebar (under Calendar): the Planner, opened on its Board tab.
async function openBoard() {
  rememberView('board');
  await openPlanner();
  document.querySelector('#planner .tab[data-tab="board"]')?.click();
}
$('#open-board').addEventListener('click', () => void openBoard());

for (const t of document.querySelectorAll('#planner .tab')) {
  t.addEventListener('click', () => {
    for (const x of document.querySelectorAll('#planner .tab')) x.classList.toggle('active', x === t);
    for (const p of document.querySelectorAll('#planner .tab-panel')) p.hidden = p.dataset.panel !== t.dataset.tab;
    // Phase 99: the Board tab widens the window; To-do or Board is remembered as the planner's view.
    rememberView(t.dataset.tab);
    if (t.dataset.tab !== 'board') $('#planner').classList.remove('bd-wide');
    // Phase 121: Routines is two columns (My routines | the gallery) and gets the wide window too.
    $('#planner').classList.toggle('rt-wide', t.dataset.tab === 'routines');
    // Phase 103: Her plans loads when its tab opens.
    if (t.dataset.tab === 'agenda') void loadAgenda();
    if (t.dataset.tab === 'repeats') void loadRepeats();
    // Phase 121: My routines and the gallery load when their tab opens.
    if (t.dataset.tab === 'routines') void loadRoutines();
  });
}

async function loadPlanner() {
  const [data, notes] = await Promise.all([api('/planner'), api(`/notes${$('#note-q').value.trim() ? `?q=${encodeURIComponent($('#note-q').value.trim())}` : ''}`)]);
  $('#project-names').replaceChildren(...data.projects.filter((p) => p.status === 'active').map((p) => Object.assign(document.createElement('option'), { value: p.name })));
  renderTasks(data.tasks);
  renderPlaces(data.places ?? []);
  renderReminders(data.reminders, data.recentReminders);
  void loadWhenList();
  renderNotes(notes);
}

// ---------- Phase 29: places ----------
let placesById = new Map();
function renderPlaces(places) {
  placesById = new Map(places.map((p) => [p.id, p]));
  $('#places-count').textContent = places.length ? `(${places.length})` : '';
  const kind = $('#rem-kind');
  const was = kind.value;
  kind.replaceChildren(new Option(t('At a time'), 'time'), ...places.flatMap((p) => [new Option(`${t('When I get to')} ${p.name}`, `arrive:${p.id}`), new Option(`${t('When I leave')} ${p.name}`, `leave:${p.id}`)]));
  kind.value = [...kind.options].some((o) => o.value === was) ? was : 'time';
  $('#rem-when').hidden = kind.value !== 'time';
  $('#rem-repeat').hidden = kind.value !== 'time';
  $('#places-list').replaceChildren(
    ...(places.length
      ? places.map((p) => {
          const row = el('div', 'item');
          const mid = el('div', 'grow');
          mid.append(el('div', 'title', p.name), el('div', 'sub', `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)} · ${p.radius} m`));
          row.append(mid, btn(t('Delete'), () => { if (confirm(t('Delete this place and its reminders?'))) plannerCall(() => api(`/places/${p.id}`, { method: 'DELETE' })); }));
          return row;
        })
      : [emptyState({ icon: 'home', text: t('No places yet.') })]),
  );
  $('#place-here').hidden = !window.SaraPhone?.savePlaceHere;
}
$('#rem-kind').addEventListener('change', () => {
  $('#rem-when').hidden = $('#rem-kind').value !== 'time';
  $('#rem-repeat').hidden = $('#rem-kind').value !== 'time';
});
$('#place-here').addEventListener('click', () => {
  const name = $('#place-name').value.trim();
  if (!name) return $('#place-name').focus();
  $('#place-status').textContent = t('Finding where you are…');
  window.SaraPhone.savePlaceHere(name);
});
// The phone app answers with the result of "Save where I am".
window.saraPlaceSaved = (ok, message) => {
  $('#place-status').textContent = message;
  if (ok) {
    $('#place-name').value = '';
    loadPlanner();
  }
};
$('#place-lookup').addEventListener('click', async () => {
  const address = $('#place-address').value.trim();
  if (!address) return $('#place-address').focus();
  $('#place-status').textContent = t('Looking up…');
  try {
    const { found } = await api('/places/lookup', { method: 'POST', body: { address } });
    $('#place-status').textContent = found.length ? t('Pick the right one:') : t('Nothing found. Try adding the town.');
    $('#place-found').replaceChildren(
      ...found.map((f) =>
        btn(f.label, async () => {
          const name = $('#place-name').value.trim() || f.label.split(',')[0];
          await plannerCall(() => api('/places', { method: 'POST', body: { name, lat: f.lat, lon: f.lon } }));
          $('#place-found').replaceChildren();
          $('#place-address').value = '';
          $('#place-name').value = '';
          $('#place-status').textContent = `${t('Saved')}: ${name}`;
        }),
      ),
    );
  } catch (err) {
    $('#place-status').textContent = err.message;
  }
});

function renderTasks(tasks) {
  const showDone = $('#task-show-done').checked;
  const list = tasks.filter((tk) => showDone || tk.status === 'open');
  if (!list.length) return $('#task-list').replaceChildren(emptyState('todo', showDone ? t('No tasks yet.') : t('Nothing open. Nice.')));
  const groups = new Map();
  for (const tk of list) groups.set(tk.project ?? '', [...(groups.get(tk.project ?? '') ?? []), tk]);
  const out = [];
  for (const [name, ts] of [...groups].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))) {
    // A heading only when there's more than one group (a single list needs none).
    if (groups.size > 1) out.push(el('div', 'proj-name', name || t('No project')));
    for (const tk of ts) {
      const row = el('div', `item${tk.status === 'done' ? ' done' : ''}`);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = tk.status === 'done';
      box.title = tk.status === 'done' ? t('Mark as not done') : t('Mark done');
      box.addEventListener('change', () => plannerCall(() => api(`/tasks/${tk.id}`, { method: 'PATCH', body: { status: box.checked ? 'done' : 'open' } })));
      const mid = el('div', 'grow');
      mid.append(el('div', `title${tk.priority === 'high' ? ' high' : ''}`, tk.title));
      const sub = [];
      if (tk.dueAt) sub.push([t('due {date}', { date: fmtDue(tk.dueAt) }), tk.status === 'open' && Date.parse(tk.dueAt) < Date.now() ? 'overdue' : '']);
      if (tk.repeat && tk.repeat !== 'none' && tk.status === 'open') sub.push([t(REPEAT_LABEL[tk.repeat]), '']);
      if (tk.priority !== 'normal') sub.push([tk.priority === 'high' ? t('high priority') : t('low priority'), '']);
      if (tk.notes) sub.push([tk.notes, '']);
      if (sub.length) {
        const s = el('div', 'sub');
        sub.forEach(([txt, cls], i) => {
          if (i) s.append(' · ');
          s.append(el('span', cls, txt));
        });
        mid.append(s);
      }
      row.append(box, mid);
      // T159: a repeating to-do can leave out its next time (the rest stay); the Calendar changes any one time.
      if (tk.repeat && tk.repeat !== 'none' && tk.status === 'open' && tk.dueAt) row.append(skipButton('tasks', tk.id, tk.dueAt));
      row.append(btn(t('Delete'), () => confirm(`${t('Delete')} "${tk.title}"?`) && plannerCall(() => api(`/tasks/${tk.id}`, { method: 'DELETE' }))));
      out.push(row);
    }
  }
  $('#task-list').replaceChildren(...out);
}
$('#task-show-done').addEventListener('change', loadPlanner);
// T151 (E2, V7, web/date-chip.js): "No date" chip that opens the picker, not the browser's mm/dd/yyyy.
const taskDueChip = dateChip($('#task-due'), t);
// T172 (E2): a memory's date (birthdays and such): every year shows the day and month only.
const memDateChip = dateChip($('#mem-new-date'), t, { yearly: () => $('#mem-new-yearly').checked });
$('#mem-new-yearly').addEventListener('change', () => memDateChip?.sync());
$('#task-add').addEventListener('click', () => {
  const title = $('#task-title').value.trim();
  if (!title) return $('#task-title').focus();
  plannerCall(async () => {
    await api('/tasks', { method: 'POST', body: { title, project: $('#task-project').value.trim() || null, due: $('#task-due').value || null, priority: $('#task-priority').value } });
    $('#task-title').value = '';
    $('#task-due').value = '';
    taskDueChip?.sync();
  });
});
$('#task-title').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#task-add').click();
  }
});

const REPEAT_LABEL = { none: '', daily: 'every day', weekdays: 'weekdays', weekly: 'every week', monthly: 'every month' };
/** T159: "Skip this time" on a repeating to-do or reminder: only its next time leaves; the series goes on. */
function skipButton(kind, id, dueAt) {
  const b = btn(t('Skip this time'), () => plannerCall(() => api(`/${kind}/${id}?occ=${encodeURIComponent(dueAt)}&scope=one`, { method: 'DELETE' })));
  b.title = t('Only this time is left out; it comes back next time. To change a later time, open it in the Calendar.');
  return b;
}
function renderReminders(pending, recent) {
  $('#rem-list').replaceChildren(
    ...(pending.length
      ? pending.map((r) => {
          const row = el('div', 'item');
          const mid = el('div', 'grow');
          const at = r.placeId ? `📍 ${t(r.placeEvent === 'leave' ? 'when you leave' : 'when you get to')} ${placesById.get(r.placeId)?.name ?? t('a deleted place')}` : fmtDue(r.dueAt);
          mid.append(el('div', 'title', `${r.call ? '📞 ' : ''}${r.text}`), el('div', 'sub', `${at}${r.repeat !== 'none' ? ` · ${t(REPEAT_LABEL[r.repeat])}` : ''}${r.call ? ` · ${t('she calls')}` : ''}`));
          row.append(mid);
          if (r.repeat !== 'none' && !r.placeId) row.append(skipButton('reminders', r.id, r.dueAt));
          row.append(btn(t('Cancel'), () => plannerCall(() => api(`/reminders/${r.id}`, { method: 'DELETE' }))));
          return row;
        })
      : [emptyState('reminder', t('No upcoming reminders. Ask Sara ("remind me tomorrow at 9 to…") or add one above.'))]),
  );
  $('#rem-recent').replaceChildren(
    ...(recent.length ? recent.slice(0, 8).map((r) => { const row = el('div', 'item'); const mid = el('div', 'grow'); mid.append(el('div', 'title', r.text), el('div', 'sub', t('delivered {date}', { date: fmtDue(r.sentAt) }))); row.append(mid); return row; }) : [emptyState({ icon: 'reminder', text: t('No reminders delivered lately.') })]),
  );
}
$('#rem-add').addEventListener('click', () => {
  const text = $('#rem-text').value.trim();
  const when = $('#rem-when').value;
  const [kind, placeId] = $('#rem-kind').value.split(':');
  if (!text) return $('#rem-text').focus();
  if (kind === 'time' && !when) return $('#rem-when').focus();
  plannerCall(async () => {
    await api('/reminders', { method: 'POST', body: kind === 'time' ? { text, when, repeat: $('#rem-repeat').value, conversationId: state.currentId, call: $('#rem-call').checked } : { text, placeId: Number(placeId), placeEvent: kind, conversationId: state.currentId, call: $('#rem-call').checked } });
    $('#rem-text').value = '';
    $('#rem-call').checked = false;
  });
});
$('#rem-notify').addEventListener('change', async () => {
  if ($('#rem-notify').checked && 'Notification' in window && Notification.permission !== 'granted') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') {
      $('#rem-notify').checked = false;
      $('#planner-error').textContent = t('Notifications are blocked for this site in your browser settings.');
      return;
    }
  }
  localStorage.setItem('sara.notify', $('#rem-notify').checked ? '1' : '0');
});

let editingNote = null;
function renderNotes(notes) {
  $('#note-list').replaceChildren(
    ...(notes.length
      ? notes.map((n) => {
          const row = el('div', 'item');
          const mid = el('div', 'grow');
          // A note without its own title is titled by its first line: don't show that line twice.
          const rest = n.body.startsWith(n.title) ? n.body.slice(n.title.length).trim() : n.body;
          mid.append(el('div', 'title', n.title), el('div', 'sub', `${n.project ? `${n.project} · ` : ''}${t('updated {date}', { date: fmtDue(n.updatedAt, false) })}`), ...(rest ? [el('div', 'note-body', rest)] : []));
          row.append(
            mid,
            btn(t('Edit'), () => openNoteEditor(n)),
            btn(t('Earlier versions'), () => toggleNoteVersions(n, mid)),
            btn(t('Delete'), () => confirm(t('Delete note "{title}"?', { title: n.title })) && plannerCall(() => api(`/notes/${n.id}`, { method: 'DELETE' }))),
          );
          return row;
        })
      : [emptyState('note', $('#note-q').value.trim() ? t('No matching notes.') : t('No notes yet.'))]),
  );
}
// 3.4.2: every change to a note keeps the text it had before; Restore brings one back (kept too).
async function toggleNoteVersions(n, box) {
  const open = box.querySelector('.note-versions');
  if (open) return open.remove();
  const list = el('div', 'note-versions');
  box.append(list);
  const vers = await api(`/notes/${n.id}/versions`).catch(() => []);
  if (!vers.length) return list.append(el('div', 'sub', t('No earlier versions yet.')));
  for (const v of vers.slice(0, 20)) {
    const line = el('div', 'sub', `${fmtDue(v.at, false)} · ${v.body.length === 1 ? t('1 character') : t('{count} characters', { count: v.body.length.toLocaleString() })} · ${v.body.replace(/\s+/g, ' ').slice(0, 80)}`);
    line.append(' ', btn(t('Restore'), () => confirm(t('Bring back this version of "{title}"? The text it has now is kept as a version too.', { title: n.title })) && plannerCall(() => api(`/notes/${n.id}/restore`, { method: 'POST', body: { version: v.id } }))));
    list.append(line);
  }
}
function openNoteEditor(n) {
  editingNote = n ?? null;
  $('#note-title').value = n?.title ?? '';
  $('#note-body').value = n?.body ?? '';
  $('#note-edit').hidden = false;
  $('#note-body').focus();
}
$('#note-new').addEventListener('click', () => openNoteEditor(null));
$('#note-cancel').addEventListener('click', () => ($('#note-edit').hidden = true));
$('#note-save').addEventListener('click', () =>
  plannerCall(async () => {
    const body = { title: $('#note-title').value.trim(), body: $('#note-body').value };
    await api(editingNote ? `/notes/${editingNote.id}` : '/notes', { method: editingNote ? 'PATCH' : 'POST', body });
    $('#note-edit').hidden = true;
  }),
);
let noteSearchTimer;
$('#note-q').addEventListener('input', () => {
  clearTimeout(noteSearchTimer);
  noteSearchTimer = setTimeout(loadPlanner, 250);
});

// ---------- export / import ----------
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const out = $('#import-status');
  out.textContent = t('Importing…');
  try {
    const data = JSON.parse(await file.text());
    const res = await fetch('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error ?? `HTTP ${res.status}`);
    out.textContent = `${t('Imported. Chats: {chats} (messages: {messages}) · memories: {memories} · to-dos: {tasks} · reminders: {reminders} · notes: {notes}.', { chats: r.conversations, messages: r.messages, memories: r.memories, tasks: r.tasks, reminders: r.reminders, notes: r.notes })}${r.skippedConversations ? ` ${t('Chats already here and skipped: {n}.', { n: r.skippedConversations })}` : ''}${r.unreadableMeta ? ` ${t('Messages whose extra details could not be read (kept as they were): {n}.', { n: r.unreadableMeta })}` : ''}`;
    await loadConversations();
  } catch (err) {
    out.textContent = t('Import failed: {message}', { message: err.message });
  }
});

// ---------- memory ----------
async function openMemory(opts = {}) {
  $('#mem-error').textContent = '';
  // Phase 77: "Update the note" / "Open the note" open the list on that note.
  // V4d: "See what she remembers" under a reply opens the notes it used (focusIds).
  if (opts.focusIds?.length && !opts.focus) opts = { ...opts, focus: opts.focusIds[0] };
  if (opts.focus) {
    $('#mem-q').value = '';
    $('#mem-kind').value = '';
  }
  const s = await api('/memory/settings');
  // EC13: Overnight tidy (web/memory-tidy.js).
  void loadMemoryTidy();
  // C12: How she works with you (web/working-style.js).
  void loadWorkingStyle();
  $('#mem-enabled').checked = s.enabled;
  $('#mem-quiet').value = String([10, 30, 60, 120].reduce((b, v) => (Math.abs(v - s.quietMinutes) < Math.abs(b - s.quietMinutes) ? v : b), 30));
  $('#mem-fade').value = s.fade ?? 'never';
  // Phase 85: Recall on her own.
  $('#mem-recall').value = s.recall ?? 'coding';
  // Phase 76: the decay policy (half-life slider for "Custom", and the rule in words).
  state.memDecay = s.decay ?? { halfLifeDays: 0, reuseWeight: 0.1, minStanding: 0.5 };
  $('#mem-halflife').value = String(Math.min(1095, Math.max(7, state.memDecay.halfLifeDays || 120)));
  showDecay();
  $('#mem-sharing').value = s.sharing ?? 'own';
  $('#mem-sharing-row').hidden = !(state.companions?.companions.length > 1);
  $('#mem-budget').value = String([1000, 2500, 4500].reduce((b, v) => (Math.abs(v - s.injectBudgetChars) < Math.abs(b - s.injectBudgetChars) ? v : b), 2500));
  await loadMemories();
  // Phase 101 (ST6): Memory opens on Notes; the People tab loads when picked (or opts.tab).
  peopleOnOpen(opts.tab === 'people' ? 'people' : 'notes');
  if (!$('#memory').open) $('#memory').showModal();
  if (opts.focus) {
    const card = document.querySelector(`#mem-list .mem[data-mem="${opts.focus}"]`);
    for (const id of opts.focusIds ?? []) {
      const c = document.querySelector(`#mem-list .mem[data-mem="${id}"]`);
      c?.classList.add('highlight');
      if (c) setTimeout(() => c.classList.remove('highlight'), 4000);
    }
    if (card) {
      card.scrollIntoView({ block: 'center' });
      card.classList.add('highlight');
      setTimeout(() => card.classList.remove('highlight'), 2500);
    } else $('#mem-error').textContent = t('That note is gone or was replaced.');
  }
}
$('#open-memory').addEventListener('click', () => openMemory());

let memSearchTimer;
$('#mem-q').addEventListener('input', () => {
  clearTimeout(memSearchTimer);
  memSearchTimer = setTimeout(loadMemories, 250);
});
$('#mem-kind').addEventListener('change', loadMemories);

// Phase 76: how fading works, in words (the same rule as the server's decayText, in the app language).
const FADE_HALF_LIFE = { never: 0, slow: 365, normal: 120 };
function decayHalfLife() {
  const f = $('#mem-fade').value;
  return f === 'custom' ? Number($('#mem-halflife').value) : (FADE_HALF_LIFE[f] ?? 0);
}
function decayWords(halfLifeDays, minStanding = 0.5) {
  if (!halfLifeDays) return t('Nothing fades: every note weighs the same however old it is. Notes that match what you say come first; pinned notes, promises and dates always count.');
  return t("A note's weight halves every {days} days since it happened or was last used. Notes that match what you say always come to mind, just ranked lower when old; others stay out once they are older than about {out} days. Pinned notes, open promises and dates never fade.", { days: halfLifeDays, out: Math.round(halfLifeDays * Math.log2(1 / Math.max(0.001, minStanding))) });
}
/** Phase 114 (§3.4): a half-life in the unit people use: days, weeks, months or years. */
function fadeWords(days) {
  if (days < 14) return days === 1 ? t('1 day') : t('{n} days', { n: days });
  if (days < 61) return t('{n} weeks', { n: Math.round(days / 7) });
  if (days < 730) return t('{n} months', { n: Math.round(days / 30.4) });
  return t('{n} years', { n: Math.round((days / 365) * 10) / 10 });
}
function showDecay() {
  const custom = $('#mem-fade').value === 'custom';
  $('#mem-halflife-row').hidden = !custom;
  $('#mem-halflife-n').textContent = fadeWords(Number($('#mem-halflife').value));
  $('#mem-decay-text').textContent = decayWords(decayHalfLife(), state.memDecay?.minStanding ?? 0.5);
}
$('#mem-fade').addEventListener('change', showDecay);
$('#mem-halflife').addEventListener('input', showDecay);

const MEM_KIND_LABEL = { fact: 'about you', self: 'about Sara', date: 'date', reflection: 'noticed', summary: 'conversation note', decision: 'decided together', promise: 'promise', milestone: 'your story', lesson: 'lesson from a run' };
const fmtOnDate = (d) => {
  const [y, m, day] = d.length === 5 ? [null, ...d.split('-')] : d.split('-');
  const s = new Date(Date.UTC(2000, Number(m) - 1, Number(day), 12)).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return y ? `${s}, ${y}` : t('every year on {date}', { date: s });
};

/** A memory's day (YYYY-MM-DD) in the app language: "29 Oct 2026". */
const memDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : d ?? '');

async function loadUpcoming() {
  const box = $('#mem-upcoming');
  const kind = $('#mem-kind').value;
  if ((kind && kind !== 'date') || $('#mem-q').value.trim()) return void (box.hidden = true);
  const up = await api('/memories/upcoming').catch(() => []);
  const soon = up.filter((u) => u.inDays <= 30);
  box.hidden = !soon.length;
  box.replaceChildren(
    el('strong', '', t('Coming up: ')),
    document.createTextNode(soon.map((u) => `${u.content} (${inDaysWords(u.inDays)}${u.years ? `, ${u.years === 1 ? t('1 year') : t('{n} years', { n: u.years })}` : ''})`).join(' · ')),
  );
}

$('#mem-add').addEventListener('click', async () => {
  $('#mem-error').textContent = '';
  const content = $('#mem-new').value.trim();
  const date = $('#mem-new-date').value; // YYYY-MM-DD
  try {
    await api('/memories', { method: 'POST', body: date ? { kind: 'date', content, onDate: $('#mem-new-yearly').checked ? date.slice(5) : date } : { kind: 'fact', content } });
    $('#mem-new').value = '';
    $('#mem-new-date').value = '';
    memDateChip?.sync();
    await loadMemories();
  } catch (err) {
    $('#mem-error').textContent = err.message;
  }
});

$('#mem-reflect').addEventListener('click', async () => {
  $('#mem-reflect-status').textContent = t('Looking back…');
  try {
    const { result } = await api('/memories/reflect', { method: 'POST', body: {} });
    const m = /noticed (\d+), replaced (\d+)/.exec(result);
    $('#mem-reflect-status').textContent = m ? t('Done. New things noticed: {noticed} · notes replaced: {replaced}.', { noticed: m[1], replaced: m[2] }) : result;
    await loadMemories();
  } catch (err) {
    $('#mem-reflect-status').textContent = err.message;
  }
});

async function loadMemories() {
  void loadUpcoming();
  const params = new URLSearchParams();
  // Phase 76: "Pinned" is a filter, not a kind.
  if ($('#mem-kind').value === 'pinned') params.set('pinned', '1');
  else if ($('#mem-kind').value) params.set('kind', $('#mem-kind').value);
  if ($('#mem-q').value.trim()) params.set('q', $('#mem-q').value.trim());
  const list = await api(`/memories?${params}`);
  const box = $('#mem-list');
  if (!list.length) {
    box.replaceChildren(emptyState('memory', $('#mem-q').value.trim() ? t('Nothing matches.') : t('Nothing yet. Sara writes notes as you talk.')));
    return;
  }
  box.replaceChildren(...list.map(memoryCard));
}
// Phase 32's timeline grew into its own page (Phase 53): Your story.
$('#mem-timeline').addEventListener('click', () => {
  $('#memory').close();
  void openStory();
});

function memoryCard(m) {
  const card = document.createElement('div');
  card.className = 'mem';
  card.dataset.mem = String(m.id);
  const head = document.createElement('div');
  head.className = 'mem-head';
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = t(MEM_KIND_LABEL[m.kind] ?? m.kind);
  const date = document.createElement('span');
  date.textContent = (m.kind === 'date' && m.onDate ? fmtOnDate(m.onDate) : memDay(m.happenedOn)) + (m.kind === 'promise' && m.onDate ? ` · ${t('due {date}', { date: fmtOnDate(m.onDate) })}` : '') + (m.kind === 'promise' && m.resolvedAt ? ` · ${t('kept ✓')}` : '') + (m.edited ? ` · ${t('edited')}` : '');
  if (m.supersededBy || (m.kind === 'promise' && m.resolvedAt)) card.classList.add('replaced');
  head.append(kind, date);
  // Phase 76: pinned notes never fade.
  if (m.pinned) head.append(el('span', 'mem-pinned', t('pinned')));
  if (m.source) {
    const link = document.createElement('a');
    link.href = '#';
    // Phase 51: learned from imported history: says where ("from your ChatGPT history (date)").
    link.textContent = m.importedFrom ? `${t('from your')} ${m.importedFrom} ${t('history')} (${memDay(m.happenedOn)}): “${m.source.title}”` : t('from “{title}”', { title: m.source.title });
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      $('#memory').close();
      await openConversation(m.source.conversationId);
      const target = document.querySelector(`#messages [data-id="${m.source.fromId ?? m.source.messageId}"]`) ?? document.querySelector(`#messages [data-id="${m.source.messageId}"]`);
      if (target) {
        target.scrollIntoView({ block: 'center' });
        target.classList.add('highlight');
        setTimeout(() => target.classList.remove('highlight'), 2500);
      }
    });
    head.append(link);
  } else if (m.conversationId) {
    const gone = document.createElement('span');
    gone.textContent = t('source conversation deleted');
    head.append(gone);
  }
  const body = document.createElement('div');
  body.className = 'mem-text';
  body.textContent = m.content;
  card.append(head, body);
  if (m.evidence) {
    const ev = document.createElement('div');
    ev.className = 'mem-evidence';
    ev.textContent = m.sourceDocId ? `📄 ${t('From a document in her library')}: “${m.evidence}”` : m.evidence === 'You added this.' ? t('You added this.') : m.kind === 'reflection' || m.kind === 'lesson' ? m.evidence : ['decision', 'promise', 'milestone'].includes(m.kind) ? `“${m.evidence}”` : `${m.kind === 'self' ? t('She said') : t('You said')}: “${m.evidence}”`;
    if (m.sourceDocId) {
      ev.classList.add('linkish');
      ev.addEventListener('click', () => {
        $('#memory').close();
        void openLibrary(m.sourceDocId);
      });
    }
    card.append(ev);
  }
  if (m.supersededBy) {
    const note = el('div', 'mem-evidence', t('Replaced by a newer note, so she no longer uses this one. '));
    card.append(note);
  }
  const row = document.createElement('div');
  row.className = 'row';
  const mk = (label, fn, ghost = true) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (ghost) b.className = 'ghost';
    b.addEventListener('click', fn);
    return b;
  };
  if (m.kind === 'promise') {
    row.append(
      mk(m.resolvedAt ? t('Open again') : t('Kept ✓'), async () => {
        await api(`/memories/${m.id}`, { method: 'PATCH', body: { resolved: !m.resolvedAt } });
        await loadMemories();
      }),
    );
  }
  // Phase 76: pin so it never fades (and is always a candidate, still under the budget).
  const pin = mk(m.pinned ? t('Unpin') : t('Pin'), async () => {
    try {
      await api(`/memories/${m.id}`, { method: 'PATCH', body: { pinned: !m.pinned } });
      await loadMemories();
    } catch (err) {
      $('#mem-error').textContent = err.message;
    }
  });
  pin.setAttribute('aria-pressed', String(Boolean(m.pinned)));
  pin.title = m.pinned ? t('Pinned: this note never fades. Press to let it fade like the others.') : t('Pin this note so it never fades.');
  row.append(pin);
  if (m.supersededBy) {
    row.append(
      mk(t('Use it again'), async () => {
        await api(`/memories/${m.id}`, { method: 'PATCH', body: { supersededBy: null } });
        await loadMemories();
      }),
    );
  }
  row.append(
    mk(t('Correct'), () => {
      const ta = document.createElement('textarea');
      ta.rows = 3;
      ta.value = m.content;
      body.replaceWith(ta);
      let dateIn = null;
      if (m.kind === 'date') {
        dateIn = document.createElement('input');
        dateIn.type = 'date';
        dateIn.value = m.onDate?.length === 10 ? m.onDate : `2000-${m.onDate}`;
        dateIn.setAttribute('aria-label', t('Date'));
        ta.after(dateIn);
        // T172 (E2): the date fix-up as a chip (a yearly date shows its day and month, not the year 2000).
        dateChip(dateIn, t, { yearly: () => m.onDate?.length !== 10, clear: false });
      }
      row.replaceChildren(
        mk(
          t('Save'),
          async () => {
            try {
              const body = { content: ta.value.trim() };
              if (dateIn?.value) body.onDate = m.onDate?.length === 10 ? dateIn.value : dateIn.value.slice(5);
              await api(`/memories/${m.id}`, { method: 'PATCH', body });
              await loadMemories();
            } catch (err) {
              $('#mem-error').textContent = err.message;
            }
          },
          false,
        ),
        mk(t('Cancel'), loadMemories),
      );
      ta.focus();
    }),
    mk(t('Delete'), async () => {
      if (!confirm(t('Delete this memory?'))) return;
      await api(`/memories/${m.id}`, { method: 'DELETE' });
      await loadMemories();
    }),
    mk(t('Forget'), async () => {
      const ask = m.kind === 'summary'
        ? t('Forget this? The note is deleted and the messages this summary covers will be hidden from Sara for good (you can still see them). Summaries and notes that mention it are removed and rewritten.')
        : t('Forget this? The note is deleted and the message it came from, and later messages that mention it, will be hidden from Sara for good (you can still see them). Summaries and notes that mention it are removed and rewritten.');
      if (!confirm(ask)) return;
      const r = await api(`/memories/${m.id}/forget`, { method: 'POST', body: {} });
      $('#mem-reflect-status').textContent = r?.hiddenMessages ? [t('Forgotten: {hiddenMessages} message(s) hidden from her.', { hiddenMessages: r.hiddenMessages.length }), r.files?.length ? (r.files.length === 1 ? t('Lines about it were also removed from 1 notes file she wrote herself.') : t('Lines about it were also removed from {n} notes file(s) she wrote herself.', { n: r.files.length })) : ''].filter(Boolean).join(' ') : '';
      await loadMemories();
    }),
  );
  card.append(row);
  return card;
}

onSave($('#memory'), async () => {
  $('#mem-error').textContent = '';
  await api('/memory/settings', {
    method: 'PUT',
    body: {
      enabled: $('#mem-enabled').checked,
      quietMinutes: Number($('#mem-quiet').value),
      injectBudgetChars: Number($('#mem-budget').value),
      fade: $('#mem-fade').value,
      recall: $('#mem-recall').value,
      sharing: $('#mem-sharing').value,
      // Phase 76: the half-life only counts for "Custom"; the presets set their own.
      ...($('#mem-fade').value === 'custom' ? { decay: { halfLifeDays: Number($('#mem-halflife').value) } } : {}),
    },
  });
});
autoSave($('#memory'));

// ---------- web search settings ----------
// G11: where each key service hands out its key (getting one is the owner's: sign up, paste it here).
const SEARCH_KEY_PAGES = { brave: 'https://brave.com/search/api/', tavily: 'https://app.tavily.com/', exa: 'https://dashboard.exa.ai/api-keys', ollama: 'https://ollama.com/settings/keys' };
const searchNames = { brave: 'Brave Search', tavily: 'Tavily', exa: 'Exa', ollama: 'Ollama', searxng: 'SearXNG' };
function searchRows() {
  const p = $('#search-provider').value;
  $('#search-key-row').hidden = !p || p === 'searxng';
  $('#search-url-row').hidden = p !== 'searxng';
  $('#search-key-get').hidden = !SEARCH_KEY_PAGES[p];
  if (SEARCH_KEY_PAGES[p]) $('#search-key-get').href = SEARCH_KEY_PAGES[p];
}
$('#search-provider').addEventListener('change', searchRows);

// G11: one plain line that says which search is in use (or that none runs).
function searchInUse(s) {
  const name = searchNames[s.provider] ?? s.provider;
  if (!s.provider) return t('In use: none. No search runs until you set one up.');
  if (s.provider === 'searxng' && s.local) return t('In use: SearXNG on this computer ({address}).', { address: s.url.replace(/^https?:\/\//, '').replace(/\/$/, '') });
  if (s.provider === 'searxng') return s.ready ? t('In use: your SearXNG server at {url}.', { url: s.url }) : t('SearXNG is chosen but has no address yet, so no search runs.');
  return s.ready ? t('In use: {name}, with your key.', { name }) : t('{name} is chosen but has no key yet, so no search runs.', { name });
}

// G11: "Set up search on this computer": a SearXNG container where Docker or Podman runs.
const LOCAL_STEPS = { pull: () => t('Downloading SearXNG (about 200 MB)…'), start: () => t('Starting it…'), wait: () => t('Waiting for its first answer…') };
let localPoll = null;
function renderLocalSearch(l) {
  const busy = l.job && !['done', 'failed'].includes(l.job.step);
  $('#search-local-go-row').hidden = !l.engine || busy || l.inUse;
  $('#search-local-remove-row').hidden = busy || l.container === 'none';
  if (!l.engine) {
    const stopped = l.tried?.find((x) => x.why === 'stopped');
    $('#search-local-lead').textContent = stopped
      ? t('{engine} is installed but not running. Start it and open this page again, or use a key below.', { engine: stopped.engine === 'podman' ? 'Podman' : 'Docker' })
      : t('Search on this computer needs Docker or Podman, and neither is here. Use a key from a search service below instead.');
    $('#search-local-consent').hidden = true;
  } else {
    $('#search-local-lead').textContent = t('Free, no key and no account: a SearXNG search runs here in Docker or Podman, and only this computer can reach it.');
  }
  const st = $('#search-local-status');
  if (busy) st.textContent = LOCAL_STEPS[l.job.step]?.() ?? '';
  else if (l.job?.step === 'failed') st.textContent = `${t('It did not start: {step}.', { step: { pull: t('the download failed'), start: t('the container would not start'), wait: t('it never answered a search') }[l.job.failedAt] ?? '' })}${l.job.detail ? ` ${l.job.detail}` : ''}`;
  else if (l.inUse) st.textContent = l.container === 'running' ? t('Running in {engine}.', { engine: l.engine === 'podman' ? 'Podman' : 'Docker' }) : t('Set up, but its container is not running. Start {engine}, or set it up again.', { engine: l.engine === 'podman' ? 'Podman' : 'Docker' });
  else st.textContent = '';
  clearTimeout(localPoll);
  if (busy) localPoll = setTimeout(() => void refreshLocalSearch(), 1500);
}
async function refreshLocalSearch() {
  const l = await api('/search/local').catch(() => null);
  if (!l) return;
  renderLocalSearch(l);
  if (l.job?.step === 'done' || l.inUse) {
    const s = await api('/search');
    $('#search-inuse').textContent = searchInUse(s);
  }
  if (l.job?.step === 'done') {
    l.job = null;
    void loadSearch();
  }
}
$('#search-local-go').addEventListener('click', async () => {
  const r = await api('/search/local', { method: 'POST', body: {} }).catch((err) => ($('#search-local-status').textContent = err.message, null));
  if (!r?.consent) return;
  const c = r.consent;
  $('#search-local-card').textContent = t('{engine} downloads the SearXNG image ({image}, about {sizeMb} MB) and runs it on {address}, which only this computer can reach. It starts again with {engine}. Your searches then go from this computer to search engines such as Google, Bing and DuckDuckGo, without an account or key.', c);
  $('#search-local-consent').hidden = false;
  $('#search-local-go-row').hidden = true;
  $('#search-local-yes').focus();
});
$('#search-local-no').addEventListener('click', () => {
  $('#search-local-consent').hidden = true;
  $('#search-local-go-row').hidden = false;
});
$('#search-local-yes').addEventListener('click', async () => {
  $('#search-local-consent').hidden = true;
  const r = await api('/search/local', { method: 'POST', body: { confirm: true } }).catch((err) => ($('#search-local-status').textContent = err.message, null));
  if (r) void refreshLocalSearch();
});
$('#search-local-remove').addEventListener('click', async () => {
  await api('/search/local', { method: 'DELETE' }).catch((err) => ($('#search-local-status').textContent = err.message));
  await loadSearch();
});

// Phase 114 (PL1c, S7): the services as choice cards, the free one first, each saying if it needs a key.
let searchCards = null;
async function loadSearch() {
  const s = await api('/search');
  $('#search-provider').value = s.provider ?? '';
  searchCards ??= choices($('#search-provider'), [
    { value: 'searxng', label: 'SearXNG', tag: t('Free · no key'), meaning: t('Your own search server; nothing to sign up for.') },
    { value: 'brave', label: 'Brave Search', tag: t('Needs a key'), meaning: t('A free monthly allowance with a key from Brave.') },
    { value: 'ollama', label: t('Ollama web search'), tag: t('Needs a key'), meaning: t('Uses your Ollama account key.') },
    { value: 'tavily', label: 'Tavily', tag: t('Needs a key'), meaning: t('Made for AI research; a free monthly allowance.') },
    { value: 'exa', label: 'Exa', tag: t('Needs a key'), meaning: t('Search made for AI; a free allowance to start.') },
    { value: '', label: t('Off'), meaning: t('She can still open pages you give her.') },
  ], { kind: 'cards', label: t('Search service') });
  searchCards.sync();
  $('#search-url').value = s.url;
  $('#search-key').value = '';
  searchRows();
  $('#search-inuse').textContent = searchInUse(s);
  $('#search-inuse').classList.toggle('search-inuse-on', Boolean(s.ready));
  $('#search-status').textContent = s.provider ? (s.ready ? t('Ready.') : t('Needs a key or URL.')) : t('Off: Sara can still open web pages you or she knows the address of.');
  void refreshLocalSearch();
}

async function saveSearch() {
  const provider = $('#search-provider').value;
  const body = { provider: provider || null };
  if (provider === 'searxng') body.url = $('#search-url').value.trim();
  const key = $('#search-key').value.trim();
  if (key) body.apiKey = key;
  await api('/search', { method: 'PUT', body });
}

// ---------- MCP settings ----------
function mcpRows() {
  const http = $('#mcp-transport').value === 'http';
  const recipe = Boolean($('#mcp-add').dataset.recipe);
  $('#mcp-command-row').hidden = http || recipe;
  $('#mcp-args-row').hidden = http || recipe;
  $('#mcp-url-row').hidden = !http || recipe;
  for (const id of ['#mcp-preset-row', '#mcp-transport-row', '#mcp-secrets-row']) $(id).hidden = recipe;
  $('#mcp-recipe-fields').hidden = !recipe;
}

// B2: a server from the Sara Store is edited through its own settings (saved values shown; secrets as
// "Saved" with Replace); its type and command stay the Store's.
function mcpRecipeForm(m) {
  const box = $('#mcp-recipe-fields');
  if (!m?.recipe) {
    delete $('#mcp-add').dataset.recipe;
    box.replaceChildren();
    mcpRows();
    return;
  }
  $('#mcp-add').dataset.recipe = m.name;
  const note = el('p', 'muted small', t('This one came from the {brand} Store: change its settings here. Its type and command stay as the Store set them.'));
  const rows = m.recipe.fields.map((f) => {
    const label = el('label', 'mcp-field');
    label.append(document.createTextNode(`${f.label} `));
    const input = document.createElement('input');
    input.dataset.key = f.key;
    if (f.secret) {
      input.type = 'password';
      input.autocomplete = 'new-password';
      if (f.saved) {
        input.hidden = true;
        const saved = el('span', 'muted', t('Saved'));
        const replace = el('button', 'ghost', t('Replace'));
        replace.type = 'button';
        replace.addEventListener('click', () => { saved.hidden = true; replace.hidden = true; input.hidden = false; input.focus(); });
        label.append(saved, replace);
      }
    } else {
      input.type = f.kind === 'url' ? 'url' : 'text';
      input.value = f.value ?? '';
    }
    label.append(input);
    if (f.tip) label.append(el('small', 'muted', f.tip));
    return label;
  });
  box.replaceChildren(note, ...rows);
  mcpRows();
}
$('#mcp-transport').addEventListener('change', mcpRows);
$('#mcp-name').addEventListener('input', () => { if ($('#mcp-add').dataset.recipe && $('#mcp-add').dataset.recipe !== $('#mcp-name').value.trim()) mcpRecipeForm(null); });

function renderMcp(list) {
  const box = $('#mcp-list');
  if (!list.length) {
    box.replaceChildren(emptyState({ icon: 'plug', text: t('No other programs connected yet.'), why: t('Each one gives her new tools; they show up in Tools and approvals.'), howto: true }));
    return;
  }
  box.replaceChildren(
    ...list.map((m) => {
      const card = document.createElement('div');
      card.className = 'mcp';
      card.dataset.server = m.name;
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = m.name;
      const st = document.createElement('small');
      // A server that only waits for its sign-in is not an error: the sign-in row says what to do.
      const waitsForSignIn = m.status === 'error' && m.signIn?.needed && !m.signIn?.signedIn;
      st.className = waitsForSignIn ? '' : `st-${m.status}`;
      st.textContent = m.status === 'ready' ? t('connected · tools: {n}', { n: m.tools.length }) : waitsForSignIn ? t('Sign-in needed') : m.status;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'ghost';
      edit.textContent = t('Edit');
      edit.addEventListener('click', () => {
        $('#mcp-add').open = true;
        $('#mcp-name').value = m.name;
        $('#mcp-transport').value = m.transport;
        $('#mcp-command').value = m.command ?? '';
        $('#mcp-args').value = (m.args ?? []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
        $('#mcp-url').value = m.url ?? '';
        $('#mcp-enabled').checked = m.enabled;
        $('#mcp-apps').checked = m.apps !== false;
        $('#mcp-secrets').value = '';
        $('#mcp-secrets').placeholder = `Saved: ${[...m.envKeys, ...m.headerKeys.map((h) => `header:${h}`)].join(', ') || 'none'}\nNAME=value to add/replace, NAME= to delete.`;
        mcpRecipeForm(m);
      });
      const restart = document.createElement('button');
      restart.type = 'button';
      restart.className = 'ghost';
      restart.textContent = t('Reconnect');
      restart.addEventListener('click', async () => {
        st.textContent = t('connecting…');
        renderMcp(await api(`/mcp/${m.name}/restart`, { method: 'POST', body: {} }));
        await loadTools();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost';
      del.textContent = t('Remove');
      del.addEventListener('click', async () => {
        if (!confirm(t('Remove MCP server {name} and its saved secrets?', { name: m.name }))) return;
        renderMcp(await api(`/mcp/${m.name}`, { method: 'DELETE' }));
        await loadTools();
      });
      row.append(name, st, edit, restart, del);
      card.append(row);
      // G7 (T114): Sign in / Sign out for a hosted server.
      const signIn = mcpSignInRow(m, renderMcp);
      if (signIn) card.append(signIn);
      // A sign-in that is needed says so on its own row (with the reason when it is not plain).
      if (m.error && !m.signIn?.needed) {
        const err = document.createElement('small');
        const page = 'That address answered like a web page, not a tool server. If this program needs an address of another service (like ComfyUI), put it in that setting instead.';
        err.textContent = m.error.startsWith(page) ? `${t('That address answered like a web page, not a tool server. If this program needs an address of another service (like ComfyUI), put it in that setting instead.')}${m.error.slice(page.length)}` : m.error;
        card.append(err);
      }
      return card;
    }),
  );
  // E7 (A2): the same per-server approvals choice as in Tools, on each server's card.
  void api('/tools')
    .then((d) => {
      for (const r of serverPolicyRows(d.servers, async () => { await loadTools(); renderMcp(await api('/mcp')); })) box.querySelector(`.mcp[data-server="${CSS.escape(r.querySelector('select').dataset.server)}"]`)?.append(r);
    })
    .catch(() => {});
}

async function loadMcp() {
  renderMcp(await api('/mcp'));
  mcpRows();
  // PRQ: the programs add-ons need, and *Install it for me*.
  void loadPrograms();
  // W3.2: popular free tool servers (web/mcp-catalog.js); a new one refreshes the list above.
  initMcpCatalog({ onChanged: () => void api('/mcp').then((d) => { renderMcp(d); mcpRows(); }).catch(() => {}) });
  void loadMcpCatalog();
  await loadMcpDiscovery();
}
wirePrograms();
wireIsolation();

function parseSecrets(text) {
  const env = {};
  const headers = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf('=');
    if (i <= 0) throw new Error(t('Secret lines look like NAME=value (got "{x}")', { x: line.slice(0, 30) }));
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1);
    if (k.toLowerCase().startsWith('header:')) headers[k.slice(7).trim()] = v.trim();
    else env[k] = v;
  }
  return { env, headers };
}

$('#mcp-save').addEventListener('click', async () => {
  $('#settings-error').textContent = '';
  const name = $('#mcp-name').value.trim();
  try {
    const { env, headers } = parseSecrets($('#mcp-secrets').value);
    $('#mcp-save').disabled = true;
    $('#mcp-save').textContent = t('Connecting…');
    const recipe = $('#mcp-add').dataset.recipe === name;
    const fields = Object.fromEntries([...$('#mcp-recipe-fields').querySelectorAll('input[data-key]')].map((i) => [i.dataset.key, i.value.trim()]));
    const list = await api(`/mcp/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: recipe ? { fields, enabled: $('#mcp-enabled').checked, apps: $('#mcp-apps').checked } : {
        transport: $('#mcp-transport').value,
        command: $('#mcp-command').value.trim(),
        args: $('#mcp-args').value,
        url: $('#mcp-url').value.trim(),
        enabled: $('#mcp-enabled').checked,
        apps: $('#mcp-apps').checked,
        env,
        headers,
      },
    });
    $('#mcp-secrets').value = '';
    $('#mcp-add').open = false;
    mcpRecipeForm(null);
    renderMcp(list);
    await loadTools();
  } catch (err) {
    $('#settings-error').textContent = err.message;
  } finally {
    $('#mcp-save').disabled = false;
    $('#mcp-save').textContent = t('Save and connect');
  }
});

// ---------- settings ----------
// Rendered fallback choices are suggestions, not edits. Only an explicit model-control
// change may promote them into the saved default during shared core-settings autosave.
let defaultModelRevision = 0;
let savedDefaultModelRevision = 0;
async function loadProviders() {
  state.providers = await api('/providers');
}

function refreshModelSettings() {
  renderProviders();
  void loadModels();
  if (todayOpen()) void loadChecklist();
}
$('#connect-model').addEventListener('click', async () => {
  if (isMember()) return;
  try {
    await openModelSetup(await api('/setup?detect'));
  } catch (err) {
    $('#settings-error').textContent = err.message;
  }
});

function renderProviders() {
  const { providers, presets } = state.providers;
  $('#model-empty').hidden = Boolean(providers.length);
  $('#model-configured').hidden = !providers.length;
  $('#connect-model').hidden = isMember();
  const list = $('#provider-list');
  if (!providers.length) {
    list.replaceChildren(emptyState({ icon: 'server', text: t('No providers yet. Sign in to a subscription above, or add one below.'), howto: true }));
  } else {
    list.replaceChildren(
      ...providers.map((p) => {
        const row = document.createElement('div');
        row.className = 'provider';
        const name = document.createElement('span');
        name.textContent = p.label;
        const info = document.createElement('small');
        info.textContent = providerWhere(p);
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'ghost';
        edit.textContent = t('Edit');
        edit.addEventListener('click', () => fillProviderForm(p));
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ghost';
        del.textContent = t('Remove');
        del.addEventListener('click', async () => {
          if (!confirm(t('Remove {label}? Its saved key is deleted too.', { label: p.label }))) return;
          state.providers = await api(`/providers/${p.id}`, { method: 'DELETE' });
          renderProviders();
        });
        row.append(name, info, edit, del);
        return p.modelList ? providerListCard(p, row) : row;
      }),
    );
  }

  // UX 24: subscriptions (Claude, ChatGPT, Grok) sign in under Settings → Models & usage → Subscriptions and
  // add themselves; as a form template they'd make a broken provider.
  $('#preset').replaceChildren(
    new Option(t('Custom…'), ''),
    ...presets.filter((p) => !SUBSCRIPTION_KINDS.has(p.kind)).map((p) => new Option(p.label, p.id)),
  );

  const dp = $('#default-provider');
  dp.replaceChildren(...providers.map((p) => new Option(p.label, p.id)));
  dp.value = state.providers.defaultProviderId ?? providers[0]?.id ?? '';
  $('#default-model').value = state.providers.defaultModel ?? '';
}

/**
 * Phase 56: a provider's model list under its row: when it was checked, ↻ Refresh, keep it up to
 * date, and for an Ollama: offer every Ollama Cloud model, remove retired cloud models.
 */
function providerListCard(p, row) {
  const box = el('div', 'provider-card');
  const line = el('div', 'provider-models muted small');
  line.dataset.noauto = '';
  const status = el('span', '', checkedAgo(p.modelList.checkedAt) || t('not checked yet'));
  const refresh = el('button', 'ghost small', `↻ ${t('Refresh')}`);
  refresh.type = 'button';
  refresh.title = t('Check for new models now');
  refresh.addEventListener('click', async () => {
    status.textContent = t('Checking…');
    try {
      const v = await modelViewFor(p.id, true);
      const n = v.entries.filter((e) => e.new).length;
      status.textContent = [v.models.length === 1 ? t('1 model available') : t('{n} models available', { n: v.models.length }), n ? t('{n} new', { n }) : '', checkedAgo(v.checkedAt), v.error ?? ''].filter(Boolean).join(' · ');
    } catch (err) {
      status.textContent = err.message;
    }
  });
  const opts = p.modelList.options;
  const toggle = (key, label, tip) => {
    const lab = el('label', 'row');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(opts[key]);
    cb.addEventListener('change', async () => {
      status.textContent = t('Saving…');
      try {
        const v = await api(`/providers/${p.id}/models/options`, { method: 'PUT', body: { [key]: cb.checked } });
        opts[key] = cb.checked;
        modelCache.set(p.id, Promise.resolve(v));
        status.textContent = `${t('Saved')} · ${checkedAgo(v.checkedAt)}`;
      } catch (err) {
        cb.checked = !cb.checked;
        status.textContent = err.message;
      }
    });
    const q = el('button', 'tip', '?');
    q.type = 'button';
    q.dataset.tip = tip;
    lab.append(cb, document.createTextNode(` ${label} `), q);
    return lab;
  };
  // T45: "checked 2 h ago ↻ Refresh" stays together; on a narrow phone it drops under the label as one line.
  const checked = el('span', 'provider-checked');
  checked.append(status, refresh);
  line.append(el('span', '', `${t('Model list')}: `), checked);
  const switches = el('div', 'provider-switches small');
  switches.dataset.noauto = '';
  switches.append(toggle('keepCurrent', t('Keep the model list up to date'), t('Sara checks this list once a day: new models show up marked New, retired ones disappear. Off: the list only changes when you press Refresh.')));
  if (opts.daemon) {
    switches.append(
      toggle('ollamaCloud', t('Use Ollama Cloud models'), t('Cloud models run on ollama.com and are billed to the account this Ollama is signed in to. Shows them all (picking one adds it there first). Off by default for extra Saras on a shared server.')),
      toggle('removeRetired', t('Remove retired cloud models from Ollama'), t('When Ollama Cloud retires a model, also remove it from this Ollama (it is hidden either way). Only cloud models are removed, never models downloaded to that computer.')),
    );
  }
  box.append(row, line, switches);
  return box;
}

/** Plain-language "where is this" line for a provider. */
function providerWhere(p) {
  if (p.kind === 'chatgpt') return 'your ChatGPT plan';
  if (p.kind === 'claude-code') return 'your Claude subscription';
  if (p.kind === 'grok-cli') return 'your Grok subscription';
  let host = '';
  try {
    host = new URL(p.baseUrl).host;
  } catch {
    host = p.baseUrl;
  }
  const where = /^(127\.0\.0\.1|localhost)(:|$)/.test(host) ? t('on the server') : host;
  const key = p.needsKey ? (p.hasKey ? ', key saved' : ', key missing') : '';
  return `${where}${key}`;
}

const SUBSCRIPTION_KINDS = new Set(['chatgpt', 'claude-code', 'grok-cli']);
function fillProviderForm(p) {
  $('#add-provider').open = true;
  $('#p-id').value = p.id ?? '';
  $('#p-label').value = p.label ?? '';
  $('#p-kind').value = p.kind ?? 'openai-compatible';
  $('#p-url').value = p.baseUrl ?? '';
  $('#p-key').value = '';
  $('#p-local').checked = Boolean(p.local);
  $('#p-needs-key').checked = Boolean(p.needsKey);
}

$('#preset').addEventListener('change', () => {
  const preset = state.providers.presets.find((p) => p.id === $('#preset').value);
  fillProviderForm(preset ?? {});
});

$('#p-save').addEventListener('click', async () => {
  $('#settings-error').textContent = '';
  const id = $('#p-id').value.trim();
  const body = {
    label: $('#p-label').value.trim() || id,
    kind: $('#p-kind').value,
    baseUrl: $('#p-url').value.trim(),
    local: $('#p-local').checked,
    needsKey: $('#p-needs-key').checked,
  };
  const key = $('#p-key').value.trim();
  if (key) body.apiKey = key;
  try {
    state.providers = await api(`/providers/${encodeURIComponent(id)}`, { method: 'PUT', body });
    $('#p-key').value = '';
    $('#add-provider').open = false;
    renderProviders();
    // UX 16: Which model does what lists providers too: rebuild it so the new one is there.
    void renderRoutes().catch(() => {});
  } catch (err) {
    $('#settings-error').textContent = err.message;
  }
});

// Model lists per provider, fetched once per Settings visit. Phase 56: the server keeps each list
// current (new models marked, retired ones gone, Ollama Cloud models not added yet in their group).
const modelCache = new Map();
function modelViewFor(providerId, fresh = false) {
  if (fresh) modelCache.delete(providerId);
  if (!modelCache.has(providerId)) {
    const req = fresh ? api(`/providers/${providerId}/models/refresh`, { method: 'POST' }) : api(`/providers/${providerId}/models`);
    modelCache.set(providerId, req.then((r) => ({ ...r, entries: r.entries ?? r.models.map((id) => ({ id })) })).catch((err) => { modelCache.delete(providerId); throw err; }));
  }
  return modelCache.get(providerId);
}
async function modelsFor(providerId) {
  return (await modelViewFor(providerId)).models;
}
/** "checked 3 h ago" for a list's last check. */
function checkedAgo(iso) {
  if (!iso) return '';
  const ms = Date.now() - Date.parse(iso);
  if (ms < 90_000) return t('checked just now');
  if (ms < 90 * 60_000) return t('checked {n} min ago', { n: Math.round(ms / 60_000) });
  if (ms < 36 * 3600_000) return t('checked {n} h ago', { n: Math.round(ms / 3600_000) });
  return t('checked {n} days ago', { n: Math.round(ms / 86_400_000) });
}
/**
 * Fills a model <select> from a provider's list: its models (new ones marked), then the Ollama Cloud
 * models not added to that Ollama yet in their own group. `current` stays listed even if retired.
 */
function fillModelOptions(sel, view, current, { blank = '', pick = '' } = {}) {
  const opt = (e) => new Option(e.id === pick ? `${e.id}  · ${t('picked for you')}` : e.new ? `${e.id}  · ${t('New')}` : e.id, e.id);
  // Phase 114 (F5): Ollama's own models and its Ollama Cloud models in two groups (the pick first).
  const isCloud = (e) => CLOUD_TAG.test(e.id);
  const first = (list) => [...list.filter((e) => e.id === pick), ...list.filter((e) => e.id !== pick)];
  const here = first(view.entries.filter((e) => !isCloud(e) && !e.unpulled));
  const cloudPulled = first(view.entries.filter((e) => isCloud(e) && !e.unpulled));
  const cloud = view.entries.filter((e) => e.unpulled);
  const known = view.entries.some((e) => e.id === current);
  const group = (label, list) => {
    const g = document.createElement('optgroup');
    g.label = label;
    g.append(...list.map(opt));
    return g;
  };
  const items = [...(blank ? [new Option(blank, '')] : []), ...(current && !known ? [new Option(current, current)] : [])];
  if (here.length && cloudPulled.length) items.push(group(t('On this computer'), here), group(t('Ollama Cloud'), cloudPulled));
  else items.push(...here.map(opt), ...cloudPulled.map(opt));
  if (cloud.length) items.push(group(t('Ollama Cloud (added when you pick one)'), cloud));
  sel.replaceChildren(...items);
}
/** Phase 114 (F4): the count of a provider's list in words, the same everywhere. */
const modelCountWords = (view, providerId) => countWords(modelCounts(view.models), Boolean(state.providers?.providers?.find((p) => p.id === providerId)?.local), t);

/**
 * A model chooser: a list of the provider's models plus "Other (type a name)…".
 * Returns { el, value(), load(providerId, current) }.
 */
/** `kind` 'embedding' lists the provider's embedding models (Meaning search) instead of its chat models. */
function modelChooser(kind) {
  const wrap = el('span', 'model-chooser');
  const sel = document.createElement('select');
  const input = document.createElement('input');
  input.placeholder = t('model name');
  input.hidden = true;
  const note = el('small', 'muted', '');
  // Phase 56: check this provider's list for new models now.
  const refresh = el('button', 'ghost small model-refresh', '↻');
  refresh.type = 'button';
  refresh.title = t('Check for new models now');
  refresh.setAttribute('aria-label', t('Check for new models now'));
  refresh.hidden = true;
  wrap.append(sel, input, refresh, note);
  sel.addEventListener('change', () => {
    input.hidden = sel.value !== '__other';
    if (!input.hidden) input.focus();
  });
  let shown = '';
  const api_ = {
    el: wrap,
    value: () => (sel.value === '__other' ? input.value.trim() : sel.value),
    async load(providerId, current = '', fresh = false) {
      note.textContent = '';
      shown = providerId;
      refresh.hidden = !providerId;
      if (!providerId) {
        sel.replaceChildren();
        sel.hidden = true;
        input.hidden = true;
        return;
      }
      sel.hidden = false;
      sel.replaceChildren(new Option(t('Loading models…'), ''));
      try {
        const all = await modelViewFor(providerId, fresh);
        // S4: Meaning search needs an embedding model; chat models do not belong in its list.
        const view = kind === 'embedding' ? { ...all, models: all.embedding ?? [], entries: (all.embedding ?? []).map((id) => ({ id })), retired: [] } : all;
        fillModelOptions(sel, view, current, { blank: current ? '' : t('Choose a model…') });
        sel.append(new Option(t('Other (type a name)…'), '__other'));
        sel.value = current || (view.models.length ? '' : '__other');
        refresh.title = `${t('Check for new models now')}${view.checkedAt ? ` (${checkedAgo(view.checkedAt)})` : ''}`;
        if (fresh) note.textContent = ` ${checkedAgo(view.checkedAt)}${view.error ? ` · ${view.error}` : ''}`;
      } catch (err) {
        sel.replaceChildren(new Option(t('Other (type a name)…'), '__other'));
        sel.value = '__other';
        input.value = current;
        note.textContent = ` ${t("Couldn't load models: {message}", { message: err.message })}`;
      }
      input.hidden = sel.value !== '__other';
    },
  };
  refresh.addEventListener('click', () => {
    if (shown) void api_.load(shown, api_.value(), true);
  });
  return api_;
}

async function loadModels(fresh) {
  const id = $('#default-provider').value;
  const status = $('#models-status');
  const select = $('#model-select');
  if (!id) {
    status.textContent = t('Add a provider first.');
    return;
  }
  status.textContent = t('Loading models…');
  try {
    // Phase 56: the Refresh button checks the provider now; opening the page uses the kept list.
    const view = await modelViewFor(id, fresh === true);
    const models = view.models;
    const current = $('#default-model').value.trim();
    fillModelOptions(select, view, current);
    select.append(new Option(t('Other (type a name)…'), ''));
    // 3.0.3: with no saved default model, the list showed its first model as if it were the default
    // (and choosing that same model again saved nothing). Now it says so and waits for a pick.
    const none = !current && models.length > 0;
    if (none) {
      const ask = new Option(t('Pick a model…'), '');
      ask.disabled = true;
      select.prepend(ask);
    }
    select.value = none ? '' : current || models[0] || '';
    if (none) select.selectedIndex = 0;
    $('#default-model').value = none ? '' : select.value;
    $('#default-model').hidden = none || Boolean(select.value);
    select.hidden = false;
    const fresh_ = view.entries.filter((e) => e.new).length;
    status.textContent = [modelCountWords(view, id), fresh_ ? t('{n} new', { n: fresh_ }) : '', checkedAgo(view.checkedAt), view.error ?? ''].filter(Boolean).join(' · ');
    if (none) status.textContent = `${t('No default model is saved yet: pick one in this list (it is saved when you pick it).')} ${status.textContent}`;
  } catch (err) {
    select.hidden = true;
    $('#default-model').hidden = false;
    status.textContent = t("Couldn't load models: {message}", { message: err.message });
  }
}
$('#load-models').addEventListener('click', () => loadModels(true));
$('#default-model').addEventListener('change', () => { defaultModelRevision++; });
$('#default-provider').addEventListener('change', () => {
  defaultModelRevision++;
  $('#default-model').value = '';
  loadModels();
});
$('#model-select').addEventListener('change', () => {
  defaultModelRevision++;
  const v = $('#model-select').value;
  // 3.0.3: once a model is picked (and saved), the "no default model" line goes.
  const warn = t('No default model is saved yet: pick one in this list (it is saved when you pick it).');
  if (v && $('#models-status').textContent.startsWith(warn)) $('#models-status').textContent = $('#models-status').textContent.slice(warn.length).trim();
  $('#default-model').value = v;
  $('#default-model').hidden = Boolean(v);
  if (!v) $('#default-model').focus();
});

// PL2d: the Settings list of pages, its groups and search live in settings-nav.js.
initSaveChip($('#settings'), $('#settings-state'), t);
initTocSpy($('.settings-pages'), $('#settings-toc'));
initSettingsNav({ isMember, el, showSettingsTab, pageLead: (page) => pageLead(page), openSearchPlace, help: () => HELP });


// Phase 23: a "?" on every Settings page: what it's for, in plain words, and the guide.
// Page help and the ? tips live in tips.json (Phase 41), shared with the server's settings guide.
let HELP = {};
const operations = createOperations({ root: $('#operations-content'), api, isOwner: () => !isMember() && !document.body.classList.contains('demo') });
// EC3: monitoring for operators (Prometheus metrics, OpenTelemetry traces) under Operations.
const monitoring = createMonitoring({ api, isOwner: () => !isMember() && !document.body.classList.contains('demo'), copyText });
// EC10: where each server key comes from (references to external secret sources) under Operations.
const secretSourcesView = createSecretSources({ api, el, isOwner: () => !isMember() && !document.body.classList.contains('demo') });
// EC28: readiness and the restore drill, on top of the Recovery page.
const readiness = createReadiness({ api, el, isOwner: () => !isMember() && !document.body.classList.contains('demo'), openSettings: (page) => void openSettings(page), copyText });
const recovery = createRecovery({
  root: $('#recovery-content'), api,
  isOwner: () => !isMember() && !document.body.classList.contains('demo'),
  getDraft: () => $('#input').value,
  hasPendingChat: () => Boolean(state.photos?.length || state.docs?.length || state.editing || state.streaming || state.watch),
  getConversation: () => state.currentId,
  useDraft: (text) => {
    $('#input').value = text;
    $('#input').dispatchEvent(new Event('input'));
    if (todayOpen()) closeToday({ focus: false });
    if ($('#settings').open) $('#settings').close();
    $('#input').focus();
  },
});
const TIP_GUIDE_FOR = { team: 'team', planner: 'planner', memory: 'memory', 'together-dialog': 'together', studio: 'shaping', 'look-studio': 'look' };
fetch('/tips.json')
  .then((r) => r.json())
  .then((d) => {
    HELP = d.pages ?? {};
    addTips(d.tips ?? {});
  })
  .catch(() => {});
// Every page opens with a line on what it is for (from tips.json) and a link to its guide section.
// Phase 114 (PL1c, S2): one intro per page. The longer first paragraph (.page-lead) leaves the page
// and opens inside its "How do I…?" block; search still reads it.
const PAGE_LEADS = new Map();
for (const p of document.querySelectorAll('#settings .settings-page > p.page-lead')) {
  PAGE_LEADS.set(p.closest('.settings-page').dataset.page, p);
  p.remove();
}
const pageLead = (page) => PAGE_LEADS.get(page) ?? null;
function showSettingsHelp(page, open = '') {
  const [text, guide] = HELP[page] ?? ['', 'start'];
  $('#settings-page-desc').hidden = !text;
  $('#settings-help-text').textContent = t(text);
  $('#settings-help-link').href = `/help#${guide}`;
  // Phase 114 (PL1c, S3): the page's "How do I…?" block right under its one intro (web/howto.json).
  const box = $('#settings-howto');
  box.dataset.page = page;
  box.replaceChildren();
  void loadHowto().then(() => {
    if (box.dataset.page !== page) return;
    const block = howtoBlock(page, { t, open, about: pageLead(page) });
    box.replaceChildren(...(block ? [block] : []));
  });
}

function showSettingsTab(page, opts = {}) {
  if (!opts.searchResult && $('#settings-search').value) {
    $('#settings-search').value = '';
    clearSettingsSearch();
  }
  page = OLD_TABS[page] ?? page;
  if (page === 'home' || page?.startsWith('home:')) return void showSettingsHome(page.slice(5), opts);
  // SETTINGS3 S5: Apps and services, the hub of the tile pages (web/settings-services.js).
  if (page === 'co-services') return void showServices(opts);
  $('#settings-home').hidden = true;
  if ($('#settings-services')) $('#settings-services').hidden = true;
  if ($('#settings-overview')) $('#settings-overview').hidden = true;
  const pages = settingsPages();
  let pick = pages.some((p) => p.dataset.page === page) ? page : pages[0].dataset.page;
  // SETTINGS3 S2: a merged page opens its host page, scrolled to its section (its id never changed).
  const host = pages.find((p) => p.dataset.page === pick)?.dataset.host;
  const part = host && pages.some((p) => p.dataset.page === host) ? pick : '';
  if (part) pick = host;
  const shown = new Set([pick, ...pages.filter((p) => p.dataset.host === pick).map((p) => p.dataset.page)]);
  for (const p of pages) p.hidden = !shown.has(p.dataset.page);
  const entry = pages.find((p) => p.dataset.page === pick)?.dataset.tile ? 'co-services' : pick;
  for (const b of document.querySelectorAll('#settings-nav-list [data-page]')) b.setAttribute('aria-current', String(b.dataset.page === entry));
  const sec = pages.find((p) => p.dataset.page === pick);
  $('#settings-page-title').textContent = t(sec.dataset.title);
  paintCrumbs(sec);
  showSettingsHelp(pick, opts.howto ?? '');
  // S15: "Changes save by themselves" only where there is something to change.
  $('.settings-actions').toggleAttribute('data-quiet', !sec.querySelector('input:not([type=hidden]):not([type=file]), select, textarea'));
  openGroupOf(pick);
  if (pick === 'dh-updates') void loadUpdates();
  // 3.3.0: reach Sara from the phone and away from home (web/reach.js).
  // T89: Tailscale (and Use Sara away from home) is a tile of Apps and services now (web/tailscale.js).
  if (pick === 'co-tailscale') void renderTailscale($('#ts-box'), { away: $('#reach-away'), awayHead: $('#reach-away-h') });
  if (isTodoSyncPage(pick)) void renderTodoSyncPage(pick);
  if (pick === 'dh-devices') showOfflineSettings();
  // U4.25: the browser extension's switches (web/browser-ext.js).
  if (pick === 'dh-devices' && typeof loadBrowserExt === 'function') void loadBrowserExt();
  if (pick === 'dh-devices' && typeof loadSso === 'function') void loadSso();
  if (pick === 'co-phone' && !inPhoneApp(navigator.userAgent)) void renderPhoneConnect($('#reach-phone'));
  // R5: Phone calls (co-phone) and Discord's voice channel (co-discord), owner only (web/phone-calls.js).
  if ((pick === 'co-phone' || pick === 'co-discord') && !isMember()) void loadPhoneCalls();
  if (pick === 'co-phone' && !isMember()) void loadNtfy(); // T119: ntfy, her own topic
  if (pick === 'you-tickers') void loadTickerSettings(); // T130: the tickers
  if (pick === 'pj-defaults' && !isMember()) void intentLoadSettings(); // T208 A: Shaping what you want (T209 C: on Project defaults)
  if (pick === 'ab-shipping' && !isMember()) void loadShippingSettings(); // T207 B: Shipping code (T209 C: its own page in Projects & building)
  if (pick === 'you-day') void loadDayFlowSettings(); // T207 C: Your day
  if (pick === 'dh-safety') void loadSafetyCheck();
  // U4.27: Shared by friends (web/market.js), under Get more.
  if (pick === 'ab-store' && typeof loadMarket === 'function') void loadMarket();
  if (pick === 'you-briefing' && typeof loadStudyPrefs === 'function') void loadStudyPrefs();
  if (pick === 'you-briefing' && typeof loadGiftPrefs === 'function') void loadGiftPrefs();
  if (pick === 'you-briefing' && typeof loadBriefingAudio === 'function') void loadBriefingAudio();
  if (pick === 'you-briefing' && typeof loadHerWeek === 'function') void loadHerWeek(); // W1.5
  // U4.28: Editing and short video (web/media-studio.js), owner only.
  if (pick === 'her-pictures' && typeof loadMediaSettings === 'function' && !isMember()) void loadMediaSettings();
  if (pick === 'her-pictures' && !isMember()) void loadAvModule().then((m) => m.loadAvSettings(), () => undefined); // T212 E
  if (pick === 'co-phone' && typeof loadSharedSettings === 'function' && !isMember()) void loadSharedSettings(); // U4.26
  if (pick === 'co-phone' && typeof loadWearPage === 'function') void loadWearPage(); // D2
  if (pick === 'co-phone' && typeof loadContinueSettings === 'function') void loadContinueSettings(); // W1.3
  if (shown.has('dh-quality')) void loadQuality();
  // V5.1: the action timeline (web/timeline.js) under Reports.
  if (shown.has('dh-timeline') && typeof loadTimeline === 'function') void loadTimeline({ openChat: (id) => { document.querySelector('#settings')?.close(); void openConversation(id); }, openTurn: (id, mid) => { document.querySelector('#settings')?.close(); void openConversation(id).then(() => jumpToMessage(mid)); } });
  // V3.4: Fix this issue on the GitHub page (web/fix-issue.js), owner only.
  if (pick === 'ab-github' && typeof loadFixIssue === 'function' && !isMember()) {
    initFixIssue({ api });
    void loadFixIssue();
  }
  // ROADMAP_T: Self-repair on the Health page (web/repair.js).
  if (pick === 'dh-health' && typeof loadDashboard === 'function' && !isMember()) void loadDashboard(); // U5.34
  if (pick === 'dh-health' && typeof loadRepair === 'function' && !isMember()) {
    initRepair();
    void loadRepair();
  }
  if (shown.has('dh-recovery')) {
    void readiness.refresh();
    void recovery.refresh();
  }
  if (shown.has('dh-operations')) {
    void operations.refresh();
    void monitoring.refresh();
    void secretSourcesView.refresh();
  }
  if (pick === 'ab-skills') {
    void loadSkills();
    void loadLearning();
  }
  if (pick === 'ab-plugins') void loadPlugins();
  // Phase 125: Settings → Skills & tools → Get more (the Sara Store).
  if (pick === 'ab-store') void loadGetMore();
  // Phase 126: Settings → Sara → Hey Sara.
  if (pick === 'her-hey') void loadWakePage();
  if (pick === 'her-character' && typeof loadComesAcross === 'function') void loadComesAcross();
  if (pick === 'co-signal') void loadSignalPage();
  if (pick === 'co-email') void loadEmailPage();
  if (pick === 'ab-mail') {
    void loadMailAccounts();
    void loadInboxHelper();
  }
  // MAILMULTI: the same account list with "+ Add an account" on Gmail and Calendar.
  if (pick === 'ab-google' && typeof loadMailAccounts === 'function') void loadMailAccounts('#g-accounts');
  // R6 (docs/WORK_APPS.md): booking page, accounting export, Docs/Sheets and Word/Excel permissions.
  if (pick === 'you-business' || pick === 'ab-google' || pick === 'ab-mail') void loadWorkApps(pick);
  // T62: while another companion is open, what she may use of these accounts.
  if (['ab-google', 'ab-mail', 'ab-home', 'ab-github', 'co-phone'].includes(pick)) void loadCompanionAccess(pick);
  // 2026-11-28: her romantic and sexual exclusivity (only with Adult mode on).
  if (pick === 'her-relationship') void loadExclusivity();
  if (pick === 'co-whatsapp') void loadWhatsAppPage();
  if (pick === 'co-matrix') void loadMatrixPage();
  if (pick === 'co-imessage') void loadIMessagePage();
  if (pick === 'co-slack') void loadSlackPage();
  if (pick === 'co-teams') void loadTeamsPage();
  if (shown.has('ab-budgets')) void loadBudgets();
  if (pick === 'ab-persist') void loadPersistSettings();
  // Phase 123: the Short tool list and Tidy long chats cards.
  if (pick === 'ab-tools' || pick === 'models-default') void loadLean();
  if (pick === 'models-default') void paintFitness($('#model-fitness'));
  if (pick === 'you-about') void paintGuideCard();
  if (pick === 'ab-precise') void loadPreciseSettings();
  // T62: a second companion's own models, thinking, edit checks and tool rules, or the main one's (web/own-choices.js).
  if (OWN_PAGES[pick]) void paintOwnChoices(pick, { api, t, reload: OWN_RELOAD[pick] });
  if (shown.has('ab-when')) void loadWhenSettings();
  if (pick === 'you-automations') void loadAutomations();
  // U4.22: Health log switches (web/health.js).
  if (pick === 'you-knows' && typeof loadHealthSettings === 'function') void loadHealthSettings();
  if (pick === 'co-pickup') void loadPickupSettings();
  if (shown.has('co-continuity')) void Promise.all([loadSessionContinuitySettings(), loadSceneSettings()]);
  // T209 C: Coding projects, Project defaults and Code safety checks were one page; each loads its own part.
  if (pick === 'ab-projects') void Promise.all([loadCodeProjects(), loadProjectDials()]);
  if (pick === 'pj-defaults') void Promise.all([loadProjectHomeSettings(), loadPeSettings()]);
  if (pick === 'pj-safety') void Promise.all([loadSandboxGate(), loadSecPass(), loadThreatModel(), loadRedTeam()]);
  if (pick === 'ab-ssh') void loadSsh();
  if (pick === 'ab-library') void loadLibrarySettings();
  if (pick === 'ab-library' && typeof loadPhotoFolder === 'function') void loadPhotoFolder();
  if (pick === 'co-apps') void Promise.all([loadOtherApps(), loadAlexa()]);
  if (pick === 'co-agents') void loadAgents();
  // R4: the Home Screen guide on an iPhone in a Safari tab (also when the push read fails).
  if (pick === 'co-phone') renderInstallGuide($('#ph-install'));
  if (pick === 'co-hooks') void Promise.all([loadHooks(), loadEventTriggers()]);
  if (pick === 'co-computer') void loadComputer();
  if (pick === 'co-computer' && typeof refreshAlwaysAllow === 'function') void refreshAlwaysAllow();
  if (shown.has('her-import')) void loadImport();
  if (shown.has('dh-movein')) void loadMoveIn();
  if (pick === 'models-local') void loadLocalModels();
  if (pick === 'models-gpu') void loadGpuHostPage(); // T212
  if (pick === 'models-offline') void loadOfflinePageK(); // T212 K
  if (pick === 'models-mytests') void loadMyTestsPageK(); // T212 K
  if (pick === 'pj-devloop') void loadDevLoopLimits(); // T212 group A
  if (pick === 'pj-devloop') void loadLangLimitsPage(); // T212 group G
  if (pick === 'models-local' && typeof loadFreeModels === 'function') void loadFreeModels(); // W2.4
  if (pick === 'household') void loadHousehold();
  if (pick === 'household' && typeof loadPlanSettings === 'function') void loadPlanSettings();
  if (pick === 'account') void loadAccount();
  if (pick === 'dh-privacy') {
    void loadPrivacy();
    // Phase 124: the Sara Store row.
    void loadStorePrivacy();
    // V5.2: What left this server.
    if (typeof loadLedger === 'function') void loadLedger();
    if (typeof loadLegacy === 'function') void loadLegacy(); // V5.3
  }
  $('#settings-empty').hidden = true;
  $('#settings').classList.add('page-open'); // phone: show the page instead of the list
  $('.settings-pages').scrollTop = 0;
  // The dialog may open (and the page fill in) right after this: scroll once it is laid out.
  if (part) for (const wait of [0, 350]) setTimeout(() => requestAnimationFrame(() => localStorage.getItem('sara.settingsPage') === part && document.getElementById(`s3-part-${part}`)?.scrollIntoView({ block: 'start' })), wait);
  localStorage.setItem('sara.settingsPage', part || pick);
  if (opts.focus) $('#settings-page-title').focus({ preventScroll: true });
}

// V3 (docs/ops/V3_DESIGN.md §2): the Settings home, where Settings opens outside Sara Classic.
// Sara Classic opens the last page, as before.
const SETTINGS_START = () => (document.documentElement.dataset.palette === 'classic' ? (localStorage.getItem('sara.settingsPage') ?? 'her-character') : 'home');
function showSettingsHome(group = '', opts = {}) {
  for (const p of document.querySelectorAll('#settings .settings-page')) p.hidden = true;
  $('#settings-services').hidden = true;
  buildSettingsHome();
  $('#settings-home').hidden = false;
  // SETTINGS3 S6: the overview above the groups (status, needs attention, quick settings, apps, household).
  drawOverview();
  $('#settings-overview').hidden = false;
  if (!isMember()) void Promise.all([refreshServiceFacts(), api('/safety-check').then((s) => (SAFETY_NOW = s)).catch(() => null)]).then(() => !$('#settings-overview').hidden && drawOverview());
  for (const b of document.querySelectorAll('#settings-nav-list [data-page]')) b.setAttribute('aria-current', String(b.dataset.page === 'home'));
  $('#settings-page-title').textContent = t('Overview');
  paintCrumbs(null);
  $('#settings-help-text').textContent = t('Everything about Sara, in one place. Changes save as you make them.');
  $('#settings-help-link').href = '/help#start';
  $('#settings-page-desc').hidden = false;
  $('#settings-howto').replaceChildren();
  $('#settings-empty').hidden = true;
  $('.settings-actions').toggleAttribute('data-quiet', true);
  $('#settings').classList.add('page-open');
  $('.settings-pages').scrollTop = 0;
  if (group) document.querySelector(`#settings-home .sh-group[data-group="${CSS.escape(group)}"]`)?.scrollIntoView({ block: 'start' });
  if (opts.focus) $('#settings-page-title').focus({ preventScroll: true });
}

let SAFETY_NOW = null;
function drawOverview() {
  const provider = $('#default-provider')?.selectedOptions?.[0]?.textContent?.trim();
  const model = $('#default-model')?.value?.trim();
  buildOverview($('#settings-overview'), {
    t,
    el,
    member: isMember(),
    model: model ? `${model}${provider ? ` · ${provider}` : ''}` : '',
    owner: $('#owner-name')?.value?.trim() ?? '',
    facts: SERVICE_FACTS,
    safety: isMember() ? null : SAFETY_NOW,
    tiles: settingsPages().filter((p) => p.dataset.tile).sort((a, b) => settingsOrderOf(a) - settingsOrderOf(b)).map((p) => ({ id: p.dataset.page, title: tileCaption(p.dataset.page, p.dataset.title), mark: tileMark(p.dataset.page, p.dataset.title) })),
    open: (page) => showSettingsTab(page, { focus: true }),
    search: () => {
      $('#settings').classList.remove('page-open');
      $('#settings-search').focus();
    },
  });
}

// SETTINGS3 S2/S5: Connections › Apps and services, the tiles of the chat apps, accounts, sources and
// developer pages (each tile opens its page; web/settings-services.js).
let servicesFilter = 'all';
const SERVICE_FACTS = {};
function showServices(opts = {}) {
  for (const p of document.querySelectorAll('#settings .settings-page')) p.hidden = true;
  $('#settings-home').hidden = true;
  $('#settings-overview').hidden = true;
  const box = $('#settings-services');
  const drawTiles = () => buildServices(box, settingsPages().filter((p) => p.dataset.tile), settingsOrderOf, {
    t,
    facts: SERVICE_FACTS,
    filter: servicesFilter,
    setFilter: (f) => {
      servicesFilter = f;
      draw();
      box.querySelector(`[data-filter="${f}"]`)?.focus();
    },
    open: (id) => showSettingsTab(id, { focus: true }),
  });
  // V1.3: Where do you text? (web/where-text.js) above the tiles.
  const draw = () => (drawTiles(), servicesFilter === 'all' && drawWhere(box, { t, api, facts: SERVICE_FACTS, open: (id) => showSettingsTab(id, { focus: true }), member: isMember() }));
  draw();
  box.hidden = false;
  for (const b of document.querySelectorAll('#settings-nav-list [data-page]')) b.setAttribute('aria-current', String(b.dataset.page === 'co-services'));
  $('#settings-page-title').textContent = t('Apps and services');
  paintCrumbs({ dataset: { page: 'co-services', group: 'Connections', title: 'Apps and services' } });
  $('#settings-help-text').textContent = t('Everything Sara talks to. Pick one to connect it, check it or change it.');
  $('#settings-help-link').href = '/help#accounts';
  $('#settings-page-desc').hidden = false;
  $('#settings-howto').replaceChildren();
  $('#settings-empty').hidden = true;
  $('.settings-actions').toggleAttribute('data-quiet', true);
  openGroupOf('co-services');
  $('#settings').classList.add('page-open');
  $('.settings-pages').scrollTop = 0;
  localStorage.setItem('sara.settingsPage', 'co-services');
  if (opts.focus) $('#settings-page-title').focus({ preventScroll: true });
  void refreshServiceFacts().then((changed) => changed && !box.hidden && draw());
}
/**
 * S5: each tile's state from the GET endpoints its page already uses (owner only; a member's tiles say
 * nothing they can't change). Returns true when something changed.
 */
async function refreshServiceFacts() {
  if (isMember()) return false;
  const get = (p) => api(p).catch(() => null);
  const [tg, dc, gh, gg, ha, sp, ws, ds, ml, ag, hk, oa, wh, ts, tsy] = await Promise.all(['/bridges/telegram', '/bridges/discord', '/github', '/google', '/home', '/spotify', '/search', '/data-sources', '/mail/accounts', '/agents', '/hooks', '/other-apps', '/plugins/where', '/tailscale?quick=1', '/todo-sync'].map(get));
  const on = (line = t('Connected')) => ({ state: 'on', line });
  const warn = (line) => ({ state: 'warn', line });
  const bridge = (b) => (!b ? null : b.error && b.hasToken ? warn(t('Can’t connect')) : b.running || (b.enabled && b.hasToken) ? on(b.bot?.username ? `${t('Connected')} · @${b.bot.username}` : t('Connected')) : null);
  const next = {
    'co-telegram': bridge(tg),
    'co-discord': bridge(dc),
    'ab-github': gh?.hasToken ? on() : null,
    'ab-google': gg?.connected ? on() : gg?.configured ? warn(t('Not signed in')) : null,
    'ab-home': ha?.hasToken ? (ha.ok ? on() : warn(t('Can’t sign in'))) : null,
    'co-spotify': sp?.connected ? (sp.needsReconnect ? warn(t('Sign in again')) : on()) : null,
    'ab-search': ws?.ready ? on(`${t('On')} · ${ws.provider ?? ''}`) : ws?.provider ? warn(t('Needs a key')) : null,
    'ab-data': ds?.kinds?.some((k) => k.ready) ? on(t('Free sources')) : null,
    'ab-mail': ml?.accounts?.length ? on(`${t('Connected')} · ${ml.accounts.length}`) : null,
    'co-agents': ag?.settings?.enabled ? on(t('On')) : null,
    'co-hooks': hk?.hooks?.length ? on(`${t('On')} · ${hk.hooks.length}`) : null,
    'co-apps': oa?.keys?.length ? on(`${t('On')} · ${oa.keys.length}`) : null,
    'co-tailscale': tailscaleFact(ts, t),
    ...todoSyncTileFacts(tsy),
  };
  // V1.3: the plugin chat apps (Matrix, iMessage, …) from the picker's state.
  for (const a of wh?.apps ?? []) if (a.plugin && a.installed) next[a.page] = a.linked && a.running ? on() : warn(t('Started'));
  const before = JSON.stringify(SERVICE_FACTS);
  for (const [k, v] of Object.entries(next)) {
    if (v) SERVICE_FACTS[k] = v;
    else delete SERVICE_FACTS[k];
  }
  return JSON.stringify(SERVICE_FACTS) !== before;
}

/** 3.3.0 (ezplain): the everyday words Ctrl K and the Settings search match (web/everyday-words.js). */
const everydayFor = (q) => (String(q ?? '').trim().length >= 3 ? everydayMatches(q).slice(0, 2) : []);
/** Places that aren't a Settings page: their name and one line on where they are. */
function everydayText(place) {
  if (place === 'howto:delete-chat') return [t('Delete a chat'), t('In the list of chats, press ⋯ next to the chat, then Delete.')];
  return [place, ''];
}
async function openSearchPlace(id) {
  const [kind, what] = id.split(':');
  if ($('#settings').open) $('#settings').close();
  // 3.3.0 (ezplain): "delete a chat" opens this chat's ⋯ menu in the list (Delete… is in it).
  if (kind === 'howto' && what === 'delete-chat') {
    if (matchMedia('(max-width: 760px)').matches) sidebarUI.open?.();
    const more = document.querySelector(`#conversations a.conv[data-id="${CSS.escape(String(state.currentId ?? ''))}"] .conv-more`) ?? document.querySelector('#conversations a.conv .conv-more');
    more?.scrollIntoView({ block: 'nearest' });
    more?.click();
    return;
  }
  if (kind === 'planner') {
    if (what === 'routines') return void openRoutines();
    if (!$('#planner').open) await openPlanner();
    return void document.querySelector(`#planner .tab[data-tab="${what}"]`)?.click();
  }
  // A chat command: into the message box, with the / menu open on it.
  const input = $('#input');
  input.value = `/${what} `;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
$('#settings-search').addEventListener('input', () => {
  const raw = $('#settings-search').value.trim();
  if (raw) return paintSettingsResults(raw);
  clearSettingsSearch();
  showSettingsTab(localStorage.getItem('sara.settingsPage') ?? 'her-character');
});
$('#settings-results-back').addEventListener('click', () => paintSettingsResults($('#settings-search').value.trim(), { focus: true }));
$('#settings-back').addEventListener('click', () => $('#settings').classList.remove('page-open'));
buildSettingsNav();

// 3.0.3 (owner decision): Settings opens at once. The dialog shows on the click; pages whose data is
// still on its way carry a skeleton (`.st-loading`, inert so nothing half-filled can be changed or
// saved) and fill in as their part arrives: the core pages (name, language, models) first, the rest
// when every loader is back. The nav, the search and the Settings home work from the first frame.
// Pages that load their own data when picked (the store) never wait.
const OWN_LOADER_PAGES = new Set(['ab-store']);
const CORE_FIELDS = ['#owner-name', '#time-zone', '#use-path', '#companion-on', '#ui-language', '#talk-language', '#story-yearly', '#model-auto-switch', '#history-budget', '#default-provider', '#my-face'];
let settingsLoad = 0;
function settingsLoading(state) {
  const pages = [...document.querySelectorAll('#settings .settings-page')];
  const core = new Set(CORE_FIELDS.map((s) => document.querySelector(s)?.closest('.settings-page')).filter(Boolean));
  for (const p of pages) {
    const wait = state === 'all' ? !OWN_LOADER_PAGES.has(p.dataset.page) : state === 'rest' ? !OWN_LOADER_PAGES.has(p.dataset.page) && !core.has(p) : false;
    p.classList.toggle('st-loading', wait);
    p.inert = wait;
  }
  $('#settings').setAttribute('aria-busy', String(Boolean(state)));
}
async function openSettings(tab, opts = {}) {
  nameNow(); // D7: named on first open, not at start (web/naming.js)
  $('#settings-search').value = '';
  $('#settings-elsewhere').hidden = true;
  restoreSettingsOrder();
  void loadSlash(); // PL2b: Elsewhere in search lists the chat commands
  clearSettingsSearch();
  showSettingsTab(typeof tab === 'string' ? tab : SETTINGS_START(), { howto: opts.howto ?? '' });
  // On a phone, opening Settings from the menu starts at the list of pages.
  if (typeof tab !== 'string') $('#settings').classList.remove('page-open');
  modelCache.clear();
  $('#settings-error').textContent = '';
  const run = ++settingsLoad;
  settingsLoading('all');
  if (!$('#settings').open) $('#settings').showModal();
  // A loader that never answers must not leave a page grey for good.
  const cap = setTimeout(() => run === settingsLoad && settingsLoading(''), 15000);
  try {
    await loadSettingsPages(() => run === settingsLoad && settingsLoading('rest'));
  } catch (err) {
    $('#settings-error').textContent = err?.message ?? String(err);
  } finally {
    clearTimeout(cap);
    if (run === settingsLoad) settingsLoading('');
    // SETTINGS3 S6: the overview shows the model and owner once they are loaded.
    if (run === settingsLoad && !$('#settings-overview').hidden) drawOverview();
  }
  loadModels();
}
/**
 * Fills every Settings page from the server (on open, and again after the app language changes).
 * The core read and the tool list go out together; `onCore` runs once the core pages are filled.
 */
async function loadSettingsPages(onCore = () => {}) {
  const tools = isMember() ? null : loadTools();
  tools?.catch(() => {}); // still thrown below; this only keeps an early core failure from leaving it unhandled
  const [s] = await Promise.all([api('/settings'), loadProviders(), loadYours()]);
  $('#owner-name').value = s.ownerName;
  $('#time-zone').value = s.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  $('#use-path').value = normPath(s.usePath);
  $('#ui-language').value = s.language ?? 'auto';
  $('#talk-language').value = s.talkLanguage ?? 'auto';
  $('#story-yearly').checked = Boolean(s.storyYearly);
  $('#model-auto-switch').checked = s.modelAutoSwitch !== false;
  $('#thinking-level').value = s.thinking ?? 'balanced';
  $('#look-first').value = s.lookFirst ?? 'auto';
  $('#sub-grok-search').checked = s.grokWebSearch === true;
  $('#sub-quota').checked = s.quotaMeters !== false;
  // T77: Suggest my next message.
  $('#next-ask').value = s.nextAsk?.mode ?? 'projects';
  $('#next-ask-paid').checked = s.nextAsk?.paid === true;
  $('#companion-on').checked = s.companion?.on !== false;
  void loadMyDay();
  {
    // 3.4.1: Auto (the default) follows the model; a fixed size an owner chose stays.
    const sel = $('#history-budget');
    const mode = s.historyBudgetMode ?? 'auto';
    const v = mode === 'fixed' ? String(s.historyBudgetChars ?? 48000) : mode;
    if (![...sel.options].some((o) => o.value === v)) sel.append(new Option(t('Custom ({date} characters)', { date: Number(v).toLocaleString() }), v));
    sel.value = v;
    paintBudgetNote(s.historyBudget, v);
  }
  renderProviders();
  savedDefaultModelRevision = defaultModelRevision;
  onCore();
  // Phase 71: a household member's space answers only their own pages; the owner's are skipped.
  if (isMember()) return void (await Promise.all([loadDevices().catch(() => {}), loadPhotos().catch(() => {}), loadBriefing(), loadVoice().catch(() => {}), loadCalls().catch(() => {}), loadPush(), loadAdult(), loadReports(), loadLeaveBy(), loadBusinessDetails(), loadMyDetails(), loadWritingStyle(), loadFacts(), loadReview(), loadSecurity(), renderCompanionsPage(), loadDesktop(), loadDataSources()]));
  await tools;
  await Promise.all([loadDevices().catch(() => {}), loadDeviceApproval(), loadPhotos(), loadOffsite(), loadBriefing(), loadSearch(), loadMcp(), renderRoutes(), loadVoice(), loadMeetingPrefs().catch(() => {}), loadCalls(), loadTelegram(), loadDiscord(), loadChatCommands(), loadChatMedia(), loadTitleSettings(), loadWhileBusy(), loadPush(), loadHealth(), loadBackups(), loadSubs(), loadGitHub(), loadHome(), loadGoogle(), loadSpotify(), loadAdult(), loadApns(), loadReports(), loadLeaveBy(), loadBusinessDetails(), loadMyDetails(), loadWritingStyle(), loadFacts(), loadReview(), loadSecurity(), renderCompanionsPage(), loadDesktop(), loadDesktopGet(), loadHistory(), loadUsage(), loadMcpPresets(), loadDataSources(), loadDataSources()]);
}
/**
 * M9: text drawn from data before a language change stays in the old language, so the open
 * windows are drawn again in the new one.
 */
async function rerenderAfterLanguage() {
  gal.list = null;
  if ($('#settings').open) {
    buildSettingsNav();
    showSettingsTab(localStorage.getItem('sara.settingsPage') ?? 'her-character');
    await loadSettingsPages().catch(() => {});
    if (studio.defs) renderStudio();
    await loadModels().catch(() => {}); // UX 21: the Default model status line
  }
  void loadSlash(true); // PL2b: the / menu's lines in the new language
  renderConvSummary(); // UX 21: the chat header chip ("main folder")
  relabelNav();
  relabelMainNav();
  if ($('#today').open) await Promise.all([loadToday(), loadChecklist()]).catch(() => {});
  await loadConversations().catch(() => {}); // the list's group headings
  await initVoice().catch(() => {}); // call buttons and the live-call notes
}
$('#open-settings').addEventListener('click', openSettings);
// V3 §2: Add-ons is a place in the sidebar (the store page), and Ctrl K sits next to the search box.
$('#open-addons').addEventListener('click', () => {
  closeSidebar();
  void openSettings('ab-store');
});
$('#side-cmd').addEventListener('click', () => {
  closeSidebar();
  openCommandBar();
});
// Phase 114 (PL1b): the use choice, changeable here any time (Getting started, the tour offered and the chips follow it).
$('#use-path').addEventListener('change', async () => {
  const v = normPath($('#use-path').value);
  try {
    await api('/settings', { method: 'PUT', body: { usePath: v } });
    state.usePath = v;
    document.documentElement.dataset.usePath = v;
    if (!state.messages?.length) renderMessages([]);
    if (todayOpen()) await loadChecklist();
  } catch (err) {
    $('#settings-error').textContent = err.message;
  }
});

const words = (tokens) => Math.max(0, Math.round((Number(tokens) * 0.75) / 1000) * 1000).toLocaleString();
/** The plain line under the setting: what she keeps in mind with the default model, and what it costs. */
function paintBudgetNote(b, choice) {
  const note = $('#history-budget-note');
  if (!note) return;
  if (!b?.model) return void (note.textContent = t('Pick a default model to see how much she keeps in mind.'));
  const lines = [
    // 3.4.5: an Ollama that runs the model on the processor (or not known yet) keeps it small.
    b.hardware === 'cpu'
      ? t('{model} on {service} runs on the processor: she keeps about {words} words in mind (kept small so replies stay quick).', { model: b.model, service: b.provider ?? '', words: words(b.tokens) })
      : b.hardware === 'unknown'
        ? t('{model} on {service}: she keeps about {words} words in mind. Sara doesn’t know yet whether it runs on a graphics card, so she keeps it small until it tells her.', { model: b.model, service: b.provider ?? '', words: words(b.tokens) })
        : b.windowTokens
      ? t('With {model}: she keeps about {words} words of this chat in mind (the model holds about {total}).', { model: b.model, words: words(b.tokens), total: words(b.windowTokens) })
      : t("With {model}: she keeps about {words} words of this chat in mind. Sara doesn't know how much this model holds, so she keeps the usual amount.", { model: b.model, words: words(b.tokens) }),
  ];
  if (b.billing === 'api' && b.capped === 'balanced') lines.push(t('Pay-per-token model: every reply sends this again, so Balanced stops here. The full window keeps more and costs more on every turn.'));
  else if (b.billing === 'api' && choice !== 'auto') lines.push(t('Pay-per-token model: every reply sends what she keeps in mind again, so a long chat costs more on every turn.'));
  else if (b.billing === 'subscription') lines.push(t('Your subscription: no charge per token (long chats still count toward your plan’s limits).'));
  if (b.numCtx && b.hardware === 'gpu') lines.push(t('On this computer: Sara asks Ollama to make room for {tokens} tokens (its num_ctx setting). The full window asks for more if the graphics memory allows; that uses more memory.', { tokens: Number(b.numCtx).toLocaleString() }));
  note.textContent = lines.join(' ');
}
$('#history-budget')?.addEventListener('change', async (e) => {
  const v = e.target.value;
  const q = v === 'auto' || v === 'full' ? `mode=${v}` : `chars=${encodeURIComponent(v)}`;
  const b = await api(`/settings/history-budget?${q}`).catch(() => null);
  if (b && $('#history-budget').value === v) paintBudgetNote(b, v);
});

async function saveCoreSettings() {
  const before = currentLang();
  const modelRevision = defaultModelRevision;
  const saveModel = modelRevision !== savedDefaultModelRevision && !$('#model-configured').hidden;
  await api('/settings', {
    method: 'PUT',
    body: {
      ownerName: $('#owner-name').value.trim(),
      timeZone: $('#time-zone').value.trim(),
      language: $('#ui-language').value,
      talkLanguage: $('#talk-language').value,
      storyYearly: $('#story-yearly').checked,
      ...(saveModel ? {
        defaultProviderId: $('#default-provider').value || null,
        defaultModel: $('#default-model').value.trim() || null,
      } : {}),
      // 3.4.1: Auto / the full window, or a fixed size.
      ...(['auto', 'full'].includes($('#history-budget').value) ? { historyBudgetMode: $('#history-budget').value } : { historyBudgetMode: 'fixed', historyBudgetChars: Number($('#history-budget').value) }),
      modelAutoSwitch: $('#model-auto-switch').checked,
      thinking: $('#thinking-level').value,
      lookFirst: $('#look-first').value,
      nextAsk: { mode: $('#next-ask').value, paid: $('#next-ask-paid').checked },
      ...($('#companion-on') ? { companion: { on: $('#companion-on').checked } } : {}),
    },
  });
  // T54: switching the companion side changes what the whole screen shows: start it fresh.
  const companionShown = globalThis.document?.documentElement?.dataset?.companion;
  if (companionShown && ($('#companion-on')?.checked ? 'on' : 'off') !== companionShown) return void globalThis.location?.reload();
  if (saveModel) savedDefaultModelRevision = modelRevision;
  // T101 (C3): the header's own-level word compares against the new level at once.
  if (state.providers) state.providers.thinking = $('#thinking-level').value;
  renderConvSummary();
  // Phase 53: a new app language shows at once (this window included).
  await applyLanguage($('#ui-language').value, $('#ui-language').value === 'auto' ? '' : undefined);
  if (currentLang() !== before) await rerenderAfterLanguage();
}

// T125: the companion switch saves only itself (the page's other fields are not written again), then
// the screen starts fresh. Her picture and every other setting stay as they are.
$('#companion-on')?.addEventListener('change', async (e) => {
  const box = e.target;
  try {
    await api('/settings', { method: 'PUT', body: { companion: { on: box.checked } } });
  } catch (err) {
    box.checked = !box.checked;
    return void alert(err.message);
  }
  globalThis.location?.reload();
});

// T62: reading a page again after a companion goes back to the main companion's choices.
const OWN_RELOAD = { 'models-default': () => loadSettingsPages(), 'models-routes': () => renderRoutes(), 'ab-tools': () => loadTools(), 'ab-precise': () => loadPreciseSettings() };

// Each Settings page saves only its own part (H1): a change to the time zone no longer rewrites
// tool permissions or reconnects the Discord/Telegram bots. Pages not listed save themselves.
const SETTINGS_SAVERS = {
  'you-about': [saveCoreSettings, saveTitleSettings, saveWhileBusy],
  'you-briefing': [saveCoreSettings, saveBriefing, saveReview],
  'models-default': [saveCoreSettings],
  'you-leave-by': [saveLeaveBy],
  'you-business': [saveBusinessDetails],
  'you-details': [saveMyDetails],
  'dh-backups': [saveOffsite, saveBackups],
  'her-pictures': [savePhotos],
  'ab-search': [saveSearch],
  'ab-data': [saveDataSources],
  'ab-library': [saveLibrarySettings],
  'ab-tools': [saveTools],
  'models-routes': [saveRoutes],
  'ab-github': [() => saveGitHubWatch().catch((err) => ($('#ghw-status').textContent = err.message))],
  'her-voice': [saveVoice],
  'co-telegram': [saveTelegram, () => saveChatCommands('tg'), () => saveChatMedia('tg')],
  'co-discord': [saveDiscord, () => saveChatCommands('dc'), () => saveChatMedia('dc')],
  'co-phone': [savePush],
  'dh-usage': [saveUsage],
  'dh-health': [saveRuns, saveLogLevel, saveRepair],
  'ab-budgets': [saveBudgets, saveLearnBudget],
  'ab-persist': [savePersistSettings],
  'ab-precise': [savePreciseSettings],
  'ab-when': [saveWhenSettings],
  'co-pickup': [savePickupSettings],
  'co-continuity': [saveSessionContinuitySettings, saveSceneSettings],
  'pj-safety': [saveSandboxGate, saveSecPass, saveThreatModel, saveRedTeam], // T209 C: were on Coding projects
};
const settingsChanged = new Set();
/** Notes which Settings page an edit was made on (programmatic fills call this themselves). */
function markSettingsArea(page) {
  if (page) settingsChanged.add(page);
}
for (const type of ['input', 'change', 'click']) $('#settings').addEventListener(type, (e) => markSettingsArea(e.target instanceof Element ? e.target.closest('.settings-page')?.dataset.page : ''), true);

async function saveSettings() {
  $('#settings-error').textContent = '';
  // Nothing recorded (e.g. saved on close): the page on screen.
  const pages = settingsChanged.size ? [...settingsChanged] : settingsPages().filter((p) => !p.hidden).map((p) => p.dataset.page);
  settingsChanged.clear();
  const run = new Set([saveYours]); // her name/character and studio drafts (does nothing when unchanged)
  for (const p of pages) for (const fn of SETTINGS_SAVERS[p] ?? []) run.add(fn);
  try {
    for (const fn of run) await fn();
    if (pages.includes('models-default')) await loadProviders();
  } catch (err) {
    for (const p of pages) settingsChanged.add(p); // try these again next time
    $('#settings-error').textContent = err.message;
    throw err;
  }
}
onSave($('#settings'), saveSettings);
autoSave($('#settings'));

// ---------- Phase 52: usage and costs ----------
/** The server's usage line ("12.3k tokens (12k in, 300 out) · local") in the app's language. */
const kTokens = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
function usageCost(x) {
  const billing = x.billing ?? [];
  const usd = (v) => `$${v < 0.01 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;
  return billing.includes('api')
    ? x.usd > 0 || !x.unpriced
      ? x.unpriced ? t('about {usd} + calls with no price', { usd: usd(x.usd) }) : t('about {usd}', { usd: usd(x.usd) })
      : t('cost unknown (no price for this model)')
    : billing.includes('subscription') ? t('$0 (subscription)') : t('local');
}
function usageWords(x) {
  if (!x?.calls) return t('No model usage recorded yet.');
  const k = kTokens;
  const cost = usageCost(x);
  return `${x.tokens === 1 ? t('1 token ({input} in, {output} out)', { input: k(x.input), output: k(x.output) }) : t('{tokens} tokens ({input} in, {output} out)', { tokens: k(x.tokens), input: k(x.input), output: k(x.output) })} · ${cost}`;
}
/**
 * V1 §5: the same rows as a real table (header in text-3, right-aligned tabular numbers), right
 * after the list. Sara Classic shows the list, the new look the table (screens.css).
 */
function usageTable(list, first, rows) {
  const id = `${list.id}-table`;
  const table = document.getElementById(id) ?? el('table', 'usage-table');
  table.id = id;
  const head = el('tr');
  for (const [text, num] of [[first, false], [t('Calls'), true], [t('Tokens in'), true], [t('Tokens out'), true], [t('Cost'), true]]) {
    const th = el('th', num ? 'num' : '', text);
    th.scope = 'col';
    head.append(th);
  }
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  for (const [name, x] of rows) {
    const tr = el('tr');
    const who = el('th', '', name);
    who.scope = 'row';
    who.dataset.raw = '';
    tr.append(who, el('td', 'num', String(x.calls)), el('td', 'num', kTokens(x.input ?? 0)), el('td', 'num', kTokens(x.output ?? 0)), el('td', 'num', usageCost(x)));
    tbody.append(tr);
  }
  if (!rows.length) {
    const none = el('td', 'muted small', '—');
    none.colSpan = 5;
    const tr = el('tr');
    tr.append(none);
    tbody.append(tr);
  }
  table.replaceChildren(thead, tbody);
  if (!table.isConnected) list.after(table);
}
let usageData = null;
/** "About $0.12 so far, part on this computer": what it cost in words, before any token counts. */
function usageLead(x) {
  const billing = x.billing ?? [];
  const usd = `$${(x.usd ?? 0).toFixed(2)}`;
  if (!billing.includes('api')) return billing.includes('subscription') ? t('Nothing extra to pay: your subscription and this computer.') : t('Free: all on this computer.');
  return billing.length > 1 ? t('About {usd}, the rest on this computer or your subscription.', { usd }) : t('About {usd} on paid models.', { usd });
}
// Phase 114 (PL1c, S8): one plain name per purpose; an unknown id reads "Other work", never the raw id.
const PURPOSE_WORDS = { group: 'Group chats', chat: 'Chat', turn: 'Chat', coding: 'Coding', adult: 'Chat (adult)', private: 'Private chats', vision: 'Photos', research: 'Research', team: 'Team tasks', job: 'Background jobs', memory: 'Memory notes', library: 'Library reading', 'her-life': 'Her life', background: 'Helpers', quick: 'Quick helpers', writing: 'Writing', planning: 'Planning', titles: 'Naming chats', 'room-summary': 'Room catch-ups', 'room-fold': 'Room catch-ups', agenda: 'Her plans', 'today-away': 'While you were away', 'look-back': 'Look backs', moments: 'Photo captions', presence: 'Home events', import: 'Imports', agent: 'Other agents', signin: 'Signing in', other: 'Other' };
const purposeWord = (p) => t(PURPOSE_WORDS[p] ?? (String(p).startsWith('room') ? 'Room catch-ups' : 'Other work'));
const numOrEmpty = (v) => (v ? String(v) : '');
function renderUsage() {
  const d = usageData;
  if (!d) return;
  const r = d[$('#usage-range').value] ?? d.today;
  // L4: one call / 2 calls. M11: the total covers every companion on this server.
  const calls = (n) => (n === 1 ? t('1 call') : t('{n} calls', { n }));
  const several = (r.byCompanion ?? []).length > 1;
  $('#usage-total').textContent = r.total.calls ? `${several ? `${t('All companions')}: ` : ''}${r.total.calls === 1 ? t('1 model call') : t('{n} model calls', { n: r.total.calls })} · ${usageWords(r.total)}` : t('No model usage recorded in this period yet.');
  // S8: a plain lead line first; the token counts stay below it.
  $('#usage-lead').textContent = r.total.calls ? usageLead(r.total) : '';
  const row = (name, x) => {
    const li = el('li');
    const who = el('strong', '', name);
    who.dataset.raw = '';
    li.append(who, el('span', 'muted small', ` · ${calls(x.calls)} · ${usageWords(x)}`));
    return li;
  };
  $('#usage-companions-box').hidden = !several;
  if (several) $('#usage-companions').replaceChildren(...r.byCompanion.map((c) => row(c.name, c)));
  $('#usage-models').replaceChildren(...(r.byModel.length ? r.byModel.map((m) => row(`${m.model} (${m.providerLabel || m.providerId})`, m)) : [el('li', 'muted small', '—')]));
  $('#usage-purposes').replaceChildren(...(r.byPurpose.length ? r.byPurpose.map((m) => row(purposeWord(m.purpose), m)) : [el('li', 'muted small', '—')]));
  if (several) usageTable($('#usage-companions'), t('Companion'), r.byCompanion.map((c) => [c.name, c]));
  usageTable($('#usage-models'), t('Model'), r.byModel.map((m) => [`${m.model} (${m.providerLabel || m.providerId})`, m]));
  usageTable($('#usage-purposes'), t('For'), r.byPurpose.map((m) => [purposeWord(m.purpose), m]));
}
function priceRow(p = {}) {
  // Not an .add-row: its ✕ button would make the boxes "wait for their own button" instead of saving.
  const row = el('div', 'usage-price');
  const mk = (cls, ph, v, type = 'number') => {
    const i = Object.assign(document.createElement('input'), { type, className: cls, placeholder: ph, value: v ?? '' });
    i.setAttribute('aria-label', ph);
    i.title = ph;
    if (type === 'number') Object.assign(i, { min: '0', step: '0.01' });
    return i;
  };
  const model = mk('up-model', t('model name, e.g. gpt-6.1-sol'), p.model, 'text');
  model.maxLength = 200;
  const prov = document.createElement('select');
  prov.className = 'up-prov';
  prov.setAttribute('aria-label', t('Provider'));
  prov.append(new Option(t('Any provider'), ''), ...(usageData?.providers ?? []).map((x) => new Option(x.label, x.id)));
  prov.value = p.providerId ?? '';
  const del = el('button', 'ghost small', '✕');
  del.type = 'button';
  del.title = t('Remove this price');
  del.addEventListener('click', () => {
    row.remove();
    markDirty($('#settings'));
  });
  row.append(model, prov, mk('up-in', t('$ input / 1M'), p.inPerM), mk('up-out', t('$ output / 1M'), p.outPerM), mk('up-cached', t('$ cached / 1M'), p.cachedInPerM), del);
  return row;
}
async function loadUsage() {
  usageData = await api('/usage').catch(() => null);
  if (!usageData) return;
  renderUsage();
  $('#usage-job-tok').value = numOrEmpty(usageData.jobBudget.tokens);
  $('#usage-job-usd').value = numOrEmpty(usageData.jobBudget.usd);
  $('#usage-team-usd').value = numOrEmpty(usageData.teamLimits.usd);
  $('#usage-prices').replaceChildren(...usageData.prices.map((p) => priceRow(p)));
  $('#usage-defaults').replaceChildren(...usageData.defaults.map((p) => el('li', '', `${p.model}: $${p.inPerM} ${t('in')} · $${p.outPerM} ${t('out')}${p.cachedInPerM !== undefined ? ` · $${p.cachedInPerM} ${t('cached')}` : ''} (${p.source ?? ''})`)));
}
async function saveUsage() {
  if (!usageData) return;
  const prices = [...document.querySelectorAll('#usage-prices .usage-price')]
    .map((r) => ({ model: r.querySelector('.up-model').value.trim(), providerId: r.querySelector('.up-prov').value || undefined, inPerM: r.querySelector('.up-in').value, outPerM: r.querySelector('.up-out').value, cachedInPerM: r.querySelector('.up-cached').value || undefined }))
    .filter((p) => p.model && p.inPerM !== '' && p.outPerM !== '');
  await api('/usage/settings', { method: 'PUT', body: { prices, jobBudget: { tokens: $('#usage-job-tok').value, usd: $('#usage-job-usd').value }, teamUsd: $('#usage-team-usd').value || null } });
}
$('#usage-range').addEventListener('change', renderUsage);
$('#usage-price-add').addEventListener('click', () => {
  const r = priceRow();
  $('#usage-prices').append(r);
  r.querySelector('.up-model').focus();
});

/** The line under the chat: tokens and estimated cost of this conversation so far. */
async function updateConvUsage() {
  void refreshSaverBadge();
  const id = state.currentId;
  const box = $('#conv-usage');
  if (!id || state.conv?.offRecord) return void (box.hidden = true);
  const u = await api(`/conversations/${id}/usage`).catch(() => null);
  if (id !== state.currentId) return;
  box.hidden = !u?.calls;
  // Phase 114 (PL1c, V10): lead with how full it is and what it costs in words; the token counts on tap.
  const full = u?.calls ? `${t('This conversation')}: ${usageWords(u)}` : '';
  const billing = u?.billing ?? [];
  const cost = !u?.calls ? '' : billing.includes('api') ? t('about {usd}', { usd: `$${(u.usd ?? 0).toFixed(2)}` }) : billing.includes('subscription') ? t('free (your subscription)') : t('free (on this computer)');
  box.dataset.cost = cost;
  const lead = convLead(cost);
  box.dataset.full = full;
  box.dataset.lead = lead;
  box.textContent = box.classList.contains('show-full') ? full : lead;
  box.title = full;
}
/** The chat header's short line: how full (the ring's number) and what it costs. */
function convLead(cost = $('#conv-usage')?.dataset.cost ?? '') {
  const pct = $('#ctx-ring')?.dataset.pct;
  return [pct ? t('{n}% full', { n: pct }) : '', cost].filter(Boolean).join(' · ');
}
$('#conv-usage').addEventListener('click', () => {
  const box = $('#conv-usage');
  box.classList.toggle('show-full');
  box.textContent = box.classList.contains('show-full') ? box.dataset.full : box.dataset.lead;
});

/**
 * Phase 75: the small ring in the chat header. She keeps the last HISTORY_LIMIT (60) messages of
 * a conversation word for word (src/chat.ts); older ones live on as her notes and summaries. The
 * ring shows how much of that this conversation fills; the token numbers sit inside its sheet.
 */
const KEPT_MESSAGES = 60;
let ringFillTimer;
function updateContextRing() {
  const msgs = state.messages ?? [];
  const said = msgs.filter((m) => (m.role === 'user' || m.role === 'assistant') && String(m.content ?? '').trim() && !m.meta?.forgotten).length;
  const share = msgs.length ? said / msgs.length : 0;
  const total = said + Math.round((state.conv?.earlier ?? 0) * share);
  // 3.4.1: the estimate uses the last measured message limit (it grows with a model's window).
  const keptNow = state.ctxKept?.[state.currentId] ?? KEPT_MESSAGES;
  setContextRing(state.currentId && !state.conv?.offRecord && total ? Math.min(100, Math.round((total / keptNow) * 100)) : null, keptNow);
  // Phase 107: then the server's own measure (the same number /status gives and the nearly-full offer uses).
  clearTimeout(ringFillTimer);
  const id = state.currentId;
  if (id && !state.conv?.offRecord && total)
    ringFillTimer = setTimeout(() => {
      void api(`/conversations/${id}/fill`)
        .then((f) => {
          if (state.currentId === id && typeof f.percent === 'number') {
            setContextRing(f.percent, f.kept ?? KEPT_MESSAGES, f);
            state.ctxKept = { ...state.ctxKept, [id]: f.kept ?? KEPT_MESSAGES };
            // The header's "n% full" follows the server's measure too.
            const box = $('#conv-usage');
            if (box && !box.hidden) {
              box.dataset.lead = convLead();
              if (!box.classList.contains('show-full')) box.textContent = box.dataset.lead;
            }
          }
          // Phase 123: the tools line and Tidy this chat in the ring's sheet.
          if (state.currentId === id) paintSheet(f);
        })
        .catch(() => {});
    }, 800);
}

// ---------- Report this reply (Phase 19) ----------
let reporting = null;
function openReport(m, button) {
  reporting = { m, button, conversationId: state.currentId };
  $('#report-form').reset();
  $('#report-quote').textContent = (m.content || '').slice(0, 300) + ((m.content || '').length > 300 ? '…' : '');
  $('#report-status').textContent = '';
  $('#report-send').disabled = false;
  $('#report-dialog').showModal();
}
$('#report-send').addEventListener('click', async () => {
  const reason = $('#report-form').elements.reason.value;
  if (!reason) return void ($('#report-status').textContent = t('Choose a reason.'));
  $('#report-send').disabled = true;
  try {
    const r = await api('/reports', { method: 'POST', body: { conversationId: reporting.conversationId, messageId: reporting.m.id, reason, note: $('#report-note').value, toDeveloper: $('#report-dev').checked } });
    if (reporting.button.classList.contains('msg-ic')) {
      reporting.button.classList.add('on');
      reporting.button.setAttribute('aria-label', t('⚑ Reported'));
      reporting.button.title = t('⚑ Reported');
    } else reporting.button.textContent = t('⚑ Reported');
    reporting.button.disabled = true;
    $('#report-status').textContent = r.sent || !$('#report-dev').checked ? t('Thank you. Reported ✓') : t('Saved here ✓ (couldn’t reach the developer; it will show in Settings → Reports).');
    setTimeout(() => $('#report-dialog').close(), 1400);
  } catch (err) {
    $('#report-status').textContent = err.message;
    $('#report-send').disabled = false;
  }
});
async function loadReports() {
  const r = await api('/reports').catch(() => null);
  if (!r) return;
  const row = (x, extra) => {
    const div = el('div', 'mem');
    const head = el('div', 'muted small', `${r.reasons[x.reason] ?? x.reason} · ${new Date(x.createdAt ?? x.receivedAt).toLocaleString()}${extra ? ` · ${extra}` : ''}`);
    div.append(head, el('div', 'small', x.text.slice(0, 400)));
    if (x.note) div.append(el('div', 'muted small', t('Note: {note}', { note: x.note })));
    return div;
  };
  $('#reports-list').replaceChildren(...(r.reports.length ? r.reports.map((x) => row(x, x.sentAt ? t('sent to the developer') : x.sendError ? t('not sent ({error})', { error: x.sendError }) : t('kept here only'))) : [emptyState({ icon: 'check', text: t('Nothing reported.'), why: t('Problems you report and ideas you send show up here with their status.'), action: { label: t('Report a problem'), run: () => $('#hub-mine-new').click() } })]));
  $('#reports-inbox-box').hidden = !r.inbox;
  if (r.inbox) $('#reports-inbox').replaceChildren(...(r.inbox.length ? r.inbox.map((x) => row(x, [x.platform, x.appVersion, x.model].filter(Boolean).join(' · '))) : [el('p', 'muted small', t('No reports received.'))]));
}

// ---------- Pair a phone or computer (Phase 16) ----------
let pairTimer = 0;
function stopPairing() {
  clearInterval(pairTimer);
  $('#pair-show').hidden = true;
}
/** 3.0.3: open Devices and sign-in and make a code straight away (command bar, Help). */
async function startPairing() {
  await openSettings(DEVICES_PAGE);
  if ($('#pair-show').hidden) $('#pair-new').click();
  $('#pair-new').scrollIntoView({ block: 'center' });
}
$('#help-pair')?.addEventListener('click', () => {
  $('#help-menu').close();
  void startPairing();
});
$('#pair-new').addEventListener('click', async () => {
  $('#pair-done').textContent = '';
  const p = await api('/pair', { method: 'POST', body: {} });
  // 3.3.0: the QR holds an address the phone can reach (src/reach.ts); without one, no QR but
  // "Your phone can't reach this computer yet" and Set up access.
  $('#pair-qr').hidden = !p.phone;
  if (p.phone) $('#pair-qr').src = p.phone.qr;
  $('#pair-noreach').hidden = Boolean(p.phone);
  $('#pair-phone-how').hidden = !p.phone;
  $('#pair-phone-addr').hidden = !p.phone;
  $('#pair-addr').textContent = p.phone?.address ?? '';
  $('#pair-code-text').textContent = p.code;
  $('#pair-computer-how').hidden = !p.computer;
  $('#pair-url').textContent = p.computer ? `${p.computer.address}/pair` : '';
  $('#pair-show').hidden = false;
  const before = (await api('/devices').catch(() => ({ devices: [] }))).devices.length;
  const ends = Date.parse(p.expiresAt);
  clearInterval(pairTimer);
  pairTimer = setInterval(async () => {
    const left = Math.max(0, Math.round((ends - Date.now()) / 1000));
    $('#pair-exp').textContent = left ? t('Works once, for {time} more.', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` }) : t('This code expired.');
    if (!left || !$('#settings').open) return stopPairing();
    if (left % 3 === 0) {
      const now = (await api('/devices').catch(() => null))?.devices;
      if (now && now.length > before) {
        stopPairing();
        const newest = [...now].sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
        $('#pair-done').textContent = `✓ ${t('Signed in: {device}.', { device: newest?.label ?? t('a new device') })}`;
        loadDevices();
      }
    }
  }, 1000);
});
$('#pair-setup-access').addEventListener('click', () => void openAway());
/** 3.3.0: Use Sara away from home (Ctrl K, pairing, move-in, Health). T89: under Apps and services → Tailscale. */
async function openAway() {
  await openSettings('co-tailscale');
  $('#ts-box')?.scrollIntoView({ block: 'start' });
}
$('#reach-away-open')?.addEventListener('click', () => void openAway());
initReach({ openAway: () => void openAway(), member: () => isMember() });
$('#pair-cancel').addEventListener('click', async () => {
  await api('/pair', { method: 'DELETE' });
  stopPairing();
});

// ---------- Adult mode (Phase 16) ----------
async function loadAdult() {
  const a = await api('/adult').catch(() => null);
  if (!a) return;
  $('#adult-state').textContent = a.on ? t('Adult mode is on (since {date}).', { date: new Date(a.confirmedAt).toLocaleDateString() }) : t('Adult mode is off.');
  $('#adult-on-box').hidden = !a.on;
  $('#adult-off-box').hidden = a.on || !a.canTurnOn;
  // ADULTAPPS: in the phone apps (store rules) Turn on needs a web browser: offer to open this page there.
  $('#adult-app-box').hidden = a.on || a.canTurnOn;
  $('#adult-browser-row').hidden = a.reason !== 'app';
  $('#adult-browser-link').textContent = '';
  if (a.reason === 'demo') $('#adult-app-note').textContent = t('Adult mode is not available in the demo.');
  $('#adult-confirm').checked = false;
  $('#adult-on').disabled = true;
}
$('#adult-confirm').addEventListener('change', () => ($('#adult-on').disabled = !$('#adult-confirm').checked));
$('#adult-open-browser').addEventListener('click', async () => {
  const url = `${location.origin}/#view=settings:you-adult`;
  // The Android app opens it through its bridge; the iPhone app sends new windows to Safari.
  if (window.SaraPhone?.openInBrowser) return void window.SaraPhone.openInBrowser(url);
  if (window.SaraPhone?.platform === 'ios') return void window.open(url, '_blank', 'noopener');
  const copied = await navigator.clipboard?.writeText(url).then(() => true, () => false);
  $('#adult-browser-link').textContent = `${copied ? t('Link copied: paste it into your browser.') : t('Open this address in your browser:')} ${url}`;
});
$('#adult-on').addEventListener('click', async () => {
  try {
    await api('/adult', { method: 'PUT', body: { on: true, confirm18: $('#adult-confirm').checked } });
    saved($('#settings'), t('Adult mode is on ✓'));
  } catch (err) {
    $('#settings-error').textContent = err.message;
  }
  loadAdult();
});
$('#adult-off').addEventListener('click', async () => {
  await api('/adult', { method: 'PUT', body: { on: false } });
  saved($('#settings'), t('Adult mode is off ✓'));
  loadAdult();
});
$('#aa-confirm').addEventListener('change', () => ($('#aa-on').disabled = !$('#aa-confirm').checked));
$('#aa-on').addEventListener('click', async () => {
  await api('/adult', { method: 'PUT', body: { on: true, confirm18: $('#aa-confirm').checked } });
  $('#adult-ask').close();
});
$('#aa-off').addEventListener('click', async () => {
  await api('/adult', { method: 'PUT', body: { on: false } });
  $('#adult-ask').close();
});

// ---------- Today (Phase 15) ----------
const timeOf = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function todayRow(main, side, cls = '') {
  const row = el('div', `today-row ${cls}`);
  const m = el('span', 'today-main', main);
  m.dataset.raw = '';
  m.title = main; // long lines (model changes) can be read in full
  row.append(m);
  if (side) row.append(el('span', 'today-side muted small', side));
  return row;
}
/** "Talking", "A backup for Talking", "Helper Ada", "Mia's own model": where a model was chosen, translated. */
function modelWhereWords(where, mid = false) {
  const w = String(where ?? '');
  // Mid-sentence ("…, but a backup for Talking still uses it"), a lead-in phrase starts lower-case.
  const low = (s) => (mid ? s.charAt(0).toLocaleLowerCase(locale()) + s.slice(1) : s);
  const fixed = { 'Your default model': t('Your default model'), 'A backup for the default model': t('A backup for the default model'), 'The safety check': t('The safety check') };
  if (fixed[w]) return low(fixed[w]);
  let m;
  if ((m = /^A backup for (.+)$/.exec(w))) return low(t('A backup for {job}', { job: t(m[1]) }));
  if ((m = /^Helper (.+)$/.exec(w))) return t('Helper {name}', { name: m[1] });
  if ((m = /^(.+)'s own model$/.exec(w))) return t("{name}'s own model", { name: m[1] });
  return t(w);
}
/**
 * A model-list notice (model-catalog.ts: ModelNotice, RetiredUse, ModelListWarning) in the app
 * language, from its fields; the server's English `text` when a field is missing (older servers).
 */
function modelNoticeText(n) {
  if (!n || typeof n !== 'object') return String(n ?? '');
  const by = n.provider === 'its provider' ? t('its provider') : n.provider;
  if (n.reason === 'retired' && n.from && n.to && n.provider && n.where) return t('{from} was retired by {by}; {where} now uses {to}.', { from: n.from, to: n.to, by, where: modelWhereWords(n.where) });
  if (n.reason === 'retired-no-replacement' && n.from && n.provider && n.where) return t('{from} was retired by {by}, but {where} still uses it. No replacement was found: pick another model in Settings → Models & usage.', { from: n.from, by, where: modelWhereWords(n.where, true) });
  if (n.reason === 'retired-auto-switch-off' && n.from && n.provider && n.where) return t('{from} was retired by {by}, but {where} still uses it. Pick another model in Settings → Models & usage.', { from: n.from, by, where: modelWhereWords(n.where, true) });
  if (n.reason === 'list-shrank' && n.provider && Number.isFinite(n.before) && Number.isFinite(n.now)) return t("{provider}'s model list shrank from {before} to {now} models in one check. That looks like a glitch, so nothing was retired; the earlier list is kept.", { provider: n.provider, before: n.before, now: n.now });
  return String(n.text ?? '');
}
const TODAY_GREETINGS = { late: 'Up late', morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening' };
/** "today", "tomorrow", "in 3 days" in the app's language. */
const inDaysWords = (n) => (n === 0 ? t('today') : n === 1 ? t('tomorrow') : t('in {n} days', { n }));
async function loadToday(fresh = false) {
  $('#td-status').textContent = fresh ? t('Refreshing…') : '';
  // Phase 111 (TD1): the slots of the last open are drawn before the answer (no layout shift).
  if (!todayData()) drawSkeleton();
  let d;
  try {
    d = await api(`/today${fresh ? '?fresh=1' : ''}`);
  } catch (err) {
    $('#td-status').textContent = err.message;
    return;
  }
  $('#td-status').textContent = '';
  // H3: greeting and date in the app's language (the server sends a key and the day).
  const hello = d.greetingKey ? t(TODAY_GREETINGS[d.greetingKey]) : d.greeting;
  $('#td-greeting').textContent = d.greetingKey && d.owner ? t('{greeting}, {name}', { greeting: hello, name: d.owner }) : hello;
  $('#td-date').textContent = d.day ? new Date(`${d.day}T12:00:00`).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' }) : d.date;
  // The greeting's mood line under her name (the AI notice sits beside her face).
  $('#td-her').hidden = !d.her;
  if (d.her) {
    $('#td-her-name').textContent = d.her.name;
    $('#td-mood-text').textContent = t('Feeling {mood}, {energy}.', { mood: t(d.her.mood), energy: t(d.her.energy) });
    const box = $('#td-her .today-her');
    box.replaceChildren();
    if (d.her.day) {
      // Z2 (polish): her day is one plain line here; a model that wrote it with list marks, bold or code
      // ticks showed them raw ("- one - two"). The marks are read away, the words stay.
      const day = el('p', 'td-her-day muted small', plainLine(d.her.day));
      day.dataset.raw = '';
      day.title = t('Show all');
      day.tabIndex = 0;
      const toggle = () => day.classList.toggle('open');
      day.addEventListener('click', toggle);
      day.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle()));
      box.append(day);
    }
  }
  // Phase 75 / 111: every tile is drawn by web/today.js from this one answer (sections, sizes, the fill rule).
  setTodayPrefs(d.layout);
  renderToday({ ...d, layout: layoutPrefs() ?? d.layout }, TODAY_FMT);
}
const TODAY_FMT = { fmtDue: (iso) => fmtDue(iso), inDaysWords: (n) => inDaysWords(n) };
/** Today, the home screen: over the chat column (web/today.js); the tiles fill in as they load. */
async function openToday() {
  // T95: one view over the chat at a time.
  closeCalendar({ focus: false });
  const first = !todayOpen();
  if (first) showToday();
  await Promise.all([loadToday(), loadChecklist(), paintTryCards(), paintGetStarted(), document.body.classList.contains('demo') ? null : paintTodayNudge(), document.body.classList.contains('demo') ? null : paintWhatsNextCard()]);
}
$('#open-today').addEventListener('click', openToday);
// Phase 111: back from Today, the conversation underneath catches up with what happened meanwhile.
$('#today').addEventListener('close', () => {
  if (state.reopenAfterToday && state.reopenAfterToday === state.currentId) void openConversation(state.currentId);
  state.reopenAfterToday = null;
});
// Her face and name at the top of the sidebar go to Today too (on phones, the list closes).
$('#brand-today').addEventListener('click', () => {
  closeSidebar();
  void openToday();
});
$('#td-refresh').addEventListener('click', () => Promise.all([loadToday(true), loadChecklist()]));
$('#td-refresh').addEventListener('click', () => void paintTryCards());
$('#td-otd-open').addEventListener('click', () => {
  $('#today').close();
  void openMoments();
});
let todayNextAction = 'message';
$('#td-ask').addEventListener('click', async () => {
  closeToday({ focus: false });
  if (todayNextAction === 'model') return void openSettings('models-default');
  if (todayNextAction === 'project') return void openSettings('ab-projects');
  if (todayNextAction === 'message') return void $('#input').focus();
  if ($('#input').value.trim()) return void $('#input').focus();
  if (!state.currentId || state.conv?.offRecord) await newConversation();
  $('#input').value = t("Let's plan my day: look at my list, my calendar and anything important in my mail, and help me decide what to do first.");
  $('#input').focus();
});

// ---------- keyboard shortcuts (Phase 15) ----------
const SHORTCUTS = { KeyT: openToday, KeyP: () => $('#open-planner').click(), KeyC: () => void openCalendar(), KeyK: () => $('#open-board').click(), KeyM: () => $('#open-memory').click(), KeyL: () => $('#open-library').click(), KeyB: () => $('#open-scrapbook').click(), KeyY: () => $('#open-story').click(), KeyH: () => void openSara(), KeyN: () => $('#new-chat').click(), KeyG: () => $('#open-team').click(), KeyI: () => $('#open-findings').click(), KeyV: () => $('#open-evals').click() };
document.addEventListener('keydown', (e) => {
  // Today is a view, not a window: the shortcuts work on it too.
  if (document.querySelector('dialog[open]:not(#today)')) return;
  if ((e.ctrlKey || e.metaKey) && e.key === ',') {
    e.preventDefault();
    return void openSettings();
  }
  // Ctrl+K / ⌘K opens the command bar (web/command-bar.js). Ctrl+\ / ⌘\ folds her panel.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'Backslash') {
    e.preventDefault();
    return togglePanel();
  }
  if (e.altKey && !e.ctrlKey && !e.metaKey && SHORTCUTS[e.code]) {
    e.preventDefault();
    SHORTCUTS[e.code]();
  }
});
// P3FIXES: Ctrl/⌘+Shift+O starts a new chat; Shift+Esc puts the cursor back in the message box.
document.addEventListener('keydown', (e) => {
  const want = extraShortcut(e);
  if (!want || document.querySelector('dialog[open]:not(#today)')) return;
  e.preventDefault();
  if (want === 'new') return void $('#new-chat').click();
  if (todayOpen()) closeToday({ focus: false });
  $('#input').focus();
});

// Links that open a view: /#view=today|planner|memory|scrapbook|her|settings[:page] (Phase 19).
window.saraCompanionCount = () => state.companions?.companions.length ?? 1;
const VIEWS = { today: openToday, planner: () => $('#open-planner').click(), projects: () => $('#open-projects').click(), calendar: () => void openCalendar(), board: () => $('#open-board').click(), findings: () => $('#open-findings').click(), memory: () => $('#open-memory').click(), library: () => $('#open-library').click(), scrapbook: () => $('#open-scrapbook').click(), moments: () => $('#open-moments').click(), errands: () => $('#open-errands').click(), goals: () => $('#open-goals').click(), study: () => void openStudy(), scan: () => void openScan(), journal: () => void openJournal(), apps: () => void openMyApps(), meetings: () => void openMeetingsView(), family: () => $('#open-family').click(), messages: () => $('#open-msgs').click(), msgs: () => $('#open-msgs').click(), story: () => $('#open-story').click(), her: () => void openSara(), team: () => $('#open-team').click(), evals: () => $('#open-evals').click(), help: () => $('#open-help').click(), trips: () => $('#open-trips').click(), money: () => $('#open-money').click(), business: () => $('#open-bizpack').click(), bizpack: () => $('#open-bizpack').click(), desk: () => void openWorkDesk(), house: () => void openHouseDash(), health: () => $('#open-health').click(), simple: () => void openSimpleHome(), addons: () => $('#open-addons').click(), try: () => void openTryThese(), 'whats-new': () => void openWhatsNew(), shared: () => void openSettings('co-phone'), waiting: () => void openWaiting(), records: () => void openRecords(), habits: () => void openHabitsPage(), runs: () => void openRunsPlaceK(), later: () => void openLaterPage(), day: () => void openDayRecallView(), create: () => void openCreatePlace(), images: () => void openImgStudio(), av: () => void openAvPlace(), capture: () => void openDayCapture(), focus: () => void openDayFocus(), dnd: () => void openDayDnd(), 'plan-day': () => void openDayPlan(), wrapup: () => void openDayWrap() };
function openViewFromHash() {
  // T209 E: /#project/<id>/<tab> opens a project's page at a tab.
  const pt = /^#project\//.test(location.hash) ? projectTabFromHash(location.hash) : null;
  if (pt) {
    history.replaceState(null, '', '/');
    closeOpenDialogs();
    void openProjectPage(pt.id, pt.tab);
    return true;
  }
  const v = /#view=([\w:-]+)/.exec(location.hash)?.[1];
  if (!v || !$('#main') || $('#main').hidden) return false;
  // 2.52.1: her ssh_connect link opens one server's step 3 (/#view=settings:ab-ssh&server=<id>).
  const sshServer = /[#&]server=([a-z0-9]{10})\b/.exec(location.hash)?.[1];
  // W2.5: help search links open one answer (&howto=<q>) and pulse a control (&show=<id>).
  const howtoQ = /[#&]howto=([\w-]+)/.exec(location.hash)?.[1] ?? '';
  const showId = /[#&]show=([\w-]+)/.exec(location.hash)?.[1];
  history.replaceState(null, '', '/');
  if (v === 'settings:ab-ssh' && sshServer) void openSettings('ab-ssh').then(() => focusSshServer(sshServer));
  // T89: old links to Use Sara away from home (Devices and sign-in) open the Tailscale page.
  else if (v.startsWith('settings')) void openSettings(tsPageFor(v.split(':')[1], showId), { howto: howtoQ }).then(() => showId && setTimeout(() => showMe(`#${showId}`), 350));
  // Phase 74: her citations open a document at a page (/#view=library:<id>:<page>); T175: or a section (…:s<n>).
  else if (/^create:[a-z]+$/.test(v)) void openCreatePlace(v.split(':')[1]);
  else if (/^av:[a-z]+$/.test(v)) void openAvPlace(v.split(':')[1]);
  else if (/^library:\d+/.test(v)) {
    const [, id, page] = v.split(':');
    closeOpenDialogs();
    void openLibrary(Number(id), /^s\d+$/.test(page ?? '') ? page : Number(page) || 0);
  } else if (/^project(:\d+(:[a-z]+)?)?$/.test(v)) {
    // T207 (item 1): /#view=project:<id> opens that project's home; /#view=project the latest coding project's.
    // T209 E: /#view=project:<id>:<tab> opens one tab (web/project-tabs-core.js).
    const id = Number(v.split(':')[1]) || (state.projects ?? []).filter((p) => !p.builtin && p.workspace).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]?.id;
    closeOpenDialogs();
    if (id) void openProjectPage(id, v.split(':')[2]);
  } else if (/^day:\d{4}-\d{2}-\d{2}$/.test(v)) {
    // T207 (17): /#view=day:<YYYY-MM-DD> opens what happened that day.
    closeOpenDialogs();
    void openDayRecallView(v.slice(4));
  } else VIEWS[v]?.();
  return true;
}
window.addEventListener('hashchange', openViewFromHash);
// T207 (D): keeping track. The pages refresh Today's tiles after a change.
initHabitsPage({ closeSidebar, onChange: () => todayOpen() && void loadToday() });
initReadLaterPage({ closeSidebar, onChange: () => todayOpen() && void loadToday() });
initDayRecallView({ openConversation: (id) => void openConversation(id), openMoments: () => void openMoments() });
initWhatsNextButton({ openConversation: (id) => void openConversation(id), openView: (v) => VIEWS[v]?.(), closeToday: () => todayOpen() && closeToday({ focus: false }) });
initWeekPlanStep();
// T209 F: every keyboard shortcut in the Help window, and the ? key (web/key-list.js).
initKeyListHelp({ openHelp: () => $('#help-menu').open || $('#open-help').click(), t });
// T209 F: a Compact switch on Team, Findings and Evals (the Appearance density, web/density-toggle.js).
initDevDensity(t);

// PL2d: the Help window's tours and the tour offer live in tours.js.
initTours({ openSettings, showSettingsTab, openToday, isMember, openTeam, el, state, firstRun });
// W2.5: Search help in the Help window (web/help-find.js).
initHelpFind({ t, lang: currentLang, openSettings, showMe, closeHelp: () => $('#help-menu').open && $('#help-menu').close() });
/** Phase 113: /#report=bug, /#report=idea and /#reports open the report sheet or My reports (links from /bug in the chat apps). */
function reportFromHash() {
  if (!hubReady || document.body.classList.contains('demo') || !/^#reports?\b/.test(location.hash)) return false;
  const h = location.hash;
  history.replaceState(null, '', '/');
  return hubHash(h);
}
window.addEventListener('hashchange', reportFromHash);

/** Phase 114 (F13): a starter chip (wizard step 4 and the empty chat). */
function starterButton(c, onClick) {
  const b = el('button', 'chip starter-chip', c.label);
  b.type = 'button';
  b.dataset.kind = c.kind;
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await onClick();
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
/** What a starter chip does: a real message (a coding conversation for code ones), the starter projects, or a page. */
async function runStarter(c) {
  if (c.kind === 'page') return void (await openSettings(c.page));
  if (c.kind === 'prefill') return void (await startTry(c));
  if (todayOpen()) closeToday({ focus: false });
  if (c.kind === 'starter') return void $('#pp-starter').click();
  if (c.kind === 'code' && state.conv?.mode !== 'coding') {
    const conv = await api('/conversations', { method: 'POST', body: { mode: 'coding' } });
    state.conversations.unshift(conv);
    await openConversation(conv.id);
  }
  if (state.streaming) return;
  await send(c.text);
}

initDialogs();
boot()
  .then(() => {
    setTimeout(openViewFromHash, 300);
    // Phase 34: just added a companion and chose "Switch and shape": the guided setup opens.
    if (sessionStorage.getItem('sara.openWizard') === '1') {
      sessionStorage.removeItem('sara.openWizard');
      setTimeout(() => openWizard().catch(() => {}), 600);
    }
  })
  .catch((err) => {
    document.body.textContent = t('Could not reach {brand}: {message}', { message: err.message });
  });

// ---------- search ----------
let searchTimer = null;
async function runSearch() {
  const q = $('#conv-search').value.trim();
  if (!q) return renderConversations();
  let r;
  try {
    // Phase 22: one search across everything.
    r = await api(`/find?all=1&q=${encodeURIComponent(q)}`);
  } catch (err) {
    $('#conversations').replaceChildren(el('p', 'muted small group-empty', err.message));
    return;
  }
  if ($('#conv-search').value.trim() !== q) return;
  const nav = $('#conversations');
  const clean = (x) => x.replace(/[*_`#>~]+/g, '');
  const hit = (title, snippet, open) => {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'search-hit';
    a.append(el('span', 'hit-title', title));
    if (snippet) a.append(el('span', 'hit-snippet', clean(snippet)));
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      closeSidebar();
      await open();
    });
    return a;
  };
  const openIn = async (conversationId, messageId) => {
    await openConversation(conversationId);
    if (messageId) await jumpToMessage(messageId);
  };
  const sections = [
    [t('Conversations'), r.conversations.map((x) => hit(x.title, x.kind === 'message' ? `${x.snippet}` : x.snippet, () => openIn(x.conversationId, x.messageId)))],
    [
      t('Memories'),
      r.memories.map((x) =>
        hit(x.title, x.snippet, async () => {
          $('#open-memory').click();
          $('#mem-q').value = q;
          $('#mem-q').dispatchEvent(new Event('input'));
        }),
      ),
    ],
    [t('Notes'), r.notes.map((x) => hit(`📝 ${x.title}`, x.snippet, async () => openPlannerTab('notes')))],
    [t('To-dos and reminders'), r.tasks.map((x) => hit(`${x.kind === 'reminder' ? '⏰' : '☐'} ${x.title}`, x.snippet, async () => openPlannerTab(x.kind === 'reminder' ? 'reminders' : 'tasks')))],
    [t('Scrapbook'), r.scrapbook.map((x) => hit(`♥ ${x.title}`, x.snippet, async () => (x.conversationId && x.messageId ? openIn(x.conversationId, x.messageId) : $('#open-scrapbook').click())))],
    [t('Files'), r.files.map((x) => hit(`📄 ${x.title}`, x.snippet, () => openFileView(x.workspace, x.path, q)))],
  ].filter(([, items]) => items.length);
  // S5: the same words asked across mail, files, calendars, lists and contacts too.
  const ask = hit(`✦ ${t('Ask about anything in your life')}`, `“${q}”`, async () => openAsk(q));
  ask.classList.add('search-ask');
  if (!sections.length) return nav.replaceChildren(ask, el('p', 'muted small group-empty', t('Nothing found.')));
  nav.replaceChildren(
    ask,
    ...sections.flatMap(([label, items]) => {
      const head = el('div', 'group-head');
      head.append(el('span', 'group-toggle', `${label} `), el('small', 'muted', String(items.length)));
      return [head, ...items];
    }),
  );
}

function openPlannerTab(tab) {
  $('#open-planner').click();
  setTimeout(() => document.querySelector(`#planner .tab[data-tab="${tab}"]`)?.click(), 50);
}

async function openFileView(ws, path, q) {
  const d = $('#file-view');
  $('#file-view-title').textContent = path.split('/').pop();
  $('#file-view-where').textContent = `${ws === 'main' ? t('Workspace') : t('Workspace “{name}”', { name: ws })} · ${path}`;
  $('#file-view-text').textContent = t('Loading…');
  d.showModal();
  try {
    const f = await api(`/workspaces/${encodeURIComponent(ws)}/file?path=${encodeURIComponent(path)}`);
    if (f.binary) return void ($('#file-view-text').textContent = t('(not a text file)'));
    const pre = $('#file-view-text');
    pre.textContent = f.text + (f.truncated ? '\n…' : '');
    // Show the first match.
    const word = q.toLowerCase().split(/\s+/)[0];
    const at = f.text.toLowerCase().indexOf(word);
    if (at >= 0) {
      const line = f.text.slice(0, at).split('\n').length;
      pre.scrollTop = Math.max(0, (line - 4) * 18);
    }
  } catch (err) {
    $('#file-view-text').textContent = err.message;
  }
}

$('#conv-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 250);
});
$('#conv-search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#conv-search').value) focusComposer(); // P3FIXES: a second Esc leaves the search
    $('#conv-search').value = '';
    renderConversations();
  }
});

// ---------- appearance (per device) ----------
// Phase 21: colour, chat background and layout too.
const AP_DEFAULTS = { accent: 'rose', chatbg: 'none', density: 'comfy' };
/** V3: the segmented controls' sync functions (filled in below, once the lists are on the page). */
let apSegSync = [];
// V3 (docs/ops/V3_DESIGN.md §5, the owner's defaults): Follow the system unless picked on this device
// (Sara Classic keeps Night); web/theme-boot.js applies the same rules before the first paint.
const themePick = (pal = palettePick()) => {
  const v = look.get('sara.theme');
  return v === 'light' || v === 'system' || v === 'dark' ? v : pal === 'classic' ? 'dark' : 'system';
};
// Colour: Violet unless picked (V4e; Sara Classic keeps its own rose: the stored "rose" = the palette's own).
const accentPick = (pal = palettePick()) => look.get('sara.accent') ?? paletteDefaultAccent(pal);
// V1 (docs/ops/V1_DESIGN.md → Themes): palette × Night/Day. Graphite unless picked on this device.
const PALETTES = ['graphite', 'midnight', 'slate', 'nord', 'solarized', 'paper', 'ember', 'contrast', 'classic'];
const palettePick = () => {
  const v = look.get('sara.palette');
  return PALETTES.includes(v) ? v : 'graphite';
};
// V3: Full decoration unless picked (outside Sara Classic it is the refined glass and light, v3.css).
const decorPick = () => {
  const v = look.get('sara.decor');
  return v === 'on' || v === 'off' ? v : 'on';
};
// Her portrait in work views: small unless picked (Sara Classic keeps it large, as before).
const portraitPick = (pal = palettePick()) => {
  const v = look.get('sara.portrait');
  return v === 'large' || v === 'small' || v === 'hidden' ? v : pal === 'classic' ? 'large' : 'small';
};
// The old colour names show as the presets they map onto (their stored value keeps working).
const ACCENT_NOW = { lavender: 'violet', ocean: 'cyan', forest: 'green', mono: 'grey' };
const ACCENT_VARS = [['--accent-solid', 'fill'], ['--accent-text', 'text'], ['--on-accent', 'on'], ['--accent', 'fill'], ['--accent-2', 'text'], ['--btn-fill', 'fill'], ['--on-btn', 'on']];
function readCustomAccent() {
  try {
    const c = JSON.parse(look.get('sara.accentCustom') ?? 'null');
    return c?.dark && c?.light ? c : null;
  } catch {
    return null;
  }
}
// wintop: the Windows app paints its top resize band and the place under the caption buttons
// itself; without being told it used Sara Classic's background there, a light (or dark) bar above
// every other palette. The page says the colour of its top edge: V4's status strip (--surface-1 at
// 82% over the page) while the app view shows, otherwise the page's own background.
var shellTheme = '';
var shellSaid = '';
function cssHex(value) {
  const probe = document.createElement('i');
  probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
  probe.style.color = value;
  document.body?.append(probe);
  const c = probe.isConnected ? getComputedStyle(probe).color : '';
  probe.remove();
  // "rgb(r, g, b)" or, for color-mix(), "color(srgb r g b)" with 0–1 channels.
  let m = /^rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)/.exec(c);
  let rgb = m ? m.slice(1, 4).map(Number) : null;
  m = rgb ? null : /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(c);
  if (m) rgb = m.slice(1, 4).map((v) => Number(v) * 255);
  if (!rgb || rgb.some((v) => !(v >= 0 && v <= 255.5))) return '';
  return `#${rgb.map((v) => Math.round(Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}
function shellFrame() {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const s0 = cs.getPropertyValue('--surface-0').trim();
  const s1 = cs.getPropertyValue('--surface-1').trim();
  if (!s0) return '';
  const main = document.getElementById('main');
  const strip = root.dataset.palette !== 'classic' && main && !main.hidden && s1;
  return cssHex(strip ? `color-mix(in srgb, ${s1} 82%, ${s0})` : s0);
}
function sayShellTheme() {
  const root = document.documentElement;
  if (!shellTheme || !root.classList.contains('shell') || root.classList.contains('shell-test')) return;
  const frame = shellFrame();
  // 3.5.2: also what it really shows ("Follow the system" is decided by this page's own
  // prefers-color-scheme, which the app's reading of the registry can disagree with).
  const shown = root.dataset.theme === 'light' ? 'day' : 'night';
  // Fred fix A: and that it draws the title strip (the app keeps its own strip until a page says so).
  const titlebar = (Number.parseInt(root.style.getPropertyValue('--titlebar'), 10) || 0) > 0;
  const said = `${shellTheme} ${shown} ${frame} ${titlebar}`;
  if (said === shellSaid) return;
  shellSaid = said;
  window.saraShellSay?.({ type: 'theme', theme: shellTheme, shown, ...(frame ? { frame } : {}), ...(titlebar ? { titlebar: true } : {}) });
}
function applyAppearance() {
  const theme = themePick();
  const light = theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  const root = document.documentElement;
  root.dataset.theme = light ? 'light' : 'dark';
  root.classList.toggle('theme-day', light);
  root.classList.toggle('theme-night', !light);
  const pal = palettePick();
  for (const k of Object.keys(AP_DEFAULTS)) root.dataset[k] = k === 'accent' ? accentPick(pal) : (look.get(`sara.${k}`) ?? AP_DEFAULTS[k]);
  // V1: palette, decoration, her portrait and a custom accent (the same rules as web/theme-boot.js).
  root.dataset.palette = pal;
  root.dataset.decor = matchMedia('(prefers-reduced-transparency: reduce)').matches ? 'off' : decorPick(pal);
  root.dataset.portrait = portraitPick();
  // docs/PERFORMANCE.md: Glass blur (Auto is off in Firefox, where the blur made every frame slow).
  root.dataset.glass = glassPlan(look.get('sara.glass'), navigator.userAgent);
  const custom = root.dataset.accent === 'custom' ? readCustomAccent()?.[light ? 'light' : 'dark'] : null;
  for (const [v, k] of ACCENT_VARS) {
    if (custom) root.style.setProperty(v, custom[k]);
    else root.style.removeProperty(v);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--surface-0').trim() || (light ? '#faf7f5' : '#0f0d17'));
  root.style.setProperty('--chat-size', `${look.get('sara.textSize') ?? '15'}px`);
  placeRail(pal !== 'classic');
  // The Windows/Mac app follows: its title bar, backdrop and first paint (web/theme-boot.js), and
  // (wintop) its frame above the page in this palette's top colour.
  shellTheme = theme === 'light' ? 'day' : theme === 'system' ? 'system' : 'night';
  sayShellTheme();
}
applyAppearance();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyAppearance);
// 3.3.0 (ezplain): Sara Classic is more than colors: say so under the palettes, with the way back.
function classicNote() {
  const row = document.querySelector('#settings .ap-pal-row');
  if (!row) return;
  let note = document.getElementById('ap-classic-note');
  if (!note) {
    note = el('p', 'small muted ap-classic-note');
    note.id = 'ap-classic-note';
    row.after(note);
  }
  const classic = document.documentElement.dataset.palette === 'classic' || $('#ap-palette')?.value === 'classic';
  note.textContent = classic ? t('{brand} Classic changes the whole layout, not only the colors: chat bubbles, a pink look and the older sidebar. To go back to the new look, pick Graphite (or any other palette).') : t('{brand} Classic (the last palette) changes the whole layout, not only the colors.');
}
classicNote();
$('#ap-palette')?.addEventListener('change', () => setTimeout(classicNote, 0));
document.addEventListener('click', (e) => {
  if (e.target.closest?.('#ap-pals')) setTimeout(classicNote, 0);
  // 3.3.0 (ezplain): small "go to that page" links inside Settings (her picture lives in one place).
  const go = e.target.closest?.('button[data-open-page]');
  if (go) void openSettings(go.dataset.openPage);
});
$('#ap-theme').value = themePick();
$('#ap-size').value = look.get('sara.textSize') ?? '15';
$('#ap-typing').value = localStorage.getItem('sara.typing') ?? 'instant';
$('#ap-typing').addEventListener('change', () => localStorage.setItem('sara.typing', $('#ap-typing').value));
// T90: the first document she makes in a turn opens beside the chat, or waits for Open (this device).
$('#ap-docopen').value = autoOpenOn() ? 'open' : 'off';
$('#ap-docopen').addEventListener('change', () => {
  localStorage.setItem('sara.docOpen', $('#ap-docopen').value === 'off' ? 'off' : 'open');
});
$('#ap-enter').value = enterSendsOn() ? 'on' : 'off';
$('#ap-enter').addEventListener('change', () => setEnterSends($('#ap-enter').value !== 'off'));
$('#ap-theme').addEventListener('change', () => {
  look.set('sara.theme', $('#ap-theme').value);
  applyAppearance();
});
$('#ap-size').addEventListener('change', () => {
  look.set('sara.textSize', $('#ap-size').value);
  applyAppearance();
});
for (const k of Object.keys(AP_DEFAULTS)) {
  const sel = $(`#ap-${k}`);
  const stored = k === 'accent' ? accentPick() : (look.get(`sara.${k}`) ?? AP_DEFAULTS[k]);
  sel.value = k === 'accent' ? (ACCENT_NOW[stored] ?? stored) : stored;
  sel.addEventListener('change', () => {
    if (k === 'accent' && sel.value === 'custom' && !readCustomAccent()) return void setCustomAccent($('#ap-accent-custom').value);
    look.set(`sara.${k}`, sel.value);
    // V4d: an explicit pick remembers the palette it was made in (leaving Classic keeps it, see below).
    if (k === 'accent') look.set('sara.accentPicked', palettePick());
    applyAppearance();
    showAppearance();
  });
}
// V1: palette cards (a preview of each palette's Night and Day), decoration and her portrait.
for (const o of $('#ap-palette').options) {
  const b = el('button', 'ap-pal');
  b.type = 'button';
  b.dataset.pal = o.value;
  b.setAttribute('role', 'radio');
  const pv = el('span', 'ap-pal-pv');
  pv.setAttribute('aria-hidden', 'true');
  pv.append(el('i', 'pv-d'), el('i', 'pv-l'));
  b.append(pv, el('span', 'ap-pal-name', o.textContent));
  b.addEventListener('click', () => {
    $('#ap-palette').value = o.value;
    $('#ap-palette').dispatchEvent(new Event('change'));
  });
  $('#ap-pals').append(b);
}
function showAppearance() {
  const pal = palettePick();
  $('#ap-palette').value = pal;
  for (const b of $('#ap-pals').children) b.setAttribute('aria-checked', String(b.dataset.pal === pal));
  $('#ap-decor').value = decorPick();
  $('#ap-glass').value = ['on', 'off'].includes(look.get('sara.glass')) ? look.get('sara.glass') : 'auto';
  $('#ap-portrait').value = portraitPick(pal);
  $('#ap-theme').value = themePick(pal);
  $('#ap-accent').value = ACCENT_NOW[accentPick(pal)] ?? accentPick(pal);
  for (const f of apSegSync) f();
  $('#ap-custom-row').hidden = $('#ap-accent').value !== 'custom';
  const c = readCustomAccent();
  if (c) $('#ap-accent-custom').value = $('#ap-accent-hex').value = c.hex;
}
// V4d: her picture (orb, her portrait or yours) and how run cards start (folded or open), this device.
for (const [id, key, def] of [['ap-herpic', 'sara.herPicture', ''], ['ap-runs', 'sara.runDetails', 'folded']]) {
  const sel = $(`#${id}`);
  sel.value = look.get(key) ?? (def || (state.customAvatar ? 'own' : herOwnLook() ? 'portrait' : 'orb'));
  sel.addEventListener('change', () => {
    look.set(key, sel.value);
    if (id === 'ap-herpic' && state.lastFace) setFace(state.lastFace);
    if (id === 'ap-herpic') syncAvatarRows();
  });
}
// A1: the 3D model and the face fit (web/avatar-settings.js).
const { syncRows: syncAvatarRows } = initAvatarSettings({
  t,
  refresh: () => state.lastFace && setFace(state.lastFace),
  reloadVrm,
  ownPicture: () => state.customAvatar,
});
syncAvatarRows();
$('#ap-herpic-upload').addEventListener('click', () => {
  $('#settings').close();
  void openSara();
});
$('#avatar-ap-link').addEventListener('click', () => {
  $('#sara-dialog').close();
  void openSettings('you-appearance');
});
$('#ap-palette').addEventListener('change', () => {
  const to = $('#ap-palette').value;
  look.set('sara.palette', to);
  // V4e: a palette is a full preset: its default colour (Violet; Sara Classic its rose) replaces any
  // picked or custom colour, which can be changed again after.
  for (const k of PALETTE_RESETS) look.del(k);
  applyAppearance();
  showAppearance();
});
for (const k of ['decor', 'portrait', 'glass']) {
  $(`#ap-${k}`).addEventListener('change', () => {
    look.set(`sara.${k}`, $(`#ap-${k}`).value);
    applyAppearance();
  });
}
// Custom accent: worked out once on save (web/accent.js), copied by theme-boot.js before paint.
function setCustomAccent(hex) {
  const c = customAccent(hex);
  if (!c) return false;
  look.set('sara.accentCustom', JSON.stringify(c));
  look.set('sara.accent', 'custom');
  look.set('sara.accentPicked', palettePick());
  $('#ap-accent').value = 'custom';
  applyAppearance();
  showAppearance();
  return true;
}
$('#ap-accent-custom').addEventListener('change', () => setCustomAccent($('#ap-accent-custom').value));
$('#ap-accent-hex').addEventListener('change', () => {
  const v = $('#ap-accent-hex').value.trim();
  if (!setCustomAccent(v.startsWith('#') ? v : `#${v}`)) $('#ap-accent-hex').value = readCustomAccent()?.hex ?? '';
});
showAppearance();
// "Use on all my devices": the owner's settings keep the set; a device that never chose starts from it.
function currentAppearance() {
  const decor = look.get('sara.decor');
  return {
    palette: palettePick(), theme: themePick(), accent: accentPick(), density: look.get('sara.density') ?? 'comfy', portrait: portraitPick(),
    ...(decor ? { decor } : {}), ...(look.get('sara.accent') === 'custom' ? { accentCustom: readCustomAccent() } : {}),
    access: currentAccess(),
  };
}
$('#ap-sync').addEventListener('click', async () => {
  try {
    await api('/settings', { method: 'PUT', body: { appearance: currentAppearance() } });
    $('#ap-sync-state').textContent = t('Saved. A new device starts with this look.');
  } catch (err) {
    $('#ap-sync-state').textContent = err.message;
  }
});
function adoptAppearance(a) {
  if (!a || look.get('sara.palette')) return false;
  const keys = { palette: 'sara.palette', theme: 'sara.theme', accent: 'sara.accent', density: 'sara.density', portrait: 'sara.portrait', decor: 'sara.decor' };
  for (const [k, key] of Object.entries(keys)) if (a[k]) look.set(key, a[k]);
  if (a.accentCustom) look.set('sara.accentCustom', JSON.stringify(a.accentCustom));
  adoptAccess(a.access);
  localStorage.setItem('sara.v1Notice', 'seen');
  applyAppearance();
  $('#ap-theme').value = themePick();
  $('#ap-accent').value = ACCENT_NOW[accentPick()] ?? accentPick();
  $('#ap-density').value = a.density ?? 'comfy';
  showAppearance();
  return true;
}
// The one-time notice for people who used Sara before the new look (new installs never see it).
function offerV1Notice(existing) {
  if (look.get('sara.palette') || localStorage.getItem('sara.v1Notice')) return;
  localStorage.setItem('sara.v1Notice', 'seen');
  if (existing) $('#v1-notice').hidden = false;
}
$('#v1-classic').addEventListener('click', () => {
  look.set('sara.palette', 'classic');
  $('#v1-notice').hidden = true;
  applyAppearance();
  showAppearance();
});
$('#v1-notice-close').addEventListener('click', () => {
  look.set('sara.palette', palettePick());
  $('#v1-notice').hidden = true;
});
// Colour swatches: tap one instead of using the list.
for (const o of $('#ap-accent').options) {
  if (o.value === 'custom') continue;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ap-swatch';
  b.dataset.accent = o.value;
  b.title = o.textContent;
  b.addEventListener('click', () => {
    $('#ap-accent').value = o.value;
    $('#ap-accent').dispatchEvent(new Event('change'));
  });
  $('#ap-swatches').append(b);
}
$('#ap-swatches').removeAttribute('aria-hidden');
// V3 (docs/ops/V3_DESIGN.md §4): Custom sits in the swatch row too, and the swatch row is the Colour
// control (its list stays underneath for Sara Classic, tips and links).
{
  const b = el('button', 'ap-swatch ap-swatch-custom');
  b.type = 'button';
  b.dataset.accent = 'custom';
  b.title = t('Custom');
  b.append(icon('plus') ?? '');
  b.addEventListener('click', () => {
    $('#ap-accent').value = 'custom';
    $('#ap-accent').dispatchEvent(new Event('change'));
  });
  $('#ap-swatches').append(b);
  for (const s of $('#ap-swatches').children) s.setAttribute('aria-label', s.title);
}
/**
 * V3 §4: a segmented control for a short list (Night or Day, Layout, Text size, Her picture, Decoration,
 * Sessions shown). It drives the list it stands for: the same value, the same change event, the same
 * tip; screens.css/v3.css show the list in Sara Classic and the segments everywhere else.
 */
function apSegment(id) {
  const sel = $(`#${id}`);
  const seg = el('span', 'ap-seg');
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', sel.closest('label')?.firstChild?.textContent?.trim() || id);
  const sync = () => {
    for (const b of seg.children) b.setAttribute('aria-checked', String(b.dataset.value === sel.value));
  };
  for (const o of sel.options) {
    const b = el('button', 'ap-seg-opt');
    b.type = 'button';
    b.dataset.value = o.value;
    b.setAttribute('role', 'radio');
    const [head, ...rest] = o.textContent.split(': ');
    if (rest.length) {
      seg.classList.add('ap-seg-cards');
      b.append(el('b', '', head), el('span', '', rest.join(': ')));
    } else b.textContent = o.textContent;
    if ('raw' in o.dataset) b.dataset.raw = '';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (sel.value === o.value) return;
      sel.value = o.value;
      sel.dispatchEvent(new Event('change'));
      sync();
    });
    seg.append(b);
  }
  sel.addEventListener('change', sync);
  sel.closest('label')?.classList.add('ap-has-seg');
  sel.after(seg);
  sync();
  return sync;
}
apSegSync = ['ap-theme', 'ap-motion', 'ap-decor', 'ap-density', 'ap-size', 'ap-portrait', 'ap-sessions'].map(apSegment);
// V5.5: the Accessibility group; the switch also sets Text size in chat (redrawn here).
initA11y({ after: () => { $('#ap-size').value = look.get('sara.textSize') ?? '15'; applyAppearance(); for (const f of apSegSync) f(); } });
// Reset to defaults: forgets this device's look (the owner's defaults apply; docs/APPEARANCE.md).
const AP_KEYS = ['sara.palette', 'sara.alive', 'sara.theme', 'sara.accent', 'sara.accentPicked', 'sara.herPicture', 'sara.runDetails', 'sara.accentCustom', 'sara.decor', 'sara.glass', 'sara.portrait', 'sara.density', 'sara.chatbg', 'sara.textSize', 'sara.typing', PAGE_KEY];
$('#ap-reset').addEventListener('click', () => {
  if (!confirm(t('Reset how Sara looks on this device to the defaults?'))) return;
  for (const k of AP_KEYS) look.del(k);
  // Leaving the default palette must not bring back the one-time new-look notice.
  localStorage.setItem('sara.v1Notice', 'seen');
  applyAppearance();
  showAppearance();
  $('#ap-density').value = 'comfy';
  $('#ap-chatbg').value = 'none';
  $('#ap-size').value = look.get('sara.textSize') ?? '15';
  $('#ap-typing').value = localStorage.getItem('sara.typing') ?? 'instant';
  $('#ap-docopen').value = autoOpenOn() ? 'open' : 'off';
  $('#ap-sessions').value = String(pageSize(localStorage));
  for (const f of apSegSync) f();
  shownRows.clear();
  renderConversations();
  $('#ap-sync-state').textContent = t('Back to the defaults on this device.');
});

// ---------- project page ----------
let pageProject = null;
function fmtSize(n) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
async function loadProjectGit(ws) {
  const g = ws ? await api(`/workspaces/${encodeURIComponent(ws)}/git`).catch(() => ({ repo: false })) : { repo: false };
  $('#pp-git-none').hidden = g.repo || !ws;
  for (const id of ['pp-git-status', 'pp-git-diff-box', 'pp-git-log-box']) $(`#${id}`).hidden = !g.repo;
  if (!g.repo) return void ($('#pp-git-branch').textContent = '');
  const lines = g.status.trim().split('\n');
  $('#pp-git-branch').textContent = lines[0].replace(/^## /, '· ');
  $('#pp-git-status').textContent = lines.slice(1).join('\n') || t('No uncommitted changes.');
  const diff = $('#pp-git-diff');
  diff.replaceChildren(
    ...g.diff.split('\n').map((l) => el('div', l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '', l || ' ')),
  );
  $('#pp-git-diff-box').hidden = !g.diff.trim();
  $('#pp-git-log').textContent = g.log.trim() || t('No commits yet.');
}
$('#pp-git-refresh').addEventListener('click', () => loadProjectGit(pageProject?.workspace));

async function loadProjectPreviews(ws) {
  const box = $('#pp-previews');
  const r = ws ? await api(`/previews?workspace=${encodeURIComponent(ws)}`).catch(() => ({ previews: [] })) : { previews: [] };
  if (!r.previews.length) return box.replaceChildren(el('p', 'muted small', ws ? t('No app is being previewed here right now.') : t('This project has no workspace.')));
  box.replaceChildren(
    ...r.previews.map((p) => {
      const row = el('div', 'pp-item pp-preview');
      row.append(el('span', '', `🖥️ ${t('Port')} ${p.port} · ${t('job')} #${p.jobId}`));
      const open = el('button', 'ghost small', t('Open'));
      open.type = 'button';
      open.addEventListener('click', () => {
        $('#project-page').close();
        openPreview(p.url);
      });
      const stop = el('button', 'ghost small', t('Close link'));
      stop.type = 'button';
      stop.addEventListener('click', async () => {
        await api(`/previews/${p.token}`, { method: 'DELETE' }).catch(() => {});
        if (state.previewUrl?.includes(p.token)) closePreview();
        void loadProjectPreviews(ws);
      });
      row.append(open, stop);
      return row;
    }),
  );
}

/** Phase 108: one session on the project page (with its room chip and the ended mark). */
function projectConvRow(c, builtin) {
  const shown = builtin ? channelTitle(c) : c.title;
  const a = el('a', 'pp-item', shown);
  a.href = '#';
  if (c.room && (!builtin || c.room.kind === 'dm' || !shown.includes(c.room.title))) a.append(el('small', 'muted conv-room-chip', ` · ${builtin ? chipLabel(c.room) : `${c.channel.replace(/-work|-nsfw/g, '')} · ${chipLabel(c.room)}`}`));
  else if (c.room?.kind === 'group') a.append(el('small', 'muted conv-room-chip', ` · ${t('group')}`));
  if (c.endedAt && c.channel !== 'web') a.append(el('small', 'muted', ` ${t('(ended)')}`));
  if (c.archivedAt) a.append(el('small', 'muted', ` ${t('(archived)')}`));
  a.addEventListener('click', async (e) => {
    e.preventDefault();
    $('#project-page').close();
    await openConversation(c.id);
  });
  return a;
}

/** Phase 108: the project page's sessions: the newest few, then See more in pages of 20 from the server. */
function renderProjectConvs(list, more) {
  const builtin = Boolean(pageProject?.builtin);
  const box = $('#pp-convs');
  if (!list.length) return void box.replaceChildren(emptyState({ icon: 'chat', text: t('No conversations yet.') }));
  box.replaceChildren(...list.map((c) => projectConvRow(c, builtin)));
  if (!more) return;
  const b = el('button', 'ghost conv-see-more pp-see-more', t('See more ({n})', { n: more }));
  b.type = 'button';
  b.addEventListener('click', async () => {
    b.disabled = true;
    b.textContent = t('Loading…');
    try {
      const r = await api(`/conversations?project=${pageProject.id}&limit=${PAGE_STEP}&before=${encodeURIComponent(cursorOf(list))}`);
      const next = mergePage(list, r.conversations ?? []);
      renderProjectConvs(next, r.more ?? 0);
      box.querySelectorAll('a.pp-item')[list.length]?.focus();
    } catch (err) {
      b.disabled = false;
      b.textContent = err.message;
    }
  });
  const row = el('div', 'conv-more-row');
  row.append(b);
  box.append(row);
}

/** Phase 108: the channel project card (what it holds, Show in the sidebar, Group by room, its settings, Put them back). */
function renderChannelCard(p) {
  const card = $('#pp-channel');
  card.hidden = !p.builtin;
  if (!p.builtin) return;
  const name = p.channel?.name ?? p.name;
  $('#pp-ch-about').textContent = t('New {channel} sessions land here by themselves; your chats in the app stay in your own projects.', { channel: name });
  $('#pp-ch-shown').checked = !p.hidden;
  $('#pp-ch-rooms').checked = byRoomOn(p.id);
  $('#pp-ch-settings').textContent = t('{channel} settings', { channel: name });
  const filed = p.filed ?? 0;
  $('#pp-ch-unfile').hidden = !filed;
  $('#pp-ch-unfile').textContent = filed === 1 ? t('Put back the 1 chat filed here') : t('Put back the {n} chats filed here', { n: filed });
  $('#pp-ch-status').textContent = '';
  // Phase 110 (CH4): the channel's rooms, each with Keep up with this room (Telegram and Discord).
  const bridge = p.channel?.bridge;
  $('#pp-rooms-box').hidden = bridge !== 'telegram' && bridge !== 'discord';
  if (!$('#pp-rooms-box').hidden) void loadRoomList($('#pp-rooms'), bridge).then((rooms) => ($('#pp-rooms-box').hidden = !rooms?.length));
}

async function openProjectPage(id, tab) {
  const d = await api(`/projects/${id}?limit=${pageSize(localStorage)}`);
  const builtin = Boolean(d.project.builtin);
  void loadProjectGit(d.project.workspace);
  void loadProjectPreviews(d.project.workspace);
  pageProject = d.project;
  // Phase 50: the Map tab shows her code map of the workspace. T209 E: the page's tabs (web/project-tabs.js), at `tab` when a link asks for one.
  resetProjectMap(d.project.workspace, { builtin, project: d.project, tab });
  $('#pp-title').textContent = d.project.name;
  $('#pp-ws').textContent = builtin ? '' : d.project.workspace ? [t('workspace: {name}', { name: d.project.workspace }), runsOnWords(d.project.workspace)].filter(Boolean).join(' · ') : t('no workspace');
  // Phase 108: a channel project's page: its sessions and the channel card; to-dos and notes only when it has some.
  renderChannelCard(d.project);
  $('#pp-map-tab').closest('.pp-tabs').hidden = builtin;
  $('#pp-overview').classList.toggle('pp-grid-channel', builtin);
  $('#pp-git-refresh').closest('section').hidden = builtin;
  $('#pp-new-conv').hidden = builtin;
  $('#pp-starter').hidden = builtin;
  $('#pp-tasks').closest('section').hidden = builtin && !d.tasks.length;
  $('#pp-notes').closest('section').hidden = builtin && !d.notes.length;
  $('#pp-previews').closest('section').hidden = builtin;
  $('#pp-files').closest('section').hidden = builtin;
  renderProjectConvs(d.conversations, d.more ?? 0);
  const open = d.tasks.filter((t) => t.status !== 'done');
  const done = d.tasks.filter((t) => t.status === 'done');
  $('#pp-tasks').replaceChildren(
    ...open.map((t) => taskRow(t)),
    ...(done.length ? [el('p', 'muted small', `${done.length} done`)] : []),
    ...(!d.tasks.length ? [el('p', 'muted small', t('No to-dos.'))] : []),
  );
  $('#pp-notes').replaceChildren(
    ...(d.notes.length
      ? d.notes.map((n) => {
          const det = document.createElement('details');
          det.className = 'pp-note';
          det.append(el('summary', '', n.title), el('div', 'pp-note-body', n.body));
          return det;
        })
      : [el('p', 'muted small', t('No notes.'))]),
  );
  $('#pp-file-view').hidden = true;
  if (!d.project.workspace) {
    $('#pp-files-count').textContent = '';
    $('#pp-files').replaceChildren(el('p', 'muted small', t('Give this project a workspace (Edit) to keep its files together.')));
  } else {
    $('#pp-files-count').textContent = d.files.length ? t('{n}, newest first', { n: `${d.files.length}${d.filesTruncated ? '+' : ''}` }) : '';
    $('#pp-files').replaceChildren(
      ...(d.files.length
        ? d.files.map((f) => {
            const a = el('a', 'pp-item pp-file', f.path);
            a.href = '#';
            a.append(el('small', 'muted', ` ${fmtSize(f.size)} · ${new Date(f.modifiedAt).toLocaleDateString()}`));
            a.addEventListener('click', async (e) => {
              e.preventDefault();
              const v = $('#pp-file-view');
              try {
                const r = await api(`/workspaces/${encodeURIComponent(d.project.workspace)}/file?path=${encodeURIComponent(f.path)}`);
                v.textContent = r.binary ? t('{path} is not a text file ({size}).', { path: f.path, size: fmtSize(r.size) }) : r.text + (r.truncated ? `\n… ${t('(first 200 KB shown)')}` : '');
              } catch (err) {
                v.textContent = err.message;
              }
              v.hidden = false;
              v.scrollIntoView({ block: 'nearest' });
            });
            return a;
          })
        : [el('p', 'muted small', t('The workspace is empty.'))]),
    );
  }
  void renderProjectShare(d.project, d.conversations); // U4.26: Shared with friends
  if (!$('#project-page').open) $('#project-page').showModal();
}
function taskRow(tk) {
  const row = el('label', 'pp-task');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.addEventListener('change', async () => {
    await api(`/tasks/${tk.id}`, { method: 'PATCH', body: { status: 'done' } });
    await openProjectPage(pageProject.id);
  });
  row.append(cb, el('span', '', tk.title));
  if (tk.dueAt) row.append(el('small', 'muted', ` ${t('due {date}', { date: new Date(tk.dueAt).toLocaleDateString() })}`));
  return row;
}
initProjectMap(() => pageProject?.workspace ?? null);
// C13: the project page's Workspace tab and Settings → GitHub → Her commits (web/workspace-view.js).
initWorkspaceView({ api, el, workspace: () => pageProject?.workspace ?? null, projectId: () => pageProject?.id ?? null });
initProjectHome({ api, el, project: () => pageProject, openConversation: (id) => openConversation(id), openBoard: () => $('#open-board').click(), close: () => $('#project-page').close() });
initPeEase({ project: () => pageProject, openConversation: (id) => openConversation(id), close: () => $('#project-page').close() });
// T209 B: a card asks for a Settings page (her email for project feedback, Google for Docs exports).
document.addEventListener('sara:open-settings', (e) => void openSettings(typeof e.detail === 'string' ? e.detail : undefined));
initWorkspaceHost({ api, demo: () => document.body.classList.contains('demo'), member: isMember });
initSkills();
initPlugins();
// Phase 116: the split Send button, the waiting chips and the side question's card.
initBusy({ api, state, append, bubble, el, canSteer: () => !state.conv?.partner, allowed: busySendAllowed, sendNow: (text) => void send(text) });
// Phase 118: this chat's goal and repeats (web/persist.js).
initPersist({ api, state, el, openConversation: (id) => void openConversation(id), openSettings: (page) => void openSettings(page) });
// Phase 123: the short tool list and Tidy this chat (web/lean.js).
initLean({ api, state, el, reload: () => void openConversation(state.currentId), newSession: () => void runChatCommand('/new') });
// Phase 121: routines (Planner → Routines) and the safety check-up (Settings → Privacy & system).
initRoutines({ api, el, openConversation: (id) => { $('#planner').close(); void openConversation(id); }, openSettings: (page) => { $('#planner').close(); void openSettings(page); } });
// E5: Read together (web/read-together.js): the Library's Read together opens beside this chat.
initReadTogether({ api, current: () => state.currentId });
initDocViewer({ current: () => state.currentId });
// T121: a web page, SVG, PDF or picture she wrote (T145: and .md/.txt) opens beside the chat from its row in "Files changed".
setWorkspaceOpener({ can: (path) => Boolean($('#dv-panel')) && !document.body.classList.contains('demo') && canViewWs(path), open: (path) => openViewer({ type: 'ws', ws: state.conv?.workspace || 'main', path, name: String(path).split('/').pop() }) });
// E4: Watch a file (web/watches.js): Ask about this puts his own question in the message box of the watch's chat.
// EC12: Team → Crews (web/crews.js); its chat card opens the Team dialog or the crew's chat.
initCrews({ api, el, openConversation: (id) => openConversation(id), openTeam: () => openTeam() });
// S8: Team → Team runs (web/team-runs.js); its chat card opens the Team dialog on the run.
initTeamRuns({ api, el, openConversation: (id) => openConversation(id), openTeam: () => openTeam() });
// C10: Team → Workers that stay (web/workers.js).
initWorkers({ api, el, openConversation: (id) => openConversation(id) });
// EC13: Memory → Overnight tidy and its morning card (web/memory-tidy.js).
initMemoryTidy({ api, el, openMemory: () => $('#open-memory').click() });
// C12: Memory → How she works with you (web/working-style.js).
initWorkingStyle({ api, el });
// T76: Settings → You → About you → Your day (web/my-day.js).
initMyDay({ api });
initPhoneHelper({ api });
// E1: Settings → Data sources, the Watching tile and the live-watch chat card (web/data-sources.js).
initDataSources({ api, el, openSettings: (page) => void openSettings(page) });
initStocks({ api, el });
// T207 B: shipping a project (web/shipping.js): the Settings page and the chat card.
initShipping({ openSettings: (page) => void openSettings(page) });
intentInit({
  openConversation: (id) => {
    if ($('#project-page').open) $('#project-page').close();
    return openConversation(id);
  },
  send: (text) => send(text),
  prefill: (text) => {
    $('#input').value = text;
    $('#input').dispatchEvent(new Event('input'));
    $('#input').focus();
  },
  openProjectPage: (id, tab) => openProjectPage(id, tab),
  openProjectDialog: () => openProjectDialog(null),
});
initWatches({
  api,
  el,
  ask: async (id, text) => {
    if ($('#planner').open) $('#planner').close();
    if (state.currentId !== id) await openConversation(id);
    $('#input').value = text;
    $('#input').dispatchEvent(new Event('input'));
    $('#input').focus();
  },
  openWatches: async () => {
    await openRoutinesAt('');
    $('#rt-watch-h')?.scrollIntoView({ block: 'start' });
  },
});
initSafetyCheck({ api, el, openSettings: (page) => void openSettings(page) });
initGovernance({ api, el, openSettings: (page) => void openSettings(page) });
// EC11 + EC15: shared links and usage reports (web/sharing.js, web/usage-report.js).
initSharing({ api, el });
initSelfCode({ api, proof: () => confirmProof() });
initLegacy({ api, el, confirmProof, copyText }); // V5.3 legacy access
initDashboard({ api }); // U5.34
// EC17: Retention and legal hold (web/data-rights.js).
initDataRights({ api, el, openSettings: (page) => void openSettings(page) });
// R7: Settings → Household → People on this server → Tools for household members (web/member-tools.js).
initMemberTools({ api });
// R4: Settings → Connections → iPhone Shortcuts (web/shortcuts-page.js).
initShortcutsPage({ api, el, copyText });
// D2: Settings → Connections → Phone and notifications → Wear OS watch (web/wear-page.js).
initWearPage({ api, el });
// EC26: Settings → Sara → At work (web/work-profile.js).
initWorkProfile({ api, el });
initUsageReport({ api, el, isMember });
// C8: spend limits, Token Saver and its badge (web/spend.js).
initSpend({ api, el, isMember });
// V1.5: Cost autopilot (web/cost-autopilot.js).
initCostAutopilot({ api, el });
// T49: Test my models (web/model-tests.js); Use fills a job row like the side-by-side test does.
initModelTests({
  api,
  providers: () => state.providers.providers,
  jobs: () => jobsUi.jobs ?? [],
  modelPick,
  providerSelect,
  rows: () => jobsUi.rows,
  currentModel: (job) => {
    const r = jobsUi.rows.get(job);
    if (!r || r.pick.sel.value === '__auto') return null;
    return r.pick.value() ?? (state.defaultModel ? { providerId: state.defaultProviderId, model: state.defaultModel } : null);
  },
  useModel: async (job, providerId, model) => {
    const r = jobsUi.rows.get(job);
    if (!r) return false;
    await r.pick.set(providerId, model);
    r.refresh?.();
    r.el.classList.add('picked');
    markSettingsArea('models-routes');
    markDirty($('#settings'));
    return true;
  },
  reload: () => renderRoutes(),
});
// T96 (F2): the model check-up (web/model-checkup.js); Use for talking fills the Talking row.
initModelCheckup({
  api,
  modelPick,
  labelOf: (pid) => state.providers.providers.find((p) => p.id === pid)?.label ?? '',
  defaultModel: () => (state.defaultProviderId && state.defaultModel ? { providerId: state.defaultProviderId, model: state.defaultModel } : null),
  useModel: async (job, providerId, model) => {
    const r = jobsUi.rows.get(job);
    if (!r) return false;
    await r.pick.set(providerId, model);
    r.refresh?.();
    r.el.classList.add('picked');
    markSettingsArea('models-routes');
    markDirty($('#settings'));
    return true;
  },
});
// EC25: Settings → Household → Trust report (web/trust-report.js).
initTrustReport({ api, el });
// Phase 120: the @ menu and chips; who may use references here is decided again by the server.
initRefs({
  api, state, el, openSettings: (page) => void openSettings(page),
  // Phase 128 (PL2b, N20): a new chat has no conversation until the first message, and @ showed
  // nothing there. A new chat is an everyday chat in the main folder, so @ works; the conversation is
  // made when a reference needs it (ensure). Where @ can't be used, the menu says so in one line.
  place: () => {
    const conv = state.conv;
    if (isMember() || document.body.classList.contains('demo')) return null;
    if (!conv) return { workspace: true, url: true };
    if (conv.partner || isGroup(conv)) return null;
    if (conv.offRecord) return { workspace: false, url: !conv.private };
    return { workspace: true, url: !conv.private };
  },
  hint: () => (state.conv?.partner ? t('@ works in your own chats, not in a chat with someone else.') : state.conv?.offRecord && state.conv.private ? t('@ doesn’t attach anything in a private off-the-record chat.') : ''),
  ensure: () => ensureConversation(),
});
// Phase 128 (PL2b, N19): the / menu (web/slash.js). Group, partner and off-the-record chats only
// offer the commands that work there; a household member's list comes filtered from the server.
initSlash({
  api, el, t,
  chat: () => {
    if (document.body.classList.contains('demo') || state.editing) return null;
    const conv = state.conv;
    return { own: !conv || !(conv.partner || isGroup(conv) || conv.offRecord), offRecord: Boolean(conv?.offRecord) };
  },
  // G3: /plan in coding chats (sent as Plan first, never as a command).
  extra: () => (state.conv?.mode === 'coding' && !isMember() ? [planSlash()] : []),
});
initWhen({ api, el });
// S5: the ask box (web/ask-everything.js).
initAsk({
  api,
  el,
  openChat: async (id, messageId) => {
    if (todayOpen()) closeToday({ focus: false });
    await openConversation(id);
    if (messageId) await jumpToMessage(messageId);
  },
  openFile: (ws, path, q) => openFileView(ws, path, q),
  openPlanner: (tab) => openPlannerTab(tab),
  showPerson: (id) => showPerson(id),
  openLibrary: (id, page) => openLibrary(id, page),
  askInChat: async (q) => {
    if (todayOpen()) closeToday({ focus: false });
    const conv = await api('/conversations', { method: 'POST', body: {} });
    state.conversations.unshift(conv);
    await openConversation(conv.id);
    await send(q);
  },
});
initSessionContinuity({ api });
initScenes({ api, openSettings: (page) => openSettings(page) });
initPickup({ api, el, state, reload: (id) => void openConversation(id) });
// W1.3: continue on another device (web/continue-here.js).
initContinueHere({ api, el, state, open: (id) => openConversation(id), jump: (id) => jumpToMessage(id), talkOn, startTalk: () => void startTalk(), notice: (text) => append(bubble('notice', text)) });
initLearning();
initDeviceApproval();
initBoard({ fmtDue: (iso) => fmtDue(iso, false), openConversation: (id) => openConversation(id), openPlanner: async (tab) => {
  if (!$('#planner').open) await openPlanner();
  document.querySelector(`#planner .tab[data-tab="${tab}"]`)?.click();
} });
// Phase 96: the old Recipes page points to Skills.
$('#rc-open-skills')?.addEventListener('click', () => showSettingsTab('ab-skills', { focus: true }));
$('#pp-edit').addEventListener('click', () => {
  $('#project-page').close();
  openProjectDialog(pageProject);
});
// Phase 108 (CH2): the channel project card.
$('#pp-ch-shown').addEventListener('change', async () => {
  const hidden = !$('#pp-ch-shown').checked;
  try {
    pageProject = await api(`/projects/${pageProject.id}`, { method: 'PATCH', body: { hidden } });
    $('#pp-ch-status').textContent = hidden ? t('Hidden. "Hidden projects" at the bottom of the list brings it back.') : t('Back in the sidebar.');
  } catch (err) {
    $('#pp-ch-shown').checked = !hidden;
    $('#pp-ch-status').textContent = err.message;
  }
  await loadConversations();
});
$('#pp-ch-rooms').addEventListener('change', () => {
  setByRoom(pageProject.id, $('#pp-ch-rooms').checked);
  renderConversations();
});
$('#pp-ch-settings').addEventListener('click', () => {
  const kind = pageProject?.channel?.kind;
  $('#project-page').close();
  showSettingsTab(kind === 'telegram' ? 'co-telegram' : kind === 'discord' ? 'co-discord' : 'ab-plugins', { focus: true });
});
$('#pp-ch-unfile').addEventListener('click', async () => {
  const n = pageProject.filed ?? 0;
  if (!confirm(n === 1 ? t('Put the 1 chat that was filed here when {brand} updated back in No project? Chats that arrive later stay here.') : t('Put the {n} chats that were filed here when {brand} updated back in No project? Chats that arrive later stay here.', { n }))) return;
  try {
    const r = await api(`/projects/${pageProject.id}/unfile`, { method: 'POST', body: {} });
    await loadConversations();
    await openProjectPage(pageProject.id);
    $('#pp-ch-status').textContent = r.moved === 1 ? t('1 chat is back in No project.') : t('{n} chats are back in No project.', { n: r.moved });
  } catch (err) {
    $('#pp-ch-status').textContent = err.message;
  }
});
// Phase 108: Settings → Appearance → Sessions shown (5 / 8 / 10, this device).
$('#ap-sessions').value = String(pageSize(localStorage));
for (const f of apSegSync) f();
$('#ap-sessions').addEventListener('change', () => {
  localStorage.setItem(PAGE_KEY, $('#ap-sessions').value);
  shownRows.clear();
  renderConversations();
});
$('#pp-new-conv').addEventListener('click', async () => {
  $('#project-page').close();
  await newConversation(pageProject.id);
});
// Phase 52: a new project from a tested starter (copied into the project's workspace, tests run as a job).
$('#pp-starter').addEventListener('click', async () => {
  const { starters } = await api('/starters');
  $('#starter-status').textContent = starters.length ? '' : t('The starter templates are not installed on this server.');
  $('#starter-list').replaceChildren(
    ...starters.map((s, i) => {
      const l = el('label', 'starter-choice');
      const r = Object.assign(document.createElement('input'), { type: 'radio', name: 'starter', value: s.name, checked: i === 0 });
      l.append(r, el('strong', '', s.title), el('span', 'muted small', ` · ${s.language} · ${s.description}`));
      return l;
    }),
  );
  $('#starter-name').value = '';
  // T207 (item 10): From my projects, the owner's own workspaces as templates.
  void fillStarterMine(pageProject?.workspace ?? null);
  $('#starter-dialog').showModal();
  $('#starter-name').focus();
});
$('#starter-go').addEventListener('click', async () => {
  const name = $('#starter-list').querySelector('input:checked')?.value;
  const projectName = $('#starter-name').value.trim();
  if (!name || !projectName) return void ($('#starter-status').textContent = t('Pick a starter and name the folder.'));
  $('#starter-go').disabled = true;
  if (name.startsWith('mine:')) {
    try {
      const id = await makeStarterFromMine(name.slice(5), projectName);
      $('#starter-dialog').close();
      $('#project-page').close();
      await loadConversations();
      if (id) await openConversation(id);
    } catch (err) {
      $('#starter-status').textContent = err.message;
    }
    $('#starter-go').disabled = false;
    return;
  }
  try {
    const r = await api('/starters', { method: 'POST', body: { name, projectName, workspace: pageProject?.workspace || 'main', ...(pageProject ? { projectId: pageProject.id } : {}) } });
    $('#starter-dialog').close();
    $('#project-page').close();
    await loadConversations();
    await openConversation(r.conversationId);
  } catch (err) {
    $('#starter-status').textContent = err.message;
  }
  $('#starter-go').disabled = false;
});
$('#pp-task-add').addEventListener('click', async () => {
  const title = $('#pp-task').value.trim();
  if (!title) return;
  await api('/tasks', { method: 'POST', body: { title, project: pageProject.name } });
  $('#pp-task').value = '';
  await openProjectPage(pageProject.id);
});
$('#pp-note-add').addEventListener('click', async () => {
  const body = $('#pp-note').value.trim();
  if (!body) return;
  await api('/notes', { method: 'POST', body: { body, project: pageProject.name } });
  $('#pp-note').value = '';
  await openProjectPage(pageProject.id);
});
for (const [inp, btn] of [['#pp-task', '#pp-task-add'], ['#pp-note', '#pp-note-add']]) {
  $(inp).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $(btn).click();
    }
  });
}

// ---------- morning briefing ----------
async function loadBriefing() {
  try {
    const b = await api('/briefing');
    $('#br-enabled').checked = b.enabled;
    $('#br-time').value = b.time;
    $('#br-place').value = b.place?.name ?? '';
    $('#br-units').value = b.units;
    $('#br-status').textContent = b.place ? t('Weather for {name}.', { name: b.place.name }) : '';
  } catch (err) {
    $('#br-status').textContent = err.message;
  }
}
// Passkeys and two-step sign-in (Phase 24).
/** Changing how you sign in asks for the owner token (or the current code, with two-step on). */
let securityTwoStep = false;
/**
 * UX 32: asks for proof in a small window (not the browser's prompt()): a passkey when this
 * device can use one, else the owner token, or with two-step on the current 6-digit code. Resolves
 * to the body the server expects ({ passkey } / { token } / { code }); Cancel or Esc rejects
 * with "Cancelled".
 */
function askProof({ passkey = false } = {}) {
  const d = $('#proof');
  const code = securityTwoStep;
  $('#proof-why').textContent = code ? t('To confirm it’s you, enter the current 6-digit code from your authenticator app:') : t('To confirm it’s you, enter your owner token:');
  $('#proof-token-row').hidden = code;
  $('#proof-code-row').hidden = !code;
  $('#proof-passkey').hidden = $('#proof-or').hidden = !passkey;
  $('#proof-token').value = $('#proof-code').value = '';
  $('#proof-error').textContent = '';
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (value, err) => {
      if (done) return;
      done = true;
      cleanup();
      if (d.open) d.close();
      if (err) reject(err);
      else resolve(value);
    };
    const cancelled = () => finish(null, Object.assign(new Error(t('Cancelled.')), { name: t('Cancelled') }));
    const submit = (e) => {
      e.preventDefault();
      const v = (code ? $('#proof-code') : $('#proof-token')).value.trim();
      if (!v) return void ($('#proof-error').textContent = code ? t('Type the 6-digit code.') : t('Type your owner token.'));
      finish(code ? { code: v } : { token: v });
    };
    const usePasskey = async () => {
      $('#proof-error').textContent = '';
      try {
        const o = await api('/passkey/confirm-options', { method: 'POST', body: {} });
        const cred = await navigator.credentials.get({ publicKey: { challenge: b64u.dec(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout, allowCredentials: [] } });
        if (cred) finish({ passkey: { id: cred.id, clientDataJSON: b64u.enc(cred.response.clientDataJSON), authenticatorData: b64u.enc(cred.response.authenticatorData), signature: b64u.enc(cred.response.signature) } });
      } catch {
        $('#proof-error').textContent = code ? t('No passkey was used. Type the 6-digit code instead.') : t('No passkey was used. Type your owner token instead.');
      }
    };
    const cleanup = () => {
      $('#proof-form').removeEventListener('submit', submit);
      $('#proof-cancel').removeEventListener('click', cancelled);
      $('#proof-passkey').removeEventListener('click', usePasskey);
      d.removeEventListener('close', cancelled);
    };
    $('#proof-form').addEventListener('submit', submit);
    $('#proof-cancel').addEventListener('click', cancelled);
    $('#proof-passkey').addEventListener('click', usePasskey);
    d.addEventListener('close', cancelled); // Esc
    d.showModal();
    (passkey ? $('#proof-passkey') : code ? $('#proof-code') : $('#proof-token')).focus();
  });
}
/** Changing how you sign in asks for the owner token (or the current code, with two-step on). */
function confirmBody() {
  return askProof();
}
/** Security review: making an API key or approving an app: a passkey when there is one, else the token or code. */
async function confirmProof() {
  const s = await api('/security').catch(() => null);
  if (s) securityTwoStep = s.twoStep;
  return askProof({ passkey: Boolean(s?.passkeys?.length && passkeysWork()) });
}
async function loadSecurity() {
  void loadRecoverySettings();
  const s = await api('/security').catch(() => null);
  if (!s) return;
  renderSecurity(s);
}
function renderSecurity(s) {
  securityTwoStep = s.twoStep;
  $('#pk-add-row').hidden = !passkeysWork();
  $('#pk-list').replaceChildren(
    ...(s.passkeys.length
      ? s.passkeys.map((p) => {
          const row = el('div', 'pk-row');
          row.append(el('span', '', `🔑 ${p.label}`), el('span', 'muted small', `${t('added {date}', { date: new Date(p.createdAt).toLocaleDateString() })}${p.lastUsedAt ? ` · ${t('last used {date}', { date: new Date(p.lastUsedAt).toLocaleDateString() })}` : ''}`));
          const rm = el('button', 'ghost small', t('Remove'));
          rm.type = 'button';
          rm.addEventListener('click', async () => {
            if (!confirm(t(`Remove the passkey "${p.label}"? It won't sign in here any more.`))) return;
            try {
              renderSecurity(await api('/passkey/remove', { method: 'POST', body: { id: p.id, ...(await confirmBody()) } }));
            } catch (err) {
              $('#pk-status').textContent = err.message;
            }
          });
          row.append(rm);
          return row;
        })
      : [emptyState({ icon: 'lock', text: passkeysWork() ? t('No passkeys yet.') : t('No passkeys yet. Add one from a web browser (the phone apps sign in with a code instead).') })]),
  );
  $('#ts-state').textContent = s.twoStep ? t('✓ Two-step sign-in is on.') : t('Two-step sign-in is off.');
  $('#ts-start').hidden = s.twoStep;
  $('#ts-off-row').hidden = !s.twoStep;
  if (s.twoStep) $('#ts-setup').hidden = true;
}
$('#pk-add').addEventListener('click', async () => {
  $('#pk-status').textContent = '';
  try {
    const o = await api('/passkey/register-options', { method: 'POST', body: await confirmBody() });
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: b64u.dec(o.challenge),
        rp: o.rp,
        user: { ...o.user, id: b64u.dec(o.user.id) },
        pubKeyCredParams: o.pubKeyCredParams,
        excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: b64u.dec(c.id) })),
        authenticatorSelection: o.authenticatorSelection,
        attestation: o.attestation,
        timeout: o.timeout,
      },
    });
    if (!cred) return;
    renderSecurity(await api('/passkey/register', { method: 'POST', body: { label: $('#pk-label').value.trim(), clientDataJSON: b64u.enc(cred.response.clientDataJSON), attestationObject: b64u.enc(cred.response.attestationObject) } }));
    $('#pk-label').value = '';
    $('#pk-status').textContent = t('Passkey added. Next time, choose “Sign in with a passkey”.');
  } catch (err) {
    $('#pk-status').textContent = err.name === 'NotAllowedError' ? t('Cancelled.') : err.name === 'InvalidStateError' ? t('This device already has a passkey for {brand}.') : err.message;
  }
});
$('#ts-start').addEventListener('click', async () => {
  $('#ts-status').textContent = '';
  try {
    const r = await api('/two-step/start', { method: 'POST', body: await confirmBody() });
    $('#ts-qr').src = r.qr;
    $('#ts-secret').textContent = r.secret.replace(/(.{4})/g, '$1 ').trim();
    $('#ts-setup').hidden = false;
    $('#ts-code').focus();
  } catch (err) {
    $('#ts-status').textContent = err.message;
  }
});
$('#ts-confirm').addEventListener('click', async () => {
  try {
    const r = await api('/two-step/confirm', { method: 'POST', body: { code: $('#ts-code').value.trim() } });
    $('#ts-code').value = '';
    $('#ts-status').textContent = `${t('Two-step sign-in is on. Keep the authenticator app: you need it to sign in with the token.')}${r.signedOut ? ` ${t('Other devices signed out: {n}. Sign in there again.', { n: r.signedOut })}` : ''}`;
    loadSecurity();
  } catch (err) {
    $('#ts-status').textContent = err.message;
  }
});
$('#ts-stop').addEventListener('click', async () => {
  try {
    await api('/two-step/stop', { method: 'POST', body: { code: $('#ts-off-code').value.trim() } });
    $('#ts-off-code').value = '';
    $('#ts-status').textContent = t('Two-step sign-in is off.');
    loadSecurity();
  } catch (err) {
    $('#ts-status').textContent = err.message;
  }
});

// Updates (Phase 23).
let upTimer = null;
// After a click the server's updater picks the request up a moment later. Until its status changes
// (a new time or state) the page keeps showing "Checking…" and keeps looking, so the first click
// visibly works (it used to show the old status and stop, so it seemed to need a second click).
let upWait = null;
async function loadUpdates() {
  clearTimeout(upTimer);
  let u;
  try {
    u = await api('/update');
  } catch {
    // Restarting after an update: try again shortly.
    upTimer = setTimeout(loadUpdates, 3000);
    return;
  }
  $('#up-version').textContent = `${t('{brand}')} ${u.version}${u.revision ? ` (${u.revision})` : ''}`;
  // 2.18: the sidebar's "Update available" link follows what this page shows; a new version reloads.
  upx.available = Boolean(u.available);
  upx.status = u.status;
  paintUpdateLink();
  if (versionChanged(upx.version, u.version)) void onNewVersion(u.version);
  $('#up-manual').hidden = u.available;
  $('#up-check').hidden = !u.available;
  const st = u.status;
  if (upWait && (Date.now() > upWait.until || (st.at ?? '') !== upWait.at || st.state !== upWait.state)) upWait = null;
  if (upWait && !st.pending && st.state !== 'checking' && st.state !== 'updating') st.pending = upWait.action;
  const busy = Boolean(st.pending) || st.state === 'checking' || st.state === 'updating' || st.state === 'downloading';
  $('#up-check').disabled = busy;
  $('#up-go').hidden = !u.available || st.state !== 'available';
  $('#up-go').disabled = busy;
  const msg = st.pending === 'update' ? t('Starting the update…') : st.pending === 'check' ? t('Checking for updates…') : st.message;
  $('#up-message').textContent = msg ? `${msg}${st.at && !busy ? ` (${new Date(st.at).toLocaleString()})` : ''}` : u.available ? t('Press Check for updates to see if there is a new version.') : '';
  // Phase 46: Windows and macOS update with the installer from the download page.
  const release = u.how === 'release';
  // C9: with a signed notice Windows (per-user install) and macOS update here; otherwise the download page.
  const auto = release && Boolean(st.auto);
  if (release && !auto) $('#up-go').hidden = true;
  // The Windows service install: Windows installs the update with the Sara Update task (no download page).
  const via = st.via === 'service-task' ? t('{brand} runs as a Windows service: Windows installs the update for it with the {brand} Update task, so no administrator prompt is needed here.') : st.via === 'service-setup' ? t('{brand} runs as a Windows service. Run the newest {brand}-Setup once as administrator: it sets up the {brand} Update task, and from then on Update now works here.') : '';
  $('#up-auto').hidden = !release || !(via || st.autoWhy) || !(st.state === 'available' || (via && st.state === 'updating'));
  $('#up-auto').textContent = via || (st.autoWhy ?? '');
  $('#up-download-row').hidden = !release || auto || !['available', 'failed', 'rolledback'].includes(st.state) || !st.downloadUrl;
  if (st.downloadUrl) $('#up-download').href = st.downloadUrl;
  $('#up-download').textContent = st.state === 'available' && st.latest ? t('Download {brand} {latest}', { latest: st.latest }) : t('Open the download page');
  $('#up-changes').hidden = st.state !== 'available' || !st.changes?.length;
  $('#up-changes').replaceChildren(...(st.changes ?? []).map((c) => el('li', '', c)));
  if (busy && !$('#settings').hidden && $('#settings').open) upTimer = setTimeout(loadUpdates, 2500);
}
async function requestUpdate(action) {
  try {
    const before = await api('/update').catch(() => null);
    const r = await api('/update', { method: 'POST', body: { action } });
    // Windows / macOS answer with the result itself; the server's updater works in the background.
    if (r?.how !== 'release' && before) upWait = { action, at: before.status?.at ?? '', state: before.status?.state ?? '', until: Date.now() + (action === 'update' ? 15 * 60_000 : 90_000) };
  } catch (err) {
    $('#up-message').textContent = err.message;
    return false;
  }
  loadUpdates();
  return true;
}
$('#up-check').addEventListener('click', () => requestUpdate('check'));
$('#up-go').addEventListener('click', () => {
  if (!confirm(t('Update now? {brand} makes a backup, installs the new version and restarts (about a minute). If it does not start properly it goes back to this version.'))) return;
  watchForNewVersion(20 * 60_000);
  void requestUpdate('update').then((ok) => {
    if (ok) return;
    clearTimeout(upx.watch);
    upx.startedHere = false;
  });
});
// Windows / macOS: the installer updates Sara and starts her again; this page then reloads by itself.
$('#up-download').addEventListener('click', () => {
  if (upx.status?.state === 'available') watchForNewVersion(3 * 60 * 60_000);
});

// 2.18: the update experience. Rules in web/update-check.js (tested in Node):
// - when the app opens, and every hour while it is open, it looks at the last update check; when
//   that is older than 12 hours it asks the server to check again (never in the demo, for a
//   household member or in private local mode; one check at a time);
// - a newer version shows "Sara X is available" (Update now / Later / Don't remind me about this
//   version, remembered per version on this device) and the sidebar's "Update available" link;
// - after an update the server answers with a new version: the page that started it reloads, others
//   reload when nothing would be lost (or show "Sara was updated. Reload"), and after the reload
//   "Sara was updated to X" shows. The desktop and phone apps show this same page, so it covers them.
const upx = { version: '', demo: false, member: false, privateLocal: false, available: false, how: '', status: null, inFlight: false, tick: null, watch: null, startedHere: false, reloading: false, noteTimer: null };
const LATER_KEY = 'sara.updateLater';
const store = (area, key, value) => {
  try {
    if (value === undefined) return area.getItem(key);
    area.setItem(key, value);
  } catch {
    /* private browsing: nothing is remembered */
  }
  return null;
};
function initUpdates(session) {
  upx.version = session.version ?? '';
  upx.demo = Boolean(session.demo);
  upx.member = session.role === 'member';
  upx.privateLocal = Boolean(session.privateLocal) && !(session.localAllow ?? []).includes('updates');
  if (!upx.version) return;
  if (updatedNote(store(localStorage, SEEN_KEY), upx.version)) showUpdateNote(t('{brand} was updated to {version}.', { version: upx.version }), false);
  store(localStorage, SEEN_KEY, upx.version);
}
function startUpdateChecks() {
  if (!upx.version || upx.demo || upx.member || upx.tick) return;
  upx.tick = setInterval(() => void updateTick(), 60 * 60_000);
  setTimeout(() => void updateTick(), 6000);
}
async function updateTick() {
  let u;
  try {
    u = await api('/update');
  } catch {
    return;
  }
  upx.available = Boolean(u.available);
  upx.how = u.how;
  upx.status = u.status;
  if (versionChanged(upx.version, u.version)) return void onNewVersion(u.version);
  if (shouldCheck({ ...upx, status: u.status })) {
    upx.inFlight = true;
    try {
      const r = await api('/update', { method: 'POST', body: { action: 'check' } });
      // Windows / macOS answer at once; the server's updater (Linux) answers a little later.
      upx.status = r.how === 'release' ? r.status : await waitForCheck(u.status);
    } catch {
      /* private local mode, or a check or update is already running: keep the last answer */
    } finally {
      upx.inFlight = false;
    }
  }
  paintUpdateLink();
  offerUpdate();
}
async function waitForCheck(before) {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = (await api('/update').catch(() => null))?.status;
    if (s && !s.pending && s.state !== 'checking' && (s.at ?? '') !== (before?.at ?? '')) return s;
  }
  return before;
}
function paintUpdateLink() {
  const s = upx.status ?? {};
  const on = updatesShown(upx) && s.state === 'available' && Boolean(s.latest);
  $('#side-update').hidden = !on;
  if (on) $('#side-update').title = t('{brand} {latest} is available: open Settings → Updates', { latest: s.latest });
  // C9: the top bar's Update button; its colour rises with the release's age (web/update-check.js).
  const tone = updatesShown(upx) ? updateTone(s) : null;
  const head = $('#head-update');
  head.hidden = !tone;
  if (tone) {
    head.className = `head-update upd-${tone.tone}`;
    $('#head-update-text').textContent = tone.required ? t('Update required') : t('Update');
    head.title = tone.required
      ? t('This version is no longer supported: update to {brand} {latest}', { latest: s.latest })
      : s.security
        ? t('{brand} {latest} fixes a security problem: update soon', { latest: s.latest })
        : t('{brand} {latest} is available: open Settings → Updates', { latest: s.latest });
  }
}
$('#head-update').addEventListener('click', () => void openSettings('dh-updates'));
function offerUpdate() {
  const s = upx.status ?? {};
  if (!updatesShown(upx) || !shouldRemind({ status: s, version: upx.version, dismissed: store(localStorage, DISMISS_KEY), later: store(sessionStorage, LATER_KEY) })) return;
  // Never on top of another window (setup, Settings…): the sidebar link stays, the next look offers it again.
  if (document.querySelector('dialog[open]:not(.today-view)')) return;
  $('#upp-title-text').textContent = t('{brand} {latest} is available', { latest: s.latest });
  $('#upp-changes').replaceChildren(...(s.changes ?? []).slice(0, 8).map((c) => el('li', '', c)));
  $('#upp-dismiss').checked = false;
  // C9: a signed notice lets Windows (per-user) and macOS update here; else the download page.
  const release = upx.how === 'release' && !s.auto;
  $('#upp-go').hidden = release;
  $('#upp-download').hidden = !release;
  if (release && s.downloadUrl) $('#upp-download').href = s.downloadUrl;
  $('#update-pop').dataset.latest = s.latest;
  $('#update-pop').showModal();
}
// However the window closes (Later, Update now, ×, Esc): this version isn't offered again this
// session, or never on this device with "Don't remind me about this version".
$('#update-pop').addEventListener('close', () => {
  const latest = $('#update-pop').dataset.latest ?? '';
  if (latest) store($('#upp-dismiss').checked ? localStorage : sessionStorage, $('#upp-dismiss').checked ? DISMISS_KEY : LATER_KEY, latest);
});
function closeUpdatePop() {
  if ($('#update-pop').open) $('#update-pop').close();
}
$('#upp-later').addEventListener('click', closeUpdatePop);
$('#upp-go').addEventListener('click', () => {
  closeUpdatePop();
  // The window was the question; Settings → Updates shows the progress, then the page reloads.
  watchForNewVersion(20 * 60_000);
  void openSettings('dh-updates')
    .then(() => requestUpdate('update'))
    .then((ok) => {
      if (ok) return;
      clearTimeout(upx.watch);
      upx.startedHere = false;
    });
});
$('#upp-download').addEventListener('click', () => {
  closeUpdatePop();
  watchForNewVersion(3 * 60 * 60_000);
  void openSettings('dh-updates');
});
$('#side-update').addEventListener('click', () => void openSettings('dh-updates'));
async function serverVersion() {
  try {
    const r = await fetch('/api/session', { cache: 'no-store' });
    return r.ok ? ((await r.json()).version ?? '') : '';
  } catch {
    return '';
  }
}
async function checkServerVersion() {
  if (!upx.version || upx.reloading) return;
  const v = await serverVersion();
  if (versionChanged(upx.version, v)) await onNewVersion(v);
}
// After "Update now" (or the installer download): look until the server answers with a new version.
function watchForNewVersion(ms) {
  if (!upx.version) return;
  upx.startedHere = true;
  clearTimeout(upx.watch);
  const until = Date.now() + ms;
  const look = async () => {
    const v = await serverVersion();
    if (versionChanged(upx.version, v)) return void onNewVersion(v);
    // The server's updater went back to this version, or failed: Settings → Updates says why.
    if (v && !upx.member) {
      const st = (await api('/update').catch(() => null))?.status;
      if (st && !st.pending && ['rolledback', 'failed'].includes(st.state)) return void (upx.startedHere = false);
    }
    if (Date.now() > until) {
      upx.startedHere = false;
      return void showUpdateNote(t("{brand} hasn't come back on a new version yet. Reload when the update has finished."), true);
    }
    upx.watch = setTimeout(look, 4000);
  };
  upx.watch = setTimeout(look, 4000);
}
async function onNewVersion(v) {
  clearTimeout(upx.watch);
  if (upx.reloading) return;
  const dialogOpen = Boolean(document.querySelector('dialog[open]:not(.today-view)'));
  if (reloadNow({ composer: $('#input')?.value ?? '', dialogOpen, startedHere: upx.startedHere })) return void reloadOntoNewVersion();
  showUpdateNote(t('{brand} was updated to {version}. Reload to use it.', { version: v }), true);
}
async function reloadOntoNewVersion() {
  upx.reloading = true;
  // The service worker's new version (a new shell cache) is fetched before the reload.
  try {
    await (await navigator.serviceWorker?.getRegistration())?.update();
  } catch {
    /* no service worker here (desktop shells may not have one) */
  }
  location.reload();
  // Still here a few seconds later: the button does it by hand.
  setTimeout(() => {
    upx.reloading = false;
    showUpdateNote(t('{brand} was updated. Reload to use the new version.'), true);
  }, 6000);
}
function showUpdateNote(text, withReload) {
  clearTimeout(upx.noteTimer);
  $('#update-note-text').textContent = text;
  $('#update-note-reload').hidden = !withReload;
  $('#update-note').hidden = false;
  if (!withReload) upx.noteTimer = setTimeout(() => ($('#update-note').hidden = true), 10_000);
}
$('#update-note-reload').addEventListener('click', () => location.reload());
$('#update-note-close').addEventListener('click', () => ($('#update-note').hidden = true));

// "Getting started" on the Today page (Phase 23).
/** Phase 121: Planner → Routines (the checklist step, Today's cards and the wizard's link open it). */
async function openRoutines(id = '') {
  await openRoutinesAt(id);
}
setRoutinesOpener(async () => {
  if (!$('#planner').open) await openPlanner();
  document.querySelector('#planner .tab[data-tab="routines"]')?.click();
});

/** Phase 121: Today's *Needs you* safety line (red only) and, while nothing runs, three routine cards. */
async function paintBegin(path, offerRoutines = true) {
  const box = $('#td-begin');
  if (!box) return;
  const parts = [];
  if (!isMember()) {
    const line = await todaySafetyLine();
    if (line) {
      const b = el('button', 'ghost td-safety-line');
      b.type = 'button';
      b.append(el('span', 'td-safety-dot', '●'), ` ${line.line}`);
      b.addEventListener('click', () => void openSettings('dh-safety'));
      parts.push(b);
    }
  }
  const cards = offerRoutines ? await todayRoutineCards(path) : null;
  if (cards) parts.push(cards);
  box.replaceChildren(...parts);
  box.hidden = !parts.length;
}

async function loadChecklist() {
  const c = await api('/checklist').catch(() => null);
  todayNextAction = todayAction(c, isMember(), document.body.classList.contains('demo'));
  $('#td-ask').textContent = todayNextAction === 'model' ? t('Connect an AI model') : todayNextAction === 'message' ? t('Try a message') : todayNextAction === 'project' ? t('Open a project') : t('Plan my day with her');
  void paintBegin(c?.path ?? 'both', Boolean(c?.readiness?.firstReply));
  const left = c ? c.items.filter((i) => !i.done) : [];
  paintNextSteps(c);
  $('#td-start').hidden = !c || c.hidden || !left.length;
  if ($('#td-start').hidden) return;
  $('#td-start-count').textContent = t('{done} of {total} done', { done: c.items.length - left.length, total: c.items.length });
  // 2.8: the same count as a small ring before the words (decorative; the words say it).
  document.querySelector('.today-start-head > .pring')?.remove();
  $('#td-start-count').before(progressRing(shareOf(c.items.length - left.length, c.items.length), { size: 26, stroke: 3 }));
  // Phase 114 (F11): the order follows the use choice (the server sends it); the next step stands out.
  const next = left[0]?.id;
  $('#td-start').dataset.path = c.path ?? 'both';
  const primary = $('#td-start-list');
  const optional = $('#td-start-optional-list');
  optional.replaceChildren();
  $('#td-start-optional').hidden = Boolean(c.readiness?.firstReply);
  primary.replaceChildren(
    ...c.items.filter((i) => !(i.id === 'brain' && document.body.classList.contains('demo'))).map((i) => {
      const b = el('button', `start-item${i.done ? ' done' : ''}${i.id === next ? ' next' : ''}`);
      b.dataset.step = i.id;
      b.type = 'button';
      b.disabled = i.done;
      b.append(el('span', 'start-tick', i.done ? '✓' : ''), el('span', 'start-label', t(i.label)), el('span', 'start-hint', t(i.hint)));
      b.addEventListener('click', async () => {
        $('#today').close();
        if (i.open === 'chat') return void $('#input').focus();
        // Phase 121: the routines gallery (Planner → Routines).
        if (i.open === 'routines') return void openRoutines();
        // Phase 114 (PL1c, §5.2 step 6): the page opens its "How do I…?" with this step's question expanded.
        if (i.open.startsWith('settings:')) await openSettings(i.open.split(':')[1], { howto: (await loadHowto(), howtoForStep(i.id))?.q ?? '' });
      });
      if (!c.readiness?.firstReply && !['brain', 'talk', 'project'].includes(i.id)) {
        optional.append(b);
        return null;
      }
      return b;
    }).filter(Boolean),
  );
}
/** Phase 128 (PL2b, N27): Next steps, three cards once Getting started is done (web/next-steps.js). */
function paintNextSteps(c) {
  const cards = isMember() || document.body.classList.contains('demo') ? [] : nextSteps(c, localStorage.getItem(NEXT_HIDDEN_KEY) === '1', t);
  $('#td-next').hidden = !cards.length;
  $('#td-next-list').replaceChildren(...cards.map((x) => {
    const b = el('button', 'start-item next-card');
    b.type = 'button';
    b.dataset.next = x.id;
    b.append(icon(x.icon, 'next-ic') ?? '', el('span', 'next-title', x.title), el('span', 'next-text muted small', x.text));
    b.addEventListener('click', async () => {
      $('#today').close();
      if (x.open === 'slash') {
        const input = $('#input');
        input.value = '/';
        input.focus();
        input.setSelectionRange(1, 1);
        return void input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await openSettings(x.open.split(':')[1]);
    });
    return b;
  }));
}
/** E7: tool names on this server (owner only; members have no tools), for the starter cards. */
let toolNamesP = null;
function loadToolNames() {
  if (isMember() || document.body.classList.contains('demo')) return Promise.resolve([]);
  toolNamesP ??= api('/tools').then((r) => (state.toolNames = (r.tools ?? []).filter((x) => x.available !== false).map((x) => x.name)), () => ((toolNamesP = null), []));
  return toolNamesP;
}
const tryNow = () => tryCards({ tools: state.toolNames ?? [], path: state.usePath, done: triedSet(), t, pick: state.packTry });
/** E7: starter cards on Today, one per everyday area, until used once or dismissed (web/try-cards.js). */
async function paintTryCards() {
  await loadToolNames();
  const cards = tryNow();
  $('#td-try').hidden = !cards.length || localStorage.getItem(TRY_HIDDEN_KEY) === '1';
  paintTryFold();
  $('#td-try-list').replaceChildren(...cards.map((x) => {
    const box = el('div', 'try-card');
    box.dataset.try = x.id;
    const go = el('button', 'start-item try-go');
    go.type = 'button';
    go.append(icon(x.icon, 'try-ic') ?? '', el('span', 'try-title', x.title), el('span', 'try-text muted small', x.text));
    go.addEventListener('click', () => void startTry(x));
    const no = el('button', 'ghost small try-x', '×');
    no.type = 'button';
    no.setAttribute('aria-label', t('Not now: {title}', { title: x.title }));
    no.title = t('Not now');
    no.addEventListener('click', () => {
      markTried(localStorage, x.id);
      void paintTryCards();
    });
    box.append(go, no);
    return box;
  }));
}
/** A starter card or chip: a new chat with its first message written in the box, ready to finish and send. */
async function startTry(x) {
  markTried(localStorage, x.id);
  if (todayOpen()) closeToday({ focus: false });
  if (!state.currentId || state.messages?.length || state.conv?.offRecord) await newConversation();
  const input = $('#input');
  input.value = x.message;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

/** E7: is the talking model right for this computer? A plain notice with one-click better choices (and Undo). */
async function paintFitness(host) {
  if (!host || isMember() || document.body.classList.contains('demo')) return;
  const r = await api('/model-jobs/fitness').catch(() => null);
  const f = r?.fitness;
  host.hidden = !f?.reasons?.length;
  if (host.hidden) return void host.replaceChildren();
  const slow = f.reasons.includes('slow-replies') || f.reasons.includes('cpu-big');
  const lines = [];
  if (f.reasons.includes('slow-replies') && f.medianS != null) lines.push(t('Replies take about {s} s with {model} on this computer.', { s: f.medianS, model: f.model }));
  else if (f.reasons.includes('cpu-big')) lines.push(t('{model} runs on the processor here (no graphics card), so replies can take minutes.', { model: f.model }));
  if (f.reasons.includes('no-tools')) lines.push(t("{model} can't use tools: computer use, documents and shopping won't work.", { model: f.model }));
  const kids = [el('strong', '', slow ? t('Replies are slow with this model here') : t("This model can't use tools")), el('p', '', lines.join(' '))];
  if (f.choices.length) {
    kids.push(el('p', 'muted small', slow ? t('Faster choices:') : t('Better choices:')));
    const row = el('div', 'fit-choices');
    for (const c of f.choices) {
      const b = el('button', 'small', t('Use {model}', { model: c.model }));
      b.type = 'button';
      b.title = c.kind === 'cloud' ? t('Ollama Cloud, through {provider}', { provider: c.provider }) : c.kind === 'small' ? t('A small model on this computer') : c.provider;
      b.addEventListener('click', () => void useChatModel(c, host, f.model));
      row.append(b);
    }
    kids.push(row);
  } else kids.push(el('p', 'muted small', t('Faster choices: an Ollama Cloud model, a smaller local model, or a computer with a graphics card.')));
  // N1: or let Auto pick per job from what is connected (and switch when a model is slow).
  if (r.autoChat === false) {
    const a = el('button', 'small', t('Use Auto (recommended)'));
    a.type = 'button';
    a.title = t('Auto picks a model per job from what is connected and switches once if one is slow or fails.');
    a.addEventListener('click', () => void useAuto(host));
    const autoRow = el('div', 'fit-choices');
    autoRow.append(a);
    kids.push(autoRow);
  }
  host.replaceChildren(...kids);
}
/** N1: "Use Auto": every job Auto can pick for; Undo puts the old choices back. */
async function useAuto(host) {
  const before = await api('/settings');
  const prev = { autoJobs: before.autoJobs ?? [], companionModel: before.companionModel ?? null };
  try {
    await api('/settings', { method: 'PUT', body: { autoJobs: AUTO_JOB_IDS, ...(prev.companionModel ? { companionModel: null } : {}) } });
  } catch (err) {
    return void host.append(el('p', 'bad small', err.message));
  }
  const undo = el('button', 'ghost small', t('Undo'));
  undo.type = 'button';
  undo.addEventListener('click', async () => {
    undo.disabled = true;
    await api('/settings', { method: 'PUT', body: prev }).catch((err) => void host.append(el('p', 'bad small', err.message)));
    host.replaceChildren(el('p', '', t('Back to your own choices.')));
    refreshModelSettings();
  });
  host.replaceChildren(el('p', '', t('Auto is on: she picks the model per job from what is connected.')), undo);
  refreshModelSettings();
}
/** "Use this": the talking model changes through the settings API; Undo puts the old choice back. */
async function useChatModel(c, host, was) {
  const before = await api('/settings');
  const prev = { routes: before.routes ?? {}, companionModel: before.companionModel ?? null };
  const pick = { providerId: c.providerId, model: c.model };
  const fallbacks = prev.routes.chat?.fallbacks;
  try {
    await api('/settings', { method: 'PUT', body: { routes: { ...prev.routes, chat: { ...pick, ...(fallbacks?.length ? { fallbacks } : {}) } }, ...(prev.companionModel ? { companionModel: pick } : {}) } });
  } catch (err) {
    return void host.append(el('p', 'bad small', err.message));
  }
  const undo = el('button', 'ghost small', t('Undo'));
  undo.type = 'button';
  undo.addEventListener('click', async () => {
    undo.disabled = true;
    await api('/settings', { method: 'PUT', body: { routes: prev.routes, companionModel: prev.companionModel } }).catch((err) => void host.append(el('p', 'bad small', err.message)));
    host.replaceChildren(el('p', '', t('Back to {model}.', { model: was })));
    refreshModelSettings();
  });
  host.replaceChildren(el('p', '', t('Now talking with {model}.', { model: c.model })), undo);
  refreshModelSettings();
}

// "Try something new": Show less folds the cards away for later; Hide puts the bar away on this device.
const TRY_HIDDEN_KEY = 'sara.try.hidden';
const TRY_FOLDED_KEY = 'sara.try.folded';
function paintTryFold() {
  const folded = localStorage.getItem(TRY_FOLDED_KEY) === '1';
  $('#td-try-list').hidden = folded;
  $('#td-try-fold').textContent = folded ? t('Show') : t('Show less');
  $('#td-try-fold').setAttribute('aria-expanded', String(!folded));
}
$('#td-try-fold').addEventListener('click', () => {
  if (localStorage.getItem(TRY_FOLDED_KEY) === '1') localStorage.removeItem(TRY_FOLDED_KEY);
  else localStorage.setItem(TRY_FOLDED_KEY, '1');
  paintTryFold();
});
$('#td-try-hide').addEventListener('click', () => {
  localStorage.setItem(TRY_HIDDEN_KEY, '1');
  $('#td-try').hidden = true;
});
$('#td-next-hide').addEventListener('click', () => {
  localStorage.setItem(NEXT_HIDDEN_KEY, '1');
  $('#td-next').hidden = true;
});
$('#td-start-hide').addEventListener('click', async () => {
  await api('/checklist', { method: 'PUT', body: { hidden: true } }).catch(() => {});
  $('#td-start').hidden = true;
});

// N1: "How she did" (Settings → Privacy & system) and its card on the weekly review.
const QUALITY_KEYS = ['turns', 'failed', 'slow', 'empty', 'fallbacks', 'refused', 'stale', 'unverified'];
function qualityLabel(k) {
  return {
    turns: t('Replies'),
    failed: t('Failed replies'),
    slow: t('Slow replies (over a minute)'),
    empty: t('Empty replies'),
    fallbacks: t('A backup model took over'),
    refused: t('Desktop actions refused'),
    stale: t('Desktop actions on a changed window'),
    unverified: t('Changes she could not check'),
  }[k];
}
function qualityCard(q) {
  const box = el('div', 'lean-card quality-card');
  box.append(el('strong', '', t('How she did this week')));
  const shown = QUALITY_KEYS.filter((k) => k === 'turns' || q[k] > 0).map((k) => `${qualityLabel(k)}: ${q[k]}`);
  box.append(el('p', 'small', shown.join(' · ')));
  const open = el('button', 'ghost small', t('Open How she did'));
  open.type = 'button';
  open.addEventListener('click', () => void openSettings('dh-quality'));
  box.append(open);
  return box;
}
async function loadQuality() {
  const r = await api(`/quality?days=${Number($('#q-days').value) || 7}`).catch(() => null);
  if (!r) return;
  $('#q-counts').replaceChildren(...QUALITY_KEYS.map((k) => {
    const li = el('li', k !== 'turns' && r[k] > 0 ? 'warn' : 'ok', `${qualityLabel(k)}: `);
    li.append(el('strong', '', String(r[k])));
    return li;
  }));
  $('#q-reasons').replaceChildren(...(r.reasons.length ? r.reasons.map((x) => {
    const li = el('li', '', `${x.errorClass} × ${x.count} `);
    for (const c of x.chats) {
      const a = el('button', 'linkish small', c.title || t('Open the chat'));
      a.type = 'button';
      a.addEventListener('click', async () => {
        $('#settings')?.close?.();
        await openConversation(c.id);
      });
      li.append(a, ' ');
    }
    return li;
  }) : [el('li', 'muted', t('No failed replies.'))]));
  $('#q-tips').replaceChildren(...r.tips.map((x) => el('li', '', t(x))));
}
$('#q-days').addEventListener('change', () => void loadQuality());

// Weekly review (Phase 22).
async function loadReview() {
  const r = await api('/review').catch(() => null);
  if (!r) return;
  $('#rv-enabled').checked = r.enabled;
  $('#rv-day').value = String(r.day);
  $('#rv-time').value = r.time;
  dayTimeHint($('#rv-time'), r.timeFollowsDay);
}
initHerWeek(api);
async function saveReview() {
  await api('/review', { method: 'PUT', body: { enabled: $('#rv-enabled').checked, day: Number($('#rv-day').value), time: $('#rv-time').value || '18:00' } });
  await loadReview();
}
$('#review-now').addEventListener('click', async () => {
  $('#review-now').disabled = true;
  $('#review-status').textContent = t('Looking back over your week…');
  try {
    const r = await api('/review/now', { method: 'POST', body: {} });
    $('#review-status').textContent = '';
    $('#planner').close();
    await loadConversations();
    await openConversation(r.conversationId);
  } catch (err) {
    $('#review-status').textContent = err.message;
  } finally {
    $('#review-now').disabled = false;
  }
});

// Leave-by reminders (Phase 20).
async function loadLeaveBy() {
  const l = await api('/leave-by').catch(() => null);
  if (!l) return;
  $('#lb-enabled').checked = l.enabled;
  $('#lb-home').value = l.home?.label ?? '';
  $('#lb-found').textContent = l.home ? t('Found: {label}', { label: l.home.label }) : '';
  $('#lb-mode').value = l.mode;
  $('#lb-buffer').value = l.bufferMin;
  $('#lb-cal').hidden = l.calendar;
}
async function saveLeaveBy() {
  const l = await api('/leave-by', { method: 'PUT', body: { enabled: $('#lb-enabled').checked, home: $('#lb-home').value.trim(), mode: $('#lb-mode').value, bufferMin: Number($('#lb-buffer').value) } });
  $('#lb-home').value = l.home?.label ?? '';
  $('#lb-found').textContent = l.home ? t('Found: {label}', { label: l.home.label }) : '';
}

async function saveBriefing() {
  const b = await api('/briefing', { method: 'PUT', body: { enabled: $('#br-enabled').checked, time: $('#br-time').value, place: $('#br-place').value.trim(), units: $('#br-units').value } });
  $('#br-place').value = b.place?.name ?? '';
}
$('#br-send').addEventListener('click', async () => {
  $('#br-status').textContent = t('Sending…');
  $('#br-send').disabled = true;
  try {
    await saveBriefing();
    await api('/briefing/send', { method: 'POST', body: {} });
    $('#br-status').textContent = t('Sent. It is in your latest chat.');
  } catch (err) {
    $('#br-status').textContent = err.message;
  } finally {
    $('#br-send').disabled = false;
  }
});

// ---------- MCP presets (email, calendar) ----------
let mcpPresets = [];
async function loadMcpPresets() {
  try {
    mcpPresets = await api('/mcp/presets');
  } catch {
    mcpPresets = [];
  }
  $('#mcp-preset').replaceChildren(new Option(t('Blank'), ''), ...mcpPresets.map((p) => new Option(p.label, p.id)));
}
$('#mcp-preset').addEventListener('change', () => {
  const p = mcpPresets.find((x) => x.id === $('#mcp-preset').value);
  $('#mcp-preset-help').hidden = !p;
  if (!p) return;
  $('#mcp-preset-help').textContent = p.help;
  $('#mcp-name').value = p.name;
  $('#mcp-transport').value = 'stdio';
  $('#mcp-transport').dispatchEvent(new Event('change'));
  $('#mcp-command').value = p.command;
  $('#mcp-args').value = p.args.join(' ');
  $('#mcp-secrets').value = p.secrets.map((x) => `${x.name}=${x.hint.startsWith('http') || /^(true|\d+|essential|America\/)/.test(x.hint) ? x.hint : ''}`).join('\n');
  $('#mcp-secrets').placeholder = p.secrets.map((x) => `${x.name}=${x.hint}`).join('\n');
  $('#mcp-secrets').rows = p.secrets.length + 1;
});
// MCP presets load when Settings opens (after sign-in; L2).

// ---------- off-server backup copies ----------
function showOffsiteFields() {
  const k = $('#os-kind').value;
  $('#os-folder').hidden = k !== 'folder';
  $('#os-s3').hidden = k !== 's3';
  $('#os-common').hidden = k === 'off';
}
$('#os-kind').addEventListener('change', showOffsiteFields);
function renderOffsite(o) {
  $('#os-kind').value = o.kind;
  $('#os-path').value = o.path ?? '';
  $('#os-endpoint').value = o.endpoint ?? '';
  $('#os-bucket').value = o.bucket ?? '';
  $('#os-region').value = o.region ?? '';
  $('#os-key').value = o.accessKeyId ?? '';
  $('#os-keep').value = o.keep ?? 14;
  $('#os-secret').placeholder = o.hasS3Secret ? t('saved (leave empty to keep)') : t('secret key');
  $('#os-pass').placeholder = o.hasPassphrase ? t('saved (leave empty to keep)') : t('at least 10 characters');
  const last = o.last;
  $('#os-status').textContent = last ? (last.ok ? t('Last copy {date}: {name}', { date: new Date(last.at).toLocaleString(), name: last.name }) : t('Last copy failed {date}: {error}', { date: new Date(last.at).toLocaleString(), error: last.error })) : o.kind === 'off' ? '' : t('No copy yet.');
  const tst = o.lastTest;
  $('#os-test').hidden = o.kind === 'off';
  $('#os-test-status').textContent = o.kind === 'off' ? '' : !tst ? t('Not tested yet.') : tst.ok ? `${t('Test restore worked')} ${new Date(tst.at).toLocaleString()}: ${tst.detail ?? ''}` : `${t('Test restore failed')} ${new Date(tst.at).toLocaleString()}: ${tst.error}`;
  showOffsiteFields();
}
async function loadOffsite() {
  try {
    renderOffsite(await api('/backups/offsite'));
  } catch (err) {
    $('#os-status').textContent = err.message;
  }
}
async function saveOffsite() {
  const body = { kind: $('#os-kind').value, path: $('#os-path').value, endpoint: $('#os-endpoint').value, bucket: $('#os-bucket').value, region: $('#os-region').value, accessKeyId: $('#os-key').value, keep: Number($('#os-keep').value) || 14 };
  if ($('#os-pass').value) body.passphrase = $('#os-pass').value;
  if ($('#os-secret').value) body.s3Secret = $('#os-secret').value;
  renderOffsite(await api('/backups/offsite', { method: 'PUT', body }));
  $('#os-pass').value = '';
  $('#os-secret').value = '';
}
$('#os-now').addEventListener('click', async () => {
  $('#os-status').textContent = t('Copying…');
  $('#os-now').disabled = true;
  try {
    await saveOffsite();
    renderOffsite(await api('/backups/offsite/upload', { method: 'POST', body: {} }));
  } catch (err) {
    $('#os-status').textContent = err.message;
  } finally {
    $('#os-now').disabled = false;
  }
});
$('#os-test').addEventListener('click', async () => {
  $('#os-test-status').textContent = t('Downloading and checking… (this can take a minute)');
  $('#os-test').disabled = true;
  try {
    renderOffsite(await api('/backups/offsite/test', { method: 'POST', body: {} }));
  } catch (err) {
    $('#os-test-status').textContent = err.message;
  } finally {
    $('#os-test').disabled = false;
  }
});

// ---------- full check (doctor) ----------
$('#doctor-run').addEventListener('click', async () => {
  const list = $('#doctor-checks');
  list.hidden = false;
  list.replaceChildren(el('li', 'muted', t('Checking… (providers can take a few seconds)')));
  $('#doctor-run').disabled = true;
  try {
    const checks = await api('/doctor');
    void paintFitness($('#doctor-fitness'));
    list.replaceChildren(
      ...checks.map((c) => {
        const li = el('li', c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : 'bad');
        li.append(el('strong', '', `${c.status === 'ok' ? '✓' : c.status === 'warn' ? '!' : '✗'} ${t(c.name)}`), el('span', 'muted', ` ${c.parts ? c.parts.map((p) => t(p.key, p.params)).join(' ') : t(c.detailKey ?? c.detail, c.params)}`));
        return li;
      }),
    );
  } catch (err) {
    list.replaceChildren(el('li', 'bad', err.message));
  } finally {
    $('#doctor-run').disabled = false;
  }
});

// R1: Check everything (src/self-test.ts). Ticked tests write something and remove it again.
let selfTestReport = '';
$('#selftest-run').addEventListener('click', async () => {
  const list = $('#selftest-list');
  list.hidden = false;
  list.replaceChildren(el('li', 'muted', t('Checking… (mail and the desktop app can take a few seconds)')));
  $('#selftest-run').disabled = true;
  $('#selftest-status').textContent = '';
  try {
    const r = await api('/self-test', { method: 'POST', body: { draft: $('#selftest-draft').checked, event: $('#selftest-event').checked, push: $('#selftest-push').checked } });
    selfTestReport = r.report ?? '';
    const need = r.lines.filter((l) => l.status === 'attention').length;
    $('#selftest-status').textContent = need ? t('{n} need attention.', { n: need }) : t('Everything checked is OK.');
    list.replaceChildren(
      ...r.lines.map((l) => {
        const li = el('li', l.status === 'ok' ? 'ok' : l.status === 'attention' ? 'warn' : 'muted');
        li.append(el('strong', '', `${l.status === 'ok' ? '✓' : l.status === 'attention' ? '!' : '–'} ${t(l.area)}`), el('span', '', ` ${t(l.text, l.params)}`));
        if (l.fix) {
          li.append(el('span', 'muted', ` ${t(l.fix)}`));
          if (l.page) {
            const a = el('a', 'small', ` ${t('Open')}`);
            a.href = '#';
            a.addEventListener('click', (e) => {
              e.preventDefault();
              void openSettings(l.page);
            });
            li.append(a);
          }
        }
        return li;
      }),
    );
    $('#selftest-copy').hidden = !selfTestReport;
    $('#selftest-report').hidden = !selfTestReport || document.body.classList.contains('demo');
  } catch (err) {
    list.replaceChildren(el('li', 'bad', err.message));
  } finally {
    $('#selftest-run').disabled = false;
  }
});
$('#selftest-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(selfTestReport);
    $('#selftest-status').textContent = t('Copied.');
  } catch {
    $('#selftest-status').textContent = t('Could not copy here.');
  }
});
$('#selftest-report').addEventListener('click', () => openHubReport({ kind: 'bug', text: `${t('Check everything found problems')}\n${selfTestReport}` }));

// ---------- pictures from Sara ----------
function renderPhotos(p) {
  $('#ph-mode').value = p.mode;
  $('#ph-model').value = p.model ?? '';
  $('#ph-new').hidden = p.mode !== 'new';
  $('#ph-key').placeholder = p.hasKey ? t('saved (leave empty to keep)') : p.providerKey ? t('leave empty to use the xAI key from Models') : 'xai-…';
  $('#ph-key').placeholder = p.hasKey ? t('saved (leave empty to keep)') : p.grokSubscription ? t('not needed: uses your Grok subscription') : p.providerKey ? t('leave empty to use the xAI key from Models') : 'xai-…';
  $('#ph-status').textContent = p.mode !== 'new' ? '' : p.hasKey ? t('Uses the xAI API key saved here (billed per picture).') : p.grokSubscription ? t('Uses your Grok subscription: counts toward your weekly Grok usage (Imagine).') : p.providerKey ? t("Uses your xAI model provider's API key (billed per picture).") : t('Sign in to Grok (Models & usage → Providers and plans → Subscriptions) or add an xAI API key to let her take new pictures.');
  renderPhotoEngine(p);
  $('#ph-taken').replaceChildren(
    ...p.taken.map((t) => {
      const img = document.createElement('img');
      img.src = `/api/uploads/${t.id}`;
      img.title = t.scene;
      img.alt = t.scene;
      return img;
    }),
  );
}
async function loadPhotos() {
  try {
    renderPhotos(await api('/photos'));
  } catch {
    /* older server */
  }
}
async function savePhotos() {
  const body = { mode: $('#ph-mode').value, model: $('#ph-model').value, ...photoEngineBody() };
  if ($('#ph-key').value.trim()) body.key = $('#ph-key').value.trim();
  renderPhotos(await api('/photos', { method: 'PUT', body }));
  $('#ph-key').value = '';
}
$('#ph-mode').addEventListener('change', () => ($('#ph-new').hidden = $('#ph-mode').value !== 'new'));

// E7: the picture engine (Grok, OpenAI, a ComfyUI workflow, an image tool) and pictures on her own.
function renderPhotoEngine(p) {
  const engine = p.engine ?? 'grok';
  $('#ph-engine').value = engine;
  const opt = (v, label) => new Option(label, v);
  $('#ph-comfy-server').replaceChildren(...(p.comfyServers ?? []).map((s) => opt(s, s)));
  if (p.comfy?.server) $('#ph-comfy-server').value = p.comfy.server;
  $('#ph-comfy-wf').value = '';
  $('#ph-comfy-wf').placeholder = p.comfy ? t('Saved: leave empty to keep it, or paste a new one.') : '{ "3": { "class_type": "KSampler", … } }';
  photoNodes(p.comfy?.nodes ?? [], p.comfy ? `${p.comfy.node}|${p.comfy.input}` : '');
  $('#ph-comfy-seed').checked = p.comfy?.seed ?? true;
  $('#ph-tool-name').replaceChildren(...(p.imageTools ?? []).map((n) => opt(n, n)));
  if (p.tool?.name) $('#ph-tool-name').value = p.tool.name;
  $('#ph-tool-arg').value = p.tool?.arg ?? '';
  $('#ph-own-on').checked = Boolean(p.own?.on);
  renderOwnDest(p);
  if (p.job?.running) watchOwnJob();
  // MNT2: a workflow saved inside ComfyUI (the list loads on request).
  const savedName = p.comfy?.saved ?? '';
  const keep = [...$('#ph-comfy-saved').options].map((o) => o.value).filter((v) => v);
  $('#ph-comfy-saved').replaceChildren(new Option(t('Paste one below instead'), ''), ...[...new Set([...keep, ...(savedName ? [savedName] : [])])].map((n) => new Option(n, n)));
  $('#ph-comfy-saved').value = savedName;
  $('#ph-comfy-saved').dataset.current = savedName;
  $('#ph-comfy-saved-status').textContent = savedName ? t('Using “{name}” from ComfyUI (a copy is kept).', { name: savedName }) : '';
  $('#ph-own-often').value = p.own?.often ?? 'rarely';
  $('#ph-own-cap').value = String(p.own?.monthlyCap ?? 8);
  const est = p.estimate;
  $('#ph-own-cost').textContent = !est ? '' : est.dollars === undefined ? (est.pictures === 1 ? t('About 1 picture a month; the cost depends on the tool.') : t('About {n} pictures a month; the cost depends on the tool.', { n: est.pictures })) : est.dollars === 0 ? (est.pictures === 1 ? t('About 1 picture a month, no cost per picture.') : t('About {n} pictures a month, no cost per picture.', { n: est.pictures })) : est.pictures === 1 ? t('About 1 picture a month, roughly ${d} (an estimate; check your provider).', { d: est.dollars.toFixed(2) }) : t('About {n} pictures a month, roughly ${d} (an estimate; check your provider).', { n: est.pictures, d: est.dollars.toFixed(2) });
  photoEngineShow(p);
}
// Pictures from her: where they go (a chat just for them, one of his chats, a project, Telegram, Discord).
let ownDestView = {};
function renderOwnDest(p) {
  ownDestView = p;
  const d = p.dest ?? { here: 'own' };
  $('#ph-own-here').value = d.here ?? 'own';
  $('#ph-own-chat').replaceChildren(...(p.chats ?? []).map((c) => new Option(c.title, c.id)));
  if (d.chatId) $('#ph-own-chat').value = d.chatId;
  $('#ph-own-project').replaceChildren(...(p.projects ?? []).map((x) => new Option(x.name, String(x.id))));
  if (d.projectId) $('#ph-own-project').value = String(d.projectId);
  $('#ph-own-tg').checked = Boolean(d.telegram);
  $('#ph-own-dc').checked = Boolean(d.discord);
  // An app that isn't connected can't be picked (one already picked can still be switched off).
  $('#ph-own-tg').disabled = !p.apps?.telegram && !d.telegram;
  $('#ph-own-dc').disabled = !p.apps?.discord && !d.discord;
  ownDestShow();
}
/** A place her pictures go, in words. */
function ownPlace(x) {
  if (x.kind === 'telegram') return 'Telegram';
  if (x.kind === 'discord') return 'Discord';
  if (x.kind === 'project') return t('the project “{name}”', { name: x.name });
  return t('the “{name}” chat', { name: x.name });
}
function ownDestShow() {
  const here = $('#ph-own-here').value;
  $('#ph-own-chat-row').hidden = here !== 'chat';
  $('#ph-own-project-row').hidden = here !== 'project';
  const p = ownDestView;
  const to = [];
  if (here === 'own') to.push({ kind: 'chat', name: t('Pictures from {name}', { name: p.herName || currentIdentity().name || t('Sara') }) });
  if (here === 'chat') { const c = (p.chats ?? []).find((x) => x.id === $('#ph-own-chat').value); if (c) to.push({ kind: 'chat', name: c.title }); }
  if (here === 'project') { const x = (p.projects ?? []).find((y) => String(y.id) === $('#ph-own-project').value); if (x) to.push({ kind: 'project', name: x.name }); }
  const notes = [];
  for (const [k, box, name] of [['telegram', '#ph-own-tg', 'Telegram'], ['discord', '#ph-own-dc', 'Discord']]) {
    if (!$(box).checked) continue;
    if (p.apps?.[k]) to.push({ kind: k });
    else notes.push(t("{app} isn't connected", { app: name }));
  }
  if (here === 'chat' && !(p.chats ?? []).length) notes.push(t('You have no chat with her here yet.'));
  if (here === 'project' && !(p.projects ?? []).length) notes.push(t('You have no projects yet.'));
  $('#ph-own-dest').textContent = [to.length ? t('Sends to: {places}', { places: to.map(ownPlace).join(' · ') }) : t('Pick at least one place for her pictures.'), ...notes].join(' · ');
}
for (const id of ['#ph-own-here', '#ph-own-chat', '#ph-own-project', '#ph-own-tg', '#ph-own-dc']) $(id).addEventListener('change', ownDestShow);
function photoEngineShow(p = {}) {
  const e = $('#ph-engine').value;
  $('#ph-grok').hidden = e !== 'grok';
  $('#ph-comfy').hidden = e !== 'comfyui';
  $('#ph-tool').hidden = e !== 'tool';
  if (e !== 'grok') $('#ph-status').textContent = e === 'openai' ? (p.openaiKey === false ? t('Add OpenAI in Settings → Models first; pictures are billed by OpenAI.') : t('Uses your OpenAI key from Models (billed per picture). Her face can vary.')) : e === 'comfyui' ? (p.comfyServers?.length === 0 ? t('Connect the ComfyUI tool server first (Other programs).') : t('Runs on your ComfyUI. For pictures on her own, allow its safe tools in Tools.')) : t('For pictures on her own, this tool must be Always allowed in Tools.');
}
function photoNodes(nodes, current) {
  $('#ph-comfy-node').replaceChildren(...nodes.map((n) => new Option(n.label, `${n.id}|${n.input}`)));
  if (current) $('#ph-comfy-node').value = current;
}
/** Prompt nodes of a pasted API workflow (the server checks it again on save). */
function pastedNodes(text) {
  try {
    const wf = JSON.parse(text);
    return Object.entries(wf).flatMap(([id, n]) => Object.entries(n?.inputs ?? {}).filter(([k, v]) => typeof v === 'string' && /^(text|prompt|positive|text_g|text_l|string)$/.test(k)).map(([k]) => ({ id, input: k, label: `${id} · ${n._meta?.title ?? n.class_type ?? 'node'} · ${k}` })));
  } catch {
    return [];
  }
}
function photoEngineBody() {
  const engine = $('#ph-engine').value;
  const here = $('#ph-own-here').value;
  const dest = { here, telegram: $('#ph-own-tg').checked, discord: $('#ph-own-dc').checked, ...(here === 'chat' ? { chatId: $('#ph-own-chat').value } : {}), ...(here === 'project' ? { projectId: Number($('#ph-own-project').value) } : {}) };
  const body = { engine, own: { on: $('#ph-own-on').checked, often: $('#ph-own-often').value, monthlyCap: Number($('#ph-own-cap').value), dest } };
  const pasted = $('#ph-comfy-wf').value.trim();
  const saved = $('#ph-comfy-saved').value;
  if (engine === 'comfyui' && (pasted || saved || $('#ph-comfy-node').value)) {
    const [node, input] = ($('#ph-comfy-node').value || '|').split('|');
    const changed = !pasted && saved && saved !== ($('#ph-comfy-saved').dataset.current ?? '');
    body.comfy = { server: $('#ph-comfy-server').value || 'comfyui', ...(pasted ? { workflow: pasted } : saved ? { saved } : {}), ...(node && !changed ? { node, input } : {}), seed: $('#ph-comfy-seed').checked };
  }
  if (engine === 'tool' && $('#ph-tool-name').value) body.tool = { name: $('#ph-tool-name').value, arg: $('#ph-tool-arg').value.trim() || 'prompt' };
  return body;
}
/** Why "Send one now" sent nothing, in plain words. */
function ownSkip(why) {
  if (why === 'new pictures off') return t('new pictures are switched off above.');
  if (why === 'no picture engine') return t('the picture engine is not set up yet.');
  if (why === 'monthly limit') return t('the monthly limit is reached.');
  if (why === 'never talked') return t('write to her first.');
  if (why === 'no chat') return t('there is no chat with her here yet.');
  if (why === 'busy') return t('she is busy answering right now.');
  if (why === 'model chose not to') return t('nothing felt natural to her right now; try again later.');
  if (why === 'failed checks') return t('the picture idea did not pass the safety checks.');
  if (why === 'no picture') return t('no picture came back from the engine.');
  if (why === 'not here') return t('only on your own server.');
  if (why === 'no project') return t('the project picked for her pictures is gone; pick another.');
  if (why === 'apps not connected') return t('the chat app picked for her pictures is not connected.');
  if (why === 'no destination') return t('pick at least one place for her pictures.');
  if (why === 'app pictures off') return t('sending pictures to chat apps is off in Apps and services.');
  if (why === 'unanswered') return t('she waits for your answer to her last one.');
  return why.replace(/^(no picture|not delivered): /, '');
}
$('#ph-engine').addEventListener('change', () => photoEngineShow());
$('#ph-comfy-list').addEventListener('click', async () => {
  const status = $('#ph-comfy-saved-status');
  status.textContent = t('Asking ComfyUI…');
  try {
    const r = await api(`/photos/comfy/workflows?server=${encodeURIComponent($('#ph-comfy-server').value || 'comfyui')}`);
    const cur = $('#ph-comfy-saved').value;
    $('#ph-comfy-saved').replaceChildren(new Option(t('Paste one below instead'), ''), ...r.workflows.map((n) => new Option(n, n)));
    $('#ph-comfy-saved').value = r.workflows.includes(cur) ? cur : '';
    status.textContent = r.workflows.length ? (r.workflows.length === 1 ? t('1 saved workflow found. Pick it, then save.') : t('{n} saved workflows found. Pick one, then save.', { n: r.workflows.length })) : t('No saved workflows found. Save one in ComfyUI first, or paste the export below.');
  } catch (err) {
    status.textContent = err.message;
  }
});
$('#ph-comfy-wf').addEventListener('input', () => photoNodes(pastedNodes($('#ph-comfy-wf').value), ''));
/** "Send one now" runs on the server; the page shows its steps until it is done. */
const ownEngineName = { grok: 'Grok', openai: 'OpenAI', comfyui: 'ComfyUI' };
function ownJobLine(job) {
  if (job.running) return job.step === 'scene' ? t('Writing the scene…') : job.step === 'picture' ? t('Making the picture in {engine}…', { engine: job.engine === 'tool' ? t('the image tool') : ownEngineName[job.engine] ?? job.engine }) : t('Sending…');
  const r = job.result ?? {};
  const missed = (r.missed ?? []).map((m) => `${m.kind === 'telegram' ? 'Telegram' : 'Discord'}: ${m.why === 'not connected' ? t('not connected') : m.why === 'app pictures off' ? t('pictures to chat apps are off') : m.why}`);
  if (r.sent) return [t('Sent to {places}: “{caption}”', { places: r.sent.to.map(ownPlace).join(' · '), caption: r.sent.caption }), ...(missed.length ? [t('Not sent to {list}', { list: missed.join('; ') })] : [])].join(' · ');
  return t('Not sent: {why}', { why: ownSkip(String(r.skipped ?? '')) });
}
let ownJobTimer = 0;
async function watchOwnJob() {
  clearTimeout(ownJobTimer);
  const b = $('#ph-own-test');
  try {
    const { job } = await api('/photos/own/test');
    if (!job) { b.disabled = false; return; }
    $('#ph-own-status').textContent = ownJobLine(job);
    b.disabled = job.running;
    if (job.running) ownJobTimer = setTimeout(watchOwnJob, 1500);
  } catch (err) {
    $('#ph-own-status').textContent = err.message;
    b.disabled = false;
  }
}
$('#ph-own-test').addEventListener('click', async () => {
  const b = $('#ph-own-test');
  b.disabled = true;
  $('#ph-own-status').textContent = t('Writing the scene…');
  try {
    await savePhotos();
    const r = await api('/photos/own/test', { method: 'POST', body: {} });
    if (!r.started) $('#ph-own-status').textContent = t('One is already on its way.');
    ownJobTimer = setTimeout(watchOwnJob, 800);
  } catch (err) {
    $('#ph-own-status').textContent = err.message;
    b.disabled = false;
  }
});

// ---------- scrapbook ----------
function sbTab(which) {
  for (const b of document.querySelectorAll('#scrapbook [data-sb]')) b.classList.toggle('active', b.dataset.sb === which);
  $('#sb-moments').hidden = which !== 'moments';
  $('#sb-photos-tab').hidden = which !== 'photos';
  for (const b of document.querySelectorAll('#scrapbook [data-sb]')) b.setAttribute('aria-selected', String(b.dataset.sb === which));
}
for (const b of document.querySelectorAll('#scrapbook [data-sb]')) b.addEventListener('click', () => sbTab(b.dataset.sb));
async function loadScrapbook() {
  const d = await api('/scrapbook');
  const entries = d.entries.filter((e) => e.kind !== 'photo');
  $('#sb-moments').replaceChildren(
    ...(entries.length
      ? entries.map((e) => {
          const card = el('div', `sb-card ${e.kind}`);
          const head = el('div', 'sb-head', `${e.kind === 'joke' ? `😄 ${t('Inside joke')}` : `✨ ${t('Moment')}`} · ${new Date(e.createdAt).toLocaleDateString(locale())}${e.addedBy === 'sara' ? t(' · added by Sara') : ''}`);
          const body = el('div', 'sb-text', e.text.length > 600 ? `${e.text.slice(0, 600)}…` : e.text);
          card.append(head, body);
          const foot = el('div', 'sb-foot');
          if (e.conversationId) {
            const go = el('a', 'small', e.conversation ? t('from “{title}”', { title: e.conversation }) : t('open conversation'));
            go.href = '#';
            go.addEventListener('click', async (ev) => {
              ev.preventDefault();
              await openAtMessage(e.conversationId, e.messageId);
            });
            foot.append(go);
          }
          // Removing a moment or joke takes it out of the scrapbook only; the message stays.
          const del = el('button', 'ghost small sb-del', t('Remove'));
          del.type = 'button';
          del.title = e.kind === 'joke' ? t('Remove this inside joke from the scrapbook') : t('Remove this moment from the scrapbook (the message stays in your conversation)');
          del.setAttribute('aria-label', del.title);
          del.addEventListener('click', async () => {
            await api(`/scrapbook/${e.id}`, { method: 'DELETE' });
            card.remove();
            if (!$('#sb-moments .sb-card')) await loadScrapbook();
          });
          foot.append(del);
          card.append(foot);
          return card;
        })
      : [emptyState('pin', t('Nothing pinned yet. Press 📌 under a message to pin it here.'))]),
  );
  const photos = d.photos ?? [];
  const hidden = d.hiddenPhotos ?? [];
  const items = photos.map((p) => ({ src: `/api/uploads/${p.image}`, label: `${p.from === 'sara' ? t('From Sara') : t('From you')} · ${new Date(p.createdAt).toLocaleDateString(locale())}`, caption: p.text || '' }));
  $('#sb-photos').replaceChildren(
    ...(photos.length ? photos.map((p, i) => sbPhoto(p, () => openLightbox(items, i))) : [emptyState('photo', t('No photos shared yet.'))]),
  );
  // Photos taken out of the scrapbook can come back.
  $('#sb-hidden').hidden = !hidden.length;
  $('#sb-hidden-count').textContent = String(hidden.length);
  $('#sb-hidden-list').replaceChildren(
    ...hidden.map((p) => {
      const fig = el('figure', 'sb-photo sb-photo-hidden');
      const img = document.createElement('img');
      img.src = `/api/uploads/${p.image}`;
      img.alt = p.text || t('Photo');
      img.loading = 'lazy';
      const back = el('button', 'ghost small', t('Put back'));
      back.type = 'button';
      back.addEventListener('click', async () => {
        await api('/scrapbook/photos/unhide', { method: 'POST', body: { image: p.image } });
        await loadScrapbook();
      });
      fig.append(img, back);
      return fig;
    }),
  );
}

/** One photo in the scrapbook: opens large; remove from the scrapbook, or delete it everywhere (asks first). */
function sbPhoto(p, open) {
  const fig = el('figure', `sb-photo ${p.from}`);
  const img = document.createElement('img');
  img.src = `/api/uploads/${p.image}`;
  img.alt = p.text || t('Photo');
  img.loading = 'lazy';
  const view = el('button', 'sb-photo-open');
  view.type = 'button';
  view.setAttribute('aria-label', t('Open this photo large'));
  view.append(img);
  view.addEventListener('click', open);
  const cap = el('figcaption', 'muted small', `${p.from === 'sara' ? t('From Sara') : t('From you')} · ${new Date(p.createdAt).toLocaleDateString(locale())}`);
  const acts = el('div', 'sb-photo-acts');
  const hide = el('button', 'linkish small', t('Remove from scrapbook'));
  hide.type = 'button';
  hide.title = t('Takes it out of the scrapbook only. The photo stays in its message.');
  hide.addEventListener('click', async () => {
    hide.disabled = true;
    await api('/scrapbook/photos/hide', { method: 'POST', body: { image: p.image } }).catch((err) => alert(err.message));
    await loadScrapbook();
  });
  const del = el('button', 'linkish small danger-text', t('Delete photo everywhere…'));
  del.type = 'button';
  del.title = t('Deletes the photo from every message, the scrapbook and your album. Asks first.');
  del.addEventListener('click', () => {
    acts.hidden = true;
    const ask = el('div', 'sb-confirm');
    ask.setAttribute('role', 'alertdialog');
    ask.setAttribute('aria-label', t('Delete photo everywhere?'));
    const msg = el('p', 'small', t('Delete this photo everywhere? It is taken out of every message (the words stay), the scrapbook and your album, and the file is deleted. This can’t be undone.'));
    const yes = el('button', 'small danger', t('Delete it'));
    yes.type = 'button';
    const no = el('button', 'ghost small', t('Keep it'));
    no.type = 'button';
    const err = el('p', 'error small');
    no.addEventListener('click', () => {
      ask.remove();
      fig.classList.remove('confirming');
      acts.hidden = false;
      del.focus();
    });
    yes.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      try {
        await api('/scrapbook/photos/delete', { method: 'POST', body: { image: p.image, confirm: true } });
        await loadScrapbook();
      } catch (e) {
        err.textContent = e.message;
        yes.disabled = no.disabled = false;
      }
    });
    const row = el('div', 'sb-confirm-row');
    row.append(no, yes);
    ask.append(msg, row, err);
    fig.classList.add('confirming');
    fig.append(ask);
    fig.scrollIntoView({ block: 'nearest' });
    no.focus();
  });
  acts.append(hide, del);
  fig.append(view, cap, acts);
  return fig;
}
// ---------- Phase 53: your story together ----------
const STORY_LABEL = {
  milestone: 'Milestone',
  decision: 'Decided together',
  promise: 'Promise',
  date: 'Date that matters',
  moment: 'Moment',
};
const STORY_EVENT = { started: 'Project started', finished: 'Project finished', 'first-commit': 'First commit', 'pull-request': 'Pull request opened', 'team-done': 'Team task finished' };
const PROMISE_STATE = { kept: 'kept ✓', open: 'still open', broken: 'not kept yet' };
const storyState = { filter: 'all', polling: null };
const isoDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

async function openAtMessage(conversationId, messageId) {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  await openConversation(conversationId);
  const target = messageId && document.querySelector(`#messages [data-id="${messageId}"]`);
  if (target) {
    target.scrollIntoView({ block: 'center' });
    target.classList.add('highlight');
    setTimeout(() => target.classList.remove('highlight'), 2500);
  }
}

async function openStoryItem(it) {
  const o = it.open;
  if (!o) return;
  if (o.type === 'conversation') return openAtMessage(o.conversationId, o.messageId);
  if (o.type === 'url') return void window.open(o.url, '_blank', 'noopener');
  $('#story').close();
  if (o.type === 'project') return openProjectPage(o.projectId);
  if (o.type === 'scrapbook') return $('#open-scrapbook').click();
  if (o.type === 'memory') return $('#open-memory').click();
  if (o.type === 'workspace') {
    const projects = (await api('/projects').catch(() => [])) ?? [];
    const p = (Array.isArray(projects) ? projects : projects.projects ?? []).find((x) => x.workspace === o.workspace);
    if (p) return openProjectPage(p.id);
    return openSettings('ab-projects');
  }
}

function storyCard(it) {
  const card = el('button', `story-item story-${it.kind}${it.status ? ` story-${it.status}` : ''}`);
  card.type = 'button';
  const head = el('div', 'story-head');
  const label = it.kind === 'project' ? t(STORY_EVENT[it.event] ?? 'Project') : t(STORY_LABEL[it.kind] ?? it.kind);
  head.append(el('span', 'kind', label), el('span', 'muted small', new Date(`${it.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })));
  if (it.status) head.append(el('span', `chip story-chip-${it.status}`, t(PROMISE_STATE[it.status])));
  // A date that matters is about its own day (a birthday noted in October falls in November).
  const on = /(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(it.on ?? '');
  if (on) {
    const d = new Date(`${on[1] ?? '2000'}-${on[2]}-${on[3]}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(on[1] && it.kind === 'promise' ? { year: 'numeric' } : {}) });
    head.append(el('span', 'chip', it.kind === 'promise' ? t('due {date}', { date: d }) : t('on {date}', { date: d })));
  }
  if (it.imported) head.append(el('span', 'chip', t('from your {name} history', { name: it.imported })));
  if (it.by === 'sara') head.append(el('span', 'muted small', t('added by Sara')));
  card.append(head, el('div', 'story-title', it.title));
  if (it.detail && it.kind !== 'project') card.append(el('div', 'story-detail muted small', `“${it.detail}”`));
  else if (it.detail && it.event === 'started') card.append(el('div', 'story-detail muted small', it.detail));
  if (!it.open) card.disabled = true;
  card.addEventListener('click', () => void openStoryItem(it));
  return card;
}

function lookbackCard(lb) {
  const card = el('div', 'lookback');
  const head = el('div', 'story-head');
  const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  head.append(el('strong', '', t('Look back')), el('span', 'muted small', `${fmt(lb.from)} – ${fmt(lb.to)}`));
  const del = btn('✕', async () => {
    if (!confirm(t('Delete this look back? It is also removed from her memory.'))) return;
    await api(`/story/lookback/${lb.id}`, { method: 'DELETE' });
    await loadStory();
  });
  del.classList.add('small');
  del.title = t('Delete');
  del.setAttribute('aria-label', t('Delete'));
  head.append(del);
  const body = el('div', 'lookback-text');
  for (const para of lb.text.split(/\n{2,}/)) body.append(el('p', '', para));
  card.append(head, body);
  return card;
}

async function loadStory() {
  const d = await api(`/story?filter=${storyState.filter}`);
  for (const b of document.querySelectorAll('[data-story]')) b.classList.toggle('active', b.dataset.story === storyState.filter);
  if (!$('#story-to').value || !$('#story-from').value) {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORY_RANGE_KEY) ?? 'null');
    } catch {}
    const range = storyRange(d.today, saved);
    $('#story-from').value = range.from;
    $('#story-to').value = range.to;
  }
  $('#story-lookbacks').replaceChildren(...d.lookbacks.slice(0, 3).map(lookbackCard));
  void loadLane();
  $('#story-write').disabled = d.running;
  $('#story-status').textContent = d.running ? t('She is writing your look back… you can close this window meanwhile.') : d.error ? `${t("Couldn't write the look back:")} ${d.error}` : '';
  if (d.running && !storyState.polling) storyState.polling = setInterval(() => (!$('#story').open ? (clearInterval(storyState.polling), (storyState.polling = null)) : void loadStory()), 4000);
  if (!d.running && storyState.polling) {
    clearInterval(storyState.polling);
    storyState.polling = null;
  }
  const out = [];
  let month = '';
  for (const it of [...d.items].reverse()) {
    const mo = new Date(`${it.date}T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (mo !== month) {
      out.push(el('h3', 'story-month', mo));
      month = mo;
    }
    out.push(storyCard(it));
  }
  const empty = storyState.filter === 'all' ? t('Your story fills in as you talk: milestones, promises and projects show up here by themselves, and moments you pin.') : t('Nothing of this kind yet.');
  $('#story-list').replaceChildren(...(out.length ? out : [emptyState('story', empty)]));
}

async function openStory() {
  storyState.filter = 'all';
  await loadStory();
  if (!$('#story').open) $('#story').showModal();
}
$('#open-story').addEventListener('click', () => void openStory());
initLane({ api });
// Phase 81: findings (every project; filters inside the window).
initFindings();
$('#open-findings').addEventListener('click', () => void openFindings());
// Phase 84: evals (other settings tried on your own past tasks; the winner with evidence).
initEvals();
$('#open-evals').addEventListener('click', () => void openEvals());
initMoments({ openAtMessage });
// R3 (docs/ERRANDS.md): the Errands page.
initPhoneCalls({ api });
initNtfy({ api });
// T130: the news, stocks and sports tickers (off until turned on in Settings → You → Tickers).
initTickers({ api });
// T207 C: Your day (header capture, focus and do not disturb; their windows; Settings → You → Your day).
initDayFlow({ openSettings: (page) => void openSettings(page), openCalendar: (o) => openCalendar(o), calendarChanged: () => calendarChanged(), todayChanged: () => todayPartChanged('day') });
initTickerSettings({ api });
initWorkApps({ api, el });
initErrands({
  api,
  el,
  openConversation: (id) => {
    if ($('#errands').open) $('#errands').close();
    void openConversation(id);
  },
});
// V1.2 (docs/WAITING.md): Waiting on you, one queue.
initWaiting({
  api,
  el,
  openConversation: (id) => void openConversation(id),
  openCard: (boardId, ref) => openCardOnBoard(boardId, ref),
  openErrands: () => void openErrands(),
  openToday: () => void openToday(),
  openPlanner: () => $('#open-planner').click(),
  ask: askInChat,
});
$('#wq-refresh')?.addEventListener('click', () => void loadWaiting());
// R8 (docs/FAMILY.md): the Family page.
initFamily({
  api,
  el,
  refreshToday: () => void loadToday(true),
  toast: (msg) => {
    const s = $('#td-status');
    if (s) s.textContent = msg;
  },
});
$('#open-family').addEventListener('click', () => {
  closeSidebar();
  void openFamily();
});
// S9a (docs/MESSAGES.md): Messages between linked servers' owners. "Ask Sara about this" is the only way
// one reaches her: a new chat opens with the text in the box, and the owner decides to send it.
initMessages({
  api,
  el,
  notify: (title, body) => notify(title, body),
  badge: () => void refreshBadge(),
  askHer: async (text) => {
    $('#msgs').close();
    await newConversation();
    const box = $('#input');
    box.value = text;
    box.dispatchEvent(new Event('input'));
    box.focus();
  },
});
$('#open-msgs').addEventListener('click', () => {
  closeSidebar();
  void openMessages();
});
void refreshMessagesBadge();
$('#open-errands').addEventListener('click', () => {
  closeSidebar();
  void openErrands();
});
// S3 (docs/GOALS.md): the Goals page.
// U4.22 (docs/HEALTH.md): the Health place.
initHealth({ api, el, showSettingsTab });
$('#open-health').addEventListener('click', () => {
  closeSidebar();
  void openHealth();
});
// T95: the Calendar, a view over the chat like Today (web/calendar.js).
// T166: its code (and the holiday tables) loads the first time it opens, not with the page
// (calendarMod / calendarLoad are declared near the imports, so a close before this line is safe).
function loadCalendar() {
  calendarLoad ??= import('./calendar.js').then((m) => {
    m.initCalendar({ api, ask: askInChat, closeToday: () => closeToday({ focus: false }), closeSidebar: () => closeSidebar(), openHerPlans: (id) => void openHerPlans(id), openPerson: (id) => void showPerson(id) });
    calendarMod = m;
    return m;
  }, (err) => {
    calendarLoad = null;
    throw err;
  });
  return calendarLoad;
}
async function openCalendar(opts) {
  return (await loadCalendar()).openCalendar(opts);
}
/** Not loaded yet means not open: nothing to close or refresh. */
function closeCalendar(opts) {
  calendarMod?.closeCalendar(opts);
}
function calendarChanged() {
  calendarMod?.calendarChanged();
}
$('#open-calendar').addEventListener('click', () => {
  closeSidebar();
  void openCalendar();
});
// T207 group E (docs/CREATING.md): Create (web/create.js), loaded the first time it opens.
let createLoad = null;
function loadCreate() {
  createLoad ??= import('./create.js').then((m) => {
    m.initCreate({ api, openBoard: (id) => void openBoardAt(id) });
    return m;
  }, (err) => {
    createLoad = null;
    throw err;
  });
  return createLoad;
}
async function openCreatePlace(tab) {
  return (await loadCreate()).openCreate(tab);
}
/** Opens Planner → Board on one board (a creative project's). */
async function openBoardAt(id) {
  await openBoard();
  for (let i = 0; i < 40; i++) {
    const pick = $('#bd-board');
    if (pick && [...pick.options].some((o) => o.value === String(id))) {
      if (pick.value !== String(id)) {
        pick.value = String(id);
        pick.dispatchEvent(new Event('change'));
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
$('#open-create').addEventListener('click', () => {
  closeSidebar();
  void openCreatePlace();
});
// T212 D (docs/IMAGE_STUDIO.md): the Image studio (web/studio.js), loaded the first time it opens.
let imgStudioLoad = null;
function loadImgStudio() {
  imgStudioLoad ??= import('./studio.js').then((m) => {
    m.initStudio({ api });
    return m;
  }, (err) => {
    imgStudioLoad = null;
    throw err;
  });
  return imgStudioLoad;
}
async function openImgStudio(tab) {
  return (await loadImgStudio()).openStudio(tab);
}
$('#open-images')?.addEventListener('click', () => {
  closeSidebar();
  void openImgStudio();
});
// T212 E (docs/AUDIO_VIDEO.md): Audio and video (web/av-studio.js), loaded the first time it opens.
let avLoad = null;
function loadAvModule() {
  avLoad ??= import('./av-studio.js').then((m) => {
    m.initAvStudio({ api });
    return m;
  }, (err) => {
    avLoad = null;
    throw err;
  });
  return avLoad;
}
async function openAvPlace(tab) {
  return (await loadAvModule()).openAv(tab);
}
$('#open-av')?.addEventListener('click', () => {
  closeSidebar();
  void openAvPlace();
});
// S6 (docs/TRAVEL.md): the Trips page.
initTrips({ api, el });
$('#open-trips').addEventListener('click', () => {
  closeSidebar();
  void openTrips();
});
// U4.20 (docs/MONEY.md): the Money place.
initMoney({ api, el });
$('#open-money').addEventListener('click', () => {
  closeSidebar();
  void openMoney();
});
// U4.29 (docs/BUSINESS_PACK.md): the Business place.
initBizPack({ api, el, ask: (text) => askInChat(text) });
$('#open-bizpack').addEventListener('click', () => {
  closeSidebar();
  void openBizPack();
});
// T212 F (docs/WORK_DESK.md): the Work desk.
initWorkDesk({ closeSidebar });
// T212 J (docs/HOME_DASHBOARD.md): the Home dashboard.
initHouseDash({ closeSidebar });
initStudy();
initGiftPrefs();
initScan();
initJournal();
initRecords();
initMyApps();
initBriefingAudio();
initMediaStudio();
initMarket();
initGoals({
  api,
  el,
  openConversation: (id) => {
    if ($('#goals').open) $('#goals').close();
    void openConversation(id);
  },
  openErrands: () => {
    if ($('#goals').open) $('#goals').close();
    void openErrands();
  },
});
$('#open-goals').addEventListener('click', () => {
  closeSidebar();
  void openGoals();
});
initHousehold({ show, boot, copyText, showSettingsTab });
for (const b of document.querySelectorAll('[data-story]')) {
  b.addEventListener('click', () => {
    storyState.filter = b.dataset.story;
    void loadStory();
  });
}
// 3.0.3: the range the person picks is kept on this device.
for (const id of ['#story-from', '#story-to']) $(id).addEventListener('change', () => localStorage.setItem(STORY_RANGE_KEY, JSON.stringify({ from: $('#story-from').value, to: $('#story-to').value })));
$('#story-write').addEventListener('click', async () => {
  const from = $('#story-from').value;
  const to = $('#story-to').value;
  if (!from || !to) return;
  $('#story-write').disabled = true;
  try {
    await api('/story/lookback', { method: 'POST', body: { from, to } });
  } catch (err) {
    $('#story-status').textContent = err.message;
    $('#story-write').disabled = false;
    return;
  }
  await loadStory();
});

$('#open-scrapbook').addEventListener('click', async () => {
  sbTab('moments');
  await loadScrapbook();
  $('#scrapbook').showModal();
});
$('#sb-joke-add').addEventListener('click', async () => {
  const text = $('#sb-joke').value.trim();
  if (!text) return;
  await api('/scrapbook', { method: 'POST', body: { kind: 'joke', text } });
  $('#sb-joke').value = '';
  await loadScrapbook();
});

function showXaiVoice() {
  const on = $('#v-tts').value === 'xai';
  $('#v-xai').hidden = !on;
  $('#v-xai-note').hidden = !on;
}
$('#v-tts').addEventListener('change', showXaiVoice);

// ---------- make it yours (name, personality, look) ----------
const yours = { persona: null, lookTimer: null };
for (const b of document.querySelectorAll('[data-goto-tab]')) b.addEventListener('click', () => showSettingsTab(b.dataset.gotoTab));

async function loadYours() {
  const [pe, defs] = await Promise.all([api('/persona'), studio.defs ? Promise.resolve(studio.defs) : api('/persona/studio')]);
  yours.persona = pe.persona;
  studio.defs = defs;
  $('#my-name').value = pe.persona.name;
  $('#my-pronouns').value = pe.persona.pronouns ?? 'she';
  $('#my-age').value = pe.persona.age;
  $('#look-desc').value ||= pe.persona.appearance ?? '';
  studio.draft = structuredClone(pe.persona);
  // How she was when this page opened: what Undo goes back to and what Try it compares with.
  studio.opened = structuredClone(pe.persona);
  buildStudio();
  renderStudio();
  $('#st-check').value = defs.inCharacter ?? 'off';
  loadDrift();
  $('#my-face').src = `/sara-portrait.jpg?v=${Date.now()}`;
  await refreshLook({ opening: true });
}

/** Her character: the studio's changes (if any) plus name, pronouns and age from the top. */
async function saveYours() {
  const p = yours.persona;
  if (!p) return;
  const name = $('#my-name').value.trim();
  const pronouns = $('#my-pronouns').value;
  const age = Number($('#my-age').value);
  const base = studio.draft && studioDirty() ? studio.draft : p;
  if (base === p && name === p.name && pronouns === (p.pronouns ?? 'she') && age === p.age) return;
  const saved = await api('/persona', { method: 'PUT', body: { ...base, name: name || base.name, pronouns, age: age || base.age } });
  yours.persona = saved.persona;
  studio.draft = structuredClone(saved.persona);
  setIdentity(saved.persona);
  if (studio.defs) renderStudio();
  $('#st-status').textContent = saved.renamedMemories ? (saved.renamedMemories === 1 ? t('Updated 1 memory to the new name.') : t('Updated {renamedMemories} memories to the new name.', { renamedMemories: saved.renamedMemories })) : '';
}

$('#my-advanced').addEventListener('click', () => {
  $('#settings').close();
  openSara();
});

// ---------- Phase 34: personality studio ----------
const studio = { defs: null, draft: null, opened: null };
// Phase 114 (PL1a): the dial rows live in web/dials.js (a word, a sample line and five bands per
// dial; the ? tip keeps only its one line). The sample line is written copy: moving a dial never
// asks the model (Try it does).
const dialVars = () => ({ you: $('#owner-name')?.value.trim() ?? '', name: currentIdentity()?.name || t('Sara') });
const dialPlans = () => {
  $('#settings').close();
  void openHerPlans();
};
/** Slider rows for the given dials; changes go to `target()` (a draft persona). */
function dialRows(box, ids, target, onChange, grouped = false) {
  dialRowsOf(box, studio.defs.traits, ids, target, () => onChange?.(), { grouped, vars: dialVars, onPlans: dialPlans });
}

function pickCards(box, items, selected, onPick) {
  box.replaceChildren(
    ...items.map((it) => {
      const b = el('button', 'pick-card');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(it.id === selected));
      b.dataset.id = it.id;
      if (it.emoji) b.append(el('span', 'pick-emoji', it.emoji));
      b.append(el('strong', '', it.label));
      if (it.blurb) b.append(el('span', 'muted small', it.blurb));
      b.addEventListener('click', () => onPick(it.id));
      return b;
    }),
  );
}
const markCard = (box, id) => box.querySelectorAll('.pick-card, .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.id === id)));

function lifeInputs(box, target, onChange) {
  box.replaceChildren(
    ...studio.defs.life.map((f) => {
      const l = el('label', '', f.label);
      const i = document.createElement('input');
      i.maxLength = 300;
      i.placeholder = f.placeholder;
      i.dataset.life = f.id;
      i.addEventListener('input', () => {
        const p = target();
        p.life = { ...p.life, [f.id]: i.value };
        if (!i.value.trim()) delete p.life[f.id];
        onChange?.();
      });
      l.append(i);
      return l;
    }),
  );
}
const refreshLife = (box, p) => box.querySelectorAll('input[data-life]').forEach((i) => (i.value = p.life?.[i.dataset.life] ?? ''));

function buildStudio() {
  buildBond();
  if ($('#st-dials').childElementCount) return;
  const d = studio.defs;
  pickCards($('#st-archetypes'), d.archetypes, studio.draft.archetype, (id) => studioApply({ archetype: id }));
  $('#st-rel').replaceChildren(...d.relationships.map((r) => new Option(r.label, r.id)));
  $('#st-talk').replaceChildren(new Option(t('Keep as it is'), ''), ...d.talk.map((r) => new Option(r.label, r.id)));
  $('#st-humour').replaceChildren(...d.humours.map((r) => new Option(r.label, r.id)));
  dialRows($('#st-dials'), d.traits.filter((t) => t.group !== 'Together' && t.group !== 'Work').map((t) => t.id), () => studio.draft, studioChanged, true);
  // Phase 51: how she is at work (coding conversations only), apart from her chat personality.
  dialRows($('#st-work-dials'), d.traits.filter((t) => t.group === 'Work').map((t) => t.id), () => studio.draft, () => {
    refreshDials($('#pj-work-dials'));
    studioChanged();
  });
  $('#work-quiet').addEventListener('change', () => {
    if ($('#work-quiet').checked) studio.draft.quietFocus = true;
    else delete studio.draft.quietFocus;
    if ($('#pj-work-quiet')) $('#pj-work-quiet').checked = $('#work-quiet').checked;
    studioChanged();
  });
  renderGallery($('#gallery-cards'), { onUse: galleryUse });
  lifeInputs($('#st-life'), () => studio.draft, studioChanged);
  $('#st-rel').addEventListener('change', () => studioApply({ relationship: $('#st-rel').value }));
  $('#st-talk').addEventListener('change', () => $('#st-talk').value && studioApply({ talk: $('#st-talk').value }));
  $('#st-humour').addEventListener('change', () => {
    studio.draft.humour = $('#st-humour').value;
    studioChanged();
  });
  buildWorkDialsOnProjects();
}

// Phase 114: the sample line of her humour style, the Quiet when I'm focused line, and the
// "Your Sara so far" strip (the dials off the middle, in words). Written copy: no model call.
const humourSay = (id) => t(studio.defs?.humours.find((h) => h.id === id)?.say ?? '');
function renderDialExtras() {
  const p = studio.draft;
  if (!p || !studio.defs) return;
  $('#st-sofar').textContent = soFarText(studio.defs.traits.filter((d) => d.group !== 'Together' && d.group !== 'Work'), p.traits);
  $('#st-humour-say').textContent = humourSay(p.humour ?? 'own');
  for (const id of ['#work-quiet-say', '#pj-work-quiet-say']) {
    $(id).hidden = p.quietFocus !== true;
    $(id).textContent = t(studio.defs.quietFocus?.say ?? '');
  }
}

// Phase 114 (P10): the work dials and Quiet when I'm focused again at the top of Projects & building → Coding projects
// projects (same draft, same save as Sara → Name and personality).
function buildWorkDialsOnProjects() {
  const box = $('#pj-work-dials');
  if (!box || box.childElementCount) return;
  const work = studio.defs.traits.filter((d) => d.group === 'Work').map((d) => d.id);
  dialRows(box, work, () => studio.draft, () => {
    refreshDials($('#st-work-dials'));
    studioChanged();
  });
  $('#pj-work-quiet').addEventListener('change', () => {
    if ($('#pj-work-quiet').checked) studio.draft.quietFocus = true;
    else delete studio.draft.quietFocus;
    $('#work-quiet').checked = $('#pj-work-quiet').checked;
    studioChanged();
  });
}
/** Coding projects opened: her work dials need her persona (loaded once per Settings window). */
async function loadProjectDials() {
  if (!yours.persona || !studio.defs) await loadYours().catch(() => undefined);
  if (!studio.defs) return;
  buildWorkDialsOnProjects();
  refreshDials($('#pj-work-dials'));
  $('#pj-work-quiet').checked = studio.draft?.quietFocus === true;
  renderDialExtras();
}

function renderStudio() {
  const p = studio.draft;
  markCard($('#st-archetypes'), p.archetype);
  $('#st-rel').value = p.relationship ?? 'friend';
  syncYouTwo($('#st-rel').closest('.settings-page')); // T151 (P6): "You two: …" under Personality
  $('#st-talk').value = p.talk ?? '';
  $('#st-humour').value = p.humour ?? 'own';
  refreshDials($('#st-dials'));
  refreshDials($('#st-work-dials'));
  refreshDials($('#pj-work-dials'));
  $('#work-quiet').checked = p.quietFocus === true;
  if ($('#pj-work-quiet')) $('#pj-work-quiet').checked = p.quietFocus === true;
  refreshLife($('#st-life'), p);
  studioChanged();
  renderBond();
}

/** Not saved yet (the window saves it in a moment). */
const studioDirty = () => JSON.stringify(studio.draft) !== JSON.stringify(yours.persona);
/** Changed since this page opened (Undo goes back). */
const studioChangedSinceOpen = () => Boolean(studio.opened) && JSON.stringify(studio.draft) !== JSON.stringify(studio.opened);
function studioChanged() {
  const changed = studioChangedSinceOpen();
  $('#st-changed').textContent = changed ? t('Changed and saved. Undo goes back to how she was.') : t('No changes yet');
  $('#st-undo').disabled = !changed;
  renderDialExtras();
  if (studioDirty()) markDirty($('#settings'));
}

async function studioCall(path, body, busyText) {
  $('#st-status').textContent = busyText ?? '';
  try {
    const r = await api(`/persona/studio/${path}`, { method: 'POST', body });
    return r;
  } catch (err) {
    $('#st-status').textContent = err.message;
    return null;
  }
}
async function studioApply(change) {
  const r = await studioCall('apply', { persona: studio.draft, ...change });
  if (!r) return;
  studio.draft = r.persona;
  renderStudio();
  if (change.archetype) $('#st-status').textContent = t('Starting point applied: her dials, humour and way of talking changed. Her name, age and life stay.');
}
$('#st-unique').addEventListener('click', async () => {
  const r = await studioCall('unique', { persona: studio.draft });
  if (!r) return;
  studio.draft = r.persona;
  renderStudio();
  $('#st-status').textContent = t('Added details of her own and nudged a few dials. Try it to hear her; Undo goes back.');
});
$('#st-surprise').addEventListener('click', async () => {
  if (!confirm(t('Replace her with a surprise character? Undo brings her back.'))) return;
  const r = await studioCall('surprise', { pronouns: $('#my-pronouns').value });
  if (!r) return;
  studio.draft = r.persona;
  renderStudio();
  $('#st-status').textContent = `${t('Meet')} ${r.persona.name}, ${r.persona.age}. ${t('Try it, change anything, or Undo to go back.')}`;
});
$('#st-fill').addEventListener('click', async () => {
  $('#st-fill').disabled = true;
  const r = await studioCall('fill', { persona: studio.draft, write: true }, t('Writing the rest of her life… (up to a minute)'));
  $('#st-fill').disabled = false;
  if (!r) return;
  studio.draft = r.persona;
  renderStudio();
  $('#st-status').textContent = r.written ? t('Filled in to fit her. Change anything you like.') : t("Couldn't reach the background model, so these are ready-made details. Change anything you like.");
});
$('#st-undo').addEventListener('click', () => {
  studio.draft = structuredClone(studio.opened ?? yours.persona);
  // Name, pronouns and age come back too (e.g. after starting from a gallery character).
  $('#my-name').value = studio.draft.name;
  $('#my-pronouns').value = studio.draft.pronouns ?? 'she';
  $('#my-age').value = studio.draft.age;
  $('#st-work-samples').hidden = true;
  $('#st-samples').hidden = true;
  $('#bd-samples').hidden = true;
  renderStudio();
  $('#st-status').textContent = '';
});

function renderSamples(box, samples, name) {
  box.replaceChildren(
    ...samples.map((s) => {
      const card = el('div', 'sample');
      card.append(el('p', 'sample-q', `${s.label}: “${s.text}”`));
      const row = el('div', s.before ? 'sample-pair' : 'sample-one');
      if (s.before) {
        const b = el('div', 'sample-reply old');
        b.append(el('span', 'muted small', t('Before')), el('p', '', s.before));
        row.append(b);
      }
      const n = el('div', 'sample-reply new');
      n.append(el('span', 'muted small', s.before ? t('With your changes') : name), el('p', '', s.after));
      row.append(n);
      card.append(row);
      return card;
    }),
  );
  box.hidden = false;
}
$('#st-try').addEventListener('click', async () => {
  $('#st-try').disabled = true;
  const r = await studioCall('try', { persona: studio.draft, before: studio.opened }, t('Asking her… (a few seconds per answer)'));
  $('#st-try').disabled = false;
  if (!r) return;
  renderSamples($('#st-samples'), r.samples, studio.draft.name);
  $('#st-status').textContent = studioChangedSinceOpen() ? t('Not what you wanted? Undo goes back.') : '';
});
$('#st-work-try').addEventListener('click', async () => {
  $('#st-work-try').disabled = true;
  const r = await studioCall('try', { persona: studio.draft, before: studio.opened, set: 'work' }, t('Asking her… (a few seconds per answer)'));
  $('#st-work-try').disabled = false;
  if (!r) return;
  renderSamples($('#st-work-samples'), r.samples, studio.draft.name);
  $('#st-status').textContent = '';
});

// ---------- Phase 51: start from a character (the gallery) ----------
const gal = { list: null };
async function galleryList() {
  if (!gal.list) gal.list = (await api('/gallery')).characters;
  return gal.list;
}
const IMPORTED_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude' };
const PRONOUN_WORDS = { she: 'she/her', he: 'he/him', they: 'they/them' };
/** Cards for the gallery characters. opts.onUse(entry) for "Use this"; opts.pick(id) selects instead (setup). */
async function renderGallery(box, opts) {
  let list;
  try {
    list = await galleryList();
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  box.replaceChildren(
    ...list.map((g) => {
      const card = el('div', 'gallery-card');
      card.dataset.id = g.id;
      // H4: the character's own name and pronouns, never rewritten for the current companion.
      const head = el('div', 'gallery-head');
      head.dataset.raw = '';
      head.append(el('strong', '', g.name), el('span', 'muted small', `${translateOnly(PRONOUN_WORDS[g.pronouns] ?? g.pronouns)} · ${g.age}`));
      const tags = el('div', 'gallery-tags');
      tags.dataset.raw = '';
      tags.append(...g.tags.map((x) => el('span', 'gallery-tag', translateOnly(x))));
      const line = el('p', 'gallery-line small');
      line.dataset.raw = '';
      line.hidden = true;
      const tryBtn = el('button', 'ghost small', t('Try a line'));
      tryBtn.type = 'button';
      tryBtn.addEventListener('click', async () => {
        tryBtn.disabled = true;
        line.hidden = false;
        line.textContent = t('Asking… (a few seconds)');
        try {
          const r = await api(`/gallery/${encodeURIComponent(g.id)}/try`, { method: 'POST', body: {} });
          line.textContent = `“${r.line}”`;
        } catch (err) {
          line.textContent = err.message;
        } finally {
          tryBtn.disabled = false;
        }
      });
      const use = el('button', 'small', opts.pick ? t('Pick') : t('Use this'));
      use.type = 'button';
      use.addEventListener('click', () => (opts.pick ? opts.pick(g.id, box) : opts.onUse(g)));
      const actions = el('div', 'gallery-actions');
      actions.append(tryBtn, use);
      const pitch = el('p', 'gallery-pitch', translateOnly(g.pitch));
      pitch.dataset.raw = '';
      card.append(head, pitch, tags, line, actions);
      return card;
    }),
  );
}
async function galleryUse(g) {
  if (!confirm(`${t('Start from')} ${g.name}? ${t('Her name, personality and dials change to theirs; her look, voice and memories stay. Undo changes brings her back.')}`)) return;
  const prev = structuredClone(yours.persona);
  $('#gallery-status').textContent = t('Loading…');
  try {
    const r = await api('/character/import', { method: 'POST', body: { file: g.file, look: false, voice: false } });
    await loadYours();
    // Undo changes goes back to who she was before.
    studio.opened = prev;
    studioChanged();
    setIdentity(r.persona);
    setChatTitle();
    refreshSaraStatus();
    $('#gallery-status').textContent = `${t('Now')} ${r.persona.name}. ${t('Change anything below, or Undo changes to go back.')} ${t('Her picture stays; Make a new look below changes it.')}`;
  } catch (err) {
    $('#gallery-status').textContent = err.message;
  }
}
// UX 6: the one Import button for both kinds of file lives in cards.js (Sara files go to #char-file).
// L12: a ready-made character keeps her current picture; a new look is one click away.
$('#gallery-look').addEventListener('click', () => showSettingsTab('her-look', { focus: true }));
// C7: bring your companion from Character.AI, Replika, Kindroid or Nomi (Settings → Sara → Companions).
initBring({ refresh: () => renderCompanionsPage().catch(() => {}), switchTo: (id) => switchCompanion(id) });
// Phase 57: character cards (import with a preview first, export as a card) and Settings → Other apps.
initCards({
  onImported: async (r) => {
    if (r.companion) return void (await renderCompanionsPage().catch(() => {}));
    await loadYours();
    setIdentity(r.persona);
    setChatTitle();
    refreshSaraStatus();
  },
  picture: () => state.customAvatar ?? '/sara-portrait.jpg',
  name: () => yours.persona?.name ?? 'character',
});
initOtherApps({ copyText, confirmProof });
// Phase 100: Settings → Connections → Other agents (A2A).
initAgents({
  copyText,
  openConversation: (id) => {
    if ($('#settings').open) $('#settings').close();
    void openConversation(id);
  },
});
// N2: Settings → You → Automations ("Ask Sara to change it" opens its chat with the words ready).
initAutomations({
  api,
  el,
  openSettings: (page) => void openSettings(page),
  openConversation: (id) => {
    if ($('#settings').open) $('#settings').close();
    void openConversation(id);
  },
  askSara: (text, id) => {
    if ($('#settings').open) $('#settings').close();
    void Promise.resolve(id ? openConversation(id) : undefined).then(() => {
      const box = $('#input');
      if (!box) return;
      box.value = text;
      box.focus();
      box.dispatchEvent(new Event('input'));
    });
  },
});
wireAutomationsForm();
// N3: From your inbox (the Today tile and Settings → Email and calendar → Inbox helper).
initInboxHelper({
  api,
  el,
  openSettings: (page) => void openSettings(page),
  refreshToday: () => void loadToday(true),
  toast: (msg) => {
    const s = $('#td-status');
    if (s) s.textContent = msg;
  },
});
// C4: Settings → Connections → Apps and services → Webhooks → When this happens.
initEventTriggers({
  api,
  el,
  openConversation: (id) => {
    if ($('#settings').open) $('#settings').close();
    void openConversation(id);
  },
});
// Phase 102: Settings → Connections → Apps and services → Webhooks.
initHooks({
  copyText,
  openConversation: (id) => {
    if ($('#settings').open) $('#settings').close();
    void openConversation(id);
  },
  openCard: (ref) => {
    if ($('#settings').open) $('#settings').close();
    void openCardOnBoard(0, ref);
  },
});
// Phase 104: Settings → Privacy & system → Move in and export → Move in from another agent.
initMoveIn({
  copyText,
  showSettingsTab: (page) => showSettingsTab(page),
  openConversation: (id) => {
    if ($('#settings').open) $('#settings').close();
    void openConversation(id);
  },
});
initAlexa({ copyText });
initSsh();
// C14: Settings → Connections → Apps and services → Spotify.
initSpotify(api);
mcpSignInReturn();
initPresence();
initLocalModels({ openSettings: (page) => void openSettings(page) });
initGpuHostCard({ openSettings: (page) => void openSettings(page), onQueue: () => renderJobs() });
// T212 K: Runs and approvals, Subscriptions first, the offline and My tests pages.
initRunsPlaceK({ closeSidebar, openChat: (id) => void openConversation(id) });
initPlatformPlusK({ refreshRoutes: () => renderRoutes() });
initImport();

$('#st-check').addEventListener('change', async () => {
  await api('/persona/studio/check', { method: 'PUT', body: { inCharacter: $('#st-check').value } }).catch((err) => ($('#st-status').textContent = err.message));
  loadDrift();
});
async function loadDrift() {
  const d = await api('/persona/studio/drift').catch(() => null);
  if (!d) return;
  const w = d.week;
  $('#st-drift').textContent = d.mode === 'off' ? t('Off.') : w.checks ? `${t('This week')}: ${w.average}/10 ${t('over')} ${w.checks} ${t('checked replies')}; ${w.drifted} ${t('drifted and got a nudge.')}` : t('No replies checked yet this week.');
}

// ---------- Phase 35: Relationship (you and her) ----------
function buildBond() {
  if ($('#bd-dials').childElementCount) return;
  const d = studio.defs;
  pickCards($('#bd-types'), d.relationshipTypes, studio.draft.relationship ?? 'friend', (id) => bondApply({ relationship: id }));
  dialRows($('#bd-dials'), d.traits.filter((t) => t.group === 'Together').map((t) => t.id), () => studio.draft, bondChanged);
  $('#bd-away').replaceChildren(new Option(t('Her own way'), ''), ...d.away.map((x) => new Option(x.label, x.id)));
  $('#bd-conflict').replaceChildren(new Option(t('Her own way'), ''), ...d.conflict.map((x) => new Option(x.label, x.id)));
  $('#bd-others').replaceChildren(new Option(t('Not mentioned'), ''), ...d.others.map((x) => new Option(x.label, x.id)));
  // Her initiative in intimate moments: one slider like the dials.
  const row = el('div', 'dial');
  const head = el('div', 'dial-head');
  const word = el('span', 'dial-word muted small', '');
  head.append(el('span', 'dial-label', t('Who makes the first move')), word);
  const range = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: '10', step: '1' });
  range.setAttribute('aria-label', t('Who makes the first move'));
  const ends = el('div', 'dial-ends muted small');
  ends.append(el('span', '', t('Waits for you')), el('span', '', t('Makes the first move')));
  const initWord = (v) => (v <= 3 ? t('Waits for you') : v >= 7 ? t('Makes the first move') : t('Balanced'));
  row.show = () => {
    const v = studio.draft.intimacy?.initiative ?? 5;
    range.value = String(v);
    word.textContent = initWord(v);
  };
  range.addEventListener('input', () => {
    studio.draft.intimacy = { ...studio.draft.intimacy, initiative: Number(range.value) };
    word.textContent = initWord(Number(range.value));
    bondChanged();
  });
  row.append(head, range, ends);
  const group = el('div', 'dial-group');
  group.append(row);
  $('#bd-init').append(group);
  const field = (id, key, where = 'intimacy') =>
    $(id).addEventListener('input', () => {
      const v = $(id).value;
      if (where === 'intimacy') {
        studio.draft.intimacy = { ...studio.draft.intimacy, [key]: v };
        if (!v.trim()) delete studio.draft.intimacy[key];
      } else if (v.trim()) studio.draft[key] = v;
      else delete studio.draft[key];
      bondChanged();
    });
  field('#bd-likes', 'likes');
  field('#bd-limits', 'limits');
  field('#bd-turnoffs', 'turnoffs');
  field('#bd-yours', 'yourLimits');
  field('#bd-stop', 'stopWord');
  field('#bd-note', 'relationshipNote', 'persona');
  for (const [id, key] of [['#bd-away', 'away'], ['#bd-conflict', 'conflict'], ['#bd-others', 'others']])
    $(id).addEventListener('change', () => {
      if ($(id).value) studio.draft[key] = $(id).value;
      else delete studio.draft[key];
      bondChanged();
    });
  $('#bd-slow').addEventListener('change', () => {
    if ($('#bd-slow').checked) studio.draft.slowBurn = true;
    else delete studio.draft.slowBurn;
    bondChanged();
  });
  $('#bd-level').addEventListener('change', () => {
    const v = $('#bd-level').value;
    studio.draft.intimacy = { ...studio.draft.intimacy, level: v };
    if (!v) delete studio.draft.intimacy.level;
    bondChanged();
    showIntimacyMore();
  });
}
const showIntimacyMore = () => ($('#bd-int-more').hidden = !studio.draft.intimacy?.level || studio.draft.intimacy.level === 'none');

function renderBond() {
  if (!studio.defs || !$('#bd-dials').childElementCount) return;
  const p = studio.draft;
  const d = studio.defs;
  markCard($('#bd-types'), p.relationship ?? 'friend');
  refreshDials($('#bd-dials'));
  $('#bd-init').querySelectorAll('.dial').forEach((r) => r.show());
  $('#bd-note').value = p.relationshipNote ?? '';
  $('#bd-away').value = p.away ?? '';
  $('#bd-conflict').value = p.conflict ?? '';
  $('#bd-others').value = p.others ?? '';
  $('#bd-others-row').hidden = !d.otherCompanions?.length && !p.others;
  $('#bd-slow').checked = Boolean(p.slowBurn);
  // Levels this device may choose; a level chosen elsewhere is shown, not offered.
  const opts = [new Option(t('Her own way'), ''), ...d.intimacy.map((l) => new Option(l.label, l.id))];
  const cur = p.intimacy?.level ?? '';
  if (cur && !d.intimacy.some((l) => l.id === cur)) {
    const o = new Option(t('Set in a web browser'), cur);
    o.disabled = true;
    opts.push(o);
  }
  $('#bd-level').replaceChildren(...opts);
  $('#bd-level').value = cur;
  $('#bd-likes').value = p.intimacy?.likes ?? '';
  $('#bd-limits').value = p.intimacy?.limits ?? '';
  $('#bd-turnoffs').value = p.intimacy?.turnoffs ?? '';
  $('#bd-yours').value = p.intimacy?.yourLimits ?? '';
  $('#bd-stop').value = p.intimacy?.stopWord ?? '';
  showIntimacyMore();
  bondChanged();
}
function bondChanged() {
  studioChanged();
  $('#bd-changed').textContent = $('#st-changed').textContent;
  $('#bd-undo').disabled = !studioChangedSinceOpen();
}
async function bondApply(change) {
  const r = await api('/persona/studio/apply', { method: 'POST', body: { persona: studio.draft, ...change } }).catch((err) => ($('#bd-status').textContent = err.message) && null);
  if (!r) return;
  studio.draft = r.persona;
  renderStudio();
}
$('#bd-undo').addEventListener('click', () => $('#st-undo').click());
$('#bd-try').addEventListener('click', async () => {
  $('#bd-try').disabled = true;
  $('#bd-status').textContent = t('Asking her… (a few seconds per answer)');
  try {
    const r = await api('/persona/studio/try', { method: 'POST', body: { persona: studio.draft, before: studio.opened, set: 'bond' } });
    renderSamples($('#bd-samples'), r.samples, studio.draft.name);
    $('#bd-status').textContent = studioChangedSinceOpen() ? t('Not what you wanted? Undo goes back.') : '';
  } catch (err) {
    $('#bd-status').textContent = err.message;
  } finally {
    $('#bd-try').disabled = false;
  }
});

// ---------- Phase 34: "Create your companion" (guided) ----------
const wz = { step: 1, draft: null, steps: 8, voices: [], voiceKind: '' };
async function openWizard() {
  if (!studio.defs) studio.defs = await api('/persona/studio');
  const pe = await api('/persona');
  wz.draft = structuredClone(studioDirty() ? studio.draft : pe.persona);
  wz.step = 1;
  const d = studio.defs;
  pickCards($('#wz-archetypes'), d.archetypes, wz.draft.archetype, (id) => wzApply({ archetype: id }));
  dialRows($('#wz-dials'), ['warmth', 'playful', 'teasing', 'blunt', 'fiery', 'affection'], () => wz.draft);
  pickCards($('#wz-talk'), d.talk.map((x) => ({ ...x, blurb: { texting: t('Relaxed, like texting someone close'), thoughtful: t('Fuller, warm sentences'), brief: t('A line or two, no filler') }[x.id] })), wz.draft.talk, (id) => wzApply({ talk: id }));
  dialRows($('#wz-talk-dials'), ['casual', 'talkative'], () => wz.draft);
  $('#wz-humour').replaceChildren(
    ...d.humours.map((h) => {
      const b = el('button', 'chip', h.label);
      b.type = 'button';
      b.dataset.id = h.id;
      b.setAttribute('role', 'radio');
      b.title = t(h.say ?? '');
      b.addEventListener('click', () => {
        wz.draft.humour = h.id;
        markCard($('#wz-humour'), h.id);
        $('#wz-humour-say').textContent = humourSay(h.id);
      });
      return b;
    }),
  );
  lifeInputs($('#wz-life'), () => wz.draft);
  // Only the main details in the guide; the rest are in Settings (or filled in).
  for (const l of $('#wz-life').querySelectorAll('label')) l.hidden = !['job', 'hometown', 'hobbies', 'family', 'likes'].includes(l.querySelector('input').dataset.life);
  pickCards($('#wz-rel'), d.relationshipTypes.filter((x) => x.id !== 'custom'), wz.draft.relationship ?? 'friend', (id) => wzApply({ relationship: id }));
  dialRows($('#wz-bond-dials'), ['romance', 'jealousy', 'independence'], () => wz.draft);
  await wzVoice();
  wzRender();
  $('#wizard').showModal();
}
$('#st-wizard').addEventListener('click', openWizard);

function wzRender() {
  const p = wz.draft;
  $('#wz-name').value = p.name;
  $('#wz-pronouns').value = p.pronouns ?? 'she';
  $('#wz-age').value = p.age;
  markCard($('#wz-archetypes'), p.archetype);
  markCard($('#wz-talk'), p.talk);
  markCard($('#wz-humour'), p.humour ?? 'own');
  $('#wz-humour-say').textContent = humourSay(p.humour ?? 'own');
  markCard($('#wz-rel'), p.relationship ?? 'friend');
  refreshDials($('#wz-dials'));
  refreshDials($('#wz-talk-dials'));
  refreshDials($('#wz-bond-dials'));
  refreshLife($('#wz-life'), p);
  $('#wz-look').value = p.appearance ?? '';
  $('#wz-meet-name').textContent = p.name;
  for (const s of document.querySelectorAll('#wizard [data-wz]')) s.hidden = Number(s.dataset.wz) !== wz.step;
  $('#wz-step').textContent = `${t('Step')} ${wz.step} ${t('of')} ${wz.steps}`;
  $('#wz-back').hidden = wz.step === 1;
  $('#wz-skip').hidden = wz.step === wz.steps;
  $('#wz-next').textContent = wz.step === wz.steps ? `${t('Save')} ${p.name}` : t('Next');
  $('#wz-error').textContent = '';
}
function wzTakeInputs() {
  const p = wz.draft;
  p.name = $('#wz-name').value.trim() || p.name;
  p.pronouns = $('#wz-pronouns').value;
  p.age = Number($('#wz-age').value) || p.age;
  const look = $('#wz-look').value.trim();
  if (look) p.appearance = look;
  else delete p.appearance;
}
async function wzApply(change) {
  wzTakeInputs();
  try {
    wz.draft = (await api('/persona/studio/apply', { method: 'POST', body: { persona: wz.draft, ...change } })).persona;
  } catch (err) {
    $('#wz-error').textContent = err.message;
  }
  wzRender();
}
$('#wz-surprise').addEventListener('click', async () => {
  try {
    wz.draft = (await api('/persona/studio/surprise', { method: 'POST', body: { pronouns: $('#wz-pronouns').value, relationship: wz.draft.relationship } })).persona;
    wz.step = wz.steps;
    wzRender();
    wzMeet();
  } catch (err) {
    $('#wz-error').textContent = err.message;
  }
});
$('#wz-fill').addEventListener('click', async () => {
  wzTakeInputs();
  $('#wz-life-status').textContent = t('Writing the rest of her life… (up to a minute)');
  try {
    const r = await api('/persona/studio/fill', { method: 'POST', body: { persona: wz.draft, write: true } });
    wz.draft = r.persona;
    $('#wz-life-status').textContent = t('Filled in. The rest of her details are in Settings later.');
  } catch (err) {
    $('#wz-life-status').textContent = err.message;
  }
  wzRender();
});
$('#wz-unique').addEventListener('click', async () => {
  wzTakeInputs();
  try {
    wz.draft = (await api('/persona/studio/unique', { method: 'POST', body: { persona: wz.draft } })).persona;
    $('#wz-life-status').textContent = t('Added details of her own and nudged a few dials.');
  } catch (err) {
    $('#wz-life-status').textContent = err.message;
  }
  wzRender();
});

async function wzVoice() {
  const v = await api('/voice').catch(() => null);
  wz.voiceKind = '';
  $('#wz-voice-row').hidden = true;
  if (!v) return;
  const tts = v.settings.tts;
  const names = { off: 'off', local: 'the on-server voice', openai: 'a speech API voice', elevenlabs: 'ElevenLabs', xai: 'Grok voice' };
  $('#wz-voice-now').textContent = tts === 'off' ? t('Her voice is off. You can turn it on in Settings → Voice.') : `${t('She speaks with')} ${t(names[tts] ?? tts)}.`;
  let list = [];
  if (tts === 'local') list = v.voices.map((x) => ({ id: x.id, label: x.label }));
  if (tts === 'xai') list = ((await api('/voice/xai-voices').catch(() => ({ voices: [] }))).voices ?? []).map((x) => ({ id: x.id ?? x.voice_id ?? x, label: x.name ?? x.id ?? String(x) }));
  if (list.length) {
    wz.voiceKind = tts;
    $('#wz-voice').replaceChildren(...list.map((x) => new Option(x.label, x.id)));
    $('#wz-voice').value = tts === 'local' ? v.settings.localVoice : v.settings.xai?.voiceId;
    wz.voiceStart = $('#wz-voice').value;
    $('#wz-voice-row').hidden = false;
  }
  $('#wz-voice-note').textContent = tts === 'off' ? '' : t('Press Listen to hear her. More voice choices are in Settings → Voice.');
}
$('#wz-listen').addEventListener('click', async () => {
  const name = $('#wz-name').value.trim() || wz.draft.name;
  const res = await fetch('/api/voice/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t("Hi, I'm {name}. This is how I'd sound.", { name }), voice: $('#wz-voice').value }) });
  if (!res.ok) return void ($('#wz-voice-note').textContent = serverText(await res.json().catch(() => ({})), t("Couldn't play that voice.")));
  const audio = new Audio(URL.createObjectURL(await res.blob()));
  audio.play().catch(() => {});
});

async function wzMeet() {
  $('#wz-samples').replaceChildren();
  $('#wz-status').textContent = t('Asking her… (a few seconds per answer)');
  try {
    const r = await api('/persona/studio/try', { method: 'POST', body: { persona: wz.draft } });
    renderSamples($('#wz-samples'), r.samples.map((s) => ({ ...s, before: undefined })), wz.draft.name);
    $('#wz-status').textContent = '';
  } catch (err) {
    $('#wz-status').textContent = err.message;
  }
}

async function wzSave() {
  wzTakeInputs();
  try {
    const saved = await api('/persona', { method: 'PUT', body: wz.draft });
    if (wz.voiceKind && $('#wz-voice').value && $('#wz-voice').value !== wz.voiceStart) {
      const body = wz.voiceKind === 'local' ? { localVoice: $('#wz-voice').value } : { xai: { voiceId: $('#wz-voice').value } };
      await api('/voice', { method: 'PUT', body }).catch(() => {});
    }
    yours.persona = saved.persona;
    studio.draft = structuredClone(saved.persona);
    studio.opened = structuredClone(saved.persona);
    setIdentity(saved.persona);
    $('#wizard').close();
    if ($('#settings').open) await loadYours();
    $('#st-status').textContent = `${t('Saved')}. ${saved.persona.name} ${t('is ready.')}`;
  } catch (err) {
    $('#wz-error').textContent = err.message;
  }
}
$('#wz-next').addEventListener('click', async () => {
  wzTakeInputs();
  if (wz.step === 1 && (!wz.draft.name || !(wz.draft.age >= 18))) return void ($('#wz-error').textContent = t('She needs a name, and must be 18 or older.'));
  if (wz.step === wz.steps) return wzSave();
  wz.step++;
  wzRender();
  if (wz.step === wz.steps) wzMeet();
});
$('#wz-skip').addEventListener('click', () => {
  wzTakeInputs();
  wz.step++;
  wzRender();
  if (wz.step === wz.steps) wzMeet();
});
$('#wz-back').addEventListener('click', () => {
  wzTakeInputs();
  wz.step = Math.max(1, wz.step - 1);
  wzRender();
});

// Look
async function refreshLook(opts) {
  const l = await api('/look');
  $('#look-reset').hidden = !l.custom;
  // Looks made before newer animation frames existed: offer to add just those.
  $('#look-complete').hidden = !l.custom || !l.missing || l.status.state === 'building';
  $('#look-complete').title = t('New pictures for smoother talking: {n}', { n: l.missing });
  $('#look-upload-row').hidden = !l.uploaded || l.status.state === 'building';
  const st = l.status;
  const busy = st.state === 'drafting' || st.state === 'building';
  $('#look-draft').disabled = busy;
  $('#look-use').disabled = busy;
  $('#look-from-upload').disabled = busy;
  if (st.state === 'drafting') $('#look-status').textContent = t('Painting… (about 10 seconds)');
  else if (st.state === 'building') $('#look-status').textContent = t('Making expressions and animation: {step} of {total} pictures…', { step: st.step, total: st.total });
  else if (st.state === 'failed') $('#look-status').textContent = st.error ?? t('Something went wrong.');
  else if (st.state === 'done') $('#look-status').textContent = t('New look ready.');
  else if (l.hasDraft) $('#look-status').textContent = t('Here is a first picture. Use it, or try again for a different one.');
  else if (l.custom && l.missing && l.noFrames) $('#look-status').textContent = t("This look won't blink or talk: {engine} can't make the extra frames. Grok Imagine can.", { engine: l.noFrames });
  else $('#look-status').textContent = l.custom ? t('Using your custom look.') : t('Using the default look.');
  renderLookNow(l, busy);
  // 3.52 P5: her moving pictures (the job's real state, read again every time the page opens or her look changes).
  void herAlive.load({ open: opts?.opening === true });
  if (l.hasDraft && st.state !== 'building') {
    $('#look-draft-img').src = `/api/look/draft.jpg?v=${Date.now()}`;
    $('#look-draft-box').hidden = false;
  } else if (!l.hasDraft) $('#look-draft-box').hidden = true;
  clearTimeout(yours.lookTimer);
  if (busy) yours.lookTimer = setTimeout(refreshLook, 2000);
  // Also when the page only sees it finished (it was closed or busy while the pictures were made).
  if (st.state === 'done' && yours.lastLookState !== 'done') lookChanged();
  yours.lastLookState = st.state;
  $('#look-fix-row').hidden = $('#look-complete').hidden && $('#look-reset').hidden;
  renderLookExtras(l);
  renderLookEngine(l);
  renderDefaultLook(l);
}

// C15: the engine for her outfits, moods and changes, in plain words about cost and where it runs.
function renderLookEngine(l) {
  const e = l.engine;
  $('#look-engine-row').hidden = !e;
  if (!e) return;
  const sel = $('#look-engine');
  if (document.activeElement !== sel) sel.value = e.id;
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  const words = {
    grok: t('Grok Imagine: runs on xAI, on your Grok subscription or an xAI key.'),
    openai: e.ready.openai
      ? t('OpenAI images: runs on OpenAI with your OpenAI API key, paid per picture: about {usd} a picture, about {set} for a whole new set. It stops at the monthly limit for her look (Usage and costs) and never runs on its own.', { usd: money(e.perPicture), set: money(e.wholeSet) })
      : t("OpenAI images needs an OpenAI API key (Settings → Models). A ChatGPT sign-in can't make pictures."),
    comfyui: t('ComfyUI on your PC: free and private, made on your own graphics card. Your PC must be on with ComfyUI running. The workflow for her look is new: check it once with Check my PC.'),
  };
  $('#look-engine-words').textContent = words[e.id] ?? '';
  $('#look-engine-check').hidden = e.id !== 'comfyui';
}
$('#look-engine').addEventListener('change', async () => {
  try {
    renderLookEngine(await api('/look/engine', { method: 'PUT', body: { engine: $('#look-engine').value } }));
    $('#look-status').textContent = t('Saved.');
  } catch (err) {
    $('#look-status').textContent = err.message;
    refreshLook();
  }
});
$('#look-engine-check').addEventListener('click', async () => {
  $('#look-engine-words').textContent = t('Asking your PC…');
  try {
    const r = await api('/look/engine/check');
    const ready = r.insteadOf
      ? t('ComfyUI on your PC is ready for her look. {want} is not installed, so it uses {model}.', { want: r.insteadOf, model: r.model })
      : r.model
        ? t('ComfyUI on your PC is ready for her look, with {model}.', { model: r.model })
        : t('ComfyUI on your PC is ready for her look.');
    $('#look-engine-words').textContent = r.ok ? ready : r.message;
  } catch (err) {
    $('#look-engine-words').textContent = err.message;
  }
});
// C15: a look change the server asks about first (an uploaded photo going to another engine, or a whole
// set on a paid engine with its price): asked here, then sent again with the answer.
async function lookPost(path, body) {
  return api(path, { method: 'POST', body }).catch((err) => lookAgain(err, path, body));
}
async function lookAgain(err, path, body) {
  const ask = err.data?.needsUploadOk ? 'consent' : err.data?.needsCost ? 'confirm' : null;
  if (!ask || body[ask] === true || !confirm(err.message)) throw err;
  return lookPost(path, { ...body, [ask]: true });
}

// T65: her look now (portrait, the style and place it was made with, whether it moves), the style picker
// set from it, and a whole rebuild from the current portrait.
function renderLookNow(l, busy) {
  const w = (l.custom && l.wearing) || {};
  $('#look-now-img').src = `/sara-portrait.jpg${state.lookVersion ? `?v=${state.lookVersion}` : ''}`;
  const styleSel = $('#look-style');
  const styleOpt = w.style ? styleSel.querySelector(`option[value="${CSS.escape(w.style)}"]`) : null;
  if (styleOpt && !yours.lookStyleTouched) styleSel.value = w.style;
  const place = (l.places ?? []).find((p) => p.id === w.place);
  const keep = $('#look-place').querySelector('option[value=""]');
  if (keep) keep.textContent = place ? t('Keep the same place ({place})', { place: place.label }) : t('Keep the same place');
  const made = [styleOpt ? t('Style: {style}', { style: styleOpt.textContent }) : '', place || w.place ? t('Place: {place}', { place: place?.label ?? w.place }) : ''].filter(Boolean);
  $('#look-now-made').textContent = made.join(' · ');
  $('#look-now-made').hidden = !made.length;
  $('#look-now-moves').textContent = !l.custom || !l.missing ? t('Moves: blinks, moods and talking') : l.noFrames ? t("This look won't blink or talk: {engine} can't make the extra frames. Grok Imagine can.", { engine: l.noFrames }) : l.missing === 1 ? t('Missing 1 picture for blinking, moods and talking.') : t('Missing {n} pictures for blinking, moods and talking.', { n: l.missing });
  $('#look-rebuild').hidden = !l.custom || busy;
  if (!l.custom || busy) $('#look-rebuild-ask').hidden = true;
}
// 3.52 P5: the card "Her moving pictures" under her look now (web/alive-card.js).
const herAlive = aliveCard({ $, api, visible: () => !$('[data-page="her-look"]')?.hidden, deviceSetting: () => faceBroker.setting?.() ?? 'on' });
herAlive.wire();
$('#look-style').addEventListener('change', () => (yours.lookStyleTouched = true));
$('#look-rebuild').addEventListener('click', () => {
  const l = yours.look;
  if (l?.noFrames) return ($('#look-status').textContent = t("This look won't blink or talk: {engine} can't make the extra frames. Grok Imagine can.", { engine: l.noFrames }));
  $('#look-rebuild-count').textContent = t('This makes {n} picture edits on your picture engine, each paid per use. Rebuild every mood, blink and mouth picture from her current portrait?', { n: l?.rebuildCount ?? 35 });
  $('#look-rebuild-go').textContent = t('Rebuild {n} pictures', { n: l?.rebuildCount ?? 35 });
  $('#look-rebuild-ask').hidden = false;
});
$('#look-rebuild-cancel').addEventListener('click', () => ($('#look-rebuild-ask').hidden = true));
$('#look-rebuild-go').addEventListener('click', async () => {
  $('#look-rebuild-ask').hidden = true;
  try {
    await api('/look/rebuild', { method: 'POST', body: { confirm: true } }).catch((err) => lookAgain(err, '/look/rebuild', { confirm: true }));
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});

// Phase 21: outfits and saved looks. Phase 36: places, one change at a time, face lock, the closet
// with scenarios, and dressing automatically.
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function renderLookExtras(l) {
  yours.look = l;
  const sel = $('#look-outfit');
  if (!sel.options.length) {
    for (const o of l.outfits ?? []) sel.append(new Option(o.label, o.id));
    sel.append(new Option(t('Something else…'), 'own'));
    for (const p of l.places ?? []) $('#look-place').append(new Option(p.label, p.id));
    for (const p of l.parts ?? []) $('#look-part').append(new Option(p.label, p.id));
    fillPartValues();
  }
  const busy = l.status.state === 'drafting' || l.status.state === 'building';
  for (const id of ['#look-outfit-go', '#look-tweak-go']) $(id).disabled = busy;
  $('#look-face-lock').checked = l.faceLock;
  $('#look-save-row').hidden = !l.custom || busy;
  const cur = (l.saved ?? []).find((x) => x.id === l.current);
  $('#look-save').textContent = cur ? t('Rename') : t('Save this look');
  if (cur && document.activeElement !== $('#look-save-name')) $('#look-save-name').value = cur.name;
  $('#look-saved-none').hidden = Boolean(l.saved?.length);
  const scen = new Map((l.scenarios ?? []).map((s) => [s.id, s]));
  $('#look-saved').replaceChildren(
    ...(l.saved ?? []).map((x, n) => {
      const card = el('div', `look-card${x.id === l.current ? ' current' : ''}`);
      const img = document.createElement('img');
      img.src = `/api/look/saved/${x.id}.jpg`;
      img.alt = x.name;
      img.loading = 'lazy';
      img.className = 'zoomable';
      img.title = t('See it large');
      img.addEventListener('click', () => openLightbox(closetPictures(l), n));
      const name = el('span', 'look-name', x.name);
      const chips = el('div', 'look-chips');
      for (const id of x.scenarios ?? []) {
        const s = scen.get(id);
        if (s) chips.append(el('span', 'chip', `${s.emoji} ${s.label}`));
      }
      if (x.adult) chips.append(el('span', 'chip adult', '18+'));
      const row = el('div', 'look-card-actions');
      if (x.id === l.current) row.append(el('span', 'muted small', t('Wearing now')));
      else {
        const use = el('button', 'small', t('Wear'));
        use.type = 'button';
        use.disabled = busy;
        use.addEventListener('click', async () => {
          try {
            await api(`/look/saved/${x.id}/use`, { method: 'POST', body: {} });
            lookChanged();
          } catch (err) {
            $('#look-status').textContent = err.message;
          }
          refreshLook();
        });
        row.append(use);
      }
      const tag = el('button', 'ghost small', t('For…'));
      tag.type = 'button';
      tag.title = t('Which scenarios this look is for');
      tag.addEventListener('click', () => editLookScenarios(card, x, l));
      const del = el('button', 'look-del', '✕');
      del.type = 'button';
      del.title = t('Delete this saved look');
      del.setAttribute('aria-label', t(`Delete the saved look "${x.name}"`));
      del.addEventListener('click', async () => {
        if (!confirm(t(`Delete the saved look "${x.name}"?`))) return;
        await api(`/look/saved/${x.id}`, { method: 'DELETE' }).catch((err) => ($('#look-status').textContent = err.message));
        refreshLook();
      });
      row.append(tag);
      card.append(img, del, name, chips, row);
      return card;
    }),
  );
  renderWardrobe(l);
}

/** The pictures for the large view: her current look's expressions, then every closet look. */
function closetPictures(l) {
  return (l.saved ?? []).map((x) => ({ src: `/api/look/saved/${x.id}.jpg`, label: x.name }));
}
const EXPRESSION_LABELS = { default: 'Usual', happy: 'Happy', caring: 'Caring', sleepy: 'Sleepy', hurt: 'Hurt', playful: 'Playful' };
async function herPictures() {
  const v = state.lookVersion ? `?v=${state.lookVersion}` : '';
  const list = state.customAvatar
    ? [{ src: state.customAvatar, label: t('Her picture') }]
    : Object.entries(EXPRESSION_LABELS).map(([x, label]) => ({ src: `${x === 'default' ? '/sara-portrait.jpg' : `/sara/portrait-${x}.jpg`}${v}`, label: t(label) }));
  const l = await api('/look').catch(() => null);
  const cur = l?.saved?.find((x) => x.id === l.current);
  return [...list, ...(l?.saved ?? []).filter((x) => x.id !== cur?.id).map((x) => ({ src: `/api/look/saved/${x.id}.jpg`, label: x.name }))];
}
async function openHerPictures() {
  const list = await herPictures();
  const x = state.expression && state.expression !== 'default' ? Object.keys(EXPRESSION_LABELS).indexOf(state.expression) : 0;
  openLightbox(list, Math.max(0, x));
}

function editLookScenarios(card, x, l) {
  card.querySelector('.look-edit')?.remove();
  const box = el('div', 'look-edit');
  const picks = el('div', 'day-picks');
  for (const s of l.scenarios ?? []) {
    const lab = document.createElement('label');
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: s.id, checked: (x.scenarios ?? []).includes(s.id) });
    lab.title = s.when;
    lab.append(cb, ` ${s.emoji} ${s.label}`);
    picks.append(lab);
  }
  const wear = Object.assign(document.createElement('input'), { maxLength: 300, value: x.wear ?? '', placeholder: t('What she wears in it (she knows)') });
  const ok = el('button', 'small', t('Done'));
  ok.type = 'button';
  ok.addEventListener('click', async () => {
    const scenarios = [...picks.querySelectorAll('input:checked')].map((c) => c.value);
    try {
      await api(`/look/saved/${x.id}/meta`, { method: 'PUT', body: { scenarios, wear: wear.value } });
      $('#look-status').textContent = t('Saved.');
    } catch (err) {
      $('#look-status').textContent = err.message;
    }
    refreshLook();
  });
  box.append(el('div', 'muted small', t('Wear this look for:')), picks, wear, ok);
  card.append(box);
}

function fillPartValues() {
  const part = (yours.look?.parts ?? []).find((p) => p.id === $('#look-part').value);
  const labels = { illustrated: 'Illustrated', photo: 'Photo-realistic', anime: 'Anime', '3d': '3D animated' };
  $('#look-part-value').replaceChildren(...(part?.options ?? []).map((o) => new Option(part.id === 'style' ? (labels[o] ?? o) : o, o)), new Option(t('Something else…'), 'own'));
  $('#look-part-own-row').hidden = $('#look-part-value').value !== 'own';
}
$('#look-part').addEventListener('change', fillPartValues);
$('#look-part-value').addEventListener('change', () => ($('#look-part-own-row').hidden = $('#look-part-value').value !== 'own'));
$('#look-tweak-go').addEventListener('click', async () => {
  const own = $('#look-part-value').value === 'own';
  const value = own ? $('#look-part-own').value.trim() : $('#look-part-value').value;
  if (!value) return ($('#look-status').textContent = t('Say how to change it first.'));
  try {
    await lookPost('/look/tweak', { part: $('#look-part').value, value });
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});
$('#look-face-lock').addEventListener('change', async () => {
  await api('/look/face-lock', { method: 'PUT', body: { on: $('#look-face-lock').checked } }).catch((err) => ($('#look-status').textContent = err.message));
  $('#look-status').textContent = t('Saved.');
});

// Dress automatically.
function renderWardrobe(l) {
  const w = l.wardrobe;
  if (!w) return;
  const scen = new Map((l.scenarios ?? []).map((s) => [s.id, s]));
  $('#wd-auto').checked = w.auto;
  if (document.activeElement !== $('#wd-start')) $('#wd-start').value = w.workStart;
  if (document.activeElement !== $('#wd-end')) $('#wd-end').value = w.workEnd;
  if (!$('#wd-days').childElementCount)
    $('#wd-days').append(
      ...DAY_NAMES.map((d, i) => {
        const lab = document.createElement('label');
        const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: String(i) });
        cb.addEventListener('change', () => saveWardrobe({ workDays: [...$('#wd-days').querySelectorAll('input:checked')].map((c) => Number(c.value)) }));
        lab.append(cb, ` ${t(d)}`);
        return lab;
      }),
    );
  for (const cb of $('#wd-days').querySelectorAll('input')) cb.checked = w.workDays.includes(Number(cb.value));
  const now = l.active?.[0] ? scen.get(l.active[0]) : null;
  const tagged = (l.saved ?? []).some((x) => x.scenarios?.length);
  $('#wd-now').textContent = !tagged
    ? t('Tag closet looks with scenarios (For…) so she knows what to wear when.')
    : `${t('Right now')}: ${now ? `${now.emoji} ${now.label}` : t('At home')}${w.manual ? ` (${t('picked, until')} ${new Date(w.manual.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}${l.pick ? ` → ${l.pick.name}` : ` → ${t('no look tagged for it; she keeps what she has on')}`}.`;
  const pick = $('#wd-pick');
  const keep = pick.value;
  pick.replaceChildren(...(l.scenarios ?? []).map((s) => new Option(`${s.emoji} ${s.label}`, s.id)));
  if (keep) pick.value = keep;
  $('#wd-pick-clear').hidden = !w.manual;
  $('#wd-own').replaceChildren(
    ...w.custom.map((c, i) => {
      const row = el('div', 'wd-own-row');
      row.append(el('span', '', `⭐ ${c.label}${c.from ? ` (${c.from} – ${c.to})` : ''}`));
      const del = el('button', 'ghost small', '✕');
      del.type = 'button';
      del.title = t('Remove');
      del.addEventListener('click', () => saveWardrobe({ custom: w.custom.filter((_, n) => n !== i) }));
      row.append(del);
      return row;
    }),
  );
}
async function saveWardrobe(patch) {
  try {
    const l = await api('/look/wardrobe', { method: 'PUT', body: patch });
    $('#wd-status').textContent = t('Saved.');
    renderLookExtras(l);
    if (l.current !== yours.look?.current) lookChanged();
  } catch (err) {
    $('#wd-status').textContent = err.message;
  }
}
$('#wd-auto').addEventListener('change', () => saveWardrobe({ auto: $('#wd-auto').checked }));
$('#wd-start').addEventListener('change', () => saveWardrobe({ workStart: $('#wd-start').value }));
$('#wd-end').addEventListener('change', () => saveWardrobe({ workEnd: $('#wd-end').value }));
$('#wd-own-add').addEventListener('click', () => {
  const label = $('#wd-own-name').value.trim();
  if (!label) return ($('#wd-status').textContent = t('Give it a name first.'));
  const from = $('#wd-own-from').value.trim();
  const to = $('#wd-own-to').value.trim();
  saveWardrobe({ custom: [...(yours.look?.wardrobe?.custom ?? []), { label, ...(from || to ? { from, to } : {}) }] }).then(() => {
    for (const id of ['#wd-own-name', '#wd-own-from', '#wd-own-to']) $(id).value = '';
  });
});
$('#wd-pick-go').addEventListener('click', async () => {
  try {
    const l = await api('/look/wardrobe/now', { method: 'POST', body: { scenario: $('#wd-pick').value, hours: Number($('#wd-hours').value) } });
    renderLookExtras(l);
    lookChanged();
    $('#wd-status').textContent = l.pick ? t('Changed.') : t('No look is tagged for that yet: use For… on a closet look.');
  } catch (err) {
    $('#wd-status').textContent = err.message;
  }
});
$('#wd-pick-clear').addEventListener('click', async () => {
  const l = await api('/look/wardrobe/now', { method: 'DELETE' }).catch((err) => ($('#wd-status').textContent = err.message) && null);
  if (l) {
    renderLookExtras(l);
    lookChanged();
  }
});
$('#look-outfit').addEventListener('change', () => ($('#look-outfit-own-row').hidden = $('#look-outfit').value !== 'own'));
$('#look-outfit-go').addEventListener('click', async () => {
  const own = $('#look-outfit').value === 'own';
  const outfit = own ? $('#look-outfit-own').value.trim() : $('#look-outfit').value;
  if (!outfit) return ($('#look-status').textContent = t('Describe the outfit first.'));
  try {
    await lookPost('/look/outfit', { outfit, place: $('#look-place').value });
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});
$('#look-save').addEventListener('click', async () => {
  try {
    await api('/look/saved', { method: 'POST', body: { name: $('#look-save-name').value } });
    $('#look-status').textContent = t('Saved.');
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});

// ---------- Phase 51: bring your history (ChatGPT / Claude export) ----------
const hist = { preview: null };
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '?');
function renderHistStatus(st) {
  if (!st) return;
  const busy = st.state === 'importing' || st.state === 'learning' || st.state === 'paused';
  $('#hist-progress').hidden = !busy;
  if (busy) {
    const importing = st.state === 'importing';
    $('#hist-bar').max = Math.max(1, importing ? st.total : st.learnTotal);
    $('#hist-bar').value = importing ? st.imported + st.skippedExisting : st.learned + st.failed;
    $('#hist-status').textContent = importing
      ? `${t('Bringing in conversations…')} ${st.imported + st.skippedExisting} / ${st.total}`
      : `${st.state === 'paused' ? t('Paused.') : t('Learning from them in the background…')} ${st.learned} / ${st.learnTotal} ${t('conversations')}, ${st.notes} ${t('notes so far.')}${st.message && st.state === 'paused' ? ` ${st.message}` : ''}`;
    $('#hist-pause').hidden = st.state !== 'learning';
    $('#hist-resume').hidden = st.state !== 'paused';
    $('#hist-stop').hidden = importing;
  }
  const on = st.onServer;
  const parts = Object.entries(on.bySource).map(([name, n]) => `${n} ${t('from')} ${name}`);
  $('#hist-onserver').textContent = on.conversations ? `${t('Imported history on this server:')} ${parts.join(', ')} (${on.notes} ${t('notes learned from them')}).` : '';
  $('#hist-remove').hidden = !on.conversations;
  $('#hist-learn-rest').hidden = !on.conversations || busy;
  if (st.message && !busy) $('#hist-msg').textContent = st.message;
}
function showHistPreview(data) {
  hist.preview = data;
  $('#hist-summary').textContent = `${data.name}: ${data.conversations} ${t('conversations')}, ${data.messages} ${t('messages')} (${data.yourMessages} ${t('from you')}), ${fmtDay(data.from)} – ${fmtDay(data.to)}.${data.already ? ` ${data.already} ${t('are already here and will be skipped.')}` : ''}${data.grown ? ` ${t('{n} already here have new messages, which will be added.', { n: data.grown })}` : ''}`;
  $('#hist-titles').replaceChildren(...data.sampleTitles.map((x) => el('li', '', x)));
  const k = data.skipped;
  const left = [k.system && `${k.system} ${t('system prompts or custom instructions')}`, k.tool && `${k.tool} ${t('tool, browsing or code-runner steps')}`, k.hidden && `${k.hidden} ${t('hidden or empty messages')}`, k.images && `${k.images} ${t('pictures (noted, not imported)')}`, k.attachments && `${k.attachments} ${t('attached files (noted, not imported)')}`, k.emptyConversations && `${k.emptyConversations} ${t('conversations with nothing from you')}`].filter(Boolean);
  // T145: sessions found on this computer: the oldest files are left out past 500 MB.
  if (data.filesLeft) left.push(`${data.filesLeft} ${t('older session files (one read stays under 500 MB)')}`);
  $('#hist-skipped').textContent = left.length ? `${t('Left out:')} ${left.join('; ')}.` : '';
  $('#hist-go').textContent = data.conversations - data.already > 0 ? `${t('Import')} ${data.conversations - data.already} ${t('conversations')}` : t('Nothing new to import');
  $('#hist-go').disabled = data.conversations - data.already <= 0;
  $('#hist-preview').hidden = false;
  $('#hist-msg').textContent = ['claudecode', 'codex', 'cursor'].includes(data.source) ? t('Nothing is imported until you press Import. The sessions come in as coding chats in their projects, with their dates.') : t("Nothing is imported until you press Import. The conversations come in archived, with their dates.");
}
async function loadHistory() {
  renderHistStatus(await api('/history-import').catch(() => null));
  renderHistFound(await api('/history-import/found').catch(() => null));
}
// T145: Claude Code, Codex and Cursor sessions on this computer, looked for only while the switch is on.
function renderHistFound(st) {
  if (!st) return;
  $('#hist-find-on').checked = st.on;
  const ul = $('#hist-found');
  ul.hidden = !st.on;
  if (!st.on) return void ul.replaceChildren();
  if (!st.found.length) return void ul.replaceChildren(el('li', 'muted', t('No Claude Code, Codex or Cursor sessions on this computer.')));
  ul.replaceChildren(
    ...st.found.map((f) => {
      const li = el('li', 'hist-found-row');
      const go = el('button', 'ghost small', t('Bring in'));
      go.type = 'button';
      go.addEventListener('click', async () => {
        go.disabled = true;
        $('#hist-preview').hidden = true;
        $('#hist-msg').textContent = `${t('Reading')} ${f.name}…`;
        try {
          showHistPreview(await api(`/history-import/found/${f.kind}/preview`, { method: 'POST', body: {} }));
        } catch (err) {
          $('#hist-msg').textContent = err.message;
        } finally {
          go.disabled = false;
        }
      });
      li.append(el('span', '', `${f.sessions === 1 ? t('{name}: 1 session found', { name: f.name }) : t('{name}: {n} sessions found', { name: f.name, n: f.sessions })} `), el('code', 'muted', f.where.join(', ')), document.createTextNode(' '), go);
      return li;
    }),
  );
}
$('#hist-find-on').addEventListener('change', async () => {
  const on = $('#hist-find-on').checked;
  try {
    renderHistFound(await api('/history-import/found', { method: 'PUT', body: { on } }));
  } catch (err) {
    $('#hist-find-on').checked = !on;
    $('#hist-msg').textContent = err.message;
  }
});
$('#hist-file').addEventListener('change', async () => {
  const f = $('#hist-file').files[0];
  $('#hist-file').value = '';
  if (!f) return;
  $('#hist-preview').hidden = true;
  $('#hist-msg').textContent = `${t('Reading')} ${f.name}… ${t('(a big export takes a minute)')}`;
  try {
    const res = await fetch('/api/history-import/preview', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(serverText(data, `HTTP ${res.status}`));
    showHistPreview(data);
  } catch (err) {
    $('#hist-msg').textContent = err.message;
  }
});
$('#hist-cancel-preview').addEventListener('click', () => {
  hist.preview = null;
  $('#hist-preview').hidden = true;
  $('#hist-msg').textContent = '';
});
$('#hist-go').addEventListener('click', async () => {
  if (!hist.preview) return;
  $('#hist-go').disabled = true;
  $('#hist-msg').textContent = '';
  try {
    const st = await api('/history-import/run', { method: 'POST', body: { id: hist.preview.id, options: { learn: $('#hist-learn').checked, oldestFirst: $('#hist-oldest').checked } } });
    hist.preview = null;
    $('#hist-preview').hidden = true;
    renderHistStatus(st);
    if (st.message) $('#hist-msg').textContent = st.message;
    void loadConversations();
  } catch (err) {
    $('#hist-msg').textContent = err.message;
  } finally {
    $('#hist-go').disabled = false;
  }
});
for (const [id, path] of [['#hist-pause', 'pause'], ['#hist-resume', 'resume'], ['#hist-stop', 'cancel'], ['#hist-learn-rest', 'learn']])
  $(id).addEventListener('click', async () => {
    try {
      renderHistStatus(await api(`/history-import/${path}`, { method: 'POST', body: {} }));
    } catch (err) {
      $('#hist-msg').textContent = err.message;
    }
  });
$('#hist-remove').addEventListener('click', async () => {
  if (!confirm(t('Remove every imported conversation and everything she learned from them? Your own conversations and notes stay.'))) return;
  try {
    const r = await api('/history-import', { method: 'DELETE' });
    renderHistStatus(r.status);
    $('#hist-msg').textContent = `${t('Removed')} ${r.conversations} ${t('imported conversations and')} ${r.notes} ${t('notes learned from them.')}`;
    void loadConversations();
  } catch (err) {
    $('#hist-msg').textContent = err.message;
  }
});

// Phase 21: character file.
let charFile = null;
$('#char-import').addEventListener('click', () => $('#char-file').click());
$('#char-file').addEventListener('change', async () => {
  const f = $('#char-file').files[0];
  $('#char-file').value = '';
  if (!f) return;
  $('#char-status').textContent = '';
  try {
    charFile = JSON.parse(await f.text());
    if (charFile?.format !== 'sara-character') throw new Error(t("This isn't a {brand} character file."));
    const p = charFile.persona ?? {};
    $('#char-import-who').textContent = `${p.name ?? '?'}${p.age ? `, ${p.age}` : ''}: ${p.summary ?? ''}`;
    $('#char-look').parentElement.hidden = !charFile.look;
    $('#char-voice').parentElement.hidden = !charFile.voice;
    $('#char-import-box').hidden = false;
  } catch (err) {
    charFile = null;
    $('#char-status').textContent = err instanceof SyntaxError ? t("This isn't a {brand} character file.") : err.message;
  }
});
$('#char-import-cancel').addEventListener('click', () => {
  charFile = null;
  $('#char-import-box').hidden = true;
});
$('#char-import-go').addEventListener('click', async () => {
  if (!charFile) return;
  $('#char-import-go').disabled = true;
  $('#char-status').textContent = t('Loading…');
  try {
    const r = await api('/character/import', { method: 'POST', body: { file: charFile, look: $('#char-look').checked, voice: $('#char-voice').checked } });
    $('#char-status').textContent = `${t('Loaded {name}.', { name: r.persona.name })}${r.look ? ` ${t('New look in place.')}` : ''}${r.voice ? ` ${t('Voice set.')}` : ''}`;
    $('#char-import-box').hidden = true;
    charFile = null;
    if (r.look) lookChanged();
    await loadYours();
    refreshSaraStatus();
  } catch (err) {
    $('#char-status').textContent = err.message;
  } finally {
    $('#char-import-go').disabled = false;
  }
});

// Built-in looks: the picker, and renames that change the pronouns (web/default-look.js).
initDefaultLook({ api, onChange: () => lookChanged() });
function lookChanged() {
  const v = Date.now();
  state.lookVersion = v;
  $('#my-face').src = `/sara-portrait.jpg?v=${v}`;
  $('#look-now-img').src = `/sara-portrait.jpg?v=${v}`;
  for (const img of document.querySelectorAll('img.avatar')) img.src = `/sara-avatar.jpg?v=${v}`;
  setLookVersion(v);
  // 3.52 Alive look: her videos follow the new look (400 ms crossfade), and so do the tab and home-screen icons.
  void faceBroker.refresh().then((m) => setIconTag(m?.iconTag ?? v), () => setIconTag(v));
  refreshSaraStatus();
  // T65: whether she has a look of her own (companions list) changes with it: reload it and draw her face
  // again everywhere, so a first look shows without a reload (not the orb).
  void loadCompanions().then(() => state.lastFace && setFace(state.lastFace), () => undefined);
}

$('#look-draft').addEventListener('click', async () => {
  const appearance = $('#look-desc').value.trim();
  if (!appearance) return ($('#look-status').textContent = t('Describe the look first.'));
  try {
    await api('/look/draft', { method: 'POST', body: { appearance, style: $('#look-style').value } });
    // Remember the description for pictures she takes later.
    if (yours.persona && appearance !== yours.persona.appearance) {
      const saved = await api('/persona', { method: 'PUT', body: { ...yours.persona, appearance } });
      yours.persona = saved.persona;
    }
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});
$('#look-again').addEventListener('click', () => $('#look-draft').click());
$('#look-complete').addEventListener('click', async () => {
  // T65: an engine that can't edit pictures can't add frames: say so instead of failing.
  if (yours.look?.noFrames) return ($('#look-status').textContent = t("This look won't blink or talk: {engine} can't make the extra frames. Grok Imagine can.", { engine: yours.look.noFrames }));
  try {
    await lookPost('/look/complete', {});
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});
$('#look-use').addEventListener('click', async () => {
  try {
    await lookPost('/look/build', { from: 'draft' });
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  $('#look-draft-box').hidden = true;
  refreshLook();
});
$('#look-from-upload').addEventListener('click', async () => {
  try {
    await lookPost('/look/build', { from: 'upload', consent: $('#look-consent').checked });
  } catch (err) {
    $('#look-status').textContent = err.message;
  }
  refreshLook();
});
$('#look-reset').addEventListener('click', async () => {
  if (!confirm(t('Go back to her default look? Your custom pictures are removed.'))) return;
  await api('/look', { method: 'DELETE' });
  lookChanged();
  refreshLook();
});

// PL2d: the first-run setup guide lives in setup-wizard.js.
initSetupWizard({ easyStart: { paint: paintEasyStart, stop: stopEasyStart }, openConversation, renderConvSummary, refreshModelSettings, openSubscriptions: () => showSettingsTab('models-subs'), el, api, renderGallery, galleryList, starterButton, openRoutines, modelViewFor, fillModelOptions, loadProviders, loadConversations, setChatTitle, loadToday, loadChecklist, openSettings, openWizard, renderMessages, runStarter, state, firstRun, modelCache });

// ---------- signed-in devices and owner token ----------
async function loadDevices() {
  const { devices } = await api('/devices');
  if (!isMember()) void loadPhoneHelper();
  // Phase 52: apps (terminal, VS Code) waiting for your OK with a device code.
  const waiting = (await api('/device/pending').catch(() => ({ pending: [] }))).pending ?? [];
  $('#devreq-box').hidden = !waiting.length;
  $('#devreq-list').replaceChildren(
    ...waiting.map((r) => {
      const li = el('li', 'devreq');
      const code = el('code', '', r.code);
      code.dataset.raw = '';
      const where = el('span', 'muted small', ` · ${r.from} · ${t('from {ip}', { ip: r.ip || '?' })} · ${t('asked at')} ${new Date(r.createdAt).toLocaleTimeString()}`);
      where.dataset.raw = '';
      li.append(el('strong', '', r.name), el('span', 'muted small', ` · ${t('code')} `), code, where, ' ');
      if (r.scope === 'hands') li.append(el('p', 'muted small', t('This pairs computer control on that Linux computer. Approve only if you started {brand} hands there, the code matches, and the address is yours.')));
      for (const [label, path, cls] of [[t('Approve'), 'approve', 'small'], [t('Deny'), 'deny', 'ghost small']]) {
        const b = el('button', cls, label);
        b.type = 'button';
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            // Security review: letting in an app needs proof it's you (token, code or passkey), not only this browser's sign-in.
            const proof = path === 'approve' ? await confirmProof() : {};
            await api(`/device/${path}`, { method: 'POST', body: { code: r.code, confirmation: proof } });
          } catch (err) {
            if (err.name !== t('Cancelled')) alert(err.message);
          }
          loadDevices();
        });
        li.append(b, ' ');
      }
      return li;
    }),
  );
  $('#dev-list').replaceChildren(
    ...devices.map((d) => {
      const li = el('li', d.current ? 'current' : '');
      li.dataset.dev = d.id;
      // API keys read like on Other apps: "made …", coarse use, and Remove (not "signed in / Sign out").
      const key = d.kind === 'api';
      const when = key
        ? `${t('made {date}', { date: new Date(d.createdAt).toLocaleDateString() })} · ${keyUse(d)}`
        : `${t('signed in {date}', { date: new Date(d.createdAt).toLocaleDateString() })} · ${t('last used {date}', { date: new Date(d.lastSeen).toLocaleString() })}`;
      li.append(el('strong', '', d.label), el('span', 'muted small', `${d.kind === 'app' ? ` · ${t('app (device code)')}` : d.kind === 'extension' ? ` · ${t('browser extension')}` : d.kind === 'shortcut' ? ` · ${t('iPhone Shortcuts')}` : key ? ` · ${t('API key for another app')}` : ''} · ${when}${d.current ? ` · ${t('this device')}` : ''}`));
      if (!d.current) {
        const out = el('button', 'ghost small', key ? t('Remove') : t('Sign out'));
        out.type = 'button';
        out.addEventListener('click', async () => {
          if (key && !confirm(t('Remove this key? The app using it stops working until you give it a new one.'))) return;
          await api(`/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
          loadDevices();
        });
        li.append(' ', out);
      }
      return li;
    }),
  );
  $('#dev-others').hidden = devices.length < 2;
  void loadAppInstalls();
}
$('#dev-others').addEventListener('click', async () => {
  if (!confirm(t('Sign out every other browser and phone?'))) return;
  await api('/devices/others', { method: 'DELETE' });
  loadDevices();
});
$('#tok-rotate').addEventListener('click', async () => {
  $('#tok-status').textContent = '';
  try {
    const { token } = await api('/owner-token/rotate', { method: 'POST', body: { current: $('#tok-current').value } });
    $('#tok-current').value = '';
    $('#tok-value').textContent = token;
    $('#tok-new').hidden = false;
    $('#tok-status').textContent = t('Done. Every other device is signed out, and saved passkeys were removed (add them again if you still want them).');
    loadDevices();
    loadSecurity();
  } catch (err) {
    $('#tok-status').textContent = err.message;
  }
});
$('#tok-copy').addEventListener('click', () => copyText($('#tok-value').textContent, $('#tok-copy')));
// T70 (F11): signed in with a passkey and no token at hand: the passkey (or the two-step code) confirms it.
$('#tok-rotate-proof').addEventListener('click', async () => {
  $('#tok-status').textContent = '';
  try {
    const proof = await confirmProof();
    const { token } = await api('/owner-token/rotate', { method: 'POST', body: proof.token ? { current: proof.token } : proof });
    $('#tok-value').textContent = token;
    $('#tok-new').hidden = false;
    $('#tok-status').textContent = proof.passkey ? t('Done. Every other device is signed out; your passkeys stay.') : t('Done. Every other device is signed out, and saved passkeys were removed (add them again if you still want them).');
    loadDevices();
    loadSecurity();
  } catch (err) {
    $('#tok-status').textContent = err.message;
  }
});
// T70: "Lost your token?" on the sign-in page, recovery codes, the recovery address and the reset notice.
initRecovery({ api, copyText, boot, confirmProof, show, openSettings });

// ---------- Phase 32 / 41: "?" tips (hover on a computer, tap on a phone) ----------
// Hover shows the text; a click or tap opens a card with the text and a link to the guide.
/** Adds a ? to every setting listed in tips.json that has none in the page yet. */
let fieldIds = 0;
function addTips(tips) {
  for (const [id, [text, guide]] of Object.entries(tips)) {
    const c = document.getElementById(id);
    if (!c) continue;
    const label = c.closest('label') ?? document.querySelector(`label[for="${id}"]`);
    if ((label ?? c.parentElement)?.querySelector(':scope > .tip')) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tip';
    b.textContent = '?';
    b.dataset.tip = text;
    b.dataset.guide = guide;
    b.setAttribute('aria-label', t('What is this?'));
    if (label) {
      // After the label's words: before the control when the words come first, else at the end.
      const first = [...label.childNodes].find((n) => n.nodeType === 1 || n.textContent.trim());
      if (first && first !== c && first.nodeType === 3) {
        // Words first (e.g. "Name <input>"): the words and the ? share one line (labels stack
        // their words above the control).
        const words = document.createElement('span');
        words.className = 'label-words';
        first.before(words);
        let n = words.nextSibling;
        while (n && n !== c && (n.nodeType === 3 || (n.nodeType === 1 && /^(STRONG|EM|SPAN|SMALL|B|I|CODE)$/.test(n.tagName) && !n.querySelector('input,select,textarea')))) {
          const next = n.nextSibling;
          words.append(n);
          n = next;
        }
        words.append(b);
      } else label.append(b);
    } else {
      // A box with no label (its placeholder says what it is): the tip shows on hover and to
      // screen readers, without a ? that would break the row.
      c.title = text;
      c.setAttribute('aria-description', text);
    }
  }
  // Tips written into the page right after a label's words get the same one-line treatment.
  for (const tip of document.querySelectorAll('label > .tip')) {
    const label = tip.parentElement;
    if (label.querySelector(':scope > .label-words')) continue;
    const first = [...label.childNodes].find((n) => n.nodeType === 1 || n.textContent.trim());
    if (!first || first.nodeType !== 3 || first.nextSibling !== tip) continue;
    const words = document.createElement('span');
    words.className = 'label-words';
    first.before(words);
    words.append(first, tip);
  }
  // A label points at the first control inside it, and a ? is a button: tie each label to its
  // field by id, or screen readers name the ? instead of the field (and clicking the words would
  // open the tip instead of focusing the field).
  for (const label of document.querySelectorAll('label:not([for])')) {
    if (!label.querySelector('.tip')) continue;
    const field = label.querySelector('input:not([type=hidden]), select, textarea');
    if (!field) continue;
    if (!field.id) field.id = `field-${++fieldIds}`;
    label.htmlFor = field.id;
  }
  // (Their text follows her name and pronouns: naming.js rewrites data-tip like other attributes.)
}
function guideFor(tip) {
  if (tip.dataset.guide) return tip.dataset.guide;
  const page = tip.closest('[data-page]')?.dataset.page;
  if (page && HELP[page]) return HELP[page][1];
  const d = tip.closest('dialog')?.id;
  return TIP_GUIDE_FOR[d] ?? '';
}
function closeTipCard() {
  document.querySelector('.tip-card')?.remove();
  for (const open of document.querySelectorAll('.tip.open')) open.classList.remove('open');
}
function openTipCard(tip) {
  closeTipCard();
  tip.classList.add('open');
  const card = document.createElement('div');
  card.className = 'tip-card';
  card.setAttribute('role', 'tooltip');
  const p = document.createElement('p');
  p.textContent = tip.dataset.tip;
  card.append(p);
  const g = guideFor(tip);
  if (g) {
    const a = document.createElement('a');
    a.href = `/help#${g}`;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = t('More in the guide →');
    card.append(a);
  }
  // Inside an open dialog the card must live in the dialog (the top layer), else it's hidden.
  (tip.closest('dialog[open]') ?? document.body).append(card);
  const r = tip.getBoundingClientRect();
  const w = Math.min(320, window.innerWidth - 16);
  card.style.setProperty('--tip-w', `${w}px`);
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
  const h = card.offsetHeight;
  const top = r.top > h + 16 ? r.top - h - 8 : r.bottom + 8;
  card.style.setProperty('--tip-x', `${left}px`);
  card.style.setProperty('--tip-y', `${top}px`);
}
document.addEventListener('click', (e) => {
  const tip = e.target.closest?.('.tip');
  if (e.target.closest?.('.tip-card')) return; // the guide link
  if (tip) {
    e.preventDefault();
    e.stopPropagation();
    if (tip.classList.contains('open')) closeTipCard();
    else openTipCard(tip);
  } else closeTipCard();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.tip-card')) {
    closeTipCard();
    e.stopPropagation();
  }
});
document.addEventListener('scroll', closeTipCard, true);
// Open below when there isn't room above (near the top of a scrolling page or the screen).
const placeTip = (e) => {
  const tip = e.target.closest?.('.tip');
  if (!tip) return;
  const box = tip.closest('.settings-pages, dialog, main') ?? document.body;
  const r = tip.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  tip.classList.toggle('below', r.top - Math.max(0, b.top) < 150);
  const half = Math.min(150, window.innerWidth * 0.4);
  tip.classList.toggle('edge-right', Math.min(b.right, window.innerWidth) - r.right < half);
  tip.classList.toggle('edge-left', !tip.classList.contains('edge-right') && r.left - Math.max(0, b.left) < half);
};
document.addEventListener('mouseover', placeTip);
document.addEventListener('focusin', placeTip);
document.addEventListener('pointerdown', placeTip, true);

// ---------- Phase 33: the desktop apps (macOS, Windows) ----------
async function loadDesktop() {
  const d = window.SaraDesktop;
  if (!d) return;
  const p = await d.call('getPrefs').catch(() => null);
  if (!p) return;
  $('#dk-login').checked = Boolean(p.startAtLogin);
  $('#dk-keep').checked = p.keepRunning !== false;
  $('#dk-notify').checked = p.notifications !== false;
  $('#dk-version').textContent = `${t('{brand} for {platform}', { platform: p.platform === 'mac' ? 'Mac' : 'Windows' })} ${p.version ?? ''} · ${t('connected to {host}', { host: location.host })}`;
  fillQuickAsk(p);
  fillSaveSettings(p);
  fillScreen(p);
}
/**
 * Phase 75 (stage 3): the quick-ask shortcut, read and set through the app's bridge
 * (docs/desktop.md → Quick ask). Older apps without it don't send the list: the row stays hidden.
 */
function quickAskOptions(p) {
  const list = Array.isArray(p?.quickAskShortcuts) ? p.quickAskShortcuts.filter((x) => x && typeof x.id === 'string') : [];
  return list.map((x) => ({ id: x.id, label: x.id === 'off' ? t('Off') : String(x.label ?? x.id) }));
}
function fillQuickAsk(p) {
  const opts = quickAskOptions(p);
  $('#dk-quick-row').hidden = !opts.length;
  if (!opts.length) return;
  const sel = $('#dk-quick');
  if (document.activeElement !== sel) {
    sel.replaceChildren(...opts.map((o) => new Option(o.label, o.id)));
    sel.value = p.quickAskShortcut ?? opts[0].id;
  }
  const off = p.quickAskShortcut === 'off';
  $('#dk-quick-try').disabled = false;
  $('#dk-quick-note').textContent = !off && p.quickAskShortcutFree === false ? t('(used by another app)') : '';
}
if (window.SaraDesktop) {
  document.documentElement.classList.add('in-desktop');
  for (const [id, key] of [['#dk-login', 'startAtLogin'], ['#dk-keep', 'keepRunning'], ['#dk-notify', 'notifications']]) {
    $(id).addEventListener('change', async () => {
      const r = await window.SaraDesktop.call('setPref', { key, value: $(id).checked }).catch((err) => ({ error: String(err) }));
      $('#dk-status').textContent = r?.error ? r.error : t('Saved');
      await loadDesktop();
    });
  }
  $('#dk-server').addEventListener('click', () => openServers());
  $('#dk-quick').addEventListener('change', async () => {
    const r = await window.SaraDesktop.call('setPref', { key: 'quickAskShortcut', value: $('#dk-quick').value }).catch((err) => ({ error: String(err) }));
    $('#dk-status').textContent = r?.error ? r.error : t('Saved');
    if (r && !r.error && r.quickAskShortcuts) fillQuickAsk(r);
    else await loadDesktop();
  });
  $('#dk-quick-try').addEventListener('click', () => void window.SaraDesktop.call('quickAsk').catch(() => {}));
  initScreen(loadDesktop);
  $('#dk-test').addEventListener('click', () => window.SaraDesktop.call('testNotification', { title: t('Sara'), body: t('Notifications from Sara will look like this.') }));
}

// ---------- the Sara app's own updates (docs/desktop.md → How the app updates) ----------
// The Windows app checks Sara's signed release notice by itself and installs the new app (app-only
// installs; with Sara's server on that computer the server's update brings it). This page shows its
// banner and its switch on This computer, checks in with the server every few minutes (Settings →
// Devices lists the app's version; the server's Update it reaches the app here) and tells the app
// when the server is newer than it. Apps without this (older ones, the Mac app) send no appUpdate.
const appUpd = { st: null, lastState: '', soon: 0 };
async function appUpdPrefs() {
  const d = window.SaraDesktop;
  if (!d?.call) return null;
  const p = await d.call('getPrefs').catch(() => null);
  return p && p.appUpdate && typeof p.appUpdate === 'object' ? p : null;
}
function appUpdText(st) {
  const v = { version: st.latest || '' };
  if (st.state === 'current') return t('The {brand} app is up to date ({version}).', { version: st.version });
  if (st.state === 'checking') return t('Checking for a new app…');
  if (st.state === 'downloading') return t('Downloading {brand} app {version}…', v);
  if (st.state === 'ready') return t('{brand} app {version} is ready.', v);
  if (st.state === 'installing') return t('Installing {brand} app {version}…', v);
  if (st.state === 'available' && st.how === 'server') return t('{brand} {version} is out. {brand}’s server on this computer brings the new app with it: Settings → Updates.', v);
  if (st.state === 'available' && st.how === 'manual') return t('{brand} app {version} is out. This copy wasn’t installed with {brand}-Setup: download it from the download page.', v);
  if (st.state === 'available') return t('{brand} app {version} is out.', v);
  if (st.state === 'failed') return t('The app update didn’t work: {why}', { why: st.message || '' });
  return '';
}
function renderAppUpdate(st) {
  if (!st || typeof st !== 'object') return;
  appUpd.st = st;
  // The banner: a new app that waits for the person (not after Later, unless it fixes a security problem).
  const waiting = st.latest && (st.state === 'ready' || (st.state === 'available' && st.how === 'remote'));
  const later = st.later === st.latest && !st.security;
  $('#app-update-note-text').textContent = st.state === 'ready' ? t('{brand} app {version} is ready.', { version: st.latest }) : t('{brand} app {version} is out.', { version: st.latest || '' });
  $('#app-update-note').hidden = !waiting || later || st.want === true;
  // This computer: the switch, the state and the buttons.
  if ($('#dk-appupd-row')) {
    $('#dk-appupd-row').hidden = false;
    $('#dk-appupd-auto').checked = st.auto !== false;
    $('#dk-appupd-auto').disabled = st.how !== 'remote';
    $('#dk-appupd-status').textContent = appUpdText(st);
    $('#dk-appupd-now').hidden = !(st.how === 'remote' && (st.state === 'ready' || st.state === 'available'));
  }
  // Tell the server soon when the app's state changed (Settings → Devices shows it).
  if (appUpd.lastState && appUpd.lastState !== st.state) {
    clearTimeout(appUpd.soon);
    appUpd.soon = setTimeout(() => void appCheckin(), 2000);
  }
  appUpd.lastState = st.state;
}
async function appUpdCall(what, extra = {}) {
  const r = await window.SaraDesktop.call('appUpdate', { do: what, ...extra }).catch(() => null);
  if (r) renderAppUpdate(r);
  return r;
}
async function appCheckin() {
  const p = await appUpdPrefs();
  if (!p) return;
  renderAppUpdate(p.appUpdate);
  if (document.body.classList.contains('demo')) return;
  const st = p.appUpdate;
  const body = { platform: p.platform === 'mac' ? 'mac' : 'windows', version: p.version, computer: p.computer ?? '', os: p.os ?? '', frame: p.frame ?? '', how: st.how, auto: st.auto !== false, selfUpdate: true, state: st.state, latest: st.latest ?? '', message: st.message ?? '' };
  const r = await api('/app-updates/checkin', { method: 'POST', body }).catch(() => null);
  if (!r) return;
  if (r.server) void appUpdCall('server', { version: r.server });
  if (r.ask) void appUpdCall('install', { from: 'server' });
}
if (window.SaraDesktop) {
  window.addEventListener('sara-app-update', (e) => renderAppUpdate(e.detail));
  setTimeout(() => void appCheckin(), 4000);
  setInterval(() => void appCheckin(), 300_000);
  $('#app-update-now').addEventListener('click', () => {
    $('#app-update-note').hidden = true;
    void appUpdCall('install');
  });
  $('#app-update-later').addEventListener('click', () => {
    $('#app-update-note').hidden = true;
    void appUpdCall('later');
  });
  $('#dk-appupd-now').addEventListener('click', () => void appUpdCall('install'));
  $('#dk-appupd-check').addEventListener('click', () => {
    $('#dk-appupd-status').textContent = t('Checking for a new app…');
    void appUpdCall('check');
  });
  $('#dk-appupd-auto').addEventListener('change', async () => {
    await appUpdCall('auto', { value: $('#dk-appupd-auto').checked });
    $('#dk-status').textContent = t('Saved');
  });
}
/** Settings → Devices: each Sara app's version and Update it (members: their own; the owner: members' too). */
function appInstallLine(a, server, path) {
  const box = el('span', 'muted small dev-app');
  const what = t('{brand} app for {platform} {version}', { platform: a.platform === 'mac' ? 'Mac' : 'Windows', version: a.version });
  let state;
  if (a.state === 'installing') state = t('installing {version}', { version: a.latest || server });
  else if (a.state === 'downloading') state = t('downloading {version}', { version: a.latest || server });
  else if (a.asked && (a.behind || a.state === 'ready')) state = t('asked to update');
  else if (a.state === 'ready' && a.latest) state = t('{version} is ready there', { version: a.latest });
  else if (a.behind) state = t('older than this server ({version})', { version: server });
  else state = t('up to date');
  box.append(` · ${what}${a.computer ? ` · ${a.computer}` : ''}${a.os ? ` (${a.os})` : ''} · ${state}`);
  // Fred fix A: how that app draws its window's top (who draws the title strip, its colour, the theme shown).
  if (a.frame) box.title = t('Window top: {frame}', { frame: a.frame });
  if (a.canAsk && !a.asked) {
    const b = el('button', 'ghost small', t('Update it'));
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await api(path, { method: 'POST' });
        $('#dev-apps-status').textContent = t('Asked. The app updates the next time it checks in (within a few minutes, while it is running).');
      } catch (err) {
        $('#dev-apps-status').textContent = err.message;
      }
      void loadAppInstalls();
    });
    box.append(' ', b);
  } else if ((a.behind || a.state === 'ready') && a.how === 'server') box.append(` · ${t('it updates with {brand}’s server on that computer')}`);
  else if (a.behind && !a.canAsk) box.append(` · ${t('update it there: download {brand}-Setup and run it')}`);
  return box;
}
async function loadAppInstalls() {
  const r = await api('/app-updates').catch(() => null);
  if (!r) return;
  for (const old of $('#dev-list').querySelectorAll('.dev-app')) old.remove();
  for (const a of r.apps ?? []) {
    const li = [...$('#dev-list').children].find((x) => x.dataset.dev === a.id);
    if (li) li.querySelector('strong')?.after(appInstallLine(a, r.server, `/app-updates/${encodeURIComponent(a.id)}/update`));
  }
  const members = r.members ?? [];
  $('#dev-apps-members').hidden = !members.length;
  $('#dev-apps-list').replaceChildren(
    ...members.flatMap((m) =>
      m.apps.map((a) => {
        const li = el('li');
        li.append(el('strong', '', m.name), appInstallLine(a, r.server, `/app-updates/member/${encodeURIComponent(m.id)}/${encodeURIComponent(a.id)}/update`));
        return li;
      }),
    ),
  );
}

// ---------- Phase 87: computer use (docs/design/COMPUTER_USE.md §9) ----------
// The Computer use page (the computers that let her use them, the member switch), the opt-in on this
// computer in the desktop apps (the hands token goes straight to the app's native part, never kept
// by this page), and the live view above the composer while she uses a computer for this chat.
const handsBridge = () => (window.SaraDesktop?.call ? window.SaraDesktop : null);
async function handsPrefs() {
  const d = handsBridge();
  if (!d) return null;
  const p = await d.call('getPrefs').catch(() => null);
  return p && p.handsSupported ? p : null;
}
async function loadComputer() {
  const status = $('#cu-status');
  status.textContent = '';
  let h;
  try {
    h = await api('/hands');
  } catch (err) {
    $('#cu-list').replaceChildren();
    $('#cu-none').hidden = true;
    $('#cu-this').hidden = $('#cu-get').hidden = $('#cu-owner').hidden = true;
    $('#cu-dev').hidden = true;
    status.textContent = err.status === 403 ? t('Ask the owner of this server to switch on computer use for household members.') : err.message;
    return;
  }
  $('#cu-owner').hidden = h.role !== 'owner';
  $('#cu-members').checked = h.members === true;
  // Phase 88: her actions (the owner's choices) and this computer's takeover choice and stop keys.
  $('#cu-acts').hidden = h.role !== 'owner';
  $('#cu-level').value = h.level || 'task';
  $('#cu-level').dataset.was = h.level || 'task';
  // HANDSFREE: how often she asks, and how long "Let her finish this task" lasts.
  $('#cu-approvals').value = h.approvals || 'task';
  $('#cu-approvals').dataset.was = h.approvals || 'task';
  $('#cu-hf-for').value = h.handsFreeFor || '1h';
  // Phase 94: browser extensions in check-ups (on unless the owner turned it off).
  $('#cu-checkup-ext').checked = h.checkupExtensions !== false;
  $('#cu-desktop-level').closest('label').hidden = true;
  cuSettings.alwaysWarned = h.alwaysWarned === true;
  renderAlways(h.always ?? []);
  for (const d of h.devices ?? []) cuSettings.names[d.id] = d.computer || d.label;
  const p = await handsPrefs();
  $('#cu-this').hidden = !p;
  $('#cu-get').hidden = Boolean(p);
  if (h.downloadUrl) $('#cu-get-link').href = h.downloadUrl;
  if (p) {
    $('#cu-optin').checked = p.handsOptIn === true;
    $('#cu-localonly').checked = p.handsLocalOnly === true;
    $('#cu-localonly').disabled = p.handsOptIn !== true;
    // Phase 92: the whole screen (look only), the person's own hidden windows, and the Mac's two permissions.
    $('#cu-desktop').checked = p.handsDesktop === true;
    $('#cu-desktop').disabled = p.handsOptIn !== true || p.handsDesktopSupported !== true;
    $('#cu-desktop').closest('label').hidden = p.handsDesktopSupported !== true;
    $('#cu-block-extra').closest('label').hidden = p.handsDesktopSupported !== true;
    // N5: the Mac app's own switch for reading the browsers' tabs (AppleScript; needs The whole screen).
    $('#cu-tabs').checked = p.handsTabs === true;
    $('#cu-tabs').disabled = p.handsOptIn !== true || p.handsDesktop !== true;
    $('#cu-tabs').closest('label').hidden = p.handsTabsSupported !== true;
    // 3.4.x: "Files" (read only; apps from 3.4 on).
    $('#cu-files').checked = p.handsFiles === true;
    $('#cu-files').disabled = p.handsOptIn !== true || p.handsFilesSupported !== true;
    $('#cu-files').closest('label').hidden = p.handsFilesSupported !== true;
    renderPcRunPrefs(p);
    renderPcFilesPrefs(p);
    if (document.activeElement !== $('#cu-block-extra')) $('#cu-block-extra').value = p.handsBlockExtra || '';
    $('#cu-block-extra').disabled = p.handsOptIn !== true;
    renderCuPerms(p);
    $('#cu-desktop-level').closest('label').hidden = false;
    $('#cu-desktop-level').value = p.handsDesktopLevel || 'task';
    $('#cu-desktop-level').dataset.was = p.handsDesktopLevel || 'task';
    $('#cu-desktop-level').disabled = p.handsOptIn !== true;
    $('#cu-takeover').value = p.handsTakeover === 'keep' ? 'keep' : 'pause';
    $('#cu-takeover').disabled = p.handsOptIn !== true;
    $('#cu-walkaway').checked = p.handsWalkAway === true;
    $('#cu-walkaway').disabled = p.handsOptIn !== true;
    if (p.handsHotkey) $('#cu-hotkey').textContent = p.handsHotkey;
    // Phase 90: Windows Hello / Touch ID before a saved login is used (this computer's own choice).
    $('#cu-verify').checked = p.loginsVerify === true;
    $('#cu-verify').disabled = p.handsOptIn !== true || p.loginsSupported !== true;
    void renderThisLogins();
    void renderThisManagers(p);
    cuThisState(p, (h.devices ?? []).find((x) => x.id === p.handsDeviceId));
  }
  const list = h.devices ?? [];
  $('#cu-none').hidden = list.length > 0;
  $('#cu-list').replaceChildren(
    ...list.map((d) => {
      const li = el('li', 'cu-row');
      const dot = el('span', `cu-dot${d.connected ? ' on' : ''}`);
      dot.setAttribute('aria-hidden', 'true');
      const main = el('div', 'cu-row-main');
      main.append(el('span', 'cu-row-name', d.computer || d.label));
      // T172 (E5): "Not connected" says why (the proxy, this computer's own error, last seen, never connected).
      const bits = [deviceStateText(d, t, Date.now(), { error: p && d.id === p.handsDeviceId && !p.handsConnected ? p.handsError : '' })];
      if (d.app) bits.push(d.app);
      if (d.browser?.name) bits.push(d.browser.name);
      if (d.connected && d.optIn && !d.optIn.browser) bits.push(t('switched off there'));
      if (d.localOnly) bits.push(t('screenshots stay on local models'));
      // Phase 92: the whole screen there (look only), and a Mac still missing a permission.
      if (d.connected && d.optIn?.desktop) bits.push(d.perms && (d.perms.capture === false || d.perms.ax === false) ? t('whole screen: waiting for macOS permission') : t('whole screen: look only'));
      if (d.busy) bits.push(t('in use now'));
      // Phase 91: the password managers the owner turned on there (locked or unlocked for Sara).
      const pms = (d.managers ?? []).filter((m) => m.on);
      for (const m of pms) bits.push(m.state === 'unlocked' ? t('{manager} unlocked for {brand}', { manager: m.name }) : t('{manager} locked', { manager: m.name }));
      main.append(el('span', 'cu-row-meta', bits.join(' · ')));
      li.append(dot, main);
      if (d.connected && pms.some((m) => m.state === 'unlocked')) {
        const lock = el('button', 'ghost', t('Lock now'));
        lock.type = 'button';
        lock.setAttribute('aria-label', `${t('Lock now')}: ${d.computer || d.label}`);
        lock.addEventListener('click', async () => {
          const x = await api(`/hands/${encodeURIComponent(d.id)}/relock`, { method: 'POST', body: {} }).catch((err) => ({ ok: false, error: { message: err.message } }));
          status.textContent = x.ok ? t('Locked on {computer}.', { computer: d.computer || d.label }) : x.error?.message || '';
          void loadComputer();
        });
        li.append(lock);
      }
      const out = el('button', 'ghost', t('Sign out'));
      out.type = 'button';
      // T198: two computers, two "Sign out" buttons: each says which computer it signs out.
      out.setAttribute('aria-label', `${t('Sign out')}: ${d.computer || d.label}`);
      out.addEventListener('click', async () => {
        if (!confirm(t('Sign {name} out? Sara can no longer use it until it is switched on there again.', { name: d.computer || d.label }))) return;
        try {
          await api(`/hands/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
          await loadComputer();
        } catch (err) {
          status.textContent = err.message;
        }
      });
      li.append(out);
      return li;
    }),
  );
  renderTunnels(h.tunnels ?? [], list);
  void renderLogins(list, p);
}
// Phase 90: logins saved on the computers (names and sites; each computer answers for itself).
const loginDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
function loginRow(l, remove) {
  const li = el('li', 'cu-row');
  const main = el('div', 'cu-row-main');
  const nm = el('span', 'cu-row-name', l.name);
  nm.dataset.raw = '';
  const bits = [(l.sites ?? []).join(', ')];
  if (l.lastUsed) bits.push(t('Last used {date}', { date: loginDate(l.lastUsed) }));
  else if (l.created) bits.push(t('Saved {date}', { date: loginDate(l.created) }));
  const meta = el('span', 'cu-row-meta', bits.filter(Boolean).join(' · '));
  meta.dataset.raw = '';
  main.append(nm, meta);
  const rm = el('button', 'ghost', t('Remove'));
  rm.type = 'button';
  rm.addEventListener('click', () => void remove(l));
  li.append(main, rm);
  return li;
}
async function renderLogins(devices, p) {
  const box = $('#cu-logins-list');
  // In the Sara app, this computer's own logins are listed under This computer.
  const mine = p?.handsDeviceId || '';
  const able = devices.filter((d) => d.connected && (d.ops ?? []).includes('b.logins') && d.id !== mine);
  $('#cu-logins').hidden = !able.length;
  const blocks = await Promise.all(
    able.map(async (d) => {
      const name = d.computer || d.label;
      const wrap = el('div', 'cu-logins-device');
      const head = el('h4', '', name);
      head.dataset.raw = '';
      const ul = el('ul', 'cu-list');
      const note = el('p', 'muted small', '');
      wrap.append(head, ul, note);
      let r;
      try {
        r = await api(`/hands/${encodeURIComponent(d.id)}/logins`);
      } catch (err) {
        note.textContent = err.message;
        return wrap;
      }
      if (!r.supported) {
        ul.hidden = true;
        note.textContent = r.connected ? t('This computer can’t save logins yet: update the {brand} app there.') : t('Not connected: its saved logins show when it is.');
        return wrap;
      }
      const logins = r.logins ?? [];
      const removeOne = async (l) => {
        if (!confirm(t('Remove the saved login “{name}” from {computer}?', { name: l.name, computer: name }))) return;
        const x = await api(`/hands/${encodeURIComponent(d.id)}/logins/${encodeURIComponent(l.name)}`, { method: 'DELETE' }).catch((err) => ({ ok: false, error: { message: err.message } }));
        $('#cu-status').textContent = x.ok ? t('Removed on {computer}.', { computer: name }) : x.error?.message || '';
        void loadComputer();
      };
      ul.replaceChildren(...logins.map((l) => loginRow(l, removeOne)));
      note.textContent = logins.length ? '' : t('No saved logins.');
      note.hidden = logins.length > 0;
      ul.hidden = !logins.length;
      if (logins.length > 1) {
        const all = el('button', 'ghost', t('Remove all'));
        all.type = 'button';
        all.addEventListener('click', async () => {
          if (!confirm(t('Remove every saved login from {computer}?', { computer: name }))) return;
          const x = await api(`/hands/${encodeURIComponent(d.id)}/logins`, { method: 'DELETE' }).catch((err) => ({ ok: false, error: { message: err.message } }));
          $('#cu-status').textContent = x.ok ? t('Removed on {computer}.', { computer: name }) : x.error?.message || '';
          void loadComputer();
        });
        wrap.append(all);
      }
      return wrap;
    }),
  );
  box.replaceChildren(...blocks);
}
/** In the Sara app: this computer's saved logins, straight from the app (works while disconnected too). */
async function renderThisLogins() {
  const d = handsBridge();
  const ul = $('#cu-this-logins');
  if (!d) return;
  const r = await d.call('loginsList').catch(() => null);
  const logins = Array.isArray(r?.logins) ? r.logins : [];
  const remove = async (l) => {
    if (!confirm(t('Remove the saved login “{name}” from {computer}?', { name: l.name, computer: t('this computer') }))) return;
    const x = await d.call('loginsRemove', { name: l.name }).catch((err) => ({ error: String(err) }));
    $('#cu-this-status').textContent = x?.error ? x.error : t('Removed on {computer}.', { computer: t('this computer') });
    void renderThisLogins();
  };
  ul.replaceChildren(...logins.map((l) => loginRow(l, remove)));
  $('#cu-this-logins-none').hidden = logins.length > 0;
}
// Phase 91: the password managers on this computer, straight from the app. Turning one on shows the
// app's own warning (a window of the app, not this page); unlocking is never done from here.
const PM_STATE = { missing: () => t('Not installed here'), off: () => t('Off'), locked: () => t('On · locked'), unlocked: () => t('On · unlocked for {brand}') };
async function renderThisManagers(p) {
  const d = handsBridge();
  const box = $('#cu-pm');
  if (!d || !p || p.pmSupported !== true) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const r = await d.call('pmList').catch(() => null);
  const list = (Array.isArray(r?.managers) ? r.managers : []).filter((m) => m.installed);
  $('#cu-pm-none').hidden = list.length > 0;
  $('#cu-pm-relock').value = String(r?.relockMinutes ?? 15);
  $('#cu-pm-relock').disabled = p.handsOptIn !== true || !list.length;
  $('#cu-pm-list').replaceChildren(
    ...list.map((m) => {
      const li = el('li', 'cu-row');
      const main = el('div', 'cu-row-main');
      const nm = el('span', 'cu-row-name', m.name);
      nm.dataset.raw = '';
      const bits = [(PM_STATE[m.state] ?? PM_STATE.off)()];
      if (m.id === 'keepassxc' && r?.keepassDb) bits.push(t('Database: {file}', { file: r.keepassDb }));
      const meta = el('span', 'cu-row-meta', bits.join(' · '));
      main.append(nm, meta);
      li.append(main);
      if (m.id === 'keepassxc' && m.on) {
        const pick = el('button', 'ghost', t('Choose database…'));
        pick.type = 'button';
        pick.addEventListener('click', async () => {
          const x = await d.call('pmKeepassDb').catch((err) => ({ error: String(err) }));
          $('#cu-this-status').textContent = x?.error ? x.error : '';
          void renderThisManagers(await handsPrefs());
        });
        li.append(pick);
      }
      const sw = el('button', m.on ? 'ghost' : '', m.on ? t('Turn off') : t('Turn on'));
      sw.type = 'button';
      sw.disabled = p.handsOptIn !== true;
      sw.addEventListener('click', async () => {
        sw.disabled = true;
        const x = await d.call('pmSet', { manager: m.id, on: !m.on }).catch((err) => ({ error: String(err) }));
        $('#cu-this-status').textContent = x?.error ? x.error : x?.cancelled ? t('Not changed.') : m.on ? t('{manager} is off for {brand}.', { manager: m.name }) : t('{manager} is on for {brand}. You unlock it yourself when she needs it.', { manager: m.name });
        void renderThisManagers(await handsPrefs());
      });
      li.append(sw);
      return li;
    }),
  );
}
$('#cu-pm-relock').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const r = await d.call('setPref', { key: 'pmRelockMinutes', value: $('#cu-pm-relock').value }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});
$('#cu-verify').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const r = await d.call('setPref', { key: 'loginsVerify', value: $('#cu-verify').checked }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});
// Phase 89: her dev tunnels (an app her job runs here, opened in her browser on your computer).
function renderTunnels(tunnels, devices) {
  const able = devices.filter((d) => d.connected && (d.ops ?? []).includes('c.tunnel'));
  $('#cu-dev').hidden = !able.length && !tunnels.length;
  $('#cu-tunnels-none').hidden = tunnels.length > 0;
  const name = (id) => cuSettings.names[id] || t('this computer');
  $('#cu-tunnels').replaceChildren(
    ...tunnels.map((x) => {
      const li = el('li', 'cu-row');
      const main = el('div', 'cu-row-main');
      const nm = el('span', 'cu-row-name', x.url);
      nm.dataset.raw = '';
      main.append(nm, el('span', 'cu-row-meta', x.kind === 'test' ? t('Test page on {name}', { name: name(x.deviceId) }) : t('Port {port} of job #{job} on {name}', { port: x.port, job: x.jobId, name: name(x.deviceId) })));
      const close = el('button', 'ghost', t('Close'));
      close.type = 'button';
      close.addEventListener('click', async () => {
        try {
          await api(`/hands/${encodeURIComponent(x.deviceId)}/tunnels/${encodeURIComponent(x.id)}`, { method: 'DELETE' });
          await loadComputer();
        } catch (err) {
          $('#cu-status').textContent = err.message;
        }
      });
      li.append(main, close);
      return li;
    }),
  );
  const sel = $('#cu-tunnel-device');
  const was = sel.value;
  sel.replaceChildren(
    ...able.map((d) => {
      const o = el('option', '', d.computer || d.label);
      o.value = d.id;
      return o;
    }),
  );
  if (able.some((d) => d.id === was)) sel.value = was;
  $('#cu-tunnel-try').disabled = !able.length;
}
$('#cu-tunnel-try').addEventListener('click', async () => {
  const id = $('#cu-tunnel-device').value;
  const st = $('#cu-status');
  if (!id) return;
  const btn = $('#cu-tunnel-try');
  btn.disabled = true;
  st.textContent = t('Opening the test page…');
  try {
    const r = await api(`/hands/${encodeURIComponent(id)}/tunnel-test`, { method: 'POST', body: {} });
    if (!r.ok) throw new Error(r.error?.message || t('That didn’t work.'));
    const o = await api(`/hands/${encodeURIComponent(id)}/op`, { method: 'POST', body: { op: 'b.open', args: { url: `${r.tunnel.url}/`, newTab: true } } });
    st.textContent = o.ok ? t('The test page is open in Sara’s browser on {name}. It should say All checks passed.', { name: cuSettings.names[id] || t('this computer') }) : o.error?.message || '';
  } catch (err) {
    st.textContent = err.message;
  } finally {
    btn.disabled = false;
    void loadComputer();
  }
});
$('#cu-checkup-ext').addEventListener('change', async () => {
  try {
    await api('/computer', { method: 'PUT', body: { checkupExtensions: $('#cu-checkup-ext').checked } });
    $('#cu-status').textContent = t('Saved');
  } catch (err) {
    $('#cu-status').textContent = err.message;
    $('#cu-checkup-ext').checked = !$('#cu-checkup-ext').checked;
  }
});
$('#cu-members').addEventListener('change', async () => {
  try {
    await api('/computer', { method: 'PUT', body: { members: $('#cu-members').checked } });
    $('#cu-status').textContent = t('Saved');
  } catch (err) {
    $('#cu-status').textContent = err.message;
    $('#cu-members').checked = !$('#cu-members').checked;
  }
});
/** This computer's connection in plain words (Connected / Not connected: why / connecting), polled until it settles. */
let cuStateTimer = 0;
function cuThisState(p, dev) {
  clearTimeout(cuStateTimer);
  const st = $('#cu-this-status');
  const retry = $('#cu-retry');
  retry.hidden = true;
  if (!p.handsOptIn) return void (st.textContent = t('Off.'));
  if (p.handsConnected) return void (st.textContent = t('Connected: Sara can use this computer.'));
  const why = dev?.blocked?.why === 'proxy' ? t('the web server in front of this {brand} blocks the connection (WebSocket). Whoever runs the server turns on WebSocket forwarding (see Behind a proxy in the install guide).') : p.handsError;
  st.textContent = why ? t('Not connected: {why}', { why }) : t('Connecting…');
  retry.hidden = !why;
  // Check again in a few seconds while this page is open (the app reconnects by itself).
  cuStateTimer = setTimeout(async () => {
    if ($('#cu-this').hidden || $('#cu-this').closest('.settings-page')?.hidden) return;
    const q = await handsPrefs();
    const h = q && !q.handsConnected ? await api('/hands').catch(() => null) : null;
    if (q) cuThisState(q, (h?.devices ?? []).find((x) => x.id === q.handsDeviceId));
  }, 3000);
}
$('#cu-retry').addEventListener('click', async () => {
  const d = handsBridge();
  if (!d) return;
  $('#cu-this-status').textContent = t('Connecting…');
  $('#cu-retry').hidden = true;
  await d.call('handsRetry').catch(() => null);
  setTimeout(() => void loadComputer(), 1500);
});
/** The first-time explainer: resolves true when the owner chose "Turn it on". */
function computerExplainer() {
  const dlg = $('#cu-explain');
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
    $('#cu-explain-yes').focus();
  });
}
$('#cu-optin').addEventListener('change', async () => {
  const box = $('#cu-optin');
  const d = handsBridge();
  const st = $('#cu-this-status');
  if (!d) return;
  const on = box.checked;
  box.disabled = true;
  try {
    if (on) {
      if (!(await computerExplainer())) {
        box.checked = false;
        return;
      }
      // §3.3: a server reached without HTTPS on another machine gets the hands only after a warning.
      if (location.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(location.hostname) && !confirm(t('This {brand} is reached without HTTPS, so others on your network could see what she sends this computer. Let her use it anyway?'))) {
        box.checked = false;
        return;
      }
      const p = await handsPrefs();
      st.textContent = t('Connecting…');
      // From a device signed in elsewhere this waits for your OK on another device (the dialog says where).
      const r = await api('/hands/pair', { method: 'POST', body: { name: p?.computerName || '' } });
      const done = await d.call('handsPair', { token: r.token, id: r.id, expiresAt: r.expiresAt });
      if (done?.error) throw new Error(done.error);
      st.textContent = t('Connecting…');
    } else {
      const p = await handsPrefs();
      await d.call('handsOff');
      if (p?.handsDeviceId) await api(`/hands/${encodeURIComponent(p.handsDeviceId)}`, { method: 'DELETE' }).catch(() => {});
      st.textContent = t('Off.');
    }
  } catch (err) {
    box.checked = !on;
    // Said in plain words and kept (not overwritten by the reload): what stopped it, then Try again.
    st.textContent = err.name === t('Cancelled') ? '' : on ? t('Not connected: {why}', { why: err.message }) : err.message;
    $('#cu-retry').hidden = true;
    box.disabled = false;
    return;
  } finally {
    box.disabled = false;
  }
  setTimeout(() => void loadComputer(), 1500);
});
// Phase 92 (CU5): "The whole screen" (its own explainer), the person's own hidden windows, the Mac's permissions.
function deskExplainer() {
  const dlg = $('#cu-desk-explain');
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
    $('#cu-desk-explain-yes').focus();
  });
}
$('#cu-desktop').addEventListener('change', async () => {
  const box = $('#cu-desktop');
  const d = handsBridge();
  if (!d) return;
  const on = box.checked;
  if (on && !(await deskExplainer())) {
    box.checked = false;
    return;
  }
  const r = await d.call('setPref', { key: 'handsDesktop', value: on }).catch((err) => ({ error: String(err) }));
  if (r?.error) box.checked = !on;
  $('#cu-this-status').textContent = r?.error ? r.error : on ? t('Sara may look at this screen now. Blocked windows stay black.') : t('Sara only uses her own browser here now.');
  if (r && !r.error) renderCuPerms(r);
});
initPcRunSettings(() => handsBridge());
initHandsFree({ api, stop: () => { if (state.streaming) $('#stop')?.click(); } });
initAlwaysAllow({ api, confirmProof: () => confirmProof() }); // W0.7
$('#cu-tabs').addEventListener('change', async () => {
  const box = $('#cu-tabs');
  const d = handsBridge();
  if (!d) return;
  const on = box.checked;
  const r = await d.call('setPref', { key: 'handsTabs', value: on }).catch((err) => ({ error: String(err) }));
  if (r?.error) box.checked = !on;
  $('#cu-this-status').textContent = r?.error ? r.error : on ? t('Sara may list your browser tabs here now. Allow it when macOS asks.') : t('Sara can\u2019t see your browser tabs here now.');
});
initPcFilesSettings(() => handsBridge());
$('#cu-files').addEventListener('change', async () => {
  const box = $('#cu-files');
  const d = handsBridge();
  if (!d) return;
  const on = box.checked;
  const r = await d.call('setPref', { key: 'handsFiles', value: on }).catch((err) => ({ error: String(err) }));
  if (r?.error) box.checked = !on;
  $('#cu-this-status').textContent = r?.error ? r.error : on ? t('Sara may read your Desktop, Documents and Downloads here now. She never changes them.') : t('Sara can\u2019t see your files here now.');
  if (r && !r.error) renderPcFilesPrefs(r);
});
$('#cu-block-extra').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const v = $('#cu-block-extra').value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 40).join('\n');
  const r = await d.call('setPref', { key: 'handsBlockExtra', value: v }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});
let cuPermTimer = 0;
/** The Mac's guided steps (§9.1): a tick per permission, polled while the page shows them. */
function renderCuPerms(p) {
  const perms = p?.handsPerms;
  const show = Boolean(perms) && p.handsDesktop === true && p.handsOptIn === true;
  $('#cu-perms').hidden = !show;
  clearTimeout(cuPermTimer);
  if (!show) return;
  for (const [k, id] of [['capture', 'cu-perm-capture'], ['ax', 'cu-perm-ax']]) {
    const ok = perms[k] === true;
    const st = $(`#${id}-state`);
    st.textContent = ok ? '✓' : '•';
    st.classList.toggle('ok', ok);
    st.setAttribute('aria-label', ok ? t('Allowed') : t('Not allowed yet'));
    $(`#${id}`).hidden = ok;
  }
  $('#cu-perms-restart').hidden = perms.capture === true && perms.ax === true;
  if (perms.capture !== true || perms.ax !== true) {
    cuPermTimer = setTimeout(async () => {
      if ($('#cu-perms').hidden || !$('#cu-perms').isConnected) return;
      const q = await handsPrefs();
      if (q) renderCuPerms(q);
    }, 2000);
  }
}
for (const [id, which] of [['cu-perm-capture', 'capture'], ['cu-perm-ax', 'ax']]) {
  $(`#${id}`).addEventListener('click', async () => {
    const d = handsBridge();
    if (!d) return;
    const r = await d.call('handsOpenPerm', { which }).catch((err) => ({ error: String(err) }));
    $('#cu-this-status').textContent = r?.error ? r.error : t('Turn on Sara there, then come back here.');
  });
}

$('#cu-localonly').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const r = await d.call('setPref', { key: 'handsLocalOnly', value: $('#cu-localonly').checked }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});

// Phase 88: her actions (approval level, sites always allowed) and this computer's takeover choice.
const cuSettings = { alwaysWarned: false, names: {} };
function renderAlways(list) {
  $('#cu-always-none').hidden = list.length > 0;
  $('#cu-always').replaceChildren(
    ...list.map((a) => {
      const li = el('li', 'cu-row cu-always-row');
      const main = el('div', 'cu-row-main');
      const nm = el('span', 'cu-row-name', a.site);
      nm.dataset.raw = '';
      main.append(nm, el('span', 'cu-row-meta', (CU_KIND[a.kind] ?? CU_KIND.click)()));
      const rm = el('button', 'ghost', t('Remove'));
      rm.type = 'button';
      rm.addEventListener('click', async () => {
        try {
          const r = await api('/computer', { method: 'PUT', body: { removeAlways: { site: a.site, kind: a.kind } } });
          renderAlways(r.always ?? []);
        } catch (err) {
          $('#cu-status').textContent = err.message;
        }
      });
      li.append(main, rm);
      return li;
    }),
  );
}
function alwaysWarning() {
  const dlg = $('#cu-always-warn');
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
  });
}
$('#cu-level').addEventListener('change', async () => {
  const sel = $('#cu-level');
  const level = sel.value;
  try {
    if (level === 'always' && !cuSettings.alwaysWarned && !(await alwaysWarning())) {
      sel.value = sel.dataset.was || 'task';
      return;
    }
    const r = await api('/computer', { method: 'PUT', body: { level, ...(level === 'always' ? { warned: true } : {}) } });
    cuSettings.alwaysWarned = r.alwaysWarned === true;
    sel.dataset.was = r.level;
    $('#cu-status').textContent = t('Saved');
  } catch (err) {
    sel.value = sel.dataset.was || 'task';
    $('#cu-status').textContent = err.message;
  }
});
for (const [id, key] of [['#cu-approvals', 'approvals'], ['#cu-hf-for', 'handsFreeFor']]) {
  $(id).addEventListener('change', async () => {
    const sel = $(id);
    try {
      const r = await api('/computer', { method: 'PUT', body: { [key]: sel.value } });
      sel.dataset.was = r[key];
      $('#cu-status').textContent = t('Saved');
    } catch (err) {
      if (sel.dataset.was) sel.value = sel.dataset.was;
      $('#cu-status').textContent = err.message;
    }
  });
}
$('#cu-desktop-level').addEventListener('change', async () => {
  const sel = $('#cu-desktop-level');
  const bridge = handsBridge();
  if (!bridge) return;
  try {
    const r = await bridge.call('setPref', { key: 'handsDesktopLevel', value: sel.value });
    if (r?.error) throw new Error(r.error);
    sel.dataset.was = sel.value;
    $('#cu-this-status').textContent = t('Saved');
  } catch (err) {
    sel.value = sel.dataset.was || 'task';
    $('#cu-this-status').textContent = err.message;
  }
});
$('#cu-takeover').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const r = await d.call('setPref', { key: 'handsTakeover', value: $('#cu-takeover').value }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});
$('#cu-walkaway').addEventListener('change', async () => {
  const d = handsBridge();
  if (!d) return;
  const r = await d.call('setPref', { key: 'handsWalkAway', value: $('#cu-walkaway').checked }).catch((err) => ({ error: String(err) }));
  $('#cu-this-status').textContent = r?.error ? r.error : t('Saved');
});

// Phase 88: the "Sara is working" badge above the composer (with Stop), and "Paused: you took over".
const cuBadge = { deviceId: '', timer: 0, paused: false };
const CU_LOOK = () => t('Looking at the page');
const CU_DOING = { 'b.open': () => t('Opening a page'), 'b.navigate': () => t('Going to a page'), 'b.snapshot': CU_LOOK, 'b.screenshot': CU_LOOK, 'b.find': CU_LOOK, 'b.read': () => t('Reading the page'), 'b.logs': () => t('Reading the logs'), 'b.request': () => t('Reading the logs'), 'b.tabs': () => t('Looking at the tabs'), 'b.click': () => t('Clicking'), 'b.type': () => t('Typing'), 'b.select': () => t('Choosing in a list'), 'b.keys': () => t('Pressing keys'), 'b.scroll': () => t('Scrolling'), 'b.upload': () => t('Uploading a file'), 'b.downloads': () => t('Looking at the downloads'), 'b.login': () => t('Signing in with a saved login'), 'b.saveLogin': () => t('Waiting for you to save a login'), 'b.yourTurn': () => t('Your turn: waiting for you in her browser'), 'b.unlock': () => t('Your turn: unlock your password manager in its own window'), 'b.relock': () => t('Locking your password manager again'), 'b.logins': () => t('Looking at the saved logins'), 'b.forgetLogin': () => t('Removing a saved login'), 'd.click': () => t('Clicking on the desktop'), 'd.type': () => t('Typing on the desktop'), 'd.keys': () => t('Pressing desktop keys'), 'd.scroll': () => t('Scrolling the desktop'), 'd.drag': () => t('Dragging on the desktop'), 'd.launch': () => t('Opening a desktop app') };
function hideBadge() {
  $('#cu-badge').hidden = true;
  cuBadge.deviceId = '';
  cuBadge.paused = false;
  clearTimeout(cuBadge.timer);
}
function showBadge(ev) {
  const b = $('#cu-badge');
  cuBadge.deviceId = ev.deviceId;
  const who = currentIdentity().name || t('Sara');
  const where = cuSettings.names[ev.deviceId] || t('your computer');
  if (ev.paused !== undefined) cuBadge.paused = ev.paused === true;
  b.classList.toggle('paused', cuBadge.paused);
  const tx = $('#cu-badge-text');
  tx.dataset.raw = '';
  tx.textContent = cuBadge.paused
    ? t('Paused: you took over in her browser on {computer}. Press Resume there to let her go on.', { computer: where })
    : t('{name} is working in her browser on {computer}: {doing}', { name: who, computer: where, doing: (CU_DOING[ev.op] ?? (() => t('Working')))() });
  b.hidden = false;
  clearTimeout(cuBadge.timer);
  // No news for 30 seconds (and not paused): she's done there for now.
  if (!cuBadge.paused) cuBadge.timer = setTimeout(hideBadge, 30_000);
}
$('#cu-badge-stop').addEventListener('click', async () => {
  const id = cuBadge.deviceId;
  hideBadge();
  hideLiveView();
  if (state.streaming) $('#stop')?.click();
  if (id) await api(`/hands/${encodeURIComponent(id)}/stop`, { method: 'POST', body: {} }).catch(() => {});
});

// The live view: the newest frame of the computer she is using for this conversation (memory only on the server).
const liveView = { deviceId: '', n: 0, timer: 0, busy: false };
function hideLiveView() {
  $('#cu-live').hidden = true;
  liveView.deviceId = '';
  liveView.n = 0;
  clearTimeout(liveView.timer);
}
async function onComputerEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  const mine = !ev.conversationId || ev.conversationId === state.currentId;
  if (onHandsFreeEvent(ev)) return;
  // 3.5 (PC tools): a command on the owner's computer: the live panel with its output and Stop.
  if (ev.run) {
    onPcRunEvent(ev, state.currentId, { stop: async (id) => { if (state.streaming) $('#stop')?.click(); await api(`/hands/${encodeURIComponent(id)}/stop`, { method: 'POST', body: {} }).catch(() => {}); } });
    return;
  }
  if (ev.stopped || ev.state === 'offline') {
    if (ev.deviceId === cuBadge.deviceId) hideBadge();
    if (ev.deviceId === liveView.deviceId) hideLiveView();
    if (!document.querySelector('[data-page="co-computer"]').hidden) void loadComputer();
    return;
  }
  if (ev.state === 'online' && !document.querySelector('[data-page="co-computer"]').hidden) void loadComputer();
  if ((ev.working && mine) || (ev.paused !== undefined && (mine || ev.deviceId === cuBadge.deviceId))) showBadge(ev);
  if (!ev.frame || ev.conversationId !== state.currentId || liveView.busy) return;
  liveView.busy = true;
  try {
    const f = await api(`/computer/frame/${encodeURIComponent(ev.deviceId)}?after=${ev.deviceId === liveView.deviceId ? liveView.n : 0}`);
    if (!f.image) return;
    liveView.deviceId = ev.deviceId;
    liveView.n = f.n;
    $('#cu-live-img').src = f.image;
    $('#cu-live-text').textContent = t('Sara is using the {brand} browser on your computer.');
    $('#cu-live').hidden = false;
    clearTimeout(liveView.timer);
    // No new picture for two minutes: the view folds away (the last frame is in Runs).
    liveView.timer = setTimeout(hideLiveView, 120_000);
  } catch {
    /* the next frame tries again */
  } finally {
    liveView.busy = false;
  }
}
$('#cu-live-stop').addEventListener('click', async () => {
  const id = liveView.deviceId;
  hideLiveView();
  if (state.streaming) $('#stop')?.click();
  if (id) await api(`/hands/${encodeURIComponent(id)}/stop`, { method: 'POST', body: {} }).catch(() => {});
});
$('#cu-live-big').addEventListener('click', () => {
  const big = $('#cu-live').classList.toggle('big');
  $('#cu-live-big').textContent = big ? t('Smaller') : t('Bigger');
});

// ---------- Phase 68: several Saras in one app ----------
// The desktop and phone apps keep a list of Sara servers, each with its own sign-in (kept by the
// app, never by this page). The page only shows the list and asks the app to switch, add, rename
// or remove; it never sees another server's sign-in.
// `var` and a function: boot() can ask before this part of the file has run.
var nativeServersMade;
function nativeServersApi() {
  if (nativeServersMade !== undefined) return nativeServersMade;
  nativeServersMade = makeNativeServers();
  return nativeServersMade;
}
function makeNativeServers() {
  const d = window.SaraDesktop;
  const ph = window.SaraPhone;
  const parse = (r) => (typeof r === 'string' ? JSON.parse(r) : r);
  if (d?.call) {
    return {
      kind: 'desktop',
      list: () => d.call('servers'),
      use: (id) => d.call('useServer', { id }),
      add: () => d.call('addServer'),
      remove: (id) => d.call('removeServer', { id }),
      rename: (id, name) => d.call('renameServer', { id, name }),
      report: (name) => d.call('serverName', { name }),
    };
  }
  if (ph?.servers) {
    return {
      kind: 'phone',
      list: async () => parse(ph.servers()),
      use: async (id) => ph.useServer(id),
      add: async () => ph.addServer(),
      remove: async (id) => ph.removeServer(id),
      rename: async (id, name) => ph.renameServer(id, name),
      report: async (name) => ph.serverName?.(name),
    };
  }
  return null;
}
let serversRenaming = '';

/** Shows the header switcher once there's more than one Sara in this app. */
async function renderServers() {
  if (!nativeServersApi()) return;
  const r = await Promise.race([nativeServersApi().list(), new Promise((res) => setTimeout(() => res(null), 3000))]).catch(() => null);
  const list = Array.isArray(r?.servers) ? r.servers : [];
  const cur = list.find((x) => x.active) ?? list[0];
  $('#server-btn').hidden = list.length < 2;
  if (cur) $('#server-btn-name').textContent = `${cur.emoji ? `${cur.emoji} ` : ''}${cur.name}`;
  // U2.11: unread messages on the other servers, on the switch button.
  const others = list.filter((x) => !x.active).reduce((n, x) => n + (x.unread > 0 ? x.unread : 0), 0);
  const sc = $('#server-btn-count');
  if (sc) {
    sc.hidden = !others;
    sc.textContent = others > 99 ? '99+' : String(others || '');
    if (others) sc.setAttribute('aria-label', t('{n} unread', { n: others }));
  }
  const ul = $('#servers-list');
  ul.replaceChildren(
    ...list.map((x) => {
      const li = el('li');
      const who = el('span', '', `${x.emoji ? `${x.emoji} ` : ''}${x.name}`);
      const where = el('span', 'muted small', x.host ?? '');
      if (x.host) where.title = x.host; // the whole address when a phone shortens it
      if (x.unread > 0) {
        const pill = el('span', 'srv-count', x.unread > 99 ? '99+' : String(x.unread));
        pill.setAttribute('aria-label', t('{n} unread', { n: x.unread }));
        who.append(' ', pill);
      }
      li.append(who, where);
      if (x.active) li.append(el('span', 'badge', t('In use')));
      else li.append(btn(t('Switch'), async () => {
        $('#servers-status').textContent = t('Switching…');
        await nativeServersApi().use(x.id);
      }, false));
      // UI cleanup (wave 2): Rename and Remove wait behind ⋯, so each row has one clear button.
      const box = el('span', 'tidy-overflow');
      box.append(btn(t('Rename'), () => {
        serversRenaming = x.id;
        $('#servers-name').value = x.name;
        $('#servers-rename-row').hidden = false;
        $('#servers-name').focus();
      }));
      const rm = btn(t('Remove'), async () => {
        if (!confirm(t('Remove {name} from this app? It signs out of that server only; its conversations stay on it.', { name: x.name }))) return;
        await nativeServersApi().remove(x.id);
        await renderServers();
      });
      rm.classList.add('danger-text');
      box.append(rm);
      const more = el('button', 'ghost small tidy-more-btn', '⋯');
      more.type = 'button';
      more.title = t('More actions');
      more.setAttribute('aria-label', t('More actions'));
      more.dataset.moreId = `srv-${x.id}`;
      overflowMenu(more, box);
      li.append(more, box);
      return li;
    }),
  );
  if (cur) {
    $('#servers-computer').textContent = nativeServersApi().kind === 'desktop'
      ? t('{name} (the server in use) can use this computer: the microphone in calls and the files you pick. They follow the server you switch to. Message notifications come from every server here.', { name: cur.name })
      : t('Notifications come from every server here; tapping one opens the right one. The microphone, camera and location go only to the one in use ({name}).', { name: cur.name });
  }
}
function openServers() {
  if (!nativeServersApi()) return;
  $('#servers-rename-row').hidden = true;
  $('#servers-status').textContent = '';
  void renderServers();
  $('#servers-dialog').showModal();
}
async function serversSignedIn(name) {
  if (!nativeServersApi()) return;
  if (name) await Promise.resolve(nativeServersApi().report(name)).catch(() => {});
  await renderServers();
}
if (nativeServersApi()) {
  $('#server-btn').addEventListener('click', openServers);
  $('#servers-add').addEventListener('click', () => {
    $('#servers-dialog').close();
    void nativeServersApi().add();
  });
  $('#servers-rename-save').addEventListener('click', async () => {
    const name = $('#servers-name').value.trim();
    if (!name || !serversRenaming) return;
    await nativeServersApi().rename(serversRenaming, name);
    $('#servers-rename-row').hidden = true;
    saved($('#servers-dialog'));
    await renderServers();
  });
  // The app calls this when its list changed (added from a pairing link, renamed elsewhere).
  window.saraServersChanged = () => void renderServers();
}

// Offer the desktop app (web browser on a Mac or Windows computer, when the server has the file).
async function loadDesktopGet() {
  const box = $('#desktop-get');
  const ua = navigator.userAgent;
  const kind = /Windows/.test(ua) ? 'windows' : /Macintosh|Mac OS X/.test(ua) && navigator.maxTouchPoints < 2 ? 'mac' : '';
  if (!kind || window.SaraDesktop || /\bSaraPhone\/\d/.test(ua)) return void (box.hidden = true);
  const apps = await api('/desktop-apps').catch(() => null);
  const f = apps?.[kind];
  if (!f) return void (box.hidden = true);
  const mb = Math.max(1, Math.round(f.size / 1048576));
  $('#desktop-get-link').href = `/api/desktop-apps/${kind}`;
  $('#desktop-get-link').textContent = kind === 'mac' ? t('Download for Mac') : t('Download for Windows');
  $('#desktop-get-how').textContent = kind === 'mac'
    ? t(`${mb} MB · open it and drag Sara to Applications`)
    : t(`${mb} MB · open it and Sara installs herself (no admin needed)`);
  box.hidden = false;
}

// ---------- Phase 37: things to do together ----------
const together = { data: null, list: 'music', pending: null };
async function openTogether() {
  together.data = await api('/together').catch(() => null);
  if (!together.data) return;
  $('#tog-topic-row').hidden = true;
  pickCards($('#tog-activities'), together.data.activities, null, (id) => pickActivity(id));
  renderTogetherLists();
  $('#tog-status').textContent = '';
  $('#together-dialog').showModal();
}
function renderTogetherLists() {
  const d = together.data;
  $('#tog-tabs').replaceChildren(
    ...d.lists.map((l) => {
      const b = el('button', `tab${l.id === together.list ? ' active' : ''}`, `${l.emoji} ${t(l.label)}`);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(l.id === together.list));
      b.addEventListener('click', () => {
        together.list = l.id;
        renderTogetherLists();
      });
      return b;
    }),
  );
  const cur = d.lists.find((l) => l.id === together.list);
  $('#tog-new').placeholder = ({ music: t('e.g. Clair de Lune – Debussy'), reading: t('e.g. The Hobbit – Tolkien'), watch: t('e.g. The Bear') })[together.list] ?? '';
  const items = d.items.filter((x) => x.list === together.list);
  $('#tog-items').replaceChildren(
    ...(items.length
      ? items.map((x) => {
          const li = el('li', x.doneAt ? 'done' : '');
          const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: Boolean(x.doneAt) });
          cb.title = t('Done');
          cb.addEventListener('change', async () => {
            together.data = await api(`/together/items/${x.id}`, { method: 'PUT', body: { done: cb.checked } });
            renderTogetherLists();
          });
          const who = el('span', 'muted small', x.addedBy === 'her' ? t('her pick') : '');
          const del = el('button', 'ghost small', '✕');
          del.type = 'button';
          del.title = t('Remove');
          del.addEventListener('click', async () => {
            together.data = await api(`/together/items/${x.id}`, { method: 'DELETE' });
            renderTogetherLists();
          });
          li.append(cb, el('span', 'tg-title', x.title), who, del);
          return li;
        })
      : [el('li', 'muted small', t(`Nothing on ${cur?.label ?? 'this list'} yet.`))]),
  );
}
$('#tog-add').addEventListener('click', async () => {
  const title = $('#tog-new').value.trim();
  if (!title) return;
  try {
    together.data = await api('/together/items', { method: 'POST', body: { list: together.list, title } });
    $('#tog-new').value = '';
    renderTogetherLists();
  } catch (err) {
    $('#tog-status').textContent = err.message;
  }
});
$('#tog-new').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#tog-add').click();
  }
});
function pickActivity(id) {
  const act = together.data.activities.find((x) => x.id === id);
  if (!act) return;
  markCard($('#tog-activities'), id);
  together.pending = act;
  if (act.topic) {
    $('#tog-topic-label').firstChild.textContent = `${t(act.topic)} `;
    $('#tog-topic').value = '';
    $('#tog-topic-row').hidden = false;
    $('#tog-topic').focus();
  } else void startActivity(act, '');
}
$('#tog-topic-go').addEventListener('click', () => together.pending && void startActivity(together.pending, $('#tog-topic').value.trim()));
$('#tog-topic').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#tog-topic-go').click();
  }
});
async function startActivity(act, topic) {
  if (state.streaming) return ($('#tog-status').textContent = t('Wait for her reply first.'));
  if (act.id === 'watch-along' && !topic) return ($('#tog-status').textContent = t("Say what you're watching first."));
  if (!state.currentId) {
    const conv = await api('/conversations', { method: 'POST', body: {} });
    state.conversations.unshift(conv);
    state.currentId = conv.id;
    state.conv = conv;
    renderConvSummary();
    $('#chat-title').textContent = conv.title;
    renderConversations();
  }
  try {
    const r = await api(`/conversations/${state.currentId}/together`, { method: 'POST', body: { kind: act.id, topic } });
    state.conv.together = r.activity;
  } catch (err) {
    return ($('#tog-status').textContent = err.message);
  }
  $('#together-dialog').close();
  renderTogetherBar();
  send(act.id === 'watch-along' ? `I'm watching ${topic}. Watch along with me?` : topic && act.id === 'trivia' ? `Let's do some trivia about ${topic}!` : topic && act.id === 'story' ? `Let's write a story together: ${topic}.` : act.start);
}
function renderTogetherBar() {
  const a = state.conv?.together;
  const act = a && together.data?.activities.find((x) => x.id === a.kind);
  $('#together-bar').hidden = !a;
  if (a) $('#together-now').textContent = `${act?.emoji ?? '🎲'} ${act ? t(act.label) : t('Doing something together')}${a.topic ? `: ${a.topic}` : ''}`;
}
$('#together').addEventListener('click', () => void openTogether());
// N5b: car mode (web/car-mode.js).
$('#car-mode-open').addEventListener('click', () => {
  $('#composer-menu').hidden = true;
  setCar(true);
});
// G3: + → Plan first… puts /plan in the box (she reads and plans; Go runs it).
$('#plan-first').addEventListener('click', () => {
  $('#composer-menu').hidden = true;
  $('#composer-plus').setAttribute('aria-expanded', 'false');
  $('#composer-plus').classList.remove('on');
  const input = $('#input');
  if (!planCommand(input.value)) input.value = `/plan ${input.value.trim()}`.replace(/\s+$/, ' ');
  input.dispatchEvent(new Event('input'));
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
});
initCarMode({ talk: () => $('#mic').click(), recording: () => Boolean(voice.mic.recording), voiceReady: () => !$('#mic').hidden && voice.canHear !== false });
$('#together-end').addEventListener('click', async () => {
  if (!state.currentId) return;
  await api(`/conversations/${state.currentId}/together`, { method: 'DELETE' }).catch(() => {});
  state.conv.together = null;
  renderTogetherBar();
});

// ---------- Phase 39: the team she leads ----------
const team = { data: null, current: null, timer: null, hModel: null };
const STATUS_WORDS = { planning: 'Planning', running: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Problems', stopped: 'Stopped', limit: 'Hit a limit', interrupted: 'Interrupted', waiting: 'Waiting', skipped: 'Skipped' };
const chip = (s) => el('span', `chip ${s}`, t(STATUS_WORDS[s] ?? s));
async function openTeam(taskId) {
  await loadTeam();
  // EC12: the Crews section of the Team dialog (web/crews.js).
  void loadCrews();
  // S8: the Team runs section (web/team-runs.js).
  void loadTeamRuns();
  // C10: the Workers that stay section (web/workers.js).
  void loadWorkers();
  if (taskId) team.current = taskId;
  else team.current ??= team.data?.tasks[0]?.id ?? null;
  await renderTeamDetail();
  if (!$('#team').open) $('#team').showModal();
}
async function loadTeam() {
  team.data = await api('/team').catch(() => null);
  if (!team.data) return;
  const d = team.data;
  $('#team-tasks').replaceChildren(
    ...(d.tasks.length
      ? d.tasks.map((tk) => {
          const li = el('li');
          const b = el('button');
          b.type = 'button';
          b.setAttribute('aria-current', String(tk.id === team.current));
          const top = el('span', 'who');
          top.append(el('strong', '', `#${tk.id}`), chip(tk.status));
          b.append(top, el('span', 'goal', tk.workflow?.issue ? `${tk.workflow.issue.repo}#${tk.workflow.issue.number}: ${tk.workflow.issue.title}` : tk.goal));
          b.addEventListener('click', async () => {
            team.current = tk.id;
            for (const x of $('#team-tasks').querySelectorAll('button')) x.setAttribute('aria-current', 'false');
            b.setAttribute('aria-current', 'true');
            await renderTeamDetail();
          });
          li.append(b);
          return li;
        })
      : [emptyState('team', t('No team tasks yet.'), 'li')]),
  );
  // With no tasks the list and the detail column are one empty card (UI cleanup, wave 2).
  $('#team-tasks').closest('.team-cols')?.classList.toggle('is-empty', !d.tasks.length);
  // Helpers, the add form and limits.
  $('#team-helpers').replaceChildren(
    ...d.helpers.map((h) => {
      const c = el('div', 'card');
      c.append(el('strong', '', `${h.emoji} ${h.custom ? h.name : t(h.name)}`), el('span', 'muted', t(h.blurb)), el('small', 'muted', `${t('Model')}: ${h.modelLabel ?? t('default')} · ${t('Tools')}: ${h.tools.join(', ')}`));
      if (h.custom) {
        const del = el('button', 'ghost small del', '✕');
        del.type = 'button';
        del.title = t('Remove this helper');
        del.addEventListener('click', async () => {
          await api('/team/settings', { method: 'PUT', body: { helpers: d.custom.filter((x) => x.id !== h.id) } });
          await loadTeam();
        });
        c.append(del);
      }
      return c;
    }),
  );
  const role = $('#team-h-role');
  if (!role.options.length) role.append(...d.roles.map((r) => new Option(`${r.emoji} ${t(r.id[0].toUpperCase() + r.id.slice(1))}`, r.id)));
  const showTools = () => {
    const r = d.roles.find((x) => x.id === role.value);
    $('#team-h-tools').replaceChildren(
      ...d.tools
        .filter((n) => !/^(remind|todo|note|team_|change_outfit|shared_list|send_photo)/.test(n))
        .map((n) => {
          const l = el('label');
          const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: n, checked: r?.tools.includes(n) });
          l.append(cb, document.createTextNode(n));
          return l;
        }),
    );
  };
  role.onchange = showTools;
  showTools();
  if (!team.hModel) {
    team.hModel = modelPick(t('Same as its job'), null);
    $('#team-h-model').replaceChildren(team.hModel.sel, team.hModel.chooser.el);
  }
  $('#team-l-min').value = String([15, 30, 60, 120].reduce((b, v) => (Math.abs(v - d.limits.minutes) < Math.abs(b - d.limits.minutes) ? v : b), 30));
  $('#team-l-tok').value = String([100000, 400000, 1000000, 3000000].reduce((b, v) => (Math.abs(v - d.limits.tokens) < Math.abs(b - d.limits.tokens) ? v : b), 400000));
  // Team budgets (wave 3): pick-lists; a limit saved earlier that isn't in the list is added to it.
  const usdSel = $('#team-l-usd');
  const usd = d.limits.usd ? String(d.limits.usd) : '';
  if (usd && ![...usdSel.options].some((o) => o.value === usd)) usdSel.append(new Option(`$${usd}`, usd));
  usdSel.value = usd;
  $('#team-dot').hidden = !d.tasks.some((tk) => tk.status === 'running' || tk.status === 'planning');
}
async function renderTeamDetail() {
  const box = $('#team-detail');
  if (!team.current) return box.replaceChildren(...(team.data?.tasks.length ? [el('p', 'muted small', t('Pick a task from the list, or start one above.'))] : []));
  let v;
  try {
    v = await api(`/team/${team.current}`);
  } catch (err) {
    return box.replaceChildren(el('p', 'muted small', err.message));
  }
  const tk = v.task;
  const live = tk.status === 'running' || tk.status === 'planning' || tk.status === 'waiting';
  const names = new Map((team.data?.helpers ?? []).map((h) => [h.id, h]));
  names.set('lead', { name: state.persona?.name || currentIdentity().name || t('Sara'), emoji: '⭐' });
  const head = el('div', 'head');
  head.append(el('strong', '', `#${tk.id}`), chip(tk.status), el('small', 'muted', `${t('Reading and writing used: about {pct}% of its limit', { pct: Math.min(100, Math.round((100 * tk.tokens) / Math.max(1, tk.limits.tokens))) })}${tk.limits.usd ? ` · ${t('spending limit {usd}', { usd: `$${tk.limits.usd.toFixed(2)}` })}` : ''} · ${t('time limit {n} min', { n: tk.limits.minutes })}`));
  // Phase 52: what it used (real counts where the models report them), and carrying on past a limit.
  if (tk.usage?.tokens) head.append(el('small', 'muted team-usage', usageWords(tk.usage)));
  if (tk.status === 'limit') head.append(continueButton(`/team/${tk.id}/continue`, () => void renderTeamDetail()));
  if (live) {
    const stop = el('button', 'ghost small', t('Stop the task'));
    stop.type = 'button';
    stop.addEventListener('click', async () => {
      await api(`/team/${tk.id}/stop`, { method: 'POST' });
      void renderTeamDetail();
    });
    head.append(stop);
  }
  // An issue task shows the issue; the full task text (with its instructions) folds away.
  let goal = el('p', 'small', tk.goal);
  if (tk.workflow?.issue) {
    const i = tk.workflow.issue;
    goal = el('div');
    const head = el('p', 'small');
    head.append(document.createTextNode(`${t('GitHub issue')} `), Object.assign(document.createElement('a'), { href: i.url, target: '_blank', rel: 'noopener', textContent: `${i.repo}#${i.number}` }), document.createTextNode(`: ${i.title}`));
    const full = document.createElement('details');
    full.className = 'goal-full';
    full.append(el('summary', '', t('Full task')), el('p', '', tk.goal));
    goal.append(head, full);
  }
  // Approvals waiting for you.
  const approvals = v.approvals.map((ap) => {
    // Phase 80: a helper's command tried in a sandbox copy: Apply / Discard / Run for real.
    if (ap.sandbox) {
      const row = el('div', 'team-approval');
      row.append(el('span', '', `✋ ${ap.helper}`));
      row.append(
        teamSandboxRow(ap, async (approved, how) => {
          await api(`/approvals/${ap.id}`, { method: 'POST', body: { approved, how } }).catch(() => {});
          void renderTeamDetail();
        }),
      );
      return row;
    }
    const row = el('div', 'team-approval');
    row.append(el('span', '', `✋ ${ap.helper} ${t('wants to')}: ${ap.summary}`));
    for (const [label, yes] of [[t('Allow'), true], [t('Decline'), false]]) {
      const b = el('button', yes ? 'small' : 'ghost small', label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        await api(`/approvals/${ap.id}`, { method: 'POST', body: { approved: yes } }).catch(() => {});
        void renderTeamDetail();
      });
      row.append(b);
    }
    return row;
  });
  // Phase 40: a workflow waiting at a checkpoint (the plan; opening the pull request).
  if (tk.checkpoint && tk.status === 'waiting') {
    const cp = el('div', 'team-checkpoint');
    cp.append(el('strong', '', tk.checkpoint.kind === 'plan' ? `✋ ${t('Her plan: go on?')}` : `✋ ${t('Open the pull request?')}`), el('pre', '', tk.checkpoint.text));
    const acts = el('div', 'acts');
    for (const [label, d, cls] of [[t('Go on'), 'go', 'small'], [t("Go on, don't ask again"), 'skip', 'ghost small'], [t('Stop'), 'stop', 'ghost small']]) {
      const b = el('button', cls, label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        await api(`/team/${tk.id}/checkpoint`, { method: 'POST', body: { decision: d } }).catch((err) => alert(err.message));
        void renderTeamDetail();
      });
      acts.append(b);
    }
    cp.append(acts);
    approvals.unshift(cp);
  }
  if (tk.workflow?.prUrl) {
    const link = Object.assign(document.createElement('a'), { href: tk.workflow.prUrl, target: '_blank', rel: 'noopener', textContent: `🔀 ${t('The pull request')}` });
    approvals.unshift(link);
  }
  const steps = el('ol', 'team-steps');
  for (const s of tk.steps) {
    const h = names.get(s.helper);
    const li = el('li', s.status);
    const who = el('div', 'who');
    who.append(el('strong', '', `${h?.emoji ?? '•'} ${h?.name ?? s.helper}`), el('span', '', s.title), chip(s.status));
    li.append(who);
    if (s.because) li.append(el('span', 'because', `↩ ${t(s.because)}`));
    if (s.report) {
      const det = document.createElement('details');
      det.open = s.status === 'failed';
      det.append(el('summary', 'small', t('Report')), el('div', 'report', s.report));
      if (s.unverified.length) det.append(el('small', 'muted', `⚠ ${t('Left out (no receipt)')}: ${s.unverified.join(' ')}`));
      li.append(det);
    }
    if (s.receipts.length) {
      const ul = el('ul', 'rc');
      for (const r of s.receipts.slice(-8)) {
        const code = /^\[(exit code \w+)/.exec(r.output)?.[1];
        const bad = r.status !== 'ok' || (code && code !== 'exit code 0');
        ul.append(el('li', bad ? 'bad' : '', `${r.summary}${code ? ` → ${code}` : r.status !== 'ok' ? ` → ${r.status}` : ''}`));
      }
      li.append(ul);
    }
    if (live && (s.status === 'running' || s.status === 'waiting')) {
      const acts = el('div', 'acts');
      const msg = el('button', 'ghost small', t('Message…'));
      msg.type = 'button';
      msg.title = t('Redirect this helper: your message reaches it before its next move.');
      msg.addEventListener('click', () => {
        const row = el('div', 'add-row');
        const inp = Object.assign(document.createElement('input'), { maxLength: 2000, placeholder: t('e.g. Use the existing CSS variables') });
        const send = el('button', 'small', t('Send'));
        send.type = 'button';
        send.addEventListener('click', async () => {
          if (!inp.value.trim()) return;
          await api(`/team/${tk.id}/steps/${s.id}/message`, { method: 'POST', body: { text: inp.value } }).catch((err) => alert(err.message));
          row.remove();
        });
        row.append(inp, send);
        li.append(row);
        inp.focus();
      });
      acts.append(msg);
      if (s.status === 'running') {
        const stop = el('button', 'ghost small', t('Stop this helper'));
        stop.type = 'button';
        stop.addEventListener('click', () => api(`/team/${tk.id}/steps/${s.id}/stop`, { method: 'POST' }));
        acts.append(stop);
      }
      li.append(acts);
    }
    steps.append(li);
  }
  const log = document.createElement('details');
  log.open = live;
  const ul = el('ul', 'team-log');
  for (const l of v.log.slice(-40)) ul.append(el('li', '', `${new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ${l.text}`));
  log.append(el('summary', 'small', t('Log')), ul);
  const parts = [head, goal, ...approvals, steps, log];
  if (tk.report && !live) {
    const open = el('button', 'ghost small', t('Open the conversation'));
    open.type = 'button';
    open.addEventListener('click', async () => {
      $('#team').close();
      await openConversation(tk.conversationId);
    });
    parts.splice(2, 0, open);
  }
  box.replaceChildren(...parts);
  if (live) ul.scrollTop = ul.scrollHeight;
}
$('#open-team').addEventListener('click', () => void openTeam());
$('#team-start').addEventListener('click', async () => {
  const goal = $('#team-goal').value.trim();
  if (goal.length < 8) return ($('#team-msg').textContent = t('Describe the task in a sentence or two.'));
  $('#team-start').disabled = true;
  try {
    // Phase 52: an optional budget for this task (tokens and/or dollars), picked from two lists (empty = the usual limits).
    const limits = { ...($('#team-budget-tok').value ? { tokens: Number($('#team-budget-tok').value) } : {}), ...($('#team-budget-usd').value ? { usd: Number($('#team-budget-usd').value) } : {}) };
    const tk = await api('/team', { method: 'POST', body: { goal, ...(Object.keys(limits).length ? { limits } : {}), ...(state.currentId && state.conv?.mode === 'coding' ? { conversationId: state.currentId } : {}) } });
    $('#team-goal').value = '';
    $('#team-budget-tok').value = '';
    $('#team-budget-usd').value = '';
    $('#team-msg').textContent = t('Started. She is making a plan…');
    team.current = tk.id;
    await loadTeam();
    await renderTeamDetail();
  } catch (err) {
    $('#team-msg').textContent = err.message;
  }
  $('#team-start').disabled = false;
});
$('#team-h-add').addEventListener('click', async () => {
  const name = $('#team-h-name').value.trim();
  if (!name) return ($('#team-msg').textContent = t('Give the helper a name.'));
  const tools = [...$('#team-h-tools').querySelectorAll('input:checked')].map((x) => x.value);
  const helper = { name, role: $('#team-h-role').value, instructions: $('#team-h-instr').value.trim(), tools, ...(team.hModel?.value() ? { model: team.hModel.value() } : {}) };
  try {
    await api('/team/settings', { method: 'PUT', body: { helpers: [...(team.data?.custom ?? []), helper] } });
    $('#team-h-name').value = '';
    $('#team-h-instr').value = '';
    $('#team-msg').textContent = `${t('Added')} ${name}.`;
    await loadTeam();
  } catch (err) {
    $('#team-msg').textContent = err.message;
  }
});
$('#team-l-save').addEventListener('click', async () => {
  await api('/team/settings', { method: 'PUT', body: { limits: { minutes: Number($('#team-l-min').value), tokens: Number($('#team-l-tok').value), usd: $('#team-l-usd').value ? Number($('#team-l-usd').value) : null } } });
  $('#team-msg').textContent = t('Saved');
});
// Live: refresh the open window; a dot on the Team button while one runs; ask when a helper waits for an OK.
function onTeamEvent(task) {
  $('#team-dot').hidden = !(task.status === 'running' || task.status === 'planning');
  if (task.approvals && !$('#team').open) notify(t('Your team needs an OK'), t('Open Team to allow or decline the next step.'));
  if (!$('#team').open) return;
  clearTimeout(team.timer);
  team.timer = setTimeout(async () => {
    await loadTeam();
    if (team.current === task.id || !team.current) {
      team.current = task.id;
      await renderTeamDetail();
    }
  }, 400);
}

// ---------- Phase 40: coding projects, issues → workflows, checkpoints ----------
let codeProjectsLoad = 0;
async function loadCodeProjects(fresh = false) {
  const generation = ++codeProjectsLoad;
  const sel = $('#pj-ws');
  if (!sel.options.length) {
    const names = [...new Set(['main', ...(state.conversations ?? []).map((c) => c.workspace).filter(Boolean)])];
    sel.replaceChildren(...names.map((n) => new Option(n, n)));
  }
  const ws = sel.value || 'main';
  const isCurrent = () => generation === codeProjectsLoad && (sel.value || 'main') === ws;
  const box = $('#pj-list');
  box.replaceChildren(el('p', 'muted small', t('Looking…')));
  let v;
  try {
    v = await api(`/code-projects?workspace=${encodeURIComponent(ws)}${fresh ? '&fresh=1' : ''}`);
  } catch (err) {
    if (!isCurrent()) return;
    return box.replaceChildren(el('p', 'muted small', err.message));
  }
  if (!isCurrent()) return;
  if (!v.projects.length) return box.replaceChildren(emptyState({ icon: 'project', text: t('No code here yet. When a repository is in this workspace (cloned, or made in a coding conversation), she learns it.'), howto: true }));
  box.replaceChildren(
    ...v.projects.map((k) => {
      const f = k.facts;
      const card = el('div', 'pj-card');
      card.append(el('h4', '', `${f.name}${k.path !== '.' ? ` (${k.path})` : ''}`));
      if (f.repo) card.append(el('span', 'muted', `GitHub ${f.repo}${f.defaultBranch ? ` · ${f.defaultBranch}` : ''}`));
      if (f.languages.length) card.append(el('span', '', `${t('Languages')}: ${f.languages.join(', ')}`));
      const cmds = Object.entries(f.commands);
      if (cmds.length) {
        const line = el('span', '', `${t('Commands')}: `);
        cmds.forEach(([n, c], i) => line.append(document.createTextNode(`${i ? ' · ' : ''}${n} `), el('code', '', c)));
        card.append(line);
      }
      if (f.conventions.length) card.append(el('span', 'muted', `${t('Conventions')}: ${f.conventions.join('; ')}`));
      const notes = el('ul', 'pj-notes');
      const add = el('div', 'add-row');
      const kind = document.createElement('select');
      kind.append(...['decision', 'convention', 'command', 'note'].map((x) => new Option(t(x[0].toUpperCase() + x.slice(1)), x)));
      const inp = Object.assign(document.createElement('input'), { maxLength: 500, placeholder: t('e.g. Run npm run build before the tests') });
      const go = el('button', 'ghost small', t('Add note'));
      go.type = 'button';
      const noteStatus = el('p', 'muted small');
      noteStatus.setAttribute('role', 'status');
      noteStatus.setAttribute('aria-live', 'polite');
      let noteBusy = false;
      function noteControls() {
        for (const control of [kind, inp, go, ...notes.querySelectorAll('button')]) control.disabled = noteBusy;
      }
      async function writeNote(action) {
        if (noteBusy || !isCurrent()) return;
        noteBusy = true;
        noteStatus.textContent = '';
        noteControls();
        try { await action(); }
        catch (err) { if (isCurrent()) noteStatus.textContent = err.message; }
        finally { noteBusy = false; noteControls(); }
      }
      function renderNotes() {
        notes.replaceChildren(...k.notes.map((n) => {
          const li = el('li');
          const del = el('button', 'ghost small', '✕');
          del.type = 'button';
          del.title = t('Remove this note');
          del.addEventListener('click', () => writeNote(async () => {
            await api(`/code-projects/notes/${n.id}`, { method: 'DELETE' });
            if (!isCurrent()) return;
            k.notes = k.notes.filter(note => note.id !== n.id);
            renderNotes();
          }));
          li.append(el('span', '', `(${t(n.kind)}) ${n.text}`), del);
          return li;
        }));
        noteControls();
      }
      go.addEventListener('click', async () => {
        if (!inp.value.trim()) return;
        await writeNote(async () => {
          const note = await api('/code-projects/notes', { method: 'POST', body: { workspace: ws, path: k.path, kind: kind.value, text: inp.value } });
          if (!isCurrent()) return;
          k.notes = [...k.notes.filter(n => n.id !== note.id), note].sort((a, b) => a.id - b.id).slice(-40);
          inp.value = '';
          renderNotes();
        });
      });
      renderNotes();
      add.append(kind, inp, go);
      card.append(el('strong', 'small', t('Her notes')), notes, add, noteStatus, renderProjectLessonsK({ workspace: ws, path: k.path, lessons: k.lessons ?? [], api, t }), renderProjectCheckpoint({ workspace: ws, path: k.path, api, t }));
      return card;
    }),
  );
}
$('#pj-ws').addEventListener('change', () => loadCodeProjects());
$('#pj-refresh').addEventListener('click', () => loadCodeProjects(true));
// Phase 86: "Before you ship": red-team the chosen project (the plan with its budget comes first).
$('#pj-redteam').addEventListener('click', () => void openRedTeam({ workspace: $('#pj-ws').value || 'main' }));

async function loadTeamIssues() {
  const list = $('#team-issues');
  list.replaceChildren(el('li', 'muted small', t('Looking…')));
  const w = await api('/github-watch').catch((err) => ({ error: err.message, issues: [], repos: [] }));
  if (!w.issues?.length) return list.replaceChildren(el('li', 'muted small', w.error ?? (w.repos?.length ? t('No open issues.') : t('Watch a repository in Settings → GitHub to see its issues here, or type one below.'))));
  list.replaceChildren(
    ...w.issues.slice(0, 30).map((i) => {
      const li = el('li');
      const go = el('button', 'small', t('Start'));
      go.type = 'button';
      go.addEventListener('click', () => startIssue(i.repo, i.number));
      li.append(el('span', '', `${i.repo}#${i.number} ${i.title}`), go);
      return li;
    }),
  );
}
async function startIssue(repo, number) {
  $('#team-msg').textContent = t('Getting the repository ready…');
  try {
    const tk = await api('/team/from-issue', { method: 'POST', body: { repo, number, checkpoints: $('#team-cp').checked, pr: $('#team-pr').checked } });
    $('#team-msg').textContent = t('Started. She is making a plan…');
    team.current = tk.id;
    await loadTeam();
    await renderTeamDetail();
  } catch (err) {
    $('#team-msg').textContent = err.message;
  }
}
$('#team-issue').addEventListener('toggle', () => $('#team-issue').open && loadTeamIssues());
$('#team-i-go').addEventListener('click', () => {
  const repo = $('#team-i-repo').value.trim();
  const n = Number($('#team-i-num').value);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !(n > 0)) return ($('#team-msg').textContent = t('Type the repository as owner/name and the issue number.'));
  void startIssue(repo, n);
});

// Required disclosures and modal focus boundaries take precedence over view navigation.
$('#skip-main').addEventListener('click', (e) => {
  e.preventDefault();
  if ($('#main').hidden || document.querySelector('dialog[open]:not(#today)')) return;
  const target = $('#today').open ? $('#today') : $('#chat');
  if (target.inert || target.hidden) return;
  target.focus();
});

// N5b: Share to Sara opens /#c=<new chat>&draft=<ready message>&docs=<library ids>.
function sharedDraft(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const draft = q.get('draft') ?? '';
  const docs = (q.get('docs') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 10);
  return draft || docs.length ? { draft, docs } : null;
}
async function applySharedDraft({ draft, docs }) {
  const kept = docs.length ? ((await api('/library').catch(() => null))?.docs ?? []) : [];
  for (const id of docs) {
    const name = kept.find((d) => d.id === id)?.name ?? `#${id}`;
    state.docs.push({ file: { name }, keep: true, uploaded: { id, name, keep: true } });
  }
  renderAttachments();
  $('#input').value = draft;
  autosize();
  $('#input').focus();
  // T207 (18): a shared link can go to Read later instead (nothing saved until Save).
  if (!docs.length) offerLaterFromShare(draft);
}
