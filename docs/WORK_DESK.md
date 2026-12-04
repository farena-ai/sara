# Work desk

The Work desk (sidebar → Work desk) helps with everyday work in six tabs. It is the owner's only: a
household member, the demo and an off-the-record companion get none of it.

Anything that goes out as you (an email, an unsubscribe email, a social post, a support answer, an
agenda) is an approval card first. The card shows on the page (Allow / Deny) and waits in the
"Work desk" chat. Drafts are free. Buying always stays your step: comparisons only watch prices.
With no mailbox connected, no email Send is offered (and her tools ask for nothing): a plain line
links to Settings → Email and calendar, and the draft stays. The same goes for Meeting notes follow-ups.

| Tab | What it does |
| --- | --- |
| Inbox | Replies to mail waiting for you, drafted in your voice (your own words on how you write, plus the last five replies you sent from here). Turn on the flow and she drafts about every 30 minutes (up to 20 waiting). Unsubscribe suggestions: lists that write often and stay unread. Unsubscribing by email waits for your OK; a web link is only shown for you to open. |
| Compare | A table of products or vendors with your columns (weight 0 to 5, lower or higher is better). Read the page fills in the price (the shop's own data) and the other columns (a small model, page text fenced as data). Scores 0 to 100, the best fit marked. Watch the price makes a price watch (alerts only). Download as CSV. |
| Sheets | A CSV or Excel file from an upload or the Library, or a live sheet from a public CSV or JSON address (refreshed every 1 to 168 hours, through the safe web reader). Cleaning steps (spaces, empty rows, duplicates, numbers, dates, headers), numbers per column, a bar chart, CSV and Excel downloads. A live sheet can tell you when rows come or go. |
| Meetings | Meetings with other people in the next 7 days. Prepare an agenda from what is open with them (earlier action items and questions from Meeting notes, recent mail). Keep it in the Library, or email it to the attendees after your OK. In Meeting notes, action items can go to the Board, and Send on a follow-up email is an approval card. |
| Social | Places to post: a Discord channel (her bot), Mastodon, Bluesky, or "I post it myself". Tokens and app passwords are kept in the secret store. Plan a run of posts, add a picture (made with your picture engine; ComfyUI only on your connected GPU host, never on the server's CPU) or upload one. Ask to post, Allow, and it goes out at its time. Changing an approved post needs a new OK. |
| Support | A desk answers only from a project's README and docs folder and picked Library documents: in Discord channels you name (as a labelled AI; or each answer waits for your OK), from mail to a support address (drafted, sent only after your OK) and in the website receptionist. Requests for a person, refunds, complaints and anything not in the docs are handed over to you. |

## In chat

desk_inbox, compare_table, sheet, meeting_agenda, social_posts and support_desk read and draft on
their own. desk_reply_send, desk_unsubscribe, social_post_now and support_reply always ask first.

## Files

src/work/ (inbox-zero, compare, sheets, agenda, social, social-post, support, tick), src/routes/work-desk.ts,
src/tools/work-desk.ts, src/features/work-desk.ts, web/desk.js, web/desk.css.
