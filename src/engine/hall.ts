// 전시실 하나를 짓는다. 벽과 천장, 마루, 조명, 세운 벽, 의자, 액자. 빛은 bake.ts 가 구운 것을 입힌다.
import * as THREE from 'three';
import { litBy, type Baker, type Lamp, type Sheet, type Space } from './bake';
import { CEILING, DOOR, RIMS, type Face, type Plan, type Spot } from './hang';
import { CASE, around, bench, merge, moulding, plane, rimCut, shade, sheet } from './joinery';
import { floorMaterial, skyMaterial, wallMaterial, type Matter } from './matter';
import { clamp, rng } from './spring';
import { Bin, NO_MIRROR } from './stage';

export interface Piece {
  id: string;
  ratio: number;
  /** 원본의 긴 변(픽셀) */
  px?: number;
  fav?: boolean;
  /** 가까이 볼 때 full=true 로 큰 사진을 달라고 한다 */
  load: (full: boolean) => Promise<Blob>;
}
export interface Frame {
  piece: Piece;
  spot: Spot;
  /** 방 안의 좌표 */
  at: THREE.Vector3;
  /** 벽에서 방 안쪽을 향하는 방향 */
  out: THREE.Vector3;
  print: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  state: 'none' | 'small' | 'full';
  /** 마지막으로 크게 본 때 */
  used: number;
}
type Rect = [number, number, number, number, number];

const WALL = '#eeece7';
const TRACK = { y: 3.74, out: 1.36 };
const SKIRT = 0.09;
const DEEP = { canvas: 0.04, block: 0.03 };

/** 사진이 받는 빛. 조명을 받은 만큼 밝되 사진의 색은 바꾸지 않는다 */
const PRINT_V = 'attribute float k; uniform vec4 spot; varying vec2 vUv, vL; varying float vK; void main() { vUv = uv; vK = k; vL = spot.xy + uv * spot.zw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const PRINT_F = `uniform sampler2D map, lm, weave; uniform float on, pure, lip, cloth; uniform vec2 size; varying vec2 vUv, vL; varying float vK;
void main() {
  vec3 c = mix(vec3(.62, .61, .59), texture2D(map, vUv).rgb, on);
  vec3 e = texture2D(lm, vL).rgb / 1.0;
  e = min(mix(vec3(dot(e, vec3(.333))), e, .7), vec3(1.14));
  vec2 m = vUv * size, r = (1. - vUv) * size;
  if (lip > 0.) e *= mix(.5, 1., smoothstep(0., lip * 1.25, r.y)) * mix(.84, 1., smoothstep(0., lip * .8, min(m.x, r.x)));
  if (cloth > 0.) e *= mix(1., texture2D(weave, m / .024).r * 1.12, .3);
  gl_FragColor = vec4(c * mix(e * vK, vec3(1.), pure), 1.);
}`;
const MAT_V = 'attribute vec2 loc, open, inn; varying vec2 vUv, vLoc, vOpen, vInn; void main() { vUv = uv; vLoc = loc; vOpen = open; vInn = inn; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const MAT_F = `uniform sampler2D lm; varying vec2 vUv, vLoc, vOpen, vInn;
void main() {
  vec3 e = texture2D(lm, vUv).rgb;
  vec2 d = vOpen - abs(vLoc);
  e *= mix(.5, 1., smoothstep(0., .017, vOpen.y - vLoc.y)) * mix(.86, 1., smoothstep(0., .012, min(d.x, vOpen.y + vLoc.y)));
  // 사진을 두른 종이의 비스듬히 잘린 단면
  vec2 g = abs(vLoc) - vInn; float b = max(g.x, g.y);
  float side = g.x > g.y ? .93 : (vLoc.y > 0. ? .66 : 1.1);
  float k = mix(side, 1., smoothstep(.0026, .0026 + fwidth(b), b));
  gl_FragColor = vec4(vec3(.885, .875, .85) * e * k, 1.);
}`;
/** 유리에 어른거리는 방의 모습 */
const GLASS_V = 'attribute vec3 face; varying vec3 vP, vN; varying vec3 vW; void main() { vP = position; vN = face; vW = (modelMatrix * vec4(position, 1.)).xyz - position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const GLASS_F = `uniform samplerCube cube; uniform vec3 room, eye; uniform float k; varying vec3 vP, vN, vW;
void main() {
  vec3 v = normalize(vP + vW - cameraPosition), d = reflect(v, vN);
  // 방의 벽까지 뻗어 본 자리의 빛을 가져와, 걸을 때 비친 모습이 함께 움직이게 한다
  vec3 lo = vec3(-room.x, 0., -room.z), hi = vec3(room.x, room.y, room.z);
  vec3 t3 = max((lo - vP) / d, (hi - vP) / d); float t = min(min(t3.x, t3.y), t3.z);
  vec3 q = vP + d * t - eye;
  float f = .035 + .965 * pow(1. - clamp(-dot(v, vN), 0., 1.), 5.);
  gl_FragColor = vec4(min(textureLod(cube, q, 1.2).rgb, vec3(4.)) * f * k, 1.);
}`;

export class Hall {
  readonly group = new THREE.Group();
  readonly frames: Frame[] = [];
  private bin = new Bin();
  private std: THREE.MeshStandardMaterial[] = [];
  private glass: THREE.ShaderMaterial | null = null;
  readonly eye: THREE.Vector3;

  constructor(baker: Baker, m: Matter, readonly plan: Plan, pieces: Piece[], dense: number) {
    const { own } = this.bin;
    const { width: W, depth: D } = plan;
    const H = CEILING;
    this.eye = new THREE.Vector3(W * 0.2, 1.75, D * 0.24);
    const faces = plan.faces.map((f, i) => ({ f, i, spots: plan.spots.filter((s) => s.face === i) }));
    const lamps = faces.map(({ f, spots }) => aim(f, spots));
    const all = lamps.flat();
    const sky = { x: 0, z: 0, w: Math.max(3.4, W - 3.3), d: Math.max(3.4, D - 3.3) };
    // 작은 방은 천장에서 빛나는 면의 몫이 작다. 방의 크기가 달라도 밝기가 비슷하게 맞춘다
    const even = clamp((0.47 * W * D) / (sky.w * sky.d), 1, 1.9) ** 0.85;
    const day = new THREE.Color(1, 1.005, 1.02);
    const space: Space = {
      width: W, depth: D, height: H, sky: { ...sky, color: day.clone().multiplyScalar(2.05 * even) }, floor: new THREE.Color(0.5, 0.385, 0.265), wall: new THREE.Color(0.84, 0.83, 0.81), rest: 0.085,
      blocks: plan.boxes.map((b) => ({ min: new THREE.Vector3(b.x - b.w / 2, 0, b.z - b.d / 2), max: new THREE.Vector3(b.x + b.w / 2, b.h, b.z + b.d / 2) })), lamps: all,
    };
    const up = new THREE.Vector3(0, 1, 0);
    const bake = (s: Sheet) => own(baker.bake(space, s)).texture;

    // ---------- 벽 ----------
    const boards = new Map<number, THREE.Texture>();
    faces.forEach(({ f, i, spots }) => {
      const L = f.length;
      const [c, n] = [Math.cos(f.turn), Math.sin(f.turn)];
      const u = new THREE.Vector3(c, 0, -n);
      const s: Sheet = { o: new THREE.Vector3(f.x - (c * L) / 2, 0, f.z + (n * L) / 2), u, v: up, w: L, h: f.height, fine: dense, lamps: lamps[i]! };
      const rects: Rect[] = [];
      const hole = f.hole && { x: f.hole.u + L / 2, w: f.hole.w, h: DOOR.height };
      const gap = hole ? hole.w / 2 + CASE.face : 0;
      const runs: [number, number][] = hole ? [[0, hole.x - gap], [hole.x + gap, L]] : [[0, L]];
      for (const [a, b] of runs) rects.push([(a + b) / 2, SKIRT / 2, (b - a) / 2, SKIRT / 2, 0.014]);
      if (hole) for (const e of [-1, 1]) rects.push([hole.x + e * (hole.w / 2 + CASE.face / 2), DOOR.height / 2, CASE.face / 2, DOOR.height / 2, CASE.deep]);
      if (hole) rects.push([hole.x, DOOR.height + CASE.face / 2, gap, CASE.face / 2, CASE.deep]);
      for (const p of spots) rects.push([p.u + L / 2, p.y, p.w / 2 + p.edge, p.h / 2 + p.edge, p.lean ? 0.085 : deepOf(p)]);
      s.rects = rects;
      const lm = bake(s);
      boards.set(i, lm);
      this.group.add(new THREE.Mesh(own(sheet(s, around(L, f.height, hole))), own(wallMaterial(lm, m, WALL))));
      this.group.add(new THREE.Mesh(own(sheet(s, runs.map(([a, b]) => [a, 0, b, SKIRT]), 0.014)), own(wallMaterial(lm, m, '#efece6', 0))));
    });
    // 세운 벽의 양 끝과 윗면
    for (const b of plan.boxes) {
      if (b.kind !== 'wall') continue;
      const flat = b.w > b.d;
      for (const e of [-1, 1]) {
        const w = flat ? b.d : b.w;
        const s: Sheet = flat
          ? { o: new THREE.Vector3(b.x + (e * b.w) / 2, 0, b.z + (e * w) / 2), u: new THREE.Vector3(0, 0, -e), v: up, w, h: b.h, fine: 24, lamps: [] }
          : { o: new THREE.Vector3(b.x - (e * w) / 2, 0, b.z + (e * b.d) / 2), u: new THREE.Vector3(e, 0, 0), v: up, w, h: b.h, fine: 24, lamps: [] };
        this.group.add(new THREE.Mesh(own(sheet(s, [[0, 0, w, b.h]])), own(wallMaterial(bake(s), m, WALL))));
      }
    }

    // ---------- 바닥과 천장 ----------
    const ground: Sheet = { o: new THREE.Vector3(-W / 2, 0, D / 2), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1), w: W, h: D, fine: 26, lamps: all, shade: true };
    const floor = new THREE.Mesh(own(sheet(ground, [[0, 0, W, D]])), own(floorMaterial(bake(ground), m, 'oak')));
    floor.layers.set(NO_MIRROR);
    this.group.add(floor);
    const roof: Sheet = { o: new THREE.Vector3(-W / 2, H, -D / 2), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1), w: W, h: D, fine: 12, lamps: [] };
    const [a, b, c, d] = [(W - sky.w) / 2, (D - sky.d) / 2, (W + sky.w) / 2, (D + sky.d) / 2];
    this.group.add(new THREE.Mesh(own(sheet(roof, [[0, 0, W, b], [0, d, W, D], [0, b, a, d], [c, b, W, d]])), own(wallMaterial(bake(roof), m, '#e8e5df', 0.5))));
    this.roofLight(sky, day);

    // ---------- 조명 기구 ----------
    this.tracks(faces.map((x) => x.f), lamps);

    // ---------- 의자 ----------
    for (const x of plan.boxes) {
      if (x.kind !== 'bench') continue;
      const s = bench(x.w, x.d, x.h, this.bin);
      s.group.position.set(x.x, 0, x.z);
      this.group.add(s.group);
      this.std.push(...s.mats);
    }

    // ---------- 액자 ----------
    this.hang(faces.map((x) => x.f), lamps, boards, pieces, m);
  }

  /** 천장 가운데를 파고 넣은 빛나는 천과 그것을 나누는 가는 살 */
  private roofLight(sky: { w: number; d: number }, day: THREE.Color) {
    const { own } = this.bin;
    const [H, rise] = [CEILING, 0.3];
    const cells = new THREE.Vector2(Math.max(2, Math.round(sky.w / 1.25)), Math.max(2, Math.round(sky.d / 2.1)));
    const lit = plane(sky.w, sky.d);
    lit.rotateX(Math.PI / 2);
    lit.translate(0, H + rise, 0);
    this.group.add(new THREE.Mesh(own(lit), own(skyMaterial(day.clone().multiplyScalar(1.22), cells))));
    const sides: THREE.BufferGeometry[] = [];
    for (const [w, x, z, t] of [[sky.w, 0, -sky.d / 2, 0], [sky.w, 0, sky.d / 2, Math.PI], [sky.d, -sky.w / 2, 0, Math.PI / 2], [sky.d, sky.w / 2, 0, -Math.PI / 2]] as const) {
      const g = new THREE.PlaneGeometry(w, rise, 1, 4);
      g.rotateY(t);
      g.translate(x, H + rise / 2, z);
      sides.push(g);
    }
    const bar = (w: number, d: number, x: number, z: number) => {
      const g = new THREE.BoxGeometry(w, 0.07, d);
      g.translate(x, H + rise - 0.035, z);
      sides.push(g);
    };
    for (let i = 1; i < cells.x; i++) bar(0.032, sky.d, (i / cells.x - 0.5) * sky.w, 0);
    for (let i = 1; i < cells.y; i++) bar(sky.w, 0.032, 0, (i / cells.y - 0.5) * sky.d);
    this.group.add(new THREE.Mesh(own(shade(merge(sides), (_, y) => 0.7 + 0.22 * clamp((y - H) / rise, 0, 1))), own(new THREE.MeshBasicMaterial({ vertexColors: true, color: '#fbfaf7' }))));
  }

  private tracks(faces: Face[], lamps: Lamp[][]) {
    const { own } = this.bin;
    const black: THREE.BufferGeometry[] = [];
    const eyes: THREE.BufferGeometry[] = [];
    const at = new THREE.Object3D();
    const put = (g: THREE.BufferGeometry, f: Face, u: number, y: number, out: number, list = black) => {
      at.rotation.set(0, f.turn, 0);
      at.position.copy(spotAt(f, u, y, out));
      at.updateMatrix();
      list.push(g.applyMatrix4(at.matrix));
    };
    faces.forEach((f, i) => {
      const l = lamps[i]!;
      if (!l.length) return;
      const us = l.map((x) => (x.at.x - f.x) * Math.cos(f.turn) - (x.at.z - f.z) * Math.sin(f.turn));
      const [from, to] = [Math.max(-f.length / 2 + 0.15, Math.min(...us) - 0.45), Math.min(f.length / 2 - 0.15, Math.max(...us) + 0.45)];
      put(new THREE.BoxGeometry(to - from, 0.034, 0.036), f, (from + to) / 2, TRACK.y + 0.13, TRACK.out);
      const inner = i > 3;
      const top = CEILING + (inner ? 0.3 : 0);
      for (const e of [from + 0.12, to - 0.12]) put(new THREE.CylinderGeometry(0.005, 0.005, top - TRACK.y - 0.13, 8), f, e, (top + TRACK.y + 0.13) / 2, TRACK.out);
      l.forEach((x, k) => {
        put(new THREE.CylinderGeometry(0.009, 0.009, 0.1, 10), f, us[k]!, TRACK.y + 0.07, TRACK.out);
        at.position.copy(x.at).addScaledVector(x.to, -0.07);
        at.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), x.to);
        at.updateMatrix();
        const can = new THREE.CylinderGeometry(0.038, 0.043, 0.16, 28, 1, true);
        const cap = new THREE.CylinderGeometry(0.02, 0.038, 0.018, 28);
        cap.translate(0, 0.089, 0);
        black.push(can.applyMatrix4(at.matrix), cap.applyMatrix4(at.matrix));
        const g = new THREE.CircleGeometry(0.036, 24);
        g.rotateX(Math.PI / 2);
        g.translate(0, -0.052, 0);
        eyes.push(g.applyMatrix4(at.matrix));
      });
    });
    if (!black.length) return;
    const mat = own(new THREE.MeshStandardMaterial({ color: '#1c1c1d', roughness: 0.46, metalness: 0.3, side: THREE.DoubleSide }));
    this.std.push(mat);
    this.group.add(new THREE.Mesh(own(merge(black)), mat), new THREE.Mesh(own(merge(eyes)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 7, 5.6) }))));
  }

  private hang(faces: Face[], lamps: Lamp[][], boards: Map<number, THREE.Texture>, pieces: Piece[], m: Matter) {
    const { own } = this.bin;
    const wood = (color: THREE.Color, roughness: number) => new THREE.MeshStandardMaterial({ map: m.oak, color, roughness, vertexColors: true });
    const plain = (color: string, roughness: number, metalness: number) => new THREE.MeshStandardMaterial({ color, roughness, metalness, vertexColors: true });
    const rimMat = { black: plain('#141415', 0.4, 0.25), walnut: wood(new THREE.Color(0.42, 0.33, 0.27), 0.46), oak: wood(new THREE.Color(1.08, 1.02, 0.94), 0.55), white: plain('#e2dfd8', 0.44, 0), gold: plain('#a67f3c', 0.34, 0.92), ebony: wood(new THREE.Color(0.075, 0.066, 0.06), 0.32), pewter: plain('#8d8a84', 0.32, 0.95) };
    Object.values(rimMat).forEach((x) => this.std.push(own(x)));
    const edgeMat = own(plain('#dcdad4', 0.5, 0));
    this.std.push(edgeMat);
    const rims = RIMS.map((): THREE.BufferGeometry[] => []);
    const mats = new Map<number, THREE.BufferGeometry[]>();
    const panes: THREE.BufferGeometry[] = [];
    const edges: THREE.BufferGeometry[] = [];
    const r = rng(pieces.length * 7 + 3);
    this.plan.spots.forEach((s, i) => {
      const f = faces[s.face]!;
      const full = { w: s.w + s.edge * 2, h: s.h + s.edge * 2 };
      const o = new THREE.Object3D();
      o.position.copy(spotAt(f, s.u, s.y, s.lean ? (full.h / 2) * Math.sin(s.lean) + 0.004 : 0));
      o.rotation.set(-s.lean, f.turn, 0, 'YXZ');
      o.updateMatrix();
      const M = o.matrix;
      const out = new THREE.Vector3(0, 0, 1).transformDirection(M);
      const light = lamps[s.face]!;
      const place = (g: THREE.BufferGeometry) => g.applyMatrix4(M);
      const lit = (g: THREE.BufferGeometry) => {
        // 방의 고른 빛은 환경 그림이 맡고, 조명을 받은 만큼만 더 밝힌다
        const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
        const c = new Float32Array(p.count * 3);
        const [a, b, e] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
        for (let k = 0; k < p.count; k++) {
          litBy(light, a.fromBufferAttribute(p, k), b.fromBufferAttribute(n, k), e.setRGB(0, 0, 0));
          c.set([0.94 + e.r * 1.7, 0.94 + e.g * 1.7, 0.94 + e.b * 1.7], k * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
        return g;
      };
      const L = { w: f.length, h: f.height };
      const lmUv = (x: number, y: number) => [(s.u + x + L.w / 2) / L.w, (s.y + y) / L.h] as const;
      const deep = deepOf(s);
      let z = deep;
      let lip = 0;
      if (s.look === 'mat' || s.look === 'bare') {
        const g = moulding(s.w + s.mat * 2, s.h + s.mat * 2, rimCut(s.rim), false, Math.max(2, Math.round(Math.max(full.w, full.h) / 0.3)));
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        const [du, dv] = [r(), r()];
        for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + du, uv.getY(k) + dv);
        rims[s.rim]!.push(lit(place(g)));
        z = deep - 0.0135;
        lip = s.look === 'bare' ? 0.013 : 0;
        if (s.mat) {
          const g = plane(s.w + s.mat * 2, s.h + s.mat * 2, z);
          const p = g.getAttribute('position');
          const [loc, open, inn, uv2]: number[][] = [[], [], [], []];
          for (let k = 0; k < p.count; k++) {
            loc!.push(p.getX(k), p.getY(k));
            open!.push(s.w / 2 + s.mat, s.h / 2 + s.mat);
            inn!.push(s.w / 2, s.h / 2);
            uv2!.push(...lmUv(p.getX(k), p.getY(k)));
          }
          g.setAttribute('loc', new THREE.Float32BufferAttribute(loc!, 2));
          g.setAttribute('open', new THREE.Float32BufferAttribute(open!, 2));
          g.setAttribute('inn', new THREE.Float32BufferAttribute(inn!, 2));
          g.setAttribute('uv', new THREE.Float32BufferAttribute(uv2!, 2));
          mats.set(s.face, [...(mats.get(s.face) ?? []), place(g)]);
          z += 0.0012;
        }
        const pane = plane(s.w + s.mat * 2, s.h + s.mat * 2, deep - 0.006);
        pane.setAttribute('face', new THREE.Float32BufferAttribute(Array.from({ length: 4 }, () => out.toArray()).flat(), 3));
        panes.push(place(pane));
      }
      if (s.look === 'block') {
        // 벽에서 띄운 얇은 판. 옆면만 따로 둔다
        const g = new THREE.BoxGeometry(s.w, s.h, 0.007);
        g.translate(0, 0, deep - 0.0045);
        edges.push(lit(place(g)));
      }
      const [x0, y0] = lmUv(-s.w / 2, -s.h / 2);
      const mat = own(new THREE.ShaderMaterial({
        uniforms: { map: { value: null }, lm: { value: boards.get(s.face)! }, weave: { value: m.weave }, on: { value: 0 }, pure: { value: 0 }, lip: { value: lip }, cloth: { value: s.look === 'canvas' ? 1 : 0 }, size: { value: new THREE.Vector2(s.w, s.h) }, spot: { value: new THREE.Vector4(x0, y0, s.w / L.w, s.h / L.h) } },
        vertexShader: PRINT_V, fragmentShader: PRINT_F,
      }));
      const print = new THREE.Mesh(own(place(s.look === 'canvas' ? wrapped(s.w, s.h, deep) : flat(s.w, s.h, z))), mat);
      this.group.add(print);
      const at = new THREE.Vector3(0, 0, z).applyMatrix4(M);
      this.frames.push({ piece: pieces[i]!, spot: s, at, out, print, state: 'none', used: 0 });
    });
    rims.forEach((l, i) => l.length && this.group.add(new THREE.Mesh(own(merge(l)), rimMat[RIMS[i]!.name])));
    if (edges.length) this.group.add(new THREE.Mesh(own(merge(edges)), edgeMat));
    for (const [face, l] of mats) this.group.add(new THREE.Mesh(own(merge(l)), own(new THREE.ShaderMaterial({ uniforms: { lm: { value: boards.get(face)! } }, vertexShader: MAT_V, fragmentShader: MAT_F }))));
    if (panes.length) {
      this.glass = own(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { cube: { value: null }, k: { value: 0.75 }, eye: { value: this.eye }, room: { value: new THREE.Vector3(this.plan.width / 2, CEILING, this.plan.depth / 2) } }, vertexShader: GLASS_V, fragmentShader: GLASS_F }));
      const g = new THREE.Mesh(own(merge(panes)), this.glass);
      g.layers.set(NO_MIRROR);
      g.visible = false;
      this.group.add(g);
      this.pane = g;
    }
  }
  private pane: THREE.Mesh | null = null;

  light(env: THREE.Texture, cube: THREE.CubeTexture) {
    for (const m of this.std) {
      if (!m.envMap) m.needsUpdate = true;
      m.envMap = env;
    }
    if (this.glass && this.pane) {
      this.glass.uniforms.cube!.value = cube;
      this.pane.visible = true;
    }
  }
  /** 사진 앞에 가까이 서면 유리의 비침을 걷는다 */
  clear(k: number) {
    if (this.glass) this.glass.uniforms.k!.value = 0.75 * (1 - k);
  }
  dispose() {
    this.group.removeFromParent();
    for (const f of this.frames) drop(f);
    this.bin.empty();
  }
}

export function drop(f: Frame) {
  const t = f.print.material.uniforms.map!.value as THREE.Texture | null;
  if (!t) return;
  (t.image as ImageBitmap | null)?.close?.();
  t.dispose();
  f.print.material.uniforms.map!.value = null;
}

/** 벽면 위의 자리를 방 좌표로 */
export const spotAt = (f: Face, u: number, y: number, out: number) => new THREE.Vector3(f.x + Math.cos(f.turn) * u + Math.sin(f.turn) * out, y, f.z - Math.sin(f.turn) * u + Math.cos(f.turn) * out);
const deepOf = (s: Spot) => (s.look === 'canvas' || s.look === 'block' ? DEEP[s.look] : RIMS[s.rim]!.deep);

/** 큰 작품에는 따로, 모여 있는 작은 것에는 함께 쓸 조명을 겨눈다 */
function aim(f: Face, spots: Spot[]): Lamp[] {
  const out: (Lamp & { u: number; reach: number })[] = [];
  const add = (u: number, y: number, size: number, k: number) => {
    const at = spotAt(f, u, TRACK.y, TRACK.out);
    const to = spotAt(f, u, y, 0).sub(at);
    const d = to.length();
    const cos = TRACK.out / d;
    out.push({ at, to: to.normalize(), u, reach: size, cone: clamp(Math.atan((size * 0.62 + 0.16) / d), 0.17, 0.42), color: new THREE.Color(1, 0.925, 0.81).multiplyScalar((k * d * d) / cos) });
  };
  for (const s of [...spots].sort((a, b) => b.w * b.h - a.w * a.h)) {
    if (out.length >= 7) break;
    if (s.w > 1.75) for (const e of [-1, 1]) add(s.u + e * s.w * 0.25, s.y + 0.05, Math.max(s.w * 0.62, s.h), 0.26);
    else if (!out.some((l) => Math.abs(l.u - s.u) < Math.max(0.42, l.reach * 0.55))) add(s.u, s.y + 0.04, Math.max(s.w, s.h), 0.38);
  }
  return out;
}

function flat(w: number, h: number, z: number) {
  const g = plane(w, h, z);
  g.setAttribute('k', new THREE.Float32BufferAttribute([1, 1, 1, 1], 1));
  return g;
}
/** 틀에 감아 씌운 캔버스. 옆면에는 사진의 가장자리가 접혀 넘어간다 */
function wrapped(w: number, h: number, d: number) {
  const g = new THREE.BufferGeometry();
  const [x, y] = [w / 2, h / 2];
  const [a, b] = [Math.min(0.4, d / w), Math.min(0.4, d / h)];
  const quads: [number[][], number[][], number][] = [
    [[[-x, -y, d], [x, -y, d], [x, y, d], [-x, y, d]], [[0, 0], [1, 0], [1, 1], [0, 1]], 1],
    [[[-x, -y, 0], [-x, -y, d], [-x, y, d], [-x, y, 0]], [[a, 0], [0, 0], [0, 1], [a, 1]], 0.6],
    [[[x, -y, d], [x, -y, 0], [x, y, 0], [x, y, d]], [[1, 0], [1 - a, 0], [1 - a, 1], [1, 1]], 0.6],
    [[[-x, y, d], [x, y, d], [x, y, 0], [-x, y, 0]], [[0, 1], [1, 1], [1, 1 - b], [0, 1 - b]], 1.15],
    [[[-x, -y, 0], [x, -y, 0], [x, -y, d], [-x, -y, d]], [[0, b], [1, b], [1, 0], [0, 0]], 0.34],
  ];
  const [pos, uv, k, idx]: number[][] = [[], [], [], []];
  quads.forEach(([p, t, v], i) => {
    pos!.push(...p.flat());
    uv!.push(...t.flat());
    k!.push(v, v, v, v);
    idx!.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos!, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv!, 2));
  g.setAttribute('k', new THREE.Float32BufferAttribute(k!, 1));
  g.setIndex(idx!);
  return g;
}
