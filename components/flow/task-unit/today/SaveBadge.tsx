import { useEffect, useState, useSyncExternalStore } from 'react';
import { submittedDetail } from '../../../../lib/flow/task-unit/compute/held-text';
import { activeHeldOps, type TuSaveState, type TuStore, type TuWaitingNote } from '../../../../lib/flow/task-unit/model/store-port';
import styles from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
import { usePreview } from './preview-context';
import { SheetHead, SheetSection } from './SheetShell';
import {noteDraft} from '../../../../lib/flow/task-unit/store/held-notes';
import type { TuConflict } from '../../../../lib/flow/task-unit/model/types';
import { conflictHeading, openConflictItems } from '../../../../lib/flow/task-unit/compute/conflict-list';
type RecoveryView=typeof import('./HeldNoteRecovery')['default'];
const noNotes: readonly TuWaitingNote[] = [], noConflicts: readonly TuConflict[] = [];
const labels: Record<TuSaveState, string> = {saved:'저장됨',saving:'저장 중',offline:'연결 끊김',failed:'저장 못 함',conflict:'다른 기기에서 고침','memo-draft':'저장 안 한 하루 메모'};
const icons: Record<TuSaveState, string> = {saved:'✓',saving:'◷',offline:'↯',failed:'!',conflict:'⇄','memo-draft':'◷'};
const descriptions: Record<TuSaveState,string> = {
  saved:'모든 변경 내용을 저장했습니다.', saving:'이 기기에서 바꾼 내용을 저장하고 있습니다.',
  offline:'연결이 돌아오면 이 기기에 남은 할 일을 보냅니다.', failed:'저장하지 못한 내용이 있습니다. 필요한 글을 복사해 보관할 수 있습니다.',
  conflict:'같은 칸을 두 기기에서 고쳤습니다. 고를 때까지 각 기기는 자기 값을 보여 줍니다. 아래에서 남길 값을 고르세요.',
  'memo-draft':'하루 메모에 쓰던 글이 있습니다. 메모 저장을 누르면 계정에 저장합니다.',
};
let cachedRecovery: RecoveryView | null = null;
function saveLabel(status: ReturnType<TuStore['getStatus']>) {
  // '하는 중' 1단계: when only 하는 중 changes wait, say so (they go once 하는 중 can be sent).
  const ongoingOnly = !!status.ongoingWaiting && !status.unconfirmed && status.state === 'saving' && status.count <= status.ongoingWaiting;
  const label = status.unconfirmed && status.state==='saving' ? '저장 확인 못 함' : ongoingOnly ? '하는 중 변경 ' + status.ongoingWaiting + '건 대기' : labels[status.state];
  const count = status.count > 0 && status.state !== 'saved' && !ongoingOnly ? ' ' + status.count : '';
  return { label, count };
}
export function SaveSheet({store, open, setOpen, choose}: {store: TuStore; open: boolean; setOpen: (open: boolean) => void;
  /** 저장 믿음 (12/1): opens the 두 기기에서 고침 window for one open conflict. */
  choose?: (conflictId: string) => void}) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus, store.getStatus);
  const preview = usePreview();
  const held = useSyncExternalStore(store.subscribeStatus, store.getHeld, store.getHeld);
  const [Recovery,setRecovery]=useState<RecoveryView|null>(()=>cachedRecovery);
  const needsRecovery=open && held.some(h=>noteDraft(h)!==undefined);
  useEffect(()=>{
    if(!needsRecovery || Recovery)return;
    let active=true;
    const load=()=>void import('./HeldNoteRecovery').then(m=>{cachedRecovery=m.default;if(active)setRecovery(()=>m.default);}).catch(()=>{});
    load();window.addEventListener('online',load);
    return ()=>{active=false;window.removeEventListener('online',load);};
  },[needsRecovery,Recovery]);
  const occurrences=useSyncExternalStore(store.subscribe,store.getOccurrences,store.getOccurrences);
  const readConflicts=()=>choose?store.getConflicts():noConflicts;
  const conflicts=useSyncExternalStore(store.subscribe,readConflicts,readConflicts);
  const readWaiting=()=>store.waitingNotes?.() ?? noNotes;
  const waitingNotes=useSyncExternalStore(store.subscribeStatus,readWaiting,readWaiting);
  const [manual, setManual] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  const { label, count } = saveLabel(status);
  function close() { setOpen(false); setCopied(false); setRetryFailed(false); setDiscardFailed(false); setManual(null); }
  async function copy(text: string) {
    setCopied(false); setManual(null);
    try { await navigator.clipboard.writeText(text); setCopied(true); return true; }
    catch { setManual(text);return false; }
  }
  function contents(command: (typeof held)[number]) {
    if (command.source) return command.source.text;
    if (command.recoveryNote !== undefined) return command.recoveryNote;
    if (command.ops.length === 1 && command.ops[0].kind === 'note.put') return command.ops[0].values.note;
    return command.ops.map(op => {
      if (op.kind === 'task.put') return [op.row.title,op.row.memo].filter(Boolean).join('\n');
      if (op.kind === 'folder.put') return [op.row.title,op.row.memo].filter(Boolean).join('\n');
      if (op.kind === 'folder.set') {
        const current=store.getFolders().find(folder=>folder.id===op.id);
        return [op.value.title??current?.title,op.value.memo].filter(Boolean).join('\n');
      }
      if (op.kind === 'task.set' && op.group === 'title') return op.value.title;
      if (op.kind === 'task.set' && op.group === 'memo') return op.value.memo ?? '';
      return submittedDetail(op) ?? store.getTask(op.id)?.title ?? '';
    }).filter(Boolean).join('\n');
  }
  function noteLabel(note: TuWaitingNote) {
    const title = note.target === 'task' ? store.getTask(note.id)?.title : store.getRepeats().find(r => r.id === note.id)?.title;
    return Number(note.day.slice(5, 7)) + '/' + Number(note.day.slice(8, 10)) + (title?.trim() ? ' “' + title.trim() + '”' : '');
  }
  async function discard(command: (typeof held)[number]) {
    const question = command.source
      ? '보관한 원문을 버릴까요? 버리면 한도를 넘긴 글을 복구할 수 없습니다.'
      : '이 변경을 버릴까요? 버리면 복구할 수 없습니다.';
    if (!window.confirm(question)) return;
    setDiscardFailed(false);
    try { await store.discardHeld(command.cmdId); }
    catch { setDiscardFailed(true); }
  }
  if (!open) return null;
  return <div className={styles.overlay} onClick={close} data-tu-save-sheet="" data-v4-scrim={preview ? '' : undefined}>
      <SheetSection close={close} className={styles.sheet} role="dialog" aria-modal="true" aria-label="저장 상태" data-v4-sheet={preview ? 'box' : undefined} onClick={event => event.stopPropagation()}>
        {preview ? <SheetHead title={<>{label}{count}</>} close={close} /> : <h2>{label}{count}</h2>}<p>{status.stopped === 'invalid' ? '서버가 한 묶음을 받지 못해 전송을 멈췄습니다. 그 묶음은 아래에 보관했고, 나머지 변경은 이 기기에서 기다립니다.'
          : status.stopped ? '서버 연결 설정을 확인해야 합니다. 바꾼 내용은 이 기기에 있습니다. 설정을 고친 뒤 다시 보내세요.'
          : descriptions[status.state]}</p>
        {!!status.ongoingWaiting && <p data-tu-ongoing-waiting="">하는 중 변경 {status.ongoingWaiting}건은 이 기기에서 기다립니다. 보낼 수 있게 되면 순서대로 보냅니다.</p>}
        {!!status.unconfirmed && <p role="status">{status.unconfirmed}건의 저장 결과를 확인하지 못했어요. 연결되면 다시 확인합니다.</p>}
        {choose && openConflictItems(conflicts,store.getTask,store.getFolders()).map(item=><div key={item.id} className={styles.held} data-tu-conflict-item="">
          <strong>두 기기에서 고침</strong><p>{conflictHeading(item)}</p>
          <button type="button" disabled={store.readOnly} onClick={()=>choose(item.id)}>남길 값 고르기</button>
        </div>)}
        {status.state!=='saved' && waitingNotes.map(note=><div key={note.opId} className={styles.held} data-tu-waiting-note="">
          <strong>기기에서 기다리는 기록</strong>
          <p>{noteLabel(note)} · {note.text}</p>
          <button type="button" onClick={()=>void copy(note.text)}>글로 복사</button>
        </div>)}
        {store.getDayMemoDrafts().map(draft=><div key={draft.id} className={styles.held}>
          <p>{draft.body || '빈 메모'}</p>
          <button type="button" onClick={()=>void copy(draft.body)}>글로 복사</button>
          <button type="button" disabled={store.readOnly} onClick={()=>{
            setRetryFailed(false);void store.saveDayMemoDraft(draft.id).catch(()=>setRetryFailed(true));
          }}>메모 저장</button>
        </div>)}
        {held.map(command => {
          const draft=noteDraft(command);
          if(draft){
            const oldest=held.find(h=>h.copyBeforeDiscard && noteDraft(h)?.key===draft.key)?.cmdId===command.cmdId;
            if(Recovery)return <Recovery key={command.cmdId} store={store} command={command} text={draft.text} copy={copy} oldest={oldest}/>;
            const op=command.ops[0];
            return <div key={command.cmdId} className={styles.held} data-tu-held-note="">
              <div className={styles.heldHead} data-tu-held-head=""><strong>저장 못 한 기록</strong>{'day' in op && <span className={styles.heldDate}>{op.day}</span>}</div>
              {(op.kind==='note.put'||op.kind==='note.delete') && <div className={styles.heldBlock} data-tu-held-block="saved"><strong className={styles.heldLabel}>먼저 저장된 기록</strong><p className={styles.heldSource}>{store.getSavedNote(op.target,op.id,op.day).text||'비어 있음'}</p></div>}
              <div className={styles.heldBlock} data-tu-held-block="mine"><strong className={styles.heldLabel}>내 글</strong><p className={styles.heldSource}>{draft.text||'메모 지우기'}</p></div>
              <div className={styles.heldActions}><button type="button" className={styles.heldBtnSecondary} data-tu-held-btn="secondary" onClick={()=>void copy(draft.text)}>글로 복사</button></div></div>;
          }
          const text = contents(command);
          const savedVersions=command.reason==='exists' && !command.previousEpoch?activeHeldOps(command).flatMap(op=>{
            if(op.kind!=='occ.put' || !('title_snapshot' in op.value || 'memo' in op.value))return [];
            const row=occurrences.find(o=>o.repeat_id===op.id && o.day===op.day && !o.deleted_at);
            if(!row)return [];
            return [{id:op.opId,day:op.day,text:[...('title_snapshot' in op.value?[row.title_snapshot]:[]),...('memo' in op.value?[row.memo??'']:[])].join('\n')}];
          }):[];
          return <div key={command.cmdId} className={styles.held}>
            {(command.reason==='legacy-note' || command.ops.some(op=>op.kind.startsWith('note.'))) && <strong>{command.ops[0].kind==='note.undo' ? '되돌리지 못한 기록' : '저장 못 한 기록'}</strong>}
            {command.reason==='folder-name' && <p>같은 이름의 폴더가 있습니다. 필요한 글을 복사해 보관하세요.</p>}
            {command.source && <p>각 줄에 2,000자까지 남겼습니다. 아래에서 원문 전체를 복사할 수 있습니다.</p>}
            {savedVersions.map(v=><div key={v.id}><strong>{v.day} 먼저 저장된 내용</strong>
              <p className={styles.heldSource}>{v.text || '비어 있음'}</p>
              <button type="button" onClick={()=>void copy(v.text)}>먼저 저장된 글 복사</button></div>)}
            {savedVersions.length>0 && <strong>이 기기에서 고친 내용</strong>}
            <p className={command.source ? styles.heldSource : undefined}>{text || (savedVersions.length?'비어 있음':'글자 없이 바꾼 내용입니다.')}</p>
            {!command.source && !activeHeldOps(command).length && <p>이후에 저장한 내용이 화면에 표시됩니다.</p>}
            {!command.source && command.reason!=='legacy-note' && !command.previousEpoch && !command.superseded?.length && <button type="button" disabled={store.readOnly}
              onClick={() => { setRetryFailed(false); void store.retryHeld(command.cmdId).catch(() => setRetryFailed(true)); }}>{savedVersions.length?'이 기기 내용으로 저장':'다시 시도'}</button>}
            <button type="button" onClick={() => void copy(text)}>글로 복사</button>
            <div className={styles.heldDiscard}>
              <button type="button" disabled={store.readOnly} onClick={() => void discard(command)}>{savedVersions.length?'먼저 저장된 내용 유지':'이 변경 버리기'}</button>
            </div>
          </div>;
        })}
        {(status.stopped || (status.state === 'failed' && (status.count === 0 || waitingNotes.length > 0 || held.some(h => store.heldNoteState?.(h.cmdId) === 'waiting'))) || status.state === 'offline') && <button type="button"
          onClick={() => { setRetryFailed(false); void store.retrySync().catch(() => setRetryFailed(true)); }}>{status.stopped || waitingNotes.length > 0 || held.some(h => store.heldNoteState?.(h.cmdId) === 'waiting') ? '기다리는 변경 다시 보내기' : '다시 시도'}</button>}
        {status.state === 'failed' && status.count === 0 && <button type="button" onClick={() =>
          void copy(store.getTasks().filter(task => !task.deleted_at).map(task => [task.title,task.memo].filter(Boolean).join('\n')).join('\n'))
        }>글로 복사</button>}
        {retryFailed && <p role="status">다시 저장하지 못했습니다. 글을 복사해 보관해 주세요.</p>}
        {discardFailed && <p role="status">이 변경을 버리지 못했습니다.</p>}
        {copied && <p role="status">글을 복사했습니다.</p>}
        {manual !== null && <textarea aria-label="복사할 글" defaultValue={manual} readOnly autoFocus onFocus={event => event.currentTarget.select()} />}
        {!preview && <button type="button" onClick={close}>닫기</button>}
      </SheetSection>
    </div>;
}
export function SaveBadge({store, open, setOpen, choose, inlineSheet = true}: {store: TuStore; open: boolean; setOpen: (open: boolean) => void;
  /** 저장 믿음 (12/1): opens the 두 기기에서 고침 window for one open conflict. */
  choose?: (conflictId: string) => void;
  inlineSheet?: boolean}) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus, store.getStatus);
  const preview = usePreview();
  const held = useSyncExternalStore(store.subscribeStatus, store.getHeld, store.getHeld);
  const { label, count } = saveLabel(status);
  return <>
    <button type="button" data-tu-status={status.state} aria-label={label + count} onClick={() => setOpen(true)}>
      <span aria-hidden="true">{preview && status.state === 'saved' ? <svg className={v4.svIcon} viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.2l2.5 2.5 5-5.2"/></svg> : icons[status.state]}</span> <span className={styles.statusText}>{label}</span>{count}
    </button>
    {held.some(command => command.source) && <div className={styles.recoveryNotice}>
      <span role="status">2,000자를 넘긴 줄의 원문을 보관했습니다.</span>
      <button type="button" onClick={() => setOpen(true)}>원문 보기</button>
    </div>}
    {inlineSheet && open && <SaveSheet store={store} open={open} setOpen={setOpen} choose={choose} />}
  </>;
}
