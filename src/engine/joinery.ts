// 목공소. 모서리를 45도로 맞춘 액자 테두리와 문틀, 문짝, 긴 의자를 깎는다.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DOOR, RIMS } from './hang';
import { clamp } from './spring';
import type { Matter } from './matter';
import { litBy, type Lamp } from './bake';
import type { Bin } from './stage';

export type Cut = [out: number, z: number][];

/**
 * 네모난 구멍을 두르는 테두리. cut 은 안쪽 모서리에서 바깥으로 가며 그린 단면이다.
 * @param open 아래쪽을 비워 둔다(문틀)
 */
export function moulding(w: number, h: number, cut: Cut, open = false, parts = 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const [hw, hh] = [w / 2, h / 2];
  const sides = [[1, 0, 0, 1, hw, hh], [0, -1, 1, 0, hh, hw], [-1, 0, 0, -1, hw, hh], [0, 1, -1, 0, hh, hw]] as const;
  sides.forEach(([ax, ay, bx, by, along, across], side) => {
    if (open && side === 2) return;
    let arc = side * 0.31;
    for (let k = 0; k + 1 < cut.length; k++) {
      const [[o0, z0], [o1, z1]] = [cut[k]!, cut[k + 1]!];
      const len = Math.hypot(o1 - o0, z1 - z0);
      if (len < 1e-6) continue;
      const [no, nz] = [-(z1 - z0) / len, (o1 - o0) / len];
      const base = pos.length / 3;
      for (let i = 0; i <= parts; i++)
        for (const [o, z, v] of [[o0, z0, 0], [o1, z1, len]] as const) {
          const s = (i / parts) * 2 - 1;
          // 문틀의 아래 끝은 45도로 자르지 않고 바닥에 곧게 닿는다
          const foot = open && ((side === 1 && s > 0) || (side === 3 && s < 0));
          const a = s * (along + (foot ? 0 : o));
          pos.push(ax * a + bx * (across + o), ay * a + by * (across + o), z);
          nor.push(bx * no, by * no, nz);
          uv.push((arc + v) / 0.8, (a + side * 0.73) / 3.2);
        }
      for (let i = 0; i < parts; i++) idx.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 3);
      arc += len;
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** 안쪽 턱에서 시작해 앞면을 지나 벽까지 */
export function rimCut(rim: number): Cut {
  const { face: f, deep: d } = RIMS[rim]!;
  const e = Math.min(0.003, f * 0.18);
  const inner = d - 0.016;
  switch (RIMS[rim]!.name) {
    case 'gold':
      // 안쪽 구슬 선, 오목한 골, 바깥으로 솟은 마루
      return [[0, inner], [0, d - 0.012], [0.004, d - 0.008], [0.009, d - 0.01], [0.012, d - 0.017], [0.022, d - 0.019], [0.034, d - 0.013], [0.043, d - 0.003], [0.05, d], [0.057, d - 0.002], [0.062, d - 0.01], [f, d - 0.016], [f, 0]];
    case 'ebony':
      return [[0, inner], [0, d - 0.013], [0.004, d - 0.011], [0.018, d - 0.012], [0.032, d - 0.006], [0.038, d - 0.001], [f - 0.003, d], [f, d - 0.004], [f, 0]];
    case 'walnut':
      return [[0, inner], [0, d - 0.004], [0.002, d - 0.0015], [f - 0.004, d], [f - 0.001, d - 0.0018], [f, d - 0.005], [f, 0]];
    default:
      return [[0, inner], [0, d - e], [e, d], [f - e, d], [f, d - e], [f, 0]];
  }
}

export function plane(w: number, h: number, z = 0): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(0, 0, z);
  return g;
}
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
};
const rod = (r: number, len: number, x: number, y: number, z: number, axis: 'y' | 'z' = 'y') => {
  const g = new THREE.CylinderGeometry(r, r, len, 24);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
};
export const merge = (l: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(l.map((x) => (x.index ? x.toNonIndexed() : x)))!;
  l.forEach((x) => x.dispose());
  return g;
};
/** 꼭짓점마다 밝기를 정한다 */
export function shade(g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => number) {
  const p = g.getAttribute('position');
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c.fill(f(p.getX(i), p.getY(i), p.getZ(i)), i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

const CASING: Cut = [[-0.004, 0], [-0.004, 0.014], [0.002, 0.018], [0.06, 0.02], [0.07, 0.026], [0.09, 0.03], [0.1, 0.026], [0.105, 0.018], [0.105, 0]];
export const CASE = { face: 0.105, deep: 0.03 };
const PANEL: Cut = [[-0.034, 0], [-0.03, 0.005], [-0.02, 0.006], [-0.012, 0.013], [-0.004, 0.015], [0.003, 0.012], [0.006, 0]];
const THICK = 0.052;

/** 흰 여닫이문 한 쌍과 문틀. 원점은 안쪽 방 벽면의 바닥 가운데이고 벽은 +z 쪽으로 두껍다 */
export class Door {
  readonly group = new THREE.Group();
  readonly leaves: THREE.Mesh[] = [];
  private left = new THREE.Group();
  private right = new THREE.Group();
  readonly paint: THREE.MeshStandardMaterial;
  readonly brass: THREE.MeshStandardMaterial;
  private slit: THREE.MeshBasicMaterial;
  private plain = new Map<THREE.BufferGeometry, Float32Array>();
  /** 어둑한 방에서도 금속이 살아 보이게 비친 빛을 키우는 정도 */
  shine = 1;
  /** 지금 열린 각도. +면 안쪽 방으로 열린다 */
  angle = { l: 0, r: 0 };

  constructor(bin: Bin, m: Matter) {
    const { own } = bin;
    const w = DOOR.width / 2;
    const [H, T] = [DOOR.height, DOOR.thick];
    this.paint = own(new THREE.MeshStandardMaterial({ color: '#efede8', roughness: 0.4, vertexColors: true, bumpMap: m.plaster, bumpScale: 0.12 }));
    this.brass = own(new THREE.MeshStandardMaterial({ color: '#cbb083', roughness: 0.27, metalness: 1, vertexColors: true }));

    // 벽 두께를 덮는 안쪽 널과 양쪽의 테
    const lining: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      const g = new THREE.PlaneGeometry(T, H, 6, 1);
      g.rotateY(-s * (Math.PI / 2));
      g.translate(s * w, H / 2, T / 2);
      lining.push(g, box(0.02, H, 0.022, s * (w - 0.01), H / 2, T / 2 + THICK / 2 + 0.014));
    }
    const head = new THREE.PlaneGeometry(w * 2, T, 1, 6);
    head.rotateX(Math.PI / 2);
    head.translate(0, H, T / 2);
    lining.push(head, box(w * 2, 0.02, 0.022, 0, H - 0.01, T / 2 + THICK / 2 + 0.014));
    for (const s of [0, 1]) {
      const c = moulding(w * 2, H, CASING, true, 5);
      if (!s) c.rotateY(Math.PI);
      c.translate(0, H / 2, s ? T : 0);
      lining.push(c);
    }
    // 문짝 가까이와 구석은 빛이 덜 든다
    const frame = new THREE.Mesh(own(shade(merge(lining), (_, y, z) => (z > 0.001 && z < T - 0.001 ? 0.56 + 0.44 * Math.min(1, Math.abs(z - T / 2) / (T / 2)) : 1) * (0.82 + 0.18 * Math.min(1, y / 0.5)))), this.paint);
    const sill = new THREE.Mesh(own(shade(box(w * 2, 0.006, T, 0, 0.003, T / 2), () => 0.36)), this.paint);
    // 문 아래 틈으로 새어 나온 빛이 문지방에 맺힌다
    const slit = new THREE.PlaneGeometry(w * 2 - 0.03, 0.07);
    slit.rotateX(-Math.PI / 2);
    slit.translate(0, 0.0072, T / 2 + THICK / 2 + 0.036);
    shade(slit, (_x, _y, z) => (z < T / 2 + THICK / 2 + 0.03 ? 1 : 0));
    this.slit = own(new THREE.MeshBasicMaterial({ vertexColors: true, color: 0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.group.add(frame, sill, new THREE.Mesh(own(slit), this.slit), this.left, this.right);

    for (const [g, s] of [[this.left, 1], [this.right, -1]] as const) {
      g.position.set(-s * w, 0, T / 2);
      const [lw, lh] = [w - 0.0025, H - 0.012];
      const slab = new THREE.BoxGeometry(lw, lh, THICK, 10, 24, 1);
      slab.translate((s * lw) / 2, lh / 2 + 0.006, 0);
      const list: THREE.BufferGeometry[] = [slab];
      const pw = lw - 0.27;
      for (const [y, ph] of [[1.79, 1.52], [0.565, 0.62]] as const)
        for (const side of [0, 1]) {
          const c = moulding(pw, ph, PANEL, false, 1);
          if (side) c.rotateY(Math.PI);
          c.translate((s * lw) / 2, y, (side ? -1 : 1) * (THICK / 2));
          list.push(c);
        }
      // 두 문짝이 만나는 틈을 덮는 쫄대
      if (s < 0) list.push(box(0.034, lh, 0.01, s * lw, lh / 2 + 0.006, THICK / 2 + 0.005));
      // 문틀 가까이는 그늘지고, 판 안쪽은 살짝 어둡다
      const shaded = shade(merge(list), (x, y) => {
        const e = Math.min(s * x, lh - y + 0.006);
        const inside = Math.abs(s * x - lw / 2) < pw / 2 - 0.02 && (Math.abs(y - 1.79) < 0.74 || Math.abs(y - 0.565) < 0.29);
        return (0.66 + 0.34 * Math.min(1, e / 0.16)) * (0.8 + 0.2 * Math.min(1, y / 0.35)) * (inside ? 0.965 : 1);
      });
      const leaf = new THREE.Mesh(own(shaded), this.paint);
      this.leaves.push(leaf);
      const pull: THREE.BufferGeometry[] = [];
      const x = s * (lw - 0.075);
      for (const side of [1, -1]) {
        const z = side * (THICK / 2);
        pull.push(rod(0.0125, 0.74, x, 1.14, z + side * 0.062));
        for (const y of [0.84, 1.44]) pull.push(rod(0.009, 0.062, x, y, z + side * 0.031, 'z'), rod(0.02, 0.006, x, y, z + side * 0.003, 'z'));
        for (const y of [0.77, 1.51]) {
          const cap = new THREE.SphereGeometry(0.0125, 20, 12);
          cap.translate(x, y, z + side * 0.062);
          pull.push(cap);
        }
        if (s < 0) pull.push(rod(0.024, 0.008, x, 0.68, z + side * 0.004, 'z'), rod(0.012, 0.014, x, 0.68, z + side * 0.007, 'z'));
      }
      for (const y of [0.28, 1.36, 2.44]) pull.push(rod(0.0095, 0.11, 0, y, THICK / 2 + 0.006));
      g.add(leaf, new THREE.Mesh(own(shade(merge(pull), () => 1)), this.brass));
    }
  }
  set(l: number, r = l) {
    this.angle = { l, r };
    this.left.rotation.y = l;
    this.right.rotation.y = -r;
  }
  /** 닫힌 문의 앞면에 조명을 입힌다. rest 는 그 방의 고른 밝기. null 이면 걷는다 */
  wash(lamps: Lamp[] | null, rest = 0.062) {
    this.shine = lamps ? 6 : 1;
    this.brass.envMapIntensity = this.paint.envMapIntensity * this.shine;
    const [p, n, e] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      // 금속은 비친 빛으로만 밝다. 색이 1 을 넘으면 반사 계산이 어긋난다
      if (mesh.material !== this.paint) return;
      const g = mesh.geometry;
      const c = g.getAttribute('color') as THREE.BufferAttribute;
      if (!this.plain.has(g)) this.plain.set(g, (c.array as Float32Array).slice());
      const base = this.plain.get(g)!;
      const off = mesh.parent === this.group ? null : mesh.parent!.position;
      const [pos, nor] = [g.getAttribute('position'), g.getAttribute('normal')];
      for (let i = 0; i < c.count; i++) {
        e.setRGB(0, 0, 0);
        if (lamps) {
          p.fromBufferAttribute(pos, i);
          if (off) p.add(off);
          litBy(lamps, p, n.fromBufferAttribute(nor, i), e);
          // 벽 안으로 들어간 문은 위쪽이 문틀에 가린다
          const inset = Math.max(0, DOOR.thick - p.z);
          e.multiplyScalar((inset > 0.002 ? clamp((DOOR.height - p.y) / (inset * 2.4), 0.12, 1) : 1) / rest);
          // 고른 빛에 이미 조명 색이 섞여 있으므로 밝기만 더한다
          const v = (e.r + e.g + e.b) / 3;
          e.setRGB(v * 0.98, v, v * 1.06);
        }
        c.setXYZ(i, base[i * 3]! * (1 + e.r), base[i * 3 + 1]! * (1 + e.g), base[i * 3 + 2]! * (1 + e.b));
      }
      c.needsUpdate = true;
    });
  }
  /** 닫혔을 때 아래 틈에 맺히는 빛의 세기 */
  gap(k: number) {
    this.slit.color.setRGB(2.4 * k, 2.3 * k, 2.1 * k);
  }
  light(env: THREE.Texture, k = 1.3) {
    for (const m of [this.paint, this.brass]) {
      if (m.envMap !== env) m.needsUpdate = !m.envMap;
      m.envMap = env;
      m.envMapIntensity = m === this.brass ? k * this.shine : k;
    }
  }
}

/** 가죽 방석 셋을 이은 긴 의자. 원점은 바닥 가운데 */
export function bench(w: number, d: number, h: number, bin: Bin): { group: THREE.Group; mats: THREE.MeshStandardMaterial[] } {
  const { own } = bin;
  const leather = own(new THREE.MeshStandardMaterial({ color: '#3a2a20', roughness: 0.52, vertexColors: true }));
  const metal = own(new THREE.MeshStandardMaterial({ color: '#1a1a1b', roughness: 0.38, metalness: 0.75 }));
  const group = new THREE.Group();
  const n = 3;
  const seat: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const g = new RoundedBoxGeometry(w / n - 0.006, 0.12, d, 6, 0.026);
    const p = g.getAttribute('position');
    // 앉은 자리가 살짝 부풀어 있다
    for (let k = 0; k < p.count; k++) if (p.getY(k) > 0.02) p.setY(k, p.getY(k) + 0.014 * Math.cos((p.getX(k) / (w / n)) * Math.PI) * Math.cos((p.getZ(k) / d) * Math.PI));
    g.computeVertexNormals();
    g.translate((i - (n - 1) / 2) * (w / n), h - 0.06, 0);
    seat.push(g);
  }
  group.add(new THREE.Mesh(own(shade(merge(seat), (_, y) => 0.35 + 0.65 * Math.min(1, Math.max(0, (y - h + 0.12) / 0.09)))), leather));
  const legs: THREE.BufferGeometry[] = [box(w - 0.08, 0.03, d - 0.08, 0, h - 0.137, 0)];
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) legs.push(box(0.035, h - 0.15, 0.012, s * (w / 2 - 0.16), (h - 0.15) / 2, t * (d / 2 - 0.05)));
    legs.push(box(0.035, 0.012, d - 0.09, s * (w / 2 - 0.16), 0.006, 0));
  }
  group.add(new THREE.Mesh(own(merge(legs)), metal));
  return { group, mats: [leather, metal] };
}

/** 구운 면을 그릴 네모들. rects 는 면 위의 [왼쪽, 아래, 오른쪽, 위](m), lift 만큼 앞으로 띄운다 */
export function sheet(f: { o: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; w: number; h: number }, rects: [number, number, number, number][], lift = 0): THREE.BufferGeometry {
  const n = new THREE.Vector3().crossVectors(f.u, f.v);
  const [pos, nor, uv, at, idx]: number[][] = [[], [], [], [], []];
  const p = new THREE.Vector3();
  for (const [a, b, c, d] of rects) {
    const k = pos!.length / 3;
    for (const [x, y] of [[a, b], [c, b], [c, d], [a, d]] as const) {
      p.copy(f.o).addScaledVector(f.u, x).addScaledVector(f.v, y).addScaledVector(n, lift);
      pos!.push(p.x, p.y, p.z);
      nor!.push(n.x, n.y, n.z);
      uv!.push(x / f.w, y / f.h);
      at!.push(x, y);
    }
    idx!.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos!, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor!, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv!, 2));
  g.setAttribute('at', new THREE.Float32BufferAttribute(at!, 2));
  g.setIndex(idx!);
  return g;
}
/** 문이 뚫린 벽을 네모로 나눈다 */
export const around = (w: number, h: number, hole?: { x: number; w: number; h: number }): [number, number, number, number][] => (hole ? [[0, 0, hole.x - hole.w / 2, h], [hole.x + hole.w / 2, 0, w, h], [hole.x - hole.w / 2, hole.h, hole.x + hole.w / 2, h]] : [[0, 0, w, h]]);
