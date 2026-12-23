import { describe, expect, it } from 'vitest';
import { ground, sourceLines } from '../src/ai/summary';
import { nearestPlace } from '../src/data/places';
import { mp4Date, signatureDistance, signatureOf } from '../src/data/process';
import { josa, parseQuery } from '../src/data/query';
import { blank } from '../src/data/repo';
import { countPlaces, digest, related, revisit, search } from '../src/data/search';
import type { MemoryRecord } from '../src/data/types';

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
