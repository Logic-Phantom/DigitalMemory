// 브라우저 저장 공간
import { tx } from './db';
import { media, memories } from './repo';
import type { Scene3D } from './types';

export interface Usage {
  used: number;
  quota: number;
  persisted: boolean;
}
export async function usage(): Promise<Usage> {
  const e = await navigator.storage?.estimate?.().catch(() => undefined);
  return { used: e?.usage ?? 0, quota: e?.quota ?? 0, persisted: (await navigator.storage?.persisted?.().catch(() => false)) ?? false };
}
/** 허용할지는 브라우저가 정한다. 결과를 그대로 돌려준다 */
export const askPersist = async () => (await navigator.storage?.persist?.().catch(() => false)) ?? false;

/** 저장하기 전에 자리가 있는지 본다. 브라우저 값은 어림이라 여유를 둔다 */
export async function ensureRoom(need: number) {
  const { used, quota } = await usage();
  if (quota && used + need * 1.05 > quota) throw new DOMException(`저장 공간이 모자랍니다 (필요 ${size(need)}, 남은 공간 약 ${size(Math.max(0, quota - used))})`, 'QuotaExceededError');
}

export interface Breakdown {
  original: number;
  /** 원본에서 다시 만들 수 있는 화면용 사진 */
  cache: number;
  /** AI 가 만든 것(주변 풍경, 깊이) */
  ai: number;
  spaces: number;
  /** 위 값 가운데 휴지통에 있는 기억의 몫 */
  trash: number;
}
/** 무엇이 자리를 차지하는지 센다. 파일 내용은 읽지 않고 크기만 본다 */
export async function breakdown(): Promise<Breakdown> {
  const r: Breakdown = { original: 0, cache: 0, ai: 0, spaces: 0, trash: 0 };
  const binned = (id: string | undefined) => Boolean(id && memories.get(id)?.deletedAt);
  await tx(['files', 'walks'], 'readonly', async (s) => {
    const each = <T>(store: IDBObjectStore, f: (key: string, v: T) => void) =>
      new Promise<void>((ok, fail) => {
        const q = store.openCursor();
        q.onerror = () => fail(q.error);
        q.onsuccess = () => {
          const c = q.result;
          if (!c) return ok();
          f(String(c.key), c.value as T);
          c.continue();
        };
      });
    await Promise.all([
      each<Blob>(s('files'), (key, b) => {
        const [id, kind] = key.split('/');
        const n = b?.size ?? 0;
        if (key.startsWith('space:')) r.spaces += n;
        else r[kind === 'original' ? 'original' : kind === 'sphere' ? 'ai' : 'cache'] += n;
        if (binned(media.get(id!)?.memoryId)) r.trash += n;
      }),
      each<Scene3D>(s('walks'), (id, w) => {
        const n = (w.maps?.size ?? 0) + (w.colors ?? []).reduce((a, b) => a + (b?.size ?? 0), 0);
        r.ai += n;
        if (binned(id)) r.trash += n;
      }),
    ]);
  });
  return r;
}

/** 어느 브라우저나 열 수 있어 화면용 사진을 원본으로 대신해도 되는 형식. HEIC 는 여기 없으므로 지우지 않는다 */
const SAFE = /^image\/(jpeg|png|webp|gif)$/;
/** 오래 열지 않은 기억의 큰 화면용 사진을 지운다. 원본과 썸네일은 그대로고, 볼 때는 원본을 쓴다 */
export async function dropOldViews(days = 180, now = Date.now()): Promise<{ count: number; bytes: number }> {
  const old = [...media.values()].filter((a) => {
    const m = memories.get(a.memoryId);
    return m && a.type === 'image' && SAFE.test(a.mimeType) && now - (m.viewedAt ?? m.createdAt) > days * 864e5;
  });
  const r = { count: 0, bytes: 0 };
  await tx('files', 'readwrite', async (s) => {
    const f = s('files');
    await Promise.all(old.map((a) => new Promise<void>((ok, fail) => {
      const q = f.getKey(`${a.id}/original`);
      q.onerror = () => fail(q.error);
      q.onsuccess = () => {
        // 원본이 없으면 화면용 사진이 마지막 한 장이므로 남긴다
        if (q.result === undefined) return ok();
        const v = f.get(`${a.id}/view`);
        v.onerror = () => fail(v.error);
        v.onsuccess = () => {
          if (v.result) {
            r.count++;
            r.bytes += (v.result as Blob).size;
            f.delete(`${a.id}/view`);
          }
          ok();
        };
      };
    })));
  });
  return r;
}

export function size(n: number): string {
  if (n < 1024) return `${n}B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1000 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)}${u[i]}`;
}
