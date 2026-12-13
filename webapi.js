// The web version's stand-in for the Python side (src/chordakey/api.py): same function names, same answers,
// but everything is kept in this browser's own storage (localStorage) instead of files on disk.
// Used when the page runs as the web app (index.html made by packaging/build_web.py, or ?web on the dev server).
// Nothing here runs on import: app.js calls start() once, in web mode only.
//
// Storage keys:
//   ck.prefs          the preferences (the same object the desktop app keeps in prefs.json, open tabs included)
//   ck.p:<lower name> one project: { name (exact, with .ckey), modified (ms), text (the file's JSON text) }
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
  set_prefs(prefs) { writeJson(PREFS_KEY, prefs); return { ok: true }; },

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
    writeJson(newKey, { ...src, name: fname }); // also a change of capitals only (same key)
    if (newKey !== oldKey) localStorage.removeItem(oldKey);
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
