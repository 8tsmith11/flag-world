// Reproducible real-renderer capture page; no socket or live match is needed.
import * as THREE from 'three';
import { CHUNK_SIZE as S, LOBBY_CAPTURE as C, LIGHTING } from '/shared/config.js';
import { mulberry32 } from '/shared/structures.js';
import { generateClientWorld } from './worldGeneration.js';
import { createScene } from './render/scene.js';
import { Sky } from './render/sky.js';
import { Clouds } from './render/clouds.js';
import { ChunkRenderer } from './render/chunkRenderer.js';
import { PostFx } from './render/postFx.js';
import { ATMOS } from './render/atmosphere.js';

async function capture() {
  const start = performance.now();
  const world = await generateClientWorld(C, () => {}, new AbortController().signal);
  const generated = performance.now();
  const center = world.islands.find(island => island.kind === 'center');
  const end = world.rivers[0]?.end ?? { x: center.x + center.radius, y: center.surfaceY, z: center.z };
  const riverAngle = Math.atan2(end.z - center.z, end.x - center.x);
  const angle = riverAngle + C.cameraOrbit;
  const distance = Math.hypot(end.x - center.x, end.z - center.z) * (1 + C.cameraOutward);
  const dx = Math.cos(angle), dz = Math.sin(angle);
  const x = center.x + dx * distance, y = end.y + C.cameraHeight, z = center.z + dz * distance;
  // Full detail through the farthest world corner, including vertical extent.
  const regions = [{ x0: 0, x1: world.sizeX, z0: 0, z1: world.sizeZ },
    ...(world.extraRegions ?? [])];
  if (world.dragonArena) regions.push(world.dragonArena.bounds);
  const viewDistance = Math.ceil(Math.max(...regions.map(({ x0, x1, z0, z1 }) =>
    Math.hypot(Math.max(Math.abs(x - x0), Math.abs(x - x1)),
      Math.max(y - world.minY, world.sizeY - y), Math.max(Math.abs(z - z0), Math.abs(z - z1)))))) + S;
  const { renderer, scene, camera, ambient, sun } = createScene(viewDistance);
  renderer.setPixelRatio(1);
  camera.fov = C.fov;
  camera.position.set(x, y, z);
  camera.lookAt(center.x + dz * C.targetSide, center.surfaceY + C.targetHeight, center.z - dx * C.targetSide);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  // Only the still camera's framing limits the mesh queue. Workers still see
  // the entire world so offscreen neighbours contribute faces and light.
  const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(projection);
  const bounds = new THREE.Box3();
  const includeChunk = ({ cx, cy, cz }) => {
    bounds.min.set(cx * S - 1, cy * S - 1, cz * S - 1);
    bounds.max.set((cx + 1) * S + 1, (cy + 1) * S + 1, (cz + 1) * S + 1);
    return frustum.intersectsBox(bounds);
  };
  const chunks = new ChunkRenderer(scene, world, viewDistance, renderer, { includeChunk, plantFade: false });
  const sky = new Sky(scene, { ambient, sun });
  const clouds = new Clouds(scene, world, mulberry32(C.seed));
  // The lobby picture shows every effect (Ultra).
  ATMOS.atmosLevel.value = 3;
  const postFx = new PostFx(renderer);
  postFx.setLevel(3);
  clouds.setLevel(3);
  sky.setWorld(world);
  sky.update(C.dayTime, camera);
  scene.background.setHex(0xc9afa2);
  scene.fog.color.copy(scene.background);
  sky.dome.material.uniforms.skyHorizon.value.copy(scene.background);
  ambient.intensity *= 1.12;
  // Keep the low sun in the upper-right of the lobby composition.
  const towardIsland = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
  const cameraRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const sunHeading = towardIsland.addScaledVector(cameraRight, 0.38).normalize();
  const sunPosition = sky.sun.position;
  const horizontal = Math.hypot(sunPosition.x, sunPosition.z);
  sunPosition.set(sunHeading.x * horizontal, sunPosition.y * 0.32, sunHeading.z * horizontal);
  sky.sun.scale.setScalar(0.76);
  sky.sun.lookAt(camera.position);
  sun.position.copy(sunPosition).normalize();
  ATMOS.atmosSunDir.value.copy(sunPosition).normalize();
  chunks.daylight.value = LIGHTING.nightSky + (LIGHTING.daySky - LIGHTING.nightSky) * sky.daylight;
  chunks.daylight.tint.value.copy(sky.light.color);
  clouds.setTint(sky.tint);
  await chunks.plantReady;

  function frame() {
    chunks.updateMeshes(x, z, camera);
    if (chunks.error) {
      window.captureError = chunks.error.message;
      return;
    }
    if (!chunks.idle) {
      requestAnimationFrame(frame);
      return;
    }
    chunks.windTime.value = 0;
    chunks.lavaTexture.offset.set(0, 0);
    ATMOS.atmosTime.value = 0;
    clouds.update(0, camera);
    postFx.render(scene, camera);
    window.captureInfo = {
      seed: C.seed, worldSize: C.worldSize, core: world.core.kind, viewDistance,
      generationMs: Math.round(generated - start), renderMs: Math.round(performance.now() - generated),
      chunks: chunks.meshes.size, camera: camera.position.toArray(),
    };
    window.captureReady = true;
  }
  frame();
}
capture().catch(error => { window.captureError = error.message; });
