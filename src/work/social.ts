// T212 W5 (Noetrel 4.0.0): social media for a project or a guild. Plan a run of posts (a topic, how
// many, every how many days), draft each one with a small model, add a picture (made with the owner's
// picture engine: ComfyUI only on the connected GPU host, never the server's CPU; or a picture he
// uploads), and schedule it. EVERY post goes out only after his OK: "Ask to post" puts an approval card
// (the text, the channel, the time, the picture) in the Work desk chat; Allow approves that one post,
// which goes out at its time on the reminder tick. Nothing is posted without that card.
// Where: a Discord channel (through her own bot), Mastodon (his instance and an access token) or
// Bluesky (his handle and an app password); tokens live in the secret store only. "I post it myself"
// keeps a post ready to copy. No paid service: the clients talk to the services' own free APIs.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { gpuReady, type GpuConnectState } from '../gpu-host.ts';
import { en, trOwner } from '../i18n.ts';
import { photoSettings } from '../photos.ts';
import { askModel, clip, deskNote, jsonIn, longText, webUrl, WorkError, workDeps } from './common.ts';

export const SOCIAL = { channels: 20, posts: 300, plan: 14, imageBytes: 8 * 1024 * 1024 } as const;
export const SOCIAL_KINDS = ['discord', 'mastodon', 'bluesky', 'manual'] as const;
export type SocialKind = (typeof SOCIAL_KINDS)[number];
/** How long a post may be on each service. */
export const POST_MAX: Record<SocialKind, number> = { discord: 2000, mastodon: 500, bluesky: 300, manual: 5000 };

export interface SocialChannel {
  id: number;
  kind: SocialKind;
  label: string;
  /** discord: the channel id; mastodon: the instance address; bluesky: the handle; manual: ''. */
  target: string;
  /** A token or app password is in the secret store. */
  hasSecret: boolean;
}
export type PostStatus = 'draft' | 'asked' | 'approved' | 'posted' | 'failed';
export interface SocialPost {
  id: number;
  channelId: number;
  channel: string;
  kind: SocialKind;
  plan: string;
  text: string;
  imagePrompt: string;
  hasImage: boolean;
  status: PostStatus;
  scheduledAt: string | null;
  postedAt: string | null;
  url: string;
  error: string;
  createdAt: string;
}

const SCHEMA = defineSchema('work-social', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS social_channels (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, label TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS social_posts (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id INTEGER NOT NULL, plan TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, image_prompt TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', scheduled_at TEXT, posted_at TEXT, url TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS social_posts_due ON social_posts (status, scheduled_at);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};
export const socialSecretKey = (id: number) => `desk.social.${id}`;

type CRow = { id: number; kind: SocialKind; label: string; target: string };
type PRow = { id: number; channel_id: number; plan: string; text: string; image_prompt: string; status: PostStatus; scheduled_at: string | null; posted_at: string | null; url: string; error: string; created_at: string; label?: string; kind?: SocialKind };

/** A time as given ("2026-12-10T09:00", an ISO time) → ISO, or null for "as soon as it is approved". */
function whenOf(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const ms = Date.parse(String(v));
  if (!Number.isFinite(ms)) throw new WorkError(400, en('That time is not a date and time.'));
  return new Date(ms).toISOString();
}

export class Social {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #now = () => this.#app.now().toISOString();
  #dir(): string {
    const d = join(this.#app.dataDir, 'desk', 'social');
    mkdirSync(d, { recursive: true });
    return d;
  }
  #imagePath = (id: number) => join(this.#dir(), `${id}.png`);

  // ------------------------------------------------------------ channels

  channels(): SocialChannel[] {
    return (db(this.#app).prepare('SELECT * FROM social_channels ORDER BY id').all() as CRow[]).map((r) => ({ id: r.id, kind: r.kind, label: r.label, target: r.target, hasSecret: Boolean(this.#app.vault?.get(socialSecretKey(r.id))) }));
  }
  channel(id: number): SocialChannel {
    const c = this.channels().find((x) => x.id === id);
    if (!c) throw new WorkError(404, en('Not found'));
    return c;
  }
  addChannel(v: { kind?: unknown; label?: unknown; target?: unknown; secret?: unknown }): SocialChannel {
    const kind = String(v.kind ?? '') as SocialKind;
    if (!SOCIAL_KINDS.includes(kind)) throw new WorkError(400, en('Pick Discord, Mastodon, Bluesky or "I post it myself".'));
    if (this.channels().length >= SOCIAL.channels) throw new WorkError(409, en('You have 20 places to post. Remove one first.'));
    let target = clip(v.target, 300);
    if (kind === 'discord' && !/^\d{5,25}$/.test(target)) throw new WorkError(400, en('Give the Discord channel id (turn on Developer Mode in Discord, then right-click the channel, Copy Channel ID).'));
    if (kind === 'mastodon') target = webUrl(target).origin;
    if (kind === 'bluesky') {
      target = target.replace(/^@/, '');
      if (!/^[\w.-]+\.[a-z]{2,}$/i.test(target)) throw new WorkError(400, en('Give your Bluesky handle, like alex.bsky.social.'));
    }
    if (kind === 'manual') target = '';
    const secret = String(v.secret ?? '').trim();
    if ((kind === 'mastodon' || kind === 'bluesky') && !secret) throw new WorkError(400, en('Paste the access token or app password. It is kept in the secret store.'));
    const r = db(this.#app).prepare('INSERT INTO social_channels (kind, label, target, created_at) VALUES (?, ?, ?, ?)').run(kind, clip(v.label, 80) || target || kind, target, this.#now());
    const id = Number(r.lastInsertRowid);
    if (secret) this.#app.vault?.set(socialSecretKey(id), secret.slice(0, 500));
    return this.channel(id);
  }
  removeChannel(id: number): boolean {
    this.channel(id);
    const waiting = (db(this.#app).prepare("SELECT COUNT(*) AS n FROM social_posts WHERE channel_id = ? AND status IN ('asked', 'approved')").get(id) as { n: number }).n;
    if (waiting) throw new WorkError(409, en('Posts are waiting to go out there. Remove or post them first.'));
    this.#app.vault?.delete(socialSecretKey(id));
    db(this.#app).prepare("DELETE FROM social_posts WHERE channel_id = ? AND status IN ('draft', 'failed')").run(id);
    return db(this.#app).prepare('DELETE FROM social_channels WHERE id = ?').run(id).changes > 0;
  }

  // ------------------------------------------------------------ posts

  #post(r: PRow): SocialPost {
    return { id: r.id, channelId: r.channel_id, channel: r.label ?? '', kind: r.kind ?? 'manual', plan: r.plan, text: r.text, imagePrompt: r.image_prompt, hasImage: existsSync(this.#imagePath(r.id)), status: r.status, scheduledAt: r.scheduled_at, postedAt: r.posted_at, url: r.url, error: r.error, createdAt: r.created_at };
  }
  posts(o: { status?: PostStatus | 'open' | 'all' } = {}): SocialPost[] {
    const st = o.status ?? 'open';
    const where = st === 'all' ? '' : st === 'open' ? "WHERE p.status IN ('draft', 'asked', 'approved', 'failed')" : 'WHERE p.status = ?';
    const rows = db(this.#app).prepare(`SELECT p.*, c.label, c.kind FROM social_posts p LEFT JOIN social_channels c ON c.id = p.channel_id ${where} ORDER BY COALESCE(p.scheduled_at, p.created_at), p.id LIMIT 200`).all(...(where.includes('?') ? [st] : [])) as PRow[];
    return rows.map((r) => this.#post(r));
  }
  get(id: number): SocialPost {
    const r = db(this.#app).prepare('SELECT p.*, c.label, c.kind FROM social_posts p LEFT JOIN social_channels c ON c.id = p.channel_id WHERE p.id = ?').get(id) as PRow | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return this.#post(r);
  }
  #checkText(kind: SocialKind, text: string): string {
    const t = longText(text, 5000);
    if (!t) throw new WorkError(400, en('Write the post first.'));
    if (t.length > POST_MAX[kind]) throw new WorkError(400, trOwner(en('This post is {n} characters; {where} takes {max}.'), this.#app.settings.get(), { n: t.length, where: kind, max: POST_MAX[kind] }));
    return t;
  }
  draft(v: { channelId?: unknown; text?: unknown; imagePrompt?: unknown; scheduledAt?: unknown; plan?: unknown }): SocialPost {
    const c = this.channel(Number(v.channelId));
    const n = (db(this.#app).prepare("SELECT COUNT(*) AS n FROM social_posts WHERE status != 'posted'").get() as { n: number }).n;
    if (n >= SOCIAL.posts) throw new WorkError(409, en('Too many posts are waiting. Remove some first.'));
    const r = db(this.#app).prepare('INSERT INTO social_posts (channel_id, plan, text, image_prompt, scheduled_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, clip(v.plan, 120), this.#checkText(c.kind, String(v.text ?? '')), clip(v.imagePrompt, 600), whenOf(v.scheduledAt), this.#now());
    return this.get(Number(r.lastInsertRowid));
  }
  edit(id: number, v: { text?: unknown; imagePrompt?: unknown; scheduledAt?: unknown; channelId?: unknown }): SocialPost {
    const p = this.get(id);
    if (p.status === 'posted' || p.status === 'asked') throw new WorkError(409, en('This post is already handled.'));
    const c = v.channelId !== undefined ? this.channel(Number(v.channelId)) : this.channel(p.channelId);
    const text = v.text !== undefined ? this.#checkText(c.kind, String(v.text)) : this.#checkText(c.kind, p.text);
    // A change to an approved post needs a new OK.
    db(this.#app).prepare("UPDATE social_posts SET channel_id = ?, text = ?, image_prompt = ?, scheduled_at = ?, status = 'draft', error = '' WHERE id = ?").run(c.id, text, v.imagePrompt !== undefined ? clip(v.imagePrompt, 600) : p.imagePrompt, v.scheduledAt !== undefined ? whenOf(v.scheduledAt) : p.scheduledAt, id);
    return this.get(id);
  }
  remove(id: number): boolean {
    const p = this.get(id);
    if (p.status === 'asked') throw new WorkError(409, en('This post is waiting for your OK. Allow or deny it first.'));
    rmSync(this.#imagePath(id), { force: true });
    return db(this.#app).prepare('DELETE FROM social_posts WHERE id = ?').run(id).changes > 0;
  }

  /** A run of posts drafted by a small model: `count` posts, one every `everyDays` days from `start`. */
  async plan(v: { channelId?: unknown; topic?: unknown; about?: unknown; count?: unknown; everyDays?: unknown; start?: unknown; tone?: unknown }): Promise<SocialPost[]> {
    const c = this.channel(Number(v.channelId));
    const topic = clip(v.topic, 300);
    if (!topic) throw new WorkError(400, en('Say what the posts are about.'));
    const count = Math.min(SOCIAL.plan, Math.max(1, Math.round(Number(v.count) || 3)));
    const every = Math.min(30, Math.max(1, Math.round(Number(v.everyDays) || 2)));
    const start = whenOf(v.start) ?? new Date(this.#app.now().getTime() + 86_400_000).toISOString().slice(0, 11).concat('09:00:00.000Z');
    const about = clip(v.about, 200);
    const out = await askModel(this.#app, 'social', `You plan social media posts${about ? ` for ${about}` : ''}. Answer with one JSON array of ${count} objects {"text": the post (at most ${POST_MAX[c.kind]} characters, ready to post, no hashtags spam, at most two), "image": a short description of a picture to go with it, or ""}. Plain, friendly, true; never invent prices, dates, results or promises.${v.tone ? ` Tone: ${clip(v.tone, 120)}.` : ''}`, `Topic: ${topic}\nWhere: ${c.kind} (${c.label})`, 1500);
    const list = jsonIn<{ text?: unknown; image?: unknown }[]>(out);
    if (!Array.isArray(list) || !list.length) throw new WorkError(503, en('No model answered. Try again in a minute or write the posts yourself.'));
    const made: SocialPost[] = [];
    const t0 = Date.parse(start);
    for (const [i, x] of list.slice(0, count).entries()) {
      const text = longText(x?.text, POST_MAX[c.kind]);
      if (!text) continue;
      made.push(this.draft({ channelId: c.id, text, imagePrompt: clip(x?.image, 600), scheduledAt: new Date(t0 + i * every * 86_400_000).toISOString(), plan: topic }));
    }
    return made;
  }

  // ------------------------------------------------------------ pictures (the GPU rule)

  /** Is a picture engine ready? ComfyUI needs the connected GPU host (the shared Connect a GPU card otherwise). */
  async imageReady(): Promise<{ ok: true; engine: string } | { ok: false; gpu?: GpuConnectState; why?: string }> {
    if (workDeps(this.#app).makeImage) return { ok: true, engine: 'test' };
    const engine = photoSettings(this.#app.settings).engine ?? 'grok';
    if (engine === 'comfyui') {
      const r = await gpuReady(this.#app.settings, 'image', { vault: this.#app.vault });
      return r.ok ? { ok: true, engine } : { ok: false, gpu: r.state };
    }
    if (engine === 'grok') return { ok: false, why: en('Pictures for posts are made with OpenAI images, ComfyUI on your GPU host or an image tool. Pick one in Settings, Pictures from her, or upload a picture.') };
    return { ok: true, engine };
  }
  async makeImage(id: number, prompt?: unknown): Promise<SocialPost> {
    const p = this.get(id);
    if (p.status === 'posted' || p.status === 'asked') throw new WorkError(409, en('This post is already handled.'));
    const words = clip(prompt ?? p.imagePrompt, 600);
    if (!words) throw new WorkError(400, en('Describe the picture first.'));
    const ready = await this.imageReady();
    if (!ready.ok) throw new WorkError(409, ready.gpu?.message ?? ready.why ?? '');
    const make = workDeps(this.#app).makeImage ?? workDeps(this.#app).enginePicture;
    if (!make) throw new WorkError(409, en('Pictures are not available here.'));
    const bytes = await make(`${words}. A clean picture for a social media post. No text or watermarks.`, AbortSignal.timeout(15 * 60_000));
    writeFileSync(this.#imagePath(id), bytes);
    db(this.#app).prepare("UPDATE social_posts SET image_prompt = ?, status = CASE WHEN status = 'approved' THEN 'draft' ELSE status END WHERE id = ?").run(words, id);
    return this.get(id);
  }
  setImage(id: number, bytes: Buffer): SocialPost {
    const p = this.get(id);
    if (p.status === 'posted' || p.status === 'asked') throw new WorkError(409, en('This post is already handled.'));
    if (!bytes.length || bytes.length > SOCIAL.imageBytes) throw new WorkError(413, en('A picture can be up to 8 MB.'));
    if (!(bytes[0] === 0x89 && bytes[1] === 0x50) && !(bytes[0] === 0xff && bytes[1] === 0xd8)) throw new WorkError(400, en('Upload a PNG or JPEG picture.'));
    writeFileSync(this.#imagePath(id), bytes);
    db(this.#app).prepare("UPDATE social_posts SET status = CASE WHEN status = 'approved' THEN 'draft' ELSE status END WHERE id = ?").run(id);
    return this.get(id);
  }
  removeImage(id: number): SocialPost {
    rmSync(this.#imagePath(this.get(id).id), { force: true });
    return this.get(id);
  }
  image(id: number): Buffer | undefined {
    const f = this.#imagePath(this.get(id).id);
    return existsSync(f) ? readFileSync(f) : undefined;
  }

  // ------------------------------------------------------------ approval and posting

  /** "Ask to post": the approval card's text and what Allow does (approve this one post for its time). */
  askPlan(id: number): { summary: string; run: () => Promise<string>; post: SocialPost } {
    const p = this.get(id);
    if (p.status !== 'draft' && p.status !== 'failed') throw new WorkError(409, en('This post is already handled.'));
    const c = this.channel(p.channelId);
    if ((c.kind === 'mastodon' || c.kind === 'bluesky') && !c.hasSecret) throw new WorkError(409, en('The access token for this place is missing. Remove the place and add it again.'));
    this.#checkText(c.kind, p.text);
    db(this.#app).prepare("UPDATE social_posts SET status = 'asked', error = '' WHERE id = ?").run(id);
    const when = p.scheduledAt ? p.scheduledAt.replace('T', ' ').slice(0, 16) + ' UTC' : 'as soon as you allow it';
    const summary = `POST to ${c.label} (${c.kind === 'manual' ? 'you post it yourself' : c.kind})\nWhen: ${when}${p.hasImage ? '\nWith the picture shown on the Work desk' : ''}\n\n${p.text}`;
    const run = async (): Promise<string> => {
      db(this.#app).prepare("UPDATE social_posts SET status = 'approved' WHERE id = ? AND status = 'asked'").run(id);
      const cur = this.get(id);
      if (!cur.scheduledAt || Date.parse(cur.scheduledAt) <= this.#app.now().getTime()) {
        const done = await this.publish(id);
        if (done.status === 'failed') throw new Error(done.error);
        return done.kind === 'manual' ? `Approved: the post for ${c.label} is ready to copy on the Work desk.` : `Posted to ${c.label}${done.url ? `: ${done.url}` : ''}.`;
      }
      return `Approved: it goes out to ${c.label} at ${when}.`;
    };
    return { summary, run, post: p };
  }
  declined(id: number): void {
    db(this.#app).prepare("UPDATE social_posts SET status = 'draft' WHERE id = ? AND status = 'asked'").run(id);
  }
  /** Posts one APPROVED post now (the tick, or Allow on a post that is due). Never a post without the OK. */
  async publish(id: number): Promise<SocialPost> {
    const p = this.get(id);
    if (p.status !== 'approved') throw new WorkError(409, en('This post has no OK yet.'));
    const c = this.channel(p.channelId);
    const set = (status: PostStatus, more: { url?: string; error?: string }) => db(this.#app).prepare('UPDATE social_posts SET status = ?, url = ?, error = ?, posted_at = ? WHERE id = ?').run(status, more.url ?? '', clip(more.error, 400), status === 'posted' ? this.#now() : null, id);
    if (c.kind === 'manual') {
      set('posted', {});
      return this.get(id);
    }
    try {
      const post = workDeps(this.#app).post ?? (await import('./social-post.ts')).postFor(this.#app);
      const r = await post(c, p.text, this.image(id), AbortSignal.timeout(90_000));
      set('posted', { ...(r.url ? { url: r.url } : {}) });
    } catch (err) {
      set('failed', { error: (err as Error).message });
      deskNote(this.#app, trOwner(en('The post to {where} could not go out: {why}'), this.#app.settings.get(), { where: c.label, why: clip((err as Error).message, 200) }), { title: trOwner(en('Work desk'), this.#app.settings.get()), tag: `desk-post-${id}` });
    }
    return this.get(id);
  }
  /** The tick: approved posts whose time has come (at most three per tick). */
  async due(now: Date): Promise<void> {
    const rows = db(this.#app).prepare("SELECT id FROM social_posts WHERE status = 'approved' AND scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 3").all(now.toISOString()) as { id: number }[];
    for (const r of rows) await this.publish(r.id);
  }
}

const ONE = new WeakMap<object, Social>();
export function socialFor(app: AppContext): Social {
  let s = ONE.get(app);
  if (!s) ONE.set(app, (s = new Social(app)));
  return s;
}
