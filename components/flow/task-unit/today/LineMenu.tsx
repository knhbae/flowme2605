import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from './TuToday.module.css';
import { originalLink } from '../migration/client';
export type MenuAction='move'|'copy'|'child'|'memo'|'progress'|'skip'|'folder'|'delete'|'detach'|'notify'|'continue';
export function LineMenu({task,choose,close,imported=false}:{
  task:TuTask;choose:(action:MenuAction)=>void;close:()=>void;imported?:boolean;
}){
  const original=originalLink(task.origin);
  const button=(action:MenuAction,label:string)=><button type="button" onClick={()=>choose(action)}>{label}</button>;
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog" aria-modal="true"
    aria-label="할 일 메뉴" onClick={e=>e.stopPropagation()}>
    <h2>{task.title}</h2>
    {!task.parent_id && <>{button('move','옮기기')}{button('copy','복사')}{button('child','하위 할 일 추가')}</>}
    {button('memo',task.memo?'메모 고치기':'메모 추가')}{button('progress','진행률')}
    {!task.parent_id && task.percent>0 && task.percent<100 && button('continue','내일 이어 하기')}
    {button('skip',task.status==='skipped'?'다시 하기':'안 하기')}
    {task.parent_id?button('detach','따로 떼어 내기'):!imported && !task.origin && button('folder','폴더로 만들기')}
    {task.do_time && !task.parent_id && button('notify',task.notify_off?'알림 받기':'이 일은 알리지 않기')}
    {original&&<a href={original}>예전 글에서 보기</a>}{button('delete','지우기')}<button type="button" onClick={close}>닫기</button>
  </section></div>;
}
