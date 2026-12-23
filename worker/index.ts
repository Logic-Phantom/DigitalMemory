// Worker 진입점. Workers 런타임은 진입 파일에서 핸들러나 클래스가 아닌 값(문자열 등)을 내보내면 시작하지 못하므로
// 테스트에서 쓰는 이름들은 app.ts, budget.ts, sphere.ts 에 둔다.
import google, { type Env } from './app';
import { sphere, type SphereEnv } from './sphere';

export { Budget } from './budget';
export default {
  fetch: (req: Request, env: Env & SphereEnv): Promise<Response> => (new URL(req.url).pathname.startsWith('/api/sphere/') ? sphere(req, env) : google.fetch(req, env)),
};
