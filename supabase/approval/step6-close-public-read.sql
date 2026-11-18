-- Close the optional public reader before disabling the route or rolling back stage 6.
begin;
revoke execute on function public.flowme_tu_flow_public_v1(text,text) from anon;
alter function public.flowme_tu_flow_public_v1(text,text) security invoker;
commit;
