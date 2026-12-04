// T212 D (docs/IMAGE_STUDIO.md): the Image studio, one place for pictures (I1): make, edit, history, side
// by side; the ComfyUI workflow library and style presets (I2), characters (I3), training a style on the
// owner's own pictures (I4), brand kits per project (I5) and game and app assets for the Ship tab (I6).
// Drawing and training run only on the connected GPU host (src/gpu-host.ts, src/gpu-queue.ts). Routes:
// src/routes/imaging.ts; her tools: src/tools/imaging.ts; the page: web/studio.js (and web/studio-ship.js
// on a project's Ship tab). The owner's only: members get 403 on /api/studio (not in MEMBER_ROUTES).
// Under More in the sidebar, right after Create.
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 D: the Image studio's remembered picture model and size. */
    imageStudio?: import('../imaging/studio.ts').StudioPrefs;
  }
}

export const imaging: Feature = {
  id: 'imaging',
  task: 'T212',
  routes: lazyRoutes(['studio'], () => import('../routes/imaging.ts'), (m) => m.createImagingRoutes),
  ownerSettings: ['imageStudio'],
  tools: ['image_make', 'image_studio', 'workflow_check', 'character_save', 'character_sheet', 'style_train', 'brand_kit', 'app_assets'],
  view: { id: 'images', title: 'Image studio', after: 'create', dialog: 'images', icon: 'image', howto: { at: '#images .is-foot', append: true, cls: 'is-howto' } },
};
