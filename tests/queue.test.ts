// 주변 그리기 차례표: 한 장씩, 한도 안에서, 저절로 되풀이하지 않는가
import { describe, expect, it, vi } from 'vitest';
import { Queue, type Deps, type Turn } from '../src/ai/queue';

function setup(photos = 5) {
  let list: Turn[] = [];
  const got = new Set<string>();
  const d = {
    load: () => list, save: (l: Turn[]) => void (list = l), needed: vi.fn(async (id: string) => !got.has(id) && id !== 'gone'), left: vi.fn(async () => photos), begun: vi.fn((_: string) => false),
    draw: vi.fn(async (id: string, _s: (t: string) => void) => { photos--; got.add(id); return true; }), done: vi.fn(), failed: vi.fn(), later: vi.fn(),
  } satisfies Deps;
  return { d, q: new Queue(d), ids: () => list.map((t) => t.id), set: (l: Turn[]) => void (list = l), refill: () => void (photos = 5) };
}
const err = (code: string) => Object.assign(new Error(code), { code });

describe('차례표', () => {
  it('한도까지 차례로 그리고 나머지는 다음 날 잇는다', async () => {
    const { d, q, ids, refill } = setup(2);
    q.put(['a', 'gone', 'b', 'c', 'a']);
    await Promise.all([q.run(), q.run()]);
    expect(d.done.mock.calls.flat()).toEqual(['a', 'b']);
    expect(ids()).toEqual(['c']);
    expect(d.later).toHaveBeenCalledWith('tomorrow');
    expect(q.state('c')).toContain('내일');
    refill();
    await q.run();
    expect(ids()).toEqual([]);
    expect(d.draw).toHaveBeenCalledTimes(3);
  });
  it('실패한 사진은 저절로 다시 그리지 않고 다음 사진으로 넘어간다', async () => {
    const { d, q, ids } = setup();
    d.draw.mockRejectedValueOnce(err('draw_failed'));
    q.put(['a', 'b']);
    await q.run();
    expect(d.failed).toHaveBeenCalledTimes(1);
    expect(d.done.mock.calls.flat()).toEqual(['b']);
    expect(ids()).toEqual([]);
  });
  it('도중에 한도가 끝나면 남겨 두고, 연결이 끊기면 한도를 쓰지 않고 기다린다', async () => {
    const { d, q, ids } = setup();
    d.draw.mockRejectedValueOnce(err('daily_limit'));
    q.put(['a']);
    await q.run();
    expect(d.load()).toEqual([{ id: 'a', tries: 0 }]);
    d.left.mockRejectedValueOnce(err('offline'));
    await q.run();
    expect(d.later).toHaveBeenLastCalledWith('soon');
    expect(ids()).toEqual(['a']);
  });
  it('그리다 닫힌 일이 두 번이면 그만둔다', async () => {
    const { d, q, set, ids } = setup();
    set([{ id: 'a', tries: 2 }]);
    await q.run();
    expect(d.draw).not.toHaveBeenCalled();
    expect(ids()).toEqual([]);
  });
  it('직접 누른 사진을 먼저 그리고, 잠기면 나머지를 부르지 않는다', async () => {
    const { d, q, ids } = setup();
    q.put(['a', 'b']);
    q.put(['b'], true);
    expect(ids()).toEqual(['b', 'a']);
    d.left.mockRejectedValueOnce(err('locked'));
    await q.run();
    expect(d.draw).not.toHaveBeenCalled();
    expect(ids()).toEqual(['a']);
  });
});
