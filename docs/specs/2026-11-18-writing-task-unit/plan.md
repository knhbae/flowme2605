# 새 쓰기 구조(할 일 단위) 앞 묶음 기술 설계

**Date:** 2026-11-18
**Status:** Proposed (총괄 검토 전. DB 변경은 모두 "승인 전 제안")
**Owner:** 총괄 (설계 작성: Fable)
**함께 읽을 문서:** `spec.md`(요구사항), `RULES.md`(고정 규칙), `OPEN.md`(아홉 질문과 총괄 판단), `MIGRATION-TECH.md`(옮기기 기술 계획), `RISKS.md`(위험과 가장 싼 확인)

이 문서는 설계입니다. 코드, DB, 저장소는 건드리지 않았습니다. 지금 코드는 운영 폴더(`.../points/clean-on3/product`)를 읽기만 했고, DB는 읽기 전용 거래 안에서 표·함수 정의만 보았습니다(사용자 줄은 읽지 않음). `OPEN.md`의 아홉 질문은 총괄 판단대로 정해진 것으로 다룹니다.

줄임말: `LIB/` = `lib/flow/integrated-poc/`, 모델 = `LIB/vendor/text-model.cjs`.

**검토 반영 11/18.** 반대 검토(`REVIEW.md`)에서 나온 것 가운데 고칠 방향이 분명한 것을 이 문서에 바로 반영했습니다. 고친 절에는 "검토 반영 11/18"이라고 적었습니다: 2절(번호), 2-1, 3-1, 3-2, 3-3, 3-4, 4-2, 4-3, 4-4, 5절, 6-2, 6-6, 7절, 10절 1단계. 1단계 작업 나누기는 `tasks.md`, 시험 목록은 `qa.md`입니다. 표 정의의 최종본은 `tasks.md` 부록 A이고, 이 문서의 3-1과 다르면 `tasks.md`가 맞습니다.

---

## 0. 지금 구조에서 확인한 사실 (설계의 출발점)

| 항목 | 지금 | 근거 |
| --- | --- | --- |
| 계정 저장 | `public.flowme_alpha_accounts(owner_id, account jsonb)` 한 줄. `account.space.text`가 글 묶음(v11) | DB 정의, `LIB/alpha-persistence/contract.ts:14-22` |
| 표의 검사 | 표에 CHECK `alpha_account_shape_v1(account, owner_id)`가 걸려 있고 `space.text.version = 11`을 요구함. `space`의 키 목록도 닫혀 있음 | DB 함수 정의 |
| 저장 단위 | `space`의 맨 위 칸 하나. 글자 하나를 고쳐도 `text` 전체를 보냄 | `program-adapter.ts:95-101` |
| 번호 | 계정마다 정수 `revision` 하나. 다르면 `revision-conflict` | `alpha_execute_v1` |
| 저장 길 | 브라우저 → `POST /api/alpha/account` → 서버가 계정을 읽어 TypeScript로 검사 → 서명(HMAC)과 함께 RPC `flowme_alpha_execute_v1(command_text, proof)` | `LIB/alpha-server/command-handler.ts` |
| 작업 기록 | `flowme_private.alpha_operations_v1(owner_id, request_id, command, receipt, inverse, undone)`. 번호 하나에 한 줄. `command`에 새 값 전체, `inverse`에 이전 값 전체(바로 앞 한 줄만 남기고 비움). 정리 규칙 없음 | DB 정의, `alpha_execute_v1` |
| 같은 요청 다시 보내기 | `request_id`가 같고 내용이 같으면 예전 영수증을 돌려줌 | `alpha_execute_v1` |
| 다른 기기 변경 읽기 | 20초마다 확인, 10분 쉬면 멈춤. 바뀌었으면 계정 전체를 다시 읽음 | `LIB/alpha-sync/controller.ts` |
| 기기 저장 | sessionStorage에 계정 전체 사본과 보내는 중인 명령, localStorage에 60초마다 남기는 입력 보관 줄. 글자마다 저장하지 않음(화면을 떠날 때 저장) | `LIB/alpha-sync/recovery.ts`, `alpha-ui-recovery-keep.ts` |
| 글 읽기 | 모델의 `parseDocument(doc, state)`가 줄을 `note/blank/fence/date/scope/task/subcheck/property/heading`으로 읽음. 할 일의 번호는 줄 번호(`line-<uuid>`) | 모델:429-594 |
| 소속 | `taskScopes[lineId] → folderId`가 글의 자리보다 우선 | 모델:1042-1050 |
| 진행 기록 | `text.progressRecords[{taskId, date, percent}]`, (할 일, 날짜)마다 하나 | `LIB/text-workspace.ts` |
| 손으로 정한 순서 | `space.timelineOrders: {날짜 또는 'undated': taskId[]}`(+ `executionTimelineOrders`) | `LIB/execution.ts:67,106` |
| 반복 | 제목 끝 `@매주 월 목`, 다음 날짜는 `- 날짜:` 줄, 끝낸 날은 `space.recurrenceExecution.lines[lineId] = 날짜[]` | `LIB/repeat-line.ts`, `repeat-log.ts` |
| 공개 Flow | 모든 공개 내용이 `flowme_private.alpha_social_state_v1.repository` jsonb 한 덩어리. 판은 바뀌지 않고 쌓임. 단계 시점은 "기준일 ± n일"뿐(주·달 단위 없음) | `LIB/contract.ts:20-49`, `publication.ts` |
| 가져오기 | `importProgramPublicVersion`이 글 문서를 만들고 `space.copies`에 연결을 둠. 날짜는 `resolveProgramItemDate`(기준일 + n일, 달력 날짜 계산). 같은 Flow는 계정에 하나만 | `LIB/private-space.ts:347-430` |
| 공개 읽기 | 로그인한 사람만. `middleware.ts`가 `/alpha`, `/my`, `/auth/`, `/api/alpha/` 밖을 모두 404로 막음 | `LIB/alpha-route-guard.ts` |
| 캘린더 파일 | `makeProgramOutput(..., format:'ics')`. 하루 종일 일정과 시각 일정은 되고, 반복은 날짜를 풀어 씀(RRULE 없음), 알람 없음 | `LIB/output.ts:111` |
| 오늘 | 기기의 날짜(`programLocalDate()`), 주는 월요일 시작, 날짜 글자는 `YYYY-MM-DD` | `LIB/execution.ts:9,34` |
| 알림, 계정 지우기 | 코드 없음(서비스 워커 없음, 지우기는 메일 요청) | `LIB/privacy-notice.ts` |
| DB 환경 | Supabase 프로젝트는 하나(`flowme-dev`)이고 이것이 운영입니다. 시험용 DB가 따로 없습니다 | 프로젝트 목록 |

---

## 1. 새 구조 한눈에

```
[브라우저]
  화면(오늘·캘린더·폴더) ── 줄마다 textarea(방식 B)
        │ 읽기: 메모리 저장소의 계산된 목록
        ▼
  메모리 저장소(할 일·폴더·반복·기록) ── 되돌리기 기록(이 기기)
        │ 바뀔 때마다
        ▼
  기기 저장소(IndexedDB: 내용 + 보낼 것 목록) + 치는 줄의 글(localStorage, 글자마다)
        │ 보낼 것만 묶어서
        ▼
[서버]  POST /api/alpha/tasks  → 검사·서명 → RPC flowme_tu_apply_v1
        RPC flowme_tu_pull_v1(cursor)  ← 바뀐 줄만 읽기
        ▼
[DB]    flowme_private.tu_* 표 (할 일 한 줄 = 표의 한 줄)
        flowme_alpha_accounts 는 옮긴 순간 그대로 굳음(예전 글)
```

핵심 결정 다섯 가지입니다.

1. **계정 덩어리는 건드리지 않고 옆에 새 표를 만듭니다.** 지금 표에는 `text.version = 11` 검사가 걸려 있어서, 새 구조를 계정 jsonb 안에 넣으려면 그 검사와 모든 쓰기 함수를 고쳐야 합니다. 새 표를 따로 두면 예전 글은 옮긴 순간 그대로 남고(고정 규칙 16), 옛 화면으로 돌아가기는 "상태 값 하나 바꾸기"가 됩니다.
2. **저장은 "바뀐 할 일의 바뀐 칸"만 보내는 작은 작업(op)의 목록입니다.** 작업마다 기기가 만든 번호가 있어 같은 작업을 두 번 보내도 한 번만 적용됩니다.
3. **번호는 계정 하나에 차례 번호(`seq`) 하나, 충돌 판단은 칸 묶음 단위입니다.** 줄마다 "칸 묶음별로 마지막으로 바뀐 차례 번호"를 들고 있어, 다른 칸을 고친 것은 충돌이 아니고 같은 칸을 고친 것만 충돌입니다.
4. **기기가 먼저입니다.** 화면은 기기 저장소만 보고 그립니다. 서버는 뒤에서 따라옵니다. 연결이 끊겨도 쓰기는 같은 길로 됩니다.
5. **계산할 수 있는 것은 저장하지 않습니다.** 밀린 일, 앞날의 반복 회차, 놓친 회차, 폴더의 진행은 읽을 때 계산합니다.

---

## 2. 엔티티와 번호(ID)

모든 줄에 공통으로 있는 칸: `owner_id uuid`, `id text`(160자 이하), `created_at`, `updated_at`(서버 시각), `seq bigint`(이 줄이 마지막으로 바뀐 계정 차례 번호), `groups jsonb`(칸 묶음별 `{s: 차례 번호, t: 기기에서 고친 시각 ms, d: 기기 번호}`), `deleted_at`, `delete_batch`(한꺼번에 지운 묶음 번호), `ext jsonb`(뒤 묶음용 빈 자리).

**번호 규칙**
- 번호는 기기에서 만듭니다(`crypto.randomUUID()`). 서버에 가기 전에 화면에 놓을 수 있어야 하기 때문입니다. (검토 반영 11/18) `randomUUID`는 https나 localhost에서만 있으므로, 없으면 `crypto.getRandomValues`로 같은 모양의 번호를 만듭니다. 서버는 새로 만드는 줄(`*.put`)의 번호가 `task-`/`folder-` + UUID 모양인지 확인합니다. 옮겨 온 번호는 옮기기 함수만 넣을 수 있습니다.
- 옮겨 온 할 일은 지금 줄 번호(`line-<uuid>`)를 그대로 씁니다(M-16). 새 할 일은 `task-<uuid>`, 폴더는 `folder-<uuid>`(옮겨 온 폴더는 번호 그대로), 반복 틀 `repeat-<uuid>`, 메모 `memo-<uuid>`, 가져오기 `import-<uuid>`, Flow `flow-<uuid>`, 판 `fver-<uuid>`, 단계 `step-<uuid>`.
- 기본 키는 `(owner_id, id)`입니다. 다른 계정의 번호와 부딪칠 일이 없습니다.
- 할 일의 번호는 옮기기, 이어 하기, 폴더 바꾸기, 기간↔날 바꾸기에서 바뀌지 않습니다(고정 규칙 10). 번호가 새로 생기는 것은 복사, 줄 나누기의 뒷부분, 반복 회차를 "이번만" 떼어 낼 때뿐입니다.

| 엔티티 | 표 | 무엇 | 주요 칸 |
| --- | --- | --- | --- |
| 계정 상태 | `tu_accounts_v1` | 새 구조를 쓰는지, 차례 번호, 설정 | `state`(legacy/moved/returned), `seq`, `moved_at`, `return_until`, `migration_id`, `settings jsonb`(알림 시각·켬끔, 기본 시간대 `Asia/Seoul`, 미룰 때 답 기억) |
| 할 일 | `tu_tasks_v1` | 저장 단위. 하위 할 일도 같은 표 | 아래 2-1 |
| 날짜별 기록 | `tu_day_records_v1` | 한 할 일의 어느 날 기록 | `(task_id, day)`, `percent`, `moved_to`, `late_days`, `memo`, `time`, `done_subtask_ids`, `source` |
| 폴더 | `tu_folders_v1` | 묶음 | `parent_id`, `title`, `color`, `icon`, `end_date`, `pinned`, `sort_key`, `closed_on`, `source jsonb` |
| 그날의 메모 | `tu_day_memos_v1` | 할 일에 딸리지 않은 글 | `day`(없을 수 있음), `folder_id`, `body`, `sort_key`, `origin` |
| 반복 틀 | `tu_repeats_v1` | 규칙 하나 | 아래 2-3 |
| 반복 회차 | `tu_occurrences_v1` | 손댄 회차만 | `(repeat_id, day)`, `status`, `percent`, `time`, `title_snapshot`, `done_item_ids`, `detached_task_id` |
| Flow | `tu_flows_v1` | 폴더에서 뽑은 사본의 머리 | `source_folder_id`, `current_version_id`, `archived` |
| Flow 판 | `tu_flow_versions_v1` | 초안 또는 굳은 판 | `number`, `status`(draft/published), `title`, `summary`, `anchor jsonb`, `steps jsonb`, `source jsonb`, `published_at` |
| 가져온 Flow 연결 | `tu_flow_imports_v1` | 가져온 폴더 하나 | `folder_id`, `flow_ref jsonb`(어느 Flow의 어느 판), `anchor_date`, `paused_at`, `push_choice` |
| 옮기기 | `tu_migrations_v1` | 옮기기 한 번과 굳힌 원문 | `MIGRATION-TECH.md` 4절 |
| 줄 대응 기록 | `tu_migration_ledger_v1` | 원문 줄마다 간 곳 | `(migration_id, doc_id, line_index)` |
| 확인할 것 | `tu_review_items_v1` | 갈 곳을 못 정한 줄 | `raw`, `reason`, `state`, `resolution` |
| 작업 기록 | `tu_ops_v1` | 적용한 작업 | `op_id`, `batch_id`, `seq`, `device_id`, `kind`, `entity_id`, `payload`, `result` |
| 충돌 | `tu_conflicts_v1` | 사용자가 고를 두 판 | `entity_id`, `group`, `kept jsonb`, `other jsonb`, `resolved_at` |

"확인 목록 항목"은 따로 표를 두지 않습니다. 보통 할 일의 확인 목록은 `parent_id`가 있는 할 일이고, 반복 틀의 확인 목록은 틀의 `checklist jsonb`, 공개 Flow 단계의 하위 확인은 판의 `steps[].subchecks`입니다.

### 2-1. 할 일 (`tu_tasks_v1`)

| 칸 | 뜻 | 칸 묶음 | 두 기기에서 다르게 고치면 |
| --- | --- | --- | --- |
| `title` | 제목 | title | 사용자에게 묻는다 |
| `memo` | 할 일의 메모(줄바꿈 포함 글 하나) | memo | 사용자에게 묻는다 |
| `do_unit`, `do_date`, `do_time` | 하는 때. 단위 day/week/month/year/none, 날짜는 그 단위의 첫날(주는 월요일, 달은 1일, 해는 1월 1일), 시간은 day일 때만 | when | 사용자에게 묻는다 |
| `status`, `percent`, `done_on` | open/done/skipped, 0~100, 끝낸 날(모르면 비움) | done | 나중에 고친 쪽 + 알림 |
| `due_date` | 마감일 | due | 나중에 고친 쪽 + 알림 |
| `folder_id` | 폴더(없으면 비움) | folder | 나중에 고친 쪽 + 알림 |
| `sort_key` | 같은 날짜·같은 폴더 안의 순서(사이 값을 만들 수 있는 글자 키) | order | 나중에 고친 쪽(알리지 않음) |
| `notify_off` | 이 일은 알리지 않기 | notify | 나중에 고친 쪽 |
| `parent_id` | 위 할 일(하위 할 일이면 채움). 깊이 제한 없음 | parent | 나중에 고친 쪽 |
| `wait_since` | 기다리기 시작한 날(옮겨 온 값 보존) | due | |
| `first_date` | 처음 잡은 날(모르면 비움) | 묶음 없음 | 한 번 정해지면 안 바뀜 |
| `postpone_count` | 그날이 온 뒤에 옮긴 횟수 | 묶음 없음 | 서버가 "옮기기" 작업마다 더함 |
| `moved_by_hand` | 가져온 할 일을 손으로 옮겼는지(L-03) | when과 함께 | |
| `repeat_from` | 어느 반복의 어느 회차에서 떼어 냈는지 `{repeat_id, day}` | 묶음 없음 | |
| `origin` | 어디서 왔는지: `{legacy:{doc_id, line_index}}` 또는 `{import_id, step_id, offset}` 또는 `{copied_from}` | 묶음 없음 | |
| `own_values` | 개인 기록 자리(실제 비용, 쓴 시간. 뒤 묶음). (검토 반영 11/18) `values`는 SQL 예약어와 겹쳐 이름을 바꿈 | values | |

- (검토 반영 11/18) 같은 자리의 순서는 `(sort_key, id)`로 정합니다. 연결이 끊긴 두 기기가 같은 자리에 줄을 넣으면 같은 키가 나올 수 있어서, 키를 만들 때 끝에 기기마다 다른 글자 둘을 붙이고, 그래도 같으면 번호로 가릅니다. 두 이웃의 키가 같아 사이 값을 못 만들면 뒤쪽 이웃의 키를 함께 새로 줍니다(같은 명령 안에서). 키는 200자를 넘지 못하고, 넘으려 하면 그 묶음(같은 날짜·폴더)의 키를 한 번에 다시 매깁니다.
- (검토 반영 11/18) `parent_id`는 서버가 확인합니다: 자기 자신이 아니고, 있는 할 일이고, 위로 따라 올라가도 자기에게 돌아오지 않아야 합니다. 두 기기가 서로를 위 할 일로 정하면 둘 다 화면에서 사라지기 때문입니다. 어긋나면 그 작업만 거절합니다.
- 하위 할 일은 `parent_id`가 있고 자기 `do_*`, `folder_id`는 비웁니다. 화면과 계산은 위 할 일의 값을 따릅니다(W-08). "따로 떼어 내기"는 `parent_id`를 비우고 위 할 일의 날짜·폴더를 복사해 넣는 작업 하나입니다.
- "안 하기"는 `status = skipped`입니다. 지우기는 `deleted_at`입니다.
- 모르는 값은 비워 둡니다(`done_on`, `first_date`). 0이나 오늘로 채우지 않습니다(고정 규칙 18).

### 2-2. 날짜별 기록 (`tu_day_records_v1`)

한 할 일이 여러 날에 걸친 흔적을 담습니다. 기본 키 `(owner_id, task_id, day)`.

| 장면 | 저장 |
| --- | --- |
| 진행률을 바꿈(W-16) | 그날 줄의 `percent` |
| 조금 하고 다음 날로 넘김(W-17) | 원래 날 줄에 `percent`와 `moved_to` |
| 그날 하려다 다른 날로 보냄(O-07) | 원래 날 줄에 `moved_to` |
| 밀린 일을 나중에 옮김 | 원래 날 줄에 `moved_to`, `late_days` |
| 앞날의 계획을 미리 바꿈 | 줄을 만들지 않음 |
| 옮겨 온 `[>]` 줄 | 그날 줄에 `percent`, `memo`, `time`, `done_subtask_ids`, `source='migration'` |

"n일째"는 `percent`가 있는 줄의 수로, "지난번 60%"는 가장 최근 줄로 계산합니다. 미룬 흔적이 계정에 저장되므로 어느 기기에서나 같게 보입니다(O-04).

### 2-3. 반복 (`tu_repeats_v1`, `tu_occurrences_v1`)

틀의 칸: `title`, `folder_id`, `time`, `checklist jsonb [{id, title}]`, `memo`, `rule jsonb`, `start_date`, `end jsonb`(none / until 날짜 / count n), `stopped_on`, `prev_repeat_id`, `notify_off`.

`rule`: `{freq: daily|weekdays|weekly|monthly|yearly, weekdays?: [1..7], month_day?: 1..31, nth?: {week: 1..5|-1, weekday: 1..7}, month?: 1..12, period_only?: true}`. `period_only`는 요일 없는 "매주", 날짜 없는 "매달"이고 회차의 날짜는 그 주·달의 첫날, 단위는 week/month입니다(R-01).

**회차를 미리 만들지 않는 방법**
- 화면이 어떤 날짜 범위를 그릴 때 `occurrencesBetween(repeat, from, to)`(순수 함수)가 그 범위의 회차 날짜를 계산합니다. 1년 뒤 달을 열어도 그 달치만 계산합니다.
- `tu_occurrences_v1`에는 **사용자가 손댄 회차만** 줄이 생깁니다: 끝냄, 진행률, 이번은 안 함, 그날의 시간 바꿈, 이번만 떼어 냄(`status='detached'`와 `detached_task_id`).
- 줄이 없는 지난 회차는 "놓친 회차"로 계산합니다. 가장 최근에 놓친 회차 하나만, 다음 회차 날짜가 오기 전까지 밀린 일에 넣습니다(O-05). 그 뒤에는 그날 칸에 "하지 않음"으로 흐리게 그립니다. 저장하지 않으므로 쌓이지 않습니다(고정 규칙 13).
- `spec.md` R-03은 "그날이 되면 저장한다"고도 적었지만, 그날이 되었다고 저장할 주체가 없습니다(서버에 정해진 시각에 도는 장치가 없고, 기기는 꺼져 있을 수 있음). 손댈 때만 저장하고 나머지는 계산하는 쪽이 같은 화면을 만들면서 더 단순합니다. R-03의 확인 기준은 그대로 통과합니다.

**지난 회차가 바뀌지 않게 하는 방법(고정 규칙 12)**
- 회차를 끝내면 그때의 제목을 `title_snapshot`에 함께 적습니다. 끝낸 일 보기는 이 줄만 읽으므로 틀이 바뀌거나 지워져도 남습니다.
- "이번부터 앞으로 모두"는 틀을 고치지 않고 **둘로 나눕니다**: 옛 틀의 `end`를 그 회차 전날로 닫고, 그 회차 날짜에서 시작하는 새 틀을 만들어 `prev_repeat_id`로 잇습니다. 지난 회차는 옛 틀로 계산되므로 제목과 요일이 그대로입니다. "모든 일정"에 해당하는 작업 종류는 서버에 없습니다.
- 틀을 지우면 틀에 `deleted_at`만 찍습니다. 손댄 회차 줄은 지우지 않습니다.
- 매달 31일은 `month_day = 31`로 저장하고 계산할 때 그 달의 말일로 맞춥니다(R-04). 지금 코드의 `programRepeatNextDate`도 "매달 N일"을 달마다 적힌 날에서 다시 세므로 같은 결과입니다.

### 2-4. Flow 사본, 공개 판, 가져온 연결

- **Flow로 내기**(OPEN 1번, 앞 묶음): 폴더에서 `tu_flows_v1` 한 줄과 `status='draft'`인 판 한 줄을 만듭니다. 초안은 폴더와 따로 고칩니다. 공개하면 그 판이 `published`로 굳고(서버가 굳은 판의 수정을 거절), 다시 내면 `number`가 하나 큰 새 판입니다.
- 판의 `steps jsonb`: `[{id, title, description, completion, source_url, when: {unit: day|week|month|none, offset: 정수}, time, subchecks: [{id, title}], repeat: rule|null, ext: {}}]`. `offset`은 기준일에서 센 값이고 단위가 week/month면 기준일이 든 주·달에서 센 주·달 수입니다. 지금 공개 형식(`relative.days`)에는 주·달 단위가 없어서 새 형식이 필요합니다.
- 판에는 개인 값이 들어가지 않습니다: 실제 날짜, 끝냄, 진행률, 개인 메모는 뽑을 때 빼고, 날짜는 기준일에서 센 값으로 바꿉니다(고정 규칙 26). 지금 코드의 `planProgramPublicationAnchor`(첫날 또는 마지막 날 기준으로 ±일 계산)를 이어 씁니다.
- **가져온 연결**(`tu_flow_imports_v1`): 폴더 하나에 한 줄. 같은 Flow를 다시 가져오면 폴더와 연결이 하나씩 더 생깁니다(지금의 "계정에 하나만" 제한을 없앰). 가져온 할 일은 `origin = {import_id, step_id, offset}`으로 원본 단계를 기억합니다. 할 일을 고쳐도 판은 바뀌지 않습니다(판은 굳어 있고, 가져온 것은 내 표의 줄).
- 지금의 공개 저장소(`alpha_social_state_v1.repository`)는 **그대로 둡니다.** 옮기지 않은 계정의 옛 화면이 계속 씁니다. 옮기는 계정에 예전 공개 Flow가 있으면 `flow_ref = {legacy: {flowId, versionId}}`로 가리키기만 하고 내용은 건드리지 않습니다(M-17). 사용자 계정에는 0개입니다.

---

## 3. 서버 (모두 "승인 전 제안")

### 3-1. 표 정의 초안

**승인 전 제안입니다. 실행하지 않았습니다.** 이름과 칸은 개발 전에 한 번 더 검토합니다.

**검토 반영 11/18.** 1단계 표 여섯 개(`tu_accounts`, `tu_tasks`, `tu_day_records`, `tu_folders`, `tu_ops`, `tu_conflicts`)의 검토를 마친 정의는 `tasks.md` 부록 A에 있습니다(승인 범위: 1단계, 11/18 승인). 아래 글에서 달라진 것:
- `tu_accounts_v1`: `auth.users`에 대한 외래 키를 **1단계에는 걸지 않습니다.** 이유 둘. (1) `on delete cascade`면 로그인 정보를 지우는 순간 할 일 전체가 복구 없이 사라집니다(고정 규칙 8). (2) 외래 키를 걸면 `auth.users`에 안쪽 트리거가 붙고 만드는 동안 그 표가 잠깐 잠깁니다. 1단계 승인은 "기존 표에 닿지 않는다"였습니다. 걸지 않아도 로그인 없는 계정의 줄은 누구도 읽지 못합니다. 계정 지우기(7단계)를 만들 때 cascade 없는 외래 키를 따로 승인받아 겁니다. `epoch`(옮기기 세대), `purge_floor`(완전히 지운 줄의 가장 큰 차례 번호), `created_at`, `updated_at`을 더했습니다.
- `tu_tasks_v1`: `values` → `own_values`. 위 할 일과 폴더에 외래 키(바로 검사, 옮기기 함수만 미룰 수 있음). 주·달·년 단위의 `do_date`가 그 단위의 첫날인지 검사. `sort_key` 길이 검사.
- `tu_day_records_v1`: `time` → `do_time`, `moved_unit`(주·달·날짜 없음으로 옮긴 것을 적을 자리), `at_ms`·`device_id`(나중에 고친 쪽 판단), `ext`, `created_at`, `(owner_id, seq)` 색인.
- `tu_ops_v1`: `cmd_id`(명령 단위), `epoch`, `effect jsonb`(서버가 덧붙여 한 일. 되돌리기에 씀), `(owner_id, batch_id)` 색인, `result`의 닫힌 목록.
- `tu_conflicts_v1`: 열린 충돌은 (줄, 칸 묶음)마다 하나만(부분 유일 색인). `other`는 기기별 값의 배열.
- 모든 표: RLS를 켜고 강제(`force`)하며 `public`, `anon`, `authenticated`, `service_role`의 권한을 모두 거둡니다. 정책은 만들지 않습니다.

```sql
-- 승인 전 제안 (실행 금지). 1단계 표의 최종 정의는 tasks.md 부록 A.
create table flowme_private.tu_accounts_v1 (
  owner_id uuid primary key,   -- auth.users 외래 키는 7단계에서 따로 승인(검토 반영 11/18)
  state text not null default 'legacy' check (state in ('legacy','moved','returned')),
  epoch int not null default 1,
  seq bigint not null default 0,
  purge_floor bigint not null default 0,
  schema_version int not null default 1,
  migration_id text,
  moved_at timestamptz,
  return_until timestamptz,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table flowme_private.tu_tasks_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null check (length(id) between 1 and 160),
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
  sort_key text not null collate "C",
  first_date date,
  postpone_count int not null default 0,
  moved_by_hand boolean not null default false,
  notify_off boolean not null default false,
  repeat_from jsonb,
  origin jsonb,
  own_values jsonb,
  ext jsonb not null default '{}',
  groups jsonb not null default '{}',
  seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  delete_batch text,
  primary key (owner_id, id),
  check ((do_unit = 'none') = (do_date is null)),
  check (do_time is null or do_unit = 'day'),
  check (status <> 'done' or percent = 100)
);
create index on flowme_private.tu_tasks_v1 (owner_id, seq);
create index on flowme_private.tu_tasks_v1 (owner_id, parent_id) where parent_id is not null;

create table flowme_private.tu_day_records_v1 (
  owner_id uuid not null, task_id text not null, day date not null,
  percent smallint check (percent between 0 and 100),
  moved_to date, moved_unit text, late_days int, memo text, do_time time,
  done_subtask_ids jsonb, source text not null default 'user',
  ext jsonb not null default '{}', at_ms bigint, device_id text,
  seq bigint not null, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (owner_id, task_id, day),
  foreign key (owner_id, task_id) references flowme_private.tu_tasks_v1(owner_id, id) on delete cascade
);

create table flowme_private.tu_folders_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, parent_id text,
  title text not null check (length(title) between 1 and 100),
  color text, icon text, end_date date, pinned boolean not null default false,
  sort_key text not null collate "C", closed_on date,
  source jsonb, ext jsonb not null default '{}', groups jsonb not null default '{}',
  seq bigint not null, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), deleted_at timestamptz, delete_batch text,
  primary key (owner_id, id)
);

create table flowme_private.tu_day_memos_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, day date, folder_id text,
  body text not null check (length(body) <= 20000),
  sort_key text not null collate "C", origin jsonb, groups jsonb not null default '{}',
  seq bigint not null, updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (owner_id, id)
);

create table flowme_private.tu_repeats_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, folder_id text,
  title text not null, memo text, time time,
  checklist jsonb not null default '[]', rule jsonb not null,
  start_date date not null, "end" jsonb not null default '{"kind":"none"}',
  stopped_on date, prev_repeat_id text, notify_off boolean not null default false,
  origin jsonb, ext jsonb not null default '{}', groups jsonb not null default '{}',
  seq bigint not null, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), deleted_at timestamptz, delete_batch text,
  primary key (owner_id, id)
);

create table flowme_private.tu_occurrences_v1 (
  owner_id uuid not null, repeat_id text not null, day date not null,
  status text not null check (status in ('open','done','skipped','detached')),
  percent smallint not null default 0, time time,
  title_snapshot text, done_item_ids jsonb not null default '[]',
  detached_task_id text, memo text,
  seq bigint not null, updated_at timestamptz not null default now(),
  primary key (owner_id, repeat_id, day)
  -- 틀을 지워도 남아야 하므로 틀에 대한 외래 키를 걸지 않음
);

create table flowme_private.tu_flows_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, source_folder_id text, current_version_id text,
  archived boolean not null default false, derived_from jsonb,
  seq bigint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);
create unique index on flowme_private.tu_flows_v1 (id);  -- 공개 주소는 id 하나로 찾음

create table flowme_private.tu_flow_versions_v1 (
  owner_id uuid not null, flow_id text not null, id text not null,
  number int not null, status text not null check (status in ('draft','published')),
  title text not null, summary text, anchor jsonb, steps jsonb not null default '[]',
  source jsonb, author_label text, ext jsonb not null default '{}',
  seq bigint not null, created_at timestamptz not null default now(), published_at timestamptz,
  primary key (owner_id, id), unique (flow_id, number)
);

create table flowme_private.tu_flow_imports_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, folder_id text not null, flow_ref jsonb not null,
  anchor_date date, paused_at timestamptz, push_choice text,
  seq bigint not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table flowme_private.tu_ops_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  op_id text not null check (length(op_id) between 1 and 160),
  cmd_id text not null, batch_id text not null, epoch int not null,
  seq bigint not null, device_id text not null,
  kind text not null, entity_id text, payload jsonb not null, result text not null,
  effect jsonb,
  client_at timestamptz, server_at timestamptz not null default now(),
  primary key (owner_id, op_id)
);
create index on flowme_private.tu_ops_v1 (owner_id, seq);
create index on flowme_private.tu_ops_v1 (owner_id, batch_id);

create table flowme_private.tu_conflicts_v1 (
  owner_id uuid not null references flowme_private.tu_accounts_v1(owner_id) on delete cascade,
  id text not null, entity text not null, entity_id text not null, grp text not null,
  kept jsonb not null, other jsonb not null,
  seq bigint not null, created_at timestamptz not null default now(),
  resolved_at timestamptz, resolution text,
  primary key (owner_id, id)
);
create unique index on flowme_private.tu_conflicts_v1 (owner_id, entity, entity_id, grp) where resolved_at is null;
-- tu_migrations_v1, tu_migration_ledger_v1, tu_review_items_v1 은 MIGRATION-TECH.md 4절
-- 모든 표: RLS 켬 + 강제, public/anon/authenticated/service_role 권한 없음. 읽기와 쓰기는 아래 RPC로만.
```

**검토 반영 11/18 — 2~6단계 표를 승인받기 전에 다시 볼 것**(1단계 범위 밖이라 위 글은 그대로 둠): `tu_repeats_v1`의 `"end"`는 예약어라 `ends`로, `tu_occurrences_v1`에 `ext`와 고친 기기·시각 칸, `tu_flows_v1`의 번호는 공개 주소가 되므로 기기가 아니라 서버가 만들기(다른 사람이 같은 번호를 먼저 차지하는 일을 막음).

- 폴더 이름에 "같은 이름 금지" 제약을 DB에 걸지 않습니다. 옮길 계정에 공백·대소문자만 다른 같은 이름 폴더 묶음이 있고, 합치기는 사용자가 건너뛸 수 있기 때문입니다. 새로 만들 때만 서버 함수가 이름을 맞춰 보고(공백 줄이기, 소문자, NFC) 있는 폴더를 돌려줍니다(F-05). (검토 반영 11/18) 1단계에서는 이름 맞춰 보기를 **기기에서만** 합니다. 서버가 "이미 있는 폴더"의 다른 번호를 돌려주면, 연결이 끊긴 동안 새 폴더 번호로 만들어 둔 할 일들이 없는 폴더를 가리키게 됩니다. 서버에서 맞춰 보려면 "새 번호 → 있는 번호"를 기억했다가 뒤따라오는 작업에 바꿔 넣는 장치가 있어야 하고, 그것은 폴더 화면을 만드는 2단계에서 정합니다. 그때까지 두 기기가 따로 만든 같은 이름 폴더는 둘 다 생깁니다.
- 한도(임시): 계정당 할 일 5만, 폴더 1천, 한 번에 보내는 작업 500개, 요청 1MB. 지금의 "문서 100개 × 1,200줄"보다 넓게 잡았습니다.

### 3-2. 서버 함수와 주소

지금의 길(브라우저 → Next 서버가 검사 → HMAC 서명 → SECURITY DEFINER 함수)을 그대로 따릅니다. 서명 키 표(`alpha_command_signing_keys_v1`)와 `live_session_v1()`을 이어 씁니다.

| 주소 / RPC | 하는 일 |
| --- | --- |
| RPC `flowme_tu_open_v1()` | 내 상태(legacy/moved/returned), 세대(`epoch`), 차례 번호, 설정을 읽음. (검토 반영 11/18) 줄이 없어도 **만들지 않고** `exists:false, state:'legacy'`를 돌려줌. 읽기만 하는 함수 |
| RPC `flowme_tu_pull_v1(cursor_seq bigint, max_rows int)` | (검토 반영 11/18) 먼저 계정의 지금 차례 번호 `hi`를 읽고, `cursor_seq < seq <= hi`인 줄만 차례 번호 순서로 돌려줌(지운 줄 포함). 열린 충돌도 함께. 처음 열 때는 0. 읽기만 하는 함수(정리는 여기서 하지 않음, 6-6) |
| `POST /api/alpha/tasks` → RPC `flowme_tu_apply_v1(batch_text, proof)` | 작업 묶음 적용. 3-3 |
| RPC `flowme_tu_lookup_v1(batch_id)` | 답을 못 받은 묶음의 결과 다시 묻기 |
| `POST /api/alpha/migration` → RPC `flowme_tu_migrate_commit_v1(commit_text, proof)`, `flowme_tu_return_v1(...)` | 옮기기, 옛 화면으로 돌아가기(`MIGRATION-TECH.md`) |
| RPC `flowme_tu_legacy_read_v1(doc_id?)` | 굳힌 원문 읽기(예전 글) |
| `POST /api/alpha/flows` → RPC `flowme_tu_flow_publish_v1(...)` | Flow 초안 저장·공개·내리기 |
| `GET /f/<flowId>` (로그인 없이) → RPC `flowme_tu_flow_public_v1(flow_id, version?)` | 굳은 판만 읽음. anon에 실행 권한. **막아 둔 공개 주소를 여는 일이라 따로 승인** |
| `POST /api/alpha/tasks` 의 `import` 묶음 | 가져오기(폴더 + 할 일 + 연결을 한 묶음으로) |
| RPC `flowme_tu_account_delete_v1(confirm_text, proof)` | 계정 지우기(OPEN 8번). `auth.users` 줄을 지워야 해서 새 권한 승인이 필요(8절) |

**옛 형식 저장 막기(고정 규칙 19).** `flowme_alpha_accounts`에 `BEFORE UPDATE` 트리거를 답니다. `tu_accounts_v1.state = 'moved'`인 계정의 `account`를 바꾸려 하면 예외를 냅니다. 계정 덩어리를 쓰는 함수가 여럿이라(`alpha_execute_v1`, `alpha_creator_execute_v1`, `alpha_social_execute_v1`, `alpha_preservation_execute_v1/v2`) 함수마다 고치는 것보다 표 한 곳에서 막는 쪽이 빠짐이 없습니다. 이 함수들은 예외를 잡아 `unavailable`을 돌려주므로 반쯤 쓰인 상태가 남지 않습니다. 새 서버 코드는 그 전에 상태를 보고 `moved`라는 이유를 먼저 돌려줍니다(옛 화면 안내는 `MIGRATION-TECH.md` 7절).

반대로 `flowme_tu_apply_v1`은 `state = 'moved'`가 아니면 거절합니다. 한 계정이 두 형식으로 동시에 쓰이는 순간이 없습니다.

**검토 반영 11/18 — 받아 오기에 위쪽 끝을 두는 이유.** `pull`은 표마다 따로 읽습니다. 그 사이에 다른 기기의 저장이 끝나면, 먼저 읽은 표에서는 그 저장의 줄을 못 보고 나중에 읽은 표에서는 보게 됩니다. 이때 "지금 차례 번호"를 마지막에 읽어 커서로 돌려주면, 먼저 읽은 표의 줄은 **영영 받지 못합니다.** 그래서 `hi`를 맨 먼저 읽고 모든 표를 `seq <= hi`로 자릅니다. 차례 번호는 계정 줄을 잠근 채로 매기므로 `hi` 이하의 줄은 `hi`를 읽은 순간 이미 다 저장되어 있습니다. 기기는 받은 줄과 새 커서를 IndexedDB에 **한 거래로** 씁니다.

**검토 반영 11/18 — 세대(`epoch`).** 돌아갔다가 다시 옮기면 같은 줄 번호가 다시 할 일 번호가 됩니다(`MIGRATION-TECH.md` 8-2). 그때 차례 번호를 1부터 다시 매기면, 예전 커서(예: 500)를 가진 기기는 `seq > 500`만 받으므로 새로 옮긴 줄을 하나도 못 받고 옛 줄을 계속 보입니다. 그 기기에 남아 있던 보내지 못한 작업은 번호가 같은 새 줄에 그대로 적용됩니다. 그래서 (1) 차례 번호는 계정에서 **절대 되돌아가지 않고** 이어서 매기고, (2) 다시 옮길 때마다 `epoch`를 하나 올리며, (3) `open`/`pull`/`apply`의 답에 `epoch`를 싣고, `apply` 요청의 `epoch`가 다르면 `epoch-mismatch`로 거절합니다. 기기는 `epoch`가 달라졌으면 보내지 못한 작업을 "이 기기에 남은 글"로 따로 보관하고, 줄과 커서를 비운 뒤 처음부터 다시 받습니다. `MIGRATION-TECH.md` 6-1의 6번("모든 줄의 `seq`는 1부터")은 "계정의 지금 차례 번호 다음부터"로 고쳐야 합니다.

**검토 반영 11/18 — 권한과 서명.**
- 표를 건드리는 함수는 `flowme_private`의 `SECURITY DEFINER` + `set search_path = ''`이고, 이름을 모두 스키마까지 적습니다. `public`에는 그것을 부르기만 하는 `SECURITY INVOKER` 껍데기를 둡니다(지금 방식과 같음).
- Postgres는 새 함수의 실행 권한을 `PUBLIC`에 기본으로 주고, 이 프로젝트의 `public` 스키마는 `anon`·`authenticated`·`service_role`에도 기본으로 줍니다(DB 설정에서 확인). 그래서 만드는 같은 거래 안에서 네 역할 모두에게서 거두고 `authenticated`에만 다시 줍니다. `anon`은 1단계의 어떤 함수도 부르지 못합니다.
- 권한을 받은 함수는 소유자를 인자로 받지 않습니다. 누구의 줄인지는 `auth.uid()`로만 정하고, 모든 읽기·쓰기에 `owner_id = actor` 조건을 답니다. 소유자를 인자로 받는 안쪽 함수는 누구에게도 권한을 주지 않습니다.
- 서명은 지금의 키 표(`alpha_command_signing_keys_v1`)를 **읽기만** 해서 씁니다. 다만 서명하는 글 앞에 용도를 넣습니다: `owner + '\n' + 'flowme-tu-batch/1' + '\n' + batch_text`. 지금 저장 명령의 서명(`owner + '\n' + command_text`)과 같은 키로 같은 모양을 서명하면, 한쪽에서 받은 서명이 다른 쪽 함수에서도 통과하는 길이 생깁니다.
- TS 서버의 검사는 편의이고, **DB 함수가 요청의 모양·길이·닫힌 목록을 처음부터 다시 검사합니다.** 요청 글은 1MB(`octet_length`)를 넘지 못합니다.

### 3-3. 작업 묶음 적용 (`flowme_tu_apply_v1`)

요청: `{schema:'flowme-tu-batch/1', batchId, deviceId, cursor, ops:[{opId, kind, id, base, at, ...}]}`.
- `base`: 이 기기가 그 줄에 대해 마지막으로 알던 차례 번호. `at`: 기기에서 고친 시각.
- 한 묶음은 한 거래입니다. 전부 적용되거나 전부 안 됩니다(폴더로 만들기, 여러 줄 옮기기, 가져오기처럼 한꺼번에 일어나야 하는 동작이 한 묶음).

순서:
1. 로그인·서명 확인, `tu_accounts_v1` 줄을 `FOR UPDATE`로 잠금, 상태가 `moved`인지 확인.
2. `batchId`가 이미 있으면 그때의 결과를 그대로 돌려줌(답을 잃어버려 다시 보낸 경우).
3. 작업마다: `seq`를 하나 올리고, 아래 충돌 규칙을 적용하고, 줄과 `groups`를 고치고, `tu_ops_v1`에 결과(`applied`/`merged`/`conflict`/`kept-other`/`revived`)와 함께 적음.
4. 답: `{seq, results:[{opId, result, row?}], changed:[cursor 이후 다른 기기가 바꾼 줄]}`. 저장 답에 그사이 바뀐 줄을 함께 실어 보내므로 따로 다시 읽지 않아도 됩니다.

작업 종류(닫힌 목록): `task.put`(새로 만듦), `task.set`(칸 묶음 고침), `task.move`(하는 때와 폴더를 바꾸고, 필요한 날짜별 기록과 `postpone_count`를 서버가 함께 처리), `task.split`, `task.merge`, `task.delete`, `task.restore`, `record.put`, `folder.put/set/delete/restore`, `memo.put/set/delete`, `repeat.put/set/split/stop/delete`, `occ.put`, `import.create`, `import.undo`, `import.set`(기준일·멈춤), `flow.*`, `conflict.resolve`, `review.put`(기기에 남은 글 올리기), `review.resolve`, `settings.set`.

"미룬 횟수"처럼 더해 가는 값은 값 자체를 보내지 않고 `task.move`라는 뜻을 보냅니다. 두 기기가 각자 한 번씩 미루면 둘 다 세어집니다.

**검토 반영 11/18 — 위 순서에서 바뀌는 것.** 처음 글대로 만들면 아래 세 가지가 생깁니다.

1. **한 작업이 거절되면 그 뒤가 모두 막힙니다.** 묶음 전체가 한 거래이고 한 번에 한 묶음만 나가므로, 서버가 받지 않는 작업 하나(예: 다른 기기가 지운 폴더를 가리킴)가 든 묶음은 계속 거절되고 그 뒤에 친 모든 줄이 서버에 못 갑니다. → **전부 아니면 전무의 단위를 "명령"으로 내립니다.** 요청은 `commands:[{cmdId, ops:[…]}]`이고, 명령 하나(엔터 한 번, 옮기기 한 번, 여러 줄 지우기 한 번, 가져오기 한 번)가 전부 되거나 전부 안 됩니다. 서버는 명령마다 안쪽 블록(되돌릴 수 있는 지점)을 열어, 한 명령이 실패하면 그 명령만 되돌리고 `rejected`와 이유를 적은 뒤 다음 명령으로 갑니다. 보내는 묶음은 나르는 단위일 뿐입니다. 한 묶음은 명령 200개, 작업 500개까지입니다.
2. **같은 작업을 다른 묶음에 담아 다시 보내면 영영 실패합니다.** 다시 보낸 것을 묶음 번호로만 알아보는데, 작업 기록의 기본 키는 작업 번호입니다. 앱을 닫았다 열어 묶음을 다시 짜면 같은 작업이 새 묶음 번호로 가서 기본 키에 걸립니다. → **다시 보낸 것은 작업 번호로 알아봅니다.** 이미 있는 `opId`는 내용이 같으면 그때의 결과를 그대로 돌려주고 건너뜁니다. 내용이 다르면 그 명령을 `rejected(idempotency-conflict)`로 답합니다. `lookup(batch_id)`은 그대로 두되 편의입니다.
3. **한 기기가 혼자 쓰는데 충돌이 납니다.** `base`는 "이 기기가 마지막으로 알던 차례 번호"인데, 답을 받기 전에 같은 줄을 한 번 더 고치면(빨리 치는 사람, 연결이 끊긴 동안) 둘째 작업의 `base`는 옛 값입니다. 첫 작업이 적용되면서 그 칸의 차례 번호가 올라가므로 둘째 작업은 "다른 기기가 그사이 바꿨다"로 읽힙니다. → 3-4의 판단에 **기기 번호**를 넣습니다.

그 밖에:
- 요청에 `epoch`를 넣습니다(3-2).
- `task.move`에는 기기의 오늘 `today`(YYYY-MM-DD)를 넣습니다. 미룬 흔적을 남길지는 "옮기기 전 날짜 <= 오늘"로 정하는데(6-2), 서버 시계는 UTC라 한국 시간 0시~9시에는 서버의 오늘이 어제입니다. 서버는 `today`가 서버 날짜(UTC) + 1일을 넘지 않는지만 확인합니다(연결이 끊긴 채 며칠 전에 한 옮기기는 그때의 오늘이 맞습니다).
- `task.move`를 되돌릴 때는 `undoOf: <원래 opId>`를 넣습니다. 서버는 원래 작업이 덧붙여 한 일(`tu_ops_v1.effect`: 미룬 횟수 +1, 그날 기록의 이전 모습)을 거꾸로 합니다. 보통 `task.move`를 한 번 더 보내는 방식이면 되돌릴 때마다 미룬 횟수가 하나씩 늘고 "옮김" 흔적이 남습니다.
- 답의 `changed`는 "요청의 `cursor` 뒤에 바뀐 모든 줄"(다른 기기 것과 이 묶음 것)이고 500줄까지만 싣습니다. 넘으면 `changed:null, pullNeeded:true`이고, 기기는 커서를 올리지 않고 `pull`로 받습니다.
- 1단계의 작업 종류는 `task.put`, `task.set`, `task.move`, `task.delete`, `task.restore`, `folder.put`, `conflict.resolve` 일곱 가지입니다. 줄 나누기와 합치기는 서버 종류를 따로 두지 않고 기기가 한 명령으로 짭니다: 나누기 = `task.set(title)` + `task.put`, 합치기 = `task.set(title)` + `task.delete`. 명령이 전부 아니면 전무라 반만 되는 일이 없습니다. `task.split`/`task.merge`를 서버 종류로 둘지는 2단계에서 다시 봅니다.

### 3-4. 충돌 규칙 (OPEN 9번)

기준은 시계가 아니라 "이 기기가 그 칸의 최신 값을 보고 고쳤는가"입니다. 줄의 `groups[묶음].s`가 작업의 `base`보다 크면 다른 기기가 그사이 그 칸을 바꾼 것입니다.

**검토 반영 11/18.** 위 문장에 조건이 하나 더 붙습니다: `groups[묶음].s > base` **이고** `groups[묶음].d`가 이 작업의 기기 번호와 **다를 때만** "그사이 다른 기기가 바꿨다"입니다. 그 칸을 마지막으로 바꾼 것이 자기 자신이면 그냥 적용합니다(3-3의 3번). 기기는 서버 답을 받으면 그 줄의 `base`를 답의 차례 번호로 올립니다. 한 브라우저의 여러 탭은 기기 번호가 같으므로 탭끼리는 이 판단이 서지 않습니다. 탭 사이는 4-2의 방법으로 맞춥니다.

| 경우 | 서버가 하는 일 | 화면 |
| --- | --- | --- |
| 그사이 바뀐 적 없음 | 적용 | |
| 다른 묶음만 바뀜 | 적용(둘 다 반영) | |
| 같은 묶음, 값이 결국 같음 | 적용한 것으로 침 | |
| **title, memo, when** 묶음이 그사이 다르게 바뀜 | 줄의 값은 그대로 두고, 이 작업의 값을 `tu_conflicts_v1`의 `other`에, 줄의 값을 `kept`에 적음. 어느 쪽도 지우지 않음 | 그 줄에 "두 기기에서 고침", 눌러서 고름(X-05) |
| done, due, folder, order, notify, parent 묶음이 그사이 바뀜 | `at`이 더 늦은 쪽을 남김(같으면 나중에 도착한 쪽). 진 쪽 기기에 `kept-other`로 알림 | 토스트 |
| 한쪽은 지우고 한쪽은 고침 | 고친 쪽을 살림. 지우기가 늦게 오면 지우지 않고, 고치기가 늦게 오면 되살린 뒤 적용(`revived`) | "다른 기기에서 지웠던 할 일입니다" |
| 하위 할 일 더하기·빼기 | 서로 다른 줄이라 충돌이 아님 | |

- `conflict.resolve`의 답은 "이 기기 것 / 다른 기기 것 / 둘 다 남기기"입니다. "둘 다 남기기"의 뜻이 명세에 없어 이렇게 정합니다(총괄 확인 필요): 제목과 하는 때는 진 쪽 값으로 **할 일을 하나 복사**하고, 메모는 두 글을 빈 줄을 두고 이어 붙입니다.
- 시계가 틀린 기기 때문에 "나중에 고친 쪽"이 뒤집히지 않게, 서버는 `at`이 서버 시각보다 앞서 있으면 서버 시각으로 낮춥니다.
- 구글 캘린더 양방향(뒤 묶음)은 구글 쪽 변경을 "기기 하나가 보낸 작업"으로 넣으면 같은 규칙을 탑니다.

**검토 반영 11/18.**
- **열린 충돌은 (줄, 칸 묶음)마다 하나입니다.** 처음 글대로면 진 쪽 기기가 그 줄을 계속 치는 동안 0.4초마다 충돌 줄이 하나씩 쌓입니다. 이미 열린 충돌이 있으면 새로 만들지 않고 그 충돌의 `other`에서 그 기기의 값을 최신으로 바꿉니다. `other`는 `[{d: 기기, t: 고친 시각, v: 값}]` 배열이라 세 기기가 엇갈려도 기기마다 하나씩 남습니다.
- **진 쪽 기기의 화면.** `conflict` 답을 받은 기기는 그 칸을 서버 값으로 덮지 않고 **자기가 친 값을 그대로 보이면서** "두 기기에서 고침"을 붙입니다. 서버 값으로 덮으면 방금 친 글자가 화면에서 사라집니다(고정 규칙 6·9). 다른 기기는 서버의 줄 값(남긴 쪽)을 보이고 같은 표시를 붙입니다. 두 값 모두 서버에 있으므로 어느 기기에서든 고를 수 있습니다.
- **되살릴 때는 위 할 일도 함께.** 지워진 줄에 고치기가 늦게 와서 되살릴 때, 위 할 일이 지워져 있으면 그것도 되살립니다. 그러지 않으면 되살린 줄이 화면에 안 보입니다. 가리키던 폴더가 완전히 지워져 없으면 폴더 없이 되살립니다.
- **위 할 일 바꾸기**는 3-4 표대로 나중 쪽을 따르되, 적용하기 전에 돌고 도는 관계가 되는지 서버가 확인하고 되면 그 작업을 거절합니다(2-1).
- `task.delete`는 요청의 `base` 뒤에 **다른 기기가** 그 줄의 어느 칸이든 바꿨으면 지우지 않고 `kept-other`로 답합니다.
- 1단계에는 충돌 창(2단계)이 없습니다. 그런데 시험 계정을 휴대폰과 PC에서 같이 쓰면 제목 충돌이 실제로 생기고, 고를 길이 없으면 그 줄이 계속 "두 기기에서 고침"으로 남습니다. 1단계에 가장 작은 고르기(두 값을 보이고 "이 기기 것 / 다른 기기 것")를 넣습니다. "둘 다 남기기"와 정식 창은 2단계입니다. 화면 초안 14판이 사용자 확인 전이므로 총괄 확인이 필요합니다(`REVIEW.md` 열린 것 1번).

---

## 4. 브라우저: 상태, 기기 저장, 보내기

### 4-1. 메모리 저장소

- 줄을 번호로 찾는 표(`Map`) 여섯 개(할 일, 폴더, 반복, 회차, 날짜별 기록, 그날의 메모)와, 그 위에 계산해 두는 색인: 날짜 → 할 일, 기간(주·달·해) → 할 일, 폴더 → 할 일, 위 할 일 → 하위 할 일, 마감일 → 할 일.
- 화면은 색인에서 필요한 범위만 읽습니다. 줄 하나가 바뀌면 그 줄이 속한 색인 칸만 고칩니다.
- 화면 틀은 지금처럼 React입니다. 줄 컴포넌트의 키는 할 일 번호입니다. 줄이 다른 날로 옮겨 가도 번호가 같으므로 같은 줄로 다뤄집니다.

### 4-2. 기기 저장소 (고정 규칙 6)

| 저장 자리 | 무엇 | 언제 |
| --- | --- | --- |
| localStorage `flowme:tu:line:<owner>` | 지금 치고 있는 줄 하나의 `{taskId 또는 새 줄 자리, 글, 커서, 고친 시각}` | **입력 이벤트마다, 바로**(조합 중인 글자 포함). 한 줄이라 작고, 쓰기가 끝난 뒤에야 다음 코드로 넘어가므로 탭을 강제로 닫아도 남음 |
| IndexedDB `flowme-tu-<owner>` `rows` | 모든 줄의 최신 모습(서버 확인 전 것 포함) | 줄이 바뀔 때(치는 줄은 0.4초 쉬거나 줄을 떠날 때) |
| IndexedDB `outbox` | 아직 서버가 받지 않은 작업, 순서대로 | 줄이 바뀔 때 같은 거래로 |
| IndexedDB `meta` | `cursor`, `deviceId`, 계정 상태, 되돌리기 기록(최근 100개) | 바뀔 때 |

- 앱을 열면: `rows`로 화면을 먼저 그림 → localStorage에 남은 "치던 줄"이 `rows`보다 새것이면 그 글을 줄에 되살림 → `outbox`를 보냄 → `pull`.

**검토 반영 11/18 — "치던 줄" 한 칸으로는 줄을 잃습니다.** 처음 글대로면 localStorage에 줄 하나만 둡니다. 빨리 치는 사람은 0.4초를 쉬지 않고 한 줄을 다 친 뒤 엔터를 누르고 다음 줄을 칩니다. 그 순간 첫 줄의 글은 IndexedDB에 쓰는 중이고(끝났다는 답이 오기 전), localStorage의 한 칸은 둘째 줄의 첫 글자로 덮입니다. 이때 앱이 닫히면 첫 줄은 어디에도 없습니다. 1단계 끝난 기준 2번(비행기 모드에서 세 줄 쓰고 닫기)이 바로 이 장면입니다. 고칩니다:
- localStorage `flowme:tu:lines:<owner>`는 **줄 번호 → `{글, 커서, base, 고친 시각, 놓일 자리}`의 작은 표**입니다. 줄 번호는 엔터로 줄이 생길 때 바로 정합니다(제목이 빈 동안은 서버에 안 보냄).
- 표에서 한 줄을 빼는 때는 **그 글이 든 IndexedDB 거래가 끝났다는 신호(`oncomplete`)를 받은 뒤**뿐입니다. 그 전에는 다음 줄을 쳐도 남아 있습니다.
- "놓일 자리"는 `{do_unit, do_date, folder_id, parent_id, sort_key}`입니다. 아직 `rows`에 없는 새 줄도 이것으로 되살립니다.
- 앱을 열 때 표에 남은 줄은 **시각을 비교하지 않고** 모두 되살립니다: `rows`의 글과 다르면 그 글로 `task.set(title)`(새 줄이면 `task.put`)을 `base`와 함께 `outbox`에 넣습니다. 그사이 다른 기기가 그 제목을 바꿨다면 서버의 충돌 규칙이 두 글을 모두 남깁니다. "더 새것이면"으로 가르면 다른 기기의 변경이 나중에 도착했다는 이유로 친 글을 조용히 버리게 됩니다.

**검토 반영 11/18 — 거래와 탭.**
- 줄 바꾸기와 `outbox` 넣기, 서버 답 반영과 `outbox` 빼기, `pull`로 받은 줄과 커서 올리기는 각각 **IndexedDB 거래 하나**입니다. 둘로 나뉘면 중간에 닫혔을 때 커서만 앞서가 줄을 영영 못 받거나, 작업이 두 번 나갑니다(두 번 나가는 것은 서버가 작업 번호로 걸러 주지만 커서는 못 고칩니다).
- 한 브라우저에 탭이 둘이면 `rows`·`outbox`·커서는 같이 쓰고 메모리 저장소는 따로입니다. 한 탭이 받아 커서를 올리면 다른 탭은 그 줄을 영영 못 봅니다. 그래서 (1) 서버로 보내고 받는 일은 Web Locks(`flowme-tu-sync-<owner>`)를 쥔 탭 하나만 하고, (2) IndexedDB를 바꾼 탭은 `BroadcastChannel('flowme-tu-<owner>')`로 바뀐 줄 번호를 알리며, (3) 들은 탭은 그 줄을 IndexedDB에서 다시 읽어 메모리에 반영합니다(커서가 있는 줄은 4-4의 "기다리는 변경"으로). 두 기능이 없는 브라우저에서는 둘째 탭을 읽기 전용으로 엽니다.
- 휴대폰은 저장 공간이 모자라면 브라우저가 사이트 저장소를 통째로 비울 수 있습니다. 보내지 못한 작업이 있을 때 비워지면 그 글은 없어집니다. `navigator.storage.persist()`를 불러 두면 크롬·삼성 인터넷은 묻지 않고 지켜 줍니다(파이어폭스는 한 번 묻습니다). 부를지는 총괄 확인(`REVIEW.md` 열린 것 3번).
- IndexedDB를 쓸 수 없는 브라우저(개인 정보 보호 모드 일부)에서는 쓰기를 막지 않되 저장 표시를 "저장 못 함"으로 두고 이유를 알립니다. "저장됨"을 보이지 않습니다.
- 지금의 sessionStorage 계정 사본(저장할 때마다 계정 전체를 다시 씀)은 새 화면에서 쓰지 않습니다.
- 로그아웃: `outbox`가 비어 있지 않으면 먼저 알립니다(C-03). 지금처럼 "지우고 로그아웃"을 고르지 않는 한 기기 저장소는 남깁니다.

### 4-3. 보내기와 저장 표시

- `outbox`에 작업이 생기면 0.4초 뒤(조합 중이면 조합이 끝난 뒤) 묶어서 보냅니다. 같은 줄의 제목 작업이 아직 안 나갔으면 하나로 합칩니다. 한 번에 하나의 묶음만 나갑니다.
- 답을 못 받으면 같은 `batchId`로 `lookup` → 없으면 같은 묶음을 다시 보냄(지금의 1.5초, 3초 확인 방식을 이어 씀). 그 뒤로는 간격을 늘려 가며 다시 시도합니다.
- 서버가 묶음을 형식 문제로 거절하면 그 묶음의 줄에 "저장 못 함"을 붙이고 `outbox`에 남깁니다. 화면의 글자는 그대로입니다(X-04).
- (검토 반영 11/18) 거절은 명령 단위입니다(3-3). `rejected`를 받은 명령은 `outbox`의 줄에서 빼어 **"보류" 자리**로 옮기고 그 줄에 "저장 못 함"을 붙입니다. 보류된 것은 기기에 남고 저장 표시를 "저장 못 함"으로 만들지만, 뒤에 선 명령은 계속 나갑니다. "다시 시도"는 그 줄의 지금 값으로 **새 작업 번호**의 명령을 만듭니다(같은 번호로 다시 보내면 서버가 예전 거절을 그대로 돌려줍니다). 묶음 전체가 거절되는 경우(`epoch-mismatch`, `not-enabled`, 서명·형식 오류)에는 보내기를 멈추고 이유를 알립니다. 다시 보내도 같은 답이므로 되풀이하지 않습니다.
- (검토 반영 11/18) 제목 작업을 합치는 것은 `outbox`에서 **아직 묶음에 실리지 않았고, 그 줄에 대한 맨 마지막 작업이 같은 칸 묶음의 `task.set`일 때만** 합니다. 사이에 그 줄의 다른 작업(나누기, 옮기기)이 끼어 있으면 합치지 않습니다. 순서가 바뀌면 결과가 달라집니다.
- 저장 표시는 한 곳에서 계산합니다(고정 규칙 7):

| 조건(위에서부터 먼저) | 표시 |
| --- | --- |
| 거절된 작업이 있음, 또는 기기 저장소에 쓰지 못함 | 저장 못 함 |
| 열린 충돌이 있음 | 다른 기기에서 고침 |
| `outbox`가 있고 연결이 없음 | 연결 끊김 (숫자 = 고친 할 일 수) |
| `outbox`가 있거나 치는 줄이 아직 저장소에 안 들어감 | 저장 중 |
| 그 밖 | 저장됨 |

  "저장됨"은 `outbox`가 비어 있고 치는 줄의 글이 `rows`와 같을 때만 나옵니다.

### 4-4. 다른 기기의 변경 받기 (고정 규칙 4)

- `pull`은 20초마다, 창이 다시 보일 때, 연결이 돌아올 때, 그리고 저장 답에 실려 옵니다. 지금 방식(확인 주기, 10분 쉬면 멈춤)을 이어 씁니다. 실시간 연결은 앞 묶음에 넣지 않습니다.
- 받은 줄은 메모리 저장소에 바로 반영합니다. 단, **지금 커서가 있는 줄**에 대한 변경은 "기다리는 변경"에 넣어 두고 줄을 떠날 때 반영합니다. 줄을 떠날 때 내가 고친 칸과 겹치면 3-4의 규칙으로 갑니다.
- 내 `outbox`에 아직 안 나간 작업이 있는 줄은, 받은 값 위에 내 작업을 다시 얹어 화면에 보입니다. 서버 답이 오면 그 값으로 맞춥니다.
- (검토 반영 11/18) "기다리는 변경"에 넣는 범위는 커서가 있는 줄 **과 그 위 할 일**입니다. 위 할 일이 다른 날로 옮겨지면 하위 할 일이 통째로 다른 날짜 칸으로 가는데, React에서 다른 부모로 옮겨진 줄은 번호가 같아도 요소를 새로 만듭니다. 그러면 치던 칸이 사라집니다(고정 규칙 4).
- (검토 반영 11/18) textarea는 React가 값을 쥐지 않으므로, 다른 기기가 바꾼 제목은 **커서가 없는 줄이라도 저절로 화면에 나오지 않습니다.** 줄 컴포넌트는 저장소 값이 바뀌었고 그 칸에 커서가 없으면 `textarea.value`를 직접 맞춥니다. 이 장치가 없으면 다른 기기의 변경이 새로 고침 전까지 안 보입니다.
- (검토 반영 11/18) `pull`의 답이 `purge_floor > 내 커서`이거나 `epoch`가 다르면, 이 기기는 그사이 완전히 지워진 줄의 소식을 놓친 것입니다. 처음부터 다시 받고, 받은 것에 없는 줄은 기기에서 지웁니다(보내지 못한 작업이 걸린 줄은 "이 기기에 남은 글"로 보관).

---

## 5. 편집기: 줄 ↔ 할 일 (방식 B)

목표는 "치는 동안 그 줄의 화면 요소를 다시 만들지 않는다"(고정 규칙 1)와 "조합 중에는 엔터·지우기를 가로채지 않는다"(고정 규칙 2)입니다.

**줄 하나의 생김새.** 줄 = 끝냄 동그라미 + `textarea` 하나(제목) + 작은 표시들 + "…". 메모는 그 아래 따로 `textarea` 하나입니다. 줄 컴포넌트는 `React.memo`이고, textarea는 React가 값을 쥐지 않습니다(`defaultValue`, ref).

**치는 동안 일어나는 일.**
1. `input` 이벤트 → localStorage의 "치던 줄"에 바로 씀 → textarea 높이만 맞춤 → 0.4초 타이머.
2. 이때 메모리 저장소의 제목은 아직 바꾸지 않습니다. 그래서 React가 다시 그릴 일이 없습니다. 같은 할 일이 다른 칸(PC 오른쪽 칸 등)에 또 보이고 있어도 그쪽은 줄을 떠날 때 바뀝니다.
3. 타이머가 끝났고 조합 중이 아니면 → `task.set(title)`을 저장소와 `outbox`에 넣음. 이때 커서가 있는 줄 컴포넌트는 "내가 방금 넣은 값"이므로 다시 그리지 않습니다(비교 함수가 걸러 냄).
4. 줄을 떠남(`blur`) → 남은 글을 확정, "기다리는 변경" 반영, 이 줄을 저장소 값으로 다시 맞춤.

**엔터와 지우기.**
- `keydown`에서 `isComposing`이거나 `keyCode === 229`면 아무것도 하지 않습니다.
- 조합이 끝난 뒤의 엔터: 줄 끝이면 `task.put`(같은 날짜·폴더, 바로 다음 `sort_key`), 가운데면 `task.split`(앞부분이 원래 번호와 기록을 가짐), 빈 줄이면 쓰기 끝.
- 안전망: 키 신호 없이 줄바꿈 글자가 textarea 값에 들어오면(`beforeinput`의 `insertLineBreak` 또는 값 검사) 그 자리에서 같은 나누기를 합니다. 붙여 넣은 여러 줄 글도 같은 길로 줄마다 할 일이 됩니다.
- 지우기: 빈 줄이면 줄을 없애고 윗줄 끝으로, 맨 앞이면 `task.merge`(아랫줄에 기록·하위 할 일·메모가 있으면 합치지 않고 커서만 이동).
- 목록을 다시 그리는 때는 줄 수가 바뀌는 이 네 경우와 줄을 떠났을 때뿐입니다. 새 줄이 생겨도 다른 줄들은 키가 같아 다시 만들어지지 않고, 새 줄의 textarea에 바로 `focus()`를 주어 키보드가 내려가지 않게 합니다.

**버튼 줄(고정 규칙 3).** 버튼은 `pointerdown`에서 기본 동작을 막아 textarea의 포커스를 빼앗지 않습니다. 누르면 지금 줄의 속성 작업(`task.set`의 folder, when, due, 또는 반복 창)만 만들고 글자는 건드리지 않습니다. 조합 중이어도 textarea 값에 손대지 않으므로 조합이 깨지지 않습니다. 아직 저장되지 않은 새 줄(제목이 빈 줄)에서 누르면 속성을 "줄의 임시 값"으로 들고 있다가 제목이 생길 때 함께 저장합니다. 그래서 버튼 때문에 빈 줄이 저장되거나 하나 더 생기지 않습니다.

**검토 반영 11/18 — 이 절에서 고친 것.**
- **줄바꿈 안전망은 조합이 끝난 뒤에 움직입니다.** 처음 글은 줄바꿈 글자가 들어오면 "그 자리에서" 나눈다고 했습니다. 조합 중에 textarea 값을 고치면 조합이 깨집니다(고정 규칙 2). 조합 중에 줄바꿈 글자를 봤으면 표시만 해 두고 `compositionend` 뒤에 나눕니다.
- **쓰는 줄은 자리를 지킵니다.** 쓰는 중에 버튼 줄의 "하는 날"이나 "폴더"를 누르면 그 줄은 다른 날짜 칸이나 폴더 묶음에 속하게 됩니다. 화면이 바로 따라가면 줄 요소가 새로 만들어져 커서와 키보드가 사라집니다(고정 규칙 1·3과 부딪침). 그래서 **커서가 있는 동안에는 그 줄을 원래 자리에 그대로 그리고** 줄 옆 표시(예: "→ 11월 24일")만 바꿉니다. 줄을 떠날 때 새 자리로 옮겨 그립니다. 저장소와 서버에는 누른 즉시 반영됩니다. 표시의 모양은 화면 초안에 없으므로 총괄 확인(`REVIEW.md` 열린 것 2번).
- **새 줄의 포커스는 같은 키 처리 안에서 줍니다.** 엔터 처리에서 목록을 바로 그리고(`flushSync`) 같은 함수 안에서 새 textarea에 `focus()`를 줍니다. 다음 틱으로 넘기면 아이폰은 키보드를 내립니다.
- **높이 맞추기.** `field-sizing: content`를 쓸 수 있는 브라우저에서는 CSS에 맡기고, 없을 때만 `scrollHeight`를 읽습니다. 처음 그릴 때 300줄의 높이를 하나씩 읽고 쓰면 줄마다 배치 계산이 다시 돌아갑니다(읽기를 모아서 한 번, 쓰기를 모아서 한 번).
- **붙여 넣기 한도.** 한 번에 500줄까지 한 명령으로 만들고, 넘으면 500줄씩 나눕니다(서버 묶음 한도와 같음).

**새 줄이 받는 값.** 줄이 놓인 묶음이 값을 정합니다(W-01의 표). 줄 컴포넌트가 아니라 묶음(하루 칸, 폴더 묶음, 기간 줄, 폴더 화면의 날짜 묶음)이 `{do_unit, do_date, folder_id}`를 내려 줍니다.

**긴 목록.** 오늘 탭은 날짜 창(오늘 앞뒤 몇 주)만 그리고, 위아래로 밀면 창을 넓힙니다. 위쪽에 날짜를 끼워 넣을 때는 넣기 전후의 스크롤 높이 차이만큼 위치를 바로잡아 보던 줄이 튀지 않게 합니다(A-04). 화면 밖의 줄을 요소째 빼는 가상 목록은 처음에는 쓰지 않습니다. 시험판에서 300줄 전체를 다시 그리는 데 19~27ms였고, 가상 목록은 포커스가 있는 textarea를 화면 밖에서 없애는 위험이 있습니다. 실제 앱에서 느리면 그때 "커서가 있는 줄은 빼지 않는" 조건으로 넣습니다.

---

## 6. 계산으로 만드는 것

### 6-1. 오늘과 날짜 (D-08, OPEN 3번)

- `do_date`, `due_date`, `done_on`, 기록의 `day`는 시간대 없는 달력 날짜(`date`)입니다. `do_time`은 시간대 없는 시각이고, 뜻은 계정의 기본 시간대(`settings.timeZone`, 처음에는 `Asia/Seoul`)의 시각입니다.
- "오늘"은 기기의 날짜입니다(지금의 `programLocalDate()`를 이어 씀). 자정에 맞춘 타이머와 창이 다시 보일 때 다시 계산해 화면을 고칩니다.
- 날짜 계산은 모두 문자열 `YYYY-MM-DD`와 정오 기준 계산으로 하고 `Date`의 시간대 변환을 거치지 않습니다. 주의 첫날은 월요일입니다.

### 6-2. 밀린 일 (고정 규칙 11)

`overdue(task, today)`는 순수 함수이고 아무것도 저장하지 않습니다.

- 기간의 끝: day는 그날, week는 `do_date + 6`, month는 그 달 말일, year는 12월 31일.
- 밀림: `status = 'open'`이고 기간의 끝 `< today`. 밀린 날수 = `today − 기간의 끝`.
- 마감 지남: `status = 'open'`이고 `due_date < today`(하는 날이 남았어도). 목록 맨 위.
- 반복: 틀마다 "줄이 없는 가장 최근 지난 회차" 하나만, 다음 회차 날짜 `> today`일 때.
- 멈춘 가져온 폴더의 할 일은 뺍니다(L-06).
- 7일·3번·14일은 한 파일의 상수 세 개입니다(O-06).

밀린 일은 날짜를 바꾸지 않고 목록에만 모입니다. 날짜를 바꾸는 길은 사용자가 누르는 `task.move`뿐이고, 서버와 기기 어디에도 저절로 날짜를 옮기는 코드가 없습니다.

`task.move`가 흔적을 남기는 규칙(O-07): 옮기기 전 기간이 이미 시작했으면(`do_date <= today`) 원래 날의 날짜별 기록에 `moved_to`를 적고 `postpone_count`를 하나 올립니다. 기간의 끝이 지났으면 `late_days`도 적습니다. 앞날의 계획을 미리 바꾼 것(`do_date > today`)은 아무것도 남기지 않습니다. `first_date`는 처음 날짜가 붙을 때 한 번 적습니다.

(검토 반영 11/18) 여기의 `today`는 **작업에 실려 온 기기의 오늘**입니다(3-3). 서버 시계로 정하지 않습니다. 날짜 없음이나 주·달로 옮긴 것은 `moved_to`만으로 적을 수 없어서 `moved_unit`을 함께 적습니다. 되돌리기는 `undoOf`로 이 흔적과 횟수를 거꾸로 합니다.

### 6-3. 찾기 (S-03)

- 찾기는 기기에서 합니다. 모든 줄이 기기 저장소에 있으므로 서버 검색을 만들지 않습니다.
- 색인: 제목, 메모, 하위 할 일 제목, 폴더 이름을 NFC로 맞추고 소문자로 바꾼 뒤 한글 음절을 낱자(첫소리·가운뎃소리·받침)로 풀고, 겹받침은 둘로 풉니다. 음절이 시작하는 자리를 함께 기억합니다.
- 맞추기: 찾는 말도 같은 방법으로 풀어서, 대상의 **음절이 시작하는 자리에서부터** 낱자가 이어서 맞으면 결과입니다. "세탃"은 `ㅅㅔㅌㅏㄱㅅ`이 되고 "세탁소"(`ㅅㅔㅌㅏㄱㅅㅗ`)의 앞부분과 맞습니다. 받침으로 잠깐 붙은 자음이 다음 글자의 첫소리로 맞는 것이 이 풀기에서 저절로 나옵니다.
- 색인은 줄이 바뀔 때 그 줄만 다시 만듭니다. 지운 줄(복구함)은 색인에 넣지 않습니다.

### 6-4. 캘린더 파일 (E-03, T-06)

지금의 `LIB/output.ts`에서 글자 처리(줄 접기, 특수 글자 처리)와 `DESCRIPTION` 조립을 이어 쓰고, 아래는 새로 만듭니다. 브라우저에서 만들고 서버를 거치지 않습니다.

| 대상 | 일정 | 고정 식별 번호(UID) |
| --- | --- | --- |
| 날짜 있는 할 일, 시간 없음 | 하루 종일(`DTSTART;VALUE=DATE`, `DTEND` 다음 날) | `flowme-task-<taskId>@flowme` |
| 시간 있음 | 그 시각. 한국 시간을 UTC로 바꿔 `Z`로 적음(지금 코드와 같은 방식) | 위와 같음 |
| 주·달 단위 | 그 주(달) 전체에 걸친 하루 종일 일정, 폴더마다 하나로 묶음 | `flowme-span-<folderId 또는 none>-<w 또는 m>-<첫날>@flowme` |
| 반복 | 반복 일정 하나. `RRULE`에 끝(`UNTIL` 또는 `COUNT`) | `flowme-repeat-<repeatId>@flowme` |
| 마감일 | 그날 하루 종일 "마감: 제목"(명세 초안) | `flowme-due-<taskId>@flowme` |
| 날짜 없음 | 넣지 않음. 날짜를 지어내지 않음(고정 규칙 22) | |
| 공개 페이지에서 받는 파일 | 위와 같은 규칙 | `flowme-flow-<flowId>-<stepId>-<기준일>@flowme` |

- 다시 받았을 때 교체되도록 `SEQUENCE`(할 일의 `seq`)와 `DTSTAMP`를 넣습니다.
- 알람(OPEN 2번): 시간 있는 일정에 `VALARM` 10분 전, 마감 일정에 전날 저녁. 다만 캘린더 앱이 파일의 알람을 받아 주는지는 확인된 적이 없습니다(`RISKS.md` 9번).
- "매달 31일, 짧은 달은 말일"은 `RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1`로 적을 수 있지만 캘린더 앱이 받아 주는지 확인이 필요합니다. 안 되면 날짜를 풀어 적습니다(`RDATE`).
- 실제 캘린더 앱에서 확인하기 전에는 화면에 "된다"고 쓰지 않습니다(고정 규칙 23). 캘린더별 안내 문장은 설정 파일 한 곳에 "확인한 날짜"와 함께 두고, 확인 날짜가 없는 문장은 화면에 나오지 않게 합니다.

### 6-5. 공개 페이지와 가져오기 (T)

- **읽기**: `GET /f/<flowId>`가 굳은 판만 서버에서 그려 보냅니다. 로그인도 가입 권유도 없습니다(고정 규칙 20).
- **기준일**: 날짜 계산은 브라우저에서만 합니다. 기준일은 요청 본문, 주소, 기록 어디에도 넣지 않고 localStorage `flowme:take:<flowId>`에 `{anchor, range, past, at}`으로 둡니다(고정 규칙 21). 캘린더 파일과 메모 글도 브라우저에서 만듭니다. 확인: 개발 QA에서 가져가기를 끝까지 하는 동안의 모든 요청을 기록해 기준일 글자가 없는지 봅니다.
- **날짜 계산**: `stepDate(step, anchor)`. 단위가 day면 기준일 + n일(지금의 `resolveProgramItemDate`와 같은 달력 계산), week·month면 기준일이 든 주·달에서 n만큼 옮긴 주·달. 지난 단계 처리(T-05)는 계산 결과 위에 얹는 순수 함수입니다.
- **FlowMe로 가져오기**: 가입·로그인 뒤 localStorage의 값을 읽어 가져오기 창을 채우고, "가져오기"를 누를 때 `import.create` 묶음 하나를 보냅니다: 폴더, 연결 줄, 할 일들(계산된 날짜, `origin`), 반복 틀. 한 묶음이라 반만 들어오는 일이 없습니다. 보낸 뒤 localStorage 값을 지웁니다.
- **되돌리기**(T-13): 직후에는 ↶가 묶음 전체를 지웁니다. 나중의 "가져오기 되돌리기"는 `import.undo`이고, 서버가 "만든 뒤 한 번도 바뀌지 않은 할 일"(줄의 `seq`가 가져온 때 그대로)만 `delete_batch`를 붙여 복구함으로 보냅니다.
- **기준일 바꾸기**(L-03): 끝내지 않았고 `moved_by_hand`가 아닌 할 일만 `origin.offset`으로 다시 계산합니다. 지난 날이 되면 오늘에 놓습니다. 한 묶음으로 보냅니다.
- **기준일 뒤로 못 옮김**(L-05): 날짜 고르기와 끌기에서 기기가 막고, 서버도 `task.move`에서 `origin.import_id`가 있는 할 일의 날짜가 연결의 `anchor_date`(마지막 날이 기준인 Flow일 때)를 넘으면 거절합니다.

### 6-6. 되돌리기와 복구함 (고정 규칙 8)

- **↶**: 이 기기의 명령 기록 한 줄입니다. 명령 하나 = 작업 묶음 하나 + 그것을 되돌리는 작업 묶음. 제목 치기는 줄에 머문 동안을 한 명령으로 묶습니다. ↶를 누르면 되돌리는 묶음을 보통 작업처럼 보냅니다. 그래서 다른 기기에도 되돌린 결과가 가고, 명령 종류마다 기록이 따로 갈리지 않습니다(W-15). 다른 기기에서 온 변경은 기록에 넣지 않습니다. 되돌리려는 줄을 다른 기기가 그사이 바꿨으면 3-4의 규칙을 탑니다.
- **복구함**: 지우기는 `deleted_at`을 찍는 것입니다. 할 일을 지우면 하위 할 일과 날짜별 기록은 그대로 두고(위 할 일이 지워졌으면 함께 안 보임) 같은 `delete_batch`로 묶습니다. 되살리면 원래 날짜·폴더로 돌아가고, 폴더가 없어졌으면 폴더 없이 돌아갑니다. 폴더를 지울 때 "할 일도 같이"를 고르면 폴더와 할 일이 같은 `delete_batch`입니다(OPEN 7번).
- **완전히 지우기**: `deleted_at`이 30일을 넘은 줄을 `flowme_tu_pull_v1`이 그 계정에 한해 정리합니다. 정해진 시각에 도는 장치가 없어서 "읽을 때 정리"로 합니다.
- **(검토 반영 11/18) 완전히 지우기는 1단계에 만들지 않고, 만들 때 아래를 지킵니다.** 처음 글대로면 두 가지가 생깁니다. (1) 30일 넘게 꺼져 있던 기기는 "지워졌다"는 줄을 받기 전에 그 줄이 서버에서 없어지므로, 그 기기에는 지운 할 일이 계속 살아 있습니다. (2) 위 할 일만 없어지고 하위 할 일은 가리킬 곳 없이 남습니다. 그래서: 정리는 `pull`이 아니라 따로 둔 쓰기 함수(복구함을 만드는 3단계)에서 하고, 정리할 때 지운 줄의 가장 큰 차례 번호를 `tu_accounts_v1.purge_floor`에 적습니다. 커서가 그보다 작은 기기는 처음부터 다시 받습니다(4-4). 위 할 일을 완전히 지우면 하위 할 일과 그 기록도 함께 지웁니다(외래 키의 `on delete cascade`). 보내지 못한 작업이 남은 기기가 완전히 지워진 줄을 고치려 하면 서버는 그 명령을 거절하고, 기기는 그 글을 보류 자리에 남깁니다.
- (검토 반영 11/18) 줄 합치기에서 없어지는 아랫줄, ↶로 되돌린 새 줄도 `deleted_at`입니다(바로 없애지 않음). 복구함 화면(3단계)에서 이런 줄을 어떻게 보일지는 그때 정합니다.
- **폴더로 만들기, 여러 줄 지우기, 가져오기 되돌리기**: 모두 한 묶음이고, 되돌리는 묶음이 있으며, 지워지는 것은 복구함으로 갑니다.
- **계정 지우기**만 예외입니다(8절).

---

## 7. 고정 규칙이 지켜지는 방법

| 규칙 | 지키는 장치 |
| --- | --- |
| 1 치는 동안 줄을 다시 만들지 않음 | 줄마다 React가 값을 쥐지 않는 textarea. 치는 동안 저장소 제목을 바꾸지 않고, 키는 할 일 번호(5절). 개발 QA에 "150번째 줄에서 치는 동안 그 줄 요소가 같은 것인지" 자동 확인 |
| 2 조합 중 엔터·지우기를 가로채지 않음 | `isComposing`/229면 무시, 줄바꿈 글자 안전망(5절) |
| 3 버튼은 속성만 바꿈 | 버튼이 포커스를 빼앗지 않고 속성 작업만 만듦. 제목 빈 줄은 저장하지 않음(5절) |
| 4 다른 기기 변경이 치는 줄을 안 바꿈 | 커서가 있는 줄의 변경은 "기다리는 변경"에 보관(4-4) |
| 5 핵심 동작은 누르기와 메뉴로 됨 | 끌기·밀기는 `task.move` 같은 작업을 부르는 다른 입구일 뿐. 작업 종류에 "끌기 전용"이 없음. 화면 검토 항목 |
| 6 기기에 먼저 남김 | 치는 줄은 입력마다 localStorage, 나머지는 IndexedDB `rows`+`outbox`를 한 거래로(4-2). 서버 거절·연결 끊김에도 `outbox`와 화면은 그대로 |
| 7 저장 안 된 것이 있으면 "저장됨"을 안 보임 | 표시를 `outbox`·치는 줄·충돌·저장소 오류에서 한 함수로 계산(4-3) |
| 8 되돌리기·복구 없이 없어지는 것 없음 | 지우기는 `deleted_at`, 묶음 지우기는 `delete_batch`, 서버에 "바로 없애는" 작업이 없음. 30일 뒤 정리만 예외(6-6) |
| 9 고르기 전에는 어느 쪽도 안 지움 | 묻는 묶음은 줄 값과 `tu_conflicts_v1.other`에 둘 다 보관(3-4) |
| 10 옮겨도 같은 할 일 | 옮기기·이어 하기·폴더 바꾸기는 같은 줄의 칸을 바꾸는 작업. 번호가 새로 생기는 작업은 복사·나누기·떼어 내기뿐(2절) |
| 11 밀린 일을 저절로 안 옮김 | 밀린 일은 계산. 날짜를 바꾸는 코드는 사용자 작업 `task.move`뿐(6-2) |
| 12 지난 반복 회차는 안 바뀜 | 끝낸 회차에 `title_snapshot`, "이번부터"는 틀 나누기, 틀 지우기는 회차 줄을 안 지움, "모든 일정" 작업 없음(2-3) |
| 13 회차를 미리 안 만들고 놓친 회차를 안 쌓음 | 손댄 회차만 저장, 나머지는 범위 계산. 놓친 회차는 틀마다 하나만 계산(2-3, 6-2) |
| 14 옮기기는 사용자가 누를 때만 | 옮기기를 부르는 곳은 미리 보기 화면의 버튼 하나. 서버 함수는 그 요청의 미리 보기 지문이 맞아야 실행(`MIGRATION-TECH.md` 5절) |
| 15 전부 아니면 전무 | 옮기기 전체가 DB 함수 하나 = 거래 하나. 점검이 틀리면 예외로 전부 되돌림 |
| 16 원문은 읽기만 | 옮기기는 `flowme_alpha_accounts`를 읽기만 하고, 옮긴 뒤에는 트리거가 쓰기를 막음. 굳힌 원문은 `tu_migrations_v1.snapshot`에 따로 |
| 17 모든 줄이 어디로 갔는지 기록 | `tu_migration_ledger_v1`에 (문서, 줄 번호)마다 한 줄. 줄 수가 원문과 같아야 끝남. 못 정한 줄은 `tu_review_items_v1`에 글자 그대로 |
| 18 모르는 값을 지어내지 않음 | `done_on`, `first_date`, `do_date`가 비어 있을 수 있음. 옮기기 함수에 "오늘"을 넣어 주지 않음(시계를 못 봄) |
| 19 옮긴 계정에 옛 형식 저장 거절 | `flowme_alpha_accounts`의 `BEFORE UPDATE` 트리거 + 서버 코드의 사전 확인(3-2) |
| 20 로그인 없이 읽고 가져감 | `/f/<flowId>`와 anon용 읽기 함수(굳은 판만). 가입 화면은 FlowMe로 가져오기에서만 |
| 21 기준일은 기기를 안 떠남 | 계산·파일·메모 글 모두 브라우저에서. 기준일은 localStorage에만. 요청 기록으로 확인(6-5) |
| 22 날짜를 지어내지 않음 | 캘린더 파일 만들기가 `do_unit = 'none'`을 건너뜀. 주·달 단위는 기간 일정으로만 |
| 23 확인 전에는 "된다"고 안 씀 | 캘린더별 안내 문장에 확인 날짜 칸. 없으면 화면에 안 나옴(6-4) |
| 24 가짜 숫자 없음 | 판에 별점·횟수 칸을 두지 않음. 횟수는 실제로 세는 표가 생길 때까지 화면에 자리만 |
| 25 원본과 공개 판은 안 바뀜 | 굳은 판의 수정을 서버가 거절. 가져온 것은 내 표의 줄. 옮기기는 공개 저장소를 안 건드림 |
| 26 출처 확인 전 공개 안 함 | 공개 함수가 `source.kind`와 확인 표시가 없으면 거절. 판을 뽑을 때 개인 값은 넣지 않음(2-4) |
| 27 출처·원문 링크가 따라감 | 판의 `source`와 단계의 `source_url`이 캘린더 파일 `DESCRIPTION`, 메모 글, 가져온 폴더의 `flow_ref`에 들어감 |
| 28 문서·시험 자료에 실제 데이터 없음 | 합성 자료만 저장소에. 사용자 사본 시험은 개수만 보고(`MIGRATION-TECH.md` 9절) |
| 29 DB·실제 글·공개 주소·새 권한은 따로 승인 | 8절의 승인 목록 |
| 30 화면 변경은 기획·화면 초안 먼저 | 이 설계는 화면 초안(쓰기 19판, 공개 3판)에 있는 것만 다룸. 충돌의 "둘 다 남기기"처럼 초안에 없는 것은 총괄 확인으로 표시 |

**검토 반영 11/18 — 장치가 모자랐던 규칙.** 위 표의 장치만으로는 아래 규칙이 지켜지지 않아 본문을 고쳤습니다.

| 규칙 | 처음 글의 빈틈 | 더한 장치 |
| --- | --- | --- |
| 1, 3 | 쓰는 줄의 날짜·폴더를 버튼으로 바꾸면 줄이 다른 칸으로 가면서 요소가 새로 만들어짐 | 커서가 있는 동안 자리 고정(5절) |
| 2 | 줄바꿈 안전망이 조합 중에 값을 고침 | `compositionend` 뒤로 미룸(5절) |
| 4 | 위 할 일이 옮겨지면 치던 하위 할 일이 새로 만들어짐. 커서 없는 줄의 변경은 화면에 안 나옴 | 위 할 일까지 기다리는 변경, textarea 값 직접 맞추기(4-4) |
| 6 | "치던 줄" 한 칸이 다음 줄에 덮임. 시각 비교로 친 글을 버림. 탭 둘에서 커서만 앞서감 | 줄 번호별 표와 IndexedDB 완료 뒤 비우기, 시각 비교 없이 되살리기, 한 거래 규칙, 탭 잠금(4-2) |
| 6, 7 | 거절된 작업 하나가 뒤의 저장을 모두 막음 | 명령 단위 거절과 보류 자리(3-3, 4-3) |
| 8 | 30일 정리 뒤 오래 꺼져 있던 기기에 지운 줄이 남음. 하위 할 일이 가리킬 곳 없이 남음 | `purge_floor`, 함께 지우기(6-6) |
| 9 | 충돌 줄이 계속 쌓임. 진 쪽 화면에서 친 글이 서버 값으로 덮임 | 열린 충돌 하나, 진 쪽은 자기 글을 그대로 보임(3-4) |
| 10 | 한 기기에서 이어 고친 것이 충돌로 읽힘. 되돌린 옮기기가 미룬 횟수를 늘림 | 기기 번호 판단(3-4), `undoOf`(3-3) |
| 11 | 미룬 흔적을 남길지 정하는 "오늘"이 서버 시계(UTC) | 기기의 오늘을 작업에 실음(3-3, 6-2) |
| 19 | 다시 옮긴 뒤 옛 세대의 작업이 새 줄에 적용됨 | `epoch`(3-2) |

---

## 8. 지금 코드에서 남기는 것과 바꾸는 것

**남겨서 쓰는 것**
- 모델(`text-model.cjs`)의 `parseDocument`, `tasks`, `validate`: 옮기기, 미리 보기, 왕복 점검, 예전 글 화면에서 씁니다. 고치지 않습니다.
- `repeat-line.ts`의 반복 글 읽기와 날짜 계산: 옮기기에서, 그리고 새 반복 계산의 시험 기준으로.
- `execution.ts`의 `programLocalDate`, 주 계산, `due-date.ts`.
- `output.ts`의 캘린더 파일 글자 처리, `publication-anchor.ts`의 기준일 계산, `private-space.ts`의 `resolveProgramItemDate`.
- 서버의 로그인·서명 길(`command-handler.ts`의 뼈대, `command-proof.ts`), `alpha-auth/`, 버전 확인(`alpha-version.ts`).
- 옛 화면 전체(`ProgramSpace`, `ProgramTextEditor`, 저장 길): 옮기지 않은 계정과 돌아가기 2주 동안 그대로 둡니다. 2주가 끝나면 쓰기를 닫고 읽기·내보내기·옮기기만 남깁니다(OPEN 5번).
- 백업(`alpha-preservation/`): 계정 덩어리의 백업으로 계속 씁니다. 새 표는 여기에 들어 있지 않으므로 새 백업이 필요합니다(`RISKS.md` 4번).

**새로 만드는 것(옛 것을 대신함)**

| 지금 | 새 구조 |
| --- | --- |
| 글 편집기(`ProgramTextEditor.tsx`, `text-editor.cjs`) | 줄마다 textarea 편집기(5절) |
| `text` 전체 저장, 계정 번호 하나 | 작업 묶음, 차례 번호, 칸 묶음 충돌(3절) |
| sessionStorage 계정 사본, 보관 줄 | IndexedDB `rows`/`outbox` + 치는 줄 localStorage(4-2) |
| 문서별 3방향 합치기(`text-merge.ts`) | 필요 없음(칸 묶음 단위) |
| `timelineOrders` | `sort_key` |
| 기기에만 있던 옮긴 흔적(`task-move-trace.ts`) | `tu_day_records_v1` |
| 이어 쓰기 `[>]`(`continuation.ts`) | 같은 할 일의 날짜별 기록 |
| 반복 = 한 줄의 날짜 넘기기 | 틀 + 손댄 회차 |
| `space.copies`(Flow마다 하나) | `tu_flow_imports_v1`(여러 번 가능) |
| 공개 저장소 jsonb 한 덩어리 | `tu_flows_v1`, `tu_flow_versions_v1`(옛 저장소는 그대로 둠) |
| 문서 휴지통·보관 | 복구함(`deleted_at`) |
| 20초마다 계정 전체 다시 읽기 | 바뀐 줄만 읽기 |
| 글 찾기(부분 글자 맞추기) | 낱자 첫머리 맞추기(6-3) |

---

## 9. 뒤 묶음을 위해 지금 열어 두는 자리

| 뒤 묶음 | 지금 모델이 주는 것 | 뒤에서 더할 것 |
| --- | --- | --- |
| 구글 캘린더로 보내기 | 할 일 번호가 안 바뀜. 주·달 묶음과 반복의 고정 식별 번호 규칙이 캘린더 파일과 같음(6-4). 줄마다 `seq`와 칸 묶음별 고친 시각 | 표 `tu_external_links_v1(owner_id, kind, local_key, provider, calendar_id, event_id, etag, remote_updated_at, pushed_seq)`. 할 일 표는 고치지 않음 |
| 양방향 | 충돌이 칸 묶음 단위(3-4). 구글 쪽 변경을 기기 하나의 작업으로 넣으면 같은 규칙 | 구글 변경 읽기와 `deviceId = 'google'` 작업 만들기 |
| 약속을 회색 줄로 보기 | 하루 칸은 "할 일 줄"과 "그 밖의 줄"을 따로 받게 만듦. 밀린 일·알림·찾기·진행 계산은 `tu_tasks_v1`만 읽음 | 약속 읽기와 그리기 |
| 연결 끊을 때 무엇을 보냈는지 | 위 연결 표에 남음 | |
| 공개 Flow의 비용·준비물·사진 | 판과 단계에 `ext jsonb`. 단계 칸 목록을 DB 제약으로 닫지 않음 | 칸 정의, 사진 저장 자리(DB 변경 승인) |
| 가져간 사람의 개인 기록 | 할 일의 `values jsonb`. 공개 표와 다른 표라 섞이지 않음 | 화면 |
| 글·URL로 만든 초안 | 폴더의 `source jsonb {kind, url, checked}`. 공개 함수가 이 값을 확인 | 붙여 넣은 원문을 담을 표 `tu_folder_sources_v1`(길 수 있어 폴더 줄에 넣지 않음), AI 호출 |
| 직접 보내는 알림 | 알림 계산이 순수 함수(무엇을 언제 알릴지), 설정은 `tu_accounts_v1.settings` | 서비스 워커, 구독 표, 정해진 시각에 보내는 장치(새 권한 승인) |
| 원본이 고쳐졌을 때 알리기 | 연결의 `flow_ref`에 판 번호 | 비교와 화면 |

---

## 10. 개발 순서

DB를 고치는 단계 앞에는 승인이 있습니다(`MIGRATION-TECH.md` 10절). 단계마다 그 단계가 건드린 것만 확인하고, 실제 휴대폰 확인이 필요한 것은 따로 적습니다.

### 1단계 — 매일 쓸 수 있는 가장 작은 한 바퀴

**만드는 것**: 새 표 가운데 `tu_accounts_v1`, `tu_tasks_v1`, `tu_day_records_v1`, `tu_folders_v1`, `tu_ops_v1`, `tu_conflicts_v1`과 `open`/`pull`/`apply`/`lookup` 함수. 기기 저장소와 보내기. 오늘 탭 하나(휴대폰 배치): 날짜가 이어지는 목록, 줄 쓰기(엔터, 가운데 엔터, 지우기, 조합 처리), 끝냄, 하위 할 일, 메모, 버튼 줄의 "폴더"와 "하는 날"(날짜 고르기의 날·날짜 없음만), "…"의 옮기기와 지우기(되돌리기 토스트), ↶, 저장 표시 다섯 가지 가운데 저장됨·저장 중·연결 끊김·저장 못 함.

**쓰는 사람**: 새 구조 전용 시험 계정(빈 계정에서 시작). 사용자가 휴대폰에서 매일 써 볼 수 있습니다. 사용자의 본 계정은 4단계까지 옛 화면 그대로입니다.

**끝난 기준(관찰할 수 있는 것)**
1. 휴대폰에서 오늘 자리 빈 줄에 한글로 쓰고 엔터 → 닫았다 열어도, 다른 기기에서 열어도 같은 줄이 있다.
2. 비행기 모드에서 세 줄을 쓰고 앱을 닫았다 연 뒤 연결하면 서버에 세 줄이 있다.
3. 조합 중 엔터 20번 시험(W-04)과 300줄에서 치기(W-05)가 실제 앱에서 통과한다.

**같이 시작하는 것(화면과 무관)**: 옮기기 계산 함수 `planMigration`과 합성 자료 시험. 1단계의 표 모양이 실제 글을 담을 수 있는지 일찍 드러납니다.

**검토 반영 11/18 — 1단계에서 정한 것.**
- **시험 계정이 쓰는 길.** `apply`는 상태가 `moved`인 계정만 받는데 1단계에는 옮기기 함수가 없습니다. 총괄이 시험 계정의 `tu_accounts_v1` 줄을 `state = 'moved'`, `migration_id` 없음으로 한 번 넣습니다(`tasks.md` 사전 준비). "옮긴 계정"과 "새 구조에서 시작한 계정"은 `migration_id`가 있는지로 가릅니다. `open`은 줄을 만들지 않으므로 다른 계정이 새 주소를 열어도 표에 아무것도 생기지 않고, `apply`는 `not-enabled`로 거절합니다.
- **기존 사용자에게 바뀌는 것이 없게.** 새 화면은 새 주소(`/alpha/tu`)와 새 API(`/api/alpha/tasks`)에만 있습니다. 서버 환경 값 `FLOWME_ALPHA_TU`가 `enabled`가 아니면 둘 다 404입니다. `/alpha`의 화면, `AlphaAuthPanel`, `AlphaWorkspace`, `LIB/` 아래 파일은 1단계에서 한 글자도 고치지 않습니다. 새 화면은 지금의 로그인(같은 주소의 저장된 세션)을 읽기만 하고, 로그인되어 있지 않으면 `/alpha`로 가는 링크를 보입니다.
- **1단계에 넣는 것 하나 더**: 가장 작은 충돌 고르기(3-4). **넣지 않는 것**: 완전히 지우기(6-6), 진행률·이어 하기 기록 쓰기(날짜별 기록은 옮기기의 흔적으로만 생김).
- 저장 표시는 1단계에도 다섯 가지를 모두 계산합니다. 충돌이 실제로 생기기 때문입니다.
- **아직 정하지 않은 것 둘**(`REVIEW.md` 열린 것 9·10번): 1단계에서 "날짜 없음"으로 옮긴 일을 볼 자리가 없습니다(추천: 맨 위 "그 밖" 버튼 하나만 당김). 그리고 11/18 승인은 "합성 시험 계정으로만"이므로, 위의 "사용자가 매일 써 볼 수 있습니다"는 지어낸 할 일로 써 본다는 뜻으로 읽습니다. 실제 일정을 쓰는 것은 따로 정합니다.

### 2단계 — 쓰기 완성과 두 화면
폴더 화면과 폴더 탭, 캘린더 달 보기, 기간 단위(주·달·년)와 맨 위 버튼 줄, 마감일, 복사, 놓을 자리 고르기, 끌기, 옆으로 밀기, 여러 줄 고르기, 폴더로 만들기, 진행률과 이어 하기 기록, 안 하기, 충돌 창("다른 기기에서 고침"), 태블릿·PC 배치.

### 3단계 — 날마다 쓰는 데 필요한 나머지
밀린 일(계산과 화면), 반복(틀·회차·나누기), 찾기, 끝낸 일 보기, 복구함, 캘린더 년 보기, 그날의 메모 보기·고치기, 알림 설정 화면과 계산(보내기는 없음), 제목 추천(W-18, 뒤로 미뤄도 됨).

### 4단계 — 기존 글 옮기기
미리 보기 화면, 두 질문, 확인할 것, 예전 글, 옛 화면으로 돌아가기, 옛 형식 저장 막기. 예행연습(합성 → 사용자 글 사본) → 사용자 계정 옮기기. 이 단계부터 사용자의 본 계정이 새 화면을 씁니다. 사용자 계정에는 반복·Flow가 0개라 1~3단계 범위로 지금 쓰는 것을 모두 담습니다.

### 5단계 — 내보내기
글로 내보내기, 캘린더 파일(실제 캘린더 앱 확인 포함), 예전 글 내보내기, 새 표를 담는 백업.

### 6단계 — Flow
Flow로 내기(초안·공개·다시 내기), 공개 페이지와 가져가기(캘린더 파일·메모·FlowMe), 가입 전 고른 것 이어받기, 가져온 Flow(다음 한 줄, 기준일 바꾸기, 겹침 묻기, 멈춤, 한 번 더). 공개 주소를 여는 승인과 보안 확인이 앞에 있습니다.
- 4단계와 6단계 사이에 옮긴 계정은 Flow를 새로 낼 수 없습니다. 사용자 계정에 공개한 Flow가 0개라 받아들일 만하다고 봤습니다. 총괄이 다르게 보면 6단계를 4단계 앞으로 옮깁니다.

### 7단계 — 마무리
계정 지우기, 돌아가기 2주가 끝난 뒤 옮기지 않은 계정의 옛 화면 쓰기 닫기, 작업 기록 정리 규칙, 다른 기기·키보드(Gboard, 아이폰, 태블릿) 확인에서 나온 수정.

---

## Files (바뀔 자리, 개발 때 다시 정함)

| 자리 | 맡는 일 |
| --- | --- |
| `supabase/migrations/<날짜>_flowme_tu_core_v1.sql` (새 파일) | 3-1의 표, RPC, 트리거. 승인 뒤에만 |
| `lib/flow/task-unit/model/` (새 폴더) | 엔티티 타입, 작업 종류, 충돌 규칙의 순수 함수, `sort_key` |
| `lib/flow/task-unit/compute/` | 밀린 일, 반복 회차, 날짜, 찾기 색인, 캘린더 파일, 가져오기 날짜 |
| `lib/flow/task-unit/store/` | 메모리 저장소, IndexedDB, `outbox`, 보내기, 저장 표시, 되돌리기 |
| `lib/flow/task-unit/server/` | `/api/alpha/tasks`, `/api/alpha/migration`, `/api/alpha/flows` 처리(지금 `alpha-server/`의 뼈대를 따름) |
| `lib/flow/task-unit/migration/` | `planMigration`, 점검, 대응 기록(`MIGRATION-TECH.md`) |
| `components/flow/task-unit/` | 오늘·캘린더·폴더 화면, 줄 편집기, 창 |
| `app/api/alpha/tasks/route.ts` 등 | 새 주소 |
| `app/f/[flowId]/page.tsx`, `middleware.ts` | 공개 페이지와 허용 주소(승인 뒤) |
| `components/flow/integrated-poc/AlphaWorkspace.tsx` 근처 | 계정 상태(`legacy`/`moved`)에 따라 옛 화면과 새 화면을 가르는 한 곳. 옛 화면에 "옮기기" 카드와 `moved` 안내 |
| `lib/flow/integrated-poc/**` | 고치지 않고 불러 씀. 옛 화면 코드는 그대로 |

## Sequence

1. 이 설계와 `MIGRATION-TECH.md`를 총괄이 검토하고, 반대 검토를 한 번 받는다.
2. 작업 나누기(`tasks.md`)와 승인 목록 정리. 시험용 DB를 어디에 둘지 정한다(`RISKS.md` 1번).
3. 10절의 1단계 → 7단계.
4. 단계마다: 순수 함수 시험 → 합성 서버 시험 → 실제 휴대폰 확인 → 기록.

## Risk Controls

- 범위를 넓히지 않기: 작업 종류와 표는 `spec.md`의 요구사항 번호에 걸린 것만 둡니다. 뒤 묶음은 9절의 "자리"만 둡니다.
- 사용자 글 보호: 계정 덩어리를 고치는 코드를 만들지 않습니다. 옮기기는 읽기만 하고, 옛 화면으로 돌아가기는 상태 값만 바꿉니다.
- 운영 보호: 새 표와 함수는 기존 표·함수를 바꾸지 않고 옆에 더합니다. 기존 것을 건드리는 것은 `flowme_alpha_accounts`의 트리거 하나이고, 옮긴 계정이 없으면 아무 일도 하지 않습니다.
- 위험과 가장 싼 확인은 `RISKS.md`에 있습니다.
