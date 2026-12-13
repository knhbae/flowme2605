import { useEffect, useRef, useState } from 'react';
import { needsNewDue, type SentAskItem, type SentFlowItem, type SentItem, type SentList } from '../../../../lib/flow/task-unit/compute/sent-list';
import { isTuDate } from '../../../../lib/flow/task-unit/compute/dates';
import { askDayLabel, askDraft, askPath, seoulDay } from '../../../../lib/flow/task-unit/flow/ask';
import { readOwnerStats, type OwnerStats } from '../../../../lib/flow/task-unit/flow/loopa';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { copyAskText } from '../ask/copy';
import { MenuSheet, Sheet } from '../authoring/Sheets';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { useFlowNotesCall } from '../loopa/notes-client';
import { SentFlowDialog, type FlowAction } from './SentFlowDialog';
import type { SentSource } from './sent-source';
import s from './SentList.module.css';

type Props = {
  model: SentList; sources: ReadonlyMap<string, SentSource | undefined>;
  flows: FlowAccess; store: TuStore; today: string;
  openSource: (id: string, task?: boolean) => void; toast: (message: string) => void;
};

export function SentCounts({ stats, href }: { stats: OwnerStats; href?: string }) {
  const reviews = `후기 ${stats.notes}개`;
  return <>따라 하는 사람 {stats.people}명{stats.people < 6 && <small> (6명부터 공개)</small>} · {href
    ? <a href={href + '#reviews'} target="_blank" rel="noopener noreferrer">{reviews} 보기</a>
    : reviews}</>;
}

// No shared cache. TuApp keys FlowProvider by owner and the panel is keyed by store.owner.
// A late answer from a previous session cannot populate the new owner's row.
function FlowCounts({ id, href }: { id: string; href?: string }) {
  const call = useFlowNotesCall();
  const ref = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState<{ call: typeof call; id: string; stats: OwnerStats | null }>();
  useEffect(() => {
    if (!call || !ref.current) return;
    let live = true;
    async function read() {
      try {
        const stats = readOwnerStats(await call!({ kind: 'stats', flowId: id }));
        if (live) setResult({ call, id, stats });
      } catch {
        if (live) setResult({ call, id, stats: null });
      }
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void read();
    });
    observer.observe(ref.current);
    return () => { live = false; observer.disconnect(); };
  }, [call, id]);
  if (!call) return null;
  const stats = result?.call === call && result.id === id ? result.stats : undefined;
  return <span ref={ref} data-sent-followers="">{stats === undefined ? '집계 중' : stats === null ? '세지 못했어요' :
    <SentCounts stats={stats} href={href} />}</span>;
}

export function SentListPanel({ model, sources, flows, store, today, openSource, toast }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [more, setMore] = useState<SentItem>();
  const [action, setAction] = useState<{ item: SentFlowItem; mode: FlowAction }>();
  const [dating, setDating] = useState<SentAskItem>();
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const seoul = seoulDay(new Date().toISOString());
  const blocked = busy || store.readOnly || !flows.links;
  const sourceExists = (item: SentItem) => item.kind === 'flow'
    ? !!sources.get(item.flowId) : !!store.getTasks().some(t => t.id === item.source && !t.deleted_at);
  const pathOf = (item: SentItem) => {
    const path = publicFlowPath(flows.base, item.flowId);
    return item.kind === 'ask' ? askPath(path) : path;
  };
  async function copy(item: SentItem) {
    const ok = await copyAskText(window.location.origin + pathOf(item));
    toast(ok ? '링크를 복사했어요' : '링크를 복사하지 못했어요. 다시 시도해 주세요.');
  }
  async function turnOff(item: SentItem) {
    if (blocked || !flows.links) return;
    setBusy(true);
    try {
      const result = await flows.links.withdraw(item.flowId);
      if (result.ok) { setConfirm(undefined); toast('꺼진 것으로 옮겼어요'); }
      else toast(result.message);
    } catch { toast('링크를 끄지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  async function resendAsk(item: SentAskItem, date?: string) {
    if (blocked || !flows.links || !sourceExists(item)) return;
    if (needsNewDue(item, seoul) && (!date || !isTuDate(date) || date < seoul)) {
      setDue(''); setDating(item); return;
    }
    setBusy(true);
    try {
      const current = flows.links.find(item.source);
      if (current && current.flowId !== item.flowId) { toast('이미 새 링크가 있어요.'); return; }
      if (!item.archived) {
        const off = await flows.links.withdraw(item.flowId);
        if (!off.ok) { toast(off.message); return; }
      }
      const result = await flows.links.create(item.source, askDraft({ ...item, due: date ?? item.due }), true);
      if (!result.ok) { toast(result.message); return; }
      if (!result.link.ask || result.link.flowId === item.flowId) { toast('새 부탁 주소를 확인하지 못했어요.'); return; }
      setDating(undefined);
      toast('새 주소를 만들었어요. 링크를 복사해 보내 주세요.');
    } catch { toast('새 주소를 만들지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }

  function row(item: SentItem) {
    const live = item.status === 'sent';
    const exists = sourceExists(item);
    const flow = item.kind === 'flow' ? item : null;
    const source = sources.get(item.flowId);
    const sentDay = seoulDay(item.publishedAt);
    const showEdit = live && flow && exists && (flow.pending || flow.compareFailed || flow.different);
    return <li className={s.row} key={item.flowId} data-sent-id={item.flowId} data-sent-status={item.status}>
      <div className={s.top}>
        <span className={s.tag}>{flow ? 'Flow' : '부탁'}</span>
        {flow && exists ? <button type="button" className={s.title} onClick={() => openSource(item.source, !!source?.props.taskId)}>
          {item.title} <span aria-hidden="true">›</span></button> : <b className={s.title}>{item.title}</b>}
        {!live && <span className={item.archived ? s.off : s.expired}>{item.archived ? '꺼짐' : '기한 지남'}</span>}
      </div>
      <div className={s.meta}>
        {item.kind === 'ask' ? <>했어요 {item.done?.count ?? 0}회
          {item.due && ' · ' + askDayLabel(item.due) + '까지'}
          {live && ' · ' + askDayLabel(item.until) + '까지 열려요'}</>
          : <><FlowCounts id={item.flowId} href={live ? pathOf(item) : undefined} /><span className={s.date}>{Number(sentDay.slice(5, 7))}/{Number(sentDay.slice(8))} 보냄</span></>}
      </div>
      {!exists && <p className={s.meta}>원본을 찾지 못해 고치거나 다시 보낼 수 없어요.</p>}
      {showEdit && <div className={s.edit} data-sent-edit="">
        <span>{flow.compareFailed ? '고친 곳을 비교하지 못했어요' :
          flow.pending ? `고친 곳 ${flow.pending.changed}개를 아직 안 보냈어요` : '저장한 초안과 원본이 달라요'}</span>
        <button type="button" disabled={blocked} onClick={() => setAction({ item: flow,
          mode: flow.different || flow.compareFailed ? 'choose' : 'source' })}>
          {flow.different || flow.compareFailed ? '고친 곳 보기' : '보내기'}</button>
      </div>}
      {live && confirm === item.flowId ? <div className={s.confirm}>
        <b>링크를 끌까요?</b>
        <p>예전 주소는 다시 열리지 않아요. 이미 따라 하는 사람의 할 일과 캘린더는 그대로 남아요.
          {flow && ' 이 페이지의 후기는 안 보이게 돼요.'}</p>
        <div className={s.actions}>
          <button type="button" className={s.danger} disabled={blocked} onClick={() => void turnOff(item)}>링크 끄기</button>
          <button type="button" disabled={busy} onClick={() => setConfirm(undefined)}>그대로 두기</button>
        </div>
      </div> : live ? <div className={s.actions}>
        <a className={s.primary} href={pathOf(item)} target="_blank" rel="noopener noreferrer">페이지 보기</a>
        <button type="button" onClick={() => void copy(item)}>링크 복사</button>
        <button type="button" className={s.turnOff} disabled={blocked} onClick={() => setConfirm(item.flowId)}>끄기</button>
        <button type="button" className={s.more} disabled={blocked} onClick={() => setMore(item)}
          aria-haspopup="dialog" aria-label={item.title + ' 더 보기'}>⋯</button>
      </div> : exists && <div className={s.actions}>
        {flow && <button type="button" disabled={blocked} onClick={() => flow.savedId
          ? setAction({ item: flow, mode: 'edit' }) : openSource(flow.source, !!source?.props.taskId)}>이어서 고치기</button>}
        <button type="button" disabled={blocked} onClick={() => item.kind === 'ask' ? void resendAsk(item)
          : setAction({ item, mode: item.savedId ? 'choose' : 'source' })}>새 주소로 다시 보내기</button>
      </div>}
    </li>;
  }
  return <section className={s.panel} aria-label="보낸 것" data-sent-list="" onClickCapture={() => toast('')}>
    <h2>보낸 것 {model.counts.sent}</h2>
    {!flows.state ? <p role="status">보낸 것을 불러오고 있어요.</p> :
      !model.sent.length && !model.off.length && <p className={s.empty}><b>아직 보낸 게 없어요.</b>
        폴더를 Flow로 보내거나 할 일을 부탁으로 보내면 여기 모여요. 받은 사람 반응도 여기서 봐요.</p>}
    <ul>{model.sent.map(row)}</ul>
    {model.off.length > 0 && <><button type="button" className={s.fold} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>꺼진 것 {model.off.length} {expanded ? '접기 ⌃' : '보기 ⌄'}</button>
      {expanded && <ul>{model.off.map(row)}</ul>}</>}
    {more && <MenuSheet title={more.title} items={[{ label: '끄기', danger: true, run: () => setConfirm(more.flowId) }]}
      onClose={() => setMore(undefined)} />}
    {dating && <Sheet title="새 마감을 정해 주세요" onClose={() => !busy && setDating(undefined)}>
      <p>지난 주소를 끄고 새 주소로 보내요.</p>
      <label>마감 날짜 <input type="date" min={seoul} value={due} onChange={e => setDue(e.target.value)} /></label>
      <div className={s.actions}><button type="button" className={s.primary} disabled={blocked || !isTuDate(due) || due < seoul}
        onClick={() => void resendAsk(dating, due)}>새 주소로 다시 보내기</button></div>
    </Sheet>}
    {action && <SentFlowDialog {...action} flows={flows} source={sources.get(action.item.flowId)}
      today={today} toast={toast} openSource={openSource} close={() => setAction(undefined)} />}
  </section>;
}
