// T91 (B5): how well the receipt check scores claims of making things (evals/claims-made-things.json:
// the real "I built it as a living web piece" case from the owner's server plus hand-written ones, each
// with the receipts of the tools that ran). Patterns only (the optional judge is scored by eval-claims.ts).
//
//   node scripts/eval-claims-made.ts                         (this version)
//   node scripts/eval-claims-made.ts --receipts <file.ts>    (another version of src/receipts.ts, e.g. an older one)
//
// Prints precision / recall / false positives and each wrong item; --json writes the rows next to it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import type { Receipt } from '../src/receipts.ts';
import { score } from './eval-claims.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface MadeItem {
  id: string;
  /** 'dev' was written with the T91 fix; 'heldout' after it was frozen. */
  set: string;
  claim: boolean;
  text: string;
  receipts: Partial<Receipt>[];
  prior?: Partial<Receipt>[];
}

const toReceipts = (xs: Partial<Receipt>[] = []): Receipt[] => xs.map((r) => ({ name: String(r.name), status: r.status ?? 'ok', args: r.args ?? {}, output: r.output ?? '' }));

export async function runMadeEval(receiptsModule?: string): Promise<{ rows: { id: string; set: string; claim: boolean; flagged: boolean; shown: boolean; asked: number; kinds: string[]; text: string }[]; sets: Record<string, ReturnType<typeof score>>; shown: Record<string, ReturnType<typeof score>> }> {
  const mod = (await import(receiptsModule ? pathToFileURL(resolve(receiptsModule)).href : '../src/receipts.ts')) as typeof import('../src/receipts.ts');
  const data = JSON.parse(readFileSync(join(ROOT, 'evals', 'claims-made-things.json'), 'utf8')) as { items: MadeItem[] };
  const rows = data.items.map((it) => {
    const claims = mod.checkClaims(it.text, toReceipts(it.receipts), toReceipts(it.prior));
    // What the optional judge would be asked about (on the owner's server it said yes to "I built" in another chat).
    const asked = claims.length ? 0 : mod.unsureClaims(it.text, toReceipts(it.receipts), toReceipts(it.prior)).length;
    // T93: `shown` = what the chat shows by default (clear misses; versions before T93 have no levels: all of them).
    return { id: it.id, set: it.set, claim: it.claim, flagged: claims.length > 0, shown: claims.some((c) => c.sure !== false), asked, kinds: claims.map((c) => c.kind), text: it.text };
  });
  const sets: Record<string, ReturnType<typeof score>> = { all: score(rows) };
  for (const set of new Set(rows.map((r) => r.set))) sets[set] = score(rows.filter((r) => r.set === set));
  const shown: Record<string, ReturnType<typeof score>> = { all: score(rows.map((r) => ({ claim: r.claim, flagged: r.shown }))) };
  for (const set of new Set(rows.map((r) => r.set))) shown[set] = score(rows.filter((r) => r.set === set).map((r) => ({ claim: r.claim, flagged: r.shown })));
  return { rows, sets, shown };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: opt } = parseArgs({ options: { receipts: { type: 'string', default: '' }, json: { type: 'string', default: '' } } });
  const { rows, sets, shown } = await runMadeEval(opt.receipts || undefined);
  for (const [label, table] of [['any claim ("Every possible one")', sets], ['shown by default (clear misses)', shown]] as const) {
    console.log(label);
    for (const [set, s] of Object.entries(table)) {
      const rs = set === 'all' ? rows : rows.filter((r) => r.set === set);
      console.log(`  ${set.padEnd(8)} ${String(rs.length).padStart(3)} items, ${String(rs.filter((r) => r.claim).length).padStart(2)} real misses: precision ${s.precision.toFixed(2)}, recall ${s.recall.toFixed(2)}, false positives ${s.fp} of ${s.fp + s.tn}, backed or not-a-claim replies sent to the judge ${rs.filter((r) => !r.claim && r.asked).length}`);
    }
  }
  for (const r of rows) if (r.claim !== r.flagged || r.claim !== r.shown) console.log(`  ${r.claim ? 'MISS ' : 'FALSE'} [${r.set}] ${r.flagged ? 'flag' : '-'}/${r.shown ? 'shown' : '-'} ${r.id}${r.kinds.length ? ` (${r.kinds.join(', ')})` : ''}: ${r.text.replace(/\n/g, ' ').slice(0, 100)}`);
  if (opt.json) writeFileSync(opt.json, `${JSON.stringify({ receipts: opt.receipts || 'src/receipts.ts', sets, shown, rows }, null, 2)}\n`);
}
