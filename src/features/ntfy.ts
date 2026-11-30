// T119 (G14): ntfy, a push-only channel for her notifications (src/ntfy.ts, src/routes/ntfy.ts,
// web/ntfy.js). Each companion her own topic and token (a companion key), off until turned on.
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T119: her ntfy channel (a companion key: each companion her own). Token in the vault. */
    ntfy?: NtfySettings;
  }
}

export interface NtfySettings {
  on?: boolean;
  server?: string;
  topic?: string;
  /** Show the message text (off: "<her name> sent you a message"). */
  preview?: boolean;
}

export const ntfy: Feature = {
  id: 'ntfy',
  task: 'T119',
  routes: lazyRoutes(['ntfy'], () => import('../routes/ntfy.ts'), (m) => m.createNtfyRoutes),
  companionKeys: ['ntfy'],
};
