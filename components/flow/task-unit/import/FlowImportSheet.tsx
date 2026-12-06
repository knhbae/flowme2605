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
import {
  activeLinesOf,
  applyDropMilestone,
  applyFixedYearChange,
  canSubmitImport,
  formatDemotedSectionsNotice,
  formatMonthDayKo,
  formatShortDateKo,
  IMPORT_LIMITS,
  importFolderColor,
  refreshPreviewModel,
  restoreSkippedLine,
  promoteMemoLine,
  toggleSectionRemoved,
  updateMilestoneDate,
  type FolderOption,
  type ImportPreviewModel,
} from './preview-model';
import { ImportIcon } from './ImportIcons';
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
  deviceOnlyWaitingRepeats?: boolean;
};

type SubSheet = 'none' | 'drop-milestone' | 'split-two' | 'extra-lines';

export function FlowImportSheet({
  model,
  onChange,
  onSubmit,
  close,
  busy = false,
  presentation = 'modal',
  deviceOnlyWaitingRepeats = false,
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
  const pastLines = model.mode === 'flow' ? activeLines.filter(line => line.canPickPast || line.wasPast) : [];
  const startBasisLines = model.mode === 'flow' ? activeLines.filter(line => !!line.startBasisChoice) : [];
  const waitingRepeatLines = model.mode === 'flow' ? activeLines.filter(line => !!line.waitingRepeatText) : [];
  const checkedCount = activeLines.filter((l) => l.checked).length;
  const activeSkipped = model.skippedLines.filter((s) => !s.restored);
  const activeMemo = model.memoLines.filter((m) => !m.promoted);
  const hasExtra = checkedCount > 0 || activeSkipped.length > 0 || activeMemo.length > 0;
  const hasAnyFarYear = model.fixedDates.some((fd) => !!fd.yearFarReason);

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
            완료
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
      sub="이정표 날짜만 정하면 이어진 일은 날짜가 같이 정해져요."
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
          <div className="tuImp14-lab">이정표 {model.milestones.length}</div>
          <div className="tuImp14-box" data-imp14-milestones="">
            {model.milestones.map((ms) => {
              const isLater = ms.date === null;
              const open = editingMs === ms.key;
              return (
                <div key={ms.key} data-imp14-milestone={ms.key}>
                  <div className="tuImp14-ims">
                    <ImportIcon name="flag" />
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
                          이어진 일 {ms.dependentCount}개는 날짜를 기다려요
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

      {pastLines.map(line => {
        const keepDate = !line.wasPast && !line.pulledToTodayNote;
        return (
          <label key={line.id} className="tuImp14-ln">
            <span className="tuImp14-ln-n">{line.title}</span>
            <select aria-label={line.title + ' 지난 일 처리'} value={line.pastChoice?.action ?? (keepDate ? 'original' : 'today')}
              onChange={e => {
                const value = e.target.value;
                const pastChoice: typeof line.pastChoice = value === 'done' || value === 'today' ? { action: value } : undefined;
                onChange({ ...model, lines: model.lines.map(l => l.id === line.id ? { ...l, pastChoice } : l) });
              }}>
              {keepDate && <option value="original">원래 날짜로</option>}
              <option value="today">오늘로</option>
              <option value="done">끝낸 걸로 넣기</option>
              {line.pastChoice?.action === 'date' && <option value="date">{line.pastChoice.day}</option>}
              {line.pastChoice?.action === 'omit' && <option value="omit">빼고 넣기</option>}
            </select>
          </label>
        );
      })}

      {startBasisLines.length > 0 && (
        <>
          <div className="tuImp14-lab">기간 시작 기준</div>
          <div className="tuImp14-lns" data-imp14-start-basis="">
            {startBasisLines.map((line) => {
              const sb = line.startBasisChoice!;
              const setMode = (mode: 'anchor' | 'import') =>
                onChange({
                  ...model,
                  lines: model.lines.map((l) => (l.id === line.id ? { ...l, startBasisChoice: { ...sb, mode } } : l)),
                });
              return (
                <div key={line.id} className="tuImp14-ln tuImp14-ln-two" data-imp14-start-basis-row={line.id}>
                  <span className="tuImp14-ln-n">
                    {line.title}
                    <small>
                      {line.date && line.dueDate
                        ? `${formatShortDateKo(line.date)} ~ ${formatShortDateKo(line.dueDate)}`
                        : sb.mode === 'anchor'
                          ? `${sb.anchorLabel} 정하면 시작`
                          : '가져온 날부터 시작'}
                    </small>
                  </span>
                  <div className="tuImp14-cg" role="group" aria-label={`${line.title} 시작 기준`}>
                    <button
                      type="button"
                      className={'tuImp14-chip' + (sb.mode === 'anchor' ? ' tuImp14-chip-on' : '')}
                      aria-pressed={sb.mode === 'anchor'}
                      data-imp14-start-anchor={line.id}
                      onClick={() => setMode('anchor')}
                    >
                      {sb.anchorLabel}부터
                    </button>
                    <button
                      type="button"
                      className={'tuImp14-chip' + (sb.mode === 'import' ? ' tuImp14-chip-on' : '')}
                      aria-pressed={sb.mode === 'import'}
                      data-imp14-start-import={line.id}
                      onClick={() => setMode('import')}
                    >
                      가져온 날부터
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {waitingRepeatLines.length > 0 && (
        <>
          <div className="tuImp14-lab">날짜를 기다리는 반복 {waitingRepeatLines.length}</div>
          {deviceOnlyWaitingRepeats && (
            <p className="tuImp14-nt">이정표 날짜를 정할 때까지 반복 규칙은 이 브라우저에만 저장돼요. 다른 기기를 쓰거나 브라우저 데이터를 지우면 규칙을 불러올 수 없어요.</p>
          )}
          <div className="tuImp14-lns" data-imp14-waiting-repeats="">
            {waitingRepeatLines.map((line) => (
              <div key={line.id} className="tuImp14-ln tuImp14-ln-two" data-imp14-waiting-repeat={line.id}>
                <span className="tuImp14-ln-n">
                  {line.title}
                  <small>{line.waitingRepeatText}</small>
                </span>
              </div>
            ))}
          </div>
        </>
      )}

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
