// T100 (E4): on a phone, + and Send could miss a tap while the keyboard closed (the press blurred the
// message box, the composer moved before the finger lifted). A touch press now keeps the focus in the
// box (web/tap-keep.js), so the click lands; the mouse and the keyboard behave as before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepFocusOnTap, shouldKeepFocus } from '../web/tap-keep.js';

class FakeButton {
  handlers: Record<string, ((e: unknown) => void)[]> = {};
  addEventListener(type: string, f: (e: unknown) => void) { (this.handlers[type] ??= []).push(f); }
  removeEventListener(type: string, f: (e: unknown) => void) { this.handlers[type] = (this.handlers[type] ?? []).filter((x) => x !== f); }
  press(pointerType: string) {
    const e = { pointerType, prevented: false, preventDefault() { this.prevented = true; } };
    for (const f of this.handlers.pointerdown ?? []) f(e);
    return e.prevented;
  }
}

test('T100 a touch press on + or Send keeps the keyboard open only while the message box has the focus', () => {
  const input = { id: 'input' };
  const doc = { activeElement: input as unknown };
  const plus = new FakeButton();
  const send = new FakeButton();
  const off = keepFocusOnTap([plus, null, send], input, doc);
  assert.equal(plus.press('touch'), true, 'touch on + keeps the focus');
  assert.equal(send.press('touch'), true, 'touch on Send keeps the focus');
  assert.equal(send.press('pen'), true, 'a pen counts as a touch');
  assert.equal(send.press('mouse'), false, 'the mouse is untouched');
  doc.activeElement = { id: 'other' };
  assert.equal(send.press('touch'), false, 'the box is not focused: the press works as usual');
  doc.activeElement = input;
  off();
  assert.equal(send.press('touch'), false, 'removed again');
});

test('T100 shouldKeepFocus: nothing to keep without an event or a box', () => {
  const input = {};
  assert.equal(shouldKeepFocus(null, input, input), false);
  assert.equal(shouldKeepFocus({ pointerType: 'touch' }, null, null), false);
  assert.equal(shouldKeepFocus({ pointerType: 'touch' }, input, input), true);
});
