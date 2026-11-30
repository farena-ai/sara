// T158 (E3): translated strings about her agree with a he/they companion in all five languages (with a
// checker that finds the ones that don't), and the remaining error classes of BACKLOG item 5 reach the
// owner in his language.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AGREE_LANGS, agreementGaps, loadDict } from '../scripts/i18n-agreement.ts';
import { placeholders } from '../scripts/i18n-extract.ts';
import { applyAllowed, CheckupError } from '../src/hands-checkup.ts';
import { errorText, keyedText, tr } from '../src/i18n.ts';
import { selectPronoun, type Identity } from '../src/identity.ts';
import { parseSearch, SearchWordsError } from '../src/mail/search.ts';
import { ManifestError, parseManifest } from '../src/plugins/manifest.ts';

const HE: Identity = { name: 'Sara', pronouns: 'he' };
const THEY: Identity = { name: 'Alex', pronouns: 'they' };
const SHE: Identity = { name: 'Sara', pronouns: 'she' };

/** What the app or a bridge shows for an error message: its template looked up, the values filled. */
function shown(message: string, lang: string): string {
  const k = keyedText(message);
  return errorText(k ? { message, key: k.key, params: k.params } : { message }, lang);
}
function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('did not throw');
}

test('T158: no translated string about her still says "she" for a he companion (checker, all five languages)', () => {
  for (const l of AGREE_LANGS) {
    const gaps = agreementGaps(l);
    assert.deepEqual(
      gaps.slice(0, 5).map((g) => `[${g.words.join(', ')}] ${g.en.slice(0, 80)} → ${g.shown.slice(0, 120)}`),
      [],
      `${l}: ${gaps.length} strings (node scripts/i18n-agreement.ts ${l} --list; add a {p, select} or, if the word is not about her, --allow-rest)`,
    );
  }
});

test('T158: the checker finds a she-form the app would show a he companion, and lets a variant through', () => {
  const dict = { 'She never changes them.': 'Sie ändert sie nie.', 'Her reply': '{p, select, she {Ihre} he {Seine} other {Die}} Antwort' };
  const gaps = agreementGaps('de', dict, {});
  assert.deepEqual(gaps.map((g) => g.en), ['She never changes them.']);
  // The sentence-start rule already makes "Er"; the second "sie" (them) is what is left to read.
  assert.deepEqual(gaps[0].words, ['sie']);
  assert.deepEqual(agreementGaps('de', dict, { de: { 'She never changes them.': ['sie'] } }), [], 'a word a reader checked is let through');
  // Only the words read: a new "ihr" in the same string is still found.
  assert.equal(agreementGaps('de', { 'She never changes them.': 'Sie ändert sie nie, ihr Wort.' }, { de: { 'She never changes them.': ['sie'] } }).length, 1);
  // French "elle est prête" is handled by the general rule; an adjective further on is not.
  assert.equal(agreementGaps('fr', { 'She is ready.': 'Elle est prête.' }, {}).length, 0);
  assert.deepEqual(agreementGaps('fr', { 'She is here, busy.': 'Elle est là, occupée.' }, {})[0].words, ['occupée']);
  assert.equal(agreementGaps('es', { 'Sara is ready.': 'Sara está {p, select, she {lista} other {listo}}.' }, {}).length, 0);
  assert.equal(agreementGaps('it', { 'Plain words.': 'Lei è pronta.' }, {}).length, 0, 'strings whose English is not about her are not read');
});

test('T158: every pronoun choice resolves for she, he and they, keeps the {placeholders} and markup outside', () => {
  for (const l of AGREE_LANGS) {
    for (const [en, v] of Object.entries(loadDict(l))) {
      if (typeof v !== 'string' || !v.includes(', select,')) continue;
      for (const p of ['she', 'he', 'they'] as const) {
        const out = selectPronoun(v, p);
        assert.ok(!out.includes(', select,'), `${l} ${p}: ${en}`);
        assert.deepEqual(placeholders(out), placeholders(en), `${l} ${p} placeholders: ${en}`);
      }
    }
  }
});

test('T158: German strings about her follow a he or they companion beyond setup and chat headers', () => {
  const key = 'Sara may read your Desktop, Documents and Downloads here now. She never changes them.';
  assert.equal(tr(key, 'de', undefined, SHE), 'Sara darf hier jetzt deinen Desktop, deine Dokumente und Downloads lesen. Sie ändert sie nie.');
  assert.equal(tr(key, 'de', undefined, HE), 'Sara darf hier jetzt deinen Desktop, deine Dokumente und Downloads lesen. Er ändert sie nie.');
  assert.doesNotMatch(tr(key, 'de', undefined, THEY), /\bSie ändert\b/);
  for (const [en, de, shes] of [
    ['How do I choose which mailbox she uses first?', /\ber zuerst\b/, /\bsie zuerst\b/],
    ['Keep it in her library first.', /\bseiner Bibliothek\b/, /\bihrer Bibliothek\b/],
  ] as const) {
    assert.match(tr(en, 'de', undefined, HE), de, en);
    assert.match(tr(en, 'de', undefined, SHE), shes, `${en} (she)`);
    assert.doesNotMatch(tr(en, 'de', undefined, THEY), shes, `${en} (they)`);
  }
});

test('T158: Romance strings about her agree with a he companion (adjectives, clitics, "by herself")', () => {
  const romance = ['fr', 'es', 'it', 'pt-BR'] as const;
  for (const l of romance) {
    let checked = 0;
    const d = loadDict(l);
    for (const [en, v] of Object.entries(d)) {
      if (!v.includes(', select,') || !/\b(she|her|herself)\b/i.test(en)) continue;
      const he = tr(en, l, undefined, HE);
      const she = tr(en, l, undefined, SHE);
      if (he !== she) checked++;
    }
    assert.ok(checked > 20, `${l}: only ${checked} strings change for a he companion`);
  }
});

test('T158: mail search, check-up and plugin errors show in the owner language', () => {
  const groups = thrown(() => parseSearch('from:a OR from:b'));
  assert.ok(groups instanceof SearchWordsError);
  assert.match(shown(groups.message, 'de'), /Gmail/);
  assert.notEqual(shown(groups.message, 'de'), groups.message);
  const dates = thrown(() => parseSearch('hello', { dates: 'the blue moon' }));
  assert.equal(dates.message, 'I couldn\'t read the dates "the blue moon".');
  for (const l of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    const out = shown(dates.message, l);
    assert.notEqual(out, dates.message, l);
    assert.match(out, /the blue moon/, `${l}: the value stays as it came`);
  }
  const off = thrown(() => applyAllowed('startup.disable', 'x', undefined));
  assert.ok(off instanceof CheckupError);
  assert.equal(off.message, 'Run the check-up first: changes are only for what this computer found.');
  assert.notEqual(shown(off.message, 'it'), off.message);
  const bad = thrown(() => parseManifest({ manifest: 1, id: 'Bad Id' }, { saraVersion: '9.0.0' }));
  assert.ok(bad instanceof ManifestError);
  assert.notEqual(shown(bad.message, 'fr'), bad.message, bad.message);
  // English stays English.
  assert.equal(shown(dates.message, 'en'), dates.message);
});
