# Programs add-ons need

Some add-ons need a program on the computer where Sara runs: the Playwright and Chrome DevTools
tool servers need **Google Chrome**, MarkItDown and Qdrant need **uv**, GitHub's tool server needs
**Docker**, the npm-based ones need **Node.js**, Blender's needs **Blender** (and uv). Sara shows what
is missing and can install it for you with this system's normal installer.

Developer tools for app projects (the .NET SDK, Rust and the Tauri build packages) are a separate
step: on Linux they come with the install and the update, and a project's Toolchain card installs
them on request ([INSTALL.md](INSTALL.md#developer-tools-for-app-projects)). The .NET SDK entry is
the current LTS (winget `Microsoft.DotNet.SDK.10`).

## Where you see it

- **On the tool server's card** (Settings → Skills & tools → Get more → an item → Get): *It needs: node
  (found) · Google Chrome (not found)* with **Install it for me** next to anything missing.
- **Settings → Skills & tools → Other programs (MCP) → Programs add-ons need**: every program Sara knows,
  found or not (with its version), and the same button.

## What happens when you press Install it for me

1. **A card with the exact commands**, before anything runs: where the program comes from (for
   example *winget, Microsoft's package manager: package Google.Chrome*), each command line, each
   download with its checksum, and whether Windows may ask you to allow it (a User Account Control
   prompt) or the command runs with `sudo`.
2. **Install**: the progress shows the step, the installer's last lines and **Stop** (it ends the
   installer at once). After 20 minutes it is stopped on its own.
3. **The check**: Sara looks for the program again. On the tool server's card, the needs line then
   says *found* and the button reads **Continue install**.

| Computer | How Sara installs |
|---|---|
| Windows | `winget install --id <package> --exact --source winget` (Google.Chrome, astral-sh.uv, OpenJS.NodeJS.LTS, Python.Python.3.12, BlenderFoundation.Blender, Gyan.FFmpeg) |
| macOS | Homebrew, if it is installed (`brew install uv`, `brew install --cask google-chrome`, …) |
| Linux | The system's package manager (apt, dnf/yum, zypper, pacman); Chrome from Google's own repository; uv and Node.js from the vendor's official archive, checked against a pinned sha256 |

Sara never pipes a downloaded script into a shell, and only ever runs commands from its own list:
nothing you type and nothing from a web page becomes part of a command.

## When Sara can't install it

The card then says why and shows the steps to do it yourself, with a link to the vendor's page:

- **Docker on Windows and macOS**: install Docker Desktop yourself (it needs its licence accepted and
  often a restart), start it, then press **Check again**.
- **Linux without administrator rights**: if Noetrel runs as an ordinary user and `sudo` would ask for a
  password, Sara shows the exact commands to run in a terminal. uv and Node.js can still go into your
  own `~/.local` folder; tool servers in the Linux sandbox may not see programs there.
- **No winget, no Homebrew, an unsupported system or processor**: the vendor's page.
- **Blender**: after Blender is installed, its add-on is switched on inside Blender (Edit →
  Preferences → Add-ons → Install from disk, then Connect in its side panel).

## npm packages she finds missing

When a project is missing a package (`Cannot find module 'express'`) or a tool server's npm package
should be there before it starts, she can install it with the `npm_install` tool. Her approval card
shows the exact command, the package, its exact version and who published it (read from the npm
registry before anything runs), and where it goes:

- **A project**: `npm install <name>@<version> --prefix <folder> --save-exact` in a folder of her
  workspace, run like her other commands (the same sandbox and network rules). It is added to
  that folder's package.json.
- **A tool server**: the package its Store recipe or settings name (`npx -y <name>@<version>`) goes
  into that server's own folder, where npx finds it without downloading it; the server is started
  again.

Never a global install (`-g`): npm is told `global=false` and an explicit folder every time. The
name is checked first: a tool server only gets the package its recipe names, at that version; npm
must answer for exactly that name; a new name that only looks like a known package (`expresss`,
`@someone/lodash`) is said on the card, which then always asks. A failure is said plainly (no such
package or version, no internet, permission denied, a version clash with the project). Program
installs set to *Off* stops these too. Each install is one audit row (`prereq.npm`).

## Who can do this

Only the owner, in the web app. Household members, the demo and apps signed in with a device code
can't. **Program installs** (on the same page) is *Ask first* (default: the card, then Install),
*Allowed* (one click starts it; you still see every command) or *Off*. An admin can pin it to *Ask
first* or *Off* for the whole server (Household → Policy → Program installs, see
[AUDIT_AND_POLICY.md](AUDIT_AND_POLICY.md)). Every install, refusal, stop or failure is one row in
the audit trail (`prereq.install`: the program, the method and the outcome).

**Private local mode** is on? Installing needs the internet: the card says so and Sara won't run it
until you turn *Nothing leaves this computer* off for the install (then turn it on again).
