// Nonogram solver entry for make.fun nonogram-solver-01-run-20261202.
//
// Method (solver.mjs, written from scratch): exact DP line solving to a
// fixpoint, targeted probing, and depth-first search that branches on whole
// line placements when a line has few of them left, else on single cells.
// Everything is budgeted by WORK (line solves), never by the wall clock, so
// two runs on the same set write byte-identical outputs.
//
// Work budget per puzzle, by size tier (calibrated on the practice set):
// small (<= 30 a side) 20,000, medium (<= 50) 200,000, large (<= 70) 150,000
// line solves. The large tier is capped because the four 60-70 puzzles are
// random dense grids on which search burns the whole budget without solving;
// capping keeps the whole set near 20 s wall time (a third of the 60 s limit)
// while the small/medium tiers keep their full budgets, which is what
// actually scores.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILLED, makePuzzle, solvePuzzle } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return makePuzzle(width, height, rows, cols);
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

function budgetFor(puzzle) {
  const side = Math.max(puzzle.width, puzzle.height);
  if (side <= 30) return 20000;
  if (side <= 50) return 200000;
  return 150000;
}

for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle, budgetFor(puzzle));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
