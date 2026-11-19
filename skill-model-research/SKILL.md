---
name: swarm-model-research
description: Re-run swarm's model research for new or unmeasured models (gather and check benchmark, price, speed and own-run data per source, import it into swarm's models/data on a branch, and update the model picks leads read), with the swarm workflow models/research/model-research.js. Use when the user invokes /swarm-model-research ($swarm-model-research), when swarm's nightly notice says a new model has no performance data and the user asks to gather it, or when the user asks to refresh swarm's model data or picks. Not for choosing a model for one step: that is in `swarm --skill`.
---

# swarm-model-research

This re-runs the research behind the model guide in `swarm --skill` ("Choosing the model and effort for each step").
It runs as a swarm workflow, so run it as you would any (the `swarm` skill: `swarm --skill` says how to start, wait
for `<swarm:end>` and recover). It ends on a branch of swarm and never merges, pushes or installs: Fitz approves the
merge.

`S` below is swarm's main checkout: `S=$(dirname "$(dirname "$(readlink -f "$(command -v swarm)")")")`.

## 1. The scope

```
swarm models --gaps
node "$S/models/research/prepare.mjs" --work <folder> [--models <id,id>|unmeasured] [--depth data|update|council] [--sources <key,key>] [--own-evals <dir>]
```

- With no `--models`, the scope is every listed model the catalog first saw after the data's date. Exit 3 means
  nothing to do: tell the user what it printed and stop; start nothing.
- `--models unmeasured`: every listed model with no quality row. `--models <ids>`: exactly those (catalog ids).
- `--depth update` (the default): gather, check, import, then one proposal to the picks and the guide, checked by
  another vendor; only the changes both agree on are applied. The proposal follows the guide's method: effort is
  decided only on boards that measured every effort, each kind starts at the default model at medium, and a pick at
  xhigh or max needs a written reason; the verifier refuses an effort raised without a measured gain. `data`: the rows
  only: `models/picks.json`, `models/guide.md` and the guide in `docs/authoring/models.md` (with the generated
  `docs/AUTHORING.md`) stay byte for byte, and what the new rows would move in the picks is flagged in the result (a
  later `update` run reviews it). `council`: four models analyse, a second research round, four designs ranked blind,
  one decision. Run `council` only when the user asks for it.
- `--sources`: some of `slopalytics`, `video`, `artificialanalysis`, `benchmarks`, `vendors`, `our-runs`,
  `our-quality` (default all of these), and `own-evals`, which is gathered only when named: our own eval's rows
  (`<eval>/out/`, written by its `rows.mjs`; `--own-evals <dir>` names the eval folder, by default
  `~/.local/share/agent-work/swarm-model-evals/eval`). Its gatherer copies the rows under this run's date, and its
  checker, of another vendor, re-runs the eval's scorers on the raw returns, so run it only while no eval agent is
  running, and only with the eval's answer keys unlocked (`node keys.mjs status` in the eval folder says `"keys":
  true`; if not, ask the user to run `node keys.mjs unlock` there): locked, the checker writes no verdicts and the
  rows count toward nothing (D125). Its rows cover the eval's own cells, so give `--models` the models they hold,
  `jq -r 'select(.model_id) | .model_id' <eval>/out/*.jsonl | awk '!s[$0]++' | paste -sd,`; with no `--models` the
  proposal would look at the catalog's newest models instead.

**Each step's model and effort come from the guide's current picks** for its kind of work (Fitz, stated, 2026-11-18;
D138): `DEFAULT_ROLES` in `model-research.js` maps each step to a kind and a column of `models/picks.json`, and the
preparer resolves them with D132's newer models and `keep`. It prints each step's picks line on stderr (`role
propose: plan start: claude-fable-5-2 medium`), and `flagged: role ...: fallback ...` where the picks have no such
cell; the args hold the result, so a resume replays it. Show the user those lines with the scope. To run a step on
something else, `--roles '<json>'` replaces that step's options, in the shape the args show (`{"merge":{"model":"...",
"effort":"..."}}`; `build`, `cleanup` and `splice` take `{"opts":{...},"coauthor":"Name <address>"}`; the council a
list of `{"key":...,"opts":{...}}`); the step keeps its kind. Never hard-code a model in the script: change the picks,
or override one run with `--roles`.

**Our own eval runs its blocks in parallel unless an account is reserved for it** (Fitz, stated, 2026-11-18: "if were
not reserving an account for evals run parallel"; D133). To measure a model the eval has no cell for, its driver runs
the new cells' blocks (`drive.mjs fill --cells`). Scores, dollars and minutes come from each agent's own tokens and
clock; only the quota-draw reading needs one block at a time, and only on an account kept for the eval alone. On the
pool, or with no account paused, every reading is unisolated anyway: run every block at once. Never pause an account
to get that isolation.

Show the user the models, sources and depth it chose, and the steps' model lines, in one short list, then go on.

## 2. The work folder

```
agent-work own swarm-model-research-<YYYY-MM-DD>          # <folder> is ~/.local/share/agent-work/swarm-model-research-<date>
ARGS=$(node "$S/models/research/prepare.mjs" --work <folder> <the same options as in 1>)
node "$S/models/research/prepare.mjs" brief --args "$ARGS"   # writes <folder>/BRIEF.md
cp "$S/models/catalog.json" <folder>/catalog.json
node "$S/src/model-data.mjs" export --to <folder>/prior/rows.jsonl   # makes <folder>/prior/
```

Write `<folder>/request.md`: the user's own words for this run, verbatim, and the scope from step 1. Every agent reads
it with `BRIEF.md`. Name any video or page the user pointed at there; the gatherers take their sources from it.

## 3. Run it

```
swarm check "$S/models/research/model-research.js"
swarm run "$S/models/research/model-research.js" --args "$ARGS"
```

Then wait for `<swarm:end>` as for any run. At `update`, after the gathering, each kind of work is proposed and
verified at once and the picks are spliced in by code (D135): that part is estimated at under an hour, against
about two before, until a run measures it. `council` takes longer. The import builder takes
its own worktree of `$S`; every other agent works in `<folder>`.

## 4. Report

The result has `branch`, `worktree`, `rowsAdded`, `picksChanged`, `questions`, `flagged` and `efforts`. Tell the user,
briefly: the rows added per source, earlier rows a new row replaced (`imported.superseded`), what was flagged, the
picks per effort before and after the run (`efforts.before` and `efforts.after`, each the guide's line "The table's N
picks by effort: ...", as printed; a rise in xhigh or max picks is flagged, never blocked), the picks that changed,
scores the new rows moved (`imported.scoresMoved`; at depth `data` they are not applied), the questions for them, and
whether the guide's update was put off (a `flagged` line starting "the guide was not updated": the new rows make a pick
fail a check that no agreed change settles, so the rows are imported and the guide is as it was; each such check is
among the questions), and the change to the guide (`git -C <worktree> diff main -- docs/authoring/models.md`; the
generated `docs/AUTHORING.md` moves with it). The branch is merged only after the user approves; do not merge, push
or install it yourself.
