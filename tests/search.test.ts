import { describe, expect, it } from 'vitest';
import { ground, sourceLines } from '../src/ai/summary';
import { nearestPlace } from '../src/data/places';
import { mp4Date, signatureDistance, signatureOf } from '../src/data/process';
import { josa, parseQuery, without } from '../src/data/query';
import { blank } from '../src/data/repo';
import { countPlaces, digest, related, revisit, search, tally } from '../src/data/search';
import type { MediaAsset, MemoryRecord } from '../src/data/types';

const NOW = new Date(2026, 11, 23, 12);
const q = (s: string) => parseQuery(s, NOW);
const at = (y: number, m: number, d = 1) => new Date(y, m - 1, d, 10).getTime();
const mem = (id: string, p: Partial<MemoryRecord>) => blank({ id, ...p });
const has = (t: string[][], w: string) => t.some((f) => f.includes(w));

const LIST = [
  mem('sea', { title: '여름 바다', location: '강릉', capturedAt: at(2025, 7, 20), people: ['아내'] }),
  mem('jeju', { title: '올레길 여행', location: '제주 서귀포', capturedAt: at(2024, 10, 3), people: ['아내'], tags: ['여행'] }),
  mem('jeju2', { title: '오름', location: '제주 서귀포', capturedAt: at(2024, 10, 3) }),
  mem('cake', { title: '생일 케이크', location: '서울', capturedAt: at(2025, 7, 2) }),
  mem('old', { title: '졸업식', capturedAt: at(2015, 2, 10) }),
];
const run = (s: string, meaning?: Map<string, number>) => search(q(s), LIST, () => [], meaning);
const ids = (s: string) => run(s).hits.map((h) => h.memory.id);

describe('질문 해석', () => {
  it('프롬프트에 나온 예시 질문', () => {
    const a = q('작년 여름에 바다 갔던 사진 찾아줘.');
    expect(a).toMatchObject({ intent: 'find', months: [6, 7, 8], from: new Date(2025, 0).getTime(), to: new Date(2026, 0).getTime() });
    expect(a.terms).toEqual([['바다']]);
    const b = q('아내와 함께 갔던 여행 중 제주도 관련 기억 보여줘.');
    expect(has(b.terms, '아내') && has(b.terms, '제주') && has(b.terms, '여행')).toBe(true);
    expect(b.terms).toHaveLength(3);
    expect(q('작년에 가장 많이 방문했던 장소가 어디야?')).toMatchObject({ intent: 'places', from: new Date(2025, 0).getTime(), terms: [] });
    const d = q('2024년부터 지금까지 여행했던 기록을 정리해줘.');
    expect(d).toMatchObject({ intent: 'digest', from: new Date(2024, 0).getTime() });
    expect(d.to).toBeUndefined();
    expect(has(d.terms, '여행')).toBe(true);
    expect(d.terms).toHaveLength(1);
    expect(q('오래전에 찍은 사진 중 다시 봐야 할 기억을 추천해줘.')).toMatchObject({ intent: 'revisit', terms: [], to: new Date(2023, 11, 23).getTime() });
  });
  it('날짜 표현', () => {
    expect(q('2023년 5월 5일')).toMatchObject({ from: new Date(2023, 4, 5).getTime(), to: new Date(2023, 4, 6).getTime(), terms: [] });
    expect(q('24년 겨울')).toMatchObject({ months: [12, 1, 2], from: new Date(2024, 0).getTime(), to: new Date(2025, 2).getTime() });
    expect(q('3년 전 봄')).toMatchObject({ from: new Date(2023, 0).getTime(), months: [3, 4, 5] });
    expect(q('지난달 영상')).toMatchObject({ from: new Date(2026, 10).getTime(), type: 'video' });
    expect(q('13월').months).toBeUndefined();
  });
  it('비슷하게 생긴 말을 날짜로 잘못 읽지 않는다', () => {
    expect(q('눈사람').terms).toEqual([['눈사람']]);
    expect(q('봄이').labels).toEqual(['봄']);
    expect(q('가을이네 집').terms.length).toBeGreaterThan(0);
    expect(q('').terms).toEqual([]);
  });
});

describe('검색', () => {
  it('조건과 낱말로 찾는다', () => {
    expect(ids('작년 여름에 바다 갔던 사진 찾아줘')).toEqual(['sea']);
    expect(ids('아내와 함께 갔던 여행 중 제주도 관련 기억 보여줘')).toEqual(['jeju']);
    expect(ids('2015년')).toEqual(['old']);
  });
  it('한 글자 낱말은 다른 말의 앞머리에 맞추지 않는다', () => {
    const l = [mem('walk', { title: '운하 산책' }), mem('hill', { title: '한라산에서' })];
    expect(search(q('산에 간 날'), l, () => []).hits.map((h) => h.memory.id)).toEqual(['hill']);
  });
  it('없는 기억은 없다고 한다', () => {
    expect(run('파리 에펠탑')).toEqual({ hits: [], loose: false });
  });
  it('말은 안 맞고 기간만 맞으면 그렇다고 표시한다', () => {
    const r = run('작년 여름 스키장');
    expect(r.loose).toBe('period');
    expect(r.hits.every((h) => h.why === 'filter')).toBe(true);
  });
  it('뜻이 가까운 기억을 더하고 먼 것은 넣지 않는다', () => {
    const r = run('해변', new Map([['sea', 0.3], ['cake', 0.1], ['old', 0.05]]));
    expect(r.hits.map((h) => [h.memory.id, h.why])).toEqual([['sea', 'meaning']]);
  });
});

it('뜻이 애매하면 확실하지 않다고 표시하고, 아주 멀면 내놓지 않는다', () => {
  expect(run('우주선', new Map([['sea', 0.14], ['cake', 0.02]]))).toMatchObject({ loose: 'maybe', hits: [{ memory: { id: 'sea' } }] });
  expect(run('우주선', new Map([['sea', 0.06]])).hits).toEqual([]);
});

describe('정리', () => {
  it('같은 날 여러 장은 한 번 방문으로 센다', () => {
    expect(countPlaces(LIST).find((p) => p.place === '제주 서귀포')).toMatchObject({ days: 1 });
    expect(digest(LIST)).toMatchObject({ count: 5, people: [['아내', 2]] });
    expect(digest([])).toBeNull();
  });
  it('관련 기억: 이은 것이 먼저, 끊은 것은 나오지 않는다', () => {
    const [sea, jeju, jeju2, cake] = LIST as [MemoryRecord, MemoryRecord, MemoryRecord, MemoryRecord];
    expect(related(jeju, LIST)[0]).toMatchObject({ memory: { id: 'jeju2' } });
    expect(related({ ...jeju, hiddenRelatedIds: ['jeju2'] }, LIST).some((r) => r.memory.id === 'jeju2')).toBe(false);
    expect(related({ ...jeju, relatedMemoryIds: ['cake'] }, LIST)[0]).toMatchObject({ memory: cake, pinned: true });
    expect(related(LIST[4]!, [sea, jeju2])).toEqual([]);
  });
  it('다시 보기', () => {
    const l = [mem('t', { capturedAt: at(2025, 12, 23) }), mem('y3', { capturedAt: at(2023, 12, 20) }), mem('n', { capturedAt: NOW.getTime(), createdAt: NOW.getTime() })];
    const r = revisit(l, NOW);
    expect(r.onThisDay.map((m) => m.id)).toEqual(['t']);
    expect(r.yearAgo.map((m) => m.id)).toEqual(['t']);
    expect(r.threeYearsAgo.map((m) => m.id)).toEqual(['y3']);
    expect(r.unopened).toEqual([]);
  });
});

describe('촬영 정보', () => {
  it('가까운 지역만 제안한다', () => {
    expect(nearestPlace(33.25, 126.56)).toBe('제주 서귀포');
    expect(nearestPlace(35.1587, 129.1604)).toBe('부산 해운대');
    expect(nearestPlace(0, -30)).toBeNull();
  });
  it('MP4 만든 시각을 읽는다', async () => {
    const box = (t: string, body: Uint8Array) => {
      const b = new Uint8Array(8 + body.length);
      new DataView(b.buffer).setUint32(0, b.length);
      b.set([...t].map((c) => c.charCodeAt(0)), 4);
      b.set(body, 8);
      return b;
    };
    const v = new Uint8Array(20);
    new DataView(v.buffer).setUint32(4, Date.UTC(2024, 0, 2) / 1000 + 2082844800);
    expect(await mp4Date(new Blob([box('ftyp', new Uint8Array(8)), box('mdat', new Uint8Array(40)), box('moov', box('mvhd', v))]))).toBe(Date.UTC(2024, 0, 2));
    expect(await mp4Date(new Blob([box('ftyp', new Uint8Array(8))]))).toBeNull();
  });
  it('색 분포가 비슷한 사진끼리 가깝다', () => {
    const flat = (r: number, g: number, b: number) => signatureOf(Uint8ClampedArray.from({ length: 1024 }, (_, i) => [r, g, b, 255][i % 4]!));
    expect(signatureDistance(flat(30, 80, 200), flat(40, 90, 210))).toBeLessThan(signatureDistance(flat(30, 80, 200), flat(220, 120, 40)));
  });
});

describe('AI 글', () => {
  it('기록에 없는 해와 장소가 든 문장은 버린다', () => {
    const lines = sourceLines([LIST[1]!], () => []);
    expect(lines[0]).toBe("2024년 10월 3일. 아내와 함께 제주 서귀포 '올레길 여행'.");
    expect(ground('제주 서귀포를 걸었습니다. 2019년에도 갔습니다. 부산 해운대에 들렀습니다. The end.', lines)).toBe('제주 서귀포를 걸었습니다.');
  });
  it('받침에 맞는 조사를 붙인다', () => {
    expect([josa('바다', '이', '가'), josa('민준', '과', '와')]).toEqual(['바다가', '민준과']);
  });
});

describe('근거와 통계', () => {
  const photo = (id: string, n = 1, type: 'image' | 'video' = 'image') => Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, type }) as MediaAsset);
  it('저장된 값과 AI 의 짐작을 구분한다', () => {
    const sure = run('바다').hits[0]!;
    expect(sure).toMatchObject({ memory: { id: 'sea' }, evidence: [{ text: "제목에 '바다'", sure: true }] });
    expect(run('해변', new Map([['sea', 0.3]])).hits[0]!.evidence).toEqual([{ text: '글의 뜻이 가까움 (유사도 0.30)', sure: false }]);
    const heard = search(q('안녕'), [LIST[0]!], () => [{ type: 'audio', transcript: '안녕', fileName: 'a' } as MediaAsset]);
    expect(heard.hits[0]!.evidence).toEqual([{ text: "받아 적은 글에 '안녕'", sure: false }]);
  });
  it('사진을 읽은 결과로 찾되, 거부한 것과 확률이 낮은 것은 쓰지 않는다', () => {
    const l = [mem('p', {}), mem('no', { rejectedTags: ['바다'] }), mem('low', {})];
    const looks = (m: MemoryRecord) => [{ label: '바다', p: m.id === 'low' ? 0.2 : 0.8 }];
    const r = search(q('해변 사진'), l, () => [], undefined, { looks });
    expect(r.hits.map((h) => [h.memory.id, h.why, h.evidence[0]!.sure])).toEqual([['p', 'look', false]]);
  });
  it('여러 갈래로 나뉜 확률은 합쳐 보고, 절반이 안 되는 짐작은 쓰지 않는다', () => {
    // 실제 사진 세 장(붉은 계단, 언덕 마을, 붉은 다리)을 읽은 값
    const read: Record<string, [string, number][]> = {
      stairs: [['전시', 0.37], ['실내', 0.21], ['건축물', 0.16], ['공연', 0.15]],
      village: [['도시', 0.53], ['건축물', 0.33], ['전시', 0.06]],
      bridge: [['전시', 0.28], ['공연', 0.2], ['탈것', 0.14], ['실내', 0.12], ['건축물', 0.08]],
    };
    const l = Object.keys(read).map((id) => mem(id, {}));
    const find = (s: string) => search(q(s), l, () => [], undefined, { looks: (m) => read[m.id]!.map(([label, p]) => ({ label, p })) }).hits;
    for (const s of ['건물 사진', '마을 사진']) expect(find(s).map((h) => h.memory.id)).toEqual(['village']);
    expect(find('건물 사진')[0]!.evidence).toEqual([{ text: "AI 가 사진에서 읽음 '도시' 53%, '건축물' 33%", sure: false }]);
    expect(find('도시 풍경').map((h) => h.memory.id)).toEqual(['village']);
    expect(find('전시 사진')).toEqual([]);
    expect(find('실내 사진')).toEqual([]);
  });
  it('관련 없음은 빼고 맞아요는 앞에 둔다', () => {
    const r = search(q('제주'), LIST, () => [], undefined, { bad: ['jeju'], good: ['jeju2'] });
    expect(r.hits.map((h) => h.memory.id)).toEqual(['jeju2']);
    expect(search(q('여행'), LIST, () => [], undefined, { good: ['cake'] }).hits.map((h) => h.memory.id)).toEqual(['cake', 'jeju']);
  });
  it('사진을 물으면 영상뿐인 기억을 뺀다', () => {
    const l = [mem('v', { title: '바다' }), mem('i', { title: '바다' })];
    const of = (m: MemoryRecord) => photo(m.id, 1, m.id === 'v' ? 'video' : 'image');
    expect(search(q('바다 사진'), l, of).hits.map((h) => h.memory.id)).toEqual(['i']);
    expect(search(q('바다 사진과 영상'), l, of).hits).toHaveLength(2);
  });
  it('세는 질문을 알아듣는다', () => {
    expect(q('사진을 가장 많이 찍은 연도는?')).toMatchObject({ intent: 'stats', stat: 'year', terms: [] });
    expect(q('작년 월별 사진 수')).toMatchObject({ intent: 'stats', stat: 'month', terms: [], from: new Date(2025, 0).getTime() });
    expect(q('사진이 가장 많은 앨범')).toMatchObject({ stat: 'album', terms: [] });
    expect(q('누구랑 가장 많이 찍었어?')).toMatchObject({ stat: 'person' });
    expect(q('2024년에 찍은 사진은 몇 장이야?')).toMatchObject({ stat: 'count', terms: [] });
    expect(q('아내와 찍은 사진 몇 장')).toMatchObject({ stat: 'count' });
    expect(has(q('아내와 찍은 사진 몇 장').terms, '아내')).toBe(true);
    expect(q('가장 많이 간 곳은 어디야?').intent).toBe('places');
    expect(q('해변에서 찍은 사진').intent).toBe('find');
  });
  it('지난 여름과 올 여름', () => {
    expect(q('지난 여름')).toMatchObject({ from: new Date(2026, 5).getTime(), to: new Date(2026, 8).getTime(), terms: [] });
    expect(q('지난 겨울')).toMatchObject({ from: new Date(2025, 11).getTime(), to: new Date(2026, 2).getTime() });
    expect(q('올 여름')).toMatchObject({ from: new Date(2026, 0).getTime(), months: [6, 7, 8], terms: [] });
  });
  it('사진 수와 기억 수, 방문한 날을 따로 센다', () => {
    const l = [mem('a', { location: '강릉', capturedAt: at(2025, 7, 1), latitude: 37.7, longitude: 128.9, albums: ['바다'] }), mem('b', { location: '강릉', capturedAt: at(2025, 7, 2) }), mem('c', { capturedAt: at(2024, 1, 1) })];
    const of = (m: MemoryRecord) => photo(m.id, m.id === 'c' ? 5 : 1);
    expect(countPlaces(l)[0]).toMatchObject({ place: '강릉', days: 2, visits: 1 });
    expect(tally('year', l, of).rows.map((r) => [r.label, r.memories.length, r.photos])).toEqual([['2024년', 1, 5], ['2025년', 2, 2]]);
    expect(tally('album', l, of)).toMatchObject({ rows: [{ label: '바다', photos: 1 }], blank: 2 });
  });
  it('조건을 하나씩 뺄 수 있다', () => {
    const a = q('작년 여름 바다 사진');
    expect([without(a, '여름').months, without(a, '여름').from]).toEqual([undefined, a.from]);
    expect([without(a, '2025년').from, without(a, '2025년').to, without(a, '2025년').months]).toEqual([undefined, undefined, [6, 7, 8]]);
    expect(without(a, '바다').terms).toEqual([]);
  });
});
