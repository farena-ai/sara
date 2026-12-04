// T212 W8 (Noetrel 4.0.0): the e-sign handoff. After "Ready to sign" (src/documents/sign.ts) made the
// signing PDF, a handoff gets it ready for the signers: who signs (a name and an email each), a short
// message, and how it goes out: by email from his own mailbox (the PDF attached; each signer signs the
// real signature field and sends it back), or through his own self-hosted DocuSeal (open source, free;
// its address and API key are his, the key in the vault). Preparing changes nothing outside; SENDING
// is only after his OK on an approval card (src/routes/doc-studio.ts, her esign_send tool). Never a
// paid service, never signing for anyone.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { netFetch } from '../net-guard.ts';
import { mailReady, runMail } from '../work/common.ts';

export const ESIGN_VAULT = 'esign:docuseal';
export const ESIGN_VIAS = ['email', 'docuseal'] as const;
export type EsignVia = (typeof ESIGN_VIAS)[number];
export interface EsignSigner {
  party: string;
  name: string;
  email: string;
}
export interface EsignHandoff {
  id: number;
  libraryId: number;
  title: string;
  signers: EsignSigner[];
  message: string;
  via: EsignVia;
  status: 'ready' | 'asked' | 'sent' | 'failed';
  /** DocuSeal: the submission id and each signer's signing link. */
  ref: { submission?: string; links?: { email: string; url: string }[] } | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}
export class EsignError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
/** Test seam: the DocuSeal calls. */
export const esignDeps: { fetch: FetchLike } = { fetch: (u, i) => netFetch(u, i) };

const SCHEMA = defineSchema('documents-esign', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS esign_handoffs (id INTEGER PRIMARY KEY AUTOINCREMENT, library_id INTEGER NOT NULL, title TEXT NOT NULL, signers TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', via TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready', ref TEXT, error TEXT, created_at TEXT NOT NULL, sent_at TEXT);
CREATE TABLE IF NOT EXISTS esign_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** The signers as given: a party, a name and a valid email each (at most 8). */
export function cleanSigners(v: unknown): EsignSigner[] {
  const out: EsignSigner[] = [];
  for (const s of Array.isArray(v) ? v.slice(0, 8) : []) {
    const o = (s ?? {}) as Record<string, unknown>;
    const email = clip(o.email, 200).toLowerCase();
    const name = clip(o.name, 120);
    const party = clip(o.party, 120) || name;
    if (!email && !name && !party) continue;
    if (!EMAIL.test(email)) throw new EsignError(400, `Give a valid email for ${name || party || 'each signer'}.`);
    out.push({ party: party || email, name: name || party || email, email });
  }
  if (!out.length) throw new EsignError(400, 'Add at least one signer with an email.');
  return out;
}

// ---------------------------------------------------------------- his own DocuSeal

export interface DocusealService {
  url: string;
  connected: boolean;
}
export function docuseal(app: AppContext): DocusealService {
  const r = db(app).prepare("SELECT value FROM esign_kv WHERE key = 'docuseal_url'").get() as { value: string } | undefined;
  return { url: r?.value ?? '', connected: Boolean(r?.value && app.vault.get(ESIGN_VAULT)) };
}
export function setDocuseal(app: AppContext, v: { url?: unknown; token?: unknown } | null): DocusealService {
  if (!v) {
    db(app).prepare("DELETE FROM esign_kv WHERE key = 'docuseal_url'").run();
    app.vault.delete(ESIGN_VAULT);
    return docuseal(app);
  }
  let u: URL;
  try {
    u = new URL(String(v.url ?? '').trim());
  } catch {
    throw new EsignError(400, 'Enter the full address of your DocuSeal, like https://sign.example.com');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new EsignError(400, 'The address must start with http:// or https://');
  const token = String(v.token ?? '').trim();
  if (!token && !app.vault.get(ESIGN_VAULT)) throw new EsignError(400, 'Paste the API key from DocuSeal (Settings → API).');
  db(app).prepare("INSERT INTO esign_kv (key, value) VALUES ('docuseal_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(`${u.origin}${u.pathname.replace(/\/+$/, '')}`);
  if (token) app.vault.set(ESIGN_VAULT, token.slice(0, 400));
  return docuseal(app);
}

/** The documents chat where the send card waits (made once, kept). */
export function esignChat(app: AppContext): string {
  const r = db(app).prepare("SELECT value FROM esign_kv WHERE key = 'chat'").get() as { value: string } | undefined;
  if (r && app.store.getConversation(r.value)) return r.value;
  const c = app.store.createConversation({ title: 'Documents' });
  db(app).prepare("INSERT INTO esign_kv (key, value) VALUES ('chat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(c.id);
  return c.id;
}

// ---------------------------------------------------------------- handoffs

interface Row {
  id: number;
  library_id: number;
  title: string;
  signers: string;
  message: string;
  via: EsignVia;
  status: EsignHandoff['status'];
  ref: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}
const view = (r: Row): EsignHandoff => ({ id: r.id, libraryId: r.library_id, title: r.title, signers: JSON.parse(r.signers) as EsignSigner[], message: r.message, via: r.via, status: r.status, ref: r.ref ? (JSON.parse(r.ref) as EsignHandoff['ref']) : null, error: r.error, createdAt: r.created_at, sentAt: r.sent_at });

export function handoffs(app: AppContext): EsignHandoff[] {
  return (db(app).prepare('SELECT * FROM esign_handoffs ORDER BY id DESC LIMIT 50').all() as unknown as Row[]).map(view);
}
export function handoff(app: AppContext, id: number): EsignHandoff {
  const r = db(app).prepare('SELECT * FROM esign_handoffs WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new EsignError(404, 'That signing handoff is not here.');
  return view(r);
}
const setStatus = (app: AppContext, id: number, status: EsignHandoff['status'], extra: { ref?: EsignHandoff['ref']; error?: string | null; sent?: boolean } = {}) => {
  db(app).prepare('UPDATE esign_handoffs SET status = ?, ref = COALESCE(?, ref), error = ?, sent_at = CASE WHEN ? THEN ? ELSE sent_at END WHERE id = ?').run(status, extra.ref ? JSON.stringify(extra.ref) : null, extra.error ?? null, extra.sent ? 1 : 0, app.now().toISOString(), id);
};

/** Gets a signing PDF ready to go out (nothing leaves here). */
export function prepareHandoff(app: AppContext, libraryId: number, v: { signers?: unknown; message?: unknown; via?: unknown }): EsignHandoff {
  const doc = app.library?.get(libraryId);
  if (!doc) throw new EsignError(404, 'That document is not here.');
  if (!/\.pdf$/i.test(doc.name)) throw new EsignError(400, 'Make the signing PDF first (Ready to sign), then hand that PDF off.');
  const via: EsignVia = v.via === 'docuseal' ? 'docuseal' : 'email';
  if (via === 'docuseal' && !docuseal(app).connected) throw new EsignError(409, 'Connect your DocuSeal first (its address and API key), or send it by email.');
  const signers = cleanSigners(v.signers);
  const title = doc.name.replace(/\.pdf$/i, '').slice(0, 120);
  const message = String(v.message ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 2000) || `Please sign "${title}". Thank you.`;
  const r = db(app).prepare('INSERT INTO esign_handoffs (library_id, title, signers, message, via, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(libraryId, title, JSON.stringify(signers), message, via, app.now().toISOString());
  return handoff(app, Number(r.lastInsertRowid));
}

export function removeHandoff(app: AppContext, id: number): void {
  const h = handoff(app, id);
  if (h.status === 'asked') throw new EsignError(409, 'It is waiting for your OK. Deny the card first.');
  db(app).prepare('DELETE FROM esign_handoffs WHERE id = ?').run(id);
}

/** The approval card's text: exactly what goes out, to whom, and how. */
export function sendSummary(h: EsignHandoff): string {
  return `SEND for signature: ${h.title} (PDF)\nTo: ${h.signers.map((s) => `${s.name} <${s.email}>`).join(', ')}\nHow: ${h.via === 'email' ? 'an email from your mailbox with the PDF attached' : 'your DocuSeal, which emails each signer a signing link'}\n\n${h.message}`;
}

/** Checks before the card: still ready, and the way out works (no mailbox: a plain answer). */
export function sendCheck(app: AppContext, id: number): EsignHandoff {
  const h = handoff(app, id);
  if (h.status === 'sent') throw new EsignError(409, 'This was sent already. Prepare a new handoff to send it again.');
  if (h.status === 'asked') throw new EsignError(409, 'It is already waiting for your OK.');
  if (h.via === 'email' && !mailReady(app)) throw new EsignError(409, 'No mailbox is connected, so nothing was sent. Connect one in Settings → Email and calendar, or use DocuSeal.');
  if (h.via === 'docuseal' && !docuseal(app).connected) throw new EsignError(409, 'Connect your DocuSeal first (its address and API key).');
  return h;
}
export const markAsked = (app: AppContext, id: number, asked: boolean): void => setStatus(app, id, asked ? 'asked' : 'ready');

/** Sends it (runs only after his OK). */
export async function sendHandoff(app: AppContext, id: number, conversationId?: string): Promise<string> {
  const h = handoff(app, id);
  try {
    if (h.via === 'email') {
      const body = `${h.message}\n\nThe document is attached as a PDF with a signature field for each signer. Open it, sign in your signature field (most PDF readers have Fill & Sign), add the date, save it and reply with the signed file.`;
      await runMail(app, true, { to: h.signers.map((s) => s.email).join(', '), subject: `Please sign: ${h.title}`, body, attachments: [String(h.libraryId)] }, conversationId);
      setStatus(app, id, 'sent', { sent: true });
      return `Sent "${h.title}" for signature by email to ${h.signers.map((s) => s.email).join(', ')}.`;
    }
    const svc = docuseal(app);
    const token = app.vault.get(ESIGN_VAULT) ?? '';
    const bytes = app.library?.file(app.library.get(h.libraryId)!);
    if (!bytes) throw new EsignError(404, 'The signing PDF is no longer in the Library.');
    const res = await esignDeps.fetch(`${svc.url}/api/submissions/pdf`, {
      method: 'POST',
      headers: { 'x-auth-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ name: h.title, send_email: true, message: { subject: `Please sign: ${h.title}`, body: `${h.message}\n\n{{submitter.link}}` }, documents: [{ name: `${h.title}.pdf`, file: bytes.toString('base64') }], submitters: h.signers.map((s, i) => ({ role: s.party || `Signer ${i + 1}`, name: s.name, email: s.email })) }),
      signal: AbortSignal.timeout(60_000),
      redirect: 'error',
    });
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new EsignError(502, 'DocuSeal refused the API key. Make a new one in DocuSeal → Settings → API.');
    if (!res.ok) throw new EsignError(502, `DocuSeal said ${res.status}: ${text.slice(0, 200)}`);
    let j: unknown;
    try {
      j = JSON.parse(text);
    } catch {
      j = {};
    }
    const list = (Array.isArray(j) ? j : ((j as { submitters?: unknown[] }).submitters ?? [])) as { submission_id?: number; email?: string; embed_src?: string }[];
    const ref = { submission: String(list[0]?.submission_id ?? (j as { id?: number }).id ?? ''), links: list.filter((x) => x.email && x.embed_src).map((x) => ({ email: String(x.email), url: String(x.embed_src) })) };
    setStatus(app, id, 'sent', { ref, sent: true });
    return `Sent "${h.title}" through DocuSeal; it emails each signer a signing link.`;
  } catch (err) {
    setStatus(app, id, 'failed', { error: (err as Error).message.slice(0, 300) });
    throw err;
  }
}
