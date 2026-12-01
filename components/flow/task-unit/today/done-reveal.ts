// 목록에서 보기 for a done block (phone timetable and, since today-v5, the PC time grid's done menu): today's done lines sit in
// the folded '끝낸 일 N ▾' (TodayDoneFold), so the fold is opened with its own toggle and the done row is shown; a done line
// still in the list (settling, another day) is left to the line jump. Gives up after about a second.
import daily from '../daily/Daily.module.css';

export function revealDoneRow(key: string, onToday: boolean, doc: Pick<Document, 'querySelector'> = document,
  frame: (cb: () => void) => unknown = requestAnimationFrame, flash = daily.highlight): void {
  const q = key.replace(/["\\]/g, m => '\\' + m);
  const shown = (el: Element | null) => !!el && el.getClientRects().length > 0;
  let tries = 0, opened = false;
  const step = () => {
    const root = doc.querySelector('[data-tu-workspace]') ?? doc;
    if (shown(root.querySelector('[data-tu-line="' + q + '"]'))) return;
    const row = root.querySelector<HTMLElement>('[data-v4-done-item="' + q + '"]');
    if (row && shown(row)) {
      row.scrollIntoView({ block: 'nearest' });
      row.classList.add(flash);
      setTimeout(() => row.classList.remove(flash), 1500);
      return;
    }
    const toggle = onToday && !opened ? root.querySelector<HTMLButtonElement>('[data-v4-today-done-toggle][aria-expanded="false"]') : null;
    if (toggle && shown(toggle)) { opened = true; toggle.click(); }
    if (++tries < 60) frame(step);
  };
  frame(step);
}
