// G12 (src/pr-review.ts): a pull request review as a card in the chat: the verdict, her summary, the
// findings with file:line (the security pass's and her review's), and Post to GitHub (one review).
// The card keeps only the review's number; its findings are fetched with the session. Text only
// (textContent), links only to github.com (or, for a GitLab merge request, the owner's GitLab).
// T212 B (C4): GitLab merge requests, Fix it per finding (a coding chat that fixes it on the pull
// request's branch), what changed since the last review, and Re-check after each push (on or off).
import { serverText, t } from './naming.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null && text !== '') e.textContent = text;
  return e;
};
async function api(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, { method, credentials: 'same-origin', ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, res.statusText)), { status: res.status });
  return data;
}
const SEVERITY = { must: () => t('must fix'), should: () => t('should fix'), nit: () => t('minor') };

function link(href, text, gitlab = false) {
  const a = el('a', 'rc-link small', text);
  if (/^https:\/\/github\.com\//.test(href ?? '') || (gitlab && /^https:\/\/[\w.-]+(:\d+)?\//.test(href ?? ''))) {
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

function fill(card, r) {
  for (const n of [...card.children].slice(1)) n.remove();
  const title = card.querySelector('.rcard-title');
  const lab = r.host === 'gitlab';
  if (title) title.textContent = lab ? t('Review of {repo}!{n}', { repo: r.repo, n: r.number }) : t('Review of {repo}#{n}', { repo: r.repo, n: r.number });
  const open = () => link(r.url, lab ? t('Open on GitLab ↗') : t('Open on GitHub ↗'), lab);
  // Nothing paid runs by itself: a webhook's pull request waits here when the review model is paid by use.
  if (r.pending) {
    if (r.title) card.append(el('p', 'rc-meta', r.title));
    card.append(el('p', 'rc-meta', t('Not reviewed yet: your review model is paid by use, so it waits for you.')));
    const row = el('div', 'pr-actions');
    const go = el('button', 'small', t('Review now'));
    go.type = 'button';
    go.addEventListener('click', async () => {
      go.disabled = true;
      const say = card.querySelector('.pr-say') ?? card.appendChild(el('p', 'rc-meta pr-say'));
      say.textContent = t('Reviewing…');
      try {
        fill(card, (await api(`/github-watch/review/${r.id}/run`, 'POST')).review);
      } catch (err) {
        say.textContent = err.message;
        go.disabled = false;
      }
    });
    row.append(go, open());
    card.append(row);
    return;
  }
  card.classList.toggle('ok', r.verdict === 'approve');
  card.append(el('p', 'rc-meta', [r.title, r.files === 1 ? t('1 file, +{add} −{del}', { add: r.additions, del: r.deletions }) : t('{n} files, +{add} −{del}', { n: r.files, add: r.additions, del: r.deletions }), r.verdict === 'approve' ? t('Looks good') : t('Changes needed')].filter(Boolean).join(' · ')));
  if (r.previous) card.append(el('p', 'rc-meta', t('After a new push: {now} findings now ({must} must fix), {before} at the last review ({mustBefore} must fix).', { now: r.findings.length, must: r.findings.filter((f) => f.severity === 'must').length, before: r.previous.findings, mustBefore: r.previous.must })));
  if (r.summary) card.append(el('p', 'rc-meta', r.summary));
  if (r.findings.length) {
    const ul = el('ul', 'rc-list pr-findings');
    r.findings.slice(0, 40).forEach((f, i) => {
      const li = el('li', `small pr-${f.severity}`);
      li.append(el('code', '', f.line ? `${f.file}:${f.line}` : f.file), ' ', el('span', 'pr-sev', SEVERITY[f.severity]?.() ?? f.severity), ' ', el('span', '', f.comment), ' ');
      // T212 B: Fix it: her coding chat for this one finding (a second press opens the same chat).
      const fix = el('button', 'ghost small pr-fix', r.fixes?.[String(i)] ? t('Open the fix') : t('Fix it'));
      fix.type = 'button';
      fix.addEventListener('click', async () => {
        fix.disabled = true;
        try {
          const out = await api(`/github-watch/review/${r.id}/fix`, 'POST', { index: i });
          if (out.conversationId) location.hash = `c=${out.conversationId}`;
        } catch (err) {
          fix.title = err.message;
        }
        fix.disabled = false;
      });
      li.append(fix);
      ul.append(li);
    });
    card.append(ul);
  } else card.append(el('p', 'rc-meta', t('No findings.')));
  card.append(el('p', 'rc-meta', r.checked === 'worktree' ? t('Security checks ran on the pull request in a worktree of its own.') : t('Security checks read the lines in the diff.')));
  const row = el('div', 'pr-actions');
  if (r.postedUrl) row.append(link(r.postedUrl, lab ? t('Posted on GitLab ↗') : t('Posted on GitHub ↗'), lab));
  else {
    const post = el('button', 'small', lab ? t('Post to GitLab') : t('Post to GitHub'));
    post.type = 'button';
    post.addEventListener('click', async () => {
      post.disabled = true;
      const say = card.querySelector('.pr-say') ?? card.appendChild(el('p', 'rc-meta pr-say'));
      say.textContent = t('Posting…');
      try {
        fill(card, (await api(`/github-watch/review/${r.id}/post`, 'POST')).review);
      } catch (err) {
        say.textContent = err.message;
        post.disabled = false;
      }
    });
    row.append(post, open());
    card.append(el('p', 'rc-meta', lab ? t('Nothing is on GitLab until you press Post.') : t('Nothing is on GitHub until you press Post.')));
  }
  card.append(row);
  // T212 B: re-check after each push (a new review card when the pull request gets new commits).
  const watch = el('label', 'row small pr-watch');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = Boolean(r.watch);
  box.disabled = Boolean(r.watchEnded);
  watch.append(box, ' ', r.watchEnded ? t('Not re-checked any more (merged, closed or old).') : t('Re-check after each push'));
  box.addEventListener('change', async () => {
    try {
      await api(`/github-watch/review/${r.id}/watch`, 'PUT', { on: box.checked });
    } catch (err) {
      box.checked = !box.checked;
      watch.title = err.message;
    }
  });
  card.append(watch);
}

/** The card (`{ kind: 'pr-review', id }`), filled once its review arrives. */
export function prReviewCard(c, shell) {
  const card = shell('pr-review', 'branch', t('Pull request review'));
  const wait = el('p', 'rc-meta', t('Loading the review…'));
  card.append(wait);
  const id = Number(c?.id);
  if (!(id > 0)) return card;
  api(`/github-watch/review/${id}`)
    .then((d) => fill(card, d.review))
    .catch((err) => {
      wait.textContent = err.status === 403 ? t('Only the owner sees pull request reviews.') : err.message;
    });
  return card;
}
