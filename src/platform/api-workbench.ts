// T212 C8 (owner, 2026-12-04): the API workbench of a project. Requests (method, address, headers,
// body) sent from the server and shown with their answer; saved collections per project; variables
// written {{name}} (plain ones here, keys and tokens from the project's secrets, so a value never sits
// in a collection and answers are shown with them masked); contract tests from the project's OpenAPI
// file (each documented call is made and its status and JSON checked against the spec), written into
// the workspace as a node:test file too; and a mock server from that OpenAPI file, built on the data
// and API designer's mock (src/platform/data-api.ts). Owner only. Her tool asks first before a call
// that could change something on another computer (src/platform/infra-tools.ts). Tests swap `wbDeps`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { getConfig, needWorkspace, PlatformError, setConfig, workspaceOf } from './common.ts';
import { getApi, METHODS as MOCK_METHODS, openApi, saveApi, type Endpoint } from './data-api.ts';
import { netFetch } from '../net-guard.ts';
import { maskValues, projectEnv } from './secrets.ts';

export const WB_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type WbMethod = (typeof WB_METHODS)[number];
const COLLECTIONS_MAX = 20;
const REQUESTS_MAX = 60;
const BODY_MAX = 100_000;
const ANSWER_MAX = 300_000;
const CASES_MAX = 60;
const TIMEOUT_MS = 20_000;

export interface WbRequest {
  id: string;
  name: string;
  method: WbMethod;
  url: string;
  headers: { name: string; value: string }[];
  body: string;
  /** The status the owner expects (checked when the collection runs). */
  expect?: number;
}
export interface WbCollection {
  id: string;
  name: string;
  requests: WbRequest[];
}
export interface ContractCase {
  method: string;
  path: string;
  url: string;
  status: number | null;
  ok: boolean;
  ms: number;
  problems: string[];
}
export interface ContractRun {
  at: string;
  spec: string;
  baseUrl: string;
  passed: number;
  failed: number;
  skipped: number;
  cases: ContractCase[];
}
export interface Workbench {
  vars: { name: string; value: string }[];
  collections: WbCollection[];
  history: { at: string; method: string; url: string; status: number | null; ms: number }[];
  contract?: ContractRun;
}
export interface WbAnswer {
  status: number | null;
  statusText: string;
  ms: number;
  headers: [string, string][];
  body: string;
  size: number;
  json: boolean;
  error?: string;
}

/** How requests go out (tests swap this for a stand-in server or a fake). */
export const wbDeps = {
  fetch: (url: string, init: RequestInit): Promise<Response> => netFetch(url, init),
};

const uid = () => `r${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function getWorkbench(app: AppContext, p: Project): Workbench {
  const w = getConfig<Workbench>(app, p.id, 'api-workbench');
  return { vars: w?.vars ?? [{ name: 'baseUrl', value: 'http://127.0.0.1:4010' }], collections: w?.collections ?? [], history: w?.history ?? [], ...(w?.contract ? { contract: w.contract } : {}) };
}
const put = (app: AppContext, p: Project, w: Workbench) => setConfig(app, p.id, 'api-workbench', w);

function checkRequest(raw: unknown): WbRequest {
  const o = (raw ?? {}) as Record<string, unknown>;
  const method = String(o.method ?? 'GET').toUpperCase() as WbMethod;
  if (!WB_METHODS.includes(method)) throw new PlatformError(`${method} isn’t one of ${WB_METHODS.join(', ')}.`);
  const url = String(o.url ?? '').trim();
  if (!url || url.length > 2000) throw new PlatformError('Give the address (like {{baseUrl}}/items).');
  const headers = (Array.isArray(o.headers) ? o.headers : [])
    .map((h) => (Array.isArray(h) ? { name: String(h[0] ?? ''), value: String(h[1] ?? '') } : { name: String((h as Record<string, unknown>)?.name ?? ''), value: String((h as Record<string, unknown>)?.value ?? '') }))
    .map((h) => ({ name: h.name.trim(), value: h.value.trim() }))
    .filter((h) => h.name);
  if (headers.length > 30) throw new PlatformError('At most 30 headers.');
  for (const h of headers) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(h.name) || /[\r\n]/.test(h.value) || h.value.length > 4000) throw new PlatformError(`The header “${h.name}” can’t be used.`);
  const body = String(o.body ?? '');
  if (body.length > BODY_MAX) throw new PlatformError('That body is too big.');
  const expect = o.expect === undefined || o.expect === null || o.expect === '' ? undefined : Number(o.expect);
  if (expect !== undefined && (!Number.isInteger(expect) || expect < 100 || expect > 599)) throw new PlatformError('The expected status is a number like 200.');
  return { id: typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : uid(), name: String(o.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || `${method} ${url}`.slice(0, 80), method, url, headers, body, ...(expect ? { expect } : {}) };
}

/** Saves the variables and the collections (each checked). Secret values never go here: use {{SECRET_NAME}}. */
export function saveWorkbench(app: AppContext, p: Project, body: Record<string, unknown>): Workbench {
  const w = getWorkbench(app, p);
  if (body.vars !== undefined) {
    if (!Array.isArray(body.vars) || body.vars.length > 30) throw new PlatformError('Give at most 30 variables.');
    const secrets = Object.keys(projectEnv(app, p.id));
    w.vars = body.vars.map((v) => {
      const o = (v ?? {}) as Record<string, unknown>;
      const name = String(o.name ?? '').trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) throw new PlatformError(`“${name}” isn’t a variable name (letters, digits, underscores).`);
      if (secrets.includes(name)) throw new PlatformError(`${name} is one of the project’s secrets: it is filled in from there, never kept here.`);
      return { name, value: String(o.value ?? '').slice(0, 2000) };
    });
  }
  if (body.collections !== undefined) {
    if (!Array.isArray(body.collections) || body.collections.length > COLLECTIONS_MAX) throw new PlatformError(`At most ${COLLECTIONS_MAX} collections.`);
    w.collections = body.collections.map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      const name = String(o.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!name) throw new PlatformError('Give each collection a name.');
      const reqs = Array.isArray(o.requests) ? o.requests : [];
      if (reqs.length > REQUESTS_MAX) throw new PlatformError(`A collection holds at most ${REQUESTS_MAX} requests.`);
      return { id: typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : uid(), name, requests: reqs.map(checkRequest) };
    });
  }
  put(app, p, w);
  return w;
}

/** Adds one request to a collection by name (made when missing): her tool's “save this request”. */
export function saveRequest(app: AppContext, p: Project, collection: unknown, raw: unknown): Workbench {
  const w = getWorkbench(app, p);
  const name = String(collection ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Saved';
  let c = w.collections.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!c) {
    if (w.collections.length >= COLLECTIONS_MAX) throw new PlatformError(`At most ${COLLECTIONS_MAX} collections.`);
    c = { id: uid(), name, requests: [] };
    w.collections.push(c);
  }
  if (c.requests.length >= REQUESTS_MAX) throw new PlatformError(`A collection holds at most ${REQUESTS_MAX} requests.`);
  c.requests.push(checkRequest(raw));
  put(app, p, w);
  return w;
}

/** Fills {{name}}: the workbench's variables first, then the project's secrets. Throws on an unknown one. */
export function fill(text: string, vars: Record<string, string>, secrets: Record<string, string>): string {
  return text.replace(VAR, (_m, k: string) => {
    if (k in vars) return vars[k];
    if (k in secrets) return secrets[k];
    throw new PlatformError(`{{${k}}} isn’t set. Add it as a variable, or as a project secret for a key or token.`);
  });
}

export const isLocalUrl = (u: string): boolean => {
  try {
    const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
    return h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '::1' || h === '0.0.0.0';
  } catch {
    return false;
  }
};

/** Can this request change something on another computer? (her tool asks first then) */
export function requestActs(method: unknown, url: unknown): boolean {
  const m = String(method ?? 'GET').toUpperCase();
  return !['GET', 'HEAD', 'OPTIONS'].includes(m) && !isLocalUrl(String(url ?? '').replace(VAR, 'x'));
}

/** Sends one request from the server and returns the answer (keys and tokens masked). */
export async function sendRequest(app: AppContext, p: Project, raw: unknown, o: { record?: boolean } = {}): Promise<WbAnswer> {
  const r = checkRequest(raw);
  const w = getWorkbench(app, p);
  const secrets = projectEnv(app, p.id);
  const vars = Object.fromEntries(w.vars.map((v) => [v.name, v.value]));
  const url = fill(r.url, vars, secrets);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new PlatformError(`“${maskValues(url, secrets)}” isn’t a full address (http:// or https://).`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new PlatformError('Only http and https addresses.');
  const headers = new Headers();
  for (const h of r.headers) headers.set(h.name, fill(h.value, vars, secrets));
  const body = r.body && !['GET', 'HEAD'].includes(r.method) ? fill(r.body, vars, secrets) : undefined;
  if (body && !headers.has('content-type') && /^\s*[[{]/.test(body)) headers.set('content-type', 'application/json');
  if (!headers.has('user-agent')) headers.set('user-agent', 'Sara-API-workbench');
  const t0 = Date.now();
  let answer: WbAnswer;
  try {
    const res = await wbDeps.fetch(u.toString(), { method: r.method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const buf = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get('content-type') ?? '';
    let text = buf.subarray(0, ANSWER_MAX).toString('utf8');
    const json = /json/i.test(type);
    if (json) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* not valid JSON after all: shown as it came */
      }
    }
    answer = { status: res.status, statusText: res.statusText, ms: Date.now() - t0, headers: [...res.headers.entries()].slice(0, 40).map(([k, v]) => [k, maskValues(v, secrets)]), body: maskValues(text, secrets) + (buf.length > ANSWER_MAX ? '\n… (cut: the answer is bigger than 300 KB)' : ''), size: buf.length, json };
  } catch (err) {
    const e = err as Error;
    answer = { status: null, statusText: '', ms: Date.now() - t0, headers: [], body: '', size: 0, json: false, error: e.name === 'TimeoutError' ? 'No answer within 20 seconds.' : maskValues(String((e.cause as Error | undefined)?.message ?? e.message), secrets).slice(0, 300) };
  }
  if (o.record !== false) {
    const now = getWorkbench(app, p);
    now.history = [{ at: app.now().toISOString(), method: r.method, url: maskValues(url, secrets).slice(0, 300), status: answer.status, ms: answer.ms }, ...now.history].slice(0, 20);
    put(app, p, now);
  }
  return answer;
}

/** Runs every request of a collection in order and checks each against its expected status. */
export async function runCollection(app: AppContext, p: Project, ref: unknown): Promise<{ name: string; results: { name: string; status: number | null; ok: boolean; ms: number; error?: string }[] }> {
  const w = getWorkbench(app, p);
  const s = String(ref ?? '').toLowerCase();
  const c = w.collections.find((x) => x.id === ref || x.name.toLowerCase() === s);
  if (!c) throw new PlatformError('That collection is gone.', 404);
  const results = [];
  for (const r of c.requests) {
    const a = await sendRequest(app, p, r, { record: false });
    const ok = a.status !== null && (r.expect ? a.status === r.expect : a.status < 400);
    results.push({ name: r.name, status: a.status, ok, ms: a.ms, ...(a.error ? { error: a.error } : {}) });
  }
  return { name: c.name, results };
}

// ---------------------------------------------------------------- OpenAPI

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function yamlScalar(raw: string): unknown {
  const v = raw.trim();
  if (v === '' || v === '~' || v === 'null') return null;
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v.startsWith('[') || v.startsWith('{')) {
    try {
      return JSON.parse(v.replace(/([{,]\s*)([A-Za-z_$][\w$-]*)\s*:/g, '$1"$2":').replace(/'/g, '"'));
    } catch {
      if (v.startsWith('[')) return v.slice(1, -1).split(',').map((x) => yamlScalar(x)).filter((x) => x !== null);
      return {};
    }
  }
  return v.replace(/\s+#.*$/, '');
}

/** The block YAML that OpenAPI files use: maps, lists, scalars, flow lists and | > text. No anchors or tags. */
export function readYaml(text: string): unknown {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').slice(0, 20_000);
  let i = 0;
  const skip = () => {
    while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('#') || lines[i].trim() === '---')) i++;
  };
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const block = (parentIndent: number, style: string): string => {
    const out: string[] = [];
    let ind = -1;
    while (i < lines.length && (!lines[i].trim() || indentOf(lines[i]) > parentIndent)) {
      if (lines[i].trim() && ind < 0) ind = indentOf(lines[i]);
      out.push(lines[i].slice(Math.max(0, ind)));
      i++;
    }
    while (out.length && !out.at(-1)!.trim()) out.pop();
    return style.startsWith('>') ? out.join(' ').replace(/\s+/g, ' ').trim() : `${out.join('\n')}\n`;
  };
  const keyOf = (s: string): [string, string] | null => {
    const m = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:#'"][^:#]*?|[^:#]*?)\s*:(?:\s+(.*))?$/.exec(s);
    if (!m) return null;
    const k = m[1].trim();
    return [k.startsWith('"') || k.startsWith("'") ? String(yamlScalar(k)) : k, (m[2] ?? '').trim()];
  };
  const value = (indent: number): unknown => {
    skip();
    if (i >= lines.length) return null;
    const ind = indentOf(lines[i]);
    if (ind < indent) return null;
    const first = lines[i].trim();
    if (first === '-' || first.startsWith('- ')) {
      const arr: unknown[] = [];
      while (i < lines.length) {
        skip();
        if (i >= lines.length || indentOf(lines[i]) !== ind) break;
        const t = lines[i].trim();
        if (!(t === '-' || t.startsWith('- '))) break;
        const rest = t.slice(1).trim();
        if (!rest) {
          i++;
          arr.push(value(ind + 1));
        } else if (keyOf(rest) && !rest.startsWith('"') && !rest.startsWith("'") && !rest.startsWith('{') && !rest.startsWith('[')) {
          // "- key: value" starts a map whose keys sit two columns in.
          lines[i] = `${' '.repeat(ind + 2)}${rest}`;
          arr.push(value(ind + 2));
        } else {
          i++;
          arr.push(yamlScalar(rest));
        }
      }
      return arr;
    }
    const obj: Obj = {};
    while (i < lines.length) {
      skip();
      if (i >= lines.length || indentOf(lines[i]) !== ind) break;
      const kv = keyOf(lines[i].trim());
      if (!kv) {
        i++;
        continue;
      }
      const [k, v] = kv;
      i++;
      if (/^[|>][-+]?\d*$/.test(v)) obj[k] = block(ind, v);
      else if (v === '' || v.startsWith('#')) {
        skip();
        const childIndent = i < lines.length ? indentOf(lines[i]) : 0;
        const t = i < lines.length ? lines[i].trim() : '';
        obj[k] = childIndent > ind || (childIndent === ind && (t === '-' || t.startsWith('- '))) ? value(childIndent) : null;
      } else obj[k] = yamlScalar(v);
    }
    return obj;
  };
  return value(0);
}

const SPEC_FILES = ['openapi.json', 'openapi.yaml', 'openapi.yml', 'swagger.json', 'api/openapi.json', 'api/openapi.yaml', 'docs/openapi.json', 'docs/openapi.yaml', 'mock-api/openapi.json'];

/** The OpenAPI files the workspace has (the usual places). */
export function specFiles(app: AppContext, p: Project): string[] {
  const dir = workspaceOf(app, p);
  return dir ? SPEC_FILES.filter((f) => existsSync(join(dir, f))) : [];
}

/** An OpenAPI document: a workspace file, or (none given and none found) the project's own API design. */
export function loadSpec(app: AppContext, p: Project, file?: unknown): { name: string; doc: Obj } {
  const want = String(file ?? '').replace(/\\/g, '/').trim();
  const dir = workspaceOf(app, p);
  const pick = want || specFiles(app, p)[0] || '';
  if (!pick || pick === 'design') {
    const api = getApi(app, p);
    if (!api.endpoints.length) throw new PlatformError('No OpenAPI file found (openapi.json or openapi.yaml), and the project’s API design is empty.', 404);
    return { name: 'design', doc: openApi(api) };
  }
  if (!dir) throw new PlatformError('This project has no workspace (code folder) yet.', 409);
  if (!/^[\w\-./]+\.(json|ya?ml)$/i.test(pick) || pick.includes('..')) throw new PlatformError('Pick a .json or .yaml file of the project.');
  const full = join(dir, pick);
  if (!existsSync(full)) throw new PlatformError(`${pick} isn’t there.`, 404);
  const text = readFileSync(full, 'utf8');
  if (text.length > 3_000_000) throw new PlatformError('That OpenAPI file is too big.');
  let doc: unknown;
  try {
    doc = /\.json$/i.test(pick) ? JSON.parse(text) : readYaml(text);
  } catch (err) {
    throw new PlatformError(`${pick} couldn’t be read: ${(err as Error).message}`.slice(0, 300));
  }
  if (!isObj(doc) || !isObj(doc.paths)) throw new PlatformError(`${pick} has no paths: is it an OpenAPI (or Swagger) file?`);
  return { name: pick, doc };
}

function deref(v: unknown, root: Obj, depth = 0): unknown {
  if (!isObj(v) || typeof v.$ref !== 'string' || depth > 20) return v;
  const parts = v.$ref.replace(/^#\//, '').split('/').map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const k of parts) cur = isObj(cur) ? cur[k] : undefined;
  return deref(cur, root, depth + 1);
}

/** A sample value from a schema (examples first). */
export function sampleOf(schema: unknown, root: Obj, depth = 0): unknown {
  const s = deref(schema, root) as Obj | undefined;
  if (!isObj(s) || depth > 8) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  for (const k of ['allOf', 'oneOf', 'anyOf']) if (Array.isArray(s[k]) && (s[k] as unknown[]).length) {
    if (k === 'allOf') return Object.assign({}, ...(s[k] as unknown[]).map((x) => sampleOf(x, root, depth + 1)).filter(isObj));
    return sampleOf((s[k] as unknown[])[0], root, depth + 1);
  }
  const type = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type;
  if (type === 'object' || isObj(s.properties)) return Object.fromEntries(Object.entries((s.properties as Obj) ?? {}).slice(0, 30).map(([k, v]) => [k, sampleOf(v, root, depth + 1)]));
  if (type === 'array') return [sampleOf(s.items, root, depth + 1)];
  if (type === 'integer') return 1;
  if (type === 'number') return 1.5;
  if (type === 'boolean') return true;
  if (type === 'string') return s.format === 'date-time' ? '2026-01-01T09:00:00Z' : s.format === 'date' ? '2026-01-01' : s.format === 'email' ? 'alex@example.com' : s.format === 'uuid' ? '00000000-0000-4000-8000-000000000001' : s.format === 'uri' ? 'https://example.com' : 'example';
  return null;
}

/** Checks a value against a JSON schema (the parts OpenAPI uses). Returns what doesn't fit (at most 8). */
export function checkSchema(value: unknown, schema: unknown, root: Obj, at = '$', out: string[] = [], depth = 0): string[] {
  if (out.length >= 8 || depth > 30) return out;
  const s = deref(schema, root) as Obj | undefined;
  if (!isObj(s)) return out;
  if (value === null && (s.nullable === true || (Array.isArray(s.type) && s.type.includes('null')))) return out;
  if (Array.isArray(s.allOf)) for (const x of s.allOf) checkSchema(value, x, root, at, out, depth + 1);
  for (const k of ['oneOf', 'anyOf']) if (Array.isArray(s[k]) && !(s[k] as unknown[]).some((x) => !checkSchema(value, x, root, at, [], depth + 1).length)) out.push(`${at} fits none of the ${k} choices`);
  const types = (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []) as string[];
  if (types.length) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value;
    const fits = types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
    if (!fits) {
      out.push(`${at} is ${actual}, the spec says ${types.join(' or ')}`);
      return out;
    }
  }
  if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) out.push(`${at} is ${JSON.stringify(value)?.slice(0, 40)}, not one of ${s.enum.slice(0, 6).map((e) => JSON.stringify(e)).join(', ')}`);
  if (isObj(value)) {
    for (const k of (Array.isArray(s.required) ? s.required : []) as string[]) if (!(k in value)) out.push(`${at}.${k} is missing (required)`);
    if (isObj(s.properties)) for (const [k, v] of Object.entries(s.properties)) if (k in value) checkSchema(value[k], v, root, `${at}.${k}`, out, depth + 1);
  }
  if (Array.isArray(value) && s.items) value.slice(0, 20).forEach((v, n) => checkSchema(v, s.items, root, `${at}[${n}]`, out, depth + 1));
  return out;
}

interface Operation {
  method: string;
  path: string;
  op: Obj;
  params: Obj[];
}

function operations(doc: Obj): Operation[] {
  const out: Operation[] = [];
  for (const [path, item] of Object.entries((doc.paths as Obj) ?? {})) {
    if (!isObj(item)) continue;
    const shared = (Array.isArray(item.parameters) ? item.parameters : []).map((x) => deref(x, doc)).filter(isObj);
    for (const m of ['get', 'head', 'post', 'put', 'patch', 'delete']) {
      const op = item[m];
      if (!isObj(op)) continue;
      const own = (Array.isArray(op.parameters) ? op.parameters : []).map((x) => deref(x, doc)).filter(isObj);
      out.push({ method: m.toUpperCase(), path, op, params: [...shared.filter((s) => !own.some((o) => o.name === s.name && o.in === s.in)), ...own] });
    }
  }
  return out;
}

const paramValue = (pr: Obj, doc: Obj): string => {
  const ex = pr.example ?? (isObj(pr.examples) ? (Object.values(pr.examples).map((x) => deref(x, doc)).find(isObj) as Obj | undefined)?.value : undefined) ?? sampleOf(pr.schema ?? { type: pr.type ?? 'string' }, doc);
  return String(ex ?? (/id$/i.test(String(pr.name)) ? 1 : 'example'));
};

/** The JSON body an operation sends (its example, or one made from its schema). */
function requestBody(op: Obj, doc: Obj): unknown {
  const rb = deref(op.requestBody, doc);
  const media = isObj(rb) && isObj(rb.content) ? (rb.content as Obj)['application/json'] : undefined;
  if (!isObj(media)) return undefined;
  if (media.example !== undefined) return media.example;
  if (isObj(media.examples)) {
    const first = deref(Object.values(media.examples)[0], doc);
    if (isObj(first) && first.value !== undefined) return first.value;
  }
  return sampleOf(media.schema, doc);
}

/** The documented answer for a status: exact, then 2XX-style, then default. */
function documented(op: Obj, status: number): { key: string; schema?: unknown } | null {
  const rs = isObj(op.responses) ? op.responses : {};
  const key = String(status) in rs ? String(status) : `${String(status)[0]}XX` in rs ? `${String(status)[0]}XX` : `${String(status)[0]}xx` in rs ? `${String(status)[0]}xx` : 'default' in rs ? 'default' : null;
  if (!key) return null;
  const r = rs[key] as Obj;
  const content = isObj(r) && isObj(r.content) ? (r.content as Obj) : undefined;
  const media = content ? (Object.entries(content).find(([k]) => /json/i.test(k))?.[1] as Obj | undefined) : undefined;
  return { key, ...(isObj(media) && media.schema ? { schema: media.schema } : isObj(r) && r.schema ? { schema: r.schema } : {}) };
}

/**
 * Contract tests: each documented call is made against `baseUrl` and its status and JSON answer are
 * checked against the spec. Calls that change things (POST, PUT, PATCH, DELETE) run only with
 * `writes` and only against this computer (a mock or a dev server), never another one.
 */
export async function runContract(app: AppContext, p: Project, o: { spec?: unknown; baseUrl?: unknown; writes?: unknown }): Promise<ContractRun> {
  const { name, doc } = loadSpec(app, p, o.spec);
  const w = getWorkbench(app, p);
  const secrets = projectEnv(app, p.id);
  const vars = Object.fromEntries(w.vars.map((v) => [v.name, v.value]));
  const servers = Array.isArray(doc.servers) ? (doc.servers as Obj[]) : [];
  const base = fill(String(o.baseUrl ?? '').trim() || vars.baseUrl || String(servers[0]?.url ?? ''), vars, secrets).replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new PlatformError('Give the address to test against (like http://127.0.0.1:4010).');
  const writes = o.writes === true;
  if (writes && !isLocalUrl(base)) throw new PlatformError('Calls that change things are tested only against this computer (a mock or a dev server).', 409);
  const cases: ContractCase[] = [];
  let skipped = 0;
  for (const op of operations(doc)) {
    if (cases.length >= CASES_MAX) {
      skipped++;
      continue;
    }
    if (!['GET', 'HEAD'].includes(op.method) && !writes) {
      skipped++;
      continue;
    }
    let path = op.path.replace(/\{([^}]+)\}/g, (_m, k: string) => encodeURIComponent(paramValue(op.params.find((x) => x.in === 'path' && x.name === k) ?? { name: k }, doc)));
    const query = op.params.filter((x) => x.in === 'query' && x.required === true).map((x) => `${encodeURIComponent(String(x.name))}=${encodeURIComponent(paramValue(x, doc))}`);
    if (query.length) path += `?${query.join('&')}`;
    const body = ['POST', 'PUT', 'PATCH'].includes(op.method) ? requestBody(op.op, doc) : undefined;
    const headers: { name: string; value: string }[] = body !== undefined ? [{ name: 'content-type', value: 'application/json' }] : [];
    for (const h of op.params.filter((x) => x.in === 'header' && x.required === true)) headers.push({ name: String(h.name), value: paramValue(h, doc) });
    const a = await sendRequest(app, p, { method: op.method, url: base + path, headers, body: body === undefined ? '' : JSON.stringify(body) }, { record: false });
    const problems: string[] = [];
    if (a.status === null) problems.push(a.error ?? 'No answer.');
    else {
      const doc1 = documented(op.op, a.status);
      if (!doc1) problems.push(`Answered ${a.status}; the spec documents ${Object.keys(isObj(op.op.responses) ? op.op.responses : {}).join(', ') || 'no answers'}.`);
      else if (doc1.schema && a.json && op.method !== 'HEAD') {
        try {
          problems.push(...checkSchema(JSON.parse(a.body), doc1.schema, doc));
        } catch {
          problems.push('The answer says JSON but isn’t valid JSON.');
        }
      } else if (doc1.schema && !a.json && a.status !== 204 && op.method !== 'HEAD') problems.push(`The spec says JSON; the answer is ${a.headers.find(([k]) => k === 'content-type')?.[1] ?? 'not JSON'}.`);
    }
    cases.push({ method: op.method, path: op.path, url: path, status: a.status, ok: !problems.length, ms: a.ms, problems });
  }
  const run: ContractRun = { at: app.now().toISOString(), spec: name, baseUrl: base, passed: cases.filter((c) => c.ok).length, failed: cases.filter((c) => !c.ok).length, skipped, cases };
  const now = getWorkbench(app, p);
  now.contract = run;
  put(app, p, now);
  return run;
}

/** The contract tests as a file the project runs itself: node --test tests/contract.test.mjs (BASE_URL to aim it). */
export function writeContractTests(app: AppContext, p: Project, o: { spec?: unknown; baseUrl?: unknown } = {}): string {
  const dir = needWorkspace(app, p);
  const { name, doc } = loadSpec(app, p, o.spec);
  const w = getWorkbench(app, p);
  const base = String(o.baseUrl ?? '').trim() || w.vars.find((v) => v.name === 'baseUrl')?.value || 'http://127.0.0.1:4010';
  const cases = operations(doc)
    .filter((op) => ['GET', 'HEAD'].includes(op.method))
    .slice(0, CASES_MAX)
    .map((op) => {
      const path = op.path.replace(/\{([^}]+)\}/g, (_m, k: string) => encodeURIComponent(paramValue(op.params.find((x) => x.in === 'path' && x.name === k) ?? { name: k }, doc)));
      const rs = isObj(op.op.responses) ? op.op.responses : {};
      const statuses = Object.keys(rs);
      const ok = statuses.find((s) => /^2/.test(s));
      const schema = ok ? documented(op.op, Number(ok.replace(/X/gi, '0')))?.schema : undefined;
      return { name: `${op.method} ${op.path}`, method: op.method, path, statuses, schema: schema ? inline(schema, doc) : null };
    });
  const file = 'tests/contract.test.mjs';
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, file), CONTRACT_FILE.replace('__SPEC__', JSON.stringify(name)).replace('__BASE__', JSON.stringify(base)).replace('__CASES__', JSON.stringify(cases, null, 2)));
  return file;
}

/** A schema with its $refs written out (for the test file, which has no spec to look them up in). */
function inline(schema: unknown, root: Obj, depth = 0): unknown {
  const s = deref(schema, root);
  if (depth > 12) return {};
  if (Array.isArray(s)) return s.map((x) => inline(x, root, depth + 1));
  if (!isObj(s)) return s;
  return Object.fromEntries(Object.entries(s).filter(([k]) => !['example', 'examples', 'description', 'title'].includes(k)).map(([k, v]) => [k, inline(v, root, depth + 1)]));
}

const CONTRACT_FILE = `// Contract tests made by Sara from __SPEC__ (OpenAPI). No packages needed:
//   BASE_URL=http://127.0.0.1:4010 node --test tests/contract.test.mjs
// Each documented GET is called; its status must be one the spec documents and its JSON must fit the schema.
import test from 'node:test';
import assert from 'node:assert/strict';
const BASE = (process.env.BASE_URL || __BASE__).replace(/\\/+$/, '');
const CASES = __CASES__;
function check(value, s, at = '$', out = []) {
  if (!s || typeof s !== 'object' || out.length > 8) return out;
  if (value === null && (s.nullable || (Array.isArray(s.type) && s.type.includes('null')))) return out;
  for (const x of s.allOf || []) check(value, x, at, out);
  for (const k of ['oneOf', 'anyOf']) if (Array.isArray(s[k]) && !s[k].some((x) => !check(value, x, at, []).length)) out.push(at + ' fits none of the ' + k + ' choices');
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value;
  if (types.length && !types.some((t) => t === actual || (t === 'number' && actual === 'integer'))) return out.push(at + ' is ' + actual + ', the spec says ' + types.join(' or ')), out;
  if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) out.push(at + ' is not one of the allowed values');
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of s.required || []) if (!(k in value)) out.push(at + '.' + k + ' is missing (required)');
    for (const [k, v] of Object.entries(s.properties || {})) if (k in value) check(value[k], v, at + '.' + k, out);
  }
  if (Array.isArray(value) && s.items) value.slice(0, 20).forEach((v, i) => check(v, s.items, at + '[' + i + ']', out));
  return out;
}
for (const c of CASES) {
  test(c.name, async () => {
    const res = await globalThis.fetch(BASE + c.path, { method: c.method });
    const fits = c.statuses.some((s) => s === String(res.status) || s.toUpperCase() === String(res.status)[0] + 'XX' || s === 'default');
    assert.ok(fits, 'answered ' + res.status + '; the spec documents ' + c.statuses.join(', '));
    if (c.schema && c.method === 'GET' && /json/.test(res.headers.get('content-type') || '')) assert.deepEqual(check(await res.json(), c.schema), []);
  });
}
`;

/** The project's mock API made from an OpenAPI file (its examples, or samples from its schemas). */
export function mockFromSpec(app: AppContext, p: Project, file?: unknown): { name: string; endpoints: number } {
  const { name, doc } = loadSpec(app, p, file);
  if (name === 'design') throw new PlatformError('Pick an OpenAPI file of the project: the mock already follows the API design.');
  const endpoints: Endpoint[] = [];
  for (const op of operations(doc)) {
    if (!(MOCK_METHODS as readonly string[]).includes(op.method) || endpoints.length >= 80) continue;
    const rs = isObj(op.op.responses) ? op.op.responses : {};
    const code = Object.keys(rs).find((s) => /^2\d\d$/.test(s)) ?? (op.method === 'POST' ? '201' : op.method === 'DELETE' ? '204' : '200');
    const r = deref(rs[code], doc);
    const media = isObj(r) && isObj(r.content) ? (Object.entries(r.content as Obj).find(([k]) => /json/i.test(k))?.[1] as Obj | undefined) : undefined;
    let response: unknown = null;
    if (isObj(media)) {
      if (media.example !== undefined) response = media.example;
      else if (isObj(media.examples)) response = (deref(Object.values(media.examples)[0], doc) as Obj | undefined)?.value ?? null;
      else response = sampleOf(media.schema, doc);
    }
    endpoints.push({ method: op.method as Endpoint['method'], path: op.path.replace(/\{([^}]+)\}/g, ':$1'), summary: String(op.op.summary ?? op.op.operationId ?? '').slice(0, 200), status: Number(code), response: code === '204' ? null : response });
  }
  if (!endpoints.length) throw new PlatformError(`${name} has no calls the mock can answer.`);
  const title = isObj(doc.info) && doc.info.title ? String(doc.info.title) : p.name;
  saveApi(app, p, { name: title, endpoints });
  return { name, endpoints: endpoints.length };
}

/** Her words for a contract run. */
export function contractText(r: ContractRun): string {
  const bad = r.cases.filter((c) => !c.ok);
  return `Contract tests of ${r.spec} against ${r.baseUrl}: ${r.passed} passed, ${r.failed} failed${r.skipped ? `, ${r.skipped} not run (calls that change things run only with writes on, against this computer)` : ''}.${bad.length ? `\n${bad.slice(0, 12).map((c) => `- ${c.method} ${c.path} (${c.status ?? 'no answer'}): ${c.problems.join('; ')}`).join('\n')}` : ''}`;
}

export function answerText(a: WbAnswer): string {
  if (a.status === null) return `No answer: ${a.error ?? 'unknown error'} (${a.ms} ms).`;
  return `${a.status} ${a.statusText} in ${a.ms} ms, ${a.size} bytes.\n${a.body.slice(0, 4000)}${a.body.length > 4000 ? '\n…' : ''}`;
}
