#!/bin/bash
# install.sh [--base LAYOUT] [--key] [--uninstall] [--dry-run] [APP_HOME]
# Puts the swarm companion into a Herdr app home (default $HERDR_APP_HOME, else ~/.config/herdr-app):
# copies the three mods and writes layouts/swarm.json, the base layout (default main) with a swarm slot
# at the right of the tab bar. A base layout that already has the slot needs no copy, so none is written.
# --key also binds ctrl-shift-s (start a workflow) in the global section of keys.json, which makes
# that file yours for good (the app stops adding new default keys to an edited keys.json).
# It switches to the swarm layout only when the window is showing the base layout, so nothing is lost.
# Run again to update. --uninstall removes what this made. Notes: README.md in this folder.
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

[ -f "$H/layouts/main.json" ] || { echo "no $H/layouts/main.json: start Herdr once with this home first" >&2; exit 1; }
# Never write into a file or folder that is a link, or that lives in Bahamut: those belong to someone else.
# keys.json is checked only when it would be written.
CHECK=("$H" "$H/mods" "$H/layouts" "${TARGETS[@]}")
if [ $KEY = 1 ] || { [ $UNINSTALL = 1 ] && grep -qs '"mod.open:swarm-start"' "$H/keys.json"; }; then CHECK+=("$H/keys.json"); fi
for t in "${CHECK[@]}"; do
  [ -L "$t" ] && { echo "refusing: $t is a link ($(readlink "$t")), not this app's own file" >&2; exit 1; }
  case $(realpath -m "$t") in "$BAHAMUT"|"$BAHAMUT"/*) echo "refusing: $t is inside $BAHAMUT" >&2; exit 1 ;; esac
done
[ -f "$H/layouts/$BASE.json" ] || { echo "no layout $BASE in $H/layouts" >&2; exit 1; }
[ "$BASE" != swarm ] || { echo "the base layout cannot be swarm itself" >&2; exit 1; }

app() { HERDR_APP_HOME="$H" herdr-app "$@"; }
shown() { app status 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).layout??"")}catch{}})'; }
say() { if [ $DRY = 1 ]; then echo "would $*"; else echo "$*"; fi; }

if [ $UNINSTALL = 1 ]; then
  if [ "$(shown)" = swarm ]; then say "switch the window to $BASE"; [ $DRY = 1 ] || app do layout.switch "{\"name\":\"$BASE\"}" >/dev/null; fi
  for t in "${TARGETS[@]}"; do [ -e "$t" ] && { say "remove $t"; [ $DRY = 1 ] || rm -rf "$t"; }; done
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
# A base layout that already names the bar is ready as it is: no copy, and no change of layout.
HAS_SLOT=0; grep -q '"swarm-bar"' "$H/layouts/$BASE.json" && HAS_SLOT=1
if [ $HAS_SLOT = 1 ]; then echo "layouts/$BASE.json already has the swarm-bar slot, so it needs no swarm layout"
else say "write $H/layouts/swarm.json from layouts/$BASE.json"; fi
[ $KEY = 1 ] && say "bind ctrl-shift-s to mod.open:swarm-start under global in $H/keys.json"
[ $DRY = 1 ] && exit 0

mkdir -p "$H/mods"
for m in "${MODS[@]}"; do rm -rf "$H/mods/$m"; cp -r "$SRC/mods/$m" "$H/mods/$m"; done
node - "$H" "$BASE" "$KEY" "$HAS_SLOT" <<'JS'
const fs = require('fs'), path = require('path');
const [home, base, key, hasSlot] = process.argv.slice(2);
if (hasSlot === '0') {
const layout = JSON.parse(fs.readFileSync(path.join(home, 'layouts', `${base}.json`), 'utf8'));
// The tab bar becomes a row: the tabs, then the swarm slot, which sizes itself to what it shows.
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
const out = wrap(layout);
if (!found) { console.error(`layout ${base} has no node with id "tabs" to put the swarm slot beside`); process.exit(1); }
delete out.cloned_from;
fs.writeFileSync(path.join(home, 'layouts/swarm.json'), JSON.stringify(out, null, 2) + '\n');
}
if (key === '1') {
  const keysPath = path.join(home, 'keys.json');
  const keys = fs.existsSync(keysPath) ? JSON.parse(fs.readFileSync(keysPath, 'utf8')) : {};
  keys.global ??= {};
  const taken = keys.global['ctrl-shift-s'];
  // A key the person bound to something else stays theirs.
  if (taken && taken !== 'mod.open:swarm-start') console.log(`ctrl-shift-s is already bound to ${taken}: left as it is. "Workflows" in the tab bar and mod.open:swarm-start still start a workflow`);
  else {
    keys.global['ctrl-shift-s'] = 'mod.open:swarm-start';
    fs.writeFileSync(keysPath, JSON.stringify(keys, null, 2) + '\n');
  }
}
JS
for m in "${MODS[@]}"; do app check "$H/mods/$m"; done
if [ $HAS_SLOT = 1 ]; then
  echo "installed: $BASE shows the swarm bar"
elif [ "$(shown)" = "$BASE" ]; then
  app do layout.switch '{"name":"swarm"}' >/dev/null && echo "switched the window from $BASE to the swarm layout"
else
  echo "installed: pick the swarm layout with ctrl-shift-l (or: herdr-app do layout.switch '{\"name\":\"swarm\"}')"
fi
