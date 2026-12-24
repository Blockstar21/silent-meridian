// Procedural noise for surfaces: layered value noise worked out on the graphics card, so cloth, skin, ground,
// rock, snow, concrete and metal get an uneven grain and broad colour drift instead of a flat or visibly
// repeating finish. People and weapons use the noise in their own space (it moves with them); the level
// uses world space (it never repeats across the map). Phones get one octave fewer. Add ?nonoise to the
// address to switch it off for comparison.
// Update 119 adds normal mapping from the same noise; Update 120 roughness maps; Update 121 contact shading.
import * as THREE from 'three';

const OFF = typeof location !== 'undefined' && /nonoise/.test(location.search);
const LOW = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

const GLSL = `
uniform vec4 uNz; // x: scale, y: colour amount, z: roughness amount, w: normal (relief) strength
varying vec3 vNzP;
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
  m.userData.nz = u;
  m.onBeforeCompile = sh => {
    sh.uniforms.uNz = { value: u };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNzP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + (obj
        ? 'vNzP = transformed;'
        : '#ifdef USE_INSTANCING\n vNzP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#else\n vNzP = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif'));
    sh.fragmentShader = (LOW ? '#define NZ_LOW\n' : '') + sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL)
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec3 nzp = vNzP * uNz.x;
  float nzv = nzF(nzp);
  float nzl = nzN(nzp * 0.11 + 19.0);
  diffuseColor.rgb *= 1.0 + (nzv - 0.5) * 2.0 * uNz.y + (nzl - 0.5) * 1.6 * uNz.y;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + (nzv - 0.5) * 2.0 * uNz.z, 0.03, 1.0);`)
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
