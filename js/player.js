import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { sfxPlay } from './audio.js';
import { flashTexture } from './guard.js';
import { tex } from './tex.js';

export const WEAPONS = {
  whisper: { name: 'Whisper 9 (silenced)', mag: 14, dmg: 34, rate: 0.26, auto: false, noise: 7, loud: 0, spread: 0.012, reload: 1.3, startRes: 42 },
  kestrel: { name: 'Kestrel SMG', mag: 30, dmg: 22, rate: 0.085, auto: true, noise: 42, loud: 2, spread: 0.035, reload: 1.7, startRes: 0 }
};

function M(c, o = {}) { return new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.5 }, o)); }
const rb = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 4, r);

// gloved hand with fingers, built from rounded parts
function hand(mat, sleeveMat, curl = 1, device = false) {
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), mat); palm.scale.set(1.1, 0.55, 1.25); g.add(palm);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Group(); f.position.set(-0.03 + i * 0.02, 0.0, 0.045); g.add(f);
    const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.026, 4, 8), mat); a.rotation.x = Math.PI / 2; a.position.z = 0.015; f.add(a);
    const b = new THREE.Group(); b.position.z = 0.032; b.rotation.x = 1.2 * curl; f.add(b);
    const bm = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.022, 4, 8), mat); bm.rotation.x = Math.PI / 2; bm.position.z = 0.012; b.add(bm);
    f.rotation.x = 0.5 * curl;
  }
  const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.03, 4, 8), mat); th.position.set(0.045, 0.01, 0.02); th.rotation.set(Math.PI / 2, 0, -0.7); g.add(th);
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.05, 14), mat); wrist.rotation.x = Math.PI / 2; wrist.position.z = -0.05; g.add(wrist);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.046, 0.15, 18), sleeveMat); sleeve.rotation.x = Math.PI / 2; sleeve.position.z = -0.145; g.add(sleeve);
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.009, 8, 18), sleeveMat); cuff.position.z = -0.075; g.add(cuff);
  // knuckle ridge across the back of the glove
  const kn = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.05, 3, 8), mat); kn.rotation.z = Math.PI / 2; kn.position.set(0, 0.022, 0.035); g.add(kn);
  // a couple of soft folds in the sleeve
  for (const z of [-0.12, -0.17]) { const fold = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.004, 6, 18), sleeveMat); fold.position.z = z; fold.scale.set(1, 1.05, 1); g.add(fold); }
  if (device) { // the Meridian Cuff on the wrist: a slim band with a small lit screen
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.007, 8, 24), M('#1c2026', { metalness: 0.6, roughness: 0.35 })); band.position.z = -0.06; band.scale.set(1, 1, 1.6); g.add(band);
    const face = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.008, 0.024, 3, 0.004), M('#14181d', { metalness: 0.5, roughness: 0.3 })); face.position.set(0, 0.046, -0.06); g.add(face);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.024, 0.018), new THREE.MeshBasicMaterial({ color: 0x38d1c4 })); scr.rotation.x = -Math.PI / 2; scr.position.set(0, 0.0505, -0.06); g.add(scr);
    g.userData.cuffScreen = scr;
  }
  return g;
}

// a worn finish: scuffs catch the light on the slide, the grip has a stippled texture
const WEAR = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 128, 128); for (let i = 0; i < 260; i++) { x.strokeStyle = `rgba(${Math.random() < 0.5 ? '40,40,40' : '210,210,210'},${0.15 + Math.random() * 0.3})`; x.lineWidth = Math.random() * 1.2; x.beginPath(); const a = Math.random() * 128, b = Math.random() * 128; x.moveTo(a, b); x.lineTo(a + (Math.random() - 0.5) * 18, b + (Math.random() - 0.5) * 4); x.stroke(); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
const STIP = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#808080'; x.fillRect(0, 0, 128, 128); for (let i = 0; i < 2600; i++) { const v = Math.random() < 0.5 ? 40 : 200; x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(Math.random() * 128, Math.random() * 128, 1.6, 1.6); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 3); return t; })();
function buildPistol(gold) {
  const wear = WEAR, stip = STIP;
  const g = new THREE.Group();
  const slideM = gold ? M('#d9a93a', { metalness: 0.95, roughness: 0.22, roughnessMap: wear }) : M('#2c3036', { metalness: 0.78, roughness: 0.4, roughnessMap: wear, bumpMap: wear, bumpScale: 0.0004 });
  const frameM = M('#1b1d20', { roughness: 0.55 });
  const gripM = M('#1a1c1f', { roughness: 0.85, bumpMap: stip, bumpScale: 0.0012 });
  const slide = new THREE.Group(); g.add(slide); // moves back on every shot
  const sl = new THREE.Mesh(rb(0.034, 0.036, 0.19, 0.008), slideM); sl.position.set(0, 0.035, 0.0); slide.add(sl);
  for (let i = 0; i < 6; i++) { const sr = new THREE.Mesh(new THREE.CapsuleGeometry(0.0015, 0.02, 2, 4), frameM); sr.position.set(0.0175, 0.036, -0.075 + i * 0.007); slide.add(sr); const sr2 = sr.clone(); sr2.position.x = -0.0175; slide.add(sr2); }
  const port = new THREE.Mesh(rb(0.002, 0.012, 0.03, 0.001), M('#0b0c0e')); port.position.set(0.0172, 0.044, 0.02); slide.add(port);
  const sight = new THREE.Mesh(rb(0.008, 0.01, 0.008, 0.003), M('#e8b04a', { emissive: '#e8b04a', emissiveIntensity: 0.6 })); sight.position.set(0, 0.058, 0.08); slide.add(sight);
  const rs = new THREE.Mesh(rb(0.026, 0.01, 0.01, 0.003), frameM); rs.position.set(0, 0.057, -0.085); slide.add(rs);
  for (const sx of [-1, 1]) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), M('#e8e8e8', { emissive: '#9fffd8', emissiveIntensity: 1.4 })); d.position.set(sx * 0.008, 0.0625, -0.0905); slide.add(d); }
  const frame = new THREE.Mesh(rb(0.03, 0.03, 0.16, 0.007), frameM); frame.position.set(0, 0.008, 0.01); g.add(frame);
  const grip = new THREE.Mesh(rb(0.03, 0.11, 0.045, 0.01), gripM); grip.position.set(0, -0.045, -0.055); grip.rotation.x = -0.25; g.add(grip);
  for (let i = 0; i < 5; i++) { const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.0016, 0.022, 2, 4), M('#2a2d31')); t.rotation.z = Math.PI / 2; t.position.set(0, -0.025 - i * 0.016, -0.032 - i * 0.004); g.add(t); }
  const mag = new THREE.Mesh(rb(0.026, 0.014, 0.04, 0.005), M('#3a3e44', { metalness: 0.5, roughness: 0.4 })); mag.position.set(0, -0.103, -0.07); mag.rotation.x = -0.25; g.add(mag);
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 6, 14, Math.PI), frameM); guard.rotation.set(0, Math.PI / 2, Math.PI); guard.position.set(0, -0.005, 0.0); g.add(guard);
  const trig = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.012, 2, 6), M('#555a60', { metalness: 0.7 })); trig.position.set(0, -0.006, -0.002); trig.rotation.x = 0.3; g.add(trig);
  const hammer = new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), frameM); hammer.position.set(0, 0.028, -0.1); slide.add(hammer);
  const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.17, 24), M('#15171a', { roughness: 0.35, metalness: 0.6 })); sup.rotation.x = Math.PI / 2; sup.position.set(0, 0.036, 0.18); g.add(sup);
  for (const z of [0.105, 0.255]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.0195, 0.003, 6, 18), M('#3a3f45', { metalness: 0.7 })); r.position.set(0, 0.036, z); g.add(r); }
  const knurl = new THREE.Mesh(new THREE.CylinderGeometry(0.0196, 0.0196, 0.05, 24, 1, true), M('#24282d', { metalness: 0.6, roughness: 0.6 })); knurl.rotation.x = Math.PI / 2; knurl.position.set(0, 0.036, 0.16); g.add(knurl);
  g.userData.muzzle = new THREE.Vector3(0, 0.036, 0.27);
  g.userData.slide = slide; g.userData.mag = mag; g.userData.magY = mag.position.y;
  return g;
}
function buildSMG() {
  const g = new THREE.Group();
  const m = M('#25292e', { metalness: 0.6, roughness: 0.45, roughnessMap: WEAR, bumpMap: WEAR, bumpScale: 0.0004 }), d = M('#16181b', { roughness: 0.8, bumpMap: STIP, bumpScale: 0.001 });
  const body = new THREE.Mesh(rb(0.05, 0.07, 0.3, 0.015), m); body.position.set(0, 0.03, 0); g.add(body);
  const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.16, 16), d); shroud.rotation.x = Math.PI / 2; shroud.position.set(0, 0.035, 0.22); g.add(shroud);
  for (let i = 0; i < 5; i++) { const h = new THREE.Mesh(new THREE.TorusGeometry(0.0235, 0.004, 6, 14), m); h.position.set(0, 0.035, 0.16 + i * 0.03); g.add(h); }
  const mag = new THREE.Mesh(rb(0.03, 0.15, 0.045, 0.01), d); mag.position.set(0, -0.07, 0.06); mag.rotation.x = 0.15; g.add(mag);
  const bolt = new THREE.Group(); g.add(bolt); const bh = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), m); bh.position.set(0.03, 0.045, 0.02); bolt.add(bh);
  g.userData.slide = bolt; g.userData.mag = mag; g.userData.magY = mag.position.y;
  const grip = new THREE.Mesh(rb(0.032, 0.1, 0.045, 0.012), d); grip.position.set(0, -0.045, -0.07); grip.rotation.x = -0.3; g.add(grip);
  const stock = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.007, 6, 16, Math.PI), m); stock.position.set(0, 0.02, -0.2); stock.rotation.set(0, Math.PI / 2, Math.PI / 2); g.add(stock);
  const rail = new THREE.Mesh(rb(0.03, 0.015, 0.2, 0.004), d); rail.position.set(0, 0.072, 0.0); g.add(rail);
  const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.04, 14), d); dot.rotation.x = Math.PI / 2; dot.position.set(0, 0.095, -0.01); g.add(dot);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.012, 14), M('#ff3a3a', { emissive: '#ff2a2a', emissiveIntensity: 1 })); lens.position.set(0, 0.095, -0.031); lens.rotation.y = Math.PI; g.add(lens);
  g.userData.muzzle = new THREE.Vector3(0, 0.035, 0.31);
  return g;
}

export class Player {
  constructor(game) {
    this.game = game;
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = 0;
    this.height = 1.7; this.crouch = false; this.moving = false; this.sprint = false;
    this.hp = 100; this.armor = 0; this.alive = true;
    this.vel = new THREE.Vector3();
    this.weapons = {}; this.cur = 'whisper';
    this.fireT = 0; this.reloadT = 0; this.aimK = 0; this.aiming = false;
    this.bob = 0; this.kick = 0; this.stepT = 0; this.swapT = 0; this.slideT = 0; this.swayX = 0; this.swayY = 0; this.roll = 0; this.sprintK = 0; this.slideMove = 0; this.slideV = new THREE.Vector3(); this.dip = 0;
    this.view = new THREE.Group(); // viewmodel, child of camera
    const glove = M('#2a2c2f', { roughness: 0.75 }), sleeve = M('#ffffff', { map: tex.fabric('#34465a', 'plsl'), roughness: 0.95 });
    this.models = { whisper: buildPistol(false), whisperGold: buildPistol(true), kestrel: buildSMG() };
    this.rHand = hand(glove, sleeve, 1); this.lHand = hand(glove, sleeve, 0.8, true);
    this.gunHolder = new THREE.Group(); this.view.add(this.gunHolder);
    this.flip = new THREE.Group(); this.flip.rotation.y = Math.PI; this.gunHolder.add(this.flip); // models are built facing +z
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.flash.visible = false;
    this.flashLight = new THREE.PointLight(0xffc070, 0, 6, 2);
    this.view.add(this.flashLight);
    this.view.traverse(o => { o.frustumCulled = false; });
    this.setModel();
  }
  reset(x, z, yaw) {
    this.pos.set(x, 0, z); this.yaw = yaw; this.pitch = 0; this.hp = 100; this.armor = 0; this.alive = true; this.crouch = false;
    this.weapons = { whisper: { mag: 14, res: WEAPONS.whisper.startRes } };
    this.cur = 'whisper'; this.reloadT = 0; this.fireT = 0; this.setModel();
  }
  setModel() {
    const gh = this.flip; while (gh.children.length) gh.remove(gh.children[0]);
    const key = this.cur === 'whisper' && this.game.mods && this.game.mods.goldWhisper ? 'whisperGold' : this.cur;
    const m = this.models[key]; gh.add(m); this.model = m;
    gh.add(this.rHand); this.rHand.position.set(0, -0.045, -0.06); this.rHand.rotation.set(-0.25, 0, 0);
    if (this.cur === 'kestrel') { gh.add(this.lHand); this.lHand.position.set(-0.01, -0.03, 0.2); this.lHand.rotation.set(-0.1, 0.3, 0.9); }
    else { gh.add(this.lHand); this.lHand.position.set(-0.03, -0.065, -0.04); this.lHand.rotation.set(-0.2, 0.5, 1.3); }
    this.flash.position.copy(m.userData.muzzle); this.flash.position.z += 0.04; gh.add(this.flash);
    this.gunHolder.traverse(o => { o.frustumCulled = false; o.renderOrder = 5; });
  }
  startSlide() { // sprint, then crouch: drop into a short slide
    const v = Math.hypot(this.vel.x, this.vel.z); if (v < 3) return false;
    this.slideMove = 0.65; this.slideV.set(this.vel.x / v * 7.2, 0, this.vel.z / v * 7.2); this.crouch = true; sfxPlay.step(false, this.game.mission.snow); return true;
  }
  get w() { return WEAPONS[this.cur]; }
  get ws() { return this.weapons[this.cur]; }
  giveSMG(ammo) {
    if (!this.weapons.kestrel) { this.weapons.kestrel = { mag: 30, res: Math.max(0, ammo - 30) }; this.needPress = true; this.game.toast('Picked up a Kestrel SMG'); return true; }
    this.weapons.kestrel.res = Math.min(240, this.weapons.kestrel.res + ammo); return false;
  }
  swap() {
    const list = Object.keys(this.weapons); if (list.length < 2) return;
    this.cur = list[(list.indexOf(this.cur) + 1) % list.length]; this.needPress = true; this.swapT = 0.35; this.reloadT = 0; this.setModel(); sfxPlay.click();
  }
  reload() {
    const s = this.ws; if (this.reloadT > 0 || s.mag >= this.w.mag) return;
    if (s.res <= 0 && !this.game.mods.infiniteAmmo) { sfxPlay.click(); return; }
    this.reloadT = this.w.reload; sfxPlay.reload();
  }
  finishReload() {
    const s = this.ws, need = this.w.mag - s.mag;
    if (this.game.mods.infiniteAmmo) { s.mag = this.w.mag; return; }
    const take = Math.min(need, s.res); s.mag += take; s.res -= take;
  }
  tryFire(held, justPressed) {
    if (!this.alive || this.reloadT > 0 || this.swapT > 0 || this.fireT > 0) return false;
    // a fresh trigger press is needed after any weapon change, so a held or stuck button never empties a new gun
    if (this.needPress) { if (!justPressed) return false; this.needPress = false; }
    if (!this.w.auto && !justPressed) return false;
    const s = this.ws;
    if (s.mag <= 0) { if (justPressed) { sfxPlay.click(); this.reload(); } return false; }
    s.mag--; this.fireT = this.w.rate; this.kick = 1; this.slideT = 1; this.game.casing && this.game.casing(this.cur);
    this.cur === 'whisper' ? sfxPlay.whisper() : sfxPlay.smg();
    this.flash.visible = true; this.flash.rotation.z = Math.random() * 3; this.flashLight.intensity = this.cur === 'whisper' ? 0.6 : 3;
    setTimeout(() => { this.flash.visible = false; this.flashLight.intensity = 0; }, 45);
    if (s.mag === 0 && (s.res > 0 || this.game.mods.infiniteAmmo)) setTimeout(() => this.reload(), 220);
    return true;
  }
  update(dt, inp, cam) {
    const g = this.game;
    this.fireT = Math.max(0, this.fireT - dt);
    this.swapT = Math.max(0, this.swapT - dt);
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { this.reloadT = 0; this.finishReload(); } }
    if (!this.alive) return;
    // look
    this.yaw -= inp.lookX; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - inp.lookY));
    // crouch / height
    const targetH = this.crouch ? 1.1 : 1.7;
    this.height += (targetH - this.height) * Math.min(1, dt * 10);
    // move
    this.sprint = inp.sprint && !this.crouch && !this.aiming && inp.my < -0.3;
    const sp = (this.crouch ? 1.7 : this.sprint ? 6.2 : 3.9) * (this.aiming ? 0.6 : 1);
    const sx = inp.mx, sz = inp.my;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    let vx = (rx * sx - fx * sz) * sp, vz = (rz * sx - fz * sz) * sp;
    const accel = Math.hypot(vx, vz) > Math.hypot(this.vel.x, this.vel.z) ? 9 : 13; // pick up speed a touch slower than you stop
    const k = Math.min(1, dt * accel);
    this.vel.x += (vx - this.vel.x) * k; this.vel.z += (vz - this.vel.z) * k;
    if (this.slideMove > 0) { this.slideMove -= dt; const f = Math.max(0, this.slideMove / 0.65); this.vel.x = this.slideV.x * f + vx * (1 - f); this.vel.z = this.slideV.z * f + vz * (1 - f); }
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    g.world.collide(this.pos, 0.35, this.height);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this.moving = speed > 0.4;
    // steps & noise
    if (this.moving) {
      this.bob += dt * speed * 1.9;
      this.stepT -= dt * speed;
      if (this.stepT <= 0) { this.stepT = this.sprint ? 2.2 : 1.9; this.dip = this.sprint ? 1 : 0.6; sfxPlay.step(this.crouch, g.mission.snow); g.footprint && g.footprint(); if (this.sprint) g.noise(this.pos.x, this.pos.z, 6, 0); }
    }
    // aim
    this.aiming = inp.aim && this.reloadT <= 0;
    this.aimK += ((this.aiming ? 1 : 0) - this.aimK) * Math.min(1, dt * 12);
    this.kick = Math.max(0, this.kick - dt * 9);
    // camera: bob, a small dip on each footfall, lean into strafes and slides
    this.dip = Math.max(0, this.dip - dt * 7);
    this.roll += ((-sx * 0.022 - (this.slideMove > 0 ? 0.05 : 0)) - this.roll) * Math.min(1, dt * 6);
    this.sprintK += ((this.sprint ? 1 : 0) - this.sprintK) * Math.min(1, dt * 5);
    const slideDrop = this.slideMove > 0 ? 0.35 * Math.min(1, this.slideMove * 4) : 0;
    cam.position.set(this.pos.x, this.pos.y + this.height - 0.08 - slideDrop + Math.sin(this.bob * 2) * 0.028 * (this.moving ? 1 : 0) - this.dip * 0.018, this.pos.z);
    cam.rotation.order = 'YXZ'; cam.rotation.set(this.pitch + this.kick * 0.02 - this.dip * 0.004, this.yaw, Math.sin(this.bob) * 0.006 * (this.moving ? 1 : 0) + this.roll);
    // gun lags a little behind the look direction, slide and magazine move
    this.swayX += (Math.max(-0.05, Math.min(0.05, inp.lookX * 1.6)) - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (Math.max(-0.05, Math.min(0.05, inp.lookY * 1.6)) - this.swayY) * Math.min(1, dt * 10);
    this.slideT = Math.max(0, this.slideT - dt * 16);
    const mu = this.model.userData;
    if (mu.slide) mu.slide.position.z = -(this.cur === 'whisper' ? 0.032 : 0.05) * Math.min(1, this.slideT * 1.6) - (this.ws.mag === 0 && this.cur === 'whisper' && this.reloadT <= 0 ? 0.03 : 0);
    if (mu.mag) {
      const pr = this.reloadT > 0 ? 1 - this.reloadT / this.w.reload : 0;
      const off = pr <= 0 ? 0 : pr < 0.3 ? pr / 0.3 : pr < 0.45 ? 1 : pr < 0.75 ? 1 - (pr - 0.45) / 0.3 : 0;
      mu.mag.position.y = mu.magY - off * 0.22; mu.mag.visible = !(pr > 0.3 && pr < 0.45);
      if (this.cur === 'whisper' && pr > 0.8) mu.slide.position.z = -0.032 * Math.sin((pr - 0.8) / 0.2 * Math.PI);
    }
    // viewmodel pose
    const a = this.aimK, rl = this.reloadT > 0 ? Math.sin(Math.min(1, (this.w.reload - this.reloadT) / this.w.reload) * Math.PI) : 0;
    const sw = this.swapT > 0 ? this.swapT / 0.35 : 0;
    const bx = Math.sin(this.bob) * 0.012 * (1 - a), by = Math.abs(Math.cos(this.bob)) * 0.01 * (1 - a);
    const pist = this.cur === 'whisper';
    const hx = (pist ? 0.14 : 0.14) * (1 - a), hy = (pist ? -0.15 : -0.16) * (1 - a) + (pist ? -0.0585 : -0.0955) * a; // aimed: the sights sit exactly on screen centre
    this.gunHolder.position.set(hx + bx + this.swayX * 0.6, hy + by - this.swayY * 0.5 - rl * 0.12 - sw * 0.2 - (this.sprint ? 0.05 : 0), -0.42 + this.kick * 0.05 + a * 0.04);
    this.gunHolder.rotation.set(this.kick * 0.18 + rl * 0.7 - (this.sprint ? 0.4 : 0) - 0.04 * (1 - a), (this.sprint ? 0.5 : 0) - 0.07 * (1 - a) + this.swayX * 0.8, rl * 0.5 - this.swayX * 0.6);
  }
}
