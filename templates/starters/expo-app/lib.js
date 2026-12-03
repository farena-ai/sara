// The app's logic: plain functions (no React Native), so `node --test` checks them without installing.

/** Adds an item (trimmed, not empty, at most 200 characters). Returns a new list. */
export function addItem(list, text, now = Date.now()) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!t) return list;
  return [...list, { key: `${now.toString(36)}-${list.length}`, text: t, done: false }];
}

export function toggleItem(list, key) {
  return list.map((it) => (it.key === key ? { ...it, done: !it.done } : it));
}

/** Open items first, then done ones, each in the order they were added. */
export function ordered(list) {
  return [...list.filter((it) => !it.done), ...list.filter((it) => it.done)];
}

export const countLine = (list) => `${list.filter((it) => !it.done).length} left`;
