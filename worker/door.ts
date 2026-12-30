// 문지기. 암호를 넣은 브라우저에만 앱을 내준다. 화면에서 가리는 것이 아니라 서버가 앱 코드와 API 를 아예 보내지 않는다.
import { guard } from './headers';

export interface DoorEnv {
  OWNER_CODE?: string;
  ASSETS: { fetch(req: Request): Promise<Response> };
  BUDGET?: { idFromName(n: string): unknown; get(id: never): { fetch(u: string): Promise<Response> } };
}
export const COOKIE = 'dm_door';
const DAYS = 90;
/** 한 곳(IP)에서 하루에 넣어 볼 수 있는 횟수 */
export const TRIES = 20;
/** 암호의 최소 길이. 넣어 볼 수 있는 횟수를 TRIES 로 묶어 두어 이 정도면 된다 */
export const MIN = 8;
const NOTE: Record<string, string> = {
  wrong: '암호가 맞지 않습니다.',
  many: '너무 여러 번 틀렸습니다. 내일 오전 9시 뒤에 다시 해 주세요.',
  error: '암호를 확인하지 못했습니다. 잠시 뒤 다시 해 주세요.',
  setup: '이 사이트에 암호(OWNER_CODE, 8자 이상)를 아직 정하지 않아 닫혀 있습니다.',
};
const enc = new TextEncoder();
const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
/** 걸린 시간으로 암호를 짐작하지 못하게 끝까지 견준다 */
async function same(a: string, b: string) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]!), 0) === 0;
}
async function sign(code: string, exp: string) {
  // 암호로 서명하므로 암호를 바꾸면 전에 들어온 브라우저도 모두 다시 넣어야 한다
  const key = await crypto.subtle.importKey('raw', enc.encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`door.${exp}`)))].map((v) => v.toString(16).padStart(2, '0')).join('');
}
export const pass = async (code: string, exp = Date.now() + DAYS * 864e5) => `${exp}.${await sign(code, String(exp))}`;
async function opened(req: Request, code: string) {
  const v = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [exp, mac] = v?.split('.') ?? [];
  return Boolean(exp && mac && /^\d+$/.test(exp) && Number(exp) > Date.now() && (await same(mac, await sign(code, exp))));
}
/** IPv6 는 한 사람이 주소를 많이 가지므로 앞 네 마디만 본다 */
const from = (req: Request) => {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
};

/** @param next 암호를 넣은 사람에게만 부른다 */
export async function door(req: Request, env: DoorEnv, next: () => Promise<Response>): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const code = env.OWNER_CODE && env.OWNER_CODE.length >= MIN ? env.OWNER_CODE : '';
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const go = (to: string, cookie?: string) => new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store', ...(cookie === undefined ? {} : { 'set-cookie': `${COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${cookie ? DAYS * 86400 : 0}${secure}` }) } });

  if (path.startsWith('/api/door/')) {
    if (req.method !== 'POST' || req.headers.get('origin') !== url.origin) return new Response('bad_origin', { status: 403 });
    if (path === '/api/door/out') return go('/', '');
    if (path !== '/api/door/in' || !code) return go('/');
    // 견주기 전에 횟수부터 센다. 세지 못하면 열지 않는다
    try {
      const r = await env.BUDGET!.get(env.BUDGET!.idFromName(`door:${from(req)}`) as never).fetch(`https://budget/?take=1&cap=${TRIES}`);
      if (!r.ok) return go('/?door=error');
      if (((await r.json()) as { ok?: boolean }).ok !== true) return go('/?door=many');
    } catch {
      return go('/?door=error');
    }
    const typed = (await req.formData().catch(() => null))?.get('code');
    return typeof typed === 'string' && (await same(typed.trim(), code)) ? go('/', await pass(code)) : go('/?door=wrong');
  }

  // 암호 화면을 그리는 데 쓰는 스타일, 글꼴, 문 앞 방의 코드(door-*.js)만 누구나 받을 수 있다.
  // 이 이름의 파일에 앱의 코드가 섞이지 않는지는 빌드가 확인한다(vite.config.ts)
  if (req.method === 'GET' && (path === '/favicon.svg' || /^\/assets\/([\w.-]+\.(css|woff2?)|door-[\w-]+\.js)$/.test(path))) {
    const r = await env.ASSETS.fetch(req);
    return r.headers.get('content-type')?.startsWith('text/html') ? new Response('not found', { status: 404 }) : r;
  }
  if (code && (await opened(req, code))) return url.searchParams.has('door') ? go('/') : next();
  if (path.startsWith('/api/')) return Response.json({ error: 'locked' }, { status: 401, headers: { 'cache-control': 'no-store' } });
  if (!(req.headers.get('accept') ?? '').includes('text/html')) return new Response('locked', { status: 401, headers: { 'cache-control': 'no-store' } });
  const page = await (await env.ASSETS.fetch(new Request(`${url.origin}/door`))).text();
  const asked = url.searchParams.get('door') ?? '';
  const note = !code ? NOTE.setup! : Object.hasOwn(NOTE, asked) ? NOTE[asked]! : '';
  // 암호가 맞으면 앱이 이 문서 안에서 이어서 돈다. 그래서 앱과 똑같은 보안 머리말을 붙인다
  return guard(new Response(page.replace('<!--note-->', note), {
    status: code ? 401 : 503,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  }));
}
