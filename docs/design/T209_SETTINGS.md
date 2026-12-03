# T209 C: the Settings pass (before and after)

**Owner (2026-12-03):** "make sure the settings page is still the easiest form of use for a user while keeping
it neat and tidy but fully functional with the links under the right headings for ease of use."

## What was wrong

- T207 and T208 put every project setting on one page, **Coding projects**, under a *Coding* sub-heading of
  **Skills & tools**: the dev log and project time, Shaping what you want, Project view and budgets, the
  workspace list, the loop guard, the sandbox, the security pass, the threat model, the red team, and Shipping
  code as a section underneath. About 45 controls on one scroll, and the project defaults also apply to
  document projects, which are not "coding".
- Skills & tools was at the cap of 10 rail entries, half of them coding pages.
- Group lines on the home were out of date: *You* did not mention Your day, Automations or What Sara knows;
  *Skills & tools* promised coding.
- A few texts sent people to the wrong place: Google pages "under Skills & tools" (they are in Connections),
  ComfyUI "Tool servers" (now Other programs (MCP)).

## The structure: 7 groups + Household

Rail entries for the owner (a merged page is a section of its host; tiles live in Apps and services).

| Group | Before | After |
|---|---|---|
| Sara (9) | Name and personality, Relationship, Look, Pictures from her, Voice, Hey Sara, Calls from her, Companions, At work | same |
| You (10) | About you, Appearance, Briefing and reminders (+ Leave-by, When it comes up), Tickers, Automations, Your day, My details (+ Car and house upkeep), Business details, What Sara knows, Adult mode | same pages; the group line now names your day, automations and what Sara knows |
| Models & usage (5) | Default model, Which model does what, Providers and plans (+ Subscriptions), On this computer, Usage and costs (+ A limit for each reply) | same |
| Connections (5) | Apps and services (chat apps, mail, Google, GitHub, Home Assistant, Spotify, Tailscale, to-do sync, web search, data sources, other apps and agents, webhooks), Devices and sign-in, Phone and notifications (+ iPhone Shortcuts), This computer, Computer use | same |
| Skills & tools | 10: Get more, Skills, Plugins, Other programs (MCP), Tools and approvals, Library, *Coding:* Coding projects (+ Shipping code), Check her edits, Keep going and repeats, Servers over SSH | 6: Get more, Skills, Plugins, Other programs (MCP), Tools and approvals, Library |
| **Projects & building** (new, 7) | (the Coding sub-heading above) | **Project defaults** (new page: dev log and project time, Shaping what you want, Project view and budgets, a Developer tools line), **Coding projects** (your projects first, then how she is while you code), Check her edits, **Code safety checks** (new page: loop guard, sandbox, security pass; threat model and red team under More options), Keep going and repeats, **Shipping code** (its own page again), Servers over SSH |
| Privacy & system (7) | Safety check-up, Privacy, Backups, Move in and export (+ 2), Health (+ 3), Updates, Reports (+ Action timeline) | same |
| Household (7) | People on this server, Policy, Audit trail, Retention and legal hold, Trust report, Usage reports, Shared links (members: Your account, Usage reports, Shared links) | same |

The group's name opens its first page, so *Projects & building* opens Project defaults. A member never sees the
group (all seven pages are the owner's).

## What did not change

- **Every setting keeps its id, storage key, loader and saver.** The sections moved between pages; the controls
  inside them are the same lines. `showSettingsTab` loads each page's own part (Coding projects: the project
  list and dials; Project defaults: dev log, intent and project view; Code safety checks: sandbox, security,
  threat model, red team; Shipping code: its panels), and `SETTINGS_SAVERS['pj-safety']` saves what
  `'ab-projects'` saved before.
- Page ids are the same (`ab-projects`, `ab-shipping`, `ab-precise`, `ab-persist`, `ab-ssh`); two are new
  (`pj-defaults`, `pj-safety`). Old links (`#view=settings:ab-projects`, the checklist, Today, tours, Story)
  open the page they did.

## Page by page

- Every page has its one intro line (tips.json `pages`) and at least two How do I…? answers; the two new pages
  got theirs (the dev log answer moved from Shipping code to Project defaults, the sandbox answer from Coding
  projects to Code safety checks).
- The rarer options of a long page fold under **More options** (the owner's words; the fold was called
  Advanced). Code safety checks folds the threat model and red team.
- Code safety checks and Project defaults draw each block as its own card with its heading
  (`BLOCK_CARDS` in web/settings-look.js), so On this page lists them.
- Search: the new pages have their words (dev log, standup, project time, simple view, toolchain, developer
  tools, .NET, Rust, Tauri, Xcode; sandbox, security pass, threat model, red team, loop guard). Every page is
  found first by its own title (test/t209c-settings.test.ts).
- Every "Settings → Skills & tools → <moved page>" text (her error messages, the guide, tips, docs) now says
  Projects & building, in all six languages; the Google and ComfyUI paths point at Connections and Other
  programs (MCP).

## Tests

`test/t209c-settings.test.ts` (structure, no lonely groups, controls on the right page, loaders per page,
search words, intro lines and answers, no stale paths, block cards and the fold). Pinned lists updated:
phase128b (groups, rail entries 56, merges 13), phase114d and v3-design (group order), settings3-structure
(13 merged pages, no sub-heading), ui-cleanup (95 pages), the PL2d fixture (the coding tour's line).
