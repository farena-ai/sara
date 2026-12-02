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
  },
  {
    "id": "board",
    "after": "calendar",
    "pin": true,
    "dialog": "planner",
    "key": "Alt+K",
    "icon": "board"
  },
  {
    "id": "habits",
    "after": "goals",
    "dialog": "habits",
    "icon": "target",
    "howto": {
      "at": "#habits"
    }
  },
  {
    "id": "later",
    "after": "library",
    "dialog": "later",
    "icon": "book",
    "howto": {
      "at": "#later"
    }
  },
  {
    "id": "create",
    "after": "board",
    "dialog": "create",
    "icon": "sparkle",
    "howto": {
      "at": "#create .cr-foot",
      "append": true,
      "cls": "cr-howto"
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
  },
  {
    "id": "co-todoist",
    "mark": "Td",
    "keywords": [
      "todoist",
      "to-do sync",
      "todo sync",
      "tasks sync",
      "sync to-dos",
      "two-way sync"
    ]
  },
  {
    "id": "co-notion",
    "mark": "No",
    "keywords": [
      "notion",
      "notion database",
      "to-do sync",
      "tasks sync",
      "sync to-dos"
    ]
  },
  {
    "id": "co-obsidian",
    "mark": "Ob",
    "keywords": [
      "obsidian",
      "vault",
      "markdown tasks",
      "checkboxes",
      "to-do sync",
      "sync to-dos"
    ]
  },
  {
    "id": "co-linear",
    "mark": "Li",
    "keywords": [
      "linear",
      "issues",
      "assigned issues",
      "to-do sync",
      "sync to-dos"
    ]
  },
  {
    "id": "ab-shipping",
    "keywords": [
      "ship",
      "shipping",
      "ci",
      "github actions",
      "build failed",
      "packages",
      "dependencies",
      "outdated",
      "vulnerable",
      "npm audit",
      "release",
      "version",
      "changelog",
      "tag",
      "deploy",
      "rollback",
      "uptime",
      "monitor",
      "down",
      "health check"
    ]
  },
  {
    "id": "you-day",
    "keywords": [
      "your day",
      "capture",
      "quick capture",
      "inbox",
      "focus",
      "pomodoro",
      "timer",
      "do not disturb",
      "dnd",
      "plan my day",
      "time blocks",
      "working hours",
      "wrap-up",
      "evening",
      "journal line"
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
