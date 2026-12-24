import * as THREE from 'three';
import { noisy } from './noise.js';
import { tex } from './tex.js';

// Sculpted human figures. Every body part is a lathed or deformed shape (no boxes),
// joined at hidden joint spheres so the figure bends without gaps.

// lathe a profile [[radius, y], ...] then shape the cross-section with fn(x, y, z) -> [x, y, z]
function lathe(profile, segs, fn) {
  const pts = profile.map(p => new THREE.Vector2(Math.max(0.0005, p[0]), p[1]));
  const g = new THREE.LatheGeometry(pts, segs);
  if (fn) {
    const a = g.attributes.position;
    for (let i = 0; i < a.count; i++) { const r = fn(a.getX(i), a.getY(i), a.getZ(i)); a.setXYZ(i, r[0], r[1], r[2]); }
  }
  g.computeVertexNormals();
  return g;
}
function sculpt(g, fn) {
  const a = g.attributes.position;
  for (let i = 0; i < a.count; i++) { const r = fn(a.getX(i), a.getY(i), a.getZ(i)); a.setXYZ(i, r[0], r[1], r[2]); }
  g.computeVertexNormals(); return g;
}
const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
// LatheGeometry profiles run bottom to top; flip so limbs hang down from the joint
function limb(profile, segs, fn) { return lathe(profile.slice().reverse(), segs, fn); }

const G = {};
function geos() {
  if (G.ok) return G; G.ok = true;
  // torso, pelvis up to the neck, with shoulders, chest, waist and seat shaped in
  G.torso = lathe([[0.02, -0.15], [0.12, -0.13], [0.16, -0.06], [0.168, 0.02], [0.152, 0.12], [0.15, 0.2], [0.162, 0.3], [0.17, 0.39], [0.172, 0.45], [0.16, 0.5], [0.12, 0.555], [0.07, 0.6], [0.055, 0.62]], 40, (x, y, z) => {
    const wx = 1.1 + 0.11 * sm(0.28, 0.46, y) - 0.06 * sm(0.05, 0.15, y) * (1 - sm(0.2, 0.35, y)) - 0.3 * sm(0.5, 0.6, y);
    let dz = 0.78 - 0.08 * sm(0.0, 0.14, y) * (1 - sm(0.22, 0.34, y));
    if (z > 0) dz *= 1 + 0.12 * sm(0.22, 0.34, y) * (1 - sm(0.42, 0.5, y)); // chest
    if (z < 0) dz *= 1 + 0.1 * (1 - sm(-0.1, 0.06, y)) * sm(-0.14, -0.08, y) + 0.06 * sm(0.3, 0.42, y) * (1 - sm(0.48, 0.55, y)); // seat, upper back
    return [x * wx, y, z * dz];
  });
  // vest shell: covers chest and belly, sits slightly proud of the jacket
  G.vest = lathe([[0.158, 0.14], [0.163, 0.18], [0.17, 0.27], [0.177, 0.36], [0.174, 0.42], [0.158, 0.45]], 40, (x, y, z) => {
    const wx = 1.1 + 0.07 * sm(0.28, 0.44, y), dz = (z > 0 ? 0.9 + 0.07 * sm(0.22, 0.34, y) : 0.86);
    return [x * wx, y, z * dz];
  });
  G.vest.attributes.position && (G.vestOpen = true);
  // jacket hem that flares over the hips
  G.hem = lathe([[0.19, -0.2], [0.178, -0.12], [0.17, -0.04], [0.166, 0.02]], 28, (x, y, z) => [x * 1.17, y, z * (z > 0 ? 0.86 : 0.92)]);
  G.belt = new THREE.TorusGeometry(0.17, 0.022, 8, 32); sculpt(G.belt, (x, y, z) => [x * 1.18, y * 0.8, z]);
  G.collar = new THREE.TorusGeometry(0.075, 0.03, 10, 24);
  G.neck = limb([[0.052, 0], [0.05, -0.05], [0.058, -0.1]], 16);
  // head: egg-shaped skull, tapering jaw, chin, flat back, cheekbones
  G.head = sculpt(new THREE.SphereGeometry(0.1, 36, 28), (x, y, z) => {
    y *= 1.2; z *= 1.08;
    const low = 1 - sm(-0.02, -0.12, y);
    x *= 0.92 * (0.78 + 0.22 * low) + 0.03 * sm(-0.01, 0.03, y) * (1 - sm(0.03, 0.07, y)) * (z > 0 ? 1 : 0);
    if (y < -0.05 && z > 0) z += 0.012 * sm(-0.05, -0.1, y); // chin
    if (z < -0.06) z = -0.06 + (z + 0.06) * 0.7; // flatter back
    if (z > 0.04 && Math.abs(x) < 0.05 && y > -0.03 && y < 0.03) z -= 0.006; // eye sockets
    return [x, y, z];
  });
  { // soft shading baked into the head: eye sockets, under the brow ridge, beside the nose, under the jaw
    const p = G.head.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i); let k = 1;
      if (z > 0.03) { for (const ex of [-0.033, 0.033]) { const d = Math.hypot(x - ex, (y - 0.014) * 1.3); k -= 0.2 * Math.max(0, 1 - d / 0.03); } }
      if (z > 0.05 && Math.abs(x) < 0.03 && y < 0.0 && y > -0.045) k -= 0.08 * (1 - Math.abs(x) / 0.03);
      if (y < -0.08) k -= 0.18 * Math.min(1, (-0.08 - y) / 0.04);
      if (z > 0.03 && Math.abs(x) > 0.045 && y < 0.0 && y > -0.07) k += 0.05; // cheekbones catch light
      k = Math.max(0.62, Math.min(1.05, k)); c[i * 3] = k; c[i * 3 + 1] = k * 0.985; c[i * 3 + 2] = k * 0.97;
    }
    G.head.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  G.nose = lathe([[0.001, 0.0], [0.012, 0.004], [0.014, 0.016], [0.01, 0.03], [0.005, 0.045], [0.001, 0.05]], 12, (x, y, z) => [x * 0.9, y, z * 0.75]);
  G.eye = new THREE.SphereGeometry(0.0115, 16, 12);
  G.noseBridge = new THREE.CapsuleGeometry(0.0085, 0.022, 4, 10);
  G.noseTip = new THREE.SphereGeometry(0.0125, 14, 10);
  G.noseWing = new THREE.SphereGeometry(0.0085, 10, 8);
  G.iris = new THREE.CircleGeometry(0.0058, 14);
  G.pupil = new THREE.CircleGeometry(0.0026, 10);
  G.glint = new THREE.CircleGeometry(0.0014, 8);
  // stubble and beard: the lower half of the head, slightly larger
  G.beard = sculpt(new THREE.SphereGeometry(0.1, 36, 20, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.4), (x, y, z) => { y *= 1.2; z *= 1.08; const low = 1 - sm(-0.02, -0.12, y); x *= 0.92 * (0.78 + 0.22 * low); if (y < -0.05 && z > 0) z += 0.012 * sm(-0.05, -0.1, y); if (z < -0.02) z = -0.02 + (z + 0.02) * 0.3; return [x * 1.03, y * 1.02, z * 1.04]; });
  G.zip = new THREE.CapsuleGeometry(0.006, 0.36, 3, 6);
  G.lid = new THREE.SphereGeometry(0.0125, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.46);
  G.brow = new THREE.CapsuleGeometry(0.0055, 0.028, 4, 8);
  G.lip = sculpt(new THREE.TorusGeometry(0.018, 0.0055, 8, 20), (x, y, z) => [x * 1.15, y * 0.55, z * 0.6]);
  G.ear = sculpt(new THREE.SphereGeometry(0.018, 14, 10), (x, y, z) => [x * 0.4, y * 1.4, z * 0.85]);
  // hair: covers the crown and the back down to the nape, with a hairline that rises at the forehead and temples
  G.hair = (() => {
    const g = new THREE.SphereGeometry(0.104, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.6); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const front = Math.max(0, Math.min(1, (z + 0.01) / 0.07)), side = Math.max(0, Math.min(1, (Math.abs(x) - 0.05) / 0.04)) * Math.max(0, Math.min(1, (z + 0.03) / 0.05));
      const floor = -0.04 + front * 0.085 + side * 0.04 + (front > 0.6 ? Math.sin(x * 60) * 0.004 : 0);
      if (y < floor) y = floor + (y - floor) * 0.08;
      const puff = 1 + 0.06 * Math.max(0, y / 0.104) + 0.02 * Math.sin(x * 70 + z * 50);
      p.setXYZ(i, x * puff, y * (1 + 0.04 * Math.max(0, y / 0.104)), z * puff);
    }
    g.computeVertexNormals(); return g;
  })();
  G.helmet = sculpt(new THREE.SphereGeometry(0.128, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.53), (x, y, z) => [x * 0.98, y * 1.06, z * 1.08]);
  G.helmetRim = sculpt(new THREE.TorusGeometry(0.127, 0.011, 8, 40), (x, y, z) => [x * 0.98, y, z * 1.08]);
  G.nvg = new THREE.CapsuleGeometry(0.014, 0.03, 4, 10);
  G.capCrown = sculpt(new THREE.SphereGeometry(0.112, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.46), (x, y, z) => [x * 0.95, y * 1.1, z * 1.06]);
  G.capBill = sculpt(new THREE.CylinderGeometry(0.075, 0.075, 0.008, 24, 1, false, -Math.PI / 2, Math.PI), (x, y, z) => [x, y - z * z * 1.2, z * 0.95]);
  G.goggleBand = sculpt(new THREE.CylinderGeometry(0.106, 0.106, 0.022, 36, 1, true), (x, y, z) => [x * 0.93, y, z * 1.1]);
  G.goggleLens = sculpt(new THREE.SphereGeometry(0.03, 16, 12), (x, y, z) => [x * 1.35, y * 0.8, z * 0.55]);
  G.balaclava = sculpt(new THREE.SphereGeometry(0.106, 32, 20, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45), (x, y, z) => [x * 0.98, y * 1.25, z * 1.12]);
  G.hood = sculpt(new THREE.TorusGeometry(0.1, 0.045, 12, 28, Math.PI * 1.3), (x, y, z) => [x, y, z]);
  // arms
  G.deltoid = sculpt(new THREE.SphereGeometry(0.075, 18, 14), (x, y, z) => [x * 0.95, y * 1.1, z]);
  G.upper = limb([[0.068, 0], [0.07, -0.05], [0.063, -0.13], [0.054, -0.22], [0.05, -0.29]], 24, (x, y, z) => [x, y, z * (z > 0 ? 1.05 : 0.95)]);
  G.elbow = new THREE.SphereGeometry(0.05, 14, 10);
  G.fore = limb([[0.049, 0], [0.054, -0.05], [0.05, -0.12], [0.041, -0.2], [0.035, -0.255]], 24, (x, y, z) => [x * 1.08, y, z * 0.92]);
  G.cuff = limb([[0.04, 0.0], [0.043, -0.03], [0.041, -0.05]], 16);
  G.palm = sculpt(new THREE.SphereGeometry(0.042, 16, 12), (x, y, z) => [x * 1.05, y * 1.15, z * 0.55]);
  G.finger = new THREE.CapsuleGeometry(0.0095, 0.028, 4, 8);
  G.thumb = new THREE.CapsuleGeometry(0.011, 0.03, 4, 8);
  // legs
  G.thigh = limb([[0.1, 0.02], [0.106, -0.06], [0.1, -0.16], [0.085, -0.3], [0.068, -0.42], [0.06, -0.45]], 24, (x, y, z) => [x, y, z * (z > 0 ? 1.08 : 0.98)]);
  G.knee = new THREE.SphereGeometry(0.06, 14, 10);
  G.kneePad = sculpt(new THREE.SphereGeometry(0.066, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), (x, y, z) => [x, y * 0.6, z]);
  G.calf = limb([[0.056, 0], [0.066, -0.08], [0.064, -0.14], [0.05, -0.26], [0.042, -0.38], [0.044, -0.42]], 24, (x, y, z) => [x, y, z < 0 ? z * (1 + 0.25 * sm(-0.02, -0.12, y) * (1 - sm(-0.18, -0.28, y))) : z * 0.92]);
  G.bootShaft = limb([[0.056, 0.03], [0.058, -0.06], [0.06, -0.1]], 18);
  G.boot = sculpt(new THREE.CapsuleGeometry(0.052, 0.16, 8, 18), (x, y, z) => {
    // capsule lies along z after we swap axes; toe rounded, heel square-ish, sole flat
    let X = x * 1.05, Y = z * 0.82, Z = y;
    if (Y < -0.025) Y = -0.025 - (Y + 0.025) * 0.15;
    if (Z > 0.05) Y *= 1 - (Z - 0.05) * 2.2;
    return [X, Y, Z];
  });
  G.sole = sculpt(new THREE.CapsuleGeometry(0.056, 0.17, 6, 18), (x, y, z) => [x * 1.05, Math.max(-0.008, Math.min(0.008, z)), y]);
  // gear
  G.pouch = sculpt(new THREE.SphereGeometry(0.045, 14, 10), (x, y, z) => [x * 1.0, y * 1.25, z * 0.6]);
  G.radio = new THREE.CapsuleGeometry(0.018, 0.07, 4, 10);
  G.antenna = new THREE.CylinderGeometry(0.003, 0.003, 0.18, 5);
  // rifle (rounded parts)
  G.receiver = new THREE.CapsuleGeometry(0.028, 0.22, 6, 14);
  G.handguard = limb([[0.026, 0], [0.024, -0.18]], 14);
  G.barrel = new THREE.CylinderGeometry(0.009, 0.009, 0.16, 10);
  G.mag = sculpt(new THREE.CapsuleGeometry(0.016, 0.11, 4, 10), (x, y, z) => [x * 0.9, y, z * 1.6 + y * y * 1.5]);
  G.grip = new THREE.CapsuleGeometry(0.016, 0.06, 4, 10);
  G.stock = sculpt(new THREE.CapsuleGeometry(0.025, 0.12, 6, 12), (x, y, z) => [x * 0.7, y, z * 1.6]);
  G.optic = new THREE.CapsuleGeometry(0.016, 0.06, 4, 10);
  // hit volumes
  G.hitHead = new THREE.SphereGeometry(0.15, 8, 6);
  G.hitTorso = new THREE.CylinderGeometry(0.22, 0.2, 0.66, 8);
  G.hitLimb = new THREE.CylinderGeometry(0.09, 0.09, 0.48, 6);
  G.flash = new THREE.PlaneGeometry(0.3, 0.3);
  return G;
}

const STYLES = {
  snow: { suit: '#dde2e8', pants: '#5f6b78', vest: '#7d8a96', accent: '#1fa89b', boots: '#2b2f35', head: 'balaclava', glove: '#2b2f35', hood: true },
  snowOfficer: { suit: '#3c4652', pants: '#2f3842', vest: '#2a313a', accent: '#c9a24a', boots: '#1d2126', head: 'cap', glove: '#1d2126', hood: true, noVest: true },
  dock: { suit: '#2a3544', pants: '#222b36', vest: '#1a222c', accent: '#1fa89b', boots: '#15181c', head: 'helmet', glove: '#15181c' },
  dockOfficer: { suit: '#4d4339', pants: '#2c2925', vest: '#2a2520', accent: '#c9a24a', boots: '#15181c', head: 'cap', glove: '#2a2520', noVest: true },
  desert: { suit: '#7f7a5c', pants: '#5e5842', vest: '#6e6650', accent: '#c46a2a', boots: '#4a3a2a', head: 'helmet', glove: '#5a4a36', dust: true },
  desertOfficer: { suit: '#6a5a44', pants: '#4a3e30', vest: '#3a3026', accent: '#c46a2a', boots: '#3a2c20', head: 'cap', glove: '#3a2c20', noVest: true },
  suit: { suit: '#1d2028', pants: '#1a1c22', vest: '#15171c', accent: '#e9e6df', boots: '#0c0c0e', head: 'none', glove: '#c9b49a', noVest: true, tie: '#5a1e24' },
  suitBoss: { boss: true, suit: '#3a302a', pants: '#2a231f', vest: '#1e1a17', accent: '#e9e6df', boots: '#120f0d', head: 'none', glove: '#c9b49a', noVest: true, tie: '#1f3a5a' }
};
const SKINS = ['#e3b896', '#c68d65', '#8d5a3b', '#f1ccab', '#a9744d', '#6e4430'];
const HAIR = ['#2a1d15', '#3b2a1e', '#111111', '#6b4a2e', '#8a8a8a'];

function mat(c, o = {}) { return noisy(new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.75, metalness: 0 }, o)), { space: 'obj', scale: 55, amt: 0.06, rough: 0.08, normal: 0.1, rim: true }); }
const hitMat = new THREE.MeshBasicMaterial({ visible: false });

export function buildHuman(styleName, seed, flashTex) {
  const g = geos();
  const st = STYLES[styleName] || STYLES.dock;
  const skinC = SKINS[seed % SKINS.length];
  const skin = mat('#ffffff', { map: tex.skin(skinC, skinC), roughness: 0.46 });
  if (skin.userData.nz) { skin.userData.nz.x = 140; skin.userData.nz.z = 0.14; skin.userData.nz.w = 0.05; } if (skin.userData.sss) skin.userData.sss.set(1.0, 0.32, 0.22, 0.85); // skin: fine pores, an uneven sheen across the face
  const suit = mat('#ffffff', { map: tex.fabric(st.suit, styleName + 's'), roughness: 0.92 });
  const pants = mat('#ffffff', { map: tex.fabric(st.pants, styleName + 'p'), roughness: 0.92 });
  const vest = mat(st.vest, { map: tex.fabric(st.vest, styleName + 'v'), roughness: 0.8 });
  const acc = mat(st.accent, { roughness: 0.5 });
  const boot = mat(st.boots, { roughness: 0.55 });
  const shoeM = mat(st.boots, { roughness: 0.18, metalness: 0.15 }), laceM = mat('#2a2622', { roughness: 0.9 }), laceG = new THREE.CapsuleGeometry(0.004, 0.05, 2, 6);
  const glove = mat(st.glove, { roughness: 0.65 });
  if (st.tie && glove.userData.sss) glove.userData.sss.set(1.0, 0.32, 0.22, 0.7); // the suited guards' bare hands
  const gunM = mat('#2a2e33', { roughness: 0.42, metalness: 0.6, map: tex.metal() });
  const gunD = mat('#15171a', { roughness: 0.6, metalness: 0.2 });
  const eyeW = mat('#f2efe9', { roughness: 0.25 });
  const irisM = new THREE.MeshBasicMaterial({ color: ['#3b2a1a', '#2a5a7a', '#4a6a3a', '#1a1410'][seed % 4] });
  const hairM = mat(HAIR[seed % HAIR.length], { roughness: 0.95 });
  const pupilM = new THREE.MeshBasicMaterial({ color: 0x050505 }), glintM = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const lipM = mat(new THREE.Color(skinC).multiplyScalar(0.78).lerp(new THREE.Color('#b05a50'), 0.25), { roughness: 0.4 });
  const M = (geo, m, p, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = true; p.add(me); return me; };
  const H = (geo, part, p, x = 0, y = 0, z = 0) => { const me = new THREE.Mesh(geo, hitMat); me.position.set(x, y, z); me.userData.part = part; me.userData.isGuardHit = true; p.add(me); hit.push(me); return me; };
  const hit = [], lids = [], brows = [];
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const hips = new THREE.Group(); hips.position.y = 0.97; body.add(hips);
  const torso = new THREE.Group(); torso.position.y = 0.05; hips.add(torso);
  M(g.torso, suit, torso);
  if (!st.noVest) {
    M(g.vest, vest, torso);
    { // a name tape across the chest above the pouches: a curved fabric strip with a pale stitched line
      const tape = M(new THREE.CylinderGeometry(0.165, 0.165, 0.026, 18, 1, true, -0.38, 0.76), mat(new THREE.Color(st.vest).multiplyScalar(0.82), { roughness: 0.92, side: THREE.DoubleSide }), torso, 0, 0.335, -0.005);
      const st1 = M(new THREE.CylinderGeometry(0.1665, 0.1665, 0.002, 18, 1, true, -0.34, 0.68), mat('#9aa1a8', { roughness: 0.8, side: THREE.DoubleSide }), torso, 0, 0.335, -0.005); }
    for (let i = -1; i <= 1; i++) {
      M(g.pouch, vest, torso, i * 0.075, 0.22, 0.148).scale.set(0.85, 0.85, 0.9);
      const fl = M(new THREE.CapsuleGeometry(0.02, 0.045, 4, 10), vest, torso, i * 0.075, 0.262, 0.163); fl.rotation.z = Math.PI / 2; fl.scale.set(0.75, 1, 0.45); // pouch flap
      M(new THREE.SphereGeometry(0.0055, 8, 6), gunD, torso, i * 0.075, 0.255, 0.173); // snap
    }
    // rows of webbing stitched across the front panel, with a darker trim along the vest's edge
    { const webM = mat(new THREE.Color(st.vest).multiplyScalar(0.72), { roughness: 0.9 });
      for (const y of [0.31, 0.355, 0.4]) { const w = M(new THREE.TorusGeometry(0.17, 0.006, 4, 32, 1.1), webM, torso, 0, y, 0); w.rotation.set(Math.PI / 2, 0, Math.PI / 2 - 0.55); w.scale.set(1, 1, 0.5); }
      const trim = M(new THREE.TorusGeometry(0.168, 0.007, 6, 40), webM, torso, 0, 0.14, 0); trim.rotation.x = Math.PI / 2; trim.scale.set(1, 0.95, 1); }
    for (const sx of [-1, 1]) { const st = M(new THREE.TorusGeometry(0.15, 0.018, 8, 20, Math.PI), vest, torso, sx * 0.11, 0.44, 0); st.rotation.set(0, Math.PI / 2, 0); st.scale.set(1, 0.55, 1); }
    const r = M(g.radio, gunD, torso, 0.12, 0.38, 0.135); r.rotation.z = 0.2; M(g.antenna, gunD, torso, 0.14, 0.48, 0.13);
    { // a coiled cord from the radio up to a speaker-mic clipped on the shoulder strap
      const pts = []; for (let k = 0; k <= 60; k++) { const t = k / 60, a = t * Math.PI * 2 * 9, rr = 0.007;
        pts.push(new THREE.Vector3(0.12 + t * 0.005 + Math.cos(a) * rr, 0.42 + t * 0.085, 0.14 - t * 0.012 + Math.sin(a) * rr)); }
      M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.0018, 4, false), mat('#141518', { roughness: 0.5 }), torso);
      const mic = M(new THREE.CapsuleGeometry(0.014, 0.026, 4, 10), gunD, torso, 0.125, 0.52, 0.126); mic.scale.set(1.2, 1, 0.6);
      M(new THREE.CylinderGeometry(0.009, 0.009, 0.003, 12), mat('#2c2f33', { roughness: 0.8 }), torso, 0.125, 0.52, 0.135).rotation.x = Math.PI / 2; }
  } else {
    if (st.tie) { // a V of white shirt between the lapels, a knotted tie, a pocket square and an earpiece
      const shirt = new THREE.Shape(); shirt.moveTo(-0.055, 0.17); shirt.lineTo(0.055, 0.17); shirt.lineTo(0.004, -0.13); shirt.lineTo(-0.004, -0.13); shirt.closePath();
      const sh = M(new THREE.ShapeGeometry(shirt), mat('#ece8e0', { roughness: 0.6 }), torso, 0, 0.4, 0.139); sh.rotation.x = -0.1;
      for (const sx of [-1, 1]) { const cp = new THREE.Shape(); cp.moveTo(0, 0); cp.lineTo(sx * 0.05, 0.012); cp.lineTo(sx * 0.02, -0.05); cp.closePath(); const c = M(new THREE.ShapeGeometry(cp), mat('#f2efe8', { roughness: 0.6, side: THREE.DoubleSide }), torso, sx * 0.004, 0.565, 0.142); c.rotation.x = -0.25; }
      { // a small silver crescent pin on the left lapel, the villa household's own mark
        const pin = M(new THREE.TorusGeometry(0.008, 0.0022, 6, 14, Math.PI * 1.3), mat('#d0d4d8', { metalness: 0.95, roughness: 0.2 }), torso, -0.072, 0.5, 0.147); pin.rotation.set(-0.1, 0.25, 0.9);
        M(new THREE.SphereGeometry(0.0022, 6, 5), mat('#d0d4d8', { metalness: 0.95, roughness: 0.2 }), torso, -0.069, 0.503, 0.149); }
      const tieM = mat(st.tie, { roughness: 0.4, metalness: 0.05 });
      const knot = M(new THREE.SphereGeometry(0.014, 10, 8), tieM, torso, 0, 0.553, 0.146); knot.scale.set(1.1, 0.9, 0.55);
      const tb = new THREE.Shape(); tb.moveTo(-0.009, 0); tb.lineTo(0.009, 0); tb.lineTo(0.019, -0.2); tb.lineTo(0, -0.225); tb.lineTo(-0.019, -0.2); tb.closePath();
      const tie = M(new THREE.ExtrudeGeometry(tb, { depth: 0.004, bevelEnabled: false }), tieM, torso, 0, 0.545, 0.143); tie.rotation.x = -0.1;
      for (const sx of [-1, 1]) { const lp = new THREE.Shape(); lp.moveTo(sx * 0.055, 0.17); lp.lineTo(sx * 0.1, 0.15); lp.lineTo(sx * 0.07, 0.02); lp.lineTo(sx * 0.006, -0.13); lp.closePath(); const l = M(new THREE.ShapeGeometry(lp), mat(st.suit, { map: tex.fabric(st.suit, styleName + 's'), roughness: 0.75, side: THREE.DoubleSide }), torso, 0, 0.4, 0.146); l.rotation.x = -0.1; }
      const ps = M(new THREE.PlaneGeometry(0.035, 0.018), mat('#f2efe8', { roughness: 0.5 }), torso, 0.09, 0.47, 0.142); ps.rotation.set(-0.08, 0.15, 0.1);
      const ear = M(new THREE.TorusGeometry(0.02, 0.003, 6, 12, Math.PI * 1.4), mat('#d9d4c8', { roughness: 0.4 }), torso, -0.12, 0.62, 0.0); ear.rotation.y = Math.PI / 2;
    }
    // officer: jacket buttons and a sash of rank colour
    for (let i = 0; i < 4; i++) M(new THREE.SphereGeometry(0.007, 8, 6), acc, torso, 0.0, 0.14 + i * 0.09, 0.128 + (i > 1 ? 0.012 : 0));
    const ep = M(g.pouch, acc, torso, 0.2, 0.5, 0); ep.scale.set(0.9, 0.35, 1.3); ep.rotation.z = -0.3; const ep2 = ep.clone(); ep2.position.x = -0.2; ep2.rotation.z = 0.3; torso.add(ep2);
  }
  M(g.zip, mat('#8a8f96', { metalness: 0.7, roughness: 0.35 }), torso, 0, 0.3, 0.138 + (st.noVest ? 0.012 : 0.04)).rotation.x = -0.06;
  M(g.belt, gunD, torso, 0, 0.0, 0).rotation.x = Math.PI / 2;
  if (st.hood || st.noVest) M(g.hem, suit, torso);
  const buckle = M(new THREE.SphereGeometry(0.018, 10, 8), mat('#8a8f96', { metalness: 0.8, roughness: 0.3 }), torso, 0, 0, 0.155); buckle.scale.set(1.3, 1, 0.4);
  M(g.pouch, gunD, torso, -0.17, 0.0, 0.06).scale.set(0.8, 0.8, 0.9);
  M(g.collar, st.hood ? suit : vest, torso, 0, 0.56, 0).rotation.x = Math.PI / 2;
  if (st.hood) { const h = M(g.hood, suit, torso, 0, 0.6, -0.07); h.rotation.set(-0.3, 0, Math.PI * 1.15);
    // a ruff of fur along the rim of the lowered hood: a soft roll with short tufts standing out of it
    const furC = st.head === 'cap' ? '#6a5a48' : '#c9c2b4', furM = mat(furC, { roughness: 1 });
    const ruff = M(new THREE.TorusGeometry(0.1, 0.022, 8, 28, Math.PI * 1.3), furM, torso, 0, 0.62, -0.03); ruff.rotation.set(-1.2, 0, -Math.PI * 0.15 - Math.PI);
    const tg = new THREE.ConeGeometry(0.007, 0.03, 5), tufts = new THREE.InstancedMesh(tg, furM, 36), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < 36; k++) { const a = (k / 35) * Math.PI * 1.3, out = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      v.copy(out).multiplyScalar(0.1 + 0.02); q.setFromUnitVectors(up, out.clone().add(new THREE.Vector3((Math.sin(k * 7.3)) * 0.4, 0, Math.cos(k * 3.1) * 0.5)).normalize()); sc.setScalar(0.8 + (Math.sin(k * 12.9) * 0.5 + 0.5) * 0.6);
      m4.compose(v, q, sc); tufts.setMatrixAt(k, m4); }
    ruff.add(tufts); }
  M(g.neck, skin, torso, 0, 0.7, 0);
  // armband
  H(g.hitTorso, 'torso', torso, 0, 0.24, 0);
  // head
  const head = new THREE.Group(); head.position.y = 0.73; torso.add(head);
  const face = new THREE.Group(); face.position.set(0, 0.0, 0.0); head.add(face);
  const headSkin = skin.clone(); headSkin.vertexColors = true; M(g.head, headSkin, face);
  if (st.head !== 'balaclava') {
    const br = M(g.noseBridge, skin, face, 0, 0.0, 0.1); br.rotation.x = 0.35;
    M(g.noseTip, skin, face, 0, -0.02, 0.109).scale.set(1.1, 0.9, 1);
    for (const sx of [-1, 1]) M(g.noseWing, skin, face, sx * 0.012, -0.024, 0.101);
  }
  for (const s of [-1, 1]) {
    M(g.eye, eyeW, face, s * 0.033, 0.016, 0.084);
    const ir = new THREE.Mesh(g.iris, irisM); ir.position.set(s * 0.033, 0.016, 0.0953); face.add(ir);
    { const cl = new THREE.Mesh(new THREE.CircleGeometry(0.0014, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); cl.position.set(s * 0.033 + 0.0019, 0.0178, 0.0957); face.add(cl); } // a tiny catch-light so the eyes look wet and alive
    const pu = new THREE.Mesh(g.pupil, pupilM); pu.position.set(s * 0.033, 0.016, 0.0956); face.add(pu);
    const hl = new THREE.Mesh(g.glint, glintM); hl.position.set(s * 0.033 + 0.0025, 0.0185, 0.0958); face.add(hl);
    const lid = M(g.lid, skin, face, s * 0.033, 0.0175, 0.0842); lid.rotation.x = -0.35; lids.push(lid);
    const br = M(g.brow, hairM, face, s * 0.037, 0.039, 0.094); br.rotation.set(0, s * 0.15, Math.PI / 2 + s * 0.12); br.userData.side = s; br.userData.y0 = 0.039; brows.push(br);
    const ear = M(g.ear, skin, face, s * 0.094, 0.0, -0.008); ear.rotation.y = s * 0.3;
    // a curled rim along the top and back of the ear, a darker hollow inside and a soft lobe
    { const rim = M(new THREE.TorusGeometry(0.017, 0.0042, 6, 16, Math.PI * 1.25), skin, ear, s * 0.004, 0.003, -0.001); rim.rotation.set(0, s > 0 ? Math.PI / 2 : -Math.PI / 2, -0.45); rim.scale.set(0.8, 1.35, 1);
      const bowl = M(new THREE.SphereGeometry(0.009, 10, 8), mat(new THREE.Color(skinC).multiplyScalar(0.62), { roughness: 0.7 }), ear, s * 0.004, 0.0, 0.002); bowl.scale.set(0.35, 1.1, 0.8);
      const lobe = M(new THREE.SphereGeometry(0.0065, 10, 8), skin, ear, s * 0.001, -0.022, 0.0); lobe.scale.set(0.6, 1, 0.9); }
  }
  if (st.head !== 'balaclava') M(g.lip, lipM, face, 0, -0.052, 0.088).rotation.x = -0.15;
  if (st.head === 'balaclava') {
    M(g.balaclava, mat('#2a2f36', { map: tex.fabric('#2a2f36', 'bala'), roughness: 0.95 }), face, 0, -0.005, 0.003);
    const top = M(g.hair, mat('#2a2f36', { roughness: 0.95 }), face, 0, 0.032, -0.002); top.scale.set(1.04, 1.12, 1.1);
    M(g.goggleBand, mat('#20252b', { roughness: 0.7, side: THREE.DoubleSide }), face, 0, 0.074, -0.004).rotation.x = 0.12;
    for (const s of [-1, 1]) { const l = M(g.goggleLens, mat('#1b2a33', { roughness: 0.05, metalness: 0.6, emissive: '#0d3a40', emissiveIntensity: 0.4 }), face, s * 0.035, 0.078, 0.086); l.rotation.x = -0.5; }
  } else {
    const hr = M(g.hair, hairM, face, 0, 0.03, -0.008); hr.scale.set(1.0, 1.08, 1.06);
    // (no separate sideburns: they read as dark bars at a distance)
    if (seed % 3 !== 1) { const bm = mat(HAIR[seed % HAIR.length], { roughness: 1, transparent: true, opacity: seed % 3 === 0 ? 0.92 : 0.38 }); M(g.beard, bm, face, 0, 0, 0.002); }
  }
  if (st.head === 'helmet') {
    M(g.helmet, vest, face, 0, 0.022, -0.006);
    M(g.helmetRim, gunD, face, 0, 0.022, -0.006).rotation.x = Math.PI / 2;
    { // a dark elastic band round the helmet shell with a green light-stick tucked under it at the back
      const band = M(new THREE.TorusGeometry(0.118, 0.006, 6, 32), mat('#1a1c1f', { roughness: 0.8 }), face, 0, 0.06, -0.006); band.rotation.x = Math.PI / 2 + 0.12; band.scale.set(1, 1.12, 1);
      const stick = M(new THREE.CapsuleGeometry(0.006, 0.05, 3, 6), new THREE.MeshBasicMaterial({ color: 0x6fe08a }), face, 0.035, 0.07, -0.118); stick.rotation.set(0.3, 0, 1.3); }
    const n = M(g.nvg, gunD, face, 0, 0.1, 0.11); n.rotation.x = Math.PI / 2;
    const strap = M(new THREE.TorusGeometry(0.085, 0.006, 6, 24, Math.PI), gunD, face, 0, -0.035, -0.01); strap.rotation.set(0, Math.PI / 2, Math.PI);
    // side rails, a counterweight pouch at the back, a patch panel on top, side straps meeting a chin cup
    for (const sx of [-1, 1]) {
      const rail = M(new THREE.TorusGeometry(0.128, 0.006, 5, 16, 1.0), gunD, face, 0, 0.045, -0.006); rail.rotation.set(Math.PI / 2, 0, sx > 0 ? -0.5 : Math.PI - 0.5); rail.scale.set(0.99, 1, 1.09);
      for (const zz of [-0.03, 0.03]) M(new THREE.CylinderGeometry(0.004, 0.004, 0.006, 8), mat('#5a5f66', { metalness: 0.7, roughness: 0.35 }), face, sx * 0.126, 0.045, zz).rotation.z = Math.PI / 2;
      const ys = M(new THREE.CapsuleGeometry(0.0045, 0.07, 3, 6), gunD, face, sx * 0.1, -0.02, 0.025); ys.rotation.set(0.5, 0, sx * 0.25);
    }
    const cw = M(new THREE.CapsuleGeometry(0.03, 0.05, 4, 10), vest, face, 0, 0.03, -0.128); cw.rotation.z = Math.PI / 2; cw.scale.set(0.7, 1, 0.5);
    const patch = M(new THREE.SphereGeometry(0.05, 16, 8, 0, Math.PI * 2, 0, 0.5), mat(new THREE.Color(st.vest).multiplyScalar(0.8), { roughness: 0.95 }), face, 0, 0.026, -0.02); patch.scale.set(1.25, 1.2, 1.1);
    const chin = M(new THREE.SphereGeometry(0.018, 10, 8), gunD, face, 0, -0.098, 0.07); chin.scale.set(1.4, 0.7, 0.9);
  } else if (st.head === 'cap') {
    M(g.capCrown, vest, face, 0, 0.03, -0.004);
    M(g.capBill, vest, face, 0, 0.052, 0.09).rotation.x = 0.12;
    M(new THREE.SphereGeometry(0.014, 10, 8), acc, face, 0, 0.1, 0.098).scale.set(1.2, 1, 0.4);
  }
  if (st.boss) { // Vale himself: silver at the temples and a gold watch chain looped across the front of his jacket to a pocket
    const silver = mat('#b8bcc0', { roughness: 0.8 });
    for (const sx of [-1, 1]) { const t = M(new THREE.SphereGeometry(0.03, 10, 8), silver, face, sx * 0.09, 0.03, -0.01); t.scale.set(0.35, 1, 0.9); }
    const pts = []; for (let k = 0; k <= 16; k++) { const u = k / 16; pts.push(new THREE.Vector3(-0.07 + u * 0.15, 0.27 - Math.sin(u * Math.PI) * 0.035, 0.15 + Math.sin(u * Math.PI) * 0.006)); }
    M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.0022, 5, false), mat('#d4a84a', { metalness: 0.95, roughness: 0.25 }), torso);
    M(new THREE.SphereGeometry(0.005, 8, 6), mat('#d4a84a', { metalness: 0.95, roughness: 0.25 }), torso, 0.0, 0.236, 0.156); }
  if (st.tie) { // the earpiece's clear coiled tube running from behind the right ear down into the collar
    const pts = []; for (let k = 0; k <= 70; k++) { const t = k / 70, coil = t > 0.25 && t < 0.75 ? 0.006 : 0.0, a = t * Math.PI * 2 * 10;
      pts.push(new THREE.Vector3(0.098 - t * 0.024 + Math.cos(a) * coil, -0.012 - t * 0.16, -0.012 - t * 0.022 + Math.sin(a) * coil)); }
    M(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 180, 0.0016, 5, false), new THREE.MeshStandardMaterial({ color: 0xdfe6ea, transparent: true, opacity: 0.55, roughness: 0.1, metalness: 0.1 }), head); }
  H(g.hitHead, 'head', head, 0, 0.01, 0);
  // arms
  function arm(side) {
    const sh = new THREE.Group(); sh.position.set(side * 0.215, 0.46, -0.01); torso.add(sh);
    M(g.deltoid, st.noVest ? suit : vest, sh, 0, -0.01, 0);
    M(g.upper, suit, sh);
    if (side < 0 && st.hood) { // snow guards: a hand warmer pocket flap on the left sleeve and a reflective strip round the upper arm
      const rs = M(new THREE.CylinderGeometry(0.069, 0.068, 0.018, 20, 1, true), mat('#c8ccd0', { metalness: 0.5, roughness: 0.25, side: THREE.DoubleSide }), sh, 0, -0.15, 0); }
    if (st.head === 'cap' && !st.tie) { // officer's shoulder boards: a stiff strap along the top of the shoulder, buttoned at the collar end, with two small pips in the unit colour
      const bd = M(new THREE.CapsuleGeometry(0.022, 0.1, 4, 10), mat(new THREE.Color(st.suit).multiplyScalar(0.75), { roughness: 0.8 }), sh, -side * 0.02, 0.058, 0); bd.rotation.z = Math.PI / 2; bd.scale.set(1, 1, 0.38);
      M(new THREE.SphereGeometry(0.008, 8, 6), mat('#9a9ea4', { metalness: 0.8, roughness: 0.3 }), sh, -side * 0.085, 0.066, 0);
      for (const o of [0.0, 0.03]) M(new THREE.SphereGeometry(0.0065, 8, 6), mat(st.accent, { metalness: 0.7, roughness: 0.35 }), sh, -side * 0.035 + side * o, 0.067, 0).scale.set(1, 0.5, 1); }
    if (side > 0 && !st.noVest) { // a round unit patch on the right sleeve: a dark stitched rim round a disc in the unit colour, with a small chevron
      const pg = new THREE.Group(); pg.position.set(0.066, -0.075, 0.0); pg.rotation.set(0, Math.PI / 2, 0); sh.add(pg);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.004, 20), mat(new THREE.Color(st.vest).multiplyScalar(0.7), { roughness: 0.9 })); disc.rotation.x = Math.PI / 2; pg.add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.0028, 5, 22), mat('#1a1d21', { roughness: 0.9 })); rim.position.z = 0.002; pg.add(rim);
      const chev = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0028, 4, 10, Math.PI * 0.9), mat(st.accent, { roughness: 0.6 })); chev.rotation.z = Math.PI * 1.05; chev.position.set(0, 0.006, 0.0032); pg.add(chev); }
    if (side < 0 && !st.tie) { const b = M(new THREE.CylinderGeometry(0.069, 0.067, 0.05, 20, 1, true), mat(st.accent, { roughness: 0.5, side: THREE.DoubleSide }), sh, 0, -0.1, 0); }
    const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
    M(g.elbow, suit, el);
    M(g.fore, suit, el);
    if (!st.noVest) { // elbow pad on a strap
      const ep = M(new THREE.SphereGeometry(0.05, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), vest, el, 0, 0.005, -0.03); ep.rotation.x = -Math.PI / 2; ep.scale.set(1, 1, 0.45);
      const es = M(new THREE.TorusGeometry(0.052, 0.006, 5, 20), gunD, el, 0, -0.035, 0); es.rotation.x = Math.PI / 2; }
    if (styleName.startsWith('desert') && !st.tie) { // sleeves rolled to the forearm, with bare skin below
      const roll = M(new THREE.TorusGeometry(0.047, 0.014, 8, 22), suit, el, 0, -0.12, 0); roll.rotation.x = Math.PI / 2;
      const roll2 = M(new THREE.TorusGeometry(0.045, 0.011, 8, 22), suit, el, 0, -0.1, 0); roll2.rotation.x = Math.PI / 2; }
    // two soft folds where the sleeve bunches at the inside of the elbow
    for (const [yy, rr] of [[0.03, 0.054], [0.0, 0.052]]) { const fo = M(new THREE.TorusGeometry(rr, 0.005, 5, 18, Math.PI * 0.9), suit, el, 0, yy, 0.004); fo.rotation.set(Math.PI / 2, 0, Math.PI * 0.05); }
    const wr = new THREE.Group(); wr.position.y = -0.255; el.add(wr);
    M(g.cuff, glove, wr, 0, 0.02, 0);
    if (st.tie) { // a white shirt cuff showing past the jacket sleeve, with a small cufflink
      const sc = M(new THREE.CylinderGeometry(0.041, 0.043, 0.03, 18, 1, true), mat('#ece8e0', { roughness: 0.6, side: THREE.DoubleSide }), wr, 0, 0.045, 0);
      M(new THREE.SphereGeometry(0.006, 8, 6), mat('#c9a24a', { metalness: 0.9, roughness: 0.3 }), wr, side * 0.038, 0.045, 0.012); }
    if (st.tie && side < 0) { // a slim dress watch on the left wrist: a leather strap, a round steel case and a pale dial with a crown
      const band = M(new THREE.TorusGeometry(0.037, 0.0045, 6, 22), mat('#2a1a12', { roughness: 0.7 }), wr, 0, 0.022, 0); band.rotation.x = Math.PI / 2; band.scale.set(1, 1.15, 1);
      const cs = M(new THREE.CylinderGeometry(0.012, 0.012, 0.005, 20), mat('#c8ccd0', { metalness: 0.95, roughness: 0.2 }), wr, 0, 0.022, 0.039); cs.rotation.x = Math.PI / 2;
      const dial = M(new THREE.CircleGeometry(0.0098, 20), mat('#ece6d8', { roughness: 0.3 }), wr, 0, 0.022, 0.0418);
      M(new THREE.CylinderGeometry(0.0016, 0.0016, 0.004, 6), mat('#c8ccd0', { metalness: 0.95, roughness: 0.2 }), wr, 0.013, 0.022, 0.039).rotation.z = Math.PI / 2; }
    M(g.palm, glove, wr, 0, -0.045, 0.004);
    { const kb = M(new THREE.CapsuleGeometry(0.008, 0.05, 3, 8), glove, wr, 0, -0.072, 0.016); kb.rotation.z = Math.PI / 2; kb.scale.set(1, 1, 0.8); // knuckle ridge
      const cuff = M(new THREE.CylinderGeometry(0.036, 0.04, 0.028, 16, 1, true), glove, wr, 0, -0.006, 0.0); cuff.material = glove; cuff.scale.set(1, 1, 0.75); }
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Group(); f.position.set(-0.024 + i * 0.016, -0.075, 0.01); wr.add(f);
      const a = M(g.finger, glove, f, 0, -0.012, 0); const k = new THREE.Group(); k.position.y = -0.03; k.rotation.x = 1.3; f.add(k); M(g.finger, glove, k, 0, -0.012, 0).scale.set(0.95, 0.85, 0.95);
      f.rotation.x = 1.0;
    }
    const th = M(g.thumb, glove, wr, side * -0.032, -0.05, 0.022); th.rotation.set(0.6, 0, side * 0.7);
    H(g.hitLimb, 'arm', sh, 0, -0.22, 0);
    return { sh, el, wr };
  }
  const aL = arm(-1), aR = arm(1);
  function leg(side) {
    const th = new THREE.Group(); th.position.set(side * 0.098, -0.03, 0); hips.add(th);
    M(g.thigh, pants, th);
    const pk = M(g.pouch, pants, th, side * 0.085, -0.2, 0.01); pk.rotation.y = side * Math.PI / 2; pk.scale.set(1.1, 1.3, 0.8);
    { // the cargo pocket's flap folded over its top, with a button, and a seam down the outside of the leg
      const flap = M(new THREE.CapsuleGeometry(0.022, 0.05, 4, 10), mat(new THREE.Color(st.pants).multiplyScalar(0.85), { roughness: 0.9 }), th, side * 0.097, -0.155, 0.01); flap.rotation.set(0, side * Math.PI / 2, Math.PI / 2); flap.scale.set(1, 1.05, 0.35);
      M(new THREE.SphereGeometry(0.006, 8, 6), mat('#2a2c2f', { roughness: 0.5 }), th, side * 0.104, -0.163, 0.01);
      const seam = M(new THREE.CapsuleGeometry(0.0018, 0.36, 2, 4), mat(new THREE.Color(st.pants).multiplyScalar(0.7), { roughness: 0.9 }), th, side * 0.093, -0.22, -0.035); seam.rotation.z = side * 0.04; }
    if (side > 0 && !st.noVest) { // drop-leg holster: two thigh straps, the shell and a pistol grip standing out of it
      for (const y of [-0.1, -0.24]) { const sp = M(new THREE.TorusGeometry(0.104 - (y < -0.2 ? 0.012 : 0), 0.008, 6, 24), gunD, th, 0, y, 0); sp.rotation.x = Math.PI / 2; }
      const hs = M(new THREE.CapsuleGeometry(0.036, 0.13, 4, 10), gunD, th, 0.1, -0.17, 0.02); hs.scale.set(0.55, 1, 1); hs.rotation.x = -0.12;
      const gp = M(new THREE.CapsuleGeometry(0.018, 0.045, 4, 8), mat('#1a1c1f', { roughness: 0.6 }), th, 0.1, -0.045, -0.012); gp.rotation.x = -0.4; gp.scale.set(0.8, 1, 1.2);
    }
    const kn = new THREE.Group(); kn.position.y = -0.44; th.add(kn);
    M(g.knee, pants, kn);
    if (!st.tie) { const kp = M(g.kneePad, vest, kn, 0, 0.0, 0.035); kp.rotation.x = Math.PI / 2; }
    M(g.calf, pants, kn);
    const an = new THREE.Group(); an.position.y = -0.43; kn.add(an);
    if (st.tie) { // polished dress shoes under a trouser cuff
      const cuff = M(new THREE.CylinderGeometry(0.058, 0.062, 0.05, 18, 1, true), pants, an, 0, 0.05, 0.0); cuff.material.side = THREE.DoubleSide;
      const sh = M(g.boot, shoeM, an, 0, -0.02, 0.045); sh.scale.set(0.92, 0.72, 1.02);
      M(g.sole, gunD, an, 0, -0.045, 0.045).scale.set(0.95, 1, 1.02);
    } else {
      M(g.bootShaft, boot, an, 0, 0.1, 0);
      M(g.boot, boot, an, 0, -0.02, 0.045);
      M(g.sole, gunD, an, 0, -0.045, 0.045);
      for (let i = 0; i < 4; i++) { const lc = M(laceG, laceM, an, 0, 0.02 + i * 0.035, 0.05 + (i === 0 ? 0.035 : 0)); lc.rotation.z = Math.PI / 2; } // laces across the front
    }
    H(g.hitLimb, 'leg', th, 0, -0.38, 0);
    return { th, kn, an };
  }
  const lL = leg(-1), lR = leg(1);
  // rifle, positioned in torso space; hands are placed on it by IK every frame
  const gun = new THREE.Group(); torso.add(gun);
  const rc = M(g.receiver, gunM, gun, 0, 0, 0); rc.rotation.x = Math.PI / 2; rc.scale.set(0.9, 1, 1.25);
  const hg = M(g.handguard, gunD, gun, 0, 0.004, 0.15); hg.rotation.x = -Math.PI / 2;
  for (let i = 0; i < 4; i++) { const r = M(new THREE.TorusGeometry(0.025, 0.004, 6, 14), gunM, gun, 0, 0.004, 0.18 + i * 0.035); }
  const br = M(g.barrel, gunM, gun, 0, 0.006, 0.4); br.rotation.x = Math.PI / 2;
  { // a curved magazine and a canvas sling hanging under the rifle
    const mc = new THREE.Shape(); mc.moveTo(-0.022, 0); mc.lineTo(0.022, 0); mc.quadraticCurveTo(0.03, -0.09, 0.055, -0.15); mc.lineTo(0.012, -0.16); mc.quadraticCurveTo(-0.008, -0.09, -0.022, 0);
    const mg = new THREE.ExtrudeGeometry(mc, { depth: 0.026, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 2, curveSegments: 8 }); mg.translate(0, 0, -0.013); mg.rotateY(Math.PI / 2);
    M(mg, gunD, gun, 0, -0.03, 0.06);
    const slingM = mat(st.vest, { roughness: 0.95 });
    const sc = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0.028, -0.02, 0.28), new THREE.Vector3(0.05, -0.2, 0.02), new THREE.Vector3(0.03, -0.03, -0.32));
    const sl = new THREE.Mesh(new THREE.TubeGeometry(sc, 20, 0.008, 5), slingM); sl.scale.set(1, 1, 1); gun.add(sl);
  }
  M(g.grip, gunD, gun, 0, -0.06, -0.06).rotation.x = -0.35;
  M(g.stock, gunD, gun, 0, -0.012, -0.24).rotation.x = Math.PI / 2 + 0.08;
  { // a rubber butt pad on the stock, a hooded front sight post near the muzzle and a small aperture rear sight on the receiver
    const pad = M(new THREE.CapsuleGeometry(0.022, 0.05, 4, 10), mat('#121314', { roughness: 0.95 }), gun, 0, -0.02, -0.335); pad.scale.set(0.75, 1, 0.35);
    M(new THREE.CylinderGeometry(0.003, 0.004, 0.04, 6), gunM, gun, 0, 0.038, 0.36);
    const hood = M(new THREE.TorusGeometry(0.012, 0.003, 5, 12, Math.PI), gunM, gun, 0, 0.042, 0.36); hood.rotation.y = Math.PI / 2;
    const rear = M(new THREE.TorusGeometry(0.009, 0.0035, 6, 14), gunM, gun, 0, 0.05, -0.06); M(new THREE.CylinderGeometry(0.004, 0.005, 0.025, 6), gunM, gun, 0, 0.034, -0.06); }
  const op = M(g.optic, gunD, gun, 0, 0.05, 0.0); op.rotation.x = Math.PI / 2;
  gun.userData.rGrip = new THREE.Vector3(0, -0.07, -0.065);
  gun.userData.lGrip = new THREE.Vector3(0, -0.035, 0.2);
  const flash = new THREE.Mesh(g.flash, new THREE.MeshBasicMaterial({ map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  flash.position.set(0, 0.006, 0.52); flash.visible = false; gun.add(flash);
  const flash2 = flash.clone(); flash2.rotation.y = Math.PI / 2; flash.add(flash2);
  // no two guards built quite the same: height, build and gear vary
  const rnd = k => { const x = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const tall = 0.94 + rnd(1) * 0.12, broad = 0.93 + rnd(2) * 0.15;
  body.scale.set(broad, tall, 0.96 + (broad - 1) * 0.6);
  if (st.hood && rnd(3) > 0.35) { // knitted scarf wound round the neck, one tail hanging
    const sc = mat(['#7a2a2a', '#2f4f6f', '#5a5a32', '#444a52'][seed % 4], { map: tex.fabric(['#7a2a2a', '#2f4f6f', '#5a5a32', '#444a52'][seed % 4], 'scarf' + seed % 4), roughness: 1 });
    const w = M(new THREE.TorusGeometry(0.08, 0.035, 10, 24), sc, torso, 0, 0.6, 0.005); w.rotation.x = Math.PI / 2 - 0.1; w.scale.set(1.05, 1, 0.9);
    const tail = M(new THREE.CapsuleGeometry(0.03, 0.2, 4, 10), sc, torso, 0.05, 0.48, 0.13); tail.scale.set(1.2, 1, 0.45); tail.rotation.z = 0.12;
  }
  if (st.dust) { // against the quarry dust: a sand-coloured gaiter, pulled up over the nose on some, pushed down round the neck on others
    const gc = ['#b9a27c', '#a08a68', '#c2ae8a'][seed % 3], gm = mat(gc, { map: tex.fabric(gc, 'gaiter' + seed % 3), roughness: 1, side: THREE.DoubleSide });
    const up = rnd(6) > 0.45;
    const prof = (up ? [[0.066, -0.075], [0.08, -0.05], [0.087, -0.02], [0.085, 0.0], [0.078, 0.012], [0.072, 0.016]] : [[0.07, -0.03], [0.083, -0.015], [0.088, 0.0], [0.083, 0.016], [0.074, 0.024]]).map(q => new THREE.Vector2(q[0], q[1]));
    const ga = M(new THREE.LatheGeometry(prof, 26), gm, up ? face : torso, 0, up ? -0.035 : 0.6, up ? 0.012 : 0.004);
    ga.scale.set(1.02, 1, up ? 1.16 : 1);
    const f = M(new THREE.TorusGeometry(up ? 0.084 : 0.086, 0.0035, 5, 26), gm, ga, 0, up ? -0.035 : -0.006, 0); f.rotation.x = Math.PI / 2;
  }
  if (!st.noVest && rnd(4) > 0.5) { // a mag pouch or grenade on the belt, a knife on the thigh
    const kn = M(new THREE.CapsuleGeometry(0.015, 0.12, 4, 8), gunD, hips, -0.17, -0.12, 0.02); kn.rotation.z = 0.1;
  }
  if (st.head === 'cap' && rnd(5) > 0.5) { const g2 = M(new THREE.CapsuleGeometry(0.008, 0.05, 3, 6), mat('#202020', { roughness: 0.2, metalness: 0.4 }), face, 0, 0.018, 0.103); g2.rotation.z = Math.PI / 2; } // glasses bar
  return { root, body, hips, torso, head, aL, aR, lL, lR, gun, flash, hit, tall, lids, brows };
}

// ---------------------------------------------------------------- two-bone arm IK
const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _u = new THREE.Vector3(), _e = new THREE.Vector3(), _f = new THREE.Vector3();
// target and pole are in the arm's parent (torso) space
export function armIK(arm, target, pole, a = 0.29, b = 0.3) {
  const S = arm.sh.position;
  _d.subVectors(target, S); let dist = _d.length(); _d.normalize();
  dist = Math.max(0.12, Math.min(a + b - 0.002, dist));
  const cosA = Math.max(-1, Math.min(1, (a * a + dist * dist - b * b) / (2 * a * dist)));
  const alpha = Math.acos(cosA);
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  _u.copy(_d).multiplyScalar(Math.cos(alpha)).addScaledVector(_p, Math.sin(alpha)).normalize();
  _e.copy(S).addScaledVector(_u, a);
  _f.subVectors(target, _e).normalize();
  _y.copy(_u).negate();
  _z.copy(_f).addScaledVector(_u, -_f.dot(_u)); if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1); _z.normalize();
  _x.crossVectors(_y, _z).normalize();
  _m.makeBasis(_x, _y, _z); arm.sh.quaternion.setFromRotationMatrix(_m);
  const cosE = Math.max(-1, Math.min(1, (a * a + b * b - dist * dist) / (2 * a * b)));
  arm.el.rotation.set(-(Math.PI - Math.acos(cosE)), 0, 0);
}
