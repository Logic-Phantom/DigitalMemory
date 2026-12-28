// 장소로 찾아보기와, 같은 장소의 과거와 현재. 지도 타일을 받으려면 위치가 밖으로 나가므로 지도 대신 목록으로 보여 준다
import { group } from '../data/group';
import { nearestPlace } from '../data/places';
import { active, coverOf, onChange } from '../data/repo';
import { countPlaces } from '../data/search';
import { showPlace } from '../data/settings';
import type { MemoryRecord } from '../data/types';
import { button, fmtDate, h, iconButton } from './dom';
import { nameOf, photo, release, strip } from './photo';
import type { View } from './view';

const yearOf = (m: MemoryRecord) => new Date(m.capturedAt).getFullYear();
const hidden = () => h('p', { class: 'none' }, '장소 표시를 꺼 두었습니다. 보관함에서 켤 수 있습니다.');

export function placesView(): View {
  const root = h('main', { class: 'sheet', tabIndex: -1 });
  let query = '';
  function draw() {
    release(root);
    if (!showPlace()) return root.replaceChildren(h('h1', {}, '장소'), hidden());
    const all = active();
    const named = countPlaces(all);
    // 좌표만 있는 사진은 가까운 지역 이름을 붙여 보이되 추정이라고 밝힌다
    const guess = [...group(all.filter((m) => !m.location && m.latitude !== undefined), (m) => nearestPlace(m.latitude!, m.longitude!) ?? '알 수 없는 지역')].sort((a, b) => b[1].length - a[1].length);
    const blank = all.filter((m) => !m.location && m.latitude === undefined);
    const list = h('ul', { class: 'places' });
    const fill = () => {
      const l = named.filter((p) => p.place.toLowerCase().includes(query.trim().toLowerCase()));
      list.replaceChildren(...(l.length ? l.slice(0, 200).map((p) => h('li', {}, h('a', { class: 'btn quiet', href: `#/place/${encodeURIComponent(p.place)}` }, p.place), h('span', { class: 'mute' }, `기억 ${p.memories.length}개, ${p.visits ? `위치 정보로 확인된 날 ${p.visits}일` : '위치 정보 없음'}`))) : [h('li', { class: 'mute' }, '맞는 장소가 없습니다.')]));
    };
    fill();
    root.replaceChildren(...([
      h('h1', {}, '장소'),
      h('section', {}, h('div', { class: 'headrow' }, h('h2', {}, '적어 둔 장소', h('small', {}, `${named.length}곳`)), named.length > 8 && h('input', { type: 'search', class: 'narrow', placeholder: '장소 찾기', 'aria-label': '장소 찾기', value: query, oninput: (e: Event) => ((query = (e.target as HTMLInputElement).value), fill()) })), named.length ? list : h('p', { class: 'mute' }, '장소를 적은 기억이 없습니다.')),
      guess.length > 0 && h('section', {}, h('h2', {}, '위치 정보로 추정한 지역'), h('p', { class: 'mute' }, '사진의 좌표에서 가장 가까운 지역 이름입니다. 정확하지 않을 수 있으며, 기억을 열어 맞는지 확인하면 장소로 저장됩니다.'), ...guess.slice(0, 12).map(([name, l]) => h('div', {}, h('h3', {}, `${name} 근처 (추정)`, h('small', { class: 'mute' }, ` ${l.length}개`)), strip(l.slice(0, 16))))),
      blank.length > 0 && h('section', {}, h('h2', {}, '위치를 알 수 없는 기억', h('small', {}, `${blank.length}개`)), h('p', { class: 'mute' }, '사진에 위치 정보가 없고 장소도 적지 않았습니다.'), strip(blank.slice(0, 24))),
    ].filter(Boolean) as Node[]));
  }
  let off = () => {};
  return { el: root, title: '장소', mounted: () => (draw(), (off = onChange(draw))), destroy: () => (off(), release(root)) };
}

/** 두 해를 나란히 놓고 견준다 */
function compare(list: MemoryRecord[], years: number[]): HTMLElement {
  const side = (label: string, start: number) => {
    let year = start;
    let at = 0;
    const box = h('div', { class: 'then' });
    const pick = h('select', { 'aria-label': label, onchange: () => ((year = Number(pick.value)), (at = 0), show()) }, years.map((y) => h('option', { value: String(y), selected: y === start }, `${y}년`)));
    const frame = h('a', { class: 'tile' });
    const text = h('p', { class: 'mute' });
    const nav = h('div', { class: 'row' }, iconButton('prev', '앞 사진', () => (at--, show())), iconButton('next', '다음 사진', () => (at++, show())), text);
    function show() {
      const l = list.filter((m) => yearOf(m) === year);
      at = (at + l.length) % l.length;
      const m = l[at]!;
      release(frame);
      frame.href = `#/m/${m.id}`;
      frame.dataset.id = m.id;
      frame.replaceChildren(photo(coverOf(m)!, nameOf(m), 'view'));
      text.textContent = `${fmtDate(m.capturedAt)}${m.title ? `, ${m.title}` : ''} (${at + 1}/${l.length})`;
    }
    show();
    box.append(pick, frame, nav);
    return box;
  };
  return h('div', { class: 'compare' }, side('왼쪽에 볼 해', years[0]!), side('오른쪽에 볼 해', years.at(-1)!));
}

export function placeView(place: string): View {
  const root = h('main', { class: 'sheet', tabIndex: -1 });
  function draw() {
    release(root);
    if (!showPlace()) return root.replaceChildren(h('h1', {}, '장소'), hidden());
    const l = active().filter((m) => m.location === place).sort((a, b) => a.capturedAt - b.capturedAt);
    if (!l.length) return root.replaceChildren(h('h1', {}, place || '장소'), h('p', { class: 'none' }, '이 장소를 적은 기억이 없습니다.'), h('p', {}, h('a', { href: '#/places' }, '장소 목록으로')));
    const pics = l.filter((m) => coverOf(m)?.type === 'image');
    const years = [...new Set(pics.map(yearOf))];
    const gps = l.filter((m) => m.latitude !== undefined).length;
    root.replaceChildren(...([
      h('p', { class: 'mute' }, h('a', { href: '#/places' }, '장소')),
      h('h1', {}, place),
      h('p', { class: 'mute' }, `기억 ${l.length}개. ${gps ? `${gps}개는 사진의 위치 정보가 있고, ` : ''}${l.length - gps}개는 장소만 적혀 있습니다.`),
      years.length > 1 && h('section', {}, h('h2', {}, '그때와 지금'), compare(pics, years)),
      ...[...group(l, yearOf)].reverse().map(([y, x]) => h('section', {}, h('h2', {}, `${y}년`, h('small', {}, `기억 ${x.length}개`)), strip(x.slice(0, 40)))),
      h('div', { class: 'row' }, button('이 장소로 찾기', () => (location.hash = `#/search/${encodeURIComponent(place)}`), 'quiet')),
    ].filter(Boolean) as Node[]));
  }
  let off = () => {};
  return { el: root, title: place || '장소', mounted: () => (draw(), (off = onChange(draw))), destroy: () => (off(), release(root)) };
}
