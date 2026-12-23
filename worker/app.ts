// 구글 포토 Picker API 중계. 서버에 아무것도 저장하지 않는다.
// - 사진 원본(baseUrl)은 Authorization 헤더가 필요해 브라우저에서 바로 받을 수 없어 이 Worker 가 흘려보낸다.
// - 토큰은 AES-GCM 으로 암호화한 HttpOnly 쿠키에만 있다. 갱신 토큰은 요청하지 않아 약 1시간 뒤 저절로 끊긴다.
// - 흐름(state 1회용 + PKCE)은 Rang 의 구글 캘린더 커넥터를 따랐다.
export interface Env {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_KEY?: string;
}

export const SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const PICKER = 'https://photospicker.googleapis.com/v1';
const FLOW = 'dm_flow';
const SESSION = 'dm_session';
const enc = new TextEncoder();

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));

const aesKey = (env: Env) => crypto.subtle.importKey('raw', unb64(env.SESSION_KEY!), 'AES-GCM', false, ['encrypt', 'decrypt']);

/** @param use 쿠키 용도. 다른 용도의 쿠키를 바꿔 끼울 수 없게 AAD 로 묶는다 */
export async function seal(env: Env, use: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(use) }, await aesKey(env), enc.encode(JSON.stringify(value))));
  return `${b64u(iv)}.${b64u(ct)}`;
}
export async function unseal<T extends { exp: number }>(env: Env, use: string, s: string | undefined): Promise<T | null> {
  try {
    const [iv, ct] = s!.split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!), additionalData: enc.encode(use) }, await aesKey(env), unb64(ct!));
    const v = JSON.parse(new TextDecoder().decode(pt)) as T;
    return v.exp > Date.now() ? v : null;
  } catch {
    return null;
  }
}

/** 토큰을 붙여 보내도 되는 주소인가. 구글 사진 서버가 아니면 거절한다 */
export function isGooglePhotoUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && /^lh[3-6]\.googleusercontent\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

const cookies = (req: Request) =>
  Object.fromEntries(
    (req.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map((c) => {
      const i = c.indexOf('=');
      return [c.slice(0, i), c.slice(i + 1)];
    }),
  ) as Record<string, string | undefined>;

const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\/google/, '');
    if (path === url.pathname) return json({ error: 'not_found' }, 404);
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    const cookie = (name: string, value: string, age: number) => `${name}=${value}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
    const configured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_KEY);
    const redirect = `${url.origin}/api/google/callback`;
    // 다른 사이트가 이 API 를 대신 부르지 못하게 한다
    if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) return json({ error: 'bad_origin' }, 403);

    if (path === '/status') {
      const s = configured ? await unseal<{ token: string; exp: number }>(env, SESSION, cookies(req)[SESSION]) : null;
      return json({ configured, connected: Boolean(s), redirect });
    }
    if (!configured) return json({ error: 'not_configured' }, 503);

    if (path === '/login' && req.method === 'GET') {
      const state = random(24);
      const verifier = random(48);
      const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(verifier))));
      const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' });
      return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, 'set-cookie': cookie(FLOW, await seal(env, FLOW, { state, verifier, exp: Date.now() + 600_000 }), 600), 'cache-control': 'no-store' } });
    }

    if (path === '/callback' && req.method === 'GET') {
      const back = (result: string, extra?: string) => {
        const h = new Headers({ location: `/?google=${result}`, 'cache-control': 'no-store' });
        h.append('set-cookie', cookie(FLOW, '', 0));
        if (extra) h.append('set-cookie', extra);
        return new Response(null, { status: 302, headers: h });
      };
      const f = await unseal<{ state: string; verifier: string; exp: number }>(env, FLOW, cookies(req)[FLOW]);
      const code = url.searchParams.get('code');
      if (!f || f.state !== url.searchParams.get('state')) return back('expired');
      if (!code) return back('denied');
      const r = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: f.verifier }).toString(),
      });
      const t = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; error?: string };
      if (!t.access_token) {
        console.warn('구글 토큰 교환 실패', r.status, t.error);
        return back('failed');
      }
      if (!t.scope?.split(' ').includes(SCOPE)) return back('denied');
      const age = Math.max(60, (t.expires_in ?? 3600) - 60);
      return back('connected', cookie(SESSION, await seal(env, SESSION, { token: t.access_token, exp: Date.now() + age * 1000 }), age));
    }

    const session = await unseal<{ token: string; exp: number }>(env, SESSION, cookies(req)[SESSION]);
    if (!session) return json({ error: 'not_connected' }, 401);
    const auth = { authorization: `Bearer ${session.token}` };
    const google = async (p: string, init: RequestInit = {}) => {
      const r = await fetch(`${PICKER}${p}`, { ...init, headers: { ...auth, 'content-type': 'application/json' } });
      const b = (await r.json().catch(() => ({}))) as Record<string, unknown> & { error?: { status?: string; message?: string } };
      return { ok: r.ok, status: r.status, body: b };
    };
    const fail = (r: { status: number; body: { error?: { status?: string; message?: string } } }) => json({ error: r.body.error?.status ?? 'google_error', message: r.body.error?.message }, r.status === 401 ? 401 : 502);

    if (path === '/logout' && req.method === 'POST') {
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: session.token }).toString() }).catch(() => undefined);
      return json({ ok: true }, 200, { 'set-cookie': cookie(SESSION, '', 0) });
    }

    if (path === '/sessions' && req.method === 'POST') {
      const r = await google('/sessions', { method: 'POST', body: '{}' });
      return r.ok ? json({ id: r.body.id, pickerUri: r.body.pickerUri }) : fail(r);
    }

    const m = path.match(/^\/sessions\/([\w-]+)(\/items)?$/);
    if (m && !m[2] && req.method === 'GET') {
      const r = await google(`/sessions/${m[1]}`);
      return r.ok ? json({ ready: r.body.mediaItemsSet === true, pollInterval: (r.body.pollingConfig as { pollInterval?: string } | undefined)?.pollInterval ?? '5s' }) : fail(r);
    }
    if (m && !m[2] && req.method === 'DELETE') {
      await google(`/sessions/${m[1]}`, { method: 'DELETE' });
      return json({ ok: true });
    }
    if (m && m[2] && req.method === 'GET') {
      const items: { id: string; date: string; baseUrl: string }[] = [];
      let videos = 0;
      let page = '';
      do {
        const r = await google(`/mediaItems?${new URLSearchParams({ sessionId: m[1]!, pageSize: '100', ...(page && { pageToken: page }) })}`);
        if (!r.ok) return fail(r);
        for (const i of (r.body.mediaItems ?? []) as { id: string; createTime: string; type: string; mediaFile?: { baseUrl?: string } }[]) {
          if (i.type === 'PHOTO' && i.mediaFile?.baseUrl) items.push({ id: i.id, date: i.createTime, baseUrl: i.mediaFile.baseUrl });
          else videos++;
        }
        page = (r.body.nextPageToken as string | undefined) ?? '';
      } while (page);
      return json({ items, videos });
    }

    if (path === '/media' && req.method === 'POST') {
      const { baseUrl } = (await req.json().catch(() => ({}))) as { baseUrl?: unknown };
      if (!isGooglePhotoUrl(baseUrl)) return json({ error: 'bad_url' }, 400);
      // 크기를 지정하면 구글이 HEIC 도 JPEG 로 바꿔 준다. 리디렉션을 따라가며 토큰이 새지 않게 막는다
      const r = await fetch(`${baseUrl}=w2048-h2048`, { headers: auth, redirect: 'manual' });
      const type = r.headers.get('content-type') ?? '';
      if (!r.ok || !type.startsWith('image/')) return json({ error: 'media_failed', status: r.status }, 502);
      return new Response(r.body, { headers: { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    return json({ error: 'not_found' }, 404);
  },
};
