// The web version's stand-in for the Python side (src/chordakey/api.py): same function names, same answers,
// but everything is kept in this browser's own storage (localStorage) instead of files on disk.
// Used when the page runs as the web app (index.html made by packaging/build_web.py, or ?web on the dev server).
// Nothing here runs on import: app.js calls start() once, in web mode only.
//
// Storage keys:
//   ck.prefs          the preferences (the same object the desktop app keeps in prefs.json, open tabs included)
//   ck.p:<lower name> one project: { name (exact, with .ckey), modified (ms), text (the file's JSON text) }
//   ck.gone           projects deleted or renamed away here, for sync: { <lower name>: { name, deleted (ms) } }
//   ck.lib            when the library parts of the prefs last changed here, for sync: { customTunings: ms, … }
//   ck.sync           the sync settings: { repo 'owner/name', token, owner { id, login }, last (ms), error }
// Project names follow the desktop's file-name rules, so a project can later be copied to the desktop app as a file.

const PREFS_KEY = 'ck.prefs';
const PROJECT_PREFIX = 'ck.p:';
const PROJECT_EXT = '.ckey';
const VERSION = "0.1.0 web"; // filled in by packaging/build_web.py
const BAD_CHARS = /[<>:"/\\|?*\x00-\x1f]/;
const RESERVED = new Set(['con', 'prn', 'aux', 'nul', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => [`com${i}`, `lpt${i}`])]);

// ---------- Storage ----------
function readJson(key) {
  try { const raw = localStorage.getItem(key); return raw == null ? null : JSON.parse(raw); } catch { return null; }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) {
    throw new Error(e?.name === 'QuotaExceededError' ? 'This browser’s storage for ChordaKey is full.' : String(e?.message || e));
  }
}
const projectKey = (fname) => PROJECT_PREFIX + fname.toLowerCase();
function allProjects() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k?.startsWith(PROJECT_PREFIX)) continue;
    const p = readJson(k);
    if (p && typeof p.name === 'string' && typeof p.text === 'string') out.push(p);
  }
  return out;
}

// ---------- Names (same rules as api.py _file_name) ----------
function fileName(name) {
  if (typeof name !== 'string') throw new Error('No name given.');
  let stem = name.trim();
  if (stem.toLowerCase().endsWith(PROJECT_EXT)) stem = stem.slice(0, -PROJECT_EXT.length);
  stem = stem.replace(/[ .]+$/, '');
  if (!stem) throw new Error('Type a name.');
  if (BAD_CHARS.test(stem)) throw new Error('A file name can’t contain \\ / : * ? " < > |');
  if (RESERVED.has(stem.split('.')[0].trim().toLowerCase())) throw new Error(`“${stem}” is a name Windows keeps for itself.`);
  if (stem.length > 120) throw new Error('That name is too long.');
  return stem + PROJECT_EXT;
}

// A fingerprint of a project's text (the desktop uses sha1 of the file; any stable hash will do here).
function sig(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) + (h2 >>> 13);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

// ---------- The API (same names and answers as api.py) ----------
const api = {
  get_config() {
    return { ok: true, version: VERSION.startsWith('__') ? 'web' : VERSION, projectsDir: 'this browser', projectExt: PROJECT_EXT, web: true };
  },

  get_prefs() { return { ok: true, prefs: readJson(PREFS_KEY) || {} }; },
  set_prefs(prefs) {
    // The library (saved chords, custom tunings, favourites) syncs: note when each part changed.
    const old = readJson(PREFS_KEY) || {};
    const times = libTimes(old);
    const changed = LIB_FIELDS.filter((f) => JSON.stringify(old[f] ?? []) !== JSON.stringify(prefs[f] ?? []));
    writeJson(PREFS_KEY, prefs);
    if (changed.length) {
      for (const f of changed) times[f] = Date.now();
      writeJson(LIB_KEY, times);
      localChanged();
    }
    return { ok: true };
  },

  list_projects() {
    const projects = allProjects().map((p) => {
      let data = null;
      try { data = JSON.parse(p.text); } catch { /* damaged */ }
      const valid = !!data && typeof data === 'object' && data.app === 'ChordaKey';
      return { name: p.name, modified: p.modified || 0, summary: valid ? data.names ?? null : null, valid, sig: sig(p.text) };
    });
    projects.sort((a, b) => b.modified - a.modified);
    return { ok: true, folder: 'this browser', projects };
  },

  check_project_name(name) {
    let fname;
    try { fname = fileName(name); } catch (e) { return fail(e.message); }
    return { ok: true, name: fname, exists: readJson(projectKey(fname))?.name ?? null };
  },

  read_project(name) {
    const p = readJson(projectKey(fileName(name)));
    if (!p) return fail(`“${name}” is not in your projects.`, { missing: true });
    let data;
    try { data = JSON.parse(p.text); } catch { return fail(`“${p.name}” is not a ChordaKey project (or it is damaged).`); }
    return { ok: true, name: p.name, data, sig: sig(p.text) };
  },

  write_project(name, data, overwrite = false) {
    const fname = fileName(name);
    const found = readJson(projectKey(fname));
    if (found && !overwrite) return fail(`“${found.name}” already exists.`, { exists: found.name });
    const text = JSON.stringify(data, null, 2);
    const modified = Date.now();
    const exact = found?.name ?? fname; // like Windows: replacing keeps the old spelling
    writeJson(projectKey(exact), { name: exact, modified, text });
    forget(exact);
    localChanged();
    return { ok: true, name: exact, modified, sig: sig(text) };
  },

  rename_project(oldName, newName) {
    const oldKey = projectKey(fileName(oldName));
    const src = readJson(oldKey);
    if (!src) return fail(`“${oldName}” is not in your projects.`, { missing: true });
    const fname = fileName(newName);
    const newKey = projectKey(fname);
    const other = readJson(newKey);
    if (other && newKey !== oldKey) return fail(`“${other.name}” already exists.`, { exists: other.name });
    const now = Date.now(); // a new time, so the new name reaches the other devices
    writeJson(newKey, { ...src, name: fname, modified: now }); // also a change of capitals only (same key)
    if (newKey !== oldKey) { localStorage.removeItem(oldKey); bury(src.name, now); }
    forget(fname);
    localChanged();
    return { ok: true, name: fname };
  },

  show_projects_folder() { return fail('The web version keeps projects in the browser: there is no folder to show.'); },

  set_title(title) { document.title = title; return { ok: true }; },

  // The phone's status bar / browser bar takes the theme's colour.
  set_theme(dark, caption = '') {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
    if (caption) meta.content = caption;
    return { ok: true, applied: false };
  },
};

// Same contract as the Python bridge: never throws, errors come back as { ok: false, error }.
export async function call(name, ...args) {
  const fn = api[name];
  if (!fn) return fail(`Unknown function ${name}.`);
  try { return fn(...args); } catch (e) { return fail(String(e?.message || e)); }
}

// Web mode only: ask the browser to keep this site's storage (not clear it when space runs low),
// and install the offline copy (sw.js, made by the build; not there when serving the source folder).
export function start() {
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator && !VERSION.startsWith('__')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// ---------- Sync (web version only) ----------
// The same projects on every device (phone, computer browser): a copy of everything lives in ONE file,
// chordakey-sync.json, in a private GitHub repository of the user's. The page reads and writes it through the
// GitHub REST API with a fine-grained access key the user makes and pastes on each device (only that repository,
// Contents: read and write). One file means a sync is all or nothing: the file is replaced only if nobody wrote it
// since it was read (GitHub checks its sha), otherwise it is read again and merged again.
//
// The file: { app: 'ChordaKey', kind: 'sync', format: 1, updated (ms),
//   projects: { <lower name>: { name, modified, text } | { name, deleted } },   (deleted = renamed away or deleted)
//   library:  { customTunings | customChords | favorites: { modified, value } } }
// Merging: per project and per library part, the newer one wins (a deletion is newer than an older edit).
// Open tabs, display settings and unsaved changes stay on each device.
const SYNC_KEY = 'ck.sync';
const GONE_KEY = 'ck.gone';
const LIB_KEY = 'ck.lib';
const LIB_FIELDS = ['customTunings', 'customChords', 'favorites'];
const SYNC_FILE = 'chordakey-sync.json';
const SYNC_FORMAT = 1;
// Testing only: ?syncapi=http://127.0.0.1:8797 talks to packaging/mock_github.py instead of GitHub (local pages only).
const API_BASE = (() => {
  const q = new URLSearchParams(location.search).get('syncapi');
  const local = (h) => /^(127\.0\.0\.1|localhost)$/.test(h);
  try { if (q && local(location.hostname) && local(new URL(q).hostname)) return q.replace(/\/$/, ''); } catch { /* bad URL */ }
  return 'https://api.github.com';
})();

let hooks = {};          // from app.js: before (save what's waiting), pulled (sync brought changes: apply them now), after (result)
let dirty = false;       // something here changed since the last sync started
let timer = 0, running = null, again = false, lastTry = 0, busy = false;

const settings = () => readJson(SYNC_KEY) || {};
const linked = () => { const s = settings(); return !!(s.repo && s.token); };
function saveSettings(changes) { writeJson(SYNC_KEY, { ...settings(), ...changes }); }

// When each library part last changed here. The first time: now for a part that has something in it (so a device that
// already has saved chords doesn't lose them to an empty copy elsewhere), "never" for an empty one.
function libTimes(stored = readJson(PREFS_KEY) || {}) {
  const t = readJson(LIB_KEY);
  if (t && typeof t === 'object') return t;
  const out = {};
  for (const f of LIB_FIELDS) out[f] = Array.isArray(stored[f]) && stored[f].length ? Date.now() : 0;
  writeJson(LIB_KEY, out);
  return out;
}
function bury(name, when) { const g = readJson(GONE_KEY) || {}; g[name.toLowerCase()] = { name, deleted: when }; writeJson(GONE_KEY, g); }
function forget(name) {
  const g = readJson(GONE_KEY);
  if (g && g[name.toLowerCase()]) { delete g[name.toLowerCase()]; writeJson(GONE_KEY, g); }
}
function localChanged() { dirty = true; if (linked()) schedule(2000); }
function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => syncNow(), ms); }

// Text ↔ base64 (GitHub sends and takes file contents as base64 of the UTF-8 bytes).
function toB64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const fromB64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

class SyncError extends Error { constructor(message, code = 'error') { super(message); this.code = code; } }

async function gh(path, { method = 'GET', body, token = settings().token } = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, { method, cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new SyncError('Can’t reach GitHub (no internet?). ChordaKey tries again by itself.', 'offline');
  }
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, body: json };
}
function httpError(status, body, repo) {
  const msg = String(body?.message || '');
  if (status === 401) return new SyncError('GitHub didn’t accept the access key (it may have expired). Open File → Sync to paste a new one.', 'auth');
  if (status === 403 && /rate limit/i.test(msg)) return new SyncError('GitHub says there were too many requests. ChordaKey tries again later.', 'busy');
  if (status === 403) return new SyncError(`The access key isn’t allowed to change “${repo}”. It needs Contents: Read and write.`, 'auth');
  if (status === 404) return new SyncError(`Can’t find the repository “${repo}”, or the access key isn’t allowed to use it.`, 'auth');
  if (status >= 500) return new SyncError('GitHub is having trouble right now. ChordaKey tries again later.', 'busy');
  return new SyncError(`GitHub answered ${status}${msg ? `: ${msg}` : ''}.`);
}

// The sync file as it is on GitHub now: { doc (null when there is none yet), sha }.
async function readRemote() {
  const { repo } = settings();
  const r = await gh(`/repos/${repo}/contents/${SYNC_FILE}`);
  if (r.status === 404) { // no file yet (or no repository: check which)
    const rr = await gh(`/repos/${repo}`);
    if (rr.status !== 200) throw httpError(rr.status, rr.body, repo);
    return { doc: null, sha: null };
  }
  if (r.status !== 200 || !r.body?.sha) throw httpError(r.status, r.body, repo);
  let b64 = r.body.content;
  if (!b64 && r.body.size > 0) { // over 1 MB: the contents API leaves it out, the blob API has it
    const b = await gh(`/repos/${repo}/git/blobs/${r.body.sha}`);
    if (b.status !== 200) throw httpError(b.status, b.body, repo);
    b64 = b.body.content;
  }
  let doc = null;
  try { doc = JSON.parse(fromB64(b64 || '')); } catch { /* checked below */ }
  if (!doc || doc.app !== 'ChordaKey' || doc.kind !== 'sync') throw new SyncError(`${SYNC_FILE} in “${repo}” is not a ChordaKey sync file (or it is damaged).`);
  if (doc.format > SYNC_FORMAT) throw new SyncError('Your projects were synced by a newer ChordaKey. Reload this page to update it.', 'newer');
  return { doc, sha: r.body.sha };
}

// Replace the file, only if it is still the one read (sha). False = another device wrote it first: read it again.
async function writeRemote(doc, sha, message) {
  const s = settings();
  const body = { message, content: toB64(JSON.stringify(doc, null, 1)), ...(sha ? { sha } : {}) };
  if (s.owner?.id && s.owner?.login) {
    // The user's GitHub "noreply" address, never their real one.
    const who = { name: 'ChordaKey', email: `${s.owner.id}+${s.owner.login}@users.noreply.github.com` };
    body.author = who; body.committer = who;
  }
  const r = await gh(`/repos/${s.repo}/contents/${SYNC_FILE}`, { method: 'PUT', body });
  if (r.status === 409 || (r.status === 422 && /sha/i.test(String(r.body?.message)))) return false;
  if (r.status !== 200 && r.status !== 201) throw httpError(r.status, r.body, s.repo);
  return true;
}

const okEntry = (e, key) => {
  if (!e || typeof e !== 'object' || typeof e.name !== 'string' || e.name.toLowerCase() !== key) return false;
  try { if (fileName(e.name) !== e.name) return false; } catch { return false; }
  return Number.isFinite(e.deleted) || (Number.isFinite(e.modified) && typeof e.text === 'string');
};

// Merge the file read from GitHub with what this device has. What is newer there is written here at once (and handed
// to app.js through hooks.pulled before anything else can run); returns the file to write back, or null if GitHub
// already has everything.
function merge(doc) {
  const projects = {}, library = {};
  for (const [k, e] of Object.entries(doc?.projects || {})) if (okEntry(e, k)) projects[k] = e;
  for (const f of LIB_FIELDS) { const e = doc?.library?.[f]; if (e && Number.isFinite(e.modified) && Array.isArray(e.value)) library[f] = e; }
  const out = { pulled: [], removed: [], renamed: [], pushed: [], library: null };
  const removedText = new Map(), pulledText = new Map();
  const local = new Map(allProjects().map((p) => [p.name.toLowerCase(), p]));
  const gone = readJson(GONE_KEY) || {};
  const time = (e) => (e ? e.deleted ?? e.modified ?? 0 : -1);
  for (const k of new Set([...Object.keys(projects), ...local.keys(), ...Object.keys(gone)])) {
    const lp = local.get(k);
    const l = lp ? { name: lp.name, modified: lp.modified || 0, text: lp.text } : gone[k] ? { name: gone[k].name, deleted: gone[k].deleted } : null;
    const r = projects[k];
    if (time(l) > time(r)) { projects[k] = l; out.pushed.push(l.name); }
    else if (time(r) > time(l)) {
      if (r.deleted != null) {
        if (lp) { localStorage.removeItem(PROJECT_PREFIX + k); out.removed.push(lp.name); removedText.set(lp.name, lp.text); }
        gone[k] = { name: r.name, deleted: r.deleted };
      } else {
        writeJson(PROJECT_PREFIX + k, { name: r.name, modified: r.modified, text: r.text });
        delete gone[k];
        out.pulled.push(r.name);
        pulledText.set(r.name, r.text);
      }
    }
  }
  writeJson(GONE_KEY, gone);
  // A project that went under one name and came under another with the same contents was renamed on the other device.
  for (const [from, text] of removedText) {
    const to = [...pulledText].find(([n, t]) => t === text && !out.renamed.some((x) => x[1] === n))?.[0];
    if (to) { out.renamed.push([from, to]); out.removed.splice(out.removed.indexOf(from), 1); out.pulled.splice(out.pulled.indexOf(to), 1); }
  }
  const prefs = readJson(PREFS_KEY) || {};
  const times = libTimes(prefs);
  let pushedLib = false;
  for (const f of LIB_FIELDS) {
    const lt = times[f] || 0, r = library[f], rt = r ? r.modified : -1;
    if (lt > rt && lt > 0) { library[f] = { modified: lt, value: Array.isArray(prefs[f]) ? prefs[f] : [] }; pushedLib = true; }
    else if (rt > lt) { prefs[f] = r.value; times[f] = rt; (out.library ||= {})[f] = r.value; }
  }
  if (out.library) { writeJson(PREFS_KEY, prefs); writeJson(LIB_KEY, times); }
  if (out.pulled.length || out.removed.length || out.renamed.length || out.library) hooks.pulled?.(out);
  const next = out.pushed.length || pushedLib
    ? { app: 'ChordaKey', kind: 'sync', format: SYNC_FORMAT, updated: Date.now(), projects, library } : null;
  return { out, next, pushedLib };
}

function device() {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'a browser';
}

async function syncOnce() {
  lastTry = Date.now();
  busy = true;
  hooks.before?.(); // may save prefs, which would schedule another sync: this one covers it
  clearTimeout(timer);
  dirty = false;
  const total = { pulled: new Set(), removed: new Set(), renamed: [], pushed: new Set(), library: null };
  try {
    for (let attempt = 0; ; attempt++) {
      const { doc, sha } = await readRemote();
      const { out, next, pushedLib } = merge(doc);
      out.pulled.forEach((n) => total.pulled.add(n));
      out.removed.forEach((n) => total.removed.add(n));
      total.renamed.push(...out.renamed);
      if (out.library) total.library = { ...total.library, ...out.library };
      if (!next) break;
      const what = [out.pushed.length && `${out.pushed.length} project${out.pushed.length > 1 ? 's' : ''}`, pushedLib && 'library'].filter(Boolean).join(' + ');
      if (await writeRemote(next, sha, `Sync from ${device()}: ${what}`)) { out.pushed.forEach((n) => total.pushed.add(n)); break; }
      if (attempt >= 4) throw new SyncError('Another device kept syncing at the same moment. ChordaKey tries again later.', 'busy');
    }
    saveSettings({ last: Date.now(), error: null, errorCode: null });
    busy = false;
    const res = { ok: true, pulled: [...total.pulled], removed: [...total.removed], renamed: total.renamed, pushed: [...total.pushed], library: total.library };
    hooks.after?.(res);
    return res;
  } catch (e) {
    const res = { ok: false, error: String(e?.message || e), code: e?.code || 'error' };
    if (res.code !== 'offline') saveSettings({ error: res.error, errorCode: res.code });
    dirty = true; // try again next time
    busy = false;
    hooks.after?.(res);
    return res;
  }
}

// Sync now (one at a time: a call while one runs makes one more run after it).
export function syncNow() {
  clearTimeout(timer);
  if (!linked()) return Promise.resolve({ ok: false, error: 'Sync is not set up on this device.', code: 'unlinked' });
  if (running) { again = true; return running; }
  running = syncOnce().finally(() => {
    running = null;
    if (again) { again = false; schedule(300); }
  });
  return running;
}

export function syncInfo() {
  const s = settings();
  return { linked: linked(), repo: s.repo || '', last: s.last || 0, error: s.error || null, keyRefused: s.errorCode === 'auth', running: busy, suggest: suggestRepo() };
}
// On the published site (<owner>.github.io) the repository is most likely <owner>/chordakey-projects.
function suggestRepo() {
  const m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
  return m ? `${m[1]}/chordakey-projects` : '';
}

// Check the repository and the key, then keep them on this device. The repository must be private.
export async function linkSync(repo, token) {
  repo = String(repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  token = String(token || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ok: false, error: 'Write the repository as owner/name, e.g. someone/chordakey-projects.' };
  if (!token) return { ok: false, error: 'Paste the access key.' };
  try {
    const r = await gh(`/repos/${repo}`, { token });
    if (r.status === 401) return { ok: false, error: 'GitHub didn’t accept this access key. Check that you copied all of it (it starts with github_pat_).' };
    if (r.status !== 200) throw httpError(r.status, r.body, repo);
    if (r.body?.private !== true) return { ok: false, error: `“${repo}” is public: anyone could read your projects there. Make it private on GitHub first.` };
    writeJson(SYNC_KEY, { repo: r.body.full_name || repo, token, owner: { id: r.body.owner?.id, login: r.body.owner?.login }, last: 0, error: null });
    dirty = true;
    return { ok: true, repo: r.body.full_name || repo };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// Forget the key on this device (the projects stay here, and on GitHub).
export function unlinkSync() { clearTimeout(timer); localStorage.removeItem(SYNC_KEY); return { ok: true }; }

// app.js: hooks, then the first sync. After that it syncs by itself: 2 s after a change here, when the app comes back
// to the front (at most every 15 s), when the connection comes back, every 3 minutes while shown, and when it is
// hidden with changes not yet sent (a phone may close it then).
export function startSync(h) {
  hooks = h || {};
  const visible = () => document.visibilityState === 'visible';
  const ifStale = () => { if (linked() && Date.now() - lastTry > 15000) syncNow(); };
  document.addEventListener('visibilitychange', () => {
    if (!linked()) return;
    if (visible()) ifStale();
    else if (dirty) syncNow();
  });
  window.addEventListener('focus', ifStale);
  window.addEventListener('online', () => { if (linked()) syncNow(); });
  setInterval(() => { if (linked() && visible()) syncNow(); }, 180000);
  if (linked()) syncNow();
}
