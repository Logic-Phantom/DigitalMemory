// 길의 배치: 숲길 → 사진 → 숲길. 거리 s(m)는 앞으로 갈수록 커지고 월드 좌표는 z = -s.
import { clamp, smoothstep } from './spring';

export const FIRST = 40;
/** 기억 하나의 길이 */
export const CYCLE = 74;
/** 사진 안에서 걷는 거리. 이 뒤로는 다음 숲길 */
export const INSIDE = 24;
export const FRAME_DIST = 6;
export const NEAR = 5;
export const FAR = 46;
/** 0(멀다)~1(가깝다) → 거리(m). 로그로 나눠야 걷는 동안 층이 고르게 스쳐 간다 */
export const depthToDist = (d: number) => FAR * Math.pow(NEAR / FAR, d);
/** 스크롤 배분(화면 높이 단위). 사진 안에서는 더 천천히 걷는다 */
const FOREST_VH = 1.1;
const INSIDE_VH = 1.5;

export const entry = (k: number) => FIRST + k * CYCLE;
export const totalScroll = (n: number) => 0.9 + n * INSIDE_VH + Math.max(0, n - 1) * FOREST_VH + 0.3;

export function scrollToDist(vh: number, n: number): number {
  if (vh <= 0.9 || n === 0) return (clamp(vh, 0, 0.9) / 0.9) * FIRST;
  const r = vh - 0.9;
  const k = Math.min(n - 1, Math.floor(r / (INSIDE_VH + FOREST_VH)));
  const l = r - k * (INSIDE_VH + FOREST_VH);
  if (l <= INSIDE_VH) return entry(k) + (l / INSIDE_VH) * INSIDE;
  return entry(k) + INSIDE + ((l - INSIDE_VH) / FOREST_VH) * (CYCLE - INSIDE);
}
/** 기억 k 의 사진 안으로 막 들어선 스크롤 위치 */
export const scrollOf = (k: number) => 0.9 + k * (INSIDE_VH + FOREST_VH) + 0.08;

/** 사진 구역(직선 구간)에서 얼마나 떨어져 있는가 */
function outside(s: number, n: number): number {
  if (n === 0) return 99;
  const k = clamp(Math.round((s - FIRST - INSIDE / 2) / CYCLE), 0, n - 1);
  const e = entry(k);
  return Math.max(0, e - 14 - s, s - (e + INSIDE + 2));
}
/** 숲이 자랄 수 있는 곳인가(사진 바로 앞 10m 와 사진 안은 비워 둔다) */
export function isForest(s: number, n: number): boolean {
  for (let k = Math.max(0, Math.floor((s - FIRST) / CYCLE)); k <= Math.min(n - 1, Math.floor((s - FIRST) / CYCLE) + 1); k++) if (s > entry(k) - 10 && s < entry(k) + INSIDE + 2) return false;
  return true;
}
/** 길의 좌우 굽이. 사진 앞과 안에서는 곧게 펴진다 */
export function pathX(s: number, n: number): number {
  const w = smoothstep(0, 14, outside(s, n));
  return w * (3 * Math.sin(s * 0.045) + 1.4 * Math.sin(s * 0.017 + 1));
}
export const pathYaw = (s: number, n: number) => -Math.atan((pathX(s + 5, n) - pathX(s, n)) / 5);
