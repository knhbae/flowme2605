import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import { LIFT_VIBRATE_MS, LONG_PRESS_MS, PRESS_SLOP_PX, canLiftLine } from '../../../../lib/flow/task-unit/actions/move-v2';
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
  move:(id:string)=>void;done:(id:string)=>void;
  /** 옮기기 v2 (preview accounts): a still 0.45 s press anywhere on a line lifts it with a short buzz, a ghost follows the
   *  finger, places say where the line goes and the list scrolls at its edges. Released where it was lifted: hold. */
  v2?:boolean;hold?:(id:string)=>void;
  /** Lines are being chosen: no swipes; a drag of a chosen line takes them all (count: how many, for the ghost). */
  selecting?:()=>boolean;count?:(id:string)=>number;
  /** The place's words while a line is over it ("내일로 옮기기"). */
  label?:(target:Destination)=>string;
  /** A long press on a repeat line, which does not move from here. */
  locked?:(row:HTMLElement)=>void};
export function listenGestures(scope:HTMLElement,actions:Events){
  let press:{id:string;x:number;y:number;handle:boolean;mouse:boolean;drag:boolean;blocked:boolean;body:boolean;
    lastX:number;lastY:number;liftX:number;liftY:number}|null=null;
  let hold:ReturnType<typeof setTimeout>|undefined,mark:HTMLElement|null=null,source:HTMLElement|null=null;
  let swallowed:{until:number;id:string;x:number;y:number}|null=null;
  let repeat:{row:HTMLElement;x:number;y:number;fired:boolean}|null=null,composing=false;
  let ghost:HTMLElement|null=null,scroller:HTMLElement|null=null,frame=0;
  function unmark(){if(mark){delete mark.dataset.tuDrop;delete mark.dataset.tuDropLabel;}mark=null;}
  function stop(){
    clearTimeout(hold);hold=undefined;press=null;repeat=null;
    if(source)delete source.dataset.tuLifted;source=null;
    unmark();ghost?.remove();ghost=null;cancelAnimationFrame(frame);frame=0;scroller=null;delete scope.dataset.tuDragging;
    actions.lift(null);
  }
  function scrollerOf(el:HTMLElement):HTMLElement{
    for(let at=el.parentElement;at;at=at.parentElement)
      if(at.scrollHeight>at.clientHeight+1 && /auto|scroll/.test(getComputedStyle(at).overflowY))return at;
    return (document.scrollingElement as HTMLElement|null)??document.documentElement;
  }
  function lift(body:boolean){
    if(!press || press.blocked)return;
    press.drag=true;press.body=body;press.liftX=press.lastX;press.liftY=press.lastY;
    if(source)source.dataset.tuLifted='true';actions.lift(press.id);
    if(!actions.v2 || !source)return;
    if(body){
      try{navigator.vibrate?.(LIFT_VIBRATE_MS);}catch{/* no vibration on this device */}
      const active=document.activeElement;if(active instanceof HTMLElement && source.contains(active))active.blur();
      window.getSelection()?.removeAllRanges();
    }
    scope.dataset.tuDragging='true';scroller=scrollerOf(source);
    const box=source.getBoundingClientRect(),n=actions.count?.(press.id)??1;
    ghost=document.createElement('div');ghost.dataset.tuGhost='';
    const name=document.createElement('span');name.textContent='⋮⋮ '+(actions.store.getTask(press.id)?.title.trim()||'제목 없음');
    const tag=document.createElement('small');tag.textContent=n>1?n+'개 옮기는 중':'끄는 중';
    ghost.append(name,tag);ghost.style.left=box.left+12+'px';ghost.style.width=Math.max(160,box.width-24)+'px';
    ghost.style.top=press.lastY-22+'px';scope.append(ghost);
  }
  function over(x:number,y:number){
    if(!press)return;
    const under=document.elementFromPoint(x,y),hit=dropTarget(under,actions.store);
    // Over the PC time grid, its own preview shows the block; the ghost steps aside.
    if(ghost)ghost.style.visibility=under?.closest('[data-v4-time-panel]')?'hidden':'';
    // The lifted line's own place is not a target (it stays where it was).
    const next=hit && source && (hit.element===source || source.contains(hit.element))?null:hit?.element??null;
    if(next!==mark){unmark();if(next && hit){next.dataset.tuDrop='true';if(actions.label)next.dataset.tuDropLabel=actions.label(hit.target);}mark=next;}
  }
  // Near the list's top or bottom edge the list scrolls while the finger rests there (mockup ①: another day below).
  function edgeScroll(){
    frame=0;if(!press?.drag || !scroller)return;
    const whole=scroller===document.scrollingElement || scroller===document.documentElement;
    const r=whole?{top:0,bottom:window.innerHeight}:scroller.getBoundingClientRect(),edge=56,y=press.lastY;
    const step=y<r.top+edge?-Math.ceil((r.top+edge-y)/5):y>r.bottom-edge?Math.ceil((y-r.bottom+edge)/5):0;
    if(!step)return;
    const before=scroller.scrollTop;scroller.scrollTop+=step;
    if(scroller.scrollTop!==before){over(press.lastX,press.lastY);frame=requestAnimationFrame(edgeScroll);}
  }
  function begin(target:EventTarget|null,x:number,y:number,mouse:boolean){
    stop();
    if(!actions.active() || !(target instanceof Element))return;
    const line=target.closest<HTMLElement>('[data-tu-line]'),id=line?.dataset.tuLine;
    if(!line || !id || !actions.store.getTask(id)){
      // 옮기기 v2 ④: a repeat line says it moves elsewhere ("끌기 잠금"), after the same long press.
      const row=!mouse && actions.v2 && actions.locked?target.closest<HTMLElement>('[data-tu-repeat]'):null;
      if(row && !composing && !actions.store.readOnly){
        repeat={row,x,y,fired:false};
        hold=setTimeout(()=>{if(!repeat)return;repeat.fired=true;actions.locked?.(repeat.row);},LONG_PRESS_MS);
      }
      return;
    }
    const handle=!!target.closest('[data-tu-handle]'),chooser=!!target.closest('[data-tu-select-line]');
    if(mouse && !handle || !handle && (target.closest('button,input,[data-tu-no-gesture]') && !chooser || target===document.activeElement))return;
    press={id,x,y,handle,mouse,drag:false,blocked:false,body:false,lastX:x,lastY:y,liftX:x,liftY:y};
    source=line;
    if(handle && !mouse)hold=setTimeout(()=>lift(false),400);
    else if(!handle && !mouse && actions.v2){
      const active=document.activeElement,editing=!!active && active!==document.body && line.contains(active);
      if(canLiftLine({editing,composing,blank:line.querySelector<HTMLElement>('textarea[data-tu-title]')?.dataset.tuBlank==='true',
        readOnly:actions.store.readOnly,modal:false}))hold=setTimeout(()=>lift(true),LONG_PRESS_MS);
    }
  }
  function track(x:number,y:number,e:Event){
    if(repeat){if(!repeat.fired && Math.hypot(x-repeat.x,y-repeat.y)>=PRESS_SLOP_PX){clearTimeout(hold);repeat=null;}return;}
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
      if(ghost)ghost.style.top=y-22+'px';
      over(x,y);
      if(actions.v2 && !frame)frame=requestAnimationFrame(edgeScroll);
    }else if(!press.handle && !press.blocked && !actions.selecting?.() && Math.abs(dx)>16 && Math.abs(dx)>2*Math.abs(dy) && e.cancelable)e.preventDefault();
  }
  function finish(x:number,y:number,e?:Event){
    if(repeat){const fired=repeat.fired;
      if(fired){swallowed={until:Date.now()+400,id:'',x,y};if(e?.cancelable)e.preventDefault();}
      stop();return;}
    if(!press)return;
    const p=press,action=actions.selecting?.()?null:swipeAction(x-p.x,y-p.y,p.blocked);
    if(p.drag){
      // A long press released where it lifted is the old long press (자세히); moved, it is a drop.
      if(p.body && Math.hypot(x-p.liftX,y-p.liftY)<PRESS_SLOP_PX)actions.hold?.(p.id);
      else{const hit=dropTarget(document.elementFromPoint(x,y),actions.store);
        if(hit && !(source && (hit.element===source || source.contains(hit.element))))actions.drop(p.id,hit.target);}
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
  const move=(e:PointerEvent)=>{if(press?.mouse)track(e.clientX,e.clientY,e);};
  const up=(e:PointerEvent)=>{if(press?.mouse)finish(e.clientX,e.clientY);};
  const click=(e:MouseEvent)=>{if(!swallowed || e.detail===0 || Date.now()>swallowed.until)return;
    const id=e.target instanceof Element?e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine:undefined;
    if(id===swallowed.id || Math.hypot(e.clientX-swallowed.x,e.clientY-swallowed.y)<8){
      e.preventDefault();e.stopImmediatePropagation();swallowed=null;
    }};
  // The phone's own long-press menu (text selection, callout) does not open over a line that is being pressed.
  const context=(e:MouseEvent)=>{if(e.target instanceof Element && e.target.closest('[data-tu-handle]') || actions.v2 && (press && !press.mouse || repeat))e.preventDefault();};
  const compose=(e:CompositionEvent)=>{composing=e.type!=='compositionend';if(composing){clearTimeout(hold);if(press && !press.drag)press.blocked=true;}};
  scope.addEventListener('touchstart',touchStart,{passive:true});scope.addEventListener('touchmove',touchMove,{passive:false});
  scope.addEventListener('touchend',touchEnd);scope.addEventListener('touchcancel',stop);
  scope.addEventListener('pointerdown',down);scope.addEventListener('contextmenu',context);
  document.addEventListener('compositionstart',compose,true);document.addEventListener('compositionend',compose,true);
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('blur',stop);
  window.addEventListener('click',click,true);
  return ()=>{stop();scope.removeEventListener('touchstart',touchStart);scope.removeEventListener('touchmove',touchMove);
    scope.removeEventListener('touchend',touchEnd);scope.removeEventListener('touchcancel',stop);scope.removeEventListener('pointerdown',down);
    document.removeEventListener('compositionstart',compose,true);document.removeEventListener('compositionend',compose,true);
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('blur',stop);
    window.removeEventListener('click',click,true);scope.removeEventListener('contextmenu',context);};
}
