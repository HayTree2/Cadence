<script lang="ts">
 import {onMount} from 'svelte';
 import {UserRound,Music2,Disc3} from '@lucide/svelte';
 import {summary,type Entry} from './stats';
 let {flush}:{flush:()=>Promise<unknown>|undefined}=$props();
 let top=$state<(Entry|undefined)[]>([]),loaded=$state(false);
 const kinds=[{label:'Top artist',icon:UserRound},{label:'Top song',icon:Music2},{label:'Top album',icon:Disc3}];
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
   <ul>
    {#each top as entry,i (i)}
     {const kind=$derived(kinds[i])}
     <li>
      <span class={['cover',{round:i===0}]}><kind.icon size={20}/>{#if entry?.art}<img src={entry.art} alt="" onerror={e=>(e.currentTarget as HTMLImageElement).hidden=true}/>{/if}</span>
      <span class="words"><small>{kind.label}</small><strong class="cut">{entry?.name??'Nothing yet'}</strong>{#if entry}<small class="cut">{#if entry.detail}<span>{entry.detail}</span>{/if}<span>{listened(entry.seconds)}</span></small>{/if}</span>
     </li>
    {/each}
   </ul>
  {:else}<p>Play some music. Your top artist, song and album of the last 7 days show up here.</p>{/if}
 </section>
{/if}
<style>
 .week{display:grid;gap:12px;margin-top:28px;animation:enter .35s var(--ease) backwards}
 ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px;margin:0;padding:0;list-style:none}
 li{display:flex;gap:12px;align-items:center;min-width:0;animation:enter .4s var(--ease) backwards;animation-delay:calc(sibling-index()*50ms)}
 p{color:var(--soft)}
 .cover{width:60px;border-radius:var(--r-m)}
 .cover.round{border-radius:30px}
 .cover img{position:absolute;inset:0}
 .words{display:grid;min-width:0}
 strong{font-weight:500}
 small{color:var(--muted)}
 small span+span{margin-left:10px}
 @container stage (max-width:640px){ul{grid-template-columns:1fr}.cover{width:48px}}
</style>
