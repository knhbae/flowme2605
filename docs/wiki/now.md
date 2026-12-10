# 지금 FlowMe

## 한눈에 (12/10 낮)

- 운영: **Vercel `flowme-alpha`(hnd1) = next19 `3728938a`** (`claude/next19-20261210` = next18b ca7c012c + 기준 날 합치기 읽기 규칙 a72a5b63; 쓰기 스위치 BASEDATE_WRITE·EVENT_ROW_WRITE 둘 다 false). BUILD `7nnYTCzqifmwfYkvjKhBd`, 12/10 낮 KST, 배포 `dpl_5vySGgFfE8HUA4iwJcRKoAzZwFtP`. 되돌리기 = `vercel rollback https://flowme-alpha-9t81bm9fj-flowme.vercel.app --yes` → next18b(IGQpjeja…), 그다음 next18 `flowme-alpha-o35sm8asx`.
- 되돌리기: Cloudflare alpha 레코드를 터널 `6750ffa3-….cfargotunnel.com`(Proxied)로 되돌린다. 그러면 PC 3105의 next14d `8a5e4432`로 간다. PC·감독기·터널은 12/16까지 켜 둔다. 끄고 지우는 건 사용자에게 물은 뒤에 한다. 기록: scratch `vercel-switch-20261209/SWITCH-LOG.md`.
- 운영 DB: 12/10 13시대 일정 줄(20261210100000)과 기준 날 옮기기(20261210110000) 적용, 지문 확인(op_v1 a61ae0bd, apply_v1 6d470516, kind_op 48e995f7, event_valid 782d6b91), 행 변화 0(이정표 0줄). 쓰기 스위치는 아직 꺼짐. 기록: scratch `db-backups/20261210-event-line-basedate/APPLIED.md`. 그 전: next15b SQL 10단계(12/9, `db-backups/20261209-next15b-sql/APPLIED.md`).
- 아직 확인 안 함: 큰 계정 백업 내려받기·복원(Vercel 본문 한도 4.5MB), 공식 Flow 목록(카탈로그 팩).
- 다음 판 후보(12/10 저녁): next20 = next19 + folder-finite(b73be1a8) + ext-s1(1f32f056), 사용자 "통과하면 합쳐". Codex 2차 `briefs/codex-qa-round2-20261210.md` 진행 중(부탁 링크 45c5b72f·공유 바탕 cf49ef5e 함께). 부탁 링크 DB 초안 c77ba9d5(했어요 누른 수)·de4c1c0c(공개 읽기 ask until)는 QA 뒤 총괄 적용, ASK_DONE_WRITE=false. 공유 목록 켜기 `claude/share-on-20261210`(dev-link-blocks, SHARE_TARGET_ON=false). 배포는 Vercel(git archive 사본 + `vercel deploy --prod`), 배포 전 scratch `planning/20261117-talk/facts/check-facts.ps1 -Candidate <커밋>` PASS.
- 기준 날 합치기 a72a5b63은 next19로 운영(읽기만). 운영 DB 변경은 12/10 사용자 "알아서 ㄱ"으로 총괄 판단. 일정 줄 DB 적용 + 기준 날 옮기기는 절차서 scratch `runbooks/event-line-db-apply.md` 9절, 운영 이정표 0개. P3(12/10 next18에서 정리): 날짜 테스트 시계 고정, 해 넘김 오류 = 청크 로드 실패(ChunkLoadError)로 재현 → 탭당 한 번 다시 열기, 알림이 시트 위로 비킴. 반복 제목 가장자리 터치는 next18b ca7c012c로 고침(운영). 남은 것: 하위 시각은 시간표에서만 바꿈. 일정 줄·기준 날 DB는 12/10 13시대 적용. 다음: 읽기 on 빌드 1주 운영 뒤 쓰기 스위치(절차서 7절·9-5).
- 기획: 바깥 연결 5개는 12/9 밤 "모두 추천대로" 확정, 1단계 일부(미리 보기 카드·.ics 계획 링크)는 `claude/ext-s1-og-ics-20261210`에 개발됨(고르기 Q2 뒤 합침). 끝이 있는 폴더 v1·부탁 링크 v1.1 시안은 사용자 고르기(Q1·Q5) 대기. 고르기 페이지 artifact Hs2W5rKF….
## 운영 기록 (최신 3줄)

- **12/10 낮 운영 = next19 3728938a on Vercel** (BUILD 7nnYTCzqifmwfYkvjKhBd; Codex PASS: 병합·DB 적용 전/후 모양·구판 왕복·next18b 회귀, tsc 0·TU 2,817 통과 0 실패·G-02 +140B; check-facts -Candidate PASS; health 200·/alpha 200). 롤백 = next18b dpl_4QctaJqx….
- **12/10 낮 운영 = next18b ca7c012c on Vercel** (BUILD IGQpjejaBPbfgu6YRMPDi; abcc3fea FIX 1(pointerdown이 이미 [끝냄]) → ca7c012c 원 칸 안 판정, Codex 360·390 각 6회 의도치 않은 완료 0·체크 원 8건·Tab/Space/Enter/마우스 PASS, tsc 0·TU 0 실패; health 200·/alpha 200). 롤백 = next18 dpl_FqNoAG6X….
- **12/10 오전 운영 = next18 34578bc5 on Vercel** (BUILD AU_9unQlvtl3QvSgKQ67E; Codex 9f7f8dd5 FIX 4 중 2건 설계대로·1건 기존(하위 시각)·1건 기존(반복 가장자리, 별도 고침 중), tsc 0·TU 0 실패·G-02 +201B; 청크 다시 열기 a6efbd3e 브라우저·쓰던 글 PASS, FIX 2(120초 타임아웃 반복)는 34578bc5에서 탭당 한 번으로 고치고 총괄 코드 검토; health 200·/alpha 200·라이브 HTML에 다시 열기 스크립트 확인). 롤백 = next17 dpl_GcjEtfBM….

이전 기록: [now-archive-2026-12.md](now-archive-2026-12.md)
