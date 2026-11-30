// web/nav.js loaded in Node (D3): its naming.js import becomes a small stand-in and its other
// imports (icons.js, features.js) absolute file URLs, so the sidebar lists can be checked as values.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function navModule(): Promise<any> {
  const src = readFileSync(join(ROOT, 'web', 'nav.js'), 'utf8')
    .replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, 'const t = (s) => s;')
    .replace(/from '\.\/([\w-]+\.js)';/g, (_m, f: string) => `from '${pathToFileURL(join(ROOT, 'web', f)).href}';`);
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}
