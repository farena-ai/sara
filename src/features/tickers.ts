// T130 (owner request, Track H): optional news, stocks and sports tickers along the bottom of the chat,
// Today and Calendar (src/tickers.ts, src/routes/tickers.ts, web/tickers.js, web/tickers.css). Each
// companion has her own choices (a companion key); a household member's space has its own. All three
// are off until turned on, on new installs and existing ones; nothing is fetched while a ticker is off.
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T130: the tickers (missing: all off). Checked and filled in by src/tickers.ts normTickers. */
    tickers?: import('../tickers.ts').TickerSettingsInput;
  }
}

export const tickers: Feature = {
  id: 'tickers',
  task: 'T130',
  routes: lazyRoutes(['tickers'], () => import('../routes/tickers.ts'), (m) => m.createTickerRoutes),
  companionKeys: ['tickers'],
  memberRoutes: ['tickers'],
  pages: [{ id: 'you-tickers', keywords: ['ticker', 'tickers', 'news', 'headlines', 'stocks', 'market', 'scores', 'sports', 'favorite team', 'crawl'] }],
};
