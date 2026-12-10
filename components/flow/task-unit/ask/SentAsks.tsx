'use client';
import { useState } from 'react';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { ASK_DONE_WRITE, askCopyText, askDayLabel, askExpired, askOfFlow, askPath } from '../../../../lib/flow/task-unit/flow/ask';
import { ASK_DONE_COUNT_NOTE, askDoneLabel, type AskDoneCount } from '../../../../lib/flow/task-unit/flow/ask-done';
import type { FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { copyAskText } from './copy';
import s from './ask.module.css';

export type SentAskStatus = 'sent' | 'off';
export type SentAsk = { flowId: string; title: string; due: string | null; name: string; memo: string; until: string; status: SentAskStatus; seq: number;
  /** [했어요] presses (누른 수 세기): how many and the last one; null when none (or the switch is off). */
  done: AskDoneCount | null };

/** The asks I sent (ASK-LINK 2절 5): links made with `ask`. 꺼짐: turned off, or past its last day; else 보냄. With [했어요]
 *  (ASK_DONE_WRITE) the list read carries the presses: "했어요 ✓ · 12/13" or "했어요 3명 · 12/14". Newest first. */
export function sentAsks(flows: readonly OwnedFlow[] | undefined, today: string): SentAsk[] {
  const out: SentAsk[] = [];
  for (const f of flows ?? []) {
    if (!f.link || !f.ask || !f.published) continue;
    const ask = askOfFlow(f.published as unknown as FlowPublicV14);
    if (!ask) continue;
    out.push({ flowId: f.id, title: ask.title, due: ask.due, name: ask.name, memo: ask.memo, until: f.ask.until, seq: f.seq, done: f.ask.done ?? null,
      status: f.archived || askExpired(f.ask.until, today) ? 'off' : 'sent' });
  }
  return out.sort((a, b) => b.seq - a.seq);
}

export function SentAsksList({ flows, today, readOnly, onMake, doneOn = ASK_DONE_WRITE }: {
  flows: FlowAccess; today: string; readOnly: boolean; onMake?: () => void; doneOn?: boolean;
}) {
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
                <span className={item.status === 'off' ? s.badgeOff : s.badge} data-ask-badge="">{item.status === 'off' ? '꺼짐' : (doneOn && askDoneLabel(item.done)) || '보냄'}</span>
              </div>
              <div className={s.sentMeta}>
                {[item.due ? `${askDayLabel(item.due)}까지` : '마감 없음', item.name ? `${item.name} 이름으로` : '이름 없이',
                  item.status === 'off' ? (doneOn && askDoneLabel(item.done)) || '' : `${askDayLabel(item.until)}까지 열려요`].filter(Boolean).join(' · ')}
              </div>
              {item.status === 'sent' && (
                confirm === item.flowId ? (
                  <div className={s.sentActs}>
                    <span className={s.note}>끄면 이 주소는 다시 열리지 않아요.</span>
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
            </li>
          ))}
        </ul>
      )}
      {doneOn && items.length > 0 && <p className={s.fine} data-ask-done-note="">{ASK_DONE_COUNT_NOTE}</p>}
      {say && <p className={s.note} role="status">{say}</p>}
    </section>
  );
}
