// 그리는 무대. 바닥에 비친 모습을 먼저 그리고, 방을 밝은 빛까지 담아 그린 뒤, 눈이 보는 것처럼 밝기를 눌러 화면에 옮긴다.
// 암호 화면과 전시실이 같은 무대를 쓰므로 한쪽에서 다른 쪽으로 넘어가도 화면이 이어진다.
import * as THREE from 'three';
import { clamp } from './spring';

/** 바닥처럼 거울에 비치면 안 되는 것이 있는 층 */
export const NO_MIRROR = 1;
/** 세로로 긴 화면에서는 좌우가 좁아지지 않게 넓게 본다 */
export const fovOf = (aspect: number) => (aspect > 1 ? 47 : 64);

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** 방과 물건은 모두 여기에 넣는다. 거울 상을 그릴 때 위아래를 뒤집는다 */
  readonly world = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(47, 1, 0.05, 90);
  /** 화면을 옆이나 위로 밀어 보는 정도(화면 크기의 몫). 세로선이 기울지 않는다 */
  shift = { x: 0, y: 0 };
  /** 눈의 밝기 적응 */
  exposure = 1;
  /** 1 이면 렌즈와 조명의 효과를 빼고 색을 그대로 보인다 */
  pure = 0;
  /** 화면을 덮는 밝은 빛 */
  white = 0;
  private hdr: THREE.WebGLRenderTarget;
  private low: THREE.WebGLRenderTarget;
  private glow: THREE.WebGLRenderTarget;
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private pick: THREE.ShaderMaterial;
  private last: THREE.ShaderMaterial;
  private size = { w: 1, h: 1 };
  private quality = 1;
  private slow: number[] = [];
  private span = 40;
  private top: number;

  constructor(readonly el: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false;
    this.top = Math.min(devicePixelRatio, 1.75);
    this.scene.add(this.world);
    this.camera.layers.enable(NO_MIRROR);
    const half = { type: THREE.HalfFloatType };
    // 깊이는 다시 읽지 않으므로 옮기지 않는다. 내장 그래픽에서 한 장에 4ms 를 아낀다
    this.hdr = new THREE.WebGLRenderTarget(4, 4, { ...half, samples: 4, resolveDepthBuffer: false });
    this.low = new THREE.WebGLRenderTarget(4, 4, { ...half, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthTexture: new THREE.DepthTexture(4, 4) });
    this.glow = new THREE.WebGLRenderTarget(4, 4, { ...half, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const opt = { vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false };
    this.pick = new THREE.ShaderMaterial({ ...opt, uniforms: { t: { value: this.hdr.texture }, px: { value: new THREE.Vector2() } }, fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      vec3 g(vec2 o) { vec3 c = min(texture2D(t, vUv + o * px).rgb, vec3(6.)); float m = max(c.r, max(c.g, c.b)); return c * smoothstep(.86, 1.5, m); }
      void main() { gl_FragColor = vec4((g(vec2(-1.)) + g(vec2(1., -1.)) + g(vec2(-1., 1.)) + g(vec2(1.))) * .25, 1.); }` });
    this.last = new THREE.ShaderMaterial({ ...opt, uniforms: { t: { value: this.hdr.texture }, glow: { value: this.glow.texture }, size: { value: new THREE.Vector2() }, exposure: { value: 1 }, pure: { value: 0 }, white: { value: 0 }, seed: { value: 0 } }, fragmentShader: `varying vec2 vUv; uniform sampler2D t, glow; uniform vec2 size; uniform float exposure, pure, white, seed;
      float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      // 밝은 곳만 부드럽게 누른다. 사진의 색은 그대로 남는다
      vec3 press(vec3 c) { float p = max(c.r, max(c.g, c.b)); const float s = .78; if (p < s) return c; float d = 1. - s, n = 1. - d * d / (p + d - s); c *= n / p; return mix(c, vec3(n), 1. - 1. / (.16 * (p - n) + 1.)); }
      vec3 bloom(float lod, float r) { vec2 k = r * exp2(lod) * 4. / size; vec3 c = vec3(0.); c += textureLod(glow, vUv + k * vec2(.5, .2), lod).rgb; c += textureLod(glow, vUv + k * vec2(-.2, .5), lod).rgb; c += textureLod(glow, vUv + k * vec2(-.5, -.2), lod).rgb; c += textureLod(glow, vUv + k * vec2(.2, -.5), lod).rgb; return c * .25; }
      void main() {
        vec3 raw = texture2D(t, vUv).rgb, c = raw;
        vec3 b = bloom(1., 1.) * .26 + bloom(2., 1.) * .26 + bloom(3., 1.) * .22 + bloom(4., 1.) * .16 + bloom(5., 1.) * .1;
        c += b * .2;
        vec2 q = (vUv - .5) * vec2(min(1.25, size.x / size.y / 1.4), 1.);
        c *= 1. - .22 * smoothstep(.18, .95, dot(q, q) * 1.7);
        c = press(c * exposure);
        c = mix(c, vec3(.985, .982, .975), white);
        c = mix(c, raw, pure);
        c = mix(c * 12.92, 1.055 * pow(max(c, vec3(.0031308)), vec3(1. / 2.4)) - .055, step(.0031308, c));
        float n = h(gl_FragCoord.xy + seed) + h(gl_FragCoord.xy + 17.3 + seed) - 1.;
        c += n * mix(.0085, .003, pure) * (1.25 - c);
        gl_FragColor = vec4(c, 1.);
      }` });
  }

  resize(w: number, h: number) {
    this.size = { w, h };
    this.renderer.setPixelRatio(this.top * this.quality);
    this.renderer.setSize(w, h, false);
    const [pw, ph] = [this.el.width, this.el.height];
    this.hdr.setSize(pw, ph);
    this.low.setSize(Math.max(4, pw >> 1), Math.max(4, ph >> 1));
    this.glow.setSize(Math.max(4, pw >> 2), Math.max(4, ph >> 2));
    this.pick.uniforms.px!.value.set(1 / pw, 1 / ph);
    this.last.uniforms.size!.value.set(pw, ph);
    this.camera.aspect = w / h;
    this.camera.fov = fovOf(w / h);
    this.aim();
  }
  /** 밀어 보기까지 넣은 투영 */
  aim() {
    const { w, h } = this.size;
    if (this.shift.x || this.shift.y) this.camera.setViewOffset(w, h, this.shift.x * w, this.shift.y * h, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }
  get height() {
    return this.el.height;
  }

  /** 움직이는 동안 느리면 해상도를 낮춘다. 내린 뒤에는 이 화면에서 다시 올리지 않는다 */
  pace(ms: number) {
    this.slow.push(ms);
    if (this.slow.length < this.span) return;
    const mid = this.slow.sort((a, b) => a - b)[this.span >> 1]!;
    this.slow = [];
    if (mid < 22 || this.quality < 0.55) return;
    // 절전 모드처럼 화면이 느리게 바뀌는 것이면 해상도를 낮춰도 흐려지기만 한다
    if (this.cost(2) < 15) return void (this.span = 400);
    this.span = 40;
    this.quality = clamp(this.quality * 0.82, 0.5, 1);
    this.resize(this.size.w, this.size.h);
  }

  /** GPU 가 끝낼 때까지 n 장을 그려 보고 가장 빨랐던 시간(ms) */
  private cost(n: number) {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const t = performance.now();
      this.render();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      best = Math.min(best, performance.now() - t);
    }
    return best;
  }
  /** 움직이기 전에 한 장 그리는 시간을 재어 이 기기가 감당할 해상도를 미리 고른다. 걷는 도중에 화질이 바뀌지 않는다 */
  tune() {
    // 처음 몇 장은 셰이더와 사진을 올리느라 느리므로 여러 장 가운데 가장 빠른 것을 본다
    let ms = this.cost(3);
    if (ms >= 15) ms = Math.min(ms, this.cost(5));
    if (ms < 15) return;
    this.quality = clamp(Math.sqrt(14 / ms), 0.5, 1);
    this.resize(this.size.w, this.size.h);
  }

  render() {
    const r = this.renderer;
    r.info.reset();
    const floors: THREE.ShaderMaterial[] = [];
    this.world.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (m?.uniforms?.mirrorOn) floors.push(m);
    });
    if (floors.length && this.pure < 1) {
      this.world.scale.y = -1;
      this.camera.layers.disable(NO_MIRROR);
      r.setRenderTarget(this.low);
      r.render(this.scene, this.camera);
      this.camera.layers.enable(NO_MIRROR);
      this.world.scale.y = 1;
    }
    for (const m of floors) {
      const u = m.uniforms;
      u.mirror!.value = this.low.texture;
      u.deep!.value = this.low.depthTexture;
      u.screen!.value.set(this.hdr.width, this.hdr.height);
      u.clip!.value.set(this.camera.near, this.camera.far);
      u.mirrorOn!.value = 1;
    }
    r.setRenderTarget(this.hdr);
    r.render(this.scene, this.camera);
    for (const m of floors) m.uniforms.mirrorOn!.value = 0;
    this.quad.material = this.pick;
    r.setRenderTarget(this.glow);
    r.render(this.quad, this.flat);
    const u = this.last.uniforms;
    u.exposure!.value = this.exposure;
    u.pure!.value = this.pure;
    u.white!.value = this.white;
    u.seed!.value = (performance.now() % 1000) / 7;
    this.quad.material = this.last;
    r.setRenderTarget(null);
    r.render(this.quad, this.flat);
  }

  /** 방 가운데에서 사방을 찍어 금속과 유리, 칠한 나무에 비칠 모습으로 쓴다 */
  capture(at: THREE.Vector3): { cube: THREE.CubeTexture; env: THREE.Texture; dispose: () => void } {
    const target = new THREE.WebGLCubeRenderTarget(192, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cam = new THREE.CubeCamera(0.05, 60, target);
    cam.layers.enable(NO_MIRROR);
    cam.position.copy(at);
    this.scene.add(cam);
    cam.update(this.renderer, this.scene);
    this.scene.remove(cam);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const env = pm.fromCubemap(target.texture);
    pm.dispose();
    this.renderer.setRenderTarget(null);
    return { cube: target.texture, env: env.texture, dispose: () => (target.dispose(), env.dispose()) };
  }

  dispose() {
    for (const t of [this.hdr, this.low, this.glow, this.pick, this.last, this.quad.geometry]) t.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** 한꺼번에 버릴 것을 모으는 주머니 */
export class Bin {
  private list: { dispose(): void }[] = [];
  own = <T extends { dispose(): void }>(x: T): T => (this.list.push(x), x);
  empty() {
    this.list.splice(0).forEach((x) => x.dispose());
  }
}
