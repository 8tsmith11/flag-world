// Day and night: the sun and moon crossing the sky, the sky (and fog) color
// through dawn, day, dusk and night, stars after dark, and the lights. Time
// of day is 0..1: 0 sunrise, 0.25 noon, 0.5 sunset, 0.75 midnight (the
// server's clock, see Game.dayTime). Night is darker and bluer, with fog
// drawn in a little, but never pitch black.

import * as THREE from 'three';

import { SKY_SETTINGS as C, DRAGON_ARENA as A, ATMOSPHERE as E } from '/shared/config.js';
import { ATMOS, ATMOS_COMMON, heightFogOn } from './atmosphere.js';
import { GLOW_BOOST } from './waterMaterial.js';
import { mulberry32 } from '/shared/structures.js';
const DAY_SKY = new THREE.Color(C.dayColor), NIGHT_SKY = new THREE.Color(C.nightColor);
const DAWN_GLOW = new THREE.Color(C.dawnColor), DUSK_GLOW = new THREE.Color(C.duskColor);
const AMBIENT = {day:C.ambientDay,night:C.ambientNight}, SUN = {day:C.sunDay,night:C.sunNight};
const SUN_COLOR = new THREE.Color(C.sunColor), MOON_COLOR = new THREE.Color(C.moonColor);
const NIGHT_AMBIENT = new THREE.Color(C.nightAmbient), WHITE = new THREE.Color(0xffffff);
const DAY_ZENITH = new THREE.Color(C.dayZenith), NIGHT_ZENITH = new THREE.Color(C.nightZenith);
const NIGHT_FOG=C.nightFog, SKY_DISTANCE=C.distance, STAR_COUNT=C.stars, TILT=C.tilt;

const smoothstep = (lo, hi, v) => {
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

// The sun, moon and their glows, drawn once on canvases (no image files).
function skyCanvas(draw, size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  return canvas;
}
// The sun: a smooth bright disc with a soft warm rim (smooth at any size).
function sunCanvas() {
  return skyCanvas((g, n) => {
    const c = n / 2, gradient = g.createRadialGradient(c, c, 0, c, c, c);
    gradient.addColorStop(0, 'rgba(255,254,248,1)');
    gradient.addColorStop(0.55, 'rgba(255,246,214,1)');
    gradient.addColorStop(0.88, 'rgba(255,231,168,1)');
    gradient.addColorStop(0.96, 'rgba(255,222,150,0.9)');
    gradient.addColorStop(1, 'rgba(255,222,150,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, n, n);
  }, 128);
}
// The moon: a smooth pale disc, a little darker at the limb, with soft
// craters (always full).
function moonCanvas() {
  return skyCanvas((g, n) => {
    const c = n / 2, r = c - 2;
    g.save();
    g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.clip();
    const base = g.createRadialGradient(c - r * 0.2, c - r * 0.2, 0, c, c, r);
    base.addColorStop(0, '#eceef8'); base.addColorStop(0.7, '#d6d8ea'); base.addColorStop(1, '#b3b5cf');
    g.fillStyle = base; g.fillRect(0, 0, n, n);
    const craters = [[-0.3, -0.35, 0.24], [0.38, 0.12, 0.3], [-0.38, 0.45, 0.16], [0.2, -0.6, 0.13],
      [-0.68, 0, 0.12], [0.6, -0.3, 0.1], [0.05, 0.6, 0.18], [-0.05, 0.05, 0.1]];
    for (const [x, y, size] of craters) {
      const cx = c + x * r, cy = c + y * r, cr = size * r;
      const crater = g.createRadialGradient(cx + cr * 0.2, cy + cr * 0.2, 0, cx, cy, cr);
      crater.addColorStop(0, 'rgba(150,152,180,0.55)'); crater.addColorStop(0.7, 'rgba(160,162,188,0.35)');
      crater.addColorStop(1, 'rgba(160,162,188,0)');
      g.fillStyle = crater; g.beginPath(); g.arc(cx, cy, cr, 0, Math.PI * 2); g.fill();
    }
    g.restore();
    // A soft edge rather than a hard one.
    g.globalCompositeOperation = 'destination-in';
    const edge = g.createRadialGradient(c, c, r - 2, c, c, r);
    edge.addColorStop(0, 'rgba(0,0,0,1)'); edge.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = edge; g.fillRect(0, 0, n, n);
  }, 128);
}
function glowCanvas(color) {
  return skyCanvas((g, n) => {
    const gradient = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    gradient.addColorStop(0, `rgba(${color},0.55)`);
    gradient.addColorStop(0.25, `rgba(${color},0.22)`);
    gradient.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = gradient;
    g.fillRect(0, 0, n, n);
  }, 128);
}
// Sky objects draw at the background depth, so terrain at any range hides them.
function atSkyDepth(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.w;');
  };
  return material;
}
function skyQuad(canvas, size, { additive = false } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), atSkyDepth(new THREE.MeshBasicMaterial({
    map: texture, transparent: true, fog: false, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  })));
  mesh.renderOrder = -1;
  return mesh;
}
// A textured body with its glow behind it, facing the camera as one group.
function body(canvas, radius, glowColor, glowScale) {
  const group = new THREE.Group();
  const glow = skyQuad(glowCanvas(glowColor), radius * 2 * glowScale, { additive: true });
  const face = skyQuad(canvas, radius * 2);
  glow.renderOrder = -2;
  group.add(glow, face);
  return Object.assign(group, { face, glow });
}

function stars() {
  const random=mulberry32(C.seed);
  const positions = new Float32Array(STAR_COUNT * 3), colors = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    // Uniform over the sphere.
    const u = random() * 2 - 1, a = random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    const brightness = 0.25 + random() ** 3 * 0.75;
    colors.set([brightness, brightness * (0.9 + random() * 0.1), brightness * (0.85 + random() * 0.15)], i * 3);
    positions.set([Math.cos(a) * r * SKY_DISTANCE, u * SKY_DISTANCE, Math.sin(a) * r * SKY_DISTANCE], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('twinkle', new THREE.Float32BufferAttribute(Float32Array.from({ length: STAR_COUNT }, () => random()), 1));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0xffffff, vertexColors: true, size: C.starSize, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false,
  });
  // Stars draw in the transparent pass. Use background depth so terrain at
  // any range can occlude them, including terrain beyond the sky sphere.
  // Medium+: each star shimmers at its own rate.
  material.onBeforeCompile = shader => {
    shader.uniforms.atmosTime = ATMOS.atmosTime; shader.uniforms.atmosLevel = ATMOS.atmosLevel;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float twinkle; uniform float atmosTime, atmosLevel;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        if (atmosLevel >= 1.0) vColor.rgb *= 1.0 - ${E.starTwinkle.toFixed(3)} * (0.5 + 0.5 * sin(atmosTime * (1.5 + twinkle * 3.5) + twinkle * 40.0));`)
      .replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.w;');
  };
  material.customProgramCacheKey = () => 'stars-twinkle';
  const points = new THREE.Points(geometry, material);
  points.renderOrder = -1;
  return points;
}

// The sky dome: the fog colour at the horizon (so far terrain dissolves into
// it), deepening to the zenith, glowing toward the sun. At night (Medium+)
// the Milky Way turns with the stars and (Ultra) aurora curtains hang
// toward the frozen island.
function dome() {
  const uniforms = { ...ATMOS, skyHorizon: { value: new THREE.Color() }, skyNight: { value: 0 },
    skyStarAngle: { value: 0 }, skyAuroraDir: { value: new THREE.Vector2(1, 0) } };
  const material = new THREE.ShaderMaterial({ uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
    fragmentShader: `${ATMOS_COMMON}
      uniform vec3 skyHorizon; uniform float skyNight, skyStarAngle; uniform vec2 skyAuroraDir;
      varying vec3 vDir;
      float skyHash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float skyNoise3(vec3 x) {
        vec3 i = floor(x), u = fract(x); u = u * u * (3.0 - 2.0 * u);
        return mix(mix(mix(skyHash3(i), skyHash3(i + vec3(1,0,0)), u.x), mix(skyHash3(i + vec3(0,1,0)), skyHash3(i + vec3(1,1,0)), u.x), u.y),
          mix(mix(skyHash3(i + vec3(0,0,1)), skyHash3(i + vec3(1,0,1)), u.x), mix(skyHash3(i + vec3(0,1,1)), skyHash3(i + vec3(1,1,1)), u.x), u.y), u.z);
      }
      void main() {
        vec3 rd = normalize(vDir);
        vec3 color = atmosSky(skyHorizon, rd);
        if (atmosLevel >= 1.0 && skyNight > 0.01) {
          float c = cos(skyStarAngle), s = sin(skyStarAngle);
          vec3 d = vec3(c * rd.x - s * rd.z, rd.y, s * rd.x + c * rd.z);
          float band = exp(-pow(dot(d, normalize(vec3(0.35, 0.62, 0.7))) / 0.16, 2.0));
          float dust = skyNoise3(d * 7.0) * 0.6 + skyNoise3(d * 19.0) * 0.4;
          color += vec3(0.5, 0.55, 0.85) * band * (0.25 + 0.75 * dust) * ${E.milkyWay.toFixed(3)} * skyNight * smoothstep(-0.05, 0.15, rd.y);
        }
        if (atmosLevel >= 3.0 && skyNight > 0.01 && rd.y > 0.0) {
          vec2 around = normalize(rd.xz + 0.0001);
          float base = 0.1 + 0.12 * atmosNoise(around * 2.0 + atmosTime * 0.01);
          float curtain = smoothstep(base - 0.02, base, rd.y) * exp(-(rd.y - base) * 7.0);
          float folds = atmosFbm(around * 2.5 + vec2(atmosTime * 0.02, -atmosTime * 0.015));
          float rays = 0.45 + 0.55 * atmosNoise(around * 38.0 + vec2(0.0, atmosTime * 0.25));
          float toward = 0.25 + 0.75 * pow(max(dot(around, skyAuroraDir), 0.0), 2.0);
          vec3 tint = mix(vec3(0.15, 1.0, 0.55), vec3(0.65, 0.3, 1.0), clamp((rd.y - base) * 4.0, 0.0, 1.0));
          color += tint * curtain * smoothstep(0.3, 0.85, folds) * rays * toward * ${E.aurora.toFixed(3)} * skyNight;
        }
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_DISTANCE * 0.95, 32, 16), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// A short streak across the night sky now and then (Medium+).
function shootingStar() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 0, 0, 0], 3));
  const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.w;');
  };
  const line = new THREE.Line(geometry, material);
  line.renderOrder = -1; line.frustumCulled = false; line.visible = false;
  return line;
}

export class Sky {
  constructor(scene, { ambient, sun }) {
    this.scene = scene;
    this.ambient = ambient;
    this.light = sun;
    this.group = new THREE.Group();
    this.sun = body(sunCanvas(), C.sunRadius, '255,226,160', C.sunGlow);
    this.moon = body(moonCanvas(), C.moonRadius, '170,180,255', C.moonGlow);
    this.stars = stars();
    this.dome = dome();
    this.shooting = shootingStar();
    this.shot = null; this.nextShot = 5; this.lastNow = performance.now();
    this.group.add(this.dome, this.stars, this.sun, this.moon, this.shooting);
    scene.add(this.group);
    this.color = new THREE.Color();
    // 0 at night, 1 in daylight; also used to tint clouds.
    this.daylight = 1;
    this.tint = new THREE.Color(1, 1, 1);
  }

  // The aurora leans toward the frozen island.
  setWorld(world) {
    const center = world?.islands?.find(i => i.kind === 'center'), ice = world?.islands?.find(i => i.kind === 'ice');
    if (center && ice) this.dome.material.uniforms.skyAuroraDir.value.set(ice.x - center.x, ice.z - center.z).normalize();
  }

  updateShootingStar(night) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    const line = this.shooting;
    if (!this.shot) {
      line.visible = false;
      if (ATMOS.atmosLevel.value < 1 || night < 0.6) return;
      this.nextShot -= dt;
      if (this.nextShot > 0) return;
      const [lo, hi] = E.shootingStars;
      this.nextShot = lo + Math.random() * (hi - lo);
      const a = Math.random() * Math.PI * 2, h = 0.35 + Math.random() * 0.4;
      const start = new THREE.Vector3(Math.cos(a) * Math.cos(h), Math.sin(h), Math.sin(a) * Math.cos(h));
      const dir = new THREE.Vector3(-Math.sin(a), -0.35 - Math.random() * 0.3, Math.cos(a)).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
      dir.y = -Math.abs(dir.y); dir.normalize();
      this.shot = { start, dir, t: 0, life: 0.6 + Math.random() * 0.5 };
    }
    const shot = this.shot;
    shot.t += dt;
    if (shot.t >= shot.life) { this.shot = null; line.visible = false; return; }
    const r = SKY_DISTANCE * 0.92, k = shot.t / shot.life;
    const head = shot.start.clone().addScaledVector(shot.dir, k * 0.35).normalize().multiplyScalar(r);
    const tail = shot.start.clone().addScaledVector(shot.dir, Math.max(0, k * 0.35 - 0.08)).normalize().multiplyScalar(r);
    const position = line.geometry.attributes.position;
    position.setXYZ(0, head.x, head.y, head.z); position.setXYZ(1, tail.x, tail.y, tail.z); position.needsUpdate = true;
    line.material.opacity = Math.sin(k * Math.PI);
    line.visible = true;
  }

  // time: 0..1 time of day. camera: the sky is centered on it. inArena: in
  // the Dragon Lord's arena; ancient: an Ancient Monkey's data
  // (shared/ancients.js) while in its duel arena (its sky, fog and light).
  update(time, camera, inArena = false, ancient = null) {
    this.arena = inArena;
    this.ancient = ancient;
    const angle = time * Math.PI * 2;
    // Rises in the east (+X), highest at noon, sets in the west.
    const sunDir = new THREE.Vector3(Math.cos(angle), Math.sin(angle), TILT).normalize();
    const height = sunDir.y;
    const day = smoothstep(...C.daylightRange, height);
    this.daylight = day;

    // Night blue to day blue, warmed near the horizon: dawn in the morning, dusk in the evening.
    this.color.copy(NIGHT_SKY).lerp(DAY_SKY, day);
    const glow = Math.max(0, 1 - Math.abs(height) / C.glowRange) * C.glowStrength;
    this.color.lerp(time > 0.25 && time < 0.75 ? DUSK_GLOW : DAWN_GLOW, glow);
    this.scene.background = this.color;
    this.scene.fog.color.copy(this.color);

    // Centered on the camera and kept inside its far plane.
    this.group.position.copy(camera.position);
    this.group.scale.setScalar(Math.min(1, camera.far * C.farScale / SKY_DISTANCE));
    this.sun.position.copy(sunDir).multiplyScalar(SKY_DISTANCE * C.discDistance);
    this.moon.position.copy(sunDir).multiplyScalar(-SKY_DISTANCE * C.discDistance);
    this.sun.lookAt(camera.position);
    this.moon.lookAt(camera.position);
    // The sun reddens and its glow swells toward the horizon.
    this.sun.face.material.color.copy(WHITE).lerp(DUSK_GLOW, glow * 0.8);
    this.sun.glow.material.color.copy(WHITE).lerp(DUSK_GLOW, glow);
    this.sun.glow.scale.setScalar(1 + glow * 0.6);
    this.moon.glow.material.opacity = 1 - day;
    this.sun.visible = height > C.sunHorizon;
    this.moon.visible = height < C.moonHorizon;
    this.stars.material.opacity = Math.max(0, 1 - day * C.starFade) * C.starOpacity;
    this.stars.visible = this.stars.material.opacity > 0.01;
    this.stars.rotation.y = angle * C.starRotation;

    // The sun lights the day, the moon the night.
    this.ambient.intensity = AMBIENT.night + (AMBIENT.day - AMBIENT.night) * day;
    this.ambient.color.copy(NIGHT_AMBIENT).lerp(WHITE, day);
    const lightDir = height >= 0 ? sunDir : sunDir.clone().negate();
    this.light.position.copy(lightDir);
    this.light.intensity = SUN.night + (SUN.day - SUN.night) * day;
    this.light.color.copy(MOON_COLOR).lerp(SUN_COLOR, day).lerp(time>0.25&&time<0.75?DUSK_GLOW:DAWN_GLOW,glow*day);
    this.tint.setScalar(C.cloudNightTint + (1-C.cloudNightTint) * day).lerp(this.color, C.cloudGlowTint * glow);
    // The shared atmosphere: fog lit toward the sun (moon at night), the zenith, cloud shadows.
    ATMOS.atmosTime.value = performance.now() / 1000;
    ATMOS.atmosDay.value = day;
    ATMOS.atmosSunDir.value.copy(lightDir);
    const glowShare = glow / C.glowStrength;
    if (height >= 0) ATMOS.atmosSunGlow.value.copy(SUN_COLOR).lerp(DUSK_GLOW, glowShare);
    else ATMOS.atmosSunGlow.value.copy(MOON_COLOR).multiplyScalar(0.45);
    ATMOS.atmosSunFog.value = E.sunFog * (height >= 0 ? 0.45 + 0.55 * glowShare : 0.35);
    ATMOS.atmosZenith.value.copy(NIGHT_ZENITH).lerp(DAY_ZENITH, day).lerp(this.color, glow * 0.5);
    ATMOS.atmosCloudShadow.value = E.cloudShadow * day;
    heightFogOn(true);
    const domeUniforms = this.dome.material.uniforms;
    domeUniforms.skyNight.value = 1 - day;
    domeUniforms.skyStarAngle.value = this.stars.rotation.y;
    // Bloom pushes the sun past white.
    this.sun.face.material.color.multiplyScalar(GLOW_BOOST.value > 1 ? E.sunBoost : 1);
    this.updateShootingStar(1 - day);
    if (inArena) {
      this.color.setHex(A.skyColor);
      this.scene.background = this.color;
      this.scene.fog.color.setHex(A.fogColor);
      this.sun.visible = this.moon.visible = this.stars.visible = false;
      this.ambient.color.setHex(A.ambientColor);
      this.ambient.intensity = A.ambientIntensity;
      this.light.color.setHex(A.sunColor);
      this.light.intensity = A.sunIntensity;
      this.light.position.set(0.35, 0.6, 0.15);
      this.daylight = A.ambientIntensity;
      this.tint.setHex(A.hazeColor);
      this.calmAtmosphere();
    }
    if (ancient) {
      this.color.setHex(ancient.sky);
      this.scene.background = this.color;
      this.scene.fog.color.setHex(ancient.fog);
      this.sun.visible = this.moon.visible = false;
      this.stars.visible = ancient.element === 'lightning' || ancient.element === 'water';
      this.stars.material.opacity = 0.6;
      this.ambient.color.setHex(ancient.ambient);
      this.ambient.intensity = AMBIENT.day * 0.85;
      this.light.color.setHex(ancient.sun);
      this.light.intensity = SUN.day * 0.8;
      this.light.position.set(0.3, 0.8, 0.2);
      this.daylight = 0.85;
      this.tint.setHex(ancient.haze);
      this.calmAtmosphere();
    }
    this.dome.material.uniforms.skyHorizon.value.copy(this.scene.fog.color);
  }

  // Arenas keep their own flat sky: no sun-lit fog, height fog, aurora or shooting stars.
  calmAtmosphere() {
    ATMOS.atmosZenith.value.copy(this.color);
    ATMOS.atmosSunFog.value = 0;
    ATMOS.atmosCloudShadow.value = 0;
    this.dome.material.uniforms.skyNight.value = 0;
    this.shooting.visible = false;
    heightFogOn(false);
  }

  // Fog distance scale for the time of day: 1 by day, NIGHT_FOG at night.
  get fogScale() {
    return this.ancient ? 0.7 : this.arena ? A.fogScale : NIGHT_FOG + (1 - NIGHT_FOG) * this.daylight;
  }
}
