// Chord shapes: playable fingerings of a chord on a fretted instrument, worked out for any tuning.
// Pure logic, no drawing.
//
// chordShapes(chord, tuning, { rootBass, frets, bass }) → [shape], sorted from the nut up.
//   tuning: { strings (open note names, bass side first), pitches (MIDI numbers), starts (fret a short string starts
//           at, e.g. 5 for a banjo's 5th string) }. A plain array of note names also works (a guitar-like tuning).
//   rootBass: the chord's root must be the lowest note (guitars, basses). Off for ukulele, mandolin, banjo…, whose
//           usual shapes often have another chord note at the bottom; a root in the bass then only scores a little higher.
//   frets: the highest fret on the neck.
//   bass: pitch class that must be the lowest note (an inversion or slash chord: C/E, C/D), on any instrument.
//         A slash chord's extra bass note is one of chord.notes (added: true).
// Each shape:
//   frets:   one per string, bass-side string first: -1 = not played (×), 0 = open, n = fret. A short string counts
//            from its own start (0 = open), and is only ever played open or not at all.
//   fingers: one per string: 0 = none (open or muted), 1 = index, 2 = middle, 3 = ring, 4 = little finger
//   barres:  [{ finger, fret, from, to }]: one finger flat across strings `from`..`to` (string indexes, low first)
//   position: the lowest fretted fret, or 0 for an open-position shape
//   label:   'Open position', 'Barre at fret 3', 'Fret 5'
//   bass:    index of the string playing the lowest note
//   full:    true if every note of the chord sounds (a 7th or 9th chord may leave out its plain 5th)
//
// Rules for a shape (what a guitarist can hold):
// - The lowest note played is the root of the chord (root-position shapes only) when rootBass is on, or the bass
//   note asked for (inversions, slash chords).
// - Fretted notes sit within 4 frets (index to little finger). Open strings only in open position (frets 1–5).
// - At most 4 fingers. The index finger can lie flat across strings (a barre) on the lowest fret; another finger
//   can cover two or more neighbouring strings on the same fret (a small barre).
// - At least 3 strings sound; the strings played are next to each other, with at most one muted string between them.
// - Every chord note sounds, except that chords of 4 or more notes may leave out a plain 5th (or the notes in their
//   type's omit list: an 11 chord its 3rd and 5th, a 13 chord its 5th and 9th). The bass note always sounds.
// - A power chord (root + 5th) is 2 or 3 neighbouring strings, nothing else.

import { noteToPc } from './theory.js';

const SPAN = 4;        // frets one hand covers without a stretch
const TOP_POS = 12;    // shapes start at fret 12 at most (above that they repeat an octave up)
const OPEN_MAX = 5;    // open strings only with shapes that stay at or below this fret

export function chordShapes(chord, tuning, { rootBass = true, frets: neckFrets = 24, bass = null } = {}) {
  const t = Array.isArray(tuning) ? { strings: tuning } : tuning;
  const n = t.strings.length;
  const open = t.strings.map(noteToPc);
  const start = t.starts || open.map(() => 0);
  const drone = start.map((st) => st > 0);  // a short string (banjo): open or muted only
  // Pitches: given, or guessed going up string by string.
  const pitch = t.pitches || open.reduce((a, pc) => { let p = a.length ? a[a.length - 1] + 1 : pc + 36; while (p % 12 !== pc) p++; return [...a, p]; }, []);
  // When every string is higher than the one before, the lowest string played is the lowest note, so the walk can
  // skip any shape whose first string isn't the root. Otherwise (re-entrant tunings) each shape is checked whole.
  const ascending = !drone.some(Boolean) && pitch.every((p, i) => !i || p > pitch[i - 1]);
  const pcs = new Set(chord.notes.map((x) => x.pc));
  const rootPc = chord.notes[0].pc;
  const bassPc = bass ?? rootPc;
  const mustBass = rootBass || bass != null; // the lowest note must be bassPc
  const own = chord.notes.filter((x) => !x.added);
  const power = own.length === 2 && !chord.notes.some((x) => x.added);
  const omit = chord.type?.omit || (own.length >= 4 ? ['5'] : []);
  const optional = own.filter((x) => omit.includes(x.iv) && x.pc !== bassPc).map((x) => x.pc);
  const required = [...pcs].filter((p) => !optional.includes(p));
  const found = new Map(); // frets.join() → shape

  for (let base = 1; base <= TOP_POS; base++) {
    const withOpen = base <= 2;
    const opts = open.map((op, s) => {
      const o = [-1];
      if ((withOpen || drone[s]) && pcs.has(op)) o.push(0);
      if (!drone[s]) for (let f = base; f < base + SPAN && f <= neckFrets; f++) if (pcs.has((op + f) % 12)) o.push(f);
      return o;
    });
    const cur = new Array(n);
    const walk = (s, started) => {
      if (s === n) { consider(cur.slice()); return; }
      for (const f of opts[s]) {
        if (mustBass && ascending && f >= 0 && !started && (open[s] + f) % 12 !== bassPc) continue; // the bass note is fixed
        cur[s] = f;
        walk(s + 1, started || f >= 0);
      }
    };
    walk(0, false);
  }

  function consider(frets) {
    const key = frets.join();
    if (found.has(key)) return;
    const played = frets.map((f, s) => (f >= 0 ? s : -1)).filter((s) => s >= 0);
    if (played.length < Math.max(power ? 2 : 3, required.length)) return;
    const lo = played[0], hi = played[played.length - 1];
    const gaps = hi - lo + 1 - played.length;
    if (gaps > 1 || (power && (gaps || played.length > 3))) return;
    const sounding = new Set(played.map((s) => (open[s] + frets[s]) % 12));
    if (!required.every((p) => sounding.has(p))) return;
    // The string playing the lowest note.
    const low = played.reduce((b, s) => (pitch[s] + frets[s] < pitch[b] + frets[b] ? s : b), played[0]);
    const rootLow = (open[low] + frets[low]) % 12 === bassPc;
    if (mustBass && !rootLow) return;
    const fretted = played.filter((s) => frets[s] > 0).map((s) => frets[s]);
    const opens = played.filter((s) => frets[s] === 0 && !drone[s]).length;
    const minF = fretted.length ? Math.min(...fretted) : 0;
    const maxF = fretted.length ? Math.max(...fretted) : 0;
    if (maxF - minF >= SPAN) return;
    if (opens && maxF > OPEN_MAX) return;
    const hand = assignFingers(frets);
    if (!hand) return;
    const full = sounding.size === pcs.size;
    const topMuted = n - 1 - hi;
    const position = opens || !fretted.length ? 0 : minF;
    // Higher is better: more strings, every note, few gaps; open strings are easy; barres and stretches cost a little.
    // Open chords live in the first 3 frets and ring the top string; a 4-fret stretch is hard.
    const span = maxF - minF;
    const score = played.length * 2 + (full ? 4 : 2) - gaps * 4 - (power ? 0 : topMuted * (opens ? 4 : 2))
      + (position === 0 ? opens * 1.2 - Math.max(0, maxF - 3) * 2 : 0)
      - (hand.barres.length ? 1 : 0) - (span === 3 ? 3.5 : span * 0.6) - position * 0.04 + (rootLow ? 1.5 : 0);
    found.set(key, { frets, ...hand, position, bass: low, full, score, reach: maxF });
  }

  // Keep the best shape for each place on the neck (position + bass string), then drop the weak ones.
  const best = new Map();
  for (const sh of found.values()) {
    const k = `${sh.position}:${sh.bass}`;
    if (!best.has(k) || best.get(k).score < sh.score) best.set(k, sh);
  }
  let list = [...best.values()];
  // Weak = well below the best shape of its kind (open shapes score extra for their open strings, so they are
  // compared with each other, and the shapes up the neck with each other).
  const top = (open) => Math.max(...list.filter((s) => !s.position === open).map((s) => s.score), -Infinity);
  const topOpen = top(true), topUp = top(false);
  list = list.filter((s) => s.score >= (s.position ? topUp : topOpen) - 7);
  // Two shapes in nearly the same place: keep the better one.
  list.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const sh of list) {
    const span = handSpan(sh);
    const near = kept.find((k) => k.bass === sh.bass && !k.position === !sh.position && Math.abs(k.position - sh.position) <= 1 && overlap(handSpan(k), span));
    if (!near) kept.push(sh);
  }
  kept.sort((a, b) => a.position - b.position || a.bass - b.bass);
  for (const sh of kept) {
    sh.label = sh.position === 0 ? 'Open position' : sh.barres.some((b) => b.finger === 1 && b.to - b.from >= 2) ? `Barre at fret ${sh.position}` : `Fret ${sh.position}`;
  }
  return kept;
}

const handSpan = (sh) => {
  const f = sh.frets.filter((x) => x > 0);
  return f.length ? [Math.min(...f), Math.max(...f)] : [0, 0];
};
const overlap = (a, b) => a[0] <= b[1] && b[0] <= a[1];

// Which finger presses each fretted note. Lower frets get lower fingers; on the same fret the lower string gets the
// lower finger (E major: G♯ 1, B 2, E 3). Fingers spread one per fret from the index finger where they can.
// Returns { fingers, barres } or null if the shape needs more than 4 fingers.
export function assignFingers(frets) {
  const notes = frets.map((f, s) => ({ s, f })).filter((x) => x.f > 0).sort((a, b) => a.f - b.f || a.s - b.s);
  const fingers = frets.map(() => 0);
  if (!notes.length) return { fingers, barres: [] };
  const minF = notes[0].f;

  // Fingers for a list of notes, the first one getting at least `first`; groups = notes sharing one finger.
  const spread = (groups, first) => {
    let prev = first - 1;
    const out = [];
    for (let i = 0; i < groups.length; i++) {
      const left = groups.length - i - 1;
      let f = Math.max(prev + 1, 1 + (groups[i].f - minF));
      f = Math.min(f, 4 - left);
      if (f <= prev || f > 4) return null;
      out.push(f);
      prev = f;
    }
    return out;
  };

  // Notes on the same fret on neighbouring strings can share one finger (a small barre), but only on the shape's
  // highest fret: a finger lying flat can't have another finger pressing above it (the A-shape barre, played with the ring finger).
  const maxF = notes[notes.length - 1].f;
  const smallBarres = (list) => {
    const groups = [];
    for (const x of list) {
      const g = groups[groups.length - 1];
      if (g && g.f === x.f && x.f === maxF && x.s === g.to + 1) g.to = x.s;
      else groups.push({ f: x.f, from: x.s, to: x.s });
    }
    return groups;
  };

  const finish = (groups, assigned, barres) => {
    groups.forEach((g, i) => {
      for (let s = g.from; s <= g.to; s++) if (frets[s] === g.f) fingers[s] = assigned[i];
      if (g.to > g.from) barres.push({ finger: assigned[i], fret: g.f, from: g.from, to: g.to });
    });
    return { fingers, barres };
  };

  // 1. One finger per note.
  if (notes.length <= 4) {
    const groups = notes.map((x) => ({ f: x.f, from: x.s, to: x.s }));
    const a = spread(groups, 1);
    if (a) return finish(groups, a, []);
  }

  // 2. Index finger flat across the lowest fret, from its lowest to its highest string on that fret.
  //    No open string may sit under the barre (it would be fretted), nor a muted one.
  const onMin = notes.filter((x) => x.f === minF).map((x) => x.s);
  const from = Math.min(...onMin), to = Math.max(...onMin);
  let barreOk = to > from;
  for (let s = from; s <= to; s++) if (frets[s] < minF) barreOk = false;
  if (barreOk) {
    const rest = notes.filter((x) => x.f > minF);
    for (const groups of [rest.map((x) => ({ f: x.f, from: x.s, to: x.s })), smallBarres(sortByString(rest))]) {
      if (groups.length > 3) continue;
      groups.sort((a, b) => a.f - b.f || a.from - b.from);
      const a = spread(groups, 2);
      if (a) {
        for (let s = from; s <= to; s++) if (frets[s] === minF) fingers[s] = 1;
        return finish(groups, a, [{ finger: 1, fret: minF, from, to }]);
      }
    }
  }

  // 3. No index barre, but small barres for notes sharing a fret.
  const groups = smallBarres(sortByString(notes)).sort((a, b) => a.f - b.f || a.from - b.from);
  if (groups.length <= 4) {
    const a = spread(groups, 1);
    if (a) return finish(groups, a, []);
  }
  return null;
}

const sortByString = (list) => [...list].sort((a, b) => a.s - b.s);

// The shape to show first: the one nearest the nut that is about as good as the best one. Open chords that reach
// past fret 3 don't count on a guitar (they are unusual), so B minor starts on the barre at fret 2, not on x20402.
// On the small instruments (openReach 4) open shapes up to fret 4 are usual: ukulele Em 0432, banjo D7 x0214.
export function defaultShape(shapes, openReach = 3) {
  if (!shapes.length) return -1;
  const top = Math.max(...shapes.map((s) => s.score));
  const i = shapes.findIndex((s) => s.score >= top - 2 && (s.position > 0 || s.reach <= openReach));
  return i >= 0 ? i : shapes.findIndex((s) => s.score === top);
}
