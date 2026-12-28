// 묶음 제안, 다시 보기의 다양성, 사진 종류 짐작
import { describe, expect, it } from 'vitest';
import { diverse, lookBack, overlap, spanTitle, suggestGroups } from '../src/data/moments';
import { blank } from '../src/data/repo';
import type { MemoryRecord } from '../src/data/types';
import { kindOf } from '../src/engine/preset';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const mem = (id: string, capturedAt: number, p: Partial<MemoryRecord> = {}) => blank({ id, capturedAt, ...p });
const trip = [mem('a', at(2024, 7, 1), { location: '강릉' }), mem('b', at(2024, 7, 2), { location: '강릉' }), mem('c', at(2024, 7, 2, 15)), mem('d', at(2024, 7, 3))];

describe('묶음 제안', () => {
  it('이어 찍은 기억만 묶고 제목에는 날짜만 쓴다', () => {
    const s = suggestGroups([...trip, mem('far', at(2024, 9, 1))], []);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ title: '2024년 7월 1일~3일', memoryIds: ['a', 'b', 'c', 'd'] });
    expect(s[0]!.why).toEqual(['이어서 찍은 기억 4개', "장소가 '강릉'인 것 2개"]);
  });
  it('이미 묶었거나 거부한 것은 다시 권하지 않는다', () => {
    const ids = trip.map((m) => m.id);
    expect(suggestGroups(trip, [{ id: 'g', title: '', description: '', memoryIds: ids, createdAt: 0, updatedAt: 0, source: 'user' }])).toEqual([]);
    expect(suggestGroups(trip, [], [ids])).toEqual([]);
    expect(overlap(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3);
  });
  it('세 개 이하이거나 너무 길게 이어지면 권하지 않는다', () => {
    expect(suggestGroups(trip.slice(0, 3), [])).toEqual([]);
    expect(suggestGroups(Array.from({ length: 40 }, (_, i) => mem(`x${i}`, at(2024, 1, 1 + i))), [])).toEqual([]);
  });
  it('해와 달을 넘는 기간', () => {
    expect([spanTitle(at(2024, 7, 1), at(2024, 7, 1, 20)), spanTitle(at(2024, 7, 30), at(2024, 8, 2)), spanTitle(at(2024, 12, 31), at(2025, 1, 1))]).toEqual(['2024년 7월 1일', '2024년 7월 30일~8월 2일', '2024년 12월 31일~2025년 1월 1일']);
  });
});

describe('다시 보기', () => {
  it('하루에 몰아 찍은 사진만 나오지 않는다', () => {
    expect(diverse([...Array.from({ length: 9 }, (_, i) => mem(`s${i}`, at(2024, 7, 1, i))), mem('o', at(2024, 7, 5))], 5).map((m) => m.id)).toEqual(['s0', 's1', 'o']);
  });
  it('지난 해의 같은 계절만, 이미 나온 것은 빼고 고른다', () => {
    const r = lookBack([...trip, mem('w', at(2024, 1, 5)), mem('now', at(2026, 7, 1))], new Date(2026, 6, 10), 3, (l) => l, new Set(['a']));
    expect(r.season).toMatchObject({ name: '여름' });
    expect(r.season.list.map((m) => m.id)).toEqual(['b', 'c', 'd']);
    expect([r.place, r.album]).toEqual([null, null]);
  });
});

describe('사진 종류', () => {
  const W = 40;
  const H = 30;
  const maps = (f: (x: number, y: number) => { man?: boolean; sky?: boolean }) => {
    const alpha = new Uint8Array(W * H * 4);
    const masks = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const r = f(i % W, Math.floor(i / W));
      if (r.man) alpha[i * 4 + 2] = 255;
      if (r.sky) masks[i * 4] = 255;
    }
    return { alpha, masks };
  };
  const kind = (f: Parameters<typeof maps>[0], l?: { label: string; p: number }[]) => kindOf(maps(f), W, H, l);
  it('사람이 있으면 하늘이 넓어도 사람을 먼저 지킨다', () => {
    expect(kind((x, y) => ({ man: x > 15 && x < 24 && y > 8, sky: y < 8 }))).toBe('person');
    expect(kind((x, y) => ({ man: y > 10 && (x % 12) > 5 }))).toBe('group');
  });
  it('뚜렷하지 않으면 덜 움직이는 쪽을 고른다', () => {
    expect(kind((_, y) => ({ sky: y < 10 }))).toBe('land');
    expect(kind(() => ({}))).toBe('plain');
    expect(kind(() => ({}), [{ label: '음식', p: 0.8 }])).toBe('object');
    expect(kind(() => ({}), [{ label: '음식', p: 0.3 }])).toBe('plain');
  });
});
