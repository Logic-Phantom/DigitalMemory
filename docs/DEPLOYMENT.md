# 실행과 배포

## 내 컴퓨터에서

Node 22.13 이상이 필요합니다.

```powershell
npm install
```
```powershell
npm run dev
```

http://localhost:5180 을 엽니다. 구글 포토 로그인 주소가 정해져 있어 포트는 바꾸지 않습니다. 개발 중에는 모델을 Hugging Face 에서 바로 받습니다.

## 검사

```powershell
npm test
```
```powershell
npm run build
```

`npm run build` 는 타입 검사를 함께 합니다. ESLint 설정은 없습니다. 무엇을 검사하는지는 [TESTING.md](TESTING.md)에 있습니다.

빌드한 결과를 배포 전에 보려면 `npm run preview` 를 씁니다. Worker 까지 실제 런타임으로 돌므로 배포하기 전에 한 번 열어 보세요.

## Cloudflare 에 올리기

```powershell
npm run deploy
```

모델을 `public/models` 에 받고(처음 약 400MB), 빌드하고, Workers 에 올립니다. 이미 받은 모델은 다시 받지 않습니다.

- 쓰는 것은 Workers 정적 파일과 작은 Worker 하나, 주변 그리기용 Workers AI 와 한도를 세는 Durable Object 하나입니다. R2, KV, D1 은 쓰지 않습니다.
- 암호를 확인하려고 모든 요청이 Worker 를 거칩니다. Workers Free 는 하루 10만 번까지이고, 넘으면 요금 없이 그날만 멈춥니다. 한도는 [Cloudflare 요금표](https://developers.cloudflare.com/workers/platform/pricing/)에서 확인하세요.
- 파일 하나는 25MiB 까지라 큰 모델은 나누어 올립니다.

### 입장 암호

**정하지 않으면 사이트가 닫힌 채로 뜹니다.** 8자 이상으로 정해 넣습니다.

```powershell
npx wrangler secret put OWNER_CODE
```

- 암호를 넣기 전에는 서버가 앱 코드, 모델, API 를 내주지 않습니다. 암호 화면과 그 스타일, 글꼴만 보입니다(`worker/door.ts`).
- 한 번 넣은 브라우저는 90일 동안 다시 묻지 않습니다. `보관함 > 잠그고 나가기`로 바로 잠글 수 있습니다.
- 암호를 바꾸면 들어와 있던 모든 브라우저가 다시 넣어야 합니다.
- 한 곳(IP)에서 하루 20번까지 넣어 볼 수 있고, 오전 9시에 다시 찹니다.
- 기억은 원래 각 브라우저에만 있으므로 다른 기기에서 암호를 넣어도 내 사진이 보이지는 않습니다.
- `npm run dev` 로 연 개발 서버는 이 PC 에서만 열리므로 묻지 않습니다. 빌드본은 `npm run preview` 로 확인합니다.

처음 올릴 때만 구글 포토용 값을 넣습니다. 구글 포토를 쓰지 않으면 건너뛰어도 됩니다.

```powershell
npx wrangler secret put GOOGLE_CLIENT_ID
```
```powershell
npx wrangler secret put GOOGLE_CLIENT_SECRET
```
```powershell
npx wrangler secret put SESSION_KEY
```

구글 콘솔의 승인된 리디렉션 URI 에 `https://<배포 주소>/api/google/callback` 도 넣습니다.

### 보안 머리말

배포본의 앱 응답에는 연결할 수 있는 곳을 묶는 정책(CSP)이 붙습니다(`worker/headers.ts`). 새 외부 주소를 쓰는 기능을 더하면 이 파일에도 넣어야 합니다. 개발 서버에는 붙지 않으므로 `npm run preview` 로 확인하세요.

### 이번 버전을 처음 올릴 때

DB 구조가 버전 2로 오르고, 그 뒤에는 이전 앱이 그 DB 를 열지 못합니다. **올리기 전에 지금 쓰는 브라우저마다 백업을 만드세요.** 자세한 것은 [MIGRATION.md](MIGRATION.md)에 있습니다.

## 주의

- 브라우저 저장소는 주소마다 따로입니다. `localhost` 에서 담은 기억은 배포 주소에 나오지 않습니다. 옮기려면 [백업과 복원](BACKUP_AND_RESTORE.md)을 쓰세요.
- 배포 주소를 바꾸면 기억도 새 주소로 옮겨야 합니다. 바꾸기 전에 백업하세요.
- `worker/index.ts` 에서는 핸들러와 Durable Object 클래스만 내보냅니다. 문자열 같은 값을 함께 내보내면 Worker 가 시작하지 못합니다.
