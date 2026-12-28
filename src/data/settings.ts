// 화면 설정. 비밀 값은 저장하지 않는다. 1.x 가 쓰던 dm.motion, dm.daily, dm.pickLimit 은 그대로 쓴다.
export type Theme = 'auto' | 'light' | 'dark';
export const theme = () => (localStorage.getItem('dm.theme') as Theme | null) ?? 'auto';
export function setTheme(t: Theme) {
  localStorage.setItem('dm.theme', t);
  applyTheme();
}
export function applyTheme() {
  const t = theme();
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#141312' : '#f8f6f2');
}
/** 새로 담은 사진의 주변을 저절로 그릴지. 사진이 기기 밖으로 나가는 일이라 직접 켜기 전에는 꺼져 있다 */
export const autoDraw = () => localStorage.getItem('dm.autodraw') === '1';
export const setAutoDraw = (on: boolean) => localStorage.setItem('dm.autodraw', on ? '1' : '0');
/** 장소 이름과 좌표를 화면에 보일지. 옆 사람에게 보여 줄 때 끌 수 있다 */
export const showPlace = () => localStorage.getItem('dm.place') !== '0';
export const setShowPlace = (on: boolean) => localStorage.setItem('dm.place', on ? '1' : '0');
/** 첫 화면. show = 전시실, archive = 많은 사진을 촘촘히 정리하는 보관 */
export type Home = 'show' | 'archive';
export const home = (): Home => (localStorage.getItem('dm.home') === 'archive' ? 'archive' : 'show');
export function setHome(v: Home) {
  localStorage.setItem('dm.home', v);
  dispatchEvent(new Event('dm:home'));
}
