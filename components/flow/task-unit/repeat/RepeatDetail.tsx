'use client';
// repeat-edit v1.1 (preview accounts only, loaded via v4-parts):
// 반복 자세히 (same layout as normal TaskDetail: 제목 · 반복 · 시간 · 끝 · 폴더 · 하위 할 일 · 반복 메모 · 알림 · 그만두기/지우기)
// + RepeatDetailHost (listens for OPEN_REPEAT_DETAIL_EVENT and watches stale-base repeat.split conflicts).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { isTuDate, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { clipTuText, TU_MEMO_LIMIT, TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuRepeatDraft, TuRepeatEnd, TuRepeatRule } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { getDraft, remainingEnd } from '../../../../lib/flow/task-unit/repeat/commands';
import { periodStartLabel, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import {
  activeSeriesFor, buildDeleteRepeatOp, buildRepeatSplitOp, buildStopSeriesOp, detailApplyNote,
  getWatchedPromoteSplits, handleHeldPromoteConflicts, isPastRule, isStalePromoteRepeat,
  PROMOTE_APPLIED_NOTICE, PROMOTE_CONFLICT_ACTION, PROMOTE_CONFLICT_NOTICE, subscribePromoteWatch,
  watchPromoteSplit,
} from '../../../../lib/flow/task-unit/repeat/edit-model';
import { OPEN_REPEAT_DETAIL_EVENT, openRepeatDetail, snack, type RepeatDetailTarget } from '../today/preview-context';
import { weekdays } from './RuleEditor';
import s from './RepeatEdit.module.css';

const weeks = ['첫째', '둘째', '셋째', '넷째', '다섯째', '마지막'];
const frequencies = [['daily', '매일'], ['weekdays', '평일'], ['weekly', '매주'], ['monthly', '매달'], ['yearly', '매년']] as const;

function endSummary(ends: TuRepeatEnd): string {
  if (ends.kind === 'none') return '없음';
  if (ends.kind === 'until') return `${ends.date}까지`;
  return `${ends.count}번`;
}

export function RepeatDetail({ store, repeatId, day, today, close }: {
  store: TuStore;
  repeatId: string;
  day: string;
  today: string;
  close: () => void;
}) {
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);

  const baseRepeat = repeats.find(r => r.id === repeatId);
  const series = useMemo(
    () => (baseRepeat ? activeSeriesFor(baseRepeat, repeats, occurrences, day) : undefined),
    [baseRepeat, repeats, occurrences, day],
  );
  const effectiveDay = series && day < series.start_date ? series.start_date : day;
  const pastRule = series ? isPastRule(series, effectiveDay) : true;

  // Snapshot initial values when opened so base seq and drafts stay stable while editing.
  const openedRef = useRef<{ seriesId: string; baseSeq: number } | null>(null);
  if (!openedRef.current && series) {
    openedRef.current = { seriesId: series.id, baseSeq: series.seq };
  }

  const initialDraft = useMemo(
    () => (series ? { ...getDraft(series), start_date: effectiveDay, ends: remainingEnd(series, effectiveDay) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series?.id],
  );

  const [title, setTitle] = useState(initialDraft?.title ?? '');
  const [rule, setRule] = useState<TuRepeatRule>(initialDraft?.rule ?? { freq: 'daily' });
  const [start, setStart] = useState(initialDraft?.start_date ?? effectiveDay);
  const [time, setTime] = useState(initialDraft?.time?.slice(0, 5) ?? '');
  const [ends, setEnds] = useState<TuRepeatEnd>(initialDraft?.ends ?? { kind: 'none' });
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folder_id ?? null);
  const [items, setItems] = useState<{ id: string; title: string }[]>(initialDraft?.checklist ?? []);
  const [memo, setMemo] = useState(initialDraft?.memo ?? '');
  const [notifyOff, setNotifyOff] = useState(initialDraft?.notify_off ?? false);

  const [openSec, setOpenSec] = useState<'rule' | 'time' | 'ends' | 'folder' | null>(null);
  const [confirmDanger, setConfirmDanger] = useState<'stop' | 'delete' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !busy) {
        if (confirmDanger) setConfirmDanger(null);
        else close();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [busy, confirmDanger, close]);

  const liveFolders = useMemo(
    () => folders.filter(f => !f.deleted_at).sort(compareOrder),
    [folders],
  );
  const selectedFolder = folderId ? liveFolders.find(f => f.id === folderId) : null;

  if (!series || series.deleted_at) {
    return (
      <div className={s.detailScrim} onClick={close}>
        <section className={s.detailSheet} role="dialog" aria-modal="true" aria-label="반복 자세히" data-v4-repeat-detail="" onClick={e => e.stopPropagation()}>
          <div className={s.detailHead}>
            <h2>반복 자세히</h2>
            <button type="button" className={s.detailHeadBtn} onClick={close}>닫기</button>
          </div>
          <div className={s.detailBody}>
            <p className={s.confirmText}>이 반복은 지워졌습니다.</p>
          </div>
        </section>
      </div>
    );
  }

  const currentDay = isTuDate(start) ? start : effectiveDay;
  const monthMode = rule.period_only ? 'period' : rule.nth ? 'nth' : 'day';
  const disabled = store.readOnly || busy || pastRule;

  function pickFrequency(freq: TuRepeatRule['freq']) {
    const n = Number(currentDay.slice(8));
    setRule(
      freq === 'weekly'
        ? { freq, weekdays: [weekday(currentDay)] }
        : freq === 'monthly'
          ? { freq, month_day: n }
          : freq === 'yearly'
            ? { freq, month: Number(currentDay.slice(5, 7)), month_day: n }
            : { freq },
    );
  }

  function toggleWeekday(d: number) {
    const selected = new Set(rule.weekdays ?? []);
    if (selected.has(d)) selected.delete(d);
    else selected.add(d);
    setRule(selected.size ? { freq: 'weekly', weekdays: [...selected].sort((a, b) => a - b) } : { freq: 'weekly', period_only: true });
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (disabled || !series) return;
    const cleanTitle = title.replace(/[\r\n]+/g, ' ').trim();
    if (!cleanTitle) { setError('제목을 적어 주세요.'); return; }
    if (clipTuText(cleanTitle, TU_TITLE_LIMIT) !== cleanTitle) { setError('제목은 한 줄에 2,000자까지 적을 수 있습니다.'); return; }
    if (!isTuDate(start) || start < effectiveDay) { setError('시작할 날짜를 확인해 주세요.'); return; }
    if (ends.kind === 'until' && (!isTuDate(ends.date) || ends.date < start)) { setError('마지막 날은 시작하는 날부터 고를 수 있습니다.'); return; }
    if (ends.kind === 'count' && (!Number.isSafeInteger(ends.count) || ends.count < 1)) { setError('반복 횟수를 확인해 주세요.'); return; }
    const cleanMemo = memo.replace(/\u0000/g, '') || null;
    if (cleanMemo && clipTuText(cleanMemo, TU_MEMO_LIMIT) !== cleanMemo) { setError('메모는 20,000자까지 적을 수 있습니다.'); return; }

    const opened = openedRef.current ?? { seriesId: series.id, baseSeq: series.seq };
    const latest = store.getRepeats().find(r => r.id === opened.seriesId);
    if (isStalePromoteRepeat(latest, opened.baseSeq, store.deviceId, effectiveDay)) {
      close();
      snack({
        text: PROMOTE_CONFLICT_NOTICE,
        duration: 7000,
        action: { label: PROMOTE_CONFLICT_ACTION, run: () => openRepeatDetail({ repeatId: series.id, day: effectiveDay }) },
      });
      return;
    }

    const nextDraft: TuRepeatDraft = {
      ...getDraft(series),
      title: cleanTitle,
      rule,
      ends,
      start_date: start,
      time: repeatUnit(rule) === 'day' ? time || null : null,
      folder_id: folderId,
      memo: cleanMemo,
      notify_off: notifyOff,
      checklist: items.map(item => ({ ...item, title: item.title.replace(/[\r\n]+/g, ' ').trim() })).filter(item => item.title),
    };

    setBusy(true);
    setError('');
    try {
      const op = buildRepeatSplitOp(series, effectiveDay, nextDraft, opened.baseSeq);
      watchPromoteSplit({ opId: op.opId, repeatId: series.id, day: effectiveDay });
      await store.commitOps([op]);
      close();
      snack({ text: PROMOTE_APPLIED_NOTICE, undo: { firstOpId: op.opId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : '반복을 저장하지 못했습니다.');
      setBusy(false);
    }
  }

  async function runDanger(kind: 'stop' | 'delete') {
    if (store.readOnly || busy || !series) return;
    setBusy(true);
    setError('');
    try {
      const op = kind === 'stop' ? buildStopSeriesOp(series, effectiveDay, today) : buildDeleteRepeatOp(series);
      await store.commitOps([op]);
      close();
      snack({
        text: kind === 'stop' ? '반복을 그만두었어요' : '반복을 지웠어요',
        undo: { firstOpId: op.opId },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '변경을 저장하지 못했습니다.');
      setBusy(false);
    }
  }

  return (
    <div className={s.detailScrim} onClick={() => { if (!busy) close(); }}>
      <section
        className={s.detailSheet}
        role="dialog"
        aria-modal="true"
        aria-label="반복 자세히"
        data-v4-repeat-detail=""
        onClick={e => e.stopPropagation()}
      >
        <div className={s.detailHead}>
          <h2>반복 자세히</h2>
          {!pastRule && (
            <button type="button" className={s.detailSaveBtn} disabled={disabled} onClick={() => void save()}>
              저장
            </button>
          )}
          <button type="button" className={s.detailHeadBtn} disabled={busy} onClick={close}>닫기</button>
        </div>
        <p className={s.detailNote} data-v4-repeat-detail-note="">{detailApplyNote(effectiveDay)}</p>

        <form className={s.detailBody} onSubmit={e => void save(e)}>
          {/* 제목 · 반복 · 시간 · 끝 · 폴더 */}
          <div className={s.detailSec} data-v4-rsec="main">
            <div className={s.detailRow}>
              <span className={s.detailLabel}>제목</span>
              <input
                type="text"
                className={s.detailTitleInput}
                aria-label="제목"
                value={title}
                disabled={disabled}
                onChange={e => setTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
                }}
              />
            </div>

            <button
              type="button"
              className={s.detailRow + ' ' + s.detailRowBtn}
              aria-expanded={openSec === 'rule'}
              disabled={disabled}
              onClick={() => setOpenSec(openSec === 'rule' ? null : 'rule')}
            >
              <span className={s.detailLabel}>반복</span>
              <span className={s.detailVal}>{ruleLabel(rule)}</span>
              <span className={s.detailGo} aria-hidden="true">›</span>
            </button>
            {openSec === 'rule' && (
              <div className={s.detailExpand} data-v4-rsec-rule="">
                <div className={s.choices} role="group" aria-label="반복 종류">
                  {series.rule.interval && (
                    <button type="button" aria-pressed={!!rule.interval} onClick={() => setRule(series.rule)}>
                      끝낸 날부터 {ruleLabel(series.rule)}
                    </button>
                  )}
                  {frequencies.map(([freq, label]) => (
                    <button key={freq} type="button" aria-pressed={!rule.interval && rule.freq === freq} onClick={() => pickFrequency(freq)}>
                      {label}
                    </button>
                  ))}
                </div>
                {rule.freq === 'weekly' && !rule.interval && (
                  <div className={s.choices} role="group" aria-label="요일">
                    {weekdays.map((name, i) => (
                      <button
                        type="button"
                        key={name}
                        aria-label={name + '요일'}
                        aria-pressed={Boolean(rule.weekdays?.includes(i + 1))}
                        onClick={() => toggleWeekday(i + 1)}
                      >
                        {name}
                      </button>
                    ))}
                    {rule.period_only && <small className={s.memoHint}>요일 없이 그 주 안에</small>}
                  </div>
                )}
                {rule.freq === 'monthly' && !rule.interval && (
                  <label className={s.fieldRow}>
                    매달 하는 때
                    <select
                      value={monthMode}
                      onChange={e =>
                        setRule(
                          e.target.value === 'period'
                            ? { freq: 'monthly', period_only: true }
                            : e.target.value === 'nth'
                              ? { freq: 'monthly', nth: { week: 1, weekday: weekday(currentDay) } }
                              : { freq: 'monthly', month_day: Number(currentDay.slice(8)) },
                        )
                      }
                    >
                      <option value="day">날짜</option>
                      <option value="nth">몇째 요일</option>
                      <option value="period">날짜 없이 그 달 안에</option>
                    </select>
                  </label>
                )}
                {rule.freq === 'yearly' && (
                  <label className={s.fieldRow}>
                    월
                    <select value={rule.month} onChange={e => setRule({ ...rule, month: Number(e.target.value) })}>
                      {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{i + 1}월</option>)}
                    </select>
                  </label>
                )}
                {((rule.freq === 'monthly' && !rule.interval && monthMode === 'day') || rule.freq === 'yearly') && (
                  <label className={s.fieldRow}>
                    일
                    <select aria-label="반복 날짜" value={rule.month_day} onChange={e => setRule({ ...rule, month_day: Number(e.target.value) })}>
                      {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}일</option>)}
                    </select>
                  </label>
                )}
                {rule.freq === 'monthly' && rule.nth && (
                  <div className={s.choices}>
                    <label className={s.fieldRow}>
                      순서
                      <select value={rule.nth.week} onChange={e => setRule({ ...rule, nth: { week: Number(e.target.value), weekday: rule.nth!.weekday } })}>
                        {weeks.map((n, i) => <option key={n} value={i === 5 ? -1 : i + 1}>{n}</option>)}
                      </select>
                    </label>
                    <label className={s.fieldRow}>
                      요일
                      <select value={rule.nth.weekday} onChange={e => setRule({ ...rule, nth: { week: rule.nth!.week, weekday: Number(e.target.value) } })}>
                        {weekdays.map((n, i) => <option key={n} value={i + 1}>{n}요일</option>)}
                      </select>
                    </label>
                  </div>
                )}
                <label className={s.fieldRow}>
                  시작하는 날
                  <input type="date" required value={start} min={effectiveDay} onChange={e => setStart(e.target.value)} />
                </label>
                {periodStartLabel(rule, start, effectiveDay) && (
                  <small className={s.memoHint} data-tu-period-start="">{periodStartLabel(rule, start, effectiveDay)}</small>
                )}
              </div>
            )}

            {repeatUnit(rule) === 'day' && (
              <>
                <button
                  type="button"
                  className={s.detailRow + ' ' + s.detailRowBtn}
                  aria-expanded={openSec === 'time'}
                  disabled={disabled}
                  onClick={() => setOpenSec(openSec === 'time' ? null : 'time')}
                >
                  <span className={s.detailLabel}>시간</span>
                  <span className={s.detailVal + (time ? '' : ' ' + s.detailMute)}>{time || '없음'}</span>
                  <span className={s.detailGo} aria-hidden="true">›</span>
                </button>
                {openSec === 'time' && (
                  <div className={s.detailExpand} data-v4-rsec-time="">
                    <div className={s.fieldRow}>
                      <input type="time" aria-label="시간" value={time} onChange={e => setTime(e.target.value)} />
                      {time && <button type="button" className={s.btnSecondary} onClick={() => setTime('')}>시간 없음</button>}
                    </div>
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              className={s.detailRow + ' ' + s.detailRowBtn}
              aria-expanded={openSec === 'ends'}
              disabled={disabled}
              onClick={() => setOpenSec(openSec === 'ends' ? null : 'ends')}
            >
              <span className={s.detailLabel}>끝</span>
              <span className={s.detailVal + (ends.kind === 'none' ? ' ' + s.detailMute : '')}>{endSummary(ends)}</span>
              <span className={s.detailGo} aria-hidden="true">›</span>
            </button>
            {openSec === 'ends' && (
              <div className={s.detailExpand} data-v4-rsec-ends="">
                <label className={s.fieldRow}>
                  끝
                  <select
                    value={ends.kind}
                    onChange={e =>
                      setEnds(
                        e.target.value === 'until'
                          ? { kind: 'until', date: currentDay }
                          : e.target.value === 'count'
                            ? { kind: 'count', count: 1 }
                            : { kind: 'none' },
                      )
                    }
                  >
                    <option value="none">없음</option>
                    <option value="until">날짜까지</option>
                    <option value="count">횟수</option>
                  </select>
                </label>
                {ends.kind === 'until' && (
                  <label className={s.fieldRow}>
                    마지막 날
                    <input type="date" required value={ends.date} min={start} onChange={e => setEnds({ kind: 'until', date: e.target.value })} />
                  </label>
                )}
                {ends.kind === 'count' && (
                  <label className={s.fieldRow}>
                    몇 번
                    <input type="number" min="1" step="1" required value={ends.count || ''} onChange={e => setEnds({ kind: 'count', count: Number(e.target.value) })} />
                  </label>
                )}
              </div>
            )}

            <button
              type="button"
              className={s.detailRow + ' ' + s.detailRowBtn}
              aria-expanded={openSec === 'folder'}
              disabled={disabled}
              data-v4-rsec-folder-btn=""
              onClick={() => setOpenSec(openSec === 'folder' ? null : 'folder')}
            >
              <span className={s.detailLabel}>폴더</span>
              <span className={s.detailVal + (selectedFolder ? '' : ' ' + s.detailMute)}>{selectedFolder?.title ?? '폴더 없음'}</span>
              <span className={s.detailGo} aria-hidden="true">›</span>
            </button>
            {openSec === 'folder' && (
              <div className={s.detailExpand} data-v4-rsec-folder="">
                <div className={s.folderList} role="group" aria-label="폴더 고르기">
                  <button type="button" aria-pressed={folderId === null} onClick={() => { setFolderId(null); setOpenSec(null); }}>
                    <span>폴더 없음</span>
                    {folderId === null && <span aria-hidden="true">✓</span>}
                  </button>
                  {liveFolders.map(f => (
                    <button key={f.id} type="button" aria-pressed={folderId === f.id} onClick={() => { setFolderId(f.id); setOpenSec(null); }}>
                      <span>{f.title}</span>
                      {folderId === f.id && <span aria-hidden="true">✓</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 하위 할 일 · 반복 메모 */}
          <div className={s.detailSec} data-v4-rsec="notes">
            <div className={s.detailRow}>
              <span className={s.detailLabel}>하위 할 일</span>
              <span className={s.detailVal + ' ' + s.detailMute}>{items.length ? `${items.length}개` : ''}</span>
            </div>
            <div className={s.subList}>
              {items.map((item, i) => (
                <div key={item.id} className={s.subItem}>
                  <input
                    type="text"
                    aria-label={'하위 할 일 ' + (i + 1)}
                    value={item.title}
                    disabled={disabled}
                    placeholder="하위 할 일"
                    onChange={e => setItems(items.map(v => (v.id === item.id ? { ...v, title: e.target.value } : v)))}
                  />
                  {!disabled && (
                    <button
                      type="button"
                      className={s.subDel}
                      aria-label={'하위 할 일 ' + (i + 1) + ' 삭제'}
                      onClick={() => setItems(items.filter(v => v.id !== item.id))}
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              {!disabled && (
                <button
                  type="button"
                  className={s.subAdd}
                  onClick={() => setItems([...items, { id: newTaskId(), title: '' }])}
                >
                  + 하위 할 일
                </button>
              )}
            </div>

            <div className={s.detailRow} style={{ borderBottom: 0 }}>
              <span className={s.detailLabel}>반복 메모</span>
              <span className={s.memoHint}>회차마다 보여요</span>
            </div>
            <div className={s.detailMemoWrap}>
              <textarea
                className={s.detailMemo}
                aria-label="반복 메모"
                placeholder="회차마다 보여요"
                value={memo}
                disabled={disabled}
                onChange={e => setMemo(e.target.value)}
              />
            </div>
          </div>

          {/* 알림 */}
          <div className={s.detailSec} data-v4-rsec="notify">
            <div className={s.detailRow}>
              <span className={s.detailLabel}>알림</span>
              <span className={s.detailVal + (notifyOff ? ' ' + s.detailMute : '')}>{notifyOff ? '꺼짐' : '켜짐'}</span>
              <button
                type="button"
                role="switch"
                className={s.switch}
                aria-label="알림"
                aria-checked={!notifyOff}
                disabled={disabled}
                onClick={() => setNotifyOff(!notifyOff)}
              >
                <i />
              </button>
            </div>
          </div>

          {error && <p role="alert" className={s.detailErr}>{error}</p>}

          {!pastRule && !confirmDanger && (
            <div className={s.dangerRow}>
              <button type="button" className={s.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('stop')}>
                반복 그만두기
              </button>
              <button type="button" className={s.btnDanger} disabled={store.readOnly || busy} onClick={() => setConfirmDanger('delete')}>
                반복 지우기
              </button>
            </div>
          )}

          {confirmDanger && (
            <div className={s.detailSec} data-v4-rsec-danger-confirm="">
              <p className={s.confirmText}>
                {confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'} — 지난 회차의 기록은 남습니다.
              </p>
              <div className={s.confirmBtns}>
                <button type="button" className={s.btnSecondary} disabled={busy} onClick={() => setConfirmDanger(null)}>취소</button>
                <button type="button" className={s.btnDanger} disabled={store.readOnly || busy} onClick={() => void runDanger(confirmDanger)}>
                  {confirmDanger === 'stop' ? '반복 그만두기' : '반복 지우기'}
                </button>
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}

/**
 * Preview-only host mounted once inside TuToday:
 * 1) opens 반복 자세히 from anywhere (occurrence menu, line board, folder card, detach/conflict snackbars);
 * 2) watches held commands for stale-base repeat.split conflicts and shows the conflict snackbar while keeping this-only values.
 */
export function RepeatDetailHost({ store, today }: { store: TuStore; today: string }) {
  const [target, setTarget] = useState<RepeatDetailTarget | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<RepeatDetailTarget>).detail;
      if (detail?.repeatId && detail?.day) setTarget(detail);
    };
    window.addEventListener(OPEN_REPEAT_DETAIL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_REPEAT_DETAIL_EVENT, onOpen);
  }, []);

  useEffect(() => {
    const check = () => {
      void handleHeldPromoteConflicts(store, getWatchedPromoteSplits(), info => {
        snack({
          text: info.notice,
          duration: 7000,
          action: {
            label: info.actionLabel,
            run: () => setTarget({ repeatId: info.repeatId, day: info.day }),
          },
        });
      });
    };
    check();
    const offStatus = store.subscribeStatus(check);
    const offWatch = subscribePromoteWatch(check);
    return () => {
      offStatus();
      offWatch();
    };
  }, [store]);

  if (!target) return null;
  return (
    <RepeatDetail
      key={target.repeatId + '|' + target.day}
      store={store}
      repeatId={target.repeatId}
      day={target.day}
      today={today}
      close={() => setTarget(null)}
    />
  );
}
