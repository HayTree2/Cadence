<script lang="ts">
 import {onMount} from 'svelte';
 import {MicVocal,Music2,Disc3} from '@lucide/svelte';
 import {summary,type Entry} from './stats';
 let {flush}:{flush:()=>Promise<unknown>|undefined}=$props();
 let top=$state<(Entry|undefined)[]>([]),loaded=$state(false);
 const kinds=[{label:'Top artist',icon:MicVocal},{label:'Top song',icon:Music2},{label:'Top album',icon:Disc3}];
 async function load(){
  try{
   await flush();
   const now=Date.now(),week=await summary({from:now-7*864e5,to:now+1});
   top=[week.artists[0],week.songs[0],week.albums[0]];loaded=true;
  }catch(e){console.warn('[week] could not read listening time',e)}
 }
 onMount(()=>{void load();const timer=setInterval(()=>{if(!document.hidden)void load()},30000);return ()=>clearInterval(timer)});
 const listened=(seconds:number)=>seconds<60?'under a minute':seconds<3600?`${Math.floor(seconds/60)} min`:`${Math.floor(seconds/3600)} hr ${Math.floor(seconds%3600/60)} min`;
</script>
{#if loaded}
 <section class="week" aria-label="Your week">
  <h2>Your week</h2>
  {#if top.some(Boolean)}
   <div>
    {#each top as entry,i (i)}
     {const kind=$derived(kinds[i])}
     <article>
      <span class={['cover',{round:i===0}]}><kind.icon size={24}/>{#if entry?.art}<img src={entry.art} alt="" onerror={e=>(e.currentTarget as HTMLImageElement).hidden=true}/>{/if}</span>
      <span class="words"><small>{kind.label}</small><strong>{entry?.name??'Nothing yet'}</strong><em>{#if entry}{entry.detail?`${entry.detail} · `:''}{listened(entry.seconds)}{/if}</em></span>
     </article>
    {/each}
   </div>
  {:else}<p>Play some music and your top artist, song and album of the last 7 days show up here.</p>{/if}
 </section>
{/if}
<style>
 .week{flex:none;display:grid;gap:10px;margin:18px 0}
 h2{font-size:20px;margin:0}
 div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
 article,p{display:flex;gap:12px;align-items:center;padding:12px;margin:0;border-radius:14px;background:color-mix(in srgb,var(--panel) 85%,transparent);border:1px solid var(--line)}
 p{font-size:13px;color:var(--dim)}
 .cover{position:relative;flex:none;width:60px;height:60px;border-radius:10px;overflow:hidden;display:grid;place-items:center;background:color-mix(in srgb,var(--accent) 22%,var(--panel));color:var(--accent)}
 .cover.round{border-radius:50%}
 .cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .words{display:grid;min-width:0;gap:2px}
 small{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
 strong{font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 em{font-style:normal;font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 @media(max-width:900px){div{grid-template-columns:1fr}}
</style>
