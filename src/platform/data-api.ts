// T208 D item 27: the data and API designer. Tables and relations per project (drafted by her from the
// brief, or by the owner), shown as a Mermaid diagram (web/diagrams.js, T207); migrations written for
// the project's database and ORM (SQL files for SQLite and Postgres; Prisma or Drizzle models when the
// project uses them); and a mock API: a tiny local server (no dependencies) from a spec she writes, run
// as a background job and opened in the preview, so screens can be clicked before the backend exists.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import type { ProjectBrief } from '../project-brief.ts';
import { previewUrl } from '../preview.ts';
import { getConfig, needWorkspace, PlatformError, projectConversation, setConfig, workspaceOf } from './common.ts';

export const COLUMN_TYPES = ['id', 'text', 'int', 'real', 'bool', 'date', 'datetime', 'json', 'uuid'] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];
export interface Column {
  name: string;
  type: ColumnType;
  required?: boolean;
  unique?: boolean;
  /** A relation: `table.column` it points to. */
  ref?: string;
}
export interface Table {
  name: string;
  note?: string;
  columns: Column[];
}
export interface DataModel {
  db: 'sqlite' | 'postgres';
  orm: 'none' | 'prisma' | 'drizzle';
  tables: Table[];
  /** The tables as they were at the last migration written (the next one is the difference). */
  migrated?: Table[];
  migrations: { file: string; at: string }[];
  updatedAt: string;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const TABLES_MAX = 40;
const COLUMNS_MAX = 60;

/** What the workspace says: Prisma or Drizzle, Postgres or SQLite. */
export function detectDb(dir: string | undefined): Pick<DataModel, 'db' | 'orm'> {
  let deps: Record<string, string> = {};
  try {
    const pkg = JSON.parse(readFileSync(join(dir ?? '', 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  } catch {
    /* no package.json */
  }
  const has = (d: string) => Object.prototype.hasOwnProperty.call(deps, d);
  const orm = has('prisma') || has('@prisma/client') || (dir && existsSync(join(dir, 'prisma', 'schema.prisma'))) ? 'prisma' : has('drizzle-orm') ? 'drizzle' : 'none';
  let db: DataModel['db'] = has('pg') || has('postgres') || has('@neondatabase/serverless') ? 'postgres' : 'sqlite';
  if (orm === 'prisma' && dir) {
    const schema = (() => {
      try {
        return readFileSync(join(dir, 'prisma', 'schema.prisma'), 'utf8');
      } catch {
        return '';
      }
    })();
    if (/provider\s*=\s*"postgresql"/.test(schema)) db = 'postgres';
  }
  return { db, orm };
}

export function getModel(app: AppContext, p: Project): DataModel {
  const saved = getConfig<DataModel>(app, p.id, 'data');
  if (saved) return saved;
  return { ...detectDb(workspaceOf(app, p)), tables: [], migrations: [], updatedAt: '' };
}

function checkTables(raw: unknown): Table[] {
  if (!Array.isArray(raw)) throw new PlatformError('Give the tables as a list.');
  if (raw.length > TABLES_MAX) throw new PlatformError(`At most ${TABLES_MAX} tables.`);
  const tables: Table[] = raw.map((t) => {
    const o = (t ?? {}) as Record<string, unknown>;
    const name = String(o.name ?? '').trim();
    if (!NAME.test(name)) throw new PlatformError(`“${name}” isn’t a table name (letters, digits, underscores).`);
    const cols = Array.isArray(o.columns) ? o.columns : [];
    if (cols.length > COLUMNS_MAX) throw new PlatformError(`A table has at most ${COLUMNS_MAX} columns.`);
    const columns: Column[] = cols.map((c) => {
      const x = (c ?? {}) as Record<string, unknown>;
      const cn = String(x.name ?? '').trim();
      if (!NAME.test(cn)) throw new PlatformError(`“${cn}” isn’t a column name in ${name}.`);
      const type = String(x.type ?? 'text') as ColumnType;
      if (!COLUMN_TYPES.includes(type)) throw new PlatformError(`${name}.${cn}: the type must be one of ${COLUMN_TYPES.join(', ')}.`);
      const ref = x.ref ? String(x.ref).trim() : '';
      if (ref && !/^[A-Za-z_]\w*\.[A-Za-z_]\w*$/.test(ref)) throw new PlatformError(`${name}.${cn}: a relation is written table.column.`);
      return { name: cn, type, ...(x.required ? { required: true } : {}), ...(x.unique ? { unique: true } : {}), ...(ref ? { ref } : {}) };
    });
    if (new Set(columns.map((c) => c.name.toLowerCase())).size !== columns.length) throw new PlatformError(`${name} has a column twice.`);
    return { name, ...(o.note ? { note: String(o.note).replace(/\s+/g, ' ').trim().slice(0, 200) } : {}), columns };
  });
  if (new Set(tables.map((t) => t.name.toLowerCase())).size !== tables.length) throw new PlatformError('A table name is used twice.');
  for (const t of tables) for (const c of t.columns) if (c.ref && !tables.some((x) => x.name === c.ref!.split('.')[0])) throw new PlatformError(`${t.name}.${c.name} points to ${c.ref}, which isn’t one of the tables.`);
  return tables;
}

export function saveModel(app: AppContext, p: Project, patch: Record<string, unknown>): DataModel {
  const cur = getModel(app, p);
  const next: DataModel = { ...cur, updatedAt: app.now().toISOString() };
  if (patch.tables !== undefined) next.tables = checkTables(patch.tables);
  if (patch.db !== undefined) {
    if (patch.db !== 'sqlite' && patch.db !== 'postgres') throw new PlatformError('Pick SQLite or Postgres.');
    next.db = patch.db;
  }
  if (patch.orm !== undefined) {
    if (!['none', 'prisma', 'drizzle'].includes(String(patch.orm))) throw new PlatformError('Pick none, Prisma or Drizzle.');
    next.orm = patch.orm as DataModel['orm'];
  }
  setConfig(app, p.id, 'data', next);
  return next;
}

/** Starting tables from the brief's glossary (each term a table with an id, a name and when it was made). */
export function tablesFromBrief(brief: Pick<ProjectBrief, 'glossary'>): Table[] {
  return brief.glossary
    .map((g) => g.term.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''))
    .filter((n, i, all) => NAME.test(n) && all.indexOf(n) === i)
    .slice(0, 12)
    .map((name) => ({ name: name.endsWith('s') ? name : `${name}s`, columns: [{ name: 'id', type: 'id' as const }, { name: 'name', type: 'text' as const, required: true }, { name: 'created_at', type: 'datetime' as const, required: true }] }));
}

// ---------------------------------------------------------------- the diagram

const MERMAID_TYPE: Record<ColumnType, string> = { id: 'int', text: 'string', int: 'int', real: 'float', bool: 'boolean', date: 'date', datetime: 'datetime', json: 'json', uuid: 'uuid' };
export function mermaidEr(tables: Table[]): string {
  if (!tables.length) return '';
  const lines = ['erDiagram'];
  for (const t of tables) {
    lines.push(`  ${t.name} {`);
    for (const c of t.columns) lines.push(`    ${MERMAID_TYPE[c.type]} ${c.name}${c.type === 'id' ? ' PK' : c.ref ? ' FK' : c.unique ? ' UK' : ''}`);
    lines.push('  }');
  }
  for (const t of tables) for (const c of t.columns) if (c.ref) lines.push(`  ${c.ref.split('.')[0]} ||--o{ ${t.name} : "${c.name}"`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- migrations

function sqlType(c: Column, db: DataModel['db']): string {
  const pg = db === 'postgres';
  switch (c.type) {
    case 'id': return pg ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    case 'int': return pg ? 'BIGINT' : 'INTEGER';
    case 'real': return pg ? 'DOUBLE PRECISION' : 'REAL';
    case 'bool': return pg ? 'BOOLEAN' : 'INTEGER';
    case 'date': return pg ? 'DATE' : 'TEXT';
    case 'datetime': return pg ? 'TIMESTAMPTZ' : 'TEXT';
    case 'json': return pg ? 'JSONB' : 'TEXT';
    case 'uuid': return pg ? 'UUID' : 'TEXT';
    default: return 'TEXT';
  }
}
const q = (n: string) => `"${n}"`;
function columnSql(c: Column, db: DataModel['db']): string {
  const ref = c.ref ? ` REFERENCES ${q(c.ref.split('.')[0])}(${q(c.ref.split('.')[1])})` : '';
  return `${q(c.name)} ${sqlType(c, db)}${c.type !== 'id' && c.required ? ' NOT NULL' : ''}${c.unique && c.type !== 'id' ? ' UNIQUE' : ''}${ref}`;
}
function createTable(t: Table, db: DataModel['db']): string {
  return `CREATE TABLE ${q(t.name)} (\n${t.columns.map((c) => `  ${columnSql(c, db)}`).join(',\n')}\n);`;
}

/** The SQL that takes `before` to `after`: new tables, new columns; removals are written commented out (never run by surprise). */
export function migrationSql(before: Table[], after: Table[], db: DataModel['db']): string[] {
  const out: string[] = [];
  for (const t of after) {
    const old = before.find((x) => x.name === t.name);
    if (!old) {
      out.push(createTable(t, db));
      continue;
    }
    for (const c of t.columns) if (!old.columns.some((x) => x.name === c.name)) out.push(`ALTER TABLE ${q(t.name)} ADD COLUMN ${columnSql(c.type === 'id' ? { ...c, type: 'int' } : { ...c, required: false }, db)};`);
    for (const c of old.columns) if (!t.columns.some((x) => x.name === c.name)) out.push(`-- Removed from the design (check before running): ALTER TABLE ${q(t.name)} DROP COLUMN ${q(c.name)};`);
  }
  for (const t of before) if (!after.some((x) => x.name === t.name)) out.push(`-- Removed from the design (check before running): DROP TABLE ${q(t.name)};`);
  return out;
}

const PRISMA_TYPE: Record<ColumnType, string> = { id: 'Int', text: 'String', int: 'Int', real: 'Float', bool: 'Boolean', date: 'DateTime', datetime: 'DateTime', json: 'Json', uuid: 'String' };
const pascal = (s: string) => s.replace(/(^|_)([a-z0-9])/g, (_m, _u, c: string) => c.toUpperCase());
export function prismaModels(tables: Table[]): string {
  return tables.map((t) => {
    const lines = t.columns.map((c) => {
      if (c.type === 'id') return `  ${c.name} Int @id @default(autoincrement())`;
      const attrs = [c.unique ? '@unique' : '', c.type === 'uuid' ? '@db.Uuid' : ''].filter(Boolean).join(' ');
      return `  ${c.name} ${PRISMA_TYPE[c.type]}${c.required ? '' : '?'}${attrs ? ` ${attrs}` : ''}`;
    });
    for (const c of t.columns.filter((x) => x.ref)) {
      const [rt, rc] = c.ref!.split('.');
      lines.push(`  ${c.name}_rel ${pascal(rt)}${c.required ? '' : '?'} @relation(fields: [${c.name}], references: [${rc}])`);
    }
    return `model ${pascal(t.name)} {\n${lines.join('\n')}\n  @@map("${t.name}")\n}`;
  }).join('\n\n');
}

export function drizzleSchema(tables: Table[], db: DataModel['db']): string {
  const pg = db === 'postgres';
  const imp = pg ? "import { pgTable, bigserial, bigint, text, doublePrecision, boolean, date, timestamp, jsonb, uuid } from 'drizzle-orm/pg-core';" : "import { sqliteTable, integer, text, real } from 'drizzle-orm/sqlite-core';";
  const col = (c: Column): string => {
    const ref = c.ref ? `.references(() => ${c.ref.split('.')[0]}.${c.ref.split('.')[1]})` : '';
    const req = c.required && c.type !== 'id' ? '.notNull()' : '';
    const uni = c.unique ? '.unique()' : '';
    let base: string;
    if (pg) base = { id: `bigserial('${c.name}', { mode: 'number' }).primaryKey()`, text: `text('${c.name}')`, int: `bigint('${c.name}', { mode: 'number' })`, real: `doublePrecision('${c.name}')`, bool: `boolean('${c.name}')`, date: `date('${c.name}')`, datetime: `timestamp('${c.name}', { withTimezone: true })`, json: `jsonb('${c.name}')`, uuid: `uuid('${c.name}')` }[c.type];
    else base = { id: `integer('${c.name}').primaryKey({ autoIncrement: true })`, text: `text('${c.name}')`, int: `integer('${c.name}')`, real: `real('${c.name}')`, bool: `integer('${c.name}', { mode: 'boolean' })`, date: `text('${c.name}')`, datetime: `text('${c.name}')`, json: `text('${c.name}', { mode: 'json' })`, uuid: `text('${c.name}')` }[c.type];
    return `  ${c.name}: ${base}${req}${uni}${ref},`;
  };
  return `// Made by Sara from the project's data design. Change the design, then write it again.\n${imp}\n\n${tables.map((t) => `export const ${t.name} = ${pg ? 'pgTable' : 'sqliteTable'}('${t.name}', {\n${t.columns.map(col).join('\n')}\n});`).join('\n\n')}\n`;
}

/** T212 C7: the next numbered migration file in db/migrations (the folder is made); shared with the live database tools. */
export function nextMigrationFile(dir: string, name: string): string {
  const mdir = join(dir, 'db', 'migrations');
  mkdirSync(mdir, { recursive: true });
  const n = readdirSync(mdir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).length + 1;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'design';
  return `db/migrations/${String(n).padStart(4, '0')}_${slug}.sql`;
}

/** Writes the next migration (and the ORM's models) into the workspace. */
export function writeMigration(app: AppContext, p: Project, name = 'design'): { files: string[]; sql: string[]; note: string } {
  const dir = needWorkspace(app, p);
  const m = getModel(app, p);
  if (!m.tables.length) throw new PlatformError('Design the tables first.', 409);
  const sql = migrationSql(m.migrated ?? [], m.tables, m.db);
  const files: string[] = [];
  if (sql.length) {
    const file = nextMigrationFile(dir, name);
    writeFileSync(join(dir, file), `-- ${m.db === 'postgres' ? 'Postgres' : 'SQLite'} migration made by Sara from the project's data design (${app.now().toISOString().slice(0, 10)}).\n${sql.join('\n\n')}\n`);
    files.push(file);
  }
  let note = sql.length ? '' : 'Nothing changed since the last migration.';
  if (m.orm === 'prisma') {
    const schemaFile = join(dir, 'prisma', 'schema.prisma');
    mkdirSync(join(dir, 'prisma'), { recursive: true });
    if (!existsSync(schemaFile)) {
      writeFileSync(schemaFile, `datasource db {\n  provider = "${m.db === 'postgres' ? 'postgresql' : 'sqlite'}"\n  url      = env("DATABASE_URL")\n}\n\ngenerator client {\n  provider = "prisma-client-js"\n}\n\n${prismaModels(m.tables)}\n`);
      files.push('prisma/schema.prisma');
      note = 'Then run: npx prisma migrate dev';
    } else {
      writeFileSync(join(dir, 'prisma', 'models.generated.prisma'), `// Made by Sara from the project's data design: copy these models into schema.prisma.\n${prismaModels(m.tables)}\n`);
      files.push('prisma/models.generated.prisma');
      note = 'Copy the models into prisma/schema.prisma, then run: npx prisma migrate dev';
    }
  }
  if (m.orm === 'drizzle') {
    mkdirSync(join(dir, 'db'), { recursive: true });
    writeFileSync(join(dir, 'db', 'schema.ts'), drizzleSchema(m.tables, m.db));
    files.push('db/schema.ts');
    note = 'Then run: npx drizzle-kit generate';
  }
  setConfig(app, p.id, 'data', { ...m, migrated: m.tables, migrations: [...m.migrations, ...files.filter((f) => f.endsWith('.sql')).map((file) => ({ file, at: app.now().toISOString() }))].slice(-50) });
  return { files, sql, note };
}

// ---------------------------------------------------------------- the mock API

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export interface Endpoint {
  method: (typeof METHODS)[number];
  path: string;
  summary: string;
  status: number;
  response: unknown;
}
export interface ApiSpec {
  name: string;
  endpoints: Endpoint[];
  updatedAt: string;
}

export function getApi(app: AppContext, p: Project): ApiSpec {
  return getConfig<ApiSpec>(app, p.id, 'api') ?? { name: p.name, endpoints: [], updatedAt: '' };
}

export function saveApi(app: AppContext, p: Project, body: Record<string, unknown>): ApiSpec {
  const raw = body.endpoints;
  if (!Array.isArray(raw)) throw new PlatformError('Give the endpoints as a list.');
  if (raw.length > 80) throw new PlatformError('At most 80 endpoints.');
  const endpoints = raw.map((e) => {
    const o = (e ?? {}) as Record<string, unknown>;
    const method = String(o.method ?? 'GET').toUpperCase() as Endpoint['method'];
    if (!METHODS.includes(method)) throw new PlatformError(`${method} isn’t one of ${METHODS.join(', ')}.`);
    const path = String(o.path ?? '').trim();
    if (!/^\/[\w\-./:{}]*$/.test(path) || path.includes('..') || path.length > 200) throw new PlatformError(`“${path}” isn’t a path like /items/:id.`);
    const status = Number(o.status ?? (method === 'POST' ? 201 : method === 'DELETE' ? 204 : 200));
    if (!Number.isInteger(status) || status < 100 || status > 599) throw new PlatformError(`${method} ${path}: the status must be a number like 200.`);
    const response = o.response ?? null;
    if (JSON.stringify(response).length > 50_000) throw new PlatformError(`${method} ${path}: the sample answer is too big.`);
    return { method, path, summary: String(o.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), status, response };
  });
  const spec: ApiSpec = { name: String(body.name ?? p.name).trim().slice(0, 80) || p.name, endpoints, updatedAt: app.now().toISOString() };
  setConfig(app, p.id, 'api', spec);
  return spec;
}

/** A sample value for a column (the mock API's answers). */
function sample(c: Column, i: number): unknown {
  switch (c.type) {
    case 'id': case 'int': return c.ref ? 1 : i;
    case 'real': return 9.5 * i;
    case 'bool': return i % 2 === 1;
    case 'date': return `2026-01-0${i}`;
    case 'datetime': return `2026-01-0${i}T09:00:00Z`;
    case 'json': return {};
    case 'uuid': return `00000000-0000-4000-8000-00000000000${i}`;
    default: return c.name === 'email' ? `alex${i}@example.com` : `${c.name} ${i}`;
  }
}

/** Endpoints from the tables: list, one, add, change and remove for each, with sample rows. */
export function apiFromModel(tables: Table[]): Omit<Endpoint, never>[] {
  const out: Endpoint[] = [];
  for (const t of tables) {
    const rows = [1, 2].map((i) => Object.fromEntries(t.columns.map((c) => [c.name, sample(c, i)])));
    out.push(
      { method: 'GET', path: `/${t.name}`, summary: `List ${t.name}`, status: 200, response: rows },
      { method: 'GET', path: `/${t.name}/:id`, summary: `One of ${t.name}`, status: 200, response: rows[0] },
      { method: 'POST', path: `/${t.name}`, summary: `Add to ${t.name}`, status: 201, response: rows[0] },
      { method: 'PATCH', path: `/${t.name}/:id`, summary: `Change one of ${t.name}`, status: 200, response: rows[0] },
      { method: 'DELETE', path: `/${t.name}/:id`, summary: `Remove one of ${t.name}`, status: 204, response: null },
    );
  }
  return out;
}

/** An OpenAPI 3 outline of the spec (paths, methods, summaries, sample answers). */
export function openApi(spec: ApiSpec): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of spec.endpoints) {
    const p = e.path.replace(/:(\w+)/g, '{$1}');
    paths[p] ??= {};
    paths[p][e.method.toLowerCase()] = { summary: e.summary, responses: { [String(e.status)]: { description: e.summary || 'OK', ...(e.response === null ? {} : { content: { 'application/json': { example: e.response } } }) } } };
  }
  return { openapi: '3.0.3', info: { title: spec.name, version: '0.1.0' }, paths };
}

/** The mock server: plain Node, no packages. Answers the spec's samples; lists keep what POST adds while it runs. */
export const MOCK_SERVER = `// Mock API made by Sara from mock-api/spec.json (no packages needed): node mock-api/server.mjs
// Answers the sample responses of the spec, keeps what POST adds in memory, and lists every endpoint at /.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const spec = JSON.parse(readFileSync(new URL('./spec.json', import.meta.url), 'utf8'));
const port = Number(process.env.PORT || 4010);
const lists = new Map();
const match = (pattern, path) => {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':') || (a[i].startsWith('{') && a[i].endsWith('}'))) params[a[i].replace(/^[:{]|}$/g, '')] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (url.pathname === '/' && req.method === 'GET') {
    res.writeHead(200, { ...cors, 'content-type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><meta charset="utf-8"><title>' + esc(spec.name) + ' mock API</title><h1>' + esc(spec.name) + ' (mock API)</h1><ul>' + spec.endpoints.map((e) => '<li><code>' + e.method + '</code> ' + (e.method === 'GET' && !e.path.includes(':') ? '<a href=".' + esc(e.path) + '">' + esc(e.path) + '</a>' : esc(e.path)) + ' · ' + esc(e.summary || '') + '</li>').join('') + '</ul>');
  }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => {
    for (const e of spec.endpoints) {
      if (e.method !== req.method) continue;
      const params = match(e.path, url.pathname);
      if (!params) continue;
      let out = e.response;
      const base = '/' + url.pathname.split('/').filter(Boolean)[0];
      if (Array.isArray(out)) { if (!lists.has(base)) lists.set(base, [...out]); out = lists.get(base); }
      if (req.method === 'POST' && lists.has(base)) { try { const item = { id: lists.get(base).length + 1, ...JSON.parse(body || '{}') }; lists.get(base).push(item); out = item; } catch {} }
      if (params.id && lists.has(base)) out = lists.get(base).find((x) => String(x.id) === params.id) ?? out;
      res.writeHead(e.status, { ...cors, ...(out === null ? {} : { 'content-type': 'application/json' }) });
      return res.end(out === null ? undefined : JSON.stringify(out, null, 2));
    }
    res.writeHead(404, { ...cors, 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'No such endpoint in the mock API', method: req.method, path: url.pathname }));
  });
}).listen(port, '127.0.0.1', () => console.log('Mock API on http://127.0.0.1:' + port));
`;

/** Writes mock-api/spec.json, openapi.json and server.mjs into the workspace. */
export function writeMockApi(app: AppContext, p: Project): string[] {
  const dir = needWorkspace(app, p);
  let spec = getApi(app, p);
  if (!spec.endpoints.length) {
    const m = getModel(app, p);
    if (!m.tables.length) throw new PlatformError('Write the API first, or design the tables (the API is made from them).', 409);
    spec = saveApi(app, p, { name: p.name, endpoints: apiFromModel(m.tables) });
  }
  const out = join(dir, 'mock-api');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'spec.json'), `${JSON.stringify({ name: spec.name, endpoints: spec.endpoints }, null, 2)}\n`);
  writeFileSync(join(out, 'openapi.json'), `${JSON.stringify(openApi(spec), null, 2)}\n`);
  writeFileSync(join(out, 'server.mjs'), MOCK_SERVER);
  return ['mock-api/spec.json', 'mock-api/openapi.json', 'mock-api/server.mjs'];
}

/** A free port on 127.0.0.1. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

/** Starts the mock API as a kept background job of the project's chat and opens it in the preview. */
export async function runMockApi(app: AppContext, p: Project, o: { waitMs?: number } = {}): Promise<{ jobId: number; port: number; url: string | null; conversationId: string }> {
  needWorkspace(app, p);
  if (!app.jobs) throw new PlatformError('Background jobs aren’t available here.', 409);
  writeMockApi(app, p);
  const port = await freePort();
  const conversationId = projectConversation(app, p);
  const { job } = app.jobs.start({ conversationId, workspace: p.workspace!, label: `Mock API of ${p.name}`, command: 'node mock-api/server.mjs', timeoutMs: 0, keep: true, env: { PORT: String(port) } });
  let url: string | null = null;
  if (app.previews) {
    const until = Date.now() + (o.waitMs ?? 8000);
    while (Date.now() < until && !url) {
      try {
        const pv = await app.previews.start({ conversationId, workspace: p.workspace!, port, jobs: app.jobs });
        url = previewUrl(pv);
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }
  return { jobId: job.id, port, url, conversationId };
}

/** Her words for the model and the API. */
export function dataText(m: DataModel, api: ApiSpec): string {
  const t = m.tables.length ? m.tables.map((x) => `${x.name}(${x.columns.map((c) => `${c.name} ${c.type}${c.ref ? ` → ${c.ref}` : ''}`).join(', ')})`).join('; ') : 'no tables yet';
  return `Data design (${m.db}${m.orm !== 'none' ? `, ${m.orm}` : ''}): ${t}. ${m.migrations.length ? `Last migration ${m.migrations.at(-1)!.file}.` : 'No migration written yet.'} Mock API: ${api.endpoints.length ? `${api.endpoints.length} endpoints (${api.endpoints.slice(0, 6).map((e) => `${e.method} ${e.path}`).join(', ')}${api.endpoints.length > 6 ? ', …' : ''})` : 'none yet'}.`;
}
