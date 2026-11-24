-- FlowMe TU: a published Flow may carry its plan text and the public page's words (공개 Flow 페이지 v4.2; owner approval
-- 2026-11-24 09:3x "마이그레이션 해~~"). Not applied by this change; the operator backs up, dry-runs, then applies.
--
-- Additive only. No table, column, index, RLS policy or grant changes; no data is rewritten.
--   flowme_private.tu_flow_project_v1(text,text)   the public projection names two more keys, only when a version has them
-- Where the new data lives: flowme_private.tu_flow_versions_v1.ext (an existing jsonb column, '{}' on every row so far).
-- The app (lib/flow/task-unit/server/flow-plan.ts) writes ext.planText / ext.page through the signed
-- flowme_tu_flow_publish_v1 plan, which already writes ext as given; old app code keeps writing '{}'.
--
-- What the projection returns afterwards (anon reads it through public.flowme_tu_flow_public_v1; signed-in imports through
-- flowme_tu_flow_read_v1). Only a published, current, not archived version, as before:
--   flowId, versionId, number, publishedAt, title, summary, anchor, authorLabel, source{kind,label,url},
--   steps[]{id,title,description,completion,sourceUrl,caution,when{unit,offset},time,dueOffset,subchecks[]{id,title},
--     repeat{count,untilOffset,rule{freq,interval,weekdays,month_day,nth{week,weekday},month,period_only}}}   (unchanged)
--   planText                                          new: only when ext.planText is a string of 1-20000 characters
--   page{check,warn,where,left,checkedOn,cover{kind,label}|null}   new: only when ext.page is an object; each value rebuilt
--                                                     here as text (or a date / one of four picture names / null)
-- Nothing else in ext is ever named, so a key added to ext later stays private until a projection names it. A version
-- without the two keys (every existing one) projects byte for byte as before, so app code from before this change reads
-- every existing Flow unchanged. No owner id, account, draft, import, task or other ext key.

begin;
set local lock_timeout='2s';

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

commit;

notify pgrst, 'reload schema';
