# 새 쓰기 구조 1단계 작업 나누기

**Date:** 2026-11-18
**Status:** 검토 전(총괄이 읽고 맡김)
**맡는 쪽:** 코드 구현 Codex gpt-6.2-astra(혼자 구현, 안쪽 세션으로 나눠도 됨). QA와 읽기 검토 gpt-6.2-sol. DB 적용과 시험 계정은 총괄.
**범위:** `plan.md` 10절의 **1단계만**. 2단계부터의 것은 만들지 않습니다.

**11/18 T09 덧붙임 — 아래의 시험 계정·시드 지시를 대신합니다.** 새 계정을 만들거나 합성 할 일을 운영에 넣지 않습니다. 총괄만 지정한 계정의 `tu_accounts_v1` 행을 넣는 켜기 파일과, 그 계정의 새 표 행만 지우는 끄기 파일을 실행합니다. 기존 Alpha 자료는 읽거나 쓰지 않습니다. 개발 확인에는 로컬 합성 서버만 씁니다.

**함께 읽을 것:** `plan.md`(특히 "검토 반영 11/18"이 붙은 절), `REVIEW.md`, `RULES.md`, `spec.md`의 A-04·A-08, W-01~W-08·W-10·W-15·W-16, X-01~X-08, `qa.md`.

## 1단계가 끝났다는 것

1. 휴대폰에서 오늘 자리 빈 줄에 한글로 쓰고 엔터 → 닫았다 열어도, 다른 기기에서 열어도 같은 줄이 있다.
2. 비행기 모드에서 세 줄을 쓰고 앱을 닫았다 연 뒤 연결하면 서버에 세 줄이 있다.
3. 조합 중 엔터 20번(W-04)과 300줄에서 치기(W-05)가 실제 앱에서 통과한다.

## 지킬 것 (모든 작업에 해당)

- **기존 것을 고치지 않습니다.** `lib/flow/integrated-poc/**`, `components/flow/integrated-poc/**`, `app/alpha/page.tsx`, `app/api/alpha/account/**`, `middleware.ts`는 한 글자도 바꾸지 않습니다. 불러 쓰기만 합니다. 새 파일은 아래 "파일과 맡는 작업"의 자리에만 만듭니다.
- **DB에 손대지 않습니다.** 코드 모델은 SQL 파일을 **쓰기만** 합니다. 운영 DB에 넣는 것은 총괄이고, 승인 범위는 이 문서 부록 A·B의 것(표 6개, 함수)뿐입니다. 코드 모델과 QA 모델은 Supabase에 SQL을 실행하지 않습니다.
- **실제 데이터 금지.** 시험 자료, 캡처, 기록에 실제 사용자의 글·이름·메일·계정 번호를 넣지 않습니다. 합성 글만 씁니다(예: "합성 할 일 017").
- **비밀 값.** `.env`, `D:\FlowMe-Secrets`, 키 파일을 열지 않습니다. 시험 계정의 세션은 총괄이 실행할 때 환경 값으로만 넘기고 파일에 적지 않습니다.
- **설치 금지.** 새 패키지를 넣지 않습니다(IndexedDB, Web Locks, BroadcastChannel은 브라우저 기능을 직접 씀). `npx`로 서버를 띄우지 않습니다. 작업 폴더의 `node_modules/.bin/next`를 절대 경로로 부릅니다.
- **포트.** 로컬 확인은 Codex 몫인 `127.0.0.1:3104`만 씁니다. 운영(3105)과 다른 세션의 포트(3110~3134)는 건드리지 않습니다. 브라우저 확인은 한 번에 한 줄기만 돌립니다.
- **작업 자리.** 경로는 Alpha 제품 뿌리(운영 폴더 `.../points/clean-on3/product`와 같은 짜임) 기준입니다. 어느 브랜치·작업 폴더에서 시작할지는 총괄이 맡길 때 정해 줍니다. 운영 폴더 자체에서는 일하지 않습니다.
- **로컬 로그인.** 실제 계정으로 로그인하지 않습니다. 로컬 확인은 T03의 합성 서버와, 지금 Alpha QA가 쓰는 합성 세션 방식(요청 가로채기)으로 합니다.
- 화면 글은 `spec.md`의 말을 그대로 씁니다. 새 말을 지어내지 않습니다.

## 순서와 같이 갈 수 있는 것

```
가 (같이)   T01 모델·계산        T02 SQL 파일
나 (같이)   T03 서버 주소        T04 기기 저장소        T05 줄 하나와 300줄 재기 → T06 줄 쓰기 동작
다 (차례)   T07 오늘 화면 → T08 주소·켜고 끄기
라 (같이)   T09 시험 계정 채우기·서버 확인 스크립트      T10 옮기기 계산(따로 가는 줄)
마          T11 마무리
```

- **가**의 둘은 서로 기다리지 않습니다. T02는 이 문서의 부록만 보고 씁니다.
- **나**의 셋은 T01이 끝난 뒤 같이 갑니다. 서로의 파일을 고치지 않고, 만나는 곳은 T01이 정한 타입(`model/store-port.ts`, `model/wire.ts`)뿐입니다. T05와 T06은 같은 파일 묶음이라 한 세션이 차례로 합니다.
- **다**는 T04와 T06이 끝난 뒤입니다.
- **라**는 T01·T03이 끝나면 언제든 됩니다. T10은 1단계의 끝난 기준과 무관하고 1단계를 막지 않습니다.
- 한 파일 묶음은 한 작업만 씁니다. 다른 작업의 파일을 고쳐야 하면 고치지 말고 그 작업 맡은 세션에 넘깁니다.

## 파일과 맡는 작업

| 자리 | 맡는 작업 |
| --- | --- |
| `lib/flow/task-unit/model/**`, `lib/flow/task-unit/compute/**` | T01 |
| `supabase/migrations/20261119090000_flowme_tu_core_v1.sql`, `supabase/rollback/20261119090000_flowme_tu_core_v1.sql`, `scripts/alpha/tu-core-sql-static.test.ts` | T02 |
| `lib/flow/task-unit/server/**`, `app/api/alpha/tasks/route.ts` | T03 |
| `lib/flow/task-unit/store/**` | T04 |
| `components/flow/task-unit/line/**` | T05, T06 |
| `components/flow/task-unit/today/**`, `components/flow/task-unit/TuApp.tsx` | T07 |
| `app/alpha/tu/page.tsx` | T08 |
| `scripts/alpha/tu-enable-account.sql`, `scripts/alpha/tu-disable-account.sql` | T09 |
| `lib/flow/task-unit/migration/**` | T10 |
| `package.json`의 `scripts`에 `test:task-unit` 한 줄, `docs/specs/2026-11-18-writing-task-unit/**` | T11 |

---

## T01 모델과 계산 (순수 함수)

**파일:** `lib/flow/task-unit/model/{types,groups,ops,wire,sort-key,ids,conflict,apply-cases,store-port}.ts`, `lib/flow/task-unit/compute/{dates,today-window}.ts`, 각 `*.test.ts`

- [ ] `types.ts`: 부록 A의 표와 같은 이름의 줄 타입(`TuTask`, `TuFolder`, `TuDayRecord`, `TuConflict`, `TuAccountState`). 칸 이름은 DB와 같은 snake_case 그대로(바꿔 적는 층을 두지 않음).
- [ ] `groups.ts`: 칸 묶음과 칸의 대응, 묻는 묶음(`title`, `memo`, `when`)과 나중 쪽 묶음(`done`, `due`, `folder`, `order`, `notify`, `parent`). 부록 C의 표와 같아야 함.
- [ ] `ops.ts`, `wire.ts`: 부록 C의 작업·요청·답 타입과, 모양을 확인하는 함수(`isTuBatch`, `isTuApplyResult`, `isTuPullResult`, `isTuOpenResult`). 모르는 칸이 있으면 거짓.
- [ ] `ids.ts`: `newTaskId()`, `newFolderId()`, `newOpId()`, `newCmdId()`, `newBatchId()`, `newDeviceId()`. `crypto.randomUUID`가 없으면 `crypto.getRandomValues`로 같은 모양. `Math.random` 금지.
- [ ] `sort-key.ts`: `keyBetween(before|null, after|null, deviceSuffix)`. 결과는 `before < 결과 < after`(글자 코드 순서), 끝에 기기 글자 둘. 두 이웃이 같으면 `null`(부르는 쪽이 뒤 이웃을 다시 매김). 200자를 넘으면 `null`. `rekey(n)`: n개를 고르게 다시 매김. 정렬은 늘 `(sort_key, id)`.
- [ ] `conflict.ts`: 서버 규칙의 TS판 `decide(row, op, deviceId, nowMs, openConflict)` → `applied | noop | conflict | kept-other | revived | rejected(reason)`와 바뀐 줄. 부록 B-3의 순서를 그대로 따름.
- [ ] `apply-cases.ts`: "처음 상태 → 작업들 → 기대 결과" 표. T03의 합성 서버 시험과 T09의 실제 서버 확인이 **같은 표**를 읽음(`RISKS.md` 12번). 적어도 `qa.md` U-06~U-20의 경우를 담음.
- [ ] `store-port.ts`: 화면이 저장소를 쓰는 인터페이스(`TuStore`). 줄 읽기·구독, 명령 만들기(`putTask`, `setTitle`, `setMemo`, `setDone`, `setFolder`, `moveTask`, `deleteTasks`, `restoreTasks`, `putFolder`, `resolveConflict`, `undo`), 저장 표시 읽기, "치는 줄" 알리기(`beginEdit`, `noteInput`, `endEdit`). T04가 만들고 T05~T07이 씀.
- [ ] `compute/dates.ts`: `YYYY-MM-DD` 글자만 다루는 날짜 계산(더하기, 요일, 주의 첫날 = 월요일, 달의 말일, 기간의 끝). `Date`의 시간대 변환을 거치지 않음(정오 기준). `localToday()`는 `lib/flow/integrated-poc/execution.ts`의 `programLocalDate`를 불러 씀.
- [ ] `compute/today-window.ts`: 오늘 탭이 그릴 날짜 범위와, 날짜 → (폴더 없는 일, 폴더별 묶음) 목록 만들기. 하위 할 일은 위 할 일 아래. 지운 줄과 위 할 일이 지워진 줄은 뺌.

**끝난 기준**
- `tsx --test lib/flow/task-unit/model/*.test.ts lib/flow/task-unit/compute/*.test.ts` 통과(`qa.md` U-01~U-05, U-21~U-23).
- 이 폴더의 파일이 `react`, `next`, `window`, `indexedDB`를 불러오지 않음(서버와 브라우저가 같이 씀).

## T02 SQL 파일 (쓰기만, 실행 금지)

**파일:** `supabase/migrations/20261119090000_flowme_tu_core_v1.sql`, `supabase/rollback/20261119090000_flowme_tu_core_v1.sql`, `scripts/alpha/tu-core-sql-static.test.ts`

- [ ] 올리는 파일: 부록 A의 표 정의를 **글자 그대로** 넣고, 부록 B의 함수를 만듦. 함수의 머리(이름, 인자, 돌려주는 타입, `security definer`, `set search_path = ''`)와 권한 줄은 부록 B 그대로. 몸은 부록 B의 계약대로 씀. 파일 첫 줄은 `-- 승인 범위: 1단계 (2026-11-18). NOT APPLIED. 적용은 총괄만.`
- [ ] 내리는 파일: 부록 D 그대로.
- [ ] 함수 몸에서 부를 수 있는 것은 `flowme_private.tu_*`, `flowme_private.live_session_v1()`, `flowme_private.alpha_command_signing_keys_v1`(**select만**), `auth.uid()`, `extensions.hmac`, `pg_catalog`의 것뿐. 다른 기존 표·함수는 이름도 나오면 안 됨.
- [ ] 지금 코드의 방식을 따름: 모든 이름을 스키마까지 적음, 예외 처리에서 `unavailable`을 돌려줌(`alpha_execute_v1`과 같음), 잠금을 기다린 뒤 `live_session_v1()`을 한 번 더 확인.
- [ ] PL/pgSQL에서 주의: 안쪽 블록이 되돌아가도 **변수는 되돌아가지 않음.** 명령을 시작할 때의 차례 번호를 따로 들고 있다가 실패하면 그 값으로 되돌림(부록 B-2의 7번).
- [ ] `tu-core-sql-static.test.ts`: 올리는 파일의 글을 읽어 확인(DB 없이 돎). `qa.md` S-01~S-08.

**끝난 기준**
- 정적 시험 통과.
- 읽기 검토(gpt-6.2-sol 또는 Fable)가 부록 B의 계약과 한 줄씩 대조해 어긋남 0. 이 검토 전에는 총괄이 적용하지 않음.
- 파일에 `alter`, `drop`, `truncate`, `insert into`, `update`, `delete from`이 `tu_` 표 말고 다른 이름에 쓰인 곳이 0(함수 몸 안 포함. `alpha_command_signing_keys_v1`은 `select`만).

## T03 서버 주소

**파일:** `lib/flow/task-unit/server/{tasks-handler,validate-batch,proof,memory-backend}.ts`, 각 `*.test.ts`, `app/api/alpha/tasks/route.ts`

- [ ] `route.ts`: `POST`만. `process.env.FLOWME_ALPHA_TU !== 'enabled'`면 404(글 없음, `no-store`). 지금 `app/api/alpha/account/route.ts`와 같은 짜임(`runtime = 'nodejs'`, `force-dynamic`).
- [ ] `tasks-handler.ts`: `createTuTasksHandler(env, fetcher)`. 뼈대는 `lib/flow/integrated-poc/alpha-server/command-handler.ts`를 따름(고치지 않고 같은 방식으로 새로 씀): 요청 크기를 흐름으로 세어 1MB에서 끊기, `content-type` 확인, `alphaRequestOrigin`, `Authorization: Bearer` 모양 확인, `/auth/v1/user`로 사용자 확인(익명 거절), 15초 제한, 답에 `Cache-Control: no-store`.
- [ ] 받는 요청 넷(부록 C): `apply`, `lookup`, `open`, `pull`. `open`·`pull`·`lookup`은 사용자의 토큰으로 RPC를 그대로 부르고 답의 모양만 확인. `apply`는 `validate-batch`를 통과한 묶음을 `canonicalJson`으로 글로 만들고 서명해 `flowme_tu_apply_v1`을 부름.
- [ ] `proof.ts`: `signTuBatch(owner, batchText, keyHex)` = `HMAC-SHA256(key, owner + '\n' + 'flowme-tu-batch/1' + '\n' + batchText)`의 hex. 키는 지금과 같은 환경 값(`FLOWME_ALPHA_M3_SIGNING_KEY`)을 읽기만. 서명과 키를 답이나 기록에 싣지 않음.
- [ ] `validate-batch.ts`: 부록 C의 모양, 한도(명령 200, 작업 500), 닫힌 목록, 글자 길이, 날짜 모양(`YYYY-MM-DD`이고 실제 있는 날), 제목에 줄바꿈·NUL 없음. 틀리면 `invalid`(400). DB 함수가 같은 것을 다시 검사하므로 여기는 빠른 거절용.
- [ ] `memory-backend.ts`: 부록 B의 규칙을 TS로 옮긴 합성 서버(T01의 `conflict.ts`를 씀). 시험과 로컬 화면 확인에만 씀. `FLOWME_ALPHA_STAGE === 'development'`이고 `FLOWME_ALPHA_TU_BACKEND === 'memory'`이고 요청 주소가 `127.0.0.1`/`localhost`일 때만 켜짐. 그 밖에서는 이 파일을 타지 않음.

**끝난 기준**
- `qa.md` U-06~U-20, V-01~V-08 통과(가짜 `fetcher`와 합성 서버로).
- 환경 값이 꺼져 있으면 `POST /api/alpha/tasks`가 404.
- 서명 시험: 같은 글을 지금의 `signAlphaCommand`로 서명한 값과 `signTuBatch` 값이 다름.

## T04 기기 저장소와 보내기

**파일:** `lib/flow/task-unit/store/{memory-store,idb,line-journal,outbox,sender,status,undo,tabs,create-store}.ts`, 각 `*.test.ts`

부록 E의 모양을 따릅니다. `plan.md` 4-1~4-4와 그 아래 "검토 반영 11/18"이 요구사항입니다.

- [ ] `idb.ts`: DB `flowme-tu-<owner>` 열기와 거래 도우미. **한 거래 규칙 셋**을 함수로 묶어 다른 길을 두지 않음: (1) 줄 바꾸기 + `outbox` 넣기, (2) 서버 답 반영 + `outbox` 빼기(거절된 것은 `held`로) + 커서, (3) 받은 줄 반영 + 커서. IndexedDB를 못 여는 브라우저에서는 메모리로만 돌고 저장 표시가 "저장 못 함".
- [ ] `line-journal.ts`: localStorage `flowme:tu:lines:<owner>`. 줄 번호 → `{text, caret, base, at, place}`. `noteInput`은 **입력 이벤트 안에서 바로** 씀(조합 중 글자 포함). 빼는 것은 그 글이 든 IndexedDB 거래의 `oncomplete` 뒤에만. 쓰기가 실패하면 저장 표시가 "저장 못 함".
- [ ] `memory-store.ts`: 줄 표와 색인(날짜 → 할 일, 폴더 → 할 일, 위 할 일 → 하위 할 일). 줄마다 구독(자기 줄이 바뀔 때만 알림). 커서가 있는 줄과 그 위 할 일에 대한 밖의 변경은 "기다리는 변경"에 두고 `endEdit` 때 반영.
- [ ] `outbox.ts`: 명령 넣기, 합치기(아직 묶음에 안 실렸고 그 줄의 맨 마지막 작업이 같은 묶음의 `task.set`일 때만), 묶음 만들기(명령 200·작업 500까지), `held`.
- [ ] `sender.ts`: 0.4초 뒤(조합 중이면 끝난 뒤) 한 번에 한 묶음. 답을 못 받으면 1.5초, 3초 뒤 `lookup` → 모르면 같은 묶음 다시, 그 뒤 두 배씩 60초까지. 답의 `changed`가 있으면 반영하고 커서를 답의 `seq`로, 없으면(`pullNeeded`) `pull`. `pull`은 20초마다·창이 다시 보일 때·연결이 돌아올 때, 10분 쉬면 멈춤. `epoch`가 다르거나 `purgeFloor > 커서`면 보내지 못한 것을 `held`로 옮기고 줄과 커서를 비운 뒤 0부터 다시 받음. `not-enabled`·`epoch-mismatch`·`invalid`에는 되풀이하지 않고 멈춤.
- [ ] 열 때의 순서: `rows`로 메모리를 채움 → `line-journal`에 남은 줄을 **시각 비교 없이** 모두 작업으로 되살림(글이 `rows`와 같으면 그냥 뺌) → 보내기 → `pull`.
- [ ] `status.ts`: 저장 표시를 한 함수로. 위에서부터: `held`가 있거나 기기 저장소에 못 씀 → 저장 못 함 / 열린 충돌 → 다른 기기에서 고침 / `outbox`가 있고 연결 없음 → 연결 끊김(숫자 = 고친 할 일 수) / `outbox`가 있거나 `line-journal`에 줄이 남음 → 저장 중 / 그 밖 → 저장됨.
- [ ] `undo.ts`: 명령마다 되돌리는 명령을 함께 기록(최근 100개, `meta`에 저장). 제목 치기는 줄에 머문 동안이 한 명령. 옮기기의 되돌리기는 `undoOf`. 다른 기기에서 온 변경은 기록하지 않음.
- [ ] `tabs.ts`: Web Locks `flowme-tu-sync-<owner>`를 쥔 탭만 보내고 받음. IndexedDB를 바꾼 탭은 `BroadcastChannel('flowme-tu-<owner>')`로 줄 번호를 알리고, 들은 탭은 그 줄을 다시 읽음. 둘 중 하나라도 없는 브라우저의 둘째 탭은 읽기 전용.
- [ ] 충돌: `conflict` 답을 받은 칸은 서버 값으로 덮지 않고 **자기 값을 그대로 보임**(그 칸에 "내 값" 표시를 `rows`의 `local`에 둠). 열린 충돌 목록은 답과 `pull`에 통째로 오므로 그대로 바꿔 넣음. 목록에서 그 충돌이 사라지면(어느 기기에서든 골랐음) 그 칸을 서버 줄의 값으로 맞추고 "내 값" 표시를 지움. 충돌이 열린 동안 이 기기가 그 칸을 더 고쳐도 서버가 충돌 쪽으로 받으므로(부록 B-3 `task.set` 5번) 기기에서 따로 막지 않음.
- [ ] (총괄이 `REVIEW.md` 열린 것 3번을 "부름"으로 정했을 때만) 열 때 `navigator.storage.persist()`를 한 번 부름. 결과는 기록만.

**끝난 기준**
- `qa.md` U-24~U-38 통과(IndexedDB는 시험용 가짜 구현을 이 폴더 안에 두고 씀, 패키지 추가 없음).
- 시험이 "거래 중간에 닫힘"을 흉내 냄: 세 가지 한 거래 각각에서 반만 쓰인 상태가 생기지 않음.

## T05 줄 하나와 300줄 재기 (화면 작업의 첫 일)

**파일:** `components/flow/task-unit/line/{TuLine.tsx,TuLine.module.css,TuLineList.tsx,auto-height.ts,bench.tsx}`

`RISKS.md` 5번: 실제 줄이 300개일 때 느리면 방식 B를 다시 봐야 하므로 가장 먼저 잽니다.

- [ ] `TuLine`: 끝냄 동그라미 + 제목 `textarea`(`defaultValue`, ref, React가 값을 쥐지 않음) + 작은 표시 자리 + "…". `React.memo`, 키는 할 일 번호. 저장소 구독은 자기 줄만.
- [ ] 커서가 없는 줄은 저장소 값이 바뀌면 `textarea.value`를 직접 맞춤. 커서가 있는 줄은 건드리지 않음.
- [ ] 높이: `field-sizing: content`를 쓸 수 있으면 CSS로, 없으면 `auto-height.ts`(읽기를 모아서 한 번, 쓰기를 모아서 한 번).
- [ ] `bench.tsx`: 합성 줄 n개(300, 600, 1,000)를 메모리 저장소로 그리고, 가운데 줄에서 글자를 넣을 때 "입력 이벤트 → 다음 화면 그리기"까지를 재서 중간값·최댓값을 화면에 보임. 위쪽에 날짜 칸을 끼워 넣는 버튼도 둠. T08이 `?bench=300`으로 엶(환경 값이 켜졌을 때만).

**끝난 기준**
- PC 크롬에서 CPU를 4배 느리게 한 채 300줄: 중간값 30ms, 최댓값 100ms 아래. 재는 값은 `qa.md` D-02 표에 적음.
- 치는 동안 그 줄의 `textarea` 요소가 같은 것인지 자동 확인 통과(`qa.md` E-01).
- 넘으면 멈추고 총괄에 알림(방식을 다시 봐야 함). 혼자 가상 목록으로 바꾸지 않음.

## T06 줄 쓰기 동작

**파일:** `components/flow/task-unit/line/{use-line-keys.ts,split-merge.ts,PropertyBar.tsx,PropertyBar.module.css,DateSheet.tsx,FolderSheet.tsx,MemoBox.tsx}`, 각 `*.test.ts(x)`

- [ ] 키: `keydown`에서 `isComposing`이거나 `keyCode === 229`면 아무것도 하지 않음. 조합이 끝난 뒤의 엔터 — 줄 끝: 같은 묶음에 새 줄(같은 날짜·폴더·위 할 일, 바로 다음 순서 키), 가운데: 나누기(앞이 원래 번호, 한 명령 = `task.set(title)` + `task.put`), 빈 줄: 쓰기 끝(빈 줄은 저장하지 않음).
- [ ] 줄바꿈 안전망: `beforeinput`의 `insertLineBreak`나 값 속의 `\n`을 보면 나눔. **조합 중이면 표시만 하고 `compositionend` 뒤에** 나눔. 여러 줄 붙여 넣기는 줄마다 할 일(한 명령, 500줄씩). NUL과 제어 글자는 넣기 전에 뺌.
- [ ] 지우기: 빈 줄 → 줄을 없애고 윗줄 끝으로. 맨 앞 → 합치기(한 명령 = 윗줄 `task.set(title)` + 아랫줄 `task.delete`). 아랫줄에 하위 할 일·메모·날짜별 기록이 있으면 합치지 않고 커서만 윗줄 끝으로.
- [ ] 새 줄 포커스: 엔터 처리 안에서 `flushSync`로 그리고 같은 함수 안에서 `focus()`.
- [ ] `PropertyBar`: 1단계는 "폴더"와 "하는 날" 둘. `pointerdown`·`mousedown`·`touchstart`에서 기본 동작을 막아 포커스를 빼앗지 않음. 눌러도 textarea 값에 손대지 않음. 제목이 빈 새 줄에서는 속성을 줄의 임시 값으로 들고 있다가 제목이 생길 때 함께 저장. 한 번 쓰고 닫은 뒤 줄을 다시 누르면 다시 뜸.
- [ ] `DateSheet`: 날과 "날짜 없음"만. `FolderSheet`: 목록에서 고르거나 새 이름. 새 이름은 기기의 폴더 목록과 맞춰 보고(공백 줄이기, 소문자, NFC) 같으면 있는 폴더를 씀.
- [ ] **쓰는 줄의 자리 고정**: 커서가 있는 줄의 날짜·폴더를 바꾸면 저장소에는 바로 반영하고, 화면에서는 그 줄을 원래 자리에 둔 채 줄 옆 표시만 바꿈. 줄을 떠날 때 새 자리로 옮겨 그림. (표시의 모양은 `REVIEW.md` 열린 것 2번. 정해지기 전에는 지금 작은 표시와 같은 모양으로 날짜 글자만.)
- [ ] `MemoBox`: 할 일 아래 따로 `textarea` 하나. 빈 메모에서 지우기 키 → 메모 없앰.

**끝난 기준**
- `qa.md` E-02~E-12 통과(자동). D-01(조합 중 엔터)과 D-03(버튼 줄과 키보드)은 실제 기기에서 봄.

## T07 오늘 화면

**파일:** `components/flow/task-unit/today/{TuToday.tsx,TuToday.module.css,DayBlock.tsx,LineMenu.tsx,MoveSheet.tsx,Toast.tsx,SaveBadge.tsx,ConflictPick.tsx,scroll-anchor.ts}`, `components/flow/task-unit/TuApp.tsx`

휴대폰 배치만(700px 미만). 태블릿·PC 배치는 2단계.

- [ ] 날짜가 이어지는 목록: 열면 오늘 자리. 처음에는 오늘 앞 2주·뒤 4주를 그리고, 위아래 끝에 닿으면 2주씩 넓힘. 위에 끼워 넣을 때는 넣기 전후의 스크롤 높이 차이만큼 바로잡음(`scroll-anchor.ts`). 줄을 치는 중에도 같음.
- [ ] 하루 안의 순서: 폴더 없는 일 → 폴더별 묶음. 날짜마다 맨 아래에 빈 줄 자리. 새 계정은 안내 없이 오늘의 빈 줄에 커서를 둘 수 있음(A-08).
- [ ] 끝냄 동그라미(`task.set` done: 누르면 `done`·100·기기의 오늘, 다시 누르면 `open`·0·비움), 하위 할 일("…" → 하위 할 일 추가, 화면은 한 단계), 메모("…" → 메모 추가).
- [ ] "…" 메뉴: 1단계는 옮기기, 하위 할 일 추가, 메모 추가, 지우기. `MoveSheet`는 날짜 고르기(첫 칸 내일)와 "날짜 없음". 옮긴 뒤 "11월 24일로 옮겼습니다"와 되돌리기 토스트. 지운 뒤 "지웠습니다"와 되돌리기 토스트.
- [ ] 맨 위 줄 오른쪽: ↶와 `SaveBadge`(저장 표시 다섯 가지, 누르면 무엇이 안전하고 무엇을 하면 되는지 작은 창). 거절된 줄에는 주황 점과 "저장 못 함", 창에서 "다시 시도"와 "글로 복사".
- [ ] `ConflictPick`(가장 작은 고르기): "두 기기에서 고침"이 붙은 줄을 누르면 두 값을 나란히 보이고 "이 기기 것 / 다른 기기 것". "둘 다 남기기"는 2단계. (`REVIEW.md` 열린 것 1번이 "넣지 않음"으로 정해지면 이 항목은 빼고 표시만 둠.)
- [ ] 날짜 없는 할 일은 1단계에 볼 자리가 없습니다(맨 위 버튼 줄은 2단계). 옮기기에서 "날짜 없음"을 고른 일이 사라져 보이지 않게, 맨 위 줄에 "그 밖" 버튼 하나만 먼저 두고 누르면 날짜 없는 일 목록이 펼쳐지게 함(`spec.md` A-05의 "그 밖"에서 날짜 없는 일 부분만). **총괄 확인이 필요**(`REVIEW.md` 열린 것 9번). "넣지 않음"으로 정해지면 1단계의 날짜 고르기에서 "날짜 없음"을 뺌.
- [ ] 자정에 맞춘 타이머와 창이 다시 보일 때 "오늘"을 다시 계산.
- [ ] `TuApp.tsx`: 로그인 세션 읽기(`lib/flow/integrated-poc/alpha-auth/browser-client.ts`를 불러 씀, 고치지 않음) → `open` → 상태가 `moved`가 아니면 "이 계정은 새 화면을 쓰지 않습니다"와 `/alpha` 링크 → 저장소 만들기(T04) → `TuToday`. 로그인이 없으면 `/alpha`로 가는 링크만.

**끝난 기준**
- `qa.md` E-13~E-20 통과.
- 390px 너비에서 가로로 넘치지 않음.

## T08 주소와 켜고 끄기

**파일:** `app/alpha/tu/page.tsx`

- [ ] `process.env.FLOWME_ALPHA_TU !== 'enabled'`면 `notFound()`. 켜져 있으면 `TuApp`을 그림. `robots: noindex`. `?bench=<n>`은 T05의 재기 화면(같은 환경 값 아래).
- [ ] 이 페이지와 그 아래 컴포넌트는 `components/flow/integrated-poc/**`의 화면 컴포넌트를 불러오지 않음(꾸러미가 섞이지 않게). `lib/flow/integrated-poc`에서 불러 쓰는 것은 `alpha-auth/{browser-client,config}`, `execution`의 `programLocalDate`, `alpha-persistence/json`의 `canonicalJson`, `alpha-server/request-origin`뿐.
- [ ] `/alpha`에서 새 화면으로 가는 링크를 만들지 않음. 주소를 아는 사람만 엶.

**끝난 기준**
- 환경 값이 없을 때: `/alpha/tu`와 `/api/alpha/tasks`가 404이고, `/alpha`의 HTML과 불러오는 꾸러미 목록이 이 작업 전과 같음(`qa.md` G-01~G-03).
- `git diff --stat`에 "지킬 것"의 금지 경로가 0.

## T09 지정 계정 켜기와 끄기 (11/18 덧붙임)

**파일:** `scripts/alpha/tu-enable-account.sql`, `scripts/alpha/tu-disable-account.sql`

- 켜기 파일은 총괄이 지정한 계정의 새 `tu_accounts_v1` 한 행만 만듭니다. 기존 등록을 덮지 않으며 등록 세대를 돌려줍니다.
- 끄기 파일은 지정 계정·등록 세대·삭제 확인이 맞을 때 그 계정의 TU 행만 지웁니다. 새 화면에서 직접 쓴 자료도 지워지므로 남길 글은 실행 전에 보관합니다.
- 새 계정 생성과 운영 합성 시드는 하지 않습니다. 총괄만 계정을 지정하고 두 파일을 실행합니다. 개발 중에는 파일 작성·정적 검토와 T03 로컬 합성 서버 시험만 합니다.

## T10 옮기기 계산 (따로 가는 줄, 1단계를 막지 않음)

**파일:** `lib/flow/task-unit/migration/**`

- [ ] `planMigration(account, answers, rulesVersion)`과 합성 자료 시험(`MIGRATION-TECH.md` 5절, 9절의 1~3번). DB·화면 없음. 1단계 표가 옮겨 올 것을 담을 수 있는지 일찍 보려는 것.
- [ ] 보고에 넣을 것: 부록 A의 칸으로 못 담은 것이 있었는지, 번호 길이 160자를 넘는 경우를 어떻게 다뤘는지.

**끝난 기준:** 합성 자료에서 점검 9가지 통과. 못 담는 것이 나오면 4단계 전에 총괄에 알림.

## T11 마무리

- [ ] `package.json`의 `scripts`에 `test:task-unit`(이 작업의 `*.test.ts(x)` 전부) 한 줄.
- [ ] `npm run test:task-unit`, `npm test`, `npm run build` 통과. 원래 실패하던 것이 있으면 작업 전후가 같은지 확인하고 이름을 적음.
- [ ] `docs/specs/2026-11-18-writing-task-unit/`에 `spec.md`·`plan.md`·`tasks.md`·`qa.md`를 옮겨 적고 `npm run docs:check`.
- [ ] 보고: 바꾼 파일 목록, 돌린 확인, 못 본 것(실제 휴대폰, 운영 DB는 총괄·QA·사용자 몫).

---

## 총괄이 하는 일: 적용 전 준비, 적용, 내리기

코드 모델과 QA 모델은 이 절을 실행하지 않습니다.

### 가. 적용 전

- [ ] T02의 정적 시험 통과와 읽기 검토 결과(어긋남 0)를 받음.
- [ ] 올리는 파일을 직접 훑어 `tu_` 말고 다른 이름을 바꾸는 문장이 없는지 봄.
- [ ] **백업.** 지금 쓰는 전체 백업 절차로 한 벌 만들고 자리와 시각을 운영 기록에 적음. 사용자 계정의 "백업 내려받기"도 한 벌.
- [ ] **기존 것의 지문(앞).** 아래 문을 읽기 전용으로 돌려 값과 개수를 적음. 11/18 19시 40분쯤 이 문으로 본 값은 `8251b2c81da24a0b24b1b2b92032e191`, 216개였음(적용 직전에 다시 봄. 그사이 다른 변경이 있었으면 달라짐).

```sql
begin read only;
select md5(string_agg(line, E'\n' order by line)) as fingerprint, count(*) as objects from (
  select 'fn ' || p.oid::regprocedure::text || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '-') as line
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public','flowme_private') and p.prokind = 'f' and p.proname !~ '^(tu_|flowme_tu_)'
  union all
  select 'tbl ' || n.nspname || '.' || c.relname || ' ' || c.relrowsecurity || c.relforcerowsecurity || ' ' || coalesce(c.relacl::text, '-') || ' ' ||
         (select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull, ',' order by a.attnum)
            from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind = 'r' and n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'con ' || n.nspname || '.' || c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid)
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'idx ' || n.nspname || '.' || c.relname || ' ' || pg_get_indexdef(i.indexrelid)
    from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public','flowme_private') and c.relname !~ '^tu_'
  union all
  select 'trg ' || n.nspname || '.' || c.relname || ' ' || pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not t.tgisinternal and n.nspname in ('public','flowme_private','auth')
  union all
  select 'ritrg ' || x.tbl || ' ' || x.n::text from (
    select n.nspname || '.' || c.relname as tbl, count(*) as n
      from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where t.tgisinternal and n.nspname in ('public','flowme_private','auth') and c.relname !~ '^tu_' group by 1) x
  union all
  select 'pol ' || schemaname || '.' || tablename || ' ' || policyname || ' ' || cmd || ' ' || coalesce(qual, '-') || ' ' || coalesce(with_check, '-')
    from pg_policies where schemaname in ('public','flowme_private')
  union all
  select 'nsp ' || nspname || ' ' || coalesce(nspacl::text, '-') from pg_namespace where nspname in ('public','flowme_private')
) s;
rollback;
```

  이 지문에 드는 것: 기존 함수의 글과 권한, 기존 표의 칸·RLS·권한, 제약, 색인, 트리거, `auth` 표에 붙은 안쪽 트리거의 수(새 외래 키가 기존 표에 걸리면 달라짐), 정책, 스키마 권한.
- [ ] **기존 표의 줄 수(앞).** 줄 수만 셉니다(내용은 읽지 않음). `public.flowme_alpha_accounts`와 `flowme_private`의 `alpha_*` 표 12개 각각의 `count(*)`.
- [ ] 지정 계정: 새로 가입하지 않고 총괄이 사용자 본인 Alpha 계정 하나를 지정합니다. 개발은 실계정 자료를 열거나 채우지 않습니다.

### 나. 적용

- [ ] 올리는 파일을 **파일 그대로, 한 번에** 넣음. 파일이 `begin; … commit;`으로 싸여 있어 중간에 틀리면 아무것도 안 생김. 넣는 도구가 파일 안의 `begin`/`commit`을 그대로 받아 주는지 모르면, 먼저 `begin; select 1; commit;`으로 확인.
- [ ] 적용한 시각, 파일의 SHA-256, 넣은 방법을 운영 기록에 적음.

### 다. 적용 뒤 확인 (기존 것에 닿지 않았다는 것)

- [ ] 지문(뒤) = 지문(앞), 개수도 같음.
- [ ] 기존 표의 줄 수(뒤) = 줄 수(앞). 그사이 운영에서 실제로 쓴 것 때문에 다르면 어느 표가 왜 다른지 적음(새 함수는 그 표들에 쓰지 않으므로 운영 사용 말고는 이유가 없어야 함).
- [ ] 새 것 목록이 부록과 같음: 표 6개(`tu_accounts_v1`, `tu_folders_v1`, `tu_tasks_v1`, `tu_day_records_v1`, `tu_ops_v1`, `tu_conflicts_v1`), `flowme_private.tu_*` 함수, `public.flowme_tu_*` 함수 4개. 그 밖의 새 것 0.
- [ ] 권한: 새 표 6개에 `postgres` 말고 권한 가진 역할 0, RLS 켬 + 강제, 정책 0. 새 함수의 실행 권한은 `postgres`와 `authenticated`뿐이고 안쪽 함수는 `postgres`뿐. `anon`, `public`, `service_role` 0.
- [ ] 보안 점검(Supabase의 advisor)에서 새 것에 대한 경고가 "RLS는 켰는데 정책이 없음"(뜻한 대로) 말고는 없음.
- [ ] 로그인 없이 `flowme_tu_open_v1`을 부르면 거절됨.
- [ ] 시험 계정으로(아직 줄을 넣기 전): `open` → `exists:false`, `apply` → `not-enabled`. 새 표 6개의 줄 수 모두 0.

### 라. 지정 계정 켜기

- [ ] 총괄이 지정한 계정 하나에 T09 켜기 파일을 실행하고 반환한 등록 세대를 보관합니다. 개발이 계정을 찾거나 지정하지 않습니다.
- [ ] `open`의 `exists:true, state:'moved', seq:0`과 반환한 등록 세대가 맞는지 총괄이 확인합니다.
- [ ] 1단계 화면이 든 버전을 올리고 환경 값 `FLOWME_ALPHA_TU=enabled`(배포는 총괄 판단). 운영 합성 시드는 사용하지 않습니다.

### 마. 내리기

언제: 적용 뒤 확인이 하나라도 틀릴 때, 1단계를 접을 때, 표 모양을 바꿔 다시 만들 때.

- [ ] 먼저 환경 값을 끄고(새 주소 404) 그 버전을 올림.
- [ ] 새 화면에 남길 자료가 있으면 글로 복사해 둡니다. 한 계정만 끄려면 T09 끄기 파일을 사용합니다.
- [ ] 내리는 파일(부록 D)을 그대로 넣음. `cascade`를 쓰지 않으므로 뜻밖에 기대는 것이 있으면 멈춤. 멈추면 억지로 지우지 말고 무엇이 기대는지 봄.
- [ ] 내린 뒤: `tu_`로 시작하는 표·함수 0, 지문 = 지문(앞).
- [ ] 전체 내림 파일은 새 표의 TU 자료를 모두 지웁니다. 기존 Alpha 표와 글에는 닿지 않습니다.

---

## 부록 A. 표 정의 (승인 범위: 1단계)

올리는 파일에 글자 그대로 넣습니다.

```sql
-- 승인 범위: 1단계 (2026-11-18). NOT APPLIED. 적용은 총괄만.
-- 새 표 6개와 함수만 만든다. 기존 표·함수·권한·정책을 바꾸지 않는다. auth.users에 외래 키를 걸지 않는다.
begin;

create table flowme_private.tu_accounts_v1 (
  owner_id uuid primary key,
  state text not null default 'legacy' check (state in ('legacy','moved','returned')),
  epoch int not null default 1 check (epoch >= 1),
  seq bigint not null default 0 check (seq >= 0),
  purge_floor bigint not null default 0 check (purge_floor >= 0),
  schema_version int not null default 1,
  migration_id text,
  moved_at timestamptz,
  return_until timestamptz,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table flowme_private.tu_folders_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null check (length(id) between 1 and 160 and id ~ '[^[:space:]]'),
  parent_id text,
  title text not null check (length(title) between 1 and 100 and title !~ '[\r\n]'),
  color text check (color is null or length(color) <= 32),
  icon text check (icon is null or length(icon) <= 32),
  end_date date,
  pinned boolean not null default false,
  sort_key text collate "C" not null check (length(sort_key) between 1 and 200),
  closed_on date,
  source jsonb,
  ext jsonb not null default '{}'::jsonb,
  groups jsonb not null default '{}'::jsonb,
  seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  delete_batch text,
  primary key (owner_id, id),
  check (parent_id is null or parent_id <> id),
  foreign key (owner_id, parent_id) references flowme_private.tu_folders_v1(owner_id, id)
    on delete set null (parent_id) deferrable initially immediate
);
create index tu_folders_v1_seq on flowme_private.tu_folders_v1 (owner_id, seq);

create table flowme_private.tu_tasks_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null check (length(id) between 1 and 160 and id ~ '[^[:space:]]'),
  parent_id text,
  folder_id text,
  title text not null check (length(title) <= 2000 and title !~ '[\r\n]'),
  memo text check (memo is null or length(memo) <= 20000),
  status text not null default 'open' check (status in ('open','done','skipped')),
  percent smallint not null default 0 check (percent between 0 and 100),
  done_on date,
  do_unit text not null default 'none' check (do_unit in ('day','week','month','year','none')),
  do_date date,
  do_time time,
  due_date date,
  wait_since date,
  sort_key text collate "C" not null check (length(sort_key) between 1 and 200),
  first_date date,
  postpone_count int not null default 0 check (postpone_count >= 0),
  moved_by_hand boolean not null default false,
  notify_off boolean not null default false,
  repeat_from jsonb,
  origin jsonb,
  own_values jsonb,
  ext jsonb not null default '{}'::jsonb,
  groups jsonb not null default '{}'::jsonb,
  seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  delete_batch text,
  primary key (owner_id, id),
  check (parent_id is null or parent_id <> id),
  check ((do_unit = 'none') = (do_date is null)),
  check (do_time is null or do_unit = 'day'),
  check (status <> 'done' or percent = 100),
  check (do_unit <> 'week' or extract(isodow from do_date) = 1),
  check (do_unit <> 'month' or extract(day from do_date) = 1),
  check (do_unit <> 'year' or (extract(month from do_date) = 1 and extract(day from do_date) = 1)),
  foreign key (owner_id, parent_id) references flowme_private.tu_tasks_v1(owner_id, id)
    on delete cascade deferrable initially immediate,
  foreign key (owner_id, folder_id) references flowme_private.tu_folders_v1(owner_id, id)
    on delete set null (folder_id) deferrable initially immediate
);
create index tu_tasks_v1_seq on flowme_private.tu_tasks_v1 (owner_id, seq);
create index tu_tasks_v1_parent on flowme_private.tu_tasks_v1 (owner_id, parent_id) where parent_id is not null;
create index tu_tasks_v1_folder on flowme_private.tu_tasks_v1 (owner_id, folder_id) where folder_id is not null;

create table flowme_private.tu_day_records_v1 (
  owner_id uuid not null,
  task_id text not null,
  day date not null,
  percent smallint check (percent is null or percent between 0 and 100),
  moved_to date,
  moved_unit text check (moved_unit is null or moved_unit in ('day','week','month','year','none')),
  late_days int check (late_days is null or late_days >= 0),
  memo text check (memo is null or length(memo) <= 20000),
  do_time time,
  done_subtask_ids jsonb,
  source text not null default 'user' check (source in ('user','migration')),
  ext jsonb not null default '{}'::jsonb,
  at_ms bigint,
  device_id text,
  seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (owner_id, task_id, day),
  foreign key (owner_id, task_id) references flowme_private.tu_tasks_v1(owner_id, id) on delete cascade
);
create index tu_day_records_v1_seq on flowme_private.tu_day_records_v1 (owner_id, seq);

create table flowme_private.tu_ops_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  op_id text not null check (length(op_id) between 1 and 160),
  cmd_id text not null check (length(cmd_id) between 1 and 160),
  batch_id text not null check (length(batch_id) between 1 and 160),
  epoch int not null,
  seq bigint not null,
  device_id text not null check (length(device_id) between 1 and 64),
  kind text not null,
  entity_id text,
  payload jsonb not null,
  result text not null check (result in ('applied','noop','conflict','kept-other','revived','rejected')),
  effect jsonb,
  client_at timestamptz,
  server_at timestamptz not null default now(),
  primary key (owner_id, op_id)
);
create index tu_ops_v1_seq on flowme_private.tu_ops_v1 (owner_id, seq);
create index tu_ops_v1_batch on flowme_private.tu_ops_v1 (owner_id, batch_id);

create table flowme_private.tu_conflicts_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null check (length(id) between 1 and 160),
  entity text not null check (entity in ('task','folder')),
  entity_id text not null,
  grp text not null,
  kept jsonb not null,
  other jsonb not null check (jsonb_typeof(other) = 'array'),
  ext jsonb not null default '{}'::jsonb,
  seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text check (resolution is null or resolution in ('kept','other','both')),
  resolved_by text,
  primary key (owner_id, id)
);
create unique index tu_conflicts_v1_open on flowme_private.tu_conflicts_v1 (owner_id, entity, entity_id, grp)
  where resolved_at is null;
create index tu_conflicts_v1_seq on flowme_private.tu_conflicts_v1 (owner_id, seq);

alter table flowme_private.tu_accounts_v1    enable row level security;
alter table flowme_private.tu_folders_v1     enable row level security;
alter table flowme_private.tu_tasks_v1       enable row level security;
alter table flowme_private.tu_day_records_v1 enable row level security;
alter table flowme_private.tu_ops_v1         enable row level security;
alter table flowme_private.tu_conflicts_v1   enable row level security;
alter table flowme_private.tu_accounts_v1    force row level security;
alter table flowme_private.tu_folders_v1     force row level security;
alter table flowme_private.tu_tasks_v1       force row level security;
alter table flowme_private.tu_day_records_v1 force row level security;
alter table flowme_private.tu_ops_v1         force row level security;
alter table flowme_private.tu_conflicts_v1   force row level security;
-- 정책은 만들지 않는다. 읽기와 쓰기는 아래 함수로만.
revoke all on table
  flowme_private.tu_accounts_v1, flowme_private.tu_folders_v1, flowme_private.tu_tasks_v1,
  flowme_private.tu_day_records_v1, flowme_private.tu_ops_v1, flowme_private.tu_conflicts_v1
  from public, anon, authenticated, service_role;

-- (부록 B의 함수가 여기에 이어진다)

notify pgrst, 'reload schema';
commit;
```

칸 묶음(`groups`)의 모양: `{"<묶음>": {"s": <차례 번호>, "t": <기기에서 고친 시각 ms>, "d": "<기기 번호>"}}`.

## 부록 B. 함수 (승인 범위: 1단계)

### B-1. 머리와 권한 (글자 그대로)

```sql
-- 안쪽 함수(권한을 주지 않음). 이름은 tu_*_internal_v1. 몇 개로 나눌지는 구현이 정하되
-- 모두 security invoker, set search_path = '', 그리고 만든 직후:
--   revoke all on function <이름>(<인자>) from public, anon, authenticated, service_role;

create function flowme_private.tu_open_v1()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_open$ /* B-2 가 */ $tu_open$;

create function flowme_private.tu_pull_v1(cursor_seq bigint, max_rows int)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_pull$ /* B-2 나 */ $tu_pull$;

create function flowme_private.tu_lookup_v1(batch_id text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_lookup$ /* B-2 다 */ $tu_lookup$;

create function flowme_private.tu_apply_v1(batch_text text, proof text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $tu_apply$ /* B-2 라, B-3 */ $tu_apply$;

revoke all on function flowme_private.tu_open_v1() from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_pull_v1(bigint, int) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_lookup_v1(text) from public, anon, authenticated, service_role;
revoke all on function flowme_private.tu_apply_v1(text, text) from public, anon, authenticated, service_role;
grant execute on function flowme_private.tu_open_v1() to authenticated;
grant execute on function flowme_private.tu_pull_v1(bigint, int) to authenticated;
grant execute on function flowme_private.tu_lookup_v1(text) to authenticated;
grant execute on function flowme_private.tu_apply_v1(text, text) to authenticated;

create function public.flowme_tu_open_v1()
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_open_v1(); $$;
create function public.flowme_tu_pull_v1(cursor_seq bigint, max_rows int)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_pull_v1(cursor_seq, max_rows); $$;
create function public.flowme_tu_lookup_v1(batch_id text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_lookup_v1(batch_id); $$;
create function public.flowme_tu_apply_v1(batch_text text, proof text)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select flowme_private.tu_apply_v1(batch_text, proof); $$;

revoke all on function public.flowme_tu_open_v1() from public, anon, authenticated, service_role;
revoke all on function public.flowme_tu_pull_v1(bigint, int) from public, anon, authenticated, service_role;
revoke all on function public.flowme_tu_lookup_v1(text) from public, anon, authenticated, service_role;
revoke all on function public.flowme_tu_apply_v1(text, text) from public, anon, authenticated, service_role;
grant execute on function public.flowme_tu_open_v1() to authenticated;
grant execute on function public.flowme_tu_pull_v1(bigint, int) to authenticated;
grant execute on function public.flowme_tu_lookup_v1(text) to authenticated;
grant execute on function public.flowme_tu_apply_v1(text, text) to authenticated;
```

### B-2. 함수마다 하는 일

모든 함수 공통: `actor := auth.uid()`. `actor`가 없거나 `flowme_private.live_session_v1()`이 거짓이면 `{"ok":false,"reason":"unauthenticated"}`. 모든 읽기·쓰기에 `owner_id = actor`. 소유자를 인자로 받지 않음. 맨 바깥 `exception when others`는 `{"ok":false,"reason":"unavailable"}`(그때까지의 변경은 모두 되돌아감). 줄을 JSON으로 실을 때는 `to_jsonb(줄) - 'owner_id'`.

**가. `tu_open_v1()`** — 읽기만(`insert` 없음).
- 내 `tu_accounts_v1` 줄이 없으면 `{"ok":true,"value":{"exists":false,"state":"legacy","epoch":0,"seq":0,"purgeFloor":0,"schemaVersion":1,"settings":{}}}`.
- 있으면 그 값으로 `exists:true`.

**나. `tu_pull_v1(cursor_seq, max_rows)`** — 읽기만.
1. `cursor_seq`가 없거나 음수, `max_rows`가 1~2000 밖이면 `invalid`.
2. 내 계정 줄을 읽음(잠그지 않음). 없으면 `{"ok":false,"reason":"not-enabled"}`. **이때 읽은 `seq`가 `hi`.** 이 읽기가 다른 표 읽기보다 먼저여야 함.
3. 세 표(`tu_tasks_v1`, `tu_folders_v1`, `tu_day_records_v1`)에서 `cursor_seq < seq <= hi`인 줄의 `seq`를 모아 오름차순으로 `max_rows`번째 값을 `next`로 잡음. 모자라면 `next := hi`.
4. 세 표에서 `cursor_seq < seq <= next`인 줄을 모두 실음(같은 차례 번호의 줄이 잘리지 않게 `<= next`). 지운 줄 포함.
5. 열린 충돌(`resolved_at is null`) 전부.
6. 답: `{"ok":true,"value":{"state","epoch","seq":hi,"next","done":(next = hi),"purgeFloor","rows":{"tasks":[…],"folders":[…],"dayRecords":[…]},"conflicts":[…]}}`.
7. 끝에 `live_session_v1()`을 한 번 더 확인.

**다. `tu_lookup_v1(batch_id)`**
- `batch_id` 길이 1~160 아니면 `invalid`. 내 `tu_ops_v1`에서 그 묶음의 작업을 `seq`, `op_id` 순서로 읽어 `{"ok":true,"value":{"results":[{"opId","result","reason"}]}}`. 하나도 없으면 `"value":null`.

**라. `tu_apply_v1(batch_text, proof)`**
1. 인증(공통).
2. `batch_text`가 없거나 `octet_length > 1000000`, `proof`가 `^[0-9a-f]{64}$`가 아니면 `invalid`.
3. `batch_text::jsonb`(실패하면 `invalid`). 모양 확인: `schema = 'flowme-tu-batch/1'`, `epoch` 정수, `deviceId` 1~64자, `batchId` 1~160자, `cursor` 0 이상 정수, `commands` 배열 1~200개, 작업 합계 1~500개, 명령마다 `cmdId`와 `ops` 1개 이상. 틀리면 `invalid`.
4. 서명: `select secret_key from flowme_private.alpha_command_signing_keys_v1 where id`(없으면 `unavailable`). 기대값 = `encode(extensions.hmac(convert_to(actor::text || E'\n' || 'flowme-tu-batch/1' || E'\n' || batch_text, 'UTF8'), 키, 'sha256'), 'hex')`. 다르면 `invalid`.
5. 내 계정 줄을 `for update`로 잠금. 없거나 `state <> 'moved'`면 `{"ok":false,"reason":"not-enabled"}`. 잠금 뒤 `live_session_v1()` 다시 확인. 요청의 `epoch`가 계정과 다르면 `{"ok":false,"reason":"epoch-mismatch"}`.
6. `seq := 계정의 seq`. `now_ms := floor(extract(epoch from clock_timestamp()) * 1000)`.
7. 명령마다 차례로:
   - `seq_at_start := seq`.
   - 안쪽 블록(`begin … exception … end`)을 열고 그 안에서 작업마다:
     - 내 `tu_ops_v1`에 같은 `op_id`가 있으면: `payload`가 같으면 그때의 결과를 답에 싣고 다음 작업으로(아무것도 바꾸지 않음), 다르면 `idempotency-conflict` 예외.
     - 없으면 `seq := seq + 1`, B-3대로 적용, `tu_ops_v1`에 한 줄(`seq`, `kind`, `entity_id`, `payload` = 작업 전체, `result`, `effect`, `client_at` = `at`).
   - 예외가 나면(안쪽 블록의 변경은 되돌아감): **`seq := seq_at_start`**, 이 명령의 모든 작업을 `rejected`와 이유로 답에 싣고, `tu_ops_v1`에 `result = 'rejected'`, `effect = {"reason": …}`, `seq = seq_at_start`로 적음(`on conflict do nothing`). 이유는 직접 낸 예외(`errcode = 'TU001'`, 글 = 이유)면 그 글, 그 밖이면 `internal`. 그리고 다음 명령으로.
8. `update tu_accounts_v1 set seq = seq, updated_at = now()`.
9. `changed`: 세 표에서 `요청의 cursor < seq`인 줄이 500개 이하면 실음(이 묶음이 바꾼 줄 포함). 넘으면 `changed = null`, `pullNeeded = true`.
10. 답: `{"ok":true,"value":{"epoch","seq","results":[{"opId","result","reason"?,"conflictId"?}],"changed":{"tasks","folders","dayRecords"}|null,"pullNeeded","conflicts":[열린 충돌 전부]}}`.

이유의 닫힌 목록: `shape`, `id`, `exists`, `missing`, `parent-missing`, `parent-cycle`, `folder-missing`, `date`, `today`, `undo-missing`, `conflict-missing`, `limit`, `idempotency-conflict`, `internal`.

### B-3. 작업마다 하는 일

공통 값: `at_ms := least(작업의 at, now_ms)`(앞선 시계를 낮춤). `mark := {"s": seq, "t": at_ms, "d": deviceId}`.

**"그사이 다른 기기가 바꿨나"** (묶음 g에 대해): `줄.groups->g`가 있고, 그 `s`가 작업의 `base`보다 크고, 그 `d`가 `deviceId`와 **다름**.

**되살리기**: 줄의 `deleted_at`이 있으면 `deleted_at`·`delete_batch`를 비우고 `seq`를 줄에 적음. 위 할 일이 지워져 있으면 위로 올라가며 같이 되살림. 결과가 `applied`일 자리에서 `revived`를 답함.

**`task.put`** `{opId, kind, id, at, row:{title, memo?, parent_id?, folder_id?, do_unit, do_date?, do_time?, due_date?, sort_key}}`
- `id`가 `^task-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`가 아니면 `id`. 이미 있으면 `exists`.
- `parent_id`가 있으면 내 할 일이어야 함(없으면 `parent-missing`). `folder_id`가 있으면 내 폴더여야 함(`folder-missing`).
- 넣음: `status = 'open'`, `percent = 0`, `first_date = do_date`, `groups`에는 값이 있는 묶음(`title`, `when`, `order`와, 값이 있으면 `memo`, `due`, `folder`, `parent`)마다 `mark`. 줄의 `seq`. 결과 `applied`.
- 계정의 할 일이 50,000개를 넘게 되면 `limit`.

**`task.set`** `{opId, kind, id, base, at, group, value}`. `group`은 `title`, `memo`, `done`, `due`, `folder`, `order`, `notify`, `parent` 가운데 하나(`when`은 `task.move`로만). `value`의 칸은 부록 C의 표.
1. 줄이 없으면 `missing`.
2. `parent`면: `parent_id`가 자기 자신이 아니고, 내 할 일이고(`parent-missing`), 그 위로 따라 올라가 자기에게 돌아오지 않아야 함(`parent-cycle`, 64단계까지만 따라가고 넘으면 `parent-cycle`). `folder`면 내 폴더여야 함.
3. 줄이 지워져 있으면 되살리기.
4. 값이 지금 값과 같으면 `noop`(줄을 안 바꿈. 되살렸으면 `revived`).
5. 이 (줄, 묶음)에 **열린 충돌이 있고** `deviceId`가 `줄.groups->g->>'d'`와 다르면: 충돌의 `other`에서 이 기기의 항목을 `{d, t: at_ms, v: value}`로 바꿔 넣고(없으면 더함) 충돌 줄의 `seq`·`updated_at`. 결과 `conflict`(+ `conflictId`). 줄은 그대로.
6. "그사이 다른 기기가 바꿨나"가 참이고 묶음이 `title`·`memo`면: 충돌을 새로 만듦(`id = 'conflict-' || gen_random_uuid()`, `kept` = 줄의 지금 값, `other` = `[{d, t, v}]`, `seq`). 결과 `conflict`. 줄은 그대로.
7. 참이고 그 밖의 묶음이면: `at_ms`가 `줄.groups->g->>'t'`보다 작으면 `kept-other`(줄 그대로). 같거나 크면 8로.
8. 적용: 칸을 바꾸고 `groups = groups || {g: mark}`, 줄의 `seq`·`updated_at`(`parent`는 `sort_key`도 함께 바꾸므로 `order`에도 `mark`). 이 (줄, 묶음)에 열린 충돌이 있으면 그 `kept`를 새 값으로 바꾸고 충돌 줄의 `seq`. 결과 `applied`(또는 `revived`).

**`task.move`** `{opId, kind, id, base, at, today, to:{do_unit, do_date, do_time}, sort_key, undoOf?}`
1. 줄이 없으면 `missing`. `today`가 날짜가 아니거나 `(now() at time zone 'utc')::date + 1`보다 뒤면 `today`. `to`가 표의 검사(단위와 첫날)에 안 맞으면 `date`.
2. 지워져 있으면 되살리기.
3. `undoOf`가 있으면: 내 `tu_ops_v1`에서 그 작업을 찾음. `kind = 'task.move'`, `entity_id = id`, `result in ('applied','revived')`, `effect->>'undone_by'`가 없어야 함(아니면 `undo-missing`). 그 `effect`의 `prev`(옮기기 전 `do_unit`, `do_date`, `do_time`, `sort_key`, `first_date`)로 되돌리고, `effect->'postponed'`가 참이면 `postpone_count := greatest(postpone_count - 1, 0)`, 그날 기록을 `effect->'record_prev'`의 모습으로 되돌림(없었으면 그 기록에 `deleted_at`). 원래 작업의 `effect`에 `undone_by = opId`를 적음. `when`에 대해 "그사이 다른 기기가 바꿨나"가 참이면 되돌리지 않고 5의 충돌 길로 감.
4. `to`와 `sort_key`가 지금과 같으면 `noop`.
5. `when`에 열린 충돌이 있고 이 기기가 마지막으로 쓴 기기가 아니거나, "그사이 다른 기기가 바꿨나"가 참이면: `task.set`의 5·6과 같은 방법으로 충돌(값은 `{do_unit, do_date, do_time}`). 결과 `conflict`. 흔적과 횟수는 건드리지 않음.
6. 적용: `effect.prev`에 지금 값을 적음. 옮기기 전 `do_unit <> 'none'`이고 `옮기기 전 do_date <= today`이고 `to`의 날짜·단위가 다르면 — 그날(`옮기기 전 do_date`) 기록을 넣거나 고침: `moved_to = to.do_date`, `moved_unit = to.do_unit`, `late_days` = 옮기기 전 기간의 끝(`day`: 그날, `week`: +6일, `month`: 그 달 말일, `year`: 12월 31일)이 `today`보다 앞이면 `today - 기간의 끝`, 아니면 비움. `at_ms`, `device_id`, `seq`. `postpone_count += 1`. `effect.postponed = true`, `effect.record_prev` = 고치기 전 기록(없었으면 null).
7. 칸을 바꿈: `do_unit`, `do_date`, `do_time`, `sort_key`, `first_date`(비어 있고 `to.do_date`가 있으면 그 날짜), `groups`의 `when`과 `order`에 `mark`, 줄의 `seq`. 결과 `applied`(또는 `revived`).

**`task.delete`** `{opId, kind, id, base, at, deleteBatch}`
- 없으면 `missing`. 이미 지워져 있으면 `noop`.
- `groups`의 어느 묶음이든 `s > base`이고 `d`가 `deviceId`와 다르면 `kept-other`(지우지 않음).
- 아니면 `deleted_at = now()`, `delete_batch`, `seq`. 하위 할 일과 기록은 건드리지 않음. 결과 `applied`.

**`task.restore`** `{opId, kind, id, at}` — 없으면 `missing`. 지워져 있지 않으면 `noop`. 되살리기(위 할 일 포함). 결과 `applied`.

**`folder.put`** `{opId, kind, id, at, row:{title, sort_key}}`
- `id`가 `^folder-<UUID>$` 모양이 아니면 `id`. 있으면 `exists`. 넣고 `groups`의 `title`·`order`에 `mark`. 결과 `applied`. 이름 맞춰 보기는 하지 않음(기기가 함). 폴더 1,000개를 넘으면 `limit`.

**`conflict.resolve`** `{opId, kind, id(충돌 번호), at, choose:'kept'|'other', otherDevice?}`
- 내 충돌이 없으면 `conflict-missing`. 이미 풀렸으면 `noop`.
- `kept`: 줄은 그대로. 충돌에 `resolved_at = now()`, `resolution = 'kept'`, `resolved_by = deviceId`, `seq`. 줄의 `seq`도 올림(다른 기기가 받아 가게).
- `other`: `other` 배열에서 `otherDevice`의 항목(없으면 `t`가 가장 큰 항목)의 값을 줄의 그 묶음 칸에 넣고 `groups`에 `mark`, 줄의 `seq`. 충돌에 `resolution = 'other'`. `when` 묶음이면 흔적과 횟수는 건드리지 않음.
- 결과 `applied`.

## 부록 C. 브라우저 ↔ 서버 주소

`POST /api/alpha/tasks`, `Authorization: Bearer <세션>`, `Content-Type: application/json`. 답은 늘 `{ok:true,value}` 또는 `{ok:false,reason}`. `reason`: `invalid`, `unauthenticated`, `not-enabled`, `epoch-mismatch`, `unavailable`.

| 요청 | 서버가 부르는 것 |
| --- | --- |
| `{kind:'open'}` | `flowme_tu_open_v1()` |
| `{kind:'pull', cursor, max}` | `flowme_tu_pull_v1(cursor_seq, max_rows)` |
| `{kind:'lookup', batchId}` | `flowme_tu_lookup_v1(batch_id)` |
| `{kind:'apply', batch}` | 검사 → `canonicalJson(batch)` → 서명 → `flowme_tu_apply_v1(batch_text, proof)` |

`batch`: `{schema:'flowme-tu-batch/1', epoch, deviceId, batchId, cursor, commands:[{cmdId, ops:[…]}]}`. 작업의 모양은 부록 B-3.

`task.set`의 `group`과 `value`:

| `group` | `value`의 칸 | 두 기기에서 다르게 고치면 |
| --- | --- | --- |
| `title` | `title` | 묻는다 |
| `memo` | `memo`(없애면 null) | 묻는다 |
| (`when`) | `task.move`의 `to` | 묻는다 |
| `done` | `status`, `percent`, `done_on` | 나중 쪽 |
| `due` | `due_date` | 나중 쪽 |
| `folder` | `folder_id` | 나중 쪽 |
| `order` | `sort_key` | 나중 쪽 |
| `notify` | `notify_off` | 나중 쪽 |
| `parent` | `parent_id`, `sort_key` | 나중 쪽 |

기기가 짜는 명령(서버 종류를 따로 두지 않음):

| 동작 | 한 명령에 드는 작업 |
| --- | --- |
| 줄 끝 엔터 뒤 첫 글자 | `task.put` |
| 줄 가운데 엔터 | `task.set(title)`(앞) + `task.put`(뒤) |
| 맨 앞에서 지우기 | `task.set(title)`(윗줄) + `task.delete`(아랫줄) |
| 여러 줄 붙여 넣기 | `task.put` 여러 개(500까지) |
| 옮기기 | `task.move` |
| 옮기기 되돌리기 | `task.move`(`undoOf`) |
| 지우기 / 되돌리기 | `task.delete` / `task.restore` |
| 새 폴더를 만들며 넣기 | `folder.put` + `task.set(folder)` |

## 부록 D. 내리는 파일

```sql
-- NOT RUN. 1단계의 표 6개와 함수를 내리면 모든 등록 계정에서 새 화면에 작성한 글이 영구 삭제됩니다.
-- 기존 Alpha 표·함수는 바꾸지 않습니다. cascade를 쓰지 않아 뜻밖에 기대는 객체가 있으면 중단합니다.
begin;
drop function public.flowme_tu_apply_v1(text, text);
drop function public.flowme_tu_lookup_v1(text);
drop function public.flowme_tu_pull_v1(bigint, int);
drop function public.flowme_tu_open_v1();
drop function flowme_private.tu_apply_v1(text, text);
drop function flowme_private.tu_lookup_v1(text);
drop function flowme_private.tu_pull_v1(bigint, int);
drop function flowme_private.tu_open_v1();
-- 올리는 파일에서 만든 안쪽 함수(tu_*_internal_v1)를 여기에 하나씩 적는다.
drop table flowme_private.tu_conflicts_v1;
drop table flowme_private.tu_ops_v1;
drop table flowme_private.tu_day_records_v1;
drop table flowme_private.tu_tasks_v1;
drop table flowme_private.tu_folders_v1;
drop table flowme_private.tu_accounts_v1;
notify pgrst, 'reload schema';
commit;
```

## 부록 E. 기기 저장소

| 자리 | 열쇠 | 값 |
| --- | --- | --- |
| IndexedDB `flowme-tu-<owner>` · `rows` | `[kind, id]` (`kind`: `task`, `folder`, `record`, `conflict`. 기록의 `id`는 `<task_id>|<day>`) | 서버 줄 모양 그대로 + `local`(아직 서버가 받지 않은 내 값이 얹혀 있는지) |
| · `outbox` | 저절로 늘어나는 번호 | `{cmdId, ops, createdAt, batchId?}`(묶음에 실리면 `batchId`) |
| · `held` | `cmdId` | 거절된 명령과 이유, 보류한 때 |
| · `meta` | 글자 | `cursor`, `epoch`, `deviceId`, `state`, `undo`(최근 100개) |
| localStorage `flowme:tu:lines:<owner>` | — | `{"<줄 번호>": {text, caret, base, at, place:{do_unit, do_date, folder_id, parent_id, sort_key}}}` |

- `deviceId`는 이 브라우저에서 한 번 만들어 `meta`에 둡니다. 탭이 여럿이어도 같습니다.
- 계정이 다르면 DB 이름과 localStorage 열쇠가 다릅니다. 로그아웃해도 지우지 않습니다("지우고 로그아웃"은 2단계 이후).
