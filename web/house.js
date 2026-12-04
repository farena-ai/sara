// T212 J (W12, docs/HOME_DASHBOARD.md): the Home dashboard (#house). The household at a glance from
// Home Assistant: who is home, climate, lights, switches, locks, covers, the useful sensors; scenes and
// routines made here or by chat. Reading is free; every change at home (a tap on a device, running a
// scene, putting a routine into Home Assistant) shows an approval box first (Allow / Deny, the same
// card is in the Home chat). Server values are set as text. src/routes/home-dash.ts.
import { t } from './naming.js';
import { $, acts, api, approval, btn, card, el, field, inp, pick, run, status } from './work2-kit.js';

const GROUPS = () => [
  ['people', t('Who is home')],
  ['climate', t('Heating and cooling')],
  ['lights', t('Lights')],
  ['switches', t('Switches')],
  ['locks', t('Locks')],
  ['covers', t('Blinds and doors')],
  ['sensors', t('Sensors')],
  ['media', t('Media')],
  ['haScenes', t('Home Assistant scenes')],
];
const ACTION_WORDS = () => ({ toggle: t('Switch'), set_brightness: t('Brightness'), lock: t('Lock'), unlock: t('Unlock'), open: t('Open'), close: t('Close'), set_temperature: t('Set temperature'), run: t('Run'), turn_on: t('Turn on'), turn_off: t('Turn off') });
const SIMPLE = ['toggle', 'lock', 'unlock', 'open', 'close', 'run', 'turn_on', 'turn_off'];
let data = null;

function body() {
  return $('#house-body');
}

/** A device change: the approval box, then the dashboard again. */
async function change(host, line, step) {
  const r = await run(line, () => api('/home-dash/control', { method: 'POST', body: step }));
  if (r) approval(host, r, () => show());
}

function entityRow(x, host) {
  const row = el('div', 'desk-item');
  const top = el('div', 'desk-inline');
  top.append(el('strong', '', x.name), el('span', 'desk-chip', `${x.state}${x.unit ? ` ${x.unit}` : ''}`));
  if (x.extra) top.append(el('span', 'muted small', x.extra));
  row.append(top);
  if (x.actions.length) {
    const line = status(row);
    const bar = acts();
    for (const a of x.actions) {
      if (SIMPLE.includes(a)) bar.append(btn(ACTION_WORDS()[a] ?? a, 'ghost small', () => void change(host, line, { entity: x.id, action: a })));
      else {
        const n = inp('number', a === 'set_brightness' ? 50 : 21, ACTION_WORDS()[a]);
        n.className = 'house-num';
        bar.append(n, btn(ACTION_WORDS()[a] ?? a, 'ghost small', () => void change(host, line, { entity: x.id, action: a, ...(a === 'set_brightness' ? { brightness: Number(n.value) } : { temperature: Number(n.value) }) })));
      }
    }
    row.append(bar);
  }
  return row;
}

function sceneCard(host) {
  const c = card(t('Scenes'), t('A scene changes several things at once, like "Movie night". Making one changes nothing at home; running it asks you first. You can also ask her in chat.'));
  const line = status(c);
  for (const s of data.scenes) {
    const row = el('div', 'desk-item');
    row.append(el('strong', '', s.name), el('p', 'muted small', s.steps.map((x) => `${ACTION_WORDS()[x.action] ?? x.action} ${x.entity}${x.brightness ? ` ${x.brightness}%` : ''}${x.temperature !== undefined ? ` ${x.temperature}°` : ''}`).join(' · ')));
    row.append(
      acts(
        btn(t('Run'), 'small', async () => {
          const r = await run(line, () => api(`/home-dash/scenes/${s.id}/run`, { method: 'POST', body: {} }));
          if (r) approval(row, r);
        }),
        btn(t('Remove'), 'ghost small', async () => {
          if (await run(line, () => api(`/home-dash/scenes/${s.id}`, { method: 'DELETE' }))) await show();
        }),
      ),
    );
    c.append(row);
  }
  // A new scene: a name and its changes, one row each.
  const devices = GROUPS().flatMap(([k]) => (data[k] ?? []).filter((x) => x.actions.length));
  const det = el('details', 'desk-orig');
  det.append(el('summary', '', t('New scene')));
  const name = inp('text', '', t('Name'));
  det.append(field(t('Name'), name));
  const rows = el('div', 'desk-body');
  const addRow = () => {
    const r = el('div', 'desk-inline');
    const dev = pick(devices.map((x) => [x.id, x.name]), devices[0]?.id, t('Device'));
    const act = pick([], '', t('What to do'));
    const val = inp('number', '', t('Value'));
    val.className = 'house-num';
    const fill = () => {
      const d = devices.find((x) => x.id === dev.value);
      act.replaceChildren(...(d?.actions ?? []).map((a) => {
        const o = el('option', '', ACTION_WORDS()[a] ?? a);
        o.value = a;
        return o;
      }));
    };
    dev.addEventListener('change', fill);
    fill();
    r.append(dev, act, val);
    r.dataset.row = '1';
    rows.append(r);
  };
  if (devices.length) addRow();
  else det.append(el('p', 'muted small', t('No devices yet: connect Home Assistant first.')));
  det.append(
    rows,
    acts(
      btn(t('Add a change'), 'ghost small', addRow),
      btn(t('Save scene'), 'small', async () => {
        const steps = [...rows.querySelectorAll('[data-row]')].map((r) => {
          const [dev, act, val] = r.querySelectorAll('select, input');
          return { entity: dev.value, action: act.value, ...(act.value === 'set_brightness' ? { brightness: Number(val.value || 100) } : {}), ...(act.value === 'set_temperature' ? { temperature: Number(val.value) } : {}) };
        });
        if (await run(line, () => api('/home-dash/scenes', { method: 'POST', body: { name: name.value, steps } }))) await show();
      }),
    ),
  );
  c.append(det);
  host.append(c);
}

function whenWords(r) {
  const tr = r.trigger;
  if (tr.kind === 'time') return t('At {time}', { time: tr.at });
  if (tr.kind === 'sun') return tr.event === 'sunrise' ? t('At sunrise') : t('At sunset');
  return t('When {device} turns {state}', { device: tr.entity, state: tr.to });
}

function routineCard(host) {
  const c = card(t('Routines'), t('A routine runs a scene at a time or at sunrise or sunset. She writes it into Home Assistant, which then runs it, only after your OK.'));
  const line = status(c);
  for (const r of data.routines) {
    const row = el('div', 'desk-item');
    row.append(el('strong', '', r.name), el('p', 'muted small', `${whenWords(r)}${r.days.length && r.days.length < 7 ? ` · ${r.days.join(', ')}` : ''} · ${r.haId ? t('In Home Assistant') : t('Not in Home Assistant yet')}`));
    const push = async (what) => {
      const x = await run(line, () => api(`/home-dash/routines/${r.id}/${what}`, { method: 'POST', body: {} }));
      if (x) approval(row, x, () => show());
    };
    row.append(
      acts(
        r.haId ? btn(t('Take it out of Home Assistant'), 'ghost small', () => void push('unpush')) : btn(t('Put it in Home Assistant'), 'small', () => void push('push')),
        r.haId ? btn(t('Update it there'), 'ghost small', () => void push('push')) : btn(t('Remove'), 'ghost small', async () => {
          if (await run(line, () => api(`/home-dash/routines/${r.id}`, { method: 'DELETE' }))) await show();
        }),
      ),
    );
    c.append(row);
  }
  if (data.scenes.length) {
    const det = el('details', 'desk-orig');
    det.append(el('summary', '', t('New routine')));
    const name = inp('text', '', t('Name'));
    const kind = pick([['time', t('At a time')], ['sunrise', t('At sunrise')], ['sunset', t('At sunset')]], 'time', t('When'));
    const at = inp('time', '07:00', t('Time'));
    const scene = pick(data.scenes.map((s) => [s.id, s.name]), data.scenes[0].id, t('Scene'));
    det.append(field(t('Name'), name), field(t('When'), kind, t('Sunrise and sunset come from the home location set in Home Assistant.')), field(t('Time'), at), field(t('Scene'), scene));
    det.append(
      acts(
        btn(t('Save routine'), 'small', async () => {
          const trigger = kind.value === 'time' ? { kind: 'time', at: at.value } : { kind: 'sun', event: kind.value };
          if (await run(line, () => api('/home-dash/routines', { method: 'POST', body: { name: name.value, trigger, sceneId: Number(scene.value) } }))) await show();
        }),
      ),
    );
    c.append(det);
  } else c.append(el('p', 'muted small', t('Make a scene first; a routine runs a scene.')));
  host.append(c);
}

export async function show() {
  const host = body();
  if (!host) return;
  try {
    data = await api('/home-dash');
  } catch (err) {
    host.replaceChildren(el('p', 'small', err.message));
    return;
  }
  host.replaceChildren();
  if (!data.connected) {
    const c = card(t('Connect Home Assistant'), t('The dashboard reads your home from Home Assistant. Connect it with its address and an access token.'));
    const a = el('a', '', t('Settings → Home Assistant'));
    a.href = '#view=settings:ab-home';
    c.append(a);
    host.append(c);
  } else {
    if (data.error) host.append(el('p', 'small', data.error));
    const grid = el('div', 'house-grid');
    for (const [k, label] of GROUPS()) {
      const list = data[k] ?? [];
      if (!list.length) continue;
      const c = card(label);
      for (const x of list) c.append(entityRow(x, c));
      grid.append(c);
    }
    host.append(grid);
  }
  sceneCard(host);
  routineCard(host);
}

export async function openHouse() {
  const d = $('#house');
  if (d && !d.open) d.showModal();
  await show();
}

export function initHouse(o = {}) {
  $('#open-house')?.addEventListener('click', () => {
    o.closeSidebar?.();
    void openHouse();
  });
  $('#house-refresh')?.addEventListener('click', () => void show());
}
