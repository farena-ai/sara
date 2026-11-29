// T91b (B5): the receipt check asks her own stores whether a thing she names really exists ("in our other
// chat I built **Event Horizon** (Library #1)"). Only this companion's stores: her Library, the documents
// she made, her notes and reminders, and files in this chat's workspace. Read-only, nothing leaves.
import { existsSync } from 'node:fs';
import { isAbsolute, join, normalize, relative } from 'node:path';
import type { AppContext } from './chat.ts';
import { madeDocs } from './documents/make.ts';
import { plainName, type ThingLookup, type ThingRef } from './receipts-made.ts';

/** How many recent documents and notes a title is looked for in (a title lookup is a scan). */
const SCAN = 300;

export function thingLookup(app: AppContext, wsDir?: string): ThingLookup {
  const docNames = (d: { title?: string | null; name?: string | null } | undefined) => (d ? [d.title, d.name].filter((x): x is string => Boolean(x)) : undefined);
  return (ref: ThingRef) => {
    try {
      switch (ref.kind) {
        case 'library': {
          const doc = app.library?.get(ref.id!);
          if (doc) return docNames(doc);
          return docNames(madeDocs(app).byLibrary(ref.id!) ?? undefined);
        }
        case 'document':
          return docNames(madeDocs(app).get(ref.id!) ?? app.library?.get(ref.id!));
        case 'note': {
          const n = app.planner?.note(ref.id!);
          return n ? [n.title] : undefined;
        }
        case 'reminder': {
          const r = app.planner?.reminders({ status: 'all', limit: 500 }).find((x) => x.id === ref.id);
          return r ? [r.text] : undefined;
        }
        case 'file': {
          if (!wsDir || !ref.name || isAbsolute(ref.name)) return undefined;
          const p = normalize(join(wsDir, ref.name));
          if (relative(wsDir, p).startsWith('..')) return undefined;
          return existsSync(p) ? [ref.name] : undefined;
        }
        case 'title': {
          const want = plainName(ref.name ?? '');
          if (want.length < 4) return undefined;
          const hit = (names: string[]) => names.some((n) => plainName(n).includes(want));
          const made = madeDocs(app).recent(SCAN).find((d) => hit([d.title, d.name]));
          if (made) return [made.title, made.name];
          const kept = app.library?.list().slice(-SCAN).find((d) => hit([d.title ?? '', d.name]));
          if (kept) return docNames(kept);
          const note = app.planner?.notes(undefined, SCAN).find((n) => hit([n.title]));
          return note ? [note.title] : undefined;
        }
      }
    } catch {
      // A store that can't answer backs nothing (the claim is checked as before).
    }
    return undefined;
  };
}
