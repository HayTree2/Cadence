<script lang="ts">
 // A range whose knob glides. A click travels there, a drag trails the hand a touch, and keys act at once.
 import {untrack} from 'svelte';
 import {Tween} from 'svelte/motion';
 import {quintOut} from 'svelte/easing';
 import {calm} from './motion';
 let {value,max,step,label,slack=0,move,done,cancel}:{value:number,max:number,step:number,label:string,
  /** Changes up to this size, like a song moving on, are shown without a glide. */
  slack?:number,move:(value:number)=>void,done?:()=>void,cancel?:()=>void}=$props();
 const shown=new Tween(untrack(()=>value),{easing:quintOut});
 let pressed=false,moved=false,gliding=false,pace:number|undefined,until=0;
 $effect(()=>{
  const to=value,small=Math.abs(to-shown.target)<=slack,ms=calm()?0:pace??(small?0:320);
  // The song moving on must not cut a glide short.
  if(small&&pace===undefined&&performance.now()<until)return;
  pace=undefined;until=performance.now()+ms;void shown.set(to,{duration:ms});
 });
 function input(e:Event&{currentTarget:HTMLInputElement}){
  pace=!pressed?0:moved?90:320;moved=true;move(e.currentTarget.valueAsNumber);
 }
 // The browser takes a press on the knob as holding it, and reports nothing. When the knob was only
 // gliding by, the place that was clicked is meant.
 function release(e:PointerEvent&{currentTarget:HTMLInputElement}){
  if(!pressed||moved||!gliding)return;
  const {left,width}=e.currentTarget.getBoundingClientRect(),knob=12;
  pace=320;move(max*Math.min(1,Math.max(0,(e.clientX-left-knob/2)/(width-knob))));done?.();
 }
</script>
<svelte:window onpointerup={()=>pressed=false}/>
<input type="range" aria-label={label} min="0" {max} {step} value={shown.current} style:--fill={`${shown.current/max*100}%`}
 onpointerdown={()=>{pressed=true;moved=false;gliding=shown.current!==shown.target}} onpointerup={release} oninput={input} onchange={done} onpointercancel={()=>{pressed=false;cancel?.()}}/>
