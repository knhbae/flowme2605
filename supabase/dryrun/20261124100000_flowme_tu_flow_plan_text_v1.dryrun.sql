-- Dry run of 20261124100000_flowme_tu_flow_plan_text_v1 against the real database: keeps what the public projection returns
-- for every existing Flow, applies the change inside one transaction, checks that every Flow whose current version has no
-- planText/page in ext projects exactly as before (counts only, no text is returned), then always undoes everything.
-- Expected end: ERROR:  DRYRUN_OK flows=<n> with_plan_text_or_page=0 (production has none before the app writes them).
-- DRYRUN_CHANGED or any other error is a failure. Run with psql -v ON_ERROR_STOP=1 -f; the closing connection rolls back.
-- Writes no rows. The function body below is cut from the migration file (lib/flow/task-unit/server/flow-plan-text.test.ts checks it).
begin;
set local lock_timeout='2s';
set local statement_timeout='60s';

create temporary table dryrun_before_v1 on commit drop as
 select h.id flow_id,flowme_private.tu_flow_project_v1(h.id,null) projected,
  coalesce((select v.ext ?| array['planText','page'] from flowme_private.tu_flow_versions_v1 v where v.owner_id=h.owner_id and v.id=h.current_version_id),false) carries
 from flowme_private.tu_flows_v1 h;

create or replace function flowme_private.tu_flow_project_v1(source_flow text,source_version text)
returns jsonb language sql stable security invoker set search_path=''
as $pub$
 select jsonb_build_object('flowId',h.id,'versionId',v.id,'number',v.number,'publishedAt',v.published_at,
   'title',v.title,'summary',v.summary,'anchor',v.anchor,'authorLabel',v.author_label,
   'source',jsonb_build_object('kind',v.source->>'kind','label',v.source->>'label','url',v.source->>'url'),
   'steps',coalesce((select jsonb_agg(jsonb_build_object('id',j.s->>'id','title',j.s->>'title','description',j.s->>'description',
    'completion',j.s->>'completion','sourceUrl',j.s->>'sourceUrl','caution',j.s->>'caution',
    'when',jsonb_build_object('unit',j.s#>>'{when,unit}','offset',j.s#>'{when,offset}'),'time',j.s->>'time','dueOffset',j.s->'dueOffset',
    'subchecks',coalesce((select jsonb_agg(jsonb_build_object('id',c.x->>'id','title',c.x->>'title') order by c.n)
      from jsonb_array_elements(j.s->'subchecks') with ordinality c(x,n)),'[]'::jsonb),
    'repeat',case when jsonb_typeof(j.s->'repeat')='object' then jsonb_build_object('count',j.s#>'{repeat,count}','untilOffset',j.s#>'{repeat,untilOffset}',
      'rule',(select jsonb_object_agg(k.key,case when k.key='nth' then jsonb_build_object('week',k.value->'week','weekday',k.value->'weekday') else k.value end)
        from jsonb_each(j.s#>'{repeat,rule}') k where k.key in ('freq','interval','weekdays','month_day','nth','month','period_only'))) end
    ) order by j.n) from jsonb_array_elements(v.steps) with ordinality j(s,n)),'[]'::jsonb))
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
 from flowme_private.tu_flows_v1 h join flowme_private.tu_flow_versions_v1 v on v.owner_id=h.owner_id and v.flow_id=h.id
 where h.id=source_flow and not h.archived and v.status='published' and v.id=h.current_version_id
   and (source_version is null or source_version=v.id);
$pub$;
-- Same privileges as before (create or replace keeps them; stated again so the file is complete on its own).
revoke all on function flowme_private.tu_flow_project_v1(text,text) from public,anon,authenticated,service_role;

do $dry$
declare changed integer; flows integer; carrying integer;
begin
 select count(*) into changed from dryrun_before_v1 b where not b.carries and flowme_private.tu_flow_project_v1(b.flow_id,null) is distinct from b.projected;
 select count(*),count(*) filter (where carries) into flows,carrying from dryrun_before_v1;
 if changed<>0 then raise exception 'DRYRUN_CHANGED %',changed; end if;
 raise exception 'DRYRUN_OK flows=% with_plan_text_or_page=%',flows,carrying;
end;$dry$;
rollback;
