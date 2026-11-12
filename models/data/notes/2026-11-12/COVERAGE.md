# Coverage: catalog models x efforts against metric families

Built from `data/rows.jsonl` (94,402 rows; 85,626 carry a catalog `model_id`, 8,776 do not) and `catalog.json` (claude 2.1.322, codex 0.167.2, agy 1.5.7, muse 1.4.15). Cells are **row counts** with the source letters and counts in brackets. `—` means no row at all: a gap, not a zero measurement.

Sources: AA = artificialanalysis, BM = benchmarks (Terminal-Bench, Vals, SWE boards, vendor model cards ...), OQ = our-quality, OR = our-runs, SL = slopalytics, VE = vendors (prices, plans, limits), VI = video (Theo, task-kind mostly `large-repo`/`review`/`plan`), VB = video-browser, R2-browser / R2-jve / R2-native / R2-own / R2-quota / R2-theo = round-2 gatherer files of the same names (rows/r2-*.jsonl; the Bug Hunt merge fix and saved-cost extraction rows keep their original source names AA, BM and VE).

Metric families (assigned by `scripts/merge_rows.py`, stored as `family` on every row): **price** = list API price per token (model-level; it applies to every effort, so it sits on the `(effort not stated)` line); **measured $** = dollars per task, run, test or index run; **tokens/quota** = tokens per task/test/turn, plan allowance, credits, Fast/Ultrafast quota multipliers, weekly-limit shares; **time** = wall time, time per task, speed, latency; **quality** = scores, pass rates, Elo, judge grades, place, findings (split by `task_kind`, `unspecified` = the source gives no kind). Rows of family `meta` (dates, context limits, status text) and `ops` (our failure/retry/agent counts, turn shares) are in `data/rows.jsonl` but not in the matrix.

Read this first:

- A count says rows exist, not that they are comparable. Most quality rows are different benchmarks, harnesses and dates (see CONFLICTS.md). A model with `—` in quality has **unknown quality**, never good quality.
- `our-runs` rows are group aggregates (one row per metric per model/effort/kind group), so its count is rows, not agents; agent counts are in OURS.md. The round-1 `our-runs` rows carry no quality signal and no dollars; the round-2 `R2-own` rows add matched same-unit comparisons and graded outcomes, and `R2-quota` rows add billed tokens and computed dollars/credits per agent group (see ROUND2.md).
- Rows whose effort is not in the catalog list for that model (e.g. `none`, or `xhigh` on a model whose catalog efforts stop at `max`) are shown on their own `(effort ... not in catalog)` line, never folded into a real level.
- Checking: AA 14,953 rows (ok 7346, unchecked 7600, unverifiable 7); BM 73,029 rows (ok 72887, unverifiable 128, wrong 14); OQ 254 rows (ok 253, unverifiable 1); OR 521 rows (ok 521); R2-browser 15 rows (ok 12, wrong 3); R2-jve 214 rows (ok 206, wrong 8); R2-native 54 rows (ok 35, unverifiable 14, wrong 5); R2-own 1,730 rows (ok 1703, unverifiable 26, wrong 1); R2-quota 374 rows (ok 333, unverifiable 25, wrong 16); R2-theo 55 rows (ok 47, unverifiable 7, wrong 1); SL 1,931 rows (ok 1584, wrong 347); VE 1,013 rows (ok 1008, unverifiable 2, wrong 3); VI 253 rows (ok 249, unverifiable 4); VB 6 rows (ok 6). Round-1 AA was sampled (1,060 of 8,660 rows); every round-2 row has a verdict. Rows marked unchecked still need an independent check.
- Quality counts include rows a checker marked `wrong` (value kept, correction beside it in `corrected`).

- The original Bug Hunt score set contains 133 rows: 89 current entries and 44 superseded receipts. Both are kept and flagged. New board, individual-run and repo-leg rows overlap those entries and each other: row counts are not independent samples. The metrics include false fixes and unplanted extras, which are not the planted-bug score.

## 1. Quality by task kind, per model (all efforts pooled; listed models)

Counts of quality rows. This is the "which model is good at which kind of work" view: an empty cell is a question no source answers for that model.

| Model | Runner | plan | implement | large-repo | review | verify | research | extract | judge | synthesize | browser | general | unspecified | all |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `claude-fable-5` | claude | — | 654 | 1 | 44 | 2 | 30 | — | — | 13 | — | 14 | 201 | 959 |
| `claude-fable-5-1` | claude | 23 | 669 | 13 | 120 | 5 | 59 | 4 | 17 | 83 | 4 | 47 | 367 | 1411 |
| `claude-fable-5-2` | claude | 5 | 131 | 17 | 223 | 6 | 63 | 4 | 2 | 83 | 4 | 45 | 361 | 944 |
| `claude-haiku-5-5` | claude | 1 | 649 | 6 | 168 | 13 | 61 | 4 | 9 | 93 | 2 | 37 | 371 | 1414 |
| `claude-mythos-5-1` | claude | — | — | — | — | — | — | — | — | — | — | 2 | — | 2 |
| `claude-mythos-5-2` | claude | — | 1 | — | — | — | 1 | — | — | — | — | 2 | — | 4 |
| `claude-opus-4-6` | claude | — | 15 | — | — | 2 | — | — | — | — | — | 3 | — | 20 |
| `claude-opus-4-7` | claude | — | 5 | — | — | 2 | 1 | — | — | — | — | 7 | — | 15 |
| `claude-opus-4-8` | claude | — | 623 | — | 48 | 2 | 3 | — | — | 13 | — | 7 | 19 | 715 |
| `claude-opus-5` | claude | — | 2929 | — | 89 | 3 | 35 | — | — | 67 | 2 | 18 | 283 | 3426 |
| `claude-opus-5-5` | claude | 28 | 1332 | 20 | 375 | 10 | 67 | 4 | 36 | 120 | 8 | 56 | 381 | 2437 |
| `claude-sonnet-4-6` | claude | — | 13 | — | — | 1 | — | — | — | — | — | 5 | — | 19 |
| `claude-sonnet-5` | claude | — | 2883 | — | 44 | 2 | 6 | — | — | 65 | 1 | 14 | 65 | 3080 |
| `claude-sonnet-5-5` | claude | 1 | 643 | 14 | 284 | 15 | 65 | 4 | — | 80 | 1 | 56 | 379 | 1542 |
| `gpt-5.5` | codex | — | 55 | — | — | — | — | — | — | 42 | — | 7 | 71 | 175 |
| `gpt-5.6-luna` | codex | — | 3445 | — | 157 | 1 | 7 | — | — | 67 | — | 8 | 102 | 3787 |
| `gpt-5.6-sol` | codex | — | 3478 | 1 | 133 | 2 | 31 | — | — | 65 | 2 | 16 | 280 | 4008 |
| `gpt-5.6-terra` | codex | 1 | 3452 | — | 89 | 2 | 8 | 4 | — | 72 | 2 | 19 | 152 | 3801 |
| `gpt-6-astra` | codex | 29 | 2901 | 19 | 198 | 6 | 66 | 4 | 9 | 83 | 10 | 46 | 388 | 3759 |
| `gpt-6-luna` | codex | 1 | 607 | 6 | 154 | 7 | 36 | 4 | — | 80 | 1 | 39 | 181 | 1116 |
| `gpt-6-sol` | codex | — | 578 | — | 154 | 2 | 16 | — | — | 67 | — | 15 | 94 | 926 |
| `gpt-6.1-sol` | codex | 21 | 722 | 17 | 287 | 6 | 36 | 4 | 35 | 124 | 1 | 23 | 201 | 1477 |
| `gpt-6.1-terra` | codex | 32 | 43 | 12 | 812 | 158 | 35 | 5 | 26 | 104 | 1 | 21 | 193 | 1442 |
| `claude-opus-5-5-high` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `claude-opus-5-5-low` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `claude-opus-5-5-medium` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `claude-sonnet-5-5-high` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `claude-sonnet-5-5-low` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `claude-sonnet-5-5-medium` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `gemini-3.8-flash-high` | agy | — | 21 | — | 51 | 2 | 11 | — | — | 15 | — | 10 | 44 | 154 |
| `gemini-3.8-flash-low` | agy | — | 2 | — | — | — | 1 | — | — | 13 | — | — | 31 | 47 |
| `gemini-3.8-flash-medium` | agy | — | 17 | — | — | — | 5 | — | — | 15 | — | 3 | 37 | 77 |
| `gemini-4-argon-high` | agy | — | 575 | 8 | 55 | 2 | 10 | — | — | 15 | — | 10 | 39 | 714 |
| `gemini-4-argon-low` | agy | — | 3 | — | 51 | — | — | — | — | — | — | — | — | 54 |
| `gemini-4-argon-medium` | agy | — | 5 | — | 51 | — | — | — | — | — | — | 1 | — | 57 |
| `gemini-4-carbon-high` | agy | — | 581 | — | 61 | 2 | 5 | — | — | 15 | — | 10 | 31 | 705 |
| `gemini-4-carbon-low` | agy | — | 7 | — | — | — | 5 | — | — | 12 | — | 3 | 25 | 52 |
| `gemini-4-carbon-medium` | agy | — | 8 | — | 36 | — | 5 | — | — | 12 | — | 3 | 26 | 90 |
| `gpt-oss-120b-medium` | agy | — | — | — | — | — | — | — | — | — | — | — | — | — |
| `muse-ember-1.0` | muse | — | 18 | 6 | — | 4 | 10 | — | — | 24 | — | 11 | 62 | 135 |
| `muse-spark-1.2` | muse | — | 48 | — | 44 | — | 26 | — | — | 13 | — | 6 | 197 | 334 |
| `muse-spark-1.3` | muse | 1 | 625 | — | 291 | — | 42 | 4 | — | 33 | 1 | 12 | 247 | 1256 |
| `muse-wonder-1.0` | muse | 1 | 588 | 15 | 14 | 5 | 19 | 4 | — | 32 | 1 | 15 | 62 | 756 |
| `muse-wonder-full-1.0` | muse | — | 573 | 9 | 21 | 1 | 5 | — | — | 15 | — | 10 | 35 | 669 |

Not in the counts above: the 40 blind-graded samples of our own outputs (OURS.md, section 3; grades are not stored as rows). Samples per model and task kind:

| Model | plan | implement | review | verify | judge | synthesize | all |
|---|---|---|---|---|---|---|---|
| `claude-opus-5-5` | 1 | — | 1 | — | 4 | 4 | 10 |
| `gpt-6.1-sol` | 1 | — | 1 | — | 4 | 4 | 10 |
| `gpt-6.1-terra` | 1 | — | 1 | — | 3 | 2 | 7 |
| `gpt-6-astra` | 1 | 1 | 1 | — | 1 | — | 4 |
| `claude-fable-5-1` | 1 | — | — | — | 2 | — | 3 |
| `claude-haiku-5-5` | — | — | — | — | 1 | 1 | 2 |
| `claude-fable-5-2` | — | 1 | 1 | — | — | — | 2 |
| `claude-sonnet-5-5` | — | — | — | 1 | — | — | 1 |
| `gemini-4-carbon-high` | — | 1 | — | — | — | — | 1 |

## 2. Model x effort against metric families (listed models)

### claude

| Model | Effort | $ price | $ measured | tokens / quota | time | quality (n, sources: kinds) |
|---|---|---|---|---|---|---|
| `claude-fable-5` | low | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-fable-5` | medium | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-fable-5` | high | — | 12 (BM12) | 17 (BM17) | 11 (BM11) | 44 (BM40 R2-jve4): review 22, implement 11, general 8, verify 2, research 1 |
| `claude-fable-5` | xhigh | — | 5 (BM5) | 7 (BM7) | 4 (BM4) | 12 (BM12): implement 11, general 1 |
| `claude-fable-5` | max | 13 (AA11 SL2) | 19 (BM17 AA2) | 17 (BM17) | 20 (BM12 AA8) | 309 (BM276 AA33): unspecified 201, implement 45, research 27, review 22, synthesize 13, general 1 |
| `claude-fable-5` | (effort not stated) | 10 (VE6 SL4) | 186 (BM185 SL1) | 187 (BM185 SL2) | 186 (BM185 SL1) | 572 (BM572): implement 567, research 2, general 2, large-repo 1 |
| `claude-fable-5-1` | low | 13 (AA11 SL2) | 72 (AA60 BM8 SL4) | 46 (AA32 BM10 SL4) | 38 (AA28 BM8 SL2) | 88 (AA62 BM24 SL2): unspecified 35, review 22, synthesize 15, implement 9, research 5, general 2 |
| `claude-fable-5-1` | medium | 13 (AA11 SL2) | 72 (AA60 BM8 SL4) | 46 (AA32 BM10 SL4) | 44 (AA28 BM8 OR6 SL2) | 125 (AA62 R2-own32 BM24 OQ5 SL2): unspecified 36, review 22, plan 19, judge 17, synthesize 15, implement 9, research 5, general 2 |
| `claude-fable-5-1` | high | 13 (AA11 SL2) | 72 (AA60 BM8 SL4) | 46 (AA32 BM10 SL4) | 40 (AA28 BM8 OR2 SL2) | 102 (AA62 BM26 R2-own7 OQ4 SL2 R2-jve1): unspecified 38, review 30, synthesize 15, implement 11, research 6, general 2 |
| `claude-fable-5-1` | xhigh | 13 (AA11 SL2) | 73 (AA60 BM9 SL4) | 46 (AA32 BM10 SL4) | 40 (AA28 BM8 OR2 SL2) | 94 (AA62 BM26 SL2 R2-own2 VI1 OQ1): unspecified 35, review 22, synthesize 15, implement 11, research 5, general 3, plan 3 |
| `claude-fable-5-1` | max | 13 (AA11 SL2) | 261 (BM196 AA60 SL4 VI1) | 228 (BM191 AA32 SL4 VI1) | 222 (BM191 AA28 SL2 VI1) | 919 (BM843 AA68 R2-jve3 VI3 SL2): implement 609, unspecified 223, research 33, review 22, synthesize 15, general 11, large-repo 4, verify 2 |
| `claude-fable-5-1` | (effort not stated) | 10 (VE6 SL4) | 8 (BM6 R2-quota1 SL1) | 8 (BM4 SL2 R2-quota2) | 6 (BM4 SL1 VI1) | 83 (BM64 R2-theo8 R2-jve8 VI3): general 27, implement 20, large-repo 9, synthesize 8, research 5, browser 4, extract 4, verify 3, review 2, plan 1 |
| `claude-fable-5-2` | low | 13 (AA11 SL2) | 75 (AA60 BM11 SL4) | 56 (AA32 BM20 SL4) | 39 (AA28 BM9 SL2) | 96 (AA61 BM33 SL2): unspecified 34, review 29, synthesize 15, implement 9, research 5, general 4 |
| `claude-fable-5-2` | medium | 13 (AA11 SL2) | 78 (AA60 BM11 SL4 R2-quota3) | 65 (AA32 BM20 OR5 R2-quota4 SL4) | 49 (AA28 OR10 BM9 SL2) | 115 (AA61 BM33 R2-own17 SL2 OQ2): unspecified 36, review 31, implement 21, synthesize 15, research 5, general 4, plan 2, verify 1 |
| `claude-fable-5-2` | high | 13 (AA11 SL2) | 78 (AA60 BM11 SL4 R2-quota3) | 65 (AA32 BM21 OR4 R2-quota4 SL4) | 47 (AA28 BM9 OR8 SL2) | 139 (AA61 R2-own39 BM33 OQ3 SL2 R2-theo1): review 43, unspecified 36, implement 33, synthesize 15, research 5, general 5, plan 1, judge 1 |
| `claude-fable-5-2` | xhigh | 13 (AA11 SL2) | 84 (AA60 BM16 SL4 R2-quota3 VI1) | 74 (AA32 BM31 R2-quota4 SL4 OR2 VI1) | 51 (AA28 BM12 OR8 SL2 VI1) | 171 (AA61 BM53 R2-own33 VI9 R2-jve8 OQ5 SL2): review 77, unspecified 35, synthesize 20, implement 13, research 11, general 6, extract 4, browser 2, plan 2, verify 1 |
| `claude-fable-5-2` | max | 13 (AA11 SL2) | 86 (AA60 BM18 SL4 VI4) | 70 (AA32 BM31 SL4 VI3) | 47 (AA28 BM14 VI3 SL2) | 389 (BM303 AA65 VI16 SL2 R2-jve2 R2-theo1): unspecified 220, implement 48, review 43, research 33, synthesize 18, general 16, large-repo 9, verify 1, browser 1 |
| `claude-fable-5-2` | (effort not stated) | 11 (VE8 R2-quota2 VI1) | 11 (BM6 R2-quota5) | 22 (R2-quota14 BM3 SL2 VE2 VI1) | 8 (BM3 OR2 VI2 SL1) | 34 (BM23 R2-theo7 VI3 R2-own1): general 10, large-repo 8, implement 7, research 4, verify 3, judge 1, browser 1 |
| `claude-haiku-5-5` | low | 13 (AA11 SL2) | 75 (AA60 BM7 SL4 R2-quota3 R2-browser1) | 55 (AA32 BM10 OR4 R2-quota4 SL4 R2-browser1) | 48 (AA28 OR12 BM6 SL2) | 152 (R2-own64 AA61 BM23 SL2 OQ2): unspecified 48, synthesize 28, review 22, implement 17, general 15, judge 9, verify 8, research 5 |
| `claude-haiku-5-5` | medium | 13 (AA11 SL2) | 72 (AA60 BM7 SL4 R2-browser1) | 47 (AA32 BM10 SL4 R2-browser1) | 36 (AA28 BM6 SL2) | 87 (AA61 BM23 SL2 R2-browser1): unspecified 34, review 22, synthesize 15, implement 7, research 5, general 3, browser 1 |
| `claude-haiku-5-5` | high | 13 (AA11 SL2) | 79 (AA60 BM14 SL4 R2-browser1) | 57 (AA32 BM20 SL4 R2-browser1) | 43 (AA28 BM13 SL2) | 119 (AA61 BM53 R2-jve3 SL2): review 44, unspecified 34, synthesize 15, general 10, implement 9, research 5, verify 2 |
| `claude-haiku-5-5` | xhigh | 13 (AA11 SL2) | 80 (AA60 BM15 SL4 R2-browser1) | 68 (AA32 BM31 SL4 R2-browser1) | 42 (AA28 BM12 SL2) | 105 (AA61 BM42 SL2): review 36, unspecified 34, synthesize 15, research 10, implement 7, general 3 |
| `claude-haiku-5-5` | max | 13 (AA11 SL2) | 263 (BM198 AA60 SL4 R2-browser1) | 238 (BM201 AA32 SL4 R2-browser1) | 225 (BM195 AA28 SL2) | 916 (BM848 AA66 SL2): implement 602, unspecified 221, review 44, research 31, synthesize 15, general 3 |
| `claude-haiku-5-5` | (effort not stated) | 11 (VE10 R2-quota1) | 12 (BM6 R2-quota6) | 14 (R2-quota8 BM3 SL2 VE1) | 4 (BM3 SL1) | 35 (BM27 R2-jve8): implement 7, large-repo 6, research 5, synthesize 5, extract 4, verify 3, general 3, browser 1, plan 1 |
| `claude-mythos-5-1` | low | — | — | — | — | — |
| `claude-mythos-5-1` | medium | — | — | — | — | — |
| `claude-mythos-5-1` | high | — | — | — | — | — |
| `claude-mythos-5-1` | xhigh | — | — | — | — | — |
| `claude-mythos-5-1` | max | — | — | — | — | — |
| `claude-mythos-5-1` | (effort not stated) | 6 (VE6) | — | — | — | 2 (BM2): general 2 |
| `claude-mythos-5-2` | low | — | — | — | — | — |
| `claude-mythos-5-2` | medium | — | — | — | — | — |
| `claude-mythos-5-2` | high | — | — | — | — | — |
| `claude-mythos-5-2` | xhigh | — | — | — | — | — |
| `claude-mythos-5-2` | max | — | — | — | — | 2 (BM2): implement 1, research 1 |
| `claude-mythos-5-2` | (effort not stated) | 8 (VE8) | — | — | — | 2 (BM2): general 2 |
| `claude-opus-4-6` | low | — | — | — | — | — |
| `claude-opus-4-6` | medium | — | — | — | — | — |
| `claude-opus-4-6` | high | — | — | — | — | 1 (R2-jve1): verify 1 |
| `claude-opus-4-6` | max | 2 (SL2) | — | — | — | 2 (BM2): general 2 |
| `claude-opus-4-6` | (effort not stated) | 10 (VE6 SL4) | 2 (BM1 SL1) | 3 (SL2 BM1) | 2 (BM1 SL1) | 17 (BM16 R2-jve1): implement 15, general 1, verify 1 |
| `claude-opus-4-7` | low | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-opus-4-7` | medium | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-opus-4-7` | high | — | 1 (BM1) | — | — | 2 (BM1 R2-jve1): general 1, verify 1 |
| `claude-opus-4-7` | xhigh | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-opus-4-7` | max | 2 (SL2) | 3 (BM3) | — | 2 (BM2) | 4 (BM4): implement 2, general 2 |
| `claude-opus-4-7` | (effort not stated) | 10 (VE6 SL4) | 3 (BM2 SL1) | 3 (SL2 BM1) | 3 (BM2 SL1) | 6 (BM4 R2-jve2): implement 3, general 1, verify 1, research 1 |
| `claude-opus-4-8` | low | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-opus-4-8` | medium | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-opus-4-8` | high | — | 11 (BM11) | 17 (BM17) | 12 (BM10 OR2) | 39 (BM34 OQ2 R2-own2 R2-jve1): review 26, implement 11, general 1, verify 1 |
| `claude-opus-4-8` | xhigh | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-opus-4-8` | max | 13 (AA11 SL2) | 16 (BM14 AA2) | 17 (BM17) | 19 (BM11 AA8) | 71 (BM38 AA33): review 22, unspecified 19, implement 14, synthesize 13, general 2, research 1 |
| `claude-opus-4-8` | (effort not stated) | 12 (VE8 SL4) | 188 (BM187 SL1) | 189 (BM186 SL2 VE1) | 188 (BM187 SL1) | 572 (BM570 R2-jve2): implement 568, research 2, general 1, verify 1 |
| `claude-opus-5` | low | 13 (AA11 SL2) | 189 (BM187 AA2) | 188 (BM188) | 194 (BM186 AA8) | 606 (BM576 AA30): implement 576, unspecified 16, synthesize 13, general 1 |
| `claude-opus-5` | medium | 13 (AA11 SL2) | 195 (BM193 AA2) | 198 (BM198) | 200 (BM192 AA8) | 628 (BM598 AA30): implement 576, review 22, unspecified 16, synthesize 13, general 1 |
| `claude-opus-5` | high | 13 (AA11 SL2) | 195 (BM193 AA2) | 198 (BM198) | 200 (BM192 AA8) | 630 (BM598 AA30 R2-jve2): implement 576, review 22, unspecified 16, synthesize 13, general 1, verify 1, research 1 |
| `claude-opus-5` | xhigh | 13 (AA11 SL2) | 196 (BM194 AA2) | 198 (BM198) | 200 (BM192 AA8) | 632 (BM602 AA30): implement 578, review 23, unspecified 16, synthesize 13, general 2 |
| `claude-opus-5` | max | 13 (AA11 SL2) | 82 (AA60 BM18 SL4) | 53 (AA32 BM17 SL4) | 43 (AA28 BM13 SL2) | 353 (BM284 AA64 R2-jve3 SL2): unspecified 219, implement 53, research 32, review 22, synthesize 15, general 10, verify 2 |
| `claude-opus-5` | (effort not stated) | 12 (VE8 SL4) | 186 (BM185 SL1) | 188 (BM185 SL2 VE1) | 186 (BM185 SL1) | 577 (BM577): implement 570, general 3, research 2, browser 2 |
| `claude-opus-5-5` | low | 13 (AA11 SL2) | 88 (AA60 BM21 SL4 R2-quota3) | 80 (BM38 AA32 R2-quota4 SL4 OR2) | 56 (AA28 BM22 OR4 SL2) | 137 (BM71 AA61 R2-own3 SL2): review 68, unspecified 34, synthesize 15, implement 10, research 5, general 4, verify 1 |
| `claude-opus-5-5` | medium | 13 (AA11 SL2) | 86 (AA60 BM19 SL4 R2-quota3) | 73 (AA32 BM30 R2-quota4 SL4 OR3) | 56 (AA28 BM18 OR8 SL2) | 180 (BM68 AA61 R2-own45 OQ3 SL2 R2-jve1): review 66, unspecified 37, synthesize 36, judge 18, implement 10, research 6, general 4, browser 2, plan 1 |
| `claude-opus-5-5` | high | 13 (AA11 SL2) | 88 (AA60 BM21 SL4 R2-quota3) | 81 (BM38 AA32 R2-quota4 SL4 OR3) | 64 (AA28 BM22 OR12 SL2) | 275 (R2-own105 BM71 AA61 OQ35 SL2 R2-jve1): implement 83, review 67, unspecified 41, synthesize 31, plan 22, judge 17, research 5, verify 5, general 4 |
| `claude-opus-5-5` | xhigh | 13 (AA11 SL2) | 271 (BM203 AA60 SL4 R2-quota3 VI1) | 255 (BM212 AA32 R2-quota4 SL4 OR2 VI1) | 236 (BM199 AA28 OR6 SL2 VI1) | 757 (BM638 AA61 R2-own36 OQ10 VI10 SL2): implement 576, review 100, unspecified 45, synthesize 15, research 10, general 4, plan 4, large-repo 3 |
| `claude-opus-5-5` | max | 13 (AA11 SL2) | 277 (BM210 AA60 SL4 VI3) | 258 (BM219 AA32 SL4 VI3) | 240 (BM207 AA28 VI3 SL2) | 981 (BM891 AA68 VI15 SL2 R2-native2 R2-jve2 R2-own1): implement 614, unspecified 223, review 73, research 33, synthesize 15, general 12, large-repo 9, verify 1, judge 1 |
| `claude-opus-5-5` | (effort not stated) | 14 (VE8 SL4 R2-quota2) | 15 (BM7 R2-quota6 SL1 VB1) | 26 (R2-quota15 BM4 SL2 VE2 OR1 VB1 VI1) | 11 (BM4 OR4 SL1 VB1 VI1) | 107 (BM68 OQ16 R2-theo8 R2-jve8 VI4 R2-own3): implement 39, general 28, research 8, large-repo 8, synthesize 8, browser 6, extract 4, verify 3, plan 1, review 1, unspecified 1 |
| `claude-sonnet-4-6` | low | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-sonnet-4-6` | medium | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-sonnet-4-6` | high | — | 4 (BM4) | 7 (BM7) | 3 (BM3) | 11 (BM11): implement 10, general 1 |
| `claude-sonnet-4-6` | max | 2 (SL2) | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-sonnet-4-6` | (effort not stated) | 10 (VE6 SL4) | 3 (BM2 SL1) | 4 (BM2 SL2) | 3 (BM2 SL1) | 5 (BM4 R2-jve1): implement 3, general 1, verify 1 |
| `claude-sonnet-5` | low | 13 (AA11 SL2) | 187 (BM185 AA2) | 188 (BM188) | 192 (BM184 AA8) | 600 (BM574 AA26): implement 574, synthesize 13, unspecified 12, general 1 |
| `claude-sonnet-5` | medium | 13 (AA11 SL2) | 187 (BM185 AA2) | 188 (BM188) | 192 (BM184 AA8) | 600 (BM574 AA26): implement 574, synthesize 13, unspecified 12, general 1 |
| `claude-sonnet-5` | high | 13 (AA11 SL2) | 194 (BM192 AA2) | 193 (BM193) | 199 (BM191 AA8) | 632 (BM603 AA26 R2-jve3): implement 575, review 22, synthesize 13, unspecified 12, general 8, verify 2 |
| `claude-sonnet-5` | xhigh | 13 (AA11 SL2) | 189 (BM187 AA2) | 189 (BM189) | 192 (BM184 AA8) | 607 (BM581 AA26): implement 576, synthesize 13, unspecified 12, research 5, general 1 |
| `claude-sonnet-5` | max | 13 (AA11 SL2) | 196 (BM194 AA2) | 198 (BM198) | 200 (BM192 AA8) | 631 (BM599 AA32): implement 578, review 22, unspecified 17, synthesize 13, general 1 |
| `claude-sonnet-5` | (effort not stated) | 10 (VE6 SL4) | 5 (BM4 SL1) | 6 (BM4 SL2) | 5 (BM4 SL1) | 10 (BM10): implement 6, general 2, research 1, browser 1 |
| `claude-sonnet-5-5` | low | 13 (AA11 SL2) | 83 (AA60 BM16 SL4 R2-quota3) | 72 (AA32 BM30 R2-quota4 SL4 OR2) | 49 (AA28 BM15 OR4 SL2) | 166 (AA60 R2-own52 BM52 SL2): unspecified 54, review 51, general 34, synthesize 15, implement 7, research 5 |
| `claude-sonnet-5-5` | medium | 13 (AA11 SL2) | 84 (AA60 BM16 SL4 R2-quota3 R2-browser1) | 73 (AA32 BM30 R2-quota4 SL4 OR2 R2-browser1) | 49 (AA28 BM15 OR4 SL2) | 118 (AA60 BM52 R2-own4 SL2): review 51, unspecified 35, synthesize 15, implement 7, research 7, general 3 |
| `claude-sonnet-5-5` | high | 13 (AA11 SL2) | 83 (AA60 BM16 SL4 R2-quota3) | 73 (AA32 BM30 R2-quota4 SL4 OR3) | 51 (AA28 BM15 OR6 SL2) | 129 (AA60 BM52 R2-own15 SL2): review 51, unspecified 36, synthesize 15, verify 10, implement 7, research 7, general 3 |
| `claude-sonnet-5-5` | xhigh | 13 (AA11 SL2) | 82 (AA60 BM18 SL4) | 67 (AA32 BM31 SL4) | 45 (AA28 BM15 SL2) | 129 (AA60 BM59 VI7 SL2 R2-jve1): review 58, unspecified 33, synthesize 15, research 10, implement 9, general 3, verify 1 |
| `claude-sonnet-5-5` | max | 13 (AA11 SL2) | 273 (BM206 AA60 SL4 VI3) | 250 (BM211 AA32 SL4 VI3) | 236 (BM203 AA28 VI3 SL2) | 964 (BM877 AA66 VI15 SL2 R2-native2 R2-jve2): implement 605, unspecified 221, review 73, research 31, synthesize 15, general 10, large-repo 8, verify 1 |
| `claude-sonnet-5-5` | (effort "between tools" not in catalog) | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `claude-sonnet-5-5` | (effort "max (inferred, not stated for Sonnet)" not in catalog) | — | — | 1 (R2-browser1) | — | — |
| `claude-sonnet-5-5` | (effort not stated) | 7 (VE6 R2-quota1) | 13 (BM7 R2-quota6) | 18 (R2-quota11 BM4 SL2 VE1) | 5 (BM4 SL1) | 35 (BM27 R2-jve8): implement 8, large-repo 6, research 5, synthesize 5, extract 4, verify 3, general 2, browser 1, plan 1 |

### codex

| Model | Effort | $ price | $ measured | tokens / quota | time | quality (n, sources: kinds) |
|---|---|---|---|---|---|---|
| `gpt-5.5` | low | 12 (AA10 SL2) | 4 (BM4) | 7 (BM7) | 11 (AA8 BM3) | 25 (AA14 BM11): unspecified 11, implement 10, synthesize 3, general 1 |
| `gpt-5.5` | medium | 12 (AA10 SL2) | 6 (BM4 AA2) | 7 (BM7) | 11 (AA8 BM3) | 44 (AA33 BM11): unspecified 19, synthesize 13, implement 11, general 1 |
| `gpt-5.5` | high | 12 (AA10 SL2) | 6 (BM4 AA2) | 7 (BM7) | 11 (AA8 BM3) | 44 (AA33 BM11): unspecified 19, synthesize 13, implement 11, general 1 |
| `gpt-5.5` | xhigh | 12 (AA10 SL2) | 8 (BM6 AA2) | 7 (BM7) | 13 (AA8 BM5) | 50 (AA36 BM14): unspecified 22, implement 13, synthesize 13, general 2 |
| `gpt-5.5` | (effort not stated) | 13 (VE9 SL4) | 8 (BM7 SL1) | 8 (BM4 SL2 VE2) | 7 (BM6 SL1) | 12 (BM12): implement 10, general 2 |
| `gpt-5.6-luna` | low | 13 (AA11 SL2) | 192 (BM190 AA2) | 198 (BM198) | 197 (BM189 AA8) | 625 (BM595 AA30): implement 573, review 22, unspecified 16, synthesize 13, general 1 |
| `gpt-5.6-luna` | medium | 13 (AA11 SL2) | 193 (BM191 AA2) | 198 (BM198) | 198 (BM190 AA8) | 626 (BM596 AA30): implement 574, review 22, unspecified 16, synthesize 13, general 1 |
| `gpt-5.6-luna` | high | 13 (AA11 SL2) | 194 (BM192 AA2) | 198 (BM198) | 198 (BM190 AA8) | 627 (BM597 AA30): implement 574, review 23, unspecified 16, synthesize 13, general 1 |
| `gpt-5.6-luna` | xhigh | 13 (AA11 SL2) | 194 (BM192 AA2) | 198 (BM198) | 198 (BM190 AA8) | 628 (BM597 AA30 R2-jve1): implement 574, review 23, unspecified 16, synthesize 13, general 1, verify 1 |
| `gpt-5.6-luna` | max | 13 (AA11 SL2) | 272 (BM208 AA60 SL4) | 254 (BM218 AA32 SL4) | 235 (BM205 AA28 SL2) | 712 (BM645 AA65 SL2): implement 584, review 66, unspecified 38, synthesize 15, research 6, general 3 |
| `gpt-5.6-luna` | (effort "none" not in catalog) | — | 181 (BM181) | 181 (BM181) | 181 (BM181) | 563 (BM563): implement 563 |
| `gpt-5.6-luna` | (effort not stated) | 25 (VE20 SL4 R2-quota1) | 7 (BM6 SL1) | 16 (VE8 BM4 SL2 R2-quota2) | 5 (BM4 SL1) | 6 (BM6): implement 3, research 1, review 1, general 1 |
| `gpt-5.6-sol` | low | 13 (AA11 SL2) | 187 (BM185 AA2) | 188 (BM188) | 192 (BM184 AA8) | 607 (BM574 AA33): implement 574, unspecified 19, synthesize 13, general 1 |
| `gpt-5.6-sol` | medium | 13 (AA11 SL2) | 193 (BM191 AA2) | 198 (BM198) | 198 (BM190 AA8) | 629 (BM596 AA33): implement 574, review 22, unspecified 19, synthesize 13, general 1 |
| `gpt-5.6-sol` | high | 13 (AA11 SL2) | 200 (BM198 AA2) | 213 (BM213) | 205 (BM197 AA8) | 651 (BM618 AA33): implement 574, review 44, unspecified 19, synthesize 13, general 1 |
| `gpt-5.6-sol` | xhigh | 13 (AA11 SL2) | 195 (BM193 AA2) | 198 (BM198) | 199 (BM191 AA8) | 642 (BM605 AA33 R2-jve4): implement 576, review 23, unspecified 19, synthesize 13, general 8, verify 2, research 1 |
| `gpt-5.6-sol` | max | 13 (AA11 SL2) | 206 (BM204 AA2) | 208 (BM208) | 207 (BM199 AA8) | 898 (BM861 AA37): implement 608, unspecified 204, review 44, research 28, synthesize 13, general 1 |
| `gpt-5.6-sol` | ultra | — | — | — | — | — |
| `gpt-5.6-sol` | (effort "none" not in catalog) | — | 181 (BM181) | 181 (BM181) | 181 (BM181) | 563 (BM563): implement 563 |
| `gpt-5.6-sol` | (effort not stated) | 33 (VE26 SL4 R2-quota3) | 6 (BM5 SL1) | 17 (VE8 BM4 R2-quota3 SL2) | 5 (BM4 SL1) | 18 (BM18): implement 9, general 4, research 2, browser 2, large-repo 1 |
| `gpt-5.6-terra` | low | 13 (AA11 SL2) | 187 (BM185 AA2) | 188 (BM188) | 192 (BM184 AA8) | 616 (BM574 AA42): implement 574, unspecified 28, synthesize 13, general 1 |
| `gpt-5.6-terra` | medium | 13 (AA11 SL2) | 193 (BM191 AA2) | 198 (BM198) | 198 (BM190 AA8) | 637 (BM596 AA41): implement 574, unspecified 27, review 22, synthesize 13, general 1 |
| `gpt-5.6-terra` | high | 13 (AA11 SL2) | 193 (BM191 AA2) | 198 (BM198) | 198 (BM190 AA8) | 638 (BM596 AA42): implement 574, unspecified 28, review 22, synthesize 13, general 1 |
| `gpt-5.6-terra` | xhigh | 13 (AA11 SL2) | 195 (BM193 AA2) | 198 (BM198) | 199 (BM191 AA8) | 650 (BM605 AA42 R2-jve3): implement 576, unspecified 28, review 23, synthesize 13, general 8, verify 2 |
| `gpt-5.6-terra` | max | 13 (AA11 SL2) | 260 (BM196 AA60 SL4) | 234 (BM198 AA32 SL4) | 223 (BM193 AA28 SL2) | 671 (BM601 AA68 SL2): implement 584, unspecified 41, review 22, synthesize 15, research 6, general 3 |
| `gpt-5.6-terra` | ultra | — | — | — | — | — |
| `gpt-5.6-terra` | (effort "none" not in catalog) | — | 181 (BM181) | 181 (BM181) | 181 (BM181) | 563 (BM563): implement 563 |
| `gpt-5.6-terra` | (effort not stated) | 25 (VE20 SL4 R2-quota1) | 6 (BM5 SL1) | 16 (VE8 BM4 SL2 R2-quota2) | 5 (BM4 SL1) | 26 (BM18 R2-jve8): implement 7, general 5, synthesize 5, extract 4, research 2, browser 2, plan 1 |
| `gpt-6-astra` | low | 13 (AA11 SL2) | 251 (BM187 AA60 SL4) | 240 (BM204 AA32 SL4) | 218 (BM188 AA28 SL2) | 639 (BM574 AA63 SL2): implement 558, unspecified 36, review 22, synthesize 15, research 5, general 3 |
| `gpt-6-astra` | medium | 13 (AA11 SL2) | 251 (BM187 AA60 SL4) | 234 (BM198 AA32 SL4) | 220 (BM186 AA28 OR4 SL2) | 677 (BM578 AA63 R2-own26 OQ8 SL2): implement 562, unspecified 36, plan 25, review 22, synthesize 15, judge 9, research 5, general 3 |
| `gpt-6-astra` | high | 13 (AA11 SL2) | 256 (BM189 AA60 SL4 R2-quota3) | 249 (BM206 AA32 R2-quota5 SL4 OR2) | 224 (BM190 AA28 OR4 SL2) | 693 (BM583 AA63 R2-own36 OQ9 SL2): implement 572, unspecified 50, review 48, synthesize 15, research 5, general 3 |
| `gpt-6-astra` | xhigh | 13 (AA11 SL2) | 259 (BM187 AA60 R2-quota6 SL4 R2-theo1 VI1) | 247 (BM197 AA32 R2-quota10 SL4 OR3 VI1) | 224 (BM184 AA28 OR8 SL2 R2-theo1 VI1) | 694 (BM576 AA63 R2-own35 OQ8 R2-theo7 VI3 SL2): implement 569, review 52, unspecified 36, synthesize 15, research 10, general 3, plan 3, large-repo 3, browser 2, verify 1 |
| `gpt-6-astra` | max | 13 (AA11 SL2) | 276 (BM210 AA60 SL4 VI2) | 271 (BM233 AA32 SL4 VI2) | 240 (BM208 AA28 SL2 VI2) | 968 (BM883 AA71 VI8 R2-jve4 SL2): implement 622, unspecified 225, review 51, research 33, synthesize 15, general 11, large-repo 9, verify 2 |
| `gpt-6-astra` | ultra | — | — | — | — | — |
| `gpt-6-astra` | (effort "none" not in catalog) | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `gpt-6-astra` | (effort not stated) | 35 (VE30 SL4 R2-quota1) | 12 (BM8 R2-quota3 SL1) | 25 (VE10 R2-quota9 BM4 SL2) | 5 (BM4 SL1) | 87 (BM62 R2-jve8 R2-theo7 VI5 VE4 R2-quota1): general 22, implement 18, research 8, browser 8, synthesize 8, large-repo 7, unspecified 5, extract 4, verify 3, review 3, plan 1 |
| `gpt-6-luna` | low | 13 (AA11 SL2) | 72 (AA60 BM8 SL4) | 46 (AA32 BM10 SL4) | 37 (AA28 BM7 SL2) | 94 (AA61 BM29 SL2 R2-jve2): unspecified 34, review 22, synthesize 15, general 10, implement 7, research 5, verify 1 |
| `gpt-6-luna` | medium | 13 (AA11 SL2) | 72 (AA60 BM8 SL4) | 46 (AA32 BM10 SL4) | 37 (AA28 BM7 SL2) | 94 (AA61 BM29 SL2 R2-jve2): unspecified 34, review 22, synthesize 15, general 10, implement 7, research 5, verify 1 |
| `gpt-6-luna` | high | 13 (AA11 SL2) | 71 (AA60 BM7 SL4) | 46 (AA32 BM10 SL4) | 36 (AA28 BM6 SL2) | 86 (AA61 BM23 SL2): unspecified 34, review 22, synthesize 15, implement 7, research 5, general 3 |
| `gpt-6-luna` | xhigh | 13 (AA11 SL2) | 73 (AA60 BM9 SL4) | 47 (AA32 BM11 SL4) | 36 (AA28 BM6 SL2) | 91 (AA61 BM28 SL2): unspecified 34, review 22, synthesize 15, research 10, implement 7, general 3 |
| `gpt-6-luna` | max | 13 (AA11 SL2) | 267 (BM203 AA60 SL4) | 247 (BM211 AA32 SL4) | 232 (BM202 AA28 SL2) | 711 (BM638 AA67 R2-jve4 SL2): implement 572, review 66, unspecified 40, synthesize 15, general 10, research 6, verify 2 |
| `gpt-6-luna` | (effort "none" not in catalog) | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `gpt-6-luna` | (effort not stated) | 25 (VE20 SL4 R2-quota1) | 8 (BM7 SL1) | 17 (VE8 BM4 SL2 R2-quota2 R2-browser1) | 5 (BM4 SL1) | 39 (BM26 R2-jve8 VE4 R2-quota1): implement 7, large-repo 6, research 5, synthesize 5, unspecified 5, extract 4, verify 3, general 2, browser 1, plan 1 |
| `gpt-6-sol` | low | 13 (AA11 SL2) | 9 (BM7 AA2) | 10 (BM10) | 14 (AA8 BM6) | 51 (AA28 BM23): review 22, unspecified 13, synthesize 13, implement 1, research 1, general 1 |
| `gpt-6-sol` | medium | 13 (AA11 SL2) | 9 (BM7 AA2) | 10 (BM10) | 6 (BM6) | 51 (AA28 BM23): review 22, unspecified 13, synthesize 13, implement 1, research 1, general 1 |
| `gpt-6-sol` | high | 13 (AA11 SL2) | 9 (BM7 AA2) | 10 (BM10) | 14 (AA8 BM6) | 51 (AA28 BM23): review 22, unspecified 13, synthesize 13, implement 1, research 1, general 1 |
| `gpt-6-sol` | xhigh | 13 (AA11 SL2) | 11 (BM9 AA2) | 11 (BM11) | 14 (AA8 BM6) | 56 (AA28 BM28): review 22, unspecified 13, synthesize 13, research 6, implement 1, general 1 |
| `gpt-6-sol` | max | 13 (AA11 SL2) | 267 (BM203 AA60 SL4) | 247 (BM211 AA32 SL4) | 232 (BM202 AA28 SL2) | 708 (BM638 AA64 R2-jve4 SL2): implement 572, review 66, unspecified 37, synthesize 15, general 10, research 6, verify 2 |
| `gpt-6-sol` | ultra | — | — | — | — | — |
| `gpt-6-sol` | (effort "none" not in catalog) | — | 1 (BM1) | — | — | 1 (BM1): general 1 |
| `gpt-6-sol` | (effort not stated) | 25 (VE20 SL4 R2-quota1) | 4 (BM3 SL1) | 15 (VE8 BM3 SL2 R2-quota2) | 4 (BM3 SL1) | 8 (VE4 BM3 R2-quota1): unspecified 5, implement 2, research 1 |
| `gpt-6.1-sol` | low | 13 (AA11 SL2) | 79 (AA60 BM12 SL4 R2-quota3) | 62 (AA32 BM20 R2-quota5 SL4 OR1) | 44 (AA28 BM12 OR2 SL2) | 109 (AA61 BM44 SL2 R2-own2): review 44, unspecified 34, synthesize 15, implement 7, research 5, general 4 |
| `gpt-6.1-sol` | medium | 13 (AA11 SL2) | 79 (AA60 BM12 SL4 R2-quota3) | 62 (AA32 BM20 R2-quota5 SL4 OR1) | 46 (AA28 BM12 OR4 SL2) | 177 (R2-own64 AA61 BM44 OQ6 SL2): synthesize 59, review 44, unspecified 41, judge 18, implement 7, research 5, general 2, plan 1 |
| `gpt-6.1-sol` | high | 13 (AA11 SL2) | 82 (AA60 BM12 R2-quota6 SL4) | 70 (AA32 BM20 R2-quota10 OR4 SL4) | 54 (AA28 BM12 OR12 SL2) | 290 (R2-own176 AA61 BM44 OQ7 SL2): implement 120, review 67, unspecified 44, plan 19, judge 17, synthesize 15, research 5, general 2, verify 1 |
| `gpt-6.1-sol` | xhigh | 13 (AA11 SL2) | 82 (AA60 BM17 SL4 VI1) | 69 (AA32 BM31 SL4 OR1 VI1) | 49 (AA28 BM15 OR2 SL2 R2-theo1 VI1) | 155 (AA61 BM57 R2-own18 OQ7 R2-theo7 VI3 SL2): review 80, unspecified 37, synthesize 15, research 10, implement 8, large-repo 3, general 2 |
| `gpt-6.1-sol` | max | 13 (AA11 SL2) | 265 (BM199 AA60 SL4 VI2) | 249 (BM211 AA32 SL4 VI2) | 231 (BM199 AA28 SL2 VI2) | 705 (BM622 AA67 VI8 R2-jve4 SL2 R2-native2): implement 574, review 51, unspecified 40, synthesize 15, general 9, large-repo 8, research 6, verify 2 |
| `gpt-6.1-sol` | ultra | — | — | — | — | — |
| `gpt-6.1-sol` | (effort not stated) | 31 (VE30 R2-quota1) | 9 (BM6 R2-quota3) | 24 (VE10 R2-quota9 BM3 SL2) | 4 (BM3 SL1) | 41 (BM27 R2-jve8 VE4 R2-quota1 VI1): implement 6, large-repo 6, research 5, synthesize 5, unspecified 5, general 4, extract 4, verify 3, browser 1, plan 1, review 1 |
| `gpt-6.1-terra` | low | 13 (AA11 SL2) | 79 (AA60 BM12 SL4 R2-quota3) | 72 (AA32 BM30 R2-quota5 SL4 OR1) | 50 (AA28 BM12 OR8 SL2) | 156 (AA59 R2-own54 BM36 OQ5 SL2): review 46, synthesize 39, unspecified 37, judge 17, implement 7, research 5, plan 3, general 2 |
| `gpt-6.1-terra` | medium | 13 (AA11 SL2) | 76 (AA60 BM12 SL4) | 66 (AA32 BM30 SL4) | 42 (AA28 BM12 SL2) | 97 (AA59 BM36 SL2): review 36, unspecified 32, synthesize 15, implement 7, research 5, general 2 |
| `gpt-6.1-terra` | high | 13 (AA11 SL2) | 79 (AA60 BM12 SL4 R2-quota3) | 72 (AA32 BM30 R2-quota5 SL4 OR1) | 44 (AA28 BM12 OR2 SL2) | 99 (AA59 BM36 SL2 R2-own2): review 36, unspecified 32, synthesize 15, implement 7, research 5, verify 2, general 2 |
| `gpt-6.1-terra` | xhigh | 13 (AA11 SL2) | 78 (AA60 BM14 SL4) | 67 (AA32 BM31 SL4) | 42 (AA28 BM12 SL2) | 109 (AA59 BM41 VI7 SL2): review 43, unspecified 32, synthesize 15, research 10, implement 7, general 2 |
| `gpt-6.1-terra` | max | 13 (AA11 SL2) | 85 (AA60 BM17 SL4 R2-quota3 VI1) | 76 (AA32 BM30 R2-quota5 OR4 SL4 VI1) | 57 (AA28 BM14 OR12 SL2 VI1) | 943 (R2-own808 AA63 BM43 OQ18 VI5 SL2 R2-jve2 R2-native1 R2-theo1): review 651, verify 153, unspecified 55, plan 28, synthesize 15, implement 10, general 9, judge 9, research 6, large-repo 6, extract 1 |
| `gpt-6.1-terra` | ultra | — | — | — | — | — |
| `gpt-6.1-terra` | (effort not stated) | 21 (VE20 R2-quota1) | 10 (R2-quota6 BM4) | 25 (R2-quota14 VE8 SL2 BM1) | 2 (BM1 SL1) | 38 (BM25 R2-jve8 VE4 R2-quota1): large-repo 6, implement 5, synthesize 5, unspecified 5, general 4, extract 4, research 4, verify 3, browser 1, plan 1 |

### agy

| Model | Effort | $ price | $ measured | tokens / quota | time | quality (n, sources: kinds) |
|---|---|---|---|---|---|---|
| `claude-opus-5-5-high` | high | — | — | — | — | — |
| `claude-opus-5-5-low` | low | — | — | — | — | — |
| `claude-opus-5-5-medium` | medium | — | — | — | — | — |
| `claude-sonnet-5-5-high` | high | — | — | — | — | — |
| `claude-sonnet-5-5-low` | low | — | — | — | — | — |
| `claude-sonnet-5-5-medium` | medium | — | — | — | — | — |
| `gemini-3.8-flash-high` | high | 25 (VE12 AA11 SL2) | 90 (AA60 BM25 SL4 R2-native1) | 80 (BM44 AA32 SL4) | 51 (AA28 BM21 SL2) | 154 (BM78 AA71 R2-jve3 SL2): review 51, unspecified 44, implement 21, synthesize 15, research 11, general 10, verify 2 |
| `gemini-3.8-flash-low` | low | 25 (VE12 AA11 SL2) | — | 1 (OR1) | 10 (AA8 OR2) | 47 (AA46 SL1): unspecified 31, synthesize 13, implement 2, research 1 |
| `gemini-3.8-flash-medium` | medium | 25 (VE12 AA11 SL2) | 68 (AA60 BM4 SL4) | 44 (AA32 BM7 SL4 OR1) | 35 (AA28 BM3 OR2 SL2) | 77 (AA64 BM11 SL2): unspecified 37, implement 17, synthesize 15, research 5, general 3 |
| `gemini-4-argon-high` | high | 26 (VE12 AA10 R2-native2 SL2) | 270 (BM204 AA60 SL4 VI2) | 276 (BM238 AA32 SL4 VI2) | 235 (BM203 AA28 SL2 VI2) | 714 (BM628 AA66 VI15 R2-jve3 SL2): implement 575, review 55, unspecified 39, synthesize 15, research 10, general 10, large-repo 8, verify 2 |
| `gemini-4-argon-low` | low | 12 (VE12) | 17 (BM17) | 44 (BM44) | 19 (BM19) | 54 (BM54): review 51, implement 3 |
| `gemini-4-argon-medium` | medium | 12 (VE12) | 19 (BM19) | 44 (BM44) | 19 (BM19) | 57 (BM57): review 51, implement 5, general 1 |
| `gemini-4-carbon-high` | high | 27 (VE12 AA11 R2-native2 SL2) | 78 (AA60 BM14 SL4) | 253 (BM217 AA32 SL4) | 224 (BM194 AA28 SL2) | 705 (BM606 AA58 R2-own29 OQ7 R2-jve3 SL2): implement 581, review 61, unspecified 31, synthesize 15, general 10, research 5, verify 2 |
| `gemini-4-carbon-low` | low | 27 (VE12 AA11 R2-native2 SL2) | 65 (AA60 SL4 BM1) | 36 (AA32 SL4) | 30 (AA28 SL2) | 52 (AA49 SL2 BM1): unspecified 25, synthesize 12, implement 7, research 5, general 3 |
| `gemini-4-carbon-medium` | medium | 27 (VE12 AA11 R2-native2 SL2) | 77 (AA60 BM13 SL4) | 72 (BM36 AA32 SL4) | 42 (AA28 BM12 SL2) | 90 (AA50 BM37 SL2 VI1): review 36, unspecified 26, synthesize 12, implement 8, research 5, general 3 |
| `gpt-oss-120b-medium` | medium | — | — | — | — | — |

### muse

| Model | Effort | $ price | $ measured | tokens / quota | time | quality (n, sources: kinds) |
|---|---|---|---|---|---|---|
| `muse-ember-1.0` | minimal | — | — | — | — | — |
| `muse-ember-1.0` | low | — | — | 1 (OR1) | 2 (OR2) | 6 (R2-own6): unspecified 6 |
| `muse-ember-1.0` | medium | — | — | 1 (OR1) | 2 (OR2) | 4 (R2-own4): unspecified 4 |
| `muse-ember-1.0` | high | — | — | — | — | — |
| `muse-ember-1.0` | xhigh | 12 (AA10 SL2) | 64 (AA60 SL4) | 36 (AA32 SL4) | 28 (AA28) | 51 (AA49 SL2): unspecified 25, synthesize 12, implement 7, research 5, general 2 |
| `muse-ember-1.0` | max | 12 (AA10 SL2) | 65 (AA60 SL4 BM1) | 36 (AA32 SL4) | 29 (AA28 BM1) | 61 (AA51 BM6 SL2 R2-jve2): unspecified 27, synthesize 12, general 9, implement 7, research 5, verify 1 |
| `muse-ember-1.0` | (effort not stated) | 6 (VE6) | 1 (BM1) | 2 (BM1 VE1) | 1 (BM1) | 13 (BM13): large-repo 6, implement 4, verify 3 |
| `muse-spark-1.2` | minimal | — | — | — | — | — |
| `muse-spark-1.2` | low | — | — | — | — | — |
| `muse-spark-1.2` | medium | — | — | — | — | — |
| `muse-spark-1.2` | high | — | — | — | — | — |
| `muse-spark-1.2` | xhigh | 12 (AA10 SL2) | 12 (BM10 AA2) | 17 (BM17) | 18 (BM10 AA8) | 67 (BM38 AA29): review 22, unspecified 15, synthesize 13, implement 11, general 6 |
| `muse-spark-1.2` | (effort "default" not in catalog) | — | 5 (BM5) | 10 (BM10) | 5 (BM5) | 21 (BM21): review 21 |
| `muse-spark-1.2` | (effort "max" not in catalog) | — | 3 (BM3) | — | 1 (BM1) | 239 (BM239): unspecified 182, implement 31, research 26 |
| `muse-spark-1.2` | (effort not stated) | 3 (VE3) | 4 (BM4) | 3 (BM3) | 4 (BM4) | 7 (BM7): implement 6, review 1 |
| `muse-spark-1.3` | minimal | — | 2 (BM2) | 8 (BM8) | 4 (BM4) | 3 (BM3): implement 3 |
| `muse-spark-1.3` | low | — | 12 (BM12) | 36 (BM36) | 12 (BM12) | 36 (BM36): review 36 |
| `muse-spark-1.3` | medium | — | 15 (BM15) | 36 (BM36) | 15 (BM15) | 51 (BM51): review 51 |
| `muse-spark-1.3` | high | — | 25 (BM25) | 57 (BM57) | 25 (BM25) | 81 (BM81): review 73, research 5, implement 3 |
| `muse-spark-1.3` | xhigh | 12 (AA10 SL2) | 21 (BM19 AA2) | 44 (BM44) | 29 (BM21 AA8) | 97 (BM56 AA41): review 51, unspecified 26, synthesize 13, implement 6, research 1 |
| `muse-spark-1.3` | max | 12 (AA10 SL2) | 278 (BM214 AA60 SL4) | 281 (BM245 AA32 SL4) | 241 (BM211 AA28 SL2) | 964 (BM896 AA66 SL2): implement 607, unspecified 221, review 80, research 32, synthesize 15, general 9 |
| `muse-spark-1.3` | (effort not stated) | 3 (VE3) | 5 (BM5) | 3 (BM3) | 3 (BM3) | 24 (BM16 R2-jve8): implement 6, synthesize 5, research 4, extract 4, general 3, browser 1, plan 1 |
| `muse-wonder-1.0` | minimal | — | — | — | — | — |
| `muse-wonder-1.0` | low | — | — | — | — | — |
| `muse-wonder-1.0` | medium | — | — | — | — | — |
| `muse-wonder-1.0` | high | 12 (AA10 SL2) | 64 (AA60 SL4) | 36 (AA32 SL4) | 30 (AA28 SL2) | 52 (AA50 SL2): unspecified 26, synthesize 12, implement 7, research 5, general 2 |
| `muse-wonder-1.0` | xhigh | — | 3 (BM3) | 1 (BM1) | 1 (BM1) | 9 (BM8 R2-native1): research 5, implement 4 |
| `muse-wonder-1.0` | max | 12 (AA10 SL2) | 73 (AA60 BM7 SL4 VI2) | 243 (BM205 AA32 SL4 VI2) | 220 (BM188 AA28 SL2 VI2) | 664 (BM588 AA63 VI8 R2-jve3 SL2): implement 573, unspecified 36, synthesize 15, review 14, general 10, large-repo 9, research 5, verify 2 |
| `muse-wonder-1.0` | (effort not stated) | 4 (VE3 R2-quota1) | 3 (BM3) | — | — | 31 (BM23 R2-jve8): large-repo 6, synthesize 5, implement 4, extract 4, research 4, verify 3, general 3, browser 1, plan 1 |
| `muse-wonder-full-1.0` | minimal | — | — | — | — | — |
| `muse-wonder-full-1.0` | low | — | — | — | — | — |
| `muse-wonder-full-1.0` | medium | — | — | — | — | — |
| `muse-wonder-full-1.0` | high | — | — | — | — | 14 (R2-own9 OQ5): review 14 |
| `muse-wonder-full-1.0` | xhigh | — | — | — | — | 8 (VI7 BM1): review 7, implement 1 |
| `muse-wonder-full-1.0` | max | — | 1 (VI1) | 219 (BM181 AA32 SL4 VI2) | 184 (BM182 VI2) | 646 (BM573 AA61 VI8 SL2 R2-jve2): implement 572, unspecified 34, synthesize 15, general 10, large-repo 9, research 5, verify 1 |
| `muse-wonder-full-1.0` | (effort not stated) | 2 (R2-native1 R2-quota1) | — | — | — | 1 (R2-native1): unspecified 1 |

## 3. Gaps at a glance (listed models)

Model x effort pairs in the catalog: 163 across 44 listed models. Pairs with at least one row in every one of $ measured, tokens/quota, time and quality: **111**.

**no $ measured row** (44): `claude-mythos-5-1`: low, medium, high, xhigh, max; `claude-mythos-5-2`: low, medium, high, xhigh, max; `claude-opus-4-6`: low, medium, high, max; `gpt-5.6-sol`: ultra; `gpt-5.6-terra`: ultra; `gpt-6-astra`: ultra; `gpt-6-sol`: ultra; `gpt-6.1-sol`: ultra; `gpt-6.1-terra`: ultra; `claude-opus-5-5-high`: high; `claude-opus-5-5-low`: low; `claude-opus-5-5-medium`: medium; `claude-sonnet-5-5-high`: high; `claude-sonnet-5-5-low`: low; `claude-sonnet-5-5-medium`: medium; `gemini-3.8-flash-low`: low; `gpt-oss-120b-medium`: medium; `muse-ember-1.0`: minimal, low, medium, high; `muse-spark-1.2`: minimal, low, medium, high; `muse-wonder-1.0`: minimal, low, medium; `muse-wonder-full-1.0`: minimal, low, medium, high, xhigh

**no tokens/quota row** (49): `claude-mythos-5-1`: low, medium, high, xhigh, max; `claude-mythos-5-2`: low, medium, high, xhigh, max; `claude-opus-4-6`: low, medium, high, max; `claude-opus-4-7`: low, medium, high, xhigh, max; `claude-sonnet-4-6`: low, medium, max; `gpt-5.6-sol`: ultra; `gpt-5.6-terra`: ultra; `gpt-6-astra`: ultra; `gpt-6-sol`: ultra; `gpt-6.1-sol`: ultra; `gpt-6.1-terra`: ultra; `claude-opus-5-5-high`: high; `claude-opus-5-5-low`: low; `claude-opus-5-5-medium`: medium; `claude-sonnet-5-5-high`: high; `claude-sonnet-5-5-low`: low; `claude-sonnet-5-5-medium`: medium; `gpt-oss-120b-medium`: medium; `muse-ember-1.0`: minimal, high; `muse-spark-1.2`: minimal, low, medium, high; `muse-wonder-1.0`: minimal, low, medium; `muse-wonder-full-1.0`: minimal, low, medium, high, xhigh

**no time row** (48): `claude-mythos-5-1`: low, medium, high, xhigh, max; `claude-mythos-5-2`: low, medium, high, xhigh, max; `claude-opus-4-6`: low, medium, high, max; `claude-opus-4-7`: low, medium, high, xhigh; `claude-sonnet-4-6`: low, medium, max; `gpt-5.6-sol`: ultra; `gpt-5.6-terra`: ultra; `gpt-6-astra`: ultra; `gpt-6-sol`: ultra; `gpt-6.1-sol`: ultra; `gpt-6.1-terra`: ultra; `claude-opus-5-5-high`: high; `claude-opus-5-5-low`: low; `claude-opus-5-5-medium`: medium; `claude-sonnet-5-5-high`: high; `claude-sonnet-5-5-low`: low; `claude-sonnet-5-5-medium`: medium; `gpt-oss-120b-medium`: medium; `muse-ember-1.0`: minimal, high; `muse-spark-1.2`: minimal, low, medium, high; `muse-wonder-1.0`: minimal, low, medium; `muse-wonder-full-1.0`: minimal, low, medium, high, xhigh

**no quality row** (36): `claude-mythos-5-1`: low, medium, high, xhigh, max; `claude-mythos-5-2`: low, medium, high, xhigh; `claude-opus-4-6`: low, medium; `gpt-5.6-sol`: ultra; `gpt-5.6-terra`: ultra; `gpt-6-astra`: ultra; `gpt-6-sol`: ultra; `gpt-6.1-sol`: ultra; `gpt-6.1-terra`: ultra; `claude-opus-5-5-high`: high; `claude-opus-5-5-low`: low; `claude-opus-5-5-medium`: medium; `claude-sonnet-5-5-high`: high; `claude-sonnet-5-5-low`: low; `claude-sonnet-5-5-medium`: medium; `gpt-oss-120b-medium`: medium; `muse-ember-1.0`: minimal, high; `muse-spark-1.2`: minimal, low, medium, high; `muse-wonder-1.0`: minimal, low, medium; `muse-wonder-full-1.0`: minimal, low, medium

**no list price row at all** (7): `claude-opus-5-5-high`, `claude-opus-5-5-low`, `claude-opus-5-5-medium`, `claude-sonnet-5-5-high`, `claude-sonnet-5-5-low`, `claude-sonnet-5-5-medium`, `gpt-oss-120b-medium`

Note on agy routes: agy lists Claude Opus 5.5, Sonnet 5.5 and GPT-OSS 120B under its own ids (`claude-opus-5-5-high` ...). Rows for the underlying Claude models are filed under the `claude-*` ids; nothing measured how those models behave **through agy**, so the agy-route lines above are gaps even though the same model has rows under the claude runner.

**Listed models with no quality row of any kind** (7): `claude-opus-5-5-low`, `claude-opus-5-5-medium`, `claude-opus-5-5-high`, `claude-sonnet-5-5-low`, `claude-sonnet-5-5-medium`, `claude-sonnet-5-5-high`, `gpt-oss-120b-medium`

Quality is stated at the effort level for 127 of 163 catalog pairs; the other 36 have no quality row at that effort.

Task kinds with **no quality row at all** in the dataset (any model): none. Kinds with fewer than 5 listed models covered: .

## 4. Unlisted catalog models that have rows (not selectable by swarm today)

| Model | Runner | price | $ measured | tokens/quota | time | quality |
|---|---|---|---|---|---|---|
| `claude-3-5-haiku` | claude | — | — | — | — | 1 |
| `claude-3-5-sonnet` | claude | — | — | — | — | 30 |
| `claude-3-7-sonnet` | claude | — | — | — | — | 8 |
| `claude-haiku-4-5` | claude | 11 | 20 | 29 | 15 | 51 |
| `claude-mythos-5` | claude | 6 | — | — | — | — |
| `claude-opus-4-0` | claude | 7 | — | — | 1 | 3 |
| `claude-opus-4-1` | claude | 7 | — | 2 | 1 | 6 |
| `claude-opus-4-5` | claude | 11 | 3 | 3 | 3 | 20 |
| `claude-sonnet-4-0` | claude | 5 | 1 | — | 1 | 18 |
| `claude-sonnet-4-5` | claude | 11 | 3 | 3 | 3 | 16 |
| `gpt-daybreak-blue-latest` | codex | — | — | 6 | — | — |
| `gpt-daybreak-red-latest` | codex | 7 | — | 6 | — | — |
| `muse-spark-1.2-contributor` | muse | 3 | — | — | — | — |
| `muse-spark-1.3-contributor` | muse | 3 | — | — | — | — |
| `muse-wonder-1.0-contributor` | muse | — | 3 | 12 | 3 | 7 |
| `muse-wonder-full-1.0-contributor` | muse | — | — | 44 | 24 | 88 |

## 5. Rows with no catalog model_id

8,776 rows. They are kept in `data/rows.jsonl` with `model_id_basis` saying why. Largest groups (source, name as written, rows):

- BM `DeepSeek V4.1 Flash 1017`: 2089
- BM `Grok 4.7`: 588
- BM `Grok 4.6`: 344
- BM `Gemini 4 Argon`: 293
- BM `Gemini 3.8 Flash`: 287
- BM `GLM-5.3 Flash`: 281
- BM `Gemini 4 Carbon`: 269
- BM `MiMo-V2.6-Pro`: 204
- AA `GPT-6 Luna (Non-reasoning)`: 194
- AA `GPT-6.1 Terra (Non-reasoning)`: 192
- BM `Qwen3.8-Max`: 179
- BM `DeepSeek V4.1 Flash`: 179
- BM `Gemini 3.7 Flash`: 159
- BM `DeepSeek V4-Pro`: 153
- BM `Grok 4.5`: 145
- BM `Qwen3.8-27B`: 128
- BM `Qwen3.8-27B 8-bit`: 128
- BM `gpt-oss-20b`: 128
- BM `gpt-oss-120b`: 128
- BM `Pareto (ex-Union Alpha)`: 125
- BM `DeepSeek V4-Flash`: 109
- AA `Gemini 3.5 Flash-Lite`: 107
- AA `Muse Glimmer (High)`: 107
- AA `Muse Spark Open (Xhigh)`: 106
- BM `Kimi K3.1 Pro`: 103
- BM `MiMo-V2.6-Flash`: 103
- BM `Mistral Large 4`: 103
- BM `Qwen3.8-Flash`: 102
- BM `GLM-5.3`: 102
- AA `GPT-5.6 Terra (Non-reasoning)`: 62
- AA `GPT-5.6 Luna (Non-reasoning)`: 53
- AA `GPT-6 Sol (Non-reasoning)`: 52
- AA `GPT-5.6 Sol (Non-reasoning)`: 51
- BM `Kimi K3`: 51
- BM `Hy4 Preview`: 51
- BM `Ox Alpha (stealth)`: 51
- BM `Gemma 4 31B`: 51
- BM `Gemma 4 31B 4-bit`: 51
- AA `Gemini 3.5 Flash (High)`: 39
- AA `GPT-5.5 (Non-reasoning)`: 35

Reasons in short: models outside the catalog (older Gemini, Muse Glimmer/Spark Open/Spark 1.1, GPT-5.5 Pro/Instant), non-reasoning variants (the catalog exposes no such level), Gemini names given without an effort (agy catalog ids carry the effort, so no single id is certain), plan names (Pro, Max, Ultra), and our-runs custom runners (`agy`, `muse`, `*-review`) that record no model.
