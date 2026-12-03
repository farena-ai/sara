# Platforms and foundations

Open a project's page ([PROJECT_PAGE.md](PROJECT_PAGE.md)). **Platforms and foundations** has
seven cards, on two tabs (Builds and installers and App stores on **Ship**, the rest on **Build**): Toolchain, Builds and installers, Design system, Data and API, Secrets, App stores, and
Import an existing project. They are the owner's only: household members and the demo don't see
them, and her tools for them are left out of their chats.

Anything that installs a program, or runs a build on another computer, waits for your OK. Program
installs use the same card as Settings → Other programs. A build on your Mac or a Linux box puts a
card in the project's *Shipping: <project>* chat, with Allow and Deny on the page too.

## Toolchain

- What the project needs comes from its files (package.json, Cargo.toml, go.mod, a .csproj, Gradle,
  Xcode, pubspec.yaml, app.json) and from the brief's kind and stack.
- Each program shows **Ready**, **Missing**, **Too old** or **Not checked**, with the version found.
- **Install it for me** shows the approval card first. It covers Git, Node.js, Python, the .NET SDK,
  Rust, a Java JDK, Go and Android Studio (winget on Windows, Homebrew on a Mac, the package manager
  on Linux). Others (the Visual Studio C++ tools, the Windows SDK, WiX, WebKitGTK, Flutter) show the
  link and the lines to run.
- Signing and packaging tools are marked *only for signed releases*. They don't count as missing.
- **Developer tools** (under the list): the .NET SDK, Rust and the Tauri build packages of this
  server. On Linux they come with the install and once with the update; the card says *Installed
  with the update on (date)*, or why not (switched off, not enough disk, a tool that failed), with
  one line per tool. **Install developer tools** (or **Check and repair**) shows the approval card,
  then the server installs them in the background. On Windows and macOS the same button installs the
  .NET SDK and Rust with the program installer; in Docker it shows the build line. See
  [INSTALL.md](INSTALL.md#developer-tools-for-app-projects).
- **Mac build server**: pick your Mac (an SSH server from Settings → Projects & building → Servers over SSH) and press **Check the
  Mac**. One read-only command reports Xcode, CocoaPods, notarytool, the macOS version and how many
  code-signing identities its keychain has. Their names are never read.

Group C's previews call `toolchainStatus(app, projectId)` and `toolchainMessage(status, ids)`, in
`src/platform/toolchain.ts`, to say what is missing.

## Builds and installers

- **Add from a template** offers the recipes that fit the project:
  - Electron or Tauri for Windows, Mac and Linux
  - Expo or Gradle for Android, Expo or Xcode for iOS
  - .NET with MSIX and MSI (WiX)
  - Cargo, Go and Flutter
  - a web build, a browser extension zip
  - a notarized DMG, AppImage and .deb
- **Write your own recipe** takes:
  - a name, a kind (build or installer) and what it is for
  - where it runs: this computer, or another computer over SSH with the folder used there
  - the commands, one per line
  - the result-file patterns, like `dist/*.exe` or `build/**/*.dmg`
- **Run** on this computer starts at once as a background job. On another computer, the last commit is
  packed with `git archive` and copied there, unpacked, and the commands run in that folder. The
  result files are then copied back. This only happens after you allow the card.
- Each build keeps its log and its result files under Sara's data folder, never in git. Download them
  from **Latest builds**. **Stop** ends a running build.
- The project's **Secrets** are in the environment of the commands. A signing password can be read
  from there (or from the Mac's keychain). It is never typed into a recipe.
- **Signing checklist (yours)** lists, per recipe, what needs your own identity:
  - a code signing certificate in the Windows store
  - a Developer ID certificate and a notarytool keychain profile you make once on the Mac
  - your Apple Developer account in Xcode
  - an Android upload keystore you keep yourself

  Sara never handles these passwords.

## Import an existing project

- **From**: a full folder path on this computer, or a git address (https, `git@…`, `ssh://…`).
- **How**: *Copy it* leaves your folder untouched (dependencies and build folders stay behind; the git
  history comes along). *Work in place* links the folder, so her changes are made in your files. A git
  address is cloned.
- You get:
  - a new project with a workspace and its own coding chat
  - a tour posted in that chat: the main folders, where to start reading, how to run it and its tests
  - the brief's kind and stack filled in from the files
  - her other guesses (the goal from the README, who it is for) added as **unconfirmed assumptions**
    on the Brief tab for you to confirm or correct

## Design system

- Colours (primary, secondary, accent, background, surface, text, muted text, success, warning,
  danger), fonts, the text size and step, the spacing unit, three corner sizes and short notes per
  component.
- **From a screenshot** reads the colours of a PNG or JPEG. **From the references** uses the colour
  codes in the brief's reference notes and the first picture there.
- **Write the token files** puts `design/tokens.css`, `tokens.json`, `tokens.js` and `preview.html`
  in the workspace. The same tokens serve web, phone (React Native, Flutter) and desktop code.
- The preview on the page is its own sandboxed page: no scripts, nothing loaded from outside.
- In the project's chats she gets a short version of it and uses the tokens instead of new colours.

## Data and API

- **Tables**: one per line, `users: email text required unique, team_id int -> teams.id`. The types
  are id, text, int, real, bool, date, datetime, json and uuid. The diagram is drawn with Mermaid.
- **From the brief** starts a table for each glossary term.
- **Write the next migration** writes only what changed since the last one, as
  `db/migrations/0001_name.sql`. Removed columns or tables are written as comments for you to check.
  - With Prisma: a `prisma/schema.prisma` the first time, after that `prisma/models.generated.prisma`
    to copy from (your schema is never overwritten).
  - With Drizzle: `db/schema.ts`.
- **API**: **Make from the tables** gives list, one, add, change and remove for each table.
  **Write the mock files** writes `mock-api/` (the spec, an OpenAPI outline and a mock server with
  no packages).
- **Run in the preview** starts the mock server as a background job and opens it in the live preview.

## Secrets

- A name (capitals, digits, `_`), a value and a note. The value is kept encrypted in the vault and never
  shown again; type a new one to replace it.
- Her commands, jobs and builds in this project's chats get them in their environment. What a command
  prints has the values replaced by `***`.
- **Write .env.example** writes the names only, keeping names already in the file.
- When she commits, the added lines are checked. A commit that contains a secret's value is refused,
  and she is told to read it from the environment instead.
- She sees only the names. To add one she asks you to type it here, never in the chat.

## App stores

- **Draft from the brief** fills the Google Play and App Store text from the brief's goal, audience and
  must-haves, within each store's limits (the counter shows them). Read it through and **Save**.
- **Privacy scan** reads the dependencies, AndroidManifest.xml, app.json and Info.plist for location,
  camera, contacts, microphone, analytics, crash reports, ad identifiers, sign-in, purchases and
  health. Each finding is added to the brief as an unconfirmed assumption. Confirm them before you
  answer the stores' privacy forms.
- **Screenshots** in the store sizes come from pictures you pick, the running live preview, or the
  Android emulator (adb). Each picture is fitted onto the design system's background and saved in
  `store/screenshots/<size>/`.
- **Before review** checks the listing, the privacy and support addresses, the privacy answers, the
  screenshots, the icon and the version. Your own steps are marked **Yours**:
  - a signed build
  - the store accounts
  - the content rating
  - submitting

  She never submits.

## In chat

| Tool | What she does | Asks first? |
|---|---|---|
| `toolchain_check` | The doctor's list; `mac: true` checks the Mac too | No |
| `toolchain_install` | Installs one missing program, or `devtools` for the whole developer tools step | Yes |
| `build_recipes` | Lists, suggests from templates, adds, changes or removes recipes, and shows the signing checklist | No |
| `build_run` | Runs a recipe, or looks at a build | Yes |
| `project_import` | Imports a folder or git address, or shows the tour | Yes |
| `design_system` | Shows, sets, makes from the references, or writes the token files | No |
| `data_model` | Shows, sets, starts from the brief, draws the diagram, or writes the next migration | No |
| `mock_api` | Shows, sets, makes from the tables, or writes the files | No |
| `mock_api_run` | Starts the mock API in the preview | Yes |
| `project_secrets` | Lists names, writes .env.example, or asks you to add one (never values) | No |
| `store_helper` | Drafts and saves the listing, runs the privacy scan, makes screenshots, or shows the checklist | No |
