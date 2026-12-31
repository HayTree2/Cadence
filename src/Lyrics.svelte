<script lang="ts">
 import {Music2} from '@lucide/svelte';
 import {art,largeArt,type Track} from './library';
 import {lyrics,lookup,parse,setOnline,type Line} from './songtext.svelte';
 import type {Playback} from './playback.svelte';
 import {hold,pop} from './motion';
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
<div class="lyrics" in:pop={{ms:320}} out:pop={{ms:200}}>
 {#if wall}{#key wall}<div class="dockblur" aria-hidden="true" style:background-image={`url("${wall}")`} in:pop={{ms:600}} out:hold={{ms:600}}></div>{/key}{/if}
 <div class="side">
  <span class="sleeve">{#key art(track)}{#if art(track)}<img in:pop={{scale:.96,ms:420}} out:hold={{ms:420}} src={largeArt(track)} alt="Album cover" onerror={e=>{const i=e.currentTarget as HTMLImageElement,small=art(track);if(i.src!==small)i.src=small}}/>{:else}<Music2 size={96}/>{/if}{/key}</span>
  <h2>{track.title}</h2><p>{track.artist}</p>
 </div>
 <div class="words">
  <div class="scroll" bind:this={box}>
   {#if !timed&&!note&&lines.length}<p class="note">These lyrics are not timed to the song.</p>{/if}
   {#if note}<p class="note" role="status">{note}</p>
   {:else}{#each lines as line,i (i)}
    {#if timed}<button data-n={i} class={{singing:i===now}} onclick={()=>p.seek(line.at)}>{line.text||'♪'}</button>
    {:else}<p>{line.text||' '}</p>{/if}
   {/each}{/if}
  </div>
  <div class="foot"><label><input type="checkbox" checked={lyrics.online} onchange={e=>void setOnline(e.currentTarget.checked)}/>Search online</label>{#if online&&!note}<small>From LRCLIB</small>{/if}</div>
 </div>
</div>
<style>
 .lyrics{position:fixed;inset:0;z-index:8;overflow:hidden;display:flex;justify-content:center;align-items:center;gap:clamp(32px,6vw,96px);padding:calc(var(--title) + 24px) clamp(24px,5vw,80px) 208px}
 .side{flex:none;width:min(32vw,46dvh,400px)}
 .side img{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:var(--r-xl)}
 .sleeve{margin-bottom:20px}
 .side{--from:-40px 0;animation:enter .5s var(--ease)}
 .side h2{overflow-wrap:anywhere}
 .side p{margin-top:4px;color:var(--art-soft);font-size:15px}
 .words{flex:1;max-width:640px;min-height:0;height:100%;display:flex;flex-direction:column;gap:12px}
 .scroll{position:relative;flex:1;overflow-y:auto;display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:32px 0;scrollbar-width:none;mask-image:linear-gradient(transparent,#000 48px,#000 calc(100% - 48px),transparent)}
 .scroll>*{--from:0 16px;animation:enter .45s var(--ease) backwards}
 .scroll>:first-child{margin-top:auto}
 .scroll>:last-child{margin-bottom:auto}
 button,.scroll p{flex:none;padding:2px 0;font-size:clamp(22px,2.3vw,30px);font-weight:600;line-height:1.35;overflow-wrap:anywhere}
 button{display:block;color:var(--art-soft);opacity:.62;transform:scale(.95);transform-origin:left;transition:opacity .3s,color .3s,transform .45s var(--ease)}
 button.singing{color:var(--on-art);opacity:1;transform:none}
 .scroll .note{font-size:16px;font-weight:500;color:var(--art-soft)}
 .foot,label{display:flex;align-items:center;gap:8px;color:var(--art-soft);font-size:13px}
 .foot{gap:16px}
 label{min-height:36px;cursor:pointer}
 /* A switch in the player's white, with a round knob like the sliders. */
 label input{appearance:none;width:32px;height:18px;margin:0;border-radius:9px;background:radial-gradient(circle at 9px 50%,var(--knob,#fff) 6px,transparent 6.5px) rgb(248 246 247 / .26);cursor:pointer;transition:background-color .16s,background-position .16s var(--ease)}
 label input:checked{--knob:var(--art-bg);background-color:var(--on-art);background-position:14px 0}
 @media(hover:hover){button:hover{opacity:1}}
 @media(max-width:759px){
  .lyrics{padding:calc(var(--title) + 64px) 20px 264px}
  .side{display:none}
 }
</style>
