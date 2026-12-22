// 오늘의 기억: 담아 둔 사진에서 날마다 다른 몇 장을 고른다.
// 날짜만으로 정해지므로 하루 동안은 새로고침해도 같은 사진이 나온다.

/** 이 기기의 시간대 기준 날짜 번호. 자정에 1씩 늘어난다 */
export const dayNumber = (d = new Date()) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/** 모든 사진을 한 번씩 보여 준 뒤에 순서를 새로 섞는다 */
export function pickDaily<T extends { id: string }>(pool: T[], count: number, day: number): T[] {
  if (!count || pool.length <= count) return pool;
  const days = Math.ceil(pool.length / count);
  const round = Math.floor(day / days);
  const order = [...pool].sort((a, b) => hash(`${round}:${a.id}`) - hash(`${round}:${b.id}`) || (a.id < b.id ? -1 : 1));
  const from = (day % days) * count;
  const today = order.slice(from, from + count);
  return today.concat(order.slice(0, count - today.length)); // 마지막 날 모자란 만큼은 앞에서 채운다
}
