import { analyzePhoto } from './ai/client';
import { dayNumber, pickDaily } from './data/daily';
import { importPhoto } from './data/import';
import { paintSamples } from './data/samples';
import { allMemories, deleteMemory, saveMemory } from './data/store';
import type { Memory } from './data/types';
import { HEAD_PITCH, HEAD_YAW } from './engine/gaze';
import { scrollOf, totalScroll } from './engine/layout';
import { formatDate } from './engine/photo';
import { World, type FrameInfo } from './engine/world';
import { Expired, createSession, googleLogin, googleLogout, googleStatus, importPicked, waitForPick } from './google/photos';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let mine: Memory[] = [];
let samples: Memory[] = [];
let shown: Memory[] = [];
let index = -1;
let info: FrameInfo | null = null;
let world: World;

// ---------- 알림 ----------
let toastTimer = 0;
function toast(text: string, stay = false) {
  const e = $('toast');
  // 대화상자는 최상위 층에 뜨므로 알림도 그 안으로 옮겨야 보인다
  (document.querySelector('dialog[open]') ?? document.body).append(e);
  e.textContent = text;
  e.hidden = false;
  clearTimeout(toastTimer);
  if (!stay) toastTimer = window.setTimeout(() => (e.hidden = true), 5000);
}

// ---------- 목록과 타임라인 ----------
const vh = () => $('lvh').offsetHeight || innerHeight;
let today = dayNumber();
/** 방금 추가한 사진은 오늘의 목록에 없더라도 이번에는 보여 준다 */
const justAdded = new Set<string>();
function pickShown(): Memory[] {
  if (!mine.length) return [...samples];
  const picked = new Set(pickDaily(mine, Number($<HTMLSelectElement>('daily').value), today).map((m) => m.id));
  return mine.filter((m) => picked.has(m.id) || justAdded.has(m.id));
}
function refresh(goto?: string) {
  if (goto) justAdded.add(goto);
  const cur = goto ?? shown[index]?.id;
  // 내 사진이 하나라도 있으면 예시는 숨긴다
  shown = pickShown().sort((a, b) => a.date - b.date);
  world.setMemories(shown);
  $('spacer').style.height = `${(totalScroll(shown.length) + 1) * 100}vh`;
  $('introNote').textContent = mine.length ? (shown.length < mine.length ? `담아 둔 기억 ${mine.length}개 중 오늘은 ${shown.length}개를 만납니다. 내일은 다른 기억이 나옵니다.` : `기억 ${mine.length}개가 시간 순서대로 놓여 있습니다.`) : '지금 보이는 기억 5개는 그림으로 만든 예시입니다. 내 사진을 추가하면 예시는 사라집니다.';
  const bar = $('bar');
  bar.replaceChildren();
  const fill = document.createElement('i');
  fill.id = 'fill';
  bar.append(fill);
  let year = 0;
  let lastLabel = -1;
  shown.forEach((m, i) => {
    const x = scrollOf(i) / totalScroll(shown.length);
    const y = new Date(m.date).getFullYear();
    if (y !== year && x - lastLabel > 0.06) {
      const s = document.createElement('span');
      s.textContent = String(y);
      s.style.left = `calc(${x * 100}% - 14px)`;
      bar.append(s);
      year = y;
      lastLabel = x;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.style.left = `${x * 100}%`;
    b.ariaLabel = `${formatDate(m.date)} ${m.title}`;
    b.title = b.ariaLabel;
    b.onclick = () => go(i);
    bar.append(b);
  });
  index = -1;
  const at = shown.findIndex((m) => m.id === cur);
  if (at >= 0) go(at);
}

function go(i: number) {
  setPlay(false);
  // 액자가 보이는 몇 걸음 앞에서 시작해 직접 걸어 들어가게 한다
  const v = scrollOf(i) - (i ? 0.42 : 0.3);
  scrollTo(0, v * vh());
  scrollV = v;
  world.teleport(v);
}

// ---------- 자동 걷기 ----------
let playing = false;
function setPlay(on: boolean) {
  playing = on;
  $('play').textContent = on ? '멈춤' : '걷기 재생';
}
const maxScroll = () => document.documentElement.scrollHeight - innerHeight;
let playPos = 0;
$('play').onclick = () => {
  setPlay(!playing);
  if (playing && scrollY >= maxScroll() - 4) {
    scrollTo(0, 0);
    world.teleport(0);
  }
  playPos = scrollY;
};
addEventListener('wheel', () => setPlay(false), { passive: true });
addEventListener('touchstart', () => setPlay(false), { passive: true });

// 휴대폰을 돌려 화면 높이가 바뀌어도 보던 기억에 그대로 머문다
let viewH = vh();
let scrollV = 0;
addEventListener('resize', () => {
  if (vh() === viewH) return;
  viewH = vh();
  scrollTo(0, scrollV * viewH);
  playPos = scrollY;
});

let lastT = performance.now();
function onFrame(f: FrameInfo) {
  info = f;
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (playing) {
    playPos += vh() * (f.inside > 0.3 ? 0.075 : 0.11) * dt;
    scrollTo(0, playPos);
    if (playPos >= maxScroll() - 2) setPlay(false);
  }
  const v = scrollY / vh();
  if (vh() === viewH) scrollV = v;
  $('intro').style.opacity = String(Math.max(0, 1 - v * 3.5));
  $('now').style.opacity = v < 0.25 ? '0' : '1';
  const fill = $('fill');
  if (fill) fill.style.transform = `scaleX(${Math.min(1, v / totalScroll(shown.length))})`;
  if (f.index !== index && shown[f.index]) {
    index = f.index;
    const m = shown[index]!;
    $('nowDate').textContent = formatDate(m.date);
    $('nowTitle').textContent = m.title;
    document.querySelectorAll('#bar button').forEach((b, i) => (i === index ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  }
}

// ---------- 시선 입력 ----------
const canvas = $<HTMLCanvasElement>('gl');
let drag: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;
addEventListener('pointermove', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.pointerType === 'mouse') world?.gaze.look(-(e.clientX / innerWidth - 0.5) * 2 * HEAD_YAW * 1.3, -(e.clientY / innerHeight - 0.5) * 2 * HEAD_PITCH);
  else if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 8) drag.moved = true;
    world.gaze.look(drag.yaw + (dx / innerWidth) * 1.2, drag.pitch);
  }
});
canvas.addEventListener('pointerdown', (e) => {
  const u = world.gaze.userLook;
  drag = { x: e.clientX, y: e.clientY, yaw: e.pointerType === 'mouse' ? 0 : u.yaw, pitch: u.pitch, moved: false };
});
addEventListener('pointercancel', () => (drag = null));
canvas.addEventListener('pointerup', (e) => {
  const d = drag;
  drag = null;
  if (!d || d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
  if (info && (info.inside > 0.2 || info.approach > 0.5)) openView(info.index);
});

if (matchMedia('(pointer: coarse)').matches && 'DeviceOrientationEvent' in window) {
  const b = $('gyro');
  b.hidden = false;
  b.onclick = async () => {
    const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (D.requestPermission && (await D.requestPermission().catch(() => 'denied')) !== 'granted') return toast('기울기 센서 사용이 허용되지 않았습니다.');
    let zero: { g: number; b: number } | null = null;
    let last = { g: 0, b: 0 };
    addEventListener('deviceorientation', (e) => {
      if (e.gamma === null || e.beta === null) return;
      zero ??= { g: e.gamma, b: e.beta };
      // 가만히 들고 있을 때의 떨림은 '사용자가 보는 중'으로 치지 않는다
      if (Math.hypot(e.gamma - last.g, e.beta - last.b) < 0.6) return;
      last = { g: e.gamma, b: e.beta };
      world.gaze.look((-(e.gamma - zero.g) * Math.PI) / 180, ((e.beta - zero.b) * Math.PI) / 180);
    });
    b.hidden = true;
  };
}

// ---------- 휴대폰의 설정 패널 ----------
function setOpts(on: boolean) {
  $('opts').classList.toggle('open', on);
  $('optBtn').setAttribute('aria-expanded', String(on));
}
$('optBtn').onclick = () => setOpts(!$('opts').classList.contains('open'));
canvas.addEventListener('pointerdown', () => setOpts(false));

// ---------- 저장하는 동안 화면이 꺼지지 않게 ----------
let working = 0;
let lock: WakeLockSentinel | null = null;
async function keepAwake() {
  if (working && !document.hidden && 'wakeLock' in navigator) lock ??= await navigator.wakeLock.request('screen').catch(() => null);
  lock?.addEventListener('release', () => (lock = null), { once: true });
  if (!working) void lock?.release();
}
document.addEventListener('visibilitychange', () => void keepAwake());
async function awake<T>(job: Promise<T>): Promise<T> {
  working++;
  void keepAwake();
  try {
    return await job;
  } finally {
    working--;
    void keepAwake();
  }
}

// ---------- 흔들림 세기 ----------
const motionSel = $<HTMLSelectElement>('motion');
function setMotion(v: string) {
  motionSel.value = v;
  world.motion = Number(v);
  localStorage.setItem('dm.motion', v);
}

// ---------- 오늘의 기억 ----------
const dailySel = $<HTMLSelectElement>('daily');
dailySel.value = localStorage.getItem('dm.daily') ?? '10';
dailySel.onchange = () => {
  localStorage.setItem('dm.daily', dailySel.value);
  justAdded.clear();
  refresh();
};
/** 켜 둔 채 자정을 넘기면 새 기억으로 바꾼다. 상세 화면을 보거나 사진을 고르는 중에는 기다린다 */
function checkDay() {
  if (dayNumber() === today || document.hidden || picking || document.querySelector('dialog[open]')) return;
  today = dayNumber();
  justAdded.clear();
  refresh();
}
document.addEventListener('visibilitychange', checkDay);
setInterval(checkDay, 60_000);

// ---------- 기억 상세 ----------
let viewing: Memory | null = null;
let viewUrl = '';
function openView(i: number) {
  const m = shown[i];
  if (!m) return;
  setPlay(false);
  viewing = m;
  URL.revokeObjectURL(viewUrl);
  viewUrl = URL.createObjectURL(m.photo);
  const img = $<HTMLImageElement>('vImg');
  img.src = viewUrl;
  img.alt = m.title;
  $('vDate').textContent = formatDate(m.date);
  $<HTMLInputElement>('vTitle').value = m.title;
  $<HTMLTextAreaElement>('vStory').value = m.story;
  $<HTMLSelectElement>('vParticle').value = m.scene.particle;
  const sample = m.source === 'sample';
  $('vNote').textContent = sample ? '예시 기억은 고칠 수 없습니다.' : m.scene.quality === 'basic' ? 'AI 모델을 쓰지 못해 간단한 분석만 했습니다. 다시 분석하면 입체감이 좋아집니다.' : '';
  for (const id of ['vSave', 'vRedo', 'vDel']) $(id).hidden = sample;
  $('vDel').textContent = '지우기';
  $<HTMLDialogElement>('view').showModal();
}
function replace(m: Memory) {
  mine = mine.map((x) => (x.id === m.id ? m : x));
  refresh(m.id);
}
$('vSave').onclick = async () => {
  if (!viewing) return;
  const m: Memory = { ...viewing, title: $<HTMLInputElement>('vTitle').value.trim() || viewing.title, story: $<HTMLTextAreaElement>('vStory').value.trim(), scene: { ...viewing.scene, particle: $<HTMLSelectElement>('vParticle').value as Memory['scene']['particle'] } };
  await saveMemory(m);
  $<HTMLDialogElement>('view').close();
  replace(m);
  toast('저장했습니다.');
};
$('vRedo').onclick = async () => {
  const m = viewing;
  if (!m) return;
  $<HTMLButtonElement>('vRedo').disabled = true;
  try {
    const scene = await analyzePhoto(m.photo, m.date, (s) => toast(s, true));
    const next = { ...m, scene };
    await saveMemory(next);
    $<HTMLDialogElement>('view').close();
    replace(next);
    toast(scene.quality === 'ai' ? '다시 분석했습니다.' : 'AI 모델을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
  } catch (e) {
    toast((e as Error).message);
  } finally {
    $<HTMLButtonElement>('vRedo').disabled = false;
  }
};
$('vDel').onclick = async () => {
  const b = $('vDel');
  if (!viewing) return;
  if (b.textContent === '지우기') {
    b.textContent = '한 번 더 누르면 지웁니다';
    return;
  }
  await deleteMemory(viewing.id);
  mine = mine.filter((m) => m.id !== viewing!.id);
  if (!mine.length && !samples.length) samples = await paintSamples();
  $<HTMLDialogElement>('view').close();
  refresh();
  toast('이 기억을 지웠습니다. 원본 사진은 그대로 있습니다.');
};
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog')!.close()));

// ---------- 사진 추가 ----------
async function addFiles(files: File[]) {
  const imgs = files.filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
  if (!imgs.length) return toast('사진 파일이 없습니다.');
  $<HTMLDialogElement>('addDlg').close();
  let first = '';
  let ok = 0;
  let error = '';
  for (const [i, f] of imgs.entries()) {
    try {
      const m = await awake(importPhoto(f, { source: 'file', say: (s) => toast(`${i + 1}/${imgs.length} · ${s}`, true) }));
      mine.push(m);
      first ||= m.id;
      ok++;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  if (ok) refresh(first);
  toast(error ? `${ok}장 추가, ${imgs.length - ok}장 실패: ${error}` : `기억 ${ok}개를 추가했습니다.`);
}
$<HTMLInputElement>('file').onchange = (e) => {
  const t = e.target as HTMLInputElement;
  const f = [...(t.files ?? [])];
  t.value = '';
  if (f.length) void addFiles(f);
};
let depth = 0;
addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  depth++;
  $('drop').hidden = false;
});
addEventListener('dragleave', () => {
  if (--depth <= 0) $('drop').hidden = true;
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  depth = 0;
  $('drop').hidden = true;
  if (e.dataTransfer?.files.length) void addFiles([...e.dataTransfer.files]);
});

// ---------- 구글 포토 ----------
let picking: AbortController | null = null;
const el = (tag: string, text: string, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
async function renderGoogle() {
  const box = $('google');
  if (picking) return;
  const s = await googleStatus();
  if (!s.configured) {
    box.replaceChildren(el('p', '아직 구글 연결 설정이 없습니다. README 의 "구글 포토 연결" 순서대로 한 번만 설정하면 됩니다.', 'mute'));
    return;
  }
  if (!s.connected) {
    const b = el('button', '구글 계정 연결', 'btn') as HTMLButtonElement;
    b.type = 'button';
    b.onclick = googleLogin;
    box.replaceChildren(el('p', '직접 고른 사진만 읽습니다. 앨범 전체에는 접근하지 않습니다.', 'mute'), b);
    return;
  }
  const row = el('div', '', 'row');
  const pick = el('button', '구글 포토에서 고르기', 'btn') as HTMLButtonElement;
  const out = el('button', '연결 끊기', 'btn') as HTMLButtonElement;
  pick.type = out.type = 'button';
  pick.onclick = () => void startPick(pick);
  out.onclick = async () => {
    await googleLogout().catch(() => {});
    void renderGoogle();
  };
  row.append(pick, out);
  const how = el('label', '가져올 사진 ', 'how');
  const sel = document.createElement('select');
  sel.id = 'pickLimit';
  for (const [v, t] of [['0', '고른 사진 전부'], ['5', '고른 것 중 무작위 5장'], ['10', '고른 것 중 무작위 10장'], ['20', '고른 것 중 무작위 20장']]) sel.append(new Option(t, v));
  sel.value = localStorage.getItem('dm.pickLimit') ?? '0';
  sel.onchange = () => localStorage.setItem('dm.pickLimit', sel.value);
  how.append(sel);
  box.replaceChildren(how, row);
}
async function startPick(btn: HTMLButtonElement) {
  // 팝업 차단을 피하려면 클릭 직후에 창을 먼저 열어야 한다
  const win = open('about:blank', '_blank');
  btn.disabled = true;
  const limit = Number($<HTMLSelectElement>('pickLimit').value);
  try {
    const s = await createSession();
    const uri = `${s.pickerUri}/autoclose`;
    if (win) win.location.href = uri;
    const p: Pending = { id: s.id, uri, limit };
    sessionStorage.setItem(PENDING, JSON.stringify(p));
    await followPick(p);
  } catch (e) {
    win?.close();
    btn.disabled = false;
    toast((e as Error).message);
  }
}

/** 고르기가 끝나길 기다렸다가 가져온다. 새로고침해도 이어서 할 수 있게 진행 중인 선택을 기억해 둔다 */
interface Pending {
  id: string;
  uri: string;
  limit: number;
}
const PENDING = 'dm.pending';
async function followPick({ id, uri, limit }: Pending) {
  const ctl = (picking = new AbortController());
  let keep = false;
  let first = '';
  try {
    const a = Object.assign(el('a', '선택 창 다시 열기', 'btn'), { href: uri, target: '_blank' });
    const stop = el('button', '취소', 'btn') as HTMLButtonElement;
    stop.type = 'button';
    stop.onclick = () => ctl.abort();
    const row = el('div', '', 'row');
    row.append(a, stop);
    $('google').replaceChildren(el('p', '새 창에서 사진을 고르고 완료를 누르면 여기로 들어옵니다.', 'mute'), row);
    await waitForPick(id, ctl.signal);
    $<HTMLDialogElement>('addDlg').close();
    toast('고른 사진을 받는 중', true);
    const r = await awake(importPicked(id, limit, new Set(mine.flatMap((m) => m.sourceId ?? [])), (t) => toast(t, true), (m) => {
      mine.push(m);
      first ||= m.id;
    }));
    toast([`기억 ${r.added}개를 추가했습니다.`, r.skipped && `이미 있는 ${r.skipped}장은 건너뛰었습니다.`, r.videos && `동영상 ${r.videos}개는 제외했습니다.`, r.failed && `${r.failed}장은 실패했습니다.`].filter(Boolean).join(' '));
  } catch (e) {
    keep = e instanceof Expired;
    if ((e as Error).name !== 'AbortError') toast((e as Error).message, keep);
  } finally {
    if (!keep) sessionStorage.removeItem(PENDING);
    if (first) refresh(first);
    picking = null;
    void renderGoogle();
  }
}
$('add').onclick = () => {
  setPlay(false);
  void renderGoogle();
  $<HTMLDialogElement>('addDlg').showModal();
};

// ---------- 시작 ----------
async function start() {
  try {
    world = new World(canvas);
  } catch {
    $('introNote').textContent = '이 브라우저에서는 3D 화면(WebGL)을 켤 수 없습니다. 하드웨어 가속을 켜고 새로고침해 주세요.';
    $('now').hidden = true;
    return;
  }
  world.scrollVh = () => scrollY / vh();
  world.onFrame = onFrame;
  setMotion(localStorage.getItem('dm.motion') ?? (matchMedia('(prefers-reduced-motion: reduce)').matches ? '0' : '1'));
  motionSel.onchange = () => setMotion(motionSel.value);
  history.scrollRestoration = 'manual';
  scrollTo(0, 0);
  if (import.meta.env.DEV) Object.assign(window, { __dm: { world, info: () => info, addFiles, mine: () => mine, shown: () => shown } });

  const fonts = Promise.race([Promise.all(['40px "Nanum Pen Script"'].map((f) => document.fonts.load(f, '가나다 0123'))), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
  mine = await allMemories().catch(() => {
    toast('저장된 기억을 읽지 못했습니다. 비공개 창에서는 저장되지 않을 수 있습니다.');
    return [];
  });
  if (!mine.length) samples = await paintSamples();
  await fonts;
  refresh();
  world.start();

  const pending = sessionStorage.getItem(PENDING);
  if (pending) {
    $<HTMLDialogElement>('addDlg').showModal();
    void followPick(JSON.parse(pending) as Pending);
  }

  const g = new URLSearchParams(location.search).get('google');
  if (g) {
    history.replaceState(null, '', location.pathname);
    $('add').click();
    if (g !== 'connected') toast({ expired: '연결 요청이 만료됐습니다. 다시 눌러 주세요.', denied: '사진 읽기 권한에 동의하지 않아 연결하지 않았습니다.' }[g] ?? '구글 연결에 실패했습니다.');
  }
}
void start();
