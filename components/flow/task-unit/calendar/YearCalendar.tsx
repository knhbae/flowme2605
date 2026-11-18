import { useMemo } from 'react';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { yearCalendar } from '../../../../lib/flow/task-unit/compute/year-calendar';
import styles from './YearCalendar.module.css';

export function YearCalendar({day,tasks,folderId,missed,selectYear,openMonth,children}:{
  day:string;tasks:readonly TuTask[];folderId:string|null;missed:readonly {day:string;folderId:string|null}[];
  selectYear:(date:string)=>void;openMonth:(date:string)=>void;children:React.ReactNode;
}){
  const year=day.slice(0,4);
  const months=useMemo(()=>yearCalendar(year,tasks,folderId,missed),[year,tasks,folderId,missed]);
  return <section aria-label="년 보기" className={styles.year}>
    <header><button type="button" aria-label="지난해" onClick={()=>selectYear(String(Number(year)-1)+'-01-01')}>‹</button>
      <h2>{year}년</h2><button type="button" aria-label="다음 해" onClick={()=>selectYear(String(Number(year)+1)+'-01-01')}>›</button></header>
    {children}
    <div className={styles.months}>{months.map(item=><button type="button" key={item.month} onClick={()=>openMonth(item.month+'-01')}>
      <strong>{Number(item.month.slice(5))}월</strong>
      {item.open>0 && <><span>남은 일 {item.open}개</span>
        {item.days.size>0 && <small>{[...item.days].sort().map(d=>Number(d.slice(8))+'일').join(' · ')}</small>}
        {item.period.map((title,i)=><small key={i}>이 달 안에 · {title}</small>)}</>}
    </button>)}</div>
  </section>;
}
