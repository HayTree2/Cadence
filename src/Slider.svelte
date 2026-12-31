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
 let pressed=false,moved=false,pace:number|undefined,until=0;
 $effect(()=>{
  const to=value,small=Math.abs(to-shown.target)<=slack,ms=calm()?0:pace??(small?0:320);
  // The song moving on must not cut a glide short.
  if(small&&pace===undefined&&performance.now()<until)return;
  pace=undefined;until=performance.now()+ms;void shown.set(to,{duration:ms});
 });
 function input(e:Event&{currentTarget:HTMLInputElement}){
  pace=!pressed?0:moved?90:320;moved=true;move(e.currentTarget.valueAsNumber);
 }
</script>
<svelte:window onpointerup={()=>pressed=false}/>
<input type="range" aria-label={label} min="0" {max} {step} value={shown.current} style:--fill={`${shown.current/max*100}%`}
 onpointerdown={()=>{pressed=true;moved=false}} oninput={input} onchange={done} onpointercancel={()=>{pressed=false;cancel?.()}}/>
