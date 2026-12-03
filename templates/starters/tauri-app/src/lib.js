// The page's logic: plain functions, tested with `node --test`.

/** A name as the app shows it (trimmed, at most 40 characters, "friend" when empty). */
export function cleanName(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return s || 'friend';
}
