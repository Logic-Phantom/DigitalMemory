// Digital Memory 2.0: 화면 전환과 시작 순서
import '@fontsource/gowun-batang/400.css';
import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/500.css';
import './ui/style.css';
import { explain } from './data/db';
import { backfillDerived, load, purgeExpired } from './data/repo';
import { applyTheme, home } from './data/settings';
import { openAdd, resumeGoogle, watchDrops } from './ui/add';
import { openDetail, setSequence, type Detail } from './ui/detail';
import { button, h, icon, toast } from './ui/dom';
import { takeDoor, type Doorway } from './ui/doorway';
import { start as drawWaiting } from './ui/drawing';
import { runMigration } from './ui/migration';
import { groupView, groupsView } from './ui/groups';
import { insideView } from './ui/inside';
import { libraryView } from './ui/library';
import { placeView, placesView } from './ui/places';
import { revisitView } from './ui/revisit';
import { searchView } from './ui/search';
import { galleryView, spacesView, splatView } from './ui/space';
import { timeline } from './ui/timeline';
import type { View } from './ui/view';
import { walkView } from './ui/walk';

const NAV = [['#/', '갤러리'], ['#/timeline', '타임라인'], ['#/search', '찾기'], ['#/revisit', '다시 보기'], ['#/library', '보관함']] as const;
const host = h('div', { id: 'view' });
const nav = h('nav', { class: 'nav', 'aria-label': '주 메뉴' }, NAV.map(([href, t]) => h('a', { href }, t)));
const top = h('header', { class: 'top' }, h('a', { class: 'brand', href: '#/' }, 'Digital Memory'), nav, button(h('span', {}, icon('plus'), '사진 담기'), () => openAdd(), 'primary addbtn'));
document.body.append(h('a', { class: 'skip', href: '#view', onclick: (e: Event) => (e.preventDefault(), host.querySelector('main')?.focus()) }, '본문으로'), top, host);

let view: View | null = null;
let base = '';
let detail: Detail | null = null;
const scrolls = new Map<string, number>();

/** 주소를 손으로 고쳐 깨진 % 가 들어와도 멈추지 않는다 */
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** 암호 화면에서 막 들어왔으면 첫 화면이 문을 이어받는다 */
let door: Doorway | null = null;
const passDoor = () => {
  const d = door;
  door = null;
  return d;
};
function make(path: string[]): View {
  switch (path[0]) {
    case 'space':
      return path[1] ? splatView(path[1]) : galleryView();
    case 'spaces':
      return spacesView();
    case 'timeline':
      return timeline();
    case 'groups':
      return groupsView();
    case 'group':
      return groupView(path[1] ?? '');
    case 'place':
      return placeView(decode(path.slice(1).join('/')));
    case 'places':
      return placesView();
    case 'search':
      return searchView(decode(path.slice(1).join('/')));
    case 'revisit':
      return revisitView();
    case 'library':
      return libraryView();
    case 'in':
      return insideView(path[1] ?? '');
    case 'walk':
      return walkView(path[1]);
    default:
      return home() === 'archive' ? timeline(true) : galleryView(passDoor());
  }
}

function route() {
  const hash = location.hash || '#/';
  const path = hash.replace(/^#\/?/, '').split('/');
  // 상세는 지금 화면 위에 띄운다. 닫으면 보던 자리로 돌아간다
  if (path[0] === 'm' && path[1]) {
    if (!view) show('#/', ['']);
    if (detail) void detail.go(path[1]);
    else
      detail = openDetail(path[1], () => {
        detail = null;
        if (location.hash.startsWith('#/m/')) history.replaceState(null, '', base);
      }) as Detail;
    return;
  }
  detail?.close();
  detail = null;
  if (hash !== base || !view) show(hash, path);
}
function show(hash: string, path: string[]) {
  if (view) scrolls.set(base, scrollY);
  view?.destroy?.();
  base = hash;
  view = make(path);
  host.replaceChildren(view.el);
  document.body.dataset.page = path[0] || 'gallery';
  document.title = `${view.title} - Digital Memory`;
  nav.querySelectorAll('a').forEach((a) => (a.getAttribute('href') === `#/${path[0]}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  view.mounted?.();
  scrollTo(0, scrolls.get(hash) ?? 0);
}

// 누른 사진이 있던 줄의 순서대로 앞뒤로 넘긴다
document.addEventListener('click', (e) => {
  const t = (e.target as Element).closest?.<HTMLElement>('a.tile');
  if (!t || t.closest('dialog')) return;
  if (t.closest('.grid') && view?.order) return setSequence(view.order());
  const box = t.closest('.strip') ?? t.closest('.hits') ?? t.parentElement!;
  setSequence([...box.querySelectorAll<HTMLElement>('.tile')].map((x) => x.dataset.id!));
}, { capture: true });
addEventListener('hashchange', route);
// 전시와 보관을 바꿔도 주소는 첫 화면 그대로다
addEventListener('dm:home', () => show('#/', ['']));
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const typing = (e.target as Element).matches?.('input, textarea, select');
  if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
    e.preventDefault();
    if (location.hash.startsWith('#/search')) document.getElementById('q')?.focus();
    else location.hash = '#/search';
  }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

async function start() {
  applyTheme();
  history.scrollRestoration = 'manual';
  try {
    await load();
  } catch (e) {
    host.replaceChildren(h('main', { class: 'sheet' }, h('h1', {}, '저장소를 열 수 없습니다'), h('p', {}, explain(e))));
    void takeDoor()?.through();
    return;
  }
  // 이전 버전의 기억을 먼저 옮겨야 첫 화면이 비어 보이지 않는다
  await runMigration();
  await backfillDerived().catch((e) => console.warn('[digital-memory] AI 결과의 출처를 적지 못함', e));
  if (import.meta.env.DEV) Object.assign(window, { __dm: { openAdd, repo: await import('./data/repo') } });
  door = takeDoor();
  route();
  // 전시실이 아닌 화면으로 왔으면 문은 스스로 열린다
  void passDoor()?.through();
  watchDrops();
  resumeGoogle();
  drawWaiting();
  // 암호는 이제 들어올 때 서버가 쿠키로 확인하므로 예전에 적어 둔 값은 지운다
  localStorage.removeItem('dm.owner');
  void purgeExpired().catch((e) => console.warn('[digital-memory] 휴지통 비우기 실패', e));
}
void start().catch((e) => toast(explain(e), { stay: true }));
