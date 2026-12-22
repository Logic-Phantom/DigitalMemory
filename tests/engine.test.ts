import { describe, expect, it } from 'vitest';
import { Gaze, HEAD_YAW, type GazeInput } from '../src/engine/gaze';
import { INSIDE, entry, isForest, pathX, scrollOf, scrollToDist, totalScroll } from '../src/engine/layout';
import { Spring, dampingForOvershoot } from '../src/engine/spring';
import { Walker, baseFov } from '../src/engine/walk';

const base: GazeInput = { pathYaw: 0, walking: false, approach: 0, photo: null, inside: 0, pois: [], curios: [], peripheral: null };
const run = (g: Gaze, i: Partial<GazeInput>, sec: number) => {
  let r = g.update({ ...base, ...i }, 1 / 60);
  for (let t = 1; t < sec * 60; t++) r = g.update({ ...base, ...i }, 1 / 60);
  return r;
};

describe('스프링', () => {
  it('머리 스프링은 약 0.3초에 도달하고 약 5% 지나친다', () => {
    const s = new Spring(0, 0.3, dampingForOvershoot(0.05));
    let peak = 0;
    let reach = 0;
    for (let i = 1; i <= 300; i++) {
      s.step(1, 1 / 240);
      if (!reach && s.value >= 1) reach = i / 240;
      peak = Math.max(peak, s.value);
    }
    expect(reach).toBeCloseTo(0.3, 1);
    expect(peak).toBeGreaterThan(1.04);
    expect(peak).toBeLessThan(1.06);
  });
  it('프레임 간격이 달라도 결과가 같다', () => {
    const a = new Spring(0, 0.4, 0.7);
    const b = new Spring(0, 0.4, 0.7);
    for (let i = 0; i < 60; i++) a.step(1, 1 / 120);
    for (let i = 0; i < 10; i++) b.step(1, 1 / 20);
    expect(a.value).toBeCloseTo(b.value, 6);
  });
});

describe('시선', () => {
  it('눈이 먼저 가고 머리가 따라간다', () => {
    const g = new Gaze(() => 0.5);
    run(g, {}, 0.5);
    const r = run(g, { approach: 1, photo: { yaw: 0.4, pitch: 0 } }, 0.1);
    expect(r.focusX).toBeLessThan(-0.1); // 초점이 왼쪽으로 먼저 이동
    expect(r.yaw).toBeLessThan(0.3);
    expect(run(g, { approach: 1, photo: { yaw: 0.4, pitch: 0 } }, 2).yaw).toBeCloseTo(0.4, 2);
  });
  it('머리는 좌우 35도를 넘지 않는다', () => {
    const g = new Gaze(() => 0.5);
    expect(Math.abs(run(g, { approach: 1, photo: { yaw: 2, pitch: 0 } }, 3).yaw)).toBeLessThan(HEAD_YAW * 1.02);
  });
  it('사용자가 보면 우선하고 2초 뒤 자동으로 돌아온다', () => {
    const g = new Gaze(() => 0.5);
    const i = { approach: 1, photo: { yaw: 0.3, pitch: 0 } };
    run(g, i, 1);
    g.look(-0.5, 0);
    expect(run(g, i, 1.5).yaw).toBeCloseTo(-0.5, 1);
    expect(g.mode).toBe('user');
    expect(run(g, i, 4).yaw).toBeCloseTo(0.3, 1);
    expect(g.mode).toBe('photo');
  });
  it('걸을 때만 힐끗 본다', () => {
    const seen = (walking: boolean) => {
      const g = new Gaze(() => 0.5);
      const s = new Set<string>();
      for (let t = 0; t < 600; t++) (g.update({ ...base, walking, curios: [{ yaw: 0.4, pitch: 0.1 }] }, 1 / 60), s.add(g.mode));
      return s.has('glance');
    };
    expect(seen(true)).toBe(true);
    expect(seen(false)).toBe(false);
  });
  it('사진 안에서는 첫 볼 거리(사람)부터 차례로 본다', () => {
    const g = new Gaze(() => 0);
    const pois = [{ yaw: 0.3, pitch: 0 }, { yaw: -0.3, pitch: 0 }];
    expect(run(g, { inside: 1, pois }, 1.8).yaw).toBeCloseTo(0.3, 1);
    expect(run(g, { inside: 1, pois }, 1.5).yaw).toBeCloseTo(-0.3, 1);
  });
});

describe('걷기와 길', () => {
  it('빨리 걸어도 한 프레임 흔들림이 튀지 않는다', () => {
    const w = new Walker();
    let prev = 0;
    let max = 0;
    for (let i = 0; i < 300; i++) {
      const p = w.update(i * 0.3, 1 / 60, 1);
      max = Math.max(max, Math.abs(p.bobY - prev));
      prev = p.bobY;
    }
    expect(max).toBeLessThan(0.007);
  });
  it('흔들림을 끄면 완전히 고정된다', () => {
    const w = new Walker();
    for (let i = 0; i < 100; i++) {
      const p = w.update(i * 0.1, 1 / 60, 0);
      expect(Math.abs(p.bobX) + Math.abs(p.bobY) + Math.abs(p.roll) + Math.abs(p.fovBoost)).toBe(0);
    }
  });
  it('세로 화면에서는 시야각을 넓힌다', () => {
    expect(baseFov(16 / 9)).toBe(60);
    expect(baseFov(9 / 19)).toBeGreaterThan(70);
  });
  it('스크롤 → 거리는 끊김 없이 증가한다', () => {
    let p = -1;
    for (let v = 0; v <= totalScroll(4); v += 0.01) {
      const d = scrollToDist(v, 4);
      expect(d).toBeGreaterThanOrEqual(p);
      if (p >= 0) expect(d - p).toBeLessThan(0.6);
      p = d;
    }
    expect(scrollToDist(scrollOf(2), 4)).toBeGreaterThan(entry(2));
  });
  it('사진 안에는 나무가 없고 길이 곧다', () => {
    for (let l = -8; l <= INSIDE; l++) {
      expect(isForest(entry(1) + l, 3)).toBe(false);
      expect(pathX(entry(1) + l, 3)).toBeCloseTo(0, 6);
    }
    expect(isForest(entry(1) + INSIDE + 10, 3)).toBe(true);
  });
});
