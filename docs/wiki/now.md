# 지금 FlowMe

## 한눈에 (12/10 오전)

- 운영: **Vercel `flowme-alpha`(hnd1) = next18b `ca7c012c`** (= next18 34578bc5 + 반복 체크는 손가락이 원 칸 안에 닿을 때만 끝냄, Codex 터치 PASS 12/12). 아래는 next18 내용: `34578bc5` (`claude/repeat-edge-20261210`; next17 d2907129 + 12/9 1단계 고침 12개 972733f1 + P3 묶음 0c3ddde4 + 청크 실패 시 탭당 한 번 다시 열기 a6efbd3e·34578bc5 + 반복 체크 누름 시작 판정 abcc3fea). BUILD `IGQpjejaBPbfgu6YRMPDi`, 12/10 낮 KST, 배포 `dpl_4QctaJqxAoP4iX84JdhCoYRAwJjn`. 되돌리기 = `vercel rollback https://flowme-alpha-o35sm8asx-flowme.vercel.app --yes` → next18(AU_9un…), 그다음 next17 `flowme-alpha-1mn4fhkxu`.
- 되돌리기: Cloudflare alpha 레코드를 터널 `6750ffa3-….cfargotunnel.com`(Proxied)로 되돌린다. 그러면 PC 3105의 next14d `8a5e4432`로 간다. PC·감독기·터널은 12/16까지 켜 둔다. 끄고 지우는 건 사용자에게 물은 뒤에 한다. 기록: scratch `vercel-switch-20261209/SWITCH-LOG.md`.
- 운영 DB: next15b SQL 10단계 적용. 지문 11개 일치, 백업 `flowme_backup_20261209.fn_defs`. 기록: scratch `db-backups/20261209-next15b-sql/APPLIED.md`.
- 아직 확인 안 함: 큰 계정 백업 내려받기·복원(Vercel 본문 한도 4.5MB), 공식 Flow 목록(카탈로그 팩).
- 다음 판 후보: 없음(12/10 낮 next18b 배포 뒤). 배포는 Vercel(git archive 사본 + `vercel deploy --prod`).
- 다음 판: 기준 날 합치기 `claude/basedate-merge-20261210`(`a72a5b63` 코드 끝, Codex FIX 정리 완료, 운영 DB 미적용 = 사용자 고르기 Q4 대기). 일정 줄 DB 적용 + 기준 날 옮기기는 절차서 scratch `runbooks/event-line-db-apply.md` 9절, 운영 이정표 0개. P3(12/10 next18에서 정리): 날짜 테스트 시계 고정, 해 넘김 오류 = 청크 로드 실패(ChunkLoadError)로 재현 → 탭당 한 번 다시 열기, 알림이 시트 위로 비킴. 반복 제목 가장자리 터치는 next18b ca7c012c로 고침(운영). 남은 것: 하위 시각은 시간표에서만 바꿈. 순서: next19(= ca7c012c + basedate a72a5b63) 배포 → 일정 줄·기준 날 DB 적용(절차서 67-75줄) → 스위치.
- 기획: 바깥 연결 5개는 12/9 밤 "모두 추천대로" 확정, 1단계 일부(미리 보기 카드·.ics 계획 링크)는 `claude/ext-s1-og-ics-20261210`에 개발됨(고르기 Q2 뒤 합침). 끝이 있는 폴더 v1·부탁 링크 v1.1 시안은 사용자 고르기(Q1·Q5) 대기. 고르기 페이지 artifact Hs2W5rKF….
## 운영 기록 (최신 3줄)

- **12/10 낮 운영 = next18b ca7c012c on Vercel** (BUILD IGQpjejaBPbfgu6YRMPDi; abcc3fea FIX 1(pointerdown이 이미 [끝냄]) → ca7c012c 원 칸 안 판정, Codex 360·390 각 6회 의도치 않은 완료 0·체크 원 8건·Tab/Space/Enter/마우스 PASS, tsc 0·TU 0 실패; health 200·/alpha 200). 롤백 = next18 dpl_FqNoAG6X….
- **12/10 오전 운영 = next18 34578bc5 on Vercel** (BUILD AU_9unQlvtl3QvSgKQ67E; Codex 9f7f8dd5 FIX 4 중 2건 설계대로·1건 기존(하위 시각)·1건 기존(반복 가장자리, 별도 고침 중), tsc 0·TU 0 실패·G-02 +201B; 청크 다시 열기 a6efbd3e 브라우저·쓰던 글 PASS, FIX 2(120초 타임아웃 반복)는 34578bc5에서 탭당 한 번으로 고치고 총괄 코드 검토; health 200·/alpha 200·라이브 HTML에 다시 열기 스크립트 확인). 롤백 = next17 dpl_GcjEtfBM….
- **12/10 00:34 운영 = next17 d2907129 on Vercel** (BUILD KV3nFpRZmRfgSkTX93Wik; Codex FIX 2는 설계 의도(하는 중 끝내기 없음, 목표 반복 기록하기 없음)로 판정, 백업·회귀·G-02 +618B PASS, health 200·/alpha 200·/alpha/login 200·/alpha/old 307·/my 200, 로그인 화면 저장됨·콘솔 오류 0). 롤백 = next16b dpl_FBTeR4….

이전 기록: [now-archive-2026-12.md](now-archive-2026-12.md)
