// T212 W9 (Noetrel 4.0.0): the statement PDF reader. A bank or card statement saved as a PDF becomes
// transactions for the Money place, read-only like every other import: she reads the person's own
// file, never logs in to a bank, pays, transfers or trades. The text comes from the library's own PDF
// reader (src/library/pdf.ts, no outside service); a scanned statement (pictures only) is said plainly.
// A transaction line starts with a date and ends with an amount (a running balance after it is left
// out). Which way the money went comes from, in order: a sign or CR/DR on the amount, the section the
// line is in ("Deposits", "Withdrawals", "Payments and credits", "Purchases"), and the kind of
// statement (on a card statement a plain amount is a charge). Pure functions; the tests run them on
// invented statements for "Alex".
import { readPdf } from '../library/pdf.ts';
import { MoneyParseError, type TxIn } from './parse.ts';

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const AMOUNT = String.raw`\(?-?[$€£]?\s?-?\d{1,3}(?:[,.\s]\d{3})*[.,]\d{2}\)?(?:\s?(?:CR|DR|-))?`;
const AMOUNT_RE = new RegExp(`(?:^|\\s)(${AMOUNT})(?=\\s|$)`, 'gi');
const LINE_DATE = /^\s*(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,4}\.?(?:\s+\d{4})?|[A-Za-z]{3,4}\.?\s+\d{1,2}(?:,?\s+\d{4})?)\s+(.+)$/;
const IN_SECTION = /^(deposits?|credits?|deposits and (?:other )?(?:additions|credits)|payments?(?:,| and| &) (?:other )?credits|money in|incoming|paid in|refunds?)(?:\s*\(continued\))?$/i;
const OUT_SECTION = /^(withdrawals?|debits?|withdrawals and (?:other )?(?:subtractions|debits)|purchases?(?: and (?:adjustments|cash advances))?|checks?(?: paid)?|fees?(?: charged)?|charges|money out|outgoing|paid out|card transactions|electronic withdrawals)(?:\s*\(continued\))?$/i;
const CARD = /\b(credit card|card account|minimum payment|payment due date|credit limit|new balance)\b/i;
const IN_WORDS = /\b(payment(?: received)?|thank you|refund|credit|deposit|salary|payroll|interest paid|transfer from|cashback|reversal)\b/i;
const SKIP = /^(opening|closing|beginning|ending|previous|new|total|statement|available|minimum|daily|average|balance)\b/i;

export interface StatementRead {
  rows: TxIn[];
  skipped: number;
  card: boolean;
  /** The year the dates without a year were read in (from the statement period). */
  year: number;
}

/** A statement amount in cents with its own direction (+1 in, -1 out, 0 not said). */
export function statementAmount(raw: string): { cents: number; dir: -1 | 0 | 1 } | undefined {
  let s = raw.trim();
  let dir: -1 | 0 | 1 = 0;
  if (/CR$/i.test(s)) dir = 1;
  else if (/DR$/i.test(s)) dir = -1;
  s = s.replace(/\s?(CR|DR)$/i, '');
  if (/^\(.*\)$/.test(s) || /^-|^[$€£]\s?-|-$/.test(s)) dir = -1;
  s = s.replace(/[()$€£\s-]/g, '');
  // 1.234,56 (comma decimals) or 1,234.56
  const comma = /,\d{2}$/.test(s);
  const digits = comma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  if (!/^\d+\.\d{2}$/.test(digits)) return undefined;
  return { cents: Math.round(Number(digits) * 100), dir };
}

/** The statement's year (its period or closing date), else the given fallback. */
export function statementYear(text: string, fallback: number): { year: number; endMonth: number | null } {
  const head = text.slice(0, 4000);
  const period = /(?:statement period|period|closing date|statement date|for the period|from)[^\n]{0,60}?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\s*(?:-|–|to|through)\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/i.exec(head);
  if (period) {
    const y = Number(period[6]);
    return { year: y < 100 ? 2000 + y : y, endMonth: Number(period[4]) <= 12 ? Number(period[4]) : Number(period[5]) };
  }
  const one = /(?:statement date|closing date|statement closing date)[^\n\d]{0,20}(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/i.exec(head);
  if (one) {
    const y = Number(one[3]);
    const a = Number(one[1]);
    return { year: y < 100 ? 2000 + y : y, endMonth: a > 12 ? Number(one[2]) : a };
  }
  const named = /(?:statement period|period|closing date|statement date)[^\n]{0,80}?([A-Za-z]{3,9})\.?\s+\d{1,2},?\s+(\d{4})(?![^\n]*\d{4})/i.exec(head) ?? /([A-Za-z]{3,9})\.?\s+\d{1,2},?\s+(20\d{2})/.exec(head);
  if (named) return { year: Number(named[2]), endMonth: MONTHS[named[1].slice(0, 3).toLowerCase()] ?? null };
  const y = /\b(20\d{2})\b/.exec(head);
  return { year: y ? Number(y[1]) : fallback, endMonth: null };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A date at the start of a line as YYYY-MM-DD (dayFirst: 05/01 is 5 January). */
export function statementDate(raw: string, year: number, endMonth: number | null, dayFirst: boolean): string | undefined {
  const s = raw.trim().replace(/\.$/, '');
  let y: number | undefined;
  let m: number | undefined;
  let d: number | undefined;
  let iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if ((iso = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(s))) {
    const a = Number(iso[1]);
    const b = Number(iso[2]);
    [m, d] = dayFirst ? [b, a] : [a, b];
    if (iso[3]) y = Number(iso[3]) < 100 ? 2000 + Number(iso[3]) : Number(iso[3]);
  } else {
    const dm = /^(\d{1,2})\s+([A-Za-z]{3,4})\.?(?:\s+(\d{4}))?$/.exec(s);
    const md = /^([A-Za-z]{3,4})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(s);
    if (dm) [d, m, y] = [Number(dm[1]), MONTHS[dm[2].toLowerCase()], dm[3] ? Number(dm[3]) : undefined];
    else if (md) [m, d, y] = [MONTHS[md[1].toLowerCase()], Number(md[2]), md[3] ? Number(md[3]) : undefined];
  }
  if (!m || !d || m > 12 || d > 31) return undefined;
  // No year: the statement's; a December line on a January statement is the year before.
  if (y === undefined) y = endMonth !== null && m > endMonth + 1 ? year - 1 : year;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Transactions from a statement's text (one line per row, as the PDF reader lays it out). */
export function transactionsFromStatementText(text: string, account: string, fallbackYear = new Date().getUTCFullYear()): StatementRead {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^#+\s*/, '').replace(/[*_|]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const card = CARD.test(text.slice(0, 6000));
  const { year, endMonth } = statementYear(text, fallbackYear);
  // Day first when a line starts with a first number over 12 (05/01 vs 13/01).
  const dayFirst = lines.some((l) => {
    const m = /^(\d{1,2})[/.](\d{1,2})\b/.exec(l);
    return Boolean(m && Number(m[1]) > 12 && Number(m[2]) <= 12);
  });
  const rows: TxIn[] = [];
  let section: -1 | 0 | 1 = 0;
  let skipped = 0;
  for (const line of lines) {
    const dated = LINE_DATE.exec(line);
    if (!dated) {
      const head = line.replace(/[:\s]+$/, '');
      if (head.length <= 60 && IN_SECTION.test(head)) section = 1;
      else if (head.length <= 60 && OUT_SECTION.test(head)) section = -1;
      continue;
    }
    const date = statementDate(dated[1], year, endMonth, dayFirst);
    const rest = dated[2];
    const amounts = [...rest.matchAll(AMOUNT_RE)];
    if (!date || !amounts.length) {
      if (date) skipped++;
      continue;
    }
    // A second date (the posting date) after the first is not part of the description.
    let desc = rest.slice(0, amounts[0].index).replace(/^\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\s+/, '').trim();
    desc = desc.replace(/\s+[$€£]$/, '').trim();
    if (!desc || SKIP.test(desc)) {
      skipped++;
      continue;
    }
    // Two or more amounts: the first is the transaction, the last a running balance.
    const amt = statementAmount(amounts[0][1]);
    if (!amt || amt.cents === 0) {
      skipped++;
      continue;
    }
    let dir: -1 | 1;
    if (amt.dir !== 0) dir = card ? (amt.dir === -1 ? 1 : -1) : amt.dir;
    else if (section !== 0) dir = section;
    else if (IN_WORDS.test(desc)) dir = 1;
    else dir = -1;
    // On a card statement CR means a credit (money in) whatever the sign rule above said.
    if (/CR$/i.test(amounts[0][1].trim())) dir = 1;
    rows.push({ date, description: desc.slice(0, 200), amountCents: dir * amt.cents, account, bankCategory: '' });
    if (rows.length >= 5000) break;
  }
  return { rows, skipped, card, year };
}

/** A statement PDF's bytes → transactions (read-only). Throws a plain MoneyParseError when it can't. */
export async function readStatementPdf(bytes: Buffer, account: string, fallbackYear?: number): Promise<StatementRead> {
  let text = '';
  let scanned = false;
  try {
    const r = await readPdf(bytes, { maxChars: 2_000_000 });
    text = r.parts.map((p) => p.text).join('\n');
    scanned = !text.trim() && r.images.length > 0;
  } catch (err) {
    throw new MoneyParseError(`This PDF could not be read (${(err as Error).message}). Download the CSV, Excel or OFX/QFX export from the bank instead.`);
  }
  if (scanned) throw new MoneyParseError('This statement is a scanned picture with no text in it, so it can\'t be read for budgets. Download the CSV or OFX/QFX export from the bank, or a text PDF of the statement.');
  const r = transactionsFromStatementText(text, account, fallbackYear);
  if (!r.rows.length) throw new MoneyParseError('No transactions were found in this PDF statement. It may use a layout she can\'t read yet: download the CSV or OFX/QFX export from the bank instead.');
  return r;
}
