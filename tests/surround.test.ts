// 사진 바깥 이어 그리기의 기하 계산: 원본 자리를 지키고 온 방향을 덮는가
import { describe, expect, it } from 'vitest';
import { PANO_H, PANO_W, Surround, clearSky, lowOf, matchTone, plan, restore, softPole, spreadOf } from '../src/ai/surround';

describe('이어 그리기', () => {
  const plain = (w: number, h: number, rgb: [number, number, number]) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!)) });
  const at = (s: Surround, lon: number, lat: number) => {
    const o = (Math.round((0.5 - lat / 180) * PANO_H - 0.5) * PANO_W + Math.round((lon / 360 + 0.5) * PANO_W - 0.5)) * 4;
    return [...s.rgba.slice(o, o + 3)];
  };
  const blank = (s: Surround) => {
    let holes = 0;
    for (let i = 0; i < s.rgba.length; i += 4) if (s.rgba[i]! + s.rgba[i + 1]! + s.rgba[i + 2]! > 420) holes++;
    return holes;
  };
  it.each([4 / 3, 3 / 4])('비율 %f: 여덟 번으로 원본을 지키며 온 방향을 덮는다', async (ratio) => {
    const s = new Surround();
    const t = spreadOf(ratio);
    await s.paste(plain(64, 48, [200, 0, 0]), 0, 0, t.x, t.y);
    // 빠져도 되는 단계를 빼고도 빈 곳이 없어야 한다. 넣은 결과는 아래에서 따로 본다
    for (const p of plan(ratio)) {
      if (p.extra) expect(blank(s)).toBe(0);
      if (p.job === 'rest') {
        const { have } = s.lookAround(64);
        // 펼친 그림의 양 끝이 원본, 가운데가 뒤쪽이다
        expect([have[32 * 128], have[32 * 128 + 64]]).toEqual([1, 0]);
        await s.pasteAround(plain(128, 64, [0, 200, 0]));
        continue;
      }
      const { have } = s.look(p, 64);
      const share = have.reduce((n, v) => n + v, 0) / have.length;
      // 이어 그릴 실마리가 있어야 하고, 그릴 곳도 남아 있어야 한다
      expect(share).toBeGreaterThan(0.08);
      expect(share).toBeLessThan(0.9);
      await s.paste(plain(64, 64, [0, 0, 200]), p.yaw, p.pitch, p.tan, p.tan);
    }
    expect(at(s, 0, 0)).toEqual([200, 0, 0]);
    expect(at(s, 60, 0)).toEqual([0, 0, 200]);
    expect(at(s, 180, 0)).toEqual([0, 0, 200]);
    // 사진 바로 위아래는 끊김 없이 한 장이다. 뒤쪽 위는 펼친 그림이, 뒤쪽 아래는 앞쪽 바닥의 거울이 채운다
    for (const lat of [50, 70, 85, 89, -50, -70, -85]) expect(at(s, 0, lat)).toEqual([0, 0, 200]);
    // 머리 꼭대기를 넘어 뒤로 갈 때 색이 한 번에 바뀌는 선이 없어야 한다
    const over = [89.5, 88, 86.5, 85, 83.5, 82, 80.5, 79, 77.5, 76, 74.5, 73, 71.5, 70].map((lat) => at(s, 180, lat)[1]!);
    for (const [i, v] of over.entries()) if (i) expect(Math.abs(v - over[i - 1]!)).toBeLessThan(60);
    expect(at(s, 180, 62)).toEqual([0, 200, 0]);
    expect(at(s, 180, -65)).toEqual([0, 0, 200]);
    // 처음 색(흰색)이 남은 빈 점이 하나도 없어야 한다
    expect(blank(s)).toBe(0);
  }, 60_000);
  it('빠져도 되는 단계는 온 방향을 채운 뒤에만 있다', () => {
    const l = plan(16 / 9);
    expect(l.filter((p) => p.extra).length).toBe(1);
    expect(l.findIndex((p) => p.extra)).toBeGreaterThan(l.findIndex((p) => p.job === 'rest'));
  });
  it('펼친 그림의 단서는 위가 하늘색, 아래가 땅색이고 양 끝이 이어진다', async () => {
    const s = new Surround();
    const img = plain(64, 64, [0, 0, 220]);
    for (let y = 32; y < 64; y++) for (let x = 0; x < 64; x++) img.data.set([120, 80, 0], (y * 64 + x) * 4);
    for (const yaw of [0, 0.8, -0.8, 1.6, -1.6]) await s.paste(img, yaw, 0, 1, 1);
    const { data } = s.lookAround(64).img;
    const px = (x: number, y: number) => [...data.slice((y * 128 + x) * 4, (y * 128 + x) * 4 + 3)];
    for (const x of [0, 40, 64, 127]) {
      expect(px(x, 1)[2]).toBeGreaterThan(190);
      expect(px(x, 62)[0]).toBeGreaterThan(100);
      expect(px(x, 62)[2]).toBeLessThan(30);
    }
    for (let y = 0; y < 64; y += 9) for (const c of [0, 1, 2]) expect(Math.abs(px(0, y)[c]! - px(127, y)[c]!)).toBeLessThan(12);
  }, 60_000);
  it('위를 이어 그릴 때 빈 하늘에 땅 색이 섞이지 않는다', async () => {
    const s = new Surround();
    const img = plain(64, 48, [90, 140, 220]);
    for (let y = 14; y < 48; y++) for (let x = 0; x < 64; x++) img.data.set([90, 60, 20], (y * 64 + x) * 4);
    const t = spreadOf(4 / 3);
    await s.paste(img, 0, 0, t.x, t.y);
    const { img: v, have } = s.look(plan(4 / 3)[0]!, 64);
    const top = [...have.keys()].filter((i) => !have[i] && i < 64 * 40);
    expect(top.length).toBeGreaterThan(2000);
    for (const i of top) for (const [c, want] of [90, 140, 220].entries()) expect(Math.abs(v.data[i * 4 + c]! - want)).toBeLessThan(6);
  }, 60_000);
  it('사진 위쪽 끝에 나무가 걸려 있어도 하늘 단서는 하늘색이다', async () => {
    const s = new Surround();
    const img = plain(64, 48, [130, 170, 225]);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) if (x < 26 || y > 30) img.data.set([40, 55, 20], (y * 64 + x) * 4);
    const t = spreadOf(4 / 3);
    await s.paste(img, 0, 0, t.x, t.y);
    const v = s.look(plan(4 / 3)[0]!, 64).img;
    for (const [x, y] of [[4, 4], [20, 30], [32, 10], [60, 30]] as const) for (const [c, want] of [130, 170, 225].entries()) expect(Math.abs(v.data[(y * 64 + x) * 4 + c]! - want)).toBeLessThan(20);
  }, 60_000);
  it('위쪽 끝의 밝기가 들쭉날쭉해도 하늘 단서에 줄무늬가 없다', async () => {
    const s = new Surround();
    const img = plain(160, 90, [200, 205, 235]);
    for (let y = 0; y < 90; y++) for (let x = 0; x < 160; x++) {
      if (x > 68 && x < 96) img.data.set([120, 20, 20], (y * 160 + x) * 4);
      else if (x % 3 === 0) img.data.set([245, 245, 250], (y * 160 + x) * 4);
    }
    const t = spreadOf(16 / 9);
    await s.paste(img, 0, 0, t.x, t.y);
    const { width: w, data } = s.lookAround(256).img;
    // 펼친 그림의 양 끝이 사진 쪽이다. 이웃한 칸이 번갈아 밝고 어두우면 줄무늬다
    for (const y of [20, 50, 75]) for (let x = 0; x < w; x++) {
      const at3 = [x, x + 1, x + 2].map((k) => data[(y * w + (k % w)) * 4]!);
      expect(Math.abs(at3[0]! - 2 * at3[1]! + at3[2]!)).toBeLessThanOrEqual(3);
    }
  }, 60_000);
  it('펼친 하늘은 꼭대기에서만 가로로 고르게 하고 지평선은 건드리지 않는다', () => {
    const img = plain(128, 64, [0, 0, 0]);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x += 2) img.data.set([200, 200, 200], (y * 128 + x) * 4);
    softPole(img);
    const gap = (y: number) => Math.abs(img.data[(y * 128 + 10) * 4]! - img.data[(y * 128 + 11) * 4]!);
    expect(gap(0)).toBeLessThan(6);
    expect(gap(20)).toBe(200);
  });
  describe('위를 그린 그림에 새로 생긴 물체', () => {
    const SKY = [90, 160, 230] as [number, number, number];
    const ratio = 16 / 9;
    const up = plan(ratio)[0]!;
    /** 사진(아래쪽 띠)과 모델이 그린 그림. dark 가 참인 곳은 어두운 물체다 */
    const scene = async (inPhoto: (x: number, y: number) => boolean, dark: (x: number, y: number) => boolean, N = 128) => {
      const s = new Surround();
      const photo = plain(160, 90, SKY);
      for (let y = 0; y < 90; y++) for (let x = 0; x < 160; x++) if (inPhoto(x, y)) photo.data.set([60, 30, 30], (y * 160 + x) * 4);
      const t = spreadOf(ratio);
      await s.paste(photo, 0, 0, t.x, t.y);
      const { img, have } = s.look(up, N);
      const out = plain(N, N, SKY);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (dark(x, y)) out.data.set([50, 60, 30], (y * N + x) * 4);
      const cut = clearSky(out, img, have, up, lowOf(ratio));
      return { cut, px: (x: number, y: number) => [...out.data.slice((y * N + x) * 4, (y * N + x) * 4 + 3)] };
    };
    it('하늘뿐인 사진 위에 그린 언덕은 지우고 하늘로 메운다', async () => {
      const r = await scene(() => false, (_, y) => y > 92);
      expect(r.cut).toBeGreaterThan(0);
      for (const x of [40, 64, 90]) for (const y of [95, 100, 104, 112]) r.px(x, y).forEach((v, c) => expect(Math.abs(v - SKY[c]!)).toBeLessThan(12));
    }, 60_000);
    it('사진 끝에 닿지 않은 나무 꼭대기 바로 위에 지어낸 탑은 지운다', async () => {
      const r = await scene((x, y) => x > 65 && x < 95 && y >= 2, (x, y) => x > 210 && x < 300 && y > 330, 512);
      expect(r.cut).toBeGreaterThan(0);
      for (const x of [220, 255, 290]) for (const y of [335, 350, 362]) r.px(x, y).forEach((v, c) => expect(Math.abs(v - SKY[c]!)).toBeLessThan(12));
    }, 60_000);
    it('하늘은 깨끗하고 사진 자리의 탑만 어긋나게 다시 그렸으면 사진을 원본으로 되돌린다', async () => {
      const r = await scene(() => false, (x, y) => x > 60 && x < 70 && y > 110);
      expect(r.cut).toBe(0);
      // 사진은 106번째 줄 아래에 있다
      r.px(65, 114).forEach((v, c) => expect(Math.abs(v - SKY[c]!)).toBeLessThan(6));
    }, 60_000);
    it('사진과 그린 하늘의 색이 크게 달라도 하늘에 줄이 생기지 않는다', async () => {
      const N = 128;
      const s = new Surround();
      const t = spreadOf(ratio);
      await s.paste(plain(160, 90, [225, 225, 240]), 0, 0, t.x, t.y);
      const { img, have } = s.look(up, N);
      const out = plain(N, N, SKY);
      for (let y = 93; y < N; y++) for (let x = 0; x < N; x++) out.data.set([50, 60, 30], (y * N + x) * 4);
      expect(clearSky(out, img, have, up, lowOf(ratio))).toBeGreaterThan(0);
      const red = (x: number, y: number) => out.data[(y * N + x) * 4]!;
      // 사진에서 위로 갈수록 밝기가 고르게 줄고, 이웃한 점끼리 갑자기 달라지지 않는다
      for (let x = 8; x < N - 8; x++) for (let y = 2; y < 100; y++) expect(Math.abs(red(x, y) - red(x + 1, y)) + Math.abs(red(x, y) - red(x, y - 1))).toBeLessThan(16);
      for (let y = 3; y < 100; y++) expect(red(64, y)).toBeGreaterThanOrEqual(red(64, y - 1) - 1);
    }, 60_000);
    it('사진 위쪽 끝에서 잘린 다리는 이어지게 둔다', async () => {
      const r = await scene((x) => x > 65 && x < 95, (x, y) => x > 52 && x < 76 && y > 50);
      expect(r.cut).toBe(0);
      expect(r.px(64, 80)).toEqual([50, 60, 30]);
    }, 60_000);
    it('물체가 대부분이면 하늘이 아니므로 그대로 둔다', async () => {
      const r = await scene(() => false, (x) => x % 16 < 10);
      expect(r.cut).toBe(0);
    }, 60_000);
  });
  it('원본 자리만 원본으로 되돌리고 새로 그린 곳은 그대로 둔다', () => {
    const out = plain(64, 64, [10, 20, 30]);
    restore(out, plain(32, 32, [200, 100, 50]), new Uint8Array(32 * 32).map((_, i) => (i >= 16 * 32 ? 1 : 0)));
    expect([...out.data.slice(0, 3)]).toEqual([10, 20, 30]);
    expect([...out.data.slice((40 * 64 + 5) * 4, (40 * 64 + 5) * 4 + 3)]).toEqual([200, 100, 50]);
  });
  it('뒤쪽 바닥은 앞쪽 바닥을 거울처럼 이어 옆에서 끊기지 않는다', async () => {
    const s = new Surround();
    const ground = plain(64, 64, [0, 0, 0]);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) ground.data.set([x * 3, 100, y * 3], (y * 64 + x) * 4);
    await s.paste(ground, 0, (-45 * Math.PI) / 180, 1, 1);
    await s.pasteAround(plain(128, 64, [20, 90, 20]));
    for (const lat of [-55, -65, -75]) {
      at(s, 175, lat).forEach((v, c) => expect(Math.abs(v - at(s, 5, lat)[c]!)).toBeLessThan(8));
      for (const side of [90, -90]) at(s, side - 1.5, lat).forEach((v, c) => expect(Math.abs(v - at(s, side + 1.5, lat)[c]!)).toBeLessThan(25));
    }
  }, 60_000);
  it('물체가 바뀌어 크게 다른 곳은 하늘색을 맞추는 데 쓰지 않는다', () => {
    const out = plain(64, 64, [100, 150, 220]);
    // 아래 절반이 원본인데, 그중 절반에 모델이 어두운 언덕을 그렸다
    for (let y = 32; y < 64; y++) for (let x = 0; x < 32; x++) out.data.set([30, 40, 20], (y * 64 + x) * 4);
    const have = new Uint8Array(64 * 64).map((_, i) => (i >= 32 * 64 ? 1 : 0));
    matchTone(out, plain(64, 64, [100, 150, 220]), have);
    expect([...out.data.slice((4 * 64 + 10) * 4, (4 * 64 + 10) * 4 + 3)]).toEqual([100, 150, 220]);
  });
  it('이음매의 색 차이를 새 그림 쪽으로 풀고 무늬는 남긴다', () => {
    const out = plain(64, 64, [110, 100, 90]);
    out.data.set([140, 130, 120], (20 * 64 + 50) * 4);
    const have = new Uint8Array(64 * 64).map((_, i) => (i % 64 < 24 ? 1 : 0));
    matchTone(out, plain(64, 64, [100, 100, 100]), have);
    const px = (x: number, y: number) => [...out.data.slice((y * 64 + x) * 4, (y * 64 + x) * 4 + 3)];
    for (const x of [2, 23, 25, 60]) px(x, 40).forEach((v) => expect(Math.abs(v - 100)).toBeLessThan(2));
    expect(px(50, 20)[1]! - px(50, 40)[1]!).toBeGreaterThan(25);
  });
  it('겹치는 곳이 없으면 색을 건드리지 않는다', () => {
    const out = plain(64, 64, [110, 100, 90]);
    matchTone(out, plain(64, 64, [0, 0, 0]), new Uint8Array(64 * 64));
    expect([...out.data.slice(0, 3)]).toEqual([110, 100, 90]);
  });
});
