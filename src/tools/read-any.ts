// G1 (docs/ROADMAP_AFTER_3.42.md): read_file on any workspace file, not only text.
// - A picture (PNG, JPEG, GIF, WebP) goes to a model that can see, or the picture model describes
//   it (the same describeImage the screenshots use), with its size and dimensions.
// - A PDF, Word, Excel, PowerPoint or EPUB file comes back as text with page, sheet or slide
//   labels, through the Library readers (in their own thread), with offset/limit over its lines.
// - A notebook (.ipynb) comes back as numbered cells with outputs (src/tools/notebook.ts, G8).
// - Anything else binary: its type, size and the first bytes in hex, instead of an error.
// Text files are left to read_file as before (this returns undefined for them).
import { open, readFile } from './workspace-fs.ts';
import { basename, extname } from 'node:path';
import { measure } from '../documents/images.ts';
import { readInThread } from '../library/read-thread.ts';
import type { DocPart, ReadResult } from '../library/read.ts';
import { openZip } from '../library/zip.ts';
import { noteSeen } from './edit-guard.ts';
import { notebookHeader, parseNotebook, renderNotebook, type NbPicture } from './notebook.ts';
import { num, ToolError, type ToolContext } from './types.ts';

const MAX_READ_CHARS = 200_000;
const MAX_DOC_BYTES = 100 * 1024 * 1024;
const MAX_NOTEBOOK_PICTURES = 3;
const DOC_LABEL: Record<string, string> = { pdf: 'PDF', docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint presentation', epub: 'EPUB book' };

const kb = (n: number): string => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const startsWith = (b: Buffer, s: string, at = 0) => b.length >= at + s.length && b.toString('latin1', at, at + s.length) === s;

/** A few common binary kinds by their first bytes (what a coder would want to know). */
export function binaryKind(b: Buffer, name: string): string {
  const ext = extname(name).toLowerCase();
  if (startsWith(b, 'MZ')) return 'Windows program or library';
  if (startsWith(b, '\x7fELF')) return 'Linux program or library (ELF)';
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(b.length >= 4 ? b.readUInt32BE(0) : 0)) return 'macOS program (Mach-O)';
  if (startsWith(b, '\x00asm')) return 'WebAssembly module';
  if (b.length >= 4 && b.readUInt32BE(0) === 0xcafebabe) return 'Java class file';
  if (startsWith(b, 'SQLite format 3\x00')) return 'SQLite database';
  if (startsWith(b, 'PK\x03\x04') || startsWith(b, 'PK\x05\x06')) return ext === '.jar' ? 'Java archive (zip)' : ext === '.apk' ? 'Android package (zip)' : ext === '.whl' ? 'Python wheel (zip)' : 'zip archive';
  if (b[0] === 0x1f && b[1] === 0x8b) return 'gzip archive';
  if (startsWith(b, '7z\xbc\xaf\x27\x1c')) return '7-Zip archive';
  if (startsWith(b, 'Rar!')) return 'RAR archive';
  if (startsWith(b, 'BZh')) return 'bzip2 archive';
  if (b.length >= 4 && b.readUInt32BE(0) === 0xfd377a58) return 'xz archive';
  if (startsWith(b, 'ustar', 257)) return 'tar archive';
  if (startsWith(b, '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return 'older Office file (.doc, .xls or .ppt)';
  if (startsWith(b, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'MP3 sound';
  if (startsWith(b, 'RIFF') && startsWith(b, 'WAVE', 8)) return 'WAV sound';
  if (startsWith(b, 'RIFF') && startsWith(b, 'AVI ', 8)) return 'AVI video';
  if (startsWith(b, 'OggS')) return 'Ogg sound or video';
  if (startsWith(b, 'fLaC')) return 'FLAC sound';
  if (b.length >= 12 && startsWith(b, 'ftyp', 4) && /hei[cfx]|mif1/.test(b.toString('latin1', 8, 12))) return 'HEIC picture';
  if (startsWith(b, 'ftyp', 4)) return 'MP4/MOV video or sound';
  if (startsWith(b, '\x1aE\xdf\xa3')) return 'WebM/Matroska video';
  if (startsWith(b, 'wOFF') || startsWith(b, 'wOF2')) return 'web font (WOFF)';
  if (startsWith(b, '\x00\x01\x00\x00') || startsWith(b, 'OTTO')) return 'font (TrueType/OpenType)';
  if (startsWith(b, '\x00\x00\x01\x00')) return 'icon (ICO)';
  if (startsWith(b, 'BM')) return 'bitmap picture (BMP)';
  if (startsWith(b, 'II*\x00') || startsWith(b, 'MM\x00*')) return 'TIFF picture';
  if (startsWith(b, '8BPS')) return 'Photoshop picture';
  if (startsWith(b, '%PDF-')) return 'PDF';
  return 'binary file';
}

/** The first bytes as a hex dump (16 per line, with the printable characters beside). */
export function hexHead(b: Buffer, bytes = 64): string {
  const out: string[] = [];
  for (let i = 0; i < Math.min(bytes, b.length); i += 16) {
    const row = b.subarray(i, Math.min(i + 16, bytes, b.length));
    const hex = [...row].map((x) => x.toString(16).padStart(2, '0')).join(' ');
    const txt = [...row].map((x) => (x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : '.')).join('');
    out.push(`${i.toString(16).padStart(4, '0')}  ${hex.padEnd(47)}  |${txt}|`);
  }
  return out.join('\n');
}

/** PNG, JPEG, GIF or WebP by the first bytes. */
function pictureMime(b: Buffer): string | undefined {
  if (startsWith(b, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (startsWith(b, 'GIF87a') || startsWith(b, 'GIF89a')) return 'image/gif';
  if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) return 'image/webp';
  return undefined;
}

/** Which Library reader fits the file (by its first bytes, the name only to tell zips apart). */
function docKind(head: Buffer, name: string): 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'epub' | undefined {
  if (head.subarray(0, 8).includes(Buffer.from('%PDF-')) || (extname(name).toLowerCase() === '.pdf' && head.subarray(0, 1024).includes(Buffer.from('%PDF-')))) return 'pdf';
  if (!startsWith(head, 'PK\x03\x04') && !startsWith(head, 'PK\x05\x06')) return undefined;
  const ext = extname(name).toLowerCase();
  if (['.docx', '.docm', '.dotx'].includes(ext)) return 'docx';
  if (['.xlsx', '.xlsm', '.xltx'].includes(ext)) return 'xlsx';
  if (['.pptx', '.pptm', '.potx'].includes(ext)) return 'pptx';
  if (ext === '.epub') return 'epub';
  return undefined;
}

/** A zip that is really an Office file or EPUB under another name (looked at only when asked). */
function zipDocKind(bytes: Buffer): 'docx' | 'xlsx' | 'pptx' | 'epub' | undefined {
  try {
    const zip = openZip(bytes);
    if ((zip.text('mimetype') ?? '').trim() === 'application/epub+zip') return 'epub';
    if (zip.has('word/document.xml')) return 'docx';
    if (zip.has('xl/workbook.xml')) return 'xlsx';
    if (zip.has('ppt/presentation.xml')) return 'pptx';
  } catch {
    /* not a readable zip */
  }
  return undefined;
}

/** Numbers the lines, applies offset/limit, and says what part is shown. */
function numbered(header: string, lines: string[], args: Record<string, unknown>): string {
  const offset = Math.max(1, Math.floor(num(args, 'offset', 1)));
  const limit = Math.min(5000, Math.max(1, Math.floor(num(args, 'limit', 2000))));
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  let out = slice.map((l, i) => `${offset + i}| ${l}`).join('\n');
  if (out.length > MAX_READ_CHARS) out = out.slice(0, MAX_READ_CHARS) + '\n[truncated]';
  const end = offset - 1 + slice.length;
  if (end < lines.length || offset > 1) out += `\n[showing lines ${offset}-${end} of ${lines.length}]`;
  return `${header}\n${out || '(nothing at that offset)'}`;
}

/** The parts of one page, slide or sheet ("2", "page 2", "Budget"), or all of them. */
function pickParts(parts: DocPart[], want: string): DocPart[] {
  if (!want) return parts;
  const w = want.trim().toLowerCase();
  const exact = parts.filter((p) => p.where.toLowerCase() === w || p.where.toLowerCase().replace(/^(page|slide|sheet|chapter) /, '') === w);
  if (exact.length) return exact;
  // A number that matches no label: the Nth labelled part (an empty page has no part of its own).
  const n = Number(w);
  if (Number.isInteger(n) && n > 0) {
    const labels = [...new Set(parts.map((p) => p.where))];
    if (labels[n - 1] !== undefined) return parts.filter((p) => p.where === labels[n - 1]);
  }
  return [];
}

/** Hands a picture to the model (when it can see) or asks the picture model for a description. */
async function showPicture(ctx: ToolContext, bytes: Buffer, mime: string): Promise<string> {
  if (ctx.canSee !== false && ctx.showModel && ctx.saveImage) {
    try {
      ctx.showModel(ctx.saveImage(bytes));
      return "It's attached for you to look at.";
    } catch (err) {
      return `It couldn't be passed to you as a picture (${(err as Error).message})`;
    }
  }
  const described = await ctx.describeImage?.({ mime, data: bytes.toString('base64') }, 'picture').catch(() => undefined);
  if (described) return `Your model can't see pictures, so the picture model described it:\n${described}`;
  return "Your model can't see pictures and no picture model is set (Settings → Which model does what → Vision), so you can't see what it shows; say so honestly instead of guessing.";
}

async function readHead(file: string, bytes: number): Promise<Buffer> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * read_file's answer for a file that isn't plain text (a picture, a document, a notebook, any
 * other binary), or undefined to read it as text. `size` is the file's size in bytes.
 */
export async function readNonText(file: string, size: number, args: Record<string, unknown>, ctx: ToolContext): Promise<string | undefined> {
  const name = basename(file);
  const head = await readHead(file, 8192);
  const want = typeof args.page === 'string' || typeof args.page === 'number' ? String(args.page) : '';

  // Notebooks (G8): text JSON, shown as cells.
  if (/\.ipynb$/i.test(name) && size <= 20_000_000) {
    const parsed = parseNotebook(await readFile(file, 'utf8'));
    if (parsed) {
      await noteSeen(ctx, file);
      const only = want ? Number(want) : undefined;
      if (only !== undefined && (!Number.isInteger(only) || only < 1 || only > parsed.nb.cells.length)) throw new ToolError(`There is no cell ${want}: the notebook has cells 1 to ${parsed.nb.cells.length}.`);
      const { lines, pictures } = renderNotebook(parsed.nb, only);
      let out = numbered(notebookHeader(name, parsed.nb), lines, args);
      out += await notebookPictures(ctx, pictures);
      return out;
    }
    return undefined;
  }

  // Pictures.
  const picMime = pictureMime(head);
  if (picMime) {
    const label = picMime.slice(6).toUpperCase();
    if (size > 20_000_000) return `${name}: ${label} picture, ${kb(size)}. It is too large to pass on (over 20 MB).`;
    const bytes = await readFile(file);
    // A JPEG's size can sit after a long EXIF block: measured on the whole file.
    const pic = measure(bytes);
    await noteSeen(ctx, file);
    return `${name}: ${label} picture, ${pic ? `${pic.width}×${pic.height}, ` : ''}${kb(size)}. ${await showPicture(ctx, bytes, picMime)}`;
  }

  // Documents through the Library readers.
  let kind = docKind(head, name);
  const binary = head.includes(0) || kind !== undefined;
  if (!binary) return undefined; // text: read_file reads it as before
  let bytes: Buffer | undefined;
  if (!kind && (startsWith(head, 'PK\x03\x04') || startsWith(head, 'PK\x05\x06')) && size <= MAX_DOC_BYTES) {
    bytes = await readFile(file);
    kind = zipDocKind(bytes);
  }
  if (kind) {
    if (size > MAX_DOC_BYTES) return `${name}: ${DOC_LABEL[kind]}, ${kb(size)}: too large to read here (over 100 MB). Add it to the Library to read it in parts.`;
    bytes ??= await readFile(file);
    let result: ReadResult;
    try {
      result = await readInThread(name, bytes, { signal: ctx.signal, timeoutMs: 90_000 });
    } catch (err) {
      return `${name}: ${DOC_LABEL[kind]}, ${kb(size)}. It couldn't be read as text: ${(err as Error).message}\n${hexHead(head)}`;
    }
    await noteSeen(ctx, file);
    return documentText(name, size, kind, result, want, args);
  }

  // Anything else: what it is, how big, and the first bytes.
  return `${name}: ${binaryKind(head, name)}, ${kb(size)}. It isn't text, so here are its first ${Math.min(64, head.length)} bytes:\n${hexHead(head)}`;
}

function documentText(name: string, size: number, kind: string, r: ReadResult, want: string, args: Record<string, unknown>): string {
  const parts = pickParts(r.parts, want);
  const labels = [...new Set(r.parts.map((p) => p.where).filter(Boolean))];
  const unit = kind === 'pdf' ? 'page' : kind === 'xlsx' ? 'sheet' : kind === 'pptx' ? 'slide' : kind === 'epub' ? 'chapter' : '';
  const counted = unit && labels.length ? `, ${labels.length} ${unit}${labels.length === 1 ? '' : 's'} with text` : '';
  const header = `${name}: ${DOC_LABEL[kind]}${counted}, ${kb(size)}${r.title ? `. Title: ${r.title}` : ''}.${want ? ` Showing ${want}.` : ''}`;
  if (want && !parts.length) throw new ToolError(`${name} has no ${unit || 'part'} "${want}"${labels.length ? `. It has: ${labels.slice(0, 30).join(', ')}${labels.length > 30 ? ', …' : ''}` : ''}.`);
  const lines: string[] = [];
  let last = '';
  for (const p of parts) {
    if (p.where && p.where !== last) lines.push(`--- ${p.where} ---`);
    last = p.where;
    lines.push(...p.text.split('\n'));
  }
  const notes = [...r.warnings];
  const scans = r.images.filter((im) => !want || pickParts([{ text: '', where: im.where }], want).length);
  if (scans.length) notes.push(`${scans.length} scanned page${scans.length === 1 ? ' is a picture' : 's are pictures'} (${scans.slice(0, 8).map((i) => i.where).join(', ')}); add the file to the Library to read them with the picture model.`);
  let out = numbered(header, lines.length ? lines : ['(no text found)'], args);
  if (notes.length) out += `\n${notes.map((n) => `Note: ${n}`).join('\n')}`;
  return out;
}

async function notebookPictures(ctx: ToolContext, pictures: NbPicture[]): Promise<string> {
  if (!pictures.length) return '';
  const lines: string[] = [];
  for (const p of pictures.slice(0, MAX_NOTEBOOK_PICTURES)) {
    const bytes = Buffer.from(p.data, 'base64');
    if (!bytes.length) continue;
    lines.push(`Picture in cell ${p.cell} (${p.mime}): ${await showPicture(ctx, bytes, p.mime)}`);
  }
  if (pictures.length > MAX_NOTEBOOK_PICTURES) lines.push(`${pictures.length - MAX_NOTEBOOK_PICTURES} more pictures in the outputs (read one cell with page to see its pictures).`);
  return lines.length ? `\n${lines.join('\n')}` : '';
}
