import type { Scene3D } from '../data/types';
import type { JobIn, JobOut } from './worker';

let worker: Worker | null = null;
let seq = 0;
const jobs = new Map<number, { ok: (s: Scene3D) => void; fail: (e: Error) => void; say: (s: string) => void }>();

function get(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<JobOut>) => {
    const m = e.data;
    const j = jobs.get(m.id);
    if (!j) return;
    if ('progress' in m) return j.say(m.progress);
    jobs.delete(m.id);
    if ('scene' in m) j.ok(m.scene);
    else j.fail(new Error(m.error));
  };
  worker.onerror = (e) => {
    jobs.forEach((j) => j.fail(new Error(e.message || '분석 스레드를 시작하지 못했습니다')));
    jobs.clear();
    worker = null;
  };
  return worker;
}

export function analyzePhoto(photo: Blob, date: number, say: (s: string) => void = () => {}, ai = true): Promise<Scene3D> {
  const id = ++seq;
  return new Promise((ok, fail) => {
    jobs.set(id, { ok, fail, say });
    get().postMessage({ id, photo, date, ai } satisfies JobIn);
  });
}
