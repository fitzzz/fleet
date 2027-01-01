#!/bin/bash
# install.sh [--base LAYOUT] [--activate] [--uninstall | --retire-legacy] [--dry-run] [APP_HOME]
# Puts the fleet companion into a Herdr app home (default $HERDR_APP_HOME, else ~/.config/herdr-app):
# copies the two mods. The layout that shows the fleet slot is a base named once with --base and
# recorded in .fleet-companion.base; later runs reuse it (D120). A base with the slot (a node whose
# content.mod is "fleet-bar" or "swarm-bar") is used as it is; one without gets layouts/fleet.json, the base with a fleet
# slot at the right of the tab bar. A home with no recorded base and no --base gets its mods updated and
# nothing else, with the commands to choose a base. --activate switches once to fleet when the base needs
# a layout copy. With a base that has the slot, an
# unchanged fleet.json it wrote is moved to a new .fleet-companion-backup/<UTC time>.<random>/ when the window
# is known not to show it.
# --retire-legacy removes the old bar after cutover. The popup that started workflows is gone (D172): any run removes it.
# --uninstall removes what this made. It keeps a record of the files it wrote
# (.fleet-companion.sha256), and replaces or removes only those: a folder or layout of the same name with
# any other file, or with one of its files changed since, is left alone. Notes: README.md in this folder.
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
. "$SRC/real.sh"
BASE= ARG_BASE=0 ACTIVATE=0 UNINSTALL=0 RETIRE_LEGACY=0 DRY=0 H=
while [ $# -gt 0 ]; do
  case $1 in
    --base) BASE=${2-}; ARG_BASE=1; shift 2 || { echo "--base needs a layout name" >&2; exit 2; } ;;
    --activate) ACTIVATE=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --retire-legacy) RETIRE_LEGACY=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) H=$1; shift ;;
  esac
done
H=${H:-${HERDR_APP_HOME:-$HOME/.config/herdr-app}}
BAHAMUT=$(real "${BAHAMUT:-$HOME/Bahamut}")
MODS=(fleet fleet-bar)
ALIAS=$H/mods/swarm
TARGETS=("${MODS[@]/#/$H/mods/}" "$H/layouts/fleet.json")
RECORD=$H/.fleet-companion.sha256
BASE_RECORD=$H/.fleet-companion.base
BACKUP=$H/.fleet-companion-backup
OLD_RECORD=$H/.swarm-companion.sha256
OLD_BASE_RECORD=$H/.swarm-companion.base
[ $ACTIVATE = 0 ] || [ $UNINSTALL = 0 ] || { echo "--activate and --uninstall do not go together" >&2; exit 2; }
[ $RETIRE_LEGACY = 0 ] || [ $((ACTIVATE + UNINSTALL + ARG_BASE)) = 0 ] || {
  echo "--retire-legacy runs separately from installation and uninstall" >&2; exit 2;
}

[ -f "$H/layouts/main.json" ] || { echo "no $H/layouts/main.json: start Herdr once with this home first" >&2; exit 1; }
# Never write into a file or folder that is a link, or that lives in Bahamut: those belong to someone else.
# A base layout is only read, so it may be a link.
CHECK=("$H" "$H/mods" "$H/layouts" "${TARGETS[@]}" "$RECORD" "$BASE_RECORD" "$BACKUP")
for t in "${CHECK[@]}"; do
  [ -L "$t" ] && { echo "refusing: $t is a link ($(readlink "$t")), not this app's own file" >&2; exit 1; }
  case $(real "$t") in "$BAHAMUT"|"$BAHAMUT"/*) echo "refusing: $t is inside $BAHAMUT" >&2; exit 1 ;; esac
done

# The base is named, never guessed: --base, else the one recorded by an earlier --base. A recorded base
# that no longer works stops the run before anything is written; it never falls back to main.
name_ok() { [[ $1 =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ ]] && [[ $1 != *..* ]] && [[ $1 != fleet && $1 != swarm ]]; }
WAS= WAS_SLOT=
RECORDED_BASE=$BASE_RECORD
if [ ! -e "$BASE_RECORD" ] && [ -f "$OLD_BASE_RECORD" ]; then RECORDED_BASE=$OLD_BASE_RECORD; fi
if [ -f "$RECORDED_BASE" ]; then read -r WAS WAS_SLOT < "$RECORDED_BASE" || true; fi
REPAIR="run $0 --base <layout> (the layout that should show the fleet bar)"
if [ $ARG_BASE = 1 ]; then
  name_ok "$BASE" || { echo "refusing --base '$BASE': name a layout in $H/layouts by its plain name, such as main (not fleet, no '/' or '..')" >&2; exit 1; }
elif [ -e "$RECORDED_BASE" ]; then
  BASE=$WAS
  name_ok "$BASE" || { echo "the base recorded in $RECORDED_BASE ('$BASE') is not a layout name; $REPAIR" >&2; exit 1; }
  case $WAS_SLOT in slot|wrap) ;; *) echo "the base recorded in $RECORDED_BASE says '$WAS_SLOT', not slot or wrap; $REPAIR" >&2; exit 1 ;; esac
elif [ $UNINSTALL = 1 ]; then
  BASE=main # an install from before the record: it extended main unless told otherwise
elif [ $ACTIVATE = 1 ]; then
  echo "--activate needs a base: $0 --base <layout> --activate" >&2; exit 1
fi
FROM="the base"; [ $ARG_BASE = 1 ] || FROM="the recorded base"

# What the base is: "slot" when its tree already mounts either bar, else "wrap" with
# the fleet layout written to $NEW_LAYOUT: the base with its tab bar made a row of the tabs and the fleet
# slot, which sizes itself to what it shows. A base with neither is no base.
HAS_SLOT=0 LAYOUT_OK=0
NEW_LAYOUT=$(mktemp)
trap 'rm -f "$NEW_LAYOUT"' EXIT
if [ -n "$BASE" ]; then
  if [ ! -r "$H/layouts/$BASE.json" ] || [ ! -f "$H/layouts/$BASE.json" ]; then
    echo "no readable layout $BASE in $H/layouts ($FROM)" >&2
    [ $ARG_BASE = 1 ] || echo "$REPAIR" >&2
    exit 1
  fi
  if KIND=$(node - "$H/layouts/$BASE.json" "$BASE" "$NEW_LAYOUT" <<'JS'
const fs = require('fs');
const [file, base, out] = process.argv.slice(2);
let tree;
try { tree = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`layout ${base} is not valid JSON: ${e.message}`); process.exit(1); }
const nodes = (node) => [node, ...(Array.isArray(node?.children) ? node.children.flatMap(nodes) : [])];
const bar = nodes(tree).find((n) => ['fleet-bar', 'swarm-bar'].includes(n?.content?.mod));
if (bar) { console.log(bar.content.mod); process.exit(0); }
let found = false;
const wrap = (node) => {
  if (node.id === 'tabs') {
    found = true;
    return { id: 'tabs-row', type: 'row', size: node.size, resizable: false, children: [
      { ...node, size: { weight: 1 } },
      { id: 'fleet-bar', type: 'block', size: { px: 120 }, window_drag: true, content: { mod: 'fleet-bar' } },
    ] };
  }
  return Array.isArray(node.children) ? { ...node, children: node.children.map(wrap) } : node;
};
const wrapped = wrap(tree);
if (!found) { console.error(`layout ${base} has no fleet-bar slot and no node with id "tabs" to put one beside`); process.exit(1); }
delete wrapped.cloned_from;
fs.writeFileSync(out, JSON.stringify(wrapped, null, 2) + '\n');
console.log('wrap');
JS
  ); then
    [[ "$KIND" == *-bar ]] && HAS_SLOT=1
    [ "$KIND" = wrap ] && LAYOUT_OK=1
  elif [ $UNINSTALL = 0 ]; then
    [ $ARG_BASE = 1 ] || echo "$REPAIR" >&2
    exit 1
  fi
  # A recorded base that had the slot and has lost it is not wrapped behind the person's back.
  if [ $ARG_BASE = 0 ] && [ $UNINSTALL = 0 ] && [ "$WAS_SLOT" = slot ] && [ $HAS_SLOT = 0 ]; then
    echo "the recorded base $BASE no longer has its fleet-bar slot; put it back, or $REPAIR" >&2; exit 1
  fi
fi
# The fleet layout is written by --activate with a base that needs it, and kept current by later runs
# once it is there; never without a base, and never in place of a base that has the slot.
WRITE_LAYOUT=0
if [ $UNINSTALL = 0 ] && [ $LAYOUT_OK = 1 ]; then
  if [ $ACTIVATE = 1 ] || [ -e "$H/layouts/fleet.json" ]; then WRITE_LAYOUT=1; fi
fi

# macOS has shasum, and sha256sum only from version 15.
if command -v sha256sum >/dev/null; then sums() { sha256sum -- "$@"; }; else sums() { shasum -a 256 -- "$@"; }; fi
# A file this installer wrote: in its record with the same checksum. Before there was a record (an install
# by an earlier version), a mod file this repository has had in any commit, or the fleet layout it would
# write now.
REPO=$(git -C "$SRC" rev-parse --show-toplevel 2>/dev/null || true)
wrote() {
  local rel=${1#"$H"/}
  if [ -f "$RECORD" ]; then grep -qxF -- "$(cd "$H" && sums "$rel")" "$RECORD"; return; fi
  case $rel in
    mods/swarm/*|mods/swarm-bar/*|mods/swarm-start/*|layouts/swarm.json)
      if [ -f "$OLD_RECORD" ]; then grep -qxF -- "$(cd "$H" && sums "$rel")" "$OLD_RECORD"; return; fi
      [[ "$rel" == mods/* && -n "$REPO" ]] && git -C "$REPO" cat-file -e "$(git hash-object -- "$1")" 2>/dev/null ;;
    layouts/fleet.json) [ $LAYOUT_OK = 1 ] && cmp -s "$1" "$NEW_LAYOUT" ;;
    mods/*) cmp -s "$1" "$SRC/$rel" || { [ -n "$REPO" ] && git -C "$REPO" cat-file -e "$(git hash-object -- "$1")" 2>/dev/null; } ;;
    *) return 1 ;;
  esac
}
# The Herdr app writes these into every mod folder it loads; they are neither ours nor the person's.
APP_FILES=(! -name gpui-kit.d.ts ! -name herdr.d.ts ! -name jsconfig.json)
# A target is this installer's when it holds only plain files it wrote (an empty folder loses nothing).
ours() {
  local f
  [ -z "$(find "$1" ! -type d ! -type f -print)" ] || return 1
  while IFS= read -r -d '' f; do wrote "$f" || return 1; done < <(find "$1" -type f "${APP_FILES[@]}" -print0)
}
LEGACY_TARGETS=("$H/mods/swarm-bar" "$H/layouts/swarm.json")
POPUPS=("$H/mods/fleet-start" "$H/mods/swarm-start")
ALIAS_OWNED=0
BRIDGES=()
OWN=()
if [ $RETIRE_LEGACY = 0 ]; then
  if [ ! -L "$ALIAS" ] && { [ ! -e "$ALIAS" ] || { [ -d "$ALIAS" ] && ours "$ALIAS"; }; }; then
    ALIAS_OWNED=1
    TARGETS+=("$ALIAS")
  fi
  for t in "${LEGACY_TARGETS[@]}"; do
    if [ -L "$t" ] || { [ -e "$t" ] && ! ours "$t"; }; then
      echo "leaving $t: it is a link or has files this installer did not write, or changed since"
    elif [ -e "$t" ]; then
      if [ $UNINSTALL = 1 ]; then TARGETS+=("$t")
      elif [ -d "$t" ] && [[ "$t" == "$H/mods/"* ]]; then
        BRIDGES+=("${t##*/}")
        TARGETS+=("$t")
      fi
    fi
  done
  for t in "${TARGETS[@]}"; do
    if [ ! -e "$t" ] || ours "$t"; then OWN+=("$t"); continue; fi
    if [ $UNINSTALL = 1 ]; then echo "leaving $t: it has files this installer did not write, or changed since"
    elif [ "$t" = "$H/layouts/fleet.json" ] && ! { [ $ACTIVATE = 1 ] && [ $LAYOUT_OK = 1 ]; }; then WRITE_LAYOUT=0 # not ours, and this run need not write it
    else echo "refusing: $t has files this installer did not write, or changed since; move it away to install" >&2; exit 1; fi
  done
fi

HERDR_APP=$(command -v herdr-app || echo /Applications/Herdr.app/Contents/MacOS/herdr-app)
# The popup that started saved workflows (D172), removed wherever an earlier version put it.
remove_popups() {
  local t
  for t in "${POPUPS[@]}"; do
    if [ -L "$t" ] || { [ -e "$t" ] && ! ours "$t"; }; then echo "leaving $t: it is a link or has files this installer did not write, or changed since"
    elif [ -e "$t" ]; then say "remove $t"; [ $DRY = 1 ] || rm -rf -- "$t"; fi
  done
}
app() { HERDR_APP_HOME="$H" "$HERDR_APP" "$@"; }
shown() { app status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).layout??"")}catch{}})'; }
say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }
# The window's layout, read once; empty when the app cannot say (not running, or an answer it cannot parse).
SHOWN=$(shown || true)

# Keep legacy files until the console has switched the layout slot.
if [ $RETIRE_LEGACY = 1 ]; then
  if [ -z "$SHOWN" ] || [ "$SHOWN" = swarm ] || [ "${KIND-}" = swarm-bar ]; then
    echo "load the updated layout before retiring the old bar" >&2; exit 1
  fi
  node - "$H/layouts/$SHOWN.json" <<'JS'
const fs = require('fs');
const [layoutFile] = process.argv.slice(2);
const hasOldBar = (n) => n?.content?.mod === 'swarm-bar' || (n?.children ?? []).some(hasOldBar);
const layout = JSON.parse(fs.readFileSync(layoutFile, 'utf8'));
if (hasOldBar(layout)) {
  console.error('update the layout before retiring the old bar');
  process.exit(1);
}
JS
  for t in "${LEGACY_TARGETS[@]}"; do
    if [ -L "$t" ] || { [ -e "$t" ] && ! ours "$t"; }; then
      echo "leaving $t: it has files this installer did not write, or changed since"
    elif [ -e "$t" ]; then
      say "remove $t"
      [ $DRY = 1 ] || rm -rf -- "$t"
    fi
  done
  exit 0
fi

# The two OSC application ids share the Fleet icon. Only an installer-owned legacy
# entry is repointed, and a person's existing Fleet entry is respected.
PROGRAMS=$H/programs.json
programs() {
  if [ -L "$PROGRAMS" ]; then echo "leaving $PROGRAMS: it is a link; add the Fleet engine's icon there if needed"; return; fi
  case $(real "$PROGRAMS") in "$BAHAMUT"/*) echo "leaving $PROGRAMS: it is inside $BAHAMUT"; return ;; esac
  node - "$PROGRAMS" "$UNINSTALL" <<'JS'
const fs = require('fs');
const [path, uninstall] = process.argv.slice(2);
const doc = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : {};
const programs = doc.programs ?? {};
const entry = (name, mod = 'fleet') => ({ name, icon: `mods/${mod}/icon.svg`, tint: false });
const matches = (now, expected) => now && Object.keys(now).length === Object.keys(expected).length &&
  Object.entries(expected).every(([key, value]) => now[key] === value);
const fleet = entry('fleet');
const bridged = entry('swarm');
let changed = false;
if (uninstall === '1') {
  for (const expected of [fleet, bridged, entry('swarm', 'swarm')]) {
    if (!matches(programs[expected.name], expected)) continue;
    delete programs[expected.name];
    changed = true;
  }
} else {
  if (matches(programs.swarm, entry('swarm', 'swarm'))) {
    programs.swarm = bridged;
    changed = true;
  }
  if (!Object.hasOwn(programs, 'fleet')) {
    programs.fleet = fleet;
    changed = true;
  }
}
if (!changed) process.exit(0);
if (Object.keys(programs).length) doc.programs = programs;
else delete doc.programs;
if (!Object.keys(doc).length) fs.rmSync(path);
else fs.writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
console.log(`updated the Fleet engine's icon in ${path}`);
JS
}

remove_popups
if [ $UNINSTALL = 1 ]; then
  [ $DRY = 1 ] || programs
  # Switch back only from the fleet layout this run deletes, and only to a base that is there.
  if [[ "$SHOWN" = fleet || "$SHOWN" = swarm ]] && [ -e "$H/layouts/$SHOWN.json" ] && [[ " ${OWN[*]-} " == *" $H/layouts/$SHOWN.json "* ]]; then
    if [ -f "$H/layouts/$BASE.json" ]; then say "switch the window to $BASE"; [ $DRY = 1 ] || app do layout.switch "{\"name\":\"$BASE\"}" >/dev/null
    else echo "the window shows $SHOWN and its base $BASE is gone: pick a layout with ctrl-shift-l"; fi
  fi
  for t in ${OWN[@]+"${OWN[@]}"}; do [ -e "$t" ] && { say "remove $t"; [ $DRY = 1 ] || rm -rf "$t"; }; done
  for t in "$RECORD" "$BASE_RECORD" "$OLD_RECORD" "$OLD_BASE_RECORD"; do
    if [ -f "$t" ] && [ ! -L "$t" ]; then say "remove $t"; [ $DRY = 1 ] || rm -f -- "$t"; fi
  done
  exit 0
fi

for m in "${MODS[@]}"; do say "copy mods/$m to $H/mods/$m"; done
if [ $ALIAS_OWNED = 1 ]; then say "install the saved-pane alias at $ALIAS"
else echo "leaving $ALIAS: it is a link or has files this installer did not write, or changed since"; fi
for m in ${BRIDGES[@]+"${BRIDGES[@]}"}; do say "update mods/$m from mods/fleet${m#swarm}"; done
NEW_RECORD=
if [ $ARG_BASE = 1 ]; then
  NEW_RECORD="$BASE $([ $HAS_SLOT = 1 ] && echo slot || echo wrap)"
  if [ "$RECORDED_BASE" = "$BASE_RECORD" ] && [ "$WAS $WAS_SLOT" = "$NEW_RECORD" ]; then NEW_RECORD=
  elif [ -n "$WAS" ] && [ "$WAS" != "$BASE" ]; then say "replace the recorded base $WAS with $BASE in $BASE_RECORD"
  else say "record $BASE as the base in $BASE_RECORD"; fi
elif [ "$RECORDED_BASE" = "$OLD_BASE_RECORD" ]; then
  NEW_RECORD="$BASE $([ $HAS_SLOT = 1 ] && echo slot || echo wrap)"
  say "carry the recorded base $BASE into $BASE_RECORD"
elif [ -n "$BASE" ] && [ "$WAS_SLOT" = wrap ] && [ $HAS_SLOT = 1 ]; then
  NEW_RECORD="$BASE slot"
fi
if [ -z "$BASE" ]; then
  echo "no base layout is recorded, so no layout was written or switched. To choose one:"
  echo "  $0 --base <layout>              # a layout with the fleet-bar slot is used as it is; one without gets layouts/fleet.json"
  echo "  $0 --base <layout> --activate   # the same, and switch the window to it once"
elif [ $HAS_SLOT = 1 ]; then
  echo "layouts/$BASE.json has the $KIND slot, so it needs no fleet layout"
  # An old generated fleet.json would stay in the layout cycle as a second whole layout. It is retired
  # (moved to a hidden backup the app does not load) only while the record lists it unchanged and the
  # window is not showing it.
  if [ -e "$H/layouts/fleet.json" ]; then
    if ! { [ -f "$RECORD" ] && grep -qxF -- "$(cd "$H" && sums layouts/fleet.json)" "$RECORD"; }; then
      echo "leaving $H/layouts/fleet.json: it is not in $RECORD as written, so it is changed or not this installer's; remove it by hand if it is not wanted"
    elif [ -z "$SHOWN" ]; then
      echo "leaving $H/layouts/fleet.json: the window's layout could not be read, so it may be showing it; run again with the app running to retire it, or remove it by hand"
    elif [ "$SHOWN" = fleet ]; then
      echo "leaving $H/layouts/fleet.json: the window shows it; switch to $BASE (ctrl-shift-l) and run again to retire it, or remove it by hand"
    else
      RETIRE=$(date -u +%Y%m%dT%H%M%SZ)
      say "retire $H/layouts/fleet.json to $BACKUP/$RETIRE.<random>/layouts/fleet.json"
    fi
  fi
elif [ $WRITE_LAYOUT = 1 ]; then say "write $H/layouts/fleet.json from layouts/$BASE.json"
else echo "layouts/$BASE.json has no fleet-bar slot; $0 --activate writes layouts/fleet.json from it and switches to it"; fi
[ $DRY = 1 ] && exit 0

mkdir -p "$H/mods"
# Every target was checked above: what is there now is this installer's own.
for m in "${MODS[@]}"; do rm -rf "$H/mods/$m"; cp -r "$SRC/mods/$m" "$H/mods/$m"; done
# Herdr loads saved mod names from their own directories and disallows sibling imports.
if [ $ALIAS_OWNED = 1 ]; then rm -rf "$ALIAS"; cp -r "$SRC/mods/fleet" "$ALIAS"; fi
for m in ${BRIDGES[@]+"${BRIDGES[@]}"}; do
  rm -rf -- "$H/mods/$m"
  cp -r "$SRC/mods/fleet${m#swarm}" "$H/mods/$m"
done
[ $WRITE_LAYOUT = 0 ] || cat "$NEW_LAYOUT" > "$H/layouts/fleet.json"
if [ -n "${RETIRE-}" ]; then
  mkdir -p "$BACKUP"; RETIRE=$(mktemp -d "$BACKUP/$RETIRE.XXXXXX") # a new folder each time, so no backup is overwritten
  mkdir "$RETIRE/layouts"; mv "$H/layouts/fleet.json" "$RETIRE/layouts/fleet.json"; echo "retired $H/layouts/fleet.json to $RETIRE/layouts/fleet.json"
fi
T=$(mktemp "$RECORD.XXXXXX")
(
  PREVIOUS=$RECORD
  if [ ! -f "$PREVIOUS" ]; then PREVIOUS=$OLD_RECORD; fi
  if [ -f "$PREVIOUS" ]; then
    awk '$2 == "layouts/swarm.json"' "$PREVIOUS"
    for m in swarm-bar swarm-start; do
      if [ -e "$H/mods/$m" ] && [[ " ${BRIDGES[*]-} " != *" $m "* ]]; then awk -v path="mods/$m/" 'index($2, path) == 1' "$PREVIOUS"; fi
    done
    if [ $ALIAS_OWNED = 0 ]; then awk '$2 ~ /^mods\/swarm\//' "$PREVIOUS"; fi
  fi
  cd "$H"
  for t in "${OWN[@]}"; do if [ -e "$t" ]; then find "${t#"$H"/}" -type f "${APP_FILES[@]}" -print0; fi; done | sort -z | while IFS= read -r -d '' f; do sums "$f"; done
) > "$T"
mv -f "$T" "$RECORD"
if [ -n "$NEW_RECORD" ]; then T=$(mktemp "$BASE_RECORD.XXXXXX"); echo "$NEW_RECORD" > "$T"; mv -f "$T" "$BASE_RECORD"; fi
programs
for m in "${MODS[@]}" ${BRIDGES[@]+"${BRIDGES[@]}"}; do app check "$H/mods/$m"; done
if [ $ALIAS_OWNED = 1 ]; then app check "$ALIAS"; fi
# Only --activate switches the window, and only once.
TO=; [ $WRITE_LAYOUT = 1 ] && TO=fleet
if [ $ACTIVATE = 1 ] && [ -n "$TO" ]; then
  if [ "$SHOWN" = "$TO" ]; then echo "installed: the window already shows $TO"
  else app do layout.switch "{\"name\":\"$TO\"}" >/dev/null && echo "switched the window to $TO"; fi
elif [ $HAS_SLOT = 1 ]; then
  echo "installed: $BASE already has the fleet slot"
elif [ -n "$TO" ]; then
  echo "installed: $TO shows the fleet bar; the window's layout was not changed (pick it with ctrl-shift-l, or run again with --activate)"
else
  echo "installed: the mods are updated"
fi
