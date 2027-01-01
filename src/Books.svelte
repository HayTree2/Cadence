<script lang="ts">
 // The audiobook part of the More menu. It stays alive while the menu is shut (only `shown` changes),
 // since the place has to be kept all the time.
 import {BookOpen,BookmarkPlus,Rewind,FastForward,X} from '@lucide/svelte';
 import {time,type Track} from './library';
 import {book,openBook,keepPlace,keepSpeed,setBook,addMark,removeMark} from './places.svelte';
 import {reading,setReading} from './sound.svelte';
 import type {Playback} from './playback.svelte';
 let {player:p,shown}:{player:Playback,shown:boolean}=$props();
 let id=$derived(p.current?`${p.current.source}:${p.current.locator}`:'');
 const skips=[[-60,'1 min'],[-10,'10 sec'],[10,'10 sec'],[60,'1 min']] as const,speeds=[.75,1,1.25,1.5,1.75,2];
 // The place still to go back to. Moving by hand first cancels it.
 let back:number|null=null;
 function go(to:number){back=null;p.seek(to)}
 $effect(()=>{
  const song=id;book.on=false;book.marks=[];
  if(!song)return;
  const track=$state.snapshot(p.current) as Track;
  let stale=false,kept=-10,timer=0,first:number|null=null;back=null;
  void openBook(track).then(found=>{
   if(stale)return;
   book.on=found.position!==null;book.marks=found.marks;back=found.position;
   if(book.on)void setReading(found.speed);
   timer=window.setInterval(()=>{
    if(!book.on){back=null;return}
    // First go back to where it was left, and only then start keeping the place again.
    if(back!==null){
     // Moved on the seek bar while still paused: stay where that put it.
     if(!p.playing){if(first===null)first=p.position;else if(Math.abs(p.position-first)>2)back=null;return}
     if(!p.duration)return;
     if(back>5&&back<p.duration-10&&Math.abs(p.position-back)>5)p.seek(back);
     kept=back;back=null;return;
    }
    if(p.position>0&&Math.abs(p.position-kept)>=1){kept=p.position;void keepPlace(track,kept)}
   },1000);
  }).catch(()=>{});
  return ()=>{stale=true;clearInterval(timer);void setReading(1)};
 });
 const now=()=>$state.snapshot(p.current) as Track;
 async function toggle(on:boolean){back=null;if(!on)void setReading(1);await setBook(now(),on,p.position)}
 async function pace(rate:number){await setReading(rate);await keepSpeed(now(),rate)}
</script>
{#if shown&&p.current}
 <label class="switch"><BookOpen size={18}/><span><strong>Audiobook mode</strong><small>Keeps your place, speed and bookmarks.</small></span><input type="checkbox" role="switch" aria-label="Audiobook mode for this file" checked={book.on} onchange={e=>void toggle(e.currentTarget.checked)}/></label>
 {#if book.on}
  <div class="skips">{#each skips as [by,name] (by)}<button type="button" title="{by<0?'Back':'Forward'} {name}" onclick={()=>go(p.position+by)}>{#if by<0}<Rewind size={16}/>{:else}<FastForward size={16}/>{/if}{name}</button>{/each}</div>
  <div class="speeds" role="group" aria-label="Reading speed">{#each speeds as rate (rate)}<button type="button" aria-pressed={reading.rate===rate} onclick={()=>void pace(rate)}>{rate}×</button>{/each}</div>
  <button type="button" class="add" onclick={()=>void addMark(now(),p.position)}><BookmarkPlus size={16}/>Bookmark {time(p.position)}</button>
  {#each book.marks as mark (mark.id)}
   <div class="mark"><button type="button" onclick={()=>go(mark.at)}>{time(mark.at)}</button><button type="button" title="Remove bookmark" onclick={()=>void removeMark(now(),mark.id)}><X size={14}/></button></div>
  {/each}
 {/if}
{/if}
<style>
 /* The menu is dark in both themes, so the switch takes its colours from there. */
 label.switch{--text:var(--on-art);--soft:rgb(248 246 247 / .7);--rail:rgb(248 246 247 / .3);gap:12px;margin-top:8px;padding:12px;border-top:1px solid rgb(248 246 247 / .14);font-size:14px}
 label span{flex:1;min-width:0}
 label small{font-size:12px}
 label :global(svg){flex:none}
 .skips{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:4px}
 .skips button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:44px;border-radius:var(--r-l);background:rgb(248 246 247 / .08);font-size:11px}
 .speeds{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin-bottom:4px}
 .speeds button{min-height:32px;padding:0;justify-content:center;border-radius:var(--r-l);background:rgb(248 246 247 / .08);font-size:11px}
 .speeds [aria-pressed=true]{color:#111;background:var(--accent)}
 .add,.mark{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;border-radius:var(--r-l);font-size:13px}
 .add{padding:0 12px;background:rgb(248 246 247 / .08)}
 .mark button{min-height:36px;padding:0 12px;border-radius:var(--r-l);font-variant-numeric:tabular-nums}
 .mark button:first-child{flex:1;text-align:left}
 @media(hover:hover){.skips button:hover,.speeds button:hover:not([aria-pressed=true]),.add:hover,.mark button:hover{background:rgb(248 246 247 / .16)}}
</style>
