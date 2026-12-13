// Music theory: notes, scales, tunings. No drawing and no page code here.
//
// Notes are pitch classes 0–11 (C = 0). Names are spelled for the key: F major shows Bb, not A#;
// E major shows G#. Every note of a scale is tied to a scale degree (1–7), which fixes its letter,
// so a 7-note scale uses each letter once. Pentatonics and blues borrow the letters of their parent scale.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11]; // semitones of degrees 1–7 in the major scale

// The name used for a key note when both spellings need the same number of sharps/flats.
export const DEFAULT_ROOT = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const ACC = { '': 0, '#': 1, '##': 2, b: -1, bb: -2 };
const ACC_TEXT = { 0: '', 1: '#', 2: '##', '-1': 'b', '-2': 'bb' };

export function noteToPc(name) {
  const m = /^([A-G])(#{0,2}|b{0,2})$/.exec(name);
  if (!m) throw new Error(`Not a note name: ${name}`);
  return (LETTER_PC[LETTERS.indexOf(m[1])] + ACC[m[2]] + 12) % 12;
}

// '1' → 0, 'b3' → 3, '#4' → 6, '9' → 14, '13' → 21. Returns { degree (1–7, or 9/11/13 for a chord's extensions), semis }.
function parseInterval(iv) {
  const m = /^(bb|b|#|)(\d+)$/.exec(iv);
  const degree = Number(m[2]);
  return { degree, semis: MAJOR_STEPS[(degree - 1) % 7] + (degree > 7 ? 12 : 0) + ACC[m[1]] };
}

// The name of pitch class `pc` written on letter index `li` (0 = C … 6 = B), or null if that needs more than a double sharp/flat.
function nameOnLetter(pc, li) {
  let acc = ((pc - LETTER_PC[li]) % 12 + 12) % 12;
  if (acc > 6) acc -= 12;
  return Math.abs(acc) > 2 ? null : LETTERS[li] + ACC_TEXT[acc];
}

// A note name moved by `semis` half steps and `letters` letters, keeping its spelling in step with the key
// (A → G for a capo on fret 2 in A Major: -2 half steps, -1 letter). Plain names in and out (C#, Bb).
export function shiftName(name, semis, letters) {
  const pc = ((noteToPc(name) + semis) % 12 + 12) % 12;
  const li = ((LETTERS.indexOf(name[0]) + letters) % 7 + 7) % 7;
  return nameOnLetter(pc, li) || DEFAULT_ROOT[pc];
}

// ---------- Scales ----------
// Each scale: intervals from the key note. `relative` names the relative major/minor where there is one.
export const SCALES = [
  { id: 'major', name: 'Major', group: 'Major and minor', iv: ['1', '2', '3', '4', '5', '6', '7'], quality: 'major' },
  { id: 'minor', name: 'Natural Minor', group: 'Major and minor', iv: ['1', '2', 'b3', '4', '5', 'b6', 'b7'], quality: 'minor' },
  { id: 'harmonic', name: 'Harmonic Minor', group: 'Major and minor', iv: ['1', '2', 'b3', '4', '5', 'b6', '7'] },
  { id: 'melodic', name: 'Melodic Minor', group: 'Major and minor', iv: ['1', '2', 'b3', '4', '5', '6', '7'] },
  { id: 'ionian', name: 'Ionian', group: 'Modes', iv: ['1', '2', '3', '4', '5', '6', '7'], same: 'Major', mode: 1 },
  { id: 'dorian', name: 'Dorian', group: 'Modes', iv: ['1', '2', 'b3', '4', '5', '6', 'b7'], mode: 2 },
  { id: 'phrygian', name: 'Phrygian', group: 'Modes', iv: ['1', 'b2', 'b3', '4', '5', 'b6', 'b7'], mode: 3 },
  { id: 'lydian', name: 'Lydian', group: 'Modes', iv: ['1', '2', '3', '#4', '5', '6', '7'], mode: 4 },
  { id: 'mixolydian', name: 'Mixolydian', group: 'Modes', iv: ['1', '2', '3', '4', '5', '6', 'b7'], mode: 5 },
  { id: 'aeolian', name: 'Aeolian', group: 'Modes', iv: ['1', '2', 'b3', '4', '5', 'b6', 'b7'], same: 'Natural Minor', mode: 6 },
  { id: 'locrian', name: 'Locrian', group: 'Modes', iv: ['1', 'b2', 'b3', '4', 'b5', 'b6', 'b7'], mode: 7 },
  { id: 'majpent', name: 'Major Pentatonic', group: 'Pentatonic and blues', iv: ['1', '2', '3', '5', '6'], quality: 'major' },
  { id: 'minpent', name: 'Minor Pentatonic', group: 'Pentatonic and blues', iv: ['1', 'b3', '4', '5', 'b7'], quality: 'minor' },
  { id: 'blues', name: 'Blues', group: 'Pentatonic and blues', iv: ['1', 'b3', '4', 'b5', '5', 'b7'], quality: 'minor', alt: { b5: '#4' } },
  { id: 'majblues', name: 'Major Blues', group: 'Pentatonic and blues', iv: ['1', '2', 'b3', '3', '5', '6'] },
  // Jazz: `of` = the scale this one is a mode of (Lydian Dominant = mode 4 of melodic minor).
  { id: 'lyddom', name: 'Lydian Dominant', group: 'Jazz', iv: ['1', '2', '3', '#4', '5', '6', 'b7'], of: { scale: 'melodic', mode: 4 } },
  { id: 'bebopdom', name: 'Bebop Dominant', group: 'Jazz', iv: ['1', '2', '3', '4', '5', '6', 'b7', '7'] },
  { id: 'bebopmaj', name: 'Bebop Major', group: 'Jazz', iv: ['1', '2', '3', '4', '5', '#5', '6', '7'] },
  { id: 'wholetone', name: 'Whole-Tone', group: 'Jazz', iv: ['1', '2', '3', '#4', '#5', 'b7'] },
  { id: 'dimwh', name: 'Diminished (Whole-Half)', group: 'Jazz', iv: ['1', '2', 'b3', '4', 'b5', 'b6', '6', '7'] },
  { id: 'dimhw', name: 'Diminished (Half-Whole)', group: 'Jazz', iv: ['1', 'b2', 'b3', '3', '#4', '5', '6', 'b7'] },
  { id: 'phrygdom', name: 'Phrygian Dominant', group: 'Exotic', iv: ['1', 'b2', '3', '4', '5', 'b6', 'b7'], of: { scale: 'harmonic', mode: 5 } },
  { id: 'hungarian', name: 'Hungarian Minor', group: 'Exotic', iv: ['1', '2', 'b3', '#4', '5', 'b6', '7'] },
  { id: 'dblharm', name: 'Double Harmonic', group: 'Exotic', iv: ['1', 'b2', '3', '4', '5', 'b6', '7'] },
  { id: 'hirajoshi', name: 'Hirajoshi', group: 'Japanese', iv: ['1', '2', 'b3', '5', 'b6'] },
  { id: 'insen', name: 'In', group: 'Japanese', iv: ['1', 'b2', '4', '5', 'b6'] },
  { id: 'iwato', name: 'Iwato', group: 'Japanese', iv: ['1', 'b2', '4', 'b5', 'b7'] },
  { id: 'yo', name: 'Yo', group: 'Japanese', iv: ['1', '2', '4', '5', '6'] },
];
export const scaleById = (id) => SCALES.find((s) => s.id === id) || SCALES[0];

// What each interval is called, for tooltips.
const INTERVAL_NAMES = {
  1: 'root', b2: 'minor 2nd', 2: 'major 2nd', b3: 'minor 3rd', 3: 'major 3rd', 4: 'perfect 4th', '#4': 'augmented 4th',
  b5: 'flat 5th', 5: 'perfect 5th', '#5': 'augmented 5th', b6: 'minor 6th', 6: 'major 6th', bb7: 'diminished 7th', b7: 'minor 7th', 7: 'major 7th',
  9: '9th', b9: 'flat 9th', '#9': 'sharp 9th', 11: '11th', 13: '13th', '#2': 'augmented 2nd',
};
export const intervalName = (iv) => INTERVAL_NAMES[iv] || iv;

// Spell a scale with a given root name: one { pc, name, iv, degree, place } per note.
function spellWith(rootName, scale) {
  const rootLetter = LETTERS.indexOf(rootName[0]);
  const rootPc = noteToPc(rootName);
  const nameOf = (pc, degree) => {
    const li = (rootLetter + degree - 1) % 7;
    let acc = ((pc - LETTER_PC[li]) % 12 + 12) % 12;
    if (acc > 6) acc -= 12;
    return LETTERS[li] + ACC_TEXT[acc];
  };
  return scale.iv.map((iv, place) => {
    const { degree, semis } = parseInterval(iv);
    const pc = (rootPc + semis) % 12;
    let name = nameOf(pc, degree);
    // The blues note reads better as #4 than as a double flat or Cb/Fb (F blues: B, not Cb).
    if (scale.alt?.[iv] && (/(bb|##)$/.test(name) || ['Cb', 'Fb', 'E#', 'B#'].includes(name))) name = nameOf(pc, parseInterval(scale.alt[iv]).degree);
    return { pc, name, iv, degree, place: place + 1 };
  });
}

const accidentals = (notes) => notes.reduce((n, x) => n + (x.name.length - 1) * (/[#b]{2}/.test(x.name) ? 1.5 : 1), 0);

// The ways to name a key note: the natural name, or a sharp and a flat name (no B#, Cb, E#, Fb).
function rootNames(pc) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = ((pc - LETTER_PC[i]) % 12 + 12) % 12;
    if (d === 0) return [LETTERS[i]];
    if (d === 1 && !['B', 'E'].includes(LETTERS[i])) out.push(`${LETTERS[i]}#`);
    if (d === 11 && !['C', 'F'].includes(LETTERS[i])) out.push(`${LETTERS[i]}b`);
  }
  return out;
}

// The key: root pitch class + scale id → spelled notes, choosing the spelling with the fewest sharps/flats.
export function buildKey(rootPc, scaleId) {
  const scale = scaleById(scaleId);
  let best = null;
  for (const name of rootNames(rootPc)) {
    const notes = spellWith(name, scale);
    const score = accidentals(notes) + (name === DEFAULT_ROOT[rootPc] ? 0 : 0.01); // tie → the usual name
    if (!best || score < best.score) best = { score, rootName: name, notes };
  }
  const { rootName, notes } = best;
  const byPc = new Map(notes.map((n) => [n.pc, n]));
  return { rootPc, rootName, scale, notes, byPc, name: `${rootName} ${scale.name}` };
}

// Relative major/minor (same notes, different home note), where it makes sense.
export function relativeKey(key) {
  const q = key.scale.quality;
  if (q === 'major') {
    const pc = (key.rootPc + 9) % 12;
    return buildKey(pc, key.scale.id === 'majpent' ? 'minpent' : 'minor');
  }
  if (q === 'minor' && key.scale.id !== 'blues') {
    const pc = (key.rootPc + 3) % 12;
    return buildKey(pc, key.scale.id === 'minpent' ? 'majpent' : 'major');
  }
  return null;
}

// For the modes: the major key whose notes this mode uses (D Dorian → C Major).
export function parentMajor(key) {
  if (!key.scale.mode) return null;
  const semis = MAJOR_STEPS[key.scale.mode - 1];
  return buildKey((key.rootPc - semis + 12) % 12, 'major');
}

// For the modes of harmonic / melodic minor: the key whose notes this one uses (E Phrygian Dominant → A Harmonic Minor).
export function parentScale(key) {
  const of = key.scale.of;
  if (!of) return null;
  const parent = scaleById(of.scale);
  const semis = parseInterval(parent.iv[of.mode - 1]).semis;
  return buildKey((key.rootPc - semis + 12) % 12, of.scale);
}

// "Find the key" (2026-12-06): the keys whose notes hold a list of chords (a progression), best first.
// chords = [{ root: pc, pcs: [pc…] }] in playing order (a chord used twice counts twice). Only the usual scales are
// tried: exotic ones would "fit" almost anything. Score: chords that fit first, then home-chord clues (songs tend
// to start and end on the key's own chord), then how common the scale is (major before minor before the modes).
// [how common, how much a home-chord clue counts]: a mode needs stronger clues than major or minor.
const DETECT_SCALES = { major: [1.2, 1], minor: [1, 1], harmonic: [0.45, 1], dorian: [0.5, 0.6], mixolydian: [0.5, 0.6], lydian: [0.25, 0.6], phrygian: [0.25, 0.6], melodic: [0.15, 0.5] };
export function detectKeys(chords, { max = 5 } = {}) {
  if (!chords.length) return [];
  const out = [];
  for (const [scaleId, [prior, clue]] of Object.entries(DETECT_SCALES)) {
    for (let pc = 0; pc < 12; pc++) {
      const key = buildKey(pc, scaleId);
      const inKey = new Set(key.notes.map((n) => n.pc));
      const third = key.notes[2].pc;
      const misses = [];
      chords.forEach((c, i) => { if (!c.pcs.every((p) => inKey.has(p))) misses.push(i); });
      // The key's own chord: rooted on the key note, with the key's 3rd (so Am counts for A minor, not A major).
      const home = (c) => !!c && c.root === pc && c.pcs.includes(third);
      const homes = chords.filter(home).length;
      const score = (chords.length - misses.length) * 10 + prior
        + clue * ((home(chords[0]) ? 4 : 0) + (home(chords[chords.length - 1]) ? 2.5 : 0) + (homes ? 1.5 : 0));
      out.push({ key, fit: chords.length - misses.length, total: chords.length, misses, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  const best = out[0].fit;
  return out.filter((r) => r.fit >= Math.max(1, best - 1)).slice(0, max);
}

// The parallel key: same key note, the other of major / natural minor (C Major ↔ C Natural Minor). Borrowed chords
// come from it. Scales with a major 3rd borrow from the natural minor, the others from the major.
// Spelled from the same key note when that reads well (C minor: E♭ A♭ B♭); otherwise the simpler spelling
// (D♭ major borrows from C♯ minor, not D♭ minor with its B𝄫).
export function parallelKey(key) {
  const major3 = key.notes.some((n) => n.iv === '3');
  const scaleId = major3 ? 'minor' : 'major';
  const notes = spellWith(key.rootName, scaleById(scaleId));
  if (notes.some((n) => /(bb|##)$/.test(n.name) || ['Cb', 'Fb', 'E#', 'B#'].includes(n.name))) return buildKey(key.rootPc, scaleId);
  return { rootPc: key.rootPc, rootName: key.rootName, scale: scaleById(scaleId), notes, byPc: new Map(notes.map((n) => [n.pc, n])), name: `${key.rootName} ${scaleById(scaleId).name}` };
}

// Key signature of a 7-note key: "2 sharps", "3 flats", "no sharps or flats".
// Harmonic and melodic minor are written with the natural minor's signature (the raised notes are added as needed).
export function signature(key) {
  if (key.notes.length !== 7) return null;
  if (['harmonic', 'melodic'].includes(key.scale.id)) {
    const nat = buildKey(key.rootPc, 'minor');
    return `${signature(nat)} (as ${nat.rootName} minor)`;
  }
  if (key.scale.of) {
    const p = parentScale(key); // harmonic or melodic minor: written with its natural minor's signature
    return `${signature(buildKey(p.rootPc, 'minor'))} (as ${p.name})`;
  }
  // Scales that are not major, minor or a mode of major have no key signature of their own.
  if (!['major', 'minor'].includes(key.scale.id) && !key.scale.mode) return null;
  const sharps = key.notes.filter((n) => n.name.includes('#')).length;
  const flats = key.notes.filter((n) => n.name.includes('b')).length;
  if (!sharps && !flats) return 'no sharps or flats';
  if (sharps && flats) return `${sharps} ♯, ${flats} ♭`;
  return sharps ? `${sharps} sharp${sharps > 1 ? 's' : ''}` : `${flats} flat${flats > 1 ? 's' : ''}`;
}

// 'Bb' → 'B♭', 'b3' → '♭3', 'F##' → 'F𝄪' (display only).
export const pretty = (s) => String(s).replace(/##/g, '𝄪').replace(/#/g, '♯').replace(/(^|[A-G])bb/g, '$1𝄫').replace(/(^|[A-G])b/g, '$1♭');

// ---------- Chords ----------
// Each chord type: its symbol after the root name, a plain name, and its intervals from the chord's root.
// Chord notes are spelled from the chord's own root (the 3rd on the letter two up, and so on).
export const CHORD_TYPES = [
  { id: 'maj', sym: '', name: 'major', iv: ['1', '3', '5'], group: 'Triads' },
  { id: 'min', sym: 'm', name: 'minor', iv: ['1', 'b3', '5'], group: 'Triads' },
  { id: 'dim', sym: 'dim', name: 'diminished', iv: ['1', 'b3', 'b5'], group: 'Triads' },
  { id: 'aug', sym: 'aug', name: 'augmented', iv: ['1', '3', '#5'], group: 'Triads' },
  { id: 'sus2', sym: 'sus2', name: 'suspended 2nd', iv: ['1', '2', '5'], group: 'Triads' },
  { id: 'sus4', sym: 'sus4', name: 'suspended 4th', iv: ['1', '4', '5'], group: 'Triads' },
  { id: '5', sym: '5', name: 'power chord (root and 5th)', iv: ['1', '5'], group: 'Triads' },
  { id: '6', sym: '6', name: 'major 6th', iv: ['1', '3', '5', '6'], group: 'Sixths' },
  { id: 'm6', sym: 'm6', name: 'minor 6th', iv: ['1', 'b3', '5', '6'], group: 'Sixths' },
  { id: '7', sym: '7', name: 'dominant 7th', iv: ['1', '3', '5', 'b7'], group: 'Sevenths' },
  { id: 'maj7', sym: 'maj7', name: 'major 7th', iv: ['1', '3', '5', '7'], group: 'Sevenths' },
  { id: 'm7', sym: 'm7', name: 'minor 7th', iv: ['1', 'b3', '5', 'b7'], group: 'Sevenths' },
  { id: 'm7b5', sym: 'm7♭5', name: 'half-diminished (minor 7th flat 5)', iv: ['1', 'b3', 'b5', 'b7'], group: 'Sevenths' },
  { id: 'dim7', sym: 'dim7', name: 'diminished 7th', iv: ['1', 'b3', 'b5', 'bb7'], group: 'Sevenths' },
  { id: 'mMaj7', sym: 'm(maj7)', name: 'minor-major 7th', iv: ['1', 'b3', '5', '7'], group: 'Sevenths' },
  { id: '7sus4', sym: '7sus4', name: 'dominant 7th suspended 4th', iv: ['1', '4', '5', 'b7'], group: 'Sevenths' },
  { id: 'add9', sym: 'add9', name: 'major add 9', iv: ['1', '3', '5', '9'], group: 'Ninths' },
  { id: 'madd9', sym: 'm(add9)', name: 'minor add 9', iv: ['1', 'b3', '5', '9'], group: 'Ninths' },
  { id: '9', sym: '9', name: 'dominant 9th', iv: ['1', '3', '5', 'b7', '9'], group: 'Ninths' },
  { id: 'maj9', sym: 'maj9', name: 'major 9th', iv: ['1', '3', '5', '7', '9'], group: 'Ninths' },
  { id: 'm9', sym: 'm9', name: 'minor 9th', iv: ['1', 'b3', '5', 'b7', '9'], group: 'Ninths' },
  { id: 'add11', sym: 'add11', name: 'major add 11', iv: ['1', '3', '5', '11'], group: 'Extended' },
  // omit: notes a chord shape may leave out (default: the plain 5th of a 4+-note chord). An 11 chord usually drops its
  // 3rd (it clashes with the 11th), a 13 chord its 9th: few instruments have strings for all six notes.
  { id: '11', sym: '11', name: 'dominant 11th', iv: ['1', '3', '5', 'b7', '9', '11'], group: 'Extended', omit: ['3', '5'] },
  { id: '13', sym: '13', name: 'dominant 13th', iv: ['1', '3', '5', 'b7', '9', '13'], group: 'Extended', omit: ['5', '9'] },
  { id: '7b9', sym: '7♭9', name: 'dominant 7th flat 9', iv: ['1', '3', '5', 'b7', 'b9'], group: 'Altered' },
  { id: '7#9', sym: '7♯9', name: 'dominant 7th sharp 9', iv: ['1', '3', '5', 'b7', '#9'], group: 'Altered' },
];
export const chordTypeById = (id) => CHORD_TYPES.find((t) => t.id === id);

// How each chord type tends to sound on its own: its colour, whatever the key and wherever it comes in a song
// (not its job in a progression). Common descriptions in Western music, not hard rules.
// word: shown on the chord chips (in place of the notes); desc: one line for tooltips and the Info panel.
export const CHORD_FEELS = {
  maj: { word: 'bright', desc: 'Bright, stable and happy: the plainest, most settled sound.' },
  min: { word: 'sad', desc: 'Sad, serious or tender.' },
  dim: { word: 'tense', desc: 'Tense and unstable, a little spooky.' },
  aug: { word: 'eerie', desc: 'Eerie and dreamlike; it sounds unfinished, like a question.' },
  sus2: { word: 'open', desc: 'Open and airy: no 3rd, so neither happy nor sad.' },
  sus4: { word: 'hanging', desc: 'Suspended: it hangs in the air, unresolved.' },
  '6': { word: 'sweet', desc: 'Sweet and vintage: 1950s pop, swing, country.' },
  m6: { word: 'noir', desc: 'Dark, jazzy and mysterious: film noir, bossa nova.' },
  '7': { word: 'bluesy', desc: 'Bluesy, gritty and restless.' },
  maj7: { word: 'jazzy', desc: 'Jazzy, dreamy and lush; soft and mellow.' },
  m7: { word: 'mellow', desc: 'Mellow, smooth and jazzy; soulful.' },
  m7b5: { word: 'bittersweet', desc: 'Bittersweet, dark and jazzy.' },
  dim7: { word: 'dramatic', desc: 'Dramatic suspense: the old silent-movie villain chord.' },
  mMaj7: { word: 'mysterious', desc: 'Mysterious and haunting: the "spy movie" chord.' },
  '7sus4': { word: 'floating', desc: 'Open and floating: gospel, soul, fusion.' },
  add9: { word: 'shimmering', desc: 'Bright and shimmering: modern pop and acoustic songs.' },
  madd9: { word: 'wistful', desc: 'Wistful and emotional: a cinematic minor.' },
  '9': { word: 'funky', desc: 'Funky and soulful: funk, R&B, blues.' },
  maj9: { word: 'lush', desc: 'Lush, dreamy and jazzy: jazz ballads, neo-soul.' },
  m9: { word: 'soulful', desc: 'Soulful, smooth and jazzy: neo-soul, R&B.' },
  '5': { word: 'punchy', desc: 'Raw and punchy: no 3rd, so neither happy nor sad. Rock and metal, best with distortion.' },
  add11: { word: 'chiming', desc: 'Open and chiming, a little folky: the 11th rubs gently against the 3rd.' },
  '11': { word: 'spacious', desc: 'Spacious and modern, hovering: gospel, soul, fusion.' },
  '13': { word: 'rich', desc: 'Rich and sophisticated: big-band jazz, funk, soul.' },
  '7b9': { word: 'menacing', desc: 'Dark and dramatic, full of tension that wants to resolve: flamenco, jazz, film.' },
  '7#9': { word: 'gritty', desc: 'Gritty, bluesy rock: the "Hendrix chord" (Purple Haze).' },
};
const SAVED_FEEL = { word: 'your own', desc: 'A chord you saved from Find Chord.' };
export const chordFeel = (typeId) => CHORD_FEELS[typeId] || (chordTypeById(typeId)?.custom ? SAVED_FEEL : null);
// The feels grouped into six moods (every chord type in exactly one), for the chord chart's Filter: show only some
// moods, or sort each column by mood. Order = the order "By Feel" sorts in.
export const FEEL_MOODS = [
  { id: 'bright', name: 'Bright', types: ['maj', '6', 'add9', 'add11'] },
  { id: 'sad', name: 'Sad', types: ['min', 'madd9', 'm6'] },
  { id: 'jazzy', name: 'Jazzy', types: ['maj7', 'm7', 'maj9', 'm9', '13', 'm7b5'] },
  { id: 'bluesy', name: 'Bluesy and rock', types: ['7', '9', '7#9', '5'] },
  { id: 'open', name: 'Open and floating', types: ['sus2', 'sus4', '7sus4', '11'] },
  { id: 'tense', name: 'Tense', types: ['dim', 'aug', 'dim7', 'mMaj7', '7b9'] },
];
// A chord type in no mood (a saved chord) comes after all of them.
export const moodIndex = (typeId) => { const i = FEEL_MOODS.findIndex((m) => m.types.includes(typeId)); return i < 0 ? FEEL_MOODS.length : i; };

// ---------- Saved chords (the user's own chord types) ----------
// Notes that no chord type here names can be saved from Find Chord as a chord type of the user's own:
// { id: 'userN', sym (what follows the root name: the user's words), iv (intervals from the root) }, kept in
// prefs.customChords. They join CHORD_TYPES (group "Saved"), so the chart lists them on every note they fit, Find Chord
// names them, and chord shapes are worked out for them like for any other type.
const BUILT_IN_TYPES = CHORD_TYPES.length;
const IV_OK = /^(bb|b|#|)([1-9]|1[0-3])$/;
export function setCustomChords(list) {
  CHORD_TYPES.splice(BUILT_IN_TYPES);
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.id !== 'string' || !/^user\d+$/.test(c.id) || typeof c.sym !== 'string' || !c.sym.trim() || !Array.isArray(c.iv)) continue;
    if (CHORD_TYPES.some((t) => t.id === c.id)) continue;
    const iv = c.iv.filter((x) => typeof x === 'string' && IV_OK.test(x));
    if (iv[0] !== '1' || iv.length < 3 || iv.length !== c.iv.length) continue;
    CHORD_TYPES.push({ id: c.id, sym: c.sym.trim().slice(0, 24), name: 'saved chord', iv, group: 'Saved', custom: true, omit: [] });
  }
}
export const customChords = () => CHORD_TYPES.slice(BUILT_IN_TYPES).map((t) => ({ id: t.id, sym: t.sym, iv: t.iv }));

// Notes (pitch classes) counted from rootPc, spelled the way chord symbols do (a 2nd next to a 3rd is a 9th, a ♭5 next
// to a 5th is a ♯11…), and a name made from them: 'maj7(♯11)', 'm(add♭9)', 'sus4(♭13)', '(♯11, no3)'.
// Returns { iv: ['1', …] (low to high), sym }.
export function describeChord(pcs, rootPc) {
  const s = new Set([...pcs].map((pc) => ((pc - rootPc) % 12 + 12) % 12));
  s.delete(0);
  const has = (n) => s.has(n);
  const maj3 = has(4), min3 = has(3) && !maj3;
  const sus = maj3 || min3 ? null : has(5) ? 'sus4' : has(2) ? 'sus2' : null;
  const sev = has(10) ? 'b7' : has(11) ? '7' : null;
  const SPELL = {
    1: 'b9', 2: sus === 'sus2' ? '2' : '9', 3: maj3 ? '#9' : 'b3', 4: '3', 5: sus === 'sus4' ? '4' : '11',
    6: has(7) ? '#11' : 'b5', 7: '5', 8: has(7) ? 'b13' : '#5', 9: sev ? '13' : '6', 10: 'b7', 11: '7',
  };
  const iv = ['1', ...[...s].sort((a, b) => a - b).map((n) => SPELL[n])];
  // The name: quality (m, dim, aug, sus), then 6 / 7 / maj7, then the other notes in brackets.
  const used = new Set(['1', '5']);
  let q = maj3 ? '' : min3 ? 'm' : sus || '';
  if (maj3) used.add('3'); else if (min3) used.add('b3'); else if (sus) used.add(sus === 'sus4' ? '4' : '2');
  if (min3 && iv.includes('b5') && !has(7) && !sev) { q = 'dim'; used.add('b5'); }
  else if (maj3 && iv.includes('#5') && !has(7) && !sev) { q = 'aug'; used.add('#5'); }
  let body = q;
  if (sev === 'b7') {
    used.add('b7');
    if (min3 && iv.includes('b5') && !has(7)) { body = 'm7b5'; used.add('b5'); }
    else body = q === 'sus4' || q === 'sus2' ? `7${q}` : q === 'm' ? 'm7' : `${q}7`;
  } else if (sev === '7') {
    used.add('7');
    body = q === 'm' ? 'm(maj7)' : q === '' ? 'maj7' : `${q}(maj7)`;
  } else if (iv.includes('6')) {
    used.add('6');
    body = q === 'm' ? 'm6' : q === '' ? '6' : `${q}6`;
  }
  const deg = (x) => Number(x.replace(/\D/g, ''));
  const rest = iv.filter((x) => !used.has(x)).sort((a, b) => deg(a) - deg(b) || a.length - b.length)
    .map((x) => (x === '7' ? 'maj7' : !sev && /^(9|11|13)$/.test(x) ? `add${x}` : x));
  if (!maj3 && !min3 && !sus) rest.push('no3');
  // One pair of brackets: 'sus4(maj7)' + ♯11 → 'sus4(maj7, ♯11)'.
  const sym = (!rest.length ? body : body.endsWith(')') ? `${body.slice(0, -1)}, ${rest.join(', ')})` : `${body}(${rest.join(', ')})`).replace(/b/g, '♭').replace(/#/g, '♯'); // no note letters in it
  return { iv, sym };
}

// Notes of a chord: [{ pc, name, iv }], spelled from the root name ('D' + m7 → D F A C).
export function spellChord(rootName, type) {
  const rootLetter = LETTERS.indexOf(rootName[0]);
  const rootPc = noteToPc(rootName);
  return type.iv.map((iv) => {
    const { degree, semis } = parseInterval(iv);
    const pc = (rootPc + semis) % 12;
    // Rare case (C♭ dim7 would need B𝄫♭): fall back to the plain name of the note.
    const name = nameOnLetter(pc, (rootLetter + degree - 1) % 7) || DEFAULT_ROOT[pc];
    return { pc, name, iv };
  });
}

// Roman numeral of a scale note, by its interval and the chord on it: 'b3' + minor → '♭iii', '7' + m7b5 → 'viiø7'.
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const ROMAN_FORM = {
  maj: (r) => r, min: (r) => r.toLowerCase(), dim: (r) => `${r.toLowerCase()}°`, aug: (r) => `${r}+`,
  7: (r) => `${r}7`, maj7: (r) => `${r}maj7`, m7: (r) => `${r.toLowerCase()}7`, m7b5: (r) => `${r.toLowerCase()}ø7`,
  dim7: (r) => `${r.toLowerCase()}°7`, mMaj7: (r) => `${r.toLowerCase()}(maj7)`,
};
function roman(iv, typeId) {
  const { degree } = parseInterval(iv);
  const acc = pretty(iv.replace(/\d/g, ''));
  return ROMAN_FORM[typeId] ? acc + ROMAN_FORM[typeId](ROMAN[degree - 1]) : null;
}

// How to name a note that is not in the key (for "every chord on every note"): flats in flat keys, sharps in sharp keys.
function outsideName(key, pc) {
  const flats = key.notes.filter((n) => n.name.includes('b')).length;
  const sharps = key.notes.filter((n) => n.name.includes('#')).length;
  if (flats === sharps) return DEFAULT_ROOT[pc];
  return rootNames(pc).find((n) => n.length === 1 || n.endsWith(flats > sharps ? 'b' : '#')) || DEFAULT_ROOT[pc];
}

// The chord chart: one column per scale note (or, with all = true, per each of the 12 notes, from the key note up).
// Each column: { pc, name, note (the scale note, or null), roman (its diatonic triad's numeral), chords: [...] }.
// Each chord: { id, root, type, name, notes, fits, outside (names of notes not in the key), diatonic: 'triad'|'seventh'|null, roman,
//   place (which scale note it is built on, 1–7, or null) }.
// Only chords that fit are listed unless all = true. In that list the diatonic triad and 7th come first; with all = true
// every column keeps the same order (CHORD_TYPES), so each row is one chord type.
// Borrowed chords: the diatonic triads and 7ths of the parallel key (C minor's, for C major) that don't fit this key.
// Every chord carries borrowed: true/false and broman (its numeral in the parallel key). With borrowed = true they
// are listed too (after the key's own chords in a column), and the parallel key's notes that are not in this key
// get columns of their own (column.borrowed = true).
export function keyChords(key, { all = false, borrowed = false, plain = false } = {}) {
  const seven = key.notes.length === 7;
  const columns = [];
  const par = plain ? null : parallelKey(key);
  const parInfo = new Map(); // chord id → { roman, diatonic } in the parallel key
  if (par) for (const col of keyChords(par, { plain: true })) for (const c of col.chords) if (c.diatonic) parInfo.set(c.id, { roman: c.roman, diatonic: c.diatonic });
  let roots = all ? Array.from({ length: 12 }, (_, i) => (key.rootPc + i) % 12) : key.notes.map((n) => n.pc);
  if (!all && borrowed) {
    const fromPar = [...parInfo.keys()].map((id) => Number(id.split(':')[0]));
    roots = [...new Set([...roots, ...fromPar])].sort((a, b) => (a - key.rootPc + 12) % 12 - (b - key.rootPc + 12) % 12);
  }
  for (const pc of roots) {
    const note = key.byPc.get(pc) || null;
    const name = note ? note.name : par?.byPc.get(pc)?.name || outsideName(key, pc);
    // The diatonic triad and 7th on this degree: stack every other scale note (7-note scales only).
    let triad = null, seventh = null;
    if (seven && note) {
      const at = (step) => key.notes[(note.place - 1 + step) % 7].pc;
      triad = [at(0), at(2), at(4)].join();
      seventh = [at(0), at(2), at(4), at(6)].join();
    }
    const chords = [];
    for (const type of CHORD_TYPES) {
      const notes = spellChord(name, type);
      const pcs = notes.map((n) => n.pc).join();
      // A note is outside the key if its pitch isn't in the scale or, in a 7-note scale, if it is written differently
      // (Cm in E harmonic minor would need E♭, but the key has D♯: same fret, different note).
      const outside = notes.filter((n) => !key.byPc.has(n.pc) || (seven && key.byPc.get(n.pc).name !== n.name)).map((n) => n.name);
      const id = `${pc}:${type.id}`;
      const bor = outside.length ? parInfo.get(id) : null;
      if (outside.length && !all && !(borrowed && bor)) continue;
      const diatonic = pcs === triad ? 'triad' : pcs === seventh ? 'seventh' : null;
      chords.push({
        id, root: name, type, name: pretty(name) + type.sym, notes, fits: !outside.length, outside,
        diatonic, roman: diatonic ? roman(note.iv, type.id) : null, place: note ? note.place : null,
        borrowed: !!bor, broman: bor?.roman || null, bkind: bor?.diatonic || null,
      });
    }
    const rank = (c) => (c.diatonic === 'triad' ? 0 : c.diatonic === 'seventh' ? 1 : c.fits ? 2 : c.bkind === 'triad' ? 3 : 4);
    if (!all) chords.sort((a, b) => rank(a) - rank(b)); // stable: the rest keep the CHORD_TYPES order
    const tri = chords.find((c) => c.diatonic === 'triad');
    const btri = !note ? chords.find((c) => c.borrowed && c.bkind === 'triad') : null;
    columns.push({ pc, name, note, roman: tri?.roman || btri?.broman || null, chords, borrowed: !note && chords.some((c) => c.borrowed) });
  }
  return columns;
}

// ---------- Inversions and slash chords ----------
// The interval from one note name up to another, by letter and half steps ('C' → 'E' = '3', 'C' → 'Bb' = 'b7').
export function intervalFrom(rootName, noteName) {
  const d = (LETTERS.indexOf(noteName[0]) - LETTERS.indexOf(rootName[0]) + 7) % 7;
  let acc = ((noteToPc(noteName) - noteToPc(rootName) - MAJOR_STEPS[d]) % 12 + 12) % 12;
  if (acc > 6) acc -= 12;
  return `${ACC_TEXT[acc] ?? ''}${d + 1}`;
}

const INVERSION = { 3: '1st inversion', b3: '1st inversion', 5: '2nd inversion', b5: '2nd inversion', '#5': '2nd inversion', 7: '3rd inversion', b7: '3rd inversion', bb7: '3rd inversion' };

// The notes a chord can have in its bass: its root (root position), its other notes (inversions: C/E, C/G), then the
// other notes of the key (slash chords: C/D, C/B). Each: { pc, name, label, kind: 'root'|'inversion'|'slash' }.
export function bassOptions(chord, key) {
  const out = chord.notes.map((n, i) => ({
    pc: n.pc, name: n.name, kind: i ? 'inversion' : 'root',
    label: i ? INVERSION[n.iv] || `${intervalName(n.iv)} in the bass` : 'root position',
  }));
  for (const n of key.notes) {
    if (out.some((o) => o.pc === n.pc)) continue;
    out.push({ pc: n.pc, name: n.name, kind: 'slash', label: `slash chord (${intervalName(intervalFrom(chord.root, n.name))})` });
  }
  return out;
}

// The chord with another note in its bass: C + E → C/E. A note that isn't in the chord is added to it (with
// added: true), so the neck and the chord shapes play it. bassPc null (or the root) gives the chord unchanged.
export function slashChord(chord, bassPc, key) {
  if (bassPc == null || bassPc === chord.notes[0].pc) return chord;
  const opt = bassOptions(chord, key).find((o) => o.pc === bassPc);
  if (!opt) return chord;
  const tone = chord.notes.find((n) => n.pc === bassPc);
  const bass = tone || { pc: bassPc, name: opt.name, iv: intervalFrom(chord.root, opt.name), added: true };
  return { ...chord, base: chord, id: `${chord.id}/${bassPc}`, name: `${chord.name}/${pretty(opt.name)}`,
    notes: tone ? chord.notes : [...chord.notes, bass], bass, bassLabel: opt.label, slash: opt.kind === 'slash' };
}

// ---------- Chord finder ----------
// Names the notes someone holds on the neck. pcs: the pitch classes sounding; bassPc: the lowest one.
// Each answer: { rootPc, type, missing (intervals left out, e.g. ['5']) }. A chord matches when every note held belongs
// to it and the only notes missing are ones its shapes may leave out (a plain 5th in a 4+-note chord, or its
// type's omit list). The root itself must sound. Sorted: root in the bass, fewer missing notes, simpler chord type.
// The app adds the key on top of this (chords that fit the key first).
export function identifyChords(pcs, bassPc) {
  const held = new Set(pcs);
  if (held.size < 2) return [];
  const out = [];
  for (const rootPc of held) {
    CHORD_TYPES.forEach((type, order) => {
      const tones = type.iv.map((iv) => (rootPc + parseInterval(iv).semis) % 12);
      if (![...held].every((pc) => tones.includes(pc))) return;
      const omit = type.omit || (type.iv.length >= 4 ? ['5'] : []);
      const missing = type.iv.filter((iv, i) => !held.has(tones[i]));
      if (missing.some((iv) => !omit.includes(iv))) return;
      out.push({ rootPc, type, missing, order, rootBass: rootPc === bassPc });
    });
  }
  return out.sort((a, b) => b.rootBass - a.rootBass || a.missing.length - b.missing.length || a.order - b.order);
}
// The interval between two pitches, by half steps ('perfect 5th'): for two notes that make no chord.
const SEMITONE_NAMES = ['unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th', 'tritone', 'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th'];
export const semitoneName = (lo, hi) => { const d = hi - lo; return d && d % 12 === 0 ? 'octave' : SEMITONE_NAMES[((d % 12) + 12) % 12]; };

// ---------- Instruments and tunings ----------
// Every instrument here has a fretted neck like a guitar's. Instruments with pairs of strings (mandolin, 12-string
// guitar, bouzouki…) are drawn with one line per pair, since both strings of a pair play the same note name.
//   group:     heading in the Instrument menu
//   strings:   how many strings (or pairs of strings: courses = true)
//   frets:     frets on the neck (the drawing stops there)
//   low:       usual pitch of the lowest string (MIDI number, E2 = 40); used to guess octaves (see parseTuning)
//   rootBass:  chord shapes keep the chord's root as the lowest note (guitars and basses). Off for the small
//              instruments, whose usual chord shapes often have another chord note at the bottom.
//   inlays / doubles: frets with one or two position dots (default: a guitar's)
export const INSTRUMENTS = [
  { id: 'guitar6', name: 'Guitar (6-string)', group: 'Guitar', strings: 6, frets: 24, low: 40, rootBass: true },
  { id: 'guitar7', name: 'Guitar (7-string)', group: 'Guitar', strings: 7, frets: 24, low: 35, rootBass: true },
  { id: 'guitar8', name: 'Guitar (8-string)', group: 'Guitar', strings: 8, frets: 24, low: 30, rootBass: true },
  { id: 'guitar12', name: 'Guitar (12-string)', group: 'Guitar', strings: 6, courses: true, frets: 20, low: 40, rootBass: true },
  { id: 'baritone', name: 'Baritone Guitar', group: 'Guitar', strings: 6, frets: 24, low: 35, rootBass: true },
  { id: 'tenorGuitar', name: 'Tenor Guitar', group: 'Guitar', strings: 4, frets: 22, low: 48, rootBass: false },
  { id: 'guitalele', name: 'Guitalele', group: 'Guitar', strings: 6, frets: 18, low: 45, rootBass: true },
  { id: 'bajoSexto', name: 'Bajo Sexto', group: 'Guitar', strings: 6, courses: true, frets: 18, low: 40, rootBass: true },

  { id: 'bass4', name: 'Bass (4-string)', group: 'Bass', strings: 4, frets: 24, low: 28, rootBass: true },
  { id: 'bass5', name: 'Bass (5-string)', group: 'Bass', strings: 5, frets: 24, low: 23, rootBass: true },
  { id: 'bass6', name: 'Bass (6-string)', group: 'Bass', strings: 6, frets: 24, low: 23, rootBass: true },

  { id: 'ukulele', name: 'Ukulele (soprano, concert, tenor)', group: 'Ukulele', strings: 4, frets: 18, low: 67, rootBass: false, inlays: [5, 7, 10, 15], doubles: [12] },
  { id: 'ukeBaritone', name: 'Baritone Ukulele', group: 'Ukulele', strings: 4, frets: 19, low: 50, rootBass: false, inlays: [5, 7, 10, 15, 17], doubles: [12] },

  { id: 'mandolin', name: 'Mandolin', group: 'Mandolin family', strings: 4, courses: true, frets: 20, low: 55, rootBass: false, inlays: [3, 5, 7, 10, 15, 17], doubles: [12] },
  { id: 'mandola', name: 'Mandola', group: 'Mandolin family', strings: 4, courses: true, frets: 20, low: 48, rootBass: false, inlays: [3, 5, 7, 10, 15, 17], doubles: [12] },
  { id: 'octaveMandolin', name: 'Octave Mandolin', group: 'Mandolin family', strings: 4, courses: true, frets: 20, low: 43, rootBass: false, inlays: [3, 5, 7, 10, 15, 17], doubles: [12] },
  { id: 'mandocello', name: 'Mandocello', group: 'Mandolin family', strings: 4, courses: true, frets: 20, low: 36, rootBass: false, inlays: [3, 5, 7, 10, 15, 17], doubles: [12] },
  { id: 'irishBouzouki', name: 'Irish Bouzouki', group: 'Mandolin family', strings: 4, courses: true, frets: 22, low: 43, rootBass: false },
  { id: 'greekBouzouki4', name: 'Greek Bouzouki (4-course)', group: 'Mandolin family', strings: 4, courses: true, frets: 24, low: 48, rootBass: false },
  { id: 'greekBouzouki3', name: 'Greek Bouzouki (3-course)', group: 'Mandolin family', strings: 3, courses: true, frets: 24, low: 50, rootBass: false },

  { id: 'banjo5', name: 'Banjo (5-string)', group: 'Banjo', strings: 5, frets: 22, low: 50, rootBass: false, inlays: [3, 5, 7, 10, 15, 17, 19, 22], doubles: [12] },
  { id: 'tenorBanjo', name: 'Tenor Banjo', group: 'Banjo', strings: 4, frets: 19, low: 48, rootBass: false, inlays: [3, 5, 7, 10, 15, 17, 19], doubles: [12] },
  { id: 'plectrumBanjo', name: 'Plectrum Banjo', group: 'Banjo', strings: 4, frets: 22, low: 48, rootBass: false, inlays: [3, 5, 7, 10, 15, 17, 19, 22], doubles: [12] },
  { id: 'banjo6', name: 'Banjo (6-string)', group: 'Banjo', strings: 6, frets: 22, low: 40, rootBass: true, inlays: [3, 5, 7, 10, 15, 17, 19, 22], doubles: [12] },

  { id: 'charango', name: 'Charango', group: 'Other', strings: 5, courses: true, frets: 18, low: 64, rootBass: false },
  { id: 'cavaquinho', name: 'Cavaquinho', group: 'Other', strings: 4, frets: 17, low: 62, rootBass: false },
  { id: 'cuatroVe', name: 'Cuatro (Venezuelan)', group: 'Other', strings: 4, frets: 17, low: 57, rootBass: false },
  { id: 'cuatroPr', name: 'Cuatro (Puerto Rican)', group: 'Other', strings: 5, courses: true, frets: 19, low: 47, rootBass: false },
  { id: 'tres', name: 'Tres Cubano', group: 'Other', strings: 3, courses: true, frets: 19, low: 55, rootBass: false },
  { id: 'balalaika', name: 'Balalaika (prima)', group: 'Other', strings: 3, frets: 19, low: 64, rootBass: false },
];
export const instrumentById = (id) => INSTRUMENTS.find((i) => i.id === id) || INSTRUMENTS[0];

// Tunings list the open strings in the order they sit on the neck, from the bass side (the string nearest your
// chin) to the treble side: on most instruments that is from LOW to HIGH. A note may carry its octave ('G4'):
// that is needed where a string is higher than the one after it (ukulele's high G, a banjo's short 5th string).
// Notes without an octave go up from the string before (the first one: nearest the instrument's usual low note).
// '@5' = a short string that starts at fret 5 (the 5-string banjo's thumb string).
// `group` = the heading the tuning sits under in the Tuning menu. The first tuning of each instrument is its default.
// The 6-string ids are saved in prefs files, so keep them as they are.
const OCTAVE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function parseTuning(spec, instrument) {
  const low = INSTRUMENTS.find((i) => i.id === instrument).low;
  const strings = [], pitches = [], starts = [];
  for (const tok of spec.split(' ')) {
    const m = /^([A-G](?:#{1,2}|b{1,2})?)(\d)?(?:@(\d+))?$/.exec(tok);
    if (!m) throw new Error(`Bad tuning note: ${tok}`);
    const pc = noteToPc(m[1]);
    let p;
    if (m[2] != null) p = (Number(m[2]) + 1) * 12 + OCTAVE_PC[m[1][0]] + ACC[m[1].slice(1)];
    else if (!pitches.length) p = low + (((pc - low + 6) % 12) + 12) % 12 - 6; // the nearest to the usual low note
    else { p = pitches[pitches.length - 1] + 1; while (p % 12 !== pc) p++; } // the next one up
    strings.push(m[1]); pitches.push(p); starts.push(m[3] ? Number(m[3]) : 0);
  }
  return { strings, pitches, starts };
}
const T = (id, instrument, group, name, spec) => ({ id, instrument, group, name, ...parseTuning(spec, instrument) });
export const TUNINGS = [
  T('standard', 'guitar6', 'Standard', 'Standard', 'E A D G B E'),
  T('halfDown', 'guitar6', 'Standard', 'Half-Step Down', 'Eb Ab Db Gb Bb Eb'),
  T('wholeDown', 'guitar6', 'Standard', 'Whole-Step Down', 'D G C F A D'),
  T('cStandard', 'guitar6', 'Standard', 'C Standard', 'C F Bb Eb G C'),
  T('bStandard', 'guitar6', 'Standard', 'B Standard', 'B E A D F# B'),
  T('dropD', 'guitar6', 'Drop', 'Drop D', 'D A D G B E'),
  T('dropCs', 'guitar6', 'Drop', 'Drop C♯', 'C# G# C# F# A# D#'),
  T('dropC', 'guitar6', 'Drop', 'Drop C', 'C G C F A D'),
  T('dropB', 'guitar6', 'Drop', 'Drop B', 'B F# B E G# C#'),
  T('dropA', 'guitar6', 'Drop', 'Drop A', 'A E A D F# B'),
  T('doubleDropD', 'guitar6', 'Drop', 'Double Drop D', 'D A D G B D'),
  T('openG', 'guitar6', 'Open', 'Open G', 'D G D G B D'),
  T('openGm', 'guitar6', 'Open', 'Open G Minor', 'D G D G Bb D'),
  T('openD', 'guitar6', 'Open', 'Open D', 'D A D F# A D'),
  T('openDm', 'guitar6', 'Open', 'Open D Minor', 'D A D F A D'),
  T('openE', 'guitar6', 'Open', 'Open E', 'E B E G# B E'),
  T('openEm', 'guitar6', 'Open', 'Open E Minor', 'E B E G B E'),
  T('openA', 'guitar6', 'Open', 'Open A', 'E A E A C# E'),
  T('openAm', 'guitar6', 'Open', 'Open A Minor', 'E A E A C E'),
  T('openC', 'guitar6', 'Open', 'Open C', 'C G C G C E'),
  T('openCm', 'guitar6', 'Open', 'Open C Minor', 'C G C G C Eb'),
  T('openC6', 'guitar6', 'Open', 'Open C6', 'C A C G C E'),
  T('openF', 'guitar6', 'Open', 'Open F', 'C F C F A F'),
  T('openB', 'guitar6', 'Open', 'Open B', 'B F# B F# B D#'),
  T('dadgad', 'guitar6', 'Other', 'DADGAD', 'D A D G A D'),
  T('allFourths', 'guitar6', 'Other', 'All Fourths', 'E A D G C F'),
  T('newStandard', 'guitar6', 'Other', 'New Standard (C G D A E G)', 'C G D A E G'),
  T('nashville', 'guitar6', 'Other', 'Nashville (high-strung)', 'E3 A3 D4 G3 B3 E4'),

  T('g7standard', 'guitar7', 'Standard', 'Standard', 'B E A D G B E'),
  T('g7halfDown', 'guitar7', 'Standard', 'Half-Step Down', 'Bb Eb Ab Db Gb Bb Eb'),
  T('g7wholeDown', 'guitar7', 'Standard', 'Whole-Step Down', 'A D G C F A D'),
  T('g7dropA', 'guitar7', 'Drop', 'Drop A', 'A E A D G B E'),
  T('g7dropGs', 'guitar7', 'Drop', 'Drop G♯', 'G# D# G# C# F# A# D#'),
  T('g7dropG', 'guitar7', 'Drop', 'Drop G', 'G D G C F A D'),
  T('g7dropFs', 'guitar7', 'Drop', 'Drop F♯', 'F# C# F# B E G# C#'),
  T('g7russian', 'guitar7', 'Open', 'Russian (Open G)', 'D G B D G B D'),
  T('g7allFourths', 'guitar7', 'Other', 'All Fourths', 'B E A D G C F'),

  T('g8standard', 'guitar8', 'Standard', 'Standard', 'F# B E A D G B E'),
  T('g8halfDown', 'guitar8', 'Standard', 'Half-Step Down', 'F Bb Eb Ab Db Gb Bb Eb'),
  T('g8wholeDown', 'guitar8', 'Standard', 'Whole-Step Down', 'E A D G C F A D'),
  T('g8dropE', 'guitar8', 'Drop', 'Drop E', 'E B E A D G B E'),
  T('g8dropD', 'guitar8', 'Drop', 'Drop D', 'D A D G C F A D'),
  T('g8allFourths', 'guitar8', 'Other', 'All Fourths', 'F# B E A D G C F'),

  T('g12standard', 'guitar12', 'Standard', 'Standard', 'E A D G B E'),
  T('g12halfDown', 'guitar12', 'Standard', 'Half-Step Down', 'Eb Ab Db Gb Bb Eb'),
  T('g12wholeDown', 'guitar12', 'Standard', 'Whole-Step Down', 'D G C F A D'),
  T('g12dropD', 'guitar12', 'Drop', 'Drop D', 'D A D G B E'),
  T('g12openG', 'guitar12', 'Open', 'Open G', 'D G D G B D'),
  T('g12openD', 'guitar12', 'Open', 'Open D', 'D A D F# A D'),
  T('g12dadgad', 'guitar12', 'Other', 'DADGAD', 'D A D G A D'),

  T('barB', 'baritone', 'Standard', 'B Standard', 'B E A D F# B'),
  T('barA', 'baritone', 'Standard', 'A Standard', 'A D G C E A'),
  T('barC', 'baritone', 'Standard', 'C Standard', 'C F Bb Eb G C'),
  T('barDropA', 'baritone', 'Drop', 'Drop A', 'A E A D F# B'),
  T('barDropG', 'baritone', 'Drop', 'Drop G', 'G D G C E A'),

  T('tgStandard', 'tenorGuitar', 'Standard', 'Standard (C G D A)', 'C3 G3 D4 A4'),
  T('tgChicago', 'tenorGuitar', 'Other', 'Chicago (D G B E)', 'D3 G3 B3 E4'),
  T('tgIrish', 'tenorGuitar', 'Other', 'Irish (G D A E)', 'G2 D3 A3 E4'),

  T('glStandard', 'guitalele', 'Standard', 'Standard', 'A D G C E A'),
  T('glDropG', 'guitalele', 'Drop', 'Drop G', 'G D G C E A'),

  T('bsStandard', 'bajoSexto', 'Standard', 'Standard', 'E A D G C F'),
  T('bsHalfDown', 'bajoSexto', 'Standard', 'Half-Step Down', 'Eb Ab Db Gb B E'),

  T('b4standard', 'bass4', 'Standard', 'Standard', 'E A D G'),
  T('b4halfDown', 'bass4', 'Standard', 'Half-Step Down', 'Eb Ab Db Gb'),
  T('b4wholeDown', 'bass4', 'Standard', 'Whole-Step Down', 'D G C F'),
  T('b4dropD', 'bass4', 'Drop', 'Drop D', 'D A D G'),
  T('b4dropC', 'bass4', 'Drop', 'Drop C', 'C G C F'),
  T('b4bead', 'bass4', 'Other', 'BEAD', 'B E A D'),
  T('b4tenor', 'bass4', 'Other', 'Tenor (A D G C)', 'A D G C'),
  T('b4fifths', 'bass4', 'Other', 'Fifths (C G D A)', 'C G D A'),

  T('b5standard', 'bass5', 'Standard', 'Standard', 'B E A D G'),
  T('b5halfDown', 'bass5', 'Standard', 'Half-Step Down', 'Bb Eb Ab Db Gb'),
  T('b5wholeDown', 'bass5', 'Standard', 'Whole-Step Down', 'A D G C F'),
  T('b5dropA', 'bass5', 'Drop', 'Drop A', 'A E A D G'),
  T('b5highC', 'bass5', 'Other', 'High C (E A D G C)', 'E A D G C'),

  T('b6standard', 'bass6', 'Standard', 'Standard', 'B E A D G C'),
  T('b6halfDown', 'bass6', 'Standard', 'Half-Step Down', 'Bb Eb Ab Db Gb B'),
  T('b6wholeDown', 'bass6', 'Standard', 'Whole-Step Down', 'A D G C F Bb'),
  T('b6dropA', 'bass6', 'Drop', 'Drop A', 'A E A D G C'),

  T('ukStandard', 'ukulele', 'C tuning', 'Standard (high G)', 'G4 C4 E4 A4'),
  T('ukLowG', 'ukulele', 'C tuning', 'Low G', 'G3 C4 E4 A4'),
  T('ukD', 'ukulele', 'D tuning', 'D Tuning (high A)', 'A4 D4 F#4 B4'),
  T('ukLowA', 'ukulele', 'D tuning', 'D Tuning, Low A', 'A3 D4 F#4 B4'),
  T('ukHalfDown', 'ukulele', 'Other', 'Half-Step Down', 'F#4 B3 D#4 G#4'),
  T('ukBb', 'ukulele', 'Other', 'B♭ Tuning', 'F4 Bb3 D4 G4'),
  T('ukSlackKey', 'ukulele', 'Other', 'Slack Key (Open C)', 'G4 C4 E4 G4'),
  T('ukBaritone', 'ukulele', 'Other', 'Baritone (D G B E)', 'D3 G3 B3 E4'),

  T('ubStandard', 'ukeBaritone', 'Standard', 'Standard (D G B E)', 'D3 G3 B3 E4'),
  T('ubOpenG', 'ukeBaritone', 'Other', 'Open G (D G B D)', 'D3 G3 B3 D4'),
  T('ubC', 'ukeBaritone', 'Other', 'C Tuning (G C E A)', 'G3 C4 E4 A4'),

  T('mStandard', 'mandolin', 'Standard', 'Standard (G D A E)', 'G3 D4 A4 E5'),
  T('mAEAE', 'mandolin', 'Cross tunings', 'A E A E', 'A3 E4 A4 E5'),
  T('mGDGD', 'mandolin', 'Cross tunings', 'G D G D', 'G3 D4 G4 D5'),
  T('mADAE', 'mandolin', 'Cross tunings', 'A D A E', 'A3 D4 A4 E5'),
  T('mADAD', 'mandolin', 'Cross tunings', 'A D A D', 'A3 D4 A4 D5'),
  T('mGDAD', 'mandolin', 'Cross tunings', 'G D A D', 'G3 D4 A4 D5'),
  T('mGDGB', 'mandolin', 'Cross tunings', 'Open G (G D G B)', 'G3 D4 G4 B4'),

  T('maStandard', 'mandola', 'Standard', 'Standard (C G D A)', 'C3 G3 D4 A4'),
  T('maGDAE', 'mandola', 'Other', 'G D A E', 'G3 D4 A4 E5'),

  T('omStandard', 'octaveMandolin', 'Standard', 'Standard (G D A E)', 'G2 D3 A3 E4'),
  T('omGDAD', 'octaveMandolin', 'Other', 'G D A D', 'G2 D3 A3 D4'),
  T('omADAE', 'octaveMandolin', 'Other', 'A D A E', 'A2 D3 A3 E4'),
  T('omADAD', 'octaveMandolin', 'Other', 'A D A D', 'A2 D3 A3 D4'),

  T('mcStandard', 'mandocello', 'Standard', 'Standard (C G D A)', 'C2 G2 D3 A3'),

  T('ibStandard', 'irishBouzouki', 'Standard', 'Standard (G D A D)', 'G2 D3 A3 D4'),
  T('ibGDAE', 'irishBouzouki', 'Other', 'G D A E', 'G2 D3 A3 E4'),
  T('ibADAD', 'irishBouzouki', 'Other', 'A D A D', 'A2 D3 A3 D4'),
  T('ibADAE', 'irishBouzouki', 'Other', 'A D A E', 'A2 D3 A3 E4'),

  T('gb4Standard', 'greekBouzouki4', 'Standard', 'Standard (C F A D)', 'C3 F3 A3 D4'),
  T('gb3Standard', 'greekBouzouki3', 'Standard', 'Standard (D A D)', 'D3 A3 D4'),

  T('bjOpenG', 'banjo5', 'G tunings', 'Open G', 'G4@5 D3 G3 B3 D4'),
  T('bjSawmill', 'banjo5', 'G tunings', 'Sawmill (G Modal)', 'G4@5 D3 G3 C4 D4'),
  T('bjDoubleC', 'banjo5', 'C tunings', 'Double C', 'G4@5 C3 G3 C4 D4'),
  T('bjC', 'banjo5', 'C tunings', 'C Tuning', 'G4@5 C3 G3 B3 D4'),
  T('bjOpenC', 'banjo5', 'C tunings', 'Open C', 'G4@5 C3 G3 C4 E4'),
  T('bjDoubleD', 'banjo5', 'D tunings', 'Double D', 'A4@5 D3 A3 D4 E4'),
  T('bjOpenD', 'banjo5', 'D tunings', 'Open D', 'F#4@5 D3 F#3 A3 D4'),
  T('bjOpenA', 'banjo5', 'Other', 'Open A', 'A4@5 E3 A3 C#4 E4'),

  T('tbStandard', 'tenorBanjo', 'Standard', 'Standard (C G D A)', 'C3 G3 D4 A4'),
  T('tbIrish', 'tenorBanjo', 'Other', 'Irish (G D A E)', 'G2 D3 A3 E4'),
  T('tbChicago', 'tenorBanjo', 'Other', 'Chicago (D G B E)', 'D3 G3 B3 E4'),

  T('pbStandard', 'plectrumBanjo', 'Standard', 'Standard (C G B D)', 'C3 G3 B3 D4'),
  T('pbChicago', 'plectrumBanjo', 'Other', 'Chicago (D G B E)', 'D3 G3 B3 E4'),

  T('bj6Standard', 'banjo6', 'Standard', 'Standard', 'E A D G B E'),
  T('bj6DropD', 'banjo6', 'Drop', 'Drop D', 'D A D G B E'),
  T('bj6OpenG', 'banjo6', 'Open', 'Open G', 'D G D G B D'),

  T('chStandard', 'charango', 'Standard', 'Standard (G C E A E)', 'G4 C5 E4 A4 E5'),
  T('cvStandard', 'cavaquinho', 'Standard', 'Standard (D G B D)', 'D4 G4 B4 D5'),
  T('cvDGBE', 'cavaquinho', 'Other', 'D G B E', 'D4 G4 B4 E5'),
  T('cveStandard', 'cuatroVe', 'Standard', 'Standard (A D F♯ B)', 'A3 D4 F#4 B3'),
  T('cprStandard', 'cuatroPr', 'Standard', 'Standard (B E A D G)', 'B2 E3 A3 D4 G4'),
  T('trStandard', 'tres', 'Standard', 'Standard (G C E)', 'G3 C4 E4'),
  T('trOld', 'tres', 'Other', 'Old Style (A D F♯)', 'A3 D4 F#4'),
  T('blStandard', 'balalaika', 'Standard', 'Standard (E E A)', 'E4 E4 A4'),
  T('blFolk', 'balalaika', 'Other', 'Folk (G B D)', 'G3 B3 D4'),
];
// ---------- Custom tunings (made by the user, saved in prefs.customTunings) ----------
// Each is saved as { id, instrument, name, spec }; spec is a tuning string like the ones above, with every octave
// written out ('D2 A2 D3 G3 B3 E4'), so it reads back exactly. They show under "Custom" in the Tuning menu.
export const CUSTOM_GROUP = 'Custom';
let CUSTOM = [];
// Replace the custom tunings. Bad entries (wrong string count, unknown instrument, bad notes) are skipped.
export function setCustomTunings(list) {
  CUSTOM = [];
  for (const c of Array.isArray(list) ? list : []) {
    try {
      const i = INSTRUMENTS.find((x) => x.id === c?.instrument);
      if (!i || typeof c.id !== 'string' || !c.id.startsWith('custom') || typeof c.name !== 'string' || !c.name.trim()) continue;
      const t = { id: c.id, instrument: i.id, group: CUSTOM_GROUP, name: c.name.trim(), custom: true, spec: c.spec, ...parseTuning(c.spec, i.id) };
      if (t.strings.length === i.strings && !CUSTOM.some((x) => x.id === t.id)) CUSTOM.push(t);
    } catch { /* skip a broken entry */ }
  }
  return CUSTOM;
}
export const customTunings = () => CUSTOM.map(({ id, instrument, name, spec }) => ({ id, instrument, name, spec }));

// MIDI pitch → note name with its octave (61 → 'C#4' or 'Db4'). flats: spell black keys as flats.
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const pitchName = (p, flats) => (flats ? FLAT_NAMES : SHARP_NAMES)[((p % 12) + 12) % 12];
export const pitchOctave = (p) => Math.floor(p / 12) - 1;
// The tuning string for open-string pitches (bass side first); starts = short strings (banjo), kept as they were.
export function tuningSpec(pitches, flats, starts = []) {
  return pitches.map((p, i) => `${pitchName(p, flats)}${pitchOctave(p)}${starts[i] ? '@' + starts[i] : ''}`).join(' ');
}

const ALL_TUNINGS = () => (CUSTOM.length ? [...TUNINGS, ...CUSTOM] : TUNINGS);
export const tuningById = (id) => ALL_TUNINGS().find((t) => t.id === id) || TUNINGS[0];
export const tuningsFor = (instrument) => ALL_TUNINGS().filter((t) => t.instrument === instrument);

// The tuning to use after switching instrument: one with the same name if the new instrument has it
// (Half-Step Down stays Half-Step Down), otherwise the new instrument's first (standard) tuning.
export function matchingTuning(instrument, fromTuningId) {
  const list = tuningsFor(instrument);
  const from = tuningById(fromTuningId);
  return (list.find((t) => t.name === from.name) || list[0]).id;
}

// Every place on the neck where a note of the key sits. A short string (banjo) starts at its own fret.
// Returns [{ string, fret, note }] where note is the key's spelled note ({ pc, name, iv, degree, place }).
export function scalePositions(key, tuning, frets) {
  const out = [];
  tuning.strings.forEach((open, string) => {
    const openPc = noteToPc(open), start = tuning.starts?.[string] || 0;
    for (let fret = start; fret <= frets; fret++) {
      const note = key.byPc.get((openPc + fret - start) % 12);
      if (note) out.push({ string, fret, note });
    }
  });
  return out;
}
