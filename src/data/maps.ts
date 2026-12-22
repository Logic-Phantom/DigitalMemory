// 깊이·알파·마스크 묶음의 압축 저장. Blob 은 읽을 때만 메모리에 올라오므로 사진이 수백 장이어도 목록이 가볍다.
import type { Scene3D } from './types';

export interface Maps {
  /** RGB = 층별 깊이(0 멀다 ~ 255 가깝다), A = 불빛 */
  depth: Uint8Array;
  /** R = 중간 층 알파, G = 앞 층 알파, B = 사람, A = 미사용(255) */
  alpha: Uint8Array;
  /** R = 하늘, G = 물, B = 식물, A = 미사용(255) */
  masks: Uint8Array;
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
