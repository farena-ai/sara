// T212 group A item C15: the hunks of one of her edits, for accept and reject per hunk in the editor.
// Plain JavaScript, no packages (the add-on has no build step); test/t212a-vscode-pair.test.ts runs it.
// A line diff (longest common subsequence, with the common start and end trimmed first so big files
// with small edits stay fast), grouped into hunks; `applyChosen` builds the file from the original
// with only the accepted hunks.
'use strict';

/** Splits text into lines, remembering the line ending (CRLF files stay CRLF). */
function splitLines(text) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  return { lines, eol };
}

/**
 * The hunks that turn `before` into `after`. Each: { index, oldStart, oldLines, newStart, newLines,
 * removed: [], added: [] } with 0-based starts in the old and the new text.
 */
function diffHunks(before, after) {
  const a = splitLines(before).lines;
  const b = splitLines(after).lines;
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  // LCS table on the middle (capped: a huge middle becomes one hunk).
  const ops = [];
  if (A.length * B.length > 4_000_000) {
    for (const l of A) ops.push({ op: '-', line: l });
    for (const l of B) ops.push({ op: '+', line: l });
  } else {
    const n = A.length;
    const m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) {
        ops.push({ op: '=', line: A[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push({ op: '-', line: A[i++] });
      else ops.push({ op: '+', line: B[j++] });
    }
    while (i < n) ops.push({ op: '-', line: A[i++] });
    while (j < m) ops.push({ op: '+', line: B[j++] });
  }
  const hunks = [];
  let oi = pre;
  let ni = pre;
  let cur = null;
  for (const o of ops) {
    if (o.op === '=') {
      if (cur) {
        hunks.push(cur);
        cur = null;
      }
      oi++;
      ni++;
      continue;
    }
    if (!cur) cur = { index: hunks.length, oldStart: oi, oldLines: 0, newStart: ni, newLines: 0, removed: [], added: [] };
    if (o.op === '-') {
      cur.removed.push(o.line);
      cur.oldLines++;
      oi++;
    } else {
      cur.added.push(o.line);
      cur.newLines++;
      ni++;
    }
  }
  if (cur) hunks.push(cur);
  return hunks;
}

/** The file with only the accepted hunks applied (accepted: a Set or array of hunk indexes). */
function applyChosen(before, hunks, accepted) {
  const ok = accepted instanceof Set ? accepted : new Set(accepted);
  const { lines, eol } = splitLines(before);
  const out = [];
  let at = 0;
  for (const h of hunks) {
    while (at < h.oldStart) out.push(lines[at++]);
    if (ok.has(h.index)) out.push(...h.added);
    else out.push(...h.removed);
    at = h.oldStart + h.oldLines;
  }
  while (at < lines.length) out.push(lines[at++]);
  // A text that ends with a newline has an empty last line, so joining keeps the ending as it was.
  return out.join(eol);
}

/** Where each hunk sits in the NEW text (0-based start line, length), for decorations and CodeLens. */
function newRanges(hunks) {
  return hunks.map((h) => ({ index: h.index, start: h.newStart, lines: h.newLines, removed: h.removed.length }));
}

/** Her answer after the owner's review: what was taken and what was not. */
function reviewSummary(rel, hunks, accepted) {
  const ok = accepted instanceof Set ? accepted : new Set(accepted);
  const took = hunks.filter((h) => ok.has(h.index));
  const left = hunks.filter((h) => !ok.has(h.index));
  if (!hunks.length) return { ok: true, output: `No change to ${rel}.` };
  if (!took.length) return { ok: false, output: `The owner rejected every change to ${rel} in the editor, so the file is unchanged.` };
  const where = (h) => `lines ${h.oldStart + 1}-${h.oldStart + Math.max(1, h.oldLines)}`;
  return { ok: true, output: left.length ? `Applied ${took.length} of ${hunks.length} changes to ${rel}. The owner rejected: ${left.map((h) => `change ${h.index + 1} (${where(h)})`).join(', ')}.` : `Applied all ${hunks.length} change${hunks.length === 1 ? '' : 's'} to ${rel} (the owner accepted them in the editor).` };
}

module.exports = { splitLines, diffHunks, applyChosen, newRanges, reviewSummary };
