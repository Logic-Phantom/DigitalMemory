// 구글 포토에서 고른 사진 가져오기
import type { Memory } from '../data/types';
import { importPhoto } from '../data/import';

export interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  redirect: string;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/google${path}`, init);
  const b = (await r.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (r.ok) return b;
  if (r.status === 401) throw new Error('구글 연결이 만료됐습니다. 다시 연결해 주세요.');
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

export async function importPicked(id: string, have: Set<string>, say: (s: string) => void, onOne: (m: Memory) => void): Promise<{ added: number; skipped: number; failed: number; videos: number }> {
  const { items, videos } = await call<{ items: { id: string; date: string; baseUrl: string }[]; videos: number }>(`/sessions/${id}/items`);
  const todo = items.filter((i) => !have.has(i.id));
  const out = { added: 0, skipped: items.length - todo.length, failed: 0, videos };
  // 원본 주소는 60분 뒤 만료되므로 느린 AI 분석을 기다리지 않고 한 장 앞서 받아 둔다
  const get = async (i: (typeof todo)[number]) => {
    const r = await fetch('/api/google/media', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseUrl: i.baseUrl }) });
    if (!r.ok) throw new Error(`사진 받기 실패 (${r.status})`);
    return r.blob();
  };
  const blobs = todo.length ? [get(todo[0]!)] : [];
  for (let k = 0; k < todo.length; k++) {
    const i = todo[k]!;
    if (todo[k + 1]) {
      blobs[k + 1] = get(todo[k + 1]!);
      blobs[k + 1]!.catch(() => {});
    }
    try {
      onOne(await importPhoto(await blobs[k]!, { source: 'google', sourceId: i.id, date: Date.parse(i.date), say: (s) => say(`${k + 1}/${todo.length} · ${s}`) }));
      out.added++;
    } catch (e) {
      console.error('[digital-memory] 구글 포토 가져오기 실패', e);
      out.failed++;
    }
    delete blobs[k];
  }
  await call(`/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
  return out;
}
