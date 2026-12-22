// 구글 포토에서 고른 사진 가져오기
import type { Memory } from '../data/types';
import { importPhoto } from '../data/import';

export interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  redirect: string;
}

/** 구글 연결이 만료됨. 다시 연결하면 하던 가져오기를 이어 갈 수 있다 */
export class Expired extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/google${path}`, init);
  const b = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (r.ok) return b;
  if (r.status === 401) throw new Expired('구글 연결이 만료됐습니다. 다시 연결하면 이어서 가져옵니다.');
  if (b.error === 'PERMISSION_DENIED') throw new Error('구글 프로젝트에서 Photos Picker API 를 켜야 합니다.');
  if (b.error === 'FAILED_PRECONDITION') throw new Error('이 구글 계정에서는 구글 포토를 쓸 수 없습니다.');
  throw new Error(b.message ?? `구글 포토 요청 실패 (${r.status})`);
}

export const googleStatus = () => call<GoogleStatus>('/status').catch(() => ({ configured: false, connected: false, redirect: '' }));
export const googleLogin = () => location.assign('/api/google/login');
export const googleLogout = () => call('/logout', { method: 'POST' });
export const createSession = () => call<{ id: string; pickerUri: string }>('/sessions', { method: 'POST' });

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((ok, fail) => {
    const t = setTimeout(ok, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), fail(new DOMException('취소', 'AbortError'))), { once: true });
  });

export async function waitForPick(id: string, signal: AbortSignal): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    const s = await call<{ ready: boolean; pollInterval: string }>(`/sessions/${id}`);
    if (s.ready) return;
    await sleep(Math.max(2, parseFloat(s.pollInterval) || 5) * 1000, signal);
  }
}

/** 목록에서 겹치지 않게 무작위로 n개를 뽑는다. n 이 0이면 전부 */
export function sample<T>(list: T[], n: number, random: () => number = Math.random): T[] {
  if (!n || n >= list.length) return list;
  const a = [...list];
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (a.length - i));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, n);
}

/** @param limit 무작위로 가져올 장수. 0이면 고른 사진 전부 */
export async function importPicked(id: string, limit: number, have: Set<string>, say: (s: string) => void, onOne: (m: Memory) => void): Promise<{ added: number; skipped: number; failed: number; videos: number }> {
  const { items, videos } = await call<{ items: { id: string; date: string; baseUrl: string }[]; videos: number }>(`/sessions/${id}/items`);
  const fresh = items.filter((i) => !have.has(i.id));
  const todo = sample(fresh, limit);
  const out = { added: 0, skipped: items.length - fresh.length, failed: 0, videos };
  // 구글 연결과 원본 주소는 약 60분 뒤 만료되므로 느린 AI 분석과 따로 네 장씩 먼저 모두 받아 둔다
  const get = async (i: (typeof todo)[number]) => {
    const r = await fetch('/api/google/media', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseUrl: i.baseUrl }) });
    if (r.status === 401) throw new Expired('구글 연결이 만료됐습니다. 다시 연결하면 이어서 가져옵니다.');
    if (!r.ok) throw new Error(`사진 받기 실패 (${r.status})`);
    return r.blob();
  };
  const blobs: Promise<Blob>[] = [];
  const lanes: Promise<unknown>[] = [];
  todo.forEach((i, k) => {
    const p = (lanes[k % 4] ?? Promise.resolve()).then(() => get(i));
    blobs[k] = p;
    lanes[k % 4] = p.catch(() => {});
  });
  for (let k = 0; k < todo.length; k++) {
    const i = todo[k]!;
    try {
      onOne(await importPhoto(await blobs[k]!, { source: 'google', sourceId: i.id, date: Date.parse(i.date), say: (s) => say(`${k + 1}/${todo.length} · ${s}`) }));
      out.added++;
    } catch (e) {
      if (e instanceof Expired) throw e;
      console.error('[digital-memory] 구글 포토 가져오기 실패', e);
      out.failed++;
    }
    delete blobs[k];
  }
  await call(`/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
  return out;
}
