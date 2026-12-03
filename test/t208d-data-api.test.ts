// T208 D item 27: the data and API designer. Tables checked, a Mermaid ER diagram, migrations as the
// difference since the last one (removals only as comments), Prisma and Drizzle files, a mock API from
// the tables written as files and started through the jobs and the preview (both fakes here).
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { apiFromModel, dataText, drizzleSchema, getApi, getModel, mermaidEr, migrationSql, openApi, prismaModels, runMockApi, saveApi, saveModel, tablesFromBrief, writeMigration, writeMockApi } from '../src/platform/data-api.ts';
import { platformSection } from '../src/platform/prompt.ts';
import { setSecret } from '../src/platform/secrets.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const TABLES = [
  { name: 'teams', columns: [{ name: 'id', type: 'id' }, { name: 'name', type: 'text', required: true }] },
  { name: 'users', columns: [{ name: 'id', type: 'id' }, { name: 'email', type: 'text', required: true, unique: true }, { name: 'team_id', type: 'int', ref: 'teams.id' }] },
];

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Team app')!;
  app.planner!.updateProject(pid, { workspace: 'team-app' });
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  const ws = join(dir, 'workspaces', 'team-app');
  mkdirSync(ws, { recursive: true });
  return { app, pid, p, ws };
}

test('t208d data: tables are checked; the diagram, SQL, Prisma and Drizzle follow the design', (t) => {
  const { app, p } = setup(t);
  assert.throws(() => saveModel(app, p, { tables: [{ name: 'bad name', columns: [] }] }));
  assert.throws(() => saveModel(app, p, { tables: [{ name: 'users', columns: [{ name: 'team_id', type: 'int', ref: 'nowhere.id' }] }] }), /isn’t one of the tables/);
  const m = saveModel(app, p, { db: 'postgres', tables: TABLES });
  assert.equal(m.tables.length, 2);
  const er = mermaidEr(m.tables);
  assert.match(er, /^erDiagram/);
  assert.match(er, /teams \|\|--o\{ users : "team_id"/);
  const sql = migrationSql([], m.tables, 'postgres').join('\n');
  assert.match(sql, /CREATE TABLE "users" \(\n {2}"id" BIGSERIAL PRIMARY KEY,\n {2}"email" TEXT NOT NULL UNIQUE,\n {2}"team_id" BIGINT REFERENCES "teams"\("id"\)\n\);/);
  // The next one is only the difference; removals are commented out.
  const after = [{ ...m.tables[1], columns: [...m.tables[1].columns.filter((c) => c.name !== 'team_id'), { name: 'joined', type: 'datetime' as const, required: true }] }];
  const diff = migrationSql(m.tables, after, 'sqlite');
  assert.deepEqual(diff, ['ALTER TABLE "users" ADD COLUMN "joined" TEXT;', '-- Removed from the design (check before running): ALTER TABLE "users" DROP COLUMN "team_id";', '-- Removed from the design (check before running): DROP TABLE "teams";']);
  assert.match(prismaModels(m.tables), /model Users \{[\s\S]*email String @unique[\s\S]*team_id_rel Teams\? @relation\(fields: \[team_id\], references: \[id\]\)[\s\S]*@@map\("users"\)/);
  assert.match(drizzleSchema(m.tables, 'sqlite'), /export const users = sqliteTable\('users', \{[\s\S]*team_id: integer\('team_id'\)\.references\(\(\) => teams\.id\),/);
  assert.match(drizzleSchema(m.tables, 'postgres'), /bigserial\('id', \{ mode: 'number' \}\)\.primaryKey\(\)/);
  // Starting tables from the brief's glossary.
  assert.deepEqual(tablesFromBrief({ glossary: [{ term: 'Garden bed', meaning: '' }, { term: 'Plant', meaning: '' }] } as never).map((x) => x.name), ['garden_beds', 'plants']);
});

test('t208d data: migrations are numbered files with the change since the last one; the ORM file comes along', (t) => {
  const { app, p, ws } = setup(t);
  saveModel(app, p, { db: 'sqlite', orm: 'drizzle', tables: TABLES });
  const first = writeMigration(app, p, 'First tables');
  assert.deepEqual(first.files, ['db/migrations/0001_first_tables.sql', 'db/schema.ts']);
  assert.match(readFileSync(join(ws, 'db', 'migrations', '0001_first_tables.sql'), 'utf8'), /CREATE TABLE "teams"/);
  const again = writeMigration(app, p);
  assert.deepEqual(again.sql, [], 'nothing changed');
  saveModel(app, p, { tables: [TABLES[0], { ...TABLES[1], columns: [...TABLES[1].columns, { name: 'nickname', type: 'text' }] }] });
  const second = writeMigration(app, p, 'nickname');
  assert.equal(second.files[0], 'db/migrations/0002_nickname.sql');
  assert.deepEqual(second.sql, ['ALTER TABLE "users" ADD COLUMN "nickname" TEXT;']);
  assert.equal(getModel(app, p).migrations.length, 2);
  // Prisma: a new schema file once, then a models file to copy from (never overwriting his schema).
  saveModel(app, p, { orm: 'prisma' });
  mkdirSync(join(ws, 'prisma'), { recursive: true });
  writeFileSync(join(ws, 'prisma', 'schema.prisma'), '// Alex’s own schema\n');
  saveModel(app, p, { tables: [...getModel(app, p).tables, { name: 'notes', columns: [{ name: 'id', type: 'id' }] }] });
  const third = writeMigration(app, p, 'notes');
  assert.ok(third.files.includes('prisma/models.generated.prisma'));
  assert.equal(readFileSync(join(ws, 'prisma', 'schema.prisma'), 'utf8'), '// Alex’s own schema\n');
});

test('t208d data: the mock API from the tables, written as files and run through a job and the preview', async (t) => {
  const { app, pid, p, ws } = setup(t);
  saveModel(app, p, { tables: TABLES });
  const eps = apiFromModel(getModel(app, p).tables);
  assert.equal(eps.length, 10);
  assert.deepEqual(eps.slice(0, 2).map((e) => `${e.method} ${e.path}`), ['GET /teams', 'GET /teams/:id']);
  assert.throws(() => saveApi(app, p, { endpoints: [{ method: 'BREW', path: '/x' }] }), /isn’t one of/);
  assert.throws(() => saveApi(app, p, { endpoints: [{ method: 'GET', path: '/../etc' }] }), /isn’t a path/);
  const files = writeMockApi(app, p);
  assert.deepEqual(files, ['mock-api/spec.json', 'mock-api/openapi.json', 'mock-api/server.mjs']);
  assert.equal(JSON.parse(readFileSync(join(ws, 'mock-api', 'spec.json'), 'utf8')).endpoints.length, 10, 'made from the tables');
  assert.ok((openApi(getApi(app, p)).paths as Record<string, unknown>)['/users/{id}']);
  assert.match(readFileSync(join(ws, 'mock-api', 'server.mjs'), 'utf8'), /process\.env\.PORT/);
  // Run: a kept job with PORT, then the preview (fakes).
  const started: { command: string; env?: Record<string, string>; keep?: boolean }[] = [];
  (app as unknown as { jobs: unknown }).jobs = { start: (o: { command: string; env?: Record<string, string>; keep?: boolean }) => (started.push(o), { job: { id: 7 } }) };
  (app as unknown as { previews: unknown }).previews = { start: async () => ({ token: 'tok1', path: '/' }) };
  const r = await runMockApi(app, p, { waitMs: 500 });
  assert.equal(r.jobId, 7);
  assert.equal(started[0].command, 'node mock-api/server.mjs');
  assert.equal(started[0].keep, true);
  assert.equal(started[0].env?.PORT, String(r.port));
  assert.equal(r.url, '/preview/tok1/');
  assert.match(dataText(getModel(app, p), getApi(app, p)), /teams\(id id, name text\)/);
  // Her prompt names the tables and the secrets (never a value).
  setSecret(app, pid, 'DATABASE_URL', 'postgres://alex:secret-pw@db/team');
  const s = platformSection(app, { projectId: pid, partner: null } as never)!;
  assert.match(s, /Tables: teams, users/);
  assert.match(s, /DATABASE_URL/);
  assert.ok(!s.includes('secret-pw'));
});
