// 사진의 종류에 따라 얼마나 깊게 펼치고 얼마나 움직이게 할지 정한다.
// 사진 한 장으로 추정한 깊이라 많이 움직이면 가장자리가 늘어난다. 사람과 가까운 물건일수록 조심한다.
import type { Maps } from '../data/maps';

export type Kind = 'plain' | 'person' | 'group' | 'land' | 'indoor' | 'building' | 'object';
export interface Preset {
  name: string;
  /** 깊이를 펼치는 정도. 0 = 평면, 1 = 추정한 그대로 */
  relief: number;
  /** 앞으로 다가갈 수 있는 정도(0~1) */
  step: number;
  /** 옆으로 움직일 수 있는 거리 */
  side: number;
  /** 가만히 있을 때의 흔들림 */
  sway: number;
}
export const PRESETS: Record<Kind, Preset> = {
  plain: { name: '알 수 없음', relief: 0.75, step: 0.8, side: 0.55, sway: 0.7 },
  person: { name: '인물', relief: 0.55, step: 0.6, side: 0.35, sway: 0.5 },
  group: { name: '여러 사람', relief: 0.45, step: 0.5, side: 0.3, sway: 0.4 },
  land: { name: '풍경', relief: 1, step: 1, side: 0.8, sway: 1 },
  indoor: { name: '실내', relief: 0.7, step: 0.7, side: 0.5, sway: 0.6 },
  building: { name: '건축', relief: 0.6, step: 0.8, side: 0.5, sway: 0.6 },
  object: { name: '음식·사물', relief: 0.5, step: 0.5, side: 0.3, sway: 0.4 },
};

/** 사진을 읽은 결과의 갈래 이름을 종류로 바꾼다 */
const BY_LABEL: Record<string, Kind> = { 음식: 'object', 카페: 'indoor', 실내: 'indoor', 전시: 'indoor', 건축물: 'building', 도시: 'building', 바다: 'land', 산: 'land', 숲: 'land', 하늘: 'land', '호수·강': 'land', 꽃: 'object', 문서: 'object' };

/**
 * 영역 지도와, 있으면 사진을 읽은 결과로 종류를 짐작한다. 어느 쪽도 뚜렷하지 않으면 덜 움직이는 plain 을 쓴다.
 * 사람이 보이면 다른 무엇보다 사람을 먼저 지킨다.
 */
export function kindOf(m: Pick<Maps, 'alpha' | 'masks'>, w: number, h: number, labels: { label: string; p: number }[] = []): Kind {
  const n = w * h;
  const columns = new Uint32Array(w);
  let people = 0;
  let sky = 0;
  let nature = 0;
  for (let i = 0; i < n; i++) {
    if (m.alpha[i * 4 + 2]! > 127) {
      people++;
      columns[i % w]!++;
    }
    if (m.masks[i * 4]! > 127) sky++;
    if (m.masks[i * 4 + 1]! > 127 || m.masks[i * 4 + 2]! > 127) nature++;
  }
  if (people / n > 0.03) {
    // 사람이 있는 세로줄이 떨어져 두 무리 이상이면 여러 사람으로 본다. 붙어 선 사람들은 넓이로 짐작한다
    let runs = 0;
    let wide = 0;
    let len = 0;
    for (let x = 0; x <= w; x++) {
      if (x < w && columns[x]! > h * 0.06) {
        len++;
        wide++;
        continue;
      }
      if (len > w * 0.03) runs++;
      len = 0;
    }
    return runs > 1 || wide > w * 0.6 ? 'group' : 'person';
  }
  const top = [...labels].sort((a, b) => b.p - a.p)[0];
  if (top && top.p >= 0.5 && BY_LABEL[top.label]) return BY_LABEL[top.label]!;
  return sky / n > 0.12 || (sky + nature) / n > 0.4 ? 'land' : 'plain';
}
