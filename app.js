import { icon } from './icons.js';
import { renderBoard, boardWidth, fretX, GEOM } from './fretboard.js';
import { chordShapes, defaultShape, assignFingers } from './shapes.js';
import { scaleBoxes } from './positions.js';
import * as audio from './audio.js';
import * as webApi from './webapi.js';
import { generate as generateProgression, seqKey } from './progression.js';
import {
  SCALES, INSTRUMENTS, TUNINGS, buildKey, instrumentById, tuningById, tuningsFor, matchingTuning,
  relativeKey, parentMajor, parentScale, parallelKey, signature, noteToPc, intervalName, pretty, keyChords, chordFeel, CHORD_TYPES, FEEL_MOODS, moodIndex,
  setCustomTunings, customTunings, tuningSpec, pitchName, pitchOctave, slashChord, bassOptions, DEFAULT_ROOT, identifyChords, semitoneName, shiftName,
  setCustomChords, customChords, describeChord, spellChord, intervalFrom, detectKeys,
} from './theory.js';

// ---------- Bridge to Python (desktop window, or the dev server with ?dev) ----------
// WEB = the web version (phone / browser): no Python at all, webapi.js keeps everything in the browser. The page made by
// packaging/build_web.py says so in a <meta>; ?web on the dev server tries it from the source folder.
const DEV = new URLSearchParams(location.search).has('dev');
const WEB = new URLSearchParams(location.search).has('web') || !!document.querySelector('meta[name="chordakey-target"][content="web"]');
// PHONE = the phone layout (see setupPhone): a touch screen whose short side is under 600 px (a phone, not a tablet),
// never in the desktop app. ?phone forces it (testing in a browser), ?nophone turns it off.
const PHONE = !window.pywebview && !new URLSearchParams(location.search).has('nophone') && (new URLSearchParams(location.search).has('phone')
  || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600));

function apiReady() {
  if (WEB || DEV || window.pywebview?.api) return Promise.resolve();
  return new Promise((resolve) => window.addEventListener('pywebviewready', resolve, { once: true }));
}

async function call(name, ...args) {
  if (WEB) return webApi.call(name, ...args);
  if (DEV) {
    const res = await fetch(`/api/${name}`, { method: 'POST', body: JSON.stringify(args) });
    return res.json();
  }
  return window.pywebview.api[name](...args);
}

// ---------- Small helpers ----------
const $ = (id) => document.getElementById(id);
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return node;
}
const ico = (name, size = 16) => el('span', { html: icon(name, size), style: 'display:contents' });
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const isTyping = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

// ---------- State ----------
// What the user has chosen. Plain ids so it can be saved, compared and undone; the helpers below look up the rest.
// prog = the progression (the Progressions pane): part of the setup, so it is undoable, saved in the project and counts
// as an unsaved change. Never changed in place: every change makes a new array (and new items).
// secs = the names of the progression's sections, in order (at least one); each chord says which one it is in (sec).
// strum = the progression's strum pattern (an id from STRUMS; the Advanced row of the Progressions pane).
const DEFAULT_SECS = Object.freeze(['Section 1']);
const DEFAULT_STATE = { instrument: 'guitar6', tuning: 'standard', root: 0, scale: 'major', capo: 0, prog: Object.freeze([]), secs: DEFAULT_SECS, strum: '2down' };
// The parts of the state that belong to the progression: changing only those redraws only the Progressions pane.
const isProgKey = (k) => k === 'prog' || k === 'secs' || k === 'strum';
const state = { ...DEFAULT_STATE };
const inst = () => instrumentById(state.instrument);
const tun = () => tuningById(state.tuning);
let keyCache = null;
function key() {
  if (!keyCache || keyCache.rootPc !== state.root || keyCache.scale.id !== state.scale) keyCache = buildKey(state.root, state.scale);
  return keyCache;
}

// The whole neck is always drawn (as many frets as the instrument has: 24 on most guitars, 18 on a ukulele…).
// prefs.frets = how many frets fill the view (the zoom); the zoom buttons add or take away one fret. The rest of
// the neck is reached with the scrollbar or by dragging. The app always opens at 12.
const DEFAULT_FRETS = 12, MIN_FRETS = 5;
const neckFrets = () => inst().frets;
// Capo: state.capo = the fret it sits on (0 = none). It can go up to fret 12, leaving at least 5 frets above it.
const maxCapo = (i = inst()) => Math.min(12, i.frets - 5);
const capoText = (c = state.capo) => (c ? `capo ${c}` : 'no capo');
const viewFrets = () => Math.min(prefs.frets, neckFrets());
let config = null;
let prefs = {
  theme: 'light', lefty: false, frets: DEFAULT_FRETS, labels: 'names',
  sidebarWidth: 300, sidebarHidden: false, panelSide: 'left',
  boardOpen: true, chartOpen: true, progOpen: true, chartHeight: 290, progHeight: 120, chordMode: 'fit',
  shapeView: true, chordFeel: false, wood: 'maple', borrowed: false, scalePos: false, posSystem: 'box',
  favorites: [], favCol: false, // favourite chords ('pc:type' ids, app-wide) and the chart's Favorites column
  chartHide: { kinds: [], moods: [] }, chartMain: false, chartSort: 'usual', // the chart's Filter pop-up
  sound: true, volume: 0.6, playSpeed: 'medium',
  progBpm: 120, progLoop: true, progLen: 4, prog7ths: false, // the progression's tempo and loop, and Generate's choices
  progAdv: false, progClick: false, progCount: false, // the Progressions pane's Advanced row shown, the metronome, the count-in bar
};
let selectedChord = null; // id of the chord clicked in the chart or tree ('2:m7' = root pitch class : chord type)
let selectedBass = null;  // pitch class in the bass of the shown chord (an inversion or slash chord), null = its root
// What the neck shows: the switch above it (Scale | Chord | Find Chord).
// 'scale': the whole scale, or one position of it (prefs.scalePos: Whole Neck | Positions).
// 'chord': the chord picked in the chart, as one shape or all its notes (prefs.shapeView: One Shape | All Notes).
//          With no chord picked yet, the neck says to pick one. Picking a chord in the chart switches to it.
// 'find':  the chord finder (finder is set exactly while this view is on).
// Going to the Scale view unpicks the chord in the chart.
let view = 'scale';

// The chord chart of the current key. all = every chord on every note; otherwise only the chords that fit (and, with
// prefs.borrowed, the chords borrowed from the parallel key). Cached per key.
const chordCache = { k: null, fit: null, bor: null, all: null, par: null };
function chordColumns(all = prefs.chordMode === 'all', borrowed = prefs.borrowed) {
  const k = key();
  if (chordCache.k !== k) Object.assign(chordCache, { k, fit: null, bor: null, all: null, par: null });
  const m = all ? 'all' : borrowed ? 'bor' : 'fit';
  return chordCache[m] || (chordCache[m] = keyChords(k, { all, borrowed: !all && borrowed }));
}
const findChord = (id) => chordColumns(true).flatMap((c) => c.chords).find((c) => c.id === id) || null;
// The parallel key the borrowed chords come from (C Natural Minor for C Major).
const parKey = () => { chordColumns(); return chordCache.par || (chordCache.par = parallelKey(key())); }; // chordColumns() resets the cache for a new key
const parName = () => pretty(parKey().name);
const shownParName = () => `${played(pretty(parKey().rootName))} ${parKey().scale.name}`;
// Whether the chart in "Chords in Key" shows this chord: it fits the key, or it is borrowed and borrowed chords are on.
// A chord named by the chord finder is listed too (in a "Found" column of its own when it is in no other).
// A chord in the progression stays shown too (it may be outside the key: added from Every Chord, or the key changed).
const listed = (c) => c.fits || (prefs.borrowed && c.borrowed) || c.id === found?.id || (prefs.favCol && isFav(c.id)) || progHas(c.id);
const listedInKey = (c) => c.fits || (prefs.borrowed && c.borrowed);
// The chord shown on the neck: the selected chord, with the chosen bass note (C/E), or null.
function shownChord() {
  const c = view === 'chord' && selectedChord ? findChord(selectedChord) : null;
  return c ? slashChord(c, selectedBass, key()) : null;
}
// Where a chord stands in the key, in words: "ii in C Major", "♭VII, borrowed from C Natural Minor", "not in C Major".
function chordPlace(c) {
  if (c.roman) return `${c.roman} in ${shownKeyName()}`;
  if (c.fits) return `in ${shownKeyName()}`;
  if (c.borrowed) return `${c.broman}, borrowed from ${shownParName()}`;
  return `not in ${shownKeyName()}`;
}
// With a capo, notes and chords are named one way only (prefs.capoNames, Options menu and the Capo pop-up):
// 'real' = what sounds (A with a capo on fret 2), 'played' = as if the capo were the nut (that A is called G, the
// shape the hand holds). The Key tile and Info's Key section always keep the real key.
const asPlayed = () => state.capo > 0 && prefs.capoNames === 'played';
const playedCache = { k: null, capo: 0, key: null, letters: 0 };
function playedKey() {
  const k = key();
  if (playedCache.k !== k || playedCache.capo !== state.capo) {
    const pk = buildKey((k.rootPc - state.capo + 12) % 12, k.scale.id);
    Object.assign(playedCache, { k, capo: state.capo, key: pk, letters: 'CDEFGAB'.indexOf(pk.rootName[0]) - 'CDEFGAB'.indexOf(k.rootName[0]) });
  }
  return playedCache;
}
const UNPRETTY = { '𝄪': '##', '♯': '#', '♭': 'b', '𝄫': 'bb' };
// Every note name in a shown text (note names, chord names, lists of notes), as played when that is the setting:
// 'A C♯ E' → 'G B D', 'A/C♯' → 'G/B'. Only for texts made of note and chord names (scale names have capitals too).
function played(s) {
  if (!asPlayed()) return s;
  const { letters } = playedKey();
  return String(s).replace(/[A-G](?:𝄪|𝄫|♯|♭)?/gu, (m) => pretty(shiftName(m[0] + (UNPRETTY[m.slice(1)] || ''), -state.capo, letters)));
}
// A saved chord's name is the user's own words after the root: only its root (and bass) are note names.
const cName = (c) => {
  const t = (c.base || c).type;
  if (!t?.custom || !asPlayed()) return played(c.name);
  const head = pretty(c.root) + t.sym;
  return played(pretty(c.root)) + t.sym + played(c.name.slice(head.length));
};
// The key's name where chords and neck notes are named: the real key, or the key as played (G Major for A Major, capo 2).
const shownKeyName = () => (asPlayed() ? pretty(playedKey().key.name) : keyName());
const chordNotes = (c) => played(c.notes.map((n) => pretty(n.name)).join(' '));

// Chord shapes (Phase 5): playable fingerings of the selected chord in the current tuning (shapes.js).
// prefs.shapeView: the neck shows one shape with its fingers (on) or every place the chord's notes sit (off).
const shapeCache = new Map(); // 'chord id|tuning id|capo' → shapes
let shapeIdx = 0;             // which shape of the selected chord is shown
let shapeFor = null;          // the chord + tuning shapeIdx belongs to
let revealShape = false;      // scroll the neck to the shape after the next draw
// With a capo the shapes are worked out for the strings as the capo leaves them (each one starting at the capo),
// then moved up the neck: an open string becomes the capo fret, fret 2 above the capo becomes capo + 2.
// A short string (banjo) starting above the capo is left as it is. sh.rel keeps the frets counted from the capo.
function shapesOf(chord) {
  const capo = state.capo;
  const k = `${chord.id}|${state.tuning}|${capo}`;
  if (!shapeCache.has(k)) {
    const t = tun();
    const eff = t.starts.map((st) => Math.max(st, capo)); // the fret each string now sounds open from
    const pitches = t.pitches.map((p, i) => p + eff[i] - t.starts[i]);
    const virt = capo ? { strings: pitches.map((p) => pitchName(p)), pitches, starts: t.starts } : t;
    const list = chordShapes(chord, virt, { rootBass: inst().rootBass, frets: neckFrets() - capo, bass: chord.bass?.pc ?? null });
    shapeCache.set(k, !capo ? list : list.map((sh) => ({
      ...sh, rel: sh.frets,
      frets: sh.frets.map((f, i) => (f < 0 ? f : f === 0 ? eff[i] - t.starts[i] : f + capo)),
      barres: sh.barres.map((b) => ({ ...b, fret: b.fret + capo })),
    })));
  }
  let list = shapeCache.get(k);
  // The fingering made in the chord finder, and the one a progression block keeps (the block the neck shows), join
  // the chord's shapes (in their place up the neck), unless they are one already.
  for (const extra of [userShape, blockShape]) {
    if (extra?.key !== k || list.some((sh) => sh.frets.join() === extra.shape.frets.join())) continue;
    list = [...list, extra.shape].sort((a, b) => a.position - b.position);
  }
  return list;
}
const defIdx = (list) => defaultShape(list, inst().rootBass ? 3 : 4); // the shape a chord shows first (its usual one)
// A shape's frets counted from the nut (as the finder and progression blocks keep them): -1 = muted.
const absFrets = (sh, t = tun()) => sh.frets.map((f, i) => (f < 0 ? -1 : f + t.starts[i]));
const shapeKey = (c) => `${c.id}|${state.tuning}|${state.capo}`;
// The shapes of a chord (default: the one shown) and the one shown. A new chord or tuning starts on its usual shape.
function shapeInfo(chord = shownChord()) {
  if (!chord) return null;
  const list = shapesOf(chord);
  if (!list.length) return { list, idx: -1, shape: null };
  const k = shapeKey(chord);
  if (shapeFor !== k) { shapeFor = k; shapeIdx = defIdx(list); revealShape = true; }
  return { list, idx: shapeIdx, shape: list[shapeIdx] };
}
// A shape's frets as a chord book writes them (with a capo: counted from the capo).
const shapeFrets = (sh) => (sh.rel || sh.frets).map((f) => (f < 0 ? '×' : f)).join(' ') + (state.capo ? `, ${capoText()}` : '');
const canStepShape = (dir) => {
  const info = prefs.shapeView ? shapeInfo() : null;
  return !!info?.shape && info.idx + dir >= 0 && info.idx + dir < info.list.length;
};
function stepShape(dir) { if (canStepShape(dir)) setShape(shapeIdx + dir); }
function setShape(i) {
  const info = shapeInfo();
  if (!info?.list[i]) return;
  shapeIdx = i;
  revealShape = true;
  if (!prefs.shapeView) setPrefs({ shapeView: true });
  drawBoard();
  renderInfo();
  refreshCommands();
  const sh = info.list[i];
  // The neck shows a progression block: the block now plays this shape (its usual one: no fingering kept).
  const b = shownBlock();
  if (b != null) {
    const frets = i === defIdx(info.list) ? null : absFrets(sh);
    if (setBlockFrets(b, frets)) { status(`Bar ${barOf(b)} now plays ${cName(shownChord())} as shape ${i + 1} of ${info.list.length}: ${sh.label} (${shapeFrets(sh)})`); return; }
  }
  status(`${shownChord().name}, shape ${i + 1} of ${info.list.length}: ${sh.label} (${shapeFrets(sh)})`);
}

// Scale positions (prefs.scalePos): with no chord shown, the neck shows one hand-sized piece of the scale at a time
// (positions.js); ← → step along the neck. prefs.posSystem: 'box' (one hand position) or 'nps' (3 notes per string).
let posIdx = 0;        // which position is shown
let posFor = null;     // the setup posIdx belongs to
let revealPos = false; // scroll the neck to the position after the next draw
const posCache = new Map();
function posInfo() {
  if (!prefs.scalePos) return null;
  const k = `${state.root}|${state.scale}|${state.tuning}|${state.capo}|${prefs.posSystem}`;
  if (!posCache.has(k)) posCache.set(k, scaleBoxes(key(), tun(), { frets: neckFrets(), capo: state.capo, system: prefs.posSystem }));
  const r = posCache.get(k);
  if (posFor !== k) { posFor = k; posIdx = 0; revealPos = true; }
  posIdx = clamp(posIdx, 0, Math.max(r.list.length - 1, 0));
  return { ...r, idx: posIdx, pos: r.list[posIdx] || null };
}
const perString = () => (key().notes.length <= 5 ? 2 : 3);
const posName = (r) => (r.system === 'nps' ? `${r.per} per string` : 'box');
const canStepPos = (dir) => { const r = view === 'scale' && posInfo(); return !!r?.pos && r.idx + dir >= 0 && r.idx + dir < r.list.length; };
function stepPos(dir) {
  if (!canStepPos(dir)) return;
  posIdx += dir;
  revealPos = true;
  drawBoard();
  renderInfo();
  refreshCommands();
  const r = posInfo();
  status(`${keyName()}, position ${r.idx + 1} of ${r.list.length} (${posName(r)}): frets ${r.pos.lo}–${r.pos.hi}`);
}
// Scale view: Whole Neck (off) or Positions (on). Switches to the Scale view.
function setScalePos(on) {
  setPrefs({ scalePos: on });
  if (on) revealPos = true;
  if (view !== 'scale') setView('scale', { quiet: true }); else { drawBoard(); renderInfo(); refreshCommands(); }
  const r = posInfo();
  status(on ? `Scale positions: ${r.list.length} positions of ${keyName()}, ← → to step along the neck` : `Showing all of ${shownKeyName()}`);
}
function setPosSystem(sys) {
  setPrefs({ posSystem: sys, scalePos: true });
  if (view !== 'scale') setView('scale', { quiet: true });
  drawBoard();
  renderInfo();
  const r = posInfo();
  status(r.system === sys ? `Scale positions: ${posName(r)}` : `Scale positions: ${posName(r)} (the only kind for this ${perString() === 2 ? 'scale' : 'tuning'})`);
}

// Chord finder: click the neck where your fingers go and the app names the chord.
// finder.frets: one per string, the fret it sounds at counted from the nut (-1 = muted). A string with no note placed
// rings open (with a capo: at the capo; a banjo's short string: at its own start). Clicking the nut or left of it
// mutes a string (again: open). Clicking a fret puts the string's note there (again: back to open).
// found: the chord named (the one picked of the names found): { id (chart chord id), bass (pc or null), frets, setup }.
// It stays after "Show Chord" with the user's own fingering as one of its shapes (userShape), and the chart shows it in
// a "Found" column when it isn't in the chart already. Selecting another chord or clearing it drops it.
let finder = null;     // null = off
let finderPick = 0;    // which of the names found is in use
let found = null;
let userShape = null;  // { key: shapesOf key, shape }: the fingering made in the finder, kept with the chord's shapes
let blockShape = null; // the same for the fingering of the progression block the neck shows (showProgItem)
let boardMoved = false; // the last press on the neck was a drag (scrolling), not a click
const setupKey = () => `${state.instrument}|${state.tuning}|${state.capo}`;
const openFret = (i, t = tun()) => Math.max(t.starts[i], state.capo);
// The notes held: [{ string, fret, pitch, pc }], low string first.
function finderNotes() {
  const t = tun();
  return finder.frets.map((fret, string) => (fret < 0 ? null : { string, fret, pitch: t.pitches[string] + fret - t.starts[string], pc: (t.pitches[string] + fret - t.starts[string]) % 12 })).filter(Boolean);
}
// The names the notes held could have, best first: root in the bass, every note there, fits the key, simple type.
// Each: { chord (with its bass: Am7/G), base (the chart's chord), missing }.
let finderCache = { k: null, list: [] };
function finderResults() {
  if (!finder) return [];
  const notes = finderNotes();
  const k = `${finder.frets.join()}|${state.root}|${state.scale}|${state.tuning}`;
  if (finderCache.k === k) return finderCache.list;
  const bass = notes.length ? notes.reduce((a, b) => (b.pitch < a.pitch ? b : a)) : null;
  const rank = (c) => (c.fits ? 0 : c.borrowed ? 1 : 2);
  const list = !bass ? [] : identifyChords(notes.map((n) => n.pc), bass.pc).map((r) => {
    const base = findChord(`${r.rootPc}:${r.type.id}`);
    return base && { chord: slashChord(base, bass.pc, key()), base, missing: r.missing, rootBass: r.rootBass, order: r.order };
  }).filter(Boolean).sort((a, b) => b.rootBass - a.rootBass || a.missing.length - b.missing.length || rank(a.base) - rank(b.base) || a.order - b.order);
  finderCache = { k, list };
  return list;
}
const finderPicked = () => finderResults()[finderPick] || null;
function updateFound() {
  if (!finder) return;
  const r = finderPicked();
  found = r ? { id: r.base.id, bass: r.chord.bass ? r.chord.bass.pc : null, frets: finder.frets.slice(), setup: setupKey() } : null;
}
// A note's name in the finder: as the picked chord spells it, else as the key does.
const noteNameIn = (pc, c = finderPicked()?.chord) => c?.notes.find((n) => n.pc === pc)?.name || key().byPc.get(pc)?.name || DEFAULT_ROOT[pc];
// The finder's fingering as a chord shape (shapes.js form): frets counted from each string's start, fingers, barres.
function fingeringShape(abs) {
  const t = tun(), capo = state.capo;
  const rel = abs.map((f, i) => (f < 0 ? -1 : f - openFret(i, t)));
  const hand = assignFingers(rel) || { fingers: rel.map(() => 0), barres: [] };
  const fretted = rel.filter((f) => f > 0);
  const opens = rel.some((f, i) => f === 0 && !t.starts[i]);
  const position = opens || !fretted.length ? 0 : Math.min(...fretted);
  const played = abs.map((f, i) => (f < 0 ? null : t.pitches[i] + f - t.starts[i]));
  const low = played.reduce((b, p, i) => (p != null && (b < 0 || p < played[b]) ? i : b), -1);
  return { frets: abs.map((f, i) => (f < 0 ? -1 : f - t.starts[i])), rel: capo ? rel : undefined, fingers: hand.fingers,
    barres: hand.barres.map((b) => ({ ...b, fret: b.fret + capo })), position, label: 'Your shape', bass: low, user: true, score: -Infinity, // never the shape shown first
    reach: fretted.length ? Math.max(...fretted) : 0 };
}
const fretsText = (abs) => abs.map((f, i) => (f < 0 ? '×' : f - openFret(i))).join(' ');

function setFinder(on) {
  if (on) {
    // Start from the shape shown, if there is one; else every string open.
    const sh = shownChord() && prefs.shapeView ? shapeInfo()?.shape : null;
    const t = tun();
    // What the neck showed before, so Cancel can put it back.
    const before = view === 'chord' && selectedChord ? { chord: selectedChord, bass: selectedBass, found, userShape, shapeIdx, shapeFor } : null;
    finder = { frets: t.strings.map((_, i) => (sh ? (sh.frets[i] < 0 ? -1 : sh.frets[i] + t.starts[i]) : openFret(i, t))), setup: setupKey(), before };
    finderPick = 0;
    selectedChord = null;
    selectedBass = null;
    view = 'find';
    updateFound();
  } else {
    // Cancel (Esc): back to the chord shown before the finder opened (same shape), if the setup hasn't changed.
    const b = finder?.setup === setupKey() ? finder.before : null;
    finder = null;
    if (b && !selectedChord) ({ chord: selectedChord, bass: selectedBass, found, userShape, shapeIdx, shapeFor } = b);
    if (!selectedChord) { found = null; userShape = null; }
    view = selectedChord ? 'chord' : 'scale';
  }
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  status(on ? 'Find Chord: click the neck where your fingers go. Strings left alone ring open; click the nut (or left of it) to mute a string.' : selectedChord ? `Showing ${cName(shownChord())} again` : `Showing all of ${shownKeyName()} again`);
}

// The switch above the neck. Leaving the finder for the Chord view shows the chord found (if any) with your fingering.
// The Chord view with no chord picked opens the chord chart, and the neck says to pick a chord there.
function setView(v, { quiet = false } = {}) {
  if (v === 'find') { if (!finder) setFinder(true); return; }
  if (finder) {
    if (v === 'chord' && found) { showFound(); return; }
    finder = null;
    found = null; userShape = null;
  }
  view = v;
  if (v === 'chord') {
    revealShape = true;
    if (!selectedChord && PHONE) setPhoneTab('chart');
    else if (!selectedChord && !prefs.chartOpen) setChartOpen(true);
  } else {
    // The Scale view unpicks the chord in the chart too (user): nothing stays orange that the neck doesn't show.
    revealPos = true;
    selectedChord = null; selectedBass = null; found = null; userShape = null; blockShape = null;
  }
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  if (quiet) return;
  if (v === 'scale') {
    const r = posInfo();
    status(r ? `Scale positions: ${r.list.length} positions of ${keyName()}, ← → to step along the neck` : `Showing all of ${shownKeyName()}`);
  } else if (!selectedChord) status('Chord view: pick a chord in the chord chart to see it on the neck');
  else status(`Showing ${shownChord().name}. Esc clears it.`);
}
// Chord view: One Shape (on) or All Notes (off). Switches to the Chord view.
function setShapeView(on) {
  setPrefs({ shapeView: on });
  revealShape = on;
  if (view !== 'chord') setView('chord', { quiet: true }); else { drawBoard(); renderInfo(); refreshCommands(); }
  if (view !== 'chord') return; // the finder showed its chord instead
  status(!selectedChord ? 'Chord view: pick a chord in the chord chart to see it on the neck'
    : on ? 'Showing a chord shape with its fingering' : 'Showing every place the chord’s notes sit');
}
// A click on the neck in the finder: string + fret (-1 = the nut or left of it).
function finderClick(string, fret) {
  const f = finder.frets, open = openFret(string);
  // The nut, behind the capo, or below a short string's start: a placed note goes back to open first, then mute, then open.
  if (fret < open) f[string] = f[string] === open ? -1 : open;
  else if (fret === open) f[string] = open;
  else f[string] = f[string] === fret ? open : fret;
  finderPick = 0;
  updateFound();
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  if (f[string] >= 0) hearNote(string, f[string]);
  const r = finderPicked(), notes = finderNotes();
  status(r ? `${cName(r.chord)} = ${chordNotes(r.chord)} (${chordPlace(r.chord)}): ${fretsText(f)}` : notes.length ? `${played([...new Set(notes.map((n) => pretty(noteNameIn(n.pc))))].join(' '))}: ${canSaveChord() ? 'Unknown chord (name it under the neck and press Enter to save it)' : new Set(notes.map((n) => n.pc)).size < 2 ? 'one note' : 'two notes'}` : 'Every string muted');
}
function setFinderPick(i) {
  const list = finderResults();
  if (!list.length) return;
  finderPick = (i + list.length) % list.length;
  updateFound();
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  const r = finderPicked();
  status(`${cName(r.chord)} = ${chordNotes(r.chord)} (${chordPlace(r.chord)})`);
}
// Leave the finder and show the chord found like a chord picked in the chart, starting on the fingering made.
function showFound() {
  if (!found) return;
  finder = null;
  view = 'chord';
  selectedChord = found.id;
  selectedBass = found.bass;
  const c = shownChord();
  if (found.frets) {
    const k = `${c.id}|${state.tuning}|${state.capo}`;
    userShape = { key: k, shape: fingeringShape(found.frets) };
    const list = shapesOf(c);
    shapeFor = k;
    shapeIdx = Math.max(0, list.findIndex((sh) => sh.frets.join() === userShape.shape.frets.join()));
    revealShape = true;
    if (!prefs.shapeView) setPrefs({ shapeView: true });
  }
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  document.querySelector(`#chart .chord[data-chord="${CSS.escape(found.id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  status(`${cName(c)} = ${chordNotes(c)} (${chordPlace(c)}): your shape. ← → other shapes, Esc clears.`);
}

// ---------- Saved chords (Find Chord → Save as) ----------
// Notes with no chord name (3 or more different ones) can be saved as a chord type of the user's own (theory.js
// setCustomChords, prefs.customChords), from the Save as box under the neck. The name is made up for them
// (describeChord: 'sus4(♭9)') and can be changed; the root is the lowest note. A saved chord works in every key: Find Chord names it, the
// chart lists it wherever it fits (Filter → Kind: Saved), and it goes into the favourites.
function canSaveChord() {
  return !!finder && !finderPicked() && new Set(finderNotes().map((n) => n.pc)).size >= 3;
}
// Puts a new list of saved chords in use and drops everything worked out from the old one.
function applyCustomChords(list) {
  setCustomChords(list);
  setPrefs({ customChords: customChords() });
  chordCache.k = null; shapeCache.clear(); finderCache.k = null; // ids never change, so the shape shown stays
  const ok = (id) => !/:user\d+/.test(id) || CHORD_TYPES.some((t) => t.id === id.split(':')[1].split('/')[0]);
  const favs = prefs.favorites.filter(ok);
  if (favs.length !== prefs.favorites.length) setPrefs({ favorites: favs });
  if (selectedChord && !ok(selectedChord)) { selectedChord = null; selectedBass = null; userShape = null; if (view === 'chord') view = 'scale'; }
  if (found && !ok(found.id)) found = null;
  if (finder) { finderPick = 0; updateFound(); }
}
// A saved chord's name may not be one a chord type already has (with the same root it would read the same).
function chordSymTaken(sym, exceptId) {
  const low = sym.toLowerCase();
  const t = CHORD_TYPES.find((x) => x.id !== exceptId && x.sym.toLowerCase() === low);
  return t ? (t.custom ? 'another of your saved chords' : `the ${t.name} chord`) : null;
}
const symText = (s) => s.trim().replace(/\s+/g, ' ');
// The name field in the Find Chord caption (in place of a button): the chord's full name with the lowest note as its
// root, made up by describeChord and free to change. Enter (or the small tick at its end) saves it. What was typed is
// kept while the same notes are held (the caption is redrawn often); new notes bring a new made-up name.
let saveName = { key: null, made: '', value: '' };
function saveChordInfo() {
  const notes = [...finderNotes()].sort((a, b) => a.pitch - b.pitch);
  const pcs = [...new Set(notes.map((n) => n.pc))];
  const rootPc = notes[0].pc, root = noteNameIn(rootPc, null);
  const d = describeChord(pcs, rootPc);
  const k = `${pcs.join()}|${rootPc}|${asPlayed() ? state.capo : 0}`;
  if (saveName.key !== k) { const made = played(pretty(root)) + d.sym; saveName = { key: k, made, value: made }; }
  return { pcs, rootPc, root, d };
}
function saveNameField() {
  saveChordInfo();
  const input = el('input', { type: 'text', class: 'cap-save-name', maxlength: 30, spellcheck: 'false', value: saveName.value, 'aria-label': 'Name to save the chord as' });
  input.addEventListener('input', () => { saveName.value = input.value; input.classList.remove('bad'); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveFoundChord(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = saveName.value = saveName.made; input.classList.remove('bad'); input.blur(); }
  });
  return el('span', { class: 'cap-save' }, el('span', { class: 'cap-save-label' }, 'Save as'),
    el('span', { class: 'cap-save-box' }, input,
      el('button', { class: 'cap-save-go', 'data-cmd': 'saveChord', 'aria-label': 'Save Chord', onclick: () => runCmd('saveChord') }, ico('check', 11))));
}
function saveFoundChord() {
  if (!canSaveChord()) return;
  const { pcs, rootPc, root, d } = saveChordInfo();
  // The field holds the whole name: the part after the root is what is saved (typed without the root, it is all of it).
  let v = symText(saveName.value);
  for (const r of [played(pretty(root)), pretty(root), root]) if (v.startsWith(r)) { v = v.slice(r.length).trim(); break; }
  const sym = v || d.sym;
  const taken = chordSymTaken(sym);
  const input = document.querySelector('#board-caption .cap-save-name');
  if (taken) {
    input?.classList.add('bad'); input?.focus();
    status(`“${played(pretty(root))}${sym}” is already the name of ${taken}: change the name, then press Enter`);
    return;
  }
  const list = customChords();
  let k = 1; while (list.some((t) => t.id === `user${k}`)) k++;
  const id = `user${k}`;
  list.push({ id, sym, iv: d.iv });
  applyCustomChords(list);
  const cid = `${rootPc}:${id}`;
  if (!isFav(cid)) setPrefs({ favorites: [...prefs.favorites, cid] });
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  const r = finderPicked();
  status(r ? `Saved ${cName(r.chord)} (${chordNotes(r.chord)}): Find Chord knows it now, and it is in your favourites` : `Saved “${sym}”`);
}
// Tools → Saved Chords…: rename or delete them.
function savedChordsDialog() {
  const list = customChords();
  const removed = new Set();
  const err = el('div', { class: 'sc-err' });
  const rows = el('div', { class: 'sc-list' });
  const inputs = new Map();
  const draw = () => rows.replaceChildren(...(list.length ? list.map((t) => {
    const input = inputs.get(t.id) || el('input', { type: 'text', class: 'ct-name', maxlength: 24, spellcheck: 'false', value: t.sym });
    inputs.set(t.id, input);
    const gone = removed.has(t.id);
    input.disabled = gone;
    return el('div', { class: `sc-item${gone ? ' gone' : ''}` }, input,
      el('span', { class: 'sc-iv' }, t.iv.map(pretty).join(' ')),
      el('button', { type: 'button', class: 'btn', onclick: () => { gone ? removed.delete(t.id) : removed.add(t.id); draw(); } }, gone ? 'Keep' : 'Delete'));
  }) : [el('p', { class: 'muted' }, 'No saved chords yet. In Find Chord (K), place 3 or more notes the app has no name for, then name it in the Save as box under the neck and press Enter.')]));
  draw();
  showModal({ title: 'Saved Chords', iconName: 'chord', width: 460,
    body: el('div', { class: 'ct sc' }, list.length ? el('p', { class: 'muted ct-intro' }, 'The name after the root note, and the notes counted from the root. Deleting one also takes it out of your favourites.') : null, rows, err),
    buttons: list.length ? [{ label: 'Cancel', value: undefined }, { label: 'Save', value: 'save', primary: true, run: () => {
      const keep = list.filter((t) => !removed.has(t.id));
      for (const t of keep) {
        const sym = symText(inputs.get(t.id).value);
        if (!sym) { err.textContent = 'A saved chord needs a name.'; return false; }
        const taken = chordSymTaken(sym, t.id) || (keep.some((o) => o !== t && symText(inputs.get(o.id).value).toLowerCase() === sym.toLowerCase()) ? 'another of your saved chords' : null);
        if (taken) { err.textContent = `“${sym}” is already the name of ${taken}.`; return false; }
      }
      return true;
    } }] : undefined }).then((v) => {
    if (v !== 'save') return;
    applyCustomChords(list.filter((t) => !removed.has(t.id)).map((t) => ({ ...t, sym: symText(inputs.get(t.id).value) })));
    drawBoard(); renderChart(); renderInfo(); refreshCommands();
    status(removed.size ? `Saved chords: ${removed.size} deleted` : 'Saved chords updated');
  });
}

const keyName = () => pretty(key().name);
const tuningNotes = () => tun().strings.map(pretty).join(' ');
// A tuning's name for display. Custom names are the user's own words, so b and # in them stay as typed.
const tName = (t = tun()) => (t.custom ? t.name : pretty(t.name));
const undoStack = [];
const redoStack = [];

// ---------- Sound (audio.js plays real recordings) ----------
// Click a note on the neck to hear it. The play bar at the bottom of the graphics area plays what the view shows:
// the scale (up and back down), or the chord strummed (from the bass string up) or note by note; while one plays,
// its button becomes Stop (stops and goes back to the start, without playing again; user). Strum has no Stop: a click
// strums again. Space does the same as the view's first button; Shift+Space = Note by Note.
// The sound comes from the instrument: each one plays with the nearest of the recorded sets (no choice to make).
// Pairs of strings sound twice (a hair apart, slightly out of tune with each other, like a real pair); the four low
// pairs of a 12-string guitar have a string an octave up.
const INSTRUMENT_SOUND = { guitalele: 'nylon', ukeBaritone: 'nylon', cuatroVe: 'nylon', balalaika: 'nylon', charango: 'uke' };
const GROUP_SOUND = { Bass: 'bass', Banjo: 'banjo', Ukulele: 'uke' };
const autoSound = (i = inst()) => INSTRUMENT_SOUND[i.id] || GROUP_SOUND[i.group] || 'steel';
const soundSet = () => autoSound();
const OLD_VOLUMES = { soft: 0.3, medium: 0.6, loud: 1 }; // prefs.volume was a word before the slider
const SPEEDS = { slow: 0.5, medium: 0.32, fast: 0.2 }; // seconds from one note to the next
const STRUM_GAP = 0.024; // seconds from one string to the next in a strum
const PLAY_TAIL = { scale: 0.9, arp: 1.2, strum: 1.8 }; // seconds after the last note starts before the button turns back to Play
const pitchAt = (string, fret, t = tun()) => t.pitches[string] + fret - t.starts[string];
// What the play bar is playing: { kind: 'scale'|'strum'|'arp', start, end: audio times }, or null.
let playing = null;
let flashQueue = []; // notes to light up, { t: audio time, string, fret, ms }; timed by the audio clock
let playRaf = 0;

function preloadSound() {
  const set = soundSet();
  // body[data-sound] tells the self-test whether the recordings load
  audio.loadSet(set).then(() => { document.body.dataset.sound = `${set} ok`; }, (e) => { document.body.dataset.sound = `${set} error: ${e.message}`; console.warn('sound', e); });
}
function stopSound() {
  if (progPlay) stopProgPlay(); // the progression too
  audio.stopAll();
  flashQueue = [];
  for (const g of document.querySelectorAll('#board .note.playing')) g.classList.remove('playing');
  if (playing) { playing = null; renderPlayBar(); }
}
// Light a note on the neck while it sounds (only notes that have a mark).
function flashNote(string, fret, ms) {
  const g = document.querySelector(`#board .note[data-string="${string}"][data-fret="${fret}"]`);
  if (!g) return;
  g.classList.remove('playing');
  void g.getBoundingClientRect(); // restart the fade
  g.classList.add('playing');
  setTimeout(() => g.classList.remove('playing'), ms);
}
// Every frame while something plays: light the notes whose time has come; turn Stop back into Play at the end.
function playTick() {
  playRaf = 0;
  const now = audio.now();
  while (flashQueue.length && flashQueue[0].t <= now) { const f = flashQueue.shift(); flashNote(f.string, f.fret, f.ms); }
  if (playing && now >= playing.end) { playing = null; renderPlayBar(); }
  if (flashQueue.length || playing) playRaf = setTimeout(playTick, 15); // a timer, not a frame callback: it also runs when the window is behind another
}
const startTick = () => { if (!playRaf) playRaf = setTimeout(playTick, 0); };
// Play [{ string, fret }] one after another, gap seconds apart (0 = together). ring: seconds each note rings before
// it is damped (null = let it ring). kind: which play-bar button this is (none for a click on the neck).
async function playNotes(notes, { gap = 0, ring = null, gain = 0.8, flash = 450, stop = true, kind = null } = {}) {
  if (!prefs.sound || !notes.length) return;
  if (stop) stopSound();
  const set = soundSet();
  try { await audio.ready(set); } catch (e) { status(`The sound could not be loaded (${e.message})`); return; }
  const base = audio.now() + 0.01;
  notes.forEach((n, j) => {
    const at = j * gap;
    soundNote(n, at, { set, gain, length: typeof ring === 'function' ? ring(j) : ring });
    flashQueue.push({ t: base + at, string: n.string, fret: n.fret, ms: Math.max(flash, gap * 1000) });
  });
  flashQueue.sort((a, b) => a.t - b.t);
  if (kind) { playing = { kind, start: base, end: base + (notes.length - 1) * gap + PLAY_TAIL[kind] }; renderPlayBar(); }
  startTick();
}
// One string sounding (with its pair on instruments with pairs of strings), at seconds from now.
function soundNote(n, at, { set = soundSet(), gain = 0.8, length = null } = {}) {
  const t = tun(), i = inst();
  const pitch = pitchAt(n.string, n.fret, t), voice = `s${n.string}`;
  audio.playNote(pitch, { set, at, voice, gain, length });
  if (i.courses) {
    const octave = i.id === 'guitar12' && n.string < 4 && t.strings.length === 6;
    audio.playNote(pitch + (octave ? 12 : 0), { set, at: at + (octave ? 0.006 : 0.012), voice: `${voice}b`, gain: gain * (octave ? 0.45 : 0.6), cents: octave ? 0 : 5, length });
  }
}
// One note: a click on the neck.
function hearNote(string, fret) { playNotes([{ string, fret }], { gain: 0.85, stop: false }); }

// The chord shown (its shape; with All Notes, the shape it would show), or the notes placed in the finder.
function chordSoundNotes() {
  const t = tun();
  if (finder) return finderNotes().map(({ string, fret }) => ({ string, fret }));
  const c = shownChord();
  const sh = c && shapeInfo(c)?.shape;
  return sh ? sh.frets.map((f, string) => (f < 0 ? null : { string, fret: f + t.starts[string] })).filter(Boolean) : [];
}
// The scale shown: the position's notes, or one octave from the lowest key note (each note on the string nearest the
// nut, like an open-position scale), up and back down.
function scaleSoundNotes() {
  const t = tun(), k = key();
  const r = view === 'scale' ? posInfo() : null;
  let up;
  if (r?.pos) up = r.pos.notes.map(({ string, fret }) => ({ string, fret, pitch: pitchAt(string, fret, t) }));
  else {
    const pcs = new Set(k.notes.map((n) => n.pc));
    const lowest = Math.min(...t.strings.map((_, s) => pitchAt(s, openFret(s, t), t)));
    const from = lowest + (((k.rootPc - lowest) % 12) + 12) % 12;
    up = [];
    for (let p = from; p <= from + 12; p++) {
      if (!pcs.has(p % 12)) continue;
      let best = null;
      t.strings.forEach((_, s) => {
        const fret = p - t.pitches[s] + t.starts[s];
        if (fret < openFret(s, t) || fret > neckFrets()) return;
        const off = fret - openFret(s, t);
        if (!best || off < best.off) best = { string: s, fret, off, pitch: p };
      });
      if (best) up.push(best);
    }
  }
  up.sort((a, b) => a.pitch - b.pitch);
  up = up.filter((n, j) => !j || n.pitch !== up[j - 1].pitch);
  return [...up, ...up.slice(0, -1).reverse()];
}
const canPlayChord = () => !!(finder ? finderNotes().length : chordSoundNotes().length);
function playScale() {
  const notes = scaleSoundNotes(), gap = SPEEDS[prefs.playSpeed] || SPEEDS.medium;
  playNotes(notes, { gap, ring: (j) => (j === notes.length - 1 ? null : gap * 1.6), kind: 'scale' });
  status(`Playing ${shownKeyName()}${view === 'scale' && posInfo()?.pos ? `, position ${posInfo().idx + 1}` : ''}`);
}
function playChord(arp = false) {
  const notes = chordSoundNotes();
  if (!notes.length) return;
  if (arp) playNotes(notes, { gap: SPEEDS[prefs.playSpeed] || SPEEDS.medium, kind: 'arp' });
  else playNotes(notes, { gap: STRUM_GAP, gain: 0.62, flash: 700, kind: 'strum' });
  const name = finder ? (finderPicked() ? cName(finderPicked().chord) : 'the notes placed') : cName(shownChord());
  status(`${arp ? 'Playing' : 'Strumming'} ${name}`);
}
// A play-bar button: plays; while it plays, stops (and is back at the start: the next click plays from the top).
function togglePlay(kind) {
  if (playing?.kind === kind) {
    if (kind === 'strum') { playChord(false); return; } // Strum has no Stop: strum again
    stopSound();
    status('Stopped');
    return;
  }
  if (kind === 'scale') playScale(); else playChord(kind === 'arp');
}
// The play-bar buttons of the view in use.
const playKinds = () => (view === 'scale' ? ['scale'] : ['strum', 'arp']);
// Space: the view's first button (or the one playing).
function playView() {
  if (playing && playKinds().includes(playing.kind)) togglePlay(playing.kind);
  else if (view === 'scale' && !finder) togglePlay('scale');
  else if (canPlayChord()) togglePlay('strum');
}
function setSound(changes) {
  setPrefs(changes);
  audio.setVolume(prefs.volume);
  audio.setMuted(!prefs.sound);
  if (!prefs.sound) stopSound();
  renderPlayBar();
  refreshCommands();
}

// The play controls: the view's play buttons, the speed and the volume. They sit at the right of the caption line
// under the neck (user, 2026-12-06), before its Clear / Done buttons: every caption puts this one element back in
// its row (it is moved, never rebuilt, by the caption's redraws).
const PLAY_LABELS = { scale: 'Play Scale', strum: 'Strum', arp: 'Notes' };
const PLAY_CMDS = { scale: 'playScale', strum: 'playStrum', arp: 'playArp' };
const SPEED_ORDER = ['slow', 'medium', 'fast'];
const SPEED_NAMES = { slow: 'Slow', medium: 'Medium', fast: 'Fast' };
const playBar = el('div', { id: 'play-bar', role: 'toolbar', 'aria-label': 'Playback' });
function renderPlayBar() {
  const bar = playBar;
  if (playing && !playKinds().includes(playing.kind)) { stopSound(); return; } // the view changed: stop what it played
  const btn = (kind) => {
    const on = playing?.kind === kind;
    if (kind === 'strum') {
      // No Stop: while the chord rings, a bar fills the button from left to right (its place in time survives a redraw).
      const fill = on ? el('span', { class: 'pb-fill' }) : null;
      if (fill) { const len = playing.end - playing.start; fill.style.animationDuration = `${len}s`; fill.style.animationDelay = `${-(audio.now() - playing.start)}s`; }
      return el('button', { class: `pb-play pb-strum${on ? ' active' : ''}`, 'data-cmd': PLAY_CMDS[kind], onclick: () => runCmd(PLAY_CMDS[kind]) },
        fill, ico('play', 16), el('span', {}, PLAY_LABELS[kind]));
    }
    return el('button', { class: `pb-play${on ? ' active' : ''}`, 'data-cmd': PLAY_CMDS[kind], onclick: () => runCmd(PLAY_CMDS[kind]) },
      ico(on ? 'stop' : 'play', 16), el('span', {}, on ? 'Stop' : PLAY_LABELS[kind]));
  };
  const vol = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(prefs.volume * 100)), 'aria-label': 'Volume', class: 'pb-vol' });
  vol.style.setProperty('--v', `${vol.value}%`);
  vol.addEventListener('input', () => {
    vol.style.setProperty('--v', `${vol.value}%`);
    prefs.volume = vol.value / 100;
    audio.setVolume(prefs.volume);
    if (!prefs.sound && prefs.volume > 0) setSound({ sound: true });
  });
  vol.addEventListener('change', () => { setPrefs({ volume: vol.value / 100 }); vol.blur(); });
  bar.classList.toggle('muted', !prefs.sound);
  const sp = SPEED_ORDER.includes(prefs.playSpeed) ? prefs.playSpeed : 'medium';
  const nextSp = SPEED_ORDER[(SPEED_ORDER.indexOf(sp) + 1) % SPEED_ORDER.length];
  const speed = el('button', { class: 'icon-btn pb-speed', 'aria-label': `Speed: ${SPEED_NAMES[sp]}`,
    'data-tip-title': `Speed: ${SPEED_NAMES[sp]}`, 'data-tip': `How fast Play Scale and Notes go. Click for ${SPEED_NAMES[nextSp]}.`, onclick: () => runCmd('speedNext') },
    ico(`speed${SPEED_NAMES[sp]}`, 18));
  bar.replaceChildren(
    el('span', { class: 'pb-group pb-buttons' }, playKinds().map(btn)),
    speed,
    el('span', { class: 'pb-group pb-volume' },
      el('button', { class: 'icon-btn pb-mute', 'aria-label': prefs.sound ? 'Turn sound off' : 'Turn sound on', 'data-tip-title': prefs.sound ? 'Sound On' : 'Sound Off', 'data-tip': 'Click to turn the sound off or on.', onclick: () => runCmd('soundOn') },
        ico(prefs.sound ? 'sound' : 'soundOff', 18)),
      vol));
  refreshCommands();
}

// ---------- Commands (menus, quick access, search and shortcuts all use these) ----------
const disp = (k, v, label, iconName, tip) => ({ label, icon: iconName, tip, checked: () => prefs[k] === v, run: () => setDisplay({ [k]: v }) });
const dispTog = (k, label, iconName, tip) => ({ label, icon: iconName, tip, checked: () => !!prefs[k], run: () => setDisplay({ [k]: !prefs[k] }) });
// Fretboard wood.
const wood = (w, label, tip) => ({ label, icon: 'fretboard', key: 'W', tip, checked: () => prefs.wood === w, run: () => setDisplay({ wood: w }) });
const soon = (label, iconName, phase, tip) => ({ label, icon: iconName, soon: phase, tip: tip || `Coming in ${phase}.` });

// Which side of the window the Setup panel is on (left or right; the user's choice, saved).
const panelSide = (side, label, tip) => ({ label, icon: side === 'left' ? 'panelLeft' : 'panelRight', tip, checked: () => (prefs.panelSide === 'right') === (side === 'right'), run: () => { setPrefs({ panelSide: side }); applyLayoutPrefs(); refreshCommands(); } });
const CMD = {
  panelLeft: panelSide('left', 'Panel on the Left', 'Put the Setup panel (key, scale, instrument, tuning and Info) on the left of the window.'),
  panelRight: panelSide('right', 'Panel on the Right', 'Put the Setup panel (key, scale, instrument, tuning and Info) on the right of the window.'),
  chordChart: { label: 'Chord Chart', icon: 'chart', key: 'C', tip: 'Every chord that fits the key, grouped by note. Click a chord to light up its notes on the neck.', checked: () => prefs.chartOpen, run: () => setChartOpen(!prefs.chartOpen) },
  progressions: { label: 'Progressions', icon: 'progression', tip: 'Show or hide the Progressions pane, where you build a chord progression and play it.', checked: () => !!prefs.progOpen, run: () => setProgOpen(!prefs.progOpen) },
  progPlay: { get label() { return progPlay ? 'Stop Progression' : 'Play Progression'; }, icon: 'play', key: 'Space', tip: 'Play the progression: each chord for its length (one bar = 4 beats), with the progression’s strum pattern, the neck showing its shape. Click again to stop.', enabled: () => prefs.sound && (!!progPlay || state.prog.length > 0), run: toggleProgPlay },
  progLoop: { label: 'Loop Progression', short: 'Loop', icon: 'loop', tip: 'Play the progression round and round until you stop it.', checked: () => prefs.progLoop, run: () => { setPrefs({ progLoop: !prefs.progLoop }); renderProg(); status(prefs.progLoop ? 'Progression: loops until you stop it' : 'Progression: plays once'); } },
  progAdv: { label: 'Advanced Progression Options', short: 'Advanced', icon: 'options', tip: 'A second row in the Progressions toolbar: the strum pattern, the metronome, a count-in bar and which section plays. Chords get a handle on their right edge to make them longer or shorter.', checked: () => !!prefs.progAdv,
    run: () => { // the pane grows by the row's height, so the chords keep their room
      const on = !prefs.progAdv;
      setPrefs({ progAdv: on, progHeight: Math.max(MIN_PROG, prefs.progHeight + (on ? ADV_ROW_H : -ADV_ROW_H)) });
      applyLayoutPrefs(); renderProg(); status(prefs.progAdv ? 'Advanced: strum pattern, metronome, count-in and section in the second row; drag a chord’s right edge to change its length' : 'Advanced options hidden (the strum pattern and chord lengths still play; the whole song plays)'); } },
  progClick: { label: 'Metronome', icon: 'metronome', tip: 'A click on every beat while the progression plays (a higher one on the first beat of each bar).', checked: () => !!prefs.progClick,
    run: () => { setPrefs({ progClick: !prefs.progClick }); renderProg(); status(prefs.progClick ? 'Metronome on: a click on every beat while the progression plays' : 'Metronome off'); } },
  progCount: { label: 'Count-In Bar', short: 'Count-in', icon: 'metronome', tip: 'One bar of clicks (1, 2, 3, 4) before the progression starts.', checked: () => !!prefs.progCount,
    run: () => { setPrefs({ progCount: !prefs.progCount }); renderProg(); status(prefs.progCount ? 'Count-in on: one bar of clicks before the progression starts' : 'Count-in off'); } },
  progFaster: { label: 'Tempo Up', icon: 'speedFast', tip: 'Play the progression 5 beats per minute faster.', enabled: () => prefs.progBpm < MAX_BPM, run: () => setBpm(prefs.progBpm + 5) },
  progSlower: { label: 'Tempo Down', icon: 'speedSlow', tip: 'Play the progression 5 beats per minute slower.', enabled: () => prefs.progBpm > MIN_BPM, run: () => setBpm(prefs.progBpm - 5) },
  progGenerate: { label: 'Generate Progression', short: 'Generate', icon: 'die', key: 'G', tip: 'Make up a progression from the key’s chords by the rules of harmony: start at home, move away, build tension, come back. Locked chords stay. Undo brings the old one back.', run: generateProg },
  progLen4: { label: '4 Chords', icon: 'progression', tip: 'Generate makes a progression of 4 chords (4 bars).', checked: () => prefs.progLen !== 8, run: () => { setPrefs({ progLen: 4 }); renderProg(); status('Generate: 4 chords'); } },
  progLen8: { label: '8 Chords', icon: 'progression', tip: 'Generate makes a progression of 8 chords (8 bars).', checked: () => prefs.progLen === 8, run: () => { setPrefs({ progLen: 8 }); renderProg(); status('Generate: 8 chords'); } },
  prog7ths: { label: 'With 7ths', icon: 'chord', tip: 'Generate uses 7th chords (Cmaj7, Dm7, G7…) for most chords.', checked: () => prefs.prog7ths, run: () => { setPrefs({ prog7ths: !prefs.prog7ths }); renderProg(); status(prefs.prog7ths ? 'Generate: with 7th chords' : 'Generate: plain triads'); } },
  progAdd: { label: 'Add Chord to Progression', icon: 'plus', key: 'A', tip: 'Add the chord shown on the neck to the end of the progression (with its bass note and the shape shown). You can also drag a chord from the chart into the progression, or double-click it.', enabled: () => !!progCandidate(), run: () => { const c = progCandidate(); addToProg(c.id, c.bass, null, curSec(), c.frets); } },
  progAddSection: { label: 'New Section', icon: 'plus', tip: 'Add a section to the progression (a verse, a chorus…): a new row with its name on a tab. Double-click the tab (or F2) to rename it; right-click it for more.', enabled: () => state.secs.length < MAX_SECS, run: () => addSection() },
  progRenameSection: { label: 'Rename Section…', icon: 'rename', key: 'F2', tip: 'Rename the section in use (the one last clicked).', enabled: () => !!prefs.progOpen, run: () => renameSection(curSec()) },
  progFindKey: { label: 'Find the Key…', short: 'Find Key', icon: 'key', tip: 'List the keys that hold the chords of your progression, and change to one of them. Your chords stay exactly the same.', enabled: () => state.prog.length > 0, run: findKeyDialog },
  progClear: { label: 'Clear Progression', icon: 'cancel', tip: 'Take every chord out of the progression (Undo brings them back).', enabled: () => state.prog.length > 0, run: clearProgAsk },
  fretboardPane: { label: 'Fretboard', icon: 'fretboard', tip: 'Show or hide the fretboard.', checked: () => prefs.boardOpen !== false, run: () => setBoardOpen(prefs.boardOpen === false) },
  chordsFit: { label: 'Chords in Key', short: 'In Key', icon: 'chord', key: 'E', tip: 'Show only the chords whose notes all belong to the key, one column per scale note.', checked: () => prefs.chordMode === 'fit', run: () => setChordMode('fit') },
  chordsAll: { label: 'Every Chord', short: 'All', icon: 'chart', key: 'E', tip: 'Show every chord type on all 12 notes. The ones that fit the key stand out; the rest are greyed.', checked: () => prefs.chordMode === 'all', run: () => setChordMode('all') },
  chordsFav: { label: 'Favorites Column', short: 'Favorites', icon: 'star', key: 'V', tip: 'A column at the front of the chart with all your favourite chords. Right-click a chord to make it a favourite.', checked: () => prefs.favCol, run: () => setFavCol(!prefs.favCol) },
  favChord: { label: 'Favorite the Chord Shown', icon: 'star', key: '*', tip: 'Add the chord shown on the neck to your favourites, or take it out.', checked: () => !!selectedChord && isFav(selectedChord), enabled: () => !!selectedChord, run: () => toggleFav(selectedChord) },
  chartFilter: { label: 'Chord Chart Filter', icon: 'filter', tip: 'Choose which chords the chart shows (borrowed, favourites, main chords, kinds, feels) and how each column is sorted.', run: () => { if (PHONE) setPhoneTab('chart'); else if (!prefs.chartOpen) setChartOpen(true); toggleFilterPop(); } },
  filterMain: { label: 'Main Chords Only', icon: 'chord', tip: 'Show only the key’s own triads and 7ths (I, ii, iii…), plus the borrowed ones when Borrowed is on.', checked: () => prefs.chartMain, run: () => setChartFilter({ chartMain: !prefs.chartMain }) },
  sortUsual: { label: 'Usual Order', short: 'Usual', icon: 'chord', tip: 'Each column in the usual order: the main chords first, then by kind.', checked: () => prefs.chartSort !== 'feel', run: () => setChartFilter({ chartSort: 'usual' }) },
  sortFeel: { label: 'Sort by Feel', short: 'By Feel', icon: 'chord', tip: 'Each column sorted by mood: bright, sad, jazzy, bluesy and rock, open and floating, tense.', checked: () => prefs.chartSort === 'feel', run: () => setChartFilter({ chartSort: 'feel' }) },
  filterReset: { label: 'Reset Chart Filter', icon: 'reset', tip: 'Back to the usual chart: no borrowed chords, no Favorites column, every kind and feel, usual order.', enabled: () => filterCount() > 0, run: resetChartFilter },
  chordsBorrowed: { label: 'Include Borrowed', short: 'Borrowed', icon: 'chord', key: 'B', tip: 'Also show the chords borrowed from the parallel key (C minor’s chords in C major: E♭, A♭, B♭, Fm…). Click again to hide them.', checked: () => prefs.borrowed, run: () => setBorrowed(!prefs.borrowed) },
  capoReal: { label: 'Real Note Names', icon: 'noteNames', tip: 'With a capo, notes and chords keep the names they sound as (capo on fret 2: the open-G shape is called A).', checked: () => prefs.capoNames !== 'played', run: () => setCapoNames('real') },
  capoPlayed: { label: 'Names as Played', icon: 'noteNames', tip: 'With a capo, notes and chords are named as if the capo were the nut (capo on fret 2: an A chord is called G, the shape you hold).', checked: () => prefs.capoNames === 'played', run: () => setCapoNames('played') },
  nextBass: { label: 'Next Bass Note', icon: 'next', key: '↓', tip: 'Put the next note in the bass: the chord’s inversions, then slash chords with other notes of the key.', enabled: () => !!shownChord(), run: () => stepBass(1) },
  prevBass: { label: 'Previous Bass Note', icon: 'prev', key: '↑', tip: 'Put the previous note in the bass (back toward the root).', enabled: () => !!shownChord(), run: () => stepBass(-1) },
  capoUp: { label: 'Capo Up a Fret', icon: 'fretboard', key: '.', tip: 'Move the capo one fret up the neck.', enabled: () => state.capo < maxCapo(), run: () => setCapo(state.capo + 1) },
  capoDown: { label: 'Capo Down a Fret', icon: 'fretboard', key: ',', tip: 'Move the capo one fret toward the nut (off at the nut).', enabled: () => state.capo > 0, run: () => setCapo(state.capo - 1) },
  clearChord: { label: 'Clear Chord', icon: 'cancel', key: 'Esc', tip: 'Stop showing the chord on the neck and show the whole scale again.', enabled: () => !!selectedChord, run: () => selectChord(null) },
  chordFeel: { label: 'Chord Feel', short: 'Feel', icon: 'chord', key: 'M', tip: 'Each chord in the chart says the feel its type gives (jazzy, bright, tense…), whatever the key and wherever it is played.', checked: () => prefs.chordFeel, run: () => setChipView(true) },
  chordNotes: { label: 'Notes', icon: 'noteNames', key: 'M', tip: 'Each chord in the chart lists its notes.', checked: () => !prefs.chordFeel, run: () => setChipView(false) },
  // The view switch above the neck, and the choice that goes with each view.
  viewScale: { label: 'Scale', icon: 'scale', key: 'S', tip: 'Show the scale on the neck: the whole neck, or one hand position at a time.', checked: () => view === 'scale', run: () => setView('scale') },
  viewChord: { label: 'Chord', icon: 'chord', tip: 'Show the chord picked in the chord chart: one playable shape with its fingering, or every place its notes sit.', checked: () => view === 'chord', run: () => setView('chord') },
  viewFind: { label: 'Find Chord', icon: 'finder', key: 'K', tip: 'Click the neck where your fingers go and see the chord’s name. Strings left alone ring open; click the nut to mute one.', checked: () => view === 'find', run: () => setView('find') },
  posWhole: { label: 'Whole Neck', icon: 'scale', key: 'P', tip: 'Scale view: every note of the scale, all over the neck.', checked: () => !prefs.scalePos, run: () => setScalePos(false) },
  posOn: { label: 'Positions', icon: 'scale', key: 'P', tip: 'Scale view: one hand-sized position of the scale at a time; ← → step along the neck.', checked: () => prefs.scalePos, run: () => setScalePos(true) },
  shapeOne: { label: 'One Shape', icon: 'shape', key: 'F', tip: 'Chord view: one playable shape of the chord with its fingering; ← → step through the shapes.', checked: () => prefs.shapeView, run: () => setShapeView(true) },
  shapeAll: { label: 'All Notes', icon: 'chord', key: 'F', tip: 'Chord view: every place the chord’s notes sit on the neck.', checked: () => !prefs.shapeView, run: () => setShapeView(false) },
  finderShow: { label: 'Show Chord', icon: 'chord', key: 'Enter', tip: 'Show the chord found like one picked in the chart, starting with your fingering, with its other shapes.', enabled: () => !!finder && !!found, run: showFound },
  posBox: { label: 'Box', icon: 'scale', tip: 'Scale positions for one hand position: about 5 frets, each note once.', checked: () => prefs.posSystem !== 'nps', run: () => setPosSystem('box') },
  posNps: { get label() { return `${perString()} per String`; }, icon: 'scale', tip: 'Scale positions with the same number of notes on every string (3; 2 for pentatonic scales).', checked: () => prefs.posSystem === 'nps', run: () => setPosSystem('nps') },
  nextPos: { label: 'Next Scale Position', icon: 'next', key: '→', tip: 'The next position of the scale, further up the neck.', enabled: () => canStepPos(1), run: () => stepPos(1) },
  prevPos: { label: 'Previous Scale Position', icon: 'prev', key: '←', tip: 'The previous position of the scale, nearer the nut.', enabled: () => canStepPos(-1), run: () => stepPos(-1) },
  nextShape: { label: 'Next Shape', icon: 'next', key: '→', tip: 'The next shape of the chord, further up the neck.', enabled: () => canStepShape(1), run: () => stepShape(1) },
  prevShape: { label: 'Previous Shape', icon: 'prev', key: '←', tip: 'The previous shape of the chord, nearer the nut.', enabled: () => canStepShape(-1), run: () => stepShape(-1) },
  labelNames: { ...disp('labels', 'names', 'Note Names', 'noteNames', 'Label the dots with note names (C, D, E…), spelled for the key.'), key: 'N' },
  labelIntervals: { ...disp('labels', 'intervals', 'Intervals', 'intervals', 'Label the dots with intervals from the key note (1, 2, ♭3…).'), key: 'I' },
  labelDegrees: { ...disp('labels', 'degrees', 'Scale Degrees', 'degrees', 'Label the dots with their place in the scale (1 to 7; 1 to 5 in a pentatonic).'), key: 'D' },
  zoomIn: { label: 'Zoom In', icon: 'zoomIn', key: '+', tip: 'Fit one fret less in view, so the frets get bigger.', enabled: () => viewFrets() > MIN_FRETS, run: () => setFrets(viewFrets() - 1) },
  zoomOut: { label: 'Zoom Out', icon: 'zoomOut', key: '−', tip: 'Fit one fret more in view, so more of the neck shows at once.', enabled: () => viewFrets() < neckFrets(), run: () => setFrets(viewFrets() + 1) },
  lefty: dispTog('lefty', 'Left-Handed', 'lefty', 'Mirror the neck so the nut is on the right, as a left-handed player sees it.'),
  woodMaple: wood('maple', 'Maple Fretboard', 'A light maple fretboard.'),
  woodRosewood: wood('rosewood', 'Rosewood Fretboard', 'A dark rosewood fretboard.'),
  themeLight: disp('theme', 'light', 'Light Theme', 'theme', 'Light interface.'),
  themeDark: disp('theme', 'dark', 'Dark Theme', 'theme', 'Dark interface.'),
  undo: { label: 'Undo', icon: 'undo', key: 'Ctrl+Z', tip: 'Undo the last change of instrument, tuning, key or progression.', enabled: () => undoStack.length > 0, run: undo },
  redo: { label: 'Redo', icon: 'redo', key: 'Ctrl+Y', tip: 'Redo the change you undid.', enabled: () => redoStack.length > 0, run: redo },
  keyUp: { label: 'Key Up a Half Step', icon: 'key', key: ']', tip: 'Move the key note up one fret (C → D♭ → D…), same scale.', run: () => shiftKey(1) },
  randomKey: { label: 'Random Key & Scale', icon: 'die', key: 'R', tip: 'Picks a new key note and scale at random. The instrument, tuning and capo stay the same. Undo puts the old key back.', run: randomKey },
  keyDown: { label: 'Key Down a Half Step', icon: 'key', key: '[', tip: 'Move the key note down one fret (C → B → B♭…), same scale.', run: () => shiftKey(-1) },
  saveChord: { label: 'Save Chord', icon: 'check', tip: 'Find Chord: keep the notes placed (3 or more, with no chord name yet) as a chord, with the name in the Save as box.', enabled: canSaveChord, run: saveFoundChord },
  savedChords: { label: 'Saved Chords…', icon: 'chord', tip: 'Rename or delete the chords you saved from Find Chord.', run: savedChordsDialog },
  newTuning: { label: 'New Custom Tuning…', icon: 'tuning', tip: 'Make your own tuning: set each string’s note, give it a name. It is saved and shows under “Custom” in the Tuning list.', run: () => editTuning(null) },
  editTuning: { label: 'Edit Custom Tuning…', icon: 'tuning', tip: 'Change the notes or the name of the custom tuning in use.', enabled: () => !!tun().custom, run: () => editTuning(tun()) },
  deleteTuning: { label: 'Delete Custom Tuning…', icon: 'cancel', tip: 'Remove the custom tuning in use from the Tuning list.', enabled: () => !!tun().custom, run: () => deleteTuning(tun()) },
  playView: { get label() { return view === 'scale' ? 'Play Scale' : 'Strum Chord'; }, icon: 'play', key: 'Space', tip: 'Hear what the neck shows: the scale up and back down, or the chord strummed. Press again to stop.', enabled: () => prefs.sound && (view === 'scale' || canPlayChord() || !!playing), run: playView },
  playScale: { label: 'Play Scale', icon: 'play', tip: 'Hear the scale shown, up and back down (one octave, or the position shown).', enabled: () => prefs.sound && !finder, run: () => togglePlay('scale') },
  playStrum: { label: 'Strum Chord', icon: 'play', key: 'Space', tip: 'Hear the chord shown, strummed from the bass string up.', enabled: () => prefs.sound && (canPlayChord() || playing?.kind === 'strum'), run: () => togglePlay('strum') },
  playArp: { label: 'Play Note by Note', icon: 'play', key: 'Shift+Space', tip: 'Hear the chord shown one note at a time.', enabled: () => prefs.sound && (canPlayChord() || playing?.kind === 'arp'), run: () => togglePlay('arp') },
  soundOn: { label: 'Sound On', icon: 'sound', tip: 'Turn sound on or off.', checked: () => prefs.sound, run: () => setSound({ sound: !prefs.sound }) },
  speedSlow: { label: 'Slow', icon: 'play', checked: () => prefs.playSpeed === 'slow', run: () => setSound({ playSpeed: 'slow' }) },
  speedMedium: { label: 'Medium', icon: 'play', checked: () => prefs.playSpeed === 'medium', run: () => setSound({ playSpeed: 'medium' }) },
  speedFast: { label: 'Fast', icon: 'play', checked: () => prefs.playSpeed === 'fast', run: () => setSound({ playSpeed: 'fast' }) },
  speedNext: { label: 'Next Speed', icon: 'speedMedium', tip: 'Slow → Medium → Fast for Play Scale and Notes.', run: () => {
    const sp = SPEED_ORDER[(SPEED_ORDER.indexOf(prefs.playSpeed) + 1) % SPEED_ORDER.length];
    setSound({ playSpeed: sp });
    status(`Speed: ${SPEED_NAMES[sp]}`);
  } },
  options: { label: 'Options', icon: 'options', tip: 'Display options and colour theme.', run: (btn) => openMenu(btn, optionsMenu()) },
  newDoc: { label: 'New Project', icon: 'newDoc', key: 'Ctrl+N', tip: 'Open a new project in a tab of its own (C major, same instrument and tuning).', run: newDoc },
  openDoc: { label: 'Open Project…', icon: 'openDoc', key: 'Ctrl+O', tip: 'Open a project saved in the Projects folder.', run: openDialog },
  saveDoc: { label: 'Save', icon: 'save', key: 'Ctrl+S', tip: 'Save the project in front to the Projects folder.', run: () => saveDoc() },
  saveDocAs: { label: 'Save As…', icon: 'save', key: 'Ctrl+Shift+S', tip: 'Save the project in front under a new name.', run: () => saveDoc(curDoc(), { asNew: true }) },
  renameDoc: { label: 'Rename…', icon: 'rename', tip: 'Rename the project file in front.', run: () => renameDoc() },
  closeDoc: { label: 'Close Tab', icon: 'closeDoc', key: 'Ctrl+W', tip: 'Close the project in front (asks first if it has unsaved changes).', run: () => closeDoc() },
  closeOtherDocs: { label: 'Close Other Tabs', icon: 'closeDoc', tip: 'Close every project tab but the one in front.', enabled: () => docs.length > 1, run: closeOtherDocs },
  nextDoc: { label: 'Next Tab', icon: 'next', key: 'Ctrl+Tab', tip: 'Go to the next project tab.', enabled: () => docs.length > 1, run: () => stepDoc(1) },
  prevDoc: { label: 'Previous Tab', icon: 'prev', key: 'Ctrl+Shift+Tab', tip: 'Go to the previous project tab.', enabled: () => docs.length > 1, run: () => stepDoc(-1) },
  syncSettings: { label: 'Sync…', icon: 'sync', tip: 'Keep the same projects on your phone and your computer, through a private GitHub repository of yours.', run: () => syncDialog() },
  syncNow: { label: 'Sync Now', icon: 'sync', tip: 'Send your saved projects to your other devices and get theirs, now.', enabled: () => WEB && webApi.syncInfo().linked, run: () => startSync(true) },
  projectsFolder: { label: 'Show Projects Folder', icon: 'folder', tip: 'Open the Projects folder in File Explorer.', run: () => call('show_projects_folder') },
  savePicture: soon('Save Picture', 'fretboard', 'a later phase', 'Save the fretboard as a picture to print. Coming in a later phase.'),
  shortcuts: { label: 'Keyboard Shortcuts', icon: 'keyboard', key: 'F1', tip: 'Every shortcut.', run: showShortcuts },
  about: { label: 'About ChordaKey', icon: 'info', tip: 'Version and credits.', run: showAbout },
};

const SOUND_MENU = ['playScale', 'playStrum', 'playArp', '-', 'progPlay', 'progLoop', 'progFaster', 'progSlower', 'progClick', 'progCount', '-', 'soundOn', '-',
  { heading: 'Speed (scales, note by note)' }, 'speedSlow', 'speedMedium', 'speedFast'];
const MENUS = [
  { label: 'File', items: ['newDoc', 'openDoc', '-', 'saveDoc', 'saveDocAs', 'renameDoc', '-', 'closeDoc', 'closeOtherDocs', '-', 'nextDoc', 'prevDoc', '-', 'projectsFolder', 'syncNow', 'syncSettings', '-', 'savePicture'] },
  { label: 'Edit', items: ['undo', 'redo', '-', 'randomKey', 'keyUp', 'keyDown', '-', 'capoUp', 'capoDown', 'capoReal', 'capoPlayed'] },
  { label: 'View', items: ['labelNames', 'labelIntervals', 'labelDegrees', '-', 'zoomIn', 'zoomOut', '-', 'lefty', '-', 'woodMaple', 'woodRosewood', '-', 'viewScale', 'viewChord', 'viewFind', '-', 'fretboardPane', 'chordChart', 'progressions', '-', 'themeLight', 'themeDark'] },
  { label: 'Tools', items: ['chordChart', 'chordsFit', 'chordsAll', '-', 'chordNotes', 'chordFeel', '-', 'chartFilter', 'chordsBorrowed', 'chordsFav', 'filterMain', 'sortUsual', 'sortFeel', 'filterReset', 'favChord', '-', 'posWhole', 'posOn', 'posBox', 'posNps', 'prevPos', 'nextPos', '-', 'shapeOne', 'shapeAll', 'prevShape', 'nextShape', 'prevBass', 'nextBass', 'clearChord', '-', 'finderShow', 'saveChord', 'savedChords', '-', 'progAdd', 'progAddSection', 'progRenameSection', 'progGenerate', 'progLen4', 'progLen8', 'prog7ths', 'progFindKey', 'progClear', 'progAdv', '-', 'newTuning', 'editTuning', 'deleteTuning'] },
  { label: 'Sound', items: SOUND_MENU },
  { label: 'Help', items: ['shortcuts', '-', 'about'] },
];

function cmdEnabled(c) { return !c.soon && (!c.enabled || c.enabled()); }

function runCmd(id, btn) {
  const c = CMD[id];
  if (!c || !cmdEnabled(c)) return;
  hideTooltip();
  c.run(btn);
  refreshCommands();
}

function refreshCommands() {
  for (const b of document.querySelectorAll('[data-cmd]')) {
    const c = CMD[b.dataset.cmd];
    if (!c) continue;
    b.disabled = !cmdEnabled(c);
    b.classList.toggle('on', !!c.checked?.());
  }
}

function cmdButton(id, kind) {
  const c = CMD[id];
  if (kind === 'small') {
    return el('button', { class: 'sbtn', 'data-cmd': id, onclick: (e) => runCmd(id, e.currentTarget) }, ico(c.icon, 18), el('span', {}, c.label));
  }
  return el('button', { class: 'icon-btn', 'data-cmd': id, onclick: (e) => runCmd(id, e.currentTarget) }, ico(c.icon, 18));
}

// ---------- Title bar, menus, quick access ----------
function buildTitlebar() {
  $('logo').append(ico('logo', 22));
  const bar = $('menubar');
  for (const m of MENUS) {
    const b = el('button', { class: 'menu-btn' }, m.label);
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (b.classList.contains('open')) { closeMenu(); return; }
      openMenu(b, m.items, { menubar: true });
    });
    b.addEventListener('mouseenter', () => {
      if (menuState?.menubar && menuState.anchor !== b) openMenu(b, m.items, { menubar: true });
    });
    bar.append(b);
  }
  const q = $('qat');
  for (const id of ['undo', 'redo', '|', 'chordChart', 'lefty', 'options']) {
    q.append(id === '|' ? el('span', { class: 'sep' }) : cmdButton(id, 'icon'));
  }
  $('search-icon').innerHTML = icon('search', 14);
  $('help-btn').innerHTML = icon('help', 18);
  $('help-btn').addEventListener('click', () => runCmd('shortcuts'));
}

// ---------- Popup menus ----------
let menuState = null;

// Mac-style menu (user, 2026-12-06): frosted, rounded, blue highlight. One small slot at the far left holds the icon
// or the tick (a ticked item with an icon gets a tinted square behind its icon), so labels sit close to the edge.
// spec: a command id, '-', { heading }, or { label, icon, checked, disabled, right, run } (right = grey text after it).
const menuSpec = (spec) => {
  if (typeof spec !== 'string') return spec;
  const c = CMD[spec];
  return { label: c.label, icon: c.icon, checked: !!c.checked?.(), disabled: !cmdEnabled(c), right: c.soon ? 'Coming soon' : PHONE ? null : c.key, run: () => runCmd(spec) }; // no keyboard on a phone
};
function menuItem(spec, lead) {
  if (spec === '-') return el('div', { class: 'sep' });
  if (spec.heading) return el('div', { class: 'heading' }, spec.heading);
  const s = menuSpec(spec);
  const slot = !lead ? null : s.icon ? ico(s.icon, 16) : s.checked ? el('span', { class: 'tick', html: MAC_CHECK }) : null;
  return el('button', { class: `item${s.checked ? ' checked' : ''}`, disabled: s.disabled, onclick: () => { closeMenu(); s.run(); } },
    lead ? el('span', { class: 'lead' }, slot) : null, el('span', { class: 'label' }, s.label),
    s.right ? el('span', { class: 'key' }, s.right) : null);
}

let menuHideTimer = 0;
function openMenu(anchor, items, opts = {}) {
  closeMenu(false);
  // Commands this version doesn't have (the web version has no Projects folder) drop out, with their extra lines.
  items = items.filter((s) => typeof s !== 'string' || s === '-' || CMD[s])
    .filter((s, i, a) => s !== '-' || (i > 0 && i < a.length - 1 && a[i + 1] !== '-'));
  const box = $('menu');
  // The left slot only when some item has an icon or can be ticked.
  const lead = items.some((s) => s !== '-' && !s.heading && (typeof s === 'string' ? CMD[s].icon || CMD[s].checked : s.icon || 'checked' in s));
  box.replaceChildren(...items.map((s) => menuItem(s, lead)));
  clearTimeout(menuHideTimer);
  box.classList.remove('show', 'closing');
  box.style.maxHeight = '';
  box.scrollTop = 0;
  box.hidden = false;
  void box.offsetWidth; // lay it out first so adding .show fades it in
  box.classList.add('show');
  const r = anchor.getBoundingClientRect();
  const w = box.offsetWidth, h = box.offsetHeight;
  let x = opts.x ?? r.left, y = opts.y ?? r.bottom + 2;
  if (opts.center) x = r.left + r.width / 2 - w / 2;
  x = clamp(x, 4, window.innerWidth - w - 4);
  // Below the button (or the mouse); above it only when it fits there whole. A menu that fits neither way never
  // covers its button (user, 2026-12-06: the long Tools menu did): it stays on the roomier side and scrolls.
  const top = opts.y ?? r.top, room = window.innerHeight - 4 - y, roomUp = top - 2 - 4;
  if (h > room) {
    if (h <= roomUp) y = top - 2 - h;
    else if (roomUp > room) { y = 4; box.style.maxHeight = `${roomUp}px`; }
    else box.style.maxHeight = `${room}px`;
  }
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
  anchor.classList?.add('open');
  menuState = { anchor, ...opts };
}

// fade: the menu fades away (a pick or a click elsewhere); false = gone at once (another menu opens in its place).
function closeMenu(fade = true) {
  if (!menuState) return;
  const box = $('menu');
  box.classList.remove('show');
  if (fade && !REDUCED_MOTION.matches) {
    box.classList.add('closing');
    menuHideTimer = setTimeout(() => { box.hidden = true; box.classList.remove('closing'); }, 180);
  } else box.hidden = true;
  menuState.anchor.classList?.remove('open');
  menuState = null;
}

document.addEventListener('mousedown', (e) => {
  if (menuState && !$('menu').contains(e.target) && e.target !== menuState.anchor && !menuState.anchor.contains?.(e.target)) closeMenu();
  if (!$('search').contains(e.target) && !$('search-results').contains(e.target)) $('search-results').hidden = true;
});

// ---------- Mac-style pop-up buttons (the option rows at the top of the Key Tree) ----------
// Like a macOS pop-up button: the menu opens over the button with the current item sitting right on top of it,
// fades in, the picked item blinks once, then the menu fades away. Press-drag-release works too, and the keyboard
// (arrows, Enter/Space, Esc, type a letter to jump).
// items: [{ label, right, checked, disabled, run }] or { heading } or '-'.
const DOWN_ARROW = '<svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true"><path d="M2 3.6 5 6.6l3-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const UPDOWN_ARROW = '<svg viewBox="0 0 10 14" width="9" height="13" aria-hidden="true"><path d="M2.4 5.2 5 2.6l2.6 2.6M2.4 8.8 5 11.4l2.6-2.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const MAC_CHECK = '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.2 6.4 4.8 9 9.8 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)');
let macMenu = null; // { anchor, box, shield, rows, hl, openedAt, x, y, picking }

// caption: a small heading shown inside the button, over the value (the option tiles of the left panel).
function macPopupButton(label, items, tip, caption) {
  const b = el('button', { class: `mac-popup${caption ? ' tile' : ''}`, type: 'button', 'aria-haspopup': 'listbox', 'aria-label': caption ? `${caption}: ${label}` : null,
    'data-tip-title': tip?.title, 'data-tip': tip?.desc },
  caption ? el('span', { class: 'mac-popup-text' }, el('span', { class: 'mac-popup-cap' }, caption), el('span', { class: 'mac-popup-label' }, label))
    : el('span', { class: 'mac-popup-label' }, label),
  el('span', { class: 'mac-popup-arrow', html: caption ? UPDOWN_ARROW : DOWN_ARROW }));
  b.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no focus from the mouse, so no focus ring is left on the button
    openMacMenu(b, items(), e);
  });
  b.addEventListener('keydown', (e) => {
    if ([' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); openMacMenu(b, items()); }
  });
  return b;
}

function openMacMenu(anchor, items, mouse) {
  closeMacMenu(true);
  closeMenu();
  hideTooltip();
  const shield = el('div', { class: 'mac-shield' });
  const box = el('div', { class: 'mac-menu', role: 'listbox' });
  const rows = [];
  for (const it of items) {
    if (it === '-') { box.append(el('div', { class: 'mac-sep' })); continue; }
    if (it.heading) { box.append(el('div', { class: 'mac-heading' }, it.heading)); continue; }
    const row = el('div', { class: `mac-item${it.disabled ? ' disabled' : ''}`, role: 'option', 'aria-selected': it.checked ? 'true' : 'false' },
      el('span', { class: 'mac-check', html: it.checked ? MAC_CHECK : '' }), el('span', { class: 'mac-label' }, it.label),
      it.right ? el('span', { class: 'mac-right' }, it.right) : null);
    row._item = it;
    if (!it.disabled) rows.push(row);
    box.append(row);
  }
  document.body.append(shield, box);
  const r = anchor.getBoundingClientRect();
  box.style.minWidth = `${Math.round(r.width + 26)}px`;
  const sel = rows.find((row) => row._item.checked) || rows[0];
  // Line the current item's text up with the button's text, like macOS does.
  const vh = window.innerHeight, vw = window.innerWidth;
  let left = r.left + 8 - 31;
  let top = sel ? r.top + r.height / 2 - (sel.offsetTop + sel.offsetHeight / 2) : r.bottom + 2;
  if (box.offsetHeight > vh - 8) { box.style.maxHeight = `${vh - 8}px`; top = 4; }
  top = clamp(top, 4, Math.max(4, vh - box.offsetHeight - 4));
  left = clamp(left, 4, Math.max(4, vw - box.offsetWidth - 4));
  box.style.left = `${Math.round(left)}px`;
  box.style.top = `${Math.round(top)}px`;
  if (sel && box.scrollHeight > box.clientHeight) box.scrollTop = sel.offsetTop - box.clientHeight / 2 + sel.offsetHeight / 2;
  macMenu = { anchor, box, shield, rows, hl: null, openedAt: performance.now(), x: mouse?.clientX, y: mouse?.clientY, mouse: !!mouse, picking: false };
  anchor.classList.add('open');
  macHighlight(sel || null);
  box.addEventListener('mousemove', (e) => {
    const row = e.target.closest('.mac-item');
    macHighlight(row && !row.classList.contains('disabled') ? row : null);
  });
  box.addEventListener('mouseleave', () => macHighlight(null));
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('mouseup', (e) => {
    const row = e.target.closest('.mac-item');
    if (!row || row.classList.contains('disabled')) return;
    // A quick click on the button leaves the menu open (the mouse-up lands on the item under it); a drag or a later click picks.
    const m = macMenu;
    const quick = performance.now() - m.openedAt < 320 && m.x != null && Math.hypot(e.clientX - m.x, e.clientY - m.y) < 5;
    if (quick) { m.x = null; return; }
    pickMacItem(row);
  });
  shield.addEventListener('mousedown', (e) => { e.preventDefault(); closeMacMenu(); });
  shield.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  requestAnimationFrame(() => box.classList.add('show'));
}

function macHighlight(row) {
  if (!macMenu) return;
  macMenu.hl?.classList.remove('hl');
  macMenu.hl = row;
  row?.classList.add('hl');
}

// The menu fades away (as when clicking off it); the choice is made once the fade has started, so a slow
// redraw doesn't hold it up (an opacity fade keeps running while the page redraws).
function pickMacItem(row) {
  const m = macMenu;
  if (!m || m.picking) return;
  m.picking = true;
  closeMacMenu();
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => row._item.run(), 0)));
}

function closeMacMenu(instant = false) {
  const m = macMenu;
  if (!m) return;
  macMenu = null;
  m.anchor.classList.remove('open');
  if (m.mouse) m.anchor.blur(); // opened with the mouse: leave no focus ring behind
  m.shield.remove();
  if (instant || REDUCED_MOTION.matches) { m.box.remove(); return; }
  m.box.classList.remove('show');
  m.box.classList.add('closing');
  setTimeout(() => m.box.remove(), 220);
}

// While a pop-up menu is open it gets every key first (before the app's shortcuts).
window.addEventListener('keydown', (e) => {
  if (!macMenu) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const { rows, hl } = macMenu;
  const i = rows.indexOf(hl);
  if (e.key === 'Escape' || e.key === 'Tab') closeMacMenu();
  else if (e.key === 'ArrowDown') macHighlight(rows[Math.min(i + 1, rows.length - 1)] || rows[0]);
  else if (e.key === 'ArrowUp') macHighlight(rows[i < 0 ? rows.length - 1 : Math.max(i - 1, 0)]);
  else if (e.key === 'Home') macHighlight(rows[0]);
  else if (e.key === 'End') macHighlight(rows[rows.length - 1]);
  else if ((e.key === 'Enter' || e.key === ' ') && hl) pickMacItem(hl);
  else if (e.key.length === 1) {
    // Type a letter to jump to the next item starting with it.
    const ch = e.key.toLowerCase();
    const order = [...rows.slice(i + 1), ...rows.slice(0, i + 1)];
    const hit = order.find((row) => row._item.label.toLowerCase().startsWith(ch));
    if (hit) macHighlight(hit);
  }
  macMenu?.hl?.scrollIntoView({ block: 'nearest' });
}, true);
window.addEventListener('resize', () => closeMacMenu(true));
window.addEventListener('blur', () => closeMacMenu());

// The option rows: Key, Scale, Instrument, Tuning. Each picks from a Mac-style pop-up; the change can be undone.
function renderOptions() {
  const k = key();
  const keyItems = () => [
    ...Array.from({ length: 12 }, (_, pc) => {
      const kk = buildKey(pc, state.scale);
      return { label: pretty(kk.name), right: pretty(kk.notes.map((n) => n.name).join(' ')), checked: pc === state.root, run: () => setState({ root: pc }) };
    }),
  ];
  const scaleItems = () => {
    const out = [];
    for (const g of [...new Set(SCALES.map((s) => s.group))]) {
      if (out.length) out.push('-');
      out.push({ heading: g });
      for (const s of SCALES.filter((x) => x.group === g)) {
        const kk = buildKey(state.root, s.id);
        out.push({ label: s.same ? `${s.name} (= ${s.same})` : s.name, right: pretty(kk.notes.map((n) => n.name).join(' ')),
          checked: s.id === state.scale, run: () => setState({ scale: s.id }) });
      }
    }
    return out;
  };
  const instItems = () => {
    const out = [];
    for (const g of [...new Set(INSTRUMENTS.map((i) => i.group))]) {
      if (out.length) out.push('-');
      out.push({ heading: g });
      for (const i of INSTRUMENTS.filter((x) => x.group === g)) {
        out.push({ label: i.name, right: `${i.strings} ${i.courses ? 'pairs' : 'strings'}, ${i.frets} frets`, checked: i.id === state.instrument, run: () => setInstrument(i.id) });
      }
    }
    return out;
  };
  const tuningItems = () => {
    const out = [];
    const list = tuningsFor(state.instrument);
    for (const g of [...new Set(list.map((t) => t.group))]) {
      if (out.length) out.push('-');
      out.push({ heading: g });
      for (const t of list.filter((x) => x.group === g)) {
        out.push({ label: tName(t), right: t.strings.map(pretty).join(' '), checked: t.id === state.tuning, run: () => setState({ tuning: t.id }) });
      }
    }
    out.push('-', { label: 'New Custom Tuning…', run: () => runCmd('newTuning') });
    if (tun().custom) out.push({ label: `Edit “${tun().name}”…`, run: () => runCmd('editTuning') }, { label: `Delete “${tun().name}”…`, run: () => runCmd('deleteTuning') });
    return out;
  };
  // The capo: none, or frets 1–12. Each item shows what the strings sound like with it.
  const capoItems = () => {
    const t = tun();
    const sounding = (c) => t.pitches.map((p, i) => pretty(pitchName(p + Math.max(t.starts[i], c) - t.starts[i], k.notes.some((n) => n.name.includes('b'))))).join(' ');
    return [{ label: 'No capo', right: sounding(0), checked: !state.capo, run: () => setCapo(0) }, '-',
      ...Array.from({ length: maxCapo() }, (_, j) => ({ label: `Fret ${j + 1}`, right: sounding(j + 1), checked: state.capo === j + 1, run: () => setCapo(j + 1) })),
      '-', { heading: 'Names with a capo' },
      { label: 'Real note names', right: 'as they sound', checked: prefs.capoNames !== 'played', run: () => setCapoNames('real') },
      { label: 'Names as played', right: 'capo = nut', checked: prefs.capoNames === 'played', run: () => setCapoNames('played') }];
  };
  // Option tiles: each is a pop-up button with its name written small inside, over its value. Key and Scale share a
  // row (they read as one: "C♯ | Phrygian"); Instrument gets a whole row; Tuning shares its row with a narrow Capo tile.
  const row = (iconName, label, value, items, tip) => {
    const b = macPopupButton(value, items, tip, label);
    b.classList.add(`opt-${label.toLowerCase()}`);
    return b;
  };
  $('options').replaceChildren(
    diceButton(),
    row('scale', 'Scale', k.scale.name, scaleItems, { title: 'Scale', desc: `Pick the scale. The key note stays ${pretty(k.rootName)}.` }),
    row('key', 'Key', pretty(k.rootName), keyItems, { title: 'Key', desc: `Pick the key note. The scale stays ${k.scale.name}. Tip: [ and ] move the key a half step.` }),
    row('guitar', 'Instrument', inst().name, instItems, { title: 'Instrument', desc: `Guitars, basses, ukuleles, the mandolin family, banjos and more. Instruments with pairs of strings show one line per pair. Switching keeps the tuning if the new instrument has one with the same name, otherwise it goes to its standard tuning.${inst().courses ? '\n' + inst().name + ': ' + inst().strings + ' pairs of strings, one line each.' : ''}` }),
    row('tuning', 'Tuning', tName(), tuningItems, { title: 'Tuning', desc: `${tName()}${tun().custom ? ' (your own tuning)' : ''}: ${tuningNotes()} (bottom string on the neck first). “New Custom Tuning…” at the bottom of the list makes your own.${tun().starts.some(Boolean) ? `\nThe ${pretty(tun().strings[0])} string is a short string that starts at fret ${tun().starts[0]}.` : ''}` }),
    row('fretboard', 'Capo', state.capo ? `Fret ${state.capo}` : 'None', capoItems, { title: 'Capo', desc: 'Put a capo on a fret. Chord shapes are then played above it.' }),
  );
}

function optionsMenu() {
  return [{ heading: 'Neck' }, 'zoomIn', 'zoomOut', '-', 'lefty', '-', 'woodMaple', 'woodRosewood', '-',
    { heading: 'Names with a Capo' }, 'capoReal', 'capoPlayed', '-',
    { heading: 'Setup Panel' }, 'panelLeft', 'panelRight', '-',
    { heading: 'Theme' }, 'themeLight', 'themeDark'];
}

// ---------- Heads-up toolbar over the fretboard ----------
const LABEL_CMDS = { names: 'labelNames', intervals: 'labelIntervals', degrees: 'labelDegrees' };
function buildHud() {
  const drop = (iconName, tip, items, label) => {
    const b = el('button', { class: 'icon-btn', 'data-tip-title': tip.title, 'data-tip': tip.desc },
      el('span', { html: icon(iconName, 19) }), label ? el('span', { class: 'exag-label' }, label) : null, el('span', { class: 'caret' }, '▾'));
    b.addEventListener('mousedown', (e) => { e.preventDefault(); if (b.classList.contains('open')) closeMenu(); else openMenu(b, items(), { center: true }); });
    return el('span', { class: 'drop' }, b);
  };
  $('hud').replaceChildren(
    // Its icon is the one of the label in use (note names, intervals or degrees). buildHud runs again on every display change.
    drop(CMD[LABEL_CMDS[prefs.labels] || 'labelNames'].icon, { title: 'Dot Labels', desc: 'What the dots on the neck show.' }, () => Object.values(LABEL_CMDS)),
    cmdButton('zoomIn'), cmdButton('zoomOut'),
    el('span', { class: 'sep' }),
    // Fretboard wood: two small round swatches of the real wood photos, the one in use ringed (like macOS's colour
    // choices). A click picks that wood; W switches.
    el('span', { class: 'wood-pick' }, ...['woodMaple', 'woodRosewood'].map((id) =>
      el('button', { class: `wood-swatch ${CMD[id].label.split(' ')[0].toLowerCase()}`, 'data-cmd': id, 'aria-label': CMD[id].label, onclick: () => runCmd(id) }))),
  ); // Chord Chart and Left-Handed live in the title bar's quick access and the menus (user: not over the neck)
  refreshCommands();
}

// ---------- Tooltips ----------
let tipTimer = null;
let tipTarget = null;

function tooltipFor(t) {
  if (t.dataset.cmd) {
    const c = CMD[t.dataset.cmd];
    return { title: c.label, key: c.key, desc: c.tip };
  }
  return { title: t.dataset.tipTitle, desc: t.dataset.tip };
}

function showTooltip(t) {
  const info = tooltipFor(t);
  if (!info.title && !info.desc) return;
  const box = $('tooltip');
  box.replaceChildren(...[
    info.title ? el('div', { class: 'tt-title' }, info.title, info.key ? el('span', { class: 'tt-key' }, info.key) : null) : null,
    info.desc ? el('div', { class: 'tt-desc' }, info.desc) : null,
  ].filter(Boolean));
  box.hidden = false;
  const r = t.getBoundingClientRect();
  let x = r.left, y = r.bottom + 6;
  if (y + box.offsetHeight > window.innerHeight - 4) y = r.top - box.offsetHeight - 6;
  x = clamp(x, 4, window.innerWidth - box.offsetWidth - 4);
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
}

function hideTooltip() { clearTimeout(tipTimer); tipTarget = null; $('tooltip').hidden = true; }

// Pop-ups only where they matter (user's rule): on buttons that show just an icon (the HUD, the title bar, the
// shape arrows…), since nothing else says what they do. Anything with words on it (chord chips, toggles, tiles)
// gets none. An element can still ask for one with data-tip-keep.
const iconOnly = (t) => !t.textContent.replace(/[\s▾◀▶‹›]/g, '');
document.addEventListener('mouseover', (e) => {
  if (PHONE) return; // no hover on a touch screen
  let t = e.target.closest?.('[data-cmd], [data-tip], [data-tip-title]');
  if (t && ((!t.hasAttribute('data-tip-keep') && !iconOnly(t)) || t.hasAttribute('data-no-tip'))) t = null;
  if (t === tipTarget) return;
  hideTooltip();
  if (!t || menuState || macMenu) return;
  tipTarget = t;
  tipTimer = setTimeout(() => showTooltip(t), 550);
});
document.addEventListener('mousedown', hideTooltip, true);

// ---------- Modal dialogs ----------
let modalResolve = null;

function showModal({ title, iconName = 'info', body, buttons = [{ label: 'OK', value: true, primary: true }], width }) {
  closeModal(undefined);
  const m = $('modal');
  m.style.width = width ? `${width}px` : '';
  m.replaceChildren(
    el('header', {}, ico(iconName, 16), el('span', {}, title), el('button', { class: 'icon-btn', onclick: () => closeModal(undefined) }, '✕')),
    el('div', { class: 'mbody' }, body),
    el('footer', {}, buttons.map((b) => el('button', { class: `btn${b.primary ? ' primary' : ''}${b.left ? ' left' : ''}`,
      onclick: () => { if (b.run?.() === false) return; closeModal(b.value); } }, b.label))),
  );
  $('modal-backdrop').hidden = false;
  m.querySelector('footer .primary')?.focus();
  return new Promise((resolve) => { modalResolve = resolve; });
}

function closeModal(value) {
  if ($('modal-backdrop').hidden) return;
  $('modal-backdrop').hidden = true;
  const r = modalResolve;
  modalResolve = null;
  r?.(value);
}
$('modal-backdrop').addEventListener('mousedown', (e) => { if (e.target === $('modal-backdrop')) closeModal(undefined); });

function showShortcuts() {
  const rows = [
    ['Ctrl+F', 'Search commands'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo a change of instrument, tuning or key'],
    ['Ctrl+N / Ctrl+O', 'New project / open a project'], ['Ctrl+S / Ctrl+Shift+S', 'Save / save as'], ['Ctrl+W', 'Close the project tab'], ['Ctrl+Tab', 'Next project tab (Shift: previous)'],
    ['R', 'Random key and scale'], ['[ / ]', 'Key note down / up a half step'], ['+ / −', 'Zoom in / out: one fret less / more'],
    ['N / I / D', 'Dots show note names / intervals / scale degrees'],
    ['C', 'Show or hide the chord chart'], ['E', 'Chord chart: chords in the key / every chord'], ['B', 'Chord chart: borrowed chords on / off'], ['V', 'Chord chart: Favorites column on / off'], ['Right-click a chord', 'Make it a favourite (pink), or take it out'], ['*', 'Favourite the chord shown (or take it out)'],
    [', / .', 'Capo down / up a fret'], ['L', 'Left-handed neck on or off'], ['W', 'Maple or rosewood fretboard'],
    ['F1', 'This list'],
    ['Space', 'Play: the scale, or the chord shown (strummed); after a click in Progressions, the progression (again: stop)'],
    ['A', 'Add the chord shown to the progression (its active section)'], ['G', 'Generate the chords of the active section (locked chords stay)'], ['Double-click a section tab', 'Rename the section'], ['Double-click a chord', 'Add it to the progression (or drag it there)'],
    ['Delete', 'Progressions: take out the chord shown (after a click in the pane)'], ['Shift+Space', 'Play the chord one note at a time'], ['Click the neck', 'Hear that note'],
    ['S', 'Scale view'], ['P', 'Scale view: whole neck / positions'],
    ['F', 'Chord view: one shape with fingering / all the chord’s notes'],
    ['K', 'Find Chord view on / off: click the neck where your fingers go (the nut mutes a string)'], ['Enter', 'Find Chord: show the chord found with your shape'],
    ['Click a chord', 'Show it on the neck in the Chord view (click it again to clear)'], ['Esc', 'Clear the chord and go back to the Scale view'],
    ['← / →', 'Previous / next shape of the chord (or scale position)'], ['↑ / ↓', 'Previous / next bass note (inversions, slash chords)'],
  ];
  showModal({ title: 'Keyboard Shortcuts', iconName: 'keyboard', width: 420,
    body: el('div', { class: 'keys' }, rows.map(([k, d]) => [el('kbd', {}, k), el('span', {}, d)])) });
}

function showAbout() {
  showModal({ title: 'About ChordaKey', iconName: 'info', body: el('div', {},
    el('div', { style: 'display:flex;gap:12px;align-items:center;margin-bottom:12px' }, ico('logo', 40),
      el('div', {}, el('div', { style: 'font-size:18px;color:var(--logo-text)', html: '<b>CHORDA</b>KEY' }), el('div', { class: 'muted' }, `Version ${config.version}`))),
    el('p', {}, 'Pick an instrument, a tuning and a key. See every note of the scale on the neck, and every chord that fits the key, grouped by note.'),
    el('p', { class: 'muted' }, 'Everything runs on this PC.')) });
}

// ---------- Custom tunings ----------
// The editor: one row per string, highest string on top (as on the neck), each with − / + to move it a half step.
// Saved in prefs.customTunings; they show under "Custom" in the Tuning list. editing = the custom tuning to change,
// or null for a new one (it starts from the tuning in use).
function editTuning(editing) {
  const i = inst(), base = editing || tun();
  const std = tuningsFor(i.id)[0];
  const pitches = [...base.pitches], starts = [...base.starts];
  let flats = base.strings.some((n) => /b/.test(n.slice(1)));
  const word = i.courses ? 'Pair' : 'String';
  const n = pitches.length;
  const nameIn = el('input', { type: 'text', class: 'ct-name', maxlength: 40, spellcheck: 'false',
    value: editing ? editing.name : '', placeholder: `e.g. My ${std.strings.length}-string tuning` });
  const rows = el('div', { class: 'ct-rows' });
  const notesLine = el('div', { class: 'ct-notes' });
  const bump = (s, d) => {
    const p = pitches[s] + d;
    if (p < std.pitches[s] - 12 || p > std.pitches[s] + 12) return;
    pitches[s] = p;
    draw();
  };
  const noteText = (p) => el('span', { class: 'ct-note' }, pretty(pitchName(p, flats)), el('sub', {}, pitchOctave(p)));
  const draw = () => {
    rows.replaceChildren(...[...Array(n).keys()].reverse().map((s) => {
      const d = pitches[s] - std.pitches[s];
      const hint = d === 0 ? `standard ${pretty(std.strings[s])}` : `${Math.abs(d)} ${d < 0 ? 'lower' : 'higher'} than standard ${pretty(std.strings[s])}`;
      const btn = (dir) => el('button', { class: 'icon-btn ct-step', type: 'button',
        disabled: (dir < 0 ? pitches[s] <= std.pitches[s] - 12 : pitches[s] >= std.pitches[s] + 12) || null, onclick: () => bump(s, dir) }, dir < 0 ? '−' : '+');
      const note = noteText(pitches[s]);
      note.addEventListener('wheel', (e) => { e.preventDefault(); bump(s, e.deltaY < 0 ? 1 : -1); }, { passive: false });
      return el('div', { class: 'ct-row' },
        el('span', { class: 'ct-num' }, n - s),
        btn(-1), note, btn(1),
        el('span', { class: `ct-hint${d > 2 ? ' warn' : ''}`, title: d > 2 ? 'Tuning a string much higher than usual needs a lighter string, or it may break.' : null },
          hint + (starts[s] ? ` · short string from fret ${starts[s]}` : '')));
    }));
    notesLine.textContent = `Bass side first: ${pitches.map((p) => pretty(pitchName(p, flats))).join(' ')}`;
    spell.classList.toggle('right', flats);
    spell.querySelectorAll('.seg-opt').forEach((b, k) => b.classList.toggle('on', (k === 1) === flats));
  };
  const spell = el('div', { class: 'seg-slide', role: 'group', 'aria-label': 'Note names' }, el('span', { class: 'seg-thumb' }),
    el('button', { class: 'seg-opt', type: 'button', onclick: () => { flats = false; draw(); } }, 'Sharps ♯'),
    el('button', { class: 'seg-opt', type: 'button', onclick: () => { flats = true; draw(); } }, 'Flats ♭'));
  const all = (d) => { if (pitches.every((p, s) => Math.abs(p + d - std.pitches[s]) <= 12)) { pitches.forEach((p, s) => { pitches[s] = p + d; }); draw(); } };
  draw();
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('modal').querySelector('footer .primary')?.click(); } });
  const body = el('div', { class: 'ct' },
    el('label', { class: 'ct-label' }, 'Name', nameIn),
    el('p', { class: 'muted ct-intro' }, editing ? `Change any ${word.toLowerCase()} with − and + (or the mouse wheel over its note).`
      : `Starts from ${tName(base)}. Change any ${word.toLowerCase()} with − and + (or the mouse wheel over its note). Highest ${word.toLowerCase()} on top, as on the neck.`),
    rows,
    el('div', { class: 'ct-tools' },
      el('span', { class: 'ct-tools-label' }, 'Every string:'),
      el('button', { class: 'btn', type: 'button', onclick: () => all(-1) }, '− Half step'),
      el('button', { class: 'btn', type: 'button', onclick: () => all(1) }, '+ Half step'),
      el('button', { class: 'btn', type: 'button', onclick: () => { pitches.splice(0, n, ...std.pitches); draw(); } }, 'Standard'),
      el('span', { style: 'flex:1' }), spell),
    notesLine);
  const buttons = [
    ...(editing ? [{ label: 'Delete…', value: 'delete', left: true }] : []),
    { label: 'Cancel', value: undefined },
    { label: editing ? 'Save' : 'Save Tuning', value: 'save', primary: true },
  ];
  showModal({ title: editing ? `Edit Custom Tuning: ${editing.name}` : `New Custom Tuning (${i.name})`, iconName: 'tuning', width: 520, body, buttons })
    .then((v) => {
      if (v === 'delete') return deleteTuning(editing);
      if (v !== 'save') return;
      const list = customTunings();
      const others = tuningsFor(i.id).filter((t) => t.id !== editing?.id).map((t) => t.name.toLowerCase());
      let name = nameIn.value.trim().replace(/\s+/g, ' ');
      if (!name) { let k = 1; while (others.includes(`custom ${k}`)) k++; name = `Custom ${k}`; }
      else if (others.includes(name.toLowerCase())) { let k = 2; while (others.includes(`${name} (${k})`.toLowerCase())) k++; name = `${name} (${k})`; }
      const spec = tuningSpec(pitches, flats, starts);
      let id = editing?.id;
      if (editing) Object.assign(list.find((t) => t.id === id), { name, spec });
      else {
        let k = 1; while (list.some((t) => t.id === `custom${k}`)) k++;
        id = `custom${k}`;
        list.push({ id, instrument: i.id, name, spec });
      }
      saveCustomTunings(list);
      const notes = tuningById(id).strings.map(pretty).join(' ');
      if (state.tuning === id) { afterStateChange(); status(`Custom tuning “${name}” saved: ${notes}`); }
      else setState({ tuning: id }, `Tuning: ${name} (${notes}), your own`);
    });
  requestAnimationFrame(() => nameIn.focus());
}

async function deleteTuning(t) {
  if (!t?.custom) return;
  const ok = await showModal({ title: 'Delete Custom Tuning', iconName: 'tuning', width: 400,
    body: el('p', {}, `Delete “${t.name}” (${t.strings.map(pretty).join(' ')})? It will be gone from the Tuning list. This can’t be undone.`),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true }] });
  if (!ok) return;
  saveCustomTunings(customTunings().filter((x) => x.id !== t.id));
  const was = state.tuning === t.id;
  if (was) fixTuning();
  afterStateChange();
  status(`Deleted the custom tuning “${t.name}”${was ? `; now ${tName()} (${tuningNotes()})` : ''}`);
}

function saveCustomTunings(list) {
  setCustomTunings(list);
  shapeCache.clear(); // a changed tuning keeps its id, so its old shapes must go
  shapeFor = null;
  setPrefs({ customTunings: customTunings() });
}

// ---------- Preferences ----------
let prefsTimer = null;
function setPrefs(changes) {
  Object.assign(prefs, changes);
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(flushPrefs, 400);
}
function flushPrefs() {
  if (!prefsTimer) return;
  clearTimeout(prefsTimer);
  prefsTimer = null;
  call('set_prefs', prefs);
}
// A phone may close the app at any moment once it's in the background: save what's waiting right away.
function flushAll() {
  if (sessionTimer) { clearTimeout(sessionTimer); writeSession(); }
  flushPrefs();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
window.addEventListener('pagehide', flushAll);

function setFrets(n) {
  setDisplay({ frets: clamp(n, MIN_FRETS, neckFrets()) });
  status(`${viewFrets()} frets in view`);
}

function setDisplay(changes) {
  setPrefs(changes);
  applyDisplay();
}

// The Windows title bar (above the app's own menu bar) takes the theme's title-bar colours too (user).
let titleBarTheme = null;
function colorTitleBar() {
  const cs = getComputedStyle(document.documentElement);
  const want = [prefs.theme === 'dark', cs.getPropertyValue('--os-caption').trim(), cs.getPropertyValue('--text').trim()];
  if (JSON.stringify(want) === titleBarTheme) return;
  titleBarTheme = JSON.stringify(want);
  Promise.resolve(call('set_theme', ...want)).catch(() => {});
}
function applyDisplay() {
  document.documentElement.dataset.theme = prefs.theme === 'dark' ? 'dark' : 'light';
  colorTitleBar();
  drawBoard();
  buildHud();
  renderChart();
  refreshCommands();
}

function applyLayoutPrefs() {
  $('sidebar').style.width = `${prefs.sidebarWidth}px`;
  $('sidebar').classList.toggle('hidden', !!prefs.sidebarHidden);
  const right = prefs.panelSide === 'right';
  document.body.dataset.panel = right ? 'right' : 'left';
  $('splitter-grip').textContent = prefs.sidebarHidden !== right ? '›' : '‹'; // points the way the panel would go
  // The three bottom tabs are on/off toggles: the fretboard, the chord chart and Progressions, stacked in that order.
  const board = prefs.boardOpen !== false, chart = !!prefs.chartOpen, prog = !!prefs.progOpen;
  $('viewport').hidden = !board;
  $('chart-splitter').hidden = !board;
  $('chart-pane').hidden = !chart;
  $('prog-splitter').hidden = !chart; // with Progressions off it stays at the bottom, its grip opening Progressions
  $('prog-pane').hidden = !prog;
  // With the fretboard off, the first pane shown takes the room; the other keeps its height.
  const fill = board ? null : chart ? 'chart-pane' : 'prog-pane';
  for (const id of ['chart-pane', 'prog-pane']) $(id).classList.toggle('fill', id === fill);
  $('chart-pane').style.height = fill === 'chart-pane' ? '' : `${prefs.chartHeight}px`;
  $('prog-pane').style.height = fill === 'prog-pane' ? '' : `${prefs.progHeight}px`;
  $('chart-splitter').classList.toggle('closed', !paneOpen());
  $('chart-grip').firstChild.textContent = chart ? '›' : '‹'; // turned sideways: points down / up
  $('prog-splitter').classList.toggle('closed', !prog);
  $('prog-grip').firstChild.textContent = prog ? '›' : '‹';
  if (board && $('board').childElementCount) sizeBoard(); // fits the panes under the neck
  const on = { board, chart, prog };
  for (const t of document.querySelectorAll('.model-tab')) {
    t.classList.toggle('active', !!on[t.dataset.tab]);
    t.setAttribute('aria-pressed', String(!!on[t.dataset.tab]));
  }
  showPhoneTab();
}

// ---------- Fretboard ----------
function dotText(note) {
  if (prefs.labels === 'intervals') return pretty(note.iv);
  if (prefs.labels === 'degrees') return String(note.place);
  return played(pretty(note.name));
}

// With no chord selected: every scale note (key note darker). With a chord selected (Phase 3): its notes stay as
// they are, notes outside the key get a dashed outline, and the rest of the scale fades.
// With a chord shape (Phase 5): only the shape's notes are lit, each with its finger number; the chord's other
// notes and the rest of the scale are faded; muted strings get an × and are drawn faded.
// Lit notes keep their usual look (key note darker yellow, the rest light yellow); the others only fade.
// With a capo, nothing is marked below it (those frets can't be played); the capo fret acts as the open strings.
function drawBoard() {
  if (docs.length) saveSession(); // the chord, view, shape… of the tab in front (written after a short wait)
  $('board-wrap').classList.toggle('finding', !!finder);
  document.body.dataset.wood = prefs.wood; // note colours follow the fretboard wood (style.css)
  renderViewBar(); // first: its height counts in the layout
  renderPlayBar();
  updateBoardMsg();
  markProgBlocks(); // which progression block the neck shows
  markChartChips(); // which chip the neck shows, named with its bass
  if (finder) { drawFinderBoard(); return; }
  const k = key();
  const t = tun();
  const chord = shownChord();
  const waiting = view === 'chord' && !chord; // Chord view, no chord picked yet: the scale, faded, under a message
  const chordByPc = new Map(chord ? chord.notes.map((n) => [n.pc, n]) : []);
  const info = chord && prefs.shapeView ? shapeInfo(chord) : null;
  const shape = info?.shape || null;
  const pinfo = view === 'scale' ? posInfo() : null; // a scale position
  const inPos = new Set(pinfo?.pos ? pinfo.pos.notes.map((x) => `${x.string}:${x.fret}`) : []);
  const starts = t.starts;
  const marks = [];
  t.strings.forEach((open, string) => {
    const openPc = noteToPc(open), start = starts[string]; // a short string (banjo) starts at its own fret
    for (let fret = Math.max(start, state.capo); fret <= neckFrets(); fret++) {
      const pc = (openPc + fret - start) % 12;
      const note = k.byPc.get(pc);
      const cn = chordByPc.get(pc);
      if (cn) {
        const inShape = shape && shape.frets[string] >= 0 && shape.frets[string] + start === fret;
        const finger = inShape ? shape.fingers[string] : 0;
        marks.push({ string, fret, text: chordDotText(cn, note), kind: cn.iv === '1' ? 'chordroot' : 'chord', outside: chord.outside.includes(cn.name) || (cn.added && !note), keyNote: note?.iv === '1',
          dim: !!shape && !inShape, finger });
      } else if (note) {
        marks.push({ string, fret, text: dotText(note), kind: note.iv === '1' ? 'root' : 'scale', dim: !!chord || waiting || (!!pinfo?.pos && !inPos.has(`${string}:${fret}`)) });
      }
    }
  });
  const i = inst();
  renderBoard($('board'), { strings: t.strings.map(pretty), pitches: t.pitches, starts, frets: neckFrets(), lefty: prefs.lefty, marks, shape,
    inlays: i.inlays, doubles: i.doubles, wood: prefs.wood, capo: state.capo, turn: neckTurn() });
  drawCaption(chord, info, pinfo); // first: its height counts in the layout
  sizeBoard();
  if (shape && revealShape) scrollToShape(shape);
  if (pinfo?.pos && revealPos) scrollToFrets(pinfo.pos.lo === state.capo && !state.capo ? 0 : pinfo.pos.lo - 1, pinfo.pos.hi);
  revealShape = false;
  revealPos = false;
}

// The switch above the neck: Scale | Chord | Find Chord, and beside it the choice that goes with the view in use.
// They share one row with the HUD tools (left) and the legend button (far right).
function renderViewBar() {
  const main = segChoice('View', ['viewScale', 'viewChord', 'viewFind']);
  main.classList.add('view-main');
  const sub = view === 'scale' ? segToggle('Scale view', 'posWhole', 'posOn')
    : view === 'chord' ? segToggle('Chord view', 'shapeOne', 'shapeAll') : null;
  // Find Chord has no second choice (the caption under the neck says how it works); its slot stays empty.
  $('view-switch').replaceChildren(main);
  $('view-sub').replaceChildren(...(sub ? [sub] : []));
  slideSegs($('view-bar'));
}
// The message on the neck: in the Chord view with no chord picked, say where to pick one.
function updateBoardMsg() {
  const msg = $('board-msg');
  const waiting = view === 'chord' && !selectedChord;
  msg.hidden = !waiting;
  if (waiting) msg.replaceChildren(el('span', {}, PHONE ? 'Pick a chord in Chords' : prefs.chartOpen ? 'Pick a chord in the Chord Chart below ↓' : 'Open the Chord Chart (C) and pick a chord'));
}

// The chord finder on the neck: the notes held (with finger numbers when the hand can hold them), × on muted strings,
// the rest of the key faded so the notes are easy to find.
function drawFinderBoard() {
  const k = key(), t = tun();
  const r = finderPicked(), c = r?.chord || null;
  const held = new Set(finderNotes().map((n) => `${n.string}:${n.fret}`));
  const shape = fingeringShape(finder.frets);
  const marks = [];
  t.strings.forEach((open, string) => {
    const openPc = noteToPc(open), start = t.starts[string];
    for (let fret = openFret(string, t); fret <= neckFrets(); fret++) {
      const pc = (openPc + fret - start) % 12;
      const note = k.byPc.get(pc);
      if (held.has(`${string}:${fret}`)) {
        const name = noteNameIn(pc), cn = c?.notes.find((n) => n.pc === pc);
        const text = cn ? chordDotText(cn, note) : prefs.labels === 'degrees' && note ? String(note.place) : played(pretty(name));
        marks.push({ string, fret, text, kind: 'chord', keyNote: pc === k.rootPc, outside: c ? c.outside.includes(name) : !note,
          finger: shape.fingers[string] });
      } else if (note) {
        marks.push({ string, fret, text: dotText(note), kind: note.iv === '1' ? 'root' : 'scale', dim: true });
      }
    }
  });
  const i = inst();
  renderBoard($('board'), { strings: t.strings.map(pretty), pitches: t.pitches, starts: t.starts, frets: neckFrets(), lefty: prefs.lefty, marks,
    shape: { frets: shape.frets, barres: shape.barres }, inlays: i.inlays, doubles: i.doubles, wood: prefs.wood, capo: state.capo, turn: neckTurn() });
  drawFinderCaption(r);
  sizeBoard();
}
// The line under the neck in the finder: the chord's name (other names beside it), its notes, and the buttons.
function drawFinderCaption(r) {
  const cap = $('board-caption');
  const list = finderResults(), notes = finderNotes();
  cap.classList.add('chord-on');
  setLegend([{ heading: 'On the neck', rows: [
    lgRow(lgNotes(''), 'the notes you placed (open strings ring)'), keyNoteRow(),
    lgRow(lgDot('finger', '1'), 'finger: 1 index, 2 middle, 3 ring, 4 little'),
    lgRow(el('span', { class: 'lg-mute' }, '×'), 'muted string'),
    lgRow(lgDot('outside'), 'not in the key'),
    lgRow(lgNotes('dim'), `the rest of ${shownKeyName()}`), ...capoRows()] },
  labelsSection(r?.chord), { heading: 'Mouse and keys', rows: ['click a fret to place a note, again to take it off',
    'click the nut (or left of it) to mute a string', '← → step through the other names', 'Enter = Done, Esc = Cancel']
    .map((t) => el('div', { class: 'lg-line' }, t)) }]);
  let what;
  if (r) {
    // No "(in C Major)" (user); only what the name alone doesn't say: the inversion and a note left out.
    const extra = [r.chord.bass ? r.chord.bassLabel : null, r.missing.length ? `no ${r.missing.map((iv) => intervalName(iv)).join(' or ')}` : null].filter(Boolean);
    what = [el('span', { class: 'cap-chord' }, el('b', {}, cName(r.chord)),
      extra.length ? `(${extra.join(', ')}) ` : '',
      el('span', {}, chordNotes(r.chord))),
    list.length > 1 ? el('span', { class: 'cap-names' }, el('span', { class: 'cap-legend' }, 'Also:'),
      list.slice(0, 5).map((x, j) => (j === finderPick ? null : el('button', { class: 'cap-name', onclick: () => setFinderPick(j) }, cName(x.chord))))) : null];
  } else {
    const pcs = [...new Set(notes.map((n) => n.pc))];
    const sorted = [...notes].sort((a, b) => a.pitch - b.pitch);
    const two = pcs.length === 2 ? `: a ${semitoneName(sorted[0].pitch, sorted.find((n) => n.pc !== sorted[0].pc).pitch)}` : '';
    what = [el('span', { class: 'cap-chord' },
      !notes.length ? el('b', {}, 'Every string muted') : el('b', {}, played(pcs.map((pc) => pretty(noteNameIn(pc))).join(' '))),
      notes.length ? (pcs.length < 2 ? ': one note' : two || ': Unknown chord') : '')];
  }
  // Typing in the Save as box survives a redraw: focus and cursor come back to the new box.
  const typing = document.activeElement?.classList.contains('cap-save-name') ? document.activeElement : null;
  const sel = typing ? [typing.selectionStart, typing.selectionEnd] : null;
  cap.replaceChildren(el('span', { style: 'display:contents' },
    el('span', { class: 'cap-find' }, ico('finder', 14), 'Find Chord'),
    ...what,
    canSaveChord() ? saveNameField() : null,
    playBar,
    el('button', { class: 'cap-clear primary', 'data-cmd': 'finderShow', onclick: () => runCmd('finderShow') }, 'Done', r ? capExtra(` (${cName(r.chord)})`) : null),
    el('button', { class: 'cap-clear', onclick: () => setFinder(false) }, 'Cancel', capExtra(' (Esc)'))));
  // The caption is one row: "Also:" names that don't fit are left out (← → still step through them).
  const names = cap.querySelector('.cap-names');
  while (names && names.scrollWidth > names.clientWidth + 0.5) {
    const all = names.querySelectorAll('.cap-name');
    if (!all.length) { names.remove(); break; }
    all[all.length - 1].remove();
  }
  const box = typing && cap.querySelector('.cap-save-name');
  if (box) { box.focus(); box.setSelectionRange(...sel); }
  refreshCommands();
}

// Scroll the neck (smoothly, as little as needed) so the whole shape is in view.
function scrollToShape(sh) {
  const wrap = $('board-wrap');
  const xs = fretX(neckFrets());
  const fr = sh.frets.filter((f) => f > 0);
  const lo = (sh.position === 0 && !state.capo) || !fr.length ? 0 : Math.min(...fr) - 1;
  const hi = fr.length ? Math.max(...fr) : 1;
  scrollToFrets(lo, hi);
}
// Scroll so frets lo (0 = the nut) to hi are in view.
function scrollToFrets(lo, hi) {
  lo = Math.max(lo, 0); hi = Math.max(hi, 1);
  const wrap = $('board-wrap');
  const xs = fretX(neckFrets());
  const a = lo === 0 ? 0 : xs[lo] - 24, b = xs[hi] + 24; // neck units from the nut side
  const sc = boardView.scale, W = boardWidth(neckFrets());
  let p0 = a * sc, p1 = b * sc;
  if (prefs.lefty) [p0, p1] = [(W - b) * sc, (W - a) * sc];
  const v0 = smooth ? smooth.target : wrap.scrollLeft, v1 = v0 + wrap.clientWidth;
  if (p0 >= v0 && p1 <= v1) return;
  const to = p0 < v0 || p1 - p0 > wrap.clientWidth ? (prefs.lefty ? p1 - wrap.clientWidth : p0) : p1 - wrap.clientWidth;
  smoothScrollBy(to - v0);
}

// Lays out the graphics area: the neck's size and the chord chart's height.
// - The neck is sized so that frets 0 to prefs.frets fill the visible width; the rest overflows and scrolls sideways.
//   Like before, the zoomed frets fill at least 760 px, so a narrow window scrolls instead of shrinking the notes.
// - The chord chart can only be as tall as leaves the neck room, so the neck never needs a vertical scrollbar.
//   If even the smallest chart (MIN_CHART) leaves too little room, the neck is drawn smaller to fit.
// - Keeps the nut-side edge of the view on the same spot of the neck, so zooming and resizing don't jump.
//   A left-handed neck has its nut on the right, so its view is anchored from the right.
// Returns the tallest the chart may be right now (the chart's drag handle uses it).
const MIN_VIEW_PX = 760, MIN_CHART = 120, MAX_CHART = 600, MIN_PROG = 60;
// Progressions may be pulled up over the chord chart until only the chart's toolbar is left (user, 2026-12-07).
const chartHeadH = () => $('chart').querySelector('.chart-head')?.offsetHeight || 35;
let boardView = { scale: 0, lefty: null };
function sizeBoard() {
  if (PHONE) return sizePhoneBoard();
  const wrap = $('board-wrap'), svg = $('board'), pane = $('chart-pane');
  const avail = wrap.clientWidth;
  const unitsH = svg.viewBox.baseVal?.height;
  if (!avail || !unitsH) return { chartMax: MAX_CHART, progMax: MAX_CHART };
  let scale = Math.max(avail, MIN_VIEW_PX) / boardWidth(viewFrets());
  // Height around the neck drawing: the scroller's padding and scrollbar, the caption, a little air.
  const cs = getComputedStyle(wrap);
  const extras = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + (wrap.offsetHeight - wrap.clientHeight)
    + $('board-caption').offsetHeight + $('view-bar').offsetHeight + 4;
  const room = $('graphics').clientHeight - $('chart-splitter').offsetHeight - $('prog-splitter').offsetHeight;
  const free = Math.floor(room - unitsH * scale - extras); // what the panes under the neck may take
  const chart = !!prefs.chartOpen, prog = !!prefs.progOpen, ppane = $('prog-pane');
  // Progressions first leaves the chart its toolbar, then the chart takes what is left (squeezed below its usual
  // smallest size when Progressions is pulled up over it).
  const progMax = clamp(free - (chart ? chartHeadH() : 0), MIN_PROG, MAX_CHART);
  const progH = prog ? clamp(prefs.progHeight, MIN_PROG, progMax) : 0;
  const chartMax = clamp(free - progH, chartHeadH(), MAX_CHART);
  if (chart) pane.style.height = `${Math.min(Math.max(prefs.chartHeight, MIN_CHART), chartMax)}px`;
  if (prog) ppane.style.height = `${progH}px`;
  const viewH = room - (chart ? pane.offsetHeight : 0) - (prog ? ppane.offsetHeight : 0);
  if (unitsH * scale + extras > viewH) scale = Math.max((viewH - extras) / unitsH, 0.3); // too short: shrink to fit
  const old = boardView;
  // Where the view starts, in neck units from the nut side (null = go to the nut).
  let from = null;
  if (old.scale && old.lefty === prefs.lefty) {
    from = (prefs.lefty ? wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft : wrap.scrollLeft) / old.scale;
  }
  svg.style.width = `${Math.round(boardWidth(neckFrets()) * scale)}px`;
  const max = wrap.scrollWidth - wrap.clientWidth;
  const off = from == null ? 0 : from * scale;
  stopSmoothScroll();
  wrap.scrollLeft = prefs.lefty ? max - off : off;
  boardView = { scale, lefty: prefs.lefty };
  updateNeckFade();
  return { chartMax, progMax };
}
// The nut-side edge of the neck fades out (a see-through gradient) once the neck is scrolled away from the nut
// (user): on the left, or on the right for a left-handed neck. The fade grows with the distance scrolled, up to
// NECK_FADE px, so it eases in. The scroll end comes from the board's own width: the rubber band's shift makes
// scrollWidth bigger.
const NECK_FADE = 56;
function updateNeckFade() {
  const wrap = $('board-wrap');
  const max = Math.max(0, (parseFloat($('board').style.width) || 0) - wrap.clientWidth);
  const off = prefs.lefty ? max - wrap.scrollLeft : wrap.scrollLeft;
  wrap.style.setProperty('--fade', `${clamp(Math.round(off), 0, NECK_FADE)}px`);
  wrap.classList.toggle('fade-right', !!prefs.lefty);
}
$('board-wrap').addEventListener('scroll', updateNeckFade, { passive: true });
// Re-lay out when the graphics area changes size (window, side panel). Sizing the neck or the chart never changes
// the graphics area itself, so this can't loop.
new ResizeObserver(() => requestAnimationFrame(() => { if ($('board').childElementCount) sizeBoard(); })).observe($('graphics'));

// Smooth sideways scrolling of the neck (mouse wheel). Eases toward a target position; the easing is timed
// (not per frame), so it feels the same on any screen refresh rate.
const SMOOTH_MS = 70; // time constant: about 3× this to arrive
let smooth = null; // { pos, target, raf, t }
function smoothScrollBy(dx) {
  const wrap = $('board-wrap');
  const max = wrap.scrollWidth - wrap.clientWidth;
  if (max <= 0) return;
  if (gliding) { cancelAnimationFrame(gliding); gliding = 0; }
  if (!smooth) smooth = { pos: wrap.scrollLeft, target: wrap.scrollLeft, raf: 0, t: performance.now() };
  smooth.target = clamp(smooth.target + dx, 0, max);
  if (REDUCED_MOTION.matches) { wrap.scrollLeft = smooth.target; smooth = null; return; }
  if (!smooth.raf) { smooth.t = performance.now(); smooth.raf = requestAnimationFrame(smoothStep); }
}
function smoothStep(now) {
  const wrap = $('board-wrap');
  if (!smooth) return;
  const dt = Math.max(0, now - smooth.t);
  smooth.t = now;
  smooth.pos += (smooth.target - smooth.pos) * (1 - Math.exp(-dt / SMOOTH_MS));
  if (Math.abs(smooth.target - smooth.pos) < 0.5) { wrap.scrollLeft = smooth.target; smooth = null; return; }
  wrap.scrollLeft = smooth.pos;
  smooth.raf = requestAnimationFrame(smoothStep);
}
function stopSmoothScroll(keepRubber) {
  if (smooth?.raf) cancelAnimationFrame(smooth.raf);
  smooth = null;
  if (gliding) cancelAnimationFrame(gliding);
  gliding = 0;
  if (bouncing) cancelAnimationFrame(bouncing);
  bouncing = 0;
  if (!keepRubber && rubber) setRubber(0);
}
// The wheel anywhere over the fretboard area scrolls the neck (not over the toolbar).
// Wheel down = toward the high frets, so a left-handed neck scrolls the other way.
$('viewport').addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.target.closest('#hud')) return;
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? $('board-wrap').clientWidth : 1;
  const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
  const dx = sideways ? e.deltaX * unit : e.deltaY * unit * (prefs.lefty ? -1 : 1);
  if (!dx) return;
  e.preventDefault();
  smoothScrollBy(dx);
}, { passive: false });

// Click and drag the neck to scroll it sideways (a finger on a phone too: pointer events; touch-action: none in CSS).
// Positions are measured along the neck: the x of the screen, or its y when the phone turns the neck upright (neckTurn).
const alongNeck = (e) => (boardView.turn === 90 ? e.clientY : boardView.turn === -90 ? -e.clientY : e.clientX);
$('board-wrap').addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); }); // no text selection or focus change
$('board-wrap').addEventListener('pointerdown', (e) => {
  const wrap = e.currentTarget;
  boardMoved = false;
  if (e.button !== 0 || !e.isPrimary) return;
  if (e.pointerType === 'mouse' && !boardView.turn && e.clientY > wrap.getBoundingClientRect().top + wrap.clientHeight) return; // on the scrollbar itself
  const id = e.pointerId, slop = e.pointerType === 'mouse' ? 3 : 8; // a finger wobbles more than a mouse before it counts as a drag
  // Grabbed while bouncing back: carry on from where the neck is now, without a jump.
  const o = rubber;
  stopSmoothScroll(true);
  const x0 = alongNeck(e), s0 = wrap.scrollLeft + (o < 0 ? -rubberRaw(-o) : o > 0 ? rubberRaw(o) : 0);
  if (o) setRubber(o);
  // The grabbing hand shows only once the neck is really being dragged, never for a plain click (user).
  // Recent mouse positions, to know how fast the neck was moving when it is let go.
  const trail = [{ x: x0, t: performance.now() }];
  const move = (ev) => {
    if (ev.pointerId !== id) return;
    const at = alongNeck(ev);
    // Pulled past either end, the neck still follows the mouse, but less and less (a rubber band, like Apple's lists).
    // (The end is worked out from the neck's own width: a neck shifted right by the rubber band makes scrollWidth bigger.)
    const want = s0 - (at - x0), max = (parseFloat($('board').style.width) || 0) - wrap.clientWidth;
    wrap.scrollLeft = clamp(want, 0, Math.max(max, 0));
    setRubber(want < 0 ? -rubberPull(-want) : want > max ? rubberPull(want - Math.max(max, 0)) : 0);
    if (!boardMoved && Math.abs(at - x0) > slop) {
      boardMoved = true;
      wrap.classList.add('dragging');
      document.body.classList.add('board-dragging');
    }
    const now = performance.now();
    trail.push({ x: at, t: now });
    while (trail.length > 2 && now - trail[0].t > 100) trail.shift();
  };
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    wrap.classList.remove('dragging');
    document.body.classList.remove('board-dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    // Let go past an end: the neck springs back. Let go while moving: the neck keeps gliding and slows down (inertia).
    // Held still before letting go: it stops.
    if (rubber) { bounce(rubber, 0); return; }
    const now = performance.now(), a = trail[0], b = trail[trail.length - 1];
    if (now - b.t < 60 && b.t - a.t > 8) glide(-(b.x - a.x) / (b.t - a.t));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});

// A click on the neck (not a drag) in the chord finder: which string, and which fret (-1 = the nut or left of it).
// Outside the finder a click plays the note there (the nut or left of it: the open string).
$('board').addEventListener('click', (e) => {
  if (boardMoved) return;
  const pt = boardPoint(e);
  if (!pt) return;
  const n = tun().strings.length, boardH = GEOM.edge * 2 + GEOM.spacing * (n - 1);
  if (pt.y < -6 || pt.y > boardH + 6) return; // the fret numbers
  const x = prefs.lefty ? boardWidth(neckFrets()) - pt.x : pt.x;
  const string = clamp(n - 1 - Math.round((pt.y - GEOM.edge) / GEOM.spacing), 0, n - 1);
  const xs = fretX(neckFrets());
  const fret = x < xs[0] ? -1 : xs.findIndex((v) => v >= x);
  if (fret === 0 || (fret < 0 && x >= xs[0])) return; // past the last fret
  if (finder) finderClick(string, fret);
  else hearNote(string, Math.max(fret, openFret(string)));
});

// Where an event is on the neck drawing, in its own units. The neck turned upright on a phone (a CSS transform) is
// worked out by hand: getScreenCTM doesn't count CSS transforms in every browser.
function boardPoint(e) {
  const svg = $('board'), t = boardView.turn;
  if (!t) { const ctm = svg.getScreenCTM(); return ctm ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()) : null; }
  const r = svg.getBoundingClientRect(), k = svg.viewBox.baseVal.width / (parseFloat(svg.style.width) || 1);
  const u = t === 90 ? e.clientY - r.top : r.bottom - e.clientY; // along the neck, from the drawing's left edge
  const v = t === 90 ? r.right - e.clientX : e.clientX - r.left; // across it, from its top edge
  return { x: u * k, y: v * k };
}

// Inertia after a drag: the neck glides on at the speed it was let go (px per ms) and slows down smoothly,
// like scrolling on a phone. Stops at either end, or when the neck is grabbed, scrolled or zoomed.
const GLIDE_MS = 325; // how quickly the glide dies away (time constant)
let gliding = 0;
function glide(v) {
  const wrap = $('board-wrap');
  v = clamp(v, -6, 6);
  if (Math.abs(v) < 0.15 || REDUCED_MOTION.matches) return;
  let pos = wrap.scrollLeft, t = performance.now();
  const step = (now) => {
    const dt = Math.max(0, now - t);
    t = now;
    pos += v * GLIDE_MS * (1 - Math.exp(-dt / GLIDE_MS));
    v *= Math.exp(-dt / GLIDE_MS);
    const max = wrap.scrollWidth - wrap.clientWidth;
    wrap.scrollLeft = clamp(pos, 0, max);
    if (Math.abs(v) < 0.02) { gliding = 0; return; }
    // Gliding into an end: the neck runs on a little past it and springs back.
    if (pos <= 0 || pos >= max) { gliding = 0; bounce(0, v); return; }
    gliding = requestAnimationFrame(step);
  };
  gliding = requestAnimationFrame(step);
}

// Rubber band past the ends of the neck. rubber = how far (px) the neck is pulled past an end: below 0 past the
// start (the neck shifts right), above 0 past the far end. Drawn by shifting the neck drawing; the scroll position
// itself stays at the end.
let rubber = 0, bouncing = 0;
const RUBBER_C = 0.55; // Apple's constant: the further you pull, the less it follows
const rubberPull = (x) => { const d = $('board-wrap').clientWidth || 1; return (1 - 1 / (x * RUBBER_C / d + 1)) * d; };
const rubberRaw = (o) => { const d = $('board-wrap').clientWidth || 1; return (d / RUBBER_C) * (1 / (1 - Math.min(o, d - 1) / d) - 1); };
function setRubber(o) {
  rubber = Math.abs(o) < 0.3 ? 0 : o;
  $('board').style.transform = rubber ? `translateX(${-rubber}px)` : '';
}
// Springs the neck back to the end it was pulled past: a critically damped spring, starting at offset x0 (px)
// moving at v0 (px per ms). From a glide (x0 = 0) it overshoots a little first, then comes back.
const BOUNCE_W = 1 / 70; // spring speed: back in about 350 ms
function bounce(x0, v0) {
  if (bouncing) cancelAnimationFrame(bouncing);
  bouncing = 0;
  v0 = clamp(v0, -2, 2);
  if (REDUCED_MOTION.matches || (!x0 && !v0)) { setRubber(0); return; }
  const t0 = performance.now(), w = BOUNCE_W;
  const step = (now) => {
    const t = now - t0, x = (x0 + (v0 + w * x0) * t) * Math.exp(-w * t);
    if (t > 40 && Math.abs(x) < 0.3) { setRubber(0); bouncing = 0; return; }
    setRubber(x);
    bouncing = requestAnimationFrame(step);
  };
  bouncing = requestAnimationFrame(step);
}

// Dot label of a chord note. Intervals count from the chord's root (1 3 5 ♭7), which is how chords are learnt.
function chordDotText(cn, note) {
  if (prefs.labels === 'intervals') return pretty(cn.iv);
  if (prefs.labels === 'degrees' && note && note.name === cn.name) return String(note.place);
  return played(pretty(cn.name));
}

// Words in the caption line that a narrow window leaves out ("Shape", "(Esc)"…; style.css .cap-extra), so the line
// stays one row with the play controls in it.
const capExtra = (text) => el('span', { class: 'cap-extra' }, text);
// The line under the neck: the key, or the chord being shown with a small legend and a Clear button.
function drawCaption(chord, info, pinfo) {
  const cap = $('board-caption');
  const k = key();
  cap.classList.add('chord-on'); // every view now starts with the same bold name (the plain hint text moved to the legend)
  if (!chord && pinfo) {
    // Scale positions: ◀ Position 2 of 7 ▶, the kind of position (box / 3 per string). The legend is in the ⓘ pop-up.
    cap.replaceChildren(el('span', { style: 'display:contents' },
      el('span', { class: 'cap-chord' }, el('b', {}, shownKeyName()), el('span', {}, `: ${played(k.notes.map((n) => pretty(n.name)).join(' '))}`)),
      pinfo.list.length ? el('span', { class: 'cap-shape' },
        el('button', { class: 'cap-step', 'data-cmd': 'prevPos', onclick: () => runCmd('prevPos') }, '◀'),
        el('span', { class: 'cap-shape-n' }, capExtra('Position '), `${pinfo.idx + 1} of ${pinfo.list.length}`),
        el('button', { class: 'cap-step', 'data-cmd': 'nextPos', onclick: () => runCmd('nextPos') }, '▶'))
        : el('span', { class: 'cap-shape none' }, 'No positions on this neck'),
      perString() === 3 ? segToggle('Position kind', 'posBox', 'posNps') : el('span', { class: 'cap-legend' }, '2 notes per string'),
      playBar));
    setLegend([{ heading: 'On the neck', rows: [lgRow(lgNotes(''), 'the notes of this position'), lgRow(lgNotes('dim'), 'the rest of the scale'),
      keyNoteRow(), ...capoRows()] }, labelsSection(), tipsSection(['← → step through the positions'])]);
    slideSegs(cap); // let the toggle slide
    refreshCommands();
    return;
  }
  if (!chord) {
    cap.replaceChildren(el('span', { class: 'cap-chord' }, el('b', {}, shownKeyName()), el('span', {}, `: ${played(k.notes.map((n) => pretty(n.name)).join(' '))}`)), playBar);
    const waiting = view === 'chord';
    setLegend([{ heading: 'On the neck', rows: [
      lgRow(lgDot(waiting ? 'root dim' : 'root'), `the key note (${played(pretty(k.rootName))})`),
      lgRow(lgDot(waiting ? 'dim' : ''), waiting ? 'the scale, faded until a chord is picked' : 'the other notes of the scale'), ...capoRows()] },
      labelsSection(), tipsSection()]);
    refreshCommands();
    return;
  }
  const sh = info?.shape;
  {
    const rows = [lgRow(lgNotes(''), sh ? 'the notes of this shape' : 'the chord\'s notes'), keyNoteRow()];
    if (sh) rows.push(lgRow(lgDot('finger', '1'), 'finger: 1 index, 2 middle, 3 ring, 4 little'),
      lgRow(el('span', { class: 'lg-mute' }, '×'), 'string not played'), lgRow(el('span', { class: 'lg-barre' }), 'barre: one finger holds several strings'));
    if (chord.outside.length) rows.push(lgRow(lgDot('outside'), `not in the key: ${played(chord.outside.map(pretty).join(', '))}`));
    if (chord.bass?.added) rows.push(lgRow(lgDot(''), `${played(pretty(chord.bass.name))}: bass note only`));
    rows.push(lgRow(lgNotes('dim'), sh ? 'unused: the chord elsewhere, the rest of the key' : `the rest of ${shownKeyName()}`), ...capoRows());
    setLegend([{ heading: 'On the neck', rows }, labelsSection(chord),
      tipsSection([sh ? '← → step through the shapes' : null, '↑ ↓ change the bass note', 'Esc clears the chord'])]);
  }
  // The shape picker: ◀ 2 of 7 ▶ and what the shape is.
  const nav = !prefs.shapeView ? null : info && !info.list.length
    ? el('span', { class: 'cap-shape none' }, `No playable shape in ${tun().name} tuning`)
    : el('span', { class: 'cap-shape' },
      el('button', { class: 'cap-step', 'data-cmd': 'prevShape', onclick: () => runCmd('prevShape') }, '◀'),
      el('span', { class: 'cap-shape-n' }, capExtra('Shape '), `${info.idx + 1} of ${info.list.length}`),
      el('button', { class: 'cap-step', 'data-cmd': 'nextShape', onclick: () => runCmd('nextShape') }, '▶'));
  // The bass picker: root position, the inversions, then slash chords with the other notes of the key.
  const base = findChord(selectedChord);
  const opts = bassOptions(base, k);
  const cur = chord.bass?.pc ?? base.notes[0].pc;
  const bassItems = () => {
    const out = [];
    for (const [kind, heading] of [['root', null], ['inversion', 'Inversions'], ['slash', 'Slash chords (other notes of the key)']]) {
      const list = opts.filter((o) => o.kind === kind);
      if (!list.length) continue;
      if (heading) out.push('-', { heading });
      for (const o of list) {
        out.push({ label: played(o.kind === 'root' ? base.name : `${base.name}/${pretty(o.name)}`), right: o.label, checked: o.pc === cur, run: () => setBass(o.kind === 'root' ? null : o.pc) });
      }
    }
    return out;
  };
  const bassBtn = macPopupButton(`Bass: ${played(pretty(opts.find((o) => o.pc === cur)?.name || base.root))}`, bassItems);
  bassBtn.classList.add('cap-bass');
  cap.replaceChildren(el('span', { style: 'display:contents' },
    // Just the name and its notes (user: "(in A♭ Major)" was too much; the bass is in its picker, the capo on the neck).
    el('span', { class: 'cap-chord' }, el('b', {}, cName(chord)), el('span', {}, `${chordNotes(chord)}`)),
    bassBtn,
    nav,
    playBar,
    el('button', { class: 'cap-clear', 'data-cmd': 'clearChord', onclick: () => selectChord(null) }, 'Clear', capExtra(' (Esc)'))));
  refreshCommands();
}

// ---------- The legend (ⓘ button, top right of the fretboard window) ----------
// The caption under the neck keeps only the controls; what the boxes, badges and marks mean is in a pop-up shown
// while the mouse is over the ⓘ button (user). drawCaption / drawFinderCaption set its sections for what is shown.
let legendSections = [];
const lgDot = (cls, text) => el('span', { class: `cap-dot ${cls}` }, text || null);
const lgNotes = (cls) => el('span', { class: 'lg-pair' }, lgDot(`root ${cls}`), lgDot(cls)); // key note's darker box + a plain one
const lgRow = (sw, label) => el('div', { class: 'lg-row' }, el('span', { class: 'lg-sw' }, sw), el('span', { class: 'lg-text' }, label));
const keyNoteRow = () => lgRow(lgDot('root'), `darker: the key note (${played(pretty(key().rootName))})`);
const capoRows = () => (state.capo ? [lgRow(el('span', { class: 'lg-capo' }), `capo on fret ${state.capo}${asPlayed() ? ' (names as played)' : ''}`)] : []);
function labelsSection(chord) {
  const k = key();
  const text = prefs.labels === 'intervals'
    ? (chord ? `intervals, counted from ${played(pretty(chord.root))} (the chord's root = 1)` : `intervals, counted from ${played(pretty(k.rootName))} (the key note = 1)`)
    : prefs.labels === 'degrees' ? `places in ${shownKeyName()} (1 = ${played(pretty(k.rootName))})` : 'note names';
  return { heading: 'Labels on the notes', rows: [el('div', { class: 'lg-line' }, text)] };
}
function tipsSection(extra = []) {
  const lines = [...extra.filter(Boolean), 'click a note to hear it, Space plays', 'drag the neck or use the mouse wheel to scroll'];
  return { heading: 'Mouse and keys', rows: lines.map((t) => el('div', { class: 'lg-line' }, t)) };
}
function setLegend(sections) {
  legendSections = sections;
  if (!$('legend-pop').hidden) renderLegend();
}
function renderLegend() {
  $('legend-pop').replaceChildren(...legendSections.map((s) => el('section', {}, el('div', { class: 'lg-head' }, s.heading), ...s.rows)));
}
function showLegend() {
  const pop = $('legend-pop'), btn = $('legend-btn');
  renderLegend();
  pop.hidden = false;
  const r = btn.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.left = `${clamp(r.right - pop.offsetWidth, 4, window.innerWidth - pop.offsetWidth - 4)}px`;
  btn.classList.add('open');
}
function hideLegend() { $('legend-pop').hidden = true; $('legend-btn').classList.remove('open'); }
$('legend-btn').innerHTML = icon('info', 18);
$('legend-btn').addEventListener('mouseenter', showLegend);
$('legend-btn').addEventListener('mouseleave', hideLegend); // nothing happens on a click (user: not a button)

// ---------- Instrument / tuning / key changes, undo and redo ----------
const snapshot = () => JSON.stringify(state);

function setState(changes, what) {
  const before = snapshot();
  const keys = Object.keys(changes).filter((k) => state[k] !== changes[k]);
  if (!keys.length) return;
  Object.assign(state, changes);
  undoStack.push({ state: before, what: what || describeChange(keys) });
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
  if (keys.every(isProgKey)) afterProgChange(); // only the progression: no need to redraw the rest
  else afterStateChange();
  status(what || describeChange(keys));
}

function describeChange(keys) {
  if (keys.every(isProgKey)) return 'Progression changed';
  if (keys.length > 1) return `Changed to ${keyName()}, ${tun().name}`;
  if (keys[0] === 'tuning') return `Tuning: ${tun().name} (${tuningNotes()})`;
  if (keys[0] === 'instrument') return `Instrument: ${inst().name}`;
  if (keys[0] === 'capo') return state.capo ? `Capo on fret ${state.capo}: the strings sound ${soundingNotes()}` : 'Capo off';
  if (keys[0] === 'prog') return 'Progression changed';
  return `Key: ${keyName()}`;
}

function restoreState(json) {
  Object.assign(state, { capo: 0, prog: [], secs: DEFAULT_SECS, strum: DEFAULT_STATE.strum }, JSON.parse(json));
  fixTuning();
  afterStateChange();
}

function undo() {
  const step = undoStack.pop();
  if (!step) return;
  redoStack.push({ state: snapshot(), what: step.what });
  restoreState(step.state);
  status(`Undo: ${step.what} → ${keyName()}, ${tun().name}`);
}

function redo() {
  const step = redoStack.pop();
  if (!step) return;
  undoStack.push({ state: snapshot(), what: step.what });
  restoreState(step.state);
  status(`Redo: ${step.what}`);
}

// The tuning must belong to the instrument (a custom tuning may have been deleted since an undo step was saved).
function fixTuning() {
  const list = tuningsFor(state.instrument);
  if (!list.some((t) => t.id === state.tuning)) state.tuning = list[0].id;
}

// Switching guitar also switches to a tuning of that guitar, in one undo step.
function setInstrument(id) {
  if (id === state.instrument) return;
  const t = tuningById(matchingTuning(id, state.tuning));
  setState({ instrument: id, tuning: t.id, capo: Math.min(state.capo, maxCapo(instrumentById(id))) }, `Instrument: ${instrumentById(id).name}, ${tName(t)} tuning (${t.strings.map(pretty).join(' ')})`);
}

function shiftKey(dir) { setState({ root: (state.root + dir + 12) % 12 }); }
// The die button (left of Key | Scale): made once and kept, so the spin carries on while the tiles are redrawn.
let diceBtn = null;
function diceButton() {
  if (diceBtn) return diceBtn;
  diceBtn = el('button', { class: 'random-key', type: 'button', 'data-cmd': 'randomKey', 'aria-label': 'Random key and scale', html: icon('die', 26) });
  diceBtn.addEventListener('mousedown', (e) => e.preventDefault()); // no focus ring left after a click
  diceBtn.addEventListener('click', () => runCmd('randomKey'));
  diceBtn.addEventListener('animationend', () => diceBtn.classList.remove('spin'));
  return diceBtn;
}
// The die turns once (360°) whenever a random key is picked: button, R or the Edit menu.
function spinDice() {
  if (!diceBtn) return;
  diceBtn.classList.remove('spin');
  void diceBtn.offsetWidth; // restart the turn if it is already turning
  diceBtn.classList.add('spin');
}
// The die button: a new key note and scale, picked at random (never the one in use). One undo step; nothing else changes.
function randomKey() {
  spinDice();
  let root, scale;
  do { root = Math.floor(Math.random() * 12); scale = SCALES[Math.floor(Math.random() * SCALES.length)].id; }
  while (root === state.root && scale === state.scale);
  setState({ root, scale }, `Random key: ${pretty(buildKey(root, scale).name)}`);
}

// The capo is part of the setup: saved with it, and undoable.
function setCapo(c) { setState({ capo: clamp(c, 0, maxCapo()) }); }
// What the strings sound with the capo on: the notes at the capo fret.
function soundingNotes() {
  const t = tun(), flats = key().notes.some((n) => n.name.includes('b'));
  return t.pitches.map((p, i) => pretty(pitchName(p + Math.max(t.starts[i], state.capo) - t.starts[i], flats))).join(' ');
}

// With a capo: real note names or names as played (Options menu, Capo pop-up). Everything that names notes redraws.
function setCapoNames(v) {
  setPrefs({ capoNames: v });
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
  status(v === 'played' ? 'With a capo, notes and chords are named as played (as if the capo were the nut)' : 'With a capo, notes and chords keep their real names');
}

// Borrowed chords on or off (chart toolbar, B).
function setBorrowed(on) {
  setPrefs({ borrowed: on });
  if (!on && selectedChord && prefs.chordMode !== 'all' && !findChord(selectedChord)?.fits) selectChord(null, { quiet: true });
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  renderInfo();
  status(on ? `Chord chart: with the chords borrowed from ${shownParName()}` : `Chord chart: only the chords of ${shownKeyName()}`);
}

// The bass note of the chord shown: null = its root; otherwise an inversion (C/E) or a slash chord (C/D).
function setBass(pc) {
  if (!shownChord()) return;
  selectedBass = pc;
  drawBoard();
  renderInfo();
  refreshCommands();
  const c = shownChord(), sh = prefs.shapeView ? shapeInfo(c)?.shape : null;
  status(`${cName(c)} = ${chordNotes(c)}${c.bass ? ` (${c.bassLabel})` : ' (root position)'}` + (sh ? `: ${sh.label} (${shapeFrets(sh)})` : prefs.shapeView ? ': no playable shape' : ''));
}
function stepBass(dir) {
  const base = shownChord() ? findChord(selectedChord) : null;
  if (!base) return;
  const opts = bassOptions(base, key());
  const i = Math.max(0, opts.findIndex((o) => o.pc === (selectedBass ?? base.notes[0].pc)));
  const j = (i + dir + opts.length) % opts.length;
  setBass(j ? opts[j].pc : null);
}

// Redraw everything that shows the instrument, tuning or key, and remember the choice for next time.
function afterStateChange() {
  // Chord finder: a new instrument, tuning or capo starts again with every string open; a new key renames the notes.
  // A chord found earlier keeps its place only while the instrument, tuning and capo stay the same.
  if (finder && finder.setup !== setupKey()) finder = { frets: tun().strings.map((_, i) => openFret(i)), setup: setupKey() };
  if (finder) { finderPick = clamp(finderPick, 0, Math.max(finderResults().length - 1, 0)); updateFound(); }
  else if (found && found.setup !== setupKey()) { found = null; userShape = null; }
  if (selectedChord && prefs.chordMode !== 'all' && !(findChord(selectedChord) && listed(findChord(selectedChord)))) {
    selectedChord = null;
    if (view === 'chord') view = 'scale'; // the chord shown isn't in the new key: back to the scale
  }
  if (selectedChord && selectedBass != null && !bassOptions(findChord(selectedChord), key()).some((o) => o.pc === selectedBass)) selectedBass = null;
  if (!selectedChord) selectedBass = null;
  state.capo = clamp(state.capo || 0, 0, maxCapo());
  drawBoard();
  renderChart();
  renderOptions();
  renderTree();
  updateStatusbar();
  updateTitle();
  refreshCommands();
  renderDocTabs();
  renderProg(); // the progression moves with the key
  saveSession();
  preloadSound();
}

// A setup read from a file or the prefs, checked so a bad file can't break the app. Returns a clean state object.
function cleanState(s) {
  const out = { ...DEFAULT_STATE };
  if (!s || typeof s !== 'object') return out;
  if (INSTRUMENTS.some((i) => i.id === s.instrument && !i.soon)) out.instrument = s.instrument;
  const list = tuningsFor(out.instrument);
  out.tuning = list.some((t) => t.id === s.tuning) ? s.tuning : list[0].id;
  if (Number.isInteger(s.root) && s.root >= 0 && s.root < 12) out.root = s.root;
  if (SCALES.some((x) => x.id === s.scale)) out.scale = s.scale;
  if (Number.isInteger(s.capo)) out.capo = clamp(s.capo, 0, maxCapo(instrumentById(out.instrument)));
  out.secs = cleanSecs(s.secs);
  out.prog = cleanProg(s.prog, out.secs.length);
  if (STRUMS.some((p) => p.id === s.strum)) out.strum = s.strum;
  return out;
}
// A progression read from a file or the prefs: only items that make sense (a chord type that exists, notes in range).
function cleanProg(list, nSecs = 1) {
  if (!Array.isArray(list)) return [];
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  return list.slice(0, MAX_PROG).filter((x) => x && typeof x === 'object' && int(x.off, 0, 11) && CHORD_TYPES.some((t) => t.id === x.type)).map((x) => {
    const it = { off: x.off, type: x.type };
    if (int(x.deg, 0, 6) && (x.kind === 'triad' || x.kind === 'seventh')) { it.deg = x.deg; it.kind = x.kind; }
    if (int(x.bt, 1, 6)) it.bt = x.bt; else if (int(x.bs, 1, 11)) it.bs = x.bs;
    if (x.lock === true) it.lock = true;
    if (LENS.includes(x.len) && x.len !== BEATS) it.len = x.len;
    if (int(x.sec, 1, nSecs - 1)) it.sec = x.sec;
    // Its own fingering: frets from the nut (-1 = muted), the setup and the chord it was made for (see itemFrets).
    if (Array.isArray(x.fr) && x.fr.length && x.fr.length <= 16 && x.fr.every((f) => int(f, -1, 40)) && typeof x.fs === 'string' && x.fs.length < 200
      && typeof x.fc === 'string' && /^\d+:.+$/.test(x.fc) && x.fc.length < 60) Object.assign(it, { fr: x.fr.slice(), fs: x.fs, fc: x.fc });
    return it;
  }).map((it, i) => [it, i]).sort((a, b) => (a[0].sec || 0) - (b[0].sec || 0) || a[1] - b[1]).map((x) => x[0]); // grouped by section
}
// Section names read from a file or the prefs: 1 to MAX_SECS names, each trimmed to MAX_SEC_NAME characters.
function cleanSecs(list) {
  if (!Array.isArray(list)) return [...DEFAULT_SECS];
  const out = list.slice(0, MAX_SECS).map((n) => (typeof n === 'string' ? n.trim().slice(0, MAX_SEC_NAME) : '') || 'Section');
  return out.length ? out : [...DEFAULT_SECS];
}

// ---------- Projects: document tabs and project files ----------
// Each tab under the title bar is one open project: a setup of the app (instrument, tuning, key, scale, capo, and
// what the neck shows). Saved projects are files in the Projects folder of the app's own folder (Python finds it),
// named by the user; the tab shows the file's exact name, extension included ("My Song.ckey"). A tab never
// saved is "Untitled N". Each tab has its own undo history. All open tabs come back as they were at the next start
// (unsaved changes too); closing a tab with unsaved changes asks first.
// docs[i] = { uid, file (exact file name) | null, sig (fingerprint of the file as last read or written: finds it again
//             after a rename in File Explorer), untitled (N), base (setup as last saved/opened, JSON) | null,
//             live (the tab's whole state while another tab is in front) }
// "Unsaved changes" = the setup (the undoable part) differs from the saved one; the chord shown is saved with the
// project but picking one doesn't count as a change.
const PROJECT_FORMAT = 1;
let docs = [];
let activeDoc = 0;
let docUid = 0;
// (An empty progression is left out, so setups saved before the progression builder still compare equal.)
const setupJson = (s = state) => JSON.stringify({ instrument: s.instrument, tuning: s.tuning, root: s.root, scale: s.scale, capo: s.capo || 0, ...(s.prog?.length ? { prog: s.prog } : {}),
  ...(s.secs && (s.secs.length !== 1 || s.secs[0] !== DEFAULT_SECS[0]) ? { secs: s.secs } : {}),
  ...(s.strum && s.strum !== DEFAULT_STATE.strum ? { strum: s.strum } : {}) });
const curDoc = () => docs[activeDoc];
const docName = (d = curDoc()) => d?.file || `Untitled ${d?.untitled || 1}`;
const docState = (d) => (d === curDoc() ? state : d.live.state);
const isDirty = (d = curDoc()) => !!d && setupJson(docState(d)) !== d.base;
const sameName = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase(); // Windows file names ignore capitals
const fileStem = (name) => name.replace(/\.ckey$/i, '');
function nextUntitled() {
  let n = 1;
  while (docs.some((d) => !d.file && d.untitled === n)) n++;
  return n;
}

// The front tab's whole state, to keep while another tab is in front (and in the session, and in a saved file).
function captureLive() {
  const c = shownChord();
  return {
    state: { ...state }, view: view === 'chord' && selectedChord ? 'chord' : 'scale',
    chord: view === 'chord' ? selectedChord : null, bass: view === 'chord' ? selectedBass : null,
    shape: c && prefs.shapeView && shapeFor ? shapeIdx : null, pos: prefs.scalePos ? posIdx : 0,
    undo: [...undoStack], redo: [...redoStack],
  };
}

// Bring a tab's state to the front and redraw everything (render = false at start, before the UI is built).
function applyLive(l, { render = true } = {}) {
  stopSound();
  finder = null; finderPick = 0; found = null; userShape = null; blockShape = null;
  Object.assign(state, cleanState(l.state));
  undoStack.splice(0, Infinity, ...(l.undo || []));
  redoStack.splice(0, Infinity, ...(l.redo || []));
  const c = typeof l.chord === 'string' ? findChord(l.chord) : null;
  selectedChord = c && (prefs.chordMode === 'all' || listedInKey(c) || progHas(c.id)) ? c.id : null;
  progSel = null;
  progScope = null;
  progSec = state.secs.length - 1;
  selectedBass = selectedChord && Number.isInteger(l.bass) && bassOptions(c, key()).some((o) => o.pc === l.bass) ? l.bass : null;
  view = selectedChord ? 'chord' : 'scale';
  shapeFor = null; posFor = null;
  const sc = shownChord();
  if (sc && Number.isInteger(l.shape)) {
    const list = shapesOf(sc);
    if (list.length) { shapeFor = `${sc.id}|${state.tuning}|${state.capo}`; shapeIdx = clamp(l.shape, 0, list.length - 1); }
  }
  if (prefs.scalePos && posInfo() && Number.isInteger(l.pos)) posIdx = Math.max(0, l.pos); // posInfo() keeps it in range
  revealShape = true; revealPos = true;
  if (render) afterStateChange();
}

// What a project file holds. The names are for people (and the Open list); the setup is what is read back.
function projectData(l) {
  const s = cleanState(l.state);
  const t = tuningById(s.tuning), i = instrumentById(s.instrument);
  const custom = t.custom ? customTunings().find((x) => x.id === t.id) : null;
  return {
    app: 'ChordaKey', format: PROJECT_FORMAT, savedWith: config?.version,
    names: { key: pretty(buildKey(s.root, s.scale).name), instrument: i.name, tuning: tName(t), notes: t.strings.map(pretty).join(' '), capo: s.capo,
      progression: s.prog.length ? progText(s) : undefined },
    setup: s,
    customTuning: custom ? { name: custom.name, spec: custom.spec } : undefined,
    view: l.view === 'chord' && l.chord ? 'chord' : 'scale', chord: l.chord || null, bass: l.bass ?? null, shape: l.shape ?? null, position: l.pos || 0,
  };
}

// A project file → a tab's state. Throws if it isn't a ChordaKey project.
function liveFromProject(data) {
  if (!data || typeof data !== 'object' || data.app !== 'ChordaKey' || !data.setup || typeof data.setup !== 'object') throw new Error('not a ChordaKey project');
  const s = { ...data.setup };
  if (data.customTuning?.spec) s.tuning = adoptCustomTuning(s.instrument, s.tuning, data.customTuning);
  return { state: cleanState(s), view: data.view, chord: data.chord, bass: data.bass, shape: data.shape, pos: data.position, undo: [], redo: [] };
}

// A project made with a custom tuning carries it along. Use the user's own one if it has the same notes; otherwise
// add it to their custom tunings (so a project still opens after its tuning was deleted, or on another PC).
function adoptCustomTuning(instrument, id, { name, spec }) {
  const list = customTunings();
  const same = list.find((t) => t.id === id && t.instrument === instrument && t.spec === spec) || list.find((t) => t.instrument === instrument && t.spec === spec);
  if (same) return same.id;
  if (!INSTRUMENTS.some((i) => i.id === instrument) || typeof spec !== 'string') return id;
  const names = tuningsFor(instrument).map((t) => t.name.toLowerCase());
  let n = String(name || 'Custom').trim().slice(0, 40) || 'Custom';
  if (names.includes(n.toLowerCase())) { let k = 2; while (names.includes(`${n} (${k})`.toLowerCase())) k++; n = `${n} (${k})`; }
  let k = 1; while (list.some((t) => t.id === `custom${k}`)) k++;
  const newId = `custom${k}`;
  saveCustomTunings([...list, { id: newId, instrument, name: n, spec }]);
  return tuningById(newId)?.id === newId ? newId : id;
}

// ---- The tab row ----
function renderDocTabs() {
  const row = $('doc-tabs');
  if (!row || !docs.length) return;
  renderPhoneDoc();
  row.replaceChildren(...docs.map((d, i) => {
    const tab = el('div', { class: `doc-tab${i === activeDoc ? ' active' : ''}${isDirty(d) ? ' dirty' : ''}`, role: 'tab', 'aria-selected': i === activeDoc ? 'true' : 'false', 'data-uid': d.uid },
      el('span', { class: 'doc-tab-name' }, docName(d)),
      el('button', { class: 'doc-tab-close', 'aria-label': `Close ${docName(d)}`, onclick: (e) => { e.stopPropagation(); closeDoc(docs.indexOf(d)); } },
        el('span', { class: 'x', html: '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M1 1l6 6M7 1L1 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>' }),
        el('span', { class: 'dot' })));
    tab.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); return; } // middle button: closes on release (auxclick)
      if (e.button !== 0 || e.target.closest('.doc-tab-close')) return;
      switchDoc(docs.indexOf(d)); // redraws the row, so the drag looks the tab up again
      dragTab(e, d.uid);
    });
    tab.addEventListener('auxclick', (e) => { if (e.button === 1) closeDoc(docs.indexOf(d)); });
    tab.addEventListener('contextmenu', (e) => { e.preventDefault(); switchDoc(docs.indexOf(d)); openMenu(tab, ['saveDoc', 'saveDocAs', 'renameDoc', '-', 'closeDoc', 'closeOtherDocs', '-', 'projectsFolder']); });
    return tab;
  }), el('button', { class: 'doc-tab-new', 'data-cmd': 'newDoc', onclick: () => runCmd('newDoc') }, ico('plus', 14)),
  el('span', { class: 'doc-tabs-fill', ondblclick: () => runCmd('newDoc') }));
  if (activeDoc === docs.length - 1) row.scrollLeft = row.scrollWidth; // the last tab: show the + beside it too
  else row.querySelector('.doc-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// Drag a tab sideways to move it (like browser tabs): it follows the mouse, and the tabs it passes slide over to make
// room. The new order is kept when the mouse button is let go (and in the session).
function dragTab(e, uid) {
  const row = $('doc-tabs');
  rowDrag(e, { row, selector: '.doc-tab', find: () => row.querySelector(`.doc-tab[data-uid="${uid}"]`),
    onDrop: (els) => {
      const front = curDoc();
      const order = els.map((t) => docs.find((d) => d.uid === +t.dataset.uid)).filter(Boolean);
      if (order.length === docs.length && order.some((d, i) => d !== docs[i])) {
        docs = order;
        activeDoc = docs.indexOf(front);
        saveSession();
        refreshCommands();
        status(`Moved ${docName(front)} to place ${activeDoc + 1} of ${docs.length}`);
      }
      setTimeout(() => { if (!row.classList.contains('dragging')) renderDocTabs(); }, 180); // after the slide
    } });
}

// Drag one item of a row sideways to move it (project tabs, progression blocks). find(): the item, looked up when the
// drag starts. onDrop(items in their new order) once let go; onClick() when the press never became a drag.
// wrap: the row wraps onto more lines (progression blocks): the item follows the mouse both ways (wrapMove).
const ROW_DRAG_START = 5; // pixels the mouse must move before a press becomes a drag
function rowDrag(e, { row, selector, find, onDrop, onClick, wrap = false }) {
  const x0 = e.clientX, y0 = e.clientY;
  let item = null, grab = 0, grabY = 0, dragging = false;
  const isItem = (n) => !!n?.matches?.(selector);
  // Slide an item from where it was drawn to where it now is (it was moved in the row).
  const slide = (t, fromLeft, fromTop) => {
    const r = t.getBoundingClientRect();
    const dx = fromLeft - r.left, dy = fromTop == null ? 0 : fromTop - r.top;
    if (!dx && !dy) return;
    t.style.transition = 'none';
    t.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => { t.style.transition = 'transform 0.15s ease-out'; t.style.transform = ''; });
  };
  // Wrapping rows: the item's centre picks its place (before the first other item on a lower line, or on its own line
  // to the right of its centre); the others that move slide to their new spots.
  const wrapMove = (ev) => {
    item.style.transition = 'none';
    item.style.transform = '';
    const ir = item.getBoundingClientRect();
    const toX = ir.left - item.offsetLeft, toY = ir.top - item.offsetTop;
    const items = [...row.querySelectorAll(selector)], w = item.offsetWidth, h = item.offsetHeight;
    const tops = items.map((n) => n.offsetTop);
    const want = clamp(ev.clientX - grab - toX, 0, row.clientWidth - w);
    const wantY = clamp(ev.clientY - grabY - toY, Math.min(...tops), Math.max(...tops));
    const cx = want + w / 2, cy = wantY + h / 2;
    const others = items.filter((n) => n !== item);
    let at = others.findIndex((n) => cy < n.offsetTop || (cy <= n.offsetTop + n.offsetHeight && cx < n.offsetLeft + n.offsetWidth / 2));
    if (at < 0) at = others.length;
    if (items.indexOf(item) !== at) {
      const was = others.map((n) => n.getBoundingClientRect());
      row.insertBefore(item, others[at] || items[items.length - 1].nextSibling);
      others.forEach((n, j) => slide(n, was[j].left, was[j].top));
    }
    item.style.transform = `translate(${want - item.offsetLeft}px, ${wantY - item.offsetTop}px)`;
  };
  const move = (ev) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - x0, wrap ? ev.clientY - y0 : 0) < ROW_DRAG_START) return;
      item = find();
      if (!item || row.querySelectorAll(selector).length < 2) return;
      dragging = true;
      grab = x0 - item.getBoundingClientRect().left;
      grabY = y0 - item.getBoundingClientRect().top;
      item.classList.add('dragging');
      row.classList.add('dragging');
      hideTooltip();
    }
    if (wrap) { wrapMove(ev); return; }
    // Positions are worked out from the layout (offsetLeft), which the slide animations' transforms don't change.
    item.style.transition = 'none';
    item.style.transform = '';
    const toScreen = item.getBoundingClientRect().left - item.offsetLeft;
    const items = [...row.querySelectorAll(selector)], last = items[items.length - 1];
    const w = item.offsetWidth;
    const lo = items[0].offsetLeft, hi = last.offsetLeft + last.offsetWidth;
    const want = clamp(ev.clientX - grab - toScreen, lo, hi - w); // where the item's left edge should be
    const centre = (n) => n.offsetLeft + n.offsetWidth / 2;
    // Pass a neighbour once the dragged item covers half of it (works for items of any width).
    for (let guard = 0; guard < items.length; guard++) {
      const next = item.nextElementSibling, prev = item.previousElementSibling;
      if (isItem(next) && want + w > centre(next)) { const was = next.getBoundingClientRect().left; row.insertBefore(next, item); slide(next, was); }
      else if (isItem(prev) && want < centre(prev)) { const was = prev.getBoundingClientRect().left; row.insertBefore(item, prev); slide(prev, was); }
      else break;
    }
    item.style.transform = `translateX(${want - item.offsetLeft}px)`;
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (!dragging) { onClick?.(); return; }
    row.classList.remove('dragging');
    item.classList.remove('dragging');
    // Settle the item into its place, then keep the new order.
    const was = item.getBoundingClientRect();
    item.style.transform = '';
    slide(item, was.left, was.top);
    onDrop([...row.querySelectorAll(selector)]);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

// Remember every open tab (and which is in front) for the next start. Worked out once the current change is done
// (a chord just picked gets its shape first).
let sessionTimer = 0;
function saveSession() {
  if (docs.length && !sessionTimer) sessionTimer = setTimeout(writeSession, 0);
}
function writeSession() {
  sessionTimer = 0;
  if (!docs.length) return;
  const tabs = docs.map((d, i) => {
    const l = i === activeDoc ? captureLive() : d.live;
    return { file: d.file, sig: d.sig, untitled: d.untitled, base: d.base, state: { ...l.state }, view: l.view, chord: l.chord, bass: l.bass, shape: l.shape, pos: l.pos };
  });
  setPrefs({ session: { tabs, active: activeDoc } });
}

// At start: the tabs open last time. A saved tab with no unsaved changes is read again from its file (the file wins);
// one whose file has gone becomes an untitled tab with its setup kept.
async function restoreDocs(s) {
  const tabs = Array.isArray(s?.tabs) ? s.tabs.slice(0, 40) : [{ state: s }]; // before projects, the session was one setup
  const gone = [];
  for (const t of tabs) {
    if (!t || typeof t !== 'object') continue;
    const live = { state: cleanState(t.state), view: t.view, chord: t.chord, bass: t.bass, shape: t.shape, pos: t.pos, undo: [], redo: [] };
    let file = typeof t.file === 'string' && t.file ? t.file : null, sig = typeof t.sig === 'string' ? t.sig : null, lost = false;
    let base = typeof t.base === 'string' || t.base === null ? t.base : setupJson(live.state); // null = never saved as it is (stays unsaved)
    if (file) {
      const r = await call('read_project', file).catch(() => ({ ok: false }));
      let fromFile = null;
      if (r.ok) try { fromFile = liveFromProject(r.data); } catch { /* damaged: keep the tab's copy */ }
      if (r.ok) {
        file = r.name; // as Windows spells it now
        sig = r.sig;
        if (fromFile) {
          if (setupJson(live.state) === base) Object.assign(live, fromFile);
          base = setupJson(fromFile.state);
        }
      } else if (r.missing) lost = true;
    }
    docs.push({ uid: ++docUid, file, sig, untitled: 0, base, live, lost });
  }
  // Files not found under their name: renamed in File Explorer (found by their contents), or gone.
  if (docs.some((d) => d.lost)) {
    const r = await call('list_projects').catch(() => ({ ok: false }));
    for (const d of docs.filter((x) => x.lost)) {
      delete d.lost;
      const to = r.ok ? movedTo(d, r.projects) : null;
      if (to) d.file = to;
      else { gone.push(d.file); d.file = null; d.base = null; }
    }
  }
  if (!docs.length) docs.push({ uid: ++docUid, file: null, untitled: 0, base: setupJson(DEFAULT_STATE), live: { state: { ...DEFAULT_STATE } } });
  // Untitled numbers: as they were when free, else the next free one.
  const raw = new Map(tabs.map((t, i) => [i, t?.untitled]));
  docs.forEach((d, i) => { if (!d.file) { const n = raw.get(i); d.untitled = Number.isInteger(n) && n > 0 && !docs.some((o) => o !== d && !o.file && o.untitled === n) ? n : nextUntitled(); } });
  activeDoc = clamp(Number.isInteger(s?.active) ? s.active : 0, 0, docs.length - 1);
  applyLive(curDoc().live, { render: false });
  return gone;
}

// A tab's file that isn't there under its name any more: the one file (not open in another tab) with the same
// contents, i.e. the same file renamed in File Explorer. Null if there is none, or more than one.
function movedTo(d, projects) {
  const same = projects.find((p) => sameName(p.name, d.file));
  if (same) return same.name;
  const hits = d.sig ? projects.filter((p) => p.sig === d.sig && !docs.some((o) => o !== d && sameName(o.file, p.name))) : [];
  return hits.length === 1 ? hits[0].name : null;
}

// When the window comes back to the front: the tabs follow files renamed in File Explorer meanwhile (the tab always
// shows the file's exact name). A file that has gone leaves its setup in an untitled tab.
let checkingFiles = false;
async function checkFiles() {
  if (checkingFiles || !docs.some((d) => d.file)) return;
  checkingFiles = true;
  try {
    const r = await call('list_projects');
    if (!r.ok) return;
    const notes = [];
    for (const d of docs) {
      if (!d.file || r.projects.some((p) => p.name === d.file)) continue;
      const to = movedTo(d, r.projects);
      if (to) { notes.push(`${d.file} is now ${to}`); d.file = to; }
      else { notes.push(WEB ? `${d.file} was deleted on another device: kept here as Untitled ${nextUntitled()}` : `${d.file} is no longer in the Projects folder: kept as Untitled ${nextUntitled()}`); d.untitled = nextUntitled(); d.file = null; d.base = null; }
    }
    if (notes.length) { renderDocTabs(); updateTitle(); saveSession(); status(notes.join('; ')); }
  } finally { checkingFiles = false; }
}
window.addEventListener('focus', () => { if (document.body.dataset.ready) checkFiles(); });

// ---- Switching, new, open, save, rename, close ----
function switchDoc(i) {
  if (i === activeDoc || !docs[i]) return;
  closeMenu(); closeMacMenu?.();
  curDoc().live = captureLive();
  activeDoc = i;
  applyLive(curDoc().live);
  status(`${docName()}: ${keyName()}, ${inst().name}, ${tName()}${state.capo ? `, ${capoText()}` : ''}`);
}
function stepDoc(dir) { if (docs.length > 1) switchDoc((activeDoc + dir + docs.length) % docs.length); }

// A new project starts in C major on the same instrument and tuning as the tab in front, with no capo.
function newDoc() {
  curDoc().live = captureLive();
  const s = { ...DEFAULT_STATE, instrument: state.instrument, tuning: state.tuning };
  const d = { uid: ++docUid, file: null, untitled: nextUntitled(), base: setupJson(s), live: { state: s, view: 'scale' } };
  docs.push(d);
  activeDoc = docs.length - 1;
  applyLive(d.live);
  status(`New project: ${docName(d)}`);
}

// The tab in front can be replaced by an opened project when it is an untitled tab nobody has touched.
const blankDoc = (d = curDoc()) => !d.file && !isDirty(d) && !undoStack.length && !redoStack.length;

async function openProject(name) {
  const open = docs.findIndex((d) => sameName(d.file, name));
  if (open >= 0) { switchDoc(open); status(`${docs[open].file} is already open`); return true; }
  const r = await call('read_project', name);
  if (!r.ok) { await showModal({ title: 'Open Project', iconName: 'warning', width: 420, body: el('p', {}, r.error) }); return false; }
  let live;
  try { live = liveFromProject(r.data); } catch {
    await showModal({ title: 'Open Project', iconName: 'warning', width: 420, body: el('p', {}, `“${r.name}” is not a ChordaKey project (or it is damaged).`) });
    return false;
  }
  const d = { uid: ++docUid, file: r.name, sig: r.sig, untitled: 0, base: setupJson(live.state), live };
  if (blankDoc()) docs[activeDoc] = d;
  else { curDoc().live = captureLive(); docs.push(d); activeDoc = docs.length - 1; }
  applyLive(d.live);
  status(`Opened ${d.file}: ${keyName()}, ${inst().name}, ${tName()}${state.capo ? `, ${capoText()}` : ''}`);
  return true;
}

// "Today 14:05", "Yesterday 09:12", "3 Dec 2026"
function whenText(ms) {
  const d = new Date(ms), now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Yesterday ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

// The Open dialog: every project in the Projects folder, newest first. Double-click (or Enter) opens one.
async function openDialog() {
  const r = await call('list_projects');
  if (!r.ok) { status(`Error: ${r.error}`); return; }
  let pick = r.projects.length ? 0 : -1;
  const list = el('div', { class: 'pj-list', tabindex: '0', role: 'listbox' });
  const draw = () => {
    list.replaceChildren(...(r.projects.length ? r.projects.map((p, i) => {
      const s = p.summary;
      const what = s ? `${s.key} · ${s.instrument}, ${s.tuning}${s.capo ? `, capo ${s.capo}` : ''}` : (p.valid ? '' : 'not a ChordaKey project');
      const isOpen = docs.some((d) => sameName(d.file, p.name));
      return el('div', { class: `pj-row${i === pick ? ' on' : ''}${p.valid ? '' : ' bad'}`, role: 'option', 'aria-selected': i === pick ? 'true' : 'false',
        onmousedown: () => { pick = i; draw(); }, ondblclick: () => { if (p.valid) $('modal').querySelector('footer .primary')?.click(); } },
      el('span', { class: 'pj-name' }, p.name, isOpen ? el('span', { class: 'pj-open' }, 'open') : null),
      el('span', { class: 'pj-what' }, what),
      el('span', { class: 'pj-when' }, whenText(p.modified)));
    }) : [el('div', { class: 'pj-empty' }, 'No projects yet. Save the one in front with File → Save (Ctrl+S) and it shows here.')]));
    list.querySelector('.pj-row.on')?.scrollIntoView({ block: 'nearest' });
    const openBtn = $('modal').querySelector('footer .primary');
    if (openBtn) openBtn.disabled = !(pick >= 0 && r.projects[pick].valid);
  };
  list.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pick = clamp(pick + (e.key === 'ArrowDown' ? 1 : -1), 0, r.projects.length - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); $('modal').querySelector('footer .primary')?.click(); }
  });
  const body = el('div', { class: 'pj' }, el('div', { class: 'pj-folder muted' }, WEB ? 'Your projects' : `Projects folder: ${r.folder}`), list);
  const done = showModal({ title: 'Open Project', iconName: 'openDoc', width: 600, body, buttons: [
    ...(WEB ? [] : [{ label: 'Show Folder', value: 'folder', left: true }]),
    { label: 'Cancel', value: undefined },
    { label: 'Open', value: 'open', primary: true, run: () => (pick >= 0 && r.projects[pick].valid ? undefined : false) },
  ] });
  draw();
  requestAnimationFrame(() => list.focus());
  const v = await done;
  if (v === 'folder') call('show_projects_folder');
  else if (v === 'open') await openProject(r.projects[pick].name);
}

// Ask for a file name (Save As, first Save, Rename). Shows the exact file name it will get as you type.
// Returns the checked name, or null if cancelled.
// own = the tab's own file (keeping its name is fine); rename: a name already taken can't be used (Save As may replace it).
async function askName({ title, iconName, okLabel, start, own = null, rename = false }) {
  const input = el('input', { type: 'text', class: 'pj-input', maxlength: 120, spellcheck: 'false', value: start });
  const line = el('div', { class: 'pj-will' });
  let checked = null, seq = 0;
  const check = async () => {
    const my = ++seq;
    const r = await call('check_project_name', input.value);
    if (my !== seq) return;
    const other = r.ok && r.exists && !sameName(r.exists, own) ? r.exists : null; // another file already has this name
    checked = r.ok && !(rename && other) ? { ...r, typed: input.value } : null;
    line.classList.toggle('warn', !r.ok || !!other);
    line.replaceChildren(...(!r.ok ? [r.error] : other ? [el('b', {}, other), rename ? ' already exists: pick another name.' : ' already exists: saving replaces it.'] : ['File name: ', el('b', {}, r.name)]));
    const ok = $('modal').querySelector('footer .primary');
    if (ok) ok.disabled = !checked;
  };
  input.addEventListener('input', check);
  input.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (checked?.typed !== input.value) await check(); // typed fast: check the name first
    $('modal').querySelector('footer .primary')?.click();
  });
  const done = showModal({ title, iconName, width: 440, body: el('div', { class: 'pj' },
    el('label', { class: 'ct-label' }, 'Name', input), line,
    el('div', { class: 'muted pj-where' }, WEB ? 'Saved with your projects in this app.' : `Saved in the Projects folder: ${config.projectsDir}`)), buttons: [
    { label: 'Cancel', value: undefined },
    { label: okLabel, value: 'ok', primary: true, run: () => (checked?.typed === input.value ? undefined : false) }, // only a name already checked
  ] });
  await check();
  requestAnimationFrame(() => { input.focus(); input.select(); });
  return (await done) === 'ok' ? checked : null;
}

const confirmBox = (title, text, okLabel, iconName = 'warning') => showModal({ title, iconName, width: 420, body: el('p', {}, text),
  buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, primary: true }] });

// Save a tab (the one in front by default). asNew = Save As. Returns true once it is saved.
async function saveDoc(d = curDoc(), { asNew = false } = {}) {
  let name = d.file, overwrite = true;
  if (!name || asNew) {
    for (;;) {
      const c = await askName({ title: asNew && d.file ? `Save “${d.file}” As` : 'Save Project', iconName: 'save', okLabel: 'Save',
        start: d.file ? fileStem(d.file) : keyName(), own: d.file });
      if (!c) return false;
      if (docs.some((o) => o !== d && sameName(o.file, c.name))) {
        await showModal({ title: 'Save Project', iconName: 'warning', width: 420, body: el('p', {}, `“${docs.find((o) => sameName(o.file, c.name)).file}” is open in another tab. Close it first, or pick another name.`) });
        continue;
      }
      if (c.exists && !sameName(c.exists, d.file) && !await confirmBox('Replace Project', `“${c.exists}” already exists in the Projects folder. Replace it with this project?`, 'Replace')) continue;
      name = c.name;
      break;
    }
  }
  const l = d === curDoc() ? captureLive() : d.live;
  const r = await call('write_project', name, projectData(l), overwrite);
  if (!r.ok) { await showModal({ title: 'Save Project', iconName: 'error', width: 420, body: el('p', {}, `Couldn’t save “${name}”: ${r.error}`) }); return false; }
  d.file = r.name;
  d.sig = r.sig;
  d.base = setupJson(l.state);
  renderDocTabs(); updateTitle(); refreshCommands(); saveSession();
  status(`Saved ${r.name} in the Projects folder`);
  return true;
}

// Rename = rename the file (a tab never saved is saved instead).
async function renameDoc(d = curDoc()) {
  if (!d.file) return saveDoc(d);
  for (;;) {
    const c = await askName({ title: `Rename “${d.file}”`, iconName: 'rename', okLabel: 'Rename', start: fileStem(d.file), own: d.file, rename: true });
    if (!c || c.name === d.file) return false;
    const r = await call('rename_project', d.file, c.name);
    if (r.ok) {
      const old = d.file;
      d.file = r.name;
      renderDocTabs(); updateTitle(); saveSession();
      status(`Renamed ${old} to ${r.name}`);
      return true;
    }
    if (r.missing) { // the file has gone: save the tab under the new name instead
      d.file = null;
      return saveDoc(d);
    }
    await showModal({ title: 'Rename Project', iconName: 'warning', width: 420, body: el('p', {}, r.error) });
  }
}

// ---- Sync (web version only; webapi.js does the work) ----
// Saved projects, saved chords, custom tunings and favourites go to a private GitHub repository of the user's and come
// back on their other devices. Open tabs, unsaved changes and display settings stay on each device.
let syncAsked = false; // the user asked for this sync (Sync Now, the dialog): say how it went even when nothing changed
let syncStateEl = null; // the Sync dialog's state line while it is open

function startSync(asked) {
  syncAsked = asked;
  if (asked) status('Syncing…');
  const p = webApi.syncNow();
  drawSyncState();
  return p;
}

// Called the moment a sync brings a newer library (before anything else runs, so the old one is never saved over it).
function applyPulledLibrary(out) {
  const lib = out.library;
  if (!lib) return;
  if (lib.favorites) prefs.favorites = [...new Set(lib.favorites.filter((id) => typeof id === 'string' && /^\d+:/.test(id)))];
  if (lib.customTunings) saveCustomTunings(lib.customTunings);
  if (lib.customChords) applyCustomChords(lib.customChords);
  fixTuning(); // the tuning in use may have been deleted on the other device
  afterStateChange();
}

// After each sync: open tabs of projects changed elsewhere take the new version (unless they have unsaved changes
// here: saving them replaces the other device's version), tabs of projects deleted or renamed elsewhere follow.
async function afterSync(res) {
  const asked = syncAsked;
  syncAsked = false;
  drawSyncState();
  if (!res.ok) {
    if (asked || res.code !== 'offline') status(`Sync: ${res.error}`);
    return;
  }
  const reloaded = [];
  for (const d of docs) {
    if (!d.file || !res.pulled.some((n) => sameName(n, d.file))) continue;
    const r = await call('read_project', d.file);
    if (!r.ok || r.sig === d.sig) continue;
    let live;
    try { live = liveFromProject(r.data); } catch { continue; }
    const clean = !isDirty(d);
    d.file = r.name;
    d.sig = r.sig;
    if (!clean) continue;
    d.base = setupJson(live.state);
    if (d === curDoc()) applyLive(live); else d.live = live;
    reloaded.push(d.file);
  }
  if (res.removed.length || res.renamed.length) await checkFiles(); // tabs follow renamed projects, deleted ones go untitled
  if (reloaded.length) { renderDocTabs(); updateTitle(); saveSession(); }
  const list = (names) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));
  const lib = res.library ? [res.library.customChords && 'saved chords', res.library.customTunings && 'custom tunings', res.library.favorites && 'favourites'].filter(Boolean) : [];
  const news = [
    res.pulled.length && `${list(res.pulled)} came from your other devices${reloaded.length ? ` (${reloaded.length > 1 ? 'tabs' : 'tab'} updated)` : ''}`,
    ...res.renamed.map(([from, to]) => `${from} was renamed ${to}`),
    res.removed.length && `${list(res.removed)} deleted there`,
    lib.length && `${lib.join(', ')} updated`,
  ].filter(Boolean);
  if (news.length) status(`Synced: ${news.join('; ')}`);
  else if (asked) status(res.pushed.length ? `Synced: sent ${list(res.pushed)}` : 'Synced: everything is up to date');
}

function drawSyncState() {
  if (!syncStateEl?.isConnected) return;
  const i = webApi.syncInfo();
  syncStateEl.classList.toggle('warn', !i.running && !!i.error);
  syncStateEl.textContent = i.running ? 'Syncing…' : i.error ? i.error : i.last ? `Last synced: ${whenText(i.last)}` : 'Not synced yet.';
}

async function syncDialog() {
  if (!WEB) return;
  const info = webApi.syncInfo();
  if (info.linked && !info.keyRefused) return syncStatusDialog();
  // Not set up yet, or GitHub turned the key down (expired, deleted): ask for a (new) key.
  const again = info.linked;
  const repo = el('input', { type: 'text', class: 'pj-input', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder: 'owner/chordakey-projects', value: again ? info.repo : info.suggest });
  const key = el('input', { type: 'password', class: 'pj-input', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder: 'github_pat_…' });
  const msg = el('div', { class: 'sync-msg' });
  let busy = false;
  const connect = async () => {
    if (busy) return;
    busy = true;
    msg.classList.remove('warn');
    msg.textContent = 'Checking with GitHub…';
    const r = await webApi.linkSync(repo.value, key.value);
    busy = false;
    if (!r.ok) { msg.classList.add('warn'); msg.textContent = r.error; return; }
    closeModal('linked');
  };
  for (const input of [repo, key]) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
  const done = showModal({ title: 'Sync Projects', iconName: 'sync', width: 500, body: el('div', { class: 'sync' },
    again ? el('p', { class: 'sync-state warn' }, 'GitHub didn’t accept the access key: it may have expired or been deleted. Make a new one (step 1) and paste it below.') : null,
    el('p', {}, 'Keep the same projects on your phone and your computer. ChordaKey keeps a copy of them in a ', el('b', {}, 'private'), ' repository on your GitHub account.'),
    el('ol', {},
      el('li', {}, el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'Make an access key on GitHub'),
        ' (a “fine-grained token”). Under ', el('b', {}, 'Repository access'), ' pick ', el('b', {}, 'Only select repositories'), ' and choose your projects repository. Under ',
        el('b', {}, 'Permissions'), ', set ', el('b', {}, 'Contents'), ' to ', el('b', {}, 'Read and write'), '. Pick the longest expiry offered.'),
      el('li', {}, 'Copy the key and paste it below. Do the same on each device (the same key, or one more made the same way).')),
    el('label', { class: 'ct-label' }, el('span', { class: 'sync-lbl' }, 'Repository'), repo),
    el('label', { class: 'ct-label' }, el('span', { class: 'sync-lbl' }, 'Access key'), key),
    msg,
    el('p', { class: 'muted sync-note' }, 'The key stays in this browser only, and can open that one repository and nothing else.')),
  buttons: [...(again ? [{ label: 'Stop Syncing', value: 'stop', left: true }] : []), { label: 'Cancel', value: undefined }, { label: 'Connect', value: 'connect', primary: true, run: () => { connect(); return false; } }] });
  requestAnimationFrame(() => (repo.value ? key : repo).focus());
  const v = await done;
  if (v === 'stop') { webApi.unlinkSync(); refreshCommands(); status('Sync is off on this device'); return; }
  if (v !== 'linked') return;
  startSync(true);
  syncStatusDialog();
}

async function syncStatusDialog() {
  const i = webApi.syncInfo();
  syncStateEl = el('div', { class: 'sync-state' });
  const v = await (async () => {
    const p = showModal({ title: 'Sync Projects', iconName: 'sync', width: 480, body: el('div', { class: 'sync' },
      el('p', {}, 'Sync is on. Your saved projects, saved chords, custom tunings and favourites go to ', el('b', {}, i.repo),
        ' on GitHub and come back on your other devices. ChordaKey syncs by itself whenever something changes.'),
      syncStateEl,
      el('p', { class: 'muted sync-note' }, `Open tabs, unsaved changes and display settings stay on each device: save a project${PHONE ? '' : ' (Ctrl+S)'} to send it.`)),
    buttons: [{ label: 'Stop Syncing…', value: 'stop', left: true }, { label: 'Close', value: undefined },
      { label: 'Sync Now', value: 'now', primary: true, run: () => { startSync(true); return false; } }] });
    drawSyncState();
    return p;
  })();
  syncStateEl = null;
  if (v !== 'stop') return;
  if (!await confirmBox('Stop Syncing', 'Stop syncing on this device? Your projects stay here and on GitHub. To sync again, you’ll paste the access key again.', 'Stop Syncing')) return;
  webApi.unlinkSync();
  refreshCommands();
  status('Sync is off on this device');
}

// Close a tab; asks first when it has unsaved changes. The last tab closing leaves a fresh "Untitled 1".
async function closeDoc(i = activeDoc) {
  const d = docs[i];
  if (!d) return;
  if (isDirty(d)) {
    if (i !== activeDoc) switchDoc(i);
    const v = await showModal({ title: 'Unsaved Changes', iconName: 'warning', width: 440,
      body: el('p', {}, d.file ? `Save the changes to “${d.file}” before closing it?` : `Save “${docName(d)}” as a project before closing it?`),
      buttons: [{ label: 'Don’t Save', value: 'drop', left: true }, { label: 'Cancel', value: undefined }, { label: 'Save', value: 'save', primary: true }] });
    if (!v) return;
    if (v === 'save' && !await saveDoc(d)) return;
  }
  const at = docs.indexOf(d);
  if (at < 0) return;
  const wasFront = at === activeDoc;
  if (wasFront) stopSound();
  docs.splice(at, 1);
  if (!docs.length) { // never no tab: a fresh one on the same instrument and tuning
    const s = { ...DEFAULT_STATE, instrument: state.instrument, tuning: state.tuning };
    docs.push({ uid: ++docUid, file: null, untitled: 1, base: setupJson(s), live: { state: s, view: 'scale' } });
  }
  if (wasFront) { activeDoc = Math.min(at, docs.length - 1); applyLive(curDoc().live); }
  else { if (at < activeDoc) activeDoc--; renderDocTabs(); saveSession(); }
  refreshCommands();
  status(`Closed ${docName(d)}`);
}
async function closeOtherDocs() {
  const keep = curDoc();
  for (const d of [...docs]) if (d !== keep && docs.includes(d)) { await closeDoc(docs.indexOf(d)); if (docs.includes(d)) break; } // stop at a Cancel
  if (curDoc() !== keep && docs.includes(keep)) switchDoc(docs.indexOf(keep));
}

// ---------- Fretboard, Chord Chart and Progressions (the bottom tabs) ----------
// Each bottom tab turns its part of the window on or off (user: toggles, all on by default); at least one stays on.
// Stacked: the fretboard, the chord chart (prefs.chartHeight), Progressions (prefs.progHeight).
const paneOpen = () => !!(prefs.chartOpen || prefs.progOpen);
const PANE_PREF = { board: 'boardOpen', chart: 'chartOpen', prog: 'progOpen' };
// Would turning this one off leave nothing shown?
function lastOneOn(tab) {
  const others = Object.keys(PANE_PREF).filter((t) => t !== tab && (t === 'board' ? prefs.boardOpen !== false : prefs[PANE_PREF[t]]));
  if (others.length) return false;
  status('One of Fretboard, Chord Chart and Progressions always stays open');
  return true;
}
function setChartOpen(open) {
  if (!open && lastOneOn('chart')) return;
  if (!open) closeFilterPop();
  setPrefs({ chartOpen: open });
  applyLayoutPrefs();
  renderChart();
  updateBoardMsg();
  refreshCommands();
}
function setProgOpen(open) {
  if (!open && lastOneOn('prog')) return;
  setPrefs({ progOpen: open });
  applyLayoutPrefs();
  renderProg();
  refreshCommands();
}
function setBoardOpen(open) {
  if (!open && lastOneOn('board')) return;
  if (!open) { stopSound(); hideLegend(); }
  setPrefs({ boardOpen: open });
  applyLayoutPrefs();
  if (open) drawBoard();
  refreshCommands();
}
// ---------- Progressions: the progression builder (the Progressions pane) ----------
// A row of blocks, one per chord, each one bar. Chords come from the chart (drag a chip in, double-click it, or A for
// the chord shown) or from Generate (progression.js: harmony rules, never a stored list). Click a block to see it on
// the neck; drag it to move it; × removes it; right-click: duplicate, lock, bass note. Play strums each chord for one
// bar at the tempo, the neck following along; Loop plays it round and round.
// state.prog = [{ off, type, deg?, kind?, bt?, bs?, lock? }] (part of the setup: undoable, saved in the project):
//   off/type: the chord's root in semitones above the key note, and its chord type. So the progression moves with the
//     key: it is stored as places in the key, never as chord names.
//   deg/kind: the chord was the key's own triad/7th on degree deg (0–6): it stays the key's triad/7th on that degree
//     when the scale changes (I–IV–V in C Major becomes i–iv–v in C Minor). Without a 7-note scale off/type are used.
//   bt: the bass is the chord's bt-th note (an inversion: C/E). bs: the bass is bs semitones above the root (C/D).
//   lock: Generate keeps it where it is.
const MAX_PROG = 64, MIN_BPM = 40, MAX_BPM = 240, BEATS = 4;
// Chord lengths (user, 2026-12-08; set in the Advanced row): an item's len = its beats (left out = one bar, 4 beats),
// ½ to 4 bars in half-bar steps. A block's width follows its length; with Advanced on, drag its right edge.
const LENS = [2, 4, 6, 8, 12, 16];
const ADV_ROW_H = 30; // the Advanced row's height: the pane grows by it when the row is shown
const itemBeats = (it) => it?.len || BEATS;
const withLen = (it, len) => { const { len: _, ...rest } = it; return len === BEATS ? rest : { ...rest, len }; };
const barsText = (beats) => { const b = beats / BEATS, w = Math.floor(b); return `${w || ''}${b > w ? '½' : ''} bar${b > 1 ? 's' : ''}`; };
// The beat each chord starts on, counted from the start of the song; the bar that is ("3", or "3½" halfway through).
function startBeats(list = state.prog) { let b = 0; return list.map((it) => { const s = b; b += itemBeats(it); return s; }); }
const songBeats = (list = state.prog) => list.reduce((n, it) => n + itemBeats(it), 0);
const barAt = (beat) => `${Math.floor(beat / BEATS) + 1}${beat % BEATS ? '½' : ''}`;
const barOf = (i) => barAt(startBeats()[i] ?? 0);
let progStarts = []; // startBeats() of the progression drawn last (the blocks' bar numbers)
const BLOCK_W = 92, BLOCK_GAP = 6, MIN_BLOCK_W = 58;
const blockW = (beats) => Math.max(MIN_BLOCK_W, Math.round((beats / BEATS) * (BLOCK_W + BLOCK_GAP) - BLOCK_GAP));
// Strum patterns (user, 2026-12-08): one per progression (state.strum: undoable, saved in the project). hits = the
// strokes of one bar of 4 beats, [beat, stroke]. Strokes: D = a down-strum, d = a softer one, u = an up-strum (the
// high strings), B = the bass note, B2 = the next string's note (alternating bass), c = the chord without its bass
// (short), L = one slow strum left ringing (one per chord), p = one note picked (low to high and back).
const STRUMS = [
  { id: '2down', label: '2 Down-Strums', short: '2 Down', desc: 'down on beats 1 and 3', hits: [[0, 'D'], [2, 'd']] },
  { id: '4down', label: 'Down on Every Beat', short: '4 Down', desc: 'down on beats 1, 2, 3 and 4', hits: [[0, 'D'], [1, 'd'], [2, 'd'], [3, 'd']] },
  { id: 'ddu', label: 'Down-Down-Up-Up-Down-Up', short: 'D-D-U-U-D-U', desc: 'down on 1, down on 2 and up, up, down on 4 and up', hits: [[0, 'D'], [1, 'd'], [1.5, 'u'], [2.5, 'u'], [3, 'd'], [3.5, 'u']] },
  { id: 'boom', label: 'Bass + Strum', short: 'Bass + Strum', desc: 'a bass note on 1 and 3, a short strum on 2 and 4', hits: [[0, 'B'], [1, 'c'], [2, 'B2'], [3, 'c']] },
  { id: 'long', label: 'One Long Strum', short: 'Long Strum', desc: 'one slow strum per chord, left ringing', hits: [] },
  { id: 'pick', label: 'Picked, Note by Note', short: 'Picked', desc: 'one note at a time, two to a beat, low to high and back', hits: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b) => [b, 'p']) },
];
const strumOf = (id = state.strum) => STRUMS.find((p) => p.id === id) || STRUMS[0];
// Play just one section (Advanced row, or a section tab's menu): progScope = its index, null = the whole song. Only
// while Advanced is on (hidden, it would be a trap); not saved.
let progScope = null;
const scopeSec = () => (prefs.progAdv && progScope != null && multiSec() && progScope < state.secs.length ? progScope : null);
function playRange() {
  const s = scopeSec();
  if (s == null) return [0, state.prog.length];
  const lo = secStart(s);
  return [lo, lo + secCount(s)];
}
// Sections (user, 2026-12-07): the progression is split into named parts (Verse, Chorus…), one row each, with the
// name on a tab at the row's left. state.secs = the names in order; an item's sec = the index of its section (left
// out for the first). state.prog is always kept grouped by section, in section order, so bar numbers, playing and the
// picked blocks still count along one list. The active section (progSec: the last one clicked) is where A and the +
// box add a chord and what Generate fills.
const MAX_SECS = 16, MAX_SEC_NAME = 30;
const SEC_NAMES = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Solo', 'Outro'];
let progSec = 0;
const secOf = (it) => it.sec || 0;
const withSec = (it, sec) => { const { sec: _, ...rest } = it; return sec ? { ...rest, sec } : rest; };
const bySec = (list) => list.map((it, i) => [it, i]).sort((a, b) => secOf(a[0]) - secOf(b[0]) || a[1] - b[1]).map((x) => x[0]);
const secStart = (sec, list = state.prog) => list.filter((it) => secOf(it) < sec).length;
const secCount = (sec, list = state.prog) => list.filter((it) => secOf(it) === sec).length;
const curSec = () => clamp(progSec, 0, state.secs.length - 1);
const multiSec = () => state.secs.length > 1;
const secLabel = (sec) => `“${state.secs[sec]}”`;
// The progression as text, for people (a project file's names): "Verse: C G Am F | Chorus: F G C C" with sections.
function progText(s) {
  const k = buildKey(s.root, s.scale), secs = s.secs || DEFAULT_SECS;
  const names = (list) => list.map((it) => resolveItem(it, k)?.shown.name || '?').join(' ');
  if (secs.length < 2) return names(s.prog);
  return secs.map((n, i) => `${n}: ${names(s.prog.filter((it) => secOf(it) === i)) || '–'}`).join(' | ');
}
let progSel = null;    // the block the neck shows (clicked, or playing): marked when the neck still shows its chord
let progFocus = false; // the last click was in the Progressions pane: Space plays the progression, Delete removes a block
// Blocks picked together (user, 2026-12-06): Ctrl or Shift + drag draws a selection box, Ctrl/Shift + click adds or
// takes out one block, Ctrl+A picks all. Delete removes them, the right-click menu acts on all of them, Esc lets go.
// Indices into state.prog; any change of the progression lets go of them, except the ones that keep the order.
let progPick = new Set();
let pickKeep = false;

const keyColumns = (k) => (k === key() ? chordColumns(true) : keyChords(k, { all: true }));
// An item → { base (the chart's chord), bassPc (null = root), shown (with its bass: C/E) }, in key k; null if gone.
function resolveItem(it, k = key()) {
  const cols = keyColumns(k);
  let base = null;
  if (it.deg != null && it.kind && k.notes.length === 7) {
    base = cols.find((c) => c.note?.place === it.deg + 1)?.chords.find((c) => c.diatonic === it.kind) || null;
  }
  if (!base) {
    const id = `${(k.rootPc + it.off) % 12}:${it.type}`;
    base = cols.flatMap((c) => c.chords).find((c) => c.id === id) || null;
  }
  if (!base) return null;
  const root = base.notes[0].pc;
  let bassPc = it.bt != null && base.notes[it.bt] ? base.notes[it.bt].pc : it.bs != null ? (root + it.bs) % 12 : null;
  if (bassPc === root || (bassPc != null && !bassOptions(base, k).some((o) => o.pc === bassPc))) bassPc = null;
  return { base, bassPc, shown: slashChord(base, bassPc, k) };
}
// The bass part of an item: an inversion keeps the chord's note (bt), any other note its distance from the root (bs).
function bassFields(c, bassPc) {
  const root = c.notes[0].pc;
  if (bassPc == null || bassPc === root) return {};
  const i = c.notes.findIndex((n) => n.pc === bassPc);
  return i > 0 ? { bt: i } : { bs: (bassPc - root + 12) % 12 };
}
function itemFrom(c, bassPc = null, frets = null) {
  const it = { off: (c.notes[0].pc - key().rootPc + 12) % 12, type: c.type.id };
  if (c.diatonic && c.place) { it.deg = c.place - 1; it.kind = c.diatonic; }
  return { ...it, ...bassFields(c, bassPc), ...fretFields(frets, slashChord(c, bassPc, key())) };
}
const progHas = (id) => state.prog.some((it) => resolveItem(it)?.base.id === id);
// The chord A adds: the one shown on the neck (or found by Find Chord), exactly as the neck shows it: with its bass
// (Bm7/A), and with its fingering when that isn't the chord's usual shape (made in Find Chord, or picked with ← →).
// frets: one per string counted from the nut (-1 = muted), or null = the usual shape.
function progCandidate() {
  if (finder) {
    if (!found) return null;
    const c = findChord(found.id), list = c ? shapesOf(slashChord(c, found.bass, key())) : [];
    const usual = list.length ? absFrets(list[defIdx(list)]).join() : null;
    return { id: found.id, bass: found.bass, frets: found.frets.join() === usual ? null : found.frets.slice() };
  }
  const c = shownChord();
  if (!c) return null;
  const info = shapeInfo(c);
  return { id: selectedChord, bass: selectedBass, frets: info?.shape && info.idx !== defIdx(info.list) ? absFrets(info.shape) : null };
}
// What a chart chip adds to the progression: the chord the neck shows when it is that chip (bass and fingering kept),
// else the chip's own chord.
function chipTake(id, bass) {
  const c = progCandidate();
  return c && c.id === id ? { ...c, shown: true } : { id, bass, frets: null };
}
let chipPress = null; // the chip pressed last, with what it would add and what the neck showed then
// What the neck shows (the chord, its bass and shape), to put back.
const neckSnap = () => ({ view, chord: selectedChord, bass: selectedBass, found, userShape, blockShape, shapeIdx, shapeFor, progSel });
function restoreNeck(s) {
  ({ view, chord: selectedChord, bass: selectedBass, found, userShape, blockShape, shapeIdx, shapeFor, progSel } = s);
  drawBoard(); renderChart(); renderInfo(); refreshCommands();
}
// A block's own fingering (item.fr), as frets from the nut for the setup in use; null = it plays its usual shape.
// It holds while the instrument, tuning and capo are the ones it was made on (item.fs) and the block is still the
// chord it was made for (item.fc, e.g. '11:m7/9' = Bm7/A). When the key moves the block (C → D) the fingering
// moves with it, up or down the neck, if it can still be played there.
function itemFrets(it, r = resolveItem(it)) {
  if (!it?.fr || !r || it.fs !== setupKey() || it.fr.length !== tun().strings.length) return null;
  const m = /^(\d+):(.+?)(?:\/(\d+))?$/.exec(it.fc || '');
  if (!m) return null;
  const d = (r.base.notes[0].pc - +m[1] + 12) % 12;
  if (`${(+m[1] + d) % 12}:${m[2]}${m[3] != null ? `/${(+m[3] + d) % 12}` : ''}` !== r.shown.id) return null;
  if (!d) return it.fr;
  for (const s of [d, d - 12].sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const fr = it.fr.map((f) => (f < 0 ? -1 : f + s));
    if (fr.some((f, i) => f >= 0 && (f < openFret(i) || f > neckFrets()))) continue;
    if (assignFingers(fr.map((f, i) => (f < 0 ? -1 : f - openFret(i))))) return fr;
  }
  return null;
}
// The fingering fields of an item: kept with the setup and the chord they belong to.
const fretFields = (frets, shown) => (frets ? { fr: frets.slice(), fs: setupKey(), fc: shown.id } : {});
const noFrets = (it) => { const { fr, fs, fc, ...rest } = it; return rest; };
// The block the neck shows (clicked, or playing), when the neck still shows its chord; else null.
function shownBlock() {
  if (progSel == null || view !== 'chord' || !selectedChord) return null;
  const r = state.prog[progSel] && resolveItem(state.prog[progSel]);
  return r && r.base.id === selectedChord && (r.bassPc ?? null) === (selectedBass ?? null) ? progSel : null;
}
// Gives block i a fingering (null = its usual shape). One undo step; false when nothing changed.
function setBlockFrets(i, frets) {
  const it = state.prog[i], r = it && resolveItem(it);
  if (!r) return false;
  const now = itemFrets(it, r);
  if ((now ? now.join() : '') === (frets ? frets.join() : '')) return false;
  pickKeep = true;
  setProg(state.prog.map((x, j) => (j === i ? { ...noFrets(x), ...fretFields(frets, r.shown) } : x)),
    frets ? `Bar ${barOf(i)} plays ${cName(r.shown)} with its own shape` : `Bar ${barOf(i)} plays ${cName(r.shown)} with its usual shape`);
  return true;
}
function setProg(list, what, secs = null) { setState(secs ? { prog: bySec(list), secs } : { prog: bySec(list) }, what); }
function afterProgChange() {
  if (!pickKeep) progPick = new Set();
  pickKeep = false;
  renderProg();
  renderDocTabs(); // the unsaved dot
  refreshCommands();
  saveSession();
}

// The block's numeral: the chart's own (I, ii7, ♭VII…), else worked out from the root's place in the key.
const NUM_SUFFIX = { maj: '', min: '', dim: '°', aug: '+', m7b5: 'ø7', dim7: '°7', m7: '7', m6: '6', m9: '9', madd9: 'add9', mMaj7: '(maj7)' };
function progNumeral(c, k = key()) {
  if (c.roman) return c.roman;
  if (c.borrowed && !c.fits) return c.broman;
  // By half steps above the key note, the usual way (♭II, ♭III, ♭V, ♭VI, ♭VII), not by the root's spelling: in a sharp
  // key a root outside it is spelled with a sharp (A♯ in A Dorian), which read "♯I" instead of "♭II".
  let [acc, r] = NUM_BY_SEMIS[(c.notes[0].pc - k.rootPc + 12) % 12];
  if (c.type.iv.includes('b3') && !c.type.iv.includes('3')) r = r.toLowerCase();
  return acc + r + (c.type.id in NUM_SUFFIX ? NUM_SUFFIX[c.type.id] : c.type.sym);
}
const NUM_BY_SEMIS = [['', 'I'], ['♭', 'II'], ['', 'II'], ['♭', 'III'], ['', 'III'], ['', 'IV'], ['♭', 'V'], ['', 'V'], ['♭', 'VI'], ['', 'VI'], ['♭', 'VII'], ['', 'VII']];
const progName = (it) => { const r = resolveItem(it); return r ? cName(r.shown) : '?'; };

// ---- Changing the progression (each change is one undo step) ----
// at = the place in the whole list (null: the end of the section); sec = the section it goes in.
// frets: the fingering it keeps (from the nut, -1 = muted), or null = its usual shape.
function addToProg(id, bass = null, at = null, sec = curSec(), frets = null) {
  const c = findChord(id);
  if (!c) return;
  if (state.prog.length >= MAX_PROG) { status(`A progression holds up to ${MAX_PROG} chords`); return; }
  sec = clamp(sec, 0, state.secs.length - 1);
  const lo = secStart(sec), hi = lo + secCount(sec);
  at = at == null ? hi : clamp(at, lo, hi);
  const list = [...state.prog];
  list.splice(at, 0, withSec(itemFrom(c, bass, frets), sec));
  if (progSel != null && progSel >= at) progSel++;
  progSec = sec;
  if (!prefs.progOpen) setProgOpen(true);
  setProg(list, `Progression: added ${cName(slashChord(c, bass, key()))}${frets ? ` with your shape (${fretsText(frets)})` : ''} (chord ${at + 1} of ${list.length}${multiSec() ? `, in ${secLabel(sec)}` : ''})`);
  document.querySelectorAll('#prog .pg-block')[at]?.classList.add('added');
}
function removeProg(i) {
  if (!state.prog[i]) return;
  const name = progName(state.prog[i]);
  if (progSel === i) progSel = null; else if (progSel > i) progSel--;
  setProg(state.prog.filter((_, j) => j !== i), `Progression: took out ${name} (bar ${barOf(i)})`);
}
function dupProg(i) {
  if (!state.prog[i] || state.prog.length >= MAX_PROG) return;
  const list = [...state.prog];
  list.splice(i + 1, 0, { ...state.prog[i] });
  if (progSel != null && progSel > i) progSel++;
  setProg(list, `Progression: ${progName(state.prog[i])} twice`);
  document.querySelectorAll('#prog .pg-block')[i + 1]?.classList.add('added');
}
function toggleLock(i) {
  const it = state.prog[i];
  if (!it) return;
  const { lock, ...rest } = it;
  setProg(state.prog.map((x, j) => (j === i ? (lock ? rest : { ...rest, lock: true }) : x)),
    lock ? `Unlocked ${progName(it)}: Generate may change it` : `Locked ${progName(it)}: Generate keeps it in bar ${barOf(i)}`);
}
function setProgBass(i, bassPc) {
  const it = state.prog[i], r = it && resolveItem(it);
  if (!r) return;
  const { bt, bs, ...rest } = noFrets(it); // another bass note is another chord: its usual shape
  setProg(state.prog.map((x, j) => (j === i ? { ...rest, ...bassFields(r.base, bassPc) } : x)), `Progression: ${cName(slashChord(r.base, bassPc, key()))} in bar ${barOf(i)}`);
  if (progSel === i) showProgItem(i, { quiet: true });
}
// ---- Several blocks at once ----
const pickedList = () => [...progPick].filter((i) => state.prog[i]).sort((a, b) => a - b);
function setPick(set, { quiet = true } = {}) {
  progPick = set;
  markProgBlocks();
  if (!quiet) status(set.size ? `${set.size} chord${set.size > 1 ? 's' : ''} selected: Delete removes them, right-click for more, Esc lets go` : 'Nothing selected');
}
function pickAll() { setPick(new Set(state.prog.map((_, i) => i)), { quiet: false }); }
function removePicked() {
  const ids = pickedList();
  if (!ids.length) return;
  const gone = new Set(ids);
  if (progSel != null) progSel = gone.has(progSel) ? null : progSel - ids.filter((i) => i < progSel).length;
  setProg(state.prog.filter((_, j) => !gone.has(j)), `Progression: took out ${ids.length} chord${ids.length > 1 ? 's' : ''}`);
}
// Copies of the picked chords, in their order, go right after the last one; the copies are then the ones picked.
function dupPicked() {
  const ids = pickedList();
  if (!ids.length) return;
  if (state.prog.length + ids.length > MAX_PROG) { status(`A progression holds up to ${MAX_PROG} chords`); return; }
  const at = ids[ids.length - 1] + 1, list = [...state.prog];
  const sec = secOf(state.prog[ids[ids.length - 1]]); // the copies go in the last one's section
  list.splice(at, 0, ...ids.map((i) => withSec(state.prog[i], sec)));
  if (progSel != null && progSel >= at) progSel += ids.length;
  pickKeep = true;
  setProg(list, `Progression: ${ids.length} chords copied after chord ${at}`);
  setPick(new Set(ids.map((_, j) => at + j)));
  document.querySelectorAll('#prog .pg-block').forEach((b, j) => { if (j >= at && j < at + ids.length) b.classList.add('added'); });
}
function lockPicked(lock) {
  const ids = new Set(pickedList());
  if (!ids.size) return;
  pickKeep = true;
  setProg(state.prog.map((x, j) => { if (!ids.has(j)) return x; const { lock: _, ...rest } = x; return lock ? { ...rest, lock: true } : rest; }),
    lock ? `Locked ${ids.size} chords: Generate keeps them` : `Unlocked ${ids.size} chords: Generate may change them`);
}
// Ctrl or Shift + press in the row: a drag draws a selection box (adding to what is picked), a click on a block adds
// it or takes it out.
function startMarquee(e, strip) { // strip: the box the selection stays in (all the rows)
  e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY, base = new Set(progPick), onBlock = e.target.closest('.pg-block');
  let box = null;
  const move = (ev) => {
    if (!box) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      box = el('div', { class: 'pg-marquee' });
      document.body.append(box);
      hideTooltip();
    }
    const sr = strip.getBoundingClientRect();
    const l = clamp(Math.min(x0, ev.clientX), sr.left, sr.right), r = clamp(Math.max(x0, ev.clientX), sr.left, sr.right);
    const t = clamp(Math.min(y0, ev.clientY), sr.top, sr.bottom), b = clamp(Math.max(y0, ev.clientY), sr.top, sr.bottom);
    Object.assign(box.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px` });
    const hit = new Set(base);
    strip.querySelectorAll('.pg-block').forEach((blk) => {
      const q = blk.getBoundingClientRect();
      if (q.left < r && q.right > l && q.top < b && q.bottom > t) hit.add(+blk.dataset.i);
    });
    setPick(hit);
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (box) box.remove();
    else if (onBlock) {
      const i = +onBlock.dataset.i, next = new Set(progPick);
      if (next.has(i)) next.delete(i); else next.add(i);
      progPick = next;
    } else return;
    setPick(progPick, { quiet: false });
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

// ---- Sections ----
// The active section: marked on its tab; A, the + box and Generate act on it.
function setActiveSec(sec, { quiet = true } = {}) {
  sec = clamp(sec, 0, state.secs.length - 1);
  const changed = sec !== progSec;
  progSec = sec;
  document.querySelectorAll('#prog .pg-sec').forEach((r) => r.classList.toggle('on', multiSec() && +r.dataset.sec === sec));
  if (!quiet && changed && multiSec()) status(`Section ${secLabel(sec)}: A adds the chord shown here, Generate fills it. Double-click its tab or press F2 to rename it`);
}
function addSection(at = state.secs.length) {
  if (state.secs.length >= MAX_SECS) { status(`A progression has up to ${MAX_SECS} sections`); return; }
  let n = state.secs.length + 1;
  while (state.secs.includes(`Section ${n}`)) n++;
  const names = [...state.secs];
  names.splice(at, 0, `Section ${n}`);
  const list = state.prog.map((it) => (secOf(it) >= at ? withSec(it, secOf(it) + 1) : it));
  progSel = null;
  progSec = at;
  if (progScope != null && progScope >= at) progScope++;
  setProg(list, `New section: “${names[at]}”. Drag chords into it, or Generate. Double-click its tab or press F2 to rename it`, names);
  requestAnimationFrame(() => { // show the new row
    const row = document.querySelector(`#prog .pg-sec[data-sec="${at}"]`), wrap = row?.parentNode;
    if (row && row.offsetTop + row.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = row.offsetTop + row.offsetHeight - wrap.clientHeight + 30;
    row?.classList.add('added');
  });
}
async function deleteSection(sec) {
  if (state.secs.length < 2) return;
  const gone = state.prog.filter((it) => secOf(it) === sec);
  if (gone.length) {
    const ok = await showModal({ title: 'Delete the Section?', iconName: 'cancel', width: 400,
      body: el('div', {},
        el('p', { style: 'margin:0 0 8px' }, `Delete ${secLabel(sec)} and its ${gone.length === 1 ? 'chord' : `${gone.length} chords`}?`),
        el('p', { style: 'margin:0 0 8px; font-weight:600' }, gone.map(progName).join(' – ')),
        el('p', { style: 'margin:0; color:var(--muted)' }, 'Ctrl+Z brings it back.')),
      buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, primary: true }] });
    if (!ok || !state.secs[sec]) return;
  }
  stopProgPlay();
  const name = state.secs[sec];
  const list = state.prog.filter((it) => secOf(it) !== sec).map((it) => (secOf(it) > sec ? withSec(it, secOf(it) - 1) : it));
  progSel = null;
  if (progSec >= sec && progSec > 0) progSec--;
  if (progScope === sec) progScope = null; else if (progScope > sec) progScope--;
  setProg(list, `Deleted the section “${name}”${gone.length ? ' (Ctrl+Z brings it back)' : ''}`, state.secs.filter((_, j) => j !== sec));
}
function moveSection(sec, dir) {
  const to = sec + dir;
  if (to < 0 || to >= state.secs.length) return;
  const swap = (x) => (x === sec ? to : x === to ? sec : x);
  const names = state.secs.map((_, j) => state.secs[swap(j)]);
  progSel = null;
  progSec = to;
  if (progScope != null) progScope = swap(progScope);
  setProg(state.prog.map((it) => withSec(it, swap(secOf(it)))), `Moved ${secLabel(sec)} ${dir < 0 ? 'up' : 'down'}`, names);
}
function dupSection(sec) {
  const items = state.prog.filter((it) => secOf(it) === sec);
  if (state.secs.length >= MAX_SECS) { status(`A progression has up to ${MAX_SECS} sections`); return; }
  if (state.prog.length + items.length > MAX_PROG) { status(`A progression holds up to ${MAX_PROG} chords`); return; }
  const names = [...state.secs];
  names.splice(sec + 1, 0, state.secs[sec]);
  const list = [...state.prog.map((it) => (secOf(it) > sec ? withSec(it, secOf(it) + 1) : it)), ...items.map((it) => withSec(it, sec + 1))];
  progSel = null;
  progSec = sec + 1;
  if (progScope != null && progScope > sec) progScope++;
  setProg(list, `${secLabel(sec)} twice: the copy comes right after it`, names);
}
// Move chords (indices) to the end of another section.
function moveToSection(ids, sec) {
  const set = new Set(ids);
  if (!set.size) return;
  const moved = state.prog.filter((_, j) => set.has(j)).map((it) => withSec(it, sec));
  progSel = null;
  progSec = sec;
  setProg([...state.prog.filter((_, j) => !set.has(j)), ...moved],
    `Moved ${moved.length === 1 ? progName(moved[0]) : `${moved.length} chords`} to ${secLabel(sec)}`);
}
// Rename: a name box, with the usual section names to pick from.
async function renameSection(sec) {
  if (!state.secs[sec]) return;
  const input = el('input', { type: 'text', class: 'pj-input', maxlength: MAX_SEC_NAME, spellcheck: 'false', value: state.secs[sec] });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $('modal').querySelector('footer .primary')?.click();
  });
  const picks = el('div', { class: 'sec-picks' }, SEC_NAMES.map((n) => el('button', { class: 'sec-pick',
    onclick: () => { input.value = n; input.focus(); input.select(); }, ondblclick: () => $('modal').querySelector('footer .primary')?.click() }, n)));
  const done = showModal({ title: 'Rename Section', iconName: 'rename', width: 400, body: el('div', { class: 'pj' },
    el('label', { class: 'ct-label' }, 'Name', input),
    el('div', { class: 'muted sec-picks-lbl' }, 'Or pick one:'), picks),
  buttons: [{ label: 'Cancel', value: undefined }, { label: 'Rename', value: 'ok', primary: true }] });
  requestAnimationFrame(() => { input.focus(); input.select(); });
  if (await done !== 'ok') return;
  const name = input.value.trim().slice(0, MAX_SEC_NAME);
  if (!name || name === state.secs[sec]) return;
  setProg(state.prog, `Renamed ${secLabel(sec)} to “${name}”`, state.secs.map((x, j) => (j === sec ? name : x)));
}
function secMenu(sec, tab, e) {
  setActiveSec(sec);
  const n = state.secs.length;
  openMenu(tab, [
    { heading: state.secs[sec] },
    { label: 'Rename…', icon: 'rename', right: 'F2', run: () => renameSection(sec) },
    { label: 'Generate Chords Here', icon: 'die', right: 'G', run: () => { setActiveSec(sec); generateProg(); } },
    ...(prefs.progAdv && n > 1 ? [{ label: 'Play Only This Section', icon: 'play', checked: scopeSec() === sec, run: () => setScope(scopeSec() === sec ? null : sec) }] : []),
    { label: 'Duplicate Section', icon: 'copy', disabled: n >= MAX_SECS, run: () => dupSection(sec) },
    '-',
    { label: 'Move Up', disabled: sec === 0, run: () => moveSection(sec, -1) },
    { label: 'Move Down', disabled: sec === n - 1, run: () => moveSection(sec, 1) },
    '-',
    { label: 'New Section Below', icon: 'plus', disabled: n >= MAX_SECS, run: () => addSection(sec + 1) },
    { label: 'Delete Section', icon: 'cancel', disabled: n < 2, run: () => deleteSection(sec) },
  ], { x: e.clientX, y: e.clientY });
}
// Menu items that move chords to another section (none with one section).
function moveToItems(ids) {
  if (!multiSec()) return [];
  const from = new Set(ids.map((i) => secOf(state.prog[i])));
  return ['-', { heading: 'Move to section' },
    ...state.secs.map((name, j) => ({ label: name, disabled: from.size === 1 && from.has(j), run: () => moveToSection(ids, j) }))];
}

// Show a block's chord on the neck (the Chord view, with its bass and its usual shape).
function showProgItem(i, { quiet = false } = {}) {
  const r = state.prog[i] && resolveItem(state.prog[i]);
  if (!r) { if (!quiet) status('This chord no longer exists (a saved chord that was deleted?)'); return; }
  selectChord(r.base.id, { quiet: true, bass: r.bassPc });
  progSel = i;
  // The block's own shape (its fingering, else the chord's usual one), the one it plays.
  const c = shownChord(), frets = itemFrets(state.prog[i], r), k = shapeKey(c);
  blockShape = frets ? { key: k, shape: fingeringShape(frets) } : null;
  const list = shapesOf(c);
  const idx = frets ? list.findIndex((sh) => absFrets(sh).join() === frets.join()) : defIdx(list);
  if (list.length && (shapeFor !== k || shapeIdx !== idx)) { shapeFor = k; shapeIdx = Math.max(0, idx); revealShape = true; }
  drawBoard(); renderInfo(); refreshCommands();
  if (quiet) return;
  const sh = prefs.shapeView ? shapeInfo()?.shape : null;
  status(`Bar ${barOf(i)}${multiSec() ? ` (${state.secs[secOf(state.prog[i])]})` : ''}: ${cName(r.shown)} = ${chordNotes(r.shown)} (${chordPlace(r.base)})${sh ? `: ${sh.label} (${shapeFrets(sh)})` : ''}`);
}

// ---- Generate ----
// Which harmony rules a scale gets: a classic pull home (major, minor), or free root moves (modes and the rest).
const progStyle = (k = key()) => (['major', 'ionian'].includes(k.scale.id) ? 'major'
  : ['minor', 'aeolian', 'harmonic', 'melodic'].includes(k.scale.id) ? 'minor' : 'free');
// The chord that gives a mode its colour (scale degree, 0 = the key note): Dorian's IV, Mixolydian's ♭VII…
const CHAR_DEG = { dorian: 3, phrygian: 1, lydian: 1, mixolydian: 6, locrian: 4, lyddom: 1, phrygdom: 1, hungarian: 3, dblharm: 1 };
// The chords Generate may use, one node per root (its triad and 7th forms): the key's own triads in 7-note scales,
// else the plainest chord that fits on each scale note; plus the borrowed triads when Include Borrowed is on.
function progNodes(k, style) {
  const cols = chordColumns(false, prefs.borrowed);
  const rel = (pc) => (pc - k.rootPc + 12) % 12;
  const nodes = [];
  for (const col of cols) {
    if (!col.note) continue;
    let triad, seventh;
    if (k.notes.length === 7) {
      triad = col.chords.find((c) => c.diatonic === 'triad');
      seventh = col.chords.find((c) => c.diatonic === 'seventh');
    } else {
      const fit = (ids) => ids.map((id) => col.chords.find((c) => c.fits && c.type.id === id)).find(Boolean);
      triad = fit(['maj', 'min', 'sus4', 'sus2', '5', 'dim', 'aug']);
      seventh = fit(['7', 'm7', 'maj7', '7sus4', 'm7b5', '6', 'm6']);
    }
    if (!triad) continue;
    const t = triad.type.id, deg = k.notes.length === 7 ? col.note.place - 1 : null;
    const char = deg != null && CHAR_DEG[k.scale.id] === deg;
    const plain = t === 'maj' || t === 'min' ? 1 : t === 'dim' ? (style === 'free' ? 0.35 : 1) : t === 'aug' ? 0.25 : 0.6;
    nodes.push({ pc: rel(col.pc), deg, borrowed: false, dim: t === 'dim', weight: plain * (char && style === 'free' ? 1.8 : 1), char, triad, seventh });
  }
  if (prefs.borrowed) {
    for (const col of cols) {
      const triad = col.chords.find((c) => !c.fits && c.borrowed && c.bkind === 'triad');
      if (!triad) continue;
      const seventh = col.chords.find((c) => !c.fits && c.borrowed && c.bkind === 'seventh');
      nodes.push({ pc: rel(col.pc), deg: null, borrowed: true, dim: triad.type.id === 'dim', weight: triad.type.id === 'dim' ? 0.3 : 1, triad, seventh });
    }
  }
  return nodes;
}
// The node a chord already in the progression stands for (to build round locked chords, and to avoid a repeat).
function nodeOf(c, nodes) {
  const pc = (c.notes[0].pc - key().rootPc + 12) % 12, borrowed = !c.fits && !!c.borrowed;
  return nodes.find((n) => n.pc === pc && n.borrowed === borrowed)
    || { pc, deg: c.diatonic && c.place ? c.place - 1 : null, borrowed, dim: c.type.id === 'dim', weight: 1 };
}
// Fills the active section (the whole progression when there is only one).
function generateProg() {
  const sec = curSec(), lo = secStart(sec);
  const k = key(), style = progStyle(k), nodes = progNodes(k, style), cur = state.prog.filter((it) => secOf(it) === sec);
  const lockedAt = cur.map((it, i) => (it.lock ? i : -1)).filter((i) => i >= 0);
  const length = Math.max(prefs.progLen === 8 ? 8 : 4, lockedAt.length ? Math.max(...lockedAt) + 1 : 0);
  const locked = new Map();
  for (const i of lockedAt) { const r = resolveItem(cur[i]); if (r) locked.set(i, nodeOf(r.base, nodes)); }
  const avoid = cur.length ? seqKey(cur.map((it) => { const r = resolveItem(it); return r ? nodeOf(r.base, nodes) : { pc: -1 }; })) : null;
  const seq = generateProgression({ nodes, length, locked, style, avoid });
  if (!seq) { status(`Too few chords fit ${shownKeyName()} to make up a progression`); return; }
  // With 7ths: most chords as 7ths, and always the V7 (the dominant) in major and minor keys.
  const form = (n) => (prefs.prog7ths && n.seventh && ((style !== 'free' && n.deg === 4) || Math.random() < 0.75) ? n.seventh : n.triad);
  const list = seq.map((n, i) => (locked.has(i) && cur[i] ? cur[i] : withSec(itemFrom(form(n)), sec)));
  if (state.prog.length - cur.length + list.length > MAX_PROG) { status(`A progression holds up to ${MAX_PROG} chords`); return; }
  // Chords outside the key that Generate threw away (not locked): say so, they may have been put there on purpose.
  const lost = cur.filter((it) => !it.lock && outsideKey(it)).length;
  progSel = null;
  setProg([...state.prog.slice(0, lo), ...list, ...state.prog.slice(lo + cur.length)],
    `Generated${multiSec() ? ` ${secLabel(sec)}` : ''}: ${list.map(progName).join(' – ')}${lockedAt.length ? ` (${lockedAt.length} locked)` : ''}`
    + (lost ? `. Replaced ${lost} chord${lost > 1 ? 's' : ''} outside ${keyName()} (Ctrl+Z brings ${lost > 1 ? 'them' : 'it'} back; Find Key fits the key to your chords)` : ''));
  document.querySelector('#prog .pg-gen-main .ico')?.classList.add('rolling');
}

// Clear asks first (user, 2026-12-06), naming the chords; Undo still brings them back.
async function clearProgAsk() {
  const n = state.prog.length;
  if (!n) return;
  const locked = state.prog.filter((it) => it.lock).length;
  const ok = await showModal({ title: 'Clear the Progression?', iconName: 'cancel', width: 400,
    body: el('div', {},
      el('p', { style: 'margin:0 0 8px' }, `Take ${n === 1 ? 'the chord' : `all ${n} chords`} out of the progression?`),
      el('p', { style: 'margin:0 0 8px; font-weight:600' }, state.prog.map(progName).join(' – ')),
      el('p', { style: 'margin:0; color:var(--muted)' }, `${locked ? `Locked chords go too. ` : ''}${multiSec() ? 'The sections stay, empty. ' : ''}Ctrl+Z brings them back.`)),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Clear', value: true, primary: true }] });
  if (!ok || !state.prog.length) return;
  stopProgPlay();
  setProg([], 'Progression cleared (Ctrl+Z brings it back)');
}

// ---- Find the key (user, 2026-12-06) ----
// The keys whose notes hold the progression's chords (detectKeys in theory.js), in a dialog that says which key it
// changes from and to. Changing keeps every chord as it sounds: items are stored as places in the key, so they are
// worked out again for the new key (a plain change of key moves the progression with it instead).
const outsideKey = (it) => { const r = resolveItem(it); return !!r && !r.base.fits; };
const progOutside = () => state.prog.filter(outsideKey).length;
function reanchorProg(list, from, to) {
  const cols = keyChords(to, { all: true }).flatMap((c) => c.chords);
  return list.map((it) => {
    const r = resolveItem(it, from);
    const c = r && cols.find((x) => x.id === r.base.id);
    if (!c) return it;
    const n = { off: (c.notes[0].pc - to.rootPc + 12) % 12, type: c.type.id };
    if (c.diatonic && c.place) { n.deg = c.place - 1; n.kind = c.diatonic; }
    const fr = it.fr ? { fr: it.fr, fs: it.fs, fc: it.fc } : {}; // the chord sounds the same: its fingering stays
    return withSec({ ...n, ...bassFields(c, r.bassPc), ...(it.lock ? { lock: true } : {}), ...(it.len ? { len: it.len } : {}), ...fr }, secOf(it));
  });
}
// Ionian is Major and Aeolian is Natural Minor: offering "C Major" when the key is C Ionian would change nothing.
const SAME_SCALE = { ionian: 'major', aeolian: 'minor' };
const sameKey = (a, b) => a.rootPc === b.rootPc && (SAME_SCALE[a.scale.id] || a.scale.id) === (SAME_SCALE[b.scale.id] || b.scale.id);
async function findKeyDialog() {
  const from = key();
  const res = state.prog.map((it) => resolveItem(it)).filter(Boolean);
  if (!res.length) { status('Add chords to the progression first: Find Key looks for the keys that hold them'); return; }
  const chords = res.map((r) => ({ root: r.base.notes[0].pc, pcs: [...new Set(r.shown.notes.map((n) => n.pc))] }));
  const cands = detectKeys(chords);
  // Every chord already fits the key: that key is picked first (and listed, even when it is a scale Find Key doesn't
  // try, like a pentatonic), so the dialog never nudges towards a change nobody needs.
  let first = 0;
  if (res.every((r) => r.base.fits)) {
    first = cands.findIndex((c) => sameKey(c.key, from));
    if (first < 0) { cands.unshift({ key: from, fit: res.length, total: res.length, misses: [] }); first = 0; }
  }
  const names = res.map((r) => cName(r.shown));
  const chordList = names.join(' – ');
  const numerals = (k) => {
    const cols = keyChords(k, { all: true }).flatMap((c) => c.chords);
    return res.map((r) => { const c = cols.find((x) => x.id === r.base.id); return c ? progNumeral(c, k) : '?'; }).join(' – ');
  };
  let sel = 0;
  const detail = el('div', { class: 'kd-detail' });
  const rows = cands.map((cand, i) => {
    const now = sameKey(cand.key, from);
    const row = el('button', { class: 'kd-row', role: 'radio', onclick: () => pick(i), ondblclick: () => { if (!sameKey(cands[i].key, from)) closeModal('go'); } },
      el('span', { class: 'kd-radio' }),
      el('span', { class: 'kd-key' }, pretty(cand.key.name), now ? el('span', { class: 'kd-now' }, 'now') : null),
      el('span', { class: 'kd-nums' }, numerals(cand.key)),
      el('span', { class: `kd-fit${cand.fit < cand.total ? ' part' : ''}` },
        cand.fit === cand.total ? (cand.total === 1 ? 'fits' : `all ${cand.total} fit`) : `${cand.fit} of ${cand.total} fit`));
    return row;
  });
  // Keeping the key can be right too: chords outside it that are all borrowed from its parallel key are a usual move.
  const outside = res.filter((r) => !r.base.fits);
  const keepHint = outside.length && outside.every((r) => r.base.borrowed)
    ? el('p', { class: 'kd-hint' }, `Or keep ${keyName()}: ${[...new Set(outside.map((r) => cName(r.shown)))].join(', ')} ${outside.length > 1 ? 'are chords' : 'is a chord'} borrowed from ${pretty(parKey().name)}, a usual thing to do. Include Borrowed (in the chart’s Filter) lists those chords.`)
    : null;
  const keyChip = (k) => el('span', { class: 'kd-chip' }, pretty(k.name));
  function pick(i) {
    sel = i;
    rows.forEach((r, j) => { r.classList.toggle('on', j === i); r.setAttribute('aria-checked', String(j === i)); });
    const cand = cands[i], same = sameKey(cand.key, from);
    const missed = [...new Set(cand.misses.map((j) => names[j]))];
    detail.replaceChildren(...(same
      ? [el('p', {}, el('b', {}, pretty(from.name)), cand.fit === cand.total ? ' is already the key: every chord fits it.' : ' is already the key.')]
      : [el('div', { class: 'kd-swap' }, el('span', { class: 'kd-lbl' }, 'From'), keyChip(from), el('span', { class: 'kd-arrow' }, '→'), el('span', { class: 'kd-lbl' }, 'To'), keyChip(cand.key)),
        el('p', {}, 'This changes the ', el('b', {}, 'Key'), ' and ', el('b', {}, 'Scale'), ' in the Setup panel. ',
          el('b', {}, 'Your chords stay exactly the same'), `: ${chordList}. Only their numerals change. Ctrl+Z undoes it.`)]),
      missed.length ? el('p', { class: 'kd-miss' }, `Not in ${pretty(cand.key.name)} either: ${missed.join(', ')}.`) : '');
    const go = document.querySelector('#modal footer .primary');
    if (go) go.disabled = same;
  }
  const list = el('div', { class: 'kd-list', role: 'radiogroup' }, rows);
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = Math.max(0, Math.min(cands.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1)));
    pick(i); rows[i].focus();
  });
  const body = el('div', { class: 'kd' },
    el('p', { class: 'kd-intro' }, 'Keys that hold the chords of your progression, ', el('b', {}, chordList), ', best first:'),
    list, keepHint, detail);
  const answer = showModal({ title: 'Find the Key', iconName: 'key', width: 500, body,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Change Key', value: 'go', primary: true }] });
  pick(first);
  if (sameKey(cands[first].key, from)) rows[first].focus();
  if (await answer !== 'go') return;
  const to = cands[sel].key;
  if (sameKey(to, from)) return;
  const prog = reanchorProg(state.prog, from, to);
  setState({ root: to.rootPc, scale: to.scale.id, prog }, `Key: ${pretty(from.name)} → ${pretty(to.name)}. Your chords stay the same: ${chordList}`);
}

// ---- Playing ----
// Each chord sounds for its length (one bar of 4 beats unless made longer or shorter), with the progression's strum
// pattern (STRUMS), on the shape the neck shows; the neck follows. Chords are scheduled on the audio clock a little
// ahead, so a slow redraw never makes the beat stumble; changes to the progression or the tempo count from the next
// chord. The metronome clicks on every beat; the count-in plays one bar of clicks first. With a section picked in the
// Advanced row, only that section plays (and loops).
let progPlay = null; // { next (audio time of the next chord), idx (its block), beat (its beat from the start of the pass), cur (the block sounding), events, timer, end }
const beatLen = () => 60 / prefs.progBpm;
const barLen = () => BEATS * beatLen();
const CLICK_LEAD = 0.25; // a click is handed to the audio clock this long before it sounds (so turning it off works at once)
function toggleProgPlay() {
  if (progPlay) { stopProgPlay(); status('Stopped'); } else startProgPlay();
}
async function startProgPlay() {
  if (!state.prog.length || !prefs.sound) return;
  const [lo, hi] = playRange(), sc = scopeSec();
  if (lo >= hi) { status(`${secLabel(sc)} has no chords yet: pick another part to play in the Advanced row`); return; }
  stopSound();
  try { await audio.ready(soundSet()); } catch (e) { status(`The sound could not be loaded (${e.message})`); return; }
  if (prefs.progClick || prefs.progCount) {
    try { await audio.loadClick(); } catch (e) { status(`The metronome click could not be loaded (${e.message})`); }
  }
  progPlay = { next: audio.now() + 0.08, idx: lo, beat: 0, cur: null, events: [], timer: 0, end: null };
  const p = progPlay;
  const what = `Playing ${sc != null ? `only ${secLabel(sc)}` : 'the progression'} at ${prefs.progBpm} BPM, ${strumOf().label.toLowerCase()}${prefs.progLoop ? ', round and round (Space or Stop to stop)' : ''}`;
  if (prefs.progCount) { // one bar of clicks before the first chord, counted in the status bar
    for (let b = 0; b < BEATS; b++) {
      const t = p.next + b * beatLen();
      queueClick(t, b === 0, true);
      p.events.push({ t, run: () => status(`Count-in: ${Array.from({ length: b + 1 }, (_, j) => j + 1).join(' ')}…`) });
    }
    p.next += barLen();
    p.events.push({ t: p.next, run: () => status(what) });
  } else status(what);
  renderProg();
  progTick();
}
// A metronome click at audio time t (accent = the first beat of a bar). Sounds only if the metronome is still on by
// then; force = a count-in click (it sounds whatever the metronome setting).
function queueClick(t, accent, force = false) {
  const p = progPlay;
  p.events.push({ t: t - CLICK_LEAD, run: () => { if (force || prefs.progClick) audio.playClick(accent, { at: t - audio.now() }); } });
}
function stopProgPlay({ quiet = false } = {}) {
  const p = progPlay;
  if (!p) return;
  progPlay = null;
  clearTimeout(p.timer);
  if (!quiet) { audio.stopAll(); flashQueue = []; } // quiet: it reached its end, the last chord rings on
  renderProg();
  refreshCommands();
}
function progTick() {
  const p = progPlay;
  if (!p) return;
  const now = audio.now(), n = state.prog.length;
  if (!n) { stopProgPlay(); return; }
  if (p.end != null && prefs.progLoop) p.end = null; // Loop turned back on before the end
  let added = false;
  while (p.end == null && p.next - now < 0.3) {
    const [lo, hi] = playRange(); // the part that plays may change while it plays
    if (lo >= hi) { p.end = p.next; break; }
    if (p.idx < lo || p.idx >= hi) {
      if (p.idx >= hi && !prefs.progLoop) { p.end = p.next; break; }
      p.idx = lo; p.beat = 0;
    }
    const len = itemBeats(state.prog[p.idx]);
    scheduleBar(p.idx, p.next, p.beat);
    added = true;
    p.idx++;
    p.next += len * beatLen();
    p.beat += len;
  }
  if (added) p.events.sort((a, b) => a.t - b.t);
  while (p.events.length && p.events[0].t <= now) p.events.shift().run();
  if (p.end != null && now >= p.end) { stopProgPlay({ quiet: true }); return; }
  p.timer = setTimeout(progTick, 15); // a timer, not a frame callback: it also runs when the window is behind another
}
// Block i starts sounding at audio time t, on beat beat0 of the pass (where it falls in the bar picks the strokes).
function scheduleBar(i, t, beat0 = 0) {
  const p = progPlay, it = state.prog[i], r = it && resolveItem(it);
  p.events.push({ t: t - 0.03, run: () => { p.cur = i; if (r) showProgItem(i, { quiet: true }); else markProgBlocks(); } });
  const len = itemBeats(it), beat = beatLen();
  for (let b = 0; b < len; b++) queueClick(t + b * beat, (beat0 + b) % BEATS === 0);
  const notes = r ? progItemNotes(it, r) : [];
  if (!notes.length) return;
  const now = audio.now();
  for (const s of strokes(strumOf(), beat0, len)) playStroke(s, notes, t + s.b * beat - now, beat);
  flashQueue.sort((a, b) => a.t - b.t);
  startTick();
}
// The strokes of a chord that starts on beat s of the pass and lasts len beats: the pattern's strokes that fall
// inside it (the pattern repeats every bar, so a chord starting halfway through a bar plays the bar's second half),
// always with one on its first beat. b = beats from the chord's start.
const FIRST_STROKE = { d: 'D', u: 'D', c: 'D', B2: 'B' };
function strokes(pat, s, len) {
  if (!pat.hits.length) return [{ b: 0, kind: 'L' }];
  const out = [];
  for (let bar = s - (s % BEATS); bar < s + len; bar += BEATS) {
    for (const [hb, kind] of pat.hits) { const at = bar + hb; if (at >= s && at < s + len) out.push({ b: at - s, kind }); }
  }
  if (out[0]?.b === 0) out[0].kind = FIRST_STROKE[out[0].kind] || out[0].kind;
  else out.unshift({ b: 0, kind: pat.id === 'boom' ? 'B' : pat.id === 'pick' ? 'p' : 'D' });
  return out;
}
// One stroke: which strings (notes = low string first), in which order, how loud. at = seconds from now.
function playStroke({ kind, b }, notes, at, beat) {
  const n = notes.length, now = audio.now();
  let list = notes, gap = STRUM_GAP, gain = 0.54, length = null;
  if (kind === 'D') gain = 0.62;
  else if (kind === 'u') { list = notes.slice(-Math.min(4, Math.max(2, n - 2))).reverse(); gap = 0.018; gain = 0.42; }
  else if (kind === 'B') { list = notes.slice(0, 1); gain = 0.66; }
  else if (kind === 'B2') { list = notes.slice(n > 1 ? 1 : 0, n > 1 ? 2 : 1); gain = 0.6; }
  else if (kind === 'c') { list = n > 2 ? notes.slice(1) : notes; gap = 0.012; gain = 0.5; length = beat * 0.6; }
  else if (kind === 'L') { gap = 0.05; gain = 0.66; }
  else if (kind === 'p') { const seq = n > 2 ? [...notes, ...notes.slice(1, -1).reverse()] : notes; list = [seq[Math.round(b * 2) % seq.length]]; gain = 0.6; }
  list.forEach((nt, j) => {
    const a = at + j * gap;
    soundNote(nt, a, { gain, length });
    flashQueue.push({ t: now + a, string: nt.string, fret: nt.fret, ms: kind === 'p' ? 260 : 220 });
  });
}
// The notes a block plays: its own fingering (made in Find Chord or picked with ← →), else the chord's usual shape.
function progItemNotes(it, r) {
  let frets = itemFrets(it, r);
  if (!frets) {
    const list = shapesOf(r.shown);
    if (!list.length) return [];
    frets = absFrets(list[defIdx(list)]);
  }
  return frets.map((fret, string) => (fret < 0 ? null : { string, fret })).filter(Boolean);
}
function setBpm(v) {
  setPrefs({ progBpm: clamp(Math.round(v) || prefs.progBpm, MIN_BPM, MAX_BPM) });
  const input = document.querySelector('#prog .pg-bpm');
  if (input && document.activeElement !== input) input.value = String(prefs.progBpm);
  refreshCommands();
  status(`Tempo: ${prefs.progBpm} beats per minute (one chord = ${barLen().toFixed(1)} s)`);
}

// ---- The pane ----
const X_SVG = '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M1 1l6 6M7 1L1 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
function renderProg() {
  if (!prefs.progOpen) return;
  const list = state.prog, nSecs = state.secs.length;
  progSec = curSec();
  const old = $('prog').querySelector('.pg-secs');
  const top = old ? old.scrollTop : 0;
  const playing = !!progPlay;
  const out = progOutside(); // chords not in the key (borrowed ones too): the Find Key button shows how many
  const genMore = el('button', { class: 'pg-btn pg-gen-more', 'aria-haspopup': 'true', 'aria-label': 'Generate options' },
    `${prefs.progLen === 8 ? 8 : 4} chords${prefs.prog7ths ? ', 7ths' : ''}`, el('span', { class: 'fcaret' }, '▾'));
  genMore.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (genMore.classList.contains('open')) { closeMenu(); return; }
    openMenu(genMore, [{ heading: 'Generate' }, 'progLen4', 'progLen8', '-', 'prog7ths']);
  });
  const head = el('div', { class: 'prog-head' },
    el('button', { class: `pb-play pg-play${playing ? ' active' : ''}`, 'data-cmd': 'progPlay', onclick: () => runCmd('progPlay') },
      ico(playing ? 'stop' : 'play', 16), el('span', {}, playing ? 'Stop' : 'Play')),
    onOffButton('progLoop'),
    tempoBox(),
    onOffButton('progAdv'),
    el('span', { class: 'pg-sep' }),
    el('span', { class: 'pg-gen' },
      el('button', { class: 'pg-btn pg-gen-main', 'data-cmd': 'progGenerate', onclick: () => runCmd('progGenerate') }, ico('die', 15), 'Generate'),
      genMore),
    el('button', { class: `pg-btn pg-findkey${out ? ' warn' : ''}`, 'data-cmd': 'progFindKey', onclick: () => runCmd('progFindKey') },
      ico('key', 14), 'Find Key', out ? el('span', { class: 'fbadge' }, String(out)) : null),
    el('button', { class: 'pg-btn', 'data-cmd': 'progClear', onclick: () => runCmd('progClear') }, 'Clear'),
    el('span', { class: 'chart-sum pg-sum' }, list.length
      ? [el('b', {}, `${list.length} chord${list.length > 1 ? 's' : ''}`), `${nSecs > 1 ? ` in ${nSecs} sections` : ''}, ${list.some((it) => it.len) ? barsText(songBeats(list)) : 'one bar each'}, in ${shownKeyName()}`, out ? el('span', { class: 'pg-out' }, `, ${out} outside it`) : '']
      : `No chords yet (${shownKeyName()})`));
  progStarts = startBeats(list);
  const rows = state.secs.map((name, sec) => secRow(name, sec, list));
  const addSec = el('button', { class: 'pg-sec-add', 'data-cmd': 'progAddSection', 'data-no-tip': '', 'aria-label': 'New section', onclick: () => runCmd('progAddSection') }, ico('plus', 13));
  const wrap = el('div', { class: `pg-secs${nSecs > 1 ? ' multi' : ''}` }, rows, addSec);
  wrap.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    if (e.ctrlKey || e.shiftKey || e.metaKey) { if (list.length && !e.target.closest('.pg-sec-tab')) startMarquee(e, wrap); return; }
    if (!e.target.closest('.pg-block, .pg-add') && progPick.size) setPick(new Set());
  });
  for (const i of progPick) if (i >= list.length) progPick.delete(i);
  $('prog').replaceChildren(...(prefs.progAdv ? [head, advRow(), wrap] : [head, wrap]));
  wrap.scrollTop = top;
  markProgBlocks();
  refreshCommands();
}
// One section: its tab (the name, written upwards) and its row of blocks, ending in the + box.
function secRow(name, sec, list) {
  const lo = secStart(sec, list), items = list.filter((it) => secOf(it) === sec);
  // On a phone there is no dragging: a tap on the box (empty or not) adds the chord the neck shows.
  const add = el('div', { class: `pg-add${items.length ? '' : ' empty'}`, onclick: items.length || PHONE ? () => {
    const c = progCandidate();
    if (c) addToProg(c.id, c.bass, null, sec, c.frets); else status(PHONE ? 'Pick a chord in Chords first, then tap + here' : 'Pick a chord in the chart first, or drag one here (double-click also adds it)');
  } : null }, items.length ? ico('plus', 16) : PHONE ? [el('b', {}, 'Tap here to add the chord shown on the neck'), el('span', {}, 'Pick one in Chords first · Generate makes one up')]
    : list.length ? el('span', {}, 'Drag chords here from the Chord Chart')
    : [el('b', {}, 'Drag chords here from the Chord Chart, or double-click them'),
      el('span', {}, 'A adds the chord shown on the neck · Generate (G) makes one up from the key')]);
  const strip = el('div', { class: 'pg-strip' }, items.map((it, j) => progBlock(it, lo + j)), add);
  const tab = el('div', { class: 'pg-sec-tab', role: 'button', 'aria-label': `Section ${name}` }, el('span', { class: 'pg-sec-name' }, name));
  tab.addEventListener('dblclick', () => renameSection(sec));
  tab.addEventListener('contextmenu', (e) => { e.preventDefault(); secMenu(sec, tab, e); });
  const skip = scopeSec() != null && scopeSec() !== sec; // another section plays alone
  const row = el('div', { class: `pg-sec${state.secs.length > 1 && sec === progSec ? ' on' : ''}${skip ? ' skip' : ''}`, 'data-sec': sec }, tab, strip);
  row.addEventListener('mousedown', (e) => { if (e.button === 0 || e.button === 2) setActiveSec(sec, { quiet: !e.target.closest('.pg-sec-tab') }); });
  return row;
}
// The Advanced row (prefs.progAdv; user, 2026-12-08): the progression's strum pattern, the metronome and count-in,
// and which part plays (the whole song or one section). Chord lengths: the handle on each block's right edge.
function advRow() {
  const caret = () => el('span', { class: 'fcaret' }, '▾');
  const popButton = (label, value, items) => {
    const b = el('button', { class: 'pg-btn pg-pop', 'aria-haspopup': 'true', 'aria-label': label }, el('span', { class: 'pg-pop-val' }, value), caret());
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (b.classList.contains('open')) { closeMenu(); return; }
      openMenu(b, items());
    });
    return b;
  };
  const parts = [
    el('span', { class: 'pg-lbl' }, 'Strum'),
    popButton('Strum pattern', strumOf().short, () => [{ heading: 'Strum pattern (this progression)' },
      ...STRUMS.map((p) => ({ label: p.label, checked: p.id === strumOf().id, run: () => setStrum(p.id) }))]),
    el('span', { class: 'pg-sep' }),
    onOffButton('progClick'),
    onOffButton('progCount'),
  ];
  if (multiSec()) {
    const sc = scopeSec();
    parts.push(el('span', { class: 'pg-sep' }), el('span', { class: 'pg-lbl' }, 'Play'),
      popButton('Which part plays', sc == null ? 'Whole Song' : state.secs[sc], () => [{ heading: 'Play' },
        { label: 'Whole Song', checked: scopeSec() == null, run: () => setScope(null) }, '-',
        ...state.secs.map((name, j) => ({ label: `Only “${name}”`, right: secCount(j) ? `${secCount(j)} chord${secCount(j) > 1 ? 's' : ''}` : 'empty',
          checked: scopeSec() === j, disabled: !secCount(j), run: () => setScope(j) }))]));
  }
  parts.push(el('span', { class: 'pg-adv-hint' }, 'Drag a chord’s right edge to make it longer or shorter'));
  return el('div', { class: 'prog-head pg-adv' }, parts);
}
function setStrum(id) {
  const p = strumOf(id);
  if (p.id === strumOf().id) return;
  setState({ strum: p.id }, `Strum pattern: ${p.label} (${p.desc})`);
}
// Play the whole song (null) or only one section.
function setScope(sec) {
  progScope = sec;
  renderProg();
  status(sec == null ? 'Play: the whole song' : `Play: only ${secLabel(sec)}${prefs.progLoop ? ', round and round' : ''}; pick Whole Song in the Advanced row to play it all`);
}
// Lengths in a block's right-click menu (one block, or the picked ones).
function lenItems(ids) {
  const lens = new Set(ids.map((j) => itemBeats(state.prog[j])));
  return ['-', { heading: 'Length' },
    ...LENS.map((l) => ({ label: barsText(l), checked: lens.size === 1 && lens.has(l), run: () => setLens(ids, l) }))];
}
function setLens(ids, len) {
  const set = new Set(ids);
  if (ids.every((j) => itemBeats(state.prog[j]) === len)) return;
  const list = state.prog.map((x, j) => (set.has(j) ? withLen(x, len) : x));
  pickKeep = ids.length > 1;
  setProg(list, `${ids.length === 1 ? progName(state.prog[ids[0]]) : `${ids.length} chords`}: ${barsText(len)}${ids.length > 1 ? ' each' : ''} (the song is ${barsText(songBeats(list))} long)`);
}
// Drag a block's right edge (Advanced on) to make the chord longer or shorter: it snaps to ½, 1, 1½, 2, 3 or 4 bars.
function startLen(e, blk, i) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation(); // not a drag of the block, nor a selection box
  hideTooltip();
  const left = blk.getBoundingClientRect().left, was = itemBeats(state.prog[i]);
  let len = was;
  document.body.classList.add('pg-sizing');
  blk.classList.add('sizing');
  const move = (ev) => {
    const w = ev.clientX - left;
    const l = LENS.reduce((best, x) => (Math.abs(blockW(x) - w) < Math.abs(blockW(best) - w) ? x : best), LENS[0]);
    if (l === len) return;
    len = l;
    blk.style.width = `${blockW(len)}px`;
    blk.classList.toggle('short', len < BEATS);
    status(`${progName(state.prog[i])}: ${barsText(len)}`);
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    document.body.classList.remove('pg-sizing');
    blk.classList.remove('sizing');
    if (len !== was) setLens([i], len);
    else { blk.style.width = was === BEATS ? '' : `${blockW(was)}px`; blk.classList.toggle('short', was < BEATS); }
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}
function tempoBox() {
  const input = el('input', { type: 'text', class: 'pg-bpm', inputmode: 'numeric', maxlength: '3', spellcheck: 'false', value: String(prefs.progBpm), 'aria-label': 'Tempo (beats per minute)' });
  const commit = () => { const v = parseInt(input.value, 10); if (Number.isFinite(v)) setBpm(v); input.value = String(prefs.progBpm); };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); input.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = String(prefs.progBpm); input.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setBpm(prefs.progBpm + (e.key === 'ArrowUp' ? 1 : -1)); input.value = String(prefs.progBpm); }
  });
  input.addEventListener('change', commit);
  const box = el('span', { class: 'pg-tempo' },
    el('button', { class: 'pg-step', 'data-cmd': 'progSlower', 'aria-label': 'Slower', onclick: () => runCmd('progSlower') }, '−'),
    input, el('span', { class: 'pg-bpm-label' }, 'BPM'),
    el('button', { class: 'pg-step', 'data-cmd': 'progFaster', 'aria-label': 'Faster', onclick: () => runCmd('progFaster') }, '+'));
  box.addEventListener('wheel', (e) => { e.preventDefault(); setBpm(prefs.progBpm + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
  return box;
}
function progBlock(it, i) {
  const r = resolveItem(it), b = r?.base, own = r && itemFrets(it, r);
  const kind = !b ? 'gone' : b.diatonic || (b.fits ? 'fits' : b.borrowed ? 'borrowed' : 'out'), len = itemBeats(it);
  const blk = el('div', { class: `pg-block ${kind}${it.lock ? ' locked' : ''}${len < BEATS ? ' short' : ''}`, 'data-i': i, 'data-show': r ? `${b.id}|${r.bassPc ?? ''}` : '',
    style: len !== BEATS ? `width:${blockW(len)}px` : null },
    el('span', { class: 'pg-bar' }, barAt(progStarts[i] ?? 0)),
    el('span', { class: 'pg-name' }, r ? cName(r.shown) : '?'),
    el('span', { class: 'pg-num' }, r ? progNumeral(b) : 'gone'),
    own ? el('span', { class: 'pg-own', 'data-tip-title': 'Its own shape', 'data-tip': `Plays the fingering you picked: ${fretsText(own)}. Right-click → Use the Usual Shape to drop it.` }, ico('finder', 11)) : null,
    el('button', { class: 'pg-lock', 'aria-label': it.lock ? 'Unlock' : 'Lock', 'data-tip-title': it.lock ? 'Locked' : 'Lock',
      'data-tip': it.lock ? 'Generate keeps this chord where it is. Click to unlock.' : 'Keep this chord where it is when Generate runs again.',
      onclick: (e) => { e.stopPropagation(); toggleLock(i); } }, ico(it.lock ? 'lock' : 'unlock', 12)),
    el('button', { class: 'pg-x', 'aria-label': 'Remove', 'data-tip-title': 'Remove', 'data-tip': 'Take this chord out of the progression.',
      onclick: (e) => { e.stopPropagation(); removeProg(i); } }, el('span', { class: 'x', html: X_SVG })));
  if (prefs.progAdv) { // the handle on the right edge: drag it to make the chord longer or shorter
    const grip = el('span', { class: 'pg-len', 'aria-label': 'Length' });
    grip.addEventListener('mousedown', (e) => startLen(e, blk, i));
    blk.append(grip);
  }
  blk.addEventListener('mousedown', (e) => pressBlock(e, blk, i));
  blk.addEventListener('contextmenu', (e) => { e.preventDefault(); progMenu(i, blk, e); });
  return blk;
}
// Which block the neck shows (orange, like the picked chord in the chart) and which one is sounding.
function markProgBlocks() {
  const blocks = document.querySelectorAll('#prog .pg-block');
  if (!blocks.length) return;
  const showing = view === 'chord' && selectedChord ? `${selectedChord}|${selectedBass ?? ''}` : null;
  blocks.forEach((b, i) => {
    b.classList.toggle('active', i === progSel && b.dataset.show === showing);
    b.classList.toggle('playing', !!progPlay && progPlay.cur === i);
    b.classList.toggle('picked', progPick.has(i));
  });
  const b = progPlay?.cur != null ? blocks[progPlay.cur] : null;
  if (b) { // keep the block sounding in view (only the row scrolls)
    const strip = b.parentNode, row = strip.parentNode, wrap = row.parentNode;
    if (row.offsetTop < wrap.scrollTop) wrap.scrollTop = row.offsetTop - 4;
    else if (row.offsetTop + row.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = row.offsetTop + row.offsetHeight - wrap.clientHeight + 4;
    if (b.offsetLeft < strip.scrollLeft) strip.scrollLeft = b.offsetLeft - 8;
    else if (b.offsetLeft + b.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = b.offsetLeft + b.offsetWidth - strip.clientWidth + 8;
  }
}
// A press on a block: a click shows it on the neck; a drag moves it along the row.
function pressBlock(e, blk, i) {
  if (e.button !== 0 || e.target.closest('button') || e.ctrlKey || e.shiftKey || e.metaKey) return;
  e.preventDefault();
  if (progPick.size) setPick(new Set());
  const strip = blk.parentNode;
  rowDrag(e, { row: strip, selector: '.pg-block', wrap: true, find: () => blk,
    onClick: () => showProgItem(i),
    onDrop: (els) => { // the blocks of this section in their new order
      const ids = els.map((x) => +x.dataset.i), slots = [...ids].sort((a, b) => a - b);
      if (ids.every((v, j) => v === slots[j])) return;
      const to = slots[ids.indexOf(i)];
      setTimeout(() => { // after the block has settled into its place
        if (progSel != null && ids.includes(progSel)) progSel = slots[ids.indexOf(progSel)];
        const list = [...state.prog];
        ids.forEach((from, j) => { list[slots[j]] = state.prog[from]; });
        setProg(list, `Progression: moved ${progName(state.prog[i])} to place ${to + 1}`);
      }, 160);
    } });
}
function progMenu(i, blk, e) {
  if (progPick.size > 1 && progPick.has(i)) {
    const ids = pickedList(), allLocked = ids.every((j) => state.prog[j].lock);
    openMenu(blk, [
      { heading: `${ids.length} chords selected` },
      { label: 'Duplicate', icon: 'copy', disabled: state.prog.length + ids.length > MAX_PROG, run: dupPicked },
      { label: allLocked ? 'Locked (Generate keeps them)' : 'Lock All (Generate keeps them)', icon: 'lock', checked: allLocked, run: () => lockPicked(!allLocked) },
      { label: `Remove ${ids.length} Chords`, icon: 'cancel', right: 'Delete', run: removePicked },
      ...moveToItems(ids),
      ...(prefs.progAdv ? lenItems(ids) : []),
      '-',
      { label: 'Select All', run: pickAll, right: 'Ctrl+A' },
      { label: 'Select None', run: () => setPick(new Set(), { quiet: false }), right: 'Esc' },
    ], { x: e.clientX, y: e.clientY });
    return;
  }
  if (progPick.size) setPick(new Set());
  const it = state.prog[i], r = resolveItem(it);
  const items = [
    { label: 'Show on the Neck', icon: 'fretboard', disabled: !r, run: () => showProgItem(i) },
    ...(r && itemFrets(it, r) ? [{ label: 'Use the Usual Shape', run: () => { setBlockFrets(i, null); if (progSel === i) showProgItem(i, { quiet: true }); } }] : []),
    { label: 'Duplicate', icon: 'copy', disabled: state.prog.length >= MAX_PROG, run: () => dupProg(i) },
    { label: it.lock ? 'Locked (Generate keeps it)' : 'Lock (Generate keeps it)', icon: 'lock', checked: !!it.lock, run: () => toggleLock(i) },
    { label: 'Remove', icon: 'cancel', run: () => removeProg(i) },
    ...moveToItems([i]),
    ...(prefs.progAdv ? lenItems([i]) : []),
  ];
  if (r) {
    items.push('-', { heading: 'Bass note' });
    const cur = r.bassPc ?? r.base.notes[0].pc;
    for (const o of bassOptions(r.base, key())) {
      items.push({ label: cName(o.kind === 'root' ? r.base : slashChord(r.base, o.pc, key())), right: o.label, checked: o.pc === cur, run: () => setProgBass(i, o.kind === 'root' ? null : o.pc) });
    }
  }
  openMenu(blk, items, { x: e.clientX, y: e.clientY });
}

// Drag a chord chip from the chart into the progression (a copy of the chip follows the mouse; a line shows where it
// goes). A press that doesn't move stays a click.
let chipDrag = null;
document.addEventListener('mousedown', (e) => {
  const chip = e.button === 0 && e.target.closest?.('#chart .chord');
  chipDrag = chip ? { chip, x: e.clientX, y: e.clientY, ghost: null, at: null } : null;
});
// Where a chip dropped at the mouse would go: null = nowhere. With no chords yet only the dashed box takes it; with
// chords, the row of blocks does (a line shows the place; the end is the dashed + box, or a line after the last block).
const inRect = (e, r, pad = 0) => e.clientX >= r.left - pad && e.clientX <= r.right + pad && e.clientY >= r.top - pad && e.clientY <= r.bottom + pad;
// Returns { at (place in the whole list), sec, row } or null. Each section's row takes the chords dropped on it.
function progDropIndex(e) {
  const pane = $('prog-pane'), wrap = $('prog').querySelector('.pg-secs');
  if (pane.hidden || !wrap || !inRect(e, wrap.getBoundingClientRect())) return null;
  for (const row of wrap.querySelectorAll('.pg-sec')) {
    const strip = row.querySelector('.pg-strip'), add = strip.querySelector('.pg-add'), sec = +row.dataset.sec;
    const blocks = [...strip.querySelectorAll('.pg-block')], lo = secStart(sec);
    if (!blocks.length) { if (add && inRect(e, add.getBoundingClientRect())) return { at: lo, sec, row }; continue; }
    const sr = strip.getBoundingClientRect();
    if (e.clientX < sr.left || e.clientX > sr.right || e.clientY < sr.top || e.clientY > sr.bottom) continue;
    // The row wraps onto more lines: the place is before the first block on a lower line, or on the mouse's line
    // to the right of the mouse.
    const at = blocks.findIndex((b) => {
      const br = b.getBoundingClientRect();
      return e.clientY < br.top - 3 || (e.clientY <= br.bottom + 3 && e.clientX < br.left + br.width / 2);
    });
    return { at: lo + (at < 0 ? blocks.length : at), sec, row };
  }
  return null;
}
// The dragged chip swings: it leans with the mouse's sideways speed (top ahead, bottom trailing) and, when the mouse
// slows or stops, a damped spring brings it back upright with a small overshoot.
const SWING = { perPx: 0.016, max: 22, stiff: 170, damp: 8 }; // degrees per px/s, max lean, spring (1/s², 1/s)
function startSwing(d, e) {
  d.swing = { a: 0, va: 0, vx: 0, x: e.clientX, t: performance.now(), last: performance.now(), raf: 0 };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const step = (now) => {
    const s = d.swing;
    let dt = Math.min(0.05, (now - s.last) / 1000);
    s.last = now;
    if (now - s.t > 40) s.vx *= Math.exp(-dt / 0.06); // the mouse has stopped: the speed fades
    const target = Math.max(-SWING.max, Math.min(SWING.max, s.vx * SWING.perPx));
    for (const h = dt / 4; dt > 1e-6; dt -= h) { // a few small steps keep the spring steady
      s.va += (SWING.stiff * (target - s.a) - SWING.damp * s.va) * h;
      s.a += s.va * h;
    }
    d.ghost.style.transform = `rotate(${s.a.toFixed(2)}deg) scale(1.04)`;
    s.raf = requestAnimationFrame(step);
  };
  d.swing.raf = requestAnimationFrame(step);
}
function swingMove(d, e) {
  const s = d.swing, now = performance.now(), dt = Math.max(1, now - s.t);
  s.vx = s.vx * 0.6 + ((e.clientX - s.x) / dt * 1000) * 0.4;
  s.x = e.clientX;
  s.t = now;
}
function markDrop(drop, e) {
  document.querySelectorAll('#prog .pg-sec').forEach((row) => {
    const mine = drop && drop.row === row;
    const blocks = [...row.querySelectorAll('.pg-block')], add = row.querySelector('.pg-add');
    const local = mine ? drop.at - secStart(drop.sec) : null;
    const inBox = mine && local === blocks.length && add && e && inRect(e, add.getBoundingClientRect(), 4);
    // A place at the start of a line, with the mouse at the end of the line above: the line shows after that block.
    const atEnd = mine && local > 0 && local < blocks.length && e && e.clientY < blocks[local].getBoundingClientRect().top - 3;
    blocks.forEach((b, i) => {
      b.classList.toggle('drop-before', local === i && !atEnd);
      b.classList.toggle('drop-after', mine && ((local === blocks.length && !inBox && i === blocks.length - 1) || (atEnd && i === local - 1)));
    });
    add?.classList.toggle('drop-here', !!inBox);
  });
}
window.addEventListener('mousemove', (e) => {
  const d = chipDrag;
  if (!d) return;
  if (!d.ghost) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 || !prefs.progOpen) return;
    d.ghost = d.chip.cloneNode(true);
    d.ghost.classList.add('chip-ghost');
    d.ghost.classList.remove('fav-pop');
    d.ghost.style.width = `${d.chip.offsetWidth}px`;
    d.ghost.style.height = `${d.chip.offsetHeight}px`;
    document.body.append(d.ghost);
    document.body.classList.add('chip-dragging');
    hideTooltip();
    startSwing(d, e);
  }
  d.ghost.style.left = `${e.clientX - d.chip.offsetWidth / 2}px`; // centred on the mouse
  d.ghost.style.top = `${e.clientY - d.chip.offsetHeight / 2}px`;
  swingMove(d, e);
  d.at = progDropIndex(e);
  markDrop(d.at, e);
  const wrap = $('prog').querySelector('.pg-secs');
  if (wrap && !$('prog-pane').hidden) { // near the top or bottom of the sections: they scroll
    const wr = wrap.getBoundingClientRect();
    if (e.clientX >= wr.left && e.clientX <= wr.right) {
      if (e.clientY > wr.bottom - 24 && e.clientY < wr.bottom + 30) wrap.scrollTop += 8;
      else if (e.clientY < wr.top + 24 && e.clientY > wr.top - 30) wrap.scrollTop -= 8;
    }
  }
});
window.addEventListener('mouseup', () => {
  const d = chipDrag;
  chipDrag = null;
  if (!d?.ghost) return;
  cancelAnimationFrame(d.swing?.raf);
  d.ghost.remove();
  document.body.classList.remove('chip-dragging');
  markDrop(null);
  const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; // the chip under the mouse isn't clicked
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
  if (d.at == null) return;
  const bass = d.chip.dataset.bass;
  const take = chipTake(d.chip.dataset.chord, bass != null && bass !== "" ? +bass : null); // the chord the neck shows keeps its bass and shape
  addToProg(take.id, take.bass, d.at.at, d.at.sec, take.frets);
});
// The rows of blocks wrap onto more lines (user: no sideways scrollbar), so the wheel only scrolls the sections up and
// down. Space and Delete act on the progression after a click in it.
document.addEventListener('mousedown', (e) => { if (!e.target.closest?.('#menu')) progFocus = !!e.target.closest?.('#prog-pane'); }, true);
// A bottom tab: turns its part on or off.
function pickBottomTab(tab) {
  if (tab === 'chart') setChartOpen(!prefs.chartOpen);
  else if (tab === 'prog') setProgOpen(!prefs.progOpen);
  else setBoardOpen(prefs.boardOpen === false);
}

function setChordMode(mode) {
  setPrefs({ chordMode: mode });
  if (mode === 'fit' && selectedChord && !(findChord(selectedChord) && listed(findChord(selectedChord)))) selectChord(null, { quiet: true });
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  status(mode === 'all' ? 'Chord chart: every chord on every note' : `Chord chart: the chords that fit ${keyName()}`);
}

// What a column's header says under the note name: its roman numeral (7-note scales) or its interval (pentatonics).
const colDegree = (col) => (!col.note ? (col.borrowed && prefs.borrowed ? `${col.roman || ''} borrowed`.trim() : 'not in key') : col.roman || (col.note.iv === '1' ? 'key note' : pretty(col.note.iv)));

// With a capo, chips are named the way the capo setting says (real names, or as played).
// c may carry a bass note (the chord found: Am7/G); its chip then stands for the chart chord c.base.
// The chord found by the chord finder is shown selected while the finder is open; clicking it shows it with your shape.
function chordButton(c) {
  const id = c.base ? c.base.id : c.id;
  const bor = !c.fits && c.borrowed && prefs.borrowed;
  const isFound = id === found?.id;
  const cls = ['chord', c.diatonic || (c.fits ? 'fits' : bor ? 'borrowed' : 'out'), isFav(id) ? 'fav' : '', id === selectedChord || (finder && isFound) ? 'selected' : ''].filter(Boolean).join(' ');
  const roman = c.roman || (bor ? c.broman : null);
  // Double-click adds it to the progression (its second click is not a second toggle); it can also be dragged there.
  const bass = c.base ? c.bass?.pc ?? null : null;
  // The double-click's first click toggles the chord shown off: what the neck showed at the first press is what is
  // added (its bass and its shape), and the neck shows it again.
  return el('button', { class: cls, 'data-chord': id, 'data-bass': bass,
    onmousedown: (e) => { if (e.button === 0 && e.detail === 1) chipPress = { id, take: chipTake(id, bass), neck: neckSnap() }; },
    onclick: (e) => { if (e.detail > 1) return; if (isFound && selectedChord !== id) showFound(); else selectChord(id, { toggle: true }); },
    ondblclick: () => {
      const p = chipPress?.id === id ? chipPress : null;
      const take = p?.take.shown ? p.take : { id, bass, frets: null };
      if (p?.take.shown && p.neck.view === 'chord') restoreNeck(p.neck);
      else if (selectedChord !== id || view !== 'chord') selectChord(id, { quiet: true, bass });
      addToProg(take.id, take.bass, null, curSec(), take.frets);
    },
    oncontextmenu: (e) => { e.preventDefault(); toggleFav(id); } },
    el('span', { class: 'cname' }, cName(c)), roman ? el('span', { class: 'croman' }, roman) : null,
    prefs.chordFeel ? el('span', { class: 'cnotes feel' }, chordFeel(c.type.id)?.word || '') : el('span', { class: 'cnotes' }, chordNotes(c)));
}

// The chip of the chord the neck shows (or the chord found while Find Chord is open) is lit, and named as the neck
// shows it: with its bass (Bm7/A, its notes too) when it has one, so the chart never says less than the neck.
function markChartChips() {
  const shown = finder ? finderPicked()?.chord : shownChord();
  const id = shown ? (shown.base || shown).id : null;
  for (const b of document.querySelectorAll('#chart .chord')) {
    const on = b.dataset.chord === id;
    b.classList.toggle('selected', on);
    const name = b.querySelector('.cname'), notes = b.querySelector('.cnotes:not(.feel)');
    if (b.dataset.name == null) { b.dataset.name = name.textContent; if (notes) b.dataset.notes = notes.textContent; }
    const full = on && shown.bass && b.dataset.bass == null; // a Found chip already carries its bass
    name.textContent = full ? cName(shown) : b.dataset.name;
    if (notes) notes.textContent = full ? chordNotes(shown) : b.dataset.notes;
  }
  // The phone's chord wheel: an orange dot on the slice of the chord shown.
  const pc = id ? +id.split(':')[0] : null;
  for (const s of document.querySelectorAll('#chart .cw-slice')) s.classList.toggle('shown', +s.dataset.pc === pc);
}

// ---------- Favourite chords ----------
// prefs.favorites = chord ids ('9:m7' = Am7), whatever the key; right-clicking a chip adds or removes one (favourite
// chips are pink). The chart's Favorites button (prefs.favCol) adds a column at the front with all of them; they also
// stay in their own columns.
const isFav = (id) => prefs.favorites.includes(id);
function toggleFav(id) {
  const c = id && findChord(id);
  if (!c) return;
  const on = !isFav(id);
  setPrefs({ favorites: on ? [...prefs.favorites, id] : prefs.favorites.filter((x) => x !== id) });
  renderChart();
  if (on) heartChips(id);
  refreshCommands();
  status(on ? `${cName(c)} added to your favourites` : `${cName(c)} taken out of your favourites`);
}
// A chord just made a favourite: on its chips the text at the right slides left, a heart shakes in the space it
// leaves, then the text slides back over it (CSS .fav-pop). A redraw of the chart simply ends it.
function heartChips(id) {
  for (const chip of document.querySelectorAll(`#chart .chord[data-chord="${CSS.escape(id)}"]`)) {
    const heart = el('span', { class: 'cheart', 'aria-hidden': 'true', html: icon('heart', 13) });
    chip.append(heart);
    chip.classList.add('fav-pop');
    heart.addEventListener('animationend', () => { heart.remove(); chip.classList.remove('fav-pop'); }, { once: true });
  }
}
function setFavCol(on) {
  setPrefs({ favCol: on });
  if (!on && selectedChord && prefs.chordMode !== 'all' && !(findChord(selectedChord) && listed(findChord(selectedChord)))) selectChord(null, { quiet: true });
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  status(on ? (prefs.favorites.length ? 'Chord chart: your favourite chords in the first column' : 'Chord chart: no favourites yet. Right-click a chord to add it.') : 'Chord chart: Favorites column hidden');
}

// Chord chips show their notes, or the feel of their chord type (prefs.chordFeel).
function setChipView(feel) {
  setPrefs({ chordFeel: feel });
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  renderInfo();
  status(feel ? 'Chord chart: the feel of each chord' : 'Chord chart: the notes of each chord');
}

// A sliding choice: one box holding the choices, with a block that slides behind the one in use
// (Chords in Key / Every Chord, Notes / Chord Feel, Scale / Chord / Find Chord). ids are commands; the one whose
// checked() is true is in use (the first one if none is).
// It is drawn where it was last shown and moved after the first paint (slideSegs), so a change slides across.
const segShown = {};
function segChoice(name, ids) {
  const now = Math.max(0, ids.findIndex((id) => CMD[id].checked()));
  const from = segShown[name] ?? now;
  segShown[name] = now;
  const opt = (id, i) => el('button', { class: `seg-opt${i === from ? ' on' : ''}`, 'data-cmd': id, onclick: () => runCmd(id) }, CMD[id].short || CMD[id].label);
  const box = el('div', { class: 'seg-slide', role: 'group', 'aria-label': name, style: `--n:${ids.length};--i:${from}` }, el('span', { class: 'seg-thumb' }), ids.map(opt));
  box._idx = now;
  return box;
}
const segToggle = (name, leftId, rightId) => segChoice(name, [leftId, rightId]);
// A button that turns one thing on and off (Borrowed, Favorites): same box as the sliding choices, filled when on.
const onOffButton = (id) => el('button', { class: `seg-onoff${CMD[id].checked() ? ' on' : ''}`, 'data-cmd': id, 'aria-pressed': String(!!CMD[id].checked()), onclick: () => runCmd(id) }, CMD[id].short || CMD[id].label);
// After the first paint: slide each choice's block to the one in use.
function slideSegs(root) {
  void root.offsetWidth; // the old look is on screen first, so the change animates
  for (const seg of root.querySelectorAll('.seg-slide')) seg.style.setProperty('--i', seg._idx);
}

function renderChart() {
  if (!prefs.chartOpen) return;
  const all = prefs.chordMode === 'all';
  const cols = chordColumns(all);
  const fitting = cols.flatMap((c) => c.chords).filter((c) => c.fits);
  const nBorrowed = prefs.borrowed ? cols.flatMap((c) => c.chords).filter((c) => !c.fits && c.borrowed).length : 0;
  const triads = fitting.filter((c) => c.diatonic === 'triad').length;
  const nAll = cols.reduce((n, col) => n + col.chords.length, 0), nShown = cols.reduce((n, col) => n + chartShown(col.chords).length, 0);
  const swatch = (cls, label) => el('span', { class: 'legend-item' }, el('span', { class: `swatch ${cls}` }), label);
  const head = el('div', { class: 'chart-head' },
    segToggle('Chords shown', 'chordsFit', 'chordsAll'), segToggle('Chord labels', 'chordNotes', 'chordFeel'), filterButton(),
    filtering() ? el('span', { class: 'chart-sum' }, el('b', {}, `${nShown} of ${nAll} chords`), ' shown (filtered)')
    : el('span', { class: 'chart-sum' },
      el('b', {}, all ? `${fitting.length} of ${cols.length * cols[0].chords.length} chords` : `${fitting.length} chords`), ` fit ${shownKeyName()}`,
      nBorrowed ? `, ${nBorrowed} borrowed` : ''),
    el('span', { class: 'chart-legend' },
    triads ? swatch('triad', 'Diatonic triad') : null, triads ? swatch('seventh', 'Diatonic 7th') : null, swatch('fits', 'Fits the key'),
    nBorrowed ? swatch('borrowed', 'Borrowed') : null,
    all ? swatch('out', 'Outside the key') : null));
  // The chord finder's chord, when the chart doesn't list it: a column of its own at the front, left of Favorites.
  const fb = found ? findChord(found.id) : null;
  const fc = fb && !all && !listedInKey(fb) ? slashChord(fb, found.bass, key()) : null;
  const foundCol = fc ? el('section', { class: 'ccol found' },
    el('header', { class: 'ccol-head' }, el('b', { class: 'cnote' }, 'Found'), el('span', { class: 'cdeg' }, fb.borrowed ? `${fb.broman} borrowed` : 'not in key'), el('span', { class: 'ccount' }, '')),
    el('div', { class: 'ccol-body' }, chordButton(fc))) : null;
  // The Favorites column (prefs.favCol): every favourite chord, from the key note up, in chord-type order.
  // A chord the chart lists uses its chart entry (so a borrowed one keeps its numeral); any other comes from "All".
  const inChart = new Map(cols.flatMap((col) => col.chords).map((c) => [c.id, c]));
  const favs = prefs.favCol ? chartShown(chordColumns(true).flatMap((col) => col.chords).filter((c) => isFav(c.id)).map((c) => inChart.get(c.id) || c)) : [];
  const favCol = prefs.favCol ? el('section', { class: 'ccol favs' },
    el('header', { class: 'ccol-head' }, el('b', { class: 'cnote' }, 'Favorites'), el('span', { class: 'cdeg' }, ''), el('span', { class: 'ccount' }, String(favs.length))),
    el('div', { class: 'ccol-body' }, favs.length ? favs.map(chordButton) : el('div', { class: 'ccol-empty' }, prefs.favorites.length ? 'Hidden by the filter' : 'Right-click a chord to add it'))) : null;
  const colEls = cols.map((col) => {
    const chords = chartShown(col.chords);
    const n = chords.filter((c) => c.fits).length;
    return el('section', { class: `ccol${col.pc === key().rootPc ? ' keynote' : ''}${col.note ? '' : col.borrowed && prefs.borrowed ? ' borrowed' : ' outside'}` },
      el('header', { class: 'ccol-head' },
        el('b', { class: 'cnote' }, played(pretty(col.name))), el('span', { class: 'cdeg' }, colDegree(col), col.pc === key().rootPc && col.roman ? ' (root)' : ''), el('span', { class: 'ccount' }, String(n))),
      el('div', { class: 'ccol-body' }, chords.length ? chords.map(chordButton) : el('div', { class: 'ccol-empty' }, col.chords.length ? 'Hidden by the filter' : 'No chord fits on this note')));
  });
  if (PHONE) { // the phone's Chords tab: the note wheel and the chords of the note picked in it
    const wb = wheelBody(cols, colEls, foundCol, favCol);
    $('chart').replaceChildren(head, wb);
    wb._restore();
  } else {
    const grid = el('div', { class: `chart-cols${all ? ' all' : ''}`, style: `--n:${cols.length + (foundCol ? 1 : 0) + (favCol ? 1 : 0)}` }, foundCol, favCol, colEls);
    const old = $('chart').querySelector('.chart-body'); // a redraw (a star clicked, a toggle) keeps the chart where it was scrolled
    const [left, top] = old ? [old.scrollLeft, old.scrollTop] : [0, 0];
    const body = el('div', { class: 'chart-body' }, grid);
    $('chart').replaceChildren(head, body);
    body.scrollLeft = left; body.scrollTop = top;
  }
  slideSegs(head); // slide the toggles' blocks over from where they were last shown
  markChartChips();
  if (filterPop) renderFilterPop();
  refreshCommands();
}

// ---------- Chord wheel (the Chords tab on a phone, user 2026-12-14) ----------
// The chart's columns become slices of a pie, from the key note at the top, clockwise. A tap on a slice lists that
// note's chords on the right; the button in the middle lists every column (Found and Favorites first). wheelSel = the
// pitch class picked, or 'all'. Not saved; a key change that drops the note picked goes back to 'all'.
let wheelSel = 'all';
function wheelBody(cols, colEls, foundCol, favCol) {
  if (wheelSel !== 'all' && !cols.some((c) => c.pc === wheelSel)) wheelSel = 'all';
  const old = $('chart').querySelector('.cw-list');
  const top = old && old.dataset.sel === String(wheelSel) ? old.scrollTop : 0; // a redraw of the same note keeps its place
  const list = el('div', { class: 'cw-list', 'data-sel': String(wheelSel) }, foundCol,
    wheelSel === 'all' ? [favCol, colEls] : colEls[cols.findIndex((c) => c.pc === wheelSel)]);
  const wheel = el('div', { class: 'cw-wheel', html: chordWheelSvg(cols) });
  wheel.addEventListener('click', (e) => {
    const s = e.target.closest('[data-pc]');
    if (!s) return;
    wheelSel = s.dataset.pc === 'all' ? 'all' : +s.dataset.pc;
    renderChart();
  });
  const body = el('div', { class: 'cw-body' }, wheel, list);
  body._restore = () => { list.scrollTop = top; };
  return body;
}
function chordWheelSvg(cols) {
  const n = cols.length, R = 98, r = 36, step = (2 * Math.PI) / n;
  const pt = (rad, a) => `${(rad * Math.cos(a)).toFixed(2)} ${(rad * Math.sin(a)).toFixed(2)}`;
  const big = n <= 8 ? 15 : 11.5, small = n <= 8 ? 8.5 : 7;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const slices = cols.map((col, i) => {
    const mid = -Math.PI / 2 + i * step, a0 = mid - step / 2, a1 = mid + step / 2;
    const large = step > Math.PI ? 1 : 0;
    const d = `M${pt(r, a0)} L${pt(R, a0)} A${R} ${R} 0 ${large} 1 ${pt(R, a1)} L${pt(r, a1)} A${r} ${r} 0 ${large} 0 ${pt(r, a0)}Z`;
    const lr = (R + r) / 2 + 2, sub = col.roman || (col.note ? (col.note.iv === '1' ? '1' : pretty(col.note.iv)) : '');
    const [x, y] = pt(lr, mid).split(' ').map(Number);
    const [mx, my] = pt(R - 7, mid).split(' ').map(Number);
    const cls = ['cw-slice', col.pc === key().rootPc ? 'key' : '', col.note ? '' : col.borrowed && prefs.borrowed ? 'borrowed' : 'out',
      wheelSel === col.pc ? 'on' : '', chartShown(col.chords).length ? '' : 'empty'].filter(Boolean).join(' ');
    const name = played(pretty(col.name));
    return `<g class="${cls}" data-pc="${col.pc}" role="button" aria-label="${esc(name)} chords">`
      + `<path d="${d}"/><circle class="cw-mark" cx="${mx}" cy="${my}" r="3.2"/>`
      + `<text x="${x}" y="${sub ? y + 1 : y + big * 0.36}" font-size="${big}">${esc(name)}</text>`
      + (sub ? `<text class="cw-sub" x="${x}" y="${y + small + 3}" font-size="${small}">${esc(sub)}</text>` : '') + '</g>';
  }).join('');
  const mid = `<g class="cw-mid${wheelSel === 'all' ? ' on' : ''}" data-pc="all" role="button" aria-label="All chords">`
    + `<circle r="${r - 4}"/><text y="4.5" font-size="12.5">All</text></g>`;
  return `<svg viewBox="-100 -100 200 200" class="cw-svg">${slices}${mid}</svg>`;
}

// ---------- Chord chart filter (the Filter ▾ pop-up in the chart toolbar) ----------
// Show: Borrowed (prefs.borrowed), Favorites column (prefs.favCol), Main chords only (prefs.chartMain).
// Kind and Feel: groups of chord types that can be hidden (prefs.chartHide.kinds / .moods: what is hidden, so a new
// group shows by default). Sort: usual order or by mood (prefs.chartSort). Applies to every column but Found.
const chordKinds = () => [...new Set(CHORD_TYPES.map((t) => t.group))]; // saved chords add a group
const typeOrder = (id) => CHORD_TYPES.findIndex((t) => t.id === id);
const filtering = () => !!(prefs.chartHide.kinds.length || prefs.chartHide.moods.length || prefs.chartMain);
// How many of the pop-up's settings differ from the usual chart (the number on the Filter button).
const filterCount = () => (prefs.borrowed ? 1 : 0) + (prefs.favCol ? 1 : 0) + (prefs.chartMain ? 1 : 0)
  + prefs.chartHide.kinds.length + prefs.chartHide.moods.length + (prefs.chartSort === 'feel' ? 1 : 0);
function chartShown(chords) {
  const h = prefs.chartHide;
  const list = chords.filter((c) => !h.kinds.includes(c.type.group) && !h.moods.includes(FEEL_MOODS[moodIndex(c.type.id)]?.id)
    && (!prefs.chartMain || c.diatonic || (prefs.borrowed && c.borrowed && !c.fits)));
  if (prefs.chartSort === 'feel') list.sort((a, b) => moodIndex(a.type.id) - moodIndex(b.type.id) || typeOrder(a.type.id) - typeOrder(b.type.id));
  return list;
}
function filterButton() {
  const n = filterCount();
  return el('button', { class: `chart-filter${n ? ' on' : ''}${filterPop ? ' open' : ''}`, 'aria-haspopup': 'true', 'aria-expanded': String(!!filterPop), onclick: toggleFilterPop },
    ico('filter', 14), 'Filter', n ? el('span', { class: 'fbadge' }, String(n)) : null, el('span', { class: 'fcaret' }, '▾'));
}
function setChartFilter(changes) {
  setPrefs(changes);
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  status(filtering() || prefs.chartSort === 'feel' ? `Chord chart filter: ${filterSummary()}` : 'Chord chart: every kind and feel, usual order');
}
function filterSummary() {
  const h = prefs.chartHide, bits = [];
  if (prefs.chartMain) bits.push('main chords only');
  if (h.kinds.length) bits.push(`hiding ${h.kinds.join(', ')}`);
  if (h.moods.length) bits.push(`hiding ${h.moods.map((id) => FEEL_MOODS.find((m) => m.id === id).name.toLowerCase()).join(', ')} chords`);
  if (prefs.chartSort === 'feel') bits.push('sorted by feel');
  return bits.join('; ') || 'nothing hidden';
}
function toggleHidden(list, id) {
  const h = prefs.chartHide;
  const cur = h[list];
  setChartFilter({ chartHide: { ...h, [list]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } });
}
function resetChartFilter() {
  setPrefs({ borrowed: false, favCol: false, chartMain: false, chartHide: { kinds: [], moods: [] }, chartSort: 'usual' });
  if (selectedChord && prefs.chordMode !== 'all' && !(findChord(selectedChord) && listed(findChord(selectedChord)))) selectChord(null, { quiet: true });
  if (!prefs.chartOpen) setChartOpen(true); else renderChart();
  renderInfo();
  status('Chord chart: back to the usual chart');
}
let filterPop = null; // the open pop-up (in <body>, so chart redraws don't close it)
function toggleFilterPop() { if (filterPop) closeFilterPop(); else openFilterPop(); }
function openFilterPop() {
  filterPop = el('div', { class: 'filter-pop', role: 'dialog', 'aria-label': 'Chord chart filter' });
  document.body.append(filterPop);
  renderFilterPop();
}
function closeFilterPop() {
  if (!filterPop) return;
  filterPop.remove();
  filterPop = null;
  const b = document.querySelector('#chart .chart-filter');
  if (b) { b.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); }
}
function renderFilterPop() {
  const h = prefs.chartHide;
  const check = (on, label, sub, run) => el('label', { class: 'fp-check' },
    el('input', { type: 'checkbox', checked: !!on, onchange: run }), el('span', {}, label, sub ? el('small', {}, sub) : null));
  const head = (text, list) => el('div', { class: 'fp-head' }, text,
    list && h[list].length ? el('button', { class: 'fp-all', onclick: () => setChartFilter({ chartHide: { ...h, [list]: [] } }) }, 'Show all') : null);
  const kindSub = (g) => CHORD_TYPES.filter((t) => t.group === g).map((t) => t.sym || 'major').map(pretty).join(' ');
  filterPop.replaceChildren(
    head('Show'),
    check(prefs.borrowed, 'Borrowed chords', `from ${shownParName()} (B)`, () => runCmd('chordsBorrowed')),
    check(prefs.favCol, 'Favorites column', 'all your favourites first (V); right-click a chord to add it', () => runCmd('chordsFav')),
    check(prefs.chartMain, 'Main chords only', 'the key’s own triads and 7ths (I, ii, iii…)', () => runCmd('filterMain')),
    head('Kind', 'kinds'),
    el('div', { class: 'fp-grid' }, chordKinds().map((g) => check(!h.kinds.includes(g), g, kindSub(g), () => toggleHidden('kinds', g)))),
    head('Feel', 'moods'),
    el('div', { class: 'fp-grid' }, FEEL_MOODS.map((m) => check(!h.moods.includes(m.id), m.name, m.types.map((id) => chordFeel(id).word).join(', '), () => toggleHidden('moods', m.id)))),
    head('Sort each column'),
    el('div', { class: 'fp-sort' }, segToggle('Chart sort', 'sortUsual', 'sortFeel')),
    el('div', { class: 'fp-foot' }, el('button', { class: 'btn', disabled: !filterCount(), onclick: resetChartFilter }, 'Reset')));
  slideSegs(filterPop);
  // Under the Filter button, or over it when there is no room below (the chart sits at the bottom of the window).
  const b = document.querySelector('#chart .chart-filter');
  if (!b) { closeFilterPop(); return; }
  b.classList.add('open');
  const r = b.getBoundingClientRect(), w = filterPop.offsetWidth, ph = filterPop.offsetHeight;
  const x = clamp(r.left, 4, window.innerWidth - w - 4);
  let y = r.bottom + 4;
  if (y + ph > window.innerHeight - 4) y = Math.max(4, r.top - ph - 4);
  filterPop.style.left = `${x}px`;
  filterPop.style.top = `${y}px`;
}
document.addEventListener('mousedown', (e) => {
  if (filterPop && !filterPop.contains(e.target) && !e.target.closest?.('#chart .chart-filter')) closeFilterPop();
});
window.addEventListener('resize', closeFilterPop);

// Drag the chord chart to scroll it, from anywhere in it but a chord chip (user). The grabbing hand shows only once
// the mouse has really moved; the click that ends a drag is swallowed so it doesn't act on what is under it.
// Let go while moving, the chart glides on and slows down, like the neck (same decay, GLIDE_MS).
let chartDrag = null, chartGliding = 0;
const stopChartGlide = () => { if (chartGliding) cancelAnimationFrame(chartGliding); chartGliding = 0; };
document.addEventListener('mousedown', (e) => {
  const body = e.button === 0 && e.target.closest?.('#chart .chart-body');
  if (body) stopChartGlide(); // grabbing the chart (even on a chord) stops a glide
  if (!body || e.target.closest('.chord')) return;
  chartDrag = { body, x: e.clientX, y: e.clientY, left: body.scrollLeft, top: body.scrollTop, moved: false, trail: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
  e.preventDefault(); // no text selection while dragging
});
document.addEventListener('wheel', (e) => { if (e.target.closest?.('#chart')) stopChartGlide(); }, { passive: true });
function chartGlide(body, vx, vy) {
  const cap = 6;
  const sp = Math.hypot(vx, vy);
  if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
  if (Math.hypot(vx, vy) < 0.15 || REDUCED_MOTION.matches) return;
  let x = body.scrollLeft, y = body.scrollTop, t = performance.now();
  const step = (now) => {
    const dt = Math.max(0, now - t), k = 1 - Math.exp(-dt / GLIDE_MS), f = Math.exp(-dt / GLIDE_MS);
    t = now;
    x += vx * GLIDE_MS * k; y += vy * GLIDE_MS * k;
    vx *= f; vy *= f;
    const mx = body.scrollWidth - body.clientWidth, my = body.scrollHeight - body.clientHeight;
    x = clamp(x, 0, mx); y = clamp(y, 0, my);
    body.scrollLeft = x; body.scrollTop = y;
    if (x <= 0 || x >= mx) vx = 0; // stops at an edge
    if (y <= 0 || y >= my) vy = 0;
    if (!body.isConnected || Math.hypot(vx, vy) < 0.02) { chartGliding = 0; return; }
    chartGliding = requestAnimationFrame(step);
  };
  chartGliding = requestAnimationFrame(step);
}
window.addEventListener('mousemove', (e) => {
  const d = chartDrag;
  if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.moved && Math.hypot(dx, dy) < 4) return;
  if (!d.moved) { d.moved = true; document.body.classList.add('chart-dragging'); }
  d.body.scrollLeft = d.left - dx;
  d.body.scrollTop = d.top - dy;
  const now = performance.now();
  d.trail.push({ x: e.clientX, y: e.clientY, t: now });
  while (d.trail.length > 2 && now - d.trail[0].t > 100) d.trail.shift();
});
window.addEventListener('mouseup', () => {
  const d = chartDrag;
  chartDrag = null;
  if (!d?.moved) return;
  document.body.classList.remove('chart-dragging');
  // Moving when let go: glide on. Held still before letting go: stop.
  const now = performance.now(), a = d.trail[0], b = d.trail[d.trail.length - 1];
  if (now - b.t < 60 && b.t - a.t > 8) chartGlide(d.body, -(b.x - a.x) / (b.t - a.t), -(b.y - a.y) / (b.t - a.t));
  const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
});

// Click a chord in the chart: select it and light up its notes on the neck.
// id = null clears it. toggle: clicking the chord that is already shown clears it.
// bass: the bass note to show it with (a progression block's slash chord); left out = the root.
function selectChord(id, { reveal = false, toggle = false, quiet = false, bass } = {}) {
  // Clicking the chord already shown clears it.
  if (toggle && id === selectedChord && view === 'chord') id = null;
  const c = id ? findChord(id) : null;
  if (id && !c) return;
  const before = selectedChord;
  // A chord picked switches the neck to the Chord view; clearing it goes back to the Scale view.
  if (id) { if (view !== 'chord') revealShape = true; view = 'chord'; } else if (view === 'chord' || finder) view = 'scale';
  // Picking a chord leaves the chord finder; another chord (or none) drops the chord found and its Found column.
  const leaving = !!finder;
  finder = null;
  blockShape = null; // a progression block's own shape: showProgItem puts it back after this
  const dropFound = !!found && id !== found.id;
  if (dropFound) { found = null; userShape = null; }
  if (id !== selectedChord) selectedBass = null;
  if (bass !== undefined && id) selectedBass = bass;
  selectedChord = id;
  if (id) {
    if (reveal && !prefs.chartOpen) setChartOpen(true);
    if (reveal && !listed(c) && prefs.chordMode !== 'all') setChordMode('all');
  }
  if (dropFound || leaving) renderChart();
  if (reveal && id) document.querySelector(`#chart .chord[data-chord="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  drawBoard();
  renderTree();
  refreshCommands();
  if (quiet) return;
  if (!c) { if (before) status(`Showing all of ${shownKeyName()} again`); return; }
  const sh = prefs.shapeView ? shapeInfo(c)?.shape : null;
  status(`${cName(c)} = ${chordNotes(c)} (${chordPlace(c)}${!c.fits && !c.borrowed ? `: ${played(c.outside.map(pretty).join(', '))}` : ''}${state.capo ? `; ${capoText()}` : ''})`
    + (sh ? `: ${sh.label} (${shapeFrets(sh)}). ← → other shapes, ↑ ↓ bass note, Esc clears.` : ': lit up on the neck. ↑ ↓ bass note, Esc clears.'));
}

// ---------- Info panel (left, under the option tiles) ----------
// A plain, read-only readout of the current choice: nothing in it can be clicked, nothing is coloured.
// Sections: Key (notes over their intervals, steps, signature, relative key, chord count, a short description),
// Main chords (the diatonic triads over their numerals), Chord shown (if any), Instrument (strings, tuning, open strings).
const STEP_NAMES = { 1: 'H', 2: 'W', 3: 'W+H', 4: '2W' };
function renderTree() { renderInfo(); } // older name, still called from many places
function renderInfo() {
  const k = key(), t = tun(), i = inst();
  const rel = relativeKey(k), parent = parentMajor(k) || parentScale(k);
  const sec = (title, ...kids) => el('div', { class: 'info-sec' }, el('h4', {}, title), ...kids);
  const facts = (rows) => el('dl', { class: 'info-facts' }, rows.filter(Boolean).map(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]));
  // Two lines of text lined up in columns: a name on top, a small label under it (C over 1, Dm over ii…).
  const pairs = (items) => el('div', { class: 'info-pairs', style: `grid-template-columns: repeat(${items.length}, minmax(0, 1fr))` },
    items.map(([top, bottom]) => el('span', {}, el('b', {}, top), el('small', {}, bottom))));
  // Steps between the notes of the scale (W = whole step, H = half step), back up to the key note.
  const pcs = k.notes.map((n) => n.pc);
  const steps = pcs.map((pc, j) => STEP_NAMES[((pcs[(j + 1) % pcs.length] - pc) + 12) % 12] || '?').join(' ');
  const cols = chordColumns(false);
  const triads = cols.map((col) => col.chords.find((c) => c.diatonic === 'triad')).filter(Boolean);
  const fitCount = cols.reduce((n, c) => n + c.chords.filter((x) => x.fits).length, 0);

  const out = [
    sec(`Key: ${keyName()}`, pairs(k.notes.map((n) => [pretty(n.name), pretty(n.iv)])), facts([
      ['Steps', steps],
      ['Key signature', signature(k) ? pretty(signature(k)) : 'none'],
      rel ? [`Relative ${rel.scale.quality === 'minor' ? 'minor' : 'major'}`, pretty(rel.name)] : null,
      parent && k.scale.mode !== 1 ? ['Same notes as', pretty(parent.name)] : null,
      ['Chords that fit', String(fitCount)],
      prefs.borrowed ? ['Borrowed from', parName()] : null,
      (() => { const r = view === 'scale' && posInfo(); return r?.pos ? ['Position', `${r.idx + 1} of ${r.list.length} (${posName(r)}), frets ${r.pos.lo}–${r.pos.hi}`] : null; })(),
    ]), el('p', { class: 'info-sub' }, scaleHint(k))),
    triads.length ? sec(asPlayed() ? `Main chords, as played (${shownKeyName()})` : 'Main chords', pairs(triads.map((c) => [cName(c), c.roman]))) : null,
  ];
  const chord = shownChord();
  if (chord) {
    const sh = prefs.shapeView ? shapeInfo(chord)?.shape : null;
    out.push(sec('Chord shown', facts([
      ['Chord', `${cName(chord)} (${played(pretty(chord.root))} ${chord.type.name})`],
      ['Notes', chordNotes(chord)],
      ['Intervals', chord.notes.map((n) => pretty(n.iv)).join(' ')],
      ['In the key', chord.roman ? `${chord.roman}, built on note ${chord.place}` : chord.fits ? 'yes' : chord.borrowed ? `borrowed: ${chord.broman} in ${shownParName()}` : `no: ${played(chord.outside.map(pretty).join(', '))} outside`],
      ['Bass', played(chord.bass ? `${pretty(chord.bass.name)} (${chord.bassLabel})` : `${pretty(chord.root)} (root position)`)],
      sh ? ['Shape', `${sh.label}: ${shapeFrets(sh)}`] : null,
      prefs.chordFeel && chordFeel(chord.type.id) ? ['Feel', chordFeel(chord.type.id).desc] : null,
    ])));
  }
  // Chord finder: what the notes held are.
  if (finder) {
    const r = finderPicked(), notes = finderNotes(), list = finderResults();
    const c = r?.chord;
    out.push(sec('Chord found', facts([
      ['Chord', c ? `${cName(c)} (${played(pretty(c.root))} ${c.type.name})` : notes.length ? 'Unknown chord' : '–'],
      ['Notes held', notes.length ? played([...new Set([...notes].sort((a, b) => a.pitch - b.pitch).map((n) => pretty(noteNameIn(n.pc))))].join(' ')) : 'none'],
      c ? ['Intervals', c.notes.filter((n) => notes.some((x) => x.pc === n.pc)).map((n) => pretty(n.iv)).join(' ')] : null,
      c && r.missing.length ? ['Left out', r.missing.map((iv) => intervalName(iv)).join(', ')] : null,
      c ? ['In the key', c.roman ? `${c.roman}, built on note ${c.place}` : c.fits ? 'yes' : c.borrowed ? `borrowed: ${c.broman} in ${shownParName()}` : `no: ${played(c.outside.map(pretty).join(', '))} outside`] : null,
      c ? ['Bass', played(c.bass ? `${pretty(c.bass.name)} (${c.bassLabel})` : `${pretty(c.root)} (root position)`)] : null,
      ['Frets', `${fretsText(finder.frets)}${state.capo ? `, ${capoText()}` : ''}`],
      list.length > 1 ? ['Also', list.filter((x, j) => j !== finderPick).slice(0, 4).map((x) => cName(x.chord)).join(', ')] : null,
      c && prefs.chordFeel && chordFeel(c.type.id) ? ['Feel', chordFeel(c.type.id).desc] : null,
    ])));
  }
  // Open strings: low to high, and which of them are notes of the key.
  const open = t.strings.map(pretty);
  const inKeyOpen = t.strings.filter((sname) => k.byPc.get(noteToPc(sname)));
  const short = t.starts.map((st, j) => st ? `${pretty(t.strings[j])} from fret ${st}` : null).filter(Boolean);
  out.push(sec('Instrument', facts([
    ['Instrument', i.name],
    ['Strings', `${i.strings}${i.courses ? ' pairs' : ''}, ${i.frets} frets`],
    ['Tuning', tName(t)],
    ['Open strings', open.join(' ')],
    state.capo ? ['Capo', `fret ${state.capo}: ${soundingNotes()}`] : null,
    state.capo ? ['Names', asPlayed() ? `as played (${shownKeyName()})` : 'real (as they sound)'] : null,
    ['In the key', inKeyOpen.length === t.strings.length ? `all ${t.strings.length}` : inKeyOpen.length ? `${inKeyOpen.map(pretty).join(' ')} (${inKeyOpen.length} of ${t.strings.length})` : 'none'],
    short.length ? ['Short string', short.join(', ')] : null,
  ])));
  $('info').replaceChildren(...out.filter(Boolean));
}


function scaleHint(k) {
  const s = k.scale;
  if (s.mode) return `Mode ${s.mode} of the major scale: ${pretty(k.rootName)} ${s.name} uses the notes of ${pretty(parentMajor(k).name)}, starting from ${pretty(k.rootName)}.`;
  return {
    major: 'Seven notes, the happy-sounding scale most songs are in.',
    minor: 'Seven notes, the sad-sounding scale. Same notes as its relative major.',
    harmonic: 'Natural minor with a raised 7th, for a strong pull back to the key note.',
    melodic: 'Natural minor with a raised 6th and 7th (the jazz form, same going up and down).',
    majpent: 'Five notes: the major scale without its 4th and 7th. Hard to play a wrong note.',
    minpent: 'Five notes: the natural minor without its 2nd and 6th. The rock and blues workhorse.',
    blues: 'Minor pentatonic plus the ♭5 "blue note".',
    majblues: 'Major pentatonic plus the ♭3 "blue note": country and bluesy major.',
    lyddom: 'Major with a ♯4 and a ♭7: bright but bluesy. Over dominant 7th chords in jazz and fusion.',
    bebopdom: 'Mixolydian with an extra major 7th passing note, so the chord notes land on the beat.',
    bebopmaj: 'Major with an extra ♯5 passing note, so the chord notes land on the beat.',
    wholetone: 'Six notes, all a whole step apart: dreamy and floating, no pull to any note.',
    dimwh: 'Eight notes, whole step then half step: over diminished 7th chords.',
    dimhw: 'Eight notes, half step then whole step: over dominant 7th chords with ♭9 and ♯9.',
    phrygdom: 'Phrygian with a major 3rd: Spanish, flamenco and Middle-Eastern sounding; metal too.',
    hungarian: 'Harmonic minor with a ♯4: dark, dramatic, Gypsy-jazz and Eastern European.',
    dblharm: 'Two augmented 2nds (♭2 to 3, ♭6 to 7): the "Arabic" or Byzantine scale.',
    hirajoshi: 'Five notes, Japanese: calm and slightly sad, koto music.',
    insen: 'Five notes, Japanese (In or Miyako-bushi): haunting, with half steps.',
    iwato: 'Five notes, Japanese: very dark, with ♭2 and ♭5.',
    yo: 'Five notes, Japanese folk scale with no half steps: open and bright.',
  }[s.id] || '';
}

// ---------- Right strip ----------
// The thin strip at the right edge stays (user's choice) but holds no panels any more: Roadmap, Key Properties and
// Chord Shapes were dropped on 2026-12-03.
function buildTaskStrip() { $('taskstrip').replaceChildren(); }

// ---------- Status bar and title ----------
let statusTimer = null;
function status(msg) {
  $('status-msg').textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('status-msg').textContent = ''; }, 4000);
}

function updateStatusbar() {
  $('stat-instrument').textContent = inst().name;
  $('stat-tuning').textContent = `${tun().name} (${tuningNotes()})${state.capo ? `, ${capoText()}` : ''}`;
  $('stat-key').textContent = keyName();
}

function updateTitle() {
  const t = `${keyName()} — ${inst().name}, ${tun().name}${state.capo ? `, ${capoText()}` : ''}`;
  $('doc-name').textContent = t;
  call('set_title', `${docs.length ? `${docName()} — ` : ''}ChordaKey`);
}

// ---------- Command search ----------
let searchHits = [];
let searchIndex = 0;

function renderSearch() {
  const q = $('search-input').value.trim().toLowerCase();
  const box = $('search-results');
  if (!q) { box.hidden = true; return; }
  searchHits = Object.keys(CMD).filter((id) => `${CMD[id].label} ${CMD[id].tip}`.toLowerCase().includes(q)).slice(0, 12);
  searchIndex = clamp(searchIndex, 0, Math.max(searchHits.length - 1, 0));
  box.replaceChildren(...(searchHits.length
    ? [el('div', { class: 'heading' }, 'Commands'), ...searchHits.map((id, i) => {
      const c = CMD[id];
      return el('button', { class: `item${i === searchIndex ? ' active' : ''}`, disabled: !cmdEnabled(c), onclick: () => runSearchHit(i) },
        el('span', { class: 'check' }), ico(c.icon, 16), el('span', { class: 'label' }, c.label), c.soon ? el('span', { class: 'sub' }, `(${c.soon})`) : null);
    })]
    : [el('div', { class: 'empty' }, 'No matching commands.')]));
  box.hidden = false;
}

function runSearchHit(i) {
  const id = searchHits[i];
  if (!id) return;
  $('search-results').hidden = true;
  $('search-input').value = '';
  $('search-input').blur();
  runCmd(id);
}

$('search-input').addEventListener('input', () => { searchIndex = 0; renderSearch(); });
$('search-input').addEventListener('focus', renderSearch);
$('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); searchIndex = Math.min(searchIndex + 1, searchHits.length - 1); renderSearch(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); searchIndex = Math.max(searchIndex - 1, 0); renderSearch(); }
  else if (e.key === 'Enter') { e.preventDefault(); runSearchHit(searchIndex); }
  else if (e.key === 'Escape') { $('search-results').hidden = true; $('search-input').blur(); }
});

// ---------- Layout: splitter, tabs, chart resize ----------
function dragResize(handle, onMove, onEnd) {
  handle.addEventListener('mousedown', (e) => {
    if (e.target !== handle) return;
    e.preventDefault();
    const move = (ev) => onMove(ev);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); onEnd?.(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}
dragResize($('splitter'), (e) => {
  if (prefs.sidebarHidden) return;
  const r = $('sidebar').getBoundingClientRect();
  prefs.sidebarWidth = clamp(prefs.panelSide === 'right' ? r.right - e.clientX : e.clientX - r.left, 220, 560);
  $('sidebar').style.width = `${prefs.sidebarWidth}px`;
}, () => setPrefs({}));
$('splitter-grip').addEventListener('click', () => { setPrefs({ sidebarHidden: !prefs.sidebarHidden }); applyLayoutPrefs(); });
// The chart can only be lifted until the neck would need a vertical scrollbar (sizeBoard works out how far).
let paneLimits = { chartMax: MAX_CHART, progMax: MAX_CHART };
// The splitter over the chart (like the side panel's, turned sideways): drag it to resize the chart, click its
// grip to open or close the chart.
// It resizes the chart, or Progressions when the chart is off.
$('chart-splitter').addEventListener('mousedown', () => { paneLimits = sizeBoard(); }, true);
dragResize($('chart-splitter'), (e) => {
  if (prefs.chartOpen) {
    prefs.chartHeight = clamp($('chart-pane').getBoundingClientRect().bottom - e.clientY, MIN_CHART, paneLimits.chartMax);
    $('chart-pane').style.height = `${prefs.chartHeight}px`;
  } else if (prefs.progOpen) {
    prefs.progHeight = clamp($('prog-pane').getBoundingClientRect().bottom - e.clientY, MIN_PROG, paneLimits.progMax);
    $('prog-pane').style.height = `${prefs.progHeight}px`;
  }
}, () => setPrefs({}));
// The splitter between the chart and Progressions: resizes Progressions (the chart gives way when the neck needs it).
$('prog-splitter').addEventListener('mousedown', () => { paneLimits = prefs.boardOpen !== false ? sizeBoard() : null; }, true);
dragResize($('prog-splitter'), (e) => {
  if (!prefs.progOpen) return;
  const max = paneLimits ? paneLimits.progMax : $('graphics').clientHeight - $('prog-splitter').offsetHeight - chartHeadH();
  prefs.progHeight = clamp($('prog-pane').getBoundingClientRect().bottom - e.clientY, MIN_PROG, Math.min(max, MAX_CHART));
  $('prog-pane').style.height = `${prefs.progHeight}px`;
  if (paneLimits) sizeBoard();
}, () => setPrefs({}));
$('chart-grip').addEventListener('click', () => setChartOpen(!prefs.chartOpen));
$('prog-grip').addEventListener('click', () => setProgOpen(!prefs.progOpen));
for (const t of document.querySelectorAll('.model-tab')) t.addEventListener('click', () => pickBottomTab(t.dataset.tab));
for (const t of document.querySelectorAll('.side-tab')) {
  t.innerHTML = `${icon('treeTab', 14)}<span>${t.dataset.label}</span>`;
}

// ---------- Keyboard ----------
document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') {
    if (!$('modal-backdrop').hidden) { closeModal(undefined); return; }
    if (menuState) { closeMenu(); return; }
    if (filterPop) { closeFilterPop(); return; }
    if (isTyping(e.target) && e.target.type !== 'radio') return;
    if (progPlay) { stopProgPlay(); status('Stopped'); return; }
    if (progPick.size) { setPick(new Set()); status('Selection cleared'); return; }
    if (finder) { setFinder(false); return; }
    if (selectedChord) { selectChord(null); return; }
    if (view === 'chord') setView('scale');
    return;
  }
  // Project shortcuts (and Ctrl+P): never the browser's own (print, save page…), even while a dialog is open.
  const projectKey = ctrl && !e.altKey && ['n', 'o', 's', 'w', 'p'].includes(k);
  if (projectKey || (ctrl && e.key === 'Tab')) e.preventDefault();
  if (!$('modal-backdrop').hidden) return;
  if (ctrl && k === 'f') { e.preventDefault(); $('search-input').focus(); return; }
  if (ctrl && e.key === 'Tab') { runCmd(e.shiftKey ? 'prevDoc' : 'nextDoc'); return; }
  if (projectKey) {
    if (k !== 'p') runCmd(k === 'n' ? 'newDoc' : k === 'o' ? 'openDoc' : k === 's' ? (e.shiftKey ? 'saveDocAs' : 'saveDoc') : 'closeDoc');
    return;
  }
  if (isTyping(e.target) && e.target.type !== 'radio') return;
  if (ctrl && !e.shiftKey && k === 'a' && progFocus && state.prog.length) { e.preventDefault(); pickAll(); return; }
  if (ctrl && !e.shiftKey && k === 'z') { e.preventDefault(); runCmd('undo'); return; }
  if (ctrl && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); runCmd('redo'); return; }
  if (e.key === 'F1') { e.preventDefault(); runCmd('shortcuts'); }
  else if (e.key === 'F2' && !ctrl && !e.altKey) { e.preventDefault(); if (prefs.progOpen) runCmd('progRenameSection'); }
  else if (!ctrl && !e.altKey) {
    // Space: stops the progression while it plays; plays it after a click in the Progressions pane; else the view.
    if (e.key === ' ' && !e.repeat) { e.preventDefault(); runCmd(progPlay || (progFocus && state.prog.length) ? 'progPlay' : e.shiftKey && (view === 'chord' || finder) ? 'playArp' : 'playView'); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && progFocus && progPick.size) removePicked();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && progFocus && state.prog[progSel]) removeProg(progSel);
    else if (k === 'a') runCmd('progAdd');
    else if (k === 'g') runCmd('progGenerate');
    else if (e.key === ' ') e.preventDefault();
    else if (k === 'c') runCmd('chordChart');
    else if (k === 'l') runCmd('lefty');
    else if (k === 'w') runCmd(prefs.wood === 'rosewood' ? 'woodMaple' : 'woodRosewood');
    else if (k === 'n') runCmd('labelNames');
    else if (k === 'i') runCmd('labelIntervals');
    else if (k === 'd') runCmd('labelDegrees');
    else if (k === 'e') runCmd(prefs.chordMode === 'all' ? 'chordsFit' : 'chordsAll');
    // S / K: the Scale and Find Chord views. F / P: the Chord / Scale view, then (pressed again) its other choice.
    else if (k === 's') runCmd('viewScale');
    else if (k === 'k') runCmd(finder ? 'viewScale' : 'viewFind');
    else if (k === 'f') runCmd(view === 'chord' && prefs.shapeView ? 'shapeAll' : 'shapeOne');
    else if (k === 'p') runCmd(view === 'scale' && prefs.scalePos ? 'posWhole' : 'posOn');
    else if (k === 'm') runCmd(prefs.chordFeel ? 'chordNotes' : 'chordFeel');
    else if (finder && e.key === 'Enter' && !e.target.closest?.('button')) { e.preventDefault(); runCmd('finderShow'); }
    else if (finder && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); setFinderPick(finderPick + (e.key === 'ArrowRight' ? 1 : -1)); }
    else if (e.key === 'ArrowRight' && view === 'chord') { e.preventDefault(); runCmd('nextShape'); }
    else if (e.key === 'ArrowLeft' && view === 'chord') { e.preventDefault(); runCmd('prevShape'); }
    else if (e.key === 'ArrowRight' && view === 'scale' && prefs.scalePos) { e.preventDefault(); runCmd('nextPos'); }
    else if (e.key === 'ArrowLeft' && view === 'scale' && prefs.scalePos) { e.preventDefault(); runCmd('prevPos'); }
    else if (e.key === 'ArrowDown' && shownChord()) { e.preventDefault(); runCmd('nextBass'); }
    else if (e.key === 'ArrowUp' && shownChord()) { e.preventDefault(); runCmd('prevBass'); }
    else if (k === 'b') runCmd('chordsBorrowed');
    else if (k === 'v') runCmd('chordsFav');
    else if (e.key === '*') runCmd('favChord');
    else if (e.key === '.') runCmd('capoUp');
    else if (e.key === ',') runCmd('capoDown');
    else if (k === 'r') runCmd('randomKey');
    else if (e.key === ']') runCmd('keyUp');
    else if (e.key === '[') runCmd('keyDown');
    else if (e.key === '+' || e.key === '=') runCmd('zoomIn');
    else if (e.key === '-' || e.key === '_') runCmd('zoomOut');
  }
});
window.addEventListener('blur', closeMenu);
window.addEventListener('error', (e) => status(`Error: ${e.message}`));

// ---------- Phone layout (the web version on a phone, 2026-12-13) ----------
// Agreed with the user: the neck always runs along the phone's long side. Held upright it runs down the screen (nut at
// the top, low string on the left; the drawing is turned with CSS, see neckTurn), with the chosen panel beside it on
// the right; turned sideways it runs across, with the panel on the right. The panel shows one of Setup (the option
// tiles + Info), Chords (the chart) or Progressions, picked in a tab bar at the bottom. The title bar shrinks to a menu
// button (every menu inside), the project's name (a menu of the open projects and the File commands), undo and redo.
// Touch: a swipe on the neck scrolls it (pointer events), press and hold = right-click (synthesised contextmenu).
// The DOM is rearranged once at start (setupPhone); the desktop layout is never touched when PHONE is false.
const PHONE_TABS = [
  { id: 'setup', label: 'Setup', icon: 'key' },
  { id: 'chart', label: 'Chords', icon: 'chart' },
  { id: 'prog', label: 'Progressions', icon: 'progression' },
];
let phoneTab = 'chart';
const phoneUpright = () => PHONE && innerHeight > innerWidth;
// How far the neck drawing is turned (degrees): upright on a phone, 90 (nut at the top, low string on the left) or,
// left-handed, -90 (nut at the top, low string on the right, like a mirrored chord chart). Otherwise 0.
const neckTurn = () => (phoneUpright() ? (prefs.lefty ? -90 : 90) : 0);

function setupPhone() {
  document.body.classList.add('phone');
  // Every pane is shown (the tab bar picks which one is in view); these are this device's own prefs.
  Object.assign(prefs, { boardOpen: true, chartOpen: true, progOpen: true, sidebarHidden: false });
  phoneTab = PHONE_TABS.some((t) => t.id === prefs.phoneTab) ? prefs.phoneTab : 'chart';
  // The panel beside the neck holds the side panel, the chart and Progressions; the caption goes under both.
  const panel = el('div', { id: 'phone-panel' });
  panel.append($('sidebar'), $('chart-pane'), $('prog-pane'));
  $('neck-area').after(panel);
  $('viewport').append($('board-caption'));
  // Title bar: a menu button first, the project's name in the middle.
  const menuBtn = el('button', { id: 'phone-menu', class: 'icon-btn', 'aria-label': 'Menu', html: icon('menu', 20) });
  menuBtn.addEventListener('click', () => {
    if (menuState?.anchor === menuBtn) { closeMenu(); return; }
    openMenu(menuBtn, MENUS.map((m) => ({ label: m.label, run: () => setTimeout(() => openMenu(menuBtn, m.items), 0) })));
  });
  const docBtn = el('button', { id: 'phone-doc' });
  docBtn.addEventListener('click', () => {
    if (menuState?.anchor === docBtn) { closeMenu(); return; }
    openMenu(docBtn, [{ heading: 'Open projects' },
      ...docs.map((d, i) => ({ label: `${docName(d)}${isDirty(d) ? ' •' : ''}`, checked: i === activeDoc, run: () => switchDoc(i) })),
      '-', 'newDoc', 'openDoc', '-', 'saveDoc', 'saveDocAs', 'renameDoc', '-', 'closeDoc', 'closeOtherDocs', '-', 'syncNow', 'syncSettings']);
  });
  $('titlebar').prepend(menuBtn);
  $('doc-title').append(docBtn); // #doc-name stays (updateTitle writes it) but is hidden on a phone
  // Shorter words on the view switches, so the row above the neck fits a phone's width.
  Object.assign(CMD.viewFind, { short: 'Find' });
  Object.assign(CMD.posWhole, { short: 'Whole' });
  Object.assign(CMD.shapeOne, { short: 'Shape' });
  Object.assign(CMD.shapeAll, { short: 'All' });
  // The tab bar at the bottom.
  const bar = el('nav', { id: 'phone-tabs' }, PHONE_TABS.map((t) =>
    el('button', { class: 'phone-tab', 'data-tab': t.id, onclick: () => setPhoneTab(t.id) }, ico(t.icon, 20), el('span', {}, t.label))));
  $('bottom').prepend(bar);
  // The bottom-pane commands pick a tab instead of switching panes on and off.
  CMD.chordChart.run = () => setPhoneTab('chart');
  CMD.progressions.run = () => setPhoneTab('prog');
  CMD.fretboardPane.run = () => {};
  orientPhone();
  // Turning the phone: lay the neck out the other way (redraw it turned or not).
  let turned = neckTurn();
  window.addEventListener('resize', () => {
    orientPhone();
    if (neckTurn() !== turned) { turned = neckTurn(); boardView = { scale: 0, lefty: null }; drawBoard(); }
  });
  startLongPress();
}
function orientPhone() {
  document.body.dataset.orient = phoneUpright() ? 'upright' : 'sideways';
}
function setPhoneTab(id) {
  phoneTab = id;
  if (prefs.phoneTab !== id) setPrefs({ phoneTab: id });
  showPhoneTab();
  if (id === 'chart') renderChart();
  if (id === 'prog') renderProg();
}
function showPhoneTab() {
  if (!PHONE) return;
  $('sidebar').hidden = phoneTab !== 'setup';
  $('chart-pane').hidden = phoneTab !== 'chart';
  $('prog-pane').hidden = phoneTab !== 'prog';
  for (const b of document.querySelectorAll('.phone-tab')) b.classList.toggle('on', b.dataset.tab === phoneTab);
}
function renderPhoneDoc() {
  const b = $('phone-doc');
  if (b) b.replaceChildren(...[el('span', { class: 'pd-name' }, docName()), isDirty() && el('span', { class: 'pd-dot' }, '•'), el('span', { class: 'pd-caret', html: DOWN_ARROW })].filter(Boolean));
}

// The neck on a phone: it fills the width of its column (upright: its strings across the column) or the height of
// its row (sideways), and scrolls along its length. Upright, #board-wrap keeps its own unturned box (length × width)
// and is turned with a CSS transform, so the scrolling code works along the neck as it does on a computer.
const UPRIGHT_FRETS = 3;
function sizePhoneBoard() {
  const wrap = $('board-wrap'), svg = $('board'), area = $('neck-area');
  const unitsH = svg.viewBox.baseVal?.height;
  const turn = neckTurn();
  if (!unitsH) return { chartMax: MAX_CHART, progMax: MAX_CHART };
  const pad = 7; // the scroller's padding across the neck (CSS)
  // Upright, the neck runs down the full width of the screen above the panel (user, 2026-12-14).
  const along = turn ? area.clientHeight : area.clientWidth, across = turn ? area.clientWidth : area.clientHeight;
  if (!along || !across) return { chartMax: MAX_CHART, progMax: MAX_CHART };
  wrap.style.width = turn ? `${along}px` : '';
  wrap.style.height = turn ? `${across}px` : '';
  wrap.style.transform = turn === 90 ? `translateX(${across}px) rotate(90deg)` : turn === -90 ? `translateY(${along}px) rotate(-90deg)` : '';
  wrap.classList.toggle('turned', !!turn);
  // Upright it also shows at least the nut + UPRIGHT_FRETS frets (so it may be narrower than the screen).
  const scale = clamp(Math.min((across - pad) / unitsH, turn ? along / boardWidth(UPRIGHT_FRETS) : Infinity), 0.45, 1.5);
  // A neck narrower than the screen (capped at 1.5×) sits in the middle of it.
  const spare = turn ? Math.max(0, across - pad - unitsH * scale) : 0;
  wrap.style.paddingTop = turn ? `${4 + Math.floor(spare / 2)}px` : '';
  wrap.style.paddingBottom = turn ? `${3 + Math.ceil(spare / 2)}px` : '';
  const old = boardView;
  let from = null;
  if (old.scale && old.lefty === prefs.lefty && old.turn === turn) {
    from = (prefs.lefty ? wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft : wrap.scrollLeft) / old.scale;
  }
  svg.style.width = `${Math.round(boardWidth(neckFrets()) * scale)}px`;
  const max = wrap.scrollWidth - wrap.clientWidth;
  const off = from == null ? 0 : from * scale;
  stopSmoothScroll();
  wrap.scrollLeft = prefs.lefty ? max - off : off;
  boardView = { scale, lefty: prefs.lefty, turn };
  updateNeckFade();
  return { chartMax: MAX_CHART, progMax: MAX_CHART };
}

// Press and hold (touch) = right-click: after LONG_PRESS ms without moving, a contextmenu event goes to what is under
// the finger, so every right-click menu (favourite a chord, a progression block's menu…) works on a phone. The mouse
// events and the click that follow the finger lifting are swallowed, so the menu that opened stays open.
const LONG_PRESS = 500;
function startLongPress() {
  let lp = null, fired = false, swallowUntil = 0;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !e.isPrimary) return;
    clearTimeout(lp?.timer);
    const target = e.target, x = e.clientX, y = e.clientY;
    lp = { x, y, timer: setTimeout(() => {
      lp = null;
      fired = true;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2, buttons: 2, view: window }));
    }, LONG_PRESS) };
  }, true);
  const cancel = (e) => {
    if (lp && (e.type !== 'pointermove' || Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10)) { clearTimeout(lp.timer); lp = null; }
    if (fired && e.type !== 'pointermove') { fired = false; swallowUntil = performance.now() + 450; }
  };
  for (const t of ['pointermove', 'pointerup', 'pointercancel']) document.addEventListener(t, cancel, true);
  // On the window, in the capture phase: before any of the page's own listeners (several sit on document).
  const swallow = (e) => { if (fired || performance.now() < swallowUntil) { e.stopImmediatePropagation(); e.preventDefault(); } };
  for (const t of ['mousedown', 'mouseup', 'click']) window.addEventListener(t, swallow, true);
}

// ---------- Start ----------
async function start() {
  await apiReady();
  if (WEB) { webApi.start(); delete CMD.projectsFolder; } else { delete CMD.syncNow; delete CMD.syncSettings; }
  config = await call('get_config');
  try {
    const p = await call('get_prefs');
    if (p.ok) {
      // The bottom tabs became three on/off toggles (2026-12-06): all on the first time (user).
      if (!('boardOpen' in p.prefs)) Object.assign(p.prefs, { boardOpen: true, chartOpen: true, progOpen: true });
      Object.assign(prefs, p.prefs);
    }
  } catch { /* first run */ }
  prefs.frets = DEFAULT_FRETS;
  delete prefs.sideTab; delete prefs.ribbonTab; delete prefs.ribbonCollapsed;
  if (!['names', 'intervals', 'degrees'].includes(prefs.labels)) prefs.labels = 'names';
  if (!['fit', 'all'].includes(prefs.chordMode)) prefs.chordMode = 'fit';
  prefs.shapeView = prefs.shapeView !== false;
  prefs.chordFeel = prefs.chordFeel === true;
  prefs.borrowed = prefs.borrowed === true;
  setCustomTunings(prefs.customTunings);
  prefs.customTunings = customTunings(); // drops any broken entry
  setCustomChords(prefs.customChords); // before the chart filter and the projects, which may name a saved chord
  prefs.customChords = customChords();
  prefs.favorites = Array.isArray(prefs.favorites) ? [...new Set(prefs.favorites.filter((id) => typeof id === 'string' && /^\d+:/.test(id)))] : [];
  prefs.favCol = prefs.favCol === true;
  { const h = prefs.chartHide || {}; const list = (v, ok) => (Array.isArray(v) ? v.filter((x) => ok.includes(x)) : []);
    prefs.chartHide = { kinds: list(h.kinds, chordKinds()), moods: list(h.moods, FEEL_MOODS.map((m) => m.id)) }; }
  prefs.chartMain = prefs.chartMain === true;
  if (prefs.chartSort !== 'feel') prefs.chartSort = 'usual';
  delete prefs.favOnly;
  if (prefs.capoNames !== 'played') prefs.capoNames = 'real';
  prefs.scalePos = prefs.scalePos === true;
  if (!['box', 'nps'].includes(prefs.posSystem)) prefs.posSystem = 'box';
  delete prefs.showHand; // the hand was dropped
  delete prefs.realNeck; // the simple neck was dropped
  delete prefs.taskPinned; // the task panes were dropped
  if (!['maple', 'rosewood'].includes(prefs.wood)) prefs.wood = 'maple';
  prefs.sound = prefs.sound !== false;
  if (typeof prefs.volume === 'string') prefs.volume = OLD_VOLUMES[prefs.volume] ?? 0.6;
  prefs.volume = Number.isFinite(prefs.volume) ? clamp(prefs.volume, 0, 1) : 0.6;
  if (!(prefs.playSpeed in SPEEDS)) prefs.playSpeed = 'medium';
  prefs.progBpm = Number.isFinite(prefs.progBpm) ? clamp(Math.round(prefs.progBpm), MIN_BPM, MAX_BPM) : 90;
  prefs.progLoop = prefs.progLoop !== false;
  prefs.progLen = prefs.progLen === 8 ? 8 : 4;
  prefs.prog7ths = prefs.prog7ths === true;
  for (const k of ['progAdv', 'progClick', 'progCount']) prefs[k] = prefs[k] === true;
  if (prefs.boardOpen === false && !prefs.chartOpen && !prefs.progOpen) prefs.boardOpen = true; // never an empty window
  if (PHONE) setupPhone();
  delete prefs.soundSet; // the instrument picks the sound now
  audio.setVolume(prefs.volume);
  audio.setMuted(!prefs.sound);
  const gone = await restoreDocs(prefs.session);
  $('version').textContent = `ChordaKey ${config.version}`;
  buildTitlebar();
  buildTaskStrip();
  applyLayoutPrefs();
  applyDisplay();
  renderOptions();
  renderTree();
  renderChart();
  renderProg();
  updateStatusbar();
  updateTitle();
  renderDocTabs();
  $('doc-tabs').addEventListener('wheel', (e) => { if (e.deltaY) { e.preventDefault(); $('doc-tabs').scrollLeft += e.deltaY; } }, { passive: false });
  status('Ready');
  if (gone.length) {
    showModal({ title: 'Project Not Found', iconName: 'warning', width: 460, body: el('div', {},
      el('p', {}, `${gone.map((g) => `“${g}”`).join(', ')} ${gone.length > 1 ? 'are' : 'is'} no longer in the Projects folder (moved, renamed or deleted).`),
      el('p', {}, 'Its setup is kept in an untitled tab: save it again with Ctrl+S.')) });
  }
  document.body.dataset.ready = '1';
  preloadSound();
  if (WEB) webApi.startSync({ before: flushAll, pulled: applyPulledLibrary, after: afterSync });
  if (DEV) window.__ck = { audio, scaleSoundNotes, chordSoundNotes, pitchAt, soundSet, // for testing in a browser
    get state() { return state; }, get view() { return view; }, get found() { return found; }, get progSel() { return progSel; },
    shapeInfo, shownChord, progCandidate, strumOf, strokes, startBeats, playRange, setScope, itemFrets, progItemNotes, resolveItem, setState, setShape, showProgItem, runCmd, finderClick, setFinder, showFound, selectChord, setBass };
}

start();
