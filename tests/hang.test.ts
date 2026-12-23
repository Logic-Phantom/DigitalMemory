import { describe, expect, it } from 'vitest';
import { CEILING, hang, split } from '../src/engine/hang';

const mix = (n: number) => Array.from({ length: n }, (_, i) => [1.5, 0.67, 1.78, 1, 0.75, 2.6, 0.5][i % 7]!);

describe('전시실에 사진 걸기', () => {
  it('어떤 수를 걸어도 벽을 벗어나거나 서로 겹치지 않는다', () => {
    for (let n = 0; n <= 36; n++) {
      const p = hang(mix(n));
      expect(p.spots).toHaveLength(n);
      p.spots.forEach((s, i) => {
        const half = (s.wall === 'back' ? p.width : p.depth) / 2;
        expect(Math.abs(s.u) + s.w / 2).toBeLessThan(half - 0.1);
        expect(s.y - s.h / 2).toBeGreaterThan(0.2);
        expect(s.y + s.h / 2).toBeLessThan(CEILING - 0.3);
        for (const o of p.spots.slice(i + 1)) if (o.wall === s.wall) expect(Math.abs(o.u - s.u) >= (o.w + s.w) / 2 + 0.1 || Math.abs(o.y - s.y) >= (o.h + s.h) / 2 + 0.1).toBe(true);
      });
    }
  });
  it('사진 비율을 지킨다', () => {
    const r = mix(30);
    hang(r).spots.forEach((s, i) => expect(s.w / s.h).toBeCloseTo(r[i]!));
  });
  it('많으면 비슷한 크기의 방으로 나눈다', () => {
    expect(split(Array.from({ length: 80 }, (_, i) => i)).map((x) => x.length)).toEqual([27, 27, 26]);
    expect(split([])).toEqual([]);
  });
});
