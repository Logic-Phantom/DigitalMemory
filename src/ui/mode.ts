// 첫 화면을 전시와 보관 사이에서 바꾸는 스위치
import { home, setHome } from '../data/settings';
import { h } from './dom';

export const homeSwitch = () =>
  h('div', { class: 'switch', role: 'group', 'aria-label': '첫 화면 보기 방식' }, ([['show', '전시', '전시실에 걸어 천천히 봅니다'], ['archive', '보관', '많은 사진을 촘촘히 놓고 정리합니다']] as const).map(([v, t, note]) => h('button', { type: 'button', title: note, 'aria-pressed': String(home() === v), onclick: () => home() !== v && setHome(v) }, t)));
