// AI 작업을 스레드에 맡기는 창구. 화면은 이 파일의 함수만 쓴다.
import type { Job, JobIn, JobOut } from './brain-worker';
import type { ModelKey } from './models';

export interface Say {
  /** 모델을 받거나 여는 중 0~1 */
  loading?: (p: number) => void;
  progress?: (p: number) => void;
  partial?: (t: string) => void;
}
let worker: Worker | null = null;
let seq = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const jobs = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void; say: Say }>();
const IDLE = 3 * 60_000;

function stop(why?: string) {
  worker?.terminate();
  worker = null;
  jobs.forEach((j) => j.fail(why ? new Error(why) : new DOMException('취소', 'AbortError')));
  jobs.clear();
}
/** 진행 중인 AI 작업을 멈추고 메모리를 돌려준다 */
export const cancel = () => stop();

function get(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./brain-worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<JobOut>) => {
    const m = e.data;
    const j = jobs.get(m.id);
    if (!j) return;
    if ('loading' in m) return j.say.loading?.(m.loading);
    if ('progress' in m) return j.say.progress?.(m.progress);
    if ('partial' in m) return j.say.partial?.(m.partial);
    jobs.delete(m.id);
    if ('ok' in m) j.ok(m.ok);
    else j.fail(new Error(m.error));
    // 쓰지 않는 모델이 메모리를 잡고 있지 않게 한다. 파일은 캐시에 남아 다시 받지 않는다
    if (!jobs.size) idle = setTimeout(stop, IDLE);
  };
  worker.onerror = (e) => stop(e.message || 'AI 스레드를 시작하지 못했습니다');
  return worker;
}
function run<T>(job: Job, say: Say = {}): Promise<T> {
  clearTimeout(idle);
  const id = ++seq;
  return new Promise<T>((ok, fail) => {
    jobs.set(id, { ok: ok as (v: unknown) => void, fail, say });
    get().postMessage({ ...job, id } satisfies JobIn);
  });
}

export const loadModel = (key: ModelKey, say?: Say) => run<void>({ op: 'load', key }, say);
export const embed = (texts: string[], kind: 'query' | 'passage', say?: Say) => run<Float32Array[]>({ op: 'embed', texts, kind }, say);
export interface ImageResult {
  embedding: Float32Array;
  labels: { label: string; p: number }[];
}
export const readImage = (photo: Blob, say?: Say) => run<ImageResult>({ op: 'image', photo }, say);
export const chat = (system: string, user: string, say?: Say) => run<string>({ op: 'chat', system, user }, say);

/** 음성·영상의 소리를 글로 옮긴다 */
export async function transcribe(file: Blob, say?: Say): Promise<string> {
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw new Error('이 브라우저가 소리를 읽을 수 없는 형식입니다');
  });
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i]! += d[i]! / buf.numberOfChannels;
  }
  return run<string>({ op: 'speech', audio: mono }, say);
}
