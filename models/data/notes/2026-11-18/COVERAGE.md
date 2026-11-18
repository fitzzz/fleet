# Coverage: in-scope models x efforts x metric families (run 2026-11-18)

Built from `data/rows.jsonl` (4052 rows, of which 3478 carry an in-scope `model_id`). `·` means no row: a gap. Each cell is `row count (sources)`. Sources: aa = artificialanalysis, bm = benchmarks (third-party boards, owner pages, system card), sl = slopalytics, vd = vendors, vi = video (Theo's EvalBoard), or = our-runs, oq = our-quality, oe = own-evals. The efforts are the five `args.json` lists; the catalog also lists `ultra`, and the tiers `fast` and `ultrafast` (see Gaps).

Effort `(none stated)` rows are those whose source names no effort (a headline or "best" setting, a vendor fact, a tier-wide fact). They feed no effort cell.

## gpt-6.2-sol: rows per effort and family

| effort | price ($/1M) | quota | dollar cost | tokens | time | quality | ops | meta |
|---|---|---|---|---|---|---|---|---|
| low | 7 (aa,sl) | 6 (oe) | 68 (aa,bm,oe,sl) | 45 (aa,bm,oe,or,sl) | 43 (aa,bm,oe,or,sl) | 118 (aa,bm,oe,sl) | 45 (bm,oq,or) | 4 (aa,sl,vd) |
| medium | 7 (aa,sl) | 7 (oe) | 69 (aa,bm,oe,sl) | 45 (aa,bm,oe,or,sl) | 42 (aa,bm,oe,or,sl) | 121 (aa,bm,oe,sl) | 44 (bm,oq,or) | 4 (aa,sl,vd) |
| high | 7 (aa,sl) | 5 (oe) | 67 (aa,bm,oe,sl) | 42 (aa,bm,oe,or,sl) | 38 (aa,bm,oe,or,sl) | 115 (aa,bm,oe,sl) | 36 (bm,oq,or) | 4 (aa,sl,vd) |
| xhigh | 7 (aa,sl) | · | 60 (aa,bm,sl) | 34 (aa,bm,sl) | 24 (aa,bm,sl) | 92 (aa,bm,sl) | 8 (bm) | 4 (aa,sl,vd) |
| max | 7 (aa,sl) | 1 (oe) | 73 (aa,bm,oe,sl) | 49 (aa,bm,oe,oq,or,sl) | 41 (aa,bm,oe,oq,or,sl) | 110 (aa,bm,oe,sl) | 20 (bm,or) | 5 (aa,bm,sl,vd) |
| (none stated) | 56 (vd) | 14 (oe,vd) | 16 (bm,vi) | 13 (bm,sl) | 8 (bm,sl,vd) | 68 (bm,vi) | 7 (sl) | 10 (vd) |

### gpt-6.2-sol: quality rows per task_kind and effort

| task_kind | low | medium | high | xhigh | max | (none stated) |
|---|---|---|---|---|---|---|
| plan | · | · | · | · | · | 4 (bm) |
| implement | 17 (aa,bm,sl) | 17 (aa,bm,sl) | 17 (aa,bm,sl) | 13 (aa,bm,sl) | 15 (aa,bm,sl) | 14 (bm) |
| large-repo | 4 (bm,oe) | 4 (bm,oe) | 4 (bm,oe) | 1 (bm) | 4 (bm,oe) | 4 (bm,vi) |
| review | 29 (bm) | 29 (bm) | 29 (bm) | 28 (bm) | 40 (bm) | 2 (bm,vi) |
| verify | 6 (bm,oe) | 6 (bm,oe) | 6 (bm,oe) | · | · | 4 (bm,vi) |
| research | 10 (aa,bm) | 10 (aa,bm) | 10 (aa,bm) | 12 (aa,bm) | 10 (aa,bm) | 14 (bm) |
| extract | 5 (bm,oe) | 8 (bm,oe) | 5 (bm,oe) | 2 (bm) | 4 (bm) | 4 (bm) |
| judge | 8 (oe) | 8 (oe) | 8 (oe) | · | · | · |
| synthesize | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | · |
| browser | 4 (bm,oe) | 4 (bm,oe) | 1 (bm) | 1 (bm) | 1 (bm) | 6 (bm) |
| general | 8 (bm) | 8 (bm) | 8 (bm) | 8 (bm) | 8 (bm) | 14 (bm) |
| (task_kind null: composite or general boards) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 25 (aa,bm,sl) | 2 (vi) |

## gpt-6.2-astra: rows per effort and family

| effort | price ($/1M) | quota | dollar cost | tokens | time | quality | ops | meta |
|---|---|---|---|---|---|---|---|---|
| low | 7 (aa,sl) | · | 67 (aa,bm,oe,oq,sl) | 46 (aa,bm,oe,oq,or,sl) | 33 (aa,bm,oe,oq,or,sl) | 106 (aa,bm,oe,oq,sl) | 13 (bm,or) | 4 (aa,sl,vd) |
| medium | 7 (aa,sl) | 3 (oe) | 71 (aa,bm,oe,oq,sl) | 52 (aa,bm,oe,oq,or,sl) | 43 (aa,bm,oe,oq,or,sl) | 123 (aa,bm,oe,oq,sl) | 32 (bm,oq,or) | 4 (aa,sl,vd) |
| high | 7 (aa,sl) | · | 72 (aa,bm,oe,oq,sl,vi) | 46 (aa,bm,oe,oq,or,sl) | 36 (aa,bm,oe,oq,or,sl) | 126 (aa,bm,oe,oq,sl,vi) | 15 (bm,or) | 4 (aa,sl,vd) |
| xhigh | 7 (aa,sl) | · | 71 (aa,bm,oe,oq,sl,vi) | 47 (aa,bm,oe,oq,or,sl) | 35 (aa,bm,oe,oq,or,sl) | 123 (aa,bm,oe,oq,sl,vi) | 19 (bm,oq,or) | 4 (aa,sl,vd) |
| max | 7 (aa,sl) | · | 77 (aa,bm,sl,vi) | 55 (aa,bm,oq,or,sl) | 41 (aa,bm,oq,or,sl) | 112 (aa,bm,sl,vi) | 14 (bm,or) | 5 (aa,bm,sl,vd) |
| (none stated) | 56 (vd) | 14 (oe,vd) | 16 (bm,vi) | 13 (bm,sl) | 9 (bm,sl,vd) | 69 (bm,vi) | 7 (sl) | 10 (vd) |

### gpt-6.2-astra: quality rows per task_kind and effort

| task_kind | low | medium | high | xhigh | max | (none stated) |
|---|---|---|---|---|---|---|
| plan | 13 (oe,oq) | 13 (oe,oq) | 13 (oe,oq) | 13 (oe,oq) | · | 4 (bm) |
| implement | 14 (aa,bm,sl) | 18 (aa,bm,sl) | 18 (aa,bm,sl) | 14 (aa,bm,sl) | 16 (aa,bm,sl) | 14 (bm) |
| large-repo | 1 (bm) | 4 (bm,oe) | 1 (bm) | 1 (bm) | 1 (bm) | 4 (bm,vi) |
| review | 28 (bm) | 29 (bm) | 41 (bm) | 41 (bm) | 40 (bm) | 2 (bm,vi) |
| verify | · | 1 (bm) | 1 (bm) | · | · | 4 (bm,vi) |
| research | 10 (aa,bm) | 10 (aa,bm) | 10 (aa,bm) | 12 (aa,bm) | 10 (aa,bm) | 14 (bm) |
| extract | 2 (bm) | 2 (bm) | 2 (bm) | 2 (bm) | 4 (bm) | 4 (bm) |
| judge | · | 8 (oe) | · | · | · | · |
| synthesize | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | · |
| browser | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 6 (bm) |
| general | 9 (bm) | 9 (bm) | 11 (bm,vi) | 11 (bm,vi) | 10 (bm,vi) | 15 (bm,vi) |
| (task_kind null: composite or general boards) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 27 (aa,bm,sl) | 2 (vi) |

## Rows for other models in this run (comparators in own-evals and the image of what is not gathered)

| model_id | rows | sources |
|---|---|---|
| gpt-6.1-sol | 146 | oe |
| claude-opus-5-5 | 132 | oe |
| muse-wonder-1.0 | 72 | oe |
| gpt-6-astra | 52 | oe |
| claude-fable-5-2 | 48 | oe |
| gpt-6.1-terra | 40 | oe |
| gemini-4-carbon-medium | 40 | oe |
| muse-wonder-full-1.0 | 20 | oe |
| gemini-4-carbon-high | 8 | oe |
| claude-sonnet-5-5 | 6 | oe |
| gemini-4-hydrogen-medium | 6 | oe |
| None | 4 | bm |

## Rows per source and check verdict

Source here is each row's own `source` field (the `video-b` rows carry `slopalytics`, so video shows fewer rows than its two files hold).

| source | rows | ok | wrong (value kept, correction in `corrected`) | unverifiable | unchecked |
|---|---|---|---|---|---|
| artificialanalysis | 698 | 452 | 246 | 0 | 0 |
| benchmarks | 1816 | 1746 | 70 | 0 | 0 |
| slopalytics | 250 | 228 | 22 | 0 | 0 |
| vendors | 173 | 173 | 0 | 0 | 0 |
| video | 26 | 24 | 0 | 2 | 0 |
| our-runs | 225 | 222 | 3 | 0 | 0 |
| our-quality | 96 | 96 | 0 | 0 | 0 |
| own-evals | 768 | 768 | 0 | 0 | 0 |

## Gaps (derived from the matrices above)

- gpt-6.2-sol, quality for `plan`: rows at no effort; none at low, medium, high, xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-sol, quality for `verify`: rows at low, medium, high; none at xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-sol, quality for `judge`: rows at low, medium, high; none at xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `plan`: rows at low, medium, high, xhigh; none at max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `verify`: rows at medium, high; none at low, xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `judge`: rows at medium; none at low, high, xhigh, max (rows with effort null, if any, are not counted here).
- Effort `ultra` (catalog lists it for both models): no row for either model.
- Tiers `fast` and `ultrafast`: vendor price, quota-multiplier and speed-multiplier rows exist (source vendors, effort null, tier named in the metric). No quality, time or token row measured at `ultrafast` by any source or by our eval (the eval ran the standard tier; its only fast-tier cell for the 6.2 models is the Sol 6.2 medium extract cell). Slopalytics' saved data holds no `ultrafast` entry (video check). Fitz states both models offer the `ultrafast` tier; the vendors rows give its price and multipliers only.
- `implement`, `review`, `research`, `synthesize` and `general`: no row from our own eval or runs at any effort (own-evals measured plan, large-repo, verify, extract, judge and browser only); the public rows for these kinds are in the matrices above, from aa, bm, sl and vi only.
- Sol 6.2 on our planning contest: not entered (the contest entered Astra 6.2 only), so `plan` has no own-eval cell for Sol 6.2; Sol 6.2 xhigh has no eligible completed agent in our-quality's blind sample.
- Our eval's 6.2 cells (own-evals; they follow the 6.1 Sol and 6 Astra cells), tests by efforts present:
  - gpt-6.2-astra, judge hand-on: medium
  - gpt-6.2-astra, judge pick: medium
  - gpt-6.2-astra, large-repo: medium
  - gpt-6.2-astra, planning contest: low, medium, high, xhigh
  - gpt-6.2-sol, browser: low, medium
  - gpt-6.2-sol, extract: low, medium, high
  - gpt-6.2-sol, extract (fast tier): medium
  - gpt-6.2-sol, judge hand-on: low, medium, high
  - gpt-6.2-sol, judge pick: low, medium, high
  - gpt-6.2-sol, large-repo: low, medium, high, max
  - gpt-6.2-sol, verify: low, medium, high

## Rows with `"family": null` (34): no family fits

- `D1 result` (count text), 2 rows: the source does not say what its 'N of M' text means, so it is no score. Ids: video.20261118-5, video.20261118-13.
- `reported 95% confidence interval half-width` (percentage points), 2 rows: a confidence-interval half-width is an uncertainty of a score, not a score. Ids: benchmarks.20261118-278, benchmarks.20261118-286.
- `accuracy standard error` (percentage points), 20 rows: a standard error is an uncertainty of a score, not a score. Ids: benchmarks.20261118-707, benchmarks.20261118-716, benchmarks.20261118-725, benchmarks.20261118-734, benchmarks.20261118-743, benchmarks.20261118-752, benchmarks.20261118-760, benchmarks.20261118-768, benchmarks.20261118-776, benchmarks.20261118-784, benchmarks.20261118-792, benchmarks.20261118-796, benchmarks.20261118-800, benchmarks.20261118-804, benchmarks.20261118-808, benchmarks.20261118-816, benchmarks.20261118-824, benchmarks.20261118-832, benchmarks.20261118-840, benchmarks.20261118-844.
- `reported interval half-width` (percentage points), 8 rows: an interval half-width is an uncertainty of a score, not a score. Ids: benchmarks.20261118-848, benchmarks.20261118-850, benchmarks.20261118-852, benchmarks.20261118-854, benchmarks.20261118-856, benchmarks.20261118-858, benchmarks.20261118-860, benchmarks.20261118-862.
- `later reviewer questioned experiment` (proposal), 1 rows: one anecdotal reviewer observation (value 1), not a score or a rate. Ids: our-quality.20261118-89.
- `later reviewer confirmed statement` (statement), 1 rows: one anecdotal reviewer observation (value 1), not a score or a rate. Ids: our-quality.20261118-90.

## Rows whose family was changed from the rule's (all say so in `note`)

| metric | rule gave | set | rows |
|---|---|---|---|
| API 2-hour background completion token discount | tokens | price | 2 |
| API 8-hour background completion token discount | tokens | price | 2 |
| D1 result | quality | None | 2 |
| accuracy standard error | quality | None | 20 |
| agent continue rate | quality | ops | 25 |
| agent ever-failed event rate | quality | ops | 25 |
| agent relaunched after resume rate | quality | ops | 25 |
| agent rerun after invalid return | quality | ops | 1 |
| agent steps per task | quality | ops | 10 |
| agents flagged by eval audit | quality | ops | 15 |
| agents rerun after provider-routing failures | quality | ops | 2 |
| entries for GPT-6.2 models on archived leaderboard | quality | meta | 4 |
| estimated local messages per five hours: Plus range high | quality | quota | 2 |
| estimated local messages per five hours: Plus range low | quality | quota | 2 |
| estimated local messages per five hours: Standard Business range high | quality | quota | 2 |
| estimated local messages per five hours: Standard Business range low | quality | quota | 2 |
| failure rate with Codex developer prompt | ops | quality | 2 |
| failure rate without Codex developer prompt | ops | quality | 2 |
| flagged rate | quality | ops | 10 |
| later reviewer confirmed statement | quality | None | 1 |
| later reviewer questioned experiment | quality | None | 1 |
| mean baseline training time saved | time | quality | 2 |
| model calls per task | quality | ops | 2 |
| reported 95% confidence interval half-width | quality | None | 2 |
| reported interval half-width | quality | None | 8 |
| trial count | quality | meta | 2 |

Also: the 4 `benchmarks-b` rows (0 entries for GPT-6.2 on the archived Terminal-Bench 4.0, 3.0, 2.1 and 2.0 leaderboards) have `model_id` null (they cover both models) and family `meta`: absence of a published entry, not a low score.
