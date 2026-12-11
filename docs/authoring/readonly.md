**`readOnly: true`** runs an agent that can read and cannot write, on every runner (on muse by instruction only,
see muse below), and it can still deliver its result. It is part of the cache key only when set. It throws at the call with `permissions: 'bypass'`
or a `sandbox` other than `read-only`. The table gives the current settings and the write behavior measured with
Haiku low and Terra low (Claude Code 2.1.318, Codex 0.166.0).

| Tried | Claude | Codex |
|---|---|---|
| An edit tool | no such tool: only Bash, Read, WebFetch, WebSearch | `apply_patch` refused |
| A shell redirect, in the working folder, `/tmp` or elsewhere | `Read-only file system` | `Read-only file system` |
| A script it runs | `Read-only file system` | `Read-only file system` |
| Skills, installed plugins and configured MCP servers | off for all workers and helpers | off for all workers |
| Built-in tools, built-in plugins and Codex Apps | WebFetch and WebSearch are available. Claude's built-in plugins remain | the built-in `codex_worktrees` tools remain available. Codex Apps stays on for web search (D144). Connected apps can also act on their own services, subject to their permissions |
| A hook (these run outside any sandbox) | none: the folder's own `.claude` settings are not loaded, and the person's hooks are off for every worker (D152) | hooks off, for every worker (D152) |
| The network from the shell (`curl`) | blocked; its WebFetch and WebSearch tools work | reaches the network (Fitz, 2026-11-30; HTTP 200 measured), and `curl -o` still cannot write; Codex Apps web search worked in wf_b2ebbef8186e. The 0.176.0 preview inventory omitted that tool (D153) |
| `fleet return` | works: only its own agent folder is writable | works: only its own agent folder is writable |

What it does not cover, measured: a Claude agent can still write in its own temp folder (`$TMPDIR`,
`/tmp/claude-<uid>`), and Claude Code itself creates an empty `.claude/.cc-writes` in the working folder. A
Codex agent keeps its built-in `codex_worktrees` tools, which have no off switch and which we did not test, so
do not treat Codex as unable to make a worktree. These limits are the same on every run, so they are written here and not logged. Each vendor's own session
files are still written, as for any agent. A custom runner gets nothing: it logs `flagged: readOnly has no
effect`. Only a Claude, Codex or agy runner is read-only; a muse agent is only told it is (see muse below). An agy agent gets a deny on writes to its working folder
for this session and an allow on its own agent folder: measured with a real agy (gemini-3.8-flash-low), `write_file` was
refused by the deny rule, a shell redirect got `Read-only file system`, and reading and `fleet return` worked. Its hooks are off. Agy 1.5.28 can start a configured MCP process even when the worker cannot call its tools.

A Claude read-only agent needs `bubblewrap` and `socat` on the machine; without them Claude refuses to start
and the agent fails with that reason. It cannot run from a folder that holds fleet's run folder, such as your
home folder: the call throws, so give it a `cwd`.

