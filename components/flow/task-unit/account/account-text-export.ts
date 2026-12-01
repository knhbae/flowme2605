import {receiveBackupDocument,type RequestBackup} from '../export/backup';
import {isTuRows} from '../../../../lib/flow/task-unit/model/wire';
import {openTuDb} from '../../../../lib/flow/task-unit/store/idb';
import {localToday} from '../../../../lib/flow/task-unit/compute/dates';
import {downloadText} from '../migration/client';
import {runMigrationWork} from '../migration/work';
import {rebindBackupOwner,type BackupDocument,type FlowBackupDocument} from '../../../../lib/flow/task-unit/server/backup-format';
import {progressNoteLine,progressNotesForText} from '../../../../lib/flow/task-unit/export/progress-notes';
import type {TuRows} from '../../../../lib/flow/task-unit/model/types';
import {currentLegacyText,type ErasureCall,type LegacyTextDocument} from '../../../../lib/flow/task-unit/store/account-erasure';
import {readReturnedRecovery,type LocalText} from '../../../../lib/flow/task-unit/store/returned-recovery';

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
function backupTextRows(doc:BackupDocument|FlowBackupDocument,owner:string):TuRows {
  const t=doc.tables;
  const rows=rebindBackupOwner({tasks:t.tu_tasks_v1,folders:t.tu_folders_v1,dayRecords:t.tu_day_records_v1,
    dayMemos:t.tu_day_memos_v1,repeats:t.tu_repeats_v1,occurrences:t.tu_occurrences_v1,
    recordNotes:doc.format==='flowme-tu-backup/2' ? doc.tables.tu_record_notes_v1 ?? [] : [],
    timeBlocks:doc.format==='flowme-tu-backup/2' ? doc.tables.tu_time_blocks_v1 ?? [] : []},doc.ownerRef,owner);
  if(!isTuRows(rows))throw Error('invalid-response');
  return rows;
}
export function erasureText(main:string,local:LocalText[],backup:BackupDocument|FlowBackupDocument,owner:string,current:LegacyTextDocument[],currentRows?:TuRows){
  const frames=backup.tables.tu_migrations_v1,reviews=backup.tables.tu_review_items_v1;
  const textParts=[main];
  // A pending local edit can differ from the confirmed note in the server backup.
  const written=new Map(currentRows && progressNotesForText(currentRows).map(n=>[n.key,n.text]));
  const saved=progressNotesForText(backupTextRows(backup,owner)).filter(n=>written.get(n.key)!==n.text);
  if(saved.length)textParts.push('## 서버에 저장된 진행 메모',saved.map(progressNoteLine).join('\n'));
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
    if(frame.discarded!=null){
      if(!record(frame.discarded)||!isTuRows(frame.discarded.rows))throw Error('invalid-response');
      const notes=progressNotesForText(frame.discarded.rows);
      if(notes.length)textParts.push('## 다시 옮기기 전 진행 메모 · '+restoreText(frame.committed_at),notes.map(progressNoteLine).join('\n'));
    }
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
  const seenNotes=new Set<string>();
  const extraLocal=local.filter(r=>{
    if(!r.note)return true;
    if(written.get(r.note.key)===r.note.text)return false;
    const sig=JSON.stringify([r.note.key,r.note.text]);
    if(seenNotes.has(sig))return false;
    seenNotes.add(sig);
    return true;
  });
  if(extraLocal.length)textParts.push('## 이 기기에 남은 원문',...extraLocal.map(r=>r.text));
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
  downloadText('FlowMe-'+today+'.txt',erasureText(result.text,local,document,owner,current,rows));
}

type LegacyExport={owner:string;state:'legacy'|'returned';backup:RequestBackup;call:ErasureCall;liveText?:()=>LocalText[]};
export async function downloadLegacyAccountText({owner,state,backup,call,liveText}:LegacyExport,signal:AbortSignal,check:()=>void){
  const document=await receiveBackupDocument(backup,signal,owner);check();
  if(document.state!==state)throw Error('changed');
  const rows=backupTextRows(document,owner);
  const local=await readReturnedRecovery(owner,id=>openTuDb(id,window.indexedDB),window.localStorage,liveText?.());check();
  if(local.incomplete)throw Error('device-incomplete');
  await downloadAccountText({document,rows,local:local.entries,today:localToday(),owner,call},signal,check);
}
