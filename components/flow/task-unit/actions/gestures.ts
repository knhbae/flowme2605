import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { canLiftRepeat, readDragId, repeatDragId } from '../../../../lib/flow/task-unit/actions/drag-ids';
import { LONG_PRESS_MS, PRESS_SLOP_PX, canLiftLine } from '../../../../lib/flow/task-unit/actions/move-v2';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuUnit } from '../../../../lib/flow/task-unit/model/types';

export function swipeAction(dx:number,dy:number,blocked:boolean):'move'|'done'|null {
  if(blocked || Math.abs(dx)<64 || Math.abs(dy)>30 || Math.abs(dx)<Math.abs(dy)*2)return null;
  return dx<0?'move':'done';
}
export function dropTarget(element:Element|null,store:TuStore):{element:HTMLElement;target:Destination}|null{
  const closest=element?.closest<HTMLElement>('[data-tu-line],[data-tu-folder-target],[data-tu-place]');
  if(!closest)return null;
  if(closest.dataset.tuLine && store.getTask(closest.dataset.tuLine))return {element:closest,target:{rowId:closest.dataset.tuLine}};
  if(closest.hasAttribute('data-tu-folder-target'))return {element:closest,target:{folderId:closest.dataset.tuFolderTarget||null}};
  const group=closest.closest<HTMLElement>('[data-tu-place]');
  if(!group)return null;
  const unit=group.dataset.tuUnit;
  if(!unit || !['none','day','week','month','year'].includes(unit))return null;
  return {element:group,target:{when:{do_unit:unit as TuUnit,do_date:group.dataset.tuDate||null},
    ...(group.hasAttribute('data-tu-folder-id')?{folderId:group.dataset.tuFolderId||null}:{}),parentId:group.dataset.tuParentId||null}};
}
/**
 * A line under the lifted task (its own 하위 할 일, any depth) is not a place for it (transferTasks would do nothing): it is
 * not marked, and letting go there leaves the task where it was (Codex QA folder-rows FIX 1, 12/11).
 */
export function underLifted(store:Pick<TuStore,'getTask'>,lifted:string,rowId:string|undefined){
  const seen=new Set<string>();
  for(let id=rowId;id && !seen.has(id);id=store.getTask(id)?.parent_id??undefined){if(id===lifted)return true;seen.add(id);}
  return false;
}
type Events={store:TuStore;active:()=>boolean;lift:(id:string|null)=>void;drop:(id:string,dest:Destination)=>void;
  move:(id:string)=>void;done:(id:string)=>void;
  /** 옮기기 v2 (preview accounts, loaded with the preview parts): with a view, a still 0.45 s press anywhere on a line
   *  lifts it and the view draws the drag (buzz, ghost, edge scroll). Released where it was lifted: hold. */
  view?:DragView;hold?:(id:string)=>void;
  /** Lines are being chosen: no swipes; a drag of a chosen line takes them all. */
  selecting?:()=>boolean;
  /** The place's words while a line is over it ("내일로 옮기기"). */
  label?:(target:Destination)=>string};
/**
 * What a lifted line looks like while it moves (actions/move-v2-drag.ts); again calls the drop check after a scroll.
 * 오늘 화면 정리 2 — D5: `over` lets the view take the point first (the bottom band, [시간표], a timetable cell; true when it
 * did), `drop` lets it take the release over a timetable cell (true when it committed it).
 */
export type DragView={lift:(source:HTMLElement,id:string,y:number,body:boolean,again:()=>void)=>void;move:(x:number,y:number)=>void;stop:()=>void;
  over?:(x:number,y:number,id:string)=>boolean;drop?:(x:number,y:number,id:string)=>boolean};
export function listenGestures(scope:HTMLElement,actions:Events){
  let press:{id:string;x:number;y:number;handle:boolean;mouse:boolean;drag:boolean;blocked:boolean;body:boolean;only:boolean;
    lastX:number;lastY:number;liftX:number;liftY:number}|null=null;
  let hold:ReturnType<typeof setTimeout>|undefined,mark:HTMLElement|null=null,source:HTMLElement|null=null;
  let swallowed:{until:number;id:string;x:number;y:number}|null=null;
  let composing=false;
  // A repeat occurrence's drag goes to the timetable only; the list's date places are not its targets.
  const listDrop=(id:string)=>readDragId(id).kind==='task';
  function unmark(){if(mark){delete mark.dataset.tuDrop;delete mark.dataset.tuDropLabel;delete mark.dataset.tuDropEdge;}mark=null;}
  function dragTarget(x:number,y:number){
    const hit=dropTarget(document.elementFromPoint(x,y),actions.store);
    // The undated folder group has no date header to drop on before its first row.
    if(hit?.target.rowId && source?.closest('[data-v14-date-group="z-undated"]')?.contains(hit.element)){
      const {top,height}=hit.element.getBoundingClientRect();
      hit.target.rowEdge=y<top+height/2?'before':'after';
    }
    return hit;
  }
  function stop(){
    clearTimeout(hold);hold=undefined;press=null;
    if(source)delete source.dataset.tuLifted;source=null;
    unmark();actions.view?.stop();delete scope.dataset.tuDragging;
    actions.lift(null);
  }
  function lift(body:boolean){
    if(!press || press.blocked)return;
    press.drag=true;press.body=body;press.liftX=press.lastX;press.liftY=press.lastY;
    if(source)source.dataset.tuLifted='true';actions.lift(press.id);
    if(!actions.view || !source)return;
    scope.dataset.tuDragging='true';
    actions.view.lift(source,press.id,press.lastY,body,()=>{if(press)over(press.lastX,press.lastY);});
  }
  function over(x:number,y:number){
    if(!press)return;
    if(actions.view?.over?.(x,y,press.id) || !listDrop(press.id)){unmark();return;}
    const hit=dragTarget(x,y);
    // The lifted line's own place is not a target (it stays where it was), nor a line under it.
    const own=!!hit && (!!source && (hit.element===source || source.contains(hit.element)) || underLifted(actions.store,press.id,hit.target.rowId));
    const next=own?null:hit?.element??null;
    if(next!==mark){unmark();if(next && hit){next.dataset.tuDrop='true';if(actions.label)next.dataset.tuDropLabel=actions.label(hit.target);}mark=next;}
    if(mark && hit?.target.rowEdge)mark.dataset.tuDropEdge=hit.target.rowEdge;
  }
  function begin(target:EventTarget|null,x:number,y:number,mouse:boolean){
    stop();
    if(!actions.active() || !(target instanceof Element))return;
    // [data-tu-drag]: a row that is not a written line (a 하는 중 row) but moves like one; drag only, no swipes.
    const line=target.closest<HTMLElement>('[data-tu-line],[data-tu-drag]'),id=line?.dataset.tuLine??line?.dataset.tuDrag,only=!!line?.dataset.tuDrag;
    if(!line || !id || !actions.store.getTask(id)){
      // 오늘 화면 정리 2 — D5: a repeat row lifts after the same long press (the old '끌기 잠금' is gone). It moves this
      // occurrence only, onto the timetable; no swipes.
      const row=!mouse && actions.view?target.closest<HTMLElement>('[data-tu-repeat]'):null,rid=row?.dataset.tuRepeat,day=row?.dataset.tuOccDay;
      if(!row || !rid || !day)return;
      const active=document.activeElement,editing=!!active && active!==document.body && row.contains(active);
      if(!canLiftRepeat({status:row.dataset.tuOccStatus,editing,composing,readOnly:actions.store.readOnly,
        onControl:!!target.closest('button,input,select,a,[data-tu-no-gesture]')}))return;
      press={id:repeatDragId(rid,day),x,y,handle:false,mouse:false,drag:false,blocked:false,body:false,only:true,lastX:x,lastY:y,liftX:x,liftY:y};
      source=row;hold=setTimeout(()=>lift(true),LONG_PRESS_MS);
      return;
    }
    const handle=!!target.closest('[data-tu-handle],[data-tu-grip]'),chooser=!!target.closest('[data-tu-select-line]');
    if(only && !actions.view)return;
    if(mouse && !handle || !handle && (target.closest('button,input,[data-tu-no-gesture]') && !chooser && !only || target===document.activeElement))return;
    press={id,x,y,handle,mouse,drag:false,blocked:false,body:false,only,lastX:x,lastY:y,liftX:x,liftY:y};
    source=line;
    if(handle && !mouse)hold=setTimeout(()=>lift(false),400);
    else if(!handle && !mouse && actions.view){
      const active=document.activeElement,editing=!!active && active!==document.body && line.contains(active);
      if(canLiftLine({editing,composing,blank:line.querySelector<HTMLElement>('textarea[data-tu-title]')?.dataset.tuBlank==='true',
        readOnly:actions.store.readOnly,modal:false}))hold=setTimeout(()=>lift(true),LONG_PRESS_MS);
    }
  }
  function track(x:number,y:number,e:Event){
    if(!press)return;
    press.lastX=x;press.lastY=y;
    const dx=x-press.x,dy=y-press.y;
    if(!press.drag && press.mouse && Math.hypot(dx,dy)>4)lift(false);
    if(!press.drag && (Math.abs(dy)>10 && Math.abs(dy)>Math.abs(dx) || press.handle && Math.hypot(dx,dy)>10)){
      clearTimeout(hold);press.blocked=true;
    }
    // Moved before the long press ended: the finger is scrolling (or swiping), the line does not lift.
    if(!press.drag && !press.handle && !press.mouse && Math.hypot(dx,dy)>=PRESS_SLOP_PX)clearTimeout(hold);
    if(press.drag){
      if(e.cancelable)e.preventDefault();
      actions.view?.move(x,y);
      over(x,y);
    }else if(!press.handle && !press.only && !press.blocked && !actions.selecting?.() && Math.abs(dx)>16 && Math.abs(dx)>2*Math.abs(dy) && e.cancelable)e.preventDefault();
  }
  function finish(x:number,y:number,e?:Event){
    if(!press)return;
    const p=press,action=actions.selecting?.() || p.only?null:swipeAction(x-p.x,y-p.y,p.blocked);
    if(p.drag){
      // A long press released where it lifted is the old long press (자세히); moved, it is a drop: on a timetable cell the
      // view commits it (D5), else a list place takes a task line.
      if(p.body && Math.hypot(x-p.liftX,y-p.liftY)<PRESS_SLOP_PX)actions.hold?.(p.id);
      else if(!actions.view?.drop?.(x,y,p.id) && listDrop(p.id)){const hit=dragTarget(x,y);
        if(hit && !(source && (hit.element===source || source.contains(hit.element))) && !underLifted(actions.store,p.id,hit.target.rowId))actions.drop(p.id,hit.target);}
      swallowed={until:Date.now()+400,id:p.id,x,y};
      // No click, mouse or focus after the touch (the title must not open for writing).
      if(!p.mouse && e?.cancelable)e.preventDefault();
    }else if(!p.handle && action){actions[action](p.id);swallowed={until:Date.now()+400,id:p.id,x,y};}
    stop();
  }
  const touchStart=(e:TouchEvent)=>{if(e.touches.length!==1){stop();return;}
    begin(e.target,e.touches[0].clientX,e.touches[0].clientY,false);};
  const touchMove=(e:TouchEvent)=>{if(e.touches.length!==1){stop();return;}track(e.touches[0].clientX,e.touches[0].clientY,e);};
  const touchEnd=(e:TouchEvent)=>{if(e.changedTouches[0])finish(e.changedTouches[0].clientX,e.changedTouches[0].clientY,e);};
  const down=(e:PointerEvent)=>{if(e.pointerType==='mouse' && e.button===0)begin(e.target,e.clientX,e.clientY,true);};
  // A press on the grip never starts a text selection (Codex r2 #1).
  const grab=(e:Event)=>{if(e.target instanceof Element && e.target.closest('[data-tu-grip]') && e.cancelable)e.preventDefault();};
  const move=(e:PointerEvent)=>{if(press?.mouse)track(e.clientX,e.clientY,e);};
  const up=(e:PointerEvent)=>{if(press?.mouse)finish(e.clientX,e.clientY);};
  const click=(e:MouseEvent)=>{if(!swallowed || e.detail===0 || Date.now()>swallowed.until)return;
    const id=e.target instanceof Element?e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine:undefined;
    if(id===swallowed.id || Math.hypot(e.clientX-swallowed.x,e.clientY-swallowed.y)<8){
      e.preventDefault();e.stopImmediatePropagation();swallowed=null;
    }};
  // The phone's own long-press menu (text selection, callout) does not open over a line that is being pressed.
  const context=(e:MouseEvent)=>{if(e.target instanceof Element && e.target.closest('[data-tu-handle],[data-tu-grip]') || actions.view && press && !press.mouse)e.preventDefault();};
  const compose=(e:CompositionEvent)=>{composing=e.type!=='compositionend';if(composing){clearTimeout(hold);if(press && !press.drag)press.blocked=true;}};
  scope.addEventListener('touchstart',touchStart,{passive:true});scope.addEventListener('touchmove',touchMove,{passive:false});
  scope.addEventListener('touchend',touchEnd);scope.addEventListener('touchcancel',stop);
  scope.addEventListener('pointerdown',down);scope.addEventListener('contextmenu',context);
  scope.addEventListener('pointerdown',grab);scope.addEventListener('mousedown',grab);scope.addEventListener('selectstart',grab);
  document.addEventListener('compositionstart',compose,true);document.addEventListener('compositionend',compose,true);
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('blur',stop);
  window.addEventListener('click',click,true);
  return ()=>{stop();scope.removeEventListener('touchstart',touchStart);scope.removeEventListener('touchmove',touchMove);
    scope.removeEventListener('touchend',touchEnd);scope.removeEventListener('touchcancel',stop);scope.removeEventListener('pointerdown',down);
    document.removeEventListener('compositionstart',compose,true);document.removeEventListener('compositionend',compose,true);
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('blur',stop);
    window.removeEventListener('click',click,true);scope.removeEventListener('contextmenu',context);
    scope.removeEventListener('pointerdown',grab);scope.removeEventListener('mousedown',grab);scope.removeEventListener('selectstart',grab);};
}
