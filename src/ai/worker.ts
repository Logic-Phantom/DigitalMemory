// 사진 분석 전용 스레드. 모델 가중치만 내려받고 사진은 밖으로 보내지 않는다.
import { RawImage, env, pipeline } from '@huggingface/transformers';
import type { Memory, Scene3D } from '../data/types';
import { basicAnalysis, buildLayers, normalize, resample, type Analysis, type Masks } from './pipeline';

export interface JobIn {
  id: number;
  photo: Blob;
  date: number;
  ai: boolean;
}
export type JobOut = { id: number; progress: string } | { id: number; scene: Scene3D } | { id: number; error: string };

env.allowLocalModels = false;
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
let models: Promise<{ depth: Pipe; seg: Pipe }> | null = null;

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
    const seg = await pipeline('image-segmentation', 'Xenova/segformer-b0-finetuned-ade-512-512', { device: 'wasm', dtype: 'q8', progress_callback });
    return { depth: depth as unknown as Pipe, seg: seg as unknown as Pipe };
  })().catch((e) => {
    models = null; // 네트워크 오류였다면 다음 사진에서 다시 시도한다
    throw e;
  }));
}

async function analyze(small: Uint8ClampedArray, w: number, h: number, say: (s: string) => void): Promise<Analysis> {
  const { depth, seg } = await load(say);
  const img = new RawImage(new Uint8ClampedArray(small), w, h, 4).rgb();
  say('깊이를 재는 중');
  const d = (await depth(img)) as { predicted_depth: { data: Float32Array; dims: number[] } };
  const dims = d.predicted_depth.dims;
  const disp = normalize(resample(d.predicted_depth.data, dims.at(-1)!, dims.at(-2)!, w, h));
  if (disp.some((v) => !Number.isFinite(v))) throw new Error('깊이 결과가 올바르지 않음');
  say('하늘·물·나무·사람을 찾는 중');
  const segs = (await seg(img)) as { label: string; mask: RawImage }[];
  const n = w * h;
  const masks: Masks = { sky: new Float32Array(n), water: new Float32Array(n), plant: new Float32Array(n), person: new Float32Array(n) };
  for (const s of segs) {
    const names = s.label.toLowerCase().split(/[,;]\s*/);
    const key = (Object.keys(GROUPS) as (keyof Masks)[]).find((k) => names.some((x) => GROUPS[k].includes(x)));
    if (!key) continue;
    const m = resample(s.mask.data, s.mask.width, s.mask.height, w, h);
    for (let i = 0; i < n; i++) masks[key][i] = Math.max(masks[key][i]!, m[i]! / 255);
  }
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
  c.getContext('2d')!.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c.convertToBlob({ type: 'image/webp', quality: 0.86 });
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
  const { layers, ...rest } = buildLayers(big.data, big.w, big.h, a, small.w, small.h, small.data);
  const colors = (await Promise.all(layers.map((l) => encode(l, big.w, big.h)))) as Scene3D['colors'];
  post({ id, scene: { ...rest, colors, quality, particle: pickParticle(rest.masks, rest.tint, date) } });
}

// 메모리를 아끼려고 한 장씩 차례로 처리한다
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<JobIn>) => {
  queue = queue.then(() => handle(e.data)).catch((err) => post({ id: e.data.id, error: String(err?.message ?? err) }));
};
