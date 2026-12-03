// T208 group B, item 15: the stack advisor card on the project home. It asks the constraints
// (platforms, offline, budget, skills, hosting), shows the three best stacks from a fixed table with why
// and the trade-offs (src/stack-advisor.ts; her words on top when her model answers), and saves the
// pick into the brief (stack). STACK_WORDS repeats the table's lines in t() for the app's language;
// test/t208b-stack.test.ts keeps them equal to the server's.
import { t } from './naming.js';
import { act, btn, card, el, muted, own, planApi, select } from './plan-ui.js';

/** Each stack's "good for" and "watch out" lines (src/stack-advisor.ts STACKS, same order). */
export const STACK_WORDS = () => ({
  'plain-web': [t('Small sites and pages; nothing to build or install.'), t('Gets hard to keep tidy as the app grows.')],
  'pwa': [t('One app for every device, installable, works offline, no store needed.'), t('Phones limit some features (background work, some sensors).')],
  'react-vite': [t('Rich web apps with many screens; huge ecosystem.'), t('Needs a build step and keeping packages up to date.')],
  'expo': [t('Real phone apps for iPhone and Android from one JavaScript code base.'), t('Store accounts cost money; iPhone builds need Apple signing.')],
  'flutter': [t('One code base for phones and desktops with the same look everywhere.'), t('Dart is a new language for most people; apps are larger.')],
  'swift-ios': [t('The most native iPhone app, every Apple feature first.'), t('iPhone only, and it needs a Mac to build.')],
  'kotlin-android': [t('The most native Android app.'), t('Android only.')],
  'tauri': [t('Small, fast desktop apps with a web interface.'), t('Native parts are written in Rust.')],
  'electron': [t('Desktop apps in JavaScript only; very well known.'), t('Large downloads and more memory use.')],
  'dotnet': [t('Native Windows apps and tools in C#.'), t('Windows only for the interface.')],
  'swiftui-mac': [t('The most native Mac app.'), t('Mac only.')],
  'node-cli': [t('Scripts and tools that run anywhere Node runs.'), t('People need Node installed to run it.')],
  'python-cli': [t('Scripts, data work and automation.'), t('People need Python installed to run it.')],
  'node-api': [t('A small service with its own database and no other servers.'), t('It needs a server that stays on.')],
  'python-api': [t('APIs with automatic documentation; great for data.'), t('It needs a server that stays on.')],
  'web-extension': [t('Changes or adds to web pages in Chrome, Edge and Firefox.'), t('Store review checks every permission.')],
  'doc-word': [t('Reports, proposals and letters people can edit and comment on.'), t('Layout can shift between Word versions.')],
  'doc-markdown': [t('Plain text that becomes Word, PDF or a web page.'), t('Less control over the final layout.')],
  'doc-latex': [t('Papers with maths and references, printed beautifully.'), t('Hard to learn; editing is slower.')],
  'doc-sheet': [t('Budgets, forecasts and numbers that update themselves.'), t('Formulas break quietly when rows move.')],
  'doc-slides': [t('Talks and pitches.'), t('Slides alone rarely carry the whole story.')],
});

/** Stack names that are words, not product names. */
const NAME_WORDS = () => ({
  'plain-web': t('HTML, CSS and JavaScript'),
  'pwa': t('Progressive web app (PWA)'),
  'swift-ios': t('Swift and SwiftUI for iPhone'),
  'kotlin-android': t('Kotlin for Android'),
  'swiftui-mac': t('SwiftUI for Mac'),
  'node-cli': t('Node command-line tool'),
  'python-cli': t('Python command-line tool'),
  'node-api': t('Node API with SQLite'),
  'python-api': t('Python API with FastAPI'),
  'web-extension': t('Browser extension (Manifest V3)'),
  'doc-word': t('Word document'),
  'doc-markdown': t('Markdown with Pandoc'),
  'doc-sheet': t('Spreadsheet model'),
  'doc-slides': t('Slides'),
});

const PLATFORM_WORDS = () => ({ web: t('Web browser'), ios: t('iPhone'), android: 'Android', windows: 'Windows', mac: 'Mac', linux: 'Linux', browser: t('Browser extension'), terminal: t('Terminal'), server: t('Server'), print: t('Print or file') });
const SKILL_WORDS = () => ({ js: 'JavaScript', python: 'Python', csharp: 'C#', swift: 'Swift', kotlin: 'Kotlin', dart: 'Dart', rust: 'Rust', none: t('No coding') });

export function reasonWords(r) {
  const sk = SKILL_WORDS();
  switch (r.code) {
    case 'covers': return t('covers {n} of the {all} platforms', { n: r.n, all: r.of });
    case 'kind': return t('made for this kind of project');
    case 'offline': return t('works fully offline');
    case 'online': return t('needs the network');
    case 'skill': return t('uses {list}, which you know', { list: r.skills.map((x) => sk[x]).join(', ') });
    case 'newSkill': return t('means learning {list}', { list: r.skills.map((x) => sk[x]).join(', ') });
    case 'easy': return t('easy to start without coding');
    case 'fees': return t('publishing needs paid store accounts');
    case 'hosting': return t('fits where it will run');
    case 'server': return t('needs a server of its own');
    case 'starter': return t('has a tested starter here');
    default: return '';
  }
}

function chips(name, all, words, chosen) {
  const box = el('div', 'pl-chips');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', name);
  for (const v of all) {
    const l = el('label', 'chip pl-chip');
    const c = Object.assign(el('input'), { type: 'checkbox', value: v, checked: chosen.includes(v) });
    l.append(c, ` ${words[v] ?? v}`);
    box.append(l);
  }
  return { box, value: () => [...box.querySelectorAll('input:checked')].map((x) => x.value) };
}

export async function renderStackAdvisor(slot, s, reload) {
  const id = s.project.id;
  const [{ needs, current }, table] = await Promise.all([planApi(`/project-plan/${id}/stack`), planApi('/project-plan/stacks')]);
  const { box, body } = card(t('Stack advisor'), t('Pick what it must run on and what you have, and see the three best ways to build it with the reasons and the trade-offs. The ranking is a fixed table; she may add a few words. Your pick goes into the brief.'));
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  if (current?.choice) {
    const cur = el('p', 'small');
    cur.append(el('span', 'muted', `${t('Chosen')}: `), own(el('strong', '', current.choice)));
    body.append(cur);
  }
  const plat = chips(t('Runs on'), table.platforms, PLATFORM_WORDS(), needs.platforms);
  const skills = chips(t('Skills at hand'), table.skills, SKILL_WORDS(), needs.skills);
  const offline = Object.assign(el('input'), { type: 'checkbox', checked: needs.offline });
  const off = el('label', 'small', '');
  off.append(offline, ` ${t('Must work offline')}`);
  const budget = select([['free', t('No money')], ['some', t('Some money (store fees)')]], needs.budget, t('Budget'));
  const hosting = select([['none', t('Nowhere (it runs on the device)')], ['static', t('A simple web host')], ['own', t('A server of my own')], ['store', t('App or extension stores')]], needs.hosting, t('Where it runs'));
  const field = (label, n) => {
    const l = el('label', 'small pl-field', `${label} `);
    l.append(n);
    return l;
  };
  const out = el('div', 'pl-picks');
  const want = () => ({ platforms: plat.value(), skills: skills.value(), offline: offline.checked, budget: budget.value, hosting: hosting.value });
  body.append(el('p', 'small', t('Runs on')), plat.box, el('p', 'small', t('Skills at hand')), skills.box, off, field(t('Budget'), budget), field(t('Where it runs'), hosting), btn(t('Recommend'), '', async () => {
    const r = await act(say, () => planApi(`/project-plan/${id}/stack`, { method: 'POST', body: { needs: want() } }));
    if (!r) return;
    const good = STACK_WORDS();
    const names = NAME_WORDS();
    out.replaceChildren(...(r.words ? [own(el('p', 'small pl-words', r.words))] : []), ...r.picks.map((p, i) => {
      const c = el('div', 'pp-item pl-pick');
      c.append(el('strong', '', `${i + 1}. ${names[p.id] ?? p.name}`), el('p', 'small muted', p.reasons.map(reasonWords).filter(Boolean).join(' · ')));
      const [g, w] = good[p.id] ?? [p.good, p.watch];
      c.append(el('p', 'small', `${t('Good for')}: ${g}`), el('p', 'small', `${t('Watch out')}: ${w}`));
      c.append(btn(t('Pick this'), 'ghost small', async () => {
        if (await act(say, () => planApi(`/project-plan/${id}/stack`, { method: 'PUT', body: { id: p.id, needs: r.needs, ...(r.words && i === 0 ? { words: r.words } : {}) } }))) reload();
      }));
      return c;
    }));
  }), out, say);
  if (!table.stacks.length) body.append(muted(t('Nothing to recommend.')));
  slot.replaceChildren(box);
}
