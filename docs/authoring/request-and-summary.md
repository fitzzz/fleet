**The request and the summary.** Always pass the person's request, in their own words, with
`--request "<what they asked>"`; swarm keeps it in `run.json`, with blank space at its two ends trimmed. The `<swarm:end>` message ends with a line
asking for the panel summary. After you read the result, run
`swarm summary <id> --launch <terminal> "<plain answer to the request>"` as that line gives it (`--launch` names the
launch it answers, so after a resume an answer to the earlier one is refused), then reply to the person as usual. Until a summary
arrives, or for a run with no lead, the panel shows the script's `report()` text (same rules), else one
or two short excerpts of the returned value; a stopped or failed run gets swarm's own sentences. Above
the text, swarm puts one status line such as `Done in 39s · 3 agents · 1 failed`.

The summary is what the person sees first in Herdr's swarm panel, so write it for them, not for a
program. Start from what they asked, the request you passed with `--request`, and work out what they
wanted to know or have done. Then answer that, in plain English, as briefly as you can while keeping
every detail that matters to them: the verdict, the number, the fix, the catch. Use technical terms only
when the task itself was technical, and even then as plainly as you can. No field names, no JSON, no
"the workflow returned". A caveat, a failure or a next step goes inside your sentences, not as a separate
labelled item. Do not report problems that did not happen: no "nothing failed" or "no issues found"
unless that absence is the answer they asked for. A few short sentences at most; a longer one is kept,
with a note to you.

| Asked | Summary |
|---|---|
| Review my last commit with a Claude and a Codex reviewer, tell me what they agree on | Both reviewers agree the commit is right: the quotes match the guidance word for word. Claude flagged one sentence that states the architects' reading as fact; it should say it's their reading. |
| Fix the bug in total.js and have it reviewed | Fixed: total.js skipped the first item in the cart. Both reviewers say the fix is right, but neither re-ran the tests. |
| Is total() right with prices like 0.10? | Not always: 3 × 0.10 comes out as 0.30000000000000004. Rounding to cents fixes every normal cart; only absurdly large quantities still go wrong. |
| Find the best one-line description of total() | Best line: 'Returns the cart total: each item's price times its quantity, or 0 for an empty list.' |
| (a run the person stopped) | You stopped this run. One agent had already failed 6 times without returning anything. Resume picks up from here. |


