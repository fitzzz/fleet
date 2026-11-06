// swarm in the tab bar: the one copy that watches for workflow runs, whoever started them.
// When a run starts it puts the companion pane (mods/swarm) under the terminal that ran
// `swarm run`, in that terminal's tab, gives the keyboard back to wherever it was, and,
// when the person is looking at another tab, posts a notification that goes there.
// Here it shows each live run as a pill (click: go to its tab) and "Workflows" to start one.
// Keeps shared "swarm.runs": { runId: { tab, pane, name, startedAt, by, mounted, mountedAt, closed, seen } }.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, readTextFile, watchFolder, panes, terminals, spaces, focused, run, theme, shared, setShared, notify, layout, settings, nextCommand } from "herdr";

const FINAL = new Set(["completed", "failed", "killed"]);
// What a new run's pane needs at first: its header, the launch notice and a few rows.
const OPEN_PX = 220;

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

function hasNode(node, id) {
  return node?.id === id || (node?.children ?? []).some((c) => hasNode(c, id));
}

export default class SwarmBar extends View {
  init(_props, cx) {
    this.list = [];
    this.states = {};
    this.root = null;
    this.width = null;
    cx.timer.every(5000, (cx) => this.refresh(cx));
    // "open": the newest run shown here, as a pill click would (the notification of a
    // run with no tab here uses it); "start": the start popup; "refresh": look now.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "start") run("mod.open", { name: "swarm-start" });
        if (c === "refresh") await this.refresh(cx);
        const r = c === "open" && this.shownRuns()[0];
        if (r) this.open(r.runId);
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        // swarm says where its runs are. Until it answers (not installed yet), look again in 5 s.
        if (!this.root) {
          const r = await exec("swarm", ["paths", "--json"]).catch(() => null);
          if (r?.code !== 0) {
            await cx.sleep(5000);
            continue;
          }
          this.root = JSON.parse(r.stdout).runs;
          await this.refresh(cx);
        }
        let paths = [];
        try {
          paths = await watchFolder(this.root);
        } catch {
          await cx.sleep(5000); // no runs folder yet: the 5 s timer covers it
          continue;
        }
        await cx.sleep(300);
        // A new run folder, a result or a lost lock needs `swarm ls`; progress needs only state.json.
        const known = new Set(this.list.map((r) => r.runId));
        const big = paths.some((p) => p === this.root || !known.has(p.slice(this.root.length + 1).split("/")[0]) || /\/(result\.json|lock|run\.json)$/.test(p));
        if (big) await this.refresh(cx);
        else await this.readStates(cx);
      }
    });
  }

  async refresh(cx) {
    if (!this.root) return;
    const r = await exec("swarm", ["ls", "--all", "--json"]).catch(() => null);
    if (r?.code !== 0) return;
    this.list = JSON.parse(r.stdout);
    await this.readStates(cx);
    this.reconcile();
  }

  async readStates(cx) {
    for (const run of this.list) {
      if (FINAL.has(run.status) && this.states[run.runId]?.status === run.status) continue;
      const text = await readTextFile(`${this.root}/${run.runId}/state.json`).catch(() => null);
      if (text) this.states[run.runId] = JSON.parse(text);
    }
    cx.notify();
  }

  reconcile() {
    const old = shared("swarm.runs") ?? {};
    const reg = {};
    const f = focused();
    const tabs = new Set(spaces().flatMap((s) => s.tabs.map((x) => x.id)));
    let changed = false;
    for (const r of this.list) {
      let e = old[r.runId] ? { ...old[r.runId] } : null;
      if (!e) {
        const st = this.states[r.runId];
        if (r.status !== "running" || !st) continue; // history, or not started yet
        const home = homePane(st?.lead);
        e = { tab: home?.tab ?? null, pane: home?.pane ?? null, name: r.name, startedAt: r.startedAt, by: st?.lead ? "lead" : "unknown" };
        this.announce(r, e, st, f);
        changed = true;
      }
      if (e.tab && !tabs.has(e.tab)) Object.assign(e, { tab: null, pane: null, mounted: false });
      const panel = e.tab && panes().some((p) => p.mod === "swarm" && p.tab === e.tab);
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
      reg[r.runId] = e;
    }
    if (changed || Object.keys(old).length !== Object.keys(reg).length) setShared("swarm.runs", reg);
  }

  // Split under the run's home pane, then put the keyboard back. pane.split focuses the new
  // pane, so the home pane gets its tab's focus again (what that tab shows when the person
  // goes there) and then the pane the person is in gets the keyboard.
  mount(e, f) {
    const pane = panes().find((p) => p.pane === e.pane && p.tab === e.tab) ?? panes().find((p) => p.tab === e.tab && p.terminal);
    if (!pane) return;
    run("pane.split", { direction: "down", pane: pane.pane, mod: "swarm", props: { tab: e.tab } });
    // A split starts at half the height. Size it before the next frame, so it opens near its own
    // size and the companion's fit only nudges it.
    const added = panes().find((p) => p.mod === "swarm" && p.tab === e.tab);
    if (added) run("layout.resize", { id: added.pane, px: OPEN_PX });
    run("pane.focus", { pane: pane.pane });
    if (f?.pane) run("pane.focus", { pane: f.pane });
    else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
  }

  announce(r, e, st, f) {
    if (e.tab && f?.tab === e.tab) return; // the pane appears right there, notice and all
    const space = spaces().find((s) => s.tabs.some((x) => x.id === e.tab));
    const where = space ? `${space.name} › ${space.tabs.find((x) => x.id === e.tab).name}` : "no tab here";
    notify({
      title: `Workflow started: ${r.name}`,
      body: `${st?.lead ? `${st.lead} started it` : "Started outside Herdr"} in ${where}. Click to see it and stop it.`,
      level: "info",
      timeout: 15000,
      action: e.tab ? { name: "tab.select", args: { id: e.tab } } : { name: "swarm-bar.open", args: {} },
    });
  }

  // A pill's click: go to the run's tab, bringing its pane back if it was closed. A run
  // with no home here (started outside Herdr, or its tab is gone) gets one in this tab.
  open(runId) {
    const reg = { ...(shared("swarm.runs") ?? {}) };
    const f = focused();
    const e = { ...reg[runId] };
    if (!e.tab) Object.assign(e, { tab: f?.tab, pane: f?.pane });
    if (e.tab) run("tab.select", { id: e.tab });
    reg[runId] = { ...e, closed: false, mounted: false };
    setShared("swarm.runs", reg);
    this.reconcile();
  }

  fit(width) {
    const px = Math.ceil(width / (settings().zoom ?? 1)) + 10;
    if (this.width === px || !hasNode(layout(), "swarm-bar")) return;
    this.width = px;
    run("layout.resize", { id: "swarm-bar", px });
  }

  pill(t, r, e) {
    const st = this.states[r.runId];
    const c = st?.counts ?? {};
    const total = st?.agents?.length ?? r.agents ?? 0;
    const done = (c.done ?? 0) + (c.cached ?? 0);
    const final = FINAL.has(r.status);
    const color = { completed: t.done, failed: t.ansi1, killed: t.dim }[r.status] ?? t.working;
    const here = focused()?.tab === e?.tab;
    return h_flex()
      .id(`pill-${r.runId}`)
      .h(28)
      .px(10)
      .gap(7)
      .flex_none()
      .items_center()
      .rounded(7)
      .border(1)
      .border_color(c.blocked ? t.blocked : here ? t.border : t.chrome)
      .bg(here ? t.raised : t.chrome)
      .text_size(12.5)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.open(r.runId))
      .child(final ? div().text_color(color).child(r.status === "completed" ? "✓" : r.status === "failed" ? "✗" : "■") : svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(color).spin(900))
      .child(div().text_color(t.foreground).child(r.name))
      .child(div().text_color(t.dim).child(final ? { completed: "done", failed: "failed", killed: "stopped" }[r.status] : `${st?.phases?.filter((p) => p.state === "running").map((p) => p.title).join(" + ") || ""} ${done}/${total}`.trim()))
      .when(c.blocked > 0 && !final, (el) => el.child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(11).font_semibold().text_color(t.blocked).child(`${c.blocked} needs you`)));
  }

  // Live runs, and ended ones until the person has looked at them in their tab; newest first.
  shownRuns() {
    const reg = shared("swarm.runs") ?? {};
    return this.list.filter((r) => reg[r.runId] && !reg[r.runId].dismissed && (!FINAL.has(r.status) || !reg[r.runId].seen)).sort((a, b) => b.startedAt - a.startedAt);
  }

  render(cx) {
    const t = theme();
    const reg = shared("swarm.runs") ?? {};
    const shown = this.shownRuns();
    return h_flex()
      .id("swarm-bar")
      .size_full()
      .justify_end()
      .items_center()
      .overflow_hidden()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .id("swarm-bar-content")
          .flex_none()
          .gap(4)
          .pr(8)
          .items_center()
          .on_size_change((size) => this.fit(size.width))
          .children(shown.map((r) => this.pill(t, r, reg[r.runId])))
          .child(
            h_flex()
              .id("swarm-start")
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
              .on_click(() => run("mod.open", { name: "swarm-start" }))
              .child(div().text_size(10).child("▶"))
              .child("Workflows"),
          ),
      );
  }
}
