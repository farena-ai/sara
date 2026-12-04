// T212 C7, C8, C12: databases, the API workbench and infrastructure as code of a project
// (src/platform/db-live.ts, api-workbench.ts, infra.ts). The owner's only: household members, the demo
// and off-the-record apps get 403. A database change and an infrastructure apply wait for his OK on an
// approval card in the project's Shipping chat (the apply card shows the plan); the answer names the
// card (`approvalId`) so the page shows Allow and Deny too. A password comes in here and goes to the
// project's secrets (the vault); no answer ever carries one.
//   GET    /api/infra/:pid                              everything of one project
//   POST   /api/infra/:pid/db                           {name, kind, file | host, port, database, user, ssl, password?}
//   PUT    /api/infra/:pid/db/:id · DELETE · POST /db/:id/test
//   GET    /api/infra/:pid/db/:id/schema                · POST /db/:id/schema/to-design
//   POST   /api/infra/:pid/db/:id/query {sql}           reads only · /db/:id/explain {sql} · GET /db/:id/slow
//   POST   /api/infra/:pid/db/:id/write {sql | file}    a change or a migration file (card)
//   POST   /api/infra/:pid/db/advice {sql}              writes an advised index as the next migration file
//   PUT    /api/infra/:pid/api {vars, collections}      · POST /api/send {request} · /api/run {collection}
//   POST   /api/infra/:pid/api/contract {spec, baseUrl, writes} · /api/contract/write · /api/mock {spec}
//   POST   /api/infra/:pid/iac/starter {stack, template, server, db, port, replace}
//   POST   /api/infra/:pid/iac/plan {stack} · /iac/apply {stack} (card with the plan)
//   GET    /api/infra/:pid/iac/runs/:id · POST /iac/runs/:id/stop
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, send } from '../http.ts';
import type { Project } from '../planner.ts';
import { answerText, getWorkbench, mockFromSpec, runCollection, runContract, saveWorkbench, sendRequest, specFiles, writeContractTests } from '../platform/api-workbench.ts';
import { PlatformError, platformProject, projectConversation, workspaceOf } from '../platform/common.ts';
import { saveModel } from '../platform/data-api.ts';
import { adviceMigration, connection, connectionsView, DB_KINDS, explainQuery, liveMermaid, migrationText, readSchema, removeConnection, runQuery, runWrite, saveConnection, slowQueries, sqlKind, tablesForDesign, testConnection } from '../platform/db-live.ts';
import { applyablePlan, applySummary, COST_NOTE, declineApply, infraConfig, infraRun, infraRuns, planLines, startApply, startPlan, starterOptions, stopInfra, TF_TEMPLATES, waitingApply, writeStarter, changesText, stackCost } from '../platform/infra.ts';
import { SecretError } from '../platform/secrets.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function infraView(app: AppContext, p: Project) {
  const hasCode = Boolean(workspaceOf(app, p) && p.workspace);
  return {
    project: { id: p.id, name: p.name, workspace: p.workspace ?? null, hasCode },
    databases: connectionsView(app, p),
    dbKinds: DB_KINDS,
    workbench: getWorkbench(app, p),
    specFiles: hasCode ? specFiles(app, p) : [],
    infra: hasCode ? { options: starterOptions(app, p), config: infraConfig(app, p), runs: infraRuns(app, p), costs: COST_NOTE, templates: TF_TEMPLATES } : null,
  };
}

const runView = (r: ReturnType<typeof infraRuns>[number], full = false) => ({ ...r, output: full ? r.output : r.output.slice(-2000), summary: changesText(r.stack, r.changes) });

export function createInfraRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof PlatformError) throw new HttpError(err.status, err.message);
      if (err instanceof SecretError) throw new HttpError(400, err.message);
      throw err;
    }
  };

  /** An approval card in the project's Shipping chat; `act` runs only after Allow. */
  function ask(p: Project, name: string, summary: string, args: Record<string, unknown>, act: () => Promise<string>, onNo?: (why: string) => void) {
    const conv = projectConversation(app, p);
    const before = new Set(app.approvals.pendingFor(conv));
    try {
      ctx.requestApproval(conv, name, summary, args, act, (r) => {
        if (r.status === 'stopped') onNo?.(`Not done: ${summary}`);
      });
    } catch (err) {
      onNo?.(`Not asked: ${(err as Error).message}`);
      throw new HttpError(409, (err as Error).message);
    }
    return { approvalId: app.approvals.pendingFor(conv).find((id) => !before.has(id)) ?? null, conversationId: conv };
  }

  return async (req, res, method, parts) => {
    const [a, b, c, d, e, f] = parts;
    if (a !== 'infra') return NEXT;
    if (ctx.opts.demo || ctx.opts.member || app.member || app.demo || app.offRecord) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    if (!b || !/^\d+$/.test(b)) throw new HttpError(404, 'Not found');
    const p = await wrap(() => platformProject(app, Number(b)));
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req)) as Record<string, unknown>));
    if (!c && method === 'GET') return send(res, 200, await wrap(() => infraView(app, p)));

    // ------------------------------------------------------------ C7 databases
    if (c === 'db') {
      if (!d && method === 'POST') {
        const v = await body();
        return send(res, 200, { database: await wrap(() => saveConnection(app, p, v)), databases: connectionsView(app, p) });
      }
      if (d === 'advice' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, { file: await wrap(() => adviceMigration(app, p, v.sql)) });
      }
      if (!d) throw new HttpError(404, 'Not found');
      const conn = await wrap(() => connection(app, p, d));
      if (!e && method === 'PUT') {
        const v = await body();
        return send(res, 200, { database: await wrap(() => saveConnection(app, p, v, conn.id)), databases: connectionsView(app, p) });
      }
      if (!e && method === 'DELETE') {
        removeConnection(app, p, conn.id);
        return send(res, 200, { databases: connectionsView(app, p) });
      }
      if (e === 'test' && method === 'POST') {
        await body();
        return send(res, 200, { database: await wrap(() => testConnection(app, p, conn.id)) });
      }
      if (e === 'schema' && !f && method === 'GET') {
        const s = await wrap(() => readSchema(app, p, conn.id));
        return send(res, 200, { ...s, mermaid: liveMermaid(s.tables) });
      }
      if (e === 'schema' && f === 'to-design' && method === 'POST') {
        await body();
        const s = await wrap(() => readSchema(app, p, conn.id));
        const tables = tablesForDesign(s.tables);
        if (!tables.length) throw new HttpError(409, 'That database has no tables to start from.');
        // The designer writes SQLite and Postgres; a MySQL database keeps the designer's own choice.
        const m = await wrap(() => saveModel(app, p, { tables, ...(conn.kind === 'mysql' ? {} : { db: conn.kind }) }));
        return send(res, 200, { tables: m.tables.length });
      }
      if (e === 'query' && method === 'POST') {
        const v = await body();
        return send(res, 200, { result: await wrap(() => runQuery(app, p, conn.id, v.sql)) });
      }
      if (e === 'explain' && method === 'POST') {
        const v = await body();
        return send(res, 200, await wrap(() => explainQuery(app, p, conn.id, v.sql)));
      }
      if (e === 'slow' && method === 'GET') return send(res, 200, await wrap(() => slowQueries(app, p, conn.id)));
      if (e === 'write' && method === 'POST') {
        const v = await body();
        const m = v.file ? await wrap(() => migrationText(app, p, v.file)) : null;
        const sql = String(m?.sql ?? v.sql ?? '').trim();
        if (!sql) throw new HttpError(400, 'Write the change first.');
        if (!m && sqlKind(sql) === 'read') throw new HttpError(400, 'That only reads: run it as a query.');
        const summary = m ? `Run the migration ${m.file} on the database “${conn.name}” (${conn.kind})` : `Change the database “${conn.name}” (${conn.kind}): ${sql.replace(/\s+/g, ' ').slice(0, 160)}`;
        const card = ask(p, 'db_write', summary, { project: p.name, database: conn.name, kind: conn.kind, ...(m ? { file: m.file } : {}), sql: sql.split(/\r?\n/).slice(0, 60) }, async () => (await runWrite(app, p, conn.id, sql)).text);
        return send(res, 200, card);
      }
    }

    // ------------------------------------------------------------ C8 the API workbench
    if (c === 'api') {
      if (!d && method === 'PUT') {
        const v = await body();
        return send(res, 200, { workbench: await wrap(() => saveWorkbench(app, p, v)) });
      }
      if (d === 'send' && method === 'POST') {
        const v = await body();
        const answer = await wrap(() => sendRequest(app, p, v.request ?? v));
        return send(res, 200, { answer, text: answerText(answer), workbench: getWorkbench(app, p) });
      }
      if (d === 'run' && method === 'POST') {
        const v = await body();
        return send(res, 200, await wrap(() => runCollection(app, p, v.collection)));
      }
      if (d === 'contract' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, { contract: await wrap(() => runContract(app, p, { spec: v.spec, baseUrl: v.baseUrl, writes: v.writes })) });
      }
      if (d === 'contract' && e === 'write' && method === 'POST') {
        const v = await body();
        return send(res, 200, { file: await wrap(() => writeContractTests(app, p, { spec: v.spec, baseUrl: v.baseUrl })) });
      }
      if (d === 'mock' && method === 'POST') {
        const v = await body();
        return send(res, 200, await wrap(() => mockFromSpec(app, p, v.spec)));
      }
    }

    // ------------------------------------------------------------ C12 infrastructure as code
    if (c === 'iac') {
      if (d === 'starter' && method === 'POST') {
        const v = await body();
        return send(res, 200, { ...(await wrap(() => writeStarter(app, p, v))), infra: infraView(app, p).infra });
      }
      if (d === 'plan' && method === 'POST') {
        const v = await body();
        const { run } = await wrap(() => startPlan(app, p, v.stack));
        return send(res, 200, { run: runView(run) });
      }
      if (d === 'apply' && method === 'POST') {
        const v = await body();
        const plan = await wrap(() => applyablePlan(app, p, v.stack));
        const waiting = waitingApply(app, p, plan);
        const summary = applySummary(app, p, plan);
        const card = ask(p, 'infra_apply', summary, { project: p.name, stack: plan.stack, plan: planLines(plan), changes: changesText(plan.stack, plan.changes), cost: stackCost(app, p, plan.stack) }, async () => {
          const { done } = startApply(app, p, plan.id, waiting.id);
          const fin = await done;
          return `${fin.title}: ${fin.status}`;
        }, (why) => declineApply(app, p, waiting.id, why));
        return send(res, 200, { run: runView(infraRun(app, p, waiting.id)!), ...card });
      }
      if (d === 'runs' && e && /^\d+$/.test(e)) {
        const r = infraRun(app, p, Number(e));
        if (!r) throw new HttpError(404, 'That run is gone.');
        if (!f && method === 'GET') return send(res, 200, { run: runView(r, true) });
        if (f === 'stop' && method === 'POST') {
          await body();
          return send(res, 200, { stopped: stopInfra(app, p, r.id), run: runView(infraRun(app, p, r.id)!) });
        }
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
