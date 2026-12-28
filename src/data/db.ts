// 2.0 저장소. 모든 데이터는 이 브라우저의 IndexedDB 에만 있고 서버로 보내지 않는다.
// 1.x 의 DB(`digital-memory`)와 이름을 달리해 옛 기록을 건드리지 않는다. 옮기는 일은 migrate.ts 가 한다.
export const DB_NAME = 'digital-memory-archive';
/** 2: derived(AI 결과의 출처), groups(기억 묶음)를 더했다. 있던 저장소는 바꾸지 않는다 */
export const DB_VERSION = 2;
const STORES = {
  memories: { keyPath: 'id' },
  media: { keyPath: 'id' },
  /** 키는 `${media id}/original` 처럼 붙인다. 목록을 읽을 때 큰 파일이 딸려 오지 않게 따로 둔다 */
  files: undefined,
  vectors: { keyPath: 'id' },
  spaces: { keyPath: 'id' },
  /** 입체로 걷기 분석 결과. 키는 기억 id */
  walks: undefined,
  derived: { keyPath: 'id' },
  groups: { keyPath: 'id' },
  meta: undefined,
} as const;
export type StoreName = keyof typeof STORES;

let dbp: Promise<IDBDatabase> | null = null;
export function openDb(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      // 이미 있는 저장소는 그대로 두고 없는 것만 만든다
      for (const [name, opt] of Object.entries(STORES)) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, opt);
    };
    r.onsuccess = () => {
      const db = r.result;
      // 다른 탭이 새 버전을 열려고 하면 막지 않는다
      db.onversionchange = () => {
        db.close();
        dbp = null;
      };
      db.onclose = () => (dbp = null);
      res(db);
    };
    r.onerror = () => rej(r.error);
  }).catch((e) => {
    dbp = null;
    throw e;
  }));
}
export async function closeDb() {
  (await dbp?.catch(() => null))?.close();
  dbp = null;
}

export const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

/**
 * 트랜잭션 하나로 묶는다. body 가 실패하면 모두 되돌리고, 디스크에 다 쓰인 뒤에 끝난다.
 * body 안에서는 req() 만 기다려야 한다(다른 비동기를 기다리면 트랜잭션이 먼저 닫힌다).
 */
export async function tx<T>(stores: StoreName | StoreName[], mode: IDBTransactionMode, body: (s: (n: StoreName) => IDBObjectStore) => T | Promise<T>): Promise<T> {
  const db = await openDb();
  const t = db.transaction(stores, mode);
  const done = new Promise<void>((ok, fail) => {
    t.oncomplete = () => ok();
    t.onabort = () => fail(t.error ?? new DOMException('저장이 취소됨', 'AbortError'));
  });
  let out: T;
  try {
    out = await body((n) => t.objectStore(n));
  } catch (e) {
    done.catch(() => {});
    try {
      t.abort();
    } catch {
      /* 이미 끝난 트랜잭션 */
    }
    throw e;
  }
  await done;
  return out;
}

export const getMeta = <T>(key: string) => tx('meta', 'readonly', (s) => req(s('meta').get(key) as IDBRequest<T | undefined>));
export const setMeta = (key: string, v: unknown) => tx('meta', 'readwrite', (s) => void s('meta').put(v, key));

/** 사용자가 알아들을 수 있는 저장 오류 */
export function explain(e: unknown): string {
  const x = e as { name?: string; message?: string };
  if (x?.name === 'QuotaExceededError' || /quota/i.test(x?.message ?? '')) return '브라우저 저장 공간이 모자랍니다. 백업한 뒤 큰 영상이나 휴지통을 비워 주세요.';
  if (x?.name === 'VersionError') return '이 브라우저의 기억이 더 새로운 버전의 앱으로 저장돼 있습니다. 새로고침해 최신 앱으로 열어 주세요. 기억은 그대로 있습니다.';
  if (x?.name === 'InvalidStateError' || x?.name === 'UnknownError') return '브라우저 저장소를 열 수 없습니다. 비공개 창이라면 일반 창에서 열어 주세요.';
  return x?.message || '알 수 없는 오류';
}
