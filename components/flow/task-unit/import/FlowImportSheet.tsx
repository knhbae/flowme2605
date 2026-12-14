'use client';
/**
 * Flow 가져오기 시트 한 장 (batch-v1.3-m123.html M3 ①, ⑧, ⑨ · batch-v1.4-adds.html C ⑦~⑩).
 * - 이정표마다 날짜(▾, '나중에 정하기')
 * - 가져오는 중 생긴 '지난 날짜 N개 · 오늘로 넣어요'
 * - 박힌 날짜와 연도 칩(누르면 바꿈, 반년 넘게 떨어지면 점선 '확인')
 * - 묶음 요약 한 줄(9개부터 '머리줄로 넣어요' 정보 줄, 500줄 넘음이면 ✕로 빼기)
 * - 아래에 붙은 '할 일 N개 · 새 폴더 X에' + 주 버튼 'N개 넣기'
 */
import { useState } from 'react';
import { eunNeun } from '../../../../lib/flow/task-unit/compute/today-d4';
import {
  activeLinesOf,
  applyDropMilestone,
  applyFixedYearChange,
  canSubmitImport,
  datePreviewRows,
  formatDemotedSectionsNotice,
  formatMonthDayKo,
  formatShortDateKo,
  IMPORT_LIMITS,
  importFolderColor,
  refreshPreviewModel,
  restoreSkippedLine,
  promoteMemoLine,
  toggleSectionRemoved,
  unremovedLinesOf,
  updateMilestoneDate,
  type FolderOption,
  type ImportPreviewModel,
} from './preview-model';
import { ImportIcon } from './ImportIcons';
import { BaseDayTag } from '../line/BaseDayTag';
import { ImportSheetShell } from './ImportSheetShell';
import { ExtraLinesSheet } from './ExtraLinesSheet';
import { DropMilestoneSheet, LimitWarningBanner, SplitTwoSheet } from './LimitResolveSheet';

export type FlowImportSheetProps = {
  model: ImportPreviewModel;
  onChange: (next: ImportPreviewModel) => void;
  onSubmit: (finalModel: ImportPreviewModel) => void;
  close: () => void;
  busy?: boolean;
  presentation?: 'modal' | 'inline';
  /** QA mvp-first #8: the steps a split made (AI or 문단마다), listed so they can be checked before they go in. */
  stepTitles?: readonly string[];
  splitNotice?: string;
};

type SubSheet = 'none' | 'drop-milestone' | 'split-two' | 'extra-lines';

export function FlowImportSheet({
  model,
  onChange,
  onSubmit,
  close,
  busy = false,
  presentation = 'modal',
  stepTitles,
  splitNotice,
}: FlowImportSheetProps) {
  const [subSheet, setSubSheet] = useState<SubSheet>('none');
  const [editingMs, setEditingMs] = useState<string | null>(null);
  const [editingYearId, setEditingYearId] = useState<string | null>(null);
  const [editingFolder, setEditingFolder] = useState(false);

  const submitState = canSubmitImport(model);
  const activeSections = model.sections.filter((s) => !s.removed);
  const shownSections = activeSections.slice(0, IMPORT_LIMITS.MAX_SECTIONS);
  const demotedNotice = formatDemotedSectionsNotice(model.limit.demotedSections, activeSections.length);
  const activeLines = activeLinesOf(model);
  const datePreview = datePreviewRows(model, 6);
  const pastLines = model.mode === 'flow' ? unremovedLinesOf(model).filter(line => line.canPickPast || line.wasPast) : [];
  const checkedCount = activeLines.filter((l) => l.checked).length;
  const activeSkipped = model.skippedLines.filter((s) => !s.restored);
  const activeMemo = model.memoLines.filter((m) => !m.promoted);
  const hasExtra = checkedCount > 0 || activeSkipped.length > 0 || activeMemo.length > 0;
  const hasAnyFarYear = model.fixedDates.some((fd) => !!fd.yearFarReason);
  // FLOW-A2-SPEC 2-2 시작 날 묻기: one question for the lines with only a 마감 after their 기준 날; '오늘' stays picked until changed.
  const unclear = new Set(model.startUnclear ?? []);
  const askLines = model.mode === 'flow' ? unremovedLinesOf(model).filter((l) => unclear.has(l.id)) : [];
  const askKeys = [...new Set(askLines.map((l) => l.anchorKey))];
  const askMs = askKeys.length === 1 ? model.milestones.find((m) => m.key === askKeys[0]) : undefined;
  const slashDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const askAnchor = model.early === 'anchor';

  if (subSheet === 'drop-milestone') {
    return (
      <DropMilestoneSheet
        model={model}
        presentation="modal"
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
        presentation="modal"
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

  if (subSheet === 'extra-lines') {
    return (
      <ExtraLinesSheet
        skippedLines={model.skippedLines}
        memoLines={model.memoLines}
        presentation="modal"
        close={() => setSubSheet('none')}
        onRestoreSkipped={(id) => onChange(restoreSkippedLine(model, id))}
        onPromoteMemo={(id) => onChange(promoteMemoLine(model, id))}
      />
    );
  }

  const pickFolderOption = (opt: FolderOption) => {
    onChange({ ...model, folder: opt });
    setEditingFolder(false);
  };

  const folderSummary = model.folder.isNew
    ? `새 폴더 '${model.folder.name}'에`
    : `'${model.folder.name}' 폴더에`;

  const footer = (
    <>
      {editingFolder ? (
        <div className="tuImp14-folderEdit" data-imp14-folder-editor="">
          <input
            type="text"
            className="tuImp14-folderInput"
            aria-label="폴더 이름"
            maxLength={100}
            value={model.folder.name}
            onChange={(e) =>
              onChange({ ...model, folder: { ...model.folder, name: e.target.value } })
            }
          />
          <button
            type="button"
            className="tuImp14-btn tuImp14-btn-s"
            onClick={() => setEditingFolder(false)}
          >
            닫기
          </button>
        </div>
      ) : (
        <div className="tuImp14-cnt">
          <span>
            <b>할 일 {model.limit.activeLineCount}개</b> · {folderSummary}
          </span>
          <button
            type="button"
            className="tuImp14-cntAct"
            data-imp14-change-folder=""
            onClick={() => setEditingFolder(true)}
          >
            폴더 바꾸기
          </button>
        </div>
      )}
      {editingFolder && model.folderOptions && model.folderOptions.length > 0 && (
        <div className="tuImp14-folderPop" role="group" aria-label="기존 폴더 고르기">
          {model.folderOptions.map((opt) => {
            const selected = opt.id === model.folder.id && opt.name === model.folder.name;
            const dotColor = importFolderColor(opt.color);
            return (
              <button
                key={(opt.id ?? 'new') + ':' + opt.name}
                type="button"
                className={'tuImp14-chip' + (selected ? ' tuImp14-chip-on' : '')}
                onClick={() => pickFolderOption(opt)}
              >
                <span className="tuImp14-dot" style={{ background: dotColor }} aria-hidden="true" />
                {opt.name}
              </button>
            );
          })}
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
      title={`'${model.sourceTitle}' 가져오기`}
      sub={splitNotice ?? '기준 날 날짜만 정하면 따라오는 할 일은 날짜가 같이 정해져요.'}
      close={close}
      tall
      presentation={presentation}
      sheetKind="import-flow-v14"
      foot={footer}
    >
      <LimitWarningBanner
        model={model}
        onPickDropMilestone={() => setSubSheet('drop-milestone')}
        onPickSplitTwo={() => setSubSheet('split-two')}
      />

      {model.milestones.length > 0 && (
        <>
          <div className="tuImp14-lab">기준 날 {model.milestones.length}</div>
          <div className="tuImp14-box" data-imp14-milestones="">
            {model.milestones.map((ms) => {
              const isLater = ms.date === null;
              const open = editingMs === ms.key;
              return (
                <div key={ms.key} data-imp14-milestone={ms.key}>
                  <div className="tuImp14-ims">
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
                        className={'tuImp14-fld' + (isLater ? ' tuImp14-fld-off' : '')}
                        data-imp14-ms-date={ms.key}
                        onClick={() => setEditingMs(ms.key)}
                      >
                        {ms.date ? formatShortDateKo(ms.date) : '날짜 고르기'}
                        <ImportIcon name="down" />
                      </button>
                    )}
                  </div>

                  {(isLater || (ms.pastCount ?? 0) > 0 || open) && (
                    <div className="tuImp14-ims2">
                      {(isLater || open) && (
                        <button
                          type="button"
                          className={'tuImp14-chip' + (isLater ? ' tuImp14-chip-on' : '')}
                          aria-pressed={isLater}
                          data-imp14-ms-later={ms.key}
                          onClick={() => {
                            onChange(updateMilestoneDate(model, ms.key, isLater ? model.today : null));
                            setEditingMs(null);
                          }}
                        >
                          나중에 정하기
                        </button>
                      )}
                      {isLater && (
                        <span className="tuImp14-nt">
                          따라오는 할 일 {ms.dependentCount}개는 날짜를 기다려요
                        </span>
                      )}
                      {!isLater && (ms.pastCount ?? 0) > 0 && (
                        <span className="tuImp14-nt" data-imp14-past-note="">
                          지난 날짜 {ms.pastCount}개{pastLines.some(line => line.anchorKey === ms.key && line.pastChoice && line.pastChoice.action !== 'today') ? '' : ' · 오늘로 넣어요'}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {askLines.length > 0 && (
        <div className="tuImp14-ask" data-imp14-start-ask={askLines.length}>
          <p className="tuImp14-askQ">
            {`'${askLines[0].title}'${askLines.length > 1 ? ` 외 ${askLines.length - 1}개는` : eunNeun(askLines[0].title)} 언제부터 시작할까요?`}
          </p>
          <div className="tuImp14-askC">
            <button type="button" className={'tuImp14-chip' + (askAnchor ? ' tuImp14-chip-on' : '')} aria-pressed={askAnchor}
              data-imp14-start="anchor" onClick={() => onChange({ ...model, early: 'anchor' })}>
              {askMs ? `${askMs.label} (${askMs.date ? slashDay(askMs.date) : '미정'})` : '기준 날'}
            </button>
            <button type="button" className={'tuImp14-chip' + (askAnchor ? '' : ' tuImp14-chip-on')} aria-pressed={!askAnchor}
              data-imp14-start="today" onClick={() => onChange({ ...model, early: 'today' })}>
              {`오늘 (${slashDay(model.today)})`}
            </button>
          </div>
        </div>
      )}

      {datePreview.rows.length > 0 && (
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

      {pastLines.map(line => {
        const keepDate = !line.wasPast && !line.pulledToTodayNote;
        const orig = line.originalDate ?? line.date;
        const isOriginalPick = line.pastChoice?.action === 'date' && !!orig && line.pastChoice.day === orig;
        const value = isOriginalPick ? 'original' : line.pastChoice?.action ?? (keepDate ? 'original' : 'today');
        return (
          <label key={line.id} className="tuImp14-ln">
            <span className="tuImp14-ln-n">{line.title}</span>
            <select aria-label={line.title + ' 지난 일 처리'} value={value}
              onChange={e => {
                const picked = e.target.value;
                const pastChoice: typeof line.pastChoice = picked === 'original'
                  ? (keepDate ? undefined : orig ? { action: 'date', day: orig } : undefined)
                  : picked === 'today' || picked === 'done' || picked === 'omit'
                    ? { action: picked }
                    : undefined;
                const nextDate = picked === 'original' || picked === 'done'
                  ? orig
                  : picked === 'today'
                    ? model.today
                    : line.date;
                onChange(refreshPreviewModel({
                  ...model,
                  lines: model.lines.map(l => l.id === line.id ? { ...l, date: nextDate, pastChoice } : l),
                }));
              }}>
              <option value="original">원래 날짜로</option>
              <option value="today">오늘로</option>
              <option value="done">끝낸 걸로</option>
              <option value="omit">빼고 넣기</option>
              {line.pastChoice?.action === 'date' && !isOriginalPick && <option value="date">{line.pastChoice.day}</option>}
            </select>
          </label>
        );
      })}

      {model.fixedDates.length > 0 && (
        <>
          <div className="tuImp14-lab">
            날짜가 박힌 일 {model.fixedDates.length} <span>연도를 누르면 바꿔요</span>
          </div>
          {hasAnyFarYear ? (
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
                              <span className="tuImp14-need" data-imp14-year-far="">
                                확인
                              </span>
                            </>
                          )}
                        </small>
                        {fd.yearFarReason && <small>{fd.yearFarReason}</small>}
                      </span>
                      <button
                        type="button"
                        className="tuImp14-chip tuImp14-chip-pick"
                        aria-expanded={open}
                        data-imp14-year-btn={fd.lineId}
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
          ) : (
            <div className="tuImp14-cg" data-imp14-fixed-chips="">
              {model.fixedDates.map((fd) => {
                const options = fd.yearOptions ?? [fd.year - 1, fd.year, fd.year + 1];
                const open = editingYearId === fd.lineId;
                return (
                  <div key={fd.lineId}>
                    <button
                      type="button"
                      className="tuImp14-chip tuImp14-chip-yr"
                      aria-expanded={open}
                      data-imp14-year-btn={fd.lineId}
                      onClick={() => setEditingYearId(open ? null : fd.lineId)}
                    >
                      {fd.rawDate} {fd.title} · <b>{fd.year}</b>
                      <ImportIcon name="down" />
                    </button>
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
          )}
        </>
      )}

      {stepTitles && stepTitles.length > 0 && (
        <>
          <div className="tuImp14-lab">단계 {stepTitles.length}</div>
          <ol className="tuImp14-lns tuImp14-steps" data-imp14-step-titles="">
            {stepTitles.map((t, i) => <li key={i} className="tuImp14-ln"><span className="tuImp14-ln-n">{t}</span></li>)}
          </ol>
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

      {hasExtra && (
        <>
          <div className="tuImp14-lab">그 밖에</div>
          <div className="tuImp14-lns">
            {checkedCount > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two">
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
            {activeMemo.length > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two">
                <span className="tuImp14-ln-n">
                  메모로 붙인 줄 {activeMemo.length}
                  <small>※ 줄 · 링크만 있는 줄 · 바로 위 할 일의 메모로</small>
                </span>
                <button
                  type="button"
                  className="tuImp14-ln-a"
                  onClick={() => setSubSheet('extra-lines')}
                >
                  보기
                </button>
              </div>
            )}
            {activeSkipped.length > 0 && (
              <div className="tuImp14-ln tuImp14-ln-two">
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
                  onClick={() => setSubSheet('extra-lines')}
                >
                  보기
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </ImportSheetShell>
  );
}
