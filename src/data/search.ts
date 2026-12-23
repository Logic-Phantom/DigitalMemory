// 기억 찾기. 조건(날짜·종류)으로 거른 뒤 적힌 말과 뜻(임베딩)으로 순서를 매긴다.
// 화면이나 저장소를 모르는 순수 함수라 테스트하기 쉽다.
import { distanceKm } from './places';
import { group } from './group';
import type { Query } from './query';
import type { MediaAsset, MemoryRecord } from './types';

export type MediaLookup = (m: MemoryRecord) => MediaAsset[];

/** 임베딩과 일반 검색이 함께 쓰는 글 */
export function textOf(m: MemoryRecord, media: MediaAsset[]): string {
  const d = new Date(m.capturedAt);
  const season = ['겨울', '봄', '여름', '가을'][Math.floor(((d.getMonth() + 1) % 12) / 3)];
  const body = [m.title, m.location, m.albums.join(' '), m.category, m.tags.join(' '), m.people.length ? `${m.people.join(', ')}와 함께` : '', m.mood, m.description, ...media.map((a) => a.transcript ?? '')].filter(Boolean);
  // 적힌 내용이 없는 기억은 날짜만으로 뜻을 만들지 않는다
  return body.length ? `${body.join('. ')}. ${d.getFullYear()}년 ${d.getMonth() + 1}월 ${season}` : '';
}

const FIELDS: [weight: number, get: (m: MemoryRecord, a: MediaAsset[]) => string][] = [
  [3, (m) => m.title],
  [3, (m) => m.location],
  [3, (m) => [...m.people, ...m.tags, ...m.albums].join(' ')],
  [1.5, (m) => m.description],
  [1.5, (m) => `${m.category} ${m.mood}`],
  [1, (_, a) => a.map((x) => `${x.transcript ?? ''} ${x.fileName}`).join(' ')],
];

export function passes(q: Query, m: MemoryRecord, media: MediaAsset[]): boolean {
  if (q.from !== undefined && m.capturedAt < q.from) return false;
  if (q.to !== undefined && m.capturedAt >= q.to) return false;
  if (q.months && !q.months.includes(new Date(m.capturedAt).getMonth() + 1)) return false;
  if (q.favorite && !m.isFavorite) return false;
  return !q.type || media.some((a) => a.type === q.type);
}

/** 한 글자 낱말은 말끝에서만 맞춘다. '산'은 '한라산에서'에 맞고 '산책'에는 맞지 않는다 */
const contains = (text: string, f: string) => (f.length > 1 ? text.includes(f) : new RegExp(`${f}(?=$|[^가-힣]|(에서|에|을|를|이|가|은|는|의|과|와|도|로|으로)(?![가-힣]))`).test(text));

/** 맞은 낱말 수와 점수 */
export function keyword(q: Query, m: MemoryRecord, media: MediaAsset[]): { hits: number; score: number } {
  const text = FIELDS.map(([w, get]) => [w, get(m, media).normalize('NFC').toLowerCase()] as const);
  let hits = 0;
  let score = 0;
  for (const forms of q.terms) {
    let best = 0;
    for (const [w, t] of text) if (forms.some((f) => contains(t, f.toLowerCase()))) best = Math.max(best, w);
    if (best) hits++;
    score += best;
  }
  return { hits, score };
}

export interface Hit {
  memory: MemoryRecord;
  score: number;
  why: 'keyword' | 'meaning' | 'filter';
}

/** 정규화된 벡터끼리의 코사인 유사도 */
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** 평균을 뺀 임베딩 기준. 관계없는 질문은 대체로 0.18 이하였다(docs/LOCAL_AI.md) */
export const MEANING_SURE = 0.19;
const MEANING_MAYBE = 0.1;
const MEANING_BAND = 0.12;

/** 사람 이름과 장소는 곁들인 말이 아니라 조건이다. '아내와 간 제주도'에 다른 곳을 섞지 않는다 */
function facets(q: Query, list: MemoryRecord[], pool: MemoryRecord[]): MemoryRecord[] {
  const isAt = (m: MemoryRecord, forms: string[]) => forms.some((f) => f.length >= 2 && (m.location.includes(f) || m.people.includes(f)));
  const must = q.terms.filter((forms) => list.some((m) => isAt(m, forms)));
  const left = pool.filter((m) => must.every((forms) => isAt(m, forms) || forms.some((f) => f.length >= 2 && `${m.title} ${m.description} ${m.tags.join(' ')}`.includes(f))));
  // 모두 맞는 기억이 없으면 거르지 않고 맞은 말이 많은 순서로 보여 준다
  return left.length ? left : pool;
}

/** @param meaning 기억 id → 질문과의 유사도. 모델을 쓰지 않으면 넘기지 않는다 */
export function search(q: Query, list: MemoryRecord[], media: MediaLookup, meaning?: Map<string, number>): { hits: Hit[]; loose: false | 'period' | 'maybe' } {
  const pool = facets(q, list, list.filter((m) => passes(q, m, media(m))));
  if (!q.terms.length) return { hits: pool.map((memory) => ({ memory, score: 0, why: 'filter' })), loose: false };
  const top = meaning ? pool.reduce((a, m) => Math.max(a, meaning.get(m.id) ?? 0), 0) : 0;
  const floor = Math.max(MEANING_SURE, top - MEANING_BAND);
  const hits: Hit[] = [];
  for (const memory of pool) {
    const k = keyword(q, memory, media(memory));
    const s = meaning?.get(memory.id) ?? 0;
    const near = s >= floor;
    if (k.hits || near) hits.push({ memory, score: k.score + (near ? s * 6 : 0), why: k.hits ? 'keyword' : 'meaning' });
  }
  hits.sort((a, b) => b.score - a.score || b.memory.capturedAt - a.memory.capturedAt);
  if (hits.length) return { hits, loose: false };
  // 뜻이 조금 가까운 것은 확실하지 않다고 알리고 몇 개만 보여 준다
  if (top >= MEANING_MAYBE) {
    const near = pool.map((memory) => ({ memory, score: meaning!.get(memory.id) ?? 0, why: 'meaning' as const })).filter((h) => h.score >= MEANING_MAYBE);
    return { hits: near.sort((a, b) => b.score - a.score).slice(0, 4), loose: 'maybe' };
  }
  // 말이 맞는 기억은 없지만 날짜 조건이 있으면 그 기간을 보여 주고 그렇다고 알린다
  const dated = q.from !== undefined || q.to !== undefined || q.months;
  return { hits: dated ? pool.map((memory) => ({ memory, score: 0, why: 'filter' })) : [], loose: dated && pool.length ? 'period' : false };
}

// ---------- 정리와 통계: 모두 저장된 값만 센다 ----------
const dayOf = (ms: number) => new Date(ms).toDateString();
export interface PlaceCount {
  place: string;
  days: number;
  memories: MemoryRecord[];
}
/** 같은 날 찍은 여러 장은 한 번 간 것으로 센다 */
export function countPlaces(list: MemoryRecord[]): PlaceCount[] {
  return [...group(list.filter((m) => m.location), (m) => m.location)].map(([place, memories]) => ({ place, memories, days: new Set(memories.map((m) => dayOf(m.capturedAt))).size })).sort((a, b) => b.days - a.days || b.memories.length - a.memories.length);
}

export interface Digest {
  from: number;
  to: number;
  count: number;
  places: PlaceCount[];
  people: [string, number][];
  years: { year: number; memories: MemoryRecord[] }[];
}
export function digest(list: MemoryRecord[]): Digest | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a.capturedAt - b.capturedAt);
  const people = new Map<string, number>();
  for (const m of s) for (const p of m.people) people.set(p, (people.get(p) ?? 0) + 1);
  return {
    from: s[0]!.capturedAt, to: s.at(-1)!.capturedAt, count: s.length, places: countPlaces(s), people: [...people].sort((a, b) => b[1] - a[1]),
    years: [...group(s, (m) => new Date(m.capturedAt).getFullYear())].map(([year, memories]) => ({ year, memories })),
  };
}

// ---------- 관련 기억 ----------
export interface Related {
  memory: MemoryRecord;
  score: number;
  why: string;
  pinned: boolean;
}
const shared = (a: string[], b: string[]) => a.filter((x) => b.includes(x));
/** 움직씨나 토씨가 붙은 말은 우연히 겹치기 쉬워 뺀다 */
const words = (m: MemoryRecord) => new Set(`${m.title} ${m.description}`.split(/[\s.,!?~]+/).filter((w) => w.length >= 2 && !/(다|고|서|는|은|게|며|면|지만|에)$/.test(w) && !/^\d+[월일년]?의?$|^기억$/.test(w)));

/** @param sim 두 기억의 뜻 유사도(색인이 없으면 undefined) */
export function related(m: MemoryRecord, list: MemoryRecord[], sim: (a: string, b: string) => number | undefined = () => undefined, max = 8): Related[] {
  const mine = words(m);
  const out: Related[] = [];
  for (const o of list) {
    if (o.id === m.id || m.hiddenRelatedIds.includes(o.id)) continue;
    const pinned = m.relatedMemoryIds.includes(o.id) || o.relatedMemoryIds.includes(m.id);
    const why: [number, string][] = [];
    const days = Math.abs(o.capturedAt - m.capturedAt) / 864e5;
    if (dayOf(o.capturedAt) === dayOf(m.capturedAt)) why.push([3, '같은 날']);
    else if (days < 4) why.push([1.5, '며칠 사이']);
    if (m.location && o.location === m.location) why.push([3, m.location]);
    else if (m.latitude !== undefined && o.latitude !== undefined && distanceKm({ latitude: m.latitude, longitude: m.longitude! }, { latitude: o.latitude, longitude: o.longitude! }) < 3) why.push([2.5, '가까운 곳']);
    const p = shared(m.people, o.people);
    if (p.length) why.push([1.5 * p.length, `${p.join(', ')} 함께`]);
    const t = shared(m.tags, o.tags);
    if (t.length) why.push([1.5 * t.length, t.map((x) => `#${x}`).join(' ')]);
    const al = shared(m.albums, o.albums);
    if (al.length) why.push([1.5, `앨범 ${al[0]}`]);
    const w = [...words(o)].filter((x) => mine.has(x));
    if (w.length) why.push([Math.min(2, w.length), `'${w[0]}'`]);
    const s = sim(m.id, o.id);
    if (s !== undefined && s > 0.42) why.push([(s - 0.42) * 8 + 1.2, '비슷한 이야기']);
    const score = why.reduce((n, x) => n + x[0], 0);
    if (!pinned && score < 1.5) continue;
    why.sort((a, b) => b[0] - a[0]);
    out.push({ memory: o, pinned, score, why: pinned ? '직접 이음' : why.slice(0, 2).map((x) => x[1]).join(' · ') });
  }
  return out.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score).slice(0, max);
}

// ---------- 다시 보는 기억 ----------
export interface Revisit {
  onThisDay: MemoryRecord[];
  yearAgo: MemoryRecord[];
  threeYearsAgo: MemoryRecord[];
  recentPlaces: PlaceCount[];
  unopened: MemoryRecord[];
}
export function revisit(list: MemoryRecord[], now = new Date()): Revisit {
  const around = (years: number) => {
    const c = new Date(now.getFullYear() - years, now.getMonth(), now.getDate(), 12).getTime();
    return list.filter((m) => Math.abs(m.capturedAt - c) <= 7.5 * 864e5);
  };
  const month = now.getTime() - 90 * 864e5;
  return {
    onThisDay: list.filter((m) => {
      const d = new Date(m.capturedAt);
      return d.getMonth() === now.getMonth() && d.getDate() === now.getDate() && d.getFullYear() < now.getFullYear();
    }),
    yearAgo: around(1), threeYearsAgo: around(3),
    recentPlaces: countPlaces(list.filter((m) => m.capturedAt > month && m.capturedAt <= now.getTime())),
    // 담은 지 한 달이 지났고 반년 넘게 열지 않은 것
    unopened: list.filter((m) => now.getTime() - (m.viewedAt ?? m.createdAt) > (m.viewedAt ? 180 : 30) * 864e5).sort((a, b) => (a.viewedAt ?? 0) - (b.viewedAt ?? 0) || a.capturedAt - b.capturedAt),
  };
}
