// 백업과 복원. ZIP 안에는 memories.json 과 원본 파일이 들어가 이 앱이 없어도 사진을 꺼낼 수 있다.
import { DB_VERSION, req, tx } from './db';
import { group } from './group';
import { checksum } from './process';
import { allSpaces, blank, derived, diff, fileKey, getFile, groups, load, media, memories, putMemories, spaceFile } from './repo';
import { ensureRoom } from './storage';
import type { DerivedRecord, MediaAsset, MemoryGroup, MemoryRecord, SpaceAsset } from './types';
import { crc32, readZip, writeZip, type Entry, type Found } from './zip';

const FORMAT = 'digital-memory-backup';
/** 2: 기억 묶음, AI 결과의 출처, 저장 구조 버전을 더했다. 1 도 그대로 읽는다 */
const VERSION = 2;

export interface Scope {
  year?: number;
  album?: string;
}
export interface ExportOptions {
  /** AI 가 그린 풍경과 사진 분석도 담을지. 빼도 원본과 글은 모두 담긴다 */
  ai?: boolean;
}
interface Manifest {
  format: string;
  version: number;
  /** 만든 앱의 저장 구조 버전 */
  schema?: number;
  /** AI 결과를 담았는지 */
  ai?: boolean;
  exportedAt: string;
  scope: Scope;
  counts: { memories: number; media: number; spaces: number };
  memories: MemoryRecord[];
  media: (MediaAsset & { path?: string; thumb?: string; view?: string; sphere?: string })[];
  spaces: (SpaceAsset & { path?: string })[];
  groups?: MemoryGroup[];
  derived?: DerivedRecord[];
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

/** 저장한 파일이 담을 때와 같은가. 옛 기록처럼 체크섬 형식이 아니면 판단하지 않는다 */
const intact = async (a: MediaAsset, b: Blob) => !/^([0-9a-f]{64}$|part-)/.test(a.checksum) || (await checksum(b)) === a.checksum;

export async function exportZip(scope: Scope, say: (s: string) => void = () => {}, { ai = true }: ExportOptions = {}): Promise<{ blob: Blob; name: string; counts: Manifest['counts'] }> {
  const list = pick(scope);
  const all = !scope.year && !scope.album;
  const entries: Entry[] = [];
  const m: Manifest = { format: FORMAT, version: VERSION, schema: DB_VERSION, ai, exportedAt: new Date().toISOString(), scope, counts: { memories: 0, media: 0, spaces: 0 }, memories: list, media: [], spaces: [] };
  for (const a of list.flatMap((x) => x.mediaIds).map((id) => media.get(id))) {
    if (!a) continue;
    const [original, thumb, view, sphere] = await Promise.all([getFile(a.id, 'original'), getFile(a.id, 'thumb'), getFile(a.id, 'view'), ai ? getFile(a.id, 'sphere') : undefined]);
    if (!original) throw new Error(`원본 파일을 읽지 못해 백업을 멈췄습니다: ${a.fileName}`);
    say(`원본을 확인하는 중 ${m.media.length + 1}`);
    if (!(await intact(a, original))) throw new Error(`저장된 원본이 담을 때와 달라 백업을 멈췄습니다: ${a.fileName}`);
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
  const inside = new Set(list.map((x) => x.id));
  m.groups = [...groups.values()].map((g) => ({ ...g, memoryIds: g.memoryIds.filter((id) => inside.has(id)) })).filter((g) => g.memoryIds.length || all);
  // 받아 적은 글은 기억에 적힌 글이므로 그 출처는 언제나 담는다
  m.derived = [...derived.values()].filter((d) => inside.has(d.memoryId) && d.kind !== 'depth' && (ai || d.kind === 'transcript'));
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
  /** 이미 있는 기억 가운데 휴지통에 있는 것 */
  binned: MemoryRecord[];
  /** 전체 교체를 고르면 휴지통으로 갈, 백업에 없는 기억 */
  missing: MemoryRecord[];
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
  for (const k of ['aiTags', 'rejectedTags'] as const) if (Array.isArray(x[k]) && (x[k] as unknown[]).every((s) => typeof s === 'string')) out[k] = x[k] as string[];
  if (x.placeSource === 'user' || x.placeSource === 'gps') out.placeSource = x.placeSource;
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

function cleanGroup(x: unknown): MemoryGroup | null {
  if (!isObj(x) || typeof x.id !== 'string' || !x.id || !Array.isArray(x.memoryIds)) return null;
  const num = (k: string) => (Number.isFinite(x[k]) ? (x[k] as number) : Date.now());
  return { id: x.id, title: String(x.title ?? ''), description: String(x.description ?? ''), memoryIds: [...new Set(x.memoryIds.filter((s): s is string => typeof s === 'string'))], createdAt: num('createdAt'), updatedAt: num('updatedAt'), source: x.source === 'suggested' ? 'suggested' : 'user' };
}
/** 갈래는 파일에 적힌 값을 믿지 않고 종류에서 정한다. AI 가 그린 것이 원본처럼 보이게 바꿔 넣을 수 없다 */
function cleanDerived(x: unknown): DerivedRecord | null {
  if (!isObj(x) || !['memoryId', 'sourceAssetId'].every((k) => typeof x[k] === 'string') || !['sphere', 'transcript', 'labels'].includes(x.kind as string)) return null;
  const kind = x.kind as DerivedRecord['kind'];
  const num = (k: string) => (Number.isFinite(x[k]) ? (x[k] as number) : 0);
  const str = (k: string) => (typeof x[k] === 'string' ? (x[k] as string).slice(0, 200) : '');
  const labels = Array.isArray(x.labels) ? x.labels.filter((l): l is { label: string; p: number } => isObj(l) && typeof l.label === 'string' && Number.isFinite(l.p)).map((l) => ({ label: l.label, p: l.p })) : [];
  return {
    id: `${kind}:${x.sourceAssetId}`, kind, provenanceType: kind === 'sphere' ? 'generated' : 'analysis', memoryId: x.memoryId as string, sourceAssetId: x.sourceAssetId as string, createdAt: num('createdAt'), updatedAt: num('updatedAt'), modelId: str('modelId'), modelVersion: str('modelVersion'),
    generationStatus: x.generationStatus === 'failed' ? 'failed' : 'done', verificationStatus: x.verificationStatus === 'confirmed' || x.verificationStatus === 'edited' ? x.verificationStatus : 'unverified', ...(labels.length ? { labels } : {}), ...(str('error') ? { error: str('error') } : {}),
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
  const owners = new Set(ms.map((m) => m.id));
  const orphan = as.find((a) => !owners.has(a.memoryId));
  if (orphan) throw new Error(`기억과 이어지지 않은 파일이 있습니다. 백업이 손상됐을 수 있습니다: ${orphan.fileName}`);
  const gs = (Array.isArray(raw.groups) ? raw.groups : []).map(cleanGroup).filter((g) => g !== null);
  const ds = (Array.isArray(raw.derived) ? raw.derived : []).map(cleanDerived).filter((d) => d !== null);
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
  const byId = new Map(as.map((a) => [a.id, a]));
  const have = (m: MemoryRecord) => memories.has(m.id) || (m.mediaIds.length > 0 && m.mediaIds.every((id) => sums.has(byId.get(id)?.checksum ?? '')));
  const spaces = new Set((await allSpaces()).map((s) => s.id));
  const ys = ms.map((m) => new Date(m.capturedAt).getFullYear());
  return {
    manifest: { ...(raw as Manifest), memories: ms, media: as, spaces: sp, groups: gs, derived: ds }, files,
    fresh: ms.filter((m) => !have(m)), existing: ms.filter(have),
    newer: ms.filter((m) => (memories.get(m.id)?.updatedAt ?? Infinity) < m.updatedAt),
    binned: ms.filter((m) => memories.get(m.id)?.deletedAt),
    missing: [...memories.values()].filter((m) => !m.deletedAt && !owners.has(m.id)),
    spaces: sp.filter((s) => !spaces.has(s.id)),
    bytes, years: ys.length ? [ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))] : null,
  };
}

export interface Restored {
  added: number;
  updated: number;
  spaces: number;
  groups: number;
  /** 전체 교체로 휴지통에 넣은 수 */
  binned: number;
  /** 다시 읽어 체크섬까지 견준 원본 수 */
  verified: number;
}
/**
 * merge = 없는 기억만 더한다. update = 더하고, 백업 쪽이 더 나중에 고쳐진 기억은 백업 내용으로 바꾼다.
 * replace = 백업 내용에 맞춘다. 백업에 없는 기억은 지우지 않고 휴지통으로 옮겨 30일 동안 되돌릴 수 있다.
 */
export type RestoreMode = 'merge' | 'update' | 'replace';

/**
 * 기억 하나씩 저장하고 바로 다시 읽어 견준다. 도중에 실패하면 멈추고, 그때까지 지금 있던 기억은 하나도 지우지 않는다.
 * 같은 파일로 다시 하면 남은 것부터 이어진다. 글을 바꿀 때는 이전 값을 수정 이력에 남긴다.
 */
export async function restore(plan: Plan, mode: RestoreMode, say: (s: string) => void = () => {}): Promise<Restored> {
  const backup = plan.manifest;
  const todo = mode === 'merge' ? plan.fresh : mode === 'update' ? [...plan.fresh, ...plan.newer] : backup.memories;
  const byMemory = group(backup.media, (a) => a.memoryId);
  const marks = group(backup.derived ?? [], (d) => d.sourceAssetId);
  const stored = new Set((await tx('files', 'readonly', (s) => req(s('files').getAllKeys()))) as string[]);
  const bytes = (p?: string) => (p ? (plan.files.get(p)?.size ?? 0) : 0);
  const parts = (a: Manifest['media'][number]) => ([['original', a.path, a.mimeType], ['thumb', a.thumb, 'image/jpeg'], ['view', a.view, 'image/jpeg'], ['sphere', a.sphere, 'image/jpeg']] as const).filter(([kind, p]) => p && !stored.has(fileKey(a.id, kind)));
  await ensureRoom(todo.flatMap((m) => byMemory.get(m.id) ?? []).reduce((n, a) => n + parts(a).reduce((x, [, p]) => x + bytes(p), 0), 0) + plan.spaces.reduce((n, s) => n + s.fileSize, 0));

  const r: Restored = { added: 0, updated: 0, spaces: 0, groups: 0, binned: 0, verified: 0 };
  try {
    for (const [i, m] of todo.entries()) {
      say(`되살리는 중 ${i + 1}/${todo.length}`);
      const old = memories.get(m.id);
      const mine = (byMemory.get(m.id) ?? []).filter((a) => m.mediaIds.includes(a.id));
      const items: { asset: MediaAsset; files: [string, Blob][]; marks: DerivedRecord[] }[] = [];
      for (const a of mine) {
        const { path: _p, thumb: _t, view: _v, sphere: _s, ...asset } = a;
        const files: [string, Blob][] = [];
        // 이미 있는 파일은 덮어쓰지 않는다. ZIP 조각을 그대로 넣으면 ZIP 파일에 묶이므로 내용을 읽어 새 Blob 으로 만든다
        for (const [kind, p, type] of parts(a)) files.push([fileKey(a.id, kind), new Blob([await (await plan.files.get(p!)!.open()).arrayBuffer()], { type })]);
        items.push({ asset, files, marks: (marks.get(a.id) ?? []).filter((d) => !derived.has(d.id)) });
      }
      // 지금 있는 사진은 백업에 없더라도 지우지 않는다
      const keep = old ? old.mediaIds.filter((id) => !m.mediaIds.includes(id)) : [];
      const before = old ? diff(old, m) : {};
      const next: MemoryRecord = { ...m, mediaIds: [...m.mediaIds.filter((id) => items.some((x) => x.asset.id === id) || media.has(id)), ...keep], history: Object.keys(before).length ? [...m.history, { at: Date.now(), before }].slice(-30) : m.history };
      await tx(['memories', 'media', 'files', 'derived'], 'readwrite', (s) => {
        s('memories').put(next);
        for (const x of items) {
          s('media').put(x.asset);
          for (const [key, b] of x.files) s('files').put(b, key);
          for (const d of x.marks) s('derived').put(d);
        }
      });
      for (const x of items) {
        const b = await getFile(x.asset.id, 'original');
        if (!b || !(await intact(x.asset, b))) throw new Error(`되살린 원본이 백업과 다릅니다: ${x.asset.fileName}`);
        r.verified++;
      }
      if (old) r.updated++;
      else r.added++;
    }
    for (const { path, ...s } of plan.spaces as Manifest['spaces']) {
      const b = new Blob([await (await plan.files.get(path!)!.open()).arrayBuffer()]);
      await tx(['spaces', 'files'], 'readwrite', (t) => {
        t('spaces').put(s);
        t('files').put(b, `space:${s.id}`);
      });
      r.spaces++;
    }
  } finally {
    // 도중에 멈췄어도 화면은 실제로 저장된 것을 보여 준다
    await load();
  }
  const fresh = (backup.groups ?? []).filter((g) => mode === 'replace' || !groups.has(g.id)).map((g) => ({ ...g, memoryIds: g.memoryIds.filter((id) => memories.has(id)) }));
  if (fresh.length) {
    await tx('groups', 'readwrite', (s) => fresh.forEach((g) => void s('groups').put(g)));
    for (const g of fresh) groups.set(g.id, g);
    r.groups = fresh.length;
  }
  // 백업 내용이 모두 들어오고 확인된 뒤에만 옮긴다
  if (mode === 'replace' && plan.missing.length) {
    const at = Date.now();
    const out = plan.missing.flatMap((m) => memories.get(m.id) ?? []).map((m) => ({ ...m, deletedAt: at }));
    await putMemories(out);
    r.binned = out.length;
  }
  return r;
}

/** 저장소가 스스로 맞는지 본다: 기억이 가리키는 파일이 모두 있는가 */
export async function verifyStore(): Promise<{ media: number; missing: MediaAsset[] }> {
  const keys = new Set((await tx('files', 'readonly', (s) => req(s('files').getAllKeys()))) as string[]);
  const all = [...media.values()];
  return { media: all.length, missing: all.filter((a) => !keys.has(fileKey(a.id, 'original'))) };
}
