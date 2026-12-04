// T212 P6: his own test sets (src/own-tests.ts) for one space, made on first use and kept per
// database. The owner's only: members, the demo and off-the-record apps have none. The models are
// called the way "Test my models" calls them (resolveProvider, purpose 'model-tests'); pictures come
// from her own picture engine (src/creating/again.ts makersOf, the same path as overnight batches, so
// ComfyUI goes through the GPU host's queue); a judge on this server's own CPU is refused (only a
// cloud model or a model on the GPU host judges).
import { join } from 'node:path';
import { type AppContext, resolveProvider } from './chat.ts';
import { makersOf } from './creating/again.ts';
import { onGpuHost } from './offline-fallback.ts';
import { OWN_TESTS, OwnTests, type ModelRef } from './own-tests.ts';
import { modelSees } from './picture-reader.ts';
import { onThisComputer } from './private-local.ts';
import type { ChatMessage } from './providers/types.ts';
import { billingOf } from './usage.ts';

const SETS = new WeakMap<object, OwnTests>();

async function ask(app: AppContext, m: ModelRef, prompt: string, signal: AbortSignal, picture?: Buffer): Promise<string> {
  const { provider } = resolveProvider(app, m.providerId, m.model, { purpose: 'model-tests' });
  const messages: ChatMessage[] = [{ role: 'user', content: prompt, ...(picture ? { images: [{ mime: 'image/png', data: picture.toString('base64') }] } : {}) }];
  let text = '';
  const stop = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
  for await (const ev of provider.stream({ model: m.model, messages, maxTokens: OWN_TESTS.maxTokens, reasoning: 'none', signal: stop })) if (ev.type === 'text') text += ev.text;
  return text;
}

/** His test sets in this space (undefined for members, the demo and off the record). */
export function ownTestsFor(app: AppContext): OwnTests | undefined {
  if (app.member || app.demo || app.offRecord || !app.store?.db) return undefined;
  let o = SETS.get(app.store.db);
  if (!o) {
    const config = (m: ModelRef) => (app.settings.get().providers ?? []).find((p) => p.id === m.providerId);
    o = new OwnTests({
      db: app.store.db,
      now: () => app.now(),
      dir: join(app.dataDir, 'own-tests'),
      billing: (m) => {
        const c = config(m);
        return c ? billingOf(c, m.model) : undefined;
      },
      write: (m, prompt, signal) => ask(app, m, prompt, signal),
      painter: () => {
        const p = makersOf(app).picture;
        if (!p) return undefined;
        const info = p.info();
        return {
          label: info.label,
          model: info.model,
          ready: info.ready,
          make: async (prompt, signal) => {
            const why = p.problem(prompt);
            if (why) throw new Error(why);
            return (await p.make(prompt, { signal })).bytes;
          },
        };
      },
      judge: (m, prompt, signal, picture) => ask(app, m, prompt, signal, picture),
      judgeProblem: (m, pictures) => {
        const c = config(m);
        if (!c) return 'blind';
        const s = app.settings.get();
        if (!onGpuHost(s, c) && onThisComputer(c, m.model)) return 'cpu';
        if (pictures && modelSees(app, c, m.model) === false) return 'blind';
        return undefined;
      },
    });
    SETS.set(app.store.db, o);
  }
  return o;
}
