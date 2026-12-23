// 1.x 기억 옮기기를 화면에 알린다
import { explain } from '../data/db';
import { migrateLegacy } from '../data/migrate';
import { checksum, probeImage } from '../data/process';
import { load } from '../data/repo';
import { awake, toast } from './dom';

export async function runMigration(): Promise<void> {
  try {
    const r = await awake(migrateLegacy(async (b) => {
      // 썸네일을 못 만드는 사진도 원본은 옮긴다
      const p = await probeImage(b).catch(() => ({ width: 0, height: 0, duration: 0, files: {} }));
      return { ...p, checksum: await checksum(b) };
    }, (d, t) => toast(`이전 버전의 기억을 옮기는 중 ${d}/${t}. 원래 기억은 그대로 둡니다.`, { stay: true })));
    if (!r) return;
    if (r.failed.length) toast(`이전 기억 ${r.legacy}개 중 ${r.failed.length}개를 옮기지 못했습니다. 원래 기억은 그대로 있으며 다음에 다시 시도합니다. ${r.failed[0]!.why}`, { stay: true });
    else if (r.added) toast(`이전 버전의 기억 ${r.added}개를 모두 옮겼습니다.`);
    if (r.added) await load();
  } catch (e) {
    console.error('[digital-memory] 이전 실패', e);
    toast(`이전 버전의 기억을 읽지 못했습니다. 원래 기억은 그대로 있습니다. ${explain(e)}`);
  }
}
