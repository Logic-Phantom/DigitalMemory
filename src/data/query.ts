// 한국어 질문을 조건으로 바꾼다. 모델 없이도 날짜·종류·키워드로 찾을 수 있게 한다.
export type Intent = 'find' | 'places' | 'digest' | 'revisit' | 'stats';
/** 저장된 값을 세어 답하는 질문의 기준 */
export type Stat = 'year' | 'month' | 'album' | 'person' | 'count';
export interface Query {
  text: string;
  intent: Intent;
  stat?: Stat;
  /** [from, to) */
  from?: number;
  to?: number;
  /** 1~12. 해가 정해지지 않은 계절·달 */
  months?: number[];
  type?: 'image' | 'video' | 'audio';
  favorite?: boolean;
  /** 남은 낱말. 뒤에 붙은 조사를 뗀 모양도 함께 둔다 */
  terms: string[][];
  /** 화면에 보여 줄 해석 결과 */
  labels: string[];
}

const SEASON: Record<string, number[]> = { 봄: [3, 4, 5], 여름: [6, 7, 8], 가을: [9, 10, 11], 겨울: [12, 1, 2] };
const JOSA = /(에서는|에서의|에서|에게|으로|이랑|하고|까지|부터|처럼|보다|에는|에|로|과|와|을|를|은|는|이|가|의|도|랑|만)$/;
// 찾는 말이지 찾을 내용이 아닌 낱말
const NOISE = /^(사진(들)?|영상|동영상|음성|녹음|기억(들)?|추억|기록(들)?|관련(된|한)?|중(에서|에)?|것|거|곳|장소|어디|어디야|언제|무엇|뭐|누구|나|내|내가|우리|그|저|이|좀|다시|봐야|볼|할|때|적|쯤|정도|가장|제일|많이|자주|비슷한|분위기|전체|모두|모든|전부|지금|현재|함께|같이|그날|날|했던|하던|있는|있던|있었던|나온|나오는|대한|대해|오래전|옛날|예전|최근|즐겨찾기)$|^(찾|보여|알려|추천|정리|요약|갔|가던|가서|다녀|방문|찍|했|만났|보고)/;

/** 세는 질문에서만 뜻이 없는 낱말 */
const COUNTING = /^(연도|년도|해|달|월|월별|연도별|달마다|앨범|사람|인물|어느|어떤|총|수|개수|횟수|얼마나|누구(야|지)?|몇|몇?(장|개|번)(이야|야|이지|이나|인지|인가|일까)?)$|^많/;

/** 받침에 맞는 조사를 붙인다. josa('바다', '이', '가') → '바다가' */
export const josa = (w: string, closed: string, open: string) => w + ((w.charCodeAt(w.length - 1) - 0xac00) % 28 > 0 ? closed : open);

export function parseQuery(text: string, now = new Date()): Query {
  let s = ` ${text.normalize('NFC').replace(/[?!.,"'“”‘’~]/g, ' ')} `;
  const q: Query = { text, intent: 'find', terms: [], labels: [] };
  const Y = now.getFullYear();
  const M = now.getMonth();
  const at = (y: number, m = 0, d = 1) => new Date(y, m, d).getTime();
  const take = (re: RegExp, f: (m: RegExpExecArray) => void) => {
    const m = re.exec(s);
    if (!m) return false;
    s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
    f(m);
    return true;
  };
  const range = (from: number | undefined, to: number | undefined, label: string) => {
    if (from !== undefined) q.from = from;
    if (to !== undefined) q.to = to;
    q.labels.push(label);
  };
  const full = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

  const most = /가장|제일|많|자주/.test(s);
  if (/(가장|제일|많이|자주).*(장소|곳|어디)|(장소|곳|어디).*(가장|제일|많이|자주)/.test(s)) q.intent = 'places';
  else if (most && /앨범/.test(s)) (q.intent = 'stats'), (q.stat = 'album');
  else if (most && /누구|사람|인물/.test(s)) (q.intent = 'stats'), (q.stat = 'person');
  else if (/월별|달마다|어느\s*달/.test(s) || (most && /(?<![가-힣])달(?![가-힣]{2})/.test(s))) (q.intent = 'stats'), (q.stat = 'month');
  else if (/연도별|년도별/.test(s) || (most && /연도|년도|(?<![가-힣])해(?![가-힣]{2})/.test(s))) (q.intent = 'stats'), (q.stat = 'year');
  else if (/몇\s*(장|개|번)|개수|횟수/.test(s)) (q.intent = 'stats'), (q.stat = 'count');
  else if (/정리|요약/.test(s)) q.intent = 'digest';
  else if (/추천|다시 (봐야|볼)/.test(s)) q.intent = 'revisit';

  // ---------- 기간 ----------
  let year: number | undefined;
  const span =
    take(/(\d{4}|\d{2})년\s*부터\s*(\d{4}|\d{2})년\s*(까지)?/, (m) => range(at(full(m[1]!)), at(full(m[2]!) + 1), `${full(m[1]!)}~${full(m[2]!)}년`)) ||
    take(/(\d{4}|\d{2})년\s*(부터|이후로?)\s*((지금|현재|오늘)까지)?/, (m) => range(at(full(m[1]!)), undefined, `${full(m[1]!)}년부터`)) ||
    take(/(\d{4}|\d{2})년\s*(이전|전에)/, (m) => range(undefined, at(full(m[1]!)), `${full(m[1]!)}년 이전`)) ||
    take(/최근\s*(\d+)\s*(년|개월|달)/, (m) => range(m[2] === '년' ? at(Y - Number(m[1]), M, now.getDate()) : at(Y, M - Number(m[1]), now.getDate()), undefined, `최근 ${m[1]}${m[2]}`));
  if (!span) {
    void (
      // '지난 여름'은 가장 가까운, 이미 시작한 그 철이다
      take(/지난\s*(봄|여름|가을|겨울)(?![가-힣]{2})/, (m) => {
        const first = SEASON[m[1]!]![0]! - 1;
        const y = at(Y, first + 3) <= now.getTime() ? Y : Y - 1;
        range(at(y, first), at(y, first + 3), `${y}년 ${m[1]}`);
      }) ||
      take(/재작년/, () => (year = Y - 2)) ||
      take(/작년|지난\s*해/, () => (year = Y - 1)) ||
      take(/올해|금년|(?<![가-힣])올(?=\s*(봄|여름|가을|겨울))/, () => (year = Y)) ||
      take(/(\d+)\s*년\s*전/, (m) => (year = Y - Number(m[1]))) ||
      take(/(?<!\d)(\d{4}|\d{2})\s*년/, (m) => (year = full(m[1]!))) ||
      take(/(?<!\d)((?:19|20)\d{2})(?!\d)/, (m) => (year = Number(m[1]))) ||
      take(/지난\s*달/, () => range(at(Y, M - 1), at(Y, M), '지난달')) ||
      take(/이번\s*달/, () => range(at(Y, M), at(Y, M + 1), '이번 달')) ||
      take(/지난\s*주/, () => range(at(Y, M, now.getDate() - now.getDay() - 7), at(Y, M, now.getDate() - now.getDay()), '지난주')) ||
      take(/어제/, () => range(at(Y, M, now.getDate() - 1), at(Y, M, now.getDate()), '어제')) ||
      take(/(?<![가-힣])오늘/, () => range(at(Y, M, now.getDate()), at(Y, M, now.getDate() + 1), '오늘')) ||
      take(/오래\s*전에?|옛날(에|의)?|예전(에|의)?/, () => range(undefined, at(Y - 3, M, now.getDate()), '3년 넘은 기억'))
    );
    if (year !== undefined) range(at(year), at(year + 1), `${year}년`);
  }

  let day = false;
  take(/(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일/, (m) => {
    const [mo, d] = [Number(m[1]), Number(m[2])];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return;
    day = true;
    const y = year ?? (at(Y, mo - 1, d) > now.getTime() ? Y - 1 : Y);
    q.labels = q.labels.filter((l) => l !== `${year}년`);
    range(at(y, mo - 1, d), at(y, mo - 1, d + 1), `${y}년 ${mo}월 ${d}일`);
  });
  if (!day) {
    if (!take(/(?<!\d)(\d{1,2})\s*월(달)?/, (m) => {
      const mo = Number(m[1]);
      if (mo >= 1 && mo <= 12) q.months = [mo], q.labels.push(`${mo}월`);
    }))
      take(/(?<![가-힣])(봄|여름|가을|겨울)(?=[\s에의이은과]|철|방학|휴가)/, (m) => {
        q.months = SEASON[m[1]!]!;
        q.labels.push(m[1]!);
        // 해를 넘기는 겨울은 이듬해 2월까지 본다
        if (m[1] === '겨울' && year !== undefined) q.to = at(year + 1, 2);
      });
  }

  // ---------- 종류 ----------
  if (/(동?영상|비디오)/.test(s) && /사진/.test(s)) void 0;
  else if (/동영상|영상|비디오/.test(s)) (q.type = 'video'), q.labels.push('영상');
  else if (/음성|녹음/.test(s)) (q.type = 'audio'), q.labels.push('음성');
  else if (/사진/.test(s)) (q.type = 'image'), q.labels.push('사진');
  if (/즐겨\s*찾기/.test(s)) (q.favorite = true), q.labels.push('즐겨찾기');

  // ---------- 남은 낱말 ----------
  for (const w of s.split(/\s+/)) {
    const stem = w.replace(JOSA, '');
    if (q.intent === 'stats' && (COUNTING.test(w) || COUNTING.test(stem))) continue;
    if (!w || NOISE.test(w) || (stem && NOISE.test(stem)) || JOSA.test(` ${w}`) && w.replace(JOSA, '') === '') continue;
    // '여행했던', '여행하면서' 는 '여행' 으로 찾는다
    const verb = w.replace(/(했던|했을|하던|하면서|하는|한|했|하러|갔던|갔을|가던|간)$/, '');
    const forms = new Set([...(verb.length >= 2 ? [verb] : []), w, ...(stem.length >= 2 || (stem.length === 1 && w.length === 2 && /[가-힣]/.test(stem)) ? [stem] : [])]);
    if (w.length === 1 && !/[가-힣]/.test(w)) continue;
    q.terms.push([...forms]);
  }
  return q;
}

/** 화면에서 조건 하나를 뺐을 때. 글을 고치지 않고 해석에서만 뺀다 */
export function without(q: Query, label: string): Query {
  const n: Query = { ...q, labels: q.labels.filter((l) => l !== label) };
  if (n.labels.length === q.labels.length) return { ...q, terms: q.terms.filter((t) => t[0] !== label) };
  if (['사진', '영상', '음성'].includes(label)) delete n.type;
  else if (label === '즐겨찾기') delete n.favorite;
  else if (label in SEASON || /^\d+월$/.test(label)) delete n.months;
  else {
    delete n.from;
    delete n.to;
  }
  return n;
}
