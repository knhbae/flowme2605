-- Apply separately ONLY after public access approval and an audited anonymous projection test.
-- The fixed, argument-only wrapper has an empty search path. Anon receives no private schema or table access.
begin;
alter function public.flowme_tu_flow_public_v1(text,text) security definer;
grant execute on function public.flowme_tu_flow_public_v1(text,text) to anon;
commit;
