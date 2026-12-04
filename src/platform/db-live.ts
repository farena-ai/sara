// T212 C7 (owner, 2026-12-04): live database connections of a project. Postgres, MySQL (or MariaDB) and
// SQLite, read-only by default: reading the schema, running a query that only reads, explaining a query
// with plain advice (a full scan, a sort without an index, SELECT *, a leading wildcard) and the slowest
// queries the server has seen (pg_stat_statements, performance_schema). A change (an UPDATE, a
// migration file) runs only after the owner's OK on the approval card (src/routes/infra.ts, her
// db_query tool asks first). Passwords live in the project's secrets (src/platform/secrets.ts, the
// encrypted vault); a connection keeps only the secret's name. Postgres and MySQL are reached with their
// own command-line clients (psql, mysql), started without a shell and with a time limit; SQLite opens
// the file itself (node:sqlite, read-only unless a change was allowed). Tests swap `dbDeps` for fakes.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isAbsolute, join, resolve } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { getConfig, needWorkspace, PlatformError, setConfig, workspaceOf } from './common.ts';
import { COLUMN_TYPES, nextMigrationFile, type ColumnType, type Table } from './data-api.ts';
import { checkName, listSecrets, projectEnv, setSecret } from './secrets.ts';

export const DB_KINDS = ['postgres', 'mysql', 'sqlite'] as const;
export type DbKind = (typeof DB_KINDS)[number];
export const CONNECTIONS_MAX = 10;
export const ROWS_MAX = 200;
const QUERY_MS = 30_000;
const WRITE_MS = 5 * 60_000;
const SQL_MAX = 20_000;

export interface DbConnection {
  id: string;
  name: string;
  kind: DbKind;
  /** SQLite: the file (relative to the workspace, or a full path). */
  file?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  /** Ask for an encrypted connection (Postgres sslmode=require, MySQL --ssl-mode=REQUIRED). */
  ssl?: boolean;
  /** The project secret that holds the password (never the password itself). */
  secret?: string;
  createdAt: string;
  /** The last connection test. */
  checked?: { at: string; ok: boolean; message: string };
}

export interface DbConnectionView extends DbConnection {
  passwordSet: boolean;
  readOnly: true;
}

export interface QueryResult {
  columns: string[];
  rows: string[][];
  truncated: boolean;
  ms: number;
}

export interface LiveTable {
  name: string;
  rows: number | null;
  columns: { name: string; type: string; nullable: boolean; key?: string }[];
  indexes: { name: string; columns: string[]; unique: boolean }[];
}

export interface Advice {
  level: 'high' | 'medium' | 'low';
  text: string;
  /** A statement that would help (an index), for the owner to write as a migration. */
  sql?: string;
}

export interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
  /** The client program isn't installed. */
  missing?: boolean;
  timedOut?: boolean;
}

/** How the clients are started (tests swap this for a stand-in; nothing real runs in a test). */
export const dbDeps = {
  cli: (program: 'psql' | 'mysql', args: string[], env: Record<string, string>, timeoutMs: number): Promise<CliRun> =>
    new Promise((done) => {
      execFile(program, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        if (e && e.code === 'ENOENT') return done({ code: null, stdout: '', stderr: '', missing: true });
        done({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), ...(e?.killed ? { timedOut: true } : {}) });
      });
    }),
};

// ---------------------------------------------------------------- connections

const all = (app: AppContext, p: Project): DbConnection[] => getConfig<DbConnection[]>(app, p.id, 'db-connections') ?? [];
const save = (app: AppContext, p: Project, list: DbConnection[]) => setConfig(app, p.id, 'db-connections', list);

export function connectionsView(app: AppContext, p: Project): DbConnectionView[] {
  const secrets = listSecrets(app, p.id);
  return all(app, p).map((c) => ({ ...c, passwordSet: Boolean(c.secret && secrets.find((s) => s.name === c.secret)?.set), readOnly: true }));
}

export function connection(app: AppContext, p: Project, ref: unknown): DbConnection {
  const s = String(ref ?? '').trim().toLowerCase();
  const list = all(app, p);
  const c = list.find((x) => x.id === s) ?? list.find((x) => x.name.toLowerCase() === s) ?? (!s && list.length === 1 ? list[0] : undefined);
  if (!c) throw new PlatformError(list.length ? `There is no database called “${String(ref ?? '')}”. Databases: ${list.map((x) => x.name).join(', ')}.` : 'This project has no database connection yet. Add one on the project page (Databases).', 404);
  return c;
}

const secretFor = (name: string) => `DB_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'MAIN'}_PASSWORD`;

/**
 * Adds (no id) or changes a connection. A `password` given here goes straight into the project's
 * secrets (the vault); the connection keeps the secret's name. Her tools never pass a password.
 */
export function saveConnection(app: AppContext, p: Project, body: Record<string, unknown>, id?: string): DbConnectionView {
  const list = all(app, p);
  const cur = id ? list.find((x) => x.id === id) : undefined;
  if (id && !cur) throw new PlatformError('That database connection is gone.', 404);
  if (!cur && list.length >= CONNECTIONS_MAX) throw new PlatformError(`A project can keep ${CONNECTIONS_MAX} database connections.`);
  const kind = String(body.kind ?? cur?.kind ?? '') as DbKind;
  if (!DB_KINDS.includes(kind)) throw new PlatformError('Pick Postgres, MySQL or SQLite.');
  const name = String(body.name ?? cur?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw new PlatformError('Give the database a name (like “main” or “staging”).');
  if (list.some((x) => x.id !== cur?.id && x.name.toLowerCase() === name.toLowerCase())) throw new PlatformError(`There is already a database called “${name}”.`);
  const next: DbConnection = { id: cur?.id ?? `db${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, name, kind, createdAt: cur?.createdAt ?? app.now().toISOString() };
  if (kind === 'sqlite') {
    const file = String(body.file ?? cur?.file ?? '').trim();
    if (!file || file.length > 400 || /[\0]/.test(file)) throw new PlatformError('Give the SQLite file (like data/app.db).');
    next.file = file;
  } else {
    const host = String(body.host ?? cur?.host ?? '').trim();
    if (!/^[A-Za-z0-9._:\-\[\]]{1,253}$/.test(host)) throw new PlatformError('Give the server’s address (like db.example.com or 127.0.0.1).');
    const port = Number(body.port ?? cur?.port ?? (kind === 'postgres' ? 5432 : 3306));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new PlatformError('The port is a number like 5432.');
    const database = String(body.database ?? cur?.database ?? '').trim();
    if (!/^[\w.\-$]{1,63}$/.test(database)) throw new PlatformError('Give the database name.');
    const user = String(body.user ?? cur?.user ?? '').trim();
    if (!/^[\w.\-@$]{1,63}$/.test(user)) throw new PlatformError('Give the user name.');
    Object.assign(next, { host, port, database, user, ssl: body.ssl === undefined ? Boolean(cur?.ssl) : body.ssl === true });
    const secret = body.secret !== undefined && String(body.secret).trim() ? checkName(body.secret) : (cur?.secret ?? secretFor(name));
    next.secret = secret;
    if (typeof body.password === 'string' && body.password) setSecret(app, p.id, secret, body.password, `Password of the database “${name}”`);
  }
  if (cur?.checked && JSON.stringify({ ...cur, checked: undefined }) === JSON.stringify({ ...next, checked: undefined })) next.checked = cur.checked;
  save(app, p, cur ? list.map((x) => (x.id === cur.id ? next : x)) : [...list, next]);
  return connectionsView(app, p).find((x) => x.id === next.id)!;
}

export function removeConnection(app: AppContext, p: Project, id: string): boolean {
  const list = all(app, p);
  if (!list.some((x) => x.id === id)) return false;
  save(app, p, list.filter((x) => x.id !== id));
  return true;
}

// ---------------------------------------------------------------- SQL: what it does

/** The SQL without comments and with string literals emptied (for looking at its words). */
export function sqlWords(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '"x"')
    .replace(/`[^`]*`/g, '`x`')
    .replace(/\$\$[\s\S]*?\$\$/g, "''");
}

// Inside a statement that starts like a read: the words that make it a change (a data-changing CTE,
// SELECT INTO, a row lock) and the functions that act although the session is read-only. The
// database's own read-only session is the second fence (Postgres, MySQL; SQLite opens read-only).
const WRITE_WORDS = /\b(insert|update|delete|merge|upsert|create|alter|drop|truncate|attach|detach|vacuum|into)\b|\b(nextval|setval|set_config|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export|dblink\w*|sleep|benchmark|get_lock|load_extension|writefile|readfile)\s*\(|\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b|\block\s+in\s+share\s+mode\b/i;
const READ_START = /^\s*(select|with|explain|show|describe|desc|values|table|pragma)\b/i;

/**
 * 'read' for one statement that only reads; 'write' for anything that changes (or might); 'multi'
 * for more than one statement (never run as a read); 'empty'.
 */
export function sqlKind(sql: string): 'read' | 'write' | 'multi' | 'empty' {
  const w = sqlWords(String(sql ?? '')).trim().replace(/;\s*$/, '');
  if (!w) return 'empty';
  if (w.includes(';')) return 'multi';
  if (!READ_START.test(w)) return 'write';
  if (/^\s*pragma\b/i.test(w)) return /=/.test(w) || !/^\s*pragma\s+(\w+\.)?(table_info|table_xinfo|index_list|index_info|index_xinfo|foreign_key_list|database_list|table_list|compile_options|user_version|schema_version|page_count|page_size|journal_mode|encoding|freelist_count)\b/i.test(w) ? 'write' : 'read';
  // EXPLAIN ANALYZE runs the statement: it reads only when the statement does (checked below with it).
  const body = w.replace(/^\s*explain\b(\s*\([^)]*\))?(\s+(analyze|analyse|verbose|query\s+plan|format\s*=\s*\w+|extended|partitions))*/i, '');
  return WRITE_WORDS.test(body) ? 'write' : 'read';
}

function checkSql(sql: unknown): string {
  const s = String(sql ?? '').trim();
  if (!s) throw new PlatformError('Write the query first.');
  if (s.length > SQL_MAX) throw new PlatformError('That query is too long.');
  return s;
}

// ---------------------------------------------------------------- running

function sqliteFile(app: AppContext, p: Project, c: DbConnection): string {
  const ws = workspaceOf(app, p);
  const f = isAbsolute(c.file ?? '') ? c.file! : ws ? resolve(ws, c.file ?? '') : '';
  if (!f || !existsSync(f) || !statSync(f).isFile()) throw new PlatformError(`The SQLite file ${c.file} isn’t there.`, 409);
  return f;
}

function password(app: AppContext, p: Project, c: DbConnection): string {
  return c.secret ? (projectEnv(app, p.id)[c.secret] ?? '') : '';
}

/** RFC 4180 CSV (psql --csv). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** mysql --batch output: tab-separated with a header line, \t \n \\ escaped, NULL as the word. */
export function parseBatch(text: string): string[][] {
  const un = (s: string) => s.replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === '0' ? '\0' : c));
  return text
    .split(/\r?\n/)
    .filter((l, i, a) => l !== '' || i < a.length - 1)
    .map((l) => l.split('\t').map(un));
}

function cliError(c: DbConnection, r: CliRun): never {
  if (r.missing) throw new PlatformError(c.kind === 'postgres' ? 'The Postgres client (psql) isn’t on this computer. Install it (the postgresql-client package, or Postgres from postgresql.org), then try again.' : 'The MySQL client (mysql) isn’t on this computer. Install it (the mysql-client or mariadb-client package, or MySQL from mysql.com), then try again.', 409);
  if (r.timedOut) throw new PlatformError('The database didn’t answer in time.', 504);
  const msg = (r.stderr || r.stdout).replace(/^(psql|mysql|ERROR)[^:]*:\s*/gm, '').trim().split(/\r?\n/).slice(0, 4).join(' ').slice(0, 400);
  throw new PlatformError(msg || 'The database said no.', 400);
}

/** One statement through the client program. `write` leaves out the read-only session. */
async function viaCli(app: AppContext, p: Project, c: DbConnection, sql: string, o: { write?: boolean; timeoutMs?: number } = {}): Promise<string[][]> {
  const pw = password(app, p, c);
  const timeoutMs = o.timeoutMs ?? QUERY_MS;
  if (c.kind === 'postgres') {
    const env: Record<string, string> = { PGPASSWORD: pw, PGCONNECT_TIMEOUT: '10', PGSSLMODE: c.ssl ? 'require' : 'prefer', PGAPPNAME: 'sara' };
    if (!o.write) env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=30000';
    const args = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--csv', '-h', c.host!, '-p', String(c.port), '-U', c.user!, '-d', c.database!, ...(o.write ? ['-1'] : []), '-c', sql];
    const r = await dbDeps.cli('psql', args, env, timeoutMs);
    if (r.code !== 0) cliError(c, r);
    return parseCsv(r.stdout);
  }
  const env: Record<string, string> = { MYSQL_PWD: pw };
  const stmt = o.write ? `START TRANSACTION; ${sql.replace(/;\s*$/, '')}; COMMIT;` : `SET SESSION TRANSACTION READ ONLY; SET SESSION MAX_EXECUTION_TIME=30000; ${sql}`;
  const args = ['--batch', '--protocol=TCP', '--connect-timeout=10', '-h', c.host!, '-P', String(c.port), '-u', c.user!, ...(c.ssl ? ['--ssl-mode=REQUIRED'] : []), '-D', c.database!, '-e', stmt];
  const r = await dbDeps.cli('mysql', args, env, timeoutMs);
  if (r.code !== 0) cliError(c, r);
  return parseBatch(r.stdout);
}

function viaSqlite(app: AppContext, p: Project, c: DbConnection, sql: string, o: { write?: boolean } = {}): string[][] {
  const db = new DatabaseSync(sqliteFile(app, p, c), { readOnly: !o.write });
  try {
    if (o.write) {
      db.exec('BEGIN');
      try {
        db.exec(sql);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return [];
    }
    const st = db.prepare(sql);
    const rows = st.all() as Record<string, unknown>[];
    const columns = st.columns().map((x) => x.name);
    return [columns, ...rows.map((r) => columns.map((k) => cellText(r[k])))];
  } catch (err) {
    if (err instanceof PlatformError) throw err;
    throw new PlatformError(String((err as Error).message).replace(/^.*?:\s*/, '').slice(0, 400) || 'SQLite said no.');
  } finally {
    db.close();
  }
}

const cellText = (v: unknown): string => (v === null || v === undefined ? 'NULL' : v instanceof Uint8Array ? `(${v.length} bytes)` : String(v));

async function rowsOf(app: AppContext, p: Project, c: DbConnection, sql: string, o: { write?: boolean; timeoutMs?: number } = {}): Promise<string[][]> {
  return c.kind === 'sqlite' ? viaSqlite(app, p, c, sql, o) : viaCli(app, p, c, sql, o);
}

/** Runs one statement that only reads (anything else is refused before it gets near the database). */
export async function runQuery(app: AppContext, p: Project, ref: unknown, rawSql: unknown): Promise<QueryResult> {
  const c = connection(app, p, ref);
  const sql = checkSql(rawSql);
  const kind = sqlKind(sql);
  if (kind === 'multi') throw new PlatformError('One statement at a time, please.');
  if (kind !== 'read') throw new PlatformError('That query changes the database. Changes run only after your OK: use “Run a change”.', 409);
  const t0 = Date.now();
  const all = await rowsOf(app, p, c, sql);
  const [columns = [], ...rows] = all;
  return { columns, rows: rows.slice(0, ROWS_MAX), truncated: rows.length > ROWS_MAX, ms: Date.now() - t0 };
}

/** Tests the connection with a query that changes nothing, and keeps the answer on the connection. */
export async function testConnection(app: AppContext, p: Project, ref: unknown): Promise<DbConnectionView> {
  const c = connection(app, p, ref);
  let checked: DbConnection['checked'];
  try {
    const r = await rowsOf(app, p, c, c.kind === 'sqlite' ? 'SELECT sqlite_version() AS version' : 'SELECT version() AS version');
    checked = { at: app.now().toISOString(), ok: true, message: String(r[1]?.[0] ?? '').slice(0, 120) };
  } catch (err) {
    checked = { at: app.now().toISOString(), ok: false, message: (err as Error).message.slice(0, 300) };
  }
  save(app, p, all(app, p).map((x) => (x.id === c.id ? { ...x, checked } : x)));
  return connectionsView(app, p).find((x) => x.id === c.id)!;
}

/** A change (after the owner's OK only: the approval card, or her tool's card). One transaction. */
export async function runWrite(app: AppContext, p: Project, ref: unknown, rawSql: unknown): Promise<{ ms: number; text: string }> {
  const c = connection(app, p, ref);
  const sql = checkSql(rawSql);
  const t0 = Date.now();
  const out = await rowsOf(app, p, c, sql, { write: true, timeoutMs: WRITE_MS });
  const ms = Date.now() - t0;
  const text = out.length ? out.map((r) => r.join(' | ')).slice(0, 20).join('\n') : '';
  return { ms, text: `Done on ${c.name} in ${ms} ms.${text ? `\n${text}` : ''}` };
}

/** The SQL of a migration file in the workspace (db/migrations/…), checked to stay inside it. */
export function migrationText(app: AppContext, p: Project, file: unknown): { file: string; sql: string } {
  const dir = needWorkspace(app, p);
  const rel = String(file ?? '').replace(/\\/g, '/').trim();
  if (!/^[\w\-./]+\.sql$/.test(rel) || rel.includes('..')) throw new PlatformError('Pick a .sql file of the project (like db/migrations/0001_design.sql).');
  const full = join(dir, rel);
  if (!existsSync(full)) throw new PlatformError(`${rel} isn’t there.`, 404);
  const sql = readFileSync(full, 'utf8');
  if (sql.length > 200_000) throw new PlatformError('That migration is too big to run from here.');
  return { file: rel, sql };
}

// ---------------------------------------------------------------- the schema

const n = (v: string | undefined): number | null => (v === undefined || v === '' || v === 'NULL' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));

export async function readSchema(app: AppContext, p: Project, ref: unknown): Promise<{ connection: string; kind: DbKind; tables: LiveTable[] }> {
  const c = connection(app, p, ref);
  const tables = new Map<string, LiveTable>();
  const table = (name: string) => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = { name, rows: null, columns: [], indexes: [] }));
    return t;
  };
  if (c.kind === 'sqlite') {
    const db = new DatabaseSync(sqliteFile(app, p, c), { readOnly: true });
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
      for (const { name } of names.slice(0, 300)) {
        const t = table(name);
        const qn = `"${name.replace(/"/g, '""')}"`;
        for (const col of db.prepare(`PRAGMA table_info(${qn})`).all() as { name: string; type: string; notnull: number; pk: number }[]) t.columns.push({ name: col.name, type: col.type || 'any', nullable: !col.notnull && !col.pk, ...(col.pk ? { key: 'PK' } : {}) });
        for (const ix of db.prepare(`PRAGMA index_list(${qn})`).all() as { name: string; unique: number }[]) {
          const cols = (db.prepare(`PRAGMA index_info("${ix.name.replace(/"/g, '""')}")`).all() as { name: string }[]).map((x) => x.name);
          t.indexes.push({ name: ix.name, columns: cols, unique: Boolean(ix.unique) });
        }
        for (const fk of db.prepare(`PRAGMA foreign_key_list(${qn})`).all() as { table: string; from: string; to: string }[]) {
          const col = t.columns.find((x) => x.name === fk.from);
          if (col) col.key = `FK ${fk.table}.${fk.to ?? 'id'}`;
        }
      }
      try {
        for (const r of db.prepare('SELECT tbl, stat FROM sqlite_stat1 WHERE idx IS NULL OR idx = tbl').all() as { tbl: string; stat: string }[]) if (tables.has(r.tbl)) table(r.tbl).rows = n(r.stat.split(' ')[0]);
      } catch {
        /* never analysed */
      }
    } finally {
      db.close();
    }
  } else if (c.kind === 'postgres') {
    const qual = (s: string, t: string) => (s === 'public' ? t : `${s}.${t}`);
    const [, ...cols] = await viaCli(app, p, c, "SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name WHERE t.table_type = 'BASE TABLE' AND c.table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, c.ordinal_position");
    for (const [s, tn, cn, type, nul] of cols) table(qual(s, tn)).columns.push({ name: cn, type, nullable: nul === 'YES' });
    const [, ...ixs] = await viaCli(app, p, c, "SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, 3");
    for (const [s, tn, ixn, def] of ixs) {
      const cs = (/\(([^)]*)\)\s*$/.exec(def)?.[1] ?? '').split(',').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean);
      const t = table(qual(s, tn));
      t.indexes.push({ name: ixn, columns: cs, unique: /\bUNIQUE\b/i.test(def) });
      if (/_pkey$/.test(ixn)) for (const cn of cs) { const col = t.columns.find((x) => x.name === cn); if (col) col.key = 'PK'; }
    }
    const [, ...est] = await viaCli(app, p, c, "SELECT n.nspname, c.relname, c.reltuples::bigint FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')");
    for (const [s, tn, rows] of est) if (tables.has(qual(s, tn))) table(qual(s, tn)).rows = n(rows);
  } else {
    const [, ...cols] = await viaCli(app, p, c, 'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION');
    for (const [tn, cn, type, nul, key] of cols) table(tn).columns.push({ name: cn, type, nullable: nul === 'YES', ...(key === 'PRI' ? { key: 'PK' } : key === 'MUL' ? { key: 'IDX' } : key === 'UNI' ? { key: 'UK' } : {}) });
    const [, ...ixs] = await viaCli(app, p, c, "SELECT TABLE_NAME, INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ','), MIN(NON_UNIQUE) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() GROUP BY TABLE_NAME, INDEX_NAME ORDER BY 1, 2");
    for (const [tn, ixn, cs, nonUnique] of ixs) table(tn).indexes.push({ name: ixn, columns: cs.split(','), unique: nonUnique === '0' });
    const [, ...est] = await viaCli(app, p, c, "SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
    for (const [tn, rows] of est) if (tables.has(tn)) table(tn).rows = n(rows);
  }
  return { connection: c.name, kind: c.kind, tables: [...tables.values()].slice(0, 300) };
}

/** The live tables as a Mermaid ER diagram (web/diagrams.js draws it). */
export function liveMermaid(tables: LiveTable[]): string {
  if (!tables.length) return '';
  const id = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');
  const lines = ['erDiagram'];
  for (const t of tables.slice(0, 60)) {
    lines.push(`  ${id(t.name)} {`);
    for (const c of t.columns.slice(0, 40)) lines.push(`    ${id(c.type.split(/[\s(]/)[0] || 'any')} ${id(c.name)}${c.key === 'PK' ? ' PK' : c.key?.startsWith('FK') ? ' FK' : c.key === 'UK' ? ' UK' : ''}`);
    lines.push('  }');
  }
  for (const t of tables.slice(0, 60)) for (const c of t.columns) if (c.key?.startsWith('FK ')) lines.push(`  ${id(c.key.slice(3).split('.')[0])} ||--o{ ${id(t.name)} : "${id(c.name)}"`);
  return lines.join('\n');
}

/** The live tables in the data designer's terms (the project page's “Use as the design”). */
export function tablesForDesign(tables: LiveTable[]): Table[] {
  const typeOf = (raw: string, key?: string): ColumnType => {
    const s = raw.toLowerCase();
    if (key === 'PK' && /int|serial/.test(s)) return 'id';
    if (/uuid/.test(s)) return 'uuid';
    if (/bool|tinyint\(1\)/.test(s)) return 'bool';
    if (/int|serial/.test(s)) return 'int';
    if (/real|float|double|numeric|decimal/.test(s)) return 'real';
    if (/timestamp|datetime/.test(s)) return 'datetime';
    if (/^date/.test(s)) return 'date';
    if (/json/.test(s)) return 'json';
    return 'text';
  };
  const ok = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
  const names = new Set(tables.map((t) => t.name));
  return tables
    .filter((t) => ok.test(t.name))
    .slice(0, 40)
    .map((t) => ({
      name: t.name,
      columns: t.columns.filter((c) => ok.test(c.name)).slice(0, 60).map((c) => {
        const ref = c.key?.startsWith('FK ') ? c.key.slice(3) : '';
        const type = typeOf(c.type, c.key);
        return { name: c.name, type: COLUMN_TYPES.includes(type) ? type : 'text', ...(c.nullable || type === 'id' ? {} : { required: true }), ...(c.key === 'UK' ? { unique: true } : {}), ...(ref && names.has(ref.split('.')[0]) ? { ref } : {}) };
      }),
    }));
}

// ---------------------------------------------------------------- explain and advice

/** Columns the WHERE / JOIN ON clauses compare (for an index suggestion). */
function filterColumns(sql: string): string[] {
  const w = sqlWords(sql);
  const where = /\b(where|on)\b([\s\S]*?)(\bgroup\s+by\b|\border\s+by\b|\blimit\b|\bhaving\b|\bunion\b|$)/gi;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = where.exec(w))) {
    for (const c of m[2].matchAll(/(?:\b[\w"]+\.)?"?([A-Za-z_]\w*)"?\s*(?:=|<>|!=|<=|>=|<|>|\bin\b|\blike\b|\bilike\b|\bbetween\b|\bis\b)/gi)) {
      const col = c[1].toLowerCase();
      if (!/^(and|or|not|null|true|false|select|exists)$/.test(col) && !out.includes(col)) out.push(col);
    }
  }
  return out.slice(0, 3);
}

function orderColumns(sql: string): string[] {
  const m = /\border\s+by\s+([\w".,\s]+?)(\blimit\b|\boffset\b|$)/i.exec(sqlWords(sql));
  return m ? m[1].split(',').map((x) => x.trim().split(/\s+/)[0].replace(/^.*\./, '').replace(/"/g, '').toLowerCase()).filter((x) => /^[a-z_]\w*$/.test(x)).slice(0, 3) : [];
}

const indexSql = (table: string, cols: string[]) => `CREATE INDEX idx_${table.replace(/\W+/g, '_')}_${cols.join('_')} ON ${table} (${cols.join(', ')});`;

/** Plain advice from the query's text alone (every kind of database). */
export function sqlAdvice(sql: string): Advice[] {
  const w = sqlWords(sql);
  const out: Advice[] = [];
  if (/\bselect\s+(distinct\s+)?\*/i.test(w)) out.push({ level: 'low', text: 'SELECT * reads every column. Name only the columns you need: less to read and send, and an index can cover the query.' });
  if (/\blike\s+'%/i.test(sql) || /\bilike\s+'%/i.test(sql)) out.push({ level: 'medium', text: 'A pattern that starts with % (LIKE \'%word\') can’t use an index, so every row is read. Search from the start of the text, or use full-text search.' });
  if (/\bwhere\b[\s\S]*\b(lower|upper|date|substr|substring|coalesce|cast|trim)\s*\(\s*[\w".]+\s*\)\s*(=|<|>|like)/i.test(w)) out.push({ level: 'medium', text: 'A function around a column in WHERE (like lower(email) = …) stops a plain index on that column from being used. Index the expression, or store the value already changed.' });
  if (/\bnot\s+in\s*\(\s*select\b/i.test(w)) out.push({ level: 'medium', text: 'NOT IN (SELECT …) is slow on big tables and surprising with NULLs. NOT EXISTS is usually faster and safer.' });
  if (/\boffset\s+\d{4,}/i.test(w)) out.push({ level: 'medium', text: 'A large OFFSET still reads every skipped row. Page by the last id seen (WHERE id > …) instead.' });
  if (/^\s*select\b/i.test(w) && !/\blimit\b|\bfetch\s+first\b|\btop\s+\d/i.test(w) && !/\b(count|sum|avg|min|max)\s*\(/i.test(w) && !/\bwhere\b/i.test(w)) out.push({ level: 'low', text: 'No WHERE and no LIMIT: this reads the whole table. Add a LIMIT while exploring.' });
  if (/\bwhere\b[\s\S]*\bor\b/i.test(w) && /\bor\b[\s\S]*=/.test(w)) out.push({ level: 'low', text: 'OR across different columns often stops an index from being used. A UNION of two indexed queries can be faster.' });
  return out;
}

interface PlanNode {
  'Node Type'?: string;
  'Relation Name'?: string;
  'Plan Rows'?: number;
  Filter?: string;
  'Sort Key'?: string[];
  'Total Cost'?: number;
  Plans?: PlanNode[];
}

/** Advice from a plan: the full scans and sorts in it, with the index that would help. */
export function planAdvice(kind: DbKind, plan: unknown, sql: string): Advice[] {
  const out: Advice[] = [];
  const cols = filterColumns(sql);
  const order = orderColumns(sql);
  const scan = (table: string, rows: number | null) => {
    const big = rows === null || rows >= 1000;
    if (cols.length) out.push({ level: big ? 'high' : 'low', text: `${table} is read in full${rows !== null ? ` (about ${rows.toLocaleString('en-US')} rows)` : ''} to find the rows the query wants.${big ? ' An index on the filtered column(s) lets the database jump to them.' : ' It is small, so this is fine for now.'}`, ...(big ? { sql: indexSql(table, cols) } : {}) });
    else if (big) out.push({ level: 'medium', text: `${table} is read in full${rows !== null ? ` (about ${rows.toLocaleString('en-US')} rows)` : ''}. Is a WHERE or a LIMIT missing?` });
  };
  if (kind === 'sqlite') {
    for (const r of (plan as string[][]) ?? []) {
      const detail = String(r.at(-1) ?? '');
      const m = /^SCAN (?:TABLE )?(\w+)(?! USING (?:COVERING )?INDEX)/.exec(detail);
      if (m && !/USING (COVERING )?INDEX/.test(detail)) scan(m[1], null);
      if (/USE TEMP B-TREE FOR ORDER BY/.test(detail)) out.push({ level: 'medium', text: 'The rows are sorted after reading them (no index in that order).', ...(order.length && /from\s+"?(\w+)/i.test(sql) ? { sql: indexSql(/from\s+"?(\w+)/i.exec(sql)![1], order) } : {}) });
    }
  } else if (kind === 'postgres') {
    const walk = (node: PlanNode | undefined) => {
      if (!node) return;
      if (node['Node Type'] === 'Seq Scan' && node['Relation Name']) scan(node['Relation Name'], node['Plan Rows'] ?? null);
      if (node['Node Type'] === 'Sort' && (node['Plan Rows'] ?? 0) >= 10_000) out.push({ level: 'medium', text: `About ${(node['Plan Rows'] ?? 0).toLocaleString('en-US')} rows are sorted (${(node['Sort Key'] ?? []).join(', ')}). An index in that order avoids the sort.` });
      if (node['Node Type'] === 'Nested Loop' && (node['Plan Rows'] ?? 0) >= 100_000) out.push({ level: 'medium', text: 'A nested loop over many rows: check that the join columns have indexes on both sides.' });
      for (const ch of node.Plans ?? []) walk(ch);
    };
    const top = Array.isArray(plan) ? (plan[0] as { Plan?: PlanNode })?.Plan : (plan as { Plan?: PlanNode })?.Plan;
    walk(top);
    if ((top?.['Total Cost'] ?? 0) > 100_000) out.push({ level: 'medium', text: `The planner thinks this is expensive (cost ${Math.round(top!['Total Cost']!).toLocaleString('en-US')}).` });
  } else {
    const walk = (v: unknown) => {
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) return void v.forEach(walk);
      const o = v as Record<string, unknown>;
      if (typeof o.table_name === 'string' && o.access_type === 'ALL') scan(o.table_name, Number(o.rows_examined_per_scan ?? NaN) || null);
      if (o.using_filesort === true) out.push({ level: 'medium', text: 'MySQL sorts the rows after reading them (filesort). An index in the ORDER BY order avoids it.' });
      if (o.using_temporary_table === true) out.push({ level: 'medium', text: 'MySQL builds a temporary table for this (GROUP BY or DISTINCT without a fitting index).' });
      for (const x of Object.values(o)) walk(x);
    };
    walk(plan);
  }
  return out;
}

/** EXPLAIN (never ANALYZE: the query isn't run) with the plan as text and the advice. */
export async function explainQuery(app: AppContext, p: Project, ref: unknown, rawSql: unknown): Promise<{ plan: string; advice: Advice[] }> {
  const c = connection(app, p, ref);
  const sql = checkSql(rawSql).replace(/;\s*$/, '');
  const kind = sqlKind(sql);
  if (kind === 'multi') throw new PlatformError('One statement at a time, please.');
  if (/^\s*explain\b/i.test(sqlWords(sql))) throw new PlatformError('Give the query itself; Explain adds the EXPLAIN.');
  // A change is explained in the read-only session: its plan is shown, nothing runs.
  let plan: unknown;
  let text: string;
  if (c.kind === 'sqlite') {
    if (kind !== 'read') throw new PlatformError('SQLite explains only queries that read here.');
    const [, ...rows] = viaSqlite(app, p, c, `EXPLAIN QUERY PLAN ${sql}`);
    plan = rows;
    text = rows.map((r) => r.at(-1)).join('\n');
  } else if (c.kind === 'postgres') {
    const rows = await viaCli(app, p, c, `EXPLAIN (FORMAT JSON) ${sql}`);
    try {
      plan = JSON.parse(rows[1]?.[0] ?? 'null');
    } catch {
      plan = null;
    }
    const lines: string[] = [];
    const walk = (node: PlanNode | undefined, depth: number) => {
      if (!node) return;
      lines.push(`${'  '.repeat(depth)}${node['Node Type']}${node['Relation Name'] ? ` on ${node['Relation Name']}` : ''} (rows ${node['Plan Rows'] ?? '?'}, cost ${node['Total Cost'] ?? '?'})${node.Filter ? ` filter ${node.Filter}` : ''}`);
      for (const ch of node.Plans ?? []) walk(ch, depth + 1);
    };
    walk(Array.isArray(plan) ? (plan[0] as { Plan?: PlanNode })?.Plan : undefined, 0);
    text = lines.join('\n');
  } else {
    const rows = await viaCli(app, p, c, `EXPLAIN FORMAT=JSON ${sql}`);
    try {
      plan = JSON.parse(rows[1]?.[0] ?? 'null');
    } catch {
      plan = null;
    }
    text = JSON.stringify(plan, null, 2).slice(0, 8000);
  }
  const advice = [...planAdvice(c.kind, plan, sql), ...sqlAdvice(sql)];
  return { plan: text, advice };
}

/** The slowest queries the server has seen, each with advice. */
export async function slowQueries(app: AppContext, p: Project, ref: unknown): Promise<{ available: boolean; note: string; queries: { query: string; calls: number; meanMs: number; totalMs: number; advice: Advice[] }[] }> {
  const c = connection(app, p, ref);
  if (c.kind === 'sqlite') return { available: false, note: 'SQLite keeps no record of slow queries. Use Explain on a query you think is slow.', queries: [] };
  const sql = c.kind === 'postgres' ? 'SELECT query, calls, round(mean_exec_time::numeric, 1), round(total_exec_time::numeric, 0) FROM pg_stat_statements WHERE query NOT ILIKE \'%pg_stat_statements%\' ORDER BY mean_exec_time DESC LIMIT 10' : 'SELECT DIGEST_TEXT, COUNT_STAR, ROUND(AVG_TIMER_WAIT / 1000000000, 1), ROUND(SUM_TIMER_WAIT / 1000000000, 0) FROM performance_schema.events_statements_summary_by_digest WHERE DIGEST_TEXT IS NOT NULL AND SCHEMA_NAME = DATABASE() ORDER BY AVG_TIMER_WAIT DESC LIMIT 10';
  try {
    const [, ...rows] = await viaCli(app, p, c, sql);
    return { available: true, note: '', queries: rows.map(([q, calls, mean, total]) => ({ query: q.slice(0, 2000), calls: Number(calls) || 0, meanMs: Number(mean) || 0, totalMs: Number(total) || 0, advice: sqlAdvice(q) })) };
  } catch (err) {
    const msg = (err as Error).message;
    if (err instanceof PlatformError && err.status === 409) throw err;
    if (/pg_stat_statements|performance_schema|does not exist|denied|doesn't exist/i.test(msg))
      return { available: false, note: c.kind === 'postgres' ? 'Postgres isn’t keeping query statistics. Turn on the pg_stat_statements extension (shared_preload_libraries, then CREATE EXTENSION pg_stat_statements). That is a server change only you make.' : 'MySQL isn’t sharing query statistics with this user (performance_schema). Turn it on or grant SELECT on performance_schema; that is a server change only you make.', queries: [] };
    throw err;
  }
}

/** Writes advised SQL (an index) as the next migration file; it runs on the database only after OK. */
export function adviceMigration(app: AppContext, p: Project, sql: unknown): string {
  const dir = needWorkspace(app, p);
  const s = checkSql(sql);
  if (!/^\s*create\s+(unique\s+)?index\b/i.test(s) || sqlKind(s) === 'multi') throw new PlatformError('Only an advised CREATE INDEX is written this way.');
  const file = nextMigrationFile(dir, 'index');
  writeFileSync(join(dir, file), `-- Index advised by Sara from a query plan (${app.now().toISOString().slice(0, 10)}).\n${s.replace(/;?\s*$/, ';')}\n`);
  return file;
}

/** Her words for the databases of a project. */
export function databasesText(app: AppContext, p: Project): string {
  const list = connectionsView(app, p);
  if (!list.length) return `${p.name} has no database connection yet. The owner adds one on the project page (Databases); passwords go into the project's secrets.`;
  return list.map((c) => `- ${c.name}: ${c.kind}${c.kind === 'sqlite' ? ` file ${c.file}` : ` ${c.user}@${c.host}:${c.port}/${c.database}${c.ssl ? ' (encrypted)' : ''}${c.passwordSet ? '' : ' (no password set yet)'}`}; read-only${c.checked ? `; last test ${c.checked.ok ? 'worked' : `failed: ${c.checked.message}`}` : ''}`).join('\n');
}

export function resultText(r: QueryResult): string {
  if (!r.columns.length) return `No rows (${r.ms} ms).`;
  const lines = [r.columns.join(' | '), ...r.rows.slice(0, 50).map((x) => x.map((v) => v.replace(/\s+/g, ' ').slice(0, 80)).join(' | '))];
  return `${lines.join('\n')}\n(${r.rows.length}${r.truncated ? '+' : ''} rows, ${r.ms} ms${r.rows.length > 50 ? '; first 50 shown' : ''})`;
}
