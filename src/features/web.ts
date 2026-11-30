// D3: the web app's half of the features (web/features.js), written by `node scripts/gen-features.ts`.
// The browser cannot import these TypeScript files, so the data it needs is copied out as plain JS;
// test/d3-features.test.ts fails when the copy is not current.
import { featurePages, featureViews } from './index.ts';

const HEAD = `// Generated from src/features/*.ts by \`node scripts/gen-features.ts\` (D3, docs/FEATURE_REGISTRY.md).
// Do not edit: change the feature's own file and run the script again.
`;

/** web/features.js as it should be. */
export function featuresJs(): string {
  const views = featureViews().map(({ id, after, pin, dialog, key, icon, howto }) => ({ id, after, ...(pin ? { pin } : {}), ...(dialog ? { dialog } : {}), ...(key ? { key } : {}), ...(icon ? { icon } : {}), ...(howto ? { howto } : {}) }));
  const pages = featurePages();
  return `${HEAD}
/** The places features add: the sidebar (web/nav.js), Ctrl K (web/app.js) and How do I…? (web/howto.js). */
export const FEATURE_VIEWS = ${JSON.stringify(views, null, 2)};

/** The Settings pages features add: their tile's letters (web/settings-services.js) and search words (web/settings-search.js). */
export const FEATURE_PAGES = ${JSON.stringify(pages, null, 2)};

/** \`base\` with each item right after the one it names (an unknown one goes last; one already there stays). */
export function insertAfter(base, items) {
  const out = [...base];
  for (const { item, after } of items) {
    if (out.includes(item)) continue;
    const at = out.indexOf(after);
    out.splice(at < 0 ? out.length : at + 1, 0, item);
  }
  return out;
}

/** The feature views' \`field\` by view id ({ calendar: 'Alt+C' }). */
export const viewMap = (field) => Object.fromEntries(FEATURE_VIEWS.filter((v) => v[field] !== undefined).map((v) => [v.id, v[field]]));
`;
}
