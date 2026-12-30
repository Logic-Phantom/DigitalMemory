// 내 사진을 건 전시실. 문을 열고 들어와 사람의 눈높이로 걸으며, 옆 방으로는 문을 지나 간다.
// 빛은 방을 지을 때 한 번 굽고(bake.ts), 멈춰 있을 때는 그리지 않아 내장 그래픽에서도 가볍다.
import * as THREE from 'three';
import { Baker } from './bake';
import { DAY, Foyer, GLARE, stand } from './foyer';
import { Hall, drop, type Frame, type Piece } from './hall';
import { DOOR, EYE, hang, type Plan } from './hang';
import { Door } from './joinery';
import { makeMatter, type Matter } from './matter';
import { Spring, clamp, smoothstep } from './spring';
import { Bin, Stage } from './stage';
import { BODY, MARGIN, Walker, crosses, pushOut, route, vantage, type Point } from './stroll';

export type { Piece } from './hall';
export interface Room {
  label: string;
  pieces: Piece[];
}
interface Probe {
  cube: THREE.CubeTexture;
  env: THREE.Texture;
  dispose(): void;
}
interface Built {
  hall: Hall;
  plan: Plan;
  key: string;
  /** 방 가운데의 월드 좌표 */
  x: number;
  z: number;
  probe: Probe | null;
  /** 사진이 다 걸린 뒤에 다시 찍었는지 */
  settled: boolean;
}
/** 문 하나. 번호는 그 문으로 들어가는 방 */
interface Gate {
  door: Door;
  bin: Bin;
  x: number;
  z: number;
  l: Spring;
  r: Spring;
  want: number;
}
const OPEN = 1.52;
/** 세로 화면에서는 아래쪽을 설명 카드가 가리므로 앞에 선 사진을 화면의 이만큼 위로 올린다 */
const LIFT = 0.15;
/** 크게 읽어 둘 사진의 수. 넘으면 오래전에 본 것부터 작은 것으로 되돌린다 */
const SHARP = 6;

export class Gallery {
  onFocus: (id: string | null, room: number) => void = () => {};
  onOpen: (id: string) => void = () => {};
  /** 사진이 화면을 가득 채울 만큼 다가간 뒤에 부른다 */
  onEnter: (id: string) => void = () => {};
  private stage: Stage;
  private baker: Baker;
  private matter: Matter;
  private walker: Walker;
  private rooms: Room[] = [];
  private room = -1;
  private built = new Map<number, Built>();
  private gates = new Map<number, Gate>();
  private focus = -1;
  private diving = false;
  /** 문을 지나 옆 방으로 가는 중 */
  private trip: { to: number; gate: number; ahead: boolean } | null = null;
  private intro: { gate: Gate; foyer: Foyer; probe: Probe; t: number; far: number; shift: { x: number; y: number }; inside: () => void; went: boolean } | null = null;
  private lift = new Spring(0, 0.8);
  private raf = 0;
  private last = 0;
  private swap = 0;
  private idle = 0;
  private loading = 0;
  private count = 0;
  private dead = false;
  private lost = false;
  private coarse = matchMedia('(pointer: coarse)').matches;
  private ro: ResizeObserver;
  private ctl = new AbortController();
  private ray = new THREE.Raycaster();

  /** @param arrive 문 앞에서 시작한다. ready() 를 기다린 뒤 open() 을 부르면 문이 열린다 */
  constructor(private el: HTMLCanvasElement, private still: boolean, private arrive = false) {
    this.stage = new Stage(el);
    this.baker = new Baker(this.stage.renderer);
    this.matter = makeMatter(this.stage.renderer);
    this.walker = new Walker(still);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.input();
  }
  private get here() {
    return this.built.get(this.room);
  }
  private get frames(): Frame[] {
    return this.here?.hall.frames ?? [];
  }
  private key = (i: number) => `${this.rooms[i]?.label ?? ''}|${i + 1 < this.rooms.length}|${this.rooms[i]?.pieces.map((p) => `${p.id}${p.fav ? '*' : ''}`).join() ?? ''}`;

  /** @param at 이 기억이 걸린 방에서 그 앞에 선다 */
  setRooms(rooms: Room[], at?: string) {
    const before = this.rooms[this.room]?.label;
    this.rooms = rooms;
    let i = at ? rooms.findIndex((r) => r.pieces.some((p) => p.id === at)) : -1;
    if (i < 0) i = Math.max(0, rooms.findIndex((r) => r.label === before));
    const same = this.here?.key === this.key(i) && this.room === i;
    if (!same) {
      this.raze();
      this.settle(i);
    } else for (const [k, b] of this.built) if (b.key !== this.key(k)) this.demolish(k);
    const f = at ? this.frames.findIndex((x) => x.piece.id === at) : -1;
    if (this.arrive && !this.still && !same) {
      this.arrive = false;
      this.wait();
    } else if (f >= 0) {
      if (!same) this.jump(f);
      else if (this.focus !== f) this.look(f);
    } else if (!same) this.enter(true);
    this.wake();
  }

  // ---------- 방 짓고 헐기 ----------
  private build(i: number, x: number, z: number): Built {
    const old = this.built.get(i);
    if (old?.key === this.key(i)) return old;
    if (old) this.demolish(i);
    const pieces = this.rooms[i]?.pieces ?? [];
    const plan = hang(pieces.map((p) => ({ ratio: p.ratio, px: p.px, fav: p.fav })), i + 1 < this.rooms.length);
    const hall = new Hall(this.baker, this.matter, plan, pieces, this.coarse ? 64 : 104);
    hall.group.position.set(x, 0, z);
    this.stage.world.add(hall.group);
    const b: Built = { hall, plan, key: this.key(i), x, z, probe: null, settled: false };
    this.built.set(i, b);
    hall.frames.forEach((f) => void this.fill(b, f, false));
    return b;
  }
  /** 지금 있는 방으로 삼고, 문을 단다 */
  private settle(i: number) {
    const b = this.build(i, 0, 0);
    this.room = i;
    this.hinge(i, b.x, b.z + b.plan.depth / 2);
    if (b.plan.exit !== null) this.hinge(i + 1, b.x + b.plan.exit, b.z - b.plan.depth / 2 - DOOR.thick);
    this.photograph(b);
  }
  private hinge(k: number, x: number, z: number): Gate {
    const old = this.gates.get(k);
    if (old && Math.hypot(old.x - x, old.z - z) < 0.01) return old;
    if (old) this.unhinge(k);
    const bin = new Bin();
    const door = new Door(bin, this.matter);
    door.group.position.set(x, 0, z);
    this.stage.world.add(door.group);
    const g: Gate = { door, bin, x, z, l: new Spring(0, 1.7), r: new Spring(0, 1.85), want: 0 };
    this.gates.set(k, g);
    return g;
  }
  private unhinge(k: number) {
    const g = this.gates.get(k);
    g?.door.group.removeFromParent();
    g?.bin.empty();
    this.gates.delete(k);
  }
  private demolish(i: number) {
    const b = this.built.get(i);
    if (!b) return;
    this.built.delete(i);
    b.probe?.dispose();
    b.hall.dispose();
  }
  private raze() {
    this.focus = -1;
    this.diving = false;
    this.trip = null;
    this.endIntro();
    for (const i of [...this.built.keys()]) this.demolish(i);
    for (const k of [...this.gates.keys()]) this.unhinge(k);
  }
  /** 방 가운데에서 사방을 찍어 유리와 금속에 비치게 한다 */
  private photograph(b: Built) {
    const shown = [...this.built.values()].map((x) => [x, x.hall.group.visible] as const);
    for (const [x] of shown) x.hall.group.visible = x === b;
    b.probe?.dispose();
    b.probe = this.stage.capture(b.hall.eye.clone().add(b.hall.group.position));
    for (const [x, v] of shown) x.hall.group.visible = v;
    b.hall.light(b.probe.env, b.probe.cube);
    // 문 앞에서 열 문만 바깥 방의 빛을 받는다
    if (b === this.here) for (const g of this.gates.values()) if (g !== this.intro?.gate) g.door.light(b.probe.env);
  }

  // ---------- 문 앞에서 시작하기 ----------
  private wait() {
    const g = this.gates.get(this.room)!;
    const foyer = new Foyer(this.baker, this.matter);
    foyer.group.position.add(g.door.group.position);
    this.stage.world.add(foyer.group);
    const b = this.here!;
    b.hall.group.visible = false;
    const probe = this.stage.capture(new THREE.Vector3(g.x + 0.4, 1.6, g.z + 3.4));
    b.hall.group.visible = true;
    g.door.light(probe.env, 1);
    g.door.wash(foyer.lamps);
    g.door.gap(1);
    const s = stand(this.stage.camera.aspect);
    this.walker.place({ x: g.x, z: g.z + s.z, yaw: 0, y: s.y });
    this.stage.shift = s.shift;
    this.stage.aim();
    this.stage.exposure = GLARE;
    foyer.leak(0, 0, DAY, g.door.group.position);
    this.intro = { gate: g, foyer, probe, t: -1, far: s.z, shift: s.shift, inside: () => {}, went: false };
    this.onFocus(null, this.room);
  }
  /** 문을 열었을 때 보일 사진이 걸릴 때까지. 오래 걸리면 기다리지 않는다 */
  async ready(most = 2600) {
    const end = performance.now() + most;
    while (this.loading > 0 && performance.now() < end && !this.dead) await new Promise((ok) => setTimeout(ok, 40));
    if (this.dead) return;
    if (this.here) this.photograph(this.here);
    this.stage.tune();
    this.stage.render();
  }
  /** 문을 열고 걸어 들어간다. 문을 지나면 끝난다 */
  open(): Promise<void> {
    const it = this.intro;
    if (!it) return Promise.resolve();
    it.t = 0;
    this.wake();
    return new Promise((ok) => (it.inside = ok));
  }
  private tell(dt: number) {
    const it = this.intro;
    if (!it || it.t < 0) return;
    const g = it.gate;
    it.t += dt;
    // 빗장이 풀리며 문이 살짝 튀고, 무거운 문이 천천히 열린다
    if (it.t > 0.12) g.want = 0.012;
    if (it.t > 0.5) g.want = OPEN;
    if (it.t > 1.15 && !it.went) {
      it.went = true;
      this.enter(false, [{ x: g.x, z: g.z + 0.2 }, { x: g.x, z: g.z - 1.1 }], 1.75);
    }
    const gone = clamp(1 - (this.walker.z - g.z) / it.far, 0, 1);
    const k = 1 - smoothstep(0, 0.62, gone);
    this.stage.shift = { x: it.shift.x * k, y: it.shift.y * k };
    this.stage.aim();
    // 밝은 방으로 들어서며 눈이 빛에 익숙해진다
    this.stage.exposure = 1 + (GLARE - 1) * (1 - smoothstep(0.55, 1.05, gone));
    const wide = clamp(g.l.value / OPEN, 0, 1);
    g.door.light(it.probe.env, 1 + 0.5 * wide);
    g.door.gap(1 - smoothstep(0, 0.15, wide));
    it.foyer.leak(g.l.value, g.r.value, DAY, g.door.group.position);
    if (this.walker.z < g.z - 0.35) {
      it.inside();
      it.inside = () => {};
      // 문짝이 등 뒤로 간 다음에 바꿔야 밝기가 튀는 것이 보이지 않는다
      const done = this.there;
      if ((done || this.walker.z < g.z - 1) && this.here?.probe) g.door.light(this.here.probe.env);
      if (done || this.walker.z < g.z - 1.15) g.want = 0;
      if (g.want === 0 && Math.abs(g.l.value) < 0.004) this.endIntro();
    }
  }
  /** 갈 곳에 거의 닿았는가. 고개를 마저 돌리는 동안은 기다리지 않는다 */
  private get there() {
    return this.walker.left < 0.08;
  }
  /** 문을 지나 멈춰 설 때까지. 그 뒤에는 문이 닫히는 중이어도 움직일 수 있다 */
  private get arriving() {
    return this.intro !== null && !(this.intro.went && this.there);
  }
  private endIntro() {
    const it = this.intro;
    if (!it) return;
    this.intro = null;
    this.lift.snap(0);
    it.inside();
    it.foyer.dispose();
    it.probe.dispose();
    this.stage.shift = { x: 0, y: 0 };
    this.stage.exposure = 1;
    this.stage.aim();
    for (const g of this.gates.values()) {
      if (this.here?.probe) g.door.light(this.here.probe.env);
      g.door.wash(null);
      g.door.gap(0);
    }
  }

  // ---------- 움직임 ----------
  private get lens() {
    return Math.tan((this.stage.camera.fov * Math.PI) / 360);
  }
  private boxes(b: Built) {
    return b.plan.boxes.map((o) => ({ ...o, x: o.x + b.x, z: o.z + b.z }));
  }
  /** 방 안에서 a 에서 b 까지 가는 길(월드 좌표) */
  private way(b: Built, from: Point, to: Point): Point[] {
    const off = (p: Point, s: 1 | -1) => ({ x: p.x + s * b.x, z: p.z + s * b.z });
    return route(off(from, -1), off(to, -1), b.plan.boxes, b.plan).map((p) => off(p, 1));
  }
  private keep = (p: Point): Point => {
    const b = this.here;
    if (!b) return p;
    // 이미 벽 가까이 선 자리에서는 더 다가가지만 못하게 한다. 끌어당기면 멈춘 뒤에 화면이 튄다
    const w = Math.max(b.plan.width / 2 - MARGIN, Math.abs(this.walker.x - b.x));
    const d = Math.max(b.plan.depth / 2 - MARGIN, Math.abs(this.walker.z - b.z));
    const q = pushOut({ x: clamp(p.x - b.x, -w, w), z: clamp(p.z - b.z, -d, d) }, b.plan.boxes);
    return { x: q.x + b.x, z: q.z + b.z };
  };
  /** 들어와서 방을 둘러보는 자리. back 이면 안쪽 문으로 들어왔을 때 */
  private view(b: Built, back = false) {
    const p = vantage(b.plan, Math.atan(this.lens * this.stage.camera.aspect), back);
    return { x: b.x + p.x, z: b.z + p.z, yaw: p.yaw, y: EYE, pitch: 0.012 };
  }
  private enter(now: boolean, first: Point[] = [], pace?: number) {
    const b = this.here;
    if (!b) return;
    this.unfocus(false);
    const v = this.view(b);
    this.onFocus(null, this.room);
    // 문에서 몇 걸음 들어선다
    if (now) this.walker.place({ ...v, x: b.x + (v.x - b.x) * 0.72, z: v.z + 0.3, yaw: v.yaw * 0.72 });
    const from = first.at(-1) ?? this.walker;
    this.walker.go({ points: [...first, ...this.way(b, from, v)], look: { x: v.x - Math.sin(v.yaw) * 6, y: EYE, z: v.z - Math.cos(v.yaw) * 6 }, yaw: v.yaw, pitch: v.pitch, y: v.y, pace: pace ?? (now ? 0.85 : undefined) });
  }
  /** 이 사진을 바라보고 설 자리 */
  private before(b: Built, f: Frame) {
    const { w, h, edge } = f.spot;
    const at = f.at.clone().add(b.hall.group.position);
    const flat = new THREE.Vector3(f.out.x, 0, f.out.z).normalize();
    const best = clamp(Math.max((h / 2 + edge + 0.16) / this.lens / 0.86, (w / 2 + edge + 0.16) / this.lens / this.stage.camera.aspect / 0.92), 0.75, 6);
    let d = best;
    // 가구가 있거나 방이 좁으면 설 수 있는 데까지 다가선다
    for (; d > 0.72; d -= 0.06) {
      const p = { x: at.x + flat.x * d, z: at.z + flat.z * d };
      const q = this.keepIn(b, p);
      if (Math.hypot(q.x - p.x, q.z - p.z) < 0.01 && !this.boxes(b).some((o) => crosses({ x: at.x + flat.x * 0.3, z: at.z + flat.z * 0.3 }, p, o, 0))) break;
    }
    const y = clamp(EYE + (at.y - EYE) * 0.7, 0.95, 2.1);
    return { x: at.x + flat.x * d, z: at.z + flat.z * d, y, yaw: Math.atan2(flat.x, flat.z), pitch: Math.atan2(at.y - y, d), at };
  }
  private keepIn(b: Built, p: Point): Point {
    const [w, d] = [b.plan.width / 2 - BODY - 0.1, b.plan.depth / 2 - BODY - 0.1];
    const q = pushOut({ x: clamp(p.x - b.x, -w, w), z: clamp(p.z - b.z, -d, d) }, b.plan.boxes);
    return { x: q.x + b.x, z: q.z + b.z };
  }
  /** 걷지 않고 바로 그 앞에 선다 */
  private jump(i: number) {
    const b = this.here!;
    const s = this.before(b, b.hall.frames[i]!);
    this.walker.place(s);
    this.lift.snap(this.stage.camera.aspect < 1 ? LIFT : 0);
    this.focus = i;
    this.onFocus(b.hall.frames[i]!.piece.id, this.room);
  }
  private look(i: number, dive = false) {
    const b = this.here;
    const f = b?.hall.frames[i];
    if (!b || !f) return;
    this.trip = null;
    this.diving = dive;
    this.focus = i;
    const s = this.before(b, f);
    const points = this.way(b, this.walker, s);
    if (dive) {
      // 액자 바로 앞까지 다가가 사진이 화면을 채우게 한다
      const d = Math.max(0.09, Math.min(f.spot.h / 2 / this.lens, f.spot.w / 2 / this.lens / this.stage.camera.aspect) * 0.97);
      const end = s.at.clone().addScaledVector(f.out, d);
      points.push({ x: end.x, z: end.z });
      this.walker.go({ points, look: s.at, yaw: s.yaw, pitch: -Math.asin(clamp(f.out.y, -1, 1)), y: end.y });
    } else this.walker.go({ points, look: s.at, yaw: s.yaw, pitch: s.pitch, y: s.y });
    this.onFocus(f.piece.id, this.room);
    this.wake();
  }
  enterFocused() {
    if (this.focus >= 0) this.look(this.focus, true);
  }
  private unfocus(tell = true) {
    if (this.diving) {
      // 들어가다 말면 벽에 붙은 채 남지 않게 방 안쪽으로 물러난다
      const p = this.here ? this.keepIn(this.here, this.walker) : this.walker;
      this.walker.place({ ...p, yaw: this.walker.heading, pitch: 0, y: EYE });
    }
    this.diving = false;
    if (this.focus < 0) return;
    this.focus = -1;
    if (tell) this.onFocus(null, this.room);
  }
  /** 손으로 움직이기 시작하면 정해 둔 길에서 벗어난다. 문을 지나는 동안은 끝까지 걷는다 */
  private take(): boolean {
    if (this.arriving || this.trip) return false;
    this.unfocus();
    this.wake();
    return true;
  }
  private walk(m: number) {
    if (this.take()) this.walker.nudge(m);
  }
  private turn(yaw: number, pitch: number) {
    if (this.take()) this.walker.gaze(yaw, pitch);
  }
  step(dir: 1 | -1) {
    if (this.arriving) return;
    const i = this.focus < 0 ? (dir > 0 ? 0 : this.frames.length - 1) : this.focus + dir;
    if (this.frames[i]) return this.look(i);
    if (this.rooms[this.room + dir]) this.goRoom(this.room + dir, dir > 0 ? 0 : -1);
  }
  /** 1보다 크면 앞으로, 작으면 뒤로 걷는다 */
  zoom(k: number) {
    this.walk(k > 1 ? 1 : -1);
  }
  back() {
    if (this.arriving) return;
    this.enter(false);
    this.wake();
  }
  /** @param at 들어가자마자 볼 사진. -1 은 마지막 */
  goRoom(i: number, at?: number) {
    if (!this.rooms[i] || this.arriving) return;
    if (i === this.room) return this.back();
    this.endIntro();
    if (Math.abs(i - this.room) === 1 && !this.still && this.here && !this.trip) return this.pass(i, at);
    const go = () => {
      if (this.dead) return;
      this.raze();
      this.settle(i);
      if (at === undefined) this.enter(true);
      else this.jump(at < 0 ? this.frames.length - 1 : at);
      this.el.style.opacity = '';
      this.wake();
    };
    clearTimeout(this.swap);
    if (this.still) return go();
    this.el.style.opacity = '0';
    this.swap = window.setTimeout(go, 260);
  }
  /** 옆 방 지어 두기. 문 하나를 사이에 두고 이어 붙인다 */
  private beside(i: number): Built {
    const c = this.here!;
    const next = i > this.room;
    const have = this.built.get(i);
    if (have?.key === this.key(i)) return have;
    // 자리를 정하려면 방의 크기를 먼저 알아야 한다
    const b = this.build(i, 0, 0);
    b.x = next ? c.x + c.plan.exit! : c.x - b.plan.exit!;
    b.z = c.z + (next ? -1 : 1) * (c.plan.depth / 2 + DOOR.thick + b.plan.depth / 2);
    b.hall.group.position.set(b.x, 0, b.z);
    this.photograph(b);
    b.hall.group.visible = false;
    return b;
  }
  /** 문을 열고 옆 방으로 걸어간다 */
  private pass(i: number, at?: number) {
    const ahead = i > this.room;
    const from = this.here!;
    const to = this.beside(i);
    const k = Math.max(i, this.room);
    const g = this.gates.get(k)!;
    this.unfocus();
    to.hall.group.visible = true;
    // 저편에 또 문이 있으면 함께 보인다
    if (ahead && to.plan.exit !== null) this.hinge(i + 1, to.x + to.plan.exit, to.z - to.plan.depth / 2 - DOOR.thick).door.light(to.probe!.env);
    if (!ahead) this.hinge(i, to.x, to.z + to.plan.depth / 2).door.light(to.probe!.env);
    const [near, far] = [g.z + DOOR.thick + 1, g.z - 1];
    const a = { x: g.x, z: ahead ? near : far };
    const b = { x: g.x, z: ahead ? far : near };
    const f = at === undefined ? undefined : to.hall.frames[at < 0 ? to.hall.frames.length - 1 : at];
    const v = f ? this.before(to, f) : this.view(to, !ahead);
    const look = f ? this.before(to, f).at : { x: v.x - Math.sin(v.yaw) * 6, y: EYE, z: v.z - Math.cos(v.yaw) * 6 };
    this.trip = { to: i, gate: k, ahead };
    this.walker.go({ points: [...this.way(from, this.walker, a), a, b, ...this.way(to, b, v)], look, yaw: v.yaw, pitch: v.pitch, y: v.y, pace: 2.5 });
    this.next = f ? to.hall.frames.indexOf(f) : -1;
    this.wake();
  }
  private next = -1;
  private cross() {
    const t = this.trip;
    if (!t) return;
    const g = this.gates.get(t.gate)!;
    const z = this.walker.z - (g.z + DOOR.thick / 2);
    const left = t.ahead ? z : -z;
    if (left < 4.4 && left > 0) g.want = t.ahead ? OPEN : -OPEN;
    if (left < 0 && this.room !== t.to) {
      this.room = t.to;
      this.focus = this.next;
      this.onFocus(this.frames[this.focus]?.piece.id ?? null, this.room);
      const b = this.here!;
      for (const x of this.gates.values()) x.door.light(b.probe!.env);
    }
    // 문짝이 도는 자리를 벗어나면 뒤에서 닫힌다. 멈춰 섰으면 어디에 섰든 다 온 것이다
    const done = this.room === t.to && this.there;
    if (left < -1.15 || done) g.want = 0;
    if (done) this.trip = null;
  }
  openFocused() {
    const f = this.frames[this.focus];
    if (f) this.onOpen(f.piece.id);
  }

  // ---------- 입력 ----------
  private input() {
    const o = { signal: this.ctl.signal };
    const pts = new Map<number, { x: number; y: number }>();
    // 누른 곳에서 가장 멀리 간 거리. 손가락은 누르는 동안 조금 흔들리므로 더 봐준다
    let moved = 0;
    let from = { x: 0, y: 0 };
    const slip = (e: PointerEvent) => moved > (e.pointerType === 'touch' ? 12 : 6);
    let pinch = 0;
    const gap = () => {
      const [a, b] = [...pts.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    this.el.addEventListener('pointerdown', (e) => {
      this.el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = pts.size === 1 ? 0 : 99;
      from = { x: e.clientX, y: e.clientY };
      pinch = gap();
    }, o);
    this.el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return void (this.el.style.cursor = this.hit(e) ? 'pointer' : 'grab');
      const [dx, dy] = [e.clientX - p.x, e.clientY - p.y];
      moved = Math.max(moved, Math.hypot(e.clientX - from.x, e.clientY - from.y));
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const k = (2 * this.lens) / this.el.clientHeight;
      if (pts.size > 1) {
        const d = gap();
        if (pinch && d) this.walk((d - pinch) * k * 2.4);
        pinch = d;
      } else if (slip(e)) this.turn(dx * k, dy * k * 0.7);
    }, o);
    const up = (e: PointerEvent) => {
      const had = pts.delete(e.pointerId);
      pinch = gap();
      if (!had || pts.size || slip(e) || e.type === 'pointercancel') return;
      const h = this.hit(e);
      if (h?.gate !== undefined) return this.goRoom(h.gate > this.room ? h.gate : h.gate - 1);
      if (h?.frame !== undefined) return this.look(h.frame, true);
      // 바닥을 누르면 그 자리로 걸어간다
      const at = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
      const b = this.here;
      if (!b || !at || !this.take()) return;
      if (Math.abs(at.x - b.x) > b.plan.width / 2 || Math.abs(at.z - b.z) > b.plan.depth / 2) return;
      this.walker.go({ points: this.way(b, this.walker, this.keep(at)), yaw: this.walker.heading, pitch: this.walker.tilted * 0.4, y: EYE });
    };
    this.el.addEventListener('pointerup', up, o);
    this.el.addEventListener('pointercancel', up, o);
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.walk(clamp(-e.deltaY * (e.deltaMode ? 0.12 : 0.0045), -0.9, 0.9));
    }, { ...o, passive: false });
    const hold: Record<string, ['go' | 'turn', 1 | -1]> = { ArrowUp: ['go', 1], KeyW: ['go', 1], ArrowDown: ['go', -1], KeyS: ['go', -1], KeyA: ['turn', 1], KeyQ: ['turn', 1], KeyD: ['turn', -1], KeyE: ['turn', -1] };
    this.el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const h = hold[e.code];
      if (h) {
        if (this.still) h[0] === 'go' ? this.walk(h[1] * 0.7) : this.turn(h[1] * 0.25, 0);
        else if (this.take()) this.walker.held[h[0]] = h[1];
      } else if (e.key === 'ArrowRight') this.step(1);
      else if (e.key === 'ArrowLeft') this.step(-1);
      else if (e.key === '+' || e.key === '=') this.walk(0.9);
      else if (e.key === '-') this.walk(-0.9);
      else if (e.key === 'Enter' || e.key === ' ') this.focus >= 0 ? this.enterFocused() : this.step(1);
      else if (e.key === 'Escape') this.back();
      else return;
      e.preventDefault();
    }, o);
    this.el.addEventListener('keyup', (e) => {
      const h = hold[e.code];
      if (h && this.walker.held[h[0]] === h[1]) this.walker.held[h[0]] = 0;
    }, o);
    this.el.addEventListener('blur', () => (this.walker.held = { go: 0, turn: 0 }), o);
    this.el.addEventListener('webglcontextlost', (e) => (e.preventDefault(), (this.lost = true)), o);
    this.el.addEventListener('webglcontextrestored', () => location.reload(), o);
    document.addEventListener('visibilitychange', () => !document.hidden && this.wake(), o);
  }
  /** 눌린 곳의 사진이나 문. 세운 벽 뒤에 가린 것은 고르지 않는다 */
  private hit(e: { clientX: number; clientY: number }): { frame?: number; gate?: number } | null {
    const b = this.here;
    if (!b || this.arriving) return null;
    const r = this.el.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.stage.camera);
    const gates = [...this.gates].filter(([k]) => (k === this.room || k === this.room + 1) && this.rooms[k > this.room ? k : k - 1]);
    const h = this.ray.intersectObjects<THREE.Mesh>([...b.hall.frames.map((f) => f.print), ...gates.flatMap(([, g]) => g.door.leaves)], false)[0];
    if (!h) return null;
    const c = this.stage.camera.position;
    const k = Math.max(0, 1 - 0.12 / h.distance);
    const end = { x: c.x + (h.point.x - c.x) * k, z: c.z + (h.point.z - c.z) * k };
    if (this.boxes(b).some((o) => o.kind === 'wall' && crosses(c, end, o, 0))) return null;
    const frame = b.hall.frames.findIndex((f) => f.print === h.object);
    return frame >= 0 ? { frame } : { gate: gates.find(([, g]) => g.door.leaves.includes(h.object))![0] };
  }

  // ---------- 사진 올리고 내리기 ----------
  private async fill(b: Built, f: Frame, full: boolean) {
    if (full) f.state = 'full';
    this.loading++;
    try {
      const bmp = await createImageBitmap(await f.piece.load(full), { imageOrientation: 'flipY' });
      // 읽는 사이에 방을 헐었거나 다시 작은 것으로 돌렸으면 버린다
      if (this.dead || ![...this.built.values()].includes(b) || full !== (f.state === 'full')) return bmp.close();
      const t = new THREE.Texture(bmp);
      t.flipY = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.needsUpdate = true;
      drop(f);
      f.print.material.uniforms.map!.value = t;
      if (!full) f.state = 'small';
      this.wake();
    } catch (e) {
      console.warn('[digital-memory] 사진을 걸지 못함', e);
    } finally {
      this.loading--;
      if (!this.loading) this.wake();
    }
  }
  /** 멈춰 섰을 때 화면에서 크게 보이는 사진만 큰 것으로 바꾼다 */
  private sharpen() {
    const b = this.here;
    if (!b || this.walker.speed > 0.6 || this.trip || this.arriving) return;
    const cam = this.stage.camera;
    const sees = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const p = new THREE.Vector3();
    const near = b.hall.frames
      .map((f, i) => {
        p.copy(f.at).add(b.hall.group.position);
        const d = p.distanceTo(cam.position);
        const long = (Math.max(f.spot.w, f.spot.h) / d / (2 * this.lens)) * this.stage.height;
        return { f, long: i === this.focus ? 1e5 : sees.intersectsSphere(new THREE.Sphere(p, 0.2)) ? long : 0 };
      })
      .filter((x) => x.long > 720)
      .sort((a, c) => c.long - a.long)
      .slice(0, SHARP);
    for (const { f } of near) {
      f.used = performance.now();
      if (f.state === 'small') void this.fill(b, f, true);
    }
    const big = b.hall.frames.filter((f) => f.state === 'full' && !near.some((n) => n.f === f)).sort((a, c) => a.used - c.used);
    for (const f of big.slice(0, Math.max(0, big.length + near.length - SHARP))) {
      f.state = 'none';
      void this.fill(b, f, false);
    }
  }

  // ---------- 그리기 ----------
  private wake() {
    clearTimeout(this.idle);
    if (this.raf || this.dead || this.lost) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  private tick = (now: number) => {
    this.raf = 0;
    if (this.dead || this.lost) return;
    const gap = now - this.last;
    const dt = clamp(gap / 1000, 0.001, 0.05);
    this.last = now;
    // 문 앞은 방 밖이다. 걷기 시작하기 전에 움직이면 방 안으로 끌려 들어간다
    let busy = this.intro && !this.intro.went ? false : this.walker.tick(dt, this.keep);
    this.tell(dt);
    this.cross();
    if (this.intro && this.intro.t >= 0) busy = true;
    if (this.trip) busy = true;
    const up = this.focus >= 0 && !this.diving && !this.trip && this.stage.camera.aspect < 1 ? LIFT : 0;
    if (!this.intro && this.stage.shift.y !== up) {
      this.lift.step(up, dt);
      if (this.still || Math.abs(this.lift.value - up) < 5e-4) this.lift.snap(up);
      this.stage.shift = { x: 0, y: this.lift.value };
      this.stage.aim();
      busy = true;
    }
    // 문 앞까지 직접 걸어가면 문이 열린다
    if (this.walker.held.go > 0 && !this.trip) this.approach();
    for (const g of this.gates.values()) {
      const a = [g.l.value, g.r.value];
      g.l.step(g.want, dt);
      g.r.step(g.want, dt);
      if (Math.abs(g.l.value - g.want) < 1e-4) g.l.snap(g.want);
      if (Math.abs(g.r.value - g.want) < 1e-4) g.r.snap(g.want);
      g.door.set(g.l.value, g.r.value);
      if (g.l.value !== a[0] || g.r.value !== a[1]) busy = true;
    }
    const b = this.here;
    for (const x of this.built.values())
      for (const f of x.hall.frames) {
        const on = f.print.material.uniforms.on!;
        if (!f.print.material.uniforms.map!.value || on.value === 1) continue;
        on.value = this.still ? 1 : Math.min(1, on.value + dt * 2.2);
        busy = true;
      }
    const near = this.focus >= 0 ? this.frames[this.focus] : undefined;
    const close = this.diving ? 1 - smoothstep(0.05, 1.1, this.walker.left) : 0;
    if (near) near.print.material.uniforms.pure!.value = close;
    this.stage.pure = close;
    b?.hall.clear(near && !this.trip ? Math.max(close, 1 - smoothstep(0.1, 1.6, this.walker.left) * 0.8 - 0.2) : 0);
    const c = this.stage.camera;
    const e = this.walker.eye;
    c.position.set(e.x, e.y, e.z);
    c.rotation.set(e.pitch, e.yaw, e.roll, 'YXZ');
    this.sharpen();
    this.stage.render();
    this.count++;
    if (busy && gap < 120) this.stage.pace(gap);
    if (this.diving && !this.walker.walking && near) {
      this.diving = false;
      return this.onEnter(near.piece.id);
    }
    if (busy) this.raf = requestAnimationFrame(this.tick);
    else if (b) this.rest(b);
  };
  /** 멈춘 뒤에 할 일: 다 걸린 사진이 유리에 비치게 다시 찍고, 지나온 방을 헐고, 다음 방을 지어 둔다 */
  private rest(b: Built) {
    this.idle = window.setTimeout(() => {
      if (this.dead || this.lost || this.raf || this.loading) return;
      if (!b.settled) {
        b.settled = true;
        this.photograph(b);
        return this.wake();
      }
      for (const i of this.built.keys()) if (Math.abs(i - this.room) > 1 || (i < this.room && this.built.size > 2)) this.demolish(i);
      for (const k of this.gates.keys()) if (k < this.room || k > this.room + 1) this.unhinge(k);
      for (const [i, x] of this.built) x.hall.group.visible = i === this.room;
      const n = this.room + 1;
      if (!this.coarse && !this.still && this.rooms[n] && !this.built.has(n)) this.beside(n);
    }, 700);
  }
  private approach() {
    const w = this.walker;
    for (const [k, g] of this.gates) {
      const ahead = k === this.room + 1;
      if (!ahead && k !== this.room) continue;
      const to = ahead ? k : k - 1;
      if (!this.rooms[to] || Math.hypot(w.x - g.x, w.z - (g.z + (ahead ? DOOR.thick : 0))) > 1.15) continue;
      if (Math.cos(w.heading) * (ahead ? 1 : -1) > 0.7) return this.goRoom(to);
    }
  }
  private resize() {
    const [w, h] = [this.el.clientWidth, this.el.clientHeight];
    if (!w || !h) return;
    const before = this.stage.camera.aspect > 1;
    this.stage.resize(w, h);
    if (this.intro && this.intro.t < 0) {
      const g = this.gates.get(this.room)!;
      const s = stand(w / h);
      Object.assign(this.intro, { far: s.z, shift: s.shift });
      this.stage.shift = s.shift;
      this.stage.aim();
      this.walker.place({ x: g.x, z: g.z + s.z, yaw: 0, y: s.y });
    } else if (this.focus >= 0 && !this.trip) this.diving ? this.look(this.focus, true) : this.jump(this.focus);
    else if (before !== w / h > 1 && this.here && !this.trip && !this.intro) this.walker.place(this.view(this.here));
    this.wake();
  }
  stats() {
    const i = this.stage.renderer.info;
    return { textures: i.memory.textures, geometries: i.memory.geometries, calls: i.render.calls, triangles: i.render.triangles, frames: this.frames.length, rooms: this.rooms.length, room: this.room, drawn: this.count, pixels: `${this.el.width}x${this.el.height}`, idle: !this.raf };
  }
  dispose() {
    this.dead = true;
    clearTimeout(this.swap);
    clearTimeout(this.idle);
    cancelAnimationFrame(this.raf);
    this.ctl.abort();
    this.ro.disconnect();
    this.raze();
    this.matter.dispose();
    this.baker.dispose();
    this.stage.dispose();
  }
}
