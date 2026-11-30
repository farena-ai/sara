// F12 (src/grok-search.ts): the Grok subscription may use its own web and X search instead of hers.
// Settings → Subscriptions → Grok; off by default.
import { HttpError } from '../http.ts';
import type { Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** F12: the Grok subscription may use its own web and X search instead of hers (off by default). */
    grokWebSearch?: boolean;
  }
}

export const grokWebSearch: Feature = {
  id: 'grok-web-search',
  task: 'F12',
  settings: [
    {
      key: 'grokWebSearch',
      default: false,
      read: (s) => s.grokWebSearch === true,
      write: (v) => {
        if (typeof v !== 'boolean') throw new HttpError(400, 'Grok searching the web itself is on or off.');
        return { grokWebSearch: v };
      },
    },
  ],
};
