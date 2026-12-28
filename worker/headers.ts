// 앱 응답에 붙이는 보안 머리말. 앱이 이어질 수 있는 곳을 이 사이트와 ONNX 실행 파일을 받는 CDN 으로 묶어,
// 만약 나쁜 코드가 섞여 들어와도 사진을 다른 곳으로 보내기 어렵게 한다.
const CDN = 'https://cdn.jsdelivr.net';
export const CSP = [
  "default-src 'self'",
  // WebAssembly 를 쓰는 AI 실행기가 CDN 의 작은 모듈을 불러온다
  `script-src 'self' 'wasm-unsafe-eval' blob: ${CDN}`,
  "worker-src 'self' blob:",
  `connect-src 'self' blob: data: ${CDN}`,
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function guard(r: Response): Response {
  const out = new Response(r.body, r);
  out.headers.set('content-security-policy', CSP);
  out.headers.set('x-content-type-options', 'nosniff');
  out.headers.set('x-frame-options', 'DENY');
  out.headers.set('referrer-policy', 'same-origin');
  // 마이크(녹음)와 기울기 센서만 이 앱이 쓴다
  out.headers.set('permissions-policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)');
  return out;
}
