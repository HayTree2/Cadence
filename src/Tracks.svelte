<script lang="ts">
 import {Heart, Clock3, Ellipsis, Play, Pause, Music2, HardDrive, Youtube, SearchX, Square, SquareCheck} from '@lucide/svelte';
 import {art, time, one, query, selection, listed, type Track, type Filter} from './library';
 import type {Playback} from './playback.svelte';
 let {player, filter, version, scroll, height, count=$bindable(0), play, like, menu, notify, selecting=false, chosen=new Set<number>(), pick=()=>{}} : {
  player:Playback; filter:Filter; version:number; scroll:number; height:number; count:number;
  play:(index:number)=>void;like:(track:Track)=>void;menu:(event:MouseEvent,track:Track)=>void;notify:(message:string)=>void;
  selecting?:boolean;chosen?:Set<number>;pick?:(id:number)=>void;
 }=$props();
 const rowHeight=58;
 let container:HTMLDivElement;
 let rows=$state.raw<Track[]>([]), offset=$state(0), top=$state(0),ready=$state(false);
 let first=$derived(Math.max(0, Math.floor((scroll-top)/rowHeight/12)*12-6));
 const view=$derived.by(()=>{
  const f=filter;
  if(f.page==='queue')return {...listed(player.order),order:' ORDER BY q.key'};
  return selection(f);
 });
 $effect(()=>{
  version;const {from,args}=view;let canceled=false;
  one<{n:number}>('SELECT count(*) n'+from,args).then(({n})=>{if(!canceled){count=n;ready=true}}).catch(e=>notify(String(e)));
  return ()=>{canceled=true};
 });
 $effect(()=>{
  version;const {from,order,args}=view;let canceled=false;
  const start=first, limit=Math.ceil(height/rowHeight)+26;
  query<Track>('SELECT t.*'+from+order+' LIMIT ? OFFSET ?',[...args,limit,start]).then(data=>{if(!canceled){rows=data;offset=start}}).catch(e=>notify(String(e)));
  return ()=>{canceled=true};
 });
 $effect(()=>{height;filter;scroll;top=container.offsetTop});
</script>
<div class="trackgrid" role="table" aria-label="Tracks" aria-rowcount={count+1} bind:this={container}>
 <div role="row" class="columns headings">
  <span role="columnheader" class="idx">#</span><span role="columnheader">Title</span><span role="columnheader" class="artist">Artist</span><span role="columnheader" class="album">Album</span><span role="columnheader" class="source">Source</span><span role="columnheader" aria-label="Liked"></span><span role="columnheader" class="time" aria-label="Duration"><Clock3 size={16}/></span><span role="columnheader"></span>
 </div>
 <div role="rowgroup" style:height={`${count*rowHeight}px`} class="rowspace">
 {#each rows as track, i (offset+i+'-'+track.id)}
  {const n=$derived(offset+i)}
  {const active=$derived(player.current?.id===track.id && (filter.page!=='queue'||player.index===n))}
  {const live=$derived(active&&player.playing)}
  <div role="row" tabindex="-1" aria-rowindex={n+2} class={['columns song',{active:active,odd:n%2,chosen:selecting&&chosen.has(track.id)}]} aria-selected={selecting?chosen.has(track.id):undefined} onclickcapture={(e)=>{if(selecting){e.preventDefault();e.stopPropagation();pick(track.id)}}} style:top={`${n*rowHeight}px`} style:height={`${rowHeight}px`} oncontextmenu={(e)=>{e.preventDefault();menu(e,track)}}>
   <span role="cell" class="idx">{#if selecting}<button title={'Select '+track.title}>{#if chosen.has(track.id)}<SquareCheck size={18}/>{:else}<Square size={18}/>{/if}</button>{:else}<button title={(live?'Pause ':'Play ')+track.title} onclick={()=>live?player.toggle():play(n)}>
    {#if active}<span class={['bars',{live:live}]}><i></i><i></i><i></i><i></i></span>{:else}<span>{n+1}</span>{/if}
    {#if live}<Pause size={15} fill="currentColor"/>{:else}<Play size={15} fill="currentColor"/>{/if}
   </button>{/if}</span>
   <span role="cell"><button class="trackname" onclick={()=>live?player.toggle():play(n)} title={track.title}>
    <span class="cover">{#if art(track)}<img src={art(track)} alt="" loading="lazy" onerror={(e)=>(e.currentTarget as HTMLImageElement).hidden=true}/>{:else}<Music2 size={18}/>{/if}</span>
    <span class="cut">{track.title}<small>{track.artist}</small></span></button></span>
   <span class="cut artist" role="cell" title={track.artist}>{track.artist}</span>
   <span class="cut album" role="cell" title={track.album}>{track.album}</span>
   <span class="source" role="cell">{#if track.source==='youtube'}<span class="badge yt"><Youtube size={14}/>YouTube</span>{:else}<span class="badge" title={track.source==='sample'?'Bundled local recording':'Local audio file'}><HardDrive size={13}/>Local</span>{/if}</span>
   <span role="cell"><button class={['icon',{accent:track.liked}]} title={track.liked?'Unlike':'Like song'} onclick={()=>like(track)}><Heart size={17} fill={track.liked?'currentColor':'none'}/></button></span>
   <span role="cell" class="time">{track.duration?time(track.duration):'—'}</span>
   <span role="cell"><button class="icon" title="Track options" onclick={e=>menu(e,track)}><Ellipsis size={19}/></button></span>
  </div>
 {/each}
 </div>
</div>
{#if ready&&!count}
 <div class="empty"><SearchX size={30}/>{filter.text||filter.source?'No matching tracks':filter.page==='liked'?'Like a track using its heart to see it here.':filter.page==='queue'?'Choose a track to start the queue.':filter.page==='youtube'?'Search YouTube above. Add a result to a playlist or like it to keep it.':Number(filter.page)?'Use Add files above, or the track options menu.':'Add a folder to get started.'}</div>
{/if}
