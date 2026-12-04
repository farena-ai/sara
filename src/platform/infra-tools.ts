// T212 C7, C8, C12: her tools for a project's databases, its API workbench and its infrastructure.
// Owner only (main.ts leaves them out for household members and the demo; every call checks again).
// Reading a database, explaining a query, a GET request and making a plan run on their own; a database
// change, a request that could change something on another computer and Ansible's check run (it signs
// in to his server) ask first; an apply always asks, with the plan on its card. Passwords and tokens
// never pass through a tool: she sees secret names, the owner types values on the project page.
import type { AppContext } from '../chat.ts';
import { ToolError, type Tool } from '../tools/types.ts';
import { answerText, contractText, mockFromSpec, requestActs, runContract, saveRequest, sendRequest, writeContractTests } from './api-workbench.ts';
import { findProject, PlatformError } from './common.ts';
import { connection, databasesText, explainQuery, migrationText, readSchema, resultText, runQuery, runWrite, saveConnection, slowQueries, sqlKind, testConnection } from './db-live.ts';
import { applyablePlan, applyCardText, changesText, checkStack, infraText, startApply, startPlan, writeStarter } from './infra.ts';
import { SecretError } from './secrets.ts';

export const INFRA_TOOLS = ['db_connections', 'db_query', 'api_request', 'api_contract', 'infra_plan', 'infra_apply'] as const;

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const PROJECT = { type: 'string', description: "Project name or id (default: this chat's project)" } as const;

async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PlatformError || err instanceof SecretError) throw new ToolError(err.message);
    throw err;
  }
}

export function createInfraTools(getApp: () => AppContext): Tool[] {
  const ctxProject = (args: Record<string, unknown>, conv?: string) => {
    const app = getApp();
    if (app.member || app.demo || app.offRecord) throw new ToolError('Only the owner of this server can use this.');
    try {
      return { app, p: findProject(app, args.project, conv) };
    } catch (err) {
      if (err instanceof PlatformError) throw new ToolError(err.message);
      throw err;
    }
  };

  const dbConnections: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'db_connections',
      description: "The project's live databases (Postgres, MySQL, SQLite), read-only by default. Actions: list (default), schema (tables, columns, indexes, row estimates), test (connect once), add (name, kind postgres|mysql|sqlite, file for SQLite, else host, port, database, user, ssl). Passwords are never given to you: the owner types them on the project page (Databases), where they go into the project's secrets.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'schema', 'test', 'add'] },
          project: PROJECT,
          database: { type: 'string', description: 'schema/test: the connection name' },
          connection: { type: 'object', description: 'add: {name, kind, file | host, port, database, user, ssl}' },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `databases: ${str(a.action) || 'list'}${a.database ? ` ${str(a.database)}` : ''}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'list';
      if (action === 'list') return databasesText(app, p);
      if (action === 'add') {
        const raw = (args.connection && typeof args.connection === 'object' ? args.connection : {}) as Record<string, unknown>;
        const { password: _drop, ...rest } = raw;
        const c = await wrap(() => saveConnection(app, p, rest));
        return `Added “${c.name}” (${c.kind}, read-only).${c.kind !== 'sqlite' && !c.passwordSet ? ` Ask the owner to type its password on the project page (Databases); it goes into the secret ${c.secret}.` : ''}`;
      }
      if (action === 'test') {
        const c = await wrap(() => testConnection(app, p, args.database));
        return c.checked?.ok ? `“${c.name}” answers: ${c.checked.message}.` : `“${c.name}” doesn’t connect: ${c.checked?.message ?? 'no answer'}.`;
      }
      if (action === 'schema') {
        const s = await wrap(() => readSchema(app, p, args.database));
        if (!s.tables.length) return `${s.connection} has no tables.`;
        return `${s.connection} (${s.kind}), ${s.tables.length} tables:\n${s.tables.slice(0, 60).map((t) => `- ${t.name}${t.rows !== null ? ` (~${t.rows} rows)` : ''}: ${t.columns.map((c) => `${c.name} ${c.type}${c.key ? ` ${c.key}` : ''}`).join(', ')}${t.indexes.length ? `; indexes ${t.indexes.map((i) => `${i.name}(${i.columns.join(',')})`).join(', ')}` : ''}`).join('\n')}`;
      }
      throw new ToolError(`Unknown action ${action}.`);
    },
  };

  const writes = (a: Record<string, unknown>) => str(a.action) === 'write' || str(a.action) === 'migrate' || (str(a.action || 'query') === 'query' && sqlKind(str(a.sql)) !== 'read');
  const dbQuery: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'db_query',
      description: "Work with one of the project's live databases. Actions: query (default: one statement that only reads; at most 200 rows), explain (the plan of a query without running it, with plain advice and the index that would help), slow (the slowest queries the server has seen, with advice), write (a change: INSERT, UPDATE, CREATE INDEX…; asks the owner first and runs in one transaction), migrate (run a migration file of the project, like db/migrations/0002_design.sql; asks first). Never put a password in SQL.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['query', 'explain', 'slow', 'write', 'migrate'] },
          project: PROJECT,
          database: { type: 'string', description: 'The connection name (optional when there is one)' },
          sql: { type: 'string' },
          file: { type: 'string', description: 'migrate: the .sql file in the project' },
        },
        additionalProperties: false,
      },
    },
    asksFirst: writes,
    summarize: (a) => {
      const act = str(a.action) || 'query';
      if (act === 'migrate') return `Run the migration ${str(a.file)} on the database ${str(a.database) || '(the only one)'}`;
      if (writes(a)) return `Change the database ${str(a.database) || '(the only one)'}:\n${str(a.sql).slice(0, 3000)}`;
      return `${act} on ${str(a.database) || 'the database'}${a.sql ? `: ${str(a.sql).replace(/\s+/g, ' ').slice(0, 120)}` : ''}`;
    },
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'query';
      if (action === 'query') {
        // A change reached here only through its card (asksFirst): the owner allowed exactly this SQL.
        if (sqlKind(str(args.sql)) !== 'read') return (await wrap(() => runWrite(app, p, args.database, args.sql))).text;
        return resultText(await wrap(() => runQuery(app, p, args.database, args.sql)));
      }
      if (action === 'explain') {
        const r = await wrap(() => explainQuery(app, p, args.database, args.sql));
        return `Plan:\n${r.plan.slice(0, 4000)}\n\n${r.advice.length ? `Advice:\n${r.advice.map((x) => `- (${x.level}) ${x.text}${x.sql ? `\n  ${x.sql}` : ''}`).join('\n')}` : 'No advice: the plan looks fine.'}`;
      }
      if (action === 'slow') {
        const r = await wrap(() => slowQueries(app, p, args.database));
        if (!r.available) return r.note;
        return r.queries.length ? r.queries.map((q) => `- ${q.meanMs} ms on average, ${q.calls} calls: ${q.query.replace(/\s+/g, ' ').slice(0, 300)}${q.advice.length ? `\n  ${q.advice.map((x) => x.text).join(' ')}` : ''}`).join('\n') : 'No query statistics yet.';
      }
      if (action === 'write') {
        if (sqlKind(str(args.sql)) === 'read') throw new ToolError('That only reads: use action query.');
        return (await wrap(() => runWrite(app, p, args.database, args.sql))).text;
      }
      if (action === 'migrate') {
        const m = await wrap(() => migrationText(app, p, args.file));
        await wrap(() => connection(app, p, args.database));
        return (await wrap(() => runWrite(app, p, args.database, m.sql))).text;
      }
      throw new ToolError(`Unknown action ${action}.`);
    },
  };

  const apiRequest: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'api_request',
      description: "The project's API workbench: send one HTTP request from the server and read the answer (status, time, headers, body; keys masked). Use {{name}} for a workbench variable (like {{baseUrl}}) or a project secret (like {{API_KEY}}): you never see or type a secret's value. A POST, PUT, PATCH or DELETE to another computer asks the owner first. save: also keep it in that collection.",
      parameters: {
        type: 'object',
        properties: {
          project: PROJECT,
          method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
          url: { type: 'string' },
          headers: { type: 'object', description: 'name → value' },
          body: { type: 'string' },
          name: { type: 'string', description: 'A name for the saved request' },
          save: { type: 'string', description: 'A collection name to save the request in (optional)' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
    asksFirst: (a) => requestActs(a.method, a.url),
    summarize: (a) => `${str(a.method) || 'GET'} ${str(a.url)}${a.save ? ` (saved in ${str(a.save)})` : ''}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const headers = args.headers && typeof args.headers === 'object' ? Object.entries(args.headers as Record<string, unknown>).map(([name, value]) => ({ name, value: str(value) })) : [];
      const req = { method: str(args.method) || 'GET', url: str(args.url), headers, body: str(args.body), name: str(args.name) };
      const answer = await wrap(() => sendRequest(app, p, req));
      if (args.save) await wrap(() => saveRequest(app, p, args.save, req));
      return answerText(answer) + (args.save ? `\nSaved in the collection “${str(args.save)}”.` : '');
    },
  };

  const apiContract: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'api_contract',
      description: "Contract tests and mocks from the project's OpenAPI file (openapi.json or .yaml; default: the one found, else the project's API design). Actions: run (call every documented GET against baseUrl and check status and JSON against the spec; writes: true also runs POST/PUT/PATCH/DELETE, only against this computer), write (write tests/contract.test.mjs, which the project runs with node --test), mock (make the project's mock API from the spec; then mock_api_run starts it).",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['run', 'write', 'mock'] },
          project: PROJECT,
          spec: { type: 'string', description: 'The OpenAPI file in the project (optional)' },
          baseUrl: { type: 'string', description: 'run/write: the address to test (default: the workbench’s baseUrl)' },
          writes: { type: 'boolean' },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `contract: ${str(a.action) || 'run'}${a.baseUrl ? ` against ${str(a.baseUrl)}` : ''}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'run';
      if (action === 'run') return contractText(await wrap(() => runContract(app, p, { spec: args.spec, baseUrl: args.baseUrl, writes: args.writes })));
      if (action === 'write') return `Wrote ${await wrap(() => writeContractTests(app, p, { spec: args.spec, baseUrl: args.baseUrl }))}. Run it with: node --test tests/contract.test.mjs (BASE_URL to aim it).`;
      if (action === 'mock') {
        const r = await wrap(() => mockFromSpec(app, p, args.spec));
        return `The mock API now follows ${r.name} (${r.endpoints} calls). Start it with mock_api_run.`;
      }
      throw new ToolError(`Unknown action ${action}.`);
    },
  };

  const infraPlan: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'infra_plan',
      description: "Infrastructure as code of the project. Actions: status (default), starter (write a starter: stack compose with db none|postgres|mysql and port; terraform with template docker|cloudflare-pages|hetzner (hetzner costs money monthly, say so); ansible with server = one of the owner's SSH servers), plan (make a plan: docker compose --dry-run, terraform plan, ansible --check; changes nothing; waits for it). Applying is infra_apply, always after the owner's OK with the plan on the card.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'starter', 'plan'] },
          project: PROJECT,
          stack: { type: 'string', enum: ['compose', 'terraform', 'ansible'] },
          template: { type: 'string', enum: ['docker', 'cloudflare-pages', 'hetzner'] },
          server: { type: 'string' },
          db: { type: 'string', enum: ['none', 'postgres', 'mysql'] },
          port: { type: 'number' },
        },
        additionalProperties: false,
      },
    },
    // Ansible's check run signs in to his server: that asks first.
    asksFirst: (a) => str(a.action) === 'plan' && str(a.stack) === 'ansible',
    summarize: (a) => `infrastructure: ${str(a.action) || 'status'}${a.stack ? ` ${str(a.stack)}` : ''}`,
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const action = str(args.action) || 'status';
      if (action === 'status') return await wrap(() => infraText(app, p));
      if (action === 'starter') {
        const r = await wrap(() => writeStarter(app, p, { stack: args.stack, template: args.template, server: args.server, db: args.db, port: args.port }));
        return `Wrote ${r.files.join(', ') || 'nothing new'}${r.kept.length ? ` (kept ${r.kept.join(', ')}, already there)` : ''}. ${r.cost}`;
      }
      if (action === 'plan') {
        const stack = await wrap(() => checkStack(args.stack));
        const { done } = await wrap(() => startPlan(app, p, stack));
        const fin = await done;
        return `${fin.title} (#${fin.id}, ${fin.status}).${fin.status === 'ok' ? ` ${changesText(fin.stack, fin.changes) ? `It would: ${changesText(fin.stack, fin.changes)}.` : ''} Apply it with infra_apply (asks the owner, with the plan on the card).` : ''}\n${fin.output.slice(-3000)}`;
      }
      throw new ToolError(`Unknown action ${action}.`);
    },
  };

  const infraApply: Tool = {
    defaultPermission: 'ask',
    runsCommands: true,
    changes: true,
    spec: {
      name: 'infra_apply',
      description: 'Apply the latest plan of a stack (compose, terraform or ansible) after the owner allows it on the card, which shows that plan and the cost note. Needs a plan made in the last hour from the files as they are (infra_plan action plan). Terraform applies exactly the saved plan.',
      parameters: { type: 'object', properties: { project: PROJECT, stack: { type: 'string', enum: ['compose', 'terraform', 'ansible'] } }, required: ['stack'], additionalProperties: false },
    },
    summarize: (a) => `Apply the ${str(a.stack)} plan of ${str(a.project) || 'this project'}`,
    async prepare(args, ctx) {
      try {
        const { app, p } = ctxProject(args, ctx.conversationId);
        const plan = applyablePlan(app, p, args.stack);
        return { summary: applyCardText(app, p, plan) };
      } catch (err) {
        return { refuse: (err as Error).message };
      }
    },
    async run(args, ctx) {
      const { app, p } = ctxProject(args, ctx.conversationId);
      const plan = await wrap(() => applyablePlan(app, p, args.stack));
      const { done } = await wrap(() => startApply(app, p, plan.id));
      const fin = await done;
      return `${fin.title} (#${fin.id}).\n${fin.output.slice(-3000)}`;
    },
  };

  return [dbConnections, dbQuery, apiRequest, apiContract, infraPlan, infraApply];
}

