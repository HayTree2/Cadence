<script lang="ts">
 // Songs to start from, above the library on the Home page.
 import {onMount} from 'svelte';
 import {Music2,Play,RefreshCcw} from '@lucide/svelte';
 import {art,broken,byId,preview,time,type Track} from './library';
 import {chart,picks,recent,type Shelf} from './shelves';
 let {current,play,menu,flush,fail}:{current?:Track,play:(ids:number[],index:number)=>void,menu:(e:MouseEvent,t:Track)=>void,flush:()=>Promise<unknown>|undefined,fail:(e:unknown)=>void}=$props();
 let lately=$state.raw<Shelf[]>([]),top=$state.raw<Shelf[]>([]),mine=$state.raw<Shelf[]>([]),from=$state.raw<string[]>([]),turn=0,busy=$state(false);
 const shelves=$derived([{name:'Jump back in',note:'',songs:lately},{name:'Picked for you',note:from.length?`Because you like ${new Intl.ListFormat('en').format(from)}`:'',songs:mine},{name:'Top chart',note:'From Deezer',songs:top}].filter(s=>s.songs.length));
 const quiet=(what:string)=>(e:unknown)=>console.warn(`[home] ${what}`,e);
 async function played(){await flush();lately=await recent()}
 async function choose(){const p=await picks(turn);mine=p.songs;from=p.from??[]}
 async function others(){busy=true;turn++;try{await choose()}catch(e){fail(e)}finally{busy=false}}
 onMount(()=>{
  void played().catch(quiet('no recent songs'));void choose().catch(quiet('no picks'));void chart().then(c=>top=c.songs).catch(quiet('no chart'));
  const timer=setInterval(()=>{if(!document.hidden)void played().catch(()=>{})},30000);return ()=>clearInterval(timer);
 });
 // Songs take their ids when they are needed: one may have been saved to the library since.
 const start=(songs:Shelf[],i:number)=>void preview(songs).then(ids=>play(ids,i)).catch(fail);
 function options(e:MouseEvent,song:Shelf){
  e.preventDefault();e.stopPropagation();const at={type:'contextmenu',clientX:e.clientX,clientY:e.clientY} as MouseEvent;
  void preview([song]).then(([id])=>byId(id)).then(t=>{if(t)menu(at,t)}).catch(fail);
 }
</script>
{#each shelves as shelf (shelf.name)}
 <section aria-label={shelf.name}>
  <div class="head"><h2>{shelf.name}</h2>{#if shelf.note}<small class="cut">{shelf.note}</small>{/if}
   {#if shelf.songs===mine}<button class="icon" title="Other picks" disabled={busy} onclick={others}><RefreshCcw size={18}/></button>{/if}
   <button class="icon" title={`Play ${shelf.name}`} onclick={()=>start(shelf.songs,0)}><Play size={18} fill="currentColor"/></button></div>
  <ul>
   {#each shelf.songs.slice(0,6) as song,i (song.source+song.locator)}
    {const picture=$derived(art(song as Track))}
    <li><button class={{on:current?.source===song.source&&current.locator===song.locator}} onclick={()=>start(shelf.songs,i)} oncontextmenu={e=>options(e,song)}>
     <span class="cover"><Music2 size={20}/>{#if picture}<img src={picture} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={()=>broken.add(song.art)}/>{/if}</span>
     <span class="words"><strong class="cut">{song.title}</strong><small class="cut">{song.artist}</small></span>
     {#if song.duration}<small>{time(song.duration)}</small>{/if}
    </button></li>
   {/each}
  </ul>
 </section>
{/each}
<style>
 section{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin-top:28px;animation:enter .35s var(--ease) backwards}
 .head{display:flex;align-items:center;gap:8px}
 .head small{flex:1}
 h2{flex:none;margin-right:auto}
 .head:has(small) h2{margin-right:4px}
 ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 12px;margin:0 -8px;padding:0;list-style:none}
 li{min-width:0}
 li button{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;padding:8px;border-radius:var(--r-m);text-align:left}
 .cover{width:48px}
 .cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
 .words{display:grid;flex:1;min-width:0}
 strong{font-weight:500}
 small{color:var(--muted)}
 .on strong{color:var(--accent)}
 @media(hover:hover){li button:hover{background:var(--well)}}
 @container stage (max-width:900px){ul{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @container stage (max-width:560px){ul{grid-template-columns:1fr}}
</style>
