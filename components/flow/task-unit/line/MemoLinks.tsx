'use client';
// today-v5 #7 (12/1, preview accounts): the http(s) links written in a task memo, as chips under the memo that open in a new
// tab. The memo itself stays an ordinary text field. Up to three chips; more open a link sheet listing them all.
// Loaded through the v4 parts chunk (MemoBox is on the first load), so the first load of /alpha does not grow.
import { useState } from 'react';
import { extractLinks, type MemoLink } from '../../../../lib/flow/task-unit/compute/memo-links';
import { SheetHead, SheetSection } from '../today/SheetShell';
import v4 from '../today/TuTodayV4.module.css';
import s from './MemoLinks.module.css';

/** How many chips sit under the memo before the rest move into the sheet. */
export const MEMO_LINK_CHIPS = 3;

/** The props every link carries: a new tab that cannot reach back into FlowMe, and no referrer. */
export function linkProps(link: MemoLink) {
  return { href: link.href, target: '_blank', rel: 'noopener noreferrer' } as const;
}

// A press on a chip must not take the focus out of the memo being written (its blur closes the memo) nor reach the line.
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
const stay = (e: { stopPropagation: () => void }) => e.stopPropagation();

export function LinkSheet({ links, title = '메모 속 링크', close }: { links: readonly MemoLink[]; title?: string; close: () => void }) {
  return <div className={v4.calScrim} data-tu-link-sheet="" onClick={e => { e.stopPropagation(); close(); }}>
    <SheetSection close={close} className={v4.calSheet} role="dialog" aria-modal="true" aria-label={title + ' ' + links.length}
      onClick={stay}>
      <SheetHead title={title + ' ' + links.length} close={close} />
      <ul className={s.list}>
        {links.map(link => <li key={link.href}>
          <a className={s.row} {...linkProps(link)} data-tu-link={link.href} onClick={close}>
            <span className={s.text}><small>{link.host}</small><b>{link.label}</b></span>
            <span className={s.go} aria-hidden="true">↗</span>
          </a></li>)}
      </ul>
      <p className={s.note}>새 탭에서 열려요. 고치려면 메모를 눌러 고치세요.</p>
    </SheetSection>
  </div>;
}

export function MemoLinks({ text }: { text: string | null }) {
  const [sheet, setSheet] = useState(false);
  const links = extractLinks(text);
  if (!links.length) return null;
  const more = links.length - MEMO_LINK_CHIPS;
  return <div className={s.links} data-tu-memo-links="">
    {links.slice(0, MEMO_LINK_CHIPS).map(link => <a key={link.href} className={s.chip} {...linkProps(link)} data-tu-link={link.href}
      aria-label={link.label + ' 새 탭에서 열기'} onMouseDown={keepFocus} onClick={stay}>
      <span aria-hidden="true">🔗</span><span className={s.label}>{link.label}</span><span aria-hidden="true">↗</span></a>)}
    {more > 0 && <button type="button" className={s.chip} data-tu-memo-links-all="" onMouseDown={keepFocus}
      onClick={e => { e.stopPropagation(); setSheet(true); }}>링크 {links.length}개 모두</button>}
    {sheet && <LinkSheet links={links} close={() => setSheet(false)} />}
  </div>;
}
