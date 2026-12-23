// 사진 바깥 이어 그리기의 기하 계산: 원본 자리를 지키고 온 방향을 덮는가
import { describe, expect, it } from 'vitest';
import { PANO_H, PANO_W, Surround, matchTone, plan, spreadOf } from '../src/ai/surround';

describe('이어 그리기', () => {
  const plain = (w: number, h: number, rgb: [number, number, number]) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!)) });
  const at = (s: Surround, lon: number, lat: number) => {
    const o = (Math.round((0.5 - lat / 180) * PANO_H - 0.5) * PANO_W + Math.round((lon / 360 + 0.5) * PANO_W - 0.5)) * 4;
    return [...s.rgba.slice(o, o + 3)];
  };
  it.each([4 / 3, 3 / 4])('비율 %f: 여섯 번으로 원본을 지키며 온 방향을 덮는다', async (ratio) => {
    const s = new Surround();
    const t = spreadOf(ratio);
    await s.paste(plain(64, 48, [200, 0, 0]), 0, 0, t.x, t.y);
    for (const p of plan(ratio)) {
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
    expect(at(s, 0, 85)).toEqual([0, 200, 0]);
    expect(at(s, 0, -85)).toEqual([0, 200, 0]);
    // 처음 색(흰색)이 남은 빈 점이 하나도 없어야 한다
    let holes = 0;
    for (let i = 0; i < s.rgba.length; i += 4) if (s.rgba[i]! + s.rgba[i + 1]! + s.rgba[i + 2]! > 420) holes++;
    expect(holes).toBe(0);
  }, 60_000);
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
  it('전체 색이 달라졌으면 원래 색에 맞춘다', () => {
    const out = plain(40, 40, [110, 100, 90]);
    matchTone(out, plain(40, 40, [100, 100, 100]), new Uint8Array(1600).fill(1));
    expect([...out.data.slice(0, 3)]).toEqual([100, 100, 100]);
  });
});
