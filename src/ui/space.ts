// 갤러리(첫 화면)와, 직접 촬영해 만든 3D 공간
import type { Gallery, Room } from '../engine/gallery';
import { split } from '../engine/hang';
import type { SpaceViewer } from '../engine/splat';
import { group } from '../data/group';
import { explain } from '../data/db';
import { active, allSpaces, bestFile, coverOf, deleteSpace, memories, onChange, putSpace, spaceFile } from '../data/repo';
import { showPlace } from '../data/settings';
import { homeSwitch } from './mode';
import { SPLAT_ACCEPT, checkSplat, type SplatFormat } from '../data/splatfile';
import { ensureRoom, size } from '../data/storage';
import type { MemoryRecord, SpaceAsset } from '../data/types';
import { awake, button, confirm, dialog, fmtDate, h, iconButton, reduced, toast } from './dom';
import { nameOf, photo, placeOf, ratioOf, release, strip } from './photo';
import { openAdd } from './add';
import { setSequence } from './detail';
import type { Doorway } from './doorway';
import type { View } from './view';

type By = 'all' | 'place' | 'album' | 'year' | 'tag' | 'person';
const BY: [By, string][] = [['all', '모두'], ['place', '장소'], ['album', '앨범'], ['year', '연도'], ['person', '사람'], ['tag', '태그']];
const years = (l: MemoryRecord[]) => {
  const y = l.map((m) => new Date(m.capturedAt).getFullYear());
  const [a, b] = [Math.min(...y), Math.max(...y)];
  return a === b ? `${a}년` : `${a}~${b}년`;
};

/** 한 방에 다 걸지 못하면 방을 나눈다 */
export function roomsOf(list: MemoryRecord[], by: By): { label: string; list: MemoryRecord[] }[] {
  const pics = list.filter((m) => coverOf(m)).sort((a, b) => b.capturedAt - a.capturedAt);
  const number = (parts: { label: string; list: MemoryRecord[] }[]) => parts.map((r, i) => (parts.filter((x) => x.label === r.label).length > 1 ? { ...r, label: `${r.label} ${parts.slice(0, i + 1).filter((x) => x.label === r.label).length}관` } : r));
  if (by === 'all') return number(split(pics).map((l) => ({ label: years(l), list: l })));
  const keys = (m: MemoryRecord): string[] => (by === 'place' ? [m.location] : by === 'album' ? m.albums : by === 'tag' ? m.tags : by === 'person' ? m.people : [`${new Date(m.capturedAt).getFullYear()}년`]).filter(Boolean);
  const out = [...group(pics.flatMap((m) => keys(m).map((k) => [k, m] as const)), (p) => p[0])].map(([label, l]) => ({ label, list: l.map((p) => p[1]) }));
  if (by !== 'year') out.sort((a, b) => b.list.length - a.list.length);
  return number(out.flatMap((r) => split(r.list).map((l) => ({ label: r.label, list: l }))));
}

/** 사진 속에 들어갔다 나오면 그 사진 앞에 다시 선다 */
let standing: string | null = null;
export const standAt = (id: string) => void (standing = id);

/**
 * 첫 화면: 내 사진을 건 전시실
 * @param door 암호 화면에서 막 들어왔으면 문 앞에서 시작한다
 */
export function galleryView(door: Doorway | null = null): View {
  const root = h('main', { class: 'space', tabIndex: -1 });
  let gallery: Gallery | null = null;
  let gone = false;
  let by: By = 'all';
  let focused: string | null = standing;
  standing = null;
  const stage = h('div', { class: 'wall' });
  const canvas = h('canvas', { tabIndex: 0, 'aria-label': '사진 전시실. 왼쪽과 오른쪽 방향키로 사진을 옮겨 다니고 Enter 로 사진 속에 들어갑니다. 위아래 방향키로 걷습니다.' });
  const tabs = h('select', { 'aria-label': '방을 나누는 기준', onchange: () => ((by = tabs.value as By), (focused = null), void drawWall()) });
  const rooms = h('nav', { class: 'rooms', 'aria-label': '방' });
  const label = h('div', { class: 'plate', 'aria-live': 'polite' });
  const moves = h('div', { class: 'moves' }, iconButton('prev', '앞 사진', () => gallery?.step(-1)), iconButton('next', '다음 사진', () => gallery?.step(1)), button('뒤로', () => gallery?.zoom(0.75), 'quiet'), button('앞으로', () => gallery?.zoom(1.33), 'quiet'));
  const welcome = h('div', { class: 'welcome' }, h('h2', {}, '아직 비어 있는 전시실입니다'), h('p', {}, '사진을 담으면 이 벽에 걸립니다. 사진은 이 브라우저에만 저장합니다.'), h('div', { class: 'row' }, button('사진 담기', () => openAdd(), 'primary'), h('a', { class: 'btn', href: '#/library' }, '백업 파일에서 되살리기')));
  const bar = h('div', { class: 'gallerybar' }, homeSwitch(), rooms, tabs, h('a', { class: 'btn quiet', href: '#/spaces' }, '3D 공간'));

  function drawLabel(id: string | null) {
    focused = id;
    const m = id ? memories.get(id) : undefined;
    label.className = m ? 'plate card' : 'plate';
    label.replaceChildren(...(m ? [h('div', {}, h('b', {}, nameOf(m)), h('span', {}, [fmtDate(m.capturedAt), m.title && placeOf(m)].filter(Boolean).join(', '))), h('div', { class: 'row' }, button('기억 열기', () => gallery?.openFocused(), 'quiet'), coverOf(m)?.type === 'image' && button('사진 속으로', () => gallery?.enterFocused(), 'primary'))] : [h('span', {}, matchMedia('(pointer: coarse)').matches ? '밀어서 둘러보고, 바닥을 눌러 걷고, 사진을 누르면 그 속으로 들어갑니다' : '끌어서 둘러보고, 휠로 걷고, 사진을 누르면 그 속으로 들어갑니다')]));
  }

  async function drawWall() {
    const all = active().filter((m) => coverOf(m));
    const can = BY.filter(([k]) => (k !== 'place' || showPlace()) && roomsOf(all, k).length);
    welcome.hidden = all.length > 0;
    label.hidden = moves.hidden = bar.hidden = !all.length;
    root.classList.toggle('empty', !all.length);
    if (!can.some(([k]) => k === by)) by = 'all';
    tabs.replaceChildren(...can.map(([k, t]) => h('option', { value: k, selected: by === k }, k === 'all' ? '모두 보기' : `${t}별로 보기`)));
    const list = roomsOf(all, by);
    setSequence(list.flatMap((r) => r.list.map((m) => m.id)));
    rooms.replaceChildren(...list.slice(0, 80).map((r, i) => h('button', { type: 'button', onclick: () => gallery?.goRoom(i) }, r.label, h('small', {}, `${r.list.length}점`))));
    const data: Room[] = list.map((r) => ({
      label: `${by} ${r.label}`,
      pieces: r.list.map((m) => ({ id: m.id, ratio: ratioOf(m), px: Math.max(coverOf(m)!.width, coverOf(m)!.height) || undefined, fav: m.isFavorite, load: (full) => bestFile(coverOf(m)!, full && coverOf(m)!.type === 'image' ? 'view' : 'thumb') })),
    }));
    if (!gallery) {
      const { Gallery } = await import('../engine/gallery');
      if (gone || gallery) return;
      try {
        gallery = new Gallery(canvas, reduced(), Boolean(door));
      } catch {
        // 3D 를 켤 수 없는 브라우저에서는 방마다 사진 줄로 보여 준다
        root.classList.add('flat');
        stage.replaceChildren(h('p', { class: 'mute' }, '이 브라우저에서는 3D 화면을 켤 수 없어 방별 목록으로 보여 줍니다.'), ...list.slice(0, 30).map((r) => h('section', {}, h('h2', {}, r.label), strip(r.list))), welcome);
        rooms.replaceChildren();
        void leaveDoor(false);
        return;
      }
      gallery.onOpen = (id) => (location.hash = `#/m/${id}`);
      gallery.onEnter = (id) => {
        const m = memories.get(id);
        // 영상은 들어갈 수 없으니 기억을 연다
        if (!m || coverOf(m)?.type !== 'image') return void (location.hash = `#/m/${id}`);
        location.hash = `#/in/${id}`;
      };
      gallery.onFocus = (id, room) => {
        drawLabel(id);
        [...rooms.children].forEach((b, i) => (i === room ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
        const b = rooms.children[room] as HTMLElement | undefined;
        if (b) rooms.scrollTo({ left: b.offsetLeft - rooms.clientWidth / 3, behavior: reduced() ? 'auto' : 'smooth' });
      };
      if (import.meta.env.DEV) Object.assign(window, { __gallery: gallery });
    }
    drawLabel(focused);
    gallery.setRooms(data, focused ?? undefined);
    rooms.children[gallery.stats().room]?.setAttribute('aria-current', 'true');
    if (door) await leaveDoor(true);
  }
  /** 암호 화면의 문을 이어받아 연다 */
  async function leaveDoor(walk: boolean) {
    const d = door;
    door = null;
    if (!d) return;
    if (!walk || !gallery) return void d.through();
    await gallery.ready();
    await d.handover();
    await gallery.open();
    document.body.classList.remove('arriving');
  }

  stage.append(canvas, label, moves, welcome);
  root.append(h('h1', { class: 'sr' }, '갤러리'), stage, bar);
  let off = () => {};
  return {
    el: root,
    title: '갤러리',
    mounted: () => {
      void drawWall();
      off = onChange(() => void drawWall());
    },
    destroy: () => {
      gone = true;
      document.body.classList.remove('arriving');
      off();
      gallery?.dispose();
      release(root);
    },
  };
}

/** 촬영해서 만든 3D 공간 목록 */
export function spacesView(): View {
  const root = h('main', { class: 'sheet', tabIndex: -1 }, h('h1', {}, '3D 공간'));
  const spaces = h('section', { class: 'spaces' });
  let gone = false;

  // ---------- 촬영한 3D 공간 ----------
  async function drawSpaces() {
    const l = (await allSpaces()).sort((a, b) => b.createdAt - a.createdAt);
    if (gone) return;
    const file = h('input', { type: 'file', accept: SPLAT_ACCEPT, id: 'splat', class: 'sr', onchange: () => {
      const f = file.files?.[0];
      file.value = '';
      if (f) void addSpace(f);
    } });
    release(spaces);
    spaces.replaceChildren(
      h('div', { class: 'headrow' }, h('h2', {}, '촬영한 3D 공간'), h('label', { class: 'btn', for: 'splat' }, '3D 파일 가져오기'), file),
      h('p', { class: 'mute' }, '여러 각도에서 찍은 사진이나 영상으로 만든 Gaussian Splatting 파일(PLY, SPLAT, SPZ, KSPLAT, SOG)을 엽니다. 사진 한 장으로는 만들 수 없습니다. ', h('a', { href: 'https://github.com/Logic-Phantom/DigitalMemory/blob/main/docs/GAUSSIAN_SPLATTING.md', target: '_blank', rel: 'noreferrer' }, '만드는 방법')),
      l.length ? h('ul', { class: 'spacelist' }, l.map((s) => h('li', {}, h('div', {}, h('b', {}, s.title), h('small', { class: 'mute' }, `${s.fileFormat.toUpperCase()}, ${size(s.fileSize)}, 이어진 기억 ${s.relatedMemoryIds.filter((x) => memories.has(x)).length}개`), s.description && h('p', {}, s.description)), h('div', { class: 'row' }, h('a', { class: 'btn primary', href: `#/space/${s.id}` }, '들어가기'), button('고치기', () => void editSpace(s), 'quiet'), button('지우기', () => void removeSpace(s), 'quiet'))))) : h('p', { class: 'mute' }, '아직 가져온 공간이 없습니다.'),
    );
  }
  async function addSpace(f: File) {
    try {
      const c = await checkSplat(f, f.name);
      if (f.size > 300e6 && !(await confirm('큰 파일입니다', `${size(f.size)} 파일입니다. 기기 메모리가 모자라면 열리지 않을 수 있습니다.`, '그래도 가져오기', false))) return;
      await ensureRoom(f.size);
      const s: SpaceAsset = { id: crypto.randomUUID(), title: f.name.replace(/\.\w+$/, ''), description: '', fileFormat: c.format, fileName: f.name, fileSize: f.size, relatedMemoryIds: [], createdAt: Date.now() };
      await awake(putSpace(s, f));
      await drawSpaces();
      toast(`3D 공간을 가져왔습니다.${c.count ? ` 점 ${c.count.toLocaleString()}개` : ''}`);
      await editSpace(s);
    } catch (e) {
      toast(`가져오지 못했습니다: ${explain(e)}`);
    }
  }
  async function removeSpace(s: SpaceAsset) {
    if (!(await confirm('3D 공간 지우기', `'${s.title}' 파일(${size(s.fileSize)})을 이 브라우저에서 지웁니다. 이어진 기억은 그대로 남습니다. 되돌릴 수 없습니다.`, '지우기'))) return;
    await deleteSpace(s.id);
    await drawSpaces();
    toast('3D 공간을 지웠습니다.');
  }
  async function editSpace(s: SpaceAsset) {
    const title = h('input', { value: s.title, maxLength: 60 });
    const desc = h('textarea', { value: s.description, rows: 2 });
    const chosen = new Set(s.relatedMemoryIds);
    const grid = h('div', { class: 'choose' }, active().slice(0, 300).map((m) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(chosen.has(m.id)), onclick: () => {
        if (!chosen.delete(m.id)) chosen.add(m.id);
        b.setAttribute('aria-pressed', String(chosen.has(m.id)));
      } }, coverOf(m) ? photo(coverOf(m)!, '') : h('span', { class: 'ph text' }, m.title), h('span', {}, nameOf(m)));
      return b;
    }));
    let next: File | undefined;
    const swap = h('input', { type: 'file', accept: SPLAT_ACCEPT, onchange: () => (next = swap.files?.[0]) });
    const r = await dialog('3D 공간 정보', (close) => [
      h('div', { class: 'scroll fields' }, h('label', {}, '이름', title), h('label', {}, '설명', desc), h('label', {}, '파일 바꾸기', swap), h('p', {}, '이 공간과 이을 기억을 고르세요.'), grid),
      h('div', { class: 'row end' }, button('취소', () => close()), button('저장', () => close('ok'), 'primary')),
    ]);
    release(grid);
    if (r !== 'ok') return;
    try {
      const c = next ? await checkSplat(next, next.name) : null;
      if (next) await ensureRoom(next.size);
      await putSpace({ ...s, title: title.value.trim() || s.title, description: desc.value.trim(), relatedMemoryIds: [...chosen], ...(c && next ? { fileFormat: c.format, fileName: next.name, fileSize: next.size } : {}) }, next);
      toast('저장했습니다.');
    } catch (e) {
      toast(`저장하지 못했습니다: ${explain(e)}`);
    }
    await drawSpaces();
  }

  root.append(spaces);
  return { el: root, title: '3D 공간', mounted: () => void drawSpaces(), destroy: () => ((gone = true), release(root)) };
}

/** 3D 공간 하나에 들어간 화면 */
export function splatView(id: string): View {
  const canvas = h('canvas', { tabIndex: 0, 'aria-label': '3D 공간. 끌어서 돌리고 휠로 다가갑니다.' });
  const status = h('p', { class: 'words' }, '공간을 여는 중');
  const side = h('div', { class: 'near' });
  const bar = h('div', { class: 'bar' });
  const root = h('main', { class: 'splat' }, canvas, status, bar, side);
  let viewer: SpaceViewer | null = null;
  let gone = false;
  async function open() {
    const s = (await allSpaces()).find((x) => x.id === id);
    const f = s && (await spaceFile(id));
    if (!s || !f) return void (status.textContent = '이 공간의 파일이 없습니다.');
    const key = `flip:${id}`;
    let flipped = localStorage.getItem(`dm.${key}`) !== '0';
    bar.replaceChildren(iconButton('close', '3D 공간 목록으로', () => (location.hash = '#/spaces')), h('b', {}, s.title), h('span', { class: 'grow' }),
      button('가까이', () => viewer?.zoom(1.3), 'quiet'), button('멀리', () => viewer?.zoom(0.77), 'quiet'), button('처음 위치', () => viewer?.reset(), 'quiet'),
      button('위아래 뒤집기', () => {
        flipped = !flipped;
        localStorage.setItem(`dm.${key}`, flipped ? '1' : '0');
        viewer?.flip(flipped);
      }, 'quiet'));
    const near = s.relatedMemoryIds.map((x) => memories.get(x)).filter((m): m is MemoryRecord => Boolean(m && !m.deletedAt));
    if (near.length) side.append(h('p', {}, '이 공간의 기억'), strip(near, nameOf));
    try {
      const { SplatViewer } = await import('../engine/splat');
      if (gone) return;
      viewer = new SplatViewer(canvas);
      const n = await viewer.open(f, s.fileFormat as SplatFormat, flipped);
      if (gone) return;
      status.remove();
      toast(`${n ? `점 ${n.toLocaleString()}개를 열었습니다. ` : ''}끌어서 돌리고, 휠이나 두 손가락으로 다가갑니다.`);
      if (import.meta.env.DEV) Object.assign(window, { __splat: viewer });
    } catch (e) {
      console.error('[digital-memory] 3D 공간 열기 실패', e);
      status.textContent = '이 공간을 열지 못했습니다. 파일이 너무 크거나 이 브라우저가 3D(WebGL2)를 지원하지 않을 수 있습니다. 다른 기능은 그대로 쓸 수 있습니다.';
    }
  }
  return { el: root, title: '3D 공간', mounted: () => void open(), destroy: () => ((gone = true), viewer?.dispose(), release(root)) };
}
