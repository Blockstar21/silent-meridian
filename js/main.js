import * as THREE from 'three';
import { Level, MISSIONS, DIFFS } from './level.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Guard } from './guard.js';
import { Player, WEAPONS } from './player.js';
import { initAudio, sfxPlay, setVolumes, setMusic, setAmbience, updateAmbience } from './audio.js';
import { loadSave, writeSave, missionRec } from './save.js';
import { gfxHigh, softShadows } from './fx.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const $ = id => document.getElementById(id);
const BUILD = 'Update 130';
const save = loadSave();
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const lowEnd = isTouch;
const HQ = gfxHigh(save, lowEnd); // the Graphics setting in Options: Full, Phone, or Auto (Phone on touch devices)
const softOK = HQ && softShadows();
if (isTouch) document.body.classList.add('touch');

// ---------------------------------------------------------------- renderer
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, lowEnd ? 1.75 : 2)); // sharp, smooth edges on phones too
renderer.shadowMap.enabled = true; renderer.shadowMap.type = softOK ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap; // Full: soft shadows that widen with distance
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
const camera = new THREE.PerspectiveCamera(save.settings.fov, 1, 0.05, 600); game_dbg_cam: { window.__cam = camera; } // test hook: lets the sweep pictures find what is on screen
const dolly = new THREE.Group(); dolly.add(camera);
// emissive bloom (Update 128, Full graphics only): only the brightest things (lamp bulbs and halos, muzzle flashes,
// screens, the exit beacon, candle glow) spill a soft glow, worked out at reduced size. The threshold sits well above
// anything a guard wears, so guards never glow. Phones skip it; VR skips it too.
let composer = null, bloomRP = null, bloomP = null;
function makeBloom() {
  if (!HQ || composer) return;
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
  bloomRP = new RenderPass(new THREE.Scene(), camera); composer.addPass(bloomRP);
  bloomP = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.55, 0.45, 0.92); composer.addPass(bloomP); bloomFor(game.mission);
  // sweep fix: one bad (NaN or infinite) pixel anywhere in the frame got blurred by the glow across most of the
  // screen and turned it black. The bright-pixel filter now drops such pixels and caps extreme highlights.
  { const hp = bloomP.materialHighPassFilter; hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = texture2D( tDiffuse, vUv ); if (any(isnan(texel)) || any(isinf(texel))) texel = vec4(0.0); texel.rgb = min(texel.rgb, vec3(32.0));'); hp.needsUpdate = true; }
  composer.addPass(new OutputPass());
}
// sunlit snow and sand are brighter than the night threshold, so by day only the sun's own glare may bloom
// (sweep fix: Whiteout Relay washed out white on Full graphics)
function bloomFor(m) { if (!bloomP || !m) return; const night = !!m.night; bloomP.threshold = night ? 0.95 : 4.0; bloomP.strength = night ? 0.42 : 0.25; bloomP.radius = night ? 0.22 : 0.2; } // sweep fix: a tighter night glow, so a guard's weapon light no longer swells into a big pale disc
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); if (composer) composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); checkRotate(); }
addEventListener('resize', resize);

// ---------------------------------------------------------------- game state
const game = {
  scene: null, world: null, level: null, reflectors: [], hq: false, player: null, guards: [], mission: MISSIONS[0], diff: 0, mods: save.mods,
  alarm: { on: false, t: 0, count: 0, spawned: 0 }, running: false, paused: true, t: 0,
  stats: null, objectives: [], fx: [], decals: [], gadgets: { emp: 2, scanT: 0, scanCd: 0 },
  toast, noise, tracer, hurtPlayer, triggerAlarm, nearestPanel, onSpotted, onGuardDown, panOf, casing
};
window.__game = game; game._dbg = {};
game.player = new Player(game);
camera.add(game.player.view);

let toastT = 0;
function toast(msg, secs = 2.6) { $('toast').textContent = msg; $('toast').style.opacity = 1; toastT = secs; }
function panOf(p) {
  const pl = game.player; const a = Math.atan2(p.x - pl.pos.x, p.z - pl.pos.z) - Math.atan2(-Math.sin(pl.yaw), -Math.cos(pl.yaw));
  return Math.max(-1, Math.min(1, Math.sin(a)));
}
function noise(x, z, r, loud, src) {
  for (const g of game.guards) { if (g === src || g.dead) continue; const d = Math.hypot(g.pos.x - x, g.pos.z - z); if (d < r) g.hear(x, z, loud >= 2 && d < r * 0.7 ? 2 : (loud ? 1 : (d < r ? 1 : 0))); }
}
function nearestPanel(pos) {
  let best = null, bd = 1e9;
  for (const p of game.level.panels) { if (p.broken || p.disabledT > 0) continue; const d = p.pos.distanceTo(pos); if (d < bd) { bd = d; best = p; } }
  return best;
}
function onSpotted() { game.stats.spotted++; }
function onGuardDown(g, part) {
  game.stats.kills++; save.stats.kills++;
  if (part === 'head') { game.stats.heads++; save.stats.headshots++; }
}
function triggerAlarm(msg) {
  const A = game.alarm; if (A.on) { A.t = 0; return; }
  A.on = true; A.t = 0; A.count++; A.spawned = 0; game.stats.alarms++;
  toast(msg + '. Alarm!', 3); setMusic(true, true);
  for (const g of game.guards) if (!g.dead && g.state !== 'alert') { g.last.copy(game.player.pos); g.setAlert(false); g.searchT = 12; }
  const na = game.objectives.find(o => o.type === 'noAlarm');
  if (na && !na.failed) { na.failed = true; setTimeout(() => endMission(false, 'The alarm sounded.'), 1400); }
}
function hurtPlayer(dmg, from) {
  const p = game.player; if (!p.alive || game.godT > 0) return;
  if (p.armor > 0) { const a = Math.min(p.armor, dmg); p.armor -= a; dmg -= a; sfxPlay.armor(); }
  p.hp -= dmg; if (dmg > 0) sfxPlay.hurt();
  game.dmgFlash = 1;
  game.dmgDir = Math.atan2(from.x - p.pos.x, from.z - p.pos.z);
  if (navigator.vibrate && isTouch) try { navigator.vibrate(40); } catch (e) { }
  rumble(0.5, 120);
  if (p.hp <= 0) { p.hp = 0; p.alive = false; setTimeout(() => endMission(false, 'Agent down.'), 1600); }
}
function rumble(s, ms) {
  try { for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) if (gp && gp.vibrationActuator) gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: s, weakMagnitude: s }); } catch (e) { }
}

// ---------------------------------------------------------------- effects
const fxGroup = () => game.scene;
const sparkTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })();
function puff(pos, color, n = 6, size = 0.18, spd = 1.5) {
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color, transparent: true, depthWrite: false }));
    s.position.copy(pos); s.scale.setScalar(size); fxGroup().add(s);
    game.fx.push({ o: s, v: new THREE.Vector3((Math.random() - 0.5) * spd, Math.random() * spd, (Math.random() - 0.5) * spd), t: 0, life: 0.35 + Math.random() * 0.3, g: color === 0xffd27a ? 9 : 2, grow: color === 0xffd27a ? 0 : 1.5 });
  }
}
const decalGeo = new THREE.CircleGeometry(0.05, 10);
const decalMat = new THREE.MeshBasicMaterial({ color: 0x15120f, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
const debGeo = new THREE.TetrahedronGeometry(0.018), debMat = new THREE.MeshStandardMaterial({ color: 0x6d6a66, roughness: 0.9 });
function debris(pos, n) {
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(debGeo, debMat); m.position.copy(pos).addScaledVector(n, 0.03); fxGroup().add(m);
    const v = n.clone().multiplyScalar(1.5 + Math.random() * 1.5).add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2));
    game.fx.push({ o: m, v, t: 0, life: 0.6, g: 9, grow: 0, solid: true });
  }
}
function smoke(pos, n) {
  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: 0xb8b8b8, transparent: true, depthWrite: false, opacity: 0.35 }));
    s.position.copy(pos); s.scale.setScalar(0.06); fxGroup().add(s);
    game.fx.push({ o: s, v: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.35 + Math.random() * 0.2, (Math.random() - 0.5) * 0.3), t: 0, life: 0.7, g: -0.2, grow: 2.2, a0: 0.35 });
  }
}
function decal(point, normal) {
  const d = new THREE.Mesh(decalGeo, decalMat); d.position.copy(point).addScaledVector(normal, 0.01);
  d.lookAt(point.clone().add(normal)); fxGroup().add(d); game.decals.push(d);
  if (game.decals.length > 60) { const o = game.decals.shift(); o.parent && o.parent.remove(o); }
}
const casGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.02, 10), casMat = new THREE.MeshStandardMaterial({ color: 0xc9a04a, metalness: 0.9, roughness: 0.3 });
const casings = [];
function casing(kind) {
  if (vrOn || !game.scene) return;
  const c = new THREE.Mesh(casGeo, casMat); const p = new THREE.Vector3(); game.player.flash.getWorldPosition(p);
  const back = new THREE.Vector3(); camera.getWorldDirection(back); p.addScaledVector(back, -0.2);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  c.position.copy(p); game.scene.add(c);
  const v = right.multiplyScalar(1.6 + Math.random()).add(new THREE.Vector3(0, 1.8 + Math.random(), 0)).addScaledVector(back, -0.3);
  casings.push({ o: c, v, t: 0, spin: new THREE.Vector3(Math.random() * 20, Math.random() * 20, 0), rest: false });
  if (casings.length > 30) { const o = casings.shift(); o.o.parent && o.o.parent.remove(o.o); }
}
function updateCasings(dt) {
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i]; c.t += dt;
    if (!c.rest) { c.v.y -= 9.8 * dt; c.o.position.addScaledVector(c.v, dt); c.o.rotation.x += c.spin.x * dt; c.o.rotation.y += c.spin.y * dt;
      if (c.o.position.y < 0.006) { c.o.position.y = 0.006; if (Math.abs(c.v.y) < 1) { c.rest = true; c.o.rotation.set(Math.PI / 2, Math.random() * 6, 0, 'YXZ'); if (game.player.pos.distanceTo(c.o.position) < 8) sfxPlay.click(); } else { c.v.y *= -0.35; c.v.x *= 0.5; c.v.z *= 0.5; } } }
    if (c.t > 6) { c.o.parent && c.o.parent.remove(c.o); casings.splice(i, 1); }
  }
}
const printGeo = new THREE.CircleGeometry(0.075, 12); printGeo.scale(1, 1.9, 1);
const printMat = new THREE.MeshStandardMaterial({ color: 0xbcc8d6, roughness: 1, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
const prints = []; let printSide = 1;
function footprint() {
  if (!game.mission.snow || !game.scene) return;
  const p = game.player; const m = new THREE.Mesh(printGeo, printMat);
  printSide = -printSide;
  m.position.set(p.pos.x + Math.cos(p.yaw) * 0.13 * printSide, 0.01, p.pos.z - Math.sin(p.yaw) * 0.13 * printSide);
  m.rotation.set(-Math.PI / 2, 0, p.yaw); game.scene.add(m); prints.push(m);
  if (prints.length > 80) { const o = prints.shift(); o.parent && o.parent.remove(o); }
}
game.footprint = footprint;
function tracer(a, b, color = 0xffe7a8) {
  const g = new THREE.BufferGeometry().setFromPoints([a.clone(), b.clone()]);
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
  fxGroup().add(l); game.fx.push({ o: l, t: 0, life: 0.08, line: true });
}
function updateFx(dt) {
  for (let i = game.fx.length - 1; i >= 0; i--) {
    const f = game.fx[i]; f.t += dt;
    if (f.v) { f.v.y -= f.g * dt; f.o.position.addScaledVector(f.v, dt); f.o.scale.multiplyScalar(1 + f.grow * dt); }
    if (!f.solid) f.o.material.opacity = Math.max(0, 1 - f.t / f.life) * (f.a0 || 1); else f.o.rotation.x += dt * 12;
    if (f.t >= f.life) { f.o.parent && f.o.parent.remove(f.o); if (!f.solid) f.o.material.dispose(); if (f.line) f.o.geometry.dispose(); game.fx.splice(i, 1); }
  }
}

// ---------------------------------------------------------------- sky and reflections
let envTex = null;
function environment() {
  if (envTex) return envTex;
  const pm = new THREE.PMREMGenerator(renderer);
  envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
  return envTex;
}
const SKIES = {
  dusk: { top: 0x3b5584, hor: 0xf0a868, sun: 0xffc286, fog: 0xd9a57c, hemi: [0xffd6ae, 0x6b4a34, 0.95], light: [0xffb878, 2.6], pos: [-70, 16, -45], env: 0.5, exp: 1.08, stars: 0 },
  twilight: { top: 0x121a3a, hor: 0x7a5576, sun: 0xd8b8ff, fog: 0x2a2744, hemi: [0xa8aee0, 0x3a3024, 1.5], light: [0xc8b8ff, 1.1], pos: [40, 30, -50], env: 0.18, exp: 1.25, stars: 1 }
};
function skyDome(scene, night, sunDir, preset) {
  const P = preset && SKIES[preset];
  const top = new THREE.Color(P ? P.top : night ? 0x050b16 : 0x6f95c2);
  const hor = new THREE.Color(P ? P.hor : night ? 0x1a2a3e : 0xd5e0ea);
  const sunC = new THREE.Color(P ? P.sun : night ? 0xa9c2e8 : 0xfff2d6);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: top }, hor: { value: hor }, sunC: { value: sunC }, sunDir: { value: sunDir.clone().normalize() }, night: { value: (P ? P.stars : night) ? 1 : 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 sunC; uniform vec3 sunDir; uniform float night; varying vec3 vD;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
      void main(){ float y = max(vD.y, 0.0); vec3 c = mix(hor, top, pow(y, 0.55));
        float sd = max(dot(normalize(vD), sunDir), 0.0);
        c += sunC * (pow(sd, 900.0) * 3.0 + pow(sd, 40.0) * 0.25 + pow(sd, 6.0) * (0.12 - night * 0.08));
        if (night > 0.5) { vec3 q = floor(vD * 340.0); float st = step(0.9965, h(q)) * smoothstep(0.05, 0.4, vD.y); c += vec3(st) * 0.8; }
        if (vD.y < 0.0) c = hor * (1.0 - min(-vD.y * 3.0, 0.4));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), m); dome.renderOrder = -1; dome.frustumCulled = false;
  scene.add(dome); return dome;
}

// ---------------------------------------------------------------- mission setup
function disposeScene(s) {
  if (!s) return;
  s.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => m.dispose()); } });
}
function startMission(mi, diff, vr = false) { clearHeld();
  disposeScene(game.scene);
  backdrop = false; const m = MISSIONS[mi]; game.mission = m; game.mi = mi; game.diff = diff; game.mods = save.mods;
  const scene = new THREE.Scene(); game.scene = scene;
  scene.add(dolly); dolly.position.set(0, 0, 0); dolly.rotation.set(0, 0, 0);
  if (m.night) {
    scene.background = new THREE.Color(0x101e2e); scene.fog = new THREE.FogExp2(0x122234, 0.017);
    scene.add(new THREE.HemisphereLight(0x7f9ab8, 0x2a2218, 1.05));
    var sun = new THREE.DirectionalLight(0xaac4ec, 1.3); sun.position.set(-30, 50, 20);
  } else {
    scene.background = new THREE.Color(0xc9d6e2); scene.fog = new THREE.Fog(0xc9d6e2, 30, 170);
    scene.add(new THREE.HemisphereLight(0xe4ecf5, 0x8a96a3, 1.0));
    var sun = new THREE.DirectionalLight(0xfff1dc, 2.2); sun.position.set(40, 60, 25);
  }
  const SP = m.sky && SKIES[m.sky];
  if (SP) { // a preset sky: sunset over the desert, or twilight in the gardens
    scene.children.filter(o => o.isHemisphereLight).forEach(o => scene.remove(o));
    scene.fog = m.night ? new THREE.FogExp2(SP.fog, 0.012) : new THREE.Fog(SP.fog, 40, 210);
    scene.add(new THREE.HemisphereLight(SP.hemi[0], SP.hemi[1], SP.hemi[2]));
    sun.color.set(SP.light[0]); sun.intensity = SP.light[1]; sun.position.set(...SP.pos);
  }
  scene.environment = environment(); scene.environmentIntensity = SP ? SP.env : m.night ? 0.1 : 0.55;
  game.dome = skyDome(scene, m.night, sun.position, m.sky);
  scene.background = null;
  sun.castShadow = true; const sz = lowEnd ? 1024 : 2048; sun.shadow.mapSize.set(sz, sz);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -35; sc.right = sc.top = 35; sc.near = 1; sc.far = 160; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.radius = softOK ? 2.2 : 1;
  scene.add(sun); scene.add(sun.target); game.sun = sun; game.sunOff = sun.position.clone();
  game.hq = HQ; game.reflectors.forEach(r => { r.getRenderTarget().dispose(); r.material.dispose(); }); game.reflectors = [];
  bloomFor(m);
  $('a2hs').classList.add('hide'); // the Home Screen tip belongs on the menus, not over the game
  const L = new Level(game, m); game.level = L; game.world = L.world;
  const objs = m.build(L, diff);
  game.objectives = objs.map(o => Object.assign({ done: false, failed: false }, o));
  game.guards = L.spawns.map(s => { const g = new Guard(game, s); scene.add(g.root); return g; });
  const p = game.player; p.reset(m.start[0], m.start[1], m.start[2]);
  game.alarm = { on: false, t: 0, count: 0, spawned: 0 };
  game.stats = { shots: 0, hits: 0, kills: 0, heads: 0, alarms: 0, spotted: 0, time: 0 };
  game.gadgets = { emp: 2, scanT: 0, scanCd: 0 }; game.fx = []; game.decals = []; game.t = 0; game.godT = 1.5; game.graceT = [9, 6, 4][diff];
  game.running = true; game.paused = false; game.ended = false; game.useSpot = null;
  renderer.toneMappingExposure = m.sky && SKIES[m.sky] ? SKIES[m.sky].exp : m.night ? 1.2 : 1.05;
  camera.fov = save.settings.fov; camera.updateProjectionMatrix();
  showScreen(null); $('hud').classList.remove('hide');
  if (isTouch && !vr) $('touch').classList.remove('hide');
  setMusic(true, false); setAmbience(m.weather || (m.night ? 'rain' : 'snow'));
  updateObjLine(); toast(m.name, 2.5);
  checkRotate();
  if (vr) enterVR();
}
function abortMission() { game.running = false; game.paused = true; setMusic(false); setAmbience(null); $('hud').classList.add('hide'); $('touch').classList.add('hide'); exitVR(); if (document.pointerLockElement) document.exitPointerLock(); showScreen('missions'); }

function requiredDone() { return game.objectives.filter(o => o.type !== 'exit' && o.type !== 'noAlarm').every(o => o.done); }
function updateObjLine() {
  const next = game.objectives.find(o => !o.done && o.type !== 'noAlarm' && o.type !== 'exit');
  let txt;
  if (next) { const left = next.spots ? next.spots.filter(s => !s.done).length : 0; txt = next.text + (next.spots && next.spots.length > 1 ? ` (${next.spots.length - left}/${next.spots.length})` : ''); }
  else txt = game.objectives.find(o => o.type === 'exit').text;
  $('objline').textContent = txt;
  if (game.level.exit) game.level.exit.group.visible = !next;
}

// ---------------------------------------------------------------- shooting
const ray = new THREE.Raycaster();
function shoot(origin, dir, fromVR) {
  const p = game.player, w = p.w;
  game.stats.shots++; save.stats.shots++;
  const spread = w.spread * (1 - p.aimK * 0.85) * (p.moving ? 1.6 : 1) * (p.crouch ? 0.7 : 1);
  dir = dir.clone(); dir.x += (Math.random() - 0.5) * spread * 2; dir.y += (Math.random() - 0.5) * spread * 2; dir.z += (Math.random() - 0.5) * spread * 2; dir.normalize();
  // light aim help for touch and controllers
  if (save.settings.aimAssist && lastDevice !== 'mouse' && !fromVR) {
    let best = null, ba = lastDevice === 'touch' ? 0.11 : 0.07;
    for (const g of game.guards) { if (g.dead) continue; for (const tgt of [1.65, 1.25]) { const t = new THREE.Vector3(g.pos.x, g.pos.y + tgt, g.pos.z).sub(origin); const d = t.length(); if (d > 40) continue; t.normalize(); const a = t.angleTo(dir); if (a < ba && game.world.los(origin.x, origin.y, origin.z, g.pos.x, g.pos.y + tgt, g.pos.z)) { ba = a; best = t; } } }
    if (best) dir.copy(best);
  }
  ray.set(origin, dir); ray.far = 200;
  const targets = [];
  for (const g of game.guards) if (!g.dead) targets.push(...g.fig.hit);
  for (const c of game.level.cams) if (!c.broken) targets.push(c.hit);
  for (const pn of game.level.panels) if (!pn.broken) targets.push(pn.hit);
  targets.push(...game.world.rayMeshes);
  const hits = ray.intersectObjects(targets, false);

  const h = hits[0];
  const end = h ? h.point : origin.clone().addScaledVector(dir, 80);
  if (game.mods.tracers || p.cur === 'kestrel') { const m = new THREE.Vector3(); (fromVR ? vrMuzzle : p.flash).getWorldPosition(m); tracer(m, end, game.mods.tracers ? 0x66ffd8 : 0xffe7a8); }
  noise(p.pos.x, p.pos.z, w.noise, w.loud);
  if (!h) return;
  const ud = h.object.userData;
  if (ud.guard) {
    const g = ud.guard; game.stats.hits++; save.stats.hits++;
    const killed = g.damage(w.dmg, ud.part, dir, p);
    puff(h.point, 0x8a1c14, ud.part === 'head' ? 8 : 5, 0.12, 1.2);
    hitMarker(ud.part === 'head' || killed); ud.part === 'head' ? sfxPlay.head() : sfxPlay.hit();
    // a silenced kill nearby can still be heard by someone very close
    noise(g.pos.x, g.pos.z, killed ? 4 : 9, 1, g);
  } else if (ud.cam) {
    const c = ud.cam; c.broken = true; c.cone.visible = false; c.led.visible = false; c.head.rotation.x = 0.9; sfxPlay.glass(); puff(h.point, 0xffd27a, 10, 0.1, 3); toast('Camera down', 1.4);
  } else if (ud.panel) {
    const pn = ud.panel; pn.broken = true; pn.btn.material.emissiveIntensity = 0; sfxPlay.glass(); puff(h.point, 0xffd27a, 10, 0.1, 3); toast('Alarm panel wrecked', 1.4);
  } else {
    const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    const snow = ud.surface === 'snow';
    puff(h.point.clone().addScaledVector(n, 0.05), snow ? 0xffffff : 0xb9b2a6, 5, snow ? 0.22 : 0.14, 1.3);
    if (!snow) { puff(h.point, 0xffd27a, 4, 0.05, 4.5); decal(h.point, n); debris(h.point, n); }
    if (h.distance < 25) sfxPlay.ric(h.distance);
  }
}
function hitMarker(big) { const m = $('hitm'); m.style.opacity = 1; m.style.transform = big ? 'scale(1.3)' : 'scale(1)'; m.querySelector('path').setAttribute('stroke', big ? '#ff5a4a' : '#fff'); clearTimeout(hitMarker.t); hitMarker.t = setTimeout(() => m.style.opacity = 0, 160); }

// ---------------------------------------------------------------- gadgets
function useEMP() {
  if (game.gadgets.emp <= 0) { toast('No EMP charges left', 1.5); return; }
  game.gadgets.emp--; sfxPlay.emp();
  let n = 0;
  for (const c of game.level.cams) if (!c.broken && c.pos.distanceTo(game.player.pos) < 24) { c.disabledT = 15; n++; }
  for (const pn of game.level.panels) if (!pn.broken && pn.pos.distanceTo(game.player.pos) < 24) { pn.disabledT = 15; n++; }
  toast(n ? `EMP pulse: ${n} device${n > 1 ? 's' : ''} offline for 15 seconds` : 'EMP pulse: nothing in range', 2.2);
}
function useScan() {
  if (game.gadgets.scanCd > 0) { toast(`Scanner recharging (${Math.ceil(game.gadgets.scanCd)}s)`, 1.4); return; }
  game.gadgets.scanT = 8; game.gadgets.scanCd = 25; sfxPlay.scan(); toast('Scanner: guards marked for 8 seconds', 1.8);
}

// look slows down over a target and drifts gently onto it (touch and controller only)
function aimHelp(inp, dt) {
  if (!save.settings.aimAssist || lastDevice === 'mouse') return;
  const p = game.player; if (!p.alive) return;
  const o = new THREE.Vector3(); camera.getWorldPosition(o);
  const f = new THREE.Vector3(); camera.getWorldDirection(f);
  let best = null, ba = lastDevice === 'touch' ? 0.16 : 0.11;
  for (const g of game.guards) {
    if (g.dead) continue;
    const t = new THREE.Vector3(g.pos.x, g.pos.y + 1.3, g.pos.z).sub(o); const d = t.length(); if (d > 45) continue; t.normalize();
    const a = t.angleTo(f); if (a < ba && game.world.los(o.x, o.y, o.z, g.pos.x, g.pos.y + 1.3, g.pos.z)) { ba = a; best = t; }
  }
  if (!best) return;
  inp.lookX *= 0.45; inp.lookY *= 0.45; // friction
  const moving = Math.abs(inp.mx) + Math.abs(inp.my) > 0.1 || inp.fire || inp.aim;
  if (!moving) return;
  const wantYaw = Math.atan2(-best.x, -best.z), wantPitch = Math.asin(Math.max(-1, Math.min(1, best.y)));
  let dy = wantYaw - p.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const k = Math.min(1, dt * (inp.fire || inp.aim ? 6 : 2.5));
  inp.lookX -= dy * k; inp.lookY -= (wantPitch - p.pitch) * k;
}

// ---------------------------------------------------------------- update loop
const clock = new THREE.Clock();
let sirenT = 0, sirenP = false;
function update(dt) {
  const p = game.player, L = game.level;
  game.t += dt; game.stats.time += dt; game.godT = Math.max(0, game.godT - dt); game.graceT = Math.max(0, (game.graceT || 0) - dt);
  const inp = readInput(dt);
  if (vrOn) vrInput(inp, dt);
  else aimHelp(inp, dt);
  // crouch toggle and actions
  if (inp.crouchPressed) { if (p.sprint && !p.crouch && p.startSlide()) { } else p.crouch = !p.crouch; }
  if (inp.reload) p.reload();
  if (inp.swap) p.swap();
  if (inp.emp) useEMP();
  if (inp.scan) useScan();
  if (inp.watch) { openWatch(); return; }
  p.update(dt, inp, camera);
  if (vrOn) { dolly.position.set(p.pos.x, 0, p.pos.z); dolly.rotation.set(0, vrYaw, 0); camera.position.set(0, 0, 0); }
  // fire
  if (p.alive) {
    if (vrOn) { if (p.tryFire(inp.fire, inp.firePressed)) { const o = new THREE.Vector3(), q = new THREE.Quaternion(); vrMuzzle.getWorldPosition(o); vrGunRoot.getWorldQuaternion(q); shoot(o, new THREE.Vector3(0, 0, -1).applyQuaternion(q), true); vrPulse(); } }
    else if (p.tryFire(inp.fire, inp.firePressed)) { const o = new THREE.Vector3(); camera.getWorldPosition(o); const d = new THREE.Vector3(); camera.getWorldDirection(d); shoot(o, d); rumble(p.cur === 'kestrel' ? 0.35 : 0.2, 60); const mz = new THREE.Vector3(); p.flash.getWorldPosition(mz); smoke(mz, p.cur === 'kestrel' ? 2 : 1); }
  }
  // zoom
  const fov = save.settings.fov * (1 - p.aimK * (p.cur === 'whisper' ? 0.45 : 0.3)) * (1 + p.sprintK * 0.07);
  if (Math.abs(camera.fov - fov) > 0.05 && !vrOn) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // guards
  for (const g of game.guards) g.update(dt);
  // breath in the cold: guards close by puff a little vapour every few seconds
  if (game.mission.snow) for (const g of game.guards) {
    if (g.dead || g.pos.distanceTo(p.pos) > 18) continue;
    g.breathT = (g.breathT ?? Math.random() * 3) - dt;
    if (g.breathT <= 0) {
      g.breathT = (g.state === 'alert' ? 1.2 : 2.6) + Math.random() * 0.8;
      const fwd = new THREE.Vector3(Math.sin(g.yaw), 0, Math.cos(g.yaw));
      const mouth = g.pos.clone().add(new THREE.Vector3(0, (g.fig && g.fig.tall ? 1.55 * g.fig.tall : 1.58) - (g.crouchK || 0) * 0.5, 0)).addScaledVector(fwd, 0.16);
      for (let i = 0; i < 3; i++) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: 0xf2f6fa, transparent: true, depthWrite: false, opacity: 0.22 }));
        sp.position.copy(mouth); sp.scale.setScalar(0.05); fxGroup().add(sp);
        game.fx.push({ o: sp, v: fwd.clone().multiplyScalar(0.35 + Math.random() * 0.2).add(new THREE.Vector3((Math.random() - 0.5) * 0.08, 0.06 + Math.random() * 0.06, (Math.random() - 0.5) * 0.08)), t: 0, life: 0.9, g: -0.05, grow: 2.6, a0: 0.22 });
      }
    }
  }
  // loot bodies
  for (const g of game.guards) if (g.dead && !g.looted && g.pos.distanceTo(p.pos) < 1.4) {
    g.looted = true; sfxPlay.pickup();
    p.weapons.whisper.res = Math.min(98, p.weapons.whisper.res + 7);
    const got = p.giveSMG(20 + (Math.random() * 10 | 0));
    if (!got) toast('Picked up ammo', 1.2);
  }
  // pickups
  for (const pk of L.pickups) if (!pk.taken) {
    pk.group.rotation.y += dt * 1.5; pk.group.position.y = 0.6 + Math.sin(game.t * 2 + pk.pos.x) * 0.08;
    if (pk.pos.distanceTo(p.pos) < 1.2) {
      if (pk.type === 'armor' && p.armor >= 100) continue;
      pk.taken = true; pk.group.visible = false; pk.glow.visible = false; sfxPlay.pickup();
      if (pk.type === 'armor') { p.armor = 100; toast('Body armor', 1.4); }
      else { p.weapons.whisper.res = Math.min(98, p.weapons.whisper.res + 14); if (p.weapons.kestrel) p.weapons.kestrel.res += 30; toast('Ammo', 1.2); }
    }
  }
  // cameras
  for (const c of L.cams) {
    if (c.broken) continue;
    if (c.disabledT > 0) { c.disabledT -= dt; c.led.visible = ((game.t * 2) | 0) % 2 === 0; c.cone.visible = false; c.led.material.color.set(0x3080ff); if (c.disabledT <= 0) { c.cone.visible = true; c.led.material.color.set(0xff3030); } continue; }
    c.t += dt; const yaw = c.yaw + Math.sin(c.t * 0.45) * c.sweep;
    c.head.rotation.order = 'YXZ'; c.head.rotation.set(-c.pitch * 0.25, yaw, 0);
    const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z, d = Math.hypot(dx, dz);
    let sees = false;
    if (p.alive && d < 17) { let a = Math.atan2(dx, dz) - yaw; a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); if (a < 0.32 && game.world.los(c.pos.x + Math.sin(yaw) * 0.6, c.pos.y, c.pos.z + Math.cos(yaw) * 0.6, p.pos.x, p.pos.y + p.height * 0.7, p.pos.z)) sees = true; }
    if (sees) { c.seeT += dt * (p.crouch ? 0.7 : 1); c.led.visible = ((game.t * 12) | 0) % 2 === 0; if (((c.seeT * 6) | 0) !== (((c.seeT - dt) * 6) | 0)) sfxPlay.beep(); if (c.seeT > 1.1) { if (!game.alarm.on) triggerAlarm('A camera spotted you'); else for (const g of game.guards) if (!g.dead) g.last.copy(p.pos); c.seeT = 0; } }
    else { c.seeT = Math.max(0, c.seeT - dt * 0.5); c.led.visible = true; }
    c.cone.material.opacity = 0.03 + Math.min(0.2, c.seeT * 0.2);
    c.cone.visible = c.pos.distanceTo(p.pos) < 24; // far-off cones only cluttered the sky
  }
  for (const pn of L.panels) if (pn.disabledT > 0) { pn.disabledT -= dt; pn.btn.material.emissiveIntensity = 0.1; if (pn.disabledT <= 0) pn.btn.material.emissiveIntensity = 0.8; }
  // alarm
  const A = game.alarm;
  if (A.on) {
    A.t += dt; sirenT -= dt;
    if (sirenT <= 0) { sirenT = 0.5; sirenP = !sirenP; sfxPlay.siren(sirenP); }
    $('alarm').style.opacity = 0.35 + Math.sin(game.t * 8) * 0.35;
    if ((A.t > 6 && A.spawned === 0) || (A.t > 22 && A.spawned === 1)) {
      A.spawned++;
      const pts = L.reinf.filter(r => Math.hypot(r[0] - p.pos.x, r[1] - p.pos.z) > 18);
      for (let i = 0; i < 2 + (game.diff >= 1 ? 1 : 0); i++) {
        const r = pts[(Math.random() * pts.length) | 0] || L.reinf[0];
        const g = new Guard(game, { x: r[0] + (Math.random() - 0.5) * 2, z: r[1] + (Math.random() - 0.5) * 2, style: ((L.spawns.find(s => !/Officer|Boss/.test(s.style)) || {}).style) || (game.mission.snow ? 'snow' : 'dock'), seed: 50 + i });
        game.scene.add(g.root); g.last.copy(p.pos); g.state = 'alert'; g.aware = 1; g.searchT = 15; game.guards.push(g);
      }
      toast('Reinforcements are coming', 1.8);
    }
    if (A.t > 45) { A.on = false; $('alarm').style.opacity = 0; setMusic(true, false); toast('The alarm has stopped', 1.8); }
  }
  // gadgets
  game.gadgets.scanCd = Math.max(0, game.gadgets.scanCd - dt);
  if (game.gadgets.scanT > 0) { game.gadgets.scanT -= dt; }
  // objectives: use spots
  let near = null;
  for (const s of L.uses) {
    if (s.done || s.disabled) continue;
    s.ring.rotation.z += dt; s.ring.material.opacity = 0.4 + Math.sin(game.t * 4) * 0.2;
    if (Math.hypot(s.pos.x - p.pos.x, s.pos.z - p.pos.z) < s.r) near = s;
  }
  game.useSpot = near;
  $('tUse').classList.toggle('hide', !near || !isTouch);
  if (near && p.alive) {
    if (inp.use) {
      near.prog += dt;
      $('useprog').classList.remove('hide'); $('uselbl').textContent = near.useText; $('useprog').querySelector('i').style.width = (near.prog / near.time * 100) + '%';
      if (near.prog >= near.time) {
        near.done = true; near.ring.visible = false; sfxPlay.done(); near.onDone && near.onDone();
        const o = game.objectives.find(o => o.spots && o.spots.includes(near));
        if (o && o.spots.every(s => s.done)) { o.done = true; toast('Objective complete: ' + o.text, 2.6); }
        else toast(near.text + ': done', 1.8);
        updateObjLine();
        if (requiredDone()) setTimeout(() => toast(game.objectives.find(o => o.type === 'exit').text, 2.6), 2600);
      }
    } else { $('useprog').classList.remove('hide'); $('uselbl').textContent = (isTouch ? 'Hold USE: ' : lastDevice === 'pad' ? 'Hold A: ' : 'Hold E: ') + near.text; $('useprog').querySelector('i').style.width = (near.prog / near.time * 100) + '%'; }
  } else $('useprog').classList.add('hide');
  // exit
  if (L.exit && L.exit.group.visible) {
    L.exit.group.rotation.y += dt * 0.5;
    if (Math.hypot(L.exit.pos.x - p.pos.x, L.exit.pos.z - p.pos.z) < L.exit.r && p.alive) { game.objectives.find(o => o.type === 'exit').done = true; endMission(true); return; }
  }
  for (const f of L.anim) f(dt);
  L.updateWeather(dt, p.pos); if (L.weatherObj) updateAmbience(L.weatherObj.gust || 0);
  updateFx(dt); updateCasings(dt);
  if (game.dome) game.dome.position.copy(camera.position);
  // shadow follows the player
  game.sun.target.position.set(Math.round(p.pos.x / 4) * 4, 0, Math.round(p.pos.z / 4) * 4);
  game.sun.position.copy(game.sun.target.position).add(game.sunOff);
  updateHUD(dt);
}

// ---------------------------------------------------------------- HUD
const mm = $('minimap').getContext('2d');
let hudT = 0;
function updateHUD(dt) {
  const p = game.player;
  $('hpb').firstElementChild.style.width = p.hp + '%';
  $('arb').firstElementChild.style.width = p.armor + '%';
  const s = p.ws; $('amag').textContent = s.mag; $('ares').textContent = game.mods.infiniteAmmo ? '/ ∞' : '/ ' + s.res; $('wname').textContent = p.w.name + (p.reloadT > 0 ? ' · reloading' : '');
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').style.opacity = 0; }
  game.dmgFlash = Math.max(0, (game.dmgFlash || 0) - dt * 2.5); $('dmg').style.opacity = game.dmgFlash * 0.8;
  $('scope').style.opacity = p.cur === 'whisper' && p.aimK > 0.6 && !isTouch ? 0 : 0;
  $('xh').style.opacity = p.aimK > 0.85 ? 0 : p.aimK > 0.4 ? 0.4 : 1;
  const sus = game.guards.some(g => !g.dead && (g.state === 'investigate'));
  const al = game.guards.some(g => !g.dead && (g.state === 'alert' || g.state === 'cover') && g.seeT > 0);
  $('detect').style.opacity = al ? 1 : sus ? 0.7 : 0; $('detect').textContent = al ? '!' : '?'; $('detect').style.color = al ? '#ff4b4b' : '#e8b04a';
  hudT -= dt; if (hudT <= 0) { hudT = 0.1; drawMini(); }
}
function drawMini() {
  const W = 236, c = mm, p = game.player, sc = 2.6; // px per metre
  c.clearRect(0, 0, W, W); c.save(); c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2); c.clip();
  c.translate(W / 2, W / 2); c.rotate(p.yaw);
  const tx = x => (x - p.pos.x) * sc, tz = z => (z - p.pos.z) * sc;
  c.fillStyle = 'rgba(200,215,230,.22)';
  for (const b of game.world.boxes) if (b.see && b.y1 > 1) c.fillRect(tx(b.x0), tz(b.z0), (b.x1 - b.x0) * sc, (b.z1 - b.z0) * sc);
  for (const s of game.level.uses) if (!s.done && !s.disabled) { c.fillStyle = '#e8b04a'; c.beginPath(); c.arc(tx(s.pos.x), tz(s.pos.z), 6, 0, 7); c.fill(); }
  const ex = game.level.exit; if (ex && ex.group.visible) { c.strokeStyle = '#38d1c4'; c.lineWidth = 3; c.beginPath(); c.arc(tx(ex.pos.x), tz(ex.pos.z), 8, 0, 7); c.stroke(); }
  const scan = game.gadgets.scanT > 0;
  for (const g of game.guards) {
    if (g.dead) continue;
    const vis = scan || g.state === 'alert' || g.state === 'cover' || g.pos.distanceTo(p.pos) < 9;
    if (!vis) continue;
    c.fillStyle = g.state === 'alert' || g.state === 'cover' ? '#ff4b4b' : g.state === 'investigate' ? '#ffd25a' : '#ff9a8a';
    c.beginPath(); c.arc(tx(g.pos.x), tz(g.pos.z), 5, 0, 7); c.fill();
  }
  for (const cm of game.level.cams) if (!cm.broken && (scan || cm.pos.distanceTo(p.pos) < 18)) { c.fillStyle = cm.disabledT > 0 ? '#3080ff' : '#ff6040'; c.fillRect(tx(cm.pos.x) - 3, tz(cm.pos.z) - 3, 6, 6); }
  c.restore();
  c.fillStyle = '#fff'; c.beginPath(); c.moveTo(W / 2, W / 2 - 9); c.lineTo(W / 2 + 7, W / 2 + 7); c.lineTo(W / 2, W / 2 + 3); c.lineTo(W / 2 - 7, W / 2 + 7); c.fill();
  if (game.dmgFlash > 0.05 && game.dmgDir != null) { const a = game.dmgDir + p.yaw + Math.PI; c.strokeStyle = `rgba(255,60,50,${game.dmgFlash})`; c.lineWidth = 8; c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 6, a - 0.35 - Math.PI / 2, a + 0.35 - Math.PI / 2); c.stroke(); }
}

// ---------------------------------------------------------------- input
const keys = {}; let mouseDX = 0, mouseDY = 0, mouseBtn = 0, mousePressed = false, rmb = false, lastDevice = isTouch ? 'touch' : 'mouse';
const pressedOnce = {};
addEventListener('keydown', e => {
  if (e.repeat) return; keys[e.code] = true; pressedOnce[e.code] = true; lastDevice = 'mouse';
  if (game.running && !game.paused && ['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.code === 'Escape' && !game.paused && game.running) openWatch();
  else if ((e.code === 'Tab' || e.code === 'KeyF' || e.code === 'Escape') && !$('watch').classList.contains('hide')) closeWatch();
});
addEventListener('keyup', e => { keys[e.code] = false; });
canvas.addEventListener('mousedown', e => {
  if (!game.running || game.paused || isTouchEvent) return;
  lastDevice = 'mouse';
  if (!document.pointerLockElement && canvas.requestPointerLock) { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => { }); } catch (err) { } }
  if (e.button === 0) { mouseBtn = 1; mousePressed = true; } if (e.button === 2) rmb = true;
});
addEventListener('mouseup', e => { if (e.button === 0) mouseBtn = 0; if (e.button === 2) rmb = false; });
addEventListener('contextmenu', e => { if (game.running) e.preventDefault(); });
addEventListener('mousemove', e => {
  if (!game.running || game.paused || isTouchEvent) return;
  if (performance.now() < lockIgnore) return;
  const mx = e.movementX || 0, my = e.movementY || 0;
  if (Math.abs(mx) > 250 || Math.abs(my) > 250) return; // browsers sometimes send one huge jump when the mouse locks
  if (document.pointerLockElement === canvas || mouseBtn || rmb) { mouseDX += mx; mouseDY += my; }
});
let lockIgnore = 0;
document.addEventListener('pointerlockchange', () => { lockIgnore = performance.now() + 150; });
// touch controls
let isTouchEvent = false;
const touch = window.__touch = { joyId: null, joyX: 0, joyY: 0, ox: 0, oy: 0, lookId: null, lx: 0, ly: 0, dx: 0, dy: 0, fire: false, firePressed: false, aim: false, use: false };
const joy = $('joy');
function tbtn(id, down, up) {
  const el = $(id);
  el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); el.classList.add('on'); initAudio(); down && down(e); try { el.setPointerCapture(e.pointerId); } catch (er) { } });
  const end = e => { el.classList.remove('on'); up && up(e); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
}
tbtn('tFire', () => { touch.fire = true; touch.firePressed = true; }, () => { touch.fire = false; });
tbtn('tAim', () => { touch.aim = !touch.aim; $('tAim').classList.toggle('sel', touch.aim); }, () => { if (touch.aim) $('tAim').classList.add('on'); });
tbtn('tRel', () => { touch.reload = true; });
tbtn('tSwap', () => { touch.swap = true; });
tbtn('tCr', () => { touch.crouch = true; }, () => { if (game.player.crouch) $('tCr').classList.add('on'); });
tbtn('tUse', () => { touch.use = true; }, () => { touch.use = false; });
tbtn('tWatch', () => { touch.watch = true; });
// fire button also steers the view while held (drag to aim)
$('tFire').addEventListener('pointermove', e => { if (!touch.fire) return; if (touch.fireLast) { touch.dx += e.clientX - touch.fireLast[0]; touch.dy += e.clientY - touch.fireLast[1]; } touch.fireLast = [e.clientX, e.clientY]; });
$('tFire').addEventListener('pointerup', () => { touch.fireLast = null; });
const tl = $('touch');
tl.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return; isTouchEvent = true; lastDevice = 'touch'; initAudio();
  try { tl.setPointerCapture(e.pointerId); } catch (er) { } // keep the stick and look finger tracked even if they slide off the touch layer
  if (e.clientX < innerWidth * 0.42 && touch.joyId === null) {
    touch.joyId = e.pointerId; touch.ox = e.clientX; touch.oy = e.clientY; touch.joyX = touch.joyY = 0;
    joy.style.display = 'block'; joy.style.left = (e.clientX - 60) + 'px'; joy.style.top = (e.clientY - 60) + 'px'; joy.firstElementChild.style.transform = '';
  } else if (touch.lookId === null) { touch.lookId = e.pointerId; touch.lx = e.clientX; touch.ly = e.clientY; }
});
tl.addEventListener('pointermove', e => {
  if (e.pointerId === touch.joyId) {
    let dx = e.clientX - touch.ox, dy = e.clientY - touch.oy; const d = Math.hypot(dx, dy), m = 50;
    if (d > m) { dx = dx / d * m; dy = dy / d * m; }
    touch.joyX = dx / m; touch.joyY = dy / m; joy.firstElementChild.style.transform = `translate(${dx}px,${dy}px)`;
  } else if (e.pointerId === touch.lookId) { touch.dx += e.clientX - touch.lx; touch.dy += e.clientY - touch.ly; touch.lx = e.clientX; touch.ly = e.clientY; }
});
const tEnd = e => { if (e.pointerId === touch.joyId) { touch.joyId = null; touch.joyX = touch.joyY = 0; joy.style.display = 'none'; } if (e.pointerId === touch.lookId) touch.lookId = null; };
tl.addEventListener('pointerup', tEnd); tl.addEventListener('pointercancel', tEnd); tl.addEventListener('lostpointercapture', tEnd);

// gamepad
let padPrev = {};
function readPad() {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(p => p && p.mapping === 'standard' || p) : [];
  const gp = pads.find(Boolean); if (!gp) return null;
  const b = i => !!(gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4));
  const ax = i => { const v = gp.axes[i] || 0; return Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85; };
  const cur = {}; for (let i = 0; i < 17; i++) cur[i] = b(i);
  const pr = i => cur[i] && !padPrev[i];
  const any = Object.values(cur).some(Boolean) || [0, 1, 2, 3].some(i => ax(i) !== 0);
  const out = { mx: ax(0), my: ax(1), lx: ax(2), ly: ax(3), fire: cur[7], firePressed: pr(7), aim: cur[6], sprint: cur[10], use: cur[0], reload: pr(2), swap: pr(3), crouch: pr(1) || pr(11), watch: pr(8) || pr(9), scan: pr(12), emp: pr(13), any, pr, cur };
  padPrev = cur; return out;
}
function readInput(dt) {
  const s = save.settings, inv = s.invert ? -1 : 1;
  const inp = { mx: 0, my: 0, lookX: 0, lookY: 0, fire: false, firePressed: false, aim: false, sprint: false, use: false };
  // keyboard + mouse
  inp.mx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  inp.my = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  inp.sprint = keys.ShiftLeft || keys.ShiftRight;
  inp.lookX += mouseDX * 0.0022 * s.sens; inp.lookY += mouseDY * 0.0022 * s.sens * inv; mouseDX = mouseDY = 0;
  inp.fire = mouseBtn === 1; inp.firePressed = mousePressed; mousePressed = false;
  inp.aim = rmb;
  inp.use = !!keys.KeyE;
  const po = k => { const v = pressedOnce[k]; pressedOnce[k] = false; return v; };
  inp.reload = po('KeyR'); inp.swap = po('Digit1') || po('Digit2') || po('KeyX'); inp.crouchPressed = po('KeyC') || po('ControlLeft');
  inp.scan = po('KeyQ'); inp.emp = po('KeyG'); inp.watch = po('Tab') || po('KeyF');
  // touch
  if (isTouch) {
    inp.mx += touch.joyX; inp.my += touch.joyY;
    if (Math.hypot(touch.joyX, touch.joyY) > 0.95 && touch.joyY < -0.8) inp.sprint = true;
    inp.lookX += touch.dx * 0.0042 * s.sens; inp.lookY += touch.dy * 0.0042 * s.sens * inv; touch.dx = touch.dy = 0;
    inp.fire = inp.fire || touch.fire; inp.firePressed = inp.firePressed || touch.firePressed; touch.firePressed = false;
    inp.aim = inp.aim || touch.aim; inp.use = inp.use || touch.use;
    if (touch.reload) inp.reload = true; if (touch.swap) inp.swap = true; if (touch.crouch) inp.crouchPressed = true; if (touch.watch) inp.watch = true;
    touch.reload = touch.swap = touch.crouch = touch.watch = false;
  }
  // gamepad
  const gp = readPad();
  if (gp) {
    if (gp.any) lastDevice = 'pad';
    inp.mx += gp.mx; inp.my += gp.my;
    const curve = v => Math.sign(v) * v * v;
    inp.lookX += curve(gp.lx) * 2.6 * dt * s.sens * (gp.aim ? 0.55 : 1); inp.lookY += curve(gp.ly) * 2.0 * dt * s.sens * inv * (gp.aim ? 0.55 : 1);
    inp.fire = inp.fire || gp.fire; inp.firePressed = inp.firePressed || gp.firePressed; inp.aim = inp.aim || gp.aim;
    inp.sprint = inp.sprint || gp.sprint; inp.use = inp.use || gp.use;
    if (gp.reload) inp.reload = true; if (gp.swap) inp.swap = true; if (gp.crouch) inp.crouchPressed = true; if (gp.watch) inp.watch = true; if (gp.scan) inp.scan = true; if (gp.emp) inp.emp = true;
  }
  const l = Math.hypot(inp.mx, inp.my); if (l > 1) { inp.mx /= l; inp.my /= l; }
  return inp;
}

// gamepad navigation in menus
let menuPadT = 0, menuPrev = {};
function menuPad(dt) {
  const gp = navigator.getGamepads ? [...navigator.getGamepads()].find(Boolean) : null; if (!gp) return;
  const b = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
  const cur = { up: b(12) || gp.axes[1] < -0.6, down: b(13) || gp.axes[1] > 0.6, left: b(14) || gp.axes[0] < -0.6, right: b(15) || gp.axes[0] > 0.6, a: b(0), b: b(1), start: b(9) || b(8) };
  const scr = [...document.querySelectorAll('.scr')].find(s => !s.classList.contains('hide') && s.id !== 'load' && s.id !== 'rot');
  if (!scr) { menuPrev = cur; return; }
  const items = [...scr.querySelectorAll('button')].filter(e => !e.disabled && e.offsetParent !== null);
  menuPadT -= dt;
  let i = items.indexOf(document.activeElement);
  const mv = d => { i = i < 0 ? 0 : (i + d + items.length) % items.length; items.forEach(x => x.classList.remove('pad-focus')); items[i].classList.add('pad-focus'); items[i].focus(); lastDevice = 'pad'; };
  if ((cur.down || cur.right) && (!(menuPrev.down || menuPrev.right) || menuPadT <= 0)) { mv(1); menuPadT = 0.25; }
  if ((cur.up || cur.left) && (!(menuPrev.up || menuPrev.left) || menuPadT <= 0)) { mv(-1); menuPadT = 0.25; }
  if (cur.a && !menuPrev.a && items.length) { if (i < 0) { i = Math.max(0, items.findIndex(x => x.classList.contains('pri'))); items[i].focus(); lastDevice = 'pad'; } items[i].click(); } // A works even before anything has focus
  if (cur.b && !menuPrev.b) { const back = scr.querySelector('#mBack,#bBack,#wResume,#infoClose'); back && back.click(); }
  if (cur.start && !menuPrev.start && scr.id === 'watch') closeWatch();
  menuPrev = cur;
}

// ---------------------------------------------------------------- screens
const SCREENS = ['title', 'missions', 'brief', 'debrief', 'watch', 'info'];
function showScreen(id) { SCREENS.forEach(s => $(s).classList.toggle('hide', s !== id)); const f = id && ($(id).querySelector('button.pri:not([disabled])') || $(id).querySelector('button:not([disabled])')); if (f && lastDevice === 'pad') setTimeout(() => f.focus(), 30); }
let selM = 0, selD = 0;
function unlockedMission(i) { return i === 0 || Object.keys(missionRec(save, MISSIONS[i - 1].id).cleared).length > 0; }
function unlockedDiff(i, d) { return d < 2 || !!missionRec(save, MISSIONS[i].id).cleared[1]; }
function fmtT(s) { s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function renderMissions() {
  $('dosList').innerHTML = MISSIONS.map((m, i) => {
    const r = missionRec(save, m.id), un = unlockedMission(i);
    const best = [0, 1, 2].map(d => r.best[d] ? `${DIFFS[d].name}: ${r.best[d].rank} in ${fmtT(r.best[d].time)}` : '').filter(Boolean).join(' · ');
    return `<button class="dos ${i === selM ? 'sel' : ''}" data-i="${i}" ${un ? '' : 'disabled'}><div class="pic" style="background:${m.pic}"></div><div class="small">${String(i + 1).padStart(2, '0')} · ${m.place}</div><h3>${un ? m.name : 'Classified'}</h3><div class="small">${un ? (best || 'Not cleared yet') : 'Clear the previous mission to open this file.'}</div></button>`;
  }).join('') + `<div class="dos" style="opacity:.5"><div class="pic" style="background:linear-gradient(160deg,#333,#111)"></div><div class="small">${String(MISSIONS.length + 1).padStart(2, '0')} · Location withheld</div><h3>Classified</h3><div class="small">More missions are being written.</div></div>`;
  $('dosList').querySelectorAll('button.dos').forEach(b => b.onclick = () => { selM = +b.dataset.i; if (!unlockedDiff(selM, selD)) selD = 0; renderMissions(); });
  $('diffList').innerHTML = DIFFS.map((d, i) => `<button class="${i === selD ? 'sel' : ''}" data-d="${i}" ${unlockedDiff(selM, i) ? '' : 'disabled'}>${d.name}${unlockedDiff(selM, i) ? '' : ' (locked)'}</button>`).join('');
  $('diffList').querySelectorAll('button').forEach(b => b.onclick = () => { selD = +b.dataset.d; renderMissions(); });
  $('diffNote').textContent = DIFFS[selD].note + (unlockedDiff(selM, 2) ? '' : ' Clear this mission on Specialist to open Ghost.');
}
function renderBrief() {
  const m = MISSIONS[selM];
  $('bTag').textContent = `Mission ${selM + 1} · ${m.place} · ${DIFFS[selD].name}`;
  $('bTitle').textContent = m.name; $('bText').textContent = m.brief;
  // build objective list text without building the level
  const lists = { whiteout: [['Take all three uplinks offline', 0], ['Download the relay logs in the comms hut', 1], ['Tag the snowcat with a tracker', 2], ['Never let the alarm sound', 2], ['Reach the cable car station', 0]], docks: [['Tag both Choir containers (OC-7 and OC-9)', 0], ['Copy the shipping manifest at the dock office', 0], ['Lock the crane controls so the ship cannot load', 1], ['Recover the cipher key at the warehouse', 2], ['Never let the alarm sound', 2], ['Reach the boat at the north quay', 0]], quarry: [['Tag both ore trucks carrying Choir cargo', 0], ['Download the blast schedule at the site office', 0], ['Jam the radio mast', 1], ['Recover the detonator log in the workshop', 2], ['Never let the alarm sound', 2], ['Reach the jeep on the canyon road', 0]], gardens: [["Photograph Vale's ledger in the study pavilion", 0], ["Fit a listening bug to Vale's dark blue car", 0], ['Swap the phone left on the gazebo table', 1], ['Empty the safe in the boathouse', 2], ['Never let the alarm sound', 2], ['Reach the launch at the end of the pier', 0]] };
  const list = lists[m.id] || [];
  $('bObj').innerHTML = list.filter(o => o[1] <= selD).map((o, i) => `<li><b>${String.fromCharCode(97 + i)}</b>${o[0]}</li>`).join('') + `<li><b>·</b>Par time: ${fmtT(m.targetTime[selD])}</li>`;
  $('bGo').textContent = vrSupported ? 'Deploy' : 'Deploy';
  $('bGoVR') && $('bGoVR').remove();
  if (vrSupported) { const b = document.createElement('button'); b.id = 'bGoVR'; b.textContent = 'Deploy in VR'; b.onclick = () => { initAudio(); startMission(selM, selD, true); }; $('bGo').after(b); }
}
function goFull() {
  if (!isTouch) return;
  try { const el = document.documentElement; const r = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen && el.webkitRequestFullscreen(); if (r && r.then) r.then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => { })).catch(() => { }); } catch (e) { }
}
$('bMissions').onclick = () => { initAudio(); renderMissions(); showScreen('missions'); };
$('mBack').onclick = () => showScreen('title');
$('mBrief').onclick = () => { renderBrief(); showScreen('brief'); };
$('bBack').onclick = () => { renderMissions(); showScreen('missions'); };
$('bGo').onclick = () => { initAudio(); goFull(); startMission(selM, selD); hot(); };
$('bHow').onclick = () => info(`<h2>How to play</h2>
<p>Finish every objective on your list, then reach the extraction point. Guards who see you build up suspicion (yellow ?) and then attack (red !). An alerted guard may run for a red alarm panel. Shoot the panel or the guard first. Cameras sound the alarm if they watch you for about a second.</p>
<p>Your silenced Whisper 9 is quiet. The Kestrel SMG, taken from downed guards, is loud and draws everyone nearby. Headshots drop guards in one hit. Body armor soaks up damage before your health.</p>
<h3>Wrist gadget</h3><p>Open the Meridian Cuff to pause, check objectives and the map, fire an EMP pulse (knocks out nearby cameras and alarm panels for 15 seconds) or run the scanner (marks guards on your radar).</p>
<h3>Phone</h3><p>Left thumb: move (push to the top edge to sprint). Right thumb: look. FIRE (drag on it to steer), AIM, RELOAD, SWAP, CROUCH, USE appears at objectives, WATCH at the bottom.</p>
<h3>Keyboard and mouse</h3><p>WASD move, mouse look (click to lock the mouse), left click fire, right click aim, R reload, 1/2 or X swap, C crouch (while sprinting it slides), Shift sprint, E use, Q scanner, G EMP, Tab or F watch, Esc pause.</p>
<h3>Controller</h3><p>Left stick move, right stick look, RT fire, LT aim, X reload, Y swap, B crouch, A use, click left stick to sprint, D-pad up scanner, D-pad down EMP, Start or Select for the watch.</p>
<h3>Quest VR</h3><p>Choose Deploy in VR. Left stick moves, right stick turns, right trigger fires, A reloads, B swaps, either grip uses objectives, X fires the EMP, Y runs the scanner. Your health, ammo and objective sit on your left wrist.</p>
<div class="row"><button class="pri" id="infoClose">Back</button></div>`);
$('bAgent').onclick = () => {
  const st = save.stats; const acc = st.shots ? Math.round(st.hits / st.shots * 100) : 0;
  info(`<h2>Agent file: Ash Calder</h2><p class="small">Meridian Section, field operations</p>
<div class="stats"><div class="stat"><b>${st.missions}</b>missions cleared</div><div class="stat"><b>${st.kills}</b>guards down</div><div class="stat"><b>${st.headshots}</b>headshots</div><div class="stat"><b>${acc}%</b>accuracy</div></div>
<h3>Account</h3><p>Your progress saves on this device and stays through every update. Sign-in accounts that carry progress across devices will show up here once game accounts are switched on for Silent Meridian.</p>
<h3>Unlocks</h3><ul class="obj">${[['tracers', 'Tracer rounds', 'Clear Whiteout Relay on Specialist within par time'], ['goldWhisper', 'Gold Whisper', 'Clear any mission on Ghost'], ['infiniteAmmo', 'Endless magazines', 'Clear Saltmarsh Docks on Ghost within par time']].map(u => `<li class="${save.unlocks[u[0]] ? 'done' : ''}"><b>${save.unlocks[u[0]] ? '✓' : '·'}</b>${u[1]}: ${save.unlocks[u[0]] ? 'unlocked, switch it on in Options' : u[2]}</li>`).join('')}</ul>
<div class="row"><button class="pri" id="infoClose">Back</button></div><p class="small">${BUILD}</p>`);
};
$('bOpts').onclick = () => { info(`<h2>Options</h2><div id="optBody"></div><div class="row" style="margin-top:12px"><button class="pri" id="infoClose">Back</button></div>`); renderOptions($('optBody')); };
function info(html) { $('infoBody').innerHTML = html; showScreen('info'); $('infoClose').onclick = () => showScreen('title'); }
function renderOptions(el) {
  const s = save.settings;
  const mods = [['tracers', 'Tracer rounds'], ['goldWhisper', 'Gold Whisper'], ['infiniteAmmo', 'Endless magazines']].filter(m => save.unlocks[m[0]]);
  el.innerHTML = `
<label class="opt">Look speed <input type="range" id="oSens" min="0.3" max="2.5" step="0.05" value="${s.sens}"></label>
<label class="opt">Invert look up and down <input type="checkbox" id="oInv" ${s.invert ? 'checked' : ''}></label>
<label class="opt">Aim help (touch and controller) <input type="checkbox" id="oAA" ${s.aimAssist ? 'checked' : ''}></label>
<label class="opt">Field of view <input type="range" id="oFov" min="60" max="95" step="1" value="${s.fov}"></label>
<label class="opt">Sound effects <input type="range" id="oVol" min="0" max="1" step="0.05" value="${s.volume}"></label>
<label class="opt">Music <input type="range" id="oMus" min="0" max="1" step="0.05" value="${s.music}"></label>
<label class="opt">Graphics <select id="oGfx"><option value="auto" ${(s.gfx || 'auto') === 'auto' ? 'selected' : ''}>Auto</option><option value="phone" ${s.gfx === 'phone' ? 'selected' : ''}>Phone (lighter)</option><option value="full" ${s.gfx === 'full' ? 'selected' : ''}>Full</option></select></label>
<div class="small" id="oGfxNote" style="opacity:.7">Graphics changes apply after you reload the game.</div>
${mods.map(m => `<label class="opt">${m[1]} <input type="checkbox" data-mod="${m[0]}" ${save.mods[m[0]] ? 'checked' : ''}></label>`).join('')}`;
  const on = () => {
    if ($('oGfx')) s.gfx = $('oGfx').value;
    s.sens = +$('oSens').value; s.invert = $('oInv').checked; s.aimAssist = $('oAA').checked; s.fov = +$('oFov').value; s.volume = +$('oVol').value; s.music = +$('oMus').value;
    el.querySelectorAll('[data-mod]').forEach(c => save.mods[c.dataset.mod] = c.checked);
    setVolumes(s.volume, s.music); if (!game.running) { camera.fov = s.fov; camera.updateProjectionMatrix(); }
    if (game.running) game.player.setModel();
    writeSave(save);
  };
  el.querySelectorAll('input, select').forEach(i => { i.addEventListener('input', on); i.addEventListener('change', on); });
}
// watch
let wTab = 'obj';
// drop any held buttons so nothing keeps firing after a menu, an app switch or a lost touch
function clearHeld() { touch.fire = false; touch.firePressed = false; touch.fireLast = null; touch.use = false; touch.joyId = null; touch.joyX = touch.joyY = 0; touch.lookId = null; if (joy) joy.style.display = 'none'; mouseBtn = 0; mousePressed = false; rmb = false; padPrev = Object.fromEntries([...Array(17)].map((_, i) => [i, true])); /* a trigger still held from the menu is not a fresh press */ if (game.player) game.player.needPress = true; const f = $('tFire'); if (f) f.classList.remove('on'); }
addEventListener('blur', clearHeld); document.addEventListener('visibilitychange', () => { if (document.hidden) clearHeld(); });
function openWatch() { clearHeld();
  if (!game.running || game.ended) return;
  game.paused = true; if (document.pointerLockElement) document.exitPointerLock();
  menuPrev = { up: true, down: true, left: true, right: true, a: true, b: true, start: true }; // the Start press that opened the watch must not close it again
  showScreen('watch'); renderWatch(); sfxPlay.beep();
}
function closeWatch() { clearHeld(); showScreen(null); game.paused = false; clock.getDelta(); for (const k in pressedOnce) pressedOnce[k] = false; }
$('wResume').onclick = closeWatch;
$('wQuit').onclick = () => abortMission();
document.querySelectorAll('.wtabs button').forEach(b => b.onclick = () => { wTab = b.dataset.t; renderWatch(); });
function renderWatch() {
  document.querySelectorAll('.wtabs button').forEach(b => b.classList.toggle('sel', b.dataset.t === wTab));
  const d = new Date(); $('wClock').textContent = `MERIDIAN CUFF · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · MISSION ${fmtT(game.stats.time)}`;
  const B = $('wBody');
  if (wTab === 'obj') {
    B.innerHTML = `<h3>${game.mission.name} · ${DIFFS[game.diff].name}</h3><ul class="obj">${game.objectives.map((o, i) => `<li class="${o.done ? 'done' : o.failed ? 'fail' : ''}"><b>${o.done ? '✓' : o.failed ? '✗' : String.fromCharCode(97 + i)}</b>${o.text}${o.spots && o.spots.length > 1 ? ` (${o.spots.filter(s => s.done).length}/${o.spots.length})` : ''}</li>`).join('')}</ul>`;
  } else if (wTab === 'gad') {
    const g = game.gadgets;
    B.innerHTML = `<div class="gad"><div><b>EMP pulse</b><div class="small">Knocks out cameras and alarm panels within 24 m for 15 s. ${g.emp} left.</div></div><button id="gEmp" ${g.emp ? '' : 'disabled'}>Fire</button></div>
<div class="gad"><div><b>Scanner</b><div class="small">Marks every guard and camera on your radar for 8 s. ${g.scanCd > 0 ? 'Recharging, ' + Math.ceil(g.scanCd) + ' s.' : 'Ready.'}</div></div><button id="gScan" ${g.scanCd > 0 ? 'disabled' : ''}>Scan</button></div>`;
    $('gEmp').onclick = () => { closeWatch(); useEMP(); };
    $('gScan').onclick = () => { closeWatch(); useScan(); };
  } else if (wTab === 'map') {
    B.innerHTML = `<canvas id="wMap" width="520" height="520" style="width:100%;max-width:420px;display:block;margin:auto;border-radius:18px;background:#06101a"></canvas><div class="small" style="text-align:center">Yellow: objectives · Teal: extraction · Red: cameras</div>`;
    drawMap($('wMap'));
  } else { B.innerHTML = '<div id="wOpt"></div>'; renderOptions($('wOpt')); }
}
function drawMap(cv) {
  const c = cv.getContext('2d'), W = cv.width, b = game.mission.bounds, sx = W / (b[1] - b[0] + 10), ox = -b[0] + 5, oz = -b[2] + 5;
  const X = x => (x + ox) * sx, Z = z => (z + oz) * sx;
  c.fillStyle = 'rgba(160,190,215,.35)'; for (const q of game.world.boxes) if (q.see) c.fillRect(X(q.x0), Z(q.z0), (q.x1 - q.x0) * sx, (q.z1 - q.z0) * sx);
  c.fillStyle = 'rgba(160,190,215,.35)'; for (const q of game.world.circles) if (q.r > 0.5) { c.beginPath(); c.arc(X(q.x), Z(q.z), q.r * sx, 0, 7); c.fill(); }
  c.strokeStyle = 'rgba(255,255,255,.25)'; c.strokeRect(X(b[0]), Z(b[2]), (b[1] - b[0]) * sx, (b[3] - b[2]) * sx);
  for (const s of game.level.uses) if (!s.disabled) { c.fillStyle = s.done ? '#4c8a5c' : '#e8b04a'; c.beginPath(); c.arc(X(s.pos.x), Z(s.pos.z), 7, 0, 7); c.fill(); }
  const ex = game.level.exit; c.strokeStyle = '#38d1c4'; c.lineWidth = 3; c.beginPath(); c.arc(X(ex.pos.x), Z(ex.pos.z), 10, 0, 7); c.stroke();
  for (const cm of game.level.cams) if (!cm.broken) { c.fillStyle = '#ff6040'; c.fillRect(X(cm.pos.x) - 4, Z(cm.pos.z) - 4, 8, 8); }
  const p = game.player; c.save(); c.translate(X(p.pos.x), Z(p.pos.z)); c.rotate(-p.yaw); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(0, -11); c.lineTo(8, 8); c.lineTo(0, 4); c.lineTo(-8, 8); c.fill(); c.restore();
}
// debrief
function endMission(win, why) {
  if (game.ended) return; game.ended = true; game.running = false; game.paused = true;
  setMusic(false); setAmbience(null); $('hud').classList.add('hide'); $('touch').classList.add('hide'); $('alarm').style.opacity = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  exitVR();
  win ? sfxPlay.done() : sfxPlay.fail();
  const st = game.stats, m = game.mission, acc = st.shots ? st.hits / st.shots : 0, par = m.targetTime[game.diff];
  let rank = 'C';
  if (win) {
    let pts = 0; if (st.time <= par) pts += 2; else if (st.time <= par * 1.4) pts += 1;
    if (acc >= 0.6) pts += 2; else if (acc >= 0.35) pts += 1;
    if (!st.alarms) pts += 2; if (st.heads >= st.kills * 0.5 && st.kills > 0) pts += 1;
    rank = pts >= 6 ? 'S' : pts >= 4 ? 'A' : pts >= 2 ? 'B' : 'C';
  }
  $('dTag').textContent = `${m.name} · ${DIFFS[game.diff].name}`;
  $('dTitle').textContent = win ? 'Mission complete' : 'Mission failed' + (why ? ': ' + why : '');
  $('dRank').textContent = win ? rank : '—';
  $('dStats').innerHTML = [[fmtT(st.time), 'time (par ' + fmtT(par) + ')'], [Math.round(acc * 100) + '%', 'accuracy'], [st.kills, 'guards down'], [st.heads, 'headshots'], [st.alarms, 'alarms']].map(s => `<div class="stat"><b>${s[0]}</b>${s[1]}</div>`).join('');
  $('dObj').innerHTML = game.objectives.map(o => `<li class="${o.done ? 'done' : (o.failed || !win) ? 'fail' : ''}"><b>${o.done ? '✓' : '✗'}</b>${o.text}</li>`).join('');
  const un = [];
  if (win) {
    const r = missionRec(save, m.id); const firstClear = !Object.keys(r.cleared).length;
    r.cleared[game.diff] = true; save.stats.missions++;
    const b = r.best[game.diff]; if (!b || st.time < b.time) r.best[game.diff] = { time: Math.round(st.time), rank, acc: Math.round(acc * 100) };
    if (firstClear && game.mi < MISSIONS.length - 1) un.push('New mission file: ' + MISSIONS[game.mi + 1].name);
    if (game.diff === 1 && !r.ghostSeen) { r.ghostSeen = true; un.push('Ghost difficulty is open for ' + m.name); }
    const give = (k, label) => { if (!save.unlocks[k]) { save.unlocks[k] = true; un.push('Unlocked: ' + label + ' (switch it on in Options)'); } };
    if (m.id === 'whiteout' && game.diff >= 1 && st.time <= par) give('tracers', 'Tracer rounds');
    if (game.diff === 2) give('goldWhisper', 'Gold Whisper');
    if (m.id === 'docks' && game.diff === 2 && st.time <= par) give('infiniteAmmo', 'Endless magazines');
  }
  writeSave(save);
  $('dUnlock').innerHTML = un.join('<br>');
  $('dNext').onclick = () => { startBackdrop(); renderMissions(); showScreen('missions'); };
  $('dRetry').onclick = () => { startMission(game.mi, game.diff); };
  setTimeout(() => showScreen('debrief'), 300);
}

// ---------------------------------------------------------------- rotate hint, home screen
function checkRotate() { $('rot').classList.toggle('hide', !(isTouch && game.running && innerHeight > innerWidth)); }
function homePrompt() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let dismissed = false; try { dismissed = localStorage.getItem('silent-meridian:a2hs') === 'never'; } catch (e) { }
  if (standalone || dismissed || save.seenHome === 'never' || game.running) return; // never pop up over a mission in progress
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  $('a2hsSteps').innerHTML = ios ? '<ol><li>Tap the Share button (the square with an arrow).</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. The game opens from its own icon.</li></ol>'
    : android ? '<ol><li>Tap the browser menu (the three dots).</li><li>Tap <b>Add to Home screen</b> or <b>Install app</b>.</li><li>Tap <b>Add</b>. The game opens from its own icon.</li></ol>'
      : '<ol><li>On a phone, open this link in your browser.</li><li>Use Share then <b>Add to Home Screen</b> on iPhone, or the menu then <b>Add to Home screen</b> on Android.</li></ol>';
  $('a2hs').classList.remove('hide');
  $('a2hsOk').onclick = () => $('a2hs').classList.add('hide');
  $('a2hsNo').onclick = () => { $('a2hs').classList.add('hide'); save.seenHome = 'never'; writeSave(save); try { localStorage.setItem('silent-meridian:a2hs', 'never'); } catch (e) { } };
}

// ---------------------------------------------------------------- VR
let vrSupported = false, vrOn = false, vrYaw = 0, vrSnap = false, vrGunRoot = null, vrMuzzle = null, vrWrist = null, vrWristCtx = null, vrWristTex = null, vrPrev = {};
if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then(ok => { vrSupported = ok; $('bVR').classList.toggle('hide', !ok); }).catch(() => { });
$('bVR').onclick = () => { initAudio(); renderMissions(); showScreen('missions'); toast('Pick a mission, then Deploy in VR'); };
async function enterVR() {
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    vrOn = true; vrYaw = game.player.yaw; game.player.view.visible = false;
    const grip = renderer.xr.getControllerGrip(0), grip2 = renderer.xr.getControllerGrip(1);
    dolly.add(grip); dolly.add(grip2);
    session.addEventListener('end', () => { vrOn = false; game.player.view.visible = true; if (game.running && !game.ended) abortMission(); });
    // gun on the right hand, wrist display on the left
    const setHands = () => {
      let right = grip, left = grip2;
      for (const src of session.inputSources) { if (src.handedness === 'left') { const i = [...session.inputSources].indexOf(src); left = renderer.xr.getControllerGrip(i); right = renderer.xr.getControllerGrip(1 - i); } }
      if (!vrGunRoot) { vrGunRoot = new THREE.Group(); const m = game.player.models.whisper.clone(); m.rotation.x = 0; vrGunRoot.add(m); vrMuzzle = new THREE.Object3D(); vrMuzzle.position.copy(m.userData.muzzle); vrGunRoot.add(vrMuzzle); m.position.set(0, -0.03, -0.05); m.rotation.y = Math.PI; vrMuzzle.position.z = -0.3; }
      vrGunRoot.rotation.x = -0.6; right.add(vrGunRoot);
      if (!vrWrist) { const c = document.createElement('canvas'); c.width = 512; c.height = 256; vrWristCtx = c.getContext('2d'); vrWristTex = new THREE.CanvasTexture(c); vrWrist = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.08), new THREE.MeshBasicMaterial({ map: vrWristTex, transparent: true })); vrWrist.position.set(0, 0.05, 0.06); vrWrist.rotation.set(-1.1, 0, 0); }
      left.add(vrWrist);
    };
    session.addEventListener('inputsourceschange', setHands); setHands();
  } catch (e) { toast('VR could not start here. Open the game in the Quest browser on its own page.', 4); }
}
function exitVR() { const s = renderer.xr.getSession && renderer.xr.getSession(); if (s) s.end().catch(() => { }); }
function vrPulse() { const s = renderer.xr.getSession(); if (!s) return; for (const src of s.inputSources) if (src.handedness === 'right' && src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0]) try { src.gamepad.hapticActuators[0].pulse(0.5, 50); } catch (e) { } }
function vrInput(inp, dt) {
  const s = renderer.xr.getSession(); if (!s) return;
  let L = null, R = null; for (const src of s.inputSources) { if (!src.gamepad) continue; if (src.handedness === 'left') L = src.gamepad; else R = src.gamepad; }
  const cur = {};
  const head = new THREE.Vector3(); camera.getWorldDirection(head); const hy = Math.atan2(-head.x, -head.z);
  if (L) { const x = L.axes[2] || 0, y = L.axes[3] || 0; const mx = Math.abs(x) > 0.15 ? x : 0, my = Math.abs(y) > 0.15 ? y : 0; inp.mx = mx; inp.my = my; game.player.yaw = hy; cur.lx = !!(L.buttons[4] && L.buttons[4].pressed); cur.ly = !!(L.buttons[5] && L.buttons[5].pressed); cur.lg = !!(L.buttons[1] && L.buttons[1].pressed); }
  if (R) { const x = R.axes[2] || 0; if (Math.abs(x) > 0.7 && !vrSnap) { vrYaw -= Math.sign(x) * Math.PI / 6; vrSnap = true; } else if (Math.abs(x) < 0.3) vrSnap = false; cur.rt = !!(R.buttons[0] && R.buttons[0].pressed); cur.ra = !!(R.buttons[4] && R.buttons[4].pressed); cur.rb = !!(R.buttons[5] && R.buttons[5].pressed); cur.rg = !!(R.buttons[1] && R.buttons[1].pressed); }
  inp.lookX = 0; inp.lookY = 0;
  inp.fire = cur.rt; inp.firePressed = cur.rt && !vrPrev.rt;
  inp.use = cur.rg || cur.lg; if (cur.ra && !vrPrev.ra) inp.reload = true; if (cur.rb && !vrPrev.rb) inp.swap = true;
  if (cur.lx && !vrPrev.lx) inp.emp = true; if (cur.ly && !vrPrev.ly) inp.scan = true;
  inp.watch = false;
  vrPrev = cur;
  game.player.pitch = 0;
  // wrist display
  if (vrWristCtx && ((game.t * 10) | 0) % 2 === 0) {
    const c = vrWristCtx, p = game.player; c.clearRect(0, 0, 512, 256); c.fillStyle = 'rgba(6,14,24,.85)'; c.beginPath(); c.roundRect(0, 0, 512, 256, 40); c.fill();
    c.fillStyle = '#38d1c4'; c.font = '600 26px Oswald, sans-serif'; c.fillText('MERIDIAN CUFF', 24, 40);
    c.fillStyle = '#ff6a5a'; c.fillRect(24, 60, p.hp * 2.2, 18); c.fillStyle = '#64a0ff'; c.fillRect(24, 86, p.armor * 2.2, 18);
    c.fillStyle = '#fff'; c.font = '700 54px Oswald, sans-serif'; c.fillText(`${p.ws.mag}/${p.ws.res}`, 290, 105);
    c.font = '24px Inter, sans-serif'; c.fillStyle = '#e8b04a'; const t = $('objline').textContent; c.fillText(t.slice(0, 38), 24, 160); c.fillText(t.slice(38, 76), 24, 192);
    c.fillStyle = '#9fb0c3'; c.fillText(`EMP ${game.gadgets.emp} · Scan ${game.gadgets.scanCd > 0 ? Math.ceil(game.gadgets.scanCd) + 's' : 'ready'}${game.alarm.on ? ' · ALARM' : ''}`, 24, 232);
    vrWristTex.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- menu backdrop and loop
function menuScene() {
  // a slow drifting view of the relay station behind the title screen
  startBackdrop();
}
let backdrop = false;
function startBackdrop() {
  disposeScene(game.scene);
  const m = MISSIONS[0]; game.mission = m; game.diff = 1;
  const scene = new THREE.Scene(); game.scene = scene; scene.add(dolly); dolly.position.set(0, 0, 0); dolly.rotation.set(0, 0, 0); game.running = false;
  scene.background = new THREE.Color(0xc9d6e2); scene.fog = new THREE.Fog(0xc9d6e2, 30, 170);
  scene.add(new THREE.HemisphereLight(0xe4ecf5, 0x8a96a3, 1.0));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.2); sun.position.set(40, 60, 25); sun.castShadow = true; scene.environment = environment(); scene.environmentIntensity = 0.55; skyDome(scene, false, sun.position); sun.shadow.mapSize.set(1024, 1024); const sc = sun.shadow.camera; sc.left = sc.bottom = -45; sc.right = sc.top = 45; scene.add(sun);
  game.sun = sun; game.sunOff = sun.position.clone(); scene.add(sun.target);
  const L = new Level(game, m); game.level = L; game.world = L.world; m.build(L, 1);
  game.guards = L.spawns.slice(0, 6).map(s => { const g = new Guard(game, s); scene.add(g.root); return g; });
  game.player.pos.set(0, 0, 60); game.player.alive = false;
  game.objectives = []; backdrop = true; game.player.view.visible = false;
}
let loopErr = 0;
renderer.setAnimationLoop(() => { try { frame(); } catch (e) { if (loopErr++ < 3) console.error('frame error', e && e.message, e && e.stack); } });
// keeps phones smooth: lower the render resolution when frames run slow, raise it back when there is room
const perf = { acc: 0, n: 0, ratio: Math.min(devicePixelRatio, lowEnd ? 1.75 : 2), max: Math.min(devicePixelRatio, lowEnd ? 1.75 : 2), frame: 0 };
function adaptRes(raw) {
  if (renderer.xr.isPresenting || !game.running) return;
  perf.acc += raw; perf.n++;
  if (perf.n < 90) return;
  const avg = perf.acc / perf.n; perf.acc = 0; perf.n = 0;
  let r = perf.ratio;
  if (avg > 0.026 && r > 1) r = Math.max(1, r - 0.25); else if (avg < 0.015 && r < perf.max) r = Math.min(perf.max, r + 0.25);
  if (r !== perf.ratio) { perf.ratio = r; renderer.setPixelRatio(r); renderer.setSize(innerWidth, innerHeight, false); if (composer) { composer.setPixelRatio(r); composer.setSize(innerWidth, innerHeight); } }
}
function frame() {
  const raw = clock.getDelta(), dt = Math.min(0.05, raw);
  adaptRes(raw);
  if (lowEnd) { renderer.shadowMap.autoUpdate = false; if ((perf.frame++ & 1) === 0) renderer.shadowMap.needsUpdate = true; }
  if (game.running && !game.paused) update(dt);
  else {
    menuPad(dt);
    if (backdrop && !game.running && game.level) {
      const t = performance.now() * 0.00005;
      camera.position.set(Math.sin(t) * 38, 9, 30 + Math.cos(t) * 20); camera.lookAt(0, 4, -6);
      for (const g of game.guards) { g.game.player.alive = false; g.update(dt); }
      for (const f of game.level.anim) f(dt); game.level.updateWeather(dt, camera.position);
    }
  }
  if (game.running) game.player.view.visible = !vrOn;
  if (game.scene && game.reflectors.length && !renderer.xr.isPresenting && ((perf.rframe = (perf.rframe || 0) + 1) & 1)) for (const r of game.reflectors) { const wm = r.userData.water; wm.visible = false; r.onBeforeRender(renderer, game.scene, camera); wm.visible = true; }
  if (game.scene) { if (HQ && !renderer.xr.isPresenting) { makeBloom(); bloomRP.scene = game.scene; composer.render(); } else renderer.render(game.scene, camera); }
}

// claude.ai keeps the last chosen mission across page reloads
function hot() { try { window.claude?.hot?.snapshot(() => ({ m: selM, d: selD })); } catch (e) { } }
function boot(data) { if (data && typeof data.m === 'number') { selM = data.m; selD = data.d | 0; } }
try { window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {}); } catch (e) { boot({}); }

const origAbort = abortMission;
$('wQuit').onclick = () => { origAbort(); startBackdrop(); };
setVolumes(save.settings.volume, save.settings.music);
resize();
startBackdrop();
$('load').classList.add('hide');
showScreen('title');
setTimeout(homePrompt, 900);
