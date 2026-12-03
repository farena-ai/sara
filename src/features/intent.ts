// T208 A (owner, 2026-12-03): helping the owner clarify what he wants from a project. Shape it (a guided
// interview that fills the brief), drift warnings and the one-page brief, assumptions to confirm, the
// open questions queue, restate before big work, decisions caught from chat, the glossary in use, vision
// check-ins, one "Start a project" button and brainstorm calls turned into brief suggestions. The logic
// is in src/intent/*, the routes in src/routes/intent.ts (/api/intent), her tools in
// src/tools/intent.ts (made in main.ts, owner only); the web half is web/intent.js. docs/PROJECT_INTENT.md.
import { HttpError } from '../http.ts';
import { INTENT_DEFAULTS, intentSettings, intentSettingsPatch } from '../intent/core.ts';
import { lazyRoutes, type Feature } from './types.ts';

export const intent: Feature = {
  id: 'intent',
  task: 'T208',
  routes: lazyRoutes(['intent'], () => import('../routes/intent.ts'), (m) => m.createIntentRoutes),
  settings: [
    {
      key: 'intent',
      default: INTENT_DEFAULTS,
      read: (s) => intentSettings({ settings: { get: () => s } } as never),
      write: (v, s) => {
        try {
          return { intent: intentSettingsPatch(v, intentSettings({ settings: { get: () => s } } as never)) };
        } catch (err) {
          throw new HttpError(400, (err as Error).message);
        }
      },
    },
  ],
  ownerSettings: ['intent'],
  tools: ['shape_it', 'restate', 'check_in', 'brainstorm_to_brief', 'brief_page'],
};
