// 전시실 벽에 사진을 거는 자리. 큰 사진 둘레에 작은 사진을 모아 거는 살롱 방식이다. Three.js 없이 테스트할 수 있다.
export const EYE = 1.6;
export const CEILING = 3.45;
/** 한 방에 거는 최대 수. 넘으면 다음 방으로 나눈다 */
export const ROOM_MAX = 36;

export type Wall = 'left' | 'back' | 'right';
export interface Spot {
  wall: Wall;
  /** 벽 가운데에서 옆으로 떨어진 거리. 벽을 마주 보았을 때 오른쪽이 + */
  u: number;
  y: number;
  w: number;
  h: number;
}
export interface Plan {
  width: number;
  depth: number;
  /** 넘겨받은 사진 순서 그대로 */
  spots: Spot[];
}
const SPAN = 2.4;
const GAP = 0.27;
const LARGE = 1.22;
const SMALL = 0.5;

/** 목표 비율에 가장 가까워질 때까지 한 줄에 담는다 */
function takeRow(ratios: number[], from: number, target: number, most: number): number {
  let sum = 0;
  let best = 1;
  let off = Infinity;
  for (let k = 1; k <= most && from + k <= ratios.length; k++) {
    sum += ratios[from + k - 1]!;
    const d = Math.abs(Math.log(sum / target));
    if (d < off) [off, best] = [d, k];
  }
  return best;
}

/** 줄 높이의 모음. 사진이 적으면 큰 사진만, 많으면 위아래로 작은 사진을 더한다 */
const pattern = (n: number, i: number): number[] => (n <= 7 ? [LARGE * 1.1] : n <= 18 ? (i % 2 ? [LARGE, SMALL] : [SMALL, LARGE]) : [SMALL, LARGE, SMALL]);

export function hang(ratios: number[]): Plan {
  const n = ratios.length;
  const groups: Omit<Spot, 'wall'>[][] = [];
  for (let at = 0; at < n; ) {
    const rows: { h: number; list: number[] }[] = [];
    for (const max of pattern(n, groups.length)) {
      if (at >= n) break;
      const k = n <= 7 ? 1 : takeRow(ratios, at, SPAN / max, max === SMALL ? 4 : 2);
      const list = ratios.slice(at, at + k);
      const h = Math.min(max, (SPAN - GAP * (k - 1)) / list.reduce((a, b) => a + b, 0));
      rows.push({ h, list });
      at += k;
    }
    const tall = rows.reduce((s, r) => s + r.h, 0) + GAP * (rows.length - 1);
    let y = EYE + 0.04 + tall / 2;
    const g: Omit<Spot, 'wall'>[] = [];
    for (const r of rows) {
      let u = -(r.list.reduce((s, x) => s + x * r.h, 0) + GAP * (r.list.length - 1)) / 2;
      for (const ratio of r.list) {
        const w = ratio * r.h;
        g.push({ u: u + w / 2, y: y - r.h / 2, w, h: r.h });
        u += w + GAP;
      }
      y -= r.h + GAP;
    }
    groups.push(g);
  }
  // 들어섰을 때 마주 보는 벽을 먼저 채우고 남은 것을 양옆에 나눈다
  const c = groups.length;
  const back = c < 3 ? c : Math.max(2, Math.round(c * 0.4));
  const left = Math.ceil((c - back) / 2);
  const counts: [Wall, number][] = [['left', left], ['back', back], ['right', c - back - left]];
  const slot = SPAN + 0.42;
  const width = Math.max(6.6, back * slot + 0.9);
  const depth = Math.max(6.2, left * slot + 1.5);
  const spots: Spot[] = [];
  let i = 0;
  for (const [wall, k] of counts) {
    const long = wall === 'back' ? width : depth;
    const pitch = Math.min(slot * 1.15, (long - 0.8) / Math.max(1, k));
    for (let j = 0; j < k; j++, i++) for (const s of groups[i]!) spots.push({ ...s, wall, u: s.u + (j - (k - 1) / 2) * pitch });
  }
  return { width, depth, spots };
}

/** 많은 사진을 비슷한 크기의 방으로 나눈다 */
export function split<T>(list: T[], max = ROOM_MAX): T[][] {
  const k = Math.ceil(list.length / max);
  const size = Math.ceil(list.length / Math.max(1, k));
  return Array.from({ length: k }, (_, i) => list.slice(i * size, (i + 1) * size));
}
