// 뜻으로 찾기 위한 색인. 글이 바뀐 기억만 다시 계산한다.
import { allVectors, bestFile, coverOf, derivedOf, mediaOf, provenance, putDerived, putVectors } from '../data/repo';
import { cosine, textOf, type Look } from '../data/search';
import { signatureDistance } from '../data/process';
import type { AIIndexRecord, MemoryRecord } from '../data/types';
import { embed, readImage, type Say } from './brain';
import { allowed, madeBy, model } from './models';

const vectors = new Map<string, AIIndexRecord>();
let ready: Promise<void> | null = null;
export const loadVectors = () => (ready ??= allVectors().then((l) => l.forEach((v) => vectors.set(v.id, v))));
export function forgetVectors() {
  vectors.clear();
}

/** 계산 방식을 바꾸면 올린다 */
const RECIPE = 'c1';
export function versionOf(rev: string, content: string): string {
  let h = 2166136261;
  for (let i = 0; i < content.length; i++) h = Math.imul(h ^ content.charCodeAt(i), 16777619);
  return `${rev.slice(0, 8)}-${RECIPE}-${(h >>> 0).toString(36)}-${content.length}`;
}
const save = async (kind: 'text' | 'image', list: { memoryId: string; embedding: Float32Array; version: string }[]) => {
  const out = list.map((x): AIIndexRecord => ({ id: `${kind}:${x.memoryId}`, memoryId: x.memoryId, modelId: model(kind).id, embedding: x.embedding, indexedAt: Date.now(), indexVersion: x.version }));
  await putVectors(out);
  for (const v of out) vectors.set(v.id, v);
};

function staleText(list: MemoryRecord[]) {
  return list.flatMap((m) => {
    const text = textOf(m, mediaOf(m)).slice(0, 1200);
    const version = versionOf(model('text').rev, text);
    return text && vectors.get(`text:${m.id}`)?.indexVersion !== version ? [{ m, text, version }] : [];
  });
}
export const pendingText = async (list: MemoryRecord[]) => (await loadVectors(), staleText(list).length);

let indexing: Promise<void> | null = null;
/** 색인이 없거나 낡은 기억만 계산한다 */
export async function indexTexts(list: MemoryRecord[], say: Say & { step?: (done: number, total: number) => void } = {}): Promise<void> {
  await loadVectors();
  await indexing?.catch(() => {});
  indexing = (async () => {
    const todo = staleText(list);
    for (let i = 0; i < todo.length; i += 8) {
      const part = todo.slice(i, i + 8);
      const v = await embed(part.map((x) => x.text), 'passage', say);
      await save('text', part.map((x, k) => ({ memoryId: x.m.id, embedding: v[k]!, version: x.version })));
      say.step?.(Math.min(todo.length, i + 8), todo.length);
    }
  })();
  return indexing.finally(() => (indexing = null));
}

export async function meaningOf(question: string, list: MemoryRecord[], say?: Say): Promise<Map<string, number>> {
  const [q] = await embed([question], 'query', say);
  const out = new Map<string, number>();
  for (const m of list) {
    const v = vectors.get(`text:${m.id}`);
    if (v) out.set(m.id, cosine(q!, v.embedding));
  }
  return out;
}

/** 두 기억의 글이 얼마나 비슷한지. 색인이 없으면 undefined */
export function similarity(a: string, b: string): number | undefined {
  const [x, y] = [vectors.get(`text:${a}`), vectors.get(`text:${b}`)];
  return x && y ? cosine(x.embedding, y.embedding) : undefined;
}

/** 전에 사진을 읽은 결과. 사실이 아니라 짐작이다 */
export const looksOf = (m: MemoryRecord): Look[] => {
  const c = coverOf(m);
  return (c && derivedOf(c.id, 'labels')?.labels) || [];
};
/** 아직 읽지 않았거나 지난번에 실패한 사진 */
export function unread(list: MemoryRecord[]): { fresh: MemoryRecord[]; failed: MemoryRecord[] } {
  const out = { fresh: [] as MemoryRecord[], failed: [] as MemoryRecord[] };
  for (const m of list) {
    const c = coverOf(m);
    if (c?.type !== 'image') continue;
    const d = derivedOf(c.id, 'labels');
    if (!d) out.fresh.push(m);
    else if (d.generationStatus === 'failed') out.failed.push(m);
  }
  return out;
}
/** 여러 장을 이어서 읽는다. 한 장마다 저장하므로 멈췄다가 다시 해도 남은 것만 읽는다 */
export async function readPhotos(list: MemoryRecord[], o: Say & { step: (done: number, total: number) => void; stopped: () => boolean }): Promise<{ done: number; failed: number }> {
  const r = { done: 0, failed: 0 };
  let row = 0;
  for (const m of list) {
    if (o.stopped()) break;
    try {
      await readPhoto(m, o);
      r.done++;
      row = 0;
    } catch (e) {
      if (o.stopped()) break;
      // 모델을 받지 못하는 등 연달아 실패하면 사진 탓이 아니므로 멈춘다
      if (++row >= 3) throw e;
      r.failed++;
      await putDerived([provenance('labels', coverOf(m)!, madeBy('image'), { generationStatus: 'failed', error: (e as Error).message })]);
    }
    o.step(r.done + r.failed, list.length);
  }
  return r;
}

async function readPhoto(m: MemoryRecord, say?: Say): Promise<Look[]> {
  await loadVectors();
  const c = coverOf(m);
  if (!c) return [];
  const r = await readImage(await bestFile(c, 'thumb'), say);
  await save('image', [{ memoryId: m.id, embedding: r.embedding, version: versionOf(model('image').rev, c.checksum) }]);
  const labels = r.labels.filter((l) => l.p >= 0.05).slice(0, 6);
  await putDerived([provenance('labels', c, madeBy('image'), { labels })]);
  return labels;
}
/** 사진을 읽어 태그를 제안한다. 확실하지 않은 것과 전에 거부한 것은 빼고, 사용자가 받아들일 때만 태그가 된다 */
export async function suggest(m: MemoryRecord, say?: Say): Promise<Look[]> {
  return (await readPhoto(m, say)).filter((l, i) => l.p >= (i ? 0.2 : 0.4) && !m.tags.includes(l.label) && !m.rejectedTags?.includes(l.label)).slice(0, 3);
}

/** 분위기가 비슷한 사진. 사진 모델 색인이 있으면 함께 쓰고, 없으면 색과 밝기로만 견준다 */
export function lookalikes(m: MemoryRecord, list: MemoryRecord[], max = 12): { memory: MemoryRecord; score: number }[] {
  const mine = coverOf(m)?.signature;
  const v = vectors.get(`image:${m.id}`);
  return list
    .flatMap((o) => {
      if (o.id === m.id) return [];
      const s = coverOf(o)?.signature;
      const w = vectors.get(`image:${o.id}`);
      const color = mine && s ? Math.max(0, 1 - signatureDistance(mine, s) / 1.1) : 0;
      const look = v && w ? Math.max(0, (cosine(v.embedding, w.embedding) - 0.6) / 0.3) : 0;
      const score = v && w ? look * 0.65 + color * 0.35 : color;
      return score > (v && w ? 0.3 : 0.45) ? [{ memory: o, score }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}
export const textReady = () => allowed('text');
