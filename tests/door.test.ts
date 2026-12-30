// 문지기: 암호를 넣지 않은 사람에게 앱을 한 조각도 내주지 않는가
import { describe, expect, it, vi } from 'vitest';
import { Budget } from '../worker/budget';
import { COOKIE, TRIES, door, pass, type DoorEnv } from '../worker/door';
import { CSP } from '../worker/headers';

const O = 'https://memory.example';
const CODE = 'correct-horse-battery';
function setup(over: Partial<DoorEnv> = {}) {
  const rooms = new Map<string, Budget>();
  const budget = (n: string) => {
    if (!rooms.has(n)) {
      const kv = new Map<string, unknown>();
      let line: Promise<unknown> = Promise.resolve();
      rooms.set(n, new Budget({ storage: { get: async <T>(k: string) => kv.get(k) as T | undefined, put: async (k, v) => void kv.set(k, v) }, blockConcurrencyWhile: <T>(f: () => Promise<T>) => { const r = line.then(f); line = r.catch(() => {}); return r; } }));
    }
    return rooms.get(n)!;
  };
  const assets = vi.fn(async (r: Request) => (/\.(css|js)$/.test(r.url) && !r.url.includes('none') ? new Response(r.url.split('.').at(-1), { headers: { 'content-type': 'text/css' } }) : new Response('<p><!--note--></p>', { headers: { 'content-type': 'text/html' } })));
  const env: DoorEnv = { OWNER_CODE: CODE, ASSETS: { fetch: assets }, BUDGET: { idFromName: (n) => n, get: (id) => ({ fetch: (u) => budget(id as string).fetch(new Request(u)) }) }, ...over };
  const app = vi.fn(async () => new Response('APP'));
  const get = (p: string, h: Record<string, string> = {}) => door(new Request(O + p, { headers: { accept: 'text/html', ...h } }), env, app);
  const enter = (code: string, h: Record<string, string> = {}) => door(new Request(`${O}/api/door/in`, { method: 'POST', body: new URLSearchParams({ code }), headers: { origin: O, 'cf-connecting-ip': '1.2.3.4', ...h } }), env, app);
  return { env, app, assets, get, enter };
}

describe('문지기', () => {
  it('암호가 없으면 앱, 코드, 모델, API 를 모두 막는다', async () => {
    const { get, app } = setup();
    for (const p of ['/', '/index.html', '/door', '/assets/index-a.js', '/models/x.onnx', '/assets/../assets/index-a.js', '/assets/index-a.js?x=.css', '/assets/gallery-a.js', '/assets/doorway-a.js', '/assets/xdoor-a.js', '/assets/door-a.js/../index-a.js', '/assets/door-a.js.map', '/door-a.js', '/api/google/status', '/api/sphere/draw']) expect((await get(p)).status).toBe(401);
    expect(await (await get('/assets/index-a.js', { accept: '*/*' })).text()).toBe('locked');
    for (const c of ['x', '9999999999999.abcd', `${Date.now() + 1e9}.`, await pass('other-password-1234'), await pass(CODE, Date.now() - 1), (await pass(CODE)).replace(/^\d/, '9')]) expect((await get('/', { cookie: `${COOKIE}=${c}` })).status).toBe(401);
    expect(app).not.toHaveBeenCalled();
  });
  it('암호 화면에 필요한 스타일과 문 앞 방의 코드만 내주고, 없는 파일에 앱 화면을 주지 않는다', async () => {
    const { get } = setup();
    expect(await (await get('/assets/door-a.css')).text()).toBe('css');
    expect(await (await get('/assets/door-a_B-1.js')).text()).toBe('js');
    expect((await get('/assets/none.css')).status).toBe(404);
    expect((await get('/assets/door-none.js')).status).toBe(404);
  });
  it('암호 화면에도 앱과 같은 보안 머리말을 붙인다', async () => {
    const { get } = setup();
    const h = (await get('/')).headers;
    expect(h.get('content-security-policy')).toBe(CSP);
    expect([h.get('x-frame-options'), h.get('x-content-type-options'), h.get('cache-control')]).toEqual(['DENY', 'nosniff', 'no-store']);
  });
  it('맞는 암호면 쿠키를 주고 그 쿠키로 들어간다', async () => {
    const { get, enter } = setup();
    const r = await enter(` ${CODE}\n`);
    expect([r.status, r.headers.get('location')]).toEqual([303, '/']);
    const set = r.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly; SameSite=Lax; Max-Age=7776000; Secure/);
    expect(set).not.toContain(CODE);
    expect(await (await get('/', { cookie: `a=1; ${set.split(';')[0]}` })).text()).toBe('APP');
  });
  it('직접 정한 10자 암호로도 들어간다', async () => {
    const { get, enter } = setup({ OWNER_CODE: 'ten-chars!' });
    const set = (await enter('ten-chars!')).headers.get('set-cookie')!;
    expect(await (await get('/', { cookie: set.split(';')[0]! })).text()).toBe('APP');
  });
  it('틀리면 알리고, 여러 번 틀리면 맞는 암호도 그날은 받지 않는다', async () => {
    const { get, enter } = setup();
    const all = await Promise.all(Array.from({ length: TRIES + 5 }, () => enter('nope')));
    expect(all.filter((r) => r.headers.get('location') === '/?door=wrong')).toHaveLength(TRIES);
    expect((await enter(CODE)).headers.get('location')).toBe('/?door=many');
    expect((await enter(CODE, { 'cf-connecting-ip': '5.6.7.8' })).headers.get('location')).toBe('/');
    expect(await (await get('/?door=wrong')).text()).toContain('맞지 않습니다');
    expect(await (await get('/?door=<b>')).text()).toBe('<p></p>');
  });
  it('다른 사이트의 요청, 짧은 암호, 고장 난 장부에서는 열지 않는다', async () => {
    const a = setup();
    expect((await a.enter(CODE, { origin: 'https://evil.example' })).status).toBe(403);
    const b = setup({ OWNER_CODE: 'short' });
    expect((await b.enter('short')).headers.get('set-cookie')).toBeNull();
    expect((await b.get('/', { cookie: `${COOKIE}=${await pass('short')}` })).status).toBe(503);
    const c = setup({ BUDGET: { idFromName: () => 0, get: () => ({ fetch: async () => { throw new Error('down'); } }) } });
    expect((await c.enter(CODE)).headers.get('location')).toBe('/?door=error');
  });
});
