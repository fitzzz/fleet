// Start a saved workflow by name: a popup over the window (mod.open fleet-start, the
// "Workflows" button in the tab bar, or its key). Type to filter, ↑/↓, Enter to start,
// Esc to leave. It runs `fleet run <name>` in the focused pane's folder, on that pane's machine
// (saved workflows are listed from there too); the companion pane then opens under that pane. When that pane is an agent, "Report back" makes it
// the run's lead, so fleet types the result into it at the end, as if it had started it.
// Key commands (`fleet-start.<command>`): pick:<name> (filter to it), start, report.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, focused, panes, spaces, props, closeOverlay, theme, home, shared, setShared, nextCommand } from "herdr";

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
function readRuns() {
  const runs = shared("fleet.runs");
  if (runs != null) return runs;
  const legacy = shared("swarm.runs") ?? {};
  setShared("fleet.runs", legacy);
  return legacy;
}

// exec rejects when the program is not there. On another machine that is the likely reason, so say it.
const notRun = (e, machine) => ({ code: 1, stderr: /cannot (start|run) fleet/.test(String(e)) ? `fleet is not installed on ${machine ?? "this computer"}` : String(e) });
const short = (p) => (p && p.startsWith(home()) ? "~" + p.slice(home().length) : p ?? "");

export default class FleetStart extends View {
  init(_props, cx) {
    this.saved = [];
    this.broken = [];
    this.at = 0;
    this.error = null;
    this.starting = null;
    this.filter = "";
    const f = focused();
    // The pane the person was in: a mod pane (this popup's own copy, a viewer) falls back to the tab's first terminal.
    this.from = panes().find((p) => p.pane === f?.pane && p.terminal) ?? panes().find((p) => p.tab === f?.tab && p.terminal) ?? null;
    this.report = Boolean(this.from?.status);
    const tab = this.from?.tab ?? f?.tab;
    this.machine = spaces().find((s) => s.tabs.some((x) => x.id === tab))?.machine ?? null;
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Workflow name…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.start(this.rows()[this.at], cx));
    this.input.focus();
    cx.spawn(async (cx) => {
      const r = await execFound("fleet", ["saved", "--json"], { cwd: this.from?.cwd ?? undefined, on: this.machine }).catch((e) => notRun(e, this.machine));
      if (r.code === 0) ({ workflows: this.saved, broken: this.broken } = JSON.parse(r.stdout));
      else this.error = (r.stderr || r.stdout).trim();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const at = c.indexOf(":");
        const verb = at < 0 ? c : c.slice(0, at);
        const arg = at < 0 ? "" : c.slice(at + 1);
        if (verb === "pick") { this.input.set_value(arg); this.filter = arg; this.at = 0; }
        if (verb === "report") this.report = !this.report;
        if (verb === "start") this.start(this.rows()[this.at], cx);
        cx.notify();
      }
    });
  }

  rows() {
    const f = this.filter.trim().toLowerCase();
    const all = this.saved.filter((w) => !f || w.name.toLowerCase().includes(f) || (w.description ?? "").toLowerCase().includes(f));
    // A name typed exactly wins over a description that mentions it.
    return all.sort((a, b) => (b.name.toLowerCase() === f) - (a.name.toLowerCase() === f) || (b.name.toLowerCase().startsWith(f)) - (a.name.toLowerCase().startsWith(f)));
  }

  start(w, cx) {
    if (!w || this.starting) return;
    this.starting = w.name;
    this.error = null;
    // fleet on that machine knows its terminals by their local ids.
    const lead = this.report && this.from?.status ? this.from.terminal.slice(this.from.terminal.indexOf("/") + 1) : null;
    const f = focused();
    cx.spawn(async (cx) => {
      // HC_TERMINAL_ID is how fleet knows its lead; without "Report back" the run has none.
      const env = lead ? [`HC_TERMINAL_ID=${lead}`] : ["-u", "HC_TERMINAL_ID"];
      const r = await exec("env", [...env, ...(await pathOn(this.machine)), "fleet", "run", w.name], { cwd: this.from?.cwd ?? undefined, on: this.machine }).catch((e) => notRun(e, this.machine));
      const out = r.code === 0 ? JSON.parse(r.stdout) : null;
      if (!out?.runId) {
        this.starting = null;
        this.error = (r.stderr || r.stdout).trim().split("\n").at(-1);
        cx.notify();
        return;
      }
      const reg = { ...readRuns() };
      reg[this.machine ? `${this.machine}/${out.runId}` : out.runId] = { machine: this.machine, tab: this.from?.tab ?? f?.tab, pane: this.from?.pane ?? null, name: w.name, startedAt: Date.now(), by: "you" };
      setShared("fleet.runs", reg);
      closeOverlay(props().overlay);
    });
  }

  render() {
    const t = theme();
    const rows = this.rows();
    this.at = Math.min(this.at, Math.max(0, rows.length - 1));
    const agent = this.from?.status ? this.from : null;
    return v_flex()
      .id("fleet-start")
      .track_focus(this.handle)
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        if (e.key === "down") this.at = (this.at + 1) % Math.max(1, rows.length);
        else if (e.key === "up") this.at = (this.at + rows.length - 1) % Math.max(1, rows.length);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Start a workflow")).child(div().text_size(11).text_color(t.dim).child("Enter starts · Esc")))
      .child(h_flex().h(36).flex_none().px(10).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(
        v_flex()
          .id("fleet-start-list")
          .h(Math.min(400, Math.max(40, rows.reduce((px, w) => px + ((w.phases ?? []).length ? 74 : 56), 0))))
          .flex_none()
          .overflow_y_scrollbar()
          .gap(2)
          .when(rows.length === 0, (el) => el.child(div().p(8).text_color(t.dim).child(this.saved.length ? "No saved workflow matches." : this.error ? "" : "Reading saved workflows…")))
          .children(rows.map((w, i) =>
            v_flex()
              .id(`wf-${w.name}`)
              .px(10)
              .py(7)
              .gap(2)
              .rounded(7)
              .cursor_pointer()
              .when(i === this.at, (el) => el.bg(t.hover))
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { this.at = i; this.start(w, cx); })
              .child(h_flex().gap(8).items_center()
                .child(div().font_semibold().text_color(t.foreground).child(w.name))
                .child(div().text_size(11).text_color(t.dim).child(w.source))
                .child(div().flex_1())
                .when(this.starting === w.name, (el) => el.child(div().text_size(11.5).text_color(t.working).child("starting…"))))
              .child(div().text_size(12).text_color(t.muted).child(w.description ?? ""))
              .when((w.phases ?? []).length > 0, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(w.phases.map((p) => p.title).join("  →  ")))))))
      .when(this.broken.length > 0, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`${this.broken.length} saved workflow(s) could not be read: ${this.broken.map((b) => b.name).join(", ")}`)))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(this.error)))
      .child(
        v_flex().gap(6).pt(8).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
          .child(div().child(`Runs in ${(this.machine ? this.from?.cwd : short(this.from?.cwd)) || "the home folder"}${this.machine ? ` on ${this.machine}` : ""}. Its pane opens under ${this.from ? `${this.from.terminal} in this tab` : "this tab"}.`))
          .when(Boolean(agent), (el) => el.child(
            h_flex().id("fleet-report").gap(8).items_center().cursor_pointer()
              .on_click((_e, cx) => { this.report = !this.report; cx.notify(); })
              .child(div().w(16).h(16).flex().items_center().justify_center().rounded(4).border_1().border_color(this.report ? t.accent : t.input).bg(this.report ? t.accent : t.background).text_size(11).text_color(t.accent_foreground).child(this.report ? "✓" : ""))
              .child(`Report back to ${agent.terminal} (${agent.program?.name ?? "the agent in this pane"}): fleet types the result into it when the run ends`))),
      );
  }
}
