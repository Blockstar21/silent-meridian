// Procedural noise for surfaces: layered value noise worked out on the graphics card, so cloth, skin, ground,
// rock, snow, concrete and metal get an uneven grain and broad colour drift instead of a flat or visibly
// repeating finish. People and weapons use the noise in their own space (it moves with them); the level
// uses world space (it never repeats across the map). Phones get one octave fewer. Add ?nonoise to the
// address to switch it off for comparison.
// Update 119 adds normal mapping from the same noise; Update 120 roughness maps; Update 121 contact shading.
import * as THREE from 'three';

const OFF = typeof location !== 'undefined' && /nonoise/.test(location.search);
// Update 123: subsurface scattering on skin (see uSSS).
// Update 121: ambient occlusion, built into each surface instead of a full-screen pass (which would cost phones far
// more): on people, hands and weapons, faces that turn downward (under chins, collars, vest edges, between fingers)
// darken softly; in the levels, walls and props darken where they meet the ground, and the ground darkens in a soft
// ring around their base. It mostly cuts the indirect (ambient) light, with a lighter touch on direct light.
// Update 120: roughness maps. Shine now varies across a surface: wet patches on rain-soaked ground, worn bright
// edges on metal, and the noise still breaks up roughness everywhere. setWet() sets how wet the current mission is.
export const NZ = { wet: { value: 0 }, cz: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
  cy: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] }, cn: { value: 0 }, ct: { value: 0 } };
export function setWet(v) { NZ.wet.value = v; NZ.cn.value = 0; }
// Update 125: water caustics. Up to three boxes (minX, minZ, maxX, maxZ, water height, top height) where the level's
// surfaces get a drifting web of light thrown up by the water: the fountain basin, the lake wall, the quay wall.
// It is a cheap pattern in the same pass, so phones keep it. tickCaustics(dt) moves it.
export function setCaustics(zones) { zones.slice(0, 3).forEach((z, i) => { NZ.cz.value[i].set(z[0], z[1], z[2], z[3]); NZ.cy.value[i].set(z[4], z[5]); }); NZ.cn.value = Math.min(3, zones.length); }
export function tickCaustics(dt) { NZ.ct.value += dt; }
// Update 126: fresnel rim light. Guards get a thin glow along their outline, strongest where their surface turns away
// from the camera, tinted to the mission's main light (cold moonlight, warm sunset), so they stand out from dark
// backgrounds. Cheap, so phones keep it. setRim(r, g, b, strength) per mission.
NZ.rim = { value: new THREE.Vector4(0.5, 0.6, 0.8, 0.5) };
export function setRim(r, g, b, s) { NZ.rim.value.set(r, g, b, s); }
const LOW = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

const GLSL = `
uniform vec4 uNz; // x: scale, y: colour amount, z: roughness amount, w: normal (relief) strength
uniform vec2 uNz2; // x: metal edge wear (0 or 1), y: 1 when this material can get wet patches
uniform float uWet;
uniform float uAO;
uniform vec4 uRim;
uniform vec4 uCz[3];
uniform vec2 uCy[3];
uniform int uCn;
uniform float uCt;
uniform vec4 uSSS; // subsurface scattering: rgb tint of light passing through skin, w strength
varying vec3 vNzP;
varying float vNzUp;
varying vec3 vNzN;
float nzH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float nzN(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(nzH(i), nzH(i + vec3(1, 0, 0)), f.x), mix(nzH(i + vec3(0, 1, 0)), nzH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(nzH(i + vec3(0, 0, 1)), nzH(i + vec3(1, 0, 1)), f.x), mix(nzH(i + vec3(0, 1, 1)), nzH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float nzF(vec3 p) {
  float v = nzN(p) * 0.5 + nzN(p * 2.03 + 7.1) * 0.3;
#ifdef NZ_LOW
  v += 0.1;
#else
  v += nzN(p * 4.71 + 3.3) * 0.2;
#endif
  return v;
}
`;

export function noisy(m, o = {}) {
  if (OFF || !m || !m.isMeshStandardMaterial) return m;
  const u = new THREE.Vector4(o.scale ?? 1.3, o.amt ?? 0.08, o.rough ?? 0.08, o.normal ?? 0.6);
  const obj = o.space === 'obj';
  const u3 = new THREE.Vector4(...(o.sss || [1, 0.35, 0.25, 0]));
  m.userData.sss = u3;
  const u2 = new THREE.Vector2((m.metalness ?? 0) > 0.35 ? 1 : 0, obj ? 0 : (o.wet ?? 1));
  m.userData.nz = u;
  m.onBeforeCompile = sh => {
    sh.uniforms.uNz = { value: u }; sh.uniforms.uNz2 = { value: u2 }; sh.uniforms.uWet = NZ.wet; sh.uniforms.uAO = { value: o.ao ?? 1 }; sh.uniforms.uSSS = { value: u3 }; sh.uniforms.uCz = NZ.cz; sh.uniforms.uCy = NZ.cy; sh.uniforms.uCn = obj ? { value: 0 } : NZ.cn; sh.uniforms.uCt = NZ.ct; sh.uniforms.uRim = o.rim ? NZ.rim : { value: new THREE.Vector4() };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNzP;\nvarying float vNzUp;\nvarying vec3 vNzN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvNzUp = normalize(mat3(modelMatrix) * objectNormal).y;\nvNzN = normalize(normalMatrix * objectNormal);\n' + (obj
        ? 'vNzP = transformed;'
        : '#ifdef USE_INSTANCING\n vNzP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#else\n vNzP = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif'));
    sh.fragmentShader = (LOW ? '#define NZ_LOW\n' : '') + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (uRim.w > 0.0) { float rimF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0) * (1.0 - 0.75 * smoothstep(8.0, 26.0, length(vViewPosition))); totalEmissiveRadiance += uRim.rgb * rimF * uRim.w; }')
      .replace('#include <common>', '#include <common>\n' + GLSL)
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec3 nzp = vNzP * uNz.x;
  float nzv = nzF(nzp);
  float nzl = nzN(nzp * 0.11 + 19.0);
  diffuseColor.rgb *= 1.0 + (nzv - 0.5) * 2.0 * uNz.y + (nzl - 0.5) * 1.6 * uNz.y;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + (nzv - 0.5) * 2.0 * uNz.z, 0.03, 1.0);
  // worn metal: bevels and corners (where the surface normal bends fast) rub shiny and a little brighter
  if (uNz2.x > 0.5) { float edge = clamp(length(fwidth(vNzN)) * 6.0, 0.0, 1.0) * (0.6 + nzv * 0.8);
    roughnessFactor *= 1.0 - 0.55 * edge; diffuseColor.rgb *= 1.0 + 0.3 * edge; }
  // wet ground: puddle-sized patches on upward-facing surfaces go dark and glossy when the mission is wet
  if (uWet > 0.0 && uNz2.y > 0.0) { float wp = smoothstep(0.46, 0.64, nzN(vNzP * uNz.x * 0.35 + 5.0)) * smoothstep(0.55, 0.9, vNzUp) * uWet * uNz2.y;
#ifdef NZ_LOW
    roughnessFactor = mix(roughnessFactor, 0.2, wp); // sweep fix: on phones the glossiest wet patches sparkled into white specks
#else
    roughnessFactor = mix(roughnessFactor, 0.09, wp);
#endif
    diffuseColor.rgb *= 1.0 - 0.28 * wp; }`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
  // water caustics (Update 125): a moving web of light inside each caustic zone, brightest just above the water
  for (int ci = 0; ci < 3; ci++) {
    if (ci >= uCn) break;
    vec4 cz = uCz[ci]; vec2 cy = uCy[ci];
    if (vNzP.x > cz.x && vNzP.x < cz.z && vNzP.z > cz.y && vNzP.z < cz.w && vNzP.y > cy.x - 0.6 && vNzP.y < cy.y) {
      vec3 cp = vec3(vNzP.x + vNzP.y * 0.7, vNzP.z - vNzP.y * 0.4, 0.0) * 1.7;
      float c1 = 1.0 - abs(nzN(cp + vec3(uCt * 0.35, uCt * 0.2, uCt * 0.3)) * 2.0 - 1.0);
      float c2 = 1.0 - abs(nzN(cp * 1.3 + vec3(-uCt * 0.25, uCt * 0.3, 4.0 + uCt * 0.2)) * 2.0 - 1.0);
      float cc = pow(min(c1, c2), 5.0);
      float fall = 1.0 - smoothstep(0.0, cy.y - cy.x, abs(vNzP.y - cy.x));
      vec3 lit = vec3(0.3, 0.42, 0.45);
#if NUM_DIR_LIGHTS > 0
      lit += directionalLights[ 0 ].color * 0.5;
#endif
      reflectedLight.directDiffuse += cc * fall * 0.9 * lit * diffuseColor.rgb;
    }
  }
  // subsurface scattering (Update 123): light wraps softly past the shadow line on skin with a warm red tint,
  // and thin parts such as ears glow when the moon or sun is behind them
#if NUM_DIR_LIGHTS > 0
  if (uSSS.w > 0.0) {
    vec3 sL = directionalLights[ 0 ].direction; vec3 sC = directionalLights[ 0 ].color;
    float ndl = dot(normal, sL);
    float wrapD = max(0.0, (ndl + 0.55) / 1.55) - max(0.0, ndl);
    float back = pow(clamp(dot(normalize(vViewPosition), -sL), 0.0, 1.0), 4.0) * 0.6;
    reflectedLight.directDiffuse += (wrapD + back) * uSSS.w * sC * uSSS.rgb * diffuseColor.rgb;
    reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.07, 0.97, 0.93), uSSS.w);
  }
#endif
  {
    float ao = 1.0;
    ${obj
      ? 'ao = mix(0.62, 1.0, smoothstep(-0.75, 0.35, vNzUp));'
      : 'float h = vNzP.y; float side = 1.0 - abs(vNzUp); ao = 1.0 - (1.0 - smoothstep(0.0, 0.9, h)) * side * 0.5 * step(-0.15, h);'}
    ao = mix(1.0, ao, uAO) * (0.94 + nzv * 0.12);
    reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao;
    float dk = mix(1.0, ao, 0.35); reflectedLight.directDiffuse *= dk; reflectedLight.directSpecular *= dk;
  }`)
      // normal mapping from the same noise: the relief is the noise height, so light catches exactly where the colour varies
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if (uNz.w > 0.0) {
    float nh = nzv * (1.0 - smoothstep(4.0, 22.0, length(vViewPosition))); // fade the relief with distance so it never turns to pixel speckle
    vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
    vec2 dH = vec2(dFdx(nh), dFdy(nh));
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
    float det = dot(dpx, r1);
    vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
    normal = normalize(abs(det) * normal - grad * (uNz.w / uNz.x)); // relief height is a share of the noise cell size, so fine grain stays shallow
  }`);
  };
  return m;
}
