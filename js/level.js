import * as THREE from 'three';
import { noisy, setWet, setCaustics, tickCaustics, setRim } from './noise.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { tex } from './tex.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

// ---------------------------------------------------------------- collision world
export class World {
  constructor(scene) {
    this.scene = scene; this.boxes = []; this.circles = []; this.rayMeshes = []; this.lamps = [];
    this.proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    this.proxyGeo = new THREE.BoxGeometry(1, 1, 1);
    this.cylGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
  }
  box(cx, cz, w, d, h, y0 = 0, opts = {}) {
    const b = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, y0, y1: y0 + h, see: opts.see !== false };
    this.boxes.push(b);
    if (opts.ray !== false) {
      const m = new THREE.Mesh(this.proxyGeo, this.proxyMat); m.scale.set(w, h, d); m.position.set(cx, y0 + h / 2, cz);
      m.userData.surface = opts.surface || 'hard'; m.updateMatrixWorld(); this.rayMeshes.push(m); this.scene.add(m);
    }
    return b;
  }
  circle(x, z, r, h, y0 = 0, opts = {}) {
    const c = { x, z, r, y0, y1: y0 + h, see: opts.see !== false }; this.circles.push(c);
    if (opts.ray !== false) {
      const m = new THREE.Mesh(this.cylGeo, this.proxyMat); m.scale.set(r, h, r); m.position.set(x, y0 + h / 2, z);
      m.userData.surface = opts.surface || 'hard'; m.updateMatrixWorld(); this.rayMeshes.push(m); this.scene.add(m);
    }
    return c;
  }
  collide(p, r, h = 1.7) {
    for (let it = 0; it < 2; it++) {
      for (const b of this.boxes) {
        if (p.y > b.y1 - 0.35 || p.y + h < b.y0) continue;
        const cx = Math.max(b.x0, Math.min(p.x, b.x1)), cz = Math.max(b.z0, Math.min(p.z, b.z1));
        const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          if (d2 > 1e-8) { const d = Math.sqrt(d2), k = (r - d) / d; p.x += dx * k; p.z += dz * k; }
          else { // centre inside: push out the shortest way
            const l = p.x - b.x0, rr = b.x1 - p.x, t = p.z - b.z0, bo = b.z1 - p.z, m = Math.min(l, rr, t, bo);
            if (m === l) p.x = b.x0 - r; else if (m === rr) p.x = b.x1 + r; else if (m === t) p.z = b.z0 - r; else p.z = b.z1 + r;
          }
        }
      }
      for (const c of this.circles) {
        if (p.y > c.y1 - 0.35 || p.y + h < c.y0) continue;
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), m = c.r + r;
        if (d < m && d > 1e-5) { p.x = c.x + dx / d * m; p.z = c.z + dz / d * m; }
      }
    }
    p.x = Math.max(this.bounds[0], Math.min(this.bounds[1], p.x));
    p.z = Math.max(this.bounds[2], Math.min(this.bounds[3], p.z));
  }
  los(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    for (const b of this.boxes) {
      if (!b.see) continue;
      let t0 = 0, t1 = 1;
      const sl = (o, d, lo, hi) => { if (Math.abs(d) < 1e-9) return o >= lo && o <= hi; let u = (lo - o) / d, v = (hi - o) / d; if (u > v) [u, v] = [v, u]; t0 = Math.max(t0, u); t1 = Math.min(t1, v); return t0 <= t1; };
      if (sl(ax, dx, b.x0, b.x1) && sl(az, dz, b.z0, b.z1) && sl(ay, dy, b.y0, b.y1)) return false;
    }
    for (const c of this.circles) {
      if (!c.see) continue;
      const fx = ax - c.x, fz = az - c.z, A = dx * dx + dz * dz; if (A < 1e-9) continue;
      const B = 2 * (fx * dx + fz * dz), C = fx * fx + fz * fz - c.r * c.r, disc = B * B - 4 * A * C;
      if (disc < 0) continue;
      const t = (-B - Math.sqrt(disc)) / (2 * A);
      if (t >= 0 && t <= 1) { const y = ay + dy * t; if (y >= c.y0 && y <= c.y1) return false; }
    }
    return true;
  }
  lightAt(p) { for (const l of this.lamps) if (Math.hypot(p.x - l.x, p.z - l.z) < l.r) return true; return false; }
}

// ---------------------------------------------------------------- shared materials
function M(c, o = {}) { return noisy(new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.8 }, o)), { scale: 1.3, amt: 0.09, rough: 0.1, normal: 0.16 }); }
const S = THREE.SRGBColorSpace;

// ---------------------------------------------------------------- level builder
export const LOW_END = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
export class Level {
  // planar reflection (Update 124, Full graphics only): a mirrored camera renders the scene above the water at half
  // resolution every other frame, and the water blends that picture in by viewing angle (more at a glance, less looking
  // straight down), bent by the waves. Phones keep the cheaper sky reflection the water already had.
  reflectWater(water, key) {
    const g = this.game; if (!g.hq || !g.reflectors) return;
    const w = Math.max(256, Math.floor(innerWidth * 0.5)), h = Math.max(256, Math.floor(innerHeight * 0.5));
    const rf = new Reflector(water.geometry, { textureWidth: w, textureHeight: h, clipBias: 0.003, multisample: 0 });
    rf.position.copy(water.position); rf.quaternion.copy(water.quaternion); rf.updateMatrixWorld(true);
    rf.userData.water = water; g.reflectors.push(rf);
    const U = { tRefl: { value: rf.getRenderTarget().texture }, uRM: { value: rf.material.uniforms.textureMatrix.value } };
    const prev = water.material.onBeforeCompile;
    water.material.onBeforeCompile = (sh, r) => {
      if (prev) prev(sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'uniform mat4 uRM;\nvarying vec4 vReflUv;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvReflUv = uRM * vec4(position, 1.0);');
      sh.fragmentShader = 'uniform sampler2D tRefl;\nvarying vec4 vReflUv;\n' + sh.fragmentShader.replace('#include <tonemapping_fragment>', `{
        vec4 ru = vReflUv; ru.xy += normal.xy * 0.035 * ru.w;
        vec3 reflC = texture2DProj(tRefl, ru).rgb;
        float fres = 0.12 + 0.7 * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, reflC, fres);
      }
      #include <tonemapping_fragment>`);
    };
    water.material.customProgramCacheKey = () => 'reflwater-' + key;
    water.material.needsUpdate = true;
  }
  // volumetric fog in the lamp beams (Update 127): each beam is brightest along its axis and near the lamp, fades out at
  // its soft edges and toward the ground, has slow drifting wisps of mist inside it, and thins away as you walk into it so
  // it never hides a guard standing under the lamp. One shared shader, cheap enough for phones.
  static beamMat() {
    if (Level._beam) return Level._beam;
    Level._beamT = { value: 0 };
    Level._beam = new THREE.ShaderMaterial({
      uniforms: { uT: Level._beamT, uCol: { value: new THREE.Color(0xffc27a) } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying vec3 vW; varying vec3 vN; varying float vH; varying vec3 vV;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
          vH = uv.y; vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform float uT; uniform vec3 uCol; varying vec3 vW; varying vec3 vN; varying float vH; varying vec3 vV;
        float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float n3(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
        void main() {
          float d = length(vV); vec3 v = vV / d;
          float core = pow(abs(dot(normalize(vN), v)), 1.6); // looking through the middle of the beam
          float top = pow(vH, 1.4) * 0.85 + 0.15;            // brighter near the lamp
          float wisp = 0.55 + 0.9 * n3(vW * 0.9 + vec3(uT * 0.25, -uT * 0.12, uT * 0.18)) * n3(vW * 0.45 - vec3(0.0, uT * 0.08, 0.0));
          float near = smoothstep(1.0, 5.0, d);              // thin out when you are inside or right next to it
          float a = core * top * wisp * near * 0.13;
          gl_FragColor = vec4(uCol * a, a);
        }`
    });
    return Level._beam;
  }
  constructor(game, mission) {
    this.game = game; this.mission = mission; mission.id = mission.id || 'm';
    this.scene = game.scene; this.world = new World(this.scene);
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.cams = []; this.panels = []; this.uses = []; this.pickups = []; this.spawns = []; this.reinf = []; this.anim = [];
    this.mats = {
      ribs: M('#b8c0c8', { map: tex.ribs(), roughness: 0.55, metalness: 0.35 }),
      ribsDark: M('#5a6672', { map: tex.ribs(), roughness: 0.55, metalness: 0.35 }),
      concrete: M('#ffffff', { map: tex.concrete(), roughness: 0.95 }),
      metal: M('#9aa3ad', { map: tex.metal(), roughness: 0.4, metalness: 0.7 }),
      dark: M('#2a2f36', { roughness: 0.5, metalness: 0.5 }),
      wood: M('#ffffff', { map: tex.wood(), roughness: 0.85 }),
      red: M('#b8322a', { roughness: 0.5 }),
      yellow: M('#e3b23c', { roughness: 0.5 }),
      glass: M('#7fb7d9', { roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.45 }),
      glowWin: M('#ffd78a', { emissive: '#ffb347', emissiveIntensity: 1.2 }),
      snowCap: M('#f4f7fb', { roughness: 0.9 }),
      rubber: M('#1b1d20', { roughness: 0.9 })
    };
    this.geo = {
      rb: (w, h, d, r = 0.08) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.2, h / 2.2, d / 2.2))
    };
    this.world.bounds = mission.bounds;
  }
  add(mesh, cast = true, recv = true) { mesh.castShadow = cast; mesh.receiveShadow = recv; this.root.add(mesh); return mesh; }
  mesh(g, m, x, y, z, ry = 0, cast = true) { const me = new THREE.Mesh(g, m); me.position.set(x, y, z); me.rotation.y = ry; return this.add(me, cast); }
  // --- props
  ground(map, rep, col = '#ffffff', rough = 0.95, metal = 0) {
    const t = map.clone(); t.needsUpdate = true; t.repeat.set(rep, rep);
    const g = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), M(col, { map: t, roughness: rough, metalness: metal }));
    g.rotation.x = -Math.PI / 2; g.receiveShadow = true; this.root.add(g);
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), this.world.proxyMat); pm.rotation.x = -Math.PI / 2; pm.userData.surface = this.mission.snow ? 'snow' : 'ground'; pm.updateMatrixWorld();
    this.world.rayMeshes.push(pm); this.scene.add(pm);
  }
  hut(x, z, len, r, alongX, mat) {
    const g = new THREE.CylinderGeometry(r, r, len, 28, 1, false, 0, Math.PI);
    const me = new THREE.Mesh(g, mat || this.mats.ribs);
    me.rotation.z = Math.PI / 2; if (!alongX) { me.rotation.order = 'YXZ'; me.rotation.y = Math.PI / 2; }
    me.position.set(x, 0, z); this.add(me);
    const t = mat ? mat.map : this.mats.ribs.map; if (t) { t.repeat.set(len / 1.5, 3); }
    // footing and doors at both ends
    const base = this.mesh(this.geo.rb(alongX ? len + 0.3 : r * 2 + 0.3, 0.3, alongX ? r * 2 + 0.3 : len + 0.3, 0.1), this.mats.concrete, x, 0.15, z);
    for (const s of [-1, 1]) {
      const dx = alongX ? s * (len / 2 + 0.06) : 0, dz = alongX ? 0 : s * (len / 2 + 0.06);
      const door = this.mesh(this.geo.rb(1.3, 2.1, 0.12, 0.05), this.mats.dark, x + dx, 1.05, z + dz, alongX ? Math.PI / 2 : 0);
      const win = this.mesh(this.geo.rb(0.8, 0.55, 0.1, 0.05), this.game.mission.night ? this.mats.glowWin : this.mats.glass, x + dx + (alongX ? 0 : 1.6), 2.0, z + dz + (alongX ? 1.6 : 0), alongX ? Math.PI / 2 : 0);
      const lampY = r * 0.85;
      this.mesh(new THREE.SphereGeometry(0.12, 12, 8), M('#fff2c4', { emissive: '#ffd98a', emissiveIntensity: 2 }), x + dx * 1.02, lampY, z + dz * 1.02, 0, false);
    }
    if (this.mission.snow) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, len * 0.98, 28, 1, true, Math.PI * 0.32, Math.PI * 0.36), this.mats.snowCap);
      cap.rotation.copy(me.rotation); cap.position.copy(me.position); this.add(cap, false);
    }
    this.world.box(x, z, alongX ? len : r * 2, alongX ? r * 2 : len, r * 0.95);
    return { x, z, len, r, alongX };
  }
  building(x, z, w, d, h, wall, roofCol, opts = {}) {
    // walls sit on a stepped plinth, with corner columns, a pitched or arched roof, eaves,
    // a framed door under a curved canopy, downpipes and roof vents
    const trim = M('#5b636c', { roughness: 0.6, metalness: 0.3 });
    this.mesh(this.geo.rb(w + 0.5, 0.35, d + 0.5, 0.15), this.mats.concrete, x, 0.17, z);
    this.mesh(this.geo.rb(w, h, d, 0.25), wall, x, h / 2 + 0.2, z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const c = this.mesh(new THREE.CylinderGeometry(0.2, 0.24, h + 0.1, 16), trim, x + sx * (w / 2), h / 2 + 0.2, z + sz * (d / 2), 0, true);
      const cap = this.mesh(new THREE.SphereGeometry(0.22, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), trim, x + sx * (w / 2), h + 0.25, z + sz * (d / 2), 0, false);
    }
    // band along the top of the walls
    this.mesh(this.geo.rb(w + 0.3, 0.22, d + 0.3, 0.1), trim, x, h + 0.25, z, 0, false);
    const roofM = M(roofCol, { map: tex.ribs(), roughness: 0.5, metalness: 0.4 });
    if (opts.curved) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(d / 2 + 0.4, d / 2 + 0.4, w + 0.8, 40, 1, false, 0, Math.PI), roofM);
      c.rotation.z = Math.PI / 2; c.scale.set(1, 0.38, 1); c.position.set(x, h + 0.35, z); this.add(c);
      for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(d / 2 + 0.4, d / 2 + 0.4, 0.15, 40, 1, false, 0, Math.PI), trim); e.rotation.z = Math.PI / 2; e.scale.set(1, 0.38, 1); e.position.set(x + s * (w / 2 + 0.4), h + 0.35, z); this.add(e); }
    } else {
      const rise = Math.min(2.2, d * 0.32), ov = 0.6;
      const shp = new THREE.Shape(); shp.moveTo(-d / 2 - ov, 0); shp.quadraticCurveTo(-d / 4, rise * 0.62, 0, rise); shp.quadraticCurveTo(d / 4, rise * 0.62, d / 2 + ov, 0); shp.lineTo(d / 2 + ov - 0.15, -0.12); shp.quadraticCurveTo(d / 4, rise * 0.5, 0, rise - 0.15); shp.quadraticCurveTo(-d / 4, rise * 0.5, -d / 2 - ov + 0.15, -0.12); shp.closePath();
      const g = new THREE.ExtrudeGeometry(shp, { depth: w + ov * 2, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 3, curveSegments: 16 });
      g.translate(0, 0, -(w + ov * 2) / 2); g.rotateY(Math.PI / 2);
      const r = new THREE.Mesh(g, roofM); r.position.set(x, h + 0.36, z); this.add(r);
      // gable ends filled in
      const gs = new THREE.Shape(); gs.moveTo(-d / 2, 0); gs.quadraticCurveTo(-d / 4, rise * 0.5, 0, rise - 0.18); gs.quadraticCurveTo(d / 4, rise * 0.5, d / 2, 0); gs.closePath();
      for (const s of [-1, 1]) { const ge = new THREE.Mesh(new THREE.ShapeGeometry(gs, 12), wall); ge.position.set(x + s * (w / 2 + 0.01), h + 0.36, z); ge.rotation.y = s * Math.PI / 2; ge.material.side = THREE.DoubleSide; this.add(ge, false); }
      // roof vents
      for (let i = -1; i <= 1; i += 2) { const vx = x + i * w * 0.25; this.mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.6, 16), this.mats.metal, vx, h + rise + 0.45, z, 0, true); this.mesh(new THREE.SphereGeometry(0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), this.mats.metal, vx, h + rise + 0.72, z, 0, false); }
      if (this.mission.snow) { const sn = new THREE.Mesh(new THREE.ExtrudeGeometry(shp, { depth: w + ov * 2 - 0.2, bevelEnabled: false, curveSegments: 16 }), this.mats.snowCap); sn.geometry.translate(0, 0, -(w + ov * 2 - 0.2) / 2); sn.geometry.rotateY(Math.PI / 2); sn.scale.set(1, 1, 0.98); sn.position.set(x, h + 0.47, z); this.add(sn, false); }
      if (this.mission.snow) { // icicles hanging from both eaves
        const ic = new THREE.ConeGeometry(0.035, 1, 6); ic.rotateX(Math.PI); ic.translate(0, -0.5, 0);
        const im = new THREE.InstancedMesh(ic, new THREE.MeshStandardMaterial({ color: '#dff3ff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.85 }), 160); let n = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
        for (const sz of [-1, 1]) for (let t = -w / 2 - ov + 0.2; t < w / 2 + ov - 0.2 && n < 160; t += 0.28 + Math.random() * 0.25) { const len = 0.08 + Math.pow(Math.random(), 2) * 0.45; sc.set(1, len, 1); m4.compose(new THREE.Vector3(x + t, h + 0.34, z + sz * (d / 2 + ov - 0.05)), q, sc); im.setMatrixAt(n++, m4); }
        im.count = n; this.root.add(im);
      }
    }
    // windows with frames and sills on the long sides
    const winM = this.mission.night ? this.mats.glowWin : this.mats.glass;
    const n = Math.max(1, Math.floor(w / 3.2));
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
      if (opts.noWin && opts.noWin === s) continue;
      const wx = x - w / 2 + (i + 0.5) * (w / n); const wz = z + s * (d / 2 + 0.02);
      if (i === Math.floor(n / 2) && s === (opts.doorSide || 1)) {
        // door, frame and a curved canopy over it
        this.mesh(this.geo.rb(1.5, 2.3, 0.14, 0.06), trim, wx, 1.35, wz, 0, false);
        this.mesh(this.geo.rb(1.2, 2.1, 0.16, 0.05), M('#3a4048', { roughness: 0.5, metalness: 0.4 }), wx, 1.27, wz + s * 0.02, 0, false);
        this.mesh(new THREE.SphereGeometry(0.05, 10, 8), this.mats.metal, wx + 0.42, 1.25, wz + s * 0.12, 0, false);
        const can = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.9, 24, 1, false, 0, Math.PI), roofM); can.rotation.set(0, 0, Math.PI / 2); can.scale.set(1, 0.4, 1); can.position.set(wx, 2.65, wz + s * 0.45); this.add(can);
        continue;
      }
      this.mesh(this.geo.rb(1.6, 1.1, 0.1, 0.05), trim, wx, h * 0.62 + 0.2, wz, 0, false);
      this.mesh(this.geo.rb(1.4, 0.9, 0.14, 0.05), (i + s) % 3 === 0 ? this.mats.glass : winM, wx, h * 0.62 + 0.2, wz, 0, false);
      this.mesh(new THREE.CapsuleGeometry(0.06, 1.5, 4, 10), this.mats.concrete, wx, h * 0.62 - 0.38, wz + s * 0.08, 0, false).rotation.z = Math.PI / 2;
    }
    // downpipes
    for (const sx of [-1, 1]) this.mesh(new THREE.CylinderGeometry(0.06, 0.06, h, 10), this.mats.metal, x + sx * (w / 2 - 0.45), h / 2 + 0.2, z + (d / 2 + 0.1), 0, false);
    this.world.box(x, z, w + 0.4, d + 0.4, h + 0.6);
  }
  crate(x, z, s = 1.2, ry = 0, stack = 1) {
    // cover pieces: cable spools, sandbag walls and tarp-covered stacks, never bare boxes
    const v = (Math.abs(Math.round(x * 7 + z * 13)) + stack) % 3;
    const h = s * stack;
    if (this.mission.snow) { // a soft cap of snow on top
      const cg = new THREE.SphereGeometry(s * 0.55, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2); const cp = cg.attributes.position; for (let k = 0; k < cp.count; k++) cp.setY(k, cp.getY(k) * (0.25 + Math.sin(cp.getX(k) * 9) * 0.04));
      cg.computeVertexNormals(); const cap = new THREE.Mesh(cg, this.mats.snowCap); cap.position.set(x, h * (v === 1 ? 0.62 : 0.96), z); cap.scale.set(1.05, 1, 0.85); cap.rotation.y = ry; cap.receiveShadow = true; this.root.add(cap);
    }
    if (v === 0) { // cable spool lying on its side, maybe two
      for (let i = 0; i < stack; i++) {
        const g = new THREE.Group(); g.position.set(x, s * 0.5 + i * s * 0.95, z); g.rotation.y = ry + i * 0.5; this.root.add(g);
        for (const o of [-1, 1]) { const d = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.5, s * 0.5, 0.06, 28), this.mats.wood); d.rotation.z = Math.PI / 2; d.position.x = o * s * 0.42; d.castShadow = d.receiveShadow = true; g.add(d); }
        const core = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.36, s * 0.36, s * 0.8, 24), M(['#2a2d31', '#7a2a20', '#1f4a6a'][i % 3], { roughness: 0.6 })); core.rotation.z = Math.PI / 2; core.castShadow = true; g.add(core);
        for (let k = -3; k <= 3; k++) { const r = new THREE.Mesh(new THREE.TorusGeometry(s * 0.36, 0.018, 6, 24), core.material); r.rotation.y = Math.PI / 2; r.position.x = k * s * 0.1; g.add(r); }
        if (this.mission.snow) { const sn = new THREE.Mesh(new THREE.SphereGeometry(s * 0.5, 18, 6, 0, Math.PI * 2, 0, 0.55), this.mats.snowCap); sn.scale.set(0.85, 0.35, 0.12 * 8); sn.position.y = s * 0.34; g.add(sn); }
      }
    } else if (v === 1) { // sandbag wall
      const bag = new THREE.SphereGeometry(0.3, 16, 10); const pa = bag.attributes.position;
      for (let i = 0; i < pa.count; i++) { const X = pa.getX(i), Y = pa.getY(i), Z = pa.getZ(i); pa.setXYZ(i, X * 1.45, Math.max(-0.08, Y * 0.42), Z * 0.85); }
      bag.computeVertexNormals();
      const bm = M(this.mission.snow ? '#b9ad8e' : '#6f6650', { map: tex.fabric(this.mission.snow ? '#b9ad8e' : '#6f6650', 'bag' + this.mission.id), roughness: 0.95 });
      const rows = Math.max(3, Math.round(h / 0.24));
      const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; this.root.add(g);
      for (let r = 0; r < rows; r++) for (let c = -1; c <= 1; c++) {
        const b = new THREE.Mesh(bag, bm); b.position.set(c * s * 0.44 + (r % 2) * 0.2 - 0.1, 0.1 + r * 0.22, (Math.random() - 0.5) * 0.05); b.rotation.y = (Math.random() - 0.5) * 0.15; b.castShadow = b.receiveShadow = true; g.add(b);
      }
      if (this.mission.snow) { const sn = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, s * 1.2, 4, 12), this.mats.snowCap); sn.rotation.z = Math.PI / 2; sn.scale.set(1, 0.35, 1); sn.position.y = 0.12 + rows * 0.22; g.add(sn); }
    } else { // tarp pulled over a stack, tied down with straps
      const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; this.root.add(g);
            const tb = new RoundedBoxGeometry(s * 1.12, h, s * 1.12, 6, Math.min(0.28, h * 0.3)); const pa = tb.attributes.position;
      for (let i = 0; i < pa.count; i++) { const X = pa.getX(i), Y = pa.getY(i), Z = pa.getZ(i); const top = (Y + h / 2) / h; const sag = Math.sin(X * 11) * Math.sin(Z * 9) * 0.03 * top + (top > 0.8 ? -0.05 * Math.cos(X * 2) : 0); const flare = 1 + (1 - top) * 0.06; pa.setXYZ(i, X * flare + Math.sin(Y * 13 + Z) * 0.015, Y + h / 2 + sag, Z * flare + Math.sin(Y * 11 + X) * 0.015); }
      tb.computeVertexNormals(); const tg2 = tb;
      const tm = M(['#3a5a3e', '#2d4f72', '#7a6a3a'][(Math.abs(Math.round(x + z))) % 3], { roughness: 0.7 });
      const t = new THREE.Mesh(tg2, tm); t.castShadow = t.receiveShadow = true; g.add(t);
      for (const o of [-0.25, 0.25]) { const st = new THREE.Mesh(new THREE.TorusGeometry(s * 0.6, 0.02, 6, 32), M('#c9a24a')); st.scale.set(1.0, h / (s * 0.6) * 0.98, 1); st.position.set(0, 0, o * s); g.add(st); }
      if (this.mission.snow) { const sn = new THREE.Mesh(new THREE.SphereGeometry(s * 0.6, 20, 8, 0, Math.PI * 2, 0, 0.6), this.mats.snowCap); sn.scale.set(1, 0.25, 1); sn.position.y = h * 0.88; g.add(sn); }
    }
    if (v === 1) { // sweep fix: the sandbag row is long and thin and turned, so its old square box left the bag ends open to walk and fall into
      const L = s * 0.88 + 1.05, D = 0.62, c = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry));
      this.world.box(x, z, L * c + D * sn, L * sn + D * c, h);
    } else this.world.box(x, z, s * 1.05, s * 1.05, h);
  }
  barrel(x, z, col = '#2f6f8f') {
    const m = M('#ffffff', { map: tex.grime(col, 'b' + col), roughness: 0.5, metalness: 0.35 });
    // steel drum turned on a lathe profile: rolled chime at top and bottom, two rolling hoops, a slight dent
    const pts = [[0.0, 0.0], [0.325, 0.0], [0.345, 0.012], [0.348, 0.03], [0.337, 0.045], [0.338, 0.2], [0.356, 0.215], [0.356, 0.235], [0.338, 0.25], [0.34, 0.5], [0.338, 0.75], [0.356, 0.765], [0.356, 0.785], [0.338, 0.8], [0.337, 0.955], [0.348, 0.97], [0.345, 0.988], [0.325, 1.0], [0.0, 1.0]].map(q => new THREE.Vector2(q[0], q[1]));
    const dg = new THREE.LatheGeometry(pts, 28); const dp = dg.attributes.position, da = Math.random() * 6;
    for (let k = 0; k < dp.count; k++) { const X = dp.getX(k), Y = dp.getY(k), Z = dp.getZ(k), a = Math.atan2(Z, X); const dent = Math.max(0, Math.cos(a - da)) ** 6 * Math.max(0, 1 - Math.abs(Y - 0.55) / 0.22) * 0.03; const r = Math.hypot(X, Z); if (r > 0.3) { const f = (r - dent) / r; dp.setX(k, X * f); dp.setZ(k, Z * f); } }
    dg.computeVertexNormals();
    const b = this.mesh(dg, m, x, 0, z, Math.random() * 6);
    const lid = this.mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.02, 24), M(col, { roughness: 0.4, metalness: 0.45 }), x, 1.005, z, 0, false); const bung = this.mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 10), M('#2a2d30', { metalness: 0.6 }), x + 0.18, 1.02, z + 0.05, 0, false);
    if (this.mission.snow) this.mesh(new THREE.CylinderGeometry(0.33, 0.35, 0.06, 20), this.mats.snowCap, x, 1.02, z, 0, false);
    this.world.circle(x, z, 0.38, 1.0);
  }
  container(x, z, alongX, col, stack = 1, opts = {}) {
    const w = alongX ? 6 : 2.45, d = alongX ? 2.45 : 6, h = 2.6;
    const ct = tex.container().clone(); ct.needsUpdate = true; ct.repeat.set(alongX ? 3 : 1.2, 1);
    const m = M(col, { map: ct, roughness: 0.5, metalness: 0.35 });
    for (let i = 0; i < stack; i++) {
      const c = this.mesh(corrugated(w, h, d), m, x, h / 2 + i * h, z);
      // top and bottom rails over the ribs, and door hinges, handles and keepers at the end
      for (const yy of [0.06, h - 0.06]) for (const side of [-1, 1]) { const rail = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, (alongX ? w : d) - 0.4, 3, 8), m); rail.rotation.set(alongX ? 0 : Math.PI / 2, 0, alongX ? Math.PI / 2 : 0); rail.position.set(x + (alongX ? 0 : side * (w / 2 + 0.005)), i * h + yy, z + (alongX ? side * (d / 2 + 0.005) : 0)); this.root.add(rail); }
      { const ex = alongX ? x + w / 2 + 0.04 : x, ez = alongX ? z : z + d / 2 + 0.04;
        for (const o of [-0.45, 0.45]) for (const hy of [0.7, 1.9]) { const hd = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.22, 3, 6), this.mats.metal); hd.rotation.set(alongX ? Math.PI / 2 : 0, 0, alongX ? 0 : Math.PI / 2); hd.rotation.order = 'YXZ'; if (!alongX) hd.rotation.set(0, 0, Math.PI / 2); else hd.rotation.set(Math.PI / 2, 0, 0); hd.position.set(ex + (alongX ? 0.02 : o + 0.12), i * h + hy, ez + (alongX ? o + 0.12 : 0.02)); this.root.add(hd); }
        for (const sd of [-1, 1]) for (const hy of [0.4, 1.3, 2.2]) { const hg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 10), this.mats.dark); hg.position.set(ex + (alongX ? 0 : sd * 1.18), i * h + hy, ez + (alongX ? sd * 1.18 : 0)); this.root.add(hg); } }
      // corner castings and door bars
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.mesh(this.geo.rb(0.22, 0.22, 0.22, 0.04), this.mats.dark, x + sx * (w / 2 - 0.08), i * h + 0.1, z + sz * (d / 2 - 0.08), 0, false);
      const endX = alongX ? x + w / 2 + 0.03 : x, endZ = alongX ? z : z + d / 2 + 0.03;
      for (const o of [-0.45, 0.45]) { const bar = this.mesh(new THREE.CylinderGeometry(0.03, 0.03, h * 0.9, 6), this.mats.metal, endX + (alongX ? 0 : o), i * h + h / 2, endZ + (alongX ? o : 0), 0, false); }
      if (this.mission.snow && i === stack - 1) this.mesh(this.geo.rb(w * 0.96, 0.08, d * 0.96, 0.04), this.mats.snowCap, x, h * stack + 0.03, z, 0, false);
    }
    if (opts.label) {
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.6), new THREE.MeshStandardMaterial({ map: tex.sign(opts.label, '#111', '#e8b04a', opts.label), emissive: '#ffffff', emissiveIntensity: 0.15, emissiveMap: tex.sign(opts.label, '#111', '#e8b04a', opts.label) }));
      sg.position.set(x + (alongX ? 0 : 1.25), 1.9, z + (alongX ? 1.25 : 0)); sg.rotation.y = alongX ? 0 : Math.PI / 2; this.add(sg, false);
    }
    this.world.box(x, z, w, d, h * stack);
  }
  rock(x, z, s) {
    const g0 = new THREE.IcosahedronGeometry(s, 4); g0.deleteAttribute('normal'); g0.deleteAttribute('uv'); const g = mergeVertices(g0); const p = g.attributes.position;
    const sd = Math.random() * 10;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i) / s, y = p.getY(i) / s, z = p.getZ(i) / s; const k = 0.88 + Math.sin(x * 2.3 + sd) * 0.1 + Math.sin(y * 3.1 + z * 2.2 + sd) * 0.07 + Math.sin(x * 7 + z * 6) * 0.025 + Math.abs(Math.sin(x * 13 + y * 9 + sd)) * 0.045 - Math.abs(Math.sin(z * 17 - y * 11)) * 0.03 + (y > 0.5 ? -0.08 * (y - 0.5) : 0); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.72, p.getZ(i) * k); }
    g.computeVertexNormals();
    // colour by layer and slope: faint strata bands, darker cracks, paler weathered tops, lichen on some
    const base = new THREE.Color(this.mission.weather === 'dust' ? '#8a6448' : this.mission.snow ? '#6c727a' : '#7d8288'), dark = base.clone().multiplyScalar(0.55), pale = base.clone().lerp(new THREE.Color('#d8d4cc'), 0.35), lich = new THREE.Color(this.mission.snow ? '#7a8a6a' : '#8a8a4a');
    const nn = g.attributes.normal, cols = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) { const Y = p.getY(i) / s, up = nn.getY(i); const band = 0.5 + 0.5 * Math.sin(Y * 14 + Math.sin(p.getX(i) * 3 / s + sd) * 1.5); const crack = Math.max(0, Math.sin(p.getX(i) * 11 / s + p.getZ(i) * 7 / s + sd) - 0.85) * 5;
      c.copy(base).lerp(pale, Math.max(0, up) * 0.35).lerp(dark, Math.min(1, crack + band * 0.38)).multiplyScalar(0.92 + Math.random() * 0.16); if (Math.sin(p.getX(i) * 5 / s + sd * 2) * Math.cos(p.getZ(i) * 4 / s) > 0.6 && up > 0.2) c.lerp(lich, 0.45);
      cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const m = this.mesh(g, M('#ffffff', { roughness: 0.92, vertexColors: true }), x, s * 0.3, z, Math.random() * 6);
    // a few loose stones around the foot
    for (let k = 0; k < 4; k++) { const a = Math.random() * 6.28, d = s * (0.95 + Math.random() * 0.4), ps = s * (0.08 + Math.random() * 0.1); const st = new THREE.Mesh(new THREE.DodecahedronGeometry(ps, 1), M(base.clone().multiplyScalar(0.8 + Math.random() * 0.3), { roughness: 0.95 })); st.scale.y = 0.6; st.position.set(x + Math.cos(a) * d, ps * 0.4, z + Math.sin(a) * d); st.rotation.set(Math.random(), Math.random(), Math.random()); st.castShadow = true; st.receiveShadow = true; this.root.add(st); }
    if (this.mission.snow) { const c = this.mesh(new THREE.SphereGeometry(s * 0.75, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.35), this.mats.snowCap, x, s * 0.45, z, 0, false); c.scale.y = 0.6; }
    this.world.circle(x, z, s * 0.85, s * 0.9);
  }
  trees(list) {
    if (!list.length) return;
    const parts = [];
    const col = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), cc = new THREE.Color(c); for (let i = 0; i < n; i++) { const v = 0.85 + Math.random() * 0.25; a[i * 3] = cc.r * v; a[i * 3 + 1] = cc.g * v; a[i * 3 + 2] = cc.b * v; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g; };
    const trunk = new THREE.CylinderGeometry(0.12, 0.2, 2, 12); trunk.translate(0, 1, 0); parts.push(col(trunk, '#4a3527'));
    // six drooping tiers; each skirt has a scalloped rim of branch tips that bends down at the ends, snow sits in the hollows
    const tiers = 6, sd = Math.random() * 6;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1), r = 1.85 - f * 1.45, y = 1.25 + i * 0.86, hgt = 1.45 - f * 0.4, lobes = 9 - Math.floor(f * 3);
      const c = new THREE.ConeGeometry(r, hgt, 36, 4, true); const p = c.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const X = p.getX(k), Y = p.getY(k), Z = p.getZ(k), a = Math.atan2(Z, X), rim = (hgt / 2 - Y) / hgt; // 0 at the tip, 1 at the rim
        const lobe = 0.82 + 0.18 * Math.abs(Math.sin(a * lobes / 2 + sd + i)) + (Math.random() - 0.5) * 0.06;
        const k2 = 1 + (lobe - 1) * rim; p.setXYZ(k, X * k2, Y - rim * rim * 0.35 * (1.2 - lobe), Z * k2);
      }
      c.translate(0, y, 0); parts.push(col(c, i % 2 ? '#22422c' : '#264a31'));
      const under = new THREE.ConeGeometry(r * 0.8, hgt * 0.5, 18, 1, true); under.translate(0, y - hgt * 0.3, 0); parts.push(col(under, '#16301f')); // shadowed inner boughs
      if (this.mission.snow) {
        const sn = new THREE.ConeGeometry(r * 0.78, hgt * 0.62, 36, 2, true); const q = sn.attributes.position;
        for (let k = 0; k < q.count; k++) { const X = q.getX(k), Y = q.getY(k), Z = q.getZ(k), a = Math.atan2(Z, X), rim = (hgt * 0.31 - Y) / (hgt * 0.62); const lobe = 0.8 + 0.2 * Math.abs(Math.sin(a * lobes / 2 + sd + i)); q.setXYZ(k, X * (1 + (lobe - 1) * rim), Y, Z * (1 + (lobe - 1) * rim)); }
        sn.translate(0, y + hgt * 0.2, 0); parts.push(col(sn, '#eef3f8'));
      }
    }
    parts.forEach(g => { if (g.index) { const ng = g.toNonIndexed(); g.copy(ng); } });
    const geo = mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g)); geo.computeVertexNormals();
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: false, side: THREE.DoubleSide }), list.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    list.forEach((t, i) => { const s = t[2] || 1; q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6); sc.set(s, s * (0.9 + Math.random() * 0.25), s); m4.compose(new THREE.Vector3(t[0], 0, t[1]), q, sc); inst.setMatrixAt(i, m4); if (!t[3]) this.world.circle(t[0], t[1], 0.35 * s, 6 * s, 0, { see: true }); });
    inst.castShadow = true; inst.receiveShadow = true; this.root.add(inst);
  }
  mountains(n, r0, r1, snow) {
    // smooth ridges: subdivided domes pushed around by layered waves, snow on gentle slopes, rock on steep ones
    const nz = (x, y, z) => Math.sin(x * 1.7 + z * 0.6) * 0.5 + Math.sin(x * 3.1 - y * 2.3 + z * 1.3) * 0.25 + Math.sin(z * 5.3 + y * 4.1 - x) * 0.12 + Math.sin(x * 9 + z * 8) * 0.05;
    const mat = noisy(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), { scale: 0.9, amt: 0.1, rough: 0.06, normal: 0.12 });
    const snowC = new THREE.Color(snow ? '#eef2f7' : '#2c3640'), rockC = new THREE.Color(snow ? '#6b727b' : '#1f262d'), duskC = new THREE.Color(snow ? '#cfd8e3' : '#26303a');
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + Math.random() * 0.2, r = r0 + Math.random() * (r1 - r0);
      const h = 35 + Math.random() * 55, w = 40 + Math.random() * 35, seed = Math.random() * 10;
      const g0 = new THREE.IcosahedronGeometry(1, 5); g0.deleteAttribute('normal'); g0.deleteAttribute('uv'); const g = mergeVertices(g0); const p = g.attributes.position; const col = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) {
        let x = p.getX(k), y = p.getY(k), z = p.getZ(k);
        const top = Math.max(0, y);
        const peak = Math.pow(top, 1.6);
        const d = nz(x * 2 + seed, y * 2, z * 2 + seed);
        let X = x * w * (1 + d * 0.25), Y = (y < 0 ? y * 4 : peak * h * (1 + d * 0.35)), Z = z * w * (1 + d * 0.25);
        p.setXYZ(k, X, Y, Z);
      }
      g.computeVertexNormals();
      const nrm = g.attributes.normal;
      for (let k = 0; k < p.count; k++) { const up = nrm.getY(k), hy = p.getY(k) / h; const t = Math.min(1, Math.max(0, (up - 0.55) * 3 + hy * 0.6)); const c = rockC.clone().lerp(snowC, t).lerp(duskC, 0.15 * (1 - hy)); col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const me = new THREE.Mesh(g, mat); me.position.set(Math.cos(a) * r, -3, Math.sin(a) * r); me.rotation.y = Math.random() * 3;
      this.root.add(me);
    }
  }
  drifts(list) {
    // soft snow banks piled against walls and fences
    const g = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    for (const d of list) { const m = new THREE.Mesh(g, this.mats.snowCap); m.scale.set(d[2], d[3] || 0.5, d[4] || d[2] * 0.45); m.position.set(d[0], -0.05, d[1]); m.rotation.y = d[5] || 0; m.receiveShadow = true; m.castShadow = false; this.root.add(m); }
  }
  fenceLine(x1, z1, x2, z2) {
    // chain-link panels between capped posts, a top rail, and two strands of wire on angled arms above
    const len = Math.hypot(x2 - x1, z2 - z1), n = Math.max(1, Math.round(len / 3)), seg = len / n, ang = Math.atan2(x2 - x1, z2 - z1);
    if (!this.linkTex) { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.strokeStyle = 'rgba(170,176,184,1)'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath(); g.stroke(); g.beginPath(); g.moveTo(32, 0); g.lineTo(0, -32); g.moveTo(32, 64); g.lineTo(64, 96); g.stroke(); this.linkTex = new THREE.CanvasTexture(c); this.linkTex.wrapS = this.linkTex.wrapT = THREE.RepeatWrapping; this.linkTex.anisotropy = 4; }
    const lt = this.linkTex.clone(); lt.needsUpdate = true; lt.repeat.set(seg / 0.12, 1.9 / 0.12);
    const linkM = new THREE.MeshStandardMaterial({ map: lt, alphaMap: null, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5, color: '#c8ccd2' });
    const postG = new THREE.CylinderGeometry(0.05, 0.06, 2.2, 10), capG = new THREE.SphereGeometry(0.065, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), armG = new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6);
    const railG = new THREE.CylinderGeometry(0.03, 0.03, seg, 8), wireG = new THREE.CylinderGeometry(0.006, 0.006, seg, 4), panelG = new THREE.PlaneGeometry(seg, 1.9);
    const out = { x: Math.cos(ang), z: -Math.sin(ang) }; // sideways, for the angled arms
    for (let i = 0; i <= n; i++) { const t = i / n, px = x1 + (x2 - x1) * t, pz = z1 + (z2 - z1) * t;
      this.mesh(postG, this.mats.metal, px, 1.1, pz, 0, false); this.mesh(capG, this.mats.dark, px, 2.2, pz, 0, false);
      const arm = this.mesh(armG, this.mats.metal, px + out.x * 0.09, 2.36, pz + out.z * 0.09, 0, false); arm.rotation.set(0, 0, 0); arm.rotation.order = 'YXZ'; arm.rotation.set(0.0, ang, 0); arm.rotateX(0); arm.rotateZ(0); arm.lookAt(px + out.x * 0.5, 3.0, pz + out.z * 0.5); arm.rotateX(Math.PI / 2);
      if (this.mission.snow) this.mesh(new THREE.SphereGeometry(0.07, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), this.mats.snowCap, px, 2.24, pz, 0, false).scale.y = 0.5; }
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, cx = x1 + (x2 - x1) * t, cz = z1 + (z2 - z1) * t;
      const pnl = new THREE.Mesh(panelG, linkM); pnl.position.set(cx, 1.12, cz); pnl.rotation.y = ang + Math.PI / 2; this.root.add(pnl);
      for (const [y, g, m, o] of [[2.17, railG, this.mats.metal, 0], [0.12, wireG, this.mats.metal, 0], [2.42, wireG, this.mats.dark, 0.13], [2.55, wireG, this.mats.dark, 0.22]]) { const r = new THREE.Mesh(g, m); r.rotation.order = 'YXZ'; r.rotation.set(Math.PI / 2, ang, 0); r.position.set(cx + out.x * o, y - (o ? 0.03 : 0), cz + out.z * o); this.root.add(r); }
      if (this.mission.snow) { const sn = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, seg * 0.9, 3, 6), this.mats.snowCap); sn.rotation.order = 'YXZ'; sn.rotation.set(Math.PI / 2, ang, 0); sn.scale.set(1, 1, 0.6); sn.position.set(cx, 2.205, cz); this.root.add(sn); }
    }
    const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
    this.world.box(cx, cz, Math.abs(x2 - x1) + 0.2, Math.abs(z2 - z1) + 0.2, 2.2, 0, { see: false, ray: false });
  }
  lamp(x, z, h = 5.5, light = true) {
    // tapered pole on a bolted base, a curved arm and a rounded lamp head with a glowing lens underneath
    this.mesh(new THREE.CylinderGeometry(0.07, 0.13, h, 14), this.mats.metal, x, h / 2, z, 0, true);
    this.mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.12, 16), this.mats.dark, x, 0.06, z, 0, false);
    this.mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.3, 16), this.mats.metal, x, 0.27, z, 0, false);
    for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + 0.78; this.mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 8), this.mats.dark, x + Math.cos(a) * 0.19, 0.14, z + Math.sin(a) * 0.19, 0, false); }
    this.mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 12), this.mats.dark, x, h * 0.35, z, 0, false); // access hatch band
    const arm = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, -0.5, 0), new THREE.Vector3(0, 0.12, 0), new THREE.Vector3(0.62, 0.08, 0)), 16, 0.045, 8), this.mats.metal); arm.position.set(x, h, z); this.add(arm, true, false);
    const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.34, 6, 14), this.mats.dark); head.rotation.z = Math.PI / 2; head.scale.set(0.55, 1, 1); head.position.set(x + 0.8, h + 0.02, z); this.add(head, true, false);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 8, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45), M('#fff1c8', { emissive: '#ffcf7a', emissiveIntensity: this.mission.night ? 3 : 0.4 })); lens.scale.set(1.5, 0.6, 1); lens.position.set(x + 0.8, h - 0.02, z); this.add(lens, false, false);
    this.world.circle(x, z, 0.15, h, 0, { see: false });
    if (light && this.mission.night) {
      (this.lampSpots || (this.lampSpots = [])).push(new THREE.Vector3(x + 0.8, h - 0.4, z));
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow('rgba(255,205,130,1)', 'lamp'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85 }));
      halo.position.set(x + 0.8, h - 0.12, z); halo.scale.setScalar(2.6); this.root.add(halo);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(2.6, h - 0.3, 24, 1, true), Level.beamMat());
      cone.position.set(x + 0.8, (h - 0.3) / 2, z); this.root.add(cone);
      this.world.lamps.push({ x, z, r: 8 });
      // light pool
      const pool = new THREE.Mesh(new THREE.CircleGeometry(4.5, 24), new THREE.MeshBasicMaterial({ color: 0xffb860, transparent: true, opacity: 0.08, depthWrite: false }));
      pool.rotation.x = -Math.PI / 2; pool.position.set(x + 0.8, 0.02, z); this.root.add(pool);
    }
  }
  // --- gameplay objects
  console(x, z, ry, label) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; this.root.add(g);
    const desk = new THREE.Mesh(this.geo.rb(1.4, 1.0, 0.7, 0.08), this.mats.dark); desk.position.y = 0.5; desk.castShadow = true; g.add(desk);
    const top = new THREE.Mesh(this.geo.rb(1.3, 0.08, 0.6, 0.03), this.mats.metal); top.position.set(0, 1.0, 0.05); top.rotation.x = -0.35; g.add(top);
    const scrTex = tex.screen(['UPLINK ' + label, 'STATUS: LIVE', '>>> ###### 98%'], 'c' + label + Math.random());
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.55), new THREE.MeshStandardMaterial({ map: scrTex, emissive: '#ffffff', emissiveMap: scrTex, emissiveIntensity: 0.9 }));
    scr.position.set(0, 1.45, -0.18); g.add(scr);
    const back = new THREE.Mesh(this.geo.rb(1.0, 0.7, 0.1, 0.04), this.mats.dark); back.position.set(0, 1.45, -0.25); back.castShadow = true; g.add(back);
    for (let i = 0; i < 6; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), M(['#ff4b4b', '#38d1c4', '#e8b04a'][i % 3], { emissive: ['#ff4b4b', '#38d1c4', '#e8b04a'][i % 3], emissiveIntensity: 1.5 })); b.position.set(-0.45 + i * 0.18, 1.04, 0.12); g.add(b); }
    this.world.box(x, z, 1.5, 1.5, 1.1);
    return { group: g, screen: scr, setDone: (lines, col) => { const t = tex.screen(lines, 'd' + label + Math.random(), col); scr.material.map = t; scr.material.emissiveMap = t; scr.material.needsUpdate = true; } };
  }
  use(o) { // interactive objective spot
    const spot = Object.assign({ done: false, prog: 0, time: 1.6, r: 2.0 }, o);
    spot.pos = new THREE.Vector3(o.x, 0, o.z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.9, 32), new THREE.MeshBasicMaterial({ color: 0xe8b04a, transparent: true, opacity: 0.6, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(o.mx ?? o.x, 0.04, o.mz ?? o.z); this.root.add(ring); spot.ring = ring;
    this.uses.push(spot); return spot;
  }
  camera(x, y, z, yaw, sweep = 0.7, wallN = null) {
    const g = new THREE.Group(); g.position.set(x, y, z); this.root.add(g);
    const mount = new THREE.Mesh(this.geo.rb(0.18, 0.18, 0.3, 0.05), this.mats.dark); mount.position.z = wallN ? -0.1 : 0; g.add(mount);
    const head = new THREE.Group(); g.add(head);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.32, 6, 12), M('#d7dde3', { roughness: 0.4 })); body.rotation.x = Math.PI / 2; body.position.z = 0.22; body.castShadow = true; head.add(body);
    const hood = new THREE.Mesh(this.geo.rb(0.28, 0.06, 0.45, 0.03), M('#d7dde3', { roughness: 0.4 })); hood.position.set(0, 0.12, 0.25); head.add(hood);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), M('#0b0d10', { roughness: 0.05, metalness: 0.7 })); lens.position.z = 0.44; head.add(lens);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3030 })); led.position.set(0.07, 0.07, 0.4); head.add(led);
    const coneG = new THREE.ConeGeometry(3.2, 11, 20, 1, true); coneG.translate(0, -5.5, 0); coneG.rotateX(-Math.PI / 2);
    const cone = new THREE.Mesh(coneG, new THREE.MeshBasicMaterial({ color: 0xff6040, transparent: true, opacity: 0.035, depthWrite: false, side: THREE.DoubleSide }));
    cone.position.z = 0.44; head.add(cone);
    const hitM = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 4), this.world.proxyMat); hitM.position.z = 0.25; head.add(hitM);
    const cam = { group: g, head, led, cone, yaw, sweep, t: Math.random() * 6, broken: false, disabledT: 0, seeT: 0, pos: new THREE.Vector3(x, y, z), hit: hitM, pitch: -0.45 };
    hitM.userData.cam = cam;
    this.cams.push(cam); return cam;
  }
  panel(x, z, nx, nz, y = 1.4) {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = Math.atan2(nx, nz); this.root.add(g);
    const box = new THREE.Mesh(this.geo.rb(0.55, 0.7, 0.16, 0.05), M('#a32a22', { roughness: 0.45 })); box.castShadow = true; g.add(box);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), M('#d8b24a', { metalness: 0.8, roughness: 0.3 })); bell.rotation.x = Math.PI / 2; bell.position.set(0, 0.15, 0.08); g.add(bell);
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 16), M('#ffffff', { emissive: '#ff2020', emissiveIntensity: 0.8 })); btn.rotation.x = Math.PI / 2; btn.position.set(0, -0.15, 0.1); g.add(btn);
    const hitM = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.75, 0.3), this.world.proxyMat); g.add(hitM);
    const p = { group: g, btn, pos: new THREE.Vector3(x, 0, z), n: new THREE.Vector3(nx, 0, nz), broken: false, disabledT: 0, hit: hitM };
    hitM.userData.panel = p; this.panels.push(p); return p;
  }
  pickup(type, x, z) {
    const g = new THREE.Group(); g.position.set(x, 0.6, z); this.root.add(g);
    if (type === 'armor') {
      const v = new THREE.Mesh(this.geo.rb(0.5, 0.6, 0.22, 0.09), M('#2f5fa8', { roughness: 0.5 })); v.castShadow = true; g.add(v);
      const s = new THREE.Mesh(this.geo.rb(0.3, 0.1, 0.24, 0.03), M('#c9d6e8')); s.position.y = 0.12; g.add(s);
    } else {
      const b = new THREE.Mesh(this.geo.rb(0.45, 0.28, 0.3, 0.05), M('#4c5a3a', { roughness: 0.6 })); b.castShadow = true; g.add(b);
      const l = new THREE.Mesh(this.geo.rb(0.2, 0.06, 0.31, 0.02), M('#e8b04a')); l.position.y = 0.02; g.add(l);
    }
    const glow = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 24), new THREE.MeshBasicMaterial({ color: type === 'armor' ? 0x64a0ff : 0xe8b04a, transparent: true, opacity: 0.5, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.set(x, 0.03, z); this.root.add(glow);
    const p = { type, group: g, glow, pos: new THREE.Vector3(x, 0, z), taken: false };
    this.pickups.push(p); return p;
  }
  exitMarker(x, z) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.visible = false; this.root.add(g);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.08, 8, 48), new THREE.MeshBasicMaterial({ color: 0x38d1c4 })); ring.rotation.x = Math.PI / 2; ring.position.y = 0.1; g.add(ring);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 14, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0x38d1c4, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide })); beam.position.y = 7; g.add(beam);
    this.exit = { group: g, pos: new THREE.Vector3(x, 0, z), r: 2.6 };
  }
  weather(kind) {
    const n = Math.round(({ rain: 1400, snow: 1600, dust: 700, fireflies: 160 }[kind] || 1600) * (LOW_END ? 0.6 : 1));
    const pos = new Float32Array(n * (kind === 'rain' ? 6 : 3));
    const g = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) { const x = (Math.random() - 0.5) * 50, y = Math.random() * (kind === 'fireflies' ? 3 : kind === 'dust' ? 6 : 20), z = (Math.random() - 0.5) * 50; if (kind === 'rain') { pos.set([x, y, z, x + 0.05, y - 0.6, z], i * 6); } else pos.set([x, y, z], i * 3); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    let obj;
    if (kind === 'rain') obj = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9fb6c9, transparent: true, opacity: 0.35 }));
    else {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'); const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
      const t = new THREE.CanvasTexture(c);
      const pc = { dust: [0.06, 0xe9c79a, 0.5, false], fireflies: [0.16, 0xfff0a0, 1, true] }[kind] || [0.12, 0xffffff, 0.9, false];
      obj = new THREE.Points(g, new THREE.PointsMaterial({ size: pc[0], color: pc[1], map: t, transparent: true, depthWrite: false, opacity: pc[2], blending: pc[3] ? THREE.AdditiveBlending : THREE.NormalBlending, fog: !pc[3] }));
    }
    obj.frustumCulled = false; this.scene.add(obj);
    this.weatherObj = { obj, kind, n, gust: 0 };
    // soft mist texture shared by the ground fog layers
    const mc = document.createElement('canvas'); mc.width = mc.height = 128; const mx = mc.getContext('2d');
    for (let i = 0; i < 40; i++) { const px = Math.random() * 128, py = Math.random() * 128, r = 14 + Math.random() * 30; const gr = mx.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); mx.fillStyle = gr; mx.fillRect(0, 0, 128, 128); }
    const vg = mx.createRadialGradient(64, 64, 20, 64, 64, 64); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,1)'); mx.globalCompositeOperation = 'destination-out'; mx.fillStyle = vg; mx.fillRect(0, 0, 128, 128);
    const mt = new THREE.CanvasTexture(mc);
    const mistCol = { rain: 0x8da0b3, dust: 0xd8b48a, fireflies: 0x8a86b0 }[kind] || 0xe8eef5;
    {
      this.mist = [];
      for (let i = 0; i < 9; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), new THREE.MeshBasicMaterial({ map: mt, color: mistCol, transparent: true, opacity: kind === 'rain' ? 0.32 : kind === 'dust' ? 0.38 : kind === 'fireflies' ? 0.22 : 0.45, depthWrite: false, fog: true })); m.rotation.set(-Math.PI / 2, 0, Math.random() * 6); m.position.set((Math.random() - 0.5) * 50, 0.25 + Math.random() * 0.7, (Math.random() - 0.5) * 50); m.renderOrder = 2; m.userData.v = 0.3 + Math.random() * 0.5; this.scene.add(m); this.mist.push(m); }
    }
    if (kind === 'rain') {
      // splash rings that pop up on the ground around the player
      const rg = new THREE.RingGeometry(0.04, 0.055, 16); rg.rotateX(-Math.PI / 2);
      this.splashes = [];
      for (let i = 0; i < 46; i++) { const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xb8cbdc, transparent: true, opacity: 0, depthWrite: false })); m.userData.t = Math.random(); m.position.y = 0.03; this.scene.add(m); this.splashes.push(m); }
    } else if (kind === 'snow') {
      // spindrift: snow blown along the ground during gusts
      const dn = 500, dp = new Float32Array(dn * 3); for (let i = 0; i < dn; i++) dp.set([(Math.random() - 0.5) * 40, Math.random() * 1.2, (Math.random() - 0.5) * 40], i * 3);
      const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
      this.drift = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.07, map: obj.material.map, transparent: true, depthWrite: false, opacity: 0 })); this.drift.frustumCulled = false; this.scene.add(this.drift);
    }
  }
  updateAtmos(dt, cam, w) {
    const t = performance.now() * 0.001;
    if (Level._beamT) Level._beamT.value = t;
    if (this.mist) for (const m of this.mist) {
      m.position.x += (m.userData.v + w.gust * 3) * dt; m.rotation.z += dt * 0.02;
      if (m.userData.op === undefined) m.userData.op = m.material.opacity; // mist banks slowly thicken and thin (Update 127), and fade right around you so guards stay clear
      const md = Math.hypot(m.position.x - cam.x, m.position.z - cam.z); m.material.opacity = m.userData.op * (0.75 + 0.25 * Math.sin(t * 0.3 + m.id)) * (0.55 + 0.45 * Math.min(1, md / 9));
      if (Math.abs(m.position.x - cam.x) > 30 || Math.abs(m.position.z - cam.z) > 30) { m.position.x = cam.x - 26 + Math.random() * 8 * (Math.random() < 0.5 ? 1 : 6); m.position.z = cam.z + (Math.random() - 0.5) * 50; }
    }
    if (this.splashes) for (const sp of this.splashes) {
      sp.userData.t += dt * 3.2;
      if (sp.userData.t >= 1) { sp.userData.t = 0; const a = Math.random() * 6.28, r = 1 + Math.random() * 13; sp.position.x = cam.x + Math.cos(a) * r; sp.position.z = cam.z + Math.sin(a) * r; sp.position.y = (this.world.groundAt ? this.world.groundAt(sp.position.x, sp.position.z) : 0) + 0.03; }
      const k = sp.userData.t; sp.scale.setScalar(1 + k * 3.5); sp.material.opacity = (1 - k) * (1 - k) * 0.16;
    }
    if (this.drift) {
      const a = this.drift.geometry.attributes.position, arr = a.array, ws = 2 + w.gust * 9;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += ws * dt; arr[i + 1] += Math.sin(t * 3 + i) * 0.3 * dt; arr[i + 2] += Math.sin(t + i * 0.1) * 0.5 * dt;
        if (arr[i] - cam.x > 20 || Math.abs(arr[i + 2] - cam.z) > 20) { arr[i] = cam.x - 20; arr[i + 1] = Math.random() * 1.2; arr[i + 2] = cam.z + (Math.random() - 0.5) * 40; }
      }
      a.needsUpdate = true; this.drift.material.opacity = 0.15 + w.gust * 0.75;
    }
  }
  // a small pool of real lights follows the player to the nearest lamps, so phones only light a few at once
  updateLights(cam) {
    if (!this.lampSpots || !this.lampSpots.length) return;
    if (!this.lightPool) {
      const n = Math.min(this.lampSpots.length, LOW_END ? 4 : 6); this.lightPool = [];
      for (let i = 0; i < n; i++) { const pl = new THREE.PointLight(0xffc27a, 40, 16, 2); this.root.add(pl); this.lightPool.push(pl); }
      this.lightT = 0;
    }
    if ((this.lightT -= 1) > 0) return; this.lightT = 20;
    const near = this.lampSpots.map(v => [v, (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2]).sort((a, b) => a[1] - b[1]);
    this.lightPool.forEach((pl, i) => pl.position.copy(near[i][0]));
  }
  updateWeather(dt, cam) {
    this.updateLights(cam);
    const w = this.weatherObj; if (!w) return;
    const a = w.obj.geometry.attributes.position, arr = a.array;
    const stride = w.kind === 'rain' ? 6 : 3, sp = { rain: 22, snow: 1.6, dust: 0.15, fireflies: 0 }[w.kind] ?? 1.6;
    const t = performance.now() * 0.001;
    // wind gusts come and go every half minute or so
    const gt = Math.max(0, Math.sin(t * 0.21) * Math.sin(t * 0.13 + 1)); w.gust = Math.pow(gt, 2);
    this.updateAtmos(dt, cam, w);
    const wx = w.kind === 'rain' ? w.gust * 4 : 0.4 + w.gust * 6;
    for (let i = 0; i < w.n; i++) {
      const o = i * stride;
      if (w.kind === 'fireflies') { arr[o] += Math.sin(t * 0.7 + i) * 0.5 * dt; arr[o + 1] += Math.sin(t * 1.3 + i * 2.1) * 0.35 * dt; arr[o + 2] += Math.cos(t * 0.6 + i) * 0.5 * dt; if (arr[o + 1] > 3.2) arr[o + 1] = 0.4; }
      else if (w.kind === 'dust') { arr[o + 1] -= sp * dt; arr[o] += (1.2 + w.gust * 7) * dt; arr[o + 2] += Math.sin(t + i) * 0.3 * dt; }
      else arr[o + 1] -= sp * dt; if (w.kind === 'snow') { arr[o] += (Math.sin(t + i) * 0.4 + wx) * dt; } else { arr[o] += wx * dt; arr[o + 3] = arr[o] + 0.05 + w.gust * 0.12; }
      if (w.kind === 'rain') arr[o + 4] -= sp * dt;
      let x = arr[o], z = arr[o + 2];
      if (arr[o + 1] < 0 || Math.abs(x - cam.x) > 25 || Math.abs(z - cam.z) > 25) {
        const nx = cam.x + (Math.random() - 0.5) * 50, nz = cam.z + (Math.random() - 0.5) * 50, ny = w.kind === 'fireflies' ? 0.4 + Math.random() * 2.5 : w.kind === 'dust' ? Math.random() * 6 : 14 + Math.random() * 6;
        arr[o] = nx; arr[o + 1] = ny; arr[o + 2] = nz;
        if (w.kind === 'rain') { arr[o + 3] = nx + 0.05; arr[o + 4] = ny - 0.6; arr[o + 5] = nz; }
      }
    }
    a.needsUpdate = true;
    if (w.kind === 'fireflies') w.obj.material.opacity = 0.65 + Math.sin(t * 2.3) * 0.25;
  }
}

// ---------------------------------------------------------------- missions
export const MISSIONS = [
  {
    id: 'whiteout', name: 'Whiteout Relay', place: 'Kessler Pass Relay Station, 2,900 m', snow: true, night: false,
    pic: "url(img/card-whiteout.jpg) center/cover, linear-gradient(160deg,#cfd9e4,#7e93aa 60%,#3b4e63)",
    brief: 'The Obsidian Choir has taken over a mountain radar relay and is using it to listen in on half the continent. Get in through the south fence, take their uplinks offline, and get out on the cable car before the next shift arrives. Keep it quiet if you can: every guard who sees you can run for an alarm panel.',
    targetTime: [300, 360, 420],
    bounds: [-58, 58, -58, 58],
    start: [0, 52, 0], // x, z, camera yaw (0 faces north, -z)
    build: buildWhiteout
  },
  {
    id: 'docks', name: 'Saltmarsh Docks', place: 'Saltmarsh container port, 02:40', snow: false, night: true,
    pic: "url(img/card-docks.jpg) center/cover, linear-gradient(160deg,#1a2d44,#0c1622 60%,#e8b04a 140%)",
    brief: 'The relay logs point to a shipment leaving Saltmarsh tonight. Tag the Choir containers, copy the shipping manifest from the dock office, and slip out on the boat waiting at the north quay. The yard is dark, so stay out of the lamp light.',
    targetTime: [330, 390, 450],
    bounds: [-54, 54, -50, 54],
    start: [-44, 48, -0.65],
    build: buildDocks
  },
  {
    id: 'quarry', name: 'Ochre Pass Quarry', place: 'Ochre Pass open-cut quarry, 18:40', snow: false, night: false, sky: 'dusk', weather: 'dust',
    pic: "url(img/card-quarry.jpg) center/cover, linear-gradient(160deg,#f0a868,#b8643a 55%,#3b5584 130%)",
    brief: "The manifest named a buyer, C. Vale, and his cargo is moving inland hidden under ore. Tag the two haul trucks carrying it, download the quarry's blast schedule from the site office, and drive out in the jeep on the canyon road. The sun is low, so long shadows hide you, but the open pit gives guards long sight lines.",
    targetTime: [330, 390, 450],
    bounds: [-54, 54, -50, 54],
    start: [-6, 50, 0],
    build: buildQuarry
  },
  {
    id: 'gardens', name: 'Lantern Gardens', place: "C. Vale's lakeside villa, 21:15", snow: false, night: true, sky: 'twilight', weather: 'fireflies',
    pic: "url(img/card-gardens.jpg) center/cover, linear-gradient(160deg,#121a3a,#7a5576 70%,#ffcf7a 140%)",
    brief: 'Vale is hosting a garden party at his lakeside villa, and his security wears suits tonight. Photograph his ledger in the study pavilion, bug his car in the forecourt, and leave on the launch at the end of the pier. Lanterns light the paths, so keep to the hedges.',
    targetTime: [330, 390, 450],
    bounds: [-56, 54, -52, 56],
    start: [-48, 50, -0.4],
    build: buildGardens
  }
];
export const DIFFS = [
  { name: 'Operative', note: 'Fewer guards, the core objectives.' },
  { name: 'Specialist', note: 'More guards who aim better, plus an extra objective.' },
  { name: 'Ghost', note: 'Full garrison, sharp eyes, and the alarm must never sound.' }
];

function buildWhiteout(L, diff) {
  setRim(0.55, 0.66, 0.85, 0.35); setWet(0); // how much of the ground can show wet, glossy patches in this mission
  const g = L.game;
  L.ground(tex.snow(), 70, '#ffffff', 0.92);
  L.mountains(18, 125, 185, true);
  L.drifts([[-30, 20.6, 6, 0.6, 1.2], [-30, 3.4, 6, 0.55, 1.1], [28, 4.3, 5, 0.5, 1], [28, 11.7, 5, 0.55, 1.1], [-28, -24.8, 6, 0.5, 1.1], [-28, -35.2, 6, 0.6, 1.2], [0, -46, 7, 0.5, 1.2], [14, 25.6, 3, 0.4, 0.8], [-57, 0, 1.6, 0.6, 40, Math.PI / 2], [57, 0, 1.6, 0.6, 40, Math.PI / 2], [0, 57, 40, 0.6, 1.6], [0, -57, 40, 0.5, 1.6], [-20, -22, 3, 0.35, 1.5, 0.3], [40, 36, 2.5, 0.4, 1.2]]);
  L.weather('snow');
  // perimeter fence and trees outside it
  L.fenceLine(-58, 58, 58, 58); L.fenceLine(-58, -58, 58, -58); L.fenceLine(-58, -58, -58, 58); L.fenceLine(58, -58, 58, 58);
  const tr = [];
  for (let i = 0; i < 70; i++) { const a = Math.random() * Math.PI * 2, r = 62 + Math.random() * 40; tr.push([Math.cos(a) * r, Math.sin(a) * r, 1 + Math.random() * 0.8, true]); }
  [[-50, 40], [-47, 46], [-52, 30], [-44, 50], [50, 20], [52, 12], [47, 26], [-50, -40], [-46, -50], [44, -12], [-12, 44], [14, 46], [-20, 30], [-36, 26], [50, -44]].forEach(t => tr.push([t[0], t[1], 0.9 + Math.random() * 0.5]));
  L.trees(tr);
  // buildings
  L.hut(-30, 12, 16, 4, false);             // barracks
  L.hut(28, 8, 12, 3.5, true);              // comms hut
  L.hut(-28, -30, 14, 4.5, true, L.mats.ribsDark); // garage
  L.building(0, -50, 14, 7, 4.5, M('#ffffff', { map: tex.concrete(), roughness: 0.95 }), '#5a2a22', { noWin: -1 }); // cable car station
  // cable car pylon and cabin
  L.mesh(L.geo.rb(3, 2.2, 2.2, 0.4), M('#c23a2b', { roughness: 0.4, metalness: 0.2 }), 0, 6, -54.5);
  L.mesh(new THREE.CylinderGeometry(0.05, 0.05, 140, 6), L.mats.dark, 0, 9, -110, 0, false).rotation.x = Math.PI / 2 - 0.1;
  // central radar mast
  const mast = new THREE.Group(); mast.position.set(0, 0, -6); L.root.add(mast);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 15, 8), L.mats.metal); leg.position.set(sx * 1.2, 7.5, sz * 1.2); leg.rotation.set(sz * 0.1, 0, -sx * 0.1); leg.castShadow = true; mast.add(leg);
  }
  for (let y = 2; y < 15; y += 2.5) { const ring = new THREE.Mesh(new THREE.TorusGeometry(1.9 - y * 0.06, 0.05, 6, 4), L.mats.metal); ring.rotation.x = Math.PI / 2; ring.rotation.z = Math.PI / 4; ring.position.y = y; mast.add(ring); }
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.25, 20), L.mats.dark); plat.position.y = 15; mast.add(plat);
  const dish = new THREE.Group(); dish.position.y = 16.5; mast.add(dish);
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(3.2, 28, 14, 0, Math.PI * 2, 0, 0.75), M('#eef1f4', { roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide })); bowl.rotation.x = -Math.PI / 2 + 0.4; bowl.castShadow = true; dish.add(bowl);
  const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 6), L.mats.dark); feed.rotation.x = Math.PI / 2 - 0.4; feed.position.set(0, 0.5, 1.1); dish.add(feed);
  L.anim.push(dt => { dish.rotation.y += dt * 0.25; });
  L.world.circle(0, -6, 2, 15);
  // generator shed + fuel tanks
  L.building(14, 28, 6, 4, 3, M('#ffffff', { map: tex.concrete(), roughness: 0.95 }), '#3b4652');
  [[20, 34], [22, 32]].forEach(p => L.barrel(p[0], p[1], '#c9a24a'));
  const tank = L.mesh(new THREE.CapsuleGeometry(1.1, 3.5, 8, 18), M('#d9dde2', { roughness: 0.4, metalness: 0.4 }), -14, 1.4, 34); tank.rotation.z = Math.PI / 2;
  for (const tx of [-15.6, -12.4]) { const cr = L.mesh(new THREE.TorusGeometry(1.15, 0.12, 10, 24, Math.PI), L.mats.dark, tx, 1.4, 34, Math.PI / 2, true); cr.rotation.set(Math.PI, Math.PI / 2, 0); L.mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.6, 10), L.mats.dark, tx, 0.3, 34.9, 0, false); L.mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.6, 10), L.mats.dark, tx, 0.3, 33.1, 0, false); }
  tank.position.y = 1.55;
  for (let i = 0; i < 7; i++) L.mesh(new THREE.CapsuleGeometry(0.025, 0.5, 4, 8), L.mats.metal, -11.6, 0.4 + i * 0.36, 35.0, 0, false).rotation.z = Math.PI / 2;
  L.world.box(-14, 34, 5.8, 2.4, 2.6);
  // antenna array west
  for (let i = 0; i < 4; i++) { L.mesh(new THREE.CylinderGeometry(0.06, 0.09, 8, 8), L.mats.metal, -44 + i * 3, 4, -8 + (i % 2) * 2.5, 0, true); L.mesh(new THREE.SphereGeometry(0.15, 10, 8), L.mats.red, -44 + i * 3, 8.1, -8 + (i % 2) * 2.5, 0, false); L.world.circle(-44 + i * 3, -8 + (i % 2) * 2.5, 0.15, 8); }
  // east dish on a plinth
  L.mesh(L.geo.rb(4, 1.2, 4, 0.2), L.mats.concrete, 34, 0.6, -30);
  const ed = L.mesh(new THREE.SphereGeometry(2.3, 24, 12, 0, Math.PI * 2, 0, 0.8), M('#eef1f4', { roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide }), 34, 3.2, -30); ed.rotation.x = -0.9;
  L.world.box(34, -30, 4, 4, 3);
  // watchtower
  const tw = new THREE.Group(); tw.position.set(40, 0, 38); L.root.add(tw);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 4.5, 8), L.mats.wood); l.position.set(sx * 1.1, 2.25, sz * 1.1); l.castShadow = true; tw.add(l); }
  const deck = new THREE.Mesh(L.geo.rb(3, 0.25, 3, 0.08), L.mats.wood); deck.position.y = 4.5; deck.castShadow = true; tw.add(deck);
  const rail = new THREE.Mesh(L.geo.rb(3, 1, 3, 0.1), new THREE.MeshStandardMaterial({ map: tex.wood(), transparent: true, opacity: 0.0 })); rail.position.y = 5.1; tw.add(rail);
  for (const s of [[0, 1.45, 0], [0, -1.45, 0], [1.45, 0, 1], [-1.45, 0, 1]]) { const r = new THREE.Mesh(L.geo.rb(s[2] ? 0.1 : 3, 0.9, s[2] ? 3 : 0.1, 0.04), L.mats.wood); r.position.set(s[0], 5.1, s[1]); tw.add(r); }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.2, 4), L.mats.ribsDark); roof.position.y = 7; roof.rotation.y = Math.PI / 4; roof.castShadow = true; tw.add(roof);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), L.mats.wood); p.position.set(sx * 1.4, 6.2, sz * 1.4); tw.add(p); }
  { // a wind sock on a short mast above the tower roof: a tapered striped sleeve that lifts and swings round as the gusts come and go
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.2, 8), M('#8a9096', { metalness: 0.7, roughness: 0.4 })); mast.position.set(0, 8.6, 0); tw.add(mast);
    const piv = new THREE.Group(); piv.position.set(0, 9.55, 0); tw.add(piv);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.018, 6, 16), M('#8a9096', { metalness: 0.7, roughness: 0.4 })); ring.rotation.y = Math.PI / 2; ring.position.x = 0.06; piv.add(ring);
    const sock = new THREE.Group(); sock.position.x = 0.06; piv.add(sock);
    for (let k = 0; k < 5; k++) { const r0 = 0.2 - k * 0.028, r1 = 0.2 - (k + 1) * 0.028;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 0.3, 14, 1, true), M(k % 2 ? '#e8e6e0' : '#d8572a', { roughness: 0.8, side: THREE.DoubleSide }));
      seg.rotation.z = Math.PI / 2; seg.position.x = 0.15 + k * 0.3; sock.add(seg); }
    L.anim.push(dt => { const t = performance.now() * 0.001, gu = (L.weatherObj && L.weatherObj.gust) || 0, lift = 0.35 + gu * 0.6 + Math.sin(t * 3.1) * 0.05;
      piv.rotation.y = 0.6 + Math.sin(t * 0.23) * 0.5 + Math.sin(t * 1.7) * 0.06 * (0.3 + gu);
      sock.rotation.z = -(Math.PI / 2) * (1 - lift) * 0.9; sock.rotation.x = Math.sin(t * 4.3) * 0.05 * (0.4 + gu); });
  }
  L.world.box(40, 38, 2.6, 2.6, 4.4, 0, { see: false });
  L.world.box(40, 38, 3, 3, 0.9, 4.6);
  // snowcat
  const sc = new THREE.Group(); sc.position.set(-19, 0, -22); sc.rotation.y = 0.3; L.root.add(sc);
  const scBody = new THREE.Mesh(L.geo.rb(2.2, 1.2, 4, 0.3), M('#d94f1c', { roughness: 0.45 })); scBody.position.y = 1.3; scBody.castShadow = true; sc.add(scBody);
  const cab = new THREE.Mesh(L.geo.rb(2, 1.1, 2, 0.3), M('#d94f1c', { roughness: 0.45 })); cab.position.set(0, 2.4, -0.5); cab.castShadow = true; sc.add(cab);
  const cw = new THREE.Mesh(L.geo.rb(2.05, 0.6, 1.6, 0.15), L.mats.glass); cw.position.set(0, 2.5, -0.5); sc.add(cw);
  for (const s of [-1, 1]) { const trk = new THREE.Mesh(L.geo.rb(0.6, 0.8, 4.4, 0.35), L.mats.rubber); trk.position.set(s * 1.2, 0.45, 0); trk.castShadow = true; sc.add(trk); for (let i = -1.6; i <= 1.6; i += 0.8) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.62, 14), L.mats.dark); w.rotation.z = Math.PI / 2; w.position.set(s * 1.2, 0.42, i); sc.add(w); } }
  L.world.box(-19, -22, 3.2, 4.6, 2.9);
  { // frozen puddles in the snow around the base: glassy blue-grey ice with a soft frosted rim and fine cracks across it
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
    const gr = x.createRadialGradient(64, 64, 20, 64, 64, 64); gr.addColorStop(0, 'rgba(118,150,178,1)'); gr.addColorStop(0.8, 'rgba(150,178,200,1)'); gr.addColorStop(1, 'rgba(240,245,250,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    x.strokeStyle = 'rgba(240,248,255,0.7)'; x.lineWidth = 1; for (let k = 0; k < 9; k++) { x.beginPath(); let px = 64, py = 64, a = Math.random() * 6.28; x.moveTo(px, py); for (let n = 0; n < 6; n++) { a += (Math.random() - 0.5) * 0.9; px += Math.cos(a) * 9; py += Math.sin(a) * 9; x.lineTo(px, py); } x.stroke(); }
    const iceM = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(c), transparent: true, roughness: 0.06, metalness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const [px, pz, r, sx] of [[-12, 4, 1.6, 1.4], [10, -6, 1.2, 1.1], [-4, -24, 2.0, 1.6], [20, 22, 1.4, 1.3], [-22, -8, 1.1, 1.2]]) {
      const ice = new THREE.Mesh(new THREE.CircleGeometry(r, 28), iceM); ice.rotation.x = -Math.PI / 2; ice.rotation.z = px; ice.scale.set(sx, 1, 1); ice.position.set(px, 0.02, pz); ice.renderOrder = 1; L.root.add(ice); }
  }
  { // a small weather station by the comms hut: a mast with a spinning cup anemometer, a wind vane, and a stack of white louvred discs shading the thermometer
    const ws = new THREE.Group(); ws.position.set(34, 0, 2); L.root.add(ws);
    const steel = M('#9aa0a6', { metalness: 0.7, roughness: 0.4 }), white = M('#eef0f2', { roughness: 0.6 });
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 3.2, 10), steel); mast.position.y = 1.6; ws.add(mast);
    for (let k = 0; k < 7; k++) { const d = new THREE.Mesh(new THREE.CylinderGeometry(0.16 - k * 0.004, 0.17 - k * 0.004, 0.025, 20), white); d.position.set(0.22, 1.5 + k * 0.045, 0); ws.add(d); }
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 6), steel); arm.rotation.z = Math.PI / 2; arm.position.set(0.11, 1.62, 0); ws.add(arm);
    const cups = new THREE.Group(); cups.position.y = 3.3; ws.add(cups);
    for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2, rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.28, 5), steel); rod.rotation.z = Math.PI / 2; rod.rotation.y = a; rod.position.set(Math.cos(a) * 0.14, 0, -Math.sin(a) * 0.14); cups.add(rod);
      const cup = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), white); cup.rotation.set(0, a, Math.PI / 2); cup.position.set(Math.cos(a) * 0.28, 0, -Math.sin(a) * 0.28); cups.add(cup); }
    const vane = new THREE.Group(); vane.position.y = 3.05; ws.add(vane);
    const vr = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.6, 6), steel); vr.rotation.x = Math.PI / 2; vane.add(vr);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.18, 3), white); tail.rotation.x = -Math.PI / 2; tail.scale.set(0.2, 1, 1); tail.position.z = -0.32; vane.add(tail);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 8), steel); tip.rotation.x = Math.PI / 2; tip.position.z = 0.33; vane.add(tip);
    L.anim.push(dt => { const t = performance.now() * 0.001, gu = (L.weatherObj && L.weatherObj.gust) || 0; cups.rotation.y += dt * (3 + gu * 9); vane.rotation.y = 0.6 + Math.sin(t * 0.23) * 0.5 + Math.sin(t * 1.9) * 0.05 * (0.3 + gu); });
  }
  // cover: crates, barrels, rocks
  [[6, 30, 1.2, 0, 2], [-6, 24, 1.1], [-8, 22.5, 1.1], [10, 12, 1.3, 0.3], [-14, 8, 1.2, 0, 2], [16, -8, 1.2], [18, -10, 1.0], [-10, -16, 1.3, 0, 2], [8, -24, 1.1], [24, -18, 1.2], [-38, 30, 1.2], [36, 20, 1.2, 0.2, 2], [-22, -6, 1.1], [4, 6, 1.0], [-40, -22, 1.2], [26, 42, 1.1]].forEach(c => L.crate(c[0], c[1], c[2], c[3] || 0, c[4] || 1));
  [[-12, 30], [-11, 31.5], [12, -26], [30, 2], [31, 1], [-34, -18], [-25, 0]].forEach(b => L.barrel(b[0], b[1]));
  [[-48, 10, 2.2], [46, -50, 2.8], [-30, 46, 1.8], [20, 50, 2], [48, 4, 1.6], [-50, -26, 2.4], [-6, -36, 1.4]].forEach(r => L.rock(r[0], r[1], r[2]));
  // lamps (day: no lights)
  [[-20, 22], [20, 18], [-12, -36], [14, -40]].forEach(p => L.lamp(p[0], p[1], 5, false));
  // ---- scenery: a parked truck, a line of power poles, a flag and the gate sign
  {
    const tr = new THREE.Group(); tr.position.set(-24, 0, 40); tr.rotation.y = Math.PI / 2; L.root.add(tr);
    const paint = M('#4a5a3e', { roughness: 0.45, metalness: 0.2 });
    const cab = new THREE.Mesh(new RoundedBoxGeometry(2.3, 1.7, 1.9, 5, 0.35), paint); cab.position.set(0, 1.75, 2.0); tr.add(cab);
    const hood = new THREE.Mesh(new RoundedBoxGeometry(2.2, 0.9, 1.3, 5, 0.3), paint); hood.position.set(0, 1.3, 3.4); tr.add(hood);
    const ws = new THREE.Mesh(new RoundedBoxGeometry(2.0, 0.75, 0.1, 3, 0.04), L.mats.glass); ws.position.set(0, 2.15, 2.96); ws.rotation.x = -0.15; tr.add(ws);
    const bed = new THREE.Mesh(new RoundedBoxGeometry(2.4, 0.5, 4.2, 4, 0.12), paint); bed.position.set(0, 1.1, -1.2); tr.add(bed);
    const tarpM = M('#5e6a4c', { map: tex.fabric('#5e6a4c', 'trucktarp'), roughness: 0.95, side: THREE.DoubleSide });
    const tarp = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 4.2, 28, 1, true, -Math.PI / 2, Math.PI), tarpM); tarp.rotation.set(-Math.PI / 2, 0, 0); tarp.position.set(0, 1.35, -1.2); tr.add(tarp);
    for (const [z, d] of [[3.2, 0], [-0.4, 0], [-2.4, 0]]) for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.42, 24), L.mats.rubber); w.rotation.z = Math.PI / 2; w.position.set(sx * 1.05, 0.55, z); tr.add(w); const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.44, 16), L.mats.metal); hub.rotation.z = Math.PI / 2; hub.position.copy(w.position); tr.add(hub); }
    for (const sx of [-1, 1]) { const hl = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), M('#fff6dc', { emissive: '#ffe9b0', emissiveIntensity: 0.4 })); hl.position.set(sx * 0.75, 1.45, 4.06); hl.scale.z = 0.5; tr.add(hl); }
    tr.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const snowTop = new THREE.Mesh(new THREE.SphereGeometry(1.2, 20, 8, 0, Math.PI * 2, 0, 0.5), L.mats.snowCap); snowTop.scale.set(0.95, 0.4, 1.7); snowTop.position.set(0, 2.45, -1.2); tr.add(snowTop);
    L.world.box(-24, 40, 8, 2.6, 2.6);
    // power poles along the west fence with sagging wires
    const pole = M('#5a4634', { map: tex.bark(), roughness: 0.9 });
    const pts = [];
    for (let z = 46; z >= -46; z -= 18.4) {
      const g = new THREE.Group(); g.position.set(-53, 0, z); L.root.add(g);
      const pm = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 9, 12), pole); pm.position.y = 4.5; pm.castShadow = true; g.add(pm);
      const cb = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 2.2, 4, 8), pole); cb.rotation.x = Math.PI / 2; cb.position.y = 8.4; g.add(cb);
      for (const o of [-1, 0, 1]) { const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 10), M('#c9d4dc', { roughness: 0.2 })); ins.position.set(0, 8.58, o * 1.0); g.add(ins); }
      L.world.circle(-53, z, 0.2, 9);
      pts.push(z);
    }
    const wireM = new THREE.MeshStandardMaterial({ color: 0x1c1f23, roughness: 0.6 });
    for (let i = 0; i < pts.length - 1; i++) for (const o of [-1, 0, 1]) {
      const a = new THREE.Vector3(-53, 8.7, pts[i] + o * 1.0), b = new THREE.Vector3(-53, 8.7, pts[i + 1] + o * 1.0);
      const mid = a.clone().lerp(b, 0.5); mid.y -= 0.9;
      const c = new THREE.QuadraticBezierCurve3(a, mid, b);
      L.root.add(new THREE.Mesh(new THREE.TubeGeometry(c, 20, 0.018, 5), wireM));
    }
    // flag that ripples in the wind
    const fp = L.mesh(new THREE.CylinderGeometry(0.06, 0.08, 8, 12), L.mats.metal, 9, 4, -44, 0, true); L.world.circle(9, -44, 0.1, 8);
    L.mesh(new THREE.SphereGeometry(0.1, 10, 8), M('#c9a24a', { metalness: 0.8, roughness: 0.3 }), 9, 8.05, -44, 0, false);
    const fc = document.createElement('canvas'); fc.width = 256; fc.height = 160; const fg = fc.getContext('2d');
    fg.fillStyle = '#1b2430'; fg.fillRect(0, 0, 256, 160); fg.strokeStyle = '#38d1c4'; fg.lineWidth = 10; fg.beginPath(); fg.arc(128, 80, 44, 0, Math.PI * 2); fg.stroke();
    fg.beginPath(); fg.moveTo(80, 92); fg.quadraticCurveTo(104, 60, 128, 86); fg.quadraticCurveTo(152, 112, 176, 74); fg.stroke();
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
    const fgeo = new THREE.PlaneGeometry(2.4, 1.5, 24, 10); fgeo.translate(1.2, 0, 0);
    const flag = new THREE.Mesh(fgeo, new THREE.MeshStandardMaterial({ map: ft, roughness: 0.9, side: THREE.DoubleSide })); flag.position.set(9.05, 7.1, -44); flag.castShadow = true; L.root.add(flag);
    const base = fgeo.attributes.position.array.slice();
    L.anim.push(dt => { const t = performance.now() * 0.001, a = fgeo.attributes.position; for (let i = 0; i < a.count; i++) { const x = base[i * 3], y = base[i * 3 + 1]; a.setZ(i, Math.sin(x * 2.6 - t * 5 + y * 0.6) * 0.16 * (x / 2.4) + Math.sin(x * 5 - t * 7) * 0.04 * (x / 2.4)); } a.needsUpdate = true; fgeo.computeVertexNormals(); });
    // gate sign at the south fence
    const sgT = tex.sign('KESSLER PASS RELAY', '#1b2430', '#e8b04a', 'kp');
    for (const sx of [-1.8, 1.8]) L.mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.6, 10), L.mats.metal, sx + 8, 1.3, 57.5, 0, true);
    const sg = new THREE.Mesh(new RoundedBoxGeometry(4.2, 1.1, 0.12, 3, 0.05), [L.mats.dark, L.mats.dark, L.mats.dark, L.mats.dark, new THREE.MeshStandardMaterial({ map: sgT }), new THREE.MeshStandardMaterial({ map: sgT })]); sg.position.set(8, 2.3, 57.5); sg.rotation.y = Math.PI; L.add(sg);
  }
  // ---- objectives
  const cA = L.console(12, 23, 0, 'A'), cB = L.console(-40, -12, Math.PI, 'B'), cC = L.console(30, -26, Math.PI / 2, 'C');
  const obj = [];
  const up = (c, x, z, mx, mz, n) => L.use({ id: 'up' + n, x, z, mx, mz, text: 'Take uplink ' + n + ' offline', useText: 'Cutting uplink ' + n, group: 'uplinks', onDone: () => c.setDone(['UPLINK ' + n, 'STATUS: OFFLINE', 'CARRIER LOST'], '#ff6a5a') });
  const uA = up(cA, 12, 24.4, 12, 24.6, 'A'), uB = up(cB, -40, -13.4, -40, -13.6, 'B'), uC = up(cC, 31.4, -26, 31.6, -26, 'C');
  obj.push({ id: 'uplinks', text: 'Take all three uplinks offline', spots: [uA, uB, uC], minDiff: 0 });
  // comms terminal for logs
  const term = L.console(28, 2.0, Math.PI, 'LOG');
  const lg = L.use({ id: 'logs', x: 28, z: 0.6, mx: 28, mz: 0.4, text: 'Download the relay logs', useText: 'Copying the relay logs', time: 3, onDone: () => term.setDone(['RELAY LOGS', 'COPY COMPLETE', 'MANIFEST: SALTMARSH'], '#e8b04a') });
  if (diff >= 1) obj.push({ id: 'logs', text: 'Download the relay logs in the comms hut', spots: [lg], minDiff: 1 }); else { lg.ring.visible = false; lg.disabled = true; }
  const trk = L.use({ id: 'tracker', x: -17.5, z: -20, mx: -17.4, mz: -19.6, text: 'Tag the snowcat with a tracker', useText: 'Fixing the tracker', time: 1.4 });
  if (diff >= 2) { obj.push({ id: 'tracker', text: 'Tag the snowcat with a tracker', spots: [trk], minDiff: 2 }); obj.push({ id: 'noalarm', text: 'Never let the alarm sound', type: 'noAlarm', minDiff: 2 }); }
  else { trk.ring.visible = false; trk.disabled = true; }
  obj.push({ id: 'exit', text: 'Reach the cable car station', type: 'exit', minDiff: 0 });
  L.exitMarker(0, -45);
  // ---- security
  L.camera(-30, 3.8, 3.6, Math.PI, 0.8);        // barracks front
  L.camera(22, 3.2, 8, -Math.PI / 2, 0.7);     // comms hut west
  L.camera(1.3, 9, -4.7, 0.4, 1.4);           // mast
  if (diff >= 1) L.camera(-28, 4.2, -22.6, 0.6, 0.6); // garage
  if (diff >= 2) L.camera(-6, 4.2, -46, Math.PI * 0.9, 0.8);
  L.panel(-25.95, 14, 1, 0); L.panel(22, 12.1, 0, 1); L.panel(-28, -25.45, 0, 1); L.panel(7.05, -50, 1, 0);
  // ---- pickups
  L.pickup('armor', -36, 20); L.pickup('ammo', 16, 25); L.pickup('ammo', -32, -36); L.pickup('armor', 36, -22);
  if (diff < 2) L.pickup('ammo', 2, 40);
  // ---- guards
  const style = 'snow';
  const G = [
    { x: 6, z: 26, patrol: [[6, 26], [-10, 26], [-10, 18], [6, 18]] },
    { x: -26, z: 22, patrol: [[-26, 22], [-26, 2], [-20, 2], [-20, 22]] },
    { x: 18, z: 14, patrol: [[18, 14], [34, 14], [34, 2], [18, 2]] },
    { x: 40, y: 4.6, z: 38, static: true, yaw: -Math.PI * 0.6 },
    { x: -38, z: -4, patrol: [[-38, -4], [-46, -16], [-34, -16]] },
    { x: 6, z: -12, patrol: [[6, -12], [-8, -12], [-8, 0], [6, 0]], officer: true, runner: true },
    { x: 26, z: -20, patrol: [[26, -20], [26, -34], [36, -36], [38, -24]] },
    { x: -2, z: -42, patrol: [[-6, -42], [6, -42]], yaw: Math.PI },
    { x: -26, z: -18, patrol: [[-26, -18], [-12, -18], [-12, -28]], minDiff: 1 },
    { x: 24, z: 40, patrol: [[24, 40], [30, 30], [20, 30]], minDiff: 1 },
    { x: 34, z: -6, patrol: [[34, -6], [44, -6], [44, -18]], minDiff: 1 },
    { x: -44, z: 32, patrol: [[-44, 32], [-30, 34], [-36, 44]], minDiff: 2 },
    { x: 12, z: -34, patrol: [[12, -34], [-4, -30], [-14, -38]], minDiff: 2 },
    { x: -12, z: 14, patrol: [[-12, 14], [2, 18], [-4, 6]], minDiff: 2, officer: true }
  ];
  G.filter(o => (o.minDiff || 0) <= diff).forEach((o, i) => L.spawns.push(Object.assign({ style: o.officer ? 'snowOfficer' : style, seed: i }, o)));
  L.reinf = [[-30, 2], [-28, -38], [0, -42], [28, 16]];
  L.weatherTint = 0xdde6ee;
  return obj;
}

function buildDocks(L, diff) {
  setRim(0.45, 0.58, 0.85, 0.32); setWet(1); // how much of the ground can show wet, glossy patches in this mission
  L.ground(tex.asphalt(), 26, '#c4c9ce', 0.3, 0.18);
  L.weather('rain');
  // water and quay edge to the north
  // the harbour swells: low rolling waves bend the surface on the graphics card, so the lamps' reflections wobble
  const water = new THREE.Mesh(new THREE.PlaneGeometry(400, 160, LOW_END ? 60 : 160, LOW_END ? 24 : 64), M('#ffffff', { map: tex.water(), roughness: 0.05, metalness: 0.6 }));
  water.material.map.repeat.set(40, 16); water.rotation.x = -Math.PI / 2; water.position.set(0, -1.2, -130); L.root.add(water);
  { const wu = { value: 0 }; water.material.onBeforeCompile = sh => { sh.uniforms.uWave = wu;
      sh.vertexShader = 'uniform float uWave;\nfloat wv(vec2 p){ return sin(p.x*0.21+uWave*1.1)*0.16 + sin(p.y*0.33-uWave*0.8+p.x*0.07)*0.11 + sin((p.x+p.y)*0.9+uWave*2.3)*0.035; }\n' + sh.vertexShader
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n{ float e=0.5; float h0=wv(position.xy); objectNormal = normalize(vec3(-(wv(position.xy+vec2(e,0.))-h0)/e, -(wv(position.xy+vec2(0.,e))-h0)/e, 1.0)); }')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += wv(position.xy) * smoothstep(-80.0, -30.0, position.y);'); };
    water.material.needsUpdate = true;
    L.anim.push(dt => { wu.value += dt; water.material.map.offset.x += dt * 0.01; water.material.map.offset.y += dt * 0.006; }); }
  L.reflectWater(water, 'docks');
  setCaustics([[-75, -56, 75, -52.5, -1.1, 0.4]]); L.anim.push(tickCaustics); // the quay wall above the swell
  // a pale line of foam where the swell slaps the quay wall
  { const fc = document.createElement('canvas'); fc.width = 256; fc.height = 32; const fg = fc.getContext('2d'); for (let i = 0; i < 900; i++) { const y = Math.random() ** 2 * 32; fg.fillStyle = `rgba(230,240,245,${0.5 * (1 - y / 32)})`; fg.beginPath(); fg.arc(Math.random() * 256, y, 0.6 + Math.random() * 1.8, 0, 7); fg.fill(); }
    const ft = new THREE.CanvasTexture(fc); ft.wrapS = THREE.RepeatWrapping; ft.repeat.set(30, 1);
    const foam = new THREE.Mesh(new THREE.PlaneGeometry(140, 1.6), new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false, opacity: 0.55 }));
    foam.rotation.x = -Math.PI / 2; foam.position.set(0, -1.08, -54.2); L.root.add(foam);
    L.anim.push(dt => { ft.offset.x += dt * 0.02; foam.material.opacity = 0.4 + Math.sin(performance.now() * 0.0012) * 0.15; }); }
  L.mesh(L.geo.rb(140, 1.4, 4, 0.2), L.mats.concrete, 0, -0.69, -51.5);
  {
    const bp = [[0.3, 0], [0.3, 0.06], [0.22, 0.1], [0.2, 0.42], [0.3, 0.48], [0.32, 0.56], [0.24, 0.62], [0, 0.64]].map(q => new THREE.Vector2(q[0], q[1]));
    const bg = new THREE.LatheGeometry(bp, 20), bm = M('#1b1d20', { roughness: 0.55, metalness: 0.5 });
    const tyre = new THREE.TorusGeometry(0.45, 0.18, 10, 22), tm = M('#141516', { roughness: 0.95 });
    for (let x = -50; x <= 50; x += 4) { L.mesh(bg, bm, x + 2, 0, -49.7, 0, false); const ty = new THREE.Mesh(tyre, tm); ty.position.set(x, -0.6, -53.55); L.add(ty, false); }
  }
  L.world.box(0, -52, 120, 4, 1, -1, { ray: false, see: false });
  { // channel buoys out in the harbour: a rounded float, a lattice top with a small lamp that blinks, rocking on the swell
    const buoys = [];
    for (const [bx, bz, col, ph] of [[-14, -61, '#b8382e', 0], [22, -67, '#2f7a4a', 1.7], [44, -75, '#b8382e', 3.1]]) {
      const b = new THREE.Group(); b.position.set(bx, -1.2, bz); b.scale.setScalar(1.4); L.root.add(b);
      const fl = M(col, { roughness: 0.55, emissive: col, emissiveIntensity: 0.18 }), dark = M('#2a2d31', { roughness: 0.7, metalness: 0.3 });
      const hull = new THREE.Mesh(new THREE.LatheGeometry([[0, -0.5], [0.55, -0.35], [0.7, 0], [0.62, 0.2], [0.3, 0.32], [0, 0.34]].map(p => new THREE.Vector2(p[0], p[1])), 20), fl); b.add(hull);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.69, 0.04, 6, 24), dark); band.rotation.x = Math.PI / 2; band.position.y = 0.02; b.add(band);
      for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2; const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.3, 6), fl); leg.position.set(Math.cos(a) * 0.17, 0.95, Math.sin(a) * 0.17); leg.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12); b.add(leg); }
      for (const y of [0.7, 1.2]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.15 - (y - 0.7) * 0.08, 0.02, 5, 14), fl); r.rotation.x = Math.PI / 2; r.position.y = y; b.add(r); }
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), new THREE.MeshBasicMaterial({ color: col === '#b8382e' ? 0xff5040 : 0x50ff80 })); lamp.position.y = 1.68; b.add(lamp);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.08, 10), dark); cap.position.y = 1.78; b.add(cap);
      buoys.push({ b, lamp, ph });
    }
    L.anim.push(dt => { const t = performance.now() * 0.001;
      for (const o of buoys) { o.b.position.y = -1.2 + Math.sin(t * 0.9 + o.ph) * 0.12; o.b.rotation.x = Math.sin(t * 0.7 + o.ph) * 0.08; o.b.rotation.z = Math.cos(t * 0.8 + o.ph * 1.3) * 0.08; o.lamp.visible = ((t + o.ph) % 2.5) < 0.8; } });
  }
  { // two round manhole covers in the yard, one with warm steam curling up out of its vent holes into the cold rain
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
    const steamTex = new THREE.CanvasTexture(c), puffs = [];
    for (const [mx, mz, steam] of [[-8, -28, true], [14, -18, false]]) {
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.03, 28), M('#2a2c2f', { metalness: 0.7, roughness: 0.55 })); lid.position.set(mx, 0.015, mz); L.root.add(lid);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.03, 6, 28), M('#3a3c40', { metalness: 0.6, roughness: 0.6 })); rim.rotation.x = Math.PI / 2; rim.position.set(mx, 0.02, mz); L.root.add(rim);
      for (const r of [0.14, 0.27, 0.38]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 4, 28), M('#1b1c1e')); ring.rotation.x = Math.PI / 2; ring.position.set(mx, 0.032, mz); L.root.add(ring); }
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, hd = new THREE.Mesh(new THREE.CircleGeometry(0.025, 8), M('#070708')); hd.rotation.x = -Math.PI / 2; hd.position.set(mx + Math.cos(a) * 0.2, 0.0315, mz + Math.sin(a) * 0.2); L.root.add(hd); }
      if (steam) for (let k = 0; k < 14; k++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, color: 0xd8dde2, transparent: true, opacity: 0, depthWrite: false })); sp.userData = { x: mx, z: mz, t: k / 14 }; L.root.add(sp); puffs.push(sp); }
    }
    L.anim.push(dt => { for (const sp of puffs) { const u = sp.userData; u.t = (u.t + dt * 0.28) % 1; const k = u.t;
      sp.position.set(u.x + Math.sin(k * 5 + u.z) * 0.25 + k * 0.6, 0.1 + k * 2.6, u.z + Math.cos(k * 4) * 0.2); sp.scale.setScalar(0.35 + k * 1.4); sp.material.opacity = 0.32 * Math.sin(k * Math.PI); } });
  }
  { // life rings on short posts along the quay edge: an orange and white ring with a grab line looped round it, in a small hooked bracket
    const ringG = new THREE.TorusGeometry(0.34, 0.075, 10, 28), orange = M('#d8542a', { roughness: 0.6 }), white = M('#e8e6e0', { roughness: 0.6 }), postM = M('#3a3f46', { metalness: 0.6, roughness: 0.5 });
    for (const px of [-36, -6, 26]) {
      const g = new THREE.Group(); g.position.set(px, 0, -51.6); L.root.add(g);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.4, 10), postM); post.position.y = 0.7; g.add(post);
      const hook = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.015, 6, 12, Math.PI), postM); hook.position.set(0, 1.25, 0.06); hook.rotation.z = Math.PI; g.add(hook);
      const ring = new THREE.Group(); ring.position.set(0, 0.95, 0.12); g.add(ring);
      ring.add(new THREE.Mesh(ringG, orange));
      for (let k = 0; k < 4; k++) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.078, 10, 6, Math.PI / 8), white); band.rotation.z = k * Math.PI / 2 - Math.PI / 16; ring.add(band); }
      const rope = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.01, 4, 36), M('#d8d0b8', { roughness: 0.9 })); rope.scale.set(1, 0.97, 1); ring.add(rope);
    }
  }
  { // a stack of worn wooden pallets in the yard and a hand pallet truck parked beside it, its forks slid under the bottom one
    const wood = M('#8a6a48', { map: tex.wood(), roughness: 0.9 }), red = M('#b8382e', { roughness: 0.5, metalness: 0.3 }), blk = M('#1a1b1d', { roughness: 0.6 });
    const stack = new THREE.Group(); stack.position.set(5, 0, -31); stack.rotation.y = 0.3; L.root.add(stack);
    for (let p = 0; p < 5; p++) { const y0 = p * 0.15, tw = (p % 2) * 0.06 - 0.03;
      for (let k = 0; k < 7; k++) { const sl = new THREE.Mesh(L.geo.rb(1.2, 0.022, 0.12, 0.008), wood); sl.position.set(tw, y0 + 0.13, -0.5 + k * 0.167); stack.add(sl); }
      for (const z of [-0.5, 0, 0.5]) { const st = new THREE.Mesh(L.geo.rb(1.2, 0.09, 0.1, 0.012), wood); st.position.set(tw, y0 + 0.06, z); stack.add(st); } }
    const jack = new THREE.Group(); jack.position.set(6.6, 0, -30.4); jack.rotation.y = 0.3 + Math.PI / 2; L.root.add(jack);
    for (const x of [-0.18, 0.18]) { const fork = new THREE.Mesh(L.geo.rb(0.16, 0.05, 1.1, 0.015), red); fork.position.set(x, 0.05, 0.45); jack.add(fork); const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 12), blk); wh.rotation.z = Math.PI / 2; wh.position.set(x, 0.04, 0.95); jack.add(wh); }
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.2, 4, 10), red); body.rotation.z = Math.PI / 2; body.position.set(0, 0.16, -0.12); jack.add(body);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.1, 8), blk); handle.position.set(0, 0.7, -0.3); handle.rotation.x = -0.35; jack.add(handle);
    const grip = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 6, 16), blk); grip.position.set(0, 1.25, -0.5); grip.rotation.x = -0.35; jack.add(grip);
  }
  // rain puddles that mirror the lamps
  const pudM = M('#1c2631', { roughness: 0.03, metalness: 0.6, transparent: true, opacity: 0.6 });
  for (let i = 0; i < 40; i++) { const px = (Math.random() - 0.5) * 100, pz = (Math.random() - 0.5) * 95 + 2; const g = new THREE.CircleGeometry(1 + Math.random() * 2.2, 28); const pa = g.attributes.position; for (let k = 1; k < pa.count; k++) { const f = 0.75 + Math.random() * 0.4; pa.setX(k, pa.getX(k) * f * 1.4); pa.setY(k, pa.getY(k) * f); } const pd = new THREE.Mesh(g, pudM); pd.rotation.set(-Math.PI / 2, 0, Math.random() * 3); pd.position.set(px, 0.015, pz); pd.receiveShadow = true; L.root.add(pd); }
  // ship along the quay (west) and the extraction boat (east)
  // cargo ship: a lofted hull with a sheer line, a waterline split, a deckhouse, funnel and mast
  {
    const ship = new THREE.Group(); ship.position.set(-18, -1.2, -63); L.root.add(ship);
    const N = 40, S = 18, len = 64, pos = [], col = [], idx = [];
    const below = new THREE.Color('#6a2420'), above = new THREE.Color('#25323d'), stripe = new THREE.Color('#d9d4c8');
    for (let i = 0; i <= N; i++) {
      const t = i / N, x = -len / 2 + t * len;
      let w = 6.2; if (t > 0.72) w *= Math.pow(Math.max(0, 1 - (t - 0.72) / 0.28), 0.65); if (t < 0.08) w *= 0.82 + 0.18 * (t / 0.08);
      w = Math.max(w, 0.05);
      const top = 7 + Math.pow(Math.max(0, t - 0.6) / 0.4, 2) * 1.6, depth = 8.5 - (t > 0.85 ? (t - 0.85) * 14 : 0);
      for (let j = 0; j <= S; j++) {
        const sj = -1 + 2 * j / S, a = Math.abs(sj);
        const y = top - depth * Math.pow(Math.max(0, 1 - Math.pow(a, 4)), 0.25);
        pos.push(x, y, w * sj);
        const c = y < 1.2 ? below : (y < 1.6 ? stripe : above); col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + S + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); hg.setIndex(idx); hg.computeVertexNormals();
    const hm = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide })); hm.castShadow = true; hm.receiveShadow = true; ship.add(hm);
    // deck plate following the hull outline
    const ds = new THREE.Shape(); ds.moveTo(-len / 2, -5.1); ds.lineTo(len * 0.22, -6.1); ds.quadraticCurveTo(len * 0.45, -3.4, len / 2 - 0.3, 0); ds.quadraticCurveTo(len * 0.45, 3.4, len * 0.22, 6.1); ds.lineTo(-len / 2, 5.1); ds.closePath();
    const dk = new THREE.Mesh(new THREE.ShapeGeometry(ds, 16), M('#5b5f58', { roughness: 0.85 })); dk.rotation.x = -Math.PI / 2; dk.position.y = 6.9; dk.receiveShadow = true; ship.add(dk);
    // bulwark rail along both sides
    const railM = M('#c9ccd0', { roughness: 0.4, metalness: 0.6 });
    for (const sd of [-1, 1]) { const pts = []; for (let i = 2; i <= N - 2; i++) { const t = i / N; let w = 6.2; if (t > 0.72) w *= Math.pow(Math.max(0, 1 - (t - 0.72) / 0.28), 0.65); if (t < 0.08) w *= 0.82 + 0.18 * (t / 0.08); pts.push(new THREE.Vector3(-len / 2 + t * len, 8.0 + Math.pow(Math.max(0, t - 0.6) / 0.4, 2) * 1.6, w * sd * 0.98)); }
      const cv = new THREE.CatmullRomCurve3(pts); ship.add(new THREE.Mesh(new THREE.TubeGeometry(cv, 60, 0.05, 6), railM));
      for (let k = 0; k < pts.length; k += 2) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 6), railM); st.position.copy(pts[k]); st.position.y -= 0.55; ship.add(st); } }
    // deckhouse aft with bridge wings, windows, funnel and mast
    const white = M('#e9e5da', { roughness: 0.6 });
    const dh = new THREE.Mesh(L.geo.rb(9, 9, 10.5, 0.35), white); dh.position.set(-24, 11.4, 0); dh.castShadow = true; ship.add(dh);
    const br = new THREE.Mesh(L.geo.rb(5, 2.6, 15, 0.3), white); br.position.set(-21.5, 17.2, 0); br.castShadow = true; ship.add(br);
    const winM = new THREE.MeshStandardMaterial({ color: '#0d1620', emissive: '#ffd79a', emissiveIntensity: 0.55, roughness: 0.1, metalness: 0.6 });
    for (let k = -6; k <= 6; k += 1.5) { const wn = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1), winM); wn.position.set(-18.98, 17.4, k); wn.rotation.y = Math.PI / 2; ship.add(wn); }
    for (let fl = 0; fl < 3; fl++) for (let k = -4; k <= 4; k += 2) { const wn = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), (fl + k) % 3 ? winM : M('#0d1620', { roughness: 0.1, metalness: 0.6 })); wn.position.set(-19.48, 9 + fl * 2.4, k); wn.rotation.y = Math.PI / 2; ship.add(wn); }
    const fun = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.7, 5, 24), M('#a8402e', { roughness: 0.5 })); fun.scale.z = 0.7; fun.position.set(-27, 18.4, 0); fun.rotation.z = 0.12; fun.castShadow = true; ship.add(fun);
    const fcap = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.32, 0.6, 24), M('#15181b')); fcap.scale.z = 0.7; fcap.position.set(-27.3, 20.9, 0); fcap.rotation.z = 0.12; ship.add(fcap);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 7, 10), railM); mast.position.set(-22, 22, 0); ship.add(mast);
    const yard = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4, 8), railM); yard.rotation.x = Math.PI / 2; yard.position.set(-22, 24, 0); ship.add(yard);
    const red = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshBasicMaterial({ color: '#ff3b2f' })); red.position.set(-22, 25.6, 0); ship.add(red);
    L.anim.push(() => { red.visible = (performance.now() % 1600) < 900; });
    // containers stacked on deck
    const dcol = ['#2f6f8f', '#a8402e', '#c9a24a', '#43704a', '#5b4e8c', '#8c8c8c'];
    for (let i = 0; i < 6; i++) for (let r = 0; r < 2; r++) { const h = 1 + ((i + r) % 3 > 0 ? 1 : 0); for (let st = 0; st < h; st++) { const c = new THREE.Mesh(L.geo.rb(6, 2.55, 2.45, 0.06), M(dcol[(i * 2 + r + st) % dcol.length], { map: tex.container(), roughness: 0.55, metalness: 0.3 })); c.position.set(-10 + i * 6.4, 8.2 + st * 2.6, r ? 1.35 : -1.35); c.castShadow = true; ship.add(c); } }
    // hawse pipe and anchor at the bow
    const anc = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.14, 8, 20, Math.PI), M('#1b1d20', { metalness: 0.6, roughness: 0.5 })); anc.position.set(26, 5, 3.3); anc.rotation.set(0, 0.6, Math.PI); ship.add(anc);
    // mooring lines from the ship to the bollards
    const ropeM = M('#b9a57a', { roughness: 0.9 });
    for (const [bx, sx] of [[-42, -40], [-34, -30], [2, 4], [10, 12]]) {
      const a = new THREE.Vector3(sx, 6.6 - 1.2, -63 + 6.0), b = new THREE.Vector3(bx, 0.55, -49.7), m = a.clone().lerp(b, 0.5); m.y -= 1.2;
      L.root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, m, b), 24, 0.05, 6), ropeM));
    }
  }
  const boat = new THREE.Group(); boat.position.set(30, -0.8, -55); L.root.add(boat);
  const bh = new THREE.Mesh(new THREE.CapsuleGeometry(1.2, 5, 6, 16), M('#e8ecef', { roughness: 0.3 })); bh.rotation.z = Math.PI / 2; bh.scale.set(0.7, 1, 1); boat.add(bh);
  const bc = new THREE.Mesh(L.geo.rb(2, 1, 1.6, 0.3), M('#203040')); bc.position.set(-0.5, 1, 0); boat.add(bc);
  L.anim.push(dt => { boat.position.y = -0.8 + Math.sin(performance.now() * 0.0012) * 0.08; boat.rotation.z = Math.sin(performance.now() * 0.0009) * 0.03; });
  // gantry crane over the quay
  const crane = (cx) => {
    const yel = M('#e3a92a', { roughness: 0.5, metalness: 0.3 });
    for (const sx of [-5, 5]) for (const sz of [-47, -40]) { L.mesh(L.geo.rb(0.8, 22, 0.8, 0.15), yel, cx + sx, 11, sz); L.world.box(cx + sx, sz, 0.9, 0.9, 22); }
    L.mesh(L.geo.rb(12, 1.4, 1.2, 0.2), yel, cx, 21.5, -47); L.mesh(L.geo.rb(12, 1.4, 1.2, 0.2), yel, cx, 21.5, -40);
    L.mesh(L.geo.rb(1.6, 1.6, 40, 0.3), yel, cx, 23, -48);
    L.mesh(L.geo.rb(3, 2.4, 3, 0.3), M('#d8dde2'), cx, 20.5, -44);
    // diagonal bracing, sill beams and wheel bogies
    const brace = (ax, ay, az, bx, by, bz) => { const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz), d = b.clone().sub(a); const m = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, d.length(), 8), yel); m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); m.castShadow = true; L.root.add(m); };
    for (const sx of [-5, 5]) { brace(cx + sx, 3, -47, cx + sx, 19, -40); brace(cx + sx, 3, -40, cx + sx, 19, -47); L.mesh(L.geo.rb(0.9, 0.9, 8, 0.15), yel, cx + sx, 1.6, -43.5); for (const sz of [-47, -40]) { const bg = L.mesh(L.geo.rb(1.4, 0.8, 2.2, 0.2), M('#3a3d42', { metalness: 0.5, roughness: 0.5 }), cx + sx, 0.4, sz); for (const wz of [-0.6, 0.6]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.3, 16), M('#15171a')); wh.rotation.z = Math.PI / 2; wh.position.set(cx + sx, 0.35, sz + wz); L.root.add(wh); } } }
    // trolley cables down to a spreader with a hanging container
    const hy = 9.5 + (cx > 0 ? 2.5 : 0), cab = M('#202326', { metalness: 0.6, roughness: 0.4 });
    for (const ox of [-0.9, 0.9]) for (const oz of [-0.9, 0.9]) { const cl = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 19.2 - hy, 5), cab); cl.position.set(cx + ox, (19.2 + hy) / 2, -44 + oz); L.root.add(cl); }
    L.mesh(L.geo.rb(6.4, 0.45, 2.6, 0.1), yel, cx, hy, -44);
    const hc = new THREE.Mesh(L.geo.rb(6, 2.55, 2.45, 0.06), M(cx > 0 ? '#2f6f8f' : '#a8402e', { map: tex.container(), roughness: 0.55, metalness: 0.3 })); hc.position.set(cx, hy - 1.55, -44); hc.castShadow = true; L.root.add(hc);
    const sw = cx; L.anim.push(() => { const k = Math.sin(performance.now() * 0.0007 + sw) * 0.02; hc.rotation.z = k; });
    // operator cab with lit windows
    const opc = L.mesh(L.geo.rb(2, 1.8, 2, 0.2), M('#d8dde2'), cx + 3.2, 20.2, -44);
    const ow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), new THREE.MeshStandardMaterial({ color: '#0d1620', emissive: '#ffd79a', emissiveIntensity: 0.6, roughness: 0.1 })); ow.position.set(cx + 3.2, 20.4, -42.98); L.root.add(ow);
  };
  crane(-8); crane(16);
  // warehouse and dock office
  L.building(-26, -20, 22, 14, 7, M('#ffffff', { map: tex.ribs(), color: '#6e7e8c', roughness: 0.6, metalness: 0.3 }), '#3b4652', { curved: true });
  for (const x of [-32, -24, -16]) L.mesh(L.geo.rb(4, 4.5, 0.2, 0.1), M('#c9a24a', { map: tex.ribs() }), x, 2.25, -12.9, 0, false);
  L.building(26, 18, 10, 7, 3.6, M('#ffffff', { map: tex.concrete(), roughness: 0.9 }), '#2a313a');
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(4, 1), new THREE.MeshStandardMaterial({ map: tex.sign('DOCK OFFICE', '#0b1420', '#e8b04a', 'do'), emissive: '#fff', emissiveMap: tex.sign('DOCK OFFICE', '#0b1420', '#e8b04a', 'do'), emissiveIntensity: 0.8 }));
  sg.position.set(26, 4.4, 21.6); L.add(sg, false);
  { // dock office detail: an air-con unit, steps, a lit window and a bench under the sign
    const ac = L.mesh(L.geo.rb(1.1, 0.8, 0.6, 0.08), M('#c9ccd0', { roughness: 0.5, metalness: 0.4 }), 29.5, 2.4, 21.8); const fan = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), M('#2a2d30')); fan.position.set(29.5, 2.4, 22.11); L.root.add(fan);
    for (let i = 0; i < 3; i++) L.mesh(L.geo.rb(1.8, 0.15, 0.4, 0.04), L.mats.concrete, 26, 0.08 + i * 0.15, 22.4 - i * 0.35);
    const lw = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), new THREE.MeshStandardMaterial({ color: '#1a1408', emissive: '#ffcf8a', emissiveIntensity: 1.0 })); lw.position.set(22.8, 1.9, 21.56); L.root.add(lw);
    const bench = L.mesh(L.geo.rb(1.6, 0.08, 0.45, 0.03), L.mats.wood, 23.5, 0.45, 22.3); for (const bx of [22.9, 24.1]) L.mesh(L.geo.rb(0.06, 0.45, 0.4, 0.02), L.mats.dark, bx, 0.22, 22.3);
  }
  L.building(40, 44, 8, 6, 3, M('#ffffff', { map: tex.concrete(), roughness: 0.9 }), '#5a2a22'); // gatehouse
  // forklift parked by the warehouse
  {
    const fk = new THREE.Group(); fk.position.set(-12, 0, -8); fk.rotation.y = 0.5; L.root.add(fk);
    const orange = M('#d8841c', { roughness: 0.5, metalness: 0.2 }), dark = M('#1e2124', { roughness: 0.6, metalness: 0.4 });
    const bd = new THREE.Mesh(L.geo.rb(1.3, 1.1, 2.3, 0.25), orange); bd.position.set(0, 0.85, 0); fk.add(bd);
    const cw = new THREE.Mesh(L.geo.rb(1.3, 0.9, 0.6, 0.3), dark); cw.position.set(0, 0.85, -1.2); fk.add(cw);
    for (const [x, z, r] of [[-0.68, 0.7, 0.36], [0.68, 0.7, 0.36], [-0.65, -0.8, 0.3], [0.65, -0.8, 0.3]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.28, 20), M('#121314', { roughness: 0.9 })); w.rotation.z = Math.PI / 2; w.position.set(x, r, z); fk.add(w); const hb = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, 0.3, 14), M('#9a9da2', { metalness: 0.7, roughness: 0.3 })); hb.rotation.z = Math.PI / 2; hb.position.set(x * 1.01, r, z); fk.add(hb); }
    for (const x of [-0.55, 0.55]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 8), dark); p.position.set(x, 2.1, -0.1); fk.add(p); const pf = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.6, 8), dark); pf.position.set(x, 2.1, 0.75); pf.rotation.x = -0.25; fk.add(pf); }
    const roof = new THREE.Mesh(L.geo.rb(1.25, 0.08, 1.2, 0.03), dark); roof.position.set(0, 2.82, 0.35); fk.add(roof);
    const seat = new THREE.Mesh(L.geo.rb(0.6, 0.5, 0.5, 0.15), M('#151617', { roughness: 0.8 })); seat.position.set(0, 1.6, -0.2); fk.add(seat);
    const whl = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.03, 6, 18), dark); whl.position.set(0, 1.85, 0.55); whl.rotation.x = -1.0; fk.add(whl);
    for (const x of [-0.35, 0.35]) { const ms = new THREE.Mesh(L.geo.rb(0.1, 2.6, 0.12, 0.03), dark); ms.position.set(x, 1.4, 1.25); fk.add(ms); const fo = new THREE.Mesh(L.geo.rb(0.12, 0.05, 1.2, 0.02), M('#5e6166', { metalness: 0.7, roughness: 0.4 })); fo.position.set(x, 0.12, 1.85); fk.add(fo); }
    const pal = new THREE.Mesh(L.geo.rb(1.1, 0.14, 1.1, 0.02), L.mats.wood || M('#8a6a44')); pal.position.set(0, 0.22, 1.85); fk.add(pal);
    const bx = new THREE.Mesh(L.geo.rb(0.9, 0.7, 0.9, 0.05), M('#a88a5c', { roughness: 0.9 })); bx.position.set(0, 0.65, 1.85); fk.add(bx);
    fk.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    L.world.circle(-12, -8, 1.6, 2.8);
  }
  // container rows
  const cols = ['#2f6f8f', '#a8402e', '#43704a', '#5b4e8c', '#8c8c8c', '#c9a24a', '#2d4f6c'];
  let ci = 0; const C = (x, z, ax, st, opts) => L.container(x, z, ax, opts && opts.col || cols[ci++ % cols.length], st, opts);
  [[-40, 30, true, 2], [-40, 22, true, 1], [-30, 34, true, 3], [-20, 30, true, 1], [-8, 36, true, 2], [-8, 28, true, 1],
  [6, 30, false, 2], [12, 34, false, 1], [12, 22, false, 2], [-2, 10, true, 1], [-14, 6, true, 2], [8, 2, false, 1],
  [40, 26, false, 2], [46, 6, false, 1], [40, -4, true, 2], [26, -10, true, 1], [10, -22, true, 2], [-2, -30, true, 1], [36, -30, true, 1], [44, -36, false, 2],
  [-44, -2, false, 1], [-46, 10, false, 2]].forEach(c => C(c[0], c[1], c[2], c[3]));
  C(20, 6, false, 1, { col: '#d86a1c', label: 'OC-7' }); C(-46, -34, true, 1, { col: '#d86a1c', label: 'OC-9' });
  [[-2, 44, 1.1], [18, 42, 1.2, 0, 2], [32, 4, 1.1], [-30, 8, 1.2], [4, -10, 1.0], [-12, -40, 1.2, 0, 2], [30, -40, 1.1]].forEach(c => L.crate(c[0], c[1], c[2], c[3] || 0, c[4] || 1));
  [[-6, 18], [-5, 19.2], [22, -20], [-36, -40], [34, 34]].forEach(b => L.barrel(b[0], b[1], '#8c2a20'));
  // lamps
  [[-34, 40], [0, 42], [30, 30], [-24, 14], [4, 16], [22, -2], [-12, -46], [26, -46], [44, 16], [-40, -26]].forEach(p => L.lamp(p[0], p[1], 7));
  // ---- objectives
  const obj = [];
  const t1 = L.use({ id: 'tag1', x: 21.5, z: 6, mx: 21.7, mz: 6, text: 'Tag container OC-7', useText: 'Fixing a tracker', time: 1.4 });
  const t2 = L.use({ id: 'tag2', x: -46, z: -32.6, mx: -46, mz: -32.4, text: 'Tag container OC-9', useText: 'Fixing a tracker', time: 1.4 });
  obj.push({ id: 'tags', text: 'Tag both Choir containers (OC-7 and OC-9)', spots: [t1, t2], minDiff: 0 });
  const term = L.console(26, 23.4, 0, 'MNF');
  const mf = L.use({ id: 'manifest', x: 26, z: 24.8, mx: 26, mz: 25, text: 'Copy the shipping manifest', useText: 'Copying the manifest', time: 3, onDone: () => term.setDone(['MANIFEST', 'COPY COMPLETE', 'BUYER: C. VALE'], '#e8b04a') });
  obj.push({ id: 'manifest', text: 'Copy the shipping manifest at the dock office', spots: [mf], minDiff: 0 });
  const cc = L.console(16, -36, Math.PI, 'CRN');
  const cr = L.use({ id: 'crane', x: 16, z: -37.4, mx: 16, mz: -37.6, text: 'Lock the crane controls', useText: 'Locking the crane', time: 2, onDone: () => cc.setDone(['CRANE 2', 'CONTROLS LOCKED'], '#ff6a5a') });
  if (diff >= 1) obj.push({ id: 'crane', text: 'Lock the crane controls so the ship cannot load', spots: [cr], minDiff: 1 }); else { cr.ring.visible = false; cr.disabled = true; }
  const ky = L.console(-26, -11.6, 0, 'KEY');
  const kk = L.use({ id: 'key', x: -26, z: -10.2, mx: -26, mz: -10, text: 'Recover the cipher key', useText: 'Pulling the cipher key', time: 2.2, onDone: () => ky.setDone(['CIPHER KEY', 'REMOVED'], '#e8b04a') });
  if (diff >= 2) { obj.push({ id: 'key', text: 'Recover the cipher key at the warehouse', spots: [kk], minDiff: 2 }); obj.push({ id: 'noalarm', text: 'Never let the alarm sound', type: 'noAlarm', minDiff: 2 }); }
  else { kk.ring.visible = false; kk.disabled = true; }
  obj.push({ id: 'exit', text: 'Reach the boat at the north quay', type: 'exit', minDiff: 0 });
  L.exitMarker(30, -47.5);
  // ---- security
  L.camera(26, 3.3, 21.6, 0.5, 0.8);
  L.camera(-14.9, 6, -13, Math.PI * 0.75, 0.7);
  L.camera(-8, 12, -40, Math.PI * 0.9, 1.2);
  if (diff >= 1) L.camera(36, 3.3, 41, Math.PI * 1.1, 0.7);
  if (diff >= 2) L.camera(16, 12, -40, Math.PI, 1);
  L.panel(20.95, 18, -1, 0); L.panel(-26, -12.9, 0, 1, 1.4); L.panel(36, 44, -1, 0); L.panel(-14.95, -24, 1, 0);
  // ---- pickups
  L.pickup('armor', -36, 26.3); L.pickup('ammo', 2, 20); L.pickup('ammo', 34, -18); L.pickup('armor', -10, -34);
  if (diff < 2) L.pickup('ammo', -24, 44);
  const G = [
    { x: -10, z: 42, patrol: [[-10, 42], [6, 40], [6, 46]] },
    { x: 0, z: 22, patrol: [[0, 22], [0, 4], [16, 14]] },
    { x: 30, z: 26, patrol: [[30, 26], [34, 12], [30, 12]], officer: true, runner: true },
    { x: -36, z: 14, patrol: [[-36, 14], [-20, 16], [-20, 20], [-36, 18]] },
    { x: 18, z: -6, patrol: [[18, -6], [34, -16], [20, -16]] },
    { x: -10, z: -24, patrol: [[-10, -24], [4, -26], [4, -38], [-10, -38]] },
    { x: 30, z: -44, patrol: [[22, -44], [42, -44]], yaw: Math.PI },
    { x: -40, z: -14, patrol: [[-40, -14], [-40, -30], [-30, -30]] },
    { x: 44, z: 40, patrol: [[44, 36], [34, 36]], minDiff: 1 },
    { x: -14, z: 0, patrol: [[-14, 0], [-34, 0], [-34, -6]], minDiff: 1 },
    { x: 10, z: -44, patrol: [[10, -44], [-20, -44]], minDiff: 1, officer: true },
    { x: 46, z: -20, patrol: [[46, -20], [46, 0], [36, -20]], minDiff: 2 },
    { x: -26, z: 26, patrol: [[-26, 26], [-12, 22], [-26, 20]], minDiff: 2 },
    { x: 6, z: 8, patrol: [[6, 8], [14, -4], [-4, -2]], minDiff: 2, officer: true }
  ];
  G.filter(o => (o.minDiff || 0) <= diff).forEach((o, i) => L.spawns.push(Object.assign({ style: o.officer ? 'dockOfficer' : 'dock', seed: i }, o)));
  L.reinf = [[40, 48], [-26, -6], [26, 12], [0, -46]];
  return obj;
}

// ---------------------------------------------------------------- mission 3: an original desert quarry at sunset
// a container shell with trapezoid ribs pressed into each wall, flat near the corner posts
function corrugated(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d, Math.round(w / 0.07), 1, Math.round(d / 0.07)); const p = g.attributes.position;
  const wave = t => { const f = ((t % 0.28) + 0.28) % 0.28 / 0.28; return f < 0.2 ? f / 0.2 : f < 0.5 ? 1 : f < 0.7 ? 1 - (f - 0.5) / 0.2 : 0; };
  for (let i = 0; i < p.count; i++) {
    const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i);
    if (Math.abs(Math.abs(X) - w / 2) < 1e-4 && Math.abs(Z) < d / 2 - 0.15) p.setX(i, X - Math.sign(X) * 0.035 * wave(Z));
    else if (Math.abs(Math.abs(Z) - d / 2) < 1e-4 && Math.abs(X) < w / 2 - 0.15) p.setZ(i, Z - Math.sign(Z) * 0.035 * wave(X));
    else if (Math.abs(Y - h / 2) < 1e-4 && Math.abs(X) < w / 2 - 0.1 && Math.abs(Z) < d / 2 - 0.1) p.setY(i, Y - 0.02 * wave(w > d ? X : Z));
  }
  g.computeVertexNormals(); return g;
}
function mesa(L, x, z, r, h, seed) {
  // a sandstone butte: a jittered column with layered rock bands
  const g = new THREE.CylinderGeometry(r * 0.78, r, h, 28, 10); const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const bands = [new THREE.Color('#b8643a'), new THREE.Color('#d8925a'), new THREE.Color('#a14e2e'), new THREE.Color('#e0b07a')];
  for (let k = 0; k < p.count; k++) {
    const y = p.getY(k), a = Math.atan2(p.getZ(k), p.getX(k)), yy = (y + h / 2) / h;
    const j = 1 + Math.sin(a * 5 + seed) * 0.08 + Math.sin(a * 11 + seed * 2 + y) * 0.05 + Math.sin(y * 0.9 + seed) * 0.04;
    p.setX(k, p.getX(k) * j); p.setZ(k, p.getZ(k) * j);
    const b = bands[Math.floor(yy * 7 + Math.sin(a * 3 + seed) * 0.4 + 7) % 4].clone().multiplyScalar(0.85 + Math.random() * 0.2);
    col[k * 3] = b.r; col[k * 3 + 1] = b.g; col[k * 3 + 2] = b.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const rk = tex.rock().clone(); rk.needsUpdate = true; rk.repeat.set(3, h / 6);
  const m = L.mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: rk, roughness: 0.95 }), x, h / 2 - 0.3, z, seed);
  L.world.circle(x, z, r * 0.95, h);
  return m;
}
function haulTruck(L, x, z, ry, label) {
  const t = new THREE.Group(); t.position.set(x, 0, z); t.rotation.y = ry; L.root.add(t);
  const yel = M('#ffffff', { map: tex.grime('#d8a22a', 'ht'), roughness: 0.6, metalness: 0.2 }), dk = M('#26292d', { roughness: 0.6, metalness: 0.4 }), dust = M('#ffffff', { map: tex.sand(), color: '#9a7a55', roughness: 0.95 });
  const bed = new THREE.Mesh(L.geo.rb(3.6, 1.8, 5.2, 0.35), yel); bed.position.set(0, 2.6, -0.9); bed.rotation.x = 0.05; t.add(bed);
  const load = new THREE.Mesh(new THREE.SphereGeometry(1.7, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), dust); load.scale.set(1, 0.45, 1.45); load.position.set(0, 3.45, -0.9); t.add(load);
  const cab = new THREE.Mesh(L.geo.rb(1.6, 1.4, 1.6, 0.3), yel); cab.position.set(-0.9, 3.1, 2.4); t.add(cab);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.7), M('#1c2a33', { roughness: 0.05, metalness: 0.7 })); win.position.set(-0.9, 3.3, 3.21); t.add(win);
  const deck = new THREE.Mesh(L.geo.rb(3.4, 0.4, 1.9, 0.12), dk); deck.position.set(0, 2.1, 2.3); t.add(deck);
  const grill = new THREE.Mesh(L.geo.rb(1.6, 1.2, 0.3, 0.1), dk); grill.position.set(0.6, 1.6, 3.2); t.add(grill);
  for (const [wx, wz] of [[-1.55, 2.3], [1.55, 2.3], [-1.55, -1.8], [1.55, -1.8]]) {
    const w = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.42, 14, 26), M('#18191b', { roughness: 0.92 })); w.rotation.y = Math.PI / 2; w.position.set(wx, 1.14, wz); t.add(w);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.5, 20), M('#c99a2a', { metalness: 0.4, roughness: 0.5 })); hub.rotation.z = Math.PI / 2; hub.position.set(wx, 1.14, wz); t.add(hub);
  }
  const lad = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.8, 6), dk); lad.position.set(-1.75, 1.6, 2.9); lad.rotation.z = 0.2; t.add(lad);
  if (label) { const s = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5), new THREE.MeshStandardMaterial({ map: tex.sign(label, '#111', '#e8b04a', 'ht' + label) })); s.position.set(1.81, 2.6, -0.9); s.rotation.y = Math.PI / 2; t.add(s); }
  t.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const c = Math.cos(ry), s2 = Math.sin(ry);
  L.world.box(x, z, Math.abs(c) * 3.8 + Math.abs(s2) * 7, Math.abs(s2) * 3.8 + Math.abs(c) * 7, 4.2);
  return t;
}
function buildQuarry(L, diff) {
  setRim(1.0, 0.62, 0.35, 0.4); setWet(0); // how much of the ground can show wet, glossy patches in this mission
  L.ground(tex.sand(), 30, '#f1d2a8', 0.96);
  L.weather('dust');
  L.mountains(14, 120, 180, false);
  // distant ranges warmed by the low sun
  L.root.children.filter(o => o.isMesh && o.material && o.material.vertexColors && o.position.length() > 100).forEach(o => { o.material = o.material.clone(); o.material.color = new THREE.Color('#e0a070'); });
  { // warm haze hanging low over the canyon floor at sunset
    const c = document.createElement('canvas'); c.width = 4; c.height = 128; const x = c.getContext('2d'); const gr = x.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,190,130,0)'); gr.addColorStop(0.6, 'rgba(255,180,120,0.35)'); gr.addColorStop(1, 'rgba(255,170,110,0.6)'); x.fillStyle = gr; x.fillRect(0, 0, 4, 128);
    const hz = new THREE.Mesh(new THREE.CylinderGeometry(95, 95, 26, 48, 1, true), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, side: THREE.BackSide, fog: false }));
    hz.position.y = 11; hz.renderOrder = 1; L.root.add(hz);
  }
  { // two small dust devils wandering across the pit floor: a twisting column of soft dust puffs, wide at the top
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
    const dm = new THREE.PointsMaterial({ color: 0xd8a578, size: 0.6, map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.22, depthWrite: false });
    const N = 90, devils = [];
    for (const [cx, cz, ph] of [[-18, 14, 0], [22, -12, 2.1]]) {
      const geo = new THREE.BufferGeometry(), pos = new Float32Array(N * 3), seed = [];
      for (let k = 0; k < N; k++) seed.push([Math.random(), Math.random() * Math.PI * 2]);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(geo, dm); pts.frustumCulled = false; pts.position.set(cx, 0, cz); L.root.add(pts);
      devils.push({ pts, pos, seed, cx, cz, ph });
    }
    L.anim.push(dt => { const t = performance.now() * 0.001;
      for (const d of devils) {
        d.pts.position.set(d.cx + Math.sin(t * 0.07 + d.ph) * 9, 0, d.cz + Math.cos(t * 0.05 + d.ph * 1.3) * 7);
        for (let k = 0; k < N; k++) { const [h0, a0] = d.seed[k], h = (h0 + t * 0.12) % 1, y = h * 7, r = 0.25 + h * h * 2.2 + Math.sin(t * 2 + a0) * 0.15, a = a0 + t * (4 - h * 2.5);
          d.pos[k * 3] = Math.cos(a) * r + Math.sin(y * 0.6 + t) * 0.4 * h; d.pos[k * 3 + 1] = y; d.pos[k * 3 + 2] = Math.sin(a) * r; }
        d.pts.geometry.attributes.position.needsUpdate = true; }
    });
  }
  { // two hawks riding the warm air high over the pit: long fingered wings held out, a fan tail, slow wide circles with the odd beat
    const ws = new THREE.Shape(); ws.moveTo(0, 0.05); ws.quadraticCurveTo(0.35, 0.12, 0.7, 0.06);
    for (let f = 0; f < 4; f++) { const z = 0.06 - f * 0.05; ws.lineTo(0.78 - f * 0.03, z - 0.02); ws.lineTo(0.66 - f * 0.03, z - 0.03); }
    ws.quadraticCurveTo(0.3, -0.12, 0, -0.06); ws.lineTo(0, 0.05);
    const wg = new THREE.ShapeGeometry(ws, 8); wg.rotateX(-Math.PI / 2);
    const fm = M('#5a3f2a', { roughness: 0.9, side: THREE.DoubleSide }), lm = M('#c9b494', { roughness: 0.9 });
    const tg = new THREE.Shape(); tg.moveTo(0, 0); tg.lineTo(0.12, -0.28); tg.quadraticCurveTo(0, -0.33, -0.12, -0.28); tg.lineTo(0, 0); const tgeo = new THREE.ShapeGeometry(tg, 6); tgeo.rotateX(-Math.PI / 2);
    const hawks = [];
    for (let k = 0; k < 2; k++) {
      const b = new THREE.Group(); L.root.add(b);
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.3, 4, 10), lm); body.rotation.x = Math.PI / 2; b.add(body);
      const hd = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), fm); hd.position.z = 0.24; b.add(hd);
      const bk = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 6), M('#2a2420')); bk.rotation.x = Math.PI / 2; bk.position.z = 0.3; b.add(bk);
      const tail = new THREE.Mesh(tgeo, fm); tail.position.z = -0.18; b.add(tail);
      const wl = new THREE.Group(), wr = new THREE.Group(); b.add(wl, wr);
      const ml = new THREE.Mesh(wg, fm); ml.scale.x = -1; wl.add(ml); wr.add(new THREE.Mesh(wg, fm));
      b.scale.setScalar(1.6); hawks.push({ b, wl, wr, cx: -5 + k * 14, cz: 4 - k * 10, r: 18 + k * 7, h: 26 + k * 6, sp: 0.07 + k * 0.025, ph: k * 2.6 });
    }
    L.anim.push(dt => { const t = performance.now() * 0.001;
      for (const o of hawks) { const a = t * o.sp + o.ph; o.b.position.set(o.cx + Math.cos(a) * o.r, o.h + Math.sin(a * 0.5) * 2, o.cz + Math.sin(a) * o.r);
        o.b.rotation.set(0, -a, 0.28); const beat = Math.max(0, Math.sin(t * 0.9 + o.ph * 3)) > 0.97 ? Math.sin(t * 14) * 0.5 : 0.08 + Math.sin(t * 1.3 + o.ph) * 0.04;
        o.wl.rotation.z = beat; o.wr.rotation.z = -beat; } });
  }
  // buttes ringing the quarry
  [[-50, -46, 9, 18], [-56, 4, 7, 14], [-46, 44, 8, 11], [52, -48, 10, 22], [56, 10, 7, 13], [56, 58, 6, 14], [0, -60, 12, 20], [-24, -56, 7, 15], [28, -58, 8, 18], [16, 58, 7, 10]].forEach((m, i) => mesa(L, m[0], m[1], m[2], m[3], i * 1.7));
  // the cut face: stepped benches on the north side of the pit
  [[-16, -46, 7, 9], [-3, -49, 8, 12], [11, -46, 7, 8], [-22, -34, 5, 6], [20, -38, 5, 5]].forEach((m, i) => mesa(L, m[0], m[1], m[2], m[3], 20 + i));
  L.world.box(0, -44, 60, 4, 7); L.world.box(-24, -36, 6, 18, 7); L.world.box(24, -36, 6, 18, 7);
  // rock spoil and boulders
  [[-20, 10, 1.6], [-28, 26, 2.2], [12, 30, 1.3], [34, -8, 1.8], [-36, -14, 2.4], [6, -20, 1.4], [40, 30, 2], [-8, 36, 1.2]].forEach(r => L.rock(r[0], r[1], r[2]));
  L.root.children.filter(o => o.isMesh && o.material && o.material.color && o.material.color.getHexString() === '8a8f96').forEach(o => { o.material = o.material.clone(); o.material.color.set('#b77a4a'); });
  // dry scrub and tyre tracks across the pit floor
  {
    const scrubM = M('#7a7a4a', { roughness: 0.95 }), twig = M('#5a4632', { roughness: 0.9 });
    const sp = [];
    for (let i = 0; i < 46; i++) { const x = (Math.random() - 0.5) * 100, z = (Math.random() - 0.5) * 100; if (Math.hypot(x - 4, z - 4) < 7 || Math.abs(x - 26) < 7 && Math.abs(z - 14) < 6) continue; sp.push([x, z]); }
    // dry desert bush: a spray of thin twigs from one root, small dusty leaf tufts at the tips; one shape, instanced
    const parts = [], vc = (g, c, j = 0.15) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), cc = new THREE.Color(c); for (let i = 0; i < n; i++) { const v = 1 - j + Math.random() * j * 2; a[i * 3] = cc.r * v; a[i * 3 + 1] = cc.g * v; a[i * 3 + 2] = cc.b * v; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * Math.PI * 2 + Math.random() * 0.3, tilt = 0.35 + Math.random() * 0.55, len = 0.5 + Math.random() * 0.45;
      const dir = new THREE.Vector3(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt));
      const tw = new THREE.CylinderGeometry(0.008, 0.02, len, 5); tw.translate(0, len / 2, 0); tw.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)); parts.push(vc(tw, '#5a4632'));
      for (let t = 0; t < 3; t++) { const lf = new THREE.IcosahedronGeometry(0.07 + Math.random() * 0.06, 1); lf.scale(1.3, 0.75, 1.3); const pt = dir.clone().multiplyScalar(len * (0.55 + t * 0.22)); lf.translate(pt.x + (Math.random() - 0.5) * 0.08, pt.y, pt.z + (Math.random() - 0.5) * 0.08); parts.push(vc(lf, Math.random() < 0.3 ? '#9a8a5a' : '#6f7446', 0.2)); }
    }
    const bushGeo = mergeGeometries(parts); bushGeo.computeVertexNormals();
    const bush = new THREE.InstancedMesh(bushGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), sp.length); // sweep fix: smooth leaf clumps instead of faceted green blocks
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    sp.forEach(([x, z], i) => { const sz = 0.7 + Math.random() * 0.7; q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.3); sc.set(sz, sz * (0.75 + Math.random() * 0.4), sz); m4.compose(new THREE.Vector3(x, 0, z), q, sc); bush.setMatrixAt(i, m4); });
    bush.castShadow = true; L.root.add(bush);
    const trackT = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d'); g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 64, 256); for (let y = 0; y < 256; y += 10) { g.fillStyle = 'rgba(70,45,25,0.35)'; g.fillRect(6, y, 20, 5); g.fillRect(38, y + 5, 20, 5); } const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; return t; })();
    const tm = new THREE.MeshBasicMaterial({ map: trackT, transparent: true, depthWrite: false });
    const track = (pts) => { const cv = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], 0.03, p[1]))); const N = 60, pos = [], uv = [], idx = []; const len = cv.getLength(); for (let i = 0; i <= N; i++) { const t = i / N, p = cv.getPoint(t), d = cv.getTangent(t), nx = -d.z, nz = d.x; pos.push(p.x + nx * 1.4, 0.03, p.z + nz * 1.4, p.x - nx * 1.4, 0.03, p.z - nz * 1.4); uv.push(0, t * len / 3, 1, t * len / 3); if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); const m = new THREE.Mesh(g, tm); m.renderOrder = 1; L.root.add(m); };
    track([[4, 4], [0, 14], [-10, 30], [-6, 46], [10, 52]]); track([[-14, -36], [-20, -20], [-28, -6], [-30, 10], [-22, 26]]); track([[30, 40], [26, 26], [14, 10], [4, 4]]);
  }
  { // a row of dusty traffic cones marking the haul lane, and a striped barrier on folding legs at its end
    const coneM = M('#e0662a', { roughness: 0.7 }), band = M('#e8e4da', { roughness: 0.6 }), baseM = M('#2a2826', { roughness: 0.9 });
    const coneG = new THREE.LatheGeometry([[0.0, 0.7], [0.03, 0.7], [0.17, 0.05], [0.17, 0.0], [0, 0]].map(q => new THREE.Vector2(q[0], q[1])), 18);
    for (let k = 0; k < 6; k++) { const c = new THREE.Group(); c.position.set(10 + k * 2.4, 0, 21 + Math.sin(k) * 0.3); c.rotation.y = k; L.root.add(c);
      c.add(new THREE.Mesh(coneG, coneM)); const b = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, 0.11, 18, 1, true), band); b.position.y = 0.42; c.add(b);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.04, 4), baseM); base.rotation.y = Math.PI / 4; base.position.y = 0.02; c.add(base); }
    const bar = new THREE.Group(); bar.position.set(25, 0, 21); bar.rotation.y = Math.PI / 2; L.root.add(bar);
    for (let k = 0; k < 6; k++) { const seg = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.26, 4, 8), k % 2 ? band : coneM); seg.rotation.z = Math.PI / 2; seg.scale.set(1, 1, 0.35); seg.position.set(-0.85 + k * 0.34, 0.9, 0); bar.add(seg); }
    for (const sx of [-0.8, 0.8]) for (const sz of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.0, 6), baseM); leg.position.set(sx, 0.46, sz * 0.12); leg.rotation.x = sz * 0.25; bar.add(leg); }
  }
  { // a few prickly pear cacti in the scrub round the edge of the pit: flat rounded pads branching from one another, with a couple of red fruits on the top pads
    const padM = M('#5f7a45', { roughness: 0.85 }), fruitM = M('#a8343a', { roughness: 0.6 });
    const padG = new THREE.SphereGeometry(0.22, 14, 10); padG.scale(1, 1.25, 0.28);
    for (const [cx, cz, sd] of [[-24, 18, 1], [26, 24, 2], [-30, -6, 3], [18, -26, 4]]) {
      const c = new THREE.Group(); c.position.set(cx, 0, cz); c.rotation.y = sd; L.root.add(c);
      const grow = (parent, depth, y, ang) => { const p = new THREE.Mesh(padG, padM); p.position.set(0, y, 0); p.rotation.z = ang; parent.add(p);
        if (depth < 2) for (const a of [-0.55, 0.5]) { if (((sd + depth) * 7 + a * 10) % 3 > 2.2) continue; const sub = new THREE.Group(); sub.position.set(Math.sin(-ang) * 0.24, y + Math.cos(ang) * 0.24, 0); sub.rotation.y = a * 1.6; parent.add(sub); grow(sub, depth + 1, 0.18, ang + a); }
        else { const f = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), fruitM); f.scale.set(1, 1.3, 1); f.position.set(Math.sin(-ang) * 0.27, y + Math.cos(ang) * 0.27, 0); parent.add(f); } };
      grow(c, 0, 0.26, 0);
    }
  }
  // conveyor on trestles up to the crusher
  {
    const dk = M('#3a3d42', { metalness: 0.5, roughness: 0.5 }), belt = M('#1d1e20', { roughness: 0.9 });
    const a = new THREE.Vector3(-30, 0.8, -6), b = new THREE.Vector3(-8, 9, -24), d = b.clone().sub(a), len = d.length();
    const bg = new THREE.Mesh(L.geo.rb(1.4, 0.25, len, 0.08), belt); bg.position.copy(a).add(b).multiplyScalar(0.5); bg.lookAt(b); bg.castShadow = true; L.root.add(bg);
    for (let i = 1; i < 6; i++) { const p = a.clone().lerp(b, i / 6); for (const s of [-0.6, 0.6]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, p.y, 8), dk); const off = new THREE.Vector3(s, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(d.x, d.z)); leg.position.set(p.x + off.x, p.y / 2, p.z + off.z); leg.castShadow = true; L.root.add(leg); } }
    const crusher = new THREE.Mesh(L.geo.rb(5, 5, 5, 0.5), M('#ffffff', { map: tex.grime('#6d7a84', 'cr'), metalness: 0.4, roughness: 0.6 })); crusher.position.set(-6, 6, -26); crusher.castShadow = true; L.root.add(crusher);
    const hop = new THREE.Mesh(new THREE.CylinderGeometry(3, 1.2, 3, 4, 1, true), M('#59646d', { metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide })); hop.rotation.y = Math.PI / 4; hop.position.set(-6, 10, -26); L.root.add(hop);
    for (const [lx, lz] of [[-8, -28], [-4, -28], [-8, -24], [-4, -24]]) L.mesh(new THREE.CylinderGeometry(0.2, 0.25, 3.5, 10), dk, lx, 1.75, lz);
    L.world.box(-6, -26, 5.5, 5.5, 8);
    const pile = new THREE.Mesh(new THREE.ConeGeometry(4.5, 3.2, 28, 4), M('#a8774c', { map: tex.sand(), roughness: 1 })); const pp = pile.geometry.attributes.position; for (let k = 0; k < pp.count; k++) if (pp.getY(k) < 1.5) { pp.setX(k, pp.getX(k) * (0.9 + Math.random() * 0.2)); pp.setZ(k, pp.getZ(k) * (0.9 + Math.random() * 0.2)); } pile.geometry.computeVertexNormals(); pile.position.set(-32, 1.6, -4); pile.castShadow = true; L.root.add(pile); L.world.circle(-32, -4, 3.6, 3);
  }
  // site office, workshop and the radio mast
  L.building(26, 14, 10, 7, 3.4, M('#ffffff', { map: tex.concrete(), color: '#e9d2b4', roughness: 0.9 }), '#7a3e26');
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.9), new THREE.MeshStandardMaterial({ map: tex.sign('SITE OFFICE', '#2a1a10', '#f0c070', 'so') })); sg.position.set(26, 4.1, 17.6); L.add(sg, false);
  L.hut(-30, 30, 12, 3.4, true, M('#c6a27a', { map: tex.ribs(), roughness: 0.6, metalness: 0.3 }));
  {
    const mt = M('#c9ccd0', { metalness: 0.6, roughness: 0.4 }), red = M('#b8322a', { roughness: 0.5 });
    for (let i = 0; i < 8; i++) { const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.28 - i * 0.025, 0.3 - i * 0.025, 3, 3, 1, true), i % 2 ? red : mt); seg.material.wireframe = false; seg.position.set(38, 1.5 + i * 3, -24); L.root.add(seg); }
    const dish = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.35), M('#e6e8ea', { roughness: 0.4, side: THREE.DoubleSide })); dish.rotation.x = -Math.PI / 2.4; dish.position.set(38.6, 16, -23.6); L.root.add(dish);
    const wire = M('#2a2d30', { roughness: 0.6 });
    for (const [ax, az] of [[30, -18], [46, -18], [38, -34]]) { const c = new THREE.QuadraticBezierCurve3(new THREE.Vector3(38, 22, -24), new THREE.Vector3((38 + ax) / 2, 10, (-24 + az) / 2), new THREE.Vector3(ax, 0.2, az)); L.root.add(new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.02, 4), wire)); L.mesh(L.geo.rb(0.5, 0.3, 0.5, 0.08), M('#5a5e63'), ax, 0.15, az); }
    const blink = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff3b2f' })); blink.position.set(38, 24.2, -24); L.root.add(blink); L.anim.push(() => { blink.visible = (performance.now() % 1400) < 700; });
    L.world.circle(38, -24, 0.6, 24);
  }
  // haul trucks, fuel tanks, a parked jeep for the exit
  haulTruck(L, 4, 4, 0.4, 'HT-14'); haulTruck(L, -14, -36, -0.3, 'HT-22');
  for (const [x, z] of [[14, -30], [17.5, -30]]) { L.mesh(new THREE.CapsuleGeometry(1.2, 4, 8, 20), M('#d8d4c8', { roughness: 0.5, metalness: 0.3 }), x, 1.6, z, 0).rotation.x = Math.PI / 2; L.world.box(x, z, 2.6, 6.6, 3); }
  [[-6, 18], [-5, 19.2], [30, 24], [-40, 18], [10, -10]].forEach(b => L.barrel(b[0], b[1], '#a8402e'));
  [[-18, 24, 1.1], [8, 22, 1.2, 0, 2], [34, 2, 1.0], [-38, -2, 1.2], [20, -12, 1.1], [-22, 2, 1.0, 0, 2]].forEach(c => L.crate(c[0], c[1], c[2], c[3] || 0, c[4] || 1));
  [[-34, 6], [30, 32], [44, -6], [-10, -44]].forEach(c => L.container(c[0], c[1], true, ['#8a5a3a', '#5a6a72', '#7a7a6a', '#a8402e'][Math.abs(c[0]) % 4], 1));
  // floodlight towers (off in the evening light) and the canyon road
  [[-20, 40], [20, -4], [-42, -26]].forEach(p => L.lamp(p[0], p[1], 8, false));
  const road = new THREE.Mesh(new THREE.PlaneGeometry(8, 70), M('#ffffff', { map: tex.sand(), color: '#c69a6c', roughness: 1 })); road.rotation.x = -Math.PI / 2; road.rotation.z = 0.25; road.position.set(30, 0.02, 30); road.receiveShadow = true; L.root.add(road);
  // ---- objectives
  const obj = [];
  const t1 = L.use({ id: 'tag1', x: 6.2, z: 4.6, text: 'Tag haul truck HT-14', useText: 'Fixing a tracker', time: 1.4 });
  const t2 = L.use({ id: 'tag2', x: -12, z: -35.6, text: 'Tag haul truck HT-22', useText: 'Fixing a tracker', time: 1.4 });
  obj.push({ id: 'tags', text: 'Tag both ore trucks carrying Choir cargo', spots: [t1, t2], minDiff: 0 });
  const term = L.console(26, 19.4, 0, 'BLS');
  const bs = L.use({ id: 'blast', x: 26, z: 20.8, text: 'Download the blast schedule', useText: 'Downloading', time: 3, onDone: () => term.setDone(['BLAST PLAN', 'DOWNLOADED', 'SITE 4: 06:10'], '#e8b04a') });
  obj.push({ id: 'blast', text: 'Download the blast schedule at the site office', spots: [bs], minDiff: 0 });
  const mc = L.console(38, -20.6, Math.PI, 'MST');
  const ms = L.use({ id: 'mast', x: 38, z: -19.2, text: 'Jam the radio mast', useText: 'Jamming the mast', time: 2.2, onDone: () => mc.setDone(['MAST RELAY', 'JAMMED'], '#ff6a5a') });
  if (diff >= 1) obj.push({ id: 'mast', text: 'Jam the radio mast so the crew cannot call for help', spots: [ms], minDiff: 1 }); else { ms.ring.visible = false; ms.disabled = true; }
  const wc = L.console(-30, 34.6, Math.PI, 'DET');
  const dl = L.use({ id: 'det', x: -30, z: 33.2, text: 'Recover the detonator log', useText: 'Copying the log', time: 2.2, onDone: () => wc.setDone(['DETONATOR LOG', 'COPIED'], '#e8b04a') });
  if (diff >= 2) { obj.push({ id: 'det', text: 'Recover the detonator log in the workshop', spots: [dl], minDiff: 2 }); obj.push({ id: 'noalarm', text: 'Never let the alarm sound', type: 'noAlarm', minDiff: 2 }); }
  else { dl.ring.visible = false; dl.disabled = true; }
  obj.push({ id: 'exit', text: 'Reach the jeep on the canyon road', type: 'exit', minDiff: 0 });
  L.exitMarker(40, 46);
  { // the getaway jeep on the canyon road
    const j = new THREE.Group(); j.position.set(43.5, 0, 47); j.rotation.y = 0.25 + Math.PI; L.root.add(j);
    const paint = M('#5d6248', { roughness: 0.55, metalness: 0.2 }), dk = M('#1c1d1f', { roughness: 0.7 }), chrome = M('#c8ccd0', { metalness: 0.9, roughness: 0.25 });
    const tub = new THREE.Mesh(new RoundedBoxGeometry(1.8, 0.8, 3.6, 5, 0.22), paint); tub.position.y = 0.95; j.add(tub);
    const hood = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.25, 1.3, 4, 0.1), paint); hood.position.set(0, 1.38, 1.1); j.add(hood);
    const grille = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.6, 0.1, 3, 0.04), dk); grille.position.set(0, 1.05, 1.82); j.add(grille);
    for (const sx of [-0.55, 0.55]) { const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 18), chrome); hl.rotation.x = Math.PI / 2; hl.position.set(sx, 1.15, 1.88); j.add(hl); }
    const ws = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.6, 0.05, 3, 0.02), M('#22303a', { roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.6 })); ws.position.set(0, 1.75, 0.42); ws.rotation.x = -0.2; j.add(ws);
    const bar = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.04, 8, 24, Math.PI), dk); bar.position.set(0, 1.35, -0.6); j.add(bar);
    for (const [x, z] of [[-0.95, 1.15], [0.95, 1.15], [-0.95, -1.15], [0.95, -1.15]]) { const w = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.17, 12, 24), M('#151617', { roughness: 0.95 })); w.rotation.y = Math.PI / 2; w.position.set(x, 0.46, z); j.add(w); const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.22, 16), M('#8a8d80', { metalness: 0.5, roughness: 0.5 })); hb.rotation.z = Math.PI / 2; hb.position.set(x, 0.46, z); j.add(hb); }
    const spare = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.15, 10, 22), M('#151617', { roughness: 0.95 })); spare.position.set(0, 1.1, -1.88); j.add(spare);
    for (const sx of [-0.4, 0.4]) { const seat = new THREE.Mesh(new RoundedBoxGeometry(0.55, 0.55, 0.5, 3, 0.12), M('#3a2e24', { roughness: 0.8 })); seat.position.set(sx, 1.45, -0.2); j.add(seat); }
    j.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }
  // ---- security
  L.camera(26, 3.2, 17.6, 0.2, 0.8); L.camera(-6, 8.8, -23.4, Math.PI * 0.1, 1);
  if (diff >= 1) L.camera(-30, 3.6, 26.5, Math.PI * 0.9, 0.7);
  L.panel(20.95, 14, -1, 0); L.panel(-24, 30, 1, 0); L.panel(38, -22.5, 0, 1); L.panel(-3.4, -26, 1, 0);
  L.pickup('armor', -38, 12); L.pickup('ammo', 10, 26); L.pickup('ammo', 30, -10); L.pickup('armor', -20, -20);
  const G = [
    { x: -4, z: 26, patrol: [[-4, 26], [12, 24], [12, 34]] },
    { x: 4, z: 10, patrol: [[4, 10], [-10, 12], [-10, 0]] },
    { x: 24, z: 22, patrol: [[24, 22], [34, 22], [34, 8]], officer: true, runner: true },
    { x: -34, z: 22, patrol: [[-34, 22], [-22, 36], [-40, 36]] },
    { x: 30, z: -16, patrol: [[30, -16], [44, -14], [44, -30]] },
    { x: -14, z: -28, patrol: [[-14, -28], [-2, -34], [-20, -40]] },
    { x: -30, z: -12, patrol: [[-30, -12], [-16, -14], [-30, 0]] },
    { x: 14, z: -36, patrol: [[14, -36], [22, -24]], yaw: Math.PI, minDiff: 1 },
    { x: 40, z: 30, patrol: [[40, 30], [32, 42]], minDiff: 1, officer: true },
    { x: -44, z: -8, patrol: [[-44, -8], [-44, 20]], minDiff: 1 },
    { x: 8, z: -12, patrol: [[8, -12], [22, 0], [6, 0]], minDiff: 2 },
    { x: -24, z: 44, patrol: [[-24, 44], [-8, 44]], minDiff: 2, officer: true }
  ];
  G.filter(o => (o.minDiff || 0) <= diff).forEach((o, i) => L.spawns.push(Object.assign({ style: o.officer ? 'desertOfficer' : 'desert', seed: i + 3 }, o)));
  L.reinf = [[44, 44], [-30, -30], [0, -40], [-40, 30]];
  return obj;
}

// ---------------------------------------------------------------- mission 4: an original lakeside villa garden at dusk
function hedge(L, x, z, len, alongX, h = 2.1) {
  const leaf = L.mats.leaf || (L.mats.leaf = M('#ffffff', { map: tex.grass(), color: '#4f7038', roughness: 0.95 }));
  const w = alongX ? len : 1.2, d = alongX ? 1.2 : len;
  const g = new RoundedBoxGeometry(w, h, d, 4, 0.5); const p = g.attributes.position;
  for (let k = 0; k < p.count; k++) { const j = Math.sin(p.getX(k) * 3.1 + p.getZ(k) * 2.3) * 0.06 + Math.sin(p.getY(k) * 4 + p.getX(k)) * 0.04; p.setX(k, p.getX(k) + j); p.setZ(k, p.getZ(k) + j); }
  g.computeVertexNormals();
  L.mesh(g, leaf, x, h / 2, z);
  const n = Math.floor(len / 1.4);
  for (let i = 0; i < n; i++) { const t = (i + 0.5) / n - 0.5; const b = L.mesh(new THREE.IcosahedronGeometry(0.55 + Math.random() * 0.2, 1), leaf, x + (alongX ? t * len : (Math.random() - 0.5) * 0.4), h - 0.1, z + (alongX ? (Math.random() - 0.5) * 0.4 : t * len)); b.scale.y = 0.6; }
  // a strip of low flowers along both long sides
  if (!L.flowerGeo) {
    const parts = [], st = new THREE.CylinderGeometry(0.008, 0.01, 0.22, 4); st.translate(0, 0.11, 0); parts.push(st.toNonIndexed());
    for (let k = 0; k < 5; k++) { const pe = new THREE.SphereGeometry(0.045, 6, 4); pe.scale(1.4, 0.4, 0.9); pe.translate(0.045, 0.23, 0); pe.rotateY(k / 5 * Math.PI * 2); parts.push(pe.toNonIndexed()); }
    const lv = new THREE.SphereGeometry(0.05, 6, 4); lv.scale(1.6, 0.3, 0.7); lv.translate(0.05, 0.1, 0); parts.push(lv.toNonIndexed());
    parts.forEach(q => q.deleteAttribute('uv'));
    L.flowerGeo = mergeGeometries(parts); L.flowerGeo.computeVertexNormals();
    L.flowerMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8 });
  }
  { const per = Math.floor(len * 11), fm = new THREE.InstancedMesh(L.flowerGeo, L.flowerMat, per * 2), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), c = new THREE.Color();
    const pal = ['#e8e2f0', '#d84a6a', '#f0c24a', '#9a6ad0', '#f4f0e6'];
    for (let side = 0; side < 2; side++) for (let i = 0; i < per; i++) {
      const t = (i + Math.random()) / per - 0.5, off = (side ? 1 : -1) * (0.72 + Math.random() * 0.4), sz = 0.6 + Math.random() * 0.5;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.3); sc.set(sz, sz, sz);
      m4.compose(new THREE.Vector3(x + (alongX ? t * len : off), 0, z + (alongX ? off : t * len)), q, sc); fm.setMatrixAt(side * per + i, m4);
      fm.setColorAt(side * per + i, c.set(pal[(Math.random() * pal.length) | 0]));
    }
    fm.receiveShadow = true; L.root.add(fm);
    // a soft bed of low leaves under the flowers
    const bedM = L.mats.bed || (L.mats.bed = M('#ffffff', { map: tex.grass(), color: '#3f5f2c', roughness: 0.95 }));
    for (const sd of [-1, 1]) { const bg = new THREE.CapsuleGeometry(0.24, len - 0.6, 4, 10); bg.rotateZ(Math.PI / 2); bg.scale(1, 0.4, 1); if (!alongX) bg.rotateY(Math.PI / 2); const bed = new THREE.Mesh(bg, bedM); bed.position.set(x + (alongX ? 0 : sd * 0.92), 0.04, z + (alongX ? sd * 0.92 : 0)); bed.receiveShadow = true; L.root.add(bed); } }
  L.world.box(x, z, alongX ? w : w + 0.5, alongX ? d + 0.5 : d, h); // sweep fix: the leafy bumps on top stuck out past the old box, so you could walk your head into the hedge
}
function topiary(L, x, z, s = 1) {
  const leaf = L.mats.leaf; L.mesh(new THREE.LatheGeometry([[0, 0], [0.42, 0], [0.5, 0.05], [0.58, 0.55], [0.62, 0.6], [0.5, 0.62]].map(q => new THREE.Vector2(q[0] * s, q[1] * s)), 24), M('#7a6a5a', { map: tex.concrete(), roughness: 0.8 }), x, 0, z);
  const b = L.mesh(new THREE.IcosahedronGeometry(0.8 * s, 3), leaf, x, 1.35 * s, z); L.world.circle(x, z, 0.7 * s, 2 * s);
}
function cypress(L, x, z, h = 6) {
  const g = new THREE.SphereGeometry(1, 20, 18); const p = g.attributes.position; for (let k = 0; k < p.count; k++) { const y = p.getY(k); const j = (1 + Math.sin(y * 9 + p.getX(k) * 5) * 0.06 + Math.sin(y * 23 + p.getZ(k) * 11) * 0.03) * (1 - 0.38 * Math.max(0, y)); p.setX(k, p.getX(k) * j); p.setZ(k, p.getZ(k) * j); } g.computeVertexNormals();
  const m = L.mesh(g, M('#ffffff', { map: tex.grass(), color: '#4a6a3c', roughness: 0.92 }), x, h / 2 + 0.3, z); m.scale.set(0.85, h / 2, 0.85); L.world.circle(x, z, 0.7, h);
}
function sedan(L, x, z, ry, col) {
  const c = new THREE.Group(); c.position.set(x, 0, z); c.rotation.y = ry; L.root.add(c);
  const paint = M(col, { roughness: 0.2, metalness: 0.6 }), glass = M('#0e1620', { roughness: 0.05, metalness: 0.8 }), chrome = M('#d9dde2', { roughness: 0.15, metalness: 1 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.75, 4.8, 5, 0.3), paint); body.position.y = 0.72; c.add(body);
  const cab = new THREE.Mesh(new RoundedBoxGeometry(1.65, 0.62, 2.4, 5, 0.28), glass); cab.position.set(0, 1.32, -0.25); cab.scale.set(1, 1, 1); c.add(cab);
  const roof = new THREE.Mesh(new RoundedBoxGeometry(1.6, 0.12, 2.0, 4, 0.05), paint); roof.position.set(0, 1.64, -0.3); c.add(roof);
  for (const [wx, wz] of [[-0.9, 1.5], [0.9, 1.5], [-0.9, -1.5], [0.9, -1.5]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 22), M('#111214', { roughness: 0.9 })); w.rotation.z = Math.PI / 2; w.position.set(wx, 0.36, wz); c.add(w); const h = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.27, 16), chrome); h.rotation.z = Math.PI / 2; h.position.set(wx, 0.36, wz); c.add(h); }
  for (const s of [-0.62, 0.62]) { const hl = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff3d0', emissiveIntensity: 1.2 })); hl.scale.set(1.3, 0.7, 0.4); hl.position.set(s, 0.82, 2.38); c.add(hl); const tl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshStandardMaterial({ color: '#600', emissive: '#ff2010', emissiveIntensity: 0.8 })); tl.scale.set(1.5, 0.6, 0.4); tl.position.set(s, 0.85, -2.38); c.add(tl); }
  const grill = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.22, 0.06, 3, 0.03), chrome); grill.position.set(0, 0.7, 2.42); c.add(grill);
  c.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const cs = Math.abs(Math.cos(ry)), sn = Math.abs(Math.sin(ry)); L.world.box(x, z, cs * 2 + sn * 4.9, sn * 2 + cs * 4.9, 1.7);
}
function stringLights(L, pts) {
  const wire = M('#1a1a1a', { roughness: 0.7 }), bulb = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffcf7a', emissiveIntensity: 2.4 });
  for (let i = 0; i < pts.length - 1; i++) {
    const a = new THREE.Vector3(...pts[i]), b = new THREE.Vector3(...pts[i + 1]), m = a.clone().lerp(b, 0.5); m.y -= 0.8;
    const cv = new THREE.QuadraticBezierCurve3(a, m, b); L.root.add(new THREE.Mesh(new THREE.TubeGeometry(cv, 16, 0.012, 4), wire));
    const n = Math.floor(a.distanceTo(b) / 1.2); for (let k = 1; k < n; k++) { const p = cv.getPoint(k / n); const s = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), bulb); s.position.copy(p); s.position.y -= 0.08; L.root.add(s); }
  }
  for (const p of pts) { const pole = L.mesh(new THREE.CylinderGeometry(0.05, 0.07, p[1], 8), M('#2a2420', { roughness: 0.6 }), p[0], p[1] / 2, p[2], 0, false); }
}
function buildGardens(L, diff) {
  setRim(0.7, 0.6, 0.9, 0.32); setWet(0.35); // how much of the ground can show wet, glossy patches in this mission
  L.ground(tex.grass(), 34, '#9ab27a', 0.96);
  L.weather('fireflies');
  L.mats.leaf = M('#ffffff', { map: tex.grass(), color: '#6c8f4c', roughness: 0.9 });
  L.mountains(10, 140, 190, false);
  // the lake to the east, with a low stone wall and a pier
  const water = new THREE.Mesh(new THREE.PlaneGeometry(120, 220), M('#ffffff', { map: tex.water(), color: '#6c74a8', roughness: 0.04, metalness: 0.7 }));
  water.material.map.repeat.set(14, 24); water.rotation.x = -Math.PI / 2; water.position.set(110, -0.6, 0); L.root.add(water);
  L.anim.push(dt => { water.material.map.offset.x += dt * 0.004; });
  L.reflectWater(water, 'gardens');
  setCaustics([[-4.5, -4.5, 4.5, 4.5, 0.62, 1.2], [47, -110, 53, 110, -0.6, 0.6]]); L.anim.push(tickCaustics); // fountain basin, lake wall
  L.mesh(L.geo.rb(2, 1, 120, 0.3), M('#ffffff', { map: tex.concrete(), color: '#cdbfa6', roughness: 0.9 }), 51, 0.2, 0);
  L.world.box(51, 0, 2, 120, 1.2, 0, { see: false, ray: false }); L.world.box(56, 0, 6, 120, 3, 0, { ray: false, see: false });
  { // reeds and cattails standing in the shallows below the wall, and lily pads drifting off them
    const parts = [], vc = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), cc = new THREE.Color(c); for (let i = 0; i < n; i++) { const v = 0.85 + Math.random() * 0.3; a[i * 3] = cc.r * v; a[i * 3 + 1] = cc.g * v; a[i * 3 + 2] = cc.b * v; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
    for (let k = 0; k < 14; k++) { const h = 1.1 + Math.random() * 0.8, bl = new THREE.ConeGeometry(0.018, h, 4, 3); bl.translate(0, h / 2, 0); const bp = bl.attributes.position; for (let i = 0; i < bp.count; i++) { const y = bp.getY(i) / h; bp.setX(i, bp.getX(i) + y * y * 0.25); } bl.rotateY(Math.random() * 6.3); bl.translate((Math.random() - 0.5) * 0.4, 0, (Math.random() - 0.5) * 0.4); parts.push(vc(bl, k % 3 ? '#5f7a3a' : '#7a7a44')); }
    for (let k = 0; k < 3; k++) { const x = (Math.random() - 0.5) * 0.3, z = (Math.random() - 0.5) * 0.3, h = 1.3 + Math.random() * 0.4; const st = new THREE.CylinderGeometry(0.006, 0.008, h, 4); st.translate(x, h / 2, z); parts.push(vc(st, '#6a7a3a')); const cat = new THREE.CapsuleGeometry(0.022, 0.12, 3, 6); cat.translate(x, h - 0.05, z); parts.push(vc(cat, '#5a3a22')); }
    const reedGeo = mergeGeometries(parts); reedGeo.computeVertexNormals();
    const spots = []; for (let z = -56; z < 56; z += 1.6 + Math.random() * 2.5) { if (z > -32 && z < -14) continue; if (Math.random() < 0.75) spots.push([52.6 + Math.random() * 1.2, z]); }
    const reeds = new THREE.InstancedMesh(reedGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), spots.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    spots.forEach(([x, z], i) => { const s = 0.8 + Math.random() * 0.5; q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.3); sc.set(s, s, s); m4.compose(new THREE.Vector3(x, -0.62, z), q, sc); reeds.setMatrixAt(i, m4); });
    L.root.add(reeds);
    L.anim.push(() => { const t = performance.now() * 0.001; reeds.rotation.z = Math.sin(t * 0.7) * 0.004; });
    const padM = M('#3f6a3a', { roughness: 0.4, side: THREE.DoubleSide }), padG = new THREE.CircleGeometry(0.32, 14, 0.4, Math.PI * 2 - 0.4);
    for (let i = 0; i < 26; i++) { const z = (Math.random() - 0.5) * 108; if (z > -33 && z < -13) continue; const pd = new THREE.Mesh(padG, padM); pd.rotation.set(-Math.PI / 2, 0, Math.random() * 6.3); pd.scale.setScalar(0.6 + Math.random() * 0.8); pd.position.set(54 + Math.random() * 4, -0.585, z); L.root.add(pd);
      if (Math.random() < 0.25) { const fl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), M('#f4e6ee', { emissive: '#3a2a30', roughness: 0.6 })); fl.position.set(pd.position.x, -0.58, pd.position.z); fl.scale.y = 0.8; L.root.add(fl); } }
  }
  { const pw = L.mats.wood; for (let i = 0; i < 14; i++) L.mesh(L.geo.rb(3, 0.12, 0.9, 0.04), pw, 54.5 + 0.0, 0.25, -30 + i * 1.0); for (let i = 0; i < 8; i++) L.mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.6, 8), pw, 53 + (i % 2) * 3, -0.2, -30 + Math.floor(i / 2) * 4); }
  { const boat = new THREE.Group(); boat.position.set(58.5, -0.45, -24); L.root.add(boat); const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 4.2, 6, 16), M('#f1ece2', { roughness: 0.25 })); hull.rotation.x = Math.PI / 2; hull.scale.set(1, 1, 0.55); boat.add(hull); const deck = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.1, 3.6, 3, 0.04), L.mats.wood); deck.position.y = 0.42; boat.add(deck); const ws = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.5, 0.1, 3, 0.04), M('#1a2630', { roughness: 0.05, metalness: 0.7, transparent: true, opacity: 0.7 })); ws.position.set(0, 0.7, 0.6); ws.rotation.x = -0.4; boat.add(ws); L.anim.push(() => { boat.position.y = -0.45 + Math.sin(performance.now() * 0.0011) * 0.05; }); }
  { // pier posts with rope rails and two lanterns, and lanterns hung in the gazebo
    const pw = L.mats.wood, rope = M('#b9a57a', { roughness: 0.9 });
    for (let i = 0; i < 5; i++) for (const px of [53.1, 55.9]) { L.mesh(new THREE.CylinderGeometry(0.07, 0.08, 1.1, 8), pw, px, 0.8, -30 + i * 3.3, 0, false); }
    for (const px of [53.1, 55.9]) { const c = new THREE.CatmullRomCurve3([0, 1, 2, 3, 4].map(i => new THREE.Vector3(px, 1.3 - (i % 2) * 0.12, -30 + i * 3.3))); L.root.add(new THREE.Mesh(new THREE.TubeGeometry(c, 40, 0.02, 5), rope)); }
    for (const pz of [-29.5, -18]) { const pole = L.mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.6, 8), M('#2a2420'), 55.9, 1.6, pz, 0, false); const lan = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshStandardMaterial({ color: '#ffe2b0', emissive: '#ffb860', emissiveIntensity: 2.2 })); lan.scale.y = 1.3; lan.position.set(55.9, 2.95, pz); L.root.add(lan); }
    const paper = new THREE.MeshStandardMaterial({ color: '#ffd9a8', emissive: '#ff9a4a', emissiveIntensity: 1.6, roughness: 0.8 });
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; const lp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), paper); lp.scale.y = 1.25; lp.position.set(34 + Math.cos(a) * 2.4, 3.1, 22 + Math.sin(a) * 2.4); L.root.add(lp); const st = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.4, 4), M('#222')); st.position.set(lp.position.x, 3.5, lp.position.z); L.root.add(st); }
    const gl = new THREE.PointLight(0xffa860, 6, 8, 2); gl.position.set(34, 2.8, 22); L.root.add(gl);
  }
  // the villa: a long house with a terrace, and the study pavilion and boathouse
  const plaster = M('#ffffff', { map: tex.concrete(), color: '#efe2c8', roughness: 0.85 });
  L.building(0, -40, 34, 12, 6.5, plaster, '#8a3a26');
  L.mesh(L.geo.rb(34, 0.4, 5, 0.15), M('#ffffff', { map: tex.paving(), roughness: 0.8 }), 0, 0.2, -31.5);
  for (let i = -4; i <= 4; i++) L.mesh(new THREE.CylinderGeometry(0.22, 0.26, 3.2, 14), M('#efe9dc', { roughness: 0.6 }), i * 3.8, 1.6, -29.5);
  L.mesh(L.geo.rb(34, 0.35, 0.8, 0.1), M('#efe9dc', { roughness: 0.6 }), 0, 3.3, -29.5);
  { // villa detail: a stone balustrade on the terrace, shutters and lit windows, wall lanterns and a front door with steps
    const stone = M('#efe9dc', { roughness: 0.6 });
    const bal = new THREE.LatheGeometry([[0, 0], [0.07, 0], [0.07, 0.06], [0.04, 0.12], [0.075, 0.32], [0.045, 0.5], [0.06, 0.56], [0, 0.58]].map(q => new THREE.Vector2(q[0], q[1])), 12);
    const inst = new THREE.InstancedMesh(bal, stone, 120); let n = 0; const m4 = new THREE.Matrix4();
    for (let x = -16.5; x <= 16.5; x += 0.32) { if (Math.abs(x) < 1.8) continue; if (n >= 120) break; m4.makeTranslation(x, 0.4, -29.1); inst.setMatrixAt(n++, m4); }
    inst.count = n; inst.castShadow = true; L.root.add(inst);
    for (const sx of [-1, 1]) L.mesh(L.geo.rb(15, 0.12, 0.3, 0.05), stone, sx * 9.2, 1.0, -29.1);
    for (let i = 0; i < 4; i++) L.mesh(L.geo.rb(4, 0.18, 0.7, 0.05), stone, 0, 0.09 + i * 0.1 - 0.0, -28.6 + i * -0.0 + (3 - i) * 0.35);
    const shutM = M('#3f5a4a', { roughness: 0.7 }), winM = new THREE.MeshStandardMaterial({ color: '#2a2016', emissive: '#ffc47a', emissiveIntensity: 1.1, roughness: 0.3 });
    for (let k = -14; k <= 14; k += 3.5) { if (Math.abs(k) < 2) continue; for (const yy of [1.7, 4.4]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.4), winM); w.position.set(k, yy, -33.94); L.root.add(w);
      const fr = L.mesh(L.geo.rb(1.2, 1.6, 0.08, 0.03), stone, k, yy, -33.98, 0, false); fr.scale.z = 0.6;
      for (const sx of [-1, 1]) { const sh = L.mesh(L.geo.rb(0.5, 1.45, 0.06, 0.03), shutM, k + sx * 0.82, yy, -33.9, sx * 0.25, false); }
    } }
    const door = new THREE.Mesh(new RoundedBoxGeometry(1.8, 2.8, 0.12, 3, 0.05), M('#4a2e1e', { map: tex.wood(), roughness: 0.6 })); door.position.set(0, 1.5, -33.9); L.root.add(door);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.1, 8, 24, Math.PI), stone); arch.position.set(0, 2.9, -33.85); L.root.add(arch);
    for (const sx of [-1.6, 1.6]) { const lan = new THREE.Group(); lan.position.set(sx, 2.6, -33.6); L.root.add(lan);
      lan.add(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.35, 6), new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffcf7a', emissiveIntensity: 2 })));
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.16, 6), M('#1d1d1d', { metalness: 0.6, roughness: 0.4 })); cap.position.y = 0.25; lan.add(cap); }
  }
  L.building(-34, 6, 8, 7, 3.6, plaster, '#8a3a26');
  L.building(44, -18, 8, 6, 3.4, M('#ffffff', { map: tex.wood(), color: '#9a7a5a', roughness: 0.85 }), '#3a4a42');
  { // a pergola with climbing vines beside the study pavilion, and boat doors on the boathouse facing the lake
    const wd = L.mats.wood, vine = L.mats.leaf;
    for (const [px, pz] of [[-28.5, 2], [-28.5, 10], [-25.5, 2], [-25.5, 10]]) { L.mesh(new THREE.CylinderGeometry(0.1, 0.12, 2.8, 10), M('#efe9dc', { roughness: 0.6 }), px, 1.4, pz); L.world.circle(px, pz, 0.15, 2.8); }
    for (let i = 0; i < 7; i++) L.mesh(L.geo.rb(3.6, 0.12, 0.14, 0.03), wd, -27, 2.88, 1.6 + i * 1.4);
    for (const px of [-28.5, -25.5]) L.mesh(L.geo.rb(0.16, 0.16, 9, 0.03), wd, px, 2.75, 6);
    for (let i = 0; i < 26; i++) { const b = L.mesh(new THREE.IcosahedronGeometry(0.28 + Math.random() * 0.25, 1), vine, -27 + (Math.random() - 0.5) * 3.4, 3.0 + Math.random() * 0.2, 1.6 + Math.random() * 8.8, 0, false); b.scale.y = 0.55; }
    const bd = M('#ffffff', { map: tex.wood(), color: '#6a4a32', roughness: 0.8 });
    for (const sz of [-1, 1]) { const d = L.mesh(new RoundedBoxGeometry(0.1, 2.4, 1.9, 3, 0.03), bd, 48.05, 1.3, -18 + sz * 1.0, 0, false); }
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#ffcf7a', emissiveIntensity: 2 })); lamp.position.set(48.2, 2.9, -18); L.root.add(lamp);
  }
  // paths: a cross of paving around the fountain, and the gravel forecourt with the cars
  for (const [x, z, w, d] of [[0, 0, 4, 64], [0, 0, 70, 4], [-17, 30, 30, 14]]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), M('#ffffff', { map: tex.paving(), roughness: 0.85 })); p.material.map = p.material.map.clone(); p.material.map.needsUpdate = true; p.material.map.repeat.set(w / 4, d / 4); p.rotation.x = -Math.PI / 2; p.position.set(x, 0.015, z); p.receiveShadow = true; L.root.add(p); }
  sedan(L, -22, 30, Math.PI / 2, '#1c2a3e'); sedan(L, -12, 28, Math.PI / 2 + 0.15, '#5a1e24'); sedan(L, -28, 26, -Math.PI / 2, '#d8d4cc');
  // fountain at the centre
  {
    const stone = M('#ffffff', { map: tex.concrete(), color: '#d8cdb8', roughness: 0.8 });
    const basin = new THREE.LatheGeometry([[0, 0], [4.2, 0], [4.4, 0.2], [4.4, 0.7], [4.1, 0.8], [3.9, 0.5], [0, 0.5]].map(p => new THREE.Vector2(p[0], p[1])), 40);
    L.mesh(basin, stone, 0, 0, 0);
    const wat = new THREE.Mesh(new THREE.CircleGeometry(3.95, 40), M('#5a6a98', { roughness: 0.03, metalness: 0.7 })); wat.rotation.x = -Math.PI / 2; wat.position.y = 0.62; L.root.add(wat);
    const col = new THREE.LatheGeometry([[0, 0], [0.5, 0], [0.35, 0.3], [0.3, 1.6], [1.4, 1.8], [1.5, 2.0], [0.3, 2.1], [0.2, 2.8], [0.5, 3.0], [0, 3.1]].map(p => new THREE.Vector2(p[0], p[1])), 28);
    L.mesh(col, stone, 0, 0.5, 0);
    const jet = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xdfe8ff, size: 0.07, transparent: true, opacity: 0.7, depthWrite: false })); const jn = 220, jp = new Float32Array(jn * 3), jv = []; for (let i = 0; i < jn; i++) { jv.push([Math.random() * 1.2, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6]); } jet.geometry.setAttribute('position', new THREE.BufferAttribute(jp, 3)); L.root.add(jet);
    L.anim.push(() => { const t = performance.now() * 0.001; for (let i = 0; i < jn; i++) { const k = (t * 0.6 + jv[i][0]) % 1.2; const a = i * 2.4; const r = k * 1.6; jp[i * 3] = Math.cos(a) * r; jp[i * 3 + 1] = 3.6 + k * 1.8 - k * k * 2.6; jp[i * 3 + 2] = Math.sin(a) * r; } jet.geometry.attributes.position.needsUpdate = true; });
    // rings spreading on the basin where the falling water lands, and a little mist where it splashes
    { const rm = new THREE.MeshBasicMaterial({ color: 0xdfe8ff, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }); const rings = [];
      for (let i = 0; i < 10; i++) { const rg = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 28), rm.clone()); rg.rotation.x = -Math.PI / 2; const a = i / 10 * Math.PI * 2 + Math.random() * 0.4, d = 1.4 + Math.random() * 1.3; rg.position.set(Math.cos(a) * d, 0.625, Math.sin(a) * d); rg.userData.ph = Math.random(); L.root.add(rg); rings.push(rg); }
      const mist = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xeef4ff, size: 0.22, transparent: true, opacity: 0.22, depthWrite: false, map: (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })() })); const mn = 60, mp = new Float32Array(mn * 3); mist.geometry.setAttribute('position', new THREE.BufferAttribute(mp, 3)); L.root.add(mist);
      L.anim.push(() => { const t = performance.now() * 0.001;
        for (const rg of rings) { const k = (t * 0.7 + rg.userData.ph) % 1; rg.scale.setScalar(0.08 + k * 0.5); rg.material.opacity = 0.45 * (1 - k); }
        for (let i = 0; i < mn; i++) { const a = i * 2.39 + t * 0.2, k = (t * 0.5 + i * 0.13) % 1, d = 1.6 + (i % 5) * 0.2; mp[i * 3] = Math.cos(a) * d; mp[i * 3 + 1] = 0.68 + k * 0.5; mp[i * 3 + 2] = Math.sin(a) * d; } mist.geometry.attributes.position.needsUpdate = true; }); }
    L.world.circle(0, 0, 4.4, 0.8);
    const pl = new THREE.PointLight(0x9ac0ff, 8, 9, 2); pl.position.set(0, 1.2, 0); L.root.add(pl);
  }
  // gazebo by the lake
  {
    const gx = 34, gz = 22, wht = M('#f1ece2', { roughness: 0.5 });
    L.mesh(new THREE.CylinderGeometry(4, 4.2, 0.4, 8), M('#ffffff', { map: tex.paving(), roughness: 0.8 }), gx, 0.2, gz);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + Math.PI / 8; if (i === 5) continue; L.mesh(new THREE.CylinderGeometry(0.14, 0.17, 3.2, 12), wht, gx + Math.cos(a) * 3.6, 2, gz + Math.sin(a) * 3.6); L.world.circle(gx + Math.cos(a) * 3.6, gz + Math.sin(a) * 3.6, 0.2, 3.4); }
    const roof = new THREE.LatheGeometry([[0, 2.2], [1, 2.0], [3, 1.0], [4.3, 0.15], [4.2, 0]].map(p => new THREE.Vector2(p[0], p[1])), 8); L.mesh(roof, M('#3a4a42', { roughness: 0.6, side: THREE.DoubleSide }), gx, 3.55, gz, Math.PI / 8);
    L.mesh(new THREE.SphereGeometry(0.25, 12, 8), M('#c9a24a', { metalness: 0.8, roughness: 0.3 }), gx, 5.85, gz);
    L.mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.08, 24), L.mats.wood, gx, 1.1, gz); L.mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.7, 12), L.mats.wood, gx, 0.75, gz); L.world.circle(gx, gz, 1, 1.1);
  }
  // hedges, topiary, cypresses and the outer garden wall
  [[-12, -12, 16, true], [12, -12, 16, true], [-12, 12, 16, true], [12, 12, 16, true], [-22, -4, 12, false], [22, 4, 12, false], [-32, -20, 14, true], [26, -26, 10, true], [-40, 40, 18, true], [20, 38, 16, true], [-46, -10, 20, false], [36, 6, 10, false]].forEach(h => hedge(L, h[0], h[1], h[2], h[3]));
  [[-5, -6], [5, -6], [-5, 6], [5, 6], [-20, 12], [20, -12], [14, 26], [-30, -30], [30, -34], [-8, 44], [8, 44]].forEach(t => topiary(L, t[0], t[1], 1));
  for (let i = -5; i <= 5; i++) { cypress(L, i * 8, 54, 7 + (i % 2)); }
  for (let i = -3; i <= 3; i++) { cypress(L, -54, i * 12, 6.5); }
  L.mesh(L.geo.rb(110, 2.4, 1, 0.3), plaster, 0, 1.2, 58); L.world.box(0, 58, 110, 1.2, 3);
  L.mesh(L.geo.rb(1, 2.4, 116, 0.3), plaster, -58, 1.2, 0); L.world.box(-58, 0, 1.2, 116, 3);
  { // stone benches beside the walks and urns of trailing ivy at the corners of the paving, all in the same pale stone as the fountain
    const stone = M('#cfc8bc', { roughness: 0.9 }), leaf = M('#2f4a2a', { roughness: 0.9 });
    for (const [bx, bz, ry] of [[3.4, 9, 0], [-3.4, 9, 0], [3.4, -9, 0], [-3.4, -9, 0], [9, 3.4, Math.PI / 2], [9, -3.4, Math.PI / 2]]) {
      const b = new THREE.Group(); b.position.set(bx, 0, bz); b.rotation.y = ry; L.root.add(b);
      const seat = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.3, 4, 12), stone); seat.rotation.z = Math.PI / 2; seat.scale.set(0.35, 1, 1); seat.position.y = 0.46; b.add(seat);
      for (const sx of [-0.55, 0.55]) { const leg = new THREE.Mesh(new THREE.LatheGeometry([[0.0, 0], [0.16, 0], [0.12, 0.05], [0.09, 0.2], [0.13, 0.36], [0.16, 0.4], [0, 0.4]].map(q => new THREE.Vector2(q[0], q[1])), 14), stone); leg.position.set(sx, 0, 0); leg.scale.set(1, 1, 1.4); b.add(leg); }
    }
    for (const [ux, uz] of [[5.6, 5.6], [-5.6, 5.6], [5.6, -5.6], [-5.6, -5.6]]) {
      const urn = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.22, 0], [0.18, 0.08], [0.12, 0.2], [0.2, 0.32], [0.34, 0.55], [0.38, 0.7], [0.32, 0.74], [0, 0.72]].map(q => new THREE.Vector2(q[0], q[1])), 20), stone); urn.position.set(ux, 0, uz); L.root.add(urn);
      for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2, ly = new THREE.Mesh(new THREE.SphereGeometry(0.11 + (k % 3) * 0.02, 8, 6), leaf); ly.position.set(ux + Math.cos(a) * 0.22, 0.78 + (k % 2) * 0.06, uz + Math.sin(a) * 0.22); L.root.add(ly); }
      for (let k = 0; k < 3; k++) { const a = k * 2.1 + ux, trail = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.35, 3, 6), leaf); trail.position.set(ux + Math.cos(a) * 0.36, 0.52, uz + Math.sin(a) * 0.36); trail.rotation.set(Math.sin(a) * 0.3, 0, Math.cos(a) * 0.3); L.root.add(trail); }
    }
  }
  { // two cocktail tables from the garden party: white cloths falling to the grass, glasses, and a candle in a glass with a flickering flame
    const cloth = M('#eeebe4', { roughness: 0.85, side: THREE.DoubleSide }), glassM = new THREE.MeshStandardMaterial({ color: 0xdfe8ee, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.1 });
    const flames = [];
    for (const [tx, tz] of [[-10, 3.5], [-10, -3.5]]) {
      const t = new THREE.Group(); t.position.set(tx, 0, tz); L.root.add(t);
      const cl = new THREE.Mesh(new THREE.LatheGeometry([[0.0, 1.06], [0.36, 1.06], [0.4, 1.0], [0.37, 0.6], [0.42, 0.2], [0.5, 0.0]].map(q => new THREE.Vector2(q[0], q[1])), 48), cloth); t.add(cl);
      { const a = cl.geometry.attributes.position; for (let k = 0; k < a.count; k++) { const x = a.getX(k), y = a.getY(k), z = a.getZ(k), r = Math.hypot(x, z); if (r < 0.01 || y > 1.0) continue;
          const ang = Math.atan2(z, x), f = 1 + Math.sin(ang * 9 + tx) * 0.07 * (1 - y / 1.06) + Math.sin(ang * 17) * 0.02 * (1 - y / 1.06); a.setXYZ(k, x * f, y, z * f); } cl.geometry.computeVertexNormals(); }
      for (let k = 0; k < 3; k++) { const a = k * 2.1 + tx, gl = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.03, 0], [0.004, 0.006], [0.004, 0.09], [0.035, 0.12], [0.04, 0.18], [0.0, 0.18]].map(q => new THREE.Vector2(q[0], q[1])), 12), glassM); gl.position.set(Math.cos(a) * 0.2, 1.06, Math.sin(a) * 0.2); t.add(gl); }
      const cg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.09, 14, 1, true), glassM); cg.position.y = 1.105; t.add(cg);
      const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 12), M('#f4efe2', { roughness: 0.8 })); wax.position.y = 1.08; t.add(wax);
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc070 })); fl.scale.set(0.7, 1.6, 0.7); fl.position.y = 1.12; t.add(fl);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.18, depthWrite: false })); glow.position.y = 1.13; t.add(glow); flames.push({ fl, glow, ph: tx + tz });
    }
    L.anim.push(dt => { const t = performance.now() * 0.001; for (const f of flames) { const k = 0.85 + Math.sin(t * 13 + f.ph) * 0.08 + Math.sin(t * 29 + f.ph * 2) * 0.06; f.fl.scale.set(0.7, 1.6 * k, 0.7); f.glow.material.opacity = 0.18 * k; } });
  }
  // lanterns: strung lights over the paths, and lamps along the walks
  stringLights(L, [[-14, 3.6, -26], [-6, 3.6, -16], [-2, 3.6, -6], [6, 3.6, 6], [16, 3.6, 18], [28, 3.6, 22]]);
  stringLights(L, [[-30, 3.4, 22], [-20, 3.4, 14], [-8, 3.4, 8]]);
  [[-14, -24], [14, -24], [-6, 18], [6, -18], [26, 14], [-28, 18], [40, -10], [44, 28], [-36, -2], [18, 46]].forEach(p => L.lamp(p[0], p[1], 3.4));
  [[-26, 34], [-8, 34], [30, -20], [46, -12], [-36, 12]].forEach(b => L.barrel(b[0], b[1], '#3a4a42'));
  { // a few bats flitting over the lake at dusk: a small furred body and two scalloped wings that beat, each looping its own path
    const ws = new THREE.Shape(); ws.moveTo(0, 0); ws.quadraticCurveTo(0.12, 0.1, 0.34, 0.06); ws.quadraticCurveTo(0.3, 0.0, 0.33, -0.05);
    ws.quadraticCurveTo(0.26, -0.02, 0.22, -0.07); ws.quadraticCurveTo(0.17, -0.03, 0.12, -0.08); ws.quadraticCurveTo(0.08, -0.03, 0, -0.04); ws.lineTo(0, 0);
    const wg = new THREE.ShapeGeometry(ws, 6); wg.rotateX(-Math.PI / 2);
    const wm = M('#1c1a1e', { roughness: 0.9, side: THREE.DoubleSide }), bm = M('#2a2420', { roughness: 1 });
    const bats = [];
    for (let k = 0; k < 5; k++) {
      const b = new THREE.Group(); L.root.add(b);
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.07, 4, 8), bm); body.rotation.x = Math.PI / 2; b.add(body);
      const hd = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), bm); hd.position.z = 0.07; b.add(hd);
      for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.ConeGeometry(0.01, 0.03, 5), bm); e.position.set(sx * 0.015, 0.025, 0.08); b.add(e); }
      const wl = new THREE.Group(), wr = new THREE.Group(); b.add(wl, wr);
      const ml = new THREE.Mesh(wg, wm); ml.scale.x = -1; wl.add(ml); const mr = new THREE.Mesh(wg, wm); wr.add(mr);
      bats.push({ b, wl, wr, cx: 52 + k * 3.5, cz: -14 + (k % 3) * 9, r: 4 + k * 1.3, h: 5 + (k % 2) * 2.5, sp: 0.55 + k * 0.09, ph: k * 1.9 });
    }
    L.anim.push(dt => { const t = performance.now() * 0.001;
      for (const o of bats) { const a = t * o.sp + o.ph, x = o.cx + Math.cos(a) * o.r + Math.sin(a * 2.7) * 1.2, z = o.cz + Math.sin(a * 1.3) * o.r * 0.7, y = o.h + Math.sin(a * 3.1) * 0.8;
        const dx = -Math.sin(a) * o.r, dz = Math.cos(a * 1.3) * o.r * 0.9; o.b.position.set(x, y, z); o.b.rotation.y = Math.atan2(dx, dz);
        const f = Math.sin(t * 18 + o.ph) * 0.9; o.wl.rotation.z = f; o.wr.rotation.z = -f; o.b.rotation.z = Math.sin(a * 2) * 0.3; } });
  }
  // ---- objectives
  const obj = [];
  const ledC = L.console(-34, 10.6, 0, 'LDG');
  const led = L.use({ id: 'ledger', x: -34, z: 12, text: 'Photograph the ledger', useText: 'Photographing pages', time: 2.6, onDone: () => ledC.setDone(['LEDGER', 'PAGES 1-40 SAVED'], '#e8b04a') });
  obj.push({ id: 'ledger', text: "Photograph Vale's ledger in the study pavilion", spots: [led], minDiff: 0 });
  const bug = L.use({ id: 'bug', x: -22, z: 32.4, text: "Bug Vale's car", useText: 'Fitting the bug', time: 1.6 });
  obj.push({ id: 'bug', text: "Fit a listening bug to Vale's dark blue car", spots: [bug], minDiff: 0 });
  const swap = L.use({ id: 'phone', x: 34, z: 23.6, text: 'Swap the phone on the gazebo table', useText: 'Swapping the phone', time: 1.4 });
  if (diff >= 1) obj.push({ id: 'phone', text: 'Swap the phone left on the gazebo table', spots: [swap], minDiff: 1 }); else { swap.ring.visible = false; swap.disabled = true; }
  const vc = L.console(44, -14.6, Math.PI, 'VLT');
  const vl = L.use({ id: 'vault', x: 44, z: -13.2, text: 'Open the boathouse safe', useText: 'Cracking the safe', time: 3, onDone: () => vc.setDone(['SAFE', 'OPEN'], '#e8b04a') });
  if (diff >= 2) { obj.push({ id: 'vault', text: 'Empty the safe in the boathouse', spots: [vl], minDiff: 2 }); obj.push({ id: 'noalarm', text: 'Never let the alarm sound', type: 'noAlarm', minDiff: 2 }); }
  else { vl.ring.visible = false; vl.disabled = true; }
  obj.push({ id: 'exit', text: 'Reach the launch at the end of the pier', type: 'exit', minDiff: 0 });
  L.exitMarker(55, -27);
  // ---- security
  L.camera(-34, 3.2, 9.6, 0.3, 0.8); L.camera(0, 5.8, -33.9, 0, 1.1);
  if (diff >= 1) L.camera(44, 3.1, -14.9, Math.PI, 0.7);
  if (diff >= 2) L.camera(-17, 3, 37, Math.PI, 0.9);
  L.panel(-29.95, 6, 1, 0); L.panel(8, -33.9, 0, 1); L.panel(39.95, -18, -1, 0); L.panel(-2, 57.4, 0, -1);
  L.pickup('armor', -44, 30); L.pickup('ammo', 16, 32); L.pickup('ammo', 24, -18); L.pickup('armor', -16, -26);
  const G = [
    { x: -8, z: 0, patrol: [[-8, 0], [-8, -20], [8, -20], [8, 0]] },
    { x: 6, z: 20, patrol: [[6, 20], [26, 20], [26, 6]] },
    { x: -20, z: 22, patrol: [[-20, 22], [-34, 18], [-30, 34]], officer: true, runner: true },
    { x: 24, z: -16, patrol: [[24, -16], [38, -24], [44, -6]] },
    { x: -26, z: -12, patrol: [[-26, -12], [-40, -24], [-16, -24]] },
    { x: 0, z: -28, patrol: [[-14, -28], [14, -28]] },
    { x: 34, z: 34, patrol: [[34, 34], [44, 16], [30, 14]] },
    { x: -44, z: 6, patrol: [[-44, 6], [-44, 26]], minDiff: 1 },
    { x: 14, z: 46, patrol: [[14, 46], [-10, 46]], minDiff: 1 },
    { x: 48, z: -28, patrol: [[48, -28], [48, -8]], minDiff: 1, officer: true },
    { x: -2, z: 12, patrol: [[-2, 12], [-16, 8], [-2, 30]], minDiff: 2 },
    { x: 20, z: -40, patrol: [[20, -40], [-20, -40]], minDiff: 2, officer: true }
  ];
  G.filter(o => (o.minDiff || 0) <= diff).forEach((o, i) => L.spawns.push(Object.assign({ style: o.officer ? 'suitBoss' : 'suit', seed: i + 5 }, o)));
  L.reinf = [[-10, -36], [-40, 44], [40, -30], [0, 50]];
  return obj;
}
