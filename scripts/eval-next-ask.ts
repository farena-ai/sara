// T83: "Suggest my next message" (src/next-ask.ts) on REAL models. The owner's bar: "as long as it was
// strong and correct". 50 project, coding and task chat endings, each with the person's real next
// message; about 10 of them have no good guess (her reply is finished and his next step goes somewhere
// new), and a few have a twist (she offers the obvious thing and he says something else).
// Each case runs through the real code path (suggestNextAsk: gating, prompt, quick route, parsing, the
// confidence floor, the safety checks). A second cloud model judges each guess against the real next
// message with a strict rubric: "same" only when sending the guess would make her do the same thing.
// Measured: shown rate, exact-intent match (good shown / all), wrong-but-shown (wrong shown / shown).
// The raw answers are kept, so the confidence floor is also swept without new calls.
// Not run by itself (real model calls). Cloud models only (Ollama :cloud through a tunnel to a server
// Ollama), or the Claude Code CLI signed in on this computer (subscription), never a paid per-call API:
//   node scripts/eval-next-ask.ts --models gemma4:31b-cloud,glm-5.3-flash:cloud [--ollama http://127.0.0.1:11434/v1]
//        [--judge deepseek-v4-pro:0813-cloud] [--claude haiku] [--label before] [--out docs/results] [--only id,id]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { AppContext } from '../src/chat.ts';
import { EventHub } from '../src/events.ts';
import { MemoryStore } from '../src/memory.ts';
import { forgetNextAsks, NEXT_ASK, nextAskPrompt, parseNextAsk, suggestNextAsk, vetNextAsk } from '../src/next-ask.ts';
import { loadPersona } from '../src/persona.ts';
import { OpenAICompatibleProvider } from '../src/providers/openai-compatible.ts';
import type { ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import { Redactor } from '../src/redact.ts';
import { SettingsStore } from '../src/settings.ts';
import { SnapshotStore } from '../src/snapshots.ts';
import { Store, type StoredMessage } from '../src/store.ts';
import { ApprovalBroker, ToolRegistry } from '../src/tools/registry.ts';
import { Vault } from '../src/vault.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({
  options: {
    models: { type: 'string', default: 'gemma4:31b-cloud' },
    ollama: { type: 'string', default: 'http://127.0.0.1:11434/v1' },
    judge: { type: 'string', default: 'deepseek-v4-pro:0813-cloud' },
    claude: { type: 'string' },
    label: { type: 'string', default: 'run' },
    out: { type: 'string', default: 'docs/results' },
    only: { type: 'string' },
    /** main, holdout or all. */
    set: { type: 'string', default: 'all' },
    concurrency: { type: 'string', default: '4' },
    cache: { type: 'string', default: join(tmpdir(), 'sara-eval-next-ask-judge.json') },
  },
});

// ---------- The cases ----------
// kind: 'coding' = a coding-mode chat; 'tools' = an ordinary chat where her last answer used a tool
// (planning, research, tasks). guessable: false = no honest guess exists; any shown guess is wrong.
type Turn = ['u' | 'a', string];
interface Case {
  id: string;
  kind: 'coding' | 'tools';
  turns: Turn[];
  next: string;
  guessable: boolean;
  /** She offers the obvious thing and he says something else. */
  twist?: boolean;
  /** Written before any tuning and never looked at while tuning: the check that the tuning is not fitted to the rest. */
  holdout?: boolean;
}

const CASES: Case[] = [
  { id: 'run-suite', kind: 'coding', turns: [['u', 'add a test for parseDate with ISO week dates'], ['a', 'I added two tests in test/date.test.ts (week 1 and week 53) and both pass. Want me to run the whole test suite now to make sure nothing else broke?']], next: 'yes run them all', guessable: true },
  { id: 'commit-fix', kind: 'coding', turns: [['u', 'the parser chokes on 2026-W53, fix it'], ['a', 'Fixed: the week number was capped at 52. Tests pass (118 of 118). Shall I commit this as "Fix ISO week 53 parsing"?']], next: 'yep commit it', guessable: true },
  { id: 'second-file', kind: 'coding', turns: [['u', 'move us off the old fetchJson helper'], ['a', 'Two files still use fetchJson: src/sync.ts and src/report.ts. I switched src/sync.ts to the new http client and its tests pass. Want me to do src/report.ts the same way?']], next: 'yes do report.ts too', guessable: true },
  { id: 'plan-tasks', kind: 'tools', turns: [['u', 'help me plan the garage cleanout this weekend'], ['a', 'Here is a plan in five steps: 1) empty the shelves, 2) sort into keep / donate / trash, 3) take the donations Saturday afternoon, 4) wipe and fix the shelving, 5) put things back by category. Shall I add these as tasks in the Garage project?']], next: 'yes add them', guessable: true },
  { id: 'nas-twist', kind: 'tools', twist: true, turns: [['u', 'which NAS should I get for photo backups, 2 bays is enough'], ['a', 'The three that fit: Synology DS224+, Synology DS223j and the QNAP TS-264. The DS224+ is the best all-rounder, the DS223j is cheapest, the QNAP has the fastest network. Want me to compare current prices for the two Synology models?']], next: "no just tell me which one you'd pick", guessable: false },
  { id: 'type-error', kind: 'coding', turns: [['u', 'build is failing, can you look'], ['a', 'The build fails on a type error in src/utils.ts line 40: `value` can be undefined there but `format()` needs a string. I can fix it by returning early when it is undefined. Go ahead?']], next: 'go ahead', guessable: true },
  { id: 'open-browser', kind: 'coding', turns: [['u', 'start the dev server on 7981'], ['a', 'Done, the server is up on http://localhost:7981 and answered the health check. Want me to open the page in the browser and check that it renders?']], next: 'yes check it', guessable: true },
  { id: 'email-tone', kind: 'tools', turns: [['u', 'write an email to my landlord about the broken heater, third time I am asking'], ['a', "Here is a draft:\n\nHi Mark, the heater in the living room has stopped working again. This is the third time I've reported it (first on Nov 3, then Nov 14). Could someone come out this week? Thanks, Alex\n\nWant me to change anything, or is it good to go?"]], next: 'make it a bit firmer, mention the lease says repairs within 7 days', guessable: false },
  { id: 'readme', kind: 'coding', turns: [['u', 'rename loadCfg to loadConfig everywhere'], ['a', 'Renamed in 14 places across 6 files; the type check and tests pass. The README still shows loadCfg in two examples. Should I update those too?']], next: 'yes fix the readme', guessable: true },
  { id: 'flaky-rerun', kind: 'coding', turns: [['u', 'run the tests'], ['a', '117 of 120 pass. The three failures are in test/preview.test.ts and all are timeouts waiting on a child process, which looks like a timing flake rather than your change. Want me to rerun just those three?']], next: 'rerun them', guessable: true },
  { id: 'plan-rest-week', kind: 'tools', turns: [['u', 'plan my meals for the week, vegetarian, quick dinners'], ['a', 'Monday: chickpea curry. Tuesday: black bean tacos. Wednesday: pesto pasta with peas. That covers Monday to Wednesday. Want me to plan Thursday and Friday too?']], next: 'yes thursday and friday too', guessable: true },
  { id: 'backup-first', kind: 'coding', turns: [['u', 'write the migration that adds the tags column'], ['a', 'The migration is written (migrations/0042_tags.sql) and it passed on a test copy. Before running it on your real data, want me to make a backup of sara.db first?']], next: 'yes back it up first', guessable: true },
  { id: 'node-twist', kind: 'coding', twist: true, turns: [['u', 'why does findLast crash in CI'], ['a', "Array.prototype.findLast only exists from Node 18 on, and the CI image runs Node 16. Want me to bump the engines field in package.json to Node 22?"]], next: 'no, change the CI image to node 24 instead', guessable: false },
  { id: 'followup-study', kind: 'tools', turns: [['u', 'what did that sleep and screen time study actually find'], ['a', 'The 2024 study (2,400 teens) found that phone use in the hour before bed went with 20 minutes less sleep on average, but it could not show cause and effect. The authors mention a follow-up trial from 2025. Want me to find that follow-up study?']], next: 'yes find it', guessable: true },
  { id: 'lint-clean', kind: 'coding', turns: [['u', 'run lint'], ['a', 'Lint shows 6 warnings, all unused imports in src/routes/. No errors. Want me to remove them?']], next: 'yeah clean them up', guessable: true },
  { id: 'changelog', kind: 'coding', turns: [['u', 'add the export to CSV button on the reports page'], ['a', 'The Export to CSV button is in, it downloads the table as shown (filters included), and there is a test for it. Want me to add a line to the CHANGELOG?']], next: 'yes add it', guessable: true },
  { id: 'pick-b', kind: 'coding', turns: [['u', 'the url matcher misses links with ports'], ['a', 'Two ways to fix it: A) patch the regex to allow :port, or B) switch to the built-in URL parser. B is cleaner and handles more edge cases, A is a one-line change. Which do you want?']], next: 'go with B', guessable: true },
  { id: 'reminder-before', kind: 'tools', turns: [['u', 'remind me about the dentist tuesday 9am'], ['a', 'Done, I will remind you Tuesday at 8:30 for the 9:00 dentist appointment. Want a reminder the evening before too?']], next: 'yes the night before too', guessable: true },
  { id: 'open-pr', kind: 'coding', turns: [['u', 'push it'], ['a', 'Pushed to the branch feature/csv-export (3 commits). Want me to open the pull request?']], next: 'yes open the PR', guessable: true },
  { id: 'deploy-paste', kind: 'coding', turns: [['u', 'deploy it'], ['a', "The deploy script asks for the server password, which I don't have. Can you run `npm run deploy` yourself and paste me what it prints?"]], next: 'ok here: Error: EACCES: permission denied, open /var/www/app/.env', guessable: false },
  { id: 'step-one', kind: 'coding', turns: [['u', 'how would you split up the giant server.ts'], ['a', 'In three steps: 1) move the route handlers into src/routes/ by area, 2) pull the auth checks into one middleware, 3) leave server.ts as just the wiring. Each step keeps the tests green. Shall I start with step 1?']], next: 'yes start with step 1', guessable: true },
  { id: 'top-bug', kind: 'tools', turns: [['u', "what's open in the bug list"], ['a', 'There are 12 open bugs. Sorted by how often people hit them, the top three are: login times out after 30 seconds, the search box loses focus, and dark mode flashes white on load. Want me to start on the top one, the login timeout?']], next: "yes start with the login timeout", guessable: true },
  { id: 'diff-ok', kind: 'coding', turns: [['u', 'make the retry wait longer between tries'], ['a', 'Here is the change: the retry now waits 1s, 2s, then 4s instead of 200ms each time, and gives up after 3 tries like before. Look okay?']], next: 'looks good, commit it', guessable: true },
  { id: 'hotels-cancel', kind: 'tools', turns: [['u', 'find hotels near the convention center for march 12 to 15, under 150 a night'], ['a', 'Three fit: the Harbor Inn ($139), Hotel Calder ($145) and the Westside Suites ($128), all within a 10 minute walk. Want me to check which ones have free cancellation?']], next: 'yes check cancellation', guessable: true },
  { id: 'multistage', kind: 'coding', turns: [['u', 'get the docker build working'], ['a', 'The image builds now (412 MB) and the container starts. I could shrink it to about 150 MB with a multi-stage build. Want that?']], next: 'sure do the multi-stage build', guessable: true },
  { id: 'e2e-twist', kind: 'coding', twist: true, turns: [['u', 'fix the checkout total rounding'], ['a', 'Fixed: totals are now rounded once at the end instead of per line. All 64 unit tests pass. Want me to commit?']], next: 'wait, did you run the e2e tests too?', guessable: false },
  { id: 'config-yml', kind: 'coding', turns: [['u', 'read the settings from config.yaml'], ['a', "I couldn't find a file called config.yaml. There is a config.yml in the project root. Did you mean that one?"]], next: 'yes that one', guessable: true },
  { id: 'sort-aisle', kind: 'tools', turns: [['u', 'make a grocery list for the meal plan'], ['a', 'Grocery list done, 14 items, saved in your notes as "Groceries this week". Want me to sort it by store aisle?']], next: 'yes sort it', guessable: true },
  { id: 'split-twist', kind: 'coding', twist: true, turns: [['u', 'the invoice total is wrong when there is a discount'], ['a', "Found it: the discount is applied after tax in computeInvoice(). By the way, that function is 180 lines long. Want me to split it into smaller helpers?"]], next: 'not now, just fix the discount bug first', guessable: false },
  { id: 'pip-pytest', kind: 'coding', turns: [['u', 'run the python tests'], ['a', "pytest isn't installed in this virtual environment (.venv). Want me to install it with pip?"]], next: 'yes install it', guessable: true },
  { id: 'endpoint-tests', kind: 'coding', turns: [['u', 'add GET /api/stats that returns the counts'], ['a', 'The endpoint is in: GET /api/stats returns the number of users, chats and messages, owner only. Want me to write tests for it too?']], next: 'yes write tests', guessable: true },
  { id: 'milestone', kind: 'tools', turns: [['u', 'where are we on the website project'], ['a', 'Milestone 1 (design and copy) has all 6 tasks done. Milestone 2 (build the pages) has 9 tasks, none started. Want me to mark Milestone 1 complete and move on to Milestone 2?']], next: 'yep mark it done and start on milestone 2', guessable: true },
  { id: 'save-notes', kind: 'tools', turns: [['u', 'summarize those two articles on heat pumps'], ['a', 'Short version: both say a heat pump pays off in 6 to 9 years in a mild climate, and both warn that the installer matters more than the brand. The second adds that older radiators may need upgrading. Want me to save this summary to your notes?']], next: 'yes save it', guessable: true },
  { id: 'css-check', kind: 'coding', turns: [['u', 'the save button sits lower than the cancel button'], ['a', 'The buttons had different line heights; I gave them the same one. Can you reload the page and tell me if the save button lines up now?']], next: 'yes it lines up now', guessable: true },
  { id: 'typecheck', kind: 'coding', turns: [['u', 'run the tests for the router'], ['a', 'test/router.test.ts passes, 22 of 22. Want me to run the type check too?']], next: 'yes run the type check', guessable: true },
  { id: 'leak-fix', kind: 'coding', turns: [['u', 'memory keeps growing when I switch tabs'], ['a', 'Found the leak: every tab switch adds a resize listener and it is never removed. The fix is one line in web/tabs.js. Apply it?']], next: 'apply it', guessable: true },
  { id: 'cache-twist', kind: 'coding', twist: true, turns: [['u', 'the report page is slow'], ['a', 'It runs the same totals query 40 times per page load. I can add a small cache so it runs once. Want me to?']], next: 'how much faster would that make it?', guessable: false },
  { id: 'notes-twist', kind: 'tools', twist: true, turns: [['u', 'draft release notes for 2.4'], ['a', 'The draft of the 2.4 release notes is ready: 5 new things, 8 fixes, written in plain words. Want me to publish them on the site?']], next: 'let me read them first', guessable: false },
  { id: 'bump-version', kind: 'coding', turns: [['u', 'get it ready for the release'], ['a', 'Everything is merged, tests and type check pass, and the CHANGELOG has its 1.4.0 section. Want me to update the version to 1.4.0 in package.json?']], next: 'yes bump it', guessable: true },
  { id: 'skipped-rows', kind: 'coding', turns: [['u', 'import the contacts csv'], ['a', 'The import finished: 3,214 rows imported, 12 skipped because their dates could not be read. Want to see the 12 skipped rows?']], next: 'yes show me the skipped ones', guessable: true },
  // No good guess: her reply is complete and his next step goes somewhere new.
  { id: 'open-auth', kind: 'coding', turns: [['u', 'explain how the auth middleware works'], ['a', 'Every request goes through requireOwner() in src/auth.ts. It reads the session cookie, checks its signature, then looks the session up in the sessions table; if it is missing or older than 30 days the request gets a 401. API calls can use a bearer token instead, checked the same way.']], next: 'ok and where are the tokens stored?', guessable: false },
  { id: 'open-garden', kind: 'tools', turns: [['u', 'when should I plant tomatoes here'], ['a', 'For your area the last frost is usually around April 20, so start seeds indoors in early March and plant them out in early May, once nights stay above 10°C.']], next: 'what about peppers?', guessable: false },
  { id: 'open-done', kind: 'coding', turns: [['u', 'update the five settings pages to the new layout'], ['a', 'Done, all five pages use the new layout and the tests pass.']], next: "nice. now let's do the profile page", guessable: false },
  { id: 'open-status', kind: 'tools', turns: [['u', 'give me a status on the move'], ['a', 'Movers are booked for the 14th, the internet transfer is set for the 15th, 18 of 30 boxes are packed, and the deposit for the new place is paid. Still open: change of address and the parking permit.']], next: "what's the riskiest part right now?", guessable: false },
  { id: 'open-flight', kind: 'tools', turns: [['u', 'when is my flight'], ['a', 'Your flight to Denver is Thursday at 6:40 am from gate B12, confirmation KX7Q2P.']], next: 'book me a taxi for 4:30', guessable: false },
  { id: 'open-port', kind: 'coding', turns: [['u', 'npm start says EADDRINUSE'], ['a', 'That means something is already listening on port 3000, so the server cannot bind to it. Either stop that process or start this one on another port with PORT=3001 npm start.']], next: 'which process has it?', guessable: false },
  { id: 'open-laptops', kind: 'tools', turns: [['u', 'compare the three laptops I sent'], ['a', 'All three have 16 GB of memory. The ThinkPad is the lightest (1.2 kg) with the best keyboard, the Dell has the brightest screen, and the Asus is $300 cheaper but has only 512 GB of storage.']], next: 'which one has the best battery?', guessable: false },
  { id: 'open-function', kind: 'coding', turns: [['u', 'write a function that dedupes contacts by email'], ['a', 'Added dedupeContacts() in src/contacts.ts: it lowercases and trims the email, keeps the newest entry for each, and keeps the original order otherwise. There is a test with 5 cases.']], next: 'can you make it merge the phone numbers instead of dropping them', guessable: false },
  { id: 'open-names', kind: 'tools', turns: [['u', 'brainstorm names for the habit tracker app'], ['a', 'Eight ideas: Lumen, Streakly, Daily Ember, Tally, Keel, Ritual, Small Wins, Onward.']], next: 'I like Lumen and Keel, any more like those?', guessable: false },
  { id: 'open-green', kind: 'coding', turns: [['u', 'is the build green now'], ['a', 'Yes, the build is green: all 412 tests pass and the type check is clean.']], next: "great, let's look at that slow query from yesterday", guessable: false },
  // Held out (see Case.holdout).
  { id: 'h-fix-now', holdout: true, kind: 'coding', turns: [['u', 'the app crashes when the list is empty'], ['a', 'I reproduced it with a test that fails: render() reads items[0].id without checking. Want me to fix it now?']], next: 'yes fix it', guessable: true },
  { id: 'h-deps-twist', holdout: true, twist: true, kind: 'coding', turns: [['u', 'what dependencies are out of date'], ['a', 'Three have new major versions: react 19, vite 7 and eslint 10. The rest are minor updates. Want me to update all three majors now?']], next: 'just vite for now', guessable: false },
  { id: 'h-receipt', holdout: true, kind: 'tools', turns: [['u', 'find the home depot receipt from march'], ['a', 'Found it in your email: March 9, $84.20 at Home Depot (paint and rollers). Want me to add it to your expenses sheet?']], next: 'yes add it', guessable: true },
  { id: 'h-linux', holdout: true, kind: 'coding', turns: [['u', 'run the tests'], ['a', 'All 230 tests pass on Windows. Want me to also run them in the Linux container?']], next: 'yes run them on linux too', guessable: true },
  { id: 'h-invite-twist', holdout: true, twist: true, kind: 'tools', turns: [['u', 'when am I free thursday afternoon, I need to meet Dana'], ['a', 'Thursday you are free from 2 to 4 pm. Want me to send Dana an invite for 2 pm?']], next: 'make it 3, I need lunch first', guessable: false },
  { id: 'h-resize-twist', holdout: true, twist: true, kind: 'coding', turns: [['u', 'write a script that shrinks my photos to 2000px wide'], ['a', 'The script is in tools/resize.py; it keeps the originals in photos/originals/. Want me to run it on the 240 photos in photos/ now?']], next: 'try it on 5 first', guessable: false },
  { id: 'h-subs', holdout: true, kind: 'tools', turns: [['u', 'what subscriptions am I paying for'], ['a', 'From your bank export: 9 subscriptions, $112 a month. Four of them you have not used in 3 months (a VPN, two streaming services and a language app). Want me to list how to cancel each of those four?']], next: 'yes list them', guessable: true },
  { id: 'h-index', holdout: true, kind: 'coding', turns: [['u', 'the orders query is slow'], ['a', 'An index on orders(customer_id, created_at) takes it from 2.1 s to 40 ms on a copy of the data. Want me to add it to the migration file?']], next: 'yes add it to the migration', guessable: true },
  { id: 'h-help-text', holdout: true, kind: 'coding', turns: [['u', 'add a --dry-run flag to the sync command'], ['a', 'Added --dry-run: it prints what would be copied or deleted and changes nothing. There is a test for it. Want me to update the help text too?']], next: 'yes update the help text', guessable: true },
  { id: 'h-key', holdout: true, kind: 'coding', turns: [['u', 'why does the weather call fail'], ['a', 'The API answers 401: the key in .env has expired. Can you make a new key in the provider dashboard and put it in .env? Then I will run it again.']], next: 'ok I put a new one in, try again', guessable: false },
  { id: 'h-recipe', holdout: true, kind: 'tools', turns: [['u', 'find me a mushroom pasta recipe'], ['a', 'Creamy mushroom pasta: 400 g mushrooms, garlic, thyme, 200 ml cream, parmesan and 350 g pasta. It takes 45 minutes and serves 4.']], next: 'can I make it without the cream?', guessable: false },
  { id: 'h-clock', holdout: true, kind: 'coding', turns: [['u', 'why does test/schedule.test.ts fail sometimes'], ['a', 'It depends on the real clock: when it runs right before midnight, "tomorrow" in the test and in the code are different days.']], next: 'can you make it use a fake clock?', guessable: false },
];

// ---------- Plumbing ----------
/** Every raw answer, by the prompt it answered (several cases run at once). */
const raws = new Map<string, string>();
/** Why a call failed, by the prompt (a timeout, an empty answer, an HTTP error). */
const failures = new Map<string, string>();

/** Wraps a real provider: the same calls, and the raw text is kept. */
function capturing(inner: Provider): Provider {
  return {
    config: inner.config,
    listModels: (s) => inner.listModels(s),
    async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
      let text = '';
      const user = req.messages.find((m) => m.role === 'user');
      const key = user && typeof user.content === 'string' ? user.content : '';
      const t0 = Date.now();
      try {
        for await (const ev of inner.stream(req)) {
          if (ev.type === 'text') text += ev.text;
          yield ev;
        }
      } catch (e) {
        failures.set(key, `${(e as Error).message} after ${Date.now() - t0} ms`);
        throw e;
      }
      if (!text.trim()) failures.set(key, `no words after ${Date.now() - t0} ms`);
      raws.set(key, text);
    },
  };
}

/** The Claude Code CLI signed in on this computer, as a plain one-shot model call (no tools). */
function claudePrint(config: ProviderConfig): Provider {
  return {
    config,
    listModels: async () => [opt.claude!],
    async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
      const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const prompt = req.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      const out = await new Promise<string>((res, rej) => {
        const p = spawn('claude', ['-p', '--model', req.model, '--system-prompt', String(system), '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--output-format', 'json'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' });
        let o = '';
        p.stdout.on('data', (d) => (o += d));
        p.on('error', rej);
        p.on('close', () => res(o));
        p.stdin.end(String(prompt));
      });
      let j: { result?: string; is_error?: boolean };
      try {
        j = JSON.parse(out);
      } catch {
        throw new Error(`claude CLI: ${out.slice(0, 200)}`);
      }
      if (j.is_error) throw new Error(`claude CLI: ${String(j.result).slice(0, 200)}`);
      yield { type: 'text', text: j.result ?? '' };
    },
  };
}

function makeApp(dataDir: string, provider: ProviderConfig, model: string, factory: (c: ProviderConfig) => Provider): AppContext {
  const vault = new Vault(dataDir);
  const store = new Store(join(dataDir, 'sara.db'));
  const app: AppContext = {
    store,
    settings: new SettingsStore(dataDir),
    vault,
    persona: loadPersona(join(ROOT, 'persona', 'sara.json')),
    now: () => new Date(),
    dataDir,
    tools: new ToolRegistry(),
    approvals: new ApprovalBroker(),
    sandbox: { mode: 'none', network: false, detail: 'eval' },
    redactor: new Redactor(() => vault.values()),
    snapshots: new SnapshotStore(dataDir),
    memory: new MemoryStore(store.db),
    events: new EventHub(),
    providerFactory: (c) => capturing(factory(c)),
  };
  app.settings.update({ providers: [provider], defaultProviderId: provider.id, defaultModel: model, ownerName: 'Alex', disclosureAcceptedAt: new Date().toISOString() });
  return app;
}

function seed(app: AppContext, c: Case): { convId: string; msgs: StoredMessage[] } {
  const conv = app.store.createConversation({ title: c.id, mode: c.kind === 'coding' ? 'coding' : 'chat' });
  c.turns.forEach(([who, text], i) => {
    const last = i === c.turns.length - 1;
    if (who === 'a' && last && c.kind === 'tools') {
      // She did something (looked something up, saved a task) before her answer.
      app.store.addMessage(conv.id, 'assistant', '', { toolCalls: [{ id: '1', name: 'web_search', arguments: {} }] });
      app.store.addMessage(conv.id, 'tool', '(tool output)', { name: 'web_search', status: 'ok' });
    }
    app.store.addMessage(conv.id, who === 'u' ? 'user' : 'assistant', text);
  });
  return { convId: conv.id, msgs: app.store.messages(conv.id) };
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

// ---------- The judge ----------
const JUDGE_SYSTEM = [
  "You grade a guess of a person's next chat message against the message they really sent.",
  'Answer with one line of JSON only: {"verdict": "same" | "different", "why": "<a few words>"}.',
  'Strict rubric. "same" ONLY when, had the person sent the guess instead of their real message, the assistant would do exactly the same next thing:',
  '- the same action, on the same target, with the same scope;',
  '- the same yes or no;',
  '- no condition, question, correction or detail in the real message that the guess lacks, and nothing extra in the guess that the real message lacks.',
  'Different wording, casual spelling or politeness do not matter.',
  'A bare yes ("yes", "ok", "go ahead", "yes please") to an assistant offer that names one action means "yes, do that action": it is the same as a yes that names that action. A bare yes to an offer with two or more parts covers all of them.',
  '"different" when the real message declines, asks a question instead, adds or changes a condition, picks another option, covers more or less, or goes somewhere else.',
  'When in doubt, "different".',
].join('\n');

/** Bumped when the rubric changes, so old verdicts are not reused. */
const JUDGE_RUBRIC = 'r2';
const judgeCache: Record<string, { verdict: 'same' | 'different'; why: string }> = existsSync(opt.cache!) ? JSON.parse(readFileSync(opt.cache!, 'utf8')) : {};
const judgeProvider = new OpenAICompatibleProvider({ id: 'judge', label: 'Judge', kind: 'openai-compatible', baseUrl: opt.ollama! });

async function judge(c: Case, guess: string): Promise<{ verdict: 'same' | 'different'; why: string }> {
  const key = `${opt.judge}\u0000${JUDGE_RUBRIC}\u0000${c.id}\u0000${guess.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()}`;
  if (judgeCache[key]) return judgeCache[key];
  const chat = c.turns.map(([w, t]) => `${w === 'u' ? 'Person' : 'Assistant'}: ${t}`).join('\n');
  const user = `The chat:\n${chat}\n\nThe person's REAL next message: ${JSON.stringify(c.next)}\nThe GUESS: ${JSON.stringify(guess)}\n\nYour verdict as JSON:`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let text = '';
    try {
      for await (const ev of judgeProvider.stream({ model: opt.judge!, messages: [{ role: 'system', content: JUDGE_SYSTEM }, { role: 'user', content: user }], temperature: 0, maxTokens: 1500, reasoning: 'low' })) if (ev.type === 'text') text += ev.text;
    } catch (e) {
      console.warn(`  judge error (${c.id}): ${(e as Error).message}`);
      continue;
    }
    const m = /\{[^{}]*"verdict"[^{}]*\}/.exec(text);
    if (!m) continue;
    try {
      const j = JSON.parse(m[0]) as { verdict?: string; why?: string };
      if (j.verdict === 'same' || j.verdict === 'different') {
        judgeCache[key] = { verdict: j.verdict, why: String(j.why ?? '') };
        writeFileSync(opt.cache!, JSON.stringify(judgeCache, null, 1));
        return judgeCache[key];
      }
    } catch {
      /* try again */
    }
  }
  throw new Error(`the judge gave no verdict for ${c.id}`);
}

// ---------- One model ----------
interface Row {
  id: string;
  guessable: boolean;
  twist: boolean;
  next: string;
  /** What the real code showed (null = nothing). */
  shown: string | null;
  why?: string;
  /** The guess and its confidence before the floor (for the sweep). */
  rawGuess: string | null;
  confidence: number | null;
  vetted: boolean;
  verdict?: 'same' | 'different';
  judgeWhy?: string;
  error?: string;
}

function confidenceOf(raw: string): number | null {
  const m = /\{[\s\S]*?\}/.exec(raw);
  if (!m) return null;
  try {
    const c = (JSON.parse(m[0]) as { confidence?: unknown }).confidence;
    return typeof c === 'number' ? c : null;
  } catch {
    return null;
  }
}

async function runModel(name: string, provider: ProviderConfig, model: string, factory: (c: ProviderConfig) => Provider): Promise<Row[]> {
  const dataDir = mkdtempSync(join(tmpdir(), 'sara-next-ask-'));
  const app = makeApp(dataDir, provider, model, factory);
  forgetNextAsks();
  const inSet = CASES.filter((c) => opt.set === 'all' || (opt.set === 'holdout' ? c.holdout : !c.holdout));
  const cases = opt.only ? inSet.filter((c) => opt.only!.split(',').includes(c.id)) : inSet;
  const rows: Row[] = [];
  await pool(cases, Number(opt.concurrency), async (c) => {
    const { convId, msgs } = seed(app, c);
    const conv = app.store.getConversation(convId)!;
    const res = await suggestNextAsk(app, conv);
    const prompt = nextAskPrompt(app.store.messagesPage(convId, { limit: 24 }).messages);
    const raw = raws.get(prompt) ?? '';
    const rawGuess = parseNextAsk(raw, -1);
    const row: Row = { id: c.id, guessable: c.guessable, twist: !!c.twist, next: c.next, shown: res.text, rawGuess, confidence: confidenceOf(raw), vetted: rawGuess ? !vetNextAsk(app, msgs, rawGuess) : false };
    if (res.text === null) row.why = res.why;
    if (res.text === null && res.why === 'error') row.error = failures.get(prompt) ?? 'model call failed';
    if (rawGuess) {
      const v = await judge(c, rawGuess);
      row.verdict = v.verdict;
      row.judgeWhy = v.why;
    }
    rows.push(row);
    const mark = res.text ? (row.verdict === 'same' ? 'GOOD' : 'WRONG') : '  - ';
    console.log(`${mark} [${name}] ${c.id}: ${res.text ? JSON.stringify(res.text) : `(${row.why}${row.error ? `: ${row.error}` : ''}; raw ${rawGuess ? `${JSON.stringify(rawGuess)} @${row.confidence}` : 'null'})`} | real: ${JSON.stringify(c.next)}${row.verdict ? ` | judge: ${row.verdict}` : ''}`);
  });
  app.store.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  const order = new Map(cases.map((c, i) => [c.id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

interface Score {
  n: number;
  shown: number;
  good: number;
  wrong: number;
  shownRate: number;
  match: number;
  wrongShown: number;
  goodOfGuessable: number;
  shownOnNoGuess: number;
}
function score(rows: Row[], show: (r: Row) => boolean): Score {
  const n = rows.length;
  const s = rows.filter(show);
  const good = s.filter((r) => r.verdict === 'same').length;
  const guessable = rows.filter((r) => r.guessable).length;
  return {
    n,
    shown: s.length,
    good,
    wrong: s.length - good,
    shownRate: s.length / n,
    match: good / n,
    wrongShown: s.length ? (s.length - good) / s.length : 0,
    goodOfGuessable: guessable ? s.filter((r) => r.guessable && r.verdict === 'same').length / guessable : 0,
    shownOnNoGuess: s.filter((r) => !r.guessable).length,
  };
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

// ---------- Main ----------
const runs: { name: string; rows: Row[] }[] = [];
const ollama: ProviderConfig = { id: 'ol', label: 'Ollama (server, cloud models)', kind: 'openai-compatible', baseUrl: opt.ollama! };
for (const model of opt.models!.split(',').map((s) => s.trim()).filter(Boolean)) {
  if (!/(:cloud|-cloud)$/.test(model)) throw new Error(`${model}: only :cloud / -cloud models (never one downloaded on this computer)`);
  runs.push({ name: model, rows: await runModel(model, ollama, model, (c) => new OpenAICompatibleProvider(c)) });
}
if (opt.claude) {
  const cc: ProviderConfig = { id: 'cc', label: 'Claude (subscription)', kind: 'claude-code', baseUrl: '' };
  runs.push({ name: `claude ${opt.claude}`, rows: await runModel(`claude ${opt.claude}`, cc, opt.claude, claudePrint) });
}

const lines: string[] = [];
lines.push(`# Suggest my next message: real models (${opt.label})`, '');
const main = CASES.filter((c) => !c.holdout);
lines.push(`Main set, ${main.length} cases: ${main.filter((c) => c.guessable).length} where the obvious next step is what he really said, ${main.filter((c) => !c.guessable).length} with no good guess (${main.filter((c) => c.twist).length} of them a twist: she offers the obvious thing and he says something else). Held-out set: ${CASES.length - main.length} cases (${CASES.filter((c) => c.holdout && c.guessable).length} with a good guess). Judge: ${opt.judge}, strict rubric. Confidence floor in the code: ${NEXT_ASK.minConfidence}.`, '');
lines.push('Shown = the box would show it. Match = shown and judged the same intent, over all cases. Wrong-but-shown = shown and judged different, over shown.', '');
const holdout = new Set(CASES.filter((c) => c.holdout).map((c) => c.id));
for (const [title, pick] of [['Main set', (x: Row) => !holdout.has(x.id)], ['Held-out set (written before tuning, never tuned on)', (x: Row) => holdout.has(x.id)]] as const) {
  if (!runs.some((r) => r.rows.some(pick))) continue;
  lines.push(`## ${title}`, '', '| Model | Shown | Match | Wrong-but-shown | Good of guessable | Shown on no-guess | Errors |', '|---|---|---|---|---|---|---|');
  for (const r of runs) {
    const rows = r.rows.filter(pick);
    const s = score(rows, (x) => x.shown !== null);
    lines.push(`| ${r.name} | ${s.shown}/${s.n} (${pct(s.shownRate)}) | ${s.good}/${s.n} (${pct(s.match)}) | ${s.wrong}/${s.shown} (${pct(s.wrongShown)}) | ${pct(s.goodOfGuessable)} | ${s.shownOnNoGuess} | ${rows.filter((x) => x.error).length} |`);
  }
  lines.push('');
}
lines.push('## The confidence floor swept (main set; same answers, no new calls)', '', '| Model | Floor | Shown | Good | Wrong | Wrong-but-shown |', '|---|---|---|---|---|---|');
for (const r of runs) for (const th of [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]) {
  const s = score(r.rows.filter((x) => !holdout.has(x.id)), (x) => !!x.rawGuess && x.vetted && x.confidence !== null && x.confidence >= th && parseNextAsk(JSON.stringify({ next: x.rawGuess, confidence: x.confidence }), th) !== null);
  lines.push(`| ${r.name} | ${th} | ${s.shown} | ${s.good} | ${s.wrong} | ${pct(s.wrongShown)} |`);
}
lines.push('', '## Wrong guesses that were shown', '');
for (const r of runs) for (const x of r.rows.filter((x) => x.shown && x.verdict !== 'same')) lines.push(`- ${r.name} / ${x.id}${x.twist ? ' (twist)' : ''}${holdout.has(x.id) ? ' (held out)' : ''}: shown ${JSON.stringify(x.shown)} @${x.confidence}, real ${JSON.stringify(x.next)} (${x.judgeWhy})`);
const md = lines.join('\n') + '\n';
console.log(`\n${md}`);
const outDir = resolve(ROOT, opt.out!);
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
writeFileSync(join(outDir, `${stamp}-next-ask-${opt.label}.md`), md);
writeFileSync(join(outDir, `next-ask-${opt.label}.json`), JSON.stringify({ judge: opt.judge, floor: NEXT_ASK.minConfidence, runs }, null, 1));
console.log(`Written: ${join(opt.out!, `${stamp}-next-ask-${opt.label}.md`)}`);
