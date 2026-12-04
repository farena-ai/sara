// T208 D (owner, 2026-12-02): platforms and foundations of a coding project: the toolchain doctor,
// builds and installers for every platform, importing an existing project, the design system, the
// data and API designer, project secrets and the app store helper (src/platform/*.ts,
// src/routes/platform.ts, web/platform.js on the project page). The owner's only (members, the demo
// and other apps get 403); installs and builds on another computer wait for his OK on a card.
import { lazyRoutes, type Feature } from './types.ts';

export const platform: Feature = {
  id: 'platform',
  task: 'T208',
  routes: lazyRoutes(['platform'], () => import('../routes/platform.ts'), (m) => m.createPlatformRoutes),
  tools: ['toolchain_check', 'toolchain_install', 'build_recipes', 'build_run', 'project_import', 'design_system', 'data_model', 'mock_api', 'mock_api_run', 'project_secrets', 'store_helper', /* T212 B */ 'project_api_docs'],
};
