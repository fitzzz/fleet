#!/bin/bash
# install.sh [--dry-run] [--uninstall] [--no-app | --app-only] [--base LAYOUT] [--key]
# swarm's own setup. It makes, for the person running it:
#   ~/.local/bin/swarm             link to bin/swarm              ($SWARM_BIN_DIR overrides the folder)
#   ~/.claude/skills/swarm         link to skill/, so /swarm      ($CLAUDE_CONFIG_DIR overrides ~/.claude)
#   ~/.codex/skills/swarm          link to skill/, so $swarm      ($CODEX_HOME overrides ~/.codex)
#   ~/.gemini/config/skills/swarm  link to skill/, for agy leads  (agy's global skills; muse reads ~/.claude/skills)
#   the Companion UI in the Herdr app home                       ($HERDR_APP_HOME overrides ~/.config/herdr-app)
# It changes nothing that is already there and is not its own, and nothing inside ~/Bahamut ($BAHAMUT):
# it checks every path first and stops before writing if one is taken. --base and --key go to
# ui/companion/install.sh. --no-app is for a machine that only runs leads, --app-only for one that only
# has a window on other machines' spaces. --uninstall removes only links that point into this checkout, and the
# Companion's own files. Restore and removal notes: README.md, "Install".
set -euo pipefail
REPO=$(cd "$(dirname "$0")" && pwd)
DRY=0 UNINSTALL=0 APP=1 CLI=1 UI=()
while [ $# -gt 0 ]; do
  case $1 in
    --dry-run) DRY=1; UI+=(--dry-run); shift ;;
    --uninstall) UNINSTALL=1; UI+=(--uninstall); shift ;;
    --no-app) APP=0; shift ;;
    --app-only) CLI=0; shift ;;
    --base) UI+=(--base "$2"); shift 2 ;;
    --key) UI+=(--key); shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ $APP = 1 ] || [ $CLI = 1 ] || { echo "--no-app and --app-only leave nothing to install" >&2; exit 2; }
if [ $CLI = 0 ]; then
  if [ $UNINSTALL = 1 ] && [ ! -f "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/layouts/main.json" ]; then exit 0; fi
  exec "$REPO/ui/companion/install.sh" "${UI[@]}"
fi
BAHAMUT=$(realpath -m "${BAHAMUT:-$HOME/Bahamut}")
APP_HOME=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
# link path -> what it points at
LINKS=(
  "${SWARM_BIN_DIR:-$HOME/.local/bin}/swarm" "$REPO/bin/swarm"
  "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/swarm" "$REPO/skill"
  "${CODEX_HOME:-$HOME/.codex}/skills/swarm" "$REPO/skill"
  "$HOME/.gemini/config/skills/swarm" "$REPO/skill"
)
say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }
inside_bahamut() { case $(realpath -m "$1") in "$BAHAMUT"|"$BAHAMUT"/*) return 0 ;; esac; return 1; }

if [ $UNINSTALL = 1 ]; then
  for ((i = 0; i < ${#LINKS[@]}; i += 2)); do
    link=${LINKS[i]} to=${LINKS[i+1]}
    if [ -L "$link" ] && [ "$(readlink "$link")" = "$to" ]; then say "remove $link"; [ $DRY = 1 ] || rm "$link"
    elif [ -e "$link" ] || [ -L "$link" ]; then echo "leaving $link: it is not this checkout's link"; fi
  done
  if [ $APP = 1 ] && [ -f "$APP_HOME/layouts/main.json" ]; then "$REPO/ui/companion/install.sh" "${UI[@]}" "$APP_HOME"; fi
  exit 0
fi

# Check everything before changing anything.
for ((i = 0; i < ${#LINKS[@]}; i += 2)); do
  link=${LINKS[i]} to=${LINKS[i+1]}
  if inside_bahamut "$(dirname "$link")"; then echo "refusing: $(dirname "$link") is inside $BAHAMUT" >&2; exit 1; fi
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$to" ]; then continue; fi
  if [ -e "$link" ] || [ -L "$link" ]; then echo "refusing: $link already exists and is not a link to $to" >&2; exit 1; fi
done
command -v hc >/dev/null || echo "note: hc (herdr-core) is not on PATH; swarm needs it to run anything"
node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "swarm needs Node 22 or later" >&2; exit 1; }

if [ ! -d "$REPO/node_modules/acorn" ] || [ ! -d "$REPO/node_modules/ajv" ]; then
  say "install dependencies with npm ci in $REPO"; [ $DRY = 1 ] || (cd "$REPO" && npm ci --omit=dev --no-audit --no-fund)
fi
for ((i = 0; i < ${#LINKS[@]}; i += 2)); do
  link=${LINKS[i]} to=${LINKS[i+1]}
  [ -L "$link" ] && continue
  say "link $link -> $to"
  [ $DRY = 1 ] || { mkdir -p "$(dirname "$link")"; ln -s "$to" "$link"; }
done
if [ $APP = 0 ]; then exit 0; fi
if [ -f "$APP_HOME/layouts/main.json" ]; then
  "$REPO/ui/companion/install.sh" "${UI[@]}" "$APP_HOME"
else
  echo "no Herdr app home at $APP_HOME (start herdr-app once, then run this again); the Companion UI was not installed"
fi
