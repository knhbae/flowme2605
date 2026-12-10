import type { TuUnit } from '../model/types';
import type { TuRepeatRule } from '../model/stage3';

/**
 * A step's day counted from the Flow's anchor: a day, a Monday–Sunday week or a calendar month (offset in those units), or
 * 'monthday' (12/1 flow-dates): the same day of the month `offset` months from the anchor, or that month's last day when it
 * has none (생일 11/27 + 2 → 1/27; 1/31 + 1 → 2/28). A task made from a 'monthday' step is a one-day task (flowTaskUnit).
 */
export type FlowUnit=Exclude<TuUnit,'year'>|'monthday';
/**
 * 12/1 flow-dates (Codex r3, 원칙): a day counted in months from the anchor — the anchor's own day `months` months on (or,
 * with `first`, the 1st of the anchor's month `months` months on), then `days` days. A due or a repeat's last day that the
 * plan gives in months is stored this way, so another anchor gets its own day: 1개월 안에 from 11/27 is {1,0} → 12/27, from
 * 1/31 → 2/28; 생후 2개월 접종's end is {3,-1} → 2/26, from 1/31 → 4/29; the end of "3달 전" is {-2,-1,first}.
 */
export type FlowMonthOffset={months:number;days:number;first?:true};
/**
 * Days from the anchor, or a FlowMonthOffset. 12/1 r5: a repeat whose last day is a FlowMonthOffset (even {0, n}) is a span
 * from the plan text: its when is the span's first day, it is placed on its first day on the rule from there, and a
 * "매주 안에" one runs in the weeks the span holds where it is taken (flow/projection stepStart, weekSpan). One with a plain
 * number of days (made by hand in 'Flow 만들기', or before r5) keeps the old rule: from its own day to that day.
 */
export type FlowOffset=number|FlowMonthOffset;
/**
 * v1.4 D4' (TECH-DESIGN §1): a calendar day written in the plan, kept as written: 'MM-DD' (placed by rule '라' when the plan
 * is taken: before/after its milestone, within a year) or 'YYYY-MM-DD'. Never turned into days from the anchor.
 */
export type FlowFixedDate=string;
export type FlowCountedWhen={unit:FlowUnit;offset:number};
export type FlowFixedWhen={unit:'fixed';offset:0;date:FlowFixedDate};
export type FlowWhen=FlowCountedWhen|FlowFixedWhen;
export type FlowStep = {
  id:string; title:string; description:string; completion:string; sourceUrl:string; caution:string;
  when:FlowCountedWhen; time:string|null; dueOffset:FlowOffset|null;
  subchecks:{id:string;title:string}[]; repeat:{rule:TuRepeatRule;untilOffset:FlowOffset|null;count:number|null}|null;
  /** 기록 종류 v3 (model/goal.ts): the step's goal; an import gives it to the task or repeat it makes. Recorded numbers never
   *  go into a Flow. Absent on steps published before. */
  goal?:import('../model/goal').TuGoal|null;
};
export type FlowSource={kind:'mine'|'official'|'permission';label:string;url:string};
export const FLOW_COVERS=['bag','walk','car','box'] as const;
/**
 * 공개 Flow v4.2 (11/24, migration 20261124100000): the page's own words besides the plan. 한 줄 소개 is `summary`, who wrote
 * it is `source`/`authorLabel`, 해 본 사람 is the importers count; this holds the rest: "학교별 확인 필요" (check, '' = none),
 * 주의 · 확인할 곳 · 남은 확인 (warn, where, left), the check date, and one of the drawn pictures.
 */
export type FlowPage={check:string;warn:string;where:string;left:string;checkedOn:string|null;cover:{kind:typeof FLOW_COVERS[number];label:string}|null};
/** planText / page (optional, 20261124100000): the plan as written in 계획 만들기, shown on the public page through the plan
 *  engine; a Flow without them is shown as before. Stored in the version's ext; the public projection names both keys.
 *  On a save, leaving a key out keeps what the version has; null removes it (only when the author says so). */
export type FlowDraft={title:string;summary:string;authorLabel:string;source:FlowSource;anchor:'first'|'last';steps:FlowStep[];planText?:string|null;page?:FlowPage|null};
export type FlowPublic=FlowDraft & {flowId:string;versionId:string;number:number;publishedAt:string};
export type PastChoice={action:'today'|'date'|'done'|'omit';day?:string};
export type TakeChoice={anchor:string|null;selected:string[];past:Record<string,PastChoice>};
/**
 * v1.4 D4' (TECH-DESIGN §1): milestones (up to 3, a chained one names its parent and the gap in `base`) and 묶음 (up to 8, one
 * level, each leaning on a milestone or none), stored in the version's ext. A step may name its milestone (`anchorKey`; none =
 * the first one), its 묶음 (`sectionKey`), a calendar day (`when.unit:'fixed'`) and a calendar 마감 (`dueDate`, a period's B).
 *
 * Kept apart from FlowStep/FlowDraft on purpose: the import, projection and Flow screens index `when.unit` by FlowUnit, so a
 * 'fixed' step must not reach them before they place it. `validDraft` keeps refusing these keys; `validDraftV14` takes them.
 */
export const FLOW_V14_LIMITS={anchors:3,sections:8,steps:500} as const;
export type FlowAnchorDef={key:string;label:string;base?:{key:string;months:number;days:number}};
export type FlowSectionDef={key:string;label:string;anchorKey:string|null};
/** The repeat rule with the v1.4 keys (D1 months, D2 from, D6 calendar/leap): the app's TuRepeatRule (model/stage3.ts). */
export type FlowRepeatRuleV14=TuRepeatRule;
export type FlowStepV14=Omit<FlowStep,'when'|'repeat'>&{when:FlowWhen;anchorKey?:string;sectionKey?:string;dueDate?:FlowFixedDate;
  repeat:{rule:FlowRepeatRuleV14;untilOffset:FlowOffset|null;count:number|null}|null};
export type FlowDraftV14=Omit<FlowDraft,'steps'>&{steps:FlowStepV14[];anchors?:FlowAnchorDef[];sections?:FlowSectionDef[]};
/** Codex next1 r1 FIX 4: a draft with a v1.4 key (이정표, 묶음, a step's anchorKey · sectionKey · dueDate or 'fixed' day). The
 *  older Flow editors (FlowManager DraftEditor, FolderJourneyFlowSheet) show it without a save, and the server's draft.save
 *  refuses a plain save over it ('v14-draft'): they would drop its 이정표 and 묶음. */
export function isV14Draft(d:{anchors?:unknown;sections?:unknown;steps:readonly unknown[]}):boolean{
  if(Array.isArray(d.anchors)&&d.anchors.length||Array.isArray(d.sections)&&d.sections.length)return true;
  return d.steps.some(s=>{const x=s as {anchorKey?:unknown;sectionKey?:unknown;dueDate?:unknown;when?:{unit?:unknown}};
    return x.anchorKey!=null||x.sectionKey!=null||x.dueDate!=null||x.when?.unit==='fixed';});
}
export const V14_DRAFT_TEXT='이 초안은 새 보내기 화면에서 고칠 수 있어요';
export type FlowPublicV14=FlowDraftV14 & {flowId:string;versionId:string;number:number;publishedAt:string;
  /** 부탁 링크 (20261210130000): the public read names an ask's last day ('YYYY-MM-DD', or null for none kept) and gives
   *  nothing for an ask past it. Absent on every other Flow, and on asks read before that change. */
  ask?:{until:string|null}};
/** v1.4 take: a date per root milestone (null = 나중에 정하기; chained ones are counted) and the 묶음 left out. `years`
 *  (Codex next1 r1 FIX 3): the year picked in the preview for a 박힌 날짜 (its step id → year), in place of rule '라'. */
export type TakeChoiceV14=TakeChoice&{anchors?:Record<string,string|null>;sections?:string[];years?:Record<string,number>;
  /** FLOW-A2-SPEC 2-2 시작 날 묻기: where the steps with only a 마감 after their 기준 날 start ('anchor': on it). None (old apps) = 'today'. */
  early?:'anchor'|'today'};
export type ResolvedFlowStep={step:FlowStep;date:string|null;dueDate:string|null;done:boolean;wasPast:boolean};
export type FlowSelection={steps:ResolvedFlowStep[];pastIds:string[];omitted:string[]};
