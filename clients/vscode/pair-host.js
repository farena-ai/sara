// T212 group A item C15: the VS Code side of pair mode (pair.js does the work, this file is the
// `host` it is given). Plain JavaScript, no packages.
// - HunkReview: her change is put into the open file (not saved), each hunk is highlighted, and a
//   CodeLens above it offers Accept and Reject (plus Accept all and Reject all at the top). When every
//   hunk is decided the file goes back to what is on disk and pair.js writes only the accepted hunks.
// - CommandsTerminal: a read-only terminal "Her commands" that shows each command she runs and its
//   output; typing in it does nothing.
// - runCommand: runs one command in the folder with a time limit (the process tree is stopped when
//   the time is up).
'use strict';
const vscode = require('vscode');
const cp = require('child_process');
const { newRanges } = require('./hunks.js');

class CommandsTerminal {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.terminal = undefined;
    this.opened = false;
    this.pending = [];
  }

  /** Shows the terminal (made on first use). */
  show(preserveFocus = true) {
    if (!this.terminal || this.terminal.exitStatus) {
      this.opened = false;
      const pty = {
        onDidWrite: this.emitter.event,
        open: () => {
          this.opened = true;
          this.emitter.fire('\x1b[2mHer commands in this folder show here. This terminal is read only.\x1b[0m\r\n');
          for (const t of this.pending.splice(0)) this.emitter.fire(t);
        },
        close: () => {
          this.terminal = undefined;
          this.opened = false;
        },
        handleInput: () => undefined,
      };
      this.terminal = vscode.window.createTerminal({ name: 'Her commands', pty });
    }
    this.terminal.show(preserveFocus);
  }

  write(text) {
    if (!this.terminal) this.show(true);
    if (this.opened) this.emitter.fire(text);
    else this.pending.push(text);
  }

  dispose() {
    if (this.terminal) this.terminal.dispose();
    this.emitter.dispose();
  }
}

/** Runs a command in `cwd`; resolves { code, timedOut }. */
function runCommand(command, cwd, timeoutMs, onOutput) {
  return new Promise((resolve) => {
    const child = cp.spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let timedOut = false;
    const stop = () => {
      if (child.exitCode !== null || child.pid === undefined) return;
      try {
        if (process.platform === 'win32') cp.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    child.stdout.on('data', (b) => onOutput(b.toString('utf8')));
    child.stderr.on('data', (b) => onOutput(b.toString('utf8')));
    child.on('error', (err) => onOutput(`${err.message}\n`));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut });
    });
  });
}

/** The per-hunk review of her edits in the editor. */
class HunkReview {
  constructor() {
    this.reviews = new Map(); // uri string -> { uri, hunks, decided: Map<index, bool>, resolve, before }
    this.changed = new vscode.EventEmitter();
    this.onDidChangeCodeLenses = this.changed.event;
    this.added = vscode.window.createTextEditorDecorationType({ backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'), isWholeLine: true, overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.addedForeground'), overviewRulerLane: vscode.OverviewRulerLane.Left });
    this.removed = vscode.window.createTextEditorDecorationType({ isWholeLine: true, borderWidth: '1px 0 0 0', borderStyle: 'dashed', borderColor: new vscode.ThemeColor('editorOverviewRuler.deletedForeground') });
  }

  register(context) {
    context.subscriptions.push(
      vscode.languages.registerCodeLensProvider({ scheme: 'file' }, this),
      vscode.commands.registerCommand('sara.pairHunk', (key, index, ok) => this.decide(key, index, ok)),
      vscode.commands.registerCommand('sara.pairAll', (key, ok) => this.decideAll(key, ok)),
      vscode.window.onDidChangeVisibleTextEditors(() => this.paintAll()),
      this.added,
      this.removed,
    );
  }

  provideCodeLenses(doc) {
    const r = this.reviews.get(doc.uri.toString());
    if (!r) return [];
    const key = doc.uri.toString();
    const left = r.hunks.filter((h) => !r.decided.has(h.index)).length;
    const top = new vscode.Range(0, 0, 0, 0);
    const lenses = [
      new vscode.CodeLens(top, { title: `Her change: ${left} of ${r.hunks.length} left to decide`, command: '' }),
      new vscode.CodeLens(top, { title: 'Accept all', command: 'sara.pairAll', arguments: [key, true] }),
      new vscode.CodeLens(top, { title: 'Reject all', command: 'sara.pairAll', arguments: [key, false] }),
    ];
    for (const h of newRanges(r.hunks)) {
      const at = new vscode.Range(Math.min(h.start, doc.lineCount - 1), 0, Math.min(h.start, doc.lineCount - 1), 0);
      const d = r.decided.get(h.index);
      const what = `Change ${h.index + 1}: ${h.lines ? `+${h.lines}` : ''}${h.lines && h.removed ? ' ' : ''}${h.removed ? `-${h.removed}` : ''} lines`;
      if (d !== undefined) lenses.push(new vscode.CodeLens(at, { title: `${what}: ${d ? 'accepted' : 'rejected'}`, command: '' }));
      else lenses.push(new vscode.CodeLens(at, { title: `${what}  Accept`, command: 'sara.pairHunk', arguments: [key, h.index, true] }), new vscode.CodeLens(at, { title: 'Reject', command: 'sara.pairHunk', arguments: [key, h.index, false] }));
    }
    return lenses;
  }

  paint(editor) {
    const r = this.reviews.get(editor.document.uri.toString());
    if (!r) return;
    const add = [];
    const rem = [];
    for (const h of r.hunks) {
      if (r.decided.has(h.index)) continue;
      if (h.newLines) add.push({ range: new vscode.Range(h.newStart, 0, h.newStart + h.newLines - 1, 0), hoverMessage: h.removed.length ? new vscode.MarkdownString().appendText('Replaces:').appendCodeblock(h.removed.join('\n')) : undefined });
      else rem.push({ range: new vscode.Range(Math.min(h.newStart, editor.document.lineCount - 1), 0, Math.min(h.newStart, editor.document.lineCount - 1), 0), hoverMessage: new vscode.MarkdownString().appendText('Removes:').appendCodeblock(h.removed.join('\n')) });
    }
    editor.setDecorations(this.added, add);
    editor.setDecorations(this.removed, rem);
  }

  paintAll() {
    for (const e of vscode.window.visibleTextEditors) this.paint(e);
  }

  async setText(uri, text) {
    const doc = await vscode.workspace.openTextDocument(uri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), text);
    await vscode.workspace.applyEdit(edit);
    return doc;
  }

  /** Shows `after` in the file and resolves the accepted hunk indexes once all are decided. */
  async review(rel, abs, before, after, hunks, created) {
    if (created) {
      const yes = await vscode.window.showInformationMessage(`She wants to create ${rel} (${after.split('\n').length} lines).`, { modal: true, detail: after.slice(0, 1500) }, 'Create it');
      return new Set(yes === 'Create it' ? hunks.map((h) => h.index) : []);
    }
    const uri = vscode.Uri.file(abs);
    const key = uri.toString();
    const old = this.reviews.get(key);
    if (old) old.resolve(new Set());
    const doc = await vscode.workspace.openTextDocument(uri);
    if (doc.isDirty) {
      const go = await vscode.window.showWarningMessage(`${rel} has unsaved changes. Save them before she changes it?`, { modal: true }, 'Save and review');
      if (go !== 'Save and review') return new Set();
      await doc.save();
    }
    return new Promise((resolve) => {
      void (async () => {
        this.reviews.set(key, { uri, hunks, before, decided: new Map(), resolve });
        await this.setText(uri, after);
        const editor = await vscode.window.showTextDocument(uri, { preview: false, preserveFocus: false });
        editor.revealRange(new vscode.Range(hunks[0].newStart, 0, hunks[0].newStart, 0), vscode.TextEditorRevealType.InCenter);
        this.paint(editor);
        this.changed.fire();
      })().catch(() => resolve(new Set()));
    });
  }

  decide(key, index, ok) {
    const r = this.reviews.get(key);
    if (!r || r.decided.has(index)) return;
    r.decided.set(index, ok === true);
    this.paintAll();
    this.changed.fire();
    if (r.decided.size >= r.hunks.length) void this.finish(key);
  }

  decideAll(key, ok) {
    const r = this.reviews.get(key);
    if (!r) return;
    for (const h of r.hunks) if (!r.decided.has(h.index)) r.decided.set(h.index, ok === true);
    void this.finish(key);
  }

  /** Puts the file back as it is on disk (not dirty) and answers; pair.js then writes the result. */
  async finish(key) {
    const r = this.reviews.get(key);
    if (!r) return;
    this.reviews.delete(key);
    try {
      const doc = await this.setText(r.uri, r.before);
      await doc.save();
    } catch {
      // The file was closed or changed meanwhile: pair.js writes the decided result anyway.
    }
    this.paintAll();
    this.changed.fire();
    r.resolve(new Set([...r.decided].filter(([, ok]) => ok).map(([i]) => i)));
  }

  /** Stops every open review (a stopped turn, sign-out): nothing more is accepted. */
  cancelAll() {
    for (const key of [...this.reviews.keys()]) {
      const r = this.reviews.get(key);
      for (const h of r.hunks) if (!r.decided.has(h.index)) r.decided.set(h.index, false);
      void this.finish(key);
    }
  }
}

module.exports = { CommandsTerminal, HunkReview, runCommand };
