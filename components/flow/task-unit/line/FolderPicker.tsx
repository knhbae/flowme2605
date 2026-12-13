'use client';
// 폴더 고르기 v1 (12/1, 사용자 "시안 좋네"): one part for every place a folder is chosen — the 칩 줄 (기본값 ✓ · 최근 3 ·
// 폴더 없음 · 찾기…) and the 찾기 창 (one field finds a folder or names a new one; 최근 5 and 전체 in 폴더 탭 order while
// empty; ↑↓ Enter Esc). Plan planning/20261117-talk/FOLDER-PICKER-v1.md, mockup style-mockup/folder-picker-v1.html; rules in
// lib/flow/task-unit/compute/folder-picker.ts. Preview accounts only: every place that uses it is already in a lazy part
// (LineV21, the today-v4 parts), and MoveSheet reaches it through v4Part, so the first load of /alpha does not grow (G-02).
// A Korean composition's Enter and Esc never act (isComposing, keyCode 229, and an Esc right after it ended); the phone does
// not raise the keyboard when the 찾기 창 opens (the 최근 chips would be covered), a wide screen focuses the field.
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import {
  chipOrder, cleanFolderName, createdText, FIND_RECENT, findRows, firstRow, FOLDER_FIND, FOLDER_FIND_PLACEHOLDER, FOLDER_NONE,
  folderLastUsed, imeHoldsKey, moveRow, newFolderPut, newFolderTarget, recentFolders, type FindRow, type PickerTask,
} from '../../../../lib/flow/task-unit/compute/folder-picker';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { folderColors } from '../folders/FolderIcon';
import { snack } from '../today/preview-context';
import { useSheetClose } from '../today/SheetShell';
import s from './FolderPicker.module.css';

const NONE_COLOR = 'var(--fc-slate, #5f6470)';
export function folderColorOf(folders: readonly TuFolder[], id: string | null): string {
  const f = id ? folders.find(row => row.id === id && !row.deleted_at) : undefined;
  return f ? (folderColors[f.color ?? 'indigo'] ?? folderColors.indigo)[1] : NONE_COLOR;
}
const isWide = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 700px)').matches;
const fc = (color: string) => ({ '--fc': color }) as CSSProperties;
const hold = (event: SyntheticEvent) => event.preventDefault();
/** A folder's 8px dot; 폴더 없음 is the same dot, an empty circle (자세히·옮기기 v1 9, 사용자 12/1 "폴더 없음 … 디자인이 살짝 달라서"). */
function Dot({ none }: { none: boolean }) {
  return <span className={s.dot + (none ? ' ' + s.none : '')} aria-hidden="true" data-folder-dot={none ? 'none' : undefined} />;
}

/** The same dot as the choices, including the empty ring for 폴더 없음. */
export function FolderDestination({ folders, id, title }: { folders: readonly TuFolder[]; id: string | null; title: string | null }) {
  return <span className={s.destination} style={fc(folderColorOf(folders, id))}>
    <Dot none={!title} />
    {!title && <span aria-hidden="true">📁</span>}
    <span data-folder-destination="">{title ?? FOLDER_NONE}</span>
  </span>;
}

/** The 칩 줄's order for a default: made once when the row opens (the chips do not move while they are pressed). */
export function chipsFor(folders: readonly TuFolder[], tasks: readonly PickerTask[], def: string | null, opts: { noSource?: boolean } = {}): (string | null)[] {
  return chipOrder(def, recentFolders(folders, folderLastUsed(tasks), { limit: 3, skip: def, noSource: opts.noSource }));
}

/**
 * 칩 줄 (1단계): [기본값 ✓] [최근 1–3] [폴더 없음] [찾기…] in one row that scrolls sideways. ←→ move between chips; a letter
 * typed on a chip opens the 찾기 창 with it. `keepFocus`: a press on a folder chip does not take the focus (the line, its
 * keyboard and the Korean composition stay); 찾기… always does (on a phone the keyboard goes down for the 최근 chips).
 */
export function FolderChipRow({ folders, order, value, choose, find, keepFocus = false, label = '폴더', className, band = false }: {
  folders: readonly TuFolder[]; order: readonly (string | null)[]; value: string | null | undefined;
  choose: (id: string | null) => void; find: (seed: string) => void; keepFocus?: boolean; label?: string; className?: string;
  /** 자세히·옮기기 v1 (9): the band right above the keyboard (the write line's board): 32px chips that fit its one row. */
  band?: boolean;
}) {
  const live = order.filter(id => id === null || folders.some(f => f.id === id && !f.deleted_at));
  const press = keepFocus ? { onPointerDown: hold, onMouseDown: hold } : {};
  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const chip = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('button') : null;
    if (!chip) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')], at = all.indexOf(chip);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      all[(at + (event.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]?.focus();
    } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      find(event.key);
    }
  };
  return <div role="group" aria-label={label} className={s.chips + (band ? ' ' + s.band : '') + (className ? ' ' + className : '')} data-folder-chips=""
    data-folder-band={band ? '' : undefined} onKeyDown={keyDown}>
    {live.map(id => <button key={id ?? ''} type="button" className={s.chip} data-folder-chip={id ?? ''} aria-pressed={id === value}
      style={fc(folderColorOf(folders, id))} {...press} onClick={() => choose(id)}>
      <Dot none={id === null} />{id ? folders.find(f => f.id === id)?.title ?? '' : FOLDER_NONE}</button>)}
    <button type="button" className={s.chip + ' ' + s.findChip} data-folder-find="" onClick={() => find('')}>{FOLDER_FIND}</button>
  </div>;
}

export type FolderMade = { opId: string; title: string };
export type FolderFindProps = {
  folders: readonly TuFolder[]; tasks: readonly PickerTask[];
  /** The folder shown with ✓ (undefined: none). */
  value?: string | null;
  title: string; sub?: string;
  /** 폴더 없음 among the rows (고르기 막대: only when every chosen line is a top task). */
  allowNone?: boolean;
  /** Imported Flow folders are left out (고르기 막대 '폴더로'). */
  noSource?: boolean;
  /** 'overlay': the phone's sheet, a wide screen's 360px window (under `anchor` when given). 'inline': inside a host that is
   * already a sheet or popup (the write line's board, the date head's popup). */
  mode?: 'overlay' | 'inline';
  anchor?: HTMLElement | null;
  /** Text already typed (a letter typed on a chip). */
  seed?: string;
  /** Default: a wide screen focuses the field, a phone does not. */
  autoFocus?: boolean;
  /** Makes a new folder with the existing folder.put; without it there is no new-folder row. */
  store?: TuStore | null;
  pick: (id: string | null, made?: FolderMade) => void;
  close: () => void;
  back?: () => void;
  /** A new folder's 4-second notice: by default 되돌리기 undoes the folder.put; a function runs first (the write line moves
   * its line out of the folder before it goes) and may return what runs once the undo has landed (next14d 5: the line being
   * written takes focus back); false: the notice only (the host takes the folder back itself). */
  undoMade?: ((id: string) => void | (() => void)) | false;
  onComposingChange?: (composing: boolean) => void;
};
/** 찾기 창 (2단계). */
export function FolderFind(props: FolderFindProps) {
  const { folders, tasks, value, title, sub, allowNone = true, noSource, mode = 'overlay', anchor, store, pick, close, back } = props;
  const [query, setQuery] = useState(props.seed ?? '');
  const [showClosed, setShowClosed] = useState(false);
  /** A new folder that could not be saved: the window stays with what was typed (Codex 12/1 FIX 3). */
  const [failed, setFailed] = useState('');
  const [wide] = useState(isWide);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), box = useRef<HTMLElement>(null);
  // Parts rules v1.3 (2-1): Esc from anywhere in the sheet (the field already answers it), the scrim, ✕, a swipe down on the head.
  useSheetClose(close, box, { escape: mode !== 'inline' });
  const composing = useRef(false), endedAt = useRef(-1e9), sent = useRef(false);
  const listId = useId();
  const lastUsed = useMemo(() => folderLastUsed(tasks), [tasks]);
  const typed = cleanFolderName(query);
  const canMake = !!store && !store.readOnly;
  const rows = useMemo(() => findRows(folders, lastUsed, query, { showClosed, allowNone, allowCreate: canMake, noSource }),
    [folders, lastUsed, query, showClosed, allowNone, canMake, noSource]);
  const [hi, setHi] = useState(() => firstRow(rows, value, !!typed));
  const at = Math.max(0, Math.min(rows.length - 1, hi));
  const recent = useMemo(() => recentFolders(folders, lastUsed, { limit: FIND_RECENT, noSource }), [folders, lastUsed, noSource]);
  const [place, setPlace] = useState<CSSProperties | undefined>(undefined);

  useLayoutEffect(() => {
    if (props.autoFocus ?? wide) {
      const el = field.current;
      el?.focus({ preventScroll: true });
      if (el && props.seed) el.setSelectionRange(el.value.length, el.value.length);
    }
    // A wide screen's window sits right under what opened it (or above, when there is no room), on screen.
    if (mode !== 'overlay' || !wide || !anchor || typeof anchor.getBoundingClientRect !== 'function') return;
    const r = anchor.getBoundingClientRect(), w = 360, h = Math.min(420, window.innerHeight - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const top = r.bottom + 6 + h <= window.innerHeight - 8 ? r.bottom + 6 : Math.max(8, r.top - 6 - h);
    setPlace({ left, top, maxHeight: h });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[data-hi]');
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [at, rows]);

  /**
   * 새 폴더: the same name picks that folder only when this place may take it (an imported Flow folder on the 고르기 막대 is
   * neither picked nor made again, Codex 12/1 FIX 1). The folder.put is saved first; only then the notice shows and the new
   * folder is passed on — a failed save keeps the window and the typed name for another try (FIX 3).
   */
  async function make(rawName: string) {
    const name = cleanFolderName(rawName);
    if (!name || !store || store.readOnly || sent.current) return;
    const live = store.getFolders();
    const target = newFolderTarget(live, name, { noSource });
    if (target.kind === 'existing') { pick(target.id); return; }
    if (target.kind !== 'new') return;
    sent.current = true;
    setFailed('');
    const op = newFolderPut(live.filter(f => !f.deleted_at), name, store.deviceId);
    try { await store.commitOps([op]); } catch {
      sent.current = false;
      setFailed('저장하지 못했어요. 다시 해 주세요.');
      return;
    }
    const undoMade = props.undoMade;
    const text = createdText(op.row.title);
    // 저장 믿음 (12/1): the notice waits for the server on the new folder; a refused one offers 저장 상태, not 되돌리기.
    snack(undoMade === false ? { text, duration: 4000, track: [op.id] }
      : undoMade ? { text, duration: 4000, track: [op.id], action: { label: '되돌리기', run: () => {
        const after = undoMade(op.id), back = () => { if (after) after(); };
        void store.undo({ firstOpId: op.opId }).then(back, back);
      } } }
      : { text, duration: 4000, undo: { firstOpId: op.opId } });
    pick(op.id, { opId: op.opId, title: op.row.title });
  }
  function run(i: number) {
    const row: FindRow | undefined = rows[i];
    if (!row) return;
    if (row.kind === 'none') pick(null);
    else if (row.kind === 'folder') pick(row.id);
    else if (row.kind === 'closed-toggle') setShowClosed(!showClosed);
    // The name is read from the field itself: a composition's last syllable reaches it just before.
    else if (row.kind === 'new') void make(field.current?.value ?? row.name);
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (imeHoldsKey(event, composing.current, endedAt.current, Date.now())) {
      if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
      return;
    }
    const next = moveRow(at, event.key, rows.length);
    if (next !== null) { event.preventDefault(); setHi(next); return; }
    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); run(at); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  };
  const composingTo = (on: boolean) => { composing.current = on; props.onComposingChange?.(on); };

  const nameOf = (id: string) => folders.find(f => f.id === id)?.title ?? '';
  const mark = (text: string): ReactNode => {
    const i = typed ? text.toLowerCase().indexOf(typed.toLowerCase()) : -1;
    return i < 0 ? text : <>{text.slice(0, i)}<mark>{text.slice(i, i + typed.length)}</mark>{text.slice(i + typed.length)}</>;
  };
  const rowView = (row: FindRow, i: number) => {
    const on = i === at, k = row.kind + (row.kind === 'folder' ? row.id : row.kind === 'new' ? row.name : '');
    const base = { type: 'button' as const, id: listId + '-' + i, onMouseDown: hold, onClick: () => run(i), 'data-hi': on ? '' : undefined };
    if (row.kind === 'closed-toggle') return <button key={k} {...base} className={s.row + ' ' + s.tog} aria-expanded={row.open} data-folder-closed-toggle="">
      끝낸 폴더 {row.count} {row.open ? '▴' : '▾'}</button>;
    if (row.kind === 'new') return <button key={k} {...base} role="option" aria-selected={on} className={s.row + ' ' + s.newRow} data-folder-new="">
      + ‘{row.name}’ 새 폴더</button>;
    if (row.kind === 'taken') return <p key={k} className={s.empty} data-folder-taken="">‘{row.name}’ 폴더는 여기서 고를 수 없어요</p>;
    const id = row.kind === 'folder' ? row.id : null, cur = id === value;
    const parent = row.kind === 'folder' && row.path ? row.path.slice(0, row.path.length - nameOf(row.id).length) : '';
    const fullTitle = id ? (parent ? parent + nameOf(id) : nameOf(id)) : FOLDER_NONE;
    return <button key={k} {...base} role="option" aria-selected={on} className={s.row + (cur ? ' ' + s.cur : '') + (row.kind === 'folder' && row.depth ? ' ' + s.sub1 : '')}
      data-folder-row={id ?? ''} style={fc(folderColorOf(folders, id))}>
      <Dot none={id === null} /><span className={s.nm} title={fullTitle}>{parent && <span className={s.path}>{parent}</span>}{id ? mark(nameOf(id)) : FOLDER_NONE}</span>
      {row.kind === 'folder' && row.pinned && !typed && <span className={s.tag} aria-label="고정">📌</span>}
      {row.kind === 'folder' && row.closed && <span className={s.tag}>끝냄</span>}
      {cur && <span className={s.ok} aria-label="지금 폴더">✓</span>}</button>;
  };

  const body = <div className={s.find} data-folder-find-panel="">
    <div className={s.head}>
      {back && <button type="button" className={s.icon} aria-label="뒤로" onClick={back}>‹</button>}
      <h3>{title}</h3>
      <button type="button" className={s.icon} aria-label="닫기" onClick={close}>✕</button>
    </div>
    {sub && <p className={s.note}>{sub}</p>}
    {failed && <p className={s.fail} role="alert" data-folder-failed="">{failed}</p>}
    <label className={s.q}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m20 20-4.5-4.5" /></svg>
      <input ref={field} value={query} placeholder={FOLDER_FIND_PLACEHOLDER} aria-label="폴더 찾기 또는 새 폴더 이름" maxLength={100}
        autoComplete="off" enterKeyHint="done" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={rows.length ? listId + '-' + at : undefined}
        // 거르기는 조합 중에도 보이는 글자로 합니다; a choice waits for the composition to end.
        onChange={event => { sent.current = false; setFailed(''); setQuery(event.target.value); setHi(0); }}
        onCompositionStart={() => composingTo(true)}
        onCompositionEnd={event => { composingTo(false); endedAt.current = Date.now(); setQuery(event.currentTarget.value); }}
        onBlur={() => { if (composing.current) composingTo(false); }}
        onKeyDown={keyDown} />
    </label>
    {/* 자세히·옮기기 v1 (9): 최근 and 모든 폴더 are the same rows on the sheet's one background (no chip layer on it);
        최근 = the folders written in last, then 폴더 없음. */}
    {!typed && (allowNone || recent.length > 0) && <>
      <div className={s.sec}>최근</div>
      <div className={s.recent} role="group" aria-label="최근 폴더">
        {[...recent, ...(allowNone ? [null] : [])].map(id => <button key={id ?? ''} type="button" className={s.row + (id === value ? ' ' + s.cur : '')}
          data-folder-recent={id ?? ''} aria-pressed={id === value} style={fc(folderColorOf(folders, id))} onMouseDown={hold} onClick={() => pick(id)}>
          <Dot none={id === null} /><span className={s.nm} title={id ? nameOf(id) : FOLDER_NONE}>{id ? nameOf(id) : FOLDER_NONE}</span>
          {id === value && <span className={s.ok} aria-label="지금 폴더">✓</span>}</button>)}
      </div>
      <div className={s.sec}>모든 폴더</div>
    </>}
    <div ref={list} className={s.rows} role="listbox" id={listId} aria-label="폴더">
      {rows.map(rowView)}
      {!rows.length && <p className={s.empty}>맞는 폴더가 없습니다</p>}
    </div>
    {wide && <div className={s.keys} aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> 이동 · <kbd>Enter</kbd> 고르기 · <kbd>Esc</kbd> 닫기 · 초성 찾기(ㅇㄷ)</div>}
  </div>;
  if (mode === 'inline') return body;
  return <div className={s.scrim + (wide ? ' ' + s.clear : '')} data-folder-find-layer="" onClick={close}>
    <section ref={box} role="dialog" aria-modal="true" aria-label={title} className={s.sheet + (wide ? ' ' + s.pop : '')} data-v4-sheet="find"
      style={place} onClick={event => event.stopPropagation()}>
      {!wide && <div className={s.grab} aria-hidden="true" />}
      {body}
    </section>
  </div>;
}

/**
 * 칩 줄 + 찾기 창 together, for a place that only needs a folder chosen (옮기기 시트 '다른 폴더로'): the chips, and the 찾기 창
 * over them when 찾기… is pressed.
 */
export function FolderChooser({ store, folders, tasks, value, def, choose, title, label }: {
  store: TuStore; folders: readonly TuFolder[]; tasks: readonly PickerTask[]; value: string | null | undefined; def: string | null;
  choose: (id: string | null) => void; title: string; label?: string;
}) {
  const [order, setOrder] = useState(() => chipsFor(folders, tasks, def));
  const [finding, setFinding] = useState<{ seed: string; anchor: HTMLElement | null } | null>(null);
  const row = useRef<HTMLDivElement>(null);
  return <div ref={row} data-folder-chooser="">
    <FolderChipRow folders={folders} order={order} value={value} label={label} choose={choose}
      find={seed => setFinding({ seed, anchor: row.current })} />
    {finding && <FolderFind folders={folders} tasks={tasks} value={value} title={title} store={store} seed={finding.seed} anchor={finding.anchor}
      close={() => setFinding(null)}
      pick={id => { setOrder(o => (o.includes(id) ? o : [o[0] ?? null, id, ...o.slice(1)])); setFinding(null); choose(id); }} />}
  </div>;
}
