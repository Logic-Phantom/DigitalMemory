// 저장, 이전, 백업을 실제 IndexedDB 규칙(fake-indexeddb)으로 확인한다
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportZip, inspect, restore, verifyStore } from '../src/data/backup';
import { closeDb, DB_NAME, getMeta } from '../src/data/db';
import { legacyKeys } from '../src/data/legacy';
import { migrateLegacy } from '../src/data/migrate';
import { checksum } from '../src/data/process';
import * as repo from '../src/data/repo';
import type { MediaAsset, Memory } from '../src/data/types';
import { crc32, readZip, writeZip } from '../src/data/zip';

const drop = (name: string) => new Promise<void>((ok, fail) => {
  const r = indexedDB.deleteDatabase(name);
  r.onsuccess = () => ok();
  r.onerror = () => fail(r.error);
  r.onblocked = () => fail(new Error('blocked'));
});
const jpg = (s: string) => new Blob([s], { type: 'image/jpeg' });
const probe = async (b: Blob) => ({ width: 40, height: 30, duration: 0, files: { thumb: jpg('t') }, checksum: await checksum(b) });
const asset = (id: string, memoryId: string, sum = id): MediaAsset => ({ id, memoryId, type: 'image', fileName: `${id}.jpg`, mimeType: 'image/jpeg', fileSize: 3, width: 4, height: 3, duration: 0, capturedAt: 0, checksum: sum, metadata: {} });

async function seedLegacy(n: number) {
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open('digital-memory', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('memories', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  const t = db.transaction('memories', 'readwrite');
  for (let i = 0; i < n; i++) t.objectStore('memories').put({ id: `old-${i}`, date: Date.UTC(2020 + i, 5, 1), title: `기억 ${i}`, story: `이야기 ${i}`, source: i ? 'file' : 'google', ...(i ? {} : { sourceId: 'g1' }), photo: jpg(`photo-${i}`), scene: { colors: [jpg('a')] } } as unknown as Memory);
  await new Promise((ok) => (t.oncomplete = ok));
  db.close();
}

beforeEach(async () => {
  await closeDb();
  await drop(DB_NAME);
  await drop('digital-memory');
  await repo.load();
});

describe('1.x 데이터 이전', () => {
  it('옛 DB 가 없으면 만들지 않고 끝낸다', async () => {
    expect(await migrateLegacy(probe)).toBeNull();
    expect((await indexedDB.databases()).map((d) => d.name)).toEqual([DB_NAME]);
  });
  it('개수와 내용, 사진 바이트가 그대로 옮겨지고 원래 DB 도 남는다', async () => {
    await seedLegacy(3);
    const r = (await migrateLegacy(probe))!;
    expect(r).toMatchObject({ legacy: 3, moved: 3, added: 3, verified: 3, failed: [] });
    await repo.load();
    expect(repo.memories.size).toBe(3);
    expect(repo.memories.get('old-0')).toMatchObject({ title: '기억 0', description: '이야기 0', source: 'google', sourceId: 'g1', capturedAt: Date.UTC(2020, 5, 1) });
    const a = repo.coverOf(repo.memories.get('old-2')!)!;
    expect(await (await repo.getFile(a.id, 'original'))!.text()).toBe('photo-2');
    expect(await legacyKeys()).toHaveLength(3);
  });
  it('다시 실행해도 겹치지 않고, 고친 내용을 덮어쓰지 않는다', async () => {
    await seedLegacy(2);
    await migrateLegacy(probe);
    await repo.load();
    await repo.edit('old-1', { title: '고친 제목' });
    await migrateLegacy(probe);
    await repo.load();
    expect(repo.memories.size).toBe(2);
    expect(repo.memories.get('old-1')!.title).toBe('고친 제목');
  });
  it('한 장이 실패해도 나머지는 옮기고, 다음에 그 장만 다시 시도한다', async () => {
    await seedLegacy(3);
    const bad = vi.fn(async (b: Blob) => {
      if ((await b.text()) === 'photo-1') throw new Error('깨진 사진');
      return probe(b);
    });
    expect(await migrateLegacy(bad)).toMatchObject({ moved: 2, failed: [{ id: 'old-1', why: '깨진 사진' }] });
    expect(await legacyKeys()).toHaveLength(3);
    expect(await migrateLegacy(probe)).toMatchObject({ moved: 3, added: 1, failed: [] });
    expect(bad).toHaveBeenCalledTimes(3);
  });
  it('완전히 지운 기억은 되살아나지 않고 옛 보관본에서도 사라진다', async () => {
    await seedLegacy(2);
    await migrateLegacy(probe);
    await repo.load();
    await repo.purge(['old-0']);
    expect(await legacyKeys()).toEqual(['old-1']);
    await migrateLegacy(probe);
    await repo.load();
    expect([...repo.memories.keys()]).toEqual(['old-1']);
    expect(await getMeta('legacy:old-0')).toBeTruthy();
  });
});

describe('저장소', () => {
  it('수정 이력에 이전 값을 남기고 달라지지 않은 저장은 남기지 않는다', async () => {
    const m = repo.blank({ title: 'A', tags: ['x'] });
    await repo.addMemory(m, []);
    await repo.edit(m.id, { title: 'B', tags: ['x'] });
    await repo.edit(m.id, { title: 'B' });
    await repo.load();
    expect(repo.memories.get(m.id)!.history).toMatchObject([{ before: { title: 'A' } }]);
    expect(Object.keys(repo.memories.get(m.id)!.history[0]!.before)).toEqual(['title']);
  });
  it('기억 저장이 중간에 실패하면 아무것도 남지 않는다', async () => {
    const m = repo.blank();
    await expect(repo.addMemory(m, [{ asset: { ...asset('a', m.id), id: undefined as unknown as string }, files: {} }])).rejects.toThrow();
    expect(repo.memories.size).toBe(0);
    await repo.load();
    expect(repo.memories.size).toBe(0);
  });
  it('휴지통은 30일이 지난 것만 비운다', async () => {
    const now = Date.now();
    const a = repo.blank({ deletedAt: now - 31 * 864e5 });
    const b = repo.blank({ deletedAt: now - 29 * 864e5 });
    await repo.putMemories([a, b]);
    await repo.purgeExpired(now);
    expect([...repo.memories.keys()]).toEqual([b.id]);
  });
});

describe('ZIP', () => {
  it('쓴 그대로 읽고 한글 이름과 빈 파일을 지킨다', async () => {
    const z = await readZip(await writeZip([{ name: '사진/바다.jpg', data: jpg('바다') }, { name: 'b', data: new Blob([]) }]));
    expect([...z.keys()]).toEqual(['사진/바다.jpg', 'b']);
    expect(await (await z.get('사진/바다.jpg')!.open()).text()).toBe('바다');
    expect(await crc32(new Blob(['123456789']))).toBe(0xcbf43926);
  });
  it('ZIP 이 아니거나 잘린 파일을 거절한다', async () => {
    await expect(readZip(new Blob(['x'.repeat(100)]))).rejects.toThrow('손상');
    const z = await writeZip([{ name: 'a', data: jpg('abc') }]);
    await expect(readZip(z.slice(0, z.size - 5))).rejects.toThrow('손상');
  });
});

describe('백업과 복원', () => {
  const seed = async () => {
    const a = repo.blank({ id: 'a', title: '제주', capturedAt: new Date(2024, 6, 1).getTime(), albums: ['여행'], mediaIds: ['pa'] });
    const b = repo.blank({ id: 'b', title: '생일', capturedAt: new Date(2023, 1, 1).getTime(), mediaIds: ['pb'] });
    await repo.addMemory(a, [{ asset: asset('pa', 'a'), files: { original: jpg('AAA'), thumb: jpg('t'), sphere: jpg('360') } }]);
    await repo.addMemory(b, [{ asset: asset('pb', 'b'), files: { original: jpg('BBB') } }]);
    await repo.putSpace({ id: 's', title: '방', description: '', fileFormat: 'ply', fileName: 'r.ply', fileSize: 3, relatedMemoryIds: ['a'], createdAt: 1 }, new Blob(['ply']));
  };
  const wipe = async () => {
    await closeDb();
    await drop(DB_NAME);
    await repo.load();
  };
  it('전체를 내보내고 빈 브라우저에서 그대로 되살린다', async () => {
    await seed();
    const { blob, counts } = await exportZip({});
    expect(counts).toEqual({ memories: 2, media: 2, spaces: 1 });
    await wipe();
    const p = await inspect(blob);
    expect(p).toMatchObject({ years: [2023, 2024] });
    expect(p.fresh).toHaveLength(2);
    await restore(p, 'merge');
    expect(repo.memories.get('a')).toMatchObject({ title: '제주', albums: ['여행'] });
    expect(await (await repo.getFile('pa', 'original'))!.text()).toBe('AAA');
    expect(await (await repo.getFile('pa', 'sphere'))!.text()).toBe('360');
    expect((await repo.getFile('pa', 'original'))!.type).toBe('image/jpeg');
    expect(await (await repo.spaceFile('s'))!.text()).toBe('ply');
    expect(await verifyStore()).toMatchObject({ media: 2, missing: [] });
  });
  it('연도와 앨범만 골라 내보낸다', async () => {
    await seed();
    expect((await exportZip({ year: 2023 })).counts).toEqual({ memories: 1, media: 1, spaces: 0 });
    expect((await exportZip({ album: '여행' })).counts).toEqual({ memories: 1, media: 1, spaces: 0 });
  });
  it('겹치는 기억은 건너뛰고, 원하면 더 새로운 내용으로 바꾼다', async () => {
    await seed();
    await repo.edit('a', { title: '백업한 제목' });
    const { blob } = await exportZip({});
    await repo.putMemories([{ ...repo.memories.get('a')!, title: '지금 제목', updatedAt: 1 }]);
    const p = await inspect(blob);
    expect(p.fresh).toHaveLength(0);
    expect(p.newer.map((m) => m.id)).toEqual(['a']);
    await restore(p, 'merge');
    expect(repo.memories.get('a')!.title).toBe('지금 제목');
    await restore(p, 'update');
    expect(repo.memories.get('a')!.title).toBe('백업한 제목');
    // 바뀌기 전 글은 이력에서 되돌릴 수 있다
    expect(repo.memories.get('a')!.history.at(-1)!.before).toEqual({ title: '지금 제목' });
    expect(repo.memories.size).toBe(2);
  });
  it('사진 바이트가 한 글자라도 바뀌면 거절하고 아무것도 넣지 않는다', async () => {
    await seed();
    const bytes = new Uint8Array(await (await exportZip({})).blob.arrayBuffer());
    const at = bytes.findIndex((_, i) => bytes[i] === 65 && bytes[i + 1] === 65 && bytes[i + 2] === 65);
    bytes[at] = 66;
    await wipe();
    await expect(inspect(new Blob([bytes]))).rejects.toThrow('손상된 파일');
    expect(repo.memories.size).toBe(0);
  });
  it('다른 ZIP 은 거절한다', async () => {
    await expect(inspect(await writeZip([{ name: 'a.txt', data: new Blob(['x']) }]))).rejects.toThrow('백업 파일이 아닙니다');
  });
});
