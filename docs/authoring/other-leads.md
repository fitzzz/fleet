Then the lead keeps working and reads the `<swarm:end>` when it arrives. A Codex, agy or muse lead runs
the same script with the same commands. agy and muse leads run each `swarm` command outside their sandbox, which
hides swarm (agy) or Herdr's core (muse): agy with `BypassSandbox` set to true, muse with
`sandbox_permissions: "require_escalated"`. Both ask the person for each such command (agy in `--mode auto` too: its
safety check let some through and asked for others) unless the person allows swarm: agy with `"permissions": {"allow":
["command(swarm)"]}` in `~/.gemini/antigravity-cli/settings.json`, muse by choosing "Always allow outside the sandbox in
this workspace" once per workspace, which muse saves in its `approval-policy.json`. swarm does not write either: they
are the person's settings (D75). swarm reads an agy lead's model from the log it holds open, and a muse
lead's from the session it holds open, and types `<swarm:end>` and `<swarm:attention>` into either as into Claude
Code or Codex. `swarm rerun` types `/swarm ` and the request into either, as into Claude Code: both start a skill
from `/<name>` in their input box (agy's own built-in plugin called swarm is not what it starts). muse gets `/swarm `
as keys and the request pasted after it, as Claude Code does, since it reads a pasted request of many lines as plain
text. An agy lead gets the skill from
`~/.gemini/config/skills/swarm` (install.sh links it); muse reads Claude Code's skills folder, so it has it already.

