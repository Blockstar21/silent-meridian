// Lighting effects that sit outside the surface noise: the graphics setting, soft directional shadows, and (in later
// updates) reflections, fog and bloom. "Full" turns everything on; "Phone" keeps the lighter versions. "Auto" picks
// Phone on touch devices and Full elsewhere. The setting is in Options and takes effect after a reload.
import * as THREE from 'three';

export function gfxHigh(save, lowEnd) {
  const q = new URLSearchParams(location.search).get('gfx'); // ?gfx=phone or ?gfx=full overrides Options, for testing
  const g = q || (save.settings && save.settings.gfx) || 'auto';
  return g === 'full' || (g === 'auto' && !lowEnd);
}

// Soft directional shadows (Update 122). Replaces the plain 17-tap PCF filter with a two-step filter: a blocker search
// works out how far the shadow-caster is above the surface, then a rotated Poisson filter widens the penumbra with that
// distance. Shadows stay crisp where things touch the ground and go soft further away, like real sun or moon light.
// The pattern is rotated per pixel so the softening never shows bands.
export function softShadows() {
  const C = THREE.ShaderChunk;
  const s = C.shadowmap_pars_fragment;
  const fn = s.indexOf('float getShadow( sampler2D shadowMap');
  const start = s.indexOf('#if defined( SHADOWMAP_TYPE_PCF )', fn);
  const end = s.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', start);
  if (fn < 0 || start < 0 || end < 0) return false;
  const body = `#if defined( SHADOWMAP_TYPE_PCF )
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float sAng = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
			mat2 sRot = mat2( cos( sAng ), -sin( sAng ), sin( sAng ), cos( sAng ) );
			vec2 PD[ 12 ];
			PD[ 0 ] = vec2( -0.326, -0.406 ); PD[ 1 ] = vec2( -0.840, -0.074 ); PD[ 2 ] = vec2( -0.696, 0.457 ); PD[ 3 ] = vec2( -0.203, 0.621 );
			PD[ 4 ] = vec2( 0.962, -0.195 ); PD[ 5 ] = vec2( 0.473, -0.480 ); PD[ 6 ] = vec2( 0.519, 0.767 ); PD[ 7 ] = vec2( 0.185, -0.893 );
			PD[ 8 ] = vec2( 0.507, 0.064 ); PD[ 9 ] = vec2( 0.896, 0.412 ); PD[ 10 ] = vec2( -0.322, -0.933 ); PD[ 11 ] = vec2( -0.792, -0.598 );
			float sBlk = 0.0, sN = 0.0;
			for ( int i = 0; i < 12; i ++ ) {
				vec2 o = sRot * PD[ i ] * texelSize * shadowRadius * 3.0;
				float d = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + o ) );
				if ( d < shadowCoord.z ) { sBlk += d; sN += 1.0; }
			}
			if ( sN > 0.5 ) {
				sBlk /= sN;
				float pen = clamp( ( shadowCoord.z - sBlk ) * 140.0, 0.5, 4.0 ) * shadowRadius;
				float sum = 0.0;
				for ( int i = 0; i < 12; i ++ ) sum += texture2DCompare( shadowMap, shadowCoord.xy + sRot * PD[ i ] * texelSize * pen, shadowCoord.z );
				shadow = sum / 12.0;
			}
		`;
  C.shadowmap_pars_fragment = s.slice(0, start) + body + s.slice(end);
  return true;
}
