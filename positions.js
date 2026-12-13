// Scale positions: the scale cut into hand-sized pieces of the neck, to learn and play one at a time.
// Pure logic, no drawing. Works for any tuning, worked out from the string pitches.
//
// scaleBoxes(key, tuning, { frets, capo, system }) → { list: [position], system, per }
//   tuning: { strings, pitches (MIDI), starts (a short string's first fret; banjo) }
//   frets:  highest fret on the neck. capo: the capo fret (positions start at it; nothing below it).
//   system: 'box' or 'nps':
//     box: one hand position. Starting on each note of the scale on the lowest string (first octave), the hand covers
//          5 frets (one finger per fret, plus a stretch). Going up string by string, each note of the scale is played
//          once, on the lowest string that reaches it inside those frets. In standard tuning these are the usual
//          "position playing" shapes (G major from fret 2: 2 3 5 / 2 3 5 / 2 4 5 / 2 4 5 / 3 5 / 2 3 5).
//     nps:  a fixed number of notes on every string: 3 per string (2 for 5-note scales, which gives the five usual
//          pentatonic boxes), going up the scale from a note on the lowest string. These shapes slant along the neck.
//   5-note scales always get the 2-per-string shapes (the standard pentatonic boxes), whichever system is asked for.
//   Tunings whose strings don't rise one after the other (ukulele's high G…) only get boxes, with every note of the
//   scale inside the 5 frets. A short string (banjo's 5th) is never part of a position.
// Each position: { notes: [{ string, fret }], lo, hi } (lo/hi = lowest and highest fret used), from the nut up.

const BOX_SPAN = 4; // a box covers frets a … a + 4

export function scaleBoxes(key, tuning, { frets = 24, capo = 0, system = 'box' } = {}) {
  const n = tuning.strings.length;
  const starts = tuning.starts || new Array(n).fill(0);
  const pitches = tuning.pitches;
  const played = [...Array(n).keys()].filter((s) => !starts[s]);
  const ascending = played.every((s, i) => !i || pitches[s] > pitches[played[i - 1]]);
  const inScale = (p) => key.byPc.has(((p % 12) + 12) % 12);
  const nextUp = (p) => { do p++; while (!inScale(p)); return p; };
  const per = key.notes.length <= 5 ? 2 : 3;
  // 5-note scales always use 2 per string: those are the usual pentatonic boxes.
  const sys = (system === 'nps' || per === 2) && ascending ? 'nps' : 'box';
  const low = played[0];
  // Where the positions start: each note of the scale on the lowest string, one octave from the capo (or nut) up.
  const firsts = [];
  for (let f = capo; f < capo + 12 && f <= frets; f++) if (inScale(pitches[low] + f)) firsts.push(f);

  const list = [];
  for (const f0 of firsts) {
    const notes = [];
    if (sys === 'nps') {
      let p = pitches[low] + f0;
      walk: for (const s of played) {
        for (let k = 0; k < per; k++) {
          let fret = p - pitches[s];
          while (fret < capo) { p = nextUp(p); fret = p - pitches[s]; }
          if (fret > frets) break walk;
          notes.push({ string: s, fret });
          p = nextUp(p);
        }
      }
    } else {
      const a = f0, b = Math.min(f0 + BOX_SPAN, frets);
      let last = -Infinity;
      played.forEach((s, i) => {
        // A note goes on the next string when that string reaches it inside the box.
        const limit = ascending && i + 1 < played.length ? pitches[played[i + 1]] + a : Infinity;
        for (let fret = a; fret <= b; fret++) {
          const p = pitches[s] + fret;
          if (!inScale(p) || (ascending && (p <= last || p >= limit))) continue;
          notes.push({ string: s, fret });
          last = p;
        }
      });
    }
    if (notes.length < 3) continue;
    const fr = notes.map((x) => x.fret);
    list.push({ notes, lo: Math.min(...fr), hi: Math.max(...fr) });
  }
  return { list, system: sys, per };
}
