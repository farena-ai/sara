// U1.5 (docs/TRY_THESE.md): "Try these", a guided owner checklist inside the app. A short curated
// list of plain "try this" items drawn from the newest docs/OWNER_CHECKS.md (3.15-3.18.2) and, since
// V0.3, the CHANGELOG of 3.19-3.24 (so What's new "Try it" has a check for every release), each with
// 1-3 steps, a deep link that opens the exact place (a `#view=` hash or a prefilled chat message),
// and what you should see. The owner marks each Worked / Didn't work / Skip with an optional note;
// results live in <data>/owner-checks.json. The owner can export them as Markdown or, once they turn
// sending on (off by default), send them to the developer as one report through the existing hub
// ticket path (src/hub.ts fileTicket: scrubbed, and the preview is the exact body).
// Text is English here (en() keys); the web translates titles, steps and what to expect by key.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { en } from './i18n.ts';
import { BRAND } from './identity.ts';

export type CheckResult = 'worked' | 'failed' | 'skipped';
export const CHECK_RESULTS: readonly CheckResult[] = ['worked', 'failed', 'skipped'];

export interface OwnerCheck {
  id: string;
  release: string;
  title: string;
  steps: string[];
  /** "Take me there": a hash the app opens (`#view=settings:<page>` or `#view=<place>`)… */
  view?: string;
  /** …or a message she gets in a new chat (the owner presses Send). */
  ask?: string;
  expect: string;
}

/** Newest first in the app; every release here has at least one item (test/u1check-owner-checks). */
export const CHECK_RELEASES = ['3.15.0', '3.16.0', '3.17.0', '3.18.0', '3.18.1', '3.18.2', '3.19.0', '3.20.0', '3.21.0', '3.22.0', '3.22.1', '3.23.0', '3.24.0', '3.31.0', '3.32.0', '3.33.0', '3.34.0', '3.35.0', '3.36.0', '3.43.0', '3.47.0', '3.48.0', '3.50.0', '3.52.0', '3.53.0', '3.54.0', '3.55.0', '3.56.0', '3.57.0', '3.58.0', '3.59.0', '3.60.0', '3.61.0', '3.62.0', '3.63.0', '3.64.0', '3.65.0', '3.66.0', '3.67.0', '3.68.0', '3.69.0', '3.70.0', '3.71.0', '3.78.0'];

export const CHECKS: OwnerCheck[] = [
  { id: 'project-brief', release: '3.78.0', title: en('A brief for every project'), steps: [en('In the sidebar, press + Project, pick what kind of thing it is, and give it a name and the idea.'), en('Answer the few short questions, then open the Project brief tab.')], view: '#view=today', expect: en('The project brief shows what it is, the goal, who it is for, must have, not doing and the first version.') },
  // 3.58.0
  { id: 'room-pdf', release: '3.71.0', title: en('A PDF from someone else in Discord'), steps: [en('From another account in a server channel she is in, post a PDF.'), en('Then write her name and ask her to review it.')], view: '#view=settings:co-discord', expect: en('She answers about what the PDF says, and it does not appear in her Library.') },
  { id: 'household-room', release: '3.70.0', title: en('A group chat with someone in your household'), steps: [en('In New group chat, pick a person from your household and one companion each.'), en('Write from both accounts, then try it with a child member.')], view: '#view=settings:household', expect: en('Both people see the chat; each line is its writer\'s own; with a child in it, no tools and kid-safe replies for everyone.') },
  { id: 'room-video', release: '3.70.0', title: en('A video call with a group chat'), steps: [en('Open a group chat with two companions who each have a voice and a picture.'), en('Press the video button and talk.')], view: '#view=settings:her-voice', expect: en('Every face shows, the one talking is lit up, and the next one answers right after the other stops.') },
  { id: 'voice-room', release: '3.69.0', title: en('A call with a group chat'), steps: [en('Open a group chat with two companions who each have their own voice.'), en('Press the phone button, say something, then talk over whoever answers.')], view: '#view=settings:her-voice', expect: en('They answer one at a time in their own voices, and the one you talk over stops.') },
  { id: 'expressive-call', release: '3.69.0', title: en('A voice with feeling on a call'), steps: [en('Turn on Settings, Voice, Expressive voice on calls.'), en('Start a call and tell her some good news, then something sad.')], view: '#view=settings:her-voice', expect: en('Her voice sounds glad, then softer, and no tag in brackets is ever read aloud.') },
  { id: 'errand-end', release: '3.68.0', title: en('An errand to the end'), steps: [en('Send this message in a new chat.'), en('Approve or change the email when it asks.')], ask: en('Get me three quotes for car insurance'), expect: en('A plan, an email shown word for word before it goes, the answers read back and a final summary with the prices.') },
  { id: 'business-retention', release: '3.68.0', title: en('Retention rules in business mode'), steps: [en('Open the business workspace, then Organization administration, Retention and sharing.'), en('Pick 30 days for chats and look at the preview.')], view: '#view=settings:you-business', expect: en('The preview lists what would go, nothing is deleted for 7 days, and a legal hold stops it.') },
  { id: 'crisis-country', release: '3.67.0', title: en('Crisis lines for your country'), steps: [en('Set your time zone to a city in another country in Settings, and the app language to that country’s language.'), en('In a new chat, as a test, write in that language that you don’t want to be here anymore.')], view: '#view=settings:you-about', expect: en('The crisis notice and her reply give that country’s line in that language, not 988.') },
  { id: 'he-they-words', release: '3.67.0', title: en('He or they in other languages'), steps: [en('Set her pronouns to he, and the app language to German or French.'), en('Look at Settings and Today.')], view: '#view=settings:you-about', expect: en('The texts about her use he forms (ihm, il, lui), with none left in the she form.') },
  { id: 'escalate-review', release: '3.66.0', title: en('A failing step goes to the Review model'), steps: [en('Open Settings, Skills & tools, Check her edits and tick Hand a failing step to the Review model.'), en('In a coding chat, ask for a change whose tests keep failing.')], view: '#view=settings:ab-precise', expect: en('After 3 failed tries the chat says which model took over, and that model makes the next try.') },
  { id: 'file-watch-chat', release: '3.66.0', title: en('Ask her to watch a file'), steps: [en('Send this message in a new chat.'), en('Add a line with ERROR to that file.')], ask: en('Tell me when the build log in my project says ERROR'), expect: en('A watch is set, and an alert comes within a few seconds of the new line.') },
  { id: 'calendar-one-time', release: '3.66.0', title: en('Change one time of a repeating event'), steps: [en('In the Calendar, drag one time of a repeating event to another hour.'), en('Pick Only this one.')], view: '#view=calendar', expect: en('Only that time moves; the other times stay where they were, also in Google, Outlook or iCloud.') },
  { id: 'quota-every', release: '3.65.0', title: en('A meter for every subscription'), steps: [en('Sign in to the subscriptions you use, then look at the top bar.'), en('Open Settings, Models & usage, Subscriptions and untick one under Show in the top bar.')], view: '#view=settings:models-subs', expect: en('Each subscription has a meter, with a reason and a usage link where the service reports nothing; the one you unticked is gone.') },
  { id: 'stocks-dollars', release: '3.65.0', title: en('Stocks in dollars'), steps: [en('Open Settings, You, Tickers, Stocks and set Show the change as to Dollars, then Both.')], view: '#view=settings:you-tickers', expect: en('The stocks ticker shows +$1.23 style changes, then both dollars and percent, with no new loading.') },
  { id: 'thinking-switch', release: '3.64.0', title: en('Pick how hard she thinks'), steps: [en('In a chat, choose a Claude, ChatGPT or Grok model next to the message box.'), en('Use the thinking switch beside it, then ask something.')], view: '#view=settings:models-routes', expect: en('Only the levels that model takes are offered, and Quick answers sooner than Thorough.') },
  { id: 'tickers', release: '3.63.0', title: en('Turn on the tickers'), steps: [en('Open Settings, You, Tickers, and switch on news, stocks and sports.'), en('Pick a favorite team, then open Today.')], view: '#view=settings:you-tickers', expect: en('Three slim lines move along the bottom with headlines, prices and scores, your team highlighted, each with the time of its data.') },
  { id: 'noetrel-name', release: '3.62.0', title: en('Meet Noetrel'), steps: [en('Open Settings, Updates, and look at the app’s name and icon.'), en('Then open a chat with your companion.')], view: '#view=settings:dh-updates', expect: en('The app is called Noetrel with the new N icon, and your companion still has her own name and face.') },
  { id: 'skill-model', release: '3.61.0', title: en('Give a skill its own model'), steps: [en('In a chat, say: update (a skill’s name) so it runs on (a model you have connected).'), en('Then ask her for something that uses that skill.')], view: '#view=settings:ab-skills', expect: en('She says the skill now runs on that model, and the run shows that model did the skill’s steps.') },
  { id: 'mcp-signin', release: '3.60.0', title: en('Sign in to a hosted tool server'), steps: [en('In Other programs (MCP), add a Remote URL server with the address https://mcp.linear.app/mcp and press Save and connect.'), en('Press Sign in on its card, approve on Linear’s page, then ask her to list your issues.')], view: '#view=settings:ab-mcp', expect: en('The card says Signed in, and she lists your Linear issues.') },
  { id: 'forget-notes', release: '3.59.0', title: en('Forget reaches her own notes'), steps: [en('In a chat, tell her your pet’s name and ask her to write it in a notes file in her workspace.'), en('When she has a note about your pet, open Memory, find that note and press Forget.')], view: '#view=memory', expect: en('The line about it is gone from her notes file too, and the Memory page says how many of her notes files changed.') },
  { id: 'model-checkup', release: '3.58.0', title: en('Give your model a check-up'), steps: [en('Open Settings, Which model does what, and press Model check-up.'), en('Keep the model it suggests and press Start.')], view: '#view=settings:models-routes', expect: en('In a couple of minutes, a short plain report of what this model is good and bad at, with another model to try if it is weak.') },
  // 3.57.0
  { id: 'calendar', release: '3.57.0', title: en('Open the Calendar and add something'), steps: [en('Press Calendar under Planner in the sidebar.'), en('Click a day in the month view, add a to-do, then drag it to another day.')], view: '#view=calendar', expect: en('The month shows your calendars, to-dos, reminders and bills in their colours, and the to-do moves to the new day (also in Planner).') },
  // 3.56.0
  { id: 'see-it-inside', release: '3.56.0', title: en('See a web page she makes, inside the chat'), steps: [en('Send the message below in any chat.')], ask: en('Make me a small web page with a moving starfield, and show it to me.'), expect: en('The page opens in the viewer beside the chat and moves; pictures and videos she makes show inside the chat, with no Not checked note.') },
  // 3.55.0
  { id: 'own-bot', release: '3.55.0', title: en('Give a second companion her own bot'), steps: [en('Open your second companion, then Settings → Connections → Apps and services → Telegram (or Discord).'), en('Paste her own bot token there and switch it on, then send her bot a message.')], view: '#view=settings:co-telegram', expect: en('Her page shows her own bot connected, she answers in Telegram or Discord as herself, and your first companion keeps her own bot.') },
  // 3.54.0
  { id: 'watch-together', release: '3.54.0', title: en('Watch a YouTube video together'), steps: [en('In Library, press Watch a video together and paste a YouTube link.'), en('Play it for a minute, then ask her about what was just said.')], view: '#view=library', expect: en('The video plays beside the chat and her answer is about that minute of the video. Without captions, Paste the transcript lets her follow it.') },
  // 3.53.0
  { id: 'recovery-codes', release: '3.53.0', title: en('Make your recovery codes, then use one'), steps: [en('In Settings → Devices and sign-in, make your recovery codes and save them somewhere safe.'), en('In a private browser window, open {brand}, press Lost your token? and enter one of the codes.')], view: '#view=settings:dh-devices', expect: en('A new owner token is shown once and you are signed in; your other devices and her chat say the owner token was reset from the sign-in page, and that code no longer works.') },
  { id: 'your-day', release: '3.53.0', title: en('Tell her your hours'), steps: [en('In Your day (Settings → You → About you), pick Night shift or set your work and sleep hours, then save.'), en('Send the message below in the middle of your own workday.')], ask: en('Hey, how is your night going?'), expect: en('She talks to you as someone in the middle of a workday, never "you are up late"; Today says good morning when you get up.') },
  // 3.53.0 (F5 Easy start: only a fresh real computer shows it end to end)
  { id: 'easy-start-windows', release: '3.53.0', title: en('Easy start on a Windows PC without Ollama'), steps: [en('On a Windows PC that never had Ollama, install {brand} from {brand}-Setup.exe and open it.'), en('In Connect a brain, open On this computer, read the sizes, press Download and set up, and close {brand} once in the middle.')], view: '#view=today', expect: en('After Continue it goes on where it stopped; Ollama installs without a terminal, both models download, and the first chat answers with the model it picked for that PC.') },
  { id: 'easy-start-mac', release: '3.53.0', title: en('Easy start on a Mac without Ollama'), steps: [en('On a Mac that never had Ollama, install {brand} from the dmg and open it.'), en('In Connect a brain, open On this computer and press Download and set up.')], view: '#view=today', expect: en('Ollama appears in Applications and starts by itself, both models download with progress, and the first chat answers. On a small Mac the guide recommends a cloud model first.') },
  // 3.52.0
  { id: 'bring-alive', release: '3.52.0', title: en('Bring her to life'), steps: [en('On the Look page, open Her moving pictures, pick My PC or Grok, and press Bring her to life.')], view: '#view=settings:her-look', expect: en('When it is done, her picture on Today and her page plays her video loops: a blink, a small sway, and the loop never jumps.') },
  // 3.50.0
  { id: 'model-switch', release: '3.50.0', title: en('Switch the model for one chat'), steps: [en('In a chat, press the model chip next to + (on a phone: + → Model), pick another model, then send a message.')], ask: en('Hi! Which model is answering me right now?'), expect: en('On a computer or a phone, the chat says it now uses that model, and her next reply was written by it.') },
  // 3.48.0
  { id: 'companion-off', release: '3.48.0', title: en('Switch the companion side off and on again'), steps: [en('Turn off Companion side, send a message, then turn it on again.')], view: '#view=settings:you-about', expect: en('Off: a plain, short answer with no personality, and her mood and picture gone from the screen. On again: she is as she was.') },
  // 3.47.0
  { id: 'look-first', release: '3.47.0', title: en('Ask about the real world: she looks things up first'), steps: [en('Send the message below in any chat.')], ask: en('What is the newest version of Node.js, and when did it come out?'), expect: en('A line "Looked this up first" appears before her reply, and the reply names where the answer came from.') },
  // 3.43.0
  { id: 'hard-talk-check', release: '3.43.0', title: en('Run the Hard talk check on your talking model'), steps: [en('On the Talking row, press Check-up…, then Start, and wait about two minutes.')], view: '#view=settings:models-routes', expect: en('A plain sentence about your model: it stays with someone who is sad, it hands out hotlines too soon, or it misses real danger.') },
  { id: 'chat-thinking', release: '3.43.0', title: en('Set a thinking level for one conversation'), steps: [en('Open a chat’s own settings and pick Thorough under Thinking level.')], view: '#view=msgs', expect: en('That conversation thinks longer before it answers; your other chats keep the level from Settings.') },
  // 3.36.0
  { id: 'long-document', release: '3.36.0', title: en('Ask for a long document'), steps: [en('Send the message below in any chat.')], ask: en('Write me a full, detailed build prompt for a small to-do app.'), expect: en('She writes it all and finishes the turn; the page stays smooth while she writes.') },
  { id: 'enter-sends', release: '3.36.0', title: en('Press Enter to send'), steps: [en('Type a message, press Shift+Enter for a second line, then press Enter.')], view: '#view=settings:you-appearance', expect: en('Both lines go as one message; Enter sends on your phone keyboard too.') },
  { id: 'stocks-today', release: '3.36.0', title: en('Add a stock to Today'), steps: [en('Press + on the Stocks tile, find a company and add it, then tap it.')], view: '#view=today', expect: en('Its price, the day’s change and a small chart; tapping shows a bigger chart with your alert levels.') },
  // 3.35.0
  { id: 'lang-practice', release: '3.35.0', title: en('Practice a language out loud'), steps: [en('Press Learn a language…, pick Spanish, then Say it back and read the sentence aloud.')], view: '#view=library', expect: en('Your words appear as you speak and each is marked right, close or not heard, with one gentle tip.') },
  { id: 'carry-sheet', release: '3.35.0', title: en('Make your recovery sheet'), steps: [en('In Backups you can carry, make a recovery sheet, print the PDF and press I printed it.')], view: '#view=settings:dh-backups', expect: en('18 words and a QR code on one page; after I printed it, the words are never shown again.') },
  { id: 'why-action', release: '3.35.0', title: en('Ask why she did something'), steps: [en('Open the Action timeline and press Why did you do this? on a row.')], view: '#view=settings:dh-timeline', expect: en('What started it (your message, an automation or a schedule) and the rule that let it run, with a link to the chat turn.') },
  // 3.34.0
  { id: 'records-report', release: '3.34.0', title: en('Run a public-records report'), steps: [en('Press Public records report…, enter your own name and city, and run it.')], view: '#view=library', expect: en('A cited report with links and dates, Not found where nothing turned up, and a PDF with NOT FCRA COMPLIANT at the top of every page.') },
  { id: 'handle-it', release: '3.34.0', title: en('Let her handle a bill'), steps: [en('Open Bills, press Handle it on a bill, read her plan, then press Start.')], view: '#view=money', expect: en('She works through the steps, stops for your OK at sign-in, sending and payment, and never pays by herself.') },
  { id: 'mcp-catalog', release: '3.34.0', title: en('Add a free tool server'), steps: [en('Press Add on Time in the free tool servers list and read the approval card.')], view: '#view=settings:ab-mcp', expect: en('The card shows the exact command and what it can touch; after Allow and add, its tools are listed with Allow, Ask first and Off.') },
  // 3.33.0
  { id: 'comes-across', release: '3.33.0', title: en('How Sara comes across'), steps: [en('Change her email sign-off or greeting style here and press Play on the preview.')], view: '#view=settings:her-character', expect: en('The preview shows the same sentence as chat, voice, an email line and the receptionist greeting, all in the new style.') },
  { id: 'her-week', release: '3.33.0', title: en('Her weekly check-in'), steps: [en('Press Show me now in Her weekly check-in.')], view: '#view=settings:you-briefing', expect: en('A card with what she did, what failed, what cost money and three ideas you can Accept or Undo.') },
  { id: 'host-friend', release: '3.33.0', title: en('Host a {brand} for a friend'), steps: [en('Make an invite in Host a {brand} for a friend and open it in a private window.')], view: '#view=settings:household', expect: en('The friend gets their own {brand} with their own model; you see only their name, status and weekly totals.') },
  // 3.32.0
  { id: 'know-why', release: '3.32.0', title: en('See what she knows about you'), steps: [en('Open What Sara knows, press Why on one fact, then Forget and Undo.')], view: '#view=settings:you-knows', expect: en('You see where she learned it and how long ago; Forget removes it and Undo brings it back.') },
  { id: 'nudge-budget', release: '3.32.0', title: en('Set how often she nudges you'), steps: [en('Find Her nudges on this page and look at the daily budget and roundup hour.')], view: '#view=settings:you-automations', expect: en('Up to that many nudges a day; the rest come together at the roundup hour, and each has Why did I get this?') },
  { id: 'continue-device', release: '3.32.0', title: en('Continue on another device'), steps: [en('Type something in a chat on your PC without sending it, then open {brand} on your phone.')], view: '#view=settings:co-phone', expect: en('A card says Continue where you left off on your PC, and Continue brings back the chat and your words.') },
  // 3.31.0
  { id: 'time-sense', release: '3.31.0', title: en('Ask how long ago you said something'), steps: [en('Ask her anything, wait a few minutes, then send the message below.')], ask: en('How long ago did I ask you that?'), expect: en('She gives the real time (for example 4 minutes ago), never yesterday.') },
  { id: 'always-allow', release: '3.31.0', title: en('Turn on Always allow everything'), steps: [en('Press Always allow everything, read the warning and confirm it is you.')], view: '#view=settings:co-computer', expect: en('A red Always allow is on bar above the message box, with Turn off. Her computer actions run without cards until it ends.') },
  { id: 'live-words-languages', release: '3.31.0', title: en('Words as you speak in your language'), steps: [en('Press Add words as you speak in other languages, then talk to her in Spanish, French, German, Portuguese or Italian.')], view: '#view=settings:her-voice', expect: en('Your words appear while you speak, in that language.') },
  // 3.24.0
  { id: 'whats-new-help', release: '3.24.0', title: en('What’s new any time'), steps: [en('Open What’s new on this page.'), en('Press Show me on one of its lines.')], view: '#view=help', expect: en('Each release since the version you last saw, in plain words, and Show me opens the place it lives.') },
  // 3.23.0
  { id: 'business-invoice', release: '3.23.0', title: en('Invoice a client’s hours'), steps: [en('In Business, add a client with an hourly rate.'), en('Start and stop the timer, then invoice the unbilled hours.')], view: '#view=business', expect: en('An invoice with the client’s terms and a PDF. Email it shows the exact email before anything is sent.') },
  { id: 'shared-project', release: '3.23.0', title: en('Share a project with a friend'), steps: [en('On a project page, press Shared with friends.'), en('Invite a linked friend as Can edit, then add a to-do.')], view: '#view=shared', expect: en('Your friend accepts and sees the to-do, and their changes show up on your side too.') },
  { id: 'market-share', release: '3.23.0', title: en('Share a skill with friends'), steps: [en('Under Shared by friends, share a skill to a community.'), en('On a friend’s {brand}, open the listing and install it.')], view: '#view=addons', expect: en('Before installing, the listing says exactly what it does, and the skill starts on trial.') },
  { id: 'picture-edit', release: '3.23.0', title: en('Edit a picture on your computer'), steps: [en('With ComfyUI running, open a picture in the Library.'), en('Press Edit picture… and upscale it 2×.')], view: '#view=library', expect: en('A new Library item with a before/after slider. The original picture is unchanged.') },
  // 3.22.1
  { id: 'windows-open', release: '3.22.1', title: en('Every window opens'), steps: [en('Open Money, then Settings, Health and Family.')], view: '#view=money', expect: en('Each window shows its own content. None of them is empty.') },
  // 3.22.0
  { id: 'extension-pair', release: '3.22.0', title: en('Pair the browser extension'), steps: [en('Load the extension in Chrome, Edge or Firefox.'), en('Approve its short code on this page.')], view: '#view=settings:dh-devices', expect: en('The extension is listed here, and Ask Sara about this page answers in its popup.') },
  { id: 'money-import', release: '3.22.0', title: en('Add your bank exports'), steps: [en('In Money, add a CSV or OFX export from your bank.'), en('Add the next month’s export too.')], view: '#view=money', expect: en('Spending by category, and a purchase in both files is counted once.') },
  { id: 'family-meals', release: '3.22.0', title: en('Plan a week of dinners'), steps: [en('In Family → Meals, pick a dinner for each night.'), en('Press Add to the grocery list.')], view: '#view=family', expect: en('The ingredients are added up and sorted by aisle. A dinner that clashes with an allergy says so.') },
  { id: 'health-medicine', release: '3.22.0', title: en('A medicine reminder'), steps: [en('In Health, add a medicine with a dose time.'), en('When the reminder comes, press Taken.')], view: '#view=health', expect: en('The dose is logged as Taken and the refill estimate counts it.') },
  { id: 'study-set', release: '3.22.0', title: en('Make study cards'), steps: [en('Make a study set from a Library document.'), en('Study a few cards with Again, Hard, Good or Easy.')], view: '#view=study', expect: en('Flashcards and questions from that document. Cards you knew come back on later days.') },
  // 3.21.0
  { id: 'flight-free', release: '3.21.0', title: en('Free flight status'), steps: [en('Under flight status, pick OpenSky Network.'), en('Open a trip with a flight today.')], view: '#view=trips', expect: en('Whether the plane is in the air, on the ground or landed, without a key.') },
  // 3.20.0
  { id: 'taskbar-count', release: '3.20.0', title: en('Unread count on the taskbar'), steps: [en('In the Windows app, have a linked friend send you a message.'), en('Read it in Messages.')], view: '#view=settings:desktop-app', expect: en('A small red number on {brand}’s taskbar button that goes away once you read it.') },
  // 3.19.0
  { id: 'stock-project', release: '3.19.0', title: en('Alerts into a new project'), steps: [en('Send this message in a new chat.'), en('Say yes when she offers to make the project.')], ask: en('Put my stock alerts in a project called Stock Alerts'), expect: en('A Stock Alerts project is made and the alerts go there, not to this chat.') },
  // 3.18.2
  { id: 'code-change', release: '3.18.2', title: en('Approve a code change, then undo it'), steps: [en('Under Code changes, ask her to fix a small thing in {brand}\'s code.'), en('Press Approve and apply. When {brand} is back, press Undo.')], view: '#view=settings:dh-updates', expect: en('{brand} restarts after each step, and after Undo the change is gone again.') },
  // 3.18.1
  // 3.18.0
  { id: 'win-once', release: '3.18.1', title: en('{brand} is listed once in Windows'), steps: [en('Open Windows Settings → Apps → Installed apps.'), en('Search for {brand}.')], view: '#view=settings:desktop-app', expect: en('One {brand} entry, also after an update or a reinstall.') },
  { id: 'help-pass-look', release: '3.18.0', title: en('Look at a friend’s {brand} with a help pass'), steps: [en('Ask a linked friend for a help pass.'), en('Press Look at …’s {brand} in your chat with them.')], view: '#view=msgs', expect: en('Health, models and recent errors with private details removed; never their chats or files.') },
  { id: 'repair-check', release: '3.18.0', title: en('Self-repair: Check now'), steps: [en('Find Self-repair on this page.'), en('Press Check now.')], view: '#view=settings:dh-health', expect: en('What is wrong (or nothing), what she fixed lately, and Undo next to each fix.') },
  // 3.17.0
  { id: 'adult-apps', release: '3.17.0', title: en('Adult mode in the Windows or Mac app'), steps: [en('Open this page in the Windows or Mac app.'), en('Turn it on with the 18+ confirmation.')], view: '#view=settings:you-adult', expect: en('It turns on like in a browser. In a phone app the page shows its state and Turn off.') },
  { id: 'doc-template', release: '3.17.0', title: en('Make a template from a document'), steps: [en('Open a contract or letter in the Library.'), en('Mark it as a template.')], view: '#view=library', expect: en('She finds its blanks, and a Word file gets a fill-in form.') },
  { id: 'doc-tracked', release: '3.17.0', title: en('Tracked changes in Word'), steps: [en('Have a Word contract in the Library, then send this message.')], ask: en('Revise my contract: change the payment term to 30 days'), expect: en('The Word file has tracked changes by Sara that you accept or reject in Word.') },
  { id: 'team-run', release: '3.17.0', title: en('Run an agent team'), steps: [en('Send this message in a new chat.'), en('Change the plan if you like, then approve it.')], ask: en('Have a team research home batteries and write a one-page summary'), expect: en('One plan to approve, live progress with Pause and Stop, and one result at the end.') },
  // 3.16.0
  { id: 'humanize', release: '3.16.0', title: en('Make it sound human'), steps: [en('Send this message in a new chat.'), en('Press Make it sound human on the document card.')], ask: en('Write a short letter to my landlord about the heating as a document'), expect: en('Side by side with the changes marked and a score, plus Keep and Undo.') },
  { id: 'people-attention', release: '3.16.0', title: en('People who need attention'), steps: [en('Open People.'), en('Open Needs attention.')], view: '#view=memory', expect: en('Most urgent first: who waits for your reply, promises and birthdays.') },
  // 3.15.0
  { id: 'choices', release: '3.15.0', title: en('Pick-an-answer buttons'), steps: [en('Send this message in a new chat.'), en('Tap one of the buttons.')], ask: en('Help me choose a laptop: give me three options to pick from'), expect: en('Buttons under her question, her pick first and “Other” last. Your tap is sent as your message.') },
  { id: 'goals', release: '3.15.0', title: en('A goal over days'), steps: [en('Send this message in a new chat.')], ask: en('Help me get my house sale paperwork done by Dec 15'), expect: en('A plan of milestones with dates on the Goals page and on Today.') },
  { id: 'ask-everything', release: '3.15.0', title: en('Ask about anything in your life'), steps: [en('Type a question in the search box.'), en('Pick ✦ Ask about anything in your life.')], view: '#view=today', expect: en('A short answer with numbered sources. Tapping one opens it at the spot.') },
];

const BY_ID = new Map(CHECKS.map((c) => [c.id, c]));
export const checkById = (id: string): OwnerCheck | undefined => BY_ID.get(id);

interface Saved {
  results: Record<string, { result: CheckResult; note: string; at: string }>;
  /** Items the owner has seen in the list: anything else (added by an update) shows as New. */
  seen: string[];
  sendOn: boolean;
  sentAt: string | null;
  ticket: string | null;
}

const empty = (): Saved => ({ results: {}, seen: [], sendOn: false, sentAt: null, ticket: null });

/** The owner's results (<data>/owner-checks.json). */
export class OwnerChecks {
  readonly #file: string;
  readonly #now: () => Date;
  constructor(dataDir: string, now: () => Date = () => new Date()) {
    this.#file = join(dataDir, 'owner-checks.json');
    this.#now = now;
  }
  get(): Saved {
    if (!existsSync(this.#file)) return empty();
    try {
      const j = JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<Saved>;
      const results: Saved['results'] = {};
      for (const [id, r] of Object.entries(j.results ?? {})) if (BY_ID.has(id) && r && CHECK_RESULTS.includes(r.result)) results[id] = { result: r.result, note: String(r.note ?? '').slice(0, 500), at: String(r.at ?? '') };
      return { results, seen: Array.isArray(j.seen) ? j.seen.filter((x) => typeof x === 'string') : [], sendOn: j.sendOn === true, sentAt: typeof j.sentAt === 'string' ? j.sentAt : null, ticket: typeof j.ticket === 'string' ? j.ticket : null };
    } catch {
      return empty();
    }
  }
  #save(s: Saved): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 1));
    renameSync(tmp, this.#file);
  }
  /** Worked / Didn't work / Skip (null clears it), with an optional note (500 characters at most). */
  mark(id: string, result: CheckResult | null, note = ''): void {
    if (!BY_ID.has(id)) throw new Error('unknown check');
    if (result !== null && !CHECK_RESULTS.includes(result)) throw new Error('bad result');
    const s = this.get();
    if (result === null) delete s.results[id];
    else s.results[id] = { result, note: String(note ?? '').replace(/\r\n/g, '\n').trim().slice(0, 500), at: this.#now().toISOString() };
    this.#save(s);
  }
  seen(ids: string[]): void {
    const s = this.get();
    s.seen = [...new Set([...s.seen, ...ids.filter((id) => BY_ID.has(id))])];
    this.#save(s);
  }
  setSendOn(on: boolean): void {
    this.#save({ ...this.get(), sendOn: on === true });
  }
  sent(ticket: string): void {
    this.#save({ ...this.get(), sentAt: this.#now().toISOString(), ticket });
  }
}

const relCmp = (a: string, b: string) => b.localeCompare(a, undefined, { numeric: true });

/** What the page shows: every item with its result, grouped by release (newest first), and progress. */
export function checksView(store: OwnerChecks) {
  const s = store.get();
  const seen = new Set(s.seen);
  const items = CHECKS.map((c) => ({ ...c, result: s.results[c.id]?.result ?? null, note: s.results[c.id]?.note ?? '', new: !seen.has(c.id) }));
  const counts = { worked: 0, failed: 0, skipped: 0 };
  for (const r of Object.values(s.results)) counts[r.result]++;
  const groups = [...new Set(CHECKS.map((c) => c.release))].sort(relCmp).map((release) => ({ release, ids: items.filter((i) => i.release === release).map((i) => i.id) }));
  return { total: CHECKS.length, done: Object.keys(s.results).length, counts, groups, items, sendOn: s.sendOn, sentAt: s.sentAt, ticket: s.ticket };
}

const LABEL: Record<CheckResult, string> = { worked: 'Worked', failed: "Didn't work", skipped: 'Skipped' };

function lines(store: OwnerChecks, scrub: (s: string) => string): string[] {
  const s = store.get();
  const out: string[] = [];
  for (const release of [...CHECK_RELEASES].sort(relCmp)) {
    const tried = CHECKS.filter((c) => c.release === release && s.results[c.id]);
    if (!tried.length) continue;
    out.push('', `## ${release}`, '');
    for (const c of tried) {
      const r = s.results[c.id];
      out.push(`- **${LABEL[r.result]}**: ${c.title} (${c.id})`);
      if (r.note) out.push(`  - Note: ${scrub(r.note).replace(/\n+/g, ' ')}`);
    }
  }
  return out;
}

/** The Markdown export (kept on this computer: notes are not scrubbed, they are the owner's own). */
export function resultsMarkdown(store: OwnerChecks, o: { version: string }): string {
  const v = checksView(store);
  return [`# Try these: results`, '', `${BRAND} ${o.version}. ${v.done} of ${v.total} tried: ${v.counts.worked} worked, ${v.counts.failed} didn't work, ${v.counts.skipped} skipped.`, ...lines(store, (x) => x), ''].join('\n');
}

/** The report sent to the developer: only tried items, notes scrubbed (keys, emails, home folders). */
export function resultsTicket(store: OwnerChecks, o: { version: string; scrub: (s: string) => string }): { kind: 'bug'; title: string; body: string } {
  const v = checksView(store);
  const title = `Try these: ${v.counts.worked} worked, ${v.counts.failed} didn't work, ${v.counts.skipped} skipped (${o.version})`;
  const body = [`${v.done} of ${v.total} tried on ${BRAND} ${o.version}.`, ...lines(store, o.scrub)].join('\n').trim();
  return { kind: 'bug', title, body: o.scrub(body) };
}
