import * as THREE from 'three';
import { CHUNK_SIZE as S, FAR_TERRAIN } from '/shared/config.js';

// One byte per chunk, packed into a 2D texture. Zero means LOD, 255 means
// detail, and other values encode the start tick of a short dither fade.
export class TerrainFade {
  constructor(world) {
    this.nx = Math.ceil(world.sizeX / S);
    this.nz = Math.ceil(world.sizeZ / S);
    this.y0 = Math.floor(world.minY / S);
    this.ny = Math.ceil(world.sizeY / S) - this.y0;
    const width = Math.min(1024, this.nx * this.nz);
    const height = Math.ceil(this.nx * this.nz * this.ny / width);
    this.texture = new THREE.DataTexture(new Uint8Array(width * height), width, height, THREE.RedFormat);
    this.texture.needsUpdate = true;
    this.active = new Map();
    this.uniforms = {
      terrainMask: { value: this.texture }, terrainTick: { value: 0 }, terrainFadeEnabled: { value: false },
      terrainSize: { value: new THREE.Vector4(this.nx, this.nz, this.y0, this.ny) },
      terrainTexSize: { value: new THREE.Vector2(width, height) },
    };
  }

  set(chunk, visible, now = performance.now(), immediate = false) {
    const { cx, cy, cz } = chunk, y = cy - this.y0;
    if (cx < 0 || cx >= this.nx || cz < 0 || cz >= this.nz || y < 0 || y >= this.ny) return;
    const index = cx + this.nx * (cz + this.nz * y), values = this.texture.image.data;
    if (visible && values[index] || !visible && !values[index]) return;
    const tick = Math.floor(now / FAR_TERRAIN.fadeTickMs);
    values[index] = visible ? immediate ? 255 : tick % 254 + 1 : 0;
    if (visible && !immediate) this.active.set(index, tick + FAR_TERRAIN.fadeTicks);
    else this.active.delete(index);
    this.texture.needsUpdate = true;
  }

  update(now) {
    const tick = Math.floor(now / FAR_TERRAIN.fadeTickMs);
    this.uniforms.terrainTick.value = tick % 254;
    for (const [index, end] of this.active) {
      if (end > tick) break;
      this.texture.image.data[index] = 255;
      this.texture.needsUpdate = true;
      this.active.delete(index);
    }
  }

  patch(material, lod, dither = true) {
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    const lookup = `
      uniform sampler2D terrainMask;
      uniform vec4 terrainSize;
      uniform vec2 terrainTexSize;
      uniform float terrainTick;
      float terrainDetail(vec3 chunk) {
        float y = chunk.y - terrainSize.z;
        if (chunk.x < 0.0 || chunk.x >= terrainSize.x || chunk.z < 0.0 || chunk.z >= terrainSize.y || y < 0.0 || y >= terrainSize.w) return 0.0;
        float index = chunk.x + terrainSize.x * (chunk.z + terrainSize.y * y);
        vec2 uv = (vec2(mod(index, terrainTexSize.x), floor(index / terrainTexSize.x)) + 0.5) / terrainTexSize;
        float value = floor(texture2D(terrainMask, uv).r * 255.0 + 0.5);
        if (value == 0.0 || value == 255.0) return value / 255.0;
        return clamp(mod(terrainTick - value + 255.0, 254.0) / ${FAR_TERRAIN.fadeTicks.toFixed(1)}, 0.001, 1.0);
      }`;
    material.onBeforeCompile = shader => {
      compile(shader);
      Object.assign(shader.uniforms, this.uniforms);
      if (lod) {
        shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
          attribute vec4 lodOwner;
          varying vec2 vTerrainCoverage;
          ${lookup}`)
          .replace('#include <project_vertex>', `#include <project_vertex>
            vTerrainCoverage = vec2(terrainDetail(lodOwner.xyz), 1.0);
            float skirt = lodOwner.w;
            if (skirt > 0.0) {
              vec3 offset = skirt < 1.5 ? vec3(-1,0,0) : skirt < 2.5 ? vec3(1,0,0) : skirt < 3.5 ? vec3(0,0,-1) : vec3(0,0,1);
              vTerrainCoverage.y = terrainDetail(lodOwner.xyz + offset);
            }
            if (vTerrainCoverage.x >= 1.0 || vTerrainCoverage.y <= 0.0) gl_Position = vec4(2,2,2,1);`);
      } else if (dither) {
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPosition, vTerrainNormal;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainPosition = position; vTerrainNormal = normal;');
      }
      const ditherCode = !dither ? '' : `
        ${lod ? 'varying vec2 vTerrainCoverage;' : `varying vec3 vTerrainPosition, vTerrainNormal; ${lookup}`}
        float terrainDither() {
          return fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        }`;
      const discard = lod
        ? 'float d = terrainDither(); if (vTerrainCoverage.x > d || vTerrainCoverage.y <= d) discard;'
        : `vec3 owner = floor((vTerrainPosition - 0.01 * vTerrainNormal) / ${S.toFixed(1)});
           float detail = terrainDetail(owner);
           if (detail > 0.0 && min(1.0, detail * 1.7) <= terrainDither()) discard;`;
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        uniform bool terrainFadeEnabled;
        ${ditherCode}`)
        .replace('#include <fog_fragment>', `
          #ifdef USE_FOG
            float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
            if (terrainFadeEnabled) {
              float distanceIntoHaze = max(0.0, vFogDepth - fogNear);
              fogFactor = max(fogFactor, ${FAR_TERRAIN.haze} * (1.0 - exp(-distanceIntoHaze / ${FAR_TERRAIN.hazeFalloff.toFixed(1)})));
            }
            gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
          #endif`);
      if (dither) shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\nif (terrainFadeEnabled) { ${discard} }`);
    };
    material.customProgramCacheKey = () => `${key}-terrain-${lod ? 'lod' : dither ? 'fade' : 'detail'}`;
  }

  dispose() { this.texture.dispose(); }
}
