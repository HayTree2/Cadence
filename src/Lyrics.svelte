<script lang="ts">
 import {Music2} from '@lucide/svelte';
 import {art,largeArt,type Track} from './library';
 import {lyrics,lookup,parse,setOnline,type Line} from './songtext.svelte';
 import type {Playback} from './playback.svelte';
 let {player:p,track,wall}:{player:Playback,track:Track,wall:string}=$props();
 let lines=$state<Line[]>([]),timed=$state(false),online=$state(false),note=$state('');
 let box=$state<HTMLDivElement>();
 let id=$derived(`${track.source}:${track.locator}`),long=$derived(p.duration>0);
 $effect(()=>{
  // Looked up again for a new song, when its length becomes known, or when online search is switched.
  const song=id;void long;void lyrics.online;let stale=false;
  lines=[];note='Looking for lyrics…';
  (async()=>{
   try{
    const result=await lookup($state.snapshot(track) as Track,p.duration||track.duration);
    if(stale||song!==id)return;
    if(!result){note=lyrics.online?'No lyrics found for this song.':'This song has no lyrics of its own. Online search is off.';return}
    ({lines,timed}=parse(result.text));online=result.online;note='';
   }catch{if(!stale)note='Could not load lyrics. Check your connection.'}
  })();
  return ()=>{stale=true};
 });
 let now=$derived(timed?lines.filter(l=>l.at<=p.position+.25).length-1:-1);
 $effect(()=>{
  const line=box?.querySelector<HTMLElement>(`[data-n="${Math.max(now,0)}"]`);
  if(box&&line&&timed)box.scrollTo({top:line.offsetTop-box.clientHeight/2+line.clientHeight/2,behavior:'smooth'});
 });
</script>
<div class="lyrics">
 {#if wall}<div class="dockblur" aria-hidden="true" style:background-image={`url("${wall}")`}></div>{/if}
 <div class="side">
  {#if art(track)}<img src={largeArt(track)} alt="Album cover" onerror={e=>{const i=e.currentTarget as HTMLImageElement,small=art(track);if(i.src!==small)i.src=small}}/>{:else}<Music2 size={96}/>{/if}
  <h2>{track.title}</h2><p>{track.artist}</p>
 </div>
 <div class="words">
  <div class="scroll" bind:this={box}>
   {#if !timed&&!note&&lines.length}<p class="note">lyrics are not synced</p>{/if}
{#if note}<p class="note">{note}</p>
   {:else}{#each lines as line,i (i)}
    {#if timed}<button data-n={i} class={{singing:i===now}} onclick={()=>p.seek(line.at)}>{line.text||'♪'}</button>
    {:else}<p>{line.text||' '}</p>{/if}
   {/each}{/if}
  </div>
  <label><input type="checkbox" checked={lyrics.online} onchange={e=>void setOnline(e.currentTarget.checked)}/>Search online{#if online&&!note}{' · lyrics from LRCLIB'}{/if}</label>
 </div>
</div>
<style>
 .lyrics{position:fixed;inset:0;z-index:8;overflow:hidden;background:var(--bg);display:flex;justify-content:center;gap:48px;padding:calc(var(--title) + 56px) 32px 200px;color:#fff}
 .side{display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;width:min(34vw,360px);gap:8px}
 .side img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:16px}
 .side p{margin:0;opacity:.75}
 .words{flex:1;max-width:620px;min-height:0;display:flex;flex-direction:column;gap:10px}
 .scroll{position:relative;flex:1;overflow-y:auto;padding:0 12px;display:flex;flex-direction:column;align-items:flex-start;gap:6px;scrollbar-width:none}
 .scroll>:first-child{margin-top:auto}.scroll>:last-child{margin-bottom:auto}
 button,.scroll p{flex:none;border:0;background:none;color:#fff;text-align:left;margin:0;padding:3px 0;font-size:24px;font-weight:700;line-height:1.35;text-shadow:0 1px 4px #000}
 .scroll button{display:block}
 button{opacity:.45;transition:opacity .2s}button.singing{opacity:1}
 button.singing{color:var(--accent)}
 .scroll .note{font-size:16px;font-weight:500}
 label{display:flex;gap:8px;align-items:center;font-size:12px;opacity:.8}
 @media(max-width:759px){
  .lyrics{padding:calc(var(--title) + 56px) 18px 178px}
  .side{display:none}
  button,.scroll p{font-size:20px}
 }
</style>
