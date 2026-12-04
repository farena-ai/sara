# shellcheck shell=bash
# T209 A: developer tools for app projects on a Linux server, so a .NET, Rust or Tauri project builds
# "from the go": the .NET SDK (current LTS, dotnet-install.sh into /opt/dotnet, linked as
# /usr/local/bin/dotnet), Rust through rustup (stable, minimal profile) for the instance's own service
# user (in its home, the data folder) and the Tauri Linux build packages. Node.js (npm, npx for
# Expo/Electron starters) is already there with Noetrel; it is only checked.
#
# Sourced by deploy/install-devtools.sh (which install.sh, `sara devtools` and the toolchain doctor's
# "Install developer tools" run). Every step is idempotent (what is there is skipped), logs one line
# per tool and never fails the caller: a failure is recorded in the status file the toolchain doctor
# reads (src/devtools.ts), never an error of the Noetrel install or update (no false failures).
#
# Tests (test/t209a-devtools.test.ts) run it with DT_DRY=1 (commands are printed, never run) and
# DT_FAKE_* facts, so nothing is installed and nothing needs root:
#   DT_FAKE_PM=apt-get|dnf|pacman|zypper|none   the package manager
#   DT_FAKE_FREE_KB=N                           free space (KB) where the tools go
#   DT_FAKE_DOTNET=10.0.100|none                the .NET SDK already there
#   DT_FAKE_RUST=1.91.0|none                    cargo already there for the service user
#   DT_FAKE_PKGS="pkg pkg"                      system packages already installed
#   DT_FAKE_FAIL="dotnet rust tauri"            these steps fail
#   DT_FAKE_UNAVAIL="pkg pkg"                   system packages the package manager doesn't have
#   DT_FAKE_ERR="text"                          the error a failing step prints
#   DT_FAKE_HANG=rust                           this step hangs (a few seconds)
#   DT_FAKE_ARCH=x86_64|aarch64|armv7l          the CPU

# The space the tools need (about 2 GB on disk, a bit more while unpacking).
DT_NEED_KB=$((3 * 1024 * 1024))
DT_DOTNET_DIR="${DT_DOTNET_DIR:-/opt/dotnet}"
DT_DOTNET_LINK="${DT_DOTNET_LINK:-/usr/local/bin/dotnet}"
DT_DOTNET_URL=https://dot.net/v1/dotnet-install.sh
DT_RUSTUP_URL=https://sh.rustup.rs

dt_log() { printf '\033[1;35m[%s]\033[0m %s\n' "${DT_NAME:-sara}" "$*"; }
dt_warn() { printf '\033[1;33m[%s]\033[0m %s\n' "${DT_NAME:-sara}" "$*" >&2; }

# Runs a command, or prints it in a dry run. A dry run fails the step named in DT_FAKE_FAIL.
# dt_run STEP cmd args...
dt_run() {
  local step=$1
  shift
  if [[ "${DT_DRY:-0}" == 1 ]]; then
    if [[ -n "${DT_TRACE:-}" ]]; then printf 'would run: %s\n' "$*" >>"$DT_TRACE"; else printf 'would run: %s\n' "$*"; fi
    # (tests: a step that hangs, to stop it the way the 2-hour limit does)
    if [[ -n "${DT_FAKE_HANG:-}" && "$step" == "$DT_FAKE_HANG" ]]; then sleep 8 & wait $!; fi
    [[ " ${DT_FAKE_FAIL:-} " != *" $step "* ]]
    return
  fi
  "$@"
}

# ---- Facts ---------------------------------------------------------------------------
dt_pm() {
  if [[ -n "${DT_FAKE_PM:-}" ]]; then [[ "$DT_FAKE_PM" == none ]] || echo "$DT_FAKE_PM"; return 0; fi
  local m
  for m in apt-get dnf pacman zypper; do
    if command -v "$m" >/dev/null 2>&1; then echo "$m"; return 0; fi
  done
}
dt_arch() { echo "${DT_FAKE_ARCH:-$(uname -m)}"; }
# Free KB on the emptiest of the places the tools go (the data folder, /opt, /usr).
dt_free_kb() {
  if [[ -n "${DT_FAKE_FREE_KB:-}" ]]; then echo "$DT_FAKE_FREE_KB"; return; fi
  local min="" p f
  for p in "$@" /opt /usr; do
    [[ -e "$p" ]] || continue
    f="$(df -Pk "$p" 2>/dev/null | awk 'NR==2 {print $4}')"
    [[ "$f" =~ ^[0-9]+$ ]] || continue
    if [[ -z "$min" || "$f" -lt "$min" ]]; then min=$f; fi
  done
  echo "${min:-0}"
}
# The newest .NET SDK there (version), or nothing.
dt_dotnet_version() {
  if [[ -n "${DT_FAKE_DOTNET:-}" ]]; then [[ "$DT_FAKE_DOTNET" == none ]] || echo "$DT_FAKE_DOTNET"; return 0; fi
  local d
  for d in "$DT_DOTNET_DIR/dotnet" "$(command -v dotnet 2>/dev/null || true)"; do
    [[ -n "$d" && -x "$d" ]] || continue
    DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 "$d" --list-sdks 2>/dev/null | awk '{print $1}' | sort -V | tail -1
    return 0
  done
}
# cargo's version for the service user (home $1), or nothing.
dt_rust_version() {
  if [[ -n "${DT_FAKE_RUST:-}" ]]; then [[ "$DT_FAKE_RUST" == none ]] || echo "$DT_FAKE_RUST"; return 0; fi
  local c="$1/.cargo/bin/cargo"
  [[ -x "$c" ]] || return 0
  # 3.81: her own rustup folders (cargo is rustup's proxy; run as root it looked in root's and
  # printed nothing, so the Toolchain card showed Rust with no version).
  ( cd / && HOME="$1" RUSTUP_HOME="$1/.rustup" CARGO_HOME="$1/.cargo" "$c" --version 2>/dev/null ) | awk '{print $2}'
}
# Is system package $2 installed (package manager $1)?
dt_pkg_present() {
  if [[ -n "${DT_FAKE_PKGS+x}" ]]; then [[ " $DT_FAKE_PKGS " == *" $2 "* ]]; return; fi
  case "$1" in
    apt-get) dpkg-query -W -f='${Status}' "$2" 2>/dev/null | grep -q 'install ok installed' ;;
    dnf|zypper) rpm -q "$2" >/dev/null 2>&1 ;;
    pacman) pacman -Q "$2" >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}

# ---- What each system needs ----------------------------------------------------------
# The Tauri Linux build packages (https://v2.tauri.app/start/prerequisites/), per package manager.
dt_tauri_pkgs() {
  case "$1" in
    apt-get) echo "libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev" ;;
    dnf) echo "webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel gcc gcc-c++ make" ;;
    pacman) echo "webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool" ;;
  esac
}
# What the .NET SDK needs from the system (ICU for globalization).
dt_dotnet_pkgs() {
  case "$1" in
    apt-get) echo "libicu-dev" ;;
    dnf) echo "libicu" ;;
    pacman) echo "icu" ;;
  esac
}
# Only the packages not installed yet.
dt_missing_pkgs() {
  local pm=$1 p out=()
  shift
  for p in "$@"; do dt_pkg_present "$pm" "$p" || out+=("$p"); done
  echo "${out[*]}"
}
# 3.80: the packages the package manager has, of "$@" (one line, in order). Older systems lack
# some (AlmaLinux/Rocky 8 has no WebKitGTK 4.1; libxdo-devel needs EPEL there), and one missing
# name used to fail the whole Tauri step.
dt_pkg_available() {
  local pm=$1 p out=()
  shift
  if [[ -n "${DT_FAKE_UNAVAIL+x}" || "${DT_DRY:-0}" == 1 ]]; then
    for p in "$@"; do [[ " ${DT_FAKE_UNAVAIL:-} " == *" $p "* ]] || out+=("$p"); done
    echo "${out[*]}"
    return 0
  fi
  case "$pm" in
    dnf)
      local have
      have=" $(dnf -q repoquery --qf '%{name}' "$@" 2>/dev/null | sort -u | tr '\n' ' ') "
      for p in "$@"; do [[ "$have" == *" $p "* ]] && out+=("$p"); done ;;
    apt-get) for p in "$@"; do [[ -n "$(apt-cache policy "$p" 2>/dev/null | awk '/Candidate:/ {print $2}' | grep -v '(none)')" ]] && out+=("$p"); done ;;
    pacman) for p in "$@"; do pacman -Si "$p" >/dev/null 2>&1 && out+=("$p"); done ;;
    *) out=("$@") ;;
  esac
  echo "${out[*]}"
}
# What stands in for a Tauri package a system doesn't have (WebKitGTK 4.0 builds Tauri 1 apps).
dt_tauri_alt() {
  case "$1" in
    webkit2gtk4.1-devel) echo webkit2gtk3-devel ;;
    libwebkit2gtk-4.1-dev) echo libwebkit2gtk-4.0-dev ;;
    libappindicator-gtk3-devel) echo libayatana-appindicator-gtk3-devel ;;
    libayatana-appindicator3-dev) echo libappindicator3-dev ;;
  esac
}
# The WebKitGTK 4.1 package (Tauri 2) per package manager.
dt_tauri_webkit() {
  case "$1" in
    apt-get) echo libwebkit2gtk-4.1-dev ;;
    dnf) echo webkit2gtk4.1-devel ;;
    pacman) echo webkit2gtk-4.1 ;;
  esac
}
# The last line of what a failed step printed (for the toolchain doctor), short and plain.
dt_err_tail() {
  local l=""
  if [[ -n "${DT_FAKE_ERR:-}" ]]; then l="$DT_FAKE_ERR"
  elif [[ -n "${DT_ERR:-}" && "$DT_ERR" != /dev/null && -s "$DT_ERR" ]]; then
    l="$(sed -e 's/\x1b\[[0-9;]*m//g' "$DT_ERR" | grep -v '^[[:space:]]*$' | tail -1)"
  fi
  printf '%s' "${l:0:160}"
}

dt_pkg_install() {
  local pm=$1 step=$2
  shift 2
  [[ $# -gt 0 ]] || return 0
  case "$pm" in
    apt-get)
      if [[ "${DT_APT_UPDATED:-0}" != 1 ]]; then
        dt_run "$step" env DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1 || true
        DT_APT_UPDATED=1
      fi
      dt_run "$step" env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" ;;
    dnf) dt_run "$step" dnf install -y -q "$@" ;;
    pacman) dt_run "$step" pacman -S --needed --noconfirm "$@" ;;
    *) return 1 ;;
  esac
}

# ---- The steps (each sets DT_R_<TOOL>_STATE / _VERSION / _NOTE) ------------------------
# States: present (already there) · installed · failed · skipped.
dt_step_tauri() {
  local pm=$1 pkgs missing want avail p alt gone=() webkit
  pkgs="$(dt_tauri_pkgs "$pm")"
  if [[ -z "$pkgs" ]]; then
    DT_R_TAURI_STATE=skipped DT_R_TAURI_NOTE="No Tauri package list for ${pm:-this system}; see https://v2.tauri.app/start/prerequisites/"
    dt_log "Developer tools: Tauri build packages skipped (${pm:-no package manager} isn't covered; see https://v2.tauri.app/start/prerequisites/)."
    return 0
  fi
  webkit="$(dt_tauri_webkit "$pm")"
  # shellcheck disable=SC2086
  missing="$(dt_missing_pkgs "$pm" $pkgs)"
  if [[ -z "$missing" ]]; then
    DT_R_TAURI_STATE=present
    dt_log "Developer tools: Tauri build packages already there."
    return 0
  fi
  # 3.80: what this system has; a missing one gets its stand-in (if there is one, and if it isn't
  # there already); the rest are named in the note, never a failure of the others.
  # shellcheck disable=SC2086
  avail=" $(dt_pkg_available "$pm" $missing) "
  want=()
  for p in $missing; do
    if [[ "$avail" == *" $p "* ]]; then want+=("$p"); continue; fi
    alt="$(dt_tauri_alt "$p")"
    if [[ -n "$alt" ]] && { dt_pkg_present "$pm" "$alt" || [[ -n "$(dt_pkg_available "$pm" "$alt")" ]]; }; then
      dt_pkg_present "$pm" "$alt" || want+=("$alt")
      [[ "$p" == "$webkit" ]] && DT_R_TAURI_CODE=webkit40
    else
      gone+=("$p")
    fi
  done
  local failed=()
  if [[ ${#want[@]} -gt 0 ]] && ! dt_pkg_install "$pm" tauri "${want[@]}" >/dev/null 2>"${DT_ERR:-/dev/null}"; then
    # One at a time, so one bad package doesn't keep the others out.
    for p in "${want[@]}"; do dt_pkg_install "$pm" tauri "$p" >/dev/null 2>"${DT_ERR:-/dev/null}" || failed+=("$p"); done
  fi
  # Without a WebKitGTK (4.1, or 4.0 standing in) no Tauri app builds: that is a failure.
  local nowebkit=0 left=("${gone[@]}" "${failed[@]}")
  for p in "${left[@]}"; do [[ "$p" == "$webkit" || "$p" == "$(dt_tauri_alt "$webkit")" ]] && nowebkit=1; done
  if [[ $nowebkit -eq 1 || ${#failed[@]} -eq ${#want[@]} && ${#want[@]} -gt 0 ]]; then
    DT_R_TAURI_STATE=failed DT_R_TAURI_NOTE="$pm couldn't install: ${left[*]}"
    dt_warn "Developer tools: Tauri build packages didn't install ($pm: ${left[*]}). Noetrel works without them; the toolchain doctor shows this."
    return 0
  fi
  DT_R_TAURI_STATE=installed
  local notes=()
  [[ "${DT_R_TAURI_CODE:-}" == webkit40 ]] && notes+=("This Linux has WebKitGTK 4.0, so Tauri 1 apps build here; Tauri 2 needs 4.1 (a newer Linux, like AlmaLinux or Rocky 9).")
  if [[ ${#left[@]} -gt 0 ]]; then
    [[ -n "${DT_R_TAURI_CODE:-}" ]] || DT_R_TAURI_CODE=some-missing
    if [[ "$pm" == dnf ]]; then notes+=("Not available here: ${left[*]} (EPEL or CRB/PowerTools has them)."); else notes+=("Not available here: ${left[*]}"); fi
  fi
  DT_R_TAURI_NOTE="${notes[*]}"
  dt_log "Developer tools: Tauri build packages installed (${want[*]:-none new})${DT_R_TAURI_NOTE:+. $DT_R_TAURI_NOTE}"
}

dt_step_dotnet() {
  local pm=$1 tmp=$2 have arch v missing
  have="$(dt_dotnet_version)"
  if [[ -n "$have" && "${have%%.*}" -ge 8 ]]; then
    DT_R_DOTNET_STATE=present DT_R_DOTNET_VERSION=$have
    dt_log "Developer tools: .NET SDK $have already there."
    return 0
  fi
  arch="$(dt_arch)"
  case "$arch" in
    x86_64|aarch64|arm64) ;;
    *)
      DT_R_DOTNET_STATE=skipped DT_R_DOTNET_NOTE="No .NET SDK for this CPU ($arch)"
      dt_log "Developer tools: .NET SDK skipped (no build for $arch)."
      return 0 ;;
  esac
  # ICU first (a .NET without it stops at start), from the package manager when there is one.
  if [[ -n "$pm" ]]; then
    # shellcheck disable=SC2046
    missing="$(dt_missing_pkgs "$pm" $(dt_dotnet_pkgs "$pm"))"
    # shellcheck disable=SC2086
    [[ -z "$missing" ]] || dt_pkg_install "$pm" dotnet $missing >/dev/null 2>&1 || true
  fi
  if dt_run dotnet curl -fsSL --retry 3 --connect-timeout 20 "$DT_DOTNET_URL" -o "$tmp/dotnet-install.sh" \
     && dt_run dotnet env DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 bash "$tmp/dotnet-install.sh" --channel LTS --install-dir "$DT_DOTNET_DIR" --no-path >/dev/null 2>"${DT_ERR:-/dev/null}" \
     && dt_run dotnet ln -sfn "$DT_DOTNET_DIR/dotnet" "$DT_DOTNET_LINK"; then
    v="$(dt_dotnet_version)"
    [[ "${DT_DRY:-0}" == 1 ]] && v="${v:-10.0}"
    DT_R_DOTNET_STATE=installed DT_R_DOTNET_VERSION=$v
    dt_log "Developer tools: .NET SDK ${v:-LTS} installed in $DT_DOTNET_DIR."
  else
    v="$(dt_err_tail)"
    DT_R_DOTNET_STATE=failed DT_R_DOTNET_NOTE="The .NET install script didn't finish${v:+: $v}"
    dt_warn "Developer tools: the .NET SDK didn't install. Noetrel works without it; the toolchain doctor shows this."
  fi
}

# dt_step_rust PM TMP USER HOME
dt_step_rust() {
  local tmp=$2 user=$3 home=$4 have v script rtmp why
  have="$(dt_rust_version "$home")"
  if [[ -n "$have" ]]; then
    DT_R_RUST_STATE=present DT_R_RUST_VERSION=$have
    dt_log "Developer tools: Rust $have already there."
    return 0
  fi
  script="$tmp/rustup-init.sh"
  [[ "${DT_DRY:-0}" != 1 ]] || script=/dev/null
  # rustup runs as the service user, in her home (the data folder): her own toolchain, not root's.
  # 3.80: its scratch folder is in her home too: rustup-init runs the program it downloads, and a
  # /tmp mounted noexec (cPanel and hardened servers) stopped it with no reason given.
  rtmp="$home/.cache/rustup-tmp"
  if dt_run rust curl -fsSL --retry 3 --connect-timeout 20 --proto '=https' --tlsv1.2 "$DT_RUSTUP_URL" -o "$tmp/rustup-init.sh" \
     && dt_run rust install -d -m 700 -o "$user" -g "$(id -gn "$user" 2>/dev/null || echo "$user")" "$home/.cache" "$rtmp" \
     && ( cd / && dt_run rust runuser -u "$user" -- env HOME="$home" TMPDIR="$rtmp" CARGO_HOME="$home/.cargo" RUSTUP_HOME="$home/.rustup" sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path <"$script" >/dev/null 2>"${DT_ERR:-/dev/null}" ); then
    v="$(dt_rust_version "$home")"
    [[ "${DT_DRY:-0}" == 1 ]] && v="${v:-stable}"
    [[ "${DT_DRY:-0}" == 1 ]] || rm -rf "$rtmp"
    DT_R_RUST_STATE=installed DT_R_RUST_VERSION=$v
    dt_log "Developer tools: Rust ${v:-stable} installed for $user (rustup, minimal profile)."
  else
    why="$(dt_err_tail)"
    DT_R_RUST_STATE=failed DT_R_RUST_NOTE="rustup didn't finish${why:+: $why}"
    dt_warn "Developer tools: Rust didn't install${why:+ ($why)}. Noetrel works without it; the toolchain doctor shows this."
  fi
}

# dt_step_node NODE_BIN: npm and npx work (Expo and Electron starters use them).
dt_step_node() {
  local dir v
  dir="$(dirname "${1:-/nonexistent/node}")"
  if [[ "${DT_DRY:-0}" == 1 ]]; then
    DT_R_NODE_STATE=present DT_R_NODE_VERSION="${DT_FAKE_NODE:-24}"
  elif [[ -x "$dir/npm" && -x "$dir/npx" ]] && v="$("$dir/npx" --version 2>/dev/null)" && [[ -n "$v" ]]; then
    DT_R_NODE_STATE=present DT_R_NODE_VERSION="$("$1" -v 2>/dev/null)"
  else
    DT_R_NODE_STATE=failed DT_R_NODE_NOTE="npm or npx doesn't run next to $1"
    dt_warn "Developer tools: npm/npx don't run next to Noetrel's Node.js ($dir). Re-run the installer."
    return 0
  fi
  dt_log "Developer tools: Node.js ${DT_R_NODE_VERSION} with npm and npx ready."
}

# ---- Status for the toolchain doctor ---------------------------------------------------
dt_json_str() { printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
dt_tool_json() {
  local s=$1 v=$2 n=$3 c=${4:-}
  printf '{"state":"%s"%s%s%s}' "$(dt_json_str "$s")" "${v:+,\"version\":\"$(dt_json_str "$v")\"}" "${n:+,\"note\":\"$(dt_json_str "$n")\"}" "${c:+,\"code\":\"$(dt_json_str "$c")\"}"
}
# dt_write_status FILE GROUP STATE VIA REASON MESSAGE [with-tools]
dt_write_status() {
  local file=$1 group=$2 tools="" tmp
  [[ -n "$file" ]] || return 0
  if [[ "${7:-}" == tools ]]; then
    tools=",\"tools\":{\"dotnet\":$(dt_tool_json "${DT_R_DOTNET_STATE:-skipped}" "${DT_R_DOTNET_VERSION:-}" "${DT_R_DOTNET_NOTE:-}"),\"rust\":$(dt_tool_json "${DT_R_RUST_STATE:-skipped}" "${DT_R_RUST_VERSION:-}" "${DT_R_RUST_NOTE:-}"),\"tauri\":$(dt_tool_json "${DT_R_TAURI_STATE:-skipped}" "" "${DT_R_TAURI_NOTE:-}" "${DT_R_TAURI_CODE:-}"),\"node\":$(dt_tool_json "${DT_R_NODE_STATE:-skipped}" "${DT_R_NODE_VERSION:-}" "${DT_R_NODE_NOTE:-}")}"
  fi
  mkdir -p "$(dirname "$file")" 2>/dev/null || return 0
  tmp="$file.tmp.$$"
  printf '{"state":"%s","via":"%s","reason":"%s","message":"%s","at":"%s","version":"%s","freeGb":%s%s}\n' \
    "$3" "$4" "$(dt_json_str "$5")" "$(dt_json_str "$6")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(dt_json_str "${DT_VERSION:-}")" "${DT_FREE_GB:-0}" "$tools" >"$tmp" || return 0
  if [[ -n "$group" && "${DT_DRY:-0}" != 1 ]]; then chgrp "$group" "$tmp" 2>/dev/null || true; fi
  chmod 640 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$file"
}

# The overall result of the four steps: ready (nothing to do) · installed · partial · failed.
dt_overall() {
  local s ok=0 bad=0 new=0
  for s in "${DT_R_DOTNET_STATE:-}" "${DT_R_RUST_STATE:-}" "${DT_R_TAURI_STATE:-}"; do
    case "$s" in
      present) ok=$((ok + 1)) ;;
      installed) ok=$((ok + 1)); new=$((new + 1)) ;;
      failed) bad=$((bad + 1)) ;;
    esac
  done
  if [[ $bad -gt 0 && $ok -gt 0 ]]; then echo partial
  elif [[ $bad -gt 0 ]]; then echo failed
  elif [[ $new -gt 0 ]]; then echo installed
  else echo ready
  fi
}

# dt_install USER HOME NODE_BIN STATUS_FILE GROUP VIA: the whole step. Always returns 0.
dt_install() {
  local user=$1 home=$2 node=$3 status=$4 group=$5 via=$6 pm free tmp overall msg
  DT_R_DOTNET_STATE="" DT_R_DOTNET_VERSION="" DT_R_DOTNET_NOTE=""
  DT_R_RUST_STATE="" DT_R_RUST_VERSION="" DT_R_RUST_NOTE=""
  DT_R_TAURI_STATE="" DT_R_TAURI_NOTE="" DT_R_TAURI_CODE="" DT_R_NODE_STATE="" DT_R_NODE_VERSION="" DT_R_NODE_NOTE=""
  free="$(dt_free_kb "$home")"
  DT_FREE_GB=$((free / 1024 / 1024))
  if [[ "$free" -lt $DT_NEED_KB ]]; then
    msg="Developer tools skipped: they need about 3 GB free and this server has ${DT_FREE_GB} GB. Free some space, then use Install developer tools on a project's Toolchain card (or: sudo ${DT_NAME:-sara} devtools)."
    dt_log "$msg"
    dt_write_status "$status" "$group" skipped "$via" disk "$msg"
    return 0
  fi
  dt_write_status "$status" "$group" running "$via" "" "Installing the developer tools (.NET, Rust, Tauri packages)…"
  pm="$(dt_pm)"
  if [[ "${DT_DRY:-0}" == 1 ]]; then tmp="${TMPDIR:-/tmp}/dt-dry"; else tmp="$(mktemp -d)"; fi
  dt_log "Developer tools for app projects (.NET, Rust/Tauri; about 2 GB)..."
  dt_step_tauri "$pm"
  dt_step_dotnet "$pm" "$tmp"
  dt_step_rust "$pm" "$tmp" "$user" "$home"
  dt_step_node "$node"
  [[ "${DT_DRY:-0}" == 1 ]] || rm -rf "$tmp"
  overall="$(dt_overall)"
  case "$overall" in
    ready) msg="The developer tools were already there." ;;
    installed) msg="Developer tools installed (.NET SDK, Rust, Tauri build packages)." ;;
    partial) msg="Some developer tools didn't install; the toolchain doctor shows which. Noetrel works without them." ;;
    *) msg="The developer tools didn't install (network or disk?). Noetrel works without them; try again from a project's Toolchain card." ;;
  esac
  dt_write_status "$status" "$group" "$overall" "$via" "" "$msg" tools
  return 0
}

# ---- T212 C17: language packs (Go, Java, Kotlin, PHP, Python) ---------------------------
# The same way as the steps above: the package manager, what is there is skipped, one line per pack,
# never a failure of the caller; the result goes to langs.json (next to devtools.json), which the
# toolchain doctor's Language packs list reads (src/devtools.ts readLangsRecord). Dry-run facts:
#   DT_FAKE_GO / DT_FAKE_JAVA / DT_FAKE_KOTLIN / DT_FAKE_PHP / DT_FAKE_PYTHON=VERSION|none   already there
#   DT_FAKE_SNAP=1                                                                           snap is there
DT_LANG_PACKS="go java kotlin php python"

# The system packages of one pack (package manager $1, pack $2).
dt_lang_pkgs() {
  case "$1:$2" in
    apt-get:go) echo "golang-go" ;;
    dnf:go) echo "golang" ;;
    pacman:go) echo "go" ;;
    zypper:go) echo "go" ;;
    apt-get:java|apt-get:kotlin) echo "default-jdk-headless" ;;
    dnf:java|dnf:kotlin) echo "java-21-openjdk-devel" ;;
    pacman:java) echo "jdk21-openjdk" ;;
    pacman:kotlin) echo "jdk21-openjdk kotlin" ;;
    zypper:java|zypper:kotlin) echo "java-21-openjdk-devel" ;;
    apt-get:php) echo "php-cli php-mbstring php-xml php-curl composer unzip" ;;
    dnf:php) echo "php-cli php-mbstring php-xml composer unzip" ;;
    pacman:php) echo "php composer unzip" ;;
    zypper:php) echo "php8 php8-mbstring php8-xmlreader php-composer unzip" ;;
    apt-get:python) echo "python3 python3-venv python3-pip" ;;
    dnf:python) echo "python3 python3-pip" ;;
    pacman:python) echo "python python-pip" ;;
    zypper:python) echo "python3 python3-pip" ;;
  esac
}

# The pack's version when it is there (or nothing).
dt_lang_version() {
  local fake="DT_FAKE_${1^^}"
  if [[ -n "${!fake:-}" ]]; then [[ "${!fake}" == none ]] || echo "${!fake}"; return 0; fi
  case "$1" in
    go) command -v go >/dev/null 2>&1 && go version 2>/dev/null | awk '{print $3}' | sed 's/^go//' ;;
    java) command -v javac >/dev/null 2>&1 && javac -version 2>&1 | awk '{print $2}' ;;
    kotlin) command -v kotlinc >/dev/null 2>&1 && kotlinc -version 2>&1 | sed -n 's/.*kotlinc-jvm \([0-9.]*\).*/\1/p' | head -1 ;;
    php) command -v php >/dev/null 2>&1 && php -r 'echo PHP_VERSION;' 2>/dev/null ;;
    python) command -v python3 >/dev/null 2>&1 && python3 -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])' 2>/dev/null ;;
  esac
  return 0
}
dt_has_snap() {
  if [[ -n "${DT_FAKE_SNAP:-}" ]]; then [[ "$DT_FAKE_SNAP" == 1 ]]; return; fi
  command -v snap >/dev/null 2>&1
}

# dt_step_lang PM PACK: sets DT_L_<PACK>_STATE / _VERSION / _NOTE.
dt_step_lang() {
  local pm=$1 pack=$2 up have pkgs missing avail p want=() gone=() v
  up="${pack^^}"
  have="$(dt_lang_version "$pack")"
  # Kotlin also needs its compiler; Java alone is not Kotlin.
  if [[ -n "$have" ]]; then
    printf -v "DT_L_${up}_STATE" present; printf -v "DT_L_${up}_VERSION" '%s' "$have"
    dt_log "Language packs: $pack $have already there."
    return 0
  fi
  if [[ -z "$pm" ]]; then
    printf -v "DT_L_${up}_STATE" skipped; printf -v "DT_L_${up}_NOTE" 'No package manager this step knows (apt, dnf, pacman, zypper).'
    dt_log "Language packs: $pack skipped (no package manager)."
    return 0
  fi
  pkgs="$(dt_lang_pkgs "$pm" "$pack")"
  # shellcheck disable=SC2086
  missing="$(dt_missing_pkgs "$pm" $pkgs)"
  # shellcheck disable=SC2086
  avail=" $(dt_pkg_available "$pm" $missing) "
  for p in $missing; do if [[ "$avail" == *" $p "* ]]; then want+=("$p"); else gone+=("$p"); fi; done
  if [[ ${#want[@]} -gt 0 ]] && ! dt_pkg_install "$pm" "$pack" "${want[@]}" >/dev/null 2>"${DT_ERR:-/dev/null}"; then
    v="$(dt_err_tail)"
    printf -v "DT_L_${up}_STATE" failed; printf -v "DT_L_${up}_NOTE" '%s' "$pm couldn't install ${want[*]}${v:+: $v}"
    dt_warn "Language packs: $pack didn't install ($pm). Noetrel works without it; the toolchain doctor shows this."
    return 0
  fi
  # Kotlin's compiler: the distribution's package (Arch) or the snap; otherwise Gradle brings Kotlin per project.
  if [[ "$pack" == kotlin && "$pm" != pacman ]]; then
    if dt_has_snap && dt_run kotlin snap install --classic kotlin >/dev/null 2>"${DT_ERR:-/dev/null}"; then :
    else gone+=("kotlinc (Kotlin projects still build with Gradle, which brings Kotlin)"); fi
  fi
  v="$(dt_lang_version "$pack")"
  [[ "${DT_DRY:-0}" == 1 ]] && v="${v:-new}"
  if [[ ${#want[@]} -eq 0 && ${#gone[@]} -gt 0 && "$pack" != kotlin ]]; then
    printf -v "DT_L_${up}_STATE" failed; printf -v "DT_L_${up}_NOTE" '%s' "Not available from $pm here: ${gone[*]}"
    dt_warn "Language packs: $pack is not available from $pm here (${gone[*]})."
    return 0
  fi
  printf -v "DT_L_${up}_STATE" installed; printf -v "DT_L_${up}_VERSION" '%s' "$v"
  [[ ${#gone[@]} -eq 0 ]] || printf -v "DT_L_${up}_NOTE" '%s' "Not available here: ${gone[*]}"
  dt_log "Language packs: $pack installed${v:+ ($v)}${gone[*]:+; not available here: ${gone[*]}}."
}

# dt_write_langs FILE GROUP STATE VIA REASON MESSAGE PACKS
dt_write_langs() {
  local file=$1 group=$2 packs="" p up s v n tmp
  [[ -n "$file" ]] || return 0
  for p in $7; do
    up="${p^^}"; s="DT_L_${up}_STATE"; v="DT_L_${up}_VERSION"; n="DT_L_${up}_NOTE"
    [[ -n "${!s:-}" ]] || continue
    packs+="${packs:+,}\"$p\":$(dt_tool_json "${!s}" "${!v:-}" "${!n:-}")"
  done
  mkdir -p "$(dirname "$file")" 2>/dev/null || return 0
  tmp="$file.tmp.$$"
  printf '{"state":"%s","via":"%s","reason":"%s","message":"%s","at":"%s","packs":{%s}}\n' \
    "$3" "$4" "$(dt_json_str "$5")" "$(dt_json_str "$6")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$packs" >"$tmp" || return 0
  if [[ -n "$group" && "${DT_DRY:-0}" != 1 ]]; then chgrp "$group" "$tmp" 2>/dev/null || true; fi
  chmod 640 "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$file"
}

# Only the known pack names, once each, in order.
dt_lang_list() {
  local p out=()
  for p in $1; do [[ " $DT_LANG_PACKS " == *" $p "* && " ${out[*]} " != *" $p "* ]] && out+=("$p"); done
  echo "${out[*]}"
}

# dt_install_langs "PACKS" STATUS_FILE GROUP VIA: the language pack step. Always returns 0.
dt_install_langs() {
  local packs status=$2 group=$3 via=$4 pm p up s ok=0 bad=0 new=0 overall msg
  packs="$(dt_lang_list "$1")"
  if [[ -z "$packs" ]]; then
    dt_warn "Language packs: none of these is a pack ($DT_LANG_PACKS)."
    return 0
  fi
  for p in $DT_LANG_PACKS; do up="${p^^}"; printf -v "DT_L_${up}_STATE" ''; printf -v "DT_L_${up}_VERSION" ''; printf -v "DT_L_${up}_NOTE" ''; done
  dt_write_langs "$status" "$group" running "$via" "" "Installing the language packs ($packs)…" "$packs"
  pm="$(dt_pm)"
  for p in $packs; do dt_step_lang "$pm" "$p"; done
  for p in $packs; do
    s="DT_L_${p^^}_STATE"
    case "${!s}" in present) ok=$((ok + 1)) ;; installed) ok=$((ok + 1)); new=$((new + 1)) ;; failed) bad=$((bad + 1)) ;; esac
  done
  if [[ $bad -gt 0 && $ok -gt 0 ]]; then overall=partial msg="Some language packs didn't install; the toolchain doctor shows which."
  elif [[ $bad -gt 0 ]]; then overall=failed msg="The language packs didn't install (network or package manager?). Try again from a project's Toolchain card."
  elif [[ $new -gt 0 ]]; then overall=installed msg="Language packs installed ($packs)."
  else overall=ready msg="The language packs were already there."
  fi
  dt_write_langs "$status" "$group" "$overall" "$via" "" "$msg" "$packs"
  return 0
}
