// 3D 공간 파일 검사. 렌더러에 넘기기 전에 진짜 Gaussian Splatting 파일인지 본다.
export type SplatFormat = 'ply' | 'splat' | 'spz' | 'ksplat' | 'sog';
export interface SplatCheck {
  format: SplatFormat;
  /** 점 개수. 압축 형식은 열어 봐야 알 수 있어 0 */
  count: number;
}
export const SPLAT_ACCEPT = '.ply,.splat,.spz,.ksplat,.sog';

export async function checkSplat(file: Blob, name: string): Promise<SplatCheck> {
  const ext = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase();
  if (!file.size) throw new Error('빈 파일입니다');
  const head = new Uint8Array(await file.slice(0, 16384).arrayBuffer());
  const text = new TextDecoder('latin1').decode(head);
  if (ext === 'ply') {
    const end = text.indexOf('end_header');
    if (!text.startsWith('ply') || end < 0) throw new Error('PLY 파일의 머리말을 읽을 수 없습니다');
    const h = text.slice(0, end);
    // 압축된 PLY 는 element chunk 를 쓴다
    const packed = /element chunk \d+/.test(h) && /packed_position/.test(h);
    if (!packed && !['f_dc_0', 'opacity', 'scale_0', 'rot_0'].every((p) => h.includes(` ${p}`))) throw new Error('일반 점구름이나 메시 PLY 입니다. Gaussian Splatting 으로 학습한 PLY 만 열 수 있습니다');
    const count = Number(/element vertex (\d+)/.exec(h)?.[1] ?? 0);
    if (!count) throw new Error('점이 하나도 없는 파일입니다');
    const floats = (h.match(/property float /g) ?? []).length;
    if (!packed && /format binary/.test(h) && file.size < end + 11 + count * floats * 4) throw new Error('파일이 중간에 잘렸습니다');
    return { format: 'ply', count };
  }
  if (ext === 'splat') {
    if (file.size % 32) throw new Error('SPLAT 파일의 크기가 맞지 않습니다. 잘렸거나 다른 형식입니다');
    return { format: 'splat', count: file.size / 32 };
  }
  if (ext === 'spz') {
    if (head[0] !== 0x1f || head[1] !== 0x8b) {
      if (!text.startsWith('NGSP')) throw new Error('SPZ 파일이 아닙니다');
    }
    return { format: 'spz', count: 0 };
  }
  if (ext === 'ksplat') {
    if (file.size < 4096) throw new Error('KSPLAT 파일이 잘렸습니다');
    return { format: 'ksplat', count: 0 };
  }
  if (ext === 'sog') {
    if (!text.startsWith('PK')) throw new Error('SOG 파일이 아닙니다');
    return { format: 'sog', count: 0 };
  }
  throw new Error('지원하지 않는 형식입니다. PLY, SPLAT, SPZ, KSPLAT, SOG 파일을 골라 주세요');
}
