// T208 F (owner, 2026-12-03) item 42: a project website. A landing page and a docs site generated
// from the project's brief, its README, its docs folder and its code (package.json, pyproject.toml,
// Cargo.toml, the top folders) into a static folder: `site/` in the workspace, or for a project
// without one a folder of its own in the data folder. Plain HTML with the style inline and no script,
// so it works on any static host. The owner previews it through a short-lived link (/sp/<token>/,
// src/routes/project-public.ts: sandboxed, read only) and publishes it with one of the project's
// Shipping deploy targets, which asks first on an approval card (src/routes/shipping.ts).
// A `site/` folder that this did not make is never overwritten.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import type { AppContext } from './chat.ts';
import { en } from './i18n.ts';
import type { Project } from './planner.ts';
import { EaseError, easeProject } from './project-ease.ts';
import { getBrief, type ProjectBrief } from './project-brief.ts';
import { blogFor } from './project-blog.ts';
import { projectDir } from './project-home.ts';

export const SITE_DIR = 'site';
export const MARKER = '.made-by-project-site.json';
const MAX_DOCS = 12;
const MAX_MD = 200_000;
const PREVIEW_TTL_MS = 60 * 60_000;

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const slug = (s: string) => s.toLowerCase().replace(/\.(md|markdown)$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'page';

/** A safe link: http(s), mailto, an anchor or a relative path (a .md link points at its page). */
function safeHref(raw: string): string | undefined {
  const u = raw.trim();
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (/^[a-z][\w+.-]*:/i.test(u) || u.startsWith('//')) return undefined;
  return u.replace(/(^|\/)README\.md(#|$)/i, '$1docs.html$2').replace(/([\w-]+)\.(md|markdown)(#|$)/i, (_m, n: string, _e: string, h: string) => `${slug(n)}.html${h}`);
}

function inline(s: string): string {
  let out = esc(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, href: string) => {
    const h = safeHref(href.replace(/&amp;/g, '&'));
    return h ? `<a href="${esc(h)}">${alt || esc(href)}</a>` : alt;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, href: string) => {
    const h = safeHref(href.replace(/&amp;/g, '&'));
    return h ? `<a href="${esc(h)}">${text}</a>` : text;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return out;
}

/** A small Markdown subset as HTML (everything escaped first; no raw HTML passes). */
export function markdownHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').slice(0, MAX_MD).split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let listTag: 'ul' | 'ol' | null = null;
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (listTag) out.push(`</${listTag}>`);
    listTag = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^```\s*([\w+-]*)/.exec(l);
    if (fence) {
      flush();
      closeList();
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) {
      flush();
      closeList();
      const n = h[1].length;
      out.push(`<h${n} id="${slug(h[2])}">${inline(h[2].replace(/\s+#+\s*$/, ''))}</h${n}>`);
      continue;
    }
    const li = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(l);
    if (li) {
      flush();
      const tag = li[1] ? 'ul' : 'ol';
      if (listTag !== tag) {
        closeList();
        out.push(`<${tag}>`);
        listTag = tag;
      }
      out.push(`<li>${inline(li[3])}</li>`);
      continue;
    }
    const q = /^>\s?(.*)$/.exec(l);
    if (q) {
      flush();
      closeList();
      out.push(`<blockquote>${inline(q[1])}</blockquote>`);
      continue;
    }
    if (!l.trim()) {
      flush();
      closeList();
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(l.trim())) {
      flush();
      closeList();
      out.push('<hr>');
      continue;
    }
    closeList();
    para.push(l.trim());
  }
  flush();
  closeList();
  return out.join('\n');
}

const STYLE = `:root{color-scheme:light dark;--bg:#fbfbfd;--fg:#1d1d22;--muted:#5d5d6a;--line:#e3e3ea;--accent:#3b5bdb;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141418;--fg:#ececf1;--muted:#a3a3b2;--line:#2b2b33;--accent:#8ea2ff;--card:#1c1c22}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
header.top{border-bottom:1px solid var(--line)}nav{max-width:920px;margin:0 auto;padding:14px 20px;display:flex;gap:18px;flex-wrap:wrap;align-items:center}
nav .brand{font-weight:700;margin-right:auto;color:var(--fg)}a{color:var(--accent)}main{max-width:920px;margin:0 auto;padding:28px 20px 60px}
.hero h1{font-size:2.2rem;line-height:1.2;margin:.4em 0}.hero p.lead{font-size:1.2rem;color:var(--muted);max-width:40em}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin:18px 0}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
pre{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;overflow:auto;font-size:.9rem}code{font-family:ui-monospace,Consolas,monospace}
blockquote{border-left:3px solid var(--line);margin:0;padding:2px 14px;color:var(--muted)}footer{max-width:920px;margin:0 auto;padding:20px;color:var(--muted);font-size:.9rem;border-top:1px solid var(--line)}
dl dt{font-weight:600}dl dd{margin:0 0 10px}`;

function page(title: string, siteName: string, nav: { href: string; label: string }[], body: string, depth = 0): string {
  const up = '../'.repeat(depth);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body><header class="top"><nav><a class="brand" href="${up}index.html">${esc(siteName)}</a>${nav.map((n) => `<a href="${up}${esc(n.href)}">${esc(n.label)}</a>`).join('')}</nav></header>
<main>${body}</main>
<footer>${esc(siteName)}</footer></body></html>
`;
}

interface CodeFacts {
  name: string;
  description: string;
  version: string;
  license: string;
  install: string[];
  run: string[];
  folders: { name: string; files: number }[];
}

function readText(path: string, max = MAX_MD): string {
  try {
    if (!existsSync(path) || statSync(path).size > max * 2) return '';
    return readFileSync(path, 'utf8').slice(0, max);
  } catch {
    return '';
  }
}

const SKIP = new Set(['node_modules', '.git', 'site', 'dist', 'build', 'out', '.next', 'target', 'vendor', '__pycache__', '.venv', 'venv', 'coverage']);
function countFiles(dir: string, budget = { n: 2000 }): number {
  let n = 0;
  try {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (budget.n-- <= 0) break;
      if (d.name.startsWith('.') || SKIP.has(d.name)) continue;
      if (d.isDirectory()) n += countFiles(join(dir, d.name), budget);
      else n++;
    }
  } catch {
    /* unreadable */
  }
  return n;
}

export function codeFacts(dir: string | undefined): CodeFacts {
  const f: CodeFacts = { name: '', description: '', version: '', license: '', install: [], run: [], folders: [] };
  if (!dir) return f;
  const pkg = readText(join(dir, 'package.json'), 100_000);
  if (pkg) {
    try {
      const j = JSON.parse(pkg) as { name?: string; description?: string; version?: string; license?: string; scripts?: Record<string, string> };
      f.name = String(j.name ?? '');
      f.description = String(j.description ?? '');
      f.version = String(j.version ?? '');
      f.license = String(j.license ?? '');
      f.install.push('npm install');
      for (const s of ['dev', 'start', 'build', 'test']) if (j.scripts?.[s]) f.run.push(s === 'start' || s === 'test' ? `npm ${s}` : `npm run ${s}`);
    } catch {
      /* not JSON */
    }
  }
  const py = readText(join(dir, 'pyproject.toml'), 50_000);
  if (py) {
    f.name ||= /^name\s*=\s*"([^"]+)"/m.exec(py)?.[1] ?? '';
    f.description ||= /^description\s*=\s*"([^"]+)"/m.exec(py)?.[1] ?? '';
    f.version ||= /^version\s*=\s*"([^"]+)"/m.exec(py)?.[1] ?? '';
    f.install.push('pip install .');
  }
  const cargo = readText(join(dir, 'Cargo.toml'), 50_000);
  if (cargo) {
    f.name ||= /^name\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] ?? '';
    f.description ||= /^description\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] ?? '';
    f.version ||= /^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1] ?? '';
    f.install.push('cargo build --release');
    f.run.push('cargo run');
  }
  try {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || SKIP.has(d.name)) continue;
      f.folders.push({ name: d.name, files: countFiles(join(dir, d.name)) });
      if (f.folders.length >= 12) break;
    }
  } catch {
    /* no folders */
  }
  return f;
}

/** The first paragraph of a README that is not a heading or a badge line. */
function firstParagraph(md: string): string {
  for (const block of md.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t || t.startsWith('#') || t.startsWith('```') || /^(\[!\[|!\[|<)/.test(t)) continue;
    return t.replace(/\s+/g, ' ').replace(/[*_`]/g, '').slice(0, 400);
  }
  return '';
}

/** Where the site goes for a project (the workspace's site/ or a data folder), and whether that is a workspace. */
export function siteDir(app: AppContext, p: Project): { dir: string; inWorkspace: boolean; base: string } {
  const ws = projectDir(app, p);
  if (ws) return { dir: join(ws, SITE_DIR), inWorkspace: true, base: ws };
  const base = join(app.dataDir, 'project-sites', String(p.id));
  return { dir: base, inWorkspace: false, base };
}

export interface SiteResult {
  dir: string;
  inWorkspace: boolean;
  files: string[];
  madeAt: string;
  sources: { brief: boolean; readme: boolean; docs: number; code: boolean };
}

/** Builds the site (all files replaced). `feedbackUrl`: the project's live feedback form, linked from the pages. */
export function buildSite(app: AppContext, projectId: number, o: { feedbackUrl?: string } = {}): SiteResult {
  const p = easeProject(app, projectId);
  const where = siteDir(app, p);
  const markerPath = join(where.dir, MARKER);
  if (where.inWorkspace && existsSync(where.dir) && !existsSync(markerPath)) throw new EaseError(en('The workspace already has a site folder that she did not make. Rename it first.'), 409);
  const brief: ProjectBrief = getBrief(app, p.id);
  const ws = where.inWorkspace ? where.base : undefined;
  const readme = ws ? readText(join(ws, 'README.md')) || readText(join(ws, 'readme.md')) : '';
  const code = codeFacts(ws);
  const name = p.name || code.name;
  const tagline = brief.goal || code.description || firstParagraph(readme) || p.description || '';
  const docs: { name: string; title: string; md: string }[] = [];
  if (ws) {
    const dd = join(ws, 'docs');
    try {
      for (const f of readdirSync(dd).sort()) {
        if (!/\.(md|markdown)$/i.test(f) || docs.length >= MAX_DOCS) continue;
        const md = readText(join(dd, f));
        if (!md.trim()) continue;
        docs.push({ name: slug(f), title: /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? f.replace(/\.(md|markdown)$/i, ''), md });
      }
    } catch {
      /* no docs folder */
    }
  }
  // T212 W7: blog posts, pages of its own and pages from the brief (src/project-blog.ts).
  const blog = blogFor(app);
  const posts = blog.published(p.id, 'post');
  const ownPages = blog.published(p.id, 'page');
  const fromBrief = blog.briefPages(p.id);
  const about = fromBrief && Boolean(brief.goal || brief.audience || brief.notDoing.length || brief.decisions.length);
  const roadmap = fromBrief && Boolean(brief.scope.first.length || brief.scope.later.length || brief.niceToHave.length);
  const nav = [
    { href: 'index.html', label: 'Home' },
    ...(about ? [{ href: 'about.html', label: 'About' }] : []),
    ...ownPages.map((x) => ({ href: `${x.slug}.html`, label: x.title })),
    ...(posts.length ? [{ href: 'blog.html', label: 'Blog' }] : []),
    ...(readme || docs.length ? [{ href: 'docs.html', label: 'Docs' }] : []),
    ...(roadmap ? [{ href: 'roadmap.html', label: 'Roadmap' }] : []),
    ...(o.feedbackUrl ? [{ href: o.feedbackUrl, label: 'Feedback' }] : []),
  ];
  const files = new Map<string, string>();
  if (about) {
    const a: string[] = [`<h1>About ${esc(name)}</h1>`];
    if (brief.goal) a.push(`<p class="lead">${esc(brief.goal)}</p>`);
    if (brief.audience) a.push(`<h2>Who it is for</h2><p>${esc(brief.audience)}</p>`);
    if (brief.mustHave.length) a.push(`<h2>What it does</h2><ul>${brief.mustHave.slice(0, 12).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    if (brief.notDoing.length) a.push(`<h2>What it does not do</h2><ul>${brief.notDoing.slice(0, 10).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    if (brief.decisions.length) a.push(`<h2>Choices we made</h2><ul>${brief.decisions.slice(0, 10).map((d) => `<li><strong>${esc(d.what)}</strong>${d.why ? `: ${esc(d.why)}` : ''}</li>`).join('')}</ul>`);
    files.set('about.html', page(`About · ${name}`, name, nav, a.join('\n')));
  }
  if (roadmap) {
    const r: string[] = [`<h1>Roadmap</h1>`];
    if (brief.scope.first.length) r.push(`<h2>Now</h2><ul>${brief.scope.first.slice(0, 15).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    if (brief.scope.later.length) r.push(`<h2>Later</h2><ul>${brief.scope.later.slice(0, 15).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    if (brief.niceToHave.length) r.push(`<h2>Ideas</h2><ul>${brief.niceToHave.slice(0, 15).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    files.set('roadmap.html', page(`Roadmap · ${name}`, name, nav, r.join('\n')));
  }
  for (const x of ownPages) files.set(`${x.slug}.html`, page(`${x.title} · ${name}`, name, nav, `<h1>${esc(x.title)}</h1>
${markdownHtml(x.body)}`));
  if (posts.length) {
    files.set('blog.html', page(`Blog · ${name}`, name, nav, `<h1>Blog</h1>
<p><a href="feed.xml">Feed</a></p>
${posts.map((x) => `<article class="card"><h2><a href="blog/${esc(x.slug)}.html">${esc(x.title)}</a></h2><p><time datetime="${esc(x.date ?? '')}">${esc(x.date ?? '')}</time></p><p>${esc(firstParagraph(x.body).slice(0, 240))}</p></article>`).join('\n')}`));
    for (const x of posts) files.set(`blog/${x.slug}.html`, page(`${x.title} · ${name}`, name, nav, `<article><h1>${esc(x.title)}</h1><p><time datetime="${esc(x.date ?? '')}">${esc(x.date ?? '')}</time></p>
${markdownHtml(x.body)}</article>
<p><a href="../blog.html">All posts</a></p>`, 1));
    const updated = `${posts[0].date ?? app.now().toISOString().slice(0, 10)}T00:00:00Z`;
    files.set('feed.xml', `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>${esc(name)}</title><id>urn:noetrel:site:${p.id}</id><updated>${updated}</updated><link href="blog.html"/>${posts.slice(0, 30).map((x) => `<entry><title>${esc(x.title)}</title><id>urn:noetrel:site:${p.id}:post:${x.id}</id><updated>${esc(x.date ?? '')}T00:00:00Z</updated><link href="blog/${esc(x.slug)}.html"/><summary>${esc(firstParagraph(x.body).slice(0, 400))}</summary></entry>`).join('')}</feed>
`);
  }
  // The landing page.
  const sec: string[] = [`<section class="hero"><h1>${esc(name)}</h1>${tagline ? `<p class="lead">${esc(tagline)}</p>` : ''}${brief.audience ? `<p>For ${esc(brief.audience)}.</p>` : ''}</section>`];
  if (brief.mustHave.length) sec.push(`<h2>What it does</h2><div class="grid">${brief.mustHave.slice(0, 12).map((m) => `<div class="card">${esc(m)}</div>`).join('')}</div>`);
  if (brief.niceToHave.length) sec.push(`<h2>Also</h2><ul>${brief.niceToHave.slice(0, 10).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
  if (code.install.length || code.run.length) sec.push(`<h2>Get started</h2><pre><code>${esc([...code.install, ...code.run].join('\n'))}</code></pre>`);
  if (brief.scope.later.length) sec.push(`<h2>Coming later</h2><ul>${brief.scope.later.slice(0, 10).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
  if (code.folders.length) sec.push(`<h2>What is inside</h2><ul>${code.folders.map((f) => `<li><code>${esc(f.name)}/</code> (${f.files} files)</li>`).join('')}</ul>`);
  const links = brief.references.filter((r) => r.kind === 'link' && r.url && /^https?:/i.test(r.url));
  if (links.length) sec.push(`<h2>See also</h2><ul>${links.slice(0, 10).map((r) => `<li><a href="${esc(r.url!)}">${esc(r.note || r.url!)}</a></li>`).join('')}</ul>`);
  const facts = [code.version ? `Version ${esc(code.version)}` : '', code.license ? `License ${esc(code.license)}` : ''].filter(Boolean);
  if (facts.length) sec.push(`<p>${facts.join(' · ')}</p>`);
  if (o.feedbackUrl) sec.push(`<p><a href="${esc(o.feedbackUrl)}">Found a bug or have an idea? Tell us.</a></p>`);
  files.set('index.html', page(name, name, nav, sec.join('\n')));
  // The docs: the README, the glossary and a list of the doc pages.
  if (readme || docs.length || brief.glossary.length) {
    const body: string[] = [];
    if (readme) body.push(markdownHtml(readme));
    if (docs.length) body.push(`<h2>Guides</h2><ul>${docs.map((d) => `<li><a href="docs/${esc(d.name)}.html">${esc(d.title)}</a></li>`).join('')}</ul>`);
    if (brief.glossary.length) body.push(`<h2>Words we use</h2><dl>${brief.glossary.slice(0, 40).map((g) => `<dt>${esc(g.term)}</dt><dd>${esc(g.meaning)}</dd>`).join('')}</dl>`);
    files.set('docs.html', page(`${name}: docs`, name, nav, body.join('\n')));
    for (const d of docs) files.set(`docs/${d.name}.html`, page(`${d.title} · ${name}`, name, nav, markdownHtml(d.md), 1));
  }
  const madeAt = app.now().toISOString();
  files.set(MARKER, JSON.stringify({ madeBy: 'project-site', project: p.id, at: madeAt }, null, 1));
  // Replace the folder's own files (only in a folder this made, checked above).
  if (existsSync(where.dir)) rmSync(where.dir, { recursive: true, force: true });
  mkdirSync(join(where.dir, 'docs'), { recursive: true });
  if (posts.length) mkdirSync(join(where.dir, 'blog'), { recursive: true });
  for (const [rel, text] of files) writeFileSync(join(where.dir, rel), text);
  return { dir: where.dir, inWorkspace: where.inWorkspace, files: [...files.keys()].filter((f) => f !== MARKER), madeAt, sources: { brief: brief.version > 0, readme: Boolean(readme), docs: docs.length, code: Boolean(code.name || code.folders.length) } };
}

/** The site as it is now (undefined: not made yet). */
export function siteState(app: AppContext, projectId: number): (SiteResult & { relDir: string }) | undefined {
  const p = easeProject(app, projectId);
  const where = siteDir(app, p);
  const m = readText(join(where.dir, MARKER), 10_000);
  if (!m) return undefined;
  let madeAt = '';
  try {
    madeAt = String((JSON.parse(m) as { at?: string }).at ?? '');
  } catch {
    madeAt = '';
  }
  const files: string[] = [];
  const walk = (d: string, pre: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === MARKER) continue;
      if (e.isDirectory()) walk(join(d, e.name), `${pre}${e.name}/`);
      else files.push(`${pre}${e.name}`);
    }
  };
  walk(where.dir, '');
  return { dir: where.dir, inWorkspace: where.inWorkspace, files: files.sort(), madeAt, sources: { brief: false, readme: false, docs: 0, code: false }, relDir: where.inWorkspace ? SITE_DIR : '' };
}

// ---------------------------------------------------------------- the preview link

const PREVIEWS = new Map<string, { dir: string; expires: number }>();

/** A short-lived preview link for the site (an hour); the token is the only key. */
export function sitePreview(app: AppContext, projectId: number): { token: string; expiresAt: string } {
  const st = siteState(app, projectId);
  if (!st) throw new EaseError(en('Make the site first.'), 409);
  const now = Date.now();
  for (const [k, v] of PREVIEWS) if (v.expires <= now) PREVIEWS.delete(k);
  const token = randomBytes(16).toString('hex');
  PREVIEWS.set(token, { dir: st.dir, expires: now + PREVIEW_TTL_MS });
  return { token, expiresAt: new Date(now + PREVIEW_TTL_MS).toISOString() };
}

const TYPES: Record<string, string> = { '.xml': 'application/atom+xml; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

/** One file of a previewed site, or undefined (wrong or old token, outside the folder, no such file). */
export function sitePreviewFile(token: string, path: string): { type: string; data: Buffer } | undefined {
  const hit = /^[a-f0-9]{32}$/.test(token) ? PREVIEWS.get(token) : undefined;
  if (!hit || hit.expires <= Date.now()) return undefined;
  return siteFileIn(hit.dir, path);
}

/** One file of a site folder (index.html for a folder path), or undefined (outside it, hidden, unknown type). */
export function siteFileIn(dir: string, path: string): { type: string; data: Buffer } | undefined {
  const hit = { dir };
  const rel = path.replace(/^\/+/, '').replace(/(^|\/)$/, '$1index.html') || 'index.html';
  if (rel.includes('\0') || rel.split(/[\\/]/).some((x) => x === '..' || x.startsWith('.'))) return undefined;
  const full = resolve(hit.dir, rel);
  try {
    const real = realpathSync(full);
    const r = relative(realpathSync(hit.dir), real);
    if (r.startsWith('..') || resolve(hit.dir, r) !== resolve(realpathSync(hit.dir), r)) return undefined;
    if (!statSync(real).isFile()) return undefined;
    const type = TYPES[extname(real).toLowerCase()];
    if (!type) return undefined;
    return { type, data: readFileSync(real) };
  } catch {
    return undefined;
  }
}
