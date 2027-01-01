<script lang="ts">
 import {onMount} from 'svelte';
 import {Tween} from 'svelte/motion';
 import {quintOut} from 'svelte/easing';
 import {calm,hold} from './motion';
 import {AudioLines,Gauge,SlidersHorizontal,X} from '@lucide/svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {engine} from './library';
 import {mixing,setFade,setEven,equalizer,bands,presets,setGains,custom,setCustom,effects,effectPresets,setEffects,quality,setQuality,type Effects} from './sound.svelte';
 let {file,transcoding,close,fail}:{file:string,transcoding:boolean,close:()=>void,fail:(e:unknown)=>void}=$props();
 const qualityLabel=engine?'Streaming bitrate':'Highest YouTube bitrate';
 let box:HTMLDialogElement;
 const tabs=[{name:'Effects',icon:AudioLines},{name:'Equalizer',icon:SlidersHorizontal},{name:'Quality',icon:Gauge}];
 let tab=$state('Effects');
 const change=(next:Partial<Effects>)=>setEffects(next).catch(fail);
 const times=(v:number)=>`${v.toFixed(2)}x`;
 const dials:{key:keyof Effects,name:string,min:number,max:number,step:number,say:(v:number)=>string}[]=[
  {key:'speed',name:'Speed (same pitch)',min:.5,max:2,step:.05,say:times},
  {key:'tape',name:'Speed (moves pitch)',min:.5,max:1.5,step:.05,say:times},
  {key:'pitch',name:'Pitch',min:-12,max:12,step:1,say:v=>`${v>0?'+':''}${v} st`},
  {key:'reverb',name:'Reverb',min:0,max:100,step:1,say:v=>`${v}%`},
  {key:'bass',name:'Bass boost',min:0,max:12,step:1,say:v=>`${v?'+':''}${v} dB`},
 ];
 // What the song playing now really has, read from its file.
 let real=$state<number|null>(null);
 $effect(()=>{
  real=null;
  if(tab!=='Quality'||!file)return;
  let stale=false;
  invoke<number|null>('bitrate',{path:file}).then(kbps=>{if(!stale)real=kbps}).catch(()=>{if(!stale)real=null});
  return ()=>{stale=true};
 });
 const set=(gains:number[])=>setGains(gains).catch(fail);
 // A preset glides every band to its place. A band being dragged follows the hand.
 const shown=new Tween([...equalizer.gains],{easing:quintOut});let byHand=false,gliding=$state(false);
 $effect(()=>{
  const still=byHand||calm();byHand=false;gliding=!still;
  void shown.set([...equalizer.gains],{duration:still?0:420}).then(()=>gliding=false);
 });
 onMount(()=>box.showModal());
</script>
<dialog class="equalizer" bind:this={box} aria-label="Sound" onclose={close} out:hold>
 <form method="dialog">
  <h2>Sound<button class="icon" title="Close"><X size={20}/></button></h2>
  <div class="group" role="group" aria-label="Sound sections">{#each tabs as t (t.name)}<button type="button" aria-pressed={tab===t.name} onclick={()=>tab=t.name}><t.icon size={16}/>{t.name}</button>{/each}</div>
  {#if tab==='Effects'}
  <div class="presets">
   {#each effectPresets as [name,values] (name)}
    <button type="button" class="chip" aria-pressed={dials.every(d=>values[d.key]===effects[d.key])} onclick={()=>change(values)}>{name}</button>
   {/each}
  </div>
  {#each dials as d (d.key)}
   <label class="dial"><span><strong>{d.name}</strong><output>{d.say(effects[d.key])}</output></span>
    <input type="range" aria-label={d.name} min={d.min} max={d.max} step={d.step} value={effects[d.key]} style:--fill={`${(effects[d.key]-d.min)/(d.max-d.min)*100}%`} oninput={e=>change({[d.key]:e.currentTarget.valueAsNumber})}/>
   </label>
  {/each}
  {:else if tab==='Quality'}
  <label class="dial"><span><strong>{qualityLabel}</strong><output>{quality.limit} kbps</output></span>
   <input type="range" aria-label={qualityLabel} min="64" max="364" step="4" value={quality.limit} style:--fill={`${(quality.limit-64)/3}%`} oninput={e=>setQuality(e.currentTarget.valueAsNumber).catch(fail)}/>
  </label>
  {#if engine}
   {#if real}<p><strong>Source: {real} kbps</strong></p>{/if}
   {#if transcoding}<p><strong>Playing through Opus at {quality.limit} kbps.</strong></p>{/if}
   <p>Songs from YouTube and SoundCloud change while they play. Up to 192 kbps the highest tones are cut, and up to 128 even more. Above its source a song gains no detail. Your own files keep their quality.</p>
  {:else}
  {#if real}<p><strong>This song plays at {real} kbps.</strong></p>{/if}
  <p>Cadence takes the best stream YouTube has within this limit, from the next song on. Most videos stop at about 130 kbps, and no setting can add detail that is not there.</p>
  <p>Your own files always play at their full bitrate.</p>
  {/if}
  {#if engine}
   <label class="dial"><span><strong>Blend into the next song</strong><output>{mixing.fade?`${mixing.fade} s`:'Off'}</output></span>
    <input type="range" aria-label="Blend into the next song" min="0" max="12" step="1" value={mixing.fade} style:--fill={`${mixing.fade/12*100}%`} oninput={e=>setFade(e.currentTarget.valueAsNumber).catch(fail)}/>
   </label>
   <label class="switch"><span><strong>Equal loudness</strong><small>Quiet and loud songs play at the same level.</small></span><input type="checkbox" role="switch" checked={mixing.even} onchange={e=>setEven(e.currentTarget.checked).catch(fail)}/></label>
  {/if}
  {:else}
  <div class="presets">
   {#each presets as [name,gains] (name)}
    <button type="button" class="chip" aria-pressed={gains.join()===equalizer.gains.join()} onclick={()=>set(gains)}>{name}</button>
   {/each}
   <button type="button" class="chip" disabled={!custom.gains} title={custom.gains?'Your own setting':'Move a slider to make one'} aria-pressed={custom.gains?.join()===equalizer.gains.join()} onclick={()=>custom.gains&&set(custom.gains)}>Custom</button>
  </div>
  <div class="bands">
   {#each bands as band,i (band)}
    <label><output>{equalizer.gains[i]>0?'+':''}{equalizer.gains[i]}</output>
     <div class="slot"><input type="range" min="-12" max="12" step={gliding?'any':1} aria-label={`${band} hertz`} value={shown.current[i]}
      style={`--fill:${(shown.current[i]+12)/24*100}%`}
      oninput={e=>{byHand=true;setCustom(equalizer.gains.map((g,n)=>n===i?Math.round(Number(e.currentTarget.value)):g)).catch(fail)}}/></div>
     <span>{band}</span></label>
   {/each}
  </div>
  {/if}
 </form>
</dialog>
<style>
 @media(min-width:760px){.equalizer{width:460px}}
 .group button{flex:1;background:var(--high);padding:0 8px}
 .group button[aria-pressed=true]{background:var(--tonal)}
 .presets{display:flex;flex-wrap:wrap;gap:6px}
 .presets [aria-pressed=true]{background:var(--tonal);color:var(--on-tonal);border-radius:18px}
 .bands{display:flex;justify-content:space-between;padding:20px 12px 16px;border-radius:var(--r-l);background:var(--stage)}
 .bands label{justify-items:center;gap:8px;min-width:44px;font-size:12px;font-variant-numeric:tabular-nums}
 .bands span{color:var(--soft);font-weight:400}
 /* A normal slider turned on its side: Linux's web view cannot draw a vertical one. */
 .slot{position:relative;width:32px;height:168px}
 .bands input{position:absolute;left:50%;top:50%;width:168px;height:32px;transform:translate(-50%,-50%) rotate(-90deg)}
 /* Thick bars with a flat handle, set apart from the bar by a small gap on each side. */
 .bands input::-webkit-slider-runnable-track{height:10px;border-radius:5px}
 .bands input::-webkit-slider-thumb{width:4px;height:18px;margin-top:-4px;border:0;border-radius:2px;background:var(--lead);box-shadow:4px 0 0 var(--stage),-4px 0 0 var(--stage)}
 .bands input:active::-webkit-slider-thumb{scale:1 1.15;box-shadow:4px 0 0 var(--stage),-4px 0 0 var(--stage)}
</style>
