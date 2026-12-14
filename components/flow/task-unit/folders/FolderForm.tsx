import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { PreviewContext } from '../today/preview-context';
import { TuSessionOwnerContext } from '../session-owner';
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
import head from './FolderHead.module.css';

export function FolderTitle({title,rename}:{title:string;rename?:()=>void}) {
  return rename ? <button type="button" className={styles.folderRename} data-folder-rename="" title="이름 바꾸기"
    aria-haspopup="dialog" onClick={rename}>{title}</button> : title;
}

/** What one key, composition or blur did to an in-place rename. null: keep typing. */
export type RenameResult='saved'|'unchanged'|'cancel'|'duplicate'|'stale'|'stale-closed'|'gone'|null;
type RenameKey={key:string;code?:string;isComposing?:boolean;keyCode?:number;nativeEvent?:{isComposing?:boolean;keyCode?:number};preventDefault():void};
const cleanFolderName=(value:string)=>value.normalize('NFC').trim().replace(/\s+/g,' ');
/**
 * 폴더 화면 1차 (12/14): the rules of renaming a folder in place, apart from React so they can be checked as is.
 * Enter or leaving the field saves, Esc cancels. While Korean (or any IME) is composing nothing saves: an Enter or a blur
 * in the middle waits for compositionend and then saves the finished word. An empty or unchanged name just closes; a name
 * another folder has stays open on Enter (the caller shows why) and closes unsaved on blur.
 * One rule decides every save (review round 3): `latest` is read at the moment of saving and gives the stored name, or null
 * when the edit no longer belongs here (another account or a signed-out session, a closed store, the folder deleted or
 * gone). A null never saves, on any path. An automatic save (blur, ⋯, unmount, the composition timer) happens only while
 * the stored name still equals the name the edit started from and no conflict was shown; otherwise the draft is dropped and
 * reported ('stale-closed', `dropped` holds it). Replacing a newer name only ever happens on an explicit Enter after the
 * conflict notice ('stale' keeps the field open and takes the newer name as the starting point).
 * `flush` is for the field going away (the folder closes, another folder opens) before a pending save ran: it is a blur.
 */
export function renameControl({original,save,close,isDuplicate,latest}:{original:string;save:(title:string)=>void;close:()=>void;
  isDuplicate:(title:string)=>boolean;latest?:()=>string|null}) {
  let composing=false,ended=false,conflicted=false,dropped='',after:'enter'|'blur'|null=null;
  const drop=(title:string,why:'gone'|'stale-closed'):RenameResult=>{ ended=true; dropped=title; close(); return why; };
  function finish(value:string,how:'enter'|'blur'):RenameResult {
    if (ended) return null;
    const title=cleanFolderName(value);
    if (!title || title===original) { ended=true; close(); return 'unchanged'; }
    const stored=latest ? latest() : original;
    if (stored===null) return drop(title,'gone');
    if (how==='blur' && (conflicted || stored!==original)) return drop(title,'stale-closed');
    if (stored!==original) {
      original=stored; conflicted=true;
      if (title===original) { ended=true; close(); return 'unchanged'; }
      return 'stale';
    }
    if (isDuplicate(title)) { if (how==='blur') { ended=true; close(); } return 'duplicate'; }
    ended=true; save(title); return 'saved';
  }
  return {
    get ended() { return ended; },
    /** The cleaned name a 'gone' or 'stale-closed' left unsaved, for the notice. */
    get dropped() { return dropped; },
    get composing() { return composing; },
    compositionStart() { composing=true; after=null; },
    /** Call with the field's value once the final input has landed (the caller waits a tick after compositionend). */
    compositionEnd(value:string):RenameResult {
      composing=false;
      const how=after; after=null;
      return how ? finish(value,how) : null;
    },
    keyDown(event:RenameKey,value:string):RenameResult {
      const enter=event.key==='Enter' || event.code==='Enter' || event.code==='NumpadEnter';
      if (isImeComposing(event,composing)) {
        if (enter) { event.preventDefault(); if (composing) after='enter'; }
        return null;
      }
      if (enter) { event.preventDefault(); return finish(value,'enter'); }
      if (event.key==='Escape') { event.preventDefault(); if (ended) return null; ended=true; close(); return 'cancel'; }
      return null;
    },
    blur(value:string):RenameResult {
      if (composing) { after='blur'; return null; }
      return finish(value,'blur');
    },
    /** A blur that came while composing and no compositionend followed: save what the field holds now. */
    settle(value:string):RenameResult {
      if (!composing || after!=='blur') return null;
      composing=false; after=null;
      return finish(value,'blur');
    },
    /** The field is going away while still open (or waiting on compositionend): keep the typed name, as a blur would. */
    flush(value:string):RenameResult {
      if (ended) return null;
      composing=false; after=null;
      return finish(value,'blur');
    },
  };
}

/**
 * The stored name a rename may still save over, read at the moment of saving; null when the edit no longer belongs here:
 * another account or nobody is signed in now (`sessionOwner`, from TuApp), the store closed or read-only, the folder deleted
 * or gone. A null never saves (review round 3: no folder.set may revive a deleted folder or land in another session's queue).
 */
export function renameTarget(store:Pick<TuStore,'closeSignal'|'readOnly'|'owner'|'getFolders'>,folderId:string,
  sessionOwner?:(()=>string|null)|null):string|null {
  if (store.closeSignal?.aborted || store.readOnly) return null;
  if (sessionOwner && sessionOwner()!==store.owner) return null;
  const stored=store.getFolders().find(item=>item.id===folderId);
  return stored && !stored.deleted_at ? stored.title : null;
}

/**
 * 폴더 화면 1차: the folder's title; pressing it turns it into a field (rename in place). Saves through store.updateFolder
 * (folder.set), the same path as the old rename form, so the offline queue and undo work as before. `start` counts up when
 * ⋯ → 이름 바꾸기 is pressed. `before` runs first (the folder page finishes a line being typed), then calls back to edit.
 */
export function InlineFolderTitle({store,folder,label,start=0,before}:{store:TuStore;folder:TuFolder;label?:string;start?:number;
  before?:(edit:()=>void)=>void}) {
  const [editing,setEditing]=useState(false),[saved,setSaved]=useState(0),[note,setNote]=useState('');
  const field=useRef<HTMLInputElement>(null), control=useRef<ReturnType<typeof renameControl>|null>(null);
  const asked=useRef(start), settleTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  // The field's last value, kept outside the DOM so a rename still pending when this title unmounts can be saved (review P1-2).
  const draft=useRef(folder.title), mounted=useRef(true), sessionOwner=useContext(TuSessionOwnerContext);
  const readOnly=store.readOnly;
  function begin() {
    if (readOnly || editing) return;
    const go=()=>{setNote('');setEditing(true);};
    if (before) before(go); else go();
  }
  useEffect(()=>{if(start!==asked.current){asked.current=start;begin();}},[start]);
  useLayoutEffect(()=>{
    if (!editing) return;
    draft.current=folder.title;
    control.current=renameControl({original:folder.title,
      latest:()=>renameTarget(store,folder.id,sessionOwner),
      isDuplicate:title=>store.getFolders().some(item=>!item.deleted_at && item.id!==folder.id && normalizedFolder(item.title)===normalizedFolder(title)),
      close:()=>{if(mounted.current)setEditing(false);},
      save:title=>{
        if (mounted.current) setEditing(false);
        store.updateFolder(folder.id,{title}).then(()=>{if(mounted.current)setSaved(n=>n+1);},
          ()=>{if(mounted.current)setNote('이름을 저장하지 못했어요. 다시 눌러 바꿔 주세요.');});
      }});
    // ⋯ → 이름 바꾸기 from far down a long folder: bring the field on screen before focusing it (review P2-1).
    const box=field.current?.getBoundingClientRect();
    if (box && (box.top<0 || box.bottom>window.innerHeight)) field.current?.scrollIntoView({block:'center'});
    field.current?.focus({preventScroll:true});
    field.current?.select();
  },[editing]);
  useEffect(()=>{
    if (!saved) return;
    const timer=setTimeout(()=>setSaved(0),1900);
    return ()=>clearTimeout(timer);
  },[saved]);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{
      mounted.current=false;
      if (settleTimer.current) clearTimeout(settleTimer.current);
      // Leaving the folder with the field open or a composition save pending: save the typed name instead of dropping it.
      control.current?.flush(draft.current);
    };
  },[]);
  const shown=label??folder.title;
  const result=(r:RenameResult)=>{
    if (!mounted.current) return;
    if (r==='duplicate') setNote('같은 이름의 폴더가 있어요');
    else if (r==='stale') setNote('다른 곳에서 이름이 바뀌었어요. 이 이름으로 바꾸려면 Enter를 한 번 더 눌러 주세요.');
    else if (r==='stale-closed' || r==='gone') setNote('이름이 다른 곳에서 바뀌었거나 폴더가 지워져 저장하지 않았어요: \u2018'+(control.current?.dropped??'')+'\u2019');
    else if (r) setNote('');
  };
  if (!editing) return <span className={head.titleWrap}>
    {readOnly?<span className={head.title}>{shown}</span>:
      <button type="button" className={styles.folderRename+' '+head.title} data-folder-rename="" title="눌러서 이름 바꾸기" onClick={begin}>{shown}</button>}
    {saved>0 && <span className={head.tick} role="status" data-folder-rename-saved="">✓ 저장됨</span>}
    {note && <span className={head.note} role="alert">{note}</span>}
  </span>;
  return <span className={head.titleWrap}>
    <input ref={field} className={head.titleInput} data-folder-rename-input="" aria-label="폴더 이름" maxLength={100} defaultValue={folder.title}
      enterKeyHint="done" autoComplete="off"
      onCompositionStart={()=>control.current?.compositionStart()}
      onInput={e=>{draft.current=e.currentTarget.value;}}
      onCompositionEnd={e=>{
        const input=e.currentTarget;
        draft.current=input.value;
        // The final input can follow compositionend; read the field once it has landed.
        setTimeout(()=>{result(control.current?.compositionEnd(input.value)??null);},0);
      }}
      onKeyDown={e=>result(control.current?.keyDown(e,e.currentTarget.value)??null)}
      onBlur={e=>{
        const input=e.currentTarget,c=control.current;
        draft.current=input.value;
        result(c?.blur(input.value)??null);
        // A browser that never sends compositionend after the blur: save the finished field a moment later.
        if (c?.composing) settleTimer.current=setTimeout(()=>{settleTimer.current=null;result(c.settle(input.value));},400);
      }}/>
    {note && <span className={head.note} role="alert">{note}</span>}
  </span>;
}

/**
 * 폴더 화면 1차: 폴더 설정 (색 · 아이콘 · 기준 날 · 고정) with no name field (the name is renamed in place). 저장 at the
 * bottom right saves only what changed in one folder.set; 닫기, Esc or the scrim leave it unsaved.
 */
export function FolderSettingsSheet({store,folder,close}:{store:TuStore;folder:TuFolder;close:()=>void}) {
  const original=useRef(folder).current;
  const [color,setColor]=useState(folder.color??'indigo'), [icon,setIcon]=useState(folder.icon??'folder');
  const [end,setEnd]=useState(folder.end_date??''), [pinned,setPinned]=useState(folder.pinned??false);
  const [failed,setFailed]=useState(false), [saving,setSaving]=useState(false);
  const preview=useContext(PreviewContext),box=useRef<HTMLFormElement>(null);
  useSheetClose(close,box);
  const patch=folderSettingsPatch(original,{color,icon,end,pinned});
  async function save(event:FormEvent) {
    event.preventDefault();
    if (saving || store.readOnly) return;
    if (!Object.keys(patch).length) { close(); return; }
    setSaving(true); setFailed(false);
    try { await store.updateFolder(original.id,patch); close(); } catch { setFailed(true); setSaving(false); }
  }
  return <div className={styles.overlay} data-v4-scrim={preview?'':undefined} onClick={close}>
    <form ref={box} className={styles.sheet+' '+head.settings} data-v4-sheet={preview?'box':undefined} data-folder-settings="" role="dialog" aria-modal="true"
      aria-label="폴더 설정" onClick={e=>e.stopPropagation()} onSubmit={save}>
      {preview?<SheetHead title="폴더 설정" close={close}/>:<h2>폴더 설정</h2>}
      <p className={head.settingsSub}>{folder.title}</p>
      <fieldset className={styles.swatches}><legend>색</legend>{Object.entries(folderColors).map(([key,[label,tint]])=>
        <button key={key} type="button" aria-label={label} aria-pressed={color===key} onClick={()=>setColor(key)}><i style={{backgroundColor:tint}}/></button>)}</fieldset>
      <fieldset className={styles.swatches}><legend>아이콘</legend>{folderIcons.map(({key,name})=>
        <button type="button" key={key} aria-label={name} aria-pressed={icon===key} onClick={()=>setIcon(key)}><FolderIcon icon={key} color={color}/></button>)}</fieldset>
      <div className={styles.field}><label htmlFor={'folder-base-'+folder.id}>기준 날</label>
        <span className={head.dateRow}><input id={'folder-base-'+folder.id} type="date" value={end} data-folder-settings-base="" onChange={e=>setEnd(e.target.value)}/>
          {end && <button type="button" className={head.linkBtn} onClick={()=>setEnd('')}>비우기</button>}</span>
        <small className={head.hint} data-folder-settings-hint="">할 일에 정한 기준 날이 없을 때 폴더 목록의 남은 날(D-)을 이 날로 세요.</small></div>
      <label className={styles.field}><span><input type="checkbox" checked={pinned} onChange={e=>setPinned(e.target.checked)}/> 목록 맨 위에 고정</span></label>
      {failed && <p role="alert">폴더 설정을 저장하지 못했어요. 다시 눌러 주세요.</p>}
      <div className={head.foot}>
        <button type="button" className={head.ghost} onClick={close}>닫기</button>
        <button type="submit" className={head.primary} data-folder-settings-save="" disabled={saving || store.readOnly}>저장</button>
      </div>
    </form></div>;
}
/** Only the properties 폴더 설정 changed (the form shows defaults for empty values), so undo and merges stay narrow. */
export function folderSettingsPatch(original:Pick<TuFolder,'color'|'icon'|'end_date'|'pinned'>,next:{color:string;icon:string;end:string;pinned:boolean}):TuFolderPatch {
  const patch:TuFolderPatch={};
  if (next.color!==(original.color??'indigo')) patch.color=next.color;
  if (next.icon!==(original.icon??'folder')) patch.icon=next.icon;
  if (next.end!==(original.end_date??'')) patch.end_date=next.end||null;
  if (next.pinned!==!!original.pinned) patch.pinned=next.pinned;
  return patch;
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
    {folder?<label className={styles.field}>기준 날<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label>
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
