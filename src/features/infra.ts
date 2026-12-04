// T212 C7, C8, C12 (owner, 2026-12-04): a coding project's live databases (Postgres, MySQL, SQLite;
// read-only by default, changes after his OK), its API workbench (requests, collections, contract tests
// from OpenAPI, a mock from the spec) and infrastructure as code (Compose, Terraform and Ansible
// starters; plan, then apply only after the card that shows the plan). src/platform/db-live.ts,
// api-workbench.ts, infra.ts; src/routes/infra.ts; web/infra.js on the project page. The owner's only.
import { lazyRoutes, type Feature } from './types.ts';

export const infra: Feature = {
  id: 'infra',
  task: 'T212',
  routes: lazyRoutes(['infra'], () => import('../routes/infra.ts'), (m) => m.createInfraRoutes),
  tools: ['db_connections', 'db_query', 'api_request', 'api_contract', 'infra_plan', 'infra_apply'],
};
