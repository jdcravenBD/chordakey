// Sound: plays real recordings of instruments (sounds/<set>/<midi>.ogg; where they come from: sounds/SOURCES.txt).
// Each set has a recording every few half steps; a note in between plays the nearest recording a little faster or
// slower. No sound is generated. Pure playback, no music theory: the app says which pitches (MIDI numbers) to play.
//
// Sets: steel (steel-string guitar), nylon (nylon-string guitar), bass, uke, banjo. A note far outside a set's
// recordings (more than MAX_STRETCH half steps away) is played by the set's FALLBACK instead.

const MAX_STRETCH = 5;
const FALLBACK = { steel: 'nylon', nylon: 'steel', bass: 'steel', uke: 'nylon', banjo: 'steel' };

let ctx = null;
let master = null;
let index = null;            // sounds.json: { set: { name, notes: [[midi, cents], ...] } }
let indexLoad = null;
const buffers = new Map();   // 'set/midi' → AudioBuffer
const loads = new Map();     // 'set' → Promise (every file of the set)
let voices = [];             // { src, gain, voice, start }
let volume = 0.8;
let muted = false;

function context() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    // A light compressor keeps a full strum from clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(comp).connect(ctx.destination);
  }
  return ctx;
}

async function loadIndex() {
  if (!indexLoad) indexLoad = fetch('sounds/sounds.json').then((r) => r.json()).then((j) => (index = j));
  return indexLoad;
}

// Fetch and decode every recording of a set (a few hundred kB). Safe to call often.
export function loadSet(set) {
  if (loads.has(set)) return loads.get(set);
  const p = (async () => {
    await loadIndex();
    const ac = context();
    const info = index[set];
    if (!info) throw new Error(`No sound set "${set}"`);
    await Promise.all(info.notes.map(async ([midi]) => {
      const data = await (await fetch(`sounds/${set}/${midi}.ogg`)).arrayBuffer();
      buffers.set(`${set}/${midi}`, await ac.decodeAudioData(data));
    }));
  })();
  loads.set(set, p);
  p.catch(() => loads.delete(set));
  return p;
}
// The set, and its fallback, ready to play.
export async function ready(set) {
  await loadSet(set);
  await loadSet(FALLBACK[set]);
  const ac = context();
  if (ac.state !== 'running') await ac.resume();
}
export const setNames = async () => { await loadIndex(); return Object.fromEntries(Object.entries(index).map(([k, v]) => [k, v.name])); };

// Which recording plays a pitch: the nearest in the set, or in its fallback when the set has none close enough.
function pick(set, midi) {
  const near = (s) => index[s].notes.reduce((b, n) => (!b || Math.abs(n[0] - midi) < Math.abs(b[0] - midi) ? n : b), null);
  let s = set, n = near(set);
  if (Math.abs(n[0] - midi) > MAX_STRETCH) {
    const f = near(FALLBACK[set]);
    if (Math.abs(f[0] - midi) < Math.abs(n[0] - midi)) { s = FALLBACK[set]; n = f; }
  }
  return { set: s, midi: n[0], cents: n[1] };
}

// Play one note. Call ready(set) first (the play functions in the app do).
//   at:     seconds from now
//   voice:  a string's id; a new note on the same string stops the one before (as on a real instrument)
//   gain:   0–1 loudness of this note
//   cents:  extra tuning (a pair of strings is never exactly in tune)
//   length: seconds before the note is damped (default: it rings out)
export const log = []; // the last notes played (for testing)
export function playNote(midi, { set, at = 0, voice = null, gain = 0.8, cents = 0, length = null } = {}) {
  if (!index || !ctx) return;
  const p = pick(set, midi);
  log.push({ midi, at, voice, from: `${p.set}/${p.midi}` });
  if (log.length > 64) log.shift();
  const buf = buffers.get(`${p.set}/${p.midi}`);
  if (!buf) return;
  const t0 = ctx.currentTime + 0.01 + Math.max(0, at);
  if (voice != null) {
    for (const v of voices) if (v.voice === voice && v.start <= t0) damp(v, t0);
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 2 ** ((midi - p.midi) / 12 + (p.cents + cents) / 1200);
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start(t0);
  const v = { src, gain: g, voice, start: t0 };
  voices.push(v);
  if (length != null) damp(v, t0 + length);
  src.onended = () => { voices = voices.filter((x) => x !== v); };
}

// Fade a note out quickly from time t (a finger lifting off the string).
function damp(v, t, fade = 0.06) {
  try {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, fade / 3);
    v.src.stop(t + fade * 2);
  } catch { /* already stopped */ }
}

// Stop everything, also the notes still waiting to start.
export function stopAll() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const v of voices) {
    if (v.start > t) { try { v.src.stop(); } catch { /* not started */ } } else damp(v, t, 0.04);
  }
  voices = [];
}

// The metronome: a real claves recording (sounds/click/hi.ogg for the first beat of a bar, lo.ogg for the others).
const clicks = {};
let clickLoad = null;
export function loadClick() {
  if (!clickLoad) {
    clickLoad = (async () => {
      const ac = context();
      await Promise.all(['hi', 'lo'].map(async (n) => {
        clicks[n] = await ac.decodeAudioData(await (await fetch(`sounds/click/${n}.ogg`)).arrayBuffer());
      }));
      if (ac.state !== 'running') await ac.resume();
    })();
    clickLoad.catch(() => { clickLoad = null; });
  }
  return clickLoad;
}
// One click, at seconds from now; accent = the first beat of a bar.
export function playClick(accent, { at = 0, gain = 0.55 } = {}) {
  const buf = clicks[accent ? 'hi' : 'lo'];
  if (!buf || !ctx) return;
  log.push({ click: accent ? 'hi' : 'lo', at });
  if (log.length > 64) log.shift();
  const t0 = ctx.currentTime + 0.01 + Math.max(0, at);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start(t0);
  const v = { src, gain: g, voice: null, start: t0 };
  voices.push(v);
  src.onended = () => { voices = voices.filter((x) => x !== v); };
}

export const now = () => (ctx ? ctx.currentTime : 0);
export function setVolume(v) { volume = v; if (master) master.gain.setTargetAtTime(muted ? 0 : v, ctx.currentTime, 0.02); }
export function setMuted(m) { muted = m; if (master) master.gain.setTargetAtTime(m ? 0 : volume, ctx.currentTime, 0.02); if (m) stopAll(); }
export const contextState = () => (ctx ? ctx.state : 'none');
// Pause everything that sounds or is waiting to start (the audio clock stops), and carry on from there.
export async function pause() { if (ctx && ctx.state === 'running') await ctx.suspend(); }
export async function resume() { if (ctx && ctx.state !== 'running') await ctx.resume(); }
