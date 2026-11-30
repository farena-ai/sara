// T176 (C34): the approval card's npm section ("Install it for me" for a missing package): the exact
// command, the package, its version and publisher, where it goes, where the name came from, and a
// plain line when the name only looks like a known package. Every value goes in as text.
import { t } from './naming.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null && text !== '') e.textContent = text;
  return e;
};

/** The card's question, e.g. "Install express 4.21.2 from npm?". */
export function npmQuestion(d) {
  return t('Install {name} {version} from npm?', { name: d.name, version: d.version });
}

/** The approval card's section. */
export function npmApproval(d) {
  const box = el('div', 'gm-approval npm-approval');
  const cmd = el('p', 'gm-query');
  cmd.append(el('span', 'gm-k', t('Command')), el('code', 'gm-q', d.command));
  cmd.lastChild.dataset.raw = '';
  box.append(cmd);
  const line = (text) => {
    const p = el('p', 'gm-line', text);
    p.dataset.raw = '';
    box.append(p);
  };
  line(d.publisher ? t('Published by {publisher}', { publisher: d.publisher }) : t('npm names no publisher for this version.'));
  line(d.where === 'tools' ? t('Into the folder of the tool server “{server}” only, not for the whole computer.', { server: d.server ?? '' }) : d.folder === '.' ? t('Into this project only, not for the whole computer.') : t('Into the project folder {folder} only, not for the whole computer.', { folder: d.folder }));
  const notes = el('ul', 'gm-notes');
  const from = {
    store: () => t('The name and version are the ones its Store recipe names.'),
    settings: () => t('The name and version are the ones the tool server is set up with.'),
    'package.json': () => t('The name is the one in package.json.'),
    request: () => (d.adds ? t('Not in package.json yet: it is added there.') : ''),
  }[d.source]?.();
  if (from) notes.append(el('li', '', from));
  if (d.lookAlike) notes.append(el('li', 'npm-alike', t('The name looks like “{known}”, a different, well-known package. Check it is the one you mean.', { known: d.lookAlike })));
  if (d.deprecated) notes.append(el('li', '', t('npm marks this version as old: {note}', { note: d.deprecated })));
  if (notes.childElementCount) box.append(notes);
  return box;
}
