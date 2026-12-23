// 사진 확대: 휠, 두 손가락, 두 번 누르기. 확대하지 않았을 때 옆으로 밀면 앞뒤 기억으로 간다
import { clamp } from '../engine/spring';

export function zoomable(stage: HTMLElement, img: HTMLImageElement, o: { swipe: (dir: 1 | -1) => void; deep: () => void }) {
  let k = 1;
  let x = 0;
  let y = 0;
  const pts = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0, d: 0, k: 1, ox: 0, oy: 0 };
  let moved = false;
  const apply = () => {
    const mx = Math.max(0, (img.clientWidth * k - stage.clientWidth) / 2);
    const my = Math.max(0, (img.clientHeight * k - stage.clientHeight) / 2);
    x = clamp(x, -mx, mx);
    y = clamp(y, -my, my);
    img.style.transform = k === 1 ? '' : `translate(${x}px, ${y}px) scale(${k})`;
    stage.classList.toggle('zoomed', k > 1);
    if (k > 1.4) o.deep();
  };
  const at = (cx: number, cy: number, next: number) => {
    const r = stage.getBoundingClientRect();
    const [px, py] = [cx - r.left - r.width / 2, cy - r.top - r.height / 2];
    const n = clamp(next, 1, 8);
    x = px - ((px - x) * n) / k;
    y = py - ((py - y) * n) / k;
    k = n;
    apply();
  };
  const center = () => {
    const v = [...pts.values()];
    return { x: v.reduce((s, p) => s + p.x, 0) / v.length, y: v.reduce((s, p) => s + p.y, 0) / v.length, d: v.length > 1 ? Math.hypot(v[0]!.x - v[1]!.x, v[0]!.y - v[1]!.y) : 0 };
  };
  const begin = () => {
    if (pts.size) start = { ...center(), k, ox: x, oy: y };
  };
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    at(e.clientX, e.clientY, k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => e.target === img && at(e.clientX, e.clientY, k > 1 ? 1 : 2.5));
  stage.addEventListener('pointerdown', (e) => {
    if (e.target !== img && e.target !== stage) return;
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    begin();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const c = center();
    if (Math.hypot(c.x - start.x, c.y - start.y) > 6) moved = true;
    if (pts.size > 1 && start.d) at(c.x, c.y, start.k * (c.d / start.d));
    else if (k > 1) {
      x = start.ox + c.x - start.x;
      y = start.oy + c.y - start.y;
      apply();
    }
  });
  const end = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (p && !pts.size && k === 1 && moved && e.type === 'pointerup') {
      const dx = p.x - start.x;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(p.y - start.y) * 1.5) o.swipe(dx < 0 ? 1 : -1);
    }
    begin();
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  return { by: (f: number) => { const r = stage.getBoundingClientRect(); at(r.left + r.width / 2, r.top + r.height / 2, k * f); } };
}
