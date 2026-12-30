<script lang="ts">
 import { Play,Pause,Shuffle,Repeat,Repeat1,SkipForward,SkipBack,Volume2,VolumeX,Heart,ListMusic,Maximize2,Minimize2,SlidersHorizontal,MicVocal,Music2,ChevronDown,Youtube } from '@lucide/svelte';
 import { art,largeArt,time,type Track } from './library';
 import type {Playback} from './playback.svelte';
 import {look,imageURL} from './look.svelte';
 import Lyrics from './Lyrics.svelte';
 import {lyrics,loadLyrics} from './songtext.svelte';
 import {desktop} from './library';
 let {player:p, like, queue, toggle, showQueue, showEqualizer}:{showEqualizer:()=>void;player:Playback;like:(track:Track)=>void;queue:boolean;toggle:()=>void;showQueue:()=>void}=$props();
 let track=$derived(p.current);
 let video=$derived(track?.source==='youtube');
 let focus=$state(false);
 // The song screen is what lyrics are shown on; leaving it closes them.
 let staged=$derived(!!track&&(video?p.expanded:focus));
 let reading=$derived(lyrics.open&&staged);
 // Set when the lyrics button was what opened the song screen, so closing them goes straight back.
 let direct=false;
 function closeLyrics(){lyrics.open=false;if(direct){direct=false;focus=false;p.expanded=false}}
 $effect(()=>{if(!focus&&!p.expanded){direct=false;lyrics.open=false}});
 function toggleLyrics(){
  if(reading){closeLyrics();return}
  direct=!staged;lyrics.open=true;if(video)p.expanded=true;else focus=true;
 }
 $effect(()=>{if(desktop)void loadLyrics().catch(()=>{})});
 // Behind the song screen: the wallpaper if there is one, otherwise the song's own picture.
 let wall=$derived(imageURL(look.image)||(track&&art(track))||'');
 let scrub=$state<number|null>(null);
 let pos=$derived(scrub??p.position);
 function commit(){if(scrub!==null)p.seek(scrub); scrub=null}
</script>
<!-- A click in the video would leave the keyboard with YouTube, so hand it back to the app. -->
<svelte:window onkeydown={e=>{if(e.key==='Escape'){focus=false;p.expanded=false}}} onblur={()=>setTimeout(()=>{if(document.activeElement instanceof HTMLIFrameElement)document.activeElement.blur()},100)}/>
<!-- The video shows only on the song's own screen. Elsewhere the player is hidden, not destroyed, so audio continues. -->
<div class={['dock',{open:video&&p.expanded,own:p.own}]}>
 {#if video&&wall}<div class="dockblur" aria-hidden="true" style:background-image={`url("${wall}")`}></div>{/if}
 <div class="dockhead">
  {#if p.embed}<button class={['icon',{enabled:p.own}]} aria-pressed={p.own} onclick={()=>p.setOwn(!p.own)} title={p.own?"Hide YouTube's controls":"YouTube's own controls (to skip an ad)"}><Youtube/></button>{/if}
  <button class="icon" onclick={()=>p.expanded=false} title="Hide video"><ChevronDown/></button>
 </div>
 <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Space does the same) -->
 <div class="videohost" bind:this={p.videoHost} onclick={toggle}></div>
</div>
{#if focus&&!video&&track}
 <div class={['focusview',{walled:wall}]}>
  {#if wall}<div class="dockblur" aria-hidden="true" style:background-image={`url("${wall}")`}></div>{/if}
  <button class="icon" title="Minimize" onclick={()=>focus=false}><ChevronDown size={28}/></button>
  {#if art(track)}<img src={largeArt(track)} alt="Album cover" onerror={e=>{const i=e.currentTarget as HTMLImageElement,small=track?art(track):'';if(i.src!==small)i.src=small}}/>{:else}<Music2 size={112}/>{/if}
  <h2>{track.title}</h2><p>{track.artist} • {track.album}</p>
 </div>
{/if}
{#if reading&&track}
 <Lyrics player={p} {track} {wall}/>
 <button class="icon closelyrics" title="Hide lyrics" onclick={closeLyrics}><ChevronDown size={28}/></button>
{/if}
<footer class={{stage:video?p.expanded:focus&&!!track}}>
 <div class="now">
  <button class="nowinfo" title="Now playing" disabled={!track} onclick={()=>video?p.expanded=!p.expanded:focus=!focus}>
   <span class="cover">{#if track&&art(track)}<img src={art(track)} alt="" onerror={e=>(e.currentTarget as HTMLImageElement).hidden=true}/>{:else}<Music2/>{/if}</span>
   <span class="cut"><strong>{track?.title||'Nothing playing'}</strong><small>{track?.artist||'Choose a track'}</small></span>
  </button>
  {#if track}<button class={['icon',{accent:track.liked}]} title={track.liked?'Unlike':'Like song'} onclick={()=>track&&like(track)}><Heart size={18} fill={track.liked?'currentColor':'none'}/></button>{/if}
 </div>
 <div class="transport">
  <div class="controls">
   <button class={['icon',{enabled:p.shuffle}]} aria-pressed={p.shuffle} title="Shuffle" onclick={()=>p.setShuffle()}><Shuffle size={18}/></button>
   <button class="icon skip" title="Previous" onclick={()=>p.previous()}><SkipBack size={19} fill="currentColor"/></button>
   <button class="play" title={p.playing?'Pause':'Play'} onclick={toggle}>{#if p.playing}<Pause size={19} fill="currentColor" strokeWidth={2.6}/>{:else}<Play size={19} fill="currentColor" strokeWidth={2.6}/>{/if}</button>
   <button class="icon skip" title="Next" onclick={()=>p.next()}><SkipForward size={19} fill="currentColor"/></button>
   <button class={['icon',{enabled:p.repeat>0}]} title={['Repeat off','Repeat all','Repeat one'][p.repeat]} onclick={()=>p.cycleRepeat()}>{#if p.repeat===2}<Repeat1 size={18}/>{:else}<Repeat size={18}/>{/if}</button>
  </div>
  <div class="timeline"><span>{time(pos)}</span>
   <input type="range" aria-label="Seek" min="0" max={p.duration||1} step="0.1" value={pos} style:--fill={`${pos/(p.duration||1)*100}%`} oninput={e=>scrub=e.currentTarget.valueAsNumber} onchange={commit} onpointercancel={()=>scrub=null}/>
   <span>{time(p.duration)}</span>
  </div>
 </div>
 <div class="utilities">
  {#if desktop}<button class={['icon',{enabled:reading}]} aria-pressed={reading} title="Lyrics" disabled={!track} onclick={toggleLyrics}><MicVocal size={20}/></button>{/if}
  <button class="icon" title="Equalizer" onclick={showEqualizer}><SlidersHorizontal size={20}/></button>
  <button class={['icon',{enabled:queue}]} title="Queue" onclick={()=>{focus=false;showQueue()}}><ListMusic size={21}/></button>
  <button class="icon volume" title={p.volume?'Mute':'Unmute'} onclick={()=>p.mute()}>{#if p.volume}<Volume2 size={21}/>{:else}<VolumeX size={21}/>{/if}</button>
  <input type="range" aria-label="Volume" step="0.01" min="0" max="1" value={p.volume} style:--fill={`${p.volume*100}%`} oninput={(e)=>p.setVolume(e.currentTarget.valueAsNumber)}/>
  <button class="icon expand" title="Toggle now playing" disabled={!track} onclick={()=>video?p.expanded=!p.expanded:focus=!focus}>{#if video?p.expanded:focus}<Minimize2 size={18}/>{:else}<Maximize2 size={18}/>{/if}</button>
 </div>
</footer>
