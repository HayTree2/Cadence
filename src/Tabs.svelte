<script lang="ts">
 // The phone's bottom bar. Tap a section, or hold the bar and slide: the highlight follows the finger
 // and opens the section it is let go over.
 import {untrack,type Component} from 'svelte';
 import {calm} from './motion';
 import {buzz} from './gestures';
 type Tab={id:string,label:string,tab:string,icon:Component<any>};
 let {tabs,at,choose}:{tabs:Tab[],at:number,choose:(id:string)=>void}=$props();
 let bar:HTMLElement,pill:HTMLElement;
 let held=$state(false),near=$state(untrack(()=>at));
 // Where the highlight is and wants to be, counted in tabs.
 let x=untrack(()=>Math.max(at,0)),goal=x,speed=0,size=1,frame=0,then=0;
 $effect(()=>{if(at<0){near=-1;return}if(!untrack(()=>held)){goal=at;wake()}});
 function wake(){if(!frame){then=performance.now();frame=requestAnimationFrame(step)}}
 // A damped spring that stops once it has landed, so nothing runs while the bar is still.
 function step(now:number){
  const dt=Math.min((now-then)/1000,.024),[pull,drag]=held?[1100,58]:[420,31],full=held?1.12:1;then=now;
  speed+=((goal-x)*pull-speed*drag)*dt;x+=speed*dt;size+=(full-size)*Math.min(1,dt*16);
  const landed=calm()||Math.abs(goal-x)<.002&&Math.abs(speed)<.02&&Math.abs(full-size)<.002;
  if(landed){x=goal;speed=0;size=calm()?1:full}
  const over=Math.max(0,Math.min(tabs.length-1,Math.round(x)));
  if(over!==near&&(held||at>=0)){near=over;if(held)buzz()}
  // It stretches along the way it moves, like a drop.
  const stretch=Math.min(Math.abs(speed)*.022,.24);
  pill.style.transform=`translateX(${x*100}%) scale(${size+stretch},${size-stretch*.5})`;
  frame=landed?0:requestAnimationFrame(step);
 }
 let id=-1,from=0,timer=0;
 function aim(px:number){
  const box=bar.getBoundingClientRect(),pad=parseFloat(getComputedStyle(bar).paddingLeft),end=tabs.length-1;
  const to=(px-box.left-pad)/(box.width-pad*2)*tabs.length-.5;
  // Past either end it gives a little.
  goal=to<0?Math.max(to,-1)*.12:to>end?end+Math.min(to-end,1)*.12:to;wake();
 }
 function grab(px:number){clearTimeout(timer);held=true;bar.setPointerCapture(id);buzz(12);aim(px)}
 function down(e:PointerEvent){
  if(!e.isPrimary||e.button)return;
  id=e.pointerId;from=e.clientX;clearTimeout(timer);timer=window.setTimeout(()=>grab(from),180);
 }
 function follow(e:PointerEvent){
  if(e.pointerId!==id)return;
  if(held)aim(e.clientX);else if(Math.abs(e.clientX-from)>8)grab(e.clientX);
 }
 function drop(e:PointerEvent){
  if(e.pointerId!==id)return;
  id=-1;clearTimeout(timer);if(!held)return;
  held=false;goal=Math.max(0,Math.min(tabs.length-1,Math.round(goal)));
  if(e.type==='pointerup')choose(tabs[goal].id);else goal=Math.max(at,0);
  wake();
 }
 $effect(()=>()=>{cancelAnimationFrame(frame);clearTimeout(timer)});
</script>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (sliding is an extra way to press the buttons inside) -->
<nav class={['tabs',{held,away:near<0}]} aria-label="Sections" bind:this={bar} onpointerdown={down} onpointermove={follow} onpointerup={drop} onpointercancel={drop} oncontextmenu={e=>e.preventDefault()}>
 <i class="pill" aria-hidden="true" bind:this={pill} style:width={`calc((100% - 12px)/${tabs.length})`} style:transform={`translateX(${untrack(()=>x)*100}%)`}></i>
 {#each tabs as item,i (item.id)}
  <button class={{selected:near===i}} aria-label={item.label} aria-current={at===i?'page':undefined} onclick={()=>choose(item.id)}><item.icon size={22}/>{item.tab}</button>
 {/each}
</nav>
