<script lang="ts">
 import {onMount} from 'svelte';
 import {Tween} from 'svelte/motion';
 import {quintOut} from 'svelte/easing';
 import {calm,hold} from './motion';
 import {X} from '@lucide/svelte';
 import {equalizer,bands,presets,setGains} from './sound.svelte';
 let {close,fail}:{close:()=>void,fail:(e:unknown)=>void}=$props();
 let box:HTMLDialogElement;
 const set=(gains:number[])=>setGains(gains).catch(fail);
 // A preset glides every band to its place. A band being dragged follows the hand.
 const shown=new Tween([...equalizer.gains],{easing:quintOut});let byHand=false,gliding=$state(false);
 $effect(()=>{
  const still=byHand||calm();byHand=false;gliding=!still;
  void shown.set([...equalizer.gains],{duration:still?0:420}).then(()=>gliding=false);
 });
 onMount(()=>box.showModal());
</script>
<dialog class="equalizer" bind:this={box} aria-label="Equalizer" onclose={close} out:hold>
 <form method="dialog">
  <h2>Equalizer<button class="icon" title="Close"><X size={20}/></button></h2>
  <div class="presets">
   {#each presets as [name,gains] (name)}
    <button type="button" class="chip" aria-pressed={gains.join()===equalizer.gains.join()} onclick={()=>set(gains)}>{name}</button>
   {/each}
  </div>
  <div class="bands">
   {#each bands as band,i (band)}
    <label><output>{equalizer.gains[i]>0?'+':''}{equalizer.gains[i]}</output>
     <div class="slot"><input type="range" min="-12" max="12" step={gliding?'any':1} aria-label={`${band} hertz`} value={shown.current[i]}
      style={`--fill:${(shown.current[i]+12)/24*100}%`}
      oninput={e=>{byHand=true;set(equalizer.gains.map((g,n)=>n===i?Math.round(Number(e.currentTarget.value)):g))}}/></div>
     <span>{band}</span></label>
   {/each}
  </div>
 </form>
</dialog>
<style>
 .presets{display:flex;flex-wrap:wrap;gap:6px}
 .presets [aria-pressed=true]{background:var(--tonal);color:var(--on-tonal);border-radius:18px}
 .bands{display:flex;justify-content:space-between;padding:20px 12px 16px;border-radius:var(--r-l);background:var(--stage)}
 label{justify-items:center;gap:8px;min-width:44px;font-size:12px;font-variant-numeric:tabular-nums}
 label span{color:var(--soft);font-weight:400}
 /* A normal slider turned on its side: Linux's web view cannot draw a vertical one. */
 .slot{position:relative;width:32px;height:168px}
 .bands input{position:absolute;left:50%;top:50%;width:168px;height:32px;transform:translate(-50%,-50%) rotate(-90deg)}
</style>
