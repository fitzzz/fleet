// The companion: a pane under the terminal that started a workflow, in that tab.
// Props: { tab }. It shows every run whose home is that tab (shared "fleet.runs",
// kept by the fleet-bar mod), newest first, as a tree of phases and agents.
// Click a run's header row to show or hide what is under it. Click an agent to peek at its live
// terminal. Data: `fleet status <id> --json`, on the run's own machine, refreshed when the run's
// folder changes, plus result.json once a run ends. A finished run is looked at again only when it can
// have changed (sync()). The rows are drawn a Part (a few lines) at a time, in a lazy list that mounts only the Parts
// on screen, and a Part is drawn again only when what it shows changes (D61).
// A run's key in the registry is its id here, <machine>/<id> for another machine's run.
// Key commands (keys.json "fleet.<command>", or `herdr-app do fleet.<command>`):
// stop, resume, rerun (send the run's request to its lead again), close, notice, agents (fold or unfold a finished
// run's agents), view (the full result), peek:<label>, skip:<label>, retry:<label>, dismiss.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar } from "gpui-base";
import { exec, readTextFile, watchFolder, panes, spaces, props, run, theme, settings, shared, setShared, nextCommand, notify } from "herdr";

// An app opened from macOS's Dock has the system's PATH only, without fleet or node (measured, D170). Then they are looked
// for on the PATH of the person's own shell, once for each machine. The words that go before a command in `env`: none where
// the app finds both by itself.
const pathWords = new Map();
function pathOn(machine) {
  const key = machine ?? null;
  if (!pathWords.has(key)) {
    const asked = exec("sh", ["-c", `command -v fleet >/dev/null && command -v node >/dev/null || printf 'PATH=%s' "$("\${SHELL:-/bin/sh}" -ilc 'printf "\\n%s" "$PATH"' 2>/dev/null </dev/null | tail -n 1):$HOME/.local/bin"`], { on: key ?? undefined })
      .then((r) => (r.code === 0 && /^PATH=./.test(r.stdout) ? [r.stdout] : []));
    // A machine that could not be asked is asked again.
    asked.catch(() => pathWords.delete(key));
    pathWords.set(key, asked);
  }
  return pathWords.get(key);
}
async function execFound(program, args, options = {}) {
  const words = await pathOn(options.on);
  if (!words.length) return exec(program, args, options);
  const r = await exec("env", [...words, program, ...args], options);
  if (r.code === 127) throw new Error(`cannot run ${program}`); // as exec says it
  return r;
}

// What fit() knows of a pane across copies and reloads (see ASK_MS): { weighted, manual, askedAt, askedBy }. Only panes still
// there are kept.
const paneRecord = (pane) => (shared("fleet.panes") ?? {})[pane] ?? {};
const setPaneRecord = (pane, change) => {
  const all = shared("fleet.panes") ?? {};
  const there = new Set(panes().map((p) => p.pane));
  const kept = Object.fromEntries(Object.entries(all).filter(([id]) => there.has(id)));
  setShared("fleet.panes", { ...kept, [pane]: { ...all[pane], ...change } });
};

// An empty Fleet registry still counts as migrated: deleted rows must stay deleted.
function readRuns() {
  const runs = shared("fleet.runs");
  if (runs != null) return runs;
  const legacy = shared("swarm.runs") ?? {};
  setShared("fleet.runs", legacy);
  return legacy;
}

const FINAL = new Set(["completed", "failed", "killed"]);
// A tad smaller than the text, to sit beside the text ✓ (Fitz, 2026-11-09).
const spinner = (color, size = 10) => svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(color).spin(900);
const LIVE_ROW = new Set(["starting", "working", "blocked", "error", "limit"]);
const ENDED_ROW = new Set(["returned", "done", "cached"]);
// An agent that will not move again. A phase whose agents are all here folds by itself.
const SETTLED_ROW = new Set([...ENDED_ROW, "skipped", "failed", "stopped"]);
// Stop's text and icon: a royal red that reads on dark and light themes alike (about 4:1 on both).
const ROYAL_RED = "#E23D57";
// A run's name in its header row (Fitz, 2026-11-09): the yellow of Claude Code's "auto mode on", its dark
// theme's `warning` colour, rgb(255,193,7), read from the Claude Code 2.1.318 binary.
const AUTO_MODE_YELLOW = "#FFC107";
// Effort as rising signal bars, "Cost heat" (Fitz, 2026-11-06): bars lit and one colour per level, calm
// to hot. Unlit bars are the same colour, faint. Ultra, "Spectrum": all five lit, each in its level's
// colour. Geometry from his preview.
const EFFORT_BARS = {
  minimal: { lit: 0, color: "#8e94a6" },
  low: { lit: 1, color: "#4fd18b" },
  medium: { lit: 2, color: "#4f9dff" },
  high: { lit: 3, color: "#a374ff" },
  xhigh: { lit: 4, color: "#f2a93b" },
  max: { lit: 5, color: "#ff5c7a" },
  ultra: { lit: 5, colors: ["#4fd18b", "#4f9dff", "#a374ff", "#f2a93b", "#ff5c7a"] },
};
const BAR_H = 10; // a size down from 15, which looked too big (Fitz, 2026-11-09)
const UNLIT = "38"; // 0.22 opacity, as a hex alpha
// The vendor's icon. Claude: Herdr's own, as its sidebar draws it (not one-color, so image()). Codex: the
// OpenAI mark (Fitz, 2026-11-07), openai.svg here, from Simple Icons 15.22.0 (npm simple-icons,
// icons/openai.svg, CC0-1.0; 16.0.0 removed it). It is one colour, so svg(), in the
// theme's foreground: white on dark, as OpenAI draws it (Fitz, 2026-11-09), not the model's grey.
const VENDOR_ICON = { claude: { image: "icons/claude.svg" }, codex: { mark: "mods/fleet/openai.svg" }, agy: { image: "icons/antigravity.svg" }, muse: { image: "icons/muse.svg" } };
const ICON_PX = 13;
// A glyph drawn only to take up its width, so a helper's row lines up with its agent's.
const CLEAR = "#00000000";
// Beside the vendor's icon the vendor's name says nothing (Fitz, 2026-11-09), so the model shows as its
// name and version: claude-opus-5-5 -> "opus 5.5", gpt-6.1-sol -> "sol 6.1". Anything else stays as given.
const shortModel = (model) => {
  const claude = /^claude-([a-z]+)-(\d+(?:-\d+)*)$/.exec(model);
  if (claude) return `${claude[1]} ${claude[2].replaceAll("-", ".")}`;
  const gpt = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(model);
  if (gpt) return `${gpt[2]} ${gpt[1]}`;
  // agy's effort is in its id and has its own column: gemini-4-carbon-medium is "carbon 4".
  const gemini = /^gemini-(\d+(?:\.\d+)*)-([a-z]+)(?:-(?:minimal|low|medium|high|xhigh|max))?$/.exec(model);
  if (gemini) return `${gemini[2]} ${gemini[1]}`;
  const muse = /^muse-([a-z]+(?:-[a-z]+)*)-(\d+(?:\.\d+)*)$/.exec(model);
  return muse ? `${muse[1].replaceAll("-", " ")} ${muse[2]}` : model;
};
// The effort bars' own column, so every row's bars line up (Fitz, 2026-11-07): five 2.5 px bars, 1.4 px apart.
const EFFORT_W = 18;
// The effort in short beside its bars, where the account's short name was (Fitz, 2026-11-09).
const EFFORT_WORD = { minimal: "min", low: "low", medium: "med", high: "high", xhigh: "xhigh", max: "max", ultra: "ultra" };
const REMOTE_FOLLOW_MS = 1500;
// Without the "<machine>/" a remote id has here. Props are stored as given, on the tab's machine.
const bare = (id) => id?.slice(id.indexOf("/") + 1);
const MAX_PX = 460;
// A row's status mark (✓, spinner, ✗) and the text after it: half the old gap (Fitz, 2026-11-09), then a little
// more so it does not hug the text (Fitz, 2026-11-09). The box fits the header spinner.
const MARK_W = 12;
// An agent's label column. 140 px cut a quarter of real labels (Fitz, 2026-11-10: "should get a little more
// space"); 200 px holds 28 characters at 12 px, 97% of the 779 labels in this machine's runs (width inferred).
const LABEL_W = 200;
// Each column of a run's agent rows is as wide as its widest value in that run, and the row's gap follows it (Fitz,
// 2026-11-10: "take up the space needed, then 1 more empty space, then the next column"); the label column is 200 px at
// least. The font is monospaced, so a character is 0.6 of the text size (JetBrains Mono's advance; inferred for other
// fonts). A helper's label shares its column with its "└─" branch and the gap after it. The time column is sized by the
// longest time's form (45s, 12m 34s, 17h 03m 47s), so a ticking clock does not move the columns every second.
// Worked out once per run as read, and again each minute while one of its agents' times still runs: a live run that
// says the same as before stays the same object (status()), and its longest time can still grow a form.
const CHAR_EM = 0.6;
// A flag's ⚑ sits in a box two characters wide, room to rest the pointer on (inferred). The ⚑ column is as wide as the
// run's most flags on one agent, and takes no room in a run with none.
const FLAG_CELLS = 2;
const columnWidths = new WeakMap();
const columns = (s, fontPx) => {
  const minute = Math.floor(Date.now() / 60000);
  const known = columnWidths.get(s);
  if (known?.fontPx === fontPx && known.minute >= minute) return known.widths;
  const ch = CHAR_EM * fontPx;
  const widest = (text) => Math.ceil(Math.max(0, ...s.agents.map((a) => String(text(a) ?? "").length)) * ch) + 2;
  const { flags } = runIndex(s);
  const longest = Math.max(0, ...s.agents.filter((a) => a.startedAt).map((a) => (a.endedAt ?? (FINAL.has(s.status) ? s.endedAt : null) ?? Date.now()) - (a.firstStartedAt ?? a.startedAt)));
  const widths = {
    label: Math.max(LABEL_W, Math.ceil(Math.max(0, ...s.agents.map((a) => (a.parent != null ? (a.label.length - a.label.lastIndexOf("/") - 1 + 2) * ch + MARK_GAP : a.label.length * ch)))) + 2),
    word: widest(stateWord),
    model: widest((a) => (VENDOR_ICON[a.runnerKind ?? a.runner] ? shortModel(a.model ?? "") : `${a.runner} ${a.model ?? ""}`.trim())) + ICON_PX + 6,
    effortWord: widest((a) => (a.effort ? EFFORT_WORD[a.effort] ?? a.effort : "")),
    account: widest((a) => accountText(a, s)),
    tier: widest((a) => tierText(a, s)),
    tokens: widest((a) => tokenText(a.tokens)),
    time: Math.ceil((longest >= 3600000 ? 11 : longest >= 60000 ? 7 : 3) * ch) + 2,
    flag: FLAG_CELLS * ch,
    flags: Math.ceil(Math.max(0, ...s.agents.map((a) => flags.get(a.label)?.length ?? 0)) * FLAG_CELLS * ch),
  };
  columnWidths.set(s, { fontPx, widths, minute: ticking(s) && s.agents.some((a) => a.startedAt && a.endedAt == null) ? minute : Infinity });
  return widths;
};
// What an agent's state, account and tier columns say. An account not known yet is left blank (Fitz, 2026-11-10),
// and so is one on the proxy's pool, which picks the account for each request out of fleet's sight (D66).
const stateWord = (a) => (a.state === "blocked" ? "needs you" : a.state === "returned" || a.state === "cached" ? "done" : a.state);
const accountText = (a, s) => (a.account ? a.account : a.startedAt && s.accountSource !== "pool" ? "native" : "");
// Shown only when a tier was asked for, or Codex applied one other than its standard; null otherwise.
// On the pool (D68) a tier asked for is not guaranteed, and Codex's rollout names the tier asked whatever was served, so a
// matching rollout proves nothing: the row says so. A rollout naming another tier is still a mismatch.
const tierText = (a, s) => {
  // Standard asked and served is the default: nothing to say (Fitz, 2026-11-20). Only a faster tier is not guaranteed.
  if (a.tier === "standard" && (!a.tierApplied || a.tierApplied === "standard")) return null;
  if (s?.accountSource === "pool" && a.tier && a.tier !== "standard" && (!a.tierApplied || a.tierApplied === a.tier)) return `⚑ ${a.tier}, not guaranteed`;
  if (!(a.tier || (a.tierApplied && a.tierApplied !== "standard"))) return null;
  const text = !a.tier ? `– → ${a.tierApplied}` : !a.tierApplied ? `${a.tier} → ?` : a.tier === a.tierApplied ? a.tier : `${a.tier} → ${a.tierApplied}`;
  return a.tier && a.tierApplied && a.tier !== a.tierApplied ? `⚑ ${text}` : text;
};
const MARK_GAP = 5;
// The text ✓ a tad bigger than the row's text, to match the spinner, centred in the mark's box (Fitz, 2026-11-09).
const TICK_PX = 14;
// Fewest pane resizes (Fitz, 2026-11-07): one terminal shown in two windows of different widths takes the
// size of whichever window last laid out, so every resize can flip it and scramble its text. The pane
// grows only when the content needs more room, never shrinks while a run it shows is live, shrinks at
// most once after they have all ended, and resizes at most once per RESIZE_MS, to the latest height.
const RESIZE_MS = 1500;
const MIN_STEP = 4;
// Dragging a divider beside the pane must move only the two panes it separates (Fitz, 2026-12-28). A pane sized in px
// (layout.resize px) breaks that: Herdr then changes only the px on a drag and the weighted neighbours re-share the
// rest, so both move (measured in herdr-app 0.1.21). So the pane keeps a weight and fit() moves its top border by the
// difference (pane.resize, relative), one ask at a time: the next waits for the height it asked for to be reported,
// or ASK_MS. A pane sized in px by an older version is set back to a weight once. A height the person sets by hand
// stays: fit() never resizes that pane again. A height that came with a new width, or with a pane added or closed in the
// tab, or on coming back to the tab, is not the person's; a zoomed pane's height is not its own. Two windows can show one pane, each with a copy of this
// mod: askedAt and askedBy, shared, keep them from both asking, and from taking each other's change for the person's.
const ASK_MS = 1000;
// Text is the terminals' size (Fitz, 2026-11-09): settings().font_size, px at zoom 1, which zoom scales for
// terminals and mods alike (measured). The panel was drawn for 12 px; smaller text and the rows' heights
// keep their proportion to it.
const DESIGN_PX = 12;
// A run's header row at 12 px. fit() adds it, scaled, and its 1 px rule to the scrolling content's height.
const HEADER_H = 32;
// The lines of a run that one Part draws. herdr-app lays out and paints every element the window holds on every frame,
// and a spinner makes frames all the time, so only the Parts on screen are mounted (D61): a few dozen lines of the
// thousands a tab of big live runs has. The list mounts whole Parts, some beyond the screen's edges, so small Parts
// cost a frame less (measured on portal-v2's tab: 48 lines 30% of a core, 16 18%, 6 15%, 4 15%, 2 and 1 13%), and
// more views: 4 is where the gain ends.
const PART_LINES = 4;
// The full result shows this many lines in the pane; fleet result has the rest.
const FULL_LINES = 400;
const SUMMARY_WAIT_MS = 30 * 60000;
const SUMMARY_AGAIN_MS = 5 * 60000;
// readTextFile stops at 1 MiB and result.json has no bound. A bigger one is read on the run's machine by
// this program, which prints it with its strings and lists cut until it fits in RESULT_FIT bytes.
const RESULT_FIT = 512 * 1024;
const SHRINK = `const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
let out = JSON.stringify({ status: r.status, usage: r.usage, error: r.error && String(r.error).slice(0, 2000), report: r.report && String(r.report).slice(0, 2000), value: r.value === null ? null : "The value is too large to show here.", cut: true });
for (const [chars, items] of [[2000, 400], [500, 100], [300, 20], [100, 5], [40, 2]]) {
  const cut = (v) => typeof v === "string" ? (v.length > chars ? v.slice(0, chars) + "\u2026" : v)
    : Array.isArray(v) ? v.slice(0, items).map(cut)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).slice(0, items).map(([k, x]) => [k, cut(x)])) : v;
  const fits = JSON.stringify({ ...cut(r), status: r.status, usage: r.usage, cut: true });
  if (Buffer.byteLength(fits) <= ${RESULT_FIT}) { out = fits; break; }
}
process.stdout.write(out);`;
// As fleet status says it of a run whose engine died without writing an outcome.
const ENGINE_LOST = "the engine died without writing an outcome";

const ago = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m ${String(s % 60).padStart(2, "0")}s`;
};
// An open permission prompt fleet has read, as its blocked line says it (D56): the time left first, so a long command
// cut at the line's end never hides it, then the command's first line. fleet refuses it at waitUntil; a Claude prompt
// can be refused by Claude Code itself sooner, at blocksAt.
const askText = (ask, now) => {
  const own = ask.blocksAt != null && ask.blocksAt < ask.waitUntil;
  const at = own ? ask.blocksAt : ask.waitUntil;
  const who = own ? "Claude Code refuses it" : "fleet refuses it";
  const left = at - now;
  const when = left > 0 ? `${who} in ${ago(left)}` : `${who} now`;
  const command = String(ask.command ?? "").split("\n")[0].trim();
  return `permission: ${when} unless you answer (fleet approve or deny): ${command}`;
};
// When a run ended, in this computer's time: "Tuesday, Nov 10th at 9:15am" (Fitz, 2026-11-10). The year only when it is
// not this one (inferred).
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const endedText = (ms) => {
  const d = new Date(ms);
  const day = d.getDate();
  const nth = day % 100 >= 11 && day % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][day % 10] ?? "th";
  const year = d.getFullYear() === new Date().getFullYear() ? "" : ` ${d.getFullYear()}`;
  const time = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${d.getHours() < 12 ? "am" : "pm"}`;
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${day}${nth}${year} at ${time}`;
};
// Tokens in short (D51): 940, 8.4k, 154k, 36.12M; millions always with two decimals (Fitz, 2026-11-10). Claude Code's
// count: each agent's latest context plus its output.
const short = (n, unit, size) => `${(n / size).toFixed(n < 10 * size ? 1 : 0).replace(/\.0$/, "")}${unit}`;
const tokenText = (n) => (n === null || n === undefined ? "" : n < 1000 ? String(n) : n < 999500 ? short(n, "k", 1000) : `${(n / 1e6).toFixed(2)}M`);

// For a run with neither a lead's summary nor a report(): at most two short plain excerpts of the
// value, from summary, answer or fix fields at the shallowest depth that has any, each led by where it
// sits ("Claude · ..."). Values as returned: no verdict is guessed.
const PROSE = new Set(["summary", "answer", "fix"]);
const EXCERPT_CHARS = 300;
const clip = (text, n = EXCERPT_CHARS) => (text.length > n ? `${text.slice(0, n).trimEnd()}…` : text);
const words = (key) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
function pathLabel(path) {
  const parts = [];
  for (const k of path) {
    if (typeof k === "number" && parts.length) parts[parts.length - 1] += ` ${k + 1}`;
    else parts.push(typeof k === "number" ? String(k + 1) : words(k));
  }
  if (parts.length) parts[0] = parts[0][0].toUpperCase() + parts[0].slice(1);
  return parts.join(" ");
}
const entries = (node) => (Array.isArray(node) ? node.map((v, i) => [i, v]) : Object.entries(node));
const isNode = (v) => v !== null && typeof v === "object";
function excerpts(value) {
  if (value === null || value === undefined) return ["The workflow returned nothing."];
  if (!isNode(value)) return [clip(String(value), 1200)];
  let level = [[value, []]];
  let found = [];
  while (level.length && !found.length) {
    const next = [];
    for (const [node, path] of level) {
      for (const [k, v] of entries(node)) {
        if (typeof v === "string" && v.trim() && PROSE.has(k)) found.push({ path, text: v });
        else if (isNode(v)) next.push([v, [...path, k]]);
      }
    }
    level = next;
  }
  if (!found.length) return ["The workflow gave no overview; JSON shows everything it returned."];
  return found.slice(0, 2).map((f) => (f.path.length ? `${pathLabel(f.path)} · ${clip(f.text)}` : clip(f.text)));
}

// What failed, once each, as sentences.
const failedProse = (failures) => failures.map((f) => `${f.label} failed: ${f.reason.replace(/[.\s]+$/, "")}.`);

// A pending phase the run has gone past is drawn as skipped (D126): in a finished run (the engine marks such a phase
// skipped at the end; an older run's state.json still says pending), and in a live one when a later phase is running
// or done. The engine keeps it pending while the run lives, so if the script reaches it after all it is drawn running.
const PASSED = new Set(["running", "done", "cut"]);
function notTaken(lines, final) {
  let later = final;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.kind !== "phase") continue;
    if (line.state === "pending" && later) line.state = "skipped";
    else if (PASSED.has(line.state)) later = true;
  }
}

// A run's phases in order, then any phase only its agents name ("" for agents with none).
function phaseTitles(s) {
  const titles = s.phases.map((p) => p.title);
  return [...titles, ...new Set(s.agents.map((a) => a.phase ?? "").filter((p) => !titles.includes(p)))];
}

// A run as read, indexed in one pass, once per run object (status() keeps a run that says the same the same object): each
// phase's own rows, each agent's helpers, and each agent's distinct "flagged:" log lines, in log order, each without the
// "<label>: " it starts with (the ⚑ column, agentRow()). tree() and agentLines() used to
// filter every agent for each phase and every log line for each agent (measured in herdr-app's engine, a new look at
// r5-release, 210 agents: tree() 2.7 ms, now 1.1; the whole plan 5.6 to 6.2 ms, now 4.2 to 4.4).
const runIndexes = new WeakMap();
const TIER_FLAG = /^flagged: (asked for tier |tier \S+ asked, not guaranteed)/;
function runIndex(s) {
  let index = runIndexes.get(s);
  if (index) return index;
  const indexes = new Set(s.agents.map((a) => a.index));
  index = { rows: new Map(), helpers: new Map(), flags: new Map() };
  // Helpers go under the agent that asked for them, not in their phase's list. One whose agent's row was trimmed stands alone.
  // Newest first, in a phase and under an asker: s.agents is in call order (the engine's index), so it is walked from its
  // end (D94; Fitz, 2026-11-12: "it should be newest on top... cause i have to constantly scroll down").
  for (let i = s.agents.length - 1; i >= 0; i--) {
    const a = s.agents[i];
    const [map, key] = indexes.has(a.parent) ? [index.helpers, a.parent] : [index.rows, a.phase ?? ""];
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(a);
  }
  const labels = new Set(s.agents.map((a) => a.label));
  for (const l of s.logs) {
    // A label can hold ": flagged:" itself (inferred to be rare): each place it could end is tried, as startsWith() did.
    for (let at = l.message.indexOf(": flagged:"); at > 0; at = l.message.indexOf(": flagged:", at + 1)) {
      // The tier column already says what a tier flag says (⚑ ultrafast → standard, ⚑ ultrafast, not guaranteed), so
      // it gets no ⚑ of its own (Fitz, 2026-11-11: "it already says the ultrafast -> stadnard on the line above").
      const label = l.message.slice(0, at);
      const text = l.message.slice(at + 2);
      if (!labels.has(label) || TIER_FLAG.test(text)) continue;
      if (!index.flags.has(label)) index.flags.set(label, []);
      // The same message logged again is the same flag: one ⚑.
      if (!index.flags.get(label).includes(text)) index.flags.get(label).push(text);
    }
  }
  runIndexes.set(s, index);
  return index;
}

// " · " between the parts of a row, each in its own color.
const dotted = (t, parts) => parts.filter(Boolean).flatMap((p, i) => (i ? [div().flex_none().text_color(t.dim).child("·"), p] : [p]));

// A run's clock moves while it is live, and while it has no end to stop at.
const ticking = (s) => !FINAL.has(s.status) || s.endedAt == null;

// A few lines of a run, as a retained view of its own (D61). herdr-app runs a view's render only when it is
// notified, and the panel's lazy list mounts only the Parts on screen, each as it last drew itself: a tab of big runs
// costs a frame the lines on screen, and a render the Parts that changed. The panel notifies a Part in redraw().
class Part extends View {
  init(props) {
    this.pane = props.pane;
    this.key = props.key;
  }

  render() {
    return this.pane.part(this.key);
  }
}

export default class Companion extends View {
  init(_props, cx) {
    // The panel's own context, kept for redraw(): it creates the Parts and notifies each by name, from tasks and handlers
    // alike. It does not notify the panel: kept, it speaks for whichever call is running, and cx.notify() with no target
    // draws that call's view, which in a handler inside a Part (a click on a phase row) is the Part (measured, 2026-11-11:
    // the list kept the items and heights it had until the clock's next tick, so an opened phase's rows lay over the runs
    // below it, D61).
    this.cx = cx;
    // So the panel is drawn by a task of its own, which redraw() wakes (panelDue): a task's cx draws its own view, whoever
    // woke it (gpui-kit's AsyncContext; measured, the panel drawn 1 to 15 ms after a handler in a Part woke it).
    cx.spawn(async (cx) => {
      for (;;) {
        await new Promise((resolve) => (this.panelDue = resolve));
        cx.notify();
      }
    });
    // Each run's lines as last planned (plan()), in Parts: the list's items in order, by key "<run> <n>", each key's
    // Part once redraw() has made it, and what each Part last drew (its lines as text).
    this.plans = {};
    this.items = [];
    this.chunks = {};
    this.parts = {};
    // The Parts made since the last tick (redraw()).
    this.untried = new Set();
    this.drawn = {};
    // The heights of the lines whose text wraps (a notice, a result), as laid out. See height().
    this.measured = {};
    // The registry's launch (fleet-bar's copy of the engine's startedAt) as each run's latest look began.
    this.launchRead = {};
    // Finished runs whose result.json could not be read (not one that is missing): read again on the next look.
    this.unread = new Set();
    this.runs = {};
    // Each run's last look, as printed and as parsed (status()).
    this.printed = {};
    this.results = {};
    this.watching = new Set();
    this.busy = {};
    this.noticeOpen = {};
    // Opened or closed by a click on the run's header row; the rest follow runOpen()'s default.
    this.opened = {};
    // A finished run's agents hidden (true) or shown by hand (Agents ▸/▾); the rest follow agentsFolded().
    this.folded = {};
    // Text scale, settings().font_size over DESIGN_PX, set by each render.
    this.k = 1;
    // Phases opened or closed by hand, per run: { [id]: { [title]: open } }. The rest follow their agents.
    this.phaseOpen = {};
    // Agents whose helpers are shown, per run: { [id]: { [index]: true } }. Folded until clicked (D51).
    this.helpersOpen = {};
    // Runs whose full result is open under the card.
    this.viewing = {};
    // The height last asked of the layout, the one waiting to be asked, and when the last ask went out.
    this.wanted = null;
    this.pending = null;
    this.resizedAt = 0;
    this.resizeTimer = false;
    // The ask in flight: { from, target, at, direction }, until the pane reports the height or ASK_MS passes.
    this.asked = null;
    this.copy = Math.random();
    // Set once the pane has shrunk after its runs ended; a run that goes live again clears it.
    this.shrunk = false;
    // The pane's own height as laid out, in fit()'s terms, until this copy has asked for one.
    this.paneHeight = null;
    // New runs for this tab show within a second; live ones are followed by watch() and re-read every 3 s.
    // Each second also moves the live runs' clocks and draws again a Part whose lines changed outside this pane (redraw()).
    this.ticks = 0;
    cx.timer.every(1000, (cx) => {
      this.read();
      this.sync(cx, this.ticks++ % 3 === 0);
      this.redraw({ clock: true });
    });
    this.read();
    this.sync(cx, true);
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        this.redraw({ panel: true });
      }
    });
  }

  // The tab's runs, newest first. A tab can hold hundreds of runs and herdr-app interrupts a render after
  // 50 ms (measured, herdr-app 0.1.14), so the registry is read here, once per tick of the timer, command or dismiss,
  // and never per run or in a render: shared() and props() are host calls, each handing back its whole value. machine(),
  // look() and a Part's render use this one.
  ids() {
    const reg = (this.reg = readRuns());
    const tab = (this.tab = bare(props()?.tab));
    return Object.keys(reg)
      .filter((id) => bare(reg[id].tab) === tab && !reg[id].dismissed)
      .sort((a, b) => (reg[b].startedAt ?? 0) - (reg[a].startedAt ?? 0));
  }

  // A key's machine never changes, so the registry as ids() last read it will do.
  machine(key) {
    return this.reg?.[key]?.machine ?? null;
  }

  // An agent's terminal, as this window can reach it.
  // Where a run's lead lives, as Fitz reads it (2026-11-09): "<space> > <tab>", the tab only when its
  // space has more than one, and an unnamed tab as "tab 2" (inferred). The terminal's own id when no
  // pane on this screen shows it (inferred).
  // screen: panes() and spaces(), read once by render for every header.
  place(key, terminal, screen) {
    const address = this.address(key, terminal);
    const pane = screen.panes.find((p) => p.terminal === address);
    const space = pane && screen.spaces.find((sp) => sp.tabs.some((tab) => tab.id === pane.tab));
    if (!space) return terminal;
    const tab = space.tabs.find((tb) => tb.id === pane.tab);
    return space.tabs.length > 1 ? `${space.name} > ${tab.named ? tab.name : `tab ${tab.index}`}` : space.name;
  }

  address(key, terminal) {
    const machine = this.machine(key);
    return machine ? `${machine}/${terminal}` : terminal;
  }

  // A run not read yet is looked at every second. Every third second (all), so is a live run, and a finished
  // run only while it can still change (Fitz, 2026-11-10: "it shouldnt check them constantly"): one that the
  // registry shows on a launch its last look did not begin on, since a resume from anywhere is a new launch
  // whose startedAt fleet-bar puts there (from `fleet ls`, on this computer and every machine with a space
  // in the window), and one still awaiting() its result or its lead's summary.
  sync(cx, all) {
    for (const id of this.all) {
      const s = this.runs[id];
      if (!s || (all && (!FINAL.has(s.status) || this.reg[id].launch !== this.launchRead[id] || this.awaiting(id)))) this.fetch(id, cx);
    }
  }

  // A finished run is looked at again until its result is read and, when it has a lead, the lead's
  // summary arrives: for up to SUMMARY_WAIT_MS after it ended. A result.json that is missing is not looked
  // for again: the run's engine was lost before it wrote one, and only a new launch writes another.
  awaiting(id) {
    const s = this.runs[id];
    if (this.results[id] === undefined || this.unread.has(id)) return true;
    // A lead may write it again: followed for the first 5 minutes even after one arrived.
    const since = Date.now() - (s.endedAt ?? 0);
    return Boolean(s.lead) && since < SUMMARY_WAIT_MS && (!s.summary || since < SUMMARY_AGAIN_MS);
  }

  fetch(id, cx) {
    // The launch the registry showed as this look began. A look that fails is due again (sync()).
    this.launchRead[id] = this.reg?.[id]?.launch;
    cx.spawn(async (cx) => {
      const r = await execFound("fleet", ["status", bare(id), "--json"], { on: this.machine(id) }).catch(() => null);
      if (r?.code !== 0) {
        delete this.launchRead[id];
        return;
      }
      const s = this.status(id, r.stdout);
      if (!this.store(id, s)) return;
      if (FINAL.has(s.status) && (this.results[id] === undefined || this.unread.has(id))) {
        const on = this.machine(id);
        const path = `${s.runDir}/result.json`;
        // null: there is no file. undefined: there is one, but readTextFile could not give all of it.
        let parsed;
        try {
          const text = await readTextFile(path, { on });
          parsed = text === null ? null : JSON.parse(text);
        } catch {}
        // Too big for readTextFile (it fails, or stops partway): read a shortened copy on its machine.
        if (parsed === undefined) {
          const small = await execFound("node", ["-e", SHRINK, path], { on }).catch(() => null);
          try {
            if (small?.code === 0) parsed = JSON.parse(small.stdout);
          } catch {}
        }
        // A resume reuses the run folder: a read that took long enough for a newer look to store the next
        // launch read the last one's file, and is dropped.
        if (this.runs[id]?.startedAt !== s.startedAt) return;
        // A result that could not be read shows as not available yet and is read again on the next look.
        this.results[id] = parsed ?? null;
        if (parsed === undefined) this.unread.add(id);
        else this.unread.delete(id);
      }
      // Stopping ends when the run ends; resuming when it runs again.
      if (this.busy[id] && s.status !== this.busy[id].from) delete this.busy[id];
      if (!this.watching.has(id) && !FINAL.has(s.status)) this.watch(id, s.runDir, cx);
      this.looked(id);
    });
  }

  // After a look at a run: drawn now, unless it is live and already on screen, when the clock's next tick draws it
  // with every live run, within a second (redraw()). Live runs are looked at up to twice a second each.
  looked(id) {
    if (!this.runs[id] || !ticking(this.runs[id]) || !this.parts[`${id} 0`]) this.redraw();
  }

  // What a look at a run printed, as an object. A live run is looked at about twice a second and mostly prints what
  // it printed before (measured: the same text, byte for byte), so the same text is the same object: it is not parsed
  // again, and nothing that compares runs with === (look()) takes it for a change.
  status(id, text) {
    if (this.printed[id]?.text !== text) this.printed[id] = { text, s: JSON.parse(text) };
    return this.printed[id].s;
  }

  // A look at a run, from fetch() or watch(). Looks overlap: one that saw an earlier launch than a newer look
  // already stored is dropped (false), so the old launch does not come back. A resume, from this pane or from
  // anywhere else, is a new launch with its own startedAt: the last launch's result is not this one's.
  store(id, s) {
    if (s.startedAt != null && s.startedAt < (this.runs[id]?.startedAt ?? -Infinity)) return false;
    if (!FINAL.has(s.status) || s.startedAt !== this.runs[id]?.startedAt) delete this.results[id];
    this.runs[id] = s;
    return true;
  }

  // state.json is replaced at most every 150 ms while agents move; this follows it
  // closely without running fleet more than about twice a second.
  watch(id, dir, cx) {
    this.watching.add(id);
    cx.spawn(async (cx) => {
      while (!FINAL.has(this.runs[id]?.status)) {
        const on = this.machine(id);
        // Another machine's folder cannot be watched from here.
        if (on) {
          await cx.sleep(REMOTE_FOLLOW_MS);
        } else {
          try {
            await watchFolder(dir);
          } catch {
            break;
          }
          await cx.sleep(400);
        }
        const r = await execFound("fleet", ["status", bare(id), "--json"], { on }).catch(() => null);
        if (r?.code === 0) this.store(id, this.status(id, r.stdout));
        this.looked(id);
      }
      this.watching.delete(id);
      this.fetch(id, cx);
    });
  }

  // A command with a word (stopping, resuming, re-running) shows it in place of the status and its buttons,
  // and a second one for the run, a double click or a key, does nothing until it is over: stopping and
  // resuming until the run's status moves, re-running, which leaves the run as it is, until fleet returns.
  // Two `fleet rerun`s at once would interleave their keys in the lead's input box.
  fleet(id, args, word, cx) {
    if (word) {
      if (this.busy[id]) return;
      this.busy[id] = { word, from: this.runs[id]?.status };
      this.redraw();
    }
    cx.spawn(async (cx) => {
      const r = await execFound("fleet", args, { on: this.machine(id) }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (args[0] === "rerun") delete this.busy[id];
      if (r.code !== 0) {
        delete this.busy[id];
        notify({ title: `fleet ${args[0]} failed`, body: (r.stderr || r.stdout).trim().split("\n")[0], level: "error" });
      }
      this.fetch(id, cx);
    });
  }

  // A finished run leaves this pane (and the tab bar); the last one to go closes the pane. Its worktrees whose work is
  // on main go too, with their branches, through fleet clean on the run's machine, quietly: what it keeps it logs in
  // the run (D137).
  dismiss(id) {
    execFound("fleet", ["clean", bare(id), "--json"], { on: this.machine(id) }).catch(() => {});
    const reg = { ...readRuns() };
    reg[id] = { ...reg[id], dismissed: true };
    setShared("fleet.runs", reg);
    // It leaves now, not at the clock's next tick.
    this.read();
    if (this.all.length === 0) this.closePane();
    else this.redraw();
  }

  // The last render of a closing pane still reports a size; fit() must not resize a pane that is gone.
  closePane() {
    this.closing = true;
    run("pane.close", { pane: this.myPane() });
  }

  myPane() {
    return panes().find((p) => (p.mod === "fleet" || p.mod === "swarm") && bare(p.tab) === bare(props()?.tab))?.pane;
  }

  command(c, cx) {
    // An agent's label can hold a colon ("find:src/a.js"), so only the first one splits.
    const at = c.indexOf(":");
    const verb = at < 0 ? c : c.slice(0, at);
    const label = at < 0 ? "" : c.slice(at + 1);
    const ids = this.ids();
    const id = ids.find((i) => !FINAL.has(this.runs[i]?.status)) ?? ids[0];
    const s = this.runs[id];
    if (!s) return;
    const row = s.agents.find((a) => a.label === label);
    if (verb === "stop") this.fleet(id, ["stop", bare(id)], "stopping", cx);
    else if (verb === "resume") this.fleet(id, ["resume", bare(id)], "resuming", cx);
    else if (verb === "rerun") this.fleet(id, ["rerun", bare(id)], "re-running", cx);
    else if (verb === "close") this.closePane();
    else if (verb === "dismiss") this.dismiss(id);
    else if (verb === "agents") this.toggleAgents(id);
    else if (verb === "view") {
      this.viewing[id] = !this.viewing[id];
      if (this.viewing[id]) this.opened[id] = true;
    }
    else if (verb === "notice") this.noticeOpen[id] = !this.noticeShown(id);
    else if (verb === "peek" && row?.terminal) run("terminal.peek", { terminal: this.address(id, row.terminal) });
    else if (verb === "skip" && row) this.fleet(id, ["skip", bare(id), String(row.index)], null, cx);
    else if (verb === "retry" && row) this.fleet(id, ["retry", bare(id), String(row.index)], null, cx);
  }

  // Closed until asked for: fleet run prints the same notice for the lead.
  noticeShown(id) {
    return Boolean(this.noticeOpen[id]);
  }

  // The newest run this pane has read: the one at the top, as the last render drew it.
  isNewest(id) {
    return this.newest === id;
  }

  // What is under a run's header row, which a click on the row shows or hides: open for the newest run
  // and any live one, folded to the header for an older finished one, until clicked.
  runOpen(id) {
    return this.opened[id] ?? (this.isNewest(id) || !FINAL.has(this.runs[id]?.status));
  }

  // A finished run's agents (Agents ▸/▾): the newest completed run leads with its result and hides them;
  // a failed or stopped one, and an older run once opened, shows them.
  agentsFolded(id) {
    return this.folded[id] ?? (this.isNewest(id) && this.runs[id]?.status === "completed");
  }

  // Agents ▸ shows them, opening the run if its header row had folded it; Agents ▾ hides them.
  toggleAgents(id) {
    const shown = this.runOpen(id) && !this.agentsFolded(id);
    this.folded[id] = shown;
    if (!shown) this.opened[id] = true;
  }

  // The pane grows to fit what it shows, up to MAX_PX, so a small run costs few lines. See RESIZE_MS.
  fit(height, cx) {
    this.contentHeight = height;
    if (this.closing || this.manual || this.asked) return;
    // Not on screen: redraw() calls this each second, so it fits once it is shown. From the screen as read() last
    // read it; what asks the app looks again (onScreen()).
    this.away = Boolean(this.screen) && !this.onScreen(this.screen.spaces);
    if (this.away) return;
    const px = Math.min(MAX_PX, Math.ceil(height / (settings().zoom ?? 1)) + 34);
    // The tab's runs as last read (read()), which every redraw() follows: not the registry again for each one.
    const ids = this.all;
    const live = ids.some((id) => !FINAL.has(this.runs[id]?.status));
    if (live) this.shrunk = false;
    let grow;
    let shrink;
    if (this.wanted === null) {
      // This copy's first ask sets the pane's opening size, either way: a new split starts at half the tab
      // (measured), a reloaded copy at what it had. It waits for the pane's own height (the content can report
      // first; the pane's report calls this again) and for every run to be read, so it is not sized to
      // "Reading the run…".
      if (this.paneHeight === null || !ids.every((id) => this.runs[id])) return;
      // Asked of the app once: this runs every second, and reads nothing more from it (see read()).
      if (!this.weighted) {
        const pane = this.myPane();
        if (!pane || !this.onScreen()) return;
        this.weighted = true;
        const record = paneRecord(pane);
        this.manual = record.manual === true;
        if (this.manual || record.weighted) return this.fit(height, cx);
        // It may be in px from an older version. A weight first; the height that gives calls this again.
        this.ask(pane, { from: this.paneHeight, target: null, direction: null }, { weighted: true });
        run("layout.resize", { id: pane, weight: 1 });
        return;
      }
      grow = px >= this.paneHeight + MIN_STEP;
      shrink = px <= this.paneHeight - MIN_STEP;
    } else {
      grow = px >= this.wanted + MIN_STEP;
      shrink = px <= this.wanted - MIN_STEP && !live && !this.shrunk;
    }
    // The latest height wins; content back within what the pane has cancels an ask still waiting.
    this.pending = (grow || shrink) && px !== this.unreached ? px : null;
    if (this.pending === null) return;
    // The one shrink after the end waits for the content to settle (the result card arrives just after).
    const wait = shrink && this.wanted !== null ? RESIZE_MS : this.resizedAt + RESIZE_MS - Date.now();
    if (wait <= 0) this.resize();
    else if (!this.resizeTimer) {
      this.resizeTimer = true;
      cx.timer.after(wait, () => {
        this.resizeTimer = false;
        this.resize();
      });
    }
  }

  resize() {
    const pane = this.myPane();
    if (this.closing || this.pending === null || !pane || this.asked || this.paneHeight === null || !this.onScreen()) return;
    const record = paneRecord(pane);
    if (record.manual) {
      this.manual = true;
      return;
    }
    if (record.askedBy !== this.copy && Date.now() - (record.askedAt ?? 0) < ASK_MS) {
      // Another window's copy has just asked: look again at the height that gives.
      this.cx?.timer.after(ASK_MS, () => this.contentHeight !== undefined && this.fit(this.contentHeight, this.cx));
      return;
    }
    const px = this.pending;
    if (this.wanted !== null && px < this.wanted) this.shrunk = true;
    this.wanted = px;
    this.pending = null;
    this.resizedAt = Date.now();
    // The border it shares with the pane above (its home pane); "down" only if "up" moved nothing (nothing above).
    this.ask(pane, { from: this.paneHeight, target: px, direction: "up" });
    run("pane.resize", { pane, direction: "up", px: px - this.paneHeight });
  }

  // Herdr refuses pane.resize, with an error the person sees, for a pane whose tab is not shown or has a zoomed pane.
  onScreen(all = spaces()) {
    const tab = this.tab ?? bare(props()?.tab);
    return all.some((s) => s.active && s.tabs.some((t) => t.active && !t.zoomed && bare(t.id) === tab));
  }

  ask(pane, asked, change = {}) {
    const mine = { ...asked };
    this.asked = mine;
    setPaneRecord(pane, { ...change, askedAt: Date.now(), askedBy: this.copy });
    this.cx?.timer.after(ASK_MS, () => {
      if (this.asked === mine) this.answered(true);
    });
  }

  // The pane reported a height (or ASK_MS passed, late): the ask is done, and fit() may ask again.
  answered(late) {
    const a = this.asked;
    if (!a) return;
    const pane = this.myPane();
    if (late && !this.onScreen()) {
      // Left before it reported: the ask was taken, and its height is reported when the tab is shown again.
      this.asked = null;
      return;
    }
    if (late && a.direction === "up" && Math.abs(this.paneHeight - a.from) < MIN_STEP && pane) {
      this.ask(pane, { ...a, direction: "down" });
      run("pane.resize", { pane, direction: "down", px: a.target - this.paneHeight });
      return;
    }
    this.asked = null;
    // What the pane really has, not what was asked: a target it could not reach is not asked for again.
    if (a.target !== null) {
      this.wanted = this.paneHeight;
      this.unreached = Math.abs(this.paneHeight - a.target) < MIN_STEP ? null : a.target;
    }
    if (this.contentHeight !== undefined && this.cx) this.fit(this.contentHeight, this.cx);
  }

  // The pane has a new height. One nobody asked for, with the same width and the same panes beside it, is the person's.
  sized(cx, width) {
    const pane = this.myPane();
    if (!pane || this.closing) return;
    const beside = panes().filter((p) => bare(p.tab) === bare(props()?.tab)).length;
    const moved = this.away || (this.width !== undefined && (this.width !== width || this.beside !== beside));
    Object.assign(this, { width, beside });
    const a = this.asked;
    if (a) {
      if (a.target === null || Math.abs(this.paneHeight - a.target) < MIN_STEP) this.answered(false);
      return;
    }
    const record = paneRecord(pane);
    if (record.manual) return;
    if (this.wanted !== null && (moved || Date.now() - (record.askedAt ?? 0) < 2 * ASK_MS)) this.wanted = this.paneHeight;
    if (this.wanted !== null && Math.abs(this.paneHeight - this.wanted) >= MIN_STEP) {
      setPaneRecord(pane, { manual: true });
      this.manual = true;
      this.pending = null;
      return;
    }
    if (this.contentHeight !== undefined) this.fit(this.contentHeight, cx);
  }

  button(t, id, label, color, onClick) {
    return div()
      .id(id)
      .flex_none()
      .px(8)
      .h(22 * this.k)
      .flex()
      .items_center()
      .rounded(5)
      .border(1)
      .border_color(t.border)
      .text_size(11.5 * this.k)
      .text_color(color ?? t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(color ?? t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(label);
  }

  tick() {
    return div().flex_none().text_size(TICK_PX * this.k).line_height(1).child("✓");
  }

  glyph(t, state) {
    const g = div().w(MARK_W).flex_none().flex().justify_center().items_center();
    if (state === "working" || state === "starting") return g.child(spinner(t.working));
    if (state === "blocked") return g.text_color(t.blocked).font_bold().child("!");
    if (state === "error" || state === "limit") return g.text_color(t.working).child("◌");
    if (ENDED_ROW.has(state)) return g.text_color(t.done).child(this.tick());
    if (state === "failed") return g.text_color(t.ansi1).child("✗");
    if (state === "skipped" || state === "stopped") return g.text_color(t.dim).child("–");
    return g.text_color(t.dim).child("·");
  }

  tierShown(a, s) {
    return tierText(a, s) !== null;
  }

  tier(t, a, w, s) {
    const text = tierText(a, s);
    if (text === null) return div().w(w).flex_none();
    return div().w(w).flex_none().truncate().text_color(text.startsWith("⚑") ? t.working : a.tier ? t.muted : t.dim).child(text);
  }

  // Five rounded bars rising from 36% to 100% of the height, drawn as the panel's own elements so they
  // stay sharp, in a column of their own. Hover gives the word. An effort fleet has no bars for shows as
  // the word, cut to the column; no effort (a custom runner) leaves the column empty.
  effort(t, a) {
    const e = EFFORT_BARS[a.effort];
    const col = h_flex().id(`effort-${a.index}`).w(EFFORT_W).flex_none().h(BAR_H).overflow_hidden();
    if (!a.effort) return col;
    if (!e) return col.items_center().tooltip(`effort: ${a.effort}`).child(div().truncate().text_color(t.dim).child(a.effort));
    const bars = [0, 1, 2, 3, 4].map((i) =>
      div().w(2.5).h(BAR_H * (0.36 + 0.16 * i)).rounded(1.25).flex_none().bg(e.colors ? e.colors[i] : i < e.lit ? e.color : e.color + UNLIT));
    return col.gap(1.4).items_end().tooltip(`effort: ${a.effort}`).children(bars);
  }

  // The effort's short word in its own column; an effort with no short word shows as given.
  effortWord(t, a, w) {
    return div().w(w).flex_none().truncate().text_color(t.muted).child(a.effort ? EFFORT_WORD[a.effort] ?? a.effort : "");
  }

  // The vendor's icon in place of its name, then the model. A custom runner keeps its name.
  runner(t, a, w) {
    const icon = VENDOR_ICON[a.runnerKind ?? a.runner];
    const text = icon ? shortModel(a.model ?? "") : `${a.runner} ${a.model ?? ""}`.trim();
    return h_flex().id(`model-${a.index}`).w(w).flex_none().gap(6).items_center().overflow_hidden()
      .when(Boolean(icon && a.model), (el) => el.tooltip(a.model))
      .when(Boolean(icon?.image), (el) => el.child(image(icon.image).w(ICON_PX).h(ICON_PX).flex_none()))
      .when(Boolean(icon?.mark), (el) => el.child(svg(icon.mark).size(ICON_PX).flex_none().text_color(t.foreground)))
      .child(div().flex_shrink(1).min_w(0).truncate().text_color(t.muted).child(text));
  }

  // The account an agent runs on, the same way from start to end: agent-accounts' full id
  // ("claude:me@example.com", Fitz 2026-11-09), "native" for the vendor's own login, blank before it starts and on the pool.
  account(t, a, w, s) {
    const text = accountText(a, s);
    return div().id(`acct-${a.index}`).w(w).flex_none().truncate()
      .text_color((a.moves ?? []).length ? t.working : a.account ? t.muted : t.dim)
      .when(Boolean(a.account), (el) => el.tooltip(a.account))
      .child(text);
  }

  // An agent's lines, as data (see lines()): its row, with its flags, a line for each other thing to say about it (why), then
  // its helpers' lines when they show. A helper's lines (D51) sit under its agent's: `under` is whether that agent is the last in
  // its phase, so its trunk shows or not; null for an agent.
  agentLines(out, id, s, a, last, helpers, under) {
    const blocked = a.state === "blocked";
    // Its flags are a ⚑ each at the row's right end, not lines under it (Fitz, 2026-11-11: "it should just be a flag on a
    // right-most column with a tooltip of the mesage"). What is said here has buttons, or is not a flag.
    const flags = runIndex(s).flags.get(a.label) ?? [];
    // Each with its colour's name in the theme.
    const why = [];
    // A permission prompt fleet has read (a.permission, D56) names its command and the time left before fleet refuses it,
    // worked out each second as drawn (askText()). Any other block has no timer: fleet leaves it to a person.
    if (blocked && a.permission) why.push({ color: "blocked", ask: a.permission });
    else if (blocked) why.push({ color: "blocked", text: `${a.blockedKind ?? "waiting"}: ${a.statusMsg || "see its terminal"}. It waits for you; nothing times it out.` });
    for (const m of a.moves ?? []) why.push({ color: "working", text: `⇄ moved from ${m.from} to ${m.to}: ${m.reason}` });
    if (a.state === "failed" && a.error) why.push({ color: "ansi1", text: a.error });
    // fleet waits 30 s for an error to clear; Retry starts the agent again now. A failed agent has
    // already given the script null, so `fleet retry` refuses it and it gets no button.
    if (a.state === "error") why.push({ color: "working", text: `error: ${a.statusMsg || "waiting up to 30 s for it to clear"}` });
    // Helpers fold until clicked, but one that needs a person (blocked, in error, failed) opens them without a
    // click, unless someone folded them by hand: its asker's row reads as working while it waits.
    const waiting = [
      { n: helpers.filter((h) => h.state === "blocked").length, word: "needs you", color: "blocked" },
      { n: helpers.filter((h) => h.state === "error").length, word: "error", color: "working" },
      { n: helpers.filter((h) => h.state === "failed").length, word: "failed", color: "ansi1" },
    ].filter((w) => w.n > 0);
    const shown = this.helpersOpen[id]?.[a.index] ?? waiting.length > 0;
    out.push({ kind: "agent", a, last, under, helpers: helpers.length, waiting, shown, flags });
    why.forEach((w, i) => out.push({ kind: "why", a, last, under, color: w.color, text: w.text, ask: w.ask, first: i === 0, end: i === why.length - 1 }));
    if (shown) helpers.forEach((h, i) => this.agentLines(out, id, s, h, i === helpers.length - 1, [], last));
  }

  // The agent's trunk in the same glyphs as "├─", so the column is as wide.
  outer(t, under) {
    return h_flex().flex_none().child(div().text_color(under ? CLEAR : t.border).child("│")).child(div().text_color(CLEAR).child("─"));
  }

  // An agent's row. A helper's own branch and mark share the label's column, which keeps every other column in line.
  agentRow(t, id, s, { a, last, under, helpers, waiting, shown, flags }) {
    const nested = under !== null;
    const col = columns(s, this.fontPx);
    const labelW = col.label;
    const live = LIVE_ROW.has(a.state) && a.terminal && !FINAL.has(s.status);
    const blocked = a.state === "blocked";
    // A text result shows its first line; a value (a schema object) shows nothing: raw JSON told nobody anything.
    const message = blocked ? "" : ENDED_ROW.has(a.state) ? (a.resultKind === "text" ? (a.resultPreview ?? "").split("\n")[0] : "") : a.state === "failed" ? "" : a.statusMsg;
    // The run's clock stops with the run: a row the engine never ended (it died) takes the run's end, not now.
    const until = a.endedAt ?? (FINAL.has(s.status) ? s.endedAt : null) ?? Date.now();
    return h_flex()
      .id(`row-${id}-${a.index}`)
      .h(21 * this.k)
      .px(10)
      .gap(10)
      .items_center()
      .when(blocked, (el) => el.bg(t.blocked + "1f"))
      .when(Boolean(live), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
      .child(nested ? this.outer(t, under) : div().flex_none().text_color(t.border).child(last ? "└─" : "├─"))
      .child(nested
        ? h_flex().id(`name-${id}-${a.index}`).w(MARK_W + MARK_GAP + labelW).flex_none().gap(MARK_GAP).items_center().tooltip(a.label)
          .child(div().flex_none().text_color(t.border).child(last ? "└─" : "├─"))
          .child(this.glyph(t, a.state))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).when(blocked, (el) => el.font_bold()).child(a.label.slice(a.label.lastIndexOf("/") + 1)))
        : h_flex().flex_none().gap(MARK_GAP).items_center()
          .child(this.glyph(t, a.state))
          .child(div().w(labelW).flex_none().truncate().text_color(t.foreground).when(blocked, (el) => el.font_bold()).child(a.label)))
      // "working" in the white of the label, so a working agent is easy to find (Fitz, 2026-11-10).
      // Hover on "done" says when it finished, as the run's own line does (Fitz, 2026-11-10).
      .child(div().id(`word-${id}-${a.index}`).w(col.word).flex_none().text_color(blocked ? t.blocked : a.state === "failed" ? t.ansi1 : a.state === "working" ? t.foreground : t.dim)
        .when(ENDED_ROW.has(a.state) && Boolean(a.endedAt), (el) => el.tooltip(endedText(a.endedAt)))
        .child(stateWord(a)))
      .child(this.runner(t, a, col.model))
      // The word sits closer to its bars than the row's 10 px gap (Fitz, 2026-11-09).
      .child(h_flex().flex_none().gap(5).items_center().child(this.effort(t, a)).child(this.effortWord(t, a, col.effortWord)))
      .child(this.account(t, a, col.account, s))
      .when(this.plans[id].showTier, (el) => el.child(this.tier(t, a, col.tier, s)))
      // Its own tokens and time, a helper's not included, in columns of their own (D51). Blank until known.
      .child(div().w(col.tokens).flex_none().truncate().text_color(t.dim).child(tokenText(a.tokens)))
      .child(div().w(col.time).flex_none().truncate().text_color(t.dim).child(a.startedAt ? ago(until - (a.firstStartedAt ?? a.startedAt)) : ""))
      // Its helpers fold behind a count with the phases' chevron. Folded, the count says what waits on a person.
      .when(helpers > 0, (el) => el.child(h_flex().id(`helpers-${id}-${a.index}`).flex_none().gap(4).items_center().cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation();
          // A click back to what they would show by themselves leaves them to do so again.
          const open = { ...this.helpersOpen[id] };
          if (!shown === waiting.length > 0) delete open[a.index];
          else open[a.index] = !shown;
          this.helpersOpen[id] = open;
          this.redraw();
        })
        .child(div().flex_none().text_color(t.dim).child(`+${helpers} helper${helpers === 1 ? "" : "s"}`))
        .children(shown ? [] : waiting.flatMap((w) => [div().flex_none().text_color(t.dim).child("·"), div().flex_none().text_color(t[w.color]).child(`${w.n} ${w.word}`)]))
        .child(svg(`mods/workspace-chrome/chevron-${shown ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(message ?? ""))
      .when(Boolean(live), (el) => el.child(div().flex_none().text_size(11 * this.k).text_color(blocked ? t.blocked : t.dim).child(`${a.terminal} ▸`)))
      // Last, so every row's ⚑ column lines up at the right whether or not its terminal shows. Two flags, two ⚑ (Fitz,
      // 2026-11-11: "If there's more than one, there can be 2 flags"); hover gives each one's message.
      .when(col.flags > 0, (el) => el.child(h_flex().id(`flags-${id}-${a.index}`).w(col.flags).flex_none().items_center()
        .children(flags.map((text, i) => div().id(`flag-${id}-${a.index}-${i}`).w(col.flag).flex_none().flex().justify_center()
          .text_color(t.working).tooltip(text).child("⚑")))));
  }

  // One thing to say about an agent, under its row, with the buttons that answer it.
  whyRow(t, id, s, { a, last, under, color, text, ask, first, end }) {
    const nested = under !== null;
    const blocked = a.state === "blocked";
    const trunk = last ? "   " : "│  ";
    return h_flex()
      .h(19 * this.k)
      .px(10)
      .gap(10)
      .items_center()
      .when(blocked, (el) => el.bg(t.blocked + "1f"))
      .child(nested ? this.outer(t, under) : div().flex_none().text_color(t.border).child(trunk))
      .child(h_flex().flex_1().min_w(0).gap(MARK_GAP).items_center()
        .when(nested, (el) => el.child(div().flex_none().text_color(t.border).child(trunk)))
        .child(div().w(MARK_W).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_color(t[color]).child(ask ? askText(ask, Date.now()) : text)))
      .when(first && blocked, (el) =>
        el.child(this.button(t, `answer-${id}-${a.index}`, `Answer in ${a.terminal} ▸`, t.blocked, () => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
          .child(this.button(t, `skip-${id}-${a.index}`, "Skip", null, (cx) => this.fleet(id, ["skip", bare(id), String(a.index)], null, cx))))
      .when(end && a.state === "error" && !FINAL.has(s.status), (el) =>
        el.child(this.button(t, `retry-${id}-${a.index}`, "Retry", null, (cx) => this.fleet(id, ["retry", bare(id), String(a.index)], null, cx))));
  }

  // A phase is open while any of its agents can still move, and folds to its summary row once all have
  // settled, unless someone opened or closed it by hand. A phase with a failed agent stays open, so its
  // error shows without a click; its summary row says so as well.
  phaseIsOpen(id, title, rows) {
    const hand = this.phaseOpen[id]?.[title];
    if (hand !== undefined) return hand;
    return rows.some((a) => !SETTLED_ROW.has(a.state) || a.state === "failed");
  }

  // A run's phases and agents, as lines (see lines()).
  tree(id, s) {
    const { rows: phaseRows, helpers } = runIndex(s);
    const out = [];
    for (const title of phaseTitles(s)) {
      const phase = s.phases.find((p) => p.title === title);
      const rows = phaseRows.get(title) ?? [];
      // A stopped or failed run leaves phases the engine calls done with agents that never finished.
      const unfinished = FINAL.has(s.status) && rows.some((a) => !ENDED_ROW.has(a.state));
      const open = rows.length > 0 && this.phaseIsOpen(id, title, rows);
      out.push({
        kind: "phase", title, open, rows: rows.length,
        state: unfinished ? "cut" : phase?.state ?? (rows.some((a) => LIVE_ROW.has(a.state)) ? "running" : "done"),
        done: rows.filter((a) => ENDED_ROW.has(a.state)).length,
        failed: rows.filter((a) => a.state === "failed").length,
      });
      if (open) rows.forEach((a, i) => this.agentLines(out, id, s, a, i === rows.length - 1, helpers.get(a.index) ?? [], null));
    }
    notTaken(out, FINAL.has(s.status));
    return out;
  }

  phaseRow(t, id, { title, open, rows, state, done, failed }) {
    return h_flex()
      .id(`phase-${id}-${title}`)
      .h(21 * this.k)
      .px(10)
      .gap(8)
      .items_center()
      .when(rows > 0, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => {
        this.phaseOpen[id] = { ...this.phaseOpen[id], [title]: !open };
        this.redraw();
      }))
      .child(h_flex().flex_none().gap(MARK_GAP).items_center()
        .child(div().w(MARK_W).flex_none().flex().justify_center().items_center().text_color(state === "done" ? t.done : state === "running" ? t.working : t.dim)
          // The running phase's ▸ at the marks' size, so it reads beside them (Fitz, 2026-11-09).
          .child(state === "done" ? this.tick() : state === "running" ? svg("mods/fleet/caret.svg").size(10).flex_none().text_color(t.working) : state === "cut" ? "■" : state === "skipped" ? "–" : "○"))
        .child(div().flex_none().font_semibold().text_color(state === "pending" || state === "skipped" ? t.dim : t.foreground).child(title || "(no phase)")))
      // Not taken: the skipped agent's mark (agentRow), and the row faded below a pending one.
      .when(state === "skipped", (el) => el.opacity(0.5))
      .when(rows > 0, (el) => el.child(div().flex_none().text_color(t.dim).child(`${done}/${rows}`)))
      .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.dim).child("·")).child(div().flex_none().text_color(t.ansi1).child(`${failed} failed`)))
      .when(rows > 0, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted)));
  }

  // Everything a run's header row shows, as text: the row is drawn again when this changes, and each second while
  // the run's clock moves (ticking()).
  heading(id) {
    const s = this.runs[id];
    return JSON.stringify([s.status, s.name, s.tokens, s.counts, s.priorMs, s.startedAt, s.endedAt, Boolean(s.notice), Boolean(s.request),
      s.lead && this.place(id, s.lead, this.screen), this.reg[id]?.by, this.busy[id]?.word, this.runOpen(id), this.agentsFolded(id), this.noticeShown(id)]);
  }

  // The run's header row. A click anywhere on it, except on its buttons, shows or hides the run's contents.
  header(t, id, s, reg, screen) {
    const final = FINAL.has(s.status);
    const busy = this.busy[id]?.word;
    const open = this.runOpen(id);
    const agentsShown = open && !this.agentsFolded(id);
    const c = s.counts ?? {};
    // The whole run's time, earlier launches included, as its tokens are (D55).
    const elapsed = ago((s.priorMs ?? 0) + (s.endedAt ?? Date.now()) - (s.startedAt ?? Date.now()));
    const word = { running: "running", completed: "completed", failed: "failed", killed: "stopped" }[s.status] ?? s.status;
    const color = { running: t.working, completed: t.done, failed: t.ansi1, killed: t.dim }[s.status] ?? t.dim;
    const lead = s.lead && this.place(id, s.lead, screen);
    const who = reg?.by === "you" ? `started by you${lead ? `, reports to ${lead}` : ""}` : lead ? `started by ${lead}` : "started outside Herdr";
    const tally = [
      c.running ? `${c.running} working` : null,
      c.done ? `${c.done} done` : null,
      c.failed ? `${c.failed} failed` : null,
      c.queued ? `${c.queued} queued` : null,
    ].filter(Boolean).map((text) => div().flex_none().text_color(t.dim).child(text));
    const parts = [
      div().flex_none().text_color(AUTO_MODE_YELLOW).child(s.name),
      div().flex_none().text_color(color).child(busy ? `${busy}…` : word),
      div().flex_none().text_color(t.dim).child(elapsed),
      // Every agent's tokens, helpers included (D51).
      s.tokens ? div().flex_none().text_color(t.dim).child(tokenText(s.tokens)) : null,
      div().flex_none().text_color(t.dim).child(who),
      ...tally,
    ];
    return h_flex()
      .id(`head-${id}`)
      .h(HEADER_H * this.k)
      .px(10)
      .gap(10)
      .items_center()
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_click(() => {
        this.opened[id] = !open;
        // A finished run opens with everything showing (Fitz, 2026-11-09): its agents and every phase,
        // each of which a click on its row still folds. A live run's settled phases keep folding by themselves.
        if (!open && final) {
          this.folded[id] = false;
          this.phaseOpen[id] = Object.fromEntries(phaseTitles(s).map((title) => [title, true]));
        }
        this.redraw();
      })
      .child(h_flex().flex_1().min_w(0).gap(MARK_GAP).items_center()
        .child(div().w(MARK_W).flex_none().flex().justify_center().items_center().text_color(color).child(s.status === "running" ? spinner(color, 11) : s.status === "completed" ? this.tick() : s.status === "failed" ? "✗" : "■"))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().overflow_hidden().children(dotted(t, parts))))
      .when(c.blocked > 0, (el) => el.child(div().flex_none().px(8).h(20 * this.k).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(11.5 * this.k).font_semibold().text_color(t.blocked).child(`${c.blocked} needs you`)))
      .when(Boolean(s.notice), (el) => el.child(this.button(t, `notice-${id}`, this.noticeShown(id) ? "Hide Diagnostics" : "Diagnostics", null, () => { this.noticeOpen[id] = !this.noticeShown(id); this.redraw(); })))
      .when(!final && !busy, (el) => el.child(this.button(t, `stop-${id}`, "■ Stop", ROYAL_RED, (cx) => this.fleet(id, ["stop", bare(id)], "stopping", cx))))
      // A failed run resumes as a stopped one does: from its cached agents, with the failed ones run again.
      .when((s.status === "killed" || s.status === "failed") && !busy, (el) => el.child(this.button(t, `resume-${id}`, "▶ Resume", t.foreground, (cx) => this.fleet(id, ["resume", bare(id)], "resuming", cx))))
      .when(final, (el) => el.child(this.button(t, `agents-${id}`, agentsShown ? "Agents ▾" : "Agents ▸", null, () => { this.toggleAgents(id); this.redraw(); })))
      // The person's request typed into the lead again, /fleet or $fleet as the lead's CLI takes it, for the lead
      // to write and run a fresh workflow (Fitz, 2026-11-09). `fleet rerun` refuses a lead back at a shell.
      .when(final && !busy && Boolean(s.request) && Boolean(s.lead), (el) => el.child(this.button(t, `rerun-${id}`, "Re-run", null, (cx) => this.fleet(id, ["rerun", bare(id)], "re-running", cx))))
      .when(final, (el) => el.child(this.button(t, `dismiss-${id}`, "Dismiss", null, () => this.dismiss(id))));
  }

  // The run's outcome for a person (the card Fitz picked, 2026-11-06): one dim status line fleet builds,
  // with JSON ▸ (the full result) at its right end to save a line (Fitz, 2026-11-09; the same day he renamed
  // it from View result), then plain prose (the lead's
  // summary, else the script's report(), else fleet's own sentences). No heading, no labels, no accent
  // rail: a soft surface and spacing.
  result(t, id, { status, prose, has, full, more, cut }) {
    const open = full !== null;
    const card = v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(8)
      .gap(4)
      .rounded(6)
      .bg(t.surface)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).text_color(t.dim).child(status))
        .when(has, (el) => el.child(this.button(t, `view-${id}`, open ? "JSON ▾" : "JSON ▸", null, () => { this.viewing[id] = !open; this.redraw(); }))))
      .children(prose.map((text) => div().text_color(t.foreground).child(text)));
    if (!open) return card;
    return card.child(v_flex().mt(2).pt(6).border_t(1).border_color(t.border)
      .children(full.map((l) => div().text_color(t.muted).child(l || " ")))
      .when(more > 0, (el) => el.child(div().text_color(t.dim).child(`… ${more} more lines: fleet result ${bare(id)}`)))
      .when(cut, (el) => el.child(div().text_color(t.dim).child(`Shortened to fit here; fleet result ${bare(id)} has all of it.`))));
  }

  // "Done in 39s · 3 agents", "Done in 1m 12s · 5 agents · 1 failed". Only problems that happened are
  // named: no "nothing failed" (Fitz, 2026-11-06).
  statusLine(s, r) {
    const u = r?.usage ?? {};
    const c = s.counts ?? {};
    const agents = u.agents ?? s.agents.length;
    const took = ago((s.priorMs ?? 0) + (s.endedAt ?? Date.now()) - (s.startedAt ?? Date.now()));
    const lead = s.status === "completed" ? `Done in ${took}` : s.status === "failed" ? `Failed after ${took}` : s.error === ENGINE_LOST ? `Stopped: its engine was lost after ${took}` : `Stopped after ${took}`;
    const some = (n, word) => (n ? `${n} ${word}` : null);
    return [
      lead,
      s.endedAt ? endedText(s.endedAt) : null,
      `${agents} agent${agents === 1 ? "" : "s"}`,
      some(u.failed ?? c.failed, "failed"),
      some(u.skipped ?? c.skipped, "skipped"),
      some(u.stopped ?? c.stopped, "stopped"),
    ].filter(Boolean).join(" · ");
  }

  prose(id, s, r) {
    if (s.summary) return [s.summary];
    if (r === undefined) return ["Reading the result…"];
    if (r === null && s.status !== "killed") return ["The result is not available yet; it is read again shortly."];
    const failures = failedProse(r?.distinctFailures ?? r?.failures ?? []);
    if (s.status === "killed") {
      const kept = (s.counts?.done ?? 0) > 0 ? " Finished agents are kept." : "";
      return [[s.error === ENGINE_LOST ? "This run stopped because its engine was lost, not because anyone stopped it." : "This run was stopped.", ...failures, `Resume picks up from here (fleet resume ${bare(id)}).${kept}`].join(" ")];
    }
    // The error's first line, without a stack or the "Error:" a thrown error starts with.
    const why = (r.error ?? s.error ?? "no reason was recorded").split("\n")[0].replace(/^\w*Error: /, "").replace(/[.\s]+$/, "");
    if (s.status === "failed") return [[`The run failed: ${why}.`, ...failures, `Resume runs it again from here: finished agents are kept and failed ones start again (fleet resume ${bare(id)}).`].join(" ")];
    if (r.report) return [[r.report, ...failures].join(" ")];
    const parts = excerpts(r.value);
    return failures.length ? [...parts, failures.join(" ")] : parts;
  }

  notice(t, text) {
    return v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(6)
      .rounded(6)
      .bg(t.surface)
      .children(text.split("\n").map((l, i) => div().text_color(i === 0 ? t.foreground : t.muted).child(l)));
  }

  // A run as lines, top to bottom, each a plain value holding all it shows, so a Part is drawn again only when the
  // text of its lines changes (plan()). Its header row unless it is the top run, whose header the panel draws above
  // the list; the launch notice (Diagnostics shows it, even while the run is folded); then, while the run is open, the
  // agents (right under the header, so opening them shows them at once) and the outcome. A finished run's agents
  // fold behind Agents ▸/▾; its outcome stays. A folded run with its notice closed is its header and the rule under it.
  lines(id) {
    const s = this.runs[id];
    const final = FINAL.has(s.status);
    const open = this.runOpen(id);
    const out = id === this.newest ? [] : [{ kind: "head", shows: this.heading(id) }];
    if (s.notice && this.noticeShown(id)) out.push({ kind: "notice", text: s.notice });
    if (open && !(final && this.agentsFolded(id))) out.push({ kind: "pad" }, ...this.tree(id, s), { kind: "pad" });
    if (open && final) {
      const r = this.results[id];
      const has = r?.value !== null && r?.value !== undefined;
      const all = has && this.viewing[id] ? ((typeof r.value === "string" ? r.value : JSON.stringify(r.value, null, 2)) ?? "null").split("\n") : null;
      out.push({ kind: "result", status: this.statusLine(s, r), prose: this.prose(id, s, r), has, full: all && all.slice(0, FULL_LINES), more: all ? Math.max(0, all.length - FULL_LINES) : 0, cut: Boolean(r?.cut) });
    }
    const lastLog = s.logs.at(-1);
    if (open && lastLog && !final) out.push({ kind: "log", text: lastLog.message });
    out.push({ kind: "rule" });
    return out;
  }

  // One line, drawn. A notice and a result wrap their text, so they report the height they were laid out at (tall()),
  // and the panel gives their Part that height.
  line(t, id, s, l) {
    if (l.kind === "head") return div().border_b(1).border_color(t.border).child(this.header(t, id, s, this.reg[id], this.screen));
    if (l.kind === "phase") return this.phaseRow(t, id, l);
    if (l.kind === "agent") return this.agentRow(t, id, s, l);
    if (l.kind === "why") return this.whyRow(t, id, s, l);
    if (l.kind === "pad") return div().h(4);
    if (l.kind === "rule") return div().h(1).bg(t.border);
    if (l.kind === "log") {
      return h_flex().h(20 * this.k).px(10).gap(MARK_GAP).items_center().text_color(t.dim)
        .child(div().w(MARK_W).flex_none().child("»")).child(div().flex_1().min_w(0).truncate().child(l.text));
    }
    return div().id(`${l.kind}-${id}`).flex_none()
      .on_size_change((size) => {
        if (this.measured[`${id} ${l.kind}`] === size.height) return;
        this.measured[`${id} ${l.kind}`] = size.height;
        this.redraw({ panel: true });
      })
      .child(l.kind === "notice" ? this.notice(t, l.text) : this.result(t, id, l));
  }

  // A line's height. The list is told each Part's height and lays out only the Parts on screen, so heights are worked
  // out here: each kind's own, and for a notice or a result the height it was last laid out at, or before that a guess
  // from its lines of text (inferred: 1.5 of the text size a line), which its first frame on screen corrects.
  tall(id, l) {
    const k = this.k;
    return ({ head: HEADER_H * k + 1, phase: 21 * k, agent: 21 * k, why: 19 * k, pad: 4, rule: 1, log: 20 * k })[l.kind] ?? this.measured[`${id} ${l.kind}`]
      ?? 28 + 1.5 * this.fontPx * (l.kind === "notice" ? l.text.split("\n").length : 1 + l.prose.length + (l.full?.length ?? 0));
  }

  // The height of everything the panel shows, for fit(): the top run's header and every Part.
  height() {
    if (!this.newest) return 24 + 1.5 * this.fontPx;
    return HEADER_H * this.k + 1 + this.items.reduce((sum, key) => sum + this.sizes[key], 0);
  }

  // Everything a run's rows ask of the host, read once for a render or a tick of the timer (see ids()): the tab's
  // runs (all), the screen for place(), the theme and the text size. A Part's render
  // and redraw() use these as last read. A new theme or text size has every Part drawn again.
  read() {
    this.all = this.ids();
    this.screen = { panes: panes(), spaces: spaces() };
    this.t = theme();
    const themeKey = JSON.stringify(this.t);
    const fontPx = settings().font_size ?? DESIGN_PX;
    if (themeKey !== this.themeKey || fontPx !== this.fontPx) this.drawn = {};
    this.themeKey = themeKey;
    this.fontPx = fontPx;
    this.k = this.fontPx / DESIGN_PX;
  }

  // Everything a run's lines are made from, as values compared with ===: the run as last read and its result, a
  // command's word, what was opened or folded by hand (each replaced, never changed in place, when it changes), who
  // started it and where its lead is now, the theme and the text size, whether it is the top run, and its columns'
  // widths (a new object when they are worked out again). Its clock is not here: see ticking().
  look(id) {
    const s = this.runs[id];
    return [s, this.results[id], this.busy[id], this.opened[id], this.folded[id], this.phaseOpen[id], this.helpersOpen[id], this.viewing[id],
      this.noticeOpen[id], this.reg[id]?.by, s.lead && this.place(id, s.lead, this.screen), this.themeKey, this.k, id === this.newest, columns(s, this.fontPx)];
  }

  // The list's items, from the tab's runs read so far (order; the top one is newest): each run's lines (lines()), made
  // again only when its look() changed, cut into Parts of PART_LINES. A Part's text (sig) is its lines and what every row of its run shares (the columns'
  // widths, the tier column, the run's end); it moves with the clock when a line of it shows a time still running.
  plan() {
    this.order = this.all.filter((id) => this.runs[id]);
    this.newest = this.order[0];
    this.items = [];
    this.chunks = {};
    this.sizes = {};
    for (const id of this.order) {
      const look = this.look(id);
      let plan = this.plans[id];
      if (!plan || look.some((v, i) => v !== plan.look[i])) {
        const s = this.runs[id];
        const final = FINAL.has(s.status);
        const lines = this.lines(id);
        plan = this.plans[id] = { look, lines, showTier: s.agents.some((a) => this.tierShown(a, s)), chunks: [] };
        const shared = JSON.stringify([columns(s, this.fontPx), plan.showTier, final, s.endedAt, s.accountSource]);
        for (let at = 0; at < lines.length; at += PART_LINES) {
          const part = lines.slice(at, at + PART_LINES);
          plan.chunks.push({
            id, lines: part, sig: shared + JSON.stringify(part),
            moving: part.some((l) => (l.kind === "head" ? ticking(s) : l.kind === "agent" ? l.a.startedAt && l.a.endedAt == null && ticking(s) : l.kind === "why" && l.ask ? ticking(s) : l.kind === "result" && s.endedAt == null)),
          });
        }
      }
      plan.chunks.forEach((chunk, n) => {
        this.items.push(`${id} ${n}`);
        this.chunks[`${id} ${n}`] = chunk;
        this.sizes[`${id} ${n}`] = chunk.lines.reduce((sum, l) => sum + this.tall(id, l), 0);
      });
    }
  }

  // In place of cx.notify(), after anything a run shows may have changed (D61): each Part whose lines differ from
  // those it last drew is drawn again, and the panel, by its own task (init()), when what it draws itself changed
  // (panelLook()). A live run's clock moves once a second, on the timer (clock): then every Part with a running time in
  // it, and the panel when the top run ticks. A look at one live run used to draw every live run and the panel again,
  // which with portal-v2's 145 runs and 7 live ones built about 60,000 elements a second (measured, 2026-11-10); now it
  // draws the Parts whose lines moved. panel: draw the panel whatever changed (a command). A Part is made here, the first
  // time its lines exist, since a render may not make one; a dismissed run and a run that got shorter keep theirs, unmounted.
  redraw({ clock = false, panel = false } = {}) {
    this.plan();
    for (const key of this.items) {
      const chunk = this.chunks[key];
      // A new one is drawn again at the next tick, which finds out one that was released.
      const untried = clock && this.untried.delete(key);
      const due = untried || this.drawn[key] !== chunk.sig || (clock && chunk.moving);
      if (this.parts[key] && due && !this.drawPart(key)) delete this.parts[key];
      if (this.parts[key]) continue;
      this.parts[key] = this.cx.new(Part, { pane: this, key });
      this.untried.add(key);
    }
    const look = this.panelLook();
    const was = this.panelDrawn;
    if (panel || !was || (clock && this.newest && ticking(this.runs[this.newest])) || look.some((v, i) => v !== was[i])) this.panelDue();
    this.fit(this.height(), this.cx);
  }

  // False for a Part that herdr-app has released: it does that to some just made, now and then while a pane closes and another
  // opens (seen in herdr-app 0.1.21, 2027-01-01). Kept, it drew nothing and stopped every later redraw: the run stood still.
  drawPart(key) {
    try {
      this.cx.notify(this.parts[key]);
      return true;
    } catch {
      return false;
    }
  }

  // What the panel draws itself: the list's items in order and the height it tells the list each one has (a phase opened
  // or a result laid out can change a Part's height and no key), the message when there are none, and the top run's header.
  panelLook() {
    return [this.items.join(" "), this.items.map((key) => this.sizes[key]).join(" "), this.all.length, this.newest && this.heading(this.newest), this.themeKey, this.fontPx];
  }

  // A Part, as it draws itself: its lines, top to bottom.
  part(key) {
    const chunk = this.chunks[key];
    // A Part whose lines are gone (its run was dismissed or got shorter) is not in the list, and draws nothing.
    if (!chunk) return div();
    this.drawn[key] = chunk.sig;
    return v_flex().size_full().children(chunk.lines.map((l) => this.line(this.t, chunk.id, this.runs[chunk.id], l)));
  }

  // The panel as redraw() last planned it: every change goes through redraw() before the panel is notified, and a render
  // herdr-app starts by itself (a resize) does not plan the runs that changed since, which for a few big live runs is
  // more work than a render may take (50 ms). The first render, before any redraw(), plans for itself.
  render() {
    if (!this.order) this.plan();
    this.panelDrawn = this.panelLook();
    const { t, all, fontPx, newest: top } = this;
    // A Part is made by redraw(), which follows every change within a second: until then its lines wait.
    const items = this.items.filter((key) => this.parts[key]);
    const heights = items.map((key) => this.sizes[key]);
    // The top run's header stays put above the scrolling area; gpui-kit has no sticky positioning, so a
    // later run's header scrolls with its run.
    return v_flex()
      .id("fleet-root")
      .size_full()
      .on_size_change((size, cx) => {
        const height = Math.ceil(size.height / (settings().zoom ?? 1)) + 34;
        if (height === this.paneHeight || panes().some((p) => p.zoomed && p.pane === this.myPane())) return;
        this.paneHeight = height;
        this.sized(cx, size.width);
      })
      .bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(fontPx)
      .text_color(t.foreground)
      .when(Boolean(top), (el) => el.child(div().flex_none().border_b(1).border_color(t.border).child(this.header(t, top, this.runs[top], this.reg[top], this.screen))))
      .when(!top, (el) => el.child(div().p(12).text_color(t.dim).child(all.length ? "Reading the run…" : "No workflow runs belong to this tab any more.")))
      // Only the Parts on screen are mounted (D61). The list scrolls itself and keeps its place under its id.
      .when(Boolean(top), (el) => el.child(v_flex().relative().flex_1().min_h(0)
        .child(v_virtual_list("fleet-content", items.length, heights, (i) => items[i], (range) => items.slice(range.start, range.end).map((key) => this.parts[key])).size_full())
        .child(Scrollbar.vertical("fleet-content").absolute().inset_0())));
  }
}
