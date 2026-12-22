// AI 모델 파일을 public/models 에 받아 둔다. 배포할 때만 쓰며 저장소에는 넣지 않는다.
// Hugging Face 가 *.workers.dev 에서 오는 요청을 막으므로 배포본은 모델을 직접 제공한다.
// Cloudflare 정적 파일 한도(25MiB)를 넘는 파일은 나누고, 브라우저에서 src/ai/hosted.ts 가 이어 붙인다.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PART = 20 * 1024 * 1024;
const OUT = fileURLToPath(new URL('../public/models/', import.meta.url));
const MODELS = [
  { id: 'onnx-community/depth-anything-v2-small', rev: '4472b7362082ad9968fee890ca0f1e5aca36b93d', onnx: ['model_fp16', 'model_quantized'] },
  { id: 'Xenova/segformer-b0-finetuned-ade-512-512', rev: 'd3e5499fa8701ff0453ca940a8dfeae39b2f1504', onnx: ['model_quantized'] },
];
const version = JSON.stringify([PART, MODELS]);
const stamp = `${OUT}manifest.json`;
if (existsSync(stamp) && JSON.parse(await readFile(stamp, 'utf8')).version === version) {
  console.log('모델 파일이 이미 있습니다.');
  process.exit(0);
}

await rm(OUT, { recursive: true, force: true });
const files = {};
await Promise.all(
  MODELS.flatMap(({ id, rev, onnx }) =>
    ['config.json', 'preprocessor_config.json', ...onnx.map((n) => `onnx/${n}.onnx`)].map(async (f) => {
      const r = await fetch(`https://huggingface.co/${id}/resolve/${rev}/${f}`);
      if (!r.ok) throw new Error(`${id}/${f}: ${r.status}`);
      const b = new Uint8Array(await r.arrayBuffer());
      const parts = Math.ceil(b.length / PART);
      const path = `${id}/${f}`;
      await mkdir(dirname(OUT + path), { recursive: true });
      for (let i = 0; i < parts; i++) await writeFile(OUT + path + (parts > 1 ? `.${i}` : ''), b.subarray(i * PART, (i + 1) * PART));
      files[path] = { size: b.length, parts };
      console.log(path, b.length, parts > 1 ? `(${parts}조각)` : '');
    }),
  ),
);
await writeFile(
  `${OUT}NOTICE.txt`,
  `Model files served with Digital Memory (unmodified; large files are split into parts)

onnx-community/depth-anything-v2-small
  ONNX conversion of depth-anything/Depth-Anything-V2-Small, Apache License 2.0
  https://huggingface.co/onnx-community/depth-anything-v2-small

Xenova/segformer-b0-finetuned-ade-512-512
  ONNX conversion of nvidia/segformer-b0-finetuned-ade-512-512
  NVIDIA Source Code License for SegFormer: non-commercial use only
  https://github.com/NVlabs/SegFormer/blob/master/LICENSE
`,
);
await writeFile(stamp, JSON.stringify({ version, files }));
