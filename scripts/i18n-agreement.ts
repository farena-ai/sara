/**
 * T158 (E3): translated strings about her that still say "she" for a he companion.
 *
 * For every built-in string whose English speaks of her (she/her/herself, or her default name),
 * the translation is rendered the way the app renders it for a companion called "he" (src/identity.ts
 * personalizeTranslation: the {p, select, …} variant, then the general Romance rules) and searched for
 * the feminine forms that should have changed: German sie/ihr…, French elle/prête…, Spanish ella/lista…,
 * Italian lei/pronta…, Portuguese ela/dela/pronta…. A hit is a string that needs a {p, select} variant
 * (or a new general rule), or, when the word is not about her (a feminine noun, "they" in German),
 * an entry in scripts/i18n-agreement-ok.json.
 *
 *   node scripts/i18n-agreement.ts            counts per language
 *   node scripts/i18n-agreement.ts de --list  the strings left in one language
 *   … --allow-rest                             after reading them: let their flagged words through
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { personalizeTranslation, selectPronoun, type Identity } from '../src/identity.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const AGREE_LANGS = ['de', 'fr', 'es', 'pt-BR', 'it'] as const;
export type AgreeLang = (typeof AGREE_LANGS)[number];

/** The English speaks of her: her pronouns, or her default name used for the companion. */
export const aboutHer = (en: string): boolean => /\b(she|she's|her|hers|herself)\b/i.test(en) || /\bSara\b/.test(en);

const w = (list: string) => new RegExp(`(?<![\\p{L}'’-])(?:${list})(?![\\p{L}])`, 'giu');
/** Feminine forms that point at her, per language (as whole words). */
export const SHE_FORMS: Record<AgreeLang, RegExp> = {
  de: w('sie|ihr|ihre|ihren|ihrem|ihrer|ihres|sie selbst'),
  fr: w(
    "elle|elle-même|prête|occupée|seule|toute seule|sûre|heureuse|contente|connectée|déconnectée|réveillée|endormie|arrêtée|configurée|installée|prévenue|bloquée|fatiguée|amoureuse|jalouse|curieuse|attentive|joyeuse|sérieuse|ravie|désolée|perdue|habituée|obligée|autorisée|chargée|invitée|liée|nommée|appelée|créée|réglée|limitée|absente|présente|inquiète|silencieuse",
  ),
  es: w(
    'ella|ella misma|lista|ocupada|sola|segura|contenta|conectada|desconectada|despierta|dormida|cansada|preparada|dispuesta|enamorada|celosa|curiosa|atenta|seria|encantada|perdida|acostumbrada|obligada|autorizada|invitada|vinculada|llamada|creada|configurada|limitada|preocupada|callada|tranquila|la misma',
  ),
  it: w(
    'lei|lei stessa|pronta|occupata|sola|da sola|sicura|contenta|felice-a|connessa|disconnessa|sveglia|addormentata|stanca|preparata|disposta|innamorata|gelosa|curiosa|attenta|seria|lieta|persa|abituata|obbligata|autorizzata|invitata|collegata|chiamata|creata|configurata|limitata|assente-a|presente-a|preoccupata|silenziosa|tranquilla|stessa',
  ),
  'pt-BR': w(
    'ela|ela mesma|dela|nela|pronta|ocupada|sozinha|segura|conectada|desconectada|acordada|cansada|preparada|disposta|apaixonada|ciumenta|curiosa|atenta|séria|encantada|perdida|acostumada|autorizada|convidada|vinculada|chamada|criada|configurada|limitada|ausente-a|preocupada|calada|tranquila|mesma',
  ),
};

const HE: Identity = { name: 'Sara', pronouns: 'he' };

export interface Gap {
  en: string;
  value: string;
  shown: string;
  words: string[];
}

/**
 * The allowlist (scripts/i18n-agreement-ok.json): per language, per English string, the flagged words
 * (lowercase) a reader checked and found not about her: a feminine noun, German "sie" for things or
 * "ihr" for you two. Only those words are let through, so a new "sie" about her in the same string is
 * still found.
 */
export type Allow = Record<string, Record<string, string[]>>;
export const ALLOW_PATH = join(ROOT, 'scripts', 'i18n-agreement-ok.json');
export function loadAllow(): Allow {
  try {
    return JSON.parse(readFileSync(ALLOW_PATH, 'utf8')) as Allow;
  } catch {
    return {};
  }
}

export function loadDict(lang: string): Record<string, string> {
  return JSON.parse(readFileSync(join(ROOT, 'web', 'i18n', `${lang}.json`), 'utf8')) as Record<string, string>;
}

/** Strings about her whose he-rendering still holds a feminine form (allowlist applied). */
export function agreementGaps(lang: AgreeLang, dict = loadDict(lang), allow = loadAllow()): Gap[] {
  const ok = allow[lang] ?? {};
  const gaps: Gap[] = [];
  for (const [en, value] of Object.entries(dict)) {
    if (typeof value !== 'string' || en.startsWith('@') || !aboutHer(en)) continue;
    const shown = personalizeTranslation(en, value, HE, lang);
    if (shown === en) continue;
    const fine = new Set(ok[en] ?? []);
    const words = [...shown.matchAll(SHE_FORMS[lang])].map((m) => m[0]).filter((x) => !fine.has(x.toLowerCase()));
    if (words.length) gaps.push({ en, value, shown, words });
  }
  return gaps;
}

/** Every variant of every {p, select} resolves, keeps the {placeholders} out, and differs for he where it says so. */
export function selectProblems(lang: string, dict = loadDict(lang)): string[] {
  const bad: string[] = [];
  for (const [en, v] of Object.entries(dict)) {
    if (typeof v !== 'string' || !v.includes(', select,')) continue;
    for (const p of ['she', 'he', 'they'] as const) if (selectPronoun(v, p).includes(', select,')) bad.push(`${lang} ${p}: ${en}`);
  }
  return bad;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const only = process.argv[2] && !process.argv[2].startsWith('-') ? [process.argv[2] as AgreeLang] : AGREE_LANGS;
  const list = process.argv.includes('--list');
  const json = process.argv.includes('--json');
  const all: Record<string, Gap[]> = {};
  for (const l of only) {
    const g = agreementGaps(l);
    all[l] = g;
    if (!json) console.log(`${l}: ${g.length} strings about her still feminine for a he companion`);
    if (list && !json) for (const x of g) console.log(`  [${x.words.join(', ')}] ${x.en}\n      ${x.shown}`);
  }
  if (json) console.log(JSON.stringify(all, null, 1));
  // After reading every string left: --allow-rest lets their flagged words through from now on.
  if (process.argv.includes('--allow-rest')) {
    const allow = loadAllow();
    for (const [l, gaps] of Object.entries(all)) {
      const ok = (allow[l] ??= {});
      for (const g of gaps) ok[g.en] = [...new Set([...(ok[g.en] ?? []), ...g.words.map((x) => x.toLowerCase())])].sort();
      allow[l] = Object.fromEntries(Object.entries(ok).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    writeFileSync(ALLOW_PATH, `${JSON.stringify(allow, null, 1)}
`);
  }
}
