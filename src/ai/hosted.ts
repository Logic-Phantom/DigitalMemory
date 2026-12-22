// 앱과 함께 올린 모델 파일을 읽는다(scripts/fetch-models.mjs 가 만든다). 나뉜 파일은 받는 대로 이어 붙인다.
interface Manifest {
  files: Record<string, { size: number; parts: number }>;
}

/** @param base 모델 폴더 주소. `/` 로 끝나야 한다 */
export function hostedFetch(base: string, get: typeof fetch = (...a) => fetch(...a)) {
  let manifest: Promise<Manifest> | null = null;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(base)) return get(input, init);
    manifest ??= get(`${base}manifest.json`)
      .then((r) => r.json() as Promise<Manifest>)
      .catch((e) => {
        manifest = null;
        throw e;
      });
    // 없는 파일도 첫 화면(HTML)으로 응답하는 사이트라 목록으로 먼저 확인한다
    const path = url.slice(base.length);
    const f = (await manifest).files[path];
    if (!f) return new Response(null, { status: 404 });
    // 라이브러리가 크기만 물어보는 요청
    if (new Headers(init?.headers).get('range') === 'bytes=0-0') return new Response(new Uint8Array(1), { status: 206, headers: { 'content-length': '1', 'content-range': `bytes 0-0/${f.size}` } });

    let i = 0;
    let got = 0;
    let part: ReadableStreamDefaultReader<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        for (;;) {
          if (!part) {
            if (i === f.parts) {
              if (got !== f.size) throw new Error(`모델 파일 크기가 다름: ${path}`);
              return c.close();
            }
            const r = await get(base + path + (f.parts > 1 ? `.${i}` : ''), { signal: init?.signal });
            if (!r.ok || !r.body) throw new Error(`모델 파일을 받지 못함: ${r.status}`);
            part = r.body.getReader();
            i++;
          }
          const { done, value } = await part.read();
          if (!done) {
            got += value.length;
            return c.enqueue(value);
          }
          part = null;
        }
      },
      cancel: (why) => part?.cancel(why),
    });
    return new Response(body, { headers: { 'content-length': String(f.size), 'content-type': path.endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
  };
}
