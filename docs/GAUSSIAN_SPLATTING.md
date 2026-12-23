# 촬영한 3D 공간 넣기

Gaussian Splatting 은 한 장소를 여러 각도에서 찍은 사진으로 만든 3D 기록입니다. 이 앱은 **완성된 파일을 열기만** 합니다. 만드는 일은 GPU 가 필요해 브라우저 안에서 하지 않습니다.

사진 한 장으로는 만들 수 없습니다. 사진 한 장을 겹으로 나누는 `입체로 걷기`는 추정한 깊이이며, 앱에서도 둘을 구분해 적어 둡니다.

## 만들기

1. **찍기**: 장소를 천천히 돌면서 겹치게 50~200장 찍거나 1~2분 영상을 찍습니다. 노출을 고정하고, 움직이는 사람과 거울, 유리를 피합니다.
2. **학습하기**: 아래 도구는 무료로 쓸 수 있습니다. 사용 조건은 바뀔 수 있으니 받을 때 확인하세요.
   - [Brush](https://github.com/ArthurBrussee/brush) (Apache-2.0)
   - [Nerfstudio](https://docs.nerf.studio/) 의 splatfacto (Apache-2.0, NVIDIA GPU 필요)
   - 카메라 위치 계산이 필요하면 [COLMAP](https://colmap.github.io/) (BSD)
3. **줄이기**: [SuperSplat](https://superspl.at/editor) 편집기(MIT)에서 멀리 튄 점을 지우고 내보냅니다.

## 가져오기

`갤러리 → 3D 공간 → 3D 파일 가져오기`에서 고른 뒤 이름을 적고 이어질 기억을 고릅니다.

| 형식 | 비고 |
| --- | --- |
| `.ply` | Gaussian Splatting 으로 학습한 것만. 일반 점구름이나 메시는 이유를 알리고 거절한다 |
| `.splat` | 점 하나에 32바이트. 잘린 파일은 거절한다 |
| `.spz`, `.ksplat`, `.sog` | 압축 형식. 가져올 때는 머리말만 검사한다 |

직접 열어 확인한 형식은 `.ply` 와 `.splat` 입니다. 나머지 셋은 렌더러(Spark)가 지원하지만 이 앱에서 실제 파일로 시험하지 않았습니다.

- 위아래가 뒤집혀 보이면 `위아래 뒤집기`를 누르세요. 파일마다 기억합니다.
- 300MB 를 넘으면 가져오기 전에 묻습니다. 휴대폰에서는 100MB 이하를 권합니다.
- WebGL2 가 필요합니다. 없으면 이 화면만 열리지 않고 다른 기능은 그대로입니다.

## 렌더러 바꾸기

`src/engine/splat.ts` 의 `SpaceViewer`(`open`, `flip`, `reset`, `zoom`, `dispose`)를 지키는 클래스를 만들고 `ui/space.ts` 에서 불러오면 됩니다. 지금은 [Spark](https://github.com/sparkjsdev/spark) 2.4(MIT)를 씁니다.
