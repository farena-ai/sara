// T203 (owner report, 2026-12-01: a household server's automatic backups failed every hour since a
// rootless Podman made overlay work folders in the data folder, which is also the service's home):
// the backup leaves other programs' rebuildable home folders out, skips what the service itself
// can't read (it was never hers to read), and a failed backup says why in the log (the code only).
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBackupAsync } from '../src/backup-async.ts';
import { backupSkipped, createBackup, restoreBackup } from '../src/backup.ts';
import { existsSync, readFileSync } from 'node:fs';
import { tempDir } from './helpers.ts';

function dataFolder(dir: string): string {
  const source = join(dir, 'source');
  mkdirSync(source, { recursive: true });
  const db = new DatabaseSync(join(source, 'sara.db'));
  db.exec('CREATE TABLE marker(value TEXT)');
  db.close();
  writeFileSync(join(source, 'settings.json'), '{"ownerName":"Shel"}');
  return source;
}

test("T203: Podman's container storage and other programs' home caches stay out of a backup; her files are in", () => {
  const { dir, cleanup } = tempDir();
  try {
    const source = dataFolder(dir);
    for (const p of ['.local/share/containers/storage/overlay/x', '.cache/pip', '.npm/_cacache', '.config/containers']) {
      mkdirSync(join(source, p), { recursive: true });
      writeFileSync(join(source, p, 'f'), 'rebuildable');
    }
    mkdirSync(join(source, '.local/share/other'), { recursive: true });
    writeFileSync(join(source, '.local/share/other/keep.txt'), 'kept');
    const file = join(dir, 'b.tar.gz');
    createBackup(source, file, { saraVersion: 'fixture' });
    const out = join(dir, 'restored');
    restoreBackup(file, out);
    assert.equal(readFileSync(join(out, 'settings.json'), 'utf8'), '{"ownerName":"Shel"}');
    assert.equal(readFileSync(join(out, '.local/share/other/keep.txt'), 'utf8'), 'kept', 'only the named rebuildable folders are left out');
    for (const p of ['.local/share/containers', '.cache', '.npm', '.config/containers']) assert.equal(existsSync(join(out, p)), false, `${p} is left out`);
  } finally {
    cleanup();
  }
});

test('T203: a folder or file this service cannot read is skipped (named in the count), not a failed backup', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs a non-root POSIX user (chmod 000 does not stop root or Windows)' : undefined }, () => {
  const { dir, cleanup } = tempDir();
  const locked = join(dir, 'source', 'tools-state', 'work');
  try {
    const source = dataFolder(dir);
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, 'x'), 'x');
    writeFileSync(join(source, 'locked.txt'), 'x');
    chmodSync(locked, 0o000);
    chmodSync(join(source, 'locked.txt'), 0o000);
    const file = join(dir, 'b.tar.gz');
    createBackup(source, file, { saraVersion: 'fixture' });
    assert.deepEqual(backupSkipped.unreadable.sort(), ['locked.txt', 'tools-state/work']);
    const out = join(dir, 'restored');
    restoreBackup(file, out);
    assert.equal(readFileSync(join(out, 'settings.json'), 'utf8'), '{"ownerName":"Shel"}');
  } finally {
    try {
      chmodSync(locked, 0o755);
      chmodSync(join(dir, 'source', 'locked.txt'), 0o644);
    } catch {
      /* already gone */
    }
    cleanup();
  }
});

test('T203: a failed backup says why in its error (the code and plain words, never a path)', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const source = dataFolder(dir);
    // Writing the backup file into a path whose parent is a file fails with a real OS code.
    writeFileSync(join(dir, 'not-a-folder'), 'x');
    const err = await createBackupAsync(source, join(dir, 'not-a-folder', 'b.tar.gz')).then(() => undefined, (e: Error) => e);
    assert.ok(err, 'it failed');
    assert.match(err.message, /^BACKUP_FAILED \((.+)\)$/);
    assert.ok(!err.message.includes(dir), 'no path in the message');
  } finally {
    cleanup();
  }
});
