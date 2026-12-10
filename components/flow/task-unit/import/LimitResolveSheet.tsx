'use client';
/**
 * 한도 경고 배너 + 뺄 이정표 고르기 + 둘로 나눠 넣기 시트.
 * 시안: batch-v1.3-m123.html M3 ⑧, batch-v1.4-adds.html C ⑦·⑧·⑨·⑩.
 * 규칙: BATCH-PLAN-v1.4.md §10 e3, §12(이정표 빼기 = 지금 센 날짜로 박아 넣기 / 날짜 없으면 날짜 없음 + 확인,
 *       둘로 나누기 = 폴더마다 자기 이정표, 서로 잇지 않음).
 */
import { useState } from 'react';
import {
  buildSplitTwoPlan,
  formatShortDateKo,
  IMPORT_LIMITS,
  withEulReul,
  type ImportPreviewModel,
} from './preview-model';
import { ImportIcon } from './ImportIcons';
import { BaseDayTag } from '../line/BaseDayTag';
import { ImportSheetShell } from './ImportSheetShell';

export function LimitWarningBanner({
  model,
  onPickDropMilestone,
  onPickSplitTwo,
}: {
  model: ImportPreviewModel;
  onPickDropMilestone: () => void;
  onPickSplitTwo: () => void;
}) {
  if (model.limit.blocking === 'milestones') {
    return (
      <div className="tuImp14-warn" role="alert" data-imp14-limit-warn="milestones">
        <b>기준 날이 {model.limit.milestoneCount}개예요</b>
        <p>
          한 폴더에 기준 날은 {IMPORT_LIMITS.MAX_MILESTONES}개까지예요. 하나를 빼거나 둘로 나눠야 넣을 수 있어요.
        </p>
        <div className="tuImp14-bt2">
          <button
            type="button"
            className="tuImp14-btn tuImp14-btn-s"
            data-imp14-action="drop-milestone"
            onClick={onPickDropMilestone}
          >
            하나 빼기
          </button>
          <button
            type="button"
            className="tuImp14-btn tuImp14-btn-s"
            data-imp14-action="split-two"
            onClick={onPickSplitTwo}
          >
            둘로 나누기
          </button>
        </div>
      </div>
    );
  }

  if (model.limit.blocking === 'lines') {
    return (
      <div className="tuImp14-warn" role="alert" data-imp14-limit-warn="lines">
        <b>{model.limit.activeLineCount}줄이에요</b>
        <p>
          한 번에 {IMPORT_LIMITS.MAX_LINES}줄까지 넣을 수 있어요. 둘로 나누거나, 묶음을 빼서 {IMPORT_LIMITS.MAX_LINES}줄 아래로 줄여 주세요.
        </p>
        <div className="tuImp14-bt2">
          <button
            type="button"
            className="tuImp14-btn tuImp14-btn-s"
            data-imp14-action="split-two"
            onClick={onPickSplitTwo}
          >
            둘로 나누기
          </button>
        </div>
      </div>
    );
  }

  return null;
}

export type DropMilestoneSheetProps = {
  model: ImportPreviewModel;
  onConfirmDrop: (milestoneKey: string) => void;
  close: () => void;
  presentation?: 'modal' | 'inline';
};

/** batch-v1.4-adds.html C ⑦: 뺄 이정표 고르기 */
export function DropMilestoneSheet({
  model,
  onConfirmDrop,
  close,
  presentation = 'modal',
}: DropMilestoneSheetProps) {
  const defaultPick = model.milestones[model.milestones.length - 1]?.key ?? '';
  const [selectedKey, setSelectedKey] = useState(defaultPick);
  const chosen = model.milestones.find((m) => m.key === selectedKey) ?? model.milestones[0];

  const folderLabel = model.folder.isNew
    ? `새 폴더 '${model.folder.name}'에`
    : `'${model.folder.name}' 폴더에`;

  const exampleDate = chosen
    ? model.lines.find((l) => l.anchorKey === chosen.key && !l.removed && l.date)?.date
    : null;

  const infoText = chosen
    ? chosen.date
      ? `${withEulReul(chosen.label)} 빼면 거기 기대던 ${chosen.dependentCount}줄은 지금 센 날짜${
          exampleDate ? `(${formatShortDateKo(exampleDate)} 등)` : ''
        }로 박아 넣어요. 다시 쓸 필요는 없어요.`
      : `${withEulReul(chosen.label)} 빼면 날짜가 없어 기대던 ${chosen.dependentCount}줄은 날짜 없음 + '확인'으로 넣어요.`
    : '';

  return (
    <ImportSheetShell
      title="뺄 기준 날 고르기"
      sub={`한 폴더에 기준 날은 ${IMPORT_LIMITS.MAX_MILESTONES}개까지예요.`}
      close={close}
      presentation={presentation}
      sheetKind="import-drop-milestone"
      foot={
        <>
          <div className="tuImp14-cnt">
            <span>
              <b>할 일 {model.limit.activeLineCount}개</b> · {folderLabel}
            </span>
          </div>
          <button
            type="button"
            className="tuImp14-btn tuImp14-btn-p tuImp14-btn-w"
            disabled={!chosen}
            data-imp14-confirm-drop=""
            onClick={() => chosen && onConfirmDrop(chosen.key)}
          >
            {model.limit.activeLineCount}개 넣기
          </button>
        </>
      }
    >
      <div className="tuImp14-rdos" role="radiogroup" aria-label="뺄 기준 날">
        {model.milestones.map((ms) => {
          const active = chosen?.key === ms.key;
          return (
            <button
              key={ms.key}
              type="button"
              role="radio"
              aria-checked={active}
              className={'tuImp14-rdo' + (active ? ' tuImp14-rdo-on' : '')}
              data-imp14-drop-option={ms.key}
              onClick={() => setSelectedKey(ms.key)}
            >
              <span className="tuImp14-rdoCircle" aria-hidden="true" />
              <span>
                {ms.label}
                <small>
                  {ms.date ? formatShortDateKo(ms.date) : '날짜 없음'} · 기대는 줄 {ms.dependentCount}
                </small>
              </span>
            </button>
          );
        })}
      </div>
      {infoText && (
        <div className="tuImp14-nl" data-imp14-drop-note="">
          <ImportIcon name="info" />
          <span>{infoText}</span>
        </div>
      )}
    </ImportSheetShell>
  );
}

export type SplitTwoSheetProps = {
  model: ImportPreviewModel;
  onConfirmSplit: () => void;
  close: () => void;
  presentation?: 'modal' | 'inline';
};

/** batch-v1.4-adds.html C ⑧ · ⑩: 둘로 나눠 넣기 (폴더 두 장 카드) */
export function SplitTwoSheet({
  model,
  onConfirmSplit,
  close,
  presentation = 'modal',
}: SplitTwoSheetProps) {
  const plan = buildSplitTwoPlan(model);
  const totalCount = plan.folders[0].lineCount + plan.folders[1].lineCount;
  const sub =
    plan.reason === 'milestones'
      ? `기준 날 ${IMPORT_LIMITS.MAX_MILESTONES}개마다 한 폴더예요.`
      : `${IMPORT_LIMITS.MAX_LINES}줄이 넘지 않게 묶음 사이에서 나눴어요.`;
  const buttonLabel =
    plan.reason === 'milestones'
      ? `${totalCount}개 넣기 · 폴더 2개`
      : '넣기 · 폴더 2개';

  return (
    <ImportSheetShell
      title="둘로 나눠 넣기"
      sub={sub}
      close={close}
      presentation={presentation}
      sheetKind="import-split-two"
      foot={
        <button
          type="button"
          className="tuImp14-btn tuImp14-btn-p tuImp14-btn-w"
          data-imp14-confirm-split=""
          onClick={onConfirmSplit}
        >
          {buttonLabel}
        </button>
      }
    >
      {plan.folders.map((card) => (
        <div key={card.index} data-imp14-split-card={card.index}>
          <div className="tuImp14-lab">
            새 폴더 {card.index === 1 ? '①' : '②'} {card.name}
          </div>
          <div className="tuImp14-box">
            {card.milestones.map((ms) => (
              <div key={ms.key} className="tuImp14-ims">
                <BaseDayTag />
                <span className="tuImp14-ims-n">{ms.label}</span>
                <span className={'tuImp14-fld' + (ms.date ? '' : ' tuImp14-fld-off')}>
                  {ms.date ? formatShortDateKo(ms.date) : '나중에 정하기'}
                  <ImportIcon name="down" />
                </span>
              </div>
            ))}
            <div className="tuImp14-ims">
              <span className="tuImp14-ims-n">할 일 {card.lineCount}개</span>
            </div>
          </div>
        </div>
      ))}
      <div className="tuImp14-nl" data-imp14-split-note="">
        <ImportIcon name="info" />
        <span>{plan.note}</span>
      </div>
    </ImportSheetShell>
  );
}
