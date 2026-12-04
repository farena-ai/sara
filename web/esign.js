// T212 J (W8, docs/DOCUMENTS.md "Send for signature"): the e-sign handoff in the Library's document
// panel. She prepares the handoff for a PDF (who signs, a short note, by email or through his own
// DocuSeal); nothing goes out until he taps Send and allows it on the card. Server values are text.
// src/routes/doc-studio.ts (/api/doc-studio/esign).
import { t } from './naming.js';
import { acts, api, approval, btn, el, field, inp, pick, run, status } from './work2-kit.js';

const STATUS_WORDS = () => ({ ready: t('Ready to send'), asked: t('Waiting for your OK'), sent: t('Sent'), failed: t('Not sent') });

function signerRow(rows) {
  const r = el('div', 'desk-inline w2-signer');
  const party = inp('text', '', t('Party'));
  party.placeholder = t('Party, like Client');
  const name = inp('text', '', t('Name'));
  name.placeholder = t('Name');
  const email = inp('email', '', t('Email'));
  email.placeholder = t('Email');
  r.append(party, name, email, btn(t('Remove'), 'ghost small', () => r.remove()));
  rows.append(r);
}

function handoffRow(h, card, line, redraw) {
  const row = el('div', 'desk-item');
  row.append(el('strong', '', h.title), el('p', 'muted small', `${STATUS_WORDS()[h.status] ?? h.status} · ${h.via === 'docuseal' ? 'DocuSeal' : t('Email')} · ${h.signers.map((s) => `${s.name} <${s.email}>`).join(', ')}`));
  if (h.error) row.append(el('p', 'small', h.error));
  for (const l of h.ref?.links ?? []) {
    const a = el('a', 'small', `${t('Signing link')}: ${l.email}`);
    a.href = l.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    row.append(el('div', '', ''), a);
  }
  row.append(
    acts(
      h.status === 'ready' || h.status === 'failed'
        ? btn(t('Send for signature'), 'small', async () => {
            const r = await run(line, () => api(`/doc-studio/esign/${h.id}/send`, { method: 'POST', body: {} }));
            if (r) approval(row, r, () => redraw());
          })
        : null,
      h.status !== 'asked'
        ? btn(t('Remove'), 'ghost small', async () => {
            if (await run(line, () => api(`/doc-studio/esign/${h.id}`, { method: 'DELETE' }))) await redraw();
          })
        : null,
    ),
  );
  card.append(row);
}

function docusealPart(card, ds, line, redraw) {
  const det = el('details', 'desk-orig');
  det.dataset.expert = '';
  det.append(el('summary', '', ds.connected ? t('DocuSeal: connected') : t('Connect DocuSeal (optional)')));
  const url = inp('url', ds.url, t('DocuSeal address'));
  url.placeholder = 'https://sign.example.com';
  const key = inp('password', '', t('DocuSeal API key'));
  key.autocomplete = 'off';
  det.append(
    field(t('DocuSeal address'), url, t('Your own DocuSeal (self-hosted or your account). She sends the PDF there only after your OK; DocuSeal then emails each signer a signing link.')),
    field(t('DocuSeal API key'), key, t('From DocuSeal, Settings, API. It is kept in this server’s vault, never in chats or logs.')),
    acts(
      btn(t('Save'), 'small', async () => {
        if (await run(line, () => api('/doc-studio/esign/docuseal', { method: 'PUT', body: { url: url.value, token: key.value } }))) await redraw();
      }),
      ds.connected
        ? btn(t('Forget it'), 'ghost small', async () => {
            if (await run(line, () => api('/doc-studio/esign/docuseal', { method: 'DELETE' }))) await redraw();
          })
        : null,
    ),
  );
  card.append(det);
}

/** The Send for signature card for a PDF in the Library (`doc` is the Library item). */
export function esignCard(doc, box) {
  const card = el('div', 'dstu-card');
  const head = el('p', 'dstu-sub');
  const tipB = el('button', 'tip', '?');
  tipB.type = 'button';
  tipB.dataset.tip = t('She prepares the PDF for signing: who signs and a short note. Nothing is sent until you tap Send and allow it. By email from your mailbox, or through your own DocuSeal.');
  tipB.setAttribute('aria-label', t('What is this?'));
  head.append(el('strong', '', t('Send for signature')), tipB);
  card.append(head);
  const line = status(card);
  const body = el('div', 'desk-body');
  card.append(body);
  box.append(card);
  const redraw = async () => {
    const r = await run(line, () => api('/doc-studio/esign'));
    if (!r) return;
    body.replaceChildren();
    for (const h of r.handoffs.filter((x) => x.libraryId === doc.id)) handoffRow(h, body, line, redraw);
    const det = el('details', 'desk-orig');
    det.append(el('summary', '', t('Prepare a signing handoff')));
    const rows = el('div', 'desk-body');
    signerRow(rows);
    const msg = inp('textarea', '', t('Message'));
    msg.placeholder = t('A short note for the signers');
    const vias = [['email', t('Email from my mailbox')]];
    if (r.docuseal.connected) vias.push(['docuseal', 'DocuSeal']);
    const via = pick(vias, r.docuseal.connected ? 'docuseal' : 'email', t('How'));
    det.append(
      rows,
      acts(btn(t('Add a signer'), 'ghost small', () => signerRow(rows))),
      field(t('Message'), msg),
      field(t('How'), via, t('Email sends the PDF as an attachment from your mailbox. DocuSeal sends each signer a link to sign online.')),
    );
    if (!r.mailbox && !r.docuseal.connected) det.append(el('p', 'muted small', t('Connect a mailbox or DocuSeal first to send it.')));
    det.append(
      acts(
        btn(t('Prepare'), 'small', async () => {
          const signers = [...rows.children].map((x) => {
            const [party, name, email] = x.querySelectorAll('input');
            return { party: party.value, name: name.value, email: email.value };
          });
          if (await run(line, () => api(`/doc-studio/${doc.id}/esign`, { method: 'POST', body: { signers, message: msg.value, via: via.value } }))) {
            line.textContent = t('Prepared. Check it, then tap Send for signature.');
            await redraw();
          }
        }),
      ),
    );
    body.append(det);
    docusealPart(body, r.docuseal, line, redraw);
  };
  void redraw();
}
