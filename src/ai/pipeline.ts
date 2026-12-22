// 사진 + 깊이 + 분할 마스크 → 걸어 들어갈 수 있는 3개 층. DOM 에 의존하지 않는 순수 계산.
import { clamp, smoothstep } from '../engine/spring';
import type { Maps } from '../data/maps';
import type { Poi, Scene3D } from '../data/types';

export interface Masks {
  sky: Float32Array;
  water: Float32Array;
  plant: Float32Array;
  person: Float32Array;
}
export interface Analysis {
  /** 가까울수록 큰 값(시차, disparity) */
  disp: Float32Array;
  masks: Masks;
}
export type LayerPixels = [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray];
export type Built = Omit<Scene3D, 'colors' | 'quality' | 'particle' | 'maps'> & Maps & { layers: LayerPixels };

export function luminance(rgba: Uint8ClampedArray, n: number): Float32Array {
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = (0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!) / 255;
  return g;
}

export function resample(src: ArrayLike<number>, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const fy = clamp(((y + 0.5) * sh) / dh - 0.5, 0, sh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = clamp(((x + 0.5) * sw) / dw - 0.5, 0, sw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const a = src[y0 * sw + x0]! * (1 - tx) + src[y0 * sw + x1]! * tx;
      const b = src[y1 * sw + x0]! * (1 - tx) + src[y1 * sw + x1]! * tx;
      out[y * dw + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) s += src[y * w + x + r]!;
      if (x - r - 1 >= 0) s -= src[y * w + x - r - 1]!;
      if (x >= 0) tmp[y * w + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) s += tmp[(y + r) * w + x]!;
      if (y - r - 1 >= 0) s -= tmp[(y - r - 1) * w + x]!;
      if (y >= 0) out[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1);
    }
  }
  return out;
}

/** 거친 마스크의 경계를 사진의 실제 윤곽에 맞춘다(guided filter) */
export function guidedFilter(mask: Float32Array, guide: Float32Array, w: number, h: number, r = 8, eps = 1e-3): Float32Array {
  const n = w * h;
  const gg = new Float32Array(n);
  const gm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    gg[i] = guide[i]! * guide[i]!;
    gm[i] = guide[i]! * mask[i]!;
  }
  const mg = boxBlur(guide, w, h, r);
  const mm = boxBlur(mask, w, h, r);
  const mgg = boxBlur(gg, w, h, r);
  const mgm = boxBlur(gm, w, h, r);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (mgm[i]! - mg[i]! * mm[i]!) / (mgg[i]! - mg[i]! * mg[i]! + eps);
    b[i] = mm[i]! - a[i]! * mg[i]!;
  }
  const ma = boxBlur(a, w, h, r);
  const mb = boxBlur(b, w, h, r);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = clamp(ma[i]! * guide[i]! + mb[i]!, 0, 1);
  return out;
}

/** 주변으로 넓힌다(최댓값 필터, 가로·세로 분리) */
export function dilate(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, src[y * w + k]!);
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, tmp[k * w + x]!);
      out[y * w + x] = m;
    }
  return out;
}

/**
 * 빈 곳 채우기(pull-push). 알려진 픽셀을 점점 작은 그림으로 평균 내렸다가 되돌리며 구멍을 메운다.
 * data 는 채널이 섞인 배열(길이 w*h*ch), known 은 0~1 가중치. data 를 직접 고친다.
 */
export function fillHoles(data: Float32Array, known: Float32Array, w: number, h: number, ch: number): void {
  if (w <= 1 && h <= 1) return;
  const cw = Math.max(1, Math.ceil(w / 2));
  const chh = Math.max(1, Math.ceil(h / 2));
  const cd = new Float32Array(cw * chh * ch);
  const ck = new Float32Array(cw * chh);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = known[y * w + x]!;
      if (!k) continue;
      const c = (y >> 1) * cw + (x >> 1);
      ck[c]! += k;
      for (let j = 0; j < ch; j++) cd[c * ch + j]! += data[(y * w + x) * ch + j]! * k;
    }
  let missing = false;
  for (let c = 0; c < ck.length; c++) {
    const k = ck[c]!;
    if (k > 0) for (let j = 0; j < ch; j++) cd[c * ch + j]! /= k;
    ck[c] = Math.min(1, k);
    if (k < 1) missing = true;
  }
  if (missing) fillHoles(cd, ck, cw, chh, ch);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const k = known[i]!;
      if (k >= 1) continue;
      const fx = clamp((x + 0.5) / 2 - 0.5, 0, cw - 1);
      const fy = clamp((y + 0.5) / 2 - 0.5, 0, chh - 1);
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(cw - 1, x0 + 1);
      const y1 = Math.min(chh - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      for (let j = 0; j < ch; j++) {
        const v =
          (cd[(y0 * cw + x0) * ch + j]! * (1 - tx) + cd[(y0 * cw + x1) * ch + j]! * tx) * (1 - ty) +
          (cd[(y1 * cw + x0) * ch + j]! * (1 - tx) + cd[(y1 * cw + x1) * ch + j]! * tx) * ty;
        data[i * ch + j] = data[i * ch + j]! * k + v * (1 - k);
      }
    }
}

/** 깊이를 뒤·중간·앞으로 나누는 두 경계(3분류 Otsu) */
export function splitDepth(disp: Float32Array): [number, number] {
  const B = 64;
  const hist = new Float64Array(B);
  for (const d of disp) hist[Math.min(B - 1, Math.floor(clamp(d, 0, 1) * B))]!++;
  const P = new Float64Array(B + 1);
  const S = new Float64Array(B + 1);
  for (let i = 0; i < B; i++) {
    P[i + 1] = P[i]! + hist[i]!;
    S[i + 1] = S[i]! + hist[i]! * (i + 0.5);
  }
  const part = (a: number, b: number) => {
    const p = P[b]! - P[a]!;
    const s = S[b]! - S[a]!;
    return p ? (s * s) / p : 0;
  };
  let best = -1;
  let t: [number, number] = [0.33, 0.66];
  for (let a = 5; a < B - 14; a++)
    for (let b = a + 10; b < B - 3; b++) {
      const v = part(0, a) + part(a, b) + part(b, B);
      if (v > best) {
        best = v;
        t = [a / B, b / B];
      }
    }
  return t;
}

/** 상·하위 2%를 버리고 0~1 로 맞춘다 */
export function normalize(src: ArrayLike<number>): Float32Array {
  const step = Math.max(1, Math.floor(src.length / 20000));
  const s: number[] = [];
  for (let i = 0; i < src.length; i += step) s.push(src[i]!);
  s.sort((a, b) => a - b);
  const lo = s[Math.floor(s.length * 0.02)]!;
  const hi = s[Math.floor(s.length * 0.98)]!;
  const k = hi - lo > 1e-6 ? 1 / (hi - lo) : 0;
  return Float32Array.from(src, (v) => clamp((v - lo) * k, 0, 1));
}

interface Component {
  px: number[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
export function components(mask: Float32Array, w: number, h: number, minArea: number): Component[] {
  const seen = new Uint8Array(w * h);
  const out: Component[] = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || mask[s]! < 0.5) continue;
    const c: Component = { px: [s], x0: w, x1: 0, y0: h, y1: 0 };
    seen[s] = 1;
    for (let q = 0; q < c.px.length; q++) {
      const i = c.px[q]!;
      const x = i % w;
      const y = (i / w) | 0;
      c.x0 = Math.min(c.x0, x);
      c.x1 = Math.max(c.x1, x);
      c.y0 = Math.min(c.y0, y);
      c.y1 = Math.max(c.y1, y);
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!seen[j] && mask[j]! >= 0.5) {
          seen[j] = 1;
          c.px.push(j);
        }
      }
    }
    if (c.px.length >= minArea) out.push(c);
  }
  return out.sort((a, b) => b.px.length - a.px.length);
}

function argmax(a: Float32Array, w: number, h: number, margin = 0.06): { i: number; v: number } {
  let i = 0;
  let v = -1;
  for (let y = Math.floor(h * margin); y < h * (1 - margin); y++)
    for (let x = Math.floor(w * margin); x < w * (1 - margin); x++)
      if (a[y * w + x]! > v) {
        v = a[y * w + x]!;
        i = y * w + x;
      }
  return { i, v };
}

/** 볼 거리: 사람 머리 → 가장 밝은 곳 → 대비가 큰 곳 */
export function findPois(lum: Float32Array, light: Float32Array, people: Component[], w: number, h: number): Poi[] {
  const pois: Poi[] = [];
  const far = (u: number, v: number) => pois.every((p) => Math.hypot(p.u - u, p.v - v) > 0.16);
  for (const c of people.slice(0, 4)) {
    if (pois.length === 3) break;
    const ph = c.y1 - c.y0 + 1;
    const pw = c.x1 - c.x0 + 1;
    // 공처럼 둥글고 작은 것, 화면 끝에 걸린 조각은 사람으로 보지 않는다
    if (c.px.length < w * h * 0.01 && ph < pw * 1.25) continue;
    // 얼굴 검출 모델을 따로 받지 않고 사람 영역의 맨 위쪽을 머리로 본다
    const size = Math.max(3, Math.min(ph * 0.18, pw * 0.6));
    const peak = c.px.find((i) => ((i / w) | 0) === c.y0)! % w; // 여럿이 붙어 있으면 가장 높은 머리 하나만
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const i of c.px) {
      const y = (i / w) | 0;
      if (y <= c.y0 + size && Math.abs((i % w) - peak) <= size) {
        sx += i % w;
        sy += y;
        n++;
      }
    }
    const u = sx / n / w;
    const v = sy / n / h;
    if (u > 0.05 && u < 0.95 && far(u, v)) pois.push({ u, v, kind: 'person' });
  }
  const r = Math.max(2, Math.round(w * 0.02));
  const lb = boxBlur(light, w, h, r);
  const L = argmax(lb, w, h);
  if (L.v > 0.15) {
    const u = (L.i % w) / w;
    const v = ((L.i / w) | 0) / h;
    if (far(u, v)) pois.push({ u, v, kind: 'light' });
  }
  const edge = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const cx = x / w - 0.5;
      const cy = y / h - 0.5;
      edge[i] = (Math.abs(lum[i + 1]! - lum[i - 1]!) + Math.abs(lum[i + w]! - lum[i - w]!)) * (1 - 1.2 * (cx * cx + cy * cy));
    }
  const eb = boxBlur(edge, w, h, r * 3);
  for (let k = 0; k < 2 && pois.length < 4; k++) {
    const E = argmax(eb, w, h, 0.12);
    if (E.v < 0.01) break;
    const u = (E.i % w) / w;
    const v = ((E.i / w) | 0) / h;
    if (far(u, v)) pois.push({ u, v, kind: 'detail' });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x / w - u, y / h - v) < 0.2) eb[y * w + x] = 0;
  }
  return pois;
}

export function lightMask(lum: Float32Array): Float32Array {
  const s = Float32Array.from(lum).sort();
  // 흐린 날의 하얀 하늘처럼 밝은 면적이 넓으면 기준을 올려 전체가 깜빡이지 않게 한다
  const thr = Math.max(0.72, s[Math.floor(s.length * 0.975)]!);
  const flat = s[Math.floor(s.length * 0.85)]! > thr - 0.04;
  return Float32Array.from(lum, (v) => (flat ? 0 : smoothstep(thr - 0.04, Math.min(1, thr + 0.12), v)));
}

export function buildLayers(rgba: Uint8ClampedArray, w: number, h: number, a: Analysis, dw: number, dh: number, small: Uint8ClampedArray): Built {
  const n = dw * dh;
  const lum = luminance(small, n);
  const sky = guidedFilter(a.masks.sky, lum, dw, dh);
  const water = guidedFilter(a.masks.water, lum, dw, dh);
  const plant = guidedFilter(a.masks.plant, lum, dw, dh);
  const person = guidedFilter(a.masks.person, lum, dw, dh, 4);

  const disp = new Float32Array(n);
  for (let i = 0; i < n; i++) disp[i] = a.disp[i]! * (1 - sky[i]!);
  // 사람은 층 경계에서 반으로 갈라지지 않도록 한 사람을 거의 한 깊이로 모은다
  const people = components(person, dw, dh, n * 0.0015);
  for (const c of people) {
    const s = c.px.map((i) => disp[i]!).sort((x, y) => x - y);
    const med = s[s.length >> 1]!;
    for (const i of c.px) disp[i] = med + (disp[i]! - med) * 0.2;
  }

  const [t1, t2] = splitDepth(disp);
  const soft = 0.025;
  const aMid = Float32Array.from(disp, (d) => smoothstep(t1 - soft, t1 + soft, d));
  const aFront = Float32Array.from(disp, (d) => smoothstep(t2 - soft, t2 + soft, d));
  // 앞 물체의 색이 뒤 층으로 번지지 않게 구멍을 조금 넓혀서 채운다
  const grow = Math.max(2, Math.round(dw / 160));
  const known0 = dilate(aMid, dw, dh, grow).map((v) => (v > 0.02 ? 0 : 1));
  const known1 = dilate(aFront, dw, dh, grow).map((v, i) => (v > 0.02 || aMid[i]! < 0.5 ? 0 : 1));

  const depthOf = (known: Float32Array, lo: number, hi: number) => {
    const d = Float32Array.from(disp);
    if (known.some((k) => k > 0)) fillHoles(d, known, dw, dh, 1);
    return d.map((v) => clamp(v, lo, hi));
  };
  const d0 = depthOf(known0, 0, t1);
  const d1 = depthOf(known1, t1, t2);
  const d2 = disp.map((v) => Math.max(v, t2));

  const N = w * h;
  const colorOf = (known: Float32Array): Uint8ClampedArray => {
    const out = new Uint8ClampedArray(rgba);
    if (!known.some((k) => k > 0)) return out;
    // 채운 색은 어차피 흐릿하므로 작은 그림에서 계산하고, 알려진 픽셀은 원본을 그대로 쓴다
    const f = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) f[i * 3 + j] = small[i * 4 + j]!;
    fillHoles(f, known, dw, dh, 3);
    const k = resample(known, dw, dh, w, h);
    const channel = (j: number) => resample(Float32Array.from({ length: n }, (_, i) => f[i * 3 + j]!), dw, dh, w, h);
    for (let j = 0; j < 3; j++) {
      const c = channel(j);
      for (let i = 0; i < N; i++) if (k[i]! < 0.98) out[i * 4 + j] = rgba[i * 4 + j]! * (k[i]! < 0.5 ? 0 : k[i]!) + c[i]! * (1 - (k[i]! < 0.5 ? 0 : k[i]!));
    }
    return out;
  };

  const light = lightMask(lum);
  const depth = new Uint8Array(n * 4);
  const alpha = new Uint8Array(n * 4);
  const masks = new Uint8Array(n * 4);
  const tint = [0, 0, 0] as [number, number, number];
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    depth.set([d0[i]! * 255, d1[i]! * 255, d2[i]! * 255, light[i]! * 255], o);
    alpha.set([aMid[i]! * 255, aFront[i]! * 255, person[i]! * 255, 255], o);
    const still = 1 - person[i]!; // 사람은 바람에 흔들리지 않는다
    masks.set([sky[i]! * still * 255, water[i]! * still * 255, plant[i]! * still * 255, 255], o);
    for (let j = 0; j < 3; j++) tint[j]! += small[o + j]! / 255 / n;
  }
  return { w, h, dw, dh, layers: [colorOf(known0), colorOf(known1), new Uint8ClampedArray(rgba)], depth, alpha, masks, pois: findPois(lum, light, people, dw, dh), tint };
}

/** 모델을 못 쓸 때의 대체 분석: 색 규칙으로 하늘·식물을 찾고 아래쪽을 가깝게 본다 */
export function basicAnalysis(small: Uint8ClampedArray, w: number, h: number): Analysis {
  const n = w * h;
  const m: Masks = { sky: new Float32Array(n), water: new Float32Array(n), plant: new Float32Array(n), person: new Float32Array(n) };
  const disp = new Float32Array(n);
  const open = new Uint8Array(w).fill(1); // 위에서부터 끊기지 않고 이어진 영역만 하늘
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = small[i * 4]! / 255;
      const g = small[i * 4 + 1]! / 255;
      const b = small[i * 4 + 2]! / 255;
      const l = (r + g + b) / 3;
      const skyish = (b > r * 1.05 && b >= g * 0.98 && l > 0.3) || l > 0.82;
      if (open[x] && skyish && y < h * 0.7) m.sky[i] = 1;
      else open[x] = 0;
      if (g > r * 1.04 && g > b * 1.12 && l > 0.06) m.plant[i] = 1;
      disp[i] = Math.pow(y / h, 1.35);
    }
  return { disp, masks: m };
}
