'use client';
/**
 * 넣은 뒤 알림 · [확인하기] 시트 · 목록 점선 꼬리표 그 자리 고치기.
 * 시안: batch-v1.3-m123.html M3 ④, ⑤, ⑥, ⑦, ⑩.
 */
import { useState } from 'react';
import {
  buildPostImportNotice,
  formatShortDateKo,
  type PostImportCheckItem,
  type PostImportSummary,
  type PostImportUndatedItem,
  type PreviewCheck,
} from './preview-model';
import { ImportSheetShell } from './ImportSheetShell';

export type PostImportToastProps = {
  summary: PostImportSummary;
  onOpenCheck?: () => void;
  onUndo?: () => void;
};

/** M3 ④: 알림 두 줄 '9개를 넣었어요 · 확인할 것 2' / '날짜 없는 4개' [확인하기][되돌리기] */
export function PostImportToast({ summary, onOpenCheck, onUndo }: PostImportToastProps) {
  const notice = buildPostImportNotice(summary);
  return (
    <div className="tuImp14-scope">
      <div className="tuImp14-toast" role="status" aria-live="polite" data-imp14-post-toast="">
        <div className="tuImp14-toast-tx">
          <b>{notice.primary}</b>
          {notice.secondary && <span>{notice.secondary}</span>}
        </div>
        <div className="tuImp14-toast-bt">
          {notice.showCheckAction && onOpenCheck && (
            <button type="button" data-imp14-toast-check="" onClick={onOpenCheck}>
              확인하기
            </button>
          )}
          {notice.showUndoAction && onUndo && (
            <button type="button" data-imp14-toast-undo="" onClick={onUndo}>
              되돌리기
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export type InlineCheckActions = {
  onPickAmPm?: (taskId: string, period: 'am' | 'pm', hour: number) => void;
  onDeleteDuplicate?: (taskId: string) => void;
  onKeepBoth?: (taskId: string) => void;
  onPickDate?: (taskId: string, date: string) => void;
  onKeepUndated?: (taskId: string) => void;
  onDismissCheck?: (taskId: string, code: PreviewCheck['code']) => void;
};

export type PostImportCheckSheetProps = InlineCheckActions & {
  insertedCount: number;
  folderName: string;
  today: string;
  checks: readonly PostImportCheckItem[];
  undated: readonly PostImportUndatedItem[];
  onMoveAllUndatedToday: () => void;
  close: () => void;
  presentation?: 'modal' | 'inline';
};

/** M3 ⑤: [확인하기] 시트 (확인할 것 + 날짜 없는 일 [모두 오늘로]) */
export function PostImportCheckSheet({
  insertedCount,
  folderName,
  today,
  checks,
  undated,
  onMoveAllUndatedToday,
  onPickAmPm,
  onDeleteDuplicate,
  onKeepBoth,
  onPickDate,
  onKeepUndated,
  onDismissCheck,
  close,
  presentation = 'modal',
}: PostImportCheckSheetProps) {
  const [pickingTaskId, setPickingTaskId] = useState<string | null>(null);

  return (
    <ImportSheetShell
      title="넣은 것 확인"
      sub={`방금 넣은 ${insertedCount}개 중 볼 것만 모았어요.`}
      close={close}
      tall
      presentation={presentation}
      sheetKind="import-post-check"
    >
      {checks.length > 0 && (
        <>
          <div className="tuImp14-lab">확인할 것 {checks.length}</div>
          <div data-imp14-check-list="">
            {checks.map((item) => {
              const { check } = item;
              const datePrefix = item.date ? `${formatShortDateKo(item.date)} · ` : '';
              const hour = check.hour ?? 3;
              const dateOpen = pickingTaskId === item.taskId;

              return (
                <div
                  key={item.taskId + ':' + check.code}
                  className="tuImp14-ckit"
                  data-imp14-check-item={item.taskId}
                  data-imp14-check-code={check.code}
                >
                  <span className="tuImp14-ckit-n">{item.title}</span>
                  {check.code === 'ampm' ? (
                    <>
                      <span className="tuImp14-ckit-s">
                        {datePrefix}
                        {hour}시는 오전인가요, 오후인가요?
                      </span>
                      <div className="tuImp14-ckit-bt">
                        <button
                          type="button"
                          className="tuImp14-chip"
                          data-imp14-ampm="am"
                          onClick={() => onPickAmPm?.(item.taskId, 'am', hour)}
                        >
                          오전 {hour}시
                        </button>
                        <button
                          type="button"
                          className="tuImp14-chip"
                          data-imp14-ampm="pm"
                          onClick={() => onPickAmPm?.(item.taskId, 'pm', hour)}
                        >
                          오후 {hour}시
                        </button>
                      </div>
                    </>
                  ) : check.code === 'duplicate' ? (
                    <>
                      <span className="tuImp14-ckit-s">
                        이미 있는 일과 비슷해요
                        {check.existingMeta ? ` · ${check.existingMeta}` : ''}
                      </span>
                      <div className="tuImp14-ckit-bt">
                        <button
                          type="button"
                          className="tuImp14-btn tuImp14-btn-s"
                          data-imp14-dup-delete=""
                          onClick={() => onDeleteDuplicate?.(item.taskId)}
                        >
                          방금 넣은 것 지우기
                        </button>
                        <button
                          type="button"
                          className="tuImp14-btn tuImp14-btn-tx"
                          data-imp14-dup-keep=""
                          onClick={() => onKeepBoth?.(item.taskId)}
                        >
                          둘 다 두기
                        </button>
                      </div>
                    </>
                  ) : check.code === 'no-base' ? (
                    <>
                      <span className="tuImp14-ckit-s">{check.reason || '기준을 못 찾았어요'}</span>
                      <div className="tuImp14-ckit-bt">
                        {dateOpen ? (
                          <input
                            type="date"
                            className="tuImp14-dateInput"
                            aria-label={`${item.title} 날짜 정하기`}
                            defaultValue={today}
                            onChange={(e) => {
                              if (e.target.value) {
                                onPickDate?.(item.taskId, e.target.value);
                                setPickingTaskId(null);
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="tuImp14-btn tuImp14-btn-s"
                            data-imp14-nobase-date=""
                            onClick={() => setPickingTaskId(item.taskId)}
                          >
                            날짜 정하기
                          </button>
                        )}
                        <button
                          type="button"
                          className="tuImp14-btn tuImp14-btn-tx"
                          data-imp14-nobase-keep=""
                          onClick={() => onKeepUndated?.(item.taskId)}
                        >
                          날짜 없이 두기
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="tuImp14-ckit-s">
                        {datePrefix}
                        {check.reason}
                      </span>
                      <div className="tuImp14-ckit-bt">
                        {dateOpen ? (
                          <input
                            type="date"
                            className="tuImp14-dateInput"
                            aria-label={`${item.title} 날짜 바꾸기`}
                            defaultValue={item.date ?? today}
                            onChange={(e) => {
                              if (e.target.value) {
                                onPickDate?.(item.taskId, e.target.value);
                                setPickingTaskId(null);
                              }
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className="tuImp14-btn tuImp14-btn-s"
                            onClick={() => setPickingTaskId(item.taskId)}
                          >
                            날짜 고치기
                          </button>
                        )}
                        <button
                          type="button"
                          className="tuImp14-btn tuImp14-btn-tx"
                          onClick={() => onDismissCheck?.(item.taskId, check.code)}
                        >
                          확인했어요
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {undated.length > 0 && (
        <>
          <div className="tuImp14-allt">
            <div className="tuImp14-lab">날짜 없는 {undated.length}개</div>
            <button
              type="button"
              className="tuImp14-btn tuImp14-btn-s"
              data-imp14-all-today=""
              onClick={onMoveAllUndatedToday}
            >
              모두 오늘로
            </button>
          </div>
          <div className="tuImp14-lns" data-imp14-undated-list="">
            {undated.map((item) => {
              const dateOpen = pickingTaskId === item.taskId;
              return (
                <div key={item.taskId} className="tuImp14-ln" data-imp14-undated-row={item.taskId}>
                  <span className="tuImp14-ln-n">{item.title}</span>
                  {dateOpen ? (
                    <input
                      type="date"
                      className="tuImp14-dateInput"
                      aria-label={`${item.title} 날짜 정하기`}
                      defaultValue={today}
                      onChange={(e) => {
                        if (e.target.value) {
                          onPickDate?.(item.taskId, e.target.value);
                          setPickingTaskId(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="tuImp14-ln-a"
                      data-imp14-undated-pick={item.taskId}
                      onClick={() => setPickingTaskId(item.taskId)}
                    >
                      날짜 정하기
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <p className="tuImp14-note">
            그대로 두면 날짜 없는 할 일로 {folderName} 폴더에 남아요. 오늘 화면에는 따로 알리지 않아요.
          </p>
        </>
      )}

      {checks.length === 0 && undated.length === 0 && (
        <p className="tuImp14-note">확인할 것이 모두 정리됐어요.</p>
      )}
    </ImportSheetShell>
  );
}

/** 목록 점선 꼬리표 글자 (M3 ④, ⑥, ⑦, ⑩). */
export function checkPillLabel(check: PreviewCheck): string {
  if (check.pillLabel) return check.pillLabel;
  if (check.code === 'ampm') return `${check.hour ?? ''}시 · 오전/오후 확인`.replace(/^시/, '오전/오후 확인');
  if (check.code === 'duplicate') return '비슷한 일 확인';
  return '확인';
}

export type InlineCheckResolverProps = InlineCheckActions & {
  taskId: string;
  check: PreviewCheck;
  today: string;
  /** 처음부터 펼쳐서 보여 줄지(테스트·시트 연동용). */
  defaultOpen?: boolean;
};

/**
 * M3 ⑥, ⑦, ⑩: 목록 줄의 점선 꼬리표 + 누르면 그 자리에서 고치는 칸.
 * - ampm: 오전/오후 칩
 * - duplicate: [방금 넣은 것 지우기][둘 다 두기]
 * - no-base: [날짜 정하기][날짜 없이 두기]
 */
export function InlineCheckResolver({
  taskId,
  check,
  today,
  defaultOpen = false,
  onPickAmPm,
  onDeleteDuplicate,
  onKeepBoth,
  onPickDate,
  onKeepUndated,
  onDismissCheck,
}: InlineCheckResolverProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [dateOpen, setDateOpen] = useState(false);
  const hour = check.hour ?? 3;

  return (
    <span className="tuImp14-scope" data-imp14-inline-check={check.code}>
      <button
        type="button"
        className="tuImp14-need"
        aria-expanded={open}
        data-imp14-inline-pill={taskId}
        onClick={() => setOpen((v) => !v)}
      >
        {checkPillLabel(check)}
      </button>
      {check.code === 'no-base' && (
        <>
          {' '}
          <span className="tuImp14-why">{check.reason || '기준을 못 찾았어요'}</span>
        </>
      )}

      {open && check.code === 'ampm' && (
        <div className="tuImp14-ampm" data-imp14-inline-panel="ampm">
          <span className="tuImp14-ampm-q">{hour}시는</span>
          <button
            type="button"
            className="tuImp14-chip"
            data-imp14-inline-am=""
            onClick={() => {
              onPickAmPm?.(taskId, 'am', hour);
              setOpen(false);
            }}
          >
            오전 {hour}시
          </button>
          <button
            type="button"
            className="tuImp14-chip"
            data-imp14-inline-pm=""
            onClick={() => {
              onPickAmPm?.(taskId, 'pm', hour);
              setOpen(false);
            }}
          >
            오후 {hour}시
          </button>
        </div>
      )}

      {open && check.code === 'duplicate' && (
        <div className="tuImp14-simin" data-imp14-inline-panel="duplicate">
          <div>
            원래 있던 일: <b>{check.existingTitle || '비슷한 할 일'}</b>
            {check.existingMeta ? ` · ${check.existingMeta}` : ''}
          </div>
          <div className="tuImp14-simin-bt">
            <button
              type="button"
              className="tuImp14-btn tuImp14-btn-s"
              data-imp14-inline-delete=""
              onClick={() => {
                onDeleteDuplicate?.(taskId);
                setOpen(false);
              }}
            >
              방금 넣은 것 지우기
            </button>
            <button
              type="button"
              className="tuImp14-btn tuImp14-btn-tx"
              data-imp14-inline-keep=""
              onClick={() => {
                onKeepBoth?.(taskId);
                setOpen(false);
              }}
            >
              둘 다 두기
            </button>
          </div>
        </div>
      )}

      {open && check.code === 'no-base' && (
        <div className="tuImp14-simin" data-imp14-inline-panel="no-base">
          <div>
            <b>기준을 못 찾았어요.</b> 이 폴더에는 기준 날이 없어서{' '}
            {check.rawExpr ? `'${check.rawExpr}'을 ` : ''}어느 날에서 셀지 몰라요.
          </div>
          <div className="tuImp14-simin-bt">
            {dateOpen ? (
              <input
                type="date"
                className="tuImp14-dateInput"
                aria-label="날짜 정하기"
                defaultValue={today}
                onChange={(e) => {
                  if (e.target.value) {
                    onPickDate?.(taskId, e.target.value);
                    setDateOpen(false);
                    setOpen(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="tuImp14-btn tuImp14-btn-s"
                data-imp14-inline-date=""
                onClick={() => setDateOpen(true)}
              >
                날짜 정하기
              </button>
            )}
            <button
              type="button"
              className="tuImp14-btn tuImp14-btn-tx"
              data-imp14-inline-undated=""
              onClick={() => {
                onKeepUndated?.(taskId);
                setOpen(false);
              }}
            >
              날짜 없이 두기
            </button>
          </div>
        </div>
      )}

      {open && check.code !== 'ampm' && check.code !== 'duplicate' && check.code !== 'no-base' && (
        <div className="tuImp14-simin" data-imp14-inline-panel={check.code}>
          <div>{check.reason}</div>
          <div className="tuImp14-simin-bt">
            {dateOpen ? (
              <input
                type="date"
                className="tuImp14-dateInput"
                aria-label="날짜 고치기"
                defaultValue={today}
                onChange={(e) => {
                  if (e.target.value) {
                    onPickDate?.(taskId, e.target.value);
                    setDateOpen(false);
                    setOpen(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="tuImp14-btn tuImp14-btn-s"
                onClick={() => setDateOpen(true)}
              >
                날짜 고치기
              </button>
            )}
            <button
              type="button"
              className="tuImp14-btn tuImp14-btn-tx"
              onClick={() => {
                onDismissCheck?.(taskId, check.code);
                setOpen(false);
              }}
            >
              확인했어요
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
