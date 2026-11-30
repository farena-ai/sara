// T89: the Tailscale page's plain words and small rules, without the page itself (web/tailscale.js
// draws it with the app's t(); the tests call these with the default, which only fills the {names}).
/** Marks a string for translation (scripts/i18n-extract.ts finds t('…')); the page passes the real t(). */
const fill = (s, vars = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

/** Old links (#view=settings:dh-devices&show=reach-away…) open the Tailscale page now. */
export function tsPageFor(page, show = '') {
  return page === 'dh-devices' && /^reach-away/.test(String(show ?? '')) ? 'co-tailscale' : page;
}

/** The hub tile's state from GET /api/tailscale?quick=1 (null: not set up). */
export function tailscaleFact(v, t = fill) {
  if (!v?.installed?.installed) return null;
  const her = v.her ?? {};
  if (her.mode === 'own') {
    if (!her.on) return null;
    if (her.problems?.some((p) => p.code !== 'KEY_EXPIRING')) return { state: 'warn', line: t('Needs you') };
    return her.address ? { state: 'on', line: t('Connected') } : { state: 'warn', line: t('Needs you') };
  }
  if (v.system?.address) return { state: 'on', line: t('Connected') };
  return v.system?.running ? null : { state: 'warn', line: t('Needs you') };
}

/** Plain words for a problem code. `own`: her own device (else the computer's Tailscale). */
export function problemWords(p, { own = true, system = 'windows', name = 'Sara', commands = {}, t = fill } = {}) {
  const date = p.date ? new Date(p.date).toLocaleDateString() : '';
  const W = {
    NOT_INSTALLED: () => t('Tailscale is not on this computer yet.'),
    NO_DAEMON: () =>
      system === 'mac'
        ? t('A device of her own needs the open-source Tailscale (tailscaled), which the Mac app does not include. Install it with Homebrew: {command}', { command: commands.macDaemon ?? 'brew install tailscale' })
        : t('A part of Tailscale (tailscaled) is missing on this computer. Install Tailscale again from its website.'),
    DAEMON_DOWN: () => (own ? t("{name}'s Tailscale device is not running. Press Fix it to start it again.", { name }) : t('Tailscale is installed but not connected. Open Tailscale and sign in.')),
    NEEDS_LOGIN: () => (own ? t('{name} is not signed in to Tailscale yet. Press Sign in and open the link.', { name }) : t('Tailscale is installed but not signed in yet. Open Tailscale and sign in.')),
    KEY_EXPIRED: () => t('The Tailscale sign-in ran out (its key expired). Sign in again. So it does not run out again, turn off key expiry for this device in the Tailscale admin console.'),
    KEY_EXPIRING: () => t('The Tailscale sign-in runs out on {date}. Sign in again before then, or turn off key expiry for this device in the Tailscale admin console.', { date }),
    MAGICDNS_OFF: () => t('MagicDNS is off on your tailnet, so names like this one do not work. Turn it on in the Tailscale admin console, under DNS.'),
    HTTPS_OFF: () => t('HTTPS certificates are off on your tailnet, so there is no secure address. In the Tailscale admin console, under DNS, press Enable HTTPS, then Fix it.'),
    FIREWALL: () => t('A firewall seems to block Tailscale’s direct connections. Tailscale still works through its relays, only slower. If the address does not open, allow Tailscale through the firewall.'),
    OFFLINE: () => t('Tailscale cannot reach its sign-in servers right now. Check this computer’s internet connection.'),
    SERVE_OFF: () => t('Her address is not switched on yet. Press Fix it.'),
    NEEDS_APPROVAL: () => t('Tailscale wants your OK once. Open its page, allow it, then press Fix it.'),
    STOPPED: () => (own ? t("{name}'s Tailscale device is switched off. Press Fix it.", { name }) : t('Tailscale is installed but switched off. Open Tailscale and switch it on.')),
  };
  return (W[p.code] ?? (() => t("Tailscale didn't do it. Its own words are below.")))();
}

/** Plain words for an install or update outcome code. */
export function installWords(code, t = fill) {
  const W = {
  offline: () => t('The download stopped: this computer seems to be offline. Try again when it is back online.'),
  source: () => t('The download did not come from Tailscale, so it was not used.'),
  signature: () => t('The installer is not signed by Tailscale, so it was not opened.'),
  install: () => t('The Tailscale installer stopped before it finished. Try again, or install it from Tailscale’s website.'),
  root: () => t('Installing Tailscale here needs administrator rights. Run the command below in a terminal, then press Check again.'),
  private: () => t('Downloading needs the internet. Turn "Nothing leaves this computer" off for the download, then on again.'),
  admin: () => t('This needs administrator rights, and they were not given. Try again and allow it, or use the Tailscale app.'),
  unsupported: () => t('This Tailscale cannot update itself from {brand} (the App Store version, for example). Update it the usual way on this computer.'),
  busy: () => t('An update is already running.'),
  current: () => t('Tailscale is already the newest version.'),
  unknown: () => t("Tailscale didn't do it. Its own words are below."),
  };
  return (W[code] ?? W.unknown)();
}

