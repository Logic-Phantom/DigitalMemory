# Digital Memory

사진을 '보는' 대신 **사진 속으로 1인칭으로 걸어 들어가는** 개인 기억 공간입니다. 스크롤하면 밤 숲길을 걷고, 사진에 다가가면 그 장면이 깊이로 펼쳐집니다.

![사진 속으로 들어가는 순간(예시 기억)](docs/preview.jpg)

- 사진 한 장을 브라우저 안에서 3개 층으로 나누고, 앞 물체에 가려졌던 곳을 채웁니다.
- 나무, 물, 구름, 불빛이 영역별로 작게 움직입니다.
- 시선은 눈, 머리, 몸 순서로 따라가고 사진 속 사람과 밝은 곳을 차례로 봅니다.
- **사진은 서버에 저장하지 않습니다.** 사진과 분석 결과는 이 브라우저(IndexedDB)에만 남습니다.

## 실행

Node 22.13 이상이 필요합니다.

```powershell
npm install
```
```powershell
npm run dev
```

http://localhost:5180 을 엽니다. 사진이 없으면 그림으로 만든 예시 기억 5개가 나오고, 내 사진을 추가하면 예시는 사라집니다.

첫 사진을 넣을 때 AI 모델(약 55~60MB)을 한 번 내려받습니다. 사진은 밖으로 나가지 않고 모델 파일만 받습니다.

## 조작

| 동작 | 결과 |
| --- | --- |
| 스크롤 | 걷기 |
| 마우스, 손가락 좌우 드래그, 기울이기(모바일) | 둘러보기. 손을 떼고 2초 뒤 자동 시선으로 돌아감 |
| 사진 가까이나 안에서 클릭 | 제목·이야기 수정, 공기 중 입자 변경, 다시 분석, 지우기 |
| 아래 점 | 그 기억 앞으로 이동 |
| 걷기 재생 | 자동으로 걷기 |
| 흔들림 | 걸음 흔들림과 사진 속 움직임 세기. 멀미가 나면 '끄기' |

## 구글 포토 연결

구글은 2025년 3월 31일부터 앱이 사진 보관함 전체를 읽는 것을 막았습니다. 그래서 구글이 제공하는 선택 창(Photos Picker API)에서 **직접 고른 사진만** 가져옵니다. 한 번만 설정하면 됩니다.

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 프로젝트를 고르고 **Google Photos Picker API** 를 사용 설정합니다.
2. `OAuth 동의 화면`에서 본인 계정을 테스트 사용자로 넣습니다.
3. `사용자 인증 정보 → OAuth 클라이언트 ID → 웹 애플리케이션`을 만들고 승인된 리디렉션 URI 에 아래 주소를 넣습니다.
   `http://localhost:5180/api/google/callback`
4. 클라이언트 JSON 을 내려받아 등록합니다. 비밀 값은 커밋되지 않는 `.dev.vars` 에만 저장됩니다.

```powershell
npm run setup:google -- "$HOME\Downloads\client_secret_XXXX.json"
```

5. 개발 서버를 다시 켜고 `사진 추가 → 구글 계정 연결 → 구글 포토에서 고르기`를 누릅니다.

같은 사진은 두 번 들어오지 않고, 촬영일은 구글 포토의 날짜를 씁니다. 연결은 약 1시간 뒤 저절로 끊깁니다.

## 구조

```text
src/
  engine/   걷기·시선·숲·사진 셰이더 (spring, gaze, walk, layout 은 Three.js 없이 테스트 가능)
  ai/       깊이 추정·영역 분할(worker) → 층 분리·빈 곳 채우기·볼 거리 추출(pipeline)
  data/     사진 가져오기(EXIF), IndexedDB 저장, 예시 기억
  google/   구글 포토 선택·가져오기
worker/     구글 포토 중계 Cloudflare Worker (저장소 없음)
tests/      단위 테스트
docs/       설계 검토와 바꾼 수치
```

- 렌더링: Vite, TypeScript, Three.js
- AI: Transformers.js, Depth Anything V2 Small, SegFormer B0 ADE20K. WebGPU 를 쓰고 안 되면 WASM 으로 실행하며, 모델을 못 받으면 색 규칙으로 대신합니다.
- SegFormer 가중치는 비상업용 라이선스입니다. 개인용을 넘어서 쓰려면 모델을 바꿔야 합니다.

구글 OAuth 흐름은 같은 작업실의 Rang 프로젝트(state + PKCE)를 따랐고, 배포 구성(`wrangler.jsonc`)도 다른 프로젝트와 맞췄습니다.

## 배포 (아직 하지 않음)

Cloudflare Workers 에 올릴 수 있게 되어 있습니다. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_KEY` 를 `npx wrangler secret put` 으로 넣고, 구글 콘솔에 배포 주소의 `/api/google/callback` 을 추가한 뒤 실행합니다.

```powershell
npm run deploy
```

## 검사

```powershell
npm test
```
```powershell
npm run build
```

## 작업 내역

### 2026-12-22 · 0.1.0
- 단일 HTML 프로토타입을 Vite + TypeScript 프로젝트로 다시 구성
- 액자가 시선 광선을 따라 깊이로 펼쳐지는 진입 연출, 3개 층 렌더링, 빈 곳 채우기
- 나무·물·구름·불빛 셰이더와 눈·꽃잎·낙엽·먼지 입자
- 눈·머리·몸 3단계 시선, 볼 거리 자동 추출, 사용자 시선 우선
- 브라우저 안 AI 분석(깊이, 영역 분할)과 AI 를 못 쓸 때의 대체 분석
- 파일·끌어 놓기로 추가, EXIF 촬영일, 제목·이야기 편집, 브라우저 저장
- 구글 포토 Picker 연동 코드와 중계 Worker
- 단위 테스트 29개, GitHub Actions CI
- 기획서 수치 검토와 수정: [docs/DESIGN.md](docs/DESIGN.md)

확인한 것: Iris Xe 내장 그래픽, 1024×768 에서 프레임당 GPU 포함 3~8ms. 사진 분석은 WebGPU 로 첫 장 약 40초(모델 다운로드 포함), 이후 장당 약 3초.

### 남은 일
- 구글 콘솔 설정 뒤 실제 구글 포토로 연결 확인 (지금은 모의 응답 테스트만 통과)
- 실제 휴대폰에서 속도와 기울이기 확인
- 여러 기기 동기화: 지금은 브라우저마다 따로 저장되며, 브라우저 데이터를 지우면 기억도 사라집니다. 원본 사진은 따로 보관하세요.
- 중요한 사진용 영상 루프, 3D 월드 생성(유료 서비스라 비용 한도를 정한 뒤)
