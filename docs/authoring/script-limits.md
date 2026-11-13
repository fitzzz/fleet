**Limits.** One launch of a run may make 1000 `agent()` calls, cached ones included, and apart from them 1000 helpers
(see Helpers), so however much agents ask, the script's own calls never run out; 4096 items in one `parallel` or
`pipeline`. You get one `state="agent-cap"` notice when a launch has made 900 `agent()` calls, and one when it refuses
the first call past 1000; from then on every `agent()` call throws at once. A resume does not reset the count, since
it runs the script from the start and every cached call counts again: work past the cap needs a new run.
Concurrency is `min(16, max(2, cpus-2))` unless `--concurrency` or the config says otherwise. Extra
calls queue in order and an agent holds its slot until it is done. The one excess is a helper running in its
waiting agent's slot while every slot is taken (see Helpers).

