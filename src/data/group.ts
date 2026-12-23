/** 처음 나온 순서를 지키며 묶는다 */
export function group<K, V>(list: Iterable<V>, key: (v: V) => K): Map<K, V[]> {
  const out = new Map<K, V[]>();
  for (const v of list) {
    const k = key(v);
    const g = out.get(k);
    if (g) g.push(v);
    else out.set(k, [v]);
  }
  return out;
}
