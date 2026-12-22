import { expect, test } from 'vitest';
import { hostedFetch } from '../src/ai/hosted';

const base = 'https://app.test/models/';
const files: Record<string, string> = {
  'manifest.json': JSON.stringify({ files: { 'a/big.onnx': { size: 6, parts: 2 }, 'a/config.json': { size: 2, parts: 1 }, 'a/bad.onnx': { size: 9, parts: 1 } } }),
  'a/big.onnx.0': 'abcd',
  'a/big.onnx.1': 'ef',
  'a/config.json': '{}',
  'a/bad.onnx': 'abc',
};
const get = (async (u: string) => new Response(files[u.slice(base.length)] ?? '<html>')) as unknown as typeof fetch;

test('나뉜 모델 파일을 순서대로 이어 붙인다', async () => {
  const f = hostedFetch(base, get);
  const r = await f(`${base}a/big.onnx`);
  expect(r.headers.get('content-length')).toBe('6');
  expect(await r.text()).toBe('abcdef');
  expect(await (await f(`${base}a/config.json`)).json()).toEqual({});
  expect((await f(`${base}a/big.onnx`, { headers: { Range: 'bytes=0-0' } })).headers.get('content-range')).toBe('bytes 0-0/6');
});

test('목록에 없으면 404, 덜 받았으면 오류', async () => {
  const f = hostedFetch(base, get);
  expect((await f(`${base}a/none.json`)).status).toBe(404);
  await expect((await f(`${base}a/bad.onnx`)).text()).rejects.toThrow('크기');
});
