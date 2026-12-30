import { describe, expect, it } from 'vitest';
import { CEILING, DOOR, NEAR, hang, parts, split, type Pic, type Plan, type Spot } from '../src/engine/hang';
import { BODY, crosses, route } from '../src/engine/stroll';

const mix = (n: number): Pic[] => Array.from({ length: n }, (_, i) => ({ ratio: [1.5, 0.67, 1.78, 1, 0.75, 2.6, 0.5][i % 7]!, px: [4000, 3000, 640, 2560][i % 4]!, fav: i % 9 === 4 }));
const box = (s: Spot) => ({ w: s.w + s.edge * 2, h: s.h + s.edge * 2 });
/** 사진 앞 1.2m 에 선 자리 */
const stand = (p: Plan, s: Spot) => {
  const f = p.faces[s.face]!;
  const [c, n] = [Math.cos(f.turn), Math.sin(f.turn)];
  return { x: f.x + c * s.u + n * 1.2, z: f.z - n * s.u + c * 1.2 };
};

describe('전시실에 사진 걸기', () => {
  it('몇 장을 걸어도 벽을 벗어나거나 겹치지 않고 문을 가리지 않는다', () => {
    for (const next of [false, true])
      for (let n = 0; n <= 36; n++) {
        const p = hang(mix(n), next);
        expect(p.spots).toHaveLength(n);
        p.spots.forEach((s, i) => {
          const f = p.faces[s.face]!;
          const a = box(s);
          expect(Math.abs(s.u) + a.w / 2).toBeLessThan(f.length / 2 - 0.1);
          // 기대 세운 것만 바닥에 닿는다
          expect(s.y - a.h / 2).toBeGreaterThan(s.lean ? -0.01 : 0.3);
          expect(s.y + a.h / 2).toBeLessThan(Math.min(f.height, CEILING - 0.6));
          if (f.hole) expect(Math.abs(s.u - f.hole.u)).toBeGreaterThan(DOOR.width / 2 + a.w / 2 + 0.2);
          for (const o of p.spots.slice(i + 1)) {
            if (o.face !== s.face) continue;
            const b = box(o);
            expect(Math.abs(o.u - s.u) >= (a.w + b.w) / 2 + NEAR - 1e-6 || Math.abs(o.y - s.y) >= (a.h + b.h) / 2 + NEAR - 1e-6).toBe(true);
          }
        });
      }
  });
  it('사진 비율을 지키고, 작은 원본을 흐려질 만큼 크게 걸지 않는다', () => {
    const l = mix(30);
    hang(l).spots.forEach((s, i) => {
      expect(s.w / s.h).toBeCloseTo(l[i]!.ratio);
      expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(Math.max(0.5, l[i]!.px! / 850) + 1e-6);
    });
  });
  it('크기와 높이, 거는 방식이 제각각이다', () => {
    for (const n of [9, 16, 25, 36]) {
      const { spots } = hang(mix(n));
      const areas = spots.map((s) => s.w * s.h);
      expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(12);
      expect(new Set(spots.map((s) => s.y.toFixed(2))).size).toBeGreaterThan(n * 0.6);
      expect(new Set(spots.map((s) => s.look)).size).toBeGreaterThanOrEqual(3);
      expect(new Set(spots.map((s) => s.rim)).size).toBeGreaterThanOrEqual(3);
    }
  });
  it('같은 사진이면 언제나 같은 자리에 건다', () => {
    expect(hang(mix(20), true)).toEqual(hang(mix(20), true));
  });
  it('즐겨찾기는 무리에서 가장 크게 건다', () => {
    const l: Pic[] = Array.from({ length: 22 }, () => ({ ratio: 1.5, px: 4000 }));
    const at = parts(22);
    const size = Math.max(...at);
    const from = at.slice(0, at.indexOf(size)).reduce((a, b) => a + b, 0);
    l[from + size - 1]!.fav = true;
    const group = hang(l).spots.slice(from, from + size);
    expect(Math.max(...group.map((s) => s.w))).toBe(group.at(-1)!.w);
  });
  it('어느 사진 앞이든 벽과 의자를 뚫지 않고 걸어갈 수 있다', () => {
    for (const n of [1, 6, 14, 22, 30, 36]) {
      const p = hang(mix(n), true);
      const door = { x: 0, z: p.depth / 2 - 0.8 };
      for (const b of p.boxes) for (const d of [door, { x: p.exit!, z: -p.depth / 2 + 0.8 }]) expect(Math.abs(b.x - d.x) > b.w / 2 + BODY || Math.abs(b.z - d.z) > b.d / 2 + BODY).toBe(true);
      for (const s of p.spots) {
        const to = stand(p, s);
        if (p.boxes.some((b) => Math.abs(b.x - to.x) < b.w / 2 + BODY && Math.abs(b.z - to.z) < b.d / 2 + BODY)) continue;
        let at = door;
        for (const q of route(door, to, p.boxes, p)) {
          for (const b of p.boxes) expect(crosses(at, q, b, BODY - 0.01)).toBe(false);
          at = q;
        }
      }
    }
  });
  it('많으면 비슷한 크기의 방으로 나눈다', () => {
    expect(split(Array.from({ length: 80 }, (_, i) => i)).map((x) => x.length)).toEqual([27, 27, 26]);
    expect(split([])).toEqual([]);
    for (let n = 0; n <= 36; n++) expect(parts(n).reduce((a, b) => a + b, 0)).toBe(n);
  });
});
