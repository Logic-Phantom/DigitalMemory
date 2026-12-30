// 전시실의 크기와 사진을 거는 자리. 큰 작품 하나, 외따로 건 작은 사진, 크기가 제각각인 무리를 섞어 사람이 건 것처럼 놓는다.
// 같은 사진이면 언제나 같은 자리에 걸린다. Three.js 없이 테스트할 수 있다.
import { clamp, rng } from './spring';

export const EYE = 1.6;
export const CEILING = 4.2;
/** 한 방에 거는 최대 수. 넘으면 다음 방으로 나눈다 */
export const ROOM_MAX = 36;
/** 방과 방 사이 벽의 두께, 문이 달린 자리의 너비와 높이 */
export const DOOR = { thick: 0.34, width: 1.9, height: 2.72 };

export interface Pic {
  ratio: number;
  /** 원본의 긴 변(픽셀). 작은 사진을 크게 걸어 흐려지지 않게 한다 */
  px?: number;
  /** 즐겨찾기는 무리에서 가장 크게 건다 */
  fav?: boolean;
}
/** mat = 흰 여백을 둔 액자, bare = 여백 없는 액자, canvas = 틀에 씌운 캔버스, block = 벽에서 띄운 판 */
export type Look = 'mat' | 'bare' | 'canvas' | 'block';
export interface Spot {
  /** Plan.faces 의 번호 */
  face: number;
  /** 벽 가운데에서 옆으로 떨어진 거리. 벽을 마주 보았을 때 오른쪽이 + */
  u: number;
  y: number;
  w: number;
  h: number;
  look: Look;
  /** RIMS 의 번호 */
  rim: number;
  /** 흰 여백의 너비 */
  mat: number;
  /** 사진 바깥으로 나온 여백과 테두리 */
  edge: number;
  /** 바닥에 세워 벽에 기댄 각도(라디안). 0 이면 벽에 건 것 */
  lean: number;
}
/** 사진을 걸 수 있는 벽면. 바라보는 방향은 (sin turn, cos turn) */
export interface Face {
  x: number;
  z: number;
  turn: number;
  length: number;
  height: number;
  /** 문처럼 비워 둘 구간의 가운데와 너비 */
  hole?: { u: number; w: number };
}
export interface Box {
  kind: 'wall' | 'bench';
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}
export interface Plan {
  width: number;
  depth: number;
  /** 0 왼쪽, 1 안쪽, 2 오른쪽, 3 문 쪽 벽. 그 뒤는 방 가운데 세운 벽의 앞뒤 */
  faces: Face[];
  boxes: Box[];
  /** 넘겨받은 사진 순서 그대로 */
  spots: Spot[];
  /** 다음 방으로 가는 문의 x. 없으면 null */
  exit: number | null;
}

/** 테두리의 앞면 너비와 깊이(m). 재질은 gallery.ts 가 정한다 */
export const RIMS = [
  { name: 'black', face: 0.013, deep: 0.032 },
  { name: 'walnut', face: 0.024, deep: 0.038 },
  { name: 'oak', face: 0.02, deep: 0.044 },
  { name: 'white', face: 0.022, deep: 0.036 },
  { name: 'gold', face: 0.066, deep: 0.052 },
  { name: 'ebony', face: 0.045, deep: 0.042 },
  { name: 'pewter', face: 0.017, deep: 0.032 },
] as const;
/** 한 무리에서 함께 쓰는 테두리 */
const SETS = [[0, 0, 3], [2, 0], [1, 4, 5], [3, 6], [2, 1, 2], [4, 5]];
const LOW = 0.42;
const HIGH = 3.3;
/** 이웃한 액자 사이의 최소 간격 */
export const NEAR = 0.06;
const CORNER = 0.42;
const CLEAR = DOOR.width / 2 + 0.38;

type Rand = () => number;
type Hung = Omit<Spot, 'face'>;
interface Cluster {
  /** 사진 순서 그대로. u 는 무리의 왼쪽 끝에서 잰다 */
  list: Hung[];
  w: number;
}
const pick = <T>(l: readonly T[], r: Rand) => l[Math.floor(r() * l.length)]!;

/** 사진 수를 크기가 들쭉날쭉한 무리로 나눈다 */
export function parts(n: number): number[] {
  if (n <= 3) return Array.from({ length: n }, () => 1);
  const c = n <= 7 ? Math.ceil(n * 0.7) : clamp(Math.round(4 + n / 5.4), 5, 11);
  const l = Array.from({ length: c }, (_, i) => [1, 5, 1, 3, 6, 1, 4, 2, 6, 1, 5][i % 11]!);
  for (let left = n - l.reduce((a, b) => a + b, 0); left; left -= Math.sign(left)) {
    // 모자라면 여럿인 무리에 더하고, 남으면 가장 큰 무리에서 뺀다
    const at = left > 0 ? l.reduce((b, v, i) => (v > 1 && v < 8 && (l[b]! === 1 || l[b]! >= 8 || v < l[b]!) ? i : b), 1) : l.indexOf(Math.max(...l));
    l[at]! += Math.sign(left);
  }
  return l;
}

/** 무리 안에서 차지하는 넓이(m²). 큰 것 하나가 중심을 잡고 나머지는 점점 작다 */
const AREAS: Record<number, number[][]> = {
  2: [[1.35, 0.17], [0.52, 0.6]],
  3: [[1.25, 0.32, 0.12], [0.3, 0.95, 0.16]],
  4: [[1.2, 0.36, 0.2, 0.1], [0.7, 0.52, 0.16, 0.09]],
};
const MANY = [1.3, 0.42, 0.26, 0.19, 0.13, 0.095, 0.07, 0.055];

function dress(pic: Pic, area: number, set: readonly number[], r: Rand): Omit<Hung, 'u' | 'y' | 'lean'> {
  let h = Math.sqrt(area / pic.ratio);
  const most = Math.min(3.1, Math.max(0.5, (pic.px ?? 2000) / 850));
  h *= Math.min(1, 2.25 / h, most / Math.max(h, h * pic.ratio));
  const w = h * pic.ratio;
  const real = w * h;
  const t = r();
  const look: Look = real > 1.7 ? (t < 0.36 ? 'canvas' : t < 0.58 ? 'block' : 'bare') : real > 0.8 ? (t < 0.46 ? 'mat' : t < 0.72 ? 'canvas' : t < 0.86 ? 'bare' : 'block') : real > 0.24 ? (t < 0.72 ? 'mat' : t < 0.87 ? 'bare' : 'canvas') : t < 0.9 ? 'mat' : 'block';
  let rim = pick(set, r);
  // 큰 사진에 두꺼운 금테를 두르거나 작은 사진이 테두리에 묻히지 않게 한다
  if (rim === 4 && (real > 1.5 || real < 0.06)) rim = 1;
  const mat = look === 'mat' ? clamp(Math.sqrt(real) * (0.09 + r() * 0.13), 0.035, 0.13) : 0;
  const edge = look === 'mat' || look === 'bare' ? mat + RIMS[rim]!.face : 0;
  return { w, h, look, rim, mat, edge };
}

/** 가장 큰 사진 둘레에 나머지를 틈을 달리하며 붙여 나간다 */
function pack(sizes: { w: number; h: number }[], anchor: number, y0: number, r: Rand): { x: number; y: number }[] {
  const at: { x: number; y: number; w: number; h: number }[] = [];
  const out: { x: number; y: number }[] = [];
  const order = [anchor, ...sizes.map((_, i) => i).filter((i) => i !== anchor).sort((a, b) => sizes[b]!.w * sizes[b]!.h - sizes[a]!.w * sizes[a]!.h)];
  const lean = r() < 0.5 ? -1 : 1;
  for (const i of order) {
    const { w, h } = sizes[i]!;
    let best = { x: 0, y: y0 };
    let cost = at.length ? Infinity : 0;
    const right = Math.max(0, ...at.map((p) => p.x + p.w / 2));
    for (const p of at)
      for (let k = 0; k < 28; k++) {
        const gap = NEAR + 0.012 + r() * 0.11;
        const t = r() * 2 - 1;
        const side = k % 4;
        const x = p.x + (side < 2 ? (side ? 1 : -1) * ((p.w + w) / 2 + gap) : (t * (p.w + w)) / 2.3);
        const y = p.y + (side < 2 ? (t * (p.h + h)) / 2.3 : (side === 2 ? 1 : -1) * ((p.h + h) / 2 + gap));
        if (y - h / 2 < LOW + 0.18 || y + h / 2 > HIGH) continue;
        if (at.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 + NEAR && Math.abs(o.y - y) < (o.h + h) / 2 + NEAR)) continue;
        // 가운데로 모이되 한쪽으로 조금 기울고, 눈높이에서 멀어지지 않는다
        const c = Math.hypot((x - lean * 0.35) / 1.55, y - y0) + Math.abs(y - EYE) * 0.25 + r() * 0.22;
        if (c < cost) [cost, best] = [c, { x, y }];
      }
    // 둘레가 막혀 붙일 곳이 없으면 오른쪽 끝에 건다
    if (cost === Infinity) best = { x: right + NEAR + 0.05 + w / 2, y: clamp(EYE, LOW + 0.18 + h / 2, HIGH - h / 2) };
    at.push({ ...best, w, h });
    out[i] = best;
  }
  return out;
}

function gather(pics: Pic[], nth: number, solo: number, r: Rand): Cluster {
  const n = pics.length;
  const set = SETS[(nth + Math.floor(r() * 2)) % SETS.length]!;
  if (n === 1) {
    // 큰 작품, 외따로 건 작은 사진, 벽에 기대 세운 사진이 번갈아 나온다
    const kind = solo % 4;
    const d = dress(pics[0]!, [2.9, 0.085, 1.35, 1.7][kind]!, set, r);
    const lean = kind === 2 && d.h < 1.7 ? 0.085 + r() * 0.03 : 0;
    const tall = d.h / 2 + d.edge;
    const y = lean ? tall * Math.cos(lean) + 0.012 : Math.max(EYE + (kind === 1 ? -0.06 : 0.04), LOW + 0.1 + tall);
    return { list: [{ ...d, u: d.w / 2 + d.edge, y, lean }], w: d.w + d.edge * 2 };
  }
  const areas = AREAS[n] ? pick(AREAS[n]!, r) : MANY.slice(0, n);
  // 누구를 크게 걸지: 즐겨찾기가 먼저이고, 다음은 큰 원본
  const rank = pics.map((p, i) => ({ i, v: (p.fav ? 4 : 0) + Math.min(1, (p.px ?? 2000) / 2000) + r() * 0.8 })).sort((a, b) => b.v - a.v);
  const sorted = [...areas].sort((a, b) => b - a);
  const list = pics.map((p, i) => dress(p, sorted[rank.findIndex((x) => x.i === i)]! * (0.86 + r() * 0.3), set, r));
  const outer = list.map((d) => ({ w: d.w + d.edge * 2, h: d.h + d.edge * 2 }));
  const anchor = rank[0]!.i;
  const at = pack(outer, anchor, Math.max(EYE + (r() - 0.45) * 0.16, LOW + 0.18 + outer[anchor]!.h / 2), r);
  const from = Math.min(...at.map((p, i) => p.x - outer[i]!.w / 2));
  const to = Math.max(...at.map((p, i) => p.x + outer[i]!.w / 2));
  return { list: list.map((d, i) => ({ ...d, u: at[i]!.x - from, y: at[i]!.y, lean: 0 })), w: to - from };
}

interface Run {
  face: number;
  from: number;
  to: number;
  /** 비워 두었을 때의 아쉬움 */
  want: number;
}
/** 무리를 순서대로 벽에 나눈다. 어느 벽도 빽빽하지 않고 중요한 벽이 비지 않는 나눔을 고른다 */
function share(clusters: Cluster[], runs: Run[]): { cost: number; take: number[] } | null {
  const c = clusters.length;
  const inf = 1e9;
  const best = runs.map(() => new Array<number>(c + 1).fill(inf));
  const from = runs.map(() => new Array<number>(c + 1).fill(0));
  runs.forEach((s, k) => {
    for (let i = 0; i <= c; i++) {
      let used = 0;
      for (let j = i; j >= 0; j--) {
        if (j < i) used += clusters[j]!.w + 0.62;
        const fill = used / (s.to - s.from);
        if (fill > 0.93) break;
        const before = k ? best[k - 1]![j]! : j ? inf : 0;
        const v = before + (j === i ? s.want : (fill - 0.56) ** 2);
        if (v < best[k]![i]!) [best[k]![i], from[k]![i]] = [v, j];
      }
    }
  });
  const cost = best.at(-1)![c]!;
  if (cost >= inf) return null;
  const take: number[] = [];
  for (let k = runs.length - 1, i = c; k >= 0; k--) {
    take[k] = i - from[k]![i]!;
    i = from[k]![i]!;
  }
  return { cost, take };
}

function shell(W: number, D: number, clusters: number, exit: number | null): Pick<Plan, 'faces' | 'boxes'> & { runs: Run[] } {
  const faces: Face[] = [
    { x: -W / 2, z: 0, turn: Math.PI / 2, length: D, height: CEILING },
    { x: 0, z: -D / 2, turn: 0, length: W, height: CEILING, ...(exit === null ? {} : { hole: { u: exit, w: DOOR.width } }) },
    { x: W / 2, z: 0, turn: -Math.PI / 2, length: D, height: CEILING },
    { x: 0, z: D / 2, turn: Math.PI, length: W, height: CEILING, hole: { u: 0, w: DOOR.width } },
  ];
  const boxes: Box[] = [];
  const runs: Run[] = [];
  const stand = (x: number, z: number, w: number, d: number, h: number) => {
    boxes.push({ kind: 'wall', x, z, w, d, h });
    const flat = w > d;
    const k = faces.length;
    faces.push(
      { x: flat ? x : x + w / 2, z: flat ? z + d / 2 : z, turn: flat ? 0 : Math.PI / 2, length: flat ? w : d, height: h },
      { x: flat ? x : x - w / 2, z: flat ? z - d / 2 : z, turn: flat ? Math.PI : -Math.PI / 2, length: flat ? w : d, height: h },
    );
    return k;
  };
  const whole = (face: number, want: number): Run => ({ face, from: -faces[face]!.length / 2 + CORNER, to: faces[face]!.length / 2 - CORNER, want });
  const inner = clusters >= 5 ? stand(-W * 0.15, -D * 0.02, clamp(W * 0.38, 2.9, 4.6), 0.3, 3.05) : -1;
  const second = clusters >= 9 ? stand(W * 0.24, D * 0.06, 0.3, clamp(D * 0.28, 2.6, 3.6), 3.05) : -1;
  // 들어서면 마주 보는 벽부터 시작해 시계 방향으로 돈다
  if (inner >= 0) runs.push({ ...whole(inner, 0.6), from: -faces[inner]!.length / 2 + 0.24, to: faces[inner]!.length / 2 - 0.24 });
  runs.push(whole(0, clusters > 2 ? 0.25 : 0.01));
  const back = whole(1, 0.9);
  if (exit === null) runs.push(back);
  else runs.push({ ...back, to: exit - CLEAR }, { ...back, from: exit + CLEAR, want: 0.02 });
  if (inner >= 0) runs.push({ ...whole(inner + 1, 0.12), from: -faces[inner]!.length / 2 + 0.24, to: faces[inner]!.length / 2 - 0.24 });
  if (second >= 0) for (const k of [1, 0]) runs.push({ ...whole(second + k, 0.12), from: -faces[second]!.length / 2 + 0.24, to: faces[second]!.length / 2 - 0.24 });
  runs.push(whole(2, clusters > 1 ? 0.25 : 0.01));
  runs.push({ ...whole(3, 0.03), to: -CLEAR }, { ...whole(3, 0.03), from: CLEAR });
  return { faces, boxes, runs: runs.filter((s) => s.to - s.from > 0.6) };
}

/** @param next 다음 방으로 가는 문을 낼지 */
export function hang(pics: Pic[], next = false): Plan {
  const n = pics.length;
  const r = rng(n * 131 + Math.round(pics.reduce((s, p, i) => s + p.ratio * (i + 3), 0) * 1000) + 7);
  const clusters: Cluster[] = [];
  let i = 0;
  let solo = 0;
  for (const k of parts(n)) {
    clusters.push(gather(pics.slice(i, i + k), clusters.length, k === 1 ? solo++ : 0, r));
    i += k;
  }
  // 모두 걸 수 있으면서 벽이 휑하지도 빽빽하지도 않은 가장 알맞은 방
  let best: { cost: number; W: number; D: number; take: number[] } | null = null;
  for (let W = 7.2; W <= 19; W += 0.6)
    for (let D = clusters.length >= 5 ? 8.8 : 7; D <= 17; D += 0.6) {
      if (W / D < 0.72 || W / D > 1.5) continue;
      const s = share(clusters, shell(W, D, clusters.length, next ? W * 0.27 : null).runs);
      const cost = s && s.cost + W * D * 0.0065;
      if (s && cost !== null && (!best || cost < best.cost)) best = { cost: cost!, W, D, take: s.take };
    }
  if (!best) throw new Error('걸 자리를 찾지 못함');
  const { W, D, take } = best;
  const exit = next ? W * 0.27 : null;
  const { faces, boxes, runs } = shell(W, D, clusters.length, exit);
  const spots: Spot[] = [];
  let c = 0;
  runs.forEach((s, k) => {
    const mine = clusters.slice(c, (c += take[k]!));
    if (!mine.length) return;
    // 남는 폭을 고르지 않게 나눠 가운데 정렬처럼 보이지 않게 한다. 무리 사이에는 반드시 틈을 둔다
    const inner = (mine.length - 1) * 0.62;
    const rest = s.to - s.from - inner - mine.reduce((a, b) => a + b.w, 0);
    const parts = Array.from({ length: mine.length + 1 }, () => 0.55 + r());
    const sum = parts.reduce((a, b) => a + b, 0);
    let u = s.from;
    mine.forEach((m, j) => {
      u += (rest * parts[j]!) / sum;
      for (const p of m.list) spots.push({ ...p, face: s.face, u: u + p.u });
      u += m.w + 0.62;
    });
  });
  // 앉아서 보는 긴 의자. 문 앞과 세운 벽 가까이에는 두지 않는다
  for (const [x, z] of [[W * 0.16, -D * 0.27], [0, -D * 0.06], [W * 0.05, D * 0.16]] as const) {
    const b: Box = { kind: 'bench', x, z, w: 1.75, d: 0.52, h: 0.43 };
    const far = boxes.every((o) => Math.abs(o.x - x) > (o.w + b.w) / 2 + 0.85 || Math.abs(o.z - z) > (o.d + b.d) / 2 + 0.85);
    const open = exit === null || Math.hypot(x - exit, z + D / 2) > 2.1;
    if (far && open && D / 2 - z > 2.4) {
      boxes.push(b);
      break;
    }
  }
  return { width: W, depth: D, faces, boxes, spots, exit };
}

/** 많은 사진을 비슷한 크기의 방으로 나눈다 */
export function split<T>(list: T[], max = ROOM_MAX): T[][] {
  const k = Math.ceil(list.length / max);
  const size = Math.ceil(list.length / Math.max(1, k));
  return Array.from({ length: k }, (_, i) => list.slice(i * size, (i + 1) * size));
}
