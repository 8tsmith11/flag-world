// Module workers do not inherit the page's import map; load the same npm
// noise implementation through its existing static vendor route.
import { createNoise2D, createNoise3D } from '/vendor/simplex-noise/simplex-noise.js';
import { generateWorldWithNoise } from '/shared/worldgenRetry.js';
import { generationProgress } from '/shared/generationProgress.js';
import { decodeValue } from '/shared/worldCodec.js';
import { World } from '/shared/world.js';

// The server's copy of the generated world (much faster than generating
// it), with download progress; null if it can't be had.
async function download(url) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok || !response.body) return null;
    const size = Number(response.headers.get('X-World-Size')) || 0;
    const reader = response.body.getReader(), parts = [];
    let received = 0, shown = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); received += value.length;
      const percent = size ? Math.min(99, Math.floor(received / size * 100)) : 0;
      if (percent !== shown) { shown = percent; self.postMessage({ percent }); }
    }
    const bytes = new Uint8Array(received);
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.length; }
    return decodeValue(bytes);
  } catch (error) {
    console.warn('World download failed; generating it instead.', error);
    return null;
  }
}

self.onmessage = async ({ data: { seed, teamCount, worldSize, worldUrl } }) => {
  try {
    let world = worldUrl ? await download(worldUrl) : null;
    if (!world) {
      world = generateWorldWithNoise(seed, teamCount, worldSize,
        { createNoise2D, createNoise3D }, generationProgress(percent => self.postMessage({ percent })));
      // Construction plans belong only to the server.
      delete world.goblinPlan;
    }
    // Move voxel buffers to the page without copying them or pausing
    // rendering for generation.
    self.postMessage({ world }, World.prototype.transferables.call(world));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
