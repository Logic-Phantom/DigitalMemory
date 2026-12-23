// AI 모델 파일을 public/models 에 받아 둔다. 배포할 때만 쓰며 저장소에는 넣지 않는다.
// Hugging Face 가 *.workers.dev 에서 오는 요청을 막으므로 배포본은 모델을 직접 제공한다.
// Cloudflare 정적 파일 한도(25MiB)를 넘는 파일은 나누고, 브라우저에서 src/ai/hosted.ts 가 이어 붙인다.
// 이미 받은 파일은 그대로 두고 모자란 것만 받는다. --llm 을 붙이면 문장 요약 모델(약 580MB)도 받는다.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PART = 20 * 1024 * 1024;
const OUT = fileURLToPath(new URL('../public/models/', import.meta.url));
const ALL = JSON.parse(await readFile(new URL('../src/ai/models.json', import.meta.url), 'utf8'));
const stamp = `${OUT}manifest.json`;
const old = existsSync(stamp) ? JSON.parse(await readFile(stamp, 'utf8')) : { files: {} };
const withLlm = process.argv.includes('--llm');
const MODELS = ALL.filter((m) => !m.optional || withLlm || old.files[`${m.id}/config.json`]);
const partPath = (path, i, parts) => OUT + path + (parts > 1 ? `.${i}` : '');

const files = {};
let fetched = 0;
await Promise.all(
  MODELS.flatMap((m) =>
    Object.entries(m.files).map(async ([f, size]) => {
      const path = `${m.id}/${f}`;
      const parts = Math.max(1, Math.ceil(size / PART));
      const have = old.files[path];
      const same = have?.size === size && have.parts === parts && (have.rev ?? m.rev) === m.rev;
      if (!(same && Array.from({ length: parts }, (_, i) => existsSync(partPath(path, i, parts))).every(Boolean))) {
        const r = await fetch(`https://huggingface.co/${m.id}/resolve/${m.rev}/${f}`);
        if (!r.ok) throw new Error(`${path}: ${r.status}`);
        const b = new Uint8Array(await r.arrayBuffer());
        if (b.length !== size) throw new Error(`${path}: 크기가 다름 (${b.length} / ${size})`);
        await mkdir(dirname(OUT + path), { recursive: true });
        for (let i = 0; i < parts; i++) await writeFile(partPath(path, i, parts), b.subarray(i * PART, (i + 1) * PART));
        fetched++;
        console.log(path, size, parts > 1 ? `(${parts}조각)` : '');
      }
      files[path] = { size, parts, rev: m.rev };
    }),
  ),
);
await writeFile(
  `${OUT}NOTICE.txt`,
  `Model files served with Digital Memory (unmodified; large files are split into parts)\n\n${MODELS.map((m) => `${m.id} @ ${m.rev}\n  ONNX conversion of ${m.base}\n  License: ${m.license}\n  ${m.url}\n`).join('\n')}`,
);
await writeFile(stamp, JSON.stringify({ files }));
console.log(fetched ? `모델 파일 ${fetched}개를 받았습니다.` : '모델 파일이 이미 있습니다.');
