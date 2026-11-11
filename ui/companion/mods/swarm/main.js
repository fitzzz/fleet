// The companion: a pane under the terminal that started a workflow, in that tab.
// Props: { tab }. It shows every run whose home is that tab (shared "swarm.runs",
// kept by the swarm-bar mod), newest first, as a tree of phases and agents.
// Click a run's header row to show or hide what is under it. Click an agent to peek at its live
// terminal. Data: `swarm status <id> --json`, on the run's own machine, refreshed when the run's
// folder changes, plus result.json once a run ends. A finished run is looked at again only when it can
// have changed (sync()), and each run below the top one is a Card, drawn again only when its look() changes (D61).
// A run's key in the registry is its id here, <machine>/<id> for another machine's run.
// Key commands (keys.json "swarm.<command>", or `herdr-app do swarm.<command>`):
// stop, resume, rerun (send the run's request to its lead again), close, notice, agents (fold or unfold a finished
// run's agents), view (the full result), peek:<label>, skip:<label>, retry:<label>, dismiss.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, watchFolder, panes, spaces, props, run, theme, settings, shared, setShared, nextCommand, notify } from "herdr";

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
const VENDOR_ICON = { claude: { image: "icons/claude.svg" }, codex: { mark: "mods/swarm/openai.svg" } };
const ICON_PX = 13;
// A glyph drawn only to take up its width, so a helper's row lines up with its agent's.
const CLEAR = "#00000000";
// Beside the vendor's icon the vendor's name says nothing (Fitz, 2026-11-09), so the model shows as its
// name and version: claude-opus-5-5 -> "opus 5.5", gpt-6.1-sol -> "sol 6.1". Anything else stays as given.
const shortModel = (model) => {
  const claude = /^claude-([a-z]+)-(\d+(?:-\d+)*)$/.exec(model);
  if (claude) return `${claude[1]} ${claude[2].replaceAll("-", ".")}`;
  const gpt = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(model);
  return gpt ? `${gpt[2]} ${gpt[1]}` : model;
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
// Worked out once per run as read.
const CHAR_EM = 0.6;
const columnWidths = new WeakMap();
const columns = (s, fontPx) => {
  const known = columnWidths.get(s);
  if (known?.fontPx === fontPx) return known;
  const ch = CHAR_EM * fontPx;
  const widest = (text) => Math.ceil(Math.max(0, ...s.agents.map((a) => String(text(a) ?? "").length)) * ch) + 2;
  const longest = Math.max(0, ...s.agents.filter((a) => a.startedAt).map((a) => (a.endedAt ?? (FINAL.has(s.status) ? s.endedAt : null) ?? Date.now()) - (a.firstStartedAt ?? a.startedAt)));
  const widths = {
    fontPx,
    label: Math.max(LABEL_W, Math.ceil(Math.max(0, ...s.agents.map((a) => (a.parent != null ? (a.label.length - a.label.lastIndexOf("/") - 1 + 2) * ch + MARK_GAP : a.label.length * ch)))) + 2),
    word: widest(stateWord),
    model: widest((a) => (VENDOR_ICON[a.runnerKind ?? a.runner] ? shortModel(a.model ?? "") : `${a.runner} ${a.model ?? ""}`.trim())) + ICON_PX + 6,
    effortWord: widest((a) => (a.effort ? EFFORT_WORD[a.effort] ?? a.effort : "")),
    account: widest((a) => accountText(a, s)),
    tier: widest((a) => tierText(a, s)),
    tokens: widest((a) => tokenText(a.tokens)),
    time: Math.ceil((longest >= 3600000 ? 11 : longest >= 60000 ? 7 : 3) * ch) + 2,
  };
  columnWidths.set(s, widths);
  return widths;
};
// What an agent's state, account and tier columns say. An account not known yet is left blank (Fitz, 2026-11-10),
// and so is one on the proxy's pool, which picks the account for each request out of swarm's sight (D66).
const stateWord = (a) => (a.state === "blocked" ? "needs you" : a.state === "returned" || a.state === "cached" ? "done" : a.state);
const accountText = (a, s) => (a.account ? a.account : a.startedAt && s.accountSource !== "pool" ? "native" : "");
// Shown only when a tier was asked for, or Codex applied one other than its standard; null otherwise.
// On the pool (D68) a tier asked for is not guaranteed, and Codex's rollout names the tier asked whatever was served, so a
// matching rollout proves nothing: the row says so. A rollout naming another tier is still a mismatch.
const tierText = (a, s) => {
  if (s?.accountSource === "pool" && a.tier && (!a.tierApplied || a.tierApplied === a.tier)) return `⚑ ${a.tier}, not guaranteed`;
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
// Text is the terminals' size (Fitz, 2026-11-09): settings().font_size, px at zoom 1, which zoom scales for
// terminals and mods alike (measured). The panel was drawn for 12 px; smaller text and the rows' heights
// keep their proportion to it.
const DESIGN_PX = 12;
// A run's header row at 12 px. fit() adds it, scaled, and its 1 px rule to the scrolling content's height.
const HEADER_H = 32;
// The full result shows this many lines in the pane; swarm result has the rest.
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
// As swarm status says it of a run whose engine died without writing an outcome.
const ENGINE_LOST = "the engine died without writing an outcome";

const ago = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m ${String(s % 60).padStart(2, "0")}s`;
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

// A run's phases in order, then any phase only its agents name ("" for agents with none).
function phaseTitles(s) {
  const titles = s.phases.map((p) => p.title);
  return [...titles, ...new Set(s.agents.map((a) => a.phase ?? "").filter((p) => !titles.includes(p)))];
}

// " · " between the parts of a row, each in its own color.
const dotted = (t, parts) => parts.filter(Boolean).flatMap((p, i) => (i ? [div().flex_none().text_color(t.dim).child("·"), p] : [p]));

// A run's clock moves while it is live, and while it has no end to stop at.
const ticking = (s) => !FINAL.has(s.status) || s.endedAt == null;

// A run below the top one, as a retained view of its own (D61). herdr-app runs a view's render only when it is
// notified, so the panel's own render mounts each Card as it last drew itself, and a tab of hundreds of finished
// runs costs a render the runs that changed, not all of them. The panel notifies a Card in redraw().
class Card extends View {
  init(props) {
    this.pane = props.pane;
    this.id = props.id;
  }

  render() {
    return this.pane.card(this.id);
  }
}

// An agent's row and the lines under it (its reason, moves and flag, and its helpers while they are shown), as a
// retained view of its own (D61). A live run's clock used to draw all its rows again each second: portal-v2's r5-release,
// 210 agents with about 100 rows open, built some 2,500 elements a second, and one render took over 50 ms in herdr-app
// 0.1.15's own engine, which interrupts it (measured, 2026-11-11). Now a row is drawn again only when what it shows
// changed (rowLook()) or its own clock moves; its run's render mounts it as it last drew itself.
class Row extends View {
  init(props) {
    this.pane = props.pane;
    this.id = props.id;
    this.index = props.index;
  }

  render() {
    return this.pane.row(this.id, this.index);
  }
}

// A run's rows, worked out once per run as read: its phases' rows in order, and each agent's place (whether it is the
// last of its phase, its helpers), the latest flag about it, and its part of rowLook() as one string.
const rowSpecs = new WeakMap();
function specsOf(s) {
  const known = rowSpecs.get(s);
  if (known) return known;
  const flags = {};
  for (const l of s.logs) {
    const at = l.message.indexOf(": flagged:");
    if (at > 0) flags[l.message.slice(0, at)] = l;
  }
  const helpers = {};
  for (const h of s.agents) if (h.parent != null) (helpers[h.parent] ??= []).push(h);
  // Helpers go under the agent that asked for them, not in their phase's list. One whose agent's row was trimmed stands alone.
  const shown = new Set(s.agents.map((a) => a.index));
  const byIndex = new Map();
  const groups = phaseTitles(s).map((title) => {
    const rows = s.agents.filter((a) => (a.phase ?? "") === title && !shown.has(a.parent));
    rows.forEach((a, i) => {
      const spec = { a, last: i === rows.length - 1, helpers: helpers[a.index] ?? [] };
      spec.key = JSON.stringify([a, spec.helpers, spec.last, flags[a.label]?.message, ...spec.helpers.map((h) => flags[h.label]?.message)]);
      byIndex.set(a.index, spec);
    });
    return { title, rows };
  });
  const specs = { flags, groups, byIndex, showTier: s.agents.some((a) => tierText(a, s) !== null) };
  rowSpecs.set(s, specs);
  return specs;
}

// A row's own clock moves while its agent has started and not ended, and its run has not stopped it (agentRow()'s until).
const rowTicking = (a, s) => Boolean(a.startedAt) && a.endedAt == null && (!FINAL.has(s.status) || s.endedAt == null);

export default class Companion extends View {
  init(_props, cx) {
    // The panel's own context, kept for redraw(): it creates and notifies the Cards from tasks and handlers alike.
    this.cx = cx;
    // The Card of each run that has one, and the look() each Card last drew.
    this.cards = {};
    this.drawn = {};
    // The Row of each agent of an open run, per run, and the rowLook() each last drew: { [id]: { [index]: ... } }.
    this.rows = {};
    this.rowDrawn = {};
    // The registry's launch (swarm-bar's copy of the engine's startedAt) as each run's latest look began.
    this.launchRead = {};
    // Finished runs whose result.json could not be read (not one that is missing): read again on the next look.
    this.unread = new Set();
    this.runs = {};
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
    // Set once the pane has shrunk after its runs ended; a run that goes live again clears it.
    this.shrunk = false;
    // The pane's own height as laid out, in fit()'s terms, until this copy has asked for one.
    this.paneHeight = null;
    // New runs for this tab show within a second; live ones are followed by watch() and re-read every 3 s.
    // Each second also moves the live runs' clocks and draws again a Card whose look changed outside this pane (redraw()).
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
  // 50 ms (measured, herdr-app 0.1.14), so the registry is read here, once per render, tick of the timer, resize or
  // command, and never per run: shared() and props() are host calls, each handing back its whole value. machine(),
  // look() and a Card's render use this one.
  ids() {
    const reg = (this.reg = shared("swarm.runs") ?? {});
    const tab = bare(props()?.tab);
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
  // whose startedAt swarm-bar puts there (from `swarm ls`, on this computer and every machine with a space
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
      const r = await exec("swarm", ["status", bare(id), "--json"], { on: this.machine(id) }).catch(() => null);
      if (r?.code !== 0) {
        delete this.launchRead[id];
        return;
      }
      const s = JSON.parse(r.stdout);
      if (!this.store(id, s)) return;
      this.cards[id] ??= this.cx.new(Card, { pane: this, id });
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
          const small = await exec("node", ["-e", SHRINK, path], { on }).catch(() => null);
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
    const onScreen = this.drawn[id] || this.panelDrawn?.[0].split(" ")[0] === id;
    if (!this.runs[id] || !ticking(this.runs[id]) || !onScreen) this.redraw();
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
  // closely without running swarm more than about twice a second.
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
        const r = await exec("swarm", ["status", bare(id), "--json"], { on }).catch(() => null);
        if (r?.code === 0) this.store(id, JSON.parse(r.stdout));
        this.looked(id);
      }
      this.watching.delete(id);
      this.fetch(id, cx);
    });
  }

  // A command with a word (stopping, resuming, re-running) shows it in place of the status and its buttons,
  // and a second one for the run, a double click or a key, does nothing until it is over: stopping and
  // resuming until the run's status moves, re-running, which leaves the run as it is, until swarm returns.
  // Two `swarm rerun`s at once would interleave their keys in the lead's input box.
  swarm(id, args, word, cx) {
    if (word) {
      if (this.busy[id]) return;
      this.busy[id] = { word, from: this.runs[id]?.status };
      this.redraw();
    }
    cx.spawn(async (cx) => {
      const r = await exec("swarm", args, { on: this.machine(id) }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (args[0] === "rerun") delete this.busy[id];
      if (r.code !== 0) {
        delete this.busy[id];
        notify({ title: `swarm ${args[0]} failed`, body: (r.stderr || r.stdout).trim().split("\n")[0], level: "error" });
      }
      this.fetch(id, cx);
    });
  }

  // A finished run leaves this pane (and the tab bar); the last one to go closes the pane.
  dismiss(id) {
    const reg = { ...(shared("swarm.runs") ?? {}) };
    reg[id] = { ...reg[id], dismissed: true };
    setShared("swarm.runs", reg);
    if (this.ids().length === 0) this.closePane();
  }

  // The last render of a closing pane still reports a size; fit() must not resize a pane that is gone.
  closePane() {
    this.closing = true;
    run("pane.close", { pane: this.myPane() });
  }

  myPane() {
    return panes().find((p) => p.mod === "swarm" && bare(p.tab) === bare(props()?.tab))?.pane;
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
    if (verb === "stop") this.swarm(id, ["stop", bare(id)], "stopping", cx);
    else if (verb === "resume") this.swarm(id, ["resume", bare(id)], "resuming", cx);
    else if (verb === "rerun") this.swarm(id, ["rerun", bare(id)], "re-running", cx);
    else if (verb === "close") this.closePane();
    else if (verb === "dismiss") this.dismiss(id);
    else if (verb === "agents") this.toggleAgents(id);
    else if (verb === "view") {
      this.viewing[id] = !this.viewing[id];
      if (this.viewing[id]) this.opened[id] = true;
    }
    else if (verb === "notice") this.noticeOpen[id] = !this.noticeShown(id);
    else if (verb === "peek" && row?.terminal) run("terminal.peek", { terminal: this.address(id, row.terminal) });
    else if (verb === "skip" && row) this.swarm(id, ["skip", bare(id), String(row.index)], null, cx);
    else if (verb === "retry" && row) this.swarm(id, ["retry", bare(id), String(row.index)], null, cx);
  }

  // Closed until asked for: swarm run prints the same notice for the lead.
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
    if (this.closing) return;
    const px = Math.min(MAX_PX, Math.ceil(height / (settings().zoom ?? 1)) + 34);
    const ids = this.ids();
    const live = ids.some((id) => !FINAL.has(this.runs[id]?.status));
    if (live) this.shrunk = false;
    let grow;
    let shrink;
    if (this.wanted === null) {
      // This copy's first ask sets the pane's opening size, either way: a new split starts at half the tab
      // (measured; swarm-bar's OPEN_PX resize finds no pane yet), a reloaded copy at what it had. It waits
      // for the pane's own height (the content can report first; the pane's report calls this again) and
      // for every run to be read, so it is not sized to "Reading the run…".
      if (this.paneHeight === null || !ids.every((id) => this.runs[id])) return;
      grow = px >= this.paneHeight + MIN_STEP;
      shrink = px <= this.paneHeight - MIN_STEP;
    } else {
      grow = px >= this.wanted + MIN_STEP;
      shrink = px <= this.wanted - MIN_STEP && !live && !this.shrunk;
    }
    // The latest height wins; content back within what the pane has cancels an ask still waiting.
    this.pending = grow || shrink ? px : null;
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
    if (this.closing || this.pending === null || !pane) return;
    const px = this.pending;
    if (this.wanted !== null && px < this.wanted) this.shrunk = true;
    this.wanted = px;
    this.pending = null;
    this.resizedAt = Date.now();
    run("layout.resize", { id: pane, px });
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

  tier(t, a, w, s) {
    const text = tierText(a, s);
    if (text === null) return div().w(w).flex_none();
    return div().w(w).flex_none().truncate().text_color(text.startsWith("⚑") ? t.working : a.tier ? t.muted : t.dim).child(text);
  }

  // Five rounded bars rising from 36% to 100% of the height, drawn as the panel's own elements so they
  // stay sharp, in a column of their own. Hover gives the word. An effort swarm has no bars for shows as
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
  // ("claude:fitimb@gmail.com", Fitz 2026-11-09), "native" for the vendor's own login, blank before it starts and on the pool.
  account(t, a, w, s) {
    const text = accountText(a, s);
    return div().id(`acct-${a.index}`).w(w).flex_none().truncate()
      .text_color((a.moves ?? []).length ? t.working : a.account ? t.muted : t.dim)
      .when(Boolean(a.account), (el) => el.tooltip(a.account))
      .child(text);
  }

  // A helper's row (D51) sits under its agent's: `under` is whether that agent is the last in its phase, so its
  // trunk shows or not. Its own branch and mark share the label's column, which keeps every other column in line.
  agentRow(t, id, s, a, last, showTier, { helpers = [], under = null } = {}) {
    const nested = under !== null;
    const col = columns(s, this.fontPx);
    const labelW = col.label;
    const live = LIVE_ROW.has(a.state) && a.terminal && !FINAL.has(s.status);
    const blocked = a.state === "blocked";
    const flag = specsOf(s).flags[a.label];
    const why = [];
    if (blocked) why.push({ color: t.blocked, text: `${a.blockedKind ?? "waiting"}: ${a.statusMsg || "see its terminal"}. It waits for you; nothing times it out.` });
    for (const m of a.moves ?? []) why.push({ color: t.working, text: `⇄ moved from ${m.from} to ${m.to}: ${m.reason}` });
    if (flag) why.push({ color: t.working, text: `⚑ ${flag.message.slice(a.label.length + 2)}` });
    if (a.state === "failed" && a.error) why.push({ color: t.ansi1, text: a.error });
    // swarm waits 30 s for an error to clear; Retry starts the agent again now. A failed agent has
    // already given the script null, so `swarm retry` refuses it and it gets no button.
    if (a.state === "error") why.push({ color: t.working, text: `error: ${a.statusMsg || "waiting up to 30 s for it to clear"}` });
    // A text result shows its first line; a value (a schema object) shows nothing: raw JSON told nobody anything.
    const message = blocked ? "" : ENDED_ROW.has(a.state) ? (a.resultKind === "text" ? (a.resultPreview ?? "").split("\n")[0] : "") : a.state === "failed" ? "" : a.statusMsg;
    const word = stateWord(a);
    const trunk = last ? "   " : "│  ";
    // The agent's trunk in the same glyphs as "├─", so the column is as wide.
    const outer = () => h_flex().flex_none().child(div().text_color(under ? CLEAR : t.border).child("│")).child(div().text_color(CLEAR).child("─"));
    // Helpers fold until clicked, but one that needs a person (blocked, in error, failed) opens them without a
    // click, unless someone folded them by hand: its asker's row reads as working while it waits.
    const waiting = [
      { n: helpers.filter((h) => h.state === "blocked").length, word: "needs you", color: t.blocked },
      { n: helpers.filter((h) => h.state === "error").length, word: "error", color: t.working },
      { n: helpers.filter((h) => h.state === "failed").length, word: "failed", color: t.ansi1 },
    ].filter((w) => w.n > 0);
    const hand = this.helpersOpen[id]?.[a.index];
    const shown = hand ?? waiting.length > 0;
    // The run's clock stops with the run: a row the engine never ended (it died) takes the run's end, not now.
    const until = a.endedAt ?? (FINAL.has(s.status) ? s.endedAt : null) ?? Date.now();
    const line = h_flex()
      .id(`row-${id}-${a.index}`)
      .h(21 * this.k)
      .px(10)
      .gap(10)
      .items_center()
      .when(blocked, (el) => el.bg(t.blocked + "1f"))
      .when(Boolean(live), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
      .child(nested ? outer() : div().flex_none().text_color(t.border).child(last ? "└─" : "├─"))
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
        .child(word))
      .child(this.runner(t, a, col.model))
      // The word sits closer to its bars than the row's 10 px gap (Fitz, 2026-11-09).
      .child(h_flex().flex_none().gap(5).items_center().child(this.effort(t, a)).child(this.effortWord(t, a, col.effortWord)))
      .child(this.account(t, a, col.account, s))
      .when(showTier, (el) => el.child(this.tier(t, a, col.tier, s)))
      // Its own tokens and time, a helper's not included, in columns of their own (D51). Blank until known.
      .child(div().w(col.tokens).flex_none().truncate().text_color(t.dim).child(tokenText(a.tokens)))
      .child(div().w(col.time).flex_none().truncate().text_color(t.dim).child(a.startedAt ? ago(until - (a.firstStartedAt ?? a.startedAt)) : ""))
      // Its helpers fold behind a count with the phases' chevron. Folded, the count says what waits on a person.
      .when(helpers.length > 0, (el) => el.child(h_flex().id(`helpers-${id}-${a.index}`).flex_none().gap(4).items_center().cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation();
          // A click back to what they would show by themselves leaves them to do so again.
          const open = { ...this.helpersOpen[id] };
          if (!shown === waiting.length > 0) delete open[a.index];
          else open[a.index] = !shown;
          this.helpersOpen[id] = open;
          this.redraw();
        })
        .child(div().flex_none().text_color(t.dim).child(`+${helpers.length} helper${helpers.length === 1 ? "" : "s"}`))
        .children(shown ? [] : waiting.flatMap((w) => [div().flex_none().text_color(t.dim).child("·"), div().flex_none().text_color(w.color).child(`${w.n} ${w.word}`)]))
        .child(svg(`mods/workspace-chrome/chevron-${shown ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(message ?? ""))
      .when(Boolean(live), (el) => el.child(div().flex_none().text_size(11 * this.k).text_color(blocked ? t.blocked : t.dim).child(`${a.terminal} ▸`)));
    const extra = why.map((w, i) =>
      h_flex()
        .h(19 * this.k)
        .px(10)
        .gap(10)
        .items_center()
        .when(blocked, (el) => el.bg(t.blocked + "1f"))
        .child(nested ? outer() : div().flex_none().text_color(t.border).child(trunk))
        .child(h_flex().flex_1().min_w(0).gap(MARK_GAP).items_center()
          .when(nested, (el) => el.child(div().flex_none().text_color(t.border).child(trunk)))
          .child(div().w(MARK_W).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_color(w.color).child(w.text)))
        .when(i === 0 && blocked, (el) =>
          el.child(this.button(t, `answer-${id}-${a.index}`, `Answer in ${a.terminal} ▸`, t.blocked, () => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
            .child(this.button(t, `skip-${id}-${a.index}`, "Skip", null, (cx) => this.swarm(id, ["skip", bare(id), String(a.index)], null, cx))))
        .when(i === why.length - 1 && a.state === "error" && !FINAL.has(s.status), (el) =>
          el.child(this.button(t, `retry-${id}-${a.index}`, "Retry", null, (cx) => this.swarm(id, ["retry", bare(id), String(a.index)], null, cx)))),
    );
    const below = shown ? helpers.flatMap((h, i) => this.agentRow(t, id, s, h, i === helpers.length - 1, showTier, { under: last })) : [];
    return [line, ...extra, ...below];
  }

  // A phase is open while any of its agents can still move, and folds to its summary row once all have
  // settled, unless someone opened or closed it by hand. A phase with a failed agent stays open, so its
  // error shows without a click; its summary row says so as well.
  phaseIsOpen(id, title, rows) {
    const hand = this.phaseOpen[id]?.[title];
    if (hand !== undefined) return hand;
    return rows.some((a) => !SETTLED_ROW.has(a.state) || a.state === "failed");
  }

  tree(t, id, s) {
    const { groups, byIndex, showTier } = specsOf(s);
    const out = [];
    for (const { title, rows } of groups) {
      const phase = s.phases.find((p) => p.title === title);
      const done = rows.filter((a) => ENDED_ROW.has(a.state)).length;
      const failed = rows.filter((a) => a.state === "failed").length;
      // A stopped or failed run leaves phases the engine calls done with agents that never finished.
      const unfinished = FINAL.has(s.status) && rows.some((a) => !ENDED_ROW.has(a.state));
      const state = unfinished ? "cut" : phase?.state ?? (rows.some((a) => LIVE_ROW.has(a.state)) ? "running" : "done");
      const open = rows.length > 0 && this.phaseIsOpen(id, title, rows);
      out.push(
        h_flex()
          .id(`phase-${id}-${title}`)
          .h(21 * this.k)
          .px(10)
          .gap(8)
          .items_center()
          .when(rows.length > 0, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => {
            this.phaseOpen[id] = { ...this.phaseOpen[id], [title]: !open };
            this.redraw();
          }))
          .child(h_flex().flex_none().gap(MARK_GAP).items_center()
            .child(div().w(MARK_W).flex_none().flex().justify_center().items_center().text_color(state === "done" ? t.done : state === "running" ? t.working : t.dim)
              // The running phase's ▸ at the marks' size, so it reads beside them (Fitz, 2026-11-09).
              .child(state === "done" ? this.tick() : state === "running" ? svg("mods/swarm/caret.svg").size(10).flex_none().text_color(t.working) : state === "cut" ? "■" : "○"))
            .child(div().flex_none().font_semibold().text_color(state === "pending" ? t.dim : t.foreground).child(title || "(no phase)")))
          .when(rows.length > 0, (el) => el.child(div().flex_none().text_color(t.dim).child(`${done}/${rows.length}`)))
          .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.dim).child("·")).child(div().flex_none().text_color(t.ansi1).child(`${failed} failed`)))
          .when(rows.length > 0, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))),
      );
      // Each row as its Row last drew it; one redraw() has not made a Row for yet is drawn in place.
      if (open) {
        for (const a of rows) {
          const spec = byIndex.get(a.index);
          out.push(this.rows[id]?.[a.index] ?? v_flex().children(this.agentRow(t, id, s, a, spec.last, showTier, { helpers: spec.helpers })));
        }
      }
    }
    return out;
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
      .when(!final && !busy, (el) => el.child(this.button(t, `stop-${id}`, "■ Stop", ROYAL_RED, (cx) => this.swarm(id, ["stop", bare(id)], "stopping", cx))))
      // A failed run resumes as a stopped one does: from its cached agents, with the failed ones run again.
      .when((s.status === "killed" || s.status === "failed") && !busy, (el) => el.child(this.button(t, `resume-${id}`, "▶ Resume", t.foreground, (cx) => this.swarm(id, ["resume", bare(id)], "resuming", cx))))
      .when(final, (el) => el.child(this.button(t, `agents-${id}`, agentsShown ? "Agents ▾" : "Agents ▸", null, () => { this.toggleAgents(id); this.redraw(); })))
      // The person's request typed into the lead again, /swarm or $swarm as the lead's CLI takes it, for the lead
      // to write and run a fresh workflow (Fitz, 2026-11-09). `swarm rerun` refuses a lead back at a shell.
      .when(final && !busy && Boolean(s.request) && Boolean(s.lead), (el) => el.child(this.button(t, `rerun-${id}`, "Re-run", null, (cx) => this.swarm(id, ["rerun", bare(id)], "re-running", cx))))
      .when(final, (el) => el.child(this.button(t, `dismiss-${id}`, "Dismiss", null, () => this.dismiss(id))));
  }

  // The run's outcome for a person (the card Fitz picked, 2026-11-06): one dim status line swarm builds,
  // with JSON ▸ (the full result) at its right end to save a line (Fitz, 2026-11-09; the same day he renamed
  // it from View result), then plain prose (the lead's
  // summary, else the script's report(), else swarm's own sentences). No heading, no labels, no accent
  // rail: a soft surface and spacing.
  result(t, id, s) {
    const r = this.results[id];
    const open = Boolean(this.viewing[id]);
    const card = v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(8)
      .gap(4)
      .rounded(6)
      .bg(t.surface)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).text_color(t.dim).child(this.statusLine(s, r)))
        .when(r?.value !== null && r?.value !== undefined, (el) => el.child(this.button(t, `view-${id}`, open ? "JSON ▾" : "JSON ▸", null, () => { this.viewing[id] = !open; this.redraw(); }))))
      .children(this.prose(id, s, r).map((text) => div().text_color(t.foreground).child(text)));
    if (!open || r?.value === null || r?.value === undefined) return card;
    const full = (typeof r.value === "string" ? r.value : JSON.stringify(r.value, null, 2)) ?? "null";
    const all = full.split("\n");
    const shown = all.slice(0, FULL_LINES);
    return card.child(v_flex().mt(2).pt(6).border_t(1).border_color(t.border)
      .children(shown.map((l) => div().text_color(t.muted).child(l || " ")))
      .when(all.length > shown.length, (el) => el.child(div().text_color(t.dim).child(`… ${all.length - shown.length} more lines: swarm result ${bare(id)}`)))
      .when(Boolean(r.cut), (el) => el.child(div().text_color(t.dim).child(`Shortened to fit here; swarm result ${bare(id)} has all of it.`))));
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
      return [[s.error === ENGINE_LOST ? "This run stopped because its engine was lost, not because anyone stopped it." : "This run was stopped.", ...failures, `Resume picks up from here (swarm resume ${bare(id)}).${kept}`].join(" ")];
    }
    // The error's first line, without a stack or the "Error:" a thrown error starts with.
    const why = (r.error ?? s.error ?? "no reason was recorded").split("\n")[0].replace(/^\w*Error: /, "").replace(/[.\s]+$/, "");
    if (s.status === "failed") return [[`The run failed: ${why}.`, ...failures, `Resume runs it again from here: finished agents are kept and failed ones start again (swarm resume ${bare(id)}).`].join(" ")];
    if (r.report) return [[r.report, ...failures].join(" ")];
    const parts = excerpts(r.value);
    return failures.length ? [...parts, failures.join(" ")] : parts;
  }

  notice(t, s) {
    return v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(6)
      .rounded(6)
      .bg(t.surface)
      .children(s.notice.split("\n").map((l, i) => div().text_color(i === 0 ? t.foreground : t.muted).child(l)));
  }

  // A run below its header: the launch notice (Diagnostics shows it, even while the run is folded), then, while the
  // run is open, the agents (right under the header, so opening them shows them at once) and the outcome.
  // A finished run's agents fold behind Agents ▸/▾; its outcome stays. A folded run with its notice closed
  // has nothing below its header (null), so it costs only its header.
  body(t, id, s) {
    const final = FINAL.has(s.status);
    const open = this.runOpen(id);
    const notice = Boolean(s.notice) && this.noticeShown(id);
    if (!open && !notice) return null;
    const lastLog = s.logs.at(-1);
    return v_flex()
      .when(notice, (el) => el.child(this.notice(t, s)))
      .when(open && !(final && this.agentsFolded(id)), (el) => el.child(v_flex().py(4).children(this.tree(t, id, s))))
      .when(open && final, (el) => el.child(this.result(t, id, s)))
      .when(open && Boolean(lastLog) && !final, (el) => el.child(h_flex().h(20 * this.k).px(10).gap(MARK_GAP).items_center().text_color(t.dim)
        .child(div().w(MARK_W).flex_none().child("»")).child(div().flex_1().min_w(0).truncate().child(lastLog.message))));
  }

  // Everything a run's rows ask of the host, read once for a render or a tick of the timer (see ids()): the tab's
  // runs (all) and those read so far (order), the screen for place(), the theme and the text size. A Card's render
  // and redraw() use these as last read.
  read() {
    this.all = this.ids();
    this.order = this.all.filter((id) => this.runs[id]);
    this.newest = this.order[0];
    this.screen = { panes: panes(), spaces: spaces() };
    this.t = theme();
    this.themeKey = JSON.stringify(this.t);
    this.fontPx = settings().font_size ?? DESIGN_PX;
    this.k = this.fontPx / DESIGN_PX;
  }

  // Everything a Card shows, as values compared with ===: the run as last read and its result, a command's word,
  // what was opened or folded by hand (each replaced, never changed in place, when it changes), who started it
  // and where its lead is now, the theme and the text size. Its clock is not here: see ticking().
  look(id) {
    const s = this.runs[id];
    return [s, this.results[id], this.busy[id], this.opened[id], this.folded[id], this.phaseOpen[id], this.helpersOpen[id],
      this.viewing[id], this.noticeOpen[id], this.reg[id]?.by, s.lead && this.place(id, s.lead, this.screen), this.themeKey, this.k];
  }

  // In place of cx.notify(), after anything a run shows may have changed (D61): each Card whose look() differs
  // from the one it last drew is drawn again, and the panel when what it draws itself changed: the order of the runs,
  // or the top run's look (panelLook()). A live run's clock moves once a second, on the timer (clock): then every
  // ticking Card, and the panel when the top run ticks. A look at one live run used to draw every live run and the
  // panel again, which with portal-v2's 145 runs and 7 live ones built about 60,000 elements a second (measured,
  // 2026-11-10); now it draws that run's Card. panel: draw the panel whatever changed (a command). fetch() makes a
  // run's Card when it first reads the run; the top run's goes unused while it is the top one (the panel draws that
  // run, so its header stays put), and a dismissed run keeps its Card, unmounted, for a resume to bring back.
  redraw({ clock = false, panel = false } = {}) {
    this.redrawRows(clock);
    for (const [id, card] of Object.entries(this.cards)) {
      const was = this.drawn[id];
      if ((clock && ticking(this.runs[id])) || !was || this.look(id).some((v, i) => v !== was[i])) this.cx.notify(card);
    }
    const look = this.panelLook();
    const was = this.panelDrawn;
    const top = look[0].split(" ")[0];
    if (panel || !was || (clock && top && ticking(this.runs[top])) || look.length !== was.length || look.some((v, i) => v !== was[i])) this.cx.notify();
  }

  // Everything a Row shows, as values compared with ===: the agent, its helpers and place and flags (specsOf()), its
  // helpers shown or folded by hand, the run's columns, end and route, the theme and the text size.
  rowLook(id, s, spec) {
    const col = columns(s, this.fontPx);
    col.key ??= JSON.stringify(col);
    return [spec.key, this.helpersOpen[id]?.[spec.a.index], col.key, s.status, s.endedAt, s.accountSource, specsOf(s).showTier, this.themeKey, this.k];
  }

  // An agent's row, as its Row draws it. An agent gone from the run (a resume that trimmed it) draws nothing.
  row(id, index) {
    const s = this.runs[id];
    const spec = s && specsOf(s).byIndex.get(index);
    this.rowDrawn[id] ??= {};
    if (!spec) {
      this.rowDrawn[id][index] = null;
      return div();
    }
    this.rowDrawn[id][index] = this.rowLook(id, s, spec);
    return v_flex().children(this.agentRow(this.t, id, s, spec.a, spec.last, specsOf(s).showTier, { helpers: spec.helpers }));
  }

  // The Rows of each run whose agents show: made for the agents that have none yet (their first mount draws them),
  // and the ones drawn before notified when their look changed, or on the clock when their own clock moves.
  redrawRows(clock) {
    for (const [id, s] of Object.entries(this.runs)) {
      if (!this.runOpen(id) || (FINAL.has(s.status) && this.agentsFolded(id))) continue;
      const views = (this.rows[id] ??= {});
      const drawn = this.rowDrawn[id] ?? {};
      for (const [index, spec] of specsOf(s).byIndex) {
        if (!views[index]) views[index] = this.cx.new(Row, { pane: this, id, index });
        const was = drawn[index];
        if (was === undefined) continue;
        if (was === null || (clock && rowTicking(spec.a, s)) || this.rowLook(id, s, spec).some((v, i) => v !== was[i])) this.cx.notify(views[index]);
      }
    }
  }

  // What the panel draws itself: the runs read so far, in order, and the top run, which it draws in full.
  panelLook() {
    const order = (this.all ?? []).filter((id) => this.runs[id]);
    return [order.join(" "), this.all?.length ?? 0, ...(order.length ? this.look(order[0]) : [])];
  }

  // A run below the top one, as its Card draws it: its header row and what is under it.
  card(id) {
    const t = this.t;
    const s = this.runs[id];
    this.drawn[id] = this.look(id);
    const body = this.body(t, id, s);
    return v_flex().border_b(1).border_color(t.border)
      .child(div().border_b(1).border_color(t.border).child(this.header(t, id, s, this.reg[id], this.screen)))
      .when(Boolean(body), (el) => el.child(body));
  }

  render() {
    this.read();
    this.panelDrawn = this.panelLook();
    const { t, reg, screen, all, order: ids, fontPx } = this;
    // The top run's header stays put above the scrolling area; gpui-kit has no sticky positioning, so a
    // later run's header scrolls with its run.
    const [top, ...rest] = ids;
    const topBody = top && this.body(t, top, this.runs[top]);
    return v_flex()
      .id("swarm-root")
      .size_full()
      .on_size_change((size, cx) => {
        const first = this.paneHeight === null;
        this.paneHeight = Math.ceil(size.height / (settings().zoom ?? 1)) + 34;
        if (first && this.contentHeight !== undefined) this.fit(this.contentHeight, cx);
      })
      .bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(fontPx)
      .text_color(t.foreground)
      .when(Boolean(top), (el) => el.child(div().flex_none().border_b(1).border_color(t.border).child(this.header(t, top, this.runs[top], reg[top], screen))))
      .child(
        v_flex()
          .id("swarm-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .child(
            v_flex()
              .id("swarm-content")
              .flex_none()
              .on_size_change((size, cx) => this.fit(size.height + (top ? HEADER_H * this.k + 1 : 0), cx))
              .when(ids.length === 0, (el) => el.child(div().p(12).text_color(t.dim).child(all.length ? "Reading the run…" : "No workflow runs belong to this tab any more.")))
              .when(Boolean(top), (el) => el.child(v_flex().border_b(1).border_color(t.border).when(Boolean(topBody), (b) => b.child(topBody))))
              .children(rest.map((id) => this.cards[id])),
          ),
      );
  }
}
