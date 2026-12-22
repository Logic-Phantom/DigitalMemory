// 끝없는 밤 숲. 나무 수를 고정해 두고 지나온 나무를 앞쪽으로 옮겨 심어서 사진이 몇 장이든 비용이 같다.
import * as THREE from 'three';
import { CYCLE, FIRST, entry, isForest, pathX } from './layout';
import { rng } from './spring';

const SPAN = 125;
const BEHIND = 12;

function treeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    [0.5, 0.62, 0.36], [0.4, 0.52, 0.6], [0.27, 0.42, 0.82],
  ].map(([r, h, y]) => new THREE.ConeGeometry(r!, h!, 7, 1, true).translate(0, y!, 0));
  parts.push(new THREE.CylinderGeometry(0.035, 0.055, 0.3, 5, 1, true).translate(0, 0.05, 0));
  const geos = parts.map((p) => p.toNonIndexed());
  const pos = new Float32Array(geos.reduce((n, g) => n + g.attributes.position!.array.length, 0));
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position!.array, o);
    o += g.attributes.position!.array.length;
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
}

export class Forest {
  readonly group = new THREE.Group();
  /** 힐끗 볼 만한 불빛들의 위치 */
  readonly curios: THREE.Vector3[] = [];
  readonly mover = new THREE.Vector3();
  moverActive = false;
  private trees: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private lamps: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private flies: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private stars: THREE.Points;
  private ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private slot: Int32Array;
  private lampSlot: Int32Array;
  private n = 0;
  private gap: number;
  private nextMove = 7;
  private moveT = 0;
  private side = 1;

  constructor(
    private fog: THREE.Color,
    mobile: boolean,
  ) {
    const N = mobile ? 170 : 330;
    this.gap = SPAN / N;
    this.slot = new Int32Array(N).fill(-1e6);
    this.trees = new THREE.InstancedMesh(
      treeGeometry(),
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uFog: { value: this.fog }, uTime: { value: 0 }, uDensity: { value: 0.03 } },
        vertexShader: /* glsl */ `
          uniform float uTime; varying float vD, vH; varying vec3 vP;
          void main(){
            vec4 w = instanceMatrix * vec4(position, 1.);
            float ph = instanceMatrix[3][0] * .7 + instanceMatrix[3][2] * .3;
            w.x += (sin(uTime * .9 + ph) + .4 * sin(uTime * 2.3 + ph * 2.)) * .05 * position.y * position.y * 2.;
            vec4 mv = modelViewMatrix * w; vD = length(mv.xyz); vH = position.y; vP = w.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uFog; uniform float uDensity; varying float vD, vH; varying vec3 vP;
          void main(){
            vec3 c = mix(vec3(.004, .007, .010), vec3(.012, .026, .030), vH);
            // 달빛: 면의 방향에 따라 푸른 기를 조금 얹는다
            vec3 nn = normalize(cross(dFdx(vP), dFdy(vP)));
            float needle = .75 + .25 * sin(vP.y * 34. + sin(vP.x * 9. + vP.z * 7.) * 2.);
            c += vec3(.010, .022, .034) * max(0., dot(nn, normalize(vec3(-.5, .6, .5)))) * needle * (.4 + vH);
            c += vec3(.030, .014, .005) * exp(-vP.y * 1.1) * needle;
            float f = 1. - exp(-uDensity * uDensity * vD * vD * 1.6);
            gl_FragColor = vec4(mix(c, uFog, f), 1.);
            #include <colorspace_fragment>
          }`,
      }),
      N,
    );
    this.trees.frustumCulled = false;

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 260),
      new THREE.ShaderMaterial({
        uniforms: { uFog: { value: this.fog }, uPath: { value: new THREE.DataTexture(new Float32Array(128 * 4), 128, 1, THREE.RGBAFormat, THREE.FloatType) }, uS: { value: 0 } },
        vertexShader: 'varying vec3 vW, vP; void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; vec4 mv = viewMatrix * w; vP = mv.xyz; gl_Position = projectionMatrix * mv; }',
        fragmentShader: /* glsl */ `
          uniform vec3 uFog; uniform sampler2D uPath; uniform float uS; varying vec3 vW, vP;
          float h(vec2 p){ return fract(sin(dot(p, vec2(12.99, 78.23))) * 43758.5); }
          float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
          void main(){
            float vD = length(vP);
            float s = -vW.z - uS;                       // 카메라 앞쪽 거리
            float x = texelFetch(uPath, ivec2(clamp(int(s + 12.), 0, 126), 0), 0).r;
            float x2 = texelFetch(uPath, ivec2(clamp(int(s + 12.) + 1, 0, 127), 0), 0).r;
            float d = abs(vW.x - mix(x, x2, fract(s + 12.)));
            vec2 g = vec2(vW.x, mod(vW.z, 512.));
            float tex = n(g * 3.) * .6 + n(g * 11.) * .4;
            float path = smoothstep(1.35 + tex * .5, .5, d);
            vec3 c = mix(vec3(.006, .011, .012) * (.5 + tex), vec3(.060, .050, .042) * (.55 + tex * .7), path);
            c += vec3(.22, .10, .035) * path * exp(-d * d * 1.4) * .32;
            float f = 1. - exp(-.0014 * vD * vD);
            gl_FragColor = vec4(mix(c, uFog, f), 1.);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.frustumCulled = false;

    const glow = (count: number, attrs: number) => {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const r = rng(attrs);
      g.setAttribute('seed', new THREE.BufferAttribute(Float32Array.from({ length: count }, () => r()), 1));
      return g;
    };
    const glowMat = (color: string, size: number, drift: number) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uPx: { value: 900 }, uColor: { value: new THREE.Color(color) }, uSize: { value: size }, uDrift: { value: drift }, uDim: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute float seed; uniform float uTime, uPx, uSize, uDrift; varying float vA;
          void main(){
            vec3 p = position;
            p += vec3(sin(uTime * .5 + seed * 40.), sin(uTime * .8 + seed * 70.) * .5, cos(uTime * .4 + seed * 55.)) * uDrift;
            vec4 mv = modelViewMatrix * vec4(p, 1.);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = min(220., uSize * uPx / max(.3, -mv.z));
            vA = (.55 + .45 * sin(uTime * (1. + seed) + seed * 60.)) * exp(-.022 * -mv.z) * smoothstep(.3, 1.5, -mv.z);
          }`,
        fragmentShader: 'uniform vec3 uColor; uniform float uDim; varying float vA; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = exp(-r * r * 7.) * .55 + exp(-r * r * 60.); gl_FragColor = vec4(uColor * (a * vA * uDim) * step(r, 1.), 1.); }',
      });
    const F = mobile ? 70 : 150;
    this.flies = new THREE.Points(glow(F + 1, 5), glowMat('#ffc27a', 0.22, 0.7));
    this.lamps = new THREE.Points(glow(14, 9), glowMat('#ff9a52', 0.95, 0.02));
    this.flies.frustumCulled = this.lamps.frustumCulled = false;
    this.lampSlot = new Int32Array(14).fill(-1e6);
    for (let i = 0; i < 14; i++) this.curios.push(new THREE.Vector3(0, -99, 0));

    const r = rng(77);
    const sp = new Float32Array(1100 * 3);
    for (let i = 0; i < 1100; i++) {
      const a = r() * 6.283;
      const y = 0.06 + r() * 0.94;
      const q = Math.sqrt(1 - y * y);
      sp.set([Math.cos(a) * q * 180, y * 180, Math.sin(a) * q * 180], i * 3);
    }
    this.stars = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sp, 3)),
      new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.7, depthWrite: false, fog: false }),
    );
    this.stars.frustumCulled = false;
    this.group.add(this.stars, this.ground, this.trees, this.lamps, this.flies);
  }

  /** 기억 수가 바뀌면 숲을 다시 심는다 */
  replant(n: number) {
    this.n = n;
    this.slot.fill(-1e6);
    this.lampSlot.fill(-1e6);
  }

  private plant(s: number) {
    const N = this.slot.length;
    const first = Math.floor((s - BEHIND) / this.gap);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let dirty = false;
    for (let g = first; g < first + N; g++) {
      const i = ((g % N) + N) % N;
      if (this.slot[i] === g) continue;
      this.slot[i] = g;
      dirty = true;
      const r = rng(g * 7919 + 13);
      const at = g * this.gap + r() * this.gap;
      const side = r() < 0.5 ? -1 : 1;
      const depth = Math.pow(r(), 1.5);
      const h = 4.5 + r() * 6 + depth * 3;
      const wide = h * (0.36 + r() * 0.14);
      const ahead = entry(Math.max(0, Math.floor((at - FIRST) / CYCLE) + 1)) - at; // 사진 앞은 넓게 비켜 준다
      const off = wide * 0.5 + 1.5 + (ahead < 34 ? 1.6 : 0) + depth * 18;
      const ok = isForest(at, this.n) ? 1 : 0;
      m.compose(new THREE.Vector3(pathX(at, this.n) + side * off, 0, -at), q.setFromAxisAngle(up, r() * 6), new THREE.Vector3(ok * wide, ok * h, ok * wide));
      this.trees.setMatrixAt(i, m);
    }
    if (dirty) this.trees.instanceMatrix.needsUpdate = true;

    const L = this.lampSlot.length;
    const f2 = Math.floor((s - 4) / 9);
    const lp = this.lamps.geometry.attributes.position as THREE.BufferAttribute;
    for (let g = f2; g < f2 + L; g++) {
      const i = ((g % L) + L) % L;
      if (this.lampSlot[i] === g) continue;
      this.lampSlot[i] = g;
      const r = rng(g * 104729 + 7);
      const at = g * 9 + r() * 6;
      const c = this.curios[i]!;
      if (isForest(at, this.n)) c.set(pathX(at, this.n) + (r() < 0.5 ? -1 : 1) * (2 + r() * 3.4), 0.35 + r() * 2.4, -at);
      else c.set(0, -99, -at);
      lp.setXYZ(i, c.x, c.y, c.z);
      lp.needsUpdate = true;
    }
  }

  update(s: number, dt: number, time: number, px: number, dim: number, cam: THREE.Vector3, motion: number) {
    this.group.visible = dim > 0.004;
    this.plant(s);
    this.stars.position.set(cam.x, 0, -s);
    (this.stars as THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>).material.opacity = 0.7 * dim;
    this.ground.position.set(cam.x, 0, -s - 80);
    const gu = this.ground.material.uniforms;
    gu.uS!.value = s;
    const tex = gu.uPath!.value as THREE.DataTexture;
    const arr = tex.image.data as Float32Array;
    for (let i = 0; i < 128; i++) arr[i * 4] = pathX(s + i - 12, this.n);
    tex.needsUpdate = true;
    this.trees.material.uniforms.uTime!.value = time * motion;

    // 반딧불: 카메라 주변 상자 안에서 되돌아오게 감싼다
    const p = this.flies.geometry.attributes.position as THREE.BufferAttribute;
    const seed = this.flies.geometry.attributes.seed as THREE.BufferAttribute;
    const F = p.count - 1;
    for (let i = 0; i < F; i++) {
      const base = (i / F) * 60 + seed.getX(i) * 3;
      const at = s - 3 + ((((base - s) % 60) + 60) % 60);
      const k = (seed.getX(i) * 997) % 1;
      p.setXYZ(i, isForest(at, this.n) ? pathX(at, this.n) + (k - 0.5) * 13 : 0, isForest(at, this.n) ? 0.4 + ((k * 31) % 1) * 2.8 : -50, -at);
    }
    // 가끔 한 마리가 시야를 가로지른다(주변 시야 반응용)
    this.nextMove -= dt;
    if (this.nextMove < 0 && !this.moverActive) {
      this.moverActive = true;
      this.moveT = 0;
      this.side = Math.random() < 0.5 ? -1 : 1;
    }
    if (this.moverActive) {
      this.moveT += dt / 2.6;
      const u = this.moveT;
      this.mover.set(cam.x + this.side * (5.5 - u * 9), 1.5 + Math.sin(u * 7) * 0.35 + u * 0.7, -s - 6.5 - u * 2.5);
      if (u >= 1) {
        this.moverActive = false;
        this.nextMove = 9 + Math.random() * 9;
        this.mover.y = -50;
      }
    }
    p.setXYZ(F, this.mover.x, this.moverActive ? this.mover.y : -50, this.mover.z);
    p.needsUpdate = true;
    for (const g of [this.flies, this.lamps]) {
      g.material.uniforms.uTime!.value = time;
      g.material.uniforms.uPx!.value = px;
      g.material.uniforms.uDim!.value = dim;
    }
  }
}
