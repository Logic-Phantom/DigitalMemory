import { expect, it } from 'vitest';
import { packMaps, smoothDepth, unpackMaps } from '../src/data/maps';

it('분석 데이터를 압축했다가 그대로 되돌린다', async () => {
  const [dw, dh] = [64, 48];
  const mk = (k: number) => Uint8Array.from({ length: dw * dh * 4 }, (_, i) => (i * k + (i >> 6)) & 255);
  const m = { depth: mk(1), alpha: mk(3), masks: mk(7) };
  const maps = await packMaps(m);
  expect(maps.size).toBeLessThan(dw * dh * 12);
  expect(await unpackMaps({ maps, dw, dh })).toEqual(m);
});

it('앞 물체 가장자리에서 깊이가 갑자기 꺼지지 않는다', () => {
  const [w, h] = [64, 48];
  const depth = new Uint8Array(w * h * 4);
  const alpha = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const post = i % w >= 28 && i % w < 36;
    depth.set([10, 90, post ? 240 : 150, 7], i * 4);
    alpha.set([0, post ? 255 : 0, 0, 255], i * 4);
  }
  const out = smoothDepth({ depth, alpha, masks: alpha }, w, h).depth;
  for (let x = 24; x < 40; x++) expect(out[(20 * w + x) * 4 + 2]).toBeGreaterThan(235);
  expect([...out.slice(0, 2)]).toEqual([10, 90]);
  expect(out[3]).toBe(7);
});
