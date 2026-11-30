# Watch a file

*Planner → Routines → Watch a file.* Sara reads the new lines of one file and tells you when a line
has a word you picked. She only reads. She never restarts, edits, deletes or fixes anything by
herself. If you want her to do something about an alert, ask her in the chat like any other
request, with your normal approvals.

You can also just ask her in a chat: *"tell me when the build log says ERROR"*, *"tell me when a
new file lands in Downloads/invoices"*, *"what am I watching?"*, *"stop watching the build log"*.
She makes, lists, stops and removes the same watches you see here (her `file_watch` tool), inside
the same limits below, and the alert cards go to the chat you asked in.

## Turning one on

1. **What to watch:** *New lines in a file* (a log), or *New files in a folder* (only the names of
   files that land there after you turn it on; files still being downloaded, like `.crdownload` or
   `.part`, count once they are complete).
2. **Where:** one of your workspaces, *Sara's own log* (offered only when `SARA_LOG_FILE` is set),
   or, for new files, a folder the app on your computer lets her list (*Files* on there:
   Desktop, Documents, Downloads and any folder you added under *Which folders*).
3. **File or folder:** the path inside it, for example `logs/app.log` or `invoices`.
4. **Words to look for:** up to 5, each 2 to 80 characters, for example `ERROR` or `disk full`.
   For a folder they are optional and match file names. They are plain text (`a.b*` matches
   exactly `a.b*`) unless *The words are patterns* is on: then they are simple regular expressions
   like `ERROR|FATAL` or `invoice-[0-9]+`. A pattern that nests repeats, like `(a+)+`, is refused,
   and one that still takes longer than a tenth of a second on a check pauses the watch with one
   notice. *Ignore upper and lower case* is optional.
5. **How often:** every 5 minutes to once a day (15 minutes by default). A file or folder on this
   server is also checked a moment after it changes (at most once every 10 seconds per watch, so a
   busy log never turns into a storm of reads); the regular check is the fallback where change
   events don't arrive, like some network drives. A folder on your computer is listed over its
   connection, every 15 minutes at the least (30 by default), only while that computer is on. *Check now* checks
   straight away (at most once every 10 seconds) and shows any earlier matching lines in the last
   256 KB as a preview.
6. **Alert cards go to:** which of your own chats gets the card. By default it is your most
   recent chat. Only your own chats are offered (never a guest's chat or a group room).
7. **Also send to Telegram / Discord** (off by default): shown only for a bridge that is linked
   to you. On, each alert also goes to your own Telegram chat with her or your Discord direct
   messages, never a group, a server channel or anyone else.

Both can be changed later under *Where alerts go* on the watch.

Only lines added **after** you turn it on count, so you don't get a flood of old ones.

## What you get

- A card in the chat (*Watch: app.log*) quoting the line, cut to 300 characters, with secrets
  scrubbed. It also sends a notification. *Ask about this* puts your own question about that
  line in the message box. If your chat model may run in the cloud, you are asked first.
- With *Also send to* on, the same alert (the same cut, scrubbed line and *+N more*) goes to your
  Telegram or Discord too. It is part of the same alert, so the limits below count it once.
- At most one alert per watch every 10 minutes and 12 a day across all watches. During quiet
  hours, and between alerts, new lines are held and arrive later as one alert (*+3 more*).
- When the same line comes back within 6 hours (numbers, times and paths aside), it counts up
  (*seen 14× since 09:12*) instead of sending another alert.
- If the log is rotated or truncated, the new file is read from the start. If more than 256 KB
  arrived at once, only the newest 256 KB are read and the watch says the rest was skipped.

## Limits

5 watches on and 10 in total. A watch ends after 30 days unless you turn it on again (*Turn on*
renews it). After Sara restarts, every watch is paused until you turn it on again. If the file is
missing or can't be read for 3 checks in a row, the watch pauses and tells you once. Alerts are
kept for 14 days, up to 200 per watch.

*Stop* ends checks immediately and keeps the alerts. *Stop and forget* deletes the watch and its
alerts.

## What can't be watched

Anything outside your workspaces (other than Sara's own log and the folders the app on your
computer already lets her list), links and files inside linked folders, devices, and files that
hold keys or Sara's own data (`.env*`, `id_*`, `*.pem`, `.secrets/`, `.ssh/`, `store.db`, the
vault). Each check makes sure of this again, so a file that is swapped for a link is refused. A
folder watch sees only plain files directly in that folder (not subfolders, hidden or key-like
names), at most 2,000 of them (200 on your computer). On your computer only folders can be
watched, by name; the lines of a file there are not read. System journals are not supported.

## Who and privacy

Only you, the owner. Household members, the demo, guests and other apps (the `/v1` and MCP keys)
can't see or change watches. She makes one only when you ask in your own chat, inside the limits
above. Checking uses no model and costs nothing. Matched lines stay on your server: the chat card is
an app note that the model never reads. A line reaches a model only when you ask about it, and
only that line. With *Nothing leaves this computer* on, only local models see it.
