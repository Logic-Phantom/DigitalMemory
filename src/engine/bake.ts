// 빛 굽기. 천장의 빛, 벽과 바닥에서 한 번 튕긴 빛, 작품을 비추는 조명과 액자의 그림자를 방을 지을 때 한 번 계산해 그림으로 남긴다.
// 걷는 동안에는 이 그림만 읽으므로 내장 그래픽에서도 가볍다.
import * as THREE from 'three';

export interface Lamp {
  at: THREE.Vector3;
  /** 비추는 방향(길이 1) */
  to: THREE.Vector3;
  color: THREE.Color;
  /** 빛줄기의 반각(라디안) */
  cone: number;
}
export interface Block {
  min: THREE.Vector3;
  max: THREE.Vector3;
}
export interface Space {
  width: number;
  depth: number;
  height: number;
  /** 천장의 빛나는 자리 */
  sky: { x: number; z: number; w: number; d: number; color: THREE.Color };
  floor: THREE.Color;
  wall: THREE.Color;
  /** 두 번 넘게 튕긴 빛의 어림값 */
  rest: number;
  blocks: Block[];
  lamps: Lamp[];
}
export interface Sheet {
  /** 면의 왼쪽 아래 모서리와 두 방향 */
  o: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  w: number;
  h: number;
  /** 1m 에 몇 칸으로 구울지 */
  fine: number;
  lamps: Lamp[];
  /** 면에 걸린 액자: 가운데 x, y, 반너비, 반높이, 튀어나온 깊이 */
  rects?: [number, number, number, number, number][];
  /** 조명이 가구에 가려지는지까지 따질지(바닥) */
  shade?: boolean;
}
const NB = 10;
const NL = 32;
const NR = 40;

const COMMON = `precision highp float; varying vec2 vUv;
uniform vec3 O, U, V, N; uniform vec2 S;
uniform vec3 bMin[${NB}], bMax[${NB}]; uniform int nb;
uniform vec3 lp[${NL}], ld[${NL}], lc[${NL}]; uniform float lk[${NL}]; uniform int nl;
bool blocked(vec3 p, vec3 d, float far) {
  vec3 k = 1. / (abs(d) + 1e-6) * sign(d + 1e-9);
  for (int i = 0; i < nb; i++) {
    vec3 a = (bMin[i] - p) * k, b = (bMax[i] - p) * k;
    vec3 lo = min(a, b), hi = max(a, b);
    float t0 = max(max(lo.x, lo.y), lo.z), t1 = min(min(hi.x, hi.y), hi.z);
    if (t0 < t1 && t1 > .004 && t0 < far) return true;
  }
  return false;
}
vec3 lamp(int i, vec3 p, vec3 n) {
  vec3 d = lp[i] - p; float r2 = dot(d, d); d /= sqrt(r2);
  float a = acos(clamp(-dot(d, ld[i]), -1., 1.)) / lk[i];
  return lc[i] * (exp(-a * a * 1.1) + .09 * exp(-a * a * .17)) * max(dot(n, d), 0.) / r2;
}`;
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

/** 부드러운 빛: 천장에서 바로 온 것과 한 번 튕긴 것. 성기게 굽는다 */
const SOFT = `${COMMON}
uniform vec3 R; uniform vec4 sky; uniform vec3 skyC, cFloor, cWall; uniform float rest;
float vdc(uint b) { b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u); b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u); b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u); return float(b) * 2.3283064365386963e-10; }
vec3 skyOne(vec3 p, vec3 n, vec2 xi) {
  vec3 q = vec3(sky.x + (xi.x - .5) * sky.z, R.y, sky.y + (xi.y - .5) * sky.w);
  vec3 d = q - p; float r2 = max(dot(d, d), .02), r = sqrt(r2); d /= r;
  float g = max(dot(n, d), 0.) * max(d.y, 0.) / (r2 * 3.14159);
  if (g <= 0. || blocked(p, d, r)) return vec3(0.);
  return skyC * g * sky.z * sky.w;
}
void main() {
  vec3 p = O + U * (vUv.x * S.x) + V * (vUv.y * S.y) + N * .004;
  // 가구 밑의 칸은 바깥 모서리로 옮겨, 옆 칸에 검은 테가 번지지 않게 한다
  for (int i = 0; i < nb; i++) {
    vec3 c = (bMin[i] + bMax[i]) * .5, h = (bMax[i] - bMin[i]) * .5 + .012, q = p - c;
    if (all(lessThan(abs(q), h))) { vec3 g = h - abs(q); if (g.x < g.z) p.x = c.x + sign(q.x) * h.x; else p.z = c.z + sign(q.z) * h.z; }
  }
  vec3 e = vec3(0.);
  for (int i = 0; i < 80; i++) e += skyOne(p, N, vec2((float(i % 10) + .5) / 10., (float(i / 10) + .5) / 8.)) / 80.;
  vec3 b = vec3(0.);
  const int M = 176;
  for (int i = 0; i < M; i++) {
    vec2 xi = vec2((float(i) + .5) / float(M), vdc(uint(i)));
    float r = sqrt(xi.x), a = 6.28318 * xi.y;
    vec3 d = normalize(U * r * cos(a) + V * r * sin(a) + N * sqrt(1. - xi.x));
    vec3 k = 1. / (abs(d) + 1e-6) * sign(d + 1e-9);
    // 방의 안쪽 면에 닿는 곳
    vec3 far = (sign(d + 1e-9) * R * vec3(1., .5, 1.) + vec3(0., R.y * .5, 0.) - p) * k;
    float t = min(min(far.x, far.y), far.z);
    vec3 n = t == far.x ? vec3(-sign(d.x), 0., 0.) : t == far.y ? vec3(0., -sign(d.y), 0.) : vec3(0., 0., -sign(d.z));
    vec3 c = t == far.y && d.y < 0. ? cFloor : cWall;
    for (int j = 0; j < nb; j++) {
      vec3 s0 = (bMin[j] - p) * k, s1 = (bMax[j] - p) * k;
      vec3 lo = min(s0, s1), hi = max(s0, s1);
      float a0 = max(max(lo.x, lo.y), lo.z), a1 = min(min(hi.x, hi.y), hi.z);
      if (a0 < a1 && a0 > .002 && a0 < t) { t = a0; n = a0 == lo.x ? vec3(-sign(d.x), 0., 0.) : a0 == lo.y ? vec3(0., -sign(d.y), 0.) : vec3(0., 0., -sign(d.z)); c = cWall; }
    }
    vec3 q = p + d * t + n * .006;
    if (n.y < -.5 && abs(q.x - sky.x) < sky.z * .5 && abs(q.z - sky.y) < sky.w * .5) continue;
    // 빛나는 천장 바로 옆을 맞힌 표본 하나가 얼룩을 남기지 않게 막는다
    vec3 g = skyC * rest + min(skyOne(q, n, vec2(fract(float(i) * .618034 + .31), fract(float(i) * .754878 + .17))), skyC * .7);
    if (nl > 0) for (int j = 0; j < 4; j++) g += min(lamp((i * 5 + j * 7) % nl, q, n), vec3(.8)) * float(nl) / 4.;
    b += c * g;
  }
  gl_FragColor = vec4(e + b / float(M), 1.);
}`;

/** 또렷한 빛: 부드러운 빛에 조명과 액자의 그림자를 더한다 */
const HARD = `${COMMON}
uniform sampler2D soft; uniform vec2 softS; uniform vec4 rect[${NR}]; uniform float deep[${NR}]; uniform int nr; uniform float shade;
vec4 cubic(float v) { vec4 n = vec4(1., 2., 3., 4.) - v; vec4 s = n * n * n; float x = s.x, y = s.y - 4. * s.x, z = s.z - 4. * s.y + 6. * s.x; return vec4(x, y, z, 6. - x - y - z) / 6.; }
vec3 smoothSoft(vec2 uv) {
  vec2 c = uv * softS - .5, f = fract(c); c -= f;
  vec4 x = cubic(f.x), y = cubic(f.y); vec4 g = c.xxyy + vec2(-.5, 1.5).xyxy; vec4 s = vec4(x.xz + x.yw, y.xz + y.yw);
  vec4 o = (g + vec4(x.yw, y.yw) / s) / softS.xxyy;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(texture2D(soft, o.yw).rgb, texture2D(soft, o.xw).rgb, sx), mix(texture2D(soft, o.yz).rgb, texture2D(soft, o.xz).rgb, sx), sy);
}
float sd(vec2 p, vec4 r) { vec2 q = abs(p - r.xy) - r.zw; return length(max(q, 0.)) + min(max(q.x, q.y), 0.); }
void main() {
  vec2 m = vUv * S; vec3 p = O + U * m.x + V * m.y + N * .003;
  vec3 e = smoothSoft(vUv);
  // 액자가 덮은 자리는 사진이 받을 빛으로 쓰므로 그늘지게 하지 않는다
  int own = -1; float open = 1.;
  for (int i = 0; i < nr; i++) if (sd(m, rect[i]) < .0) own = i;
  if (own < 0) for (int i = 0; i < nr; i++) {
    float d = sd(m, rect[i]); if (d > .4) continue;
    vec2 q = m - rect[i].xy; float below = clamp((-q.y - rect[i].w) / .06, 0., 1.), above = clamp((q.y - rect[i].w) / .06, 0., 1.);
    float f = .5 * (1. - d / sqrt(d * d + deep[i] * deep[i]));
    open *= 1. - f * (1.05 + .75 * below - .5 * above);
  }
  e *= open;
  for (int i = 0; i < nl; i++) {
    vec3 g = lamp(i, p, N); if (max(g.r, g.g) < .0015) continue;
    if (shade > .5) { vec3 d = lp[i] - p; float r = length(d); if (blocked(p, d / r, r)) continue; }
    float lit = 1.;
    if (own < 0 && nr > 0) {
      vec3 l = lp[i] - O; vec2 lm = vec2(dot(l, U), dot(l, V)); float z = dot(l, N);
      for (int j = 0; j < nr; j++) {
        // 액자 앞면 높이에서 빛줄기가 지나는 자리
        vec2 q = m + (lm - m) * deep[j] / z;
        float pen = .0045 + .05 * deep[j] / (z - deep[j]) + .2 * deep[j] * deep[j];
        lit = min(lit, smoothstep(-pen, pen, sd(q, rect[j])));
        lit = min(lit, smoothstep(-pen, pen, sd(mix(m, q, .55), rect[j])));
      }
    }
    e += g * lit;
  }
  gl_FragColor = vec4(e, 1.);
}`;

export class Baker {
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private soft: THREE.ShaderMaterial;
  private hard: THREE.ShaderMaterial;
  constructor(private renderer: THREE.WebGLRenderer) {
    if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) throw new Error('이 기기는 빛을 구울 수 없습니다');
    const v3 = (n: number) => ({ value: Array.from({ length: n }, () => new THREE.Vector3()) });
    const base = () => ({
      O: { value: new THREE.Vector3() }, U: { value: new THREE.Vector3() }, V: { value: new THREE.Vector3() }, N: { value: new THREE.Vector3() }, S: { value: new THREE.Vector2() },
      bMin: v3(NB), bMax: v3(NB), nb: { value: 0 }, lp: v3(NL), ld: v3(NL), lc: v3(NL), lk: { value: new Array<number>(NL).fill(1) }, nl: { value: 0 },
    });
    const opt = { vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false };
    this.soft = new THREE.ShaderMaterial({ ...opt, fragmentShader: SOFT, uniforms: { ...base(), R: { value: new THREE.Vector3() }, sky: { value: new THREE.Vector4() }, skyC: { value: new THREE.Color() }, cFloor: { value: new THREE.Color() }, cWall: { value: new THREE.Color() }, rest: { value: 0 } } });
    this.hard = new THREE.ShaderMaterial({ ...opt, fragmentShader: HARD, uniforms: { ...base(), soft: { value: null }, softS: { value: new THREE.Vector2() }, rect: { value: Array.from({ length: NR }, () => new THREE.Vector4()) }, deep: { value: new Array<number>(NR).fill(0) }, nr: { value: 0 }, shade: { value: 0 } } });
  }
  private fill(m: THREE.ShaderMaterial, s: Space, f: Sheet, lamps: Lamp[]) {
    const u = m.uniforms;
    u.O!.value.copy(f.o);
    u.U!.value.copy(f.u);
    u.V!.value.copy(f.v);
    u.N!.value.crossVectors(f.u, f.v);
    u.S!.value.set(f.w, f.h);
    s.blocks.slice(0, NB).forEach((b, i) => (u.bMin!.value[i].copy(b.min), u.bMax!.value[i].copy(b.max)));
    u.nb!.value = Math.min(NB, s.blocks.length);
    lamps.slice(0, NL).forEach((l, i) => {
      u.lp!.value[i].copy(l.at);
      u.ld!.value[i].copy(l.to);
      u.lc!.value[i].set(l.color.r, l.color.g, l.color.b);
      u.lk!.value[i] = l.cone;
    });
    u.nl!.value = Math.min(NL, lamps.length);
  }
  private draw(m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget) {
    const before = this.renderer.getRenderTarget();
    this.quad.material = m;
    this.renderer.setRenderTarget(t);
    this.renderer.render(this.quad, this.cam);
    this.renderer.setRenderTarget(before);
  }
  bake(s: Space, f: Sheet): THREE.WebGLRenderTarget {
    const coarse = Math.min(12, f.fine);
    const size = (k: number) => [Math.max(4, Math.round(f.w * k)), Math.max(4, Math.round(f.h * k))] as const;
    const low = new THREE.WebGLRenderTarget(...size(coarse), { type: THREE.HalfFloatType, depthBuffer: false });
    this.fill(this.soft, s, f, s.lamps);
    const u = this.soft.uniforms;
    u.R!.value.set(s.width / 2, s.height, s.depth / 2);
    u.sky!.value.set(s.sky.x, s.sky.z, s.sky.w, s.sky.d);
    u.skyC!.value.copy(s.sky.color);
    u.cFloor!.value.copy(s.floor);
    u.cWall!.value.copy(s.wall);
    u.rest!.value = s.rest;
    this.draw(this.soft, low);
    const out = new THREE.WebGLRenderTarget(...size(f.fine), { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
    this.fill(this.hard, s, f, f.lamps);
    const v = this.hard.uniforms;
    v.soft!.value = low.texture;
    v.softS!.value.set(low.width, low.height);
    const rects = (f.rects ?? []).slice(0, NR);
    rects.forEach((r, i) => (v.rect!.value[i].set(r[0], r[1], r[2], r[3]), (v.deep!.value[i] = r[4])));
    v.nr!.value = rects.length;
    v.shade!.value = f.shade ? 1 : 0;
    this.draw(this.hard, out);
    low.dispose();
    return out;
  }
  dispose() {
    this.soft.dispose();
    this.hard.dispose();
    this.quad.geometry.dispose();
  }
}

/** 셰이더의 lamp() 와 같은 계산. 액자 테두리처럼 작은 것은 꼭짓점마다 이 값으로 밝힌다 */
export function litBy(lamps: Lamp[], p: THREE.Vector3, n: THREE.Vector3, out = new THREE.Color(0, 0, 0)): THREE.Color {
  const d = new THREE.Vector3();
  for (const l of lamps) {
    d.subVectors(l.at, p);
    const r2 = d.lengthSq();
    d.multiplyScalar(1 / Math.sqrt(r2));
    const f = Math.max(0, n.dot(d)) / r2;
    if (!f) continue;
    const a = Math.acos(Math.min(1, Math.max(-1, -d.dot(l.to)))) / l.cone;
    const k = f * (Math.exp(-a * a * 1.1) + 0.09 * Math.exp(-a * a * 0.17));
    out.r += l.color.r * k;
    out.g += l.color.g * k;
    out.b += l.color.b * k;
  }
  return out;
}
