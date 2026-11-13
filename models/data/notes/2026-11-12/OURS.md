# Our own runs

What swarm's own run history (`~/.local/state/swarm/runs`, this machine only, captured 2026-11-12) says. Sources: `our-runs` (5,812 agents in 97 model/effort/kind groups, aggregated to 521 rows), `our-quality` (254 rows) and the 40-sample blind grading (`raw/our-quality/grades-a.jsonl`, `grades-b.jsonl`, joined with `keys/sample-key.json` here for the first time; graders never saw the key). All 521 our-runs and 253 of 254 our-quality rows were verified in full by a checker.

**Read the limits before the numbers.** Models were assigned to roles, not tested on the same tasks, and most agents come from a few runs of one project, so a model-versus-model comparison from run times is not valid (checks/our-runs.md). 52% of agents are cached replays counted once per replay. Our runs record **no dollars**: the only size measure is the median final-context token footprint per agent, which is not billed tokens, so no API-dollar figure is derived here (that would be a guess). Subscription quota use is not recorded per agent either; the vendors source holds the plan multipliers (Fast 2.5x/2x, Ultrafast 8x/6x on Codex) but no per-run quota.

## 1. Time and size per model, effort and task kind

Median wall time per agent (includes waiting and setup; not like-for-like), p90, median context tokens, failure and restart rate (operational only, says nothing about quality). `n` = terminal agents behind the time figures. Groups with n below 5 are not shown here (only in `data/rows.jsonl`). `unclassified` = the run record gave no task kind (the extractor infers kinds from the brief; 1,420 of 5,812 agents have none). Dollars: not recorded.

| Model | Effort | Kind | agents | n | median wall | p90 wall | median context tokens | failure % | restart % |
|---|---|---|---|---|---|---|---|---|---|
| `claude-fable-5-2` | high | implement | 140 | 137 | 51 min | 1.5 h | 311,494 | 0.0 | 0.0 |
| `claude-fable-5-2` | medium | plan | 9 | 9 | 32 min | 1.1 h | 201,201 | 0.0 | 0.0 |
| `claude-fable-5-2` | xhigh | unclassified | 5 | 5 | 16 min | 39 min | — | 0.0 | 0.0 |
| `claude-haiku-5-5` | low | unclassified | 37 | 37 | 19 s | 27 s | 49,742 | 0.0 | 0.0 |
| `claude-haiku-5-5` | low | general | 80 | 80 | 17 s | 71 s | 46,248 | 0.0 | 0.0 |
| `claude-haiku-5-5` | low | implement | 36 | 36 | 18 s | 33 s | 58,382 | 0.0 | 0.0 |
| `claude-haiku-5-5` | low | verify | 27 | 27 | 20 s | 25 s | 27,318 | 0.0 | 0.0 |
| `claude-opus-5-5` | — | implement | 30 | 30 | 34 min | 1.1 h | 403,924 | 0.0 | 0.0 |
| `claude-opus-5-5` | high | unclassified | 8 | 8 | 9 min | 23 min | 158,730 | 12.5 | 0.0 |
| `claude-opus-5-5` | high | implement | 320 | 318 | 24 min | 53 min | 260,584 | 0.0 | 0.3 |
| `claude-opus-5-5` | high | verify | 8 | 8 | 16 min | 58 min | 225,510 | 0.0 | 0.0 |
| `claude-opus-5-5` | medium | implement | 22 | 22 | 18 min | 41 min | 179,706 | 0.0 | 0.0 |
| `claude-opus-5-5` | xhigh | unclassified | 14 | 11 | 17 min | 31 min | 215,081 | 9.1 | 0.0 |
| `claude-opus-5-5` | xhigh | implement | 10 | 10 | 52 min | 1.1 h | 325,591 | 20.0 | 0.0 |
| `claude-sonnet-5-5` | high | unclassified | 72 | 72 | 5 min | 12 min | 148,332 | 0.0 | 0.0 |
| `claude-sonnet-5-5` | high | research | 12 | 12 | 4 min | 10 min | 130,988 | 0.0 | 0.0 |
| `claude-sonnet-5-5` | high | verify | 71 | 71 | 2 min | 4 min | 78,340 | 0.0 | 0.0 |
| `claude-sonnet-5-5` | low | unclassified | 770 | 769 | 3 min | 48 min | 50,621 | 0.0 | 0.0 |
| `claude-sonnet-5-5` | low | general | 1855 | 1833 | 47 s | 50 min | 43,927 | 0.0 | 0.0 |
| `claude-sonnet-5-5` | medium | research | 5 | 5 | 2 min | 9 min | 83,837 | 0.0 | 0.0 |
| `gpt-6-astra` | high | unclassified | 14 | 13 | 6 min | 14 min | 135,296 | 0.0 | 0.0 |
| `gpt-6-astra` | high | implement | 6 | 5 | 4 min | 1.1 h | 94,924 | 0.0 | 0.0 |
| `gpt-6-astra` | xhigh | implement | 21 | 21 | 25 min | 38 min | 168,088 | 0.0 | 0.0 |
| `gpt-6.1-sol` | high | unclassified | 17 | 16 | 13 min | 49 min | 137,703 | 6.2 | 6.2 |
| `gpt-6.1-sol` | high | implement | 672 | 664 | 21 min | 47 min | 159,032 | 0.0 | 0.0 |
| `gpt-6.1-sol` | medium | unclassified | 12 | 12 | 40 s | 65 s | 93,328 | 0.0 | 0.0 |
| `gpt-6.1-terra` | low | unclassified | 7 | 7 | 21 s | 27 s | 27,886 | 0.0 | 0.0 |
| `gpt-6.1-terra` | max | unclassified | 404 | 400 | 6 min | 8 min | 155,597 | 0.0 | 0.0 |
| `gpt-6.1-terra` | max | review | 201 | 201 | 13 min | 19 min | 275,018 | 0.0 | 0.0 |
| `gpt-6.1-terra` | max | verify | 789 | 785 | 8 min | 11 min | 197,185 | 0.1 | 0.1 |
| `gemini-3.8-flash-low` | low | unclassified | 15 | 12 | 35 s | 48 s | 9,998 | 8.3 | 25.0 |
| `muse-ember-1.0` | low | unclassified | 10 | 9 | 24 s | 52 s | 30,016 | 11.1 | 22.2 |

56 model/effort/kind groups have fewer than 5 terminal agents and are only in `data/rows.jsonl`. Not models: `agy`, `agy-review`, `muse`, `muse-review` (custom runners that record no model) and two deliberate invalid-model probes (`gemini-0-bogus-medium`, `muse-bogus-1.0`).

Known confounds in these numbers (checker): tiers pooled (gpt-6.1-sol high: ultrafast median 933 s, n=198; standard 1,313 s, n=137; unrecorded 1,426 s, n=350); claude-sonnet-5-5 low is mostly "waiting/monitor" stub agents (1,855 general + 770 unclassified), so its low time and tokens say nothing about quality; gpt-6.1-terra max is verify/review work, gpt-6.1-sol high is implement; Claude efforts are the requested ones (no ranEffort recorded); claude-opus-4-8 rows (5) likely a misbinding of a requested Fable 5.1.

## 2. Quality signals from our own runs (`our-quality`)

None of these reads quality from speed, cost or completion. They are small, project-specific observations from Swarm's own history:

- **Head-to-head places** (53 entries across the judged sets; place 1 is best): model and effort are confounded inside each set, three sets pit two samples of the same model against each other, and several sets use a judge of the same model as one of the entries (fable-5-2 high judge ranked its own model first, rows 51/52). Mean place by model and effort (n entries, lower is better):

| Model | Effort | entries | mean place | places |
|---|---|---|---|---|
| `claude-haiku-5-5` | low | 2 | 1.00 | 1 1 |
| `claude-fable-5-2` | medium | 1 | 1.00 | 1 |
| `gpt-6.1-sol` | medium | 6 | 1.33 | 1 1 1 1 2 2 |
| `gpt-6.1-terra` | max | 9 | 1.67 | 1 1 1 1 1 1 2 2 5 |
| `gpt-6.1-terra` | low | 5 | 1.80 | 1 2 2 2 2 |
| `gpt-6-astra` | medium | 8 | 2.00 | 1 1 2 2 2 2 3 3 |
| `claude-opus-5-5` | medium | 2 | 2.00 | 2 2 |
| `gpt-6-astra` | xhigh | 2 | 2.00 | 1 3 |
| `gemini-4-carbon-high` | high | 1 | 2.00 | 2 |
| `claude-fable-5-1` | medium | 5 | 2.80 | 2 2 3 3 4 |
| `claude-fable-5-1` | xhigh | 1 | 3.00 | 3 |
| `claude-opus-5-5` | high | 5 | 3.20 | 1 3 4 4 4 |
| `gpt-6.1-sol` | high | 5 | 3.60 | 2 3 4 4 5 |
| `claude-opus-5-5` | xhigh | 1 | 4.00 | 4 |

  Row 47 (a `plan:sol` entry): state says terra low, the screen says sol xhigh; it has `model_id` null and is excluded from this table.

- **Review findings acknowledged fixed** (121 findings across 22 packages: critical 87, major 29, minor 5): reviewer findings accepted as fixed by a follow-up worker, all attributed to the author model (always Opus 5.5), so they carry no cross-model signal and are not defect-rate evidence.
- **Finder / validator counts** (one validator or triage per set, different rubrics: not a precision estimate for any model):

| Run | Model | Effort | reported | confirmed | not-a-defect / refuted | preference | already known / duplicate | owner decision |
|---|---|---|---|---|---|---|---|---|
| wf_07f3592704c2 | `muse-wonder-full-1.0` | high | 5 | 0 | 1 | 3 | 1 | — |
| wf_07f3592704c2 | `gemini-4-carbon-high` | high | 16 | 5 | 3 | 8 | 0 | — |
| wf_bc26971308cf | `claude-fable-5-2` | xhigh | 24 | 17 | 0 | — | 1 | 6 |
| wf_bc26971308cf | `gpt-6-astra` | xhigh | 7 | 6 | 0 | — | 0 | 1 |

- **Retries** (43 cohorts): operational (stalls, infrastructure), not evidence an answer was wrong; 21 of 43 cohorts were still running or killed at capture.
- Models with **no** quality signal here beyond retries: Sonnet 5.5 (low 1,126 and high 118 complete agents), Haiku 5.5 (76), Gemini 3.8 Flash low/medium, Muse Ember, Sol medium, Terra low, Astra medium. Cheap-and-fast for these is **unknown quality**.

## 3. Blind grades: two graders, 40 samples

Each grader scored every sample 1 to 5 on four dimensions: **asked** (did it do what the prompt asked), **correct**, **complete**, **precise**. Model, vendor and run names were masked. The 40 samples were chosen deterministically, not at random: 5 helper-feature finders, 5 design proposals, 8 judges of those, 16 description-tournament entries, 3 panel implementations, 1 documentation verifier, 2 synthesizers; 6 task kinds, 17 model/effort combinations, all from the Swarm project. The Carbon sample's model comes from the saved screen, not run state (checker). Strata are thin; **this cannot rank models**.

### Agreement between the two graders

| Dimension | exact match | within 1 point | grader A mean | grader B mean | Pearson r | weighted kappa |
|---|---|---|---|---|---|---|
| asked | 65% | 100% | 4.67 | 4.62 | 0.54 | 0.54 |
| correct | 55% | 95% | 4.67 | 4.25 | 0.38 | 0.30 |
| complete | 38% | 98% | 4.42 | 4.62 | -0.05 | -0.05 |
| precise | 57% | 90% | 4.47 | 4.03 | 0.46 | 0.36 |
| mean of four | | | 4.56 | 4.38 | 0.34 | |

On the per-sample mean grade, the graders' Pearson r is 0.34 and Spearman rank correlation 0.26; they differ by a full point or more on 3 of 40 samples. Grader A is more lenient on correct (+0.42) and precise (+0.45); on **complete** they do not agree at all (r = -0.05, exact match 38%). Both give almost every sample 4 or 5 (ceiling effect), so differences between models of the size seen here are inside the graders' disagreement.

### Grades per model and effort

Means over samples in the stratum; A and B are the two graders' mean of the four dimensions; `both` is their average; `|A-B|` is the mean absolute gap on the per-sample mean. Sorted by `both`. n below 3 is marked `*` and must not be read as a ranking.

| Model | Effort | n samples | kinds | A | B | both | |A-B| | asked | correct | complete | precise |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `gpt-6.1-sol` | medium | 6 | synthesize 4, judge 2 | 4.79 | 4.92 | 4.85 | 0.21 | 5.00 | 4.92 | 4.58 | 4.92 |
| `claude-opus-5-5` | xhigh | 1* | review 1 | 5.00 | 4.50 | 4.75 | 0.50 | 5.00 | 5.00 | 4.50 | 4.50 |
| `gpt-6-astra` | xhigh | 1* | implement 1 | 4.75 | 4.75 | 4.75 | 0.00 | 5.00 | 4.00 | 5.00 | 5.00 |
| `gpt-6.1-terra` | low | 4 | synthesize 2, judge 2 | 4.69 | 4.75 | 4.72 | 0.19 | 5.00 | 4.75 | 4.50 | 4.62 |
| `gpt-6.1-sol` | xhigh | 1* | review 1 | 4.50 | 4.75 | 4.62 | 0.25 | 5.00 | 5.00 | 4.00 | 4.50 |
| `claude-fable-5-2` | high | 1* | review 1 | 5.00 | 4.25 | 4.62 | 0.75 | 5.00 | 4.50 | 4.50 | 4.50 |
| `claude-fable-5-2` | medium | 1* | implement 1 | 5.00 | 4.25 | 4.62 | 0.75 | 4.50 | 4.50 | 4.50 | 5.00 |
| `gpt-6-astra` | high | 1* | review 1 | 4.75 | 4.25 | 4.50 | 0.50 | 5.00 | 4.50 | 4.50 | 4.00 |
| `claude-sonnet-5-5` | high | 1* | verify 1 | 4.75 | 4.25 | 4.50 | 0.50 | 4.50 | 5.00 | 4.50 | 4.00 |
| `gpt-6.1-sol` | high | 3 | judge 2, plan 1 | 4.33 | 4.58 | 4.46 | 0.25 | 4.50 | 4.67 | 4.33 | 4.33 |
| `claude-opus-5-5` | high | 5 | synthesize 2, judge 2, plan 1 | 4.90 | 3.95 | 4.43 | 0.95 | 4.80 | 4.10 | 4.60 | 4.20 |
| `gpt-6.1-terra` | max | 3 | judge 1, review 1, plan 1 | 4.25 | 4.58 | 4.42 | 0.33 | 4.67 | 4.50 | 4.50 | 4.00 |
| `gpt-6-astra` | medium | 2* | judge 1, plan 1 | 4.25 | 4.50 | 4.38 | 0.25 | 4.25 | 4.50 | 4.50 | 4.25 |
| `claude-opus-5-5` | medium | 4 | synthesize 2, judge 2 | 4.50 | 4.12 | 4.31 | 0.38 | 4.25 | 4.50 | 4.88 | 3.62 |
| `claude-haiku-5-5` | low | 2* | synthesize 1, judge 1 | 4.12 | 4.25 | 4.19 | 0.12 | 4.25 | 4.25 | 4.50 | 3.75 |
| `claude-fable-5-1` | medium | 3 | plan 1, judge 2 | 4.42 | 3.58 | 4.00 | 0.83 | 4.33 | 3.50 | 4.50 | 3.67 |
| `gemini-4-carbon-high` | high | 1* | implement 1 | 3.00 | 3.75 | 3.38 | 0.75 | 3.50 | 3.50 | 3.50 | 3.00 |

### Per model (efforts pooled)

| Model | n samples | A | B | both | |A-B| |
|---|---|---|---|---|---|
| `gpt-6.1-sol` | 10 | 4.62 | 4.80 | 4.71 | 0.23 |
| `claude-fable-5-2` | 2* | 5.00 | 4.25 | 4.62 | 0.75 |
| `gpt-6.1-terra` | 7 | 4.50 | 4.68 | 4.59 | 0.25 |
| `gpt-6-astra` | 4 | 4.50 | 4.50 | 4.50 | 0.25 |
| `claude-sonnet-5-5` | 1* | 4.75 | 4.25 | 4.50 | 0.50 |
| `claude-opus-5-5` | 10 | 4.75 | 4.08 | 4.41 | 0.68 |
| `claude-haiku-5-5` | 2* | 4.12 | 4.25 | 4.19 | 0.12 |
| `claude-fable-5-1` | 3 | 4.42 | 3.58 | 4.00 | 0.83 |
| `gemini-4-carbon-high` | 1* | 3.00 | 3.75 | 3.38 | 0.75 |

Do the two graders rank the models the same way? Spearman correlation of the per-model means: 0.28 over 9 models (models with fewer than 3 samples included).

### Grades per task kind

| Kind | n samples | A | B | both |
|---|---|---|---|---|
| implement | 3 | 4.25 | 4.25 | 4.25 |
| judge | 15 | 4.67 | 4.45 | 4.56 |
| plan | 5 | 4.20 | 4.05 | 4.12 |
| review | 5 | 4.70 | 4.40 | 4.55 |
| synthesize | 11 | 4.59 | 4.48 | 4.53 |
| verify | 1 | 4.75 | 4.25 | 4.50 |

### Largest disagreements (per-sample mean gap)

| Sample | Model | Effort | Kind | A | B | grader reasons differ on |
|---|---|---|---|---|---|---|
| 28 | `claude-opus-5-5` | high | judge | 5 5 4 5 | 4 2 4 2 | correct, precise |
| 40 | `claude-fable-5-1` | medium | judge | 5 5 5 5 | 4 3 4 3 | correct, precise |
| 20 | `claude-opus-5-5` | high | plan | 5 4 5 5 | 4 3 4 3 | precise |
| 3 | `gpt-6.1-terra` | max | judge | 4 4 4 4 | 5 5 5 4 | gap under 2 on each dimension |
| 9 | `claude-opus-5-5` | high | judge | 5 5 5 5 | 5 4 4 4 | gap under 2 on each dimension |
| 13 | `claude-fable-5-1` | medium | plan | 5 4 5 4 | 4 3 5 3 | gap under 2 on each dimension |

Dimension order in the A and B columns: asked, correct, complete, precise.

### What the grades do and do not show

- They are two model graders on 40 purposive samples; ties and ceiling effects dominate. A model with a lower mean here is not shown to be worse; only that the graders marked specific outputs down (reasons are in the grade files).
- Strata with n of 1 or 2 (Fable 5.2 has 3 samples in two efforts, Gemini 1, Muse none, Opus 5.5 xhigh 1) say nothing about the model.
- Grading inputs are redacted briefs and results; runtime behaviour, screenshots and the full historical repositories were not available to the graders, so "correct" was judged from the supplied material only.
