import * as THREE from 'three';
import { sfxPlay, callout } from './audio.js';
import { buildHuman, armIK } from './body.js';

let flashTex = null;
// a few shared breath puffs, reused round-robin, each a soft white sprite that grows, rises and fades
const _bp = []; let _bpI = 0, _bpTex = null; const _bv = new THREE.Vector3();
function breathPuff(scene, head, yaw) {
  if (!_bpTex) { const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32); _bpTex = new THREE.CanvasTexture(c); }
  if (_bp.length < 16) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: _bpTex, color: 0xf2f6fa, transparent: true, opacity: 0, depthWrite: false })); sp.userData.t = 9; _bp.push(sp); }
  const sp = _bp[_bpI++ % _bp.length]; if (sp.parent !== scene) scene.add(sp);
  head.getWorldPosition(_bv); sp.position.set(_bv.x + Math.sin(yaw) * 0.16, _bv.y - 0.06, _bv.z + Math.cos(yaw) * 0.16);
  sp.userData.t = 0; sp.userData.vx = Math.sin(yaw) * 0.18; sp.userData.vz = Math.cos(yaw) * 0.18;
  if (!_bp.ticking) { _bp.ticking = true; let last = performance.now();
    const tick = () => { const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; let live = false;
      for (const q of _bp) { const u = q.userData; if (u.t > 1.6) { q.visible = false; continue; } live = true; q.visible = true; u.t += dt;
        const k = u.t / 1.6; q.position.x += u.vx * dt; q.position.z += u.vz * dt; q.position.y += 0.12 * dt; q.scale.setScalar(0.08 + k * 0.32); q.material.opacity = 0.42 * Math.sin(Math.min(1, k) * Math.PI) * (1 - k * 0.4); }
      if (live) requestAnimationFrame(tick); else _bp.ticking = false; };
    requestAnimationFrame(tick); }
}
export function flashTexture() {
  if (flashTex) return flashTex;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(0.3, 'rgba(255,190,80,.9)'); gr.addColorStop(1, 'rgba(255,120,0,0)');
  g.fillStyle = gr; g.beginPath();
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, r = i % 2 ? 14 : 32; g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r); }
  g.fill();
  flashTex = new THREE.CanvasTexture(c); flashTex.colorSpace = THREE.SRGBColorSpace; return flashTex;
}
const markTex = {};
function markTexture(ch, col) {
  if (markTex[ch]) return markTex[ch];
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  g.font = '700 54px Oswald, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(ch, 32, 34); g.fillStyle = col; g.fillText(ch, 32, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; markTex[ch] = t; return t;
}
export function buildFigure(styleName, seed = 0) {
  const f = buildHuman(styleName, seed, flashTexture());
  const mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTexture('?', '#ffd25a'), depthTest: false, transparent: true }));
  mark.scale.set(0.32, 0.32, 0.32); mark.position.y = 2.15; mark.visible = false; mark.renderOrder = 10; f.root.add(mark);
  f.mark = mark;
  return f;
}
// gun poses in torso space: lowered and ready, or shouldered and aiming
const POSE = {
  ready: { p: new THREE.Vector3(0.02, 0.2, 0.24), r: new THREE.Euler(0.65, 0.45, 0.25, 'YXZ') },
  aim: { p: new THREE.Vector3(0.115, 0.445, 0.2), r: new THREE.Euler(-0.02, 0.0, 0.0, 'YXZ') }
};
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _t = new THREE.Vector3();
const POLE_R = new THREE.Vector3(1, -1.1, -0.35), POLE_L = new THREE.Vector3(-1, -1.3, 0.1);

// ---------------------------------------------------------------- AI
const tmpV = new THREE.Vector3();
let guardId = 0;
// sweep fix: the weapon light's beam was a flat see-through cone with a hard open end. Seen head-on it showed as a big
// pale disc, and a beam passing close to the camera showed as a flat slab. This beam is brightest along its middle and
// at the lens, fades to nothing before its far end and at its edges, and thins away near the camera.
let _gunBeam = null;
function gunBeamMat() {
  if (_gunBeam) return _gunBeam;
  _gunBeam = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(0xfff1cc) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vN; varying float vH; varying vec3 vV;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vH = uv.y;
        vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uCol; varying vec3 vN; varying float vH; varying vec3 vV;
      void main() {
        float d = length(vV);
        float side = pow(abs(dot(normalize(vN), vV / d)), 2.0); // seen through the middle, not along it or at its rim
        float along = pow(vH, 2.2) * smoothstep(0.0, 0.35, vH);  // bright at the lens, gone before the open end
        float near = smoothstep(1.5, 6.0, d);
        float a = side * along * near * 0.16;
        gl_FragColor = vec4(uCol * a, a);
      }`
  });
  return _gunBeam;
}

export class Guard {
  constructor(game, o) {
    this.game = game; this.id = guardId++;
    this.fig = buildFigure(o.style, this.id * 7 + (o.seed || 0));
    this.root = this.fig.root;
    this.pos = new THREE.Vector3(o.x, o.y || 0, o.z);
    this.root.position.copy(this.pos);
    this.yaw = o.yaw || 0; this.root.rotation.y = this.yaw;
    this.patrol = (o.patrol || []).map(p => new THREE.Vector2(p[0], p[1]));
    this.pi = 0; this.wait = Math.random() * 2;
    this.static = !!o.static; this.officer = !!o.officer;
    this.hp = o.officer ? 130 : 100;
    this.state = 'patrol'; this.aware = 0; this.alertT = 0;
    this.last = new THREE.Vector3(); this.searchT = 0;
    this.fireT = 1 + Math.random(); this.burst = 0;
    this.phase = Math.random() * 6; this.speed = 0;
    this.dead = false; this.deadT = 0; this.fall = null;
    this.flinch = 0; this.flinchPart = ''; this.limp = 0; this.armHit = 0;
    this.stuck = 0; this.side = Math.random() < 0.5 ? 1 : -1;
    this.runner = !!o.runner; this.panel = null; this.panelT = 0;
    this.seenBodies = new Set(); this.markT = 0;
    this.lookT = 0; this.lookYaw = this.yaw;
    this.fig.hit.forEach(h => { h.userData.guard = this; });
    if (game.mission && game.mission.night) {
      // a weapon light with a visible beam in the rain
      const beamG = new THREE.ConeGeometry(1.1, 7, 20, 1, true); beamG.translate(0, -3.5, 0); beamG.rotateX(-Math.PI / 2);
      const beam = new THREE.Mesh(beamG, gunBeamMat());
      beam.position.set(0.035, -0.02, 0.32); this.fig.gun.add(beam); this.beam = beam;
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.018, 14), new THREE.MeshBasicMaterial({ color: 0xfff6dd })); lens.position.set(0.035, -0.02, 0.322); this.fig.gun.add(lens);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.09, 12), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4, metalness: 0.5 })); body.rotation.x = Math.PI / 2; body.position.set(0.035, -0.02, 0.27); this.fig.gun.add(body);
    }
    this.stepT = 0;
  }
  get eye() { return tmpV.set(this.pos.x, this.pos.y + 1.62, this.pos.z); }
  hear(x, z, loud) {
    if (this.dead) return;
    if ((this.state === 'alert' || this.state === 'cover') && loud === 0) return;
    this.last.set(x, 0, z);
    if (loud >= 2) { this.setAlert(false); this.searchT = 10; }
    else if (this.state !== 'alert') { this.state = 'investigate'; this.searchT = 7; this.aware = Math.max(this.aware, 0.5); this.showMark('?'); }
  }
  showMark(ch) {
    const m = this.fig.mark;
    m.material.map = markTexture(ch, ch === '!' ? '#ff4b4b' : '#ffd25a'); m.material.needsUpdate = true;
    m.visible = true; this.markT = ch === '!' ? 2.2 : 3;
  }
  setAlert(seen) {
    const g = this.game;
    if (this.state !== 'alert' && this.state !== 'cover') {
      sfxPlay.shout(this.pos.distanceTo(g.player.pos), g.panOf(this.pos), this.officer);
      callout(seen ? 'spot' : 'search', this.pos.distanceTo(g.player.pos), this.officer);
      this.showMark('!');
      this.fireT = [1.6, 1.0, 0.7][g.diff] + Math.random() * 0.6;
      // call nearby friends
      for (const o of g.guards) if (o !== this && !o.dead && o.pos.distanceTo(this.pos) < 16 && o.state !== 'alert') {
        o.last.copy(seen ? g.player.pos : this.last); setTimeout(() => { if (!o.dead) { o.setAlert(false); o.searchT = 10; } }, 500 + Math.random() * 700);
      }
      // maybe run for the alarm
      if (!g.alarm.on && !g.mods.noAlarm) {
        const p = g.nearestPanel(this.pos);
        if (p && (this.runner || Math.random() < 0.35 + g.diff * 0.15) && p.pos.distanceTo(this.pos) < 32 && !g.guards.some(o => o.state === 'alarmRun' && !o.dead)) {
          this.state = 'alarmRun'; this.panel = p; this.panelT = 0; return;
        }
      }
    }
    if (this.state !== 'alarmRun' && this.state !== 'cover') { this.state = 'alert'; if (Math.random() < 0.4) this.wantCover = true; }
    this.aware = 1; this.alertT = 0;
  }
  damage(dmg, part, dir, attacker) {
    if (this.dead) return false;
    const mult = { head: 4, torso: 1, arm: 0.6, leg: 0.7 }[part] || 1;
    this.hp -= dmg * mult;
    this.flinch = 0.35; this.flinchPart = part; this.flinchDir = dir.clone();
    if (part === 'leg') this.limp = 1.4;
    if (!this.static) this.wantCover = true;
    if (part === 'arm') this.armHit = 0.9, this.fireT += 0.6;
    if (this.hp <= 0) { this.die(part, dir); return true; }
    sfxPlay.grunt(this.pos.distanceTo(this.game.player.pos));
    if (this.state !== 'alert' && this.state !== 'alarmRun' && this.state !== 'cover') { this.last.copy(this.game.player.pos); this.setAlert(true); }
    return false;
  }
  die(part, dir) {
    this.dead = true; this.state = 'dead'; this.fig.mark.visible = false; this.fig.flash.visible = false;
    const local = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.yaw);
    // fall away from the shot: backward if shot from the front
    this.fall = { t: 0, ax: local.z > 0 ? 1 : -1, tw: (Math.random() - 0.5) * 0.6, part, sideways: Math.abs(local.x) > Math.abs(local.z) ? Math.sign(local.x) : 0 };
    // sweep fix: a guard fell straight through sandbags and walls behind them. If the way they would fall is blocked
    // and the other way is clear, they fall the other way.
    { const w = this.game.world, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), p = this.pos, L = 1.7;
      if (w && w.los) { const sx = Math.cos(this.yaw), sz = -Math.sin(this.yaw);
        // three rays across the body's width, at knee height, as long as a fallen guard
        const ray = (dx, dz, len) => [-0.3, 0, 0.3].every(o => w.los(p.x + dz * o, 0.4, p.z - dx * o, p.x + dz * o + dx * len, 0.4, p.z - dx * o + dz * len));
        const clear = s => ray(fx * s, fz * s, 1.9);
        if (!clear(this.fall.ax) && clear(-this.fall.ax)) this.fall.ax = -this.fall.ax;
        if (this.fall.sideways && (!ray(sx, sz, 0.9) || !ray(-sx, -sz, 0.9))) this.fall.sideways = 0; } }
    sfxPlay.grunt(this.pos.distanceTo(this.game.player.pos));
    setTimeout(() => sfxPlay.thud(this.pos.distanceTo(this.game.player.pos)), 550);
    // the rifle slips out of their hands and clatters to the ground
    const gun = this.fig.gun; this.fig.flash.visible = false; if (this.beam) this.beam.visible = false;
    if (this.game.scene) {
      this.game.scene.attach(gun);
      const side = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar((Math.random() - 0.5) * 1.6);
      this.gunDrop = { v: dir.clone().setY(0).multiplyScalar(1.2).add(side).setY(1.2), w: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 8), rest: false };
    }
    this.game.onGuardDown(this, part);
  }
  faceTo(x, z, dt, rate = 6) {
    const want = Math.atan2(x - this.pos.x, z - this.pos.z);
    let d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += Math.max(-rate * dt, Math.min(rate * dt, d));
    return Math.abs(d);
  }
  moveTo(x, z, spd, dt) {
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.15) { this.speed = 0; return true; }
    let vx = dx / d, vz = dz / d;
    if (this.stuck > 0.4) { const s = this.side; const nx = vx * 0.3 - vz * s, nz = vz * 0.3 + vx * s; vx = nx; vz = nz; }
    const step = Math.min(d, spd * dt);
    const ox = this.pos.x, oz = this.pos.z;
    this.pos.x += vx * step; this.pos.z += vz * step;
    this.game.world.collide(this.pos, 0.32);
    for (const o of this.game.guards) if (o !== this && !o.dead) { const ex = this.pos.x - o.pos.x, ez = this.pos.z - o.pos.z, e = Math.hypot(ex, ez); if (e < 0.6 && e > 0.001) { this.pos.x += ex / e * (0.6 - e) * 0.5; this.pos.z += ez / e * (0.6 - e) * 0.5; } }
    const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz);
    if (moved < step * 0.35) { this.stuck += dt; if (this.stuck > 1.6) { this.stuck = 0; this.side *= -1; } } else this.stuck = Math.max(0, this.stuck - dt * 0.5);
    this.faceTo(this.pos.x + vx, this.pos.z + vz, dt, 7);
    this.speed = moved / Math.max(dt, 1e-4);
    return d < 0.6;
  }
  canSeePlayer(range, fov) {
    const g = this.game, p = g.player;
    const e = this.eye.clone();
    const tx = p.pos.x, tz = p.pos.z, ty = p.pos.y + p.height * 0.85;
    const dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz);
    if (d > range) return 0;
    if (fov < Math.PI) {
      let a = Math.atan2(dx, dz) - (this.yaw + this.headTurn()); a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (a > fov && d > 2.2) return 0;
    }
    if (!g.world.los(e.x, e.y, e.z, tx, ty, tz)) {
      // try chest height too (player peeking over cover)
      if (!g.world.los(e.x, e.y, e.z, tx, p.pos.y + p.height * 0.5, tz)) return 0;
    }
    return d;
  }
  headTurn() { return this.state === 'patrol' && this.wait > 0 ? Math.sin(this.lookT * 1.3) * 0.7 : 0; }
  update(dt) {
    const g = this.game, f = this.fig;
    if (this.markT > 0) { this.markT -= dt; if (this.markT <= 0) f.mark.visible = false; }
    if (this.dead) { this.animDeath(dt); return; }
    this.lookT += dt;
    const p = g.player;
    const diff = g.diff;
    const night = g.mission.night;
    const range = (night ? 19 : 28) * (1 + diff * 0.08) * (g.alarm.on ? 1.2 : 1);
    const fov = this.state === 'alert' || this.state === 'cover' ? Math.PI : 0.95;
    // ---- perception
    const d = p.alive && !(g.graceT > 0) ? this.canSeePlayer(range, fov) : 0;
    if (d) {
      let vis = p.crouch ? 0.5 : 1;
      if (p.moving) vis *= p.sprint ? 1.35 : 1; else vis *= 0.75;
      if (night) vis *= g.world.lightAt(p.pos) ? 1.2 : 0.65;
      const rate = (0.8 + (1 - d / range) * 4) * vis * [0.6, 1, 1.3][diff];
      if (this.state === 'alert' || this.state === 'alarmRun' || this.state === 'cover') { this.aware = 1; }
      else { this.aware += dt * rate; if (this.aware > 0.35 && this.state === 'patrol') { this.state = 'investigate'; this.showMark('?'); callout('search', this.pos.distanceTo(p.pos), this.officer); this.searchT = 6; } this.last.copy(p.pos); }
      this.last.copy(p.pos); this.seeT = 0.5;
      if (this.aware >= 1 && this.state !== 'alert' && this.state !== 'alarmRun' && this.state !== 'cover') { this.setAlert(true); g.onSpotted(this); }
    } else {
      this.seeT = (this.seeT || 0) - dt;
      if (this.state === 'patrol' || this.state === 'investigate') this.aware = Math.max(0, this.aware - dt * 0.12);
      // dead friends in view
      if (this.state !== 'alert' && ((this.lookT * 10) | 0) % 5 === this.id % 5) {
        for (const o of g.guards) if (o.dead && !this.seenBodies.has(o) && o.pos.distanceTo(this.pos) < 16) {
          const e = this.eye;
          if (g.world.los(e.x, e.y, e.z, o.pos.x, 0.3, o.pos.z)) {
            let a = Math.atan2(o.pos.x - this.pos.x, o.pos.z - this.pos.z) - this.yaw; a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
            if (a < 1.1) { callout('body', this.pos.distanceTo(g.player.pos), this.officer); this.seenBodies.add(o); this.last.copy(o.pos); this.setAlert(false); this.searchT = 12; break; }
          }
        }
      }
    }
    // close and noisy: they hear you behind them
    if (p.alive && p.moving && !p.crouch && this.state === 'patrol' && !(g.graceT > 0)) {
      const dd = this.pos.distanceTo(p.pos);
      if (dd < (p.sprint ? 5 : 2.2)) this.hear(p.pos.x, p.pos.z, 1);
    }
    const seesNow = this.seeT > 0 && d;
    // ---- behaviour
    let walk = 0;
    const limpF = this.limp > 0 ? 0.45 : 1;
    this.limp = Math.max(0, this.limp - dt); this.armHit = Math.max(0, this.armHit - dt);
    if (this.state === 'patrol') {
      if (this.static || this.patrol.length < 2) {
        this.wait += dt; this.yaw += Math.sin(this.lookT * 0.4) * dt * 0.3;
      } else if (this.wait > 0) { this.wait -= dt; }
      else {
        const t = this.patrol[this.pi];
        if (this.moveTo(t.x, t.y, 1.45 * limpF, dt)) { this.pi = (this.pi + 1) % this.patrol.length; this.wait = 1 + Math.random() * 2.5; }
        walk = 1;
      }
    } else if (this.state === 'investigate') {
      this.searchT -= dt;
      if (!this.static && this.pos.distanceTo(this.last) > 1.2) { this.moveTo(this.last.x, this.last.z, 1.9 * limpF, dt); walk = 1; }
      else this.yaw += dt * 1.2;
      if (this.searchT <= 0) { if (this.aware > 0.55) callout('lost', this.pos.distanceTo(g.player.pos), this.officer); this.state = 'patrol'; this.aware = 0.2; }
    } else if (this.state === 'alarmRun') {
      const pn = this.panel;
      if (!pn || pn.broken || g.alarm.on || pn.disabledT > 0) { this.state = 'alert'; }
      else if (this.moveTo(pn.pos.x + pn.n.x * 0.7, pn.pos.z + pn.n.z * 0.7, 4.2 * limpF, dt)) {
        this.faceTo(pn.pos.x, pn.pos.z, dt); this.panelT += dt; this.speed = 0;
        if (this.panelT > 1.1) { g.triggerAlarm('A guard hit the alarm'); this.state = 'alert'; }
      } else walk = 2;
    } else if (this.state === 'cover') {
      // run to cover, then duck down and pop up to shoot in turns
      const c = this.coverPt;
      const distP = this.pos.distanceTo(p.pos);
      if (!c || distP > 30 || (distP < 3.5)) { this.state = 'alert'; this.crouchK = 0; }
      else if (this.pos.distanceTo(c) > 0.5 && !this.inCover) { this.moveTo(c.x, c.z, 3.8 * limpF, dt); walk = 2; }
      else {
        this.inCover = true; this.faceTo(p.pos.x, p.pos.z, dt, 5); this.coverT -= dt;
        if (this.coverT <= 0) { this.peek = !this.peek; this.coverT = this.peek ? 1.6 + Math.random() * 1.4 : 1.4 + Math.random() * 1.6; if (this.peek && Math.random() < 0.3) this.side *= -1; }
        if (this.peek) { if (seesNow) { this.fireT -= dt; if (this.fireT <= 0 && this.armHit <= 0) this.shoot(); } }
        else this.fireT = Math.max(this.fireT, 0.35);
        if (--this.coverChecks <= 0) { this.coverChecks = 30; if (seesNow && !this.peek && distP < 9) { this.state = 'alert'; this.inCover = false; } }
      }
      this.searchT = 10;
    } else if (this.state === 'alert') {
      if (this.wantCover && !this.static && this.alertT > 0.3) { this.wantCover = false; const c = this.findCover(); if (c) { if (Math.random() < 0.5) callout('cover', this.pos.distanceTo(p.pos), this.officer); this.coverPt = c; this.state = 'cover'; this.inCover = false; this.peek = false; this.coverT = 1.5; this.coverChecks = 30; } }
      this.alertT += dt;
      if (seesNow) {
        this.faceTo(p.pos.x, p.pos.z, dt, 5);
        // strafe a little, keep distance
        if (!this.static) {
          const dist = this.pos.distanceTo(p.pos);
          const sx = Math.cos(this.yaw) * this.side, sz = -Math.sin(this.yaw) * this.side;
          let tx = this.pos.x + sx * 1.5, tz = this.pos.z + sz * 1.5;
          if (dist > 14) { tx += Math.sin(this.yaw) * 2; tz += Math.cos(this.yaw) * 2; }
          if (dist < 4) { tx -= Math.sin(this.yaw) * 2; tz -= Math.cos(this.yaw) * 2; }
          const oy = this.yaw; this.moveTo(tx, tz, 1.3 * limpF, dt); this.yaw = oy; this.faceTo(p.pos.x, p.pos.z, dt, 5);
          walk = 0.7; if (Math.random() < dt * 0.4) this.side *= -1;
        }
        this.fireT -= dt;
        if (this.fireT <= 0 && this.armHit <= 0) this.shoot();
        this.searchT = 10;
      } else {
        this.fireT = Math.max(this.fireT, 0.4);
        if (!this.static && this.pos.distanceTo(this.last) > 1.2) { this.moveTo(this.last.x, this.last.z, 3.4 * limpF, dt); walk = 2; }
        else { this.yaw += dt * 1.5; this.searchT -= dt; if (this.searchT <= 0 && !g.alarm.on) { this.state = 'investigate'; this.searchT = 6; this.aware = 0.6; } else if (this.searchT <= 0 && g.alarm.on) { this.last.copy(p.pos).add(new THREE.Vector3((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12)); this.searchT = 8; } }
      }
    }
    this.pos.y = this.static ? this.pos.y : 0;
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    this.crouchK = (this.crouchK || 0) + ((this.state === 'cover' && this.inCover && !this.peek ? 1 : 0) - (this.crouchK || 0)) * Math.min(1, dt * 7);
    this.animate(dt, walk, this.state === 'alert' || this.state === 'alarmRun' || this.state === 'cover');
    // footsteps
    if (this.speed > 0.5) { this.stepT -= dt * this.speed; if (this.stepT <= 0) { this.stepT = 1.3; const dd = this.pos.distanceTo(p.pos); if (dd < 14) sfxPlay.step(dd > 7, g.mission.snow); } }
  }
  findCover() {
    const g = this.game, P = g.player.pos; let best = null, bd = 1e9;
    const cand = [];
    for (const b of g.world.boxes) { if (!b.see || b.y1 < 0.8 || b.y1 > 6 || b.y0 > 0.1) continue; const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2; cand.push([cx, cz, Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2]); }
    for (const c of g.world.circles) { if (!c.see || c.y1 < 0.8 || c.r < 0.3) continue; cand.push([c.x, c.z, c.r]); }
    for (const [cx, cz, hr] of cand) {
      const dg = Math.hypot(cx - this.pos.x, cz - this.pos.z); if (dg > 13) continue;
      let dx = cx - P.x, dz = cz - P.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      const pt = new THREE.Vector3(cx + dx * (hr + 0.6), 0, cz + dz * (hr + 0.6));
      const test = pt.clone(); g.world.collide(test, 0.3); if (test.distanceTo(pt) > 0.3) continue;
      if (g.world.los(pt.x, 0.95, pt.z, P.x, 1.2, P.z)) continue; // must hide a crouched body
      const score = dg + Math.abs(dl - 12) * 0.3; if (score < bd) { bd = score; best = pt; }
    }
    return best;
  }
  shoot() {
    const g = this.game, p = g.player, f = this.fig;
    const dist = this.pos.distanceTo(p.pos);
    if (this.burst <= 0) this.burst = this.officer ? 2 : 3;
    this.burst--;
    this.fireT = this.burst > 0 ? 0.14 : [1.8, 1.25, 0.95][g.diff] + Math.random() * 0.9;
    f.flash.visible = true; f.flash.rotation.z = Math.random() * 3; setTimeout(() => { f.flash.visible = false; }, 50);
    sfxPlay.enemyShot(dist, g.panOf(this.pos));
    g.noise(this.pos.x, this.pos.z, 30, 1, this);
    let acc = [0.26, 0.42, 0.55][g.diff] * Math.max(0.15, 1 - dist / 40);
    if (p.moving) acc *= p.sprint ? 0.55 : 0.75;
    if (p.crouch) acc *= 0.8;
    if (this.limp > 0) acc *= 0.6;
    if (this.alertT < 1.5) acc *= 0.5;
    const muzzle = new THREE.Vector3(); f.flash.getWorldPosition(muzzle);
    const target = p.pos.clone(); target.y += p.height * 0.75;
    const hitIt = Math.random() < acc;
    if (!hitIt) { target.x += (Math.random() - 0.5) * 1.6; target.y += (Math.random() - 0.3) * 1.2; target.z += (Math.random() - 0.5) * 1.6; if (dist < 12) sfxPlay.ric(2); }
    g.tracer(muzzle, target, hitIt ? 0xffd27a : 0xffe7a8);
    if (hitIt) g.hurtPlayer([5, 8, 12][g.diff] + Math.random() * 3, this.pos);
  }
  animate(dt, walk, aim) {
    const f = this.fig;
    this.phase += dt * (walk ? (walk > 1.5 ? 10 : walk > 0.8 ? 6.5 : 5) : 0);
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const amp = walk ? (walk > 1.5 ? 0.75 : 0.45) : 0;
    f.lL.th.rotation.x = s * amp; f.lR.th.rotation.x = -s * amp;
    f.lL.kn.rotation.x = Math.max(0, -c) * amp * 1.3 + (this.limp > 0 ? 0.3 : 0);
    f.lR.kn.rotation.x = Math.max(0, c) * amp * 1.3;
    f.hips.position.y = 0.97 - Math.abs(s) * 0.03 * (walk ? 1 : 0) - (this.limp > 0 ? 0.05 : 0);
    f.hips.rotation.y = s * 0.08 * amp;
    f.torso.rotation.y = -s * 0.1 * amp;
    // shoulders roll with each step, the head steadies against it, and the body leans into turns
    const dyaw = Math.atan2(Math.sin(this.yaw - (this.prevYaw ?? this.yaw)), Math.cos(this.yaw - (this.prevYaw ?? this.yaw))) / Math.max(dt, 1e-3); this.prevYaw = this.yaw;
    this.turnLean = (this.turnLean || 0) + (Math.max(-0.12, Math.min(0.12, -dyaw * 0.03 * (walk ? 1 : 0.3))) - (this.turnLean || 0)) * Math.min(1, dt * 5);
    f.torso.rotation.z = c * 0.035 * amp + this.turnLean;
    f.head.rotation.z = -c * 0.025 * amp - this.turnLean * 0.6;
    f.hips.rotation.z = -c * 0.02 * amp;
    // arms hold the rifle: ready (low) or aiming (shouldered), hands placed by IK
    const k = aim ? 1 : 0;
    this.aimK = (this.aimK || 0) + (k - (this.aimK || 0)) * Math.min(1, dt * 6);
    const a = this.aimK;
    f.gun.position.lerpVectors(POSE.ready.p, POSE.aim.p, a);
    _q1.setFromEuler(POSE.ready.r); _q2.setFromEuler(POSE.aim.r); f.gun.quaternion.slerpQuaternions(_q1, _q2, a);
    f.gun.position.y += Math.sin(this.phase) * 0.008 * (walk ? 1 : 0);
    if (walk > 1.5 && a < 0.5) { f.gun.position.x += Math.sin(this.phase) * 0.018; f.gun.rotation.z += Math.sin(this.phase) * 0.06; f.gun.rotation.x -= 0.15; }
    f.torso.rotation.x = 0.05 * a + (walk > 1.5 ? 0.14 : 0);
    f.head.rotation.y = this.headTurn();
    f.head.rotation.x = -0.05 * a - (walk > 1.5 ? 0.1 : 0);
    if (this.crouchK > 0.01) { // crouched behind cover
      const ck = this.crouchK;
      f.hips.position.y -= 0.36 * ck; f.lL.th.rotation.x -= 1.25 * ck; f.lR.th.rotation.x -= 0.6 * ck;
      f.lL.kn.rotation.x += 1.9 * ck; f.lR.kn.rotation.x += 1.25 * ck; f.torso.rotation.x += 0.25 * ck;
    }
    // feet stay level with the ground
    f.lL.an.rotation.x = -(f.lL.th.rotation.x + f.lL.kn.rotation.x) * 0.9;
    f.lR.an.rotation.x = -(f.lR.th.rotation.x + f.lR.kn.rotation.x) * 0.9;
    // blinking every few seconds, and brows that pull down and in when they are alert
    if (f.lids && f.lids.length) {
      this.blinkT = (this.blinkT ?? 1 + Math.random() * 3) - dt;
      if (this.blinkT < -0.14) this.blinkT = 2 + Math.random() * 4;
      const close = this.blinkT < 0 ? Math.sin(-this.blinkT / 0.14 * Math.PI) : 0;
      for (const l of f.lids) l.rotation.x = -0.35 + close * 1.05;
      this.frown = (this.frown || 0) + ((aim ? 1 : 0) - (this.frown || 0)) * Math.min(1, dt * 4);
      for (const b of f.brows) { b.position.y = b.userData.y0 - this.frown * 0.004; b.rotation.z = Math.PI / 2 + b.userData.side * (0.12 - this.frown * 0.22); }
    }
    // in the snow each breath shows: a small soft puff from the face that drifts up and fades
    const gm = this.game; if (gm.mission && gm.mission.snow && gm.scene && this.root.visible) {
      this.breathT = (this.breathT ?? Math.random() * 3) - dt * (walk > 1.5 ? 1.8 : 1);
      if (this.breathT <= 0) { this.breathT = 2.6 + Math.random() * 1.2; breathPuff(gm.scene, f.head, this.yaw); }
    }
    // breathing, weight shifting from foot to foot and the odd glance about when standing
    f.torso.scale.y = 1 + Math.sin(this.lookT * 2.2) * 0.008;
    if (!walk) {
      const sway = Math.sin(this.lookT * 0.7 + this.id) * 0.5 + 0.5;
      f.hips.position.x = (sway - 0.5) * 0.03; f.hips.rotation.z = (sway - 0.5) * 0.05;
      f.lL.th.rotation.z = (sway - 0.5) * 0.06; f.lR.th.rotation.z = (sway - 0.5) * 0.06;
      f.lL.kn.rotation.x = Math.max(f.lL.kn.rotation.x, (1 - sway) * 0.12); f.lR.kn.rotation.x = Math.max(f.lR.kn.rotation.x, sway * 0.12);
      if (!aim) { f.head.rotation.y += Math.sin(this.lookT * 0.37 + this.id * 2) * 0.35 * Math.max(0, Math.sin(this.lookT * 0.21 + this.id)); f.head.rotation.x += Math.sin(this.lookT * 0.5) * 0.05; }
    } else { f.hips.position.x = 0; f.lL.th.rotation.z = 0; f.lR.th.rotation.z = 0; }
    // hit reactions
    if (this.flinch > 0) {
      this.flinch -= dt; const q = Math.sin(this.flinch / 0.35 * Math.PI);
      if (this.flinchPart === 'torso') f.torso.rotation.x -= q * 0.35;
      else if (this.flinchPart === 'arm') { f.gun.position.x += q * 0.08; f.gun.position.y -= q * 0.12; f.gun.rotateZ(q * 0.6); }
      else if (this.flinchPart === 'leg') { f.lR.kn.rotation.x += q * 0.9; f.hips.position.y -= q * 0.15; f.torso.rotation.x += q * 0.3; }
      else f.head.rotation.x -= q * 0.5;
    }
    f.gun.updateMatrix();
    armIK(f.aR, _t.copy(f.gun.userData.rGrip).applyMatrix4(f.gun.matrix), POLE_R);
    armIK(f.aL, _t.copy(f.gun.userData.lGrip).applyMatrix4(f.gun.matrix), POLE_L);
    f.aR.wr.rotation.set(0.3, 0, -0.4); f.aL.wr.rotation.set(0.2, 0, 0.6);
  }
  animDeath(dt) {
    const fl = this.fall, f = this.fig; if (!fl) return;
    const gd = this.gunDrop;
    if (gd && !gd.rest) {
      gd.v.y -= 9.8 * dt; f.gun.position.addScaledVector(gd.v, dt);
      f.gun.rotation.x += gd.w.x * dt; f.gun.rotation.y += gd.w.y * dt; f.gun.rotation.z += gd.w.z * dt;
      if (f.gun.position.y < 0.05) {
        f.gun.position.y = 0.05;
        if (Math.abs(gd.v.y) < 1.5) { gd.rest = true; f.gun.rotation.set(0, f.gun.rotation.y, Math.PI / 2); sfxPlay.click(); }
        else { gd.v.y *= -0.3; gd.v.x *= 0.4; gd.v.z *= 0.4; gd.w.multiplyScalar(0.4); }
      }
    }
    if (fl.t > 0.75 && !this.pool && this.game.scene) {
      const c = new THREE.Vector3(); f.torso.getWorldPosition(c);
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.5, 28), new THREE.MeshStandardMaterial({ color: 0x3a0806, roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      const pa = m.geometry.attributes.position; for (let i = 1; i < pa.count; i++) { const k = 0.7 + Math.random() * 0.45; pa.setX(i, pa.getX(i) * k); pa.setY(i, pa.getY(i) * k); }
      m.rotation.set(-Math.PI / 2, 0, Math.random() * 6); m.position.set(c.x, 0.012, c.z); m.scale.setScalar(0.05); this.game.scene.add(m); this.pool = m;
    }
    if (this.pool && this.pool.scale.x < 1) this.pool.scale.setScalar(Math.min(1, this.pool.scale.x + dt * 0.25));
    if (fl.t > 1.6) { if (!this.pool || this.pool.scale.x >= 1) return; fl.t += dt; return; }
    fl.t += dt;
    const t = fl.t;
    const crumple = Math.min(1, t / 0.28);
    const drop = Math.min(1, Math.max(0, (t - 0.12) / 0.55));
    const e = drop * drop * (3 - 2 * drop);
    // knees go, arms loosen, gun swings
    f.lL.kn.rotation.x = crumple * 0.9; f.lR.kn.rotation.x = crumple * 0.6;
    f.lL.th.rotation.x = -crumple * 0.3 * fl.ax; f.lR.th.rotation.x = crumple * 0.2;
    f.aR.sh.rotation.x = -0.4 - crumple * 0.8 * fl.ax; f.aR.sh.rotation.z = -0.4 * crumple;
    f.aL.sh.rotation.x = -0.3 + crumple * 0.5; f.aL.sh.rotation.z = 0.6 * crumple;
    f.aL.el.rotation.x = -0.4; f.aR.el.rotation.x = -0.3;
    f.gun.rotation.z = crumple * 1.2; f.gun.position.y = 0.1;
    if (fl.part === 'head') f.head.rotation.x = -0.6 * fl.ax * crumple;
    f.body.rotation.x = -fl.ax * e * Math.PI / 2 * 0.97;
    f.body.rotation.z = fl.sideways * e * 0.4 + fl.tw * e;
    const bounce = drop >= 1 ? Math.max(0, Math.sin((t - 0.67) * 14) * Math.exp(-(t - 0.67) * 8) * 0.05) : 0;
    f.body.position.y = e * 0.16 - crumple * 0.08 * (1 - e) + bounce;
    f.hips.position.y = 0.97 - crumple * 0.18;
    this.root.position.copy(this.pos);
  }
}
