// T212 group G (owner, 2026-12-04; docs/PLATFORMS_AND_LANGUAGES.md): platforms and languages.
// Phone apps with an opt-in, capped Android emulator and Tauri mobile only on WebKitGTK 4.1 hosts (C10,
// src/langs/mobile.ts), language packs installed like the .NET and Rust tools after the owner's OK (C17,
// src/langs/packs.ts; no Swift: the Mac is parked), WoW addon lint and tests and Godot's headless export
// (C18, src/langs/game.ts) and notebooks: kernels on the server, charts, "turn this into an app" (C19,
// src/langs/notebooks.ts). Routes /api/langs (owner only), her tools in src/tools/langs.ts, the web half
// in web/langs.js (the project's Build tab, the Toolchain card's Language packs and the limits on
// Settings → Projects & building → Debugging and profiling).
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 group G: the emulator switch and the limits of emulator, notebook and game runs. */
    langs?: import('../langs/store.ts').LangSettings;
  }
}

export const langs: Feature = {
  id: 'langs',
  task: 'T212',
  routes: lazyRoutes(['langs'], () => import('../routes/langs.ts'), (m) => m.createLangRoutes),
  ownerSettings: ['langs'],
  tools: ['phone_emulator', 'language_pack', 'game_check', 'notebook_kernel'],
};
