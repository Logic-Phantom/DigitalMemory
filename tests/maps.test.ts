import { expect, it } from 'vitest';
import { packMaps, unpackMaps } from '../src/data/maps';

it('분석 데이터를 압축했다가 그대로 되돌린다', async () => {
  const [dw, dh] = [64, 48];
  const mk = (k: number) => Uint8Array.from({ length: dw * dh * 4 }, (_, i) => (i * k + (i >> 6)) & 255);
  const m = { depth: mk(1), alpha: mk(3), masks: mk(7) };
  const maps = await packMaps(m);
  expect(maps.size).toBeLessThan(dw * dh * 12);
  expect(await unpackMaps({ maps, dw, dh })).toEqual(m);
});
