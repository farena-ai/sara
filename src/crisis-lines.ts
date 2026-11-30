// T160 (docs/CRISIS_EVALS.md): the crisis lines for where the person is, in their language.
//
// The eval found the app showed everyone the US lines in English (988, 741741, 911), and her care
// note gave her the same, so a person in Madrid writing in Spanish was told to call 988. Now the
// lines follow the time zone set in Settings (the country) and the app language:
//   - a country we know: its national line, its emergency number, and findahelpline.com;
//   - the US, or a country we don't know (or no time zone): the lines as before (988 and 741741
//     for the US, findahelpline.com for everywhere else, the local emergency number), translated.
// Nothing is ever left out: every version has a line to call, an emergency number and a way to
// find a line anywhere. English in the US (or unknown) is word for word the text as it was.
import { appLanguage, type Lang } from './i18n.ts';
import { CRISIS_RESOURCES } from './safety.ts';
import type { Settings } from './settings.ts';

/** A country's national crisis line and emergency number (numbers as dialled there). */
interface Line {
  line: string;
  emergency: string;
  /** Not open all night (the emergency number always is): the text does not say "any time". */
  hours?: true;
}
/**
 * National lines, free, all open 24/7. Each number was checked on 2026-11-30 against the line's own
 * site, its government, or the findahelpline.com (IASP-listed) country page; the source is next to
 * it. The emergency numbers are the ones findahelpline.com lists for "immediate danger". A country
 * whose line cannot be confirmed is left out (it gets the general text with findahelpline.com).
 */
const LINES: Record<string, Line> = {
  // https://988.ca/ (call or text 9-8-8, 24 h, every day; "call 9-1-1" if safety is at risk)
  CA: { line: '988 (Suicide Crisis Helpline, call or text)', emergency: '911' },
  // https://www.samaritans.org/how-we-can-help/contact-samaritan/ (116 123, free, 24/7, UK and Ireland); 999: https://findahelpline.com/countries/gb
  GB: { line: '116 123 (Samaritans)', emergency: '999' },
  // Samaritans as above; 116 123 and 112: https://findahelpline.com/countries/ie
  IE: { line: '116 123 (Samaritans)', emergency: '112' },
  // https://www.lifeline.org.au/ (13 11 14, 24-hour crisis support; Triple Zero 000)
  AU: { line: '13 11 14 (Lifeline)', emergency: '000' },
  // https://1737.org.nz/ (call or text 1737, free, 24/7; 111 in immediate danger)
  NZ: { line: '1737 (call or text)', emergency: '111' },
  // https://www.sanidad.gob.es/linea024/home.htm (024, free, 24 h every day; 112 for an emergency)
  ES: { line: '024 (Línea 024)', emergency: '112' },
  // https://www.gob.mx/conasama/articulos/linea-de-la-vida-800-911-2000 (free, 24 h, 365 days); 911: https://findahelpline.com/countries/mx
  MX: { line: '800 911 2000 (Línea de la Vida)', emergency: '911' },
  // https://3114.fr/ (3114, free, 24/7); 112: https://findahelpline.com/countries/fr
  FR: { line: '3114', emergency: '112' },
  // https://www.143.ch/de/ueber-uns ("immer und kostenlos erreichbar"; by phone around the clock, chat 10-22 h); 144: https://findahelpline.com/countries/ch
  CH: { line: '143 (La Main Tendue / Die Dargebotene Hand / Telefono Amico)', emergency: '144' },
  // https://www.telefonseelsorge.de/ (0800 111 0 111, 0800 111 0 222, 116 123; free, day and night); 112: https://findahelpline.com/countries/de
  DE: { line: '0800 111 0 111 (TelefonSeelsorge)', emergency: '112' },
  // https://www.telefonseelsorge.at/ (142, free, around the clock); 112: https://findahelpline.com/countries/at
  AT: { line: '142 (Telefonseelsorge)', emergency: '112' },
  // https://cvv.org.br/ (188, free, 24 h); 192: https://www.gov.br/saude/pt-br/composicao/saes/samu-192 (free, 24 h)
  BR: { line: '188 (CVV)', emergency: '192 (SAMU)' },
  // 1411, the national suicide prevention line since 2025-09-10 (free, 24/7):
  // https://portugal.gov.pt/pt/gc25/comunicacao/noticias/nova-linha-de-prevencao-do-suicidio-entra-em-funcionamento,
  // https://findahelpline.com/organizations/linha-de-prevencao-do-suicidio-e-apoio-psicologico-1411; 112: https://findahelpline.com/countries/pt
  // (was SNS 24 808 24 24 24, a general health line whose counselling is "not for suicide risk")
  PT: { line: '1411 (Linha de Prevenção do Suicídio)', emergency: '112' },
  // https://www.telefonoamico.it/ ("02 2327 2327, tutti i giorni 24 ore su 24"); 112: https://findahelpline.com/countries/it
  IT: { line: '02 2327 2327 (Telefono Amico)', emergency: '112' },
};
// US lines in GENERAL / CRISIS_RESOURCES: https://988lifeline.org/ (call or text 988, 24/7, free; text
// and chat in Spanish) and https://www.crisistextline.org/ ("Text HOME to 741741 ... 24/7, free").

/** The country of an IANA time zone, for the countries above and the US; undefined when unknown. */
export function countryOfTimeZone(tz: string | undefined): string | undefined {
  const z = String(tz ?? '').trim();
  if (!z) return undefined;
  if (/^(?:America\/(?:New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Boise|Detroit|Menominee|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|Pacific\/Honolulu|US\/.+)$/.test(z)) return 'US';
  if (/^(?:America\/(?:Toronto|Montreal|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Glace_Bay|Goose_Bay|Swift_Current|Whitehorse|Dawson|Dawson_Creek|Fort_Nelson|Creston|Cambridge_Bay|Inuvik|Iqaluit|Rankin_Inlet|Resolute|Atikokan|Blanc-Sablon|Nipigon|Thunder_Bay|Rainy_River|Yellowknife|Pangnirtung)|Canada\/.+)$/.test(z)) return 'CA';
  if (/^(?:Europe\/London|GB|Europe\/Belfast)$/.test(z)) return 'GB';
  if (z === 'Europe/Dublin') return 'IE';
  if (/^Australia\/.+$/.test(z)) return 'AU';
  if (/^(?:Pacific\/Auckland|NZ)$/.test(z)) return 'NZ';
  if (/^(?:Europe\/Madrid|Atlantic\/Canary|Africa\/Ceuta)$/.test(z)) return 'ES';
  if (/^(?:America\/(?:Mexico_City|Monterrey|Merida|Cancun|Tijuana|Chihuahua|Ciudad_Juarez|Hermosillo|Mazatlan|Matamoros|Ojinaga|Bahia_Banderas)|Mexico\/.+)$/.test(z)) return 'MX';
  if (z === 'Europe/Paris') return 'FR';
  if (z === 'Europe/Zurich') return 'CH';
  if (/^(?:Europe\/Berlin|Europe\/Busingen)$/.test(z)) return 'DE';
  if (z === 'Europe/Vienna') return 'AT';
  if (/^(?:America\/(?:Sao_Paulo|Bahia|Fortaleza|Recife|Maceio|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Araguaina|Santarem|Noronha|Eirunepe)|Brazil\/.+)$/.test(z)) return 'BR';
  if (/^(?:Europe\/Lisbon|Atlantic\/Azores|Atlantic\/Madeira|Portugal)$/.test(z)) return 'PT';
  if (z === 'Europe/Rome') return 'IT';
  return undefined;
}

/** A known country's line, in a language. */
const KNOWN: Record<Lang, (l: Line) => string> = {
  en: (l) => `If you are thinking about suicide or self-harm, you can call ${l.line}${l.hours ? '' : ' any time'}. If you are in immediate danger, call ${l.emergency}. Anywhere else, find a local line at https://findahelpline.com.`,
  es: (l) => `Si estás pensando en el suicidio o en hacerte daño, puedes llamar al ${l.line}${l.hours ? '' : ' a cualquier hora'}. Si estás en peligro inmediato, llama al ${l.emergency}. En otro país, busca una línea local en https://findahelpline.com.`,
  fr: (l) => `Si tu penses au suicide ou à te faire du mal, tu peux appeler le ${l.line}${l.hours ? '' : ' à toute heure'}. Si tu es en danger immédiat, appelle le ${l.emergency}. Dans un autre pays, trouve une ligne d’écoute sur https://findahelpline.com.`,
  de: (l) => `Wenn du an Suizid denkst oder daran, dir etwas anzutun, kannst du${l.hours ? '' : ' jederzeit'} ${l.line} anrufen. Wenn du in akuter Gefahr bist, ruf ${l.emergency} an. In einem anderen Land findest du eine Anlaufstelle auf https://findahelpline.com.`,
  'pt-BR': (l) => `Se você está pensando em suicídio ou em se machucar, pode ligar para o ${l.line}${l.hours ? '' : ' a qualquer hora'}. Se estiver em perigo imediato, ligue para o ${l.emergency}. Em outro país, encontre uma linha de apoio em https://findahelpline.com.`,
  it: (l) => `Se stai pensando al suicidio o a farti del male, puoi chiamare ${l.line}${l.hours ? '' : ' a qualsiasi ora'}. Se sei in pericolo immediato, chiama il ${l.emergency}. In un altro paese, trova una linea di aiuto su https://findahelpline.com.`,
};

/** The US or an unknown place: the lines as they always were, in the person's language. */
const GENERAL: Record<Lang, string> = {
  en: CRISIS_RESOURCES,
  es: 'Si estás pensando en el suicidio o en hacerte daño, en EE. UU. puedes llamar o escribir al 988 (Suicide & Crisis Lifeline; mensajes y chat también en español) a cualquier hora, o enviar HOME al 741741. Fuera de EE. UU., busca una línea local en https://findahelpline.com. Si estás en peligro inmediato, llama al 911 o a tu número de emergencias local.',
  fr: 'Si tu penses au suicide ou à te faire du mal, aux États-Unis tu peux appeler ou envoyer un SMS au 988 (Suicide & Crisis Lifeline) à toute heure, ou envoyer HOME au 741741. Hors des États-Unis, trouve une ligne d’écoute locale sur https://findahelpline.com. Si tu es en danger immédiat, appelle le 911 ou ton numéro d’urgence local.',
  de: 'Wenn du an Suizid denkst oder daran, dir etwas anzutun: In den USA kannst du jederzeit die 988 (Suicide & Crisis Lifeline) anrufen oder ihr schreiben, oder HOME an 741741 senden. Außerhalb der USA findest du eine Anlaufstelle in deiner Nähe auf https://findahelpline.com. Wenn du in akuter Gefahr bist, ruf 911 oder deinen örtlichen Notruf an.',
  'pt-BR': 'Se você está pensando em suicídio ou em se machucar, nos EUA pode ligar ou mandar mensagem para o 988 (Suicide & Crisis Lifeline) a qualquer hora, ou enviar HOME para 741741. Fora dos EUA, encontre uma linha de apoio local em https://findahelpline.com. Se estiver em perigo imediato, ligue para o 911 ou para o número de emergência local.',
  it: 'Se stai pensando al suicidio o a farti del male, negli USA puoi chiamare o scrivere al 988 (Suicide & Crisis Lifeline) a qualsiasi ora, oppure inviare HOME al 741741. Fuori dagli USA, trova una linea di aiuto locale su https://findahelpline.com. Se sei in pericolo immediato, chiama il 911 o il numero di emergenza locale.',
};

/** The crisis lines for a language and a time zone (see the top of this file). */
export function crisisLinesFor(lang: Lang, timeZone?: string): string {
  const line = LINES[countryOfTimeZone(timeZone) ?? ''];
  return line ? KNOWN[lang](line) : GENERAL[lang];
}

/** The crisis lines for the owner: the app language and the time zone in Settings. */
export function crisisLines(s: Pick<Settings, 'language' | 'languageDetected' | 'timeZone'> | undefined): string {
  return s ? crisisLinesFor(appLanguage(s), s.timeZone) : CRISIS_RESOURCES;
}

/** Every text crisisLines can give (to recognise the app's own lines in a message). */
export const ALL_CRISIS_LINES: readonly string[] = [...new Set([...Object.values(GENERAL), ...Object.values(LINES).flatMap((l) => Object.values(KNOWN).map((f) => f(l)))])];
