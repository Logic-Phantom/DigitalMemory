// 기억 타임라인
import { active, memories, onChange, putMemories, withChange } from '../data/repo';
import { showPlace } from '../data/settings';
import { countPlaces } from '../data/search';
import { group } from '../data/group';
import type { MemoryRecord } from '../data/types';
import { button, dialog, h, reduced, splitList, toast } from './dom';
import { openAdd } from './add';
import { justify, ratioOf, release, strip, tile } from './photo';
import { onThisDayBanner } from './revisit';
import type { View } from './view';

type Sort = 'new' | 'old' | 'added';
interface Filter {
  person: string;
  place: string;
  tag: string;
  album: string;
  category: string;
  fav: boolean;
}
const EMPTY: Filter = { person: '', place: '', tag: '', album: '', category: '', fav: false };
let filter: Filter = { ...EMPTY };
/** 다른 화면에서 조건을 걸어 타임라인을 연다 */
export const presetFilter = (f: Partial<Filter>) => (filter = { ...EMPTY, ...f });

const matches = (m: MemoryRecord, f: Filter) =>
  (!f.person || m.people.includes(f.person)) && (!f.place || m.location === f.place) && (!f.tag || m.tags.includes(f.tag)) && (!f.album || m.albums.includes(f.album)) && (!f.category || m.category === f.category) && (!f.fav || m.isFavorite);

const count = (xs: string[]) => [...group(xs.filter(Boolean), (x) => x)].map(([k, v]) => [k, v.length] as const).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));

export function yearSummary(list: MemoryRecord[]): string {
  const places = countPlaces(showPlace() ? list : []).slice(0, 3).map((p) => (p.days > 1 ? `${p.place} ${p.days}일` : p.place));
  const people = count(list.flatMap((m) => m.people)).slice(0, 2).map(([p, n]) => `${p} ${n}번`);
  return [`기억 ${list.length}개`, places.join(', '), people.join(', ')].filter(Boolean).join(' · ');
}

export function timeline(): View {
  const root = h('main', { class: 'timeline', tabIndex: -1 });
  const ruler = h('nav', { class: 'ruler', 'aria-label': '연도와 달' });
  const tools = h('div', { class: 'tools' });
  const body = h('div', { class: 'months' });
  let sort = (localStorage.getItem('dm.sort') as Sort | null) ?? 'new';
  let picked: Set<string> | null = null;
  let width = 0;
  let sections: { el: HTMLElement; list: MemoryRecord[]; grid: HTMLElement }[] = [];

  function select(label: string, key: 'person' | 'place' | 'tag' | 'album' | 'category', xs: readonly (readonly [string, number])[]) {
    if (!xs.length) return null;
    return h('select', { 'aria-label': label, class: filter[key] ? 'on' : '', onchange: (e: Event) => ((filter[key] = (e.target as HTMLSelectElement).value), draw()) }, h('option', { value: '' }, label), xs.map(([x, n]) => h('option', { value: x, selected: filter[key] === x }, `${x} (${n})`)));
  }

  function drawTools(all: MemoryRecord[], shown: number) {
    const on = Object.values(filter).some(Boolean);
    tools.replaceChildren(
      ...([
        select('사람', 'person', count(all.flatMap((m) => m.people))),
        showPlace() && select('장소', 'place', count(all.map((m) => m.location))),
        select('태그', 'tag', count(all.flatMap((m) => m.tags))),
        select('앨범', 'album', count(all.flatMap((m) => m.albums))),
        select('종류', 'category', count(all.map((m) => m.category))),
        all.some((m) => m.isFavorite) && button('즐겨찾기', () => ((filter.fav = !filter.fav), draw()), `quiet ${filter.fav ? 'on' : ''}`, { 'aria-pressed': String(filter.fav) }),
        on && button('조건 지우기', () => ((filter = { ...EMPTY }), draw()), 'link'),
        on && h('span', { class: 'mute' }, `${shown}개`),
        h('span', { class: 'grow' }),
        h('select', { 'aria-label': '정렬', onchange: (e: Event) => ((sort = (e.target as HTMLSelectElement).value as Sort), localStorage.setItem('dm.sort', sort), draw()) },
          ([['new', '최근 날짜부터'], ['old', '오래된 날짜부터'], ['added', '최근에 담은 순']] as const).map(([v, t]) => h('option', { value: v, selected: sort === v }, t))),
        button(picked ? '고르기 끝' : '여러 개 고르기', () => ((picked = picked ? null : new Set()), draw()), 'quiet'),
      ].filter(Boolean) as Node[]),
    );
  }

  /** 달마다 사진 수를 높이로 나타낸 눈금자. 누르면 그 달로 간다 */
  function drawRuler(list: MemoryRecord[]) {
    ruler.replaceChildren();
    ruler.hidden = sort === 'added' || list.length < 2;
    if (ruler.hidden) return;
    const by = group(list, (m) => new Date(m.capturedAt).getFullYear());
    const months = group(list, (m) => monthKey(m.capturedAt));
    const max = Math.max(...[...months.values()].map((x) => x.length));
    for (const [y, l] of by) {
      const order = sort === 'old' ? [...Array(12).keys()] : [...Array(12).keys()].reverse();
      ruler.append(h('div', { class: 'yr', 'data-year': y },
        h('button', { type: 'button', class: 'y', onclick: () => jump(`y${y}`), 'aria-label': `${y}년 기억 ${l.length}개` }, String(y)),
        h('div', { class: 'ticks' }, order.map((i) => {
          const n = months.get(`${y}-${i + 1}`)?.length ?? 0;
          return n ? h('button', { type: 'button', 'data-month': `${y}-${i + 1}`, title: `${y}년 ${i + 1}월, ${n}개`, 'aria-label': `${y}년 ${i + 1}월, ${n}개`, style: `--h:${Math.round(18 + 82 * Math.sqrt(n / max))}%`, onclick: () => jump(`m${y}-${i + 1}`) }) : h('i');
        }))));
    }
  }
  const monthKey = (ms: number) => `${new Date(ms).getFullYear()}-${new Date(ms).getMonth() + 1}`;
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });

  function cell(m: MemoryRecord): HTMLElement {
    const t = tile(m);
    if (picked) {
      t.classList.add('pick');
      t.setAttribute('role', 'checkbox');
      t.setAttribute('aria-checked', String(picked.has(m.id)));
      t.addEventListener('click', (e) => {
        e.preventDefault();
        if (!picked!.delete(m.id)) picked!.add(m.id);
        t.setAttribute('aria-checked', String(picked!.has(m.id)));
        drawBar();
      });
    }
    return t;
  }

  function layout() {
    const w = body.clientWidth ? sections[0]?.grid.clientWidth || body.clientWidth : 0;
    if (!w || Math.abs(w - width) < 1) return;
    width = w;
    const gap = innerWidth < 700 ? 3 : 6;
    const target = innerWidth < 700 ? 150 : Math.min(300, Math.max(200, w / 4.2));
    for (const s of sections) {
      const boxes = justify(s.list.map(ratioOf), w, target, gap);
      let total = 0;
      let x = 0;
      boxes.forEach((b, i) => {
        const e = s.grid.children[i] as HTMLElement;
        e.style.width = `${Math.floor(b.w * 100) / 100}px`;
        e.style.height = `${Math.round(b.h)}px`;
        if (x === 0) total += Math.round(b.h) + gap;
        x += b.w + gap;
        if (x >= w - 1) x = 0;
      });
      // 화면 밖의 달은 그리지 않되 높이는 정확히 알려 스크롤이 튀지 않게 한다
      s.el.style.containIntrinsicSize = `auto ${total + (innerWidth < 700 ? 60 : 30)}px`;
    }
  }

  function draw() {
    release(body);
    const all = active();
    const list = all.filter((m) => matches(m, filter)).sort((a, b) => (sort === 'added' ? b.createdAt - a.createdAt : sort === 'old' ? a.capturedAt - b.capturedAt : b.capturedAt - a.capturedAt));
    root.classList.toggle('empty', !all.length);
    if (!all.length) {
      root.replaceChildren(empty());
      return;
    }
    if (!body.isConnected || !root.contains(body)) root.replaceChildren(ruler, tools, body);
    drawTools(all, list.length);
    drawRuler(list);
    sections = [];
    width = 0;
    const out: Node[] = [];
    if (!picked && sort !== 'added' && !Object.values(filter).some(Boolean)) {
      const b = onThisDayBanner(all);
      if (b) out.push(b);
      // 옛 사진을 담으면 한참 아래에 들어가므로 방금 담은 것을 위에서 보여 준다
      const fresh = all.filter((m) => Date.now() - m.createdAt < 2 * 864e5).sort((x, y) => y.createdAt - x.createdAt);
      if (fresh.length && fresh.length < all.length) out.push(h('section', { class: 'recent' }, h('h2', { class: 'small' }, '최근에 담은 기억'), strip(fresh.slice(0, 12))));
    }
    if (!list.length) out.push(h('p', { class: 'none' }, '이 조건에 맞는 기억이 없습니다.'));
    const section = (id: string, label: Node, items: MemoryRecord[]) => {
      const grid = h('div', { class: 'grid' }, items.map(cell));
      const el = h('section', { class: 'month', id }, label, grid);
      sections.push({ el, list: items, grid });
      return el;
    };
    if (sort === 'added') {
      for (const [day, items] of group(list, (m) => new Date(m.createdAt).toDateString())) {
        const d = new Date(day);
        out.push(section(`a${d.getTime()}`, h('h3', {}, `${d.getMonth() + 1}월 ${d.getDate()}일`, h('small', {}, '에 담음')), items));
      }
    } else
      for (const [y, ys] of group(list, (m) => new Date(m.capturedAt).getFullYear())) {
        out.push(h('header', { class: 'year', id: `y${y}` }, h('h2', {}, String(y)), h('p', {}, yearSummary(ys))));
        for (const [mo, items] of group(ys, (m) => new Date(m.capturedAt).getMonth() + 1)) {
          const days = [...new Set(items.map((m) => new Date(m.capturedAt).getDate()))];
          out.push(section(`m${y}-${mo}`, h('h3', {}, `${mo}월`, h('small', {}, days.length > 6 ? `${days.length}일의 기억` : days.map((d) => `${d}일`).join(' '))), items));
        }
      }
    body.replaceChildren(...out);
    layout();
    mark();
    drawBar();
  }

  // ---------- 지금 보고 있는 달을 눈금자에 표시 ----------
  let ticking = false;
  function mark() {
    ticking = false;
    const top = 170;
    let cur = sections[0]?.el;
    for (const s of sections) if (s.el.getBoundingClientRect().top <= top) cur = s.el;
      else break;
    const key = cur?.id.slice(1);
    ruler.querySelectorAll('[aria-current]').forEach((e) => e.removeAttribute('aria-current'));
    if (!key) return;
    ruler.querySelector(`[data-month="${key}"]`)?.setAttribute('aria-current', 'true');
    const yr = ruler.querySelector<HTMLElement>(`[data-year="${key.split('-')[0]}"]`);
    yr?.setAttribute('aria-current', 'true');
    if (yr) {
      const [l, r] = [yr.offsetLeft, yr.offsetLeft + yr.offsetWidth];
      if (l < ruler.scrollLeft || r > ruler.scrollLeft + ruler.clientWidth) ruler.scrollLeft = l - ruler.clientWidth / 3;
    }
  }
  const onScroll = () => {
    if (!ticking) requestAnimationFrame(mark);
    ticking = true;
  };

  // ---------- 여러 개 한꺼번에 ----------
  const bar = h('div', { class: 'pickbar', role: 'toolbar', 'aria-label': '고른 기억', hidden: true });
  function drawBar() {
    bar.hidden = !picked;
    if (!picked) return;
    const n = picked.size;
    const act = (label: string, f: () => void, kind = '') => button(label, f, kind, { disabled: !n });
    const add = (key: 'albums' | 'tags' | 'people', label: string) => act(label, () => void bulk(label, key));
    bar.replaceChildren(h('b', {}, n ? `${n}개 고름` : '사진을 눌러 고르세요'), add('albums', '앨범에 넣기'), add('tags', '태그 달기'), add('people', '사람 넣기'), act('장소 적기', () => void bulk('장소 적기', 'location')), act('휴지통으로', () => void trash(), 'danger'));
  }
  const chosen = () => [...picked!].map((id) => memories.get(id)).filter((m): m is MemoryRecord => Boolean(m));
  async function apply(next: MemoryRecord[], text: string) {
    const old = next.map((m) => memories.get(m.id)!);
    picked = null;
    await putMemories(next);
    toast(text, { action: ['되돌리기', () => void putMemories(old)] });
  }
  async function bulk(title: string, key: 'albums' | 'tags' | 'people' | 'location') {
    const list = key === 'location' ? [...new Set(active().map((m) => m.location).filter(Boolean))] : [...new Set(active().flatMap((m) => m[key]))];
    const input = h('input', { required: true, maxLength: 80, 'aria-label': title, placeholder: key === 'location' ? '제주 애월' : '쉼표로 여러 개' });
    input.setAttribute('list', 'bulkList');
    const ok = await dialog(title, (close) => [
      h('form', { onsubmit: (e: Event) => (e.preventDefault(), close('ok')) }, input, h('datalist', { id: 'bulkList' }, list.map((x) => h('option', { value: x }))), h('div', { class: 'row end' }, h('button', { class: 'btn primary' }, `${picked!.size}개에 적용`))),
    ]);
    const v = splitList(input.value);
    if (ok !== 'ok' || !v.length) return;
    await apply(chosen().map((m) => withChange(m, key === 'location' ? { location: input.value.trim() } : { [key]: [...new Set([...m[key], ...v])] })), `${picked!.size}개를 고쳤습니다.`);
  }
  const trash = () => apply(chosen().map((m) => ({ ...m, deletedAt: Date.now() })), `${picked!.size}개를 휴지통에 넣었습니다. 30일 뒤에 지워집니다.`);

  const off = onChange(() => draw());
  const ro = new ResizeObserver(() => layout());
  return {
    el: h('div', { class: 'page' }, root, bar),
    title: '타임라인',
    mounted: () => {
      draw();
      ro.observe(body);
      addEventListener('scroll', onScroll, { passive: true });
    },
    destroy: () => {
      off();
      ro.disconnect();
      removeEventListener('scroll', onScroll);
      release(body);
    },
  };
}

const empty = () =>
  h('section', { class: 'first' },
    h('h1', {}, '사진을 담으면 여기에 시간순으로 놓입니다'),
    h('p', {}, '촬영 날짜와 장소는 사진에 적힌 정보에서 읽습니다. 사진은 서버로 보내지 않고 이 브라우저에만 저장합니다.'),
    h('div', { class: 'row' }, button('사진 담기', () => openAdd(), 'primary big'), h('a', { class: 'btn big', href: '#/library' }, '백업 파일에서 되살리기')),
    h('p', { class: 'mute' }, '사진·영상·음성 파일을 이 화면에 끌어다 놓아도 됩니다.'));
