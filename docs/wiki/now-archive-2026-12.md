# now.md 이전 기록 (2026-12 옮김)

12/10에 [now.md](now.md)에서 옮겼다. 한눈에와 최신 운영 줄 3개는 now.md에 남겼다. 아래는 원래 순서 그대로다.

## 12/22 밤 한눈에서 옮긴 배포 기록

- 앞 판: **12/23 23:55 운영판은 `7fdb1fc0`이다**(배포 `dpl_913fQtqR…`, BUILD `0f5Vf8Lz…`). 새로 쓰다가 비워 둔 할 일은 줄을 떠날 때 사라지고, 전부터 있던 할 일의 제목을 다 지우면 까닭을 말하고 원래 제목을 둔다. 다른 탭이 열려 있거나 다른 기기가 손댄 줄은 지우지 않는다. 자세히에서 쓰던 글은 앱을 벗어나거나 칸을 떠날 때 그때까지 쓴 만큼 저장한다. 새 모양에서 +를 누르면 조용한 쓰기 줄이 열린다. DB와 스위치 변경 없음. 두 사람이 나눠 만들고 총괄이 다시 읽음. 화면은 빈 줄 12/12, 자세히 62/62, 옛 모양 전부 통과. 새 모양의 실패 다섯은 시험의 잘못으로 확인. 전체 단위 새 실패 없음. 실제 폰과 실제 한글 키보드는 확인하지 않았다. 되돌리기: `559bbabb`(`dpl_GmXsDpew…`) promote, 스위치 그대로.
- 앞 판: **12/23 22:51 운영판은 `559bbabb`이다**(배포 `dpl_GmXsDpew…`, BUILD `1pJjZ-nl…`). 폰에서 쓰던 줄을 내일로 보낸 뒤 목록이 위아래로 계속 흔들리던 오류를 고쳤다. 쓰는 동안 목록은 한 곳에서만 움직이고, 1초 안에 잇따르는 맞춤이 두 번이면 멈춘다. 새 모양(미리보기 계정)에서는 쓴 줄을 다른 날로 보내면 저장하고 칸이 닫히며 화면은 오늘에 남는다. DB와 스위치 변경 없음. 만든 쪽이 시험하고 총괄이 다시 읽음. 화면 58/60(나머지 둘은 접힌 줄을 찾는 시험의 잘못), 키보드로 밀린 화면 12/12, 느린 조건 4배와 8배에서 움직임 0, 전체 단위 새 실패 없음. 실제 폰과, 키보드가 떠 있을 때 줄 막대의 내일로·언제·끌기는 확인하지 않았다. 되돌리기: `6ec620a9`(`dpl_7RadHMBa…`) promote, 스위치 그대로.
- 앞 판: **12/23 19:05 운영판은 `6ec620a9`이다**(배포 `dpl_7RadHMBa…`, BUILD `U0wW8PLa…`). 새 할 일을 쓰다가 서버의 첫 답이 오기 전에 날짜·시간·폴더·마감을 고르면 거절되던 오류를 고쳤다(12/17부터, 모든 계정, 지금 모양과 새 모양, PC와 폰). 날짜 요청이 이 기기의 만들기 답에서 첫 버전을 한 번 받는다. 그 전에 끝냄·진행률·하는 중·순서까지 바꾼 새 줄은 전처럼 거절되고 까닭을 바르게 말한다. DB 변경 없음. Codex 리뷰와 고침, 만든 쪽과 총괄이 다시 읽음. 실제 SQL(PGlite) 15/15 저장. 화면 7/7, 전체 단위 새 실패 없음. 실제 폰은 확인하지 않았다. 되돌리기: `ba06efbb`(`dpl_6VhLWf8r…`) promote, 스위치 그대로.
- 앞 판: **12/23 17:33 운영판은 `ba06efbb`이다**(배포 `dpl_6VhLWf8r…`, BUILD `cBTlE7yH…`). (1) 폰 새 모양의 폴더 안쪽 화면과, 할 일을 길게 눌러 끌어 다른 폴더로 옮기기(미리보기 계정만, QUIET 값은 그대로). 폴더 안에서 오늘의 줄에 놓으면 날짜만 바뀐다. (2) 모든 계정: 하는 중 표시가 재생 세모와 '하는 중' 글자, 잠시 멈춘 일은 멈춤 표시. (3) 모든 계정: 하위로 넣기와 떼기가 서버에 저장된다. 하위가 있는 할 일은 다른 할 일 아래로 가지 않는다. (4) 모든 계정: 반복의 폴더를 바꾸면 나뉜 앞부분과 지난 기록까지 한 폴더로 간다. 되돌리기는 없고, 여러 폴더에 나뉜 것은 먼저 묻는다. 기준 날에 이어진 반복은 옮기지 않는다. DB 함수는 앞서 넣었다(10:12, 12:47). 전체 검사 다섯 묶음에 새 실패 없음, 운영과 화면 35곳 비교 차이 없음(일부러 바꾼 표시 제외). 실기기와 실계정은 확인하지 않았다. 되돌리기: `b804502d`(`dpl_66KkaRKQ…`) promote, 스위치 그대로.
- 앞 판: **12/23 13:26 운영판은 `b804502d`이다**(배포 `dpl_66KkaRKQ…`, BUILD `MzdUrLi_…`). 폰에서 쓰는 줄이 아래 칸과 키보드에 가려지던 문제를 고쳤다(지금 모양과 새 모양, 모든 계정, 스위치 없음). 전에는 마지막 입력 뒤 1.5초가 지나면 줄의 자리를 살피지 않았다. 이제 키보드가 화면을 덮고 있는 동안 계속 살피고, 브라우저가 화면을 밀어 올린 때도 안다. 손으로 민 목록은 글자·포커스·키보드 변화 때만 돌아온다. 칸보다 긴 글은 PC에서도 커서 줄을 맞춘다. DB 변경 없음. Codex 리뷰 두 번, 마지막 고침은 총괄이 읽었다. 화면 시험 28/28, 새 실패 없음. 실제 폰은 확인하지 않았다. 되돌리기: `343cc588`(`dpl_AKRhoywZ…`) promote, 스위치 그대로.
- 앞 판: **12/23 09:26 운영판은 `343cc588`이다**(배포 `dpl_AKRhoywZ…`, BUILD `2nNMu9_U…`). (1) 새 모양 셋째 조각, 폰 손짓: 왼쪽으로 밀면 언제, 오른쪽으로 밀면 끝내기, 길게 누르면 메뉴. 횟수가 있는 할 일은 원을 누를 때마다 하나씩 올라간다(누름마다 하나 더하기 명령, 두 기기 동시에도 모두 셈). (2) 폰 폴더 목록: 이름·다음 할 일·지난 일만 남기고, 안에 폴더 만들기와 합치기 먼저 묻기. 안에 만든 폴더를 서버가 거절하면 맨 위에 만들고 말한다. (`FLOWME_ALPHA_TU_QUIET=row,today,touch,folder`, 미리보기 계정만) (3) 자세히를 연 채 지우면 화면이 비던 오류를 고쳤다(12/22 15:47 판부터 있었음, 모든 계정). DB 변경 없음. 조각마다 독립 리뷰, 그 뒤 고침은 총괄이 읽었다. 새 실패 없음. 실기기와 실계정은 확인하지 않았다. 되돌리기: `35008f86`(`dpl_ESR9kGqN…`) promote와 QUIET 값을 row,today로.
- 앞 판: **12/23 08:02 운영판은 `35008f86`이다**(배포 `dpl_ESR9kGqN…`, BUILD `jAIFz_Jx…`). (1) 새 모양 오늘에서 다른 날을 골라 볼 때: 고른 날부터 21일 월, 어제, 오늘, 내일이 같은 모양의 제목으로 나뉜다(전에는 오늘 제목이 없어 어제 일처럼 이어졌다). 날짜 옆 오늘로로 돌아온다. 오늘이 아닌 날은 남은 일이 먼저, 끝낸 일과 이날 기록은 그날 끝에 한 줄로 접힌다. (2) 날짜 A 저장 계정에서 여러 할 일의 날짜를 한꺼번에 바꾸는 버튼(폴더 모두 오늘로·날짜 빼기, 이번 주 할 일 고르기, 고르기 옮기기, N건 옮기기)이 다시 저장된다. 할 일마다 요청 하나, 알림과 되돌리기는 하나. 날짜가 이어진 할 일은 그대로 두고 하나씩 옮기라고 말한다. 스위치와 DB 변경 없음. 한꺼번에 옮기기는 리뷰 FIX 두 번 뒤 범위를 줄였고 총괄이 저장 코드를 읽었다. 전체 검사에서 새 실패 없음. 실기기와 실계정은 확인하지 않았다. 되돌리기: `84aef241`(`dpl_AQrtyyqc…`) promote.
- 앞 판: **12/23 03:45 운영판은 `84aef241`이다**(배포 `dpl_AQrtyyqc…`, BUILD `LkMW0yny…`). (1) 새 모양 둘째 조각: 폰 오늘의 순서와 위쪽을 새로 그렸다. 지난 일이 한 줄이 되고 마감 지난 것이 있으면 몇인지 함께 말한다. 폴더 이름이 묶음 제목으로 들어가고, 하위는 안 끝낸 첫 하나만 보인다(시간 있는 하위와 쓰는 중인 하위는 늘 보인다). 뒤 날짜는 날짜 옆 +로 쓴다. 설정은 ⋯ 안에 있고 하루씩 넘기는 화살표는 없다(`FLOWME_ALPHA_TU_QUIET=row,today`, 미리보기 계정만, 기기마다 지금 모양으로 돌아갈 수 있다). (2) 앱을 여는 중에 스크립트 파일을 못 받으면 멈춰 있지 않고 다시 열기 버튼을 보인다(스위치 없음). DB 변경 없음. 조각은 독립 리뷰, 그 뒤 고침 두 개와 다시 열기는 총괄이 읽었다. 전체 검사에서 새 실패 없음, 390과 360에서 확인. 실기기와 실계정은 확인하지 않았다. 되돌리기: 조각만 끌 때는 값을 `row`로 바꿔 다시 배포, 앱은 `0a37c003`(`dpl_Hi6veeuW…`) promote.
- 앞 판: **12/23 00:25 운영판은 `0a37c003`이다**(배포 `dpl_Hi6veeuW…`, BUILD `2-RAPnJR…`). (1) 새 모양 첫 조각: 폰 오늘의 할 일 줄을 새로 그렸다. 줄의 ⋯와 언제 칸을 없애고, 누르면 아래에 내일로·언제·폴더·자세히·더보기가 나온다. 상위 할 일의 원은 끝낸 하위만큼 찬다. 화면 ⋯에서 기기마다 지금 모양으로 돌아간다(`FLOWME_ALPHA_TU_QUIET=row`, 미리보기 계정만). (2) 다른 날에도 추가한 반복을 그 반복의 기록으로 센다. 12/22 15:15부터 12/25 0시까지 만든 이름이 같은 할 일은 기록 탭에서 물어보고, 답한 것만 잇는다(`FLOWME_ALPHA_TU_REPEAT_LINK`, 모든 계정). 서버는 `from_repeat` 값을 받게 함수 하나를 먼저 바꿨다(12/22 23:58, 데이터 변경 없음). 각각 독립 리뷰 READY, 마지막 작은 고침 두 개는 총괄이 읽었다. 전체 검사에서 새 실패 없음. 실기기와 실계정은 확인하지 않았다. 되돌리기: `2976598e`(`dpl_DVNfD12v…`) promote 뒤 환경변수 두 개도 지운다. 이어 둔 할 일의 장소·목표·링크 고치기만 앞 판에서 거절되고 잃는 것은 없다.
- 앞 판: **12/22 22:29 운영판은 `2976598e`이다**(배포 `dpl_DVNfD12v…`, BUILD `OF6Qt7DK…`). 세 가지가 들어갔다. (1) 열 줄 넘게 붙여 넣으면 물음과 글이 사라지던 문제를 고쳤다(PC와 폰, 스위치 없음). 답하지 않고 닫으면 글은 저장하지 못한 글에 남는다. (2) 개인 폴더 합치기: 안쪽 폴더끼리, 안쪽을 바깥으로 합친다. 폴더 메모와 기준 날은 옮겨지지 않는다고 먼저 말하고, 휴지통에서 할 일까지 되돌린다(`FLOWME_ALPHA_TU_FOLDER_MERGE`, 18:13에 설치한 함수를 쓰기 시작). (3) 옮긴 반복 회차를 원래 날의 기록으로 센다. 옮기고 안 한 것은 놓침이 된다(`FLOWME_ALPHA_TU_REPEAT_RECORD`, 읽기만 바뀜). 두 스위치 모두 모든 계정에 켰다. 세 가지는 각각 독립 리뷰 READY, 합친 뒤 고침 세 개는 총괄이 읽었다. 전체 검사에서 새 실패 없음. 실기기와 실계정은 확인하지 않았다. 되돌리기: `13f08e63`(`dpl_7WGZLmVT…`) promote 뒤 환경변수 두 개도 지운다. 서버 함수는 그대로 둬도 된다.
- 앞 판: **12/22 19:03 운영판은 `13f08e63`이다**(배포 `dpl_7WGZLmVT…`, BUILD `QbpEEJiR…`). 옮긴 반복 회차를 원래 날과 다른 날로 다시 옮긴다. 하위 있는 할 일의 폴더, 시간 칸 있는 할 일과 일정의 날짜도 바꾼다. 이 넷은 연결돼 있을 때만 되고, 화면에서 본 것과 다르면 저장하지 않고 말한다(서버 함수 `flowme_tu_place_v1`). ⋯와 PC 왼쪽 폴더로 끌기로 할 일 하나의 폴더를 바꾼다. 여러 개를 골라 폴더를 옮기는 것은 막고 하나씩 옮기라고 말한다. 스위치 `FLOWME_ALPHA_TU_RULEFIX2B`를 켰고 모든 계정에 적용된다. 2c2와 2e2는 각각 독립 리뷰 READY, 합친 부분은 총괄이 읽었다. 실기기와 실계정은 확인하지 않았다. 되돌리기: `98e9a262`(`dpl_BSHcRHEZ…`) promote 뒤 환경변수도 지운다. 서버 함수는 그대로 둬도 된다.
- 앞 판: **12/22 15:47 운영판은 `98e9a262`이다**(배포 `dpl_BSHcRHEZ…`, BUILD `j-I_g_iN…`). 남은 하위가 모두 내일 이후인 위 할 일에 '하위 12/23부터 · 오늘에서 빼기' 줄이 나온다. 누를 때만 위 할 일의 날짜가 빠지고 되돌릴 수 있다. 자기 날에 따로 보이는 하위는 제목 뒤에 '· 위 할 일 이름'이 붙는다. 스위치 `FLOWME_ALPHA_TU_PARENT_WHEN`을 켰고 모든 계정에 적용된다. DB와 저장 코드 변경은 없다. Claude 리뷰에서 막힌 '저절로 빼기'는 없앴고, 그 뒤 차이는 총괄이 읽었다. 실기기와 실계정은 확인하지 않았다. 되돌리기: `8367771b`(`dpl_2RN81L5x…`) promote 뒤 환경변수도 지운다.
- 앞 판: **12/22 15:15 운영판은 `8367771b`이다**(배포 `dpl_2RN81L5x…`, BUILD `kwpU1otr…`). 반복 할 일의 한 회차를 다른 날에도 넣는다: 옮긴 뒤 알림의 '○요일도 남기기'와 메뉴의 '다른 날에도 추가'. 스위치 `FLOWME_ALPHA_TU_REPEAT_ADD`를 켰고 모든 계정에 적용된다. DB 변경은 없다. Claude 리뷰 READY, Codex 재리뷰 FIX(응답을 잃은 뒤 다른 기기 기록을 덮음) → 고친 차이를 총괄이 읽고 배포. 응답을 잃으면 먼저 누른 체크는 거절되고 창에 남는다. 실기기와 실계정은 확인하지 않았다. 되돌리기: `565fbfa9`(`dpl_Auoqv37i…`) promote 뒤 환경변수도 지운다.
- 앞 판: **12/22 11:57 운영판은 `565fbfa9`이다**(배포 `dpl_Auoqv37i…`, BUILD `5Zc-mJo0…`). PC 1280px 이상에서 목록과 시간표가 휠과 키로 따로 움직이고, 하루 메모의 제목과 글이 겹치지 않는다. 모양 규칙만 바꿨고 스위치와 DB 변경은 없다. 총괄이 직접 리뷰했고 브라우저 검사를 통과했다. 터치패드와 실기기는 확인하지 않았다. 되돌리기: `0bcbbb51`(`dpl_9YtvamRu…`) promote.
- 앞 판: **12/22 10:50 운영판은 `0bcbbb51`이다**(배포 `dpl_9YtvamRu…`, BUILD `dmsiuIIe…`). 되돌리기를 고친 판이고 모든 계정에 적용된다. 스위치와 DB 변경은 없다. 날짜나 폴더를 옮긴 뒤 되돌리면 그 옮기기만 되돌린다(전에는 앞서 만든 할 일이 지워질 수 있었다). 거절된 옮기기도 기록에 한 자리를 가진다. 할 일을 만든 것을 되돌리면 이름과 되살리기가 나온다. Claude 독립 리뷰 READY, task-unit 전체 검사에서 새 실패 없음, 브라우저 검사 통과. 실기기와 실계정은 확인하지 않았다. 되돌리기: `08466f7c`(`dpl_5dgjykXK…`) promote. 다음 판(2e)으로 넘긴 것: 보관한 폴더에서 꺼낸 일의 되돌리기 거절, 되살린 뒤 다시 되돌리기, 두 번째 탭을 연 뒤 거절된 옮기기.
- 앞 판: **12/22 05:45 운영판은 `08466f7c`에 스위치 `FLOWME_ALPHA_TU_RULEFIX2`를 켠 판이다**(배포 `dpl_5dgjykXK…`, BUILD `3HVIGyvc…`, 같은 커밋). 사용자 확인을 받고 켰고 모든 계정에 적용된다: 받은 Flow '잠시 멈추기'와 다시 시작하기, 날짜 저장 새 방식에서 '하는 중' 되돌리기. 되돌리기: `dpl_BzyN4Q6i…`(같은 커밋, 스위치 꺼짐) promote.
- **12/22 04:45 `08466f7c` 첫 배포**(배포 `dpl_BzyN4Q6i…`, BUILD `4opwybqL…`). 아래 `23631c8f`에 '다른 날에 쓰기' 통합판(`1c3b8be3`)을 합친 판이다. 스위치 `FLOWME_ALPHA_TU_ADD_OTHER_DAY`를 켰고 미리보기(today-v4) 계정에만 보인다. 오늘 목록이 8일 치 날짜 한 장으로 이어지고 날마다 '+ 할 일 쓰기' 줄이 있다. 그날 마지막 빈 줄에서 Enter를 누르면 다음 날로 넘어간다. 폰은 날짜 띠, + 빠른 쓰기는 '넣고 계속'(이 기기 저장이 끝날 때까지 칸이 '넣는 중…'으로 잠김), +를 끌어 어느 날에나 넣고 PC는 시간표 칸에도 놓는다. 모든 계정: '최근 변경 되돌리기'와 ↶는 이 화면을 연 뒤의 변경만 보여 준다. 새로고침하면 비어 있다(새로고침 뒤 되돌리기가 할 일·메모를 지우던 운영 버그를 막음). DB 변경 없음. Codex 리뷰 READY(int2), 병합 확인 READY(int3). 되돌리기: `23631c8f`(`dpl_7DuMB1Q3…`) promote 또는 스위치를 끄고 재배포(스위치를 꺼도 되돌리기 범위 규칙은 그대로). 예전 판에도 있던 되돌리기 문제 둘은 [진행판](backlog.md)으로 넘겼다.
- 앞 판: **03:35 `23631c8f`**(배포 `dpl_7DuMB1Q3…`, BUILD `s8mGl5rT…`). 규칙 감사 2차 첫 조각이다. 03:20에 운영 DB 함수 4개를 먼저 바꿨다(`rulefix2_state_v1`). 모두에게 늘 켜짐: '하는 중' 시작을 늦게 되돌려도 그 사이 다른 기기가 멈추거나 다시 시작했으면 서버가 그쪽을 지킨다, 보류된 스낵바 되돌리기는 다시 시도해도 효과를 지킨다. 스위치 `FLOWME_ALPHA_TU_RULEFIX2`(운영 꺼짐) 뒤: 멈춘 받은 Flow 다시 시작하기(감사 4), Date A의 '하는 중' 되돌리기(감사 13). '여기까지만'(감사 5)은 다음 조각으로 넘겼다. Codex 리뷰 FIX → FIX → READY. 되돌리기: `30897160`(`dpl_Cut4cpZv…`) promote. 새 DB 함수는 옛 앱과 맞물려 그대로 둬도 된다.
- 앞 판: **12/22 01:40 운영판은 `30897160`이다**(배포 `dpl_Cut4cpZv…`, BUILD `m7PLcEG2…`). 규칙 감사 1차 수정이다. 모두에게 늘 켜져 있고 스위치·DB 변경은 없다. 시간표 칸 해제는 이 기기가 본 값을 보내서, 다른 기기에서 옮긴 칸은 남기고 '다른 기기에서 바뀐 칸은 그대로 뒀어요'를 보인다. 이 기기의 저장 대기 뒤에 건 해제도 한 번은 간다. 시간표 제목이 2,000자를 넘으면 자르지 않고 '저장하지 못한 글'에 통째로 남긴다. 안 끝낸 할 일의 폴더를 바꿀 때 날짜·마감 연결이 풀릴 상황이면 보내기 전에 멈춘다. 고칠 때까지 숨긴 것: 받은 Flow '잠시 멈추기', 하위가 있는 할 일의 '폴더로 만들기'(확인 때 다시 봄), '오늘 끝낸 일' ⋯의 날짜 고르기, '하는 중으로' 스낵바 되돌리기. Codex 리뷰 FIX → FIX → READY. 되돌리기: `7ace9ccd`(`dpl_526oPNfU…`) promote. 다음: 2차(서버 날짜·폴더 한 경로, 감사 항목 5·6·7·9·10·11, 마감 규칙, 위 할 일 규칙).
- 앞 판: **12/21 20:30 운영판은 `7ace9ccd`다**(배포 `dpl_526oPNfU…`, BUILD `i9mwn0Ar…`). 오늘 탭 '오늘 끝낸 일'의 끝낸 할 일에도 ⋯ 메뉴가 생겨 '폴더 바꾸기'로 다른 개인 폴더나 '폴더 없음'에 옮긴다. 끝낸 날은 그대로다. 되돌리기는 서버가 적용한 뒤 스낵바에서만 된다. 하위 일, 하위 일이 있는 일, 날짜·마감 연결이 있는 일, 반복 회차, 받은·공개한 Flow 폴더, 보관한 폴더는 막는다. 스위치 FLOWME_ALPHA_TU_ORGANIZE_DONE, DB 변경 없음, Codex 4차 READY. 되돌리기: `ed272049`(`dpl_4use1MNf…`) promote 또는 스위치 끄고 재배포. 다음: 끝낸 일 날짜 옮기기와 정리 조각 2~, '다른 날에 쓰기' v4는 사용자 결정 대기.
- 앞 판: **12:20 운영판은 `ed272049`다**(배포 `dpl_4use1MNf…`, BUILD `27fF7WC3…`). 마우스 PC(1024px 이상)의 Flow 탭이 목록 칸 + 읽기 칸(최대 700px) + 단계·팁 옆 패널로 바뀐다. 제목 나눔·줄 제한·10단계 접기, 필터 선택 해제, 날짜 옮기기 규칙, 모달 포커스, 저장 안 한 팁 초안 보호도 들어갔다. 스위치 FLOWME_ALPHA_TU_FLOW_PC(FLOW_V12 안, 폰은 그대로), DB 변경 없음. 되돌리기: 스위치 제거 후 재배포 또는 `b09e4e9c`(`dpl_4QuHBRip…`) promote. 다음: 팁 인라인 미리보기, 카드의 반복 줄·바로 완료, 오늘 탭 PC 휠.

## 12/22 아침 한눈에서 옮긴 배포 기록

- 앞 판: **12/21 10:55 운영판은 `b09e4e9c`다**(배포 `dpl_4QuHBRip…`, BUILD `7zBXIKeg…`). Flow 탭 시뮬레이션 수정 묶음이다. 완료 수 한 가지 표기, 밀린 일 날짜, 멈춘 Flow 다시 시작하기, 검색 로딩·실패·빈 상태, 토스트가 탭 바 위로, 폴더 메뉴 'Flow로 보내기'. FLOW_V12 안에서 나가고 DB 변경은 없다. 되돌리기: `c35a784e`(`dpl_D6eRk38Y…`) promote. 다음: PC Flow 탭 배치 C(Codex 리뷰 중).
- 앞 판: **12/21 07:15 운영판은 `c35a784e`다**(배포 `dpl_D6eRk38Y…`, BUILD `CYiACgh4…`). 시작한 Flow는 Flow 페이지·Flow 탭 카드 ····단계 시트의 '그만두기' 하나로 잠시 멈추거나 폴더째 휴지통으로 보낸다(지울 개수를 먼저 보여 주고, 바뀌면 다시 확인). 되돌리기: `eed2760b`(`dpl_CGUnrost…`) promote.
- 앞 판: **06:25 운영판은 `eed2760b`다**(배포 `dpl_CGUnrost…`, BUILD `NKII6zNV…`). 공개 목록 밖 Flow(링크 공유 등)를 시작했으면 앱 안 Flow 페이지가 '공개가 끝났어요' 대신 내가 받은 내용을 보여 준다. 되돌리기: `9bd1e20a`(`dpl_7y1PnNCk…`) promote. 다음: '그만두기' 입구 하나(리뷰 중).
- 앞 판: **05:20 운영판은 `9bd1e20a`다**(배포 `dpl_7y1PnNCk…`, BUILD `iryAfVuo…`). v12 다듬기: 오늘 탭 Flow 줄의 'N일째 · 팁 N개 ›'가 제목 칸 안으로, Flow 폴더 머리에 '오늘: 단계 ›'. 되돌리기: `0ca8449e`(`dpl_9ojrkKAd…`) promote.
- 앞 판: **04:20 운영판은 `0ca8449e`다**(배포 `dpl_9ojrkKAd…`, BUILD `nU0W1yIw…`). Flow 단순화 v12를 켰다: 처음 온 사람은 무엇인지·시작하기·하루 한 단계만 본다. 시작은 한 번 누르면 끝(날짜가 필요한 Flow만 날짜 하나), 오늘 탭 Flow 줄은 'N일째 ›' 한 줄, 완주는 한 줄·공개 범위·남기기. 되돌리기 버튼은 없음(폴더에서 지움). 스위치 `FLOW_V12` 켬, DB 변경 없음. 되돌리기: `FLOW_V12` 끄고 재배포 또는 `0c31aea2`(`dpl_9ehvGknh…`) promote.

## 12/22 새벽 한눈에서 옮긴 배포 기록

- 앞 판: **12/21 03:00 `0c31aea2`**(배포 `dpl_9ehvGknh…`, BUILD `r0GztTdb…`). Flow 깊은 화면 v11(단계 비교·메뉴, 만든 사람 고치기, 완주, 관리)을 켰다. 서버: 공개 Flow 31번째도 열림, 목록 (시각, id) 커서, 첫 화면 새 판 요약, 계정 지우기는 남의 기록이 사라지면 거절, 달력 즉시 Esc. 스위치 `FLOW_V11` 켬, `FLOW_V12`는 꺼 둔 채 포함(단순화 v12는 3차 수정 중). DB p3srv 적용(앱 다음). 되돌리기: DB rollback.sql 먼저, 그다음 `356c6fbf`(`dpl_3qir1cJj…`) promote.
- 앞 판: **12/20 22:30 `356c6fbf`**(배포 `dpl_3qir1cJj…`, BUILD `G9BpyXMw…`). 휴대폰에서 오늘 탭을 다시 누르면 할 일과 시간표가 바뀐다(선택일 공유, 입력 중엔 저장 먼저, 처음 3번 안내). 스위치 `TODAY_TAB_TOGGLE`, DB 변경 없음. 되돌리기: `4a20394a`(`dpl_B8f4eLon…`) promote.

## 12/21 밤 한눈에서 옮긴 배포 기록

- 앞 판: **12/20 20:35 `4a20394a`**(배포 `dpl_B8f4eLon…`, BUILD `ESG83b4s…`). Flow 페이지 v10: 표지와 주 버튼 하나, 한 줄 단계 목차(D-칩·주 범위), 단계는 공통 시트, 내 사본은 진행·실제 날짜. 첫 화면 소식은 연결선 없이 최신순, 같은 날 새 Flow는 묶는다. 공개 페이지 날짜 입력이 0002년으로 저장되던 버그를 고쳤다. 팁 화면 문구 정리, 공개한 Flow 카드 미리 보기·고치기. 스위치 `FLOW_V10` 켬, DB 변경 없음. 되돌리기: `654cc07f`(`dpl_FEUH4NFA…`) promote.
- 앞 판: **12/20 18:45 `654cc07f`**(배포 `dpl_FEUH4NFA…`, BUILD `2NjTT9PT…`). 앱을 되돌릴 때는 직전 판 `e4a62bc0`(`dpl_FGbhTcCD…`)을 promote한다. [운영·되돌리기](ops.md)

## 12/15 아침 한눈에서 옮긴 배포 기록 (12/15 새벽 통합판부터 거슬러 올라감)

- 그 앞 12/15 통합판 `094f5b4d`(`dpl_2EdVZC9gZy6QnS3bs84KsyW45rpE`, `bdzvvykqp`, BUILD `d4Lq8tXPNeko6vUGMLioY`)는 12/15 새벽 2시 20분께 배포했다(브랜치 `claude/int-20261215`, 기준판 `083347b0`). 메뉴 ③④ `04f8b6f7`과 후기 지우기 `3ffe3df3`을 합친 판이다. 메뉴 ③: Flow 탭이 자기 화면이 됐다. 받은 Flow는 카드로 보이고 카드마다 진행 막대·다음 할 일·원본 보기·옵션이 있다. 제작자에게는 보낸 것과 '+ 만들기'가, 그 밖 계정에는 내 Flow와 예시 보기가 나온다. 둘러보기와 후기는 자리만 있다. 폴더 보드의 'Flow 열기'는 빠졌다. 메뉴 ④: 폴더 안과 PC 오른쪽의 캘린더를 뺐다. 폴더 ⋯ '캘린더에서 이 폴더만 보기'가 그 폴더 기간으로 캘린더를 열고('이 폴더 기간으로' 버튼, '모든 폴더'로 해제), PC 달 칸에 끌어 놓을 수 있다. 진척은 기준 날을 빼고 센다. 다시 시작(v1.4 사본)을 고쳤다. 제작자 문은 Flow 탭과 허브의 '+ 만들기'만 제작자에게 열고, 개인 초안은 모든 계정에서 그대로다. 후기 지우기: 공개 여부는 서버가 기준이고, 본 판일 때만 지운다. '지웠어요'는 서버가 ok를 준 뒤에만 나오고, 다른 곳에서 고쳤으면 '다른 곳에서 고쳤어요'가 나온다. 메뉴 ③④는 Codex 1차 FIX(P1 5건), 2차 FIX(나머지) 뒤 마지막에 총괄이 diff를 읽고 READY로 봤다. 후기 지우기는 Codex SQL 1·2차 FIX 뒤 3차에서 총괄이 READY로 봤다. task-unit 3,568 통과·실패 0, npm test, tsc 오류 수 99, 빌드, 실제 실행기 3104, check-facts -Candidate PASS 7, 브라우저 1440·390. 배포 뒤 health 200(새 BUILD), /alpha 200, 공식 Flow 4개와 시험 Flow 200, Vercel 오류 로그 0. 넘긴 P3: v1.4 사본의 '기준일 바꾸기'는 서버가 거절하고, 날짜 되돌리기는 같은 기기에서 뒤에 옮긴 것을 되돌린 경우 순서를 그대로 둔다(안전한 쪽). 실기기·실계정 확인은 아직이다. 오늘 밤 운영 DB 변경 3건은 아래 운영 기록에 있다. 그 앞 고리 시험 작은 수정 `083347b0`(`1nckzj93z`, BUILD `6tLp9ayfRStSUOdatMF6w`)는 12/15 새벽 1시 10분께 배포했다(브랜치 `gemini/loopfix-20261215`, 기준판 `311ac409`). 고리 시험에서 나온 작은 수정 5개다. 예전 구조 글이 있는 계정의 /alpha 안내 화면을 정리하고 '새 화면으로 옮기기' 버튼 하나만 뒀다. 같은 Flow를 다시 담으면 '이미 따라 하는 중이에요'와 [그 폴더 열기]·'새 폴더로 하나 더'가 나온다(지운 폴더는 가리키지 않는다). '12월 19일(토)' 줄에서 '(토)'가 제목에서 빠진다. 보내기 미리 보기가 작성자의 단계 순서를 지키고, 이미 보낸 링크는 보낸 순서·묶음 그대로 고칠 수 있다. 가져오기 미리 보기에서 날짜 없는 단계는 '지난 날짜'에 들어가지 않는다(받는 사람이 이미 고른 건 유지). Gemini CLI(agy)와 Claude가 만들었고, Codex 1차 FIX(P1 4건) 뒤 고쳐 총괄이 diff를 읽고 READY로 봤다. task-unit 3,545 통과·실패 0, tsc 오류 수 99, 빌드, 실제 실행기 3104, check-facts -Candidate PASS 7. 배포 뒤 health 200(새 BUILD), /alpha 200, 공식 Flow 4개와 시험 Flow 200, Vercel 오류 로그 0. 넘긴 P3: 새 묶음 열쇠가 예전 판에서 빠진 묶음 열쇠를 다시 쓸 수 있고, 보낸 링크의 단계 순서를 앱에서 바꿀 길이 없다. 실기기·실계정 확인은 아직이다. 그 앞 메뉴 ① `311ac409`(`jiope81cm`, BUILD `gvpYUaLSsEj5hupsZKVV5`)는 12/14 밤 11시 15분께 배포했다(브랜치 `claude/menu1-20261214`, 기준판 `ba819afb`). 메뉴 트리 v2 ①이다. 아래 탭은 오늘·캘린더·폴더·Flow 넷이고, Flow 탭은 ③ 전까지 Flow 허브를 연다. 찾기·설정은 탭에서 빠져 모든 새 화면 머리의 🔍·⚙로 옮겼다(PC는 Ctrl+K로 찾기). 찾기 필터는 전체·할 일·메모·지운 것(복구)이다. 설정에서 '여러 줄 고르기'와 '캘린더 연결 준비 중'을 빼고, '예전 글 보기'는 계정 아래로 옮기고, '복구'를 '지운 것'으로 바꿨다. 오프라인에서 Flow 탭을 누르면 "연결되면 열 수 있어요"가 나오고, 줄을 고치는 중에 찾기를 열면 먼저 저장한다. Codex 1차 FIX 뒤 고쳐 총괄이 diff를 읽고 READY로 봤다. task-unit 3,537 통과·실패 0, tsc 오류 수 99, 빌드, 실제 실행기 3104, check-facts -Candidate PASS 7. 배포 뒤 health 200(새 BUILD), /alpha 200, 공식 Flow 4개와 시험 Flow 200, Vercel 오류 로그 0. CLI는 업로드 뒤 'Not authorized'로 끝났지만 배포는 빌드되어 Ready가 됐다. 실기기와 한글 조합 중 Ctrl+K는 아직 확인하지 않았다. 그 앞 12/14 통합판 `ba819afb`(`mwbawbp9t`, BUILD `m4qoHfq0IToR2-QaTaYQm`)는 12/14 밤 10시께 배포했다(브랜치 `claude/int-20261214`). 세 가지가 들어갔다. ① 메뉴 트리 v2 ②: PC 오늘 오른쪽은 그날 하루만 보이는 '그날 시간'이고, 캘린더에 3일·주·달·년 보드가 생겼다. 지난 날을 누르면 그날 끝낸 일이 보이고, 주·달 머리에 'N개 끝냄'이 나온다(목록과 같은 계산 하나). 끝낸 하는 중은 끝낸 날에, 주·월 반복은 그 기간 줄에 놓이며, 3일 보기는 고른 날을 포함한다. Codex 2회와 총괄 3차 검토를 거쳤다. ② '완료'는 할 일 끝내기에만 쓴다. 창 닫기와 편집 끝은 '닫기'(기록 창 머리, 날짜 줄, 줄 메뉴판, 가져오기 폴더 이름), 새 줄 넣기는 '추가'다. ③ 페르소나 시뮬레이션에서 나온 수정(Gemini CLI 개발, Codex 2회 검토): [한 번 더 하기] 멈춤 해결, 만드는 중 초안을 다시 열면 링크 미리 보기와 폴더·공유 안내, '링크로 보냄' 배지, 넣을 때 뺀 줄은 다시 열어도 발행해도 빠짐, 링크 상태를 모르면 공개/비공개 표시 안 함, 토스트는 버튼 있으면 10초·없으면 6초이고 마우스나 포커스가 있으면 멈춤, 반복 '날짜까지' 기본값은 3번째 회차(음력은 표를 읽은 뒤), 가져오기 시트는 큰 글씨에서 기준 날 이름이 쪼개지지 않고 줄별 날짜 미리 보기(6줄+'외 N개'), 옮기기 시트에 [오늘] 칩. 후기 공개 표시 수정은 Codex가 지우기 재시도 위험을 찾아 뺐다(예전 그대로, 본문·판 확인을 넣어 다시 설계). check-facts -Candidate PASS 7·WARN 0, task-unit 3,525 통과·실패 0, tsc 오류 수 99로 기준판과 같음, 빌드, 실제 실행기 3104, 브라우저 1440·390 확인. 배포 뒤 health 200(새 BUILD), /alpha 200, 공식 Flow 4개와 시험 Flow 200, Vercel 오류 로그 0. 그 앞 폴더 화면 1차 `9943fc1b`(`rb2oj3mxq`, BUILD `wFgzNhIMn0Ho3OZ4R-QRg`)는 12/14 저녁에 배포했다(브랜치 `claude/folder-ux1-20261214`). 폴더 이름을 그 자리에서 바꾸고, 폴더 설정은 시트 하나에 모았으며, 폴더 머리를 정리했다. 화면 폭 820 이하에서는 한 칸으로 보인다. 이름 바꾸기 자동 저장은 같은 계정이고 폴더가 아직 있고 이름이 그대로일 때만 한다. 카드의 D-숫자는 하나만 보인다. check-facts -Candidate PASS 7, 배포 뒤 health 200, /alpha 200, 공식 Flow 4개와 시험 Flow 200. 실폰 한글 이름 바꾸기와 실제 두 탭 확인은 아직이다. 그 앞 next59b `9b802f04`(`erlja0uzt`, BUILD `4AFxFzb8YViKrLDe91j4D`)는 12/14 17시대에 배포했고, 같은 코드를 반복 스위치를 켠 뒤 다시 배포했다(브랜치 `codex/next59-20261214`, next58e `0fdf83ca` → next59 `ecf2a16f` → next59b). 원인은 12/9 Vercel 이사 때 운영 환경 변수 `FLOWME_TU_SERIES_READ`/`WRITE`가 빠진 것이다. 그래서 series.put이 503 series-off로 거절됐고, 옛 앱이 쉬지 않고 다시 보내면서 계정 전체의 발행이 막혔다. 이 판부터 앱이 서버의 반복(기준 날 연결) 스위치를 따른다. 스위치가 꺼져 있으면 반복을 기준 날 연결 없이 저장한다. 저장 실패 뒤 재시도 간격은 1.5초에서 최대 60초까지 늘고, 탭끼리 같은 간격을 쓴다. 영구 거절이면 재시도를 멈추고 내용은 남긴다. 링크 만들기·공개는 저장이 덜 끝난 그 폴더만 막고, 보내기 직전에 공유 대기열을 다시 읽는다(읽기 실패면 막는다). 사용자 승인 뒤 운영 환경 변수 `FLOWME_TU_SERIES_READ`/`WRITE`=on을 되살렸다(처음 넣은 값이 맞지 않아 `--value`로 다시 넣음). 다시 배포 뒤 앱 seriesWrite가 켜졌고, 시험 계정에 쌓여 있던 반복 묶음이 apply_v2 200으로 저장됐다(대기 0). Codex 테스트 261·task-unit 3,487/3,491(실패 0), tsc 오류 수는 기준판과 같음, 실제 실행기 3104 OK, Chromium 390 두 탭 확인, check-facts -Candidate PASS 7. 독립 검토 1차 FIX(두 탭 이름 변경)를 next59b에서 고쳤고 총괄이 diff를 확인했다. 배포 뒤 health 200, /alpha 200, 공식 Flow 4개와 시험 Flow 200. 그 앞 next58e `0fdf83ca`(`iousbnjy5`)는 12/14 15시대에 배포했다. 오늘 목록 줄 편집을 안전하게 고쳤다. 줄 합치기·옮기기(Backspace 합치기, 메모로 전환, 하위로)는 화면 바로 위 줄이 실제로 같은 폴더·부모의 형제일 때만 하고, 동기화로 숨은 줄은 건드리지 않는다. Enter는 보이는 두 줄 사이에만 넣고 같은 순서 키를 바로잡는다. 빈 임시 줄을 지우면 앞 줄로 커서가 돌아온다. '업무에 할 일' 폴더 경계, 반복 제목 입력 중 포커스, 시각 줄 나누기, 편집 중 폴더 바꾸기, 펼침·스크롤 복귀도 고쳤다. 하위 줄의 메모로 전환은 부모로 가고, 끝나지 않은 메모 전환은 새로고침 뒤 다시 실행하지 않는다(제목만 남음). 줄 아래 폴더 이름을 누르면 그 폴더가 열리고, 시각 있는 줄은 폴더와 상관없이 시작 시각순으로 먼저 나온다. 반복 줄도 일반 줄과 같은 격자를 쓴다. Codex 검토 58b FIX → 58c FIX → 58d FIX 뒤 네 번째에서 끊고 총괄이 58e diff를 읽어 READY로 봤다. 테스트 261·3,480 통과, check-facts PASS 7, 배포 뒤 health·/alpha·공식 Flow 4개·시험 Flow 200. 그 앞 next57 `7167dc44`(`czqeuussk`)는 12/14 오후에 배포했다. 폴더 이름 바꾸기 입구를 넓혔다: 폴더 제목 누르기, ⋯ 첫 줄  PC·태블릿 왼쪽 폴더 목록을 모든 탭의 이동 목록으로 바꿨다. 폴더 탭과 같은 순서, 끝낸 폴더는 빠지고 열린 폴더 한 곳만 표시, 오늘에서 열면 폴더를 바꿔 다녀도  독립 검토의 P3 4건(후기 숨김 뒤 통계 재조회 실패 시 버튼 유지, 지운 회차 건너뛰기, 기준 날 이름 값 방어, 가져오기 시트를 열기만 해도 빈 공간이 생기던 것)과 제작자 통계 '끝까지'가 0명으로 남던 것을 고쳤다. Codex READY, Claude 독립 검토 READY, 운영 tu_flow_follow_v1 본문으로 SQL 변경 불필요 확인. 그 앞 next54 `0e69345d`(`kgs77t02x`)는 12/14 오전에 배포했다. 첫 판 고리 시험에서 나온 막힘을 고쳤다. 가입 전 사람이 링크에서 넣고 로그인하면 공간을 만든 뒤 가져오고(이미 데이터가 있으면 서버가 막음), 기본 오늘 화면에서도 체크 뒤 '후기 쓰기'가 열리며, 기준 날을 폴더 진행률에서 뺐고, '보낸 것'에 후기 수가 보이고, 후기 숨김 뒤 집계가 바로 바뀐다. Codex READY 뒤 Claude 독립 검토 READY(P3 4건은 next55). 그 앞 next53c(`dfa0fa39`, `o08j3cry6`)는 12/14 아침에 배포했다. 공식 Flow를 공개하다 찾은 결함을 고쳤다. 보낸 직후 고친 적 없는 "고친 곳 N개" 표시가 사라졌고(공식 계정 4건 모두 0건 확인), 넣은 글을 다시 넣으면 먼저 묻고, 비공개 초안이 원래 모양으로 열리고, 이미 만든 폴더에서도 기준 날 간격을 지킨 채 링크를 보낼 수 있고, 새벽 폴더 날짜가 현지 날짜로 나온다. 공개 글에서 개인 시작일과 네 번째 기준 날을 뺐고, 다른 탭의 늦은 저장이 새 초안을 덮지 않는다. 작성 → 독립 검토 FIX → 좁은 검증 FIX 뒤 두 번째 수정에서 끊고 배포했다(쓰는 계정이 시험·공식 둘뿐). 한계: 예전 링크에서 제목·규칙·기준 날이 같은 반복이 둘이면 같은 주소 갱신을 막는다. 그 앞 next46b(`7e9aa7fd`, `ocfcpcj4m`)는 12/14 06:50에 배포했고, next52 위에 거절된 이동 뒤처리를 더했다. 이동이 거절된 뒤 다음 편집이 장소를 예전 값으로 덮지 않고, 응답 전 되돌리기에서 거절된 날짜가 다시 보이지 않으며, 밀린 일 패널이 성공·실패를 바르게 표시한다. 독립 검토 FIX 뒤 별도 검증 READY(테스트 261·3,414 통과, 실행기·check-facts·WebKit 390·Chromium 1024 CPU 4배). 운영 /alpha 콘솔 오류 0. 그 앞 next52(`bc27dd1b`, `isqhrwteq`)는 12/14 아침에 배포했다. 반복 일정 시간을 바꿀 때 '이번만 / 이번부터'를 고르는 기능이 시험 계정에만 켜졌다(DB 함수 4개·열 1개 추가, 공식 계정과 다른 계정은 꺼짐). 그 앞 next51(`c7877bd2`, `gxqte6d2h`)은 '언제' 시트에서 자주 쓰는 시간 3탭·하위 할 일 시간 빼기 2탭·같은 자리 2주 달력, 폰 시간표에 '시간 없음' 카드를 길게 눌러 놓기(15분 단위, 되돌리기)가 들어갔다. 그 앞 next50(`d664345a`, `jkzo3nqli`)은 + 할 일의 폴더 행선지가 잘 보이고 폴더 페이지에서는 그 폴더가 미리 골라진다. 가입 동의 코드는 들어갔지만 스위치는 꺼져 있다. 그 앞 next48a(`f8d791f4`, `o6u72wq5o`)는 초대받은 제작자에게만 폴더 목록 위 '계획 만들기'가 보이고, 공개 목록이 꺼져 있으면 링크로만 공개한다. 그 앞 next44b(`91052ff1`, 12/13 23:50, `d5mayghky`)는 마감 날짜를 고치다 닫으면 0002년으로 저장되던 문제를 막았고(2000~2100년 실제 날짜만 저장), +가 마지막 줄 ⋯를 가리지 않으며, 편집 도구에 '메모로 전환'을 붙였다. 로그인 화면의 저장과 공개 안내가 이 판부터 보인다. 운영 시험 계정에서 오늘 화면을 확인했다. 그 앞 next42b(`794e14a7`, 21:28)는 저장 안내가 떠도 마지막 줄을 누를 수 있고, AI 나누기 안내를 사실대로 고쳤다. 시간표 블록 '다른 시간으로 바꾸기'로 세 번에 시간을 바꾸고 폰 블록 메뉴는 7개다. 독립 검토가 찾은 손잡이 한 번 탭 오작동을 고친 판이다. 반복 이번만/이번부터는 서버 변경이 필요해 보류했다. 운영 시험 계정에서 목록·시간표를 확인했다. 그 앞 next41(`52727b66`, 19:03)은 시각 없는 오늘 할 일에도 '언제'가 생겨 15시는 두 번, 내일도 두 번에 정한다. 하위 할 일 시간 지우기 안내, 시간표 '시간 없음' 끌기 안내, '하는 중' 아래 '기록'을 더했다. 화면만 바꿨고 운영 시험 계정에서 '언제' 창을 확인했다. 그 앞 next40e(`894d2670`, 18:26)는 I3: 날짜 없는 일을 이번 주 할 일로 고르기, 월요일 지난주 묶음 옮기기, 폴더 기준 날 고치기. 일반 동작은 next39c와 같게 묶고(대조 시험 6/6), 사파리 계열 여러 줄 고르기 터치를 고쳤다. 메뉴의 최근 변경 되돌리기가 일부만 되면 알린다. 독립 검토 두 차례 뒤 운영 시험 계정에서 오늘 화면을 확인했다. 그 앞 next39c(`7de59878`, 16:21)는 폰 오늘 목록이 탭 바까지 이어지고(아래 78px 빈 띠 없앰) Flow '다음' 안내 줄 모양을 옆 줄과 맞췄다. CSS만 바꿨고 운영 시험 계정에서 확인했다. 그 앞 next39(`b6f8174e`, 13:29)에서 폴더 ⋯에 고르기·정리하기·이 폴더 내보내기가 돌아왔고, 태블릿 오늘 왼쪽에 폴더 목록, PC 오늘 ⋯에 고르기가 생겼다. 바뀐 게 없으면 되돌리기가 꺼진다. 할 일 자세히에 '안 함'(반복은 '이번은 안 함')과 '다시 하기'가 생겼다. 운영 시험 계정에서 폴더 메뉴와 '안 함' 버튼을 확인했다. 그 앞 next38(`d4882274`, 11:43)은 날짜나 시각만 바꾸면 할 일 순서가 그대로 남고, 날짜 없음 묶음에서 끌어 옮기기가 제대로 된다. 보낸 링크와 순서만 달라졌으면 [보낸 순서로 되돌리기]가 뜬다. 운영 시험 계정에서 확인했다. 그 앞 next37(`b0da9a48`, 11:01)은 로그인한 폰 첫 방문자는 '앱에 담기'가 기본이고, 후기 0건이면 빈 후기 칸을 숨긴다. 제작자는 같은 주소에서 단계 날짜를 고칠 수 있다(순서가 바뀌면 막는다). 새 .ics는 뺀 단계를 ID로 기록한다. 그 앞 next36(`baf876bf`, 10:35)은 불필요한 후기 목록 404 요청을 없애고 캘린더 복귀 화면의 글자 겹침을 고쳤다. 그 앞 next35(`380a83fb`, 10:00)는 next34에 캘린더 복귀 링크(날짜·단계 유지), 카톡·인스타 'Safari에서 열기' 안내, 컴활 일정 7개(주간 마감은 메모로)를 합치고 AI 나누기 지시문을 고쳤다. 실제 호출에서 3문장 합성 글이 3단계로 나뉘었다. 시험 계정에는 첫 판과 AI가 모두 켜져 있다. 그 앞 next34(`7a8e20f0`, 09:28)는 AI 나누기 요청의 추론을 끄고 실패 원인을 로그에 남기며, '고친 내용 보내기' 확인을 브라우저 창 대신 화면 안 시트로 바꿨다. 그 앞 next33(`d7d68a10`, 03:52)에서 첫 판을 DB 스위치로 켜고 끄게 됐다. 08:40에 첫 판 DB(①②③′④)를 운영에 적용했고, 08:46부터 **시험 계정 한 명에게만 첫 판이 켜져 있다**. 만들기·따라 하기·공개 후기·고치기 한 바퀴와 20초 끄기 훈련을 통과했다. 초대 확대는 아이폰 확인 전까지 보류한다. 그 앞 next32(`dd577c08`, 02:56)는 next31b(`cac30184`, 02시대)에 첫 판용 후기 질문 변경, [이 단계 고치기], 판·발행일 표시, 일정마다 다른 주소, 했어요 ‘회’ 단위를 꺼 둔 채로 더했다. next31b에서는 하위 할 일 ⋯ 메뉴가 일반 할 일과 같아졌다. 못 쓰는 항목은 흐리게 두고 이유를 붙였다. 목표·%가 있는 하위 할 일은 원을 눌러도 바로 끝나지 않는다. 시간만 지우기가 생겼고, 저녁 알림 줄은 숨겼다. 첫 판의 후기 관리, Flow 페이지(제작자 표시, 앞 판 기록, 더 보기, 신고 한 줄, 같은 주소 수정 확인)와 '보낸 것' 목록이 들어갔지만 **첫 판 스위치는 모두 꺼져 있다**(paste-split 404). next30b(`df50742b`, 12/13 00:15)의 오늘 목록 정리는 그대로다.

## 운영 기록 (아래 12/2 단락은 옛것, 12/7 이후 줄이 최신)


- **12/9 23:0x 운영 = next16b c001d22f on Vercel** (BUILD ugS4QO7HrBojbs05GgAEk; Codex 033fd86c FIX1 → 09896401 FIX1 → c001d22f FIX2 중 P3 2건, health 200·/alpha 200·/alpha/login 200·/alpha/old 307·/my 200, 함수 로그 5xx 0). 롤백 = ME871a.

- 운영 앱: **`ad7c2f0a` / `ccJ183cQhv1z2Mein2OeE`**(`claude/int-20261202b`), release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-int-ad7c2f0a-review-r3-20261202/release`. 런처 env: `FLOWME_TU_MIN_READ=2`, `FLOWME_TU_FIELDS_WRITE=on`, `FLOWME_TU_TIME_BLOCKS_WRITE=on`, `FLOWME_ALPHA_OLD_SCREEN=closed`. 12/2 오후 DEPLOYED(Inspect 1,106초, 배포 1,225초, CPU UNDER_60). 3105·외부 /alpha 200 + BUILD, /alpha/old 307, /f 404, 503 read-level, 수준 2 + 가짜 토큰 401.
  - 담긴 것: 시간 조각 화면(Gemini 4 Neon이 5회차로 작성, Claude 리뷰 4회): 폰 꾹 눌러 옮기기·길이(조각만 5분), PC 끌어 놓기, 하루 4칸, 승격 때 '걸리는 시간' 자유 글 보존, 다른 기기 충돌 때 조각을 지우지 않게 두 명령으로 나눔. 현재 시각 줄 블록 위(1.5px), 블록 폴더 이름(높이 기준). PC 하는 중 날짜 머리 아래 한 줄 요약. 폰 달력 날짜 눌러도 키보드 안 뜸·쓰기 때 주간 띠. 접근성 묶음 6(대비 토큰, 44px, 150%, 키보드 ↑↓, 태블릿 '이번 달 안에'). G-02 1,016,149B.
  - 복귀: 조각 행이 생긴 뒤에는 `flowme-combined-d2895e13-t2-rollback-r3-20261202/release`(d2895e13 + 네 env 줄)를 그 세대에 연결해 씀. TIME_BLOCKS_WRITE는 끄지 않음.
- 이전: d2895e13 / 4x9YjdL1…(12/2 낮, 묶음 3·5 + 새 칸 쓰기).
- 기획 진행(12/3 새벽): 이번 묶음 기획 **BATCH-PLAN v1.4** — 원칙 8개(박힌/이어진 날짜, 이정표, 바뀜 알림 하나, 미리 보기 한 장 등) + 시안 M1~M7(Gemini 23개 지적 반영) + 결정판 5~7차 모두 추천대로. 콘텐츠 스트레스 시험(합성 Flow 39개 · 단계 1,576 · 60일 390회): 원칙 위반 0, 가장자리 6곳은 원칙을 넓혀 고침. 2차 시험(유튜브·공공기관 글, 폰 오타)과 시안 고침 진행 중. 다음: 기술 설계 + DB(D7) 초안. 개발 끝나면 평가 2회차를 1회차와 같은 방법으로.
- 개발 진행(12/3): v1.4 네 갈래 개발 끝 — 데이터 층 `claude/batch-v14-data-20261203` e26b7a82, 글 읽기 `claude/batch-v14-parse-20261203` 88e068a8, 가져오기 미리 보기 `gemini/import-ui-v14-20261203` 5e2fdb9b, 폴더·오늘 `gemini/folder-today-v14-20261203` 9092449d(새 화면은 `V14_UI` 뒤, 기본 꺼짐). 합치기 `claude/int-v14-20261203` 진행 중 → Codex 코드 확인 → 합성 데이터 로컬 확인 → DB(함수 5개 넓히기, 표 변경 없음, 초안만)·배포는 따로 여쭘. 진행판·작업판 12/3 기준으로 다시 씀.
- **12/7 03:5x 운영 = next14d 8a5e4432 (폰 뒤로 = 가장 나중에 연 것부터 닫기·쓰던 글과 한글 조합 지킴·오늘 맨 아래에서 종료 안내(미리보기 계정), 반복 나눈 날 진행률이 새 반복에, 날짜 칩 한 달 뒤·지난달/다음 달 보기, 폴더 만들기 되돌리기 뒤 포커스, PC 빈 목록 첫 줄은 오늘, 체크 재시도 성공 문구, 닫으면 여는 버튼으로 포커스, PC 시간표 넘침·45분 칸 시각)** (BUILD YLdjCMj-SCWUztOXu6q0P, `claude/next14d-20261207`, release `D:/flowme-work/codex/releases/flowme-next14d-8a5e4432-20261207/release`(C: 여유 2.4GiB라 처음으로 D:에), manifest badb4743, 런처 7줄, Inspect 924초·Deploy 984초 DEPLOYED, CPU UNDER_60. Codex FIX(5커밋 직접 고침) → 총괄 판단으로 남은 둘은 다음 판: 나눈 날 두 기기 경합 때 한쪽 기록만 보임(서버엔 둘 다), 미리보기 꺼진 계정 뒤로 종료 안내 없음(운영과 같음). TU 2,298·실패 0, tsc 79, 76/76, 첫 로드 next14c 대비 +979B·next14b 대비 −84B). 3105·외부 /alpha 200, /alpha/old 307. 롤백 = next14c 9b27b989 → next14b. 다음: next14e = Flow a1(Codex PASS, 2b38ec48) + next14d 합침(`claude/next14e-20261207` 9c4a5848) 좁은 검토.
- **12/7 02:1x 운영 = next14c 9b27b989 (완료 메모·보관 카드: 저장이 거절된 메모를 다시 보내면 원래 명령 그대로, 보관 카드에서 저장해도 느낌 등 다른 칸 유지, 고친 글·비교 창에 쓰던 글이 사라지지 않음, 밀린 일 시트는 명령 결과대로만 줄을 바꿈, 발자국은 확정된 완료 1번·제 폴더에만)** (BUILD V9RgfqXFW7kieB0mLodws, `gemini/next14c-20261206`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next14c-9b27b989-20261207/release`, manifest 1d3e1bae, 런처 7줄, Inspect 981초(-Execute 없음)·Deploy 964초 DEPLOYED, CPU UNDER_60, starts 1/1. Codex r1~r3 FIX → r4 PASS+PACKAGED: Chrome 12/12, 링크 76/76, TU 2,261 통과·실패 0, tsc 79 같음, 첫 로드 운영 대비 −1,063B). 3105·외부 /alpha 200. 롤백 = next14b e5b5bf0a → heldnote cc573062. 다음 판 목록: 밀린 일 재진입 400 표시, 저장 상태 시트 위·아래 문구 구분. 다음: next14d(뒤로 버튼·반복 나눈 날·작은 고침, next14c 합침) Codex 검토, Flow a1 Codex 검토, 시각 알림·날짜 미정 일정 보관은 시안 확인 대기.
- **12/6 15:5x 운영 = next14b e5b5bf0a (Flow 받기 날짜: F1 대회 당일·F2 단계별 시작 주, 폰 시간표 끝내기 바·다음 할 일 알림이 + 안 가림, 150% 날짜 줄바꿈, 폴더 지난 일 완료 메모 한 줄, 짧은 블록 가운데 탭. 날짜 기다리는 반복(6번)은 뺌)** (BUILD ftSbZoH_RmhtAQ7PLFBZy, release C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next14b-e5b5bf0a-20261206/release, Codex r2 PASS: 링크 76/76, TU 2219 통과·실패 0, 첫 로드 +249B). 롤백 = heldnote cc573062 → next14a. 다음: next14c 시안 v2 사용자 확인 대기.
- **12/6 14:3x 운영 = heldnote cc573062 (next14a + 400으로 보관된 메모를 비교 저장하면 응답이 올 때까지 카드 잠금 — 버린 글 전송·다시 쓴 글 사라짐·두 탭 초안 유실 막음)** (BUILD kqdXA1r46VQ8ApyPiCUMu, release C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-heldnote-cc573062-20261206/release, manifest 44a62e7c, 런처 7줄, Inspect 521초·Deploy 598초). 롤백 = next14a. 다음: next14b(6번 뺌, Neon r2 중), Gemini UX 평가 상위 10 Codex 확인 중, 평가 3회차 끝남.
- **12/6 11:4x 운영 = next14a 7d3559a7 (Flow 가져오기가 할 일을 저절로 완료하던 오류 수정·직접 고른 지난 일 선택 우선, 달 단위 구간 날짜, 날짜 정한 하위 할 일 찾기 이동, 폰 밀어 끝내기 발자국 줄)** (BUILD UNVsXXxl4q4LmT54lnA5O, release C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next14a-7d3559a7-20261206/release, manifest 637d465c, 런처 7줄, Inspect 438초·Deploy 488초). 롤백 = next13. 알려진 P1(next13부터 있던 것): 400 보관 메모를 비교 저장 뒤 버리면 버린 글이 전송, 응답 대기 중 다시 쓴 글 사라짐 → gemini/heldnote-20261206 7a8f5846(응답 올 때까지 카드 잠금) Codex 검토 중.
- **12/5 21:4x 운영 = next13 5c5a5dbb (보상 장치 v1: 오늘 화면 '오늘의 궤적' 한 줄·막대·'오늘 끝낸 것' 시트·최소선 1~5(기본 3, 기기 저장), 폴더 '정체성 발자국' 누적 일수·4주 점 무늬·그날 첫 체크 토스트(기존 알림 둘째 줄로만), 스위치 REWARD_V1, DB 변경 없음)** (BUILD cKdDZ3jvXZg9KT-lXoApu, `gemini/reward-v1-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next13-5c5a5dbb-20261205/release`, manifest 51f8238f, 런처 7줄 그대로. Inspect는 -Execute 없이 391초, Deploy 445초 CPU UNDER_60. Neon 작성, Codex 검토 5회(r1~r4 FIX: 첫 체크 토스트 누락·150% 시트·토스트 중복·옮길 때 토스트·저장 알림 덮어 되돌리기 사라짐, r5 PASS). P3: 폰 밀어 끝낼 때 발자국 둘째 줄 생략. 롤백 = next12.)
- **12/5 14:2x 운영 = next12 e3f72775 (공휴일 노동절·제헌절·대체·2028 총선, 찾기 범위: 하루 메모·기록·옛 기록·이번만 메모·그날 메모·회차 바꾼 제목 모든 계정, 폰 년 보기 공휴일 테두리, 다음 할 일 꼬리 시간표 블록 강조, 폰 시간표 블록 '다른 날로 옮기기')** (BUILD rtTSzvsqZrkhbVtEtWvec, `claude/next12-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next12-e3f72775-20261205/release`, manifest 1ffe1f9e…; Inspect 324초 → Deploy 395초 DEPLOYED, CPU UNDER_60, starts 1/1). 런처 일곱 줄. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404, 없는 /f/flow-… 404. Codex r1 FIX 2 → r2 FIX 1(날짜 정한 하위 할 일의 찾기 결과가 위 할 일 날짜로 감) → **알려진 P3로 두고 배포**(주간 한도 96%, Neon agy가 headless read_file 거부로 실패), 고침은 12/6 23시 뒤. G-02 +134B JS/+25B CSS. **되돌리기 = next10 -r2 release** → next9.
- **12/5 12:29 운영 = next10 69e75fc0 (오늘 화면 머리 3단계: 구역/묶음/접기 줄, '오늘 할 일 N' 머리 없음, 날짜 머리 14px 700 주말 색 없음, 접기 줄 바탕 없이 아래 1px 36px, 폴더 머리 ⌄로 접기, 다가오는 일은 '10:00 · FM', 위에 붙는 것은 구역 머리만, PC 끌어 놓기 자리 유지, 'FM N건 옮기기'는 오늘 ⋯ 메뉴로)** (BUILD A2hFkwmBU6gMKaa1c4b_N, `claude/next10-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next10-69e75fc0-20261205-r2/release`, manifest f04f196c…; 첫 release는 11:58 HOLD로 one-shot 소진 → Codex가 wrapper 종료 확인 3초→10초, 이전 세대 기동 확인 60→90초로 러너·forward-template 고쳐 -r2 봉인 → Inspect 336초 → Deploy 392초 DEPLOYED, CPU UNDER_60, starts 1/1). 런처 일곱 줄 그대로. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404, 없는 /f/flow-… 404. Codex r1 FIX 2(접기 줄 46px, 빈 '다음 주 안에') → r2 PASS+PACKAGED. **되돌리기 = next9 bdc26fd7 release(일곱 줄)** → next8.
  - 시험 기준선: `claude/next11-20261205` 1ceb8d23(next10 위, 시험 파일 3개만)에서 시계 고정·옛 문자열 교체로 TU 실패 5 → 0(2,143 통과). 다음 묶음은 여기서 시작.
- **12/5 11:58 next10 배포 HOLD — 운영은 next9 그대로**: next10 69e75fc0(오늘 화면 머리 3단계, BUILD A2hFkwmBU6gMKaa1c4b_N, Codex r2 PASS+PACKAGED) Inspect 329초 INSPECTED → Deploy 중 wrapper 멈춤 단계에서 stop_identity_failure(line 773 MethodInvocationException) → UNEXPECTED_EXCEPTION_HOLD, 새 앱 시작 안 함. AutoStart가 next9를 다시 올림: 앱 멈춤 02:58:57Z~02:59:46Z(약 1분), 3105·외부 /alpha 200, /alpha/old 307, /f 404. DB 변경 0. Codex가 원인 확인 + -r2 다시 봉인 중.
- **12/5 10:5x 운영 = next9 bdc26fd7 (Flow 링크 열림 + 다음 할 일 v1(꼬리 한 줄·⋯ '다음 할 일 넣기'·시트 시각 칸·같이 옮기기 묻기) + 오늘 화면 작은 고침('7일 (월)', 끝낸 일을 하는 중 아래로, 빈 줄 숨김, 선택 풀기, '기간 할 일 · …') + 하위는 한 화면에 한 번)** (BUILD z-Lt0Q-hFxpO0ZO845Chv, `claude/next9-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next9-bdc26fd7-20261205/release`, manifest 1830c150…; Inspect 323초 → Deploy 420초 DEPLOYED, CPU UNDER_60, starts 1/1). **런처 = 다섯 줄 + `FLOWME_ALPHA_TU_PUBLIC=enabled`, `FLOWME_ALPHA_TU_PUBLIC_APPROVAL=approved`**(LISTING 없음, 공개 올리기는 닫힘). 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404, 없는 /f/flow-… 404. Codex r1 FIX 3(끝낸 일 꼬리 강조, 날짜 칩 둘 눌림, 여러 앞 일 옮김 때 첫 것만 물음) → bdc26fd7 → r2 PASS+PACKAGED, G-02 +32B. P3: 시간표 블록으로만 놓인 상대는 꼬리 누르면 자세히. 실제 DB 링크 만들기는 사용자 첫 링크로 확인 대기. **되돌리기 = next8 release(스위치 꺼짐 다섯 줄)** → next7.
  - 다음: next10(오늘 화면 머리 3단계, 시안 today-headers-v2, `claude/next10-20261205` 1bc4f575 + PC 끌어 놓기 자리 되살림 중) → Codex QA.
- 이전: **12/5 09:0x 운영 = next8 00ba4212 (Flow 링크로 보내기 1단계 — 스위치 끈 채: 링크 화면은 '곧 열려요' 그대로, Flow 탭 [공개하기]는 꺼진 버튼 + 안내 한 줄, 링크 상세 '링크로 보냄')** (BUILD sQL0iGlxUWdmRQ2JVaVkX, `claude/flowlink-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next8-00ba4212-20261205-r2/release`, manifest 20ba708c…; 첫 패키지는 07:41 Inspect가 결과 없이 exit 4(원인 미확정) + 08:14 PC 재부팅으로 before 세대가 바뀌어 Codex가 -r2로 다시 봉인 → Inspect 432초 INSPECTED → Deploy 480초 DEPLOYED, CPU UNDER_60, starts 1/1). 런처 다섯 줄 그대로, DB 변경 없음(링크 migration 20261205120000 b822a4a8는 미적용, 링크 열 때 적용 + env 두 줄). 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 FIX 3 → 00ba4212 → r2 PASS+PACKAGED, G-02 +823B. **되돌리기 = next7 release**(이 패키지의 rollback) → next6.
  - 12/5 09:2x 운영 DB **링크 함수 APPLIED**(사용자 승인): tu_flow_publish_v1 7c5f1d80 → b822a4a8(migration 20261205120000), 백업 flowme_backup_20261205.fn_defs_flow_link, 전후 확인 PASS. 앱 스위치는 next9 패키지에서 켬(TU_PUBLIC=enabled + APPROVAL=approved, LISTING 없음).
  - 다음(12/5 아침 사용자 피드백): next9 개발 중 — 오늘 화면 작은 고침(날짜 머리 '7일 (월)', 끝낸 일을 하는 중 아래로, 빈 줄 숨김, 선택 풀기), 하위는 한 화면에 한 번, 다음 할 일 v1(꼬리 한 줄·입구 하나·시각 칸·같이 옮기기 묻기). 기획 NEXT-TASK-UX-v1.md, TODAY3-REVIEW-20261205.md(Gemini 검토). 묶음 머리 통일은 시안 먼저.
- 이전: **12/5 02:5x 운영 = next7 fc3b9962 (할 일에서 Flow로 보내기 F6 + 반복 자세히 '설정|기록' 탭(이번 달 숫자·점 달력·지난 날 고치기·되돌리기) + 놓친 반복 시트 [했음 N회]·[넘김]·기록에서 보기 + 시간표 끌어 놓기 선택 창 위치 + 아침 요약 '↳ 위 할 일')** (BUILD -KZkr7CBHpWqXUzwNoXOb, `claude/next7-20261205`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next7-fc3b9962-20261205/release`, manifest ace86ed3…; Inspect 352초 INSPECTED → Deploy 517초 **HOLD** `START_NOT_CONFIRMED_OWNED_PARTIAL_GENERATION`(앱 자식 프로세스가 약 2분 늦게 뜸, 복구 UNKNOWN_RECOVERY_CHILD) → 감독자가 스스로 next7로 올라옴(02:51~02:53 약 3분 끊김, starts 1/1). 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex 진단: 시작 확인 90초 < 앱 기동 154초. 다음 패키지(before = next7)는 영향 없음, 다음부터 틀 `D:/flowme-work/codex/rollback-pkg-next6-20261205/forward-template`(시작 확인 270초). next7 패키지로는 되돌리기 불가 → 역방향 대기 패키지 `CreatorTemp/flowme-back-to-next6-from-next7-20261205/release` READY(실행 안 함). Codex r1 FIX(PC 보내기 시트 스위치 0px, 미리 보기 첫 로드에 기록 청크) → 252a9c0b → r2 FIX(doneButtonText 경로) → fc3b9962 → r3 PASS+PACKAGED. G-02 +394B. 러너 고정 목록에서 next2 뺌. PC 줄 메뉴의 '하위 N개' 보조 문장은 다른 줄처럼 숨김(P3). **되돌리기 = next6 release** → next5 → next4 → next3.
- 이전: **12/4 21:4x 운영 = next6 e3f4ac8d (하위 할 일 규칙 A: 날짜 없는 하위 = 위 할 일 확인 목록, 날짜 정한 하위 = '↳ 위 할 일' 이름표를 단 할 일 — 오늘 목록·밀린 일·달력·마감에 혼자 뜨고 끌기·고르기·날짜 칩으로 날짜만 바꿈, 위 끝냄 [같이 끝내기], 폴더로 만들기 확인 창, 마감보다 늦음 안내 + 시간표 블록 [자세히] + 놓친 반복 줄에 이름·날짜 늘 표시)** (BUILD Ee9hWVgkeDBtJBBY8y6tg, `claude/rulea-int-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next6-e3f4ac8d-20261204/release`, manifest d8772ed8…; Inspect 451초 → Deploy 541초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,016,453B). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 FIX(혼자 뜬 하위 끌기·고르기 안 됨) → a257ee80 → r2 PASS+PACKAGED. 러너 고정 목록에서 5aa87b53 뺌. **되돌리기 = next5 release** → next4 → next3 → next2.
  - 다음: 반복 기록 보기 시안(제미나이 추천: 자세히 '설정|기록' 탭), F6 할 일→Flow 보내기 개발, 시각 알림(outbox+1분 cron)은 DB 승인 대기, 아침 알림 하위 포함 SQL 승인 대기.
  - 12/5 새벽(사용자 "db변경도 승인"): **운영 DB 아침 요약 하위 포함 APPLIED** — tu_morning_rows_internal_v1 21445e5c → 48e3db00(migration 20261205090000, `claude/morning-sub-20261205` bf26d07a), 백업 flowme_backup_20261205.fn_defs_morning_sub, 적용 뒤 md5·속성·권한 PASS. Edge Function morning-push v2 → v3(summary.ts만, 하위 줄 뒤 ' · ↳ 위 할 일'), 시험 호출 400/401 정상. 되돌리기 supabase/rollback/20261205090000. 반복 기록 시안 v1(Neon) + Gemini 비평 4개 반영 메모 → 개발 `claude/rephist-20261205` 진행 중, F6 개발 진행 중, P3 팝오버 위치 cb50fabb(`claude/p3pop-20261205`). 시각 알림·팝업은 사용자가 미룸.
- 이전: **12/4 19:0x 운영 = next5 9f7aa831 (PC 주간 시간표: 끄는 중 가장자리나 ‹ ›에 0.5초 멈추면 지난주·다음 주로 넘어가고 같은 시각에 놓임, Esc 취소)** (BUILD Pw6CPiLRB-pjgf1SIUL3r, `claude/next5-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next5-9f7aa831-20261204/release`, manifest 15b3636e…, Inspect 345초 → Deploy 425초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,013,467B). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 FIX(넘긴 뒤 30분 밀림, Esc 안 됨) → 9f7aa831 → r2 PASS+PACKAGED. 러너 고정 목록에서 next1 뺌. **되돌리기 = next4 release** → next3 → next2 → 5aa87b53. 남은 P3: 목록에서 끌어 놓을 때 뜨는 선택 창이 놓은 열에서 떨어져 뜸(공통 팝오버 배치).
  - 다음: 하위 할 일 규칙 A 개발 중 — R1 화면 표시 `gemini/rulea-r1-20261204`(Neon), R2a 동작 `claude/rulea-r2a-20261204`. 시안 subtask-rule-a-v2·flow-task-send-v2(사용자 봄, 끝낸 일도 Flow에 넣기 A).
- 이전: **12/4 16:36 운영 = next4 b9044d01 (하위 할 일 날짜 지킴: 폴더로 만들기·쓰기 줄 '→ 하위로'가 하위 날짜를 덮거나 지우지 않음, 하위만 남은 날도 오늘 목록에 보임)** (BUILD IzfNsVGsTA0vwepRPTknA, `claude/next4-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next4-b9044d01-20261204/release`, manifest 8e7b7183…, Inspect 346초 → Deploy 390초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,013,466B). 런처 다섯 줄 그대로, DB 변경 없음(folder.put end_date는 기존 SQL props). 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 FIX(하위만 있는 날이 빈 날로 접힘, next3부터 있던 V4Days 판정) → b9044d01 고침 → r2 PASS+PACKAGED. 근거: 하위 할 일 시뮬레이션(planning research/SUBTASK-RULE-A-20261204.md, Codex 24상황 + Gemini 사용 방식 10). **되돌리기 = next3 de03d29d release**. 다음: 규칙 A 시안(밀린 일·달력·끌기·'같이 끝내기'·폴더로 만들기 미리 보기, '다른 할 일 아래로' 날짜 유지 포함) → Gemini → 사용자 → 개발 14묶음 → Codex 24상황 재시험; 아침 알림 하위 포함은 DB 승인 때; F6 할 일에서 Flow 보내기 시안.
- 이전: **12/4 15:1x 운영 = next3 de03d29d (폴더 'Flow ›' 머리 줄 링크 + 하위 줄 '하위 · 위 할 일 ›' 누르면 위 할 일 자세히)** (BUILD OSM6YqLg5XL71r5civbyF, `claude/next3-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next3-de03d29d-20261204/release`, manifest df28f6e8…, Inspect 321초 → Deploy 395초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,013,317B). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 PASS+PACKAGED. 러너 고정 목록을 지금 되돌리기 줄 넷(next2·5aa87b53·next1·today2)으로 줄임 — 옛 C: 폴더 7곳(약 9GB)은 이전 러너를 다시 쓰지 않을 때 지울 후보(inbox/codex-next3-r1-20261204-1501.md C절). **되돌리기 = next2 5e506236 release**. 다음: 하위 할 일 점검(planning research/SUBTASK-GAPS-20261204.md) — '따로 날짜 준 하위 = 날짜 면에서 일반 할 일' 규칙은 사용자 답 기다림; 할 일에서 Flow 보내기(F6) 시안.
- 이전: **12/4 14:0x 운영 = next2 5e506236 (음력 반복 + 빨간 날 달력 + Flow 받는 사람 화면)** (BUILD LVsMDTBTI7rHHQ_kKPswL, `claude/next2-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next2-5e506236-20261204/release`, manifest 027fd1fa…, Inspect 1,063초 → Deploy 1,121초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,013,122B, kor-lunar는 첫 로드에 없음). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. 담긴 것: 음력 엔진 S3a(kor-lunar 1.7.0 지연 로드) + 반복 시트 음력 날짜·빨간 날 달력 S3b(2026~2028 정적 공휴일 55일) + Flow 보내기 F4 받는 사람 화면(공개 게이트 닫힘, 개인 정보 누출 0). Codex r1 A~D PASS(마지막 C: 266MB로 BLOCKED 표시 → 총괄이 C: 회복 확인 후 Inspect). **되돌리기 = 폴더 고침 5aa87b53 release**, 그 뒤 next1 eab050eb. 공휴일 표 확인 필요: 제헌절 재지정, 2028 총선, 임시공휴일. 다음 next3: Flow › 머리 줄 링크 b5b187e6 + 옛 러너 고정 폴더(C: 약 9GB) 풀기.
- 이전: **12/4 13:0x 운영 = PC 폴더 목록 고침 5aa87b53** (BUILD vqG1ZYBlAa3Iu1njkX5NS, `claude/folders-pc-side-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-folders-side-5aa87b53-20261204/release`, manifest 60c12e70…, Deploy 1,342초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,011,240B). next1 위 CSS 한 곳: 1200px 이상에서 목록이 360px보다 좁아지면 밀린 일 칸이 목록 아래로(1646px 목록 141.81 → 565.81px). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. Codex r1 PASS+PACKAGED. **되돌리기 = next1 eab050eb release**.
  - 다음 후보 next2 5e506236(`claude/next2-20261204`): Flow 보내기 F4 받는 사람 화면 436ef242 + 음력 엔진 S3a cededefb(kor-lunar 1.7.0, 지연 로드) + 음력 날짜 화면·빨간 날 달력 S3b 7473b2aa(2026~2028 정적 공휴일 표). Codex QA·패키징 진행 중(PREVIOUS = 이 폴더 고침 release). 공휴일 표 확인 필요: 제헌절 재지정, 2028 총선, 임시공휴일.
- 이전: **12/4 11:5x 운영 = next1 eab050eb (반복 넓히기 + Flow 보내기 F1~F3 + 하는 중 하위 끌기)** (BUILD 593u81tbcRXkrcE651zWz, `claude/next1-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-next1-eab050eb-20261204/release`, manifest 6e0290ca…, Inspect 1,067초 → Deploy 1,170초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,011,254B). 런처 다섯 줄 그대로, DB 변경 없음. 3105·외부 /alpha 200 + 새 BUILD, /alpha/old 307, /f 404. 담긴 것: 반복 S1+S2(반복 시트, 쉬는 기간은 내일부터·flush 뒤 다시 계획, 주 n회·매달 안에는 다음 기간부터 + 빠지는 회차를 사실대로 안내, 기록 있는 회차는 남음), Flow 보내기 F1~F3(v1.4 허용 목록 직렬화, 보내기 시트, 비공개 초안 저장, 이 Flow로 새 폴더 한 명령, 계획 글 붙여 넣기 왕복·메모 표시, 옛 편집기·옛 시트는 v1.4 초안 읽기만, 공개 게이트 닫힘), 하는 중 하위 할 일 → 시간표 끌기(폰 길게 누르기, PC ⋮⋮). Codex r1 FIX → r2 FIX 3 → r3 PASS+PACKAGED. **되돌리기 = today2 0d1fd644 release**, 그 뒤 ee3a214c. 실기기 터치 끌기 미확인. 남은 P2: Flow 탭 '내 폴더에서 만들기' 입구, PC [새 폴더로 쓰기], FolderJourneyReuseSheet의 v1.4 가져오기.
- 이전: **12/4 02:0x 운영 = 오늘 화면 정리 2 0d1fd644** (BUILD P3eJ69zGbgT1-PbKRb01Z, `claude/today2-20261204`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-today2-0d1fd644-20261204/release`, manifest 07a44be7…, Inspect 1,050초 → Deploy 1,113초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,009,256B). 런처 다섯 줄 그대로, DB 변경 없음. 담긴 것: D1 하는 중 하위, D2 폴더 탭 날짜 없는 일, D6a/D6b 지난 날(날짜 머리 ‹), D4 밀린 일 세 갈래(+놓친 반복은 밀린 일에서 뺌), D3 오늘 목록 규칙(+올해 안에 N), D5 폰 끌기 → 시간표·하위 시간 정하기, r1 고침(옮기기 화면 등 React.lazy로 첫 로드 -15KB, [오늘로] 충돌 시험). Codex r1 FIX 2 → r2 PASS+PACKAGED. **되돌리기 = ee3a214c release**, 그 뒤 B·A. 실기기 터치 끌기 미확인.
- 이전: **12/3 21:4x 운영 = 고침 판 ee3a214c** (BUILD m5QXNm7UOibKM5ISUmT4F, `claude/int-v14-20261203`, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-int-v14-ee3a214c-on-20261203/release`, manifest 2a40cce6…, Inspect 1,076초 INSPECTED → Deploy 1,079초 DEPLOYED, CPU UNDER_60, starts 1/1, G-02 1,018,363B). 런처 다섯 줄 그대로. 담긴 것: fix2 115f8f07(놓친 반복을 repeatHistory.owner 규칙으로, 날짜 없는 일 띠 뺌, 시트 안 누름이 쓰기 줄로 새지 않음) + fix3(놓친 날을 기록 주인 기준 prev_repeat_id 한 줄기로 묶고 [한 번 했음]·[넘기기]를 그 줄의 series·seq에 씀, 다 멈춘 줄기는 줄 없음). Codex r9 FIX 1 → r10 PASS+PACKAGED. **되돌리기 = B release(148e3654 켬, `.../flowme-int-v14-148e3654-on-20261203/release`)**, 그 뒤 A. 오늘 화면 정리 2: D1 12f2bdb0·D2 37c4533f·D6a aa96b1b6 만듦, 다음 claude/today2(ee3a214c 기준)에서 합치기.
- 이전: **12/3 19:35 운영 = v1.4 켬 148e3654** (BUILD PSkNarW0HG7l7Z0Z-gQGJ, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-int-v14-148e3654-on-20261203/release`, manifest sha c642ab5d…, 외부 200·health 200, starts 1/1). 런처 다섯 줄: MIN_READ=3, FIELDS_WRITE, TIME_BLOCKS_WRITE, OLD_SCREEN=closed, DATES_WRITE=on. 두 단계(Codex r8, 러너 그대로): A = 5c4125cc 빌드 + 다섯 줄(`.../flowme-int-v14-148e3654-on-20261203/rollback/release`, 18:57 DEPLOYED, manifest 6da66297…) → B 켬(19:35 DEPLOYED). **되돌리기 = A release**(다섯 줄 유지). ad7c2f0a·5c4125cc 원래 release로는 되돌리지 않는다(새 키 행 생긴 뒤 쓰기가 dates-off로 막힘). DB 롤백 파일 supabase/rollback/20261204100000·20261204110000(새 키 행 있으면 멈춤). 확인 r1~r8, 실기기·실계정 미확인.
- 12/3 18:0x 운영 DB **20261204110000 아침 함수 NULL 고침 APPLIED**(사용자 "1"): Codex r6이 찾은 `own_values ? 'milestone'` NULL 누락. 백업 flowme_backup_20261203.fn_defs_morning_fix, 붙여넣기 FNV 2066242669·len 4541 일치, tu_morning_rows_internal_v1 89b07f59 → 21445e5c, ACL 그대로. 켬 판은 148e3654(r6 FIX 3건 고침) → Codex r7 진행 중.
- 12/3 17:1x 운영 DB **20261204100000_flowme_tu_batch_v14 APPLIED**(사용자 "1"): 백업 flowme_backup_20261203.fn_defs, 기준 md5 6/6 PASS → 붙여넣기 FNV 2548451646·len 50923 일치 → 새 md5 6/6(tu_own_values_valid_v1 e5c6427e…, tu_repeat_valid_stage3 613a7628…, tu_flow_project_v1 78b13227…, tu_morning_rows_internal_v1 89b07f59…, tu_folder_stage2 770ff3ae…, tu_apply_v1 cb2fe1b0…), ACL·secdef 그대로, verify 통과. 표 변경 없음. 기록 저장소 밖 db-backups/20261203-batch-v14. 다음: 켬 판(V14_UI, DATES_WRITE, MIN_READ=3) 개발 세션 → Codex.
- **12/3 16:4x 운영 = v1.4 꺼짐 5c4125cc** (BUILD jdb_WaRKASkrWkAEJxfQx, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-int-v14-5c4125cc-20261203/release`, Deploy DEPLOYED 976s, 외부 200·health 200). 되돌리기 = ad7c2f0a release. 첫 Inspect는 12/3 낮 터널 재시작(starts=2) 때문에 HOLD `GENERATION_RESTART_OR_UNKNOWN_STATE` → 영수증을 `inspect-hold-tunnel-restart-20261203/`로 옮기고, 16:00 사용자 OK로 운영 세대를 다시 띄움(프로세스 트리 Stop-Process + 예약 작업 시작, 약 15초 끊김, starts=1) → Inspect INSPECTED 1020s → Deploy. 다음: DB 20261204100000(함수 6개) 여쭘 → DATES_WRITE·MIN_READ=3·V14_UI 켬 판.
- 12/3 14:2x v1.4 꺼짐 후보 PASS·PACKAGED: `claude/int-v14-20261203` 5c4125cc, BUILD jdb_WaRKASkrWkAEJxfQx, C: `CreatorTemp/flowme-int-v14-5c4125cc-20261203/release`, PREVIOUS = ad7c2f0a release, env 네 줄(DATES_WRITE 없음), G-02 TU 1,018,950B(상한까지 710B). 확인 5회·고침 4회(r1~r5). 배포는 사용자에게 여쭘, DB(함수 6개)는 그 뒤 따로.
- 12/3 13:3x 외부 접속 끊김(Cloudflare 1033/530, 앱 3105는 200): 터널 프로세스가 살아 있는 채 연결 0 → 터널 PID 종료, 감독자가 16초 뒤 다시 띄움 → 외부 200·같은 BUILD. 데이터 영향 없음.

## 12/2 낮 묶음 3·5 + 새 칸 쓰기 F3·F4 기록

- 운영 앱: **`d2895e13` / `4x9YjdL1iHiUyA2JXa_nq`**, release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-combined-d2895e13-r6/release`(런처 `FLOWME_TU_MIN_READ=2` + `FLOWME_TU_FIELDS_WRITE=on`). 12/2 12:2x DEPLOYED(Inspect 1,171초, 배포 1,177초, CPU UNDER_60). 3105·외부 /alpha 200 + BUILD, /alpha/old 307, /f 404, 헤더 없는 요청 503 read-level, 수준 2 + 가짜 토큰 401.
  - 담긴 것: 묶음 3 Flow 흐름·폴더를 연 화면(생일 기준일 고정, 밀린 일 자동 이동 없음, PC 폴더 달력 오른쪽 열), 묶음 5 자세히·옮기기(회차 메모 '모든 회차/이번만', 떼어 낼 때 두 메모 보존·2만 자 넘으면 거절), 앱 스위치 LINKS/AFTER/ITEM_MEMO_WRITE 켬, 줄 메뉴·Flow 다시 가져오기 지연 로드(G-02 1,013,278B).
  - Codex 확인 r1~r6(FIX: 회차 메모 2, 생일 Flow 기준일, 고르기 막대, PC 달력 2회, G-02, 메뉴 첫 열림). 첫 Inspect HOLD `INDIRECT_PROTECTED_PIN`(보호 파일 5개를 content에 봉인) → 재봉인 db370ea6…, Codex 환경은 예약 작업 조회 권한이 없어 총괄 환경에서 Inspect.
  - 복귀: 새 칸 행이 없으면 PREVIOUS F1. 행이 생긴 뒤에는 `flowme-f1-fields-write-rollback-7c4a9edd/release`(F1 + FIELDS_WRITE, 봉인·3104 확인됨)를 그 세대에 연결해 씀.
- 다음 후보 `claude/int-20261202b`: 시간 조각 화면 T3(Neon) + PC 하는 중 한 줄 요약 + 폰 달력 날짜 누르기 + 접근성 묶음 6, 서버 T2(`TIME_BLOCKS_WRITE=on`, `OLD_SCREEN=closed`). Codex 확인 중.

## 12/2 새벽 F1 읽기 하한 + DB 새 칸·시간 조각 기록

- 운영 앱: **`7c4a9edd` / `w-6-baKRp7FwntRmTHYI1`**, F1 release `C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-f1-min-read-7c4a9edd/release`(런처가 Next에 `FLOWME_TU_MIN_READ=2`). 헤더 없는 요청 503 `read-level`, 수준 2는 401(가짜 토큰). 사용자는 기기 새로고침을 하지 않기로 함(옛 탭은 '연결 안 됨' 뒤 새로고침하면 보냄). **이후 새 패키지도 런처의 MIN_READ=2 줄을 유지해야 한다.**
  - Inspect 785초, 배포 802초 DEPLOYED. 복귀: link-read release(7c4a9edd, MIN_READ 없음) → 86990f2b.
- 운영 DB(사용자 승인 12/1·밤사이 위임, 백업 `flowme_backup_20261202.fn_defs`): **20261202100000** 링크·이어진 일·하위 항목 메모(tu_own_values_valid_v1 2848a3bc…, tu_repeat_valid_stage3 33a75967…, 새 칸 행 0|0|0) → **20261202110000** 시간 조각(표 RLS·권한 없음·0행, tu_operation_internal_v1 df04b02c…, tu_time_block_op_v1 187d1769…). 붙여넣기 FNV·길이 대조 뒤 실행, md5 확인. 기록은 저장소 밖 db-backups/20261202-links·20261202-time-blocks.
  - 쓰기 스위치(서버 FIELDS_WRITE·TIME_BLOCKS_WRITE, 앱 상수)는 모두 꺼짐. F3·T2와 화면은 묶음 5 2단계 뒤.
  - 다음: 묶음 3 Flow·폴더(76a73384) Codex 확인 중, 묶음 5 자세히·옮기기 개발 중.

## 12/2 새벽 링크·시간 조각 읽기 앱 F0 기록

- 운영: **`7c4a9edd` / `w-6-baKRp7FwntRmTHYI1`** (86990f2b 위에 `claude/link-blocks-data-20261201` r5 25ef361f merge). DB 변경 없음, 화면 변화 없음.
  - ROLLOUT(`docs/specs/2026-12-01-links-time-blocks/ROLLOUT.md`) F0: 모든 TU 요청에 `X-FlowMe-TU-Read: 2`. 서버 env `FLOWME_TU_MIN_READ`·`FLOWME_TU_FIELDS_WRITE`·`FLOWME_TU_TIME_BLOCKS_WRITE` 미설정, 앱 쓰기 스위치 모두 false. 가짜 토큰 헤더 확인 401(게이트 통과).
  - Codex r2~r5 FIX(옛 앱 동기화 거절·장소 저장 때 링크 손실·백업 실패·모르는 키 손실·롤백 경합) → r5 PASS → 읽기 앱 패키징 PASS(G-02 TU +2,721B, 3104 실제 launcher). D: 여유 73MiB라 release는 C:(`C:/Users/Public/Documents/ESTsoft/CreatorTemp/flowme-link-read-7c4a9edd/package-run/release`).
  - Inspect 682초, 배포 759초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - 복귀: 86990f2b(`D:/flowme-work/codex/today-v5-on-32a25091/release`, 러너 retry-controls) → 32a25091.
  - 다음: F1 사용자 기기 모두 새로고침 → `FLOWME_TU_MIN_READ=2` → F2 DB 20261202100000(백업 먼저, 사용자 승인됨) → T1 20261202110000. 묶음 5 개발 중.

## 12/2 새벽 부품 규칙 + 오늘·시간표 v5 기록

- 운영: **`86990f2b` / `YY3XwcAFvh9pvp0Fjgm3w`** (`claude/today-v5-20261201`: 부품 규칙 1단계 f8ea5729 + 32a25091 merge 8a21662b + 묶음 4 + 대비 수정). DB 변경 없음. 미리보기(today-v4) 계정에 적용(운영 계정 2개 모두 today-v4, 읽기 전용 확인).
  - 색 '먹과 한 가지 색'(#17171c / #2a55dc), 글자·굵기·모서리·4px 간격, 시트 부품 하나(✕·쓸어 닫기·Esc), 다크 옮기기 패널. 오늘 첫 할 일 위 25% 안, 하는 중 칸 펼침·'+ 기록', 빈 계정 오늘 먼저, 날짜 머리 = 그날 보기, 폰 시간표 '시간 없음 · 이번 주 안에' 줄과 할 일 메뉴 + 빈 시간 칩, 블록 동그라미 없음, PC 빈칸 쓰기·종일 2줄 + '+N', 메모 링크 새 탭, 해·달 고르기, '✓ N', 폴더 접기 기억, 진행·하는 중이 시간표에서 빠지던 문제 수정.
  - Codex r1 FIX(대비 2) → r2 PASS: 폰·PC 밝게·어둡게 화면, tsc, task-unit 1,522/1,525(실패 2는 기준에서도), G-02 TU +2,754B, 3104 실제 launcher.
  - 첫 Deploy는 HOLD `START_NOT_CONFIRMED_NOT_READY`(후보 기동 60초 한도 1.2초 초과, 자동 복귀, 끊김 약 2분, 데이터 변경 0). 러너 후보 대기를 90초로 늘린 새 제어 파일(`today-v5-on-32a25091-evidence/deploy-hold-20261201/retry-controls`)로 Inspect 605초·Deploy 671초 DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/today-v5-on-32a25091/release`(러너는 retry-controls). 복귀: 32a25091(`D:/flowme-work/codex/ongoing-edit-on-8349dc74/release`) → 8349dc74.
  - 다음: 링크·시간 조각·이어진 일·하위 메모 '읽기 앱'(r5 25ef361f, 스위치 꺼짐) 패키징 → 배포 → 옛 앱 사라짐 확인 → DB 20261202100000·20261202110000 적용(승인됨). 묶음 5 자세히·옮기기 개발 중(`claude/detail-move-20261201`).

## 12/1 밤 하는 중 자세히 열기 기록

- 운영: **`32a25091` / `GorpOIfUBA3Jt7ckojNIe`** (8349dc74 위에 `claude/ongoing-edit-20261201` e2dc90cb merge). DB 변경 없음.
  - 사용자 막힘("하는 중인 할일은 뭐 수정이 불가능한거야? 하위 할일도 못만들고?") 급한 수정: 오늘 하는 중 시트 머리 링크와 첫 동작에서 자세히로 들어가 제목·메모·하위 할 일·날짜·지우기/되돌리기.
  - Codex r2 PASS(r1은 메모리 하한으로 빌드 보류): 폰 390·PC 1440 합성 저장 12개씩, tsc, 관련 테스트 96, G-02 TU −3B, 3104 실제 launcher.
  - Inspect 631초, 배포 678초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/ongoing-edit-on-8349dc74/release`. 복귀: 8349dc74(`D:/flowme-work/codex/flow-dates-on-7f77f970/release`) → 7f77f970.
  - 다음: 부품 규칙 1단계 Codex 확인·패키징(32a25091 위), 링크·시간 조각 r3(43de20a4) Codex 재확인. 시안 열린 질문 12개 + 개발 진행 답 받음(저장소 밖 MOCKUP-ANSWERS-20261201) → 묶음 4 → 5 → 3·폴더 화면 개발.

## 12/1 밤 Flow 날짜 기록

- 운영: **`8349dc74` / `EiiJwE50Wl42kmFC0cxhM`** (7f77f970 위에 `claude/flow-dates-20261201` 71cf7c80 merge). DB 변경 없음.
  - 평가 고칠 묶음 2. 원칙으로 마감(6회차): 글에 '개월'이 있을 때만 달 단위, 주·일은 날 수, 반복은 단계 기간 밖으로 나가지 않음. 가져오기·모두 다시 계산·계획에서 넣기가 같은 계산을 씀.
  - Codex r6 PASS: 기준 계산기 표 375조합(계획 15 × 날짜 25쌍), '다른 날' 325조합, 관련 테스트 74/74·후보 83/83, 개월 없는 기존 표 56조합은 5f3289dd 저장값과 같음. P3 1건(테스트 주석 숫자). G-02 TU +1,675B.
  - Inspect 750초, 배포 708초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/flow-dates-on-7f77f970/release`. 복귀: 7f77f970(`D:/flowme-work/codex/ongoing-v2-on-daab2c5b/release`) → daab2c5b.
  - 다음: 하는 중 자세히 열기 급한 수정(`claude/ongoing-edit-20261201` e2dc90cb, Codex 확인·8349dc74 위 패키징 중), 부품 규칙 1단계(`claude/parts-rules-p1-20261201`) Codex 확인, 링크·시간 조각 데이터 r2 Codex 확인. 시안: 묶음 3·4 열린 질문 6개 사용자 답 대기, 묶음 5·폴더 화면 시안 나옴.

## 12/1 저녁 하는 중 모델 v2 기록

- 운영: **`7f77f970` / `Zfm8vqgF0FQLM2UsUCTzP`** (daab2c5b 위에 `claude/ongoing-v2-20261201` b6d91275 merge).
  - 하는 중은 날짜·시각과 따로 붙는 표시. 하는 중에도 날짜·시각·시간표가 있고, 날짜가 지나면 밀린 일이 아니라 회색 "지난 계획 M/D". 자세히에서 지난 날짜 고치기, 폴더 지난 일에서 밀림으로 안 셈, PC 하는 중 칸에서 시간표로 끌기. 오늘 하는 중 칸 모양(접힘)은 그대로(펼침은 오늘·시간표 묶음 시안 뒤).
  - 운영 DB 20261201120000 적용(함수 2개 교체: tu_task_ongoing_op_v1 b6395a85…, tu_operation_internal_v1 e305e90d…). 백업 flowme_backup_20261201b. 표·데이터 변경 없음. 기록은 저장소 밖 db-backups/20261201-ongoing-v2/APPLIED.md.
  - Codex: r1 FIX 3건 → r2 코드·테스트 통과 → 화면 QA 6항목 PASS(폰·PC). G-02 TU +484B.
  - Inspect 587초, 배포 637초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/ongoing-v2-on-daab2c5b/release`. 복귀: daab2c5b(`D:/flowme-work/codex/save-trust-r3-daab2c5b/release`) → 5f3289dd. 앱만 되돌려도 날짜 있는 하는 중은 옛 앱이 표시로 읽음.
  - 다음: 묶음 2 Flow 날짜(`claude/flow-dates-20261201` 71cf7c80, Codex 확인), 묶음 3 Flow 흐름 시안 사용자 확인, 링크·시간 조각 데이터 층(SQL 재기준 필요).

## 12/1 오후 저장 믿음 + 알림 기록

- 운영: **`daab2c5b` / `G168ReS3IB1JQQNCj5Wqk`** (`claude/save-trust-20261201`, 5f3289dd 위). 새 op·DB 변경 없음.
  - 12/1 전체 평가(가상 사용자·디자이너 리뷰 2개·기능 경로 감사, 보고서는 저장소 밖) 뒤 고칠 묶음 1번.
  - 성공 문구는 서버가 받은 뒤에만("보내는 중" → "옮겼어요"), 400은 "저장하지 못했어요", 503·끊김은 "기기에 보관했어요". 503 뒤 저장 상태 창에서 기다리는 메모 원문·복사. 두 기기 충돌 목록. 반복 "앞으로 모두" 문구에 바뀐 항목. 서버가 거절한 명령은 모든 되돌리기에서 빠짐. 빈 Ctrl+Z는 "되돌릴 변경이 없어요".
  - 알림: 스위치 하나로 합침, 끄면 아침 푸시 구독 해제. 실제로 안 나가는 시각·저녁 알림은 "준비 중".
  - Codex 3회차 PASS(P3: 400 직전 되돌리기 경합). G-02 TU +1,353B.
  - Inspect 593초, 배포 618초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/save-trust-r3-daab2c5b/release`. 복귀: 5f3289dd(`D:/flowme-work/codex/combo-r2-5f3289dd/release`) → 32bf631f → 39fb41a2.
  - 다음: 묶음 2 Flow 날짜(`claude/flow-dates-20261201` cd82d669, Codex 4회차 전), 하는 중 모델 v2(`claude/ongoing-v2-20261201` b6d91275, DB 함수 2개 교체 승인, DB 먼저 → 앱), 링크·시간 조각 데이터 층(`claude/link-blocks-data-20261201`), 부품 규칙 v1.2 색 고르기.

## 12/1 새벽 끝낼 때 한 줄 + 폴더 고르기 기록

- 운영: **`5f3289dd` / `UxCFUaG1PBz6lAP9bmH9s`** (`claude/folder-picker-20261201`, 32bf631f 위, 끝낼 때 한 줄 `claude/finish-note-20261130` ccbd43c4 포함). 새 op 없음. DB 20261201090000(체감)은 먼저 적용됨.
  - 끝낼 때 한 줄 v2: 체크 뒤 4초 미니바 수월/적당/힘듦 + ✎ 한 줄(FINISH_FEEL_WRITE on). PC는 목록 칸 오른쪽 아래. 저장 실패 시 아무것도 되돌리지 않고 글을 둠.
  - 폴더 고르기 v1(안 A): 칩 줄(기본값 → 최근 3 → 폴더 없음 → 찾기) + 찾기 창(초성, 새 폴더 겸함). 쓰기 줄·날짜 빈 곳·자세히·고르기 막대·옮기기 시트·시간표 쓰기 시트. 숨긴 동명 폴더는 고를 수 없다는 안내만. FolderPick.tsx 삭제.
  - 스토어 공통: 로컬 쓰기 실패 시 메모리를 마지막 저장 상태로 되돌림(같은 변경 재시도가 실제로 씀).
  - Codex: 끝낼 때 한 줄 4회차, 폴더 고르기 2회차, 합친 후보 2회차 PASS(CSS Modules 전역 선택자 빌드 오류 수정). P3: 체크 첫 실패 미처리 Promise, 날짜/자세히 찾기 다크 배경 차이, 미니바가 폰 시간표 16시 블록을 가림, 쓰기 줄 최근 폴더 2탭, 새 폴더 뒤 포커스가 저장을 기다림(iOS 키보드 실기기 확인 필요).
  - Inspect 996초, 배포 937초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/combo-r2-5f3289dd/release`. 복귀: 32bf631f(`D:/flowme-work/codex/mobile-tt-r2-32bf631f/release`) → 39fb41a2 → 23c58008.

## 12/1 새벽 모바일 시간표 기록


- 운영: **`32bf631f` / `Pd5TaTmaEfx78ymgPL1A_`** (`claude/mobile-tt-20261130`, 39fb41a2 위). 새 op 없음(task.move, occ.put 이번 회차만, 길이·끝냄 op, task.put).
  - 폰 오늘 [목록|시간표] 전환, 빈칸 시트(미배치·반복 회차 고르기, 새 할 일 쓰기 — 폴더 칩, 10분 안 직전 폴더, 넣기), 블록 시트(±30, 완료, 시간 해제, 목록에서 보기), 0.45초 꾹 눌러 끌기(30분 맞춤, 반복은 이번 회차만), 블록에 폴더 이름, 옅은 완료 동그라미.
  - Codex 2회차 PASS(r1 계정 바꿀 때 쓰기 초안 남음·끝낸 줄 이동·동그라미 키·되돌린 글 복원 FIX). P3: 막 완료한 블록의 '목록에서 보기'가 끝낸 일을 안 엶, 되돌린 글 복원은 저장 1분 안에 다시 열 때만.
  - Inspect 966초, 배포 980초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/mobile-tt-r2-32bf631f/release`. 복귀: 39fb41a2(`D:/flowme-work/codex/move-v2-r3-39fb41a2/release`) → 23c58008 → f85494e8.
  - 운영 DB `20261201090000_flowme_tu_finish_feel_v1` 적용(사용자 승인, tu_record_values_valid_v2 한 개, md5 8f4cfb0a…, 백업 flowme_backup_20261201). 앱은 아직 체감을 쓰지 않음.

## 12/1 새벽 옮기기 v2 기록


- 운영: **`39fb41a2` / `wdvAX-nwzY2YnemgR2SqT`** (`claude/move-v2-20261130`, 23c58008 위). DB 변경 없음(기존 op만).
  - 옮기기 v2: 폰 0.45초 길게 눌러 끌기(진동, 놓을 곳 문구, 끝 자동 스크롤, 5초 되돌리기), [고르기] 막대(날짜·폴더·하위로·지우기 — 지우기는 묻지 않고 복구함+5초 되돌리기), PC ⋮⋮ 손잡이 + Ctrl/Shift 고르기, 하는 중 줄 끌기, 폴더를 폴더에 놓으면 합치기 확인(남길 이름), 폴더 순서 직접 정하기(📌 위, 나머지 sort_key, 카드 위·아래 25% = 순서, 가운데 = 합치기). PC 오늘 탭을 폰과 맞춤.
  - 만들지 않음: 폴더 '안으로 넣기'(폴더 상하위 op 필요).
  - Codex 3회차 PASS(r1 고른 줄 제목 가림·손잡이가 끝냄 가로챔·합치기 이름 무시·하는 중 끌기 / r2 손잡이 잘림·폴더 끌기 문구 가림 FIX). 첫 로드 TU +1,614B. P3: PC 일반 줄 제목이 반복 줄보다 9~14px 오른쪽.
  - Inspect 883초, 배포 934초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/move-v2-r3-39fb41a2/release`. 복귀: 23c58008(`D:/flowme-work/codex/ui-batch-r3-23c58008/release`) → f85494e8 → 984e5e73.
  - 진행 중(사용자 "다음 순서 쭉, 추천안 기준", 11/30 밤): 모바일 시간표(`claude/mobile-tt-20261130`) Codex 검토 중. 끝낼 때 한 줄 미니바(`claude/finish-note-20261130`, 스위치 꺼짐) 개발 완료 — 체감 DB 변경 사용자 승인, 화면 배포는 시안 확인 뒤. 폴더 고르기 시안 v1 작성, 개발은 시간표 뒤.

## 11/30 밤 화면 묶음 기록


- 운영: **`23c58008` / `TcrEdVWhEeCSLfcPRtSEl`** (`claude/ui-batch-20261130`, f85494e8 위). DB·동기화 변경 없음.
  - 자세히 정리(체크+제목 한 줄, 값 있는 칸만 줄, 빈 칸은 '+' 칩, ⋯에는 복사·지우기, '오늘 기록'), PC 시간표 블록(폴더 이름, 체크 동그라미, 메뉴 끝냄·시간 해제·원래 줄로 가기 — 미래 반복은 '반복 자세히', 접힌 달 묶음 열고 이동), 목표 시간형 반복 안내 문구, 반복 줄 사이 쓰기 틈 26px, 키보드 P2(창 뒤 ↑↓ 막기, 기록 창 포커스 가둠, 시간표 블록 ↑↓), 펼친 기간 줄의 빈 기간은 '+ N월 안에 쓰기' 줄.
  - Codex 3회차 PASS(r1 원래 줄로 가기가 접힌 미래 달 못 엶 / r2 미래 반복 회차 줄 없음 FIX). 첫 로드 TU +105B. 남은 디자인 확인: 30분 블록 체크·길이 손잡이 근접, 폰 자세히 '+' 칩 두 줄.
  - Inspect 747초, 배포 835초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/ui-batch-r3-23c58008/release`. 복귀: f85494e8(`D:/flowme-work/codex/ongoing-clamp-20261130-1808/release`) → 984e5e73 → d1f4e1a9.
  - 키보드 P2 중 남김: 날짜·폴더 머리 화살표 정차점, 쓰기 제목 Tab 탈출(제품 결정 필요), Esc 뒤 포커스 복귀, 폰 날짜 창·폴더 필터 Tab 경계.

## 11/30 밤 시작일 고정 기록


- 운영: **`f85494e8` / `HHifQeRajFGNq3n8SrQAF`** (`claude/ongoing-step1-20261130`). 984e5e73 + 하는 중 시작일 고정(미래 날짜 할 일을 하는 중으로 바꾸면 시작일 = 오늘). 빈 기간 소제목 숨김은 Codex FIX(쓰기 입구 사라짐)로 되돌림.
  - 운영 DB `20261130180000_flowme_tu_ongoing_start_clamp_v1` 적용(tu_task_ongoing_op_v1 한 개, md5 7c01e461…). 백업 flowme_backup_20261130c. 기록 `D:/flowme-claude-scratch/db-backups/20261130-ongoing-start-clamp/APPLIED.md`. 기존 미래 시작일 1행은 화면에서 오늘로 보임(데이터 그대로).
  - Inspect 709초, 배포 852초, DEPLOYED. 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 200(새 빌드).
  - release `D:/flowme-work/codex/ongoing-clamp-20261130-1808/release`. 복귀: 984e5e73(`D:/flowme-work/codex/ongoing-on-r3-20261130-164215/release`) → d1f4e1a9 → 38875eb2.
  - 다음: 화면 묶음(`claude/ui-batch-20261130` 092b919d: 자세히 정리, PC 시간표 블록, 자잘한 불편, 빈 기간 '+ … 쓰기' 줄) Codex 검토 중.

## 11/30 밤 '하는 중' 켬 기록


- 운영: **`984e5e73` / `ttSiodndTPW3-hrk3-fvd`** (`claude/ongoing-step1-20261130`). '하는 중' 1단계 켬(`ONGOING_WRITE=true`). 미리보기 계정 전용.
  - 운영 DB `20261130120000_flowme_tu_ongoing_v1` 11/30 적용(사용자 승인 "승인.."). 백업 스키마 flowme_backup_20261130b, precheck PASS, verify md5 14/14·권한 OK·할 일 변경 0. 기록 `D:/flowme-claude-scratch/db-backups/20261130-ongoing-v1/APPLIED.md`.
  - 켜기 전 추가: 대기 중인 하는 중 변경을 저장 상태에 '하는 중 변경 N건 대기'로 표시, 같은 ID 후속 명령은 대기 중인 생성 뒤에서 대기. 보류함 '다시 시도'는 원래 opId·payload를 먼저 보내 이미 반영된 op를 두 번 반영하지 않고, 새 재시도도 큐의 원래 자리를 지킨다.
  - Codex ON 검토 3회차 PASS(r1 구판 공유 큐 재시도 중복 7→14쪽 / r2 재시도 큐 순서로 12/2 사라짐 FIX). 실제 Chrome 공유 IndexedDB 재현 통과. 첫 로드 gzip 운영 OFF와 같음.
  - Inspect 685초, 배포 786초, DEPLOYED. 배포 뒤 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 주소 200(새 빌드).
  - release `D:/flowme-work/codex/ongoing-on-r3-20261130-164215/release`. 복귀: d1f4e1a9(OFF, `D:/flowme-work/codex/ongoing-step1-r4-20261130-143438/release`) → 38875eb2 → e7d16bbd. DB 롤백은 같은 폴더 rollback.sql(함수만, ext.ongoing 보존).
  - 2단계로 미룬 것: 권유 3종, 시간 조각.

## 11/30 늦은 밤 기록


- 운영: **`d1f4e1a9` / `TIGLUnw5bcJc_2bmE2sre`** (`claude/ongoing-step1-20261130`, 38875eb2 위). '하는 중' 1단계, 쓰기 스위치 `ONGOING_WRITE=false`. DB 변경 없음(마이그레이션 `20261130120000`은 파일만, 미적용).
  - 꺼진 상태에서 보이는 변화: 오늘 탭의 '이번 주·이번 달 안에' 줄이 기간 접힘 한 줄로 합쳐짐(하는 중 0개). `task.ongoing`은 보내지 않는다.
  - Codex 4회차 PASS(r1 G-02 번들 / r2 큐 무소식 대기 / r3 미확인 배치 재전송 FIX). 첫 로드 gzip +1,917B(운영 대비), Step B 대비 −8,316B. 격리 PostgreSQL 적용·재적용·롤백 확인.
  - Inspect 722초, 배포 768초, DEPLOYED. 배포 뒤 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 주소 200(새 빌드).
  - release `D:/flowme-work/codex/ongoing-step1-r4-20261130-143438/release`. 복귀: 38875eb2(`D:/flowme-work/codex/repeat-resize-20261130-114454/release`) → e7d16bbd → bd71946a → c43fa850.
  - ON 전 필수: 대기 중인 상태 변경을 저장 상태에서 구분, 구판·ON판 공유 큐 실제 브라우저 검증, 운영 SQL precheck·백업·적용·md5 verify(사용자 승인 필요). 인계 SQL `D:/flowme-claude-scratch/db-backups/20261130-ongoing-v1/`.

## 11/30 밤 기록


- 운영: **`38875eb2` / `BhEgsWjbqNh2cIzFvzyzr`** (`claude/repeat-time-drag-20261130`, e7d16bbd 위). DB 변경 없음.
  - PC 시간 칸의 반복 블록 아래 끝을 끌면 그날 회차 길이만 바뀐다(`occ.put { own_values }`, 회차 값 + duration, 반복 전체 값은 그대로). 끝낸 회차·목표 시간형·24시 넘김·끄는 도중 바뀐 회차는 거절.
  - Codex PASS(1차). Inspect 629초, 배포 744초, DEPLOYED. 배포 뒤 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 주소 200(새 빌드).
  - release `D:/flowme-work/codex/repeat-resize-20261130-114454/release`. 복귀: e7d16bbd(`D:/flowme-work/codex/month-boundary-fix-20261130-1055/release`) → bd71946a → c43fa850 → …
  - P3: 목표 시간형 반복을 탭해도 공통 안내에 '아래 끝을 끌면 길이'가 나온다(손잡이는 없음).

## 11/30 저녁 기록


- 운영: **`e7d16bbd` / `fv6oHgmg49HSEe35kYvUU`** (`claude/repeat-time-drag-20261130`, bd71946a 위). DB 변경 없음.
  - 12/1 달 경계 수정 두 건(Codex 11/30 확인 P2). PC '12월 남은 날'이 '비어 있음' 대신 '위에 N개 ↑'를 보이고 누르면 위쪽 기간 묶음을 연다. 자정에 버튼 포커스가 있어도 새 날로 바뀐다(글 쓰는 중이면 입력이 끝날 때까지 기다림).
  - Codex PASS(1차). Inspect 660초, 배포 695초, DEPLOYED. 배포 뒤 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 주소 200(새 빌드).
  - release `D:/flowme-work/codex/month-boundary-fix-20261130-1055/release`. 복귀: bd71946a(`D:/flowme-work/codex/repeat-time-drag-r2-20261130-095045/release`) → c43fa850 → …
  - 다음: 반복 블록 길이 끌기(이번 회차만, 38875eb2) Codex 검토 중. 사용자 피드백 "반복 할일을 시간표로 가져왔을때 시간을 못늘리는게 문제 인듯".

## 11/30 오후 기록


- 운영: **`bd71946a` / `xPrpSO9ola-zAarLiTstk`** (`claude/repeat-time-drag-20261130`, c43fa850 위). 미리보기 계정 전용이고 DB 변경은 없다.
  - PC 시간 칸에서 반복을 끌면 그날 회차 시각만 바뀐다(`occ.put { time }`). 끌 수 있는 곳은 날짜 목록의 반복 줄, '종일' 칩, 시간 칸 블록이다. 시각 없는 열린 반복은 '종일' 줄에 ↻ 칩으로 보인다. 종일 줄이나 날짜 머리에 놓으면 그날 시각을 뺀다. 다른 날로 놓으면 거절한다.
  - 끌기 도중 다른 기기가 같은 회차를 저장하면 놓기를 거절한다(1차 FIX 반영). 서버의 필드별 시각 검사는 DB 백로그다(받아들인 위험, 목록 '시간' 고르기와 같음).
  - Codex 검토는 r2에서 PASS(r1 FIX). Inspect 744초, 배포 658초, DEPLOYED. 배포 뒤 3105 /alpha 200(새 빌드), /alpha/old 307, /f 404, 공개 주소 200(새 빌드).
  - release `D:/flowme-work/codex/repeat-time-drag-r2-20261130-095045/release`. 복귀: c43fa850(`D:/flowme-work/codex/notes-v2-step2-r5-20261130-002315/release`) → 6a2f1bee → …
  - 남은 확인: 바뀐 회차 시각으로 반복 알림이 실제로 가는지(미리보기 계산만 확인).
  - 사용자 확인(11/30): 폰 메모 v2, PC 반복 회차 끌기 모두 정상. 12/1 달 경계 표시 두 건(P2)은 수정해 Codex 검토 중이다(e7d16bbd).

## 11/30 10:xx 기록


- 운영: **`c43fa850` / `gNXlY4TbCF5HAvJlskQi2`** (`claude/int-20261128a`, 메모 v2 켬). 미리보기 계정 전용이다.
  - 할 일·반복 회차마다 날짜별 진행 메모 한 줄을 서버의 독립 테이블(`tu_record_notes_v1`)에 저장한다. 이 기기 임시본은 전송 대기열에 들어간 것이 확인될 때만 지운다(페이지별 잠금으로 다른 탭과 중복 재생을 막음).
  - 운영 DB 마이그레이션 `20261127100000`을 11/30에 적용했다. 백업 스키마 flowme_backup_20261130, 함수 md5 12/12 일치.
  - Codex 검토는 5회차(r5)에 PASS. 배포 622초, DEPLOYED. release `D:/flowme-work/codex/notes-v2-step2-r5-20261130-002315/release`.
  - 받아들인 위험(P3): 게이트 OFF 시절 순서가 뒤바뀐 큐에서 메모가 보류함에 'missing'으로 남을 수 있다. 원문은 보류함과 TXT에 남는다.
  - 복귀 순서: 6a2f1bee → 3502a180 → e48595cb → dbe151df → 7a2620dc → C1 86fcef6d.
- 운영(11/28 03시): **`6a2f1bee` / `HtKWu4EU6FO8sPkAXUXPQ`** (11/28 묶음 r4·r6 패키지). TXT 내보내기에 이 기기 임시 메모 포함, 반복 묶음 표시, 첫 로드 JS 약 17KB 감소. 전송 순서 수정은 FIX가 반복돼 빼고 좁게 냈다. 배포 637초, DEPLOYED.
- 운영(11/27 낮): 3502a180(폰 쓰기 줄 r2: 선택창은 포커스가 있을 때만 Enter·화살표 처리) ← e48595cb(반복 나누기 고침) ← dbe151df(한글 조합 뒤 Enter 한 번에 줄 나누기 복구) ← 7a2620dc(메모 v2 1단계, 쓰기 꺼짐). 상세는 git 기록.
- 진행 중(11/30)
  - PC 시간 칸에서 반복을 끌면 그날 회차 시각만 바뀐다(`claude/repeat-time-drag-20261130` 5f890bea). Codex 검토·QA·패키징 중이고, PASS면 배포한다.
  - 모바일 일별 시간표는 시안 v7까지(빈칸 시트에서 쓰기+폴더 칩, 꾹 눌러 끌기, 반복 회차는 그날만). 개발 전이다.
  - 정책 대장(POLICIES.md)을 기획 폴더에 새로 만들었다.
  - Neon 한도는 12/3까지 비어 있어 Claude가 개발하고 Codex가 검토한다.
- Supabase 무료 플랜 유예가 11/29에 끝났다. DB 크기 32%이며 매주 보고, 50%를 넘으면 사용자에게 묻는다.

## 11/27 07:1x 기록 (아래는 이전 판)

- 운영: **`86fcef6d` / `QMPMuuayCsZZywegVNUSx`** (`claude/int-20261126c` C1). 미리보기 전용이다.
  - 오늘 할 반복을 폴더 아래 ↻로 보여 준다. 끝낸 일은 '✓ 끝낸 일 N ▾'로 접고, 위쪽 ✓는 '지난 기록 보기'다. PC 시간표의 끝낸 블록은 흐리게 잠그고 '끝냄 취소'를 둔다.
  - 진행 기록 한 줄 코드는 들어 있지만 쓰기 스위치는 꺼져 있다. 마이그레이션 `20261127090000`은 **적용하지 않았다**.
    - 데이터 QA를 네 번 했는데 모두 HOLD였다. 메모를 기록 행(ext)에 넣는 구조가 값·완료·되돌리기 규칙과 계속 얽혔다.
    - 11/29 뒤에 메모를 독립 기록(할 일+날짜+메모)으로 다시 설계한다.
  - 첫 로드 gzip은 +5,167B(한도 +5,000B)다. 이번만 허용했고 다음 묶음에서 줄인다.
  - 배포에 564초 걸렸고 DEPLOYED다. 복귀 순서는 step B 9bbf4571 → step A.

- 운영: **`9bbf4571` / `bl2q9uiL894kMPGWSQr5S`** (`claude/int-20261126b-stepB`, 2단계)
  - 반복 할 일에 장소·비용·준비물·걸리는 시간 쓰기를 켰다. 공개 Flow 다시 시작 때 값이 보존된다.
  - 운영 DB `20261126160000`은 19:1x에 적용했다. 백업은 flowme_backup_20261126이고, 함수 14개의 md5가 일치했다(기록은 `db-backups\20261126-repeat-extras-v1\APPLIED.md`).
  - 배포에 517초 걸렸고 DEPLOYED였다.
  - 복귀 순서: step A 7f4d7f27 → polish 8d34d37f.
  - 다음 작업: 오늘의 반복·끝낸 일·시간표 끝낸 블록(DB 없음), 진행 기록 한 줄(DB 20261127090000, 1→적용→2단계). 둘 다 Neon이 개발 중이다.

- 운영: **`7f4d7f27` / `DvMesiH-ZCrSmvvPs6k6i`**, `claude/int-20261126b` 1단계(Step A). 미리보기 계정 전용이고 DB 변경은 없다.
  - 내용
    - 키보드 ↑↓로 쓸 자리 사이를 이동한다.
    - 걸리는 시간에 [직접…] 입력, 최근 칩, 길이 끌기가 생겼다.
    - 반복 자세히를 일반 자세히와 같은 칸과 순서로 맞췄다.
    - 할 일을 누를 때 파란 표시가 사라졌다.
    - 자세히의 글자 칸은 입력하거나 화면을 떠날 때 바로 저장한다.
    - 반복 own_values는 읽기만 하고 쓰기 스위치는 꺼 두었다.
  - Codex QA는 다섯 번 돌았다. 배포는 305초 걸렸고 DEPLOYED다.
  - 받아들인 위험은 둘이다. B→A로 되돌릴 때만 생긴다.
    - 공개 Flow resume이 반복 추가 값을 지운다. 2단계에서 고친다.
    - 응답을 놓친 배치가 보류로 남는다.
  - 다음 순서: 운영 DB에 마이그레이션 `20261126160000_flowme_tu_repeat_extras_v1`을 적용한다(데이터 QA r3, 사용자 승인) → 2단계(쓰기 스위치 켬, Flow writeRepeat가 값을 보존).
  - 복귀: polish 8d34d37f(`codex-qa-polish-20261126\run-package-r3-20261126-142032\release`).

- 운영: **`8d34d37f` / `AVEeG_UARuaROyICsaGdC`**. `gemini/polish-20261126` 다듬기 묶음을 b8311961 위에 올렸다. 미리보기 계정 전용이고 DB 변경은 없다.
  - 오늘 탭
    - 날짜 아이콘을 단색으로 바꾸고 '지난 날'을 오른쪽 정렬했다.
    - 머리와 기호 모양을 하나로 맞췄다.
    - 반복 안내는 한 번만 보인다.
    - 오늘과 이후 사이에 32px 여백과 선을 두었다.
  - 진행률 큰 원을 없애고 링을 눌러 입력하게 했다. 메타는 한 줄로 보이고, 시간은 제목 위로 옮겼다(사용자 결정).
  - 폴더 '지금까지 한 것'에서 끝낸 일을 고치고, 끝냄을 취소하고, 그 취소를 되돌릴 수 있다.
  - Gemini 웹이 리뷰했고, Neon이 쓰고, Codex가 QA를 세 번 돌렸다. 배포는 297초에 DEPLOYED로 끝났다.
  - 복귀 순서: b8311961(`codex-qa-int-20261126a\run-package-20261126-1053\release`) → 9d0c88eb.
  - 다음 묶음: 키보드 ↑↓로 쓸 자리 이동(GEMINI-REVIEW-KEYBOARD-NAV-20261126.md), 시간 칩 [직접…]과 길이 끌기.

- 운영: **`b8311961` / `-KIl4VGGMShHaLQsYMQha`** (`claude/int-20261126a`). 미리보기 계정에만 보이고 DB 변경은 없다.
  - 들어간 것: PC 시간 칸(일·3일·주·달, 끌어서 시간 정하기, 걸리는 시간 칩), 오늘 탭 정리 B안, 반복 할 일 고치기 1단계, Flow 한곳 정리 1단계.
  - 만든 과정: Neon이 개발했고, Codex가 검토·QA·패키징을 맡았다. QA는 세 번 돌았다. Claude는 한도 89% 때문에 총괄만 했다.
  - 배포: 영수증 `D:\flowme-work\codex\codex-qa-int-20261126a\run-package-20261126-1053\release\TU-DEPLOY-RESULT.json`(277초, DEPLOYED). 배포 뒤 /alpha 200(새 빌드), /alpha/old 307, /f 404.
  - 받아들인 위험: 두 기기가 동시에 고치면 서버가 시간·장소·순서를 나중 조작 우선으로 저장한다. 막으려면 DB 변경이 필요해서 백로그에 두었다.
  - pins는 4.43MB이고, 16MB 상한 템플릿으로 만들었다.
  - 복귀 순서: future-phone 9d0c88eb → int-i r3 → r6g.
- 이전 운영(11/26 01:5x): **`9d0c88eb` / `zT0zSAEs1ivqiyccHpT50`** (`gemini/future-view-20261125`)다. int-i r3 위에 미래 보기 폰 1단계(v1.2, 사용자 "추천대로ㄱ")를 더했고, 미리보기 계정만 대상이다.
  - 들어간 것: 내일부터 7일 빈 날 + 쓰기, 8일 뒤 달 묶음과 [날짜 고르기], 빈 달은 석 달까지, 날짜 머리 달력 시트, '다음 달까지 n개 ›'.
  - Gemini Neon이 쓰고 개발-C가 검토했다. Codex QA는 3회차에 통과했다(r1 날짜 머리 안 바뀜, r2 위쪽 줄 44px 높이 변화로 머리가 오감 → 위쪽 영역 높이 고정). 폰 미리보기 헤더는 이제 줄어들지 않는다.
  - DB 변경은 없다. 영수증 `D:\flowme-work\codex\codex-qa-future-phone-20261126\run-r3-20261126-0113\release\TU-DEPLOY-RESULT.json`(270초, DEPLOYED). 배포 뒤 /alpha 200(새 빌드), /alpha/old 307, /f 404.
  - G-02 원본 JS는 48d75165 대비 +556B다(한도 +600). **pins 4,191,184B / 4,194,304B라 다음 패키지 전에 줄여야 한다.**
  - 복귀 순서: int-i r3(`codex-qa-int-20261125i-r3\run-20261125-171352\release`) → r6g → time-fix → reader-r2.
  - 다음: PC 시간 칸(일·3일·주·달, 끌어서 시간 정하기, 길이 칩), 시안 ①의 끝 시각 표시(TuLine 공용), 반복 할 일 고치기 기획.
- 이전 운영(11/25 17:4x): **`de40392d` / `Z2FkHeHf7DlJoNvS-xb4t`** (`claude/int-20261125i-r3`). r6g 위에 아래가 더해졌다. 새 기능은 모두 미리보기 계정만 대상이다.
  - 줄 묶음: 원하는 줄에 쓰기 v3.3과 Gemini 수정, 자동 완성, 단축키·↑↓, 용어
  - 정리 v1과 지연 조각
  - 폴더 여정판 1단계(Gemini Neon 작성, 개발-C 검토)
  - 기록 P2 수정
  - 비미리보기 화면에서는 '끝낸 일 보기'가 '끝낸 기록'으로 바뀐 것만 다르다(결정 15).
- 배포: 11/25 17:4x. 영수증 `D:\flowme-work\codex\codex-qa-int-20261125i-r3\run-20261125-171352\release\TU-DEPLOY-RESULT.json`.
- QA: Codex r2 HOLD(P1 2건) → r3 READY. 데이터 계층은 Neon PASS(r2).
- DB: 17:2x에 `20261125160000_flowme_tu_record_revive_v1`을 적용했다. 총괄이 Chrome에서 SQL Editor에 붙여 넣는 방식이었다. 바뀐 것은 트리거 두 개의 본문이며 md5가 일치한다. 기록은 `db-backups\20261125-revive-v1\APPLIED.md`, 백업은 flowme_backup_20261125c다. 그 전 15:3x에 `20261124140000`을 적용했다.
- 복귀 순서: `codex-qa-int-20261124g-r6g-browser\run-20261125-132518\release`(r6g) → time-fix(dfafc8e4) → reader-r2(445c1010). **445c1010 아래로는 되돌리지 않는다.** 이 폴더들은 모두 정리 금지.
- 주의: Supabase 조직이 지난 주기에 Egress를 넘었다. 유예는 11/29까지다. 이번 주기 사용량은 0.085/5GB, DB는 153MB다.
- 다음: 미래 보기 + PC 일·주 달력 기획, 반복 할 일 고치기 기획, 선택 이동 다듬기.
## 11/23 밤 갱신 (총괄)

- 운영(11/23 23:52): **`48d75165` / `zAgKzBu1QJSPY6TdCletj`** (claude/int-20261123b). 오늘 화면 D4(위 바 "예전 화면의 글 N개 ›" 링크, 폰 아래 탭 설정), 예전 화면 닫기(env `FLOWME_ALPHA_OLD_SCREEN=closed`: /alpha/old와 옛 북마크·해시 북마크 → `/alpha?old=closed`, 안내 한 줄 1회; 옮기지 않은 계정은 옮기기 화면과 "예전 글 보기" 그대로), 새 가입은 옮기기 없이 새 구조로 시작(`tu_start_v1`). 공개 Flow `/f`·가져오기 코드는 들어 있지만 env `FLOWME_ALPHA_TU_PUBLIC`·`_APPROVAL` 꺼짐(/f 404). 아침 요약 푸시 공개 키 env 유지.
- 경로: 개발-B 합치기 → Codex QA r1 HOLD(P1 미이전 계정 원문 못 읽음, P2 해시 북마크 안내 없음, P3 닫힘 꺼짐에서 ?old=closed 처리 차이) → 개발-A `cd0661ae` → 개발-B r2 → Codex QA r2 READY(운영 Inspect INSPECTED, pins 3,489,755B) → 총괄 배포(137초, DEPLOYED). 배포 뒤 /alpha 200, /alpha/old 307, /f 404, 운영 buildId 확인.
- 운영 폴더 `D:\flowme-work\codex\codex-qa-int-20261123b-r2\release`, 복귀 `D:\flowme-work\codex\codex-package-push-key-20261123\release`(`c216846e` / `WhBlLGFSa98d_I3w2wUDe`). 둘 다 정리 금지.
- 미확인: 실제 폰 한글 입력, 실제 계정 가입, 실제 푸시 수신(첫 08:00 크론 실행 확인 필요).
- 기획: 계획 만들기 v7.4(아티팩트 6rHCaDmxjAxfkemXiC6UWt), 공개 Flow 페이지 v2. Gemini 웹 비평 반영해 UX-Claude가 v7.5·공개 v3 작업 중 → 개발-C.

## 11/22 새벽 갱신 (총괄) — 아래 11/11 내용은 기록으로만

- 운영(11/23 03:5x): **`b758e418` / `atks4Fa4nscrcxj_bkMoY`**. 캘린더 지난 날짜에 하위 할 일·반복·메모 표시, '모든 폴더'에 폴더 반복·메모 유지, 끝내지 않은 지난 반복에 ✓ 없음, 주·월·연만 있는 폴더 달력의 '할 일 없음' 수정, Flow 가져오기 '다른 날'을 다음 단계보다 늦게 고를 수 있음(순서 안내), 날짜 없이 가져온 뒤 첫 기준일에 지난 단계 고르기, 지난 날 배지·메뉴 순서·'이전 더 보기' 수정. 운영 폴더 `D:\flowme-work\codex\codex-qa-b758e418-20261123\release\tu-launch-root`, 복귀 `cand-b39f8142`(정리 금지). Codex CLI QA(기능 전부 통과) → D: 0.79GB라 패키지 보류 → 끝난 .next 138개 정리(26.7GB) → 패키지·실런처 3104·운영 Inspect READY → 총괄이 패키지 명령으로 배포(151초, DEPLOYED). 시험 계정에서 오늘·캘린더 화면 확인, /alpha/old 200, /f 404. **pins 파일 4,035,811B / 4,194,304B — 다음 패키지 전에 줄여야 함.** /alpha 새로고침 30초 지연은 36회 재측정에서 재현 안 됨(원인 미확정).
- 운영(11/22 17:10): **`16f367ec` / `y5WceTYjBfY-ZgXSiEjMS`**. 폰은 + 버튼이 아래 탭 줄 맨 오른쪽으로, 태블릿·PC는 위 막대 "+ 할 일"로 옮겼다(떠 있는 버튼 없음). 미리 보기 계정은 Flow 비공개 초안을 만들 수 있다(공개·/f/·가져가기는 계속 막힘, 공개하기 버튼 꺼짐과 안내). 운영 폴더 `D:\flowme-work\claude\qa-v10\cand-16f367ec\release\tu-launch-root`, 복귀 `cand-3ac093ae`(둘 다 정리 금지). 배포 뒤 시험 계정에서 탭 줄 +와 초안 만들기·공개 꺼짐을 총괄이 직접 확인했다. 본 계정·시험 계정 모두 미리 보기 켬(ui_preview). 새 P3: 목록 끝 근처에서 위 날로 옮기면 화면이 113px 내려감(이전 51px).
- 운영(11/22 21:20): **`b39f8142` / `748RU-2PNGJlvHWpSIHqF` = v12 전체**. 이번 주 빈 날 접은 줄, 다음 주부터 할 일 있는 주·달 머리줄, … 첫 칸 자세히(상태 표시는 보기만), 지난 날 고치기·덧붙여 쓰기(끝냄으로 생김, 날짜는 밀린 일에서), 폴더 끝낸 기록 카드(개발-A), Flow 시트 키보드 수정이 들어갔다. 복귀 `cand-8748250c`. 21:10 첫 시도는 새 세대가 뜬 직후 경로 확인에서 HOLD → 자동 복구(약 12초)됐다. 터널 재연결 경쟁으로 보이며, 재시도 때 경로 로그를 확인했다. 배포 도구의 pins 파일이 4MB 한도에 닿음(이번만 압축) → 다음다음 배포 전에 정리 필요.
- 운영(11/22 17:54): **`f98c9324` / `VZx3Y855JHXaPSwGsCX-s`**, 운영 폴더 `cand-f98c9324`, 복귀 `cand-16f367ec`(셋 다 정리 금지). 19:39 `8748250c` / `hv9euZ9I96GJ9lp9_EO67` 운영(Flow 초안 시트 다크 모드·닫기·고정 저장 막대, 탭 줄 + 앞 구분선; Gemini 검토 반영), 복귀 `cand-f98c9324`. 다음 후보 `c91eb363`(폰 키보드 위로 저장 막대). f98c9324 내용: Backspace 줄 합치기는 글자만 있는 줄일 때만(끝냄·마감·옮긴 적·메모·하위·추가 값이 있으면 합치지 않고 커서만 윗줄 끝으로). 그동안은 합친 아랫줄이 알림 없이 복구함으로 갔다(되돌리기·복구함으로 복원 가능).
- 기획(11/22 오후): Gemini Neon과 6라운드 대화 → `PLAN-v3-POC-DRAFT.md`, `GEMINI-DIALOGUE-20261122.md`. 다음 PoC "내 기록을 Flow로"는 백지 먼저, 60%/35% 세 구간 판정. 폴더 영수증 손 시험 `RECEIPT-HANDMADE-20261122.md`. v12 시안(빈 날 접힌 줄·주/달 머리줄·지난 날 고치기·영수증) 작업 중. .ics 폰 시험 파일 `D:\flowme-claude-scratch\poc-ics\`.
- 운영(11/22 12:02): **v10 폰 미리 보기 `910ac2ae` / `GRzmUnb3A4iQBM0NXEbI9`** — Claude QA 세션이 QA·배포(사용자: 11/22 23시까지 코덱스 대신 클로드). 운영 폴더 `D:\flowme-work\claude\qa-v10\cand-910ac2ae\release\tu-launch-root`(정리 금지). 미리 보기는 여전히 시험 계정만. 남은 P3: 자정 넘어 Enter로 이어 쓰면 어제 칸에 저장, … 메뉴로 날짜 바꾸면 포커스 안 돌아옴.
- 그 전: **dev-b 후속 `a3474f1e` / `ZpDgo09ublY8E1vTW4EX2`** (11/22 03:02: 미리 보기 게이트를 진짜 오프라인일 때만 기억값 사용, 머리줄 탭 포커스 수정). 그 아래 dev-b 미리 보기 `691baddb` / `G7fr-1ET29gxysZgW4oX2` (02:29), 그 아래 dev-a 수정 `78442484` / `JtYwtTMla96WXf_i2w2co`(00:24: 부분 중복 감지 + 두 줄 버그 B1 + 계정 확인 3가지). 복귀 세대 = 78442484. 새 구조(TU) 켬: `/alpha` 새 화면, `/alpha/old` 옛 편집기.
- 본 계정은 11/19 새 구조로 옮김(옛 화면 복귀 기한 12/3). 시험 계정도 11/21 옮김.
- 새 오늘 화면(v4: 날짜 머리줄·빈 날 접기·새 … 메뉴·비슷한 일 안내·확인할 것 맥락)은 `tu_accounts_v1.settings.ui_preview="today-v4"`인 계정만 켜짐 = 시험 계정만. 본 계정과 다른 계정은 화면 그대로.
- 알려진 P3: 기능을 끈 `/alpha`의 초기 JS가 next8보다 109바이트 큼(화면·TU 표식 같음, 총괄이 받음). 실제 폰 한글 입력·iOS는 아직 미확인.
- 역할(11/21 사용자): 개발 = Claude 개발 세션, Codex = QA·검증·배포 준비만.
- 기획 원본: `D:\flowme-claude-scratch\planning\20261117-talk\` (DECISIONS-NOW.md, style-mockup/REDESIGN-TODAY.md·SPEC-TODAY.md, BACKBATCH-DESIGN.md, feedback/FEEDBACK.md). 밤샘 기록: `D:\flowme-claude-scratch\reports\overnight-20261121.md`.

---

2026-11-11 00:10 총괄(Claude) 갱신 · ★ = 사용자가 결정하거나 직접 할 일

## 한눈에

- 운영 Alpha: **typelag 2차** `6fda5f27` / `h8jrAIv8SOZjvbibyH6QA` (11/11 16:18 가벼운 반영 36회차, DB 변경 0): 바뀐 행만 다시 그리기(스위치 localStorage flowme:alpha:row-patch=off), 루트 CSS 변수 재계산 제거, 조합 중 폴더 범위 값 유지, 닫힌 시트 다시 그리기 멈춤. 그 아래 typelag 1차 `0e324f9c`(35회차, 13:10). 되돌리기 = typelag 1차 `0e324f9c` / `Q71loFCHfXu6pnypEncKT`(typelag-qa product, 보존). 그 아래 int7b r3 저장 A(문구 분리·자동 확인·복구함 문서별) + B(틀린 줄만 보류·[맞추기]) + 할 일 옮기기·날짜 칸 + 하위 할 일 빈 줄·표식 안 한글 조합·'보내지 못함' 거짓 충돌 수정, 그 아래 int6a. 되돌리기 = 직전 운영 int6a `e01d6b51` / `L3t1Xyp_HGigDHPspReXX`(int6a-qa product — 디스크 정리 보존 필수).
- 오늘 반영 순서: 첫 화면 공식 카드 `3f129de7`(03:35) → 번들 4 `edc588c2`(13:1x) → 입력 v2 1단계 `964d1070`(14:4x) → 번들 5 시각 A `f5cd4eb4`(15:2x) → P1+P3 `dbc3e0f0`(20:0x). 모두 독립 QA_GO 뒤 반영.
- **R6 시험 계정 삭제·복원 연습 완료(11/7 18:47~19:05, 실행서 v6.8).** 지우기(DeleteCommit)→지운 뒤 확인·전체 8표 비교 PASS→되살리기(RestoreCommit)→원래와 같은지 확인 PASS→사전 사본 폐기·새 연결 10회 확인 PASS→정지 원값 복원. 총괄 확인: 정지 해제, 세션 1 유지, 대상 행 1·5·1·1 그대로, 시험 계정 다시 열면 저장본 그대로.
- R5 정기 백업: 11/7 18:00 첫 예약 실행 PASS(40초, 사본 26MB). 같은 날(KST) 수동 첫 사본은 하루 1개 규칙으로 교체됨.
- DB 약 229MB/500MB(11/7 복원 연습 스키마 삭제 뒤).

## 다음

순서 규칙(11/8): 기획(PRD) → UX 목업 → 사용자 확인 → 개발 → 목업 대조 QA. 버그·P3는 예외. 요구사항 두 층(11/10): 큰 흐름은 PRD.md, 한 줄 동작 규칙은 RULES.md(ID·상태·근거·커밋·시험). 보고는 규칙 ID로.

| 순서 | 할 일 | 담당 | 상태 |
| --- | --- | --- | --- |
| 0 | 저장 재설계 A(문구 분리·자동 확인·확인 완화·복구함 문서별) + B(오류 없는 쓰기: 틀린 줄만 보류·[맞추기]) + 할 일 옮기기 + 하위 할 일 빈 줄 수정 → 후보 int7b | Codex 통합, 개발 복구함 +1 수정 | 끝: 11/11 07:13 운영(34회차). 남은 P3 2(태블릿 폴더 [글]에 [날짜] 없음, 거절 때 상태 문구) |
| 0b | 저장 C 원문 저장소(문서별 원문 표·CAS·이중 쓰기) | Codex | savec3 `0be401d5` 합성 PASS(앱 연결, 계정별 flag 기본 꺼짐, 끔 = 지금과 바이트 같음). 11/11 07:12 사용자 운영 DB 변경 승인. savec4 `949aa93e`(r3+savec3) 준비 끝(11/11 08:36): 운영 적용 묶음 r5(한 트랜잭션, 공개 저장 함수 교체 + 수동 C2 RPC 권한 닫음, 되돌리기는 RAW 0일 때만), 로컬 73/73, 시험 1,890/0/2. 390 Undo는 저장 중 Ctrl+Z가 막히는 기존 동작(r3도 40회 중 1회) → P3. 기타 독립 검토 GO(09:05, int6a 처리기로 적용 전후 46호출 중 45 바이트 일치·1은 service_role 직접 호출, 되돌린 뒤 46/46). 조건: 세션 유지 연결(5432), 사전 읽기 3건(09:1x 총괄 확인 모두 PASS: bypassrls true, P0013 0, 다른 호출자 0), 사전 확인 직후 적용. 오늘 밤 조용한 창: 백업 → 적용(flag 끔) → 운영 로그 적용(ops-logs.ps1 10e4bda7). 앱 배포는 int8b와 합쳐서. 사용자 계정 켜기 전 ★한 번 더 알림 |
| 1 | F4-b 폴더 화면 '＋ 오늘 할 일'(FR-7) | 개발 | 끝(int4 29회차 11/10 00:4x) |
| 2 | F5-b 내 공개 Flow 관리 + F5 P2(문서 둘 이상이면 재열기 할 일 '날짜 미정') | Codex·개발 | F5-b·P2 끝(int4 dc74ee78). 남은 P3 4건도 이미 운영(1ba2ac26·726b9f9b), 제작 화면 UTC 시각만 새로 고침 42f855db → int8 |
| 3 | 화면 전체 시각 다듬기 F6 | UX → 개발 | B1·B2(30회차)·B3 쓰기 레일(int5) 끝 |
| 4 | F7 자연어 날짜 + F8 1단계(밀린 일 띠) → 후보 int8 | Codex | int8b `1ed47d3a`(r3 기준, 개발: F7 뒤쪽 날짜 말·빠른 수락 저장 먼저·W-CARRY-10 Undo 수정). 남은 것: 성능 재측정(지난 측정은 PC 41~85% 사용 중이라 무효, int7b 배포 뒤 저부하 창), 날짜 칩 = (가) 바로 옮김(사용자 11/11 07:5x), 그다음 기타 QA-int8 |
| 4a | W-ADD 오늘·주간·월간 '할 일 추가' 자리(PRD 12절, 규칙 9개) | UX → ★확인 → 개발 | UX 목업 끝(26장, 질문 3). 아침 ★확인 → 개발 |
| 4b | F8 이어지는 할 일·비슷한 할 일(AI 0) | UX → 개발 | PRD 13절, 권장대로(11/10). UX 목업 중 → ★확인 → 1단계(띠 + 오늘 탭 정리, 저장 0) |
| 5 | 운영 로그 보존(앱·터널 오류 회전 파일) | Codex 구현 끝(099f22e7) → 적용 준비 → 총괄 적용 | r3 기준 재고정 끝(11/11 07:38, 준비 PACKAGE f0011975, 새 manifest 8d04aa47, 운영 변경 0). 손 단계를 스크립트 하나로 바꾸는 중(Codex) → 오늘 밤 조용한 창에 총괄 적용 |
| 6 | Flow 파이프라인 3·5·6단계(링크 줄 서버 명령, 계정 자료, 폰 달력 구독) | 기획 | ★ 서버·DB 승인 항목, 순서 결정 때 |
| 7 | Alpha → main 이식(PR 1 draft #227) | 총괄·Codex | Alpha 안정 뒤 |

## 사용자 몫 (★)

| 할 일 | 언제 |
| --- | --- |
| 폰에서 쓰기·오늘·Flow·폴더 탭·공개 세 걸음 써 보기(키보드 올라올 때 폴더 화면 머리 위치) | 지금 |
| 홈 화면 아이콘 다시 설치(⋮ → 앱 설치)로 주소줄 없애기 | 아무 때 |
| W-ADD 목업 고르기 3개(`inbox/ux-wadd-20261111/wadd-mockup.html`, 보고 `inbox/ux-wadd-20261111-0005.md`, 각 첫 안 권장) | 11/11 아침 |
| 오늘 못 끝낸 일 = 옮김 / 복사(이어하기) / 달력 시트, 쓰기 날짜 순서 위·아래 — UX 목업 오늘 10:00(`inbox/ux-carry-order-*`), 권장 옮김+달력 시트, 위가 과거·열면 오늘로 | 11/11 오전 |
| 11/12 뒤 Supabase 사용량 확인(R8) | 11/12 뒤 |
| 쓰기 화면 복구함 항목(11/10 저녁 3개) 확인·정리 — 잃은 입력 없음 | int7b 배포 뒤 |
| 폰 알림(push) 켜기 — 그 전까지 배포는 10분 전 대화로 안내 | 나중에(11/10 사용자) |
| 지인 시험 날짜(정해지면 신고·숨김 DB 승인과 연락 주소 함께) | 보류 |

## 기획서 색인 (원문은 저장소 밖 `D:/flowme-claude-scratch`, 공개 repo라 링크 대신 경로)

| 주제 | 문서 | 결정 |
| --- | --- | --- |
| UX 전체 점검 | `inbox/ux-audit-20261106-2311.md` | 번들 1~3 반영(11/6~7) |
| 쓰기 화면 다듬기(번들 4) | `inbox/write-polish-spec-20261107-1139.md`, 목업 `inbox/write-polish-20261107/` | 반영 `edc588c2` |
| 입력 체계 v2 | UX `inbox/input-v2-ux-20261107-1256.md`(목업 `inbox/input-v2-ux-20261107/`), 기획 `inbox/input-v2-plan-20261107-1253.md`, `planning/20261107-input-v2/STORAGE-PLAN.md` | 저장 문법 유지·입구만 막대로. 1단계 반영 `964d1070`, 2~3단계 대기 |
| 시각 방향 | `inbox/visual-direction-20261107-1312.md`(목업 `inbox/visual-direction-20261107/`) | ★A 차분한 문서형 + 도구줄 줄이기(결정 기록 11/7), 반영 `f5cd4eb4` |
| 공개 글 신고·숨김(7e) | `planning/20261107-report-hide/PLAN.md` | ★DB 승인은 지인 시험 날짜 때 |
| 운영 로그 보존 | `inbox/ops-logs-plan-20261107-0336.md` | R6 뒤 구현 |
| R6 연습 실행서 | 최신 `D:/flowme-work/codex/r6-runbook-v6-7-20261107-01a168e3/operator/RUNBOOK.v6.7.md`, 경과 `inbox/r6-runbook-v6-*` | v6.8 대기 |
| 폴더 묶어 보기·쓰기(7k) | `inbox/folder-view-plan-20261107-1735.md`, `planning/20261107-folder-view/PLAN.md` | (가) 쓰기 '폴더별' 권고, 1단계 입구=모아 보기(권고안 적용, 사용자에게 알림). 3단계 '오늘에 쓰기' 자리는 그때 질문 |
| 입력 v2 2단계 | `inbox/input-v2-s2-spec-20261107-1738.md`(목업 `inbox/s2-today-20261107/`) | 기호 단축 3개·오늘 시작 줄·날짜 뒤 폴더 칩. 폰 '/' → 막대 폴더 목록 |
| 오늘 화면 시각 A | `inbox/today-a-spec-20261107-1738.md` | T1~T11 대부분 CSS, 폴더는 묶지 않고 '/ 이름' |
| Flow 콘텐츠 예전 vs 지금 | `inbox/flow-content-review-20261108-0011.md`, `planning/20261108-flow-content-review/REVIEW.md` | 비전 고리 한 번도 안 돎. 지인 시험 보류, 제작자 축 재개(AI 생성 아님, 연결) — 결정 기록 11/8 |
| Flow 경험 파이프라인 | `planning/20261108-flow-pipeline/` (기획 작성 중) | 만남 → 가져오기 → 캘린더·오늘 → 할 일 → 끝난 뒤 → 다시 만들기·공유 |
| PRD 1판 | `planning/20261108-prd/PRD.md`, 보고 `inbox/prd-20261108-0822.md` | 결정 4개(결정 기록 11/8). 다음 UX 필수 흐름 셋 한 벌 → 사용자 확인 → 개발 |
| 필수 흐름 셋 UX 한 벌 | `inbox/ux-core3-20261108-0841.md`, 목업 `inbox/ux-core3-20261108/` | 사용자 확인(11/8). P1·P2·P3 반영 끝(`106f2305`) |
| PRD 2판(F4 폴더 화면·F5 공개) | `planning/20261108-prd/PRD.md`, 보고 `inbox/prd2-20261108-2316.md` | 탭 '폴더', ＋는 home 오늘 구획, 공개 범위 그대로(결정 기록 11/8~9) |
| F4·F5 UX 한 벌 | `inbox/ux-f4f5-20261109-0354.md`, 목업 `inbox/ux-f4f5-20261109/f4f5-mockup-v2.html`, 토큰 `inbox/ux-f4f5-fix-tokens-1140.md` | 사용자 확인 '고쳐서 진행'(11/9). F4-a·F5-a 반영 `4d4ca748`, F4-b·F5-b 다음 |
| PRD 3판(F6 시각·F7 자연어 날짜) | `planning/20261108-prd/PRD.md`(2판 `PRD-v2.md`), 보고 `inbox/prd3-20261109-1727.md` | F6 두 안 비교, F7 '내일' 유지, F6 먼저(결정 기록 11/9) |
| PRD 14~16절(Enter 규칙·할 일 메뉴 = 옮기기·저장 재설계) | `planning/20261108-prd/PRD.md`, 원인 `inbox/save-rootcause-20261110-1640.md`, 목업 `inbox/ux-task-menu-20261110/`·`inbox/ux-save-b-20261110/` | 모두 사용자 확인(11/10). 3판 보강 6(11/10 23:12, `inbox/prd-update-20261110-2312.md`): 16-0 승인 3건·진행, 14-2 규칙 6·7(빈 줄 ↳·⇥ = 하위), 15-10 구현 차이 표(PRD 고침 3, 둠 4, 미루기·오늘로/내일로 옮김 여부 int7b QA로 확인) |
| 규칙 목록 RULES(두 층 나누기) | `planning/20261108-prd/RULES.md`, 보고 `inbox/prd-split-20261110-2325.md`, 정리 전 PRD `PRD-v3-full-20261110.md` | 규칙 136개(검증 33·구현 55·확정 43·제안 3·보류 2, `inbox/rules-fix-20261110-2325.md`). PRD 834→418줄. 충돌 4건 총괄 판단(밀린 일은 보이기만, 미루기는 int7b QA로 확인, 같은 일 기준은 구현에 맞춤) |
| 쓰기 모델·폴더 문법 | `planning/writing-model-20261029/`, `FOLDER-GRAMMAR.md` | 모델 A(10/29) |

## 기록 (11/5~, 새 줄이 아래. 11/4 이전과 N1~N6 시기 절은 [보관](tasks/2026-11-07-now-archive.md), 전체는 git 기록)

- 11/5 19:02 가벼운 절차 3회차 DEPLOYED: ccf17a13 / ne70K4ky7oaZr8DvyWicE(실폰 3건: 열린 체크 표시 거절 안내, 숫자 '가지'로 통일, 알림 중 옛 반복 띠 숨김). 10경로 기대값, DB 변경 0, 복귀 N6r. QA F1(복구함이 탭 안에만 보관 — 기존 범위)은 수용, 탭 밖 보관은 개발 중. 쓰기 화면 '최근만 쓰기'(결정 기록 11/5) 개발 대기.
- 11/6 00:41 가벼운 절차 4회차 DEPLOYED: 6653ae1f / Ijyecj77QsISMdJligFzQ(쓰기 '최근만 쓰기': 200줄 넘는 문서는 오늘-6일 이전 날짜 구획과 [미정]의 끝낸 일을 접음, 원문은 바꾸지 않음, 숨긴 순서가 바뀌는 편집은 저장 거절 후 펼치기·복구함). 10경로 기대값, DB 변경 0, 복귀 N6r. 복구함 탭 밖 보관은 QA 4회 NO_GO로 제외(backlog 7). 남은 것: 실폰·실 IME 확인, 접힌 옛 구획 반복 줄 첫 회차는 펼칠 때까지 안 붙음.
- 11/6 07:34 가벼운 절차 5회차 DEPLOYED: 77d0251e / 9SwalZrXdAweZS3hb4v1g(쓰기 p3: 회차 못 받은 반복 줄이 있는 옛 구획은 접지 않음, 거절 상태 [보기]·[접기]·[최근만 보기] 첫 누름 동작). 독립 QA 기타 세션 QA_GO, 10경로 기대값, DB 변경 0, 복귀 N6r. 남은 것: 실폰·실 IME.
- 11/6 09:06 가벼운 절차 6회차 DEPLOYED: e7759bc6 / 5yKghCpBoIGhP9AZP2rR4(복구함 탭 밖 보관 v2를 77d0251e 위로: 다른 탭 사본은 읽기만, 자기 사본만 navigator.locks 안에서 확인 뒤 정리, 중복 허용). Codex 독립 QA_GO(모델 21·native 7·화면), 10경로 기대값, DB 변경 0, 복귀 N6r. 로그아웃 정리·경고는 관찰 사용자 전에 따로. 남은 것: 실폰·실 IME.
- 11/6 14:12 공식 Flow 1차 6건 공개(공식 계정, 사용자 로그인 뒤 총괄이 PC Chrome으로 공개): 생활법령 4(여권·휴대품·면허·출생신고) + 반복 2(운동·영어). Codex 11/6 재대조·고친 줄 대조 OK, 합성 리허설 2회 PASS. 미리보기 출처 '· 개인 작성', 일정 미정, 운동 상세 칩 ↻ 매주 월·목/평일·@ 노출 0 확인. 차 관리는 2차(NHTSA 출처로 교체 중).
- 11/6 14:15 가벼운 절차 8회차 DEPLOYED: f65bcfde / _to6rQBbM7UhPpWmGEKj6(실행 고리 1안: 가져온 Flow 상세 '내 진행', 마지막 체크 때 '해 봤어요' 한 번·대기열, 작성자 '내 활동 › 내 Flow에 남은 후기'). Codex 재QA QA_GO(1차 NO_GO F1·F2 고침), 10경로 기대값, DB 변경 0, 복귀 N6r. 공개 뒤 '확인이 필요한 입력 1개'(공개 초안 보관본)는 기존 동작으로 확인, P3.
- 11/6 15:2x PC 자동 재부팅. 운영 감독기가 15:22 같은 빌드(_to6rQBbM7UhPpWmGEKj6)로 자동 재시작, 공개 주소 health 200. 끊긴 작업(Codex P3 QA, 개발 P3b)은 15:30 재개 지시.
- 11/6 15:31 공식 Flow 2차 2건 공개(FlowMe 자작, 출처 '없음 · FlowMe가 만든 예시 일정'): 매일 한 줄 적고 일요일에 한 주 돌아보기, 매일 5분 정리와 주말 집안일. 합성 리허설 PASS, Codex 대조 OK. 상세 칩 정상·@ 노출 0. 공식 Flow 합계 8건. 차 관리는 재가져오기 중복(P3b) 수정 뒤.
- 11/6 16:18 가벼운 절차 9회차 DEPLOYED: 94a1bb4d / JHWValP7MUD4uPNUMUgu0(Flow P3 4건 + P3b: 목록 카드 반복 표시, 0개 다시 가져오기 단추 끔, 빈 글 아무 곳 눌러 쓰기, 주의 문구(119) 메모 줄로 가져가기, 같은 Flow 재가져오기 중복 0, 카드 '반복 할 일'). Codex QA_GO(재부팅 뒤 재개), 10경로 기대값, DB 변경 0, 복귀 N6r. 남은 P3: 넣을 것 없는 혼합 Flow 새 문서 가져오기 단추·안내. QA 중 npm 1회 실행 사고 기록(INCIDENT-NPM).
- 11/6 16:21 공식 Flow 차 관리 공개(자동차 정기검사·공기압·엔진오일 챙기기): 정기검사 한 번짜리 2줄 + 공기압 @1개월마다 + 오일 가져올 때 주기 고름. 공기압 출처 NHTSA(한국타이어 약관 때문에 교체). Codex 최종 대조 OK, 재가져오기 중복은 94a1bb4d로 해결. 상세 칩 ↻ 1개월마다·'가져올 때 주기 고름', @ 노출 0. 공식 Flow 합계 9건. 12/3 뒤면 생활법령 자동차 쪽 재대조.
- 11/6 17:19 공식 Flow '이사 후 2주 안에 할 일: 전입신고·확정일자·자동차 주소' 공개(한 번짜리 3줄, 생활법령 3쪽 2026-10-15 기준). Codex 대조 FIX 6건 반영 뒤 재대조 OK. 공식 Flow 합계 10건.
- 11/6 19:41 가벼운 절차 10회차 DEPLOYED: 6b794dbf / SdGgdB_XK5-VYkxVgnZac(P3c: 혼합 Flow 다시 가져오기 0개 단추 끔, 공개·후기 성공 뒤 초안 보관본 정리 / 복구함 로그아웃 경고·'남기고' 기본·닫힌 탭 행만 지움 / R7 후기 공개·계정 삭제 뒤 공개물 남음 문구 / 지운 작성자 공개물 읽기 'FlowMe 참여자'로). 기타 독립 QA_GO(390·1280 14/14, 보안 모델 20/20), 10경로 기대값, DB 변경 0, 복귀 N6r. 남은 P3: 공식 표시는 서버 판정 필요(설계 OFFICIAL-MARK-DESIGN, 승인 항목), disaster-recovery 검사 엄격.
- 11/6 저녁 R6 막힘 풀기 시작: 개발에 DR 복원 검사(지운 작성자 공개물 거절) 범위 보정과 로그아웃 '지우고' P3 2건, Codex에 복원 연습 v2 두 표(snapshots·social_state) 생성 코드 조사. 공식 표시 A안은 DB 마이그레이션이라 사용자 승인 대기.
- 11/6 Codex payload2 조사 PARTIAL: 복원 연습 v2 snapshots·social_state 둘 다 계정 식별 열이 없고 생성 코드를 찾지 못함. 계정별로 골라 지울 수 없으므로 R6에서 이 두 표는 '복원 연습 스키마 통째 정리'(★ DB 구조, R6 실행 승인 때)로만 해소한다.
- 11/6 21:10 개발 중간: DR 복원 검사 보정 a7f237d5(지운 작성자 공개물만 검사 안에서 인정, 156/156). 지운 작성자의 사진 붙은 공개 글은 계속 거절 → R6 SQL에서 media 처리 정해야 함. 사용자 공식 표시 A안 승인 → Codex 구현 시작.
- 11/6 21:43 개발 끝: 7f214a04 / VsCEna0da2tjK0Fv9Ka6K(DR 보정 + 로그아웃 '지우고' 되살아남 막기, 다른 탭 사본은 경고 문장만). 기타 독립 QA 중.
- 11/6 22:18 Codex 공식 표시 A안 3e4ee962(합성 16/16, N6r 판독 6/6, 독립 검토 승인). 7f214a04 위로 합치기 맡김.
- 11/6 22:40 운영 DB 마이그레이션 flowme_alpha_official_actors_v1 적용(새 표 1·RPC 1, 기존 표·함수 변경 0, 파일 SHA 9078e055 대조). 확인: RLS 켜짐, 표 직접 권한 0, RPC는 authenticated만, 미로그인 호출 거절, 행 0. 되돌리기: 같은 이름 rollback SQL(drop function, drop table). 공식 계정 한 줄 켜기는 안전장치에 막혀 사용자에게 돌림. 운영 앱 그대로(SdGgdB_XK5-VYkxVgnZac).
- 11/6 22:27 사용자 "너가 해줘" → 공식 계정 한 줄 켬(공개 Flow 10개 가진 작성자 1명, 확인: 공식 행 1·공식 Flow 10). 되돌리기: delete from flowme_private.alpha_official_identities_v1. 화면 표시는 클라이언트 반영 뒤부터.
- 11/6 22:45 가벼운 절차 11회차 DEPLOYED: 7f214a04 / VsCEna0da2tjK0Fv9Ka6K(DR 검사 보정, 로그아웃 '지우고' 뒤 다시 담김 막기, 다른 탭 사본 경고 문장). 기타 독립 QA_GO(DR 합성 15/15, 390·1280 18/18), 10경로 기대값, DB 변경 0, 복귀 N6r. 남은 P3: busy에서 지운 직후 키 새로고침이면 다시 담김(손실 0).
- 11/7 00:0x 가벼운 절차 12회차 DEPLOYED: dcc6f895 / u_x1wWPFy1yK3YtD3dswa(공식 표시 A안 화면: Flow 작성자·판본 작성자가 모두 공식일 때만 상세 머리 FlowMe가 정리한 자료). 기타 독립 QA_GO(390·1280 16/16, 판독 호환 22/22, 관련 238/238). 운영 서버가 before .next에 아이콘 route-cache 2개를 써서 그 두 파일만 허용한 release-before-cache 판으로 Inspect→Deploy, 10경로 기대값, DB 변경 0, 복귀 N6r. 실계정 화면 표시는 미확인.
- 11/7 00:5x 가벼운 절차 13회차 DEPLOYED: 9335b84c / ggbSppUb89xI-2wUyB4mm(UX 1차: 개발 흔적 정리·로그인 문구·탭 FlowMe, 가져온 뒤 [되돌리기], 상세·시트·내 활동·오늘 다듬기, 앱 메타·아이콘, busy 새로고침 P3). 기타 QA_GO(390·1280 14/14, 판독 22/22), 반영 직전 before 캐시 실측 0으로 패키지 갱신(2e80c151) 뒤 Inspect→Deploy, 10경로, DB 0, 복귀 N6r. 운영 로그인 화면 문구 확인.
- 11/7 01:4x 가벼운 절차 14회차 DEPLOYED: 29318cac / Ezc_UcDVTEXygSi6d9jxt(UX 2차: Flow 화면 공용 색, 판본→버전/저장본·이야기, 공개 거절 글 화면). 기타 QA_GO(390·1280 16/16, 판독 22/22, 고정 사본 00:52 BUILD 기준), 반영 직전 캐시 실측 0 패키지 b22c35a6, Inspect→Deploy, 10경로, DB 0, 복귀 N6r. P3 "버전 2이" 조사. 3차 기타 QA 맡김.
- 11/7 02:1x 가벼운 절차 15회차 DEPLOYED: 8cc5bdff / WzUn3pGZGgdjXiKt506o2(UX 3차 아래 탭 쓰기·오늘·분류·Flow·나, 더보기 서랍 없앰, 복구함 시트). 기타 QA_GO(390·1280 14/16, 판독 22/22) — P2 1건: 늦은 탭 충돌로 이동 거절 때 나 탭이 복구함 시트를 안 엶(손실 0, 같은 화면 [복구함 열기] 있음) → 다음 묶음. 패키지 실측 갱신 9c81cb4e, Inspect→Deploy, 10경로, DB 0, 복귀 N6r. 시험 계정 폰 폭에서 탭 5개 확인.
- 11/7 03:1x 가벼운 절차 16회차 DEPLOYED: 10dca741 / 4j6H3AYG0Byttax14p75c(저장 대기 안내·머무르기·10초 상한, social 응답 끊김 lookup 회복, 나 탭 복구함 시트, 복구함 덜 친 줄 원문 보존, 숫자 뒤 조사). 기타 QA_GO(390·1280 16/16, 판독 22/22), 패키지 실측 bb08e900, Inspect→Deploy, 10경로, DB 0, 복귀 N6r. P3: 대기 중 다른 탭 누름은 거절(손실 0). 첫 화면 공식 카드 QA 맡김.
- 11/7 03:3x 가벼운 절차 17회차 DEPLOYED: 3f129de7 / XuE3AgXSz9JU4tv4Iq0_M(빈 계정 첫 화면 공식 Flow 카드 최대 3개). 기타 QA_GO(390·1280 14/14, 판독 22/22, 새 P3 0), 패키지 실측 0983b9af, Inspect→Deploy, 10경로, DB 0, 복귀 N6r. 이것으로 11/6 밤 UX 점검의 1~3차·첫인상·저장 대기가 모두 운영에 있음.
- 11/7 03:30 기획 신고·숨김 최소안(planning/20261107-report-hide/PLAN.md): 공개 JSON은 두고 신고 표·숨김 표·RPC 2개(약 110줄, ★DB 구조)로 화면에서만 가림, 처리는 총괄 SQL, 이의 제기는 R7 연락 주소 메일. 총괄: Codex SQL 대조는 하고, ★승인은 지인 시험 날짜를 정할 때 연락 주소 켜기와 함께 묻는다. 한계: 가린 글도 로그인 사용자가 받는 JSON에는 남음.
- 11/7 03:36 Codex 운영 로그 보존안(inbox/ops-logs-plan-20261107-0336.md): supervisor가 앱 stderr·터널 ERR/FTL을 고정 코드만 남긴 JSON 줄로 D:에 하루 1파일·7일·5MiB 상한, 원문·ID·이메일·URL 저장 0, 로깅 실패가 서비스에 영향 0. supervisor·core 수정과 runtime pin·manifest 갱신, supervisor 세대 전환이 필요해 앱 반영과 따로. 총괄: 채택, 구현은 R6 연습 뒤 조용한 시간에.
- 11/7 03:5x 사용자 "지워도 됨" → 복원 연습 스키마 2개(flowme_m6_restore_lab, _v2, 표 23개) 삭제. 먼저 pg_dump 백업(D:/flowme-claude-scratch/dumps/lab-schemas-20261107, 69.7KB), 그 스키마 함수에 기대던 storage.objects 정책 3개(실험 버킷 전용, 객체 0)도 함께 삭제, 되돌리기 기록 ROLLBACK-NOTE.md. 확인: lab 0, event trigger 6, 공식 행 1, 운영 health 200, DB 231→229MB. 빈 실험 버킷은 남김. R6 payload 막힘 해소 → Codex 카드 v5.
- 11/7 04:1x 신고·숨김: Codex SQL 대조 FIX 4(동시 신고 상한·R6/R5 범위 문장·되돌리기 원래 값 보존·빈 표에서만 drop), 로컬 PG17 32/32. 기획 PLAN 2판에 반영. 적용은 ★ 지인 시험 날짜 정할 때.
- 11/7 04:38 R6 카드 v5 READY_FOR_TEST_ACCOUNT(SQL19 FREEZE 5d2dc9f3, 관리 18관계, lab 부재 검사로 바뀜, 독립 R2 승인). 실제 삭제 release는 BLOCKED. 남은 조건: 새 기대핀, 시험 계정 상태 대조, 세션 차단·worker 배출, Storage 대상 0, beforeimage·DR 메모리 검사, ★삭제 승인. Codex에 연습 실행서(RUNBOOK.v5) 맡김.
- 11/7 07:14 사용자 ★"시험계정 지워도 돼" 승인(R6 연습 1회, 시험 계정 한정). Codex 실행서 v5 작업 중(07:10 로컬 v5 실행 중) → READY_TO_RUN 오면 총괄이 실행.
- 11/7 07:49 Codex 실행서 v5 HOLD: 0단계가 관리자 키·시험 계정 JWT 파일(admin.env)을 요구 → 총괄은 키·토큰을 다루지 않으므로 v6 요청(ban은 psql로 banned_until 한 행, Storage는 native SQL만, 확인은 내장 브라우저 탭 관측).
- 11/7 08:50 Codex 실행서 v6 READY_TO_RUN(키·JWT 없음, ban은 psql 한 행). 09:00~09:08 총괄 실제 실행: 0단계 PASS, 1단계 Catalog·Storage 정의 수집 PASS(READ ONLY). 실행 중 결함 3개 발견(Node 24 spawn 인코딩, PS5.1 ConvertFrom-Json 배열, pwsh 안 PS5.1 Set-Acl·BOM) → 원본은 두고 운영자 preload로 우회. 1단계 의미 검토(설정 4묶음 손조립)는 실수 위험이 커서 멈춤. 계정 자료·Auth 변경 0, ban 0. Codex에 v6.1(결함 수정 + 검토 조립기 + 실제 PS5.1·psql 로컬 끝까지 실행) 맡김. 승인 기한 11/8 07:14.
- 11/7 09:48 Codex v6.1 READY(결함 수정+의미 검토 조립기). 09:49~09:52 실제 실행: 00·01 PASS(조립기 통과), 시험 탭 저장본 확인, 02에서 HOLD — 전체 8표 DR이 운영 전체 자료 약 194MB(operations 150MB·accounts 44MB)인데 엄격 검사 한도 30MB. ban 0·자료 변화 0. Codex에 v6.2(운영 크기에서 도는 native hash 비교 방식) 맡김.
- 11/7 10:48 Codex v6.2 READY(전체 8표는 native 행 해시 비교). 10:5x 실제 실행: 00·01 PASS, 02에서 HOLD_DR_PRIMARY_KEY — 검사기가 보존 보관 표 PK를 owner_id 하나로 가정(운영은 owner_id+source_sha256). 조용한 구간 공지 후 바로 해제. ban 0·자료 변화 0. 실제 실행에서 네 번째 발견이라 원칙 수정 요청: 하드코딩 기대값 전수를 수집된 운영 Catalog와 기계 대조, fixture를 운영 DDL에서 생성(v6.3).
- 11/7 11:26 사용자 실폰 캡처: 쓰기 화면이 "너무 좁고 PoC 수준". 총괄 동의(제목 위 빈 띠·가는 선, 텍스트 링크 도구줄, 폴더 줄이 날짜보다 강함, 끝낸 일/지난 기록 카드 버튼, 탭바 위 빈 띠). UX 세션에 번들 4(쓰기 화면 시각 다듬기) 스펙 맡김. 상단 파란 주소줄은 manifest standalone이라 번들1 이전 홈 바로가기 탓으로 봄 → 사용자 ★재설치 안내.
- 11/7 11:30~12:15 R6: v6.3 HOLD(미확인 8범주) → 총괄 보충 Catalog READ ONLY 수집 1회 → v6.4 HOLD(구조 해소, Supabase 내부 함수 본문 16항목 남음). 총괄 결정: 로컬 재현 범위를 좁힘(flowme 쪽은 운영 DDL 그대로, auth·storage 내부는 최소 스키마, 내부 함수 미재현·운영 fail-closed로 분류) → v6.5 요청. 11:39 UX 번들 4 스펙 완료 → 개발 구현 중(본문 높이 함수가 위 여백을 읽게 1곳, 폴더 이름 16px 유지).
- 11/7 12:24 번들 4 개발 완료(edc588c2 / yppZUlWjHQlBtx_llLrXj) → 기타 세션 QA·PACKAGE 중. 12:44 사용자: 입력 체계가 불편('[' 날짜, '- /' 폴더 불편, 기존 방식 아니어도 됨). 입력 체계 v2 설계 시작 — UX(상호작용·목업), 기획(저장 모델·호환·IME·단계 출시). 총괄 초안: 쓰기 막대 [날짜][폴더] + 자연어 날짜 제안 칩 + 줄 맨 앞 '/' 명령 팔레트, 저장 문법은 밑에 유지.
- 11/7 13:1x 번들 4 쓰기 화면 다듬기 운영 반영: edc588c2 / yppZUlWjHQlBtx_llLrXj (light deploy run 18, QA_GO write-polish-qa-20261107-1259, package ca7f86ee…, DB 0). 경로 10개 정상, 시험 계정 화면 확인. 복귀 N6r c489bc34 / SRb2pBAyRg0YHv1Z5xAzW (직전 3f129de7). 기존 P3: 짧은 화면(390×480) 빈 계정 첫 화면 카드가 탭 위에 겹침. 입력 v2: UX·기획 보고 합쳐 1단계(막대 [날짜][폴더]·집중 모드·'/' 메뉴에 폴더) 개발 중, 사용자 질문 3개는 권고안으로 적용 후 알림.
- 11/7 13:07 사용자 실폰: "나아지긴 했음, 아직 상용 수준은 아님". UX 세션에 상용 수준 시각 방향 2안(색·서체·간격 한 벌, 끝낸 일·폴더 표시·오늘 강조·탭바) 설계 맡김. 저장 형식 불변, 입력 v2와 충돌 금지.
- 11/7 13:1x UX 시각 방향 2안(inbox/visual-direction-20261107-1312.md) → 사용자 선택: A 차분한 문서형 + 도구줄 제목 줄 하나로 줄이기. 번들 5로 개발 예약(입력 v2 1단계 커밋 위).
- 11/7 14:02 R6 v6.5 READY → 14:03~14:11 실제 실행: 00·01·02(전체 8표 native BASELINE PASS, 운영 읽기 12s)·03-ban PASS. 같은 탭 새로고침 관측: 앱 문구 '계정 자료를 확인하지 못해…' + GoTrue /auth/v1/user 403 — 실행서가 받는 두 증거(정확 문구·401)와 달라 HOLD. abort-before-delete PASS, banned_until NULL 복원·세션 1 유지 확인, 자료 변화 0. 조용한 구간 공지·해제. Codex v6.6 요청(403·실제 문구 증거 추가, 앱 세대 bridge를 일반 해시 대조로). 13:54 입력 v2 1단계 개발 완료(964d1070 / 160KrunqhpVrMM9tKhEaz) → 기타 QA 중. 번들 5 시각 A는 개발 예약.
- 11/7 14:4x 입력 v2 1단계 운영 반영: 964d1070 / 160KrunqhpVrMM9tKhEaz (light deploy run 19, QA_GO input-v2-s1-qa-20261107-1440, package 8fc68598…, DB 0, 경로 정상). 쓰기 막대 [☐][날짜][폴더][⇤][⇥][↳][⋯], 집중 모드, '/' 메뉴 폴더. P3 IV-P3-1(폴더 칩 뒤 ↶는 연결만 풀고 '- 이름' 남김, 기존 규칙). 번들 5 시각 A(f5cd4eb4 / Eh9JzcpKosIjYuIoMz3cx) 기타 QA 중. 복귀 N6r.
- 11/7 14:51 R6 v6.6 READY → 14:53~15:00 실제 실행: 00~03-denial PASS(GOTRUE_USER_403 ×3, 시험 탭 닫음), 04-drain-read PASS(대상 작업·업로드·활성 연결 0, 백업 작업 18:00 대기), 04-storage HOLD_STORAGE_BACKUP_BUCKET_UNRESOLVED — flowme-alpha-backup-temp-v1에 9/30 객체 4개(다른 두 계정 소유, 대상 0)인데 설정에 백업 버킷 정의 없음. abort-before-delete PASS, 정지 해제 확인, 자료 변화 0. Codex v6.7 요청. 시험 탭은 닫혀 다음 실행 전 ★시험 계정 재로그인 필요할 수 있음.
- 11/7 15:2x 번들 5 시각 방향 A 운영 반영: f5cd4eb4 / Eh9JzcpKosIjYuIoMz3cx (light deploy run 20, QA_GO visual-a-qa-20261107-1519, package c5c25163…, DB 0, 경로 정상). P3 VA-P3-1(폰 읽기 화면에서 폴더 이름 첫 글자 탭 → 분류 열림, 기존 동작). 복귀 N6r.
- 11/7 15:52 R6 v6.7 READY → 15:55~16:00 실제 실행: 00~05 전부 PASS(저장소 버킷 처리 통과). 06 DeleteDry에서 HOLD — 사전 점검이 flowme_snapshot_n6_20261102 계정 표 전체 해시를 한 문장으로 계산하다 문장 20초 제한 초과(23.1s, 되돌림). ATTEMPT가 생겨 실행서 정지 해제 분기 금지 → 총괄이 READ ONLY로 대상 행(1·5·1·1)·전체 수 불변 확인 후 banned_until을 영수증 값 CAS로 NULL 복원(1행). 자료 변화 0. 조용한 구간 공지·해제. Codex v6.8 요청(큰 표 해시 운영 크기 대응, ATTEMPT 뒤 복구 분기 정식화). 승인 기한 11/8 07:14.
- 11/7 02:20 개발 다음 묶음 10dca741 / 4j6H3AYG0Byttax14p75c(8cc5bdff 위: 저장 대기 안내, 숫자 뒤 조사, social 명령 응답이 터널에서 끊기면 같은 requestId로 lookup만(재전송 0), 나 탭 복구함 시트, 복구함이 덜 친 체크 줄도 원문 그대로 새 문서로). 되돌리기 502 원인: 서버 커밋 뒤 Cloudflare 터널이 응답을 502로 바꿈, 운영 앱·터널 로그는 supervisor가 버려 없음. 기타 QA 맡김.
- 11/7 02:32 개발: 빈 계정 첫 화면 공식 Flow 카드 최대 3개 3f129de7 / XuE3AgXSz9JU4tv4Iq0_M(10dca741 위, 공식 RPC 판정만, 목록 실패면 카드 없음, 카드는 상세로만, 1212/0). 10dca741 QA 뒤 QA.
- 11/7 02:3x R5 정기 백업 운영 시작: Codex round3(핀 cc258829) → 총괄 핀 확인 PASS → 첫 dayend Capture PASS(35초, APP8 사본 26.5MB, manifest 35a316c9) → 회전 모의(KEEP 1, 삭제 0) → 로컬 PG17 격리 복원 PASS(8표 count/hash, 서버 정지·포트 해제) → 예약 'FlowMe-Regular-APP8-v1' 등록(매일 18:00 KST, 주말 포함, 놓치면 켜질 때 실행, 일7·주4 회전 삭제 포함). 다음 실행 11/7 18:00. 공식 표 1행은 APP8 밖 → 복구 때 별도 절차(OFFICIAL-RECOVERY.md). PC가 꺼져 있거나 로그아웃이면 그 회차는 밀린다.
- 11/7 02:38 R6 준비: Codex 새 SQL19 FREEZE ee3d007d, 카드 v4, BLOCKED release 초안. HOLD 이유: 시험 계정이 복원 연습 v2 payload 캡처보다 먼저 생겨 시간 가드 미충족. 풀 방법 둘: (가) 복원 연습 스키마 2개(23표 1.4MB, 실험용 남은 것)를 백업 뒤 삭제 — ★ DB 구조 삭제 승인, (나) payload 캡처 뒤 시험 계정을 하나 더 가입. 총괄 권고 (가).
- 11/7 01:26 사용자가 새 시험 계정을 이메일 가입으로 만들고(주소는 기록 안 함) 내장 브라우저에 로그인, Supabase 대시보드도 로그인해 둠.
- 11/7 01:30 총괄 시험 계정 확인(R1·R10, 390폭, 운영 29318cac): 첫 화면 '처음 오셨네요' → 빈 개인공간 → 첫 할 일 '저장됨' → Flow 찾기 11개 → 공식 Flow 상세에 'FlowMe가 정리한 자료'(실계정 확인) → 새 문서로 가져오기 '저장됨'·[되돌리기] 보임. 결함: [되돌리기]가 서버에선 적용됐는데 이어진 social 요청 하나가 502 → 화면 '저장 여부 확인 못 함'(새로고침하면 정상, 손실 0). 같은 때 공개 health 1회 502. 개발에 원인 조사 맡김. 연습용으로 같은 Flow 다시 가져와 둠.
- 11/7 01:45 개발: 느린 저장 중 이동 수정 06337fb0 / HBE4EzbGuYhHs3ha8KJgF(8cc5bdff 위). 저장은 그대로 기다리되 0.8초 넘으면 저장 중…·[머무르기], 10초 넘거나 실패면 이동 안 하고 이 기기에 남아 있다는 안내·[복구함 열기]. 건너뛰는 길 0, 1198/0. 원인: navigate가 flushAll을 상한·안내 없이 기다림. 3차 반영 뒤 조사(버전 2이)·되돌리기 502 수정과 묶어 QA.
- 11/6 23:58 UX 1차 9335b84c / ggbSppUb89xI-2wUyB4mm(dcc6f895 위, busy P3 포함, 1184/0/2). B9는 메모 줄 흐린 색, C5는 읽기 이름만으로 대체. 기타 QA 맡김, 개발은 2차 시작. 사고: 개발이 임시 worktree를 --force로 지우다 junction을 따라 운영 의존성 폴더의 .bin·lock·@alloc 삭제 → 같은 lock 설치본에서 복사 복구(대조 같음, 운영 영향 0). 규칙: worktree 지울 때 junction 먼저 cmd /c rd.
- 11/7 새벽 R6: Codex READY_FOR_PG_CHECK(SQL19 FREEZE 9e5baf75, 공식 표·공개 사진 0 가드, 카드 v3). PG 검증 파일은 운영 DB의 Supabase 기본 event trigger 6개에 막히는 설계라 실행 안 함 → Codex에 로컬 PG17 임시 클러스터 실행 + 6개 허용 목록 v4 맡김. 보안 점검(advisors): RLS 정책 0 표들(의도), 공식 RPC security definer(의도), 유출 비밀번호 보호 꺼짐(선반 그대로).
- 11/7 00:22 UX 2차 29318cac / Ezc_UcDVTEXygSi6d9jxt(Flow 두 CSS 색 170곳→기존 토큰, 판본→버전/저장본 등 92곳, 충돌 화면 JSON 대신 제목·내용·[내 내용 복사], 1189/0/2). 1차 QA 뒤 QA. 개발은 3차(아래 탭) 시작.
- 11/7 00:33 R6 로컬 PG17 실행: v3가 helper 3개 문장 종료자 누락으로 구문 실패(LOCAL_FAIL, 합성 5건 미도달, 잔존 0). 총괄이 운영 event trigger 6개 정의를 읽기 전용으로 수집(비공개 보관, 6개 모두 있음·이상 0). Codex에 v5(생성기 수정·로컬 PASS·6개 정의 검토·지문 고정) 맡김.
- 11/7 01:1x R6 운영 합성 PG 검사 PASS: Codex v8(로컬 PG17에서 v5~v7 실패 고쳐 5/5) 을 운영 DB에서 1회 실행. exit 0, 합성 5건, 대상 잔존 0, 복원 hash 동일, 시험 namespace 0, event trigger 6 그대로, 마지막 ROLLBACK. 실행 뒤 별도 읽기도 잔존 0. 실제 계정 삭제 승인 아님. Codex에 effective SQL19 FREEZE·연습 카드 v4·release 초안 맡김.
- 11/7 01:3x 사용자 R5 정기 백업 예약 승인(일별7·주별4 회전 삭제 포함). 총괄: 전용 루트 Initialize OK, 첫 Capture는 HOLD_CAPTURE_SOURCE_PIN(11/3 핀과 캡처 원본 불일치, 2초, 삭제 0) → 우회 안 함, Codex에 핀 갱신·공식 표 범위·예약 시각·복원 확인 순서 맡김. 실폰 S5는 사용자 내일.
- 11/7 01:18 UX 3차 8cc5bdff / WzUn3pGZGgdjXiKt506o2(아래 탭 쓰기·오늘·분류·Flow·나, 더보기 17항목 이동 빠짐 0, 복구함 모달 시트, 한글 조합 중 탭 이동 원문 그대로, 1191/0/2). 2차 QA 뒤 QA. 개발이 찾은 기존 결함: 느린 저장 중 화면 이동이 30초 넘게 막히고 안내 없음 → 개발에 안내·머무르기·복구함 연결 수정 맡김.
- 11/6 23:00 사용자 "진행판 보고 자율적으로 권고대로, 용량 정리도 정기적으로". 용량: 끝난 worktree·QA 폴더 .next 74개 삭제(운영·되돌림·진행 중·2시간 안 폴더 제외), D 7.3→67GB 여유, 운영 그대로. 다음: Codex에 R6 SQL 갱신(공식 표·사진 처리)·흔적 없는 PG 검증 스크립트, 개발에 7d(예전 할 일 현재값을 글 표기로)·busy 새로고침 P3.
- 11/6 22:44 Codex 공식 표시 통합 dcc6f895 / u_x1wWPFy1yK3YtD3dswa(7f214a04 위, 겹침 0, 1,179 PASS). 기타 독립 QA 맡김.
- 11/6 23:10 사용자 "디자인·UX 개선할 부분도 보고 개선해줘" → UX 세션에 Flow 여정 점검(390·1280, P1~P3 표). 쓰기 편집기는 결함만. 구현은 점검 뒤 S 크기 P1·P2 묶음으로.
- 11/6 23:09 개발: 7d는 C2 칩과 충돌해 멈춤 → 총괄 C안(하지 않음, 결정 기록). busy 새로고침 P3 수정 2c2df474 / Ki8s_b7z9TeMXBUEwP86S(1153/0/2), 다음 묶음에 합침. 사용자 "실서비스에서 멀어 보인다" → 운영 로그인 화면에 '개발계·실제 자료 넣지 마세요·PoC 열기' 확인, UX 점검에 실서비스 느낌(개발 흔적·첫인상·시각 체계·길 찾기) 추가.
- 11/6 23:11 UX 점검(inbox/ux-audit-20261106-2311.md): P1 2·P2 9·P3 8, 개발 흔적 18. 기능 고리는 막힘 없음, 멀어 보이는 건 겉(개발계 문구, Flow 화면만 초록 66색, Flow·내 활동이 더보기 서랍 안). 총괄 결정: 1차 S 묶음(개발 흔적 정리·가져온 뒤 되돌리기 단추·상세/내 활동/오늘 다듬기·앱 메타)을 개발이 dcc6f895+2c2df474 위에 구현, 2차 Flow 화면 토큰·용어('판본'→'버전')·충돌 화면, 3차 아래 탭 5개(쓰기·오늘·분류·Flow·나) 채택.
- 11/6 23:50 UX 2차 명세(inbox/ux-bundle2-spec-20261106-2350.md): Flow 두 CSS 78색 → 기존 토큰(새 토큰 0), 판본을 버전(공개 Flow)·저장본(문서 기록)으로 나눔 31곳, 충돌 화면 문구 19개. 1차 뒤 개발 구현. UX에 3차 아래 탭 명세 맡김.
- 11/6 UX 3차 명세(inbox/ux-bundle3-spec-20261106-2319.md): 더보기 17항목 모두 새 자리(빠짐 0), 복구함은 어디서나 여는 시트, 새 탭은 기존 navigate()만, 1280은 옆 막대 5줄. 2차 뒤 개발 구현.
- 11/5 17:36 사용자 실폰 확인(4c6e367d, 테스트 계정, N10 V6 대체): 밀린 일 카드·[오늘로 옮기기]·[되돌리기]·[하나씩 정리] 시트, 반복 줄 칩·체크 후 다음 회차(11/12) 모두 동작. 남은 것: 지우는 중 '확인이 필요한 입력 1개' 안내(P2), 카드·단추·시트 숫자 불일치(P3), 예전 방식 반복 띠가 알림과 겹침(P3) — 개발 세션 수정 중.
- 11/5 15:44 가벼운 절차 2회차 DEPLOYED: 4c6e367d / jqu05Kavti_BNZQEZF7u6 운영 반영(N7~N11b + 공식 반복 Flow 가져오기). 로컬·공개 10경로 기대값, DB 변경 0. 복귀 대상 N6r c489bc34 / SRb2pBAyRg0YHv1Z5xAzW. 실행기는 정지 경합·초기 대기 상태 판정을 고친 v2. 남은 것: 사용자 실폰 확인(N10 V6 대체), 공식 반복 Flow 3개 게시.
- 11/5 14:50 가벼운 절차 1회차: N11b 반영이 기존 앱 정지 직후 프로세스 식별 불일치로 HOLD(N11b 시작 안 함). 실행기가 복귀용 N6r(N6 + 반복 기록 보존 4파일)로 자동 재시작, 공개·로컬 10경로 정상. 운영은 N6r. 재시도 없이 Codex 원인 분석·실행기 수정 중. 반복 Flow 가져오기는 중복 판정 수정(4c6e367d) 재QA 대기.
- 11/5 12:51~12:54 운영 중단 약 3분: N7 앱 전용 반영(READY15)이 N6를 멈춘 뒤 교체 창 만료로 중단(자동 되돌리기 없음). 재시작 때 감시 프로그램이 지워진 보호 파일(11/4 빌드 정리)로 막힘. 총괄이 그 파일을 원래 값으로 되살려 N6 복구, 공개 경로 확인. N7 미반영. 다음 반영은 실패 시 자동 복구가 있는 가벼운 절차로. 같은 날 N4·N5 DB 안 사본 삭제(430→241MB).
- 11/5 08:42 N7 실제 6회차(READY12): DB a~g 전부 PASS, A COMMIT 완료(운영 DB 정리 적용). 앱 1단계 PrepareDecision이 HOLD(새 DB 영수증 형식 수용 실패 추정)라 앱은 N6 유지. Codex가 앱만 반영하는 READY13 준비.
- 11/5 01:49 N7 실제 5회차(READY10): a~d PASS, e Dry의 BACKUP_CAS 문장이 30초 제한 초과로 HOLD(잠금 약 49초 보유 후 롤백). A 미적용, 운영 잠금 0, 앱 N6 유지. Codex가 운영 무잠금 문장별 측정 후 READY11.
- 11/7 16:25 병렬 시작: 개발 P3 묶음 5건, UX 입력 v2 2단계·오늘 화면 시각 A 명세, 기획 폴더 묶어 보기(7k). Codex R6 v6.8 진행 중.
- 11/7 17:35 기획 7k 보고: 쓰기 '폴더별'(기존 ProgramFolderRegionEditor 활용) 권고, 1단계 폴더 입구 → 모아 보기. 개발에 P3 뒤 순서로 예약.
- 11/7 17:38 UX 명세 2건(입력 v2 2단계, 오늘 화면 시각 A). 개발 대기열: P3 → 폴더 모아 보기 1단계 → 오늘 시각 A → 입력 v2 2단계. 별도 개발 세션은 원격 연결 중이라 못 띄움.
- 11/7 18:12 사용자 실폰: 최근만 보기에서 맨 위 '오늘 11월 7일 / 미분류 / 할 일' 입력이 '지난 기록과 이어지는 입력이라 저장하지 않았습니다'로 거절(입력은 남음). P1. 기타에 재현·어느 반영에서 생겼는지·최소 수정 의뢰. 18:00 R5 첫 예약 백업 PASS(SCHEDULED_CYCLE_COMPLETED, 40초, 26MB).
- 11/7 18:20 P3 묶음 개발 완료(a5148bf3 / -m2cG-UqfZJPknr6NwUG-). 18:4x 기타가 P1 원인 확인(번들 5 맨 위 빈 줄 접기, 함수 수준) + 별개 기존 결함(최근만 보기 폴더 칩 '입력 보관 실패') 발견. 개발에 P3 위로 두 P1 + 길게 누르기 이동 복구 + '나' 탭 단추 가림을 한 번에 맡김. 폴더 모아 보기 등은 그 뒤.
- 11/7 18:46 R6 v6.8 READY(큰 표 해시 120초 문장 분리, 로컬 287MB 전체 470초). 18:47~19:05 실제 실행 00~09 전부 PASS: 06 지우기·VerifyPurged·PURGED 비교, 07 되살리기·VerifyRestored·RESTORED 비교, 08 사본 폐기·완료 영수증, 09 정지 원값 복원. 조용한 구간 30분 공지. 총괄 READ ONLY 확인과 시험 계정 화면 확인 정상. 실제 실행 7회차에서 끝남(앞 6회는 모두 삭제 전 안전 중단).
- 11/7 19:19 P1 수정 개발 완료(dbc3e0f0 / V4pHel6aqJXSB94W2nJi4 = P3 + P1 두 건 + 길게 누르기 이동 복구) → 기타 QA 중. 19:55 R6 연습 private export 폐기: Codex 목록·스크립트(Plan→Dispose→Verify)로 시험 계정 원문 export 8파일·98,446B 삭제, 보존 565파일 SHA 불변(VERIFIED_8_ABSENT_565_SHA_UNCHANGED).
- 11/7 20:0x P1+P3 운영 반영: dbc3e0f0 / V4pHel6aqJXSB94W2nJi4 (light deploy run 21, QA_GO p1-p3-qa-20261107-1949, package 77aad031…, DB 0, 경로 정상). 사용자 모양 261줄 문서 19사례 저장, 안전장치 3건 유지.
- 11/7 21:07 폴더 모아 보기 1단계 QA NO_GO(구역 30+ 저장 실패, 기존 결함). 개발: 입력 v2 2단계 멈추고 구역 편집기 수정 먼저(b9d18bdb 위). 오늘 시각 A(b9d18bdb)는 QA 판정만, 반영은 누적으로.
- 11/7 21:13 입력 v2 2단계 개발 끝(b0818d45 / YPpquKAFsRUrmn7Q7kTpG, 첫 커밋 a627a708 쓰기 진행 배지). 구역 편집기 수정은 b0818d45 위로 쌓아 폴더 모아 보기·오늘 A·입력 v2 2단계와 한 번에 누적 QA·반영.
- 11/7 21:34 오늘 시각 A QA_GO(판정만), 22:47 입력 v2 2단계 QA_GO(판정만, `[` R1 78건 다른 날 변화 0·↶ 1회 복귀 78/78, 최근만 보기 261줄 저장). P3 기록: TA-P3-1 폰 ＋ 접근 이름(구역 수정 브랜치에 포함), 폰에서 새 머리 줄 뒤 ↶까지 × → ⋯ → ↶ 세 번(↶가 ⋯ 안이라). 구역 편집기 수정 대기 → 누적 QA·반영.
- 11/7 22:52 구역 편집기 수정(c44e58aa / Mkx20OXBwKv92zs3a5K36, 원인: 키마다 전 구역 재검사·재그림 비용) → 누적본(폴더 모아 보기 1단계+오늘 A+입력 v2 2단계+수정) 기타 QA 중. 23:15 Ctrl+Z 폴더 칩 일치(5ee51219), 23:50 폴더 모아 보기 2단계 '날짜별/폴더별' 전환(01016065 / KZNiVq66vJW9Yn5ddfqjr) — 다음 묶음. 개발은 사용자 실폰 피드백 대기.
- 11/8 00:2x Flow 콘텐츠 비교 보고 → 사용자: 지인 시험 아직, 제작자 축 재개(AI 생성 아님·콘텐츠 연결), 전체 경험 파이프라인 설계 요청 → 기획에 맡김.
- 11/8 00:42 누적본 c44e58aa QA NO_GO: 1배는 고쳐짐, 4배 감속(폰 흉내) 큰 문서에서 구역 저장 거절 남음(입력은 복구함), 부하 중 경고 없는 키 빠짐 2건(단독 0). 개발에 자동 다시 붙이기·키 빠짐 원인 수정 맡김(01016065 위). 00:40 UX Flow 파이프라인 1·2단계 목업 → 사용자 선택: 오늘 Flow 띠는 모든 쓰기 문서 위, 공개 기준일은 매번 고르기(기본 처음 날).
- 11/8 01:53 구역 수정 2(75eaee53, 원인: 저장자 busy 거절·저장 중 구역 읽기 전용으로 키 버림) → 누적 75ee QA 중. 02:40 Flow 1단계(2ad102ad: 가져오기 미리보기·[달력에서 보기]·달력 강조·오늘 Flow 띠), 03:15 Flow 2단계(cdb6b1e2: 공개 편집기 기준일 버튼, 이름은 소개 첫 줄 — anchorLabel 칸은 공개 자료 모양 변경이라 보류) → QA 대기열. 03:29 Flow 3단계 연결 줄 판정: 들여쓰기 소속·글자 고침 오류·되돌리기 분리(서버 명령 모양 변경 필요) 위험으로 보류. 개발은 4단계(링크로 찾기) 가능성 판정 중.
- 11/8 04:2x 누적본 운영 반영: 75eaee53 / MmoYvyV4-L4lXOI-45Nf2 (light deploy run 22, QA_GO cumulative-75ee-qa-20261108-0420, package 3bce345f…, DB 0, 경로 정상). 4배 감속 42·80구역·261줄 9/9, 키 빠짐 0/89. P3: 날짜별/폴더별 단추 40px, 폴더 기억 키 로그아웃 때 남음, 새로고침 폭주 60초에서 80구역 1/6 복구함(다시 저장 가능). 다음: Flow 1·2·4 묶음(135889a3) QA 중.
- 11/8 05:3x Flow 1·2·4단계 운영 반영: 135889a3 / X7qXi90w6Tkmrnp0p2nEL (light deploy run 23, QA_GO flow-s124-qa-20261108-0527, package 2e8a1633…, DB 0, 경로 정상). P3: 흰색 리터럴 3줄, scheme 없는 youtube.com은 낱말 검색, 띠 접기 키 로그아웃 때 남음. Flow 3단계 연결 줄 보류, 5·6단계는 ★승인 대상. 개발 대기(사용자 실폰 피드백 뒤 결정).
- 11/8 05:4x 디스크 정리: D: 9.6GB → 44GB. 11/5~11/8 QA 폴더의 다시 만들 수 있는 .next 43개(약 34GB) 삭제. 운영(flow-s124-qa)·직전(cumulative-75ee-qa)·N6r 복귀·의존성 루트·manifest guard는 제외, 삭제 뒤 운영 BUILD_ID·health 200 확인.
- 11/8 08:17 사용자 실폰(폴더별 보기·Flow 탭): "난잡함, 기획·요구사항·UX 먼저 했나" → 기능 개발 멈춤, 기획 PRD 작성 시작(planning/20261108-prd/). 그 뒤 UX 전체 화면 설계 → 사용자 확인 → 개발.
- 11/8 08:4x PRD 1판 사용자 결정 4개(모두 권고안). 개발: 날짜별|폴더별 전환 숨김(작은 수정). UX: 필수 흐름 셋 한 벌 설계 시작.
- 11/8 08:47 날짜별|폴더별 숨김 개발(4c59e142, P1과 함께 반영). 08:5x UX 필수 흐름 셋 목업 사용자 확인 → P1 개발 시작.
- 11/8 11:2x 필수 흐름 셋 P1 운영 반영: fc9e7660 / JPlcDo4B6U4etA0vASd1x (light deploy run 24, QA_GO core3-p1fix-qa-20261108-1110, UX 목업 대조 MATCH, package 900320e2…, DB 0, 경로 정상). P2(Flow 탭) 4c37e01a는 UX FIX 2건(제목 위계, 도착 토스트 닫힘·출처 줄 되돌리기) 반영 중 → QA → 반영.
- 11/8 12:1x 필수 흐름 셋 P2 운영 반영: 3f7cd824 / 9Hbykv6eZY48j8Azair0o (light deploy run 25, QA_GO core3-p2-qa-20261108-1212, UX MATCH core3-p2c-uxreview, DB 0, 경로 정상). 다음 P3(미루기 칩·Flow 이름 메타·나 화면) 개발 시작.
- 11/9 00:1x 필수 흐름 셋 P3 운영 반영: 106f2305 / xD-uAGC27c6K-ir9x88SA (light deploy run 26, QA_GO core3-p3-qa-20261109-0008, UX MATCH core3-p3b-uxreview, DB 0, 경로 정상). 필수 흐름 셋(쓰기·오늘·Flow 가져와 하기) UX 한 벌 반영 끝. P3 기록: [그날 보기]로 보기 바뀌면 [되돌리기]도 사라짐. 11/8 23:16 PRD 2판(F4 폴더 화면·F5 공개) — ＋는 home 오늘 구획, 공개 범위 지금대로, 탭 이름 '분류'→'폴더' 확정(11/9).
- 11/9 탭 이름 '폴더' 확정. UX에 F4 폴더 화면·F5 공개 목업 한 벌 요청(outbox/ux-f4f5-20261109). 순서: 목업 → 사용자 확인 → 개발(F4 먼저, ＋ 나중).
- 11/9 F4·F5 목업 사용자 확인('고쳐서 진행'). UX = 목업 v2 수정 3건(outbox/ux-f4f5-fix-20261109), 개발 = F4-a 폴더 화면 구현 시작(outbox/f4a-dev-20261109, ＋ 숨김). 화면 전체 시각 다듬기(서체·색·여백 인상)는 기능 자리 잡은 뒤 별도 트랙으로 백로그.
- 11/9 Codex 병렬: F5-a 공개 세 걸음(agent/alpha-f5a-20261109)·P3 묶음 4건(agent/alpha-p3c-20261109), F4 소유 파일은 읽기만 (outbox/codex-f5a-p3c-20261109).
- 11/9 17:0x F4-a·F5-a·P3c·P3d 운영 반영: 4d4ca748 / I2Ymhg_jo4msgZURwv2-f (light deploy run 27, QA_GO f4f5-int3-qa-20261109-1655, UX F4 FIX3 반영·F5 FIX5(P3) 반영, DB 0, 경로 정상). 중간 NO_GO 2번(F5 한글 조합 메뉴 P1, 재열기 기준일 P1) 고쳐서 통과. 남은 P2: 문서 둘 이상이면 재열기 새 할 일 기준일 자동 복원 안 됨(안전 쪽 '날짜 미정', 안내 두 번) → 다음 손볼 때. 다음: F4-b(＋ 오늘 할 일), F5-b(나 › 내 공개 Flow 관리).
- 11/9 23:1x 병렬: 기타 = int4(89b3336b: F4-b+수정·F6-B1·F5-b) QA, 개발 = F6 B2, Codex = F6 B3 쓰기 레일(agent/alpha-f6b3-20261109)·F7 해석 lib(agent/alpha-f7lib-20261109), UX = F7 목업.
- 11/10 00:0x int4 89b3336b QA_GO(inbox/int4-qa-20261110-0001.md), 패키지 검증 PIN_MISMATCH: N6r .next 351파일 없음(총괄 11/9 정리 스크립트가 보존 목록에서 빠뜨림). 결정: 되돌리기 대상을 직전 운영 int3 4d4ca748로 바꿔 재패키징, N6r 재빌드 안 함. 교훈은 메모리에.
- 11/10 00:2x 28회차 HOLD→자동 복구(int3, health 200, DB 0): 실행기 StopKnown이 끝나는 중인 wrapper를 TerminateProcess → ACCESS_DENIED 경쟁(지난 24회는 wrapper가 먼저 끝남). 근거 inbox/int4-hold-20261110-0028.md. 실행기 수정은 Codex.
- 11/10 00:4x 29회차 DEPLOYED(release-r2 8a47b032): 89b3336b / zeFJxAbhqKHg6wt2ClYpt, QA_GO inbox/int4-qa-20261110-0001.md, 10경로 기대값, DB 0. 남은 P3: 관리·초안 날짜 UTC 'YYYY-MM-DD', 안내의 옛 메뉴 이름 '선택해서 공개', 1280 현재 탭 hover. 다음 배포 후보: F6-B2(+FIX5)·B3(Codex)·F7(목업 답 대기).
- 11/10 01:4x 30회차 DEPLOYED: 1ba2ac26 / udT8t_CBNHw_jBpkoyWZy, QA_GO inbox/b2-qa-20261110-0135.md, 10경로 기대값, DB 0. 남은 P3: 가져오기 시트·공개 창 반복 칩의 글자 ↻(ProgramDiscovery 512·525, Publisher 275-276·533). 다음: B3 쓰기 레일(Codex), F7(★목업 질문 2), 실행기 경쟁 수정(Codex).
- 11/10 16:37 32회차 DEPLOYED: int5 3ef6839a / Ik4Y60q1E26VEH3nxcZRS, QA_GO inbox/int5-qa-20261110-1543.md, release-r2(da294e93), 10경로 기대값, DB 0. 31회차 HOLD 진단 inbox/int5-hold-20261110-1625.md(부하, 제품 무관, 실행기 복구 예외는 v4에서). 남은 P2-INT5-1(빈 머리 정리 뒤 ↶ 줄 합쳐짐, 개발). 다음: Enter 14절(enter1 85e67db1), 옮기기(Codex), 저장 1단계 A(Codex), F7 UI, F8 성능.
- 11/10 18:06 33회차 DEPLOYED: int6a e01d6b51 / L3t1Xyp_HGigDHPspReXX, QA_GO inbox/int6a-qa-20261110-1758.md, 10경로 기대값, DB 0. 중단 18:05:06~18:06:14 — 사용자가 그 사이 쓰다 저장 확인 필요(캡처 bugs/save-block-20261110-1805a/b.jpg). 폰 알림 꺼져 있어 시작 안내가 닿지 않음.
- 11/10 11:2x F8 목업(inbox/ux-f8-20261110-1105.md) 사용자 '권장대로 일단': 밀린 일 띠 요약 한 줄, 같은 일 행 체크 = 모두 끝냄, [오늘 기록]은 3단계. F8 1단계 개발은 메모 팁 뒤(outbox/f8-s1-dev-20261110). 사용자 '폴더 줄 Enter가 그냥 줄바꿈' → Codex Enter 사실표 → 기획 Enter 규칙.
- 11/10 18:0x~19:3x Codex 보고: 저장 A `589a6033`(A1~A3·A5, 1492 PASS, DB 0), 할 일 옮기기 `571ed5fa`(1465 PASS), F7 UI `4d122f49`(성능 HOLD), 실행기 v4 LOCAL_PASS(복구 예외 기록·-CheckLoad, 운영 적용 전).
- 11/10 20:41~21:04 사용자 실사용: 하위 할 일을 넣을 때 저장 확인 필요 → '다른 곳에서 먼저 바뀐 내용'(기기 하나), 할 일과 하위 사이 빈 줄, 복구함 2→3. 원인: 응답 한 번 유실 뒤 pending이 풀리지 않음(controller.ts:106, A가 고침). 빈 줄은 Enter→↳ 경로와 시트가 기존 빈 줄 뒤에 넣는 것(개발 수정). 복구함 +1은 하위 칸 열림을 본문 입력 중으로 봄(개발 수정 중). 캡처 bugs/subtask-save-20261110-*.jpg.
- 11/10 20:45~23:30 개발 저장 B: `051c04cc`(퍼즈 거절률 39.38%→1.68%, 틀린 줄만 보류) → `50e4a6ea`(빈 줄 뒤 하위 시험) → `6f97952e`(↳·⇥ 빈 줄 = 하위) → `a6d20e2d`(시트 하위 빈 줄). 18:05 '/[ ]' 깨짐은 표시 문제로 판정(글 손상 없음).
- 11/10 21:14 Codex int7 초안 `cb06d90a`: e01d6b51 + A + 옮기기, 충돌 0, 1531 PASS·BUILD, 독립 검토 APPROVE. 브라우저 QA는 int7b(+B)에서 한 번만.
- 11/11 00:0x 사용자 "한숨 잘테니까 다음 진도도 쭉 빼줘요… 쭉 권장안대로". 밤사이 분배: Codex = int7b 통합 → int8(F7+F8) 성능 판정 → 저장 C int7b 위 재검증 → 로그 보존 적용 준비. 개발 = P3 묶음. UX = W-ADD 목업. 기획 = int7b QA 확인표(규칙 ID별). 기타 = int7b QA·반영 묶음 대기. int7b QA_GO면 저부하 때 반영(사용자 수면 중).
- 11/11 06:53 기타 int7b QA_GO(r3 76129d17): QA-int7b 전 행 + '보내지 못함' 재현 15/15, 한글 조합 r3 대 r2 17/17, 단위 1,742/1,745(DB 1·건너뜀 2), 퍼즈 1.68%, 롤백 호환 175/175. 고친 것 P1 1·P2 1·P3 3, 남은 P3 2. PACKAGE 40506bd3.
- 11/11 07:02 Codex savec3 0be401d5 합성 PASS(브라우저 53/54, 390 Undo 첫 실패 1건은 단독 재실행 PASS·원인 미확정). 07:12 사용자 "db 변경 승인" → Codex savec4 지시.
- 11/11 07:13 가벼운 반영 34회차 DEPLOYED: int7b r3 76129d17 / S_K1gGsWiyrKkchbWVJmz. Inspect 통과(재패키지 없음), 저부하(14·20·22%) 확인 뒤 Deploy, 10경로 기대값, DB 0, 복귀 int6a. 새 manifest SHA a29bfcd4. 이어서 Codex int8b 성능 재측정 저부하 창.
- 11/11 07:5x 사용자 F7 날짜 칩 = (가) 결정. 새 질문 2: 오늘 못 끝낸 일은 옮김 말고 복사? 달력? / 쓰기 날짜 순서 위·아래 → UX 목업(10:00), 기획 PRD 열린 질문 등록.
- 11/11 08:36 Codex savec4 949aa93e 준비 끝(운영 DB 적용 묶음 r5). 적용은 오늘 밤 조용한 창, 그 전에 기타 독립 검토. 사용자 F9·F10(달력 시트·흔적·날짜 순서) 결정 반영, 개발 구현 시작(접기는 보류).
- 11/11 08:5x 사용자: 입력 버벅임(태블릿 앱 설치 뒤에도). 되돌리지 말고 원인 찾기 → Codex int6a 대 r3 측정, 개발 키당 비용 프로필. 08:27 토큰 갱신 겹침 → 확인 401 결함(개발 authprobe). 세로 공간 안2 채택(F11). Codex는 이미 보낸 일까지만, 그 뒤 모델 설정 변경.
- 11/11 09:02 Codex 운영 로그 적용 스크립트 ops-logs.ps1(10e4bda7) 로컬 PASS(5.1·pwsh, 실패 주입 12건 복구). 09:05 기타 savec4 r5 독립 검토 GO(조건 3).
- 11/11 12:05 기타 typelag 1차 QA_GO(0e324f9c): 저장 원문·복구함·한글 17경우 동일, React 커밋 −36%, 부하 중 메인 스레드 −19%.
- 11/11 13:04 Codex 입력 지연 중간: 1280폭 할 일 입력 r3 398.9ms 대 int6a 341.1·309.1ms(r3가 느림), 한글 조합은 r3가 빠름. 키당 비싼 호출 = 편집기 행 배치 62.4ms·입력 표시 동기화 24.0·문서 줄 순회 22.6·날짜 구획 12.1. 확정 ABAB 대기.
- 11/11 13:10 가벼운 반영 35회차 DEPLOYED: typelag 1차 0e324f9c / Q71loFCHfXu6pnypEncKT. PACKAGE f62ca2fc, Inspect 통과. 저부하 대기 60분 시간 초과(개발·Codex 측정) → 사용자 "적정 기준선 + 지금 배포" → CPU 59~97%에서 배포, 2분, 10경로 기대값, DB 0. 배포 CPU 기준을 ops 5절대로 완화(측정 멈춤 요청 → 평균 60% 미만 → 15분 뒤 알리고 진행).
- 11/11 13:40 개발 typelag 2차 6fda5f27: 원인 트레이스(루트 CSS 변수 → 요소 약 2,000개 재계산, 조합 중 폴더 범위 값 손실로 음절마다 전체 렌더 2번, 닫힌 반복 시트 체크박스 재작성). 키당 중앙값 r3 대비 약 1/4~1/5.
- 11/11 13:2x 사용자 "35회차에서도 타이핑 딜레이" → 운영 DB 읽기 전용(숫자만): 가장 큰 문서 284줄·할 일 110·폴더 줄 72.
- 11/11 16:0x 기타 typelag 2차 QA_GO(PACKAGE e60df77d): 284줄 모양 합성, 1→2차 키당 중앙값 조합 398→148ms·할 일 174ms(4배), 저장 원문·복구함·한글 17/17 같음. 남은 것: 줄 수 바뀌는 Enter 0.5~0.9초(3차), 실기기.
- 11/11 16:18 가벼운 반영 36회차 DEPLOYED: typelag 2차 6fda5f27 / h8jrAIv8SOZjvbibyH6QA. Inspect 통과, CPU 평균 60% 미만 확인, 10경로 기대값, DB 0, 복귀 typelag 1차.
- 11/11 16:20 개발 int9 fd9bd89b / ANC3B9CARfdH801ZHEJ_4(typelag 2차 + int8b F7·F8 + carry-order + authprobe·F11 + W-VER·W-VER-04, savec4 제외): 284줄에서 키당 66~129ms 유지(부하 속). 기타 QA로. 개발은 typelag 3차(체크 단추 숨김 묶음·모델 검사 좁히기·Enter).
- 11/11 15:55 Codex 6.1 Sol xhigh 전환(사용자). 첫 일: typelag 2차 독립 검토, F12 2차 데이터 설계 초안.
- 11/11 18:40 기타 int9 QA FIX → 개발 r2 25ee139d / 9Cq4Ncw5D4DZDZfr0zI6c(F8 띠 Flow 할 일, F7 머리 없는 글 칩, 띠 반복 되돌리기, W-VER-04, Codex typelag 2차 P2 2건).
- 11/11 17:58 Codex typelag 3차 2f67b68e 검토: P1 1건(recent-writing 한 줄 빠른 경로가 줄 종류 변경 시 ID 교체를 가정 못 해 복구 원문 줄 순서가 저장 원문과 다름, 글자 손실 0, 합성 178개 중 32개 차이). 개발 3차 묶음 첫 항목. 저장 C r5 명령 카드·한 장 카드 받음(HOLD_OPERATING_BEFORE_NOT_OBSERVED, 당일 읽기 필요).
- 11/11 20:4x 기타 int9 r2 QA_GO(PACKAGE c549ead4): 고친 4건 PASS, 회귀 0(저장 원문·복구함·한글 17/17·row-patch 켬/끔 같음). 새 P3: 띠 흐린 반복 칸 다시 누르기로는 못 되돌림(알림 되돌리기는 됨).
- 11/11 20:10~20:5x 조용한 창 측정(284줄 전체 보기, ② → r2 키당 중앙값): 4배 Enter 1,396→1,319ms·조합 207→207·할 일 251→339, 6배 Enter 1,993→2,370(+19%)·조합 364→408·할 일 501→619(+24%). 최근만 보기는 비슷. int9 'Enter 2.3초'는 부하 탓.
- 11/11 21:0x 총괄 판단: int9 r2 반영 보류. 사용자 불편 1순위가 탭S6 입력 지연인데 6배 전체 보기에서 20% 느려짐. 개발 3차에 P1 + Codex P2 + 띠 P3 + '6배 전체 보기에서 ②보다 느리지 않음'을 묶어 다음 후보로 함께 반영. int9r2-qa product 보존.
- 11/11 21:55 개발 typelag 4차 ab2d8036 / HMo2FPIDgeCEThLLpCrQs(int9 r2 위: 3차 + Codex P2 2건 + 파싱 캐시 + Codex P1 수정 + 띠 칸 되돌리기 + 질의 안 bindings 색인). Codex 소스 검토 PASS(원 178 입력 차이 0, 색인 18/18).
- 11/11 23:36 기타 typelag 4차 QA_GO(PACKAGE b42d2421): 회귀 r2와 같음, 띠 칸 PASS, P1 브라우저 재현 3경우 복구 원문 = 저장 원문, 캐시 켬/끔 같음. 조용한 창(22:40~23:00) 같은 창 ② 대비 6배 전체 보기 조합 -13%, 할 일 -24%, Enter -8%(1,100→1,008ms). P3(②에도 있음): 최근 보기 접힌 묶음 아래 할 일을 글로 바꾸면 묶음 위로 저장, 글 손실 0.
- 11/11 23:51 가벼운 반영 37회차 DEPLOYED: typelag 4차 ab2d8036 / HMo2FPIDgeCEThLLpCrQs. Inspect 통과, CPU 평균 23%, 10경로 기대값, DB 0, 되돌리기 typelag 2차 6fda5f27. 23:40 사용자에게 배포 예고.
- 11/11 23:41 개발 F12 1차 32232d0b / 7OmU1eW9vegFshnsbf47r(typelag 4차 위, 저장 모양·DB·문법 0): 오늘 탭 진행 줄(공개 사본 + 개인 실행), 18시 마감([내일]·[건너뛰기]·끝낸 일 접기), 겹칠 때만 묻기. 기타 QA 대기.
- 11/11 22:45 Codex queue는 사용자가 앱에서 대화창을 열어야 처리됨. 사용자 승인(22:48)으로 codex exec resume 백그라운드 경로 추가(전체 권한, memory codex-collaboration-channel).
- 11/12 02:29~06:11 운영 Alpha 중단 약 3시간 40분: Windows 업데이트(2026-11 보안 업데이트 KB5132061, Intel 드라이버)가 02:29에 재시작을 걸었고 02:33~02:41에 세 번 재부팅했다. 그 뒤 로그온이 없어 자동 시작 작업(FlowMe Alpha AutoStart, 로그온 트리거)이 돌지 않았고, 06:10 사용자 입력으로 로그온한 뒤 06:11에 supervisor·app·tunnel이 다시 떴다. 데이터 손실 0, 운영 빌드 HMo2FPIDgeCEThLLpCrQs 그대로. 개발·기타 진행 작업은 커밋된 상태라 손실 0이고, Codex 읽기 전용 검토 1건은 재실행했다. 막을 방법(사용 시간 설정, 부팅 시 시작)은 사용자 결정.
- 11/12 07:50~07:56 운영 응답 없음: 같은 PC에서 기타 QA 브라우저 4줄기와 개발 빌드가 겹쳐 CPU 100%, 메모리 1.3GB가 됐다. 두 세션을 멈추게 하자 07:56에 회복했다. 이후 규칙은 브라우저 한 번에 하나, 시작 전 메모리 3GB 확인이다. 데이터 손실 0.
- 11/12 08:2x 사용자 요청으로 전체 구조 재설계를 시작했다. 새 기능은 동결한다. 근거는 운영 숫자다: 할 일 줄의 55%가 같은 제목을 다시 쓴 것이고, 원문 [n%]는 0개, 진행 기록은 154개, '- 날짜:'는 121개로 날짜 머리 96개보다 많다. 기획 안 A와 Codex 안 B를 따로 받았다.
- 11/12 09:4x~11:2x 사용자 결정:
  - 날짜 제목은 그날 한 일이다.
  - 마감은 '- 마감:'으로 따로 적는다.
  - '- 날짜:' 줄은 없앤다.
  - 며칠 걸리는 일은 복사해서 이어 쓰고, 어제 줄에 '- 이어감:'을 적는다.
  - 진행률은 원문 [n%]에 둔다.
  - Flow 실행은 새 글로 한다.
  - 목업 네 가지는 권장대로 한다.
  개발 기술 계획에 따르면 DB 변경은 0이고, 순서는 1 진행률 → 2 마감 → 3 날짜 줄 전환 → 5 Flow → 4 이어 쓰기다. PRD 21절에 반영했다.
- 11/12 11:10 기타 typelag 5차 71de6647 QA_GO(PACKAGE c5f7be14). 조용한 창 6배 전체 보기 결과: Enter 1,018→634ms(-38%), 조합 +7%, 확정 +9%(총괄 수용). PACKAGE runtimePins의 powershell.exe는 Windows 업데이트(KB5132061·KB5132688, 서명 Valid)로 해시가 바뀌어 다시 고정했다.
- 11/12 11:23 가벼운 반영 38회차 DEPLOYED: typelag 5차 71de6647 / GeyZXbm__rQ-3j4ecd6k6. Inspect 통과, CPU 평균 53%, 10경로 기대값, DB 0, 되돌리기 typelag 4차 ab2d8036.
- F12 1차 45d1faec: Codex 재검토 결과 P1 하나가 남았다. 사본이 섞인 목록에서 되돌리면 날짜 줄이 사라지는데, 운영에도 같은 문제가 있어 known으로 둔다. 다음 기타 QA 대상이다. F12 2차 1f12308b와 W-CARRY-10 2d3ff2ad는 그 뒤다.
- 11/12 11:40~13:45 재설계 진행:
  - Fable 독립 검토. 뼈대는 유지하고 구멍 셋을 메웠다(사용자 '권장대로').
  - 사용자 계정 숫자 정정: 하루 할 일 평균 약 4개, 지난 열린 일 99개. 이 가운데 41개는 이미 다시 쓴 것이고, 2주 넘은 것이 49개다. 같은 글 2개가 있다. 총괄이 구획을 처음에 잘못 묶어 113/74로 보고했다가 정정했다.
  - UX 전체 평가 32개. 지금 고칠 P1은 복구함 [보관 입력 버리기]에 확인과 되돌리기가 없는 것과 상태 문구 두 가지이고, 개발에 넘겼다.
  - 오늘 탭 실데이터 목업 6장면을 사용자에게 보냈다. 지난 할 일 불러오기(W-TXT-12~16)를 새로 기획했다.
  - 개발 재설계 1~3단계 가지 agent/alpha-progtext-20261112(9ca4ace6, 633d1140)를 origin에 푸시했다.
  - 클라우드 개발 세션이 F12와 재설계 1·2단계 통합을 맡았다.
- 11/12 13:40 기타 F12 1차 45d1faec QA_GO(PACKAGE 5db6e00c). known 둘은 운영과 같다(사본이 섞인 목록 되돌리기의 날짜 줄, W-CARRY-10 0% 기록).
- 11/12 14:17 가벼운 반영 39회차 DEPLOYED: F12 1차 45d1faec / eLidGO-35oIg__NlXdonQ. Inspect 통과, CPU 평균 31%, 10경로 기대값, DB 0. 되돌리기 typelag 5차 71de6647.
- 11/12 14:2x~17:4x 재설계 진행:
  - Codex가 1~3단계를 검토해 P1 3건과 P2 3건을 찾았고, 개발이 고쳤다.
  - 재검토에서 P1 3건이 더 나왔다. 복원 범위를 '전환 직후 상태일 때만 정확 복원'으로 좁혔다(d57a398c, d409e0b7).
  - 오늘 탭 실데이터 목업을 Fable이 검토했다. 이어 쓰기 범위는 '마지막으로 할 일을 쓴 날'로, 진행률이 있는 줄은 자기 이어감을 갖는다. 처음 정리는 같은 글 합치기를 먼저 한다.
  - 사용자 요청으로 [휴지통] 정리를 더했다(W-CARRY-19 제안).
  - 클라우드 개발 세션이 F12와 재설계 1·2단계 통합을 마쳤다(6d1e7157). 다음은 기다림 줄과 저녁 [내일] 제한이다.
- 11/12 17:20 기타 복구함 수정 8d1c88e6 QA_GO(PACKAGE 61317f0a). 다음 묶음으로 넘긴 것 둘: 폰에서 알림이 시트 [닫기]를 덮는 것, 버린 거절 입력이 새로 고침 뒤 다시 보이는 것(운영과 같다).
- 11/12 17:51 가벼운 반영 40회차 DEPLOYED: 8d1c88e6 / gc1RlUnD0sbMl5CpRxI-M. Inspect 통과, CPU 평균 14%, 10경로 기대값, DB 0. 되돌리기 대상은 F12 1차 45d1faec. 다음 후보는 2d3ff2ad(F12 2차 + W-CARRY-10)와 8d1c88e6을 합친 커밋이다.
- 11/12 18:1x 사용자가 오늘 탭 목업(휴지통 ⑦ 포함)을 확정했다. 실데이터 사본 20개 파일은 지웠고 목업 html만 남겼다. 착수 순서: ① 처음 정리(같은 글 합치기 W-CARRY-20 → 이어 쓴 일 닫기 → 2주 넘은 일 미정·휴지통) ② 마지막으로 쓴 날 이어 쓰기 ③ 휴지통 ④ 지난 할 일 불러오기.
- 11/12 18:2x~19:4x 재설계 1~4단계 Codex 3차 검토에서 P1 1건과 P2 4건이 나왔다. 개발이 797cf818·91342482로 고쳤고, 좁은 재확인은 PASS였다. 처음 정리 모델(ef06f592·411c3b96) 검토에서는 P1 2건과 P2 4건이 나와 수정 중이다. 클라우드가 b918b5c5 위에 progtext 전체와 trashfix2를 합친 통합 가지 agent/alpha-integ-redesign4-cloud-20261112를 만들고 있다.
- 11/12 19:15 기타 b918b5c5(F12 2차 + W-CARRY-10 + 복구함) QA_GO(PACKAGE aa349312).
- 11/12 20:06 가벼운 반영 41회차 DEPLOYED: b918b5c5 / PhVfdfBFHe5j51I5GKNTn. Inspect 통과, CPU 평균 16%, 10경로 기대값, DB 0. 되돌리기 대상 8d1c88e6.
- 11/13 03~12시 Claude 주간 한도 95%로 세션들을 멈추고 Codex(앱 대기열)에 맡겼다. 05b8ba37 성능 HOLD를 받아, Codex가 줄 문법 캐시 d1545951과 오늘 탭 커밋을 통합한 cf0dfcf7 / 1FbFnIlcJy4A를 만들었다. perfkit PASS(6배 전체: 조합 -4%, 확정 -11%, 할 일 -29%, Enter 0%), Codex QA_GO(PACKAGE 345a3f9f, P2 2: 아침 이어 쓰기 뒤 완료 카드 유지, 하위 자체 마감이 따라오지 않을 수 있음).
- 11/13 12:30 가벼운 반영 42회차 DEPLOYED: 재설계 첫 묶음 cf0dfcf7 / 1FbFnIlcJy4A-WKPLVB54(진행률 원문, 마감, 계정 전체 '- 날짜:' 전환과 '전환 전 원문' 보관, 이어 쓰기, 기다림 줄, 오늘 탭 처음 정리·휴지통·아침 이어 쓰기, 복구함 다음 묶음). CPU 14%, 10경로 기대값, DB 0, 되돌리기 대상 b918b5c5(f12bt-qa/product). appRoot는 integ5-qa-20261113/product다.
- 11/13 16:05 Codex 다음 후보 e2cc8b5a / BUILD Wio2VjLVxFU-tfn86CVWL(agent/alpha-next-codex-20261113, cf0dfcf7 위): QA P2 두 건 수정과 지난 할 일 불러오기(W-TXT-12~18). 다른 폴더로 이어 쓸 때는 '- 이어감: 날짜 · n% · /받는 폴더'로 적는다(총괄 승인). 단위 1,970 PASS, 화면 22/22 PASS. 한글 17개, p95 게이트, perfkit은 메모리 부족으로 사용자 결정에 따라 미뤘다. 배포 전에 이것들과 QA, PACKAGE가 남아 있다.
- 11/13 17:19 Codex 다음 후보 0bc2673e / BUILD EKBAYd2-_-YvO55RITB4L. e2cc8b5a 위에 W-TXT-10(새 글에 오늘 날짜 제목), W-TXT-11(마감 다가오는 일 묶음), 결정이 필요 없는 UX 작은 수정을 더했다. 단위 시험 1,976 PASS, 화면 1280·390 8/8 PASS. 배포 전 남은 것: 한글 17개, 성능 게이트, perfkit, QA, PACKAGE. 사용자 결정 W-TXT-10·11은 11/13에 '권장대로'로 정해졌다.
- 11/14 15:00 가벼운 반영 43회차 DEPLOYED: 82b7e11b / hPHJaG64DBmmODQDDT0Mj. 바탕은 Codex 부분 후보 fb1ab6db(QA P2 두 건)이고, 여기에 Enter 성능 수정을 더했다. 원인은 freshNoticeHolds가 안내가 없을 때도 강제 레이아웃을 일으킨 것이었다. Codex QA_GO, PACKAGE 6f612561. A/A 흔들림이 컸지만 +5% 기준은 그대로 지켰다. appRoot는 D:/flowme-work/codex/next-qa5-20261114-01a168e3/points/final-clean/product로, Codex 폴더 안이니 지우지 말 것. 되돌리기는 cf0dfcf7(integ5-qa/product)이다. CPU 8%, 10경로 기대값, DB 0. 지난 할 일 불러오기와 W-TXT-10·11, UX 작은 수정은 다음 후보로 넘겼다.
- 11/14 20:10 가벼운 반영 44회차 DEPLOYED: e5515bf1 / -JUAgEoUWz2Mvkswn1ieh(82b7e11b 위). 들어간 것: W-TXT-11 마감 다가오는 일 묶음, W-TXT-10 새 글 날짜 제목, UX 작은 수정, 다른 폴더 이어감 표기. 지난 할 일 불러오기는 기본 끔(켜면 입력 경로 비용, 원인 미확정). Codex QA_GO, PACKAGE d5bdbd0d, perfkit 2쌍 PASS(확정 -12%). appRoot는 D:/flowme-work/codex/next7-codex-20261114-01a168e3/points/clean-final/product(Codex 폴더, 지우지 말 것). 되돌리기는 82b7e11b(next-qa5…/points/final-clean). CPU 7%, 10경로 기대값, DB 0.
- 11/14 23:15 가벼운 반영 45회차 DEPLOYED: 146c47ef / _l9z17IIU36iagi_JR-rI. 지난 할 일 불러오기를 기본 켬으로 바꿨다. 원인은 저장 ACK 갱신이 입력 창과 겹친 것이었다. 고친 것: ref 연결, dirty 동안 타이머 0, 대상 줄만 색인. Codex QA_GO, PACKAGE dbf1af59, 6배 전체 −4%~+2%. appRoot는 D:/flowme-work/codex/next8-codex-20261114-01a168e3/points/clean-on3/product(Codex 폴더, 지우지 말 것). 되돌리기 대상은 e5515bf1(next7…/points/clean-final/product). CPU 7%, 10경로 기대값, DB 0.
- 11/14 22:57 Codex 리팩토링 점검: 범위를 좁힌 리팩토링은 필요하다. 1순위는 숨은 화면의 계산·갱신 경계, 2순위는 ProgramTextEditor 입력 인계, 3순위는 AlphaWorkspace ACK 판정 분리다. 먼저 저장·복구·Undo·전환 연결 시험을 보강해야 한다. 이 작업은 Codex refactor1 묶음으로 진행 중이다.

- 운영 DB(11/23 10:4x): 아침 요약 푸시 마이그레이션 `20261123090000_flowme_tu_morning_push_v1` 적용(사용자 승인 11/23). 표 `flowme_private.tu_push_v1`, 함수 14개, pg_cron 1.6.4·pg_net 0.20.4 설치, cron `flowme-morning-push` `0 23 * * *`, 계정 삭제 가드에 tu_push_v1 추가(나머지 본문 md5 동일). 적용 전 스키마 백업 `D:\flowme-claude-scratch\dumps\schema-before-morning-push-20261123.sql`, 롤백 SQL은 dev-a-morning-push 브랜치 `supabase/rollback/`. Vault `flowme_morning_push_url` 등록. Edge Function `morning-push` v1 배포(verify_jwt 끔, 자체 토큰 인증). 비밀 값(VAPID 2개, subject, cron 토큰)은 사용자 입력 대기 — 그 전에는 함수가 500을 돌려준다. 앱은 ebda2376 QA 중.
- 운영(11/23 11:1x): **`ebda2376` / `e4xqQLrEj_0TF3umFy7Ud`** = 아침 요약 웹 푸시 1단계(미리 보기 계정만: 알림 시트 '아침 요약 받기'·'지금 시험 보내기', /alpha?from=morning 강조, 옛 화면 로그아웃 시 구독 해제). 운영 폴더 `D:\flowme-work\codex\codex-qa-morning-push-20261123\release\tu-launch-root`, 복귀 `codex-qa-b758e418-20261123\release`(둘 다 정리 금지). Codex QA r4 READY, 총괄이 패키지 명령으로 배포(115초, DEPLOYED). /alpha 200·/alpha/old 200·/f 404. 공개 키 환경 값이 없어 스위치는 '서버 준비 전' 상태 — 사용자 비밀 값 입력 뒤 공개 키를 넣은 패키지로 다시 배포. pins는 경로 압축으로 2,957,236B(한도 4,194,304B). 플래그 없는 /alpha 초기 JS +190B(P3 수용). 내장 브라우저 로그인이 풀려 시험 계정 화면 확인은 못 함(로그인 화면·콘솔 오류 0만 확인).
- 운영 DB(11/23 13:xx): 사용자 승인으로 비밀 값을 사람 손 없이 넣었다. 마이그레이션 `20261123120000_flowme_tu_push_config_v1`(Vault 읽기 함수, service_role 전용) 적용, `scripts/alpha/push-secrets-to-vault.mjs`가 VAPID 2개·subject·cron 토큰을 만들어 Vault에 바로 넣음(값은 아무도 보지 않음, 공개 키만 출력). Edge Function `morning-push` v2(c216846e) 배포. 적용 뒤 RPC 403 → 원인은 service_role에 flowme_private USAGE 없음(1단계 claim/drop도 08:00에 실패할 상태였음). 사용자 승인으로 `grant usage on schema flowme_private to service_role` 적용(스키마 표 30개 권한은 0 그대로). 확인: 무인증 호출 401, 크론 명령 수동 1회 200 {"ok":true,"sent":0}(구독 0건). 남은 것: 공개 키를 넣은 앱 재포장(Codex)·배포, 폰 실기.
- 운영(11/23 13:5x): **`c216846e` 앱(ebda2376 앱 + 공개 키 환경 값) / `WhBlLGFSa98d_I3w2wUDe`**. 폴더 `D:\flowme-work\codex\codex-package-push-key-20261123\release`, 복귀 `codex-qa-morning-push-20261123\release`(ebda2376, 둘 다 정리 금지). Codex 실런처 3104·Inspect 1회 통과: 알림 스위치가 '서버 준비 전' 대신 브라우저 권한 요청으로 넘어감, 플래그 없는 9화면 동일, G-02 0B. 총괄이 10분 예고 뒤 배포(124초, DEPLOYED, CPU 19%). /alpha 200·/alpha/old 200·/f 404, 시험 계정 로딩·콘솔 오류 0. 남은 것: 폰에서 홈 화면 추가 → 알림 켜기 → 시험 보내기, 첫 08:00 발송 확인.
- 운영 DB(11/23 21:xx): 사용자 승인으로 `20261123200000_flowme_tu_start_v1` 적용(새로 가입한 계정이 예전 화면을 거치지 않고 새 구조에서 시작; 본인·로그인 세션만, anon 불가, 예전 데이터가 있으면 has-legacy로 아무것도 안 함). 운영 dry-run 통과 뒤 적용, TU 계정 수 2 그대로. 롤백 SQL은 claude/dev-a-legacy-close-20261123 브랜치 supabase/rollback/. 앱 연결은 다음 배포에서. 같은 날 예전 화면 닫기(A안, env FLOWME_ALPHA_OLD_SCREEN=closed, 데이터 유지)와 공개 Flow 읽기·가져오기 마이그레이션(Codex 보안 r1 FIX → 수정 db3ee1a3, r2 점검 중)이 준비됨.
- 운영 DB(11/23 21:2x): 사용자 승인(공개 Flow, 가져오기 서버 3건)으로 `20261123190000_flowme_tu_public_import_v1` 적용(SHA256 c7ecc84c…). Codex 보안 r1 FIX(P2 4) → db3ee1a3, r2 FIX 2건 → c4ae1ff9(마이그레이션 본문 변경 없음). 운영 dry-run DRYRUN_OK(Flow 3, 지금 읽을 수 있는 것 0). anon 실행은 flowme_tu_flow_public_v1·flowme_tu_flow_importers_v1 두 개뿐, 가져간 수 3 미만은 NULL. 공개된 Flow가 0개라 지금 보이는 것 없음. 앱 env(FLOWME_ALPHA_TU_PUBLIC + APPROVAL)는 아직 끔. 비상 닫기: claude/dev-a-public-import-20261123의 supabase/approval/step6-close-public-read.sql, 롤백은 supabase/rollback/.

## 11/24 오전 갱신 (총괄)
- 운영(11/24 09:4x): **`511d7678` / `yMMSXUbz3yZRtINCkFQob`** = 48d75165 + 계획 만들기 v7.5(미리 보기 계정만, FoldersView PlanEntry) + 지난 할 일 시트·넣기 되돌리기·반복 옮기기(movedSeries) + 오늘 D4 기간 반복 표시 고침. 폴더 `D:\flowme-work\codex\codex-qa-int-20261124d\release`, 복귀 `codex-qa-int-20261123b-r2\release`(48d75165), 그 전 세대 `codex-package-push-key-20261123`. 셋 다 정리 금지. DB 변경 없음.
- 고친 운영 버그: 11/23 D4 배포부터 미리 보기 계정 오늘 화면에서 '매주 안에' 반복은 월요일에만, '매달 안에'는 1일에만 보였다(today-d4 repeatOnDList가 회차 날짜==오늘만 남김). 이제 그 주·그 달 내내.
- QA 경과: Codex 24a HOLD(주간 반복 미리 보기≠저장, 지난 일정) → 24b HOLD(지난 반복 0회, 간격 반복 완료 누락) → 24c HOLD(위 D4 버그) → 24d PASS. 패키지 Inspect 중 CPU 78.9% 한 표본은 총괄이 허용.
- 남은 것: 주 중간에 새로 만든 '매주 안에'의 첫 주 누락(개발-B), 계획 만들기 v7.8(개발-C)·줄 쓰기 v2.1(개발-B)·공개 Flow v4.2 + 계획 글 공개 마이그레이션(개발-A, 사용자 승인 11/24) 개발 중.
- 아침 알림: 11/24 08:00 크론 정상 실행, 구독 0대라 발송 0건.
- 운영 DB(11/24 09:58): 사용자 승인으로 `20261124100000_flowme_tu_flow_plan_text_v1` 적용. 공개 사영 함수 tu_flow_project_v1만 바뀜(버전 ext에 planText·page가 있을 때만 두 키 추가, 표·권한·행 변화 없음). 드라이런 DRYRUN_OK flows=3, 적용 뒤 권한 같음, 새 키 가진 행 0. 롤백 SQL·이전 md5는 D:\flowme-claude-scratch\db-backups\20261124-flow-plan-text.

## now.md에서 옮긴 배포 기록

- **12/10 00:34 운영 = next17 d2907129 on Vercel** (BUILD KV3nFpRZmRfgSkTX93Wik; Codex FIX 2는 설계 의도(하는 중 끝내기 없음, 목표 반복 기록하기 없음)로 판정, 백업·회귀·G-02 +618B PASS, health 200·/alpha 200·/alpha/login 200·/alpha/old 307·/my 200, 로그인 화면 저장됨·콘솔 오류 0). 롤백 = next16b dpl_FBTeR4….
