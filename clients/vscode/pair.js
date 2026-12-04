// T212 group A item C15 (owner, 2026-12-04): "Pair mode in the editor: VS Code add-on inline edits with
// accept/reject per hunk, plus a terminal she can watch."
// In pair mode the panel's chat is an editor session (POST /api/editor/sessions, EC14): her file and
// command tools run here, in the folder open in VS Code, after her own approval checks on the server.
// Each `editor_call` event of her turn comes to `PairSession.handle`, and the answer goes back with
// POST /api/editor/calls/:id.
// - read_file, list_dir, search: read here (never env files, keys or credentials, never outside the folder).
// - write_file, edit_file: the change is shown in the file with Accept and Reject above each hunk;
//   only the accepted hunks are kept, and she is told which were rejected.
// - shell: runs in the folder (asking the owner first unless her approval card already asked), and
//   its command and output show in a read-only terminal "Her commands" that the owner can watch.
// The VS Code parts are given as a `host` (extension.js), so this file runs in tests without VS Code.
'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { diffHunks, applyChosen, reviewSummary } = require('./hunks.js');

/** Files she never reads or changes from the editor (env files, keys, credentials). */
const EDITOR_SECRET = /(^\.env($|\.)|^\.npmrc$|^\.netrc$|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|jks|keystore|kdbx|asc|gpg)$|^credentials(\.\w+)?$|\.tfstate$)/i;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__', 'bin', 'obj', '.next']);
const MAX_READ = 100_000;

/** A path inside the folder (relative or absolute), or a plain-words error. */
function insideFolder(root, p) {
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p || '.');
  const rel = path.relative(root, abs);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error(`${p} is outside the folder open in the editor.`);
  if (rel.split(/[\\/]+/).some((part) => EDITOR_SECRET.test(part))) throw new Error("She doesn't read or change env files, keys or credentials.");
  return { abs, rel: rel.split(path.sep).join('/') || '.' };
}

/** edit_file's replacement (the same rules as her own tool, CRLF files included). */
function applyEdit(text, args) {
  const oldS = String(args.old_string ?? '');
  const newS = typeof args.new_string === 'string' ? args.new_string : '';
  if (!oldS) throw new Error('old_string is empty.');
  let find = oldS;
  let put = newS;
  let count = text.split(find).length - 1;
  if (count === 0 && text.includes('\r\n') && oldS.includes('\n') && !oldS.includes('\r\n')) {
    find = oldS.replace(/\n/g, '\r\n');
    put = newS.replace(/\r?\n/g, '\r\n');
    count = text.split(find).length - 1;
  }
  if (count === 0) throw new Error('old_string was not found in the file. Read the file again and copy the text exactly.');
  if (count > 1 && args.replace_all !== true) throw new Error(`old_string matches ${count} places. Add more context or set replace_all.`);
  return args.replace_all === true ? text.split(find).join(put) : text.replace(find, () => put);
}

function numbered(text, args) {
  const lines = text.split('\n');
  const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
  const limit = Math.min(5000, Math.max(1, Math.floor(Number(args.limit) || 2000)));
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  let out = slice.map((l, i) => `${offset + i}| ${l}`).join('\n');
  if (out.length > MAX_READ) out = `${out.slice(0, MAX_READ)}\n[truncated]`;
  const end = offset - 1 + slice.length;
  if (end < lines.length) out += `\n[showing lines ${offset}-${end} of ${lines.length}]`;
  return out || '(empty file)';
}

async function listFolder(root, p) {
  const { abs, rel } = insideFolder(root, p);
  let entries;
  try {
    entries = await fsp.readdir(abs, { withFileTypes: true });
  } catch {
    throw new Error(`Not a folder: ${rel}`);
  }
  entries = entries.filter((e) => !EDITOR_SECRET.test(e.name)).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  const lines = entries.slice(0, 500).map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  if (entries.length > 500) lines.push(`… ${entries.length - 500} more`);
  return lines.length ? lines.join('\n') : '(empty folder)';
}

async function searchFolder(root, args) {
  let re;
  try {
    re = new RegExp(String(args.pattern ?? ''), args.ignore_case === true ? 'i' : '');
  } catch (err) {
    throw new Error(`Invalid pattern: ${err.message}`);
  }
  const results = [];
  let files = 0;
  const walk = async (dir) => {
    if (results.length >= 200 || files > 20_000) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (results.length >= 200 || EDITOR_SECRET.test(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(p);
      } else if (e.isFile()) {
        files++;
        const buf = await fsp.readFile(p).catch(() => undefined);
        if (!buf || buf.length > 1_000_000 || buf.subarray(0, 4000).includes(0)) continue;
        const lines = buf.toString('utf8').split('\n');
        for (let i = 0; i < lines.length && results.length < 200; i++) if (re.test(lines[i])) results.push(`${path.relative(root, p).split(path.sep).join('/')}:${i + 1}: ${lines[i].slice(0, 300)}`);
      }
    }
  };
  await walk(insideFolder(root, String(args.path ?? '.')).abs);
  return results.length ? results.join('\n') + (results.length >= 200 ? '\n[stopped at 200 matches]' : '') : 'No matches.';
}

/**
 * One pair-mode chat in one folder. `host`:
 *   root                       the folder open in VS Code
 *   review(rel, abs, before, after, hunks) → Promise<Set<number>>   the accepted hunk indexes (the owner's clicks)
 *   allowCommand(command) → Promise<boolean>   the owner's OK for a command her card did not ask about
 *   terminal.write(text)       the read-only "Her commands" terminal
 *   run(command, cwd, timeoutMs, onOutput) → Promise<{ code, timedOut }>   runs a command
 */
class PairSession {
  constructor(host) {
    this.host = host;
  }

  /** Runs one editor call; resolves { ok, output } for POST /api/editor/calls/:id. */
  async handle(ev) {
    try {
      return await this.#run(ev);
    } catch (err) {
      return { ok: false, output: String(err && err.message ? err.message : err) };
    }
  }

  async #run(ev) {
    const name = String(ev.name ?? '');
    const args = ev.args && typeof ev.args === 'object' ? ev.args : {};
    const root = this.host.root;
    if (name === 'read_file') {
      const { abs, rel } = insideFolder(root, String(args.path ?? ''));
      const text = await fsp.readFile(abs, 'utf8').catch(() => {
        throw new Error(`File not found: ${rel}`);
      });
      return { ok: true, output: numbered(text, args) };
    }
    if (name === 'list_dir') return { ok: true, output: await listFolder(root, String(args.path ?? '.')) };
    if (name === 'search') return { ok: true, output: await searchFolder(root, args) };
    if (name === 'write_file' || name === 'edit_file') return this.#edit(name, args);
    if (name === 'shell') return this.#shell(String(args.command ?? ''), args, ev.approved === true);
    throw new Error(`${name} doesn't run in the editor.`);
  }

  /** Every file the call changes, worked out first (nothing is written when one edit misses). */
  async #plan(name, args) {
    const read = (abs) => fsp.readFile(abs, 'utf8');
    if (name === 'write_file') {
      const at = insideFolder(this.host.root, String(args.path ?? ''));
      const before = await read(at.abs).catch(() => '');
      return [{ ...at, before, after: typeof args.content === 'string' ? args.content : '', created: !fs.existsSync(at.abs) }];
    }
    const top = typeof args.path === 'string' ? args.path : '';
    const list = [...(typeof args.old_string === 'string' && args.old_string ? [args] : []), ...(Array.isArray(args.edits) ? args.edits.filter((e) => e && typeof e === 'object') : [])];
    if (!list.length) throw new Error('edits is empty: give at least one { path, old_string, new_string }.');
    const files = new Map();
    for (const [i, e] of list.entries()) {
      const p = typeof e.path === 'string' && e.path ? e.path : top;
      if (!p) throw new Error(`Edit ${i + 1} has no path. Nothing was changed.`);
      const at = insideFolder(this.host.root, p);
      let f = files.get(at.abs);
      if (!f) {
        const before = await read(at.abs).catch(() => undefined);
        if (before === undefined) throw new Error(`Edit ${i + 1}: file not found: ${at.rel}. Nothing was changed.`);
        f = { ...at, before, after: before, created: false };
        files.set(at.abs, f);
      }
      try {
        f.after = applyEdit(f.after, e);
      } catch (err) {
        throw new Error(`Edit ${i + 1} (${at.rel}): ${err.message} Nothing was changed: no file was written.`);
      }
    }
    return [...files.values()];
  }

  async #edit(name, args) {
    const changes = await this.#plan(name, args);
    const outs = [];
    let any = false;
    for (const c of changes) {
      const hunks = diffHunks(c.before, c.after);
      const accepted = hunks.length ? await this.host.review(c.rel, c.abs, c.before, c.after, hunks, c.created) : new Set();
      const text = applyChosen(c.before, hunks, accepted);
      if (accepted.size) {
        await fsp.mkdir(path.dirname(c.abs), { recursive: true });
        if (text !== c.before || c.created) await fsp.writeFile(c.abs, text, 'utf8');
        any = true;
      }
      outs.push(reviewSummary(c.rel, hunks, accepted).output);
    }
    return { ok: any || changes.every((c) => c.before === c.after), output: outs.join('\n') };
  }

  async #shell(command, args, approved) {
    if (!command.trim()) throw new Error('No command.');
    const t = this.host.terminal;
    t.write(`\r\n\x1b[1m$ ${command}\x1b[0m\r\n`);
    if (!approved && !(await this.host.allowCommand(command))) {
      t.write('[declined in the editor: it did not run]\r\n');
      throw new Error('The owner declined this command in the editor. It did not run.');
    }
    const seconds = Math.min(1800, Math.max(1, Number(args.timeout_seconds) || 120));
    const started = Date.now();
    let out = '';
    const r = await this.host.run(command, this.host.root, seconds * 1000, (chunk) => {
      out = (out + chunk).slice(-60_000);
      t.write(chunk.replace(/\r?\n/g, '\r\n'));
    });
    const status = r.timedOut ? `timed out after ${seconds}s` : `exit code ${r.code ?? 'none'}`;
    t.write(`[${status}]\r\n`);
    return { ok: true, output: `[${status}, ${((Date.now() - started) / 1000).toFixed(1)}s, in the editor's folder]\n${out.trimEnd().slice(-30_000) || '(no output)'}` };
  }
}

module.exports = { PairSession, insideFolder, applyEdit, numbered, EDITOR_SECRET };
