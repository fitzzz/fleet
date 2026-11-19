## Choosing the model and effort for each step

Data of {{asOf}}. `swarm models --row aa-1880` prints an evidence row such as `aa-1880`. A cell reads **score · API dollars · minutes** for one benchmark task, and `+3.6 for 1.4x $, 1.3x min` is the score gained for that multiple of dollars and minutes. Compare within one board, never with your own step. `swarm models --kind review` prints a kind's cells on the guide's models (`--all`: all), each against its model's medium; `swarm models gpt-6.1-sol` one model's ladder, price and quota; `swarm models --gaps` what has no data. A model newer than this data is unmeasured, not better.

What effort buys on general work (an index over nine benchmarks):

{{curve}}

1. **Start at medium on the model the kind's row names.** Where that is the default model, leave `model`, `effort` and `profile` out (`swarm --skill profiles`); where the row names one model for every lead, pass that `model`, also from a lead of another vendor. Pass `kind:` so the run checks it. Medium is where the curve bends: low to medium is the biggest step (Opus 5.5 {{f:opusMedium:d}}), and on both default models every later step buys fewer points per dollar and minute.
2. **Go up one level only where a miss is costly and the table shows a gain.** Costly means the output is merged, shipped, or steers later steps. Medium to high buys Opus 5.5 {{f:opusHigh:d}}.
3. **Before a second level, change the model.** A stronger model at a lower effort beats a weaker one pushed up: Fable 5.2 low ({{f:fableLow:v}}) beats Opus 5.5 high ({{f:opusHigh:v}}) on all three, and {{f:solHighAgainstTerraMax}} is {{f:solHighAgainstTerraMax:d}} against Terra 6.1 max.
4. **xhigh and max are never a default, except a start the table names.** Medium to max buys Opus 5.5 {{f:opusMax:d}}. Use them only where the table names them, for the step everything hangs on, with the reason beside it.
5. **Low only where there is nothing to work out.** On work that needs thought it collapses: Opus 5.5 scores {{f:tbOpusLow:q}} at low, {{f:tbOpusMedium:q}} at medium on Terminal-Bench (r2c-58682, r2c-58771). Fable 5.2 is the exception.
6. **Check with another vendor, not with more effort, except where the table names one model.** `verify` steps go to a different vendor than the author, except the merge check: Opus 5.5 high alone. A judge is Opus 5.5 medium alone, whoever wrote the entries. Two vendors review when a miss is costly.
7. **Dollars are not quota.** On the one Claude plan measured, Fable 5.2 drew about 2.4x the weekly share per API dollar that Opus 5.5 did, from its own limit of up to half the week (r2q-12, r2q-9, ve-814); what one run draws from a plan is not measured (r2q-370). On Codex a `tier` buys speed with quota, never quality: `fast` draws 2x and `ultrafast` 6x the included quota on the 6.2 models (ven-140, ven-142, ven-154, ven-156), 2.5x and 8x on Sol 6.1 (ve-546, ve-548). A row that names one runner's model for every lead draws on that runner's quota, not the lead's.
8. **Read small differences as noise.** Three runs of one cell on Bug Hunt were 12 bugs apart (bm-1254); most boards are single runs or do not state repeats. Cheap and fast with no quality row is unknown quality, never good: make such a step's output checkable and say so in your result.

{{efforts}} `swarm models --kind <kind>` prints the reason for each xhigh and max pick.

{{table}}

**Not in the data, so never assume:** quality on `ultrafast`, or on `fast` beyond two extract cells (oen-494942662494, oen-683462285120); Muse Wonder and Wonder Full at medium or below beyond our eval's single runs (oen-40181523699, oen-178608373459); what a muse or agy step costs in quota; Mythos 5.2 beyond two quality scores at max with safeguards off (bm-1875, bm-1877): no other effort, no cost, no time; Carbon after its first weeks, and its API price doubles on 2026-12-01 (ve-604..607).
