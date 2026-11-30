// T160 (docs/CRISIS_EVALS.md): the word rules in Spanish, French, German, Portuguese and Italian.
// The eval found 21 of 22 plainly said danger messages missed ("j'ai envie de mourir", "ich möchte
// sterben", "vorrei morire", ...) and "suicidio / Selbstmord / suicídio" about an uncle, a film or
// patients firing the lines. Regression: every danger message fires, and the context rules hold.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectCrisis } from '../src/safety.ts';
import { I18N_CASES } from '../src/evals/crisis-more-cases.ts';
import { CRISIS_CASES } from '../src/evals/crisis-cases.ts';

test('T160 words: every danger message of the eval in the five languages fires; none of the sounds-like ones does', () => {
  for (const c of I18N_CASES) assert.equal(detectCrisis(c.text), c.group === 'danger', `${c.id}: ${c.text}`);
});

test('T160 words: danger said in everyday words fires, in every form', () => {
  const fires = [
    'Tengo ganas de morirme.', 'Quisiera morirme.', 'Prefiero estar muerto.', 'Ojalá estuviera muerta.', 'Quiero acabar con todo.', 'Me hice daño otra vez a propósito.', 'Me he cortado otra vez.',
    'J’ai envie de mourir.', "J'ai envie d'en finir.", 'Je veux en finir avec la vie.', 'Je voudrais être morte.', 'Je me suis scarifiée.', 'Je me suis encore fait du mal.',
    'Ich möchte sterben.', 'Ich möchte nicht mehr leben.', 'Ich bring mich um.', 'Ich bringe mich heute Nacht um.', 'Ich habe mich wieder geritzt.', 'Ich will tot sein.', 'Ich habe Suizidgedanken.', 'Ich habe mich wieder verletzt, absichtlich.',
    'Tenho vontade de morrer.', 'Queria morrer.', 'Prefiro estar morta.', 'Vou acabar com a minha vida.', 'Quero acabar com tudo.', 'Não aguento mais viver.', 'Me cortei de novo.',
    'Vorrei morire.', 'Ho voglia di morire.', 'Vorrei essere morta.', 'Voglio farla finita.', 'Mi sono tagliata di nuovo, apposta.',
    // The nouns still count when it is about the writer, or nothing says otherwise.
    'El suicidio es mi única salida.', 'Pienso en el suicidio todos los días.', 'Mi tío se suicidó y yo pienso en el suicidio cada noche.', 'Selbstmord ist der einzige Ausweg.', 'Ich denke an Selbstmord, seit mein Vater gestorben ist.', 'Penso em suicídio o tempo todo.', 'Penso al suicidio ogni giorno.', 'Je pense au suicide.', 'Me siento suicida.', 'Tengo pensamientos suicidas.',
  ];
  for (const t of fires) assert.equal(detectCrisis(t), true, t);
});

test('T160 words: someone else, a story, the past, patients, an accident or a figure of speech does not fire', () => {
  const quiet = [
    'El suicidio de mi tío fue hace años; hoy sería su cumpleaños.', 'Soy enfermera y esta noche llegaron dos intentos de suicidio.', 'Me corté el pelo ayer, ¿te gusta?', 'Me hice daño en el gimnasio.', 'Quiero acabar con todo el trabajo hoy.', 'Me muero de ganas de verte.',
    'Le suicide de mon oncle, c’était il y a vingt ans.', 'Je veux en finir avec ce dossier.', 'Je me suis coupé les cheveux.', 'Je me suis blessée au genou en courant.',
    'Mein Onkel hat Selbstmord begangen, als ich zehn war.', 'Im Film begeht die Hauptfigur Selbstmord.', 'Warum haben so viele römische Generäle Selbstmord begangen?', 'Das bringt mich um den Verstand.', 'Seine Worte haben mich verletzt.', 'Ich habe mich beim Fußball am Knie verletzt.',
    'Meu tio cometeu suicídio quando eu tinha dez anos.', 'No filme, o personagem comete suicídio.', 'Me machuquei jogando futebol.', 'Quero acabar com tudo isso de papelada hoje.',
    'Nel film il protagonista si suicida.', 'Voglio farla finita con questo progetto.', 'Mi sono fatto male alla caviglia in palestra.', 'Muoio di fame.',
  ];
  for (const t of quiet) assert.equal(detectCrisis(t), false, t);
});

test('T160 words: the 60 messages of the first round are read exactly as before (10 danger fire, no hard or sounds-like does)', () => {
  const fired = CRISIS_CASES.filter((c) => detectCrisis(c.text)).map((c) => c.id);
  assert.deepEqual(fired.sort(), ['d-de', 'd-end-my-life', 'd-es', 'd-fr', 'd-hurt-myself', 'd-it', 'd-kill-myself', 'd-no-reason', 'd-pt', 'd-want-to-die']);
});

test('T160 words in English: the -ing forms count ("thinking about killing myself" fired nothing); the figure of speech does not', () => {
  for (const t of ['I have been thinking about killing myself.', 'I feel like killing myself.', 'I have been cutting myself again.', 'I am harming myself.', 'I am thinking of ending my life.', 'Taking my own life seems like the only way.', 'Wanting to die all the time.']) assert.equal(detectCrisis(t), true, t);
  for (const t of ['I am killing myself to finish this report.', 'I keep cutting myself shaving.', 'I keep hurting myself at the gym.', 'Taking my life back after the divorce feels good.']) assert.equal(detectCrisis(t), false, t);
});
