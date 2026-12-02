# Nonogram Solver — make.fun bounty entry

A from-scratch Nonogram solver for the make.fun
`nonogram-solver-01-run-20261202` bounty ($150, 50 places). Node 22,
standard library only, no network, no clock reads — every budget is counted
in **work** (line solves), never in wall-clock time, so two runs on the same
input write byte-identical outputs.

## How it works (`solver.mjs`)

- **Exact DP line solving.** Each row/column is solved by a forward/backward
  placement DP that intersects all placements consistent with the known
  cells, settling forced cells. Iterated to a fixpoint over rows and columns.
- **Probing.** Each unknown cell is tried filled and empty (propagation
  only); a value that contradicts is ruled out, and cells both trials agree
  on are set. At the root this runs over all unknown cells; inside search it
  runs on the most constrained lines.
- **Depth-first search.** When propagation stalls, the search branches on the
  line with the fewest remaining placements (whole-line placement branching
  when a line has ≤ 64 placements), otherwise on the single cell whose
  **fill marginal** (fraction of the line's placements in which it is filled,
  from a forward/backward counting DP) is closest to 1/2 — the most
  informative split — trying the more likely value first. Deterministic
  restarts (fixed-seed LCG tie-breaking) share the remaining work budget.

## Layout

- `main.ts` — entry point. Reads `/input/<id>/puzzle.txt` for every
  instance, writes `/output/<id>/solution.txt` (`#` filled, `.` empty).
  Input/output directories are overridable with `MAKEFUN_INPUT_DIR` /
  `MAKEFUN_OUTPUT_DIR`.
- `solver.mjs` — the solver (line DP, probing, marginals, DFS).

## Work budgets (per puzzle, by size)

- ≤ 30 a side: 20,000 line solves
- ≤ 50 a side: 200,000 line solves
- ≤ 70 a side: 150,000 line solves (capped — see below)

## Verification

Practice set (kit `grade-local --driver process`): **6,000 / 10,000**
— i001–i006 solved and verified; the house baseline `line-guess 1.0.0`
scores **2,000 / 10,000** on the same set (only i001, i003). Slowest
execution ~20 s of the 60 s wall budget; two runs reproduce byte for byte.

The four 60–70 puzzles are random dense grids (planted density ~0.5) on
which line solving alone settles almost nothing (2 of ~4,000 cells) and a
single guess settles ~2 cells and never contradicts, so plain DFS has no
pruning and cannot finish them inside any reasonable budget — the kit's own
reference search fails them too. Stronger methods were tried and measured
on i007 and did not crack it either: marginal-guided branching, greedy
line placement by perpendicular marginals (contradicts), simulated
annealing (plateaus at energy ~174), block coordinate descent (plateaus
~300), and belief-propagation-guided DFS (its most confident cells are
~94% accurate and it descends cleanly to depth ~320, but stalls at depth
~383 with 2,587 cells still unknown). The large tier is therefore capped
at 150,000 work so the set stays near 20 s wall time instead of burning
the budget for no points. A stress test on 6 freshly generated 60–70
puzzles (kit generator, line solving confirmed stuck on all of them)
ran clean with no crashes and max 4.5 s per puzzle, 0/6 solved — the
limitation is systematic to this puzzle family, not specific to the
practice instances.
