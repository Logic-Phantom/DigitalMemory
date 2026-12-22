// 사진 분석 전용 스레드. 모델 가중치만 내려받고 사진은 밖으로 보내지 않는다.
import { AutoModelForSemanticSegmentation, AutoProcessor, RawImage, env, pipeline } from '@huggingface/transformers';
import { packMaps } from '../data/maps';
import type { Memory, Scene3D } from '../data/types';
import { hostedFetch } from './hosted';
import { basicAnalysis, buildLayers, normalize, resample, type Analysis, type Masks } from './pipeline';

export interface JobIn {
  id: number;
  photo: Blob;
  date: number;
  ai: boolean;
}
export type JobOut = { id: number; progress: string } | { id: number; scene: Scene3D } | { id: number; error: string };

env.allowLocalModels = false;
if (import.meta.env.PROD) {
  // Hugging Face 가 *.workers.dev 의 요청을 막아 배포본은 함께 올린 모델을 쓴다
  env.remoteHost = `${location.origin}/models/`;
  env.remotePathTemplate = '{model}/';
  env.fetch = hostedFetch(env.remoteHost);
}
const COLOR_MAX = 1280;
const DATA_MAX = 640;
const post = (m: JobOut) => (self as unknown as Worker).postMessage(m);

const GROUPS: Record<keyof Masks, string[]> = {
  sky: ['sky'],
  water: ['water', 'sea', 'river', 'lake', 'waterfall', 'falls', 'fountain', 'swimming pool', 'pool'],
  plant: ['tree', 'grass', 'plant', 'flower', 'palm', 'field'],
  person: ['person'],
};

type Pipe = (img: RawImage) => Promise<unknown>;
type Seg = (img: RawImage) => Promise<{ logits: { data: Float32Array; dims: number[] }; id2label: Record<string, string> }>;
let models: Promise<{ depth: Pipe; seg: Seg }> | null = null;

/**
 * 150개 항목의 점수를 하늘·물·식물·사람 네 확률로 합친다.
 * 기본 파이프라인은 모든 항목을 사진 크기로 늘려 매우 느리므로 작은 격자에서 먼저 합친다.
 */
function groupLogits(d: Float32Array, px: number, id2label: Record<string, string>): Masks {
  const out: Masks = { sky: new Float32Array(px), water: new Float32Array(px), plant: new Float32Array(px), person: new Float32Array(px) };
  const classes = d.length / px;
  const max = new Float32Array(px).fill(-Infinity);
  const sum = new Float32Array(px);
  for (let c = 0; c < classes; c++) for (let i = 0; i < px; i++) if (d[c * px + i]! > max[i]!) max[i] = d[c * px + i]!;
  for (let c = 0; c < classes; c++) {
    const names = (id2label[c] ?? '').toLowerCase().split(/[,;]\s*/);
    const key = (Object.keys(GROUPS) as (keyof Masks)[]).find((k) => names.some((x) => GROUPS[k].includes(x)));
    for (let i = 0; i < px; i++) {
      const p = Math.exp(d[c * px + i]! - max[i]!);
      sum[i]! += p;
      if (key) out[key][i]! += p;
    }
  }
  for (const m of Object.values(out) as Float32Array[]) for (let i = 0; i < px; i++) m[i]! /= sum[i]!;
  return out;
}

async function hasF16(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const ad = await gpu?.requestAdapter().catch(() => null);
  return Boolean(ad?.features.has('shader-f16'));
}

function load(say: (s: string) => void) {
  return (models ??= (async () => {
    const progress_callback = (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file?.endsWith('.onnx')) say(`AI 모델 받는 중 ${Math.round(p.progress ?? 0)}% (처음 한 번만)`);
    };
    const wasm = () => pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { device: 'wasm', dtype: 'q8', progress_callback });
    const depth = (await hasF16())
      ? await pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { device: 'webgpu', dtype: 'fp16', progress_callback }).catch(wasm)
      : await wasm();
    const id = 'Xenova/segformer-b0-finetuned-ade-512-512';
    const processor = await AutoProcessor.from_pretrained(id);
    const model = await AutoModelForSemanticSegmentation.from_pretrained(id, { device: 'wasm', dtype: 'q8', progress_callback });
    const seg: Seg = async (img) => {
      const { logits } = (await model(await processor(img))) as { logits: { data: Float32Array; dims: number[] } };
      return { logits, id2label: (model.config as unknown as { id2label: Record<string, string> }).id2label };
    };
    return { depth: depth as unknown as Pipe, seg };
  })().catch((e) => {
    models = null; // 네트워크 오류였다면 다음 사진에서 다시 시도한다
    throw e;
  }));
}

/** 휴대폰 통신처럼 모델을 받다 끊기는 일이 있어 잠시 쉬고 두 번까지 다시 받는다 */
async function loadRetry(say: (s: string) => void) {
  for (let i = 1; ; i++) {
    try {
      return await load(say);
    } catch (e) {
      if (i === 3) throw e;
      console.warn('[digital-memory] 모델 불러오기 실패, 다시 시도', e);
      say('연결이 끊겨 AI 모델을 다시 받는 중');
      await new Promise((r) => setTimeout(r, i * 2000));
    }
  }
}

async function analyze(small: Uint8ClampedArray, w: number, h: number, say: (s: string) => void): Promise<Analysis> {
  const { depth, seg } = await loadRetry(say);
  const img = new RawImage(new Uint8ClampedArray(small), w, h, 4).rgb();
  say('깊이를 재는 중');
  const d = (await depth(img)) as { predicted_depth: { data: Float32Array; dims: number[] } };
  const dims = d.predicted_depth.dims;
  const disp = normalize(resample(d.predicted_depth.data, dims.at(-1)!, dims.at(-2)!, w, h));
  if (disp.some((v) => !Number.isFinite(v))) throw new Error('깊이 결과가 올바르지 않음');
  say('하늘·물·나무·사람을 찾는 중');
  const { logits, id2label } = await seg(img);
  const n = w * h;
  const masks: Masks = { sky: new Float32Array(n), water: new Float32Array(n), plant: new Float32Array(n), person: new Float32Array(n) };
  const low = groupLogits(logits.data, logits.dims.at(-1)! * logits.dims.at(-2)!, id2label);
  for (const k of Object.keys(masks) as (keyof Masks)[]) masks[k] = resample(low[k], logits.dims.at(-1)!, logits.dims.at(-2)!, w, h);
  return { disp, masks };
}

function pixels(bmp: ImageBitmap, max: number) {
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(8, Math.round(bmp.width * k));
  const h = Math.max(8, Math.round(bmp.height * k));
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  return { w, h, data: g.getImageData(0, 0, w, h).data };
}

function pickParticle(masks: Uint8Array, tint: number[], date: number): Memory['scene']['particle'] {
  let plant = 0;
  for (let i = 2; i < masks.length; i += 4) plant += masks[i]! / 255;
  plant /= masks.length / 4;
  const month = new Date(date).getMonth() + 1;
  // 잘못된 눈·꽃잎은 없느니만 못하다. 확실할 때만 고르고 나머지는 옅은 먼지. (상세 화면에서 바꿀 수 있음)
  if (plant > 0.2 && month === 4 && tint[0]! > tint[1]! * 1.04) return 'petal';
  if (plant > 0.25 && (month === 10 || month === 11)) return 'leaf';
  return 'dust';
}

const encode = (px: Uint8ClampedArray, w: number, h: number) => {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  // 아이폰 사파리는 webp 로 못 만들고 용량이 큰 png 를 돌려준다. 층 색은 불투명하므로 jpeg 로 대신한다
  return c.convertToBlob({ type: 'image/webp', quality: 0.86 }).then((b) => (b.type === 'image/webp' ? b : c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })));
};

async function handle({ id, photo, date, ai }: JobIn) {
  const say = (progress: string) => post({ id, progress });
  const bmp = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  const big = pixels(bmp, COLOR_MAX);
  const small = pixels(bmp, DATA_MAX);
  bmp.close();
  let quality: Scene3D['quality'] = 'basic';
  let a: Analysis | null = null;
  if (ai) {
    try {
      a = await analyze(small.data, small.w, small.h, say);
      quality = 'ai';
    } catch (e) {
      console.warn('[digital-memory] AI 분석 실패, 기본 분석으로 대체', e);
    }
  }
  a ??= basicAnalysis(small.data, small.w, small.h);
  say('층을 나누고 빈 곳을 채우는 중');
  const { layers, depth, alpha, masks, ...rest } = buildLayers(big.data, big.w, big.h, a, small.w, small.h, small.data);
  const [maps, ...colors] = (await Promise.all([packMaps({ depth, alpha, masks }), ...layers.map((l) => encode(l, big.w, big.h))])) as [Blob, ...Scene3D['colors']];
  post({ id, scene: { ...rest, maps, colors, quality, particle: pickParticle(masks, rest.tint, date) } });
}

// 메모리를 아끼려고 한 장씩 차례로 처리한다
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<JobIn>) => {
  queue = queue.then(() => handle(e.data)).catch((err) => post({ id: e.data.id, error: String(err?.message ?? err) }));
};
