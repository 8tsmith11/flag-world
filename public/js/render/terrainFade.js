import * as THREE from 'three';
import { CHUNK_SIZE as S, FAR_TERRAIN } from '/shared/config.js';

// One byte per chunk, packed into a 2D texture. Zero means LOD, 255 means
// detail, and other values encode the start tick of a short dither fade.
export class TerrainFade {
  constructor(world) {
    const regions = [...(world.extraRegions ?? [])];
    if (world.dragonArena?.bounds) regions.push(world.dragonArena.bounds);
    this.x0 = Math.floor(Math.min(0, ...regions.map(r => r.x0)) / S);
    this.z0 = Math.floor(Math.min(0, ...regions.map(r => r.z0)) / S);
    this.nx = Math.ceil(Math.max(world.sizeX, ...regions.map(r => r.x1 + 1)) / S) - this.x0;
    this.nz = Math.ceil(Math.max(world.sizeZ, ...regions.map(r => r.z1 + 1)) / S) - this.z0;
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
      terrainOrigin: { value: new THREE.Vector2(this.x0, this.z0) },
      terrainTexSize: { value: new THREE.Vector2(width, height) },
      terrainDetailRange: { value: new THREE.Vector2() },
    };
  }

  setViewDistance(distance) {
    this.uniforms.terrainDetailRange.value.set(distance, distance + FAR_TERRAIN.fadeDistance);
  }

  set(chunk, visible, now = performance.now(), immediate = false) {
    const x = chunk.cx - this.x0, z = chunk.cz - this.z0, y = chunk.cy - this.y0;
    if (x < 0 || x >= this.nx || z < 0 || z >= this.nz || y < 0 || y >= this.ny) return;
    const index = x + this.nx * (z + this.nz * y), values = this.texture.image.data;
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

  patch(material, { lod = false, dither = true, soften = false } = {}) {
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    const lookup = `
      uniform sampler2D terrainMask;
      uniform vec4 terrainSize;
      uniform vec2 terrainOrigin;
      uniform vec2 terrainTexSize;
      uniform float terrainTick;
      uniform vec2 terrainDetailRange;
      float terrainDetail(vec3 chunk) {
        float y = chunk.y - terrainSize.z;
        vec2 local = chunk.xz - terrainOrigin;
        if (local.x < 0.0 || local.x >= terrainSize.x || local.y < 0.0 || local.y >= terrainSize.y || y < 0.0 || y >= terrainSize.w) return 0.0;
        float index = local.x + terrainSize.x * (local.y + terrainSize.y * y);
        vec2 uv = (vec2(mod(index, terrainTexSize.x), floor(index / terrainTexSize.x)) + 0.5) / terrainTexSize;
        float value = floor(texture2D(terrainMask, uv).r * 255.0 + 0.5);
        if (value == 0.0) return 0.0;
        float loaded = value == 255.0 ? 1.0 : clamp(mod(terrainTick - value + 255.0, 254.0) / ${FAR_TERRAIN.fadeTicks.toFixed(1)}, 0.001, 1.0);
        vec2 center = (chunk.xz + 0.5) * ${S.toFixed(1)};
        float distanceToChunk = length(cameraPosition.xz - center);
        return loaded * (1.0 - smoothstep(terrainDetailRange.x, terrainDetailRange.y, distanceToChunk));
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
      if (soften) {
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
            transformed /= ${FAR_TERRAIN.positionScale.toFixed(1)};`)
          .replace('#include <project_vertex>', `#include <project_vertex>
            float softness = smoothstep(${FAR_TERRAIN.shadeSoftNear.toFixed(1)}, ${FAR_TERRAIN.shadeSoftFar.toFixed(1)}, -mvPosition.z);
            vColor.rgb = vColor.rgb * vColor.rgb * mix(vColor.a, 1.0, softness * ${FAR_TERRAIN.shadeSoftStrength});
            vColor.a = 1.0;`);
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
           if (min(1.0, detail * 1.7) <= terrainDither()) discard;`;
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
    material.customProgramCacheKey = () => `${key}-terrain-${lod ? 'lod' : dither ? 'fade' : 'detail'}${soften ? '-soft' : ''}`;
  }

  dispose() { this.texture.dispose(); }
}
