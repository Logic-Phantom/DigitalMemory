// 내 사진이 없을 때 보여 주는 예시. 그림이라서 층·마스크·깊이를 정확히 알고 있다.
import { rng } from '../engine/spring';
import { packMaps } from './maps';
import type { Memory, Poi, Scene3D } from './types';

type Kind = 'sky' | 'water' | 'plant' | 'land';
interface Part {
  layer: 0 | 1 | 2;
  kind: Kind;
  /** 깊이 0~1 */
  z: number;
  draw: (g: CanvasRenderingContext2D, r: () => number) => void;
}
interface Spec {
  date: string;
  title: string;
  story: string;
  parts: Part[];
  /** 불빛 위치 [x, y, 반지름] (그림 좌표) */
  lights: [number, number, number][];
  pois: Poi[];
  particle: Scene3D['particle'];
}

const W = 1200;
const H = 800;
const DW = 300;
const DH = 200;

const grad = (g: CanvasRenderingContext2D, stops: string[], y0 = 0, y1 = H) => {
  const l = g.createLinearGradient(0, y0, 0, y1);
  stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c));
  return l;
};
const sky = (stops: string[], sun?: [number, number, number, string], stars = 0): Part => ({
  layer: 0, kind: 'sky', z: 0,
  draw: (g, r) => {
    g.fillStyle = grad(g, stops);
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < stars; i++) {
      g.fillStyle = `rgba(255,255,255,${r() * 0.9})`;
      const s = 0.8 + r() * 1.6;
      g.fillRect(r() * W, r() * H * 0.7, s, s);
    }
    if (sun) {
      const [x, y, R, c] = sun;
      const l = g.createRadialGradient(x, y, 0, x, y, R * 7);
      l.addColorStop(0, c);
      l.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 0.5;
      g.fillStyle = l;
      g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
      g.fillStyle = c;
      g.beginPath();
      g.arc(x, y, R, 0, 7);
      g.fill();
    }
    // 옅은 구름
    for (let i = 0; i < 26; i++) {
      const x = r() * W;
      const y = r() * H * 0.5;
      const w = 90 + r() * 240;
      const l = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      l.addColorStop(0, `rgba(255,255,255,${0.05 + r() * 0.1})`);
      l.addColorStop(1, 'rgba(255,255,255,0)');
      g.save();
      g.translate(x, y);
      g.scale(w, w * 0.16);
      g.fillStyle = l;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    }
  },
});
const hill = (layer: 0 | 1 | 2, z: number, y: number, amp: number, c: [string, string], kind: Kind = 'land'): Part => ({
  layer, kind, z,
  draw: (g, r) => {
    const f = 0.004 + r() * 0.004;
    const p = r() * 9;
    g.fillStyle = grad(g, c, y - amp, Math.min(H, y + 260));
    g.beginPath();
    g.moveTo(0, H);
    for (let x = 0; x <= W; x += 5) g.lineTo(x, y - amp * (Math.sin(x * f + p) + 0.45 * Math.sin(x * f * 2.7 + p * 2) + 0.05 * Math.sin(x * 0.11 + p)));
    g.lineTo(W, H);
    g.fill();
  },
});
const sea = (y: number, c: string[]): Part => ({
  layer: 1, kind: 'water', z: 0.42,
  draw: (g, r) => {
    g.fillStyle = grad(g, c, y, H);
    g.fillRect(0, y, W, H - y);
    for (let i = 0; i < 420; i++) {
      const t = r() ** 1.6;
      g.fillStyle = `rgba(255,240,220,${0.05 + r() * 0.22})`;
      g.fillRect(r() * W, y + 3 + t * (H - y), 8 + t * 90, 1 + t * 2.5);
    }
  },
});
const forest = (layer: 1 | 2, z: number, ground: number, count: number, size: number, colors: string[], sides = false): Part => ({
  layer, kind: 'plant', z,
  draw: (g, r) => {
    for (let i = 0; i < count; i++) {
      const u = r();
      const x = sides ? (r() < 0.5 ? u * 0.27 : 1 - u * 0.27) * W : ((i + r()) / count) * W;
      const s = size * (0.7 + r() * 0.6);
      const y = ground + r() * size * 0.25;
      g.strokeStyle = '#2a1f1a';
      g.lineWidth = s * 0.055;
      g.beginPath();
      g.moveTo(x, y + s * 0.3);
      g.quadraticCurveTo(x + (r() - 0.5) * s * 0.2, y - s * 0.3, x, y - s * 0.6);
      g.stroke();
      for (let k = 0; k < 190; k++) {
        const a = r() * 6.283;
        const d = Math.sqrt(r()) * s * 0.46;
        g.fillStyle = colors[Math.floor(r() * colors.length)]!;
        g.globalAlpha = 0.55 + r() * 0.45;
        g.beginPath();
        g.ellipse(x + Math.cos(a) * d, y - s * 0.72 + Math.sin(a) * d * 0.8, s * (0.02 + r() * 0.035), s * (0.015 + r() * 0.025), r() * 3, 0, 7);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  },
});
const grass = (y: number, c: [string, string], blade: string): Part => ({
  layer: 2, kind: 'plant', z: 0.92,
  draw: (g, r) => {
    g.fillStyle = grad(g, c, y, H);
    g.beginPath();
    g.moveTo(0, H);
    for (let x = 0; x <= W; x += 10) g.lineTo(x, y + Math.sin(x * 0.006) * 14);
    g.lineTo(W, H);
    g.fill();
    g.strokeStyle = blade;
    for (let i = 0; i < 900; i++) {
      const x = r() * W;
      const b = y + r() * (H - y) + 20;
      g.globalAlpha = 0.25 + r() * 0.5;
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      g.moveTo(x, b);
      g.quadraticCurveTo(x, b - 16, x + (r() - 0.5) * 18, b - 22 - r() * 26);
      g.stroke();
    }
    g.globalAlpha = 1;
  },
});
const city = (layer: 1 | 2, z: number, base: number, tall: number, c: string, win: string): Part => ({
  layer, kind: 'land', z,
  draw: (g, r) => {
    for (let x = -20; x < W; ) {
      const w = 50 + r() * 90;
      const h = tall * (0.35 + r() * 0.65);
      g.fillStyle = c;
      g.fillRect(x, base - h, w, H);
      for (let yy = base - h + 14; yy < base; yy += 19)
        for (let xx = x + 9; xx < x + w - 10; xx += 15)
          if (r() < 0.36) {
            g.fillStyle = win;
            g.globalAlpha = 0.35 + r() * 0.65;
            g.fillRect(xx, yy, 6, 9);
            g.globalAlpha = 1;
          }
      x += w + 4;
    }
  },
});

const SPECS: Spec[] = [
  { date: '2023-08-05T19:20', title: '여름 바다', story: '해가 질 때까지 아무 말 없이 파도만 봤다.', particle: 'dust', lights: [[430, 330, 34]],
    parts: [sky(['#2b6a96', '#7fa9b8', '#f7cfa0'], [430, 330, 34, '#fff0c4']), hill(0, 0.1, 415, 26, ['#5d7f8d', '#4b6d7d']), sea(430, ['#4d8ba3', '#1d5168', '#0d3145']), hill(2, 0.9, 735, 22, ['#c9a877', '#8d6f4b'])],
    pois: [{ u: 0.36, v: 0.41, kind: 'light' }, { u: 0.7, v: 0.62, kind: 'detail' }] },
  { date: '2023-12-24T21:10', title: '눈 오는 밤', story: '가로등 아래로 눈이 쏟아졌다. 사진보다 그 고요함이 더 기억에 남는다.', particle: 'snow', lights: [[250, 470, 12], [905, 455, 12]],
    parts: [sky(['#0b1126', '#26315a', '#4a4f78'], undefined, 160), hill(0, 0.12, 500, 60, ['#2c3659', '#1f2846']), city(1, 0.4, 640, 260, '#151a30', '#ffcf86'),
      { layer: 2, kind: 'land', z: 0.85, draw: (g) => {
        g.fillStyle = grad(g, ['#c4cde6', '#7d89ae'], 640, H);
        g.beginPath(); g.moveTo(0, 690); g.quadraticCurveTo(W / 2, 640, W, 700); g.lineTo(W, H); g.lineTo(0, H); g.fill();
        for (const x of [250, 905]) { g.fillStyle = '#10131f'; g.fillRect(x - 4, 470, 8, 235); g.fillStyle = '#ffe2a6'; g.beginPath(); g.arc(x, 465, 12, 0, 7); g.fill(); }
      } }],
    pois: [{ u: 0.21, v: 0.58, kind: 'light' }, { u: 0.75, v: 0.57, kind: 'light' }, { u: 0.5, v: 0.62, kind: 'detail' }] },
  { date: '2024-04-06T14:00', title: '벚꽃 길', story: '바람이 불 때마다 꽃잎이 비처럼 내렸다. 걷는 속도가 저절로 느려졌다.', particle: 'petal', lights: [],
    parts: [sky(['#8fbfe6', '#c9def0', '#fbe6ec']), hill(0, 0.12, 470, 50, ['#a9bfa6', '#8fae8a']), forest(1, 0.42, 590, 9, 260, ['#f6c3d3', '#fbdbe5', '#ef9fbb', '#ffe9ef']), grass(660, ['#8fae6c', '#567a45'], '#b9d08a'), forest(2, 0.8, 640, 7, 560, ['#f3b0c6', '#fbd3df', '#e98bab', '#fff0f4'], true)],
    pois: [{ u: 0.2, v: 0.3, kind: 'detail' }, { u: 0.82, v: 0.33, kind: 'detail' }] },
  { date: '2024-10-19T17:10', title: '단풍 든 호수', story: '물 위에 가을이 한 번 더 있었다.', particle: 'leaf', lights: [[780, 300, 30]],
    parts: [sky(['#5c7fa8', '#d9b48c', '#f7cf97'], [780, 300, 30, '#fff2cf']), hill(0, 0.1, 400, 80, ['#6f7894', '#8a7a80']), hill(1, 0.3, 470, 34, ['#a0562f', '#6f3c28'], 'plant'), sea(505, ['#c08a5a', '#5a5a66', '#2a3445']), forest(2, 0.82, 650, 6, 540, ['#d9682b', '#e8952f', '#b5431f', '#f0b84a'], true)],
    pois: [{ u: 0.65, v: 0.375, kind: 'light' }, { u: 0.45, v: 0.72, kind: 'detail' }] },
  { date: '2025-01-01T07:42', title: '첫 해돋이', story: '손이 얼 것 같던 산 정상. 해가 뜨는 순간 다들 동시에 조용해졌다.', particle: 'dust', lights: [[600, 425, 44]],
    parts: [sky(['#16233f', '#6b5470', '#f4a964', '#ffd9a0'], [600, 425, 44, '#fff1c6']), hill(0, 0.08, 480, 46, ['#8d6a78', '#5e4d67']), hill(1, 0.28, 570, 60, ['#4d4462', '#2f2c48']), hill(1, 0.45, 640, 46, ['#2f2e4a', '#1c1d33']), hill(2, 0.88, 740, 34, ['#17182a', '#0b0c16'])],
    pois: [{ u: 0.5, v: 0.53, kind: 'light' }, { u: 0.25, v: 0.7, kind: 'detail' }] },
];

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
};
const blob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('그림 변환 실패'))), 'image/webp', 0.9));

async function paint(s: Spec, seed: number): Promise<Memory> {
  const n = DW * DH;
  const depth = new Uint8Array(n * 4);
  const alpha = new Uint8Array(n * 4).fill(255);
  const masks = new Uint8Array(n * 4).fill(255);
  for (let i = 0; i < n; i++) alpha.set([0, 0, 0, 255], i * 4), masks.set([0, 0, 0, 255], i * 4);
  // 그림이 없는 곳의 깊이도 같은 층 값으로 채워야 경계가 길게 늘어나지 않는다
  for (const l of [1, 2] as const) {
    const z = s.parts.find((p) => p.layer === l)?.z ?? 0.5;
    for (let i = 0; i < n; i++) depth[i * 4 + l] = z * 255;
  }
  const layers = [canvas(W, H), canvas(W, H), canvas(W, H)] as const;
  const [full, fg] = canvas(W, H);
  s.parts.forEach((p, pi) => {
    const [c, g] = canvas(W, H);
    p.draw(g, rng(seed * 100 + pi));
    // 부분의 알파를 작게 줄여 깊이·마스크에 새긴다
    const [, sg] = canvas(DW, DH);
    sg.drawImage(c, 0, 0, DW, DH);
    const a = sg.getImageData(0, 0, DW, DH).data;
    const k = { sky: 0, water: 1, plant: 2, land: -1 }[p.kind];
    for (let i = 0; i < n; i++) {
      const v = a[i * 4 + 3]! / 255;
      if (v < 0.02) continue;
      const o = i * 4;
      const y = Math.floor(i / DW) / DH;
      // 물과 땅은 아래로 갈수록 가까워진다
      const z = p.kind === 'water' ? p.z * (0.35 + Math.max(0, y - 0.5) * 1.3) : p.z;
      depth[o + p.layer] = depth[o + p.layer]! * (1 - v) + z * 255 * v;
      if (p.layer > 0) alpha[o + p.layer - 1] = Math.max(alpha[o + p.layer - 1]!, v * 255);
      for (let j = 0; j < 3; j++) masks[o + j] = masks[o + j]! * (1 - v) + (j === k ? 255 : 0) * v;
    }
    // 앞 층의 투명한 부분에도 이웃 색을 깔아 경계가 검게 번지지 않게 한다
    const lg = layers[p.layer][1];
    if (p.layer > 0) {
      lg.globalCompositeOperation = 'destination-over';
      lg.filter = 'blur(14px)';
      for (let q = 0; q < 4; q++) lg.drawImage(c, 0, 0);
      lg.filter = 'none';
      lg.globalCompositeOperation = 'source-over';
    }
    lg.drawImage(c, 0, 0);
    fg.drawImage(c, 0, 0);
  });
  for (const [x, y, r] of s.lights)
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(((i % DW) / DW) * W - x, (Math.floor(i / DW) / DH) * H - y);
      depth[i * 4 + 3] = Math.max(depth[i * 4 + 3]!, 255 * Math.max(0, Math.min(1, (r * 1.5 - d) / (r * 0.6))));
    }
  const [, one] = canvas(1, 1);
  one.drawImage(full, 0, 0, 1, 1);
  const px = one.getImageData(0, 0, 1, 1).data;
  const date = new Date(s.date).getTime();
  return {
    id: `sample-${seed}`, date, title: s.title, story: s.story, source: 'sample', photo: await blob(full),
    scene: { w: W, h: H, dw: DW, dh: DH, colors: (await Promise.all(layers.map(([c]) => blob(c)))) as Scene3D['colors'], maps: await packMaps({ depth, alpha, masks }), pois: s.pois, tint: [px[0]! / 255, px[1]! / 255, px[2]! / 255], particle: s.particle, quality: 'ai' },
  };
}

export const paintSamples = () => Promise.all(SPECS.map((s, i) => paint(s, i + 1)));
