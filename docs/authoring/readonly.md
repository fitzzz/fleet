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
| Built-in tools, built-in plugins and Codex Apps | WebFetch and WebSearch are available. Claude's built-in plugins remain | the built-in `codex_worktrees` tools remain available. Codex Apps is off, as for every worker (D154) |
| A hook (these run outside any sandbox) | none: the folder's own `.claude` settings are not loaded, and the person's hooks are off for every worker (D152) | hooks off, for every worker (D152) |
| The network from the shell (`curl`, a database) | reaches the network and a local database (D168, measured with Claude Code 2.1.357); `$TMPDIR` is its own agent folder | reaches the network (Fitz, 2026-11-30; HTTP 200 measured), and `curl -o` still cannot write; pooled Codex 0.176.0 had no web-search tool on 2026-12-10. Use Claude or agy for a search tool (D153) |
| `fleet return` | works: only its own agent folder is writable | works: only its own agent folder is writable |

The lock covers files, not what a command changes elsewhere: an agent that can reach a database or a service can write to
it if its login may, so say in the prompt what it must only read. Claude Code itself creates an empty `.claude/.cc-writes`
in the working folder. A
Codex agent keeps its built-in `codex_worktrees` tools, which have no off switch and which we did not test, so
do not treat Codex as unable to make a worktree. These limits are the same on every run, so they are written here and not logged. Each vendor's own session
files are still written, as for any agent. A custom runner gets nothing: it logs `flagged: readOnly has no
effect`. Only a Claude, Codex or agy runner is read-only; a muse agent is only told it is (see muse below). An agy agent runs
whole inside fleet's lock (D168): measured with agy 1.6.3, a shell redirect and `write_file`, in the working folder and
outside it, got `Read-only file system`, while `curl`, a local database and `fleet return` worked. Only its own agent folder and
agy's state in `~/.gemini` are writable. Its hooks are off. Agy 1.5.28 can start a configured MCP process even when the worker cannot call its tools.

A Claude or agy read-only agent needs `bubblewrap` on Linux: the call throws without it. macOS has its own `sandbox-exec`.
There (D170; not tested on a Mac yet) a refused write says `Operation not permitted`, and these fail besides: `mktemp` with no
name (`mktemp "$TMPDIR/x.XXXXXX"` works), `sudo`, `top`, `open`, and a tool that starts its own sandbox (`swift build` needs
`--disable-sandbox`, Chrome `--no-sandbox`).

