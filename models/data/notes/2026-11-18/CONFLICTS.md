# Conflicts (run 2026-11-18)

Two kinds of entry: (1) sources that disagree beyond their stated test conditions; (2) bookkeeping the merge was asked to list. Nothing here was dropped or edited: every row is kept in `rows.jsonl`. Readings of why a gap exists are labelled **inferred** when the sources do not say.

## Merge bookkeeping

- Row ids already in `prior/rows.jsonl`: **0**. This run's ids are `<source>.20261118-<n>`; the earlier ones are `<source>-<n>`; no id collides.

## This run's rows against each other

### 1. Public sources on "6.2 is cheaper and more token efficient" (Fitz's claim)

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
- **our-runs medians that mix populations**: our-runs.20261118-191, -192, -193 (Sol medium extract: wall time median and p90, context tokens) mix 10 extract agents at the fast tier, 10 at standard and 12 lender-name classification agents (250 to 500 s, over 100k tokens); the checker marks them `wrong` and gives the split values in `corrected`. The original values are kept. They are not comparable with the Sol low or high extract cells (standard tier only) or the Astra medium extract cell (lender names only).

## This run against `prior/rows.jsonl`

`prior/rows.jsonl` holds no row for `gpt-6.2-sol` or `gpt-6.2-astra`, so no 6.2 value contradicts an earlier 6.2 value. The comparisons with earlier rows are the predecessor pairs in section 1 (AA prior rows for 6.1 Sol and 6 Astra against this run's 6.2).

## Checker verdicts that changed what a lead can use (kept as written, correction beside the value)

341 rows are `wrong` (artificialanalysis 246, benchmarks 70, slopalytics 22, our-runs 3). The values themselves were confirmed; most errors are labels: the benchmark name with a field marker appended (so the row matches no board until corrected), the metric name not matching the composite board, the unit `USD` where `USD/1M tokens` is required for a price, the task_kind (AutomationBench is not a browser board, LiveBench Design is not browser work), and the effort recorded null where the source labels the record `max` (Vals, 36 rows). Each row's `check_note` states its error and `corrected` holds the checker's correction. **Rows with a wrong benchmark or metric name do not count toward a board until imported with the correction**; that is a decision for the import step, not made here.

