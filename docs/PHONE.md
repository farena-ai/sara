# Noetrel on your phone

You can talk to Sara from your phone anywhere: same companion, same conversations. This page goes
from nothing to a working phone, step by step.

## What you need first

**A secure (HTTPS) address for your Noetrel server.** Phones need HTTPS for sign-in to stay private on the
way, and browsers only allow notifications, the microphone and "Add to Home Screen" on HTTPS
pages. You have two easy choices:

- **Tailscale** (recommended): a free app that makes a private network of your own devices. Your server
  gets an address like `https://my-server.tail1234.ts.net` that only your own devices can open,
  from anywhere, with nothing to open on your router. Install Tailscale on the server and on your
  phone, sign in to the same account on both, then on the server run `sudo noetrel access tailscale`
  (Windows: `noetrel access tailscale`; Mac: menu bar → *Noetrel on this Mac → Change how you reach it…*).
  (The old `sara` command, the `farena-ai/sara` repository address and the `ghcr.io/farena-ai/sara`
  image keep working.) If it says
  HTTPS certificates are off, press **Enable HTTPS** once at https://login.tailscale.com/admin/dns.
- **Your own web address** (like `sara.example.com`): point it at your server, open ports 80 and
  443, and run `sudo noetrel access domain --domain sara.example.com --email you@example.com` on a
  Linux server. See [INSTALL.md, section 2](INSTALL.md#2-reach-noetrel-securely-https).

("My home network" works on your home Wi-Fi without HTTPS, but sign-in travels as plain text,
notifications won't work, and it doesn't work away from home.)

## Step 1: get Noetrel on the phone

- **The web app (works now, iPhone and Android):** open your Noetrel address in the phone's browser
  (Safari on iPhone, Chrome on Android). Then *Share → Add to Home Screen* (iPhone) or *menu → Add
  to Home screen / Install app* (Android). It opens like an app. (An iPhone icon added before 2.7.1
  leaves an empty strip at the bottom: remove it and add it again.)
- **The Noetrel app:** for Android it's on [Google Play](https://play.google.com/store/apps/details?id=com.backstagecoding.sara); the iPhone app is coming to the
  App Store as soon as Apple approves it (until then, use the web app on iPhone). The app adds a
  home-screen widget, notifications from the app itself, and calls from her. The Android app can
  also be built from source ([android/README.md](../android/README.md)).

## Step 2: sign in without typing the token

1. On your computer, signed in to Noetrel, open **Settings → Connections → Phone and notifications**
   (the **Connect the Noetrel phone app** card at the top) or **Settings → Connections → Devices and
   sign-in → Add a phone or computer**. Ctrl K → *Connect the Noetrel phone app* gets you there too.
2. Press **Show the code to scan**. A QR code and a short code appear (they last 10 minutes and
   work once).
3. On the phone, point the camera at the QR code and tap the link. The link is
   `https://backstagecoding.com/sara/pair#s=<server address>&c=<code>`: on Android it opens the Noetrel
   app, which asks once and then signs in by itself. (Without the app, that page links to Google
   Play.) You can also type the address and the short code in the app.
4. That's it: the phone is signed in and shows up in the list on Devices and sign-in, where you
   can sign it out any time.

**The QR only holds an address the phone can really open** (3.3.0). Noetrel picks it itself: the server's
Tailscale address when Tailscale is on, the https address set by the installer or by you, the
address your browser uses when it isn't this computer's own, or this computer's home-network
address when Noetrel listens there. It never puts `127.0.0.1` or `localhost` in it: that is the
computer itself, which a phone can't open. When there is no such address yet, the card says
**"Your phone can't reach this computer yet"** with **Set up access**, which opens
[Use Sara away from home](AWAY_FROM_HOME.md).

(You can also sign in on the phone with the owner token, but the long token is easy to mistype.)

## Step 3: notifications

1. In Noetrel on the phone, open **Settings → Connections → Phone and notifications** and turn
   notifications on. Allow them when the phone asks.
2. On iPhone, notifications only work from the Home Screen web app (iOS 16.4 or newer), not from
   a Safari tab.
3. To hide message text on the lock screen, use the phone's own settings (iPhone: Settings →
   Notifications → Sara → Show Previews → When Unlocked).

## Several Noetrel servers (Phase 68)

The Noetrel app keeps more than one server, each signed in: scan the QR code of another server's
*Add a phone or computer* and choose **Add** (or **⇄** at the top → **Add a server**). Switch from
**⇄**; notifications come from all of them and tapping one opens the right server. Removing one
signs the phone out of that server only. [SERVERS.md](SERVERS.md)

## Optional

- **Place reminders** ("remind me when I get to the store"): save places in *Planner → Reminders
  → Places*, then switch on *Place reminders* in *Settings → Connections → Phone and
  notifications* on your phone and allow location "all the time". The phone only tells your server
  "arrived at" or "left" a saved place, never your live location.
- **Voice:** the microphone button and live calls work on the phone too (Settings → Sara → Voice).
- **Video calls** (🎥): her moving picture full screen while you talk, and your camera if you turn it
  on (off by default; the phone asks for the camera the first time). A video call runs inside the
  app, so keep it open; voice calls keep going with the screen off. [VIDEO_CALLS.md](VIDEO_CALLS.md)

## Without a connection

With no signal (or while the server restarts), the app shows the recent chats and notes it kept,
read-only, and keeps what you write as *Waiting to send* bubbles (edit or delete them) until it can
send them, once each. On by default in the phone app; in a phone browser turn on *Keep a copy on this
device for offline* in Settings → Connections → Devices and sign-in (an installed web app has it on).
Needs an https address (Tailscale or your own domain). See [OFFLINE.md](OFFLINE.md).

## Sara as your phone's assistant (Android, 2.1)

Phone settings → **Apps → Default apps → Digital assistant app → Default digital assistant app →
Sara**. Then a long press on the home button (or the assistant gesture or key) opens her ready to
listen (with voice set up) or with the cursor in the message box. "Hey Google" can't be replaced by
another app, so it opens by press or gesture, not by voice. [VOICE_ASSISTANTS.md](VOICE_ASSISTANTS.md)

## iPhone without the App Store (R4)

The iPhone app isn't in the App Store. Add Noetrel to the Home Screen from Safari for notifications and
the badge, and use Apple Shortcuts for the share sheet, Siri and a widget: Settings → Connections →
**iPhone Shortcuts**. [IPHONE.md](IPHONE.md)

## Wear OS watch (D2)

A tile with today's reminders, what waits on you and Talk. Pair it with the code the watch shows:
Settings → Connections → Phone and notifications → **Wear OS watch**. [WEAR.md](WEAR.md)

## Siri on iPhone (2.1)

Say **"Ask Sara"** (or use the *Ask Sara* action in Shortcuts), say your message, and Siri speaks her
reply. It uses the server the app is on now. It comes with the next iPhone app update.
[VOICE_ASSISTANTS.md](VOICE_ASSISTANTS.md)

## When something doesn't work

- **The address doesn't open on the phone:** with Tailscale, the Tailscale app must be on and
  signed in to the same account as the server. Check `sudo noetrel access` on the server for the
  address.
- **The QR code says it expired:** codes last 10 minutes. Press *Add a phone or computer* again.
- **No notifications:** check that notifications are allowed for Sara (or the browser) in the
  phone's settings, and on iPhone that you opened Noetrel from the Home Screen.

More: [INSTALL.md](INSTALL.md), [FAQ.md](FAQ.md).

## Share, quick actions, widget and car mode (N5b)

- **Share to Sara:** in any app, *Share → Sara*. Photos, PDFs, Office files, tables and links go to her
  Library, and a new chat opens with a ready message such as "Here's a photo of a receipt. Please
  add it as an expense." Check it and press Send. On Android this works from the Noetrel app and from
  the installed web app (Chrome: *Install app* first). On iPhone the web app can't receive shares
  (Apple doesn't support share targets); use the Noetrel iPhone app when it is out. Files she can't read
  are left out. Up to 10 files at a time.
- **Buttons on notifications:** *Approve* / *Decline* on a plain approval, *Snooze 1 h* on a reminder,
  *Reply* on her messages (you type in the notification where the phone supports it; otherwise it
  opens the chat), *Accept* on an inbox card, and *Approve* / *Decline* on an automation that waits
  for your OK. Each notification carries its own one-time key: it works once, only for that item and
  only for that person, and runs out after 15 minutes (approvals) or 2 hours (the rest). The
  notification itself needs no sign-in cookie.
  **Approvals for computer use happen on the computer itself, never from the phone.** Cards for her
  hands on a PC or her browser, and cards with a choice to make (goes against a decision, sandbox,
  install check, spending), show no Approve button; open Noetrel for those.
- **Home-screen widget (Android app):** her face and mood, her last message, the next reminder, how
  many watches are on, and **Talk** (opens the app listening). It refreshes every 30 minutes and when
  the app checks for messages.
- **Car mode:** + → **Car mode**, or say or type "car mode" ("car mode off" to leave). One big
  **Talk** button; her answers are spoken and kept to two short sentences; no screens of text; she
  doesn't offer computer use or long tasks while you drive. Ask "read my messages" to hear her newest
  reminders and notes. It turns off by itself after 2 hours without use, and her voice setting goes
  back to what it was. Her voice must be set up (Settings → Sara → Voice).
  Errands work hands-free too: start one by voice, say "approve" or "no" to her card (computer-use
  cards wait for the computer), and ask how your errands are going ([PHONE_CALLS.md](PHONE_CALLS.md)).

## Lend Sara your phone

Sara can ask your phone for one picture, your location or a screen picture, approved on the phone
each time. See [PHONE_HELPER.md](PHONE_HELPER.md).

## Runs and approvals (T212 P7)

Sidebar → **Runs and approvals** works on the phone too (the web page, signed in, or the phone apps):

- **Waiting for you**: every approval card that waits, in every chat. A plain card has **Approve** and
  **Decline**. A card with a choice to make, computer use, spending or a sandbox question says
  "Answer this one in the chat on your computer" (the same rule as the notification buttons).
- **Builds**: the jobs (with their last lines), the overnight runs and the GPU jobs.
- **Overnight** and **Morning report**: see [OVERNIGHT.md](OVERNIGHT.md).

The page refreshes every 15 seconds while it is open.

## Approve from ntfy

With ntfy on (Settings → Connections → Phone and notifications) and this server's public address set (`SARA_PUBLIC_URL`,
https, or http on a home or LAN address; never loopback):

- tapping a note opens its chat (or Runs and approvals);
- a plain approval card gets **Approve** and **Decline** buttons that send its one-time token to
  `/api/phone/act` (the same token as the app's notification buttons), and an **Open** button.

The Approve and Decline buttons are only sent to an ntfy server at home or a topic with an access
token: on the public ntfy.sh without a token the topic name is the only lock, so there you get the
link only and approve in the app. Code: `src/ntfy.ts` (`ntfyActions`), `src/routes/platform-plus.ts`
(`/api/phone-hub`), `web/runhub.js`; tests in `test/t212k-phone.test.ts`.
