# Android 공유 입구(Web Share Target) 배관

설치형 Android 웹 앱에서 다른 앱의 공유 메뉴로 들어온 글·링크를 받는 배관만 미리 넣어 두었고, 기능은 아직 켜지 않았습니다.

## 이번에 만든 것
- `lib/flow/integrated-poc/share-target/share-payload.ts`: 공유 폼(`title`, `text`, `url`) 정규화(`parseSharePayload` — 공백 정리, 길이 제한 200/8000/2000자, `http(s)` 검증, `url`이 비고 `text` 끝에 있거나 단일 `http(s)` 링크면 `url`로 이동)와 1회성·10분 만료 임시 보관(`SHARE_STASH_KEY`, `stashShare`, `takeShare`).
- `lib/flow/integrated-poc/share-target/share-payload.test.ts`: 위 로직과 `sw.js`의 `fetch` 분기 검증 테스트.
- `public/alpha/sw.js`: 같은 출처 `POST /alpha/share`만 가로채 정규화 후 IndexedDB(`flowme-share` / `inbox` / 키 `latest`, `savedAt` 포함)에 저장하고 `/alpha?from=share`로 303 리다이렉트. 그 외 요청은 그대로 통과, 기존 푸시 코드 유지.
- `docs/share-target/manifest-share-target.json`: 적용 전 `share_target` 매니페스트 조각(`POST`, `multipart/form-data`, `title`/`text`/`url`, 파일 미포함).

## 아직 꺼져 있는 것
- `public/alpha/manifest.webmanifest`는 수정하지 않아 공유 목록에 FlowMe가 뜨지 않습니다.
- 서비스 워커 상시 등록은 아직 없습니다. 현재 `public/alpha/sw.js`는 `components/flow/task-unit/settings/push-switch.ts`에서 알림을 켤 때만 등록됩니다.
- 서비스 워커 미등록 첫 공유 대비 서버 `/alpha/share` POST 폴백, `/alpha?from=share` 라우트 허용(`lib/flow/task-unit/alpha-routes.ts`), IndexedDB 읽기 및 초안/선택 시트 UI는 연결 전입니다.

## 나중에 켤 때 순서
1. 설치형(`standalone`) 진입 시 `/alpha/sw.js`를 상시 등록하도록 추가합니다.
2. `/alpha/share` POST 서버 폴백 핸들러(비저장·비기록)를 만들고, `lib/flow/task-unit/alpha-routes.ts`에서 `from=share`를 새 화면 경로로 허용합니다.
3. `/alpha?from=share` 진입 시 IndexedDB(`flowme-share`/`inbox`/`latest`)를 읽어 삭제한 뒤 `share-payload`와 초안/선택 시트 흐름에 연결합니다.
4. `docs/share-target/manifest-share-target.json`의 `share_target`을 `public/alpha/manifest.webmanifest`에 병합하고 Android Chrome 설치형 실폰에서 검증합니다.
