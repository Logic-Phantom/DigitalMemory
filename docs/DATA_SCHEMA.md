# 저장 구조

IndexedDB `digital-memory-archive` 버전 1 입니다. 형식의 기준은 [`src/data/types.ts`](../src/data/types.ts) 입니다.

| 저장소 | 키 | 내용 |
| --- | --- | --- |
| `memories` | `id` | 기억 하나(`MemoryRecord`) |
| `media` | `id` | 파일 정보(`MediaAsset`). `memoryId` 로 기억과 이어진다 |
| `files` | `<media id>/original`, `/thumb`, `/view`, `/sphere`(AI 가 그린 360도 풍경), `space:<id>` | 파일 자체(Blob) |
| `vectors` | `text:<기억 id>`, `image:<기억 id>` | AI 색인. 지워도 다시 만들 수 있다 |
| `spaces` | `id` | 촬영한 3D 공간 정보 |
| `walks` | 기억 id | 입체로 걷기 분석 결과. 다시 만들 수 있다 |
| `meta` | 이름 | 마지막 백업 시각, 이전 결과, `legacy:<id>` 표시 |

## 기억 (`MemoryRecord`)

| 항목 | 뜻 |
| --- | --- |
| `title`, `description` | 제목과 이야기 |
| `capturedAt`, `dateSource` | 찍은 때와 그 근거(`exif`, `video`, `google`, `file`, `user`, `legacy`). `file` 이면 틀릴 수 있다고 화면에 알린다 |
| `location`, `latitude`, `longitude` | 직접 적은 장소, 사진에 있던 좌표 |
| `people`, `tags`, `albums`, `category`, `mood` | 분류 |
| `mediaIds` | 사진, 영상, 음성. 한 기억에 여러 개를 담을 수 있다 |
| `relatedMemoryIds`, `hiddenRelatedIds` | 직접 이은 기억, 자동으로 이어졌지만 끊은 기억 |
| `isFavorite`, `isArchived`, `deletedAt` | 즐겨찾기, 따로 보관, 휴지통에 넣은 때(30일 뒤 삭제) |
| `history` | 고치기 전 값의 목록 |
| `source`, `sourceId` | 파일 또는 구글 포토 |

`files` 의 `original` 은 덮어쓰지 않습니다. 화면용 크기(`view`)와 썸네일(`thumb`)은 따로 만듭니다.

## 1.x 에서 옮기기

1.x 는 `digital-memory` 라는 다른 DB 를 씁니다. 처음 열 때 새 DB 로 **복사**합니다.

- 옛 DB 에서는 읽기만 합니다. 예외는 하나로, 옮겨 온 기억을 휴지통에서 완전히 지울 때 옛 DB 에 남은 같은 기억도 지웁니다.
- 기억마다 한 트랜잭션으로 옮기고, 쓴 사진을 다시 읽어 크기가 다르면 되돌립니다.
- 옮긴 기억에는 `legacy:<id>` 표시를 남겨 두 번 옮기지 않습니다.
- 몇 개가 옮겨졌고 무엇이 실패했는지는 보관함에 나옵니다. 실패한 것은 `다시 옮기기`로 다시 시도합니다.

## localStorage

설정만 둡니다. 비밀번호나 키는 저장하지 않습니다.

`dm.theme`, `dm.place`, `dm.sort`, `dm.daily`, `dm.motion`, `dm.pickLimit`, `dm.ai.<모델>`(동의 여부), `dm.flip:<공간 id>`

## 구조를 바꿀 때

`src/data/db.ts` 의 버전을 올리고 `onupgradeneeded` 에서 저장소를 더합니다. 항목을 새로 만들면 `repo.ts` 의 `blank()` 에 기본값을 넣습니다.
