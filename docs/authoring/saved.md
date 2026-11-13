## Saved workflows

Flat `.js` files, found in these directories with later ones winning: the package's `workflows/`,
`~/.config/swarm/workflows`, then `.claude/workflows` and `.herdr/workflows` from the filesystem root
down to the current directory. The name is `meta.name`. `swarm saved` lists them without executing
anything, flags a file whose stem differs from its name, and lists a broken file with its error; a
broken file never hides a good lower copy.

`swarm save <id> --name N` keeps a run's script for later, rewriting `meta.name` if needed. It goes to
your user directory, or to `.herdr/workflows` with `--project`, and refuses to overwrite without
`--force`. A name cannot end in `.js`: `swarm run x.js` reads a file path.
