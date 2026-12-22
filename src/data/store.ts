// 사진과 분석 결과는 이 브라우저의 IndexedDB 에만 저장한다. 서버로 보내지 않는다.
import type { Memory } from './types';

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('digital-memory', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('memories', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      dbp = null;
      rej(r.error);
    };
  }));
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction('memories', mode);
    const q = fn(tx.objectStore('memories'));
    tx.oncomplete = () => res(q.result);
    tx.onabort = tx.onerror = () => rej(tx.error ?? q.error);
  });
}

export const allMemories = () => run<Memory[]>('readonly', (s) => s.getAll());
export const saveMemory = (m: Memory) => run('readwrite', (s) => s.put(m));
export const deleteMemory = (id: string) => run('readwrite', (s) => s.delete(id));

/** 저장 공간이 부족할 때 브라우저가 기억을 지우지 않도록 요청한다 */
export const keepForever = () => navigator.storage?.persist?.().catch(() => false);
