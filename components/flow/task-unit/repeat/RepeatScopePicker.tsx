'use client';
import { formatClockLabel, type RepeatTimeScope, type RepeatWeekPreview } from '../../../../lib/flow/task-unit/repeat/scope-plan';
import w from '../line/WhenSheet.module.css';

export type RepeatScopePickerProps = {
  title: string;
  scope: RepeatTimeScope;
  onChange: (scope: RepeatTimeScope) => void;
  effectText: string;
  preview: RepeatWeekPreview;
  disabled?: boolean;
};

/**
 * next49 (r7-repeat-scope.html): Segmented scope picker ('이번만 / 이번부터'),
 * polite live effect description, and 7-day week preview strip inside WhenSheet.
 */
export function RepeatScopePicker({
  title,
  scope,
  onChange,
  effectText,
  preview,
  disabled = false,
}: RepeatScopePickerProps) {
  return (
    <div className={w.scopeWrap} data-repeat-scope-picker="">
      <div className={w.scopeSeg} role="group" aria-label="시간을 바꿀 범위" data-repeat-scope-group="">
        <button
          type="button"
          className={w.scopeBtn}
          data-repeat-scope="one"
          aria-pressed={scope === 'one' ? 'true' : 'false'}
          disabled={disabled}
          onClick={() => onChange('one')}
        >
          {scope === 'one' && <span className={w.scopeCheck} aria-hidden="true">✓</span>}
          이번만
        </button>
        <button
          type="button"
          className={w.scopeBtn}
          data-repeat-scope="future"
          aria-pressed={scope === 'future' ? 'true' : 'false'}
          disabled={disabled}
          onClick={() => onChange('future')}
        >
          {scope === 'future' && <span className={w.scopeCheck} aria-hidden="true">✓</span>}
          이번부터
        </button>
      </div>
      <p className={w.scopeEffect} aria-live="polite" data-repeat-scope-effect="">
        {effectText}
      </p>
      <ol className={w.weekStrip} aria-label={'이번 주 ' + title} data-repeat-scope-week="">
        {preview.items.map(item => {
          const itemClasses = [
            w.weekDay,
            item.done ? w.weekDone : '',
            item.affected ? w.weekHit : '',
            !item.scheduled ? w.weekOff : '',
          ].filter(Boolean).join(' ');
          const timeDisplay = item.scheduled
            ? (item.status === 'skipped' || item.status === 'detached' ? '—' : item.time ?? '없음')
            : '—';
          const ariaParts = [
            `${Number(item.day.slice(5, 7))}월 ${item.dayNum}일 (${item.weekdayLabel})`,
            item.scheduled ? formatClockLabel(item.time) : '반복 없음',
            item.done ? '끝냄' : '',
            item.affected ? '바뀜' : '',
          ].filter(Boolean).join(', ');
          return (
            <li
              key={item.day}
              className={itemClasses}
              data-week-day={item.day}
              data-affected={item.affected ? 'true' : 'false'}
              data-done={item.done ? 'true' : 'false'}
              aria-label={ariaParts}
            >
              <span className={w.weekWd}>{item.weekdayLabel}</span>
              <span className={w.weekNum}>{item.dayNum}</span>
              <span className={w.weekMk} aria-hidden="true">{item.done ? '✓' : ''}</span>
              <b className={w.weekTime}>{timeDisplay}</b>
            </li>
          );
        })}
      </ol>
      <p className={w.weekLegend} aria-hidden="true">
        <span><i className={w.weekSwatch} />바뀌는 날</span>
        <span><span className={w.weekLegendMark}>✓</span>끝낸 날</span>
      </p>
    </div>
  );
}
