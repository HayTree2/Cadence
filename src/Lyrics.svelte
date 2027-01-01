<script lang="ts">
 import {Music2,ExternalLink} from '@lucide/svelte';
 import {openPage} from './streaming';
 import {art,broken,largeArt,type Track} from './library';
 import Scene from './Scene.svelte';
 import {lyrics,lookup,parse,setOnline,saveOwn,drafts,type Line} from './songtext.svelte';
 import type {Playback} from './playback.svelte';
 import {hold,pop} from './motion';
 let {player:p,track,wall,movie}:{player:Playback,track:Track,wall:string,movie:string}=$props();
 let lines=$state.raw<Line[]>([]),timed=$state(false),online=$state(false),entry=$state<number|null>(null),note=$state('');
 let box=$state<HTMLDivElement>();
 let own=$state(false),raw=$state(''),saved=$state(0),failed=$state('');
 // The song being written about stays fixed, so the next one starting does not take the words with it.
 let writing=$state<{key:string,track:Track,text:string}|null>(null);
 let id=$derived(`${track.source}:${track.locator}`),long=$derived(p.duration>0);
 $effect(()=>{
  // Looked up again for a new song, when its length becomes known, or when online search is switched.
  const song=id;void long;void lyrics.online;void saved;let stale=false;
  lines=[];own=false;entry=null;raw='';failed='';note='Looking for lyrics…';
  (async()=>{
   try{
    const result=await lookup($state.snapshot(track) as Track,p.duration||track.duration);
    if(stale||song!==id)return;
    if(!result){note=lyrics.online?'No lyrics found for this song.':'This song has no lyrics of its own. Online search is off.';return}
    ({lines,timed}=parse(result.text));online=result.online;entry=result.id??null;own=!!result.own;raw=result.text;note='';
   }catch{if(!stale)note='Could not load lyrics. Check your connection.'}
  })();
  return ()=>{stale=true};
 });
 let now=$derived(timed?lines.filter(l=>l.at<=p.position+.25).length-1:-1);
 $effect(()=>{
  const line=box?.querySelector<HTMLElement>(`[data-n="${Math.max(now,0)}"]`);
  if(box&&line&&timed)box.scrollTo({top:line.offsetTop-box.clientHeight/2+line.clientHeight/2,behavior:'smooth'});
 });
 function write(){writing={key:id,track:$state.snapshot(track) as Track,text:drafts.get(id)??raw};failed=''}
 function cancel(){if(writing)drafts.delete(writing.key);writing=null}
 async function keep(text:string){
  const song=writing?.track??($state.snapshot(track) as Track),key=writing?.key??id;
  try{await saveOwn(song,text);drafts.delete(key);writing=null;saved++}catch{failed='Could not save your lyrics.'}
 }
</script>
<div class="lyrics" in:pop={{ms:320}} out:pop={{ms:200}}>
 <Scene {movie} {wall}/>
 <div class="side">
  <span class="sleeve">{#key art(track)}{#if art(track)}<img in:pop={{scale:.96,ms:420}} out:hold={{ms:420}} src={largeArt(track)} alt="Album cover" onerror={e=>{const i=e.currentTarget as HTMLImageElement,small=art(track);if(i.src!==small)i.src=small;else broken.add(track.art)}}/>{:else}<Music2 size={96}/>{/if}{/key}</span>
  <h2>{track.title}</h2><p>{track.artist}</p>
 </div>
 <div class="words">
  {#if writing}
   <p class="for">Lyrics for <strong>{writing.track.title}</strong>. One line per row. To follow the song, start a line with its time, like [1:05].</p>
   <textarea aria-label="Your lyrics" bind:value={writing.text} oninput={()=>writing&&drafts.set(writing.key,writing.text)}></textarea>
   <div class="foot"><button class="chip" type="button" onclick={()=>writing&&keep(writing.text)}>Save</button><button class="chip" type="button" onclick={cancel}>Cancel</button>{#if failed}<small role="alert">{failed}</small>{/if}</div>
  {:else}
  <div class="scroll" bind:this={box}>
   {#if !timed&&!note&&lines.length}<p class="note">These lyrics are not timed to the song.</p>{/if}
   {#if note}<p class="note" role="status">{note}</p>
   {:else}{#each lines as line,i (i)}
    {#if timed}<button data-n={i} class={{singing:i===now}} onclick={()=>p.seek(line.at)}>{line.text||'♪'}</button>
    {:else}<p>{line.text||' '}</p>{/if}
   {/each}{/if}
  </div>
  <div class="foot"><label><input type="checkbox" checked={lyrics.online} onchange={e=>void setOnline(e.currentTarget.checked)}/>Search online</label>{#if own}<small>Your lyrics</small>{:else if online&&!note}{#if entry}<button class="source" type="button" title="Open these lyrics on lrclib.net" onclick={()=>openPage(`https://lrclib.net/tracks/${entry}`)}>From LRCLIB <ExternalLink size={13}/></button>{:else}<small>From LRCLIB</small>{/if}{/if}
   {#if !lyrics.online||own}<button class="chip" type="button" onclick={write}>{own?'Edit':'Write lyrics'}</button>{/if}
   {#if own}<button class="chip" type="button" onclick={()=>keep('')}>Remove mine</button>{/if}</div>
  {/if}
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
 .scroll button,.scroll p{flex:none;padding:2px 0;font-size:clamp(22px,2.3vw,30px);font-weight:600;line-height:1.35;overflow-wrap:anywhere}
 .scroll button{display:block;color:var(--art-soft);opacity:.62;transform:scale(.95);transform-origin:left;transition:opacity .3s,color .3s,transform .45s var(--ease)}
 .scroll button.singing{color:var(--accent);opacity:1;transform:none}
 .source{display:flex;align-items:center;gap:4px;min-height:36px;color:var(--art-soft);font-size:13px;text-decoration:underline;text-underline-offset:3px}
 .for{color:var(--art-soft);font-size:13px}
 textarea{flex:1;min-height:0;resize:none;padding:14px 16px;font:inherit;font-size:16px;line-height:1.6;color:var(--on-art);border:1px solid rgb(248 246 247 / .2);border-radius:var(--r-l);background:rgb(13 12 13 / .5);user-select:text}
 .foot .chip{color:var(--on-art);background:rgb(248 246 247 / .12)}
 .foot{flex-wrap:wrap}
 .scroll .note{font-size:16px;font-weight:500;color:var(--art-soft)}
 .foot,label{display:flex;align-items:center;gap:8px;color:var(--art-soft);font-size:13px}
 .foot{gap:16px}
 label{min-height:36px;cursor:pointer}
 /* A switch in the player's white, with a round knob like the sliders. */
 label input{appearance:none;width:32px;height:18px;margin:0;border-radius:9px;background:radial-gradient(circle at 9px 50%,var(--knob,#fff) 6px,transparent 6.5px) rgb(248 246 247 / .26);cursor:pointer;transition:background-color .16s,background-position .16s var(--ease)}
 label input:checked{--knob:var(--art-bg);background-color:var(--on-art);background-position:14px 0}
 @media(hover:hover){.scroll button:hover{opacity:1}}
 @media(max-width:759px){
  .lyrics{padding:calc(var(--top) + 64px) 24px calc(var(--low) + 368px)}
  .side{display:none}
 }
 @media(min-width:760px) and (max-height:500px){
  .lyrics{justify-content:flex-start;padding:16px 0 16px calc(env(safe-area-inset-left,0px) + 80px)}
  .side{display:none}
  .words{max-width:38vw}
 }
</style>
