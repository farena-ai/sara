// A1 (docs/ops/A1_AVATAR_DESIGN.md): Settings → Appearance → Her picture, the two extra rows. "A 3D
// model (.vrm)": choose a file (checked, kept in this browser), see its name, author and licence,
// remove it. "Your picture": Fit the face, three dots (eyes, mouth) dragged onto the picture so it can
// blink and glance (sara.faceFit, this device; a new upload clears it). T152: the fit also sets the
// mouth box (its size from the face's proportions, adjustable; the browser's own face finder places the
// dots first where it exists), and "Talking mouth" (sara.photoMouth, off by default) lets the mouth move
// a little while she speaks. All on this device: the picture is never sent anywhere for this.
import { DEFAULT_FIT, fitFromFaces, fitRegions, mouthScale, VRM_MAX_BYTES } from './avatar-rig.js';
import './companion-keys.js';

const $ = (s) => document.querySelector(s);
const FIT_KEY = 'sara.faceFit';
const TALK_KEY = 'sara.photoMouth';
// T62: the fit and the 3D model's flag are kept per companion (web/companion-keys.js).
const look = globalThis.saraKeys;

/** The saved dots for your picture, or null. */
export function readFaceFit() {
  try {
    const v = JSON.parse(look.get(FIT_KEY) ?? 'null');
    return fitRegions(v) ? v : null;
  } catch {
    return null;
  }
}
export const clearFaceFit = () => look.del(FIT_KEY);

export function initAvatarSettings({ t, refresh, reloadVrm, ownPicture }) {
  const sel = $('#ap-herpic');
  const vrmRow = $('#ap-vrm-row');
  const fitRow = $('#ap-fit-row');
  const note = $('#ap-vrm-note');
  const talk = $('#ap-talk');
  const reasons = {
    big: () => t('This model is too big (limit {n} MB).', { n: Math.round(VRM_MAX_BYTES / 1048576) }),
    type: () => t('This is not a VRM model (.vrm).'),
    broken: () => t('The file is broken or incomplete.'),
    external: () => t('It links to files outside the model; only self-contained .vrm files work.'),
  };
  const describe = (meta) => {
    if (!meta) return '';
    const who = [meta.name || t('A 3D model'), meta.author ? t('by {author}', { author: meta.author }) : ''].filter(Boolean).join(' ');
    return meta.licence ? `${who} · ${t('License: {license}', { license: meta.licence })}` : who;
  };
  async function showStored() {
    if (!note) return;
    const has = look.get('sara.vrm') === '1';
    $('#ap-vrm-remove').hidden = !has;
    if (!has) return void (note.textContent = t('No model yet. VRM 0.x and 1.0 files up to {n} MB; it stays on this device.', { n: Math.round(VRM_MAX_BYTES / 1048576) }));
    const mod = await import('./avatar-vrm.js');
    const s = await mod.loadStoredVrm();
    note.textContent = s ? describe(s.meta) : '';
    note.dataset.raw = '';
  }
  function syncRows() {
    if (vrmRow) vrmRow.hidden = sel?.value !== 'vrm';
    if (fitRow) fitRow.hidden = sel?.value !== 'own' || !ownPicture();
    if (talk) talk.checked = look.get(TALK_KEY) === '1' && Boolean(readFaceFit());
    if (sel?.value === 'vrm') void showStored();
  }
  $('#ap-vrm-file')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    note.textContent = t('Checking the model…');
    try {
      const mod = await import('./avatar-vrm.js');
      const r = await mod.storeVrm(f);
      if (!r.ok) return void (note.textContent = (reasons[r.code] ?? reasons.type)());
      look.set('sara.vrm', '1');
      await showStored();
      refresh();
      reloadVrm();
    } catch (err) {
      note.textContent = String(err?.message ?? err);
    }
  });
  $('#ap-vrm-remove')?.addEventListener('click', async () => {
    const mod = await import('./avatar-vrm.js');
    await mod.removeStoredVrm();
    look.del('sara.vrm');
    await showStored();
    refresh();
    reloadVrm();
  });
  document.addEventListener('sara-vrm', (e) => {
    if (note && e.detail && !e.detail.ok) note.textContent = t('The model could not be shown: {error}', { error: e.detail.error ?? '' });
  });
  const fitDone = () => {
    if (talk) talk.checked = look.get(TALK_KEY) === '1' && Boolean(readFaceFit());
    refresh();
  };
  $('#ap-fit-open')?.addEventListener('click', () => openFit({ t, src: ownPicture(), done: fitDone }));
  // T152: the talking mouth needs the mouth's place: without a fit yet, the fit opens first and saving it
  // turns the mouth on (cancelling leaves it off).
  talk?.addEventListener('change', () => {
    if (!talk.checked) {
      look.del(TALK_KEY);
      return void refresh();
    }
    if (readFaceFit()) {
      look.set(TALK_KEY, '1');
      return void refresh();
    }
    talk.checked = false;
    openFit({ t, src: ownPicture(), done: fitDone, saved: () => look.set(TALK_KEY, '1') });
  });
  return { syncRows };
}

/** The fit dialog: her picture with three dots to drag (keyboard: arrow keys move the focused dot). */
function openFit({ t, src, done, saved = null }) {
  if (!src) return;
  let dlg = $('#ap-fit');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'ap-fit';
    dlg.className = 'ap-fit';
    dlg.setAttribute('aria-labelledby', 'ap-fit-h');
    const h = document.createElement('h3');
    h.id = 'ap-fit-h';
    h.textContent = t('Fit the face');
    const p = document.createElement('p');
    p.className = 'small muted';
    p.textContent = t('Drag the three dots onto her eyes and the middle of her mouth. Then she can blink and glance in your picture.');
    const stage = document.createElement('div');
    stage.className = 'ap-fit-stage';
    const img = document.createElement('img');
    img.alt = '';
    // T152: the mouth box (what moves when her talking mouth is on).
    const box = document.createElement('span');
    box.className = 'ap-fit-box';
    stage.append(img, box);
    for (const [k, label] of [['le', t('Left eye')], ['re', t('Right eye')], ['mouth', t('Mouth')]]) {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = `ap-fit-dot ap-fit-${k}`;
      d.dataset.dot = k;
      d.setAttribute('aria-label', label);
      stage.append(d);
    }
    const size = document.createElement('label');
    size.className = 'small ap-fit-size';
    const range = document.createElement('input');
    range.type = 'range';
    range.id = 'ap-fit-ms';
    range.min = '60';
    range.max = '160';
    range.step = '5';
    size.append(t('Mouth size'), ' ', range);
    const msg = document.createElement('p');
    msg.className = 'small ap-fit-msg';
    msg.setAttribute('role', 'status');
    const acts = document.createElement('p');
    acts.className = 'ap-fit-acts';
    const mk = (id, text, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      if (cls) b.className = cls;
      b.textContent = text;
      return b;
    };
    acts.append(mk('ap-fit-save', t('Save')), ' ', mk('ap-fit-cancel', t('Cancel'), 'ghost'), ' ', mk('ap-fit-clear', t('Remove the fit'), 'linkish small'));
    dlg.append(h, p, stage, size, msg, acts);
    document.body.append(dlg);
  }
  const stage = dlg.querySelector('.ap-fit-stage');
  const img = stage.querySelector('img');
  // The stage takes the picture's own shape, so the dots are in the picture's coordinates.
  img.onload = () => (stage.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`);
  img.src = src;
  const had = readFaceFit();
  const pts = structuredClone(had ?? DEFAULT_FIT);
  pts.ms = mouthScale(pts.ms);
  const range = dlg.querySelector('#ap-fit-ms');
  range.value = String(Math.round(pts.ms * 100));
  range.oninput = () => {
    pts.ms = mouthScale(Number(range.value) / 100);
    place();
  };
  let hint = '';
  const place = () => {
    for (const d of stage.querySelectorAll('.ap-fit-dot')) {
      d.style.left = `${pts[d.dataset.dot].x}%`;
      d.style.top = `${pts[d.dataset.dot].y}%`;
    }
    const r = fitRegions(pts);
    const box = stage.querySelector('.ap-fit-box');
    box.hidden = !r;
    if (r) Object.assign(box.style, { left: `${r.mouth.x}%`, top: `${r.mouth.y}%`, width: `${r.mouth.rx * 2}%`, height: `${r.mouth.ry * 2}%` });
    dlg.querySelector('.ap-fit-msg').textContent = r ? hint : t('The eyes go side by side, the mouth below them.');
    dlg.querySelector('#ap-fit-save').disabled = !r;
  };
  place();
  // T152: a first fit: the browser's own face finder (on this device, where it exists) places the dots.
  if (!had && 'FaceDetector' in globalThis) {
    const find = async () => {
      try {
        const faces = await new globalThis.FaceDetector({ fastMode: true, maxDetectedFaces: 3 }).detect(img);
        const found = fitFromFaces(faces, img.naturalWidth, img.naturalHeight);
        if (!found || drag || !dlg.open) return;
        Object.assign(pts, found, { ms: pts.ms });
        hint = t('Placed by your browser. Move the dots if they are off.');
        place();
      } catch {
        // No face finder after all (or it refused this picture): the usual starting dots stay.
      }
    };
    if (img.complete && img.naturalWidth) void find();
    else img.addEventListener('load', () => void find(), { once: true });
  }
  let drag = null;
  stage.onpointerdown = (e) => {
    const d = e.target.closest('.ap-fit-dot');
    if (!d) return;
    drag = d.dataset.dot;
    hint = '';
    d.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  stage.onpointermove = (e) => {
    if (!drag) return;
    const r = stage.getBoundingClientRect();
    pts[drag] = { x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)), y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)) };
    place();
  };
  stage.onpointerup = () => (drag = null);
  stage.onkeydown = (e) => {
    const d = e.target.closest?.('.ap-fit-dot');
    const mv = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] }[e.key];
    if (!d || !mv) return;
    e.preventDefault();
    const p = pts[d.dataset.dot];
    pts[d.dataset.dot] = { x: Math.max(0, Math.min(100, p.x + mv[0] * (e.shiftKey ? 4 : 1))), y: Math.max(0, Math.min(100, p.y + mv[1] * (e.shiftKey ? 4 : 1))) };
    place();
  };
  dlg.querySelector('#ap-fit-save').onclick = () => {
    if (!fitRegions(pts)) return;
    look.set(FIT_KEY, JSON.stringify(pts));
    saved?.();
    dlg.close();
    done();
  };
  dlg.querySelector('#ap-fit-cancel').onclick = () => dlg.close();
  dlg.querySelector('#ap-fit-clear').onclick = () => {
    clearFaceFit();
    look.del(TALK_KEY);
    dlg.close();
    done();
  };
  dlg.showModal();
}
