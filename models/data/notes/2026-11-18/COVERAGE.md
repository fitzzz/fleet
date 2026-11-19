# Coverage: in-scope models x efforts x metric families (run 2026-11-18)

Built from `data/rows.jsonl` (3284 rows, of which 3280 carry an in-scope `model_id`). `·` means no row: a gap. Each cell is `row count (sources)`. Sources: aa = artificialanalysis, bm = benchmarks (third-party boards, owner pages, system card), sl = slopalytics, vd = vendors, vi = video (Theo's EvalBoard), or = our-runs, oq = our-quality. The efforts are the five `args.json` lists; the catalog also lists `ultra`, and the tiers `fast` and `ultrafast` (see Gaps).

Effort `(none stated)` rows are those whose source names no effort (a headline or "best" setting, a vendor fact, a tier-wide fact). They feed no effort cell.

## gpt-6.2-sol: rows per effort and family

| effort | price ($/1M) | quota | dollar cost | tokens | time | quality | ops | meta |
|---|---|---|---|---|---|---|---|---|
| low | 7 (aa,sl) | · | 62 (aa,bm,sl) | 39 (aa,bm,or,sl) | 37 (aa,bm,or,sl) | 96 (aa,bm,sl) | 45 (bm,oq,or) | 4 (aa,sl,vd) |
| medium | 7 (aa,sl) | · | 62 (aa,bm,sl) | 38 (aa,bm,or,sl) | 35 (aa,bm,or,sl) | 96 (aa,bm,sl) | 44 (bm,oq,or) | 4 (aa,sl,vd) |
| high | 7 (aa,sl) | · | 62 (aa,bm,sl) | 37 (aa,bm,or,sl) | 33 (aa,bm,or,sl) | 96 (aa,bm,sl) | 36 (bm,oq,or) | 4 (aa,sl,vd) |
| xhigh | 7 (aa,sl) | · | 60 (aa,bm,sl) | 34 (aa,bm,sl) | 24 (aa,bm,sl) | 92 (aa,bm,sl) | 8 (bm) | 4 (aa,sl,vd) |
| max | 7 (aa,sl) | · | 72 (aa,bm,sl) | 48 (aa,bm,oq,or,sl) | 40 (aa,bm,oq,or,sl) | 107 (aa,bm,sl) | 20 (bm,or) | 5 (aa,bm,sl,vd) |
| (none stated) | 56 (vd) | 13 (vd) | 16 (bm,vi) | 13 (bm,sl) | 8 (bm,sl,vd) | 68 (bm,vi) | 7 (sl) | 10 (vd) |

### gpt-6.2-sol: quality rows per task_kind and effort

| task_kind | low | medium | high | xhigh | max | (none stated) |
|---|---|---|---|---|---|---|
| plan | · | · | · | · | · | 4 (bm) |
| implement | 17 (aa,bm,sl) | 17 (aa,bm,sl) | 17 (aa,bm,sl) | 13 (aa,bm,sl) | 15 (aa,bm,sl) | 14 (bm) |
| large-repo | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 4 (bm,vi) |
| review | 29 (bm) | 29 (bm) | 29 (bm) | 28 (bm) | 40 (bm) | 2 (bm,vi) |
| verify | 1 (bm) | 1 (bm) | 1 (bm) | · | · | 4 (bm,vi) |
| research | 10 (aa,bm) | 10 (aa,bm) | 10 (aa,bm) | 12 (aa,bm) | 10 (aa,bm) | 14 (bm) |
| extract | 2 (bm) | 2 (bm) | 2 (bm) | 2 (bm) | 4 (bm) | 4 (bm) |
| judge | · | · | · | · | · | · |
| synthesize | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | · |
| browser | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 6 (bm) |
| general | 8 (bm) | 8 (bm) | 8 (bm) | 8 (bm) | 8 (bm) | 14 (bm) |
| (task_kind null: composite or general boards) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 24 (aa,bm,sl) | 25 (aa,bm,sl) | 2 (vi) |

## gpt-6.2-astra: rows per effort and family

| effort | price ($/1M) | quota | dollar cost | tokens | time | quality | ops | meta |
|---|---|---|---|---|---|---|---|---|
| low | 7 (aa,sl) | · | 66 (aa,bm,oq,sl) | 45 (aa,bm,oq,or,sl) | 32 (aa,bm,oq,or,sl) | 102 (aa,bm,oq,sl) | 13 (bm,or) | 4 (aa,sl,vd) |
| medium | 7 (aa,sl) | · | 67 (aa,bm,oq,sl) | 48 (aa,bm,oq,or,sl) | 39 (aa,bm,oq,or,sl) | 108 (aa,bm,oq,sl) | 32 (bm,oq,or) | 4 (aa,sl,vd) |
| high | 7 (aa,sl) | · | 71 (aa,bm,oq,sl,vi) | 45 (aa,bm,oq,or,sl) | 35 (aa,bm,oq,or,sl) | 122 (aa,bm,oq,sl,vi) | 15 (bm,or) | 4 (aa,sl,vd) |
| xhigh | 7 (aa,sl) | · | 70 (aa,bm,oq,sl,vi) | 46 (aa,bm,oq,or,sl) | 34 (aa,bm,oq,or,sl) | 119 (aa,bm,oq,sl,vi) | 19 (bm,oq,or) | 4 (aa,sl,vd) |
| max | 7 (aa,sl) | · | 77 (aa,bm,sl,vi) | 55 (aa,bm,oq,or,sl) | 41 (aa,bm,oq,or,sl) | 112 (aa,bm,sl,vi) | 14 (bm,or) | 5 (aa,bm,sl,vd) |
| (none stated) | 56 (vd) | 13 (vd) | 16 (bm,vi) | 13 (bm,sl) | 9 (bm,sl,vd) | 69 (bm,vi) | 7 (sl) | 10 (vd) |

### gpt-6.2-astra: quality rows per task_kind and effort

| task_kind | low | medium | high | xhigh | max | (none stated) |
|---|---|---|---|---|---|---|
| plan | 9 (oq) | 9 (oq) | 9 (oq) | 9 (oq) | · | 4 (bm) |
| implement | 14 (aa,bm,sl) | 18 (aa,bm,sl) | 18 (aa,bm,sl) | 14 (aa,bm,sl) | 16 (aa,bm,sl) | 14 (bm) |
| large-repo | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 4 (bm,vi) |
| review | 28 (bm) | 29 (bm) | 41 (bm) | 41 (bm) | 40 (bm) | 2 (bm,vi) |
| verify | · | 1 (bm) | 1 (bm) | · | · | 4 (bm,vi) |
| research | 10 (aa,bm) | 10 (aa,bm) | 10 (aa,bm) | 12 (aa,bm) | 10 (aa,bm) | 14 (bm) |
| extract | 2 (bm) | 2 (bm) | 2 (bm) | 2 (bm) | 4 (bm) | 4 (bm) |
| judge | · | · | · | · | · | · |
| synthesize | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | 3 (bm) | · |
| browser | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 1 (bm) | 6 (bm) |
| general | 9 (bm) | 9 (bm) | 11 (bm,vi) | 11 (bm,vi) | 10 (bm,vi) | 15 (bm,vi) |
| (task_kind null: composite or general boards) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 25 (aa,bm,sl) | 27 (aa,bm,sl) | 2 (vi) |

## Rows for other models in this run (the image of what is not gathered)

| model_id | rows | sources |
|---|---|---|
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

## Gaps (derived from the matrices above)

- gpt-6.2-sol, quality for `plan`: rows at no effort; none at low, medium, high, xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-sol, quality for `verify`: rows at low, medium, high; none at xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-sol, quality for `judge`: rows at no effort; none at low, medium, high, xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `plan`: rows at low, medium, high, xhigh; none at max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `verify`: rows at medium, high; none at low, xhigh, max (rows with effort null, if any, are not counted here).
- gpt-6.2-astra, quality for `judge`: rows at no effort; none at low, medium, high, xhigh, max (rows with effort null, if any, are not counted here).
- Effort `ultra` (catalog lists it for both models): no row for either model.
- Tiers `fast` and `ultrafast`: vendor price, quota-multiplier and speed-multiplier rows exist (source vendors, effort null, tier named in the metric). No quality, time or token row measured at `ultrafast` by any source. Slopalytics' saved data holds no `ultrafast` entry (video check). Fitz states both models offer the `ultrafast` tier; the vendors rows give its price and multipliers only.
- `implement`, `review`, `research`, `synthesize` and `general`: no row from our runs at any effort; the public rows for these kinds are in the matrices above, from aa, bm, sl and vi only.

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
