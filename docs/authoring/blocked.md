An agent in state `blocked` needs a person or you. You get one `<swarm:attention>` per blocked spell, if
the run types into you, naming the agent and its terminal. A blocked agent has no stall timer, so it waits for you.
A quiet one does not; see Recovery below.

**Permission prompts.** When the agent waits on Claude Code's or Codex's own permission prompt, the message is
`state="permission"` and says what it asks to run, and why (Claude Code's reason, such as "Dangerous rm operation
on possibly-empty variable path", or the Codex agent's own); `swarm status <id>` shows the same under the agent's
row. Judge it, and when it is fine, answer it yourself, or ask the user:

- `swarm approve <id> <index>` answers Yes, once. Never "always allow".
- `swarm deny <id> <index> "<what to do instead>"` answers No. Your words reach the agent, which does that part
  another way and carries on in its work; without words it is told only that the command was refused.

Each prints what it did, or fails saying why, and changes nothing then: the agent is not waiting on that prompt
any more (you answered it, swarm or Claude Code refused it, someone answered it in the terminal, the agent ended),
or what it waits on is not a prompt swarm recognises, which you answer by hand as below. Nobody answering is
covered: Claude Code refuses its own prompt after about 2 minutes (it says when, and swarm cannot change that), and
swarm refuses any other after `recovery.permissionWaitMs`, 5 minutes by default. Swarm never approves. Either
way the agent carries on without that command, and you get a plain notice (`state="permission-ended"`: "worker: no
answer in 5 min, refused rm -f …; it carried on"), with nothing to do. Anything else blocked: read its screen with
`hc read <terminal>`, then answer it with `hc send --force <terminal> "<answer>"` or `hc keys <terminal> <keys>`,
or ask the user. A worker cannot start a nested workflow; `swarm run` refuses
from inside one.

