# Shipping code

Settings → Projects & building → **Shipping code**. Pick a project (one of your
workspaces) and you get five cards. Each is off or empty until you set it up. Anything that pushes,
publishes, deploys, updates packages or runs a command on a server waits for your OK: a card in the
project's own *Shipping: <project>* chat, with Allow and Deny on the page too.

## CI (GitHub Actions)

- Turn on **Watch CI for this project**. The repository comes from the project's `origin` remote on
  github.com (or type `owner/name`); the branch is `main` unless you change it.
- She looks at the newest finished runs every 15 minutes on her usual timer, with your GitHub access
  (Settings → Connections → GitHub). No model call, no CI minutes.
- A new red run: a notice in the Shipping chat (and on your phone) with the end of the failing job's
  log and **Ask her to fix it**, which opens a coding chat in that project with the log. Green again is
  said once. The first look only notes where things stand.
- A repository watched here is left out of the older repository-wide CI watch, so you hear once.

## Packages

- **Check now** runs the package managers' own read commands: `npm outdated` and `npm audit` (needs a
  `package-lock.json`); `pip list --outdated` in the project's `.venv` and `pip-audit` if installed;
  `cargo audit` if installed. Nothing is installed. The list shows severity and the advisory link.
- **Check every week**: a notice only when something is out of date or has a known problem.
- **Update on a branch and run the tests** (your OK first): a new branch `packages-update-<date>`,
  `npm update` (and `npm audit fix` when the last check found problems) or `cargo update`, the
  project's own checks (`npm run check`, `npm test`, `cargo test` or pytest), a commit on that branch,
  then back to the branch you were on. Merge it when you're happy. It refuses a project with
  uncommitted changes.

## Release

- A recipe per project: which part of the version goes up, the changelog file, the tag prefix, and
  what publishing does (push the branch and the tag; a GitHub release with the notes).
- The draft shows the current and next version (from `package.json`, `Cargo.toml`, `pyproject.toml`
  or `VERSION`), the commits since the last tag and notes drafted from them (New, Fixed, Changed).
  Edit the notes, then **Make the release here**: the version is written, the notes go on top of the
  changelog, then a commit and a tag. Nothing leaves your computer.
- **Publish** (your OK first) pushes and makes the GitHub release. It never force-pushes; your GitHub
  token is only used for github.com.

## Deploy

- Named targets: one of your servers from *Servers over SSH*, the commands (one per line), a health
  check address and a rollback command.
- **Deploy** (your OK first) runs the commands in order and stops at the first that fails, then opens
  the health check address. **Roll back** runs only the rollback command, also after your OK. Every
  run is kept with its output.
- More kinds (a systemd service or containers on your server, Cloudflare Pages, Fly, Vercel), cost
  notes and preview addresses per branch: [DEPLOY_TARGETS.md](DEPLOY_TARGETS.md).

## Uptime checks

- An address checked every 5, 15, 30 or 60 minutes. The check follows the same rules as any address
  you type: public addresses only, every redirect checked, size and time limits.
- When it stops answering you get a notice with **Start a fix**; when it is back, one more.
- Optionally a log on one of your servers: after your OK she reads only the end of that one file
  (`tail -n 200`) on each round and tells you about new lines with words like error or exception.
  Changing the server, path or words asks again.

## In chat

Ask "is CI green on the shop?", "check the packages", "draft the next release", "release a patch and
publish it", "deploy the shop to the web box" or "watch https://example.com every 5 minutes". The
tools that act ask first. Household members, the demo and other apps can't use any of this.
