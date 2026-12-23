// 사진 바깥 풍경 이어 그리기. 원본에서 시작해 한 방향씩 넓히며 360도 그림(등장방형) 하나를 채운다.
// 원본이 있던 자리는 덮어쓰지 않는다. 기하 계산은 이 기기에서, 그림은 Cloudflare Workers AI 가 그린다.
import { clamp } from '../engine/spring';

export const PANO_W = 4096;
export const PANO_H = 2048;
/** 채운 곳을 적는 작은 지도의 배율(paste 에서 >> 2 로 나눈다) */
const Q = 4;
const [MW, MH] = [PANO_W / Q, PANO_H / Q];
const RAD = Math.PI / 180;
/** 휴대폰 기본 카메라의 긴 변 시야각 */
const LONG = 70 * RAD;
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
export interface Shot {
  /** up, down, side = 그 방향 하나, rest = 남은 곳 전부를 펼친 그림으로 */
  job: 'up' | 'down' | 'side' | 'rest';
  yaw: number;
  pitch: number;
  /** 화면 반쪽의 tan */
  tan: number;
}

/** 사진이 차지하는 시야(가로, 세로 tan) */
export function spreadOf(ratio: number): { x: number; y: number } {
  const t = Math.tan(LONG / 2);
  return ratio >= 1 ? { x: t, y: t / ratio } : { x: t * ratio, y: t };
}
/**
 * 원본의 위와 아래, 양옆, 그 너머, 남은 곳 전부, 그리고 뒤를 한 번 더 또렷하게.
 * 위아래를 먼저 그려야 머리 위와 발밑이 왼쪽, 오른쪽 그림의 조각으로 갈라지지 않는다.
 */
export function plan(ratio: number): Shot[] {
  const half = Math.atan(spreadOf(ratio).x) / RAD;
  // 원본이 화면에 넉넉히 걸려야 모델이 이어 그린다. 세로 사진은 폭이 좁아 더 조금씩 넓힌다
  const a = ratio >= 1 ? 48 : half + 6;
  const side = (deg: number): Shot => ({ job: 'side', yaw: deg * RAD, pitch: 0, tan: 1 });
  // 위는 더 젖혀 머리 꼭대기를 조금 넘긴다. 45도면 그림의 끝이 꼭대기에 걸려 이음매가 보인다
  const up: Shot = { job: 'up', yaw: 0, pitch: 55 * RAD, tan: 1 };
  const down: Shot = { job: 'down', yaw: 0, pitch: -45 * RAD, tan: 1 };
  return [up, down, side(a), side(-a), side(98), side(-98), { job: 'rest', yaw: Math.PI, pitch: 0, tan: 0 }, side(180)];
}
/** 오래 걸리는 계산 사이에 화면이 멈추지 않게 한 번씩 쉰다. setTimeout 은 다른 탭을 보는 동안 1초씩 늦어져 쓰지 않는다 */
const breathe = () =>
  new Promise<void>((ok) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      ok();
    };
    c.port2.postMessage(0);
  });

export class Surround {
  readonly rgba = new Uint8ClampedArray(PANO_W * PANO_H * 4).fill(255);
  /** 1 = 또렷한 그림이 있는 곳 */
  readonly known = new Float32Array(MW * MH);
  /** 남은 곳을 rest 로 채운 뒤에는 빈 곳이 없다 */
  private filled = false;

  /** 붙일 때 섞을 폭. 무늬가 적은 높은 하늘은 넓게 섞어 이음매를 숨기고, 원본이 있는 높이에서는 좁게 둔다 */
  private feather(): Float32Array {
    const near = blur(this.known, MW, MH, 14);
    const wide = blur(this.known, MW, MH, 44);
    for (let y = 0; y < MH / 2; y++) {
      const t = clamp((90 - ((y + 0.5) / MH) * 180 - 36) / 14, 0, 1);
      if (t) for (let x = 0; x < MW; x++) near[y * MW + x] = near[y * MW + x]! * (1 - t) + wide[y * MW + x]! * t;
    }
    return near;
  }

  /** 그림을 그 방향에 붙인다. 이미 있던 곳은 가장자리에서만 부드럽게 섞는다 */
  async paste(img: Pixels, yaw: number, pitch: number, tx: number, ty: number) {
    const keep = this.feather();
    const seen = new Uint8Array(MW * MH);
    const { data, width: w, height: h } = img;
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    // 800만 점을 도는 곳이라 배열을 새로 만들지 않고, 삼각함수는 미리 계산해 둔다
    const { rgba, known } = this;
    const sin = new Float64Array(PANO_W);
    const cos = new Float64Array(PANO_W);
    for (let i = 0; i < PANO_W; i++) {
      const lon = ((i + 0.5) / PANO_W - 0.5) * 2 * Math.PI;
      sin[i] = Math.sin(lon);
      cos[i] = Math.cos(lon);
    }
    for (let j = 0; j < PANO_H; j++) {
      if (j % 64 === 0) await breathe();
      const lat = (0.5 - (j + 0.5) / PANO_H) * Math.PI;
      const cl = Math.cos(lat);
      const y0 = Math.sin(lat);
      for (let i = 0; i < PANO_W; i++) {
        const x0 = sin[i]! * cl;
        const z0 = cos[i]! * cl;
        const x = x0 * cy - z0 * sy;
        const f = x0 * sy + z0 * cy;
        const z = y0 * sp + f * cp;
        if (z < 0.01) continue;
        const u = x / z / tx;
        const v = -(y0 * cp - f * sp) / z / ty;
        if (u < -1 || u > 1 || v < -1 || v > 1) continue;
        const m = (j >> 2) * MW + (i >> 2);
        seen[m]!++;
        const a = known[m]! ? clamp(sample1(keep, i / Q - 0.375, j / Q - 0.375) * 2 - 1, 0, 1) : 0;
        if (a >= 1) continue;
        const px = clamp(((u + 1) / 2) * w - 0.5, 0, w - 1.001);
        const py = clamp(((v + 1) / 2) * h - 0.5, 0, h - 1.001);
        const ix = Math.floor(px);
        const iy = Math.floor(py);
        const fx = px - ix;
        const fy = py - iy;
        const s = (iy * w + ix) * 4;
        const o = (j * PANO_W + i) * 4;
        for (let c = 0; c < 3; c++) {
          const n = (data[s + c]! * (1 - fx) + data[s + 4 + c]! * fx) * (1 - fy) + (data[s + w * 4 + c]! * (1 - fx) + data[s + w * 4 + 4 + c]! * fx) * fy;
          rgba[o + c] = rgba[o + c]! * a + n * (1 - a);
        }
      }
    }
    // 일부만 칠한 칸을 다 찬 것으로 치면 이음매에 빈 점이 남는다
    for (let i = 0; i < seen.length; i++) if (seen[i] === Q * Q) this.known[i] = 1;
  }

  /** 그 방향에서 본 그림. 빈 곳은 둘레 색을 흐리게 번지게 해 둔다 */
  look(s: Shot, size: number): { img: Pixels; have: Uint8Array } {
    const n = size * size;
    const rgb = new Float32Array(n * 3);
    const have = new Uint8Array(n);
    const [cy, sy, cp, sp] = [Math.cos(s.yaw), Math.sin(s.yaw), Math.cos(s.pitch), Math.sin(s.pitch)];
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const k = j * size + i;
      let full = 1;
      // 한 점을 네 번 떠서 잔무늬가 깨지지 않게 한다
      for (let q = 0; q < 4; q++) {
        const x = (((i + 0.25 + (q & 1) * 0.5) / size) * 2 - 1) * s.tan;
        const y = (1 - ((j + 0.25 + (q >> 1) * 0.5) / size) * 2) * s.tan;
        const yy = y * cp + sp;
        const f = cp - y * sp;
        const lon = Math.atan2(x * cy + f * sy, f * cy - x * sy);
        const lat = Math.atan2(yy, Math.hypot(x, f));
        const px = Math.min(PANO_W - 1, Math.floor((lon / 2 / Math.PI + 0.5) * PANO_W));
        const py = Math.min(PANO_H - 1, Math.floor((0.5 - lat / Math.PI) * PANO_H));
        if (!this.known[Math.floor(py / Q) * MW + Math.floor(px / Q)]) full = 0;
        const o = (py * PANO_W + px) * 4;
        for (let c = 0; c < 3; c++) rgb[k * 3 + c]! += this.rgba[o + c]! / 4;
      }
      have[k] = full;
    }
    const m = Float32Array.from(have);
    if (this.filled) return { img: pack(rgb, size, size), have };
    for (let k = 0; k < n; k++) if (!have[k]) rgb.fill(0, k * 3, k * 3 + 3);
    if (s.job === 'up') {
      this.skyTone(rgb, have, s, size);
      return { img: pack(rgb, size, size), have };
    }
    return { img: pack(spread(rgb, m, size, size), size, size), have };
  }

  /** 위를 볼 때의 빈 곳. 둘레 색을 그냥 번지게 하면 땅과 건물 색이 하늘에 섞이므로, 하늘 끝의 색만 위로 늘린다 */
  private skyTone(rgb: Float32Array, have: Uint8Array, s: Shot, size: number) {
    const H = 128;
    const { data } = this.lookAround(H).img;
    const [cy, sy, cp, sp] = [Math.cos(s.yaw), Math.sin(s.yaw), Math.cos(s.pitch), Math.sin(s.pitch)];
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const k = j * size + i;
      if (have[k]) continue;
      const x = (((i + 0.5) / size) * 2 - 1) * s.tan;
      const y = (1 - ((j + 0.5) / size) * 2) * s.tan;
      const f = cp - y * sp;
      const lon = Math.atan2(x * cy + f * sy, f * cy - x * sy);
      const lat = Math.atan2(y * cp + sp, Math.hypot(x, f));
      // 펼친 그림은 뒤쪽이 가운데다
      const px = ((lon / Math.PI / 2 + 1) * 2 * H - 0.5 + 2 * H) % (2 * H);
      const py = clamp((0.5 - lat / Math.PI) * H - 0.5, 0, H - 1);
      const [x0, y0] = [Math.floor(px), Math.floor(py)];
      const [x1, y1] = [(x0 + 1) % (2 * H), Math.min(H - 1, y0 + 1)];
      const [fx, fy] = [px - x0, py - y0];
      for (let c = 0; c < 3; c++) rgb[k * 3 + c] = (data[(y0 * 2 * H + x0) * 4 + c]! * (1 - fx) + data[(y0 * 2 * H + x1) * 4 + c]! * fx) * (1 - fy) + (data[(y1 * 2 * H + x0) * 4 + c]! * (1 - fx) + data[(y1 * 2 * H + x1) * 4 + c]! * fx) * fy;
    }
  }

  /** 뒤쪽이 가운데 오게 펼친 그림. 가로는 세로의 두 배 */
  lookAround(h: number): { img: Pixels; have: Uint8Array } {
    const w = h * 2;
    const k = PANO_H / h;
    const rgb = new Float32Array(w * h * 3);
    const have = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = y * w + x;
      let full = 1;
      for (let b = 0; b < k; b += 2) for (let a = 0; a < k; a += 2) {
        const px = (x * k + a + PANO_W / 2) % PANO_W;
        const py = y * k + b;
        if (!this.known[(py >> 2) * MW + (px >> 2)]) full = 0;
        for (let c = 0; c < 3; c++) rgb[o * 3 + c]! += this.rgba[(py * PANO_W + px) * 4 + c]! / ((k / 2) * (k / 2));
      }
      have[o] = full;
      if (!full) rgb.fill(0, o * 3, o * 3 + 3);
    }
    return { img: pack(hint(rgb, have, w, h), w, h), have };
  }
  /** 펼친 그림으로 또렷하지 않은 곳을 모두 채운다 */
  async pasteAround(img: Pixels) {
    const keep = this.feather();
    const { rgba, known } = this;
    softPole(img);
    const { data, width: w, height: h } = img;
    for (let j = 0; j < PANO_H; j++) {
      if (j % 64 === 0) await breathe();
      const py = clamp(((j + 0.5) / PANO_H) * h - 0.5, 0, h - 1.001);
      const iy = Math.floor(py);
      const fy = py - iy;
      for (let i = 0; i < PANO_W; i++) {
        const a = known[(j >> 2) * MW + (i >> 2)]! ? clamp(sample1(keep, i / Q - 0.375, j / Q - 0.375) * 2 - 1, 0, 1) : 0;
        if (a >= 1) continue;
        const px = clamp((((i + PANO_W / 2) % PANO_W) + 0.5) / PANO_W * w - 0.5, 0, w - 1.001);
        const ix = Math.floor(px);
        const fx = px - ix;
        const s = (iy * w + ix) * 4;
        const o = (j * PANO_W + i) * 4;
        for (let c = 0; c < 3; c++) {
          const n = (data[s + c]! * (1 - fx) + data[s + 4 + c]! * fx) * (1 - fy) + (data[s + w * 4 + c]! * (1 - fx) + data[s + w * 4 + 4 + c]! * fx) * fy;
          rgba[o + c] = rgba[o + c]! * a + n * (1 - a);
        }
      }
    }
    this.filled = true;
  }
}

/**
 * 이음매의 색 차이를 새 그림 안쪽으로 서서히 풀어 준다. 겹치는 곳에서 원래 그림과의 차이를 거칠게 재고,
 * 그 차이를 빈 곳까지 부드럽게 번지게 해 더한다. 무늬는 그대로 두고 넓은 색만 맞춘다.
 */
export function matchTone(out: Pixels, ref: Pixels, have: Uint8Array) {
  const gh = 32;
  const gw = Math.round((gh * ref.width) / ref.height);
  const cell = ref.height / gh;
  const diff = new Float32Array(gw * gh * 3);
  const m = new Float32Array(gw * gh);
  const [kx, ky] = [out.width / ref.width, out.height / ref.height];
  for (let g = 0; g < gw * gh; g++) {
    const [gx, gy] = [g % gw, Math.floor(g / gw)];
    const sum = [0, 0, 0];
    let n = 0;
    for (let j = Math.floor(gy * cell); j < (gy + 1) * cell; j++) for (let i = Math.floor(gx * cell); i < (gx + 1) * cell; i++) {
      if (!have[j * ref.width + i]) continue;
      const p = (Math.floor((j + 0.5) * ky) * out.width + Math.floor((i + 0.5) * kx)) * 4;
      const q = (j * ref.width + i) * 4;
      for (let c = 0; c < 3; c++) sum[c]! += ref.data[q + c]! - out.data[p + c]!;
      n++;
    }
    // 귀퉁이만 걸친 칸은 믿지 않는다
    if (n < (cell * cell) / 2) continue;
    m[g] = 1;
    // 물체가 다르게 그려진 곳의 큰 차이가 얼룩으로 번지지 않게 한다
    for (let c = 0; c < 3; c++) diff[g * 3 + c] = clamp(sum[c]! / n, -45, 45);
  }
  if (!m.some((v) => v)) return;
  const full = spread(diff, m, gw, gh);
  for (let y = 0; y < out.height; y++) {
    const py = clamp(((y + 0.5) / out.height) * gh - 0.5, 0, gh - 1);
    const y0 = Math.floor(py);
    const y1 = Math.min(gh - 1, y0 + 1);
    const fy = py - y0;
    for (let x = 0; x < out.width; x++) {
      const px = clamp(((x + 0.5) / out.width) * gw - 0.5, 0, gw - 1);
      const x0 = Math.floor(px);
      const x1 = Math.min(gw - 1, x0 + 1);
      const fx = px - x0;
      const o = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const d = (full[(y0 * gw + x0) * 3 + c]! * (1 - fx) + full[(y0 * gw + x1) * 3 + c]! * fx) * (1 - fy) + (full[(y1 * gw + x0) * 3 + c]! * (1 - fx) + full[(y1 * gw + x1) * 3 + c]! * fx) * fy;
        out.data[o + c] = out.data[o + c]! + d;
      }
    }
  }
}

/** 펼친 그림의 꼭대기는 한 점으로 모이므로 가로 무늬가 부챗살처럼 보인다. 위로 갈수록 모이는 만큼 가로로 흐린다 */
export function softPole({ data, width: w, height: h }: Pixels) {
  const row = new Float32Array(w * 3);
  for (let y = 0; y < h / 4; y++) {
    const lat = (0.5 - (y + 0.5) / h) * Math.PI;
    const r = Math.min((w >> 1) - 1, Math.round(w * 0.012 * (1 / Math.cos(lat) - Math.SQRT2)));
    if (r < 1) continue;
    const o = y * w * 4;
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += data[o + ((x + w) % w) * 4 + c]!;
      for (let x = 0; x < w; x++) {
        row[x * 3 + c] = s / (2 * r + 1);
        s += data[o + ((x + r + 1) % w) * 4 + c]! - data[o + ((x - r + w) % w) * 4 + c]!;
      }
    }
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[o + x * 4 + c] = row[x * 3 + c]!;
  }
}

function pack(rgb: Float32Array, width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) data[i * 4 + c] = rgb[i * 3 + c]!;
  return { data, width, height };
}
const sample1 = (a: Float32Array, x: number, y: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const r0 = clamp(iy, 0, MH - 1) * MW;
  const r1 = clamp(iy + 1, 0, MH - 1) * MW;
  const c0 = (ix + MW) % MW;
  const c1 = (ix + 1) % MW;
  return (a[r0 + c0]! * (1 - fx) + a[r0 + c1]! * fx) * (1 - fy) + (a[r1 + c0]! * (1 - fx) + a[r1 + c1]! * fx) * fy;
};
/** 가로로는 한 바퀴 이어진 상자 흐림 */
function blur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + ((x + w) % w)]!;
    for (let x = 0; x < w; x++) {
      t[y * w + x] = s / n;
      s += src[y * w + ((x + r + 1) % w)]! - src[y * w + ((x - r + w) % w)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      s += t[Math.min(h - 1, y + r + 1) * w + x]! - t[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}
/**
 * 펼친 그림의 빈 곳에 넣을 단서. 또렷한 곳의 위쪽 끝 색은 하늘로, 아래쪽 끝 색은 바닥으로 늘린다.
 * 모델이 덜 그려도 흐린 하늘과 바닥으로 보이게 하려는 것이다.
 */
function hint(rgb: Float32Array, have: Uint8Array, w: number, h: number): Float32Array {
  const m = Float32Array.from(have);
  const out = new Float32Array(rgb);
  for (const down of [false, true]) {
    const edge = new Int32Array(w).fill(-1);
    const tone = new Float32Array(w * 3);
    const mean = [0, 0, 0];
    const lum = new Float32Array(w);
    // 하늘은 끝의 색만 본다. 깊이 보면 나무와 지붕 색이 섞인다
    const deep = down ? 6 : 2;
    let n = 0;
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < h / 2 && edge[x]! < 0; k++) if (have[(down ? h - 1 - k : k) * w + x]) edge[x] = k;
      if (edge[x]! < 0) continue;
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = 0; k < deep; k++) v += rgb[((down ? h - 1 - edge[x]! - k : edge[x]! + k) * w + x) * 3 + c]! / deep;
        tone[x * 3 + c] = v;
        lum[x]! += v / 3;
      }
    }
    // 위쪽 끝에 걸린 나무, 건물은 하늘보다 어둡다. 밝은 기둥만 하늘로 친다. 원본의 옆 모서리처럼 낮은 곳의 끝도 덜 믿는다
    const seen = [...edge.keys()].filter((x) => edge[x]! >= 0);
    const bright = seen.map((x) => lum[x]!).sort((a, b) => a - b)[Math.floor(seen.length * 0.85)] ?? 0;
    const high = Math.min(...seen.map((x) => edge[x]!));
    const trust = (x: number) => (down ? 1 : (lum[x]! > bright * 0.8 ? 1 : 0.002) / (1 + ((edge[x]! - high) / h) * 40));
    for (const x of seen) {
      const t = trust(x);
      n += t;
      for (let c = 0; c < 3; c++) mean[c]! += tone[x * 3 + c]! * t;
    }
    if (!n) continue;
    for (let x = 0; x < w; x++) {
      // 이웃한 기둥끼리 섞어 세로 줄무늬가 생기지 않게 한다
      const near = [0, 0, 0];
      let q = 0;
      for (let d = -24; d <= 24; d += 2) {
        const i = (x + d + w) % w;
        if (edge[i]! < 0) continue;
        // 먼 기둥은 조금씩만 섞어야 부챗살 같은 경계가 없다
        const t = down ? 1 : trust(i) * (1 - Math.abs(d) / 26);
        q += t;
        for (let c = 0; c < 3; c++) near[c]! += tone[i * 3 + c]! * t;
      }
      if (!down) {
        // 가까이에 하늘이 없으면 전체 하늘색으로 채운다
        q += 0.15;
        for (let c = 0; c < 3; c++) near[c]! += (mean[c]! / n) * 0.15;
      }
      const top = edge[x]! < 0 ? 0 : edge[x]!;
      for (let k = 0; k < top; k++) {
        const y = down ? h - 1 - k : k;
        // 꼭대기로 갈수록 한 가지 색으로 모인다
        const t = k / top;
        for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = (near[c]! / q) * t + (mean[c]! / n) * (1 - t);
        m[y * w + x] = 1;
      }
    }
  }
  // 아무것도 없는 기둥(뒤쪽)은 같은 높이의 양옆 색을 이어 하늘과 바다가 섞이지 않게 한다
  const bare = (x: number) => {
    for (let y = 0; y < h; y++) if (have[y * w + ((x + w) % w)]) return false;
    return true;
  };
  for (let x = 0; x < w; x++) {
    if (!bare(x)) continue;
    let a = 1;
    let b = 1;
    while (a < w && bare(x - a)) a++;
    while (b < w && bare(x + b)) b++;
    if (a >= w || b >= w) break;
    for (let y = 0; y < h; y++) {
      for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = (out[(y * w + ((x - a + w) % w)) * 3 + c]! * b + out[(y * w + ((x + b) % w)) * 3 + c]! * a) / (a + b);
      m[y * w + x] = 1;
    }
  }
  return spread(out, m, w, h);
}
/** 반씩 줄이며 평균을 내고 다시 늘려 빈 곳을 채운다. rgb 는 빈 곳이 0 이어야 한다 */
export function spread(rgb: Float32Array, m: Float32Array, w: number, h: number): Float32Array {
  if (w <= 2 || h <= 2) {
    const s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < w * h; i++) {
      n += m[i]!;
      for (let c = 0; c < 3; c++) s[c]! += rgb[i * 3 + c]!;
    }
    return rgb.map((_, i) => s[i % 3]! / Math.max(n, 1e-6));
  }
  const [W, H] = [w >> 1, h >> 1];
  const low = new Float32Array(W * H * 3);
  const lm = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = y * W + x;
    const four = [(2 * y) * w + 2 * x, (2 * y) * w + 2 * x + 1, (2 * y + 1) * w + 2 * x, (2 * y + 1) * w + 2 * x + 1];
    const sum = four.reduce((n, i) => n + m[i]!, 0);
    lm[o] = Math.min(1, sum);
    if (sum) for (let c = 0; c < 3; c++) low[o * 3 + c] = (four.reduce((n, i) => n + rgb[i * 3 + c]!, 0) / sum) * lm[o]!;
  }
  const big = spread(low, lm, W, H);
  const out = new Float32Array(rgb);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (m[i]! >= 1) continue;
    const px = clamp(x / 2 - 0.25, 0, W - 1);
    const py = clamp(y / 2 - 0.25, 0, H - 1);
    const [x0, y0] = [Math.floor(px), Math.floor(py)];
    const [x1, y1] = [Math.min(W - 1, x0 + 1), Math.min(H - 1, y0 + 1)];
    const [fx, fy] = [px - x0, py - y0];
    for (let c = 0; c < 3; c++) {
      const v = (big[(y0 * W + x0) * 3 + c]! * (1 - fx) + big[(y0 * W + x1) * 3 + c]! * fx) * (1 - fy) + (big[(y1 * W + x0) * 3 + c]! * (1 - fx) + big[(y1 * W + x1) * 3 + c]! * fx) * fy;
      out[i * 3 + c]! += v * (1 - m[i]!);
    }
  }
  return out;
}

// ---------- 브라우저와 서버 ----------
export interface Quota {
  photos: number;
  perDay: number;
}
export class DrawError extends Error {
  constructor(readonly code: string) {
    super(
      { daily_limit: '오늘 무료로 그릴 수 있는 양을 다 썼습니다. 내일 오전 9시 뒤에 이어서 할 수 있습니다.', locked: '들어온 지 오래되어 잠겼습니다. 새로 고침해 암호를 다시 넣어 주세요.', not_configured: '이 서버에는 주변 그리기가 켜져 있지 않습니다.', budget_unavailable: '무료 한도를 확인하지 못해 그리지 않았습니다.' }[code] ?? '그림을 받지 못했습니다. 잠시 뒤 이어서 해 보세요.',
    );
  }
}
async function call(path: string, body?: FormData): Promise<Response> {
  const r = await fetch(`/api/sphere/${path}`, body ? { method: 'POST', body } : {}).catch(() => null);
  if (!r) throw new DrawError('offline');
  if (!r.ok) throw new DrawError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'draw_failed');
  return r;
}
export const quota = async () => (await (await call('status')).json()) as Quota;

async function read(b: Blob, long = 0): Promise<Pixels> {
  const bmp = await createImageBitmap(b);
  const k = long ? Math.min(1, long / Math.max(bmp.width, bmp.height)) : 1;
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}
function jpeg(p: Pixels, quality: number): Promise<Blob> {
  const c = new OffscreenCanvas(p.width, p.height);
  c.getContext('2d')!.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality });
}

/** 중간에 멈춰도 그린 데까지 남아 있어 이어서 할 수 있다 */
export class Drawing {
  readonly shots: Shot[];
  done = 0;
  private s: Surround | null = null;
  constructor(private photo: Blob, private ratio: number) {
    this.shots = plan(ratio);
  }
  /** @returns 완성된 360도 그림(JPEG) */
  async run(step: (done: number, total: number) => void, stopped: () => boolean): Promise<Blob | null> {
    if (!this.s) {
      const s = new Surround();
      const t = spreadOf(this.ratio);
      await s.paste(await read(this.photo, 1600), 0, 0, t.x, t.y);
      this.s = s;
    }
    while (this.done < this.shots.length) {
      if (stopped()) return null;
      step(this.done, this.shots.length);
      const shot = this.shots[this.done]!;
      const rest = shot.job === 'rest';
      const { img, have } = rest ? this.s.lookAround(256) : this.s.look(shot, 512);
      const f = new FormData();
      f.set('job', shot.job);
      f.set('image', await jpeg(img, 0.92), 'view.jpg');
      const out = await read(await (await call('draw', f)).blob());
      matchTone(out, img, have);
      if (rest) await this.s.pasteAround(out);
      else await this.s.paste(out, shot.yaw, shot.pitch, shot.tan, shot.tan);
      this.done++;
    }
    return jpeg({ data: this.s.rgba, width: PANO_W, height: PANO_H }, 0.88);
  }
}
