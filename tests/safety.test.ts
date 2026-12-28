// 출처, 저장 구조 올리기, 복원 방식, 잠긴 백업
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportZip, inspect, restore } from '../src/data/backup';
import { isLocked, lock, unlock } from '../src/data/crypt';
import { closeDb, DB_NAME } from '../src/data/db';
import { checksum } from '../src/data/process';
import * as repo from '../src/data/repo';
import { breakdown, dropOldViews } from '../src/data/storage';
import type { MediaAsset } from '../src/data/types';
import { readZip, writeZip } from '../src/data/zip';

const drop = () => new Promise<void>((ok, fail) => {
  const r = indexedDB.deleteDatabase(DB_NAME);
  r.onsuccess = () => ok();
  r.onerror = r.onblocked = () => fail(new Error('지우지 못함'));
});
const jpg = (s: string) => new Blob([s], { type: 'image/jpeg' });
const by = { modelId: 'm', modelVersion: '1' };
async function add(id: string, body: string, more: Partial<repo.Files> = {}, mimeType = 'image/jpeg') {
  const a: MediaAsset = { id: `p${id}`, memoryId: id, type: 'image', fileName: `${id}.jpg`, mimeType, fileSize: body.length, width: 4, height: 3, duration: 0, capturedAt: 0, checksum: await checksum(jpg(body)), metadata: {} };
  await repo.addMemory(repo.blank({ id, title: id, mediaIds: [a.id] }), [{ asset: a, files: { original: jpg(body), ...more } }]);
  return a;
}
const text = async (id: string, kind: 'original' | 'sphere' | 'view' = 'original') => (await repo.getFile(id, kind))?.text();
const wipe = async () => {
  await closeDb();
  await drop();
  await repo.load();
};
beforeEach(wipe);

describe('AI 결과의 출처', () => {
  it('그린 풍경을 지워도 원본과 이야기는 그대로다', async () => {
    const a = await add('a', 'AAA');
    await repo.edit('a', { description: '직접 쓴 글' });
    await repo.putSphere(a, jpg('360'), by);
    expect(repo.derivedOf('pa', 'sphere')).toMatchObject({ provenanceType: 'generated', verificationStatus: 'unverified', modelId: 'm', sourceAssetId: 'pa' });
    await repo.deleteSphere('pa');
    await repo.load();
    expect([await text('pa'), await text('pa', 'sphere'), repo.derived.size, repo.memories.get('a')!.description]).toEqual(['AAA', undefined, 0, '직접 쓴 글']);
  });
  it('받아 적은 글을 사람이 고치면 고친 글로 표시한다', async () => {
    await add('a', 'AAA');
    await repo.putTranscript('pa', '안녕', by);
    expect(repo.derivedOf('pa', 'transcript')!.verificationStatus).toBe('unverified');
    await repo.putTranscript('pa', '안녕하세요');
    expect(repo.derivedOf('pa', 'transcript')).toMatchObject({ verificationStatus: 'edited', modelId: 'm' });
  });
  it('대표 사진을 지우면 그 사진의 깊이를 다음 사진에 쓰지 않는다', async () => {
    await add('a', 'AAA');
    await repo.putWalk('a', { maps: jpg('d'), colors: [] } as never);
    await repo.removeMedia('pa');
    expect(await repo.getWalk('a')).toBeUndefined();
  });
});

it('저장 구조 1 에서 2 로 올려도 기억과 파일이 그대로다', async () => {
  await closeDb();
  await drop();
  const old = await new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onerror = () => fail(r.error);
    r.onupgradeneeded = () => {
      for (const n of ['memories', 'media', 'spaces', 'vectors']) r.result.createObjectStore(n, { keyPath: 'id' });
      r.result.createObjectStore('files');
      r.result.createObjectStore('walks');
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => ok(r.result);
  });
  const t = old.transaction(['memories', 'media', 'files'], 'readwrite');
  t.objectStore('memories').put(repo.blank({ id: 'v1', title: '옛 기억', mediaIds: ['x'] }));
  t.objectStore('media').put({ id: 'x', memoryId: 'v1', type: 'image', transcript: '' });
  t.objectStore('files').put(jpg('OLD'), 'x/original');
  t.objectStore('files').put(jpg('360'), 'x/sphere');
  await new Promise((ok) => (t.oncomplete = ok));
  old.close();
  await repo.load();
  expect([repo.memories.get('v1')!.title, await text('x')]).toEqual(['옛 기억', 'OLD']);
  expect(await repo.backfillDerived()).toBe(1);
  expect(await repo.backfillDerived()).toBe(0);
  expect(repo.derivedOf('x', 'sphere')).toMatchObject({ provenanceType: 'generated', modelId: '' });
});

describe('복원', () => {
  it('묶음과 출처까지 되살리고, AI 결과를 빼고 백업할 수도 있다', async () => {
    const a = await add('a', 'AAA');
    await repo.putSphere(a, jpg('360'), by);
    await repo.putGroup({ id: 'g', title: '여행', description: '', memoryIds: ['a'], createdAt: 1, updatedAt: 1, source: 'user' });
    const [full, bare] = [(await exportZip({})).blob, (await exportZip({}, undefined, { ai: false })).blob];
    await wipe();
    expect(await restore(await inspect(full), 'merge')).toMatchObject({ added: 1, groups: 1, verified: 1 });
    expect([await text('pa', 'sphere'), repo.derivedOf('pa', 'sphere')?.modelId, repo.groups.get('g')?.memoryIds]).toEqual(['360', 'm', ['a']]);
    await wipe();
    await restore(await inspect(bare), 'merge');
    expect([await text('pa'), await text('pa', 'sphere'), repo.derived.size]).toEqual(['AAA', undefined, 0]);
  });
  it('백업에 맞추면 백업에 없는 기억은 지우지 않고 휴지통으로 옮긴다', async () => {
    await add('a', 'AAA');
    const { blob } = await exportZip({});
    await add('b', 'BBB');
    await repo.edit('a', { title: '나중 제목' });
    expect(await restore(await inspect(blob), 'replace')).toMatchObject({ updated: 1, binned: 1 });
    expect(repo.memories.get('a')!.title).toBe('a');
    expect(repo.memories.get('b')!.deletedAt).toBeTruthy();
    expect(await text('pb')).toBe('BBB');
  });
  it('도중에 실패해도 지금 있던 기억은 그대로고, 다시 하면 이어진다', async () => {
    await add('a', 'AAA');
    await add('b', 'BBB');
    const { blob } = await exportZip({});
    await wipe();
    await add('mine', 'MINE');
    const p = await inspect(blob);
    const broken = [...p.files].map(([k, f]): [string, typeof f] => [k, k.includes('b.jpg') || k.includes('pb') ? { ...f, open: vi.fn(async () => { throw new Error('끊김'); }) } : f]);
    await expect(restore({ ...p, files: new Map(broken) }, 'replace')).rejects.toThrow('끊김');
    expect(repo.memories.get('mine')!.deletedAt).toBeUndefined();
    await restore(await inspect(blob), 'merge');
    expect([await text('pa'), await text('pb'), await text('pmine')]).toEqual(['AAA', 'BBB', 'MINE']);
  });
  it('이미 있는 원본은 백업이 덮어쓰지 않는다', async () => {
    await add('a', 'AAA');
    const p = await inspect((await exportZip({})).blob);
    const open = vi.fn();
    await restore({ ...p, files: new Map([...p.files].map(([k, f]) => [k, { ...f, open }])) }, 'replace');
    expect(open).not.toHaveBeenCalled();
  });
  it('버전 1 백업도 읽는다', async () => {
    await add('a', 'AAA');
    const z = await readZip((await exportZip({})).blob);
    const entries = await Promise.all([...z].map(async ([name, f]) => {
      const b = await f.open();
      if (!name.endsWith('.json')) return { name, data: b };
      const j = JSON.parse(await b.text());
      if (!j.format) return { name, data: b };
      for (const k of ['schema', 'ai', 'groups', 'derived']) delete j[k];
      return { name, data: new Blob([JSON.stringify({ ...j, version: 1 })]) };
    }));
    await wipe();
    expect(await restore(await inspect(await writeZip(entries)), 'merge')).toMatchObject({ added: 1, groups: 0 });
  });
  it('저장된 원본이 담을 때와 다르면 백업을 멈추고 알린다', async () => {
    const a = await add('a', 'AAA');
    await repo.addMemory(repo.memories.get('a')!, [{ asset: a, files: { original: jpg('AXA') } }]);
    await expect(exportZip({})).rejects.toThrow('담을 때와 달라');
  });
});

describe('잠긴 백업', () => {
  const big = new Blob([new Uint8Array(4 * 1024 * 1024 + 77).fill(7)]);
  it('맞는 암호로만 열리고 내용이 같다', async () => {
    const b = await lock(big, '비밀번호 여덟자', undefined, 1000);
    expect([await isLocked(b), await isLocked(big)]).toEqual([true, false]);
    expect(new Uint8Array(await (await unlock(b, '비밀번호 여덟자')).arrayBuffer())).toEqual(new Uint8Array(await big.arrayBuffer()));
    await expect(unlock(b, '비밀번호 아홉자')).rejects.toThrow('암호가 맞지 않거나');
  });
  it('잘리거나 바뀐 파일은 열지 않는다', async () => {
    const b = await lock(big, 'password-1', undefined, 1000);
    const chunk = 4 * 1024 * 1024 + 16;
    await expect(unlock(b.slice(0, 33 + chunk), 'password-1')).rejects.toThrow('손상');
    const x = new Uint8Array(await b.arrayBuffer());
    x[x.length - 1]! ^= 1;
    await expect(unlock(new Blob([x]), 'password-1')).rejects.toThrow('손상');
    await expect(lock(big, 'short')).rejects.toThrow('8자 이상');
  });
});

describe('저장 공간', () => {
  it('종류와 휴지통 몫을 나눠 센다', async () => {
    const a = await add('a', 'AAAA', { thumb: jpg('t'), view: jpg('vv') });
    await repo.putSphere(a, jpg('360'), by);
    await repo.putMemories([{ ...repo.memories.get('a')!, deletedAt: 1 }]);
    expect(await breakdown()).toEqual({ original: 4, cache: 3, ai: 3, spaces: 0, trash: 10 });
  });
  it('오래된 화면용 사진만 지우고, 원본이 없거나 브라우저가 못 여는 형식은 남긴다', async () => {
    await add('a', 'AAA', { view: jpg('v') });
    await add('h', 'HHH', { view: jpg('v') }, 'image/heic');
    await add('n', 'NNN', { view: jpg('v') });
    expect((await dropOldViews()).count).toBe(0);
    const later = Date.now() + 200 * 864e5;
    await repo.putMemories([{ ...repo.memories.get('n')!, viewedAt: later }]);
    expect(await dropOldViews(180, later)).toEqual({ count: 1, bytes: 1 });
    expect([await text('pa', 'view'), await text('pa'), await text('ph', 'view'), await text('pn', 'view')]).toEqual([undefined, 'AAA', 'v', 'v']);
  });
});
