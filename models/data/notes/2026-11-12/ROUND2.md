# Round 2: what the new data changed or settled

Built after merging `rows/r2-*.jsonl` with `checks/r2-*` into `data/rows.jsonl` (94,402 rows in all; 79,420 are round-2 rows and 72,410 of those carry a catalog `model_id`). Every round-2 row has a checker verdict (counts in the table below). Nothing was dropped and no value was edited: a `wrong` verdict keeps the value and the checker's correction sits beside it in `corrected` (a structured value where the checker gave one, else `{"text": <checker note>}`).

Labels: **[stated]** = a source or a checker says it; **[inferred]** = my reading of the rows; **[unknown]** = nothing in the data answers it. Row ids are `r2-<file>-<n>` unless shown otherwise; `benchmarks-1880…` are older ids.

## 0. What the merge did

| Round-2 file | Rows | ok | wrong | unverifiable |
|---|---:|---:|---:|---:|
| r2-saved-cost-time-effort (rows keep source names AA / BM / VE) | 63,490 | 63,487 | 3 | 0 |
| r2-bughunt-merge-fix (source BM) | 13,488 | 13,353 | 7 | 128 |
| r2-own-runs-matched-quality | 1,730 | 1,703 | 1 | 26 |
| r2-quota-units | 374 | 333 | 16 | 25 |
| r2-judge-verify-extract-public | 214 | 206 | 8 | 0 |
| r2-theo-evalboard-video | 55 | 47 | 1 | 7 |
| r2-native-boards-and-zero-coverage | 54 | 35 | 5 | 14 |
| r2-browser-low-medium | 15 | 12 | 3 | 0 |

- `catalog.json` existed, so `model_id` was set from it by `scripts/merge_rows.py` only where the name (plus effort for agy) matches a catalog name or id exactly, or the source's served id is a catalog id (Bug Hunt). The merge script now also stores prose corrections in `corrected`.
- **Left null on purpose [stated rule: never guess]:** agy rows whose effort is not stated (Gemini 4 Carbon / Argon / 3.8 Flash on boards that give no effort: 293 + 269 + 287 rows; the agy ids carry the effort, so the id is not certain); Vals/AA labels "Wonder" and "Wonder Full" (12 rows each; not exact catalog names); Muse Wonder 1.0 Bug Hunt board mean (mixes standard and contributor ids); non-reasoning variants; the 128 `musespark13` etc. rows whose effort label conflicts between source files (effort unknown, `unverifiable`). The council asked that single-effort Gemini/Muse rows map: they map where the effort is stated, and not where it is not.
- Bug Hunt: all 133 "planted bugs fixed" rows are now `quality` / `review` (89 current, 44 superseded receipts, both flagged), 13,488 board, run, repo-leg and false-positive rows were added. 7 `musespark12` leg rows carry a false VOID flag that the checker says contradicts the source ("RUN IS VALID"); kept, corrected in `corrected`, not in scope for any catalog model. Rows overlap (board mean, runs, legs, superseded): row counts are not samples.
- Unchecked rows left from round 1: 7,600 of 8,660 AA rows (sampled by design). Nothing in round 2 is unchecked.

Coverage effect (listed catalog model x effort pairs, 163): pairs with no quality row went from 39 (round-1 rows only) to **36**; the council's 41 predates the Bug Hunt refiling. Newly covered: Muse Ember low and medium, Opus 4.6 high, plus effort-unstated quality rows for Mythos 5.1 / 5.2 and Wonder Full. Still no quality row at any effort: Mythos 5.1 (all five efforts), Mythos 5.2 (low to xhigh), every `ultra` tier, agy-route Opus 5.5 and Sonnet 5.5 (all six ids), GPT-OSS 120B via agy, Muse Wonder / Wonder Full minimal-medium, Muse Ember minimal and high, Muse Spark 1.2 minimal-high. These are unknown quality, not good quality. Judge rows now exist (134 quality rows with `task_kind` judge from the round-2 own-run rows; none in round 1) but no row measures judge accuracy.

## Council A

**A1. Effort curves with cost, tokens, time, repeats.** Partly settled.
- SWE-Marathon v1.1 now has 45,420 trial rows and 6,883 aggregates with per-trial cost, tokens, steps, duration and Wilson 95% intervals (checker re-derived all of them). It holds previous-generation models and different harnesses; there is **no Fable 5.2, Opus 5.5 below xhigh, Sol 6.1 below max, or Carbon cost** (Carbon high has pass rate 53.8% on 160 trials with null cost, 30.2M tokens per trial). Highlights, 160 trials each [stated by the board, computed means]: Opus 5.5 xhigh 45.6% at $69.3 vs max 46.2% at $163.9 (a 0.6-point gap at 2.4x the cost); Opus 5 low/medium/high/xhigh 41.2/45.0/48.8/46.9% at $28.9/35.0/39.7/45.8; Sonnet 5.5 max 51.2% at $169.1; Haiku 5.5 max 50.0% at $22.1; Sol 6.1 max 42.5% at $7.9 (26.7M tokens) vs Astra max 42.5% at $51.8; Astra low/medium/high/xhigh/max 41.4/43.1/39.2/36.2/42.5%. [inferred] On this board effort above medium or high does not buy a pass-rate gain for Astra or Opus; the intervals are wide (n=160 per cell) and no paired test exists.
- FrontierSWE v2 (every model at `max` per Anthropic's card; 34 tasks, 5 trials, 20 h budget): mean@5 Fable 5.2 69.9% at $168.78 and 16.5 h per trial, Astra 65.5% at $1,029.65 and 12.1 h, Carbon 61.2% at $61.93 and 12.6 h. **Settled [stated, checked]:** Astra costs about 6x Fable 5.2 per trial and scores lower on this board; the Astra-against-Fable cost order from council B's premise is reversed. **Not settled:** matched per-task cost and time per trial are not in the saved page.
- Fable 5.2 CursorBench curve is now rows (benchmarks-1880…1884 for scores; costs read from the chart by pixel, approximate): 53.2 / 54.8 / 56.9 / 56.3 / 60.0 at low to max for about $4.0 / $4.7 / $9.7 / $15.6 / $33.0 per task. High (56.9) scores at least as high as xhigh (56.3) at 62% of its cost; max (60.0) is the best point at 2.1x xhigh's cost. Single results, no repeats.
- Missed by the gatherer, found by the checker (not yet rows): system card section 8.4 FrontierCode 2.0 gives Fable 5.2 low to max as 34.2 / 37.6 / 45.3 / 49.1 / 45.7 at $2.10 / $2.48 / $6.72 / $14.19 / $44.70 per task, max below xhigh at about 3x cost, 22 of 660 max attempts timed out. This is the clearest "max is not better" evidence for Fable. It disagrees with CursorBench, where max wins: one rule for "Fable max" is not supported either way.
- Argo-Bench (75 rows + 64 chart points), DeepSWE v1.1 (995 rows), Vals effort chart (108), SWE Atlas (112) were extracted. Vals, DeepSWE and Argo have no Fable 5.2, Sol 6.1 or Carbon effort sweeps. Terra 6.1 on Bug Hunt: xhigh (11, 9, 14) vs max (34, 42, 46) is source data; the older-generation DeepSWE Terra step is 9.4 points (row note said 4.9, marked wrong) and does not explain it.

**A2. Own output quality against ground truth.** Partly settled; small n.
- 40 blind-graded samples (320 score rows, two graders: Opus 5.5 high and Terra 6.1 max, each graded its own model in 68 flagged cases; grader agreement out of 40: asked 26, correct 22, complete 15, precise 23). Subjects: judges (Terra low x3, Terra max, Sol 6.1 medium/high, Opus medium/high, Haiku low, Fable 5.1), synthesis (Haiku low, Sol medium x4, Terra low x2, Opus medium/high), review finders (one each Fable 5.2, Astra, Sol, Terra, Opus), implement (Astra xhigh, Fable 5.2 medium, Carbon high), one Sonnet 5.5 high verify. No Sonnet low and no Muse sample was graded. [inferred] Cheap judges and writers (Terra low, Sol medium, Haiku low) were graded in the same 4-5 band as expensive ones on these 40 samples; that is consistent with, not proof of, equal quality: n is 1-4 per cell and grades are model opinions.
- Objective cases recovered: 7 Astra review findings each cite a saved failing assertion (a later rerun: 5 passed, 2 failed); three same-head Terra max accept-then-correct follow-ups; saved negative controls for the evidence judge (1105: 2 criterion-level misses, 1 overall false pass; the row's "2 wrongly passed" was marked wrong).
- Review to fixer: 608 items over two runs, fixers listed 485 as fixed. Not independent proof of the findings.
- The 789 Terra 6.1 max verify records have **no accuracy label** [stated by gatherer and checker]. Recoverable but not yet in rows: the journal has 685 `correct` (needs correction) vs 99 `accept` verdicts; that describes how often the verifier sent work back, not whether it was right.
- 29 agents (agy, muse, muse-review placeholders; gemini-3.8-flash) have no operational row; 5,783 of 5,812 agents are covered.
- 26 review-to-fixer rows (Sol high credit-decision, Terra low box) are `unverifiable`: the request was Terra max for both and the recorded attribution conflicts.

**A3. Subscription units.** Partly settled; per-run quota still **unknown**.
- Codex 5-hour estimates are rows (Plus and Standard Business identical, messages per 5 h, estimates not caps): Astra 5-45, Sol 6.1 15-160, Terra 6.1 35-285, Sol 6 15-150, Luna 6 350-3,000. Credit rates equal 25 credits per API dollar at Standard speed for all eight priced models [computed]; Fast is 2.5x on included usage and 2x on purchased credits; Ultrafast 8x included and 6x purchased for Astra and Sol 6.1 (the "up to 8x faster" figure is stated for Astra only).
- Claude: Max $100 = 5x Pro, Ultra $200 = 10x Pro weekly with no five-hour limit for verified accounts, a separate weekly Fable limit ("up to half" of the weekly limit; an upper bound, not a measured 50%). Google AI Ultra is 5x or 20x Pro depending on tier; no absolute numbers published. Wonder Full: no public API tariff found (not proof none exists), so its dollar basis stays unknown.
- Gemini introductory tariff vs announced Standard rates are separate rows (AA's Carbon and Argon figures use the announced rates); GPT-5.6 Sol promo $4/$20 until 2026-11-30 and "at least through 2026-11-21" on the Codex page are compatible, not a conflict (checker's correction applied in `corrected` on r2-saved-cost-time-effort-57183…57185 and r2-quota-units-72).
- Theo's corrected report (as saved): Opus 5.5 empties the weekly limit at about $3,421 API per account-week (2.9% per $100), Fable 5.2 limit at about $705 (7.1% per $100), ratio 2.45x [computed from his rounded figures, one account, projected]. Our own fleet regression (proxy dashboard x Claude logs): 9.04 vs 4.48 weekly points per $100 (2.0x) and 18.4 on the Fable limit alone; rows are `unverifiable` as rates (heuristic fit, Fable 5.1 folded in). Both are in the same direction: Fable consumes plan share at roughly 2-2.5x Opus per API dollar, not the spoken 5x (the 5x figure in Theo's report is Fable 5.1 per output token). [inferred]
- Per-agent billed tokens and API-equivalent cost medians exist for 2,528 joined swarm agents (Claude and Codex logs; matching by 300-character prefix and a time window, so some mis-joins are possible); 8 groups are `wrong` because one Codex session mixed Terra low and Sol turns. agy and muse logs were not parsed: tokens and quota for those stay unknown. Plan share per run: no record exists.

**A4. Theo's evalboard.** Mostly unchanged: still unknown.
- 55 rows from the recovered frames: the 8-PR review board (two xhigh review runs, Astra $20.69), the Anthropic launch table, ts-rust 4 of 61 and T3 Code 6 of 83 for Fable 5.2 max (two different boards; the earlier merged note was wrong, row 54), Terra 6.1 max 0 of 68 on T3 Code architecture (not the review board).
- Judge identities, prompts, commits, harness, repetitions, and cost/time definitions are **not recoverable from the frames**; the YouTube page was unavailable in the saved copy (this does not prove the description link is gone); no headless browser was driven. The unreadable Sol 6.1 and Astra review rows (video-219, -220) stay unverifiable.

**A5. Missing operating points.** Largely a gap report.
- Browser: the only low/medium rows are Anthropic's OSWorld 2.1 chart (82-task offline subset, partial credit): Sonnet 5.5 low 57.9% $0.68, high 73.2% $1.38, xhigh 81.1% $2.22, max 83.9% $5.73; GPT-6 Luna 19.2/37.5/42.3/44.8/48.9% at $0.04-$0.20 from low to max (the checker found the Luna and Sonnet low points; only 12 + 3 rows were gathered, so Luna low/medium and Sonnet low need adding). Desktop operation, not browser, and vendor-run. Luna medium 37.5% at $0.13 is the only "cheap and legal effort" quality number. Haiku 5.5 medium 20.3% is Terminal-Bench 4.0, mis-tagged browser. Nothing for Terra, Sol 6.1, Carbon or Muse at low/medium.
- Judge/verify/extract/synthesize public evidence is indirect (see CONFLICTS B2): Arena text_factuality (preference), Agent Arena tool-hallucination scores, Vectara HHEM-2.3 (hallucination rate, single-document), LiveBench per-group means (including table reformat, saturated at 94.1-100). No exact structured-extraction or judge-accuracy set for the catalog models was found. [unknown] whether Haiku, Luna, Ember or Terra low are adequate for judge, verify or extract.

## Council B

**B1. Cost/time/token fields into rows.** Done: FrontierSWE cost and hours per trial, SWE-Marathon per-trial cost/duration/tokens, system card table 8.1 (85 rows) and CursorBench cost and score, Codex messages per 5 h by model, AA Briefcase and GDPval intervals (1,429 + 301 rows with bounds), the 133 Bug Hunt rows refiled to quality. The Astra-vs-Fable FrontierSWE order is settled as above. AA intervals: Fable 5.2 high 1667.48-1687.40 overlaps Opus 5.5 high 1673.72-1691.89, and Carbon medium 1590.49-1612.33 overlaps high 1600.75-1621.24; overlap does not make a tie (no paired test; GDPval confidence level not stated).

**B2. Billed tokens and plan share per agent.** Per-agent token and API-equivalent cost medians/p90 by model, effort, tier: done for Claude and Codex (see A3). Cached-input handling: Codex credits have no cache-write charge; Gemini caching is implicit only; AA's cache-write cost is null for Argon. Plan share per run: unknown. The two signed-in vendor usage pages remain `needsBrowser`.

**B3. Matched and overturned verdicts from own runs.** Done for the recoverable cases: 3 same-head accept-then-correct follow-ups (all Terra max), 7 Astra findings with saved failing assertions, finder triage (Fable 5.2 xhigh 24 reports/17 confirmed, Astra xhigh 7/6, Carbon high 16/5, Muse Wonder Full high 5/0, on different commits and rubrics; the Carbon and Muse identity rests on a saved screen only), five-finder helper review (Terra max 22 reported, 15 triage-real clusters; Opus xhigh 14/14; Fable 12/11; Astra 11/12; Sol xhigh 10/9; clusters split and merge, so no precision rates), 6 tournaments. Split by project, speed tier (null = not recorded, never assumed standard). Verify verdicts contradicted by a second verifier: only 3 found by hand, a floor not a rate. Sonnet 5.5 low and Haiku 5.5 low: no graded sample for Sonnet low, one writing and one judging sample for Haiku low: still unknown quality.

**B4. Bug Hunt per-run data and Theo's board.** Bug Hunt per-run and per-repo rows are in (checked, commit 269416b). Confirmed: Astra high 1 run (35), xhigh 1 run (43), max 3 runs (48, 40, 47); Sol 6.1 high 2 (38, 35), xhigh 3 (41, 43, 44); Terra 6.1 xhigh (11, 9, 14), max (34, 42, 46); Carbon high (58, 62, 52), medium (55, 57, 56); no Carbon low run and no Terra effort between xhigh and max (the gaps are real). False-positive fixes: zero in every source file, but the per-run zero rows (326) are derived from one README sentence, not an independent field. Per-run costs are blank in `runs.csv`. Theo's board: see A4.

**B5. Public measurements for weak kinds, native board re-captures.** Judge agreement with human labels, claim verification, structured extraction: nothing direct found (see A5). Native Terminal-Bench board: Fable 5.2, Carbon, Sol 6.1 below max and Opus 5.5 / Sonnet 5.5 below max remain absent; 4.0 and 4.1 Harbor rows are regrades of the same trials (count once). arena.ai Code and Agent boards returned Cloudflare challenges; no browser was driven, so they stay in `needsBrowser`. The Gemini post-2026-12-01 repricing could not be captured (the date is in the future); AA's Carbon/Argon dollars use the announced Standard rates.

## Council C

**C1. Unread metrics and merge fix.** Done (see sections 0 and A1/B1). The 89 current Bug Hunt rows are quality/review; the 44 superseded are kept and flagged. Single-effort Gemini/Muse mapping: see section 0.

**C2. Browser low/medium and the k500 chart.** The cut-off chart in k500.jpg is the OSWorld-style computer-use row of the launch table (values match an independently extracted 500-second frame; the cited path `raw/r2-theo-evalboard-video/k500.jpg` does not exist, the frame is `raw/video/key/k500.jpg`). Browser low/medium: see A5. WebArena, WorkArena, Online-Mind2Web and LiveBench browser per-effort exports were not obtained. [unknown]

**C3. Judge, adversarial verify, synthesize.** No public leaderboard for the catalog models found for judge accuracy or claim refutation; synthesis faithfulness only via Vectara HHEM (single-document). Own-run matched pairs and tier splits: see A2/B3.

**C4. Absolute quota.** See A3. Absolute per-window token counts are not published by any vendor; only multiples of Pro, message ranges for Codex, and Theo's measured dollars per account-week.

**C5. Wonder curves, Carbon large-repo, bottom frame of the review table.** muse-wonder-1.0 and muse-wonder-full-1.0: still no quality row at minimal-medium; Wonder Full max has SWE-Marathon 53.1% (29.1M tokens, cost null) and Wonder max 52.5% (49.5M tokens). Swarm's muse default (muse-wonder-1.0 medium) therefore still has **0 quality rows** [stated by the coverage table]. Carbon large-repo grounding: no Theo run found; the Argon 51-67% wrong-claim figures stay Argon-only. The cut-off bottom frame of the 8-PR table was not recovered beyond the two xhigh runs.

## Council D

**D1. Matched quality for judge, verify, extract, synthesize, lookup across efforts.** Only what A2/B3 describe. No effort-matched sets for these kinds; no new controlled bakeoff was run (research-only rule).

**D2. Per-agent quota metering.** As A3/B2. Tokens by type and speed tier applied per group exist for Claude and Codex; five-hour and weekly pool draw per model/effort/kind is a fleet-level regression only (unverifiable); agy/muse unmeasured.

**D3. Same-harness effort curves with repeats.** Bug Hunt is the only board with repeats at several efforts for the catalog models (Carbon high/medium, Sol 6.1 high/xhigh, Terra 6.1 xhigh/max, Astra max). The Terra cliff is source data and unexplained; Carbon low versus medium on AA (62.6 vs 60.6) is not established as noise or as real, and Bug Hunt Carbon medium (55, 57, 56) and high (58, 62, 52) overlap and there is no low run, so the "Carbon low > medium" inversion cannot be tested there; it rests on one AA result (fractions of 99 tasks).

**D4. Zero-coverage cells.** Reported as gaps (section 0 list). No public source for Mythos 5.1/5.2 effort curves, agy-route Opus/Sonnet 5.5 or GPT-OSS 120B was found in the data; those cells should be treated as unmeasured, not default picks. Wonder Full list price: none found.

**D5. Browser at legal effort, long-context cliffs, Theo large-repo replication.** Browser: A5. Long-context wrong-claim rates across 100k/272k/1M: no data. Theo large-repo boards cannot be replicated from the frames (A4); SWE Atlas (112 rows) is in the data for comparison but its relation to video-80 is not resolved.

## Open items that would change the numbers most
1. Extract FrontierCode 2.0 section 8.4 and the OSWorld Luna/Sonnet low-medium points (found by checkers, not yet rows).
2. Extract the Terra max verify verdict mix (685 correct, 99 accept) and the 29 excluded agents.
3. Mark the 26 attribution-conflicted fixer rows as Terra-max requests in the next gathering pass.
4. Signed-in vendor usage pages and arena.ai boards need a browser run at medium effort or lower.
5. Any real quality number for Haiku 5.5 low, Sonnet 5.5 low, Terra 6.1 max as verifier, Muse default: none exists in the data.
