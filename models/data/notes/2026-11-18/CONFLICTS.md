# Conflicts (run 2026-11-18)

Two kinds of entry: (1) sources that disagree beyond their stated test conditions; (2) bookkeeping the merge was asked to list. Nothing here was dropped or edited: every row is kept in `rows.jsonl`. Readings of why a gap exists are labelled **inferred** when the sources do not say.

## Merge bookkeeping

- Row ids already in `prior/rows.jsonl`: **0**. This run's ids are `<source>.20261118-<n>`; the earlier ones are `<source>-<n>`; no id collides.
- `replaces` removed because the checker did not find the same measurement: **0**. All 570 `replaces` rows (own-evals, re-scored 2026-11-18 against the 2026-11-16 rows) are `ok` with `sameMeasurement` true and every named earlier row exists in `prior/rows.jsonl` with the same model, effort, benchmark, metric and unit (the own-evals check states that last test is the checker's extra check, not proof that every test condition is the same). They stay as replacements. 547 carry an unchanged value; 23 changed value, listed next.

### Replacements whose value changed (same measurement per the checker, re-scored)

| id | model | effort | metric | earlier | now | change |
|---|---|---|---|---|---|---|
| own-evals.20261118-893091368586 | claude-fable-5-2 | low | head-to-head place | 34.0278 | 60.7576 | +26.73 |
| own-evals.20261118-55066931468 | claude-fable-5-2 | medium | head-to-head place | 64.8148 | 78.6364 | +13.82 |
| own-evals.20261118-390870715837 | claude-fable-5-2 | high | head-to-head place | 68.75 | 55.1515 | -13.6 |
| own-evals.20261118-746947314033 | claude-fable-5-2 | xhigh | head-to-head place | 57.8704 | 63.0303 | +5.16 |
| own-evals.20261118-246144809563 | gpt-6-astra | low | head-to-head place | 30.3241 | 42.4145 | +12.09 |
| own-evals.20261118-960042057932 | gpt-6-astra | medium | head-to-head place | 14.3519 | 44.1239 | +29.77 |
| own-evals.20261118-262670393849 | gpt-6-astra | high | head-to-head place | 41.4352 | 48.8248 | +7.39 |
| own-evals.20261118-796933829176 | gpt-6-astra | xhigh | head-to-head place | 56.713 | 80.1282 | +23.42 |
| own-evals.20261118-805051704315 | gemini-4-carbon-medium | medium | head-to-head place | 70.0669 | 38.425 | -31.64 |
| own-evals.20261118-331132926951 | gemini-4-carbon-high | high | head-to-head place | 71.1538 | 55.8824 | -15.27 |
| own-evals.20261118-423850036047 | gemini-4-hydrogen-medium | medium | head-to-head place | 35.1171 | 49.7786 | +14.66 |
| own-evals.20261118-615422846282 | muse-wonder-full-1.0 | medium | head-to-head place | 40.7738 | 74.8148 | +34.04 |
| own-evals.20261118-400130104739 | muse-wonder-full-1.0 | high | head-to-head place | 63.3929 | 86.2963 | +22.9 |
| r2-quota-units.20261118-33903809195 | muse-wonder-1.0 | (none stated) | weekly limit use per $100 of API-equivalent work | 32.707 | 32.228 | -0.479 |
| r2-quota-units.20261118-832920615005 | muse-wonder-1.0 | low | weekly limit points per good result, judge pick | 0.1573 | 0.155 | -0.0023 |
| r2-quota-units.20261118-767982909757 | muse-wonder-1.0 | medium | weekly limit points per good result, judge pick | 0.1965 | 0.1936 | -0.0029 |
| r2-quota-units.20261118-135401188253 | muse-wonder-1.0 | medium | weekly limit points per good result, judge hand-on | 0.0127 | 0.0125 | -0.0002 |
| r2-quota-units.20261118-533785126677 | muse-wonder-1.0 | medium | weekly limit points per good result, verify | 0.2071 | 0.204 | -0.0031 |
| r2-quota-units.20261118-650382702534 | muse-wonder-1.0 | medium | weekly limit points per good result, extract | 0.0739 | 0.0728 | -0.0011 |
| r2-quota-units.20261118-51102554482 | muse-wonder-1.0 | medium | weekly limit points per good result, browser | 0.3566 | 0.3513 | -0.0053 |
| r2-quota-units.20261118-521663870295 | muse-wonder-1.0 | medium | weekly limit points per good result, large-repo | 0.0286 | 0.0282 | -0.0004 |
| r2-quota-units.20261118-405556406691 | muse-wonder-1.0 | high | weekly limit points per good result, judge pick | 0.1905 | 0.1877 | -0.0028 |
| r2-quota-units.20261118-285921754986 | muse-wonder-1.0 | high | weekly limit points per good result, judge hand-on | 0.0134 | 0.0132 | -0.0002 |

The 13 `head-to-head place` rows (planning contest, a % of head-to-head wins) moved by 5 to 34 points for entrants that were not re-run: the contest was re-ranked when the 6.2 entries joined, so the earlier value is a different field of competitors. **Inferred** from the request ("T6 places moved for every entrant with the re-ranking, so they are noisy"): these replacements are the same cell and test but not the same competition; a lead should not read the old and new value as drift of one model. The ten Muse quota rows moved by under 2%. Both stay as replacements, as the checker found them the same measurement, with this caution.

## This run's rows against each other

### 1. Public sources against our eval on "6.2 is cheaper and more token efficient" (Fitz's claim)

Artificial Analysis Intelligence Index v5.0.1 (weighted per Index task; the 6.1 Sol and 6 Astra rows are from `prior/rows.jsonl`, the 6.2 rows from this run, same index version). USD are list-price dollars.

| pair | effort | index (old to new) | USD per task (old to new) | s per task (old to new) | output tokens per task (old to new) |
|---|---|---|---|---|---|
| gpt-6.1-sol to gpt-6.2-sol | low | 34.8 to 40.6 | 0.16 to 0.18 (+14%) | 111 to 92 (-18%) | 5838 to 5980 (+2%) |
| gpt-6.1-sol to gpt-6.2-sol | medium | 46.3 to 52.7 | 0.36 to 0.41 (+13%) | 254 to 195 (-23%) | 13518 to 13651 (+1%) |
| gpt-6.1-sol to gpt-6.2-sol | high | 50.3 to 54.9 | 0.59 to 0.56 (-5%) | 438 to 275 (-37%) | 22606 to 20160 (-11%) |
| gpt-6.1-sol to gpt-6.2-sol | xhigh | 52.5 to 55.7 | 0.76 to 0.65 (-15%) | 586 to 321 (-45%) | 30241 to 24323 (-20%) |
| gpt-6.1-sol to gpt-6.2-sol | max | 54.6 to 57.3 | 1.27 to 1.01 (-20%) | 1313 to 512 (-61%) | 67824 to 40360 (-40%) |
| gpt-6-astra to gpt-6.2-astra | low | 43.3 to 45.7 | 1.42 to 0.66 (-54%) | 240 to 108 (-55%) | 9126 to 5216 (-43%) |
| gpt-6-astra to gpt-6.2-astra | medium | 51.6 to 57.0 | 2.73 to 1.62 (-41%) | 441 to 270 (-39%) | 18052 to 13165 (-27%) |
| gpt-6-astra to gpt-6.2-astra | high | 54.8 to 60.1 | 3.24 to 2.07 (-36%) | 572 to 356 (-38%) | 23133 to 17828 (-23%) |
| gpt-6-astra to gpt-6.2-astra | xhigh | 55.3 to 61.6 | 3.66 to 2.52 (-31%) | 694 to 444 (-36%) | 26724 to 22238 (-17%) |
| gpt-6-astra to gpt-6.2-astra | max | 56.9 to 62.1 | 6.24 to 4.00 (-36%) | 1484 to 821 (-45%) | 51973 to 41029 (-21%) |

Our eval (own-evals, standard tier, list-price dollars, `quality %` is the test's main metric named in the first column; planning contest = head-to-head place %). Same items, efforts and judges for each pair. Per-item cost and minutes:

| test (main metric) | effort | pair | quality % old to new | USD per unit old to new | minutes per unit old to new |
|---|---|---|---|---|---|
| browser (tasks right) | low | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 91.7 | 0.172 to 0.200 (+16%) | 1.29 to 1.94 (+51%) |
| browser (tasks right) | medium | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 91.7 | 0.192 to 0.235 (+22%) | 1.52 to 2.64 (+74%) |
| extract (exact answers) | low | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 100.0 | 0.067 to 0.083 (+24%) | 0.39 to 0.41 (+8%) |
| extract (exact answers) | medium | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 100.0 | 0.067 to 0.082 (+22%) | 0.38 to 0.49 (+28%) |
| extract (exact answers) | high | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 100.0 | 0.080 to 0.098 (+22%) | 0.46 to 0.60 (+31%) |
| judge hand-on (points carried) | low | gpt-6.1-sol to gpt-6.2-sol | 42.9 to 56.0 | 0.076 to 0.070 (-8%) | 0.60 to 0.59 (-0%) |
| judge hand-on (points carried) | medium | gpt-6.1-sol to gpt-6.2-sol | 50.0 to 58.3 | 0.070 to 0.087 (+24%) | 0.72 to 1.01 (+40%) |
| judge hand-on (points carried) | high | gpt-6.1-sol to gpt-6.2-sol | 50.0 to 53.6 | 0.087 to 0.125 (+44%) | 1.07 to 1.82 (+70%) |
| judge hand-on (points carried) | medium | gpt-6-astra to gpt-6.2-astra | 47.6 to 59.5 | 0.414 to 0.349 (-16%) | 0.89 to 1.00 (+12%) |
| judge pick (sets judged right) | low | gpt-6.1-sol to gpt-6.2-sol | 60.0 to 50.0 | 0.085 to 0.072 (-15%) | 0.53 to 0.47 (-13%) |
| judge pick (sets judged right) | medium | gpt-6.1-sol to gpt-6.2-sol | 63.3 to 53.3 | 0.090 to 0.091 (+1%) | 0.69 to 0.95 (+38%) |
| judge pick (sets judged right) | high | gpt-6.1-sol to gpt-6.2-sol | 60.0 to 60.0 | 0.093 to 0.122 (+31%) | 1.03 to 1.84 (+78%) |
| judge pick (sets judged right) | medium | gpt-6-astra to gpt-6.2-astra | 60.0 to 63.3 | 0.491 to 0.340 (-31%) | 0.73 to 0.77 (+4%) |
| large-repo (questions right) | low | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 43.8 | 0.227 to 0.189 (-17%) | 1.88 to 1.35 (-28%) |
| large-repo (questions right) | medium | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 90.6 | 0.282 to 0.596 (+112%) | 2.78 to 4.53 (+63%) |
| large-repo (questions right) | high | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 95.8 | 0.408 to 0.970 (+138%) | 4.04 to 6.46 (+60%) |
| large-repo (questions right) | max | gpt-6.1-sol to gpt-6.2-sol | 100.0 to 97.9 | 0.491 to 1.570 (+220%) | 5.62 to 11.96 (+113%) |
| large-repo (questions right) | medium | gpt-6-astra to gpt-6.2-astra | 100.0 to 87.5 | 1.429 to 2.226 (+56%) | 2.10 to 3.56 (+70%) |
| planning contest (head-to-head place) | low | gpt-6-astra to gpt-6.2-astra | 42.4 to 2.8 | 1.121 to 0.891 (-21%) | 1.99 to 1.35 (-32%) |
| planning contest (head-to-head place) | medium | gpt-6-astra to gpt-6.2-astra | 44.1 to 22.0 | 1.239 to 1.712 (+38%) | 2.63 to 2.61 (-1%) |
| planning contest (head-to-head place) | high | gpt-6-astra to gpt-6.2-astra | 48.8 to 32.8 | 1.791 to 4.000 (+123%) | 3.36 to 6.17 (+84%) |
| planning contest (head-to-head place) | xhigh | gpt-6-astra to gpt-6.2-astra | 80.1 to 42.1 | 3.105 to 7.396 (+138%) | 6.37 to 7.72 (+21%) |
| verify (right verdicts) | low | gpt-6.1-sol to gpt-6.2-sol | 75.0 to 80.6 | 0.087 to 0.092 (+6%) | 0.66 to 0.63 (-5%) |
| verify (right verdicts) | medium | gpt-6.1-sol to gpt-6.2-sol | 75.0 to 83.3 | 0.099 to 0.149 (+50%) | 0.74 to 1.20 (+63%) |
| verify (right verdicts) | high | gpt-6.1-sol to gpt-6.2-sol | 75.0 to 83.3 | 0.113 to 0.281 (+149%) | 0.94 to 2.45 (+159%) |

**Where they disagree.** Public (AA): both 6.2 models score higher at every effort, run faster at every effort, and cost less per Index task for Astra at every effort and for Sol at high to max; Sol 6.2 costs 13 to 14% more at low and medium. Our eval: Sol 6.2 costs more per item in most cells (about 22% more on extract, 16 to 22% on browser, 2.1 to 3.2 times on large-repo medium to max, 44 to 149% more at high on hand-on, judge pick and verify) and runs slower from medium up; Astra 6.2 costs less on the judge cells at medium but more on large-repo and on planning from medium up. Its quality points lean worse on large-repo, browser, Sol judge pick (low, medium) and the Astra planning contest, and better on judge hand-on and verify. AA's tasks and ours differ in kind and size (AA weights nine suites; ours are seven small tests, large-repo having 2 items), and the checkers flag our T5 as a narrow sample; the data cannot say which is right for swarm's steps. The request says no 6.2 pair differs significantly (lowest p 0.125) in our eval. Not resolved by this merge.

### 2. Slopalytics against Artificial Analysis: speed and time per task

The same models and efforts, both sourced from AA data, differ by 6 to 16% in speed and, in proportion, in time per task. Slopalytics states no unit for time per task ("lower is better"). **Inferred**: different timing basis (for example excluding time to first token); the sources do not say.

| model | effort | AA tokens/s | slopalytics tokens/s | AA time per Index task (s) | slopalytics time per task (unit unstated) |
|---|---|---|---|---|---|
| gpt-6.2-astra | high | 50.1 | 58.4 | 356.1 | 305.2 |
| gpt-6.2-astra | low | 48.2 | 56.3 | 108.1 | 92.7 |
| gpt-6.2-astra | max | 50.0 | 59.6 | 820.5 | 689.0 |
| gpt-6.2-astra | medium | 48.8 | 57.0 | 269.8 | 230.9 |
| gpt-6.2-astra | xhigh | 50.1 | 56.8 | 444.2 | 391.2 |
| gpt-6.2-sol | high | 73.4 | 79.5 | 274.6 | 253.6 |
| gpt-6.2-sol | low | 65.3 | 70.6 | 91.6 | 84.7 |
| gpt-6.2-sol | max | 78.8 | 85.1 | 512.4 | 474.5 |
| gpt-6.2-sol | medium | 70.1 | 74.4 | 194.7 | 183.5 |
| gpt-6.2-sol | xhigh | 75.9 | 82.0 | 320.5 | 296.8 |

Where the two agree: Intelligence Index, cost per task, output tokens per task, and list prices (every compared value within 0.5%); the benchmarks source's copies of AA records equal the artificialanalysis source's on all 30 groups where both exist.

### 3. Terminal-Bench: same benchmark, different harness

Stated conditions differ (AA Stirrup or Codex harness; Vals Mini-SWE-agent; Harbor leaderboard Codex harness; OpenAI system card), so these are not errors. Astra stays above Sol in every source, but the gap ranges from 0.6 to 5.5 points on Terminal-Bench 4.x and from 9.1 to 12.8 on Science. Effort `None` is the effort the file records; the checker's correction for the Vals leaderboard rows is max. Values in % (AA fractions x100); effort max unless noted.

| benchmark label | model | effort | source | % | row |
|---|---|---|---|---|---|
| Terminal-Bench 4.0 (Vals) | gpt-6.2-astra | None | benchmarks | 63.1 | benchmarks.20261118-791 |
| Terminal-Bench 4.0 (Vals) | gpt-6.2-sol | None | benchmarks | 60.6 | benchmarks.20261118-795 |
| Terminal-Bench 4.0 Benchmark | gpt-6.2-astra | max | benchmarks | 64.1 | benchmarks.20261118-61 |
| Terminal-Bench 4.0 Benchmark | gpt-6.2-sol | max | benchmarks | 60.1 | benchmarks.20261118-199 |
| Terminal-Bench 4.0 Benchmark (top-level field terminalBench40) | gpt-6.2-astra | max | artificialanalysis | 64.1 | artificialanalysis.20261118-314 |
| Terminal-Bench 4.0 Benchmark (top-level field terminalBench40) | gpt-6.2-sol | max | artificialanalysis | 60.1 | artificialanalysis.20261118-14 |
| Terminal-Bench 4.0 effort comparison (Vals) | gpt-6.2-astra | max | benchmarks | 61.6 | benchmarks.20261118-742 |
| Terminal-Bench 4.1 | gpt-6.2-astra | max | benchmarks | 62.1 | benchmarks.20261118-277 |
| Terminal-Bench 4.1 | gpt-6.2-sol | max | benchmarks | 61.5 | benchmarks.20261118-285 |
| Terminal-Bench 4.1 (AA Coding Agent Index, Codex) | gpt-6.2-astra | max | benchmarks | 63.6 | benchmarks.20261118-971 |
| Terminal-Bench 4.1 (AA Coding Agent Index, Codex) | gpt-6.2-sol | max | benchmarks | 58.1 | benchmarks.20261118-1056 |

Terminal-Bench-Science, same reading:

| benchmark label | model | effort | source | % | row |
|---|---|---|---|---|---|
| Terminal-Bench Science 0.1 | gpt-6.2-astra | max | benchmarks | 77.1 | benchmarks.20261118-1553 |
| Terminal-Bench Science 0.1 | gpt-6.2-sol | max | benchmarks | 68.0 | benchmarks.20261118-1563 |
| Terminal-Bench-Science (Vals) | gpt-6.2-astra | None | benchmarks | 71.4 | benchmarks.20261118-799 |
| Terminal-Bench-Science (Vals) | gpt-6.2-sol | None | benchmarks | 58.6 | benchmarks.20261118-803 |
| Terminal-Bench-Science 0.1 Benchmark | gpt-6.2-astra | max | benchmarks | 78.1 | benchmarks.20261118-85 |
| Terminal-Bench-Science 0.1 Benchmark | gpt-6.2-sol | max | benchmarks | 67.6 | benchmarks.20261118-223 |
| Terminal-Bench-Science 0.1 Benchmark (top-level field termin | gpt-6.2-astra | max | artificialanalysis | 78.1 | artificialanalysis.20261118-316 |
| Terminal-Bench-Science 0.1 Benchmark (top-level field termin | gpt-6.2-sol | max | artificialanalysis | 67.6 | artificialanalysis.20261118-16 |

Vals publishes the Astra max point on Terminal-Bench 4.0 twice: leaderboard row 63.131% / $4.69 / 2057 s (benchmarks.20261118-791 to -794) against effort-chart point 61.6% / $3.72 / 1839 s (benchmarks.20261118-742 and neighbours); the checker calls them two separate measurements (chart cost is estimated from tokens). The leaderboard rows have effort null in the file and the checker's correction is effort max (kept in `corrected`; the effort field is not overwritten).

### 4. Other disagreements recorded in the rows

- **Bug Hunt cost for Sol 6.2 max and xhigh**: CSV $5.49 and $3.82, current board JSON and README $7.0 and $3.89 (the board says it corrected long-context pricing request by request). The old estimates are kept as `superseded cost per run before long-context adjustment` (benchmarks.20261118-404, -405), flagged `superseded`; do not count them as independent runs. benchmarks.20261118-315 (Astra xhigh, 60 of 105 planted bugs, mean of 3) is likewise kept and flagged `superseded` by a re-run with file timestamps flattened (its note).
- **Fast tier speed**: bundled Codex catalog says Fast is "2x speed, increased usage" (vendors.20261118-129, Sol) while the product guide says about 1.5x for Astra (vendors.20261118-165) and gives no Sol figure; the gatherer and checker both flag it. Not resolved.
- **Theo's EvalBoard video, Agents' Last Exam**: spoken cost "$289" against the plotted point at about $3 per task (video.20261118-19 note); no cost row was recorded for it. Two rows (78.3 Agents' Last Exam, 64.8 Vals Science Index) are `unverifiable` from the cited frame alone; the transcript supports them.
- **FrontierCode 2.0**: Cognition's owner data (weighted mergeability rubric, flagged internet-use runs score zero) differ from AA's FrontierCode-AA 2.0 numbers; the source notes say they are separate evaluations, and the OpenAI launch chart repeats the owner figures rounded.
- **Agents' Last Exam cost**: OpenAI launch-chart estimate (benchmarks.20261118-1745, "lower than the benchmark-owner Nov 18 list-rate API total divided by 122") against the owner figure; both rows kept.
- **our-runs medians that mix populations**: our-runs.20261118-191, -192, -193 (Sol medium extract: wall time median and p90, context tokens) mix 10 own-eval T3 agents at the fast tier, 10 at standard and 12 lender-name classification agents (250 to 500 s, over 100k tokens); the checker marks them `wrong` and gives the split values in `corrected`. The original values are kept. They are not comparable with the Sol low or high extract cells (T3 standard only) or the Astra medium extract cell (lender names only).
- **our-quality against own-evals planning**: our-quality places (Astra 6.2 plan, 17 entries per task, three judges, one of them same-vendor) and own-evals "head-to-head place %" are different measurements of the same contest (the first note says so); places are correlated across judges.

## This run against `prior/rows.jsonl`

`prior/rows.jsonl` holds no row for `gpt-6.2-sol` or `gpt-6.2-astra`, so no 6.2 value contradicts an earlier 6.2 value. The comparisons with earlier rows are the predecessor pairs in section 1 (AA prior rows for 6.1 Sol and 6 Astra against this run's 6.2) and the 23 changed replacements above. The prior own-evals rows for the 6.1 and 6 cells (570, replaced here) are the same cells the new pairs use.

## Checker verdicts that changed what a lead can use (kept as written, correction beside the value)

341 rows are `wrong` (artificialanalysis 246, benchmarks 70, slopalytics 22, our-runs 3). The values themselves were confirmed; most errors are labels: the benchmark name with a field marker appended (so the row matches no board until corrected), the metric name not matching the composite board, the unit `USD` where `USD/1M tokens` is required for a price, the task_kind (AutomationBench is not a browser board, LiveBench Design is not browser work), and the effort recorded null where the source labels the record `max` (Vals, 36 rows). Each row's `check_note` states its error and `corrected` holds the checker's correction. **Rows with a wrong benchmark or metric name do not count toward a board until imported with the correction**; that is a decision for the import step, not made here.

