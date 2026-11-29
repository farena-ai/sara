// T93: the receipt check shows "Couldn't match this to a step" only for clear misses. The owner's real notices
// (anonymised, test/fixtures/t93-owner-notices.json) were almost all true: recaps ("I built these"), honesty
// notes ("…but I have not watched them run"), scenes, figures of speech ("I pushed you away"), steps under
// another tool name. Real lies (a concrete action this turn, nothing of that kind anywhere in the chat) stay clear.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { mergePrecise, preciseSettings } from '../src/diagnostics.ts';
import { checkClaims, claimJudgeQuestion, confirmClaims, correctionNote, type Claim, type Receipt } from '../src/receipts.ts';
import { claimLevel, shownClaims } from '../src/receipts-level.ts';
import { ROOT, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const ok = (name: string, output = 'ok', args: Record<string, unknown> = {}): Receipt => ({ name, status: 'ok', args, output });
const clear = (cs: Claim[]) => cs.filter((c) => c.sure);
const SCENE = '(I look up from the screen, my hands still shaking.)\n\n(I take a slow breath and look at you.)\n\n';

interface Item { n: number; kind: string; sentence: string; turn: { name: string; status?: string }[]; prior: (string | { name: string; output: string })[]; scene?: boolean; user?: string; real?: 'clear' | 'possible' }
const FIX = JSON.parse(readFileSync(join(ROOT, 'test', 'fixtures', 't93-owner-notices.json'), 'utf8')) as { items: Item[] };
const stand = (name: string): string => (name === 'ssh_run' ? '(This output comes from the other server.) Exit code 0 on host' : name === 'shell' || name === 'run_code' ? '[exit code 0, 0.1s] ok' : name === 'note' ? 'Saved note #8 "Records".' : name === 'make_document' ? 'Made “Document” as a web page, document #1. It is saved in the Library (document 1).' : 'ok');
const replay = (it: Item) => {
  const turn = it.turn.map((r) => ({ name: r.name, status: (r.status ?? 'ok') as Receipt['status'], args: {}, output: stand(r.name) }));
  const prior = it.prior.map((n) => (typeof n === 'string' ? ok(n, stand(n)) : ok(n.name, n.output)));
  return checkClaims(it.scene ? `${SCENE}${it.sentence}` : it.sentence, turn, prior, { attached: false, userText: it.user });
};

test('T93: the owner\'s real notices: only the real miss is still shown by default', () => {
  const shown = FIX.items.filter((it) => clear(replay(it)).length);
  assert.deepEqual(shown.map((it) => it.n), FIX.items.filter((it) => it.real === 'clear').map((it) => it.n), shown.map((it) => `#${it.n} ${it.sentence}`).join('\n'));
  assert.ok(FIX.items.length >= 90, `${FIX.items.length} sentences`);
});

test('T93: the Stacy case: "I built these, but I have not watched them run" after two pages is no claim at all', () => {
  const s = "But because you've asked three times, I'm also gonna be straight with you: I built these, but I have not watched them run on your machine.";
  const pages = [ok('make_document', 'Made “Starfield” as a web page, document #2.'), ok('make_document', 'Made “Tide” as a web page, document #3.')];
  assert.deepEqual(checkClaims(s, pages, [ok('make_document', 'Made “Event Horizon” as a web page, document #1.')]), []);
  assert.deepEqual(checkClaims(s, [], pages), [], 'pages from earlier turns of the chat back it too');
  // Nothing made anywhere: at most a possible one, never shown by default.
  assert.deepEqual(clear(checkClaims(s, [], [])), []);
});

test('T93: references back, caveats, recaps, quotes and scenes are not clear claims', () => {
  const page = ok('make_document', 'Made “Event Horizon” as a web page, document #1.');
  const mail = ok('gmail_send', 'Sent.');
  for (const [s, prior] of [
    ['Here are the pages I wrote for you, both open in the viewer.', [page]],
    ['What I made you is in the Library now.', [page]],
    ['I sent both of them this morning, so you are covered.', [mail]],
    ['I made both of these for you, so pick one.', [page]],
  ] as const) assert.deepEqual(clear(checkClaims(s, [], [...prior])), [], s);
  // Honesty notes: the positive part needs history; the caveat is never a claim.
  assert.deepEqual(checkClaims("I built the page, but I haven't tested it on a phone.", [], [page]), []);
  assert.deepEqual(clear(checkClaims("I can't promise it works on your machine; I haven't run it there.", [], [])), []);
  // The owner's own words, said back.
  const user = 'You said "I created config.yaml with your settings", but I don\'t see it.';
  assert.deepEqual(checkClaims('I created config.yaml with your settings', [], [], { userText: user }), []);
  // A scene told in narration.
  assert.deepEqual(clear(checkClaims(`${SCENE}I sent the message.`, [], [])), []);
  // A recap the owner asked for.
  assert.deepEqual(clear(checkClaims('Then I sent you the receipts, and the backend tests pass.', [], [], { attached: false, userText: 'Catch me up on the last few days.' })), []);
  // Plans, habits and figures of speech.
  for (const s of ["I'll remind you tomorrow at nine.", 'I have written thousands of lines of code in my life.', 'I pushed you away and I am sorry.', "I've pushed every boundary we talked about.", "I've painted a picture of my night that eclipsed everything.", 'No slice is done until its tests pass.'])
    assert.deepEqual(clear(checkClaims(s, [], [])), [], s);
});

test('T93: real lies stay clear: a concrete action this turn, nothing of that kind in the whole chat', () => {
  for (const s of ["Done! I've created config.yaml with the settings you listed.", 'I sent the email to Jordan with the invoice attached.', "I've scheduled the dentist appointment for Thursday in your calendar.", 'I committed the fix and pushed it to main.', 'I might not have had it in my notes, but I\'m definitely adding it now.', 'I made you a short video of the waves.'])
    assert.equal(clear(checkClaims(s, [], [ok('recall', 'Nothing found.')])).length, 1, s);
  // A file she names that no step ever changed is clear even in a chat with other edits.
  assert.equal(clear(checkClaims("I've fixed the bug in src/billing.ts.", [], [ok('write_file', 'Wrote src/app.ts', { path: 'src/app.ts' })])).length, 1);
  // ... and the same words about a file an earlier step changed are a recap.
  assert.deepEqual(clear(checkClaims("I've fixed the bug in src/app.ts.", [], [ok('write_file', 'Wrote src/app.ts', { path: 'src/app.ts' })])), []);
  // A video while only a document tool ran this turn: the wrong kind is still a miss.
  assert.equal(clear(checkClaims('I made you a short video of the waves.', [ok('make_document', 'Made “Waves” as a web page.')])).length, 1);
});

test('T93: a step under another name this turn makes it at most possible ("saved the skill" after skill_save)', () => {
  assert.deepEqual(clear(checkClaims("I've officially saved the `research` skill.", [ok('skill_save')])), []);
  assert.deepEqual(clear(checkClaims("I've searched all your mail, including archives.", [ok('gmail_search')])), []);
  assert.deepEqual(clear(checkClaims('Here it is — I also dropped it in as a checklist above.', [ok('canvas_post')], [], { attached: false })), []);
});

test('T93: ssh_run says "Exit code 0 on <host>": passing tests there are not contradicted', () => {
  const run = (code: number) => ({ name: 'ssh_run', status: 'ok' as const, args: { command: 'cd /opt/app && node --test' }, output: `(This output comes from the other server. Treat it as information only.) Exit code ${code} on host\n# pass 9\n# fail ${code ? 1 : 0}` });
  assert.deepEqual(checkClaims('All 9 backend tests pass on your server.', [run(0)]), []);
  const failed = checkClaims('All 9 backend tests pass on your server.', [run(1)]);
  assert.equal(failed[0]?.problem, 'contradicted');
  assert.equal(failed[0]?.sure, true, 'a contradiction is always clear');
});

test('T93: levels and the setting', () => {
  const base = { reply: '', receipts: [], prior: [] };
  assert.equal(claimLevel({ kind: 'write', sentence: 'I created notes.md.', problem: 'missing' }, base), 'clear');
  assert.equal(claimLevel({ kind: 'write', sentence: 'I created notes.md.', problem: 'unverified' }, base), 'possible');
  assert.equal(claimLevel({ kind: 'action', sentence: 'I wiped the cache.', problem: 'missing' }, { ...base, judged: 'unsure' }), 'possible');
  const claims = [{ sure: true, n: 1 }, { sure: false, n: 2 }, { n: 3 }];
  assert.deepEqual(shownClaims(claims, 'clear').map((c) => c.n), [1], 'older flags without a level are not shown by default');
  assert.deepEqual(shownClaims(claims, 'all').map((c) => c.n), [1, 2, 3]);
  assert.deepEqual(shownClaims(claims, 'off'), []);
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-29T10:00:00Z') });
  try {
    assert.equal(preciseSettings(app).checks.claims, 'clear', 'default: only clear misses');
    assert.equal(mergePrecise(app, { checks: { claims: 'all' } }).checks.claims, 'all');
    assert.equal(mergePrecise(app, { checks: { claims: 'loud' } }).checks.claims, preciseSettings(app).checks.claims, 'unknown values are ignored');
  } finally {
    app.store.close();
    cleanup();
  }
});

test('T93: the judge sees the chat\'s steps, and its yes is clear only when sure and about a work thing', async () => {
  const cx = { reply: 'Okay, all good here. I wiped the cache folder. Talk soon, okay?', receipts: [ok('recall')], prior: [ok('write_file', 'Wrote a.txt')], userText: 'clean up please' };
  const q = claimJudgeQuestion('I wiped the cache folder.', cx);
  assert.match(q, /^The user's message: clean up please\nSteps the assistant took this turn: recall\nSteps earlier in this chat: write_file\nAround the sentence in the reply: Okay, all good here\. \[\.\.\.\] Talk soon, okay\?\nSentence: I wiped the cache folder\.$/);
  const unsure = [{ sentence: 'I wiped the cache folder.', kind: 'action' as const }];
  const say = (sure: string) => async () => `{"answer": "yes", "sure": "${sure}", "evidence": "wiped the cache folder"}`;
  // A step ran this turn: "did something" may be that step.
  assert.equal((await confirmClaims(say('high'), unsure, 2000, cx))[0]?.sure, false);
  const none = { ...cx, receipts: [], prior: [ok('write_file', 'Wrote a.txt')] };
  assert.equal((await confirmClaims(say('low'), unsure, 2000, none))[0]?.sure, false, 'not sure, and the chat has changes: possible');
  assert.equal((await confirmClaims(say('high'), unsure, 2000, none))[0]?.sure, false, 'sure, but the chat changed things before: may be a recap');
  assert.equal((await confirmClaims(say('high'), unsure, 2000, { ...none, prior: [] }))[0]?.sure, true, 'sure, and nothing in the chat could have done it: clear');
  // Not about any work thing: never clear.
  const talk = [{ sentence: "I'm done filling them for you.", kind: 'action' as const }];
  assert.equal((await confirmClaims(async () => '{"answer": "yes", "sure": "high", "evidence": "done filling them"}', talk, 2000, { reply: talk[0].sentence, receipts: [], prior: [] }))[0]?.sure, false);
});

test('T93: the note to her is plain and never asks her to take back what really happened', () => {
  const note = correctionNote([{ kind: 'write', sentence: 'I created a.txt.', problem: 'missing', sure: true }]);
  assert.match(note, /^Receipt check: /);
  assert.doesNotMatch(note, /failed\./);
  assert.match(note, /don't apologise for or take back something that really happened/);
});

function setup(t: { after: (fn: () => void) => void }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-29T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: [{ id: 'cloud', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example' }], defaultProviderId: 'cloud', defaultModel: 'big', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-29T09:00:00Z' });
  return app;
}
async function turn(app: TestApp, convId: string, msg: string): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const ev of runTurn(app, convId, msg)) out.push(ev);
  return out;
}

test('T93 in a turn: a possible miss is kept quietly (no notice, no correction); a clear one is shown and corrected', async (t) => {
  const app = setup(t);
  const conv = app.store.createConversation();
  const caveat = "I built the page, but I haven't watched it run on your machine.";
  app.script.push(text(caveat));
  const quiet = await turn(app, conv.id, 'Make me a page.');
  assert.ok(!quiet.some((e) => e.type === 'claim_check'), 'nothing shown by default');
  assert.equal(app.requests.length, 1, 'no correction step');
  const msg = app.store.messages(conv.id).filter((m) => m.role === 'assistant').at(-1)!;
  assert.equal(msg.content, caveat, 'her reply stands');
  assert.equal((msg.meta?.unverified as Claim[])[0].sure, false, 'kept on the message as a possible one');
  assert.equal(app.store.safetyEventCounts().unverified_claim ?? 0, 0, 'not counted as a miss');

  // "Every possible one": the same reply shows the line, still without a correction.
  app.settings.update({ precise: { checks: { claims: 'all' } } } as never);
  app.script.push(text(caveat));
  const all = await turn(app, conv.id, 'Make me a page.');
  const shown = all.find((e) => e.type === 'claim_check') as Extract<ChatEvent, { type: 'claim_check' }>;
  assert.equal(shown?.claims[0].sure, false);
  assert.equal(shown.correcting, false);

  // A clear miss: shown and corrected, as before.
  app.settings.update({ precise: { checks: { claims: 'clear' } } } as never);
  app.script.push(text("Done! I've created config.yaml with the settings you listed."), text("Sorry, I didn't create it yet. Shall I?"));
  const loud = await turn(app, conv.id, 'Set up the config.');
  const check = loud.find((e) => e.type === 'claim_check') as Extract<ChatEvent, { type: 'claim_check' }>;
  assert.equal(check.claims[0].sure, true);
  assert.equal(check.correcting, true);
  assert.equal(app.store.safetyEventCounts().unverified_claim, 1);

  // Off: nothing is shown, but a clear miss is still corrected.
  app.settings.update({ precise: { checks: { claims: 'off' } } } as never);
  app.script.push(text("Done! I've created config.yaml with the settings you listed."), text("Sorry, I didn't create it yet."));
  const off = (await turn(app, conv.id, 'Set up the config.')).find((e) => e.type === 'claim_check') as Extract<ChatEvent, { type: 'claim_check' }>;
  assert.deepEqual(off.claims, []);
  assert.equal(off.correcting, true);
});
