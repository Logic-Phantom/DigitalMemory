// 백업과 복원. ZIP 안에는 memories.json 과 원본 파일이 들어가 이 앱이 없어도 사진을 꺼낼 수 있다.
import { req, tx } from './db';
import { group } from './group';
import { allSpaces, blank, fileKey, getFile, load, media, memories, spaceFile } from './repo';
import { ensureRoom } from './storage';
import type { MediaAsset, MemoryRecord, SpaceAsset } from './types';
import { crc32, readZip, writeZip, type Entry, type Found } from './zip';

const FORMAT = 'digital-memory-backup';
const VERSION = 1;

export interface Scope {
  year?: number;
  album?: string;
}
interface Manifest {
  format: string;
  version: number;
  exportedAt: string;
  scope: Scope;
  counts: { memories: number; media: number; spaces: number };
  memories: MemoryRecord[];
  media: (MediaAsset & { path?: string; thumb?: string; view?: string; sphere?: string })[];
  spaces: (SpaceAsset & { path?: string })[];
}

/** 휴지통에 있는 것은 뺀다 */
export function pick(scope: Scope): MemoryRecord[] {
  return [...memories.values()].filter((m) => !m.deletedAt && (!scope.year || new Date(m.capturedAt).getFullYear() === scope.year) && (!scope.album || m.albums.includes(scope.album)));
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(-80) || 'file';
const day = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export async function exportZip(scope: Scope, say: (s: string) => void = () => {}): Promise<{ blob: Blob; name: string; counts: Manifest['counts'] }> {
  const list = pick(scope);
  const all = !scope.year && !scope.album;
  const entries: Entry[] = [];
  const m: Manifest = { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), scope, counts: { memories: 0, media: 0, spaces: 0 }, memories: list, media: [], spaces: [] };
  for (const a of list.flatMap((x) => x.mediaIds).map((id) => media.get(id))) {
    if (!a) continue;
    const [original, thumb, view, sphere] = await Promise.all([getFile(a.id, 'original'), getFile(a.id, 'thumb'), getFile(a.id, 'view'), getFile(a.id, 'sphere')]);
    if (!original) throw new Error(`원본 파일을 읽지 못해 백업을 멈췄습니다: ${a.fileName}`);
    const path = `originals/${day(a.capturedAt)}_${a.id.slice(0, 8)}_${safe(a.fileName)}`;
    entries.push({ name: path, data: original });
    const item: Manifest['media'][number] = { ...a, path };
    if (thumb) entries.push({ name: (item.thumb = `thumbs/${a.id}.jpg`), data: thumb });
    if (view) entries.push({ name: (item.view = `views/${a.id}.jpg`), data: view });
    if (sphere) entries.push({ name: (item.sphere = `spheres/${a.id}.jpg`), data: sphere });
    m.media.push(item);
  }
  if (all)
    for (const s of await allSpaces()) {
      const f = await spaceFile(s.id);
      if (!f) continue;
      const path = `spaces/${s.id.slice(0, 8)}_${safe(s.fileName)}`;
      entries.push({ name: path, data: f });
      m.spaces.push({ ...s, path });
    }
  m.counts = { memories: list.length, media: m.media.length, spaces: m.spaces.length };
  entries.unshift({ name: 'memories.json', data: new Blob([JSON.stringify(m, null, 1)], { type: 'application/json' }) });
  const blob = await writeZip(entries, (n) => say(`백업 파일을 만드는 중 ${n}/${entries.length}`));
  return { blob, counts: m.counts, name: `digital-memory${scope.year ? `-${scope.year}` : ''}${scope.album ? `-${safe(scope.album)}` : ''}-${day(Date.now())}.zip` };
}

/** 글 정보만. 사진은 들어 있지 않다 */
export function exportJson(scope: Scope): Blob {
  const list = pick(scope);
  const as = list.flatMap((x) => x.mediaIds.flatMap((id) => media.get(id) ?? []));
  return new Blob([JSON.stringify({ format: `${FORMAT}-metadata`, version: VERSION, exportedAt: new Date().toISOString(), scope, counts: { memories: list.length, media: as.length, spaces: 0 }, memories: list, media: as, spaces: [] }, null, 1)], { type: 'application/json' });
}

export interface Plan {
  manifest: Manifest;
  files: Map<string, Found>;
  /** 새로 들어올 기억 */
  fresh: MemoryRecord[];
  /** 이미 있는 기억(id 나 사진이 같음) */
  existing: MemoryRecord[];
  /** 백업 쪽이 더 나중에 고쳐진 기억 */
  newer: MemoryRecord[];
  spaces: SpaceAsset[];
  bytes: number;
  years: [number, number] | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/** 손상됐거나 손댄 파일이 저장소에 이상한 값을 넣지 못하도록 아는 항목만 형식을 확인해 옮긴다 */
export function cleanMemory(x: unknown): MemoryRecord | null {
  if (!isObj(x) || typeof x.id !== 'string' || !x.id || !Number.isFinite(x.capturedAt)) return null;
  const base = blank();
  const out = blank({ id: x.id });
  for (const k of Object.keys(base) as (keyof MemoryRecord)[]) {
    const v = x[k];
    const b = base[k];
    if (k === 'id' || k === 'history' || v === undefined) continue;
    if (Array.isArray(b) ? Array.isArray(v) && v.every((s) => typeof s === 'string') : typeof v === typeof b && (typeof v !== 'number' || Number.isFinite(v))) Object.assign(out, { [k]: v });
  }
  for (const k of ['latitude', 'longitude', 'viewedAt'] as const) if (Number.isFinite(x[k])) out[k] = x[k] as number;
  if (typeof x.sourceId === 'string') out.sourceId = x.sourceId;
  if (Array.isArray(x.history)) out.history = x.history.filter((h) => isObj(h) && Number.isFinite(h.at) && isObj(h.before)) as MemoryRecord['history'];
  return out;
}
function cleanMedia(x: unknown): Manifest['media'][number] | null {
  if (!isObj(x) || !['id', 'memoryId', 'fileName', 'mimeType', 'checksum', 'path'].every((k) => typeof x[k] === 'string')) return null;
  if (!['image', 'video', 'audio'].includes(x.type as string)) return null;
  const num = (k: string) => (Number.isFinite(x[k]) ? (x[k] as number) : 0);
  const str = (k: string) => (typeof x[k] === 'string' ? { [k]: x[k] as string } : {});
  return {
    id: x.id as string, memoryId: x.memoryId as string, type: x.type as MediaAsset['type'], fileName: x.fileName as string,
    // 문서나 스크립트로 열릴 수 있는 형식은 받지 않는다
    mimeType: /^(image\/(?!svg)|video\/|audio\/)/.test(x.mimeType as string) ? (x.mimeType as string) : '',
    fileSize: num('fileSize'), width: num('width'), height: num('height'), duration: num('duration'), capturedAt: num('capturedAt'), checksum: x.checksum as string,
    metadata: isObj(x.metadata) ? Object.fromEntries(Object.entries(x.metadata).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {},
    ...(Array.isArray(x.signature) && x.signature.every(Number.isFinite) ? { signature: x.signature as number[] } : {}),
    ...str('transcript'), ...str('path'), ...str('thumb'), ...str('view'), ...str('sphere'),
  };
}

/** 저장하지 않고 백업 파일을 검사한다. 모든 파일의 CRC 를 확인한다 */
export async function inspect(zip: Blob, say: (s: string) => void = () => {}): Promise<Plan> {
  const files = await readZip(zip);
  const j = files.get('memories.json');
  if (!j) throw new Error('Digital Memory 백업 파일이 아닙니다 (memories.json 이 없음)');
  const raw = JSON.parse(await (await j.open()).text().catch(() => '{}')) as Partial<Manifest>;
  if (raw.format !== FORMAT || !Array.isArray(raw.memories) || !Array.isArray(raw.media)) throw new Error('Digital Memory 백업 파일이 아닙니다');
  if ((raw.version ?? 0) > VERSION) throw new Error('더 새로운 버전에서 만든 백업입니다. 앱을 새로고침해 주세요.');
  const ms = raw.memories.map(cleanMemory).filter((m) => m !== null);
  const as = raw.media.map(cleanMedia).filter((a) => a !== null);
  if (ms.length !== raw.counts?.memories || as.length !== raw.counts?.media) throw new Error('백업에 적힌 개수와 실제 내용이 다릅니다. 파일이 손상됐을 수 있습니다.');
  const sp = (Array.isArray(raw.spaces) ? raw.spaces : []).filter((s) => isObj(s) && ['id', 'title', 'fileFormat', 'fileName', 'path'].every((k) => typeof s[k as 'id'] === 'string')) as Manifest['spaces'];

  const need = [...as.flatMap((a) => [a.path, a.thumb, a.view, a.sphere]), ...sp.map((s) => s.path)].filter((p): p is string => Boolean(p));
  let bytes = 0;
  for (const [i, p] of need.entries()) {
    const f = files.get(p);
    if (!f) throw new Error(`백업에 파일이 빠져 있습니다: ${p}`);
    if ((await crc32(await f.open())) !== f.crc) throw new Error(`손상된 파일이 있습니다: ${p}`);
    bytes += f.size;
    if (i % 5 === 0) say(`백업 파일을 확인하는 중 ${i + 1}/${need.length}`);
  }

  const sums = new Set([...media.values()].map((a) => a.checksum));
  const have = (m: MemoryRecord) => memories.has(m.id) || (m.mediaIds.length > 0 && m.mediaIds.every((id) => sums.has(as.find((a) => a.id === id)?.checksum ?? '')));
  const spaces = new Set((await allSpaces()).map((s) => s.id));
  const ys = ms.map((m) => new Date(m.capturedAt).getFullYear());
  return {
    manifest: { ...(raw as Manifest), memories: ms, media: as, spaces: sp }, files,
    fresh: ms.filter((m) => !have(m)), existing: ms.filter(have),
    newer: ms.filter((m) => (memories.get(m.id)?.updatedAt ?? Infinity) < m.updatedAt),
    spaces: sp.filter((s) => !spaces.has(s.id)),
    bytes, years: ys.length ? [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))] : null,
  };
}

/** @param overwrite 백업 쪽이 더 나중에 고쳐진 기억을 백업 내용으로 바꾼다 */
export async function restore(plan: Plan, overwrite: boolean, say: (s: string) => void = () => {}): Promise<{ added: number; updated: number; spaces: number }> {
  const todo = [...plan.fresh, ...(overwrite ? plan.newer : [])];
  const byMemory = group(plan.manifest.media, (a) => a.memoryId);
  const size = todo.flatMap((m) => byMemory.get(m.id) ?? []).reduce((n, a) => n + a.fileSize, 0) + plan.spaces.reduce((n, s) => n + s.fileSize, 0);
  await ensureRoom(size);
  for (const [i, m] of todo.entries()) {
    say(`되살리는 중 ${i + 1}/${todo.length}`);
    const old = memories.get(m.id);
    const items = await Promise.all(
      (byMemory.get(m.id) ?? []).filter((a) => m.mediaIds.includes(a.id)).map(async ({ path, thumb, view, sphere, ...asset }) => ({
        asset,
        files: [['original', path, asset.mimeType], ['thumb', thumb, 'image/jpeg'], ['view', view, 'image/jpeg'], ['sphere', sphere, 'image/jpeg']] as const,
        // ZIP 조각을 그대로 넣으면 ZIP 파일에 묶이므로 내용을 읽어 새 Blob 으로 만든다
        blobs: await Promise.all([[path, asset.mimeType], [thumb, 'image/jpeg'], [view, 'image/jpeg'], [sphere, 'image/jpeg']].map(async ([p, t]) => (p ? new Blob([await (await plan.files.get(p)!.open()).arrayBuffer()], { type: t! }) : null))),
      })),
    );
    // 지금 있는 사진은 백업에 없더라도 지우지 않는다
    const keep = old ? old.mediaIds.filter((id) => !m.mediaIds.includes(id)) : [];
    const next = { ...m, mediaIds: [...m.mediaIds.filter((id) => items.some((x) => x.asset.id === id) || media.has(id)), ...keep] };
    await tx(['memories', 'media', 'files'], 'readwrite', (s) => {
      s('memories').put(next);
      for (const x of items) {
        s('media').put(x.asset);
        x.files.forEach(([kind], k) => x.blobs[k] && s('files').put(x.blobs[k], fileKey(x.asset.id, kind)));
      }
    });
  }
  for (const { path, ...s } of plan.spaces as Manifest['spaces']) {
    const b = new Blob([await (await plan.files.get(path!)!.open()).arrayBuffer()]);
    await tx(['spaces', 'files'], 'readwrite', (t) => {
      t('spaces').put(s);
      t('files').put(b, `space:${s.id}`);
    });
  }
  await load();
  return { added: plan.fresh.length, updated: overwrite ? plan.newer.length : 0, spaces: plan.spaces.length };
}

/** 저장소가 스스로 맞는지 본다: 기억이 가리키는 파일이 모두 있는가 */
export async function verifyStore(): Promise<{ media: number; missing: MediaAsset[] }> {
  const keys = new Set((await tx('files', 'readonly', (s) => req(s('files').getAllKeys()))) as string[]);
  const all = [...media.values()];
  return { media: all.length, missing: all.filter((a) => !keys.has(fileKey(a.id, 'original'))) };
}
