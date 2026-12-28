// 기억 묶음. 여행이나 행사처럼 이어진 기억을 모은다. 제안은 사용자가 받아들일 때만 묶음이 된다
import { explain, getMeta, setMeta } from '../data/db';
import { suggestGroups, spanTitle, type Suggestion } from '../data/moments';
import { active, allGroups, deleteGroup, groups, membersOf, memories, onChange, putGroup } from '../data/repo';
import type { MemoryGroup, MemoryRecord } from '../data/types';
import { button, confirm, dialog, fmtDate, h, toast } from './dom';
import { release, strip, tile } from './photo';
import type { View } from './view';

const REJECTED = 'groups:rejected';
const span = (l: MemoryRecord[]) => (l.length ? spanTitle(l[0]!.capturedAt, l.at(-1)!.capturedAt) : '');

/** 제목과 설명을 적는다. 그만두면 null */
async function askName(title: string, start: { title: string; description: string }): Promise<{ title: string; description: string } | null> {
  const name = h('input', { value: start.title, maxLength: 80, required: true });
  const note = h('textarea', { value: start.description, rows: 3 });
  const ok = await dialog(title, (close) => [h('form', { class: 'editform', onsubmit: (e: Event) => (e.preventDefault(), close('ok')) }, h('label', {}, '제목', name), h('label', {}, '설명', note), h('div', { class: 'row end' }, button('취소', () => close()), h('button', { class: 'btn primary' }, '저장')))]);
  return ok === 'ok' && name.value.trim() ? { title: name.value.trim(), description: note.value.trim() } : null;
}
async function make(memoryIds: string[], source: MemoryGroup['source'], start: { title: string; description: string }, ask = true): Promise<MemoryGroup | null> {
  const n = ask ? await askName('새 묶음', start) : start;
  if (!n) return null;
  const g: MemoryGroup = { id: crypto.randomUUID(), ...n, memoryIds, createdAt: Date.now(), updatedAt: Date.now(), source };
  await putGroup(g);
  return g;
}

/** 고른 기억을 새 묶음이나 있는 묶음에 넣는다. 넣었으면 true */
export async function addToGroup(ids: string[]): Promise<boolean> {
  const l = allGroups();
  const pick = !l.length ? 'new' : await dialog('묶음에 넣기', (close) => [h('div', { class: 'picklist' }, button('새 묶음 만들기', () => close('new'), 'primary'), ...l.map((g) => button(`${g.title} (${membersOf(g).length}개)`, () => close(g.id))))]);
  if (!pick) return false;
  try {
    const old = groups.get(pick);
    const list = ids.map((id) => memories.get(id)).filter((m): m is MemoryRecord => Boolean(m)).sort((a, b) => a.capturedAt - b.capturedAt);
    const g = old ? { ...old, memoryIds: [...new Set([...old.memoryIds, ...ids])], updatedAt: Date.now() } : await make(ids, 'user', { title: span(list), description: '' });
    if (!g) return false;
    if (old) await putGroup(g);
    toast(`${ids.length}개를 '${g.title}'에 넣었습니다.`, { action: ['보기', () => (location.hash = `#/group/${g.id}`)] });
    return true;
  } catch (e) {
    toast(`묶지 못했습니다: ${explain(e)}`);
    return false;
  }
}

export function groupsView(): View {
  const root = h('main', { class: 'sheet', tabIndex: -1 });
  let run = 0;
  async function draw() {
    const id = ++run;
    const rejected = (await getMeta<string[][]>(REJECTED).catch(() => undefined)) ?? [];
    if (id !== run) return;
    release(root);
    const l = allGroups();
    const tips = suggestGroups(active(), l, rejected);
    const accept = (s: Suggestion, ask: boolean) => void make(s.memoryIds, 'suggested', { title: s.title, description: '' }, ask).then((g) => g && toast('묶었습니다.', { action: ['보기', () => (location.hash = `#/group/${g.id}`)] })).catch((e) => toast(explain(e)));
    root.replaceChildren(
      h('h1', {}, '기억 묶음'),
      h('p', { class: 'mute' }, '여행이나 행사처럼 이어진 기억을 한데 모읍니다. 보관 모드나 타임라인에서 여러 개를 골라 묶을 수도 있습니다.'),
      ...(l.length ? l.map((g) => {
        const m = membersOf(g);
        return h('section', {}, h('h2', {}, h('a', { href: `#/group/${g.id}` }, g.title), h('small', {}, `기억 ${m.length}개`)), g.description && h('p', {}, g.description), strip(m.slice(0, 12)));
      }) : [h('p', { class: 'none' }, '아직 만든 묶음이 없습니다.')]),
      ...(tips.length ? [h('section', { class: 'tips' }, h('h2', {}, '이렇게 묶을까요?'), h('p', { class: 'mute' }, '찍은 시각이 이어진 기억을 찾은 제안입니다. 받아들이기 전에는 저장하지 않습니다.'), ...tips.map((s) => h('div', { class: 'tip' }, h('h3', {}, s.title), h('p', { class: 'mute' }, s.why.join(', ')), strip(s.memoryIds.slice(0, 12).map((x) => memories.get(x)!)),
        h('div', { class: 'row' }, button('이대로 묶기', () => accept(s, false)), button('제목을 고쳐 묶기', () => accept(s, true), 'quiet'), button('묶지 않기', () => void setMeta(REJECTED, [...rejected, s.memoryIds].slice(-200)).then(draw), 'link')))))] : []),
    );
  }
  let off = () => {};
  return { el: root, title: '기억 묶음', mounted: () => (void draw(), (off = onChange(() => void draw()))), destroy: () => (run++, off(), release(root)) };
}

export function groupView(id: string): View {
  const root = h('main', { class: 'sheet', tabIndex: -1 });
  let removing = false;
  function draw() {
    release(root);
    const g = groups.get(id);
    if (!g) return root.replaceChildren(h('h1', {}, '없는 묶음입니다'), h('p', {}, h('a', { href: '#/groups' }, '묶음 목록으로')));
    const l = membersOf(g);
    const change = (p: Partial<MemoryGroup>, text: string) => void putGroup({ ...g, ...p, updatedAt: Date.now() }).then(() => toast(text, { action: ['되돌리기', () => void putGroup(g)] })).catch((e) => toast(explain(e)));
    root.replaceChildren(
      h('p', { class: 'mute' }, h('a', { href: '#/groups' }, '기억 묶음')),
      h('h1', {}, g.title),
      h('p', { class: 'mute' }, [span(l), `기억 ${l.length}개`].filter(Boolean).join(', ')),
      h('p', {}, g.description),
      h('div', { class: 'row acts' },
        button('제목과 설명 고치기', () => void askName('묶음 고치기', g).then((n) => n && change(n, '고쳤습니다.')), 'quiet'),
        l.length > 0 && button(removing ? '빼기 끝' : '기억 빼기', () => ((removing = !removing), draw()), 'quiet'),
        button('묶음 풀기', () => void confirm('묶음 풀기', '묶음만 없어지고 안에 있던 기억과 사진은 그대로 남습니다.', '묶음 풀기').then(async (ok) => { if (ok) { await deleteGroup(id); location.hash = '#/groups'; } }), 'quiet')),
      h('div', { class: 'hits' }, l.map((m) => h('div', { class: 'hit' }, tile(m, { caption: h('span', {}, m.title && h('b', {}, m.title), h('small', {}, fmtDate(m.capturedAt))) }), removing && button('빼기', () => change({ memoryIds: g.memoryIds.filter((x) => x !== m.id) }, '묶음에서 뺐습니다. 기억은 그대로입니다.'), 'quiet')))),
    );
  }
  let off = () => {};
  return { el: root, title: groups.get(id)?.title ?? '기억 묶음', mounted: () => (draw(), (off = onChange(draw))), destroy: () => (off(), release(root)) };
}
