// 사진 파일 → 기억. 촬영일은 EXIF 를 먼저 보고, 없으면 파일 수정일을 쓴다.
import exifr from 'exifr';
import { analyzePhoto } from '../ai/client';
import { keepForever, saveMemory } from './store';
import type { Memory } from './types';

const KEEP_MAX = 2048;

export async function takenAt(file: Blob, fallback: number): Promise<number> {
  try {
    const x = (await exifr.parse(file, ['DateTimeOriginal', 'CreateDate'])) as { DateTimeOriginal?: Date; CreateDate?: Date } | undefined;
    const t = (x?.DateTimeOriginal ?? x?.CreateDate)?.getTime();
    if (t && Number.isFinite(t)) return t;
  } catch {
    /* EXIF 가 없는 사진 */
  }
  return fallback;
}

/** 큰 원본은 줄여서 보관한다. 다시 인코딩하면 위치 정보(EXIF GPS)도 함께 사라진다. */
async function shrink(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, KEEP_MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('이미지 변환 실패'))), 'image/jpeg', 0.9));
}

export interface ImportOptions {
  source: Memory['source'];
  sourceId?: string;
  date?: number;
  say?: (s: string) => void;
}

export async function importPhoto(file: Blob, o: ImportOptions): Promise<Memory> {
  o.say?.('사진을 읽는 중');
  const date = o.date ?? (await takenAt(file, file instanceof File ? file.lastModified : Date.now()));
  const photo = await shrink(file).catch(() => {
    throw new Error('이 브라우저가 열 수 없는 사진 형식입니다 (HEIC 라면 JPG 로 바꿔 주세요)');
  });
  const scene = await analyzePhoto(photo, date, o.say);
  const d = new Date(date);
  const m: Memory = { id: crypto.randomUUID(), date, title: `${d.getMonth() + 1}월 ${d.getDate()}일의 기억`, story: '', source: o.source, photo, scene };
  if (o.sourceId) m.sourceId = o.sourceId;
  await saveMemory(m);
  void keepForever();
  return m;
}
