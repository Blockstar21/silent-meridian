import * as THREE from 'three';
import { noisy } from './noise.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sfxPlay } from './audio.js';
import { flashTexture } from './guard.js';
import { tex } from './tex.js';

export const WEAPONS = {
  whisper: { name: 'Whisper 9 (silenced)', mag: 14, dmg: 34, rate: 0.26, auto: false, noise: 7, loud: 0, spread: 0.012, reload: 1.3, startRes: 42 },
  kestrel: { name: 'Kestrel SMG', mag: 30, dmg: 22, rate: 0.085, auto: true, noise: 42, loud: 2, spread: 0.035, reload: 1.7, startRes: 0 }
};

function M(c, o = {}) { return noisy(new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.5 }, o)), { space: 'obj', scale: 45, amt: 0.035, rough: 0.05, normal: 0.06 }); }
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
    if (i === 3) { g.userData.index = f; g.userData.indexX = f.rotation.x; g.userData.indexTip = b; g.userData.indexTipX = b.rotation.x; }
  }
  const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.03, 4, 8), mat); th.position.set(0.045, 0.01, 0.02); th.rotation.set(Math.PI / 2, 0, -0.7); g.add(th);
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.045, 0.05, 14), mat); wrist.rotation.x = Math.PI / 2; wrist.position.z = -0.05; g.add(wrist);
  const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.046, 0.15, 18), sleeveMat); sleeve.rotation.x = Math.PI / 2; sleeve.position.z = -0.145; g.add(sleeve);
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.009, 8, 18), sleeveMat); cuff.position.z = -0.075; g.add(cuff);
  { // a small zipped pocket on top of the sleeve: a raised panel, a zip line along its top edge and a pull tab
    const pm = sleeveMat.clone(); pm.color = pm.color.clone().multiplyScalar(0.85);
    const pan = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.04, 4, 10), pm); pan.rotation.x = Math.PI / 2; pan.scale.set(1.25, 1, 0.3); pan.position.set(0, 0.044, -0.15); g.add(pan);
    const zip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0013, 0.048, 2, 4), new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.5 })); zip.rotation.x = Math.PI / 2; zip.position.set(0.012, 0.0485, -0.15); g.add(zip);
    const pull = new THREE.Mesh(new THREE.CapsuleGeometry(0.0022, 0.008, 2, 6), new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.8, roughness: 0.3 })); pull.position.set(0.016, 0.047, -0.126); g.add(pull); }
  // knuckle ridge across the back of the glove
  const kn = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.05, 3, 8), mat); kn.rotation.z = Math.PI / 2; kn.position.set(0, 0.022, 0.035); g.add(kn);
  // a wrist strap that closes the glove, with a pull tab, and a padded panel on the back of each finger
  { const strapM = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.75 });
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.039, 0.0065, 6, 22), strapM); strap.position.z = -0.032; strap.scale.set(1.02, 1, 1.8); g.add(strap);
    const tab = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.016, 3, 8), strapM); tab.rotation.set(Math.PI / 2, 0, 0.25); tab.scale.set(1.4, 1, 0.5); tab.position.set(-0.026, 0.03, -0.032); g.add(tab);
    for (let i = 0; i < 4; i++) { const pad = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.012, 3, 8), strapM); pad.rotation.x = Math.PI / 2; pad.scale.set(1.1, 1, 0.55); pad.position.set(-0.03 + i * 0.02, 0.009, 0.06); g.add(pad); } }
  // stitched seams running back from the knuckles to the strap, and a grippy pad on the thumb tip
  { const stM = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.85 });
    for (const x of [-0.02, 0.0, 0.02]) { const sm = new THREE.Mesh(new THREE.CapsuleGeometry(0.0012, 0.05, 2, 4), stM); sm.rotation.x = Math.PI / 2 - 0.12; sm.position.set(x, 0.0255, 0.0); g.add(sm); }
    const tp = new THREE.Mesh(new THREE.SphereGeometry(0.0095, 10, 8), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95 })); tp.scale.set(1, 0.7, 1.2); tp.position.set(0.058, 0.012, 0.034); g.add(tp); }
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
// side profile in (z, y), pushed out sideways with soft bevelled edges, so no part reads as a box
function prof(pts, depth, bevel, curves) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) { const p = pts[i]; if (p.length === 4) s.quadraticCurveTo(p[0], p[1], p[2], p[3]); else s.lineTo(p[0], p[1]); }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: curves || 10 });
  geo.rotateY(-Math.PI / 2); geo.translate(depth / 2 - bevel, 0, 0); geo.computeVertexNormals(); return geo;
}
function buildPistol(gold) {
  const wear = WEAR, stip = STIP;
  const g = new THREE.Group();
  const slideM = gold ? M('#d9a93a', { metalness: 0.95, roughness: 0.22, roughnessMap: wear }) : M('#2c3036', { metalness: 0.78, roughness: 0.4, roughnessMap: wear, bumpMap: wear, bumpScale: 0.0004 });
  const frameM = M('#1b1d20', { roughness: 0.55 });
  const gripM = M('#1a1c1f', { roughness: 0.85, bumpMap: stip, bumpScale: 0.0012 });
  const slide = new THREE.Group(); g.add(slide); // moves back on every shot
  const sl = new THREE.Mesh(prof([[-0.095, 0.018], [0.093, 0.018], [0.096, 0.024], [0.096, 0.044], [0.086, 0.053], [-0.084, 0.053], [-0.097, 0.044, -0.095, 0.03], [-0.095, 0.018]], 0.034, 0.0065, 10), slideM); slide.add(sl);
  const crown = new THREE.Mesh(new THREE.TorusGeometry(0.006, 0.0018, 6, 14), M('#0b0c0e')); crown.position.set(0, 0.036, 0.097); slide.add(crown);
  for (let i = 0; i < 6; i++) { const sr = new THREE.Mesh(new THREE.CapsuleGeometry(0.0015, 0.02, 2, 4), frameM); sr.position.set(0.0175, 0.036, -0.075 + i * 0.007); slide.add(sr); const sr2 = sr.clone(); sr2.position.x = -0.0175; slide.add(sr2); }
  { for (let i = 0; i < 4; i++) { const fs = new THREE.Mesh(new THREE.CapsuleGeometry(0.0013, 0.016, 2, 4), frameM); fs.position.set(0.0175, 0.038, 0.058 + i * 0.0065); slide.add(fs); const fs2 = fs.clone(); fs2.position.x = -0.0175; slide.add(fs2); } } // front cocking serrations ahead of the ejection port
  const port = new THREE.Mesh(rb(0.002, 0.012, 0.03, 0.001), M('#0b0c0e')); port.position.set(0.0172, 0.044, 0.02); slide.add(port);
  const sight = new THREE.Mesh(rb(0.008, 0.01, 0.008, 0.003), M('#e8b04a', { emissive: '#e8b04a', emissiveIntensity: 0.6 })); sight.position.set(0, 0.058, 0.08); slide.add(sight);
  const rs = new THREE.Mesh(rb(0.026, 0.01, 0.01, 0.003), frameM); rs.position.set(0, 0.057, -0.085); slide.add(rs);
  for (const sx of [-1, 1]) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 6), M('#e8e8e8', { emissive: '#9fffd8', emissiveIntensity: 1.4 })); d.position.set(sx * 0.008, 0.0625, -0.0905); slide.add(d); }
  const frame = new THREE.Mesh(prof([[-0.07, -0.006], [0.02, -0.006], [0.03, -0.012], [0.09, -0.008], [0.092, 0.019], [-0.072, 0.019], [-0.07, -0.006]], 0.031, 0.006, 8), frameM); g.add(frame);
  for (let i = 0; i < 3; i++) { const rr = new THREE.Mesh(new THREE.CapsuleGeometry(0.0018, 0.022, 2, 6), M('#0f1012')); rr.rotation.z = Math.PI / 2; rr.position.set(0, -0.012, 0.045 + i * 0.013); g.add(rr); } // accessory rail slots under the dust cover
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.033, 10), M('#555a60', { metalness: 0.8, roughness: 0.3 })); pin.rotation.z = Math.PI / 2; pin.position.set(0, 0.008, 0.012); g.add(pin);
  const grip = new THREE.Mesh(prof([[-0.032, 0.0], [-0.09, 0.0], [-0.104, 0.012, -0.096, 0.004], [-0.088, -0.006], [-0.098, -0.06, -0.106, -0.1], [-0.07, -0.106], [-0.06, -0.06, -0.034, -0.012], [-0.032, 0.0]], 0.031, 0.007, 10), gripM); g.add(grip); // beavertail at the back, curved backstrap, slight swell in the front
  for (let i = 0; i < 5; i++) { const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.0016, 0.022, 2, 4), M('#2a2d31')); t.rotation.z = Math.PI / 2; t.position.set(0, -0.022 - i * 0.016, -0.042 - i * 0.005); g.add(t); }
  const mag = new THREE.Mesh(new THREE.CapsuleGeometry(0.0075, 0.03, 4, 10), M('#3a3e44', { metalness: 0.5, roughness: 0.4 })); mag.rotation.set(Math.PI / 2 - 0.2, 0, 0); mag.scale.set(2, 1, 1); mag.position.set(0, -0.108, -0.088); g.add(mag);
  { // the magazine's base plate with a small finger lip, and a flared mag well round the bottom of the grip
    const bp = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.022, 4, 10), M('#24272b', { roughness: 0.6 })); bp.rotation.z = Math.PI / 2; bp.scale.set(1, 0.55, 1.15); bp.position.y = -0.024; mag.add(bp);
    const lip = new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), M('#24272b', { roughness: 0.6 })); lip.scale.set(1.4, 0.8, 1); lip.position.set(0, -0.026, 0.009); mag.add(lip);
    const well = new THREE.Mesh(new THREE.TorusGeometry(0.0175, 0.0035, 6, 20), M('#1b1d20', { roughness: 0.55 })); well.rotation.set(Math.PI / 2 - 0.2, 0, 0); well.scale.set(1, 1.45, 1); well.position.set(0, -0.1, -0.088); g.add(well); }
  { // a lanyard loop at the back of the grip's base, with a short length of braided cord hanging from it
    const lm = M('#2a2d31', { metalness: 0.7, roughness: 0.35 });
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.0055, 0.0014, 5, 14), lm); loop.position.set(0, -0.108, -0.104); loop.rotation.y = Math.PI / 2; g.add(loop);
    const pts = []; for (let k = 0; k <= 12; k++) { const t = k / 12; pts.push(new THREE.Vector3(Math.sin(t * 2.2) * 0.006, -0.112 - t * 0.05, -0.104 - t * 0.012 + Math.sin(t * 3) * 0.004)); }
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0018, 5, false), M('#3a2f26', { roughness: 0.9 }))); }
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 6, 14, Math.PI), frameM); guard.rotation.set(0, Math.PI / 2, Math.PI); guard.position.set(0, -0.005, 0.0); g.add(guard);
  const trig = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.012, 2, 6), M('#555a60', { metalness: 0.7 })); trig.position.set(0, -0.006, -0.002); trig.rotation.x = 0.3; g.add(trig);
  const hammer = new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), frameM); hammer.position.set(0, 0.028, -0.1); slide.add(hammer);
  { // small controls on the frame: a slide-stop lever above the trigger, a takedown lever ahead of it, and a magazine release button behind the trigger guard
    const ctl = M('#16181b', { metalness: 0.6, roughness: 0.45 });
    for (const sx of [-1, 1]) {
      const stop = new THREE.Mesh(new THREE.CapsuleGeometry(0.0028, 0.028, 3, 8), ctl); stop.rotation.x = Math.PI / 2 + 0.08; stop.position.set(sx * 0.0172, 0.014, -0.012); g.add(stop);
      const tab = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 6), ctl); tab.scale.set(0.5, 1, 1.3); tab.position.set(sx * 0.0175, 0.012, -0.03); g.add(tab); }
    const td = new THREE.Mesh(new THREE.CapsuleGeometry(0.0022, 0.01, 3, 6), ctl); td.rotation.x = Math.PI / 2; td.position.set(0.0172, 0.012, 0.03); g.add(td);
    const rel = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.003, 12), M('#2a2d31', { roughness: 0.5 })); rel.rotation.z = Math.PI / 2; rel.position.set(-0.0168, -0.008, -0.03); g.add(rel); }
  const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.17, 24), M('#15171a', { roughness: 0.35, metalness: 0.6 })); sup.rotation.x = Math.PI / 2; sup.position.set(0, 0.036, 0.18); g.add(sup);
  for (const z of [0.105, 0.255]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.0195, 0.003, 6, 18), M('#3a3f45', { metalness: 0.7 })); r.position.set(0, 0.036, z); g.add(r); }
  const knurl = new THREE.Mesh(new THREE.CylinderGeometry(0.0196, 0.0196, 0.05, 24, 1, true), M('#24282d', { metalness: 0.6, roughness: 0.6 })); knurl.rotation.x = Math.PI / 2; knurl.position.set(0, 0.036, 0.16); g.add(knurl);
  { // the suppressor's front end: a bevelled cap ring, a flat face with a ring of small vent holes round the bore, and a thin line where the tube threads together
    const capM = M('#1d2024', { metalness: 0.65, roughness: 0.3 });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0198, 0.012, 24), capM); cap.rotation.x = Math.PI / 2; cap.position.set(0, 0.036, 0.262); g.add(cap);
    const face = new THREE.Mesh(new THREE.RingGeometry(0.004, 0.0182, 24), capM); face.position.set(0, 0.036, 0.2681); g.add(face);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.0042, 14), M('#050505')); bore.position.set(0, 0.036, 0.2682); g.add(bore);
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; const v = new THREE.Mesh(new THREE.CircleGeometry(0.0018, 8), M('#070809')); v.position.set(Math.cos(a) * 0.011, 0.036 + Math.sin(a) * 0.011, 0.2683); g.add(v); }
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.0192, 0.0006, 4, 28), M('#0a0b0c')); seam.position.set(0, 0.036, 0.2); g.add(seam); }
  g.userData.muzzle = new THREE.Vector3(0, 0.036, 0.27);
  g.userData.slide = slide; g.userData.mag = mag; g.userData.magY = mag.position.y;
  return g;
}
function buildSMG() {
  const g = new THREE.Group();
  const m = M('#25292e', { metalness: 0.6, roughness: 0.45, roughnessMap: WEAR, bumpMap: WEAR, bumpScale: 0.0004 }), d = M('#16181b', { roughness: 0.8, bumpMap: STIP, bumpScale: 0.001 });
  const dark = M('#0a0b0c', { roughness: 0.9 }), steel = M('#4a5058', { metalness: 0.85, roughness: 0.3 });
  // receiver: a sloped nose, a raised top and a scooped magazine well
  const body = new THREE.Mesh(prof([[-0.13, 0.004], [-0.156, 0.03, -0.134, 0.064], [0.118, 0.064], [0.148, 0.052], [0.148, 0.016], [0.12, 0.006], [0.085, 0.004], [0.06, -0.004, 0.035, 0.004], [-0.02, -0.004], [-0.13, 0.004]], 0.052, 0.012, 12), m); g.add(body);
  // ejection port on the right, charging handle and its slot on the left, fire selector above the grip
  const port = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.035, 4, 8), dark); port.rotation.x = Math.PI / 2; port.scale.set(1, 1, 0.35); port.position.set(0.0255, 0.045, 0.03); g.add(port);
  { // a brass deflector bump just behind the ejection port, a lip along the port's lower edge, and the bolt face showing inside it
    const dm = M('#1e2125', { metalness: 0.6, roughness: 0.4 });
    const def = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 10), dm); def.scale.set(0.55, 1, 1.1); def.position.set(0.0262, 0.046, 0.0035); g.add(def);
    const lip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0016, 0.034, 3, 6), dm); lip.rotation.x = Math.PI / 2; lip.position.set(0.0268, 0.0385, 0.03); g.add(lip);
    const face = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.022, 3, 8), M('#5c6168', { metalness: 0.9, roughness: 0.25 })); face.rotation.x = Math.PI / 2; face.scale.set(1, 1, 0.3); face.position.set(0.0262, 0.045, 0.026); g.add(face); }
  const slot = new THREE.Mesh(new THREE.CapsuleGeometry(0.0028, 0.09, 4, 6), dark); slot.rotation.x = Math.PI / 2; slot.position.set(-0.0255, 0.05, 0.06); g.add(slot);
  const bolt = new THREE.Group(); g.add(bolt);
  const ch = new THREE.Mesh(new THREE.CapsuleGeometry(0.0045, 0.012, 4, 8), steel); ch.rotation.z = Math.PI / 2; ch.position.set(-0.034, 0.05, 0.1); bolt.add(ch);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 10, 8), d); knob.position.set(-0.044, 0.05, 0.1); bolt.add(knob);
  const sel = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.016, 3, 6), steel); sel.rotation.x = 0.5; sel.position.set(-0.027, 0.02, -0.07); g.add(sel);
  const selHub = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 12), steel); selHub.rotation.z = Math.PI / 2; selHub.position.set(-0.026, 0.014, -0.075); g.add(selHub);
  for (const z of [-0.11, 0.1]) for (const sx of [-1, 1]) { const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.002, 10), steel); pin.rotation.z = Math.PI / 2; pin.position.set(sx * 0.0255, 0.012, z); g.add(pin); }
  // barrel shroud with cooling cuts, a front sight post and a slotted muzzle cap
  const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.024, 0.15, 20), d); shroud.rotation.x = Math.PI / 2; shroud.position.set(0, 0.035, 0.22); g.add(shroud);
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) { const cut = new THREE.Mesh(new THREE.CapsuleGeometry(0.0035, 0.018, 3, 6), dark); cut.rotation.x = Math.PI / 2; cut.position.set(sx * 0.0215, 0.035, 0.175 + i * 0.03); g.add(cut); }
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.03, 18), steel); cap.rotation.x = Math.PI / 2; cap.position.set(0, 0.035, 0.31); g.add(cap);
  for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.0022, 0.012, 3, 6), dark); s.rotation.x = Math.PI / 2; const a = i / 3 * Math.PI * 2 + 0.5; s.position.set(Math.cos(a) * 0.0165, 0.035 + Math.sin(a) * 0.0165, 0.31); g.add(s); }
  const bore = new THREE.Mesh(new THREE.CircleGeometry(0.007, 14), dark); bore.position.set(0, 0.035, 0.3255); g.add(bore);
  const post = new THREE.Mesh(prof([[0.255, 0.056], [0.27, 0.056], [0.268, 0.068], [0.258, 0.068], [0.255, 0.056]], 0.006, 0.0015), m); g.add(post);
  // curved magazine with ribs and a base pad
  const mag = new THREE.Group(); g.add(mag);
  mag.add(new THREE.Mesh(prof([[0.038, 0.004], [0.082, 0.004], [0.09, -0.09, 0.118, -0.158], [0.072, -0.168], [0.05, -0.09, 0.038, 0.004]], 0.026, 0.003, 14), d));
  for (let i = 0; i < 4; i++) { const t = (i + 1) / 5, rib = new THREE.Mesh(new THREE.CapsuleGeometry(0.002, 0.03, 3, 6), m); rib.rotation.x = 0.25 + t * 0.5; rib.position.set(0.0135, -0.03 - t * 0.11, 0.06 + t * t * 0.045); mag.add(rib); const r2 = rib.clone(); r2.position.x = -0.0135; mag.add(r2); }
  const pad = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.04, 4, 8), m); pad.rotation.set(Math.PI / 2 - 0.55, 0, 0); pad.scale.set(1.7, 1, 1); pad.position.set(0, -0.163, 0.096); mag.add(pad);
  { // round-count holes down the right of the magazine, each showing the brass of a cartridge inside, with a small stamped number beside the top one
    const hole = M('#060708'), brass = M('#c9a04a', { metalness: 0.9, roughness: 0.3 });
    for (let i = 0; i < 4; i++) { const t = 0.18 + i * 0.17, y = -0.03 - t * 0.11 - 0.012, z = 0.06 + t * t * 0.045 + 0.016;
      const h = new THREE.Mesh(new THREE.CircleGeometry(0.0034, 12), hole); h.rotation.y = Math.PI / 2; h.position.set(0.0136, y, z); mag.add(h);
      const b = new THREE.Mesh(new THREE.CircleGeometry(0.0022, 10), brass); b.rotation.y = Math.PI / 2; b.position.set(0.01365, y, z + 0.0006); mag.add(b); }
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.002, 0.006), M('#8a8f96')); tick.rotation.y = Math.PI / 2; tick.position.set(0.0137, -0.064, 0.09); mag.add(tick); }
  g.userData.slide = bolt; g.userData.mag = mag; g.userData.magY = mag.position.y;
  // grip with finger grooves, trigger guard and trigger
  const grip = new THREE.Mesh(prof([[-0.088, 0.002], [-0.048, 0.002], [-0.06, -0.04, -0.07, -0.11], [-0.075, -0.118], [-0.112, -0.112], [-0.11, -0.06, -0.088, 0.002]], 0.033, 0.006), d); g.add(grip);
  { // stippled grip panels on both sides for a sure hold, and a rounded palm swell at the back
    const panM = M('#1a1c1f', { roughness: 0.9, bumpMap: STIP, bumpScale: 0.0015 });
    for (const sx of [-1, 1]) { const pn = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.06, 4, 10), panM); pn.rotation.x = -0.28; pn.scale.set(0.35, 1, 1.15); pn.position.set(sx * 0.0168, -0.058, -0.083); g.add(pn); }
    const sw = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), panM); sw.scale.set(1.05, 1.9, 0.7); sw.rotation.x = -0.28; sw.position.set(0, -0.062, -0.104); g.add(sw); }
  for (let i = 0; i < 3; i++) { const fg = new THREE.Mesh(new THREE.CapsuleGeometry(0.0035, 0.024, 3, 6), M('#202327', { roughness: 0.7 })); fg.rotation.z = Math.PI / 2; fg.position.set(0, -0.03 - i * 0.025, -0.054 - i * 0.006); g.add(fg); }
  const tg = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0035, 6, 16, Math.PI), m); tg.rotation.set(0, Math.PI / 2, Math.PI); tg.position.set(0, 0.0, -0.022); g.add(tg);
  const trig = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.012, 2, 6), steel); trig.position.set(0, -0.004, -0.026); trig.rotation.x = 0.35; g.add(trig);
  // wire stock, folded along the left side: two rods from the rear hinge, a cross brace and a rubber butt pad
  for (const y of [0.047, 0.012]) { const rod = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.026, y, -0.15), new THREE.Vector3(-0.036, y, -0.12), new THREE.Vector3(-0.037, y, 0.02), new THREE.Vector3(-0.036, y, 0.07)]), 16, 0.0035, 8), steel); g.add(rod); }
  const brace = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.03, 3, 8), steel); brace.position.set(-0.037, 0.03, -0.04); g.add(brace);
  const butt = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.035, 4, 10), M('#121315', { roughness: 0.95, bumpMap: STIP, bumpScale: 0.0015 })); butt.scale.set(0.8, 1, 1.4); butt.position.set(-0.037, 0.03, 0.078); g.add(butt);
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.05, 14), steel); hinge.position.set(-0.027, 0.03, -0.148); g.add(hinge);
  // a compact weapon light clamped to the right of the shroud: a ribbed body, a wider bezel with a tinted lens, and a rubber tail switch
  { const lm = M('#17191c', { metalness: 0.5, roughness: 0.45 }), lt = new THREE.Group(); lt.position.set(0.031, 0.027, 0.23); g.add(lt);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.06, 16), lm); body.rotation.x = Math.PI / 2; lt.add(body);
    for (let k = 0; k < 5; k++) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.0097, 0.0012, 4, 16), lm); r.position.z = -0.022 + k * 0.006; lt.add(r); }
    const bez = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0105, 0.016, 18), lm); bez.rotation.x = Math.PI / 2; bez.position.z = 0.037; lt.add(bez);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0105, 18), M('#cfe6f2', { metalness: 0.2, roughness: 0.05, emissive: '#6f8fa0', emissiveIntensity: 0.35 })); lens.position.z = 0.0452; lt.add(lens);
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), M('#0c0d0f', { roughness: 0.9 })); tail.rotation.x = -Math.PI / 2; tail.position.z = -0.03; lt.add(tail);
    const clamp = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.022, 3, 8), lm); clamp.rotation.set(Math.PI / 2, 0, 0); clamp.position.set(-0.009, 0.004, 0.0); lt.add(clamp); }
  { // a hand stop at the front of the shroud's underside, so the left hand has an edge to pull back against, with two grip ridges behind it
    const hm = M('#1a1c1f', { roughness: 0.8, bumpMap: STIP, bumpScale: 0.001 });
    const stop = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.018, 4, 10), hm); stop.rotation.x = 0.35; stop.scale.set(1.4, 1, 0.7); stop.position.set(0, 0.007, 0.27); g.add(stop);
    for (const z of [0.23, 0.21]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.0232, 0.0016, 4, 20, Math.PI), hm); r.rotation.set(0, 0, Math.PI); r.position.set(0, 0.035, z); g.add(r); } }
  // sling loop at the front
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.009, 0.0022, 6, 14), steel); loop.rotation.y = Math.PI / 2; loop.position.set(-0.027, 0.01, 0.13); g.add(loop);
  // a webbing sling clipped to the front loop, hanging in a loose curve under the gun to the rear hinge, with a slider buckle
  { const webM = M('#2a2e25', { roughness: 0.95, bumpMap: STIP, bumpScale: 0.0008 });
    const path = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.029, 0.005, 0.13), new THREE.Vector3(-0.034, -0.07, 0.09), new THREE.Vector3(-0.036, -0.13, -0.01), new THREE.Vector3(-0.035, -0.11, -0.1), new THREE.Vector3(-0.03, -0.02, -0.15)]);
    const sl = new THREE.Mesh(new THREE.TubeGeometry(path, 28, 0.0035, 6), webM); sl.scale.set(1, 1, 1); g.add(sl);
    const flat = new THREE.Mesh(new THREE.TubeGeometry(path, 28, 0.009, 4), webM); flat.scale.set(0.35, 1, 1); flat.position.x = -0.023; g.add(flat);
    const bk = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0022, 5, 12), steel); bk.position.copy(path.getPoint(0.55)); bk.rotation.y = Math.PI / 2; bk.scale.set(1.3, 1, 1); g.add(bk);
    g.userData.sling = flat; }
  // top rail with ridges, and an open reflex sight with tinted glass and a red dot
  const railGeos = [prof([[-0.11, 0.066], [0.1, 0.066], [0.1, 0.074], [-0.11, 0.074], [-0.11, 0.066]], 0.026, 0.002)];
  for (let i = 0; i < 16; i++) { const r = new THREE.CapsuleGeometry(0.0022, 0.02, 2, 6); r.rotateZ(Math.PI / 2); r.translate(0, 0.0765, -0.105 + i * 0.0135); railGeos.push(r); }
  g.add(new THREE.Mesh(mergeGeometries(railGeos.map(q => q.index ? q.toNonIndexed() : q)), d));
  const ap = new THREE.Mesh(new THREE.TorusGeometry(0.006, 0.0025, 6, 14), m); ap.position.set(0, 0.086, -0.1); g.add(ap);
  const apB = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.01, 3, 6), m); apB.position.set(0, 0.079, -0.1); g.add(apB);
  const base = new THREE.Mesh(prof([[-0.04, 0.078], [0.02, 0.078], [0.012, 0.086], [-0.032, 0.086], [-0.04, 0.078]], 0.03, 0.003), m); g.add(base);
  const hood = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0045, 8, 24), m); hood.position.set(0, 0.098, -0.022); hood.scale.set(1.1, 1, 1); g.add(hood);
  const hood2 = hood.clone(); hood2.position.z = 0.0; g.add(hood2);
  { // the sight's brightness dial with grip ridges on the right, a battery cap on the left, and a lens rim catching the light
    const km = M('#202327', { metalness: 0.6, roughness: 0.4 });
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.006, 16), km); dial.rotation.z = Math.PI / 2; dial.position.set(0.021, 0.092, -0.011); g.add(dial);
    for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2, r = new THREE.Mesh(new THREE.CapsuleGeometry(0.0007, 0.005, 2, 4), km); r.rotation.z = Math.PI / 2; r.position.set(0.021, 0.092 + Math.sin(a) * 0.0062, -0.011 + Math.cos(a) * 0.0062); g.add(r); }
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0058, 0.0058, 0.004, 14), M('#2a2d31', { metalness: 0.5, roughness: 0.5 })); cap.rotation.z = Math.PI / 2; cap.position.set(-0.0205, 0.092, -0.011); g.add(cap);
    const slot = new THREE.Mesh(new THREE.CapsuleGeometry(0.0006, 0.006, 2, 4), M('#0a0b0c')); slot.rotation.x = Math.PI / 2; slot.position.set(-0.0228, 0.092, -0.011); g.add(slot); }
  for (const sx of [-1, 1]) { const strut = new THREE.Mesh(new THREE.CapsuleGeometry(0.003, 0.016, 3, 6), m); strut.rotation.x = Math.PI / 2; strut.position.set(sx * 0.018, 0.096, -0.011); g.add(strut); }
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.0158, 20), new THREE.MeshStandardMaterial({ color: '#6fb6c4', metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false })); glass.position.set(0, 0.098, -0.002); glass.rotation.y = Math.PI; g.add(glass);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0022, 12), M('#ff3a3a', { emissive: '#ff2a2a', emissiveIntensity: 2 })); lens.position.set(0, 0.095, -0.031); lens.rotation.y = Math.PI; g.add(lens);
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
    { const side = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.08), this.flash.material); side.rotation.y = Math.PI / 2; side.position.z = 0.05; this.flash.add(side); const s2 = side.clone(); s2.rotation.set(Math.PI / 2, Math.PI / 2, 0); this.flash.add(s2); } // seen from the side the flash has length, not just a disc
    this.flashLight = new THREE.PointLight(0xffc070, 0, 6, 2);
    // a few soft wisps of smoke that curl up from the muzzle after shots and fade
    { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(170,172,178,0.7)'); gr.addColorStop(1, 'rgba(170,172,178,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      const st = new THREE.CanvasTexture(c); this.smoke = []; this.smokeI = 0;
      for (let i = 0; i < 8; i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, transparent: true, depthWrite: false, opacity: 0 })); sp.visible = false; sp.renderOrder = 6; sp.userData = { t: 0, vx: 0, vy: 0 }; this.smoke.push(sp); } }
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
    this.lBaseP = this.lHand.position.clone(); this.lBaseR = this.lHand.rotation.clone();
    this.flash.position.copy(m.userData.muzzle); this.flash.position.z += 0.04; gh.add(this.flash);
    this.muzzle = m.userData.muzzle; for (const sp of this.smoke) gh.add(sp);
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
    if (!held && !justPressed) return false; // nothing on the trigger: never fire (the SMG kept going after release)
    if (!this.w.auto && !justPressed) return false;
    const s = this.ws;
    if (s.mag <= 0) { if (justPressed) { sfxPlay.click(); this.reload(); } return false; }
    s.mag--; this.fireT = this.w.rate; this.kick = 1; this.trig = 1; this.slideT = 1; this.game.casing && this.game.casing(this.cur);
    this.cur === 'whisper' ? sfxPlay.whisper() : sfxPlay.smg();
    this.flash.visible = true; this.flash.rotation.z = Math.random() * 3; this.flash.scale.setScalar((this.cur === 'whisper' ? 0.55 : 1.15) * (0.8 + Math.random() * 0.45)); this.flashLight.intensity = this.cur === 'whisper' ? 0.6 : 3;
    setTimeout(() => { this.flash.visible = false; this.flashLight.intensity = 0; }, 45);
    if (Math.random() < (this.cur === 'whisper' ? 0.9 : 0.45)) { const sp = this.smoke[this.smokeI++ % this.smoke.length]; sp.visible = true; sp.position.copy(this.muzzle); sp.position.z += 0.03; sp.userData.t = 0.9; sp.userData.vx = (Math.random() - 0.5) * 0.03; sp.userData.vy = 0.05 + Math.random() * 0.04; sp.scale.setScalar(0.03); }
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
    for (const sp of this.smoke) if (sp.visible) { const u = sp.userData; u.t -= dt; if (u.t <= 0) { sp.visible = false; continue; } sp.position.x += u.vx * dt; sp.position.y += u.vy * dt; sp.position.z += 0.02 * dt; sp.scale.setScalar(0.03 + (0.9 - u.t) * 0.12); sp.material.opacity = Math.min(1, u.t * 1.4) * 0.7; sp.material.rotation += dt * 0.6; }
    // the trigger finger squeezes on each shot and eases forward again
    this.trig = Math.max(0, (this.trig || 0) - dt * 12);
    { const u = this.rHand.userData; if (u.index) { const sq = this.trig * 0.45 + (this.aimK > 0.5 ? 0.12 : 0); u.index.rotation.x = u.indexX - 0.35 + sq; u.indexTip.rotation.x = u.indexTipX - 0.5 + sq * 1.2; } }
    const mu = this.model.userData;
    if (mu.slide) mu.slide.position.z = -(this.cur === 'whisper' ? 0.032 : 0.05) * Math.min(1, this.slideT * 1.6) - (this.ws.mag === 0 && this.cur === 'whisper' && this.reloadT <= 0 ? 0.03 : 0);
    if (mu.mag) {
      const pr = this.reloadT > 0 ? 1 - this.reloadT / this.w.reload : 0;
      const off = pr <= 0 ? 0 : pr < 0.3 ? pr / 0.3 : pr < 0.45 ? 1 : pr < 0.75 ? 1 - (pr - 0.45) / 0.3 : 0;
      mu.mag.position.y = mu.magY - off * 0.22; mu.mag.visible = !(pr > 0.3 && pr < 0.45);
      if (this.cur === 'whisper' && pr > 0.8) mu.slide.position.z = -0.032 * Math.sin((pr - 0.8) / 0.2 * Math.PI);
      // the support hand does the reload: it goes to the magazine, rides it down, drops below for a fresh one,
      // pushes that one home, then goes back to its grip (pistol: also racks the slide at the end)
      if (this.lBaseP) {
        const lp = this.lHand.position, lr = this.lHand.rotation, mp = mu.mag.position, pist = this.cur === 'whisper';
        const at = new THREE.Vector3(pist ? -0.03 : -0.035, Math.max(pist ? -0.1 : -0.12, mp.y - (pist ? 0.012 : 0.028)), pist ? -0.09 : mp.z + 0.06); // sweep fix: the hand used to ride the old magazine all the way down and off the bottom of the screen; it now stops at the magazine well and waits for the new one
        let w = 0, low = 0;
        if (pr > 0 && pr < 0.12) w = pr / 0.12; else if (pr >= 0.12 && pr < 0.3) w = 1; else if (pr >= 0.3 && pr < 0.45) { w = 1; low = Math.sin((pr - 0.3) / 0.15 * Math.PI); } else if (pr >= 0.45 && pr < 0.78) w = 1; else if (pr >= 0.78 && pr < 1) w = 1 - (pr - 0.78) / 0.22;
        const rack = 0; // sweep fix: the hand reaching over to rack the slide came in across the screen from the right; the slide still racks by itself
        lp.copy(this.lBaseP).lerp(at, w * (1 - rack)); lp.y -= low * 0.07; lp.x -= low * 0.03;
        if (rack) lp.set(-0.03, 0.07, -0.06 - rack * 0.03); // racking the slide: the support hand reaches over from the left (sweep fix: the arm came across from the right)
        lr.set(this.lBaseR.x - w * (pist ? 0.1 : 0.4), this.lBaseR.y - w * (pist ? 0.35 : -0.2), this.lBaseR.z + w * (pist ? 0.25 : 0.1) + rack * 0.5); // forearm keeps coming from the lower left (sweep fix: it swung across from the right)
      }
    }
    // viewmodel pose
    const a = this.aimK, rl = this.reloadT > 0 ? Math.sin(Math.min(1, (this.w.reload - this.reloadT) / this.w.reload) * Math.PI) : 0;
    const sw = this.swapT > 0 ? this.swapT / 0.35 : 0;
    const bx = Math.sin(this.bob) * 0.012 * (1 - a), by = Math.abs(Math.cos(this.bob)) * 0.01 * (1 - a);
    const pist = this.cur === 'whisper';
    const hx = (pist ? 0.14 : 0.14) * (1 - a), hy = (pist ? -0.15 : -0.16) * (1 - a) + (pist ? -0.0585 : -0.0955) * a; // aimed: the sights sit exactly on screen centre
    this.gunHolder.position.set(hx + bx + this.swayX * 0.6 - rl * 0.1, hy + by - this.swayY * 0.5 + rl * 0.11 - sw * 0.2 - (this.sprint ? 0.05 : 0), -0.42 + this.kick * 0.05 + a * 0.04);
    this.gunHolder.rotation.set(this.kick * 0.18 + rl * 0.22 - (this.sprint ? 0.4 : 0) - 0.04 * (1 - a), (this.sprint ? 0.5 : 0) - 0.07 * (1 - a) + this.swayX * 0.8, rl * 0.45 - this.swayX * 0.6); // reload: lift the gun in toward the middle and cant it, so the hand changing the magazine stays in view (sweep fix)
  }
}
