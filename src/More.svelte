<script lang="ts">
 // Everything the player bar has no room to show: lyrics, visualizer, sound and the sleep timer.
 import {Ellipsis,MicVocal,AudioWaveform,SlidersHorizontal,Moon} from '@lucide/svelte';
 import {desktop,engine} from './library';
 import {sleep,setSleep} from './sleep.svelte';

 import Books from './Books.svelte';
 import type {Playback} from './playback.svelte';
 let {player,reading,visual,has,lyrics,visualizer,equalizer}:{player:Playback,reading:boolean,visual:boolean,has:boolean,lyrics:()=>void,visualizer:()=>void,equalizer:()=>void}=$props();
 let open=$state(false),now=$state(Date.now());
 let root=$state<HTMLSpanElement>();
 const choices=[[null,'Off'],[15,'15 min'],[30,'30 min'],[60,'1 hour'],['song','End of song'],['album','End of album']] as const;
 let left=$derived(typeof sleep.choice==='number'?Math.max(1,Math.ceil((sleep.until-now)/60000)):0);
 $effect(()=>{if(!open)return;now=Date.now();const t=setInterval(()=>now=Date.now(),5000);return ()=>clearInterval(t)});
 function run(action:()=>void){open=false;action()}
</script>
<svelte:window onpointerdown={e=>{if(open&&!root?.contains(e.target as Node))open=false}} onkeydown={e=>{if(e.key==='Escape')open=false}}/>
<span class="more" bind:this={root}>
 <button class={['icon',{enabled:open||reading||visual||sleep.choice!==null}]} aria-expanded={open} title="More" onclick={()=>open=!open}><Ellipsis size={20}/></button>
 <div class="menu" hidden={!open} role="group" aria-label="More">
   {#if desktop}<button type="button" class={{on:reading}} disabled={!has} onclick={()=>run(lyrics)}><MicVocal size={18}/>Lyrics</button>{/if}
   {#if engine}<button type="button" class={{on:visual}} disabled={!has} onclick={()=>run(visualizer)}><AudioWaveform size={18}/>Visualizer</button>{/if}
   <button type="button" onclick={()=>run(equalizer)}><SlidersHorizontal size={18}/>Sound and effects</button>
   <h3><Moon size={14}/>Sleep timer{#if left}<small>{left} min left</small>{/if}</h3>
   <div class="times">{#each choices as [choice,name] (name)}<button type="button" aria-pressed={sleep.choice===choice} onclick={()=>setSleep(choice)}>{name}</button>{/each}</div>
  <Books {player} shown={open}/>
 </div>
</span>
<style>
 .more{display:flex}
 .menu{position:fixed;right:12px;bottom:calc(var(--player) + 8px);z-index:30;width:264px;max-height:calc(100dvh - var(--player) - 56px);overflow-y:auto;padding:8px;border-radius:var(--r-xl);color:var(--on-art,#f8f6f7);background:rgb(20 19 20 / .96);box-shadow:0 12px 40px rgb(0 0 0 / .45);text-align:left}
 .menu[hidden]{display:none}
 .menu>button{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;height:44px;padding:0 12px;border-radius:var(--r-l);font-size:14px}
 .menu>button:disabled{opacity:.4}
 .menu>button.on{color:var(--accent)}
 h3{display:flex;align-items:center;gap:8px;margin:8px 0;padding:8px 12px 0;border-top:1px solid rgb(248 246 247 / .14);font-size:12px;font-weight:600}
 h3 small{margin-left:auto;font-weight:400;opacity:.7}
 .times{display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px}
 .times button{min-height:36px;padding:4px 2px;white-space:nowrap;border-radius:var(--r-l);background:rgb(248 246 247 / .08);font-size:11.5px}
 .times [aria-pressed=true]{color:#111;background:var(--accent)}
 @media(hover:hover){.menu>button:hover:not(:disabled),.times button:hover:not([aria-pressed=true]){background:rgb(248 246 247 / .16)}}
</style>
