// 카메라·숲·사진을 묶는 메인 루프
import * as THREE from 'three';
import type { Memory } from '../data/types';
import { Forest } from './forest';
import { Gaze, type Angles } from './gaze';
import { CYCLE, FIRST, INSIDE, entry, pathX, pathYaw, scrollToDist } from './layout';
import { Photo } from './photo';
import { clamp, lerp, smoothstep } from './spring';
import { EYE_HEIGHT, Walker, baseFov } from './walk';

const NIGHT = new THREE.Color('#1a2436');

export interface FrameInfo {
  index: number;
  approach: number;
  inside: number;
  dist: number;
  speed: number;
  mode: Gaze['mode'];
  yaw: number;
  pitch: number;
}

export class World {
  readonly gaze = new Gaze();
  motion = 1;
  onFrame: (f: FrameInfo) => void = () => {};
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.05, 400);
  private fog = NIGHT.clone();
  private forest: Forest;
  private walker = new Walker();
  private memories: Memory[] = [];
  private photos = new Map<string, Photo>();
  private loading = new Set<string>();
  private vignette: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private last = 0;
  private time = 0;
  private fov = 60;
  private ratio: number;
  private size = { w: 0, h: 0 };
  private slow = 0;
  private fast = 0;
  readonly mobile = matchMedia('(pointer: coarse)').matches;
  /** 스크롤 위치(화면 높이 단위) */
  scrollVh: () => number = () => 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.ratio = Math.min(devicePixelRatio, this.mobile ? 1.5 : 1.75);
    this.renderer.setPixelRatio(this.ratio);
    this.scene.background = this.fog;
    this.scene.fog = new THREE.FogExp2(this.fog, 0.022);
    this.camera.rotation.order = 'YXZ';
    this.forest = new Forest(this.fog, this.mobile);
    this.scene.add(this.forest.group);
    // 눈이 먼저 간 쪽이 먼저 밝아지는 옅은 비네트
    this.vignette = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: { uFocus: { value: new THREE.Vector2() }, uAspect: { value: 1 } },
        vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: 'uniform vec2 uFocus; uniform float uAspect; varying vec2 p; void main(){ vec2 d = (p - uFocus) * vec2(min(1., uAspect), 1.); gl_FragColor = vec4(0., 0., 0., smoothstep(.55, 1.75, length(d)) * .55); }',
      }),
    );
    this.vignette.frustumCulled = false;
    this.vignette.renderOrder = 99;
    this.scene.add(this.vignette);
    addEventListener('resize', this.onResize);
    this.resize();
  }

  private onResize = () => this.resize();
  private raf = 0;
  /** 화면을 떠날 때 그래픽 메모리를 돌려준다 */
  dispose() {
    cancelAnimationFrame(this.raf);
    this.raf = -1;
    removeEventListener('resize', this.onResize);
    this.memories = [];
    this.photos.forEach((p) => p.dispose());
    this.photos.clear();
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Points)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private resize() {
    // 주소창이 접히고 펴지는 것에 흔들리지 않는 캔버스 크기를 쓴다
    const w = this.renderer.domElement.clientWidth || innerWidth;
    const h = this.renderer.domElement.clientHeight || innerHeight;
    if (w === this.size.w && h === this.size.h) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.fov = baseFov(w / h);
    this.vignette.material.uniforms.uAspect!.value = w / h;
    this.photos.forEach((p) => p.fit(w / h, this.fov));
  }

  /** 날짜순으로 정렬된 기억 목록 */
  setMemories(list: Memory[]) {
    this.memories = list;
    const keep = new Set(list.map((m) => m.id));
    this.photos.forEach((p, id) => {
      const m = list.find((x) => x.id === id);
      if (!keep.has(id) || p.memory !== m) {
        p.dispose();
        this.photos.delete(id);
      }
    });
    this.forest.replant(list.length);
  }

  /** 타임라인에서 바로 이동할 때 */
  teleport(vh: number) {
    this.walker.jump(scrollToDist(vh, this.memories.length));
  }

  start() {
    const loop = (now: number) => {
      if (this.raf < 0) return;
      const raw = (now - this.last) / 1000;
      this.last = now;
      this.adapt(raw);
      this.step(clamp(raw, 0.001, 0.05));
      if (this.raf >= 0) this.raf = requestAnimationFrame(loop);
    };
    this.last = performance.now();
    this.raf = requestAnimationFrame(loop);
  }

  /** 프레임이 계속 밀리면 해상도를 낮추고, 여유가 있으면 되돌린다 */
  private adapt(dt: number) {
    if (dt > 0.25) return; // 탭 전환
    if (dt > 1 / 42) this.slow++;
    else this.slow = Math.max(0, this.slow - 0.5);
    this.fast = dt < 1 / 55 ? this.fast + 1 : 0;
    const max = Math.min(devicePixelRatio, this.mobile ? 1.5 : 1.75);
    let r = this.ratio;
    if (this.slow > 45) r = Math.max(0.7, r * 0.85);
    else if (this.fast > 900) r = Math.min(max, r * 1.1);
    else return;
    this.slow = this.fast = 0;
    if (r !== this.ratio) {
      this.ratio = r;
      this.renderer.setPixelRatio(r);
    }
  }

  private async ensure(m: Memory, k: number) {
    if (this.photos.has(m.id) || this.loading.has(m.id)) return;
    this.loading.add(m.id);
    try {
      const p = await Photo.load(m, this.mobile);
      if (!this.memories.includes(m)) return p.dispose();
      p.group.position.set(0, EYE_HEIGHT, -entry(k));
      p.fit(this.camera.aspect, this.fov);
      this.photos.set(m.id, p);
      this.scene.add(p.group, p.air);
    } catch (e) {
      console.error('[digital-memory] 사진을 불러오지 못했습니다', m.title, e);
    } finally {
      this.loading.delete(m.id);
    }
  }

  private angle(v: THREE.Vector3): Angles {
    const dx = v.x - this.camera.position.x;
    const dy = v.y - this.camera.position.y;
    const dz = v.z - this.camera.position.z;
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  }

  step(dt: number) {
    const n = this.memories.length;
    this.time += dt;
    const w = this.walker.update(scrollToDist(this.scrollVh(), n), dt, this.motion);
    const s = w.dist;
    const k = clamp(Math.floor((s - FIRST + CYCLE - INSIDE) / CYCLE), 0, Math.max(0, n - 1));
    const loc = s - entry(k); // 음수: 사진 앞, 양수: 사진 안
    const approach = n ? smoothstep(-38, -12, loc) * (1 - smoothstep(-4, 1, loc)) : 0;
    const inside = n ? smoothstep(-4, 1, loc) * (1 - smoothstep(INSIDE * 0.55, INSIDE * 0.8, loc)) : 0;

    // 가까운 기억만 GPU 에 둔다
    for (let i = k - 1; i <= k + 1; i++) if (this.memories[i]) void this.ensure(this.memories[i]!, i);
    // 지금 들어와 있는 사진이 시야를 덮은 정도. 그만큼 다른 사진과 숲을 감춘다
    const cover = (l: number) => smoothstep(-12, 0, l) * (1 - smoothstep(INSIDE * 0.62, INSIDE * 0.97, l));
    const covered = this.memories[k] && this.photos.has(this.memories[k]!.id) ? cover(loc) : 0;
    const px = this.renderer.domElement.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.photos.forEach((p, id) => {
      const i = this.memories.findIndex((m) => m.id === id);
      if (Math.abs(i - k) > 1) {
        p.dispose();
        this.photos.delete(id);
        return;
      }
      p.group.position.z = -entry(i);
      const l = s - entry(i);
      const open = smoothstep(-12, 0, l);
      const fade = (1 - smoothstep(INSIDE * 0.62, INSIDE * 0.97, l)) * (i === k ? 1 : 1 - covered);
      p.update({ open, back: Math.max(0, -l), fade: fade * smoothstep(-70, -48, l), time: this.time, motion: this.motion, camera: this.camera, px });
    });

    const cur = this.memories[k] ? this.photos.get(this.memories[k]!.id) : undefined;
    this.camera.position.set(pathX(s, n) + w.bobX, EYE_HEIGHT + w.bobY, -s);
    const v = new THREE.Vector3();
    const base = new THREE.Vector3(0, EYE_HEIGHT, -entry(k));
    const lim = cur?.gazeLimit(Math.max(0, loc), this.camera.aspect, this.fov);
    const g = this.gaze.update(
      {
        pathYaw: pathYaw(s, n),
        walking: w.speed > 0.5,
        approach,
        inside,
        photo: n ? this.angle(v.set(0, EYE_HEIGHT + 0.6 * (1 - smoothstep(-12, 0, loc)), -entry(k) - 6)) : null,
        // 이미 지나친 볼 거리는 돌아보지 않는다
        pois: cur && inside > 0.4 ? cur.memory.scene.pois.map((_, i) => cur.poiPosition(i, v).clone().add(base)).filter((p) => -p.z - s > 6).map((p) => this.angle(p)).map((a) => ({ yaw: clamp(a.yaw, -lim!.yaw, lim!.yaw), pitch: clamp(a.pitch, -lim!.pitch, lim!.pitch) })) : [],
        curios: this.forest.curios.filter((c) => c.y > -10 && -c.z - s > 4 && -c.z - s < 22).map((c) => this.angle(c)),
        peripheral: this.forest.moverActive && inside < 0.3 ? this.angle(this.forest.mover) : null,
      },
      dt,
    );
    this.camera.rotation.set(g.pitch, g.yaw, w.roll);
    const f = this.fov + w.fovBoost;
    if (Math.abs(f - this.camera.fov) > 0.01) {
      this.camera.fov = f;
    }
    this.camera.updateProjectionMatrix();

    // 사진 안에서는 공기가 사진의 색을 띤다
    this.fog.copy(NIGHT);
    if (cur) this.fog.lerp(v2c(cur.tint, 0.5), covered * 0.85);
    this.forest.update(s, dt, this.time, px, 1 - covered, this.camera.position, this.motion);
    const u = this.vignette.material.uniforms.uFocus!.value as THREE.Vector2;
    u.set(lerp(u.x, clamp(g.focusX * 1.6, -0.6, 0.6), 0.35), lerp(u.y, clamp(g.focusY * 1.6, -0.6, 0.6), 0.35));

    this.renderer.render(this.scene, this.camera);
    this.onFrame({ index: k, approach, inside, dist: s, speed: w.speed, mode: this.gaze.mode, yaw: g.yaw, pitch: g.pitch });
  }

  /** 점검용: 그리기 통계 */
  stats() {
    const i = this.renderer.info;
    return { calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, ratio: this.ratio, photos: this.photos.size };
  }
}

const tmp = new THREE.Color();
const v2c = (c: THREE.Color, k: number) => tmp.copy(c).multiplyScalar(k);
