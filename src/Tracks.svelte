<script lang="ts">
 import {tick,type Snippet} from 'svelte';
 import {enter} from './motion';
 import {phone} from './gestures';
 import {Globe, Heart, Clock3, Ellipsis, Play, Pause, Music2, Youtube, Download, Square, SquareCheck, GripVertical} from '@lucide/svelte';
 import {isDownloaded} from './downloads.svelte';
 import {art, broken, time, one, query, selection, listed, type Track, type Filter} from './library';
 import type {Playback} from './playback.svelte';
 import {marks,names,places,platforms} from './links.svelte';
 let {player, filter, version, scroll, height, count=$bindable(0), total=$bindable(0), play, like, menu, notify, selecting=false, chosen=new Set<number>(), pick=()=>{}, arranging=false, reorder=()=>{}, start} : {
  player:Playback; filter:Filter; version:number; scroll:number; height:number; count:number;
  total?:number;play:(index:number)=>void;like:(track:Track)=>void;menu:(event:MouseEvent,track:Track)=>void;notify:(message:string)=>void;
  selecting?:boolean;chosen?:Set<number>;pick?:(id:number)=>void;
  arranging?:boolean;reorder?:(from:number,to:number)=>void;start?:Snippet;
 }=$props();
 // A mouse that rests on a song is about to play it, so it is fetched already.
 let rest=0;
 const near=(e:PointerEvent,t:Track)=>{clearTimeout(rest);if(e.pointerType==='mouse'&&e.type==='pointerenter')rest=window.setTimeout(()=>player.warm([t.id]),300)};
 $effect(()=>()=>clearTimeout(rest));
 const rowHeight=$derived(phone.current?60:48);
 let container:HTMLDivElement, headings:HTMLDivElement, space:HTMLDivElement;
 let rows=$state.raw<Track[]>([]), offset=$state(0), top=$state(0),ready=$state(false);
 let first=$derived(Math.max(0, Math.floor((scroll-top)/rowHeight/12)*12-6));
 const view=$derived.by(()=>{
  const f=filter;
  if(f.page==='queue')return {...listed(player.order),order:' ORDER BY q.key'};
  return selection(f);
 });
 $effect(()=>{
  version;const {from,args}=view;let canceled=false;
  one<{n:number;s:number}>('SELECT count(*) n, coalesce(sum(t.duration),0) s'+from,args).then(({n,s})=>{if(!canceled){count=n;total=s;ready=true}}).catch(e=>notify(String(e)));
  return ()=>{canceled=true};
 });
 $effect(()=>{
  version;const {from,order,args}=view;let canceled=false;
  const list=[filter.page,filter.source,filter.sort,filter.found].join();
  const start=first, limit=Math.ceil(height/rowHeight)+26;
  query<Track>('SELECT t.*'+from+order+' LIMIT ? OFFSET ?',[...args,limit,start]).then(data=>{if(!canceled){rows=data;offset=start;if(list!==shownList){shownList=list;void tick().then(cascade)}}}).catch(e=>notify(String(e)));
  return ()=>{canceled=true};
 });
 $effect(()=>{height;filter;scroll;top=container.offsetTop});
 // Another list or order comes in row by row. Scrolling and typing a search stay instant.
 let shownList='';
 function cascade(){enter([...space.children].filter(row=>{const b=row.getBoundingClientRect();return b.bottom>0&&b.top<innerHeight}),{y:14,step:16})}
 // The bars that stay on top are see-through, so cut the songs off where they pass under them.
 $effect(()=>{
  scroll;height;count;rows;selecting;
  const main=container.closest('main')!;
  const line=headings.offsetHeight?headings.getBoundingClientRect().bottom
   :main.getBoundingClientRect().top+(parseFloat(main.style.getPropertyValue('--stick'))||0);
  space.style.clipPath=`inset(${Math.max(0,line-space.getBoundingClientRect().top)}px 0 0 0)`;
 });
 // Dragging is done with pointer events: the desktop window keeps HTML drag and drop for dropped files.
 // "to" is the gap the song would drop into, from 0 (above the first) to count (below the last).
 let drag=$state.raw<{from:number,to:number}>();
 let release=()=>{};
 $effect(()=>()=>release());
 function grab(event:PointerEvent,from:number){
  if(!arranging||event.button!==0)return;
  event.preventDefault();release();
  const main=container.closest('main')!;let y=event.clientY;
  const aim=()=>{drag={from,to:Math.max(0,Math.min(count,Math.round((y-space.getBoundingClientRect().top)/rowHeight)))}};
  const follow=(e:PointerEvent)=>{y=e.clientY;aim()};
  // Holding a song near the top or bottom scrolls the list.
  const timer=window.setInterval(()=>{
   const speed=y<headings.getBoundingClientRect().bottom+40?-16:y>main.getBoundingClientRect().bottom-60?16:0;
   if(speed){main.scrollTop+=speed;aim()}
  },30);
  const drop=()=>{const d=drag;release();if(d&&d.to!==d.from&&d.to!==d.from+1)reorder(d.from,d.to>d.from?d.to-1:d.to)};
  release=()=>{clearInterval(timer);removeEventListener('pointermove',follow);removeEventListener('pointerup',drop);removeEventListener('pointercancel',release);drag=undefined;release=()=>{}};
  addEventListener('pointermove',follow);addEventListener('pointerup',drop);addEventListener('pointercancel',release);
  aim();
 }
</script>
<div class="trackgrid" role="table" aria-label="Tracks" aria-rowcount={count+1} bind:this={container}>
 <div role="row" class="columns headings" bind:this={headings}>
  <span role="columnheader" class="idx">#</span><span role="columnheader">Title</span><span role="columnheader" class="album">Album</span><span role="columnheader" class="source">Source</span><span role="columnheader" class="like" aria-label="Liked"></span><span role="columnheader" class="time" aria-label="Duration"><Clock3 size={14}/></span><span role="columnheader" class="more" aria-label="Options"></span>
 </div>
 <div role="rowgroup" style:height={`${count*rowHeight}px`} class="rowspace" bind:this={space}>
 {#each rows as track, i (offset+i+'-'+track.id)}
  {const n=$derived(offset+i)}
  {const active=$derived(player.current?.id===track.id && (filter.page!=='queue'||player.index===n))}
  {const live=$derived(active&&player.playing)}
  {const there=$derived(places(track))}
  {const on=$derived(platforms.filter(p=>there.links[p]))}
  <div role="row" tabindex="-1" aria-rowindex={n+2} class={['columns song',{active:active,odd:n%2,chosen:selecting&&chosen.has(track.id),arranging,dragged:drag?.from===n}]} onpointerdown={(e)=>grab(e,n)} aria-selected={selecting?chosen.has(track.id):undefined} onclickcapture={(e)=>{if(arranging){e.preventDefault();e.stopPropagation()}else if(selecting){e.preventDefault();e.stopPropagation();pick(track.id)}}} style:top={`${n*rowHeight}px`} style:height={`${rowHeight}px`} oncontextmenu={(e)=>{e.preventDefault();menu(e,track)}}>
   <span role="cell" class="idx">{#if arranging}<GripVertical size={17}/>{:else if selecting}<button title={'Select '+track.title}>{#if chosen.has(track.id)}<SquareCheck size={18}/>{:else}<Square size={18}/>{/if}</button>{:else}<button title={(live?'Pause ':'Play ')+track.title} onclick={()=>live?player.toggle():play(n)}>
    {#if active}<span class={['bars',{live:live}]}><i></i><i></i><i></i><i></i></span>{:else}<span>{n+1}</span>{/if}
    {#if live}<Pause size={16} fill="currentColor"/>{:else}<Play size={16} fill="currentColor"/>{/if}
   </button>{/if}</span>
   <span role="cell"><button class="trackname" onclick={()=>live?player.toggle():play(n)} onpointerenter={e=>near(e,track)} onpointerleave={e=>near(e,track)} title={track.title}>
    <span class="cover">{#if art(track)}<img src={art(track)} alt="" loading="lazy" onerror={()=>broken.add(track.art)}/>{:else}<Music2 size={18}/>{/if}</span>
    <span class="cut">{track.title}<small>{track.artist}</small></span>
    {#if track.source==='youtube'&&isDownloaded(track)}<span class="accent" title="Downloaded - plays offline"><Download size={13}/></span>{/if}</button></span>
   <span class="cut album" role="cell" title={track.album}>{track.album}</span>
   <span class="source cut" role="cell" title={on.length?`${there.all?'On every platform searched: ':'On '}${on.map(p=>names[p]).join(', ')}`:track.source==='youtube'?'YouTube':track.source==='sample'?'Bundled local recording':'Local audio file'}>{#if there.all}<Globe size={16}/>All{:else if on.length>1}<span class="marks">{#each on.slice(0,on.length>4?3:4) as p (p)}<i>{@html marks[p]}</i>{/each}{#if on.length>4}+{on.length-3}{/if}</span>{:else if on.length&&on[0]!=='youtube'}<span class="marks"><i>{@html marks[on[0]]}</i></span>{:else if track.source==='youtube'}<Youtube size={16}/>YouTube{:else}Local{/if}</span>
   <span role="cell" class="like"><button class={['icon',{accent:track.liked}]} title={track.liked?'Unlike':'Like song'} onclick={()=>like(track)}><Heart size={16} fill={track.liked?'currentColor':'none'}/></button></span>
   <span role="cell" class="time">{track.duration?time(track.duration):''}</span>
   <span role="cell" class="more"><button class="icon" title="Track options" onclick={e=>menu(e,track)}><Ellipsis size={16}/></button></span>
  </div>
 {/each}
 {#if drag}<div class="dropline" style:top={`${drag.to*rowHeight-1}px`}></div>{/if}
 </div>
</div>
{#if ready&&!count}
 <div class="empty"><p>{filter.text||filter.source?'No tracks match.':filter.page==='liked'?'No liked songs yet. Press the heart on a track to keep it here.':filter.page==='queue'?'The queue is empty. Play a track to fill it.':filter.page==='youtube'?'Find songs, albums and artists. Like a result or add it to a playlist to keep it.':Number(filter.page)?'This playlist is empty. Add songs from the options menu of any track.':'No music yet. Add a folder of songs or search for music.'}</p><div>{@render start?.()}</div></div>
{/if}
