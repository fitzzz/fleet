# Conflicts

Run 2026-11-16, source `own-evals` only. Rows in `rows.jsonl`: 570. Compared: this run's rows against each other, and against `prior/rows.jsonl` (94,402 earlier rows).

## 1. Row ids already in prior: none

No id of this run is in `prior/rows.jsonl` (checked all 570). No row carries `replaces` (the checker also found none), so nothing supersedes an earlier row and no "differs from <prior id>" note was needed.

## 2. This run's rows against each other: none beyond the sources' own flags

- No two rows share model, effort, benchmark and metric (0 duplicate cells).
- Large-repo: `questions right` + `answered and wrong` + `not found` is 100% in every cell.
- Every row was re-scored by the checker from the stored returns (570 ok, 0 wrong, 0 unverifiable), so no `corrected` field was needed. That checks the scorer's consistency, not the answer keys or grading design (the checker says so).

## 3. This run against prior rows

No earlier row uses a `swarm eval v1: ...` benchmark, so no cell has two readings of the same measurement. Three places where the earlier data reads differently from this run's, listed so nobody merges them by accident. None is a replacement: the measurements differ.

| # | This run | Earlier rows | Why they differ | Read it as |
|---|---|---|---|---|
| 1 | `weekly limit use per $100 of API-equivalent work`, claude-opus-5-5: **428.745** points per $100 (33 points over $7.70 of work in 2 blocks, 1 stretch; range 415.8 to 441.7), id `r2-quota-units.20261116-658098078510` | `r2-quota-units-94/98/102`, claude-opus-5-5: **4.48, 3.03, 1.12** points per $100 (weekly limit, all models); Fable 9.04 to 9.5, Sonnet 7.55 to 15.22 | Two orders of magnitude apart for the same model. This run's rate rests on only two blocks: the gauge counts all use of the account in the block, so the note itself calls the rate an upper bound; the other 47 Opus blocks sit in stretches shared with other models and are not counted. The earlier rows are fleet regressions over many runs. | Do not use 428.7 as Opus's quota cost; the earlier rows are the better estimate. Flagged, kept. |
| 2 | Plan (T6) `head-to-head place`, gpt-6-astra medium: **14.35%** (lowest of the 13 plan cells; Astra low is 30.3%, high 41.4%, xhigh 56.7%) | `head-to-head place` from `Swarm run wf_c17958ac6141` and others, gpt-6-astra medium: mean place **2.0** over 8 rows (xhigh 2.0 over 2) | Different unit (a share in percent, higher is better, against a 1-based place, lower is better), different task set and different rivals; the earlier places come from blind votes inside single workflows with 3 to 4 entries.  | Direction differs (middle of the field earlier, last here). Not the same measurement, so no `replaces`; both stand. The eval runs every plan effort on one task set, which is the fairer test of effort. |
| 3 | Plan (T6) `head-to-head place`, claude-fable-5-2 medium: 64.8% (low 34.0%, high 68.8%, xhigh 57.9%) | claude-fable-5-2 medium: place 1.0 (1 row) | Agrees in direction (strong at medium). One earlier row only. | No conflict; listed for completeness. |

Also not comparable with earlier rows: the earlier `blind grade: *` and `review finding acknowledged fixed` rows measure other tasks (review/synthesize in real runs); this run has no review or implement rows.

## 4. Test-condition differences inside this run (not conflicts, but they stop two numbers being compared)

- **T6 hazards share** is marked per vendor, because agy plans had three readers against two. `hazards covered` is not comparable across vendors.
- **T6 round-12 fix:** plan paths with a `files/` prefix now count; must-touch and nonexistent-path values moved for 21 plans (the place did not move).
- **T6 place** leaves out each judge's comparisons of its own vendor's plans.
- **Sampling:** agy ran 57 of 308 items and muse 231 of 350; Carbon T2 (9 of 24 items) and T3 (3 of 10) are sampled cells. A thin cell's number is direction, not proof.
- **Logins:** muse and agy ran on their own logins, Claude and Codex through the CLIProxy pool, so quota rates are not on one basis. Rates are upper bounds when a login was shared.
- **Measured differences:** the only pairs the eval itself shows as different are in T1b (synthesize) and two in T2 (verify); the rest is direction, not proof.

## 5. Mistakes: none

No row is a mistake by the rule (an id already in prior).
