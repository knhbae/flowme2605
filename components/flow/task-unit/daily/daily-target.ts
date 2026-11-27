import type { DailyTarget } from '../../../../lib/flow/task-unit/compute/search';
import styles from './Daily.module.css';

export type { DailyTarget };

export function highlightDailyTarget(target: DailyTarget) {
  const root = document.querySelector('[data-tu-workspace]') ?? document.body;
  const key = CSS.escape(target.id);
  const selector = target.kind === 'task' ? '[data-tu-line="' + key + '"]' : target.kind === 'folder' ? '[data-tu-folder-target="' + key + '"]' :
    '[data-tu-repeat="' + key + '"]' + (target.day ? '[data-tu-occ-day="' + target.day + '"]' : '');
  let attempts = 0;
  function show() {
    const matches = [...root.querySelectorAll<HTMLElement>(selector)].filter(el => el.getClientRects().length);
    const element = matches.find(el => target.kind === 'folder' ? el.closest('[data-tu-pane]') && el.tagName === 'HEADER' :
      el.closest('[data-tu-day]')?.getAttribute('data-tu-day') === target.day) ?? matches[0];
    if (!element) { if (++attempts < 30) requestAnimationFrame(show); return; }
    element.scrollIntoView({ block: 'nearest' });
    element.classList.add(styles.highlight);
    setTimeout(() => element.classList.remove(styles.highlight), 1500);
  }
  requestAnimationFrame(show);
}
