// 사진 바깥 그리기: 무료 한도를 절대 넘지 않는가
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAINTER, plan } from '../src/ai/surround';
import { Budget, CAP, FREE, MODEL, cost } from '../worker/budget';
import { ORDER, PHOTO_COST, jobCost, sphere, type SphereEnv } from '../worker/sphere';

it('출처에 적는 모델이 실제로 부르는 모델과 같다', () => expect(PAINTER.modelId).toBe(MODEL));

const DRAW_COST = jobCost('side');
const CODE = 'a'.repeat(24);
/** 저장이 늦게 끝나도 차례를 지키는 Durable Object 흉내 */
function ledger() {
  const kv = new Map<string, unknown>();
  let line: Promise<unknown> = Promise.resolve();
  const wait = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const b = new Budget({
    storage: { get: async <T>(k: string) => (await wait(), kv.get(k) as T | undefined), put: async (k, v) => (await wait(), void kv.set(k, v)) },
    blockConcurrencyWhile: <T>(f: () => Promise<T>) => {
      const r = line.then(f);
      line = r.catch(() => {});
      return r;
    },
  });
  return { kv, ns: { idFromName: (n: string) => n, get: () => ({ fetch: (u: string) => b.fetch(new Request(u)) }) } };
}
function setup(over: Partial<SphereEnv> = {}) {
  const l = ledger();
  const run = vi.fn(async (_m: string, _i: unknown): Promise<unknown> => ({ image: btoa('\xff\xd8img') }));
  return { run, kv: l.kv, env: { AI: { run }, BUDGET: l.ns, OWNER_CODE: CODE, ...over } as SphereEnv };
}
const draw = (o: { host?: string; origin?: string; job?: string; body?: Blob } = {}) => {
  const host = o.host ?? 'https://memory.example';
  const f = new FormData();
  f.set('job', o.job ?? 'side');
  f.set('image', o.body ?? new Blob(['x'], { type: 'image/jpeg' }), 'v.jpg');
  return new Request(`${host}/api/sphere/draw`, { method: 'POST', body: f, headers: { origin: o.origin ?? host } });
};
afterEach(() => vi.useRealTimers());

describe('무료 한도', () => {
  it('배포본과 개발 서버를 다 써도 하루 무료 양보다 적다', () => {
    expect(CAP.live + CAP.local).toBeLessThan(FREE);
    expect(DRAW_COST).toBeGreaterThanOrEqual(4 * 26.05 + 5.37);
    expect(jobCost('rest')).toBeGreaterThanOrEqual(8 * 26.05 + 5.37);
    expect(cost(1025, 1024, 1)).toBeGreaterThan(cost(1024, 1024, 1));
    // 앱이 부르는 순서와 서버가 셈하는 순서가 같아야 '오늘 몇 장'이 맞는다
    for (const r of [4 / 3, 3 / 4]) expect(plan(r).map((s) => s.job)).toEqual(ORDER);
  });
  it('동시에 200번 눌러도 한도까지만 AI 를 부른다', async () => {
    const { env, run, kv } = setup();
    const codes = await Promise.all(Array.from({ length: 200 }, async () => (await sphere(draw(), env)).status));
    const max = Math.floor(CAP.live / DRAW_COST);
    expect(run).toHaveBeenCalledTimes(max);
    expect(codes.filter((c) => c === 200)).toHaveLength(max);
    expect(codes.filter((c) => c === 429)).toHaveLength(200 - max);
    expect((kv.get('ledger') as { used: number }).used).toBeLessThanOrEqual(CAP.live);
  });
  it('그리기에 실패해도 쓴 것으로 치고, 저절로 다시 부르지 않는다', async () => {
    const { env, run, kv } = setup();
    run.mockRejectedValueOnce(new Error('boom'));
    expect((await sphere(draw(), env)).status).toBe(502);
    expect(run).toHaveBeenCalledTimes(1);
    expect(kv.get('ledger')).toMatchObject({ used: DRAW_COST });
    run.mockRejectedValueOnce(new Error('4006: you have used up your daily free allocation of 10,000 neurons'));
    expect((await sphere(draw(), env)).status).toBe(429);
    // 안전 검사에 걸린 것은 잠시 뒤 다시 해도 되는 실패와 구분한다
    run.mockRejectedValueOnce(new Error('3030: Your output has been flagged. Please choose another prompt / input image combination'));
    const r = await sphere(draw(), env);
    expect([r.status, await r.json()]).toEqual([422, { error: 'flagged' }]);
    expect(run).toHaveBeenCalledTimes(3);
  });
  it('장부를 읽지 못하면 AI 를 부르지 않는다', async () => {
    const bad = { idFromName: () => 0, get: () => ({ fetch: async () => { throw new Error('down'); } }) };
    const { env, run } = setup({ BUDGET: bad });
    expect((await sphere(draw(), env)).status).toBe(503);
    const odd = setup({ BUDGET: { idFromName: () => 0, get: () => ({ fetch: async () => new Response('x', { status: 500 }) }) } });
    expect((await sphere(draw(), odd.env)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
    expect(odd.run).not.toHaveBeenCalled();
  });
  it('UTC 날짜가 바뀌어야 다시 차고, 시계가 뒤로 가면 차지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T23:59:00Z') });
    const { env, run } = setup();
    const left = async () => ((await (await sphere(new Request('https://memory.example/api/sphere/status'), env)).json()) as { photos: number }).photos;
    const all = Math.floor(CAP.live / PHOTO_COST);
    expect(await left()).toBe(all);
    for (let i = 0; i < 60; i++) await sphere(draw(), env);
    expect(await left()).toBe(0);
    vi.setSystemTime(Date.parse('2026-12-22T10:00:00Z'));
    expect(await left()).toBe(0);
    vi.setSystemTime(Date.parse('2026-12-24T00:00:01Z'));
    expect(await left()).toBe(all);
    expect(run).toHaveBeenCalledTimes(Math.floor(CAP.live / DRAW_COST));
  });
  it('출처, 형식, 설정이 맞지 않으면 한도를 쓰지 않는다', async () => {
    const { env, run, kv } = setup();
    expect((await sphere(draw({ origin: 'https://evil.example' }), env)).status).toBe(403);
    for (const job of ['big', 'toString', '__proto__']) expect((await sphere(draw({ job }), env)).status).toBe(400);
    expect((await sphere(draw({ body: new Blob(['x'], { type: 'image/svg+xml' }) }), env)).status).toBe(400);
    expect((await sphere(draw({ body: new Blob([new Uint8Array(700_000)], { type: 'image/jpeg' }) }), env)).status).toBe(400);
    for (const OWNER_CODE of [undefined, '', 'short']) expect((await sphere(draw(), { ...env, OWNER_CODE })).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
    expect(kv.size).toBe(0);
  });
});
