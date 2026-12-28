// 사진 한 장. 멀리서는 액자 속 평면이고, 다가가면 같은 시점의 광선을 따라 깊이로 펼쳐진다.
import * as THREE from 'three';
import { smoothDepth, unpackMaps, type Maps } from '../data/maps';
import type { Memory } from '../data/types';
import { FAR, FRAME_DIST, NEAR, depthToDist } from './layout';
import { kindOf, type Kind } from './preset';
import { clamp, rng } from './spring';

const FRAME_H = 1.75;
const FRAME_Y = 0.75;

const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
`;

const VERT = /* glsl */ `
uniform sampler2D tDepth; uniform int uLayer; uniform float uOpen, uTan, uAspect, uBack, uRelief;
varying vec2 vUv; varying float vDist;
void main(){
  vUv = vec2(uv.x, 1. - uv.y);
  vec3 dd = texture2D(tDepth, vUv).rgb;
  float disp = uLayer == 0 ? dd.r : uLayer == 1 ? dd.g : dd.b;
  // 보는 자리의 광선을 따라 밀기 때문에 깊이를 줄여도 정면 모습은 그대로고 어긋남만 줄어든다
  disp = mix(.4, disp, uRelief);
  float d = ${FAR.toFixed(1)} * pow(${(NEAR / FAR).toFixed(5)}, disp);
  vec2 c = (uv - .5) * 2.;
  // 액자 자체는 작은 크기에서 시야를 채우는 크기로 커진다
  vec3 frame = vec3(c * vec2(uAspect, 1.) * mix(${FRAME_H}, uTan * ${FRAME_DIST.toFixed(1)}, uOpen), -${FRAME_DIST.toFixed(1)});
  frame.y += ${FRAME_Y} * (1. - uOpen);
  // 지금 걷는 사람의 눈에서 액자를 지나는 광선을 따라 깊이로 민다. 그래서 다가가는 동안 층이 어긋나 보이지 않는다
  vec3 eye = vec3(0., 0., uBack);
  vec4 mv = modelViewMatrix * vec4(eye + (frame - eye) * mix(1., d / ${FRAME_DIST.toFixed(1)}, uOpen), 1.);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D tColor, tDepth, tAlpha, tMask;
uniform int uLayer; uniform float uOpen, uFade, uTime, uMotion, uSeed;
varying vec2 vUv; varying float vDist;
${NOISE}
void main(){
  vec2 st = vUv;
  vec3 m = texture2D(tMask, st).rgb;            // 하늘, 물, 식물
  float t = uTime;
  vec2 off = vec2(0.);
  if (m.b > .02) {                              // 잎: 큰 바람결 + 잔떨림. 화면 높이의 약 0.3%
    float gust = .45 + .55 * vnoise(vec2(st.x * 2.5 - t * .35, t * .12 + uSeed));
    vec2 a = vec2(vnoise(st * 16. + vec2(t * .9, uSeed)), vnoise(st * 16. + vec2(7.3, t * .8))) - .5;
    vec2 b = vec2(vnoise(st * 46. + vec2(t * 2.1, 3.)), vnoise(st * 46. + vec2(1.7, t * 1.9))) - .5;
    off += (a * .0052 + b * .0018) * gust * m.b;
  }
  if (m.g > .02) {                              // 물: 가로로 긴 물결. 약 0.15%
    float w = vnoise(vec2(st.x * 14. + t * .25, st.y * 90. - t * 1.1)) - .5;
    float w2 = vnoise(vec2(st.x * 30. - t * .4, st.y * 160. + t * .9)) - .5;
    off += vec2(w * .0042 + w2 * .0016, w2 * .0012) * m.g;
  }
  off *= uMotion;
  vec3 m2 = texture2D(tMask, st + off).rgb;     // 영역 밖의 색을 끌어오지 않는다
  off *= smoothstep(.0, .5, max(m2.b, m2.g));
  vec3 col = texture2D(tColor, st + off).rgb;
  float light = texture2D(tDepth, st).a, halo = 0., near = light;
  for (int i = 0; i < 6; i++) { float a = float(i) * 1.047; float h = texture2D(tDepth, st + vec2(cos(a), sin(a)) * .022).a; halo += h; near = max(near, h); }
  if (uLayer == 0 && m.r > .02 && uMotion > 0.) { // 구름: 두 장을 번갈아 섞어 끝없이 흐르게
    float p = t / 26.; float a = fract(p), b = fract(p + .5);
    vec2 dir = vec2(.026, .002);
    vec2 ua = clamp(st - dir * (a - .5), .002, .998), ub = clamp(st - dir * (b - .5), .002, .998);
    vec3 sky = mix(texture2D(tColor, ua).rgb, texture2D(tColor, ub).rgb, abs(a - .5) * 2.);
    col = mix(col, sky, m.r * uMotion * (1. - smoothstep(0., .2, near))); // 해와 달은 흐르지 않는다
    col *= 1. + m.r * uMotion * .035 * sin(t * .21 + uSeed);
  }
  float lum = dot(col, vec3(.2126, .7152, .0722));
  if (m.g > .02) {                              // 윤슬
    float g = vnoise(vec2(st.x * 120. + t * .7, st.y * 260. - t * 1.6)) * vnoise(vec2(st.x * 70. - t * .5, st.y * 190. + t));
    col += m.g * uMotion * smoothstep(.42, .75, g) * (.12 + lum) * .55;
  }
  // 깜빡임은 초당 0.3회 안팎(광과민성 기준인 초당 3회보다 훨씬 느림)
  vec2 al = texture2D(tAlpha, st).rg;
  float own = uLayer == 0 ? (1. - al.r) * (1. - al.g) : uLayer == 1 ? al.r * (1. - al.g) : al.g; // 불빛은 그 불빛이 있는 층에만
  float pulse = .5 + .5 * sin(t * 1.7 + uSeed + vnoise(vec2(t * .6, uSeed)) * 3.);
  col += (light * .16 + halo / 6. * .12) * own * pulse * uMotion * mix(vec3(1., .82, .58), col, .4);

  float alpha = uLayer == 0 ? 1. : uLayer == 1 ? al.r : al.g;
  vec2 e = min(st, 1. - st);
  float f = max(.0008, uOpen * .11);
  alpha *= smoothstep(0., f, e.x) * smoothstep(0., f, e.y);
  if (uLayer > 0) alpha *= mix(1., smoothstep(.9, 3.4, vDist), uOpen);  // 스쳐 지나가는 것은 부드럽게 사라진다
  gl_FragColor = vec4(col, alpha * uFade);
  if (gl_FragColor.a < .004) discard;
  #include <colorspace_fragment>
}`;

const AIR_FRAG = /* glsl */ `
uniform sampler2D tAir; uniform float uAlpha, uTan, uAspect; varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float yaw = atan(d.x, -d.z), pit = asin(clamp(d.y, -1., 1.));
  vec2 half_ = vec2(atan(uTan * uAspect), atan(uTan));
  vec2 st = vec2(yaw, -pit) / half_ * .5 + .5;
  st = clamp(st, .04, .96);
  gl_FragColor = vec4(texture2D(tAir, st).rgb * .8, uAlpha);
  #include <colorspace_fragment>
}`;

const data = (px: Uint8Array, w: number, h: number) => {
  const t = new THREE.DataTexture(px as Uint8Array<ArrayBuffer>, w, h, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
};

export const formatDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
};

function captionTexture(m: Memory) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '68px "Nanum Pen Script", cursive';
  g.textBaseline = 'middle';
  g.fillStyle = '#f6efe2';
  g.fillText(`${formatDate(m.date)}   ${m.title}`, 8, 64, 1008);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Photo {
  readonly group = new THREE.Group();
  readonly air: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly tint: THREE.Color;
  readonly aspect: number;
  private layers: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private frame: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private caption: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private tan = 0.6;
  private textures: THREE.Texture[];
  open = 0;
  fade = 1;

  static async load(m: Memory, mobile: boolean): Promise<Photo> {
    const s = m.scene;
    const opt: ImageBitmapOptions = mobile ? { resizeWidth: Math.round(s.w * 0.6), resizeHeight: Math.round(s.h * 0.6), resizeQuality: 'high' } : {};
    const [maps, a, b, c, air] = await Promise.all([unpackMaps(s), ...s.colors.map((x) => createImageBitmap(x, opt)), createImageBitmap(m.photo, { resizeWidth: 24, resizeHeight: 24, resizeQuality: 'high' })]);
    return new Photo(m, smoothDepth(maps as Maps, s.dw, s.dh), [a, b, c] as ImageBitmap[], air as ImageBitmap, mobile);
  }

  private constructor(
    readonly memory: Memory,
    private maps: Maps,
    bitmaps: ImageBitmap[],
    airBmp: ImageBitmap,
    mobile: boolean,
  ) {
    const s = memory.scene;
    this.aspect = s.w / s.h;
    this.tint = new THREE.Color().setRGB(...s.tint, THREE.SRGBColorSpace);
    const colors = bitmaps.map((b) => {
      const t = new THREE.Texture(b);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      t.needsUpdate = true;
      return t;
    });
    const tDepth = data(maps.depth, s.dw, s.dh);
    const tAlpha = data(maps.alpha, s.dw, s.dh);
    const tMask = data(maps.masks, s.dw, s.dh);
    const long = mobile ? 128 : 224;
    const sx = Math.round(this.aspect >= 1 ? long : long * this.aspect);
    const sy = Math.round(this.aspect >= 1 ? long / this.aspect : long);
    const geo = new THREE.PlaneGeometry(1, 1, sx, sy);
    const seed = (memory.date % 977) / 100;
    colors.forEach((tColor, i) => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthWrite: false,
        uniforms: {
          tColor: { value: tColor }, tDepth: { value: tDepth }, tAlpha: { value: tAlpha }, tMask: { value: tMask },
          uLayer: { value: i }, uOpen: { value: 0 }, uBack: { value: 0 }, uRelief: { value: 1 }, uFade: { value: 1 }, uTan: { value: this.tan }, uAspect: { value: this.aspect },
          uTime: { value: 0 }, uMotion: { value: 1 }, uSeed: { value: seed },
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false; // 꼭짓점이 셰이더에서 움직여 원래 크기로는 판단할 수 없다
      mesh.renderOrder = 10 + i;
      this.layers.push(mesh);
      this.group.add(mesh);
    });

    const tAir = new THREE.Texture(airBmp);
    tAir.colorSpace = THREE.SRGBColorSpace;
    tAir.needsUpdate = true;
    this.air = new THREE.Mesh(
      new THREE.SphereGeometry(120, 32, 20),
      new THREE.ShaderMaterial({
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: AIR_FRAG,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        uniforms: { tAir: { value: tAir }, uAlpha: { value: 0 }, uTan: { value: this.tan }, uAspect: { value: this.aspect } },
      }),
    );
    this.air.renderOrder = 9;
    this.air.frustumCulled = false;

    const W = FRAME_H * this.aspect * 2;
    this.frame = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.14, FRAME_H * 2 + 0.14), new THREE.MeshBasicMaterial({ color: 0xf1e9da, transparent: true, fog: true }));
    this.frame.position.set(0, FRAME_Y, -FRAME_DIST - 0.03);
    this.frame.renderOrder = 8;
    const tCap = captionTexture(memory);
    const cw = clamp(W * 0.85, 2.6, 4);
    this.caption = new THREE.Mesh(new THREE.PlaneGeometry(cw, cw / 8), new THREE.MeshBasicMaterial({ map: tCap, transparent: true, depthWrite: false, fog: false }));
    this.caption.position.set(-W / 2 + cw / 2, FRAME_Y - FRAME_H - 0.12 - cw / 16, -FRAME_DIST);
    this.caption.renderOrder = 14;
    this.group.add(this.frame, this.caption);
    this.textures = [...colors, tDepth, tAlpha, tMask, tAir, tCap];
    this.makeDust(mobile);
  }

  private makeDust(mobile: boolean) {
    const kind = this.memory.scene.particle;
    if (kind === 'none') return;
    const n = Math.round({ snow: 900, petal: 260, leaf: 140, dust: 160 }[kind] * (mobile ? 0.45 : 1));
    const r = rng(this.memory.date | 0);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([(r() - 0.5) * 22, r() * 11, -r() * 36], i * 3);
    const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const [color, size, fall, sway, shape] = {
      snow: ['#ffffff', 0.055, 0.75, 0.25, 0],
      petal: ['#ffd0dc', 0.1, 0.42, 0.8, 1],
      leaf: ['#d98a3a', 0.14, 0.55, 1.1, 1],
      dust: ['#fff1d6', 0.028, -0.03, 0.5, 0],
    }[kind] as [string, number, number, number, number];
    this.dust = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color(color) }, uSize: { value: size }, uFall: { value: fall }, uSway: { value: sway }, uShape: { value: shape }, uPx: { value: 900 } },
        vertexShader: /* glsl */ `
          uniform float uTime, uSize, uFall, uSway, uPx; varying float vA, vR;
          void main(){
            vec3 p = position; float k = fract(sin(dot(position.xz, vec2(12.9, 78.2))) * 43758.5);
            p.y = mod(position.y - uTime * uFall * (.7 + .6 * k), 11.) - 4.;
            p.x += sin(uTime * (.4 + k * .5) + k * 40.) * uSway; p.z += cos(uTime * .37 + k * 23.) * uSway * .5;
            vec4 mv = modelViewMatrix * vec4(p, 1.);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = min(60., uSize * (.6 + .8 * k) * uPx / max(.2, -mv.z));
            vA = smoothstep(.3, 1.6, -mv.z) * smoothstep(38., 26., -mv.z) * smoothstep(-4., -3., p.y) * smoothstep(7., 5.5, p.y);
            vR = uTime * (.6 + k) + k * 30.;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor; uniform float uAlpha, uShape; varying float vA, vR;
          void main(){
            vec2 q = gl_PointCoord - .5; float c = cos(vR), s = sin(vR); q = mat2(c, -s, s, c) * q;
            if (uShape > .5) q.y *= 1.4 + 1.2 * abs(sin(vR * .8));
            float a = smoothstep(.5, uShape > .5 ? .38 : .05, length(q));
            gl_FragColor = vec4(uColor, a * vA * uAlpha);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 15;
    this.group.add(this.dust);
  }

  /** 화면 비율에 맞춰 사진이 시야를 얼마나 채울지 정한다. 세로 사진도 너무 작거나 크지 않게 */
  fit(viewAspect: number, fovDeg: number) {
    const v = Math.tan((fovDeg * Math.PI) / 360);
    const other = (v * viewAspect) / this.aspect;
    this.tan = Math.sqrt(Math.min(v, other) * Math.max(v, other)) * 1.04;
  }

  /** 사진의 종류를 짐작한다 */
  kind(labels?: { label: string; p: number }[]): Kind {
    return kindOf(this.maps, this.memory.scene.dw, this.memory.scene.dh, labels);
  }

  /** 사진이 차지하는 세로 시야를 직접 정한다(tan) */
  spread(tan: number) {
    this.tan = tan;
  }

  /** 사진 바깥의 빈 배경이 화면을 많이 차지하지 않는 시선 범위(라디안) */
  gazeLimit(loc: number, viewAspect: number, fovDeg: number): { yaw: number; pitch: number } {
    const v = (fovDeg * Math.PI) / 360;
    const h = Math.atan(Math.tan(v) * viewAspect);
    const grow = FAR / Math.max(8, FAR - loc);
    return { yaw: Math.max(0.1, Math.atan(this.tan * this.aspect * grow) - h * 0.7), pitch: Math.max(0.07, Math.atan(this.tan * grow) - v * 0.75) };
  }

  /** 볼 거리의 위치(사진 입구 기준) */
  poiPosition(i: number, out: THREE.Vector3): THREE.Vector3 {
    const p = this.memory.scene.pois[i]!;
    const s = this.memory.scene;
    const o = (Math.min(s.dh - 1, Math.floor(p.v * s.dh)) * s.dw + Math.min(s.dw - 1, Math.floor(p.u * s.dw))) * 4;
    const layer = this.maps.alpha[o + 1]! > 127 ? 2 : this.maps.alpha[o]! > 127 ? 1 : 0;
    const d = depthToDist(this.maps.depth[o + layer]! / 255);
    return out.set((p.u - 0.5) * 2 * this.tan * this.aspect, (0.5 - p.v) * 2 * this.tan, -1).multiplyScalar(d);
  }

  update(o: { open: number; back: number; fade: number; time: number; motion: number; camera: THREE.PerspectiveCamera; px: number; relief?: number }) {
    this.open = o.open;
    this.fade = o.fade;
    this.group.visible = o.fade > 0.003;
    for (const l of this.layers) {
      const u = l.material.uniforms;
      u.uOpen!.value = o.open;
      u.uBack!.value = o.back;
      u.uRelief!.value = o.relief ?? 1;
      u.uFade!.value = o.fade;
      u.uTime!.value = o.time;
      u.uMotion!.value = o.motion;
      u.uTan!.value = this.tan;
      l.material.depthTest = o.open < 0.02; // 펼쳐진 뒤에는 뒤쪽 숲이 하늘 앞으로 튀어나오지 않게
    }
    const fr = clamp(1 - o.open * 3, 0, 1) * o.fade;
    this.frame.material.opacity = fr;
    this.caption.material.opacity = fr;
    this.frame.visible = this.caption.visible = fr > 0.01;
    this.air.visible = o.open > 0.01 && o.fade > 0.003;
    this.air.position.copy(o.camera.position);
    const a = this.air.material.uniforms;
    a.uAlpha!.value = clamp(o.open * 1.3, 0, 1) * o.fade;
    a.uTan!.value = this.tan;
    if (this.dust) {
      const u = this.dust.material.uniforms;
      u.uTime!.value = o.time * (0.25 + 0.75 * o.motion);
      u.uAlpha!.value = o.open * o.fade * 0.85;
      u.uPx!.value = o.px;
      this.dust.visible = o.open > 0.02;
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.air.removeFromParent();
    for (const m of [...this.layers, this.frame, this.caption, this.air, this.dust]) {
      m?.geometry.dispose();
      m?.material.dispose();
    }
    for (const t of this.textures) {
      (t.image as { close?: () => void }).close?.();
      t.dispose();
    }
  }
}
