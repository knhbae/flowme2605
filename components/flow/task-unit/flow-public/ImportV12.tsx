'use client';
// flow-import-v1 (11/22, preview accounts): the import form. The anchor is asked by its name, the folder name stays one
// folded line until 바꾸기, the preview lists where each step lands, and past steps get 오늘로 · 했어요 · 다른 날 · 빼기
// (default 오늘로; 하루씩 나누기 stands out from four). Writing, receipts and undo stay in ImportFolder as before.
import { useState } from 'react';
import { pastDateBounds, resolveFlowSelection, spreadPast } from '../../../../lib/flow/task-unit/flow/projection';
import type { FlowPublic, PastChoice, TakeChoice } from '../../../../lib/flow/task-unit/flow/types';
import { ANCHOR_NAME_LIMIT, anchorQuestion, cleanAnchorName } from './anchor-name';
import { relative, visibleDate } from './choices';
const s=new Proxy({} as Record<string,string>,{get:(_,k)=>'tuImp-'+String(k)});

type Props = { flow: FlowPublic; choice: TakeChoice; today: string; onChange: (c: TakeChoice) => void; folderName: string; setFolderName: (n: string) => void;
  anchorName: string; setAnchorName: (n: string) => void; dayCounts: Record<string, number>; busy: boolean; ready: boolean; write: () => void };

const PAST: [PastChoice['action'], string][] = [['today', '오늘로'], ['done', '했어요'], ['date', '다른 날'], ['omit', '빼기']];

export function ImportV12({ flow, choice, today, onChange, folderName, setFolderName, anchorName, setAnchorName, dayCounts, busy, ready, write }: Props) {
  const [editName, setEditName] = useState(false), [editFolder, setEditFolder] = useState(false);
  const [noDate, setNoDate] = useState(false);
  let pastIds: string[] = [];
  try { pastIds = resolveFlowSelection(flow, { ...choice, past: {} }, today).pastIds; } catch { /* the anchor needs another day */ }
  let rows: ReturnType<typeof resolveFlowSelection>['steps'] = [], invalid = false;
  try { rows = resolveFlowSelection(flow, choice, today).steps; } catch { invalid = true; }
  const setPast = (id: string, value: PastChoice) => onChange({ ...choice, past: { ...choice.past, [id]: value } });
  const setAll = (action: 'today' | 'done') => onChange({ ...choice, past: Object.fromEntries(pastIds.map(id => [id, { action }])) });
  const many = pastIds.length >= 4;
  // Steps grouped by the day they land on, in date order; undated steps last.
  const groups = new Map<string, typeof rows>();
  for (const row of rows) { const k = row.date ?? ''; groups.set(k, [...(groups.get(k) ?? []), row]); }
  const ordered = [...groups].sort(([a], [b]) => (a || '9999').localeCompare(b || '9999'));
  const pastLabel = (id: string) => {
    const pick = choice.past[id] ?? { action: 'today' };
    if (pick.action === 'today') return '오늘 · ' + visibleDate(today, today) + '에 놓입니다.';
    if (pick.action === 'done') return '끝낸 일로 들어가 진행에 셉니다.';
    if (pick.action === 'omit') return '가져오지 않습니다.';
    return pick.day ? visibleDate(pick.day, today) + '에 놓입니다.' : '날짜를 골라 주세요.';
  };
  const order = (id: string) => {
    // A later day than the next step is allowed; say that the order changes.
    const i = rows.findIndex(r => r.step.id === id), here = rows[i]?.date, next = rows.slice(i + 1).find(r => !r.wasPast && r.date)?.date;
    return !!here && !!next && here > next;
  };
  return <section className={s.form} data-v12-import="">
    <h2 className={s.ask}>{anchorQuestion(anchorName)}</h2>
    {editName ? <label className={s.inline}>부를 이름<input value={anchorName} maxLength={ANCHOR_NAME_LIMIT} autoFocus
      onChange={e => setAnchorName(e.target.value)} onBlur={() => { setAnchorName(cleanAnchorName(anchorName) || anchorName); setEditName(false); }}/></label>
      : <button type="button" className={s.link} onClick={() => setEditName(true)}>이름 바꾸기</button>}
    {!noDate ? <>
      <input className={s.date} type="date" aria-label={anchorName + ' 날짜'} value={choice.anchor ?? ''} onChange={e => onChange({ ...choice, anchor: e.target.value || null })}/>
      <p className={s.note}>넣은 날짜는 나에게만 보입니다.</p>
      <button type="button" className={s.link} onClick={() => { setNoDate(true); onChange({ ...choice, anchor: null }); }}>아직 몰라요 · 날짜 없이 가져오기</button></>
      : <p className={s.note}>날짜 없이 폴더에 넣습니다. 나중에 폴더에서 날짜를 넣으면 미리 보기를 거쳐 할 일마다 날짜가 붙습니다.
        <button type="button" className={s.link} onClick={() => setNoDate(false)}>날짜 넣기</button></p>}

    <div className={s.folder} data-v12-folder="">
      {editFolder ? <label className={s.inline}>폴더 이름<input value={folderName} maxLength={100} autoFocus onChange={e => setFolderName(e.target.value)} onBlur={() => setEditFolder(false)}/></label>
        : <><span>넣을 폴더 · <b>{folderName}</b></span><button type="button" className={s.link} onClick={() => setEditFolder(true)}>바꾸기</button></>}
    </div>

    {pastIds.length > 0 && choice.anchor && <div className={s.past} data-v12-past="">
      <h3>이미 지난 단계 {pastIds.length}개</h3>
      <div className={s.bulk}>
        <button type="button" onClick={() => setAll('today')}>모두 오늘로</button>
        <button type="button" onClick={() => setAll('done')}>모두 했어요</button>
        <button type="button" className={many ? s.strong : undefined} data-v12-spread={many ? 'strong' : ''} onClick={() => onChange(spreadPast(flow, choice, today))}>하루씩 나누기</button>
      </div>
      {many && <p className={s.note}>지난 단계가 많아 오늘에 몰립니다. 하루에 하나씩 나눠 놓을 수 있어요.</p>}
      {flow.steps.filter(step => pastIds.includes(step.id)).map(step => {
        const pick = choice.past[step.id] ?? { action: 'today' }, bounds = pastDateBounds(flow, choice, step.id, today);
        return <div key={step.id} className={s.step} data-v12-past-step={step.id}>
          <div className={s.stepTitle}>{step.title}<small>{relative(step.when).replace('기준일', anchorName)}</small></div>
          <div className={s.choices} role="group" aria-label={step.title + ' 처리'}>{PAST.map(([action, label]) =>
            <button type="button" key={action} aria-pressed={pick.action === action} disabled={action === 'date' && !!bounds?.max && bounds.max < bounds.min}
              onClick={() => setPast(step.id, action === 'date' ? { action, day: pick.day ?? bounds?.min ?? today } : { action })}>{label}</button>)}</div>
          {pick.action === 'date' && <input className={s.date} type="date" aria-label={step.title + ' 둘 날짜'} value={pick.day ?? ''} min={bounds?.min} max={bounds?.max ?? undefined}
            onChange={e => setPast(step.id, { action: 'date', day: e.target.value })}/>}
          <p className={s.result}>{pastLabel(step.id)}{pick.action === 'date' && order(step.id) ? ' 다음 단계보다 늦어서 순서가 바뀝니다.' : ''}</p>
        </div>;
      })}
    </div>}

    <h3 className={s.h3}>이렇게 놓입니다</h3>
    {invalid ? <p className={s.note} role="status">지난 단계의 날짜를 다시 골라 주세요.</p> : !rows.length ? <p className={s.note}>가져갈 단계가 없습니다.</p> :
      <ol className={s.plan} data-v12-plan="">{ordered.map(([date, list]) => {
        const end = !!date && date === choice.anchor, named = list.some(row => row.step.title.trim() === anchorName);
        return <li key={date || 'none'} data-end={end || undefined}>
          <div className={s.when}><b>{date ? visibleDate(date, today) : '날짜 없음'}</b>{end && !named && <span className={s.endTag}>{anchorName}</span>}
            {date && (dayCounts[date] ?? 0) > 0 && <small>내 할 일 {dayCounts[date]}개 있음</small>}</div>
          {/* The day itself already carries its name; the other steps show how far before it they are. */}
          <ul>{list.map(row => <li key={row.step.id}>{row.done ? '✓ ' : ''}{row.step.title}{row.step.when.offset !== 0 && <small>{relative(row.step.when)}</small>}</li>)}</ul>
        </li>;
      })}</ol>}
    <p className={s.sum}>{rows.length}개를 ‘{folderName}’ 폴더에 넣습니다.</p>
    <button type="button" className={'tuTakePrimary ' + s.go} disabled={busy || !ready} onClick={write}>가져오기</button>
  </section>;
}
