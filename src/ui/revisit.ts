// 다시 보는 기억
import { dayNumber, pickDaily } from '../data/daily';
import { active, onChange } from '../data/repo';
import { lookBack } from '../data/moments';
import { showPlace } from '../data/settings';
import { revisit } from '../data/search';
import type { MemoryRecord } from '../data/types';
import { fmtDate, h } from './dom';
import { release, strip } from './photo';
import type { View } from './view';

const ago = (m: MemoryRecord) => `${new Date().getFullYear() - new Date(m.capturedAt).getFullYear()}년 전`;

export function onThisDayBanner(all: MemoryRecord[]): HTMLElement | null {
  const l = revisit(all).onThisDay;
  if (!l.length) return null;
  const d = new Date();
  return h('section', { class: 'recent' }, h('h2', { class: 'small' }, `${d.getMonth() + 1}월 ${d.getDate()}일, 지난 해들의 오늘`), strip(l, (m) => `${ago(m)}${m.title ? `, ${m.title}` : ''}`));
}

export function revisitView(): View {
  const root = h('main', { class: 'sheet revisit', tabIndex: -1 });
  function draw() {
    release(root);
    const all = active();
    if (!all.length) return root.replaceChildren(h('h1', {}, '다시 보기'), h('p', { class: 'none' }, '사진을 담으면 오늘 날짜의 지난 기억, 1년 전 기억, 오래 열지 않은 기억을 여기서 다시 만납니다.'));
    const r = revisit(all);
    const n = Number(localStorage.getItem('dm.daily') ?? '10');
    const today = pickDaily(all, n, dayNumber());
    const seen = new Set([...r.onThisDay, ...today.slice(0, 40), ...r.yearAgo.slice(0, 24), ...r.threeYearsAgo.slice(0, 24)].map((m) => m.id));
    const back = lookBack(all, new Date(), dayNumber(), (l, k) => pickDaily(l, k, dayNumber()), seen);
    const sec = (title: string, list: MemoryRecord[], none: string, cap?: (m: MemoryRecord) => string) => h('section', {}, h('h2', {}, title), list.length ? strip(list.slice(0, 24), cap) : h('p', { class: 'mute' }, none));
    root.replaceChildren(...([
      h('div', { class: 'headrow' }, h('h1', {}, '다시 보기'), h('div', { class: 'row' }, h('a', { class: 'btn quiet', href: '#/groups' }, '기억 묶음'), showPlace() && h('a', { class: 'btn quiet', href: '#/places' }, '장소'))),
      sec('지난 해들의 오늘', r.onThisDay, '오늘 날짜에 찍은 지난 기억이 없습니다.', (m) => `${ago(m)}, ${fmtDate(m.capturedAt)}`),
      h('section', {}, h('div', { class: 'headrow' }, h('h2', {}, '오늘의 기억'), h('select', { 'aria-label': '오늘 볼 장수', onchange: (e: Event) => (localStorage.setItem('dm.daily', (e.target as HTMLSelectElement).value), draw()) }, [5, 10, 20].map((x) => h('option', { value: String(x), selected: n === x }, `${x}장`)), h('option', { value: '0', selected: n === 0 }, '모두')), h('a', { class: 'btn', href: '#/walk' }, '입체로 걷기')),
        h('p', { class: 'mute' }, '담아 둔 사진에서 날마다 다른 사진을 고릅니다. 한 번씩 다 나온 뒤에 순서를 새로 섞습니다.'), strip(today.slice(0, 40))),
      sec('1년 전 이맘때', r.yearAgo, '1년 전 이맘때(앞뒤 일주일) 찍은 기억이 없습니다.'),
      sec('3년 전 이맘때', r.threeYearsAgo, '3년 전 이맘때(앞뒤 일주일) 찍은 기억이 없습니다.'),
      back.season.list.length > 0 && sec(`지난 해들의 ${back.season.name}`, back.season.list, ''),
      showPlace() && back.place && h('section', {}, h('div', { class: 'headrow' }, h('h2', {}, `오늘의 장소, ${back.place.name}`), h('a', { class: 'btn quiet', href: `#/place/${encodeURIComponent(back.place.name)}` }, '그때와 지금')), strip(back.place.list)),
      back.album && sec(`오늘의 앨범, ${back.album.name}`, back.album.list, ''),
      showPlace() && h('section', {}, h('h2', {}, '최근에 기록한 곳'), r.recentPlaces.length ? h('ul', { class: 'places' }, r.recentPlaces.slice(0, 12).map((p) => h('li', {}, h('a', { class: 'btn quiet', href: `#/place/${encodeURIComponent(p.place)}` }, p.place), h('span', { class: 'mute' }, `${p.days}일, 기억 ${p.memories.length}개`)))) : h('p', { class: 'mute' }, '최근 석 달 동안 장소를 적은 기억이 없습니다.')),
      sec('오래 열지 않은 기억', r.unopened, '담은 지 한 달이 지난 뒤부터 오래 열지 않은 기억을 골라 줍니다.', (m) => (m.viewedAt ? `${fmtDate(m.viewedAt)}에 마지막으로 봄` : '아직 열어 보지 않음')),
    ].filter(Boolean) as Node[]));
  }
  let off = () => {};
  return { el: root, title: '다시 보기', mounted: () => (draw(), (off = onChange(draw))), destroy: () => (off(), release(root)) };
}
