// T212 D (docs/IMAGE_STUDIO.md): a project's brand kit (I5) and its game and app assets (I6), on the
// project's Ship tab (web/project-home.js mounts it in #phm-studio-ship).
//   Brand kit   name, tagline, voice, logos from the Library, colours and fonts (the project's design
//               system, one source for both), and where it is used: pictures, slides, sites. Write the
//               brand files into the project (brand/, design tokens).
//   Assets      icons in every size (Android, iOS, web, Windows, macOS), splash screens, store
//               screenshots and sprite sheets, made on the server (CPU, time-limited), into the project.
// The owner's only: a member or the demo gets nothing drawn.
import { t } from './naming.js';
import { btn, el, libraryPictures, picker, picUrl } from './studio.js';

const COLOURS = ['primary', 'secondary', 'accent', 'background', 'text'];
const COLOUR_NAME = () => ({ primary: t('Main colour'), secondary: t('Second colour'), accent: t('Accent'), background: t('Background'), text: t('Text') });
const ROLE = () => ({ main: t('Main logo'), mark: t('Small mark (square)'), light: t('For light backgrounds'), dark: t('For dark backgrounds') });
const SET = () => ({ android: 'Android', ios: 'iOS', web: t('Web (favicon, app icons)'), windows: 'Windows', macos: 'macOS' });

/** A labelled row with its ? tip. */
function row(label, tip, control) {
  const l = el('label', 'is-row');
  const span = el('span', '', label);
  const tb = el('button', 'tip', '?');
  tb.type = 'button';
  tb.dataset.tip = tip;
  span.append(' ', tb);
  l.append(span, ' ', control);
  return l;
}
function input(value, attrs = {}) {
  const i = el('input');
  Object.assign(i, attrs);
  i.value = value ?? '';
  return i;
}
function check(label, on, tip) {
  const l = el('label', 'is-check small');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = Boolean(on);
  l.append(c, ` ${label}`);
  if (tip) {
    const tb = el('button', 'tip', '?');
    tb.type = 'button';
    tb.dataset.tip = tip;
    l.append(' ', tb);
  }
  return { l, c };
}
function select(list, value) {
  const s = el('select');
  for (const [v, label] of list) {
    const o = el('option', '', label);
    o.value = String(v);
    s.append(o);
  }
  s.value = String(value ?? '');
  return s;
}

export async function mountStudioShip(box, p, api) {
  if (!box) return;
  let a;
  try {
    a = await api(`/studio/assets/${p.id}`);
  } catch {
    box.replaceChildren();
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const pics = await libraryPictures(api);
  const status = el('p', 'muted small', '');
  status.setAttribute('role', 'status');
  const say = (text, bad = false) => {
    status.textContent = text ?? '';
    status.classList.toggle('error', Boolean(bad));
  };
  const picList = [['', t('Pick a picture')], ...pics.map((x) => [x.id, `#${x.id} ${x.name}`])];

  // ---------------- the brand kit
  const brandCard = el('section', 'phm-card is-ship');
  const drawBrand = (b) => {
    brandCard.replaceChildren();
    const h = el('h3', '', t('Brand kit'));
    const tb = el('button', 'tip', '?');
    tb.type = 'button';
    tb.dataset.tip = t('Logos, colours, fonts and voice for this project. Pictures, slides and the website she makes for it follow the kit where you turn it on. Colours and fonts are the same as the design system on the Build tab.');
    h.append(' ', tb);
    brandCard.append(h);
    const name = input(b.name, { maxLength: 80 });
    const tagline = input(b.tagline, { maxLength: 160 });
    const voice = input(b.voice, { maxLength: 200, placeholder: t('warm, plain, a little playful') });
    const words = el('div', 'is-form');
    words.append(row(t('Name'), t("The brand's name as it is written."), name));
    words.append(row(t('Tagline'), t('One short line under the name, on covers and the website.'), tagline));
    words.append(row(t('Voice'), t('How it speaks, in a few words. She writes slides and site text in this voice.'), voice));
    brandCard.append(words);
    const colours = {};
    const cbox = el('div', 'is-colours');
    for (const k of COLOURS) {
      const c = input(b.colors[k], { type: 'color' });
      colours[k] = c;
      cbox.append(row(COLOUR_NAME()[k], t('A brand colour. It changes the design system too, so the app and the website match.'), c));
    }
    brandCard.append(cbox);
    const heading = input(b.fonts.heading, { maxLength: 120 });
    const body = input(b.fonts.body, { maxLength: 120 });
    const looks = el('div', 'is-form');
    looks.append(row(t('Heading font'), t('The font for titles, as CSS names it, for example Inter, sans-serif.'), heading));
    looks.append(row(t('Text font'), t('The font for body text, as CSS names it.'), body));
    brandCard.append(looks);
    const logoBox = el('div', 'is-form');
    brandCard.append(logoBox);
    const logos = {};
    for (const role of ['main', 'mark', 'light', 'dark']) {
      const s = select(picList, b.logos.find((l) => l.role === role)?.libraryId ?? '');
      logos[role] = s;
      logoBox.append(row(ROLE()[role], t('A PNG or JPEG from the Library. The main logo goes on slide covers; the small mark makes the app icons.'), s));
    }
    const prev = el('div', 'is-row-pics');
    for (const l of b.logos) {
      const img = el('img', 'is-thumb');
      img.src = picUrl(l.libraryId);
      img.alt = ROLE()[l.role];
      prev.append(img);
    }
    if (prev.childElementCount) brandCard.append(prev);
    const useImages = check(t('Pictures'), b.use.images, t('Pictures she makes for this project get the brand colours and feel in their words.'));
    const useSlides = check(t('Slides'), b.use.slides, t('Slides she makes in a chat of this project use the colours, fonts and main logo.'));
    const useSites = check(t('Website'), b.use.sites, t('Websites and pages she builds for this project use the kit.'));
    const uses = el('div', 'cr-acts');
    uses.append(el('span', 'small', t('Use it for:')), useImages.l, useSlides.l, useSites.l);
    brandCard.append(uses);
    const acts = el('div', 'cr-acts');
    acts.append(btn(t('Save the kit'), 'small', async () => {
      const logoList = Object.entries(logos).filter(([, s]) => s.value).map(([role, s]) => ({ role, libraryId: Number(s.value) }));
      const r = await api(`/studio/brand/${p.id}`, { method: 'PUT', body: { name: name.value, tagline: tagline.value, voice: voice.value, logos: logoList, colors: Object.fromEntries(COLOURS.map((k) => [k, colours[k].value])), fonts: { heading: heading.value, body: body.value }, use: { images: useImages.c.checked, slides: useSlides.c.checked, sites: useSites.c.checked } } }).catch((err) => (say(err.message, true), null));
      if (!r) return;
      a.brand = r.brand;
      drawBrand(r.brand);
      drawAssets();
      say(t('Saved the brand kit.'));
    }));
    acts.append(btn(t('Write the brand files'), 'ghost small', async () => {
      const r = await api(`/studio/brand/${p.id}/write`, { method: 'POST', body: {} }).catch((err) => (say(err.message, true), null));
      if (r) say(t('Wrote {n} files into the project (brand/ and the design tokens).', { n: r.files.length }));
    }));
    brandCard.append(acts);
  };

  // ---------------- game and app assets
  const assetCard = el('section', 'phm-card is-ship');
  const drawAssets = () => {
    assetCard.replaceChildren();
    const h = el('h3', '', t('Icons, splash screens and sprites'));
    const tb = el('button', 'tip', '?');
    tb.type = 'button';
    tb.dataset.tip = t('Made on this server from your pictures, in every size the stores and platforms ask for, and saved into the project. A big job stops after a minute.');
    h.append(' ', tb);
    assetCard.append(h);
    if (!a.workspace) assetCard.append(el('p', 'muted small', t('This project has no code folder, so the files are kept with the project and can be downloaded below.')));
    const mark = a.brand.logos.find((l) => l.role === 'mark') ?? a.brand.logos.find((l) => l.role === 'main');
    const source = select(picList, mark?.libraryId ?? '');
    assetCard.append(row(t('From picture'), t('The picture the icons and splash screens are made from. A square one works best; the brand background fills the rest.'), source));
    const sets = {};
    const setBox = el('div', 'cr-acts');
    for (const s of a.iconSets) {
      const c = check(SET()[s] ?? s, true);
      sets[s] = c.c;
      setBox.append(c.l);
    }
    assetCard.append(setBox);
    const pickedSource = () => Number(source.value) || 0;
    const ran = (r) => {
      a.runs = r.runs;
      drawRuns();
      say(r.run.files.length === 1 ? t('Made 1 file.') : t('Made {n} files.', { n: r.run.files.length }));
    };
    const acts = el('div', 'cr-acts');
    acts.append(btn(t('Make the icons'), 'small', async () => {
      if (!pickedSource()) return say(t('Pick a picture first.'), true);
      say(t('Working…'));
      const r = await api(`/studio/assets/${p.id}/icons`, { method: 'POST', body: { libraryId: pickedSource(), sets: Object.keys(sets).filter((k) => sets[k].checked) } }).catch((err) => (say(err.message, true), null));
      if (r) ran(r);
    }));
    acts.append(btn(t('Make splash screens'), 'ghost small', async () => {
      if (!pickedSource()) return say(t('Pick a picture first.'), true);
      say(t('Working…'));
      const r = await api(`/studio/assets/${p.id}/splash`, { method: 'POST', body: { libraryId: pickedSource() } }).catch((err) => (say(err.message, true), null));
      if (r) ran(r);
    }));
    assetCard.append(acts);

    const many = [];
    assetCard.append(el('h4', '', t('Store screenshots and sprite sheets')));
    assetCard.append(el('p', 'muted small', t('Pick screenshots of the app for the stores, or the frames of a sprite, in order.')));
    const grid = el('div', 'is-pick');
    picker(grid, pics, many, { max: 64 });
    assetCard.append(grid);
    const sheetName = input('', { maxLength: 40, placeholder: 'hero-walk' });
    const cell = input('', { type: 'number', min: 16, max: 512, placeholder: t('Auto') });
    const cols = input('', { type: 'number', min: 1, max: 64, placeholder: t('Auto') });
    assetCard.append(row(t('Sprite name'), t('The sheet is saved as assets/sprites/<name>.png with a .json that says where each frame is.'), sheetName));
    const adv = el('div', '');
    adv.dataset.expert = '';
    adv.append(row(t('Frame size'), t('Each frame is fitted into a square this many pixels wide (16 to 512). Empty: 128.'), cell), row(t('Columns'), t('Frames per row. Empty: about square.'), cols));
    assetCard.append(adv);
    const acts2 = el('div', 'cr-acts');
    acts2.append(btn(t('Make store screenshots'), 'ghost small', async () => {
      if (!many.length) return say(t('Pick a picture first.'), true);
      say(t('Working…'));
      const r = await api(`/studio/assets/${p.id}/screenshots`, { method: 'POST', body: { libraryIds: many } }).catch((err) => (say(err.message, true), null));
      if (r) ran(r);
    }));
    acts2.append(btn(t('Make a sprite sheet'), 'ghost small', async () => {
      if (!many.length) return say(t('Pick a picture first.'), true);
      say(t('Working…'));
      const r = await api(`/studio/assets/${p.id}/sprites`, { method: 'POST', body: { libraryIds: many, name: sheetName.value, cell: Number(cell.value) || undefined, columns: Number(cols.value) || undefined } }).catch((err) => (say(err.message, true), null));
      if (r) ran(r);
    }));
    assetCard.append(acts2, runs);
    drawRuns();
  };
  const KIND = () => ({ icons: t('Icons'), splash: t('Splash screens'), screenshots: t('Store screenshots'), sprites: t('Sprite sheet') });
  const runs = el('div', 'is-runs');
  const drawRuns = () => {
    runs.replaceChildren();
    for (const r of a.runs.slice(0, 6)) {
      const d = el('details', 'is-run');
      const sum = el('summary', 'small', `${KIND()[r.kind] ?? r.kind} · ${r.files.length === 1 ? t('1 file') : t('{n} files', { n: r.files.length })} · ${new Date(r.at).toLocaleString()}`);
      d.append(sum);
      const pics = el('div', 'is-row-pics');
      const list = el('ul', 'small is-files');
      for (const f of r.files) {
        const url = `/api/studio/assets/${p.id}/file?path=${encodeURIComponent(f)}`;
        if (/\.png$/i.test(f) && pics.childElementCount < 8) {
          const img = el('img', 'is-thumb');
          img.src = url;
          img.alt = f;
          img.loading = 'lazy';
          pics.append(img);
        }
        const li = el('li');
        const link = el('a', '', f);
        link.href = url;
        link.setAttribute('download', f.split('/').pop());
        link.dataset.raw = '';
        li.append(link);
        list.append(li);
      }
      d.append(pics, list);
      runs.append(d);
    }
  };
  drawBrand(a.brand);
  drawAssets();
  box.replaceChildren(brandCard, assetCard, status);
}
