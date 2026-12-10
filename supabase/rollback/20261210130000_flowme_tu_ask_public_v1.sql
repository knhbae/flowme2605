-- Rollback of 20261210130000_flowme_tu_ask_public_v1 (부탁 링크 공개 읽기). Puts the body of
-- flowme_private.tu_flow_project_v1 back as it was before (md5 78b13227389f9fe434bac38c03062872, repo 20261204100000), text for text.
-- Afterwards ask links read without ask:{until} and are no longer cut off at their last day by the database (the app's
-- own check, ask.ts askLive, still shows '끈 부탁이에요' on the page and the card). No rows change.
-- HOLD (nothing changed) when the function was changed after the apply: its body, flags or grants (Codex 2차 FIX 7). Running it again after a rollback stops with
-- NOTHING_TO_ROLL_BACK (nothing changed).
begin;
set local search_path=pg_catalog;
set local lock_timeout='2s';
do $guard$
declare got text;
begin
 got:=(select md5(replace(p.prosrc,E'\r',''))||'|'||p.prosecdef::text||'|'||p.provolatile::text||'|'||coalesce(p.proconfig::text,'')||'|'||
   coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
     from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee
     where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)'));
 if split_part(got,'|',1)='78b13227389f9fe434bac38c03062872' then raise exception 'NOTHING_TO_ROLL_BACK tu_flow_project_v1 is already the base body %',got; end if;
 if got is distinct from '2ee2e834c3e309d76babd4eba0082412|false|s|{"search_path=\"\""}|' then
  raise exception 'HOLD tu_flow_project_v1 changed after apply (body|definer|volatility|settings|grants): expected 2ee2e834c3e309d76babd4eba0082412|false|s|{"search_path=\"\""}| got %',got;
 end if;
end;
$guard$;

create or replace function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}')
      -- 20261204100000 (D4'): a 박힌 날짜 step names its day, 'MM-DD' or 'YYYY-MM-DD', only with unit 'fixed'.
      ||case when j.s#>>'{when,unit}'='fixed' and jsonb_typeof(j.s#>'{when,date}')='string'
        and j.s#>>'{when,date}' ~ '^([0-9]{4}-)?[0-9]{2}-[0-9]{2}$' then jsonb_build_object('date',j.s#>>'{when,date}') else '{}'::jsonb end,
    'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only','months','from','calendar','leap'))) end
    )
    -- 20261124140000: a step's goal (target, unit), only when it has one. Recorded numbers are never part of a Flow.
    ||case when jsonb_typeof(j.s#>'{goal,target}')='number' and jsonb_typeof(j.s#>'{goal,unit}')='string' then jsonb_build_object('goal',jsonb_build_object('target',j.s#>'{goal,target}','unit',j.s#>>'{goal,unit}')) else '{}'::jsonb end
    -- 20261204100000 (D4'): which 이정표 the step counts from, which 묶음 it is in, and a 박힌 마감 day (period 'A ~ B' with a
    -- calendar B), each only when the step has it.
    ||case when jsonb_typeof(j.s->'anchorKey')='string' then jsonb_build_object('anchorKey',left(j.s->>'anchorKey',40)) else '{}'::jsonb end
    ||case when jsonb_typeof(j.s->'sectionKey')='string' then jsonb_build_object('sectionKey',left(j.s->>'sectionKey',40)) else '{}'::jsonb end
    ||case when jsonb_typeof(j.s->'dueDate')='string' and j.s->>'dueDate' ~ '^([0-9]{4}-)?[0-9]{2}-[0-9]{2}$'
      then jsonb_build_object('dueDate',j.s->>'dueDate') else '{}'::jsonb end
    order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
  -- 20261124100000: the plan text, only when the version has one.
  || case when jsonb_typeof(v.ext->'planText')='string' and char_length(v.ext->>'planText') between 1 and 20000
       then jsonb_build_object('planText',v.ext->>'planText') else '{}'::jsonb end
  -- 20261124100000: the page's words, only when the version has them; six named keys, each rebuilt here: a string (else ''),
  -- a date (else null), one of four picture names with its label (else null).
  || case when jsonb_typeof(v.ext->'page')='object' then jsonb_build_object('page',jsonb_build_object(
       'check',case when jsonb_typeof(v.ext#>'{page,check}')='string' then left(v.ext#>>'{page,check}',40) else '' end,
       'warn',case when jsonb_typeof(v.ext#>'{page,warn}')='string' then left(v.ext#>>'{page,warn}',1000) else '' end,
       'where',case when jsonb_typeof(v.ext#>'{page,where}')='string' then left(v.ext#>>'{page,where}',1000) else '' end,
       'left',case when jsonb_typeof(v.ext#>'{page,left}')='string' then left(v.ext#>>'{page,left}',1000) else '' end,
       'checkedOn',case when jsonb_typeof(v.ext#>'{page,checkedOn}')='string' and v.ext#>>'{page,checkedOn}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         then v.ext#>'{page,checkedOn}' else 'null'::jsonb end,
       'cover',case when jsonb_typeof(v.ext#>'{page,cover,kind}')='string' and v.ext#>>'{page,cover,kind}' in ('bag','walk','car','box')
         and jsonb_typeof(v.ext#>'{page,cover,label}')='string'
         then jsonb_build_object('kind',v.ext#>>'{page,cover,kind}','label',left(v.ext#>>'{page,cover,label}',60)) else 'null'::jsonb end))
     else '{}'::jsonb end
  -- 20261204100000 (D4'): the Flow's 이정표 (at most 3; a chained one names its parent key and gap) and 묶음 (at most 8, each
  -- with its 이정표 key or null), only when the version has them; each element rebuilt from its named keys. The limits are
  -- the write check's (flow-wire validDraft); a reader drops a Flow that breaks them (lenientPublic).
  || case when jsonb_typeof(v.ext->'anchors')='array' then jsonb_build_object('anchors',(select coalesce(jsonb_agg(
       jsonb_build_object('key',left(a.x->>'key',40),'label',left(a.x->>'label',100))
       ||case when jsonb_typeof(a.x->'base')='object' then jsonb_build_object('base',jsonb_build_object('key',left(a.x#>>'{base,key}',40),
         'months',a.x#>'{base,months}','days',a.x#>'{base,days}')) else '{}'::jsonb end
       order by a.n),'[]'::jsonb) from jsonb_array_elements(v.ext->'anchors') with ordinality a(x,n) where jsonb_typeof(a.x)='object'))
     else '{}'::jsonb end
  || case when jsonb_typeof(v.ext->'sections')='array' then jsonb_build_object('sections',(select coalesce(jsonb_agg(
       jsonb_build_object('key',left(c.x->>'key',40),'label',left(c.x->>'label',100),
         'anchorKey',case when jsonb_typeof(c.x->'anchorKey')='string' then to_jsonb(left(c.x->>'anchorKey',40)) else 'null'::jsonb end)
       order by c.n),'[]'::jsonb) from jsonb_array_elements(v.ext->'sections') with ordinality c(x,n) where jsonb_typeof(c.x)='object'))
     else '{}'::jsonb end
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;

do $after$
declare got text;
begin
 got:=(select md5(replace(p.prosrc,E'\r',''))||'|'||p.prosecdef::text||'|'||p.provolatile::text||'|'||coalesce(p.proconfig::text,'')||'|'||
   coalesce((select string_agg(y.x,',' order by y.x) from (select coalesce(r.rolname,'public')||':'||a.privilege_type as x
     from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee
     where a.grantee=0 or r.rolname in ('anon','authenticated','service_role')) y),'')
  from pg_proc p where p.oid=to_regprocedure('flowme_private.tu_flow_project_v1(text,text)'));
 if got is distinct from '78b13227389f9fe434bac38c03062872|false|s|{"search_path=\"\""}|' then
  raise exception 'ROLLBACK_MISMATCH tu_flow_project_v1 (body|definer|volatility|settings|grants) expected 78b13227389f9fe434bac38c03062872|false|s|{"search_path=\"\""}| got %',got;
 end if;
 if has_function_privilege('anon','flowme_private.tu_flow_project_v1(text,text)','execute') or has_function_privilege('authenticated','flowme_private.tu_flow_project_v1(text,text)','execute')
  or not has_function_privilege('anon','public.flowme_tu_flow_public_v1(text,text)','execute') then
  raise exception 'ROLLBACK_GRANTS grants changed (anon/authenticated on the projection, or anon lost the public read)';
 end if;
end;
$after$;

commit;
