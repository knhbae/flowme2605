-- Close the optional public reader before disabling the route or rolling back stage 6.
begin;
revoke execute on function public.flowme_tu_flow_public_v1(text,text) from anon;
alter function public.flowme_tu_flow_public_v1(text,text) security invoker;
-- 20261123190000 also opened the importer count to anon; close it too when it exists.
do $close$ begin
  if to_regprocedure('public.flowme_tu_flow_importers_v1(text)') is not null then
    revoke execute on function public.flowme_tu_flow_importers_v1(text) from anon;
  end if;
end $close$;
commit;
