# 지금 FlowMe

## 한눈에 (12/11 새벽)

- 운영: **Vercel `flowme-alpha`(hnd1) = next20 `24375f14`** (`claude/next20-20261211` = next19 3728938a + 끝이 있는 폴더 1748e677 + 바깥 연결 1단계 + 부탁 링크 fc8b06ce + 공유 목록 켜기 3873ecb4 + 메뉴 1차 2c60369f + next20 고침 c1998057). 스위치: BASE_FOLLOW·ASK_DONE_WRITE·SHARE_TARGET_ON·BASEDATE_WRITE·EVENT_ROW_WRITE 모두 false. BUILD `YqpOuypGKV2GgHJIBmc46`, 12/11 03:5x KST, 배포 `dpl_C1v7C6wmAvFyU6amU7RGqrDN2K2R`(flowme-alpha-812qn901r). 되돌리기 = `vercel rollback https://flowme-alpha-mpv1uvc52-flowme.vercel.app --yes` → next19 3728938a, 그다음 next18b `flowme-alpha-9t81bm9fj`.
- 되돌리기: Cloudflare alpha 레코드를 터널 `6750ffa3-….cfargotunnel.com`(Proxied)로 되돌린다. 그러면 PC 3105의 next14d `8a5e4432`로 간다. PC·감독기·터널은 12/16까지 켜 둔다. 끄고 지우는 건 사용자에게 물은 뒤에 한다. 기록: scratch `vercel-switch-20261209/SWITCH-LOG.md`.
- 운영 DB: 12/10 13시대 일정 줄(20261210100000)과 기준 날 옮기기(20261210110000) 적용, 지문 확인(op_v1 a61ae0bd, apply_v1 6d470516, kind_op 48e995f7, event_valid 782d6b91), 행 변화 0(이정표 0줄). 쓰기 스위치는 아직 꺼짐. 기록: scratch `db-backups/20261210-event-line-basedate/APPLIED.md`. 그 전: next15b SQL 10단계(12/9, `db-backups/20261209-next15b-sql/APPLIED.md`).
- 아직 확인 안 함: 큰 계정 백업 내려받기·복원(Vercel 본문 한도 4.5MB), 공식 Flow 목록(카탈로그 팩).
- 운영 DB 12/11 아침: 부탁 링크 DB 2건 적용(20261210120000 했어요 누른 수, 20261210130000 공개 읽기 ask until), 사용자 "적용ㄱ". 지문 모두 절차서와 같음(공개 투영 2ee2e834), 기존 공개 Flow 투영 변화 0, 누른 줄 0. 기록 scratch `runbooks/backup-ask-done-20261211-0350/APPLIED.md`. ASK_DONE_WRITE는 아직 false. 다음: [했어요] 스위치 켜기(실제 폰 확인 뒤), BASE_FOLLOW 다시 켜기는 폴더 6e0685c6 Codex 확인 뒤. 배포는 Vercel(git archive 사본 + `vercel deploy --prod`), 배포 전 scratch `planning/20261117-talk/facts/check-facts.ps1 -Candidate <커밋>` PASS.
- 기준 날 합치기 a72a5b63은 next19로 운영(읽기만). 운영 DB 변경은 12/10 사용자 "알아서 ㄱ"으로 총괄 판단. 일정 줄 DB 적용 + 기준 날 옮기기는 절차서 scratch `runbooks/event-line-db-apply.md` 9절, 운영 이정표 0개. P3(12/10 next18에서 정리): 날짜 테스트 시계 고정, 해 넘김 오류 = 청크 로드 실패(ChunkLoadError)로 재현 → 탭당 한 번 다시 열기, 알림이 시트 위로 비킴. 반복 제목 가장자리 터치는 next18b ca7c012c로 고침(운영). 남은 것: 하위 시각은 시간표에서만 바꿈. 일정 줄·기준 날 DB는 12/10 13시대 적용. 다음: 읽기 on 빌드 1주 운영 뒤 쓰기 스위치(절차서 7절·9-5).
- 기획: 끝이 있는 폴더·바깥 연결 1단계·부탁 링크·메뉴 1차는 next20으로 운영. 공유 입구(안드로이드 설치형)는 꺼진 채 들어감, 실제 폰 시험 전. 다음 메뉴: 하위 ⋯ 언제·반복 자세히 저장·지우는 입구 9개.
## 운영 기록 (최신 3줄)

- **12/11 03:5x 운영 = next20 24375f14 on Vercel** (BUILD YqpOuypGKV2GgHJIBmc46; Codex 3차 이후 좁은 확인 6회: 폴더 동시 수정 경합은 BASE_FOLLOW=false로 내보냄, 일반 공개 Flow가 부탁 화면으로 열리던 것 fc8b06ce로 고침, tsc 0·TU 2,895 통과 0 실패·G-02 +1,025B(한도 +1,024B, 측정 흔들림 안으로 판단); check-facts PASS; health 200·/alpha 200·/alpha/login 200·/my 200·/alpha/old 307·manifest share_target 없음·POST /alpha/share 404). 롤백 = next19 dpl_5vySGgFf….
- **12/10 낮 운영 = next19 3728938a on Vercel** (BUILD 7nnYTCzqifmwfYkvjKhBd; Codex PASS: 병합·DB 적용 전/후 모양·구판 왕복·next18b 회귀, tsc 0·TU 2,817 통과 0 실패·G-02 +140B; check-facts -Candidate PASS; health 200·/alpha 200). 롤백 = next18b dpl_4QctaJqx….
- **12/10 낮 운영 = next18b ca7c012c on Vercel** (BUILD IGQpjejaBPbfgu6YRMPDi; abcc3fea FIX 1(pointerdown이 이미 [끝냄]) → ca7c012c 원 칸 안 판정, Codex 360·390 각 6회 의도치 않은 완료 0·체크 원 8건·Tab/Space/Enter/마우스 PASS, tsc 0·TU 0 실패; health 200·/alpha 200). 롤백 = next18 dpl_FqNoAG6X….

이전 기록: [now-archive-2026-12.md](now-archive-2026-12.md)
