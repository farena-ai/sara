# Other browsers: Firefox and Safari (E6, T104, 2026-11-30)

Sara's web app had only been checked in Chromium. This pass walked the same places in Firefox and in
Safari's engine, at computer width (1440 x 900) and phone width (390 x 844), light and dark.

## How it was run

- **Test Sara**: a local instance from this branch (temp data folder, port 7989, loopback only) with a
  scripted OpenAI-compatible model that streams a fixed Markdown reply (list, bold, code block, table).
  No real model, no outside network (a fetch guard refused everything but loopback and Ollama's port was
  refused too).
- **Firefox 161.0** (Windows, headless) through geckodriver 0.37.1 from the mozilla/geckodriver release,
  a fresh temporary profile per run, the installed Firefox untouched. Real keyboard and mouse input
  through WebDriver; every console and script error from page start through WebDriver BiDi.
  Firefox keeps a window at least 500 px wide, so the phone runs zoom the page until it lays out at
  390 CSS px (device pixel ratio 1.30); media queries and layout see 390 px.
- **Safari 27.2 (macOS 27.2)**: `safaridriver` refuses a session until "Allow remote automation" is on
  in Safari's Developer settings (`sudo safaridriver --enable`), which is an owner step and was not
  changed. Instead Safari's own engine (WebKit 22625.2.8.11.9, the WKWebView that ships with
  macOS 27.2) was driven on the Mac by a small Swift program started over SSH, reaching the test Sara
  through a reverse tunnel. Input there is page events (clicks, input and key events, a DataTransfer
  for the file picker), not native typing. A process started over SSH has no window server, so the page
  counts as hidden and gets no animation frames; the driver stands timers in for them so streaming
  draws as in a front tab. The Mac copy was removed afterwards.

Checked in each: sign-in page and signing in with the owner token; chat (send with Enter, her reply
streaming in part by part, Markdown drawn, Shift+Enter for new lines, the message box growing with its
text, a picture and a Markdown file attached through the file picker, sent and shown in the chat);
the sidebar and the phone's bottom bar; Today; Planner (a to-do and a reminder); Calendar; Library;
Settings (opened with Ctrl+, and three pages reached through its search); the document viewer (the
file's chip in the chat); Read together (Library → heater.md → Read together, selecting text offers
Share this passage); dark and light. Every screen was also probed for anything wider than the window.

## Results

| | Firefox 161 | Safari 27.2 engine |
|---|---|---|
| Sign-in (1440, 390) | ok | ok |
| Chat: send, stream, Markdown, Shift+Enter, box grows | ok | ok |
| Attachments (picture + file) | ok | ok |
| Today, Planner, Calendar, Library (1440, 390) | ok | ok |
| Settings, three pages through search, 1440 | ok | ok |
| Settings search at 390 | **broken, fixed** | **broken, fixed** |
| Settings search with many matches (list of pages) | **squeezed, fixed** | **squeezed, fixed** |
| Document viewer (beside the chat at 1440, sheet at 390) | ok | ok |
| Read together (beside / sheet, Share this passage) | ok | ok |
| Dark and light | ok | ok |
| Wider than the window, any screen | none | none |
| Console or script errors | none | none |

Final runs, after the fixes: Firefox 67 checks passed, none failed; WebKit 65 passed. WebKit had two
misses that are the harness, not Sara: one "signed in" check timed out while every later step ran signed
in, and one unhandled "Load failed" fetch rejection while the script reloaded the page under a running
request (Safari reports a request cut off by a reload that way; it was not seen with the page left alone).

## Fixed

**Settings search on a phone stopped after one letter** (every browser, not only these two: the same
CSS applies in Chromium). At 720 px or less, Settings shows either its list or a page. Typing in the
search box (which sits at the top of the list) shows the results as a page, so the list, and the search
box with it, were hidden after the first letter; the focus fell back to the page and the rest of the
word went nowhere. Seen in Firefox (WebDriver: "not reachable by keyboard" after the first letter) and
in WebKit (the box hidden after "p"). The check script in the repo fills the whole word at once, which
is why it never showed. Fix: three rules in the phone block of `web/style.css`: while search results
are on screen the search box stays above them and the page list stays hidden (`:has()`, in Firefox
121+, Safari 15.4+, Chrome 105+). Checked after the fix in both, letter by letter.

**A Settings search with many matches squeezed its list of pages** (every browser). The results card
was `overflow: hidden`, which makes it a scroll box; in the results grid a scroll box may shrink to
nothing, so with many single-setting matches ("models": 8 settings, 45 pages) the pages got the
leftover height: 69 px in Firefox and 154 px in WebKit at 1440, 0 to 2 px on a phone. Fix: one rule in
`web/style.css`, `overflow: clip` (still clipped to the rounded corners, not a scroll box). After it the
card is as tall as its 45 pages in both.

## Seen, not browser-specific, left as they are

- Settings search results: with only a few matches the "Settings" and "Pages" blocks are stretched to
  fill the height, leaving a gap above the page cards.
- On a phone, clearing the Settings search box opens the last Settings page instead of going back to
  the list.
- Read together shows a Markdown document's heading marks ("## Setup") in its text.

## Screenshots

In `docs/results/t104/`: `firefox-*.png` and `safari-*.png` (WebKit), named after the screen and width
(`firefox-settings-search-phone.png` is the fixed phone search with "models").

## Not done

- Safari itself through safaridriver (owner: Safari → Settings → Developer → Allow remote automation,
  or `sudo safaridriver --enable` on the Mac), and native typing and clicks in Safari.
- A real iPhone (Safari on iOS) and Firefox on Android; voice, passkeys and notifications.
