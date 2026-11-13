---
name: swarm-model-effectiveness-summary
description: Reprint the summary of how well each model does each kind of work, from swarm's current model data, as two tables (by area, with the start, step-up, cheap and does-not-pay picks and the strength of their evidence; and by model, with quality, speed, price and a one-line verdict). Use when the user invokes /swarm-model-effectiveness-summary ($swarm-model-effectiveness-summary), or asks for the model effectiveness summary, the model summary table or the latest model results by area. Not for choosing a model for one step (that is in `swarm --skill`) and not for gathering new data (that is /swarm-model-research).
---

# swarm-model-effectiveness-summary

This reprints the two tables of the model guide's summary with the latest results, from swarm's committed model data
(`models/picks.json`, `models/measures.json`, `models/catalog.json`). It reads only. It changes no file and starts no
agent.

## 1. Get the tables

```
swarm models --summary
```

It prints a header line with the dates of the picks and of the data, the tables **By area** and **By model**, all
values filled from the data. If it fails (a missing `models/` file, an unknown option), say what it printed and stop.
Never build the tables from memory, from an earlier summary or from the guide's prose.

## 2. Print them

Print the header line, then both tables as the command printed them: the same rows, in the same order, and every
value unchanged. You may shorten a cell's wording, but never drop or change a number, a model or an effort in it.
If the command printed a line saying the picks are older than the data, print it above the tables.

Then add one column to the end of **By model**: **Verdict**. For each row, write one line from that row and the
**By area** table only:

- Compare the model with `Opus 5.5` at medium, the default, on quality, speed and price, in the table's numbers ("96%
  of Opus for about 1/7 of the price"). Use the kinds in its **Picked for** and **Doesn't pay for** cells, and an
  area's numbers where that area names the model.
- Say what the numbers show, nothing else. Do not add a fact the tables do not hold: no list price, plan quota,
  release date or reputation. Where a quality is at an effort other than medium, say so.
- The last row, of models with no score, reads "Unknown, not good."

Label the verdict column as yours: put "Verdict (the lead's reading of the numbers above)" in its header.

`swarm models --summary --json` gives the same data as JSON. `swarm models --kind <kind>` shows one area's boards
cell by cell, with the rows each value comes from, for a question about one area.
