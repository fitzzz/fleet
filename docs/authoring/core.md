# Write and run a fleet workflow

fleet runs a JavaScript script that coordinates real terminal agents. Each worker is a separate process that a person can attach to. The script decides what happens next; workers do the file, shell and research work.

Workflows are opt-in. Start one when the person asks for a workflow, a fleet, orchestration or a saved workflow, invokes this skill with a task, or a skill or command they asked you to follow calls for one. Otherwise say what the workflow would do and about how many agents it would start, and ask first. Do not start one because a task looks large. Size it to what was asked: "find any bugs" wants a few cheap agents, "be thorough" more.

## Choose the steps

Give each step a short `label` and a `kind`: `plan`, `implement`, `large-repo`, `review`, `verify`, `research`, `extract`, `judge`, `synthesize`, `browser` or `general`.

Before writing the script, read `fleet --skill models <kind>` once for each kind you will use, also when you mean to leave model and effort out: the guide names exceptions to the default, and `kind` does not apply them for you. `fleet models --kind <kind>` has the measured cells. Take model ids from `fleet models`; never guess one.

- Start at medium on the model your kind's row names. Where the row starts on the default model, leave `model`, `effort` and `profile` out: fleet takes the model from the lead, stepped down where configured. Read the defaults the launch reports; detection can fail. Where the row names one model for every lead, as `general` and `implement` do, pass that `model`, also from a lead of another vendor.
- Leave the default only for a measured reason. Go up one effort level where a miss is costly. Before a second level, compare a stronger model at a lower effort. Use xhigh or max only where the guide names them, and write the reason beside the step. Low is for steps with nothing to work out, unless the guide says otherwise.
- When one step becomes many parallel agents (one per item, kind or file), choose model and effort again for the smaller job: each agent re-reads the shared context, so tokens grow with the count, and a narrower job rarely needs the effort the whole did. The run flags four or more agents on one model at xhigh or max started at once, and any step at xhigh or max with no `kind` (D138).
- Where a test or other check in plain code can decide, use it. Otherwise give `verify` to a different vendor than the author, except the check that gates a merge: use the Opus pick at high from `fleet --skill models verify`, alone. Use the Opus pick at medium from `fleet --skill models judge` alone, whoever wrote the entries. Report a split verdict; do not average it.
- Scores have limits. Compare within one board, read small differences as noise, and say when quality is unmeasured. API dollars are not plan quota. A speed tier buys speed, not quality. A profile can set model, effort, tier and permissions: read `fleet --skill profiles` before using one.
- Any step that drives a browser runs at medium or lower. When a higher-effort step needs browser evidence, a separate agent at medium or lower drives the browser and reports, and the other judges that report without opening one. Say so in both prompts.

Do not name accounts: Claude and Codex agents use the pool only where this deployment configures it, other runners their own logins. Read the runner's topic before using agy, muse or a feature of one runner.

## Do not narrow reviewers and judges

An agent that reviews, judges or investigates works on everything the person asked about. Never narrow it to what you think they want.

- Quote the person's request for the work in its prompt, in their words. Areas they named are more places to look, never the limit: say so.
- Keep your own findings, theories and priorities out of its prompt and out of any file you tell it to read. Tell it where things are, not what to find.
- Add no cap, ranking or exclusion the person did not ask for. The only limits you add are what it must not change or run.
- Give it the access the work needs, data as well as code, as far as the person allows. Plan around the worker's available tools. For a database review, pass a readable export or the command for an authorized read-only connection. A read-only worker's shell reaches the network and local databases, so say what it must only read there. Pooled Codex 0.176.0 has no web-search tool (measured 2026-12-10). For a search tool, use Claude (WebSearch) or agy (search_web).
- A judge gets the person's request, the person's own rules for judging if they gave any, and all the results, unedited. Nothing of yours tells it which results matter.

## Write the script

Put a `meta` of pure literals first, with a short specific name and a description. Top-level `await` and `return` work. The returned value must be JSON.

```js
export const meta = {
  name: 'two-views',
  description: 'Compare two independent explanations',
};

const question = args?.question ?? 'Explain this repository from README.md.';
const answers = await parallel([
  () => agent(question, { label: 'view:claude', runner: 'claude', kind: 'general', readOnly: true }),
  () => agent(question, { label: 'view:codex', runner: 'codex', kind: 'general', readOnly: true }),
]);
return { answers: answers.filter((value) => value !== null), failures: failures() };
```

`agent(prompt, options)` gives text, or a value checked against `options.schema`. Workers are told how to deliver their result. Read `fleet --skill api` before adding an option you do not know, and `fleet --skill outcomes` before adding a schema. The schema's `format` is not checked.

**Pass each step the context it needs.** Claude and Codex workers disable inherited skills, installed plugins and configured MCP servers. Agy still sees user and workspace skills and can start configured MCP processes. Muse can load project, plugin and bundled skills and configured MCP tools. Include any personal rule the worker must follow, such as production being read-only (D145). A skill name, `/name` or `$name` alone cannot load a disabled skill. Include its text or give the path to its `SKILL.md` and tell the worker to read it first. Include any files, data and commands the step needs, with paths the worker can read from its working folder. Include applicable repository rules when the runner cannot load them, especially for agy. Codex Apps (the person's connected services) is off for every worker (D154).

Use `pipeline(items, ...stages)` for several independent items with several stages: no item waits for another. A stage receives `(previous, originalItem, index)`. Use `parallel([() => ...])` when the next step needs every answer. Do not chain concurrent agents with `Promise.all` or other native combinators: only fleet's keep a resume working.

Handle both ways a step fails: `agent()` can give `null` or reject. An uncaught rejection ends the script. `parallel` and `pipeline` turn a slot's exception into `null`, and `pipeline` ends that item there. Keep partial results. Claim full coverage only when nothing came back `null`: `failures()` gives the reasons but does not list a skipped agent. `filter(Boolean)` also drops a valid `false`, `0` or empty string. If you cap or sample the work, return what was left out and why it stopped.

Build prompts only from constants, `args` and earlier results. A script cannot read files, run commands, reach the network or import modules, and `Date.now()` and `Math.random()` throw: pass such values in through `args`, or get them from an agent. Await each fork before going on in its parent lane. Read `fleet --skill resume` before changing a workflow you will resume.

`phase(title)` and `log(text)` show progress. `report(text)` gives the outcome in plain words when no lead will write the summary. `agentDetail()` also returns the worktree and branch an agent kept.

Agents that edit files in parallel need `isolation: 'worktree'`. Give one step the job of integrating: worktrees do not merge themselves (`fleet --skill worktrees`). For work that must change nothing, use `readOnly: true` (`fleet --skill readonly`) for read-only enforcement on Claude, Codex and agy. Make sure the step can still reach the data it needs. On muse `readOnly` is only an instruction, and on a custom runner it has no effect.

## Check, run and report

1. Run `fleet check <script>`. Fix its errors, and read its flags and the topics it points to. It runs nothing, cannot see every computed option, and does not prove the script right.
2. Work out the most agents the script could run at the same time: its widest `parallel` or `pipeline` (the most it could be, when an earlier step's result sets it), plus the helpers those agents may run. fleet runs at most `--concurrency` at once, else the config's `concurrency`, else `min(16, max(2, cpus-2))`: 16 with 18 or more CPU threads (`nproc`). If the script could run more, ask the person before you launch, unless they already gave a number: keep that cap, or raise it with `--concurrency N` (up to 256)? Give both numbers and what changes: under the cap the rest wait their turn; raised, the run ends sooner and draws the same quota in less time. Recommend one, and do not pick for them. A resume keeps the first launch's cap.
3. Run `fleet run <script> --request "<the person's own words>"`, with `--args` if needed and `--wait` from a plain terminal. Read the launch output's defaults and `notify`.
4. Tell the person it started. With `"notify":true`, fleet types `<fleet:end>` into your terminal when the run ends: start no watcher, polling, sleep or `codex-job`; carry on with other work or end your turn. With `"notify":false`, follow it with `fleet watch <id>`, never a new launch.
5. When the run ends, read the result, with its failures, skips and the models that really ran. Without `<fleet:end>`, `end.txt` holds it, in the run dir `fleet status <id>` names. Run the `fleet summary` command the end message gives, then reply to the person. Both answer what they asked, in a few plain sentences: the verdict, the number, the fix, the catch. No field names, and no report of problems that did not happen.

fleet restarts stalled agents itself. Act on a `<fleet:attention>` message when it asks you to. For a permission prompt, judge it and use the `fleet approve` or `fleet deny` command it gives; an approval is for that one command. For any other blocked agent, follow the message. Do not bypass permissions unless the person asked for it.

## Read only the detail you need

`fleet --skill <topic>`:

| When | Topic |
|---|---|
| Options, return shapes, limits | `api` |
| Launch output, the end message, summaries | `running` |
| Choosing models, reading the evidence | `models` |
| Choosing a workflow shape; it lists a page per pattern | `patterns` |
| Schemas; failed, missing, partial or fallback results | `outcomes` |
| Stalls, restarts, attention messages | `recovery` |
| Blocked agents, permission prompts, settings | `permissions` |
| Usage limits and resets on the pool | `accounts` |
| Giving an agent helpers for reading | `helpers` |
| Resuming or changing a run | `resume` |
| Agents that must change nothing | `readonly` |
| Parallel edits, kept branches, cleanup | `worktrees` |
| Profiles, tiers, runner overrides | `profiles` |
| One runner's setup and limits | `claude`, `codex`, `agy`, `muse` |
| Saving or running a workflow by name | `saved` |

`fleet --help` lists the commands and `fleet <command> --help` explains one. `fleet --skill all` prints the full reference.

