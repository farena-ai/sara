# Project feedback by email

Once she has her own email address (Settings → Connections → Email, the Email add-on), every project's
feedback inbox can also take email. People write to the project's own address and their mail lands in
the same inbox as the feedback form: who sent it, the subject and text, and any attachments as files.

## Where it is

A project's page → **Feedback** card → **Feedback by email**.

- **Before she has an address**, the card shows one calm line, "Feedback by email starts when she has
  her own email address", with **Set up her email**, which opens Settings → Connections → Email.
- **If the Email add-on is older** than 1.1.0, the line says it needs the newer add-on, with **Update it**.
- **Once she has an address** it turns on by itself for every live project. The card then shows:
  - the address people write to, with **Copy**;
  - the subject tag, when her mail provider has no plus addresses;
  - how many mails came in today, out of 30;
  - **Send a short thank-you** (off by default);
  - **New address**, which gives the project a new address and stops the old one at once (for example
    after spam);
  - an on/off switch for this project.

## The address

Each project gets a random six-letter tag (not its number). With Gmail or Fastmail people write to
`her+p<tag>@her-domain` (for example `sara+pk3m9qa@example.com`). With other providers they write to her
own address with `[p:<tag>]` in the subject. Both ways always work. The tag is taken out of the subject
when the mail is filed.

The project's shared page (Share a page) shows the address with a mail link while feedback by email is
on, and hides it when it is off.

## What happens to a mail

1. The Email add-on reads only the headers first and asks her: is this the exact address or tag of a
   live project with feedback by email on, and is that project still under today's limits? If not, the
   mail is skipped and counted in the add-on's skipped mails; its body is never downloaded.
2. If yes, the body and up to five attachments are fetched and handed to her. The mail becomes a
   feedback item (source "email") with the sender's address and name as the contact. When the sender's
   mail provider did not confirm the address (DMARC/DKIM), the contact says "sender not checked".
3. It is sorted like a form report (bug, request, question, praise; urgency; what in the brief it
   touches; a likely repeat) and shows in the inbox. Nothing goes on the board unless you press
   **Make it a to-do**, or turned on **Put new reports on the board right away**.
4. Attachments are kept in her data folder under `project-feedback/<project>/<item>/` and are only
   offered as downloads, never shown inside the app. Up to 10 MB each and 20 MB per mail.

A feedback mail never starts a chat with her and never reaches a model as an instruction. Its text is
someone else's words: she reads it as data.

## Limits and safety

- Only the exact plus address of her own mailbox, or her own address with the exact tag. Anything
  else is not feedback.
- At most 30 feedback mails per project per day, and 5 per sender per project per day. More is skipped
  (the add-on counts it as rate-limited).
- The same mail twice (the same Message-ID) is filed once.
- No answers by default. With **Send a short thank-you** on, one line goes back ("Thank you. Your
  feedback on <project> arrived and will be read."), in the app's language, and only to senders whose
  provider confirmed their address. It goes through her normal outbox with the anti-loop headers.
- Archived and done projects take no mail.

## In chat

Her `project_feedback` tool: "what is the feedback address of the garden site?" (`email`), "turn off
feedback by email for it" (`email_off`), "turn it back on" (`email_on`). The thank-you and a new address
are buttons only.

## For developers

- Logic: `src/project-feedback-mail.ts` (schema `project-feedback-mail`: the per-project tag, on/off,
  thank-you and today's count, plus the attachments table). Items go through `addFeedback` in
  `src/project-feedback.ts` with source `email`.
- The add-on side: `plugins/email/rules.mjs` `feedbackTo()` (the header match), `plugins/email/main.mjs`
  `feedback()`, `plugins/email/sara-plugin.mjs` `sara.feedbackMail()`. The plugin op is `feedback.mail`
  in `src/plugins/manager.ts`: `phase: 'check'` on headers alone, then `phase: 'add'` with the files sent
  first as `bridge.file` chunks. Only a plugin with the `email` bridge may call it.
- Owner routes in `src/routes/project-ease.ts`: `PUT …/feedback/mail {on, ack}`,
  `POST …/feedback/mail/new`, `GET …/feedback/:item/files/:file` (always `application/octet-stream`,
  `attachment`). The share page in `src/project-share.ts` and `src/routes/project-public.ts`.
- Web: `mailPart()` in `web/project-ease.js`. It opens Settings with the `sara:open-settings` event
  (`detail` is the page id).
- Tests: `test/t209b-feedback-mail.test.ts`, `test/t209b-email-plugin.test.ts` (the real add-on
  against the stand-in mail server).
