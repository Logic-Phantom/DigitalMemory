/** 사진 속 볼 거리. u,v 는 0~1(왼쪽 위가 원점) */
export interface Poi {
  u: number;
  v: number;
  kind: 'person' | 'light' | 'detail';
}

/** 입체로 걷기용 분석 결과. 그대로 GPU 에 올릴 수 있는 형태로 저장한다. */
export interface Scene3D {
  /** 색 텍스처 크기 */
  w: number;
  h: number;
  /** 데이터 텍스처 크기 */
  dw: number;
  dh: number;
  /** 뒤→앞 3개 층의 색(가려졌던 곳은 채워져 있음) */
  colors: [Blob, Blob, Blob];
  /** 깊이·알파·마스크(압축). maps.ts 로 푼다 */
  maps: Blob;
  pois: Poi[];
  /** 사진 평균색(공기 색) */
  tint: [number, number, number];
  /** 사진 안에 띄울 입자 */
  particle: 'none' | 'snow' | 'petal' | 'leaf' | 'dust';
  /** ai = 모델로 분석, basic = 색상 규칙만으로 분석 */
  quality: 'ai' | 'basic';
}

/** 입체로 걷기에 넘기는 한 장. 1.x 의 저장 형식이기도 하다(옛 DB `digital-memory`). */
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

// ---------- 2.0 ----------

/** 촬영일을 어디서 알았는지. file 은 파일 수정일이라 틀릴 수 있어 화면에 알린다 */
export type DateSource = 'exif' | 'video' | 'google' | 'file' | 'user' | 'legacy';

export interface Change {
  at: number;
  /** 바꾸기 전 값 */
  before: Partial<Pick<MemoryRecord, EditableField>>;
}
export type EditableField = 'title' | 'description' | 'capturedAt' | 'location' | 'latitude' | 'longitude' | 'people' | 'tags' | 'albums' | 'category' | 'mood';

export interface MemoryRecord {
  id: string;
  title: string;
  description: string;
  capturedAt: number;
  dateSource: DateSource;
  createdAt: number;
  updatedAt: number;
  location: string;
  latitude?: number;
  longitude?: number;
  people: string[];
  tags: string[];
  albums: string[];
  category: string;
  mood: string;
  mediaIds: string[];
  /** 사용자가 직접 이은 기억 */
  relatedMemoryIds: string[];
  /** 자동으로 이어졌지만 사용자가 끊은 기억 */
  hiddenRelatedIds: string[];
  /** tags 가운데 AI 가 제안하고 사용자가 확인한 것 */
  aiTags?: string[];
  /** 사용자가 아니라고 한 제안. 다시 묻지 않고 검색에서도 쓰지 않는다 */
  rejectedTags?: string[];
  /** 장소 이름을 어떻게 알았는지. gps = 좌표 근처의 지명을 사용자가 확인함. 없으면 직접 적은 것 */
  placeSource?: 'user' | 'gps';
  /** 사용자가 받아들인 AI 요약 */
  aiSummary: string;
  isFavorite: boolean;
  isArchived: boolean;
  /** 휴지통에 넣은 시각 */
  deletedAt?: number;
  viewedAt?: number;
  source: 'file' | 'google';
  sourceId?: string;
  history: Change[];
}

export type MediaType = 'image' | 'video' | 'audio';

export interface MediaAsset {
  id: string;
  memoryId: string;
  type: MediaType;
  fileName: string;
  mimeType: string;
  fileSize: number;
  width: number;
  height: number;
  /** 초 */
  duration: number;
  capturedAt: number;
  checksum: string;
  /** 카메라 이름처럼 화면에 보여 줄 촬영 정보 */
  metadata: Record<string, string>;
  /** 색과 밝기 분포. 모델 없이 비슷한 분위기를 찾는 데 쓴다 */
  signature?: number[];
  /** 음성을 받아 적은 글(사용자가 고칠 수 있음) */
  transcript?: string;
}

/** files 저장소의 종류. original 은 절대 덮어쓰지 않는다. sphere 는 AI 가 사진 바깥을 그려 넣은 360도 그림 */
export type FileKind = 'original' | 'thumb' | 'view' | 'sphere';

/** AI 결과의 갈래. analysis = 원본을 읽고 추정한 것, generated = 원본에 없던 것을 만든 것 */
export type Provenance = 'analysis' | 'generated';
export type DerivedKind = 'sphere' | 'depth' | 'transcript' | 'labels';
/**
 * AI 가 만든 것의 출처. 결과물은 files·walks·media 에 있고 여기에는 무엇으로 언제 만들었는지와 확인 여부만 둔다.
 * 원본, 직접 적은 글과 저장소가 달라 이 기록이나 결과물을 지워도 원본은 그대로다.
 */
export interface DerivedRecord {
  /** `${kind}:${sourceAssetId}` */
  id: string;
  kind: DerivedKind;
  provenanceType: Provenance;
  memoryId: string;
  sourceAssetId: string;
  createdAt: number;
  updatedAt: number;
  /** 빈 글자 = 이 기록을 두기 전에 만들어져 알 수 없음 */
  modelId: string;
  modelVersion: string;
  generationStatus: 'done' | 'failed';
  /** unverified = 추정, confirmed = 사용자가 맞다고 함, edited = 사용자가 고침 */
  verificationStatus: 'unverified' | 'confirmed' | 'edited';
  /** kind 가 labels 일 때 사진에 보이는 것의 추정과 확률 */
  labels?: { label: string; p: number }[];
  /** 실패한 까닭 */
  error?: string;
}

/** 여러 기억을 하나로 묶은 것. 기억은 그대로 있고 id 만 모아 둔다 */
export interface MemoryGroup {
  id: string;
  title: string;
  description: string;
  memoryIds: string[];
  createdAt: number;
  updatedAt: number;
  /** suggested = 자동 제안을 사용자가 받아들임 */
  source: 'user' | 'suggested';
}

export interface AIIndexRecord {
  /** `${종류}:${기억 id}` */
  id: string;
  memoryId: string;
  modelId: string;
  embedding: Float32Array;
  indexedAt: number;
  /** 무엇으로 만들었는지. 글이 바뀌면 달라져서 다시 만든다 */
  indexVersion: string;
}

/** 촬영해서 만든 3D 공간(Gaussian Splatting) */
export interface SpaceAsset {
  id: string;
  title: string;
  description: string;
  fileFormat: string;
  fileName: string;
  fileSize: number;
  relatedMemoryIds: string[];
  createdAt: number;
}
