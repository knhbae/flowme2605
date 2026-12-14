import { useContext, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { PreviewContext } from '../today/preview-context';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import { phoneScreen } from '../phone';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { newFolderId, newOpId, newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { baseDayPutOps } from '../../../../lib/flow/task-unit/compute/base-snap';
import { baseDayWrite } from '../../../../lib/flow/task-unit/model/event-read';
import { isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuFolderPatch, TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { keyBetween } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { normalizedFolder } from '../line/FolderSheet';
import { folderColors, folderIcons, FolderIcon } from './FolderIcon';
import styles from '../today/TuToday.module.css';

export function FolderTitle({title,rename}:{title:string;rename?:()=>void}) {
  return rename ? <button type="button" className={styles.folderRename} data-folder-rename="" title="이름 바꾸기"
    aria-haspopup="dialog" onClick={rename}>{title}</button> : title;
}

export function FolderForm({store,folder,rename=false,open,close}:{store:TuStore;folder?:TuFolder;rename?:boolean;open:(id:string)=>void;close:()=>void}) {
  const original=useRef(folder).current;
  const [name,setName]=useState(folder?.title??''), [color,setColor]=useState(folder?.color??'indigo'), [icon,setIcon]=useState(folder?.icon??'folder');
  const [end,setEnd]=useState(folder?.end_date??''), [pinned,setPinned]=useState(folder?.pinned??false);
  const [failed,setFailed]=useState(false), [saving,setSaving]=useState(false);
  // 끝이 있는 폴더 §1: a new folder asks once for its important day (없어도 돼요). With a day it is made with a 기준 날 in the
  // same command; without one it is an 영역 폴더. Asked only here (not on 폴더로 만들기, 붙여 넣기, or a received Flow).
  const [baseDate,setBaseDate]=useState(''), [baseName,setBaseName]=useState('');
  const composing=useRef(false), submitAfterIme=useRef(false), nameField=useRef<HTMLInputElement>(null);
  // Parts rules v1.3 (2-1): the shared head and swipe down in the preview (Esc is handled on the form, with the IME guard).
  const preview=useContext(PreviewContext),box=useRef<HTMLFormElement>(null);
  // Only an explicit rename starts typing on a phone. Creation and 색·고정 keep the shell's normal focus.
  useSheetClose(close,box,{escape:false});
  useLayoutEffect(()=>{
    if (!rename) return;
    nameField.current?.focus({preventScroll:true});
    nameField.current?.select();
  },[rename]);
  const [phone]=useState(phoneScreen);
  const title=name.normalize('NFC').trim().replace(/\s+/g,' ');
  const duplicate=store.getFolders().find(item=>!item.deleted_at && item.id!==folder?.id && normalizedFolder(item.title)===normalizedFolder(title));
  async function save(event:FormEvent) {
    event.preventDefault();
    if (composing.current) return;
    submitAfterIme.current=false;
    if (!title || saving || duplicate || store.readOnly) return;
    setSaving(true); setFailed(false);
    try {
      const properties={color,icon,end_date:end||null,pinned};
      const id=folder?.id??newFolderId();
      if (folder && rename && original) {
        // Keep the undo limited to what actually changed, even when the form displays defaults.
        const patch:TuFolderPatch={};
        if (title!==original.title) patch.title=title;
        if (color!==(original.color??'indigo')) patch.color=color;
        if (icon!==(original.icon??'folder')) patch.icon=icon;
        if (end!==(original.end_date??'')) patch.end_date=end||null;
        if (pinned!==original.pinned) patch.pinned=pinned;
        if (Object.keys(patch).length) await store.updateFolder(id,patch);
      } else if(folder) await store.updateFolder(id,{title,...properties});
      else {
        const last=store.getFolders().filter(row=>!row.deleted_at).reduce<string|null>((max,row)=>max===null || row.sort_key>max?row.sort_key:max,null);
        const key=keyBetween(last,null,store.deviceId.slice(-2));
        if (!key) throw Error('folder-order');
        if (isTuDate(baseDate)) {
          const at=Date.now(), head=()=>({opId:newOpId(),at});
          const dayName=baseName.normalize('NFC').trim().replace(/\s+/g,' ').slice(0,200)||title+' 기준 날';
          const taskKey=keyBetween(null,null,store.deviceId.slice(-2))!;
          await store.commitOps([{...head(),id,kind:'folder.put',row:{...properties,title,sort_key:key}} as TuOp,
            ...baseDayPutOps(newTaskId(),id,dayName,baseDate,taskKey,head,baseDayWrite())]);
        } else await store.putFolder(id,title,key,properties);
      }
      close();
      if (!rename) open(id);
    } catch { setFailed(true); setSaving(false); }
  }
  return <div className={styles.overlay} data-v4-scrim={preview?'':undefined} onClick={close}><form ref={box} className={styles.sheet} data-v4-sheet={preview?'box':undefined} role="dialog" aria-modal="true" aria-label={folder?'폴더 고치기':'새 폴더'} onClick={e=>e.stopPropagation()} onSubmit={save}
    onKeyDown={e=>{
      if (isImeComposing(e, composing.current)) {
        const enter=e.key==='Enter' || e.code==='Enter' || e.code==='NumpadEnter';
        if (enter) e.preventDefault();
        submitAfterIme.current=rename && enter && composing.current;
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    }}>
    {preview?<SheetHead title={folder?'폴더 고치기':'새 폴더'} close={close}/>:<h2>{folder?'폴더 고치기':'새 폴더'}</h2>}
    <label className={styles.field}>폴더 이름<input ref={nameField} maxLength={100} value={name} data-back-original={folder?.title??''}
      onCompositionStart={()=>{ composing.current=true; submitAfterIme.current=false; }}
      onBlur={()=>{ submitAfterIme.current=false; }}
      onCompositionEnd={e=>{
        const field=e.currentTarget;
        composing.current=false;
        setName(field.value);
        // The final input can follow compositionend. Run the usual duplicate check and save once it has landed.
        if (submitAfterIme.current) setTimeout(()=>{
          if (submitAfterIme.current && field.isConnected) field.form?.requestSubmit();
        },0);
      }}
      onChange={e=>setName(e.target.value)} /></label>
    {duplicate && <p role="status">같은 이름의 폴더가 있습니다. <button type="button" onClick={()=>{close();open(duplicate.id);}}>기존 폴더 열기</button></p>}
    <fieldset className={styles.swatches}><legend>색</legend>{Object.entries(folderColors).map(([key,[label,tint]])=>
      <button key={key} type="button" aria-label={label} aria-pressed={color===key} onClick={()=>setColor(key)}><i style={{backgroundColor:tint}}/></button>)}</fieldset>
    <fieldset className={styles.swatches}><legend>아이콘</legend>{folderIcons.map(({key,name})=>
      <button type="button" key={key} aria-label={name} aria-pressed={icon===key} onClick={()=>setIcon(key)}><FolderIcon icon={key} color={color}/></button>)}</fieldset>
    {folder?<label className={styles.field}>{folder.source?'기준일':'끝나는 날'}<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label>
      :<div data-folder-form-base="">
        <label className={styles.field}>중요한 날이 있나요? (없어도 돼요)<input type="date" value={baseDate} aria-label="중요한 날" data-folder-form-base-date=""
          onChange={e=>setBaseDate(e.target.value)}/></label>
        {isTuDate(baseDate)&&<label className={styles.field}>그날 이름<input maxLength={200} value={baseName} placeholder={'예: 이삿날, 시험 날'} data-folder-form-base-name=""
          onCompositionStart={()=>{ composing.current = true; }}
          onCompositionEnd={e=>{ composing.current = false; setBaseName(e.currentTarget.value); }}
          onChange={e=>setBaseName(e.target.value)}/></label>}
      </div>}
    <label className={styles.field}><span><input type="checkbox" checked={pinned} onChange={e=>setPinned(e.target.checked)}/> 폴더 고정</span></label>
    {failed && <p role="alert">폴더를 저장하지 못했습니다.</p>}
    <button type="submit" disabled={!title || !!duplicate || saving || store.readOnly}
      style={phone?{position:'sticky',bottom:0,background:'var(--v4-sheet, var(--flowme-surface, #fff))'}:undefined}>{folder?'바꾸기':'폴더 만들기'}</button>
    {!preview&&<button type="button" onClick={close}>닫기</button>}
  </form></div>;
}
