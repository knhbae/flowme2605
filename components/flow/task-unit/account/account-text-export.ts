import {downloadText} from '../migration/client';
import {runMigrationWork} from '../migration/work';
import type {BackupDocument,FlowBackupDocument} from '../../../../lib/flow/task-unit/server/backup-format';
import type {TuRows} from '../../../../lib/flow/task-unit/model/types';
import {currentLegacyText,type ErasureCall,type LegacyTextDocument} from '../../../../lib/flow/task-unit/store/account-erasure';
import type {LocalText} from '../../../../lib/flow/task-unit/store/returned-recovery';

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
export function erasureText(main:string,local:LocalText[],backup:BackupDocument|FlowBackupDocument,owner:string,current:LegacyTextDocument[]){
  const frames=backup.tables.tu_migrations_v1,reviews=backup.tables.tu_review_items_v1;
  const textParts=[main];
  const restoreText=(raw:unknown)=>{
    if(typeof raw!=='string')throw Error('invalid-response');
    return raw.replaceAll(backup.ownerRef,owner);
  };
  const activeId=backup.tables.tu_accounts_v1[0]?.migration_id;
  if(activeId!=null&&!frames.some(frame=>frame.id===activeId))throw Error('invalid-response');
  if(current.length){
    textParts.push('## 현재 옛 화면 원문');
    for(const doc of current)textParts.push('### '+doc.title,doc.text);
  }
  for(const frame of frames){
    const snapshot=frame.snapshot;
    if(!record(snapshot)||!record(snapshot.account)||!record(snapshot.account.space)||!record(snapshot.account.space.text))throw Error('invalid-response');
    const text=snapshot.account.space.text;
    if(!Array.isArray(text.documents)||!Array.isArray(text.flows))throw Error('invalid-response');
    const docs=[...text.documents,...text.flows];
    if(!docs.length)continue;
    textParts.push('## 옮기기 전 원문'+(frames.length>1?' · '+restoreText(frame.committed_at):''));
    for(const doc of docs){
      if(!record(doc)||!Array.isArray(doc.lines))throw Error('invalid-response');
      textParts.push('### '+restoreText(doc.title),doc.lines.map(line=>restoreText(record(line)?line.text:null)).join('\n'));
    }
  }
  const open=reviews.filter(row=>row.state==='open');
  if(open.length)textParts.push('## 확인할 것',...open.map(row=>restoreText(row.raw)));
  if(local.length)textParts.push('## 이 기기에 남은 원문',...local.map(r=>r.text));
  return textParts.join('\n\n')+'\n';
}
type TextFile={document:BackupDocument|FlowBackupDocument;rows:TuRows;local:LocalText[];today:string;owner:string;call:ErasureCall;proof?:string};
export async function downloadAccountText({document,rows,local,today,owner,call,proof}:TextFile,signal:AbortSignal,check:()=>void){
  check();
  const source={rows,scope:{kind:'all' as const},today};
  const result=await runMigrationWork({kind:'export',owner,source,format:'text',omit:false},signal);
  check();if(result.format!=='text')throw Error('invalid-response');
  const reply=await call(proof?{kind:'text',proof}:{kind:'text'},signal);check();
  const current=currentLegacyText(reply,owner,document);
  downloadText('FlowMe-'+today+'.txt',erasureText(result.text,local,document,owner,current));
}
