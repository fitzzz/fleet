#!/bin/bash
# install.sh [--base LAYOUT] [--activate] [--key] [--uninstall] [--dry-run] [APP_HOME]
# Puts the swarm companion into a Herdr app home (default $HERDR_APP_HOME, else ~/.config/herdr-app):
# copies the three mods. The layout that shows the swarm slot is a base named once with --base and
# recorded in .swarm-companion.base; later runs reuse it (D120). A base with the slot (a node whose
# content.mod is "swarm-bar") is used as it is; one without gets layouts/swarm.json, the base with a swarm
# slot at the right of the tab bar. A home with no recorded base and no --base gets its mods updated and
# nothing else, with the commands to choose a base. No run switches the window's layout except --activate,
# which switches once: to the base when it has the slot, else to swarm. With a base that has the slot, an
# unchanged swarm.json it wrote is moved to a new .swarm-companion-backup/<UTC time>.<random>/ when the window
# is known not to show it.
# --key also binds ctrl-shift-s (start a workflow) in the global section of keys.json, which makes
# that file yours for good (the app stops adding new default keys to an edited keys.json).
# --uninstall removes what this made. It keeps a record of the files it wrote
# (.swarm-companion.sha256), and replaces or removes only those: a folder or layout of the same name with
# any other file, or with one of its files changed since, is left alone. Notes: README.md in this folder.
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
BASE= ARG_BASE=0 ACTIVATE=0 KEY=0 UNINSTALL=0 DRY=0 H=
while [ $# -gt 0 ]; do
  case $1 in
    --base) BASE=${2-}; ARG_BASE=1; shift 2 || { echo "--base needs a layout name" >&2; exit 2; } ;;
    --activate) ACTIVATE=1; shift ;;
    --key) KEY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) H=$1; shift ;;
  esac
done
H=${H:-${HERDR_APP_HOME:-$HOME/.config/herdr-app}}
BAHAMUT=$(realpath -m "${BAHAMUT:-$HOME/Bahamut}")
MODS=(swarm swarm-bar swarm-start)
TARGETS=("${MODS[@]/#/$H/mods/}" "$H/layouts/swarm.json")
RECORD=$H/.swarm-companion.sha256
BASE_RECORD=$H/.swarm-companion.base
BACKUP=$H/.swarm-companion-backup
[ $ACTIVATE = 0 ] || [ $UNINSTALL = 0 ] || { echo "--activate and --uninstall do not go together" >&2; exit 2; }

[ -f "$H/layouts/main.json" ] || { echo "no $H/layouts/main.json: start Herdr once with this home first" >&2; exit 1; }
# Never write into a file or folder that is a link, or that lives in Bahamut: those belong to someone else.
# keys.json is checked only when it would be written. A base layout is only read, so it may be a link.
CHECK=("$H" "$H/mods" "$H/layouts" "${TARGETS[@]}" "$RECORD" "$BASE_RECORD" "$BACKUP")
if [ $KEY = 1 ] || { [ $UNINSTALL = 1 ] && grep -qs '"mod.open:swarm-start"' "$H/keys.json"; }; then CHECK+=("$H/keys.json"); fi
for t in "${CHECK[@]}"; do
  [ -L "$t" ] && { echo "refusing: $t is a link ($(readlink "$t")), not this app's own file" >&2; exit 1; }
  case $(realpath -m "$t") in "$BAHAMUT"|"$BAHAMUT"/*) echo "refusing: $t is inside $BAHAMUT" >&2; exit 1 ;; esac
done

# The base is named, never guessed: --base, else the one recorded by an earlier --base. A recorded base
# that no longer works stops the run before anything is written; it never falls back to main.
name_ok() { [[ $1 =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ ]] && [[ $1 != *..* ]] && [ "$1" != swarm ]; }
WAS= WAS_SLOT=
if [ -f "$BASE_RECORD" ]; then read -r WAS WAS_SLOT < "$BASE_RECORD" || true; fi
REPAIR="run $0 --base <layout> (the layout that should show the swarm bar)"
if [ $ARG_BASE = 1 ]; then
  name_ok "$BASE" || { echo "refusing --base '$BASE': name a layout in $H/layouts by its plain name, such as main (not swarm, no '/' or '..')" >&2; exit 1; }
elif [ -n "$WAS" ] || [ -e "$BASE_RECORD" ]; then
  BASE=$WAS
  name_ok "$BASE" || { echo "the base recorded in $BASE_RECORD ('$BASE') is not a layout name; $REPAIR" >&2; exit 1; }
  case $WAS_SLOT in slot|wrap) ;; *) echo "the base recorded in $BASE_RECORD says '$WAS_SLOT', not slot or wrap; $REPAIR" >&2; exit 1 ;; esac
elif [ $UNINSTALL = 1 ]; then
  BASE=main # an install from before the record: it extended main unless told otherwise
elif [ $ACTIVATE = 1 ]; then
  echo "--activate needs a base: $0 --base <layout> --activate" >&2; exit 1
fi
FROM="the base"; [ $ARG_BASE = 1 ] || FROM="the recorded base"

# What the base is: "slot" when a node in its tree has content.mod exactly "swarm-bar", else "wrap" with
# the swarm layout written to $NEW_LAYOUT: the base with its tab bar made a row of the tabs and the swarm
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
if (nodes(tree).some((n) => n?.content?.mod === 'swarm-bar')) { console.log('slot'); process.exit(0); }
let found = false;
const wrap = (node) => {
  if (node.id === 'tabs') {
    found = true;
    return { id: 'tabs-row', type: 'row', size: node.size, resizable: false, children: [
      { ...node, size: { weight: 1 } },
      { id: 'swarm-bar', type: 'block', size: { px: 120 }, window_drag: true, content: { mod: 'swarm-bar' } },
    ] };
  }
  return Array.isArray(node.children) ? { ...node, children: node.children.map(wrap) } : node;
};
const wrapped = wrap(tree);
if (!found) { console.error(`layout ${base} has no swarm-bar slot and no node with id "tabs" to put one beside`); process.exit(1); }
delete wrapped.cloned_from;
fs.writeFileSync(out, JSON.stringify(wrapped, null, 2) + '\n');
console.log('wrap');
JS
  ); then
    [ "$KIND" = slot ] && HAS_SLOT=1
    [ "$KIND" = wrap ] && LAYOUT_OK=1
  elif [ $UNINSTALL = 0 ]; then
    [ $ARG_BASE = 1 ] || echo "$REPAIR" >&2
    exit 1
  fi
  # A recorded base that had the slot and has lost it is not wrapped behind the person's back.
  if [ $ARG_BASE = 0 ] && [ $UNINSTALL = 0 ] && [ "$WAS_SLOT" = slot ] && [ $HAS_SLOT = 0 ]; then
    echo "the recorded base $BASE no longer has its swarm-bar slot; put it back, or $REPAIR" >&2; exit 1
  fi
fi
# The swarm layout is written by --activate with a base that needs it, and kept current by later runs
# once it is there; never without a base, and never in place of a base that has the slot.
WRITE_LAYOUT=0
if [ $UNINSTALL = 0 ] && [ $LAYOUT_OK = 1 ]; then
  if [ $ACTIVATE = 1 ] || [ -e "$H/layouts/swarm.json" ]; then WRITE_LAYOUT=1; fi
fi

# A file this installer wrote: in its record with the same checksum. Before there was a record (an install
# by an earlier version), a mod file this repository has had in any commit, or the swarm layout it would
# write now.
REPO=$(git -C "$SRC" rev-parse --show-toplevel 2>/dev/null || true)
wrote() {
  local rel=${1#"$H"/}
  if [ -f "$RECORD" ]; then grep -qxF -- "$(cd "$H" && sha256sum -- "$rel")" "$RECORD"; return; fi
  case $rel in
    layouts/swarm.json) [ $LAYOUT_OK = 1 ] && cmp -s "$1" "$NEW_LAYOUT" ;;
    mods/*) cmp -s "$1" "$SRC/$rel" || { [ -n "$REPO" ] && git -C "$REPO" cat-file -e "$(git hash-object -- "$1")" 2>/dev/null; } ;;
    *) return 1 ;;
  esac
}
# The Herdr app writes these into every mod folder it loads; they are neither ours nor the person's.
APP_FILES=(! -name gpui-kit.d.ts ! -name herdr.d.ts ! -name jsconfig.json)
# A target is this installer's when it holds only plain files it wrote (an empty folder loses nothing).
ours() {
  local f
  [ -z "$(find "$1" ! -type d ! -type f -print -quit)" ] || return 1
  while IFS= read -r -d '' f; do wrote "$f" || return 1; done < <(find "$1" -type f "${APP_FILES[@]}" -print0)
}
OWN=()
for t in "${TARGETS[@]}"; do
  if [ ! -e "$t" ] || ours "$t"; then OWN+=("$t"); continue; fi
  if [ $UNINSTALL = 1 ]; then echo "leaving $t: it has files this installer did not write, or changed since"
  elif [ "$t" = "$H/layouts/swarm.json" ] && ! { [ $ACTIVATE = 1 ] && [ $LAYOUT_OK = 1 ]; }; then WRITE_LAYOUT=0 # not ours, and this run need not write it
  else echo "refusing: $t has files this installer did not write, or changed since; move it away to install" >&2; exit 1; fi
done

app() { HERDR_APP_HOME="$H" herdr-app "$@"; }
shown() { app status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).layout??"")}catch{}})'; }
say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }
# The window's layout, read once; empty when the app cannot say (not running, or an answer it cannot parse).
SHOWN=$(shown || true)

# The engine terminal reports itself as app=swarm (OSC 7501), so programs.json's "swarm" entry gives it the
# panel's icon in agent lists instead of the generic agent one. Only that entry is touched, and only while it is
# the one this installer writes: a "swarm" entry of the person's own stays theirs. A programs.json that is a link,
# or lives in Bahamut, is left alone with a note rather than refusing the install.
PROGRAMS=$H/programs.json
programs() {
  if [ -L "$PROGRAMS" ]; then echo "leaving $PROGRAMS: it is a link; add \"swarm\": {\"icon\": \"mods/swarm/icon.svg\"} there for the engine's icon"; return; fi
  case $(realpath -m "$PROGRAMS") in "$BAHAMUT"/*) echo "leaving $PROGRAMS: it is inside $BAHAMUT"; return ;; esac
  node - "$PROGRAMS" "$UNINSTALL" <<'JS'
const fs = require('fs');
const [path, uninstall] = process.argv.slice(2);
const ours = { name: 'swarm', icon: 'mods/swarm/icon.svg', tint: false };
const doc = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : {};
const now = doc.programs?.swarm;
const isOurs = now && JSON.stringify(now) === JSON.stringify(ours);
if (uninstall === '1') {
  if (!isOurs) process.exit(0);
  delete doc.programs.swarm;
  if (!Object.keys(doc.programs).length) delete doc.programs;
  if (!Object.keys(doc).length) fs.rmSync(path); else fs.writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
  console.log(`removed the swarm entry from ${path}`);
} else if (now && !isOurs) {
  console.log(`${path} already has a "swarm" entry of its own: left as it is`);
} else if (!isOurs) {
  doc.programs = { ...doc.programs, swarm: ours };
  fs.writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
  console.log(`added the swarm engine's icon to ${path}`);
}
JS
}

if [ $UNINSTALL = 1 ]; then
  [ $DRY = 1 ] || programs
  # Switch back only from the swarm layout this run deletes, and only to a base that is there.
  if [ "$SHOWN" = swarm ] && [ -e "$H/layouts/swarm.json" ] && [[ " ${OWN[*]} " == *" $H/layouts/swarm.json "* ]]; then
    if [ -f "$H/layouts/$BASE.json" ]; then say "switch the window to $BASE"; [ $DRY = 1 ] || app do layout.switch "{\"name\":\"$BASE\"}" >/dev/null
    else echo "the window shows swarm and its base $BASE is gone: pick a layout with ctrl-shift-l"; fi
  fi
  for t in "${OWN[@]}"; do [ -e "$t" ] && { say "remove $t"; [ $DRY = 1 ] || rm -rf "$t"; }; done
  [ -e "$RECORD" ] && { say "remove $RECORD"; [ $DRY = 1 ] || rm -f "$RECORD"; }
  [ -e "$BASE_RECORD" ] && { say "remove $BASE_RECORD"; [ $DRY = 1 ] || rm -f "$BASE_RECORD"; }
  if [ -f "$H/keys.json" ] && grep -q '"mod.open:swarm-start"' "$H/keys.json"; then
    say "remove the swarm-start key from $H/keys.json"
    [ $DRY = 1 ] || node - "$H/keys.json" <<'JS'
const fs = require('fs');
const path = process.argv[2];
const keys = JSON.parse(fs.readFileSync(path, 'utf8'));
const section = keys.global ?? {};
for (const [k, v] of Object.entries(section)) if (v === 'mod.open:swarm-start') delete section[k];
fs.writeFileSync(path, JSON.stringify(keys, null, 2) + '\n');
JS
  fi
  exit 0
fi

for m in "${MODS[@]}"; do say "copy mods/$m to $H/mods/$m"; done
NEW_RECORD=
if [ $ARG_BASE = 1 ]; then
  NEW_RECORD="$BASE $([ $HAS_SLOT = 1 ] && echo slot || echo wrap)"
  if [ "$WAS $WAS_SLOT" = "$NEW_RECORD" ]; then NEW_RECORD=
  elif [ -n "$WAS" ] && [ "$WAS" != "$BASE" ]; then say "replace the recorded base $WAS with $BASE in $BASE_RECORD"
  else say "record $BASE as the base in $BASE_RECORD"; fi
fi
if [ -z "$BASE" ]; then
  echo "no base layout is recorded, so no layout was written or switched. To choose one:"
  echo "  $0 --base <layout>              # a layout with the swarm-bar slot is used as it is; one without gets layouts/swarm.json"
  echo "  $0 --base <layout> --activate   # the same, and switch the window to it once"
elif [ $HAS_SLOT = 1 ]; then
  echo "layouts/$BASE.json has the swarm-bar slot, so it needs no swarm layout"
  # An old generated swarm.json would stay in the layout cycle as a second whole layout. It is retired
  # (moved to a hidden backup the app does not load) only while the record lists it unchanged and the
  # window is not showing it.
  if [ -e "$H/layouts/swarm.json" ]; then
    if ! { [ -f "$RECORD" ] && grep -qxF -- "$(cd "$H" && sha256sum -- layouts/swarm.json)" "$RECORD"; }; then
      echo "leaving $H/layouts/swarm.json: it is not in $RECORD as written, so it is changed or not this installer's; remove it by hand if it is not wanted"
    elif [ -z "$SHOWN" ]; then
      echo "leaving $H/layouts/swarm.json: the window's layout could not be read, so it may be showing it; run again with the app running to retire it, or remove it by hand"
    elif [ "$SHOWN" = swarm ]; then
      echo "leaving $H/layouts/swarm.json: the window shows it; switch to $BASE (ctrl-shift-l) and run again to retire it, or remove it by hand"
    else
      RETIRE=$(date -u +%Y%m%dT%H%M%SZ)
      say "retire $H/layouts/swarm.json to $BACKUP/$RETIRE.<random>/layouts/swarm.json"
    fi
  fi
elif [ $WRITE_LAYOUT = 1 ]; then say "write $H/layouts/swarm.json from layouts/$BASE.json"
else echo "layouts/$BASE.json has no swarm-bar slot; $0 --activate writes layouts/swarm.json from it and switches to it"; fi
[ $KEY = 1 ] && say "bind ctrl-shift-s to mod.open:swarm-start under global in $H/keys.json"
[ $DRY = 1 ] && exit 0

mkdir -p "$H/mods"
# Every target was checked above: what is there now is this installer's own.
for m in "${MODS[@]}"; do rm -rf "$H/mods/$m"; cp -r "$SRC/mods/$m" "$H/mods/$m"; done
[ $WRITE_LAYOUT = 0 ] || cat "$NEW_LAYOUT" > "$H/layouts/swarm.json"
if [ -n "${RETIRE-}" ]; then
  mkdir -p "$BACKUP"; RETIRE=$(mktemp -d "$BACKUP/$RETIRE.XXXXXX") # a new folder each time, so no backup is overwritten
  mkdir "$RETIRE/layouts"; mv "$H/layouts/swarm.json" "$RETIRE/layouts/swarm.json"; echo "retired $H/layouts/swarm.json to $RETIRE/layouts/swarm.json"
fi
(
  cd "$H"
  for t in "${OWN[@]}"; do if [ -e "$t" ]; then find "${t#"$H"/}" -type f "${APP_FILES[@]}" -print0; fi; done | sort -z | xargs -0 -r sha256sum --
) > "$RECORD.new"
mv "$RECORD.new" "$RECORD"
if [ -n "$NEW_RECORD" ]; then T=$(mktemp "$BASE_RECORD.XXXXXX"); echo "$NEW_RECORD" > "$T"; mv "$T" "$BASE_RECORD"; fi
if [ $KEY = 1 ]; then node - "$H/keys.json" <<'JS'
const fs = require('fs');
const keysPath = process.argv[2];
const keys = fs.existsSync(keysPath) ? JSON.parse(fs.readFileSync(keysPath, 'utf8')) : {};
keys.global ??= {};
const taken = keys.global['ctrl-shift-s'];
// A key the person bound to something else stays theirs.
if (taken && taken !== 'mod.open:swarm-start') console.log(`ctrl-shift-s is already bound to ${taken}: left as it is. "Workflows" in the tab bar and mod.open:swarm-start still start a workflow`);
else {
  keys.global['ctrl-shift-s'] = 'mod.open:swarm-start';
  fs.writeFileSync(keysPath, JSON.stringify(keys, null, 2) + '\n');
}
JS
fi
programs
for m in "${MODS[@]}"; do app check "$H/mods/$m"; done
# Only --activate switches the window, and only once.
TO=; [ $HAS_SLOT = 1 ] && TO=$BASE; [ $WRITE_LAYOUT = 1 ] && TO=swarm
if [ $ACTIVATE = 1 ] && [ -n "$TO" ]; then
  if [ "$SHOWN" = "$TO" ]; then echo "installed: the window already shows $TO"
  else app do layout.switch "{\"name\":\"$TO\"}" >/dev/null && echo "switched the window to $TO"; fi
elif [ -n "$TO" ]; then
  echo "installed: $TO shows the swarm bar; the window's layout was not changed (pick it with ctrl-shift-l, or run again with --activate)"
else
  echo "installed: the mods are updated"
fi
