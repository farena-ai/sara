// T190 (D4): which tools one real turn offers the model, so a test checks what reaches the model in a
// private chat (or a group, another app…) instead of reading chat.ts's filters as text.
import { runTurn, type TurnOptions } from '../../src/chat.ts';
import type { Conversation } from '../../src/store.ts';
import type { Tool } from '../../src/tools/types.ts';
import { makeApp, tempDir, type TestApp } from '../helpers.ts';

/** A do-nothing tool with this name (allowed without asking), for checking where it is offered. */
export function stubTool(name: string): Tool {
  return { spec: { name, description: `stub ${name}`, parameters: { type: 'object', properties: {} } }, defaultPermission: 'auto', summarize: () => name, run: async () => 'ok' } as Tool;
}

export interface TurnRig {
  app: TestApp;
  /** Runs one turn in a new conversation and returns the tool names the model was offered. */
  offered: (conv?: Partial<Pick<Conversation, 'private' | 'channel' | 'mode' | 'title'>>, opts?: TurnOptions, say?: string) => Promise<string[]>;
}

/** A test app with a scripted local model and these stub tools registered; closed when the test ends. */
export function turnRig(t: { after: (fn: () => void) => void }, names: readonly string[], setup?: (app: TestApp) => void): TurnRig {
  const { dir, cleanup } = tempDir();
  const now = new Date('2026-11-30T12:00:00Z');
  const app = makeApp(dir, { now });
  app.settings.update({
    providers: [{ id: 'loc', label: 'Local', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', local: true }],
    defaultProviderId: 'loc',
    defaultModel: 'fake-small',
    ownerName: 'Alex',
    timeZone: 'UTC',
    disclosureAcceptedAt: now.toISOString(),
  } as never);
  for (const n of names) app.tools.add(stubTool(n));
  setup?.(app);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const offered: TurnRig['offered'] = async (conv = {}, opts = {}, say = 'Hello there') => {
    const c = app.store.createConversation({ title: conv.title ?? 'Chat', ...conv } as never);
    const from = app.requests.length;
    // A group round stores the owner's line in each companion's copy before her turn (src/group-round.ts).
    if (opts.group) app.store.addMessage(c.id, 'user', say);
    for await (const _ of runTurn(app, c.id, say, new AbortController().signal, opts)) void _;
    // No model request at all would make every "not offered" check pass by itself: refuse that.
    if (app.requests.length === from) throw new Error(`the turn made no model request (${JSON.stringify(opts)})`);
    const req = app.requests.slice(from).find((r) => r.tools?.length) ?? app.requests[from];
    return (req?.tools ?? []).map((x) => x.name);
  };
  return { app, offered };
}
