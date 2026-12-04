// T212 J (W9): the statement PDF reader. Invented statements for "Alex": a checking statement with
// sections and a running balance, a card statement (payments are credits, CR), day-first dates, a
// December line on a January statement, a scanned PDF said plainly. Read-only: an import only adds
// transactions to the Money place; nothing logs in, pays, transfers or trades.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makePdf } from '../src/documents/pdf.ts';
import { LibraryStore } from '../src/library/store.ts';
import { importFile } from '../src/money/hub.ts';
import { readStatementPdf, statementAmount, statementDate, transactionsFromStatementText } from '../src/money/statement-pdf.ts';
import { moneyStore } from '../src/money/store.ts';
import { createMoneyTools } from '../src/tools/money.ts';
import { makeApp, tempDir } from './helpers.ts';

const pdfOf = (content: string) => makePdf({ format: 'pdf', title: 'Statement', template: 'plain', content } as never, () => undefined);
const CHECKING = `# Example Bank\n\nAlex Example, checking account\n\nStatement period 11/01/2026 - 11/30/2026\n\nBeginning balance 400.00\n\n## Deposits and additions\n\n11/03 Payroll Acme Inc 2,500.00\n\n## Withdrawals and subtractions\n\n11/05 Green Grocer #12 54.21 2,845.79\n\n11/07 City Power and Light 88.10\n\n11/09 Netflix.com 15.49\n\nEnding balance 2,742.20`;

test('amounts, dates and the statement year', () => {
  assert.deepEqual(statementAmount('1,234.56'), { cents: 123456, dir: 0 });
  assert.deepEqual(statementAmount('-45.00'), { cents: 4500, dir: -1 });
  assert.deepEqual(statementAmount('(12.50)'), { cents: 1250, dir: -1 });
  assert.deepEqual(statementAmount('500.00 CR'), { cents: 50000, dir: 1 });
  assert.deepEqual(statementAmount('1.234,56'), { cents: 123456, dir: 0 });
  assert.equal(statementAmount('12'), undefined);
  assert.equal(statementDate('11/05', 2026, 11, false), '2026-11-05');
  assert.equal(statementDate('05/11', 2026, 11, true), '2026-11-05');
  assert.equal(statementDate('Dec 30', 2027, 1, false), '2026-12-30', 'a December line on a January statement');
  assert.equal(statementDate('2026-11-05', 1999, null, false), '2026-11-05');
  assert.equal(statementDate('13/13', 2026, null, false), undefined);
});

test('a checking statement PDF: sections give the direction, the running balance is left out', async () => {
  const r = await readStatementPdf(pdfOf(CHECKING), 'Checking');
  assert.equal(r.card, false);
  assert.deepEqual(r.rows.map((x) => [x.date, x.description, x.amountCents]), [
    ['2026-11-03', 'Payroll Acme Inc', 250000],
    ['2026-11-05', 'Green Grocer #12', -5421],
    ['2026-11-07', 'City Power and Light', -8810],
    ['2026-11-09', 'Netflix.com', -1549],
  ]);
});

test('a card statement: charges are money out, a payment or CR is money in, day-first dates', () => {
  const text = ['Example Card', 'Credit card statement', 'Statement date 15/01/2027', 'Payment due date 05/02/2027', '20/12 Coffee Corner 4.50', '28/12 Payment thank you -300.00', '02/01 Bookshop 23.00', '03/01 Refund Bookshop 23.00 CR', 'New balance 4.50'].join('\n');
  const r = transactionsFromStatementText(text, 'Card', 2027);
  assert.equal(r.card, true);
  assert.deepEqual(r.rows.map((x) => [x.date, x.amountCents]), [
    ['2026-12-20', -450],
    ['2026-12-28', 30000],
    ['2027-01-02', -2300],
    ['2027-01-03', 2300],
  ]);
});

test('scanned or empty PDFs are said plainly', async () => {
  await assert.rejects(() => readStatementPdf(pdfOf('# Hello\n\nNo transactions here at all.'), 'X'), /No transactions were found/);
  await assert.rejects(() => readStatementPdf(Buffer.from('%PDF-1.4 broken'), 'X'), /could not be read|No transactions/);
});

test('import: the Money place and budget_import read a statement PDF (duplicates skipped)', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T12:00:00Z') });
  app.library = new LibraryStore(app.store.db, dir, () => app.now());
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const bytes = pdfOf(CHECKING);
  const r = await importFile(app, { name: 'november.pdf', bytes, account: 'Checking' });
  assert.equal(r.fromPdf, true);
  assert.equal(r.added, 4);
  assert.equal((await importFile(app, { name: 'november.pdf', bytes, account: 'Checking' })).duplicates, 4);
  assert.equal(moneyStore(app).transactions().length, 4);
  // Her tool.
  app.library.add({ name: 'card-december.pdf', bytes: pdfOf('Example Card\n\nCredit card statement\n\nStatement date 12/31/2026\n\n12/02 Garden Centre 61.20\n\n12/09 Payment thank you -61.20'), keep: true });
  const tool = createMoneyTools(() => app).find((x) => x.spec.name === 'budget_import')!;
  const out = await tool.run({ document: 'card-december.pdf', account: 'Card' }, { signal: new AbortController().signal } as never);
  assert.match(out, /Read 2 transactions/);
  assert.match(out, /Read from a PDF statement/);
});
