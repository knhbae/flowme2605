import {isTuDate} from '../compute/dates';
import {isTuOp} from '../model/wire';
import {isGoal} from '../model/goal';
import {FLOW_COVERS,FLOW_V14_LIMITS,type FlowAnchorDef,type FlowDraft,type FlowDraftV14,type FlowPage,type FlowPublic,type FlowPublicV14,type FlowSectionDef,type FlowStep,type FlowStepV14,type TakeChoice,type TakeChoiceV14} from '../flow/types';
import type {FlowRequest} from '../flow/api';
import {isSourceKind} from '../flow/source';
import {V14_RULE_KEYS} from '../model/task-base';

type Obj=Record<string,unknown>;
const obj=(x:unknown):x is Obj=>!!x&&typeof x==='object'&&!Array.isArray(x);
function fields(x:unknown,required:string,optional=''):x is Obj{
  const keys=required.split(' ').filter(Boolean),allowed=new Set([...keys,...optional.split(' ').filter(Boolean)]);
  return obj(x)&&keys.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>allowed.has(k));
}
const text=(x:unknown,max:number):x is string=>typeof x==='string'&&x.length<=max&&!x.includes('\u0000');
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,140}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const integer=(x:unknown,min:number,max:number)=>Number.isSafeInteger(x)&&Number(x)>=min&&Number(x)<=max;
const offset=(x:unknown)=>integer(x,-36500,36500);
/** Days, or months and days by the same-day rule (flow/types FlowMonthOffset, 12/1 flow-dates). */
const flowOffset=(x:unknown)=>offset(x)||fields(x,'months days','first')&&integer(x.months,-1200,1200)&&offset(x.days)&&(x.first===undefined||x.first===true);
const url=(x:unknown)=>{if(!text(x,2048))return false;if(x==='')return true;try{const u=new URL(x);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}};
const line=(x:unknown,max:number)=>text(x,max)&&!/[\r\n]/.test(x);
const unique=(list:string[])=>new Set(list).size===list.length;
const clock=(x:unknown)=>typeof x==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$/.test(x);
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const isPublicKey=(x:unknown):x is string=>typeof x==='string'&&new RegExp('^flow-'+uuid+'$').test(x);
export const isVersionKey=(x:unknown):x is string=>typeof x==='string'&&new RegExp('^fver-'+uuid+'$').test(x);
/**
 * `v14` (stepV14, the dates gate open): the repeat rule may hold the v1.4 keys (months, from, calendar). Off, a rule holding
 * one is refused as on ad7c2f0a, whatever the shared repeat check (model/wire isTuOp, widened for 20261204100000) takes.
 */
function step(x:unknown,v14=false):x is FlowStep{
  if(!fields(x,'id title description completion sourceUrl caution when time dueOffset subchecks repeat','goal')||!id(x.id)||!line(x.title,2000)
    ||x.goal!==undefined&&x.goal!==null&&!isGoal(x.goal)
    ||!text(x.description,20000)||!text(x.completion,2000)||!url(x.sourceUrl)||!text(x.caution,2000)||!fields(x.when,'unit offset')
    ||!['none','day','week','month','monthday'].includes(String(x.when.unit))||!offset(x.when.offset)
    ||x.when.unit==='monthday'&&!integer(x.when.offset,-1200,1200)||x.time!==null&&(!clock(x.time)||x.when.unit!=='day'&&x.when.unit!=='monthday'&&!(x.repeat&&x.when.unit!=='none'))
    ||x.dueOffset!==null&&!flowOffset(x.dueOffset)||!Array.isArray(x.subchecks)||x.subchecks.length>500
    ||!x.subchecks.every(s=>fields(s,'id title')&&id(s.id)&&line(s.title,2000)&&String(s.title).trim())||!unique(x.subchecks.map(s=>s.id)))return false;
  const r=x.repeat;
  return r===null||fields(r,'rule untilOffset count')&&(r.untilOffset===null||flowOffset(r.untilOffset))&&(r.count===null||integer(r.count,1,1000000))
    &&(r.untilOffset===null||r.count===null)&&(v14||obj(r.rule)&&!V14_RULE_KEYS.some(k=>Object.hasOwn(r.rule as Obj,k)))
    &&isTuOp({kind:'repeat.put',id:'validation',opId:'validation',at:1,row:{title:'_',rule:r.rule,start_date:'2000-01-01',ends:{kind:'none'}}});
}
/**
 * Plan text and page words are measured in characters (Unicode code points), the unit the public projection's
 * char_length uses (20261124100000, applied 11/24): one number, one unit on both sides (Codex review 11/24 P2). 20,000
 * characters is at most 80KB of UTF-8 (60KB of Hangul); the longest FlowMe example is 1,139 characters.
 */
export const PLAN_TEXT_MAX=20000;
const chars=(x:string)=>[...x].length;
const ctext=(x:unknown,max:number):x is string=>typeof x==='string'&&chars(x)<=max&&!x.includes('\u0000');
const cline=(x:unknown,max:number):x is string=>ctext(x,max)&&!/[\r\n]/.test(x);
const planText=(x:unknown):x is string=>ctext(x,PLAN_TEXT_MAX)&&x.trim().length>0;
/** 공개 Flow v4.2 page words (20261124100000): exactly these keys, plain text, one of the drawn pictures. */
export function validPage(x:unknown):x is FlowPage{
  return fields(x,'check warn where left checkedOn cover')&&cline(x.check,40)&&ctext(x.warn,1000)&&ctext(x.where,1000)&&ctext(x.left,1000)
    &&(x.checkedOn===null||isTuDate(x.checkedOn))
    &&(x.cover===null||fields(x.cover,'kind label')&&(FLOW_COVERS as readonly unknown[]).includes(x.cover.kind)&&cline(x.cover.label,60));
}
/**
 * planText / page: a value sets it; null (on a save) removes it; leaving the key out keeps what the version has.
 * `v14Rules` (flow-a1 #3, only for a plan put into the author's own folder, flow/plan-ops): a repeat rule may hold the v1.4
 * keys the store takes (from: 'plan'). Every wire check keeps the default (refused, as on ad7c2f0a).
 */
export function validDraft(x:unknown,v14Rules=false):x is FlowDraft{
  return fields(x,'title summary authorLabel source anchor steps','planText page')&&line(x.title,100)&&text(x.summary,20000)&&line(x.authorLabel,100)
    &&fields(x.source,'kind label url')&&isSourceKind(x.source.kind)&&line(x.source.label,500)&&url(x.source.url)
    &&(x.anchor==='first'||x.anchor==='last')&&Array.isArray(x.steps)&&x.steps.length<=500&&x.steps.every(s=>step(s,v14Rules))&&unique(x.steps.map(s=>s.id))
    &&x.steps.reduce((n,s)=>n+1+s.subchecks.length,0)<=500
    &&(x.planText===undefined||x.planText===null||planText(x.planText))&&(x.page===undefined||x.page===null||validPage(x.page));
}
export function validPublic(x:unknown):x is FlowPublic{
  if(!obj(x))return false;
  const {flowId,versionId,number,publishedAt,...draft}=x;
  return isPublicKey(flowId)&&isVersionKey(versionId)&&integer(number,1,1e9)&&typeof publishedAt==='string'&&Number.isFinite(Date.parse(publishedAt))&&validDraft(draft);
}
const firstLine=(x:string,max:number)=>[...x.split(/\r?\n/)[0]].slice(0,max).join('');
const clip=(x:unknown,max:number)=>typeof x==='string'?[...x.replace(/\u0000/g,'')].slice(0,max).join(''):'';
/**
 * Reading a published Flow (Codex review 11/24 P3): the plan text and page words are extras, so a value that the write
 * checks would refuse (stored some other way) costs only that value, never the Flow. A bad plan text is left out (the
 * page as before); page words are cut to their size, a bad date or picture becomes null. Everything else as validPublic.
 */
function lenientExtras(x:Obj):Obj{
  const {planText:t,page:p,...rest}=x;
  const out:Obj={...rest};
  if(planText(t))out.planText=t;
  if(obj(p)){
    const cover=obj(p.cover)&&(FLOW_COVERS as readonly unknown[]).includes(p.cover.kind)&&typeof p.cover.label==='string'?{kind:p.cover.kind,label:firstLine(p.cover.label,60)}:null;
    out.page={check:typeof p.check==='string'?firstLine(p.check,40):'',warn:clip(p.warn,1000),where:clip(p.where,1000),left:clip(p.left,1000),
      checkedOn:isTuDate(p.checkedOn)?p.checkedOn:null,cover};
  }
  return out;
}
export function lenientPublic(x:unknown):FlowPublic|null{
  if(!obj(x))return null;
  const out=lenientExtras(x);
  return validPublic(out)?out:null;
}

// ───────── v1.4 D4' (TECH-DESIGN §1): milestones, 묶음, calendar days and calendar 마감 ─────────
// validFlowRequest reads these only with its `v14` flag (flow-handler: the dates gate, FLOWME_TU_DATES_WRITE on and read
// level 3). Off, the old checks above refuse them, as on ad7c2f0a. flow-plan then fits a take choice to its version
// (choiceFitsDraft) and keeps v1.4 drafts out of storage until the editor, publish and import place them.

/** 'MM-DD' (a year-less day: 02-29 is a day, rule '라' finds its year) or a real 'YYYY-MM-DD'. */
const MONTH_DAYS=[31,29,31,30,31,30,31,31,30,31,30,31];
export function isFlowFixedDate(x:unknown):x is string{
  if(typeof x!=='string')return false;
  if(/^\d{4}-\d{2}-\d{2}$/.test(x))return isTuDate(x);
  const m=/^(\d{2})-(\d{2})$/.exec(x);
  return !!m&&+m[1]>=1&&+m[1]<=12&&+m[2]>=1&&+m[2]<=MONTH_DAYS[+m[1]-1];
}
const label=(x:unknown):x is string=>line(x,100)&&typeof x==='string'&&x.trim().length>0;
function stepV14(x:unknown):x is FlowStepV14{
  if(!obj(x))return false;
  const {anchorKey,sectionKey,dueDate,...rest}=x;
  const w=rest.when,fixed=obj(w)&&w.unit==='fixed';
  if(fixed&&!(fields(w,'unit offset date')&&w.offset===0&&isFlowFixedDate(w.date)))return false;
  // everything else as a plain step; a calendar day is checked as a day (offset 0: a time may go with it), and so is a
  // repeat with no day of its own: it starts on the import day (e2), so its time ('매일 밤 11시') stays
  const asDay=fixed||obj(w)&&w.unit==='none'&&rest.repeat!==null&&rest.time!==null;
  if(!step(asDay?{...rest,when:{unit:'day',offset:0}}:rest,true))return false;
  return (anchorKey===undefined||id(anchorKey))&&(sectionKey===undefined||id(sectionKey))
    // a period's B is one or the other: counted from the anchor (dueOffset) or a calendar day (dueDate)
    &&(dueDate===undefined||isFlowFixedDate(dueDate)&&rest.dueOffset===null);
}
function anchorDef(x:unknown):x is FlowAnchorDef{
  return fields(x,'key label','base')&&id(x.key)&&label(x.label)
    &&(x.base===undefined||fields(x.base,'key months days')&&id(x.base.key)&&x.base.key!==x.key&&integer(x.base.months,-1200,1200)&&offset(x.base.days));
}
/** 1–3 milestones (leave the key out for none), keys unique, a chain names a milestone of the list and never loops. */
export function validAnchors(x:unknown):x is FlowAnchorDef[]{
  if(!Array.isArray(x)||x.length<1||x.length>FLOW_V14_LIMITS.anchors||!x.every(anchorDef)||!unique(x.map(a=>a.key)))return false;
  const parent=new Map(x.map(a=>[a.key,a.base?.key??null]));
  for(const a of x){
    const seen=new Set<string>();
    for(let k:string|null=a.key;k!==null;k=parent.get(k)??null){
      if(!parent.has(k)||seen.has(k))return false;
      seen.add(k);
    }
  }
  return true;
}
/** 1–8 묶음 (one level, leave the key out for none), keys unique, each leaning on a listed milestone or none. */
export function validSections(x:unknown,anchorKeys:ReadonlySet<string>):x is FlowSectionDef[]{
  return Array.isArray(x)&&x.length>=1&&x.length<=FLOW_V14_LIMITS.sections
    &&x.every(s=>fields(s,'key label anchorKey')&&id(s.key)&&label(s.label)&&(s.anchorKey===null||typeof s.anchorKey==='string'&&anchorKeys.has(s.anchorKey)))
    &&unique(x.map(s=>s.key));
}
export function validDraftV14(x:unknown):x is FlowDraftV14{
  if(!obj(x))return false;
  const {anchors,sections,steps,...rest}=x;
  if(!Array.isArray(steps)||steps.length>FLOW_V14_LIMITS.steps||!steps.every(stepV14))return false;
  // the draft's own words as a plain draft; its steps were checked above
  if(!validDraft({...rest,steps:[]})||!unique(steps.map(s=>s.id))||steps.reduce((n,s)=>n+1+s.subchecks.length,0)>500)return false;
  if(anchors!==undefined&&!validAnchors(anchors))return false;
  const anchorKeys=new Set((anchors as FlowAnchorDef[]|undefined)?.map(a=>a.key)??[]);
  if(sections!==undefined&&!validSections(sections,anchorKeys))return false;
  const sectionKeys=new Set((sections as FlowSectionDef[]|undefined)?.map(s=>s.key)??[]);
  return steps.every(s=>(s.anchorKey===undefined||anchorKeys.has(s.anchorKey))&&(s.sectionKey===undefined||sectionKeys.has(s.sectionKey)));
}
/** 부탁 링크 (20261210130000 projection): ask:{until} with until 'YYYY-MM-DD' (as text, as the database compares it) or null. */
export function validAskKey(x:unknown):x is {until:string|null}{
  return fields(x,'until')&&(x.until===null||typeof x.until==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(x.until));
}
export function validPublicV14(x:unknown):x is FlowPublicV14{
  if(!obj(x))return false;
  const {flowId,versionId,number,publishedAt,ask,...draft}=x;
  return isPublicKey(flowId)&&isVersionKey(versionId)&&integer(number,1,1e9)&&typeof publishedAt==='string'&&Number.isFinite(Date.parse(publishedAt))
    &&(ask===undefined||validAskKey(ask))&&validDraftV14(draft);
}
/**
 * Reading a published v1.4 Flow: as lenientPublic, and 묶음 are grouping only, so a bad 묶음 list costs the groups (the list and
 * every step's sectionKey), never the Flow. Milestones carry the dates, so a bad milestone list still refuses the Flow.
 */
export function lenientPublicV14(x:unknown):FlowPublicV14|null{
  if(!obj(x))return null;
  const out=lenientExtras(x);
  // a bad ask key costs the key, never the Flow (the page then decides from the 마감, ask.ts askLive)
  if(out.ask!==undefined&&!validAskKey(out.ask))delete out.ask;
  const anchorKeys=new Set(validAnchors(out.anchors)?out.anchors.map(a=>a.key):[]);
  if(out.sections!==undefined&&!validSections(out.sections,anchorKeys)){
    delete out.sections;
    if(Array.isArray(out.steps))out.steps=out.steps.map(s=>{if(!obj(s))return s;const {sectionKey:_,...t}=s;return t;});
  }
  return validPublicV14(out)?out:null;
}
/** A v1.4 take choice on its own: up to 3 milestone dates (null = 나중에 정하기) and the 묶음 left out. */
export function validTakeChoiceV14(x:unknown):x is TakeChoiceV14{
  if(!obj(x))return false;
  const {anchors,sections,years,early,...rest}=x;
  return choice(rest)
    &&(early===undefined||early==='anchor'||early==='today')
    &&(anchors===undefined||obj(anchors)&&Object.keys(anchors).length>=1&&Object.keys(anchors).length<=FLOW_V14_LIMITS.anchors
      &&Object.entries(anchors).every(([k,v])=>id(k)&&(v===null||isTuDate(v))))
    &&(sections===undefined||Array.isArray(sections)&&sections.length<=FLOW_V14_LIMITS.sections&&sections.every(id)&&unique(sections))
    // a 박힌 날짜's year picked in the preview (Codex next1 r1 FIX 3): step id → a year the app's dates reach
    &&(years===undefined||obj(years)&&Object.keys(years).length>=1&&Object.keys(years).length<=FLOW_V14_LIMITS.steps
      &&Object.entries(years).every(([k,v])=>id(k)&&integer(v,1900,2200)));
}
/**
 * The choice against the version it takes: a date (or null) for every root milestone and none for a chained one (counted
 * from its parent); only the version's 묶음 left out. A draft without milestones takes no `anchors`.
 */
export function choiceFitsDraft(c:TakeChoiceV14,d:FlowDraftV14):boolean{
  const roots=(d.anchors??[]).filter(a=>!a.base).map(a=>a.key);
  const given=c.anchors?Object.keys(c.anchors):null;
  if(!roots.length?given!==null:!given||given.length!==roots.length||!roots.every(k=>given.includes(k)))return false;
  const sectionKeys=new Set((d.sections??[]).map(s=>s.key));
  // a year only for a step of the version with a 박힌 날짜
  const fixed=new Set(d.steps.filter(s=>s.when.unit==='fixed').map(s=>s.id));
  return (c.sections??[]).every(k=>sectionKeys.has(k))&&Object.keys(c.years??{}).every(k=>fixed.has(k));
}
/** flow-import-v1: past-step choices sent with the first date of an undated import (step id → choice). */
function pastMap(x:unknown):boolean{
  return obj(x)&&Object.keys(x).length<=500&&Object.entries(x).every(([k,v])=>id(k)&&
    fields(v,'action','day')&&(v.action==='date'?isTuDate(v.day):['today','done','omit'].includes(String(v.action))&&v.day===undefined));
}
function choice(x:unknown):x is TakeChoice{
  return fields(x,'anchor selected past')&&(x.anchor===null||isTuDate(x.anchor))&&Array.isArray(x.selected)&&x.selected.length>0&&x.selected.length<=500
    &&x.selected.every(id)&&unique(x.selected)&&obj(x.past)&&Object.entries(x.past).every(([k,v])=>x.selected instanceof Array&&x.selected.includes(k)&&
      fields(v,'action','day')&&(v.action==='date'?isTuDate(v.day):['today','done','omit'].includes(String(v.action))&&v.day===undefined));
}
/**
 * `v14` (the dates gate open): a draft may be a FlowDraftV14 and a take choice a TakeChoiceV14. Off (the default), exactly
 * the checks of ad7c2f0a: the D4' keys are refused as unknown.
 */
export function validFlowRequest(x:unknown,v14=false):x is FlowRequest{
  if(!obj(x))return false;if(x.kind==='list')return fields(x,'kind');
  if(!id(x.requestId)||!integer(x.epoch,1,2147483647))return false;
  const shape=(s:string,opt='')=>fields(x,'kind requestId epoch '+s,opt);
  const base=integer(x.base,0,Number.MAX_SAFE_INTEGER),f=isPublicKey(x.flowId)&&base,i=id(x.importId)&&base;
  const draft=(d:unknown)=>validDraft(d)||v14&&validDraftV14(d);
  const take=()=>(choice(x.choice)||v14&&validTakeChoiceV14(x.choice))&&line(x.folderName,100)&&String(x.folderName).trim().length>0&&isTuDate(x.today);
  switch(x.kind){
    case 'draft.create':return shape('folderId draft','flowId base')&&id(x.folderId)&&draft(x.draft)&&(f||x.flowId===undefined&&x.base===undefined);
    case 'draft.save':return shape('flowId base draft')&&f&&draft(x.draft);
    case 'flow.publish':return shape('flowId base confirmed')&&f&&x.confirmed===true;
    case 'flow.withdraw':case 'draft.discard':return shape('flowId base')&&f;
    // Flow 링크로 보내기 1단계 (12/5): the folder or task sent, and the draft the sheet built (F1/F6, v1.4 with the dates gate).
    case 'link.create':return shape('sourceId draft','ask firstCut')&&(!('firstCut' in x)||x.firstCut===true&&!x.ask)&&id(x.sourceId)&&draft(x.draft)
      // 부탁 링크: one step, nothing else to it.
      &&(x.ask===undefined||x.ask===true&&Array.isArray((x.draft as {steps?:unknown}).steps)&&(x.draft as {steps:unknown[]}).steps.length===1);
    // 첫 판 2: the link's new 판 (flow-plan planLinkUpdate checks the steps).
    case 'link.update':return shape('flowId base draft')&&f&&draft(x.draft);
    case 'import.create':return shape('flowId versionId choice folderName today','firstCut')&&(!('firstCut' in x)||x.firstCut===true)&&isPublicKey(x.flowId)&&isVersionKey(x.versionId)&&take();
    case 'import.again':return shape('importId base choice folderName today')&&i&&take();
    case 'import.pause':case 'import.undo':case 'import.restore':case 'import.resetPush':return shape('importId base')&&i;
    case 'import.anchor':case 'import.resume':return shape('importId base anchor today','all past')&&i&&isTuDate(x.anchor)&&isTuDate(x.today)&&(x.all===undefined||x.all===true&&x.kind==='import.anchor')
      &&(x.past===undefined||x.kind==='import.anchor'&&pastMap(x.past));
    case 'import.move':return shape('importId base taskId day today push remember','time')&&(x.time===undefined||x.time===null||clock(x.time))&&i&&id(x.taskId)&&isTuDate(x.day)&&isTuDate(x.today)&&['one','all'].includes(String(x.push))&&typeof x.remember==='boolean';
    default:return false;
  }
}
