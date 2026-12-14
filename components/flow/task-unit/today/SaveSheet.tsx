'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { conflictHeading, openConflictItems } from '../../../../lib/flow/task-unit/compute/conflict-list';
import { submittedDetail } from '../../../../lib/flow/task-unit/compute/held-text';
import { activeHeldOps, heldRetryable, type TuHeldCommand, type TuSaveState, type TuStore, type TuWaitingNote } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict } from '../../../../lib/flow/task-unit/model/types';
import { noteDraft } from '../../../../lib/flow/task-unit/store/held-notes';
import { usePreview } from './preview-context';
import { saveLabel } from './SaveBadge';
import heldStyles from './SaveSheet.module.css';
import { SheetHead, SheetSection } from './SheetShell';
import styles from './TuToday.module.css';

type RecoveryView = typeof import('./HeldNoteRecovery')['default'];
const noNotes: readonly TuWaitingNote[] = [], noConflicts: readonly TuConflict[] = [];

/** next22 FIX 1c (Codex QA): refused repeat changes (repeat.split from 자세히) whose card shows 다시 시도, in order — of two
 *  cut from the same repeat only the newest (자세히 puts the whole screen in each). Other refused commands keep their own
 *  card's 다시 시도: this button does not resend them. */
export function heldToRetry(held: readonly TuHeldCommand[]): TuHeldCommand[] {
  const cut = (h: TuHeldCommand) => h.ops.find(op => op.kind === 'repeat.split')?.id;
  const open = held.filter(h => cut(h) && !noteDraft(h) && !h.source && h.reason !== 'legacy-note' && !h.previousEpoch && !h.superseded?.length && heldRetryable(h));
  return open.filter(h => !open.some(o => o !== h && cut(o) === cut(h) && held.indexOf(o) > held.indexOf(h)));
}
/** The app's 다시 보내기: refused changes that can go again first, then what waits on this device. */
export async function retryWaiting(store: Pick<TuStore, 'getHeld' | 'retryHeld' | 'retrySync'>): Promise<void> {
  let failed = false;
  for (const h of heldToRetry(store.getHeld())) {
    try { await store.retryHeld(h.cmdId); } catch { failed = true; }
  }
  await store.retrySync();
  if (failed) throw new Error('retry-held');
}
const descriptions: Record<TuSaveState, string> = {
  saved: '모든 변경 내용을 저장했습니다.', saving: '이 기기에서 바꾼 내용을 저장하고 있습니다.',
  offline: '연결이 돌아오면 이 기기에 남은 할 일을 보냅니다.', failed: '저장하지 못한 내용이 있습니다. 필요한 글을 복사해 보관할 수 있습니다.',
  conflict: '같은 칸을 두 기기에서 고쳤습니다. 고를 때까지 각 기기는 자기 값을 보여 줍니다. 아래에서 남길 값을 고르세요.',
  'memo-draft': '하루 메모에 쓰던 글이 있습니다. 메모 저장을 누르면 계정에 저장합니다.',
};
let cachedRecovery: RecoveryView | null = null;

export function SaveSheet({ store, open, setOpen, choose }: {
  store: TuStore; open: boolean; setOpen: (open: boolean) => void;
  /** 저장 믿음 (12/1): opens the 두 기기에서 고침 window for one open conflict. */
  choose?: (conflictId: string) => void;
}) {
  const status = useSyncExternalStore(store.subscribeStatus, store.getStatus, store.getStatus);
  const preview = usePreview();
  const held = useSyncExternalStore(store.subscribeStatus, store.getHeld, store.getHeld);
  const [Recovery, setRecovery] = useState<RecoveryView | null>(() => cachedRecovery);
  const needsRecovery = open && held.some(h => noteDraft(h) !== undefined);
  useEffect(() => {
    if (!needsRecovery || Recovery) return;
    let active = true;
    const load = () => void import('./HeldNoteRecovery').then(m => { cachedRecovery = m.default; if (active) setRecovery(() => m.default); }).catch(() => {});
    load(); window.addEventListener('online', load);
    return () => { active = false; window.removeEventListener('online', load); };
  }, [needsRecovery, Recovery]);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const readConflicts = () => choose ? store.getConflicts() : noConflicts;
  const conflicts = useSyncExternalStore(store.subscribe, readConflicts, readConflicts);
  const readWaiting = () => store.waitingNotes?.() ?? noNotes;
  const waitingNotes = useSyncExternalStore(store.subscribeStatus, readWaiting, readWaiting);
  const [manual, setManual] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);
  // A retry can be acknowledged while someone is editing the earlier card.
  // Keep their unsent text in the sheet when that card leaves the store.
  const [editorDrafts, setEditorDrafts] = useState<ReadonlyMap<string,string>>(() => new Map());
  const detachedDrafts = [...editorDrafts].filter(([id]) => !held.some(card => card.cmdId === id));
  const { label, count } = saveLabel(status);
  function rememberDraft(id: string, value: string | null) {
    setEditorDrafts(current => {
      if (current.get(id) === (value ?? undefined)) return current;
      const next = new Map(current);
      if (value === null) next.delete(id); else next.set(id, value);
      return next;
    });
  }
  function close() {
    if (detachedDrafts.length && !window.confirm('아직 저장하지 않은 글을 버리고 닫을까요?')) return;
    setOpen(false); setCopied(false); setRetryFailed(false); setDiscardFailed(false); setManual(null);
  }
  async function copy(text: string) {
    setCopied(false); setManual(null);
    try { await navigator.clipboard.writeText(text); setCopied(true); return true; }
    catch { setManual(text); return false; }
  }
  function contents(command: (typeof held)[number]) {
    if (command.source) return command.source.text;
    if (command.recoveryNote !== undefined) return command.recoveryNote;
    if (command.ops.length === 1 && command.ops[0].kind === 'note.put') return command.ops[0].values.note;
    return command.ops.map(op => {
      if (op.kind === 'task.put') return [op.row.title, op.row.memo].filter(Boolean).join('\n');
      if (op.kind === 'folder.put') return [op.row.title, op.row.memo].filter(Boolean).join('\n');
      if (op.kind === 'folder.set') {
        const current = store.getFolders().find(folder => folder.id === op.id);
        return [op.value.title ?? current?.title, op.value.memo].filter(Boolean).join('\n');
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
        : status.stopped === 'refused' ? '서버가 저장 요청을 거절해 자동 전송을 멈췄어요. 바꾼 내용은 이 기기에 남아 있어요.'
        : status.stopped ? '서버 연결 설정을 확인해야 합니다. 바꾼 내용은 이 기기에 있습니다. 설정을 고친 뒤 다시 보내세요.'
        : descriptions[status.state]}</p>
      {!!status.ongoingWaiting && <p data-tu-ongoing-waiting="">하는 중 변경 {status.ongoingWaiting}건은 이 기기에서 기다립니다. 보낼 수 있게 되면 순서대로 보냅니다.</p>}
      {!!status.unconfirmed && !status.stopped && <p role="status">{status.unconfirmed}건의 저장 결과를 확인하지 못했어요. 연결되면 다시 확인합니다.</p>}
      {choose && openConflictItems(conflicts, store.getTask, store.getFolders()).map(item => <div key={item.id} className={heldStyles.held} data-tu-conflict-item="">
        <strong>두 기기에서 고침</strong><p>{conflictHeading(item)}</p>
        <button type="button" disabled={store.readOnly} onClick={() => choose(item.id)}>남길 값 고르기</button>
      </div>)}
      {status.state !== 'saved' && waitingNotes.map(note => <div key={note.opId} className={heldStyles.held} data-tu-waiting-note="">
        <strong>기기에서 기다리는 기록</strong>
        <p>{noteLabel(note)} · {note.text}</p>
        <button type="button" onClick={() => void copy(note.text)}>글로 복사</button>
      </div>)}
      {store.getDayMemoDrafts().map(draft => <div key={draft.id} className={heldStyles.held}>
        <p>{draft.body || '빈 메모'}</p>
        <button type="button" onClick={() => void copy(draft.body)}>글로 복사</button>
        <button type="button" disabled={store.readOnly} onClick={() => {
          setRetryFailed(false); void store.saveDayMemoDraft(draft.id).catch(() => setRetryFailed(true));
        }}>메모 저장</button>
      </div>)}
      {held.map(command => {
        const draft = noteDraft(command);
        if (draft) {
          const oldest = held.find(h => h.copyBeforeDiscard && noteDraft(h)?.key === draft.key)?.cmdId === command.cmdId;
          if (Recovery) return <Recovery key={command.cmdId} store={store} command={command} text={draft.text} copy={copy} oldest={oldest} onDraftChange={rememberDraft} />;
          const op = command.ops[0];
          return <div key={command.cmdId} className={heldStyles.held} data-tu-held-note="">
            <div className={heldStyles.heldHead} data-tu-held-head=""><strong>저장 못 한 기록</strong>{'day' in op && <span className={heldStyles.heldDate}>{op.day}</span>}</div>
            {(op.kind === 'note.put' || op.kind === 'note.delete') && <div className={heldStyles.heldBlock} data-tu-held-block="saved"><strong className={heldStyles.heldLabel}>먼저 저장된 기록</strong><p className={heldStyles.heldSource}>{store.getSavedNote(op.target, op.id, op.day).text || '비어 있음'}</p></div>}
            <div className={heldStyles.heldBlock} data-tu-held-block="mine"><strong className={heldStyles.heldLabel}>내 글</strong><p className={heldStyles.heldSource}>{draft.text || '메모 지우기'}</p></div>
            <div className={heldStyles.heldActions}><button type="button" className={heldStyles.heldBtnSecondary} data-tu-held-btn="secondary" onClick={() => void copy(draft.text)}>글로 복사</button></div></div>;
        }
        const text = contents(command);
        const savedVersions = command.reason === 'exists' && !command.previousEpoch ? activeHeldOps(command).flatMap(op => {
          if (op.kind !== 'occ.put' || !('title_snapshot' in op.value || 'memo' in op.value)) return [];
          const row = occurrences.find(o => o.repeat_id === op.id && o.day === op.day && !o.deleted_at);
          if (!row) return [];
          return [{ id: op.opId, day: op.day, text: [...('title_snapshot' in op.value ? [row.title_snapshot] : []), ...('memo' in op.value ? [row.memo ?? ''] : [])].join('\n') }];
        }) : [];
        return <div key={command.cmdId} className={heldStyles.held}>
          {(command.reason === 'legacy-note' || command.ops.some(op => op.kind.startsWith('note.'))) && <strong>{command.ops[0].kind === 'note.undo' ? '되돌리지 못한 기록' : '저장 못 한 기록'}</strong>}
          {command.reason === 'folder-name' && <p>같은 이름의 폴더가 있습니다. 필요한 글을 복사해 보관하세요.</p>}
          {command.reason === 'move-rejected' && <p>날짜를 옮기지 못해 함께 바꾼 내용을 이 기기에 보관했어요.</p>}
          {command.source && <p>각 줄에 2,000자까지 남겼습니다. 아래에서 원문 전체를 복사할 수 있습니다.</p>}
          {savedVersions.map(v => <div key={v.id}><strong>{v.day} 먼저 저장된 내용</strong>
            <p className={heldStyles.heldSource}>{v.text || '비어 있음'}</p>
            <button type="button" onClick={() => void copy(v.text)}>먼저 저장된 글 복사</button></div>)}
          {savedVersions.length > 0 && <strong>이 기기에서 고친 내용</strong>}
          <p className={command.source ? heldStyles.heldSource : undefined}>{text || (savedVersions.length ? '비어 있음' : '글자 없이 바꾼 내용입니다.')}</p>
          {!command.source && !activeHeldOps(command).length && <p>이후에 저장한 내용이 화면에 표시됩니다.</p>}
          {!command.source && command.reason !== 'legacy-note' && !command.previousEpoch && !command.superseded?.length && heldRetryable(command) && <button type="button" disabled={store.readOnly}
            onClick={() => { setRetryFailed(false); void store.retryHeld(command.cmdId).catch(() => setRetryFailed(true)); }}>{savedVersions.length ? '이 기기 내용으로 저장' : '다시 시도'}</button>}
          <button type="button" onClick={() => void copy(text)}>글로 복사</button>
          <div className={heldStyles.heldDiscard}>
            <button type="button" disabled={store.readOnly} onClick={() => void discard(command)}>{savedVersions.length ? '먼저 저장된 내용 유지' : '이 변경 버리기'}</button>
          </div>
        </div>;
      })}
      {detachedDrafts.map(([id, text]) => <div key={id} className={heldStyles.held} data-tu-unsaved-note="">
        <strong>아직 저장하지 않은 글</strong>
        <p className={heldStyles.heldSource}>{text}</p>
        <div className={heldStyles.heldActions}>
          <button type="button" className={heldStyles.heldBtnSecondary} onClick={() => void copy(text)}>글로 복사</button>
          <button type="button" className={heldStyles.heldBtnSecondary} onClick={() => {
            if (window.confirm('편집하던 글을 버릴까요?')) {
              rememberDraft(id, null);
              if (manual === text) setManual(null);
            }
          }}>이 글 버리기</button>
        </div>
      </div>)}
      {(status.stopped || (status.state === 'failed' && (status.count === 0 || waitingNotes.length > 0 || held.some(h => store.heldNoteState?.(h.cmdId) === 'waiting') || heldToRetry(held).length > 0)) || status.state === 'offline') && <button type="button" data-tu-retry-all=""
        onClick={() => { setRetryFailed(false); void retryWaiting(store).catch(() => setRetryFailed(true)); }}>{status.stopped || waitingNotes.length > 0 || held.some(h => store.heldNoteState?.(h.cmdId) === 'waiting') ? '기다리는 변경 다시 보내기' : '다시 시도'}</button>}
      {status.state === 'failed' && status.count === 0 && <button type="button" onClick={() =>
        void copy(store.getTasks().filter(task => !task.deleted_at).map(task => [task.title, task.memo].filter(Boolean).join('\n')).join('\n'))
      }>글로 복사</button>}
      {retryFailed && <p role="status">다시 저장하지 못했습니다. 글을 복사해 보관해 주세요.</p>}
      {discardFailed && <p role="status">이 변경을 버리지 못했습니다.</p>}
      {copied && <p role="status">글을 복사했습니다.</p>}
      {manual !== null && <textarea aria-label="복사할 글" defaultValue={manual} readOnly autoFocus onFocus={event => event.currentTarget.select()} />}
      {!preview && <button type="button" onClick={close}>닫기</button>}
    </SheetSection>
  </div>;
}
