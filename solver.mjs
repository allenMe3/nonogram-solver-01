// Nonogram solver — my own implementation, written from scratch for the
// make.fun nonogram-solver-01 bounty.
//
// Method: exact DP line solving (forward/backward placement tables) to a
// fixpoint, targeted probing, and depth-first search that branches on whole
// line placements when a line has few of them left, else on single cells.
// All budgets are counted in WORK (line solves), never in wall-clock time,
// so two runs on the same set write byte-identical outputs.
//
// Cell values: 0 unknown, 1 filled, 2 empty.
export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

const CAP = 1000000; // placement-count saturation

export function makePuzzle(width, height, rows, cols) {
  return { width, height, rows, cols };
}

/** A line's block lengths for a solved grid (used by verify only). */
export function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

export function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) if (!same(lineClue(Array.from({ length: H }, (_, y) => grid[y * W + x])), cols[x])) return false;
  return true;
}

/**
 * Scratch buffers for one puzzle, reused across every line solve so the hot
 * loop allocates nothing. Sized by the puzzle's max line length and max
 * block count.
 */
export class Scratch {
  constructor(maxLen, maxBlocks) {
    this.L = maxLen;
    this.K = maxBlocks;
    this.line = new Int8Array(maxLen);
    this.out = new Int8Array(maxLen);
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.cnt = new Int32Array((maxBlocks + 1) * (maxLen + 1));
    // Float64 forward/backward placement-count tables for marginals.
    this.fwdF = new Float64Array((maxBlocks + 1) * (maxLen + 1));
    this.bwdF = new Float64Array((maxBlocks + 1) * (maxLen + 2));
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
    this.prefF = new Int32Array(maxLen + 1);
    this.prefE = new Int32Array(maxLen + 1);
  }
}

/**
 * One line solved exactly: `line` (cells) against `clue`. Writes the cells
 * every consistent placement agrees on into `out` (UNKNOWN where they
 * disagree) and returns true; returns false when no placement fits.
 * Uses forward/backward DP tables in scratch `sc`.
 */
export function solveLine(line, clue, out, sc) {
  const L = line.length;
  const k = clue.length;
  const { fwd, bwd, canEmpty, fillMark, prefF, prefE } = sc;
  prefF[0] = 0;
  prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const W1 = L + 1;
  // fwd[j*(L+1)+i]: blocks 0..j-1 fit inside [0,i).
  // fwd[j][0] is read (i=1 step) but never written by the recurrence — it is
  // always 0 (no blocks fit in an empty prefix); clear it explicitly because
  // the scratch is shared across calls with different L/k.
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  // bwd[j*(L+2)+i]: blocks j..k-1 fit inside [i,L).
  const W2 = L + 2;
  // bwd[j][L] is read (i=L-1 step) but never written by the recurrence — it
  // is always 0 for j<k (blocks remain but no cells left); clear explicitly,
  // the scratch is shared across calls with different L/k.
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2, next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  canEmpty.fill(0, 0, L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const fbase = j * W1, bbase = (j + 1) * W2;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[fbase + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[bbase + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canF = run > 0;
    const canE = canEmpty[c] === 1;
    if (!canF && !canE) return false;
    out[c] = canF && canE ? UNKNOWN : canF ? FILLED : EMPTY;
  }
  return true;
}

/** Number of placements of `clue` in `line` consistent with its known cells, saturated at CAP. */
export function countPlacements(line, clue, sc) {
  const L = line.length;
  const k = clue.length;
  const { cnt, prefF, prefE } = sc;
  prefF[0] = 0;
  prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const W1 = L + 1;
  // cnt[j][0] is read (i=1 step) but never written — always 0; clear it, the
  // scratch is shared across calls with different L/k.
  for (let j = 1; j <= k; j++) cnt[j * W1] = 0;
  for (let i = 0; i <= L; i++) cnt[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let n = 0;
      if (cnt[base + i - 1] > 0 && line[i - 1] !== FILLED) n += cnt[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) { if (cnt[s] > 0) n += cnt[s]; }
        else if (s >= 1 && line[s - 1] !== FILLED && cnt[prev + s - 1] > 0) n += cnt[prev + s - 1];
      }
      cnt[base + i] = n >= CAP ? CAP : n;
    }
  }
  return cnt[k * W1 + L];
}

/**
 * Per-cell fill marginals for one line: {total, fill} where total is the
 * number of placements of `clue` consistent with `line`, and fill[c] is the
 * number of those placements in which cell c is filled. Counts are float64
 * (ratios are what matter). Returns total 0 when the line is contradictory.
 * Same DP as solveLine but counting: fwdF[j][i] = ways to place the first j
 * blocks in [0,i); bwdF[j][i] = ways to place blocks j..k-1 in [i,L).
 * The [j][0] / [j][L] boundary cells are cleared explicitly (shared scratch).
 */
export function lineMarginals(line, clue, sc) {
  const L = line.length;
  const k = clue.length;
  const { fwdF, bwdF, prefF, prefE } = sc;
  prefF[0] = 0;
  prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const W1 = L + 1;
  for (let j = 1; j <= k; j++) fwdF[j * W1] = 0;
  for (let i = 0; i <= L; i++) fwdF[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1, prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let n = 0;
      if (line[i - 1] !== FILLED) n += fwdF[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) n += fwdF[s];
        else if (s >= 1 && line[s - 1] !== FILLED) n += fwdF[prev + s - 1];
      }
      fwdF[base + i] = n;
    }
  }
  const total = fwdF[k * W1 + L];
  if (total === 0) return { total: 0, fill: null };
  const W2 = L + 2;
  for (let j = 0; j < k; j++) bwdF[j * W2 + L] = 0;
  for (let i = 0; i <= L; i++) bwdF[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2, next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let n = 0;
      if (line[i] !== FILLED) n += bwdF[base + i + 1];
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) n += bwdF[k * W2 + e];
        else if (e < L && line[e] !== FILLED) n += bwdF[next + e + 1];
      }
      bwdF[base + i] = n;
    }
  }
  const fill = new Float64Array(L);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwdF[s] : (s >= 1 && line[s - 1] !== FILLED ? fwdF[j * W1 + s - 1] : 0);
      if (left === 0) continue;
      const e = s + len;
      const right = j === k - 1 ? bwdF[k * W2 + e] : (e < L && line[e] !== FILLED ? bwdF[(j + 1) * W2 + e + 1] : 0);
      if (right === 0) continue;
      const w = left * right;
      for (let c = s; c < e; c++) fill[c] += w;
    }
  }
  return { total, fill };
}

/** Enumerate up to `limit` placements of `clue` in `line` (block start lists). */
export function enumPlacements(line, clue, limit) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const starts = new Int32Array(k);
  // minSpan[j]: length blocks j..k-1 need, separators included.
  const minSpan = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) minSpan[j] = minSpan[j + 1] + clue[j] + 1;
  minSpan[k] = 0;
  const rec = (j, pos) => {
    if (out.length >= limit) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(Array.from(starts));
      return;
    }
    const len = clue[j];
    const lastStart = L - (minSpan[j] - 1);
    for (let s = pos; s <= lastStart && out.length < limit; s++) {
      if (s > pos && line[s - 1] === FILLED) break;
      let ok = true;
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
      if (!ok) { if (line[s] === FILLED) break; continue; }
      if (s + len < L && line[s + len] === FILLED) { if (line[s] === FILLED) break; continue; }
      starts[j] = s;
      rec(j + 1, s + len + 1);
      if (line[s] === FILLED) break;
    }
  };
  rec(0, 0);
  return out;
}

/**
 * Line solving to a fixpoint on `grid` (changed in place). `dirtyRows` /
 * `dirtyCols` (Uint8Array, 1 = solve this line) default to all dirty.
 * Returns {status: 'solved'|'stuck'|'contradiction', work} — work is the
 * number of line solves spent; it stops at `budget` with 'stuck'.
 */
export function propagate(p, grid, sc, budget, dirtyRows, dirtyCols) {
  const { width: W, height: H, rows, cols } = p;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  let work = 0;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        sc.line[x] = grid[y * W + x];
        if (sc.line[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(sc.line.subarray(0, W), rows[y], sc.out, sc)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (sc.out[x] !== sc.line[x]) {
          grid[y * W + x] = sc.out[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        sc.line[y] = grid[y * W + x];
        if (sc.line[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(sc.line.subarray(0, H), cols[x], sc.out, sc)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (sc.out[y] !== sc.line[y]) {
          grid[y * W + x] = sc.out[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(p, grid) ? 'solved' : 'contradiction', work };
}

/** Line solving with one cell set, on a copy. */
function trial(p, grid, cell, value, sc, budget) {
  const g = grid.slice();
  g[cell] = value;
  const { width: W, height: H } = p;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = propagate(p, g, sc, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place): each cell of `cells` (in the given
 * order) tried filled and empty (propagation only); a value that contradicts
 * is ruled out, the cells both trials agree on are set, and a trial that
 * solves the puzzle is adopted. Bounded by `budget` work.
 * Returns {status, work}.
 */
export function probeCells(p, grid, sc, budget, cells) {
  let work = 0;
  for (const cell of cells) {
    if (work >= budget) return { status: 'stuck', work };
    if (grid[cell] !== UNKNOWN) continue;
    const a = trial(p, grid, cell, FILLED, sc, budget - work);
    work += a.work;
    if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved', work }; }
    if (work >= budget) return { status: 'stuck', work };
    const b = trial(p, grid, cell, EMPTY, sc, budget - work);
    work += b.work;
    if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return { status: 'solved', work }; }
    if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
    if (a.status === 'contradiction') { grid.set(b.grid); }
    else if (b.status === 'contradiction') { grid.set(a.grid); }
    else {
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = a.grid[i];
          changed = true;
        }
      }
      if (changed) {
        const rr = propagate(p, grid, sc, budget - work);
        work += rr.work;
        if (rr.status !== 'stuck') return { status: rr.status, work };
      }
    }
    if (work >= budget) return { status: 'stuck', work };
  }
  return { status: 'stuck', work };
}

/** All unknown cells of `grid`, row-major. */
export function allUnknown(grid) {
  const out = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) out.push(i);
  return out;
}

/** Unknown cells of the lines with the fewest unknowns (up to `maxPerLine` each), most constrained first. */
export function constrainedUnknown(p, grid, maxPerLine) {
  const { width: W, height: H } = p;
  const order = [];
  for (let y = 0; y < H; y++) {
    const cells = [];
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) cells.push(y * W + x);
    if (cells.length > 0 && cells.length <= maxPerLine) order.push(cells);
  }
  for (let x = 0; x < W; x++) {
    const cells = [];
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) cells.push(y * W + x);
    if (cells.length > 0 && cells.length <= maxPerLine) order.push(cells);
  }
  order.sort((a, b) => a.length - b.length);
  return order.flat();
}

/** Deterministic LCG (fixed seed) — the only randomness, for restarts. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Depth-first search for one solution, within `budget` work, starting from
 * `start` (a grid already propagated/probed). `seed` varies the
 * tie-breaking across restarts (deterministic).
 * Returns {grid|null, work, complete}.
 */
export function search(p, budget, seed, sc, start) {
  const { width: W, height: H } = p;
  let work = 0;
  let out = false;
  let solution = null;
  const rnd = lcg(seed);
  const flip = seed % 2 === 1; // alternate the first value tried across restarts

  // The branch line: among the K lines with the fewest unknown cells, the
  // one with the fewest placements (>1, capped). Placement counts are only
  // computed for those K lines, keeping each node cheap.
  const chooseBranch = (grid) => {
    const cands = [];
    for (let y = 0; y < H; y++) {
      let n = 0, first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0) cands.push({ n, isRow: true, index: y, first });
    }
    for (let x = 0; x < W; x++) {
      let n = 0, first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0) cands.push({ n, isRow: false, index: x, first });
    }
    cands.sort((a, b) => a.n - b.n);
    const K = Math.min(8, cands.length);
    let bestCount = Infinity;
    let best = null;
    for (let i = 0; i < K; i++) {
      const c = cands[i];
      const len = c.isRow ? W : H;
      const clue = c.isRow ? p.rows[c.index] : p.cols[c.index];
      for (let t = 0; t < len; t++) sc.line[t] = c.isRow ? grid[c.index * W + t] : grid[t * W + c.index];
      const cnt = countPlacements(sc.line.subarray(0, len), clue, sc);
      work += 1;
      if (cnt > 1 && cnt < bestCount) { bestCount = cnt; best = c; }
    }
    if (best && bestCount <= 64) {
      const len = best.isRow ? W : H;
      const clue = best.isRow ? p.rows[best.index] : p.cols[best.index];
      for (let t = 0; t < len; t++) sc.line[t] = best.isRow ? grid[best.index * W + t] : grid[t * W + best.index];
      const placements = enumPlacements(sc.line.subarray(0, len), clue, 64);
      if (placements.length > 1 && placements.length === bestCount) {
        return { kind: 'place', isRow: best.isRow, index: best.index, placements, clue };
      }
    }
    if (best) {
      // Marginal branching: on the most constrained line, split the unknown
      // cell whose fill probability is closest to 1/2 (most informative),
      // trying the more likely value first. Near-ties are broken by the
      // seeded RNG so restarts explore different orders.
      const len = best.isRow ? W : H;
      const clue = best.isRow ? p.rows[best.index] : p.cols[best.index];
      for (let t = 0; t < len; t++) sc.line[t] = best.isRow ? grid[best.index * W + t] : grid[t * W + best.index];
      const { total, fill } = lineMarginals(sc.line.subarray(0, len), clue, sc);
      work += 2;
      if (total > 0 && fill) {
        let bestScore = Infinity;
        for (let t = 0; t < len; t++) {
          const cell = best.isRow ? best.index * W + t : t * W + best.index;
          if (grid[cell] !== UNKNOWN) continue;
          const score = Math.abs(fill[t] / total - 0.5);
          if (score < bestScore) bestScore = score;
        }
        const tied = [];
        for (let t = 0; t < len; t++) {
          const cell = best.isRow ? best.index * W + t : t * W + best.index;
          if (grid[cell] !== UNKNOWN) continue;
          const m = fill[t] / total;
          if (Math.abs(m - 0.5) <= bestScore + 0.02) tied.push({ cell, m });
        }
        if (tied.length > 0) {
          const pick = tied[Math.floor(rnd() * tied.length)];
          return { kind: 'cell', cell: pick.cell, first: pick.m >= 0.5 ? FILLED : EMPTY };
        }
      }
    }
    return { kind: 'cell', cell: cands[0].first, first: flip ? EMPTY : FILLED };
  };

  const applyPlacement = (grid, isRow, index, starts, clue) => {
    const g = grid.slice();
    if (isRow) {
      for (let x = 0; x < W; x++) g[index * W + x] = EMPTY;
      for (let j = 0; j < clue.length; j++) {
        for (let i = 0; i < clue[j]; i++) g[index * W + starts[j] + i] = FILLED;
      }
    } else {
      for (let y = 0; y < H; y++) g[y * W + index] = EMPTY;
      for (let j = 0; j < clue.length; j++) {
        for (let i = 0; i < clue[j]; i++) g[(starts[j] + i) * W + index] = FILLED;
      }
    }
    return g;
  };

  const visit = (grid) => {
    if (out || solution) return;
    const r = propagate(p, grid, sc, budget - work);
    work += r.work;
    if (work > budget) { out = true; return; }
    if (r.status === 'contradiction') return;
    if (r.status === 'solved') { solution = grid; return; }
    // Node-level probing on the most constrained lines (cheap, and it often
    // settles the node without branching). Bounded by remaining budget.
    // probeCells leaves the grid at a fixpoint, so no re-propagate is needed.
    if (budget - work > 200) {
      const pr = probeCells(p, grid, sc, Math.min(budget - work, 4000), constrainedUnknown(p, grid, 24));
      work += pr.work;
      if (work > budget) { out = true; return; }
      if (pr.status === 'solved') { solution = grid; return; }
      if (pr.status === 'contradiction') return;
    }
    const branch = chooseBranch(grid);
    if (work > budget) { out = true; return; }
    if (branch.kind === 'place') {
      const order = branch.placements.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      for (const oi of order) {
        visit(applyPlacement(grid, branch.isRow, branch.index, branch.placements[oi], branch.clue));
        if (out || solution) return;
      }
    } else {
      const values = branch.first === FILLED ? [FILLED, EMPTY] : [EMPTY, FILLED];
      for (const v of values) {
        const g = grid.slice();
        g[branch.cell] = v;
        visit(g);
        if (out || solution) return;
      }
    }
  };

  visit(start.slice());
  return { grid: solution, work, complete: !out };
}

/**
 * Solve one puzzle within `budget` work: propagate, bounded probing, then
 * DFS with deterministic restarts from the probed grid.
 * Returns {grid, solved, work}.
 */
export function solvePuzzle(p, budget) {
  const maxLen = Math.max(p.width, p.height);
  let maxBlocks = 0;
  for (const c of [...p.rows, ...p.cols]) maxBlocks = Math.max(maxBlocks, c.length);
  const sc = new Scratch(maxLen, maxBlocks);
  let totalWork = 0;
  const grid = new Int8Array(p.width * p.height);
  // Round 1: propagate + bounded probing (25% of the budget).
  let r = propagate(p, grid, sc, budget);
  totalWork += r.work;
  if (r.status === 'solved') return { grid, solved: true, work: totalWork };
  if (r.status === 'contradiction') return { grid, solved: false, work: totalWork };
  const probeBudget = Math.floor(budget * 0.25);
  r = probeCells(p, grid, sc, probeBudget, allUnknown(grid));
  totalWork += r.work;
  if (r.status === 'solved') return { grid, solved: true, work: totalWork };
  if (r.status === 'contradiction') return { grid, solved: false, work: totalWork };
  // Round 2+: DFS restarts from the probed grid, each with a share of what is left.
  const restarts = 4;
  let remaining = budget - totalWork;
  for (let s = 0; s < restarts && remaining > 0; s++) {
    const share = s === restarts - 1 ? remaining : Math.floor(remaining / 2);
    const sr = search(p, share, 12345 + s * 7919, sc, grid);
    totalWork += sr.work;
    remaining -= sr.work;
    if (sr.grid) return { grid: sr.grid, solved: true, work: totalWork };
    if (sr.complete) break;
    if (remaining <= 0) break;
  }
  return { grid, solved: false, work: totalWork };
}
