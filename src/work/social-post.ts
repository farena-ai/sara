// T212 W5: the posting clients, used only for a post the owner approved (src/work/social.ts publish).
// Discord through her own bot (src/bridges/discord.ts postToChannel), Mastodon through the instance's
// own API (POST /api/v2/media, then /api/v1/statuses) and Bluesky through the AT Protocol
// (createSession, uploadBlob, createRecord). Free APIs only; the token or app password comes from the
// secret store. Tests never reach these: they pass a fake poster (setWorkDeps).
import type { AppContext } from '../chat.ts';
import { netFetch } from '../net-guard.ts';
import type { PostResult } from './common.ts';
import { socialSecretKey, type SocialChannel } from './social.ts';

const mime = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png');

async function ok<T>(r: Response, what: string): Promise<T> {
  const text = await r.text();
  if (!r.ok) throw new Error(`${what}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

/** Bluesky's links and #tags as rich-text facets (byte offsets, as the AT Protocol wants them). */
export function blueskyFacets(text: string): { index: { byteStart: number; byteEnd: number }; features: Record<string, string>[] }[] {
  const out: { index: { byteStart: number; byteEnd: number }; features: Record<string, string>[] }[] = [];
  const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
  for (const m of text.matchAll(/https?:\/\/[^\s)]+/g)) {
    const start = bytes(text.slice(0, m.index));
    out.push({ index: { byteStart: start, byteEnd: start + bytes(m[0]) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  }
  for (const m of text.matchAll(/(^|\s)#([\p{L}\d_]{1,60})/gu)) {
    const start = bytes(text.slice(0, (m.index ?? 0) + m[1].length));
    out.push({ index: { byteStart: start, byteEnd: start + bytes(`#${m[2]}`) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[2] }] });
  }
  return out;
}

export function postFor(app: AppContext): (c: SocialChannel, text: string, image: Buffer | undefined, signal: AbortSignal) => Promise<PostResult> {
  return async (c, text, image, signal) => {
    const secret = app.vault?.get(socialSecretKey(c.id)) ?? '';
    if (c.kind === 'discord') {
      const d = app.bridges?.discord as { postToChannel?: (id: string, t: string, img?: { name: string; bytes: Buffer; type: string }) => Promise<{ url?: string }> } | undefined;
      if (!d?.postToChannel) throw new Error("Discord isn't connected.");
      return d.postToChannel(c.target, text, image ? { name: `post.${mime(image) === 'image/jpeg' ? 'jpg' : 'png'}`, bytes: image, type: mime(image) } : undefined);
    }
    if (c.kind === 'mastodon') {
      const auth = { authorization: `Bearer ${secret}` };
      const media: string[] = [];
      if (image) {
        const form = new FormData();
        form.set('file', new Blob([new Uint8Array(image)], { type: mime(image) }), 'post.png');
        media.push((await ok<{ id: string }>(await netFetch(`${c.target}/api/v2/media`, { method: 'POST', headers: auth, body: form, signal }), 'Mastodon media')).id);
      }
      const s = await ok<{ id: string; url?: string }>(await netFetch(`${c.target}/api/v1/statuses`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ status: text, ...(media.length ? { media_ids: media } : {}) }), signal }), 'Mastodon');
      return { id: s.id, ...(s.url ? { url: s.url } : {}) };
    }
    if (c.kind === 'bluesky') {
      const pds = 'https://bsky.social/xrpc';
      const sess = await ok<{ accessJwt: string; did: string }>(await netFetch(`${pds}/com.atproto.server.createSession`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: c.target, password: secret }), signal }), 'Bluesky sign-in');
      const auth = { authorization: `Bearer ${sess.accessJwt}` };
      let embed: Record<string, unknown> | undefined;
      if (image) {
        const blob = await ok<{ blob: unknown }>(await netFetch(`${pds}/com.atproto.repo.uploadBlob`, { method: 'POST', headers: { ...auth, 'content-type': mime(image) }, body: new Uint8Array(image), signal }), 'Bluesky picture');
        embed = { $type: 'app.bsky.embed.images', images: [{ alt: text.slice(0, 300), image: blob.blob }] };
      }
      const facets = blueskyFacets(text);
      const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), ...(facets.length ? { facets } : {}), ...(embed ? { embed } : {}) };
      const r = await ok<{ uri: string }>(await netFetch(`${pds}/com.atproto.repo.createRecord`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ repo: sess.did, collection: 'app.bsky.feed.post', record }), signal }), 'Bluesky');
      const rkey = r.uri.split('/').pop();
      return { id: r.uri, ...(rkey ? { url: `https://bsky.app/profile/${c.target}/post/${rkey}` } : {}) };
    }
    return {};
  };
}
