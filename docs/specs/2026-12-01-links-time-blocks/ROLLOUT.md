# 링크 · 시간 조각 배포 순서 (ROLLOUT)

12/1 작성(Codex r2 FIX 1·3 반영). 순서는 사람이 지키는 것이 아니라 서버가 막는다. 단계를 건너뛰면 해당 요청은 503 `unavailable`로 기다리고, 앱의 보낼 목록은 지워지지 않는다.

## 장치

| 장치 | 위치 | 하는 일 |
|---|---|---|
| 읽기 수준 헤더 | `model/wire.ts` `TU_READ_LEVEL = 2`, `tu-transport.ts` | 이 빌드부터 모든 TU 요청에 `X-FlowMe-TU-Read: 2`를 붙인다. 12/1 이전 앱은 헤더가 없어 0이다. |
| 서버 최저 수준 | env `FLOWME_TU_MIN_READ` | 이 값보다 낮은 앱의 요청(open·pull·apply 모두)은 503이고, 응답 머리에 `X-FlowMe-TU-Gate: read-level`이 붙는다. 비어 있으면 0으로, 모든 앱을 받는다. |
| 링크 쓰기 | env `FLOWME_TU_LINKS_WRITE=on` | `own_values`에 `links` 키가 든 명령(할 일·반복·회차, 빈 목록 포함)을 받는다. `FLOWME_TU_MIN_READ`가 2 이상이고 요청 수준도 2 이상일 때만 받는다. 그 밖에는 `links-off`. |
| 시간 조각 쓰기 | env `FLOWME_TU_TIME_BLOCKS_WRITE=on` | `block.put`·`block.delete`를 받는다. 위와 같은 수준 조건에 더해 `FLOWME_ALPHA_OLD_SCREEN=closed`여야 한다. 그 밖에는 `time-blocks-off`. |
| 옛 화면 복귀 | `migration-handler.ts` | 시간 조각 쓰기가 켜질 수 있는 동안(`FLOWME_TU_TIME_BLOCKS_WRITE=on`이고 최저 수준 2 이상)에는 옛 화면 복귀를 409 `return-closed`로 막는다. 옛 화면을 다시 열어도 막힌다. 복귀 뒤 재이전은 할 일을 하드 삭제하고, FK가 조각까지 지우기 때문이다. |
| 앱 스위치 | `LINKS_WRITE`, `TIME_BLOCKS_WRITE`(코드 상수) | 화면에서 쓰기를 내보낼지 정한다. 서버 스위치가 꺼진 채 앱 스위치만 켜면 그 명령은 503으로 기다리고, 뒤에 쌓인 저장도 함께 멈춘다. **서버 스위치를 먼저 켠다.** |
| 모르는 저장값 키 | `create-store.ts` `unknown-fields` | 이 빌드가 모르는 own_values 키(더 새 빌드가 쓴 것)가 든 행은, 그 키를 빼고 다시 쓰는 편집(장소·목표·반복·회차)을 거절한다. 조용히 지우지 않는다. |

새 행 묶음이나 새 own_values 키를 더할 때는 `TU_READ_LEVEL`을 3으로 올리고 아래 L1을 되풀이한다.

## 링크

| 단계 | 할 일 | 확인 |
|---|---|---|
| L0 | 이 빌드(읽기)를 배포한다. env는 바꾸지 않는다. | `/api/alpha/health`의 build가 후보와 같다. 앱이 평소처럼 저장된다. 브라우저 개발 도구의 `/api/alpha/tasks` 요청에 `X-FlowMe-TU-Read: 2`가 있다. |
| L1 | 모든 기기(폰·태블릿·PC 브라우저·설치 앱)를 새로 고쳐 새 빌드로 올린다. 그 뒤 `FLOWME_TU_MIN_READ=2`로 서버를 다시 띄운다. | ① 기기마다 새 빌드 알림이 사라졌는지 사용자에게 확인한다. ② 헤더 없는 요청이 503 + `X-FlowMe-TU-Gate: read-level`이다(아래 '헤더 확인'). ③ 새 앱은 평소처럼 저장된다. 남은 옛 탭은 '연결 안 됨'으로 기다렸다가, 새로 고치면 보낼 목록을 그대로 보낸다. |
| L2 | DB `20261202100000` 적용 | `operator/…_precheck.sql`이 `PASS_BASE\|d2bfa75c…` → apply → `…_verify.sql` → precheck가 `PASS_APPLIED\|25a0de5d…`. |
| L3 | `FLOWME_TU_LINKS_WRITE=on`으로 다시 띄운다. | 링크가 든 명령이 더는 `links-off`가 아니다(아직 보내는 앱이 없으면 변화 없음). |
| L4 | 시안 승인 뒤 `LINKS_WRITE=true` 앱을 배포한다. | 링크 하나를 넣고 다른 기기에서 보인다. 그 기기에서 장소를 고쳐도 링크가 남는다. |

끄기: 링크 행이 하나라도 있으면 `FLOWME_TU_LINKS_WRITE`를 끄지 않는다. 끄면 기존 링크를 실어 보내는 편집까지 기다리게 된다. 새 링크만 멈추려면 `LINKS_WRITE=false` 앱을 낸다. DB 롤백은 링크 행이 0개일 때만 된다(`LINK_ROWS_EXIST`).

## 시간 조각

| 단계 | 할 일 | 확인 |
|---|---|---|
| T0 | L1까지 끝났는지 확인한다(`FLOWME_TU_MIN_READ=2`). | 위 L1 확인과 같다. |
| T1 | DB `20261202110000` 적용 | precheck에서 함수 4개가 BASE(`tu_operation_internal_v1`은 e305e90d), op 함수는 ABSENT, 표는 f → apply → verify `0\|0` → precheck에서 APPLIED 4개. |
| T2 | `FLOWME_ALPHA_OLD_SCREEN=closed`를 확인하고 `FLOWME_TU_TIME_BLOCKS_WRITE=on`으로 다시 띄운다. | 옛 화면 복귀 요청이 409 `return-closed`다. 조각 명령이 더는 `time-blocks-off`가 아니다. |
| T3 | 시안 승인 뒤 `TIME_BLOCKS_WRITE=true` 앱을 배포한다. | 조각 하나를 놓고 다른 기기에서 보인다. 백업 내려받기가 된다. 백업에 `tu_time_blocks_v1`이 있다. |

끄기: 조각 행이 있으면 `FLOWME_TU_TIME_BLOCKS_WRITE`를 끄지 않는다. 옛 화면 복귀를 막는 것도 이 스위치다. 새 조각만 멈추려면 `TIME_BLOCKS_WRITE=false` 앱을 낸다. DB 롤백은 쓰기만 멈추고 표와 행은 남긴다.

## 헤더 확인

인증 정보 없이 서버의 수준 검사만 본다. 게이트는 인증 앞에서 답한다. 토큰 자리는 20자 이상의 아무 글자를 쓴다(실제 토큰을 쓰지 않는다). Origin은 실제 사이트 주소다.

```powershell
curl.exe -s -D - -o NUL -X POST "https://<사이트>/api/alpha/tasks" -H "Origin: https://<사이트>" -H "Content-Type: application/json" -H "Authorization: Bearer not-a-real-token-000000" --data "{\"kind\":\"open\"}"
```

- L1 전: 401(가짜 토큰). 게이트는 통과다.
- L1 뒤: 503, `X-FlowMe-TU-Gate: read-level`.
- L1 뒤 `-H "X-FlowMe-TU-Read: 2"`를 더하면 401로 돌아온다(게이트 통과, 인증 실패).

## 남는 점

- 백업 내려받기 경로(`/api/alpha/tasks/backup`)는 수준을 보지 않는다. 조각이 생긴 뒤 옛 화면(12/1 이전 앱)에서 백업을 받으면 '응답이 올바르지 않음'으로 실패한다. 데이터는 그대로이고, T0에서 옛 앱이 없음을 확인하므로 남는 경우는 없어야 한다.
- 옛 앱이 L1 전에 조각 행 묶음을 건너뛰고 커서를 넘기는 일은 생기지 않는다. 조각은 T2 뒤에만 생기고, 그때는 옛 앱이 서버에 닿지 못한다.
