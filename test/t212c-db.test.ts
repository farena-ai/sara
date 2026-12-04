// T212 C7: live database connections. SQLite is real (a file in a temp folder); Postgres and MySQL go
// through a stand-in for their command-line clients that records the arguments and the environment
// (nothing real is reached). Read-only by default: a change is refused as a query, needs the card, and
// only Allow runs it; the password sits in the project's secrets, never in the connection. Owner only.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { getConfig } from '../src/platform/db.ts';
import { dbDeps, explainQuery, parseBatch, parseCsv, planAdvice, readSchema, runQuery, runWrite, saveConnection, slowQueries, sqlAdvice, sqlKind, tablesForDesign, type CliRun } from '../src/platform/db-live.ts';
import { createInfraTools } from '../src/platform/infra-tools.ts';
import { projectEnv } from '../src/platform/secrets.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createInfraRoutes } from '../src/routes/infra.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-04T15:00:00Z') });
  const saved = { ...dbDeps };
  t.after(() => {
    Object.assign(dbDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(join(ws, 'data'), { recursive: true });
  const db = new DatabaseSync(join(ws, 'data', 'app.db'));
  db.exec(`CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, team_id INTEGER REFERENCES teams(id), city TEXT);
    INSERT INTO teams (name) VALUES ('Weather');
    INSERT INTO users (email, team_id, city) VALUES ('alex@example.com', 1, 'Lyon'), ('sam@example.com', 1, 'Oslo');`);
  db.close();
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  return { app, pid, ws, p };
}

type Card = { conv: string; name: string; summary: string; args: Record<string, unknown>; run: () => Promise<string>; onDone?: (r: { ok: boolean; status: string; text: string }) => void };

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const cards: Card[] = [];
  const ctx = { app, opts, active: new Map(), requestApproval: (conv: string, name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>, onDone?: Card['onDone']) => cards.push({ conv, name, summary, args, run, ...(onDone ? { onDone } : {}) }) } as unknown as RouteCtx;
  const handler = createInfraRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json, text };
  };
  return { call, cards };
}

test('t212c db: what counts as a read; comments, strings and quoted names do not fool it', () => {
  for (const s of ['SELECT * FROM users', 'select id from users where note = \'drop table x; delete\'', 'WITH a AS (SELECT 1) SELECT * FROM a', 'EXPLAIN SELECT 1', 'SHOW TABLES', 'PRAGMA table_info(users)', 'SELECT "into" FROM t', 'SELECT 1 -- delete everything\n', 'SELECT 1;']) assert.equal(sqlKind(s), 'read', s);
  for (const s of ['DELETE FROM users', 'UPDATE users SET a = 1', 'WITH x AS (DELETE FROM users RETURNING *) SELECT * FROM x', 'SELECT * INTO backup FROM users', 'SELECT * FROM users FOR UPDATE', 'SELECT pg_terminate_backend(42)', 'PRAGMA journal_mode = DELETE', 'VACUUM', 'SELECT nextval(\'s\')', 'EXPLAIN ANALYZE DELETE FROM users']) assert.equal(sqlKind(s), 'write', s);
  assert.equal(sqlKind('SELECT 1; DROP TABLE users'), 'multi');
  assert.equal(sqlKind('  '), 'empty');
});

test('t212c db: SQLite opens read-only; the schema, a query, a refused change, explain advice and a change after OK', async (t) => {
  const { app, p, ws } = setup(t);
  const c = saveConnection(app, p, { name: 'main', kind: 'sqlite', file: 'data/app.db' });
  assert.equal(c.readOnly, true);
  const s = await readSchema(app, p, 'main');
  assert.deepEqual(s.tables.map((x) => x.name), ['teams', 'users']);
  const users = s.tables.find((x) => x.name === 'users')!;
  assert.equal(users.columns.find((x) => x.name === 'team_id')!.key, 'FK teams.id');
  assert.ok(users.indexes.some((i) => i.unique && i.columns.includes('email')));
  // The live tables can become the project's data design.
  const design = tablesForDesign(s.tables);
  assert.equal(design.find((x) => x.name === 'users')!.columns.find((x) => x.name === 'team_id')!.ref, 'teams.id');
  const r = await runQuery(app, p, 'main', 'SELECT email, city FROM users ORDER BY id');
  assert.deepEqual(r.columns, ['email', 'city']);
  assert.deepEqual(r.rows, [['alex@example.com', 'Lyon'], ['sam@example.com', 'Oslo']]);
  await assert.rejects(runQuery(app, p, 'main', 'DELETE FROM users'), /changes the database/);
  await assert.rejects(runQuery(app, p, 'main', 'SELECT 1; DELETE FROM users'), /One statement at a time/);
  assert.equal((await runQuery(app, p, 'main', 'SELECT count(*) AS n FROM users')).rows[0][0], '2', 'nothing was deleted');
  const ex = await explainQuery(app, p, 'main', "SELECT * FROM users WHERE city = 'Lyon'");
  assert.match(ex.plan, /SCAN users/);
  assert.ok(ex.advice.some((a) => a.sql === 'CREATE INDEX idx_users_city ON users (city);'), JSON.stringify(ex.advice));
  assert.ok(ex.advice.some((a) => /SELECT \*/.test(a.text)));
  assert.equal((await slowQueries(app, p, 'main')).available, false);
  // A change (here directly; the routes and her tool reach it only through the card).
  await runWrite(app, p, 'main', "UPDATE users SET city = 'Paris' WHERE id = 1");
  assert.equal((await runQuery(app, p, 'main', 'SELECT city FROM users WHERE id = 1')).rows[0][0], 'Paris');
  // A failing change rolls back as one transaction.
  await assert.rejects(runWrite(app, p, 'main', "UPDATE users SET city = 'Rome' WHERE id = 2; INSERT INTO nope VALUES (1)"));
  assert.equal((await runQuery(app, p, 'main', 'SELECT city FROM users WHERE id = 2')).rows[0][0], 'Oslo');
  assert.ok(ws);
});

test('t212c db: Postgres through psql: the password from the vault, a read-only session, CSV, plan advice, slow queries', async (t) => {
  const { app, p } = setup(t);
  const calls: { program: string; args: string[]; env: Record<string, string> }[] = [];
  let answer: CliRun = { code: 0, stdout: 'email,city\nalex@example.com,"Lyon, FR"\n', stderr: '' };
  dbDeps.cli = async (program, args, env) => (calls.push({ program, args, env }), answer);
  const c = saveConnection(app, p, { name: 'Prod', kind: 'postgres', host: 'db.example.com', port: 5432, database: 'weather', user: 'reader', ssl: true, password: 'pw-alex-77231' });
  assert.equal(c.secret, 'DB_PROD_PASSWORD');
  assert.equal(c.passwordSet, true);
  assert.ok(!JSON.stringify(getConfig(app, p.id, 'db-connections')).includes('pw-alex'), 'the password is not in the connection');
  assert.equal(projectEnv(app, p.id).DB_PROD_PASSWORD, 'pw-alex-77231');
  const r = await runQuery(app, p, 'prod', 'SELECT email, city FROM users');
  assert.deepEqual(r.rows, [['alex@example.com', 'Lyon, FR']]);
  assert.equal(calls[0].program, 'psql');
  assert.equal(calls[0].env.PGPASSWORD, 'pw-alex-77231');
  assert.match(calls[0].env.PGOPTIONS, /default_transaction_read_only=on/);
  assert.equal(calls[0].env.PGSSLMODE, 'require');
  assert.ok(!calls[0].args.includes('-1'));
  assert.ok(!calls[0].args.join(' ').includes('pw-alex'), 'never on the command line');
  // Explain: a sequential scan of a big table → the index that helps.
  answer = { code: 0, stdout: `"QUERY PLAN"\n"${JSON.stringify([{ Plan: { 'Node Type': 'Seq Scan', 'Relation Name': 'users', 'Plan Rows': 52000, 'Total Cost': 1200, Filter: "(city = 'Lyon')" } }]).replace(/"/g, '""')}"\n`, stderr: '' };
  const ex = await explainQuery(app, p, 'prod', "SELECT id FROM users WHERE city = 'Lyon'");
  assert.match(calls.at(-1)!.args.at(-1)!, /^EXPLAIN \(FORMAT JSON\) SELECT/);
  assert.match(ex.plan, /Seq Scan on users \(rows 52000/);
  assert.equal(ex.advice[0].level, 'high');
  assert.equal(ex.advice[0].sql, 'CREATE INDEX idx_users_city ON users (city);');
  // Slow queries: off on the server → plain steps, not an error.
  answer = { code: 1, stdout: '', stderr: 'ERROR:  relation "pg_stat_statements" does not exist' };
  const slow = await slowQueries(app, p, 'prod');
  assert.equal(slow.available, false);
  assert.match(slow.note, /pg_stat_statements/);
  answer = { code: 0, stdout: 'query,calls,round,round\n"SELECT * FROM users WHERE email LIKE \'%@x.com\'",40,812.5,32500\n', stderr: '' };
  const slow2 = await slowQueries(app, p, 'prod');
  assert.equal(slow2.queries[0].meanMs, 812.5);
  assert.ok(slow2.queries[0].advice.some((a) => /starts with %/.test(a.text)));
  // A change: no read-only session, one transaction.
  answer = { code: 0, stdout: '', stderr: '' };
  await runWrite(app, p, 'prod', 'CREATE INDEX idx_users_city ON users (city)');
  assert.equal(calls.at(-1)!.env.PGOPTIONS, undefined);
  assert.ok(calls.at(-1)!.args.includes('-1'));
  // No client on this computer: a plain step.
  dbDeps.cli = async () => ({ code: null, stdout: '', stderr: '', missing: true });
  await assert.rejects(runQuery(app, p, 'prod', 'SELECT 1'), /psql\) isn’t on this computer/);
});

test('t212c db: MySQL through mysql: a read-only session first, tab-separated rows, plan advice', async (t) => {
  const { app, p } = setup(t);
  const calls: { args: string[]; env: Record<string, string> }[] = [];
  dbDeps.cli = async (_program, args, env) => (calls.push({ args, env }), { code: 0, stdout: 'id\tnote\n1\tline\\none\n2\tNULL\n', stderr: '' });
  saveConnection(app, p, { name: 'shop', kind: 'mysql', host: '127.0.0.1', database: 'shop', user: 'alex', password: 'my-secret-pw' });
  const r = await runQuery(app, p, 'shop', 'SELECT id, note FROM orders');
  assert.deepEqual(r.rows, [['1', 'line\none'], ['2', 'NULL']]);
  assert.equal(calls[0].env.MYSQL_PWD, 'my-secret-pw');
  assert.match(calls[0].args.at(-1)!, /^SET SESSION TRANSACTION READ ONLY; .*SELECT id, note FROM orders$/);
  assert.deepEqual(parseBatch('a\tb\nx\\ty\tz\n'), [['a', 'b'], ['x\ty', 'z']]);
  assert.deepEqual(parseCsv('a,b\n"x ""y""",z\n'), [['a', 'b'], ['x "y"', 'z']]);
  const adv = planAdvice('mysql', { query_block: { ordering_operation: { using_filesort: true, table: { table_name: 'orders', access_type: 'ALL', rows_examined_per_scan: 90000 } } } }, 'SELECT * FROM orders WHERE status = 1 ORDER BY created_at');
  assert.ok(adv.some((a) => a.sql === 'CREATE INDEX idx_orders_status ON orders (status);'));
  assert.ok(adv.some((a) => /filesort/.test(a.text)));
  assert.ok(sqlAdvice('SELECT id FROM t WHERE lower(email) = \'a\'').some((a) => /function around a column/.test(a.text)));
});

test('t212c db routes: the owner reads; a change and a migration wait for the card; Deny changes nothing; members get 403', async (t) => {
  const { app, pid } = setup(t);
  const { call, cards } = await serve(t, app);
  const add = await call(`/infra/${pid}/db`, 'POST', { name: 'main', kind: 'sqlite', file: 'data/app.db' });
  assert.equal(add.status, 200, add.text);
  const id = add.json.database.id;
  assert.equal((await call(`/infra/${pid}/db`, 'POST', { name: 'main', kind: 'sqlite', file: 'x.db' })).status, 400, 'the name is taken');
  assert.equal((await call(`/infra/${pid}/db`, 'POST', { name: 'bad', kind: 'oracle' })).status, 400);
  assert.equal((await call(`/infra/${pid}/db/${id}/test`, 'POST', {})).json.database.checked.ok, true);
  const v = await call(`/infra/${pid}`);
  assert.equal(v.json.databases.length, 1);
  assert.ok('workbench' in v.json && 'infra' in v.json);
  assert.equal((await call(`/infra/${pid}/db/${id}/schema`)).json.tables.length, 2);
  assert.match((await call(`/infra/${pid}/db/${id}/schema`)).json.mermaid, /erDiagram/);
  assert.equal((await call(`/infra/${pid}/db/${id}/query`, 'POST', { sql: 'SELECT count(*) FROM users' })).json.result.rows[0][0], '2');
  assert.equal((await call(`/infra/${pid}/db/${id}/query`, 'POST', { sql: 'DELETE FROM users' })).status, 409);
  // A change: the card, nothing before it.
  const w = await call(`/infra/${pid}/db/${id}/write`, 'POST', { sql: 'DELETE FROM users WHERE id = 2' });
  assert.equal(w.status, 200, w.text);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'db_write');
  assert.match(cards[0].summary, /Change the database “main” \(sqlite\): DELETE FROM users WHERE id = 2/);
  assert.equal((await call(`/infra/${pid}/db/${id}/query`, 'POST', { sql: 'SELECT count(*) FROM users' })).json.result.rows[0][0], '2', 'nothing ran before the OK');
  cards[0].onDone?.({ ok: false, status: 'stopped', text: 'denied' });
  assert.equal((await call(`/infra/${pid}/db/${id}/query`, 'POST', { sql: 'SELECT count(*) FROM users' })).json.result.rows[0][0], '2');
  await call(`/infra/${pid}/db/${id}/write`, 'POST', { sql: 'DELETE FROM users WHERE id = 2' });
  assert.match(await cards[1].run(), /Done on main/);
  assert.equal((await call(`/infra/${pid}/db/${id}/query`, 'POST', { sql: 'SELECT count(*) FROM users' })).json.result.rows[0][0], '1');
  assert.equal((await call(`/infra/${pid}/db/${id}/write`, 'POST', { sql: 'SELECT 1' })).status, 400, 'a read is not a change');
  // The advised index as a migration file; a migration runs only after the card.
  const adv = await call(`/infra/${pid}/db/advice`, 'POST', { sql: 'CREATE INDEX idx_users_city ON users (city);' });
  assert.equal(adv.json.file, 'db/migrations/0001_index.sql');
  assert.equal((await call(`/infra/${pid}/db/advice`, 'POST', { sql: 'DROP TABLE users' })).status, 400);
  const mig = await call(`/infra/${pid}/db/${id}/write`, 'POST', { file: 'db/migrations/0001_index.sql' });
  assert.equal(mig.status, 200);
  assert.match(cards[2].summary, /Run the migration db\/migrations\/0001_index\.sql/);
  assert.equal((await call(`/infra/${pid}/db/${id}/write`, 'POST', { file: '../../secret.sql' })).status, 400);
  await cards[2].run();
  assert.ok((await call(`/infra/${pid}/db/${id}/schema`)).json.tables.find((x: { name: string }) => x.name === 'users').indexes.some((i: { name: string }) => i.name === 'idx_users_city'));
  assert.equal((await call(`/infra/${pid}/db/${id}`, 'DELETE')).json.databases.length, 0);
  // Members and the demo.
  for (const opts of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, opts);
    for (const [path, method] of [[`/infra/${pid}`, 'GET'], [`/infra/${pid}/db`, 'POST'], [`/infra/${pid}/api/send`, 'POST'], [`/infra/${pid}/iac/plan`, 'POST']] as const) {
      const r = await other.call(path, method, method === 'GET' ? undefined : { name: 'x' });
      assert.equal(r.status, 403, `${JSON.stringify(opts)} ${method} ${path}`);
    }
  }
});

test('t212c db tools: reading runs on its own, a change asks first, passwords never pass through her', async (t) => {
  const { app, pid } = setup(t);
  const tools = createInfraTools(() => app);
  const tool = (n: string) => tools.find((x) => x.spec.name === n)!;
  const conv = app.store.createConversation({ title: 'x', projectId: pid });
  const ctx = { conversationId: conv.id } as never;
  const added = await tool('db_connections').run({ action: 'add', connection: { name: 'main', kind: 'sqlite', file: 'data/app.db', password: 'should-be-dropped' } }, ctx);
  assert.match(added, /Added “main”/);
  assert.ok(!JSON.stringify(getConfig(app, pid, 'db-connections')).includes('should-be-dropped'));
  assert.match(await tool('db_connections').run({ action: 'schema' }, ctx), /- users: id INTEGER PK, email TEXT, team_id INTEGER FK teams\.id/);
  assert.match(await tool('db_query').run({ sql: 'SELECT email FROM users ORDER BY id' }, ctx), /alex@example\.com/);
  const q = tool('db_query');
  assert.equal(q.defaultPermission, 'auto');
  assert.equal(q.asksFirst!({ sql: 'SELECT 1' }), false);
  assert.equal(q.asksFirst!({ sql: 'DELETE FROM users' }), true);
  assert.equal(q.asksFirst!({ action: 'write', sql: 'x' }), true);
  assert.equal(q.asksFirst!({ action: 'migrate', file: 'a.sql' }), true);
  assert.match(q.summarize({ action: 'write', database: 'main', sql: 'DELETE FROM users' }), /Change the database main:\nDELETE FROM users/);
  assert.match(await q.run({ action: 'explain', sql: "SELECT * FROM users WHERE city = 'x'" }, ctx), /CREATE INDEX idx_users_city/);
  // Members and the demo have no such tools (main.ts) and every call checks again.
  const member = Object.assign(Object.create(app), { member: { id: 'm1' } });
  await assert.rejects(createInfraTools(() => member)[0].run({}, ctx), /Only the owner/);
  const perms = Object.fromEntries(tools.map((x) => [x.spec.name, x.defaultPermission]));
  assert.deepEqual(perms, { db_connections: 'auto', db_query: 'auto', api_request: 'auto', api_contract: 'auto', infra_plan: 'auto', infra_apply: 'ask' });
});
