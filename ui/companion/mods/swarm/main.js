// The companion: a pane under the terminal that started a workflow, in that tab.
// Props: { tab }. It shows every run whose home is that tab (shared "swarm.runs",
// kept by the swarm-bar mod), newest first, as a tree of phases and agents.
// Click an agent to peek at its live terminal. Data: `swarm status <id> --json`, on the run's
// own machine, refreshed when the run's folder changes, plus result.json once a run ends.
// A run's key in the registry is its id here, <machine>/<id> for another machine's run.
// Key commands (keys.json "swarm.<command>", or `herdr-app do swarm.<command>`):
// stop, resume, close, notice, peek:<label>, skip:<label>, retry:<label>, dismiss.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, watchFolder, panes, props, run, theme, settings, shared, setShared, nextCommand, notify } from "herdr";

const FINAL = new Set(["completed", "failed", "killed"]);
const spinner = (color, size = 11) => svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(color).spin(900);
const LIVE_ROW = new Set(["starting", "working", "blocked", "error", "limit"]);
const ENDED_ROW = new Set(["returned", "done", "cached"]);
const NOTICE_MS = 60000;
const REMOTE_FOLLOW_MS = 1500;
// Without the "<machine>/" a remote id has here. Props are stored as given, on the tab's machine.
const bare = (id) => id?.slice(id.indexOf("/") + 1);
const MAX_PX = 460;

const ago = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
// "codex:primary@example.com" -> "primary@example.com": the runner column already names the vendor.
const acct = (id) => id.replace(/^[a-z]+:/, "");

export default class Companion extends View {
  init(_props, cx) {
    this.runs = {};
    this.results = {};
    this.watching = new Set();
    this.busy = {};
    this.noticeOpen = {};
    this.folded = {};
    this.wanted = null;
    // New runs for this tab show within a second; live ones are followed by watch() and re-read every 3 s.
    this.ticks = 0;
    cx.timer.every(1000, (cx) => this.sync(cx, this.ticks++ % 3 === 0));
    this.sync(cx, true);
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  ids() {
    const reg = shared("swarm.runs") ?? {};
    return Object.keys(reg)
      .filter((id) => bare(reg[id].tab) === bare(props()?.tab) && !reg[id].dismissed)
      .sort((a, b) => (reg[b].startedAt ?? 0) - (reg[a].startedAt ?? 0));
  }

  machine(key) {
    return shared("swarm.runs")?.[key]?.machine ?? null;
  }

  // An agent's terminal, as this window can reach it.
  address(key, terminal) {
    const machine = this.machine(key);
    return machine ? `${machine}/${terminal}` : terminal;
  }

  sync(cx, all) {
    for (const id of this.ids()) {
      if (!this.runs[id] || (all && !FINAL.has(this.runs[id].status))) this.fetch(id, cx);
    }
  }

  fetch(id, cx) {
    cx.spawn(async (cx) => {
      const r = await exec("swarm", ["status", bare(id), "--json"], { on: this.machine(id) }).catch(() => null);
      if (r?.code !== 0) return;
      const s = JSON.parse(r.stdout);
      this.runs[id] = s;
      if (FINAL.has(s.status) && !(id in this.results)) {
        const text = await readTextFile(`${s.runDir}/result.json`, { on: this.machine(id) }).catch(() => null);
        this.results[id] = text ? JSON.parse(text) : null;
      }
      // Stopping ends when the run ends; resuming when it runs again.
      if (this.busy[id] && s.status !== this.busy[id].from) delete this.busy[id];
      if (!this.watching.has(id) && !FINAL.has(s.status)) this.watch(id, s.runDir, cx);
      cx.notify();
    });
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
        if (r?.code === 0) this.runs[id] = JSON.parse(r.stdout);
        cx.notify();
      }
      this.watching.delete(id);
      this.fetch(id, cx);
    });
  }

  swarm(id, args, word, cx) {
    if (word) this.busy[id] = { word, from: this.runs[id]?.status };
    cx.spawn(async (cx) => {
      const r = await exec("swarm", args, { on: this.machine(id) }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code !== 0) {
        delete this.busy[id];
        notify({ title: `swarm ${args[0]} failed`, body: (r.stderr || r.stdout).trim().split("\n")[0], level: "error" });
      }
      if (args[0] === "resume") delete this.results[id];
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
    const id = this.ids().find((i) => !FINAL.has(this.runs[i]?.status)) ?? this.ids()[0];
    const s = this.runs[id];
    if (!s) return;
    const row = s.agents.find((a) => a.label === label);
    if (verb === "stop") this.swarm(id, ["stop", bare(id)], "stopping", cx);
    else if (verb === "resume") this.swarm(id, ["resume", bare(id)], "resuming", cx);
    else if (verb === "close") this.closePane();
    else if (verb === "dismiss") this.dismiss(id);
    else if (verb === "notice") this.noticeOpen[id] = !this.noticeShown(id, s);
    else if (verb === "peek" && row?.terminal) run("terminal.peek", { terminal: this.address(id, row.terminal) });
    else if (verb === "skip" && row) this.swarm(id, ["skip", bare(id), String(row.index)], null, cx);
    else if (verb === "retry" && row) this.swarm(id, ["retry", bare(id), String(row.index)], null, cx);
  }

  noticeShown(id, s) {
    if (id in this.noticeOpen) return this.noticeOpen[id];
    return !FINAL.has(s.status) && Date.now() - (s.startedAt ?? 0) < NOTICE_MS;
  }

  // The pane grows to fit what it shows, up to MAX_PX, so a small run costs few lines.
  fit(height) {
    if (this.closing) return;
    const px = Math.min(MAX_PX, Math.ceil(height / (settings().zoom ?? 1)) + 34);
    if (this.wanted !== null && Math.abs(px - this.wanted) < 4) return;
    this.wanted = px;
    const pane = this.myPane();
    if (pane) run("layout.resize", { id: pane, px });
  }

  button(t, id, label, color, onClick) {
    return div()
      .id(id)
      .flex_none()
      .px(8)
      .h(22)
      .flex()
      .items_center()
      .rounded(5)
      .border(1)
      .border_color(t.border)
      .text_size(11.5)
      .text_color(color ?? t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(label);
  }

  glyph(t, state) {
    const g = div().w(14).flex_none();
    if (state === "working" || state === "starting") return g.child(spinner(t.working));
    if (state === "blocked") return g.text_color(t.blocked).font_bold().child("!");
    if (state === "error" || state === "limit") return g.text_color(t.working).child("◌");
    if (ENDED_ROW.has(state)) return g.text_color(t.done).child("✓");
    if (state === "failed") return g.text_color(t.ansi1).child("✗");
    if (state === "skipped" || state === "stopped") return g.text_color(t.dim).child("–");
    return g.text_color(t.dim).child("·");
  }

  tier(t, a) {
    if (!a.tier && !a.tierApplied) return div().w(170).flex_none().text_color(t.dim).child("–");
    const text = !a.tier ? `– → ${a.tierApplied}` : !a.tierApplied ? `${a.tier} → ?` : a.tier === a.tierApplied ? a.tier : `${a.tier} → ${a.tierApplied}`;
    const dropped = a.tier && a.tierApplied && a.tier !== a.tierApplied;
    return div().w(170).flex_none().truncate().text_color(dropped ? t.working : a.tier ? t.muted : t.dim).child(dropped ? `⚑ ${text}` : text);
  }

  agentRow(t, id, s, a, last) {
    const live = LIVE_ROW.has(a.state) && a.terminal && !FINAL.has(s.status);
    const blocked = a.state === "blocked";
    const flag = s.logs.filter((l) => l.message.startsWith(`${a.label}: flagged:`)).at(-1);
    const why = [];
    if (blocked) why.push({ color: t.blocked, text: `${a.blockedKind ?? "waiting"}: ${a.statusMsg || "see its terminal"}. It waits for you; nothing times it out.` });
    for (const m of a.moves ?? []) why.push({ color: t.working, text: `⇄ moved from ${acct(m.from)} to ${acct(m.to)}: ${m.reason}` });
    if (flag) why.push({ color: t.working, text: `⚑ ${flag.message.slice(a.label.length + 2)}` });
    if (a.state === "failed" && a.error) why.push({ color: t.ansi1, text: a.error });
    // swarm waits 30 s for an error to clear; Retry starts the agent again now. A failed agent has
    // already given the script null, so `swarm retry` refuses it and it gets no button.
    if (a.state === "error") why.push({ color: t.working, text: `error: ${a.statusMsg || "waiting up to 30 s for it to clear"}` });
    const message = blocked ? "" : ENDED_ROW.has(a.state) ? a.resultPreview ?? "" : a.state === "failed" ? "" : a.statusMsg;
    const word = blocked ? "needs you" : a.state === "returned" || a.state === "cached" ? "done" : a.state;
    const trunk = last ? "   " : "│  ";
    const line = h_flex()
      .id(`row-${id}-${a.index}`)
      .h(21)
      .px(10)
      .gap(10)
      .items_center()
      .when(blocked, (el) => el.bg(t.blocked + "1f"))
      .when(Boolean(live), (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).on_click(() => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
      .child(div().flex_none().text_color(t.border).child(last ? "└─" : "├─"))
      .child(this.glyph(t, a.state))
      .child(div().w(140).flex_none().truncate().text_color(t.foreground).when(blocked, (el) => el.font_bold()).child(a.label))
      .child(div().w(80).flex_none().text_color(blocked ? t.blocked : a.state === "failed" ? t.ansi1 : t.dim).child(word))
      .child(div().w(220).flex_none().truncate().text_color(t.muted).child(`${a.runner} ${a.model ?? ""} ${a.effort ?? ""}`))
      .child(div().w(190).flex_none().truncate().text_color((a.moves ?? []).length ? t.working : t.muted).child(a.account ? acct(a.account) : LIVE_ROW.has(a.state) ? "native login" : "–"))
      .child(this.tier(t, a))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(message ?? ""))
      .when(Boolean(live), (el) => el.child(div().flex_none().text_size(11).text_color(blocked ? t.blocked : t.dim).child(`${a.terminal} ▸`)));
    const extra = why.map((w, i) =>
      h_flex()
        .h(19)
        .px(10)
        .gap(10)
        .items_center()
        .when(blocked, (el) => el.bg(t.blocked + "1f"))
        .child(div().flex_none().text_color(t.border).child(trunk))
        .child(div().w(14).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_color(w.color).child(w.text))
        .when(i === 0 && blocked, (el) =>
          el.child(this.button(t, `answer-${id}-${a.index}`, `Answer in ${a.terminal} ▸`, t.blocked, () => run("terminal.peek", { terminal: this.address(id, a.terminal) })))
            .child(this.button(t, `skip-${id}-${a.index}`, "Skip", null, (cx) => this.swarm(id, ["skip", bare(id), String(a.index)], null, cx))))
        .when(i === why.length - 1 && a.state === "error" && !FINAL.has(s.status), (el) =>
          el.child(this.button(t, `retry-${id}-${a.index}`, "Retry", null, (cx) => this.swarm(id, ["retry", bare(id), String(a.index)], null, cx)))),
    );
    return [line, ...extra];
  }

  tree(t, id, s) {
    const titles = s.phases.map((p) => p.title);
    const groups = [...titles, ...new Set(s.agents.map((a) => a.phase ?? "").filter((p) => !titles.includes(p)))];
    const out = [];
    for (const title of groups) {
      const phase = s.phases.find((p) => p.title === title);
      const rows = s.agents.filter((a) => (a.phase ?? "") === title);
      const done = rows.filter((a) => ENDED_ROW.has(a.state)).length;
      // A stopped or failed run leaves phases the engine calls done with agents that never finished.
      const unfinished = FINAL.has(s.status) && rows.some((a) => !ENDED_ROW.has(a.state));
      const state = unfinished ? "cut" : phase?.state ?? (rows.some((a) => LIVE_ROW.has(a.state)) ? "running" : "done");
      out.push(
        h_flex()
          .h(21)
          .px(10)
          .gap(8)
          .items_center()
          .child(div().w(14).flex_none().text_color(state === "done" ? t.done : state === "running" ? t.working : t.dim).child({ done: "✓", running: "▸", cut: "■" }[state] ?? "○"))
          .child(div().flex_none().font_semibold().text_color(state === "pending" ? t.dim : t.foreground).child(title || "(no phase)"))
          .when(rows.length > 0, (el) => el.child(div().text_color(t.dim).child(`${done}/${rows.length}`))),
      );
      rows.forEach((a, i) => out.push(...this.agentRow(t, id, s, a, i === rows.length - 1)));
    }
    return out;
  }

  header(t, id, s, reg) {
    const final = FINAL.has(s.status);
    const busy = this.busy[id]?.word;
    const newest = this.ids()[0] === id;
    const c = s.counts ?? {};
    const elapsed = ago((s.endedAt ?? Date.now()) - (s.startedAt ?? Date.now()));
    const word = { running: "running", completed: "completed", failed: "failed", killed: "stopped" }[s.status] ?? s.status;
    const color = { running: t.working, completed: t.done, failed: t.ansi1, killed: t.dim }[s.status] ?? t.dim;
    const who = reg?.by === "you" ? `started by you${s.lead ? `, reports to ${s.lead}` : ""}` : s.lead ? `started by ${s.lead}` : "started outside Herdr";
    const tally = [
      c.running ? `${c.running} working` : null,
      c.done ? `${c.done} done` : null,
      c.failed ? `${c.failed} failed` : null,
      c.queued ? `${c.queued} queued` : null,
    ].filter(Boolean).join(" · ");
    return h_flex()
      .h(32)
      .px(10)
      .gap(10)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().w(14).flex_none().text_color(color).child(s.status === "running" ? spinner(color, 12) : s.status === "completed" ? "✓" : s.status === "failed" ? "✗" : "■"))
      .child(div().flex_none().font_bold().text_size(13).text_color(t.foreground).child(s.name))
      .child(div().flex_none().text_color(color).child(busy ? `${busy}…` : word))
      .child(div().flex_none().text_color(t.dim).child(`${elapsed} · ${who}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(tally))
      .when(c.blocked > 0, (el) => el.child(div().flex_none().px(8).h(20).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(11.5).font_semibold().text_color(t.blocked).child(`${c.blocked} needs you`)))
      .when(Boolean(s.notice), (el) => el.child(div().id(`notice-${id}`).flex_none().text_size(11.5).text_color(t.dim).cursor_pointer().hover((st) => st.text_color(t.foreground))
        .on_click((_e, cx) => { this.noticeOpen[id] = !this.noticeShown(id, s); cx.notify(); }).child(this.noticeShown(id, s) ? "hide notice" : "notice")))
      .when(!final && !busy, (el) => el.child(this.button(t, `stop-${id}`, "■ Stop", t.foreground, (cx) => this.swarm(id, ["stop", bare(id)], "stopping", cx))))
      .when(s.status === "killed" && !busy, (el) => el.child(this.button(t, `resume-${id}`, "▶ Resume", t.foreground, (cx) => this.swarm(id, ["resume", bare(id)], "resuming", cx))))
      .when(final, (el) => el.child(this.button(t, `fold-${id}`, newest ? (this.folded[id] ? "Agents ▸" : "Agents ▾") : this.folded[id] ? "Open ▸" : "Fold ▾", null, (cx) => { this.folded[id] = !this.folded[id]; cx.notify(); }))
        .child(this.button(t, `dismiss-${id}`, "Dismiss", null, () => this.dismiss(id))));
  }

  result(t, id, s) {
    const r = this.results[id];
    if (s.status === "killed") {
      return div().px(34).py(6).text_color(t.muted).child(`Stopped. Unfinished agents were ended; finished ones are kept. Resume carries on from here (swarm resume ${bare(id)}).`);
    }
    const value = r?.value ?? null;
    const text = s.status === "failed" ? r?.error ?? s.error ?? "failed" : typeof value === "string" ? value : JSON.stringify(value, null, 2);
    const lines = (text ?? "").split("\n");
    const shown = lines.slice(0, 12);
    return v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(8)
      .rounded(6)
      .border_l(2)
      .border_color(s.status === "failed" ? t.ansi1 : t.done)
      .bg(t.surface)
      .child(div().pb(4).text_size(11).text_color(t.dim).child(s.status === "failed" ? "Error" : `Result · swarm result ${bare(id)}`))
      .children(shown.map((l) => div().text_color(t.foreground).child(l || " ")))
      .when(lines.length > shown.length, (el) => el.child(div().text_color(t.dim).child(`… ${lines.length - shown.length} more lines: swarm result ${bare(id)}`)));
  }

  notice(t, s) {
    return v_flex()
      .mx(10)
      .my(6)
      .px(12)
      .py(6)
      .rounded(6)
      .border_l(2)
      .border_color(t.accent)
      .bg(t.accent + "14")
      .children(s.notice.split("\n").map((l, i) => div().text_color(i === 0 ? t.foreground : t.muted).child(l)));
  }

  // Folded: the newest finished run keeps its result and hides its agents; older ones show their header only.
  section(t, id, s, reg, newest) {
    const final = FINAL.has(s.status);
    const lastLog = s.logs.at(-1);
    return v_flex()
      .border_b(1)
      .border_color(t.border)
      .child(this.header(t, id, s, reg))
      .when(Boolean(s.notice) && this.noticeShown(id, s), (el) => el.child(this.notice(t, s)))
      .when(final && !(this.folded[id] && !newest), (el) => el.child(this.result(t, id, s)))
      .when(!(final && this.folded[id]), (el) => el.child(v_flex().py(4).children(this.tree(t, id, s))))
      .when(Boolean(lastLog) && !final, (el) => el.child(h_flex().h(20).px(10).gap(8).items_center().text_color(t.dim)
        .child(div().w(14).flex_none().child("»")).child(div().flex_1().min_w(0).truncate().child(lastLog.message))));
  }

  render() {
    const t = theme();
    const reg = shared("swarm.runs") ?? {};
    const ids = this.ids().filter((id) => this.runs[id]);
    // Older finished runs fold to their header so the newest one has the room.
    // A completed run leads with its result: its agents fold away until asked for.
    ids.forEach((id, i) => {
      const s = this.runs[id];
      if (FINAL.has(s.status) && !(id in this.folded) && (i > 0 || s.status === "completed")) this.folded[id] = true;
    });
    return v_flex()
      .id("swarm-root")
      .size_full()
      .bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono")
      .text_size(12)
      .text_color(t.foreground)
      .overflow_y_scrollbar()
      .child(
        v_flex()
          .id("swarm-content")
          .flex_none()
          .on_size_change((size) => this.fit(size.height))
          .when(ids.length === 0, (el) => el.child(div().p(12).text_color(t.dim).child(this.ids().length ? "Reading the run…" : "No workflow runs belong to this tab any more.")))
          .children(ids.map((id, i) => this.section(t, id, this.runs[id], reg[id], i === 0))),
      );
  }
}
