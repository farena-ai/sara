// T189 (D10): loaded into the server under test by scripts/soak.ts (`node --import <this file> src/main.ts`).
// Never loaded by the app itself. Two jobs, each only when its environment variable is set:
//
//   SOAK_STATS_FILE      every SOAK_STATS_MS (default 5000) one JSON line: heap (and every fifth line the heap
//                        left after a full collection, when the server runs with --expose-gc), RSS, external memory, the
//                        process's active handles and requests by type, and the event-loop delay since the
//                        last line (p50, p99, max).
//   SOAK_DISK_FULL_FLAG  while this file exists, writes into SARA_DATA fail the way a full disk fails them:
//                        file writes with ENOSPC, SQLite writes with "database or disk is full" (SQLITE_FULL).
//                        Reads keep working, as they do on a real full disk. Removing the file gives the
//                        space back. Works the same on Windows and Linux (no quota folder, no admin rights).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { resolve, sep } from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const appendLine = fs.appendFileSync;
const exists = fs.existsSync;

// ------------------------------------------------------------------ stats

const statsFile = process.env.SOAK_STATS_FILE;
if (statsFile) {
  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  const every = Math.max(250, Number(process.env.SOAK_STATS_MS ?? 5000));
  // With --expose-gc (the soak starts the server so), every fifth line first runs a full collection: the
  // heap that is still in use after it is what shows a leak, the heap between collections mostly does not.
  const gc = (globalThis as { gc?: () => void }).gc;
  let n = 0;
  const write = () => {
    let heapAfterGc: number | undefined;
    if (gc && n++ % 5 === 0) {
      gc();
      heapAfterGc = process.memoryUsage().heapUsed;
    }
    const m = process.memoryUsage();
    const res: Record<string, number> = {};
    for (const r of process.getActiveResourcesInfo()) res[r] = (res[r] ?? 0) + 1;
    const ms = (n: number) => Math.round((n / 1e6) * 10) / 10;
    const line = {
      at: Date.now(), pid: process.pid,
      rss: m.rss, heapUsed: m.heapUsed, ...(heapAfterGc !== undefined ? { heapAfterGc } : {}), heapTotal: m.heapTotal, external: m.external, arrayBuffers: m.arrayBuffers,
      resources: res, resourceCount: Object.values(res).reduce((a, b) => a + b, 0),
      lagP50: lag.count ? ms(lag.percentile(50)) : 0, lagP99: lag.count ? ms(lag.percentile(99)) : 0, lagMax: lag.count ? ms(lag.max) : 0,
    };
    lag.reset();
    try {
      appendLine(statsFile, `${JSON.stringify(line)}\n`);
    } catch {
      /* the soak reads what it can */
    }
  };
  setInterval(write, every).unref();
  setTimeout(write, 500).unref();
}

// ------------------------------------------------------------------ disk full

const flag = process.env.SOAK_DISK_FULL_FLAG;
const dataDir = process.env.SARA_DATA ? resolve(process.env.SARA_DATA) : '';
if (flag && dataDir) {
  let full = false;
  const look = () => {
    full = exists(flag);
  };
  look();
  setInterval(look, 100).unref();

  const pathOf = (p: unknown): string | undefined => {
    if (typeof p === 'string') return p;
    if (p instanceof URL) return fileURLToPath(p);
    if (Buffer.isBuffer(p)) return p.toString('utf8');
    return undefined;
  };
  const inData = (p: unknown): boolean => {
    const s = pathOf(p);
    if (!s) return false;
    const r = resolve(s);
    return r === dataDir || r.startsWith(dataDir + sep);
  };
  const enospc = (syscall: string, p: unknown) => Object.assign(new Error(`ENOSPC: no space left on device, ${syscall} '${pathOf(p) ?? ''}'`), { code: 'ENOSPC', errno: -28, syscall, path: pathOf(p) });
  const writesFlags = (flags: unknown) => typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT)) !== 0 : false;
  const fds = new Set<number>();

  type AnyFn = (...a: unknown[]) => unknown;
  const f = fs as unknown as Record<string, AnyFn>;
  const p = fsp as unknown as Record<string, AnyFn>;
  const wrapSync = (name: string, pathArg: number, syscall: string) => {
    const orig = f[name];
    f[name] = function (this: unknown, ...a: unknown[]) {
      if (full && inData(a[pathArg])) throw enospc(syscall, a[pathArg]);
      return orig.apply(this, a);
    };
  };
  wrapSync('writeFileSync', 0, 'write');
  wrapSync('appendFileSync', 0, 'write');
  wrapSync('copyFileSync', 1, 'copyfile');
  wrapSync('mkdtempSync', 0, 'mkdtemp');
  const openSync = f.openSync;
  f.openSync = function (this: unknown, ...a: unknown[]) {
    if (full && inData(a[0]) && writesFlags(a[1])) throw enospc('open', a[0]);
    const fd = openSync.apply(this, a) as number;
    if (inData(a[0]) && writesFlags(a[1])) fds.add(fd);
    return fd;
  };
  const closeSync = f.closeSync;
  f.closeSync = function (this: unknown, ...a: unknown[]) {
    fds.delete(a[0] as number);
    return closeSync.apply(this, a);
  };
  const writeSync = f.writeSync;
  f.writeSync = function (this: unknown, ...a: unknown[]) {
    if (full && fds.has(a[0] as number)) throw enospc('write', '');
    return writeSync.apply(this, a);
  };
  for (const name of ['writeFile', 'appendFile', 'copyFile']) {
    const orig = f[name];
    const at = name === 'copyFile' ? 1 : 0;
    f[name] = function (this: unknown, ...a: unknown[]) {
      const cb = a.at(-1);
      if (full && inData(a[at]) && typeof cb === 'function') {
        process.nextTick(() => (cb as (e: Error) => void)(enospc('write', a[at])));
        return undefined;
      }
      return orig.apply(this, a);
    };
    const porig = p[name];
    p[name] = function (this: unknown, ...a: unknown[]) {
      if (full && inData(a[at])) return Promise.reject(enospc('write', a[at]));
      return porig.apply(this, a);
    };
  }
  const createWriteStream = f.createWriteStream;
  f.createWriteStream = function (this: unknown, ...a: unknown[]) {
    const s = createWriteStream.apply(this, a) as fs.WriteStream;
    if (full && inData(a[0])) process.nextTick(() => s.destroy(enospc('write', a[0])));
    return s;
  };
  // A full disk also says so when asked: no blocks free.
  const statfsSync = f.statfsSync;
  f.statfsSync = function (this: unknown, ...a: unknown[]) {
    const s = statfsSync.apply(this, a) as fs.StatsFs;
    return full && inData(a[0]) ? { ...s, bavail: 0, bfree: 0 } : s;
  };
  const pstatfs = p.statfs;
  p.statfs = async function (this: unknown, ...a: unknown[]) {
    const s = (await pstatfs.apply(this, a)) as fs.StatsFs;
    return full && inData(a[0]) ? { ...s, bavail: 0, bfree: 0 } : s;
  };
  syncBuiltinESMExports();

  // SQLite: a statement that changes the database fails while the disk is "full" (only databases in SARA_DATA).
  const WRITE = /^\s*(?:insert|update|delete|replace|create|drop|alter|vacuum|reindex)\b|^\s*with\b[\s\S]*\b(?:insert|update|delete)\b/i;
  const sqliteFull = () => Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13, errstr: 'database or disk is full' });
  const dbInData = new WeakMap<object, boolean>();
  const isDataDb = (db: object): boolean => {
    let v = dbInData.get(db);
    if (v === undefined) {
      let loc: string | null = null;
      try {
        loc = (db as { location?: () => string | null }).location?.() ?? null;
      } catch {
        loc = null;
      }
      v = Boolean(loc && inData(loc));
      dbInData.set(db, v);
    }
    return v;
  };
  const stmtDb = new WeakMap<object, object>();
  const dbp = DatabaseSync.prototype as unknown as Record<string, AnyFn>;
  const prepare = dbp.prepare;
  dbp.prepare = function (this: object, ...a: unknown[]) {
    const st = prepare.apply(this, a) as object;
    stmtDb.set(st, this);
    return st;
  };
  const exec = dbp.exec;
  dbp.exec = function (this: object, ...a: unknown[]) {
    if (full && typeof a[0] === 'string' && WRITE.test(a[0].replace(/^\s*(?:begin[^;]*;|savepoint[^;]*;)\s*/i, '')) && isDataDb(this)) throw sqliteFull();
    return exec.apply(this, a);
  };
  const sp = StatementSync.prototype as unknown as Record<string, AnyFn>;
  for (const name of ['run', 'get', 'all', 'iterate']) {
    const orig = sp[name];
    sp[name] = function (this: object & { sourceSQL?: string }, ...a: unknown[]) {
      if (full) {
        const db = stmtDb.get(this);
        if (db && isDataDb(db) && WRITE.test(this.sourceSQL ?? '')) throw sqliteFull();
      }
      return orig.apply(this, a);
    };
  }
}
