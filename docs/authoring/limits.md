Limits: 1000 `agent()` calls per run, cached ones included, and apart from them 1000 helpers (see Helpers), so
however much agents ask, the script's own calls never run out; 4096 items in one `parallel` or `pipeline`.
Concurrency is `min(16, max(2, cpus-2))` unless `--concurrency` or the config says otherwise. Extra
calls queue in order and an agent holds its slot until it is done. The one excess is a helper running in its
waiting agent's slot while every slot is taken (see Helpers).

