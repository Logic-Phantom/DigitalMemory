// 이어 찍은 사진을 한 묶음으로 제안한다. 저장하지 않고 제안만 하며, 제목에는 확인된 사실인 날짜만 쓴다.
import { group } from './group';
import type { MemoryGroup, MemoryRecord } from './types';

const HOUR = 36e5;
/** 이만큼 넘게 비면 다른 일로 본다 */
const GAP = 36 * HOUR;
const LONGEST = 21 * 24 * HOUR;
const LEAST = 4;

export interface Suggestion {
  title: string;
  memoryIds: string[];
  /** 왜 묶었는지. 화면에 그대로 보인다 */
  why: string[];
}

export function spanTitle(from: number, to: number): string {
  const [a, b] = [new Date(from), new Date(to)];
  const day = (d: Date) => `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
  if (a.toDateString() === b.toDateString()) return day(a);
  if (a.getFullYear() !== b.getFullYear()) return `${day(a)}~${day(b)}`;
  return a.getMonth() === b.getMonth() ? `${day(a)}~${b.getDate()}일` : `${day(a)}~${b.getMonth() + 1}월 ${b.getDate()}일`;
}

/** 두 묶음이 겹치는 정도(작은 쪽 기준이 아니라 합집합 기준) */
export function overlap(a: string[], b: string[]): number {
  const s = new Set(a);
  const both = b.filter((x) => s.has(x)).length;
  return both / Math.max(1, s.size + b.length - both);
}

/** @param rejected 사용자가 거부한 제안의 기억들. 거의 같은 묶음은 다시 권하지 않는다 */
export function suggestGroups(list: MemoryRecord[], groups: MemoryGroup[], rejected: string[][] = [], max = 6): Suggestion[] {
  const s = [...list].sort((a, b) => a.capturedAt - b.capturedAt);
  const runs: MemoryRecord[][] = [];
  for (const m of s) {
    const last = runs.at(-1);
    if (last && m.capturedAt - last.at(-1)!.capturedAt <= GAP) last.push(m);
    else runs.push([m]);
  }
  const known = [...groups.map((g) => g.memoryIds), ...rejected];
  const out: Suggestion[] = [];
  for (const r of runs.reverse()) {
    if (out.length >= max) break;
    const [from, to] = [r[0]!.capturedAt, r.at(-1)!.capturedAt];
    if (r.length < LEAST || to - from > LONGEST) continue;
    const ids = r.map((m) => m.id);
    if (known.some((k) => overlap(k, ids) >= 0.8)) continue;
    const why = [`이어서 찍은 기억 ${r.length}개`];
    const top = (keys: (m: MemoryRecord) => string[]) => [...group(r.flatMap((m) => keys(m).map((k) => [k, m] as const)), (x) => x[0])].map(([k, l]) => [k, l.length] as const).sort((a, b) => b[1] - a[1])[0];
    const place = top((m) => (m.location ? [m.location] : []));
    const album = top((m) => m.albums);
    if (place && place[1] >= r.length * 0.5) why.push(`장소가 '${place[0]}'인 것 ${place[1]}개`);
    if (album && album[1] >= r.length * 0.5) why.push(`앨범 '${album[0]}'에 든 것 ${album[1]}개`);
    out.push({ title: spanTitle(from, to), memoryIds: ids, why });
  }
  return out;
}

// ---------- 다시 보기 ----------
const SEASON = ['겨울', '봄', '여름', '가을'];
const seasonOf = (d: Date) => Math.floor(((d.getMonth() + 1) % 12) / 3);
/** 하루에 몰아 찍은 사진만 나오지 않게 하루에 두 개까지만 고른다 */
export function diverse(list: MemoryRecord[], max: number, perDay = 2): MemoryRecord[] {
  const n = new Map<string, number>();
  const out: MemoryRecord[] = [];
  for (const m of list) {
    const k = new Date(m.capturedAt).toDateString();
    if ((n.get(k) ?? 0) >= perDay) continue;
    n.set(k, (n.get(k) ?? 0) + 1);
    out.push(m);
    if (out.length >= max) break;
  }
  return out;
}
export interface Look {
  name: string;
  list: MemoryRecord[];
}
/**
 * 지난 해들의 같은 계절, 오늘의 장소, 오늘의 앨범. 날마다 다른 장소와 앨범이 돌아가며 나온다.
 * @param shuffle 날짜에 따라 순서를 섞는 함수(daily.ts 의 pickDaily)
 */
export function lookBack(list: MemoryRecord[], now: Date, day: number, shuffle: (l: MemoryRecord[], n: number) => MemoryRecord[], skip = new Set<string>()): { season: Look; place: Look | null; album: Look | null } {
  const fresh = list.filter((m) => !skip.has(m.id));
  const s = seasonOf(now);
  const season = fresh.filter((m) => new Date(m.capturedAt).getFullYear() < now.getFullYear() && seasonOf(new Date(m.capturedAt)) === s);
  const turn = (keys: (m: MemoryRecord) => string[]): Look | null => {
    const l = [...group(fresh.flatMap((m) => keys(m).map((k) => [k, m] as const)), (x) => x[0])].filter(([, x]) => x.length >= 3).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const pick = l[day % Math.max(1, l.length)];
    return pick ? { name: pick[0], list: diverse(pick[1].map((x) => x[1]).sort((a, b) => a.capturedAt - b.capturedAt), 24, 3) } : null;
  };
  return { season: { name: SEASON[s]!, list: diverse(shuffle(season, 60), 16) }, place: turn((m) => (m.location ? [m.location] : [])), album: turn((m) => m.albums) };
}
