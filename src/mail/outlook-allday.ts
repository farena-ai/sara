// T168: the original day of an Outlook all-day time in a repeating series. Graph gives `originalStart` as
// an instant: midnight in the zone the series was made in, as UTC. Rounding it to the nearest day works
// from UTC-11 to UTC+11, but near the date line one UTC hour fits two days (10:00 UTC is midnight in Hawaii
// on that day and midnight in Kiribati the next), so UTC+12 to +14 (New Zealand in summer, Tonga, Samoa,
// Kiribati) came out a day early. The day is read, in order, from: an unmoved time of the same series in
// the same answer (its date and its instant give the zone's offset), the series' own zone
// (`originalStartTimeZone`, an IANA name or one of the Windows names near the date line), else left as the
// instant for the calendar's nearest-day rule.

export interface GraphOccurrence {
  isAllDay?: boolean;
  type?: string;
  seriesMasterId?: string;
  originalStart?: string;
  originalStartTimeZone?: string;
  start?: { dateTime?: string };
}

const DAY = 86_400_000;
/** Windows zone names where midnight's UTC hour alone is ambiguous (UTC-10 to -12 and UTC+12 to +14). */
const NEAR_DATE_LINE: Record<string, string> = {
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Chatham Islands Standard Time': 'Pacific/Chatham',
  'Fiji Standard Time': 'Pacific/Fiji',
  'Tonga Standard Time': 'Pacific/Tongatapu',
  'Samoa Standard Time': 'Pacific/Apia',
  'Line Islands Standard Time': 'Pacific/Kiritimati',
  'Kamchatka Standard Time': 'Asia/Kamchatka',
  'Russia Time Zone 11': 'Asia/Kamchatka',
  'UTC+12': 'Etc/GMT-12',
  'UTC+13': 'Etc/GMT-13',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Aleutian Standard Time': 'America/Adak',
  'Marquesas Standard Time': 'Pacific/Marquesas',
  'UTC-11': 'Etc/GMT+11',
  'Dateline Standard Time': 'Etc/GMT+12',
};

const asUtc = (s: string) => (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s.replace(/\.\d+$/, '')}Z`);

function zoneOf(name?: string): string | undefined {
  if (!name) return undefined;
  const zone = NEAR_DATE_LINE[name] ?? name;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/** Day and time of an instant in a zone. */
function wall(at: number, zone: string): { day: string; h: number; mi: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour), mi: Number(p.minute) };
}

/** The original day (YYYY-MM-DD) of each all-day row's `originalStart`, where it can be told for sure. */
export function allDayOriginals(rows: GraphOccurrence[]): (string | undefined)[] {
  // An unmoved time: its own date at midnight in the series' zone is its originalStart.
  const offset = new Map<string, number>();
  for (const r of rows) {
    if (!r.isAllDay || r.type !== 'occurrence' || !r.seriesMasterId || !r.originalStart || !r.start?.dateTime || offset.has(r.seriesMasterId)) continue;
    const at = Date.parse(asUtc(r.originalStart));
    const day = Date.parse(`${r.start.dateTime.slice(0, 10)}T00:00:00Z`);
    if (!Number.isNaN(at) && !Number.isNaN(day)) offset.set(r.seriesMasterId, at - day);
  }
  return rows.map((r) => {
    if (!r.isAllDay || !r.originalStart) return undefined;
    const at = Date.parse(asUtc(r.originalStart));
    if (Number.isNaN(at)) return undefined;
    const off = r.seriesMasterId ? offset.get(r.seriesMasterId) : undefined;
    // Rounded to the day: a clock change between the two times moves the offset by an hour.
    if (off !== undefined) return new Date(Math.round((at - off) / DAY) * DAY).toISOString().slice(0, 10);
    const zone = zoneOf(r.originalStartTimeZone);
    if (zone) {
      const w = wall(at, zone);
      if (w.h === 0 && w.mi === 0) return w.day;
    }
    return undefined;
  });
}
