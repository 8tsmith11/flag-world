// Water and lava surfaces. The mesher gives each liquid face a flow
// (waterFlow: direction in its world-aligned texture coordinates, and foam),
// and the pattern slides along it with two blended phases, so flowing water
// and falls visibly move while still pools only drift. Water reflects the sky
// at glancing angles (Medium+), with sun glints and foam (High+); lava runs
// slowly and is boosted past white for bloom when post effects are on.
import * as THREE from 'three';
import { ATMOSPHERE as C } from '/shared/config.js';
import { litMaterial } from './voxelLighting.js';
import { ATMOS, ATMOS_COMMON } from './atmosphere.js';

const f = (v) => Number(v).toFixed(6);
// Bloom's push past white on emissive surfaces (1 when post effects are off).
export const GLOW_BOOST = { value: 1 };

function flowVertex(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>',
    '#include <common>\nattribute vec3 waterFlow; varying vec3 vWaterFlow; varying vec2 vWaterUv;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterFlow = waterFlow; vWaterUv = uv;');
}

export function waterMaterial(daylight) {
  const material = litMaterial(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide,
  }), daylight);
  const lit = material.onBeforeCompile;
  material.onBeforeCompile = shader => {
    lit(shader);
    flowVertex(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vWaterFlow; varying vec2 vWaterUv;')
      .replace('#include <envmap_fragment>', `#include <envmap_fragment>
      {
        float flowT = atmosTime * ${f(C.waterFlow)};
        float p0 = fract(flowT), p1 = fract(flowT + 0.5), blend = abs(1.0 - 2.0 * p0);
        vec2 flow = vWaterFlow.xy * 1.4;
        float a = atmosFbm((vWaterUv - flow * p0) * 1.7);
        float b = atmosFbm((vWaterUv - flow * p1) * 1.7 + 7.3);
        float moving = mix(a, b, blend);
        float still = atmosNoise(vWaterUv * 1.1 + atmosTime * 0.15);
        float ripple = mix(still, moving, clamp(length(vWaterFlow.xy) * 2.0, 0.0, 1.0));
        float lightLevel = max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b);
        outgoingLight *= 0.95 + 0.1 * ripple;
        vec3 V = cameraPosition - vAtmosWorld; V = dot(V, V) > 1e-12 ? normalize(V) : vec3(0.0, 1.0, 0.0);
        vec3 N = atmosFaceNormal(vAtmosWorld);
        // From underwater, the surface is a bright window overhead, deep blue
        // at shallow angles; no reflections, glints or foam from below.
        bool fromBelow = atmosUnderwater.x > 0.5 && N.y < -0.5;
        if (fromBelow) {
          #ifdef USE_FOG
            vec3 deepWater = fogColor;
          #else
            vec3 deepWater = vec3(0.1, 0.35, 0.48);
          #endif
          float window = smoothstep(0.5, 0.92, -V.y);
          vec3 above = atmosZenith * (0.45 + 0.75 * atmosDay) + vec3(0.22) * atmosDay;
          outgoingLight = mix(deepWater * 0.9, above, window) * (0.92 + 0.16 * ripple);
          diffuseColor.a = mix(0.9, 0.55, window);
        }
        if (!fromBelow && atmosLevel >= 1.0) {
          N = normalize(N + vec3(ripple - 0.5, 0.0, still - 0.5) * 0.14 * step(0.5, abs(N.y)));
          float fresnel = ${f(C.waterFresnel)} * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 4.0);
          #ifdef USE_FOG
            vec3 skyColor = atmosSky(fogColor, reflect(-V, N));
          #else
            vec3 skyColor = atmosZenith;
          #endif
          outgoingLight = mix(outgoingLight, skyColor * (0.3 + 0.7 * vVoxelLight.y), fresnel);
          diffuseColor.a = mix(diffuseColor.a, 1.0, fresnel);
        }
        if (!fromBelow && atmosLevel >= 2.0) {
          float foam = vWaterFlow.z * smoothstep(0.5, 0.72, moving) * ${f(C.foam)};
          outgoingLight = mix(outgoingLight, vec3(0.92, 0.96, 1.0) * min(1.0, lightLevel * 1.7), foam);
          diffuseColor.a = mix(diffuseColor.a, 0.95, foam);
          float glint = pow(max(dot(reflect(-V, N), atmosSunDir), 0.0), 380.0) * ${f(C.waterGlint)} * atmosDay * vVoxelLight.y;
          outgoingLight += vec3(1.0, 0.95, 0.85) * glint;
          diffuseColor.a = min(1.0, diffuseColor.a + glint);
        }
      }`);
  };
  material.customProgramCacheKey = () => 'water-v2';
  return material;
}

export function lavaMaterial(texture) {
  const material = new THREE.MeshBasicMaterial({ map: texture, vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, ATMOS, { glowBoost: GLOW_BOOST });
    flowVertex(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
      `#include <common>\n${ATMOS_COMMON}\nuniform float glowBoost; varying vec3 vWaterFlow; varying vec2 vWaterUv;`)
      .replace('#include <map_fragment>', `
      #ifdef USE_MAP
        float lavaT = atmosTime * ${f(C.lavaFlow)};
        float q0 = fract(lavaT), q1 = fract(lavaT + 0.5), lavaBlend = abs(1.0 - 2.0 * q0);
        vec2 lavaFlow = vWaterFlow.xy * 1.2;
        vec4 lavaA = texture2D(map, vMapUv - lavaFlow * q0);
        vec4 lavaB = texture2D(map, vMapUv - lavaFlow * q1 + vec2(0.37, 0.61));
        diffuseColor *= mix(lavaA, lavaB, lavaBlend);
        diffuseColor.rgb *= glowBoost;
      #endif`);
  };
  material.customProgramCacheKey = () => 'lava-flow-v1';
  return material;
}

// Glowing overlays (crystals, glow plants' halos) also bloom.
export function glowMaterial() {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false });
  material.onBeforeCompile = shader => {
    shader.uniforms.glowBoost = GLOW_BOOST;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float glowBoost;')
      .replace('#include <opaque_fragment>', 'outgoingLight *= glowBoost;\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'glow-boost-v1';
  return material;
}
