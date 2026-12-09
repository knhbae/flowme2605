# 일정 줄 2단계 설계 메모 (12/9)

근거: 12/9 사용자 승인 시안 `ux-eval/core-row` v3.3의 일정 표시 X, DECISIONS-NOW 12/9 항목, 브리프 `dev-core-row-20261209.md` 2단계.
이 메모와 같은 폴더의 SQL 초안 세 개(본 파일, rollback, verify)까지가 이번 범위다. 운영 DB 적용과 화면 구현은 하지 않았다.

## 1. 규칙 (시안 그대로)

- 일정에는 끝냄 동그라미가 없고 밀리지 않는다. 어디든 놓일 수 있다(최상위, 하위, 폴더 안).
- 날짜 없는 일정은 소제목이다. 그 아래 줄은 소제목의 하위 할 일로 둔다(지금 부모·하위 구조 그대로).
- 표시: 16px 두 색 달력(윗띠 #5b34a3, 몸 #efe7fb)이 동그라미 자리에 오고, [언제] 알약은 연보라(#efe7fb / #5b34a3).
- 반복 일정은 날이 지나면 스스로 다음 회차로 넘어간다(놓친 반복으로 남지 않는다). 알림을 걸 수 있다.
- 여러 날 일정은 시작일과 끝일이 있다. 알약은 '12/24–12/27'.
- 부모를 일찍 끝내도 앞으로 올 하위 일정은 남는다. 부모를 지우면 '일정은 남기기 / 모두 지우기'를 묻는다.
- 오늘 화면: 하루 종일 일정은 맨 위 보라 띠에 모으고, 시각 있는 일정은 자기 폴더 맨 위에 시각 순으로 둔다.
  지나간 일정은 그날은 흐리게, 다음 날에는 '지난 날'로 간다.
- 할 일 ↔ 일정 바꾸기는 언제 창 맨 아래 스위치. 바꾸면 되돌리기 띠가 뜬다. ⋯ 메뉴에 '안에 줄 추가'.

## 2. 데이터

새 칸, 새 표, 행 변환은 없다. `tu_tasks_v1.ext`(jsonb, not null, 기본 `{}`)에 표시 하나를 더한다.
하는 중(`ext.ongoing`, 12/1~12/2)과 같은 길이라 기존 쓰기 함수가 이 표시를 지우지 않는다. 기존 함수는 ext를 쓰지 않거나 `||`로 합친다.

| 값 | 뜻 |
|---|---|
| 없음 | 지금과 같은 할 일 |
| `{"v":1}` | 일정. `do_date` 있으면 그날(시각은 `do_time`), `do_unit='none'`이면 소제목 |
| `{"v":1,"end":"YYYY-MM-DD"}` | 여러 날 일정. 시작은 `do_date`(일 단위만), 끝은 `end` (시작보다 뒤, 366일 안) |

- 앱 쪽 읽기 `readEvent(ext)`는 위 모양이 아니면 `null`(할 일)로 읽는다. 서버 칸이 없거나 모양이 틀려도 지금 화면 그대로다.
- 끝냄 상태(`status`, `done_on`)는 바꾸지 않는다. 끝낸 할 일을 일정으로 바꿔도 끝낸 기록은 남고, 되돌리면 그대로 돌아온다.
- 이정표(`own_values.milestone`)와 일정은 같이 붙지 않는다. 이정표를 일정으로 바꾸려 하면 서버가 'shape'로 거절하고, 앱은 스위치를 감춘다.
- 반복 일정(2b): `tu_repeats_v1.ext.event = {"v":1}`. 회차에도 그대로 이어진다. 놓친 회차 계산에서 빠진다.

## 3. 서버 (초안 `20261210090000_flowme_tu_event_row_v1.draft.sql`)

1. `tu_event_valid_v1(jsonb, date)`: 2절의 모양 검사.
2. `tu_task_kind_op_v1(op, mark)`: 새 op `task.kind`.
   - set `{to:'event'|'task', end?}`, undo `{undoOf}`. `tu_task_ongoing_op_v1`과 같은 틀이다: 계정·세대 검사, 행 잠금, 영수증으로 되돌리기.
   - `groups.kind` 표식으로 다른 기기가 먼저 바꿨으면 `kept-other`.
   - 되돌리기는 그 사이 아무도 종류를 안 바꿨을 때만.
3. `tu_operation_internal_v1`: `task.ongoing` 갈래 바로 앞에 `task.kind` 갈래 한 개를 넣는다.
4. `tu_alarm_summary_v1`: 아침 요약 'overdue' 수에서 `ext ? 'event'` 행을 뺀다. 오늘 일정은 total과 첫 두 제목에 그대로 남는다.

3과 4는 기존 함수 본문의 정해진 자리(앵커)에 표식(`FLOWME-EVENT-ROW-BEGIN/END`)으로 감싼 조각만 넣는다.
12/7 alarm_wire와 같은 방식으로, md5 기준값이 다르면 멈춘다. rollback은 표식 사이만 지워 원래 md5로 돌아가는지 확인한다.
next md5는 로컬에서 계산해 초안 머리에 적었다. 리허설 DB에서 확인한 뒤 `FILL-AT-REHEARSAL` 자리에 넣어야 적용된다. 그 전에는 `flowme.event_row_rehearsal=on`이 아니면 초안이 스스로 멈춘다.

| 함수 | 기준 md5 | 적용 후 md5 (로컬 계산) |
|---|---|---|
| tu_operation_internal_v1 | df04b02ca482f8f34a9e7a9aa4360e64 | 78ca01d20e92d3b6d681de600662b191 |
| tu_alarm_summary_v1 | dd58e0e53aad55cfc37f7ebf010d3b0f | d5bc915e56702cfe5fe78dc8c2cd5532 |
| tu_event_valid_v1 (새) | 없음 | f8ceef5e41f848b348f058b8c3f93101 |
| tu_task_kind_op_v1 (새) | 없음 | c2364059ffbdea89f34e2a634865d14a |

서버가 일정의 끝냄을 막지는 않는다. 앱이 보내지 않으며, 수를 세는 곳(4절)이 일정의 상태를 보지 않기 때문이다.
막으면 옛 앱이 일정 줄의 동그라미를 눌렀을 때 저장 실패가 쌓인다. 그쪽이 더 위험하다.

### 3-2. 반복 일정 (2b, 이번 초안 밖)

`tu_dispatch_stage3`(기준 6904f43bf34e4d7805321f6cddec379c)에 같은 방식으로 `repeat.kind` 갈래를 넣는다.
놓친 회차·아침 요약 회차 수에서 `tu_repeats_v1.ext ? 'event'`를 뺀다.
1단계(할 일 한 줄)가 운영에서 문제없이 돈 뒤에 만든다.

### 3-3. 부모 지우기 '일정은 남기기'

서버 변경은 없다. 앱이 한 묶음(cmd) 안에서 앞으로 올 하위 일정마다 `task.set`(parent_id를 부모의 부모로, 순서 키 새로)을 보내고 그다음 부모를 지운다.
되돌리기도 묶음 하나로 돌아간다(기존 undo 묶음).
'모두 지우기'는 지금 지우기와 같다. 부모를 일찍 끝낼 때는 하위 일정을 건드리지 않는다. 끝냄은 하위를 같이 끝내지 않고, 일정은 끝냄 대상이 아니다.

## 4. 일정을 빼야 하는 판정 (앱, 3단계에서)

이정표가 이미 '확인하지 않는 줄'로 빠지는 자리와 같다. `model/task-base.ts`에 `noCheck(row)`(이정표 또는 일정) 하나를 만든다.
아래 자리는 그 하나를 보게 바꾼다(판정은 한 곳에서).

| 자리 | 일정일 때 |
|---|---|
| `model/task-base.ts` endsMilestone / milestoneFlag | `noCheck`로 합친다 |
| `store/create-store.ts` 끝냄 처리(이정표 갈래, 347행 근처) | 끝냄 op를 만들지 않는다 |
| `compute/overdue.ts` 밀림·마감 지남, `planMissedRepeats` | 넣지 않는다 |
| `today/TodayV14Parts.tsx`, `v14-view`, `D4Parts.tsx` 진행 수, 밀린 일 | 세지 않는다. '지난 날'로만 옮긴다 |
| `line/TuLine.tsx` 동그라미 → 두 색 달력, `RowWhen` tone `event`(연보라), 밀림 표시 없음 | |
| `today/LineMenu.tsx` | 끝냄·안 함 대신 '안에 줄 추가' |
| `today/MobileTimetable.tsx`, `PcTimePanel.tsx` | 시간표에는 보이되 끝냄 칸 없음 |
| `today/OngoingSection.tsx` | 하는 중으로 바꿀 수 없음 |
| `today/record/record-window.ts`, `sub-finish-entry.ts` | 기록·하위 끝냄 묻기 없음 |
| `today/TaskDetail.tsx`, `folders/UndatedView.tsx`, `folders/FolderV2Detail.tsx` | 같은 표시, 진행 % 없음 |
| `actions/commands.ts`, `flow/folder-to-flow.ts` | 일정은 Flow 단계 진행 수에 넣지 않는다 |
| `model/conflict.ts`, `wire.ts`, `ops.ts`, `store/outbox.ts`, `store/undo.ts` | `task.kind` op 모양, 로컬 결정, 되돌리기 (ongoing과 같은 자리) |

화면은 `EVENT_ROW` 상수 하나로 켠다(기본 꺼짐).
꺼져 있으면 `readEvent`가 `null`로 읽은 것과 같다. 켜도 서버 칸이 없으면 모든 줄이 `readEvent=null`이라 지금과 같다.
서버 함수가 아직 없을 때 `task.kind`를 보내면 디스패처가 모르는 op로 거절한다. 그래서 쓰기 스위치는 서버 적용 확인 뒤에 따로 켠다.
하는 중의 `writeOngoing` 2단 스위치와 같은 방식이다.

## 5. 기존 데이터 영향 0 확인

- 초안은 어떤 행도 고치지 않는다(DDL과 함수 본문만 바꾼다). 적용 직전에 `ext ? 'event'` 행이 0인지 막이로 확인한다.
- `…verify.sql`(읽기 전용)을 적용 직전·직후에 돌린다.
  1. 지문 네 개
  2. 일정 행 수 0
  3. 행 수, 최근 수정 시각, 내용 해시가 같은지
  4. 새 함수에 실행 권한이 없는지
  5. 테스트 계정의 아침 요약이 같은지
- 리허설 DB에서 다음 순서로 돌려, 두 번째 적용의 지문이 첫 번째와 같은지 본다.
  1. 적용
  2. verify
  3. rollback (기준 md5로 돌아오는지)
  4. 다시 적용
- 앱은 서버 칸이 없을 때 지금 그대로다(4절). 테스트에서 `ext` 없는 행, 모양이 틀린 `ext.event` 행, 이정표와 일정이 같이 붙은 행이 모두 할 일로 보이는지 확인한다.

## 6. 남은 질문

1. 마감 + 일정: 일정에는 마감이 없다고 보고 언제 창에서 마감 칸을 감춘다. 이미 마감이 있는 할 일을 일정으로 바꾸면 마감은 남겨 두고(되돌릴 때를 위해) 보이지만 않게 하는 쪽을 추천한다.
2. 아침 요약 글: 오늘 일정은 '오늘 할 일 N개'에 같이 센다(지금 total). '일정 N개'로 따로 말할지는 알림 r7에서 정한다.
3. 일정 알림의 기본값: 시각 있는 할 일과 같다(켜짐). 하루 종일 일정은 알림 없음.
