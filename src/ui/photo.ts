// 썸네일 표시. 화면 근처에 있는 사진만 메모리에 올리고 멀어지면 내려놓는다.
import { bestFile, coverOf } from '../data/repo';
import { showPlace } from '../data/settings';
import type { MediaAsset, MemoryRecord } from '../data/types';
import { fmtDate, fmtTime, h, icon } from './dom';

interface Slot {
  asset: MediaAsset;
  kind: 'thumb' | 'view';
  url?: string;
  near: boolean;
}
const slots = new WeakMap<Element, Slot>();
async function show(img: HTMLImageElement, s: Slot) {
  s.near = true;
  if (s.url) return;
  try {
    const b = await bestFile(s.asset, s.kind);
    if (!s.near || s.url) return;
    img.src = s.url = URL.createObjectURL(b);
  } catch {
    img.closest('.ph')?.classList.add('broken');
  }
}
const io = new IntersectionObserver(
  (es) => {
    for (const e of es) {
      const s = slots.get(e.target);
      if (!s) continue;
      if (e.isIntersecting) void show(e.target as HTMLImageElement, s);
      else {
        s.near = false;
        if (!s.url) continue;
        URL.revokeObjectURL(s.url);
        delete s.url;
        e.target.removeAttribute('src');
        e.target.classList.remove('on');
      }
    }
  },
  { rootMargin: '900px 400px' },
);

export function photo(asset: MediaAsset, alt: string, kind: 'thumb' | 'view' = 'thumb'): HTMLElement {
  if (asset.type === 'audio') return h('span', { class: 'ph audio' }, `음성 ${fmtTime(asset.duration)}`);
  const img = h('img', { alt, decoding: 'async', draggable: false, onload: () => img.classList.add('on') });
  slots.set(img, { asset, kind, near: false });
  io.observe(img);
  const box = h('span', { class: 'ph' }, img);
  if (asset.type === 'video') box.append(h('span', { class: 'dur' }, icon('play'), fmtTime(asset.duration)));
  return box;
}
/** 화면에서 치울 때 메모리를 바로 돌려준다 */
export function release(root: ParentNode) {
  root.querySelectorAll('.ph img').forEach((i) => {
    io.unobserve(i);
    const s = slots.get(i);
    if (s) {
      s.near = false;
      if (s.url) URL.revokeObjectURL(s.url);
      delete s.url;
    }
  });
}

export const placeOf = (m: MemoryRecord) => (showPlace() ? m.location : '');
export const nameOf = (m: MemoryRecord) => m.title || placeOf(m) || fmtDate(m.capturedAt);
/** 목록에서 누르면 상세로 가는 사진 한 장 */
export function tile(m: MemoryRecord, o: { caption?: string | Node; style?: string } = {}): HTMLAnchorElement {
  const c = coverOf(m);
  return h('a', { class: 'tile', href: `#/m/${m.id}`, style: o.style, 'data-id': m.id, 'aria-label': `${fmtDate(m.capturedAt)} ${m.title}`.trim() },
    c ? photo(c, m.title || `${fmtDate(m.capturedAt)}에 찍은 사진`) : h('span', { class: 'ph text' }, m.title || m.description.slice(0, 80) || '음성 기록'),
    m.isFavorite && h('span', { class: 'fav', title: '즐겨찾기' }, icon('heart')),
    o.caption && h('span', { class: 'cap' }, o.caption));
}
/** 가로로 늘어놓은 사진 줄 */
export const strip = (list: MemoryRecord[], cap: (m: MemoryRecord) => string = (m) => `${fmtDate(m.capturedAt)}${placeOf(m) ? `, ${placeOf(m)}` : ''}`) =>
  h('div', { class: 'strip' }, list.map((m) => {
    const c = coverOf(m);
    return tile(m, { caption: cap(m), style: `--r:${c?.height ? Math.min(1.8, Math.max(0.6, c.width / c.height)) : 1}` });
  }));

/** 사진 비율을 지키면서 줄 너비를 꽉 채운다 */
export function justify(ratios: number[], width: number, target: number, gap: number): { w: number; h: number }[] {
  const out: { w: number; h: number }[] = [];
  let from = 0;
  let sum = 0;
  ratios.forEach((r, i) => {
    sum += r;
    const n = i - from + 1;
    const hgt = (width - gap * (n - 1)) / sum;
    const last = i === ratios.length - 1;
    if (hgt > target && !last) return;
    // 마지막 줄은 지나치게 커지지 않는 만큼만 늘린다
    const height = Math.min(hgt, last ? target * 1.5 : Infinity);
    for (let k = from; k <= i; k++) out.push({ w: ratios[k]! * height, h: height });
    from = i + 1;
    sum = 0;
  });
  return out;
}
export const ratioOf = (m: MemoryRecord) => {
  const c = coverOf(m);
  // 아주 긴 파노라마나 세로 캡처가 줄을 망가뜨리지 않게 한다
  return c?.width && c.height ? Math.min(2.6, Math.max(0.5, c.width / c.height)) : 1.2;
};
