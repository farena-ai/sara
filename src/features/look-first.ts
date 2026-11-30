// T53: look first, then answer (src/look-first.ts). Settings → Models & usage → "Check facts before
// she answers": Look it up first (default) / Offer to look it up / Off. A companion follows the main
// companion's choice until she is given her own.
import { HttpError } from '../http.ts';
import type { Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T53: look in her memory and on the web before she answers a factual question (default 'auto'). */
    lookFirst?: 'auto' | 'offer' | 'off';
  }
}

export type LookFirstMode = 'auto' | 'offer' | 'off';
export const lookFirstMode = (s: { lookFirst?: unknown }): LookFirstMode => (s.lookFirst === 'offer' || s.lookFirst === 'off' ? s.lookFirst : 'auto');

export const lookFirst: Feature = {
  id: 'look-first',
  task: 'T53',
  settings: [
    {
      key: 'lookFirst',
      default: 'auto',
      read: lookFirstMode,
      write: (v) => {
        if (v !== 'auto' && v !== 'offer' && v !== 'off') throw new HttpError(400, 'Pick Look it up first, Offer to look it up or Off.');
        return { lookFirst: v };
      },
    },
  ],
  inheritKeys: ['lookFirst'],
};
