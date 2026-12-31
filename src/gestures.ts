// Touch, for the phone layout.
import {MediaQuery} from 'svelte/reactivity';

/** True while the page has the phone layout. Same width as in phone.css. */
export const phone=new MediaQuery('max-width:759px');

/** A light tick under the finger, where the device has one. */
export const buzz=(ms=8)=>{navigator.vibrate?.(ms)};

type Axis='x'|'y';
/** Follows one finger along the first axis it moves on. `takes` says whether that direction means anything here. */
export function swipe({takes,move,end}:{takes:(axis:Axis,way:number)=>boolean,move:(axis:Axis,by:number)=>void,
 /** `speed` is in pixels per millisecond, and 0 when the finger stopped before letting go. */
 end:(axis:Axis,by:number,speed:number)=>void}){
 return (node:HTMLElement)=>{
  let id=-1,x=0,y=0,axis:Axis|undefined,last=0,at=0,speed=0;
  const down=(e:PointerEvent)=>{
   if(!phone.current||!e.isPrimary||e.button||(e.target as Element).closest('input'))return;
   id=e.pointerId;x=e.clientX;y=e.clientY;axis=undefined;speed=last=0;at=e.timeStamp;
  };
  const follow=(e:PointerEvent)=>{
   if(e.pointerId!==id)return;
   const dx=e.clientX-x,dy=e.clientY-y;
   if(!axis){
    if(Math.hypot(dx,dy)<10)return;
    const main:Axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
    if(!takes(main,Math.sign(main==='x'?dx:dy))){id=-1;return}
    axis=main;node.setPointerCapture(id);
   }
   const by=axis==='x'?dx:dy,passed=e.timeStamp-at;
   if(passed>0){speed=(by-last)/passed*.6+speed*.4;last=by;at=e.timeStamp}
   move(axis,by);
  };
  const up=(e:PointerEvent)=>{
   if(e.pointerId!==id)return;
   id=-1;if(axis)end(axis,last,e.type==='pointercancel'||e.timeStamp-at>90?0:speed);
  };
  node.addEventListener('pointerdown',down);node.addEventListener('pointermove',follow);
  node.addEventListener('pointerup',up);node.addEventListener('pointercancel',up);
  return ()=>{node.removeEventListener('pointerdown',down);node.removeEventListener('pointermove',follow);node.removeEventListener('pointerup',up);node.removeEventListener('pointercancel',up)};
 };
}
