import {isTuDate} from '../compute/dates';
import {isTuOp} from '../model/wire';
import {isGoal} from '../model/goal';
import {FLOW_COVERS,type FlowDraft,type FlowPage,type FlowPublic,type FlowStep,type TakeChoice} from '../flow/types';
import type {FlowRequest} from '../flow/api';
import {isSourceKind} from '../flow/source';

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
function step(x:unknown):x is FlowStep{
  if(!fields(x,'id title description completion sourceUrl caution when time dueOffset subchecks repeat','goal')||!id(x.id)||!line(x.title,2000)
    ||x.goal!==undefined&&x.goal!==null&&!isGoal(x.goal)
    ||!text(x.description,20000)||!text(x.completion,2000)||!url(x.sourceUrl)||!text(x.caution,2000)||!fields(x.when,'unit offset')
    ||!['none','day','week','month','monthday'].includes(String(x.when.unit))||!offset(x.when.offset)
    ||x.when.unit==='monthday'&&!integer(x.when.offset,-1200,1200)||x.time!==null&&(!clock(x.time)||x.when.unit!=='day'&&x.when.unit!=='monthday'&&!(x.repeat&&x.when.unit!=='none'))
    ||x.dueOffset!==null&&!flowOffset(x.dueOffset)||!Array.isArray(x.subchecks)||x.subchecks.length>500
    ||!x.subchecks.every(s=>fields(s,'id title')&&id(s.id)&&line(s.title,2000)&&String(s.title).trim())||!unique(x.subchecks.map(s=>s.id)))return false;
  const r=x.repeat;
  return r===null||fields(r,'rule untilOffset count')&&(r.untilOffset===null||flowOffset(r.untilOffset))&&(r.count===null||integer(r.count,1,1000000))
    &&(r.untilOffset===null||r.count===null)&&isTuOp({kind:'repeat.put',id:'validation',opId:'validation',at:1,row:{title:'_',rule:r.rule,start_date:'2000-01-01',ends:{kind:'none'}}});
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
/** planText / page: a value sets it; null (on a save) removes it; leaving the key out keeps what the version has. */
export function validDraft(x:unknown):x is FlowDraft{
  return fields(x,'title summary authorLabel source anchor steps','planText page')&&line(x.title,100)&&text(x.summary,20000)&&line(x.authorLabel,100)
    &&fields(x.source,'kind label url')&&isSourceKind(x.source.kind)&&line(x.source.label,500)&&url(x.source.url)
    &&(x.anchor==='first'||x.anchor==='last')&&Array.isArray(x.steps)&&x.steps.length<=500&&x.steps.every(step)&&unique(x.steps.map(s=>s.id))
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
export function lenientPublic(x:unknown):FlowPublic|null{
  if(!obj(x))return null;
  const {planText:t,page:p,...rest}=x;
  const out:Obj={...rest};
  if(planText(t))out.planText=t;
  if(obj(p)){
    const cover=obj(p.cover)&&(FLOW_COVERS as readonly unknown[]).includes(p.cover.kind)&&typeof p.cover.label==='string'?{kind:p.cover.kind,label:firstLine(p.cover.label,60)}:null;
    out.page={check:typeof p.check==='string'?firstLine(p.check,40):'',warn:clip(p.warn,1000),where:clip(p.where,1000),left:clip(p.left,1000),
      checkedOn:isTuDate(p.checkedOn)?p.checkedOn:null,cover};
  }
  return validPublic(out)?out:null;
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
export function validFlowRequest(x:unknown):x is FlowRequest{
  if(!obj(x))return false;if(x.kind==='list')return fields(x,'kind');
  if(!id(x.requestId)||!integer(x.epoch,1,2147483647))return false;
  const shape=(s:string,opt='')=>fields(x,'kind requestId epoch '+s,opt);
  const base=integer(x.base,0,Number.MAX_SAFE_INTEGER),f=isPublicKey(x.flowId)&&base,i=id(x.importId)&&base;
  const take=()=>choice(x.choice)&&line(x.folderName,100)&&String(x.folderName).trim().length>0&&isTuDate(x.today);
  switch(x.kind){
    case 'draft.create':return shape('folderId draft','flowId base')&&id(x.folderId)&&validDraft(x.draft)&&(f||x.flowId===undefined&&x.base===undefined);
    case 'draft.save':return shape('flowId base draft')&&f&&validDraft(x.draft);
    case 'flow.publish':return shape('flowId base confirmed')&&f&&x.confirmed===true;
    case 'flow.withdraw':case 'draft.discard':return shape('flowId base')&&f;
    case 'import.create':return shape('flowId versionId choice folderName today')&&isPublicKey(x.flowId)&&isVersionKey(x.versionId)&&take();
    case 'import.again':return shape('importId base choice folderName today')&&i&&take();
    case 'import.pause':case 'import.undo':case 'import.restore':case 'import.resetPush':return shape('importId base')&&i;
    case 'import.anchor':case 'import.resume':return shape('importId base anchor today','all past')&&i&&isTuDate(x.anchor)&&isTuDate(x.today)&&(x.all===undefined||x.all===true&&x.kind==='import.anchor')
      &&(x.past===undefined||x.kind==='import.anchor'&&pastMap(x.past));
    case 'import.move':return shape('importId base taskId day today push remember','time')&&(x.time===undefined||x.time===null||clock(x.time))&&i&&id(x.taskId)&&isTuDate(x.day)&&isTuDate(x.today)&&['one','all'].includes(String(x.push))&&typeof x.remember==='boolean';
    default:return false;
  }
}
