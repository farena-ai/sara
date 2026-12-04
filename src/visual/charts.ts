// T212 H item I9 (docs/VISUAL.md "Charts and infographics"): charts and one-page infographics from data
// or documents, in a project's brand kit (src/imaging/brand.ts: the design system's colours and fonts,
// the main logo). Drawn here as SVG (no package, no browser, no GPU): crisp at any size, opens in every
// browser and design tool, and a site of the project can use the file as it is.
//   data     pasted CSV or TSV, "label: value" lines, a CSV or Excel file from the Library
//            (src/table-query.ts readTable), or rows she pulls out of a document in chat
//   kinds    bar (sideways), column, line, pie, donut, and number tiles
//   layout   a plain chart, or an infographic: a header band with the logo, the title and a line under
//            it, up to four number tiles, the chart, a few short notes and the source
// Saved in the Library (and, for a project with a workspace, in brand/charts/ there).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { textWidth } from '../documents/pdf.ts';
import { getBrand, logoBytes, mainLogo, type BrandView } from '../imaging/brand.ts';
import { DEFAULT_DESIGN } from '../platform/design.ts';
import { workspaceOf } from '../platform/common.ts';
import { readTable, tableFromGrid, toNumber, type Table } from '../table-query.ts';
import { parseCsv } from '../library/read.ts';
import { keepInLibrary, VisualError } from './jobs.ts';

export const CHART_KINDS = ['bar', 'column', 'line', 'pie', 'donut', 'tiles'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const CHART_SIZES = { square: [1080, 1080], wide: [1600, 900], story: [1080, 1920], a4: [1240, 1754] } as const;
export type ChartSize = keyof typeof CHART_SIZES;
export const CHART_LIMITS = { points: 40, series: 4, notes: 5, tiles: 4, title: 90, text: 160 } as const;

export interface Series {
  name: string;
  values: number[];
}
export interface ChartData {
  labels: string[];
  series: Series[];
}
export interface ChartAsk {
  title: string;
  subtitle?: string;
  kind?: ChartKind;
  /** chart: the chart alone; infographic: header, tiles, chart, notes and source. */
  layout?: 'chart' | 'infographic';
  size?: ChartSize;
  /** Pasted data: CSV, TSV or "label: value" lines. */
  data?: string;
  /** A CSV or Excel file in the Library. */
  libraryId?: number;
  sheet?: string;
  /** Rows given directly (her tool): the first column is the label. */
  rows?: (string | number)[][];
  columns?: string[];
  /** Which columns are the values (names); default: every column that holds numbers. */
  valueColumns?: string[];
  /** Number tiles; default (infographic): the total, the biggest and the average of the first series. */
  tiles?: { label: string; value: string }[];
  notes?: string[];
  source?: string;
  /** A unit after numbers ("%", " kg", "€" goes before). */
  unit?: string;
  projectId?: number;
}

export interface Look {
  colors: { primary: string; secondary: string; accent: string; background: string; surface: string; text: string; muted: string };
  fonts: { heading: string; body: string };
  name: string;
  logo?: { mime: string; data: string; w: number; h: number };
}

const HEX = /^#[0-9a-f]{6}$/i;
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const r1 = (v: number) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------------------- data

/** The table behind the chart, from whichever source was given. */
export function tableOf(app: AppContext | undefined, a: Pick<ChartAsk, 'data' | 'libraryId' | 'sheet' | 'rows' | 'columns'>): Table {
  if (a.rows?.length) {
    const cols = a.columns?.length ? a.columns.map(String) : ['Label', ...a.rows[0].slice(1).map((_, i) => `Value ${i + 1}`)];
    return tableFromGrid('rows', [cols, ...a.rows.map((r) => r.map((c) => String(c ?? '')))]);
  }
  if (a.libraryId !== undefined) {
    const doc = app?.library?.get(Number(a.libraryId));
    const bytes = doc ? app!.library!.file(doc) : undefined;
    if (!doc || !bytes) throw new VisualError('That Library file is not there.', 404);
    try {
      return readTable(doc.name, bytes, a.sheet);
    } catch (err) {
      throw new VisualError((err as Error).message);
    }
  }
  const text = String(a.data ?? '').replace(/\r/g, '').trim();
  if (!text) throw new VisualError('Give the numbers: paste a table, or pick a CSV or Excel file from the Library.');
  // "Label: value" lines (or "Label - value").
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.every((l) => /^[^:\t,]{1,80}[:=]\s*-?[\d.,]+\s*%?$/.test(l))) return tableFromGrid('data', [['Label', 'Value'], ...lines.map((l) => [l.replace(/[:=].*$/, '').trim(), l.replace(/^[^:=]*[:=]/, '').trim()])]);
  const tab = lines[0].includes('\t');
  const semi = !tab && lines[0].split(';').length > lines[0].split(',').length;
  try {
    return tableFromGrid('data', parseCsv(text, tab ? '\t' : semi ? ';' : undefined));
  } catch (err) {
    throw new VisualError((err as Error).message);
  }
}

/** Labels and number series from a table (the first text column is the label). */
export function seriesOf(t: Table, valueColumns?: string[]): ChartData {
  const numeric = t.columns.map((_, i) => t.rows.length > 0 && t.rows.filter((r) => toNumber(r[i]) !== null).length >= Math.max(1, Math.ceil(t.rows.length * 0.6)));
  let labelAt = numeric.findIndex((n) => !n);
  if (labelAt < 0) labelAt = -1;
  let cols = t.columns.map((c, i) => ({ c, i })).filter((x) => x.i !== labelAt && numeric[x.i]);
  if (valueColumns?.length) {
    const want = valueColumns.map((v) => v.toLowerCase().trim());
    const picked = cols.filter((x) => want.includes(x.c.toLowerCase()));
    if (!picked.length) throw new VisualError(`The table has no number column called ${valueColumns.join(', ')}. Its columns: ${t.columns.join(', ')}.`);
    cols = picked;
  }
  if (!cols.length) throw new VisualError('The table has no column of numbers to draw.');
  const rows = t.rows.slice(0, CHART_LIMITS.points);
  return {
    labels: rows.map((r, k) => (labelAt >= 0 ? String(r[labelAt] ?? '').slice(0, 40) : String(k + 1))),
    series: cols.slice(0, CHART_LIMITS.series).map((x) => ({ name: x.c.slice(0, 40), values: rows.map((r) => toNumber(r[x.i]) ?? 0) })),
  };
}

// ------------------------------------------------------------------------------- the look

/** The project's brand kit as the chart's look; the plain default look without a project. */
export function lookOf(app: AppContext | undefined, projectId?: number): Look {
  const p = projectId && app ? app.planner?.projects().find((x) => x.id === Number(projectId) && !x.builtin) : undefined;
  if (projectId && !p) throw new VisualError('That project is not here.', 404);
  const b: Pick<BrandView, 'colors' | 'fonts' | 'name' | 'logos'> | undefined = p && app ? getBrand(app, p) : undefined;
  const c = b?.colors ?? DEFAULT_DESIGN.colors;
  const pick = (k: keyof typeof c, d: string) => (HEX.test(String(c[k])) ? String(c[k]) : d);
  const look: Look = {
    colors: { primary: pick('primary', '#3b5bdb'), secondary: pick('secondary', '#5f3dc4'), accent: pick('accent', '#f08c00'), background: pick('background', '#ffffff'), surface: pick('surface', '#f4f5f7'), text: pick('text', '#1c1e21'), muted: pick('muted', '#667085') },
    fonts: { heading: cleanFont(b?.fonts.heading), body: cleanFont(b?.fonts.body) },
    name: b?.name ?? '',
  };
  const logoId = b ? mainLogo(b) : undefined;
  const bytes = logoId && app ? logoBytes(app, logoId) : undefined;
  if (bytes && bytes.length < 1.5 * 1024 * 1024) {
    const png = bytes[0] === 0x89;
    const w = png ? bytes.readUInt32BE(16) : 0;
    const h = png ? bytes.readUInt32BE(20) : 0;
    look.logo = { mime: png ? 'image/png' : 'image/jpeg', data: bytes.toString('base64'), w: w || 1, h: h || 1 };
  }
  return look;
}

const cleanFont = (f: string | undefined) => (f && /^[\w\s,'"-]{1,80}$/.test(f) ? f.replace(/"/g, "'") : 'system-ui, sans-serif');

/** n colours for series and slices: the brand's three, then lighter and darker steps of them. */
export function palette(l: Look, n: number): string[] {
  const base = [l.colors.primary, l.colors.accent, l.colors.secondary, l.colors.muted];
  const out: string[] = [];
  for (let i = 0; out.length < n; i++) {
    const c = base[i % base.length];
    const step = Math.floor(i / base.length);
    out.push(step ? mix(c, step % 2 ? '#ffffff' : '#000000', Math.min(0.6, 0.25 * Math.ceil(step / 2))) : c);
  }
  return out;
}

function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Black or white, whichever reads on the colour. */
function onColour(bg: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? '#111111' : '#ffffff';
}

// ------------------------------------------------------------------------------- text helpers

/** Width of a text in px at a size (Helvetica metrics: close enough for system fonts). */
const tw = (s: string, size: number, bold = false) => textWidth(s, bold ? 'F2' : 'F1', size);

/** Wrapped into lines no wider than maxW (at most `max` lines, the last one shortened with …). */
export function wrapText(s: string, size: number, maxW: number, max = 3, bold = false): string[] {
  const words = String(s).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (tw(next, size, bold) <= maxW || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > max) {
    const kept = lines.slice(0, max);
    let last = kept[max - 1];
    while (last.length > 1 && tw(`${last}…`, size, bold) > maxW) last = last.slice(0, -1);
    kept[max - 1] = `${last}…`;
    return kept;
  }
  return lines.map((l) => {
    let x = l;
    while (x.length > 1 && tw(x, size, bold) > maxW) x = x.slice(0, -1);
    return x === l ? l : `${x}…`;
  });
}

/** A number as people write it: 1,234 · 12.5 · 1.2M (the unit after, or a currency sign before). */
export function fmt(v: number, unit = ''): string {
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${r1(v / 1e9)}B` : a >= 1e6 ? `${r1(v / 1e6)}M` : a >= 1e4 ? `${Math.round(v).toLocaleString('en-US')}` : Number.isInteger(v) ? v.toLocaleString('en-US') : String(Math.round(v * 100) / 100);
  if (/^[$€£¥₹]$/.test(unit.trim())) return `${unit.trim()}${s}`;
  return `${s}${unit}`;
}

/** Round steps for an axis from 0 (or below 0) to max. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  const lo = Math.min(0, min);
  const hi = max > lo ? max : lo + 1;
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(Math.round(v / step) * step);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}

// ------------------------------------------------------------------------------- drawing

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function text(x: number, y: number, s: string, o: { size: number; fill: string; font: string; weight?: number; anchor?: 'start' | 'middle' | 'end' }): string {
  return `<text x="${r1(x)}" y="${r1(y)}" font-family="${esc(o.font)}" font-size="${o.size}"${o.weight ? ` font-weight="${o.weight}"` : ''} fill="${o.fill}"${o.anchor && o.anchor !== 'start' ? ` text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`;
}

/** The chart itself inside a box. */
export function drawChart(kind: ChartKind, d: ChartData, b: Box, l: Look, unit = ''): string {
  const cols = palette(l, Math.max(d.series.length, d.labels.length));
  const font = l.fonts.body;
  const small = Math.max(12, Math.round(b.w / 60));
  const out: string[] = [];
  if (kind === 'tiles') return drawTiles(d.labels.map((lab, i) => ({ label: lab, value: fmt(d.series[0].values[i], unit) })).slice(0, 8), b, l);
  if (kind === 'pie' || kind === 'donut') {
    const vals = d.series[0].values.map((v) => Math.max(0, v));
    const sum = vals.reduce((a, v) => a + v, 0);
    if (!sum) return text(b.x, b.y + small * 2, 'No positive numbers to draw.', { size: small, fill: l.colors.muted, font });
    const legendW = Math.min(b.w * 0.42, 420);
    const r = Math.min((b.w - legendW) / 2, b.h / 2) - 10;
    const cx = b.x + r + 10;
    const cy = b.y + b.h / 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      if (!v) return;
      const a1 = a0 + (v / sum) * Math.PI * 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a: number, rr: number) => `${r1(cx + rr * Math.cos(a))} ${r1(cy + rr * Math.sin(a))}`;
      if (v === sum) out.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}" fill="${cols[i]}"/>`);
      else out.push(`<path d="M ${r1(cx)} ${r1(cy)} L ${p(a0, r)} A ${r1(r)} ${r1(r)} 0 ${big} 1 ${p(a1, r)} Z" fill="${cols[i]}" stroke="${l.colors.background}" stroke-width="2"/>`);
      a0 = a1;
    });
    if (kind === 'donut') {
      out.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r * 0.58)}" fill="${l.colors.background}"/>`);
      out.push(text(cx, cy + small * 0.6, fmt(sum, unit), { size: Math.round(r * 0.28), fill: l.colors.text, font: l.fonts.heading, weight: 700, anchor: 'middle' }));
    }
    // The legend: colour, label and share.
    const lx = b.x + b.w - legendW + 10;
    const row = Math.min(small * 2.2, b.h / Math.max(1, vals.length));
    const ly = cy - (row * vals.length) / 2;
    vals.forEach((v, i) => {
      const y = ly + i * row;
      out.push(`<rect x="${r1(lx)}" y="${r1(y)}" width="${small}" height="${small}" rx="3" fill="${cols[i]}"/>`);
      const label = wrapText(d.labels[i] ?? '', small, legendW - small * 6, 1)[0] ?? '';
      out.push(text(lx + small * 1.6, y + small * 0.9, label, { size: small, fill: l.colors.text, font }));
      out.push(text(b.x + b.w, y + small * 0.9, `${Math.round((v / sum) * 100)}%`, { size: small, fill: l.colors.muted, font, anchor: 'end' }));
    });
    return out.join('');
  }
  const all = d.series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all, 0));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const span = hi - lo || 1;
  const n = d.labels.length;
  if (kind === 'bar') {
    // Sideways bars: labels on the left, values at the bar ends.
    const labelW = Math.min(b.w * 0.32, Math.max(...d.labels.map((s) => tw(s, small))) + 12);
    const x0 = b.x + labelW;
    const w = b.w - labelW - small * 5;
    const band = b.h / n;
    const bh = Math.min(band * 0.7, small * 2.4) / d.series.length;
    const zero = x0 + ((0 - lo) / span) * w;
    d.labels.forEach((lab, i) => {
      const yb = b.y + i * band + (band - bh * d.series.length) / 2;
      out.push(text(x0 - 10, yb + (bh * d.series.length) / 2 + small * 0.35, wrapText(lab, small, labelW - 12, 1)[0] ?? '', { size: small, fill: l.colors.text, font, anchor: 'end' }));
      d.series.forEach((s, k) => {
        const v = s.values[i];
        const x = Math.min(zero, x0 + ((v - lo) / span) * w);
        const bw = Math.abs(((v - 0) / span) * w);
        out.push(`<rect x="${r1(x)}" y="${r1(yb + k * bh)}" width="${r1(Math.max(1, bw))}" height="${r1(bh - 2)}" rx="3" fill="${cols[k]}"/>`);
        out.push(text(x + bw + 6, yb + k * bh + bh / 2 + small * 0.35, fmt(v, unit), { size: small - 1, fill: l.colors.muted, font }));
      });
    });
    return out.join('') + legend(d, b, l, cols, small);
  }
  // Column and line: a value axis on the left, labels under.
  const axisW = Math.max(...ticks.map((t) => tw(fmt(t, unit), small))) + 12;
  const x0 = b.x + axisW;
  const w = b.w - axisW;
  const legendH = d.series.length > 1 ? small * 2.4 : 0;
  const labelH = small * 2.6;
  const y1 = b.y + legendH;
  const h = b.h - labelH - legendH;
  const Y = (v: number) => y1 + h - ((v - lo) / span) * h;
  for (const t of ticks) {
    out.push(`<line x1="${r1(x0)}" x2="${r1(x0 + w)}" y1="${r1(Y(t))}" y2="${r1(Y(t))}" stroke="${t === 0 ? l.colors.muted : l.colors.surface}" stroke-width="${t === 0 ? 1.5 : 1}"/>`);
    out.push(text(x0 - 8, Y(t) + small * 0.35, fmt(t, unit), { size: small - 1, fill: l.colors.muted, font, anchor: 'end' }));
  }
  const band = w / n;
  const every = Math.max(1, Math.ceil((n * (small * 4)) / w));
  d.labels.forEach((lab, i) => {
    if (i % every) return;
    out.push(text(x0 + band * (i + 0.5), y1 + h + small * 1.5, wrapText(lab, small - 1, band * every - 4, 1)[0] ?? '', { size: small - 1, fill: l.colors.text, font, anchor: 'middle' }));
  });
  if (kind === 'column') {
    const bw = Math.min(band * 0.75, 120) / d.series.length;
    d.series.forEach((s, k) =>
      s.values.forEach((v, i) => {
        const x = x0 + band * i + (band - bw * d.series.length) / 2 + k * bw;
        const top = Math.min(Y(v), Y(0));
        out.push(`<rect x="${r1(x)}" y="${r1(top)}" width="${r1(Math.max(1, bw - 3))}" height="${r1(Math.max(1, Math.abs(Y(v) - Y(0))))}" rx="3" fill="${cols[k]}"/>`);
        if (n <= 12 && d.series.length === 1) out.push(text(x + (bw - 3) / 2, top - 6, fmt(v, unit), { size: small - 1, fill: l.colors.muted, font, anchor: 'middle' }));
      }),
    );
  } else {
    d.series.forEach((s, k) => {
      const pts = s.values.map((v, i) => `${r1(x0 + band * (i + 0.5))},${r1(Y(v))}`);
      out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${cols[k]}" stroke-width="${Math.max(3, small / 4)}" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (n <= 24) for (const p of pts) out.push(`<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="${Math.max(4, small / 3)}" fill="${l.colors.background}" stroke="${cols[k]}" stroke-width="3"/>`);
    });
  }
  return out.join('') + legend(d, b, l, cols, small);
}

function legend(d: ChartData, b: Box, l: Look, cols: string[], small: number): string {
  if (d.series.length < 2) return '';
  let x = b.x;
  const out: string[] = [];
  d.series.forEach((s, k) => {
    out.push(`<rect x="${r1(x)}" y="${r1(b.y)}" width="${small}" height="${small}" rx="3" fill="${cols[k]}"/>`);
    out.push(text(x + small * 1.5, b.y + small * 0.9, s.name, { size: small, fill: l.colors.text, font: l.fonts.body }));
    x += small * 3 + tw(s.name, small);
  });
  return out.join('');
}

function drawTiles(tiles: { label: string; value: string }[], b: Box, l: Look): string {
  if (!tiles.length) return '';
  const per = Math.min(4, tiles.length);
  const rows = Math.ceil(tiles.length / per);
  const gap = Math.round(b.w / 60);
  const w = (b.w - gap * (per - 1)) / per;
  const h = (b.h - gap * (rows - 1)) / rows;
  const out: string[] = [];
  tiles.forEach((t, i) => {
    const x = b.x + (i % per) * (w + gap);
    const y = b.y + Math.floor(i / per) * (h + gap);
    out.push(`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="14" fill="${l.colors.surface}"/>`);
    let vs = Math.min(h * 0.42, 72);
    while (vs > 14 && tw(t.value, vs, true) > w - 24) vs -= 2;
    out.push(text(x + w / 2, y + h * 0.5, t.value, { size: Math.round(vs), fill: l.colors.primary, font: l.fonts.heading, weight: 700, anchor: 'middle' }));
    const ls = Math.max(12, Math.min(h * 0.14, 22));
    out.push(text(x + w / 2, y + h * 0.5 + ls * 1.6, wrapText(t.label, ls, w - 20, 1)[0] ?? '', { size: Math.round(ls), fill: l.colors.muted, font: l.fonts.body, anchor: 'middle' }));
  });
  return out.join('');
}

/** Default number tiles: the total, the biggest (with its label) and the average of the first series. */
export function autoTiles(d: ChartData, unit = ''): { label: string; value: string }[] {
  const v = d.series[0]?.values ?? [];
  if (!v.length) return [];
  const sum = v.reduce((a, x) => a + x, 0);
  const max = Math.max(...v);
  const at = v.indexOf(max);
  return [
    { label: 'Total', value: fmt(sum, unit) },
    { label: `Highest: ${d.labels[at] ?? ''}`, value: fmt(max, unit) },
    { label: 'Average', value: fmt(sum / v.length, unit) },
  ];
}

/** The whole picture (SVG text). */
export function renderChart(a: ChartAsk, d: ChartData, l: Look): string {
  const [W, H] = CHART_SIZES[a.size && a.size in CHART_SIZES ? a.size : 'wide'];
  const kind: ChartKind = a.kind && (CHART_KINDS as readonly string[]).includes(a.kind) ? a.kind : d.series.length > 1 ? 'column' : d.labels.length > 12 ? 'line' : 'bar';
  const info = a.layout === 'infographic';
  const pad = Math.round(W * 0.05);
  const titleSize = Math.round(W / (info ? 22 : 28));
  const body = Math.round(W / 60);
  const out: string[] = [`<rect width="${W}" height="${H}" fill="${l.colors.background}"/>`];
  let y = pad;
  if (info) {
    // A header band in the brand's main colour, the logo on the right.
    const band = Math.round(titleSize * 3.6 + (a.subtitle ? body * 2 : 0));
    out.push(`<rect width="${W}" height="${band}" fill="${l.colors.primary}"/>`);
    const fg = onColour(l.colors.primary);
    let logoW = 0;
    if (l.logo) {
      const lh = Math.round(band * 0.5);
      logoW = Math.round((l.logo.w / l.logo.h) * lh);
      if (logoW > W * 0.25) logoW = Math.round(W * 0.25);
      out.push(`<image x="${W - pad - logoW}" y="${Math.round((band - lh) / 2)}" width="${logoW}" height="${lh}" preserveAspectRatio="xMidYMid meet" href="data:${l.logo.mime};base64,${l.logo.data}"/>`);
    }
    const lines = wrapText(a.title, titleSize, W - pad * 2 - logoW - (logoW ? pad : 0), 2, true);
    let ty = Math.round(band / 2 - ((lines.length - 1) * titleSize * 1.1) / 2 + titleSize * 0.35 - (a.subtitle ? body : 0));
    for (const ln of lines) {
      out.push(text(pad, ty, ln, { size: titleSize, fill: fg, font: l.fonts.heading, weight: 700 }));
      ty += titleSize * 1.1;
    }
    if (a.subtitle) out.push(text(pad, ty + body * 0.3, wrapText(a.subtitle, body * 1.2, W - pad * 2 - logoW, 1)[0] ?? '', { size: Math.round(body * 1.2), fill: fg, font: l.fonts.body }));
    y = band + pad;
    const tiles = (a.tiles?.length ? a.tiles : autoTiles(d, a.unit)).slice(0, CHART_LIMITS.tiles).map((t) => ({ label: String(t.label).slice(0, 60), value: String(t.value).slice(0, 24) }));
    if (tiles.length && kind !== 'tiles') {
      const th = Math.round(H * 0.13);
      out.push(drawTiles(tiles, { x: pad, y, w: W - pad * 2, h: th }, l));
      y += th + pad;
    }
  } else {
    for (const ln of wrapText(a.title, titleSize, W - pad * 2, 2, true)) {
      out.push(text(pad, y + titleSize, ln, { size: titleSize, fill: l.colors.text, font: l.fonts.heading, weight: 700 }));
      y += titleSize * 1.2;
    }
    if (a.subtitle) {
      out.push(text(pad, y + body * 1.4, wrapText(a.subtitle, body * 1.1, W - pad * 2, 1)[0] ?? '', { size: Math.round(body * 1.1), fill: l.colors.muted, font: l.fonts.body }));
      y += body * 2;
    }
    y += pad * 0.6;
  }
  // The foot: notes (infographic) and the source.
  const notes = info ? (a.notes ?? []).map((n) => String(n).trim()).filter(Boolean).slice(0, CHART_LIMITS.notes) : [];
  const noteLines = notes.map((n) => wrapText(n, body, W - pad * 2 - body * 2, 2));
  const footH = noteLines.reduce((s, ls) => s + ls.length * body * 1.35 + body * 0.5, 0) + (a.source ? body * 2.2 : 0) + (l.name && info ? body * 1.6 : 0);
  const chartH = Math.max(H * 0.25, H - y - footH - pad);
  out.push(drawChart(kind, d, { x: pad, y, w: W - pad * 2, h: chartH }, l, a.unit));
  y += chartH + pad * 0.6;
  for (const ls of noteLines) {
    out.push(`<circle cx="${pad + body * 0.4}" cy="${r1(y + body * 0.65 - body * 0.35)}" r="${r1(body * 0.3)}" fill="${l.colors.accent}"/>`);
    for (const ln of ls) {
      out.push(text(pad + body * 1.4, y + body * 0.65, ln, { size: body, fill: l.colors.text, font: l.fonts.body }));
      y += body * 1.35;
    }
    y += body * 0.5;
  }
  const foot = [a.source ? `Source: ${String(a.source).slice(0, CHART_LIMITS.text)}` : '', info && l.name ? l.name : ''].filter(Boolean).join(' · ');
  if (foot) out.push(text(pad, H - pad * 0.6, wrapText(foot, body * 0.9, W - pad * 2, 1)[0] ?? '', { size: Math.round(body * 0.9), fill: l.colors.muted, font: l.fonts.body }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(a.title)}"><title>${esc(a.title)}</title>${out.join('')}</svg>\n`;
}

export interface MadeChart {
  libraryId: number;
  /** brand/charts/<name>.svg in the project's workspace, when it has one. */
  path?: string;
  kind: ChartKind;
  points: number;
  series: number;
  svg: string;
}

/** Makes the chart or infographic and keeps it. */
export function makeChart(app: AppContext, a: ChartAsk): MadeChart {
  const title = String(a.title ?? '').replace(/\s+/g, ' ').trim().slice(0, CHART_LIMITS.title);
  if (!title) throw new VisualError('Give the chart a title.');
  const d = seriesOf(tableOf(app, a), a.valueColumns);
  const look = lookOf(app, a.projectId);
  const ask: ChartAsk = { ...a, title, ...(a.subtitle ? { subtitle: String(a.subtitle).slice(0, CHART_LIMITS.text) } : {}), unit: String(a.unit ?? '').slice(0, 6) };
  const svg = renderChart(ask, d, look);
  const kind: ChartKind = a.kind && (CHART_KINDS as readonly string[]).includes(a.kind) ? a.kind : d.series.length > 1 ? 'column' : d.labels.length > 12 ? 'line' : 'bar';
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'chart';
  const libraryId = keepInLibrary(app, `${title}.svg`, Buffer.from(svg, 'utf8'), `${a.layout === 'infographic' ? 'Infographic' : 'Chart'} "${title}": ${d.labels.length} points, ${d.series.map((s) => s.name).join(', ')}.`);
  let path: string | undefined;
  const p = a.projectId ? app.planner?.projects().find((x) => x.id === Number(a.projectId)) : undefined;
  const ws = p ? workspaceOf(app, p) : undefined;
  if (ws) {
    try {
      mkdirSync(join(ws, 'brand', 'charts'), { recursive: true });
      writeFileSync(join(ws, 'brand', 'charts', `${slug}.svg`), svg);
      path = `brand/charts/${slug}.svg`;
    } catch {
      /* the Library copy is enough */
    }
  }
  return { libraryId, ...(path ? { path } : {}), kind, points: d.labels.length, series: d.series.length, svg };
}
