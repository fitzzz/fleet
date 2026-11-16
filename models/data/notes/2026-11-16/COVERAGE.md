# Coverage: in-scope models x efforts against metric families

Run 2026-11-16, depth update, source `own-evals` only (the swarm eval v1, tasks T1a judge pick, T1b judge hand-on, T2 verify, T3 extract, T4 browser, T5 large-repo, T6 plan). Counts are rows in `rows.jsonl`. Every row comes from the source `own-evals`; every row has a check verdict `ok` (re-scored from the stored returns, see `checks/own-evals.md`). A `0` is a gap: this run gathered no row there.

Columns: **cost** = dollars per task; **tokens**; **time** = wall minutes per task; **quota** = weekly-limit points per good result (own-evals) per cell; **quality** by `task_kind` (rows, counting every quality metric of the task). `price`, `meta` and `ops` rows were not part of this run (source own-evals only), so a model's list price and plan quota facts come from earlier runs (vendors).

| model | effort | cost | tokens | time | quota | quality total | plan | large-repo | verify | extract | judge | browser |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gpt-6.1-sol | low | 6 | 6 | 6 | 6 | 22 | 0 | 3 | 5 | 3 | 8 | 3 |
| gpt-6.1-sol | medium | 7 | 7 | 7 | 7 | 25 | 0 | 3 | 5 | 6 | 8 | 3 |
| gpt-6.1-sol | high | 5 | 5 | 5 | 5 | 19 | 0 | 3 | 5 | 3 | 8 | 0 |
| gpt-6.1-sol | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gpt-6.1-sol | max | 1 | 1 | 1 | 1 | 3 | 0 | 3 | 0 | 0 | 0 | 0 |
| muse-wonder-1.0 | minimal | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-1.0 | low | 1 | 1 | 1 | 1 | 5 | 0 | 0 | 0 | 0 | 5 | 0 |
| muse-wonder-1.0 | medium | 6 | 6 | 6 | 6 | 22 | 0 | 3 | 5 | 3 | 8 | 3 |
| muse-wonder-1.0 | high | 2 | 2 | 2 | 2 | 8 | 0 | 0 | 0 | 0 | 8 | 0 |
| muse-wonder-1.0 | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-1.0 | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gemini-4-carbon-medium | medium | 5 | 5 | 5 | 4 | 20 | 4 | 0 | 5 | 3 | 8 | 0 |
| gpt-6-astra | low | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| gpt-6-astra | medium | 4 | 4 | 4 | 3 | 15 | 4 | 3 | 0 | 0 | 8 | 0 |
| gpt-6-astra | high | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| gpt-6-astra | xhigh | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| gpt-6-astra | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gpt-6.1-terra | low | 1 | 1 | 1 | 1 | 5 | 0 | 0 | 0 | 0 | 5 | 0 |
| gpt-6.1-terra | medium | 2 | 2 | 2 | 2 | 6 | 0 | 0 | 0 | 3 | 0 | 3 |
| gpt-6.1-terra | high | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gpt-6.1-terra | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gpt-6.1-terra | max | 2 | 2 | 2 | 2 | 8 | 0 | 3 | 5 | 0 | 0 | 0 |
| gemini-4-carbon-high | high | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| claude-opus-5-5 | low | 6 | 6 | 6 | 6 | 22 | 0 | 3 | 5 | 3 | 8 | 3 |
| claude-opus-5-5 | medium | 6 | 6 | 6 | 6 | 22 | 0 | 3 | 5 | 3 | 8 | 3 |
| claude-opus-5-5 | high | 5 | 5 | 5 | 5 | 19 | 0 | 3 | 5 | 3 | 8 | 0 |
| claude-opus-5-5 | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-opus-5-5 | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-full-1.0 | minimal | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-full-1.0 | low | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-full-1.0 | medium | 0 | 2 | 2 | 1 | 9 | 4 | 0 | 0 | 0 | 5 | 0 |
| muse-wonder-full-1.0 | high | 0 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-full-1.0 | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| muse-wonder-full-1.0 | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-fable-5-2 | low | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| claude-fable-5-2 | medium | 4 | 4 | 4 | 0 | 15 | 4 | 3 | 0 | 0 | 8 | 0 |
| claude-fable-5-2 | high | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| claude-fable-5-2 | xhigh | 1 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| claude-fable-5-2 | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-sonnet-5-5 | low | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-sonnet-5-5 | medium | 1 | 1 | 1 | 0 | 3 | 0 | 0 | 0 | 0 | 0 | 3 |
| claude-sonnet-5-5 | high | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-sonnet-5-5 | xhigh | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| claude-sonnet-5-5 | max | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| gemini-4-hydrogen-medium | medium | 0 | 1 | 1 | 0 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |

Rows with no effort (a model-level quota rate from the block meter readings, `weekly limit use per $100 of API-equivalent work`; the gauge cannot be split by effort):

- gpt-6.1-sol: 1 quota row(s)
- muse-wonder-1.0: 1 quota row(s)
- gemini-4-carbon-medium: 1 quota row(s)
- gpt-6-astra: 1 quota row(s)
- gpt-6.1-terra: 1 quota row(s)
- gemini-4-carbon-high: 1 quota row(s)
- claude-opus-5-5: 1 quota row(s)

## Rows per model and family

| model | quality | cost | tokens | time | quota | total |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | 69 | 19 | 19 | 19 | 20 | 146 |
| muse-wonder-1.0 | 35 | 9 | 9 | 9 | 10 | 72 |
| gemini-4-carbon-medium | 20 | 5 | 5 | 5 | 5 | 40 |
| gpt-6-astra | 27 | 7 | 7 | 7 | 4 | 52 |
| gpt-6.1-terra | 19 | 5 | 5 | 5 | 6 | 40 |
| gemini-4-carbon-high | 4 | 1 | 1 | 1 | 1 | 8 |
| claude-opus-5-5 | 63 | 17 | 17 | 17 | 18 | 132 |
| muse-wonder-full-1.0 | 13 | 0 | 3 | 3 | 1 | 20 |
| claude-fable-5-2 | 27 | 7 | 7 | 7 | 0 | 48 |
| claude-sonnet-5-5 | 3 | 1 | 1 | 1 | 0 | 6 |
| gemini-4-hydrogen-medium | 4 | 0 | 1 | 1 | 0 | 6 |

## Gaps, plainly

- **gpt-6.1-sol**: no quality row at xhigh.
- **muse-wonder-1.0**: no quality row at minimal, xhigh, max.
- **gpt-6-astra**: no quality row at max.
- **gpt-6.1-terra**: no quality row at high, xhigh.
- **claude-opus-5-5**: no quality row at xhigh, max.
- **muse-wonder-full-1.0**: no quality row at minimal, low, xhigh, max.
- **claude-fable-5-2**: no quality row at max.
- **claude-sonnet-5-5**: no quality row at low, high, xhigh, max.

## Efforts with quality rows, per model and kind of work

| model | plan | large-repo | verify | extract | judge | browser |
|---|---|---|---|---|---|---|
| gpt-6.1-sol | – | low, medium, high, max | low, medium, high | low, medium, high | low, medium, high | low, medium |
| muse-wonder-1.0 | – | medium | medium | medium | low, medium, high | medium |
| gemini-4-carbon-medium | medium | – | medium | medium | medium | – |
| gpt-6-astra | low, medium, high, xhigh | medium | – | – | medium | – |
| gpt-6.1-terra | – | max | max | medium | low | medium |
| gemini-4-carbon-high | high | – | – | – | – | – |
| claude-opus-5-5 | – | low, medium, high | low, medium, high | low, medium, high | low, medium, high | low, medium |
| muse-wonder-full-1.0 | medium, high | – | – | – | medium | – |
| claude-fable-5-2 | low, medium, high, xhigh | medium | – | – | medium | – |
| claude-sonnet-5-5 | – | – | – | – | – | medium |
| gemini-4-hydrogen-medium | medium | – | – | – | – | – |

## Notes on coverage

- Not every gap is the eval's: per the request, agy ran 57 of 308 items (held for quota), so Carbon (medium, high) and Hydrogen (medium) are thinly measured; muse ran 231 of 350. Carbon and Hydrogen have a single effort in the catalog (the effort is in the model id).
- Efforts the eval did not run are a gap, not a result: a model with `–` under a kind has no quality evidence at that effort for that kind, so its quality there is unknown (never good).
- Some cells are sampled, e.g. Carbon T2 (9 of 24 items) and T3 (3 of 10), per the checker; see the `note` on each row for the item list and interval.
- Quota rows: one rate per model (`weekly limit use per $100 of API-equivalent work`) and one `weekly limit points per good result` row per cell. Ten quota rows have `value: null` and keep the source's own reason in their note: gpt-6-astra and gpt-6.1-terra rates (the gauge moved under 3 points, "a range, not a rate"), and eight per-cell rows "at no settled rate" (gpt-6-astra medium; gpt-6.1-terra low, medium, max). Claude Fable and Sonnet have no quota rows from this run; the earlier runs' quota-unit rows stand for them. The checker flags that wording such as "48 right of 2 results" counts scored points or questions within results, not whole results.
- Dollar cost is missing (no priced result) for muse-wonder-full-1.0 at medium and high, and for gemini-4-hydrogen-medium; their tokens and time rows exist, so those cells have no dollars to rank by.
- Family check: the rule (`familyOf`) agreed with the family already on all 570 rows, and each fits its meaning (cost = dollars, time = wall minutes, tokens, quota = weekly-limit points). Rows the rule leaves as `quality` that are error or process rates rather than scores, kept as `quality` because they measure the output: `answered and wrong`, `not found`, `wrong answers`, `invented answers`, `false pass rate`, `false alarm rate`, `cannot tell`, `fails with valid evidence`, `flawed entry wins or ties`, `wrong statements carried`, `nonexistent paths or symbols named` (lower is better; `better` is set on each row). `drove a browser` (T4) records whether the agent used a browser at all, a compliance measure of the task; it fits no other family (`ops` is for our own run counts) and stays `quality`.
- Rows with `family: null`: none.
- Plan (T6): `hazards covered` is marked per vendor (agy plans had three readers against two) and is not comparable across vendors; `must-touch files named` and `nonexistent paths or symbols named` moved for 21 plans with the round-12 fix (`files/` prefix now counts). `head-to-head place` leaves out each judge's comparisons of its own vendor's plans.
- Only the pairs the eval itself shows as different are measured differences (T1b synthesize, two in T2 verify); everything else is direction, not proof.
- `price` (list API price per token), `meta` and `ops` rows were not gathered in this run.
