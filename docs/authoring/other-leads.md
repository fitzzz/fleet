**agy and muse as leads.** They run each `fleet` command outside their sandbox, which
hides fleet (agy) or Herdr's core (muse): agy with `BypassSandbox` set to true, muse with
`sandbox_permissions: "require_escalated"`. Both ask the person for each such command (agy in `--mode auto` too: its
safety check let some through and asked for others) unless the person allows fleet: agy with `"permissions": {"allow":
["command(fleet)"]}` in `~/.gemini/antigravity-cli/settings.json`, muse by choosing "Always allow outside the sandbox in
this workspace" once per workspace, which muse saves in its `approval-policy.json`. fleet does not write either: they
are the person's settings (D75). fleet reads an agy lead's model from the log it holds open, and a muse
lead's from the session it holds open, and types `<fleet:end>` and `<fleet:attention>` into either as into Claude
Code or Codex. `fleet rerun` types `/fleet ` and the request into either, as into Claude Code: both start a skill
from `/<name>` in their input box. In agy, `/swarm` is Antigravity's native command. muse gets `/fleet `
as keys and the request pasted after it, as Claude Code does, since it reads a pasted request of many lines as plain
text. An agy lead gets the skill from
`~/.gemini/config/skills/fleet` (install.sh links it); muse reads Claude Code's skills folder, so it has it already.

