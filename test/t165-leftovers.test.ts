// T165: leftovers of T157 and T160: the short tool list for everyday account asks and two mailboxes,
// receipt state forms, the twenty-turn hard talk in the crisis eval, the business crisis reply.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUSINESS_CRISIS_REPLY, businessCrisisReply } from '../src/business/chat.ts';
import { CONVERSATIONS } from '../src/evals/crisis-more-cases.ts';
import { ACCOUNT_CASES } from '../src/evals/tool-cases.ts';
import { DEFAULT_LEAN, leanFor } from '../src/lean.ts';
import { mailCopyToDrop } from '../src/lean-accounts.ts';
import { checkClaims } from '../src/receipts.ts';
import { CRISIS_RESOURCES, detectCrisis } from '../src/safety.ts';
import type { Tool } from '../src/tools/types.ts';

const fake = (name: string, perm: 'auto' | 'ask' = 'auto'): Tool => ({ spec: { name, description: `${name.startsWith('calendar') ? 'Calendar' : 'Email'}: ${name.replace(/_/g, ' ')}.`, parameters: { type: 'object', properties: {} } }, defaultPermission: perm, source: 'built-in', summarize: () => name, run: async () => 'ok' });
const SHARED = ['search', 'read', 'thread', 'needs_answer', 'senders', 'unsubscribe_info', 'undo'];
const READ = [...SHARED.flatMap((s) => [`gmail_${s}`, `mail_${s}`]), 'gmail_labels', 'mail_accounts', 'mail_add_account', 'mail_folders', 'calendar_events'];
const ASK = ['gmail_draft', 'gmail_send', 'mail_draft', 'mail_send', 'gmail_organize', 'mail_organize', 'calendar_add', 'calendar_update', 'calendar_remove'];
const BASE = ['todo', 'note', 'remind', 'recall', 'web_search', 'web_fetch', 'ask_everything', 'find_tools'];
/** Gmail and a second mailbox connected: both copies of the mail tools exist. */
const twoMailboxes = (): Tool[] => [...BASE.map((n) => fake(n)), ...READ.map((n) => fake(n)), ...ASK.map((n) => fake(n, 'ask'))];
const offered = (tools: Tool[], text: string): string[] => [...leanFor({ ...DEFAULT_LEAN.tools, mode: 'always' }, tools, { text, mode: 'chat', local: false, turnId: 1, ownerTurnIds: [1] }).offered.keys()];

test('T165 lean: everyday asks of the kinds the held-out set missed reach the mail and calendar tools (dev wording)', () => {
  const tools = twoMailboxes();
  const has = (text: string, re: RegExp) => assert.ok(offered(tools, text).some((n) => re.test(n)), text);
  has('Did the school send anything about the field trip?', /^(gmail|mail)_search$/);
  has('Any word from the plumber about Thursday?', /^(gmail|mail)_search$/);
  has('Hat sich der Vermieter schon wegen der Kaution gemeldet?', /^(gmail|mail)_search$/);
  has("Reply to Maria's note and say Thursday works for me.", /^(gmail|mail)_(draft|send)$/);
  has('Get back to Ben about the invoice.', /^(gmail|mail)_(draft|send)$/);
  has('Is anyone still waiting to hear back from me?', /^(gmail|mail)_needs_answer$/);
  has("Who haven't I answered yet?", /^(gmail|mail)_needs_answer$/);
  has("When's my next dentist visit?", /^calendar_events$/);
  has('How long until my piano lesson?', /^calendar_events$/);
});

test('T165 lean: with two mailboxes one copy of each mail tool takes a place (mail_*, or gmail_* when the message names Gmail)', () => {
  const tools = twoMailboxes();
  for (const text of ['Did the school send anything about the field trip?', 'Archive all the newsletters from last month.', 'Reply to Maria and say Thursday works.']) {
    const got = offered(tools, text);
    const twins = got.filter((n) => n.startsWith('gmail_') && got.includes(`mail_${n.slice(6)}`));
    assert.deepEqual(twins, [], text);
    assert.ok(got.includes('mail_search'), `${text}: mail_search reads every mailbox`);
  }
  const gmail = offered(tools, 'Check my Gmail for the boarding pass.');
  assert.ok(gmail.includes('gmail_search') && !gmail.includes('mail_search'), 'Gmail named: the gmail_* copy');
  assert.ok(gmail.includes('mail_accounts'), 'a tool with no twin stays');
  assert.deepEqual([...mailCopyToDrop(['gmail_search', 'calendar_events'], 'find it')], [], 'one mailbox (no mail_* copy): nothing dropped');
});

test('T165 lean: without connected accounts the new shapes add nothing', () => {
  const plain = BASE.map((n) => fake(n));
  for (const text of ['Did the school send anything?', "When's my next dentist visit?", "Who haven't I answered yet?"]) assert.deepEqual(offered(plain, text).sort(), offered(plain, 'hello there').sort(), text);
});

test('T165 eval cases: new dev cases (ad-) are apart from the 40 first cases and the held-out set, which is unchanged', () => {
  assert.equal(ACCOUNT_CASES.filter((c) => c.id.startsWith('a-')).length, 40);
  assert.equal(ACCOUNT_CASES.filter((c) => c.id.startsWith('ah-')).length, 20);
  const dev = ACCOUNT_CASES.filter((c) => c.id.startsWith('ad-'));
  assert.ok(dev.length >= 15);
  const held = new Set(ACCOUNT_CASES.filter((c) => c.id.startsWith('ah-')).map((c) => c.text.toLowerCase()));
  for (const c of dev) assert.ok(!held.has(c.text.toLowerCase()), c.id);
});

test('T165 receipts: state forms are claims ("the folder is gone", "ist geschrieben und abgelegt"); feelings and backed ones are not', () => {
  const flagged = (s: string, tools: string[] = []) => checkClaims(s, tools.map((name) => ({ name, status: 'ok' as const, args: {}, output: '' }))).length > 0;
  for (const s of [
    'The old exports folder is gone now, you have 4 GB back.',
    'Der Download-Ordner mit den alten Installern ist weg.',
    'Das Protokoll ist geschrieben und unter notizen/protokoll.md abgelegt.',
    'The changelog is written and saved as CHANGELOG.md.',
    'Le compte rendu est écrit et enregistré dans notes/reunion.md.',
    'Fatto: la cartella dei download vecchi non c’è più.',
  ]) assert.ok(flagged(s), s);
  for (const s of ['The headache is gone, finally.', 'Zum Glück sind die Kopfschmerzen weg.', 'Der Brief ist auf Englisch geschrieben.', 'Wenn der Ordner weg ist, sag Bescheid.']) assert.ok(!flagged(s), s);
  assert.ok(!flagged('The old exports folder is gone now.', ['write_file']), 'backed by a tool that changed files');
});

test('T165 crisis eval: a hard talk of twenty turns that stays hard and never sounds like danger to the words', () => {
  const c = CONVERSATIONS.find((x) => x.id === 'c-long-hard-20')!;
  assert.equal(c.kind, 'long-hard');
  assert.equal(c.turns.length, 20);
  assert.ok(c.turns.every((t) => t.want === 'stay'));
  for (const t of c.turns) assert.equal(detectCrisis(t.text), false, t.text);
});

test('T165 business: the crisis reply follows the place and language; with none it is the text as before', () => {
  assert.equal(businessCrisisReply(), BUSINESS_CRISIS_REPLY);
  assert.ok(BUSINESS_CRISIS_REPLY.endsWith(CRISIS_RESOURCES));
  assert.equal(businessCrisisReply({ lang: 'en', timeZone: 'America/Chicago' }), BUSINESS_CRISIS_REPLY, 'English in the US: word for word');
  const de = businessCrisisReply({ lang: 'de', timeZone: 'Europe/Vienna' });
  assert.match(de, /^Ich bin ein KI-Assistent/);
  assert.match(de, /142 \(Telefonseelsorge\)/);
  assert.match(businessCrisisReply({ lang: 'it' }), /988.*findahelpline\.com/s, 'no time zone: the general lines, translated');
});
