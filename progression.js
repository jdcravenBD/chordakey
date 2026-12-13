// Progression builder: the harmony rules behind Generate. Pure: no app state, no chord names.
// It never picks from a list of stored progressions: it walks from chord to chord by how strongly one chord leads to
// the next, many times over, scores each result by the rules below and picks one of the best at random.
//
// nodes: the chords to pick from, one per root: { pc (semitones above the key note), deg (scale degree 0–6, or null
//   when the scale has no 7 degrees), borrowed, dim, weight, char (a chord that gives the mode its colour) }.
//   The app turns each node into its triad or 7th afterwards.
// style: 'major' / 'minor' = scales with a classic pull home (home → away → tension → home), using the tables below;
//   'free' = modes and every other scale: strong root moves (4ths, 5ths and steps) between the chords that fit.

// How strongly one chord leads to another, by scale degree (row = from, column = to). Major: I ii iii IV V vi vii°.
const MAJOR = [
  [0, 2, 1, 3, 2.5, 2.5, 0.3],      // I   → IV, V, vi, ii…
  [0.3, 0, 0.4, 0.8, 4, 0.5, 1],    // ii  → V
  [0.3, 0.8, 0, 2.5, 0.6, 3, 0.2],  // iii → vi, IV
  [2, 1.2, 0.3, 0, 3.5, 0.7, 0.8],  // IV  → V, I
  [4, 0.2, 0.4, 0.8, 0, 2, 0.1],    // V   → I (or vi: the deceptive cadence)
  [0.6, 2.5, 0.8, 3, 1.5, 0, 0.3],  // vi  → IV, ii
  [4, 0.1, 0.8, 0.2, 0.3, 0.6, 0],  // vii° → I
];
// Minor: i ii° III iv v VI VII (in harmonic minor the v is a major V, in both it leads home).
const MINOR = [
  [0, 0.5, 1.5, 3, 1.5, 3, 2.5],    // i   → iv, VI, VII
  [0.4, 0, 0.3, 0.5, 3, 0.3, 1],    // ii° → v
  [1, 0.3, 0, 2, 0.5, 2.5, 2],      // III → VI, VII, iv
  [2, 0.8, 0.4, 0, 2.5, 1, 2.5],    // iv  → v, VII, i
  [3, 0.2, 0.3, 1, 0, 2.5, 0.8],    // v   → i, VI
  [1.5, 1, 2, 2, 1, 0, 3.5],        // VI  → VII
  [3.5, 0.2, 3, 1, 0.3, 2, 0],      // VII → i, III
];
// Any other move, by how far the root goes up (in semitones): up a 4th (V → I) is the strongest, then up a 5th,
// steps, thirds; a tritone hardly ever.
const ROOT_MOVE = [0, 1.1, 2.2, 1.4, 1.2, 3, 0.25, 2.6, 1.7, 2, 2.4, 1.4];

// Which degrees do what, in the classic styles.
const DOMINANT = [4, 6];                       // V, vii° (VII in minor): tension that wants to go home
const AWAY = { major: [1, 3, 5], minor: [1, 2, 3, 5] }; // ii, IV, vi (minor: ii°, III, iv, VI)

const isHome = (n) => n.pc === 0 && !n.borrowed;
const isDominant = (n) => !n.borrowed && DOMINANT.includes(n.deg);

export function move(a, b, style) {
  if (a === b) return 0;
  if (a.pc === b.pc) return a.borrowed !== b.borrowed ? 1.2 : 0; // IV → iv (borrowed) is a lovely move; no plain repeats
  const table = style === 'major' ? MAJOR : style === 'minor' ? MINOR : null;
  let w;
  if (table && a.deg != null && b.deg != null && !a.borrowed && !b.borrowed) w = table[a.deg][b.deg] || 0.1;
  else w = ROOT_MOVE[(b.pc - a.pc + 12) % 12] * (isHome(b) && a.borrowed ? 1.4 : 1); // a borrowed chord likes to go home
  return w * (b.weight ?? 1) * (b.borrowed ? 0.5 : 1);
}

function startWeight(n, style) {
  if (isHome(n)) return 6; // most progressions start at home
  const away = style !== 'free' && [3, 5].includes(n.deg) ? 2 : 1; // or on IV / vi (VI / iv in minor)
  return (n.weight ?? 1) * (n.borrowed ? 0.15 : 0.6) * away;
}

export function score(seq, style, wantBorrowed = false) {
  let s = 0;
  for (let i = 1; i < seq.length; i++) s += Math.log(Math.max(move(seq[i - 1], seq[i], style), 0.01));
  if (seq.length > 1) s += 0.6 * Math.log(Math.max(move(seq[seq.length - 1], seq[0], style), 0.01)); // it loops round
  const roots = new Set(seq.map((n) => `${n.pc}${n.borrowed ? 'b' : ''}`)).size;
  const want = seq.length >= 8 ? 4 : Math.min(3, seq.length);
  if (roots < want) s -= 3 * (want - roots);
  const bor = seq.filter((n) => n.borrowed).length, maxBor = seq.length >= 8 ? 2 : 1;
  if (bor > maxBor) s -= 1.5 * (bor - maxBor);
  else if (bor && wantBorrowed) s += 1.2; // Include Borrowed is on: one (or two in 8) is welcome
  if (style !== 'free') {
    if (!seq.some(isDominant)) s -= 2.5;                                   // some tension…
    if (!seq.some((n) => !n.borrowed && AWAY[style].includes(n.deg))) s -= 1.5; // …and somewhere away from home
    const last = seq[seq.length - 1], prev = seq[seq.length - 2];
    if (isDominant(last)) s += 1.2;                                        // ends on tension: it pulls back to the start
    else if (isHome(last) && prev && isDominant(prev)) s += 1.5;          // or ends home through V → I
    if (seq.length >= 8 && isDominant(seq[3])) s += 0.6;                  // half way: a half cadence
    if (isHome(seq[0])) s += 1;
  } else {
    if (isHome(seq[0])) s += 1;
    if (seq.some((n) => n.char)) s += 1; // the chord that gives a mode its colour (Dorian's IV, Mixolydian's ♭VII…)
    s -= 0.8 * Math.max(0, seq.filter((n) => n.dim).length - 1);
  }
  return s;
}

function pick(list, weights, rnd) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return list[Math.floor(rnd() * list.length)];
  let r = rnd() * sum;
  for (let i = 0; i < list.length; i++) { r -= weights[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}

// A new progression: an array of `length` nodes. locked: Map(index → node) kept where they are (they need not be in
// nodes). avoid: a key (see seqKey) not to give again when there is another good one. Returns null when fewer than
// two chords can be used.
export const seqKey = (seq) => seq.map((n) => `${n.pc}${n.borrowed ? 'b' : ''}`).join(',');
export function generate({ nodes, length, locked = new Map(), style = 'free', rnd = Math.random, avoid = null, tries = 400 }) {
  const wantBorrowed = nodes.some((n) => n.borrowed);
  if (nodes.length + locked.size < 2 || length < 1) return null;
  const results = new Map();
  for (let t = 0; t < tries; t++) {
    const seq = [];
    for (let i = 0; i < length; i++) {
      if (locked.has(i)) { seq.push(locked.get(i)); continue; }
      const prev = seq[i - 1], next = locked.get(i + 1);
      const ws = nodes.map((n) => (prev ? move(prev, n, style) : startWeight(n, style))
        * (next ? Math.max(move(n, next, style), 0.01) ** 0.7 : 1)); // lead into a locked chord that follows
      seq.push(pick(nodes, ws, rnd));
    }
    const k = seqKey(seq);
    if (!results.has(k)) results.set(k, { seq, s: score(seq, style, wantBorrowed), k });
  }
  let best = [...results.values()].sort((a, b) => b.s - a.s);
  if (best.length > 1 && avoid) best = best.filter((r) => r.k !== avoid);
  best = best.slice(0, 12);
  const top = best[0].s;
  return pick(best, best.map((r) => Math.exp((r.s - top) * 1.5)), rnd).seq;
}
