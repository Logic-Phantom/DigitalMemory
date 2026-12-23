// 기억과 미디어 저장소. 글 정보는 메모리에 올려 두고 사진 파일은 필요할 때만 읽는다.
import { req, tx } from './db';
import { deleteLegacy } from './legacy';
import type { AIIndexRecord, Change, EditableField, FileKind, MediaAsset, MemoryRecord, Scene3D, SpaceAsset } from './types';

const EDITABLE: EditableField[] = ['title', 'description', 'capturedAt', 'location', 'latitude', 'longitude', 'people', 'tags', 'albums', 'category', 'mood'];
const HISTORY_MAX = 30;
export const TRASH_DAYS = 30;

export const memories = new Map<string, MemoryRecord>();
export const media = new Map<string, MediaAsset>();

type Listener = (ids: string[]) => void;
const listeners = new Set<Listener>();
export const onChange = (f: Listener) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const emit = (ids: string[]) => listeners.forEach((f) => f(ids));

export const fileKey = (mediaId: string, kind: FileKind) => `${mediaId}/${kind}`;
const KINDS: FileKind[] = ['original', 'thumb', 'view', 'sphere'];
export type Files = Partial<Record<FileKind, Blob>>;

export async function load() {
  const [ms, as] = await tx(['memories', 'media'], 'readonly', (s) => Promise.all([req<MemoryRecord[]>(s('memories').getAll()), req<MediaAsset[]>(s('media').getAll())]));
  memories.clear();
  media.clear();
  for (const m of ms) memories.set(m.id, m);
  for (const a of as) media.set(a.id, a);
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
export function withChange(old: MemoryRecord, patch: Partial<MemoryRecord>, at = Date.now()): MemoryRecord {
  const before: Change['before'] = {};
  for (const k of EDITABLE) if (k in patch && !same(old[k], patch[k])) Object.assign(before, { [k]: old[k] ?? null });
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
  await tx(['memories', 'media', 'files'], 'readwrite', (s) => {
    s('memories').put(next);
    s('media').delete(id);
    for (const k of KINDS) s('files').delete(fileKey(id, k));
  });
  memories.set(m.id, next);
  media.delete(id);
  emit([m.id]);
}

export const trashed = () => [...memories.values()].filter((m) => m.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!);

/** 완전히 지운다. 옛 버전 보관본에 있는 같은 기억도 함께 지워야 정말로 지운 것이 된다 */
export async function purge(ids: string[]) {
  const list = ids.map((id) => memories.get(id)).filter((m): m is MemoryRecord => Boolean(m));
  if (!list.length) return;
  const assets = [...media.values()].filter((a) => list.some((m) => m.id === a.memoryId));
  await tx(['memories', 'media', 'files', 'vectors', 'walks'], 'readwrite', (s) => {
    for (const m of list) {
      s('memories').delete(m.id);
      s('walks').delete(m.id);
      for (const k of ['text', 'image']) s('vectors').delete(`${k}:${m.id}`);
    }
    for (const a of assets) {
      s('media').delete(a.id);
      for (const k of KINDS) s('files').delete(fileKey(a.id, k));
    }
  });
  for (const m of list) memories.delete(m.id);
  for (const a of assets) media.delete(a.id);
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

export const putSphere = (mediaId: string, b: Blob) => tx('files', 'readwrite', (s) => void s('files').put(b, fileKey(mediaId, 'sphere')));
export const deleteSphere = (mediaId: string) => tx('files', 'readwrite', (s) => void s('files').delete(fileKey(mediaId, 'sphere')));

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
export const putWalk = (id: string, v: Scene3D) => tx('walks', 'readwrite', (s) => void s('walks').put(v, id));
export const walkIds = () => tx('walks', 'readonly', (s) => req(s('walks').getAllKeys()) as Promise<string[]>);
