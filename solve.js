// solve.js — a fast drop-in replacement for makefun-diff 1.0.0.
//
// run({ old, new }) returns the reference's patch string, byte for byte:
//
//   makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I
//   @ os ol ns nl            (one per hunk)
//   = kept line / - deleted line / + inserted line, "%" after a line that
//   ends its text without a newline.
//
// The edit script is the reference's: longest common prefix of lines, then
// the longest common suffix of what is left, then Myers's greedy search over
// the middle — furthest point per diagonal, a deletion winning every tie,
// no diagonal pruned — with hunks of 3 context lines, runs at most 6 kept
// lines apart sharing a hunk, deletions listed before insertions in a run.
//
// Where the speed comes from (the reference walks the same search carrying a
// linked list of path objects per diagonal):
//   * the search keeps one Int32Array of furthest points per diagonal and a
//     compact snapshot of it per edit count, then walks the winning path
//     backwards — no object is allocated anywhere in the search, and the
//     furthest point after an edit is just the better of the two candidate
//     scores plus one, so the hot loop is a handful of integer operations;
//   * lines are compared as strings only where the search actually looks at
//     them — the opening snakes and the common prefix and suffix — never
//     inside the diagonal loop;
//   * the patch is assembled from the runs directly, as the reference does.
//
// Nothing is kept between calls: each run() starts from fresh tables.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/** Sentinel for "no path reaches this diagonal" in the furthest arrays. */
const DEAD = -2147483648;

/** A text's lines: cut after every "\n"; a trailing piece without one is a line too. */
function splitLines(text) {
  const lines = [];
  const len = text.length;
  let start = 0;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(text.slice(start));
      break;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}

/**
 * The edit runs of A[a0..a1) into B[b0..b1) (line strings), as
 * [kind, count] pairs with kind '=' (keep), '-' (delete) or '+' (insert),
 * in order — exactly the runs the reference's search settles on.
 */
function middleRuns(A, a0, a1, B, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0 && m === 0) return [];

  const maxD = n + m;
  const off = maxD + 1;
  const V = new Int32Array(2 * maxD + 3).fill(DEAD);

  // snaps[d] holds the furthest old position (last old line consumed, -1
  // for none, DEAD for unreachable) of every diagonal -d..d after d edits.
  const snaps = [];

  // d = 0: the path is the opening run of equal lines alone.
  let x = 0;
  while (x < n && x < m && A[a0 + x] === B[b0 + x]) x++;
  V[off] = x - 1;
  snaps.push(Int32Array.of(x - 1));

  let D = -1;
  if (x >= n && x >= m) {
    D = 0;
  } else {
    for (let d = 1; d <= maxD && D < 0; d++) {
      for (let k = -d, idx = off - d; k <= d; k += 2, idx += 2) {
        const rem = V[idx - 1];
        const add = V[idx + 1];
        // Each candidate scores the old position it reaches before its
        // edit's own step: the deletion's is one past its path's end, the
        // insertion's is its path's end; an impossible candidate scores -2.
        // The reference takes the candidate further into the old text, the
        // deletion on a tie — and since either step lands one past its
        // score, the furthest point here is the better score plus one,
        // whichever candidate earned it (the walk back re-derives which).
        const delScore = rem !== DEAD && rem + 1 < n ? rem + 1 : -2;
        const insScore = add !== DEAD && add - k < m ? add : -2;
        if (delScore === -2 && insScore === -2) {
          V[idx] = DEAD;
          continue;
        }
        let xp = (delScore >= insScore ? delScore : insScore) + 1; // old lines consumed
        let yp = xp - k; // new lines consumed
        while (xp < n && yp < m && A[a0 + xp] === B[b0 + yp]) {
          xp++;
          yp++;
        }
        V[idx] = xp - 1;
        if (xp >= n && yp >= m) {
          D = d;
          break;
        }
      }
      if (D < 0) snaps.push(V.slice(off - d, off + d + 1));
    }
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');

  // Walk the winning path backwards from (n, m): at each edit count, the
  // predecessor is chosen by the same furthest-with-deletion-tie rule read
  // off the snapshot of the count before; the run of equal lines between
  // that edit and this point is then whatever the arithmetic leaves (never
  // re-measured by comparing lines — with repeated lines, a line just
  // before the run can equal its neighbour and blur where the edit sits).
  const pieces = []; // [kind, count], gathered last-first
  let cx = n;
  let cy = m;
  for (let d = D; d >= 1; d--) {
    const k = cx - cy;
    const prev = snaps[d - 1];
    const rem = k >= 2 - d ? prev[k - 1 + (d - 1)] : DEAD;
    const add = k <= d - 2 ? prev[k + 1 + (d - 1)] : DEAD;
    const canRem = rem !== DEAD && rem + 1 < n;
    const canAdd = add !== DEAD && add - k < m;
    const byDel = canRem ? rem + 1 : -2;
    const byIns = canAdd ? add : -2;
    if (byDel >= byIns) {
      // A deletion led here: after it the path stood at (rem + 2, rem + 2 - k).
      if (cx > rem + 2) pieces.push(['=', cx - (rem + 2)]);
      pieces.push(['-', 1]);
      cx = rem + 1;
      cy = cx - (k - 1);
    } else {
      // An insertion led here: after it the path stood at (add + 1, add + 1 - k).
      if (cx > add + 1) pieces.push(['=', cx - (add + 1)]);
      pieces.push(['+', 1]);
      cx = add + 1;
      cy = cx - (k + 1);
    }
  }
  if (cx > 0) pieces.push(['=', cx]);

  // Reverse into order, merging neighbours of a kind (the reference's path
  // components merge the same way: a zero-length run of equals between two
  // edits of a kind leaves one component, not two).
  const runs = [];
  for (let i = pieces.length - 1; i >= 0; i--) {
    const kind = pieces[i][0];
    const count = pieces[i][1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** One line as the patch writes it: op, the line, and "%" when it had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push(['=', prefix]);
  const mid = middleRuns(a, prefix, n - suffix, b, prefix, m - suffix);
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push(['=', suffix]);

  // The change runs: stretches of deletions and insertions between kept
  // lines, each at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    const kind = r[0];
    const count = r[1];
    if (kind === '=') {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === '-') {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
