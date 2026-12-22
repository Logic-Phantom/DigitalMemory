// 구글 콘솔에서 내려받은 클라이언트 JSON → .dev.vars. 비밀 값은 화면에 출력하지 않는다.
// 사용: npm run setup:google -- "C:\\Users\\나\\Downloads\\client_secret_….json"
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error('클라이언트 JSON 경로를 적어 주세요: npm run setup:google -- <client_secret….json>');
  process.exit(1);
}
const { web } = JSON.parse(readFileSync(file, 'utf8'));
if (!web?.client_id || !web?.client_secret) {
  console.error('"웹 애플리케이션" 유형의 OAuth 클라이언트 JSON 이 아닙니다.');
  process.exit(1);
}
const need = 'http://localhost:5180/api/google/callback';
if (!web.redirect_uris?.includes(need)) console.warn(`주의: 승인된 리디렉션 URI 에 ${need} 가 없습니다. 콘솔에서 추가하세요.`);
const old = existsSync('.dev.vars') ? readFileSync('.dev.vars', 'utf8') : '';
const key = old.match(/^SESSION_KEY=(.+)$/m)?.[1] ?? randomBytes(32).toString('base64');
writeFileSync('.dev.vars', `GOOGLE_CLIENT_ID=${web.client_id}\nGOOGLE_CLIENT_SECRET=${web.client_secret}\nSESSION_KEY=${key}\n`);
console.log('.dev.vars 를 만들었습니다. 개발 서버를 다시 시작하면 적용됩니다. 내려받은 JSON 은 지워도 됩니다.');
