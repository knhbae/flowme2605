# Android 공유 입구(Web Share Target) 배관

설치형 Android 웹 앱에서 다른 앱의 공유 메뉴로 들어온 글·링크를 받는 배관만 미리 넣어 두었고, 기능은 아직 켜지 않았습니다.

## 이번에 만든 것
- `lib/flow/integrated-poc/share-target/share-payload.ts`:
  - `parseSharePayload`: 공유 폼(`title`, `text`, `url`) 공백 정리, 길이 제한(200/8000/2000자), `http://`·`https://` 절대 URL 검증 및 `new URL(s).href` 반환(`https:example.test` 등 비절대 URL 거부), `url`이 비고 `text` 끝에 있거나 단일 `http(s)` 링크면 `url`로 이동.
  - `SHARE_STASH_KEY`, `stashShare`, `takeShare`: 이미 정규화된 페이로드를 형태·URL만 검증해 링크 재추출 없이 1회성·10분 만료 보관/인출.
  - `SHARE_INBOX_DB`, `SHARE_INBOX_STORE`, `isShareRecordExpired`, `readShareInboxRecord`, `consumeShareInbox`: IndexedDB ID별 1회 읽기·만료 정리 계약 순수 헬퍼.
- `lib/flow/integrated-poc/share-target/share-payload.test.ts`: 위 로직과 `sw.js`의 `fetch` 분기·정규화 일치 검증 테스트.
- `public/alpha/sw.js`: 같은 출처 `POST /alpha/share`만 가로채 정규화 후 매 요청마다 새 랜덤 ID(`crypto.randomUUID` 또는 랜덤 hex)로 IndexedDB(`flowme-share` / `inbox` / 키 `<id>`, `savedAt` 포함)에 저장. IDB 열기·저장은 타임아웃(1500ms)과 `onblocked` 처리를 두고, 성공 시 `/alpha?from=share&s=<id>`, 폼 읽기·저장 실패 시 `/alpha?from=share&s=`(빈 `s`)로 항상 303 리다이렉트. 그 외 요청은 그대로 통과, 기존 푸시 코드 유지.
- `docs/share-target/manifest-share-target.json`: 적용 전 `share_target` 매니페스트 조각(`POST`, `multipart/form-data`, `title`/`text`/`url`, 파일 미포함).

## 읽기 측(클라이언트) IndexedDB 계약
- `/alpha?from=share&s=<id>` 진입 시:
  - `s`가 비어 있으면 IndexedDB에서 이전 기록을 열지 않고 즉시 실패로 처리("공유를 받지 못했어요" 안내).
  - `s`가 있으면 `flowme-share`/`inbox`에서 해당 `<id>` 레코드를 1회만 읽고 즉시 삭제. `savedAt` 기준 10분(`SHARE_STASH_TTL_MS`) 초과 시 무시.
  - 같은 정리 과정에서 스토어에 남아 있는 다른 레코드 중 10분 초과(또는 `savedAt` 손상) 레코드도 함께 삭제.
  - 읽은 레코드는 이미 정규화된 상태이므로 링크 재추출을 다시 실행하지 않고 형태·URL만 검증(`consumeShareInbox` / `readShareInboxRecord`).

## 아직 꺼져 있는 것
- `public/alpha/manifest.webmanifest`는 수정하지 않아 공유 목록에 FlowMe가 뜨지 않습니다.
- 서비스 워커 상시 등록은 아직 없습니다. 현재 `public/alpha/sw.js`는 `components/flow/task-unit/settings/push-switch.ts`에서 알림을 켤 때만 등록됩니다.
- 서비스 워커 미등록 첫 공유 대비 서버 `POST /alpha/share` 폴백, `lib/flow/task-unit/alpha-routes.ts`의 `from=share` 허용, IndexedDB 읽기 및 초안/선택 시트 UI는 연결 전입니다.

## 나중에 켤 때 순서
1. 설치형(`standalone`) 진입 시 `/alpha/sw.js`를 상시 등록하도록 추가합니다.
2. **서버 폴백 (`POST /alpha/share`)**: `/alpha/share`는 `lib/flow/integrated-poc/alpha-route-guard.ts`가 이미 허용(`/alpha/` 접두사)합니다. 아직 서비스 워커가 제어하지 않는 첫 공유를 대비해 `POST /alpha/share` 서버 라우트 핸들러를 추가합니다. 핸들러는 공유 본문을 서버 DB나 로그에 절대 남기지 않고 `parseSharePayload`로 정규화한 뒤, 정규화 결과(`{ payload, savedAt }`)를 `sessionStorage`의 `SHARE_STASH_KEY`(`flowme:share:pending`)에 안전하게(HTML/스크립트 이스케이프 + `Cache-Control: no-store`) 기록하고 즉시 `location.replace('/alpha?from=share')`로 이동하는 최소 HTML 페이지를 반환합니다(폼 읽기 실패 시 기록 없이 `location.replace('/alpha?from=share&s=')`).
3. **`lib/flow/task-unit/alpha-routes.ts` (59–65줄) 변경**: 현재 `alphaWorkspaceRoute`의 59–65줄은 `alarmArrival(params)`에 해당하지 않는 `from=share`와 `s` 쿼리를 `legacyQuery`로 판정해 `/alpha/old`(또는 `closed`일 때 `/alpha?old=closed`)로 307 리다이렉트합니다. `pushed` 분기(59–60줄)와 같은 위치에서 `from=share` 진입(예: `from`이 단일 `'share'`이고 추가 키가 없거나 단일 `s`만 있는 형태)을 `legacyQuery` 검사 이전에 `{ kind: 'rewrite', pathname: '/alpha/tu' }`로 허용하도록 추가합니다.
4. `/alpha?from=share` 진입 시 `s` 파라미터가 있으면 위 IndexedDB 계약(`consumeShareInbox`)으로, `s` 없이 서버 폴백으로 진입했으면 `takeShare(sessionStorage)`로 페이로드를 읽어 초안/선택 시트 UI에 연결합니다.
5. `docs/share-target/manifest-share-target.json`의 `share_target`을 `public/alpha/manifest.webmanifest`에 병합하고 Android Chrome 설치형 실폰에서 검증합니다.
