// 쓸 수 있는 모델 목록, 사용자 동의, 받아 둔 상태.
// 모델을 바꾸려면 models.json 과 brain-worker.ts 만 고치면 된다. 화면 코드는 key 만 안다.
import LIST from './models.json';

export type ModelKey = 'text' | 'image' | 'speech' | 'llm' | 'depth' | 'segment';
export interface ModelInfo {
  key: ModelKey;
  id: string;
  rev: string;
  name: string;
  note: string;
  license: string;
  url: string;
  files: Record<string, number>;
  optional?: boolean;
  webgpu?: boolean;
}
export const MODELS = LIST as unknown as ModelInfo[];
export const model = (k: ModelKey) => MODELS.find((m) => m.key === k)!;
/** AI 결과의 출처에 적을 모델 이름과 버전 */
export const madeBy = (k: ModelKey) => ({ modelId: model(k).id, modelVersion: model(k).rev ?? '' });
/** 내려받는 크기. 깊이 모델은 두 형식 중 하나만 받는다 */
export const bytesOf = (k: ModelKey) => Object.entries(model(k).files).reduce((n, [f, s]) => n + (f.includes('model_fp16') ? 0 : s), 0);

const KEY = (k: ModelKey) => `dm.ai.${k}`;
export const allowed = (k: ModelKey) => localStorage.getItem(KEY(k)) === '1';
export const allow = (k: ModelKey, on: boolean) => (on ? localStorage.setItem(KEY(k), '1') : localStorage.removeItem(KEY(k)));

export async function hasF16(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const ad = await gpu?.requestAdapter().catch(() => null);
  return Boolean(ad?.features.has('shader-f16'));
}

let manifest: Promise<Record<string, unknown> | null> | null = null;
/** 이 기기와 배포본에서 쓸 수 있는가. 못 쓰면 이유를 돌려준다 */
export async function unavailable(k: ModelKey): Promise<string | null> {
  const m = model(k);
  if (m.webgpu && !(await hasF16())) return '이 브라우저나 그래픽 장치가 WebGPU(f16)를 지원하지 않아 쓸 수 없습니다.';
  if (!import.meta.env.PROD) return null;
  // 배포할 때 함께 올리지 않은 모델은 받을 곳이 없다
  manifest ??= fetch('/models/manifest.json').then((r) => r.json() as Promise<{ files: Record<string, unknown> }>).then((j) => j.files).catch(() => ((manifest = null), null));
  const have = await manifest;
  if (!have) return '모델 목록을 읽지 못했습니다. 인터넷 연결을 확인해 주세요.';
  return Object.keys(m.files).every((f) => have[`${m.id}/${f}`]) ? null : '이 배포본에는 모델 파일이 들어 있지 않습니다.';
}

const CACHE = 'transformers-cache';
const mine = (url: string, m: ModelInfo) => decodeURIComponent(url).includes(`/${m.id}/`);
/** 브라우저에 받아 둔 모델인가 */
export async function downloaded(k: ModelKey): Promise<boolean> {
  if (!('caches' in globalThis) || !(await caches.has(CACHE))) return false;
  const keys = (await (await caches.open(CACHE)).keys()).map((r) => r.url).filter((u) => mine(u, model(k)));
  return Object.keys(model(k).files).filter((f) => f.endsWith('.onnx') && !f.includes('model_fp16')).every((f) => keys.some((u) => u.endsWith(f)));
}
export async function removeModel(k: ModelKey) {
  allow(k, false);
  if (!('caches' in globalThis) || !(await caches.has(CACHE))) return;
  const c = await caches.open(CACHE);
  for (const r of await c.keys()) if (mine(r.url, model(k))) await c.delete(r);
}
