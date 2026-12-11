## Accounts

On this deployment the config sets the pool: `"accounts": "pool"` in `~/.config/fleet/config.json`, set on every
machine here, so Claude and Codex agents run on the proxy's pool (CLIProxyAPI), which picks the account for each
request. It is the config's choice, not fleet's built-in default (`"accounts": null`), and everything in this
section assumes it. Each agent runs as the bare `claude` or
`codex`, whose own settings point at the proxy; fleet holds no key and no URL. agy and muse run on their own logins.

- **Do not name accounts.** `--accounts`, an account list in the config and `agent(prompt, { accounts })` are
  ignored, each with one `flagged:` log line, since the proxy cannot pin an account. agy and muse refuse `accounts`.
- **What shows.** The launch notice says `Accounts: claude, codex and agy on the pool, which picks the account for each
  request`. The panel's account column is blank, and `state.json` has `accountSource: "pool"`.
- **A usage limit.** Each provider's pool counts as one account. On a limit, fleet runs the pool's status command once
  and, if it is live and says that provider, or only this agent's model, is used up, waits in state `limit` until
  its earliest reset under 24 h, then resumes the same conversation with "Your session stopped at a usage limit and
  waited for it to reset. Continue where you left off, and deliver your result with the same command." Same attempt,
  no budget used; at most two waits of each kind per provider and model, and you are told only of a long one (`fleet --skill
  recovery`). A status that says an account can serve waits 30 s and tries again, so a limit that keeps
  coming back ends after two waits. A status that is not live (the proxy could not be reached, or its readings are
  stale) is not taken as used up: fleet waits for the reset the agent's transcript gave, else the status's
  `retry_after_seconds`. With no time anywhere, `agent()` gives `null`, the log says why, and you are told.
- **Codex in a linked worktree.** A Codex agent whose folder is a linked worktree of a repository listed in the
  pool's `codexWorktreeRoots` file (`git rev-parse --git-common-dir` must be exactly a listed `git_common_dirs` entry)
  gets `--add-dir <common dir>/worktrees/<name>`, so it can commit. Only a workspace-write start or resume: never
  readOnly, `permissions: 'bypass'`, another `sandbox`, a runner whose command line picks a profile or permissions, or
  a folder whose Codex config sets `default_permissions`. A missing or unreadable roots file means no grants, said
  once in the log.
- **Paths.** Under `pool` in `config.json`, as absolute paths: `statusCommand` (default
  `$HOME/Bahamut/bin/cliproxy-pool-status`) and `codexWorktreeRoots` (default
  `$HOME/Bahamut/experiences/cliproxy/codex-worktree-roots.json`).

