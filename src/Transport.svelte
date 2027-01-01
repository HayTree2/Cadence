<script lang="ts">
 import { Play,Pause,Shuffle,Repeat,Repeat1,SkipForward,SkipBack,Volume2,VolumeX,Heart,ListMusic,Maximize2,Minimize2,Music2,ChevronDown,Youtube } from '@lucide/svelte';
 import { art,broken,largeArt,time,type Track } from './library';
 import type {Playback} from './playback.svelte';
 import {look,imageURL} from './look.svelte';
 import Lyrics from './Lyrics.svelte';
 import {lyrics,loadLyrics} from './songtext.svelte';
 import {android,desktop,engine} from './library';
 import Visualizer from './Visualizer.svelte';
 import Slider from './Slider.svelte';
 import Scene from './Scene.svelte';
 import More from './More.svelte';
 import {book} from './places.svelte';
 import {sleep,setSleep} from './sleep.svelte';
 import {banner} from './media.svelte';
 import {altered} from './sound.svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {calm,grow,hold,pop} from './motion';
 import {buzz,phone,swipe} from './gestures';
 let {player:p, like, queue, toggle, showQueue, showEqualizer}:{showEqualizer:()=>void;player:Playback;like:(track:Track)=>void;queue:boolean;toggle:()=>void;showQueue:()=>void}=$props();
 let track=$derived(p.current);
 let video=$derived(track?.source==='youtube');
 let focus=$state(false);
 // The song screen is what lyrics are shown on; leaving it closes them.
 let visual=$state(false);
 let staged=$derived(!!track&&(visual||(video?p.expanded:focus)));
 let reading=$derived(lyrics.open&&staged&&!visual);
 // Set when the lyrics button was what opened the song screen, so closing them goes straight back.
 let direct=false;
 function closeLyrics(){lyrics.open=false;if(direct){direct=false;focus=false;p.expanded=false}}
 $effect(()=>{if(!focus&&!p.expanded){direct=false;lyrics.open=false}});
 function toggleLyrics(){
  if(reading){closeLyrics();return}
  direct=!staged||visual;visual=false;lyrics.open=true;if(video)p.expanded=true;else focus=true;
 }
 // The visuals follow Cadence's own sound, so YouTube's player gives way to them.
 function toggleVisual(){visual=!visual;if(visual){lyrics.open=direct=focus=false;p.expanded=false}}
 function flip(){if(visual)visual=false;else if(video)p.expanded=!p.expanded;else focus=!focus}
 $effect(()=>{if(desktop)void loadLyrics().catch(()=>{})});
 // A sleep timer with a time stops the music when it runs out, whatever is playing then.
 $effect(()=>{
  if(typeof sleep.choice!=='number')return;
  const timer=setInterval(()=>{if(Date.now()<sleep.until)return;setSleep(null);if(p.playing)p.toggle()},1000);
  return ()=>clearInterval(timer);
 });
 // Behind the song screen: the wallpaper if there is one, otherwise the song's own picture.
 let wall=$derived(imageURL(look.image)||(track&&art(track))||'');
 let movie=$derived(banner(track)||look.video);
 let scrub=$state<number|null>(null);
 let pos=$derived(scrub??p.position);
 function commit(){if(scrub!==null)p.seek(scrub); scrub=null}
 function openSong(){if(video)p.expanded=true;else focus=true}
 // The clock and battery are drawn over the page, so they follow what is behind them.
 $effect(()=>{if(android)void invoke('bars',{light:look.scheme==='light'&&!staged}).catch(()=>{})});
 let bar:HTMLElement;const root=document.documentElement.style,ease='cubic-bezier(.22,1,.36,1)';
 // On a phone the small player is swiped sideways to skip and up to open.
 const flick=swipe({
  takes:(axis,way)=>!staged&&!!track&&(axis==='x'||way<0),
  move(axis,by){
   if(axis==='y')bar.style.setProperty('--lift',`${Math.max(-28,by*.3)}px`);
   else{bar.style.setProperty('--slide',`${by}px`);bar.style.setProperty('--fade',String(Math.min(.8,Math.abs(by)/260)))}
  },
  end(axis,by,speed){
   const name=bar.querySelector('.nowinfo')!,skip=axis==='x'&&(Math.abs(by)>90||Math.abs(speed)>.45&&speed*by>0);
   for(const v of ['--lift','--slide','--fade'])bar.style.removeProperty(v);
   if(axis==='y'){if(by<-40||speed<-.4){buzz();openSong()}else if(!calm())bar.animate([{transform:`translateY(${Math.max(-28,by*.3)}px)`},{}],{duration:320,easing:ease});return}
   const from={transform:`translateX(${by}px)`,opacity:1-Math.min(.8,Math.abs(by)/260)};
   if(!skip){if(!calm())name.animate([from,{}],{duration:320,easing:ease});return}
   const way=Math.sign(by);buzz();if(way<0)p.next();else p.previous();
   if(!calm())name.animate([from,{transform:`translateX(${way*240}px)`,opacity:0,offset:.35},{transform:`translateX(${way*-120}px)`,opacity:0,offset:.36},{}],{duration:460,easing:ease});
  },
 });
 // The song screen is pulled down to put it away.
 const pull=swipe({
  takes:(axis,way)=>axis==='y'&&way>0,
  move:(_,by)=>root.setProperty('--pull',`${Math.max(0,by)}px`),
  end(_,by,speed){
   if(by>140||speed>.6){buzz();focus=false;p.expanded=false;setTimeout(()=>root.removeProperty('--pull'),260);return}
   root.removeProperty('--pull');
   if(!calm())for(const e of document.querySelectorAll('.focusview,footer.stage'))e.animate([{transform:`translateY(${Math.max(0,by)}px)`},{transform:'none'}],{duration:360,easing:ease});
  },
 });
</script>
<!-- A click in the video would leave the keyboard with YouTube, so hand it back to the app. -->
<svelte:window onkeydown={e=>{if(e.key==='Escape'){visual=focus=false;p.expanded=false}}} onblur={()=>setTimeout(()=>{if(document.activeElement instanceof HTMLIFrameElement)document.activeElement.blur()},100)}/>
<!-- The video shows only on the song's own screen. Elsewhere the player is hidden, not destroyed, so audio continues. -->
<div class={['dock',{open:video&&p.expanded,own:p.own}]} {@attach pull}>
 {#if video}<Scene movie={p.expanded?movie:''} {wall}/>{/if}
 <div class="dockhead">
  {#if p.embed&&!altered()}<button class={['icon',{enabled:p.own}]} aria-pressed={p.own} onclick={()=>p.setOwn(!p.own)} title={p.own?"Hide YouTube's controls":"YouTube's own controls (to skip an ad)"}><Youtube size={20}/></button>{/if}
  <button class="icon" onclick={()=>p.expanded=false} title="Hide video"><ChevronDown size={20}/></button>
 </div>
 <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Space does the same) -->
 <div class="videohost" bind:this={p.videoHost} onclick={toggle}></div>
</div>
{#if focus&&!video&&track}
 <div {@attach pull} class={['focusview',{walled:wall||movie}]} in:pop={{ms:320}} out:pop={{ms:240}}>
  <Scene {movie} {wall}/>
  <button class="icon" title="Minimize" onclick={()=>focus=false}><ChevronDown size={24}/></button>
  <span class="sleeve" in:grow={{from:'footer .now .cover'}} out:grow={{from:'footer .now .cover',ms:240}}>{#key art(track)}{#if art(track)}<img in:pop={{scale:.96,ms:420}} out:hold={{ms:420}} src={largeArt(track)} alt="Album cover" onerror={e=>{const i=e.currentTarget as HTMLImageElement,small=track?art(track):'';if(i.src!==small)i.src=small;else if(track)broken.add(track.art)}}/>{:else}<Music2 size={112}/>{/if}{/key}</span>
  {#key track.id}<h2>{track.title}</h2><p>{track.artist}</p><p>{track.album}</p>{/key}
 </div>
{/if}
{#if visual&&track}<Visualizer {track} {wall} playing={p.playing} close={()=>visual=false}/>{/if}
{#if reading&&track}
 <Lyrics player={p} {track} {wall} {movie}/>
 <button class="icon closelyrics" in:pop out:pop={{ms:160}} title="Hide lyrics" onclick={closeLyrics}><ChevronDown size={24}/></button>
{/if}
<footer bind:this={bar} {@attach flick} class={{stage:staged}}>
 <div class="now">
  <button class="nowinfo" title="Now playing" disabled={!track} onclick={flip}>
   <span class="cover">{#if track&&art(track)}{#key art(track)}<img in:pop={{ms:420}} out:hold={{ms:420}} src={art(track)} alt="" onerror={()=>track&&broken.add(track.art)}/>{/key}{:else}<Music2 size={20}/>{/if}</span>
   {#key track?.id}<span class="cut"><strong>{track?.title||'Nothing playing'}</strong><small>{track?.artist||'Choose a track'}</small></span>{/key}
  </button>
  {#if track}<button class={['icon',{accent:track.liked}]} title={track.liked?'Unlike':'Like song'} onclick={()=>track&&like(track)}><Heart size={18} fill={track.liked?'currentColor':'none'}/></button>{/if}
 </div>
 <div class="transport">
  <div class={['controls',{book:book.on}]}>
   <button class={['icon','mode',{enabled:p.shuffle}]} aria-pressed={p.shuffle} title="Shuffle" onclick={()=>p.setShuffle()}><Shuffle size={18}/></button>
   <button class="icon skip" title="Previous" onclick={()=>p.previous()}><SkipBack size={18} fill="currentColor"/></button>
   {#if book.on}<button class="icon jump" title="Back 1 minute" onclick={()=>p.seek(p.position-60)}>−1m</button><button class="icon jump" title="Back 10 seconds" onclick={()=>p.seek(p.position-10)}>−10s</button>{/if}
   <button class={['play',{live:p.playing}]} title={p.playing?'Pause':'Play'} onclick={toggle}>{#if p.playing}<Pause size={20} fill="currentColor"/>{:else}<Play size={20} fill="currentColor"/>{/if}</button>
   {#if book.on}<button class="icon jump" title="Forward 10 seconds" onclick={()=>p.seek(p.position+10)}>+10s</button><button class="icon jump" title="Forward 1 minute" onclick={()=>p.seek(p.position+60)}>+1m</button>{/if}
   <button class="icon skip" title="Next" onclick={()=>p.next()}><SkipForward size={18} fill="currentColor"/></button>
   <button class={['icon','mode',{enabled:p.repeat>0}]} title={['Repeat off','Repeat all','Repeat one'][p.repeat]} onclick={()=>p.cycleRepeat()}>{#if p.repeat===2}<Repeat1 size={18}/>{:else}<Repeat size={18}/>{/if}</button>
  </div>
  <div class="timeline"><span>{time(pos)}</span>
   <span class="seek">
    <Slider label="Seek" max={p.duration||1} step={.1} slack={1.5} value={pos} move={v=>scrub=v} done={commit} cancel={()=>scrub=null}/>
   </span>
   <span>{time(p.duration)}</span>
  </div>
 </div>
 <div class="utilities">
  <More player={p} {reading} {visual} has={!!track} lyrics={toggleLyrics} visualizer={toggleVisual} equalizer={showEqualizer}/>
  <button class={['icon',{enabled:queue}]} title="Queue" onclick={()=>{visual=focus=false;showQueue()}}><ListMusic size={18}/></button>
  <button class="icon volume" title={p.volume?'Mute':'Unmute'} onclick={()=>p.mute()}>{#if p.volume}<Volume2 size={18}/>{:else}<VolumeX size={18}/>{/if}</button>
  <Slider label="Volume" max={1} step={.01} value={p.volume} move={v=>p.setVolume(v)}/>
  <button class="icon expand" title="Toggle now playing" disabled={!track} onclick={flip}>{#if staged}<Minimize2 size={18}/>{:else}<Maximize2 size={18}/>{/if}</button>
 </div>
</footer>
