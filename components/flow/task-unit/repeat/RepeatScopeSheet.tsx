'use client';

import { useRef, useState } from 'react';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { ONCE_TAG, PROMOTE_CONFLICT_NOTICE } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';
import { WhenSheet, type WhenChip } from '../line/WhenSheet';
import { snack } from '../today/preview-context';
import s from './RepeatEdit.module.css';
import {
  formatRepeatScopeEffect,
  formatRepeatScopeNotice,
  planRepeatScopeSplit,
  planRepeatWeekPreview,
  type RepeatScopeSplitPlan,
  type RepeatTimeScope,
} from '../../../../lib/flow/task-unit/repeat/scope-plan';
import {
  buildRepeatScopeSplitRequest,
  buildRepeatScopeUndoRequest,
  executeRepeatScopeSplit,
  executeRepeatScopeUndo,
  type RepeatScopeSplitResponse,
  type RepeatScopeTransport,
} from '../../../../lib/flow/task-unit/repeat/scope-client';
import { RepeatScopePicker } from './RepeatScopePicker';

export type RepeatScopeOptions = {
  /** next49: optional initial scope for tests ('one' | 'future'). */
  initialScope?: RepeatTimeScope;
  /** next49: optional RPC transport for '이번부터' split & undo. */
  scopeTransport?: RepeatScopeTransport;
  /** next49: optional callback after '이번부터' RPC finishes. */
  onScopeSplit?: (response: RepeatScopeSplitResponse, plan: RepeatScopeSplitPlan) => void;
};

type Props = RepeatScopeOptions & {
  store: TuStore;
  series: TuRepeat;
  occurrence?: TuOccurrence;
  day: string;
  today: string;
  title: string;
  clock: string | null;
  muted: boolean;
  restoreTime?: boolean;
  dates: readonly WhenChip[];
  close: () => void;
  openDetail: () => void;
  onTime: (value: string | null) => Promise<void>;
};

export function RepeatScopeSheet({store,series,occurrence,day,today,title,clock,muted,dates,close,
  restoreTime,openDetail,onTime,scopeTransport,onScopeSplit,initialScope='one'}: Props) {
  const [timeScope, setTimeScope] = useState(initialScope);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const timeBaseRef = useRef(seenSeq(occurrence));
  const timeRepeatBaseRef = useRef(series.seq);
  const repeats = store.getRepeats();
  const allOccurrences = store.getOccurrences();

  async function choose(value: string | null) {
    if (lock.current || store.readOnly) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (timeScope === 'future') await commitScopeSplit(value);
      else await onTime(value);
    } catch {
      setError('저장 여부를 확인하지 못했어요. 동기화 후 시간을 확인해 주세요.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function splitError(reason: string) {
    if (reason === 'completion-anchor') return '미리 끝낸 회차가 있어 이후 일정이 달라질 수 있어요. ‘이번만’을 선택해 주세요.';
    if (reason === 'no-future') return '앞으로 바꿀 날이 없어요.';
    if (reason === 'exists') return PROMOTE_CONFLICT_NOTICE;
    return '이 회차는 앞으로 바꾸기를 할 수 없어요.';
  }

  async function commitScopeSplit(nextTime: string | null) {
    const plan = planRepeatScopeSplit({
      repeat: series,
      allRepeats: repeats,
      occurrences: allOccurrences,
      tasks: store.getTasks(),
      recordNotes: store.getRecordNotes?.() ?? [],
      timeBlocks: store.getTimeBlocks?.() ?? [],
      anchorSeries: store.getAnchorSeries?.() ?? [],
      day,
      newTime: nextTime,
    });
    if (plan.status === 'rejected') {
      setError(splitError(plan.reason));
      return;
    }
    if (plan.status === 'noop') {
      close();
      return;
    }
    const transport = scopeTransport ?? store.repeatScope;
    const account = store.account;
    if (!transport || !account || account.state !== 'moved' || store.getHasUnsent()) {
      setError('동기화를 마친 뒤 다시 시도해 주세요.');
      return;
    }
    const req = buildRepeatScopeSplitRequest({
      epoch: account.epoch,
      cursor: account.cursor,
      deviceId: store.deviceId,
      repeatId: series.id,
      newRepeatId: plan.newRepeatId,
      baseSeq: timeRepeatBaseRef.current,
      occBaseSeq: timeBaseRef.current,
      day,
      newTime: plan.newTime,
    });
    const res = await executeRepeatScopeSplit(req, transport);
    if (store.closeSignal?.aborted) return;
    onScopeSplit?.(res, plan);
    if (!res.ok) {
      await store.flush?.();
      setError('저장 여부를 확인하지 못했어요. 동기화 후 시간을 확인해 주세요.');
      return;
    }
    if (res.value.result === 'rejected') {
      await store.flush?.();
      setError(splitError(res.value.reason));
      return;
    }
    close();
    if (res.value.result === 'noop') return;
    const appliedVal = res.value;
    await store.flush?.();
    if (store.closeSignal?.aborted) return;
    const notice = formatRepeatScopeNotice({
      day,
      today,
      newTime: plan.newTime,
      effectiveSplitDay: appliedVal.effectiveSplitDay,
      dayWasDone: appliedVal.dayWasDone,
      doneCount: plan.keptPastDoneCount + plan.carriedDoneCount,
      preservedOnceCount: plan.preservedOnceFutureCount,
    });
    snack({
      text: notice.text,
      sub: (store.account?.cursor ?? 0) < appliedVal.seq ? '저장했어요. 동기화되면 화면에 반영돼요.' : notice.sub,
      duration: 9000,
      action: {
        label: '되돌리기',
        run: () => {
          const undoReq = buildRepeatScopeUndoRequest({
            epoch: appliedVal.epoch,
            deviceId: store.deviceId,
            cursor: store.account?.cursor,
            undoRequestId: req.requestId,
          });
          void executeRepeatScopeUndo(undoReq, transport).then(async u => {
            await store.flush?.();
            if (store.closeSignal?.aborted) return;
            snack({ text: !u.ok ? '되돌리기 결과를 확인하지 못했어요.'
              : u.value.result === 'applied' ? '되돌렸어요.' : '변경된 내용이 있어 되돌리지 않았어요.' });
          }).catch(() => snack({ text: '되돌리기 결과를 확인하지 못했어요.' }));
        },
      },
    });
  }

  const preview = planRepeatWeekPreview({series,allRepeats:repeats,occurrences:allOccurrences,day,scope:timeScope,today});
  const future = timeScope === 'future';
  return (
    <WhenSheet title={title} kind={'반복 회차 · ' + ruleLabel(series.rule) + ' · ' + groupTitle('day', day)}
      close={() => { if (!lock.current) close(); }}
      scopePicker={<>
        {error && <p role="alert" className={s.rowErr}>{error}</p>}
        <RepeatScopePicker title={title} scope={timeScope} onChange={next => { setError(''); setTimeScope(next); }}
          effectText={formatRepeatScopeEffect({day,today,scope:timeScope,preview})} preview={preview} disabled={busy} />
      </>}
      scope={!future && restoreTime ? {
        text: ONCE_TAG + ' ' + (clock ?? '시간 없음') + ' · 다른 날은 ' + (series.time?.slice(0,5) ?? '시간 없음') + ' 그대로예요',
        restore: () => void choose(series.time?.slice(0,5) ?? null),
      } : undefined}
      hideDates={future || !dates.length} dates={dates.map(d => ({...d,disabled:busy}))}
      dateNote="다른 날로 옮기면 이번 회차만 반복에서 떼어 일반 할 일이 돼요"
      time={{value:future ? series.time?.slice(0,5) ?? null : clock, disabled:busy || (future && !preview.hasFutureTarget),
        choose: v => void choose(v)}}
      alarm={{text: !clock ? '시간을 정한 회차만 알려요' : muted ? '이 회차는 알리지 않아요' : clock + '에 맞춰 알려요'}}
      more={[{key:'detail',label:'반복 자세히 ›',disabled:busy,run:openDetail}]} />
  );
}
