// T147 (E3): the last English-only errors the owner sees go through the translation path (enf()/en()
// keys the app and the bridges look up), and translated words agree with a he/they companion.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { errorText, keyedText, tr } from '../src/i18n.ts';
import { personalizeTranslation, selectPronoun, type Identity } from '../src/identity.ts';
import { PrivateLocalError } from '../src/net-guard.ts';
import { friendlyHttpError, missingModel } from '../src/providers/types.ts';
import { shareRefusal } from '../src/share.ts';
import { cleanHost, SshError } from '../src/ssh.ts';
import type { Conversation } from '../src/store.ts';

const I18N = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'i18n');
const LANGS = ['es', 'fr', 'de', 'pt-BR', 'it'] as const;
const dict = (l: string) => JSON.parse(readFileSync(join(I18N, `${l}.json`), 'utf8')) as Record<string, string>;

/** What the app or a bridge shows for an error message: its template looked up, the values filled. */
function shown(message: string, lang: string): string {
  const k = keyedText(message);
  return errorText(k ? { message, key: k.key, params: k.params } : { message }, lang);
}

test('T147: provider errors keep their English and show in the owner language', () => {
  const m = friendlyHttpError('OpenAI', 401, 'Invalid API key');
  assert.equal(m, "OpenAI didn't accept the key or sign-in. Check it in Settings → Models & usage → OpenAI. (OpenAI said: Invalid API key)");
  const fr = shown(m, 'fr');
  assert.match(fr, /^OpenAI n’a pas accepté la clé/);
  assert.match(fr, /Réglages → Modèles et utilisation → OpenAI/);
  assert.match(fr, /\(OpenAI a répondu : Invalid API key\)$/, "the provider's own words stay as they came");
  assert.equal(shown(friendlyHttpError('xAI', 402, ''), 'de'), 'xAI braucht dafür Guthaben oder einen bezahlten Tarif.');
  assert.match(shown(friendlyHttpError('Anthropic', 529, 'Overloaded'), 'es'), /^Anthropic tuvo un problema por su parte \(HTTP 529\)/);
  assert.equal(shown(friendlyHttpError('Odd', 418, ''), 'it'), 'Odd ha risposto HTTP 418');
  const pull = missingModel('Ollama', 'qwen9:7b', '', true);
  assert.equal(pull, 'Ollama doesn\'t have the model "qwen9:7b". Pick another one in Settings → Models & usage, or download it with: ollama pull qwen9:7b.');
  assert.equal(shown(pull, 'pt-BR'), 'Ollama não tem o modelo "qwen9:7b". Escolha outro em Configurações → Modelos e uso, ou baixe com: ollama pull qwen9:7b.');
  // English stays English.
  assert.equal(shown(m, 'en'), m);
});

test('T147: SSH, private local mode and share refusals translate', () => {
  let err: unknown;
  try {
    cleanHost('-bad host');
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof SshError);
  assert.equal(shown(err.message, 'de'), 'Gib den Namen oder die IP-Adresse des Servers an, etwa server.example.com oder 192.168.1.20.');
  const blocked = new PrivateLocalError('example.com');
  assert.match(blocked.message, /^Blocked by private local mode: example\.com is not on this computer\./);
  assert.doesNotMatch(blocked.message, /\{brand\}|\bSara\b/, 'the product is named by BRAND, not as the companion');
  assert.match(shown(blocked.message, 'es'), /^Bloqueado por el modo local privado: example\.com no está en este ordenador\./);
  const conv = { partner: 'x', channel: 'web', private: false } as unknown as Conversation;
  const why = shareRefusal(conv, {});
  assert.equal(why, 'Chats with someone else are never shared.');
  assert.equal(shown(why!, 'it'), 'Le chat con un’altra persona non vengono mai condivise.');
});

test('T147: every {p, select} in the five languages resolves for she, he and they', () => {
  for (const l of LANGS) {
    for (const [k, v] of Object.entries(dict(l))) {
      if (typeof v !== 'string' || !v.includes(', select,')) continue;
      for (const p of ['she', 'he', 'they'] as const) {
        const out = selectPronoun(v, p);
        assert.ok(!out.includes(', select,'), `${l} "${k}" (${p}) left a select: ${out}`);
        assert.equal(out.split('{').length, out.split('}').length, `${l} "${k}" (${p}) has unbalanced braces`);
      }
    }
  }
});

const HE: Identity = { name: 'Sara', pronouns: 'he' };
const THEY: Identity = { name: 'Alex', pronouns: 'they' };
const SHE: Identity = { name: 'Sara', pronouns: 'she' };

test('T147: setup, chat and settings words agree with a he or they companion', () => {
  // German: no rule can tell "sie" (she / they / you) apart; the visible strings pick by pronoun.
  assert.equal(tr('With her', 'de', undefined, HE), 'Mit ihm');
  assert.equal(tr('With her', 'de', undefined, THEY), 'Mit Alex');
  assert.equal(tr('With her', 'de', undefined, SHE), 'Mit ihr');
  assert.equal(tr('How she works with you', 'de', undefined, HE), 'Wie er mit dir arbeitet');
  assert.equal(tr('She kept the title: the new one didn\'t pass her checks.', 'de', undefined, HE), 'Er hat den Titel behalten: Der neue hat seine Prüfungen nicht bestanden.');
  assert.equal(tr('She kept the title: the new one didn\'t pass her checks.', 'de', undefined, SHE), 'Sie hat den Titel behalten: Der neue hat ihre Prüfungen nicht bestanden.');
  // The last step of setup.
  assert.equal(tr('She is ready to go; change anything later.', 'es', undefined, HE), 'Está listo para ir; cambia lo que quieras después.');
  assert.equal(tr('She is ready to go; change anything later.', 'pt-BR', undefined, HE), 'Ele está pronto; mude o que quiser depois.');
  assert.equal(tr('She is ready to go; change anything later.', 'pt-BR', undefined, THEY), 'Alex está pronto; mude o que quiser depois.');
  assert.equal(tr('She is ready to go; change anything later.', 'it', undefined, SHE), 'È pronta per partire; cambia tutto in seguito.');
  assert.equal(tr('An address only she uses (a new account, or an alias on your domain)', 'fr', undefined, HE), 'Une adresse que lui seul utilise (un nouveau compte, ou un alias sur votre domaine)');
  // Clitics: Spanish/Italian/French object pronouns.
  assert.equal(tr('Let her finish this task', 'es', undefined, HE), 'Déjalo terminar esta tarea');
  assert.equal(tr('Let her finish this task', 'fr', undefined, HE), 'Le laisser finir cette tâche');
  assert.equal(tr('Ask her to really do it', 'it', undefined, HE), 'Chiedigli di farlo davvero');
});

test('T147: the general rules: headings, object pronouns, by herself, and never inside another word', () => {
  // A French heading starts with a capital preposition.
  assert.equal(personalizeTranslation('With her', 'Avec elle', HE, 'fr'), 'Avec lui');
  assert.equal(personalizeTranslation('With her', 'Avec elle', THEY, 'fr'), 'Avec Alex');
  // ... but the end of another word is not a preposition ("monde" ends in "de").
  assert.equal(personalizeTranslation('Her world', 'Le monde elle', HE, 'fr'), 'Le monde elle');
  // Portuguese "ela" as the object, with only "her" in the English.
  assert.equal(personalizeTranslation('Let her finish this task', 'Deixar ela terminar esta tarefa', HE, 'pt-BR'), 'Deixar ele terminar esta tarefa');
  assert.equal(personalizeTranslation('Sent. Check your chat with her.', 'Enviada. Veja sua conversa com ela.', THEY, 'pt-BR'), 'Enviada. Veja sua conversa com Alex.');
  // "dela" (her) is not her as a subject: the participle belongs to "a resposta".
  assert.equal(personalizeTranslation('stopped her reply', 'a resposta dela foi parada', HE, 'pt-BR'), 'a resposta dele foi parada');
  // By herself.
  assert.equal(personalizeTranslation('She makes one every night by herself.', 'Elle en crée une chaque nuit toute seule.', HE, 'fr'), 'Il en crée une chaque nuit tout seul.');
  assert.equal(personalizeTranslation('She makes one every night by herself.', 'Ne crea uno ogni notte da sola.', HE, 'it'), 'Ne crea uno ogni notte da solo.');
  assert.equal(personalizeTranslation('She makes one every night by herself.', 'Ela cria uma sozinha toda noite.', HE, 'pt-BR'), 'Ele cria uma sozinho toda noite.');
  assert.equal(personalizeTranslation('She makes one every night by herself.', 'Ella crea una cada noche por sí sola.', HE, 'es'), 'Él crea una cada noche por sí solo.');
  // She: nothing changes; a string that is not about her: nothing changes.
  assert.equal(personalizeTranslation('With her', 'Avec elle', SHE, 'fr'), 'Avec elle');
  assert.equal(personalizeTranslation('Only once', 'Una sola vez', HE, 'es'), 'Una sola vez');
});
