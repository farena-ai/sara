// T209 F (docs/design/T209_POLISH.md): the Library window holds many parts (the shelf, a document,
// Study, Scan pages, Journal, My apps, Records, Meetings, Research…). Each opener used to hide its own
// hand-written list of the others, so opening Study after the Journal showed both. One place now
// decides: the part asked for shows, every other top-level part of the window hides.

/** Shows one top-level part of the Library window (`lib-…`) and hides the rest; returns it. */
export function showLibSection(id, root = document) {
  const lib = root.querySelector('#library');
  if (!lib) return null;
  let shown = null;
  for (const part of lib.querySelectorAll(':scope > form > section[id^="lib-"]')) {
    part.hidden = part.id !== id;
    if (part.id === id) shown = part;
  }
  return shown;
}
