// T212 W12 (Noetrel 4.0.0): the Home dashboard. The household at a glance from Home Assistant (who is
// home, climate, lights, locks, covers, sensors), scenes and routines made by chat or here; every change
// at home asks first on an approval card (src/home-scenes.ts, src/routes/home-dash.ts, web/house.js).
// Her tools home_scene, home_scene_run, home_routine and home_routine_push are made with the Home
// Assistant tools (src/tools/home.ts).
import { lazyRoutes, type Feature } from './types.ts';

export const homeDash: Feature = {
  id: 'home-dash',
  task: 'T212',
  routes: lazyRoutes(['home-dash'], () => import('../routes/home-dash.ts'), (m) => m.createHomeDashRoutes),
  tools: ['home_scene', 'home_scene_run', 'home_routine', 'home_routine_push'],
  view: { id: 'house', title: 'Home dashboard', after: 'family', dialog: 'house', icon: 'home', howto: { at: '#house' } },
};
