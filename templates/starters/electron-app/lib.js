// Logic shared by the app: plain functions, tested with `node --test`.

/** Words, characters and lines of a text. */
function wordCount(text) {
  const s = String(text ?? '');
  const words = s.trim() ? s.trim().split(/\s+/).length : 0;
  return { words, chars: s.length, lines: s ? s.split(/\r?\n/).length : 0 };
}

module.exports = { wordCount };
