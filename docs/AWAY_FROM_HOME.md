# Use Sara away from home

Noetrel runs on your own computer. At home, your phone can reach her over the same Wi-Fi only when
she listens on your home network. When you are out, the phone needs a private way back to that
computer. Sara uses **Tailscale** for that: a free app from another company (Tailscale Inc.) that
links your own devices privately. Nothing on your computer is opened to the internet, and nobody
outside your own Tailscale account can reach her. Sara has no paid relay or service of its own.

## The three steps

Open **Settings → Connections → Apps and services → Tailscale** (or Ctrl K →
*Use Sara away from home*, *tailscale* or *use on my phone outside*). Each step checks itself.
Devices and sign-in has a link to it.

The page first shows **Tailscale on this computer**: whether it is installed and which version.
Without it, **Install Tailscale** downloads the official installer from pkgs.tailscale.com (the
size is shown first) and opens it only after a check: on Windows it must be signed by Tailscale
Inc. (Windows then asks you to allow it); on macOS `pkgutil` must confirm Tailscale's Developer
ID, then the macOS Installer opens. On Linux the page shows Tailscale's own install command
(`curl -fsSL https://tailscale.com/install.sh | sh`, with `sudo` when Sara is not root). When a
newer Tailscale is out (Tailscale's own version feed), **Update Tailscale** runs `tailscale
update`; **Let Tailscale update itself** turns on Tailscale's own automatic updates.

1. **Install Tailscale on this computer and sign in.** The page links Tailscale's download page
   for your system and shows whether Tailscale is installed, signed in and switched on.
2. **Install Tailscale on your phone and sign in with the same account.** Scan the QR code for
   Android (Google Play) or iPhone (App Store), sign in with the same account, and switch it on.
3. **Let your phone reach Sara.** Press **Turn on secure access with Tailscale** and confirm.
   Sara runs `tailscale serve --bg --https=<port> http://127.0.0.1:<her port>` once: your
   Tailscale devices get a private `https://<computer>.<your-tailnet>.ts.net` address (HTTPS, so
   the microphone and voice work on the phone). If HTTPS port 443 is already used by something
   else on this computer, Sara takes the next free one and leaves yours alone. Then press
   **Test it**: Sara calls her own new address and says **"Your phone can reach Sara anywhere ✓"**.

Then connect the phone app ([PHONE.md](PHONE.md), step 2): the pairing QR now holds the new address.

## Each companion her own Tailscale device

Every companion can have a Tailscale device of her own: open the Tailscale page while she is the
open companion and press **Give her her own Tailscale device**. Sara runs a small Tailscale node for
her (`tailscaled` in userspace networking: no network adapter, no administrator rights) with its
own state folder inside her folder, its own control socket and its own name, like `stacy-sara`.
Sign it in with the link or QR code (the same Tailscale account as your phone). Sara then turns on
`tailscale serve` on that node only, so `https://stacy-sara.<your-tailnet>.ts.net` opens her and
only her. The first companion keeps using this computer's own Tailscale (nothing changes for it)
unless you give her a device of her own too. Her device starts and stops with Sara; **Turn off**
keeps its sign-in; **Remove her device** signs it out and deletes it from this computer. On macOS
this needs the open-source `tailscaled` (`brew install tailscale`); the Mac app does not have it.
Her device's keys are left out of backups: a restored Sara signs her in again.

The checklist checks itself (this computer on your tailnet, your phone on your tailnet, her
address opens), and each problem has plain words: not signed in, the sign-in key running out or
expired (sign in again, or turn off key expiry for the device in the admin console), MagicDNS off,
HTTPS certificates off (admin console → DNS → Enable HTTPS), or a firewall. **Fix it** starts her
device again and turns her address back on.

## Good to know

- **Owner only, with a confirmation.** Household members don't see this page; apps signed in with a
  device code can't change it. **Turn off secure access** undoes it; Sara only turns off the
  serve she turned on herself (recorded in `<data>/reach.json`), and only while it still points
  at her. Nothing else in your Tailscale setup is touched. It never uses Tailscale Funnel (the
  public internet).
- **If Tailscale asks for an OK first** ("Serve is not enabled on your tailnet"), the page shows
  Tailscale's link: open it, allow it, and press the button again. If HTTPS certificates are off
  for your Tailscale account, open the Tailscale admin page → DNS → **Enable HTTPS**.
- **No restart is needed.** Sara keeps listening on this computer only; Tailscale passes the
  requests from your devices to her. Those requests count as coming from another device, so
  new-device approval and sign-in work as usual.
- **Installed with the Windows or Mac installer and chose Tailscale there?** Then it is already
  set up and the page shows the address; the installer's `sara access` command manages it.
- **Home network only (no Tailscale):** start Noetrel with `SARA_HOST=0.0.0.0` (or `sara access lan`
  on Windows) and the pairing QR uses this computer's home-network address. That address works
  only on the same Wi-Fi and has no HTTPS, so the microphone may not work in the phone browser.
- **Your own domain** (`SARA_PUBLIC_URL=https://…`, see [INSTALL.md](INSTALL.md)) is used too.
- **Health** (Settings → Privacy & system → Health) shows the same answer: *Your other devices: …*,
  with a link here when your phone can't reach her yet.
- **Private local mode** ("Nothing leaves this computer") pauses turning it on.

How the address is picked: `src/reach.ts` (tests: `test/reach.test.ts`).
