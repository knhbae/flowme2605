import type { TuUnit } from '../model/types';
import type { TuRepeatRule } from '../model/stage3';

export type FlowStep = {
  id:string; title:string; description:string; completion:string; sourceUrl:string; caution:string;
  when:{unit:Exclude<TuUnit,'year'>;offset:number}; time:string|null; dueOffset:number|null;
  subchecks:{id:string;title:string}[]; repeat:{rule:TuRepeatRule;untilOffset:number|null;count:number|null}|null;
};
export type FlowSource={kind:'mine'|'official'|'permission';label:string;url:string};
export type FlowDraft={title:string;summary:string;authorLabel:string;source:FlowSource;anchor:'first'|'last';steps:FlowStep[]};
export type FlowPublic=FlowDraft & {flowId:string;versionId:string;number:number;publishedAt:string};
export type PastChoice={action:'today'|'date'|'done'|'omit';day?:string};
export type TakeChoice={anchor:string|null;selected:string[];past:Record<string,PastChoice>};
export type ResolvedFlowStep={step:FlowStep;date:string|null;dueDate:string|null;done:boolean;wasPast:boolean};
export type FlowSelection={steps:ResolvedFlowStep[];pastIds:string[];omitted:string[]};
