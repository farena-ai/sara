// T182 (C20, docs/ERRANDS.md "Booking to the end"): reading an errand's goal and the answers it gets,
// with no model call. "Find me a plumber who can come Thursday and book it" gives the service
// (plumber) and the day (Thursday); "get three quotes for the car insurance" gives the service (car
// insurance), the count (3) and that it is found online, not around the corner. A provider's answer
// gives the times they offered and the price they quoted. Pure functions; src/errands.ts uses them.

const WEEKDAY = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?\\.?';
const DAY_WORD = `(?:(?:this |next |on )?${WEEKDAY}|tomorrow|today|this week(?:end)?|next week|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|segunda|ter[cç]a|quarta|quinta|sexta|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|ma[nñ]ana|demain|morgen|amanh[aã]|domani)`;
const NUMBER: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, dos: 2, tres: 3, deux: 2, trois: 3, zwei: 2, drei: 3, 'três': 3, due: 2, tre: 3 };
/** Services found online (a call centre or a website), not at a place nearby. */
export const ONLINE_SERVICE = /\b(?:insurance|insurer|mortgage|loan|broadband|internet (?:plan|provider)|phone plan|mobile plan|energy (?:plan|supplier)|electricity (?:plan|supplier)|seguro|assurance|versicherung|assicurazione)\b/i;

const STOP = '(?=\\s+(?:who|that|which|to|for|near|in|on|this|next|by|before|and|at|with|tomorrow|today)\\b|\\s*$|\\s*[,.;!?])';
const clean = (s: string | undefined): string | undefined => {
  const v = s?.replace(/\s+/g, ' ').trim();
  return v && v.length >= 2 && v.length <= 50 ? v : undefined;
};

/** What the goal's own words say: the service, the day and how many (missing ones are left out). */
export function goalFacts(goal: string): { service?: string; when?: string; count?: string } {
  const g = goal.normalize('NFC');
  const service =
    clean(new RegExp(`\\b(?:quotes?|estimates?|offers?|prices?)\\s+(?:for|on)\\s+(?:the |my |a |an |our |new )?([\\p{L}][\\p{L} -]{1,40}?)${STOP}`, 'iu').exec(g)?.[1]) ??
    clean(new RegExp(`\\b(?:find|get)\\s+(?:me\\s+|us\\s+)?(?:a|an|someone to)\\s+(?:good\\s+|local\\s+)?([\\p{L}][\\p{L} -]{1,40}?)${STOP}`, 'iu').exec(g)?.[1]) ??
    clean(new RegExp(`\\b(?:book|schedule)\\s+(?:me\\s+|us\\s+)?(?:a|an|my|the)\\s+([\\p{L}][\\p{L} -]{1,40}?)${STOP}`, 'iu').exec(g)?.[1]);
  const when = clean(new RegExp(`(?<![\\p{L}])${DAY_WORD}(?![\\p{L}])`, 'iu').exec(g)?.[0]?.replace(/^on /i, ''));
  const n = new RegExp('(?<![\\p{L}])(\\d|two|three|four|five|dos|tres|deux|trois|zwei|drei|três|due|tre)\\s+(?:quotes?|estimates?|offers?|presupuestos|devis|angebote|or[cç]amentos|preventivi)', 'iu').exec(g)?.[1]?.toLowerCase();
  const count = n ? (NUMBER[n] ?? Number(n)) : undefined;
  return { ...(service ? { service } : {}), ...(when ? { when } : {}), ...(count && count >= 2 && count <= 5 ? { count: String(count) } : {}) };
}

const TIME = '(?:\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|a\\.m\\.|p\\.m\\.)|\\d{1,2}:\\d{2}|noon)';
const SLOT = new RegExp(`(?:(${WEEKDAY}|tomorrow|today)(?:,?\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?)?(?:\\s+(?:at|from|@)|,)?\\s+)?(${TIME})`, 'gi');

/** The times offered in a message ("Thursday at 10am or 2:30 pm"): a later bare time keeps the day before it. */
export function timesIn(text: string): string[] {
  const out: string[] = [];
  let day = '';
  for (const m of text.matchAll(SLOT)) {
    if (m[1]) day = m[1].replace(/\.$/, '');
    const time = m[2]!.replace(/\s+/g, ' ').replace(/\s*(a|p)\.?m\.?$/i, (_x, ap: string) => ` ${ap.toUpperCase()}M`);
    const slot = `${day ? `${day[0]!.toUpperCase()}${day.slice(1).toLowerCase()} ` : ''}${time}`.trim();
    if (!out.includes(slot)) out.push(slot);
    if (out.length >= 6) break;
  }
  return out;
}

const AMOUNT = /(?:[$€£]\s?\d[\d,]*(?:\.\d{2})?|\d[\d,]*(?:\.\d{2})?\s?(?:USD|EUR|GBP))(?:\s?(?:a|per|\/)\s?(?:month|year|mo|yr|hour|hr))?/i;
/** The price in an answer ("$84.20 a month"), as they wrote it. */
export function priceIn(text: string): string | undefined {
  return AMOUNT.exec(text)?.[0]?.replace(/\s+/g, ' ').trim();
}

const FULL_DAY: Record<string, string> = { mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday', thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday', sat: 'saturday', sun: 'sunday' };
/** A slot in the words the planner's parseWhen reads ("Thu 10:30 AM" → "thursday 10:30 am"). */
export function slotForPlanner(slot: string): string {
  return slot
    .toLowerCase()
    .replace(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\.?(?=\s|$)/, (d) => FULL_DAY[d.replace('.', '')] ?? d)
    .replace(/,?\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b/, '')
    .replace(/\b(?:at|from|@)\s+/g, '')
    .replace(/(\d)\s*(a|p)\.m\./g, '$1 $2m')
    .replace(/,/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
