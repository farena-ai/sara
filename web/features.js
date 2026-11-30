// Generated from src/features/*.ts by `node scripts/gen-features.ts` (D3, docs/FEATURE_REGISTRY.md).
// Do not edit: change the feature's own file and run the script again.

/** The places features add: the sidebar (web/nav.js), Ctrl K (web/app.js) and How do I…? (web/howto.js). */
export const FEATURE_VIEWS = [
  {
    "id": "calendar",
    "after": "planner",
    "pin": true,
    "dialog": "calendar",
    "key": "Alt+C",
    "icon": "calendar",
    "howto": {
      "at": "#calendar .cal-foot",
      "append": true,
      "cls": "cal-howto"
    }
  }
];

/** The Settings pages features add: their tile's letters (web/settings-services.js) and search words (web/settings-search.js). */
export const FEATURE_PAGES = [
  {
    "id": "co-tailscale",
    "mark": "Ts",
    "keywords": [
      "tailscale",
      "tailnet",
      "away from home",
      "use on my phone outside",
      "outside the house",
      "from anywhere",
      "remote access",
      "magicdns",
      "vpn",
      "her own address"
    ]
  },
  {
    "id": "you-tickers",
    "keywords": [
      "ticker",
      "tickers",
      "news",
      "headlines",
      "stocks",
      "market",
      "scores",
      "sports",
      "favorite team",
      "crawl"
    ]
  }
];

/** `base` with each item right after the one it names (an unknown one goes last; one already there stays). */
export function insertAfter(base, items) {
  const out = [...base];
  for (const { item, after } of items) {
    if (out.includes(item)) continue;
    const at = out.indexOf(after);
    out.splice(at < 0 ? out.length : at + 1, 0, item);
  }
  return out;
}

/** The feature views' `field` by view id ({ calendar: 'Alt+C' }). */
export const viewMap = (field) => Object.fromEntries(FEATURE_VIEWS.filter((v) => v[field] !== undefined).map((v) => [v.id, v[field]]));
