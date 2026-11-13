## Choosing the model and effort for each step

Data of {{asOf}}. An id such as `aa-1880` is an evidence row; `swarm models --row aa-1880` prints it. A cell reads **score · API dollars · minutes** for one benchmark task, and `+3.6 for 1.4x $, 1.3x min` is the score gained for that multiple of the dollars and minutes. Compare within one board, never with your own step. `swarm models --kind review` prints every model and effort measured for a kind, each against the same model's medium; `swarm models gpt-6.1-sol` one model's ladder, price and quota; `swarm models --gaps` what has no data. A model newer than this data is unmeasured: unknown, not better.

What effort buys on general work (an index over nine benchmarks):

{{curve}}

1. **Start at medium on the default model.** Leave `model` and `effort` out and that is what runs (above); pass `kind:` so the run can check the choice. Medium is where the curve bends: low to medium is the biggest step (Opus 5.5 {{f:opusMedium:d}}), and on both default models every step after it buys fewer points for each dollar and minute.
2. **Go up one level only where a miss is costly and the table shows a gain.** Costly means the output is merged, shipped, or steers later steps. Medium to high buys Opus 5.5 {{f:opusHigh:d}}.
3. **Before a second level, change the model.** A stronger model at a lower effort beats a weaker one pushed up: Fable 5.2 low ({{f:fableLow:v}}) beats Opus 5.5 high ({{f:opusHigh:v}}) on all three, and Sol 6.1 high is {{f:solHighVsTerraMax:d}} against Terra 6.1 max.
4. **xhigh and max are never a default.** Medium to max buys Opus 5.5 {{f:opusMax:d}}. Use them for the one step everything hangs on, where the table names them, and write the reason beside the step.
5. **Low only where there is nothing to work out.** On work that needs thought it collapses: Opus 5.5 scores {{f:tbOpusLow:q}} at low, {{f:tbOpusMedium:q}} at medium on Terminal-Bench (r2c-58682, r2c-58771). Fable 5.2 is the exception.
6. **Check with another vendor, not with more effort.** `verify` and `judge` steps go to a different vendor than the author, and two vendors review when a miss is costly.
7. **Dollars are not quota.** On the one Claude plan measured, Fable 5.2 drew about 2.4x the weekly share per API dollar that Opus 5.5 did, from its own limit of up to half the week (r2q-12, r2q-9, ve-814); what one run draws from a plan is not measured (r2q-370). On Codex a `tier` buys speed with quota, never quality: `fast` draws 2.5x and `ultrafast` 8x the included quota (ve-546, ve-548).
8. **Read small differences as noise.** Three runs of one cell on Bug Hunt were 12 bugs apart (bm-1254); most boards are single runs or do not state repeats. Cheap and fast with no quality row is unknown quality, never good: make such a step's output checkable and say so in your result.

{{efforts}} `swarm models --kind <kind>` prints the reason for each xhigh and max pick.

{{table}}

**Not in the data, so never assume:** quality on the `fast` or `ultrafast` tier; Muse Wonder and Wonder Full at medium or below, which includes muse's default (`muse-wonder-1.0` medium); what a muse or agy step costs in quota; Mythos 5.2 beyond two quality scores at max with safeguards off (bm-1875, bm-1877): no other effort, no cost, no time; Carbon after its first weeks, and its API price doubles on 2026-12-01 (ve-604..607).
