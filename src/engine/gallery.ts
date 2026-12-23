// 흰 전시실. 빛나는 천장과 대리석 바닥이 있는 방의 벽에 내 사진을 건다.
// 빛은 미리 그려 둔 음영으로 표현하고, 멈춰 있을 때는 그리지 않아 내장 그래픽에서도 가볍다.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CEILING, EYE, hang, type Plan, type Wall } from './hang';
import { clamp, rng } from './spring';

export interface Piece {
  id: string;
  ratio: number;
  /** 가까이 볼 때 full=true 로 큰 사진을 달라고 한다 */
  load: (full: boolean) => Promise<Blob>;
}
export interface Room {
  label: string;
  pieces: Piece[];
}
interface Frame {
  piece: Piece;
  w: number;
  h: number;
  at: THREE.Vector3;
  /** 벽에서 방 안쪽을 향하는 방향 */
  out: THREE.Vector3;
  print: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  state: 'none' | 'small' | 'full';
}
interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}
const MARGIN = 0.75;
const BLANK = '#dcdcda';

function paint(w: number, h: number, f: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  f(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 옅은 회색 결이 흐르는 흰 대리석 */
const marble = () =>
  paint(1024, 1024, (g) => {
    const r = rng(11);
    g.fillStyle = '#f1f1f0';
    g.fillRect(0, 0, 1024, 1024);
    g.filter = 'blur(26px)';
    for (let i = 0; i < 46; i++) {
      g.fillStyle = `rgba(150,152,156,${0.05 + r() * 0.1})`;
      g.beginPath();
      g.ellipse(r() * 1024, r() * 1024, 60 + r() * 190, 14 + r() * 46, 0.7 + r() * 0.5, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 30; i++) {
      g.filter = `blur(${i % 3 ? 0.7 : 3}px)`;
      g.strokeStyle = `rgba(118,121,127,${0.1 + r() * 0.22})`;
      g.lineWidth = 0.6 + r() * (i % 3 ? 1.4 : 5);
      let [x, y] = [r() * 1200 - 200, r() * 1024];
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 14; k++) g.lineTo((x += 20 + r() * 60), (y += 46 * (r() - 0.24)));
      g.stroke();
    }
    g.filter = 'none';
    // 큰 판석의 이음매
    g.strokeStyle = 'rgba(110,112,116,.34)';
    g.lineWidth = 1.5;
    g.strokeRect(0, 0, 1024, 1024);
  });

const FRAMES = [
  { color: '#17171a', rough: 0.45, metal: 0, width: 0.05 },
  { color: '#4a3221', rough: 0.5, metal: 0, width: 0.06 },
  { color: '#b58a4c', rough: 0.36, metal: 0.55, width: 0.055 },
  { color: '#c9a273', rough: 0.6, metal: 0, width: 0.042 },
  { color: '#8f8f90', rough: 0.34, metal: 0.6, width: 0.04 },
  { color: '#1d1c1c', rough: 0.4, metal: 0, width: 0.032 },
];

export class Gallery {
  onFocus: (id: string | null, room: number) => void = () => {};
  onOpen: (id: string) => void = () => {};
  /** 사진이 화면을 가득 채울 만큼 다가간 뒤에 부른다 */
  onEnter: (id: string) => void = () => {};
  private diving = false;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(58, 1, 0.05, 80);
  private rooms: Room[] = [];
  private room = -1;
  private built = '';
  private plan: Plan = hang([]);
  private frames: Frame[] = [];
  private hall = new THREE.Group();
  /** 방 하나를 헐 때 함께 버릴 것 */
  private trash: { dispose(): void }[] = [];
  private keep: { dispose(): void }[] = [];
  private pos: Pose = { x: 0, y: EYE, z: 0, yaw: 0, pitch: 0 };
  private goal: Pose = { ...this.pos };
  private focus = -1;
  private raf = 0;
  private last = 0;
  private swap = 0;
  private dead = false;
  private ro: ResizeObserver;
  private ctl = new AbortController();
  private tex: Record<'floor' | 'panel' | 'beamSide' | 'beamUnder' | 'pool' | 'wall' | 'soft' | 'round', THREE.Texture>;
  private wood: THREE.MeshStandardMaterial[];
  private mat = new THREE.MeshBasicMaterial({ color: '#f7f6f3' });
  private stone: THREE.MeshStandardMaterial[];

  constructor(private el: HTMLCanvasElement, private still: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color('#eeeeed');
    const pm = new THREE.PMREMGenerator(this.renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04);
    pm.dispose();
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.55;
    const sun = new THREE.DirectionalLight('#ffffff', 1.35);
    sun.position.set(0.5, 4, 1.2);
    this.scene.add(sun, new THREE.HemisphereLight('#ffffff', '#c9c9c8', 0.9), this.hall);

    const floor = marble();
    floor.wrapS = floor.wrapT = THREE.RepeatWrapping;
    // 천을 팽팽하게 씌운 조명판. 가운데가 밝고 틀에 가까울수록 조금 어둡다
    const panel = paint(512, 512, (g) => {
      const r = rng(31);
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, 512, 512);
      // 천 뒤로 은은히 비치는 등 줄
      g.filter = 'blur(20px)';
      for (let i = 0; i < 6; i++) {
        g.fillStyle = 'rgba(226,230,235,.4)';
        g.fillRect(0, i * 88 + 14, 512, 30);
      }
      g.filter = 'none';
      for (const [x0, y0, x1, y1] of [[0, 0, 120, 0], [512, 0, 392, 0], [0, 0, 0, 120], [0, 512, 0, 392]] as const) {
        const l = g.createLinearGradient(x0, y0, x1, y1);
        l.addColorStop(0, 'rgba(128,134,143,.42)');
        l.addColorStop(0.3, 'rgba(168,174,182,.15)');
        l.addColorStop(1, 'rgba(170,176,184,0)');
        g.fillStyle = l;
        g.fillRect(0, 0, 512, 512);
      }
      for (let i = 0; i < 5000; i++) {
        g.fillStyle = `rgba(120,126,134,${r() * 0.07})`;
        g.fillRect(r() * 512, r() * 512, 1, 1 + r() * 2);
      }
    });
    // 보의 옆면은 판에서 나온 빛을 받아 위가 밝다
    const beamSide = paint(8, 128, (g) => {
      const l = g.createLinearGradient(0, 0, 0, 128);
      l.addColorStop(0, '#f1f2f3');
      l.addColorStop(0.4, '#cdcfd1');
      l.addColorStop(0.9, '#a3a5a8');
      l.addColorStop(1, '#84868a');
      g.fillStyle = l;
      g.fillRect(0, 0, 8, 128);
    });
    // 아랫면: 금속 결, 양 끝의 밝은 모서리, 가운데 홈
    const beamUnder = paint(1024, 64, (g) => {
      const r = rng(41);
      g.fillStyle = '#707378';
      g.fillRect(0, 0, 1024, 64);
      for (let i = 0; i < 900; i++) {
        g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '20,22,26'},${r() * 0.07})`;
        g.fillRect(r() * 1024, r() * 64, 60 + r() * 220, 1);
      }
      g.fillStyle = '#2c2e32';
      g.fillRect(0, 28, 1024, 8);
      g.fillStyle = '#94979c';
      g.fillRect(0, 36, 1024, 1.5);
      g.fillStyle = '#b9bcc0';
      g.fillRect(0, 0, 1024, 3);
      g.fillRect(0, 61, 1024, 3);
    });
    const pool = paint(256, 320, (g) => {
      // 위에서 비스듬히 떨어져 위쪽이 좁고 또렷한 빛
      g.filter = 'blur(16px)';
      const l = g.createRadialGradient(128, 104, 8, 128, 150, 150);
      l.addColorStop(0, 'rgba(255,253,246,.95)');
      l.addColorStop(0.45, 'rgba(255,252,243,.5)');
      l.addColorStop(1, 'rgba(255,251,240,0)');
      g.fillStyle = l;
      g.beginPath();
      g.moveTo(128, 18);
      g.bezierCurveTo(196, 30, 226, 150, 222, 284);
      g.lineTo(34, 284);
      g.bezierCurveTo(30, 150, 60, 30, 128, 18);
      g.fill();
    });
    // 벽: 천장 가까이는 밝고 모서리와 바닥 쪽은 조금 어둡다
    const wall = paint(512, 256, (g) => {
      const v = g.createLinearGradient(0, 0, 0, 256);
      v.addColorStop(0, '#d9dbdd');
      v.addColorStop(0.03, '#f8f9f9');
      v.addColorStop(0.2, '#ebebeb');
      v.addColorStop(0.5, '#e6e6e5');
      v.addColorStop(1, '#d2d2d1');
      g.fillStyle = v;
      g.fillRect(0, 0, 512, 256);
      for (const [a, b] of [[0, 70], [512, 442]] as const) {
        const s = g.createLinearGradient(a, 0, b, 0);
        s.addColorStop(0, 'rgba(92,96,104,.24)');
        s.addColorStop(0.3, 'rgba(92,96,104,.09)');
        s.addColorStop(1, 'rgba(92,96,104,0)');
        g.fillStyle = s;
        g.fillRect(0, 0, 512, 256);
      }
    });
    const soft = paint(256, 256, (g) => {
      g.filter = 'blur(12px)';
      g.fillStyle = 'rgba(28,30,36,.6)';
      g.fillRect(36, 36, 184, 184);
    });
    const round = paint(128, 128, (g) => {
      const l = g.createRadialGradient(64, 64, 6, 64, 64, 64);
      l.addColorStop(0, 'rgba(24,26,32,.62)');
      l.addColorStop(0.55, 'rgba(24,26,32,.34)');
      l.addColorStop(1, 'rgba(24,26,32,0)');
      g.fillStyle = l;
      g.fillRect(0, 0, 128, 128);
    });
    this.tex = { floor, panel, beamSide, beamUnder, pool, wall, soft, round };
    this.wood = FRAMES.map((f) => new THREE.MeshStandardMaterial({ color: f.color, roughness: f.rough, metalness: f.metal }));
    // 결이 있는 돌: 잔 알갱이와 가는 흰 줄
    const grain = paint(1024, 512, (g) => {
      const r = rng(5);
      g.fillStyle = '#dedede';
      g.fillRect(0, 0, 1024, 512);
      for (let k = 0; k < 16000; k++) {
        const c = r() > 0.5 ? 255 : 90;
        g.fillStyle = `rgba(${c},${c},${c},${r() * 0.16})`;
        g.fillRect(r() * 1024, r() * 512, 1 + r() * 2.5, 1 + r() * 2);
      }
      for (let k = 0; k < 26; k++) {
        g.strokeStyle = `rgba(255,255,255,${0.25 + r() * 0.5})`;
        g.lineWidth = 0.6 + r() * 1.8;
        let [x, y] = [r() * 1024, 60 + r() * 392];
        g.beginPath();
        g.moveTo(x, y);
        for (let n = 0; n < 9; n++) g.lineTo((x += 14 + r() * 42), (y += 40 * (r() - 0.5)));
        g.stroke();
      }
    });
    this.keep.push(grain);
    this.stone = ['#b3a596', '#77797c', '#4a4c50', '#97999c'].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 1, vertexColors: true, map: grain, bumpMap: grain, bumpScale: 1.2, envMapIntensity: 0.7 }));
    this.keep.push(env, ...Object.values(this.tex), this.mat, ...this.wood, ...this.stone);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.input();
  }

  /** @param at 이 기억이 걸린 방에서 그 앞에 선다 */
  setRooms(rooms: Room[], at?: string) {
    const before = this.rooms[this.room]?.label;
    this.rooms = rooms;
    let i = at ? rooms.findIndex((r) => r.pieces.some((p) => p.id === at)) : -1;
    if (i < 0) i = Math.max(0, rooms.findIndex((r) => r.label === before));
    const same = this.key(i) === this.built;
    if (!same) this.build(i);
    this.room = i;
    const f = at ? this.frames.findIndex((x) => x.piece.id === at) : -1;
    if (f >= 0) this.look(f);
    else if (!same) this.enter();
    if (!same) Object.assign(this.pos, this.goal);
    this.wake();
  }
  private key = (i: number) => `${this.rooms[i]?.label ?? ''}|${this.rooms[i]?.pieces.map((p) => p.id).join() ?? ''}`;

  // ---------- 방 짓기 ----------
  private build(i: number) {
    this.clear();
    this.built = this.key(i);
    const pieces = this.rooms[i]?.pieces ?? [];
    const p = (this.plan = hang(pieces.map((x) => x.ratio)));
    const [W, D] = [p.width, p.depth];
    const own = <T extends { dispose(): void }>(x: T) => (this.trash.push(x), x);
    // 바닥에 비칠 것(solid)과 비치지 않아도 되는 그림자(only)
    const solid = new THREE.Group();
    const only = new THREE.Group();

    const wallMat = own(new THREE.MeshBasicMaterial({ map: this.tex.wall }));
    const wall = (w: number, x: number, z: number, turn: number) => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(own(new THREE.PlaneGeometry(w, CEILING)), wallMat);
      m.position.y = CEILING / 2;
      const seam = new THREE.Mesh(own(new THREE.PlaneGeometry(w, 0.035)), own(new THREE.MeshBasicMaterial({ color: '#8d8f93' })));
      seam.position.set(0, 0.0175, 0.002);
      g.add(m, seam);
      g.position.set(x, 0, z);
      g.rotation.y = turn;
      solid.add(g);
      return g;
    };
    const walls: Record<Wall, THREE.Group> = { left: wall(D, -W / 2, 0, Math.PI / 2), back: wall(W, 0, -D / 2, 0), right: wall(D, W / 2, 0, -Math.PI / 2) };
    wall(W, 0, D / 2, Math.PI);

    this.ceiling(W, D, solid, own);
    this.tracks(W, D, walls, solid, only, own);

    const seed = rng(pieces.length * 7 + 3);
    p.spots.forEach((s, k) => {
      const g = this.frame(s.w, s.h, Math.floor(seed() * FRAMES.length), own);
      g.box.position.set(s.u, s.y, 0);
      walls[s.wall].add(g.box);
      const shade = new THREE.Mesh(own(new THREE.PlaneGeometry(s.w * 1.32 + 0.22, s.h * 1.32 + 0.22)), own(new THREE.MeshBasicMaterial({ map: this.tex.soft, transparent: true, depthWrite: false })));
      const holder = new THREE.Group();
      holder.position.copy(walls[s.wall].position);
      holder.rotation.copy(walls[s.wall].rotation);
      shade.position.set(s.u, s.y - 0.055, 0.004);
      holder.add(shade);
      only.add(holder);
      walls[s.wall].updateMatrixWorld(true);
      const out = new THREE.Vector3(0, 0, 1).applyQuaternion(walls[s.wall].quaternion);
      this.frames.push({ piece: pieces[k]!, w: s.w, h: s.h, at: g.box.getWorldPosition(new THREE.Vector3()), out, print: g.print, state: 'none' });
    });
    this.stones(W, D, solid, only, own);

    // 윤이 나는 바닥: 방을 거꾸로 한 벌 더 두고 반쯤 비치는 대리석을 덮는다
    const under = solid.clone();
    under.scale.y = -1;
    const ground = new THREE.Mesh(own(new THREE.PlaneGeometry(W, D)), own(this.floor(W, D)));
    ground.rotation.x = -Math.PI / 2;
    ground.renderOrder = 1;
    only.traverse((o) => (o.renderOrder ||= 2));
    this.hall.add(under, solid, ground, only);
    this.frames.forEach((f) => void this.fill(f, false));
  }

  private frame(w: number, h: number, style: number, own: <T extends { dispose(): void }>(x: T) => T) {
    const s = FRAMES[style]!;
    const box = new THREE.Group();
    // 작은 액자는 테두리와 여백도 얇다
    const k = clamp(h / 0.9, 0.55, 1.1);
    const mat = 0.055 * k;
    const edge = s.width * k;
    const [iw, ih] = [w / 2 + mat, h / 2 + mat];
    const shape = new THREE.Shape([[-iw - edge, -ih - edge], [iw + edge, -ih - edge], [iw + edge, ih + edge], [-iw - edge, ih + edge]].map(([x, y]) => new THREE.Vector2(x, y)));
    shape.holes.push(new THREE.Path([[-iw, -ih], [-iw, ih], [iw, ih], [iw, -ih]].map(([x, y]) => new THREE.Vector2(x, y))));
    const bevel = edge * 0.22;
    const rim = new THREE.Mesh(own(new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.009, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 1 })), this.wood[style]!);
    rim.position.z = 0.01;
    const board = new THREE.Mesh(own(new THREE.PlaneGeometry(iw * 2, ih * 2)), this.mat);
    board.position.z = 0.02;
    const print = new THREE.Mesh(own(new THREE.PlaneGeometry(w, h)), own(new THREE.MeshBasicMaterial({ color: BLANK })));
    print.position.z = 0.023;
    box.add(rim, board, print);
    return { box, print };
  }

  /** 빛나는 판과 그 사이를 받치는 보. 판은 보보다 안쪽에 들어가 있어 걸을 때 깊이가 보인다 */
  private ceiling(W: number, D: number, solid: THREE.Group, own: <T extends { dispose(): void }>(x: T) => T) {
    const beam = 0.15;
    const drop = 0.17;
    // 판이 벽에서 어중간하게 잘리지 않게 방 크기를 고르게 나눈다
    const [nx, nz] = [Math.max(2, Math.round(W / 2.2)), Math.max(2, Math.round(D / 2.2))];
    const [sx, sz] = [W / nx, D / nz];
    const top = new THREE.Group();
    const at = new THREE.Object3D();
    const r = rng(23);
    const panels = new THREE.InstancedMesh(own(new THREE.PlaneGeometry(1, 1)), own(new THREE.MeshBasicMaterial({ map: this.tex.panel })), nx * nz);
    for (let i = 0; i < nx * nz; i++) {
      at.position.set(((i % nx) + 0.5) * sx - W / 2, 0, (Math.floor(i / nx) + 0.5) * sz - D / 2);
      at.rotation.set(Math.PI / 2, 0, r() > 0.5 ? Math.PI : 0);
      at.scale.set(sx, sz, 1);
      at.updateMatrix();
      panels.setMatrixAt(i, at.matrix);
      // 실제 조명판처럼 밝기와 색온도가 조금씩 다르다
      const v = 0.965 + r() * 0.035;
      const warm = r() * 0.02;
      panels.setColorAt(i, new THREE.Color(v, v - warm * 0.3, v - warm).convertSRGBToLinear());
    }
    const side = own(new THREE.MeshBasicMaterial({ map: this.tex.beamSide }));
    const under = own(new THREE.MeshBasicMaterial({ map: this.tex.beamUnder }));
    const bars = new THREE.InstancedMesh(own(new THREE.BoxGeometry(1, drop, beam)), [side, side, under, under, side, side], nx + nz + 2);
    let k = 0;
    const bar = (x: number, z: number, long: number, turned: boolean) => {
      // 엇갈리는 곳이 깜박이지 않게 한쪽 보를 조금 올린다
      at.position.set(x, -drop / 2 + (turned ? 0.012 : 0), z);
      at.rotation.set(0, turned ? Math.PI / 2 : 0, 0);
      at.scale.set(long, 1, 1);
      at.updateMatrix();
      bars.setMatrixAt(k++, at.matrix);
    };
    for (let i = 0; i <= nx; i++) bar(i * sx - W / 2, 0, D, true);
    for (let i = 0; i <= nz; i++) bar(0, i * sz - D / 2, W, false);
    top.add(panels, bars);
    top.position.y = CEILING - 0.015;
    solid.add(top);
  }

  /** 벽 앞의 검은 레일과 사진을 비추는 조명, 벽에 떨어진 빛 */
  private tracks(W: number, D: number, walls: Record<Wall, THREE.Group>, solid: THREE.Group, only: THREE.Group, own: <T extends { dispose(): void }>(x: T) => T) {
    const black = own(new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.42, metalness: 0.3 }));
    const lens = own(new THREE.MeshBasicMaterial({ color: '#fffaf0' }));
    const glow = own(new THREE.MeshBasicMaterial({ map: this.tex.pool, transparent: true, depthWrite: false }));
    const can = own(new THREE.CylinderGeometry(0.048, 0.055, 0.17, 20));
    const eye = own(new THREE.CircleGeometry(0.043, 20));
    const stem = own(new THREE.CylinderGeometry(0.009, 0.009, 0.11, 8));
    const wire = own(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 6));
    const pool = own(new THREE.PlaneGeometry(2.3, 2.9));
    const y = CEILING - 0.36;
    const out = 1.15;
    for (const w of ['left', 'back', 'right'] as const) {
      const us = this.plan.spots.filter((s) => s.wall === w).map((s) => s.u);
      if (!us.length) continue;
      const [from, to] = [Math.min(...us) - 0.5, Math.max(...us) + 0.5];
      const k = Math.max(2, Math.round((to - from) / 1.25));
      const g = new THREE.Group();
      const lit = new THREE.Group();
      for (const x of [g, lit]) x.position.copy(walls[w].position), x.rotation.copy(walls[w].rotation);
      const span = Math.min(to - from + 0.6, (w === 'back' ? W : D) - 0.3);
      const rail = new THREE.Mesh(own(new THREE.BoxGeometry(span, 0.034, 0.036)), black);
      rail.position.set((from + to) / 2, y, out);
      g.add(rail);
      for (const e of [-1, 0, 1]) {
        const c = new THREE.Mesh(wire, black);
        c.position.set((from + to) / 2 + e * (span / 2 - 0.15), y + 0.1, out);
        g.add(c);
      }
      for (let i = 0; i < k; i++) {
        const u = from + ((i + 0.5) * (to - from)) / k;
        const s = new THREE.Mesh(stem, black);
        s.position.set(u, y - 0.06, out);
        const head = new THREE.Group();
        const body = new THREE.Mesh(can, black);
        const light = new THREE.Mesh(eye, lens);
        light.rotation.x = Math.PI / 2;
        light.position.y = -0.0855;
        head.add(body, light);
        head.position.set(u, y - 0.15, out - 0.02);
        // 사진 가운데를 향해 기울인다
        head.rotation.x = Math.atan2(out, y - EYE);
        g.add(s, head);
        const p = new THREE.Mesh(pool, glow);
        // 벽의 빛은 액자 그림자보다 먼저 그린다
        p.renderOrder = 1;
        p.position.set(u, 1.86, 0.003);
        lit.add(p);
      }
      solid.add(g);
      only.add(lit);
    }
  }

  /** 앉아 쉬는 조약돌 모양 의자 */
  private stones(W: number, D: number, solid: THREE.Group, only: THREE.Group, own: <T extends { dispose(): void }>(x: T) => T) {
    const spots = [[-0.12, 0.02, 0.54, 0], [-0.03, -0.17, 0.23, 1], [0.13, -0.07, 0.42, 3], [0.17, -0.24, 0.36, 2], [0.29, -0.17, 0.23, 1]] as const;
    spots.forEach(([x, z, r, m], i) => {
      const geo = own(new THREE.SphereGeometry(1, 56, 36));
      const a = geo.getAttribute('position') as THREE.BufferAttribute;
      const tint = new Float32Array(a.count * 3);
      const v = new THREE.Vector3();
      for (let k = 0; k < a.count; k++) {
        v.fromBufferAttribute(a, k);
        const bump = 1 + 0.07 * Math.sin(v.x * 2.1 + i * 2) * Math.cos(v.z * 1.7 + i) + 0.03 * Math.sin(v.y * 3 + v.x * 2.4 + i);
        // 바닥에 닿는 쪽은 어둡다
        tint.fill((0.4 + 0.6 * clamp((v.y + 0.95) / 1.25, 0, 1)), k * 3, k * 3 + 3);
        a.setXYZ(k, v.x * bump, v.y * bump * (v.y < 0 ? 0.34 : 0.56), v.z * bump * 0.82);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(tint, 3));
      geo.computeVertexNormals();
      const s = new THREE.Mesh(geo, this.stone[m]!);
      s.scale.setScalar(r);
      s.position.set(x * W, r * 0.33, z * D);
      s.rotation.y = i * 1.3;
      solid.add(s);
      const shade = new THREE.Mesh(own(new THREE.PlaneGeometry(r * 2.9, r * 2.4)), own(new THREE.MeshBasicMaterial({ map: this.tex.round, transparent: true, depthWrite: false })));
      shade.rotation.x = -Math.PI / 2;
      shade.position.set(x * W, 0.004, z * D);
      only.add(shade);
    });
  }

  private floor(W: number, D: number) {
    return new THREE.ShaderMaterial({
      transparent: true,
      uniforms: { map: { value: this.tex.floor }, room: { value: new THREE.Vector2(W / 2, D / 2) } },
      vertexShader: 'varying vec3 p; void main() { p = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }',
      fragmentShader: `uniform sampler2D map; uniform vec2 room; varying vec3 p;
        void main() {
          vec3 c = texture2D(map, p.xz / 2.4).rgb;
          vec2 e = room - abs(p.xz);
          c *= 1. - .2 * exp(-min(e.x, e.y) * 2.6);
          // 비스듬히 볼수록 많이 비친다
          float f = pow(1. - abs(normalize(cameraPosition - p).y), 3.);
          gl_FragColor = vec4(c, mix(.9, .5, f));
          #include <colorspace_fragment>
        }`,
    });
  }

  // ---------- 움직임 ----------
  private get lens() {
    return Math.tan((this.camera.fov * Math.PI) / 360);
  }
  /** 들어선 자리: 앞쪽 오른편에서 방 전체를 비스듬히 본다 */
  private enter() {
    this.focus = -1;
    const { width: W, depth: D } = this.plan;
    const wide = this.camera.aspect > 1;
    const x = wide ? W * 0.24 : 0;
    const z = D / 2 - MARGIN;
    this.goal = { x, y: EYE, z, yaw: Math.atan2(x + (wide ? W * 0.07 : 0), z + D / 2), pitch: -0.015 };
    this.onFocus(null, this.room);
  }
  private look(i: number) {
    const f = this.frames[i];
    if (!f) return;
    this.diving = false;
    this.focus = i;
    const d = clamp(Math.max((f.h + 0.34) / 2 / this.lens / 0.8, (f.w + 0.34) / 2 / this.lens / this.camera.aspect / 0.9), 0.8, 5);
    const at = this.inside(f.at.x + f.out.x * d, f.at.z + f.out.z * d);
    this.goal = { ...at, y: f.at.y, yaw: Math.atan2(f.out.x, f.out.z), pitch: 0 };
    this.onFocus(f.piece.id, this.room);
    this.wake();
  }
  /** 액자를 지나 사진 속으로 들어간다 */
  private dive(i: number) {
    this.look(i);
    const f = this.frames[i];
    if (!f) return;
    const d = Math.max(0.12, Math.min(f.h / 2 / this.lens, f.w / 2 / this.lens / this.camera.aspect) * 0.98);
    Object.assign(this.goal, { x: f.at.x + f.out.x * d, z: f.at.z + f.out.z * d });
    this.diving = true;
  }
  enterFocused() {
    if (this.focus >= 0) this.dive(this.focus);
  }
  private inside(x: number, z: number) {
    return { x: clamp(x, -this.plan.width / 2 + MARGIN, this.plan.width / 2 - MARGIN), z: clamp(z, -this.plan.depth / 2 + MARGIN, this.plan.depth / 2 - MARGIN) };
  }
  private unfocus() {
    if (this.diving && this.focus >= 0) {
      // 들어가다 말면 벽에 붙은 채 남지 않게 방 안쪽으로 물러난다
      this.diving = false;
      Object.assign(this.goal, this.inside(this.goal.x, this.goal.z));
    }
    if (this.focus < 0) return;
    this.focus = -1;
    this.goal.y = EYE;
    this.onFocus(null, this.room);
  }
  private walk(m: number) {
    this.unfocus();
    Object.assign(this.goal, this.inside(this.goal.x - Math.sin(this.goal.yaw) * m, this.goal.z - Math.cos(this.goal.yaw) * m));
    this.wake();
  }
  private turn(yaw: number, pitch: number) {
    this.unfocus();
    this.goal.yaw += yaw;
    this.goal.pitch = clamp(this.goal.pitch + pitch, -0.6, 0.6);
    this.wake();
  }
  step(dir: 1 | -1) {
    const i = this.focus < 0 ? (dir > 0 ? 0 : this.frames.length - 1) : this.focus + dir;
    if (this.frames[i]) return this.look(i);
    if (this.rooms[this.room + dir]) this.goRoom(this.room + dir, dir > 0 ? 0 : -1);
  }
  /** 1보다 크면 앞으로, 작으면 뒤로 걷는다 */
  zoom(k: number) {
    this.walk(k > 1 ? 0.9 : -0.9);
  }
  back() {
    this.enter();
    this.wake();
  }
  /** @param at 들어가자마자 볼 사진. -1 은 마지막 */
  goRoom(i: number, at?: number) {
    if (!this.rooms[i]) return;
    if (i === this.room) return this.back();
    const go = () => {
      if (this.dead) return;
      this.room = i;
      this.build(i);
      this.enter();
      Object.assign(this.pos, this.goal);
      if (at !== undefined) this.look(at < 0 ? this.frames.length - 1 : at);
      this.el.style.opacity = '';
      this.wake();
    };
    clearTimeout(this.swap);
    if (this.still) return go();
    this.el.style.opacity = '0';
    this.swap = window.setTimeout(go, 240);
  }
  openFocused() {
    const f = this.frames[this.focus];
    if (f) this.onOpen(f.piece.id);
  }

  private input() {
    const o = { signal: this.ctl.signal };
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    const gap = () => {
      const [a, b] = [...pts.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    this.el.addEventListener('pointerdown', (e) => {
      this.el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = pts.size === 1 ? 0 : 99;
      pinch = gap();
    }, o);
    this.el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return void (this.el.style.cursor = this.hit(e) >= 0 ? 'pointer' : 'grab');
      const [dx, dy] = [e.clientX - p.x, e.clientY - p.y];
      moved += Math.abs(dx) + Math.abs(dy);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const k = (2 * this.lens) / this.el.clientHeight;
      if (pts.size > 1) {
        const d = gap();
        if (pinch && d) this.walk((d - pinch) * k * 2.4);
        pinch = d;
      } else if (moved > 6) this.turn(dx * k, dy * k * 0.7);
    }, o);
    const up = (e: PointerEvent) => {
      const had = pts.delete(e.pointerId);
      pinch = gap();
      if (!had || pts.size || moved > 6 || e.type === 'pointercancel') return;
      const i = this.hit(e);
      if (i >= 0) return this.dive(i);
      // 바닥을 누르면 그 자리로 걸어간다
      const at = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
      this.unfocus();
      if (at && Math.abs(at.x) < this.plan.width / 2 && Math.abs(at.z) < this.plan.depth / 2) Object.assign(this.goal, this.inside(at.x, at.z));
      this.wake();
    };
    this.el.addEventListener('pointerup', up, o);
    this.el.addEventListener('pointercancel', up, o);
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.walk(clamp(-e.deltaY * (e.deltaMode ? 0.12 : 0.0045), -0.9, 0.9));
    }, { ...o, passive: false });
    this.el.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowRight') this.step(1);
      else if (e.key === 'ArrowLeft') this.step(-1);
      else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') this.walk(0.7);
      else if (e.key === 'ArrowDown' || e.key === '-') this.walk(-0.7);
      else if (e.code === 'KeyA' || e.code === 'KeyQ') this.turn(0.25, 0);
      else if (e.code === 'KeyD' || e.code === 'KeyE') this.turn(-0.25, 0);
      else if (e.code === 'KeyW') this.walk(0.7);
      else if (e.code === 'KeyS') this.walk(-0.7);
      else if (e.key === 'Enter' || e.key === ' ') this.focus >= 0 ? this.enterFocused() : this.step(1);
      else if (e.key === 'Escape') this.back();
      else return;
      e.preventDefault();
    }, o);
    document.addEventListener('visibilitychange', () => !document.hidden && this.wake(), o);
  }
  private ray = new THREE.Raycaster();
  private hit(e: { clientX: number; clientY: number }) {
    const r = this.el.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    const h = this.ray.intersectObjects(this.frames.map((f) => f.print), false)[0];
    return h ? this.frames.findIndex((f) => f.print === h.object) : -1;
  }

  // ---------- 사진 올리고 내리기 ----------
  private async fill(f: Frame, full: boolean) {
    if (full) f.state = 'full';
    try {
      const bmp = await createImageBitmap(await f.piece.load(full), { imageOrientation: 'flipY' });
      // 읽는 사이에 다른 방으로 갔으면 버린다
      if (this.dead || !this.frames.includes(f) || (!full && f.state !== 'none')) return bmp.close();
      const t = new THREE.Texture(bmp);
      t.flipY = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.needsUpdate = true;
      this.drop(f);
      f.print.material.map = t;
      f.print.material.color.set('#fff');
      f.print.material.needsUpdate = true;
      if (!full) f.state = 'small';
      this.wake();
    } catch (e) {
      console.warn('[digital-memory] 사진을 걸지 못함', e);
    }
  }
  private drop(f: Frame) {
    const t = f.print.material.map;
    if (!t) return;
    (t.image as ImageBitmap | null)?.close?.();
    t.dispose();
    f.print.material.map = null;
  }

  private wake() {
    if (this.raf || this.dead) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  private tick = (now: number) => {
    this.raf = 0;
    if (this.dead) return;
    const dt = Math.min(0.05, (now - this.last) / 1000) || 0.016;
    this.last = now;
    const k = this.still ? 1 : 1 - Math.exp(-dt * 4.6);
    // 반 바퀴를 넘으면 가까운 쪽으로 돈다
    const full = Math.PI * 2;
    this.pos.yaw += Math.round((this.goal.yaw - this.pos.yaw) / full) * full;
    let rest = 0;
    for (const a of ['x', 'y', 'z', 'yaw', 'pitch'] as const) {
      const d = this.goal[a] - this.pos[a];
      this.pos[a] += d * k;
      rest = Math.max(rest, Math.abs(d));
    }
    this.camera.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.camera.rotation.set(this.pos.pitch, this.pos.yaw, 0, 'YXZ');
    const near = this.frames[this.focus];
    if (near?.state === 'small' && rest < 0.3) void this.fill(near, true);
    this.renderer.render(this.scene, this.camera);
    if (this.diving && rest < 0.02 && near) {
      this.diving = false;
      return this.onEnter(near.piece.id);
    }
    if (rest > 0.001) this.raf = requestAnimationFrame(this.tick);
  };
  private resize() {
    const [w, h] = [this.el.clientWidth, this.el.clientHeight];
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const turned = this.camera.aspect > 1 !== w / h > 1;
    this.camera.aspect = w / h;
    // 세로로 긴 화면에서는 좌우가 좁아지지 않게 넓게 본다
    this.camera.fov = w > h ? 58 : 74;
    this.camera.updateProjectionMatrix();
    if (this.focus >= 0) this.diving ? this.dive(this.focus) : this.look(this.focus);
    else if (turned && this.room >= 0) {
      this.enter();
      Object.assign(this.pos, this.goal);
    }
    this.wake();
  }
  private clear() {
    this.focus = -1;
    this.frames.forEach((f) => this.drop(f));
    this.frames = [];
    this.trash.splice(0).forEach((x) => x.dispose());
    this.hall.traverse((o) => o instanceof THREE.InstancedMesh && o.dispose());
    this.hall.clear();
  }
  stats() {
    return { textures: this.renderer.info.memory.textures, geometries: this.renderer.info.memory.geometries, calls: this.renderer.info.render.calls, frames: this.frames.length, rooms: this.rooms.length, room: this.room, idle: !this.raf };
  }
  dispose() {
    this.dead = true;
    clearTimeout(this.swap);
    cancelAnimationFrame(this.raf);
    this.ctl.abort();
    this.ro.disconnect();
    this.clear();
    this.keep.forEach((s) => s.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
