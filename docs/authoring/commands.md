**Commands for a run.**

```sh
swarm status <id> [--json]    # phases, agents, logs, whether the end message arrived
swarm watch <id>              # live text view
swarm result <id>             # the value
swarm summary <id> "<text>"   # your plain answer to the request, shown in the panel
swarm stop <id>               # ends all agents, status killed, resumable
swarm skip <id> <index>       # that agent() returns null
swarm retry <id> <index>      # restart that agent with the same key
swarm approve <id> <index>    # answer Yes, once, to the permission prompt it waits on
swarm deny <id> <index> [reason]  # answer No; the reason goes to the agent, which does it another way
swarm resume <id> [--script path] [--wait] [--json]   # keeps the first launch's --request, --args, --cwd, --concurrency, --keep-agents
swarm rerun <id>              # the panel's Re-run: types /swarm or $swarm <request> into the lead again
swarm check <path> [--all]    # meta and determinism scan, runs nothing; advice on stderr
swarm save <id> [--name N] [--user|--project]
swarm saved                   # what can be run by name
swarm profiles
swarm models                  # the model ids, efforts, tiers and spoken names of each runner
swarm models --summary        # each kind's picks, and each model's score, dollars and minutes; /swarm-model-effectiveness-summary prints it
swarm <command> --help        # that command's options; also swarm help <command>
```

