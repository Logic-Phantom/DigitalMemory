// 파일 → 저장할 수 있는 형태. 화면과 구글 포토 가져오기가 함께 쓴다.
import { checksum, probe, takenInfo, typeOf, type Taken } from './process';
import { ensureRoom } from './storage';
import { addMemory, attach, blank, findByChecksum, memories, type Files } from './repo';
import type { MediaAsset, MediaType, MemoryRecord } from './types';

export interface Prepared {
  type: MediaType;
  file: Blob;
  name: string;
  taken: Taken;
  asset: Omit<MediaAsset, 'memoryId'>;
  files: Files;
  /** 이미 저장된 같은 파일 */
  duplicateOf?: MemoryRecord;
}

/** 저장하지 않고 읽기만 한다 */
export async function prepare(file: Blob, name = file instanceof File ? file.name : ''): Promise<Prepared> {
  const type = typeOf({ type: file.type, name });
  if (!type) throw new Error('사진·영상·음성 파일이 아닙니다');
  const [sum, p, taken] = await Promise.all([checksum(file), probe(file, type), takenInfo(file, type, file instanceof File ? file.lastModified : Date.now())]);
  const dup = findByChecksum(sum);
  const { files, ...size } = p;
  return {
    type, file, name, taken, files: { original: file, ...files },
    asset: { id: crypto.randomUUID(), type, fileName: name || `${type}-${Date.now()}`, mimeType: file.type, fileSize: file.size, capturedAt: taken.capturedAt, checksum: sum, metadata: taken.metadata, ...size },
    ...(dup && memories.get(dup.memoryId) ? { duplicateOf: memories.get(dup.memoryId)! } : {}),
  };
}

const bytes = (ps: Prepared[]) => ps.reduce((n, p) => n + Object.values(p.files).reduce((a, b) => a + (b?.size ?? 0), 0), 0);

export async function saveNew(ps: Prepared[], patch: Partial<MemoryRecord> = {}): Promise<MemoryRecord> {
  await ensureRoom(bytes(ps));
  // 음성보다 사진이 찍힌 날을 기억의 날짜로 삼는다
  const lead = ps.find((p) => p.type !== 'audio') ?? ps[0]!;
  const { capturedAt, dateSource, latitude, longitude } = lead.taken;
  const m = blank({ capturedAt, dateSource, ...(latitude !== undefined ? { latitude, longitude: longitude! } : {}), ...patch, mediaIds: ps.map((p) => p.asset.id) });
  await addMemory(m, ps.map((p) => ({ asset: { ...p.asset, memoryId: m.id }, files: p.files })));
  return m;
}
export async function attachTo(memoryId: string, ps: Prepared[]) {
  await ensureRoom(bytes(ps));
  await attach(memoryId, ps.map((p) => ({ asset: { ...p.asset, memoryId }, files: p.files })));
}
