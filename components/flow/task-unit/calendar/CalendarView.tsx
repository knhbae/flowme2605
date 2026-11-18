import { useRef, useState } from 'react';
import type { TuTask, TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { getBlock, periodStart, type TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { RenderBlock } from '../today/DayBlock';
import { MonthCalendar } from './MonthCalendar';
import styles from '../today/TuToday.module.css';

type Props={day:string;today:string;select:(date:string)=>void;tasks:readonly TuTask[];folders:readonly TuFolder[];blocks:TaskBlocks;render:RenderBlock};
export function CalendarView({day,today,select,tasks,folders,blocks,render}:Props) {
  const [filter,setFilter]=useState('');
  const folder=folders.find(item=>item.id===filter && !item.deleted_at);
  const editor=useRef<HTMLDivElement>(null);
  function write(date:string) {
    select(date);
    requestAnimationFrame(()=>editor.current?.querySelector<HTMLTextAreaElement>('[data-tu-day="'+date+'"] textarea[data-tu-blank="true"]')?.focus());
  }
  return <div className={styles.calendarLayout}>
    <section className={styles.panel} data-tu-pane="" aria-label="달력">
      {folders.some(item=>!item.deleted_at) && <label className={styles.filter}>폴더 <select value={folder?.id??''} onChange={e=>setFilter(e.target.value)}>
        <option value="">모든 폴더</option>{folders.filter(item=>!item.deleted_at).map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      <MonthCalendar {...{tasks,today,day,select,folder,write}}/>
    </section>
    <div className={styles.panel} ref={editor} data-tu-pane="" aria-label="고른 날의 할 일">
      {render(getBlock(blocks,'day',day,folder?.id),{folderId:folder?.id})}
      {(['month','week'] as const).map(unit=><div key={unit}>{render(getBlock(blocks,unit,periodStart(unit,day),folder?.id),{folderId:folder?.id})}</div>)}
    </div>
  </div>;
}
