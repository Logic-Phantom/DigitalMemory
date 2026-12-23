// 사진 바깥 이어 그리기: 붙이는 계산과 보는 계산이 서로 맞는가
import { describe, expect, it } from 'vitest';
import { Surround } from '../src/ai/surround';

describe('붙이고 보기', () => {
  const plain = (w: number, h: number, rgb: [number, number, number]) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!)) });
  it('붙인 그림을 같은 방향에서 보면 좌우와 위아래가 그대로다', async () => {
    const img = plain(100, 100, [0, 0, 0]);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) img.data.set([x * 2, y * 2, 50], (y * 100 + x) * 4);
    for (const [yaw, pitch] of [[0, 0], [1, 0], [Math.PI, 0], [0, Math.PI / 2], [0, -Math.PI / 2], [0.6, 0.4]] as const) {
      const s = new Surround();
      await s.paste(img, yaw, pitch, 1, 1);
      const v = s.look({ job: 'side', yaw, pitch, tan: 0.9 }, 50).img;
      for (const [x, y] of [[5, 5], [44, 8], [25, 25], [8, 44]] as const) {
        const u = (((x + 0.5) / 50) * 2 - 1) * 0.9;
        const w = (((y + 0.5) / 50) * 2 - 1) * 0.9;
        expect(Math.abs(v.data[(y * 50 + x) * 4]! - (((u + 1) / 2) * 100 - 0.5) * 2)).toBeLessThan(4);
        expect(Math.abs(v.data[(y * 50 + x) * 4 + 1]! - (((w + 1) / 2) * 100 - 0.5) * 2)).toBeLessThan(4);
      }
    }
  }, 60_000);
});
