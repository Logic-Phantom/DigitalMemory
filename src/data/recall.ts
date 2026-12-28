// 찾기의 기억: 최근 검색, 저장한 검색, '맞아요/관련 없음' 표시. 모두 이 브라우저에만 둔다.
import { getMeta, setMeta } from './db';

const RECENT = 'search:recent';
const SAVED = 'search:saved';
const MARKS = 'search:marks';
const RECENT_MAX = 8;
const MARKS_MAX = 200;
export interface Marks {
  good: string[];
  bad: string[];
}
type Book = Record<string, Marks & { at: number }>;

/** 띄어쓰기와 문장 부호만 다른 질문은 같은 질문으로 본다 */
export const keyOf = (q: string) => q.normalize('NFC').toLowerCase().replace(/[\s?!.,~]+/g, '');

export const recent = async () => (await getMeta<string[]>(RECENT)) ?? [];
export const saved = async () => (await getMeta<string[]>(SAVED)) ?? [];
export async function remember(q: string) {
  await setMeta(RECENT, [q, ...(await recent()).filter((x) => keyOf(x) !== keyOf(q))].slice(0, RECENT_MAX));
}
export const forgetRecent = () => setMeta(RECENT, []);
/** 저장했으면 빼고, 없으면 더한다. 저장된 상태를 돌려준다 */
export async function toggleSaved(q: string): Promise<boolean> {
  const l = await saved();
  const rest = l.filter((x) => keyOf(x) !== keyOf(q));
  await setMeta(SAVED, rest.length < l.length ? rest : [q, ...l].slice(0, 30));
  return rest.length === l.length;
}
export async function marksOf(q: string): Promise<Marks> {
  const m = (await getMeta<Book>(MARKS))?.[keyOf(q)];
  return { good: m?.good ?? [], bad: m?.bad ?? [] };
}
/** @param how null 이면 표시를 지운다 */
export async function mark(q: string, id: string, how: 'good' | 'bad' | null) {
  const book = (await getMeta<Book>(MARKS)) ?? {};
  const m = book[keyOf(q)] ?? { good: [], bad: [], at: 0 };
  const next = { good: m.good.filter((x) => x !== id), bad: m.bad.filter((x) => x !== id), at: Date.now() };
  if (how) next[how].push(id);
  const { [keyOf(q)]: _, ...rest } = book;
  const all = Object.entries({ ...rest, ...(next.good.length || next.bad.length ? { [keyOf(q)]: next } : {}) });
  await setMeta(MARKS, Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, MARKS_MAX)));
}
