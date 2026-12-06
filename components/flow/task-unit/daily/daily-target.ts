import type { DailyTarget } from '../../../../lib/flow/task-unit/compute/search';
import { openDoneFoldOnce } from '../today/done-reveal';
import styles from './Daily.module.css';

export type { DailyTarget };

/**
 * The lines a 찾기 result lands on. A 하루 메모 result carries the memo's id as a task target (next12), so a task target
 * also looks for that memo's line on the day (data-tu-day-memo) or in the past view (data-tu-past-memo).
 */
export function dailyTargetSelector(target: DailyTarget): string {
  const key = CSS.escape(target.id);
  return target.kind === 'task' ? '[data-tu-line="' + key + '"],[data-tu-day-memo="' + key + '"],[data-tu-past-memo="' + key + '"]'
    : target.kind === 'folder' ? '[data-tu-folder-target="' + key + '"]'
    : '[data-tu-repeat="' + key + '"]' + (target.day ? '[data-tu-occ-day="' + target.day + '"]' : '');
}

function doneItemSelector(target: DailyTarget): string {
  const key = CSS.escape(target.id);
  if (target.kind === 'task') return '[data-v4-done-item="' + key + '"],[data-v4-done-item="task:' + key + '"],[data-v14-task="' + key + '"]';
  if (target.kind === 'repeat' && target.day) return '[data-v4-done-item="rep|' + key + '|' + CSS.escape(target.day) + '"]';
  return '';
}

export function highlightDailyTarget(
  target: DailyTarget,
  doc: Pick<Document, 'querySelector' | 'body'> = document,
  frame: (cb: () => void) => unknown = requestAnimationFrame,
) {
  const selector = dailyTargetSelector(target);
  const doneSelector = doneItemSelector(target);
  const fullSelector = doneSelector ? selector + ',' + doneSelector : selector;
  const opened = new Set<string>();
  let attempts = 0;
  function clickOnce(container: Pick<ParentNode, 'querySelector'>, query: string): boolean {
    if (opened.has(query)) return false;
    const btn = container.querySelector<HTMLButtonElement>(query);
    if (!btn || !btn.getClientRects().length) return false;
    opened.add(query);
    if (query.includes('data-v4-today-done-toggle')) openDoneFoldOnce(btn);
    else btn.click();
    return true;
  }
  function show() {
    const root = doc.querySelector('[data-tu-workspace]') ?? doc.body;
    const matches = [...root.querySelectorAll<HTMLElement>(fullSelector)].filter(el => el.getClientRects().length);
    const element = matches.find(el => target.kind === 'folder' ? el.closest('[data-tu-pane]') && el.tagName === 'HEADER' :
      target.unit === 'day' && target.day ? el.closest('[data-tu-day]')?.getAttribute('data-tu-day') === target.day :
      target.unit !== 'none' ? el.closest('[data-tu-block]')?.getAttribute('data-tu-block') === target.unit : false) ?? matches[0];
    if (!element) {
      if (target.kind === 'task') clickOnce(root, '[data-v14-past-fold][aria-expanded="false"]');
      if (target.day && target.unit === 'day') {
        const month = target.day.slice(0, 7) + '-01';
        clickOnce(root, '[data-v4-bucket-toggle="' + month + '"][aria-expanded="false"]');
        const daySec = root.querySelector<HTMLElement>('[data-tu-day="' + target.day + '"]');
        if (daySec) {
          clickOnce(daySec, '[data-v4-today-done-toggle][aria-expanded="false"]');
          clickOnce(daySec, '[data-v4-day-done-toggle][aria-expanded="false"]');
          if (target.folderId) {
            const fKey = CSS.escape(target.folderId);
            clickOnce(daySec, '[data-tu-folder="' + fKey + '"] [data-v4-folder-fold][aria-expanded="false"]');
            clickOnce(daySec, '[data-v14-today-folder-toggle="' + fKey + '"][aria-expanded="false"]');
          } else {
            clickOnce(daySec, '[data-v4-unfiled-group] [data-v4-folder-fold][aria-expanded="false"]');
          }
        }
      }
      if (++attempts < 30) frame(show);
      return;
    }
    element.scrollIntoView({ block: 'nearest' });
    element.classList.add(styles.highlight);
    setTimeout(() => element.classList.remove(styles.highlight), 1500);
  }
  frame(show);
}

/** Lazy kit exported via v4-parts so TuToday keeps daily-target off the initial JS bundle (G-02). */
export const dailyTargetKit = { highlight: highlightDailyTarget };
