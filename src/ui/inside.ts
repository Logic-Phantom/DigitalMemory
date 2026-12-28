// 사진 속으로: 전시실의 액자를 지나 들어온 화면
import { analyzePhoto } from '../ai/client';
import { bytesOf, downloaded, madeBy, unavailable } from '../ai/models';
import { DrawError, quota } from '../ai/surround';
import { explain, getMeta, setMeta } from '../data/db';
import { looksOf } from '../ai/semantic';
import { bestFile, coverOf, deleteSphere, derivedOf, getFile, memories, putWalk } from '../data/repo';
import { size } from '../data/storage';
import type { MediaAsset, MemoryRecord } from '../data/types';
import type { Inside } from '../engine/inside';
import { PRESETS, type Kind } from '../engine/preset';
import { awake, button, confirm, fmtDate, h, iconButton, reduced, toast } from './dom';
import { begun, drawNow, queue } from './drawing';
import { nameOf } from './photo';
import type { View } from './view';
import { standAt } from './space';
import { sceneOf } from './walk';

export function insideView(id: string): View {
  const canvas = h('canvas', { tabIndex: 0, 'aria-label': '사진 속. 끌거나 방향키로 둘러보고, 휠이나 W S 로 다가갑니다.' });
  const cover = h('img', { class: 'cover', alt: '' });
  const bar = h('div', { class: 'bar' });
  const where = h('p', { class: 'where', 'aria-live': 'polite' });
  const status = h('p', { class: 'doing', role: 'status', hidden: true });
  const root = h('main', { class: 'inside' }, cover, canvas, bar, h('div', { class: 'foot' }, where, status));
  const ctl = new AbortController();
  let inside: Inside | null = null;
  let gone = false;
  let deep = false;
  let sphere = false;
  let off = () => {};
  let busy = '';
  let leaving = false;
  async function leave() {
    if (leaving) return;
    leaving = true;
    // 화면 갱신이 멈춘 창에서도 나갈 수 있게 오래 기다리지 않는다
    await Promise.race([inside?.leave(), new Promise((ok) => setTimeout(ok, 1500))]);
    if (!gone) location.hash = '#/';
  }
  /** 3D 를 멈추고 원본 사진을 그대로 보인다 */
  function still(why: string) {
    inside?.dispose();
    inside = null;
    cover.hidden = false;
    cover.classList.add('whole');
    canvas.hidden = true;
    where.textContent = why;
    bar.replaceChildren(iconButton('close', '전시실로 나가기', () => void leave()), h('span', { class: 'grow' }), button('3D 다시 켜기', () => location.reload(), 'quiet'), h('a', { class: 'btn quiet', href: `#/m/${id}` }, '기억 열기'));
  }
  // ---------- 입체감 ----------
  /** 사용자가 사진마다 고른 값. 고르지 않았으면 짐작한 종류를 쓴다 */
  let taste: { kind?: Kind; relief?: number } = {};
  let guessed: Kind = 'plain';
  const keep = () => void setMeta(`depth:${id}`, taste).catch(() => {});
  function depthBox(): HTMLElement {
    const kind = () => taste.kind ?? guessed;
    const range = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round((taste.relief ?? PRESETS[kind()].relief) * 100)), 'aria-label': '입체감', oninput: () => inside?.setRelief(Number(range.value) / 100), onchange: () => ((taste.relief = Number(range.value) / 100), keep()) });
    const pick = h('select', { 'aria-label': '사진 종류', onchange: () => {
      taste = pick.value ? { kind: pick.value as Kind } : {};
      keep();
      inside?.setKind(kind());
      range.value = String(Math.round(PRESETS[kind()].relief * 100));
    } }, h('option', { value: '' }, `저절로 (${PRESETS[guessed].name})`), (Object.keys(PRESETS) as Kind[]).filter((k) => k !== 'plain').map((k) => h('option', { value: k, selected: taste.kind === k }, PRESETS[k].name)));
    return h('details', { class: 'depthbox' }, h('summary', { class: 'btn quiet' }, '입체감'), h('div', {}, h('label', {}, '깊이', range), h('label', {}, '사진 종류', pick), h('small', {}, '사진 한 장으로 추정한 깊이입니다. 가장자리가 늘어나 보이면 깊이를 줄이세요.')));
  }

  const say = (s: string) => {
    busy = s;
    tell();
  };
  const tell = () => {
    const s = busy || (sphere ? '' : queue.state(id));
    status.textContent = s;
    status.hidden = !s;
  };
  function drawBar(m: MemoryRecord, a: MediaAsset) {
    // 사진으로 바꿔 보는 중이면 3D 단추를 다시 그리지 않는다
    if (!inside) return;
    const off = { disabled: Boolean(busy) };
    bar.replaceChildren(...([
      iconButton('close', '전시실로 나가기', () => void leave()),
      h('div', { class: 'name' }, h('b', {}, nameOf(m)), h('span', {}, fmtDate(m.capturedAt))),
      h('span', { class: 'grow' }),
      tilt(),
      button('정면으로', () => inside?.home(), 'quiet'),
      deep && depthBox(),
      !deep && button('입체로 만들기', () => void addDepth(m, a, true), 'quiet', off),
      sphere ? button('그린 풍경 지우기', () => void removeSphere(m, a), 'quiet', off) : button(begun(id) ? '이어서 그리기' : derivedOf(a.id, 'sphere')?.generationStatus === 'failed' ? '주변 다시 그리기' : '주변까지 되살리기', () => void surround(), '', { disabled: Boolean(queue.state(id)) }),
      h('a', { class: 'btn quiet', href: `#/m/${m.id}` }, '기억 열기'),
    ].filter(Boolean) as Node[]));
  }
  const aim = (real: boolean) => (where.textContent = real ? '사진에 찍힌 곳' : sphere ? 'AI 가 상상해 그린 곳. 실제 모습과 다를 수 있습니다' : '사진 바깥');

  let tilting = false;
  function tilt() {
    if (tilting || !matchMedia('(pointer: coarse)').matches || !('DeviceOrientationEvent' in window)) return null;
    return button('기울여 보기', (e) => void (async () => {
      const b = e.currentTarget as HTMLElement;
      const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (D.requestPermission && (await D.requestPermission().catch(() => 'denied')) !== 'granted') return toast('기울기 센서 사용이 허용되지 않았습니다.');
      tilting = true;
      let old: { a: number; b: number } | null = null;
      addEventListener('deviceorientation', (o) => {
        if (o.alpha === null || o.beta === null) return;
        if (old) {
          const da = ((o.alpha - old.a + 540) % 360) - 180;
          inside?.turn((da * Math.PI) / 180, ((o.beta - old.b) * Math.PI) / 180);
        }
        old = { a: o.alpha, b: o.beta };
      }, { signal: ctl.signal });
      b?.remove();
    })(), 'quiet');
  }

  // ---------- 깊이 ----------
  async function addDepth(m: MemoryRecord, a: MediaAsset, ask: boolean) {
    const photo = await bestFile(a, 'view');
    let s = await sceneOf(m).catch(() => null);
    if (!s) {
      const bad = (await unavailable('depth')) ?? (await unavailable('segment'));
      const here = !bad && (await downloaded('depth')) && (await downloaded('segment'));
      // 모델을 새로 받아야 하면 누르기 전에는 시작하지 않는다
      if (!ask && !here) return;
      if (!here && !(await confirm('입체로 만들기', bad ? `${bad} 색으로만 간단히 나눕니다.` : `AI 모델 약 ${size(bytesOf('depth') + bytesOf('segment'))}를 처음 한 번 받아 이 기기에서 깊이를 추정합니다. 사진은 밖으로 보내지 않습니다. 영역을 나누는 모델(SegFormer)은 비상업용 라이선스입니다.`, '만들기', false))) return;
      if (gone || busy) return;
      say('깊이를 재는 중');
      drawBar(m, a);
      try {
        s = await awake(analyzePhoto(photo, m.capturedAt, (x) => busy && say(x)));
        await putWalk(m.id, s, s.quality === 'ai' ? madeBy('depth') : undefined);
      } catch (e) {
        toast(`입체로 만들지 못했습니다: ${explain(e)}`);
      }
      say('');
    }
    if (gone || !s) return gone ? undefined : drawBar(m, a);
    const [k, t] = await Promise.all([inside?.setDepth({ id: m.id, date: m.capturedAt, title: nameOf(m), story: '', source: m.source, photo, scene: s }, looksOf(m)), getMeta<typeof taste>(`depth:${id}`).catch(() => undefined)]);
    if (gone || !k) return;
    guessed = k;
    taste = t ?? {};
    const use = taste.kind && taste.kind in PRESETS ? taste.kind : guessed;
    inside?.setKind(use, taste.relief);
    deep = true;
    if (!gone) drawBar(m, a);
  }

  // ---------- 바깥 풍경 ----------
  async function surround() {
    try {
      const q = begun(id) ? null : await quota();
      if (q && q.photos < 1) return toast(new DrawError('daily_limit').message);
      if (q && !(await confirm('주변까지 되살리기', `AI 가 사진 바깥의 옆, 뒤, 하늘, 바닥을 상상해 그립니다. 이 사진을 줄인 그림이 Cloudflare 로 보내집니다. Cloudflare 는 학습에 쓰지 않고 처리한 뒤 보관하지 않는다고 밝히고 있습니다. 무료 한도 안에서만 그리며, 오늘 ${q.photos}장을 더 그릴 수 있습니다. 약 1분 걸리고, 다른 화면으로 가도 계속 그립니다.`, '이 사진 보내고 그리기', false))) return;
      drawNow(id);
    } catch (e) {
      toast(e instanceof DrawError ? e.message : `그리지 못했습니다: ${explain(e)}`);
    }
  }
  async function showSphere(b: Blob) {
    const bmp = await createImageBitmap(b);
    if (gone || !inside) return bmp.close();
    inside.setPano(bmp);
    sphere = true;
  }
  async function removeSphere(m: MemoryRecord, a: MediaAsset) {
    if (!(await confirm('그린 풍경 지우기', 'AI 가 그린 바깥 풍경만 지웁니다. 사진은 그대로입니다. 다시 그리면 오늘의 무료 한도를 씁니다.', '지우기'))) return;
    await deleteSphere(a.id);
    sphere = false;
    inside?.setPano(null);
    drawBar(m, a);
  }

  async function start() {
    const m = memories.get(id);
    const a = m && coverOf(m);
    if (!m || a?.type !== 'image') return void (bar.replaceChildren(iconButton('close', '전시실로 나가기', () => void leave())), (where.textContent = '들어갈 사진이 없습니다.'));
    standAt(id);
    const file = await bestFile(a, 'view');
    if (gone) return;
    // 3D 가 준비될 때까지 같은 자리에 사진을 띄워 끊기지 않게 한다
    cover.src = URL.createObjectURL(file);
    const [{ Inside }, photo, air, drawn] = await Promise.all([import('../engine/inside'), createImageBitmap(file), createImageBitmap(file, { resizeWidth: 24, resizeHeight: 24, resizeQuality: 'high' }), getFile(a.id, 'sphere')]);
    if (gone) return;
    try {
      inside = new Inside(canvas, photo, air, reduced());
    } catch {
      bar.replaceChildren(iconButton('close', '전시실로 나가기', () => void leave()));
      return void (where.textContent = '이 브라우저에서는 3D 화면(WebGL)을 켤 수 없습니다.');
    }
    inside.onAim = aim;
    inside.onLost = () => still('그래픽 장치가 끊겨 사진을 그대로 보여 줍니다.');
    inside.onSlow = () => toast('이 기기에서는 3D 가 느립니다.', { action: ['사진으로 보기', () => still('사진을 그대로 보여 줍니다.')] });
    aim(true);
    drawBar(m, a);
    canvas.focus();
    requestAnimationFrame(() => requestAnimationFrame(() => inside && (cover.hidden = true)));
    if (import.meta.env.DEV) Object.assign(window, { __inside: inside });
    if (drawn) await showSphere(drawn).then(() => drawBar(m, a)).catch(() => toast('그려 둔 풍경을 읽지 못했습니다.'));
    // 뒤에서 그리는 중이면 진행을 보이고, 끝나면 바로 펼친다
    let was = '';
    const follow = () => {
      const s = queue.state(id);
      tell();
      if (Boolean(s) === Boolean(was)) return void (was = s);
      was = s;
      drawBar(m, a);
      if (!s && !sphere) void getFile(a.id, 'sphere').then((b) => (b && !gone ? showSphere(b) : undefined)).then(() => gone || (tell(), drawBar(m, a)));
    };
    off = queue.listen(follow);
    follow();
    await addDepth(m, a, false);
  }
  addEventListener('keydown', (e) => e.key === 'Escape' && !document.querySelector('dialog[open]') && void leave(), { signal: ctl.signal });
  return {
    el: root,
    title: '사진 속으로',
    mounted: () => void start().catch((e) => (where.textContent = `사진 속으로 들어가지 못했습니다: ${explain(e)}`)),
    destroy: () => {
      gone = true;
      off();
      ctl.abort();
      inside?.dispose();
      if (cover.src) URL.revokeObjectURL(cover.src);
    },
  };
}
