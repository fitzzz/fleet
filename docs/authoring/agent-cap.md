**The `agent()` cap.** One launch of a run may make 1000 `agent()` calls, cached ones included (helpers are counted
apart). You get one `state="agent-cap"` notice when a launch has made 900 of them, and one when it refuses the first
call past 1000; from then on every `agent()` call throws at once. A resume does not reset the count, since it runs
the script from the start and every cached call counts again: work past the cap needs a new run.

