# Brief: data for choosing models in swarm workflows ({{date}})

Read this whole file first. Your own step's task is in your prompt; this file is the shared context.

## What swarm is
swarm (`{{repo}}`) runs workflow scripts that drive many AI agents at once, each a terminal session of one of four CLIs: **Claude Code** (Anthropic's Claude models), **Codex** (OpenAI's GPT models), **agy** (Google Antigravity's CLI; swarm runs only its Gemini models) and **muse** (Meta's Muse Code; Muse models). A *lead* agent writes the script and picks, per step, the runner, model and effort (e.g. `agent(prompt, { runner: 'codex', model: '<id>', effort: 'medium' })`). What a lead reads is `swarm --skill`, which prints the skill's segments in `docs/authoring/` (joined, they are the generated `docs/AUTHORING.md`); the section "Choosing the model and effort for each step", in `docs/authoring/models.md`, is generated from `models/guide.md` and `models/picks.json`.

## The goal (Fitz, the person; his words for this run are in `request.md` beside this file, read them)
A lead invoking swarm should know which model, effort and CLI to use for each step of the workflow it designs, from conclusive data: the trade-offs between cost, time and quality of output, where more effort stops paying (diminishing returns), and which models are good at which kinds of work. The knowledge reaches leads compressed (the skill must stay small), the raw data is kept, and this research re-runs when new models come out.

This run gathers for the models named in your prompt only. Their exact ids and efforts are in `{{work}}/catalog.json` (a copy of swarm's `models/catalog.json`, built from each CLI's own model list). Record models exactly as each source names them. Every earlier row is in `{{work}}/prior/rows.jsonl`.

## Cost means two things (Fitz: "yes both")
- **API dollars**, from public prices, as the comparable number.
- **Subscription quota**: Fitz's agents run on subscriptions (a Claude pool and a Codex pool through a local proxy, agy and muse on their own logins), so what a run really spends is tokens against weekly and 5-hour limits. Our own runs give tokens per agent.

## Quality matters most (Fitz)
"i dont want to judge our history on (wow sol medium was so cheap and fast, it must be perfect) ... quality of output is important". Cheap and fast with no quality evidence is **unknown quality**, never good. Every claim that a model is good at something must cite data.

## Time matters too (Fitz)
"but what about speed?" Record the time a source gives for a task (wall time, duration per trial, time to first token, output speed) beside its quality and cost, under the same model and effort.

## Kinds of work in swarm workflows
Use these names for `task_kind` where a source or a run lets you tell (else null): `plan` (design, specs), `implement` (code changes), `large-repo` (work in big codebases), `review` (code review, finding bugs), `verify` (checking claims or findings, refuting), `research` (lookups, reading, web), `extract` (pulling data out, classification, formatting), `judge` (ranking alternatives), `synthesize` (merging results, writing), `browser` (driving a browser), `general`.

## What swarm computes
A **board** is one benchmark in `models/boards.json`, with the exact benchmark and metric names it reads; a **cell** is one model id and effort on it. A row counts toward a cell only when its `benchmark` and `metric` match a board's names exactly and its `model_id` is set: copy those names from `{{work}}/prior/rows.jsonl` for a board that already exists, and say in `note` when a source has renamed one.

- **A cell keeps its measured values**: the score (in the board's unit), dollars and minutes for one task, and tokens. `buildMeasures` in `src/model-data.mjs` computes them; nothing is rounded to a 1 to 10 score for choosing (the old Q, E and S stay behind `swarm models --scores` and choose nothing).
- **Each effort is set against the same model's medium** on that board (`step`: the points gained, and what it multiplies the dollars and minutes by), and a cell another beats on every axis the board has, on the raw values, is `dominatedBy` that cell.
- **Boards have roles per kind of work.** Each board says which efforts it measured: `all`, `some` or `top`. A kind's `ladder` boards are that kind's work at every effort, with dollars and minutes, and **only they decide effort**; a kind with none uses `fallbackLadder`, the composite index. A `spot` board is that kind's work at top efforts only, or a few cells: it cross-checks which model, never which effort. A `near` board is another kind's work, shown for reference.
- **The guide's columns per kind**: **Start here** (the default model at medium unless the ladder board shows otherwise), **Step up when a miss is costly** (one level, with its gain over the cell it steps from and its price), **Cheaper, for routine or bulk** (cheaper or faster than the cell it stands in for), and **Does not pay**. A pick at xhigh or max carries a written reason (`because`) with its price, and the guide prints how many picks sit at each effort.

So **record every effort a source publishes, not only its headline effort**, with its cost and time beside each, under the same model and effort: a source that shows low to max for a model is what lets swarm say where more effort stops paying. The method in full is in `docs/DESIGN.md`, "Model research".

## Folder layout (the work folder is {{work}})
- `raw/<source>/`: the raw evidence you saved: page HTML, JSON responses, screenshots, video frames, transcripts, scripts you ran. Never commit these to a repository.
- `rows/<source>.jsonl`: every number you gathered, one JSON object per line (the row format below).
- `checks/<source>.jsonl` and `checks/<source>.md`: a checker's verdict per row, and its summary.
- `data/`: this run's merged, checked rows (built after the checks); they are imported into swarm's `models/data/` on a branch.
- `prior/rows.jsonl`: every earlier row, read only.
- `council1/`, `council2/`, `blind/`, `propose/`, `final/`: later steps. `keys/` holds what would unblind a step: never read it unless your task says so.

## The row format (one line of JSONL per number)
```json
{"id":"artificialanalysis.{{stamp}}-17","source":"artificialanalysis","url":"https://...","captured":"{{date}}","model_named":"<as the source writes it>","model_id":null,"effort":"max","metric":"cost per Intelligence Index task","value":26.54,"unit":"USD","better":"lower","benchmark":"Artificial Analysis Intelligence Index v5.0.1","task_kind":null,"evidence":"raw/artificialanalysis/<file>.html","how":"read","note":""}
```
- `id`: `<source>.<yyyymmdd>-<n>` with this run's date, unique. `model_named`: exactly as the source writes it. `model_id`: the catalog id only when certain, else null. `effort`: the effort or reasoning level the number was measured at, if the source says; else null.
- `value`: a number where the source gives one (else a short string); `unit`; `better`: `higher`, `lower` or null.
- `evidence`: the path under the work folder of the file that shows this number (a screenshot, the saved HTML or JSON, a video frame), so a checker can see it without going back to the web.
- `how`: `read` (copied from the source) or `computed` (you calculated it; say how in `note`).
- Record the source's test conditions in `note` when it states them (harness, scaffold, date, version, sample size).
- `source`: the key of the source the number comes from. A vendor's own price or plan-quota fact is `"source":"vendors"` in whichever step finds it, so `swarm models <id>` lists it.
- A number that changed since an earlier row: a new row, with the field `"replaces":"<earlier id>"` when it is the same measurement read again (the same model, effort, benchmark, metric and test conditions). The checker confirms that; the import then marks the earlier row superseded, and the new one is the value its cell uses. A result under other conditions (another harness, version, sample or date range) is a new row without `replaces`, with the difference in `note`: both then stand, as a conflict. Earlier rows are never edited or removed.

## The family of a row (set at the merge, on every row)
`family` says what the number is about, and swarm's lookups read it: a model counts as measured only when it has a `quality` row with its `model_id`, and `swarm models <id>` lists its `price` and `quota` rows. One of:
- `quota`: plan allowances, credits, weekly and 5-hour limits, usage against them, resets, tier quota multipliers.
- `price`: list API price per token (`USD/1M tokens`), discounts and multipliers on it.
- `meta`: dates, context and output limits, status or descriptive text, defaults, what an effort does.
- `time`: wall time, duration, latency, speed, time per task.
- `cost`: dollars per task, run, test or index run.
- `tokens`: tokens per task, test or turn.
- `ops`: counts of our own runs: failure, restart and retry rates, agent counts, turns, shares.
- `quality`: scores, pass and resolution rates, Elo, judge grades, places, findings.

The rule tries them in that order on the row's `metric` and `unit` and takes the first that fits; what none of the first seven claims is `quality`. It is `familyOf` in swarm's `src/model-data.mjs` (`node {{repo}}/src/model-data.mjs family --rows <file>` prints it per row), and the import applies it to a row that has no `family`. Because the last step is a default, check it: a number that is not a score must not end as `quality`. Where the rule is wrong for a row, set the right family and say so in `note`; where none fits, set `"family": null` and say why in `note` (the row is kept and counts toward no family).

## Rules
- **Never guess** a number, a model name or a mapping. If you cannot read it, say so. Label what you measured and what you inferred.
- **Flag, never drop.** If a number looks wrong, keep it and say why in `note` (or in your check verdict). Only Fitz decides to throw data away.
- **Browsers:** only headless (headless Chromium, Playwright, or `curl` to the JSON a page loads). Never open a visible window on Fitz's screen. Fitz's rule: browser work runs at medium effort or lower, so an agent above medium never drives a browser; if you are above medium and a page needs one, list it in your result's `needsBrowser`.
- **Read only** outside the work folder: never write to the swarm checkout `{{repo}}` (a builder works in its own worktree), `~/.claude*`, `~/.codex`, `~/.gemini`, `~/.config/muse`, `~/Bahamut` or `~/.local/state/swarm`. Never sign up for anything or use an API key.
- **Do not start other AI agents or send prompts to models** to measure them; this research reads published data and our own run records.
- Work efficiently: Fitz wants this done in hours. Do what your step asks thoroughly, and stop.
- Do not name your own model or vendor in anything you write for later steps (council members are judged blind).
