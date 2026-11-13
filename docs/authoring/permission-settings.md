**Permission settings.** A Codex agent runs `--sandbox workspace-write` and keeps the approval policy in its config. Its
`developer_instructions` are replaced for that session, because a workflow agent's turn is its whole life:
ending it to wait for a job runner such as `codex-job` would end its work. A Claude agent
keeps the permission mode in its settings, and it cannot use `AskUserQuestion`, because nobody is watching
it. Either may stop as `blocked` if its settings send approvals to a person; see Permission prompts above for
how you answer. Claude Code asks about some commands whatever the mode, such as an `rm` on a variable that may be
empty, so agents are told to write `"${DIR:?}"/*`, not `"$DIR"/*`. `permissions: 'bypass'` on a profile or an `agent()` call turns all of those checks off: Claude gets
`--permission-mode bypassPermissions`, Codex gets `--dangerously-bypass-approvals-and-sandbox`, and the log
flags it. Use it only when the person asked for it. `permissions: 'default'` overrides a profile's bypass.

