// ZIP 읽고 쓰기. 사진·영상은 이미 압축돼 있으므로 압축하지 않고 담는다.
// 파일을 메모리에 모두 올리지 않도록 Blob 조각을 그대로 이어 붙인다. 4GB 를 넘는 ZIP64 는 만들지 않는다.
const LIMIT = 0xffffffff;
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export async function crc32(b: Blob): Promise<number> {
  let c = 0xffffffff;
  const r = b.stream().getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) c = TABLE[(c ^ value[i]!) & 255]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface Entry {
  name: string;
  data: Blob;
}

export async function writeZip(entries: Entry[], say: (done: number) => void = () => {}): Promise<Blob> {
  const total = entries.reduce((n, e) => n + e.data.size + e.name.length * 6 + 100, 22);
  if (total > LIMIT || entries.length > 65535) throw new Error('백업이 4GB 를 넘습니다. 연도나 앨범별로 나누어 내보내 주세요.');
  const enc = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let at = 0;
  let dirSize = 0;
  for (const [i, e] of entries.entries()) {
    const name = enc.encode(e.name);
    const crc = await crc32(e.data);
    // 두 헤더에 함께 들어가는 26바이트: 버전, UTF-8 표시, 압축 없음, 날짜(1980-01-01), crc, 크기, 이름 길이
    const v = new DataView(new ArrayBuffer(26));
    v.setUint16(0, 20, true);
    v.setUint16(2, 0x0800, true);
    v.setUint32(6, 0x00210000, true);
    v.setUint32(10, crc, true);
    v.setUint32(14, e.data.size, true);
    v.setUint32(18, e.data.size, true);
    v.setUint16(22, name.length, true);
    const local = new Uint8Array([0x50, 0x4b, 3, 4]);
    parts.push(local, v.buffer, name, e.data);
    const c = new DataView(new ArrayBuffer(14));
    c.setUint32(10, at, true);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), v.buffer, c.buffer, name);
    dirSize += 46 + name.length;
    at += 30 + name.length + e.data.size;
    say(i + 1);
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export interface Found {
  size: number;
  crc: number;
  /** 압축을 풀어 돌려준다. 압축하지 않은 파일은 복사 없이 원본 조각을 준다 */
  open: (type?: string) => Promise<Blob>;
}
export async function readZip(zip: Blob): Promise<Map<string, Found>> {
  const bad = () => new Error('ZIP 파일이 손상됐거나 백업 파일이 아닙니다');
  const from = Math.max(0, zip.size - 65557);
  const tail = new DataView(await zip.slice(from).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const count = tail.getUint16(e + 10, true);
  const size = tail.getUint32(e + 12, true);
  const start = tail.getUint32(e + 16, true);
  if (start === LIMIT || count === 65535) throw new Error('4GB 를 넘는 ZIP 은 읽을 수 없습니다');
  if (start + size > zip.size) throw bad();
  const dir = new DataView(await zip.slice(start, start + size).arrayBuffer());
  const out = new Map<string, Found>();
  const dec = new TextDecoder();
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = dir.getUint16(p + 10, true);
    const crc = dir.getUint32(p + 16, true);
    const packed = dir.getUint32(p + 20, true);
    const full = dir.getUint32(p + 24, true);
    const n = dir.getUint16(p + 28, true);
    const at = dir.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(dir.buffer, p + 46, n));
    p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    if (name.endsWith('/')) continue;
    out.set(name, {
      size: full, crc,
      open: async (type = '') => {
        const h = new DataView(await zip.slice(at, at + 30).arrayBuffer());
        if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw bad();
        const s = at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        const raw = zip.slice(s, s + packed, type);
        if (raw.size !== packed) throw bad();
        if (method === 0) return raw;
        // 다른 프로그램으로 다시 묶은 ZIP
        if (method !== 8) throw new Error('지원하지 않는 압축 방식입니다');
        const b = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        return b.slice(0, b.size, type);
      },
    });
  }
  return out;
}
