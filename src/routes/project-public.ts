// T208 F (owner, 2026-12-03): the public side of a project, no sign-in. All three are off until the
// owner makes a link, answer nothing in a household member's space or on the demo, and never show a
// chat, a note, a file of the workspace (other than a sign-off copy he chose), a cost or git.
//   /pp/<token>            the project page (item 44) and its sign-off forms (item 45): server-rendered,
//                          escaped, no script, never indexed; POST takes a comment, a verdict or an answer
//   /fb/<token>            the feedback form (item 43): GET a small page that can be framed by the
//                          project's own site, POST from it (form) or from the project's app (JSON, CORS)
//   /sp/<token>/<file>     the owner's one-hour preview of the generated site (item 42), sandboxed
//   /ws/<name>/<file>      T212 W7: a project website the owner published on this server after his OK
//                          (src/project-site-host.ts): read only, no script, indexable like any website
// Limits: 60 views a minute and 8 posts in 10 minutes per address, 20 wrong tokens in 15 minutes per
// address, 50 feedback items a day per project; a hidden field and a signed fill time against bots;
// posts from another site are refused on the page (Origin check). Nothing about the sender is kept but
// what they typed.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { audit } from '../audit-trail.ts';
import { LoginLimiter } from '../auth.ts';
import type { AppContext } from '../chat.ts';
import { clientIp, isSameOrigin, readRaw, SECURITY_HEADERS } from '../http.ts';
import { tr, type Lang } from '../i18n.ts';
import { KeyLimiter } from '../other-apps.ts';
import { EaseError } from '../project-ease.ts';
import { addFeedback, FEEDBACK_KINDS, formProject, type FeedbackKind } from '../project-feedback.ts';
import { openProjectShare, pageData, readerComment, sharingBlocked, type PageData } from '../project-share.ts';
import { sitePreviewFile } from '../project-site.ts';
import { hostedFile } from '../project-site-host.ts';
import { PREVIEW_HEADERS } from '../preview.ts';
import type { ServerOptions } from '../server.ts';
import { visitorLang } from './share.ts';

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const PUBLIC = { ...SECURITY_HEADERS, 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive', 'referrer-policy': 'no-referrer' };
/** The feedback form may be framed by the project's own site (any origin); it has no script and no session. */
const FRAMEABLE: Record<string, string> = { ...PUBLIC, 'content-security-policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors *; base-uri 'none'" };
delete FRAMEABLE['x-frame-options'];
/** T212 W7: a hosted project website: its own inline style and pictures, never a script, a form or a frame. */
const HOSTED: Record<string, string> = { ...SECURITY_HEADERS, 'cache-control': 'public, max-age=300', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'", 'x-content-type-options': 'nosniff' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' };

function shell(lang: Lang, title: string, body: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow, noarchive"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/s/theme-light.css" media="(prefers-color-scheme: light)"><link rel="stylesheet" href="/share.css"><link rel="stylesheet" href="/project-public.css"></head><body><main class="sh-page pp-page">${body}</main></body></html>`;
}

// ---------------------------------------------------------------- the signed fill time (no session needed)

const KEY = randomBytes(32);
const MIN_FILL_MS = 2500;
const MAX_FILL_MS = 2 * 3600_000;
export function formStamp(scope: string, now = Date.now()): string {
  const at = String(now);
  return `${at}.${createHmac('sha256', KEY).update(`${scope}.${at}`).digest('base64url')}`;
}
export function stampOk(scope: string, stamp: string, now = Date.now()): boolean {
  const [at, sig] = String(stamp ?? '').split('.');
  if (!at || !sig || !/^\d{10,15}$/.test(at)) return false;
  const want = createHmac('sha256', KEY).update(`${scope}.${at}`).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false;
  const age = now - Number(at);
  return age >= MIN_FILL_MS && age <= MAX_FILL_MS;
}

// ---------------------------------------------------------------- the project page

function when(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleDateString(lang, { dateStyle: 'medium', timeZone: 'UTC' });
}

export function renderPage(d: PageData, lang: Lang, base: string, stamp: string, note?: string): string {
  const out: string[] = [`<header class="sh-head"><h1>${esc(d.title)}</h1><p class="sh-meta">${esc(tr('A read-only progress page, shared by its owner. It updates as the project moves.', lang))} ${esc(tr('This link stops working on {date}.', lang, { date: when(d.expiresAt, lang) }))}</p></header>`];
  if (note) out.push(`<p class="pp-note" role="status">${esc(note)}</p>`);
  if (d.brief && (d.brief.goal || d.brief.mustHave.length)) {
    out.push(`<section class="sh-msg"><h2>${esc(tr('About the project', lang))}</h2>`);
    if (d.brief.goal) out.push(`<p>${esc(d.brief.goal)}</p>`);
    if (d.brief.audience) out.push(`<p class="sh-meta">${esc(tr('For', lang))}: ${esc(d.brief.audience)}</p>`);
    if (d.brief.mustHave.length) out.push(`<h3>${esc(tr('It must have', lang))}</h3><ul>${d.brief.mustHave.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    if (d.brief.later.length) out.push(`<h3>${esc(tr('Later', lang))}</h3><ul>${d.brief.later.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    out.push('</section>');
  }
  if (d.done.length || d.met.length) {
    out.push(`<section class="sh-msg"><h2>${esc(tr('Done', lang))}</h2><ul>${d.done.map((x) => `<li>${esc(x.title)} <span class="sh-meta">${esc(when(x.at, lang))}</span></li>`).join('')}${d.met.map((x) => `<li>✓ ${esc(x)}</li>`).join('')}</ul></section>`);
  }
  if (d.doing.length) out.push(`<section class="sh-msg"><h2>${esc(tr('In progress', lang))}</h2><ul>${d.doing.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`);
  const field = (name: string, label: string, max: number, area = false) => `<label class="pp-field">${esc(label)}${area ? `<textarea name="${name}" maxlength="${max}" rows="4"></textarea>` : `<input name="${name}" maxlength="${max}">`}</label>`;
  const hidden = (a: string, extra = '') => `<input type="hidden" name="a" value="${a}">${extra}<input type="hidden" name="t" value="${esc(stamp)}"><label class="pp-hp" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>`;
  if (d.questions.length) {
    out.push(`<section class="sh-msg"><h2>${esc(tr('Your input is needed', lang))}</h2>`);
    for (const q of d.questions) {
      out.push(`<form method="post" action="${base}" class="pp-form"><p><strong>${esc(q.text)}</strong></p>${q.why ? `<p class="sh-meta">${esc(q.why)}</p>` : ''}${hidden('answer', `<input type="hidden" name="q" value="${esc(q.id)}">`)}${field('name', tr('Your name (optional)', lang), 60)}${field('text', tr('Your answer', lang), 2000, true)}<button type="submit">${esc(tr('Send', lang))}</button></form>`);
    }
    out.push('</section>');
  }
  for (const s of d.signoffs) {
    const status = s.status === 'approved' ? esc(tr('Approved', lang)) : s.status === 'changes' ? esc(tr('Changes asked', lang)) : esc(tr('Waiting for your sign-off', lang));
    out.push(`<section class="sh-msg pp-signoff pp-${s.status}"><h2>${esc(s.title)}</h2><p class="sh-meta">${status}</p>`);
    if (s.url) out.push(`<p><a href="${esc(s.url)}" rel="noopener noreferrer nofollow">${esc(tr('Open the preview', lang))}</a></p>`);
    if (s.body) out.push(`<div class="sh-text pp-draft">${esc(s.body)}</div>`);
    if (s.comments.length) out.push(`<h3>${esc(tr('Comments', lang))}</h3>${s.comments.map((c) => `<p class="pp-comment"><strong>${esc(c.name)}</strong>${c.verdict ? ` · ${c.verdict === 'approve' ? esc(tr('Approved', lang)) : esc(tr('Changes asked', lang))}` : ''}: ${esc(c.text)}</p>`).join('')}`);
    out.push(`<form method="post" action="${base}" class="pp-form">${hidden('comment', `<input type="hidden" name="s" value="${s.id}">`)}${field('name', tr('Your name (optional)', lang), 60)}${field('text', tr('Your comment', lang), 2000, true)}<div class="pp-verdict"><label><input type="radio" name="verdict" value="" checked> ${esc(tr('Just a comment', lang))}</label><label><input type="radio" name="verdict" value="approve"> ${esc(tr('Approve', lang))}</label><label><input type="radio" name="verdict" value="changes"> ${esc(tr('Ask for changes', lang))}</label></div><button type="submit">${esc(tr('Send', lang))}</button></form></section>`);
  }
  if (d.feedbackEmail) {
    const m = d.feedbackEmail;
    const a = `<a href="mailto:${esc(m.address)}${m.subjectTag ? `?subject=${encodeURIComponent(m.subjectTag)}` : ''}" rel="nofollow">${esc(m.address)}</a>`;
    const words = m.subjectTag ? tr('Write to {address} with {tag} in the subject.', lang, { tag: m.subjectTag }) : tr('Write to {address}.', lang);
    out.push(`<section class="sh-msg pp-mail"><h2>${esc(tr('Feedback by email', lang))}</h2><p>${esc(words).replace('{address}', () => a)}</p></section>`);
  }
  if (!d.brief && !d.done.length && !d.doing.length && !d.questions.length && !d.signoffs.length && !d.feedbackEmail) out.push(`<p class="sh-gone">${esc(tr('Nothing to show yet.', lang))}</p>`);
  return shell(lang, d.title, out.join(''));
}

function feedbackForm(lang: Lang, base: string, stamp: string, name: string, note?: string): string {
  const kinds: [FeedbackKind, string][] = [['bug', tr('Something is broken', lang)], ['request', tr('An idea or a wish', lang)], ['question', tr('A question', lang)], ['other', tr('Something else', lang)]];
  return shell(
    lang,
    name,
    `<header class="sh-head"><h1>${esc(name)}</h1><p class="sh-meta">${esc(tr('Tell the team what you found or what you would like. Only what you type here is kept.', lang))}</p></header>${note ? `<p class="pp-note" role="status">${esc(note)}</p>` : ''}<form method="post" action="${base}" class="pp-form"><input type="hidden" name="t" value="${esc(stamp)}"><label class="pp-hp" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label><label class="pp-field">${esc(tr('What is it about?', lang))}<select name="kind">${kinds.map(([k, w]) => `<option value="${k}">${esc(w)}</option>`).join('')}</select></label><label class="pp-field">${esc(tr('What happened, or what would help?', lang))}<textarea name="text" maxlength="4000" rows="6" required></textarea></label><label class="pp-field">${esc(tr('How to reach you (optional)', lang))}<input name="contact" maxlength="120"></label><button type="submit">${esc(tr('Send', lang))}</button></form>`,
  );
}

// ---------------------------------------------------------------- the handler

export function createProjectPublic(o: { opts: ServerOptions; app: AppContext; ownerLang: () => Lang }): (req: IncomingMessage, res: ServerResponse, pathname: string) => Promise<boolean> {
  const views = new KeyLimiter(60);
  const posts = new Map<string, number[]>();
  const wrong = new LoginLimiter(20);
  const tooMany = (ip: string): boolean => {
    const now = Date.now();
    const recent = (posts.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= 8) return true;
    posts.set(ip, [...recent, now]);
    if (posts.size > 1000) for (const [k, v] of posts) if (!v.some((t) => now - t < 10 * 60_000)) posts.delete(k);
    return false;
  };
  return async (req, res, pathname) => {
    const m = /^\/(pp|fb|sp|ws)\/([^/]+)(\/.*)?$/.exec(pathname);
    if (!m) return false;
    const [, kind, token, rest] = m;
    const method = req.method ?? 'GET';
    const lang = visitorLang(req, o.ownerLang());
    const ip = LoginLimiter.key(clientIp(req, o.opts.trustProxy));
    const json = /json/.test(String(req.headers['content-type'] ?? ''));
    const drain = async () => {
      if (method === 'POST') await readRaw(req, 16 * 1024).catch(() => undefined);
    };
    const html = (status: number, text: string, headers: Record<string, string> = PUBLIC) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
      res.end(method === 'HEAD' ? undefined : text);
      return true;
    };
    const answer = (status: number, text: string) => {
      if (kind === 'fb' && json) {
        res.writeHead(status, { 'content-type': 'application/json', ...PUBLIC, ...CORS });
        res.end(JSON.stringify(status < 300 ? { ok: true } : { error: text }));
        return true;
      }
      return html(status, shell(lang, text, `<p class="sh-gone">${esc(text)}</p>`), kind === 'fb' ? FRAMEABLE : PUBLIC);
    };
    if (kind === 'fb' && method === 'OPTIONS') {
      res.writeHead(204, { ...CORS, 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    const allowed = kind === 'sp' || kind === 'ws' ? ['GET', 'HEAD'] : ['GET', 'HEAD', 'POST'];
    if (!allowed.includes(method)) {
      await drain();
      return answer(405, tr('Method not allowed', lang));
    }
    if (views.take(ip) || wrong.blocked(ip)) {
      await drain();
      return answer(429, tr('Too many requests. Try again later.', lang));
    }
    const off = o.opts.demo || o.opts.member || o.app.member || o.app.demo;
    const gone = async (text = tr('This link has expired or was revoked.', lang)) => {
      await drain();
      wrong.fail(ip);
      return answer(404, text);
    };

    // The owner's site preview (a one-hour token made by the owner; sandboxed like her app previews).
    if (kind === 'sp') {
      if (off) return gone();
      const f = sitePreviewFile(token, (rest ?? '/').slice(1));
      if (!f) return gone();
      res.writeHead(200, { ...PREVIEW_HEADERS, 'content-type': f.type, 'content-length': String(f.data.length) });
      res.end(method === 'HEAD' ? undefined : f.data);
      return true;
    }
    // T212 W7: a hosted website (/ws/<name> without the slash goes to /ws/<name>/ so relative links work).
    if (kind === 'ws') {
      if (off) return gone();
      if (!rest) {
        res.writeHead(308, { ...HOSTED, location: `/ws/${token}/`, 'content-length': '0' });
        res.end();
        return true;
      }
      const f = hostedFile(o.app, token, rest.slice(1));
      if (!f) return gone();
      res.writeHead(200, { ...HOSTED, 'content-type': f.type, 'content-length': String(f.data.length) });
      res.end(method === 'HEAD' ? undefined : f.data);
      return true;
    }
    if (rest && rest !== '/') return gone();
    if (off || sharingBlocked()) return gone();

    if (kind === 'fb') {
      const projectId = formProject(o.app, token);
      if (projectId === undefined) return gone(tr('This feedback form is closed.', lang));
      const name = o.app.planner?.projects(true).find((p) => p.id === projectId)?.name ?? '';
      const base = `/fb/${token}`;
      if (method !== 'POST') return html(200, feedbackForm(lang, base, formStamp(`fb:${projectId}`), name), FRAMEABLE);
      if (tooMany(ip)) {
        await drain();
        return answer(429, tr('Too many requests. Try again later.', lang));
      }
      const raw = (await readRaw(req, 16 * 1024).catch(() => Buffer.alloc(0))).toString('utf8');
      let f: Record<string, string> = {};
      try {
        f = json ? Object.fromEntries(Object.entries(JSON.parse(raw) as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? v : ''])) : Object.fromEntries(new URLSearchParams(raw));
      } catch {
        return answer(400, tr('That did not look like feedback.', lang));
      }
      const thanks = () => (json ? answer(201, 'ok') : html(200, feedbackForm(lang, base, formStamp(`fb:${projectId}`), name, tr('Thank you! Your message was sent.', lang)), FRAMEABLE));
      // A filled hidden field, or the form sent faster than a person types: thanked, nothing kept.
      if (f.website || (!json && !stampOk(`fb:${projectId}`, f.t ?? ''))) return thanks();
      // Links are a spam sign: more than three and it is dropped.
      if ((String(f.text ?? '').match(/https?:\/\//g) ?? []).length > 3) return thanks();
      try {
        addFeedback(o.app, projectId, { source: json ? 'api' : 'form', kind: FEEDBACK_KINDS.includes(f.kind as FeedbackKind) ? f.kind : undefined, text: f.text, contact: f.contact, ...(json && f.page ? { page: f.page } : {}) });
      } catch (err) {
        if (err instanceof EaseError) return json ? answer(err.status, err.message) : html(err.status === 429 ? 429 : 400, feedbackForm(lang, base, formStamp(`fb:${projectId}`), name, tr(err.message, lang)), FRAMEABLE);
        throw err;
      }
      return thanks();
    }

    // kind === 'pp': the project page.
    const share = openProjectShare(o.app, token, { count: method !== 'POST' });
    if (!share) return gone();
    const base = `/pp/${token}`;
    const scope = `pp:${share.id}`;
    if (method !== 'POST') {
      if (share.views === 0) audit({ action: 'project.share.view', target: `pshare:${share.id}`, role: 'system', who: 'visitor', channel: 'web' });
      const note = new URL(req.url ?? '/', 'http://x').searchParams.get('sent') === '1' ? tr('Thank you! Your message was sent.', lang) : undefined;
      return html(200, renderPage(pageData(o.app, share), lang, base, formStamp(scope), note));
    }
    if (!isSameOrigin(req)) {
      await drain();
      return answer(403, tr('Cross-origin request refused.', lang));
    }
    if (tooMany(ip)) {
      await drain();
      return answer(429, tr('Too many requests. Try again later.', lang));
    }
    const f = Object.fromEntries(new URLSearchParams((await readRaw(req, 16 * 1024).catch(() => Buffer.alloc(0))).toString('utf8')));
    const back = () => {
      res.writeHead(303, { ...PUBLIC, location: `${base}?sent=1` });
      res.end();
      return true;
    };
    if (f.website || !stampOk(scope, f.t ?? '')) return back();
    try {
      const act = f.a;
      if (act === 'comment') readerComment(o.app, share, Number(f.s), { name: f.name, text: f.text, verdict: f.verdict });
      else if (act === 'answer' && share.options.questions.includes(String(f.q))) {
        const q = pageData(o.app, share).questions.find((x) => x.id === f.q);
        if (!q) return gone();
        const who = String(f.name ?? '').trim().slice(0, 60);
        addFeedback(o.app, share.projectId, { source: 'page', kind: 'question', text: `${q.text}\n→ ${String(f.text ?? '')}${who ? `\n(${who})` : ''}` });
      } else return answer(400, tr('That did not look like a comment.', lang));
    } catch (err) {
      if (err instanceof EaseError) return html(err.status === 429 || err.status === 404 ? err.status : 400, renderPage(pageData(o.app, share), lang, base, formStamp(scope), tr(err.message, lang)));
      throw err;
    }
    return back();
  };
}
