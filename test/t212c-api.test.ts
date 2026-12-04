// T212 C8: the API workbench. A tiny API on this computer (127.0.0.1, a random port) stands in for the
// project's server; nothing leaves the machine. Variables and project secrets fill {{name}}, a secret's
// value is masked in every answer and in the history, contract tests read an OpenAPI file (JSON and
// YAML) and check status and JSON, the test file is written for the project, and the mock follows the
// spec. Her tool asks first before a change sent to another computer. Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { getApi } from '../src/platform/data-api.ts';
import { checkSchema, getWorkbench, isLocalUrl, loadSpec, mockFromSpec, readYaml, requestActs, runCollection, runContract, saveRequest, saveWorkbench, sendRequest, wbDeps, writeContractTests } from '../src/platform/api-workbench.ts';
import { createInfraTools } from '../src/platform/infra-tools.ts';
import { setSecret } from '../src/platform/secrets.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const YAML = `openapi: 3.0.3
info:
  title: Weather Desk
  version: 1.0.0
servers:
  - url: http://127.0.0.1:9
paths:
  /cities:
    get:
      summary: List cities
      responses:
        '200':
          description: The cities
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/City'
    post:
      summary: Add a city
      requestBody:
        content:
          application/json:
            example: { "name": "Lyon" }
      responses:
        '201':
          description: Made
  /cities/{id}:
    get:
      summary: One city
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: integer
            example: 7
      responses:
        '200':
          description: One
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/City'
  /broken:
    get:
      responses:
        '200':
          description: Says a number, sends text
          content:
            application/json:
              schema:
                type: object
                required: [count]
                properties:
                  count:
                    type: integer
components:
  schemas:
    City:
      type: object
      required: [id, name]
      properties:
        id:
          type: integer
        name:
          type: string
        rain:
          type: number
          nullable: true
`;

async function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-04T15:00:00Z') });
  const saved = { ...wbDeps };
  const seen: { method: string; path: string; auth: string; body: string }[] = [];
  const { server, url } = await listen((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', path: req.url ?? '', auth: String(req.headers.authorization ?? ''), body });
      const json = (v: unknown, status = 200) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(v)));
      if (req.url === '/cities' && req.method === 'GET') return json([{ id: 1, name: 'Lyon', rain: null }, { id: 2, name: 'Oslo', rain: 1.5 }]);
      if (req.url === '/cities' && req.method === 'POST') return json({ id: 3, ...JSON.parse(body || '{}') }, 201);
      if (req.url === '/cities/7') return json({ id: 7 });
      if (req.url === '/broken') return json({ count: 'many' });
      if (req.url === '/echo') return json({ auth: req.headers.authorization });
      json({ error: 'nope' }, 404);
    });
  });
  t.after(() => {
    Object.assign(wbDeps, saved);
    server.close();
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'openapi.yaml'), YAML);
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  return { app, p, pid, ws, url, seen };
}

test('t212c api: variables and secrets fill a request; the secret is masked in the answer and the history', async (t) => {
  const { app, p, url, seen } = await setup(t);
  setSecret(app, p.id, 'API_KEY', 'key-alex-9931771', 'Weather API');
  saveWorkbench(app, p, { vars: [{ name: 'baseUrl', value: url }] });
  assert.throws(() => saveWorkbench(app, p, { vars: [{ name: 'API_KEY', value: 'x' }] }), /one of the project’s secrets/);
  const a = await sendRequest(app, p, { method: 'GET', url: '{{baseUrl}}/echo', headers: [{ name: 'Authorization', value: 'Bearer {{API_KEY}}' }] });
  assert.equal(a.status, 200);
  assert.equal(seen.at(-1)!.auth, 'Bearer key-alex-9931771', 'the real value is sent');
  assert.ok(!a.body.includes('key-alex'), 'and masked in what is shown');
  assert.match(a.body, /Bearer \*\*\*/);
  assert.ok(!JSON.stringify(getWorkbench(app, p)).includes('key-alex'));
  assert.equal(getWorkbench(app, p).history[0].status, 200);
  await assert.rejects(sendRequest(app, p, { url: '{{nope}}/x' }), /\{\{nope\}\} isn’t set/);
  await assert.rejects(sendRequest(app, p, { url: 'file:///etc/passwd' }), /Only http and https/);
  await assert.rejects(sendRequest(app, p, { url: `${url}/x`, headers: [{ name: 'X-Bad', value: 'a\r\nb' }] }), /can’t be used/);
  const none = await sendRequest(app, p, { url: 'http://127.0.0.1:9/never' });
  assert.equal(none.status, null);
  // Collections: saved, run in order, checked against what is expected.
  saveRequest(app, p, 'Smoke', { name: 'cities', method: 'GET', url: '{{baseUrl}}/cities', expect: 200 });
  saveRequest(app, p, 'Smoke', { name: 'missing', method: 'GET', url: '{{baseUrl}}/missing', expect: 200 });
  const run = await runCollection(app, p, 'smoke');
  assert.deepEqual(run.results.map((x) => [x.name, x.status, x.ok]), [['cities', 200, true], ['missing', 404, false]]);
});

test('t212c api: YAML OpenAPI, contract tests (status and JSON), writes only against this computer, the test file and the mock', async (t) => {
  const { app, p, ws, url, seen } = await setup(t);
  const spec = readYaml(YAML) as any;
  assert.equal(spec.paths['/cities/{id}'].get.parameters[0].schema.example, 7);
  assert.deepEqual(spec.components.schemas.City.required, ['id', 'name']);
  assert.deepEqual(spec.paths['/cities'].post.requestBody.content['application/json'].example, { name: 'Lyon' });
  assert.equal(loadSpec(app, p).name, 'openapi.yaml');
  const r = await runContract(app, p, { baseUrl: url });
  const byPath = Object.fromEntries(r.cases.map((c) => [`${c.method} ${c.path}`, c]));
  assert.equal(byPath['GET /cities'].ok, true, JSON.stringify(byPath['GET /cities']));
  assert.equal(byPath['GET /cities/{id}'].url, '/cities/7');
  assert.deepEqual(byPath['GET /cities/{id}'].problems, ['$.name is missing (required)']);
  assert.deepEqual(byPath['GET /broken'].problems, ['$.count is string, the spec says integer']);
  assert.equal(r.skipped, 1, 'the POST was not sent');
  assert.ok(!seen.some((x) => x.method === 'POST'));
  assert.equal(getWorkbench(app, p).contract!.failed, 2);
  const w = await runContract(app, p, { baseUrl: url, writes: true });
  assert.equal(w.cases.find((c) => c.method === 'POST')!.ok, true);
  assert.deepEqual(JSON.parse(seen.find((x) => x.method === 'POST')!.body), { name: 'Lyon' });
  await assert.rejects(runContract(app, p, { baseUrl: 'https://api.example.com', writes: true }), /only against this computer/);
  // The file the project runs itself.
  assert.equal(writeContractTests(app, p, { baseUrl: url }), 'tests/contract.test.mjs');
  const file = readFileSync(join(ws, 'tests', 'contract.test.mjs'), 'utf8');
  assert.match(file, /node --test tests\/contract\.test\.mjs/);
  assert.match(file, /"name": "GET \/cities\/\{id\}"/);
  assert.ok(!file.includes('$ref'), 'schemas are written out');
  // The mock follows the spec (its examples, or samples from the schemas).
  assert.deepEqual(mockFromSpec(app, p), { name: 'openapi.yaml', endpoints: 4 });
  const api = getApi(app, p);
  assert.equal(api.name, 'Weather Desk');
  const one = api.endpoints.find((e) => e.path === '/cities/:id')!;
  assert.deepEqual(one.response, { id: 1, name: 'example', rain: 1.5 });
  assert.equal(api.endpoints.find((e) => e.method === 'POST')!.status, 201);
  // The schema checker on its own.
  assert.deepEqual(checkSchema({ id: 1, name: 'x', rain: null }, { $ref: '#/components/schemas/City' }, spec), []);
  assert.deepEqual(checkSchema([{ id: 'a' }], { type: 'array', items: { $ref: '#/components/schemas/City' } }, spec), ['$[0].name is missing (required)', '$[0].id is string, the spec says integer']);
});

test('t212c api tools: a GET runs on its own, a change to another computer asks first', async (t) => {
  const { app, pid, url } = await setup(t);
  assert.equal(isLocalUrl('http://127.0.0.1:4010/x'), true);
  assert.equal(isLocalUrl('https://api.example.com'), false);
  assert.equal(requestActs('GET', 'https://api.example.com/items'), false);
  assert.equal(requestActs('POST', 'https://api.example.com/items'), true);
  assert.equal(requestActs('DELETE', '{{baseUrl}}/items/1'), true, 'an unknown address counts as another computer');
  assert.equal(requestActs('POST', 'http://localhost:3000/items'), false);
  const tools = createInfraTools(() => app);
  const req = tools.find((x) => x.spec.name === 'api_request')!;
  assert.equal(req.asksFirst!({ method: 'PUT', url: 'https://api.example.com/a' }), true);
  const conv = app.store.createConversation({ title: 'x', projectId: pid });
  const out = await req.run({ url: `${url}/cities`, save: 'Smoke', name: 'list' }, { conversationId: conv.id } as never);
  assert.match(out, /^200 OK/);
  assert.match(out, /Saved in the collection “Smoke”/);
  const contract = tools.find((x) => x.spec.name === 'api_contract')!;
  assert.match(await contract.run({ action: 'run', baseUrl: url }, { conversationId: conv.id } as never), /1 passed, 2 failed, 1 not run/);
});
