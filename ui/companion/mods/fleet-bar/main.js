// fleet in the tab bar: the one copy that watches for workflow runs, whoever started them.
// It watches this computer and every machine with a space in this window; a machine with no
// fleet on it stays quiet. When a run starts it puts the companion pane (mods/fleet) under the
// terminal that ran `fleet run`, in that terminal's tab, gives the keyboard back to wherever it
// was. It posts no notifications (Fitz, 2026-12-14, D159).
// Here it shows "Workflows" to start one. It lists no runs (Fitz, 2026-11-10).
// Keeps shared "fleet.runs": { key: { machine, tab, pane, name, startedAt, launch, by, mounted, mountedAt, closed, seen, dismissed } }.
// A key is the run's id here, and <machine>/<id> for another machine's run, so two machines cannot collide.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, readTextFile, watchFolder, panes, terminals, spaces, focused, run, theme, shared, setShared, layout, settings, nextCommand } from "herdr";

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

// An empty Fleet registry still counts as migrated: deleted rows must stay deleted.
// The old key is dropped once fleet.runs holds its rows: left, it was 438 KB of herdr-app's shared state, which the app
// writes and reads on its UI thread (2026-12-14). Every Companion mod reads fleet.runs only, the swarm alias included.
let legacyDropped = false;
function readRuns() {
  const runs = shared("fleet.runs");
  if (runs != null) {
    if (!legacyDropped) {
      legacyDropped = true;
      if (shared("swarm.runs") != null) setShared("swarm.runs", null);
    }
    return runs;
  }
  const legacy = shared("swarm.runs") ?? {};
  setShared("fleet.runs", legacy);
  setShared("swarm.runs", null);
  legacyDropped = true;
  return legacy;
}

const FINAL = new Set(["completed", "failed", "killed"]);
// A remote folder cannot be watched. Its list is read every 5 s and its live runs' progress at this
// pace; a machine that has no fleet is asked again only at the slower one.
const REMOTE_PROGRESS_MS = 2000;
const LOCAL_RETRY_MS = 5000;
const REMOTE_RETRY_MS = 30000;

// A look at fleet that has not answered by then is given up, so one call that never returns cannot stop
// every later look (on 2026-11-18 one did, and no run got a pane until the app reloaded the mod).
const LOOK_MS = 90000;

// No notices for workflows (Fitz, 2026-12-14, D159): "i dont want to see damn workflow notifications in herdr-app". A run's
// pane still opens in its tab.

const runKey = (machine, id) => (machine ? `${machine}/${id}` : id);
// The state file's terminal ids are local to the machine that wrote it.
const qualified = (machine, address) => (machine && address && !address.includes("/") ? `${machine}/${address}` : address);

// null when the program is not there, the machine cannot be reached, or the answer is not JSON. refused, when given, is
// called when fleet answered that it does not know an option.
// Settles with work, or rejects once ms pass with no answer.
function bounded(cx, work, ms, what) {
  return Promise.race([work, cx.sleep(ms).then(() => { throw new Error(`${what}: no answer in ${ms / 1000} s`); })]);
}

async function fleetJson(machine, args, refused = null) {
  try {
    const r = await execFound("fleet", args, { on: machine });
    if (r.code !== 0 && /unknown option/i.test(r.stderr ?? "")) refused?.();
    return r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {
    return null;
  }
}

// The pane a run belongs under: the lead's own pane, else the nearest ancestor terminal
// with one (a lead started by another agent with `hc run` has no pane of its own).
function homePane(lead) {
  const all = terminals();
  for (let at = lead, hops = 0; at && hops < 8; hops++) {
    const pane = panes().find((p) => p.terminal === at);
    if (pane) return pane;
    at = all.find((x) => x.address === at)?.parent;
  }
  return null;
}

function findNode(node, match) {
  if (!node) return null;
  if (match(node)) return node;
  for (const c of node.children ?? []) {
    const found = findNode(c, match);
    if (found) return found;
  }
  return null;
}

// Match the mounted bar slot under either name while a shared layout still mounts swarm-bar.
function barSlot() {
  const tree = layout();
  return findNode(tree, (n) => n.id === "fleet-bar")
    ?? findNode(tree, (n) => n.content?.mod === "fleet-bar")
    ?? findNode(tree, (n) => n.id === "swarm-bar")
    ?? findNode(tree, (n) => n.content?.mod === "swarm-bar");
}

export default class FleetBar extends View {
  init(_props, cx) {
    this.sources = new Map();
    this.width = null;
    cx.timer.every(5000, (cx) => {
      for (const src of this.here()) this.refresh(src, cx);
    });
    cx.timer.every(REMOTE_PROGRESS_MS, (cx) => {
      for (const src of this.here()) if (src.machine && src.list.some((r) => !FINAL.has(r.status))) this.readStates(src, cx).catch((e) => this.failed("progress", e));
    });
    // "open": the newest run shown here, as a click on its notification would (the notification of a
    // run with no tab here uses it); "start": the start popup; "refresh": look now.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "start") run("mod.open", { name: "fleet-start" });
        if (c === "refresh") await Promise.all(this.here().map((src) => this.refresh(src, cx)));
        const r = c === "open" && this.shownRuns()[0];
        if (r) this.open(r.key);
        cx.notify();
      }
    });
    // This computer's activity folder can be watched, so a run shows at once: one small file per run, touched when its
    // state is written. Never the runs folder: 42,965 folders, over herdr-app's limit of 4,096 (2026-12-14).
    const local = this.source(null);
    cx.spawn(async (cx) => {
      for (;;) {
        // fleet says where its runs are. Until it answers (not installed yet), look again in a while.
        if (!local.root) {
          await this.refresh(local, cx);
          if (!local.root) await cx.sleep(LOCAL_RETRY_MS);
          continue;
        }
        if (!local.activity) {
          await cx.sleep(LOCAL_RETRY_MS); // a fleet with no activity folder: the 5 s timer covers it
          continue;
        }
        try {
          await watchFolder(local.activity);
        } catch {
          await cx.sleep(LOCAL_RETRY_MS); // no activity folder yet: the 5 s timer covers it
          continue;
        }
        await cx.sleep(300);
        await this.refresh(local, cx);
      }
    });
  }

  source(machine) {
    // before: the runs its first list had. Any other run is new, even one that ended before it was seen.
    // since: the bar looks only at runs written to after it started, and at those it still shows (2026-12-14): the
    // whole list was 2,161 runs, read every 5 s.
    if (!this.sources.has(machine)) this.sources.set(machine, { machine, root: null, activity: null, list: [], before: null, states: {}, retryAt: 0, busy: false, since: Date.now(), noSince: false });
    return this.sources.get(machine);
  }

  // This computer, and every machine that has a space in this window.
  here() {
    return [null, ...new Set(spaces().map((s) => s.machine).filter(Boolean))].map((machine) => this.source(machine));
  }

  // Every run the window knows about, each with its registry key and where it came from.
  runs() {
    return this.here().flatMap((src) => src.list.map((r) => ({ ...r, src, key: runKey(src.machine, r.runId) })));
  }

  async refresh(src, cx) {
    if (src.busy) return;
    src.busy = true;
    try {
      src.step = "start";
      src.stepAt = Date.now();
      await bounded(cx, this.look(src, cx), LOOK_MS, `fleet on ${src.machine ?? "this computer"}`);
    } catch (e) {
      // Which step the look was waiting on when it was given up, and for how long, so the hang's cause shows.
      this.failed("look", e, `waiting on ${src.step} for ${Math.round((Date.now() - (src.stepAt ?? Date.now())) / 1000)} s`);
    } finally {
      src.busy = false;
    }
  }

  // Shared "fleet.bar.error": the last thing that went wrong here, so a bar that shows nothing can be asked why.
  // A repeat keeps its first time and counts up, so a hang that comes back every look shows as one ongoing fault.
  failed(where, e, step = null) {
    const message = String(e?.message ?? e).slice(0, 500);
    const last = shared("fleet.bar.error");
    const again = last?.message === message && last?.where === where;
    setShared("fleet.bar.error", { at: Date.now(), first: again ? last.first ?? last.at : Date.now(), count: again ? (last.count ?? 1) + 1 : 1, where, message, step });
  }

  // Marks where a look is, for failed() above.
  stepTo(src, step) {
    src.step = step;
    src.stepAt = Date.now();
  }

  async look(src, cx) {
    if (!src.root) {
      if (Date.now() < src.retryAt) return;
      src.retryAt = Date.now() + (src.machine ? REMOTE_RETRY_MS : LOCAL_RETRY_MS);
      this.stepTo(src, "fleet paths");
      const paths = await fleetJson(src.machine, ["paths", "--json"]);
      src.root = paths?.runs ?? null;
      src.activity = paths?.activity ?? null;
      if (!src.root) return;
    }
    this.stepTo(src, "fleet ls");
    // Only runs written to since the bar started (a live run holds its lock, so it is always listed). Older rows the
    // bar still shows are kept as they are, unlisted (see reconcile): an oldest-unseen bound listed nearly every run, as
    // about 1,900 rows of finished runs were never seen (2026-12-14).
    // A fleet from before --since says so, and gives the whole list from then on. Any other failure is tried again at the
    // next look: taken for an old fleet, one bad answer made every finished run new, a pane each (2026-12-31).
    let list = src.noSince ? null : await fleetJson(src.machine, ["ls", "--all", "--json", "--since", String(src.since)], () => (src.noSince = true));
    if (src.noSince) list = await fleetJson(src.machine, ["ls", "--all", "--json"]);
    if (!list) return;
    src.list = list;
    src.before ??= new Set(list.map((r) => r.runId));
    await this.readStates(src, cx);
    this.stepTo(src, "placing runs");
    this.reconcile();
  }

  async readStates(src, cx) {
    for (const r of src.list) {
      if (FINAL.has(r.status) && src.states[r.runId]?.status === r.status) continue;
      this.stepTo(src, `reading ${r.runId}'s state`);
      const text = await readTextFile(`${src.root}/${r.runId}/state.json`, { on: src.machine }).catch(() => null);
      try {
        if (text) src.states[r.runId] = JSON.parse(text);
        // A finished run with no state file is not read again on every look.
        else if (FINAL.has(r.status)) src.states[r.runId] = { status: r.status };
      } catch {
        // Caught mid-write: the next look reads it again.
      }
    }
    cx.notify();
  }

  reconcile() {
    const old = readRuns();
    const reg = {};
    const f = focused();
    const tabs = new Set(spaces().flatMap((s) => s.tabs.map((x) => x.id)));
    const listed = new Set(this.here().filter((src) => src.before !== null).map((src) => src.machine));
    let changed = false;
    // The tabs given a pane in this pass: panes() does not list it before the pass ends.
    this.split = new Set();
    // Preserve rows for machines whose run list has not arrived, including during cutover.
    for (const [key, e] of Object.entries(old)) if (!listed.has(e.machine ?? null)) reg[key] = e;
    const runs = this.runs();
    for (const r of runs) {
      try {
        changed = this.reconcileRun(r, old, reg, f, tabs) || changed;
      } catch (err) {
        // One run that cannot be placed keeps its entry as it was and does not hold up the others.
        if (old[r.key]) reg[r.key] = old[r.key];
        this.failed(`run ${r.key}`, err);
      }
    }
    // A run finished before the bar started is not listed (look's --since): its row stays as it was until the person
    // sees it in its tab or dismisses it; a row already seen or dismissed, or whose tab is gone, goes (2026-12-14).
    const listedKeys = new Set(runs.map((r) => r.key));
    const panels = new Set(panes().filter((p) => p.mod === "fleet" || p.mod === "swarm").map((p) => p.tab));
    for (const [key, e] of Object.entries(old)) {
      if (key in reg || listedKeys.has(key) || !listed.has(e.machine ?? null) || e.dismissed || e.seen || !e.tab || !tabs.has(e.tab)) continue;
      if (f?.tab === e.tab && panels.has(e.tab)) {
        reg[key] = { ...e, seen: true };
        changed = true;
      } else reg[key] = e;
    }
    if (changed || Object.keys(old).length !== Object.keys(reg).length) setShared("fleet.runs", reg);
    this.tidy(reg);
  }

  // One Fleet pane in a tab, and none once the tab has no run left to show (2026-12-31). Only in this computer's
  // own tabs: another machine's window has its own list of runs, and closes its own.
  tidy(reg) {
    if (this.source(null).before === null) return;
    const shown = new Set(Object.values(reg).filter((e) => !e.dismissed).map((e) => e.tab));
    const kept = new Set();
    for (const p of panes()) {
      if ((p.mod !== "fleet" && p.mod !== "swarm") || p.tab.includes("/")) continue;
      if (shown.has(p.tab) && !kept.has(p.tab)) kept.add(p.tab);
      else run("pane.close", { pane: p.pane });
    }
  }

  // One run's entry in the registry: made, moved to a resume, mounted, or marked closed or seen. True when it changed.
  reconcileRun(r, old, reg, f, tabs) {
    let changed = false;
    let e = old[r.key] ? { ...old[r.key] } : null;
    const st = r.src.states[r.runId];
    if (!e) {
      // History, or not started yet. A new run that ended between two looks is shown all the same.
      // A run that ended before the bar started is history too: tidying its worktree writes to it, which lists it again.
      if (FINAL.has(r.status) ? r.src.before.has(r.runId) || (r.endedAt ?? st?.endedAt) < r.src.since : r.status !== "running" || !st) return false;
      const home = homePane(qualified(r.src.machine, st?.lead));
      e = { machine: r.src.machine, tab: home?.tab ?? null, pane: home?.pane ?? null, name: r.name, startedAt: r.startedAt, launch: r.startedAt, by: st?.lead ? "lead" : "unknown" };
      changed = true;
    } else if (r.startedAt != null && e.launch !== r.startedAt) {
      // launch: the engine's startedAt this entry was made for. A resume keeps the run's id, so it is the
      // same key with a later launch: shown, mounted and announced again, even when it was dismissed, closed
      // or seen. An entry with no launch yet (made by fleet-start, or before this field) takes the first one.
      if (e.launch != null) {
        const home = (!e.tab || !tabs.has(e.tab)) && homePane(qualified(r.src.machine, st?.lead));
        if (home) Object.assign(e, { tab: home.tab, pane: home.pane });
        Object.assign(e, { startedAt: r.startedAt, dismissed: false, closed: false, seen: false, mounted: false });
      }
      e.launch = r.startedAt;
      changed = true;
    }
    if (e.tab && !tabs.has(e.tab)) Object.assign(e, { tab: null, pane: null, mounted: false });
    const panel = e.tab && (this.split?.has(e.tab) || panes().some((p) => (p.mod === "fleet" || p.mod === "swarm") && p.tab === e.tab));
    if (e.tab && !e.mounted && !e.closed) {
      if (!panel) this.mount(e, f);
      Object.assign(e, { mounted: true, mountedAt: Date.now() });
      changed = true;
    } else if (e.mounted && !panel && Date.now() - (e.mountedAt ?? 0) > 3000) {
      Object.assign(e, { mounted: false, closed: true }); // the person closed it: stay closed
      changed = true;
    }
    if (FINAL.has(r.status) && !e.seen && f?.tab === e.tab && panel) {
      e.seen = true;
      changed = true;
    }
    reg[r.key] = e;
    return changed;
  }

  // Split under the run's home pane, then put the keyboard back. pane.split focuses the new
  // pane, so the home pane gets its tab's focus again (what that tab shows when the person
  // goes there) and then the pane the person is in gets the keyboard.
  mount(e, f) {
    const pane = panes().find((p) => p.pane === e.pane && p.tab === e.tab) ?? panes().find((p) => p.tab === e.tab && p.terminal);
    if (!pane) return;
    // The tab's id without its machine: props are stored as given, and that machine's own window knows it so.
    this.split?.add(e.tab);
    run("pane.split", { direction: "down", pane: pane.pane, mod: "fleet", props: { tab: e.tab.slice(e.tab.indexOf("/") + 1) } });
    // A split starts at half the height, with a weight, and the companion's fit moves its border from there. Never px
    // here: a pane in px moves both neighbours when a divider beside it is dragged (see ASK_MS in fleet/main.js).
    const added = panes().find((p) => (p.mod === "fleet" || p.mod === "swarm") && p.tab === e.tab);
    if (added) setShared("fleet.panes", { ...(shared("fleet.panes") ?? {}), [added.pane]: { weighted: true } });
    run("pane.focus", { pane: pane.pane });
    if (f?.pane) run("pane.focus", { pane: f.pane });
    else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
  }



  // Opening a run: go to the run's tab, bringing its pane back if it was closed. A run
  // with no home here (started outside Herdr, or its tab is gone) gets one in this tab.
  open(key) {
    const reg = { ...readRuns() };
    const f = focused();
    const e = { ...reg[key] };
    if (!e.tab) Object.assign(e, { tab: f?.tab, pane: f?.pane });
    if (e.tab) run("tab.select", { id: e.tab });
    reg[key] = { ...e, closed: false, mounted: false };
    setShared("fleet.runs", reg);
    this.reconcile();
  }

  fit(width) {
    const px = Math.ceil(width / (settings().zoom ?? 1)) + 10;
    const id = barSlot()?.id;
    if (this.width === px || !id) return;
    this.width = px;
    run("layout.resize", { id, px });
  }

  // Live runs, and ended ones until the person has looked at them in their tab; newest first.
  shownRuns() {
    const reg = readRuns();
    return this.runs().filter((r) => reg[r.key] && !reg[r.key].dismissed && (!FINAL.has(r.status) || !reg[r.key].seen)).sort((a, b) => b.startedAt - a.startedAt);
  }

  render(cx) {
    const t = theme();
    // No run pills: Fitz did not want the runs listed here (2026-11-10). The bar keeps its other work.
    return h_flex()
      .id("fleet-bar")
      .size_full()
      .justify_end()
      .items_center()
      .overflow_hidden()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .id("fleet-bar-content")
          .flex_none()
          .gap(4)
          .pr(8)
          .items_center()
          .on_size_change((size) => this.fit(size.width))
          .child(
            h_flex()
              .id("fleet-start")
              .h(26)
              .px(8)
              .gap(6)
              .flex_none()
              .items_center()
              .rounded(6)
              .text_size(12)
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click(() => run("mod.open", { name: "fleet-start" }))
              .child(div().text_size(10).child("▶"))
              .child("Workflows"),
          ),
      );
  }
}
