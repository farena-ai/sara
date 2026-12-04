// T212 H item I12 (docs/VISUAL.md "Print-ready PDF"): posters, cards and labels at the right size, DPI
// and bleed, written as a PDF a print shop takes. Built on the PDF pieces of make_document
// (src/documents/pdf.ts: the standard fonts and text widths; src/documents/images.ts: JPEG and PNG as PDF
// images). Plain CPU work, no package, no GPU.
//   presets  posters (A4 to 24 × 36 in), cards (business cards, postcards, A6, 5 × 7 in) and label sheets
//            (Avery 5160 / L7160 style, round, 4 × 6 in shipping)
//   bleed    the picture runs past the cut line by the bleed (3 mm, or 1/8 in on inch sizes); the PDF has
//            its TrimBox and BleedBox set, and crop marks in the margin outside the bleed
//   DPI      the picture's pixels over the printed size: 300 and up is print quality, 200 is fine for a
//            poster seen from a step back, under 150 is said plainly (never refused)
//   text     a title and a few lines in the brand colours, kept inside the safe area
// Saved in the Library; nothing is sent to a printer or a print shop.
import { deflateSync } from 'node:zlib';
import type { AppContext } from '../chat.ts';
import { measure, pdfImage } from '../documents/images.ts';
import { lettersPdfCantShow, textWidth, toAnsi } from '../documents/pdf.ts';
import { BRAND } from '../identity.ts';
import { lookOf } from './charts.ts';
import { keepInLibrary, VisualError } from './jobs.ts';

const MM = 72 / 25.4;
const IN = 72;

export type PrintKind = 'poster' | 'card' | 'label';
export interface PrintPreset {
  id: string;
  kind: PrintKind;
  /** English name (the page translates its own). */
  name: string;
  /** The finished (cut) size in mm. */
  w: number;
  h: number;
  /** Bleed in mm (0: no bleed, e.g. labels on a sheet). */
  bleed: number;
  /** Labels: the sheet (mm), the grid and its margins and gaps. */
  sheet?: { w: number; h: number; cols: number; rows: number; left: number; top: number; gapX: number; gapY: number; round?: boolean };
}

const inch = (v: number) => Math.round(v * 25.4 * 1000) / 1000;
export const PRINT_PRESETS: readonly PrintPreset[] = [
  { id: 'poster-a4', kind: 'poster', name: 'Poster A4', w: 210, h: 297, bleed: 3 },
  { id: 'poster-a3', kind: 'poster', name: 'Poster A3', w: 297, h: 420, bleed: 3 },
  { id: 'poster-a2', kind: 'poster', name: 'Poster A2', w: 420, h: 594, bleed: 3 },
  { id: 'poster-18x24', kind: 'poster', name: 'Poster 18 × 24 in', w: inch(18), h: inch(24), bleed: inch(0.125) },
  { id: 'poster-24x36', kind: 'poster', name: 'Poster 24 × 36 in', w: inch(24), h: inch(36), bleed: inch(0.125) },
  { id: 'card-us', kind: 'card', name: 'Business card 3.5 × 2 in', w: inch(3.5), h: inch(2), bleed: inch(0.125) },
  { id: 'card-eu', kind: 'card', name: 'Business card 85 × 55 mm', w: 85, h: 55, bleed: 3 },
  { id: 'postcard-6x4', kind: 'card', name: 'Postcard 6 × 4 in', w: inch(6), h: inch(4), bleed: inch(0.125) },
  { id: 'card-a6', kind: 'card', name: 'Card A6', w: 105, h: 148, bleed: 3 },
  { id: 'card-5x7', kind: 'card', name: 'Greeting card 5 × 7 in', w: inch(5), h: inch(7), bleed: inch(0.125) },
  { id: 'labels-5160', kind: 'label', name: 'Address labels, 30 per Letter sheet', w: inch(2.625), h: inch(1), bleed: 0, sheet: { w: inch(8.5), h: inch(11), cols: 3, rows: 10, left: inch(0.1875), top: inch(0.5), gapX: inch(0.125), gapY: 0 } },
  { id: 'labels-l7160', kind: 'label', name: 'Address labels, 21 per A4 sheet', w: 63.5, h: 38.1, bleed: 0, sheet: { w: 210, h: 297, cols: 3, rows: 7, left: 7.2, top: 15.15, gapX: 2.5, gapY: 0 } },
  { id: 'labels-round-2in', kind: 'label', name: 'Round labels 2 in, 12 per Letter sheet', w: inch(2), h: inch(2), bleed: 0, sheet: { w: inch(8.5), h: inch(11), cols: 3, rows: 4, left: inch(0.625), top: inch(0.75), gapX: inch(0.625), gapY: inch(0.5), round: true } },
  { id: 'label-4x6', kind: 'label', name: 'Shipping label 4 × 6 in', w: inch(4), h: inch(6), bleed: 0 },
];
export const presetOf = (id: string): PrintPreset | undefined => PRINT_PRESETS.find((p) => p.id === id);

export interface PrintAsk {
  preset: string;
  /** Library picture (PNG or JPEG). Optional: text on the brand colour works too. */
  libraryId?: number;
  /** fill: the picture covers the whole piece, bleed included (cut to shape); fit: whole, inside the safe area. */
  placement?: 'fill' | 'fit';
  /** Portrait or landscape (the preset's own when not given). */
  landscape?: boolean;
  title?: string;
  lines?: string[];
  /** top, middle or bottom. */
  textAt?: 'top' | 'middle' | 'bottom';
  /** Brand colours of this project (background, title colour); the plain look without one. */
  projectId?: number;
  /** Crop marks (cut lines) outside the bleed; on by default for posters and cards. */
  cropMarks?: boolean;
  /** Labels: how many on the sheet (default: all). */
  count?: number;
}

export type DpiVerdict = 'print' | 'fine' | 'low' | 'none';
export interface PrintCheck {
  preset: PrintPreset;
  /** Width and height printed (mm), the bleed included. */
  printW: number;
  printH: number;
  /** The picture's effective DPI where it is printed (null without a picture). */
  dpi: number | null;
  verdict: DpiVerdict;
  /** Pixels a 300 DPI picture would need (for the bleed area). */
  need: { w: number; h: number };
  warnings: string[];
}

/** Effective DPI and what to say about it, before making anything. */
export function checkPrint(preset: PrintPreset, pic: { width: number; height: number } | undefined, o: { landscape?: boolean; placement?: 'fill' | 'fit' } = {}): PrintCheck {
  const [tw0, th0] = o.landscape ? [Math.max(preset.w, preset.h), Math.min(preset.w, preset.h)] : [preset.w, preset.h];
  const printW = tw0 + preset.bleed * 2;
  const printH = th0 + preset.bleed * 2;
  const need = { w: Math.ceil((printW / 25.4) * 300), h: Math.ceil((printH / 25.4) * 300) };
  const warnings: string[] = [];
  if (!pic) return { preset, printW, printH, dpi: null, verdict: 'none', need, warnings };
  const wIn = printW / 25.4;
  const hIn = printH / 25.4;
  // Inches per pixel where it is printed: covering the piece (fill) or kept whole (fit).
  const k = o.placement === 'fit' ? Math.min(wIn / pic.width, hIn / pic.height) : Math.max(wIn / pic.width, hIn / pic.height);
  const scale = 1 / k;
  const dpi = Math.round(scale);
  const verdict: DpiVerdict = dpi >= 300 ? 'print' : dpi >= (preset.kind === 'poster' ? 150 : 200) ? 'fine' : 'low';
  if (verdict === 'low') warnings.push(`The picture is ${dpi} DPI at this size, so it will look soft or blocky. For sharp print it needs about ${need.w} × ${need.h} pixels; upscale it in the Image studio or pick a smaller size.`);
  else if (verdict === 'fine') warnings.push(`The picture is ${dpi} DPI at this size: fine from a little distance, not razor sharp up close (300 DPI is print quality).`);
  const ar = pic.width / pic.height;
  const box = printW / printH;
  if (o.placement !== 'fit' && Math.abs(ar - box) / box > 0.15) warnings.push('The picture has another shape than the print, so its edges are cut off to fill it. Pick Fit to keep it whole.');
  return { preset, printW, printH, dpi, verdict, need, warnings };
}

const n = (v: number) => (Math.round(v * 1000) / 1000).toString();
function pdfStr(s: string): string {
  let out = '(';
  for (const ch of toAnsi(s)) {
    const c = ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (c < 32 || c > 126) out += `\\${c.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return `${out})`;
}
const rgbOps = (hex: string) => [1, 3, 5].map((i) => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

interface Piece {
  /** The cut box (points), from the page's bottom-left. */
  x: number;
  y: number;
  w: number;
  h: number;
  bleed: number;
  round?: boolean;
}

export interface MadePrint {
  libraryId: number;
  pdf: Buffer;
  check: PrintCheck;
  pages: number;
  pieces: number;
  /** Letters the PDF's built-in fonts can't show (they print as their closest Latin letter or "?"). */
  cantShow: string[];
}

/** The print-ready PDF (one page; a label sheet is one page with every label on it). */
export function printPdf(ask: PrintAsk, picture: Buffer | undefined, look: ReturnType<typeof lookOf>): { pdf: Buffer; check: PrintCheck; pieces: number; cantShow: string[] } {
  const preset = presetOf(String(ask.preset ?? ''));
  if (!preset) throw new VisualError(`Pick a print size: ${PRINT_PRESETS.map((p) => p.id).join(', ')}.`);
  const pic = picture ? measure(picture) : undefined;
  if (picture && (!pic || (pic.mime !== 'image/png' && pic.mime !== 'image/jpeg'))) throw new VisualError('The picture must be a PNG or JPEG.');
  const img = pic ? pdfImage(pic) : undefined;
  if (pic && !img) throw new VisualError('This PNG cannot go into a PDF (interlaced or an odd kind); save it again as a plain PNG or JPEG.');
  const landscape = Boolean(ask.landscape) && !preset.sheet;
  const placement = ask.placement === 'fit' ? 'fit' : 'fill';
  const check = checkPrint(preset, pic, { landscape, placement });
  const [tw0, th0] = landscape ? [Math.max(preset.w, preset.h), Math.min(preset.w, preset.h)] : [preset.w, preset.h];
  const W = tw0 * MM;
  const H = th0 * MM;
  const bleed = preset.bleed * MM;
  const marks = ask.cropMarks ?? preset.kind !== 'label';
  // The margin around the bleed for crop marks and the slug line.
  const slug = marks ? 12 * MM : 0;
  let pageW: number;
  let pageH: number;
  const pieces: Piece[] = [];
  if (preset.sheet) {
    const s = preset.sheet;
    pageW = s.w * MM;
    pageH = s.h * MM;
    const total = s.cols * s.rows;
    const count = Math.max(1, Math.min(total, Math.round(Number(ask.count) || total)));
    for (let i = 0; i < count; i++) {
      const c = i % s.cols;
      const r = Math.floor(i / s.cols);
      pieces.push({ x: (s.left + c * (preset.w + s.gapX)) * MM, y: pageH - (s.top + r * (preset.h + s.gapY) + preset.h) * MM, w: W, h: H, bleed: 0, ...(s.round ? { round: true } : {}) });
    }
  } else {
    pageW = W + 2 * (bleed + slug);
    pageH = H + 2 * (bleed + slug);
    pieces.push({ x: bleed + slug, y: bleed + slug, w: W, h: H, bleed });
  }
  const ops: string[] = [];
  const title = String(ask.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const lines = (ask.lines ?? []).map((l) => String(l).replace(/\s+/g, ' ').trim().slice(0, 160)).filter(Boolean).slice(0, 6);
  const cantShow = lettersPdfCantShow([title, ...lines].join(' '));
  const bg = look.colors.background;
  const fg = picture && placement === 'fill' ? '#ffffff' : look.colors.text;
  const titleColour = picture && placement === 'fill' ? '#ffffff' : look.colors.primary;
  for (const p of pieces) {
    const bx = p.x - p.bleed;
    const by = p.y - p.bleed;
    const bw = p.w + 2 * p.bleed;
    const bh = p.h + 2 * p.bleed;
    ops.push('q');
    // The piece's own shape (round labels are circles), the bleed included.
    if (p.round) ops.push(circlePath(p.x + p.w / 2, p.y + p.h / 2, Math.min(p.w, p.h) / 2 + p.bleed), 'W n');
    else ops.push(`${n(bx)} ${n(by)} ${n(bw)} ${n(bh)} re W n`);
    ops.push(`${rgbOps(bg)} rg ${n(bx)} ${n(by)} ${n(bw)} ${n(bh)} re f`);
    if (img && pic) {
      const safe = safeMargin(preset) * MM;
      const area = placement === 'fill' ? { x: bx, y: by, w: bw, h: bh } : { x: p.x + safe, y: p.y + safe, w: p.w - 2 * safe, h: p.h - 2 * safe };
      const k = placement === 'fill' ? Math.max(area.w / pic.width, area.h / pic.height) : Math.min(area.w / pic.width, area.h / pic.height);
      const iw = pic.width * k;
      const ih = pic.height * k;
      ops.push(`q ${n(iw)} 0 0 ${n(ih)} ${n(area.x + (area.w - iw) / 2)} ${n(area.y + (area.h - ih) / 2)} cm /Im1 Do Q`);
      // A soft shade under the words so they read on any picture.
      if ((title || lines.length) && placement === 'fill') {
        const shadeH = p.h * (ask.textAt === 'middle' ? 0.4 : 0.32);
        const sy = ask.textAt === 'top' ? p.y + p.h - shadeH : ask.textAt === 'middle' ? p.y + (p.h - shadeH) / 2 : by;
        ops.push(`q /GS1 gs 0 0 0 rg ${n(bx)} ${n(sy)} ${n(bw)} ${n(ask.textAt === 'top' ? shadeH + p.bleed : ask.textAt === 'middle' ? shadeH : shadeH + p.bleed)} re f Q`);
      }
    }
    if (title || lines.length) ops.push(...textBlock(p, preset, title, lines, ask.textAt ?? (picture ? 'bottom' : 'middle'), titleColour, fg));
    ops.push('Q');
  }
  if (marks && !preset.sheet) ops.push(...cropMarks(pieces[0], slug), slugLine(pieces[0], preset, check, landscape));
  if (preset.sheet && marks) for (const p of pieces) ops.push(...cropMarks(p, 6 * MM));
  // The PDF objects.
  const objs: (string | Buffer)[] = [];
  const add = (o: string | Buffer) => objs.push(o) && objs.length;
  const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('PAGES');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  add(`<< /Title ${pdfStr(title || preset.name)} /Creator (${BRAND}) /Producer (${BRAND}) >>`);
  add('<< /Type /ExtGState /ca 0.45 /CA 0.45 >>');
  let imId = 0;
  if (img) {
    let maskRef = '';
    if (img.mask) maskRef = ` /SMask ${add(stream(`/Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ${img.mask.dict}`, img.mask.data))} 0 R`;
    imId = add(stream(`/Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ${img.dict}${maskRef}`, img.data));
  }
  const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
  const contentId = add(stream('/Filter /FlateDecode', content));
  const p0 = pieces[0];
  const boxes = preset.sheet ? '' : ` /TrimBox [${n(p0.x)} ${n(p0.y)} ${n(p0.x + p0.w)} ${n(p0.y + p0.h)}] /BleedBox [${n(p0.x - p0.bleed)} ${n(p0.y - p0.bleed)} ${n(p0.x + p0.w + p0.bleed)} ${n(p0.y + p0.h + p0.bleed)}]`;
  const pageId = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pageW)} ${n(pageH)}]${boxes} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /ExtGState << /GS1 6 0 R >>${imId ? ` /XObject << /Im1 ${imId} 0 R >>` : ''} >> /Contents ${contentId} 0 R >>`);
  objs[1] = `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`;
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let size = chunks[0].length;
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(size);
    const c = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), typeof body === 'string' ? Buffer.from(body, 'latin1') : body, Buffer.from('\nendobj\n', 'latin1')]);
    chunks.push(c);
    size += c.length;
  });
  chunks.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${size}\n%%EOF\n`, 'latin1'));
  return { pdf: Buffer.concat(chunks), check, pieces: pieces.length, cantShow };
}

/** The safe area's distance inside the cut (mm): words and a fitted picture stay inside it. */
export const safeMargin = (p: PrintPreset): number => (p.kind === 'poster' ? 10 : p.kind === 'card' ? 4 : 2.5);

function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.5523 * r;
  return `${n(cx + r)} ${n(cy)} m ${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c ${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c ${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c ${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c h`;
}

/** The title and lines, sized to the piece and wrapped inside the safe area. */
function textBlock(p: Piece, preset: PrintPreset, title: string, lines: string[], at: 'top' | 'middle' | 'bottom', titleColour: string, colour: string): string[] {
  const safe = safeMargin(preset) * MM * (p.round ? 2.2 : 1);
  const maxW = p.w - 2 * safe;
  const short = Math.min(p.w, p.h);
  let ts = Math.max(7, Math.min(short * 0.12, 96));
  let ls = Math.max(5.5, Math.min(ts * 0.45, 28));
  const wrap = (s: string, size: number, bold: boolean): string[] => {
    const words = toAnsi(s).split(' ');
    const out: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (!cur || textWidth(next, bold ? 'F2' : 'F1', size) <= maxW) cur = next;
      else {
        out.push(cur);
        cur = w;
      }
    }
    if (cur) out.push(cur);
    return out;
  };
  let tl = title ? wrap(title, ts, true) : [];
  let bl = lines.flatMap((l) => wrap(l, ls, false));
  const height = () => tl.length * ts * 1.15 + (tl.length && bl.length ? ls * 0.6 : 0) + bl.length * ls * 1.3;
  // Smaller until it fits the safe area (in width and height).
  for (let i = 0; i < 30 && (height() > p.h - 2 * safe || [...tl.map((t) => textWidth(t, 'F2', ts)), ...bl.map((b) => textWidth(b, 'F1', ls))].some((w) => w > maxW)); i++) {
    ts *= 0.9;
    ls = Math.max(4.5, ls * 0.92);
    tl = title ? wrap(title, ts, true) : [];
    bl = lines.flatMap((l) => wrap(l, ls, false));
  }
  const total = height();
  let y = at === 'top' ? p.y + p.h - safe : at === 'middle' ? p.y + (p.h + total) / 2 : p.y + safe + total;
  const out: string[] = [];
  const centre = (s: string, f: 'F1' | 'F2', size: number) => p.x + (p.w - textWidth(s, f, size)) / 2;
  for (const t of tl) {
    y -= ts;
    out.push(`BT /F2 ${n(ts)} Tf ${rgbOps(titleColour)} rg 1 0 0 1 ${n(centre(t, 'F2', ts))} ${n(y)} Tm ${pdfStr(t)} Tj ET`);
    y -= ts * 0.15;
  }
  if (tl.length && bl.length) y -= ls * 0.6;
  for (const b of bl) {
    y -= ls;
    out.push(`BT /F1 ${n(ls)} Tf ${rgbOps(colour)} rg 1 0 0 1 ${n(centre(b, 'F1', ls))} ${n(y)} Tm ${pdfStr(b)} Tj ET`);
    y -= ls * 0.3;
  }
  return out;
}

/** Crop marks at the four corners, outside the bleed (0.25 pt, registration black). */
function cropMarks(p: Piece, room: number): string[] {
  const off = Math.max(p.bleed, 2 * MM) + 1;
  const len = Math.min(room - 2, 6 * MM);
  if (len <= 2) return [];
  const out = ['q 0.25 w 0 0 0 RG'];
  for (const [cx, sx] of [[p.x, -1], [p.x + p.w, 1]] as const)
    for (const [cy, sy] of [[p.y, -1], [p.y + p.h, 1]] as const) {
      out.push(`${n(cx + sx * off)} ${n(cy)} m ${n(cx + sx * (off + len))} ${n(cy)} l S`);
      out.push(`${n(cx)} ${n(cy + sy * off)} m ${n(cx)} ${n(cy + sy * (off + len))} l S`);
    }
  out.push('Q');
  return out;
}

function slugLine(p: Piece, preset: PrintPreset, c: PrintCheck, landscape: boolean): string {
  const [w, h] = landscape ? [Math.max(preset.w, preset.h), Math.min(preset.w, preset.h)] : [preset.w, preset.h];
  const s = toAnsi(`${preset.name}${landscape ? ' (landscape)' : ''} · cut ${Math.round(w * 10) / 10} × ${Math.round(h * 10) / 10} mm · bleed ${Math.round(preset.bleed * 10) / 10} mm${c.dpi ? ` · ${c.dpi} DPI` : ''}`);
  return `BT /F1 6 Tf 0.35 0.35 0.35 rg 1 0 0 1 ${n(p.x)} ${n(p.y - p.bleed - 9.5 * MM)} Tm ${pdfStr(s)} Tj ET`;
}

/** Makes the PDF from a Library picture (and/or words) and keeps it in the Library. */
export function makePrint(app: AppContext, ask: PrintAsk): MadePrint {
  let picture: Buffer | undefined;
  if (ask.libraryId !== undefined && ask.libraryId !== null && String(ask.libraryId) !== '') {
    const doc = app.library?.get(Number(ask.libraryId));
    picture = doc ? app.library!.file(doc) : undefined;
    if (!picture) throw new VisualError('That picture is not in the Library.', 404);
  }
  if (!picture && !String(ask.title ?? '').trim() && !(ask.lines ?? []).some((l) => String(l).trim())) throw new VisualError('Pick a picture or write the words to print.');
  const look = lookOf(app, ask.projectId);
  const r = printPdf(ask, picture, look);
  const name = `${String(ask.title ?? '').trim().slice(0, 60) || r.check.preset.name} (print).pdf`;
  const libraryId = keepInLibrary(app, name, r.pdf, `Print-ready PDF: ${r.check.preset.name}, ${r.pieces} piece(s).`);
  return { libraryId, pdf: r.pdf, check: r.check, pages: 1, pieces: r.pieces, cantShow: r.cantShow };
}

/** One sentence for chat about a made PDF. */
export function printText(m: Pick<MadePrint, 'libraryId' | 'check' | 'pieces' | 'cantShow'>): string {
  const c = m.check;
  const dpi = c.dpi === null ? 'no picture' : `${c.dpi} DPI (${c.verdict === 'print' ? 'print quality' : c.verdict === 'fine' ? 'fine from a distance' : 'low: it will look soft'})`;
  return `The print-ready PDF is in the Library (#${m.libraryId}): ${c.preset.name}, ${Math.round(c.printW * 10) / 10} × ${Math.round(c.printH * 10) / 10} mm with the bleed, ${dpi}${m.pieces > 1 ? `, ${m.pieces} labels on the sheet` : ''}.${c.warnings.length ? ` ${c.warnings.join(' ')}` : ''}${m.cantShow.length ? ` These letters can't be set as text in this PDF: ${m.cantShow.join(' ')}; put them in the picture instead.` : ''}`;
}
