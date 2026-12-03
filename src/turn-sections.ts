/**
 * C1 (the turn function, to the end): the sections of her instructions one turn reads (library,
 * project, recipes, skills) and which tools it offers (lean). Moved out of runTurnInner unchanged.
 */
import { type Provider } from './providers/types.ts';
import { isWorkChannel } from './safety.ts';
import { embedTarget, turnEmbedTarget } from './embeddings.ts';
import { isCloudModelName } from './model-names.ts';
import { projectSection } from './projectknow.ts';
import { librarySection } from './library/use.ts';
import { recipesSection } from './recipes.ts';
import { loadedSkills, SKILL_KEEP_MESSAGES, skillsSection } from './skill-tools.ts';
import { ensureLeanTables, familyOf, FIND_TOOLS, leanFor, leanOff, leanSettings, loadRows, writeLoad, type TurnTools } from './lean.ts';
import { planMode } from './work-plan.ts';
import { type Conversation, type StoredMessage } from './store.ts';
import { type Tool } from './tools/types.ts';
import { RunRecorder } from './runs.ts';
import { readTogetherPins } from './read-together.ts';
import { intentPins } from './intent/turn.ts';
import { type AppContext, type ChatEvent, type TurnOptions } from './chat.ts';

/**
 * C1: what she knows for this message, as sections of her instructions: her library, what she knows
 * about the project, recipes that fit, her skills (and one loaded up front when it clearly fits).
 * Moved unchanged out of runTurnInner; yields the skill event of an automatic pick.
 */
export async function* turnSections(app: AppContext, conv: Conversation, opts: TurnOptions, rec: RunRecorder, x: { text: string; userMsg: StoredMessage; tools: Tool[]; budget: number; workNow: boolean; external: boolean }): AsyncGenerator<ChatEvent, { libraryText: string | undefined; projectText: string | undefined; recipesText: string | undefined; skillsCatalog: Awaited<ReturnType<typeof skillsSection>> | undefined; turnSkills: Set<string>; autoSkill: string | undefined }> {
  const { store } = app;
  const { text, userMsg, tools, budget, workNow, external } = x;
  // Phase 44: what's in her library, what was shared in this chat, and passages for this message.
  const libraryText = conv.partner || opts.outside || !app.library || opts.replay || workNow ? undefined : await librarySection(app, conv, text).catch((err: Error) => (console.warn(`library: ${err.message}`), undefined));
  let projectText: string | undefined;
  if (!app.offRecord && conv.mode === 'coding' && app.projects && !opts.replay) {
    try {
      projectText = projectSection(app.projects.get(conv.workspace));
    } catch (err) {
      console.warn(`project knowledge: ${(err as Error).message}`);
    }
  }
  // Phase 50: recipes she saved that fit this request (coding conversations, up to two).
  const recipesText = conv.mode === 'coding' && !conv.partner && app.recipes && !opts.replay && tools.some((t) => t.spec.name === 'recipe_use') ? await recipesSection(app, conv.workspace, text).catch(() => undefined) : undefined;
  // Phase 96 (ST1, STAPLES §4.5): her skills. The catalog (names and what each is for) goes into
  // every turn of the owner's own conversations; one body is loaded up front when it clearly fits
  // (meaning score, margin over the next, size caps), once per conversation. Never in partner
  // chats, groups or turns from other apps; a branch keeps its recorded prompt.
  const skillsOffered = Boolean(app.skills) && tools.some((t) => t.spec.name === 'skill_use') && !conv.partner && !opts.group && !external && !opts.externalApp;
  const skillsCatalog = skillsOffered && !opts.replay ? await skillsSection(app, text).catch(() => undefined) : undefined;
  const turnSkills = skillsOffered ? loadedSkills(app, conv.id) : new Set<string>();
  let autoSkill: string | undefined;
  if (skillsOffered && !opts.replay && !opts.resume) {
    try {
      const target = turnEmbedTarget(app);
      const pick = await app.skills!.autoPick(text, { ...(target ? { target } : {}), loaded: turnSkills, historyBudgetChars: budget });
      if (pick) {
        const block = app.skills!.activation(pick);
        store.updateMessageMeta(userMsg.id, { autoSkill: { name: pick.name, scope: pick.scope, text: block } });
        app.skills!.markUsed(pick.scope, pick.name, 'auto', { conversationId: conv.id, runId: rec.on ? rec.id : null });
        turnSkills.add(pick.name);
        autoSkill = pick.name;
        yield { type: 'skill', name: pick.name, scope: pick.scope, how: 'auto' };
      }
    } catch (err) {
      console.warn(`skills: ${(err as Error).message}`);
    }
    // C6: a question about a topic she learned loads that knowledge skill (cited, with its date).
    if (!autoSkill && app.learnTopics) {
      try {
        const hit = await app.learnTopics.forQuestion(text, turnEmbedTarget(app), turnSkills);
        if (hit) {
          store.updateMessageMeta(userMsg.id, { autoSkill: { name: hit.view.name, scope: hit.view.scope, text: hit.block } });
          app.skills!.markUsed(hit.view.scope, hit.view.name, 'auto', { conversationId: conv.id, runId: rec.on ? rec.id : null });
          turnSkills.add(hit.view.name);
          autoSkill = hit.view.name;
          yield { type: 'skill', name: hit.view.name, scope: hit.view.scope, how: 'auto' };
        }
      } catch (err) {
        console.warn(`learn: ${(err as Error).message}`);
      }
    }
  }
  return { libraryText, projectText, recipesText, skillsCatalog, turnSkills, autoSkill };
}

/**
 * C1 (Phase 123 part A, LEAN §4.3, §4.4): which eligible tools are offered as schemas this turn, and
 * `writeLoads` for the loads it records. The run gate keeps checking the eligible list, so nothing
 * about permissions changes. Moved unchanged out of runTurnInner; `tools` comes back without
 * find_tools when the turn is not lean.
 */
export async function turnToolsFor(app: AppContext, conv: Conversation, opts: TurnOptions, x: { text: string; userMsg: StoredMessage; tools: Tool[]; provider: Provider; model: string; external: boolean; small?: boolean }) {
  const { store } = app;
  const { text, userMsg, provider, model, external } = x;
  let tools = x.tools;
  const leanSet = leanSettings(app).tools;
  const leanPlace = tools.length > 0 && !opts.group && !opts.outside && !external && !opts.externalApp && !conv.partner && !opts.noTools && provider.config.kind !== 'claude-code' && provider.config.kind !== 'grok-cli';
  let turnTools: TurnTools;
  {
    let loads: ReturnType<typeof loadRows> = [];
    let chatOff = false;
    try {
      ensureLeanTables(store.db);
      loads = loadRows(store.db, conv.id);
      chatOff = leanOff(store.db, conv.id);
    } catch {
      /* an off-record store */
    }
    const recentMsgs = store.messages(conv.id).slice(-SKILL_KEEP_MESSAGES);
    const skillText = [String((userMsg.meta?.autoSkill as { text?: string } | undefined)?.text ?? ''), ...recentMsgs.filter((m) => m.role === 'tool' && typeof m.meta?.skill === 'string').map((m) => m.content)].join('\n');
    const ownerTurnIds = store.messages(conv.id).filter((m) => m.role === 'user' && !m.meta?.steer).map((m) => m.id).reverse();
    turnTools = leanFor(leanSet, leanPlace ? tools : tools.filter((t) => t.spec.name !== FIND_TOOLS), { text, mode: conv.mode === 'coding' || isWorkChannel(conv.channel) || planMode(conv, opts) ? 'coding' : 'chat', local: provider.config.local === true && !isCloudModelName(model), turnId: userMsg.id, ownerTurnIds, skillText, goal: Boolean(opts.persist), permission: (n: string) => app.tools.permission(n, app.settings.get().toolPermissions), ...(!leanPlace || chatOff || opts.replay ? { force: 'off' as const } : x.small ? { force: 'on' as const } : {}) }, loads, [...loads.filter((r) => r.pinned).map((r) => r.tool), ...readTogetherPins(app, conv), ...intentPins(app, conv, opts, text)]);
    if (!turnTools.lean) tools = tools.filter((t) => t.spec.name !== FIND_TOOLS);
    // Z7: on top of the words, the few tools nearest to what the message means (the embedding model of
    // memory's meaning search; none, slow or failing = the words alone). A private chat only with an
    // embedding model on this computer; a replay offers what the run offered.
    const meaning = app.toolMeaning;
    if (meaning && turnTools.lean && text.trim() && !opts.replay) {
      const et = embedTarget(app);
      if (et && (!conv.private || (et.config.local === true && !isCloudModelName(et.model)))) {
        const meant = await meaning.pick(text, tools, new Set(turnTools.offered.keys())).catch(() => [] as string[]);
        if (meant.length) turnTools.add(meant, 'meant');
      }
    }
  }
  /** Writes this turn's loads (asked, ref, skill, find, used) to tool_loads; `n` = how many are written. */
  let loadsWritten = 0;
  const writeLoads = () => {
    if (!turnTools.lean || opts.replay) return;
    try {
      const at = app.now().toISOString();
      for (const [name, why] of turnTools.offered) if (why === 'asked' || why === 'ref' || why === 'skill') writeLoad(store.db, conv.id, name, familyOf(app.tools.get(name) ?? { spec: { name, description: '', parameters: {} } }).id, why, userMsg.id, at);
      for (const l of turnTools.loaded.slice(loadsWritten)) writeLoad(store.db, conv.id, l.name, familyOf(app.tools.get(l.name) ?? { spec: { name: l.name, description: '', parameters: {} } }).id, l.why, userMsg.id, at);
      loadsWritten = turnTools.loaded.length;
    } catch {
      /* off the record */
    }
  };
  writeLoads();
  return { turnTools, tools, writeLoads };
}
