// Worker 진입점. Workers 런타임은 진입 파일에서 핸들러나 클래스가 아닌 값(문자열 등)을 내보내면 시작하지 못하므로
// 테스트에서 쓰는 이름들은 app.ts, budget.ts, door.ts, sphere.ts 에 둔다.
import google, { type Env } from './app';
import { door, type DoorEnv } from './door';
import { guard } from './headers';
import { isLocal, sphere, type SphereEnv } from './sphere';

export { Budget } from './budget';
export default {
  fetch(req: Request, env: Env & SphereEnv & DoorEnv): Promise<Response> {
    const { pathname, hostname } = new URL(req.url);
    const app = () => (pathname.startsWith('/api/sphere/') ? sphere(req, env) : pathname.startsWith('/api/') ? google.fetch(req, env) : env.ASSETS.fetch(req).then((r) => (import.meta.env.DEV ? r : guard(r))));
    // 이 PC 의 개발 서버(npm run dev)만 암호 없이 연다. 빌드하면 이 줄은 언제나 거짓이다
    return import.meta.env.DEV && isLocal(hostname) ? app() : door(req, env, app);
  },
};
