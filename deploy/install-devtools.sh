#!/usr/bin/env bash
# T209 A: developer tools for app projects on this server (.NET SDK, Rust through rustup for her own
# service user, the Tauri Linux build packages; Node.js is only checked). About 2 GB.
#
#   sudo ./deploy/install-devtools.sh                      # install now (the default instance)
#   sudo ./deploy/install-devtools.sh --instance work      # for another Noetrel on this server
#   sudo noetrel devtools                                  # the same, from the admin command
#
# install.sh runs it after a fresh install (--via install) and, once, in the background after an
# update (--via update --background); the toolchain doctor's "Install developer tools" runs it
# through the root updater after the owner's OK (--via doctor). It honours the owner's choice
# (SARA_DEV_TOOLS=0 in /etc/<name>/<name>.env, from --no-dev-tools or the installer's question),
# needs about 3 GB free, skips what is already there and never fails: the result is written to
# /var/lib/<name>-updater/devtools.json, which the toolchain doctor shows.
#
#   --dry-run     print what would run (no root needed, nothing changes; tests use it with DT_FAKE_*)
#   --force       an update runs it again even though it ran before
#   --langs "go java kotlin php python"
#                 T212 C17: only these language packs (the toolchain doctor's Language packs, after the
#                 owner's OK); the result goes to langs.json next to devtools.json
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTANCE="${SARA_INSTANCE:-sara}" VIA=manual BACKGROUND=0 FORCE=0 LANGS=""
DT_DRY="${DT_DRY:-0}"
ARGS=("$@")
while [[ $# -gt 0 ]]; do
  case "$1" in
    --instance) INSTANCE="${2:-}"; shift 2 || true ;;
    --instance=*) INSTANCE="${1#*=}"; shift ;;
    --via) VIA="${2:-}"; shift 2 || true ;;
    --via=*) VIA="${1#*=}"; shift ;;
    --background) BACKGROUND=1; shift ;;
    --force) FORCE=1; shift ;;
    --langs) LANGS="${2:-}"; shift 2 || true ;;
    --langs=*) LANGS="${1#*=}"; shift ;;
    --dry-run) DT_DRY=1; shift ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'Unknown option: %s (install-devtools.sh [--instance NAME] [--via install|update|doctor] [--background] [--force] [--langs "go php"] [--dry-run])\n' "$1" >&2; exit 2 ;;
  esac
done
case "$VIA" in install|update|doctor|manual) ;; *) printf 'Unknown --via: %s\n' "$VIA" >&2; exit 2 ;; esac
export DT_DRY
# shellcheck source=deploy/lib-instance.sh
. "$HERE/lib-instance.sh"
# shellcheck source=deploy/lib-devtools.sh
. "$HERE/lib-devtools.sh"
si_valid_name "$INSTANCE" || { printf 'Not an instance name: %s\n' "$INSTANCE" >&2; exit 2; }
si_set "$INSTANCE"
DT_NAME="$INSTANCE"
# Tests point these at a scratch folder.
ENV_FILE="${DT_ENV_FILE:-$SI_ENV_FILE}"
STATUS_FILE="${DT_STATUS_FILE:-$SI_UPDATER_DIR/devtools.json}"
LANGS_FILE="${DT_LANGS_STATUS_FILE:-$(dirname "$STATUS_FILE")/langs.json}"
HOME_DIR="${DT_HOME:-$SI_DATA_DIR}"
APP_DIR="${DT_APP_DIR:-$SI_APP_DIR}"
NODE_BIN="${DT_NODE:-$(sed -n 's#^ExecStart=\([^ ]*\) .*#\1#p' "$SI_UNIT_FILE" 2>/dev/null | head -1 || true)}"
NODE_BIN="${NODE_BIN:-$APP_DIR/node/bin/node}"
DT_VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$APP_DIR/package.json" 2>/dev/null | head -1 || true)"

[[ "$DT_DRY" == 1 || $EUID -eq 0 ]] || { dt_warn "Run as root: sudo $0 ${ARGS[*]}"; exit 1; }

# T212 C17: language packs only (the owner asked for them: no opt-out or "once after an update" here).
if [[ -n "$LANGS" ]]; then
  LANGS="$(dt_lang_list "$(printf '%s' "$LANGS" | tr -cd 'a-z ')")"
  [[ -n "$LANGS" ]] || { dt_warn "Language packs: pick from: $DT_LANG_PACKS"; exit 2; }
  if [[ $BACKGROUND -eq 1 ]]; then
    rest=(--instance "$INSTANCE" --via "$VIA" --langs "$LANGS")
    if [[ "$DT_DRY" == 1 ]]; then printf 'would start in the background: %s %s\n' "$0" "${rest[*]}"; exit 0; fi
    dt_write_langs "$LANGS_FILE" "$SI_GROUP" running "$VIA" "" "Installing the language packs ($LANGS) in the background…" ""
    # Gentle like the developer tools: low priority, at most two cores, stopped after two hours.
    if command -v systemd-run >/dev/null && systemd-run --quiet --no-block --collect --unit="$INSTANCE-langs" \
         -p Nice=15 -p IOSchedulingClass=idle -p CPUQuota=200% -p RuntimeMaxSec=7200 \
         --description="Noetrel ($INSTANCE): language packs" /bin/bash "$0" "${rest[@]}" >/dev/null 2>&1; then
      dt_log "Language packs are installing in the background (journalctl -u $INSTANCE-langs)."
    else
      setsid nohup timeout --kill-after=10m 2h nice -n 15 /bin/bash "$0" "${rest[@]}" >/dev/null 2>&1 </dev/null &
      dt_log "Language packs are installing in the background."
    fi
    exit 0
  fi
  if [[ "$DT_DRY" != 1 ]] && command -v flock >/dev/null; then
    mkdir -p "$(dirname "$LANGS_FILE")"
    exec 8>"$(dirname "$LANGS_FILE")/.devtools.lock"
    flock -n 8 || { dt_log "Developer tools: another install is already running."; exit 0; }
  fi
  DT_ERR="$(mktemp 2>/dev/null || echo /dev/null)"
  dt_langs_stopped() {
    trap - TERM INT HUP
    dt_write_langs "$LANGS_FILE" "$SI_GROUP" failed "$VIA" stopped "The install was stopped before it finished (after 2 hours?). Try again." "$LANGS"
    exit 0
  }
  trap dt_langs_stopped TERM INT HUP
  dt_install_langs "$LANGS" "$LANGS_FILE" "$SI_GROUP" "$VIA" || true
  trap - TERM INT HUP
  [[ "$DT_ERR" == /dev/null ]] || rm -f "$DT_ERR"
  exit 0
fi

choice() { si_file_get "$ENV_FILE" SARA_DEV_TOOLS; }
set_choice() {
  [[ -f "$ENV_FILE" ]] || return 0
  if grep -qE '^SARA_DEV_TOOLS=' "$ENV_FILE"; then sed -i "s#^SARA_DEV_TOOLS=.*#SARA_DEV_TOOLS=$1#" "$ENV_FILE"; else echo "SARA_DEV_TOOLS=$1" >>"$ENV_FILE"; fi
}

# The owner's choice: an install or update with the tools switched off records why and stops.
if [[ "$VIA" == doctor || "$VIA" == manual ]]; then
  # The owner asked for them (the card, or the command): that is a yes from now on.
  [[ "$(choice)" == 1 ]] || set_choice 1
elif [[ "$(choice)" == 0 ]]; then
  if [[ "$VIA" == install || ! -f "$STATUS_FILE" ]]; then
    dt_log "Developer tools: switched off for this server (SARA_DEV_TOOLS=0). Install them any time from a project's Toolchain card or: sudo $INSTANCE devtools"
    dt_write_status "$STATUS_FILE" "$SI_GROUP" skipped "$VIA" opted-out "Switched off when Noetrel was installed. Install developer tools turns them on."
  fi
  exit 0
fi
# After an update: once (the first update that brings this step), unless forced. 3.80: a run that
# left something out (partial or failed, or stopped) is tried again once by each newer version, so
# a fix in the step reaches the servers it failed on; what is there is skipped.
if [[ "$VIA" == update && -f "$STATUS_FILE" && $FORCE -eq 0 ]]; then
  last="$(sed -n 's/^{"state":"\([a-z-]*\)".*/\1/p' "$STATUS_FILE" | head -1)"
  lastv="$(sed -n 's/.*"version":"\([^"]*\)","freeGb".*/\1/p' "$STATUS_FILE" | head -1)"
  # 3.81: a record from 3.80 with Rust but no version (read as root) is redone once too; with
  # everything there that run only reads the versions.
  nover=0
  grep -qE '"rust":\{"state":"(installed|present)"\}' "$STATUS_FILE" && nover=1
  if [[ ! ( "$last" == partial || "$last" == failed || $nover -eq 1 ) || -z "$DT_VERSION" || "$lastv" == "$DT_VERSION" ]]; then
    dt_log "Developer tools: already handled ($last); the toolchain doctor shows them."
    exit 0
  fi
  dt_log "Developer tools: trying again what didn't install with ${lastv:-an older version}."
fi

# In the background (an update never waits for 2 GB of downloads): its own transient unit, so it
# outlives the updater's run and the restart.
if [[ $BACKGROUND -eq 1 ]]; then
  rest=()
  for a in "${ARGS[@]}"; do [[ "$a" == --background ]] || rest+=("$a"); done
  # (the status below says "running", so the run itself must not stop at "already handled")
  rest+=(--force)
  if [[ "$DT_DRY" == 1 ]]; then
    printf 'would start in the background: %s %s\n' "$0" "${rest[*]}"
    exit 0
  fi
  dt_write_status "$STATUS_FILE" "$SI_GROUP" running "$VIA" "" "Installing the developer tools in the background (.NET, Rust, Tauri packages)…"
  # 3.79: gentle on a busy server: low CPU and disk priority, at most two cores, and stopped after
  # two hours (Install developer tools on the Toolchain card can run it again).
  if command -v systemd-run >/dev/null && systemd-run --quiet --no-block --collect --unit="$INSTANCE-devtools" \
       -p Nice=15 -p IOSchedulingClass=idle -p CPUQuota=200% -p RuntimeMaxSec=7200 \
       --description="Noetrel ($INSTANCE): developer tools for app projects" /bin/bash "$0" "${rest[@]}" >/dev/null 2>&1; then
    dt_log "Developer tools are installing in the background (journalctl -u $INSTANCE-devtools); Noetrel is already running."
  else
    setsid nohup timeout --kill-after=10m 2h nice -n 15 /bin/bash "$0" "${rest[@]}" >/dev/null 2>&1 </dev/null &
    dt_log "Developer tools are installing in the background; Noetrel is already running."
  fi
  exit 0
fi

# One run at a time (an update's and the doctor's could meet).
if [[ "$DT_DRY" != 1 ]] && command -v flock >/dev/null; then
  mkdir -p "$(dirname "$STATUS_FILE")"
  exec 8>"$(dirname "$STATUS_FILE")/.devtools.lock"
  flock -n 8 || { dt_log "Developer tools: another install is already running."; exit 0; }
fi
DT_ERR="$(mktemp 2>/dev/null || echo /dev/null)"
# 3.80: stopped (the 2-hour limit of the background run, or a stop): the record says so with what
# finished, instead of "installing" until it looks stuck.
dt_stopped() {
  trap - TERM INT HUP
  dt_warn "Developer tools: the install was stopped before it finished (the 2-hour limit?). Try again from a project's Toolchain card."
  dt_write_status "$STATUS_FILE" "$SI_GROUP" failed "$VIA" stopped "The install was stopped before it finished (after 2 hours, a slow download?). Try again." tools
  [[ "$DT_ERR" == /dev/null ]] || rm -f "$DT_ERR"
  exit 0
}
trap dt_stopped TERM INT HUP
dt_install "$SI_USER" "$HOME_DIR" "$NODE_BIN" "$STATUS_FILE" "$SI_GROUP" "$VIA" || true
trap - TERM INT HUP
[[ "$DT_ERR" == /dev/null ]] || rm -f "$DT_ERR"
exit 0
