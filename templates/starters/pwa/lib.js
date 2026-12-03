// The list logic: pure functions on a plain array, so they can be tested without a browser.

/** Adds an item (trimmed, not empty, at most 200 characters). Returns a new list. */
export function addItem(list, text, now = Date.now()) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!t) return list;
  return [...list, { id: `${now.toString(36)}-${list.length}`, text: t, done: false }];
}

/** Ticks an item on or off. */
export function toggleItem(list, id) {
  return list.map((it) => (it.id === id ? { ...it, done: !it.done } : it));
}

export function removeItem(list, id) {
  return list.filter((it) => it.id !== id);
}

/** Reads a saved list (bad or missing data reads as empty). */
export function parseList(raw) {
  try {
    const v = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((it) => it && typeof it.text === 'string' && typeof it.id === 'string').map((it) => ({ id: it.id, text: it.text, done: it.done === true })) : [];
  } catch {
    return [];
  }
}

export const summary = (list) => `${list.filter((it) => !it.done).length} to do, ${list.filter((it) => it.done).length} done`;
