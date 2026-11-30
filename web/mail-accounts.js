// M1 (docs/EMAIL.md): Settings → Connections → Apps and services → Email and calendar. Every mailbox she can read: the list
// (provider, address, default, Test, Remove) and three ways to add one: Gmail (its own page),
// Outlook / Microsoft 365 (numbered steps for the owner's own Microsoft app, the redirect address to
// copy, then Sign in with Microsoft) and another provider (pick it, the app-password steps, Add and
// check). Passwords and secrets go to the server once and are never shown again.
import { t } from './naming.js';
import { loadCalendarLinks } from './calendar-links.js';
import { api, btn, checking, copyRow, el, enc, field, link, okLine, stepper, tip, useTranslator } from './setup-card.js';

useTranslator(t);
const $ = (sel) => document.querySelector(sel);
let view = null;
/** MAILMULTI: the same list (and its "+ Add an account") draws on Email and calendar (#ma-page) and on Gmail and Calendar (#g-accounts). */
let host = '#ma-page';
let adding = '';
let msOpen = 'register';
let preset = '';

/** Where each provider makes an app password, in plain steps (the server knows the servers). */
const HOW = {
  gmail: () => t('Google Account → Security: 2-Step Verification must be on. Then App passwords, name it {brand}, Create, and copy the 16 letters.'),

  yahoo: () => t('Yahoo Account → Account security → Generate app password, name it {brand}, copy the code.'),
  aol: () => t('AOL Account → Account security → Generate app password, name it {brand}, copy the code.'),
  icloud: () => t('account.apple.com → Sign-In and Security → App-Specific Passwords → Generate, name it {brand}.'),
  fastmail: () => t('Fastmail Settings → Privacy & Security → Manage app passwords → New app password, with access to IMAP and SMTP.'),
  zoho: () => t('Zoho Accounts → Security → App Passwords → Generate New Password. IMAP access must be on in Zoho Mail → Settings → Mail Accounts.'),
  'zoho-eu': () => t('Zoho Accounts → Security → App Passwords → Generate New Password. IMAP access must be on in Zoho Mail → Settings → Mail Accounts.'),
  gmx: () => t('Switch IMAP on in GMX → E-mail settings → POP3 & IMAP. With two-step sign-in on, make an application-specific password under Security.'),
  'gmx-de': () => t('Switch IMAP on in GMX → E-mail settings → POP3 & IMAP. With two-step sign-in on, make an application-specific password under Security.'),
  webde: () => t('Switch IMAP on in WEB.DE → E-mail settings → POP3/IMAP. With two-step sign-in on, make an application-specific password.'),
  proton: () => t('Install Proton Mail Bridge on this computer and sign in there (paid Proton plans). Use the password Bridge shows under your account → Mailbox details, not your Proton password.'),
  other: () => t('Your mail host calls it an app password or a mailbox password. Its help pages list the IMAP and SMTP server names.'),
};
const KIND = { google: 'Gmail', microsoft: 'Outlook' };

// 3.3.0 (ezplain): three plain steps. Outlook.com stopped app passwords for mail apps in September
// 2024, so Outlook signs in through Microsoft, with a small free app of your own (no secret needed).
const MS_STEPS = ['register', 'copy', 'signin'];
const MS_TITLES = {
  register: () => t('Make a free sign-in app at Microsoft (once)'),
  copy: () => t('Copy its ID into {brand}'),
  signin: () => t('Sign in with Microsoft'),
};

/** 3.3.0 (ezplain): why a sign-in failed, in plain words (the server's own words follow, small). */
const REASON = {
  password: (p) => (p === 'gmail' ? t("Google didn't accept that app password. Make a new one (your normal Google password doesn't work here) and paste all 16 letters.") : t("The provider didn't accept that password. Use an app password made for {brand}, not your normal password, and paste it again.")),
  'two-step': (p) => (p === 'gmail' ? t('Google wants an app password, and that needs 2-Step Verification on first: Google Account → Security → 2-Step Verification. Then make the app password.') : t('Your provider wants an app password, and that needs two-step sign-in switched on first in your account security settings.')),
  'imap-off': (p) => (p === 'gmail' ? t('IMAP is switched off for this Gmail. In Gmail on the web: Settings → See all settings → Forwarding and POP/IMAP → Enable IMAP → Save, then press Check it again.') : t('Mail apps are switched off for this mailbox. Switch IMAP on in its web settings, then press Check it again.')),
  unreachable: () => t("Sara couldn't reach the mail server. Check this computer's internet connection, then try again."),
  'smtp-blocked': () => t("This server doesn't let Sara send mail to outside mail servers (its firewall sends outgoing mail to its own mail system). Ask whoever runs the server to allow Sara on ports 465 and 587, then try again."),
  other: () => t("That didn't work. Check the address and the app password, then try again."),
};
function reasonLine(out, err, presetId) {
  const why = err?.data?.reason ?? err?.reason;
  const box = el('div', 'ma-why');
  box.append(el('p', 'error small', (REASON[why] ?? REASON.other)(presetId)));
  const raw = err?.data?.detail ?? err?.text ?? err?.message;
  if (raw) {
    const d = el('details', 'small muted');
    d.append(el('summary', '', t('What the server said')), el('code', '', String(raw)));
    d.lastChild.dataset.raw = '';
    box.append(d);
  }
  out.replaceChildren(box);
}

function msBody(id) {
  const body = el('div', 'wa-step-body');
  const ms = view.microsoft;
  const ol = (lines) => {
    const list = el('ol', 'small setup-steps');
    for (const l of lines) list.append(el('li', '', l));
    return list;
  };
  if (id === 'register') {
    body.append(
      el('p', 'small', t('Outlook.com, Hotmail and Microsoft 365 sign in through Microsoft. Microsoft wants a small sign-in app of your own for that: free, about 5 minutes, once. Nothing goes through anyone else.')),
      ol([
        t('Press the button below and sign in with the same Microsoft account as your mailbox. (A personal Outlook.com account gets its own free space there the first time.)'),
        t('Press New registration. Name: {brand}.'),
        t('Who can use it: pick "Accounts in any organizational directory and personal Microsoft accounts".'),
        t('Redirect URI: in the first list pick "Public client/native (mobile & desktop)", paste the address below into the box next to it, then press Register.'),
      ]),
      copyRow(t('Redirect URI'), ms.redirect, t('Microsoft sends you back here after you allow {brand}. It must match exactly.')),
      link(t('Open Microsoft app registrations ↗'), 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', 'button-link'),
    );
    if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(ms.redirect)) body.append(el('p', 'muted small', t('Microsoft only accepts http:// addresses for localhost. Open {brand} at http://localhost:<port> on this computer (or through https) while you sign in.')));
  }
  if (id === 'copy') {
    body.append(
      ol([t('Microsoft now shows the app\'s Overview page. Copy the "Application (client) ID": it looks like 1a2b3c4d-… .'), t('Paste it below and press Save.')]),
      field('ma-ms-id', t('Application (client) ID'), t('From the app\'s Overview page.'), { value: ms.clientId ?? '', placeholder: '1a2b3c4d-…' }),
    );
    // Only for an app registered as "Web" earlier (before 3.3.0): its secret, kept as before.
    const adv = el('details', 'small muted ma-adv');
    adv.append(
      el('summary', '', t('Only if you picked "Web" instead: its client secret')),
      el('p', 'small muted', t('A "Web" app also needs a client secret: Certificates & secrets → New client secret → copy its Value.')),
      field('ma-ms-secret', t('Client secret value'), t("Kept encrypted in Sara's vault and never shown again."), { type: 'password', placeholder: ms.configured ? t('Saved (type to replace)') : '' }),
    );
    const out = el('div', 'wa-check');
    const row = el('div', 'add-row');
    row.append(btn(t('Save'), '', async () => {
      const secret = $('#ma-ms-secret')?.value ?? '';
      if ($('#ma-ms-secret')) $('#ma-ms-secret').value = '';
      try {
        view = await api('/mail/microsoft/client', { method: 'PUT', body: { clientId: $('#ma-ms-id').value.trim(), clientSecret: secret } });
        msOpen = 'signin';
        render();
        status(t('Saved. Now sign in.'));
      } catch (err) {
        out.replaceChildren(el('p', 'error small', err.message));
      }
    }));
    body.append(adv, row, out);
  }
  if (id === 'signin') {
    const out = el('div', 'wa-check');
    body.append(
      el('p', 'small', t('Press Sign in with Microsoft, pick your account and press Accept. Sara comes back here and checks your mailbox.')),
      el('p', 'muted small', t('Sara never deletes mail for good: trash is the Deleted Items folder.')),
    );
    const row = el('div', 'add-row');
    row.append(
      btn(t('Sign in with Microsoft'), '', async () => {
        try {
          const r = await api('/mail/microsoft/connect', { method: 'POST', body: {} });
          location.href = r.url;
        } catch (err) {
          out.replaceChildren(el('p', 'error small', err.message));
        }
      }),
    );
    body.append(row, out);
  }
  return body;
}

function otherForm() {
  const box = el('div', 'kit-card ma-other');
  const out = el('div', 'wa-check');
  const pick = el('select', '');
  pick.id = 'ma-preset';
  pick.append(new Option(t('Pick your provider'), ''));
  for (const p of view.presets) pick.append(new Option(p.name, p.id));
  pick.append(new Option(t('Other (type the servers)'), 'other'));
  pick.value = preset;
  pick.addEventListener('change', () => ((preset = pick.value), render()));
  const label = el('label', 'plg-field');
  label.append(el('span', 'plg-field-name', t('Mail provider')), pick);
  box.append(el('h3', '', preset === 'gmail' ? t('Add Gmail') : t('Add another provider')), el('p', 'muted small', t('Yahoo, AOL, iCloud, Fastmail, Zoho, GMX, WEB.DE, Proton Mail (with Bridge) or your own host, with an app password. Outlook.com and Hotmail use the Microsoft sign-in above.')), label);
  if (preset === 'gmail') box.children[1].remove();
  if (!preset) return box;
  // 3.3.0 (ezplain): what an app password is, before the steps.
  if (preset !== 'other' && preset !== 'proton') box.append(el('p', 'small ma-what', t('An app password is a separate password just for {brand}. Your provider makes it for you; it is not your normal password, and you can delete it there any time.')));
  const p = view.presets.find((x) => x.id === preset);
  // Numbered like the move-in wizard: where to click, what to copy, where to paste it.
  const steps = el('ol', 'small setup-steps ma-steps');
  if (p?.passwordUrl) {
    const first = el('li', '', t('Open your provider\'s app-password page and sign in there:'));
    first.append(' ', link(t('Where to make an app password ↗'), p.passwordUrl, 'button-link'));
    steps.append(first);
  }
  steps.append(el('li', '', (HOW[preset] ?? HOW.other)()), el('li', '', t('Type the email address and paste the app password below, then press Add and check. Sara signs in to both servers and sends nothing.')));
  box.append(steps);
  box.append(
    field('ma-address', t('Email address'), t('The whole address of the mailbox.'), { mode: 'email', placeholder: 'you@…' }),
    field('ma-password', t('App password'), t("The app password, not your normal password. Kept encrypted in Sara's vault and never shown again."), { type: 'password' }),
  );
  if (preset === 'other') {
    box.append(
      field('ma-imap', t('IMAP server'), t('Like imap.example.com. Port 993 (or 143 with STARTTLS).'), { placeholder: 'imap.example.com' }),
      field('ma-imap-port', t('IMAP port'), t('993 for most hosts.'), { value: '993', mode: 'numeric' }),
      field('ma-smtp', t('SMTP server'), t('Like smtp.example.com. Port 465 (or 587 with STARTTLS).'), { placeholder: 'smtp.example.com' }),
      field('ma-smtp-port', t('SMTP port'), t('465 or 587.'), { value: '465', mode: 'numeric' }),
      field('ma-user', t('Sign-in name'), t('Leave empty when it is the email address.'), {}),
    );
  } else if (p) {
    // The server names: there for anyone who wants them, never needed.
    const d = el('details', 'muted small ma-servers');
    d.append(el('summary', '', t('Server details (you can ignore these)')), el('p', 'small', t('Servers: {imap} and {smtp}', { imap: `${p.imap.host}:${p.imap.port}`, smtp: `${p.smtp.host}:${p.smtp.port}` })));
    box.append(d);
  }
  box.append(
    btn(t('Add and check'), '', async () => {
      const pw = $('#ma-password');
      const body = { preset, address: $('#ma-address').value.trim(), password: pw.value };
      if (preset === 'other') Object.assign(body, { imapHost: $('#ma-imap').value.trim(), imapPort: Number($('#ma-imap-port').value), smtpHost: $('#ma-smtp').value.trim(), smtpPort: Number($('#ma-smtp-port').value), user: $('#ma-user').value.trim() });
      pw.value = '';
      checking(out);
      try {
        view = await api('/mail/imap', { method: 'POST', body });
        adding = '';
        preset = '';
        render();
        // HANKFIX: the same address again updates that mailbox; say so (another one needs its own address).
        status(view.replaced ? t('{address} was already connected, so only its app password changed. To add another mailbox, use Add Gmail (or Add another provider) with that other address and its own app password.', { address: body.address }) : t('Added. Sara signed in to both servers and sent nothing.'));
      } catch (err) {
        reasonLine(out, err, body.preset);
      }
    }),
    out,
  );
  // 3.3.0 (ezplain): the owner's Google sign-in (full organizing, labels, the calendar) is the
  // advanced route: it needs a Google Cloud project of your own.
  if (preset === 'gmail' && !view.member) {
    const adv = el('p', 'muted small ma-adv');
    adv.append(btn(t('Advanced: full Gmail organizing (Google Cloud)'), 'linkish', () => globalThis.openSettingsPage?.('ab-google')), ' ', t('About 10 minutes in Google Cloud Console. Only needed for Gmail labels and Google Calendar.'));
    box.append(adv);
  }
  return box;
}

function status(text) {
  const s = host === '#ma-page' ? $('#ma-status') : $('#g-status');
  if (s) s.textContent = text;
}

/** MAILMULTI: Google sign-in for one more account (or again for one row: `id`). */
async function googleSignIn(body) {
  try {
    const r = await api('/google/connect', { method: 'POST', body });
    location.href = r.url;
  } catch (err) {
    status(err.message);
  }
}

/** MAILMULTI: one Google account: its address, what it is used for, Reconnect and Remove. */
function googleRow(g) {
  const li = el('li', 'ma-row ma-google');
  const name = el('span', 'ma-name');
  name.append(el('strong', 'ma-provider', 'Google'), el('span', 'ma-address', ` ${g.email ?? t('(address not shown)')}`));
  name.lastChild.dataset.raw = '';
  li.append(name);
  if (g.gmail) li.append(el('span', 'rc-chip ok', t('Mail ✓')));
  if (g.calendar) li.append(el('span', 'rc-chip ok', t('Calendar ✓')));
  if (g.docs) li.append(el('span', 'rc-chip ok', t('Docs ✓')));
  if (!g.gmail && !g.calendar) li.append(el('span', 'error small', t('Nothing allowed: press Reconnect and leave the boxes ticked.')));
  if (view.default === g.id) li.append(el('span', 'rc-chip ok', t('Default')));
  const acts = el('span', 'ma-acts');
  if (g.gmail && view.default !== g.id) acts.append(btn(t('Make default'), 'ghost small', async () => ((view = await api('/mail/default', { method: 'PUT', body: { id: g.id } })), render())));
  acts.append(
    btn(t('Reconnect'), 'ghost small', () => googleSignIn({ id: g.id })),
    btn(t('Remove'), 'ghost small', async () => {
      if (!confirm(t('Remove {address} from {brand}? Its sign-in is deleted; your mail stays where it is.', { address: g.email ?? 'Google' }))) return;
      try {
        await api(`/google/accounts/${enc(g.id)}`, { method: 'DELETE' });
      } catch (err) {
        return status(err.message);
      }
      await reload();
    }),
  );
  li.append(acts);
  return li;
}

async function reload() {
  view = (await api('/mail/accounts').catch(() => null)) ?? view;
  render();
}

// 3.3.0 (ezplain): Gmail starts with the 3-step app-password route (the Google Cloud sign-in is the
// "Google account" choice, or Advanced inside the form).
const addGmail = () => ((adding = 'other'), (preset = 'gmail'), render());

/** MAILMULTI: "+ Add an account": every kind in one place. */
function chooser() {
  const box = el('div', 'ma-addkind');
  box.append(el('p', 'small', t('What kind of account?')));
  const row = el('div', 'add-row');
  const gApp = view.googleApp;
  if (!view.member) {
    if (gApp?.configured) row.append(Object.assign(btn(t('Google account'), 'ghost', () => googleSignIn({ add: true })), { title: t('Google sign-in: mail, calendar and Docs. Google shows its account picker: pick the account to add.') }));
    else row.append(Object.assign(btn(t('Google account'), 'ghost', () => globalThis.openSettingsPage?.('ab-google')), { title: t('Google sign-in needs your own Google app first (about 10 minutes, once): it opens the steps.') }));
  }
  row.append(
    btn(t('Gmail with an app password'), 'ghost', addGmail),
    btn(t('Outlook or Microsoft 365'), 'ghost', () => ((adding = 'ms'), render())),
    btn(t('Another provider'), 'ghost', () => ((adding = 'other'), (preset = ''), render())),
  );
  box.append(row, el('p', 'muted small', t('Each account is added next to the others; adding one never replaces another.')));
  return box;
}

function accountRow(a) {
  const li = el('li', `ma-row${a.problem ? ' bad' : ''}`);
  const name = el('span', 'ma-name');
  name.append(el('strong', 'ma-provider', KIND[a.kind] ?? (view.presets.find((p) => p.id === a.provider)?.name ?? t('Other'))), el('span', 'ma-address', ` ${a.address}`));
  name.lastChild.dataset.raw = '';
  li.append(name);
  // MULTIMAIL: what each account brings, at a glance.
  li.append(el('span', 'rc-chip ok', t('Mail ✓')));
  if (a.calendar) li.append(el('span', 'rc-chip ok', t('Calendar ✓')));
  else if (a.caldav === 'google') li.append(el('span', 'muted small ma-calnote', t('Calendar: use Add a calendar by link, or Google sign-in')));
  if (view.default === a.id) li.append(el('span', 'rc-chip ok', t('Default')));
  if (a.problem) li.append(el('span', 'error small', t('Signed out: sign in again.')));
  const acts = el('span', 'ma-acts');
  if (view.default !== a.id) acts.append(btn(t('Make default'), 'ghost small', async () => ((view = await api('/mail/default', { method: 'PUT', body: { id: a.id } })), render())));
  acts.append(btn(t('Check it'), 'ghost small', async () => {
    status(t('Checking…'));
    const r = await api(`/mail/accounts/${enc(a.id)}/test`, { method: 'POST', body: {} }).catch((err) => ({ ok: false, text: err.message, reason: err.data?.reason }));
    if (r.ok) return status(`✓ ${r.text}`);
    const s = $('#ma-status');
    if (s) reasonLine(s, r, a.provider);
  }));
  if (a.caldav === 'can') acts.append(btn(t('Turn on calendar'), 'ghost small', () => calendarOn(a)));
  if (a.caldav === 'on') acts.append(btn(t('Turn off calendar'), 'ghost small', async () => ((view = await api(`/mail/accounts/${enc(a.id)}/calendar`, { method: 'DELETE' })), render())));
  acts.append(btn(t('Remove'), 'ghost small', async () => {
      if (!confirm(t('Remove {address} from {brand}? Its sign-in is deleted; your mail stays where it is.', { address: a.address }))) return;
      view = await api(`/mail/accounts/${enc(a.id)}`, { method: 'DELETE' });
      render();
    }));
  li.append(acts);
  return li;
}

/** MULTIMAIL: the same app password opens the provider's calendars (iCloud, Fastmail, Yahoo). */
async function calendarOn(a, url) {
  status(t('Checking…'));
  try {
    view = await api(`/mail/accounts/${enc(a.id)}/calendar`, { method: 'POST', body: url ? { url } : {} });
    render();
    status(t('Calendar on for {address}.', { address: a.address }));
    void loadCalendars();
  } catch (err) {
    if (!url && /calendar address/.test(err.message)) {
      const typed = prompt(t('Your provider’s calendar (CalDAV) address, from its help pages:'), 'https://');
      if (typed && typed !== 'https://') return calendarOn(a, typed.trim());
    }
    status(err.message);
  }
}

/** MULTIMAIL: which mailboxes the combined inbox, Today's Mail and “waiting for my answer” read. */
function renderCombined() {
  const box = $('#ma-combined');
  if (!box || !view) return;
  const list = view.accounts.filter((a) => !a.problem);
  if (list.length < 2) return box.replaceChildren(el('p', 'muted small', t('With two or more mailboxes, choose here which ones the combined inbox and Today show.')));
  const off = new Set(view.view?.off ?? []);
  const rows = el('div', 'ma-choose');
  for (const a of list) {
    const row = el('label', 'row ma-pick');
    const box2 = el('input');
    box2.type = 'checkbox';
    box2.checked = !off.has(a.id);
    box2.addEventListener('change', async () => {
      const next = view.accounts.filter((x) => x.id !== a.id && off.has(x.id)).map((x) => x.id);
      if (!box2.checked) next.push(a.id);
      try {
        view = await api('/mail/view', { method: 'PUT', body: { off: next } });
        renderCombined();
      } catch (err) {
        status(err.message);
      }
    });
    const txt = el('span', 'ma-pick-text');
    txt.append(el('span', 'ma-pick-name', a.address), el('span', 'muted small', a.kind === 'google' ? 'Gmail' : (KIND[a.kind] ?? (view.presets.find((p) => p.id === a.provider)?.name ?? t('Other')))));
    txt.firstChild.dataset.raw = '';
    row.append(txt, box2);
    rows.append(row);
  }
  box.replaceChildren(rows);
}

let cals = null;
/** MULTIMAIL: every account's calendars (which show) and where new events go. */
export async function loadCalendars() {
  cals = await api('/mail/calendars').catch(() => null);
  renderCalendars();
}
function renderCalendars() {
  const box = $('#ma-cals');
  if (!box) return;
  if (!cals?.accounts?.length) return box.replaceChildren(el('p', 'muted small', t('No calendar yet. Google, Outlook, iCloud, Fastmail and Yahoo accounts can bring theirs.')));
  const parts = [];
  for (const acc of cals.accounts) {
    const card = el('div', 'ma-cal-acc');
    const head = el('strong', 'ma-cal-head', acc.address);
    head.dataset.raw = '';
    card.append(head);
    if (acc.error) card.append(el('p', 'error small', acc.error));
    for (const c of acc.calendars) {
      const row = el('label', 'row ma-pick');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = c.on;
      cb.addEventListener('change', async () => {
        c.on = cb.checked;
        const ids = acc.calendars.filter((x) => x.on).map((x) => x.id);
        try {
          await api('/mail/view', { method: 'PUT', body: { calendars: { [acc.id]: ids.length ? ids : false } } });
          status(t('Saved.'));
        } catch (err) {
          status(err.message);
        }
      });
      const name = el('span', 'ma-pick-name', c.id === 'primary' ? t('Main calendar') : c.name);
      if (c.id !== 'primary') name.dataset.raw = '';
      row.append(name, cb);
      card.append(row);
    }
    parts.push(card);
  }
  // Where new events go when she isn't told.
  const pick = el('select', '');
  pick.id = 'ma-cal-default';
  pick.append(new Option(t('Ask me each time'), ''));
  for (const acc of cals.accounts) pick.append(new Option(acc.address, acc.id));
  pick.value = cals.default?.split('|')[0] ?? '';
  pick.addEventListener('change', async () => {
    try {
      await api('/mail/view', { method: 'PUT', body: { calendarDefault: pick.value } });
      status(t('Saved.'));
    } catch (err) {
      status(err.message);
    }
  });
  const lab = el('label', 'plg-field ma-cal-default');
  const nm = el('span', 'plg-field-name');
  nm.append(el('span', '', t('New events go to')), tip(t('When you don’t say which calendar, she asks you, or uses this one.')));
  lab.append(nm, pick);
  if (cals.accounts.length > 1) parts.push(lab);
  box.replaceChildren(...parts);
}

/** A household member's Outlook: the owner's Microsoft app signs them in (no setup steps here). */
function memberMs() {
  const box = el('div', 'kit-card ma-other');
  const out = el('div', 'wa-check');
  box.append(el('h3', '', t('Outlook or Microsoft 365')));
  if (!view.microsoft.configured) {
    box.append(el('p', 'muted small', t('Outlook signs in through a Microsoft app that the owner of this server sets up once. Ask them to add it in their Settings → Email and calendar.')));
    return box;
  }
  box.append(
    el('p', 'small', t('Sign in with your own Microsoft account. Your mailbox is yours alone: the owner and other people here never see it.')),
    btn(t('Sign in with Microsoft'), '', async () => {
      try {
        const r = await api('/mail/microsoft/connect', { method: 'POST', body: {} });
        location.href = r.url;
      } catch (err) {
        out.replaceChildren(el('p', 'error small', err.message));
      }
    }),
    out,
  );
  return box;
}

function render() {
  const page = $(host);
  if (!page || !view) return;
  const list = el('ul', 'ma-list');
  // MAILMULTI: every Google account first (with what it is used for), then the other mailboxes.
  const gl = view.googleApp?.accounts ?? [];
  for (const g of gl) list.append(googleRow(g));
  for (const a of view.accounts) if (!(a.kind === 'google' && gl.some((g) => g.id === a.id))) list.append(accountRow(a));
  if (view.off) {
    page.replaceChildren(el('p', 'muted small ma-off', t('Your admin switched off mailboxes for household members on this server.')), list);
    return;
  }
  if (!list.children.length) list.append(el('li', 'ma-empty small', t('No mailbox yet. Add one below: Gmail, Outlook or another provider.')));
  const add = el('div', 'add-row ma-add');
  // MAILMULTI: one prominent "+ Add an account" with every kind behind it (Google sign-in, Gmail
  // with an app password, Outlook, another provider), on both pages.
  add.append(
    btn(t('+ Add an account'), adding === 'menu' ? '' : 'ma-add-btn', () => ((adding = adding === 'menu' ? '' : 'menu'), render())),
    tip(t('Connect as many mailboxes as you like. Search, Today and “waiting for my answer” cover them all; a reply goes from the mailbox that got the email.')),
  );
  const parts = [list, add];
  if (view.member) parts.unshift(el('p', 'muted small ma-own', t('These are your own mailboxes: only your companions use them, and nobody else on this server can see them.')));
  if (adding === 'ms' && view.member) parts.push(memberMs());
  else if (adding === 'ms') {
    const steps = MS_STEPS.map((id) => ({ id, ok: id === 'signin' ? view.accounts.some((a) => a.kind === 'microsoft' && !a.problem) : MS_STEPS.indexOf(id) < MS_STEPS.indexOf(msOpen) || (id !== 'signin' && view.microsoft.configured) }));
    parts.push(stepper({ title: t('Outlook or Microsoft 365'), steps, open: msOpen, titleOf: (id) => MS_TITLES[id](), bodyOf: msBody, onOpen: (id) => ((msOpen = id), render()) }));
  }
  if (adding === 'menu') parts.push(chooser());
  if (adding === 'other') parts.push(otherForm());
  page.replaceChildren(...parts);
  renderCombined();
}

export async function loadMailAccounts(where = '#ma-page') {
  // The other page starts with its choices closed.
  if (where !== host) adding = '';
  host = where;
  // HANDSFREE 3a: "Add a calendar by link" on the same page.
  if (host === '#ma-page') void loadCalendarLinks();
  view = await api('/mail/accounts').catch(() => null);
  if (!view) return;
  // MAILMULTI: the chat's "+ Add an account" card opens the choices right away.
  try {
    if (sessionStorage.getItem('sara.mail.add')) {
      sessionStorage.removeItem('sara.mail.add');
      adding = 'menu';
    }
  } catch {
    /* private mode */
  }
  // Coming back from Microsoft's sign-in page.
  const m = /^#microsoft=(\w+)/.exec(location.hash);
  if (m) {
    history.replaceState(null, '', location.pathname + location.search);
    status({ connected: t('Outlook is connected. Try: "what needs an answer in my Outlook?"'), refused: t('Microsoft sign-in was cancelled.'), failed: t("Microsoft sign-in didn't work. Check the steps and try again.") }[m[1]] ?? '');
    adding = m[1] === 'connected' ? '' : 'ms';
    msOpen = 'signin';
  }
  render();
  if (host === '#ma-page') void loadCalendars();
}
