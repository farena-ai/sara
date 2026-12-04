# Reviews, CI fixes and release checks

Tools for shipping code safely. Anything that posts on GitHub or GitLab, re-runs CI, installs a
program or installs a project's packages waits for your OK first, on an approval card. Nothing here
adds a CI job or a GitHub Action to your repositories, and no paid service is used.

## Pull requests and merge requests

- **GitLab**: Settings → Connections → GitHub, under *GitLab merge requests*. Paste a GitLab token
  (and your GitLab's address if it is not gitlab.com) and press Save. A merge request link
  (`https://gitlab.com/group/name/-/merge_requests/7` or `group/name!7`) then works like a pull
  request link: ask Sara to review it in chat.
- Each comment in a review has a severity (must fix, should fix, nit). **Fix it** next to a comment
  opens a coding chat in that project on a new branch (`review-fix-<n>`). Nothing is pushed.
- **Re-check after each push** (on by default) reviews the pull request again when new commits
  arrive, and says what changed since the last review. It stops after 14 days, or when the pull
  request is merged or closed.
- Posting the review on GitHub or GitLab happens only after you press Allow.

## CI

- A red CI run on the project page (Ship tab → CI) has **Re-run failed jobs**. It uses your GitHub
  token and asks first.
- **Watch this PR until green**: ask in chat ("watch PR 12 until it is green") or use the CI card.
  Sara looks every 5 minutes for up to 7 days. Green: you get a notice. Red: a notice with the end of
  the failing log, **Ask her to fix it** and **Re-run failed jobs**.

## Packages

- NuGet (.NET) projects are checked next to npm, pip, Cargo and Go: out-of-date and known-vulnerable
  packages from `dotnet list package`.
- An upgrade branch adds a short note to the changelog (each package with its old and new version)
  and puts the same lines in the commit message.

## Before you release

On the project page, Ship tab → **Before you release** → Check now:

- a secret scan of every file in git (keys and passwords written into code; only the first characters
  are shown),
- semgrep's code scan, when installed (**Install it for me** asks first),
- packages with known problems,
- an SBOM (CycloneDX 1.5) of everything the project uses, to download.

It runs here, at most 10 minutes, on 2 cores. The release draft shows the result of the last check.
In chat: "run the security check".

## API docs and tour

Project page → Build tab → **API docs and tour**. Make them now builds docs from the code in the
style of the stack (TypeDoc for TypeScript, rustdoc for Rust, DocFX for C#, pydoc for Python), with
the project tour and its diagram. After that, they are made again after each merge to the main
branch (switch off with the checkbox). **Write to docs/API.md** saves them in the project.

## Import with a health report

Import an existing project with *Then install what it needs, run its tests and write a health
report* ticked. Sara detects the stack, asks before installing, runs the tests (15 minutes at most,
on 2 cores) and writes a short **Health report**: toolchain, install, tests, packages, secrets,
README, licence, CI and recent activity. **Check again** runs it once more.

All of this is for the owner only. Household members and guests do not see these cards or tools.
