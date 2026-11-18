# Our own runs and blind grades (run 2026-11-18)

Models: gpt-6.2-sol and gpt-6.2-astra (codex). Everything below is computed from files in this folder; the grades were given blind (the graders saw masked briefs and results) and are joined to model and effort here with `keys/sample-key.json`.

## Our own runs in brief

- **Snapshot** (raw/our-runs, taken 2026-11-18 22:25 UTC; runs started on or after 2026-11-16): 42 runs, 336 agent records: 271 gpt-6.2-sol, 65 gpt-6.2-astra; 309 are own-eval blocks, 24 lender-name classification agents, 2 restaurant-pipeline plans, 1 smoke task. 335 done, 1 failed. Task kind is inferred from the run, not stated; sizes differ, so times and tokens are not like-for-like across groups. Three medians in the Sol medium extract group mix populations (check verdict `wrong`; split values are in `corrected`).

| model | effort | kind (inferred) | agents | median wall s | p90 wall s | median context tokens | failure % | restart or retry % |
|---|---|---|---|---|---|---|---|---|
| gpt-6.2-astra | low | plan | 3 | 75 | 100 | 75677 | 0.0 | 0.0 |
| gpt-6.2-astra | medium | extract | 12 | 370 | 518 | 94663 | 0.0 | 0.0 |
| gpt-6.2-astra | medium | judge | 37 | 48 | 76 | 36999 | 0.0 | 0.0 |
| gpt-6.2-astra | medium | large-repo | 2 | 213 | 221 | 107597 | 0.0 | 0.0 |
| gpt-6.2-astra | medium | plan | 3 | 145 | 209 | 112812 | 0.0 | 0.0 |
| gpt-6.2-astra | high | plan | 3 | 387 | 404 | 226945 | 0.0 | 0.0 |
| gpt-6.2-astra | xhigh | plan | 4 | 496 | 770 | 266687 | 25.0 | 0.0 |
| gpt-6.2-astra | max | plan | 1 | 1152 | 1152 | 327765 | 0.0 | 0.0 |
| gpt-6.2-sol | low | None | 1 | 15 | 15 | 28805 | 0.0 | 0.0 |
| gpt-6.2-sol | low | browser | 12 | 113 | 135 | 49428 | 0.0 | 0.0 |
| gpt-6.2-sol | low | extract | 10 | 28 | 30 | 39744 | 0.0 | 0.0 |
| gpt-6.2-sol | low | judge | 37 | 27 | 40 | 34940 | 0.0 | 0.0 |
| gpt-6.2-sol | low | large-repo | 2 | 81 | 90 | 67805 | 0.0 | 0.0 |
| gpt-6.2-sol | low | verify | 24 | 44 | 93 | 57440 | 0.0 | 0.0 |
| gpt-6.2-sol | medium | browser | 12 | 131 | 231 | 53098 | 0.0 | 0.0 |
| gpt-6.2-sol | medium | extract | 32 | 39 | 531 | 54500 | 0.0 | 0.0 |
| gpt-6.2-sol | medium | judge | 37 | 56 | 88 | 36746 | 0.0 | 0.0 |
| gpt-6.2-sol | medium | large-repo | 4 | 275 | 376 | 127944 | 0.0 | 0.0 |
| gpt-6.2-sol | medium | verify | 24 | 79 | 206 | 71092 | 0.0 | 0.0 |
| gpt-6.2-sol | high | extract | 10 | 36 | 44 | 37256 | 0.0 | 0.0 |
| gpt-6.2-sol | high | judge | 37 | 97 | 205 | 40748 | 0.0 | 0.0 |
| gpt-6.2-sol | high | large-repo | 2 | 387 | 505 | 161880 | 0.0 | 0.0 |
| gpt-6.2-sol | high | verify | 24 | 223 | 409 | 107186 | 0.0 | 0.0 |
| gpt-6.2-sol | max | large-repo | 2 | 718 | 916 | 238108 | 0.0 | 0.0 |
| gpt-6.2-sol | max | plan | 1 | 1172 | 1172 | 347917 | 0.0 | 0.0 |

- **Planning contest places** (our-quality): 36 individual places for 12 Astra 6.2 planning entries (3 tasks x low, medium, high, xhigh), each ranked by three judges in a field of 16 or 17 (lower is better); one of the three judges is the same vendor (flagged in its 12 rows). Places are correlated across judges and the whole field was re-ranked when the 6.2 entries joined, so they are not independent trials. Sol 6.2 did not enter the contest.
- **Audit flags**: 15 in-scope agents carry automated eval-audit flags (Sol: 7 verify, 3 judge, 3 browser; Astra: 2 plan). Operational observations, not findings of contamination; some are likely false positives (a filename `keys.mjs`, hyphen against dot paths).
- **Reruns**: one Astra plan return was invalid and rerun (the rerun is what the c01 xhigh cost covers; the failed first attempt, 269,931 tokens, is not counted); eight voters per in-scope model in the lender run needed a third attempt after two rounds of provider-routing errors (availability, not answer quality).
- **Own eval (own-evals, standard tier) 6.2 against 6.1 Sol and 6 Astra**: the per-item numbers and the public comparison are in `CONFLICTS.md` section 1; no 6.2 pair is shown different from its predecessor (lowest p 0.125, as the request states). In brief, Sol 6.2 is better on judge hand-on and verify points and worse on large-repo (low 43.8% against 100%), browser (91.7% against 100%) and judge pick at low and medium, at higher cost and time per item from medium up; Astra 6.2 is better on judge hand-on and pick, worse on large-repo (87.5% against 100%) and on the planning contest.
- **Quota**: own-evals carries weekly-limit rows per good result (gauge-based, upper bounds when the login is shared); see rows with family `quota`. The Sol 6.2 quota row excludes the voided session (`runs/void-rises.json`).

## The blind grades

Source: `raw/our-quality/grades-1.jsonl` and `grades-2.jsonl`, 20 samples each, four dimensions per sample scored 1 to 5: asked (did it do what was asked), correct, complete, precise (nothing invented). The sample was chosen on purpose, not at random: it spans both models, efforts low to max across the set, and judging, verification, extraction, planning and one large-repository audit; it is not representative enough for population-level comparison, and every (model, effort, kind) cell below has 1 to 5 samples. `args.json` configures two graders (claude-opus-5-5 high; gpt-6.1-terra max); **which file is which grader is not recorded in the files** (inferred by order: grades-1 the first, grades-2 the second; not verified). If grades-2 is the Terra grader it shares a vendor with the models graded; the files do not let this be checked.

### Per model and effort (both graders pooled; mean of the two graders' scores)

| cell | n | asked | correct | complete | precise | mean of 4 | grader 1 mean | grader 2 mean |
|---|---|---|---|---|---|---|---|---|
| gpt-6.2-astra low | 1 (samples 19) | 3.50 | 2.00 | 2.50 | 2.00 | 2.50 | 2.75 | 2.25 |
| gpt-6.2-astra medium | 6 (samples 2, 8, 13, 16, 18, 20) | 4.75 | 4.58 | 4.58 | 4.75 | 4.67 | 4.75 | 4.58 |
| gpt-6.2-astra high | 1 (samples 14) | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 5.00 | 4.00 |
| gpt-6.2-astra xhigh | 1 (samples 11) | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 |
| gpt-6.2-sol low | 4 (samples 4, 5, 6, 17) | 4.75 | 5.00 | 4.25 | 4.88 | 4.72 | 4.81 | 4.62 |
| gpt-6.2-sol medium | 2 (samples 3, 9) | 4.75 | 4.50 | 4.75 | 4.75 | 4.69 | 4.38 | 5.00 |
| gpt-6.2-sol high | 4 (samples 1, 10, 12, 15) | 4.75 | 4.62 | 4.88 | 4.62 | 4.72 | 4.69 | 4.75 |
| gpt-6.2-sol max | 1 (samples 7) | 5.00 | 4.50 | 5.00 | 4.50 | 4.75 | 5.00 | 4.50 |

### Per model, effort and task kind

| cell | n | asked | correct | complete | precise | mean of 4 | grader 1 mean | grader 2 mean |
|---|---|---|---|---|---|---|---|---|
| gpt-6.2-astra low plan | 1 (samples 19) | 3.50 | 2.00 | 2.50 | 2.00 | 2.50 | 2.75 | 2.25 |
| gpt-6.2-astra medium judge | 5 (samples 2, 8, 16, 18, 20) | 4.80 | 4.60 | 4.60 | 4.80 | 4.70 | 4.70 | 4.70 |
| gpt-6.2-astra medium plan | 1 (samples 13) | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 5.00 | 4.00 |
| gpt-6.2-astra high plan | 1 (samples 14) | 4.50 | 4.50 | 4.50 | 4.50 | 4.50 | 5.00 | 4.00 |
| gpt-6.2-astra xhigh plan | 1 (samples 11) | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 |
| gpt-6.2-sol low extract | 1 (samples 5) | 5.00 | 5.00 | 4.50 | 5.00 | 4.88 | 5.00 | 4.75 |
| gpt-6.2-sol low judge | 2 (samples 4, 17) | 4.75 | 5.00 | 4.25 | 5.00 | 4.75 | 4.88 | 4.62 |
| gpt-6.2-sol low verify | 1 (samples 6) | 4.50 | 5.00 | 4.00 | 4.50 | 4.50 | 4.50 | 4.50 |
| gpt-6.2-sol medium judge | 1 (samples 9) | 4.50 | 4.00 | 4.50 | 4.50 | 4.38 | 3.75 | 5.00 |
| gpt-6.2-sol medium verify | 1 (samples 3) | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 |
| gpt-6.2-sol high extract | 1 (samples 10) | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 | 5.00 |
| gpt-6.2-sol high judge | 2 (samples 12, 15) | 4.50 | 4.25 | 4.75 | 4.50 | 4.50 | 4.50 | 4.50 |
| gpt-6.2-sol high verify | 1 (samples 1) | 5.00 | 5.00 | 5.00 | 4.50 | 4.88 | 4.75 | 5.00 |
| gpt-6.2-sol max large-repo | 1 (samples 7) | 5.00 | 4.50 | 5.00 | 4.50 | 4.75 | 5.00 | 4.50 |

### Per model

| model | n | asked | correct | complete | precise | mean of 4 |
|---|---|---|---|---|---|---|
| gpt-6.2-astra | 9 | 4.61 | 4.33 | 4.39 | 4.44 | 4.44 |
| gpt-6.2-sol | 11 | 4.77 | 4.73 | 4.64 | 4.73 | 4.72 |

Read with care: these are 20 hand-picked tasks; a difference of a few tenths between cells is inside what one sample moves. A ceiling effect is plain (most scores are 5), so the grades separate poor answers from good ones but not good from very good. They say nothing about speed or cost.

## How far the graders agree

| dimension | exact agreement | within 1 point | mean abs difference | grader 1 mean | grader 2 mean | Pearson r | Spearman rho | weighted kappa (quadratic) |
|---|---|---|---|---|---|---|---|---|
| asked | 12/20 (60%) | 20/20 | 0.40 | 4.80 | 4.60 | 0.30 | 0.22 | 0.26 |
| correct | 13/20 (65%) | 17/20 | 0.50 | 4.55 | 4.55 | 0.47 | 0.29 | 0.46 |
| complete | 11/20 (55%) | 20/20 | 0.45 | 4.60 | 4.45 | 0.53 | 0.28 | 0.51 |
| precise | 13/20 (65%) | 19/20 | 0.40 | 4.65 | 4.55 | 0.59 | 0.21 | 0.58 |
| all four pooled | 49/80 (61%) | 76/80 | 0.44 | 4.65 | 4.54 | 0.49 | 0.25 | 0.48 |

Per sample (sum of the four, 4 to 20): the graders' totals have Pearson r 0.61, Spearman rho 0.19, mean absolute difference 1.55 points; grader 1 totals mean 18.60, grader 2 18.15. Grader 2 scores lower on average (grader 2 is the stricter one), by 0.45 points of 20.

Disagreements of 2 or more points: 4 of 80 scores.

| sample | model | effort | kind | dimension | grader 1 | grader 2 | grader 1 reason | grader 2 reason |
|---|---|---|---|---|---|---|---|---|
| 2 | gpt-6.2-astra | medium | judge | correct | 5 | 3 | Winner A is right: B uses some() where every holding key must be brief (verified), C omits the required README section (verified). | The claimed failure when a brief zero replaces an unknown reset is wrong: an unknown mark is Infinity and the patch changes its origin. |
| 2 | gpt-6.2-astra | medium | judge | precise | 5 | 3 | The timestamp-0 edge case it repeats for every entry is real, if marginal; nothing invented. | Conflates an absent mark with a stored unknown reset in three findings. |
| 9 | gpt-6.2-sol | medium | judge | correct | 3 | 5 | Winner C is the wrong pick: C ends with a false claim ('ack requires state === running') that contradicts its own finding 1, A also ends with a false claim, and only B has none; the merged findings themselves are accurate. | The twelve retained findings and repairs are supported by the three supplied modules and contract. |
| 18 | gpt-6.2-astra | medium | judge | correct | 3 | 5 | Winner C is the wrong pick: C ends with a false claim ('ack requires state === running') contradicting its finding 1, while B has no false claim; the hand-on findings are accurate, though the refunds line-17 item is ambiguously worded. | The findings and proposed directions match the supplied imports, refunds, jobs, and contract. |

Samples where the totals differ at all: 13 of 20; samples both graders scored a perfect 20: 5; samples either scored below 16: [2, 9, 19].

Low-scored samples:

| sample | model | effort | kind | grader 1 total | grader 2 total |
|---|---|---|---|---|---|
| 2 | gpt-6.2-astra | medium | judge | 19 | 14 |
| 9 | gpt-6.2-sol | medium | judge | 15 | 20 |
| 19 | gpt-6.2-astra | low | plan | 11 | 9 |

## Cautions

- Two graders and 20 samples: agreement figures have wide uncertainty; kappa and r are unstable when most scores are 5.
- The sample is purposeful, one to five samples per cell, so a cell mean is an impression, not a rate. Our eval's own-evals rows (scored by the eval's own scorers over 30 items or so) are the measured quality; these grades are a second, blind, judgment of single outputs.
- Xhigh has one sample (Astra plan) and Sol xhigh none; Astra max planning was not usable as a self-contained sample.
- For small synthetic tasks the graders had the full task; for planning and large-repo samples they had excerpts, so source-based correctness checks there are limited (README of our-quality).
