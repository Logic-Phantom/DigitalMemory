// 깊이·알파·마스크 묶음의 압축 저장. Blob 은 읽을 때만 메모리에 올라오므로 사진이 수백 장이어도 목록이 가볍다.
import { fillHoles } from '../ai/pipeline';
import type { Scene3D } from './types';

export interface Maps {
  /** RGB = 층별 깊이(0 멀다 ~ 255 가깝다), A = 불빛 */
  depth: Uint8Array;
  /** R = 중간 층 알파, G = 앞 층 알파, B = 사람, A = 미사용(255) */
  alpha: Uint8Array;
  /** R = 하늘, G = 물, B = 식물, A = 미사용(255) */
  masks: Uint8Array;
}

/**
 * 가운데·앞 층의 깊이를 다듬는다. 물체 바깥으로 물체의 깊이를 이어 붙이고 잔굴곡을 펴서,
 * 가까이 지나갈 때 울타리나 난간 가장자리가 찢어져 보이지 않게 한다.
 */
export function smoothDepth(m: Maps, w: number, h: number, r = 4): Maps {
  const n = w * h;
  const depth = new Uint8Array(m.depth);
  for (const layer of [1, 2]) {
    const d = Float32Array.from({ length: n }, (_, i) => m.depth[i * 4 + layer]!);
    if (layer === 2) {
      const known = Float32Array.from({ length: n }, (_, i) => (m.alpha[i * 4 + 1]! > 230 ? 1 : 0));
      if (known.some((k) => k > 0)) fillHoles(d, known, w, h, 1);
    }
    const t = new Float32Array(n);
    blur(d, t, w, h, 1, w, r);
    blur(t, d, h, w, w, 1, r);
    for (let i = 0; i < n; i++) depth[i * 4 + layer] = Math.round(d[i]!);
  }
  return { ...m, depth };
}
/** 한 방향 상자 평균. 가장자리는 끝값을 늘려 쓴다 */
function blur(src: Float32Array, out: Float32Array, len: number, lines: number, step: number, stride: number, r: number) {
  for (let y = 0; y < lines; y++) {
    const at = (x: number) => src[y * stride + Math.min(len - 1, Math.max(0, x)) * step]!;
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += at(x);
    for (let x = 0; x < len; x++) {
      out[y * stride + x * step] = sum / (2 * r + 1);
      sum += at(x + r + 1) - at(x - r);
    }
  }
}

export async function packMaps(m: Maps): Promise<Blob> {
  // 같은 채널끼리 모으고 이웃과의 차이만 남기면 훨씬 잘 줄어든다
  const n = m.depth.length / 4;
  const out = new Uint8Array(n * 12);
  [m.depth, m.alpha, m.masks].forEach((a, k) => {
    for (let c = 0; c < 4; c++) for (let i = 0, prev = 0, o = (k * 4 + c) * n; i < n; i++) {
      const v = a[i * 4 + c]!;
      out[o + i] = v - prev;
      prev = v;
    }
  });
  return new Response(new Blob([out]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
}

export async function unpackMaps(s: Pick<Scene3D, 'maps' | 'dw' | 'dh'>): Promise<Maps> {
  const src = new Uint8Array(await new Response(s.maps.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = s.dw * s.dh;
  if (src.length !== n * 12) throw new Error('저장된 분석 결과가 손상되었습니다');
  const [depth, alpha, masks] = [0, 1, 2].map((k) => {
    const a = new Uint8Array(n * 4);
    for (let c = 0; c < 4; c++) for (let i = 0, prev = 0, o = (k * 4 + c) * n; i < n; i++) a[i * 4 + c] = prev = (prev + src[o + i]!) & 255;
    return a;
  }) as [Uint8Array, Uint8Array, Uint8Array];
  return { depth, alpha, masks };
}
