# 링크 · 이어진 일 · 하위 항목 메모 · 시간 조각 배포 순서 (ROLLOUT)

12/1에 작성했다(Codex r2 FIX 1·3 반영). r4에서 이어진 일과 하위 항목 메모를 링크와 같은 DB 변경(`20261202100000`)에 묶었다.

배포 순서는 서버가 강제한다. 단계를 건너뛰면 해당 요청은 503 `unavailable`로 기다리고, 앱의 보낼 목록은 지워지지 않는다.

## `20261202100000`이 더하는 칸

| 칸 | 저장 자리 | 받는 곳 |
|---|---|---|
| 링크 | `own_values.links = [{url, label?}]` | 할 일, 반복, 회차 덮어쓰기 |
| 이어진 일 | `own_values.after` = 앞 할 일 id. 끝낸 쪽 '→ 이어짐'은 거꾸로 찾아 보여 주고 저장하지 않는다. | 할 일만 |
| 하위 항목 메모 '모든 회차' | `tu_repeats_v1.checklist[].memo` | 반복 |
| 하위 항목 메모 '이번만' | 회차 덮어쓰기 `ext.own_values.item_memos = {항목 id: 메모}` | 회차 덮어쓰기만 |

'이번만' 메모는 회차 덮어쓰기에 두었다. 이 객체는 `occ.put`이 이미 `tu_own_values_valid_v1`로 검사하고, 이번에 그 함수를 어차피 교체하기 때문이다. 그래서 op 함수와 기록 메모(새 target)는 건드리지 않는다.

교체하는 함수는 두 개이고, 둘 다 넓히기만 한다.

- `tu_own_values_valid_v1`: d2bfa75c → 2848a3bc
- `tu_repeat_valid_stage3`: 1ace0181 → 33a75967

## 장치

| 장치 | 위치 | 하는 일 |
|---|---|---|
| 읽기 수준 헤더 | `model/wire.ts` `TU_READ_LEVEL = 2`, `tu-transport.ts` | 이 빌드부터 모든 TU 요청에 `X-FlowMe-TU-Read: 2`를 붙인다. 12/1 이전 앱은 헤더가 없어 0으로 본다. 수준 2는 위 네 칸과 시간 조각을 모두 읽는다는 뜻이다. |
| 서버 최저 수준 | env `FLOWME_TU_MIN_READ` | 요청 수준이 이 값보다 낮으면 open·pull·apply와 백업 내려받기(`/api/alpha/tasks/backup`)를 모두 503으로 답하고, 응답 머리에 `X-FlowMe-TU-Gate: read-level`을 붙인다. 비어 있으면 0이라 모든 앱을 받는다. |
| 새 칸 쓰기 | env `FLOWME_TU_FIELDS_WRITE=on` | 위 네 칸을 쓰는 명령을 받는다. `own_values`에 `links`·`after`·`item_memos` 키가 있거나(빈 링크 목록 포함) `checklist` 항목에 `memo`가 있는 명령이 대상이다. `FLOWME_TU_MIN_READ`가 2 이상이고 요청 수준도 2 이상일 때만 받는다. 그 밖에는 `fields-off`로 거절한다. r3까지의 이름 `FLOWME_TU_LINKS_WRITE`는 쓰지 않는다. |
| 시간 조각 쓰기 | env `FLOWME_TU_TIME_BLOCKS_WRITE=on` | `block.put`·`block.delete`를 받는다. 위와 같은 수준 조건에 더해 `FLOWME_ALPHA_OLD_SCREEN=closed`여야 한다. 그 밖에는 `time-blocks-off`로 거절한다. |
| 옛 화면 복귀 | `migration-handler.ts` | 시간 조각 쓰기가 켜질 수 있는 동안에는 옛 화면 복귀를 409 `return-closed`로 막는다. `FLOWME_TU_TIME_BLOCKS_WRITE=on`이고 최저 수준이 2 이상인 때다. 옛 화면을 다시 열어도 막힌다. 복귀한 뒤 재이전하면 할 일이 하드 삭제되고, FK가 조각까지 지우기 때문이다. |
| 앱 스위치 | `LINKS_WRITE`, `AFTER_WRITE`, `ITEM_MEMO_WRITE`, `TIME_BLOCKS_WRITE`(코드 상수, 모두 false) | 화면이 쓰기를 내보낼지 정한다. 서버 스위치가 꺼진 채 앱 스위치만 켜면 그 명령은 503으로 기다리고, 뒤에 쌓인 저장도 함께 멈춘다. **서버 스위치를 먼저 켠다.** |
| 모르는 저장값 키 | `create-store.ts` `unknown-fields` | 이 빌드가 모르는 own_values 키는 더 새 빌드가 쓴 것이다. 그런 키가 든 행을, 그 키를 빼고 다시 쓰는 편집(장소·목표·반복·회차)은 거절한다. 조용히 지우지 않는다. `after`와 `item_memos`는 이 빌드가 아는 키라서 편집할 때 그대로 실려 간다. |

새 행 묶음이나 새 own_values 키를 더할 때는 `TU_READ_LEVEL`을 3으로 올리고 아래 F1을 되풀이한다. r3 빌드만 따로 수준 2로 배포하면 안 된다. r3 빌드는 `after`와 항목 메모를 모르기 때문이다. 수준 2 앱은 r4를 포함한 빌드부터다.

## 새 칸 (링크 · 이어진 일 · 하위 항목 메모)

| 단계 | 할 일 | 확인 |
|---|---|---|
| F0 | 이 빌드(읽기 단계)를 배포한다. env는 바꾸지 않는다. | `/api/alpha/health`의 build가 후보와 같다. 앱이 평소처럼 저장된다. 브라우저 개발 도구의 `/api/alpha/tasks` 요청에 `X-FlowMe-TU-Read: 2`가 있다. |
| F1 | 모든 기기(폰·태블릿·PC 브라우저·설치 앱)를 새로 고쳐 새 빌드로 올린다. 그 뒤 `FLOWME_TU_MIN_READ=2`로 서버를 다시 띄운다. | ① 기기마다 새 빌드 알림이 사라졌는지 사용자에게 확인한다. ② 헤더 없는 요청이 503 + `X-FlowMe-TU-Gate: read-level`이다(아래 '헤더 확인'). ③ 새 앱은 평소처럼 저장된다. 남은 옛 탭은 '연결 안 됨'으로 기다리고, 새로 고치면 보낼 목록을 그대로 보낸다. |
| F2 | DB `20261202100000`을 적용한다. | ① 적용 전 `operator/…_precheck.sql`이 두 줄을 낸다: `tu_own_values_valid_v1(jsonb,boolean)\|PASS_BASE\|d2bfa75c…`, `tu_repeat_valid_stage3(jsonb)\|PASS_BASE\|1ace0181…`. ② apply한다. ③ `…_verify.sql`이 `0\|0\|0`이다(링크 행\|이어진 일 행\|항목 메모 행). ④ precheck를 다시 돌리면 두 줄이 `PASS_APPLIED\|2848a3bc…`, `PASS_APPLIED\|33a75967…`이다. |
| F3 | `FLOWME_TU_FIELDS_WRITE=on`으로 서버를 다시 띄운다. | 새 칸이 든 명령이 더는 `fields-off`가 아니다. 아직 보내는 앱이 없으면 변화가 없다. |
| F4 | 시안 승인 뒤 해당 앱 스위치(`LINKS_WRITE`·`AFTER_WRITE`·`ITEM_MEMO_WRITE`)를 켠 앱을 배포한다. 칸마다 따로 켤 수 있다. | 링크: 하나를 넣으면 다른 기기에서 보이고, 그 기기에서 장소를 고쳐도 링크가 남는다. 이어진 일: 연결한 뒤 앞 할 일에 '→ 이어짐'이 보이고, 장소를 고쳐도 연결이 남는다. 항목 메모: '모든 회차'와 '이번만' 메모가 그날 함께 보이고, 회차를 따로 옮기면 하위 할 일 메모에 두 메모가 순서대로 들어간다. |

F4 빌드는 `claude/detail-move-20261201`(묶음 5 2단계, 12/2)이다. 세 앱 스위치를 모두 켰다. 화면은 미리보기 계정의 자세히(링크 칸, 이어진 일, 반복 하위 항목 메모), 끝낼 때 바와 끝냄 알림의 '+ 다음 할 일', 오늘 반복 줄의 하위 항목 메모다. 이 빌드는 F3(`FLOWME_TU_FIELDS_WRITE=on`) 뒤에만 낸다.

**끄기.** 새 칸 행이 하나라도 있으면 `FLOWME_TU_FIELDS_WRITE`를 끄지 않는다. 끄면 그 행을 실어 보내는 편집까지 기다리게 된다. 새로 쓰는 것만 멈추려면 해당 앱 스위치를 false로 바꾼 앱을 낸다.

**DB 롤백.** 네 칸의 행이 모두 0개일 때만 된다(`NEW_FIELD_ROWS_EXIST`). 반복의 항목 메모는 '이번부터 바꾸기'(split)를 해도 옛 반복 행에 남는다. 그래서 한 번 쓰이면 롤백하기 어렵다고 보고 F2를 정한다.

롤백 파일은 행을 세기 전에 같은 트랜잭션에서 `tu_accounts_v1`을 EXCLUSIVE로, 할 일·반복·회차 표를 SHARE ROW EXCLUSIVE로 잠근다. 쓰기는 모두 계정 행을 먼저 잠그므로(`tu_apply_v1`, `tu_migration_review_v1`), 진행 중인 쓰기는 끝날 때까지 기다렸다가 센다. 새 쓰기는 검사 전에 기다렸다가 좁아진 검사를 만난다. 그동안 저장은 몇 초 멈출 수 있다. 15초 안에 잠그지 못하면 `lock_timeout`으로 아무것도 바꾸지 않고 멈추니 다시 돌린다.

## 시간 조각

| 단계 | 할 일 | 확인 |
|---|---|---|
| T0 | F1까지 끝났는지 확인한다(`FLOWME_TU_MIN_READ=2`). | F1의 확인과 같다. |
| T1 | DB `20261202110000`을 적용한다. | ① precheck에서 함수 4개가 BASE이고(`tu_operation_internal_v1`은 e305e90d), op 함수는 ABSENT, 표는 f다. ② apply한다. ③ verify가 `0\|0`이다. ④ precheck를 다시 돌리면 4개가 APPLIED다. |
| T2 | `FLOWME_ALPHA_OLD_SCREEN=closed`인지 확인하고 `FLOWME_TU_TIME_BLOCKS_WRITE=on`으로 서버를 다시 띄운다. | 옛 화면 복귀 요청이 409 `return-closed`다. 조각 명령이 더는 `time-blocks-off`가 아니다. |
| T3 | 시안 승인 뒤 `TIME_BLOCKS_WRITE=true` 앱을 배포한다. | 조각 하나를 놓으면 다른 기기에서 보인다. 백업 내려받기가 되고, 백업에 `tu_time_blocks_v1`이 있다. |

**끄기.** 조각 행이 있으면 `FLOWME_TU_TIME_BLOCKS_WRITE`를 끄지 않는다. 옛 화면 복귀를 막는 것도 이 스위치다. 새 조각만 멈추려면 `TIME_BLOCKS_WRITE=false` 앱을 낸다.

**DB 롤백.** 쓰기만 멈추고 표와 행은 남긴다.

## 헤더 확인

인증 정보 없이 서버의 수준 검사만 본다. 게이트는 인증보다 먼저 답한다. 토큰 자리에는 20자 이상의 아무 글자나 넣는다. 실제 토큰은 쓰지 않는다. Origin은 실제 사이트 주소다.

```powershell
curl.exe -s -D - -o NUL -X POST "https://<사이트>/api/alpha/tasks" -H "Origin: https://<사이트>" -H "Content-Type: application/json" -H "Authorization: Bearer not-a-real-token-000000" --data "{\"kind\":\"open\"}"
```

- F1 전: 401이 나온다(가짜 토큰). 게이트는 통과한 것이다.
- F1 뒤: 503과 `X-FlowMe-TU-Gate: read-level`이 나온다.
- F1 뒤 `-H "X-FlowMe-TU-Read: 2"`를 더하면 401로 돌아온다. 게이트는 통과했고 인증에서 막힌 것이다.

## 남는 점

- 백업 내려받기도 같은 최저 수준을 본다(Codex r4 FIX 1). 옛 앱은 백업 대신 503을 받고, 새로 고친 뒤 전체 백업을 받는다. 옛 앱용으로 새 표를 뺀 백업은 만들지 않았다. 그런 백업은 완전해 보이면서 행이 빠져 있어서, 나중에 그것으로 되살리면 그 행을 잃기 때문이다.
- 옛 앱이 F1 전에 새 행 묶음을 건너뛰고 커서를 넘기는 일은 생기지 않는다. 새 값은 F3·T2 뒤에만 생기고, 그때는 옛 앱이 서버에 닿지 못한다.
- DB는 `item_memos`의 항목 id가 그 반복의 체크 목록에 있는지 보지 않는다. 앱 빌더는 없는 항목을 거절하고, 읽을 때는 있는 항목만 보여 준다.
- 할 일을 반복으로 바꾸면 `after`는 할 일 쪽에만 남는다. 바꾸기를 되돌리면 할 일이 연결째 돌아온다.
- 할 일을 반복으로 바꿀 때 하위 할 일의 메모는 항목 메모로 옮기지 않는다. 지금 동작(제목만 옮김) 그대로이고, 옮길지는 화면 단계에서 정한다.
