// Draws the fretboard as SVG. Pure drawing: it knows nothing about music theory.
//
// renderBoard(svg, {
//   strings: ['E', 'A', 'D', 'G', 'B', 'E'],   // open-string names, bass-side string first (string 0, drawn at the bottom)
//   pitches: [40, 45, …],                      // their pitches (MIDI numbers): lower strings are drawn thicker
//   starts: [5, 0, 0, 0, 0],                   // a short string starts at this fret (5-string banjo); default 0
//   frets: 15,                                 // highest fret shown
//   inlays / doubles: frets with one / two position dots (default: a guitar's)
//   lefty: false,                              // mirror left/right for left-handed players
//   marks: [{ string, fret, text, kind, dim, outside, finger }] (no hover text: the neck has no pop-ups)
//     kind: 'root' | 'scale' | 'chord' | 'chordroot' | 'dim'
//     dim: draw it faded (the rest of the scale while a chord is shown); same size, colour and outline
//     outside: dashed ring (a chord note that is not in the key)
//     finger: 1–4, drawn as a small numbered badge on the note (a chord shape)
//   shape: { frets, barres } of a chord shape (see shapes.js): muted strings get an × and are drawn faded, a bar
//          under each barre. A short string's shape fret counts from its own start.
//   wood: 'maple' | 'rosewood': the fretboard wood (photo textures in textures/)
//   capo: fret the capo sits on (0 = none): a plain dark bar just behind that fret wire, and the frets below it shaded.
//         A short string that starts above the capo (banjo) is not under it.
//   turn: 0, or 90 / -90 when the app turns the whole drawing that way with CSS (the phone held upright: the neck runs
//         down the screen). Words, numbers and note boxes are then turned back, so they still read upright.
// })
// Note boxes look the same whether or not a chord is shown: lit ones keep their scale colours and outline, the
// others only fade.
// The neck looks real: a wood photo board, bone nut, white dots, nickel frets, steel strings at real gauges.
// The highest string is drawn at the top, like tab and most chart books. Notes are rounded rectangles.

const NS = 'http://www.w3.org/2000/svg';
const INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];
const DOUBLE_INLAYS = [12, 24];
const STRING_FADE = 0.28; // opacity of a string a chord shape doesn't play

function s(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
}

export const GEOM = {
  openW: 56,      // room left of the nut for string names and open-string notes
  nutW: 9,
  firstFret: 78,  // width of fret 1
  shrink: 0.962,  // each fret is this much narrower than the one before (a real neck is 0.944)
  spacing: 28,    // between strings
  edge: 15,       // board edge to outer string
  numH: 21,       // fret numbers under the board
};

export function fretX(frets) {
  // x of each fret wire, from the nut (index 0) to the last fret.
  const xs = [GEOM.openW + GEOM.nutW];
  let w = GEOM.firstFret;
  for (let i = 1; i <= frets; i++) { xs.push(xs[i - 1] + w); w *= GEOM.shrink; }
  return xs;
}

// Width of the drawing (in SVG units) when it shows frets 0 to `frets`. The app uses it to size the neck so that
// a given number of frets fills the view, with the rest of the neck reached by scrolling.
export function boardWidth(frets) {
  return fretX(frets)[frets] + 14;
}

// String thickness (SVG units), from its pitch. Gauges follow a usual set: E2 .046", E4 .010",
// a bass's E1 .100" (gauge ≈ .046" × 4.6^(−semitones above E2 / 24)); 1 unit ≈ 0.37 mm on the drawing. Clamped so
// the thinnest strings stay visible and bass strings don't swallow the notes.
function gaugeUnits(pitch) {
  const inches = 0.046 * Math.pow(4.6, -(pitch - 40) / 24);
  return Math.min(Math.max(inches * 25.4 / 0.37, 1.1), 6.2);
}

export const WOODS = ['maple', 'rosewood']; // fretboard woods (textures/<wood>.jpg)

// Note shapes: rounded rectangles. Width × height × corner radius.
const NOTE_BOX = [26, 20, 6];

export function renderBoard(svg, { strings, pitches = null, starts = null, frets = 15, lefty = false, marks = [], shape = null,
  inlays = INLAYS, doubles = DOUBLE_INLAYS, wood = 'maple', capo = 0, turn = 0 }) {
  const n = strings.length;
  const xs = fretX(frets);
  const W = boardWidth(frets);
  const boardH = GEOM.edge * 2 + GEOM.spacing * (n - 1);
  const H = boardH + GEOM.numH;
  const X = (v) => (lefty ? W - v : v);
  const yOf = (i) => GEOM.edge + GEOM.spacing * (n - 1 - i); // string 0 (lowest) at the bottom
  const cellX = (f) => (f === 0 ? GEOM.openW * 0.62 : (xs[f - 1] + xs[f]) / 2);
  const x0 = GEOM.openW, x1 = xs[frets] + 6;
  const startOf = (i) => starts?.[i] || 0;
  const mutedString = (i) => !!shape && shape.frets[i] < 0;
  const frettedString = (i) => !!shape && shape.frets[i] > 0;
  // Turns a word or a note box back upright around (x, y) when the drawing is turned (see turn).
  const upright = (node, x, y) => { if (turn) node.setAttribute('transform', `rotate(${-turn} ${x} ${y})`); return node; };

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren();
  const left = Math.min(X(x0), X(x1)), width = Math.abs(X(x1) - X(x0));

  drawNeck();
  if (capo > 0 && capo <= frets) drawCapo();

  // Fret numbers under the board.
  for (let f = 1; f <= frets; f++) {
    const num = s('text', { x: X(cellX(f)), y: boardH + 16, 'text-anchor': 'middle', class: 'fret-num' });
    num.textContent = f;
    svg.append(upright(num, X(cellX(f)), boardH + 12));
  }

  // String names sit where the open-string note goes; when the open string is in the key, its note box takes the
  // place of the plain letter. With a chord shape, the name of a string that is fretted (or muted) is faded like the
  // unused notes, so only the open strings that ring stand out.
  const openMarked = new Set(marks.filter((m) => m.fret === startOf(m.string)).map((m) => m.string));
  for (let i = 0; i < n; i++) {
    if (openMarked.has(i)) continue;
    const label = s('text', { x: X(cellX(startOf(i))), y: yOf(i) + 4, 'text-anchor': 'middle', class: 'string-name', opacity: mutedString(i) ? 0.45 : frettedString(i) ? 0.3 : null });
    label.textContent = strings[i];
    svg.append(upright(label, X(cellX(startOf(i))), yOf(i)));
  }

  // Inlays. Single dots sit in the middle of the board (on the middle string of a 7-string, like a real one);
  // the double dots at 12 and 24 always sit between strings.
  function inlaySpots() {
    const midY = boardH / 2, dbl = GEOM.spacing * (n % 2 ? 1.5 : 1), out = [];
    for (let f = 1; f <= frets; f++) {
      if (inlays.includes(f)) out.push([X(cellX(f)), midY]);
      if (doubles.includes(f)) for (const dy of [-dbl, dbl]) out.push([X(cellX(f)), midY + dy]);
    }
    return out;
  }
  // x from-to of string i (a short string starts at its own fret).
  function stringSpan(i) { return [startOf(i) ? xs[startOf(i)] : x0, x1]; }

  // ---- The neck: wood board, bone nut, white dots, nickel frets, steel strings ----
  // Light comes from above and a little from the nut side, so shadows fall down and toward the bridge.
  function drawNeck() {
    const towardBridge = lefty ? -1 : 1;
    const g3 = (id, attrs, stops) => s('linearGradient', { id, ...attrs },
      ...stops.map(([o, c, a]) => s('stop', { offset: o, 'stop-color': c, 'stop-opacity': a ?? 1 })));
    svg.append(s('defs', {},
      // Photo scans: 4096 px = 1 m of wood = 3125 units (the scale of the drawing). Both tile left to right.
      s('pattern', { id: 'board-wood', width: 3125, height: 275, patternUnits: 'userSpaceOnUse' },
        s('image', { href: `textures/${WOODS.includes(wood) ? wood : 'maple'}.jpg`, width: 3125, height: 275, preserveAspectRatio: 'none' })),
      s('pattern', { id: 'bone', width: 24, height: 154, patternUnits: 'userSpaceOnUse' },
        s('image', { href: 'textures/bone.jpg', width: 24, height: 154, preserveAspectRatio: 'none' })),
      // The board is slightly rounded (its radius): a little lighter along the top, darker toward the edges.
      // Rosewood is too dark for a brown shade to show its rolled edges, so it gets a thin dark rim with a thin
      // band of light just inside it (where the roll turns toward the light), a little stronger on the top edge.
      g3('board-sheen', { x1: 0, y1: 0, x2: 0, y2: 1 }, wood === 'rosewood' ? [
        ['0%', '#000000', 0.42], ['0.9%', '#000000', 0.16], ['2%', '#fff4e6', 0.17], ['3.6%', '#fff4e6', 0.06],
        ['8%', '#ffffff', 0.05], ['30%', '#ffffff', 0.10], ['55%', '#ffffff', 0.02], ['93%', '#ffffff', 0.03],
        ['96.6%', '#fff4e6', 0.10], ['98.6%', '#000000', 0.16], ['100%', '#000000', 0.48]] : [
        ['0%', '#5a3a12', 0.35], ['4%', '#ffffff', 0.10], ['30%', '#ffffff', 0.16], ['55%', '#ffffff', 0.04],
        ['92%', '#5a3a12', 0.10], ['100%', '#3a2408', 0.42]]),
      // Nickel fret wire seen from above: a half-round crown with a bright line along its top.
      g3('fret-wire', { x1: 0, y1: 0, x2: 1, y2: 0 }, [
        ['0%', '#4d5157'], ['14%', '#8d9399'], ['34%', '#dfe3e7'], ['46%', '#ffffff'], ['58%', '#cfd4d9'],
        ['80%', '#868c93'], ['100%', '#44484d']]),
      g3('fret-shadow', { x1: lefty ? 1 : 0, y1: 0, x2: lefty ? 0 : 1, y2: 0 }, [['0%', '#3b2306', 0.38], ['100%', '#3b2306', 0]]),
      // Round strings: plain steel, and nickel-wound (a little warmer, with the winding drawn on top).
      g3('string-plain', { x1: 0, y1: 0, x2: 0, y2: 1 }, [
        ['0%', '#3a3e44'], ['22%', '#a2a9b1'], ['40%', '#f8fafc'], ['60%', '#c3c9d0'], ['84%', '#6a7079'], ['100%', '#2e3136']]),
      g3('string-wound', { x1: 0, y1: 0, x2: 0, y2: 1 }, [
        ['0%', '#3b3732'], ['22%', '#a29b90'], ['42%', '#f1ece2'], ['62%', '#bcb4a7'], ['84%', '#6b645a'], ['100%', '#2f2b26']]),
      s('pattern', { id: 'winding', width: 2.4, height: 12, patternUnits: 'userSpaceOnUse', patternTransform: 'skewX(-28)' },
        s('rect', { x: 0, y: 0, width: 0.75, height: 12, fill: '#000', opacity: 0.42 }),
        s('rect', { x: 0.75, y: 0, width: 0.55, height: 12, fill: '#fff', opacity: 0.18 })),
      // Bone nut: lit on its nut side, in shadow toward the frets.
      g3('nut-shade', { x1: lefty ? 1 : 0, y1: 0, x2: lefty ? 0 : 1, y2: 0 }, [
        ['0%', '#ffffff', 0.30], ['35%', '#ffffff', 0.05], ['75%', '#000000', 0.04], ['100%', '#3a2a10', 0.30]]),
      s('radialGradient', { id: 'dot', cx: '42%', cy: '38%', r: '62%' },
        s('stop', { offset: '0%', 'stop-color': '#ffffff' }), s('stop', { offset: '65%', 'stop-color': '#f4f1ea' }), s('stop', { offset: '100%', 'stop-color': '#d8d2c4' })),
      s('filter', { id: 'soft-shadow', x: '-5%', y: '-50%', width: '110%', height: '200%' }, s('feGaussianBlur', { stdDeviation: 1.3 })),
    ));

    // Board: the wood texture, then the sheen of the lacquer and a fine dark edge.
    svg.append(s('g', { class: 'wood' }, s('rect', { x: left, y: 0, width, height: boardH, rx: 2, fill: 'url(#board-wood)' })));
    svg.append(s('rect', { x: left, y: 0, width, height: boardH, rx: 2, fill: 'url(#board-sheen)' }));
    svg.append(s('rect', { class: 'board-dim', x: left, y: 0, width, height: boardH, rx: 2 }));
    svg.append(s('rect', { x: left + 0.4, y: 0.4, width: width - 0.8, height: boardH - 0.8, rx: 2, fill: 'none', stroke: '#6b4518', 'stroke-opacity': 0.45, 'stroke-width': 0.8 }));

    // White dots, set flush into the lacquer, with a faint glint.
    for (const [cx, cy] of inlaySpots()) {
      svg.append(s('circle', { cx, cy, r: 6.6, fill: 'url(#dot)', stroke: '#7a5a2a', 'stroke-opacity': 0.55, 'stroke-width': 0.7 }));
      svg.append(s('ellipse', { cx: cx - 1.8, cy: cy - 2.4, rx: 2.6, ry: 1.3, fill: '#ffffff', opacity: 0.7, transform: `rotate(-25 ${cx - 1.8} ${cy - 2.4})` }));
    }

    // Fret wires: a soft shadow on the bridge side, then the nickel wire.
    const FW = 4.4;
    for (let f = 1; f <= frets; f++) {
      const xc = X(xs[f]);
      const sx = towardBridge > 0 ? xc + FW / 2 - 0.5 : xc - FW / 2 + 0.5 - 4.5;
      svg.append(s('rect', { x: sx, y: 0.6, width: 4.5, height: boardH - 1.2, fill: 'url(#fret-shadow)' }));
      svg.append(s('rect', { x: xc - FW / 2, y: -0.6, width: FW, height: boardH + 1.2, rx: 1.6, fill: 'url(#fret-wire)' }));
    }

    // Bone nut: it reaches 4 units back into the headstock side of x0.
    const nutL = x0 - 4, nutR = x0 + GEOM.nutW;
    const nl = Math.min(X(nutL), X(nutR)), nw = nutR - nutL;
    svg.append(s('rect', { x: towardBridge > 0 ? X(nutR) : X(nutR) - 4, y: 0.6, width: 4, height: boardH - 1.2, fill: 'url(#fret-shadow)' }));
    svg.append(s('rect', { x: nl, y: -2.5, width: nw, height: boardH + 5, rx: 2, fill: 'url(#bone)', stroke: '#8c7a58', 'stroke-width': 0.7 }));
    svg.append(s('rect', { x: nl, y: -2.5, width: nw, height: boardH + 5, rx: 2, fill: 'url(#nut-shade)' }));

    // Strings: real gauges (a 10–46 electric set on a guitar), wound below about E3, with a soft shadow on the wood.
    const shadows = s('g', { filter: 'url(#soft-shadow)' });
    svg.append(shadows);
    for (let i = 0; i < n; i++) {
      const y = yOf(i);
      const p = pitches ? pitches[i] : 64 - 24 * (1 - i / Math.max(n - 1, 1));
      const th = gaugeUnits(p), wound = p <= 52;
      const xa = startOf(i) ? stringSpan(i)[0] : nutL; // over the whole nut, to its headstock edge
      const a = Math.min(X(xa), X(x1)), w = Math.abs(X(x1) - X(xa));
      const fade = mutedString(i) ? STRING_FADE : null;
      shadows.append(s('rect', { x: a, y: y + th / 2 + 1.2, width: w, height: Math.max(th * 0.8, 1), fill: '#2a1800', opacity: 0.34 * (fade ?? 1) }));
      const g = s('g', { class: `string-g${mutedString(i) ? ' muted' : ''}`, opacity: fade });
      // The slot the string sits in on the nut.
      if (!startOf(i)) g.append(s('rect', { x: nl, y: y - th / 2 - 0.4, width: nw, height: th + 0.8, fill: '#5b4a2c', opacity: 0.35 }));
      g.append(s('rect', { x: a, y: y - th / 2, width: w, height: th, fill: wound ? 'url(#string-wound)' : 'url(#string-plain)', class: 'string' }));
      if (wound) g.append(s('rect', { x: a, y: y - th / 2, width: w, height: th, fill: 'url(#winding)' }));
      if (startOf(i)) g.append(peg(i, xa, 'url(#bone)'));
      svg.append(g);
    }
  }

  // The capo (a simple look for now): the board below it shaded, then a dark bar across the strings it holds down.
  function drawCapo() {
    const held = [...Array(n).keys()].filter((i) => startOf(i) < capo);
    if (!held.length) return;
    const a = X(x0 - 4), b = X(xs[capo - 1] + (capo > 1 ? 2.2 : 0));
    svg.append(s('rect', { class: 'capo-shade', x: Math.min(a, b), y: -3, width: Math.abs(b - a), height: boardH + 6 }));
    const xc = X(xs[capo] - 9), top = yOf(Math.max(...held)) - GEOM.edge + 2, bottom = yOf(Math.min(...held)) + GEOM.edge - 2;
    svg.append(s('rect', { class: 'capo', x: xc - 5.5, y: top - 6, width: 11, height: bottom - top + 12, rx: 4 }));
    svg.append(s('rect', { class: 'capo-shine', x: xc - 3.5, y: top - 4, width: 2.4, height: bottom - top + 8, rx: 1.2 }));
  }

  function peg(i, xa, fill) {
    return s('circle', { cx: X(xa), cy: yOf(i), r: 4.2, fill, stroke: '#8c7a58', 'stroke-width': 0.8 });
  }

  // Muted strings of a chord shape: an × just before the nut (or the short string's start).
  if (shape) {
    shape.frets.forEach((f, i) => {
      if (f >= 0) return;
      const st = startOf(i);
      const at = st && st >= capo ? xs[st] - 12 : capo ? xs[capo - 1] - (capo > 1 ? 12 : 7) : GEOM.openW - 7;
      const t = s('text', { x: X(at), y: yOf(i) + 4.5, 'text-anchor': 'middle', class: 'muted-x' });
      t.textContent = '×';
      svg.append(upright(t, X(at), yOf(i)));
    });
  }

  // Note marks: faded ones first, then the barres, then the lit notes on top.
  const sorted = [...marks].sort((a, b) => !!b.dim - !!a.dim);
  const firstLit = sorted.findIndex((m) => !m.dim);
  const lit = firstLit < 0 ? [] : sorted.splice(firstLit);
  for (const m of sorted) drawMark(m);
  if (shape) {
    for (const b of shape.barres) {
      const cx = X(cellX(b.fret)), top = yOf(b.to) - 11, bottom = yOf(b.from) + 11;
      svg.append(s('rect', { class: 'barre', x: cx - 8, y: top, width: 16, height: bottom - top, rx: 8 }));
    }
  }
  for (const m of lit) drawMark(m);

  function drawMark(m) {
    const cx = X(cellX(m.fret)), cy = yOf(m.string);
    const kind = m.kind || 'scale';
    const cls = ['note', kind, m.dim ? 'dim' : '', m.outside ? 'outside' : ''].filter(Boolean).join(' ');
    const g = s('g', { class: cls, 'data-string': m.string, 'data-fret': m.fret });
    // The key note is darker yellow, every other note light yellow, with or without a chord shown.
    const fill = m.keyNote || kind === 'root' ? 'var(--note-root)' : 'var(--note-scale)';
    const [w, h, rx] = NOTE_BOX;
    g.append(s('rect', {
      x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx, fill, stroke: 'var(--note-edge)', 'stroke-width': 1,
      'stroke-dasharray': m.outside ? '3.5 2.5' : null,
    }));
    const t = s('text', { x: cx, y: cy + 4, 'text-anchor': 'middle' });
    t.textContent = m.text ?? '';
    g.append(t);
    if (m.finger) {
      const bx = cx + w / 2 - 1, by = cy - h / 2 + 1;
      g.append(s('circle', { class: 'finger-badge', cx: bx, cy: by, r: 6.6 }));
      const ft = s('text', { class: 'finger-num', x: bx, y: by + 3.3, 'text-anchor': 'middle' });
      ft.textContent = m.finger;
      g.append(ft);
    }
    svg.append(upright(g, cx, cy));
  }
}
