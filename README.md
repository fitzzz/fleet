<a href="https://fitzzz.github.io/fleet/"><picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/hero-light.png">
  <img src=".github/assets/hero-dark.png" alt="Command a Fleet of agents. Unleash multiple models across reasoning levels. It's Claude Ultracode across harnesses in Herdr." width="100%">
</picture></a>

<p align="center">
  <a href="https://fitzzz.github.io/fleet/">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#write-a-workflow">Write a workflow</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

Give your agent a job that is too big for one conversation. It writes a workflow, and Fleet runs the agents in
parallel, each in its own live terminal. Your agent brings the work together and answers in the same conversation.

Works with **Claude Code**, **Codex**, **Antigravity CLI** and **Muse Code**. Any of them can lead, and all four can work
in one run.

## Install

You need Linux or macOS, Node.js 22 or later, npm, Git, [herdr-core](https://herdr.dev) and at least one of the four agent tools.
On macOS, Codex and Muse Code haven't been tested yet.

```sh
git clone https://github.com/fitzzz/fleet.git
cd fleet
./install.sh
```

Add `--no-app` if you don't use the Herdr app, or `--dry-run` to see every change first. `./install.sh --uninstall`
removes what it added.

Then ask your agent:

```text
/fleet review my last commit from three angles
```

In Codex, type `$fleet` instead of `/fleet`.

## How it works

<p align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/how-light.png">
  <img src=".github/assets/how-dark.png" alt="You type one line. Claude Code, Codex, Antigravity and Muse Code work at once, check each other and return one verified report." width="620">
</picture>
</p>

1. **Ask your usual agent.** Type `/fleet` and your task. It writes the workflow and starts it.
2. **Step in when you want.** Open any agent's terminal to read along or give it a new instruction.
3. **Get the result where you started.** Your agent replies in the same conversation.

## What to give it

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/build-light.png">
  <img src=".github/assets/build-dark.png" alt="A large build in three waves: four agents build in parallel, one integrates, one reviews, one fixes and one verifies." width="100%">
</picture>

| Job | What the agents do |
|---|---|
| **Research** | Five models answer the same hard question alone. A sixth ranks the answers and writes one plan. |
| **Large build** | One agent plans. Focused agents build the parts in parallel, then others integrate, review, fix and verify. |
| **Migration** | Each agent converts one module in its own worktree. Another compares the old and new behavior. |
| **Root cause** | Every model reads the same logs and finds something different. A test agent reproduces the bug. |
| **Designs** | Four agents design the same screen. One judge picks without knowing who made which. |

## Write a workflow

Your agent writes these for you. They are plain JavaScript, so you can read, change and save them.

```js
export const meta = { name: 'two-views', description: 'Two tools review the same change' };

const reviews = await parallel([
  () => agent('Review the last commit for bugs.', { label: 'claude', runner: 'claude', effort: 'high' }),
  () => agent('Review the last commit for bugs.', { label: 'codex', runner: 'codex', effort: 'high' }),
]);

const found = JSON.stringify(reviews);
return agent(`Keep only the findings that hold up: ${found}`, { label: 'judge', runner: 'claude' });
```

```sh
fleet check two-views.js         # look for mistakes without running it
fleet run two-views.js --wait    # run it and print the result
fleet watch <run>                # follow a run in the terminal
fleet resume <run>               # carry on a stopped run; finished agents are not run again
fleet save <run> --name review   # keep it, then: fleet run review
```

`fleet --help` lists every command. `fleet --skill` prints the reference agents use to write workflows.

## What Fleet takes care of

- **Any mix.** Choose the tool, model and reasoning level for each agent.
- **Recovery.** An agent that stalls or loses its terminal is started again. One that hits a usage limit waits for the
  reset or moves to another account you've set up.
- **Permissions.** When an agent stops at a permission prompt, your lead agent sees it and answers for that one command.
- **Parallel edits.** Give agents their own Git worktrees so they can change the same repository at once.
- **Changes on the fly.** Edit the steps of a running workflow that have not started yet.
- **A live view.** In the Herdr app, a run appears under your agent's terminal. Click an agent to open it.

## Documentation

| Guide | Read it to |
|---|---|
| [Ultracode across models](https://fitzzz.github.io/fleet/ultracode-across-models/) | Run Ultracode-style workflows with any mix of the four tools |
| [Claude Code with Codex](https://fitzzz.github.io/fleet/claude-code-and-codex/) | Have one write a change and the other review it |
| [Git worktrees](https://fitzzz.github.io/fleet/git-worktrees/) | Let several agents edit one repository at the same time |
| [Workflow patterns](https://fitzzz.github.io/fleet/workflow-patterns/) | Copy a pipeline, a merged review, a verification or a blind judge |
| [Recovery and resume](https://fitzzz.github.io/fleet/recovery-and-resume/) | Know what to do when an agent stalls or hits a usage limit |
| [What works in each tool](https://fitzzz.github.io/fleet/tools/) | See where the four tools differ |
| [Workflow reference](docs/AUTHORING.md) | Write workflows: the API, patterns and outcomes |
| [Install guide](docs/operations/install.md) | Set up several machines, update or migrate |
| [Operating runs](docs/operations/running.md) | Configure accounts and run state |
| [Recovery](docs/RECOVERY.md) | See what happens when an agent stalls, dies or hits a limit |
| [Tool support](docs/capabilities/matrix.md) | Compare what works in each agent tool |
| [Models](docs/operations/models.md) | Keep the model list current |
| [Herdr panel](ui/companion/README.md) | Use the panel and the Workflows button |
| [Design](docs/DESIGN.md) | Understand the internals and file formats |

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). An open-source product by [Fitz Blaku](https://x.com/fitzblaku).

<sub>Product names and logos show compatibility. Their makers do not endorse Fleet.</sub>
