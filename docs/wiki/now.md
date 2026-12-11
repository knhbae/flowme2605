# 지금 FlowMe

## 한눈에 (12/11 저녁)

- 운영: **Vercel `flowme-alpha`(hnd1) = next23 `db675d5d`** (`claude/next23-20261211` = next22 61672de1 + 메뉴 3차 db675d5d: 안 되는 버튼 7개 뺌, Flow로 내기→보내기). 스위치: BASE_FOLLOW·ASK_DONE_WRITE true, SHARE_TARGET_ON·BASEDATE_WRITE·EVENT_ROW_WRITE false. BUILD `Pb4nAIRduy2Ar2YiAfKCs`, 12/11 15시대 KST, 배포 `dpl_CvcvD8mLPTM3uyfgaG5zzbiyv3cq`(flowme-alpha-4oejcvib4). 되돌리기 = `vercel rollback https://flowme-alpha-kx3ni3cxq-flowme.vercel.app --yes` → next22 61672de1, 그다음 next21 `flowme-alpha-5z8w5goni`.
- 되돌리기: Cloudflare alpha 레코드를 터널 `6750ffa3-….cfargotunnel.com`(Proxied)로 되돌린다. 그러면 PC 3105의 next14d `8a5e4432`로 간다. PC·감독기·터널은 12/16까지 켜 둔다. 끄고 지우는 건 사용자에게 물은 뒤에 한다. 기록: scratch `vercel-switch-20261209/SWITCH-LOG.md`.
- 운영 DB: 12/10 13시대 일정 줄(20261210100000)과 기준 날 옮기기(20261210110000) 적용, 지문 확인(op_v1 a61ae0bd, apply_v1 6d470516, kind_op 48e995f7, event_valid 782d6b91), 행 변화 0(이정표 0줄). 쓰기 스위치는 아직 꺼짐. 기록: scratch `db-backups/20261210-event-line-basedate/APPLIED.md`. 그 전: next15b SQL 10단계(12/9, `db-backups/20261209-next15b-sql/APPLIED.md`).
- 아직 확인 안 함: 큰 계정 백업 내려받기·복원(Vercel 본문 한도 4.5MB), 공식 Flow 목록(카탈로그 팩).
- 운영 DB 12/11 아침: 부탁 링크 DB 2건 적용(20261210120000 했어요 누른 수, 20261210130000 공개 읽기 ask until), 사용자 "적용ㄱ". 지문 모두 절차서와 같음(공개 투영 2ee2e834), 기존 공개 Flow 투영 변화 0, 누른 줄 0. 기록 scratch `runbooks/backup-ask-done-20261211-0350/APPLIED.md`. ASK_DONE_WRITE는 아직 false. 다음: [했어요] 스위치 켜기(실제 폰 확인 뒤), BASE_FOLLOW 다시 켜기는 폴더 6e0685c6 Codex 확인 뒤. 배포는 Vercel(git archive 사본 + `vercel deploy --prod`), 배포 전 scratch `planning/20261117-talk/facts/check-facts.ps1 -Candidate <커밋>` PASS.
- 기준 날 합치기 a72a5b63은 next19로 운영(읽기만). 운영 DB 변경은 12/10 사용자 "알아서 ㄱ"으로 총괄 판단. 일정 줄 DB 적용 + 기준 날 옮기기는 절차서 scratch `runbooks/event-line-db-apply.md` 9절, 운영 이정표 0개. P3(12/10 next18에서 정리): 날짜 테스트 시계 고정, 해 넘김 오류 = 청크 로드 실패(ChunkLoadError)로 재현 → 탭당 한 번 다시 열기, 알림이 시트 위로 비킴. 반복 제목 가장자리 터치는 next18b ca7c012c로 고침(운영). 남은 것: 하위 시각은 시간표에서만 바꿈. 일정 줄·기준 날 DB는 12/10 13시대 적용. 다음: 읽기 on 빌드 1주 운영 뒤 쓰기 스위치(절차서 7절·9-5).
- 기획: 끝이 있는 폴더·바깥 연결 1단계·부탁 링크·메뉴 1~3차 운영. 공유 입구(안드로이드 설치형)는 꺼진 채 들어감, 실제 폰 시험 전. **MVP v3.1(12/11 저녁, 사용자 답):** 만드는 사람이 "나를 따라 해"를 Flow로 내고 따라 한 사람이 막힌 곳·바꾼 점을 남겨 Flow가 자라는 고리가 먼저, 부탁은 같은 동작의 일반인판, 일정 관리는 그릇, 돈은 지금 안 정함. 완성 = 고리 한 바퀴(알림·아이폰 → 만든 사람 표시·1분 만들기 → 한 줄 기록·Flow 페이지·신고). 공개 범위 3개 사용자 확정(한마디·만든 사람 표시 MVP 안, 한 줄은 고르면 바로·건수 5명 넘을 때부터, 기록은 로그인+체크). 문서 scratch `planning/20261117-talk/MVP-v3-20261211.md`, 정책 POLICIES 3·4절. 진행 중: MVP 2·3단계 요구사항·시안, 메뉴 폴더 ⋯·돌아보기 시안, 일정 줄 요약 SQL 준비(12/17 스위치 전), 공식 Flow 사실 확인. 부탁 링크 기획은 사용자가 따로 논의.
- 오늘 밤(12/12 00:05~ KST): 알림 실제 발송 켜기(사용자 승인), 절차서 scratch `runbooks/alarm-send-on-20261212.md`. 다음 배포 후보 next24 = next23 + 끝낸 일 시트 줄 탭 → 자세히(`claude/done-tap-20261211` 8cdb71d7, Codex QA 판단 PASS), 12/12 낮 알림 확인 뒤.
## 운영 기록 (최신 3줄)

- **12/11 15시대 운영 = next23 db675d5d on Vercel** (BUILD Pb4nAIRduy2Ar2YiAfKCs; Codex 좁은 확인: 390·1280에서 뺀 버튼 7곳 사라짐·빈칸 없음·콘솔 0, 회귀(Flow 미리보기·폴더 공유 링크·알림 스위치·계정·할 일 저장 재열기) 통과, 테스트 47/47·build 2/2; 지적 2개는 판단으로 넘김(폴더 ⋯ '계획 공유하기'는 12/10 정한 이름, G-02 +7B 런타임 해시); 개발 tsc 0·TU 2,910 통과 0 실패; check-facts PASS; health 200·/alpha 200). 롤백 = next22 dpl_8TGVbVdZ….
- **12/11 12시대 운영 = next22 61672de1 on Vercel** (BUILD dPlLqAfa18RMFwy2FhvSa; Codex 4차 PASS: 반복 자세히 400·503 뒤 닫기·뒤로·새로고침·CPU 4배에서 마지막 값이 서버에 감, 응답 전 '저장됨' 없음, 빨간 띠, 부탁 [했어요] 중복·되돌리기, 시간표 밀기·가장자리 이동, 회귀, G-02 +54B; tsc 0·TU 2,906 통과 0 실패; check-facts PASS; health 200·/alpha 200). 롤백 = next21 dpl_… flowme-alpha-5z8w5goni.

이전 기록: [now-archive-2026-12.md](now-archive-2026-12.md)
