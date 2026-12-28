import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DrawError, Drawing } from '../src/ai/surround';

// 그림을 읽고 쓰는 브라우저 기능만 흉내 낸다. 붙이는 계산은 실제 코드가 한다
class Canvas {
  constructor(public width: number, public height: number) {}
  getContext() {
    return { drawImage: () => {}, putImageData: () => {}, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(150) }) };
  }
  convertToBlob = async () => new Blob(['x'], { type: 'image/jpeg' });
}
const flaggedAt = (n: number) => {
  let k = 0;
  return vi.fn(async () => (++k === n ? Response.json({ error: 'flagged' }, { status: 422 }) : new Response('x')));
};
beforeEach(() => {
  vi.stubGlobal('OffscreenCanvas', Canvas);
  vi.stubGlobal('ImageData', class {});
  vi.stubGlobal('createImageBitmap', async () => ({ width: 64, height: 64, close: () => {} }));
});
afterEach(() => vi.unstubAllGlobals());

it('마지막 다듬기가 안전 검사에 걸리면 건너뛰고 완성한다', async () => {
  const f = flaggedAt(8);
  vi.stubGlobal('fetch', f);
  const d = new Drawing(new Blob(['x']), 16 / 9);
  expect(await d.run(() => {}, () => false)).toBeInstanceOf(Blob);
  expect(f).toHaveBeenCalledTimes(8);
}, 60_000);
it('앞 단계가 걸리면 저절로 다시 부르지 않고 이유를 알린다', async () => {
  const f = flaggedAt(2);
  vi.stubGlobal('fetch', f);
  const d = new Drawing(new Blob(['x']), 16 / 9);
  const e = await d.run(() => {}, () => false).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(DrawError);
  expect((e as DrawError).message).toContain('안전 검사');
  expect(f).toHaveBeenCalledTimes(2);
  expect(d.done).toBe(1);
}, 60_000);
