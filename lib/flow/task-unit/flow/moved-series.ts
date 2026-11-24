import type {TuRepeatRule} from '../model/stage3';
import {addDays,daysBetween,startOfWeek} from '../compute/dates';
import {nextOccurrence} from '../repeat/engine';

/**
 * A repeat whose first day is over, put on a later day by 오늘로 or 날짜 고르기 (Codex QA int-20261124b P1, 개발-C's
 * plan-ops movedSeries; 가져오기 uses the same rule, 11/24). It starts that day — a "매주 안에" or "매달 안에" series in the
 * week or month holding it — with its own rule, and keeps its length (6주 stays 6주). In a plan counted back from its date
 * (cap) it does not run past that date, or past its own end when that was later. It always keeps its first day on or after
 * the picked one. Server-only callers import this module directly, so it adds nothing to the first-load bundle.
 */
export function movedSeries(rule:TuRepeatRule,from:string,until:string|null,day:string,cap:string|null){
  const start=rule.period_only?(rule.freq==='monthly'?day.slice(0,8)+'01':startOfWeek(day)):day;
  let end=until===null?null:addDays(start,Math.max(0,daysBetween(from,until)));
  if(end!==null&&cap!==null&&end>cap)end=cap;
  const first=nextOccurrence({rule,start_date:start,ends:{kind:'none'},stopped_on:null,deleted_at:null},start);
  if(end!==null&&first!==null&&end<first)end=first;
  return {start,end,first};
}
