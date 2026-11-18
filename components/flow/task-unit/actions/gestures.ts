import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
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
type Events={store:TuStore;active:()=>boolean;lift:(id:string|null)=>void;drop:(id:string,dest:Destination)=>void;
  move:(id:string)=>void;done:(id:string)=>void};
export function listenGestures(scope:HTMLElement,actions:Events){
  let press:{id:string;x:number;y:number;handle:boolean;mouse:boolean;drag:boolean;blocked:boolean}|null=null;
  let hold:ReturnType<typeof setTimeout>|undefined,mark:HTMLElement|null=null,source:HTMLElement|null=null;
  let swallowed:{until:number;id:string;x:number;y:number}|null=null;
  function stop(){
    clearTimeout(hold);hold=undefined;press=null;
    if(source)delete source.dataset.tuLifted;source=null;
    if(mark)delete mark.dataset.tuDrop;mark=null;actions.lift(null);
  }
  function begin(target:EventTarget|null,x:number,y:number,mouse:boolean){
    stop();
    if(!actions.active() || !(target instanceof Element))return;
    const id=target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine;
    if(!id || !actions.store.getTask(id))return;
    const handle=!!target.closest('[data-tu-handle]');
    if(mouse && !handle || !handle && (target.closest('button,input,[data-tu-no-gesture]') || target===document.activeElement))return;
    press={id,x,y,handle,mouse,drag:false,blocked:false};
    source=target.closest<HTMLElement>('[data-tu-line]');
    if(handle && !mouse)hold=setTimeout(()=>{if(press && !press.blocked){press.drag=true;if(source)source.dataset.tuLifted='true';actions.lift(press.id);}},400);
  }
  function track(x:number,y:number,e:Event){
    if(!press)return;
    const dx=x-press.x,dy=y-press.y;
    if(!press.drag && press.mouse && Math.hypot(dx,dy)>4){press.drag=true;if(source)source.dataset.tuLifted='true';actions.lift(press.id);}
    if(!press.drag && (Math.abs(dy)>10 && Math.abs(dy)>Math.abs(dx) || press.handle && Math.hypot(dx,dy)>10)){
      clearTimeout(hold);press.blocked=true;
    }
    if(press.drag){
      if(e.cancelable)e.preventDefault();
      const next=dropTarget(document.elementFromPoint(x,y),actions.store)?.element??null;
      if(next!==mark){if(mark)delete mark.dataset.tuDrop;if(next)next.dataset.tuDrop='true';mark=next;}
    }else if(!press.handle && !press.blocked && Math.abs(dx)>16 && Math.abs(dx)>2*Math.abs(dy) && e.cancelable)e.preventDefault();
  }
  function finish(x:number,y:number){
    if(!press)return;
    const p=press,action=swipeAction(x-p.x,y-p.y,p.blocked);
    if(p.drag){const hit=dropTarget(document.elementFromPoint(x,y),actions.store);
      if(hit)actions.drop(p.id,hit.target);swallowed={until:Date.now()+400,id:p.id,x,y};
    }else if(!p.handle && action){actions[action](p.id);swallowed={until:Date.now()+400,id:p.id,x,y};}
    stop();
  }
  const touchStart=(e:TouchEvent)=>{if(e.touches.length!==1){stop();return;}
    begin(e.target,e.touches[0].clientX,e.touches[0].clientY,false);};
  const touchMove=(e:TouchEvent)=>{if(e.touches.length!==1){stop();return;}track(e.touches[0].clientX,e.touches[0].clientY,e);};
  const touchEnd=(e:TouchEvent)=>{if(e.changedTouches[0])finish(e.changedTouches[0].clientX,e.changedTouches[0].clientY);};
  const down=(e:PointerEvent)=>{if(e.pointerType==='mouse' && e.button===0)begin(e.target,e.clientX,e.clientY,true);};
  const move=(e:PointerEvent)=>{if(press?.mouse)track(e.clientX,e.clientY,e);};
  const up=(e:PointerEvent)=>{if(press?.mouse)finish(e.clientX,e.clientY);};
  const click=(e:MouseEvent)=>{if(!swallowed || e.detail===0 || Date.now()>swallowed.until)return;
    const id=e.target instanceof Element?e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine:undefined;
    if(id===swallowed.id || Math.hypot(e.clientX-swallowed.x,e.clientY-swallowed.y)<8){
      e.preventDefault();e.stopImmediatePropagation();swallowed=null;
    }};
  const context=(e:MouseEvent)=>{if(e.target instanceof Element && e.target.closest('[data-tu-handle]'))e.preventDefault();};
  scope.addEventListener('touchstart',touchStart,{passive:true});scope.addEventListener('touchmove',touchMove,{passive:false});
  scope.addEventListener('touchend',touchEnd);scope.addEventListener('touchcancel',stop);
  scope.addEventListener('pointerdown',down);scope.addEventListener('contextmenu',context);
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('blur',stop);
  window.addEventListener('click',click,true);
  return ()=>{stop();scope.removeEventListener('touchstart',touchStart);scope.removeEventListener('touchmove',touchMove);
    scope.removeEventListener('touchend',touchEnd);scope.removeEventListener('touchcancel',stop);scope.removeEventListener('pointerdown',down);
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('blur',stop);
    window.removeEventListener('click',click,true);scope.removeEventListener('contextmenu',context);};
}
