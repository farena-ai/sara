// T102: public holidays for the Calendar, worked out on this device (no outside service). Fixed dates,
// nth-weekday rules and Easter-based dates, with the observed or substitute day where the country has one
// (the US moves a Saturday holiday to Friday and a Sunday one to Monday; the UK, Ireland, Canada and
// Australia move a weekend holiday to the next free weekday). National holidays only: regional ones
// (a German state's, a Spanish region's) are left out. Pure (no DOM), tested in Node
// (test/t102-calendar-holidays.test.ts). Names: the country's own language when the app speaks it, else
// English; the view adds the "(observed)" words.

/** The countries (and UK nations) offered, in the legend's order: code, region for the name, app language. */
export const HOLIDAY_PLACES = [
  { code: 'US', region: 'US', lang: 'en' },
  { code: 'GB', region: 'GB', lang: 'en', part: 'England and Wales' },
  { code: 'GB-SCT', region: 'GB', lang: 'en', part: 'Scotland' },
  { code: 'GB-NIR', region: 'GB', lang: 'en', part: 'Northern Ireland' },
  { code: 'IE', region: 'IE', lang: 'en' },
  { code: 'CA', region: 'CA', lang: 'en' },
  { code: 'AU', region: 'AU', lang: 'en' },
  { code: 'DE', region: 'DE', lang: 'de' },
  { code: 'FR', region: 'FR', lang: 'fr' },
  { code: 'ES', region: 'ES', lang: 'es' },
  { code: 'IT', region: 'IT', lang: 'it' },
  { code: 'NL', region: 'NL', lang: 'en' },
  { code: 'BR', region: 'BR', lang: 'pt-BR' },
  { code: 'MX', region: 'MX', lang: 'es' },
];
export const HOLIDAY_CODES = HOLIDAY_PLACES.map((p) => p.code);
/** How the US says it and how the others do. */
export const observedStyle = (code) => (code === 'US' || code === 'CA' || code === 'AU' ? 'observed' : 'substitute');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const wd = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
const isWeekend = (day) => wd(day) === 0 || wd(day) === 6;

/** Easter Sunday (Gregorian; the anonymous algorithm). */
export function easter(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(y, month, day);
}
/** The nth weekday (0 Sunday … 6 Saturday) of a month; n = -1 is the last one. */
export function nthWeekday(y, m, weekday, n) {
  if (n > 0) {
    const first = ymd(y, m, 1);
    return addDays(first, ((weekday - wd(first) + 7) % 7) + (n - 1) * 7);
  }
  const last = addDays(m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1), -1);
  return addDays(last, -((wd(last) - weekday + 7) % 7));
}
/** The weekday on or before a date. */
const onOrBefore = (day, weekday) => addDays(day, -((wd(day) - weekday + 7) % 7));
const MON = 1;
const THU = 4;

/** One holiday: its day, English name, own-language name, and whether a weekend moves it. */
const H = (day, en, local, sub) => ({ day, en, ...(local ? { local } : {}), ...(sub ? { sub: true } : {}) });

// The UK's moved and extra days (jubilees, a royal wedding, a state funeral, a coronation).
const UK_EARLY_MAY = { 1995: '1995-05-08', 2020: '2020-05-08' };
const UK_SPRING = { 2002: '2002-06-04', 2012: '2012-06-04', 2022: '2022-06-02' };
const UK_EXTRA = {
  2002: [['2002-06-03', 'Golden Jubilee']],
  2011: [['2011-04-29', 'Royal wedding']],
  2012: [['2012-06-05', 'Diamond Jubilee']],
  2022: [['2022-06-03', 'Platinum Jubilee'], ['2022-09-19', 'State Funeral of Queen Elizabeth II']],
  2023: [['2023-05-08', 'Coronation of King Charles III']],
};

function uk(y, nation) {
  const e = easter(y);
  const out = [H(ymd(y, 1, 1), "New Year's Day", '', true)];
  if (nation === 'SCT') out.push(H(ymd(y, 1, 2), '2nd January', '', true));
  if (nation === 'NIR') out.push(H(ymd(y, 3, 17), "St Patrick's Day", '', true));
  out.push(H(addDays(e, -2), 'Good Friday'));
  if (nation !== 'SCT') out.push(H(addDays(e, 1), 'Easter Monday'));
  out.push(H(UK_EARLY_MAY[y] ?? nthWeekday(y, 5, MON, 1), 'Early May bank holiday'));
  out.push(H(UK_SPRING[y] ?? nthWeekday(y, 5, MON, -1), 'Spring bank holiday'));
  if (nation === 'NIR') out.push(H(ymd(y, 7, 12), 'Battle of the Boyne', '', true));
  out.push(H(nation === 'SCT' ? nthWeekday(y, 8, MON, 1) : nthWeekday(y, 8, MON, -1), 'Summer bank holiday'));
  if (nation === 'SCT') out.push(H(ymd(y, 11, 30), "St Andrew's Day", '', true));
  out.push(H(ymd(y, 12, 25), 'Christmas Day', '', true), H(ymd(y, 12, 26), 'Boxing Day', '', true));
  for (const [day, en] of UK_EXTRA[y] ?? []) out.push(H(day, en));
  return out;
}

const RULES = {
  US(y) {
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", '', true),
      H(nthWeekday(y, 1, MON, 3), 'Martin Luther King Jr. Day'),
      H(nthWeekday(y, 2, MON, 3), "Presidents' Day"),
      H(nthWeekday(y, 5, MON, -1), 'Memorial Day'),
    ];
    if (y >= 2021) out.push(H(ymd(y, 6, 19), 'Juneteenth', '', true));
    out.push(
      H(ymd(y, 7, 4), 'Independence Day', '', true),
      H(nthWeekday(y, 9, MON, 1), 'Labor Day'),
      H(nthWeekday(y, 10, MON, 2), 'Columbus Day'),
      H(ymd(y, 11, 11), 'Veterans Day', '', true),
      H(nthWeekday(y, 11, THU, 4), 'Thanksgiving Day'),
      H(ymd(y, 12, 25), 'Christmas Day', '', true),
    );
    return out;
  },
  GB: (y) => uk(y, 'EAW'),
  'GB-SCT': (y) => uk(y, 'SCT'),
  'GB-NIR': (y) => uk(y, 'NIR'),
  IE(y) {
    const e = easter(y);
    const out = [H(ymd(y, 1, 1), "New Year's Day", '', true)];
    // St Brigid's Day (from 2023): the first Monday of February, or 1 February when that is a Friday.
    if (y >= 2023) out.push(H(wd(ymd(y, 2, 1)) === 5 ? ymd(y, 2, 1) : nthWeekday(y, 2, MON, 1), "St Brigid's Day"));
    if (y === 2022) out.push(H('2022-03-18', 'Day of remembrance and recognition'));
    out.push(
      H(ymd(y, 3, 17), "St Patrick's Day", '', true),
      H(addDays(e, 1), 'Easter Monday'),
      H(nthWeekday(y, 5, MON, 1), 'May bank holiday'),
      H(nthWeekday(y, 6, MON, 1), 'June bank holiday'),
      H(nthWeekday(y, 8, MON, 1), 'August bank holiday'),
      H(nthWeekday(y, 10, MON, -1), 'October bank holiday'),
      H(ymd(y, 12, 25), 'Christmas Day', '', true),
      H(ymd(y, 12, 26), "St Stephen's Day", '', true),
    );
    return out;
  },
  CA(y) {
    const e = easter(y);
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", '', true),
      H(addDays(e, -2), 'Good Friday'),
      // The Monday before 25 May.
      H(onOrBefore(ymd(y, 5, 24), MON), 'Victoria Day'),
      H(ymd(y, 7, 1), 'Canada Day', '', true),
      H(nthWeekday(y, 9, MON, 1), 'Labour Day'),
    ];
    if (y >= 2021) out.push(H(ymd(y, 9, 30), 'National Day for Truth and Reconciliation', '', true));
    if (y === 2022) out.push(H('2022-09-19', 'National Day of Mourning'));
    out.push(
      H(nthWeekday(y, 10, MON, 2), 'Thanksgiving'),
      H(ymd(y, 11, 11), 'Remembrance Day', '', true),
      H(ymd(y, 12, 25), 'Christmas Day', '', true),
      H(ymd(y, 12, 26), 'Boxing Day', '', true),
    );
    return out;
  },
  AU(y) {
    const e = easter(y);
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", '', true),
      H(ymd(y, 1, 26), 'Australia Day', '', true),
      H(addDays(e, -2), 'Good Friday'),
      H(addDays(e, 1), 'Easter Monday'),
      H(ymd(y, 4, 25), 'Anzac Day'),
      // Most states (Western Australia and Queensland keep it later in the year).
      H(nthWeekday(y, 6, MON, 2), y >= 2023 ? "King's Birthday" : "Queen's Birthday"),
    ];
    if (y === 2022) out.push(H('2022-09-22', 'National Day of Mourning'));
    out.push(H(ymd(y, 12, 25), 'Christmas Day', '', true), H(ymd(y, 12, 26), 'Boxing Day', '', true));
    return out;
  },
  DE(y) {
    const e = easter(y);
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", 'Neujahr'),
      H(addDays(e, -2), 'Good Friday', 'Karfreitag'),
      H(addDays(e, 1), 'Easter Monday', 'Ostermontag'),
      H(ymd(y, 5, 1), 'Labour Day', 'Tag der Arbeit'),
      H(addDays(e, 39), 'Ascension Day', 'Christi Himmelfahrt'),
      H(addDays(e, 50), 'Whit Monday', 'Pfingstmontag'),
      H(ymd(y, 10, 3), 'Day of German Unity', 'Tag der Deutschen Einheit'),
    ];
    if (y === 2017) out.push(H('2017-10-31', 'Reformation Day', 'Reformationstag'));
    out.push(H(ymd(y, 12, 25), 'Christmas Day', '1. Weihnachtstag'), H(ymd(y, 12, 26), 'Second Day of Christmas', '2. Weihnachtstag'));
    return out;
  },
  FR(y) {
    const e = easter(y);
    return [
      H(ymd(y, 1, 1), "New Year's Day", 'Jour de l’an'),
      H(addDays(e, 1), 'Easter Monday', 'Lundi de Pâques'),
      H(ymd(y, 5, 1), 'Labour Day', 'Fête du Travail'),
      H(ymd(y, 5, 8), 'Victory in Europe Day', 'Victoire 1945'),
      H(addDays(e, 39), 'Ascension Day', 'Ascension'),
      H(addDays(e, 50), 'Whit Monday', 'Lundi de Pentecôte'),
      H(ymd(y, 7, 14), 'Bastille Day', 'Fête nationale'),
      H(ymd(y, 8, 15), 'Assumption Day', 'Assomption'),
      H(ymd(y, 11, 1), "All Saints' Day", 'Toussaint'),
      H(ymd(y, 11, 11), 'Armistice Day', 'Armistice 1918'),
      H(ymd(y, 12, 25), 'Christmas Day', 'Noël'),
    ];
  },
  ES(y) {
    const e = easter(y);
    return [
      H(ymd(y, 1, 1), "New Year's Day", 'Año Nuevo'),
      H(ymd(y, 1, 6), 'Epiphany', 'Epifanía del Señor'),
      H(addDays(e, -2), 'Good Friday', 'Viernes Santo'),
      H(ymd(y, 5, 1), 'Labour Day', 'Fiesta del Trabajo'),
      H(ymd(y, 8, 15), 'Assumption Day', 'Asunción de la Virgen'),
      H(ymd(y, 10, 12), 'National Day of Spain', 'Fiesta Nacional de España'),
      H(ymd(y, 11, 1), "All Saints' Day", 'Todos los Santos'),
      H(ymd(y, 12, 6), 'Constitution Day', 'Día de la Constitución'),
      H(ymd(y, 12, 8), 'Immaculate Conception', 'Inmaculada Concepción'),
      H(ymd(y, 12, 25), 'Christmas Day', 'Navidad'),
    ];
  },
  IT(y) {
    const e = easter(y);
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", 'Capodanno'),
      H(ymd(y, 1, 6), 'Epiphany', 'Epifania'),
      H(e, 'Easter Sunday', 'Pasqua'),
      H(addDays(e, 1), 'Easter Monday', 'Lunedì dell’Angelo'),
      H(ymd(y, 4, 25), 'Liberation Day', 'Festa della Liberazione'),
      H(ymd(y, 5, 1), 'Labour Day', 'Festa del Lavoro'),
      H(ymd(y, 6, 2), 'Republic Day', 'Festa della Repubblica'),
      H(ymd(y, 8, 15), 'Assumption Day', 'Ferragosto'),
    ];
    // Saint Francis of Assisi, a national holiday again from 2026.
    if (y >= 2026) out.push(H(ymd(y, 10, 4), 'Saint Francis of Assisi', 'San Francesco d’Assisi'));
    out.push(
      H(ymd(y, 11, 1), "All Saints' Day", 'Ognissanti'),
      H(ymd(y, 12, 8), 'Immaculate Conception', 'Immacolata Concezione'),
      H(ymd(y, 12, 25), 'Christmas Day', 'Natale'),
      H(ymd(y, 12, 26), "St Stephen's Day", 'Santo Stefano'),
    );
    return out;
  },
  NL(y) {
    const e = easter(y);
    // King's Day on 27 April (from 2014; Queen's Day on 30 April before), a day earlier when it is a Sunday.
    const kd = y >= 2014 ? ymd(y, 4, 27) : ymd(y, 4, 30);
    return [
      H(ymd(y, 1, 1), "New Year's Day"),
      H(addDays(e, -2), 'Good Friday'),
      H(e, 'Easter Sunday'),
      H(addDays(e, 1), 'Easter Monday'),
      H(wd(kd) === 0 ? addDays(kd, -1) : kd, y >= 2014 ? "King's Day" : "Queen's Day"),
      H(ymd(y, 5, 5), 'Liberation Day'),
      H(addDays(e, 39), 'Ascension Day'),
      H(addDays(e, 49), 'Whit Sunday'),
      H(addDays(e, 50), 'Whit Monday'),
      H(ymd(y, 12, 25), 'Christmas Day'),
      H(ymd(y, 12, 26), 'Second Day of Christmas'),
    ];
  },
  BR(y) {
    const e = easter(y);
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", 'Confraternização Universal'),
      H(addDays(e, -48), 'Carnival Monday', 'Carnaval (segunda-feira)'),
      H(addDays(e, -47), 'Carnival Tuesday', 'Carnaval (terça-feira)'),
      H(addDays(e, -2), 'Good Friday', 'Sexta-feira Santa'),
      H(ymd(y, 4, 21), 'Tiradentes', 'Tiradentes'),
      H(ymd(y, 5, 1), 'Labour Day', 'Dia do Trabalho'),
      H(addDays(e, 60), 'Corpus Christi', 'Corpus Christi'),
      H(ymd(y, 9, 7), 'Independence Day', 'Independência do Brasil'),
      H(ymd(y, 10, 12), 'Our Lady of Aparecida', 'Nossa Senhora Aparecida'),
      H(ymd(y, 11, 2), "All Souls' Day", 'Finados'),
      H(ymd(y, 11, 15), 'Republic Day', 'Proclamação da República'),
    ];
    if (y >= 2024) out.push(H(ymd(y, 11, 20), 'Black Consciousness Day', 'Dia Nacional de Zumbi e da Consciência Negra'));
    out.push(H(ymd(y, 12, 25), 'Christmas Day', 'Natal'));
    return out;
  },
  MX(y) {
    const out = [
      H(ymd(y, 1, 1), "New Year's Day", 'Año Nuevo'),
      H(nthWeekday(y, 2, MON, 1), 'Constitution Day', 'Día de la Constitución'),
      H(nthWeekday(y, 3, MON, 3), "Benito Juárez's Birthday", 'Natalicio de Benito Juárez'),
      H(ymd(y, 5, 1), 'Labour Day', 'Día del Trabajo'),
      H(ymd(y, 9, 16), 'Independence Day', 'Día de la Independencia'),
    ];
    // A new president takes office every six years: 1 October from 2024, 1 December before.
    if (y >= 2024 && (y - 2024) % 6 === 0) out.push(H(ymd(y, 10, 1), 'Inauguration Day', 'Transmisión del Poder Ejecutivo Federal'));
    if (y < 2024 && (2018 - y) % 6 === 0) out.push(H(ymd(y, 12, 1), 'Inauguration Day', 'Transmisión del Poder Ejecutivo Federal'));
    out.push(H(nthWeekday(y, 11, MON, 3), 'Revolution Day', 'Día de la Revolución'), H(ymd(y, 12, 25), 'Christmas Day', 'Navidad'));
    return out;
  },
};

/**
 * The year's holidays for a place, by day: [{ day, en, local?, observed? }]. A weekend holiday that the
 * country moves gets a second entry on its observed day (the holiday itself stays on its own day).
 */
export function holidaysFor(code, y) {
  const rule = RULES[code];
  if (!rule || !Number.isInteger(y)) return [];
  const list = rule(y);
  const out = list.map(({ sub, ...h }) => h);
  const moving = list.filter((h) => h.sub && isWeekend(h.day));
  if (code === 'US') {
    // Saturday → the Friday before, Sunday → the Monday after.
    for (const h of moving) out.push({ day: addDays(h.day, wd(h.day) === 6 ? -1 : 1), en: h.en, observed: true });
  } else {
    // The next weekday that isn't a holiday already (Christmas on a Saturday: Monday; Boxing Day: Tuesday).
    const taken = new Set(list.filter((h) => !isWeekend(h.day)).map((h) => h.day));
    for (const h of moving.sort((a, b) => a.day.localeCompare(b.day))) {
      let d = addDays(h.day, 1);
      while (isWeekend(d) || taken.has(d)) d = addDays(d, 1);
      taken.add(d);
      out.push({ day: d, en: h.en, ...(h.local ? { local: h.local } : {}), observed: true });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || Number(a.observed ?? false) - Number(b.observed ?? false));
}

/** Every holiday from one day to another (inclusive), with the years around them (an observed day can fall in the year before). */
export function holidaysBetween(code, from, to) {
  if (!RULES[code] || !/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '') || to < from) return [];
  const y0 = Number(from.slice(0, 4));
  const y1 = Math.min(Number(to.slice(0, 4)), y0 + 3);
  const out = [];
  for (let y = y0; y <= y1 + 1; y++) for (const h of holidaysFor(code, y)) if (h.day >= from && h.day <= to) out.push(h);
  return out;
}

// ---------------------------------------------------------------- which country

const ZONES = {
  US: /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Juneau|Sitka|Yakutat|Nome|Metlakatla|Adak|Boise|Detroit|Menominee|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+|Indianapolis|Louisville|Fort_Wayne)|Pacific\/Honolulu|US\/.+)$/,
  GB: /^(Europe\/London|GB)$/,
  'GB-NIR': /^Europe\/Belfast$/,
  IE: /^(Europe\/Dublin|Eire)$/,
  CA: /^(America\/(Toronto|Montreal|Vancouver|Edmonton|Calgary|Winnipeg|Regina|Swift_Current|Halifax|Glace_Bay|Moncton|Goose_Bay|St_Johns|Whitehorse|Dawson|Dawson_Creek|Fort_Nelson|Creston|Yellowknife|Inuvik|Iqaluit|Rankin_Inlet|Resolute|Cambridge_Bay|Thunder_Bay|Nipigon|Rainy_River|Atikokan|Blanc-Sablon|Coral_Harbour|Pangnirtung)|Canada\/.+)$/,
  AU: /^(Australia\/.+|Antarctica\/Macquarie)$/,
  DE: /^(Europe\/(Berlin|Busingen))$/,
  FR: /^Europe\/Paris$/,
  ES: /^(Europe\/Madrid|Atlantic\/Canary|Africa\/Ceuta)$/,
  IT: /^Europe\/Rome$/,
  NL: /^Europe\/Amsterdam$/,
  BR: /^(America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Boa_Vista|Rio_Branco|Noronha|Maceio|Araguaina|Santarem|Eirunepe)|Brazil\/.+)$/,
  MX: /^(America\/(Mexico_City|Cancun|Merida|Monterrey|Matamoros|Chihuahua|Ciudad_Juarez|Ojinaga|Hermosillo|Mazatlan|Bahia_Banderas|Tijuana|Ensenada)|Mexico\/.+)$/,
};
/** The country of a time zone, when it is one of ours ("America/Chicago" → "US"). */
export function placeFromZone(tz) {
  const z = String(tz ?? '');
  for (const [code, re] of Object.entries(ZONES)) if (re.test(z)) return code;
  return '';
}
/** The country of a locale with a region, when it is one of ours ("en-GB" → "GB", "pt-BR" → "BR"; "de" alone says nothing). */
export function placeFromLocale(loc) {
  let region = '';
  try {
    region = new Intl.Locale(String(loc ?? '')).region ?? '';
  } catch {
    region = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(String(loc ?? ''))?.[1]?.toUpperCase() ?? '';
  }
  return HOLIDAY_CODES.includes(region) ? region : '';
}
/** "Automatic": the time zone first (where the person lives), then the browser's languages. */
export function autoPlace(tz, locales = []) {
  return placeFromZone(tz) || locales.map(placeFromLocale).find(Boolean) || '';
}
/** What this device chose ('auto', 'none' or a code; anything else is 'auto'). */
export const holidayChoice = (raw) => (raw === 'none' || HOLIDAY_CODES.includes(raw) ? raw : 'auto');
/** The place to show for a choice ('' for none). */
export const holidayPlace = (choice, tz, locales) => (choice === 'none' ? '' : HOLIDAY_CODES.includes(choice) ? choice : autoPlace(tz, locales));

/**
 * The calendar's all-day items for a place between two days. `words` gives the view's strings:
 * { observed(name, style), source, readOnly }; `lang` picks the country's own names when the app speaks it.
 */
export function holidayItems(code, from, to, { lang = 'en', words = {} } = {}) {
  const place = HOLIDAY_PLACES.find((p) => p.code === code);
  if (!place) return [];
  const own = lang === place.lang && place.lang !== 'en';
  return holidaysBetween(code, from, to).map((h, i) => {
    const name = own && h.local ? h.local : h.en;
    return {
      id: `holiday:${code}:${h.day}:${i}`,
      kind: 'holiday',
      title: h.observed ? (words.observed ? words.observed(name, observedStyle(code)) : `${name} (observed)`) : name,
      start: h.day,
      end: addDays(h.day, 1),
      allDay: true,
      source: words.source ?? code,
      can: {},
      readOnly: words.readOnly ?? '',
      ...(h.observed ? { observed: true } : {}),
    };
  });
}
