// T207 item 8 (docs/DIAGRAMS.md): copies Mermaid's own browser build into web/vendor/mermaid/, pinned,
// with its MIT licence next to it. Mermaid is not a dependency of the app (Sara has none at run time);
// the web app loads this one file lazily, the first time a diagram is shown. Not part of the normal
// build: run it only to update the pin.
//
//   mkdir <scratch>/mermaid-build && cd <scratch>/mermaid-build
//   npm init -y && npm install mermaid@12.3.0 --ignore-scripts
//   node <repo>/scripts/build-mermaid-vendor.mjs <scratch>/mermaid-build
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? '.');
const out = resolve(import.meta.dirname, '..', 'web', 'vendor', 'mermaid');
mkdirSync(out, { recursive: true });
const root = join(dir, 'node_modules', 'mermaid');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (pkg.license !== 'MIT') throw new Error(`Mermaid's licence is ${pkg.license}, not MIT: stop and ask the owner.`);
// The source map is not shipped, so its pointer is dropped (no 404 in the browser's tools).
const js = readFileSync(join(root, 'dist', 'mermaid.min.js'), 'utf8').replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n');
const banner = `/* Sara T207 vendor file: Mermaid ${pkg.version} (MIT, see LICENSE-mermaid.txt), its own dist/mermaid.min.js. Copied by scripts/build-mermaid-vendor.mjs; do not edit. */\n`;
writeFileSync(join(out, 'mermaid.min.js'), banner + js);
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE-mermaid.txt'));
writeFileSync(join(out, 'VERSIONS.json'), `${JSON.stringify({ mermaid: pkg.version }, null, 2)}\n`);
console.log('copied', join(out, 'mermaid.min.js'), pkg.version);
