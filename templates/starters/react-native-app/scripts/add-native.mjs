// Makes the android and ios folders once, from the React Native template of the version in package.json
// (npx @react-native-community/cli init into a scratch folder, then the two folders are moved in).
// Folders that are there already are never overwritten.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const { name } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
const version = pkg.dependencies['react-native'];
const want = ['android', 'ios'].filter((d) => !existsSync(join(root, d)));
if (!want.length) {
  console.log('The android and ios folders are there already.');
  process.exit(0);
}
const native = name.replace(/[^A-Za-z0-9]/g, '') || 'App';
const scratch = mkdtempSync(join(tmpdir(), 'rn-native-'));
try {
  const r = spawnSync('npx', ['--yes', `@react-native-community/cli@${pkg.devDependencies['@react-native-community/cli']}`, 'init', native, '--version', version, '--skip-install', '--skip-git-init', '--directory', join(scratch, native)], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error('The React Native template could not be made (network?).');
  for (const d of want) cpSync(join(scratch, native, d), join(root, d), { recursive: true });
  console.log(`Added ${want.join(' and ')} (React Native ${version}, app "${native}").`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
