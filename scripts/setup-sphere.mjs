// 주변 그리기 암호를 만들어 .dev.vars 에 적는다. 이미 있으면 바꾸지 않는다.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../.dev.vars', import.meta.url);
const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (/^OWNER_CODE=.{8,}$/m.test(old)) console.log('.dev.vars 에 OWNER_CODE 가 이미 있습니다.');
else {
  const rest = old.replace(/^OWNER_CODE=.*\r?\n?/m, '');
  writeFileSync(file, `${rest}${rest && !rest.endsWith('\n') ? '\n' : ''}OWNER_CODE=${randomBytes(12).toString('hex')}\n`);
  console.log('.dev.vars 에 OWNER_CODE 를 만들었습니다. 빌드본(npm run preview)에서 한 번 입력하면 그 브라우저가 기억합니다.');
}
console.log('배포본에는 `npx wrangler secret put OWNER_CODE` 로 같은 값을 넣으세요.');
