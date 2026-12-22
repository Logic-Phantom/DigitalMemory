import { describe, expect, it } from 'vitest';
import { dayNumber, pickDaily } from '../src/data/daily';

const pool = Array.from({ length: 34 }, (_, i) => ({ id: `m${i}` }));
const ids = (d: number, n = 8) => pickDaily(pool, n, d).map((m) => m.id);

describe('오늘의 기억', () => {
  it('같은 날에는 같고 다음 날에는 바뀐다', () => {
    expect(ids(20000)).toEqual(ids(20000));
    expect(ids(20001)).not.toEqual(ids(20000));
  });
  it('날마다 정한 수만큼 겹치지 않게 고른다', () => {
    for (let d = 20000; d < 20030; d++) expect(new Set(ids(d)).size).toBe(8);
  });
  it('한 바퀴(5일) 안에 모든 사진이 나온다', () => {
    expect(new Set([0, 1, 2, 3, 4].flatMap((d) => ids(20000 + d))).size).toBe(34);
  });
  it('바퀴가 바뀌면 순서도 새로 섞인다', () => {
    expect(ids(20005)).not.toEqual(ids(20000));
  });
  it('사진이 적거나 전체 보기면 모두 보여 준다', () => {
    expect(pickDaily(pool.slice(0, 5), 8, 1)).toHaveLength(5);
    expect(pickDaily(pool, 0, 1)).toHaveLength(34);
  });
  it('자정에 날짜가 바뀐다', () => {
    expect(dayNumber(new Date(2026, 11, 23, 0, 0)) - dayNumber(new Date(2026, 11, 22, 23, 59))).toBe(1);
  });
});
