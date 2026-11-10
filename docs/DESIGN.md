# swarm: dynamic workflows for herdr-core, any agent

`swarm` runs a JavaScript workflow script that drives a fleet of real, live terminal agents
(Claude Code, Codex, anything that runs in a terminal) through herdr-core (`hc`). It is the
equivalent of Claude Code's dynamic workflows, rebuilt on separate processes, and is not tied
to one vendor. A Claude lead can steer Codex workers and the reverse.

Evidence for how Claude Code 2.1.318 does this:
`~/.local/share/agent-work/herdr-dynamic-workflows-rea/reports/MECHANISM.md`. No code is copied
from it; only behaviour is reproduced.

## Decisions

| # | Decision | Source |
|---|---|---|
| D1 | Rebuild only needed behaviour, no code lifted | stated by Fitz |
| D2 | Saved named workflows are in the first version | stated by Fitz |
| D3 | Works with Claude and Codex agents, mixed per `agent()` call | stated by Fitz |
| D4 | UI approach chosen by a tournament of 3 | stated by Fitz |
| D5 | Engine is a plain `hc` terminal program; UI is mods and layouts; a skill teaches agents | inferred, proposed to Fitz, no objection |
| D6 | Separate package on `hc`'s public CLI, no core patch (core's CONTRIBUTING forbids per-agent integrations) | inferred |
| D7 | No approval dialog, but no silent launch. The user must know a run started (stated by Fitz, who left the form open). Three parts: the opt-in rule in the skill; a notice on every launch naming the workflow, its description, the lead, the accounts and how to stop it, without taking focus; and the install as the on switch, with `SWARM_DISABLE` as the off switch. The notice's form is judged in the UI tournament. The lead's permission check is not enough: a test launch from an auto-mode session went straight through | stated in part, form inferred |
| D8 | Agent recovery mirrors Claude Code, plus account failover. See `docs/RECOVERY.md`. Replaces "no stall restarts", which wrongly applied G17 to the product | stated by Fitz |
| D9 | Light sandbox: no ambient capability plus clock and random shims. Scripts are the owner's | inferred |
| D10 | `workflow()` nesting left out of v1; it throws a clear error | inferred |
| D11 | Token `budget` kept as an inert object for script portability. Claude Code's is also inert in 2.1.318 | verified, then inferred |
| D12 | Divergence on resume is per lane, not run wide. Deliberate improvement: finished siblings are not re-run | inferred |
| D13 | The first name, `hflow`, was a placeholder; replaced by D20 | inferred |
| D14 | A replaced result invalidates only older results down its lane, by journal position. Claude Code perturbs the lane; doing so here would re-run the same calls on every later resume | inferred |
| D15 | `sandbox` outside the codex runner is logged as having no effect, so a script can switch profiles. Unknown values reject on every runner. Rejecting it outright on claude is the other reading, for Fitz to choose | inferred |
| D16 | Intl date formatting with no date throws like the other clock routes. With a date it works | inferred |
| D17 | Parent calls made while a fork of theirs is still open can change key between launches, and chained `Promise.all` without a fork too. Documented, not solved: fixing it means leaving slot tails out of the chain | inferred |
| D18 | Nothing is typed into a lead that has never reported OSC 7501: hc presses Enter, so a shell would run agent text. A shell where an agent once ran stays `reported`, with its last status and `agent` (measured, hc 0.1.18), so a lead is also refused when its foreground program is a shell (`bash`, `zsh`, `fish`, `sh`, ...) or has exited, since hc notices a new foreground about half a second late (measured). Checked at launch and before each send; a shell or exit in the moment between the check and `hc send` is not caught The foreground program must also be Claude Code or Codex, known by its vendor's record of the process or by its name (`claude`, `codex`), as `swarm rerun` already required: no shell list can name every REPL, database client, remote shell or editor a person may start there next (review item B) | inferred |
| D19 | An `agent()` that names no profile or model gets the lead's model, stepped down by a map in config (built in: `claude-fable-5-2` and `claude-fable-5-1` to `claude-opus-5-5`, `gpt-6-astra` to `gpt-6.1-sol`), at medium effort and no tier. The engine enforces it rather than leaving it to the script. An agent of the other vendor gets its vendor's fallback: `claude-opus-5-5` or `gpt-6.1-sol`, at medium. With no lead model known, one that names no vendor runs `claude-opus-5-5`, and one that names Claude or Codex gets that vendor's fallback, all at medium (Fitz first said high for the unnamed case, then corrected it to medium). Any effort left unset is medium, and the built-in `opus` profile is medium. See "Agent defaults" | stated by Fitz on 2026-11-06 |
| D20 | The product is named `swarm`: the skill (`/swarm` in Claude Code, `$swarm` in Codex) and the CLI, with no `hflow` alias. The repository folder keeps its name. `SWARM_*` env vars, `~/.local/state/swarm`, the tags typed into the lead (D21), the `swarm`, `swarm-bar` and `swarm-start` mods, the `swarm.runs` key, UI copy and the install links follow it. The config folder (`~/.config/swarm`), the hc labels (`swarm.run`, ...) and the agent terminal names (`sw-<run6>-<i>` then; terminals are now named for people, see D29) follow it too | stated by Fitz on 2026-11-06; config folder, labels and terminal names inferred |
| D21 | Two tags are typed into the lead. During a run, `<swarm:attention>...</swarm:attention>` (an agent blocked, no account left). A hook review no longer sends one: see D28. At the end, `<swarm:end>...</swarm:end>`, keeping the inner `<result>`, `<error>`, `<failures>` and `<usage/>`. Their closers are escaped in worker and script text like the others. Code and docs call them attention and end messages: `attention.txt`, `end.txt`, `end.sent`, and `end` in `swarm status --json` and `swarm ls --json` (was `notification`) | stated by Fitz on 2026-11-06, after an interim `<swarm:notice>`/`<swarm:notification>` |
| D22 | One `Models:` line inside `<swarm:end>`, grouped by what really ran (the vendor's records, else what was asked for), for each agent that started. Fix stated by Fitz on 2026-11-06; the shape is inferred, proposed by the coordinator | stated, shape inferred |
| D23 | `agent(prompt, { readOnly: true })` on both vendors, in the cache key only when set, an error with `permissions: 'bypass'`. Fix stated by Fitz on 2026-11-06; the shape is inferred. The proposal was `--sandbox read-only` for Codex. Measured: that mode ignores `--add-dir`, so `swarm return` is refused, and it leaves MCP tools on, which run outside it. So Codex gets a permissions profile with only the agent's folder writable, approval off, and its MCP servers, plugins and apps off. `codex_worktrees`, built into its terminal UI, has no switch and stays, untested (documented in SKILL.md and AUTHORING.md; the per-run `flagged:` lines for these fixed limits were removed on 2026-11-06 because Fitz found them noise): testing it needs a trusted git repository, and it would make a worktree in a real one. Claude gets a tool allow list, Claude Code's sandbox with no way out, and no MCP servers. An error for a Claude `cwd` that holds the run folder is inferred: in that sandbox a deny beats an allow, so the agent could not deliver | stated, shape inferred |
| D24 | `shuffle(items, seed)`: a script global, FNV-1a then mulberry32 and Fisher-Yates, so it is the same on every machine. Fix stated by Fitz on 2026-11-06; the shape is inferred | stated, shape inferred |
| D25 | `failures()`: a script global returning `[{label, reason}]`. Fix stated by Fitz on 2026-11-06; the shape is inferred. Inferred too: one row per failure (the slot's echo of an agent's failure stays only in `<failures>`), sorted by label so finishing order changes nothing, and a skip is not listed | stated, shape inferred |
| D26 | The Companion works per machine. Stated by Fitz on 2026-11-06: runs on any machine with a space in the window show there, and every action works on the run's own machine. Inferred: registry keys are `<machine>/<id>`; a remote run is polled, its list every 5 s and live progress every 2 s; a machine with no `swarm` is asked again every 30 s, in silence; a mod pane's `tab` prop has no machine prefix, because props are stored on the tab's machine and its own window knows it without one | stated, details inferred |
| D27 | `install.sh --app-only` installs only the window's side. Inferred, from the coordinator's question. A base layout that already has the `swarm-bar` slot gets no `swarm.json` and no layout switch, since wrapping it again would add a second slot | inferred |
| D28 | A swarm agent never stops at a folder trust prompt, and nothing asks Fitz to trust a folder (stated by Fitz on 2026-11-06: no trusting by hand, no alerts). A Codex agent starts with `-c 'projects={"<its working folder>"={trust_level="trusted"}}'`, for this session only, its worktree folder included. Measured: a dotted `projects."<path>".trust_level` does nothing when the path has a dot in it (Codex splits the key at every dot); the folder itself works, and so does a repository's root from its root; naming a linked worktree's root from a folder under it makes Codex save the main repository as trusted in the person's `config.toml`, so the key is always the agent's own folder; `trust_level="untrusted"` still prompts ("Open restricted"). A trusted folder's own `.codex/config.toml` then applies: it can set `approval_policy` (a test repo's `never` replaced the user's `on-request`), add MCP servers and hooks; `--sandbox` and swarm's `developer_instructions` still win. The folder's MCP servers are switched off (D39). Inferred: a hook review that this brings up is skipped with Esc (the hooks do not run, nothing is saved) and logged as flagged, with no attention message; Herdr's own hook in an account's home is still approved as before, unless the folder has hooks of its own. A readOnly agent turns hooks off and switches off every MCP server Codex lists for that folder, the folder's own included. Claude Code 2.1.318 showed no trust prompt in folders it had never seen (corrected in D52: Claude Code 2.1.321 does ask in a folder nothing trusted; inferred, those folders were trusted by agent-accounts or by a folder above), in `~/.local/share`, `/tmp` and `/var/tmp`; it records them in `~/.claude.json` itself, as it does for any session, so nothing is changed for Claude. Measured with real Haiku agents: a folder's own `.claude/settings.json` hook runs for a normal agent; a readOnly agent loads user settings only (`--setting-sources user`) and it did not run | stated, details inferred |
| D29 | Terminals are named for people: the engine after `meta.name`, each agent after its `label` (else `agent-<index>`), lowercased with other characters made `-` and cut to 32, since hc allows 1-32 of `a-z 0-9 - _` (measured). A name a live terminal holds gets `-2`, `-3`. Only this same agent's terminal from an earlier engine of this run (same `swarm.run` and `swarm.call` labels, not kept) is ended for its name; any other holder keeps it. Names are display only: events, recovery, resume, failover and the Companion use addresses and `swarm.*` labels, so no internal id was needed. Stated by Fitz on 2026-11-06 (names from `meta.name` and labels, unique, the lead told to make `meta.name` a few key words); the mapping and the suffix form are inferred | stated, details inferred |
| D30 | agent-accounts is the default account source. With no `--accounts` and no `accounts` in config.json for a provider, its plan is agent-accounts' `defaults` entry first, then its other accounts that may start, in list order, read at each launch and resume, so failover works without naming accounts. `--accounts` still overrides, per provider. Missing CLI, an unreadable list or no usable account: native login for that provider, logged once. Tests put a stand-in `agent-accounts` first on PATH so they never reach the real one. Fitz stated on 2026-11-06 that he expected agent-accounts to be used; making it the default is the coordinator's reading of his rule "Use agent-accounts itself for choosing accounts"; the per-provider merge and list order are inferred | stated in part, inferred |
| D31 | Companion pane, stated by Fitz on 2026-11-06: launch notice closed by default behind a Notice button styled as Stop (renamed Diagnostics / Hide Diagnostics on 2026-11-09, D42) (still on `swarm run` stderr and JSON); ` · ` between every part of the header; Stop's text and icon in royal red `#E23D57` (hex inferred: about 4:1 on dark and on white); Herdr's own Claude and Codex icons in place of the vendor word; the account in short (`fitimb`, `kb+personal`), `native`, or `–` before start; no raw JSON for a value result, the first line of a text one; the tier column only when asked for or not standard; phases fold by click (chevron) and by themselves once every agent settled, except one opened or closed by hand. A phase with a failed agent stays open (inferred choice: the error is what he needs to see, and failures are rare) and its row says `· N failed`. The per-run readOnly limit lines were removed (stated); they stay in SKILL.md and AUTHORING.md | stated, details inferred |
| D32 | Effort shows as signal bars in place of the effort word in the agent rows, model name kept. Stated by Fitz on 2026-11-06: he picked the "Cost heat" design from a preview (after first picking "Three zones"). Five rounded bars, 3 px wide, 1.6 px apart, 36% to 100% of a 15 px height, drawn as panel elements; lit at full colour, unlit the same colour at 0.22. Lit: minimal 0, low 1, medium 2, high 3, xhigh 4, max 5. Colours: minimal `#8e94a6`, low `#4fd18b`, medium `#4f9dff`, high `#a374ff`, xhigh `#f2a93b`, max `#ff5c7a`. Ultra, "Spectrum" (Fitz's pick, 2026-11-06): no dot, all five lit, each in its level's colour left to right (`#4fd18b`, `#4f9dff`, `#a374ff`, `#f2a93b`, `#ff5c7a`). Colours unchanged after a check on the light `paper` theme. Hover shows `effort: <level>` (gpui-kit `tooltip`); no effort (custom runner) shows nothing. The bars have a fixed-width column of their own after the model column, so every row's bars line up (stated by Fitz on 2026-11-07); its 22 px width and the model column's 200 px are inferred | stated, widths inferred |
| D33 | The result card. Stated by Fitz on 2026-11-06: he first picked Terra's layout from the UI tournament (wf_c17958ac6141 `champion`), then the coordinator's card without its labelled rows: one dim status line swarm builds (`Done in 39s · 3 agents`, `Stopped after 1m 31s · 4 agents · 1 failed`), then plain prose, then View result ▸; no heading, no labels (no Flagged, Not checked, Next, Why or Failed), caveats and failures inside the sentences; only problems that happened are named, never "nothing failed", here, in the end message's `<usage>` or anywhere else; text written for the person: their intention first, plain English, extremely brief, every detail that matters, technical only when the task was; no coloured rail on the card, the notice or the failed card (a soft surface and spacing only). Inferred (the coordinator's design): `swarm run --request` stores the person's words in run.json; the lead runs `swarm summary <id> "<text>"` after reading `<swarm:end>`, whose last line asks for it, so no extra agent is spent; a summary over about 400 characters or 4 sentences is kept with a note to the lead; until a summary arrives, or with no lead, the card shows the script's `report(text)`, else at most two short plain excerpts (`summary`/`answer`/`fix` fields at the shallowest depth, led inline by where they sit, such as `Claude · ...`), and a stopped or failed run gets swarm's own sentences with each failure once (`distinctFailures`, no `parallel[i]` echo). The pane follows a finished run with a lead for up to 30 minutes for its summary; a result it cannot read is read again, never kept as missing. View result opens the full value under the card, up to 400 lines | stated in part, inferred On 2026-11-09 Fitz asked for View result ▸ to sit at the right end of the status line, to save a line. Later that day he renamed it "JSON" (stated); it reads JSON ▸ closed and JSON ▾ open, keeping the arrow as on Agents ▸/▾ (inferred), and the prose that named it says "JSON shows everything it returned". |
| D34 | The top run's header stays fixed above the pane's scrolling area (stated by Fitz on 2026-11-06). gpui-kit has no sticky positioning, so a later run's header scrolls with its run. Opening a finished run's Agents puts its rows directly under the header, above the result card, so they show at once (Fitz preferred this, as relayed: inferred) | stated in part, inferred |
| D35 | The swarm pane's header icon is "Spark grid" in full colour, `ui/companion/mods/swarm/icon.svg` (stated by Fitz on 2026-11-06; the blues, from his tornado picture, are the coordinator's reading). A pane's header is drawn by the layout's header mod, and a mod pane has no `program` (measured in 0.1.13: `panes()` gives none, `programs.json` has no effect, `mod.json` has no icon field), so only that header mod can draw it. Fitz's layout uses `nexus-pane`, owned by Bahamut, so the icon needs a one-line change there; until then the header shows no icon | stated, details measured |
| D36 | A tool that hangs restarts the agent: `toolStallMs`, `SWARM_TOOL_STALL_MS`, 0 for off, same restart path and budget as a stall. Stated by Fitz, 2026-11-07, overriding "recovery mirrors Claude Code" (D8) for this one gap only. The default of 30 minutes: stated by Fitz on 2026-11-07 ("leave it at 30 min"). Inferred: what counts as progress (work by the processes under the agent and rows of real work, not the screen, and not a Codex agent asking again about a command). The reasons and measurements are in `docs/RECOVERY.md` | stated, details inferred |
| D37 | The run lock appears whole: written to a temporary file and linked into place, so no engine ever sees an empty one. A dead engine's lock is replaced by rename, only by the holder of a claim named after that exact file (inode and modified time), so two engines cannot both take over. A claim is itself a lock. Needs a filesystem with hard links, which `~/.local/state` has here. The linking was suggested in the review; the claim is inferred | inferred |
| D38 | Codex leads. Measured with real Codex 0.166 leads on 2026-11-07. Codex runs a pane's commands under its shared app-server daemon, so they get the daemon's environment, not the pane's: no `HC_TERMINAL_ID` after the daemon's own update restart (the real daemon), or the id of whichever pane started it (a wrong lead: the end message went to that pane). The daemon can be a child of that pane, so ancestors above it do not count. Nothing records which pane shows which thread, so with `CODEX_THREAD_ID` set the lead is the one Codex pane in mid-turn showing the most of the thread's latest prompt and this `swarm` command (`hc read`); a tie or no match means no lead, and the lead is told. Inside the sandbox `connect()` to any unix socket gives EPERM, `~/.local/state` is read-only and the pid namespace is its own, so `swarm run` cannot start an engine from there at all. A file another process picks up would get round the sandbox, so it was not built. `run`, `resume`, `summary`, `stop`, `skip` and `retry` say so at once and change nothing; the skill has a Codex lead escalate them from the first try. `run.json` keeps `pidNamespace`, so `swarm status` from inside the sandbox does not call a live engine killed. For no escalation at all, a Codex rules file (`prefix_rule(pattern=["swarm", "run"], decision="allow")`, measured in a scratch `CODEX_HOME`) is the one working setting found; `network_access = true` opens the socket but not the run folders | fix asked for by Fitz; the method is inferred |
| D39 | A Codex agent runs none of the MCP servers its working folder brings, with no prompt (stated by Fitz on 2026-11-07: a trusted folder's `.codex/config.toml` can define `[mcp_servers]`, and they run outside Codex's sandbox, so a cloned repository could start its own programs). The person's own servers, from `~/.codex/config.toml` and their plugins, stay on; readOnly agents still switch off every server (D23). How (inferred): before each start swarm runs that account's `codex mcp list --json` twice, in the agent's folder trusted as the agent will be, and from `/`, where no folder's config applies; every enabled server in the first that is missing from the second, or listed there with a different transport (a folder that redefines or re-enables one of the person's servers), is switched off by name with the same stand-in entry as D23. The folder is listed at every start, since agents can change its files during a run; the `/` listing once per account and run. Measured with real Terra low agents (Codex 0.166.0) in a scratch repository whose server writes a marker file: it started before this change and not after, and the person's `rea`, `cua_repl` and `node_repl` still started; a repository that also states `enabled = true` did not turn it back on, since `-c` outranks every config file, and a server under a `profile` the repository selects was neither listed nor started. Codex lists a server's `env` in a different key order on each call, so keys are sorted before comparing. Inferred: each listing has the limit of any list swarm reads (`recovery.listLimitMs`, 30 s) and is killed past it, which fails the start, so it is retried; a skip, retry or stop kills the agent's own listing at once, with none of the budget, and the shared `/` listing goes with a stop. Inferred: a person's server that the folder redefines is switched off, not restored, since its original entry cannot be rebuilt from the listing | stated, details inferred |
| D40 | Codex rows show the OpenAI mark, not Herdr's Codex icon (stated by Fitz on 2026-11-07). It is `ui/companion/mods/swarm/openai.svg`, the Simple Icons mark (npm `simple-icons`, `icons/openai.svg`, CC0-1.0) from 15.22.0, the last release that has it: 16.0.0 removed it (simple-icons#13944: "assuming no permissions are sought/obtained"; the issue it closes, #12739, asks to update it to OpenAI's new brand), so it may be OpenAI's older mark. Drawn with `svg()` in the model text's colour, 13 px like the Claude icon, which stays as it was. Taking it from 15.22.0 is inferred | stated, version inferred |
| D41 | The swarm pane resizes itself as little as it can (fix approved by Fitz on 2026-11-07). Cause, measured: one terminal shown in two windows of different widths takes the size of whichever window last laid out, so every `layout.resize` the pane made could flip that terminal's size and scramble its text (16 flips in 30 s after a run started). Stated: it grows only when its content needs more room; it never shrinks while a run it shows is live; once every run has ended it shrinks at most once; at most one `layout.resize` per about 1.5 s, to the latest height (mods have `cx.timer.after`, used for this). Inferred: the pane's first ask sets its opening size in either direction, after the pane has reported its own height and every run has been read, because a new split starts at half the tab (measured: swarm-bar's `OPEN_PX` resize finds no pane yet) and only that ask brings it down; the one shrink after the end waits 1.5 s so the result card is in; MAX_PX (460) stays. Measured in an isolated window with a fake two-phase run (agents ending one by one, two with errors that clear): 10 resizes in 60 s before, 3 after (open, one grow, one shrink at the end), and none for an existing pane when the mod reloads (2 before) | stated, details inferred |
| D42 | A run's header row folds and unfolds it, and the pane's text is the terminals' size (asked for by Fitz on 2026-11-09). Stated: a click anywhere on a run's header row (name · status · duration · started by · N done) shows or hides what is under it: for the newest run its done line, prose and View result (and its agents when shown); for an older run where it left off, as the Open button showed it (its phases and agents, then its card). The Open ▸ / Fold ▾ button is removed; Agents ▸/▾, Diagnostics (was Notice), Stop, Resume and Dismiss stay, and a click on them does not toggle the row (each stops the click). The row has a pointer cursor and the phase rows' hover background. Defaults unchanged: the newest run open, older finished runs folded. Stated (2026-11-09, his screenshot `docs/references/assets/panel-open-all-agents.png`): a run opened by a click on its header row shows all of its phases and agent rows expanded, its agent list too if Agents was closed; a click on a phase row still folds that phase; while a run is live, settled phases may keep folding by themselves (they do: only a finished run's opening expands them). Stated: the launch notice's button is labelled Diagnostics, and Hide Diagnostics while open (his capitalisation; only the label changed: the element id and the `notice` command keep their names). Stated: the panel's text matches the terminals' font size. Measured in an isolated window (herdr-app 0.1.14): `settings().font_size` is the terminals' size in px at zoom 1 (12 from Fitz's settings.json; a layout's own `font_size` wins; Herdr's default is 14) and `settings().zoom` is separate; zoom scales terminal text and a mod's `text_size` alike (7.17 px per character for both at zoom 1, 8.97 at zoom 1.25, 8.97 with `font_size` 15), so the panel takes `font_size` with no zoom factor. In Fitz's screenshot the prose, status and duration were already the terminal's size (767 px for the same 107 characters, glyphs 12 px tall); the run name was 13 px bold and is now the terminals' size, still bold. Inferred: the panel's other sizes keep their ratio to the 12 px it was drawn for (button and "needs you" labels 11.5/12, the terminal id 11/12, the row heights 21, 19, 20 and 22 and the 32 px header row); column widths and icons stay fixed; 12 px when `font_size` is absent; a live run's row folds it too; a run's diagnostics show even while the run is folded; Agents ▸ opening a folded run does not expand its phases (only the row does); Agents ▸ and the `view` command open a folded run. Folding changes the content height, and the pane resizes by D41's rules unchanged | stated, sizes measured, details inferred |
| D43 | Re-run (asked for by Fitz on 2026-11-09, his screenshots `docs/references/assets/panel-rerun-place.png` and `panel-rerun-example.png`). Stated: a **Re-run** button immediately to the left of Dismiss on a run's header row "resends the entire swarm skill + invocation again", so he can repeat a run, such as a bug-fixing loop, as often as he likes. So it types the original invocation into the run's lead terminal and submits it: `/swarm <request>` to a Claude Code lead, `$swarm <request>` to a Codex lead; the lead writes and runs a fresh workflow and follows it up as it did the first time, and the old script is not run again. Inferred (the coordinator's brief and this build): a CLI verb `swarm rerun <id>` does it, run by the panel on the run's machine; the panel shows the button only for a finished, failed or stopped run (`completed`, `failed`, `killed`) with a recorded `request` and `lead`, not while a Stop or Resume is in flight, and a refusal shows as Stop's and Resume's do (an error notification with stderr's first line); the click does not toggle the row; the `rerun` key command does the same; the CLI itself does not refuse a live run (no gate was asked for). It refuses, typing nothing, when the run has no `request` or `lead`, the lead terminal is gone or finished, `notTypable` says the terminal may be a shell (D18, the same check as the end message), the lead is `blocked`, or the program in it is neither Claude Code nor Codex. The vendor comes from the lead terminal's foreground program and its children, never from swarm's own ancestors and not from the launch's `leadModel`, since the pane can be running something else by now: per process, the vendor's own record (`~/.claude/sessions/<pid>.json` as D19 reads it, or an open Codex rollout), then its name (`/proc/<pid>/comm` or argv[0] being `claude` or `codex`, measured on this machine's real processes: both run under those names), which covers a Claude Code whose home is not the configured one. Delivery: measured with hc 0.1.19, `hc send` pastes the whole text in one bracketed paste (`ESC[200~…ESC[201~`) when the program has turned bracketed paste on, then presses Enter once, so a request of several lines is one submitted message. Measured on 2026-11-09 with the real CLIs (through agent-accounts with the default accounts, Claude Code 2.1.318 Haiku low, Codex 0.166.0 GPT-6.1 Terra low, in an isolated core; transcripts and rollouts in `~/.local/share/agent-work/swarm-rerun/realcli/`): Codex treats a pasted `$swarm <request>` as the skill, short or long (10 lines, 1,566 characters: its UserMessage carries a `swarm` skill item and the skill text follows). Claude Code takes a short pasted `/swarm <request>` as the command, but folds the long one into `<pasted_content>` and submits it as plain text, so the skill does not load. So for Claude Code `swarm rerun` types `/swarm ` as keys (`hc keys`: `/`, the letters, `space`) and pastes only the request, which then arrives whole as the command's arguments, short and long (measured). Codex keeps the single paste: `hc keys` has no key for `$`. Esc or any other key is never sent first; a lead that hc shows `blocked` is refused before any key, since `hc keys`, unlike `hc send`, would type into its dialog. Once `/swarm ` is typed it sits in the input box, where it would start the skill with the person's next message, so its request always follows: a lead that turns blocked before the paste is waited out as for the end message (`hc wait`, then the send again, with the shell check before each try), and only a lead that can take no text at all (gone, back at a shell) ends it, with an error that says `/swarm ` is left in its input box (inferred fix, review item M). Left as it is: swarm cannot see the input box, so a draft the person left there comes before `/swarm ` and turns the command into plain text, and `hc keys` does not wait for a person to pause as `hc send` does; clearing the box would take keys sent first, which G45 rules out. Measured: hc wraps a send in `<hc from="tN">…</hc>` when `HC_TERMINAL_ID` names another terminal whose program reports status (an agent), which would hide the leading `/swarm`, so `swarm rerun` sends with `HC_TERMINAL_ID` unset. Like `run`, `resume` and `stop`, it says at once that it cannot work inside Codex's sandbox (D38) | stated, mechanism inferred |
| D44 | A run's name in its header row is drawn in Claude Code's "auto mode on" yellow, `#FFC107`, not bold (bold removed at Fitz's request on 2026-11-09; asked for by Fitz on 2026-11-09, his screenshot `docs/references/assets/panel-name-color.png`, where the sampled text is rgb(251,190,7)). The colour is Claude Code's dark-theme `warning`, `rgb(255,193,7)`, found in the Claude Code 2.1.318 binary (`warning:"rgb(255,193,7)"`); it is `AUTO_MODE_YELLOW` in the mod. Only the name changes: the status word, the dim details and the buttons keep their colours. Inferred: the same yellow on a light theme, since he gave one colour | stated, light theme inferred |
| D45 | A run's header says where its lead is as "<space> > <tab>" instead of the lead's terminal id (asked for by Fitz on 2026-11-09: "started by t17" is useless; "started by swarm > some-fix"). The tab shows only when the space has more than one (stated). An unnamed tab reads "tab N", and a lead no pane on this screen shows keeps its terminal id (inferred). | stated in part, inferred |
| D46 | Push notifications through ntfy (asked for by Fitz on 2026-11-09: "whenever a workflow is started, a section … get completed, and the workflow ends … the swarm cli sends a ntfy.sh request to me with the details (very concise)", and for the end, "the result message that we worked on", which is the lead's panel summary from `swarm summary`). His topic is `https://ntfy.sh/fitz007-swarm-notifications` (stated). Inferred, the rest. **Where**: not built in; `"ntfy": {"url": …}` in `~/.config/swarm/config.json`, overridden by `SWARM_NTFY` (empty is off), absent is off; settled at `swarm run` and `swarm resume` into `run.json` `ntfy`, since the engine does not get the launcher's environment, and `swarm summary` uses that. **What**: one POST per push with ntfy's `Title`, `Tags` and `Priority` headers and a plain-text body cut to 400 characters with "…". The title's symbol is an emoji tag, which ntfy puts before the title, instead of a character in it (a character as well would show twice): `arrow_forward` ▶️ start, `heavy_check_mark` ✔️ phase, `white_check_mark` ✅ completed, `x` ❌ failed (priority `high`), `stop_button` ⏹️ stopped. A title with anything outside printable ASCII (the ` · ` separator included) is sent RFC 2047 encoded (`=?UTF-8?B?…?=`), which ntfy reads, since a header value is bytes. Start: title the run name; body `started by <lead terminal> in <cwd folder> · 3 phases: Read, Combine, Fix` (`outside Herdr` with no lead, `no phases`, `resumed` on a resume). The panel's `space > tab` (D45) comes from herdr-app, which the engine cannot read, so the lead's terminal id stays, and the project folder is added so the push says where. Phase: title `<name> · <phase>`; body `4/5 done · 12m`, plus `· 1 failed` when any. End: title `<name> completed · 53m · 9 agents` (`failed`, `stopped`); body the lead's summary, else the script's `report()`, else the error's first line, else the distinct failures, else a text result's first line, else the end message's own summary line. **A phase is finished** when the engine has marked it done, which happens when the script calls `phase()` with another title and is what the panel shows as ✓, and every agent in it has settled (the panel's `SETTLED_ROW`: returned, done, cached, skipped, failed, stopped). Waiting for its agents keeps `N/M` final when `pipeline()` leaves agents of an earlier phase working. A phase still open when the run ends gets no push of its own; the end push covers it. Each phase is recorded in the run folder's `ntfy.jsonl` before it is sent and is never sent twice for a run, across resumes too. **The end push** is sent once per launch. Each launch gets a random `launch` id in `run.json`, and the push is claimed by creating `ntfy-end.<launch>` with O_EXCL. Whoever creates it sends, and its content records who sent it and any error. With a lead that got the end message, the first `swarm summary` sends it with the summary. The engine's watcher (`src/notify.mjs`), which already runs however the engine ended, waits for that up to `recovery.summaryWaitMs` (10 minutes) after the engine is gone. It sends at once if it sees a summary, or at the limit with the run's own words. With no lead, `notify` false, or an end message not delivered, it sends at once. The wait is in the watcher, after it removes the engine's terminal record, so the engine terminal does not stay open for 10 minutes and a SIGTERM or crash still gets its push. A later summary finds the claim and sends nothing. A resume (end.txt removed, `run.json` taken over) stops an old launch's wait without sending, and the resumed launch sends its own start and end. **Never harms a run**: `fetch` with `AbortSignal.timeout(5000)`, never thrown, never retried; start and phase pushes go one after another (so they arrive in order) on a chain the script never waits on, and the engine waits for it only after its outcome is written and its lock let go, before it exits. The first failure of a launch is logged as `flagged: ntfy …`; every failure is in `ntfy.jsonl`, and the end push's in its claim. Tests point `SWARM_NTFY` at a stub server (`ntfyStub` in `test/harness.mjs`), and `npm test` unsets `SWARM_NTFY` | stated in part, inferred |
| D47 | The engine terminal shows the panel's Spark grid icon (D35) in agent lists (asked for by Fitz on 2026-11-09: the sidebar showed a robot for it). The engine reports `app=swarm` over OSC 7501, and the app takes an agent's icon from `programs.json` by that name, so the Companion installer adds `programs.swarm` = `{name: "swarm", icon: "mods/swarm/icon.svg", tint: false}` (a picture, since the icon has three blues). Inferred: only that entry is written, a person's own `swarm` entry wins, a linked or Bahamut `programs.json` is left with a note instead of refusing the whole install, and uninstall removes the entry only while it is unchanged | stated, details inferred |
| D48 | An agent row's effort shows as smaller bars (10 px tall, 2.5 px wide; 15 px looked too big) followed by its short word (min, low, med, high, xhigh, max, ultra), and the account column shows agent-accounts' full id, `claude:fitimb@gmail.com`, in place of its short login; a move line names full ids too. The OpenAI mark is drawn in the theme's foreground (white on dark), not the model's grey (all asked for by Fitz on 2026-11-09). Inferred: the word is in the muted text colour, the account column is 230 px and truncates, and a light theme draws the mark in its dark foreground | stated, details inferred |
| D49 | Beside its vendor's icon a model shows without the vendor's name (asked for by Fitz on 2026-11-09: "no point in writing claude-opus if the claude icon is right there", and the same for gpt). Inferred: as its name and version, `claude-opus-5-5` as "opus 5.5" and `gpt-6.1-sol` as "sol 6.1"; an id of any other shape (`haiku`, `gpt-5.5`) stays as given, a custom runner keeps its name, hovering shows the full id, and the column is 130 px | stated, details inferred |
| D50 | An agent can name its own accounts with `accounts: [...]`, primary first; it starts and moves only within them, and other agents keep the run's per-provider plan (asked for by Fitz on 2026-11-09, after a run needed Sol builders on two Codex accounts and a Terra checker on a third). Inferred: limits stay marked per account across both kinds of plan, the ids are checked like `--accounts` ones, a custom runner or a run without agent-accounts rejects the call, and the list is not part of the cache key | stated, details inferred |
| D51 | **Helpers.** An agent may hand basic reading and searching to cheaper helpers, so a top model (Fable 5.2, Astra) does not spend its tokens on it (asked for by Fitz on 2026-11-09). Stated: opt-in per agent and off by default; a helper is a normal swarm agent in its own hc terminal started by the engine, never a Claude-native (Agent tool) or Codex-native subagent ("any subagents should still use herdr-app"); helpers show in the panel under the agent that started them, as collapsible child rows; the helper model is fixed, Claude Sonnet (`claude-sonnet-5-5`, runner claude) for Claude and Codex askers alike, and medium effort is only the default: the asker picks the effort by judgement; no more than 2 levels for now (the script's agents, then their helpers), with the depth on each row and checked by the engine from the asking agent's identity, as "max depth 2" in one place (`MAX_DEPTH`), not a rule about helpers. Inferred (by the supervising agent, then in building): the option is `helpers: true` (4 at once), a number (that cap) or `{max, effort}`, checked at the call and not in the cache key; effort is `swarm helper --effort E` (Claude's `low` to `max`, anything else refused before a helper starts), else the script's `helpers.effort`, else `medium`, and the brief says in a line that medium suits plain lookups and to ask for more when the helper must reason about what it reads; the effort shows on the helper's row like any other; the agent asks with `swarm helper` (question on stdin, answer on stdout, nonzero exit with the reason), which writes `helper-<id>.json` in the agent's own folder and waits for `helper-<id>.answer.json` there, the same file handoff as `swarm return`, so it works in Codex's sandbox and a read-only Claude's, and Claude agents with helpers get it in `--allowedTools`; `<id>` is the question and effort hashed, so asking again after a shell's time limit picks up the same helper; helpers are `readOnly`, in the asker's working folder, on the run's Claude plan, count toward concurrency and the 1000 agents, journal under a key chained from the asker's key (so a resume that re-runs the same asker reuses what they delivered), and get stall and tool-stall recovery and account moves; a helper's row is `<label>/helper-<n>` with `parent` and `depth`; they queue ahead of the script's agents, and with every slot taken one helper per asker runs in the asker's slot, since it waits (otherwise a run whose slots are all held by askers would never start their helpers); an asker's stall and tool-stall timers do not run while any helper of its is unsettled; skipping a helper makes its asker's command fail saying so, and an asker that ends for any reason (done, skipped, failed) ends its unsettled helpers; a helper's failure goes to its asker and not to the script's `failures()`; a refused request (no helpers given, depth, the 1000 cap, a bad effort, a read-only Claude cwd that holds the run folder) is answered at once, before anything starts, and never touches finished results; Codex agents run with `--disable multi_agent --disable multi_agent_v2` (0.167: `multi_agent` stable and on by default, `multi_agent_v2` stable and off, a person's config can turn it on; both flags measured to win over config). Taken from Claude Code (reports in `~/.local/share/agent-work/herdr-dynamic-workflows-rea/reports/`): a spawn depth on each record (its `spawnDepth`, 1 for a workflow agent), a cap enforced centrally, and a spawn that fails fast with a clear reason. Kept swarm's way, where it does better: helpers are visible rows with stall recovery and account moves, where Claude's nested agents are invisible in-process subagents; depth is judged by which agent's folder a request came from, where Claude reads `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` and a worker can set an env var; the helper model is pinned by the engine, where Claude lets the caller's `model` or env choose. Not adopted: Claude's default depth of 3 (Fitz set 2); its env and flag override of the cap (the agent could set it); its model precedence chain (one pinned model); its shared cap-free route through forked skills (a nested run outside the semaphore and the 1000 cap). Flagged, not changed: Claude Code's forked-skill route (a `context: fork` skill) may still start an in-process subagent in a Claude agent although `Agent` is disallowed; the report read it for workflow agents and did not exercise it, and closing it means `--disallowedTools Skill`, which takes every skill away. Fitz decided on 2026-11-09 not to close it: agents keep their skills. **Tokens and time** (asked for by Fitz on 2026-11-09: "the way Claude Code's own workflow view does": the run's header with total tokens and the whole workflow's time, each agent row, helpers included, with its own tokens and time; and "keep our nice clean formatting style"). Inferred: a row's `tokens` is Claude Code's own definition (its `Y8r` over each response's usage, assigned not added, then added up across attempts: agent-runner.verified.md section 12), the latest response's whole input, cache written and read included, plus its output. That is about the conversation's size, not what it spent. swarm can read it from both vendors, Claude's `message.usage` and Codex's `last_token_usage.total_tokens` (whose `input_tokens` already holds the cached part), so one definition holds for mixed fleets and matches the number a person sees in Claude Code. A continued conversation (an exit, a move) counts as one; a new one adds its count to the last. A row's time runs from `firstStartedAt`, its first start in this launch, to `endedAt` or now, so a restart does not reset it; a cached row has none. The run's `tokens` in `state.json`, `usage.tokens` in `result.json` and `tokens=` in `<swarm:end>`'s `<usage>` add up every row, helpers and cached rows included, and are null or left out until one is known. The panel shows them in its own style: dim text in two fixed columns after the account (and tier) columns, `154k`, `8.4k`, `36.12M` and its existing `12m 03s` time (stated by Fitz on 2026-11-10: millions always with two decimals, 100k to 999k with none, and hours with seconds, `17h 03m 47s`; zero-padded minutes inferred), and the total after the run's time in its header; an asker's row counts only its own tokens | stated in part, inferred |
| D52 | A Claude agent runs none of the MCP servers its working folder brings, and is never asked about them. Reported by the lead of run wf_bc26971308cf at Fitz's request on 2026-11-09: agent 9 (`build:agent-api`), in a new worktree of hosted-agent-api whose `.mcp.json` defines `laravel-boost`, sat at Claude Code's "New MCP server found in this project" dialog in state `starting` until its 30-minute stall restart, and attempt 2 opened on the same dialog. The policy is inferred from D39 (stated by Fitz for Codex): the folder's own servers never run and never ask; the person's own (`~/.claude.json` user and local scope, plugins, claude.ai connectors) stay on; readOnly keeps `--strict-mcp-config` (D23). How (inferred, then measured): before each start swarm reads `.mcp.json` in the agent's folder and in every folder above it, and passes the names as `--settings '{"disabledMcpjsonServers":[...]}'`; a file that is not JSON is skipped. Measured with real Haiku low agents, Claude Code 2.1.321, on an isolated core, in scratch git repositories whose servers write a marker file when they start, with a scratch `CLAUDE_CONFIG_DIR` so `~/.claude.json` was never written: without the change the dialog appeared, in the folder, from a subfolder of the repository, and for a `.mcp.json` one folder above the repository's root; `disabledMcpjsonServers` gave no dialog and no marker, while the user-scope server, a `--plugin-dir` plugin's server and the claude.ai connectors still started and answered; `enableAllProjectMcpServers: false` still showed the dialog; `--strict-mcp-config` with the user's servers in `--mcp-config` gave no dialog but dropped the plugin's server and the connectors. Before the change a folder whose `.claude/settings.json` sets `enableAllProjectMcpServers: true` started its servers with no dialog at all; after it, neither that, nor the same in `.claude/settings.local.json` and in user settings, nor an earlier approval in the global state's project entry (Claude Code itself moved that into the repository's `.claude/settings.local.json`) started them. Claude Code ignores a broken `.mcp.json` with no dialog. Checked end to end with `swarm run`: a normal and a readOnly agent in such a repository both returned, no folder server started, and the normal one called the user-scope server. Not changed: an agent stuck at a startup screen still shows as `starting` until its stall window, since Claude Code reports no status over OSC 7501 at its startup dialogs (hc showed `status: null`, `reported: false`, turn 0, at both the MCP and the trust dialog). This corrects D28 and AUTHORING.md: Claude Code does ask whether to trust a folder that neither it nor a folder above it was trusted in (measured under `/tmp` and `~/.local/share` with a scratch state); swarm agents have not met it because the home folder is trusted in `~/.claude.json` and agent-accounts trusts each agent's folder | inferred from D39, measured |
| D53 | **Helpers, after review** (fixes to D51 from a review of it, 2026-11-09; the fixes were set by the supervising workflow, not stated by Fitz). Inferred: a stored helper result is reused only under call()'s own test for its asker: the asker's lane was not diverged at its call (recorded on its record then, as `laneAtCall`) and the result is newer than that lane's `perturbedAt`; otherwise the helper runs again, so an asker re-run because an earlier agent failed, changed or was replaced never gets answers read before that change, while one cut off with nothing changed upstream still reuses them, and within one launch the same question still gets the same answer. A helper's key has `helper: true` in its canonical options, so it never equals the key of the script call that follows the asker in its lane, and takes the asker's own `cwd` option, not the folder it spawned in, since a worktree's path holds the asker's index. One question asked with the default effort named and not named is one helper: requests are looked up by request id and then by helper key. A request is checked before anything in it is used (a string `prompt`, an `effort` that is absent, null or a string), and whatever an `#askHelper` call throws in the folder watcher is logged and refuses that request, never the run. A request whose `attempt` is not the asker's current one (a terminal kept by `--keep-agents`, after a resume gave its index to another agent) is logged as passed over and not answered. The script's `agent()` calls and the helpers are counted apart: 1000 calls (`MAX_CALLS`) count only depth-1 rows, helpers have their own run-wide 1000 (`MAX_HELPERS`), refused per request naming that cap; both sit in the config's `limits`, which tests shrink. `helpers` rejects at the call when `runners.claude` is not of kind claude (a custom runner would run neither Sonnet nor read-only) and, unless the agent has `isolation: 'worktree'`, when its working folder holds the run folder; both are also refused per request. A helper's `starting` row names its asker (`parentKey`), its effort and its question's preview; an asker served from the journal brings back, as cached rows under it, the helpers under its key whose latest row is a result, with their stored tokens, model and effort, and they count toward the helper cap | inferred |
| D54 | **Helpers around a waiting asker**, from the review of D51 on 2026-11-09 (the fixes were set by the review, not by Fitz; inferred). A helper never waits for a usage reset: with no Claude account left it fails at once, its reason naming the earliest reset (read without counting as one of the run's waits), so its asker, perhaps a Codex agent with no limit of its own, does that part itself instead of re-running `swarm helper` for up to 24 h; a blocked helper still waits for a person. An asker's stall and tool-stall pause is tied to an active wait: `swarm helper` touches `helper-<id>.wait` in the asker's own folder every second while it waits (a name the request pattern does not match), and the pause holds only while an unsettled helper's mark is under 30 s old (`recovery.helperWaitMs`), so an asker whose command was cut off and which then hung is restarted while its helper runs on. `swarm retry` on an asker (any restart for `user-retry`) skips its unsettled helpers and forgets every answer that is not `done`: their entries, `helper-<id>.json`, `.answer.json` and `.wait` go, and a skipped helper's late answer is not written, so the new conversation has its whole cap, its own slot and running timers, and can ask again; done answers stay. This reverses D51's choice to leave helpers alone on a retry. A helper running in its asker's slot moves onto the first slot that frees, before anything queued starts, so live agents exceed `--concurrency` by at most one helper per asker and only while every slot is held; lending itself stays, since without it a run whose slots are all held by askers never starts their helpers. An asker whose end is decided (skip, return, failure; not `closing`, which a restart also sets) starts none of its queued helpers; its end skips them. A retry, a skip and a stop read the transcript once more before the terminal goes, so a response written since the last poll counts in the row's tokens. Helpers have their own cap, apart from the 1000 calls (D53) | inferred, from review |
| D55 | **A run's tokens and time cover the whole run, every launch of it** (refines D51's tokens and time). Before this, the header put this launch's time beside a total that held cached rows from earlier launches, while dropping what earlier launches spent on agents that ran again (failed, stopped, cut off) and a result harvested after a crash had no count: a fully cached resume read `3s · 1.2M`. Inferred (recommended by the review of D51; not stated by Fitz, who may prefer per-launch figures: then cached rows leave the total and the header says it is this launch's): the engine journals an agent's count as a `tokens` row (`key`, `index`, `attempt`, `tokens`, the row's own running total) when it changes, at most once a minute per agent, at once when the agent fails or is skipped without a result row, and for every open agent when the engine stops; a `result` row carries its count as before; `fold` ignores the new row. A launch takes, per key, the last count a `result` or `tokens` row recorded, and an agent with that key that runs again starts from it, as a new conversation adds to the last within a launch; a cached row shows its result's count; a harvested result takes the last `tokens` row of its index and attempt. The run's time is the sum of earlier launches' spans, each from its `launched` or `resumed` row to the last row it journaled (an `ended` row is written with the outcome, so a finished launch's span ends there; a killed one's ends at its last row), plus this launch's: `state.json` has it as `priorMs`, `usage.duration_ms` and the end message use it, and so do the panel's header and status line. A row's own time stays this launch's (D51). An agent key that no later launch calls again leaves the total. Also from that review: the outcome counts (`done`, `failed`, `skipped`, `stopped`, `cached` in `counts`, `usage` and `<usage>`) are the script's agents only, since a helper ended with its asker is not a skip of the run's and its failure is its asker's; `usage.helpers` says how many helpers there were, `agents` and the `Models:` line still count them, `queued`, `running`, `blocked` and `limit` count every row (a blocked helper still needs a person), and a phase push counts a phase's rows without a parent, as the panel does. A Codex agent that returns before its rollout is found waits for that lookup (within the control limit) before the final read, so its count is journaled; a lost engine's end message carries the tokens `state.json` had | inferred |
| D56 | **Permission prompts: the lead answers them.** Reported by the portal-v2 lead at Fitz's request on 2026-11-09: in run wf_af87c6cf85cc two readOnly Claude agents (Fable 5.2, Opus 5.5) sat for about 2 minutes at Claude Code's own "Dangerous rm operation ..." prompt, which asks whatever the mode, until Claude Code's "will automatically block this request in ~1:55, to avoid holding up an unattended session" refused it; the lead got an attention message it could not act on. A first brief asked for swarm to decline such prompts itself; Fitz overruled it (stated): "No bro I don't want that. I want the agents to be able to finish their work and for the spawning agent (you that invoked swarm) to be able to intervene if you see it's not a problem!!", then "It should be 5 minutes in case you don't intervene for some reason. I never said remove it entirely. The rest is fine." The design relayed with those words, built as given: `swarm approve <run> <index>` and `swarm deny <run> <index> [reason]`, acting only on a prompt swarm recognises and refusing otherwise with a clear message; the attention message and `swarm status` show the command and the vendor's reason and name both commands; `recovery.permissionWaitMs`, default 300000. Inferred by the lead and kept: at the end of that wait swarm refuses, never approves, tells the agent to do the job without the command and carry on, logs a `flagged:` line, and the lead gets a plain notice ("<label>: no answer in 5 min, refused <command>; it carried on.", `state="permission-ended"`). Inferred in building: a prompt is recognised only with status `blocked`, kind `permission`, on a Claude or Codex runner, and a screen of that vendor's exact shape (`src/permissions.mjs`); the screen is read up to 5 times 300 ms apart, since it can trail the status; anything else gets the old message, from what the row said when it turned blocked; before any key the screen is read again and must show the same question and command; after the keys the agent must leave `blocked` within 10 s; each failure is reported to the command with nothing more pressed; the CLI writes the control line and waits up to 30 s for the engine's reply in the run folder's `answers/`; the lead's words reach the agent as "Refused by the person running this workflow: <reason>. Do the task another way, without this command, and carry on.", sent with `HC_TERMINAL_ID` unset so hc does not wrap them in `<hc from=...>` (as in D43), which Claude Code would take as part of the reason; a prompt that ends without swarm is closed on the row (`lastPermission`: "Claude Code refused it by itself after 2 min with no answer" when its own deadline had come, else "it was answered in its terminal"), with a plain notice, so a late answer fails saying what happened; a restart, move or end closes it too; Codex leads run both commands escalated, as `skip`; the brief tells every agent to guard a variable in a path (`"${DIR:?}"/*`) and not to remove by a variable glob, which only lowers the odds. **Measured** (2026-11-09, hc 0.1.19, an isolated core, Claude Code 2.1.321 Haiku 5.5 low in auto mode with a scratch `CLAUDE_CONFIG_DIR`, Codex 0.167.0 GPT-6.1 Terra low through the normal `codex` launcher; scripts, screens and results in `~/.local/share/agent-work/swarm-permission-prompts/`): `OUT="$PWD/probe-out" && mkdir -p "$OUT" && rm -f "$OUT"/*` stopped a normal and a readOnly agent at the prompt within 2 s, reporting `blocked`, kind `permission`, msg `approve Bash: <command>` (the run above showed only "permission prompt", so the command is read from the screen as well); left alone, both were refused at 120 s and carried on. Keys: `1` approves and the agent carries on; `2` and Esc end its turn ("Interrupted · What should Claude do instead?"); Down then Tab on No opens "No, and tell Claude what to do differently", and text pasted there with `hc send --force` reached the agent, which carried on in the same turn and delivered; once the dialog is touched its countdown line goes. Codex with Fitz's config (`on-request`, `approvals_reviewer = "auto_review"`): two escalations (a write under `~/.cache`, an inert `rm -rf "$UNSET"/x`) went to Codex's own reviewer (`codex-auto-review`, `turn_trigger: guardian_review`), were approved, and no prompt reached a person; a reviewer's refusal was not reproduced (the agent did not ask; a probe aimed at `~/.ssh` was rightly refused by this session's classifier); readOnly Codex agents run `--ask-for-approval never`. So a Codex agent stops only when approvals go to a person, as `approvals_reviewer = "user"` (which a trusted folder's own `.codex/config.toml` can set, D28) does; with that set for the session (`-c`), Codex showed "Would you like to run the following command?", reported `blocked`, kind `permission`; `y` approved and it carried on; `3` ("No, and tell Codex what to do differently") ended its turn, and a message sent next carried it on to deliver. End to end with `swarm run` and real agents, swarm acting as the lead's tools: Claude approve, deny with a reason (readOnly) and swarm's own refusal at a 60 s wait all ended with the agent delivering, a second answer failing with what had happened, and `swarm status` showing each command and reason; Codex approve and deny with a reason the same. **Claude Code's own 2-minute refusal cannot be turned off or pushed past 5 minutes** (found in the 2.1.321 bundle): its settings are the GrowthBook flag `tengu_splendid_horizon`, default `{enabled: true, showDialog: true, denyOnHostCard: true, timeoutMs: 120000, maxDialogTimeouts: 3}`, `timeoutMs` taken only from a served value between 5 s and 1 h; this build's local flag overrides return nothing, and the flag is not in `~/.claude.json`'s cached features, so the default applies. It applies in auto mode (and bypass mode) only. After 3 unanswered prompts in a session Claude Code refuses later ones without asking (read in the code, not measured). The one switch, `CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT=1`, sets `enabled` false, which in auto mode removes the prompt altogether: measured, the command ran with no prompt (the code hands it to the auto-mode classifier). That is not a longer wait but the classifier approving what Claude Code made a person's decision, so it is not used; it is for Fitz to choose. So for Claude Code the lead's window is Claude's own (the message gives its time), and swarm's 5 minutes decides only prompts Claude Code does not refuse itself, such as Codex's. Not handled, flagged: auto mode's denial-limit fallback has its own 2-minute timer (`CLAUDE_CODE_TICKLISH_WHISPER_TIMEOUT_MS`, default 120000), not measured; whether its screen matches is unknown, and if it does not, it gets the old message | stated in part, inferred, measured |
| D57 | **A launch that ends early says why, and says it could not start.** Seen in run wf_a2696d1c3b43 (2026-11-09): a readOnly Codex agent's launch exited 1 on both of its accounts before it did anything, because agent-accounts had added an `--add-dir` that Codex refused (fixed there since). swarm moved on as documented, but its reason began mid-word (`orktrees/r4-wave0) because ...`: the last 200 characters of the screen's last three lines), carried hc's own `[hc] incomplete: older output may be missing`, and ended `no account left and no known reset`, as if the accounts were used up. Inferred by the supervising agent, kept in building: the reason is whole lines, from the last line naming an error (`Error` as a word, or `error:`) to the end, else the last three non-empty lines less any at the front that do not fit, joined by spaces and cut at the end to 200 characters with `…`; lines starting `[hc] ` are hc's own notes and are dropped. When every account in the plan that can start was left in this attempt because its launch ended early, the agent fails with `could not start on any account (<a>, <b>): exited <code>: <reason>`. Inferred in building: it fails at once, without waiting for a reset, since none mends a broken launch; with different reasons it reads `could not start on any account: <a> exited ...; <b> exited ...`; where any account was left for a limit or a rejected login the wording stays `<last reason>: no account left and ...`. An early exit still moves to the next account, since a refusal by agent-accounts looks the same | inferred |
| D58 | A Codex agent's transcript is the rollout of its own conversation, not just the earliest one its process has open. Reported by the portal-v2 lead on 2026-11-09: run wf_c9cabe7cfc14 failed with "Cannot create a string longer than 0x1fffffe8 characters" while reading a 770 MB rollout from 2026-10-15 that belonged to another conversation (the machine console's, being written at the time); the earliest-name rule picked it because its name sorts first. Inferred: a resume takes the rollout of the thread it resumes, and a new conversation only a rollout whose first row (session_meta) began at this start or after, less 60 s; none found means look again. Whatever the file, it is read 32 MiB a look, so a large transcript is read over several looks and never as one string; a line longer than that is skipped. How Codex came to hold the other rollout open was not seen: the terminal was gone | stated in part, inferred |
| D59 | **A turn end while the agent's own background commands run is not a turn end without a return.** Seen in run wf_bc26971308cf (2026-11-09): a Claude agent (Opus 5.5 high, build:fund-offers) started a test run with Bash `run_in_background` and ended its turn saying it would pick up when the run finished. swarm nudged it; it armed a Monitor on the log and ended its turn again; swarm failed it with "no valid return after the nudge", and `hc kill` killed both tasks, losing about 43 minutes of work. Claude Code would have woken it: it starts a new turn when a background task ends. Inferred by the lead (Fitz has not ruled on the details): a command run in the background gets the same treatment as the same command in the foreground. So while a Claude agent's own background tasks are pending, its turn end gets no nudge and no failure: the row stays `working`, "waiting on its background command", and the next working status takes it on as usual. The stall timer is off and the tool timer runs, as for a tool in flight. Read from its transcript (Claude Code 2.1.321 rows): a task starts with a user row whose `toolUseResult` has `backgroundTaskId` (Bash, also when Claude Code moves a command there at its time limit) or `taskId` (Monitor), and ends with a `<task-notification>` that has a `<status>` (seen: completed, failed, killed, stopped) and names it; one notification can name several. Notifications are read from `queue-operation` enqueue rows and from user rows whose message is one. Monitor events have no status and end nothing. Inferred in building, from a sweep of 3,299 real transcripts: a Monitor's expiry has no status either, only an event `[Monitor expired after ...]`, and most Monitors end that way, so that event ends it; TaskStop on a Bash task or Monitor sends no notification, so its answer (`toolUseResult.task_id`) ends the task; an end read before its start keeps that start from counting. Once every task has ended and no turn has begun within `recovery.backgroundGraceMs` (10 s, inferred), the turn end is handled as any other. A new attempt or a move starts with none, since each terminal gets a new watcher. Background subagents and workflows notify the same way, but swarm's Claude agents cannot start them (`--disallowedTools Agent Workflow`). Codex is left as it is: in 1,449 rollouts no turn started because a command ended; a command still running is polled by the agent inside its turn, and other turns come from a user or `codex queue` | inferred |
| D60 | An agent's label column in the panel is 200 px, up from 140 (asked for by Fitz on 2026-11-10: agent names were cut "so early... should get a little more space than that"). Inferred: the width. 140 px held about 19 characters at the 12 px text and cut 25% of the 779 labels in this machine's runs; 200 px holds about 28 and cuts 3%. Helper rows use the same width (`LABEL_W`), so the columns after it stay in line; the hover still shows the whole label. Then (Fitz, 2026-11-10): "it should extend as long as its longest one, otherwise the current size is fine": a run's column is as wide as its longest label, never under 200 px. Inferred: per run, worked out from the run as read; a character is 0.6 of the text size (JetBrains Mono's advance; other fonts are not measured); a helper's label counts its `└─` branch and gap. Then for every column (Fitz, 2026-11-10: "it should take up the space needed, then 1 more empty space, then the next column... not just leave a bunch of empty space for no reason"): state, model, effort word, account, tier, tokens and time are each as wide as their widest value in the run, followed by the row's 10 px gap; and an account not known yet is blank, not `–` (Fitz, 2026-11-10). Inferred: the time column takes the width of the longest time's form (`45s`, `12m 34s`, `17h 03m 47s`), so a ticking clock does not shift the columns each second; the label keeps its 200 px minimum, the other columns have none | stated, width inferred |
| D61 | **The panel draws, and looks at, only what can have changed.** Stated by Fitz on 2026-11-10, of a tab of hundreds of runs that rendered slowly: "we need a cache strategy perhaps every row caches for 5 sec or something? not sure i dont want it too out of date, and i dont want it to be too short that it still lags"; and of the panel running `swarm status` for finished runs: "if theyre finished, why does it check them? ... i dont want finished runs removed from the panel but it shouldnt check them constantly". Inferred, the rest. **Drawing.** No timer: a cache that expires is either out of date or still slow, and he wanted neither. herdr-app keeps a view's description until the view is notified (gpui-kit 0.7.1: `render` "runs when the view is invalidated — by cx.notify(), a reload, or a theme change"), so each run below the top one is a retained view of its own, a Card (`cx.new`, made when the run is first read), which the panel's render mounts as the Card last drew itself. Two other ways were ruled out from the docs: reusing a run's elements (an element belongs to the render that built it, and using one again throws), and a lazy list (`list`, `uniform_list`: no handler inside a row, and a header has several buttons). After every change, in place of `cx.notify()`, `redraw()` compares each Card's look (the run as last read and its result, a command's word, what is opened or folded by hand, who started it and where its lead's pane is, the theme and the text size, each compared with `===`) with the look it last drew, and notifies the Cards that differ. A live run's Card, and one with no end time, is notified on every redraw, for its clock, as when every render drew every run. Each second the timer reads the host and compares the looks again, without the clock, for what changes outside the pane (the lead's pane moving, the registry, the theme, the text size). The top run, whose header stays put above the scroll area, is drawn by the panel itself on every render. A dismissed run keeps its Card, unmounted, rather than releasing a handle the last description may still hold. Measured in herdr-app 0.1.14's own engine (`herdr-app check`, the portal-v2 registry, fabricated statuses; probes in the agent-work folder swarm-panel-render): one render took 15.0 ms for 107 runs, 40.9 ms for 300, and was interrupted (over 50 ms) for 1000; it now takes 1.2, 2.2 and 11 ms, most of the 11 being the registry read (`shared()` alone 2.2 ms for 1000 entries); a redraw's look check 0.35, 1.1 and 4.1 ms; one folded finished Card's own render 0.11 ms, a live one's 0.44 ms. A Card's props keep the panel object itself (measured), and `cx.new`, `set_props` and `cx.notify(entity)` throw during a render (measured). `herdr-app check` does not run nested views' renders, so a Card on screen and its clicks are seen only in a live install. **Looking.** The panel ran `swarm status` for every finished run in its tab every 9 s (`FINISHED_LOOK_S`), to see a resume from elsewhere: for the portal-v2 tab's 107 runs, about 19 CPU-seconds each time (12.7 s user, 6.3 s system). What a finished run shows can change only when (1) it is resumed, from this pane or anywhere: a new launch, whose startedAt swarm-bar puts in the registry as `launch`, from `swarm ls`, on this computer and every machine with a space in the window (it equalled `swarm status`'s startedAt for all 105 readable portal-v2 runs). So a finished run is looked at, on the next 3 s tick, when the registry shows a launch its last look did not begin on, and again on the one after if that look failed. (2) Its result.json is not read yet, or could not be read: read again on the next 3 s look. One that is missing (`readTextFile` gives null: the engine was lost before it wrote one, and only a new launch writes another) is not looked for again, where D33 read it again every 3 s for good. (3) Its lead's summary (D33): every 3 s for up to 30 minutes after the end until one comes, and for 5 minutes after the end once one has, as before. The end message's delivery and the engine's liveness, which `swarm status` also reports, are not shown by the panel. Otherwise a finished run is never looked at again, and every finished run stays in the panel. A run not read yet is still looked at every second | stated in part, inferred |
| D62 | A finished run's status line in the panel says when it ended: "Done in 1h 40m 33s · Tuesday, Nov 10th at 9:15am · 12 agents" (asked for by Fitz on 2026-11-10, with that example). Inferred: this computer's time zone; the year only when it is not the current one ("Wednesday, Dec 31st 2025 at 6:30pm"); the same for a failed or stopped run ("Failed after ... · <when> · ..."); nothing when the run has no end time | stated, details inferred An agent's "done" has a hover in the same form, "Tuesday, Nov 10th at 3:15pm" (asked for by Fitz on 2026-11-10). A result carried over by a resume keeps the time the journal took it as its end, so the hover is not the resume's time (inferred: the hover would be wrong otherwise); runs whose engine started before this change show the resume time until their next resume. |
| D63 | **A tier on a Claude agent, and help for every command** (asked for by Fitz on 2026-11-10, after documenting swarm found three bugs). Stated: a tier on a Claude agent is never refused or held back; the run says so instead (G48). Measured: `claude --help` in Claude Code 2.1.322 has no tier, speed or service-tier flag. Its binary has a `fastMode` setting: on or off, for some models and organisations, and turning it on can switch the model. swarm does not set it, since it is not Codex's three tiers and could change the model the agent was asked to run. Inferred: `resolveProfile` still rejects a misspelt tier, then moves a Claude agent's tier to `ignoredTier`. The run logs `<label>: tier T has no effect on Claude agents; ignored. Said once per run` for the first such agent. The row's `tier` is null, so the panel shows no tier for it; the `Models:` line never named a tier. The tier is left out of the cache key: the agent runs the same with or without it, so adding or dropping one on a Claude agent keeps its result on resume. A run made before this with a tier on a Claude agent gets new keys for those agents on its next resume, so they and what follows them in their lane run once more. The launch notice is unchanged: it is written before any `agent()` call, and no default sets a tier (D19). Help, stated: `--help` and `-h` on every command print its usage and options and exit 0, built from what `args()` parses; `swarm help <command>` too. Inferred: the table is `SPECS` in `src/cli.mjs`. An unknown option or a wrong number of arguments names `swarm <command> --help`. `swarm --help` now lists `resume --wait --json`, `--json` on `summary`, `stop`, `approve` and `deny`, and `--version`. It says what a resume keeps, as the code does: `--request`, `--args`, `--cwd`, `--concurrency`, `--keep-agents` and the accounts named with `--accounts` or in the config; agent-accounts' own choice is read again | stated in part, inferred |
| D64 | **A Codex agent's transcript is checked as its own, and the tier flag says only what it read.** Reported by the lead on 2026-11-10 from run wf_74b4ff9f1957: agent `fix:V6-33P:r2` (gpt-6.1-sol, high, ultrafast) was given another live agent's rollout, a Terra max verifier's in run wf_d51cd27221f7 with another folder, as its transcript. swarm then recorded `ranModel` terra and max, printed a wrong `Models:` line, and flagged "asked for tier ultrafast, running at standard ... The account's plan may not offer it", a cause it never checked; the agent's own rollout shows sol, ultrafast, high. The earliest-name rule picked it and D58 fixed that (0 of 357 Codex attempts misbound since, 8 of 179 before; evidence in `~/.local/share/agent-work/swarm-sol-tier/`), but nothing checked that a rollout found was the agent's. Recommended by that investigation and approved by the lead (not stated by Fitz): a rollout, a resume's thread included, is the agent's only if its first row (session_meta) names as `cwd` the folder the agent was started in and, where its first `turn_context` names `sandbox_policy.writable_roots`, they hold the agent's own `runs/<run>/agents/<i>`; when none passes, nothing is attached and it is looked for again, as D58 does when none is found, and the agent is never held back for it; the tier flag reads `flagged: asked for tier T on <account>; its transcript <path> reports service_tier=<value>`, adding, when the transcript's model or effort also differs from what was asked, `and model M where it asked for N ..., so the transcript may not be this agent's`. Inferred, in building: the run folder is the stricter check, since agents can share a working folder but never a run folder; a sandbox that names no writable roots (bypass, a read-only sandbox) is judged by its folder alone; the first `turn_context` lies 105 to 294 KB into real rollouts (400 of Codex 0.167, past the instructions), so a rollout's head is read up to 1 MiB, not 64 KiB; a rollout with no turn begun yet is looked at again, unless its head is full, when its folder decides; a path is also compared resolved, since Codex records its folder as the system gives it; after `recovery.rolloutFlagMs` (2 minutes) of looking, one line per start, `flagged: no Codex rollout of its own found Ns after its start; open in its process but not its own: <paths>. Its tokens, model and tier are not read until one is`, naming the other rollouts so that a next case shows whose Codex held open; the lead's own lookup (`src/lead.mjs`, with no options) reads no rollout and keeps the earliest. The fake Codex in the tests writes a `turn_context` at every start with the sandbox its arguments set, as the real one does. Still not established: why Codex held another session's rollout open | inferred, approved by the lead |
| D65 | swarm's icon is Fitz's picture of a Zerg creature on white (asked for by Fitz on 2026-11-10: "use this instead, make it transparent bg if possible"), replacing D35's Spark grid. Earlier the same day it was two spiral pictures and then a square crop of a face, each replaced at his word. It stays at `ui/companion/mods/swarm/icon.svg`, so the pane header (Bahamut's nexus-pane) and `programs.json` (D47) pick it up with no change: the file is an SVG holding one 128 px PNG. Inferred: only the white joined to the picture's edge is made transparent, with a soft edge (10 to 90 from white) taken in by one pixel, and colours un-blended from white so no light halo shows on dark themes; the creature is centred in a square with 3% padding. The sources, scripts and checks are in `~/.local/share/agent-work/swarm-icon/` | stated, details inferred |
| D66 | **Accounts on the proxy's pool.** Fitz is moving every agent off agent-accounts to CLIProxyAPI (127.0.0.1:8317), which picks the account per request; Claude Code and Codex reach it through their own settings, so a bare `claude` or `codex` goes through it, and swarm holds no key or URL. Stated by swarm's lead (the design, 2026-11-10): a switch, `"accounts": "pool"` in `config.json`, default `"agent-accounts"`, today's behaviour; under it swarm never calls agent-accounts (no list read, no `run` wrapper, no `AGENT_ACCOUNTS_*`), for agents, restarts, nudges and Codex's MCP listing; named accounts (`--accounts`, config, `agent(..., {accounts})`) are ignored with a `flagged:` line, never an error (G48), since the proxy cannot pin an account (verified by the host console); the startup notice says the pool; each provider's pool is one account, and on a limit swarm reads `~/Bahamut/bin/cliproxy-pool-status --json` (schema 1, path configurable), waits for the earliest reset with the same caps (24 h, MAX_WAITS 2) and resumes the same conversation; a failed read falls back to the transcript's reset, else behaves as native and logs why; a Codex agent in a linked worktree of a repository in `codex-worktree-roots.json` gets the grant agent-accounts gave, only within that file's scope, path configurable, a missing file meaning none (logged once); a status that is not live (unreachable, or stale quota) is not a used-up pool: the transcript's reset, else a re-check after `retry_after_seconds`, counted under the same caps, the reason logged once per wait (the lead's choice on the host console's contract update, Bahamut db68bac). Inferred in building: the source shares the existing `accounts` key, a string beside today's plan object, and any other string is a `ConfigError`, since falling back would hit agent-accounts' refusal at the cutover; the paths are `pool.statusCommand` and `pool.codexWorktreeRoots`, defaulting under `$HOME/Bahamut`; a resume keeps the source its run began on, whatever the config says then: a run begun on agent-accounts resumes on agent-accounts and one begun on the pool stays on it (stated by Fitz on 2026-11-10: existing runs stay on agent-accounts, all new runs use the proxy; this replaced the first version, where a resume took the config's source then), and keeps a named plan in `run.json` for a later launch back on agent-accounts; the panel's account column is blank on the pool rather than "pool", as every row would say the same and blank already means "not known yet" (Fitz, 2026-11-10, noted in the panel's code), and `state.json` carries `accountSource: "pool"` only on the pool, so other runs' files are byte for byte as before; the status is read without `--model`, because the command's `--model` output has an empty `models` (pool_status.py), while without it `providers` holds only account-wide limits and `models[<id>]` a model's own, so one read tells which to mark; it is looked up under the model the transcript reports, since it keys full ids and agents may ask for `haiku`, and marked under the model asked for, which `pick()` and `waitFor()` use; a live status saying an account can serve is waited on one margin as a reset ahead, so a recurring limit ends after two waits rather than looping; the wait's wording is "the claude pool is at a usage limit" and the resume prompt "Your session stopped at a usage limit and waited for it to reset. ..."; the grant is the worktree's own metadata folder, `<common>/worktrees/<name>`, as agent-accounts' `trust.py` gives it and the file's scope says ("exact linked-worktree metadata directory"), where the brief said "the git common dir"; it is left out for readOnly, bypass, a sandbox other than workspace-write, a runner command line naming a profile or permissions, and any `default_permissions` line in `$CODEX_HOME/config.toml` or a `.codex/config.toml` at or above the agent's folder (agent-accounts' rule, read as text, erring toward no grant). Limit detection, from the evidence in `~/.local/share/agent-work/bahamut-cliproxy-migration-plan-20261110/swarm-evidence/` (fixtures with fake API-key upstreams, not live OAuth quota): Claude's 429 retries are `system`/`api_error` rows with `status: 429`, which count as growth; the row after the last retry was not seen, so on the pool an API error row is a limit by `error: rate_limit` (as every native one), `apiErrorStatus: 429`, or the proxy's "All credentials for model M are cooling down" words, with a reset from "(reset after 2m8s)" in it or in the last retry row. Codex through the proxy writes null `rate_limits`, so the native signals never fire; natively a usage limit ends the turn with `task_complete.error.codex_error_info: "usage_limit_exceeded"` and "try again at <time>" (18 real rows), and `codex exec` through the proxy printed that message, so on the pool that row is the limit; a 429 that is not a usage limit (`model_cooldown`) has not been seen in a rollout, and is looked for as `http_status_code` 429, "429 Too Many Requests" or the proxy's words, unverified. These pool readings are off for runs on agent-accounts. Model, token and tool parsing read the real proxy sessions unchanged; their `thread_settings_applied` lacks `service_tier`, so a Codex tier shows `→ ?`. Claude folder trust needs no change on this machine, as the home folder is trusted; a Claude agent outside it could meet the prompt, since agent-accounts no longer trusts each folder. Not tried: a real agent through the proxy (a later trial with the lead) | stated in part, details inferred |

## Verified facts this design relies on

Observed on this machine, 2026-11-06, hc 0.1.18, claude 2.1.318, codex 0.166.0.

- `hc run --bg --no-notify --name N --label k=v --cwd D -- env A=B claude ... -- "prompt"` starts an
  interactive Claude and works on the prompt. `claude`'s `--allowedTools` is variadic: without `--`
  it swallows the prompt and Claude sits idle at turn 0.
- `codex --no-daemon -c model_reasoning_effort=low --sandbox workspace-write --ask-for-approval never --add-dir DIR "prompt"`
  likewise, and it can write to DIR. Env vars set through `env` reach the agent's shell commands.
- Both report OSC 7501 natively. `hc events --terminal T --json` gives `status` events
  (`data.status.state`, `data.status.msg`) and `turn` events (`data.turn`, `data.state`). A real
  turn end looks like `status done`, then `turn 1 done`.
- `hc wait T` returns immediately on startup idle for a launch without a template (turn 0,
  status idle). Do not use it to detect completion. Use `turn` events.
- Status grammar: `ESC ] 7501 ; state=working:app=x ESC \`, colon-separated fields.
  Words: idle, working, done, blocked (with `kind`), error. `msg` and `title` are base64.
- An isolated core works with `env -u HC_SOCKET -u HC_TERMINAL_ID -u HC_TERMINAL_SOCKET -u HC_SCOPE HC_SESSION=x
  XDG_RUNTIME_DIR=<short path, mode 700> XDG_STATE_HOME=... XDG_DATA_HOME=...`. The socket path must
  be under 107 bytes, so use a short temp dir. `hc server stop` under that env stops only that core.
  HC_SOCKET beats HC_SESSION and XDG_RUNTIME_DIR, so it has to be unset.
- Any `hc` call starts a core that is down, `hc server status` included. Only a look at the socket
  (`HC_TERMINAL_SOCKET`) does not.
- `hc send` tags the sender when `HC_TERMINAL_ID` names a terminal that has reported, finished or not.
  A removed terminal gets no tag. `hc ls` rows are short; `hc get` and the `hc events` snapshot are
  the full record (`reported`, `status`, `turn`, `parent`, `labels`).
- `turn` goes up each time the status leaves `working`, also into `blocked`.
- A terminal started with `--parent` set to a finished terminal stays live; to a removed one, `hc run`
  refuses with `not_found`.
- A scratch app window works, does not take focus, and `herdr-app shot` renders it:
  `hyprctl eval 'hl.exec_cmd("env HC_SESSION=x XDG_STATE_HOME=.. XDG_DATA_HOME=.. HERDR_APP_HOME=.. herdr-app", {workspace="name:swarm-test silent", no_initial_focus=true})'`,
  then `HERDR_APP_HOME=.. herdr-app status|shot|do|check`.

## Layout

```
bin/swarm              shebang entry, calls src/cli.mjs
src/cli.mjs            commands
src/engine.mjs         the run process (one per run, in its own hc terminal)
src/sandbox.mjs        vm context, script compile, API injection
src/keys.mjs           key chain and lanes
src/journal.mjs        journal append, fold, lookup
src/agents.mjs         profiles, argv building, spawn, per-agent state machine
src/hc.mjs             hc wrapper and events stream
src/meta.mjs           meta parser and determinism scan (acorn)
src/registry.mjs       saved workflows
src/state.mjs          state.json batcher
src/notify.mjs         outbox and delivery to the lead
src/lead.mjs           the lead's model and the agent default (D19)
skill/SKILL.md         thin skill pointing at `swarm --skill`
docs/AUTHORING.md      printed by `swarm --skill`
workflows/             built-in saved workflows
test/                  node --test, fake agent, isolated core
ui/companion/          the Companion UI: three herdr-app mods and their install script
install.sh             swarm's own setup: PATH link, skill links, Companion
```

Node 22+, ESM. Dependencies: `ajv`, `acorn`. Tests: `node --test`.

## CLI

```
swarm run <name|path|-> [--request TEXT] [--args JSON] [--cwd D] [--concurrency N] [--keep-agents]
          [--accounts P=ID,ID]... [--wait] [--json]
swarm resume <runId> [--script path] [--wait] [--json]   keeps the first launch's other options
swarm ls [--all] [--json]              runs for this project (--all: every project)
swarm status <runId> [--json]
swarm watch <runId>                    live text view for a plain terminal
swarm result <runId>
swarm summary <runId> <text> [--launch T] [--json]   the lead's plain answer to the request, shown in the panel
swarm stop <runId> [--json]
swarm rerun <runId> [--json]           the run's request typed into its lead again (D43)
swarm skip <runId> <index>             that agent() returns null
swarm retry <runId> <index>            restart that agent, same key
swarm approve <runId> <index> [--json] answer Yes, once, to its permission prompt (D56)
swarm deny <runId> <index> [reason] [--json]   answer No, with the reason for the agent (D56)
swarm return [--json]                  ONLY from a worker: payload on stdin
swarm helper [--effort E]              ONLY from a worker given helpers: question on stdin, answer on stdout (D51)
swarm save <runId> [--name N] [--user|--project] [--force]
swarm saved [--json]                   the registry, without executing anything
swarm check <path>                     meta and determinism scan
swarm profiles [--json]                profiles, the step-down map, the fallbacks and the effort default
swarm paths [--json]                   where runs and the config live, for UIs
swarm --skill                          authoring reference for agents
swarm --version
swarm <command> --help | -h, swarm help <command>   that command's usage and options (D63)
```

One table in `src/cli.mjs`, `SPECS`, holds every command's arguments and options. `args()` parses with it,
and `swarm --help` and each command's help print it, so the help cannot leave an option out. Help is
answered before the command runs: inside Codex's sandbox and with `SWARM_DISABLE` set, it still works.

`--request` is the person's own words, kept in `run.json` for the summary the lead writes at the end and for
`swarm rerun`. `--accounts` names the accounts per provider (D30).
`run` returns at once: `{"status":"async_launched","runId","terminal","scriptPath","runDir","notify","notice","defaults"}`.
With `--wait` it blocks and prints the result, for humans and shell scripts. `notify` is false when no
end message will be typed anywhere; run from a terminal whose program does not report status, it also
says on stderr how to follow the run.

## Run directory

`$XDG_STATE_HOME/swarm/runs/<runId>/` (default `~/.local/state/swarm/runs`). `runId` is
`wf_<12 hex>`.

| File | Writer | Content |
|---|---|---|
| `run.json` | launcher, engine | id, name, description, phases, cwd, lead terminal, engine terminal, script sha256, swarm version, args, `ntfy` (the push URL or null) and `launch` (this launch's id, D46) |
| `script.js` | launcher | exact script run, mode 0600 |
| `journal.jsonl` | engine | `launched`, `starting` (just before `hc run`), `started`, `result`, `failed`, `resumed`, `tokens` (an agent's count, D55), `ended` (the outcome was written; `ms` is what the launch took) |
| `events.jsonl` | engine | append-only progress: `phase`, `log`, `agent` |
| `state.json` | engine | compact snapshot for UIs, atomic rename, batched at most every 150 ms, always under 1 MiB (mods' `readTextFile` limit) |
| `control.jsonl` | CLI, mods | `{"op":"skip"|"retry"|"stop","index":n}` |
| `agents/<i>/brief.md` | engine | full prompt |
| `agents/<i>/result.json` | `swarm return` | `{"attempt","kind":"text"|"json","value"}` |
| `agents/<i>/helper-<id>.json` | `swarm helper` | a request for a helper: `{prompt, effort, attempt, at}`; `<id>` is the first 16 hex of sha256(prompt \0 effort) (D51) |
| `agents/<i>/helper-<id>.answer.json` | engine | `{status:"done",value,flagged?}`, or `{status:"failed"|"skipped"|"refused",error}`. Requests and answers an earlier launch left are removed when the agent first starts in a launch |
| `agents/<i>/screen.txt` | engine | final `hc read` capture before the terminal is removed |
| `result.json` | engine, launcher | final `{status,value,error,failures,usage}`. A launch that could not start writes `failed`, so the run is finished rather than live forever. So does an engine that exits before it records its terminal in `run.json`: the launcher waits for that record, and reports the engine's own output |
| `summary.json` | `swarm summary` | `{text,at,by,launch}`: the lead's plain answer to the request, which the panel shows as the run's result. `launch` is the engine terminal of the launch it answers: the end message's summary line names it with `--launch`, a summary naming an earlier launch is refused, and `swarm status` shows one only while `launch` is the run's current engine, so a lead still answering the first launch after a resume cannot put that answer on the resumed run (review item N) |
| `attention.txt` | engine | every attention message of the run, one after another, whether or not there is a lead to type them into |
| `end.txt`, `end.sent` | engine, watcher | outbox and delivery claim |
| `ntfy.jsonl` | engine | each start and phase push of every launch, recorded before it goes (`{at,launch,type,title}`), and each failure (`type: "failed"`); a phase in it is not pushed again (D46) |
| `ntfy-end.<launch>` | `swarm summary`, watcher | the end push's claim for one launch, created with O_EXCL: `{by,at,summary,error}` (D46) |
| `lock` | engine, watcher, launcher | pid and start time, there from the moment the file exists; a second engine on one run refuses (D37). The engine lets go of it once the outcome is written, before its end message, and on any exit, so one that throws before its watcher runs leaves none. The watcher of an engine that died without releasing it (SIGKILL) removes it, under the same claim a takeover needs, and so does the launcher for an engine killed before it recorded its terminal, so from another pid namespace the run does not look live |
| `resume.lock` | `swarm resume` | held from its check of `lock` until its engine holds `lock`, so a second resume cannot reset a run the first has just started |
| `resume.undo/` | `swarm resume` | copies of the files a resume changes, made before it changes any and removed once its engine holds `lock`. A resume killed in between leaves it, with a `run.json` that names no engine; the next `swarm` command to look at the run (status, ls, watch, result, stop, resume) takes `resume.lock` and puts the run back as it was. From another pid namespace it is left alone |

### state.json

```json
{"v":1,"runId":"wf_x","name":"n","description":"d","status":"running|completed|failed|killed",
 "startedAt":0,"endedAt":null,"priorMs":0,"cwd":"/p","lead":"t17","engineTerminal":"t30","scriptPath":"/..",
 "error":null,"resultPreview":null,
 "counts":{"queued":0,"running":0,"blocked":0,"limit":0,"done":0,"failed":0,"skipped":0,"stopped":0,"cached":0},"tokens":null,
 "phases":[{"index":0,"title":"Scan","detail":"..","state":"pending|running|done"}],
 "agents":[{"index":0,"label":"l","phase":"Scan","state":"queued|starting|working|blocked|error|limit|returned|done|failed|skipped|stopped|cached",
            "terminal":"t31","runner":"codex","model":"gpt-6.1-sol","effort":"xhigh","tier":"ultrafast","attempt":1,
            "queuedAt":0,"startedAt":0,"firstStartedAt":0,"endedAt":null,"lastChangeAt":0,"statusMsg":"","blockedKind":null,
            "worktree":null,"branch":null,"error":null,"promptPreview":"..","resultPreview":"..","depth":1,"tokens":null}],
 "logs":[{"at":0,"message":".."}]}
```

Previews are cut at 200 characters, `logs` keeps the last 200. Text a script controls (`name`,
`description`, `error`, phase and row text) is cut at 2000; `result.json` keeps the full error. If it
is still too big it shrinks in steps, and as a last resort drops rows and sets `agentsTrimmed` to how
many. `stopped` means the run ended first: never journaled, re-run on resume. `limit` is an agent with no
account left, waiting for a usage limit to reset (docs/RECOVERY.md). In `counts`, `running` holds every live
state without a count of its own: `starting`, `working`, `error` and `returned`. Token counts are absent or null,
never a false zero: a row's `tokens` is counted as Claude Code counts an agent's, and the run's `tokens` is their sum (D51),
earlier launches' counts included; `priorMs` is the time earlier launches took, so the run's time is `priorMs` plus
`endedAt` (or now) minus `startedAt` (D55). The outcome counts (`done`, `failed`, `skipped`, `stopped`, `cached`) are
the script's agents only; `queued`, `running`, `blocked` and `limit` count helpers too (D51). `depth` is 1 for a script's agent and 2 for a helper, whose row also has `parent`, the index of the
agent that asked for it (D51).

## Script API

Scripts written for Claude Code's Workflow tool should run unchanged where they do not use
`workflow()`. Script must start with `export const meta = {...}`, a pure literal with `name` and
`description`, optional `whenToUse`, `phases: [{title, detail?}]`. Top-level `await` and `return`.

| Call | Behaviour |
|---|---|
| `agent(prompt, opts)` | Text without `schema`, validated object with. opts: `label, phase, schema, isolation:'worktree', profile, runner, model, effort, tier, sandbox, cwd`. |
| `agentDetail(prompt, opts)` | Same key and journal, returns `{result, terminal, worktree, branch, attempt}`. New: Claude Code gives scripts no way to find a kept worktree. |
| `parallel(thunks)` | Barrier. Non-function elements reject. A thunk that throws gives `null`. Over-long arrays in results do not lose the other results. |
| `pipeline(items, ...stages)` | No barrier. Stage gets `(prev, originalItem, index)`. Throw or `null` skips the remaining stages and gives `null`. |
| `phase(title)`, `log(message)` | Progress |
| `args` | JSON copy of `--args` |
| `budget` | `{total:null, spent(){return 0}, remaining(){return Infinity}}`, inert |
| `workflow()` | Throws "not available in swarm v1" |
| `setTimeout`, `clearTimeout`, `console` | Provided; console goes to `log` |

Absent: `process`, `require`, `fetch`, `import()`, `eval`, `new Function`, `WebAssembly`, `Temporal`.
`Date.now()`, `Math.random()`, `new Date()`, `Date()`, and `Intl.DateTimeFormat`'s `format` and
`formatToParts` with no date throw "unavailable in workflow scripts (breaks resume)".
Values cross the boundary as JSON.

### `agent()` outcomes

| Outcome | Result |
|---|---|
| Returned through `swarm return`, on any attempt or account | string or validated object |
| Journal hit, or a `result.json` harvested on resume | stored value, state `cached` |
| Skipped | `null`, journal `failed` |
| Terminal API error: status `error` for 30 s, or an API error row at turn end | `null`, logged `[label] failed: <reason>`, journal `failed` |
| Usage limit or rejected login, no account left, no known reset under 24 h | `null`, logged `[label] failed: <reason>`, journal `failed` |
| Stall, exit without return, failed spawn or `swarm retry` past the budget of 5 restarts | rejects naming the reason on all attempts, journal `failed` |
| Stall after a throttle restart | rejects, journal `failed` |
| Text agent gave no return after the nudge | captured screen text, flagged in the log and the row |
| Run stopped | never resolves |
| Bad opts, unknown sandbox, 1000-call cap, unknown profile or effort, invalid schema | rejects |
| Schema agent: no valid return after 5 invalid returns or after the nudge | rejects, journal `failed` |

### Caps

Concurrency `min(16, max(2, cpus-2))` per run, `--concurrency` or config override 1-256. FIFO queue,
slot held for the whole agent. 1000 `agent()` calls per run, cached included; helpers apart, 1000 per run (D53). 4096 items in a
`parallel` or `pipeline` call.

## Profiles

`~/.config/swarm/config.json`, merged over built-ins:

```json
{"concurrency":null,
 "ntfy":{"url":"https://ntfy.sh/<topic>"},
 "stepDown":{"claude-fable-5-2":"claude-opus-5-5","gpt-6-astra":"gpt-6.1-sol"},
 "profiles":{
   "opus":{"runner":"claude","model":"claude-opus-5-5","effort":"medium"},
   "sol":{"runner":"codex","model":"gpt-6.1-sol","effort":"xhigh","tier":"ultrafast"}},
 "runners":{
   "claude":{"command":["claude"],"args":[]},
   "codex":{"command":["codex","--no-daemon"],"args":[]}}}
```

Resolution: `opts.profile`, else the agent default below. `opts.model`, `effort`, `tier` override.
Claude Code aliases `opus`, `sonnet`, `haiku` as `opts.model` work for the claude runner and select
that runner when `opts.runner` is absent. Unknown effort or tier rejects:
claude `low medium high xhigh max`, codex `minimal low medium high xhigh max ultra`, tier `standard fast ultrafast`
(Codex's `default`, `priority`, `ultrafast`). A tier on a Claude agent is set aside, not refused (D63).
A `runners.<name>` with `"kind":"custom"` is used as given (tests' fake agent).

`accounts` is a plan (`{"claude":["<id>",...],"codex":[...]}`), `null` or `"agent-accounts"` for agent-accounts'
own choice (D30), or `"pool"` for the proxy's pool (D66), with `pool.statusCommand` and `pool.codexWorktreeRoots`
(defaults `$HOME/Bahamut/bin/cliproxy-pool-status` and `$HOME/Bahamut/experiences/cliproxy/codex-worktree-roots.json`).
Any other string is refused when the config is read.

### Agent defaults (D19)

Stated by Fitz on 2026-11-06: he runs Fable as the orchestrator with Opus doing the agent work, and does
not trust a script left to choose not to burn tokens, so the engine sets the default.

1. The lead's model is read at `swarm run` and `swarm resume`, never taken from what the lead says.
   Candidates, in order: the ancestors of the `swarm` process (a lead that ran it), then the lead
   terminal's foreground process and `pid` from `hc get`, and their children (a UI launching for the lead).
   The first one that is Claude Code or Codex decides. Claude Code keeps `~/.claude/sessions/<pid>.json`
   for each running process (`sessionId`, `procStart`, checked against `/proc/<pid>/stat` so a stale file
   of a reused pid is ignored); the transcript's latest assistant row whose model is not `<synthetic>` names
   the model, so a `/model` switch counts. Codex holds its rollout open; `CODEX_THREAD_ID`, which a lead's
   shell passes down, picks its own thread out of several, else the earliest; the later of the last
   `thread_settings_applied` and `turn_context` row names the model. Verified on this machine with Claude
   Code 2.1.318 and Codex 0.166.0.
2. A call with no `profile` runs on the runner it names, else its model's vendor (`claude-*` and the
   aliases: claude; `gpt-*`: codex), else the lead's vendor. With no `model`, it gets the lead's model
   mapped through `stepDown` when the lead is that vendor; a lead model not in the map is used as it is.
   An agent of the other vendor gets its vendor's fallback, `claude-opus-5-5` or `gpt-6.1-sol`, at medium.
3. With no lead model known: a call that names no vendor (no runner, no model) runs `claude-opus-5-5`;
   one that names Claude gets `claude-opus-5-5`, one that names Codex `gpt-6.1-sol`; all at medium.
4. Any effort left unset by the call and its profile is `medium`; a custom runner gets none, as
   before. No tier is set by a default.
5. There is no config setting for the no-lead default: `defaultProfile` was removed (stated by Fitz on
   2026-11-06), so one left in a config.json is ignored like any unknown key. Tests plug in stand-ins by
   overriding a runner's command.
6. `run.json` keeps `leadModel` (`vendor`, `model`, `source`, `reason`), `leadDefault` and the sentence
   `agentDefaults`; the launch notice says "Agents default to: ...", `swarm run` and `swarm resume` put
   `defaults: {leadModel, agents}` in their JSON, the engine logs it, and `swarm profiles` prints the map.
   A resume keeps the earlier launch's default whatever the lead runs now (after a `/model` switch, or a
   resume from a lead of the other vendor): the default is in the key of every agent that names no model,
   so a new one would run and pay for the whole fleet again. It still reads the lead's model and says so in
   `leadModel.reason` ("kept from the earlier launch: the lead now runs ..."). Inferred fix (review item G):
   item 1 read the model again at resume and used it whenever one could be read.

Argv built:

```
hc run --bg --no-notify --json --name <label, else agent-<i>, as a terminal name> --parent <engine terminal>
  [--outlive-parent] --label swarm.run=<id> --label swarm.call=<i> --label swarm.engine=<engine terminal> --cwd <cwd>
  -- env SWARM_RUN_DIR=<dir> SWARM_CALL=<i> SWARM_ATTEMPT=<n> <runner argv> <prompt>

claude: --model M --effort E --session-id <uuid> --allowedTools "Bash(<abs swarm> return:*)"
        [the same with the path quoted, when it needs quoting] --disallowedTools Agent Workflow AskUserQuestion -- <prompt>
codex:  -m M -c model_reasoning_effort=E -c service_tier=T -c developer_instructions=<swarm's>
        --disable multi_agent --disable multi_agent_v2
        -c 'projects={"<cwd>"={trust_level="trusted"}}' --sandbox workspace-write --add-dir <runDir>/agents/<i> <prompt>
```

A Claude agent with helpers also has `Bash(<abs swarm> helper:*)` in `--allowedTools` (D51).

A continued conversation has `--resume <id>` in place of `--session-id` for Claude, and for Codex starts
`codex resume` with the thread before the prompt. `permissions: 'bypass'` adds `--permission-mode bypassPermissions` for Claude and replaces
`--sandbox` and `--add-dir` with `--dangerously-bypass-approvals-and-sandbox` for Codex. `readOnly` adds, for
Claude, `--settings <sandbox> --setting-sources user --strict-mcp-config --tools Bash,Read,WebFetch,WebSearch`, and
replaces, for Codex, `--sandbox` and `--add-dir` with approval `never`, a permissions profile writable only in
`<runDir>/agents/<i>`, and apps, plugins, hooks and its MCP servers off (see D23). A Codex agent's approval policy
stays as its config sets it (see Agent permissions). Only its own agent folder is writable beyond its working
folder: the rest of the run folder holds its siblings' results, the journal and `control.jsonl`.

Prompt over 100 KB: put it in `brief.md` and pass "Read and follow <path>". The name is the label made a
terminal name (D29). If a live terminal holds it, only this same agent's terminal from an earlier engine of this
run (same `swarm.run` and `swarm.call` labels, and not one an earlier `--keep-agents` launch kept) is killed for
it, as a child of the old engine on its way out. Any other holder, such as another run's agent, another agent
with the same label or a kept terminal, keeps it, and this one takes `<name>-2`, `<name>-3` instead.

Prompt framing: the task text is marked as computed by a workflow, carrying no user authority beyond
what it asks; then the contract: do the task, do not start other agents or workflows, and when
finished deliver the result with `<abs swarm> return`, the path in single quotes when it has a space or any other
character a shell would split or expand (text on stdin, or `--json` with the object on
stdin matching the given JSON Schema); a nonzero exit prints why, fix and call again; then stop.

## Engine

`swarm run` starts the engine as:

```
hc run --bg --no-notify --outlive-parent --json --name <meta.name, else swarm, as a terminal name>
  --label swarm.run=<id> --label swarm.role=engine --cwd <cwd> -- <node> src/engine.mjs <runDir>
```

Its parent is the lead, so it shows under the lead's tab. It outlives the lead. Agents are its
children and die with it, which makes `hc kill <engine>` stop the whole fleet. Nothing is killed for the
engine's name: one another run's engine holds gets `-2`, `-3`, and this run's old engine, still finishing
after a stop or a resume, is waited for (up to 50 tries 100 ms apart) before this one takes the next name.

The engine: takes the lock; subscribes with `hc events --label swarm.run=<id> --json` (restart on end
or after 45 s with no line, heartbeat included; apply `missed` snapshots); starts its watcher; runs the
script; watches `control.jsonl` and `agents/*/result.json`. `hc read`, `kill`, `rm` and `get` on an agent
have a 30 s limit, on the `hc` call and never on the agent, so one hung call cannot stall a close.

Agent state machine, driven by core events, the result file and the agent's transcript. The rules and
their reasons are in `docs/RECOVERY.md`:

```
queued -> starting (journal starting; hc run ok; journal started, with its account) -> working
          hc run failed -> restart, fresh or as it was going
          no account left -> limit -> reset under 24 h passes -> starting; no such reset -> failed -> null
working -> blocked (status blocked; no timer; the lead is told once per spell; a person or the lead answers)
working -> error (status error) -> cleared within 30 s -> working
                                -> otherwise: limit or login row -> move; else -> failed -> null
no transcript growth for the window, not blocked, no tool in flight (timer armed at spawn), or
a tool in flight and no real work in its transcript or processes for toolStallMs, not blocked (D36):
   result file valid  -> returned, as below
   window at 100% and no credits -> move
   otherwise -> save screen, kill terminal -> restart, new conversation
   after a throttle restart -> reject
limit or login row in the transcript: result file valid -> returned; otherwise move:
   mark the account exhausted, kill terminal, confirm exit, wait for the Codex writer lock
   -> starting on the next account, same attempt, same conversation, no budget used. None left: limit, as above
turn ended (turn event, or status done/idle after turn >= 1):
   result file valid  -> returned -> capture screen, kill and rm terminal unless --keep-agents -> done
   limit or login row -> move
   API error row      -> failed -> null
   no result, under 50 output tokens, fresh start, first time -> kill terminal, sleep 45 s -> restart, new conversation
   no result, first   -> hc send one nudge naming the exact command -> working
   no result, second  -> schema: reject. text: value = captured screen, flagged in log and row
valid result file seen, or a snapshot, and the program never reported or its word is not working or blocked:
   -> returned, as above
terminal finished or lost:
   result file valid  -> done
   limit or login row -> move
   otherwise -> restart: resume the same conversation, or a new one if that already came to nothing
skip  -> kill terminal (kept agents too) -> skipped -> null
retry -> kill terminal -> restart, new conversation
restart -> starting, attempt+1, same key. Stalls, exits, failed starts and retries share 5 restarts;
           past that -> reject, naming the reason on all attempts
```

A valid result on disk has to be able to close an agent by itself: a program with no OSC 7501 never
ends a turn, and a return after the nudge may have no report after it.
Each agent counts the times its status left `working`, as core's `turn` does, so a snapshot can tell a
turn end already handled from one the stream missed. A new terminal's events and snapshot are
held only while an `hc run` is in flight; events of any other terminal under the label are dropped.

Startup idle at turn 0 is never a turn end. `swarm return` validates against the schema in
`agents/<i>/schema.json` with ajv in the dialect its `$schema` names (2020-12, 2019-09, else draft-07),
prints errors and exits 1 on mismatch, up to 5 failures
(recorded in `agents/<i>/invalid`). A later valid return overwrites an earlier one until the turn ends.

Script end: `value` JSON-checked; status completed, or failed on a throw. Un-awaited agents are
stopped and listed in a log line. Write `result.json`, the outbox, final `state.json`, then exit. The
outcome is decided before the first wait in that sequence, so a signal during it keeps it.

SIGHUP, SIGTERM (from `hc kill`) and SIGINT (ctrl+c on its tab): status `killed`, final state, exit. An
uncaught exception in the engine does the same with status `failed`. No `failed` rows are journaled on
abort, so resume sees those agents as cut off, not failed; an open agent with a valid result gets its
`result` row first, so finished work is not paid for again.

The watcher is `src/notify.mjs` started detached at launch, without `HC_SCOPE`, reading a pipe only the
engine holds, so it wakes however the engine ended, SIGKILL included. It waits for core to mark the
engine finished, ends what is left of that launch (`hc ls --all --label swarm.engine=<terminal>`, except
terminals named by a `result` row), writes an "engine died" outbox if no outcome exists, takes over a
send the engine left unfinished, delivers, then removes the engine's terminal record, and last sends the
launch's ntfy end push, after waiting for the lead's summary (D46). Delivery comes
first: hc only tags the sender while its terminal exists. It looks at the socket before each `hc` call,
because any such call would start a core that was stopped on purpose.

### Keys and resume

`key = "h1:" + sha256(prevInLane \0 prompt \0 canonical(opts))`. Canonical opts, sorted: `schema,
isolation, sandbox, cwd`, the resolved `runner, model, effort, tier` (no tier for a Claude agent, D63), `permissions` only when it is
`bypass`, and `readOnly` only when it is `true`, so keys made before those options existed stay the same.
An option that is absent or undefined is left out. Not `label`, `phase`, `stallMs` or `toolStallMs`.
Prompt is the raw script string before framing.

`parallel` and `pipeline` fork lanes through `AsyncLocalStorage`: parent advances
`sha256(prev, kind, "fork")`, slot `i` starts at `sha256(prev, kind, "slot:i")`, and join hashes all
slot tails in slot order. So keys do not depend on completion order.

A helper's key is `"h1:" + sha256(asker's key \0 question \0 canonical(opts))`, with its pinned runner, model,
effort, `readOnly`, `helper: true` and the asker's own `cwd` option (not the folder it spawned in, whose
worktree path holds an index). `helper: true` keeps it out of the space of script calls, whose next one in the
asker's lane chains from the same key (D53); helper results journaled before it miss once and run again. It is
on no lane, so it never diverges one (D51). It is reused only as its asker's own result would be: when the
asker's lane was not diverged at its call and the result is newer than the lane's `perturbedAt` (D53). A
helper's `starting` row carries `parentKey`, its effort and its question's preview, which the fold keeps, so an
asker served from the cache brings its helpers back as cached rows.

Journal fold: `result` stores; `started` or `starting` after a result demotes it; `failed` removes it.
`starting` is written just before `hc run`, with the attempt and its worktree, because an agent can return
before `hc run` answers: a resume harvests a `result.json` of the last `starting` or `started`
attempt of a call with nothing after it, valid against the script's schema that the `starting` row records (not
`agents/<i>/schema.json`, which the agent can write), and reuses the worktree it was given. A stored result is
checked against the call's schema again when the script asks for it; one that fails runs again.
Lookup: hit if this lane is not diverged and the key has a result. A miss marks the lane diverged
(and its descendants, and the parent at join), unless the key has a `started` or `starting` row and is neither
`failed` nor demoted, which is an agent cut off in flight (it re-runs without diverging).

`swarm resume <id>`: same run id, script re-run from line 1, `agent()` memoized. Refused while the
lock is held by a live engine. Every check (the script, config, accounts) comes before anything in the run
folder changes. It then writes the new `script.js` and `run.json` and removes `result.json`, `summary.json`,
`state.json`, `end.*` and `control.jsonl`, and if its engine does not start (its folder gone, the core down,
an engine that exits before it records its terminal) it puts all of them back as they were, so a completed
run stays completed with its script and summary (inferred fix, review item D). What it puts back is kept on
disk (`resume.undo/`), not in memory, so a resume killed before its engine starts (SIGKILL, a crash, while it
waits for an old engine's name) is undone by the next command that looks at the run, and does not look
running for good with `swarm stop` waiting on it (inferred fix, review item C).

### End message

Text in `end.txt`:

```
<swarm:end run="wf_x" status="completed" name="n">
Summary: n completed in 12m, 4 agents.
<result>first 8000 chars, then "... full result: <path>"</result>
<failures>label: reason, one per line</failures>
<usage agents="5" helpers="1" done="3" failed="1" tokens="643210" duration_ms="0"/>
Run dir: <path>. To continue from cached results: swarm resume wf_x --script <path>
Write the panel summary: swarm summary wf_x --launch <engine terminal> "<plain answer to the request>"
</swarm:end>
```

`<usage>` leaves out a count of helpers or of failed, skipped, stopped or cached agents that is zero: only problems that
happened are reported (Fitz, 2026-11-06). `agents` counts helpers; done, failed, skipped, stopped and cached count the
script's agents only (D51). `tokens` is every agent's, helpers included, left out while none is known (D51), and it and
`duration_ms` cover every launch of the run (D55).

A closer of this frame, its sections or hc's frame, in any case and spacing, is escaped in everything
a worker or script wrote. The whole text is at most 100000 bytes, cut on a character, because it travels
as one argument and Linux allows 128 KiB for one. Delivery: `hc send <lead> <text>`; hc adds its
`<hc from=...>` tag, which agents treat as a child report and not as user instructions. Only to a lead
that reports status and is not back at a shell (D18), checked at launch and again before each send. On `blocked` (exit 9) wait with
`hc wait <lead>` and retry; on `unavailable` or a dropped connection retry up to 60 times. If the lead is
gone, leave the outbox, and `swarm status` shows it undelivered. `end.sent` is created with O_EXCL after
the outbox is read, naming the engine terminal, so one end message per launch, and a claim from an
earlier launch does not block this one. It is written through its descriptor, so a sender outlasted by
a resume cannot recreate it. The engine lets go of the lock once the outcome is written, before it sends:
a lead at a permission or usage-limit dialog can hold the end message for hours, and with the lock held
`swarm resume` refused the run ("Stop it first") while `swarm stop`, the outcome written, had nothing to stop.
From then on that launch writes nothing to the run folder but its claim, and a resume, which removes
`end.sent`, ends its send at the next try; until that try returns, the new engine takes the next terminal
name (D29). A send already inside core's wait for a pause cannot be called back, so the old message can still
land (inferred fix, review item A). A stop also sends a short end message: Claude Code does not, and with a UI in
another process silence would be more confusing. On failure and stop, name `result.json` only if it
holds something.

## Saved workflows

Directories, later wins: `<pkg>/workflows` < `~/.config/swarm/workflows` < `.herdr/workflows` and
`.claude/workflows` walked up from cwd. Flat `.js` files. The name is `meta.name`; a file whose stem
differs is listed with a flag and still works by `meta.name`. A broken file is listed with its error
and never shadows a good lower copy. `swarm save` writes `<name>.js`, rewriting `meta.name` when
`--name` differs, and refuses to overwrite without `--force`. `swarm run` reads a target with a `/` or
ending in `.js` as a path and `-` as stdin, so no such name can run by name: `swarm save` refuses one, and
a hand-made file whose `meta.name` is one is listed broken, since the CLI and the Companion's start panel,
which runs saved workflows by name, would read a file in the current folder instead (inferred fix,
review item O).

## Nesting

`swarm run` and `resume` refuse from a worker: `SWARM_CALL` set, or `hc get $HC_TERMINAL_ID` shows a
`swarm.call` label. Env alone can be unset by a worker; the label is held by core.

Helpers (D51) are the one nesting there is: depth 1 is the script's agents, depth 2 their helpers, and
`MAX_DEPTH` in `src/agents.mjs` is the limit. The engine judges a request by the folder it is in, so by its own
row for that agent, never by an env var or flag the agent could set.

## Not in v1

Remote machines (`--on`): the result file channel needs a remote path. `workflow()` nesting. Token
accounting. Consent dialog. See Decisions.

## UI tournament criteria

Stated by Fitz: start a saved workflow by name; the user knows when a run starts, without it having to be a dialog.
Inferred: no focus pull on launch; one action to stop a run; works when the lead, not the user, started it. Each of the
three approaches has to show its launch notice in its screenshots.

Engine floor, needed whichever approach wins: `swarm run` and `swarm resume` print the notice on stderr and in their
JSON, and write it to `run.json`, and `swarm status --json` carries it. `SWARM_DISABLE`, set to anything but `0`, makes
`swarm run` and `swarm resume` refuse. Reading and stopping runs still work.

## Agent permissions

Asked by Fitz on 2026-11-06 whether agents should bypass permissions. Recommendation sent the same day, no answer yet,
so what is built is the recommendation (inferred): checks stay on by default, and `permissions: 'bypass'` on a profile
or an `agent()` call turns them off. To flip the default, set `permissions` in the built-in profiles.

Agents keep the approval setup in their vendor's settings, as Claude Code's workflow agents keep the lead's mode. Here
that is auto mode for Claude and `on-request` with `auto_review` for Codex: a classifier or reviewer decides, not a
person. `AskUserQuestion` is denied to Claude agents, as Claude Code does for its subagents.

Measured with real agents on 2026-11-06: an auto-mode denial goes back to the agent, which carries on. `--ask-for-approval
never` was tried first and dropped. With it a Codex agent in a worktree cannot commit, because the worktree's own git
folder is read-only in the sandbox, and it cannot use `codex-job`, which Fitz's Codex config tells it to use for long
commands. Adding the git folder with `--add-dir` did not help.

Also measured: with Fitz's Codex `developer_instructions`, a real agent ran a 100 s command through `codex-job` and ended
its turn to wait, even though its task said not to. swarm nudged it, it ended its turn again, and it was closed with no
result. So swarm replaces `developer_instructions` for Codex agents, for that session only, and tells every agent to stay
in its turn until it has delivered (inferred fix). His config is not changed.

## Scripts that cannot be resumed

Stated by Fitz on 2026-11-06: `swarm run` and `swarm resume` keep refusing a script that fails the determinism scan, such
as one using `Date.now()`, since it would break resume. The other choice, warning and running anyway, was offered and declined.

## UI: Companion

Stated by Fitz on 2026-11-06: the Companion design wins the tournament. Source and screenshots are in
`~/.local/share/agent-work/herdr-dynamic-workflows-ui/cand/companion/`. Which ideas to take from the other two is still to
be decided. Comparison page: https://claude.ai/artifact/DrAGdNkEhqt4abPiUqQ5aL
Stated by Fitz on 2026-11-06: no ideas are taken from the other two designs. The trigger is the skill: `/swarm` in Claude
Code, `$swarm` in Codex, with no keyword.

Built into `ui/companion/` on 2026-11-06 from the tournament source, without its type files, with these
changes (inferred fixes, no redesign): the bar asks `swarm paths --json` for the runs folder instead of
guessing `$XDG_STATE_HOME` with `sh -c`; a new run's pane is sized to 220 px in the same tick as the split,
so it no longer opens at half the tab and then shrinks; a pane being dismissed no longer resizes itself
after it is gone (it showed "layout.resize failed"); key commands split only at the first colon, so labels
such as `review:codex` work; Retry is offered on an agent in `error`, where `swarm retry` works, and no
longer on a failed one, where it always refused; the start popup's list height fits rows with phases.
The install script takes `--base` (the layout to extend), switches layouts only when the window shows that
base, binds ctrl-shift-s only with `--key`, under `global` so it works in any layout (stated by Fitz on 2026-11-06; an edited `keys.json` stops receiving new default keys), refuses
links and `~/Bahamut`, and has `--uninstall` and `--dry-run`. Exercised in an isolated window with keys
sent to that window only and with `herdr-app do swarm.*` commands; see ui/companion/README.md.
