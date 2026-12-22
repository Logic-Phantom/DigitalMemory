import { describe, expect, it } from 'vitest';
import { basicAnalysis, buildLayers, components, dilate, fillHoles, findPois, lightMask, normalize, splitDepth } from '../src/ai/pipeline';

describe('사진 분석', () => {
  it('빈 곳을 주변 색으로 채우고 알려진 픽셀은 그대로 둔다', () => {
    const w = 33;
    const h = 21;
    const d = new Float32Array(w * h).fill(0.6);
    const k = new Float32Array(w * h).fill(1);
    for (let y = 5; y < 15; y++) for (let x = 8; x < 25; x++) (d[y * w + x] = 99), (k[y * w + x] = 0);
    d[0] = 0.5;
    fillHoles(d, k, w, h, 1);
    expect(d[0]).toBe(0.5);
    expect(d.every((v) => v > 0.45 && v < 0.65)).toBe(true);
  });
  it('세 무리의 깊이를 올바르게 나눈다', () => {
    const d = Float32Array.from({ length: 3000 }, (_, i) => [0.05, 0.45, 0.9][i % 3]! + ((i % 7) - 3) * 0.005);
    const [a, b] = splitDepth(d);
    expect(a).toBeGreaterThan(0.06);
    expect(a).toBeLessThan(0.44);
    expect(b).toBeGreaterThan(0.46);
    expect(b).toBeLessThan(0.89);
  });
  it('값이 모두 같은 깊이도 NaN 없이 처리한다', () => {
    expect(normalize(new Float32Array(50).fill(3)).every((v) => v === 0)).toBe(true);
  });
  it('흐린 날의 하얀 하늘은 불빛으로 보지 않는다', () => {
    const l = new Float32Array(1000).fill(0.95, 0, 400).fill(0.3, 400);
    expect(Math.max(...lightMask(l))).toBe(0);
    const lamp = new Float32Array(1000).fill(0.2).fill(1, 0, 8);
    expect(lightMask(lamp)[0]).toBeGreaterThan(0.5);
  });
  it('볼 거리는 사람 머리가 먼저다', () => {
    const w = 100;
    const h = 80;
    const p = new Float32Array(w * h);
    for (let y = 20; y < 70; y++) for (let x = 60; x < 75; x++) p[y * w + x] = 1;
    const light = new Float32Array(w * h);
    for (let y = 10; y < 16; y++) for (let x = 15; x < 21; x++) light[y * w + x] = 1;
    const r = findPois(new Float32Array(w * h), light, components(p, w, h, 10), w, h);
    expect(r[0]).toMatchObject({ kind: 'person' });
    expect(r[0]!.v).toBeLessThan(0.35);
    expect(r[1]).toMatchObject({ kind: 'light' });
  });
  it('앞 물체를 지운 뒤 층에는 앞 물체의 색이 남지 않는다', () => {
    const w = 120;
    const h = 80;
    const px = new Uint8ClampedArray(w * h * 4);
    const disp = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const front = x > 45 && x < 75 && y > 25;
        px.set(front ? [255, 0, 0, 255] : [40, 80, 200, 255], i * 4);
        disp[i] = front ? 0.95 : y > 60 ? 0.5 : 0.02;
      }
    const z = () => new Float32Array(w * h);
    const b = buildLayers(px, w, h, { disp, masks: { sky: z(), water: z(), plant: z(), person: z() } }, w, h, px);
    const c = (50 * w + 60) * 4;
    expect(b.layers[0][c]).toBeLessThan(60);
    expect(b.layers[2][c]).toBe(255);
    expect(b.alpha[c + 1]).toBe(255);
    expect(b.alpha[(10 * w + 10) * 4]).toBe(0);
  });
  it('AI 없이도 하늘과 풀을 찾는다', () => {
    const w = 20;
    const h = 20;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) px.set(i < 200 ? [120, 170, 230, 255] : [60, 130, 40, 255], i * 4);
    const a = basicAnalysis(px, w, h);
    expect(a.masks.sky[5]).toBe(1);
    expect(a.masks.sky[390]).toBe(0);
    expect(a.masks.plant[390]).toBe(1);
  });
  it('dilate 는 주변으로만 넓힌다', () => {
    const s = new Float32Array(100);
    s[55] = 1;
    expect(dilate(s, 10, 10, 1).reduce((a, b) => a + b)).toBe(9);
  });
});
