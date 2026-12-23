// 브라우저 저장 공간
export interface Usage {
  used: number;
  quota: number;
  persisted: boolean;
}
export async function usage(): Promise<Usage> {
  const e = await navigator.storage?.estimate?.().catch(() => undefined);
  return { used: e?.usage ?? 0, quota: e?.quota ?? 0, persisted: (await navigator.storage?.persisted?.().catch(() => false)) ?? false };
}
/** 허용할지는 브라우저가 정한다. 결과를 그대로 돌려준다 */
export const askPersist = async () => (await navigator.storage?.persist?.().catch(() => false)) ?? false;

/** 저장하기 전에 자리가 있는지 본다. 브라우저 값은 어림이라 여유를 둔다 */
export async function ensureRoom(need: number) {
  const { used, quota } = await usage();
  if (quota && used + need * 1.05 > quota) throw new DOMException(`저장 공간이 모자랍니다 (필요 ${size(need)}, 남은 공간 약 ${size(Math.max(0, quota - used))})`, 'QuotaExceededError');
}
export function size(n: number): string {
  if (n < 1024) return `${n}B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1000 && i < u.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)}${u[i]}`;
}
