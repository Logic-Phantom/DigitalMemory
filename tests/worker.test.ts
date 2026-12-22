import { afterEach, describe, expect, it, vi } from 'vitest';
import { sample } from '../src/google/photos';
import worker, { SCOPE, isGooglePhotoUrl, seal, unseal, type Env } from '../worker/index';

const env: Env = { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec', SESSION_KEY: btoa('k'.repeat(32)) };
const O = 'http://localhost:5180';
const req = (p: string, init?: RequestInit) => new Request(`${O}/api/google${p}`, init);
const session = async () => `dm_session=${await seal(env, 'dm_session', { token: 'TOK', exp: Date.now() + 1e6 })}`;
afterEach(() => vi.unstubAllGlobals());

describe('무작위 뽑기', () => {
  it('겹치지 않게 정한 수만큼 뽑고, 0이면 전부 가져온다', () => {
    const l = Array.from({ length: 50 }, (_, i) => i);
    const r = sample(l, 10);
    expect(new Set(r).size).toBe(10);
    expect(r.every((x) => l.includes(x))).toBe(true);
    expect(sample(l, 0)).toEqual(l);
    expect(sample(l, 99)).toHaveLength(50);
    expect(l[0]).toBe(0);
  });
});

describe('구글 포토 중계', () => {
  it('설정이 없으면 꺼진 상태로 답한다', async () => {
    expect(await (await worker.fetch(req('/status'), {})).json()).toMatchObject({ configured: false, connected: false });
    expect((await worker.fetch(req('/login'), {})).status).toBe(503);
  });
  it('토큰은 구글 사진 서버로만 보낸다', () => {
    expect(isGooglePhotoUrl('https://lh3.googleusercontent.com/ppa/abc')).toBe(true);
    for (const u of ['http://lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com.evil.com/a', 'https://evil.com/lh3.googleusercontent.com', 'https://a@lh3.googleusercontent.com/', 'https://lh3.googleusercontent.com:8443/', 'x', null]) expect(isGooglePhotoUrl(u)).toBe(false);
  });
  it('로그인은 읽기 권한 하나와 PKCE 로 보낸다', async () => {
    const r = await worker.fetch(req('/login'), env);
    const u = new URL(r.headers.get('location')!);
    expect(u.searchParams.get('scope')).toBe(SCOPE);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe(`${O}/api/google/callback`);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
  });
  it('state 가 다르면 코드를 교환하지 않는다', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const c = await seal(env, 'dm_flow', { state: 'A', verifier: 'v', exp: Date.now() + 1e5 });
    const r = await worker.fetch(req('/callback?state=B&code=x', { headers: { cookie: `dm_flow=${c}` } }), env);
    expect(r.headers.get('location')).toBe('/?google=expired');
    expect(f).not.toHaveBeenCalled();
  });
  it('정상 콜백은 토큰을 암호화 쿠키에만 담는다', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 'SECRET', expires_in: 3599, scope: SCOPE }));
    const c = await seal(env, 'dm_flow', { state: 'A', verifier: 'v', exp: Date.now() + 1e5 });
    const r = await worker.fetch(req('/callback?state=A&code=x', { headers: { cookie: `dm_flow=${c}` } }), env);
    expect(r.headers.get('location')).toBe('/?google=connected');
    expect(r.headers.get('set-cookie')).toContain('dm_session=');
    expect(r.headers.get('set-cookie')).not.toContain('SECRET');
  });
  it('쿠키 용도를 바꿔 끼우거나 만료되면 거절한다', async () => {
    const s = await seal(env, 'dm_flow', { exp: Date.now() + 1e5 });
    expect(await unseal(env, 'dm_session', s)).toBeNull();
    expect(await unseal(env, 'dm_flow', await seal(env, 'dm_flow', { exp: 1 }))).toBeNull();
  });
  it('다른 사이트의 POST 와 로그인 안 한 요청을 막는다', async () => {
    expect((await worker.fetch(req('/sessions', { method: 'POST', headers: { origin: 'https://evil.com' } }), env)).status).toBe(403);
    expect((await worker.fetch(req('/sessions', { method: 'POST', headers: { origin: O } }), env)).status).toBe(401);
  });
  it('여러 쪽의 사진을 모으고 동영상은 센다', async () => {
    vi.stubGlobal('fetch', async (u: string) =>
      Response.json(
        u.includes('pageToken')
          ? { mediaItems: [{ id: '2', createTime: 't', type: 'PHOTO', mediaFile: { baseUrl: 'b2' } }] }
          : { nextPageToken: 'n', mediaItems: [{ id: '1', createTime: 't', type: 'PHOTO', mediaFile: { baseUrl: 'b1' } }, { id: 'v', type: 'VIDEO', mediaFile: { baseUrl: 'x' } }] },
      ),
    );
    const r = await worker.fetch(req('/sessions/abc/items', { headers: { cookie: await session() } }), env);
    expect(await r.json()).toMatchObject({ items: [{ id: '1' }, { id: '2' }], videos: 1 });
  });
  it('사진 바이트를 인증 헤더와 함께 받아 흘려보낸다', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('JPG', { headers: { 'content-type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', f);
    const h = { origin: O, cookie: await session() };
    const r = await worker.fetch(req('/media', { method: 'POST', headers: h, body: JSON.stringify({ baseUrl: 'https://lh3.googleusercontent.com/p' }) }), env);
    expect(await r.text()).toBe('JPG');
    expect(f.mock.calls[0]![1].headers).toEqual({ authorization: 'Bearer TOK' });
    expect((await worker.fetch(req('/media', { method: 'POST', headers: h, body: JSON.stringify({ baseUrl: 'https://evil.com/p' }) }), env)).status).toBe(400);
  });
});
