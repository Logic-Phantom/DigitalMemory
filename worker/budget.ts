// 무료 한도 지킴이. AI 를 부르기 전에 쓸 양을 먼저 빼고, 모자라면 부르지 않는다.
// Durable Object 는 전 세계에 하나만 있고 요청을 차례로 처리해, 동시에 눌러도 한도를 넘지 못한다.

/** Workers AI 가 계정마다 하루에 무료로 주는 양(뉴런). UTC 0시, 한국 시각 오전 9시에 다시 찬다 */
export const FREE = 10_000;
/** 배포본과 개발 서버는 장부가 따로라서, 둘을 다 써도 무료 양을 넘지 않게 나눠 둔다 */
export const CAP = { live: 6_500, local: 2_500 } as const;

export const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
/** 512×512 한 칸의 공개 단가(뉴런). https://developers.cloudflare.com/workers-ai/platform/pricing/ (2026-12-14) */
const TILE_IN = 5.37;
const TILE_OUT = 26.05;
/** 반올림이나 집계 차이에 대비해 넉넉히 잡는다 */
const MARGIN = 1.2;
export const cost = (w: number, h: number, inputs: number) => Math.ceil((Math.ceil(w / 512) * Math.ceil(h / 512) * TILE_OUT + inputs * TILE_IN) * MARGIN);

export const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

interface Storage {
  get<T>(k: string): Promise<T | undefined>;
  put(k: string, v: unknown): Promise<void>;
}
interface Ledger {
  day: string;
  used: number;
}

export class Budget {
  constructor(private state: { storage: Storage; blockConcurrencyWhile<T>(f: () => Promise<T>): Promise<T> }) {}
  /** `?take=N&cap=M` 이면 N 을 빼 본다. 한 번 뺀 양은 생성에 실패해도 돌려주지 않는다 */
  async fetch(req: Request): Promise<Response> {
    const q = new URL(req.url).searchParams;
    const [take, cap] = [Number(q.get('take')), Number(q.get('cap'))];
    if (!Number.isFinite(take) || take < 0 || !Number.isFinite(cap) || cap <= 0) return Response.json({ ok: false }, { status: 400 });
    return this.state.blockConcurrencyWhile(async () => {
      const day = utcDay();
      const l = await this.state.storage.get<Ledger>('ledger');
      // 시계가 뒤로 가도 새 날로 치지 않는다
      const now: Ledger = l && l.day >= day ? l : { day, used: 0 };
      const ok = now.used + take <= Math.min(cap, FREE);
      if (ok && take) await this.state.storage.put('ledger', { day: now.day, used: now.used + take });
      return Response.json({ ok, left: Math.max(0, cap - now.used - (ok ? take : 0)) });
    });
  }
}
