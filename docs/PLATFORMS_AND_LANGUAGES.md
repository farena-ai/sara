# Phones, games, notebooks and language packs

This page covers four things on a project's **Build** tab:

- the phone emulator,
- the language packs,
- the checks for WoW addons and Godot games,
- notebooks.

Each one runs the project's own files on this server. Each run has a time limit and a cap on processor cores. Every install waits for your OK on the usual approval card.

Only the owner sees these. Household members and the demo get "This is only for the owner of this server."

The limits are in **Settings → Projects & building → Debugging and profiling**, under *Phones, games and notebooks*:

| Setting | Default | Range |
| --- | --- | --- |
| Allow the phone emulator | off | |
| Minutes the emulator may run | 20 | 5 to 120 |
| Memory for the emulator (MB) | 2048 | 1024 to 8192 |
| Minutes a notebook may run | 10 | 1 to 60 |
| Minutes a game check or export may take | 15 | 1 to 60 |
| CPU cores for these at most | 2 | 1 to 8 |

On Linux, a run is pinned to those cores and runs at a lower priority (taskset and nice). Its thread counts are capped as well. A run that hits its time limit is stopped and says so. Runs show in the jobs strip, where Stop works.

## Phones

**Starters.** New projects can start from:

- **Expo app**: try it with Expo Go on your phone.
- **React Native app** (`react-native-app`): a plain React Native 0.76 app. `npm run native` adds the android/ folder once.

**Phone emulator.** This card shows on the Build tab of Expo, React Native, Android, Flutter and Tauri projects. It is off until you turn on *Allow the phone emulator*. It needs three things on the server:

- the Android SDK: the Toolchain card installs it,
- the emulator package,
- one virtual phone (an AVD). The card shows the two lines to run if the emulator package or the phone is missing:

```
sdkmanager "emulator" "platform-tools" "system-images;android-35;google_apis;x86_64"
avdmanager create avd -n Pixel -k "system-images;android-35;google_apis;x86_64" -d pixel_7
```

**How it runs.** The emulator runs without a window. It has no audio and no snapshot saves, and it draws with software (the server has no GPU). It uses at most the cores and memory you set, and only one runs at a time.

**Where it can't run.** A server without `/dev/kvm` (hardware acceleration) is told so in plain words. On those servers, use a real phone with USB debugging, or Expo Go.

**Installing your app.** *Install the app on it* installs the newest APK the project built (`adb install -r`, two minutes at most).

**Turning it off.** Switching *Allow the phone emulator* off stops a running emulator. So does a restart of Noetrel.

**Tauri mobile.** The Android recipe for Tauri is offered in *Builds and installers* only on a Linux server that has WebKitGTK 4.1. Any other server gets the reason instead:

- this Linux has only WebKitGTK 4.0 (a newer Linux is needed),
- WebKitGTK 4.1 is not installed yet,
- this computer is not a Linux server.

## Language packs

The Toolchain card lists **Language packs**: Go, Java, Kotlin, PHP and Python. Each pack shows:

- whether it is ready, missing, too old or installing,
- its version,
- whether its language server is there.

**Installing a pack.** Tick the packs you want and press *Install the ticked packs*, or use *Install it for me* on a toolchain line. The usual approval card follows; how the install happens depends on the computer:

- **A Linux server with the root helper:** the packs install in the background, the way the .NET and Rust tools do. The root updater runs `install-devtools.sh --langs …` as a capped systemd unit (CPUQuota 200%, two hours at most). Kotlin comes through snap when the server has it; otherwise Gradle brings Kotlin into each project.
- **Windows or macOS:** the program installer installs them one at a time (winget or Homebrew).
- **Docker:** the card shows the line to rebuild with, for example `SARA_LANG_PACKS="go php" docker compose build`.

**Not offered.** Swift is not offered (it needs a Mac). Nothing else here needs a Mac either.

**Kotlin editing.** Kotlin files open with `kotlin-language-server` when it is installed.

## Games

**WoW addons.** The `wow-addon` starter gives you:

- a `.toc` named after the project,
- `Core.lua` and `Commands.lua`,
- a `.luacheckrc` that lists the WoW API,
- plain Lua tests: `lua tests/run.lua` with stand-ins for the game, printing ok / not ok lines.

**Game checks card.** In an addon project, this card shows the addon's `.toc` and two buttons.

*Lint the addon* checks the `.toc`:

- the Interface version, the Title,
- the folder name, the SavedVariables,
- the files it lists, including missing ones, wrong letter case, and Lua files the `.toc` never loads.

It then lints the Lua with the first tool it finds:

- **luacheck** (Lua 5.1 and the WoW globals, or the project's own `.luacheckrc`),
- else **luac -p** (syntax only),
- else a light check for globals that leak.

*Run the tests* runs `busted` when there is a `spec/` folder, else `lua tests/run.lua`.

**Godot.** The `godot-game` starter is a small Godot 4 game. It has:

- the game logic in its own file, with tests,
- export presets for Linux, Windows and the web.

*Export* on the Game checks card runs Godot without a window (`--headless --export-release`, or `--export-debug` when *Debug build* is ticked). It runs in the background, and an export path outside the project is refused. If Godot's export templates are missing, the card says so in plain words.

## Notebooks

**Starter.** The `data-analysis` starter has:

- a notebook with charts (pandas and matplotlib),
- its logic in `lib.py`, with unittest tests,
- a CSV file to start from.

**Notebooks and charts card.** The card lists the project's notebooks, at the top and in `notebooks/`. To use it:

- **Install Jupyter**, if asked. This puts a private copy in the data folder: jupyter, nbconvert, ipykernel, pandas and matplotlib, about 300 MB. It needs your OK.
- **Run it** runs the notebook on this server (`jupyter nbconvert --execute --inplace`). The kernel's time limit and core cap come from Settings.
- **Show the charts** shows the charts the notebook drew, and any cell errors.
- **Turn into an app** writes `<name>-app/` next to the notebook. It holds a small Streamlit app (`app.py`) made from the notebook's code cells, its `requirements.txt` and a README. Run it with `streamlit run <name>-app/app.py`.

## In chat

She has four tools for this, all for the owner only:

- `phone_emulator`: the state; start (after your OK), stop, and install the APK (after your OK).
- `language_pack`: the state; installs after your OK.
- `game_check`: lint and test a WoW addon, and export a Godot preset (after your OK).
- `notebook_kernel`: the kernels, the notebooks and their charts; run a notebook or install Jupyter (after your OK), and turn a notebook into an app.

For example, Alex can say "lint my addon" or "run the sales notebook and show me the charts".

## For developers

| Part | Files |
| --- | --- |
| Server | `src/langs/` (store, run, mobile, packs, game, notebooks) |
| Routes | `src/routes/langs.ts` (`/api/langs`) |
| Tools | `src/tools/langs.ts` |
| Feature | `src/features/langs.ts` |
| Web | `web/langs.js`, `web/langs.css` |
| Linux packs | `deploy/lib-devtools.sh` (`dt_install_langs`), `deploy/install-devtools.sh --langs`, the `langs` request in `deploy/sara` |
| Docker | `SARA_LANG_PACKS` build argument |
| Tests | `test/t212g-*.test.ts` |
