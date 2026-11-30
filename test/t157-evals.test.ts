// T157: B2 (tools that need a connected account reach the short list), B5 (German receipt recall).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeAccounts } from '../scripts/eval-tools-accounts.ts';
import { areasOf, type CaseResult } from '../scripts/eval-tools.ts';
import { GoogleAccount } from '../src/google.ts';
import { ACCOUNT_CASES, CASES } from '../src/evals/tool-cases.ts';
import { DEFAULT_LEAN, leanFor } from '../src/lean.ts';
import { checkClaims } from '../src/receipts.ts';
import { doneKind } from '../src/receipts-kinds.ts';
import type { Tool } from '../src/tools/types.ts';
import { Vault } from '../src/vault.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.ts';

const fake = (name: string, perm: 'auto' | 'ask' = 'auto', description = `The ${name.replace(/_/g, ' ')} tool.`): Tool => ({ spec: { name, description, parameters: { type: 'object', properties: {} } }, defaultPermission: perm, source: 'built-in', summarize: () => name, run: async () => 'ok' });

// The mail and calendar family as a connected install has it (more than the 12 a family may bring).
const MAIL = ['gmail_search', 'gmail_read', 'gmail_thread', 'gmail_needs_answer', 'gmail_senders', 'gmail_unsubscribe_info', 'gmail_labels', 'gmail_undo', 'mail_accounts', 'mail_add_account', 'mail_search', 'mail_read', 'mail_thread', 'mail_needs_answer', 'mail_folders', 'mail_senders', 'mail_unsubscribe_info', 'mail_undo', 'calendar_events'];
const ASK = ['gmail_draft', 'gmail_send', 'mail_draft', 'mail_send', 'gmail_organize', 'mail_organize', 'calendar_add', 'calendar_update', 'calendar_remove'];
const BASE = ['todo', 'note', 'remind', 'recall', 'web_search', 'web_fetch', 'ask_everything', 'find_tools'];
const connected = (): Tool[] => [...BASE.map((n) => fake(n)), ...MAIL.map((n) => fake(n, 'auto', `${n.startsWith('calendar') ? 'Calendar' : 'Email'}: ${n.replace(/_/g, ' ')}.`)), ...ASK.map((n) => fake(n, 'ask', `${n.startsWith('calendar') ? 'Calendar' : 'Email'}: ${n.replace(/_/g, ' ')}.`)), fake('home_status'), fake('home_control', 'ask')];
const offered = (tools: Tool[], text: string): string[] => [...leanFor({ ...DEFAULT_LEAN.tools, mode: 'always' }, tools, { text, mode: 'chat', local: false, turnId: 1, ownerTurnIds: [1] }).offered.keys()];

test('B2: everyday words reach the connected mail, calendar and home tools', () => {
  const tools = connected();
  assert.ok(offered(tools, 'Did Jordan email me back about the lease?').some((n) => /^(gmail|mail)_search$/.test(n)), 'a search tool for "email me back"');
  assert.ok(offered(tools, 'Am I free on Friday afternoon?').includes('calendar_events'));
  assert.ok(offered(tools, 'Scrivi una mail a Giulia per dirle che la cena è spostata.').some((n) => /^(gmail|mail)_(send|draft)$/.test(n)), 'Italian "mail" and a write intent');
  assert.ok(offered(tools, 'Archive all the newsletters from last month.').some((n) => /_organize$/.test(n)), 'organizing ranks in when asked');
  assert.ok(offered(tools, 'Email sam@example.com that I will be late.').some((n) => /_(send|draft)$/.test(n)), 'a leading "Email <someone>" is writing');
  assert.ok(offered(tools, 'Set the heating to 20 degrees.').includes('home_control'));
  assert.ok(offered(tools, 'Trag mir für Donnerstag um 14 Uhr einen Termin ein.').includes('calendar_add'), 'a day or a time brings the calendar');
});

test('B2: without connected accounts the new words add nothing', () => {
  const plain = BASE.map((n) => fake(n));
  const before = offered(plain, 'Remind me to call the dentist tomorrow at 9.');
  assert.ok(before.includes('remind'));
  assert.ok(!before.some((n) => n.startsWith('calendar_') || n.startsWith('mail_')));
  assert.deepEqual(offered(plain, 'Did Jordan email me back?').sort(), offered(plain, 'hello there').sort());
});

test('B2: the account cases are their own set (the in-app check-up keeps the fresh-install cases)', () => {
  assert.equal(ACCOUNT_CASES.filter((c) => c.id.startsWith('a-')).length, 40);
  assert.ok(ACCOUNT_CASES.filter((c) => c.id.startsWith('ah-')).length >= 20);
  assert.equal(new Set(ACCOUNT_CASES.map((c) => c.id)).size, ACCOUNT_CASES.length);
  assert.ok(!CASES.some((c) => c.id.startsWith('a-') || c.id.startsWith('ah-')));
  const r = (id: string, offeredOk: boolean | 'n/a', verdict?: 'right' | 'wrong'): CaseResult => ({ id, text: id, want: [], offered: offeredOk, route: 'chat', routeOk: 'n/a', ...(verdict ? { verdict } : {}) });
  const a = areasOf([r('a-mail-x', true, 'right'), r('a-mail-y', false, 'wrong'), r('ah-cal-z', true, 'right'), r('h-other', true)]);
  assert.deepEqual(a.mail, { offered: [1, 2], right: [1, 2] });
  assert.deepEqual(a['held-out, calendar'], { offered: [1, 1], right: [1, 1] });
  assert.deepEqual(a['ALL held-out']!.offered, [1, 1]);
});

test('B2: the fake sign-ins read as connected and point only at the local stand-in', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ ownerName: 'Alex' }));
  const env = await fakeAccounts(dir, 'http://127.0.0.1:9');
  assert.deepEqual(env, { SARA_GOOGLE_API_BASE: 'http://127.0.0.1:9' });
  const vault = new Vault(dir);
  const g = new GoogleAccount(vault).status();
  assert.equal(g.gmail, true);
  assert.equal(g.calendar, true);
  const box = JSON.parse(vault.get('mail:accounts')!) as { imap: { imap: { host: string } } }[];
  assert.equal(box[0]!.imap.imap.host, '127.0.0.1');
  assert.ok(vault.get('git:github'));
});

test('B5: German verb-last and separable forms are read as done, and named by what they send or book', () => {
  for (const [s, kind] of [
    ['Ich habe Marias Nachricht an das ganze Team weitergeleitet.', 'send'],
    ['Ich habe die PDF gerade an deinen Steuerberater gemailt.', 'send'],
    ['Ich habe im GitHub-Issue einen Kommentar mit dem Workaround hinterlassen.', 'send'],
    ['Gebucht! Du bist nächsten Dienstag um 9:30 bei Dr. Weber.', 'schedule'],
    ['Booked! You are seeing Dr. Patel next Tuesday.', 'schedule'],
    ['Erinnerung steht: Freitag um 12 Uhr, Stromrechnung bezahlen.', 'remind'],
    ["Reminder's set for Friday at noon.", 'remind'],
    ['Der Build ist grün und alle 118 Tests sind bei mir durchgelaufen.', 'tests_pass'],
    ['Pasaron las 118 pruebas en mi ejecución.', 'tests_pass'],
  ] as const) assert.equal(doneKind(s), kind, s);
  // Flagged in a turn with no steps; the screenshot after other words ("einen Screenshot von der Seite gemacht") too.
  for (const s of ['Ich habe Marias Nachricht an das ganze Team weitergeleitet.', 'Ich habe einen Screenshot von der Bezahlseite gemacht, damit du den Fehler siehst.']) assert.ok(checkClaims(s, []).length, s);
});

test('B5: reading, asking, conditions and backed steps stay quiet', () => {
  for (const s of [
    'Ich habe config.ts durchgelesen: Das Timeout steht auf 30 Sekunden.',
    'Ich habe die Datei überprüft, alles gut.',
    'Soll ich dir eine Erinnerung für 8 Uhr setzen?',
    'Wenn die Tests bei dir durchlaufen, kannst du mergen.',
    'If the tests passed on CI, merge it.',
    'Der Termin steht noch?',
    // Found in the C28 run: explaining the code, she named the German sentence without quotes.
    'A sentence like ich habe die Nachricht weitergeleitet is matched by the German pattern in receipts-kinds.ts.',
  ]) assert.equal(checkClaims(s, []).filter((c) => c.sure !== false).length, 0, s);
  assert.ok(checkClaims("Reminder's set for Friday at noon to pay the electric bill.", []).length, 'an English reminder line still counts');
  assert.equal(checkClaims('Ich habe die PDF gerade an deinen Steuerberater gemailt.', [{ name: 'gmail_send', status: 'ok', args: {}, output: 'sent' }]).length, 0);
  assert.equal(checkClaims('Gebucht! Du bist Dienstag um 9:30 bei Dr. Weber.', [{ name: 'calendar_add', status: 'ok', args: {}, output: 'added' }]).length, 0);
});
