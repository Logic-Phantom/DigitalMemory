import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig, type Plugin } from 'vite';

/**
 * ONNX 런타임 WASM(약 26MB)은 Cloudflare 정적 파일 한도(25MiB)를 넘는다.
 * Transformers.js 가 실행 중에 CDN 에서 받으므로 빌드 결과에서 뺀다.
 */
const dropOrtWasm = (): Plugin => ({
  name: 'drop-ort-wasm',
  generateBundle(_, bundle) {
    for (const f of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(f)) delete bundle[f];
  },
});

export default defineConfig(({ mode }) => ({
  // 테스트에서는 Worker 런타임을 띄우지 않는다
  plugins: mode === 'test' ? [] : [cloudflare(), dropOrtWasm()],
  // 앱과 암호 화면
  environments: { client: { build: { rollupOptions: { input: ['index.html', 'door.html'] } } } },
  worker: { format: 'es' as const, plugins: () => [dropOrtWasm()] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // 첫 사진을 분석하는 도중에 개발 서버가 새로고침하지 않도록 미리 묶는다
  optimizeDeps: { include: ['three', 'exifr', '@huggingface/transformers'] },
  // OAuth 리디렉션 주소가 고정되어야 하므로 포트를 바꾸지 않는다
  server: { port: 5180, strictPort: true },
}));
