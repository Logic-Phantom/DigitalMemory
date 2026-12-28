// 주변 그리기를 앱에 잇는다. 어느 화면에 있든 뒤에서 한 장씩 그린다.
import { DrawError, Drawing, PAINTER, quota } from '../ai/surround';
import { Queue, type Turn } from '../ai/queue';
import { explain } from '../data/db';
import { bestFile, coverOf, getFile, memories, provenance, putDerived, putSphere } from '../data/repo';
import { autoDraw } from '../data/settings';
import { awake, toast } from './dom';
import { nameOf } from './photo';

const KEY = 'dm.draw';
/** 하다 만 그림. 메모리를 많이 써서 하나만 둔다 */
let held: { id: string; d: Drawing } | null = null;
let timer = 0;
const photoOf = (id: string) => {
  const m = memories.get(id);
  const a = m && !m.deletedAt ? coverOf(m) : undefined;
  return a?.type === 'image' ? a : undefined;
};
export const begun = (id: string) => held?.id === id;

export const queue = new Queue({
  load: () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Turn[];
    } catch {
      return [];
    }
  },
  save: (l) => (l.length ? localStorage.setItem(KEY, JSON.stringify(l)) : localStorage.removeItem(KEY)),
  needed: async (id) => {
    const a = photoOf(id);
    return Boolean(a && !(await getFile(a.id, 'sphere')));
  },
  left: async () => (await quota()).photos,
  begun,
  draw: (id, step) =>
    awake((async () => {
      const a = photoOf(id)!;
      if (held?.id !== id) {
        const file = await bestFile(a, 'view');
        const b = await createImageBitmap(file);
        held = { id, d: new Drawing(file, b.width / b.height) };
        b.close();
      }
      const out = await held.d.run((n, all) => step(`주변을 그리는 중 ${n + 1}/${all}`), () => photoOf(id)?.id !== a.id);
      held = null;
      if (!out || photoOf(id)?.id !== a.id) return false;
      await putSphere(a, out, PAINTER);
      return true;
    })()),
  done: (id) => {
    if (location.hash === `#/in/${id}`) return;
    const m = memories.get(id);
    toast(`${m ? nameOf(m) : '사진'}의 주변을 그렸습니다.`, { action: ['들어가기', () => (location.hash = `#/in/${id}`)] });
  },
  failed: (id, e) => {
    const a = photoOf(id);
    // 실패도 적어 두어 상세 화면에서 이 사진만 다시 그릴 수 있게 한다
    if (a) void putDerived([provenance('sphere', a, PAINTER, { generationStatus: 'failed', error: explain(e) })]).catch(() => {});
    toast(e instanceof DrawError ? e.message : `주변을 그리지 못했습니다: ${explain(e)}`);
  },
  later: (when) => {
    clearTimeout(timer);
    // 무료 한도는 UTC 0시에 다시 찬다
    timer = window.setTimeout(start, when === 'soon' ? 5 * 60_000 : 864e5 - (Date.now() % 864e5) + 60_000);
  },
});
/** 탭을 여러 개 열어도 한 탭만 그린다. 그리던 탭을 닫으면 다른 탭이 이어받는다 */
let lined = false;
export function start() {
  if (!queue.size || lined) return;
  lined = true;
  const job = () => queue.run().finally(() => (lined = false));
  void ('locks' in navigator ? navigator.locks.request('dm.draw', job) : job());
}
const push = (ids: string[], first: boolean) => {
  queue.put(ids, first);
  start();
};
/** 새로 담은 사진. 설정에서 껐으면 그리지 않는다 */
export function drawNew(ids: string[]) {
  const l = ids.filter(photoOf);
  if (!autoDraw() || !l.length) return false;
  push(l, false);
  return true;
}
/** 직접 누른 사진은 먼저 그린다 */
export const drawNow = (id: string) => push([id], true);
addEventListener('storage', (e) => e.key === KEY && queue.tell());
