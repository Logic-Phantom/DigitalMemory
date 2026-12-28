// 성능 측정용 가상 데이터. 개발 서버의 콘솔에서만 쓰고 빌드에는 들어가지 않는다(docs/PERFORMANCE.md).
// 실제 기억이 있는 저장소를 건드리지 않도록 측정용 포트(5190)가 아니면 멈춘다.
import { tx } from '../../src/data/db';
import { blank, fileKey, load, memories } from '../../src/data/repo';
import type { MediaAsset, MemoryRecord } from '../../src/data/types';

const PLACES: [string, number, number][] = [['강릉', 37.752, 128.876], ['제주 서귀포', 33.254, 126.56], ['부산 해운대', 35.163, 129.164], ['서울 종로', 37.573, 126.979], ['', 0, 0]];
const WORDS = ['산책', '저녁', '바다', '생일', '여행', '친구', '눈', '캠핑', '졸업', '시장'];

async function picture(i: number, w: number, h: number): Promise<Blob> {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  const l = g.createLinearGradient(0, 0, 0, h);
  l.addColorStop(0, `hsl(${(i * 47) % 360} 45% 72%)`);
  l.addColorStop(1, `hsl(${(i * 47 + 60) % 360} 35% 38%)`);
  g.fillStyle = l;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgb(255 255 255 / .5)';
  for (let k = 0; k < 14; k++) g.fillRect((k * 131 + i * 17) % w, (k * 89 + i * 31) % h, 40, 26);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}

export async function seed(n: number) {
  if (location.port !== '5190') throw new Error('측정용 포트(5190)에서만 쓸 수 있습니다');
  const pics = await Promise.all(Array.from({ length: 24 }, (_, i) => picture(i, i % 3 ? 640 : 480, i % 3 ? 480 : 640)));
  await tx(['memories', 'media', 'files', 'vectors', 'walks', 'meta'], 'readwrite', (s) => {
    for (const k of ['memories', 'media', 'files', 'vectors', 'walks'] as const) s(k).clear();
  });
  const start = new Date(2012, 0, 1).getTime();
  const span = new Date(2026, 11, 1).getTime() - start;
  for (let from = 0; from < n; from += 500)
    await tx(['memories', 'media', 'files'], 'readwrite', (s) => {
      for (let i = from; i < Math.min(n, from + 500); i++) {
        const id = `bench-${i}`;
        const [location, latitude, longitude] = PLACES[i % PLACES.length]!;
        const at = start + Math.floor((span * i) / n);
        const m: MemoryRecord = blank({ id, title: i % 4 ? '' : `${WORDS[i % 10]} ${i}`, description: i % 5 ? '' : `${WORDS[(i + 3) % 10]}하던 날의 이야기 ${i}`, capturedAt: at, createdAt: at, dateSource: 'exif', location, people: i % 7 ? [] : ['아내'], tags: i % 3 ? [] : [WORDS[(i * 3) % 10]!], albums: i % 6 ? [] : [`앨범 ${i % 12}`], mediaIds: [`${id}-p`], ...(location ? { latitude, longitude } : {}) });
        const p = i % 24;
        const a: MediaAsset = { id: `${id}-p`, memoryId: id, type: 'image', fileName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: pics[p]!.size, width: p % 3 ? 640 : 480, height: p % 3 ? 480 : 640, duration: 0, capturedAt: at, checksum: `bench-${i}`, metadata: {}, signature: Array.from({ length: 60 }, (_, k) => ((i * 7 + k * 13) % 100) / 100) };
        s('memories').put(m);
        s('media').put(a);
        s('files').put(pics[p]!, fileKey(a.id, 'original'));
        s('files').put(pics[p]!, fileKey(a.id, 'thumb'));
      }
    });
  await load();
  return memories.size;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 화면을 바꾼 뒤 그 화면을 만드는 동기 작업이 끝날 때까지 걸린 시간 */
async function open(hash: string) {
  const t = performance.now();
  location.hash = hash;
  await wait(0);
  document.body.getBoundingClientRect();
  const ms = performance.now() - t;
  await wait(700);
  return Math.round(ms);
}
export async function measure() {
  const r: Record<string, number> = { memories: memories.size };
  await open('#/revisit');
  let t = performance.now();
  await load();
  r.loadMs = Math.round(performance.now() - t);
  r.timelineMs = await open('#/timeline');
  r.timelineNodes = document.querySelectorAll('.months *').length;
  r.timelineImages = document.querySelectorAll('.months img[src]').length;
  r.searchMs = await open(`#/search/${encodeURIComponent('작년 여름 바다')}`);
  r.revisitMs = await open('#/revisit');
  t = performance.now();
  const { related } = await import('../../src/data/search');
  const all = [...memories.values()];
  related(all[Math.floor(all.length / 2)]!, all);
  r.relatedMs = Math.round(performance.now() - t);
  r.heapMB = Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1e6);
  return r;
}
