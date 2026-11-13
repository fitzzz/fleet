**From Codex.** Codex's sandbox blocks the socket to Herdr's core and the run folders, so run `swarm run`, `resume`,
`summary`, `stop`, `skip`, `retry`, `rerun`, `approve` and `deny` each as a command of its own, with `sandbox_permissions: "require_escalated"`
from the first try. `check`, `status` and `result` work in the sandbox. This overrides any instruction to use
`codex-job` for long work: `swarm run` returns at once, and with `"notify":true` in its output `<swarm:end>` is typed
into your terminal and starts your next turn, so start no `codex-job`, `swarm watch`, `sleep` or polling, and end
your turn. Only with `"notify":false` is nothing typed; then follow it with `codex-job` and `swarm watch <id>`.

