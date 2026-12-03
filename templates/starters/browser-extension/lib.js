// The extension's logic: plain functions, tested with `node --test`.

export function countWords(text) {
  const s = String(text ?? '').trim();
  return s ? s.split(/\s+/).length : 0;
}

/** About how long the page takes to read (200 words a minute, at least 1 when there are words). */
export const readingMinutes = (words) => (words ? Math.max(1, Math.round(words / 200)) : 0);

export const resultLine = (words) => `${words} words, about ${readingMinutes(words)} min to read`;
