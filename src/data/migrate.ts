// 1.x 기억을 2.0 으로 복사한다. 원래 DB 는 그대로 두므로 실패해도 잃는 것이 없다.
import { explain, getMeta, req, setMeta, tx } from './db';
import { legacyGet, legacyKeys } from './legacy';
import type { Probe } from './process';
import { blank, fileKey } from './repo';
import type { MediaAsset, Memory, MemoryRecord } from './types';

export interface MigrationReport {
  at: number;
  /** 옛 저장소에 있는 수 */
  legacy: number;
  /** 지금까지 옮긴 수(나중에 지운 것 포함) */
  moved: number;
  /** 이번에 새로 옮긴 수 */
  added: number;
  /** 옮긴 뒤 사진 크기까지 같음을 확인한 수 */
  verified: number;
  failed: { id: string; title: string; why: string }[];
}

/** 옮긴 기억마다 남기는 표시. 두 번 옮기거나, 지운 기억이 되살아나는 것을 막는다 */
const mark = (id: string) => `legacy:${id}`;

export function convert(old: Memory, p: Omit<Probe, 'files'> & { checksum: string }): { memory: MemoryRecord; asset: MediaAsset } {
  const mediaId = `${old.id}-photo`;
  return {
    memory: blank({ id: old.id, title: old.title, description: old.story, capturedAt: old.date, dateSource: old.source === 'google' ? 'google' : 'legacy', mediaIds: [mediaId], source: old.source === 'google' ? 'google' : 'file', ...(old.sourceId ? { sourceId: old.sourceId } : {}) }),
    asset: { id: mediaId, memoryId: old.id, type: 'image', fileName: `${old.id}.jpg`, mimeType: old.photo.type || 'image/jpeg', fileSize: old.photo.size, width: p.width, height: p.height, duration: 0, capturedAt: old.date, checksum: p.checksum, metadata: {}, ...(p.signature ? { signature: p.signature } : {}) },
  };
}

export async function migrateLegacy(probe: (photo: Blob) => Promise<Probe & { checksum: string }>, say: (done: number, total: number) => void = () => {}): Promise<MigrationReport | null> {
  const keys = await legacyKeys();
  if (!keys.length) return null;
  const marks = new Set((await tx('meta', 'readonly', (s) => req(s('meta').getAllKeys()))) as string[]);
  const todo = keys.filter((k) => !marks.has(mark(k)));
  if (!todo.length) return (await getMeta<MigrationReport>('migration')) ?? null;

  const r: MigrationReport = { at: Date.now(), legacy: keys.length, moved: keys.length - todo.length, added: 0, verified: 0, failed: [] };
  for (const [i, id] of todo.entries()) {
    say(i, todo.length);
    let title = '';
    try {
      const old = await legacyGet(id);
      if (!old?.photo?.size) throw new Error('사진 데이터가 비어 있음');
      title = old.title;
      const { files, ...p } = await probe(old.photo);
      const { memory, asset } = convert(old, p);
      await tx(['memories', 'media', 'files', 'meta'], 'readwrite', async (s) => {
        s('memories').put(memory);
        s('media').put(asset);
        s('files').put(old.photo, fileKey(asset.id, 'original'));
        if (files.thumb) s('files').put(files.thumb, fileKey(asset.id, 'thumb'));
        // 방금 쓴 사진을 같은 트랜잭션에서 다시 읽어 크기가 다르면 통째로 되돌린다
        const back = await req<Blob>(s('files').get(fileKey(asset.id, 'original')));
        if (back?.size !== old.photo.size) throw new Error('복사한 사진의 크기가 다름');
        s('meta').put(Date.now(), mark(id));
      });
      r.added++;
      r.moved++;
      r.verified++;
    } catch (e) {
      r.failed.push({ id, title, why: explain(e) });
      if ((e as Error)?.name === 'QuotaExceededError') {
        // 공간이 없으면 나머지도 실패한다. 다음에 이어서 한다
        for (const k of todo.slice(i + 1)) r.failed.push({ id: k, title: '', why: explain(e) });
        break;
      }
    }
  }
  say(todo.length, todo.length);
  await setMeta('migration', r).catch(() => {});
  return r;
}
