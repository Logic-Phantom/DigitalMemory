// 기억과 미디어 저장소. 글 정보는 메모리에 올려 두고 사진 파일은 필요할 때만 읽는다.
import { getMeta, req, setMeta, tx } from './db';
import { deleteLegacy } from './legacy';
import type { AIIndexRecord, Change, DerivedKind, DerivedRecord, EditableField, FileKind, MediaAsset, MemoryGroup, MemoryRecord, Scene3D, SpaceAsset } from './types';

const EDITABLE: EditableField[] = ['title', 'description', 'capturedAt', 'location', 'latitude', 'longitude', 'people', 'tags', 'albums', 'category', 'mood'];
const HISTORY_MAX = 30;
export const TRASH_DAYS = 30;

export const memories = new Map<string, MemoryRecord>();
export const media = new Map<string, MediaAsset>();
/** AI 결과의 출처. 키는 `${kind}:${media id}` */
export const derived = new Map<string, DerivedRecord>();
export const groups = new Map<string, MemoryGroup>();

type Listener = (ids: string[]) => void;
const listeners = new Set<Listener>();
export const onChange = (f: Listener) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const emit = (ids: string[]) => listeners.forEach((f) => f(ids));

export const fileKey = (mediaId: string, kind: FileKind) => `${mediaId}/${kind}`;
const KINDS: FileKind[] = ['original', 'thumb', 'view', 'sphere'];
const DERIVED: DerivedKind[] = ['sphere', 'depth', 'transcript', 'labels'];
export type Files = Partial<Record<FileKind, Blob>>;

export async function load() {
  const [ms, as, ds, gs] = await tx(['memories', 'media', 'derived', 'groups'], 'readonly', (s) => Promise.all([req<MemoryRecord[]>(s('memories').getAll()), req<MediaAsset[]>(s('media').getAll()), req<DerivedRecord[]>(s('derived').getAll()), req<MemoryGroup[]>(s('groups').getAll())]));
  memories.clear();
  media.clear();
  derived.clear();
  groups.clear();
  for (const m of ms) memories.set(m.id, m);
  for (const a of as) media.set(a.id, a);
  for (const d of ds) derived.set(d.id, d);
  for (const g of gs) groups.set(g.id, g);
}

/** 출처 기록을 두기 전에 만든 AI 결과에 한 번만 기록을 붙인다. 모델은 알 수 없으므로 비워 둔다 */
export async function backfillDerived(): Promise<number> {
  if (await getMeta('derived:filled')) return 0;
  const [files, walks] = await tx(['files', 'walks'], 'readonly', (s) => Promise.all([req(s('files').getAllKeys()) as Promise<string[]>, req(s('walks').getAllKeys()) as Promise<string[]>]));
  const out: DerivedRecord[] = [];
  const add = (kind: DerivedKind, a: MediaAsset | undefined) => a && !derived.has(`${kind}:${a.id}`) && out.push(provenance(kind, a, { modelId: '', modelVersion: '' }));
  for (const k of files) if (k.endsWith('/sphere')) add('sphere', media.get(k.slice(0, -7)));
  for (const id of walks) add('depth', memories.has(id) ? coverOf(memories.get(id)!) : undefined);
  for (const a of media.values()) if (a.transcript) add('transcript', a);
  await tx('derived', 'readwrite', (s) => out.forEach((d) => void s('derived').put(d)));
  for (const d of out) derived.set(d.id, d);
  await setMeta('derived:filled', Date.now());
  return out.length;
}

export function blank(p: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now();
  return {
    id: crypto.randomUUID(), title: '', description: '', capturedAt: now, dateSource: 'user', createdAt: now, updatedAt: now, location: '', people: [], tags: [], albums: [], category: '', mood: '',
    mediaIds: [], relatedMemoryIds: [], hiddenRelatedIds: [], aiSummary: '', isFavorite: false, isArchived: false, source: 'file', history: [], ...p,
  };
}

/** 보관·휴지통에 넣지 않은 기억. 최근 것부터 */
export const active = () => [...memories.values()].filter((m) => !m.deletedAt && !m.isArchived).sort((a, b) => b.capturedAt - a.capturedAt);
export const mediaOf = (m: MemoryRecord) => m.mediaIds.map((id) => media.get(id)).filter((a): a is MediaAsset => Boolean(a));
/** 목록에 보여 줄 대표 사진(없으면 영상) */
export const coverOf = (m: MemoryRecord) => {
  const all = mediaOf(m);
  return all.find((a) => a.type === 'image') ?? all.find((a) => a.type === 'video');
};
export const findByChecksum = (c: string) => [...media.values()].find((a) => a.checksum === c);

// ---------- AI 결과의 출처 ----------
export const derivedOf = (mediaId: string, kind: DerivedKind) => derived.get(`${kind}:${mediaId}`);
export function provenance(kind: DerivedKind, a: MediaAsset, by: { modelId: string; modelVersion: string }, more: Partial<DerivedRecord> = {}): DerivedRecord {
  const now = Date.now();
  const id = `${kind}:${a.id}`;
  return { id, kind, provenanceType: kind === 'sphere' ? 'generated' : 'analysis', memoryId: a.memoryId, sourceAssetId: a.id, createdAt: derived.get(id)?.createdAt ?? now, updatedAt: now, ...by, generationStatus: 'done', verificationStatus: 'unverified', ...more };
}
export async function putDerived(list: DerivedRecord[]) {
  await tx('derived', 'readwrite', (s) => list.forEach((d) => void s('derived').put(d)));
  for (const d of list) derived.set(d.id, d);
}

export const googleIds = () => new Set([...memories.values()].flatMap((m) => m.sourceId ?? []));

/** 기억과 파일을 한 번에 저장한다. 하나라도 실패하면 아무것도 남지 않는다 */
export async function addMemory(m: MemoryRecord, items: { asset: MediaAsset; files: Files }[]) {
  await tx(['memories', 'media', 'files'], 'readwrite', (s) => {
    s('memories').put(m);
    for (const { asset, files } of items) {
      s('media').put(asset);
      for (const k of KINDS) if (files[k]) s('files').put(files[k], fileKey(asset.id, k));
    }
  });
  memories.set(m.id, m);
  for (const { asset } of items) media.set(asset.id, asset);
  emit([m.id]);
}

export async function attach(memoryId: string, items: { asset: MediaAsset; files: Files }[]) {
  const m = memories.get(memoryId);
  if (!m) throw new Error('기억을 찾을 수 없습니다');
  await addMemory({ ...m, mediaIds: [...m.mediaIds, ...items.map((i) => i.asset.id)], updatedAt: Date.now() }, items);
}

export async function putMemories(list: MemoryRecord[]) {
  await tx('memories', 'readwrite', (s) => list.forEach((m) => void s('memories').put(m)));
  for (const m of list) memories.set(m.id, m);
  emit(list.map((m) => m.id));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** 고친 항목의 이전 값을 이력에 남긴다 */
export function diff(old: MemoryRecord, patch: Partial<MemoryRecord>): Change['before'] {
  const before: Change['before'] = {};
  for (const k of EDITABLE) if (k in patch && !same(old[k], patch[k])) Object.assign(before, { [k]: old[k] ?? null });
  return before;
}
export function withChange(old: MemoryRecord, patch: Partial<MemoryRecord>, at = Date.now()): MemoryRecord {
  const before = diff(old, patch);
  const next = { ...old, ...patch, updatedAt: at };
  if (Object.keys(before).length) next.history = [...old.history, { at, before }].slice(-HISTORY_MAX);
  return next;
}
export async function edit(id: string, patch: Partial<MemoryRecord>) {
  const old = memories.get(id);
  if (!old) throw new Error('기억을 찾을 수 없습니다');
  await putMemories([withChange(old, patch)]);
  return old;
}
/** 열어 본 시각처럼 이력을 남기지 않는 값 */
export async function touch(id: string) {
  const m = memories.get(id);
  if (!m) return;
  const next = { ...m, viewedAt: Date.now() };
  await tx('memories', 'readwrite', (s) => void s('memories').put(next));
  memories.set(id, next);
}
export async function updateMedia(a: MediaAsset) {
  await tx('media', 'readwrite', (s) => void s('media').put(a));
  media.set(a.id, a);
  emit([a.memoryId]);
}

export async function removeMedia(id: string) {
  const a = media.get(id);
  const m = a && memories.get(a.memoryId);
  if (!a || !m) return;
  const next = { ...m, mediaIds: m.mediaIds.filter((x) => x !== id), updatedAt: Date.now() };
  // 깊이와 사진 색인은 대표 사진으로 만든다. 대표 사진을 지우면 다른 사진에 잘못 쓰이지 않게 함께 지운다
  const lead = coverOf(m)?.id === id;
  await tx(['memories', 'media', 'files', 'derived', 'walks', 'vectors'], 'readwrite', (s) => {
    s('memories').put(next);
    s('media').delete(id);
    for (const k of KINDS) s('files').delete(fileKey(id, k));
    for (const k of DERIVED) s('derived').delete(`${k}:${id}`);
    if (lead) {
      s('walks').delete(m.id);
      s('vectors').delete(`image:${m.id}`);
    }
  });
  memories.set(m.id, next);
  media.delete(id);
  for (const k of DERIVED) derived.delete(`${k}:${id}`);
  emit([m.id]);
}

export const trashed = () => [...memories.values()].filter((m) => m.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!);

/** 완전히 지운다. 옛 버전 보관본에 있는 같은 기억도 함께 지워야 정말로 지운 것이 된다 */
export async function purge(ids: string[]) {
  const list = ids.map((id) => memories.get(id)).filter((m): m is MemoryRecord => Boolean(m));
  if (!list.length) return;
  const gone = new Set(list.map((m) => m.id));
  const assets = [...media.values()].filter((a) => gone.has(a.memoryId));
  const cut = [...groups.values()].filter((g) => g.memoryIds.some((id) => gone.has(id))).map((g) => ({ ...g, memoryIds: g.memoryIds.filter((id) => !gone.has(id)) }));
  await tx(['memories', 'media', 'files', 'vectors', 'walks', 'derived', 'groups', 'meta'], 'readwrite', (s) => {
    for (const g of cut) s('groups').put(g);
    for (const m of list) {
      s('memories').delete(m.id);
      s('walks').delete(m.id);
      s('meta').delete(`depth:${m.id}`);
      for (const k of ['text', 'image']) s('vectors').delete(`${k}:${m.id}`);
    }
    for (const a of assets) {
      s('media').delete(a.id);
      for (const k of KINDS) s('files').delete(fileKey(a.id, k));
      for (const k of DERIVED) s('derived').delete(`${k}:${a.id}`);
    }
  });
  for (const g of cut) groups.set(g.id, g);
  for (const m of list) memories.delete(m.id);
  for (const a of assets) {
    media.delete(a.id);
    for (const k of DERIVED) derived.delete(`${k}:${a.id}`);
  }
  await deleteLegacy(list.map((m) => m.id));
  emit(list.map((m) => m.id));
}
export const purgeExpired = (now = Date.now()) => purge(trashed().filter((m) => now - m.deletedAt! > TRASH_DAYS * 864e5).map((m) => m.id));

// ---------- 파일 ----------
export const getFile = (mediaId: string, kind: FileKind) => tx('files', 'readonly', (s) => req(s('files').get(fileKey(mediaId, kind)) as IDBRequest<Blob | undefined>));
/** 원하는 크기가 없으면 원본을 준다 */
export async function bestFile(a: MediaAsset, kind: 'thumb' | 'view'): Promise<Blob> {
  const b = (await getFile(a.id, kind)) ?? (kind === 'thumb' ? await getFile(a.id, 'view') : undefined) ?? (await getFile(a.id, 'original'));
  if (!b) throw new Error('파일을 찾을 수 없습니다');
  return b;
}

/** 그린 풍경과 출처를 함께 적는다. 원본과 다른 키라 원본은 바뀌지 않는다 */
export async function putSphere(a: MediaAsset, b: Blob, by: { modelId: string; modelVersion: string }) {
  const d = provenance('sphere', a, by);
  await tx(['files', 'derived'], 'readwrite', (s) => {
    s('files').put(b, fileKey(a.id, 'sphere'));
    s('derived').put(d);
  });
  derived.set(d.id, d);
  emit([a.memoryId]);
}
export async function deleteSphere(mediaId: string) {
  await tx(['files', 'derived'], 'readwrite', (s) => {
    s('files').delete(fileKey(mediaId, 'sphere'));
    s('derived').delete(`sphere:${mediaId}`);
  });
  derived.delete(`sphere:${mediaId}`);
  const m = media.get(mediaId)?.memoryId;
  if (m) emit([m]);
}
/** 사진을 읽은 결과를 지운다. 사용자가 받아들인 태그는 사용자의 글이므로 남긴다 */
export async function deleteLabels(mediaId: string) {
  const m = media.get(mediaId)?.memoryId;
  await tx(['derived', 'vectors'], 'readwrite', (s) => {
    s('derived').delete(`labels:${mediaId}`);
    if (m) s('vectors').delete(`image:${m}`);
  });
  derived.delete(`labels:${mediaId}`);
  if (m) emit([m]);
}
/** 추정한 깊이를 지운다. 다시 만들 수 있다 */
export async function deleteWalk(m: MemoryRecord) {
  const a = coverOf(m);
  await tx(['walks', 'derived'], 'readwrite', (s) => {
    s('walks').delete(m.id);
    if (a) s('derived').delete(`depth:${a.id}`);
  });
  if (a) derived.delete(`depth:${a.id}`);
  emit([m.id]);
}
/** AI 가 받아 적은 글을 저장한다. 사용자가 고친 글은 edited 로 남긴다 */
export async function putTranscript(mediaId: string, text: string, by?: { modelId: string; modelVersion: string }) {
  const a = media.get(mediaId);
  if (!a) throw new Error('음성을 찾을 수 없습니다');
  const old = derivedOf(mediaId, 'transcript');
  const next = { ...a, transcript: text };
  const d = by ? provenance('transcript', a, by) : { ...(old ?? provenance('transcript', a, { modelId: '', modelVersion: '' })), updatedAt: Date.now(), verificationStatus: 'edited' as const };
  await tx(['media', 'derived'], 'readwrite', (s) => {
    s('media').put(next);
    s('derived').put(d);
  });
  media.set(mediaId, next);
  derived.set(d.id, d);
  emit([a.memoryId]);
}

// ---------- 기억 묶음 ----------
export const allGroups = () => [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
export const groupsOf = (memoryId: string) => allGroups().filter((g) => g.memoryIds.includes(memoryId));
/** 묶음 안의 기억. 휴지통에 있는 것은 보이지 않지만 되살리면 다시 나온다 */
export const membersOf = (g: MemoryGroup) => g.memoryIds.map((id) => memories.get(id)).filter((m): m is MemoryRecord => Boolean(m && !m.deletedAt)).sort((a, b) => a.capturedAt - b.capturedAt);
export async function putGroup(g: MemoryGroup) {
  await tx('groups', 'readwrite', (s) => void s('groups').put(g));
  groups.set(g.id, g);
  emit(g.memoryIds);
}
export async function deleteGroup(id: string) {
  const g = groups.get(id);
  await tx('groups', 'readwrite', (s) => void s('groups').delete(id));
  groups.delete(id);
  emit(g?.memoryIds ?? []);
}

// ---------- 검색 색인 ----------
export const allVectors = () => tx('vectors', 'readonly', (s) => req<AIIndexRecord[]>(s('vectors').getAll()));
export const putVectors = (v: AIIndexRecord[]) => tx('vectors', 'readwrite', (s) => v.forEach((x) => void s('vectors').put(x)));
export const clearVectors = () => tx('vectors', 'readwrite', (s) => void s('vectors').clear());

// ---------- 3D 공간 ----------
export const allSpaces = () => tx('spaces', 'readonly', (s) => req<SpaceAsset[]>(s('spaces').getAll()));
export const putSpace = (a: SpaceAsset, file?: Blob) =>
  tx(['spaces', 'files'], 'readwrite', (s) => {
    s('spaces').put(a);
    if (file) s('files').put(file, `space:${a.id}`);
  });
export const spaceFile = (id: string) => tx('files', 'readonly', (s) => req(s('files').get(`space:${id}`) as IDBRequest<Blob | undefined>));
export const deleteSpace = (id: string) =>
  tx(['spaces', 'files'], 'readwrite', (s) => {
    s('spaces').delete(id);
    s('files').delete(`space:${id}`);
  });

// ---------- 입체로 걷기 ----------
export const getWalk = (id: string) => tx('walks', 'readonly', (s) => req(s('walks').get(id) as IDBRequest<Scene3D | undefined>));
/** @param by 깊이를 추정한 모델. 색 규칙만으로 나눴으면 넘기지 않는다 */
export async function putWalk(id: string, v: Scene3D, by?: { modelId: string; modelVersion: string }) {
  const m = memories.get(id);
  const a = m && coverOf(m);
  const d = a && provenance('depth', a, by ?? { modelId: '색 규칙', modelVersion: '' });
  await tx(['walks', 'derived'], 'readwrite', (s) => {
    s('walks').put(v, id);
    if (d) s('derived').put(d);
  });
  if (d) derived.set(d.id, d);
}
export const walkIds = () => tx('walks', 'readonly', (s) => req(s('walks').getAllKeys()) as Promise<string[]>);
