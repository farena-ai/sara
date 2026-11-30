// T133 (owner, 2026-11-30): a thinking switch next to the model chip in the message box. It shows only
// the levels the model of the next message really takes (GET /api/conversations/:id/model → `thinking`,
// worked out in src/thinking-levels.ts) and is hidden when that model has no thinking control. A pick
// sets this chat's own level (`conversations.thinking`, the same value as Chat settings → Thinking and
// the chat header's "… thinking"), so the three always agree; "Same as everywhere" gives the chat back
// to the level in Settings. Wide screens: a small chip beside the model chip. Phones (760 px and
// narrower): the + menu's "Thinking: …" item opens the same menu.
import { t } from './naming.js';

const $ = (s) => document.querySelector(s);
const LEVELS = ['quick', 'balanced', 'thorough', 'max'];

/** A level's short name (the chip). */
export function levelWord(level) {
  return { quick: t('Quick'), balanced: t('Balanced'), thorough: t('Thorough'), max: t('Max') }[level] ?? t('Balanced');
}
/** What a level does, in a few words (the menu). */
export function levelHint(level) {
  return { quick: t('answers sooner'), balanced: t('the model decides'), thorough: t('for hard questions'), max: t('deepest, slowest') }[level] ?? '';
}

/**
 * The menu's rows: "Same as everywhere (<level>)" first, then each level the model takes, in order.
 * `own` is this chat's level (null = Settings). A level the chat has that the model does not take
 * still shows, checked, so the current state is never hidden.
 */
export function thinkChoices(levels, appLevel, own) {
  const offered = LEVELS.filter((l) => levels.includes(l) || l === own);
  return [{ value: null, label: t('Same as everywhere ({level})', { level: levelWord(appLevel) }), checked: !own }, ...offered.map((l) => ({ value: l, label: levelWord(l), sub: levelHint(l), checked: own === l }))];
}

/** The cost note under the menu: per token, the plan's limit, or nothing (her own hardware). */
export function costNote(cost, levels) {
  if (!levels.includes('thorough') && !levels.includes('max')) return '';
  if (cost === 'api') return t('Deeper thinking uses more tokens, so a reply costs more.');
  if (cost === 'subscription') return t("Deeper thinking uses more of your plan's limit (what is left shows at the top).");
  return '';
}

export function initChatThink(ctx) {
  const chip = $('#cmp-think');
  const chipName = $('#cmp-think-name');
  const item = $('#cmp-think-item');
  const itemName = $('#cmp-think-item-name');
  const pop = $('#cmp-think-pop');
  if (!chip || !pop) return { paint() {}, close() {} };
  const ui = { opener: chip, saving: false };

  const control = () => {
    const c = ctx.conv();
    if (!c || ctx.isGroup(c) || ctx.demo()) return null;
    const v = ctx.view();
    return v?.thinking?.levels?.length ? v.thinking : null;
  };
  const own = () => ctx.conv()?.thinking ?? null;
  const effective = () => own() ?? ctx.appLevel();

  function paint() {
    const ctl = control();
    chip.hidden = !ctl;
    if (item) item.hidden = !ctl;
    if (!ctl) return close();
    const level = effective();
    const word = levelWord(level);
    chipName.textContent = word;
    const note = level === 'thorough' || level === 'max' ? costNote(ctl.cost, ctl.levels) : '';
    chip.title = [t('Thinking for this chat: {level}', { level: word }), note].filter(Boolean).join(' ');
    chip.setAttribute('aria-label', t('Thinking for this chat: {level}', { level: word }));
    chip.classList.toggle('set', Boolean(own()));
    chip.dataset.level = level;
    if (itemName) itemName.textContent = t('Thinking: {level}', { level: word });
    if (!pop.hidden) build();
  }

  const items = () => [...pop.querySelectorAll('.pop-item')].filter((b) => !b.hidden);
  function close(focus = false) {
    if (pop.hidden) return;
    pop.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
    chip.classList.remove('on');
    if (focus) ui.opener?.focus({ preventScroll: true });
  }
  function build() {
    const ctl = control();
    if (!ctl) return close();
    const head = document.createElement('div');
    head.className = 'cmp-model-group';
    head.setAttribute('role', 'presentation');
    head.textContent = t('Thinking');
    const rows = thinkChoices(ctl.levels, ctx.appLevel(), own()).map((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pop-item cmp-model-opt cmp-think-opt';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(r.checked));
      if (r.value) b.dataset.level = r.value;
      const name = document.createElement('span');
      name.className = 'cmp-model-opt-name';
      name.textContent = r.label;
      b.append(name);
      if (r.sub) {
        const s = document.createElement('span');
        s.className = 'cmp-model-opt-sub muted small';
        s.textContent = r.sub;
        b.append(s);
      }
      b.addEventListener('click', () => void choose(r.value));
      return b;
    });
    const parts = [head, ...rows];
    const note = costNote(ctl.cost, ctl.levels);
    if (note) {
      const p = document.createElement('p');
      p.className = 'muted small cmp-model-note cmp-think-note';
      p.textContent = note;
      parts.push(p);
    }
    const focused = document.activeElement?.dataset?.level ?? (pop.contains(document.activeElement) ? '' : undefined);
    pop.replaceChildren(...parts);
    if (focused !== undefined) (pop.querySelector(`.cmp-think-opt[data-level="${focused}"]`) ?? pop.querySelector('.pop-item[aria-checked="true"]'))?.focus({ preventScroll: true });
  }
  function open(opener) {
    if (!control()) return;
    ui.opener = opener;
    ctx.closeOthers?.();
    pop.hidden = false;
    chip.setAttribute('aria-expanded', 'true');
    chip.classList.add('on');
    build();
    (pop.querySelector('.pop-item[aria-checked="true"]') ?? items()[0])?.focus({ preventScroll: true });
    // The levels can change with the model (or a level the model refused): ask again, quietly.
    void ctx.refresh?.();
  }
  async function choose(value) {
    const c = ctx.conv();
    close(true);
    if (!c || ui.saving || (c.thinking ?? null) === value) return;
    ui.saving = true;
    try {
      const conv = await ctx.api(`/conversations/${c.id}`, { method: 'PATCH', body: { thinking: value } });
      ctx.setConv({ thinking: conv.thinking ?? null });
      paint();
    } catch (err) {
      ctx.error(err.message);
    } finally {
      ui.saving = false;
    }
  }

  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pop.hidden) open(chip);
    else close(true);
  });
  item?.addEventListener('click', () => setTimeout(() => open($('#composer-plus') ?? chip), 0));
  document.addEventListener('click', (e) => {
    if (pop.hidden || !(e.target instanceof Node) || pop.contains(e.target) || chip.contains(e.target) || item?.contains(e.target)) return;
    close();
  });
  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key === 'Tab') return close();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const list = items();
    const i = list.indexOf(document.activeElement);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length;
    list[n]?.focus();
  });
  return { paint, close };
}
