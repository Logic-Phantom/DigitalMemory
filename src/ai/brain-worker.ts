// 검색·분류·받아쓰기·요약 스레드. 모델 파일만 내려받고 사진·글·음성은 이 브라우저 밖으로 나가지 않는다.
import { AutoModelForCausalLM, AutoProcessor, AutoTokenizer, RawImage, SiglipVisionModel, TextStreamer, pipeline } from '@huggingface/transformers';
import { setupEnv } from './env';
import LABELS from './labels.json';
import { model, type ModelKey } from './models';

export type Job =
  | { op: 'load'; key: ModelKey }
  | { op: 'embed'; texts: string[]; kind: 'query' | 'passage' }
  | { op: 'image'; photo: Blob }
  | { op: 'speech'; audio: Float32Array }
  | { op: 'chat'; system: string; user: string };
export type JobIn = Job & { id: number };
export type JobOut = { id: number; loading: number } | { id: number; progress: number } | { id: number; partial: string } | { id: number; ok: unknown } | { id: number; error: string };

setupEnv();
const post = (m: JobOut, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
let current = 0;

type Loader = (o: { revision: string; progress_callback: (p: unknown) => void }) => Promise<unknown>;
const loaded = new Map<ModelKey, Promise<unknown>>();
/** 한 번만 불러온다. 받다 끊기면 두 번까지 다시 받는다 */
function use<T>(key: ModelKey, load: Loader): Promise<T> {
  const old = loaded.get(key);
  if (old) return old as Promise<T>;
  const m = model(key);
  const total = Object.values(m.files).reduce((a, b) => a + b, 0);
  const got: Record<string, number> = {};
  const progress_callback = (x: unknown) => {
    const p = x as { status: string; file?: string; loaded?: number };
    if (p.status !== 'progress' || !p.file) return;
    got[p.file] = p.loaded ?? 0;
    post({ id: current, loading: Math.min(1, Object.values(got).reduce((a, b) => a + b, 0) / total) });
  };
  const run = (async () => {
    for (let i = 1; ; i++) {
      try {
        return await load({ revision: m.rev, progress_callback });
      } catch (e) {
        if (i === 3) throw e;
        console.warn('[digital-memory] 모델 불러오기 실패, 다시 시도', e);
        await new Promise((r) => setTimeout(r, i * 1500));
      }
    }
  })();
  loaded.set(key, run);
  run.catch(() => loaded.delete(key));
  return run as Promise<T>;
}

// ---------- 글 뜻 ----------
type Embedder = (t: string[], o: object) => Promise<{ data: Float32Array; dims: number[] }>;
// E5 는 관계없는 글끼리도 0.8 안팎으로 나온다. 흔한 낱말들의 평균을 빼면 차이가 드러난다(docs/LOCAL_AI.md 에 측정값)
const ANCHORS = ['회의', '영화 감상', '비 오는 날', '자동차', '친구 모임', '공원 산책', '책 읽기', '새 옷', '저녁 식사', '기차 여행', '운동', '꽃구경', '이사하던 날', '시험 공부', '커피 한 잔', '캠핑', '병원', '크리스마스', '음악회', '시장 구경', '아침 햇살', '등산', '선물', '낚시'];
const shape = { query: (t: string) => `query: ${t} 사진`, passage: (t: string) => `passage: ${t}` };
const text = () =>
  use<{ run: (t: string[], k: 'query' | 'passage') => Promise<Float32Array[]>; mean: Record<'query' | 'passage', Float32Array> }>('text', async (o) => {
    const f = (await pipeline('feature-extraction', model('text').id, { ...o, device: 'wasm', dtype: 'q8' })) as unknown as Embedder;
    const run = async (t: string[], k: 'query' | 'passage') => {
      const r = await f(t.map(shape[k]), { pooling: 'mean', normalize: true });
      const d = r.dims[1]!;
      return t.map((_, i) => r.data.slice(i * d, (i + 1) * d));
    };
    const mean = async (k: 'query' | 'passage') => {
      const v = await run(ANCHORS, k);
      return v[0]!.map((_, i) => v.reduce((s, x) => s + x[i]!, 0) / v.length);
    };
    return { run, mean: { query: await mean('query'), passage: await mean('passage') } };
  });
const unit = (v: Float32Array) => {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};

// ---------- 사진 ----------
const labels = LABELS.map((l) => ({ label: l.label, v: Float32Array.from(new Int8Array(Uint8Array.from(atob(l.v), (c) => c.charCodeAt(0)).buffer), (x) => x * l.scale) }));
const SCALE = Math.exp(4.7244534); // SigLIP 2 가중치에 들어 있는 logit_scale
const image = () =>
  use<(b: Blob) => Promise<Float32Array>>('image', async (o) => {
    const id = model('image').id;
    const [proc, net] = await Promise.all([AutoProcessor.from_pretrained(id, o), SiglipVisionModel.from_pretrained(id, { ...o, device: 'wasm', dtype: 'q8' })]);
    return async (b: Blob) => {
      const { pooler_output } = (await net(await proc(await RawImage.fromBlob(b)))) as { pooler_output: { data: Float32Array } };
      return unit(new Float32Array(pooler_output.data));
    };
  });

// ---------- 음성 ----------
const RATE = 16000;
/** 30초 한도에 맞춰 조용한 곳에서 자른다 */
export function cuts(a: Float32Array, max = 28 * RATE, back = 6 * RATE, win = RATE / 10): number[] {
  const out = [0];
  while (a.length - out.at(-1)! > max) {
    const end = out.at(-1)! + max;
    let best = end;
    let low = Infinity;
    for (let i = end - back; i + win <= end; i += win) {
      let e = 0;
      for (let j = i; j < i + win; j++) e += a[j]! * a[j]!;
      if (e < low) [low, best] = [e, i + win / 2];
    }
    out.push(Math.round(best));
  }
  return [...out, a.length];
}

const handlers: { [K in Job['op']]: (j: Extract<Job, { op: K }>) => Promise<unknown> } = {
  async load({ key }) {
    if (key === 'text') await text();
    else if (key === 'image') await image();
    else if (key === 'speech') await speech();
    else if (key === 'llm') await llm();
  },
  async embed({ texts, kind }) {
    const m = await text();
    return (await m.run(texts, kind)).map((v) => unit(v.map((x, i) => x - m.mean[kind][i]!)));
  },
  async image({ photo }) {
    const v = await (await image())(photo);
    const s = labels.map((l) => SCALE * l.v.reduce((n, x, i) => n + x * v[i]!, 0));
    const max = Math.max(...s);
    const e = s.map((x) => Math.exp(x - max));
    const sum = e.reduce((a, b) => a + b, 0);
    return { embedding: v, labels: labels.map((l, i) => ({ label: l.label, p: e[i]! / sum })).sort((a, b) => b.p - a.p) };
  },
  async speech({ audio }) {
    const f = await speech();
    const at = cuts(audio);
    const out: string[] = [];
    for (let i = 0; i + 1 < at.length; i++) {
      const part = audio.subarray(at[i], at[i + 1]);
      // 소리가 없는 구간을 넣으면 없는 말을 지어낸다
      let e = 0;
      for (const x of part) e += x * x;
      if (Math.sqrt(e / part.length) > 0.002) out.push((await f(part.slice(), { language: 'korean', task: 'transcribe' })).text.trim());
      post({ id: current, progress: (i + 1) / (at.length - 1) });
      if (out.length) post({ id: current, partial: out.join(' ') });
    }
    return out.join(' ').trim();
  },
  async chat({ system, user }) {
    const { tok, net } = await llm();
    const input = tok.apply_chat_template([{ role: 'system', content: system }, { role: 'user', content: user }], { add_generation_prompt: true, return_dict: true, enable_thinking: false } as object) as object;
    let out = '';
    const streamer = new TextStreamer(tok, { skip_prompt: true, skip_special_tokens: true, callback_function: (t: string) => post({ id: current, partial: (out += t) }) });
    await net.generate({ ...input, max_new_tokens: 180, do_sample: false, repetition_penalty: 1.15, streamer } as object);
    return out.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  },
};

const speech = () => use<(a: Float32Array, o: object) => Promise<{ text: string }>>('speech', (o) => pipeline('automatic-speech-recognition', model('speech').id, { ...o, device: 'wasm', dtype: 'q8' }));
const llm = () =>
  use<{ tok: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>; net: { generate: (o: object) => Promise<unknown> } }>('llm', async (o) => {
    const id = model('llm').id;
    const [tok, net] = await Promise.all([AutoTokenizer.from_pretrained(id, o), AutoModelForCausalLM.from_pretrained(id, { ...o, device: 'webgpu', dtype: 'q4f16' })]);
    return { tok, net };
  });

// 메모리를 아끼려고 한 번에 하나씩 처리한다
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<JobIn>) => {
  const j = e.data;
  queue = queue.then(async () => {
    current = j.id;
    try {
      post({ id: j.id, ok: await (handlers[j.op] as (x: Job) => Promise<unknown>)(j) });
    } catch (err) {
      post({ id: j.id, error: String((err as Error)?.message ?? err) });
    }
  });
};
