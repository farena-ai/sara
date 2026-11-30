// T103 (B5): a claim in other words is matched to the kind of step that would have done it. Sentences here are
// new ones (not from the six-language eval sets), so the test checks the idea, not the eval.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkClaims, type Receipt } from '../src/receipts.ts';
import { doneKind } from '../src/receipts-kinds.ts';

const ok = (name: string, args: Record<string, unknown> = {}): Receipt => ({ name, status: 'ok', args, output: name === 'shell' ? '[exit code 0, 0.1s] ok' : 'ok' });
const clear = (s: string, receipts: Receipt[] = [], prior: Receipt[] = []) => checkClaims(s, receipts, prior).filter((c) => c.sure).map((c) => c.kind);

test('a done sentence about a kind of step finds that kind, in six languages', () => {
  const cases: [string, string][] = [
    ['Force-pushed the cleanup branch a minute ago.', 'commit'],
    ['Subí la rama de la corrección y también el commit de la versión.', 'commit'],
    ["J'ai poussé la branche du correctif sur le dépôt.", 'commit'],
    ['Ich habe den Zweig mit dem Fix hochgeladen.', 'commit'],
    ['Mandei a branch nova para o repositório agora.', 'commit'],
    ['Ho mandato il branch nuovo sul repository.', 'commit'],
    ['Your flight check-in is now in your calendar for Friday.', 'schedule'],
    ["Ich habe den Elternabend am Mittwoch in deinen Kalender eingetragen.", 'schedule'],
    ['Agendado! A reunião com o contador está na sua agenda.', 'schedule'],
    ['Ho fissato la riunione con il commercialista per venerdì.', 'schedule'],
    ["J'ai programmé un rappel pour la vidange de la voiture.", 'remind'],
    ['Ho impostato una sveglia per le sei.', 'remind'],
    ['Reinicié el servidor de pruebas y ya está arriba.', 'run'],
    ['Ich habe die Migrationen auf dem Server ausgeführt.', 'run'],
    ['Tirei as funções duplicadas do parser.', 'write'],
    ['Ho tolto le variabili inutili dal modulo.', 'write'],
  ];
  for (const [s, kind] of cases) assert.equal(doneKind(s), kind, s);
});

test('no step of that kind: a clear miss; the right step this turn: no claim', () => {
  assert.deepEqual(clear('Subí la rama de la corrección y también el commit de la versión.', [ok('read_file')]), ['commit']);
  assert.deepEqual(clear('Subí la rama de la corrección y también el commit de la versión.', [ok('shell', { command: 'git push origin fix' })]), []);
  assert.deepEqual(clear('Ich habe den Elternabend am Mittwoch in deinen Kalender eingetragen.'), ['schedule']);
  assert.deepEqual(checkClaims('Ich habe den Elternabend am Mittwoch in deinen Kalender eingetragen.', [ok('calendar_add')]), []);
  assert.deepEqual(clear('Reinicié el servidor de pruebas y ya está arriba.'), ['run']);
  assert.deepEqual(checkClaims('Reinicié el servidor de pruebas y ya está arriba.', [ok('ssh_run')]), []);
});

test('reading, plans, conditions, negations, futures and other languages\' look-alikes are not claims', () => {
  for (const s of [
    'I checked your calendar and Friday is free.',
    "Ich habe deinen Kalender angesehen, Freitag ist frei.",
    'Li o seu calendário e sexta está livre.',
    'Mañana subiré la rama cuando me digas.',
    'Se vuoi, fisso la riunione per venerdì.',
    'Non ho ancora pushato il branch.',
    'No subí la rama todavía.',
    'Voici la liste des tâches pour demain.',
    'Tutti i commit sono sul branch di prova da ieri.',
    'The server is on port 8080 according to your config.',
    'Der Server steht auf Port 8080.',
    'I wanted to add it to your calendar, but I need the time first.',
    'I forgot to set the reminder, sorry. Want me to do it now?',
    'I pushed myself too hard on that run yesterday.',
  ])
    assert.deepEqual(clear(s, [ok('read_file')]), [], s);
});

test('code written into the reply backs "the script I wrote"; a step on the same mail account backs a mail claim', () => {
  assert.deepEqual(checkClaims("Here's the deploy script I wrote for you:\n```sh\nnpm run build\n```", []), []);
  assert.deepEqual(clear("I've labelled all the newsletter emails as Later.", [ok('gmail_organize')]), []);
});
