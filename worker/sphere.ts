// 사진의 바깥 풍경을 그리는 AI 중계. 사진과 결과를 서버에 저장하거나 기록하지 않는다.
// 크기와 문장을 서버가 정하므로 비용이 요청 내용에 따라 달라지지 않는다.
import { MIN } from './door';
import { CAP, MODEL, cost } from './budget';

export interface SphereEnv {
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  BUDGET?: { idFromName(n: string): unknown; get(id: unknown): { fetch(url: string): Promise<Response> } };
  /** 주인만 생성할 수 있게 하는 암호. 8자보다 짧으면 꺼진 것으로 친다 */
  OWNER_CODE?: string;
}

const START = 'Part of this image is sharp and the rest is heavily blurred. Restore only the blurred part into sharp realistic scenery that continues the sharp part: ';
const KEEP =
  'Do not zoom, crop, move or resize anything: the sharp part stays exactly at its current position and scale. Same light, weather, colors, building style and camera look. ' +
  'One single seamless photograph, no new people, no text, no borders, no blur left.';
/**
 * 크기와 문장을 일마다 정해 둔다. 처음부터 크게 넓히라고 하면 모델이 사진을 확대해 버려서,
 * 위(up)와 아래(down), 옆(side)을 조금씩 넓힌 다음 나머지(rest: 뒤와 그 위아래)를 펼친 그림 한 장으로 함께 채운다.
 */
export const JOBS = {
  side: { w: 1024, h: 1024, prompt: `${START}extend its ground or floor, water, buildings or walls, hills, horizon and sky or ceiling across the frame. ${KEEP}` },
  up: {
    w: 1024, h: 1024,
    prompt:
      `${START}the camera is tilted up 55 degrees, so the lower part is the scene and everything above is one continuous open sky up to straight overhead and slightly behind (or the ceiling, if this is indoors). ` +
      `Continue the tops of hills, trees and buildings that are cut off, then only sky. The blurred sky already has the right color and brightness: keep them and add only the fine texture of the sharp sky, with the same kind of clouds or the same clear gradient, changing slowly. No bands, no edges, no vignette. No second horizon, no sun disc. ${KEEP}`,
  },
  down: {
    w: 1024, h: 1024,
    prompt:
      `${START}the camera is tilted down 45 degrees, so the upper part is the scene and everything below is the same ground, floor or water continuing toward the viewer until straight below. ` +
      `Use the same material, texture size, cracks, wetness and perspective as the sharp ground next to it. No new kind of surface, no feet, no shadow of a person. ${KEEP}`,
  },
  rest: {
    w: 1920, h: 960,
    prompt:
      `This is a 360 degree equirectangular panorama. ${START}the whole middle, the sky or ceiling along the top and the ground, floor or water along the bottom. ` +
      `The horizon is a straight level line at half height across the full width. The sky keeps the same color, brightness and kind of clouds as the sharp sky next to it, without bands or edges. ${KEEP}`,
  },
} as const;
type Job = keyof typeof JOBS;
export const jobCost = (j: Job) => cost(JOBS[j].w, JOBS[j].h, 1);
/** 사진 한 장을 그리는 순서. src/ai/surround.ts 의 plan 과 같아야 한다 */
export const ORDER: Job[] = ['up', 'down', 'side', 'side', 'side', 'side', 'rest', 'side'];
export const PHOTO_COST = ORDER.reduce((n, j) => n + jobCost(j), 0);
const MAX_IMAGE = 600_000;

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1';

export async function sphere(req: Request, env: SphereEnv): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/sphere/, '');
  if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) return json({ error: 'bad_origin' }, 403);
  // 하나라도 빠지면 생성 기능 전체가 꺼진다
  const { AI, BUDGET, OWNER_CODE } = env;
  if (!AI || !BUDGET || !OWNER_CODE || OWNER_CODE.length < MIN) return json({ error: 'not_configured' }, 503);
  // 암호는 worker/door.ts 가 먼저 확인한다

  const cap = isLocal(url.hostname) ? CAP.local : CAP.live;
  const ledger = async (take: number) => {
    const r = await BUDGET.get(BUDGET.idFromName('all')).fetch(`https://budget/?take=${take}&cap=${cap}`);
    const b = (await r.json()) as { ok?: boolean; left?: number };
    return { ok: r.ok && b.ok === true, left: b.left ?? 0 };
  };

  if (path === '/status' && req.method === 'GET') {
    const { left } = await ledger(0);
    return json({ photos: Math.floor(left / PHOTO_COST), perDay: Math.floor(cap / PHOTO_COST) });
  }

  if (path === '/draw' && req.method === 'POST') {
    const f = await req.formData().catch(() => null);
    const job = f?.get('job');
    const b = f?.get('image');
    if (typeof job !== 'string' || !Object.hasOwn(JOBS, job) || !(b instanceof Blob) || b.type !== 'image/jpeg' || b.size > MAX_IMAGE) return json({ error: 'bad_request' }, 400);
    const spec = JOBS[job as Job];
    const form = new FormData();
    form.append('input_image_0', b, 'view.jpg');
    form.append('prompt', spec.prompt);
    form.append('width', String(spec.w));
    form.append('height', String(spec.h));
    // 장부에 적지 못하면(오류 포함) 여기서 끝난다. AI 는 아래 한 곳에서만, 다시 시도 없이 부른다
    const paid = await ledger(jobCost(job as Job)).catch(() => null);
    if (!paid) return json({ error: 'budget_unavailable' }, 503);
    if (!paid.ok) return json({ error: 'daily_limit' }, 429);
    try {
      const m = new Response(form);
      const r = (await AI.run(MODEL, { multipart: { body: m.body, contentType: m.headers.get('content-type') } })) as { image?: string };
      if (!r.image) throw new Error('no image');
      const px = Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0));
      return new Response(px, { headers: { 'content-type': px[0] === 0x89 ? 'image/png' : 'image/jpeg', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    } catch (e) {
      const text = String((e as Error)?.message ?? e);
      console.warn('주변 그리기 실패', text.slice(0, 200));
      // 계정 전체의 무료 양이 먼저 떨어진 경우
      const spent = /4006|neurons|allocation/i.test(text);
      if (spent) return json({ error: 'daily_limit' }, 429);
      // 모델의 안전 검사에 걸린 경우. 문제없는 그림(분홍빛 벽)도 걸린 적이 있다. 피해 가려 하지 않고 그대로 알린다
      return /3030|flagged/i.test(text) ? json({ error: 'flagged' }, 422) : json({ error: 'draw_failed' }, 502);
    }
  }
  return json({ error: 'not_found' }, 404);
}
