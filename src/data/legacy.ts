// 1.x 저장소(`digital-memory`)를 읽는다. 사용자가 직접 지울 때 말고는 절대 쓰지 않는다.
import { req } from './db';
import type { Memory } from './types';

const NAME = 'digital-memory';

async function open(): Promise<IDBDatabase | null> {
  const r = indexedDB.open(NAME);
  // 옛 DB 가 없는 새 사용자라면 빈 DB 를 만들지 않고 물러난다
  r.onupgradeneeded = (e) => {
    if (e.oldVersion === 0) r.transaction!.abort();
  };
  const db = await req(r).catch((e: DOMException | null) => {
    if (e?.name === 'AbortError') return null;
    throw e;
  });
  if (db && !db.objectStoreNames.contains('memories')) {
    db.close();
    return null;
  }
  return db;
}

async function use<T>(mode: IDBTransactionMode, empty: T, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  if (!db) return empty;
  try {
    const t = db.transaction('memories', mode);
    const end = new Promise<void>((ok, fail) => {
      t.oncomplete = () => ok();
      t.onabort = t.onerror = () => fail(t.error);
    });
    const q = fn(t.objectStore('memories'));
    await end;
    return q ? q.result : empty;
  } finally {
    db.close();
  }
}

export const legacyKeys = () => use<string[]>('readonly', [], (s) => s.getAllKeys() as IDBRequest<string[]>);
export const legacyGet = (id: string) => use<Memory | undefined>('readonly', undefined, (s) => s.get(id) as IDBRequest<Memory | undefined>);
export const deleteLegacy = (ids: string[]) => (ids.length ? use<undefined>('readwrite', undefined, (s) => ids.forEach((id) => void s.delete(id))) : Promise.resolve(undefined));
