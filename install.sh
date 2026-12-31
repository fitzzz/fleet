#!/bin/bash
# install.sh [--dry-run] [--uninstall | --migrate] [--no-app | --app-only] [--base LAYOUT] [--activate] [--nightly]
# Installs Fleet's commands in ~/.local/bin, its skills in Claude Code, Codex, and Antigravity, and
# its Companion in the Herdr app home. --migrate also moves the XDG state with legacy
# symlinks and swaps the nightly model refresh timer where it is installed. Run it while launches and
# resumes are paused. --nightly installs that timer, on macOS a LaunchAgent. --uninstall removes only this
# installer's files. It runs on Linux and macOS, so it keeps to bash 3.2 and options both systems have.
# See docs/operations/install.md.
set -euo pipefail
REPO=$(cd "$(dirname "$0")" && pwd -P)
MAC=0; [ "$(uname -s)" != Darwin ] || MAC=1
DRY=0 UNINSTALL=0 MIGRATE=0 NIGHTLY=0 APP=1 CLI=1 UI=()
die() { echo "$*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  case $1 in
    --dry-run) DRY=1; UI+=(--dry-run); shift ;;
    --uninstall) UNINSTALL=1; UI+=(--uninstall); shift ;;
    --migrate) MIGRATE=1; shift ;;
    --no-app) APP=0; shift ;;
    --app-only) CLI=0; shift ;;
    --nightly) NIGHTLY=1; shift ;;
    --base) [ $# -ge 2 ] || die "--base needs a layout name"; UI+=(--base "$2"); shift 2 ;;
    --activate) UI+=("$1"); shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ $APP = 1 ] || [ $CLI = 1 ] || die "--no-app and --app-only leave nothing to install"
if [ $MIGRATE = 1 ] && { [ $UNINSTALL = 1 ] || [ $CLI = 0 ]; }; then
  die "--migrate requires the CLI install and cannot be used with --uninstall"
fi
[ $MIGRATE = 0 ] || [ $MAC = 0 ] || die "there is no older install to migrate on macOS"
. "$REPO/ui/companion/real.sh"
BAHAMUT=$(real "${BAHAMUT:-$HOME/Bahamut}")
APP_HOME=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
if [ $CLI = 0 ]; then
  if [ $UNINSTALL = 1 ] && [ ! -f "$APP_HOME/layouts/main.json" ]; then exit 0; fi
  exec "$REPO/ui/companion/install.sh" ${UI[@]+"${UI[@]}"} "$APP_HOME"
fi

STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}
CONFIG_HOME=${XDG_CONFIG_HOME:-$HOME/.config}
BIN_DIR=${FLEET_BIN_DIR:-${SWARM_BIN_DIR:-$HOME/.local/bin}}
CLAUDE_SKILLS=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills
CODEX_SKILLS=${CODEX_HOME:-$HOME/.codex}/skills
GEMINI_SKILLS=$HOME/.gemini/config/skills
LINKS=("$BIN_DIR/fleet" bin/fleet "" "$BIN_DIR/swarm" bin/swarm "")
for suffix in '' -model-research -model-effectiveness-summary; do
  # Third field: where earlier versions pointed the same link, so an update takes it over.
  for dir in "$CLAUDE_SKILLS" "$CODEX_SKILLS" "$GEMINI_SKILLS"; do
    LINKS+=("$dir/fleet$suffix" "skills/fleet$suffix" "skill$suffix")
  done
  for dir in "$CLAUDE_SKILLS" "$CODEX_SKILLS"; do
    LINKS+=("$dir/swarm$suffix" "skills/aliases/swarm$suffix" "skill$suffix skill-swarm$suffix-alias")
  done
  LINKS+=("$GEMINI_SKILLS/swarm$suffix" "" "skill$suffix")
done

UNITS=(fleet-models-refresh.service fleet-models-refresh.timer)
OLD_UNITS=(swarm-models-refresh.service swarm-models-refresh.timer)
UNIT_DIR=$CONFIG_HOME/systemd/user
TIMER=0 # set below: asked for with --nightly, or already installed here

say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }
present() { [ -e "$1" ] || [ -L "$1" ]; }
outside_bahamut() {
  case $(real "$1") in "$BAHAMUT"|"$BAHAMUT"/*) die "refusing: $1 is inside $BAHAMUT" ;; esac
}

# Resolve relative links and links through the old checkout name, including a dangling link
# after the checkout has moved and before its compatibility symlink has been created.
owned_link() {
  local target
  for target in $2; do if owned_target "$1" "$target"; then return 0; fi; done
  return 1
}
owned_target() {
  local link=$1 target=$2 resolved raw
  [ -L "$link" ] || return 1
  resolved=$(real "$link")
  if [ "$resolved" = "$REPO/$target" ]; then return 0; fi
  [ "${REPO##*/}" = fleet ] || return 1
  raw=$(readlink -- "$link")
  if [[ $raw != /* ]]; then raw=$(dirname -- "$link")/$raw; fi
  raw=$(node -p 'path.resolve(process.argv[1])' "$raw")
  [ "$raw" = "${REPO%/*}/swarm/$target" ] && [ ! -e "${REPO%/*}/swarm" ]
}

unit_text() {
  local content escaped
  content=$(cat "$REPO/systemd/$1")
  escaped=${REPO//\\/\\\\}
  escaped=${escaped//\"/\\\"}
  escaped=${escaped//%/%%}
  escaped=${escaped//\$/\$\$}
  printf '%s\n' "${content//@FLEET@/"$escaped"}"
}
managed_unit() {
  [ -f "$1" ] && [ ! -L "$1" ] && head -n 1 -- "$1" | grep -Eq "^# $2-managed([[:space:]:]|$)"
}
if [ $MAC = 1 ]; then
  AGENT=$REPO/bin/fleet-launch-agent
  if [ $NIGHTLY = 1 ] || "$AGENT" ours; then TIMER=1; fi
elif [ $NIGHTLY = 1 ] || managed_unit "$UNIT_DIR/${UNITS[1]}" fleet || managed_unit "$UNIT_DIR/${OLD_UNITS[1]}" swarm; then TIMER=1; fi
same_unit() { [ -f "$UNIT_DIR/$1" ] && [ ! -L "$UNIT_DIR/$1" ] && cmp -s "$UNIT_DIR/$1" <(unit_text "$1"); }
write_unit() {
  local unit=$1 tmp
  mkdir -p -- "$UNIT_DIR"
  tmp=$(mktemp -- "$UNIT_DIR/.$unit.XXXXXX")
  if unit_text "$unit" > "$tmp" && chmod 644 "$tmp" && mv -T -- "$tmp" "$UNIT_DIR/$unit"; then return 0; fi
  rm -f -- "$tmp"
  die "could not write $UNIT_DIR/$unit"
}
remove() { say "remove $1"; [ $DRY = 1 ] || rm -- "$1"; }
companion() { "$REPO/ui/companion/install.sh" ${UI[@]+"${UI[@]}"} "$@" "$APP_HOME"; }
has_companion() { [ $APP = 1 ] && [ -f "$APP_HOME/layouts/main.json" ]; }

if [ $UNINSTALL = 1 ]; then
  for ((i = 0; i < ${#LINKS[@]}; i += 3)); do
    link=${LINKS[i]} to=${LINKS[i+1]} old=${LINKS[i+2]}
    if owned_link "$link" "$to" || owned_link "$link" "$old"; then
      outside_bahamut "$(dirname -- "$link")"
      remove "$link"
    elif present "$link"; then
      echo "leaving $link (it belongs to another install)"
    fi
  done
  if [ $MAC = 1 ]; then
    if [ $TIMER = 1 ]; then
      say "remove $("$AGENT" path)"
      [ $DRY = 1 ] || "$AGENT" remove
    fi
  elif [ $TIMER = 1 ]; then
    outside_bahamut "$UNIT_DIR"
    if managed_unit "$UNIT_DIR/${OLD_UNITS[1]}" swarm; then
      say "disable ${OLD_UNITS[1]}"
      [ $DRY = 1 ] || systemctl --user disable --now "${OLD_UNITS[1]}"
    fi
    for unit in "${OLD_UNITS[@]}"; do
      if managed_unit "$UNIT_DIR/$unit" swarm; then remove "$UNIT_DIR/$unit"; fi
    done
    if same_unit "${UNITS[1]}"; then
      say "disable ${UNITS[1]}"
      [ $DRY = 1 ] || systemctl --user disable --now "${UNITS[1]}"
    fi
    for unit in "${UNITS[@]}"; do
      if same_unit "$unit"; then remove "$UNIT_DIR/$unit"
      elif present "$UNIT_DIR/$unit"; then echo "leaving $UNIT_DIR/$unit (it belongs to another install)"; fi
    done
    [ $DRY = 1 ] || systemctl --user daemon-reload
  fi
  if has_companion; then companion; fi
  exit 0
fi

for ((i = 0; i < ${#LINKS[@]}; i += 3)); do
  link=${LINKS[i]} to=${LINKS[i+1]} old=${LINKS[i+2]}
  if [ -n "$to" ] || owned_link "$link" "$old"; then outside_bahamut "$(dirname -- "$link")"; fi
  if [ -n "$to" ] && present "$link" && ! owned_link "$link" "$to" && ! owned_link "$link" "$old"; then
    die "refusing: $link already exists and belongs to another install"
  fi
done

OLD_TIMER=0
if [ $TIMER = 1 ] && [ $MAC = 1 ]; then
  "$AGENT" check || exit 1
elif [ $TIMER = 1 ]; then
  outside_bahamut "$UNIT_DIR"
  for unit in "${UNITS[@]}"; do
    if present "$UNIT_DIR/$unit" && ! same_unit "$unit" && ! managed_unit "$UNIT_DIR/$unit" fleet; then
      die "refusing: $UNIT_DIR/$unit already exists and belongs to another install"
    fi
  done
  if present "$UNIT_DIR/${OLD_UNITS[1]}"; then OLD_TIMER=1; fi
  if [ $MIGRATE = 1 ]; then
    for unit in "${OLD_UNITS[@]}"; do
      if present "$UNIT_DIR/$unit" && ! managed_unit "$UNIT_DIR/$unit" swarm; then
        die "refusing: $UNIT_DIR/$unit belongs to another install"
      fi
    done
  fi
fi
if [ $MAC = 1 ]; then [ -x /usr/bin/sandbox-exec ] || echo "note: Fleet needs sandbox-exec, which this macOS does not have, for read-only agents"
else command -v bwrap >/dev/null || echo "note: Fleet needs bubblewrap for read-only agents (on Omarchy: sudo pacman -S bubblewrap)"; fi
command -v hc >/dev/null || echo "note: Fleet needs hc (herdr-core) on PATH to run workflows"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || die "Fleet needs Node 22 or later"

shopt -s dotglob nullglob
check_dirs() {
  local home=$1 old=$1/swarm new=$1/fleet
  outside_bahamut "$home"
  if present "$new" && { [ -L "$new" ] || [ ! -d "$new" ]; }; then
    die "refusing: $new must be a local directory"
  fi
  if [ -L "$old" ]; then
    [ -d "$new" ] && [ "$(real "$old")" = "$(real "$new")" ] ||
      die "refusing: $old must be a local directory or a link to $new"
  elif present "$old"; then
    [ -d "$old" ] || die "refusing: $old must be a local directory"
    if [ -d "$new" ]; then
      ! present "$old/runs" || die "refusing: both $old and $new exist and $old contains runs"
      local item
      for item in "$old"/*; do
        ! present "$new/${item##*/}" || die "refusing: $new/${item##*/} already exists"
      done
    fi
  fi
}

check_runs() {
  node --input-type=module - "$REPO" "$STATE_HOME" <<'JS'
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo, state] = process.argv.slice(2);
const { engineHeld, lockOwner, pidNamespace, readJson } = await import(pathToFileURL(join(repo, 'src/state.mjs')));
const currentNamespace = pidNamespace();
for (const name of ['swarm', 'fleet']) {
  const root = join(state, name, 'runs');
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') continue;
    throw error;
  }
  for (const entry of entries) {
    const dir = join(root, entry.name);
    if (!entry.isDirectory() && !(entry.isSymbolicLink() && statSync(dir, { throwIfNoEntry: false })?.isDirectory())) continue;
    const namespace = readJson(join(dir, 'run.json'))?.pidNamespace;
    const resuming = namespace && namespace !== currentNamespace
      ? existsSync(join(dir, 'resume.lock'))
      : Boolean(lockOwner(dir, 'resume.lock'));
    if (engineHeld(dir) || resuming) {
      console.error(`refusing: ${dir} has a live engine or resume lock; wait for it to finish before migrating`);
      process.exit(1);
    }
  }
}
JS
}

migrate_dir() {
  local old=$1/swarm new=$1/fleet
  [ ! -L "$old" ] || return 0
  if [ -d "$old" ] && [ -d "$new" ]; then
    check_dirs "$1"
    local item
    for item in "$old"/*; do
      say "move $item to $new/"
      [ $DRY = 1 ] || mv -nT -- "$item" "$new/${item##*/}"
    done
    [ $DRY = 1 ] || rmdir -- "$old"
  elif [ -d "$old" ]; then
    say "move $old to $new"
    [ $DRY = 1 ] || { mv -nT -- "$old" "$new"; [ ! -d "$old" ] || die "could not move $old to $new"; }
  elif [ ! -d "$new" ]; then
    return 0
  fi
  say "link $old -> fleet"
  [ $DRY = 1 ] || ln -sT -- fleet "$old"
}

if [ $MIGRATE = 1 ]; then
  check_dirs "$STATE_HOME"
  if [ "$(real "$CONFIG_HOME")" = "$(real "$STATE_HOME")" ]; then
    die "state and configuration share a directory; state cannot be moved independently"
  fi
  check_runs
  if [ $DRY = 0 ] && has_companion; then companion --dry-run >/dev/null; fi
fi
if [ ! -d "$REPO/node_modules/acorn" ] || [ ! -d "$REPO/node_modules/ajv" ]; then
  say "install dependencies with npm ci in $REPO"
  [ $DRY = 1 ] || (cd "$REPO" && npm ci --omit=dev --no-audit --no-fund)
fi
if [ $MIGRATE = 1 ]; then
  # Recheck after dependency install and companion preflight, immediately before moving the directories.
  if [ $DRY = 0 ]; then check_runs; fi
  migrate_dir "$STATE_HOME"
  echo "leaving configuration in $CONFIG_HOME untouched; Fleet also reads the legacy config and saved workflows"
fi
for ((i = 0; i < ${#LINKS[@]}; i += 3)); do
  link=${LINKS[i]} to=${LINKS[i+1]} old=${LINKS[i+2]}
  if [ -z "$to" ]; then
    if owned_link "$link" "$old"; then remove "$link"; fi
    continue
  fi
  [ -L "$link" ] && [ "$(readlink -- "$link")" = "$REPO/$to" ] && continue
  say "link $link -> $REPO/$to"
  if [ $DRY = 0 ]; then
    mkdir -p -- "$(dirname -- "$link")"
    if owned_link "$link" "$to" || owned_link "$link" "$old"; then ln -sfn -- "$REPO/$to" "$link"
    else ln -sn -- "$REPO/$to" "$link"; fi
  fi
done
if [ $TIMER = 1 ] && [ $MAC = 1 ]; then
  say "write $("$AGENT" path) and start it at 00:00 daily"
  [ $DRY = 1 ] || "$AGENT" install
elif [ $TIMER = 1 ]; then
  for unit in "${UNITS[@]}"; do
    if same_unit "$unit"; then continue; fi
    say "write $UNIT_DIR/$unit"
    [ $DRY = 1 ] || write_unit "$unit"
  done
  if [ $OLD_TIMER = 1 ] && [ $MIGRATE = 0 ]; then
    echo "run install.sh --migrate to switch the nightly timer to ${UNITS[1]}"
  else
    say "enable ${UNITS[1]} (00:00 daily)"
    [ $DRY = 1 ] || { systemctl --user daemon-reload; systemctl --user enable --now "${UNITS[1]}"; }
  fi
  if [ $MIGRATE = 1 ]; then
    if [ $OLD_TIMER = 1 ]; then
      say "disable ${OLD_UNITS[1]}"
      [ $DRY = 1 ] || systemctl --user disable --now "${OLD_UNITS[1]}"
    fi
    retired=0
    for unit in "${OLD_UNITS[@]}"; do
      if managed_unit "$UNIT_DIR/$unit" swarm; then remove "$UNIT_DIR/$unit"; retired=1; fi
    done
    [ $retired = 0 ] || [ $DRY = 1 ] || systemctl --user daemon-reload
  fi
fi
if has_companion; then
  companion
elif [ $APP = 1 ]; then
  echo "no Herdr app home at $APP_HOME (start herdr-app once, then run this again)"
fi
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on your PATH, so your shell and agents cannot find fleet. Add it to ~/$([ $MAC = 1 ] && echo .zprofile || echo .bashrc) and open a new terminal:"
     echo "  export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
