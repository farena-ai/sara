// T163: a strict RFC 5545 reader for the tests (no iCalendar package is a dependency here, and one isn't
// added just for tests). It checks what strict calendar apps refuse: line folding and CRLF, the component
// nesting, the required properties, value types that must agree (DTSTART/DTEND/EXDATE/RECURRENCE-ID/UNTIL),
// the RRULE grammar, and a VTIMEZONE for every TZID. `zoneOffset` reads a VTIMEZONE back (its yearly rules
// or listed changes) so a test can compare it with the zone data the runtime has.

export interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}
export interface Comp {
  name: string;
  props: Prop[];
  comps: Comp[];
}

const DATE = /^\d{8}$/;
const DATETIME = /^\d{8}T\d{6}Z?$/;
const OFFSET = /^[+-]\d{4}$/;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const RULE_KEYS = new Set(['FREQ', 'UNTIL', 'COUNT', 'INTERVAL', 'BYSECOND', 'BYMINUTE', 'BYHOUR', 'BYDAY', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYMONTH', 'BYSETPOS', 'WKST']);

function fail(msg: string): never {
  throw new Error(`ics: ${msg}`);
}

function parseLine(line: string): Prop {
  // name *(";" param) ":" value; param values may be quoted.
  const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/.exec(line);
  if (!m) fail(`not a content line: ${JSON.stringify(line)}`);
  const params: Record<string, string> = {};
  for (const p of m[2].matchAll(/;([A-Za-z0-9-]+)=((?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)/g)) params[p[1].toUpperCase()] = p[2].replace(/^"|"$/g, '');
  return { name: m[1].toUpperCase(), params, value: m[3] };
}

/** Reads the text strictly: throws on the first problem. */
export function parseStrict(text: string): Comp {
  if (!text.endsWith('\r\n')) fail('the last line must end with CRLF');
  if (/[^\r]\n/.test(text) || /\r(?!\n)/.test(text)) fail('every line must end with CRLF');
  const raw = text.slice(0, -2).split('\r\n');
  for (const l of raw) if (new TextEncoder().encode(l).length > 75) fail(`line longer than 75 octets: ${l.slice(0, 40)}…`);
  const lines: string[] = [];
  for (const l of raw) {
    if (l.startsWith(' ') || l.startsWith('\t')) {
      if (!lines.length) fail('a folded line with nothing before it');
      lines[lines.length - 1] += l.slice(1);
    } else lines.push(l);
  }
  const stack: Comp[] = [];
  let root: Comp | undefined;
  for (const l of lines) {
    const p = parseLine(l);
    if (p.name === 'BEGIN') {
      const c: Comp = { name: p.value.toUpperCase(), props: [], comps: [] };
      if (stack.length) stack[stack.length - 1].comps.push(c);
      else if (root) fail('more than one VCALENDAR');
      else root = c;
      stack.push(c);
    } else if (p.name === 'END') {
      const c = stack.pop();
      if (!c || c.name !== p.value.toUpperCase()) fail(`END:${p.value} doesn't close ${c?.name}`);
    } else {
      if (!stack.length) fail(`a property outside a component: ${p.name}`);
      stack[stack.length - 1].props.push(p);
    }
  }
  if (stack.length) fail(`${stack[stack.length - 1].name} is not closed`);
  if (!root || root.name !== 'VCALENDAR') fail('no VCALENDAR');
  validate(root);
  return root;
}

const all = (c: Comp, name: string) => c.props.filter((p) => p.name === name);
function one(c: Comp, name: string, required = true): Prop | undefined {
  const list = all(c, name);
  if (list.length > 1) fail(`${c.name} has ${name} more than once`);
  if (required && !list.length) fail(`${c.name} has no ${name}`);
  return list[0];
}
type Kind = 'DATE' | 'DATE-TIME';
function kindOf(p: Prop, v = p.value): Kind {
  if (p.params.VALUE === 'DATE') {
    if (!DATE.test(v)) fail(`${p.name} ${v} is not a DATE`);
    return 'DATE';
  }
  if (!DATETIME.test(v)) fail(`${p.name} ${v} is not a DATE-TIME`);
  if (p.params.TZID && v.endsWith('Z')) fail(`${p.name} has a TZID and a UTC time`);
  return 'DATE-TIME';
}

function validate(cal: Comp): void {
  if (one(cal, 'VERSION')!.value !== '2.0') fail('VERSION must be 2.0');
  one(cal, 'PRODID');
  const zones = new Set<string>();
  for (const c of cal.comps) {
    if (c.name !== 'VTIMEZONE') continue;
    const id = one(c, 'TZID')!.value;
    if (zones.has(id)) fail(`two VTIMEZONEs for ${id}`);
    zones.add(id);
    if (!c.comps.length) fail(`VTIMEZONE ${id} has no STANDARD or DAYLIGHT`);
    for (const s of c.comps) {
      if (s.name !== 'STANDARD' && s.name !== 'DAYLIGHT') fail(`${s.name} inside VTIMEZONE`);
      const st = one(s, 'DTSTART')!;
      if (!/^\d{8}T\d{6}$/.test(st.value)) fail(`${s.name} DTSTART must be a local DATE-TIME: ${st.value}`);
      if (!OFFSET.test(one(s, 'TZOFFSETFROM')!.value) || !OFFSET.test(one(s, 'TZOFFSETTO')!.value)) fail(`${s.name} offsets must be ±hhmm`);
      const r = one(s, 'RRULE', false);
      if (r) checkRule(r.value, 'DATE-TIME', false);
    }
  }
  const masters = new Map<string, Kind>();
  const events = cal.comps.filter((c) => c.name === 'VEVENT');
  for (const c of cal.comps) if (c.name !== 'VEVENT' && c.name !== 'VTIMEZONE') fail(`unexpected ${c.name}`);
  for (const ev of events) {
    if (ev.comps.length) fail('VEVENT with a sub-component');
    const uid = one(ev, 'UID')!.value;
    const stamp = one(ev, 'DTSTAMP')!;
    if (!/^\d{8}T\d{6}Z$/.test(stamp.value)) fail('DTSTAMP must be UTC');
    const start = one(ev, 'DTSTART')!;
    const k = kindOf(start);
    const end = one(ev, 'DTEND', false);
    if (end && one(ev, 'DURATION', false)) fail('DTEND and DURATION');
    if (end) {
      if (kindOf(end) !== k) fail(`DTEND is not a ${k} like DTSTART (${uid})`);
      if (k === 'DATE' && end.value <= start.value) fail(`DTEND not after DTSTART (${uid})`);
    }
    for (const p of [start, end, ...all(ev, 'EXDATE'), ...all(ev, 'RECURRENCE-ID')]) if (p?.params.TZID && !zones.has(p.params.TZID)) fail(`no VTIMEZONE for ${p.params.TZID}`);
    for (const ex of all(ev, 'EXDATE')) for (const v of ex.value.split(',')) if (kindOf(ex, v) !== k) fail(`EXDATE ${v} is not a ${k}`);
    const rule = one(ev, 'RRULE', false);
    if (rule) {
      checkRule(rule.value, k, Boolean(start.params.TZID) || start.value.endsWith('Z'));
      if (masters.has(uid)) fail(`two series with UID ${uid}`);
      masters.set(uid, k);
    }
    for (const t of ['SUMMARY', 'LOCATION', 'DESCRIPTION']) {
      const p = one(ev, t, t === 'SUMMARY');
      if (p && /(?<!\\)(?:\\\\)*[;,]/.test(p.value)) fail(`${t} has an unescaped ; or ,`);
    }
  }
  for (const ev of events) {
    const rid = one(ev, 'RECURRENCE-ID', false);
    if (!rid) continue;
    const uid = one(ev, 'UID')!.value;
    if (!masters.has(uid)) fail(`RECURRENCE-ID without its series (${uid})`);
    if (kindOf(rid) !== masters.get(uid)) fail(`RECURRENCE-ID is not a ${masters.get(uid)} like its series`);
  }
}

/** The RRULE grammar (RFC 5545 §3.3.10) and the UNTIL value type. */
export function checkRule(value: string, kind: Kind, utcUntil: boolean): Record<string, string> {
  const r: Record<string, string> = {};
  for (const part of value.split(';')) {
    const [k, v, extra] = part.split('=');
    if (!k || v === undefined || extra !== undefined || !RULE_KEYS.has(k)) fail(`bad rule part ${part}`);
    if (k in r) fail(`rule part ${k} twice`);
    r[k] = v;
  }
  if (!['SECONDLY', 'MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) fail(`bad FREQ ${r.FREQ}`);
  if (r.UNTIL && r.COUNT) fail('UNTIL and COUNT');
  if (r.UNTIL) {
    if (kind === 'DATE' ? !DATE.test(r.UNTIL) : !DATETIME.test(r.UNTIL)) fail(`UNTIL ${r.UNTIL} is not a ${kind}`);
    if (kind === 'DATE-TIME' && utcUntil && !r.UNTIL.endsWith('Z')) fail('UNTIL must be UTC');
  }
  const list = (k: string, re: RegExp, lo?: number, hi?: number) => {
    if (!r[k]) return;
    for (const v of r[k].split(',')) {
      if (!re.test(v)) fail(`bad ${k} ${v}`);
      const n = Math.abs(Number(v.replace(/[A-Z]+$/, '')) || 0);
      if (lo !== undefined && /\d/.test(v) && (n < lo || n > hi!)) fail(`${k} ${v} out of range`);
    }
  };
  list('BYMONTHDAY', /^[+-]?\d{1,2}$/, 1, 31);
  list('BYMONTH', /^\d{1,2}$/, 1, 12);
  list('BYSETPOS', /^[+-]?\d{1,3}$/, 1, 366);
  list('BYDAY', new RegExp(`^([+-]?\\d{1,2})?(${WD.join('|')})$`));
  if (r.BYDAY && /\d/.test(r.BYDAY) && !['MONTHLY', 'YEARLY'].includes(r.FREQ)) fail('BYDAY with a number needs MONTHLY or YEARLY');
  if (r.BYSETPOS && !Object.keys(r).some((k) => k.startsWith('BY') && k !== 'BYSETPOS')) fail('BYSETPOS without another BYxxx');
  if (r.INTERVAL && !/^[1-9]\d*$/.test(r.INTERVAL)) fail('bad INTERVAL');
  return r;
}

const toMin = (o: string) => (o[0] === '-' ? -1 : 1) * (Number(o.slice(1, 3)) * 60 + Number(o.slice(3, 5)));
const wallMs = (v: string) => Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(9, 11), +v.slice(11, 13), +v.slice(13, 15));

/** The UTC offset (minutes) a VTIMEZONE gives a local wall time ("YYYYMMDDTHHMMSS"): the latest onset at or before it. */
export function zoneOffset(cal: Comp, tzid: string, local: string): number {
  const tz = cal.comps.find((c) => c.name === 'VTIMEZONE' && one(c, 'TZID')!.value === tzid);
  if (!tz) fail(`no VTIMEZONE ${tzid}`);
  const at = wallMs(local);
  let best: { onset: number; to: number } | undefined;
  for (const s of tz.comps) {
    const start = wallMs(one(s, 'DTSTART')!.value);
    const to = toMin(one(s, 'TZOFFSETTO')!.value);
    const onsets = [start];
    const rr = one(s, 'RRULE', false);
    if (rr) {
      const r = checkRule(rr.value, 'DATE-TIME', false);
      if (r.FREQ !== 'YEARLY' || !r.BYMONTH || !r.BYDAY) fail('only yearly BYMONTH/BYDAY rules are read here');
      const m = /^([+-]?\d+)([A-Z]{2})$/.exec(r.BYDAY)!;
      const n = Number(m[1]);
      const wd = WD.indexOf(m[2]);
      const clock = start - Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate());
      for (let y = new Date(start).getUTCFullYear(); y <= new Date(at).getUTCFullYear(); y++) {
        const mo = Number(r.BYMONTH) - 1;
        const len = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
        const days = [];
        for (let d = 1; d <= len; d++) if (new Date(Date.UTC(y, mo, d)).getUTCDay() === wd) days.push(d);
        const d = n > 0 ? days[n - 1] : days[days.length + n];
        const on = Date.UTC(y, mo, d) + clock;
        if (on >= start) onsets.push(on);
      }
    }
    for (const on of onsets) if (on <= at && (!best || on > best.onset)) best = { onset: on, to };
  }
  if (!best) fail(`${local} is before every part of ${tzid}`);
  return best.to;
}
