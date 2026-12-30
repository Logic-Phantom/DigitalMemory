// 사람처럼 걷기. 가구와 벽을 돌아가는 길을 찾고, 천천히 발을 떼어 멈출 자리 앞에서 느려지며, 볼 것을 먼저 바라보고 다가간다.
// Three.js 없이 테스트할 수 있다.
import { EYE, type Plan } from './hang';
import { Spring, clamp } from './spring';

export interface Point {
  x: number;
  z: number;
}
export interface Rect extends Point {
  w: number;
  d: number;
}
/** 몸의 반지름 */
export const BODY = 0.36;
/** 벽에서 이만큼 떨어져 걷는다 */
export const MARGIN = 0.7;

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const within = (p: Point, r: Rect, m: number) => Math.abs(p.x - r.x) < r.w / 2 + m && Math.abs(p.z - r.z) < r.d / 2 + m;

/** 두 점을 잇는 직선이 상자를 지나는가 */
export function crosses(a: Point, b: Point, r: Rect, m: number): boolean {
  let [t0, t1] = [0, 1];
  for (const [p, d, c, half] of [[a.x, b.x - a.x, r.x, r.w / 2 + m], [a.z, b.z - a.z, r.z, r.d / 2 + m]] as const) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p - c) >= half) return false;
      continue;
    }
    const [u, v] = [(c - half - p) / d, (c + half - p) / d];
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 < t1;
}

/** 상자 안에 들어가면 가까운 쪽으로 밀어낸다 */
export function pushOut(p: Point, boxes: Rect[], m = BODY): Point {
  let { x, z } = p;
  for (const r of boxes) {
    if (!within({ x, z }, r, m)) continue;
    const dx = r.w / 2 + m - Math.abs(x - r.x);
    const dz = r.d / 2 + m - Math.abs(z - r.z);
    if (dx < dz) x += (x >= r.x ? 1 : -1) * dx;
    else z += (z >= r.z ? 1 : -1) * dz;
  }
  return { x, z };
}

/**
 * 문으로 들어와 처음 멈춰 서서 방을 둘러볼 자리와 방향(방 좌표). 작품이 여럿 보이고 코앞을 벽이 막지 않는 곳을 고른다
 * @param half 화면 좌우 시야의 절반(라디안) @param back 안쪽 문으로 들어왔을 때
 */
export function vantage(plan: Plan, half: number, back = false): Point & { yaw: number } {
  const [W, D] = [plan.width / 2, plan.depth / 2];
  const walls = plan.boxes.filter((b) => b.kind === 'wall');
  const door = back ? (plan.exit ?? 0) : 0;
  const z = back ? -D + 1.5 : D - 1.05;
  const ahead = back ? Math.PI : 0;
  const works = plan.spots.map((s) => {
    const f = plan.faces[s.face]!;
    const [nx, nz] = [Math.sin(f.turn), Math.cos(f.turn)];
    return { x: f.x + nz * s.u + nx * 0.03, z: f.z - nx * s.u + nz * 0.03, nx, nz, area: s.w * s.h };
  });
  let best = { x: door, z, yaw: ahead };
  let most = -Infinity;
  let empty = true;
  for (let i = -8; i <= 8; i++) {
    const p = { x: door + i * 0.45, z };
    if (Math.abs(p.x) > W - 0.9 || plan.boxes.some((b) => within(p, b, BODY + 0.25))) continue;
    const seen = works.flatMap((s) => {
      const [dx, dz] = [s.x - p.x, s.z - p.z];
      const far = Math.hypot(dx, dz);
      const face = -(s.nx * dx + s.nz * dz) / far;
      return face < 0.2 || far < 1.6 || walls.some((b) => crosses(p, s, b, 0)) ? [] : [{ at: Math.atan2(-dx, -dz), v: Math.min(0.1, (s.area * face) / (far * far)) + 0.014 }];
    });
    for (let k = -11; k <= 11; k++) {
      const yaw = ahead + k * 0.1;
      let v = -0.012 * Math.abs(i * 0.45);
      let n = 0;
      for (const s of seen) {
        const off = Math.abs(wrap(s.at - yaw)) / half;
        if (off < 0.9) [v, n] = [v + s.v * (1 - 0.35 * off * off), n + 1];
      }
      // 가까이에서 막는 것이 많을수록 나쁘고, 깊이 트일수록 좋다
      for (let j = -4; j <= 4; j++) {
        const a = yaw + (j / 4) * half * 0.95;
        const [dx, dz] = [-Math.sin(a), -Math.cos(a)];
        const open = [1, 2, 3, 4.4, 5.8, 7.2].filter((d) => {
          const q = { x: p.x + dx * d, z: p.z + dz * d };
          return Math.abs(q.x) < W && Math.abs(q.z) < D && !walls.some((b) => crosses(p, q, b, 0));
        }).length;
        v -= (6 - open) * 0.009;
      }
      if (v > most) [most, best, empty] = [v, { ...p, yaw }, !n];
    }
  }
  // 작품이 모두 등 뒤의 벽에 있으면 방을 가로질러 가서 돌아본다
  return back && empty && works.length ? vantage(plan, half) : best;
}

/** 상자를 돌아가는 가장 짧은 길. 출발점은 빼고 도착점까지 */
export function route(a: Point, b: Point, boxes: Rect[], room?: { width: number; depth: number }): Point[] {
  const clear = (p: Point, q: Point) => !boxes.some((r) => crosses(p, q, r, BODY));
  if (clear(a, b)) return [b];
  const pad = BODY + 0.1;
  const nodes: Point[] = [a, b];
  for (const r of boxes)
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const p = { x: r.x + sx * (r.w / 2 + pad), z: r.z + sz * (r.d / 2 + pad) };
      if (room && (Math.abs(p.x) > room.width / 2 - BODY || Math.abs(p.z) > room.depth / 2 - BODY)) continue;
      if (!boxes.some((o) => within(p, o, BODY))) nodes.push(p);
    }
  const dist = nodes.map((_, i) => (i ? Infinity : 0));
  const prev = nodes.map(() => 0);
  const done = new Set<number>();
  for (;;) {
    let k = -1;
    dist.forEach((d, i) => !done.has(i) && d < Infinity && (k < 0 || d < dist[k]!) && (k = i));
    if (k < 0 || k === 1) break;
    done.add(k);
    nodes.forEach((p, i) => {
      if (done.has(i) || !clear(nodes[k]!, p)) return;
      const d = dist[k]! + Math.hypot(p.x - nodes[k]!.x, p.z - nodes[k]!.z);
      if (d < dist[i]!) [dist[i], prev[i]] = [d, k];
    });
  }
  // 돌아갈 틈이 없으면 곧장 간다. 갇힌 채 멈추는 것보다 낫다
  if (dist[1] === Infinity) return [b];
  const out: Point[] = [];
  for (let k = 1; k; k = prev[k]!) out.unshift(nodes[k]!);
  return out;
}

export interface Trip {
  points: Point[];
  /** 걷는 동안 바라볼 곳. 없으면 보던 방향을 지킨다 */
  look?: { x: number; y: number; z: number };
  /** 도착해서 볼 방향 */
  yaw: number;
  pitch: number;
  y: number;
  /** 가장 빠를 때의 속도(m/s) */
  pace?: number;
  /** 속도 줄이지 않고 끝까지 간다. 사진 속으로 들어갈 때 쓴다 */
  dive?: boolean;
}
const STRIDE = 0.74;
const PUSH = 3.6;

export class Walker {
  x = 0;
  z = 0;
  /** 화면에 쓰는 값. 걸음에 따라 아주 조금 오르내린다 */
  eye = { x: 0, y: EYE, z: 0, yaw: 0, pitch: 0, roll: 0 };
  private y = new Spring(EYE, 0.8);
  private yaw = new Spring(0, 0.95);
  private pitch = new Spring(0, 0.95);
  private vx = 0;
  private vz = 0;
  private turn = 0;
  private tilt = 0;
  private trip: (Trip & { legs: number[]; total: number; s: number; v: number; pace: number }) | null = null;
  private px = new Spring(0, 0.42);
  private pz = new Spring(0, 0.42);
  private step = 0;
  private sway = 0;
  /** 누르고 있는 방향. 앞이 +, 왼쪽으로 도는 쪽이 + */
  held = { go: 0, turn: 0 };

  constructor(private calm = false) {}

  get heading() {
    return this.yaw.value;
  }
  get tilted() {
    return this.pitch.value;
  }
  get walking() {
    return this.trip !== null;
  }
  /** 남은 거리 */
  get left() {
    return this.trip ? this.trip.total - this.trip.s : 0;
  }
  get speed() {
    return this.trip ? this.trip.v : Math.hypot(this.vx, this.vz);
  }

  place(p: Point & { yaw: number; pitch?: number; y?: number }) {
    this.stop();
    [this.x, this.z] = [p.x, p.z];
    this.yaw.snap(p.yaw);
    this.pitch.snap(p.pitch ?? 0);
    this.y.snap(p.y ?? EYE);
    this.turn = p.yaw;
    this.tilt = p.pitch ?? 0;
    this.sway = 0;
    this.show();
  }
  stop() {
    this.trip = null;
    this.vx = this.vz = 0;
  }
  go(t: Trip) {
    if (this.calm) return this.place({ ...t.points.at(-1)!, yaw: t.yaw, pitch: t.pitch, y: t.y });
    let [x, z] = [this.x, this.z];
    const legs = t.points.map((p) => {
      const d = Math.hypot(p.x - x, p.z - z);
      [x, z] = [p.x, p.z];
      return d;
    });
    const total = legs.reduce((a, b) => a + b, 0);
    const v = this.speed;
    this.trip = { ...t, points: [{ x: this.x, z: this.z }, ...t.points], legs, total, s: 0, v: Math.min(v, 1.2), pace: t.pace ?? clamp(0.9 + total * 0.3, 1.1, 2.9) };
    this.px.snap(this.x);
    this.pz.snap(this.z);
    this.px.velocity = this.vx;
    this.pz.velocity = this.vz;
    this.vx = this.vz = 0;
    // 가까운 쪽으로 돈다
    this.turn = this.yaw.value + wrap(t.yaw - this.yaw.value);
    this.tilt = t.pitch;
  }
  /** 보는 방향을 돌린다. 걷던 길은 멈춘다 */
  gaze(yaw: number, pitch: number) {
    this.leave();
    this.turn += yaw;
    this.tilt = clamp(this.tilt + pitch, -0.62, 0.62);
    if (this.calm) this.yaw.snap(this.turn), this.pitch.snap(this.tilt), this.show();
  }
  /** 앞으로(+) 뒤로(-) m 미터쯤 미끄러지듯 걷는다 */
  nudge(m: number) {
    this.leave();
    if (this.calm) {
      this.x -= Math.sin(this.yaw.value) * m;
      this.z -= Math.cos(this.yaw.value) * m;
      return this.show();
    }
    const v = clamp(this.speed + Math.abs(m) * PUSH, 0, 2.8) * Math.sign(m);
    this.vx = -Math.sin(this.yaw.value) * v;
    this.vz = -Math.cos(this.yaw.value) * v;
  }
  private leave() {
    if (!this.trip) return;
    this.vx = this.px.velocity * 0.5;
    this.vz = this.pz.velocity * 0.5;
    this.trip = null;
    this.turn = this.yaw.value;
    this.tilt = 0;
  }

  private along(s: number): Point {
    const t = this.trip!;
    for (let i = 0; i < t.legs.length; i++) {
      if (s <= t.legs[i]! || i === t.legs.length - 1) {
        const k = clamp(s / Math.max(1e-6, t.legs[i]!), 0, 1);
        const [a, b] = [t.points[i]!, t.points[i + 1]!];
        return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
      }
      s -= t.legs[i]!;
    }
    return t.points.at(-1)!;
  }

  /** @param keep 벽과 가구에 부딪히지 않는 자리로 고쳐 준다 @returns 아직 움직이는가 */
  tick(dt: number, keep: (p: Point) => Point): boolean {
    const t = this.trip;
    let v: number;
    if (t) {
      const left = t.total - t.s;
      t.v = Math.min(t.v + 2.3 * dt, t.pace, t.dive ? t.pace : Math.sqrt(2 * 1.7 * left) + 0.02);
      t.s = Math.min(t.total, t.s + t.v * dt);
      const p = this.along(t.s);
      const [ox, oz] = [this.x, this.z];
      this.x = this.px.step(p.x, dt);
      this.z = this.pz.step(p.z, dt);
      v = Math.hypot(this.x - ox, this.z - oz) / Math.max(dt, 1e-4);
      if (t.look) {
        // 모퉁이를 돌기 전에는 갈 곳을, 마지막 직선에서는 볼 것을 본다
        const last = t.s >= t.total - t.legs.at(-1)! - 0.5;
        const q = last ? t.look : this.along(t.s + 1.5);
        const [dx, dz] = [q.x - this.x, q.z - this.z];
        const near = clamp((left - 0.15) / 0.8, 0, 1);
        const to = Math.hypot(dx, dz) > 0.25 ? Math.atan2(-dx, -dz) : t.yaw;
        const at = this.yaw.value + wrap(to - this.yaw.value);
        this.turn = at + wrap(t.yaw - at) * (1 - near);
        this.tilt = t.pitch;
      }
      this.y.step(t.y, dt);
      if (t.s >= t.total && v < 0.012 && Math.abs(wrap(this.turn - this.yaw.value)) < 0.002 && Math.abs(this.y.velocity) < 0.004) {
        this.trip = null;
        this.turn = this.yaw.value;
      }
    } else {
      const [fx, fz] = [-Math.sin(this.yaw.value), -Math.cos(this.yaw.value)];
      if (this.held.turn) this.turn += this.held.turn * 1.5 * dt;
      if (this.held.go) {
        const k = 1 - Math.exp(-dt * 7);
        this.vx += (fx * this.held.go * 1.75 - this.vx) * k;
        this.vz += (fz * this.held.go * 1.75 - this.vz) * k;
      } else {
        const k = Math.exp(-dt * PUSH);
        this.vx *= k;
        this.vz *= k;
      }
      const p = keep({ x: this.x + this.vx * dt, z: this.z + this.vz * dt });
      v = Math.hypot(p.x - this.x, p.z - this.z) / Math.max(dt, 1e-4);
      [this.x, this.z] = [p.x, p.z];
      this.y.step(EYE, dt);
    }
    // 끌어서 볼 때는 손을 바로 따라가고, 걸으며 볼 때는 고개를 천천히 돌린다
    this.yaw.response = this.pitch.response = t ? 0.95 : 0.2;
    this.yaw.step(this.turn, dt);
    this.pitch.step(this.tilt, dt);
    this.step += (v * dt * Math.PI) / STRIDE;
    this.sway += (clamp(v / 1.5, 0, 1) - this.sway) * (1 - Math.exp(-dt * 5));
    this.show();
    return Boolean(this.trip || this.held.go || this.held.turn || v > 0.01 || Math.abs(this.yaw.value - this.turn) > 5e-4 || Math.abs(this.pitch.value - this.tilt) > 5e-4 || Math.abs(this.y.velocity) > 0.002);
  }
  private show() {
    const a = this.calm ? 0 : this.sway;
    const side = Math.cos(this.step) * 0.011 * a;
    const yaw = this.yaw.value;
    this.eye.x = this.x + Math.cos(yaw) * side;
    this.eye.z = this.z - Math.sin(yaw) * side;
    this.eye.y = this.y.value + (Math.abs(Math.sin(this.step)) - 0.5) * 0.02 * a;
    this.eye.yaw = yaw;
    this.eye.pitch = this.pitch.value + Math.sin(this.step * 2) * 0.0011 * a;
    this.eye.roll = Math.cos(this.step) * 0.0018 * a;
  }
}
