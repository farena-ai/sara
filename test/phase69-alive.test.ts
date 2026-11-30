// 3.52 "Alive look" (P4): the video call's picture. The pure state machine (greet on connect, listen
// while he talks, a slower listen while she thinks, the rig while she speaks, a laugh one-shot, her
// mood's idle, reduced motion, no loops = the 3.51 call), the adapter to the face broker with a fake
// broker, the AI companion label that can't be removed, and the camera path left alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
// @ts-expect-error plain JS module shared with the browser
import { applyPhase, CallStageMachine, CROSSFADE_MS, facePosition, laughIn, LAUGH_GAP_MS, LOOP_MS, ONE_SHOT_MS, POSTER_MS, PRELOAD, THINK_RATE } from '../web/call-stage-logic.js';
// @ts-expect-error plain JS module shared with the browser
import { brokerCall, CallStage, ensureAiLabel, loopsOf, pickBroker } from '../web/call-stage.js';
import { ROOT } from './helpers.ts';

const ALL = ['idle', 'listen', 'greet', 'laugh', 'idle-happy'];
const clip = (s: { clip: string }) => s.clip;

test('alive call: no loops (no manifest) is the 3.51 call: the rig for every state', () => {
  const m = new CallStageMachine({ loops: [] });
  assert.equal(m.alive, false);
  const shots = [m.ring(), m.connect(), m.setHearing(true), m.setThinking(true), m.setSpeaking(true), m.laugh(0), m.setSpeaking(false), m.setMood('happy')];
  for (const s of shots) if (s) assert.equal(s.clip, 'rig');
  assert.equal(m.laugh(100_000), null, 'no laugh loop: nothing to play');
  for (const s of shots.filter(Boolean)) assert.equal(s.ring, false, 'no thinking ring without loops');
});

test('alive call: ringing shows the poster, connect greets once, then idle', () => {
  const m = new CallStageMachine({ loops: ALL });
  assert.equal(clip(m.ring()), 'poster');
  assert.deepEqual(PRELOAD, ['idle', 'listen', 'greet'], 'preloaded while ringing');
  const g = m.connect();
  assert.equal(g.clip, 'greet');
  assert.equal(g.once, true);
  assert.equal(clip(m.connect()), 'greet', 'connecting again changes nothing');
  assert.equal(clip(m.ended(g.token - 1)), 'greet', 'an older one-shot ending is ignored');
  assert.equal(clip(m.ended(g.token)), 'idle');
  assert.equal(clip(m.connect()), 'idle', 'greets once per call');
  // A new call greets again.
  m.ring();
  assert.equal(clip(m.connect()), 'greet');
  // No greet loop: straight to idle.
  const n = new CallStageMachine({ loops: ['idle'] });
  n.ring();
  assert.equal(clip(n.connect()), 'idle');
});

test('alive call: he speaks → listen, she thinks → listen at 0.8× with the ring, she speaks → rig, then idle', () => {
  const m = new CallStageMachine({ loops: ALL });
  m.ring();
  const g = m.connect();
  m.ended(g.token);
  assert.equal(clip(applyPhase(m, 'hearing', 'vad')), 'listen');
  const think = applyPhase(m, 'thinking', 'vad');
  assert.deepEqual([think.clip, think.rate, think.ring], ['listen', THINK_RATE, true]);
  assert.equal(THINK_RATE, 0.8);
  assert.equal(clip(applyPhase(m, 'speaking', 'voice')), 'rig');
  assert.equal(clip(applyPhase(m, 'listening', 'vad')), 'rig', 'a classic call listens while she speaks: still the rig');
  assert.equal(clip(applyPhase(m, 'silent', 'voice')), 'idle');
  // Live call: its status alone says when her turn is over.
  const l = new CallStageMachine({ loops: ALL });
  l.ring();
  assert.equal(clip(applyPhase(l, 'connecting', 'live')), 'poster');
  assert.equal(clip(applyPhase(l, 'listening', 'live')), 'greet');
  assert.equal(clip(applyPhase(l, 'speaking', 'live')), 'rig', 'her words interrupt the greeting');
  assert.equal(clip(applyPhase(l, 'listening', 'live')), 'idle');
  assert.equal(clip(applyPhase(l, 'hearing', 'live')), 'listen');
  // Without a listen loop: idle (with the ring while she thinks).
  const i = new CallStageMachine({ loops: ['idle'] });
  i.ring();
  i.connect();
  assert.equal(clip(i.setHearing(true)), 'idle');
  const t = i.setThinking(true);
  assert.deepEqual([t.clip, t.ring], ['idle', true]);
});

test('alive call: a laugh is a one-shot, then the rig while she still speaks, else idle; at most every 8 s', () => {
  const m = new CallStageMachine({ loops: ALL });
  assert.equal(m.laugh(0), null, 'not while ringing');
  m.ring();
  m.ended(m.connect().token);
  m.setSpeaking(true);
  const a = m.laugh(10_000);
  assert.deepEqual([a.clip, a.once], ['laugh', true]);
  assert.equal(clip(m.setHearing(false)), 'laugh', 'plays out');
  assert.equal(clip(m.ended(a.token)), 'rig', 'still speaking: the rig');
  assert.equal(m.laugh(10_000 + LAUGH_GAP_MS - 1), null, 'not again so soon');
  m.setSpeaking(false);
  const b = m.laugh(10_000 + LAUGH_GAP_MS);
  assert.equal(b.clip, 'laugh');
  assert.equal(clip(m.ended(b.token)), 'idle', 'done speaking: idle');
  // Words, the live voice's tags, emoji.
  for (const s of ['Haha, you got me', 'hehe', '[laugh] okay', 'that is so funny 😂', 'lol', '<laugh-speak>no way</laugh-speak>']) assert.ok(laughIn(s), s);
  for (const s of ['Hello there', 'ha', 'that was hard', 'Lollipop', '']) assert.equal(laughIn(s), false, s);
});

test('alive call: mood → idle-<mood> if there is one, else idle (the rig carries the mood)', () => {
  const m = new CallStageMachine({ loops: ALL });
  m.ring();
  m.ended(m.connect().token);
  assert.equal(clip(m.setMood('happy')), 'idle-happy');
  assert.equal(clip(m.setMood('caring')), 'idle', 'no idle-caring loop');
  assert.equal(clip(m.setMood('nonsense')), 'idle');
  assert.equal(clip(m.setMood('default')), 'idle');
  m.setMood('happy');
  assert.equal(clip(m.setSpeaking(true)), 'rig');
  assert.equal(clip(m.setSpeaking(false)), 'idle-happy');
});

test('alive call: reduced motion: no loops, a calm rig, whatever the look has', () => {
  const m = new CallStageMachine({ loops: ALL, reduced: true });
  assert.equal(m.alive, false);
  for (const s of [m.ring(), m.connect(), m.setHearing(true), m.setThinking(true), m.setMood('happy')]) assert.equal(s.clip, 'rig');
  assert.equal(m.laugh(1e9), null);
  // Turned on mid-call: a running one-shot stops.
  const n = new CallStageMachine({ loops: ALL });
  n.ring();
  assert.equal(clip(n.connect()), 'greet');
  assert.equal(clip(n.setReduced(true)), 'rig');
});

test('alive call: targets and the loop crop that matches the rig', () => {
  assert.ok(CROSSFADE_MS <= 250, 'switch ≤ 250 ms');
  assert.ok(POSTER_MS <= 300 && LOOP_MS <= 1000 && ONE_SHOT_MS >= 1000);
  assert.deepEqual(facePosition(null, 1), { x: 50, y: 50 }, 'a square box shows the whole square');
  const face = { eyes: { x: 38, y: 40 }, mouth: { x: 38, y: 58 } };
  const p = facePosition(face, 0.75);
  assert.ok(p.x < 50 && p.x >= 0, `face left of centre: ${p.x}`);
  assert.equal(p.y, 50, 'a tall box crops only the sides');
  const wide = facePosition({ eyes: { x: 50, y: 30 }, mouth: { x: 50, y: 48 } }, 1.6);
  assert.equal(wide.x, 50);
  assert.ok(wide.y < 50);
  // Nonsense regions (not a face): the middle.
  assert.equal(facePosition({ eyes: { x: 50, y: 99 }, mouth: { x: 50, y: 10 } }, 0.75).x, 50);
});

/** A small fake page: enough of the DOM for the adapter. */
function fakeDom() {
  const make = (tag: string): any => {
    const el: any = {
      tagName: tag,
      className: '',
      hidden: false,
      textContent: '',
      title: '',
      children: [] as any[],
      parent: null as any,
      attrs: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      style: { vars: {} as Record<string, string>, setProperty(k: string, v: string) { this.vars[k] = v; } },
      offsetWidth: 600,
      offsetHeight: 600,
      setAttribute(k: string, v: string) { this.attrs[k] = v; },
      removeAttribute(k: string) { delete this.attrs[k]; },
      append(c: any) { c.parent?.children.splice(c.parent.children.indexOf(c), 1); c.parent = this; this.children.push(c); },
      prepend(c: any) { c.parent = this; this.children.unshift(c); },
      remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; },
      contains(c: any) { for (let x = c; x; x = x.parent) if (x === this) return true; return false; },
      querySelector(sel: string): any {
        const cls = sel.replace(/^\./, '');
        for (const c of this.children) {
          if (c.className.split(' ').includes(cls)) return c;
          const d = c.querySelector(sel);
          if (d) return d;
        }
        return null;
      },
      querySelectorAll: () => [],
    };
    const classes = new Set<string>();
    el.classList = { add: (c: string) => classes.add(c), remove: (...c: string[]) => c.forEach((x) => classes.delete(x)), toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) };
    return el;
  };
  const doc = { createElement: make, querySelectorAll: () => [] };
  const root = make('div');
  const host = make('div');
  root.append(host);
  return { doc, root, host };
}

function fakeBroker(loops: string[] | null = ALL, { promise = false } = {}) {
  const calls: any[] = [];
  const ends: Array<() => void> = [];
  const b = {
    calls,
    ends,
    stages: 0,
    callStage(el: unknown, o: unknown) {
      b.stages++;
      calls.push({ el, o, state: 'register' });
      return {
        ...(loops ? { loops } : {}),
        ready: Promise.resolve(),
        play(state: string, opts: unknown) {
          calls.push({ state, opts });
          if (promise && (state === 'greet' || state === 'laugh')) return new Promise<void>((r) => ends.push(r));
          return undefined;
        },
        pause() { calls.push({ state: 'pause' }); },
        resume() { calls.push({ state: 'resume' }); },
        destroy() { calls.push({ state: 'destroy' }); },
      };
    },
  };
  return b;
}

test('alive call adapter: without the broker nothing changes (no layer, no player, no layout class)', () => {
  const { doc, root, host } = fakeDom();
  assert.equal(pickBroker({}), null);
  assert.equal(pickBroker({ faceBroker: { callStage: 1 } }), null);
  const s = new CallStage({ host, root, doc, broker: null, timer: () => 0, clear: () => {} });
  s.open();
  s.phase('listening', 'live');
  s.phase('speaking', 'live');
  s.laugh();
  assert.equal(host.children.length, 0, 'no layer over her picture');
  assert.equal(root.classList.contains('alive-on'), false);
  assert.equal(s.log.length, 0);
  s.close();
});

test('alive call adapter: a fake broker: poster, greet, listen, rig within 250 ms, laugh one-shot, voice only, end', async () => {
  const { doc, root, host } = fakeDom();
  const broker = fakeBroker(ALL);
  let now = 1000;
  const timers: Array<() => void> = [];
  const s = new CallStage({ host, root, doc, broker, phone: () => true, now: () => now, timer: (fn: () => void) => (timers.push(fn), timers.length), clear: () => {}, regions: () => ({ eyes: { x: 40, y: 40 }, mouth: { x: 40, y: 58 } }) });
  s.open();
  assert.equal(broker.stages, 1);
  assert.deepEqual(broker.calls[0].o, { role: 'call', preload: PRELOAD, solo: true, crossfadeMs: CROSSFADE_MS });
  assert.equal(host.children[0].className, 'vc-alive', 'the loop layer sits over the rig');
  assert.equal(root.classList.contains('alive-on'), true);
  assert.deepEqual(s.log.at(-1), { at: 1000, state: 'speak', o: { poster: true } }, 'ringing: her portrait (the first frame) at once');
  assert.equal(host.children[0].style.vars['--vc-face-x'], '50%', 'a square box: the whole loop');
  s.phase('listening', 'live');
  assert.equal(s.log.at(-1).state, 'greet');
  timers.shift()!(); // the greeting ended (no promise from this player: a timer)
  assert.equal(s.log.at(-1).state, 'idle');
  now = 2000;
  s.phase('hearing', 'live');
  assert.equal(s.log.at(-1).state, 'listen');
  now = 2600;
  s.phase('speaking', 'live');
  const speak = s.log.at(-1);
  assert.equal(speak.state, 'speak');
  assert.ok(speak.at - 2600 <= 250, 'the rig is asked for at once; the broker crossfades in ≤ 250 ms');
  assert.equal(s.words('haha, really?'), true);
  assert.equal(s.log.at(-1).state, 'laugh');
  timers.shift()!();
  assert.equal(s.log.at(-1).state, 'speak', 'still speaking: back to the rig');
  s.phase('listening', 'live');
  assert.equal(s.log.at(-1).state, 'idle');
  s.mood('happy');
  assert.deepEqual(s.log.at(-1).o, { mood: 'happy', clip: 'idle-happy', rate: 1 });
  const before = s.log.length;
  s.mood('happy');
  assert.equal(s.log.length, before, 'the same shot is not played again');
  // Voice only: paused and taken off her picture, kept; back: no second greeting.
  s.close({ keep: true });
  assert.equal(host.children.length, 0);
  assert.equal(root.classList.contains('alive-on'), false);
  s.open({ again: true });
  assert.equal(broker.stages, 1, 'the same stage');
  assert.notEqual(s.log.at(-1).state, 'greet');
  s.close();
  assert.equal(broker.calls.at(-1).state, 'destroy');
  assert.equal(host.children.length, 0);
});

test('alive call adapter: one-shots that end by promise; a broker with no loops; reduced motion', async () => {
  const { doc, root, host } = fakeDom();
  const broker = fakeBroker(ALL, { promise: true });
  const s = new CallStage({ host, root, doc, broker, timer: () => assert.fail('no timer when the player says when it ended'), clear: () => {} });
  s.open();
  s.phase('listening', 'vad');
  assert.equal(s.log.at(-1).state, 'greet');
  broker.ends.shift()!();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.log.at(-1).state, 'idle');
  s.close();

  // The broker knows this look has no loops: the rig for everything, like today.
  const d = fakeDom();
  const empty = fakeBroker([]);
  const e = new CallStage({ host: d.host, root: d.root, doc: d.doc, broker: empty, timer: () => 0, clear: () => {} });
  e.open();
  e.phase('listening', 'live');
  e.phase('hearing', 'live');
  assert.ok(e.log.every((x: { state: string }) => x.state === 'speak'));
  assert.equal(d.root.classList.contains('alive-on'), false);

  // Reduced motion (or a picture that doesn't move): the broker isn't even asked.
  for (const o of [{ reduced: () => true }, { allowed: () => false }]) {
    const r = fakeDom();
    const b = fakeBroker(ALL);
    const c = new CallStage({ host: r.host, root: r.root, doc: r.doc, broker: b, timer: () => 0, clear: () => {}, ...o });
    c.open();
    c.phase('listening', 'live');
    assert.equal(b.stages, 0);
    assert.equal(r.host.children.length, 0);
  }

  assert.deepEqual(loopsOf({ has: (id: string) => id === 'idle' || id === 'idle-sleepy' }), ['idle', 'idle-sleepy']);
  assert.deepEqual(loopsOf({}), ['idle', 'listen', 'greet', 'laugh']);
  assert.deepEqual(brokerCall({ clip: 'listen', rate: 0.8 }), ['listen', { rate: 0.8, clip: 'listen' }]);
  assert.deepEqual(brokerCall({ clip: 'rig', rate: 1 }), ['speak', {}]);
});

test('alive call: the AI companion label is always on the call screen', () => {
  const html = readFileSync(join(ROOT, 'web/index.html'), 'utf8');
  const call = html.slice(html.indexOf('id="video-call"'), html.indexOf('id="vc-stage"'));
  assert.match(call, /class="vc-top">\s*<span class="vc-ai"[^>]*>AI companion<\/span>/, 'first in the top bar (top left)');
  const css = readFileSync(join(ROOT, 'web/v4.css'), 'utf8');
  assert.match(css, /\.video-call \.vc-top > \.vc-ai \{ display: inline-flex !important; visibility: visible !important; opacity: 1 !important;/);
  const view = readFileSync(join(ROOT, 'web/video-call.js'), 'utf8');
  assert.match(view, /this\.#label\(\);\s*this\.labelGuard\.observe\(this\.root/, 'put on when the call screen opens and watched');
  // Removed or hidden: put back.
  const { doc, root } = fakeDom();
  const top = doc.createElement('div');
  top.className = 'vc-top';
  root.append(top);
  const made = ensureAiLabel(root, doc, 'Compañera IA', 'tip');
  assert.equal(top.children[0], made);
  assert.equal(made.textContent, 'Compañera IA');
  made.hidden = true;
  made.attrs['aria-hidden'] = 'true';
  made.textContent = ' ';
  assert.equal(ensureAiLabel(root, doc, 'AI companion'), made);
  assert.equal(made.hidden, false);
  assert.equal(made.attrs['aria-hidden'], undefined);
  assert.equal(made.textContent, 'AI companion');
  made.remove();
  assert.ok(ensureAiLabel(root, doc, 'AI companion'));
  assert.equal(top.children.length, 1);
});

test('alive call: the camera path is untouched (no import of src/video.ts, no camera or frame code)', () => {
  for (const f of ['web/call-stage.js', 'web/call-stage-logic.js']) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    for (const i of imports) assert.ok(i.startsWith('./') && !/video\.ts|video-call|src\//.test(i), `${f} imports ${i}`);
    for (const word of ['getUserMedia', '/api/video', 'sendFrame', 'toBlob', 'srcObject', 'fetch(']) assert.equal(src.includes(word), false, `${f} has ${word}`);
  }
  // The camera's code in the call screen is the 3.51 code: one picture at most 512 px, JPEG, to /frame.
  const view = readFileSync(join(ROOT, 'web/video-call.js'), 'utf8');
  assert.match(view, /fitWithin\(v\.videoWidth, v\.videoHeight, 512\)/);
  assert.match(view, /c\.toBlob\(r, 'image\/jpeg', 0\.72\)/);
  // T155: the query also carries the on-device change signature for described (Grok) pictures.
  assert.equal((view.match(/\/frame\$\{q \? `\?\$\{q\}` : ''\}/g) ?? []).length, 1);
  assert.equal(view.includes('this.stage.') && /this\.stage\.[a-z]+\([^)]*(stream|blob|camera)/i.test(view), false, 'nothing from the camera reaches her picture');
});
