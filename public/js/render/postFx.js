// Post effects (High+): the scene renders into a multisampled HDR target,
// then one composite pass draws it to the screen with bloom (emissive
// surfaces are pushed past white: GLOW_BOOST), sun glare and lens flare
// (hidden when terrain covers the sun); Ultra adds god rays (light shafts
// from the sun through gaps, from the depth buffer's sky pixels) and heat
// shimmer above lava. Low and Medium render straight to the screen.
import * as THREE from 'three';
import { ATMOSPHERE as E } from '/shared/config.js';
import { ATMOS } from './atmosphere.js';
import { GLOW_BOOST } from './waterMaterial.js';

const f = (v) => Number(v).toFixed(6);
const QUAD_VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

function pass(fragmentShader, uniforms) {
  return new THREE.ShaderMaterial({ uniforms, vertexShader: QUAD_VERTEX, fragmentShader, depthTest: false, depthWrite: false });
}

const BRIGHT = `uniform sampler2D source; uniform vec2 texel; varying vec2 vUv;
  void main() {
    vec3 c = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i == 1 || i == 3 ? 1.0 : -1.0, i >= 2 ? 1.0 : -1.0) * texel;
      vec3 s = texture2D(source, vUv + o).rgb;
      // A stray NaN or infinity would blur into a black square.
      if (any(isnan(s)) || any(isinf(s))) s = vec3(0.0);
      s = min(s, vec3(32.0));
      float peak = max(max(s.r, s.g), s.b);
      c += s * max(0.0, peak - ${f(E.bloomThreshold)}) / max(peak, 0.0001);
    }
    gl_FragColor = vec4(c * 0.25, 1.0);
  }`;
const BLUR = `uniform sampler2D source; uniform vec2 direction; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(source, vUv).rgb * 0.227027;
    c += (texture2D(source, vUv + direction * 1.384615).rgb + texture2D(source, vUv - direction * 1.384615).rgb) * 0.316216;
    c += (texture2D(source, vUv + direction * 3.230769).rgb + texture2D(source, vUv - direction * 3.230769).rgb) * 0.070270;
    gl_FragColor = vec4(c, 1.0);
  }`;
// Sky pixels (depth at the far plane, where the sky dome draws) near the sun,
// smeared toward it.
const RAYS = `uniform sampler2D depth; uniform vec2 sun; uniform float aspect, strength; uniform vec3 sunColor; varying vec2 vUv;
  float sky(vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    float d = texture2D(depth, uv).x;
    vec2 off = (uv - sun) * vec2(aspect, 1.0);
    return step(0.999995, d) * smoothstep(0.55, 0.0, length(off));
  }
  void main() {
    vec2 delta = (sun - vUv) / ${f(E.godRaySamples)};
    vec2 uv = vUv; float decay = 1.0, sum = 0.0;
    for (int i = 0; i < ${E.godRaySamples}; i++) { uv += delta; sum += sky(uv) * decay; decay *= 0.965; }
    gl_FragColor = vec4(sunColor * sum / ${f(E.godRaySamples)} * strength, 1.0);
  }`;
const COMPOSITE = `uniform sampler2D scene, bloomA, bloomB, rays, depth;
  uniform float bloomStrength, raysOn, heat, flare, aspect, time;
  uniform vec2 sun; uniform vec3 sunColor; varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
  void main() {
    vec2 uv = vUv;
    if (heat > 0.0) {
      vec3 below = texture2D(bloomB, uv - vec2(0.0, 0.03)).rgb;
      float hot = clamp((below.r - below.b) * 2.0, 0.0, 1.0);
      if (hot > 0.01) uv += (vec2(noise(uv * 60.0 + vec2(0.0, time * 3.0)), noise(uv * 60.0 + vec2(17.0, time * 2.5))) - 0.5) * heat * hot;
    }
    vec3 color = texture2D(scene, uv).rgb;
    if (any(isnan(color)) || any(isinf(color))) color = vec3(0.0);
    color += (texture2D(bloomA, uv).rgb * 0.6 + texture2D(bloomB, uv).rgb * 0.9) * bloomStrength;
    if (raysOn > 0.5) color += texture2D(rays, uv).rgb;
    if (flare > 0.0) {
      // How much of the sun is in view: sky pixels around it.
      float seen = 0.0;
      for (int i = 0; i < 5; i++) {
        vec2 o = vec2(i == 1 ? 0.006 : i == 2 ? -0.006 : 0.0, i == 3 ? 0.006 : i == 4 ? -0.006 : 0.0);
        vec2 p = sun + o;
        if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) seen += step(0.999995, texture2D(depth, p).x) * 0.2;
      }
      seen *= flare;
      vec2 d = (vUv - sun) * vec2(aspect, 1.0);
      color += sunColor * seen * (exp(-length(d) * 9.0) * 0.5 + exp(-abs(d.y) * 160.0) * exp(-abs(d.x) * 3.0) * 0.25);
      vec2 axis = vec2(0.5) - sun;
      for (int i = 0; i < 4; i++) {
        float k = i == 0 ? 0.5 : i == 1 ? 0.8 : i == 2 ? 1.25 : 1.7;
        float r = i == 0 ? 0.03 : i == 1 ? 0.06 : i == 2 ? 0.02 : 0.1;
        vec2 g = (vUv - (sun + axis * k)) * vec2(aspect, 1.0);
        vec3 tint = i == 0 ? vec3(1.0, 0.6, 0.3) : i == 1 ? vec3(0.4, 0.8, 1.0) : i == 2 ? vec3(1.0, 0.9, 0.5) : vec3(0.6, 0.5, 1.0);
        color += tint * seen * smoothstep(r, r * 0.6, length(g)) * 0.35;
      }
    }
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`;

export class PostFx {
  constructor(renderer) {
    this.renderer = renderer; this.level = 0; this.targets = null;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.bright = pass(BRIGHT, { source: { value: null }, texel: { value: new THREE.Vector2() } });
    this.blur = pass(BLUR, { source: { value: null }, direction: { value: new THREE.Vector2() } });
    this.rays = pass(RAYS, { depth: { value: null }, sun: { value: new THREE.Vector2() }, aspect: { value: 1 },
      strength: { value: 0 }, sunColor: { value: new THREE.Color() } });
    this.composite = pass(COMPOSITE, { scene: { value: null }, bloomA: { value: null }, bloomB: { value: null },
      rays: { value: null }, depth: { value: null }, bloomStrength: { value: E.bloomStrength }, raysOn: { value: 0 },
      heat: { value: 0 }, flare: { value: 0 }, aspect: { value: 1 }, time: { value: 0 },
      sun: { value: new THREE.Vector2() }, sunColor: { value: new THREE.Color() } });
    this.size = new THREE.Vector2();
    this.sunPoint = new THREE.Vector3(); this.forward = new THREE.Vector3();
  }

  setLevel(level) {
    this.level = level;
    GLOW_BOOST.value = level >= 2 ? E.lavaBoost : 1;
    if (level < 2) this.disposeTargets();
  }

  ensureTargets(width, height) {
    if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets;
    this.disposeTargets();
    const rt = (w, h, options = {}) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h),
      { type: THREE.HalfFloatType, depthBuffer: false, ...options });
    const depthTexture = new THREE.DepthTexture(width, height);
    depthTexture.type = THREE.UnsignedIntType;
    const half = [width >> 1, height >> 1], quarter = [width >> 2, height >> 2], eighth = [width >> 3, height >> 3];
    this.targets = { width, height,
      main: rt(width, height, { samples: 4, depthBuffer: true, depthTexture }),
      half: rt(...half), q1: rt(...quarter), q2: rt(...quarter), e1: rt(...eighth), e2: rt(...eighth), rays: rt(...half) };
    return this.targets;
  }

  disposeTargets() {
    if (!this.targets) return;
    for (const target of Object.values(this.targets)) if (target?.isWebGLRenderTarget) { target.depthTexture?.dispose(); target.dispose(); }
    this.targets = null;
  }

  draw(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  blurInto(source, temp, out) {
    this.blur.uniforms.source.value = source.texture;
    this.blur.uniforms.direction.value.set(1 / source.width, 0);
    this.draw(this.blur, temp);
    this.blur.uniforms.source.value = temp.texture;
    this.blur.uniforms.direction.value.set(0, 1 / temp.height);
    this.draw(this.blur, out);
  }

  render(scene, camera) {
    const renderer = this.renderer;
    if (this.level < 2) { renderer.render(scene, camera); return; }
    renderer.getDrawingBufferSize(this.size);
    const t = this.ensureTargets(this.size.x, this.size.y);
    renderer.setRenderTarget(t.main);
    renderer.render(scene, camera);

    // Bloom: bright parts at half size, blurred at a quarter and an eighth.
    this.bright.uniforms.source.value = t.main.texture;
    this.bright.uniforms.texel.value.set(1 / t.width, 1 / t.height);
    this.draw(this.bright, t.half);
    this.blurInto(t.half, t.q1, t.q2);
    this.blurInto(t.q2, t.e1, t.e2);

    // Where the sun (or moon) is on screen, and whether it is in front.
    this.sunPoint.copy(ATMOS.atmosSunDir.value).multiplyScalar(1000).add(camera.position).project(camera);
    const facing = camera.getWorldDirection(this.forward).dot(ATMOS.atmosSunDir.value);
    const inFront = facing > 0.05 && Math.abs(this.sunPoint.x) < 2.5 && Math.abs(this.sunPoint.y) < 2.5;
    const sun = new THREE.Vector2(this.sunPoint.x * 0.5 + 0.5, this.sunPoint.y * 0.5 + 0.5);
    const day = ATMOS.atmosDay.value, aspect = t.width / t.height;
    const sunStrength = inFront ? day + (1 - day) * 0.2 : 0;
    const rays = this.level >= 3 && sunStrength > 0.01;
    if (rays) {
      const u = this.rays.uniforms;
      u.depth.value = t.main.depthTexture; u.sun.value.copy(sun); u.aspect.value = aspect;
      u.strength.value = E.godRays * sunStrength; u.sunColor.value.copy(ATMOS.atmosSunGlow.value);
      this.draw(this.rays, t.rays);
    }
    const u = this.composite.uniforms;
    u.scene.value = t.main.texture; u.bloomA.value = t.q2.texture; u.bloomB.value = t.e2.texture;
    u.rays.value = t.rays.texture; u.raysOn.value = rays ? 1 : 0; u.depth.value = t.main.depthTexture;
    u.heat.value = this.level >= 3 ? E.heatShimmer : 0;
    u.flare.value = E.flare * (inFront ? day : 0);
    u.aspect.value = aspect; u.time.value = ATMOS.atmosTime.value;
    u.sun.value.copy(sun); u.sunColor.value.copy(ATMOS.atmosSunGlow.value);
    this.draw(this.composite, null);
  }

  dispose() {
    this.disposeTargets();
    for (const material of [this.bright, this.blur, this.rays, this.composite]) material.dispose();
    this.quad.geometry.dispose();
  }
}
