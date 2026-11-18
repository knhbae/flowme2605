-- NOT RUN. 1단계의 표 6개와 함수를 내리면 모든 등록 계정에서 새 쓰기 화면에 작성한 글이 영구 삭제됩니다.
-- 사용자가 직접 쓴 할 일과 메모, 폴더, 날짜별 기록도 함께 삭제됩니다.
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
drop function flowme_private.tu_operation_internal_v1(jsonb, jsonb);
drop function flowme_private.tu_resolve_internal_v1(jsonb, jsonb);
drop function flowme_private.tu_edit_internal_v1(jsonb, jsonb, flowme_private.tu_tasks_v1);
drop function flowme_private.tu_move_effect_internal_v1(jsonb, jsonb, flowme_private.tu_tasks_v1, jsonb, jsonb);
drop function flowme_private.tu_put_internal_v1(jsonb, jsonb);
drop function flowme_private.tu_conflict_internal_v1(text, text, text, jsonb, jsonb, jsonb);
drop function flowme_private.tu_write_internal_v1(text, jsonb, jsonb, bigint);
drop function flowme_private.tu_revive_internal_v1(text, bigint);
drop function flowme_private.tu_refs_internal_v1(text, text, text);
drop function flowme_private.tu_page_internal_v1(bigint, bigint, int, boolean);
drop function flowme_private.tu_value_internal_v1(text, jsonb);
drop function flowme_private.tu_date_internal_v1(jsonb);
drop function flowme_private.tu_millis_internal_v1(jsonb);
drop function flowme_private.tu_uint_internal_v1(jsonb);
drop function flowme_private.tu_text_internal_v1(jsonb, int, int);
drop function flowme_private.tu_keys_internal_v1(jsonb, text[], text[]);
drop table flowme_private.tu_conflicts_v1;
drop table flowme_private.tu_ops_v1;
drop table flowme_private.tu_day_records_v1;
drop table flowme_private.tu_tasks_v1;
drop table flowme_private.tu_folders_v1;
drop table flowme_private.tu_accounts_v1;
notify pgrst, 'reload schema';
commit;
