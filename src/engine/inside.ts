// 사진 속. 서 있는 자리에서 둘러본다. 정면은 원본 사진이고, 그 바깥은 AI 가 그린 360도 그림이거나 사진에서 번진 색이다.
import * as THREE from 'three';
import { spreadOf } from '../ai/surround';
import type { Memory } from '../data/types';
import { Photo } from './photo';
import { PRESETS, type Kind } from './preset';
import { clamp } from './spring';

const SKY = /* glsl */ `
uniform sampler2D tAir, tPano; uniform vec2 uSpread; uniform float uPano, uIn; varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float lon = atan(d.x, -d.z), lat = asin(clamp(d.y, -1., 1.));
  // 사진의 가장자리 색이 바깥으로 번지고, 뒤로 갈수록 같은 높이의 평균색이 된다
  vec2 st = vec2(lon, -lat) / atan(uSpread) * .5 + .5;
  st = clamp(st, .04, .96);
  vec3 row = vec3(0.);
  for (int i = 0; i < 6; i++) row += texture2D(tAir, vec2(.1 + float(i) * .16, st.y)).rgb / 6.;
  vec3 air = mix(texture2D(tAir, st).rgb, row, smoothstep(.5, 2.6, abs(lon)));
  vec3 pano = texture2D(tPano, vec2(lon / 6.2831853 + .5, .5 - lat / 3.14159265)).rgb;
  gl_FragColor = vec4(mix(vec3(.93), mix(air, pano, uPano), uIn), 1.);
  #include <colorspace_fragment>
}`;
const MAX_PITCH = 1.45;
/** 이보다 느리면(초당 약 28장) 화면을 덜 촘촘하게 그린다 */
const SLOW = 0.036;
/** 가장 성기게 그려도 이보다 느리면 이 기기에 무리다 */
const TOO_SLOW = 0.09;
const MIN_RATIO = 0.7;

export class Inside {
  /** 화면 가운데가 찍힌 곳인지 AI 가 그린 곳인지 */
  onAim: (real: boolean) => void = () => {};
  /** 그래픽 장치를 잃어 더 그릴 수 없음 */
  onLost: () => void = () => {};
  /** 화질을 낮춰도 느림 */
  onSlow: () => void = () => {};
  private limits = PRESETS.plain;
  private relief = { goal: PRESETS.plain.relief, now: PRESETS.plain.relief };
  private ratio = 1;
  private pace = { sum: 0, n: 0, told: false };
  /** 다시 그려야 할 일이 있었다 */
  private dirty = true;
  private drew = false;
  private out: (() => void) | null = null;
  private outAge = 0;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.05, 300);
  private spread: { x: number; y: number };
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private flat: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private deep: Photo | null = null;
  private deepIn = 0;
  private pano = false;
  private goal = { yaw: 0, pitch: 0, x: 0, step: 0 };
  private pos = { yaw: 0, pitch: 0, x: 0, step: 0 };
  private lens = 0;
  private real = true;
  private age = 0;
  private last = 0;
  private raf = 0;
  private dead = false;
  private ro: ResizeObserver;
  private ctl = new AbortController();

  constructor(private el: HTMLCanvasElement, photo: ImageBitmap, air: ImageBitmap, private still: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true });
    this.ratio = Math.min(devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.5 : 2);
    this.renderer.setPixelRatio(this.ratio);
    this.camera.rotation.order = 'YXZ';
    this.spread = spreadOf(photo.width / photo.height);
    const { x, y } = this.spread;
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(200, 64, 40),
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: SKY, side: THREE.BackSide, depthWrite: false, depthTest: false,
        uniforms: { tAir: { value: texture(air) }, tPano: { value: null }, uSpread: { value: new THREE.Vector2(x, y) }, uPano: { value: 0 }, uIn: { value: still ? 1 : 0 } },
      }),
    );
    this.sky.frustumCulled = false;
    this.flat = new THREE.Mesh(
      new THREE.PlaneGeometry(x * 20, y * 20),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = vec2(uv.x, 1. - uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: /* glsl */ `uniform sampler2D tPhoto; uniform float uIn, uFade; varying vec2 vUv;
          void main(){
            vec2 e = min(vUv, 1. - vUv); float f = max(.0005, uIn * .07);
            gl_FragColor = vec4(texture2D(tPhoto, vUv).rgb, smoothstep(0., f, e.x) * smoothstep(0., f, e.y) * uFade);
            #include <colorspace_fragment>
          }`,
        uniforms: { tPhoto: { value: texture(photo) }, uIn: { value: still ? 1 : 0 }, uFade: { value: 1 } },
      }),
    );
    this.flat.position.z = -10;
    this.flat.renderOrder = 5;
    this.scene.add(this.sky, this.flat);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.lens = this.cover();
    this.input();
    document.addEventListener('visibilitychange', () => ((this.last = performance.now()), (this.drew = false)), { signal: this.ctl.signal });
    el.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.halt();
      this.onLost();
    }, { signal: this.ctl.signal });
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** AI 가 그린 바깥 풍경을 편다. null 이면 걷는다 */
  setPano(b: ImageBitmap | null) {
    const u = this.sky.material.uniforms;
    drop(u.tPano!.value as THREE.Texture | null);
    u.tPano!.value = b && texture(b);
    u.uPano!.value = b && this.still ? 1 : 0;
    this.pano = Boolean(b);
    this.dirty = true;
    if (!b) this.turn(0, 0);
  }
  /** 깊이를 더한다. 움직이면 가까운 것과 먼 것이 다르게 움직인다 */
  async setDepth(m: Memory, labels?: { label: string; p: number }[]): Promise<Kind | null> {
    const p = await Photo.load(m, matchMedia('(pointer: coarse)').matches);
    if (this.dead || this.deep) {
      p.dispose();
      return null;
    }
    p.spread(this.spread.y);
    this.deep = p;
    this.scene.add(p.group);
    return p.kind(labels);
  }
  /** 사진의 종류에 맞춰 움직일 수 있는 만큼과 깊이를 정한다 */
  setKind(k: Kind, relief = PRESETS[k].relief) {
    this.limits = PRESETS[k];
    this.setRelief(relief);
    this.walk(0);
    this.strafe(0);
  }
  setRelief(v: number) {
    this.relief.goal = clamp(v, 0, 1);
    this.dirty = true;
  }
  /** 들어올 때와 반대로 액자까지 물러난다. 다 물러나면 끝난다 */
  leave(): Promise<void> {
    if (this.dead || this.still || document.hidden) return Promise.resolve();
    this.home();
    this.outAge = 0;
    return new Promise((ok) => (this.out = ok));
  }
  get quality() {
    return this.ratio;
  }
  /** 움직임은 상대값(라디안) */
  turn(yaw: number, pitch: number) {
    this.aim(this.goal.yaw + yaw, this.goal.pitch + pitch);
  }
  aim(yaw: number, pitch: number) {
    // 그려진 풍경이 없으면 사진 둘레까지만 고개를 돌린다
    const [ly, lp] = this.pano ? [Infinity, MAX_PITCH] : [Math.atan(this.spread.x) + 0.3, Math.atan(this.spread.y) + 0.15];
    this.goal.yaw = clamp(yaw, -ly, ly);
    this.goal.pitch = clamp(pitch, -lp, lp);
  }
  get heading() {
    return { yaw: this.goal.yaw, pitch: this.goal.pitch };
  }
  walk(d: number) {
    this.goal.step = clamp(this.goal.step + d, -0.25, this.deep ? this.limits.step : 1);
  }
  private strafe(d: number) {
    this.goal.x = clamp(this.goal.x + d, -this.limits.side, this.limits.side);
  }
  home() {
    // 여러 바퀴 돌았어도 가까운 쪽으로 돌아온다
    this.goal = { yaw: Math.round(this.pos.yaw / (2 * Math.PI)) * 2 * Math.PI, pitch: 0, x: 0, step: 0 };
  }

  /** 사진이 화면을 꽉 채우는 시야 */
  private cover = () => Math.min(this.spread.y, this.spread.x / this.camera.aspect);
  private input() {
    const o = { signal: this.ctl.signal };
    const pts = new Map<number, { x: number; y: number }>();
    let gap = 0;
    const pinch = () => {
      const [a, b] = [...pts.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    this.el.addEventListener('pointerdown', (e) => {
      this.el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      gap = pinch();
    }, o);
    this.el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const k = (2 * this.lens) / this.el.clientHeight;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size > 1) {
        const d = pinch();
        this.walk((d - gap) * 0.004);
        gap = d;
      } else this.turn((e.clientX - p.x) * k, (e.clientY - p.y) * k);
    }, o);
    for (const t of ['pointerup', 'pointercancel'] as const) this.el.addEventListener(t, (e) => (pts.delete(e.pointerId), (gap = pinch())), o);
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.walk(clamp(-e.deltaY * (e.deltaMode ? 0.04 : 0.0014), -0.25, 0.25));
    }, { ...o, passive: false });
    const keys: Record<string, () => void> = {
      ArrowLeft: () => this.turn(0.22, 0), ArrowRight: () => this.turn(-0.22, 0), ArrowUp: () => this.turn(0, 0.16), ArrowDown: () => this.turn(0, -0.16),
      KeyW: () => this.walk(0.18), KeyS: () => this.walk(-0.18), KeyA: () => this.strafe(-0.2), KeyD: () => this.strafe(0.2), Home: () => this.home(),
    };
    this.el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !keys[e.code]) return;
      keys[e.code]!();
      e.preventDefault();
    }, o);
  }

  private tick = (now: number) => {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.tick);
    if (document.hidden) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.watch((now - this.last) / 1000);
    this.last = now;
    this.age += dt;
    if (this.out && (this.outAge += dt) > 0.55) {
      this.out();
      this.out = null;
      return this.halt();
    }
    const gone = this.out !== null;
    const quick = gone ? 5 : 1;
    let move = 0;
    const to = (from: number, goal: number, r: number) => {
      const next = from + (goal - from) * ease(r);
      move += Math.abs(next - from);
      return next;
    };
    const ease = (r: number) => (this.still ? 1 : 1 - Math.exp(-dt * r));
    for (const a of ['yaw', 'pitch', 'x', 'step'] as const) this.pos[a] = to(this.pos[a], this.goal[a], 7);
    // 액자를 지나면 시야가 천천히 넓어지며 주위가 드러난다
    const wide = gone ? this.cover() : this.pano ? Math.max(this.cover() * 1.1, Math.tan(((this.camera.aspect > 1 ? 68 : 82) * Math.PI) / 360)) : this.cover() * 1.1;
    this.lens = to(this.lens, wide * (1 - 0.35 * this.pos.step), 1.5 * quick);
    this.relief.now = to(this.relief.now, this.relief.goal, 6);
    this.camera.fov = (Math.atan(this.lens) * 360) / Math.PI;
    this.camera.updateProjectionMatrix();
    const s = this.sky.material.uniforms;
    s.uIn!.value = to(s.uIn!.value, gone ? 0 : 1, 2 * quick);
    if (this.pano) s.uPano!.value = to(s.uPano!.value, 1, 1.4);
    this.flat.material.uniforms.uIn!.value = s.uIn!.value;
    const sway = this.still || !this.deep || gone ? 0 : this.limits.sway;
    const t = this.age;
    this.camera.rotation.set(this.pos.pitch, this.pos.yaw, 0);
    // 깊이가 없으면 움직여도 평면이 들킬 뿐이라 제자리에서 시야만 좁힌다
    if (this.deep) this.camera.position.set(this.pos.x + Math.sin(t * 0.37) * 0.07 * sway, Math.sin(t * 0.53) * 0.03 * sway, -1.5 * this.pos.step);
    this.sky.position.copy(this.camera.position);
    if (this.deep) {
      this.deepIn = to(this.deepIn, gone ? 0 : 1, 1.6 * quick);
      if (this.deepIn > 0.995) this.deepIn = 1;
      this.deep.update({ open: 1, back: 0, fade: this.deepIn, time: t, motion: this.still ? 0 : 0.45, camera: this.camera, px: this.el.clientHeight, relief: this.relief.now });
      this.flat.material.uniforms.uFade!.value = 1 - this.deepIn;
      this.flat.visible = this.deepIn < 1;
    }
    const yaw = Math.atan2(Math.sin(this.pos.yaw), Math.cos(this.pos.yaw));
    const real = Math.abs(yaw) < Math.atan(this.spread.x) && Math.abs(this.pos.pitch) < Math.atan(this.spread.y);
    if (real !== this.real) this.onAim((this.real = real));
    // 멈춰 있으면 그리지 않아 배터리와 발열을 아낀다
    const busy = move > 2e-5 || this.dirty || (this.deep !== null && !this.still);
    this.dirty = false;
    if (busy) this.renderer.render(this.scene, this.camera);
    this.drew = busy;
  };
  /** 연달아 그린 장면의 간격만 재서 느리면 화질을 낮춘다 */
  private watch(dt: number) {
    // 막 들어왔을 때와 잠깐 멈칫한 것은 치지 않는다
    if (!this.drew || this.age < 2 || dt > 0.5) return;
    this.pace.sum += dt;
    if (++this.pace.n < 45) return;
    const avg = this.pace.sum / this.pace.n;
    this.pace.sum = this.pace.n = 0;
    if (avg < SLOW) return;
    if (this.ratio > MIN_RATIO) {
      this.ratio = Math.max(MIN_RATIO, this.ratio * 0.75);
      this.renderer.setPixelRatio(this.ratio);
      this.resize();
    } else if (avg > TOO_SLOW && !this.pace.told) {
      this.pace.told = true;
      this.onSlow();
    }
  }
  private halt() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.out?.();
    this.out = null;
  }
  private resize() {
    const [w, h] = [this.el.clientWidth, this.el.clientHeight];
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.dirty = true;
  }
  dispose() {
    this.halt();
    this.ctl.abort();
    this.ro.disconnect();
    this.deep?.dispose();
    drop(this.sky.material.uniforms.tAir!.value);
    drop(this.sky.material.uniforms.tPano!.value);
    drop(this.flat.material.uniforms.tPhoto!.value);
    for (const m of [this.sky, this.flat]) (m.geometry.dispose(), m.material.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
function texture(b: ImageBitmap): THREE.Texture {
  const t = new THREE.Texture(b);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
function drop(t: THREE.Texture | null) {
  (t?.image as ImageBitmap | null)?.close?.();
  t?.dispose();
}
