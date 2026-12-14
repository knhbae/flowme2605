'use client';
/**
 * 붙여 넣기 시트 (batch-v1.3-m123.html M3 ②, ③, ⑧, ⑨ · batch-v1.4-adds.html A ①, ② · C ⑦~⑩).
 * - 개수, 넣을 폴더 칩
 * - 줄마다 두 줄 모양: 제목 + 읽은 날짜·마감·메모 수·이어짐 꼬리표·점선 '확인' + 이유 글
 * - 줄마다 ✕ (빼기)
 * - '그 밖에': 메모로 붙인 줄 N [보기], 안 넣은 줄 N [보기], ✔ 줄 '끝낸 걸로 넣기 ☐'
 * - Flow 모양 감지 + 한도(이정표 4+, 묶음 9+, 500줄 넘음) 처리
 * - 몸통만 밀리고 주 버튼은 아래에 고정
 */
import type { FlowDraftV14 } from '../../../../lib/flow/task-unit/flow/types';
import { useState } from 'react';
import {
  activeLinesOf,
  applyDropMilestone,
  applyFixedYearChange,
  canSubmitImport,
  datePreviewRows,
  formatDemotedSectionsNotice,
  formatLineDateKo,
  formatMonthDayKo,
  formatShortDateKo,
  IMPORT_LIMITS,
  importFolderColor,
  promoteMemoLine,
  refreshPreviewModel,
  restoreSkippedLine,
  toggleLineRemoved,
  toggleSectionRemoved,
  updateMilestoneDate,
  type FolderOption,
  type ImportPreviewModel,
  type PreviewLine,
} from './preview-model';
import { ImportIcon } from './ImportIcons';
import { BaseDayTag } from '../line/BaseDayTag';
import { ImportSheetShell } from './ImportSheetShell';
import { ExtraLinesSheet } from './ExtraLinesSheet';
import { DropMilestoneSheet, LimitWarningBanner, SplitTwoSheet } from './LimitResolveSheet';

export type PasteImportSheetProps = {
  /** A plan that goes into a new folder. Only its parsed steps can be placed or shared. */
  planDraft?: FlowDraftV14;
  model: ImportPreviewModel;
  onChange: (next: ImportPreviewModel) => void;
  onSubmit: (finalModel: ImportPreviewModel) => void;
  close: () => void;
  busy?: boolean;
  presentation?: 'modal' | 'inline';
};

type SubSheet = 'none' | 'extra-lines' | 'drop-milestone' | 'split-two';

function PasteRow({
  line,
  today,
  onRemove,
}: {
  line: PreviewLine;
  today: string;
  onRemove: () => void;
}) {
  const datePart = formatLineDateKo(line.date, today) + (line.time ? ` · ${line.time}` : '');
  const duePart = line.dueDate ? `마감 ${formatShortDateKo(line.dueDate)}` : null;
  const memoPart = line.memoCount > 0 ? `메모 ${line.memoCount}` : null;
  const textParts = [datePart, duePart, memoPart].filter(Boolean).join(' · ');

  return (
    <div className="tuImp14-pl" data-imp14-paste-row={line.id}>
      <div className="tuImp14-pl-t">
        <div>{line.title}</div>
        <div className="tuImp14-pl-meta">
          <span>{textParts}</span>
          {line.linkTag && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tuImp14-lk" data-imp14-link-tag="">
                <ImportIcon name="link" />
                {line.linkTag}
              </span>
            </>
          )}
          {line.checks.map((chk, idx) => (
            <span key={chk.code + ':' + idx}>
              {' · '}
              <span className="tuImp14-need" data-imp14-check-pill={chk.code}>
                확인
              </span>{' '}
              <span className="tuImp14-why">{chk.reason}</span>
            </span>
          ))}
        </div>
        {line.pulledToTodayNote && (
          <div className="tuImp14-pl-sub">{line.pulledToTodayNote}</div>
        )}
      </div>
      <button
        type="button"
        className="tuImp14-pl-rm"
        title="빼기"
        aria-label={`${line.title} 빼기`}
        data-imp14-remove={line.id}
        onClick={onRemove}
      >
        <ImportIcon name="x" />
      </button>
    </div>
  );
}

export function PasteImportSheet({
  model,
  planDraft,
  onChange,
  onSubmit,
  close,
  busy = false,
  presentation = 'modal',
}: PasteImportSheetProps) {
  const [subSheet, setSubSheet] = useState<SubSheet>('none');
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [editingMs, setEditingMs] = useState<string | null>(null);
  const [editingYearId, setEditingYearId] = useState<string | null>(null);

  const submitState = canSubmitImport(model);
  const activeLines = activeLinesOf(model);
  const datePreview = datePreviewRows(model, 6);
  const activeSections = model.sections.filter((s) => !s.removed);
  const shownSections = activeSections.slice(0, IMPORT_LIMITS.MAX_SECTIONS);
  const demotedNotice = formatDemotedSectionsNotice(model.limit.demotedSections, activeSections.length);
  const checkedCount = activeLines.filter((l) => l.checked).length;
  const activeMemo = model.memoLines.filter((m) => !m.promoted);
  const activeSkipped = model.skippedLines.filter((s) => !s.restored);
  const hasExtra = !planDraft && (checkedCount > 0 || activeMemo.length > 0 || activeSkipped.length > 0);
  const steps = new Map(planDraft?.steps.map(st => [st.id, st]));
  const hasChecks = activeLines.some((l) => l.checks.length > 0);
  const dotColor = importFolderColor(model.folder.color);

  if (subSheet === 'extra-lines') {
    return (
      <ExtraLinesSheet
        skippedLines={model.skippedLines}
        memoLines={model.memoLines}
        presentation={presentation}
        close={() => setSubSheet('none')}
        onRestoreSkipped={(id) => onChange(restoreSkippedLine(model, id))}
        onPromoteMemo={(id) => onChange(promoteMemoLine(model, id))}
      />
    );
  }

  if (subSheet === 'drop-milestone') {
    return (
      <DropMilestoneSheet
        model={model}
        presentation={presentation}
        close={() => setSubSheet('none')}
        onConfirmDrop={(milestoneKey) => {
          const next = applyDropMilestone(model, milestoneKey);
          onChange(next);
          setSubSheet('none');
          if (canSubmitImport(next).enabled) onSubmit(next);
        }}
      />
    );
  }

  if (subSheet === 'split-two') {
    return (
      <SplitTwoSheet
        model={model}
        presentation={presentation}
        close={() => setSubSheet('none')}
        onConfirmSplit={() => {
          const next = refreshPreviewModel(model, { kind: 'split-two' });
          onChange(next);
          setSubSheet('none');
          onSubmit(next);
        }}
      />
    );
  }

  const pickFolder = (opt: FolderOption) => {
    onChange({ ...model, folder: opt });
    setFolderPickerOpen(false);
  };

  const isFlowShape = !!model.flowShapeDetected;
  const folderSummary = model.folder.isNew
    ? `새 폴더 '${model.folder.name}'에`
    : `'${model.folder.name}' 폴더에`;

  const footer = (
    <>
      {isFlowShape && !model.limit.lineLimitExceeded && (
        <div className="tuImp14-cnt">
          <span>
            <b>할 일 {model.limit.activeLineCount}개</b> · {folderSummary}
          </span>
          {!planDraft && <button
            type="button"
            className="tuImp14-cntAct"
            onClick={() => setFolderPickerOpen((v) => !v)}
          >
            폴더 바꾸기
          </button>}
        </div>
      )}
      {!submitState.enabled && submitState.reason && (
        <div className="tuImp14-fh" data-imp14-block-hint="">
          {submitState.reason}
        </div>
      )}
      <button
        type="button"
        className={
          'tuImp14-btn tuImp14-btn-w ' +
          (submitState.enabled && !busy ? 'tuImp14-btn-p' : 'tuImp14-btn-off')
        }
        disabled={busy || !submitState.enabled}
        data-imp14-submit=""
        onClick={() => onSubmit(model)}
      >
        {submitState.primaryLabel}
      </button>
    </>
  );

  return (
    <ImportSheetShell
      title={`${model.rawLineCount}줄을 붙였어요`}
      sub={isFlowShape ? 'Flow 모양이라 기준 날과 묶음으로 읽었어요.' : undefined}
      close={close}
      tall
      presentation={presentation}
      sheetKind="import-paste-v14"
      foot={footer}
    >
      <LimitWarningBanner
        model={model}
        onPickDropMilestone={() => setSubSheet('drop-milestone')}
        onPickSplitTwo={() => setSubSheet('split-two')}
      />

      {planDraft && !isFlowShape && <p className="tuImp14-note">{folderSummary} 넣어요.</p>}
      {!isFlowShape && !planDraft && (
        <div className="tuImp14-cnt">
          <span>
            <b>할 일 {model.limit.activeLineCount}개</b> · 넣을 폴더
          </span>
          <button
            type="button"
            className="tuImp14-chip tuImp14-chip-pick"
            aria-expanded={folderPickerOpen}
            data-imp14-folder-chip=""
            onClick={() => setFolderPickerOpen((v) => !v)}
          >
            <span className="tuImp14-dot" style={{ background: dotColor }} aria-hidden="true" />
            {model.folder.name}
            <ImportIcon name="down" />
          </button>
        </div>
      )}

      {folderPickerOpen && (
        <div className="tuImp14-folderPop" role="group" aria-label="넣을 폴더 고르기" data-imp14-folder-options="">
          {(model.folderOptions ?? [model.folder]).map((opt) => {
            const on = opt.id === model.folder.id && opt.name === model.folder.name;
            const c = importFolderColor(opt.color);
            return (
              <button
                key={(opt.id ?? 'new') + ':' + opt.name}
                type="button"
                className={'tuImp14-chip' + (on ? ' tuImp14-chip-on' : '')}
                onClick={() => pickFolder(opt)}
              >
                <span className="tuImp14-dot" style={{ background: c }} aria-hidden="true" />
                {opt.name}
              </button>
            );
          })}
        </div>
      )}

      {isFlowShape && (
        <>
          {model.milestones.length > 0 && (
            <>
              <div className="tuImp14-lab">기준 날 {model.milestones.length}</div>
              <div className="tuImp14-box" data-imp14-milestones="">
                {model.milestones.map((ms) => {
                  const open = editingMs === ms.key;
                  return (
                    <div key={ms.key} className="tuImp14-ims" data-imp14-milestone={ms.key}>
                      <BaseDayTag />
                      <span className="tuImp14-ims-n">{ms.label}</span>
                      {open ? (
                        <input
                          type="date"
                          className="tuImp14-dateInput"
                          aria-label={`${ms.label} 날짜`}
                          value={ms.date ?? ''}
                          onChange={(e) => {
                            onChange(updateMilestoneDate(model, ms.key, e.target.value || null));
                            setEditingMs(null);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className={'tuImp14-fld' + (ms.date ? '' : ' tuImp14-fld-off')}
                          onClick={() => setEditingMs(ms.key)}
                        >
                          {ms.date ? formatShortDateKo(ms.date) : '날짜 고르기'}
                          <ImportIcon name="down" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {!planDraft && datePreview.rows.length > 0 && (
            <>
              <div className="tuImp14-lab">할 일 날짜 미리 보기</div>
              <ul className="tuImp14-datePrev" data-imp14-date-preview="">
                {datePreview.rows.map((row) => (
                  <li key={row.id} className="tuImp14-datePrevRow" data-imp14-date-preview-row={row.id}>
                    <span className="tuImp14-datePrevD">{row.dateLabel}</span>
                    <span className="tuImp14-datePrevT">{row.title}</span>
                  </li>
                ))}
                {datePreview.moreCount > 0 && (
                  <li className="tuImp14-datePrevMore" data-imp14-date-preview-more="">
                    외 {datePreview.moreCount}개
                  </li>
                )}
              </ul>
            </>
          )}

          {activeSections.length > 0 && (
            <>
              <div className="tuImp14-lab">
                묶음 {activeSections.length}
                {model.limit.lineLimitExceeded && <span>✕를 누르면 빼요</span>}
              </div>
              {model.limit.lineLimitExceeded ? (
                <div className="tuImp14-lns" data-imp14-sections-removable="">
                  {activeSections.map((sec) => (
                    <div key={sec.key} className="tuImp14-pl" data-imp14-section-row={sec.key}>
                      <span className="tuImp14-pl-t">{sec.label}</span>
                      <span className="tuImp14-nt">{sec.lineCount}줄</span>
                      <button
                        type="button"
                        className="tuImp14-pl-rm"
                        aria-label={`${sec.label} 묶음 빼기`}
                        onClick={() => onChange(toggleSectionRemoved(model, sec.key))}
                      >
                        <ImportIcon name="x" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="tuImp14-box" data-imp14-sections-summary="">
                  <div className="tuImp14-ims">
                    <span className="tuImp14-ims-n tuImp14-ims-nr">
                      {shownSections.map((s) => `${s.label} ${s.lineCount}`).join(' · ')}
                    </span>
                  </div>
                </div>
              )}
              {demotedNotice && (
                <div className="tuImp14-nl" data-imp14-demoted-sections="">
                  <ImportIcon name="info" />
                  <span>{demotedNotice}</span>
                </div>
              )}
            </>
          )}

          {model.fixedDates.length > 0 && (
            <>
              <div className="tuImp14-lab">
                날짜가 박힌 일 {model.fixedDates.length} <span>연도를 누르면 바꿔요</span>
              </div>
              <div className="tuImp14-lns" data-imp14-fixed-list="">
                {model.fixedDates.map((fd) => {
                  const options = fd.yearOptions ?? [fd.year - 1, fd.year, fd.year + 1];
                  const open = editingYearId === fd.lineId;
                  return (
                    <div key={fd.lineId} data-imp14-fixed-row={fd.lineId}>
                      <div className="tuImp14-ln tuImp14-ln-two">
                        <span className="tuImp14-ln-n">
                          {fd.title}
                          <small>
                            {fd.rawDate} → {fd.year}년 {formatMonthDayKo(fd.date)}
                            {fd.yearFarReason && (
                              <>
                                {' · '}
                                <span className="tuImp14-need">확인</span>
                              </>
                            )}
                          </small>
                          {fd.yearFarReason && <small>{fd.yearFarReason}</small>}
                        </span>
                        <button
                          type="button"
                          className="tuImp14-chip tuImp14-chip-pick"
                          aria-expanded={open}
                          onClick={() => setEditingYearId(open ? null : fd.lineId)}
                        >
                          {fd.year}
                          <ImportIcon name="down" />
                        </button>
                      </div>
                      {open && (
                        <div className="tuImp14-yearPop" role="group" aria-label={`${fd.title} 연도 고르기`}>
                          {options.map((y) => (
                            <button
                              key={y}
                              type="button"
                              className={'tuImp14-chip' + (y === fd.year ? ' tuImp14-chip-on' : '')}
                              onClick={() => {
                                onChange(applyFixedYearChange(model, fd.lineId, y));
                                setEditingYearId(null);
                              }}
                            >
                              {y}년
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
      {planDraft && activeSkipped.length > 0 && <p className="tuImp14-note">안 넣은 줄 {activeSkipped.length}개 · 돌아가서 원문을 확인해 주세요.</p>}
      {(!isFlowShape || planDraft) && (
        <div className="tuImp14-lns" data-imp14-paste-list="">
          {activeLines.map((line) => {
            const step = steps.get(line.id);
            return <div key={line.id}>
              <PasteRow line={line} today={model.today}
                onRemove={() => onChange(toggleLineRemoved(model, line.id))} />
              {step && (step.description || step.subchecks.length > 0) && <details className="tuImp14-note">
                <summary>메모와 하위 할 일 보기</summary>
                <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{step.description}</div>
                {step.subchecks.map(check => <div key={check.id}>· {check.title}</div>)}
              </details>}
            </div>;
          })}
          {activeLines.length === 0 && (
            <p className="tuImp14-note">남아 있는 할 일이 없어요.</p>
          )}
        </div>
      )}

      {hasExtra && (
        <>
          <div className="tuImp14-lab">그 밖에</div>
          <div className="tuImp14-lns" data-imp14-extra="">
            {activeMemo.length > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two" data-imp14-extra-memo="">
                <span className="tuImp14-ln-n">
                  메모로 붙인 줄 {activeMemo.length}
                  <small>※ 줄 · 링크만 있는 줄 · 바로 위 할 일의 메모로</small>
                </span>
                <button
                  type="button"
                  className="tuImp14-ln-a"
                  data-imp14-view-memo=""
                  onClick={() => setSubSheet('extra-lines')}
                >
                  보기
                </button>
              </div>
            )}
            {activeSkipped.length > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two" data-imp14-extra-skipped="">
                <span className="tuImp14-ln-n">
                  안 넣은 줄 {activeSkipped.length}
                  <small>
                    {[...new Set(activeSkipped.map((s) => s.reason).filter(Boolean))].join(' · ') ||
                      '이모지·링크만 있는 줄'}
                  </small>
                </span>
                <button
                  type="button"
                  className="tuImp14-ln-a"
                  data-imp14-view-skipped=""
                  onClick={() => setSubSheet('extra-lines')}
                >
                  보기
                </button>
              </div>
            )}
            {checkedCount > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two" data-imp14-extra-checked="">
                <span className="tuImp14-ln-n">
                  ✔ 표시 {checkedCount}줄
                  <small>그대로 두면 할 일로 넣어요</small>
                </span>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={model.importCheckedAsDone}
                  className="tuImp14-cbx"
                  data-imp14-checked-as-done=""
                  onClick={() =>
                    onChange({ ...model, importCheckedAsDone: !model.importCheckedAsDone })
                  }
                >
                  <span className="tuImp14-cbxBox" aria-hidden="true">
                    {model.importCheckedAsDone ? '✓' : ''}
                  </span>
                  끝낸 걸로 넣기
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {!isFlowShape && (
        <p className="tuImp14-note">
          {hasChecks
            ? "읽은 날짜가 틀리면 넣은 뒤 점선 '확인'을 눌러 고쳐요."
            : '✕를 누르면 그 줄은 넣지 않아요. 확인할 것은 넣은 뒤 알려 드려요.'}
        </p>
      )}
    </ImportSheetShell>
  );
}
