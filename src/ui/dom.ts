// 화면을 만드는 작은 도구들
type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k in e && !k.startsWith('aria') && k !== 'list' && k !== 'form') Object.assign(e, { [k]: v });
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...children.flat().filter((c) => c !== false && c !== null && c !== undefined).map((c) => (c instanceof Node ? c : String(c))));
  return e;
}
/** @param kind primary = 화면에서 가장 중요한 일 하나, danger = 되돌리기 어려운 일 */
export const button = (text: Child, onclick: (e: MouseEvent) => void, kind = '', props: Props = {}) => h('button', { type: 'button', class: `btn ${kind}`.trim(), onclick, ...props }, text);

const PATHS: Record<string, string> = {
  close: 'M5 5l14 14M19 5L5 19',
  prev: 'M15 4l-8 8 8 8',
  next: 'M9 4l8 8-8 8',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.500 15.4 12 20 12 20z',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  search: 'M10.500 4a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zM15.300 15.300L20.500 20.500',
  plus: 'M12 5v14M5 12h14',
  play: 'M8 5.500v13l10.500-6.500z',
  check: 'M5 12.500l4.500 4.500L19 7.500',
};
export function icon(name: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `icon i-${name}`);
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]!);
  s.append(p);
  return s;
}
export const iconButton = (name: string, label: string, onclick: (e: MouseEvent) => void, cls = '') => h('button', { type: 'button', class: `ib ${cls}`.trim(), 'aria-label': label, title: label, onclick }, icon(name));

// ---------- 알림 ----------
let toastEl: HTMLElement | null = null;
let timer = 0;
export function toast(text: string, o: { stay?: boolean; action?: [label: string, run: () => void] } = {}) {
  toastEl ??= h('div', { class: 'toast', role: 'status' });
  // 대화상자는 최상위 층에 뜨므로 알림도 그 안으로 옮겨야 보인다
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.fullscreenElement ?? document.body;
  if (toastEl.parentElement !== host) host.append(toastEl);
  toastEl.replaceChildren(h('span', {}, text));
  if (o.action) {
    const [label, run] = o.action;
    toastEl.append(button(label, () => (hideToast(), run()), 'link'));
  }
  toastEl.hidden = false;
  clearTimeout(timer);
  if (!o.stay) timer = window.setTimeout(hideToast, o.action ? 9000 : 5000);
}
export function hideToast() {
  if (toastEl) toastEl.hidden = true;
}

// ---------- 대화상자 ----------
export function dialog(title: string, body: (close: (v?: string) => void) => Child[], cls = ''): Promise<string> {
  const d = h('dialog', { class: `dlg ${cls}`.trim(), 'aria-label': title });
  const close = (v = '') => d.close(v);
  d.append(h('header', {}, h('h2', {}, title), iconButton('close', '닫기', () => close())), ...(body(close).filter(Boolean) as (Node | string)[]));
  document.body.append(d);
  // 바깥을 눌러 닫기. 글을 긁다가 밖에서 놓은 것은 닫기로 치지 않는다
  let down = false;
  d.addEventListener('pointerdown', (e) => (down = e.target === d));
  d.addEventListener('click', (e) => e.target === d && down && !d.classList.contains('hold') && close());
  d.showModal();
  return new Promise((ok) =>
    d.addEventListener('close', () => {
      if (toastEl && d.contains(toastEl)) document.body.append(toastEl);
      d.remove();
      ok(d.returnValue);
    }),
  );
}
export const confirm = async (title: string, text: string, yes: string, danger = true) =>
  (await dialog(title, (close) => [h('p', { class: 'body' }, text), h('div', { class: 'row end' }, button('취소', () => close()), button(yes, () => close('yes'), danger ? 'danger' : 'primary'))])) === 'yes';

// ---------- 화면이 꺼지지 않게 ----------
let working = 0;
let lock: WakeLockSentinel | null = null;
async function keepAwake() {
  if (working && !document.hidden && 'wakeLock' in navigator) lock ??= await navigator.wakeLock.request('screen').catch(() => null);
  lock?.addEventListener('release', () => (lock = null), { once: true });
  if (!working) void lock?.release();
}
document.addEventListener('visibilitychange', () => void keepAwake());
/** 오래 걸리는 일 동안 화면을 켜 두고, 실수로 탭을 닫으면 한 번 묻는다 */
export async function awake<T>(job: Promise<T>): Promise<T> {
  working++;
  void keepAwake();
  try {
    return await job;
  } finally {
    working--;
    void keepAwake();
  }
}
addEventListener('beforeunload', (e) => working && e.preventDefault());

export function saveAs(b: Blob, name: string) {
  const url = URL.createObjectURL(b);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- 표기 ----------
export const WEEK = '일월화수목금토';
export const fmtDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
};
export const fmtLong = (ms: number) => {
  const d = new Date(ms);
  return `${fmtDate(ms)} ${WEEK[d.getDay()]}요일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** datetime-local 입력값 */
export const toLocal = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const splitList = (s: string) => [...new Set(s.split(/[,#\n]/).map((x) => x.trim()).filter(Boolean))];
