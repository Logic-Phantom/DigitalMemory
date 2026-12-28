// 사진·영상·음성 담기
import { nearestPlace } from '../data/places';
import { prepare, saveNew, type Prepared } from '../data/import';
import { explain } from '../data/db';
import { googleIds, memories } from '../data/repo';
import { askPersist, size, usage } from '../data/storage';
import type { MemoryRecord } from '../data/types';
import { Expired, createSession, googleLogin, googleLogout, googleStatus, importPicked, waitForPick } from '../google/photos';
import { autoDraw, setAutoDraw } from '../data/settings';
import { drawNew } from './drawing';
import { awake, button, dialog, fmtDate, h, icon, splitList, toast, toLocal } from './dom';

interface Row {
  p: Prepared;
  url: string;
  el: HTMLElement;
  keep: HTMLInputElement;
  title: HTMLInputElement;
  date: HTMLInputElement;
  place: HTMLInputElement;
  tags: HTMLInputElement;
  story: HTMLTextAreaElement;
  fav: HTMLInputElement;
  state: HTMLElement;
}
const SOURCE: Record<string, string> = { exif: '사진에 적힌 날짜', video: '영상에 적힌 날짜', file: '파일 날짜라 실제와 다를 수 있습니다' };
let open: { add: (files: File[]) => Promise<void> } | null = null;

export function openAdd(files: File[] = []) {
  if (open) return void open.add(files);
  const rows: Row[] = [];
  const busy = { n: 0, saving: false };
  const names = (f: (m: MemoryRecord) => string | string[]) => [...new Set([...memories.values()].flatMap(f).filter(Boolean))];
  const list = h('div', { class: 'stage' });
  const status = h('p', { class: 'mute', role: 'status' });
  const all = { place: h('input', { placeholder: '비워 두면 사진마다 그대로', maxLength: 80 }), people: h('input', { placeholder: '쉼표로 여러 명' }), tags: h('input', { placeholder: '쉼표로 여러 개' }), album: h('input', { placeholder: '예: 제주 여행' }), one: h('input', { type: 'checkbox' }) };
  all.place.setAttribute('list', 'dl-place');
  all.people.setAttribute('list', 'dl-people');
  all.album.setAttribute('list', 'dl-album');
  const shared = h('details', { class: 'shared', hidden: true }, h('summary', {}, '모두에게 똑같이 적기'),
    h('div', { class: 'fields' }, h('label', {}, '장소', all.place), h('label', {}, '함께한 사람', all.people), h('label', {}, '태그', all.tags), h('label', {}, '앨범', all.album)),
    h('datalist', { id: 'dl-place' }, names((m) => m.location).map((x) => h('option', { value: x }))), h('datalist', { id: 'dl-people' }, names((m) => m.people).map((x) => h('option', { value: x }))), h('datalist', { id: 'dl-album' }, names((m) => m.albums).map((x) => h('option', { value: x }))));
  const one = h('label', { class: 'check', hidden: true }, all.one, '한 기억으로 묶기');
  const save = button('담기', () => void commit(), 'primary');
  const input = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*,audio/*,.heic,.heif', id: 'file', class: 'sr', onchange: () => {
    const f = [...(input.files ?? [])];
    input.value = '';
    void add(f);
  } });
  const google = h('div', { class: 'google' });
  const drop = h('div', { class: 'dropbox' }, h('label', { class: 'btn primary', for: 'file' }, '이 기기에서 고르기'), input, h('span', { class: 'mute' }, '또는 파일을 여기에 끌어다 놓으세요'));

  function refresh() {
    const n = rows.filter((r) => r.keep.checked).length;
    const bytes = rows.filter((r) => r.keep.checked).reduce((a, r) => a + Object.values(r.p.files).reduce((x, b) => x + (b?.size ?? 0), 0), 0);
    shared.hidden = rows.length < 2;
    one.hidden = rows.length < 2;
    save.textContent = n ? `${n}개 담기` : '담기';
    save.disabled = !n || busy.n > 0 || busy.saving;
    foot.hidden = !rows.length && !busy.n;
    google.hidden = rows.length > 0;
    if (busy.n) status.textContent = `파일을 읽는 중입니다. ${busy.n}개 남음`;
    else if (rows.length) void usage().then((u) => (status.textContent = `저장 공간 ${size(bytes)}를 씁니다.${u.quota ? ` 남은 공간은 약 ${size(u.quota - u.used)}입니다.` : ''}`));
  }

  async function add(fs: File[]) {
    if (!fs.length || busy.saving) return;
    busy.n += fs.length;
    refresh();
    const queue = fs.map((f) => ({ f, wait: h('div', { class: 'item wait' }, h('span', { class: 'ph' }), h('div', {}, h('b', {}, f.name), h('p', { class: 'mute' }, `읽는 중 (${size(f.size)})`))) }));
    list.append(...queue.map((x) => x.wait));
    const run = async () => {
      for (let x = queue.shift(); x; x = queue.shift()) await read(x.f, x.wait);
    };
    // 여러 장을 함께 읽되, 메모리가 작은 휴대폰에서는 두 장까지만
    await Promise.all(Array.from({ length: matchMedia('(pointer: coarse)').matches ? 2 : 4 }, run));
  }
  async function read(f: File, wait: HTMLElement) {
    try {
      const p = await prepare(f);
      if (rows.some((r) => r.p.asset.checksum === p.asset.checksum)) {
        wait.remove();
        toast(`${f.name} 은 이미 목록에 있어 건너뛰었습니다.`);
      } else {
        const r = row(p);
        rows.push(r);
        wait.replaceWith(r.el);
      }
    } catch (e) {
      wait.classList.replace('wait', 'bad');
      wait.querySelector('p')!.textContent = explain(e);
    }
    busy.n--;
    refresh();
  }

  function row(p: Prepared): Row {
    const url = URL.createObjectURL(p.files.thumb ?? p.file);
    const near = p.taken.latitude !== undefined ? nearestPlace(p.taken.latitude, p.taken.longitude!) : null;
    const r = {
      p, url,
      keep: h('input', { type: 'checkbox', checked: !p.duplicateOf, onchange: refresh, 'aria-label': `${p.name} 담기` }),
      title: h('input', { placeholder: '제목', maxLength: 80, 'aria-label': '제목' }),
      date: h('input', { type: 'datetime-local', value: toLocal(p.taken.capturedAt), 'aria-label': '날짜', required: true }),
      place: h('input', { placeholder: '장소', maxLength: 80, 'aria-label': '장소' }),
      tags: h('input', { placeholder: '태그 (쉼표로 구분)', 'aria-label': '태그' }),
      story: h('textarea', { placeholder: '그날의 이야기', rows: 2, 'aria-label': '이야기' }),
      fav: h('input', { type: 'checkbox' }),
      state: h('span', { class: 'mute' }),
    };
    const media = p.type === 'image' ? h('img', { src: url, alt: p.name }) : p.type === 'video' ? h('video', { src: URL.createObjectURL(p.file), poster: url, controls: true, preload: 'none', playsInline: true }) : h('audio', { src: url, controls: true, preload: 'metadata' });
    const el = h('div', { class: `item ${p.type}` }, h('span', { class: 'ph' }, media),
      h('div', { class: 'edit' },
        h('div', { class: 'top' }, h('label', { class: 'check' }, r.keep, h('b', {}, p.name)), h('small', { class: 'mute' }, size(p.asset.fileSize)), r.state),
        p.duplicateOf && h('p', { class: 'warn' }, `같은 파일이 이미 있습니다 (${fmtDate(p.duplicateOf.capturedAt)}${p.duplicateOf.title ? `, ${p.duplicateOf.title}` : ''}). 또 담으려면 체크하세요.`),
        p.asset.fileSize > 200e6 && h('p', { class: 'warn' }, `큰 파일입니다. 저장 공간 ${size(p.asset.fileSize)}를 차지합니다.`),
        h('div', { class: 'two' }, r.title, h('label', { class: 'date' }, r.date, h('small', { class: p.taken.dateSource === 'file' ? 'warn' : 'mute' }, SOURCE[p.taken.dateSource] ?? ''))),
        h('div', { class: 'two' }, h('div', {}, r.place, near && h('button', { type: 'button', class: 'btn link sug', onclick: (e: Event) => ((r.place.value = near), (e.target as HTMLElement).remove()) }, `사진의 위치 기준: ${near} 적기`)), r.tags),
        r.story, h('label', { class: 'check' }, r.fav, '즐겨찾기')));
    return { ...r, el };
  }

  async function commit() {
    const seat = [...list.children];
    const todo = rows.filter((r) => r.keep.checked).sort((a, b) => seat.indexOf(a.el) - seat.indexOf(b.el));
    if (todo.some((r) => !r.date.value)) return toast('날짜가 빈 사진이 있습니다.');
    busy.saving = true;
    refresh();
    const people = splitList(all.people.value);
    const tags = splitList(all.tags.value);
    const albums = splitList(all.album.value);
    const patch = (r: Row): Partial<MemoryRecord> => {
      const at = new Date(r.date.value).getTime();
      // 분까지만 고칠 수 있으므로 바꾸지 않았다면 초까지 원래 값을 지킨다
      const changed = r.date.value !== toLocal(r.p.taken.capturedAt);
      return { title: r.title.value.trim(), description: r.story.value.trim(), location: r.place.value.trim() || all.place.value.trim(), people, albums, tags: [...new Set([...tags, ...splitList(r.tags.value)])], isFavorite: r.fav.checked, ...(changed ? { capturedAt: at, dateSource: 'user' as const } : {}) };
    };
    let ok = 0;
    let last = '';
    const added: string[] = [];
    const fail = (r: Row, e: unknown) => {
      r.state.textContent = `실패: ${explain(e)}`;
      r.state.className = 'warn';
    };
    await awake((async () => {
      if (all.one.checked && todo.length > 1) {
        const first = todo[0]!;
        try {
          status.textContent = `${todo.length}개를 한 기억으로 저장하는 중`;
          last = (await saveNew(todo.map((r) => r.p), { ...patch(first), tags: [...new Set(todo.flatMap((r) => patch(r).tags ?? []))], description: todo.map((r) => r.story.value.trim()).filter(Boolean).join('\n') })).id;
          added.push(last);
          ok = todo.length;
          todo.forEach(done);
        } catch (e) {
          fail(first, e);
        }
      } else
        for (const [i, r] of todo.entries()) {
          status.textContent = `저장하는 중 ${i + 1}/${todo.length}`;
          r.state.textContent = '저장하는 중';
          try {
            last = (await saveNew([r.p], patch(r))).id;
            added.push(last);
            ok++;
            done(r);
          } catch (e) {
            fail(r, e);
            if ((e as Error).name === 'QuotaExceededError') break;
          }
        }
    })());
    busy.saving = false;
    const drawn = drawNew(added);
    if (ok) void askPersist();
    refresh();
    if (ok === todo.length) {
      close();
      toast(`기억 ${all.one.checked && ok > 1 ? 1 : ok}개를 담았습니다.${drawn ? ' 주변도 그립니다.' : ''}`, { action: ['보기', () => (location.hash = `#/m/${last}`)] });
    } else toast(`${ok}개를 담았고 ${todo.length - ok}개는 담지 못했습니다.`);
  }
  function done(r: Row) {
    r.el.remove();
    rows.splice(rows.indexOf(r), 1);
    URL.revokeObjectURL(r.url);
  }

  const foot = h('div', { class: 'foot', hidden: true }, status, h('span', { class: 'grow' }), one, save);
  let close = () => {};
  open = { add };
  void dialog('사진 담기', (c) => {
    close = () => c();
    return [h('div', { class: 'scroll' }, drop, h('label', { class: 'check wide' }, h('input', { type: 'checkbox', checked: autoDraw(), onchange: (e: Event) => setAutoDraw((e.target as HTMLInputElement).checked) }), h('span', {}, '담은 뒤 AI 로 사진 바깥 풍경도 그리기', h('small', { class: 'mute' }, '켜면 사진을 줄인 그림이 Cloudflare 로 보내집니다. 끄면 사진은 이 기기를 떠나지 않습니다. 하루 무료 한도 안에서만 그립니다.'))), google, shared, list), foot];
  }, 'add hold').then(() => {
    rows.forEach((r) => URL.revokeObjectURL(r.url));
    open = null;
    googleBox = null;
  });
  googleBox = google;
  void renderGoogle();
  void add(files);
}

// ---------- 구글 포토 ----------
let googleBox: HTMLElement | null = null;
let picking: AbortController | null = null;
interface Pending {
  id: string;
  uri: string;
  limit: number;
}
const PENDING = 'dm.pending';

async function renderGoogle() {
  const box = googleBox;
  if (!box || picking) return;
  const title = h('h3', {}, '구글 포토에서');
  const s = await googleStatus();
  if (googleBox !== box || picking) return;
  if (!s.configured) return box.replaceChildren(title, h('p', { class: 'mute' }, '구글 연결을 설정하지 않은 배포본입니다. 위의 파일 고르기로 모두 할 수 있습니다. 연결하려면 README 의 "구글 포토 연결"을 따라 하세요.'));
  if (!s.connected) return box.replaceChildren(title, h('p', { class: 'mute' }, '직접 고른 사진만 읽습니다. 보관함 전체에는 접근하지 않습니다.'), button('구글 계정 연결', googleLogin));
  const limit = h('select', { 'aria-label': '가져올 사진', onchange: () => localStorage.setItem('dm.pickLimit', limit.value) }, ([['0', '고른 사진 전부'], ['5', '고른 것 중 무작위 5장'], ['10', '고른 것 중 무작위 10장'], ['20', '고른 것 중 무작위 20장']] as const).map(([v, t]) => h('option', { value: v, selected: (localStorage.getItem('dm.pickLimit') ?? '0') === v }, t)));
  box.replaceChildren(title, h('p', { class: 'mute' }, '구글이 긴 변 2048px 로 줄여 보내며, 위치 정보는 주지 않습니다.'), h('div', { class: 'row' }, limit, button('구글 포토에서 고르기', () => void startPick(Number(limit.value))), button('연결 끊기', () => void googleLogout().catch(() => {}).then(renderGoogle), 'link')));
}
async function startPick(limit: number) {
  // 팝업 차단을 피하려면 클릭 직후에 창을 먼저 열어야 한다
  const win = window.open('about:blank', '_blank');
  try {
    const s = await createSession();
    const uri = `${s.pickerUri}/autoclose`;
    if (win) win.location.href = uri;
    const p: Pending = { id: s.id, uri, limit };
    sessionStorage.setItem(PENDING, JSON.stringify(p));
    await followPick(p);
  } catch (e) {
    win?.close();
    toast((e as Error).message);
  }
}
/** 고르기가 끝나길 기다렸다가 가져온다. 새로고침해도 이어서 할 수 있게 진행 중인 선택을 기억해 둔다 */
async function followPick({ id, uri, limit }: Pending) {
  const ctl = (picking = new AbortController());
  let keep = false;
  try {
    googleBox?.replaceChildren(h('h3', {}, '구글 포토에서'), h('p', {}, '새 창에서 사진을 고르고 완료를 누르면 여기로 들어옵니다.'), h('div', { class: 'row' }, h('a', { class: 'btn', href: uri, target: '_blank', rel: 'noreferrer' }, '선택 창 다시 열기'), button('취소', () => ctl.abort(), 'link')));
    await waitForPick(id, ctl.signal);
    toast('고른 사진을 받는 중', { stay: true });
    const added: string[] = [];
    const r = await awake(importPicked(id, limit, googleIds(), (t) => toast(t, { stay: true }), async (b, sourceId, date) => {
      const p = await prepare(b, `google-${toLocal(date).slice(0, 10)}.jpg`);
      p.asset.capturedAt = date;
      added.push((await saveNew([p], { source: 'google', sourceId, capturedAt: date, dateSource: 'google' })).id);
    }));
    const drawn = drawNew(added);
    if (r.added) void askPersist();
    toast([`기억 ${r.added}개를 담았습니다.`, drawn && '주변도 그립니다.', r.skipped && `이미 있는 ${r.skipped}장은 건너뛰었습니다.`, r.videos && `동영상 ${r.videos}개는 제외했습니다.`, r.failed && `${r.failed}장은 실패했습니다.`].filter(Boolean).join(' '));
  } catch (e) {
    keep = e instanceof Expired;
    if ((e as Error).name !== 'AbortError') toast(explain(e), { stay: keep });
  } finally {
    if (!keep) sessionStorage.removeItem(PENDING);
    picking = null;
    void renderGoogle();
  }
}

/** 새로고침이나 구글 로그인에서 돌아왔을 때 하던 일을 잇는다 */
export function resumeGoogle() {
  const g = new URLSearchParams(location.search).get('google');
  if (g) history.replaceState(null, '', location.pathname + location.hash);
  const pending = sessionStorage.getItem(PENDING);
  if (!g && !pending) return;
  openAdd();
  if (pending) void followPick(JSON.parse(pending) as Pending);
  if (g && g !== 'connected') toast({ expired: '연결 요청이 만료됐습니다. 다시 눌러 주세요.', denied: '사진 읽기 권한에 동의하지 않아 연결하지 않았습니다.' }[g] ?? '구글 연결에 실패했습니다.');
}

// ---------- 화면 아무 데나 끌어다 놓기 ----------
export function watchDrops() {
  const veil = h('div', { class: 'veil', hidden: true }, h('p', {}, icon('plus'), '놓으면 담을 준비를 합니다'));
  document.body.append(veil);
  let depth = 0;
  const has = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && !document.querySelector('dialog[open]:not(.add)');
  addEventListener('dragenter', (e) => {
    if (!has(e)) return;
    depth++;
    veil.hidden = false;
  });
  addEventListener('dragleave', () => {
    if (--depth <= 0) veil.hidden = true;
  });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    veil.hidden = true;
    if (has(e) && e.dataTransfer?.files.length) openAdd([...e.dataTransfer.files]);
  });
}
