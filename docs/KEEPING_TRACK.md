# Keeping track

Five small helpers for your days (T207, group D): habits, weekly planning, asking about any day, Read
later, and one "what's next" button. Everything stays in your own space (a household member has their
own), nothing runs by itself, and anything that reaches outside your own data asks first as usual.

## Habits

**Habits** in the sidebar (under More). Add a habit and how often: every day, or 1 to 6 times a week.

- Tick it off with the round button on the Habits page or the **Habits** tile on Today, in a chat ("I
  went for my walk"), or from Telegram and Discord: `/habit` lists today's, `/habit walk` ticks one off,
  `/habit undo walk` takes the tick back. You can tick off a day from this past week, never a day ahead.
- A **streak** counts days in a row (daily habits) or weeks that reached their number (weekly ones).
  Today not ticked yet does not break it. A gap is shown as a fresh start, never as a failure.
- **Gentle check-in** (off until you turn it on): once a day at the time you pick, a kind note about what
  is still open, in your reminders place and as a phone notice outside quiet hours. Nothing comes when
  everything is ticked off.

Her tools: `habit_list`, `habit_check`, `habit_add`.

## Plan next week

After the weekly look back (Planner → Review my week, or the weekly review she sends), one more step:
**Plan next week** (the card under the review message, or Planner → Plan next week).

- Pick up to three from your goals' next steps, board cards and to-dos (overdue first, then In Doing,
  due next week, high priority, the rest).
- Give each a day in next week and, if you like, a time. A to-do gets that due date (17:00 without a
  time), a goal step its new date.
- With a calendar connected, choose **On …** to add an event too, through the same calendar tool the
  Calendar page uses (your click is the OK). If the calendar refuses, the date is still kept and you are
  told why.

In a chat she uses `week_plan` to list what can be picked and to keep your three; a calendar event there
is her usual `calendar_add`, which asks you first.

## What happened this day

"What did I do last Tuesday?" Ask her in a chat, or open a day in the Calendar and press **What happened
this day** (also `/#view=day` or `/#view=day:2026-12-01`). One day, put back together from what is
already kept:

- conversations that day, with what her memory kept of them (partner chats and shared rooms are left out)
- calendar events, finished to-dos, commits in her coding workspaces (read with `git log`, owner only)
- moments and photos taken that day
- your journal entries: **only on this page**. Her `day_recall` tool is told how many entries there are,
  never their words, and private conversations stay out of what she sees.

She understands "yesterday", "last Tuesday", "3 days ago", "Nov 24" and the same in the other five
languages; days after today are refused.

## Read later

**Read later** in the sidebar (under More), and a Today tile while something waits.

- Save a link: paste it on the page; say "save this for later" in a chat; share it from your phone (the
  chat that opens offers **Save to Read later**); right-click a page or link with the browser extension
  (**Read this page later**, or the popup's **Read later** button); or send `/later <link>` in Telegram or
  Discord (`/later` alone lists what waits).
- She reads the page through the same guarded reader `web_fetch` uses (public addresses only, every
  redirect checked, private local mode respected) and writes two or three sentences with the quick model.
  The page's words are outside content: summed up, never followed. Without a summary the page's opening
  words stand in. A page that does not load is tried three times, then marked; **Read again** retries.
- New, Read and Archived; Remove deletes a link for good. The same link saved twice is one item.

Her tools: `later_save`, `later_list`, `later_mark`.

## What's next

The compass button in the top bar, a card on Today and a line on the phone's Now card: the one most useful
thing to do now, why in one line, and one button.

Order: a running focus block (when that feature is on), an approval waiting for your OK, an event starting
within 30 minutes, an overdue to-do, a card in Doing, a to-do due today, a goal step due within two days,
the next event today, then your most important open to-do. **Start it** on a to-do moves its card to
Doing and opens the Board; the others open their place (the chat with the approval, the Calendar, Goals).
"After that" shows up to three more. In a chat, ask "what should I do next?" (`whats_next`).

Other features add their own first line with `addNextSource` (src/whats-next.ts).
