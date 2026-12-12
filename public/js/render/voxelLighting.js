import { LIGHTING as C } from '/shared/config.js';
import { ATMOS, ATMOS_COMMON, litLight } from './atmosphere.js';

// Basic materials use baked illumination rather than global Three lights.
// Day/night scales only the skylight attribute, never block light or geometry.
// atmosphere: the world's light touches (atmosphere.js; off for UI previews).
// faces: flat faces take sun-facing light (off for crossed plant quads).
export function litMaterial(material, daylight, { atmosphere = true, faces = true } = {}) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.voxelDaylight=daylight;
    shader.uniforms.voxelSkyTint=daylight.tint;
    shader.uniforms.voxelNightOpen={get value(){return C.nightOpenSky*(1-Math.min(1,Math.max(0,(daylight.value-C.nightSky)/(C.daySky-C.nightSky))));}};
    shader.uniforms.voxelVoidStrength={get value(){return C.voidNight+(C.voidDay-C.voidNight)
      *Math.min(1,Math.max(0,(daylight.value-C.nightSky)/(C.daySky-C.nightSky)));}};
    if (atmosphere) Object.assign(shader.uniforms, ATMOS);
    shader.vertexShader=shader.vertexShader.replace('#include <common>',
      `#include <common>\nattribute vec3 voxelLight; varying vec3 vVoxelLight;${atmosphere ? ' varying vec3 vAtmosWorld;' : ''}`)
      .replace('#include <color_vertex>','#include <color_vertex>\nvVoxelLight = voxelLight;');
    if (atmosphere) shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvAtmosWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      `#include <common>\n${atmosphere ? ATMOS_COMMON + '\nvarying vec3 vAtmosWorld;' : ''}
      uniform float voxelDaylight; uniform vec3 voxelSkyTint; uniform float voxelVoidStrength; uniform float voxelNightOpen; varying vec3 vVoxelLight;`)
      .replace('#include <alphatest_fragment>',`#include <alphatest_fragment>
        ${atmosphere ? litLight(C, faces) : `diffuseColor.rgb *= vec3(${C.ambientFloor}) + vVoxelLight.x * vec3(${C.blockTint.join(',')}) * ${C.blockStrength}
          + voxelSkyTint * vVoxelLight.y * voxelDaylight
          + voxelSkyTint * pow(clamp(vVoxelLight.y, 0.0, 1.0), 4.0) * voxelNightOpen
          + vec3(${C.voidTint.join(',')}) * vVoxelLight.z * (1.0 - vVoxelLight.y) * voxelVoidStrength;`}`);
  };
  const key = `voxel-light-v6${atmosphere ? '-atmos' : ''}${faces ? '' : '-noface'}`;
  material.customProgramCacheKey=()=>key;return material;
}
