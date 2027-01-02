# Alpha 운영

## 운영·되돌리기 (12/23 한국 시각)

Vercel 운영판은 **`4f3baa20`**이다(1/2 17:18, dpl_E45XQ8qj…). 켜진 스위치는 FLOWME_ALPHA_TU_RULEFIX2, FLOWME_ALPHA_TU_RULEFIX2B, FLOWME_ALPHA_TU_REPEAT_ADD, FLOWME_ALPHA_TU_PARENT_WHEN, FLOWME_ALPHA_TU_FOLDER_MERGE, FLOWME_ALPHA_TU_REPEAT_RECORD, FLOWME_ALPHA_TU_REPEAT_LINK, FLOWME_ALPHA_TU_QUIET(값 row,today,touch,folder,rest,time,detail,sheet,pc,pcfolder,subdrag,pcrest,mid,timeword, 미리보기 계정만), FLOWME_ALPHA_TU_START_CAL(값 enabled, 모든 계정과 공개 페이지)다. FLOWME_ALPHA_TU_FLOW_LOOK과 FLOWME_ALPHA_TU_FLOW_WORDS도 enabled다. FLOWME_ALPHA_TU_NEW_FOR_ALL은 넣지 않았다(꺼짐). FLOWME_ALPHA_TU_DONE_DATE는 enabled다(미리보기 계정만). FLOWME_ALPHA_TU_MOVE_SHEET는 enabled다(미리보기 계정만). QUIET에 month, zoom을 더했다(12/28). DONE_CHOOSE, DONE_REPEAT, FINISH_DAY, STOP_HERE는 enabled다(12/28 06:45). VIDEO_NOTE, MEDMARK, FLOW_FIXES는 enabled, FLOWME_TU_TEXT_UNDO는 on이다(12/28 12:48). TEXT_UNDO는 다시 끄지 않는다. PC_FOUR, MENU_TIDY는 enabled다(12/28 16:26). FLOWME_ALPHA_TU_FINISH_ONE, FLOWME_ALPHA_TU_REVIEW는 enabled다(모든 계정, 12/28 19:07). FLOWME_ALPHA_TU_MY_REPEATS는 enabled다(12/28 22:36, 새 모양을 켠 미리보기 계정만). 12/29 int40: FLOWME_ALPHA_TU_TIDY, FLOWME_ALPHA_TU_FAMILY_ASK = enabled(새 모양 계정만). FLOWME_ALPHA_TU_TRAIN_TABLE은 넣지 않음. 12/29 int41: FLOWME_ALPHA_TU_LATE_TODAY, FLOWME_ALPHA_TU_BASE_SHIFT = enabled(새 모양 계정만). LATE_TODAY는 DB 함수 tu_late_today_v1()과 함께 켜고 끈다(함수는 모든 계정의 아침 알림 수에 닿음). 12/29 int42: 바뀐 스위치 없음. 12/29 int43: 바뀐 스위치 없음. MAKER_CREDIT, CONSENT_GATE, TAKEDOWN, TRAIN_TABLE은 넣지 않음(꺼짐). 12/29 int44: TRAIN_TABLE=enabled. 12/29 int45: REST_DAY, HELP=enabled. 12/30 19:40: FLOWME_ALPHA_TU_IMPORTANT=enabled(새 모양 계정만). 12/31 02:23: FLOWME_ALPHA_TU_PLACE, FLOWME_ALPHA_TU_REPEAT_DELETE, FLOWME_ALPHA_TU_FOLDER_THREE = enabled(새 모양 계정만). 12/31 11:10: FLOWME_ALPHA_TU_DAY_AMOUNT=enabled(지난날 양을 그날 양으로 적는 방식을 보여 줄지만 정함). 12/31 14:15: FLOWME_ALPHA_TU_PAUSE=enabled(잠시 멈추기와 나중에). DB의 tu_pause_on_v1()=true(멈춘 일을 알림에서 뺌). 1/1 00:30 int53: 바뀐 스위치 없음. 1/1 03:24 int54: 바뀐 스위치 없음. 1/1 07:34 int55: 바뀐 스위치 없음. 1/1 17:30 int56: 앱 스위치 없음, DB tu_restany_on_v1 켬. 1/1 22:23 int57: FLOWME_ALPHA_TU_WEEKPICK 켬. 1/2 02:48 int58: 켠 스위치 없음. DB tu_day_percent_on_v1()=false. 1/2 09:33 int59: 앱 스위치 없음. DB tu_new_look_v1()=true(새 계정만 새 모양으로 시작). 1/2 14:19 int60: 스위치와 DB 변경 없음. 1/2 17:18 int61: 스위치와 DB 변경 없음. 앱을 `1c13c09b`로 promote한다. DB와 스위치는 그대로. 더 앞 판은 아래 표를 본다. 규칙 2차 스위치만 끌 때는 dpl_BzyN4Q6i…(같은 커밋)를 promote한다. 환경변수는 그대로 남으므로 다음 배포 전에 값도 지운다. 앱만 직전 커밋으로 돌릴 때는 `23631c8f`(dpl_7DuMB1Q3…)를 promote하고 DB는 그대로 둔다. 표의 배포 ID는 앞부분만 적었다. 실행 전 `vercel ls`에서 전체 ID와 커밋을 대조한다.

| 배포 | 켠 기능 | 앱 복귀 대상 | DB와 중단 순서 |
|---|---|---|---|
| 1/2 17:18 `4f3baa20` | int61 | 앱을 `1c13c09b`로 promote, DB와 스위치 그대로 | int61: DB 변경 없음 |
| 1/2 14:19 `1c13c09b` | int60 | 앱을 `a55f279a`로 promote, DB와 스위치 그대로 | int60: DB 변경 없음 |
| 1/2 09:33 `a55f279a` | int59 | 앱을 `4841e315`로 promote, SQL은 그대로 | 20270102100000: tu_start_v1 고침, tu_new_look_v1 더함 |
| 1/2 02:48 `4841e315` | int58 | 앱을 `c306b903`으로 promote, SQL은 그대로 | 20270101150000, 20270101160000: 함수 넷 고침, 셋 더함 |
| 1/1 22:23 `c306b903` | int57 | 앱을 `128d82b0`로 promote, WEEKPICK 비움, SQL은 그대로 | 20270101140000: 함수 둘 고침 |
| 1/1 17:30 `128d82b0` | int56 | DB tu_restany_on_v1 false, 앱을 `ac0c8c5b`로 promote | 20270101120000: 함수 셋 고침, 스위치 함수 하나 더함 |
| 1/1 07:34 `ac0c8c5b` | int55 | 앱을 `999046e0`로 promote, 스위치와 DB는 그대로 | 바뀐 것 없음 |
| 1/1 03:24 `999046e0` | int54 | 앱을 `0fa384e7`로 promote, 스위치와 DB는 그대로 | 바뀐 것 없음 |
| 1/1 00:30 `0fa384e7` | int53 | 앱을 `8cd7e257`로 promote, 스위치와 DB는 그대로 | 바뀐 것 없음 |
| 12/31 14:15 `8cd7e257` | int52 | tu_pause_on_v1() false, FLOWME_ALPHA_TU_PAUSE를 비우고 앱을 `4444fb7e`로 promote, DB는 그대로 | 20261231090000(함수 여섯 고침, 여섯 더함, 표와 줄은 그대로)과 tu_pause_on_v1 켜기. 백업과 되돌리기 파일은 db-backups 20261231-pause |
| 12/31 11:10 `4444fb7e` | int51 | FLOWME_ALPHA_TU_DAY_AMOUNT를 비우고 앱을 `d7bfb1de`로 promote, DB는 그대로 | 20261230255000(함수 둘, 표와 줄은 그대로). 백업과 되돌리기 파일은 db-backups 20261231-int51 |
| 12/31 07:17 `d7bfb1de` | int50 | 앱을 `7f6941e4`로 promote, 스위치와 DB는 그대로 | 변경 없음 |
| 12/31 02:23 `7f6941e4` | int49 | 스위치 셋을 비우고 앱을 `4749b9be`로 promote, DB는 그대로 | 20261229220000, 20261229230000, 20261230240000, 20261230250000 적용(함수 16개 고침, 2개 추가) |
| 12/30 19:40 `4749b9be` | 중요 표시 켬 | 스위치 비우고 앱을 `e8b2b8d6`으로 promote, DB는 그대로 | 20261229170000 적용(함수 9개 고침, 1개 추가) |
| 12/30 19:03 `e8b2b8d6` | 안 함 모으기와 다시 하기, PC 시간표 머리, 저장하지 못한 글을 그 줄에, 누르기 고침 | 앱을 `70dde901`로 promote, DB는 그대로 | 변경 없음 |
| 12/30 07:16 `70dde901` | 폰 ＋ 이어 쓰기, 시간표 펼침 목록, 누르는 느낌, 폴더 뒤로, 두 기기 숫자 맞추기, 쓰다 만 기록 유지 | 앱을 `039528a5`로 promote, DB는 그대로 | 20261229190000 적용(함수 둘) |
| 12/29 19:11 `039528a5` | ＋ 끌어 쓰기, 하다 만 일의 지난 기록, 마감일 표시, 누른 날 기록, 날짜·기록 창 새 모양 | 앱을 `d4f9f46b`로 promote | 변경 없음(int46) |
| 12/29 12:27 `d4f9f46b` | 하다 남은 일 이어 가기, 시간표에 하는 중·하위, 네 기간, 끝낸 날, 도움말과 의견 | 앱을 `c51a7356`로 promote, SQL은 둠 | 20261229050000 적용(12/29 12:21, int45). 기록 db-backups/20261229-help |
| 12/29 08:53 `c51a7356` | 훈련표를 새 모양 계정에 켬, 같은 날 훈련 둘 | 앱을 `82848043`로 promote, SQL은 둠 | 20261229040000 적용(12/29 08:49, int44). 기록 db-backups/20261229-int44 |
| 12/29 07:53 `82848043` | 열기 전 준비(꺼 둠): 이름 표시, 동의, 신고와 내리기, 훈련표 놓친 날 | 앱을 `858aff14`로 promote, SQL은 둠 | 20261229010000, 20261229020000, 20261229030000 적용(12/29 07:45~07:48, int43). 기록 db-backups/20261229-int43 |
| 12/29 05:06 `858aff14` | 작은 고침 다섯, 여는 속도 | 앱을 `1beb2a60`으로 promote | 변경 없음(12/29 int42) |
| 12/29 04:17 `1beb2a60` | 마감 지난 일 오늘로, 함께 옮길 일, 여러 개 같은 창 | tu_late_today_v1을 false로, 모든 기기 '저장됨' 확인 뒤 앱을 `be261775`로 promote, SQL은 둠 | 20261228190000 훈련표 날짜, 20261228200000 매일 규칙 적용(12/29 04:12~04:18). db-backups/20261229-int41/APPLIED.md |
| 12/29 02:36 `be261775` | 화면 정리, 지우기·되돌리기 고침, 부탁하기 | 모든 기기 '저장됨' 확인 뒤 앱을 `0ff48452`로 promote, SQL은 둠 | 20261228120000 부탁하기 적용(12/29 02:31). db-backups/20261229-family-ask/APPLIED.md |
| 12/29 01:15 `0ff48452` | 매일 쓰는 길 고침(지난 일, 메모 찾기, 한 줄, 기준 날) | 앱을 `3526bce7`로 promote, SQL 없음 | 이번 판은 DB 변경 없음. 마지막은 20261228180000(저장 고침). db-backups/20261228-int37-soakfix/APPLIED.md |
| 12/28 22:36 `3526bce7` | 시간 정한 일, 이번은 안 함, 내 반복 | 앱을 `7be9c06f`로 promote, SQL 없음 | 이번 판은 DB 변경 없음. 마지막은 20261228180000(저장 고침). db-backups/20261228-int37-soakfix/APPLIED.md |
| 12/28 20:48 `7be9c06f` | 저장 고침(하루 메모, 두 기기, 되돌리기) | 앱을 먼저 `3b534f30`으로 promote, DB는 그대로 | 20261228180000(저장 고침) 적용. tu_apply_internal_v1 bf92017d…, 예상과 일치. db-backups/20261228-int37-soakfix/APPLIED.md |
| 12/28 19:07 `3b534f30` | 끝내기 규칙 하나, 좋아요와 글 리뷰, 빠른 시작 | 같은 앱에서 FINISH_ONE·REVIEW 끄고 다시 배포(`968ee929` promote 하지 않음) | 20261228150000(끝내기), 20261228160000(리뷰) 적용. 함수 md5 모두 예상과 일치. db-backups/20261228-int36-set/APPLIED.md |
| 12/28 16:26 `968ee929` | PC 네 가지, 짧아진 메뉴, 글 유실 수리 | `dd646cc5` (dpl_7WUghcrg…) promote | 20261228110000, 20261228140000(폴더로 바꾸기를 통째로)을 배포 직전에 이어서 적용. tu_apply_internal_v1 md5 a3dd2044 일치. db-backups/20261228-int35-set/APPLIED.md |
| 12/28 12:48 `dd646cc5` | 영상 노트, 고친 내용 보기, 날짜 표시, 두 기기 되살아남 수정 | `459e880c` (dpl_81kKtZ9v…) promote | 20261228090000(날짜 표시), 20261228100000(두 기기 되돌리기)을 배포 직전에 적용. 함수 9개 md5 일치. db-backups/20261228-int34-set/APPLIED.md |
| 12/28 06:19 `459e880c` | 달력 제목, 시간표 늘이기, 남긴 말, 글 지키기 | `48e7b7f0` (dpl_2a5vjHJy…) promote | 함수 5개 추가, 날짜 규칙 함수 2개 교체(12/28 06:23~06:30, 데이터 변경 없음). 되돌리기는 db-backups/20261228-int33-set |
| 12/27 20:45 `48e7b7f0` | 옮기기 창, 상위 할 일로 옮기기, 빠른 첫 화면 | `084f1a57` (dpl_4X4F7s12…) promote | 함수 flowme_tu_move_parent_v1 추가(12/27 15:05, 데이터 변경 없음) |
| 12/27 14:18 `084f1a57` | 끝낸 날 바꾸기, 링크 이름 지키기, 예전 말 정리, +1 지키기 | `b01a8fab` (dpl_3M8pNDbL…) promote | 함수 flowme_tu_done_date_v1 추가(12/27 11:11, 데이터 변경 없음) |
| 12/27 08:12 `b01a8fab` | 글에서 시간 알아보기(timeword), 폴더에서 고친 글만 다시 내기, 토익 Flow 설명 | `a9de615d` (dpl_ZKXnMca3…) promote | 변경 없음 |
| 12/27 03:30 `a9de615d` | PC 캘린더 칸 제목 누르기, Flow 페이지·메뉴 모양, 전체 글 고치기(FLOW_WORDS), 작은 불편 | `426f76ee` (dpl_8j2WV5Da…) promote | 구조 변경 없음, 콘텐츠 계정 설정 한 칸(백업 flowme_backup_20261227) |
| 12/26 22:01 `426f76ee` | Flow 첫 화면 새 모양(FLOW_LOOK), 옛 화면 코드 정리 | `1f95ac39` (dpl_HTgHk9SA…) promote | 변경 없음 |
| 12/26 17:36 `1f95ac39` | PC 캘린더 새 모양, 폰 목록 튐과 시간표 목표 숫자 | `e4a9f2a9` (dpl_22w2F2eY…) promote | 변경 없음 |
| 12/26 09:10 `e4a9f2a9` | 시작 날짜 창의 달력, 태블릿·좁은 창의 새 모양 | `2ffdcfce` (dpl_B7wVJs6m…) promote. 시작 재시도 문제가 돌아옴 | 변경 없음 |
| 12/26 05:45 `2ffdcfce` | PC 찾기·설정·캘린더 새 모양, 숫자 목표 한 번에 1씩, 창에 쓰던 글, 빠진 기능 자리 | `40aaaa83` (dpl_7T4imjAA…) promote. 창에 남은 쓰던 글이 보이지 않음 | 변경 없음 |
| 12/25 20:18 `40aaaa83` | 앱이 꺼져도 쓰던 글 남기기, 쉬는 날 지키기, 작은 화면 아홉 곳, 쉬운 말 | `2dda2c25` (dpl_61Hjph7W…) promote. 기기에 남은 쓰던 글이 지워질 수 있음 | 12/25 15:37 migration 20261225150000 폴더 이름 규칙(함수 하나). 되돌리기 파일은 작업 PC의 db-backups/20261225-folder-name |
| 12/25 12:45 `2dda2c25` | 하위 할 일 끌기(QUIET에 subdrag) | `3875f89f` (dpl_FWdokTqP…) promote | DB 변경 없음 |
| 12/25 05:59 `3875f89f` | PC 폴더의 새 모양(QUIET에 pcfolder), 반복 창·⋯ 메뉴의 새 모양, 두 기기 폴더 이름 | `7a48c99e` (dpl_G55NaxNp…) promote | DB 변경 없음 |
| 12/24 22:47 `7a48c99e` | PC 오늘의 새 모양(QUIET에 pc) | `c8fcd985` (dpl_9dfV5sQW…) promote | DB 변경 없음 |
| 12/24 21:04 `c8fcd985` | 폰 새 모양의 작은 창들(QUIET에 sheet), 언제 → 반복, 하위 간격 | `769bf84a` (dpl_9n4YbEbK…) promote | DB 변경 없음 |
| 12/24 16:58 `769bf84a` | 폰 새 모양의 할 일 자세히(QUIET에 detail) | `1d9492c5` (dpl_BgnvkL8n…) promote | DB 변경 없음 |
| 12/24 13:19 `1d9492c5` | 폰 새 모양의 시간표(QUIET에 time), 0시부터 그린 시간표에 놓은 줄이 6시간 밀리던 것 | `92daa31b` (dpl_CZE58fNn…) promote | DB 변경 없음 |
| 12/24 10:54 `92daa31b` | 폰 새 모양의 설정·찾기·캘린더(QUIET에 rest), 반복을 만들지 못했을 때의 글 | `54b3e3e5` (dpl_FBSisF2D…) promote | DB 변경 없음 |
| 12/24 08:29 `54b3e3e5` | 폰 새 모양의 한 줄 쓰기 막대, 새 줄에서 반복을 고른 뒤 계속 쓰기 | `33a9c6ed` (dpl_BDxh9gc8…) promote | DB 변경 없음 |
| 12/24 07:30 `33a9c6ed` | 두 기기가 고친 할 일의 장소·링크·목표, 새로고침이 끊은 링크 | `d826cd5e` (dpl_98dunwHB…) promote | DB 변경 없음 |
| 12/24 06:14 `d826cd5e` | 줄 사이의 선 없음(새 모양), 두 기기와 한 반복의 글, 새 줄의 시간 고르기 | `2bf41ce6` (dpl_8ou7GuDx…) promote | DB 변경 없음 |
| 12/24 04:44 `2bf41ce6` | 쓰던 줄의 폴더를 바꾼 뒤 이어 친 글이 사라지던 것 | `e51a8d03` (dpl_9cxqrw7N…) promote | DB 변경 없음 |
| 12/24 02:43 `e51a8d03` | PC의 끌리는 + 할 일 단추, 자정에 걸린 장소 저장 | `478da2cc` (dpl_3DCDCPpN…) promote | DB 변경 없음 |
| 12/24 02:07 `478da2cc` | 반복의 폴더를 옮긴 뒤 이번부터 고치면 옛 폴더로 돌아가던 것 | `5e967714` (dpl_GThWtrnh…) promote | DB 변경 없음 |
| 12/24 01:06 `5e967714` | 폰 새 모양: 목록이 당겨지던 것, 가만히 있는 +, 줄의 폴더 이름, 쓰는 날의 날짜 | `7fdb1fc0` (dpl_913fQtqR…) promote | DB 변경 없음 |
| 12/23 23:55 `7fdb1fc0` | 빈 할 일 정리, 쓰던 글 저장, +를 누르면 조용한 쓰기 줄 | `559bbabb` (dpl_GmXsDpew…) promote | DB 변경 없음 |
| 12/23 22:51 `559bbabb` | 폰에서 쓰는 동안 목록이 흔들리던 오류 고침 | `6ec620a9` (dpl_7RadHMBa…) promote | DB 변경 없음 |
| 12/23 19:05 `6ec620a9` | 막 쓴 할 일의 날짜·시간·폴더·마감이 거절되던 오류 고침(모든 계정) | `ba06efbb` (dpl_6VhLWf8r…) promote | DB 변경 없음 |
| 12/23 17:33 `ba06efbb` | 폴더 안쪽 새 화면과 끌어서 폴더 옮기기(미리보기 계정), 하는 중 표시·하위로 넣기와 떼기·반복의 폴더(모든 계정) | `b804502d` (dpl_66KkaRKQ…) promote | 새 DB 변경 없음. 같은 날 02:52, 10:12, 12:47에 넣은 함수를 앱이 쓰기 시작함 |
| 12/23 13:26 `b804502d` | 쓰는 줄이 키보드에 가려지던 문제 고침(모든 계정) | `343cc588` (dpl_AKRhoywZ…) promote | DB 변경 없음. 앱보다 먼저 넣어 둔 함수: 10:12 하위로 넣기·떼기, 12:47 반복의 폴더 옮기기(앱에서 아직 쓰지 않음) |
| 12/23 09:26 `343cc588` | 새 모양 손짓·횟수·폴더 목록(QUIET=row,today,touch,folder, 미리보기 계정), 자세히에서 지울 때 오류 고침(모든 계정) | `35008f86` (dpl_ESR9kGqN…) promote, QUIET 값을 row,today로 | DB 변경 없음 |
| 12/23 08:02 `35008f86` | 새 모양에서 지난 날 보기, 한꺼번에 날짜 옮기기 고침(모든 계정) | `84aef241` (dpl_AQrtyyqc…) promote | DB 변경 없음 |
| 12/23 03:45 `84aef241` | 새 모양 둘째 조각(FLOWME_ALPHA_TU_QUIET=row,today, 미리보기 계정), 화면을 못 불러왔을 때 다시 열기 | `0a37c003` (dpl_Hi6veeuW…) promote, QUIET 값을 row로 | DB 변경 없음. 02:52에 옮기기 확인 함수 하나를 넓혀 둠(앱에서 아직 쓰지 않음) |
| 12/23 00:25 `0a37c003` | 새 모양 첫 조각(FLOWME_ALPHA_TU_QUIET=row, 미리보기 계정), 추가한 반복의 기록(FLOWME_ALPHA_TU_REPEAT_LINK 켬, 모든 계정) | `2976598e` (dpl_DVNfD12v…) promote, 환경변수 두 개 제거 | DB는 그대로 둔다 |
| 12/22 23:58 (DB만) | 할 일의 부가 값에 `from_repeat`을 받게 확인 함수 하나를 바꿈 | rollback SQL: 이 값을 가진 할 일이 있으면 스스로 멈춘다 | 데이터 변경 없음 |
| 12/22 22:29 `2976598e` | 여러 줄 붙여 넣기 고침, 폴더 합치기(FLOWME_ALPHA_TU_FOLDER_MERGE 켬), 옮긴 반복의 기록(FLOWME_ALPHA_TU_REPEAT_RECORD 켬), 모든 계정 | `13f08e63` (dpl_7WGZLmVT…) promote, 환경변수 두 개 제거 | 18:13에 설치한 합치기 함수를 쓰기 시작 |
| 12/22 19:03 `13f08e63` | 옮긴 회차 다시 옮기기, 폴더 바꾸기(FLOWME_ALPHA_TU_RULEFIX2B 켬, 모든 계정) | `98e9a262` (dpl_BSHcRHEZ…) promote, 환경변수 제거 | 16:10에 설치한 새 함수를 쓰기 시작 |
| 12/22 18:13 (DB만) | 새 함수 `flowme_tu_folder_merge_v1` 8개 설치. 앱에서는 아직 쓰지 않음 | rollback SQL: 새 합치기만 닫음 | 새 함수만, 기존 함수·데이터 변경 없음 |
| 12/22 16:10 (DB만) | 새 함수 `flowme_tu_place_v1` 11개 설치. 앱에서는 아직 쓰지 않음 | rollback SQL: 새 이동만 닫음 | 새 함수만, 기존 함수·데이터 변경 없음 |
| 12/22 15:47 `98e9a262` | 위 할 일을 오늘에서 빼기(FLOWME_ALPHA_TU_PARENT_WHEN 켬, 모든 계정) | `8367771b` (dpl_2RN81L5x…) promote, 환경변수 제거 | DB 변경 없음 |
| 12/22 15:15 `8367771b` | 반복을 다른 날에도(FLOWME_ALPHA_TU_REPEAT_ADD 켬, 모든 계정) | `565fbfa9` (dpl_Auoqv37i…) promote, 환경변수 제거 | DB 변경 없음 |
| 12/22 11:57 `565fbfa9` | PC 휠, 하루 메모 겹침(모양만, 모든 계정) | `0bcbbb51` (dpl_9YtvamRu…) promote | DB 변경 없음 |
| 12/22 10:50 `0bcbbb51` | 되돌리기 고침(모든 계정, 스위치 없음) | `08466f7c` (dpl_5dgjykXK…) promote | DB 변경 없음 |
| 12/22 05:45 `08466f7c` | 같은 커밋, FLOWME_ALPHA_TU_RULEFIX2 켬(모든 계정): 받은 Flow 멈추기·다시 시작, 하는 중 되돌리기 | dpl_BzyN4Q6i… promote | DB 변경 없음 |
| 12/22 04:45 `08466f7c` | 다른 날에 쓰기(FLOWME_ALPHA_TU_ADD_OTHER_DAY 켬, 미리보기 계정만). 모든 계정: 되돌리기는 이 화면을 연 뒤의 변경만 | `23631c8f` (dpl_7DuMB1Q3…) promote 또는 스위치 끄고 재배포(되돌리기 범위는 앱 복귀로만 돌아감) | DB 변경 없음 |
| 12/22 03:35 `23631c8f` | 규칙 감사 2차 첫 조각. 늘 켜짐: 늦은 '하는 중' 시작 되돌리기는 다른 기기의 멈춤·재개를 지킴, 보류된 되돌리기 재시도. FLOWME_ALPHA_TU_RULEFIX2(꺼짐): 받은 Flow 다시 시작, Date A '하는 중' 되돌리기 | `30897160` (dpl_Cut4cpZv…) promote | 03:20 함수 4개(`rulefix2_state_v1`) 먼저 적용, 옛 앱과 맞물림. DB까지 되돌릴 때는 스위치를 끈 앱에서 rollback.sql(`db-backups/20261222-rulefix2-state/APPLIED.md`) |
| 12/22 01:40 `30897160` | 규칙 감사 1차 수정(시간표 해제·긴 제목·폴더 바꾸기 보호, 안 되는 버튼 숨김). 스위치 없음, 모두에게 켜짐 | `7ace9ccd` (dpl_526oPNfU…) promote | DB 변경 없음 |
| 12/21 20:30 `7ace9ccd` | 끝낸 일 폴더 바꾸기(FLOWME_ALPHA_TU_ORGANIZE_DONE) | `ed272049` (dpl_4use1MNf…) 또는 스위치 끄고 재배포 | DB 변경 없음 |
| 12/21 12:20 `ed272049` | PC Flow 탭 배치 C(FLOWME_ALPHA_TU_FLOW_PC, FLOW_V12 안) | `b09e4e9c` (dpl_4QuHBRip…) 또는 스위치 제거 후 재배포 | DB 변경 없음 |
| 12/21 10:55 `b09e4e9c` | Flow 탭 시뮬레이션 수정(FLOW_V12 안) | `c35a784e` (dpl_D6eRk38Y…) | DB 변경 없음 |
| 18:45 `654cc07f` | FLOW_PAGE_V9 · STEP_BRIDGE_V9 · FLOW_MANAGE_V9 | `e4a62bc0` (dpl_FGbhTcCD…) | DB 변경 없음 |
| 16:20 `e4a62bc0` | HOME_V9 | `56876437` (dpl_EchfHKUw…) | 읽기 함수 `flowme_tu_flow_home_v9` 추가(33faa8bc). 앱 복귀 또는 스위치 해제 후에만 rollback.sql로 제거한다. |
| 14:30 `56876437` | LIVING_V8_TAB · LIVING_V8_PUBLIC | `44d46f39` (dpl_EWxsNmoQ…) | DB 변경 없음 |
| 13:30 `44d46f39` | FINISH_SHARE | `04060fde` (dpl_DgW78hxN…) | 완주 한 줄은 `tu_flow_finish_control_v1`의 enabled를 false로 바꾸면 즉시 숨긴다. |
| 13:00 `04060fde` | LINK_EDIT | `b074dcfe` (dpl_3VrXdVrL…) | DB 변경 없음 |
| 12:00 `b074dcfe` | SUGGEST_PUBLIC | `cb5656be` (dpl_NBgJxZHS…) | 제안 공개는 `tu_flow_suggest_public_control_v1`의 enabled를 false로 바꾸면 즉시 멈춘다. |
| 11:00 `cb5656be` | 팁·소감 저장 보호, 완주 카드 팁 | `43a422df` (dpl_Dt3Xu5hm…) | 앱부터 복귀한다. 새 앱이 쓰는 동안 `tu_flow_note_v1`(4cd061c1)을 되돌리면 저장이 거절된다. |
| 03:00 `43a422df` | STEP_SUGGEST | `5f899416` (dpl_C4Ss41c5…) | 제안 표와 함수 3개를 추가했다. 앱 복귀 때 표는 남긴다. |
| 새벽 `5f899416` | LIVING_HOME · LIVING_FINISH | `c68ab5d5` (dpl_FE2CGXDF…) | DB 변경 없음 |

제안·완주 자료나 신고가 남아 복귀 SQL이 중단되면 공개 제어와 앱 스위치를 끄고 자료를 보존한다. 계정 삭제는 제안과 완주 표를 정리 절차에 추가할 때까지 끈다. 변경별 기록은 `db-backups/20261220-*/APPLIED.md`에 있다.

### 12/19까지의 배포 이력 (복귀 대상은 당시 기준)

12/9부터 Vercel에서 운영한다. 12/19 기준 운영판은 단계 팁 `a4c806f5`(배포 `dpl_8VRrPJr9…`, BUILD `BYkrIKsB…`, 스위치 `FLOWME_ALPHA_TU_STEP_TIP` 켬), 앱 복귀 대상은 `830a0a4e`(`dpl_EGQsptGK…`, BUILD `r6_wbsgX…`), 그 앞 복귀 대상은 `dfd580f6`이다. 배포 ID 전체는 `vercel ls`로 확인한다. 그 앞 12/18 밤 운영판은 작은 불편 4개 고침 `dfd580f6`(배포 `dpl_12Rrm3c8oLDMUS9t9gXinwEE977S`, BUILD `sx4OVpWJxC46YSoCjIhOv`, DB 변경 없음), 앱 복귀 대상은 `8154ba08`(`dpl_4ZM8xZJRfE5LxmQDvmomPCMRCJEu`): `vercel promote dpl_4ZM8xZJRfE5LxmQDvmomPCMRCJEu --yes`. 그 앞은 [공개하기] 입구 고침 `8154ba08`(배포 `dpl_4ZM8xZJRfE5LxmQDvmomPCMRCJEu`, BUILD `d3ZKCMK21Yld8EGfVpo_f`, DB 변경 없음), 앱 복귀 대상은 `83fafb5d`(`dpl_7LoYzTH6Apt8mWgpMAUzFJmQv57U`, BUILD `uR3mynSoV7eIExCdzwnnq`)다: `vercel promote dpl_7LoYzTH6Apt8mWgpMAUzFJmQv57U --yes`. 그 앞은 마감 넘김 막기 + 공개 Flow 목록 `83fafb5d`(브랜치 `claude/int-20261218b`), 그 앞 복귀 대상은 `ae70667b`(`dpl_Ffi3UFUy2hDPPyytFUx8AP1vsWGo`, BUILD `aGHg3vroQHSECM2JQoPRc`). 83fafb5d 배포 날 운영 DB에 읽기 함수 `flowme_tu_flow_public_list_v1`을 추가했다(EXECUTE anon·authenticated만, 목록은 비어 있음). 부탁 계획·공개 목록 스위치는 켜져 있고 계정 삭제는 끈다. 그 앞은 Flow 탭 1단계 `ae70667b`(DB 변경 없음). 그 앞은 Flow 탭 6묶음 `9f292f94`(브랜치 `claude/flowtab-b6-20261217`, 배포 `dpl_DnPZYWkWMDFb1xB4xjFGTmujZjws`, `nx53zdvb7`, BUILD `KETggONlIsWe4HAsy3Mp9`, DB 변경 없음). 그 앞은 Flow 탭 3a `eb62fb5c`(`dpl_H33cuP5stPmt7kNbLC5EicuEJda2`, `dvbe0skod`). 그 앞은 폴더 끝남 규칙 + Flow 탭 2묶음 `e544ab4c`(`dpl_De7kAMwoD8s78oiZ7bcEXfSFEzVD`). 그 앞은 PC 화면 나누기 + 폴더 보드 옮기기 `b1903669`(`dpl_9z6UtYHZhwHSahvLmN7h6YY4QQjz`). 그 앞은 Flow 탭 1묶음 + 폴더 탭 `4015b0e7`(`dpl_8Bf3mtNZofZ7FXB1LW4VTvDdW77H`). 그 앞은 폴더 옮기기 `10a9eea1`(`dpl_Bw6tot4P5pRQM8wo1ZhzrqQbSQ8i`). 그 앞 폴더 옮기기 배포의 DB 함수 3개 교체 — 마이그레이션 `20261216100000_flowme_tu_folder_move_v1`, 백업 스키마 `flowme_backup_20261216`; 앱 복귀 대상이던 오늘 목록 정리 `7a9cd707`(`dpl_3FiSeGZdDppavj2GzVSoGHpWw1Ad`, `odfjwsf01`)도 새 DB 함수와 호환. 되돌리기: 앱 먼저 `vercel promote dpl_3FiSeGZdDppavj2GzVSoGHpWw1Ad --yes`, DB는 앱을 되돌린 뒤에만 rollback.sql(활성 중첩 폴더가 있으면 FLATTEN_FIRST로 변경 없이 멈춤). 그 앞은 기록 규칙 정리 `51c2f3d3`(`dpl_CD52Q4p9Rex4UBCg2CcGkqsEJCC7`). 그 앞은 캘린더 폴더 기간 표시 `b465fcbd`(`dpl_2Mv6XfCsmDSY9zHcTVNYryDt9ABo`). 그 앞은 일정 끝 날짜 편집 `71d00eeb`(`dpl_8ukRxAc6XzRW6xyEkXNn2nTnNw6T`, `icpsjud7c`). 그 앞은 `fdc51233`(`dpl_6Nt5LV9TjbdgwWAD2ytJ6K4pEFRJ`, `ma9a6dlvp`). 그 앞은 안 A 묶음 `0f5206b3`(`dpl_6Qsr5HUfXFKxMk3fA2TyXJugRebZ`). 같은 새벽 운영 DB에 옮긴 회차 기록 차단 가드를 적용했다(3함수, 되돌리기는 scratch `db-backups/20261216-moved-round-record/rollback.sql`; 앱만 되돌려도 가드는 옛 앱과 맞물린다). 같은 밤 운영 DB에 회차 옮기기 기록 가드를 적용했다(`tu_dispatch_stage3` `6904f43bf34e4d7805321f6cddec379c`→`89a7031c4ce7affc0c78ebfddae81129`, 되돌리기는 scratch `db-backups/20261215-detach-record-guard/rollback.sql`). PC 예비 3105·감독기·터널은 12/15 밤 껐다(자동 시작 작업 꺼짐, APP8 백업 작업은 그대로). 그 앞은 `6f00ccda`(`dpl_8iY5fSyaPBvEcLWSQnf4W7Mdt3Tj`). 이번 배포는 DB를 바꾸지 않았다. 그 앞은 하는 중 자동 켬 `d463bbee`(`dpl_CVUZ8QSDdS6Lyp31fBnVyxcAgWM8`, `8r5cm8jfo`)다. CLI가 업로드 뒤 'Not authorized'로 끝나도 배포는 빌드될 수 있으니 `vercel inspect`로 Ready를 보고 다시 deploy하지 않는다(12/15 오후 `bb9c86c1`도 끝에 'Not authorized'를 찍었지만 Ready였고 도메인을 받았다). BUILD와 배포 기록은 [지금 FlowMe](now.md)에서 확인한다.

## 12/12 운영 기준

- 호스팅 패치 `16cff5bd`는 12/9 next16b부터 들어갔다. 배포 전에는 패치 포함 여부와 CPU 85% 미만을 확인한다.
- QA 중 CPU가 5초 평균 85%를 넘으면 잠시 멈춘다. 3분 내내 넘을 때만 중단한다. 브라우저 검사는 서로 다른 포트에서 최대 두 개까지 동시에 돌리고 빈 메모리를 1.5GB 이상 남긴다.
- 운영 DB 변경은 총괄이 판단한다. **사용자 자료 삭제, 새 권한·역할 부여, 되돌리기 시험이 없는 변경**에만 사전 승인을 받는다. 백업 뒤 적용하고 지문과 복귀 절차를 기록해 사용자에게 알린다. 실데이터 접근 승인은 별도다.
- 첫 판 DB 변경 3건을 적용했고 지문 8개가 일치했다. 첫 판 스위치는 꺼져 있고 초대 목록은 비어 있다. 후기 공개를 켤 때 체크 취소 시 비공개로 돌리는 처리를 적용한다.
- 12/13 00:05에 미리보기 계정의 알림 발송을 켤 예정이다. 서버 점검 뒤 시험 알림, 아침 8시 요약, 시작 10분 전 알림이 실제 기기에 한 번씩 오는지 확인한다. 문제가 생기면 낮에 끄고 그날은 다시 켜지 않는다.
- 일정 줄 쓰기는 12/15 03:57 `8504e253`부터 켜져 있다(`EVENT_ROW_WRITE`, 운영 시험 계정 두 탭 다섯 장면 PASS). 12/10에 적용한 SQL은 다시 실행하지 않는다. 일정 전용 요약 SQL은 12/14 22:51에 운영에 적용했다(지문 `13166dcc`, 되돌리기 `runbooks/event-summary-20261217/rollback.sql`). 쓰기 판은 `ec25ec67`이다.
- 12/22 03:20 운영 DB 1건(총괄 판단, MCP 적용, Codex READY 뒤). 마이그레이션 `20261222090000_flowme_tu_rulefix2_state_v1`: `tu_apply_internal_v1` `47b01caf`→`34d21873`, `tu_task_ongoing_op_v1` `f069e9fd`→`4596a10a`, `tu_flow_publish_v1` `7b83e4e5`→`d053d908`, `tu_flow_publish_v2` `61b31cad`→`58e3861d`. oid·소유자·권한 그대로, 데이터·표 변경 없음, Advisor 경고 변화 없음. 백업 `flowme_backup_20261222.fn_defs_rulefix2`, 되돌리기는 `db-backups/20261222-rulefix2-state/APPLIED.md` 순서(스위치 끈 앱 → rollback.sql → 적용 전 지문 확인).
- 12/15 11:42 운영 DB 1건(총괄 판단, MCP 적용, HOLD 없음). 지운 폴더 folder.set 가드(`tu_folder_stage2(jsonb,jsonb)` `770ff3ae`→`03dd549d`): 삭제보다 오래된 base의 folder.set은 kept-other, 폴더·할 일은 지운 채 남는다. `tu_folder_name_stage2` `d61566b2`, `tu_keys_internal_v1` `b50d2e6e`, `tu_operation_internal_v1` `c1a98e30`는 그대로. 백업 `flowme_backup_20261215.fn_defs`, 되돌리기는 `db-backups/20261215-folder-set-guard/APPLIED.md`(rollback md5 `caace0f4`).
- 12/15 아침 운영 DB 2건(총괄 판단, MCP 적용, HOLD 없음). 07:13 하는 중 자동(`tu_task_ongoing_op_v1` `b6395a85`→`f069e9fd`), 07:14 시간 조각 옮기기 가드(`tu_time_block_op_v1` `0b63df1f`→`49ff75c3`). 도우미 `tu_ongoing_valid_v1` `2cf4d650`, `tu_keys_internal_v1` `b50d2e6e`, `tu_event_valid_v1` `782d6b91`, `tu_operation_internal_v1` `c1a98e30`는 그대로. 되돌리기는 앱을 먼저 내린 뒤 2→1 순서, `db-backups/20261215-ongoing-auto/APPLIED.md`.
- 12/15 새벽 운영 DB 3건(총괄 판단, 백업·지문·되돌리기 SQL은 `db-backups/20261215-*`). 01:17 일정 끝냄·기록·종류 되돌리기 막기(`op_internal` `c1a98e30`, `kind_op` `269a1da3`). 01:40께 날짜만 되돌릴 때 순서(`tu_edit_internal_v1` `40c317a4`). 01:48 후기 판 순번(전역 시퀀스와 트리거, 함수 `44254566`·`c0a7b910`·`a6a7caf0`).

근거는 `facts/FACTS-NOW.md`와 12/12 결정록, `runbooks/alarm-send-on-20261213.md`다. 아래 1~7절은 PC 운영 당시의 기록이다.

## 1. PC 운영 환경 (11월 이력)

| 항목 | 값 |
| --- | --- |
| 공개 주소 | `https://alpha.wikiplans.com/alpha` |
| 내부 앱 | `127.0.0.1:3105` (`next start`) |
| 상태 확인 | `http://127.0.0.1:13105/status` (supervisor, 이 PC에서만) |
| 당시 운영 빌드 | 11/12 `b918b5c5`. 현재 판은 [한눈에](now.md)에서 확인한다. |
| appRoot | `D:/flowme-work/etc/f12bt-qa-20261112/product` |
| 되돌리기 대상 | 복구함 수정 `gc1RlUnD0sbMl5CpRxI-M` / `8d1c88e6` (`D:/flowme-work/etc/trashfix-qa-20261112/` 아래 product). 그 전 F12 1차 `45d1faec` product도 보존 |
| 쓰기 UI 설정 | `nativeAuthoringUi: enabled` |

기준은 supervisor의 `manifest.json`이다. 회차별 기록은 [지금 FlowMe](now.md) 기록 절에 남는다.

> 공개 주소에서는 `/alpha`와 그 아래, 로그인 콜백, Alpha API, 정적 파일, `/my`만 열리고 나머지는 404다(경로 차단, 10/30부터).

## 2. 실행 구조

```
Windows 작업 "FlowMe Alpha AutoStart" (로그온 때 시작, 1분마다 다시 확인, 중복 실행 무시)
  └ start-alpha.ps1
      └ alpha-supervisor.mjs   ── 127.0.0.1:13105/status
          ├ app:    scripts/alpha/cloudflare-release.ts → next start -p 3105
          └ tunnel: cloudflared 2026.10.4
```

- supervisor 폴더: `D:/flowme2605/_codex_temp/alpha-startup-20261003/` (manifest, 스크립트, 작업 정의 사본, 기록 `events.ndjson`)
- 앱이나 터널이 끝나면 15초 뒤 다시 띄운다.
- 띄우기 전에 manifest가 고정한 파일 12개의 SHA-256과 빌드 ID를 확인한다. 하나라도 다르면 띄우지 않는다.
- 3105를 다른 프로세스가 쓰고 있으면 같은 빌드일 때만 그대로 두고, 아니면 띄우지 않는다. cloudflared가 이미 떠 있으면 터널을 새로 띄우지 않는다.
- 한계: 프로세스가 살아 있는데 응답만 멈춘 경우는 다시 띄우지 않는다. 재부팅·로그아웃 뒤 복구는 시험한 적 없다. 노트북을 끄거나 절전·로그아웃하면 서비스가 멈춘다.

상태 확인 (읽기 전용)

```powershell
Get-ScheduledTask -TaskName 'FlowMe Alpha AutoStart'
Invoke-RestMethod 'http://127.0.0.1:13105/status'
Invoke-WebRequest 'https://alpha.wikiplans.com/api/alpha/health'
```

자동 시작만 멈추기: `Disable-ScheduledTask -TaskName 'FlowMe Alpha AutoStart'` (지금 도는 앱·터널은 끄지 않는다). 실행 중인 프로세스는 PID 하나만 보고 끄지 않는다. 5절 controller 절차를 쓴다.

## 3. 지우거나 옮기면 안 되는 곳

| 경로 | 무엇 |
| --- | --- |
| `D:/flowme2605/_codex_temp/alpha-startup-20261003/` | supervisor와 manifest |
| `D:/flowme2605/flow-alpha-backup-5d-publish-20260929/` (worktree) | 운영 설정·터널 설정 폴더 |
| `D:/flowme2605/flow-poc-merge-prep-20260920/` (worktree) | 자료실 묶음 파일 |
| 1절의 운영 appRoot와 되돌리기 대상 product | 지금 운영과 직전 운영. `.next` 포함 지우지 않음 |
| 쓰이고 있는 모든 PACKAGE.json의 rollback·before product, manifest가 고정한 guard 파일 | 반영 실행기가 대조한다. 11/5 guard 파일을 지워 재시작이 막힌 적 있음 |
| `D:/flowme-node24221-runtime-20261024-01a10108/` | 운영 Node 24.22.1 |
| `D:/flowme-cloudflared-update-exec-20261027-01a10108/` | 운영 cloudflared |
| `D:/flowme-alpha-today-classification-20261029-01a168e3/revision1/operations/controller.ps1`, `D:/flowme-alpha-mobile-writing-20261028-01a168e3/revision4/ops/controller.ps1` | R4 controller가 SHA로 고정해 가져다 쓰는 이전 controller |
| 코덱스 런타임의 PowerShell 7 | controller를 실행한 셸 |

이름이 임시·백업·PoC처럼 보여 정리 목록에 자주 오른다. 정리 계획에는 이 표를 먼저 대조한다. 운영 설정을 전용 폴더로 옮기는 것은 운영 변경이다. 새 manifest와 SHA를 다시 고정하고 4절 규칙을 따른다.

## 4. 당시 반영 규칙 (10/30 결정)

- 검사와 통합 QA를 통과하면 **총괄이 판단해 반영한다.** 후보(커밋·빌드 ID·appRoot), 돌린 검사, 근거 경로, 미검증을 기록한다.
- 당시에는 DB 변경마다 사용자 승인을 받았다. 12/10부터는 위의 운영 DB 변경 기준을 따른다.
- 당시 N1은 쓰기 A의 실폰 한글 입력 확인(S4)을 반영 조건으로 뒀다.
- **명령이 안전장치에 막히면 우회하지 않고 사용자에게 돌아간다.** 다른 세션이나 코덱스에 넘기지 않는다.
- **R7 안내 연락처 값(`FLOWME_ALPHA_PRIVACY_CONTACT`)은 R6 운영 삭제 연습이 끝난 뒤에 넣는다.** 값이 없으면 안내 화면과 링크가 숨는다(N8). 먼저 넣으면 '하루 안에 지웁니다' 약속이 지킬 절차보다 먼저 보인다.

순서

1. 후보 고정: 커밋, 빌드 ID, appRoot, 소스 핀
2. 검사: 바뀐 범위 시험, `tsc -p tsconfig.next.json` 0, 전체 tsc 기준선(8오류·2파일), `next build`
3. 통합 QA: 고정 후보 하나로 합성 QA(코덱스). 결과를 경로·SHA로 고정
4. 사용자 몫 확인이 남았으면 멈춤
5. 반영 판단과 영수증 작성
6. controller 실행(5절), 실계정 확인(7절), 마감 기록

## 5. PC 실행기 app-light로 반영하던 절차 (11월)

DB 변경이 없는 반영은 Codex가 만든 실행기 `app-light.ps1`(v3, SHA256 `3eb9c719…`)로 한다. 기타 세션이 QA 폴더에 후보 product, `PACKAGE.json`(후보·되돌리기 대상·SHA), release 폴더를 만든다.

1. 기타 QA_GO와 목업 대조를 받는다.
2. 당시 PC 부하 기준(12/9부터 미적용). 먼저 개발·기타·Codex에 측정·빌드를 멈춰 달라고 하고 최대 15분 기다린다. CPU를 20초 간격 3번 재서 평균 60% 미만이면 진행한다. 15분 지나도 안 내려가면 사용자에게 알리고 진행한다(최악은 몇 분 502 뒤 HOLD·되돌리기). 근거: 11/10 31회차는 Codex 부하(CPU 57~76%)로 60초 안에 앱이 뜨지 않아 HOLD, 약 3분 502. 11/11 35회차는 59~97%에서 2분 만에 성공. 성능 측정 블록의 35% 버림 기준은 그대로다.
3. 사용자에게 "10분 뒤 배포합니다 — 그동안 FlowMe 쓰지 마세요"라고 대화로 먼저 알린다. 폰 알림(push)은 꺼져 있다. 11/10 33회차 중단(약 70초) 동안 사용자가 쓰다가 저장 확인 필요가 났다.
4. `pwsh -NoProfile -NonInteractive -File <release>/app-light.ps1 -Mode Inspect`, PASS면 `-Mode Deploy -Execute`. 로그는 `D:/flowme-claude-scratch/app-light-{inspect,deploy}-N.log`에 남긴다.
5. 공개 10경로 기대값을 확인하고, "이제 다시 쓰셔도 됩니다"로 닫는다.

- HOLD 뒤 같은 release 폴더는 state.json이 재실행을 막는다. 새 release 폴더를 만든다.
- 실행기 v4(복구 예외 기록, `-CheckLoad`)는 LOCAL_PASS(11/10)이고 아직 운영 적용 전이다.
- 당시 DB 구조 변경에는 별도 승인과 controller 절차를 썼다.

## 6. PC 복귀(롤백) 이력

- 조건: 관측해 확인한 실패가 있고, 지금 운영 세대가 이번 반영이 기록한 세대일 때만
- 방향: 직전 빌드 하나로만. 그 전 빌드로 이어 내려가지 않는다
- 횟수: 1회
- 실패 영수증을 따로 만든다(반영 영수증을 덮지 않음). `controller.ps1 -Mode Rollback -Execute ...`
- DB 롤백은 하지 않는다. 자료가 바뀌었으면 증거를 보존하고 쓰기를 멈춘 뒤 읽기 전용으로 대조한다
- 상태를 모르면 HOLD: 아무것도 바꾸지 않고 멈춘다

## 7. 당시 실계정 확인 절차

| 역할 | 누가 | 하는 일 |
| --- | --- | --- |
| 쓰기 전 기준선 | 코덱스 | 운영 DB SELECT만: 보호 해시, 원문 글자 수, revision, 기록 수 |
| 화면 확인 | 총괄 | 검증 계정 001에서 정해 둔 경로 1회. 실데이터 쓰기는 이 1회뿐 |
| 쓰기 후 대조 | 코덱스 | 같은 SELECT를 다시 |
| 따로 | 코덱스 | 002(지난 미완료, 예전 형식 문서). R4 때는 범위에서 뺐다 |

- 보호 자료가 바뀌었으면 사용자 여정 전에 HOLD. 이미 완료된 할 일을 다시 완료하지 않는다.
- 확인이 끝나면 Alpha 탭을 닫는다(8절).
- 반영 전 DB 안 사본은 N4부터 매번 뜬다. 새 반영이 안정되면 이전 사본은 바깥 dump로 옮기고 지운다. DB 안에는 하나만 둔다(11/3).
- 접속 기록 7일(R7 안내문, 11/3 결정): 지금은 감시 프로그램이 앱·cloudflared 출력을 파일로 남기지 않고, events.ndjson에는 프로세스 사건만 있다. 앱·터널 출력을 파일로 남기는 변경은 7일 자동 삭제를 같이 넣어야 반영한다. Cloudflare·Supabase 쪽 로그 보존은 제공자 플랜 기간을 따른다(대시보드 값 미확인).

## 8. Supabase 한도와 전송량

12/12 사용량 기록에서 DB는 **160MB/0.5GB**, 저장소는 51MB/1GB로 한도 안이다. 유예 종료 안내는 11/29에 유예가 끝났다는 뜻이다. 400MB 경보를 유지하고 작업 이력 105MB 정리는 보류한다.

12/12 결정(#32)에 따라 매주 DB 사용량을 보고한다. 무료 한도의 50%를 넘으면 유료 전환이나 정리 여부를 사용자에게 묻는다. 월간 점검에서는 증가 추세를 본다.

### 10~11월 사용량과 전송량 조사 이력

| 항목 | 값 |
| --- | --- |
| egress | 9.56 GB / 5 GB (10/30, 청구기간 10/12~11/12, 유예 11/29까지). |
| DB | 약 229 MB / 500 MB (11/7, 10/30에는 113 MB) |
| Storage | 57.9 MB (객체 4개) |
| MAU | 4 |

- 전송량 원인: 열린 탭이 20초마다 `flowme_alpha_social_read_v1`로 계정 전체를 받는다(실계정 001은 7.33 MB). 저장 한 번에도 계정 전체 읽기가 두 번 있다.
- 당시 명령 로그는 76.5MB였다.
- 지킬 것: 실계정·Alpha 탭은 확인이 끝나면 닫는다. 자동 읽기·응답 크기를 바꾸는 변경은 전송량 영향을 같이 적는다.

## 9. 로컬 재현 (운영과 분리)

- 개발·QA는 예비 PC 3105, 실계정, 실제 Supabase에 붙지 않는다.
- 후보 빌드를 합성 백엔드로 띄운다: `FLOWME_ALPHA_ENABLED=development-only`, `FLOWME_ALPHA_STAGE=test`, 합성 publishable key.
- 포트는 `3000` 또는 `3104`만 로그인 흐름이 허용된다(`alpha-persistence/environment.ts`). 둘 다 다른 세션이 쓰고 있으면 HTTP 확인만 다른 포트에서 한다. 서버를 띄우기 전에 포트가 비었는지 먼저 본다.
- QA 서버 가드(`server-guard.cjs` 사본)를 `NODE_OPTIONS --require`로 건다. 네트워크·자식 프로세스·바깥 쓰기를 막는다.
- 브라우저는 QA 드라이버 `observed-driver.cjs`(Playwright, Supabase는 가짜 응답). 드라이버는 `/alpha` 밖으로 가는 요청을 막는다.
- 끝나면 띄운 서버를 포트로 찾아 끈다.

## 10. 증거 남기는 곳

- 회차 원장: `D:/flowme-<주제>-<날짜>-01a168e3/`. 회차마다 `revisionN/{candidate,development,qa,operations,orchestrator,real-account}`
- 세션·코덱스 회신: `D:/flowme-claude-scratch/inbox/<주제>-YYYYMMDD-HHmm.md`
- 결정과 경과: 이 위키의 [결정 기록](decision-log.md)·`tasks/`
- 운영 저널은 controller만 쓴다. 손으로 고치지 않는다.
