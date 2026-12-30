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

/**
 * 암호를 넣지 않은 사람도 받는 코드(worker/door.ts 가 assets/door-*.js 만 내준다).
 * 문 앞 방을 그리는 데 쓰는 것만 담고, 앱의 코드가 섞이거나 문 화면이 다른 파일을 부르면 빌드를 멈춘다.
 */
const PUBLIC = /vite[\\/]modulepreload-polyfill|[\\/]node_modules[\\/]three[\\/]|[\\/]src[\\/]engine[\\/](bake|foyer|hang|joinery|matter|spring|stage|stroll)\.ts$/;
const doorOnly = (): Plugin => ({
  name: 'door-only',
  generateBundle(_, bundle) {
    const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
    const entry = chunks.find((c) => c.isEntry && c.facadeModuleId?.endsWith('door.html'));
    if (!entry) return;
    const seen = new Set<string>();
    const follow = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      const c = chunks.find((x) => x.fileName === f);
      [...(c?.imports ?? []), ...(c?.dynamicImports ?? [])].forEach(follow);
    };
    follow(entry.fileName);
    const closed = [...seen].filter((f) => !/^assets\/door-[\w-]+\.js$/.test(f));
    if (closed.length) this.error(`암호 화면이 잠긴 파일을 부릅니다: ${closed.join(', ')}`);
    for (const c of chunks.filter((x) => x.fileName.startsWith('assets/door-'))) {
      const inside = c.moduleIds.filter((id) => !id.startsWith('\0') && !PUBLIC.test(id) && !/[\\/](door\.html|src[\\/]ui[\\/]door\.(ts|css))(\?.*)?$/.test(id));
      if (inside.length) this.error(`누구나 받는 ${c.fileName} 에 앱의 코드가 들어 있습니다: ${inside.join(', ')}`);
    }
  },
});

export default defineConfig(({ mode }) => ({
  // 테스트에서는 Worker 런타임을 띄우지 않는다
  plugins: mode === 'test' ? [] : [cloudflare(), dropOrtWasm(), doorOnly()],
  // 앱과 암호 화면
  environments: { client: { build: { rollupOptions: { input: ['index.html', 'door.html'], output: { codeSplitting: { groups: [{ name: 'door-room', test: PUBLIC }] } } } } } },
  worker: { format: 'es' as const, plugins: () => [dropOrtWasm()] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // 첫 사진을 분석하는 도중에 개발 서버가 새로고침하지 않도록 미리 묶는다
  optimizeDeps: { include: ['three', 'exifr', '@huggingface/transformers'] },
  // OAuth 리디렉션 주소가 고정되어야 하므로 포트를 바꾸지 않는다
  server: { port: 5180, strictPort: true },
}));
