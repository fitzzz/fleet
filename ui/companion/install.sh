#!/bin/bash
# install.sh [--base LAYOUT] [--key] [--uninstall] [--dry-run] [APP_HOME]
# Puts the swarm companion into a Herdr app home (default $HERDR_APP_HOME, else ~/.config/herdr-app):
# copies the three mods and writes layouts/swarm.json, the base layout (default main) with a swarm slot
# at the right of the tab bar. A base layout that already has the slot needs no copy, so none is written.
# --key also binds ctrl-shift-s (start a workflow) in the global section of keys.json, which makes
# that file yours for good (the app stops adding new default keys to an edited keys.json).
# It switches to the swarm layout only when the window is showing the base layout, so nothing is lost.
# Run again to update. --uninstall removes what this made. It keeps a record of the files it wrote
# (.swarm-companion.sha256), and replaces or removes only those: a folder or layout of the same name with
# any other file, or with one of its files changed since, is left alone. Notes: README.md in this folder.
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
BASE=main KEY=0 UNINSTALL=0 DRY=0 H=
while [ $# -gt 0 ]; do
  case $1 in
    --base) BASE=$2; shift 2 ;;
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

[ -f "$H/layouts/main.json" ] || { echo "no $H/layouts/main.json: start Herdr once with this home first" >&2; exit 1; }
# Never write into a file or folder that is a link, or that lives in Bahamut: those belong to someone else.
# keys.json is checked only when it would be written.
CHECK=("$H" "$H/mods" "$H/layouts" "${TARGETS[@]}" "$RECORD")
if [ $KEY = 1 ] || { [ $UNINSTALL = 1 ] && grep -qs '"mod.open:swarm-start"' "$H/keys.json"; }; then CHECK+=("$H/keys.json"); fi
for t in "${CHECK[@]}"; do
  [ -L "$t" ] && { echo "refusing: $t is a link ($(readlink "$t")), not this app's own file" >&2; exit 1; }
  case $(realpath -m "$t") in "$BAHAMUT"|"$BAHAMUT"/*) echo "refusing: $t is inside $BAHAMUT" >&2; exit 1 ;; esac
done
[ -f "$H/layouts/$BASE.json" ] || { echo "no layout $BASE in $H/layouts" >&2; exit 1; }
[ "$BASE" != swarm ] || { echo "the base layout cannot be swarm itself" >&2; exit 1; }

# The swarm layout: the base layout with its tab bar made a row of the tabs and the swarm slot, which
# sizes itself to what it shows. A base layout that already names the bar needs none, and keeps its look.
HAS_SLOT=0; grep -q '"swarm-bar"' "$H/layouts/$BASE.json" && HAS_SLOT=1
NEW_LAYOUT=$(mktemp)
trap 'rm -f "$NEW_LAYOUT"' EXIT
LAYOUT_OK=1
if [ $HAS_SLOT = 0 ] && ! node - "$H/layouts/$BASE.json" "$BASE" > "$NEW_LAYOUT" <<'JS'
const fs = require('fs');
const [file, base] = process.argv.slice(2);
let found = false;
const wrap = (node) => {
  if (node.id === 'tabs') {
    found = true;
    return { id: 'tabs-row', type: 'row', size: node.size, resizable: false, children: [
      { ...node, size: { weight: 1 } },
      { id: 'swarm-bar', type: 'block', size: { px: 120 }, window_drag: true, content: { mod: 'swarm-bar' } },
    ] };
  }
  return node.children ? { ...node, children: node.children.map(wrap) } : node;
};
const out = wrap(JSON.parse(fs.readFileSync(file, 'utf8')));
if (!found) { console.error(`layout ${base} has no node with id "tabs" to put the swarm slot beside`); process.exit(1); }
delete out.cloned_from;
process.stdout.write(JSON.stringify(out, null, 2) + '\n');
JS
then
  # Only an install needs it; an uninstall goes on without.
  [ $UNINSTALL = 1 ] || exit 1
  LAYOUT_OK=0
fi

# A file this installer wrote: in its record with the same checksum. Before there was a record (an install
# by an earlier version), a mod file this repository has had in any commit, or the swarm layout it would
# write now.
REPO=$(git -C "$SRC" rev-parse --show-toplevel 2>/dev/null || true)
wrote() {
  local rel=${1#"$H"/}
  if [ -f "$RECORD" ]; then grep -qxF -- "$(cd "$H" && sha256sum -- "$rel")" "$RECORD"; return; fi
  case $rel in
    layouts/swarm.json) [ $HAS_SLOT = 0 ] && [ $LAYOUT_OK = 1 ] && cmp -s "$1" "$NEW_LAYOUT" ;;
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
  elif [ "$t" = "$H/layouts/swarm.json" ] && [ $HAS_SLOT = 1 ]; then : # this install does not write it
  else echo "refusing: $t has files this installer did not write, or changed since; move it away to install" >&2; exit 1; fi
done

app() { HERDR_APP_HOME="$H" herdr-app "$@"; }
shown() { app status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).layout??"")}catch{}})'; }
say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }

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
  if [ "$(shown)" = swarm ]; then say "switch the window to $BASE"; [ $DRY = 1 ] || app do layout.switch "{\"name\":\"$BASE\"}" >/dev/null; fi
  for t in "${OWN[@]}"; do [ -e "$t" ] && { say "remove $t"; [ $DRY = 1 ] || rm -rf "$t"; }; done
  [ -e "$RECORD" ] && { say "remove $RECORD"; [ $DRY = 1 ] || rm -f "$RECORD"; }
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
if [ $HAS_SLOT = 1 ]; then echo "layouts/$BASE.json already has the swarm-bar slot, so it needs no swarm layout"
else say "write $H/layouts/swarm.json from layouts/$BASE.json"; fi
[ $KEY = 1 ] && say "bind ctrl-shift-s to mod.open:swarm-start under global in $H/keys.json"
[ $DRY = 1 ] && exit 0

mkdir -p "$H/mods"
# Every target was checked above: what is there now is this installer's own.
for m in "${MODS[@]}"; do rm -rf "$H/mods/$m"; cp -r "$SRC/mods/$m" "$H/mods/$m"; done
[ $HAS_SLOT = 1 ] || cat "$NEW_LAYOUT" > "$H/layouts/swarm.json"
(
  cd "$H"
  for t in "${OWN[@]}"; do if [ -e "$t" ]; then find "${t#"$H"/}" -type f "${APP_FILES[@]}" -print0; fi; done | sort -z | xargs -0 -r sha256sum --
) > "$RECORD.new"
mv "$RECORD.new" "$RECORD"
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
if [ $HAS_SLOT = 1 ]; then
  echo "installed: $BASE shows the swarm bar"
elif [ "$(shown)" = "$BASE" ]; then
  app do layout.switch '{"name":"swarm"}' >/dev/null && echo "switched the window from $BASE to the swarm layout"
else
  echo "installed: pick the swarm layout with ctrl-shift-l (or: herdr-app do layout.switch '{\"name\":\"swarm\"}')"
fi
