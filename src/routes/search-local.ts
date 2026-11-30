// G11: /api/search/local — "Set up search on this computer" (src/search-local.ts).
//   GET     what this computer has: the engine (or why none), the container's state, the setup's step
//   POST    {} → the consent facts only; { confirm: true } → starts the setup (202), the page polls GET
//   DELETE  removes the container; web search turns off when it was the one in use
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, send } from '../http.ts';
import { consentFacts, containerState, findEngine, portOf, removeLocalSearch, SEARXNG_IMAGE, SEARXNG_PORTS, setupJob, startLocalSearch } from '../search-local.ts';

export async function localSearchRoute(app: AppContext, req: IncomingMessage, res: ServerResponse, method: string): Promise<unknown> {
  const look = await findEngine();
  const engine = look.found;
  if (method === 'GET') {
    const s = app.settings.get().search;
    return send(res, 200, {
      engine: engine?.engine ?? null,
      tried: look.tried,
      image: SEARXNG_IMAGE,
      container: engine ? await containerState(engine) : 'none',
      inUse: Boolean(s?.local),
      url: s?.local ? s.url ?? '' : '',
      job: setupJob() ?? null,
    });
  }
  if (method === 'POST') {
    if (!engine) throw new HttpError(409, 'Docker or Podman is not running on this computer.');
    const body = await readJson(req);
    if (body.confirm !== true) return send(res, 200, { consent: consentFacts(engine, portOf(app.settings.get().search?.url) ?? SEARXNG_PORTS[0]!) });
    try {
      return send(res, 202, { job: await startLocalSearch({ engine, dataDir: app.dataDir, settings: app.settings }) });
    } catch {
      throw new HttpError(409, 'No free port for search on this computer (8888 to 8897 are all taken).');
    }
  }
  if (method === 'DELETE') {
    await removeLocalSearch({ engine, settings: app.settings });
    return send(res, 200, { ok: true });
  }
  throw new HttpError(405, 'Method not allowed');
}
