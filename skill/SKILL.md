---
name: swarm
description: Run a JavaScript workflow script that drives a fleet of live terminal agents of any vendor (Claude Code, Codex, agy, muse) through herdr-core, with the `swarm` command. Use only when the user asks for a workflow, a fleet, or multi-agent orchestration, invokes this skill (/swarm, $swarm), or a skill says to use one. Otherwise describe what a workflow would do and ask first.
---

# swarm

This skill drives the `swarm` command. Run `swarm --skill` and follow what it prints before you write a
script. It is the full reference: when a workflow is appropriate, the script API, outcomes, recovery
(`stallMs`, `toolStallMs`, restarts), accounts and usage limits, and how to mix vendors.

A user who invoked this skill with a task has asked for a workflow: write the script, `swarm check` it,
`swarm run` it, and tell them it started. If its output says `"notify":true`, its `<swarm:end>` is typed into your
terminal when it ends; carry on until then. With `"notify":false` nothing is typed: follow it with `swarm watch <id>`,
then read `swarm result <id>`.

**Codex leads.** This section overrides any instruction of yours to use `codex-job` for long work. Codex's sandbox
blocks what swarm needs (the socket to Herdr's core, the run folders), so run `swarm run`, `resume`, `summary`,
`stop`, `skip`, `retry`, `rerun`, `approve` and `deny` each as a command of its own, with `sandbox_permissions: "require_escalated"` from the
first try. `swarm check`, `status` and `result` work in the sandbox. `swarm run` is not long-running: it returns at
once. If its output says `"notify":true`, do not start `codex-job`, `swarm watch`, `sleep` or any polling: swarm
types `<swarm:end>` into your terminal when the run ends, and that starts your next turn. Tell the user it started
and end your turn. Only with `"notify":false` is nothing typed; then follow it with `codex-job` and `swarm watch <id>`.

**muse leads, first.** Before anything else, run `swarm --skill`. If its first line starts with ⚠️, put that line,
word for word and in bold, at the very top of your first reply to the user, before you write or run anything: muse
will ask them to approve each swarm command until they allow it once.

**agy and muse leads.** Your shell's sandbox hides swarm and Herdr's core: agy's cannot see `swarm` at all, and
muse's cannot reach the core's socket. So run every `swarm` command outside it from the first try: from agy, with
`BypassSandbox` set to true; from muse, with `sandbox_permissions: "require_escalated"`. The person is asked for each one
unless they have allowed swarm (agy: `command(swarm)` under `permissions.allow` in its settings; muse: its "Always allow
outside the sandbox in this workspace"). Run `swarm` by name with plain arguments, no `$(...)`, so such a rule matches. As
for Codex, `swarm run` returns at once; with `"notify":true` do not poll or wait: swarm types `<swarm:end>` into your
terminal when the run ends, which starts your next turn. Tell the user it started and end your turn.

**Names.** Make `meta.name` a few key words saying what the run is about, a shorthand for the experiment
(`result-area-models`, not `review`): Herdr's sidebar names the run's terminal after it. Give each agent a
short `label` such as `propose:opus`; its terminal is named after it.

**Request and summary.** Always pass the person's request in their own words: `swarm run <script> --request "<their
words>"` (swarm trims blank space at its two ends). When `<swarm:end>` arrives, read the result, then run its summary line, `swarm summary <id> --launch <terminal> "<text>"`, before you
reply: the panel shows it first. Work out what they wanted from their request and answer that in plain
English, very briefly, keeping every detail that matters to them (the verdict, the number, the fix, the
catch); technical terms only when the task was technical. Caveats go inside your sentences, not as
labelled items, and do not report problems that did not happen ("nothing failed"). Example, asked "fix the bug in total.js and
have it reviewed": "Fixed: total.js skipped the first item in the cart. Both reviewers say the fix is
right, but neither re-ran the tests." `swarm --skill` has more examples. A script can call `report(text)`
for runs with no lead.

**Re-run.** The panel's Re-run button (`swarm rerun <id>`) types the same `/swarm <request>` or `$swarm <request>`
into your terminal again. Treat it as the request arriving afresh: look at where things stand now, write and run a
new workflow with `--request`, and follow it up as before. Do not `swarm resume` the old run for it.

**Permission prompts.** A `<swarm:attention state="permission">` says an agent waits on its vendor's own permission
prompt, with the command and the reason. Judge it, and answer it yourself when it is fine, or ask the user:
`swarm approve <id> <index>` (Yes, once) or `swarm deny <id> <index> "<what to do instead>"` (No; the agent gets your
words and carries on). Do not type into its terminal for these. Unanswered, it is refused for you: by Claude Code
after about 2 minutes, by swarm after 5; a `state="permission-ended"` notice then needs nothing from you.

**Accounts.** On this deployment the config sets the pool (`"accounts": "pool"` in `~/.config/swarm/config.json`; it
is not swarm's built-in default), so Claude and Codex agents run on the proxy's pool, which picks the account for each
request. Do not name accounts. For Claude and Codex, `--accounts` and `agent(prompt, { accounts })` are ignored with a
`flagged:` log line (not an error), and an agent at a usage limit waits for the pool's reset and carries on (see
Accounts in `swarm --skill`). agy and muse run on their own logins: `agent()` with `accounts` on them throws, and at
a usage limit they wait for their own login's reset.

**Models.** An `agent()` with no `model` or `profile` gets a default that swarm enforces (a profile is a base of
runner, model, effort and tier that the call's own `model`, `effort` and `tier` override, so leave it out too for the
default). A `claude-fable-5-2` lead gets `claude-opus-5-5` agents, a `gpt-6-astra` lead gets `gpt-6.1-sol`, a
`muse-wonder-full-1.0` lead `muse-wonder-1.0`, an agy lead its own model's family at medium (`gemini-4-carbon-high`
gets `gemini-4-carbon-medium`), any other lead its own model, all at `medium` effort. An agent of another vendor
gets that vendor's fallback (`claude-opus-5-5`, `gpt-6.1-sol`, `gemini-4-carbon-medium`, `muse-wonder-1.0`) at medium. With no lead model known, an agent gets `claude-opus-5-5`, or `gpt-6.1-sol` if it names
`runner: 'codex'` (agy's `gemini-4-carbon-medium` for `runner: 'agy'`, `muse-wonder-1.0` for `runner: 'muse'`), at medium. A `gemini-*` model runs on agy, a `muse-*` one on muse;
agy's own Claude and GPT models are refused, since those have their own runners. Override per agent
with `model`, `effort`, `runner` or `profile`. The map is `stepDown` in `~/.config/swarm/config.json`;
`swarm profiles` prints it, and `swarm run` reports what it detected and applied. `tier` is for Codex only: a
Claude, agy or muse agent given one runs without it, and the run logs that once. To choose a model and effort for a step from measured quality, cost and time, read "Choosing the model and effort for each step" in `swarm --skill`.

**Commands.** `swarm --help` lists every command; `swarm <command> --help` gives one command's options.
`swarm resume` takes only `--script`, `--wait` and `--json`: the first launch's `--request`, `--args`, `--cwd`,
`--concurrency` and `--keep-agents` stay.

**Browser work at `medium` or lower.** Any agent that drives a browser (agent-browser, Playwright, end-to-end or
manual checks) runs at `effort: 'medium'` or lower, on every model. A `high`/`xhigh`/`max` step that needs browser
evidence is split: a medium-or-lower agent drives the browser and reports, the higher one judges the report and
never opens the browser. Tell each prompt which it is. Details in `swarm --skill`.

**Read-only agents.** `agent(prompt, { readOnly: true })` works on Claude, Codex and agy runners (on muse it is only an instruction in the brief, and the run flags that); do not count on a
prompt or `sandbox` for this. Measured with real agents: edit tools, shell redirects, scripts, `curl` and MCP
tools cannot write, and `swarm return` still delivers. Not covered: a Claude agent can write in its own temp
folder, Claude Code creates an empty `.claude/.cc-writes` in the working folder, and a Codex agent keeps its
built-in `codex_worktrees` tools, untested. These are not logged per run. It has no effect on a custom runner, and needs `bubblewrap` and `socat` for Claude.

**Helpers.** `agent(prompt, { helpers: true })` (or a cap such as `helpers: 3`, or `{ max, effort }`) lets an
expensive agent hand lookups and reading to Claude Sonnet helpers with `swarm helper`; they are swarm agents of their own,
shown under it in the panel. Off by default; give them to agents on a top model doing heavy reading. See Helpers in `swarm --skill`.

**Script helpers.** `shuffle(items, seed)` gives judges a fair order that stays the same on a resume, and
`failures()` returns `[{label, reason}]`, so a script can see why `parallel()` or `pipeline()` gave a `null`.
A failed `agent()` gives `null` or rejects (a bare `await` that rejects stops the script unless caught). Drop failures
with `filter((r) => r !== null)`: `filter(Boolean)` also drops a valid `false`, `0` or empty string.
The `<swarm:end>` message has a `Models:` line saying what really ran; tell the user if it is not what you expected.

**Patterns**, each with an example in `swarm --skill`: classify-and-act, fanout-and-synthesize, adversarial
verification, generate-and-filter, tournament, loop until done, perspective-diverse verify, multi-modal
sweep, completeness critic.
