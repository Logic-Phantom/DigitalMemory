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

`npm run build` 는 타입 검사를 함께 합니다. ESLint 설정은 없습니다.

빌드한 결과를 배포 전에 보려면 `npm run preview` 를 씁니다. Worker 까지 실제 런타임으로 돌므로 배포하기 전에 한 번 열어 보세요.

## Cloudflare 에 올리기

```powershell
npm run deploy
```

모델을 `public/models` 에 받고(처음 약 400MB), 빌드하고, Workers 에 올립니다. 이미 받은 모델은 다시 받지 않습니다.

- 쓰는 것은 Workers 정적 파일과 작은 Worker 하나, 주변 그리기용 Workers AI 와 한도를 세는 Durable Object 하나입니다. R2, KV, D1 은 쓰지 않습니다.
- 정적 파일 요청은 무료이고 Worker 는 `/api/*` 에서만 돕니다. 한도는 [Cloudflare 요금표](https://developers.cloudflare.com/workers/platform/pricing/)에서 확인하세요.
- 파일 하나는 25MiB 까지라 큰 모델은 나누어 올립니다.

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

주변 그리기를 켜려면 [암호](INSIDE.md#켜기)도 넣습니다. 넣지 않으면 그 기능만 꺼진 채로 돕니다.

```powershell
npx wrangler secret put OWNER_CODE
```

구글 콘솔의 승인된 리디렉션 URI 에 `https://<배포 주소>/api/google/callback` 도 넣습니다.

## 주의

- 브라우저 저장소는 주소마다 따로입니다. `localhost` 에서 담은 기억은 배포 주소에 나오지 않습니다. 옮기려면 [백업과 복원](BACKUP_AND_RESTORE.md)을 쓰세요.
- 배포 주소를 바꾸면 기억도 새 주소로 옮겨야 합니다. 바꾸기 전에 백업하세요.
- `worker/index.ts` 에서는 핸들러와 Durable Object 클래스만 내보냅니다. 문자열 같은 값을 함께 내보내면 Worker 가 시작하지 못합니다.
