// The shared atmosphere: one set of uniforms (updated once a frame by the sky
// and main loop) and the shader code that reads them. Fog: haze from the
// detail edge (while far terrain is on), height fog (Medium+) broken into
// drifting banks (Ultra), desaturation with distance and fog lit by the sun.
// The sky colour function is shared by the sky dome and water reflections,
// so far terrain dissolves into the horizon. Terrain light touches: sky and
// ground tint, sun-facing faces (Medium+), cloud shadows (High+), block light
// flicker and underwater caustics.
import * as THREE from 'three';
import { ATMOSPHERE as C } from '/shared/config.js';

const f = (v) => Number(v).toFixed(6);
const v3 = (a) => `vec3(${a.map(f).join(',')})`;

export const ATMOS = {
  atmosTime: { value: 0 },
  atmosLevel: { value: 0 },
  atmosDay: { value: 1 },
  // Toward the sun by day and the moon by night.
  atmosSunDir: { value: new THREE.Vector3(0, 1, 0) },
  atmosSunGlow: { value: new THREE.Color(0xffe0a0) },
  atmosSunFog: { value: C.sunFog },
  atmosZenith: { value: new THREE.Color(0x4d8fdc) },
  atmosHaze: { value: 0 },
  atmosHazeStart: { value: 100 },
  // Height fog: base y, falloff per block, density at the base (0: off).
  atmosHeight: { value: new THREE.Vector3(0, 0.02, 0) },
  atmosCloudShadow: { value: 0 },
  atmosCloudOffset: { value: new THREE.Vector2() },
  // Underwater: on (0/1) and the water surface's y.
  atmosUnderwater: { value: new THREE.Vector2() },
  atmosFlicker: { value: C.flicker },
};

export const ATMOS_COMMON = `
#ifndef ATMOS_COMMON
#define ATMOS_COMMON
uniform float atmosTime, atmosLevel, atmosDay, atmosSunFog, atmosHaze, atmosHazeStart, atmosCloudShadow, atmosFlicker;
uniform vec3 atmosSunDir, atmosSunGlow, atmosZenith, atmosHeight;
uniform vec2 atmosCloudOffset, atmosUnderwater;
float atmosHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float atmosNoise(vec2 p) {
  vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
  return mix(mix(atmosHash(i), atmosHash(i + vec2(1.0, 0.0)), u.x),
    mix(atmosHash(i + vec2(0.0, 1.0)), atmosHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// A flat face's normal from screen derivatives; never NaN (zero area: up).
vec3 atmosFaceNormal(vec3 p) {
  vec3 n = cross(dFdx(p), dFdy(p));
  float l = dot(n, n);
  return l > 1e-20 ? n * inversesqrt(l) : vec3(0.0, 1.0, 0.0);
}
float atmosFbm(vec2 p) { return 0.5 * atmosNoise(p) + 0.3 * atmosNoise(p * 2.03 + 17.1) + 0.2 * atmosNoise(p * 4.01 + 31.7); }
// The fog colour looking along rd: warmer and brighter toward the sun.
vec3 atmosHorizon(vec3 horizon, vec3 rd) {
  float s = pow(max(dot(rd, atmosSunDir), 0.0), ${f(C.sunFogPower)});
  return mix(horizon, atmosSunGlow, s * atmosSunFog);
}
// The sky along rd: the fog colour at and below the horizon, the zenith above.
vec3 atmosSky(vec3 horizon, vec3 rd) {
  vec3 sky = mix(horizon, atmosZenith, pow(clamp(rd.y, 0.0, 1.0), ${f(C.zenith)}));
  float s = pow(max(dot(rd, atmosSunDir), 0.0), ${f(C.sunFogPower)});
  return mix(sky, atmosSunGlow, s * atmosSunFog);
}
#endif
`;

// Replaces Three's linear fog. Needs vFogWorld (patchFog adds it).
const FOG_FRAGMENT = `
#ifdef USE_FOG
{
  vec3 atmosRay = vFogWorld - cameraPosition;
  float atmosDist = length(atmosRay);
  vec3 atmosDir = atmosRay / max(atmosDist, 0.0001);
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  if (atmosHaze > 0.5)
    fogFactor = max(fogFactor, ${f(C.haze)} * (1.0 - exp(-max(0.0, atmosDist - atmosHazeStart) / ${f(C.hazeFalloff)})));
  if (atmosLevel >= 1.0 && atmosHeight.z > 0.0) {
    float k = atmosDir.y * atmosHeight.y;
    float along = abs(k) > 0.00001 ? (1.0 - exp(clamp(-atmosDist * k, -60.0, 60.0))) / k : atmosDist;
    float density = atmosHeight.z * exp(clamp(-atmosHeight.y * (cameraPosition.y - atmosHeight.x), -60.0, 30.0));
    if (atmosLevel >= 3.0) density *= mix(1.0, 0.2 + 1.6 * atmosFbm((vFogWorld.xz + atmosTime * ${f(C.bankDrift)}) / ${f(C.bankScale)}), ${f(C.bankStrength)});
    float heightFog = min(${f(C.heightMax)}, 1.0 - exp(-density * max(along, 0.0)));
    fogFactor = 1.0 - (1.0 - fogFactor) * (1.0 - heightFog);
  }
  // A stray NaN (an edge pixel) fades into the fog instead of showing black.
  if (any(isnan(gl_FragColor.rgb)) || any(isinf(gl_FragColor.rgb))) gl_FragColor.rgb = vec3(0.0);
  float atmosLuma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(atmosLuma), ${f(C.desaturate)} * fogFactor);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, atmosHorizon(fogColor, atmosDir), fogFactor);
}
#endif`;

// Gives a built-in material (in onBeforeCompile) the atmosphere's fog.
export function patchFog(shader) {
  Object.assign(shader.uniforms, ATMOS);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFogWorld;')
    .replace('#include <fog_vertex>', `#include <fog_vertex>
      #ifdef USE_INSTANCING
        vFogWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vFogWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${ATMOS_COMMON}\nvarying vec3 vFogWorld;`)
    .replace('#include <fog_fragment>', FOG_FRAGMENT);
}

// The lit terrain multiplier (voxelLighting.js). `faces`: flat faces get
// sun-facing light (not crossed plant quads).
export function litLight(L, faces) {
  return `
    vec3 atmosVoxel = clamp(vVoxelLight, 0.0, 1.0);
    vec3 atmosNormal = ${faces ? 'atmosFaceNormal(vAtmosWorld)' : 'vec3(0.0, 1.0, 0.0)'};
    vec3 atmosSkyLight = voxelSkyTint * atmosVoxel.y * voxelDaylight;
    atmosSkyLight *= mix(${v3(C.groundTint)}, ${v3(C.skyTint)}, atmosNormal.y * 0.5 + 0.5);
    ${faces ? `if (atmosLevel >= 1.0) atmosSkyLight *= 1.0 - ${f(C.sunFace)} * atmosDay * (1.0 - max(dot(atmosNormal, atmosSunDir), 0.0));` : ''}
    if (atmosLevel >= 2.0 && atmosCloudShadow > 0.0)
      atmosSkyLight *= 1.0 - atmosCloudShadow * smoothstep(0.5, 0.74, atmosFbm(vAtmosWorld.xz * ${f(C.cloudShadowScale)} + atmosCloudOffset));
    if (atmosUnderwater.x > 0.5 && vAtmosWorld.y < atmosUnderwater.y) {
      float atmosC = atmosNoise(vAtmosWorld.xz * 0.8 + vec2(atmosTime * 0.4, atmosTime * 0.3))
        + atmosNoise(vAtmosWorld.xz * 1.3 - atmosTime * 0.35);
      atmosSkyLight *= 1.0 + ${f(C.caustics)} * pow(1.0 - abs(atmosC - 1.0), 6.0) * 3.0;
    }
    float atmosBlock = atmosVoxel.x * (1.0 + atmosFlicker * (atmosNoise(vec2(atmosTime * 7.0,
      dot(floor(vAtmosWorld / 3.0), vec3(1.7, 9.2, 4.1)))) - 0.5));
    diffuseColor.rgb *= vec3(${L.ambientFloor}) + atmosBlock * vec3(${L.blockTint.join(',')}) * ${L.blockStrength}
      + atmosSkyLight
      + voxelSkyTint * pow(atmosVoxel.y, 4.0) * voxelNightOpen
      + vec3(${L.voidTint.join(',')}) * atmosVoxel.z * (1.0 - atmosVoxel.y) * voxelVoidStrength;`;
}

// Height fog's base and falloff for a world: densest at the lowest island
// bottoms, thinning to heightSurface of that at the central island's surface.
let worldDensity = 0;
export function setWorldFog(world) {
  const islands = world.islands ?? [];
  worldDensity = islands.length ? C.heightDensity : 0;
  if (!islands.length) { ATMOS.atmosHeight.value.set(0, 0.02, 0); return; }
  const base = Math.min(...islands.map(i => i.bottomY ?? i.surfaceY - 40));
  const center = islands.find(i => i.kind === 'center') ?? islands[0];
  const rise = Math.max(30, center.surfaceY - base);
  ATMOS.atmosHeight.value.set(base, Math.log(1 / C.heightSurface) / rise, C.heightDensity);
}
// Off in arenas and underwater, where the world's fog doesn't belong.
export function heightFogOn(on) { ATMOS.atmosHeight.value.z = on ? worldDensity : 0; }
