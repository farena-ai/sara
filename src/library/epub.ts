// Reads EPUB e-books. An EPUB is a zip: META-INF/container.xml names the package file (OPF),
// whose manifest lists the files and whose spine gives the reading order. Each spine document
// is XHTML, turned into text by html.ts; every chapter with text becomes one part.
// T175: the book's own table of contents (the EPUB 3 nav document, else the EPUB 2 NCX) comes back
// as an outline pointing at those parts, for the Library's contents and section summaries.

import { type Block, blockText, htmlToText } from './html.ts';
import { resolvePath } from './ooxml.ts';
import type { DocOutline, DocPart, ReadResult } from './read.ts';
import { ReadError } from './read.ts';
import { attr, find, findAll, kid, kids, parseXml, textOf, type XmlElement } from './xml.ts';
import type { Zip } from './zip.ts';
import { en } from '../i18n.ts';

export function readEpub(zip: Zip, opts: { signal?: AbortSignal } = {}): ReadResult {
  const warnings: string[] = [];
  const container = zip.text('META-INF/container.xml');
  let opfPath = container ? attr(find(parseXml(container), 'rootfile'), 'full-path') : undefined;
  if (!opfPath || !zip.has(opfPath)) opfPath = [...zip.entries.keys()].find((k) => k.toLowerCase().endsWith('.opf'));
  if (!opfPath) throw new ReadError(en('This e-book is missing its table of contents file, so it may be damaged.'));
  const opf = parseXml(zip.text(opfPath) ?? '');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const title = textOf(find(find(opf, 'metadata'), 'title')).replace(/\s+/g, ' ').trim() || undefined;

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const item of findAll(find(opf, 'manifest'), 'item')) {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (id && href) manifest.set(id, { href: resolvePath(dir, href.split('#')[0]), type: attr(item, 'media-type') ?? '', props: attr(item, 'properties') ?? '' });
  }
  const ncxId = attr(find(opf, 'spine'), 'toc');
  let order: string[] = [];
  for (const ref of kids(find(opf, 'spine'), 'itemref')) {
    const m = manifest.get(attr(ref, 'idref') ?? '');
    if (m && !m.props.split(/\s+/).includes('nav')) order.push(m.href);
  }
  if (!order.length) {
    order = [...manifest.values()].filter((m) => /html/.test(m.type)).map((m) => m.href);
    if (order.length) warnings.push('This e-book has no reading order, so the chapters may be out of order.');
  }

  const parts: DocPart[] = [];
  const partOf = new Map<string, number>();
  const seen = new Set<string>();
  for (const href of order) {
    if (opts.signal?.aborted) throw new ReadError(en('Reading was stopped before it finished.'));
    if (seen.has(href) || !zip.has(href)) continue;
    seen.add(href);
    const { blocks } = htmlToText(zip.text(href) ?? '');
    if (!blocks.length) continue;
    const head = blocks.find((b: Block) => b.level === 1 || b.level === 2) ?? blocks.find((b) => b.level);
    const text = blocks.map(blockText).join('\n\n');
    const where = `chapter ${parts.length + 1}`;
    partOf.set(href, parts.length);
    parts.push(head ? { text, where, heading: head.text } : { text, where });
  }
  if (!parts.length) warnings.push('This e-book has no text in it (it may be all pictures).');
  let outline: DocOutline[] = [];
  try {
    outline = epubOutline(zip, [...manifest.values()], manifest.get(ncxId ?? '')?.href, partOf);
  } catch {
    outline = []; // a damaged table of contents: the headings make the contents instead
  }
  return { kind: 'epub', title, parts, images: [], warnings, ...(outline.length ? { outline } : {}) };
}

/** Most entries a table of contents gives (a huge one is cut, not refused). */
const MAX_OUTLINE = 3000;

/**
 * The book's table of contents: the EPUB 3 nav document (nav epub:type="toc"), else the EPUB 2
 * NCX. Each entry points at the part (chapter) its link opens; entries whose chapter has no text
 * are dropped. A link into the middle of a chapter keeps its anchor (the title finds the heading).
 */
export function epubOutline(zip: Zip, items: { href: string; type: string; props: string }[], ncxHref: string | undefined, partOf: Map<string, number>): DocOutline[] {
  const out: DocOutline[] = [];
  const add = (base: string, href: string | undefined, title: string, level: number) => {
    const t = title.replace(/\s+/g, ' ').trim();
    if (!href || !t || out.length >= MAX_OUTLINE) return;
    const [file, anchor] = href.split('#');
    const part = file ? partOf.get(resolvePath(base, file)) : undefined;
    if (part === undefined) return;
    out.push({ title: t.slice(0, 200), level: Math.min(6, level), part, ...(anchor ? { anchor } : {}) });
  };
  const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
  const nav = items.find((m) => m.props.split(/\s+/).includes('nav'));
  if (nav && zip.has(nav.href)) {
    const root = parseXml(zip.text(nav.href) ?? '');
    const toc = findAll(root, 'nav').find((n) => (attr(n, 'type') ?? '').split(/\s+/).includes('toc')) ?? find(root, 'nav');
    const walk = (list: XmlElement | undefined, level: number) => {
      for (const li of kids(list, 'li')) {
        const a = kid(li, 'a') ?? kid(li, 'span');
        if (a) add(dirOf(nav.href), attr(a, 'href'), textOf(a), level);
        walk(kid(li, 'ol') ?? kid(li, 'ul'), level + 1);
      }
    };
    walk(kid(toc, 'ol') ?? kid(toc, 'ul'), 1);
    if (out.length) return out;
  }
  const ncx = ncxHref ?? items.find((m) => m.type === 'application/x-dtbncx+xml')?.href;
  if (ncx && zip.has(ncx)) {
    const walk = (el: XmlElement | undefined, level: number) => {
      for (const p of kids(el, 'navPoint')) {
        add(dirOf(ncx), attr(kid(p, 'content'), 'src'), textOf(kid(p, 'navLabel')), level);
        walk(p, level + 1);
      }
    };
    walk(find(parseXml(zip.text(ncx) ?? ''), 'navMap'), 1);
  }
  return out;
}
