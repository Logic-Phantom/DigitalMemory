import { expect, it } from 'vitest';
import { CSP, guard } from '../worker/headers';

it('앱 응답의 내용과 상태를 바꾸지 않고 보안 머리말을 붙인다', async () => {
  const r = guard(new Response('앱', { status: 200, headers: { 'content-type': 'text/html', etag: 'x' } }));
  expect([r.status, r.headers.get('etag'), await r.text()]).toEqual([200, 'x', '앱']);
  expect([r.headers.get('content-security-policy'), r.headers.get('x-content-type-options'), r.headers.get('x-frame-options')]).toEqual([CSP, 'nosniff', 'DENY']);
  expect(guard(new Response(null, { status: 304 })).status).toBe(304);
});
it('사진을 보낼 수 있는 곳은 이 사이트와 실행 파일 CDN 뿐이다', () => {
  const to = CSP.split('; ').find((x) => x.startsWith('connect-src'))!.split(' ').slice(1);
  expect(to).toEqual(["'self'", 'blob:', 'data:', 'https://cdn.jsdelivr.net']);
  expect(CSP).not.toMatch(/'unsafe-eval'|\*/);
});
