<script lang="ts">
 import {onMount} from 'svelte';
 import {X} from '@lucide/svelte';
 import {equalizer,bands,presets,setGains} from './sound.svelte';
 let {close,fail}:{close:()=>void,fail:(e:unknown)=>void}=$props();
 let box:HTMLDialogElement;
 const set=(gains:number[])=>setGains(gains).catch(fail);
 onMount(()=>box.showModal());
</script>
<dialog class="equalizer" bind:this={box} aria-label="Equalizer" onclose={close}>
 <form method="dialog">
  <h2>Equalizer<button class="icon" title="Close"><X size={21}/></button></h2>
  <div class="presets">
   {#each presets as [name,gains] (name)}
    <button type="button" class={['chip',{on:gains.join()===equalizer.gains.join()}]} onclick={()=>set(gains)}>{name}</button>
   {/each}
  </div>
  <div class="bands">
   {#each bands as band,i (band)}
    <label><output>{equalizer.gains[i]>0?'+':''}{equalizer.gains[i]}</output>
     <div class="slot"><input type="range" min="-12" max="12" step="1" aria-label={`${band} hertz`} value={equalizer.gains[i]}
      style={`--fill:${(equalizer.gains[i]+12)/24*100}%`}
      oninput={e=>set(equalizer.gains.map((g,n)=>n===i?Number(e.currentTarget.value):g))}/></div>
     <span>{band}</span></label>
   {/each}
  </div>
  <p>Changes are heard straight away.</p>
 </form>
</dialog>
<style>
 .presets{display:flex;flex-wrap:wrap;gap:8px}.presets .on{border-color:var(--accent);color:var(--accent)}
 .bands{display:flex;justify-content:space-between;margin:18px 0 6px}
 label{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:12px}
 /* A normal slider turned on its side: Linux's web view cannot draw a vertical one. */
 .slot{position:relative;width:24px;height:150px}
 .bands input{position:absolute;left:50%;top:50%;width:150px;border:0;background:transparent;transform:translate(-50%,-50%) rotate(-90deg)}
</style>
