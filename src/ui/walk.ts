// 입체로 걷기: 1.x 의 숲길. 첫 화면에서 물러나 원할 때만 여는 보기 방식이 됐다.
import { analyzePhoto } from '../ai/client';
import { bytesOf, madeBy, unavailable } from '../ai/models';
import { dayNumber, pickDaily } from '../data/daily';
import { legacyGet } from '../data/legacy';
import { packMaps, type Maps } from '../data/maps';
import { active, bestFile, coverOf, getWalk, memories, putWalk } from '../data/repo';
import { size } from '../data/storage';
import type { Memory, MemoryRecord, Scene3D } from '../data/types';
import { HEAD_PITCH, HEAD_YAW } from '../engine/gaze';
import { scrollOf, totalScroll } from '../engine/layout';
import type { FrameInfo, World } from '../engine/world';
import { awake, button, dialog, fmtDate, h, hideToast, iconButton, reduced, toast } from './dom';
import { nameOf } from './photo';
import type { View } from './view';

/** 이미 분석해 둔 것이 있으면 다시 계산하지 않는다. 1.x 에서 만든 것도 그대로 쓴다 */
export async function sceneOf(m: MemoryRecord): Promise<Scene3D | null> {
  const s = await getWalk(m.id);
  if (s) return s;
  const old = (await legacyGet(m.id).catch(() => undefined))?.scene as (Scene3D & Partial<Maps>) | undefined;
  if (!old) return null;
  if (old.maps) return old;
  // 압축하지 않고 저장하던 0.2 이전 기록
  if (!old.depth || !old.alpha || !old.masks) return null;
  const { depth, alpha, masks, ...rest } = old;
  return { ...rest, maps: await packMaps({ depth, alpha, masks }) };
}

export function walkView(id?: string): View {
  const canvas = h('canvas', { 'aria-label': '사진 속을 걷는 화면. 스크롤하면 앞으로 걷습니다.' });
  const spacer = h('div', { class: 'spacer' });
  const scroller = h('div', { class: 'scroller', tabIndex: 0 }, spacer);
  const now = h('div', { class: 'now', 'aria-live': 'polite' });
  const bar = h('div', { class: 'bar' });
  const wait = h('div', { class: 'words' }, '걸을 길을 준비하는 중');
  const dots = h('nav', { class: 'dots', 'aria-label': '기억으로 건너뛰기' });
  const root = h('main', { class: 'walk' }, canvas, scroller, now, bar, dots, wait);
  const ctl = new AbortController();
  let world: World | null = null;
  let shown: Memory[] = [];
  let index = -1;
  let info: FrameInfo | null = null;
  let playing = false;
  let pos = 0;
  let gone = false;
  const vh = () => scroller.clientHeight || innerHeight;

  function go(i: number) {
    playing = false;
    // 액자가 보이는 몇 걸음 앞에서 시작해 직접 걸어 들어가게 한다
    const v = scrollOf(i) - (i ? 0.42 : 0.3);
    scroller.scrollTop = v * vh();
    world?.teleport(v);
  }
  function onFrame(f: FrameInfo) {
    info = f;
    if (playing) {
      pos += (vh() * (f.inside > 0.3 ? 0.075 : 0.11)) / 60;
      scroller.scrollTop = pos;
      if (pos >= spacer.offsetHeight - vh() - 2) setPlay(false);
    }
    const m = shown[f.index];
    if (f.index === index || !m) return;
    index = f.index;
    now.replaceChildren(h('b', {}, m.title), h('span', {}, fmtDate(m.date)));
    [...dots.children].forEach((b, i) => (i === index ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
  }
  const play = button('저절로 걷기', () => setPlay(!playing), 'quiet');
  function setPlay(on: boolean) {
    playing = on;
    pos = scroller.scrollTop;
    play.textContent = on ? '멈춤' : '저절로 걷기';
  }

  function look() {
    const o = { signal: ctl.signal };
    let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
    scroller.addEventListener('pointerdown', (e) => {
      const u = world!.gaze.userLook;
      drag = { x: e.clientX, y: e.clientY, yaw: u.yaw, pitch: u.pitch };
    }, o);
    scroller.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') world?.gaze.look(-(e.clientX / innerWidth - 0.5) * 2 * HEAD_YAW * 1.3, -(e.clientY / innerHeight - 0.5) * 2 * HEAD_PITCH);
      else if (drag) world?.gaze.look(drag.yaw + ((e.clientX - drag.x) / innerWidth) * 1.2, drag.pitch);
    }, o);
    scroller.addEventListener('pointerup', (e) => {
      const d = drag;
      drag = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8 && info && (info.inside > 0.2 || info.approach > 0.5)) location.hash = `#/m/${shown[info.index]!.id}`;
    }, o);
    for (const t of ['wheel', 'touchstart']) scroller.addEventListener(t, () => setPlay(false), { ...o, passive: true });
    // 화면을 돌려도 보던 자리에 머문다
    let v = 0;
    let high = vh();
    scroller.addEventListener('scroll', () => vh() === high && (v = scroller.scrollTop / high), o);
    addEventListener('resize', () => {
      high = vh();
      spacer.style.height = `${(totalScroll(shown.length) + 1) * high}px`;
      scroller.scrollTop = v * high;
    }, o);
  }
  function gyro() {
    if (!matchMedia('(pointer: coarse)').matches || !('DeviceOrientationEvent' in window)) return null;
    const b = button('기울여 보기', () => void (async () => {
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
        world?.gaze.look((-(e.gamma - zero.g) * Math.PI) / 180, ((e.beta - zero.b) * Math.PI) / 180);
      }, { signal: ctl.signal });
      b.remove();
    })(), 'quiet');
    return b;
  }

  async function analyze(m: MemoryRecord, say: (s: string) => void): Promise<Scene3D> {
    const s = await awake(analyzePhoto(await bestFile(coverOf(m)!, 'view'), m.capturedAt, say));
    await putWalk(m.id, s, s.quality === 'ai' ? madeBy('depth') : undefined);
    return s;
  }

  async function start() {
    const pool = active().filter((m) => coverOf(m)?.type === 'image');
    if (!pool.length) return void (wait.textContent = '걸으려면 먼저 사진을 담아 주세요.');
    const picked = pickDaily(pool, Number(localStorage.getItem('dm.daily') ?? '10'), dayNumber());
    const one = id ? memories.get(id) : undefined;
    const list = [...new Set([...(one && coverOf(one)?.type === 'image' ? [one] : []), ...picked])];
    const scenes = new Map<string, Scene3D>();
    for (const m of list) {
      const s = await sceneOf(m).catch(() => null);
      if (s) scenes.set(m.id, s);
    }
    const todo = list.filter((m) => !scenes.has(m.id));
    if (gone) return;
    // 사용자가 동의하기 전에는 모델을 받거나 돌리지 않는다
    if (todo.length && (!scenes.size || (one && todo.includes(one)))) {
      const target = one && todo.includes(one) ? [one, ...todo.filter((m) => m !== one)] : todo;
      const bad = (await unavailable('depth')) ?? (await unavailable('segment'));
      const r = await dialog('사진을 입체로 나누기', (close) => [
        h('p', { class: 'body' }, `사진 한 장을 깊이에 따라 세 겹으로 나눠 그 사이를 걷는 보기입니다. 실제 공간을 되살린 것이 아니라 추정한 깊이입니다.`),
        h('p', { class: 'mute' }, bad ? `${bad} 색으로만 간단히 나눕니다.` : `처음에는 AI 모델 약 ${size(bytesOf('depth') + bytesOf('segment'))}를 받고, 사진 한 장에 몇 초에서 십몇 초가 걸립니다. 영역을 나누는 모델(SegFormer)은 비상업용 라이선스입니다.`),
        h('div', { class: 'row end' }, button('취소', () => close()), target.length > 1 && button(`오늘의 ${target.length}장 모두`, () => close('all')), button('이 사진 한 장', () => close('one'), 'primary')),
      ]);
      if (!r) return scenes.size ? undefined : void (location.hash = '#/revisit');
      const jobs = r === 'all' ? target : target.slice(0, 1);
      for (const [i, m] of jobs.entries()) {
        if (gone) return hideToast();
        try {
          scenes.set(m.id, await analyze(m, (s) => (wait.textContent = `${jobs.length > 1 ? `${i + 1}/${jobs.length} · ` : ''}${s}`)));
        } catch (e) {
          toast(`${nameOf(m)}: ${(e as Error).message}`);
        }
      }
    }
    shown = await Promise.all(list.filter((m) => scenes.has(m.id)).sort((a, b) => a.capturedAt - b.capturedAt).map(async (m) => ({ id: m.id, date: m.capturedAt, title: nameOf(m), story: m.description, source: m.source, photo: await bestFile(coverOf(m)!, 'view'), scene: scenes.get(m.id)! })));
    if (gone) return;
    if (!shown.length) return void (wait.textContent = '입체로 나눈 사진이 없습니다.');
    try {
      await import('@fontsource/nanum-pen-script/400.css');
      await document.fonts.load('40px "Nanum Pen Script"', '가나다 0123').catch(() => {});
      const { World } = await import('../engine/world');
      if (gone) return;
      world = new World(canvas);
    } catch {
      return void (wait.textContent = '이 브라우저에서는 3D 화면(WebGL)을 켤 수 없습니다. 타임라인에서는 모든 사진을 볼 수 있습니다.');
    }
    wait.remove();
    const motion = h('select', { 'aria-label': '흔들림', onchange: () => ((world!.motion = Number(motion.value)), localStorage.setItem('dm.motion', motion.value)) }, ([['1', '흔들림 보통'], ['0.4', '흔들림 약하게'], ['0', '흔들림 끄기']] as const).map(([v, t]) => h('option', { value: v }, t)));
    motion.value = localStorage.getItem('dm.motion') ?? (reduced() ? '0' : '1');
    world.motion = Number(motion.value);
    bar.replaceChildren(iconButton('close', '걷기 끝내기', () => (location.hash = '#/revisit')), h('span', { class: 'grow' }), ...[gyro(), play, motion].filter((x) => x !== null));
    world.scrollVh = () => scroller.scrollTop / vh();
    world.onFrame = onFrame;
    spacer.style.height = `${(totalScroll(shown.length) + 1) * vh()}px`;
    dots.replaceChildren(...shown.map((m, i) => h('button', { type: 'button', title: `${fmtDate(m.date)} ${m.title}`, 'aria-label': `${fmtDate(m.date)} ${m.title}`, onclick: () => go(i) })));
    world.setMemories(shown);
    look();
    go(Math.max(0, id ? shown.findIndex((m) => m.id === id) : 0));
    world.start();
    scroller.focus();
    if (import.meta.env.DEV) Object.assign(window, { __walk: { world, info: () => info } });
  }
  bar.append(iconButton('close', '걷기 끝내기', () => (location.hash = '#/revisit')));
  return { el: root, title: '입체로 걷기', mounted: () => void start().catch((e) => (wait.textContent = `길을 열지 못했습니다: ${(e as Error).message}`)), destroy: () => ((gone = true), ctl.abort(), world?.dispose()) };
}
