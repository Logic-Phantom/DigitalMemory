// 파일에서 크기, 썸네일, 색 분포, 촬영 정보를 꺼낸다. 원본은 바꾸지 않는다.
import exifr from 'exifr';
import type { Files } from './repo';
import type { DateSource, MediaType } from './types';

const THUMB = 640;
const VIEW = 2560;

export interface Probe {
  width: number;
  height: number;
  duration: number;
  signature?: number[];
  files: Files;
}

export function typeOf(f: { type: string; name?: string }): MediaType | null {
  const ext = /\.(\w+)$/.exec(f.name ?? '')?.[1]?.toLowerCase() ?? '';
  if (f.type.startsWith('image/') || /^(heic|heif|jpe?g|png|webp|gif|avif)$/.test(ext)) return 'image';
  if (f.type.startsWith('video/') || /^(mp4|mov|m4v|webm)$/.test(ext)) return 'video';
  if (f.type.startsWith('audio/') || /^(mp3|m4a|wav|ogg|opus|flac|aac)$/.test(ext)) return 'audio';
  return null;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const WHOLE = 64 * 1024 * 1024;
/** 큰 영상은 메모리에 다 올릴 수 없어 크기와 앞·가운데·뒤 4MB 로 구분한다 */
export async function checksum(b: Blob): Promise<string> {
  if (b.size <= WHOLE) return hex(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()));
  const n = 4 * 1024 * 1024;
  const mid = Math.floor(b.size / 2);
  return `part-${b.size}-${hex(await crypto.subtle.digest('SHA-256', await new Blob([b.slice(0, n), b.slice(mid, mid + n), b.slice(-n)]).arrayBuffer()))}`;
}

function draw(src: CanvasImageSource, w: number, h: number, max: number) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  // 투명한 png 가 검게 나오지 않게 한다
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const jpeg = (c: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('이미지 변환 실패'))), 'image/jpeg', q));

/** 4×4 칸의 평균색 + 밝기·색조 분포 */
export function signatureOf(px: Uint8ClampedArray, n = 16): number[] {
  const grid = new Array<number>(48).fill(0);
  const hue = new Array<number>(8).fill(0);
  const lum = new Array<number>(4).fill(0);
  const cell = (n / 4) ** 2;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const [r, g, b] = [px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255];
      const o = (Math.floor(y / (n / 4)) * 4 + Math.floor(x / (n / 4))) * 3;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      grid[o]! += l / cell;
      grid[o + 1]! += (r - l) / cell;
      grid[o + 2]! += (b - l) / cell;
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d > 0.08) {
        const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        hue[Math.floor((h / 6) * 8) % 8]! += d / (n * n);
      }
      lum[Math.min(3, Math.floor(l * 4))]! += 1 / (n * n);
    }
  return [...grid, ...hue.map((v) => v * 2), ...lum].map((v) => Math.round(v * 1000) / 1000);
}
export function signatureDistance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - (b[i] ?? 0)) ** 2;
  return Math.sqrt(s);
}
function signature(src: CanvasImageSource) {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, 16, 16);
  return signatureOf(g.getImageData(0, 0, 16, 16).data);
}

export async function probeImage(file: Blob): Promise<Probe> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('이 브라우저가 열 수 없는 사진 형식입니다 (HEIC 라면 JPG 로 바꿔 주세요)');
  });
  try {
    const { width, height } = bmp;
    const files: Files = { thumb: await jpeg(draw(bmp, width, height, THUMB), 0.82) };
    // 원본이 크면 화면에 볼 크기를 따로 만든다. 원본은 그대로 둔다
    if (Math.max(width, height) > VIEW * 1.2 || file.size > 6e6) files.view = await jpeg(draw(bmp, width, height, VIEW), 0.88);
    return { width, height, duration: 0, signature: signature(bmp), files };
  } finally {
    bmp.close();
  }
}

const once = (e: HTMLMediaElement, ok: string, ms = 15000) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error('파일을 읽는 데 너무 오래 걸립니다')), ms);
    e.addEventListener(ok, () => (clearTimeout(t), res()), { once: true });
    e.addEventListener('error', () => (clearTimeout(t), rej(new Error('이 브라우저가 재생할 수 없는 형식입니다'))), { once: true });
  });

/** 녹음 파일은 길이가 Infinity 로 나온다. 끝으로 옮겨 보면 실제 길이를 알 수 있다 */
async function realDuration(v: HTMLMediaElement) {
  if (Number.isFinite(v.duration)) return v.duration;
  const p = once(v, 'durationchange', 3000).catch(() => {});
  v.currentTime = 1e7;
  await p;
  return Number.isFinite(v.duration) ? v.duration : 0;
}

export async function probeVideo(file: Blob): Promise<Probe> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  try {
    v.src = url;
    await once(v, 'loadeddata');
    const duration = await realDuration(v);
    const seek = once(v, 'seeked', 5000);
    v.currentTime = Math.min(1, duration / 4);
    await seek.catch(() => {});
    if (!v.videoWidth) throw new Error('영상 화면을 읽을 수 없는 형식입니다');
    return { width: v.videoWidth, height: v.videoHeight, duration, signature: signature(v), files: { thumb: await jpeg(draw(v, v.videoWidth, v.videoHeight, THUMB), 0.82) } };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

export async function probeAudio(file: Blob): Promise<Probe> {
  const url = URL.createObjectURL(file);
  const a = new Audio();
  try {
    a.src = url;
    await once(a, 'loadedmetadata');
    return { width: 0, height: 0, duration: await realDuration(a), files: {} };
  } finally {
    a.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export const probe = (file: Blob, type: MediaType) => (type === 'image' ? probeImage(file) : type === 'video' ? probeVideo(file) : probeAudio(file));

// ---------- 촬영 정보 ----------
export interface Taken {
  capturedAt: number;
  dateSource: DateSource;
  latitude?: number;
  longitude?: number;
  metadata: Record<string, string>;
}

/** MP4·MOV 의 mvhd 상자에 적힌 만든 시각 */
export async function mp4Date(b: Blob): Promise<number | null> {
  const head = async (at: number) => {
    const v = new DataView(await b.slice(at, at + 16).arrayBuffer());
    if (v.byteLength < 8) return null;
    const n = v.getUint32(0);
    const size = n === 1 && v.byteLength >= 16 ? Number(v.getBigUint64(8)) : n === 0 ? b.size - at : n;
    return { size, body: n === 1 ? 16 : 8, type: String.fromCharCode(...new Uint8Array(v.buffer, 4, 4)) };
  };
  let at = 0;
  let end = b.size;
  for (let i = 0; i < 200 && at < end; i++) {
    const h = await head(at);
    if (!h || h.size < 8) return null;
    if (h.type === 'moov') {
      end = at + h.size;
      at += h.body;
      continue;
    }
    if (h.type === 'mvhd') {
      const v = new DataView(await b.slice(at + h.body, at + h.body + 12).arrayBuffer());
      const s = v.getUint8(0) === 1 ? Number(v.getBigUint64(4)) : v.getUint32(4);
      const ms = (s - 2082844800) * 1000; // 1904년 기준
      return ms > Date.UTC(1990, 0) && ms < Date.now() + 864e5 ? ms : null;
    }
    at += h.size;
  }
  return null;
}

export async function takenInfo(file: Blob, type: MediaType, fallback: number): Promise<Taken> {
  const out: Taken = { capturedAt: fallback, dateSource: 'file', metadata: {} };
  if (type === 'video') {
    const t = await mp4Date(file).catch(() => null);
    return t ? { ...out, capturedAt: t, dateSource: 'video' } : out;
  }
  if (type !== 'image') return out;
  try {
    const x = (await exifr.parse(file, { pick: ['DateTimeOriginal', 'CreateDate', 'Make', 'Model', 'LensModel', 'FNumber', 'ExposureTime', 'ISO', 'FocalLength', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'] })) as Record<string, unknown> | undefined;
    const t = ((x?.DateTimeOriginal ?? x?.CreateDate) as Date | undefined)?.getTime?.();
    if (t && Number.isFinite(t)) Object.assign(out, { capturedAt: t, dateSource: 'exif' });
    const { latitude, longitude } = (x ?? {}) as { latitude?: number; longitude?: number };
    // GPS 를 못 잡은 카메라는 0,0 을 적는다
    if (Number.isFinite(latitude) && Number.isFinite(longitude) && (latitude || longitude)) Object.assign(out, { latitude, longitude });
    const make = String(x?.Make ?? '').trim();
    const model = String(x?.Model ?? '').trim();
    if (model) out.metadata['카메라'] = model.startsWith(make) ? model : `${make} ${model}`;
    if (x?.LensModel) out.metadata['렌즈'] = String(x.LensModel);
    const e = Number(x?.ExposureTime);
    const shot = [x?.FocalLength && `${Math.round(Number(x.FocalLength))}mm`, x?.FNumber && `f/${Number(x.FNumber)}`, e && (e < 1 ? `1/${Math.round(1 / e)}초` : `${e}초`), x?.ISO && `ISO ${x.ISO}`].filter(Boolean).join('  ');
    if (shot) out.metadata['촬영값'] = shot;
  } catch {
    /* 촬영 정보가 없는 사진 */
  }
  return out;
}
