// T89: Apps and services → Tailscale; each companion her own Tailscale device (src/tailscale-setup.ts,
// src/tailscale-nodes.ts, src/routes/tailscale.ts, web/tailscale.js).
import { lazyRoutes, type Feature } from './types.ts';

export const tailscale: Feature = {
  id: 'tailscale',
  task: 'T89',
  routes: lazyRoutes(['tailscale'], () => import('../routes/tailscale.ts'), (m) => m.createTailscaleRoutes),
  // A companion's own Tailscale device (its keys): a restored copy signs in again, never a cloned device.
  backupSkip: [/^(companions\/[^/]+\/)?tailscale-node$/],
  pages: [{ id: 'co-tailscale', mark: 'Ts', keywords: ['tailscale', 'tailnet', 'away from home', 'use on my phone outside', 'outside the house', 'from anywhere', 'remote access', 'magicdns', 'vpn', 'her own address'] }],
};
