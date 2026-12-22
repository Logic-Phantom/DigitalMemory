/** 사진 속 볼 거리. u,v 는 0~1(왼쪽 위가 원점) */
export interface Poi {
  u: number;
  v: number;
  kind: 'person' | 'light' | 'detail';
}

/** 깊이·마스크 처리가 끝난 사진. 그대로 GPU 에 올릴 수 있는 형태로 저장한다. */
export interface Scene3D {
  /** 색 텍스처 크기 */
  w: number;
  h: number;
  /** 데이터 텍스처 크기 */
  dw: number;
  dh: number;
  /** 뒤→앞 3개 층의 색(가려졌던 곳은 채워져 있음) */
  colors: [Blob, Blob, Blob];
  /** RGB = 층별 깊이(0 멀다 ~ 255 가깝다), A = 불빛 */
  depth: Uint8Array;
  /** R = 중간 층 알파, G = 앞 층 알파, B = 사람, A = 미사용(255) */
  alpha: Uint8Array;
  /** R = 하늘, G = 물, B = 식물, A = 미사용(255) */
  masks: Uint8Array;
  pois: Poi[];
  /** 사진 평균색(공기 색) */
  tint: [number, number, number];
  /** 사진 안에 띄울 입자 */
  particle: 'none' | 'snow' | 'petal' | 'leaf' | 'dust';
  /** ai = 모델로 분석, basic = 색상 규칙만으로 분석 */
  quality: 'ai' | 'basic';
}

export interface Memory {
  id: string;
  /** 촬영 시각(ms) */
  date: number;
  title: string;
  story: string;
  source: 'sample' | 'file' | 'google';
  /** 구글 포토 항목 id. 같은 사진을 두 번 가져오지 않기 위해 쓴다 */
  sourceId?: string;
  photo: Blob;
  scene: Scene3D;
}
