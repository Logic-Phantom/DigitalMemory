// 사진 속으로: 전시실의 액자를 지나 들어온 화면
import { analyzePhoto } from '../ai/client';
import { bytesOf, downloaded, unavailable } from '../ai/models';
import { DrawError, Drawing, ownerCode, quota, setOwnerCode } from '../ai/surround';
import { explain } from '../data/db';
import { bestFile, coverOf, deleteSphere, getFile, memories, putSphere, putWalk } from '../data/repo';
import { size } from '../data/storage';
import type { MediaAsset, MemoryRecord } from '../data/types';
import type { Inside } from '../engine/inside';
import { awake, button, confirm, dialog, fmtDate, h, iconButton, reduced, toast } from './dom';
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
  let busy = '';
  let drawing: Drawing | null = null;
  const leave = () => (location.hash = '#/');

  const say = (s: string) => {
    busy = s;
    status.textContent = s;
    status.hidden = !s;
  };
  function drawBar(m: MemoryRecord, a: MediaAsset) {
    const off = { disabled: Boolean(busy) };
    bar.replaceChildren(...([
      iconButton('close', '전시실로 나가기', leave),
      h('div', { class: 'name' }, h('b', {}, nameOf(m)), h('span', {}, fmtDate(m.capturedAt))),
      h('span', { class: 'grow' }),
      tilt(),
      button('정면으로', () => inside?.home(), 'quiet'),
      !deep && button('입체로 만들기', () => void addDepth(m, a, true), 'quiet', off),
      sphere ? button('그린 풍경 지우기', () => void removeSphere(m, a), 'quiet', off) : button(drawing ? '이어서 그리기' : '주변까지 되살리기', () => void surround(m, a), '', off),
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
        await putWalk(m.id, s);
      } catch (e) {
        toast(`입체로 만들지 못했습니다: ${explain(e)}`);
      }
      say('');
    }
    if (gone || !s) return gone ? undefined : drawBar(m, a);
    await inside?.setDepth({ id: m.id, date: m.capturedAt, title: nameOf(m), story: '', source: m.source, photo, scene: s });
    deep = true;
    if (!gone) drawBar(m, a);
  }

  // ---------- 바깥 풍경 ----------
  async function unlock(): Promise<boolean> {
    const input = h('input', { type: 'password', autocomplete: 'off', 'aria-label': '주인 암호' });
    const r = await dialog('주인 암호', (close) => [
      h('form', { class: 'fields', onsubmit: (e: Event) => (e.preventDefault(), close('ok')) }, h('p', { class: 'body' }, '다른 사람이 무료 한도를 쓰지 못하게 암호로 잠가 두었습니다. 이 브라우저에 한 번만 넣으면 됩니다.'), h('label', {}, '암호', input),
        h('div', { class: 'row end' }, button('취소', () => close()), h('button', { type: 'submit', class: 'btn primary' }, '확인'))),
    ]);
    if (r !== 'ok' || !input.value.trim()) return false;
    setOwnerCode(input.value.trim());
    return true;
  }
  async function surround(m: MemoryRecord, a: MediaAsset) {
    if (busy) return;
    try {
      if (!ownerCode() && !(await unlock())) return;
      const q = await quota();
      if (!drawing && q.photos < 1) return toast(new DrawError('daily_limit').message);
      if (!drawing && !(await confirm('주변까지 되살리기', `AI 가 사진 바깥의 옆, 뒤, 하늘, 바닥을 상상해 그립니다. 이 사진을 줄인 그림이 Cloudflare 로 보내집니다. Cloudflare 는 학습에 쓰지 않고 처리한 뒤 보관하지 않는다고 밝히고 있습니다. 무료 한도 안에서만 그리며, 오늘 ${q.photos}장을 더 그릴 수 있습니다. 약 1분 걸립니다.`, '이 사진 보내고 그리기', false))) return;
      const ratio = await ratioOf(a);
      drawing ??= new Drawing(await bestFile(a, 'view'), ratio);
      say('주변을 그리는 중');
      drawBar(m, a);
      const b = await awake(drawing.run((n, all) => say(`주변을 그리는 중 ${n + 1}/${all}`), () => gone));
      if (!b) return;
      await putSphere(a.id, b);
      drawing = null;
      await showSphere(b);
    } catch (e) {
      // 암호가 틀렸으면 다음에 다시 묻는다
      if (e instanceof DrawError && e.code === 'locked') setOwnerCode('');
      toast(e instanceof DrawError ? e.message : `그리지 못했습니다: ${explain(e)}`);
    } finally {
      say('');
      if (!gone) drawBar(m, a);
    }
  }
  async function ratioOf(a: MediaAsset) {
    const b = await createImageBitmap(await bestFile(a, 'view'));
    const r = b.width / b.height;
    b.close();
    return r;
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
    if (!m || a?.type !== 'image') return void (bar.replaceChildren(iconButton('close', '전시실로 나가기', leave)), (where.textContent = '들어갈 사진이 없습니다.'));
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
      bar.replaceChildren(iconButton('close', '전시실로 나가기', leave));
      return void (where.textContent = '이 브라우저에서는 3D 화면(WebGL)을 켤 수 없습니다.');
    }
    inside.onAim = aim;
    aim(true);
    drawBar(m, a);
    canvas.focus();
    requestAnimationFrame(() => requestAnimationFrame(() => (cover.hidden = true)));
    if (import.meta.env.DEV) Object.assign(window, { __inside: inside });
    if (drawn) await showSphere(drawn).then(() => drawBar(m, a)).catch(() => toast('그려 둔 풍경을 읽지 못했습니다.'));
    await addDepth(m, a, false);
  }
  addEventListener('keydown', (e) => e.key === 'Escape' && !document.querySelector('dialog[open]') && leave(), { signal: ctl.signal });
  return {
    el: root,
    title: '사진 속으로',
    mounted: () => void start().catch((e) => (where.textContent = `사진 속으로 들어가지 못했습니다: ${explain(e)}`)),
    destroy: () => {
      gone = true;
      ctl.abort();
      inside?.dispose();
      if (cover.src) URL.revokeObjectURL(cover.src);
    },
  };
}
