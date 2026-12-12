'use client';
import { useFirstCut } from '../FirstCut';
import { useState } from 'react';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { ASK_DONE_WRITE, askCopyText, askDayLabel, askDraft, askExpired, askOfFlow, askPath, askUntil } from '../../../../lib/flow/task-unit/flow/ask';
import { ASK_DONE_COUNT_NOTE, askDoneLabel, type AskDoneCount } from '../../../../lib/flow/task-unit/flow/ask-done';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { copyAskText } from './copy';
import s from './ask.module.css';

export type SentAskStatus = 'sent' | 'off';
export type SentAsk = { flowId: string; title: string; due: string | null; name: string; memo: string; until: string; status: SentAskStatus; seq: number;
  /** [했어요] presses (누른 수 세기): how many and the last one; null when none (or the switch is off). */
  done: AskDoneCount | null;
  /** The task it was sent from (link.create's sourceId), and whether the sender turned it off (else it only ran out). */
  source: string; archived: boolean };

/** The asks I sent (ASK-LINK 2절 5): links made with `ask`. 꺼짐: turned off, or past its last day; else 보냄. With [했어요]
 *  (ASK_DONE_WRITE) the list read carries the presses: a count of taps and the last date. Newest first; a 꺼짐 link
 *  whose task was sent again ([다시 켜기]) gives its row to the newer link. */
export function sentAsks(flows: readonly OwnedFlow[] | undefined, today: string): SentAsk[] {
  const out: SentAsk[] = [];
  for (const f of flows ?? []) {
    if (!f.link || !f.ask || !f.published) continue;
    const ask = askOfFlow(f.published as unknown as FlowPublicV14);
    if (!ask) continue;
    out.push({ flowId: f.id, title: ask.title, due: ask.due, name: ask.name, memo: ask.memo, until: f.ask.until, seq: f.seq, done: f.ask.done ?? null,
      status: f.archived || askExpired(f.ask.until, today) ? 'off' : 'sent', source: f.folderId, archived: f.archived });
  }
  const sources = new Set<string>();
  return out.sort((a, b) => b.seq - a.seq).filter(a => {
    const newer = sources.has(a.source);
    sources.add(a.source);
    return !(newer && a.status === 'off');
  });
}

/**
 * [다시 켜기] (ASK-LINK v1.1 5절, Codex 2차 FIX 4): a link once off never opens again at its address (link.create's rule,
 * DB 20261205120000 'withdrawn'), so turning it back on sends the same ask from the same task as a new link: a new address
 * and a new period. A link that only ran out is turned off first (one live link per task). Null when it can go; else why not.
 */
export function turnOnBlock(item: SentAsk, today: string): string | null {
  if (item.due && askExpired(askUntil(item.due, today), today)) return '마감이 지나서 다시 켤 수 없어요. 새 부탁으로 날짜를 다시 정해 주세요.';
  return null;
}

export function SentAsksList({ flows, today, readOnly, onMake, doneOn = ASK_DONE_WRITE }: {
  flows: FlowAccess; today: string; readOnly: boolean; onMake?: () => void; doneOn?: boolean;
}) {
  const creator = useFirstCut().creator;
  const items = sentAsks(flows.state?.flows, today);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [say, setSay] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const urlOf = (id: string) => (typeof window !== 'undefined' ? window.location.origin : '') + askPath(publicFlowPath(flows.base, id));

  async function copy(item: SentAsk) {
    const ok = await copyAskText(askCopyText(item, urlOf(item.flowId), today));
    setSay(ok ? '글과 링크를 복사했어요.' : '복사하지 못했어요. 잠시 뒤 다시 해 주세요.');
  }
  async function turnOff(item: SentAsk) {
    if (!flows.links || busy) return;
    setBusy(true);
    const reply = await flows.links.withdraw(item.flowId);
    setBusy(false);
    setConfirm(null);
    setSay(reply.ok ? '링크를 껐어요. 받는 화면에는 “끈 부탁이에요”만 보여요.' : reply.message);
  }
  async function turnOn(item: SentAsk) {
    if (!flows.links || busy) return;
    const blocked = turnOnBlock(item, today);
    if (blocked) { setSay(blocked); return; }
    setBusy(true);
    try {
      if (!item.archived) {
        const off = await flows.links.withdraw(item.flowId);
        if (!off.ok) { setSay(off.message); return; }
      }
      const reply = await flows.links.create(item.source, askDraft({ title: item.title, due: item.due, memo: item.memo, name: item.name }), true);
      setSay(reply.ok ? '다시 켰어요. 주소가 새로 생겼으니 [링크 복사]로 다시 보내 주세요.' : reply.message);
    } catch {
      setSay('다시 켜지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={s.sent} aria-label="보낸 부탁" data-ask-sent="">
      <div className={s.sentHead}>
        <span>보낸 부탁 {items.length}</span>
        {onMake && <button type="button" className={s.textBtn} disabled={readOnly || !flows.links} data-ask-open="" onClick={onMake}>+ 부탁 링크 만들기</button>}
      </div>
      {items.length === 0 ? (
        <p className={s.note} data-ask-sent-empty="">할 일 하나를 링크로 보내면 받은 사람이 로그인 없이 자기 캘린더에 넣어요.</p>
      ) : (
        <ul className={s.sentList}>
          {items.map(item => (
            <li key={item.flowId} className={s.sentItem} data-ask-sent-item={item.flowId} data-ask-status={item.status}>
              <div className={s.sentRow}>
                <b>{item.title}</b>
                <span className={item.status === 'off' ? s.badgeOff : s.badge} data-ask-badge="">{item.status === 'off' ? '꺼짐' : (doneOn && askDoneLabel(item.done, creator)) || '보냄'}</span>
              </div>
              <div className={s.sentMeta}>
                {[item.due ? `${askDayLabel(item.due)}까지` : '마감 없음', item.name ? `${item.name} 이름으로` : '이름 없이',
                  item.status === 'off' ? (doneOn && askDoneLabel(item.done, creator)) || '' : `${askDayLabel(item.until)}까지 열려요`].filter(Boolean).join(' · ')}
              </div>
              {item.status === 'sent' && (
                confirm === item.flowId ? (
                  <div className={s.sentActs}>
                    <span className={s.note}>끄면 이 주소는 다시 열리지 않아요. 다시 켜면 새 주소가 생겨요.</span>
                    <button type="button" className={s.danger} disabled={busy || readOnly} data-ask-off-yes={item.flowId} onClick={() => void turnOff(item)}>끄기</button>
                    <button type="button" className={s.textBtn} onClick={() => setConfirm(null)}>그대로 두기</button>
                  </div>
                ) : (
                  <div className={s.sentActs}>
                    <button type="button" className={s.act} data-ask-copy-again={item.flowId} onClick={() => void copy(item)}>링크 복사</button>
                    <button type="button" className={s.act} disabled={readOnly || !flows.links} data-ask-off={item.flowId} onClick={() => setConfirm(item.flowId)}>링크 끄기</button>
                  </div>
                )
              )}
              {item.status === 'off' && (
                <div className={s.sentActs}>
                  <button type="button" className={s.act} disabled={busy || readOnly || !flows.links} data-ask-on={item.flowId}
                    onClick={() => void turnOn(item)}>다시 켜기</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {doneOn && items.length > 0 && <p className={s.fine} data-ask-done-note="">{ASK_DONE_COUNT_NOTE}</p>}
      {say && <p className={s.note} role="status">{say}</p>}
    </section>
  );
}
