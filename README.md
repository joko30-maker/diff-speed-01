[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/joko30-maker/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/joko30-maker/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# diff-speed-01 — a faster makefun-diff

An entry for make.fun's **diff-speed-01-run-20261126**: a drop-in
replacement for makefun-diff 1.0.0 that returns its patch, byte for byte,
for every input `{ old, new }`, in less CPU time.

- `solve.js` — the whole entry: `run(input)` interns each text's lines to
  integer ids, strips the common prefix and suffix, and runs Myers's greedy
  search (furthest point per diagonal, deletions winning ties, no pruning)
  over flat `Int32Array`s with a compact snapshot per edit count, then
  walks the winning path backwards and formats the patch (3 context lines,
  runs at most 6 kept lines apart sharing a hunk, `%` after a final line
  that has no newline). No objects are allocated inside the search, and no
  state is kept between calls.
- `main.ts` — the harness driver: reads `/input/cases.json`, answers each
  case with `run`, writes `/output/answers.json`.

Correctness is the gate: an answer differing from makefun-diff's on any
case ranks below every entry that matches, so the search reproduces the
reference's rule exactly — including its tie-break, which is where equal
edit scripts part ways.

Measured locally (this machine, Node 24; the contest runs Node 22 and
times CPU net of a do-nothing entry): on the kit's practice set the
official scorer passes all 4 cases, the answers are byte-identical to the
house baseline's own output, and `run` takes ≈560 ms of CPU against the
baseline's ≈1,270 ms — about **2.3× faster**. Differential testing against
the reference agrees on 5,437 randomized and edge cases (empty texts,
CRLF, missing final newlines, heavy line repetition, unicode), 20 fresh
draws from the competition's own case generator, and stress pairs
(disjoint 3,000-line texts, a reversed text, one change in 40,000 repeated
lines), with no mismatches.
