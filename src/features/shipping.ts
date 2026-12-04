// T207 B (owner, 2026-12-02): shipping a coding project: the CI watcher, package upkeep, the release
// helper, deploy targets and uptime checks (src/shipping/*.ts, src/routes/shipping.ts,
// web/shipping.js). The owner's only (members, the demo and other apps get 403); everything that acts
// outside her own data waits for his OK on an approval card. Settings → Projects & building → Shipping code.
import { lazyRoutes, type Feature } from './types.ts';

export const shipping: Feature = {
  id: 'shipping',
  task: 'T207',
  routes: lazyRoutes(['shipping'], () => import('../routes/shipping.ts'), (m) => m.createShippingRoutes),
  tools: ['ship_status', 'ship_ci_watch', 'ship_check_packages', 'ship_update_packages', 'ship_release_draft', 'ship_release', 'ship_deploy', 'ship_watch_url', /* T212 B */ 'ship_ci_rerun', 'ship_watch_pr', 'ship_security_check'],
  pages: [{ id: 'ab-shipping', keywords: ['ship', 'shipping', 'ci', 'github actions', 'build failed', 'packages', 'dependencies', 'outdated', 'vulnerable', 'npm audit', 'release', 'version', 'changelog', 'tag', 'deploy', 'rollback', 'uptime', 'monitor', 'down', 'health check', 'nuget', 'secret scan', 'semgrep', 'sbom', 'cyclonedx', 'security check', 'watch pull request', 're-run'] }],
};
