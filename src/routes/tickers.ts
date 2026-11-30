// T130: the tickers (src/tickers.ts). The open companion's own choices; a household member's space
// answers its own. Not on the demo server.
//   GET /api/tickers                  her settings, the catalog (sources, categories, leagues), privateLocal
//   PUT /api/tickers                  { news?, stocks?, sports? } partial, checked, saved as hers
//   GET /api/tickers/data/:kind       news | stocks | sports → items (nothing fetched while that ticker is off)
//   GET /api/tickers/teams?league=&q= teams for the favorite-team search (ESPN's list, fetched when asked)
import { HttpError, readJson, send } from '../http.ts';
import { putTickers, tickerData, tickerTeams, TickerError, tickerView, TICKER_KINDS, type TickerKind } from '../tickers.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createTickerRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TickerError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'tickers') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (parts.length === 1 && method === 'GET') return send(res, 200, tickerView(app));
    if (parts.length === 1 && method === 'PUT') {
      const body = await readJson(req);
      await wrap(() => putTickers(app, body));
      return send(res, 200, tickerView(app));
    }
    if (parts[1] === 'data' && parts.length === 3 && method === 'GET') {
      if (!TICKER_KINDS.includes(parts[2] as TickerKind)) throw new HttpError(404, 'Not found');
      return send(res, 200, await tickerData(app, parts[2] as TickerKind));
    }
    if (parts[1] === 'teams' && parts.length === 2 && method === 'GET') {
      const u = new URL(req.url ?? '/', 'http://x');
      return send(res, 200, { teams: await wrap(() => tickerTeams(app, u.searchParams.get('league') ?? '', u.searchParams.get('q') ?? '')) });
    }
    throw new HttpError(404, 'Not found');
  };
}
