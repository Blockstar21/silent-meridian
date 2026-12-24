// Device save with a stable key and a version number. Updates never wipe progress:
// load() fills any field a newer build adds, and old fields are kept as they are.
// When Blake's Firebase accounts kit is wired in, it can use this as its localSave adapter.
export const SAVE_KEY = 'silent-meridian:save';
export const SAVE_VERSION = 1;

const mem = {};
function defaults() {
  return {
    v: SAVE_VERSION,
    created: Date.now(),
    missions: {},          // id -> { cleared:{diff:true}, best:{diff:{time,rank,acc}} }
    unlocks: { tracers: false, goldWhisper: false, infiniteAmmo: false },
    mods: { tracers: false, goldWhisper: false, infiniteAmmo: false },
    settings: { sens: 1, invert: false, volume: 0.8, music: 0.5, fov: 72, aimAssist: true, gfx: 'auto' },
    stats: { kills: 0, headshots: 0, shots: 0, hits: 0, missions: 0 },
    seenHome: false
  };
}
function fill(base, src) {
  for (const k in base) {
    if (src[k] === undefined || src[k] === null) src[k] = base[k];
    else if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) && typeof src[k] === 'object') fill(base[k], src[k]);
  }
  return src;
}
export function loadSave() {
  let raw = null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { raw = mem[SAVE_KEY] || null; }
  let s = null;
  try { s = raw ? JSON.parse(raw) : null; } catch (e) { s = null; }
  if (!s || typeof s !== 'object') s = defaults();
  fill(defaults(), s);
  // future migrations go here: if (s.v < 2) {...}
  s.v = Math.max(s.v || 1, SAVE_VERSION);
  return s;
}
export function writeSave(s) {
  const j = JSON.stringify(s);
  try { localStorage.setItem(SAVE_KEY, j); } catch (e) { mem[SAVE_KEY] = j; }
}
export function missionRec(s, id) {
  if (!s.missions[id]) s.missions[id] = { cleared: {}, best: {} };
  const m = s.missions[id];
  m.cleared = m.cleared || {}; m.best = m.best || {};
  return m;
}
