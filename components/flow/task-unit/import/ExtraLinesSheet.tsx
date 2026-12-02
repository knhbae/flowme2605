'use client';
/**
 * [보기] 시트 (batch-v1.4-adds.html A ②):
 * - 안 넣은 줄: [넣기]로 할 일로 되살리기
 * - 메모로 붙인 줄: [할 일로]로 별도 할 일로 올리기
 */
import type { MemoAttachedLine, SkippedLine } from './preview-model';
import { ImportSheetShell } from './ImportSheetShell';

export type ExtraLinesSheetProps = {
  skippedLines: readonly SkippedLine[];
  memoLines: readonly MemoAttachedLine[];
  onRestoreSkipped: (skippedId: string) => void;
  onPromoteMemo: (memoId: string) => void;
  close: () => void;
  presentation?: 'modal' | 'inline';
};

export function ExtraLinesSheet({
  skippedLines,
  memoLines,
  onRestoreSkipped,
  onPromoteMemo,
  close,
  presentation = 'modal',
}: ExtraLinesSheetProps) {
  const activeSkipped = skippedLines.filter((s) => !s.restored);
  const activeMemo = memoLines.filter((m) => !m.promoted);
  const title =
    activeSkipped.length > 0
      ? `안 넣은 줄 ${activeSkipped.length}`
      : `메모로 붙인 줄 ${activeMemo.length}`;
  const sub =
    activeSkipped.length > 0
      ? '할 일로 넣고 싶은 줄은 [넣기]를 눌러요.'
      : '할 일로 따로 빼고 싶은 줄은 [할 일로]를 눌러요.';

  return (
    <ImportSheetShell
      title={title}
      sub={sub}
      close={close}
      presentation={presentation}
      sheetKind="import-extra-lines"
    >
      {activeSkipped.length > 0 && (
        <div className="tuImp14-lns" data-imp14-skipped-list="">
          {activeSkipped.map((item) => (
            <div key={item.id} className="tuImp14-ln tuImp14-ln-dim" data-imp14-skipped-row={item.id}>
              <span className="tuImp14-ln-n">
                {item.raw}
                {item.reason && <small>{item.reason}</small>}
              </span>
              <button
                type="button"
                className="tuImp14-ln-a"
                data-imp14-restore={item.id}
                onClick={() => onRestoreSkipped(item.id)}
              >
                넣기
              </button>
            </div>
          ))}
        </div>
      )}

      {activeMemo.length > 0 && (
        <>
          {activeSkipped.length > 0 && (
            <div className="tuImp14-lab">메모로 붙인 줄 {activeMemo.length}</div>
          )}
          <div className="tuImp14-lns" data-imp14-memo-list="">
            {activeMemo.map((item) => (
              <div
                key={item.id}
                className="tuImp14-ln tuImp14-ln-two"
                data-imp14-memo-row={item.id}
              >
                <span className="tuImp14-ln-n">
                  {item.raw}
                  <small>
                    → {item.targetTitle}의 메모{item.isLink ? '(링크)' : ''}
                  </small>
                </span>
                <button
                  type="button"
                  className="tuImp14-ln-a"
                  data-imp14-promote={item.id}
                  onClick={() => onPromoteMemo(item.id)}
                >
                  할 일로
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {activeSkipped.length === 0 && activeMemo.length === 0 && (
        <p className="tuImp14-note">남아 있는 줄이 없어요.</p>
      )}
    </ImportSheetShell>
  );
}
