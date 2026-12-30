import { describe, expect, it } from 'vitest';
import { EYE, hang } from '../src/engine/hang';
import { BODY, Walker, crosses, pushOut, route, vantage, type Point } from '../src/engine/stroll';

const wall = { x: 0, z: 0, w: 4, d: 0.3 };
const free = (p: Point) => p;
function run(w: Walker, keep = free, most = 12) {
  let t = 0;
  let fast = 0;
  let jump = 0;
  const seen: Point[] = [];
  for (; t < most; t += 1 / 60) {
    const [x, z] = [w.x, w.z];
    const on = w.tick(1 / 60, keep);
    const d = Math.hypot(w.x - x, w.z - z);
    jump = Math.max(jump, d);
    fast = Math.max(fast, d * 60);
    seen.push({ x: w.x, z: w.z });
    if (!on) break;
  }
  return { t, fast, jump, seen };
}

describe('걷기', () => {
  it('벽이 가로막으면 돌아가고, 트여 있으면 곧장 간다', () => {
    expect(route({ x: 0, z: 3 }, { x: 5, z: 3 }, [wall])).toHaveLength(1);
    const way = route({ x: 0.4, z: 3 }, { x: 0, z: -3 }, [wall]);
    expect(way.length).toBeGreaterThan(1);
    let at: Point = { x: 0.4, z: 3 };
    for (const p of way) expect(crosses(at, (at = p), wall, BODY - 0.01)).toBe(false);
  });
  it('들어와 서는 자리는 방 안이고, 바로 앞을 벽이 막지 않으며 작품이 보인다', () => {
    for (const n of [1, 3, 7, 14, 22, 29, 36])
      for (const [half, back] of [[0.63, false], [0.28, false], [0.63, true]] as const) {
        const plan = hang(Array.from({ length: n }, (_, i) => ({ ratio: [1.5, 0.67, 1.78, 1, 0.75][i % 5]! })), true);
        const p = vantage(plan, half, back);
        expect(Math.abs(p.x)).toBeLessThan(plan.width / 2 - 0.8);
        expect(Math.abs(p.z)).toBeLessThan(plan.depth / 2 - 0.8);
        const ahead = { x: p.x - Math.sin(p.yaw) * 1.7, z: p.z - Math.cos(p.yaw) * 1.7 };
        expect(plan.boxes.filter((b) => b.kind === 'wall').some((b) => crosses(p, ahead, b, 0))).toBe(false);
        const seen = plan.spots.filter((s) => {
          const f = plan.faces[s.face]!;
          const [nx, nz] = [Math.sin(f.turn), Math.cos(f.turn)];
          const at = { x: f.x + nz * s.u + nx * 0.03, z: f.z - nx * s.u + nz * 0.03 };
          const [dx, dz] = [at.x - p.x, at.z - p.z];
          const off = Math.atan2(-dx, -dz) - p.yaw;
          return nx * dx + nz * dz < 0 && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < half && !plan.boxes.some((b) => b.kind === 'wall' && crosses(p, at, b, 0));
        });
        expect(seen.length).toBeGreaterThanOrEqual(n > 7 && half > 0.5 ? 4 : 1);
      }
  });
  it('목적지에 멈추고 그곳을 바라본다. 도중에 벽을 뚫거나 뛰지 않는다', () => {
    const w = new Walker();
    w.place({ x: 0.4, z: 3, yaw: 0 });
    w.go({ points: route({ x: 0.4, z: 3 }, { x: 0, z: -3 }, [wall]), look: { x: 0, y: 1.6, z: -5 }, yaw: 0, pitch: -0.05, y: 1.5 });
    const r = run(w);
    expect([w.x, w.z, w.eye.y, w.eye.pitch]).toEqual([expect.closeTo(0, 1), expect.closeTo(-3, 1), expect.closeTo(1.5, 1), expect.closeTo(-0.05, 1)]);
    expect(Math.abs(w.eye.yaw)).toBeLessThan(0.03);
    expect(r.t).toBeLessThan(9);
    expect(r.fast).toBeLessThan(3.4);
    for (const p of r.seen) expect(Math.abs(p.x) > wall.w / 2 || Math.abs(p.z) > wall.d / 2 + 0.1).toBe(true);
  });
  it('걷는 동안에만 몸이 오르내리고, 멈추면 눈높이로 돌아온다', () => {
    const w = new Walker();
    w.place({ x: 0, z: 0, yaw: 0 });
    w.nudge(2);
    let far = 0;
    for (let i = 0; i < 400 && w.tick(1 / 60, free); i++) far = Math.max(far, Math.abs(w.eye.y - EYE));
    expect(w.z).toBeCloseTo(-2 * (2.8 / 7.2), 0);
    expect(far).toBeGreaterThan(0.002);
    for (let i = 0; i < 120; i++) w.tick(1 / 60, free);
    expect(w.eye.y).toBeCloseTo(EYE, 3);
  });
  it('누르고 있는 동안 걷고 놓으면 멈춘다. 벽에서는 미끄러진다', () => {
    const w = new Walker();
    w.place({ x: 0, z: 1.2, yaw: 0.5 });
    w.held.go = 1;
    const keep = (p: Point) => pushOut(p, [wall]);
    for (let i = 0; i < 90; i++) {
      w.tick(1 / 60, keep);
      expect(Math.abs(w.x) >= wall.w / 2 + BODY - 1e-6 || Math.abs(w.z) >= wall.d / 2 + BODY - 1e-6).toBe(true);
    }
    expect(w.x).toBeLessThan(-0.6);
    w.held.go = 0;
    expect(run(w, keep).t).toBeLessThan(2.5);
  });
  it('움직임 줄이기를 켜면 바로 그 자리에 선다', () => {
    const w = new Walker(true);
    w.place({ x: 0, z: 3, yaw: 0 });
    w.go({ points: [{ x: 1, z: -3 }], yaw: 1, pitch: 0, y: 1.6 });
    expect([w.x, w.z, w.eye.yaw, w.walking]).toEqual([1, -3, 1, false]);
    expect(w.tick(1 / 60, free)).toBe(false);
  });
  it('반 바퀴를 넘게 돌지 않는다', () => {
    const w = new Walker();
    w.place({ x: 0, z: 0, yaw: 3 });
    w.go({ points: [{ x: 0, z: 1 }], look: { x: 0, y: 1.6, z: 4 }, yaw: -3, pitch: 0, y: 1.6 });
    run(w);
    expect(w.heading).toBeCloseTo(Math.PI * 2 - 3, 1);
  });
});
