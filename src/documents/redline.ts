// T208 group E (docs/DOC_PROJECTS.md): Word files for document projects.
//   - redlineDocx: two drafts as one Word file with real tracked changes (w:ins / w:del, author and
//     date), word by word inside a paragraph that changed, whole paragraphs where one was added or
//     taken out. Word's Review tab accepts or rejects each change.
//   - applyBrandTemplate: a made Word file dressed in the company's own template (.docx or .dotx): its
//     styles (fonts, colours, heading looks), its theme and its page size and margins. Styles the
//     template lacks are kept from the made file, so every paragraph still has a style.
//   - markdownIssues: what to fix before an export (headings that skip a level or are empty, sections
//     with nothing under them, pictures that can't be found, citations with no source).
// No dependency: the zip reader and writer already here (src/library/zip.ts, src/zip-write.ts).
import { openZip } from '../library/zip.ts';
import { diffTokens, diffWords, type DiffOp } from '../run-diff.ts';
import { zipStored } from '../zip-write.ts';
import { appXml, coreXml, xml } from './docx.ts';
import { repack } from './ooxml-edit.ts';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface Para {
  style: string | null;
  /** The bullet or number in front ("• ", "2. "), kept as plain text. */
  lead: string;
  text: string;
}

/** A Markdown block as a Word paragraph: its style and its text without the Markdown marks. */
function paraOf(block: string): Para {
  const line = block.replace(/\s*\n\s*/g, ' ').trim();
  let m: RegExpExecArray | null;
  if ((m = /^#\s+(.*)$/.exec(line))) return { style: 'Title', lead: '', text: m[1] };
  if ((m = /^##\s+(.*)$/.exec(line))) return { style: 'Heading1', lead: '', text: m[1] };
  if ((m = /^#{3,6}\s+(.*)$/.exec(line))) return { style: 'Heading2', lead: '', text: m[1] };
  if ((m = /^[-*]\s+(.*)$/.exec(line))) return { style: 'ListParagraph', lead: '• ', text: m[1] };
  if ((m = /^(\d+)\.\s+(.*)$/.exec(line))) return { style: 'ListParagraph', lead: `${m[1]}. `, text: m[2] };
  if ((m = /^>\s?(.*)$/.exec(line))) return { style: 'Quote', lead: '', text: m[1] };
  return { style: null, lead: '', text: line.replace(/\*\*([^*]+)\*\*/g, '$1') };
}

/** Markdown as paragraphs (one per block; each list item its own). */
export function paragraphsOf(md: string): string[] {
  const out: string[] = [];
  for (const block of md.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    // A list is one paragraph per item.
    if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) out.push(...lines.map((l) => l.trim()));
    else out.push(lines.join('\n').trim());
  }
  return out;
}

export interface RedlineStats {
  insertions: number;
  deletions: number;
}

/**
 * Two drafts (Markdown) as one Word file with tracked changes: `before` with every change to reach
 * `after` marked as a revision by `author` on `date`. Accepting all gives `after`; rejecting all gives `before`.
 */
export function redlineDocx(before: string, after: string, o: { title: string; author: string; date: Date }): { data: Buffer; stats: RedlineStats } {
  const a = paragraphsOf(before);
  const b = paragraphsOf(after);
  const date = o.date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const who = `w:author="${xml(o.author)}" w:date="${date}"`;
  let rev = 0;
  const stats: RedlineStats = { insertions: 0, deletions: 0 };
  const t = (s: string) => `<w:t xml:space="preserve">${xml(s)}</w:t>`;
  const plainRun = (s: string) => (s ? `<w:r>${t(s)}</w:r>` : '');
  const insRun = (s: string) => {
    if (!s) return '';
    stats.insertions++;
    return `<w:ins w:id="${++rev}" ${who}><w:r>${t(s)}</w:r></w:ins>`;
  };
  const delRun = (s: string) => {
    if (!s) return '';
    stats.deletions++;
    return `<w:del w:id="${++rev}" ${who}><w:r><w:delText xml:space="preserve">${xml(s)}</w:delText></w:r></w:del>`;
  };
  const pPr = (p: Para, mark = '') => (p.style || mark ? `<w:pPr>${p.style ? `<w:pStyle w:val="${p.style}"/>` : ''}${mark ? `<w:rPr>${mark}</w:rPr>` : ''}</w:pPr>` : '');
  const body: string[] = [];
  const whole = (raw: string, how: 'same' | 'ins' | 'del') => {
    const p = paraOf(raw);
    const text = p.lead + p.text;
    if (how === 'same') body.push(`<w:p>${pPr(p)}${plainRun(text)}</w:p>`);
    else if (how === 'ins') body.push(`<w:p>${pPr(p, `<w:ins w:id="${++rev}" ${who}/>`)}${insRun(text)}</w:p>`);
    else body.push(`<w:p>${pPr(p, `<w:del w:id="${++rev}" ${who}/>`)}${delRun(text)}</w:p>`);
  };
  const changed = (rawA: string, rawB: string) => {
    const pa = paraOf(rawA);
    const pb = paraOf(rawB);
    const runs: string[] = [];
    for (const op of mergeOps(diffWords(pa.lead + pa.text, pb.lead + pb.text))) runs.push(op.t === '=' ? plainRun(op.s) : op.t === '+' ? insRun(op.s) : delRun(op.s));
    body.push(`<w:p>${pPr(pb)}${runs.join('')}</w:p>`);
  };
  const ops = diffTokens(a, b);
  for (let i = 0; i < ops.length; ) {
    if (ops[i].t === '=') {
      whole(ops[i].s, 'same');
      i++;
      continue;
    }
    // A run of removed and added paragraphs: pair them up (a changed paragraph), the rest whole.
    const dels: string[] = [];
    const adds: string[] = [];
    while (i < ops.length && ops[i].t !== '=') {
      (ops[i].t === '-' ? dels : adds).push(ops[i].s);
      i++;
    }
    const pairs = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairs; k++) changed(dels[k], adds[k]);
    for (const d of dels.slice(pairs)) whole(d, 'del');
    for (const x of adds.slice(pairs)) whole(x, 'ins');
  }
  const document = `${HEAD}<w:document ${W}><w:body>${body.join('') || '<w:p/>'}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="708" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const style = (id: string, name: string, size: number, extra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/>${extra}</w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const styles = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style('Title', 'Title', 40)}${style('Heading1', 'heading 1', 30, '<w:outlineLvl w:val="0"/>')}${style('Heading2', 'heading 2', 26, '<w:outlineLvl w:val="1"/>')}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567" w:hanging="283"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/></w:rPr></w:style></w:styles>`;
  // Word opens with the changes shown (trackRevisions keeps tracking further edits on).
  const settings = `${HEAD}<w:settings ${W}><w:trackRevisions/></w:settings>`;
  const files: [string, string][] = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ['docProps/core.xml', coreXml(o.title)],
    ['docProps/app.xml', appXml()],
    ['word/document.xml', document],
    ['word/styles.xml', styles],
    ['word/settings.xml', settings],
    ['word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/settings" Target="settings.xml"/></Relationships>`],
  ];
  return { data: zipStored(files.map(([path, s]) => ({ path, data: Buffer.from(s, 'utf8') })), { deflate: true }), stats };
}

/** Joins neighbouring operations of the same kind (and a lone space between two changes into the change). */
export function mergeOps(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  for (const op of ops) {
    const last = out.at(-1);
    if (last && last.t === op.t) last.s += op.s;
    else out.push({ ...op });
  }
  return out;
}

// ------------------------------------------------------------------ the company template

const STYLE_RE = /<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>[\s\S]*?<\/w:style>/g;

/** Whether the bytes are a Word file or template with styles (a .docx or .dotx). */
export function isWordTemplate(bytes: Buffer): boolean {
  try {
    const z = openZip(bytes);
    return z.has('word/styles.xml') && z.has('word/document.xml');
  } catch {
    return false;
  }
}

/**
 * The made Word file in the template's dress: the template's styles (plus any style of the made file
 * the template lacks), its theme, and its page size and margins. The text is not touched.
 */
export function applyBrandTemplate(made: Buffer, template: Buffer): { data: Buffer; applied: string[] } {
  let mz: ReturnType<typeof openZip>;
  let tz: ReturnType<typeof openZip>;
  try {
    mz = openZip(made);
    tz = openZip(template);
  } catch {
    return { data: made, applied: [] };
  }
  const applied: string[] = [];
  const changed = new Map<string, string | Buffer>();
  const tStyles = tz.text('word/styles.xml');
  const mStyles = mz.text('word/styles.xml');
  if (tStyles && mStyles && /<\/w:styles>\s*$/.test(tStyles)) {
    const have = new Set([...tStyles.matchAll(STYLE_RE)].map((m) => m[1]));
    const missing = [...mStyles.matchAll(STYLE_RE)].filter((m) => !have.has(m[1])).map((m) => m[0]);
    changed.set('word/styles.xml', tStyles.replace(/<\/w:styles>\s*$/, `${missing.join('')}</w:styles>`));
    applied.push('styles');
  }
  const theme = tz.has('word/theme/theme1.xml') ? tz.read('word/theme/theme1.xml') : undefined;
  let rels = mz.text('word/_rels/document.xml.rels') ?? '';
  let types = mz.text('[Content_Types].xml') ?? '';
  if (theme && rels && types) {
    changed.set('word/theme/theme1.xml', theme);
    if (!/relationships\/theme"/.test(rels)) rels = rels.replace('</Relationships>', `<Relationship Id="rIdBrandTheme" Type="${REL}/theme" Target="theme/theme1.xml"/></Relationships>`);
    if (!types.includes('/word/theme/theme1.xml')) types = types.replace('</Types>', '<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>');
    changed.set('word/_rels/document.xml.rels', rels);
    changed.set('[Content_Types].xml', types);
    applied.push('theme');
  }
  // Page size and margins from the template's last section.
  const tDoc = tz.text('word/document.xml') ?? '';
  let mDoc = mz.text('word/document.xml') ?? '';
  const tSect = /<w:sectPr\b[\s\S]*<\/w:sectPr>/.exec(tDoc.slice(tDoc.lastIndexOf('<w:sectPr')))?.[0] ?? '';
  const pgSz = /<w:pgSz\b[^>]*\/>/.exec(tSect)?.[0];
  const pgMar = /<w:pgMar\b[^>]*\/>/.exec(tSect)?.[0];
  if ((pgSz || pgMar) && mDoc) {
    const at = mDoc.lastIndexOf('<w:sectPr');
    if (at >= 0) {
      let sect = mDoc.slice(at);
      if (pgSz) sect = sect.replace(/<w:pgSz\b[^>]*\/>/, pgSz);
      if (pgMar) sect = sect.replace(/<w:pgMar\b[^>]*\/>/, pgMar);
      mDoc = mDoc.slice(0, at) + sect;
      changed.set('word/document.xml', mDoc);
      applied.push('page');
    }
  }
  return { data: applied.length ? repack(mz, changed) : made, applied };
}

// ------------------------------------------------------------------ checks before an export

export type IssueKind = 'heading-skip' | 'heading-empty' | 'section-empty' | 'image-missing' | 'citation-missing' | 'suggestions-open';
export interface DocIssue {
  kind: IssueKind;
  /** The heading, picture or citation it is about. */
  where: string;
  /** Blocks the export until fixed or exported anyway. */
  serious: boolean;
}

/**
 * Problems in the Markdown that would show in the made file: a heading that skips a level (## then
 * ####), an empty heading, a heading with nothing under it, a picture that can't be found, and a
 * citation [n] with no source n.
 */
export function markdownIssues(md: string, o: { imageFound?: (ref: string) => boolean; sources?: number[] } = {}): DocIssue[] {
  const out: DocIssue[] = [];
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let prev = 0;
  let open: { title: string; level: number; body: boolean } | undefined;
  const close = () => {
    if (open && !open.body) out.push({ kind: 'section-empty', where: open.title, serious: false });
  };
  let fence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,6})(\s+(.*))?$/.exec(line);
    if (h) {
      const level = h[1].length;
      const title = (h[3] ?? '').replace(/[#\s]+$/, '').trim();
      if (!title) out.push({ kind: 'heading-empty', where: `${h[1]}`, serious: true });
      if (prev && level > prev + 1) out.push({ kind: 'heading-skip', where: title || h[1], serious: false });
      // A heading over sub-headings is not empty; close the one before only when it is at this level or deeper.
      if (open && level > open.level) open.body = true;
      close();
      open = { title: title || h[1], level, body: false };
      prev = level;
      continue;
    }
    if (line && open) open.body = true;
    for (const m of line.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)) {
      const ref = m[2];
      if (!/^(upload|library):/i.test(ref) || (o.imageFound && !o.imageFound(ref))) out.push({ kind: 'image-missing', where: m[1] || ref, serious: true });
    }
    if (o.sources) for (const m of line.matchAll(/\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\](?!\()/g)) for (const n of m[1].split(/[,;]/).map((x) => Number(x.trim()))) if (!o.sources.includes(n)) out.push({ kind: 'citation-missing', where: `[${n}]`, serious: true });
  }
  close();
  return out;
}
