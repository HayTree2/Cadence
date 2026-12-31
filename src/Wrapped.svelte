<script lang="ts">
 import {onMount} from 'svelte';
 import {X,Music2,Download} from '@lucide/svelte';
 import {pop} from './motion';
 import {invoke} from '@tauri-apps/api/core';
 import {save} from '@tauri-apps/plugin-dialog';
 import {desktop,android} from './library';
 import {summary,type Summary,type Entry} from './stats';
 let {close,picture,accent,notify}:{close:()=>void,picture:string,accent:string,notify:(message:string)=>void}=$props();
 let data=$state.raw<Summary>(),step=$state(0),card:HTMLElement;
 const slides=$derived(!data?[]:data.minutes<1&&!data.songs.length?['empty']:['intro','minutes',...(data.songs.length?['song','songs']:[]),...(data.artists.length?['artists']:[]),'summary']);
 const slide=$derived(slides[step]);
 const count=(n:number)=>n.toLocaleString();
 const minutes=(e:Entry)=>Math.max(1,Math.round(e.seconds/60));
 const days=(m:number)=>m>=2880?`That's almost ${Math.ceil(m/1440)} days of music.`:m>=120?`That's about ${Math.round(m/60)} hours.`:'';
 onMount(()=>{card.focus();summary().then(s=>data=s).catch(e=>{notify(String(e));close()})});
 function go(n:number){step=Math.min(slides.length-1,Math.max(0,step+n))}
 function keys(e:KeyboardEvent){
  if(e.key==='Escape')close();
  else if(e.key==='ArrowRight'||(e.code==='Space'&&!(e.target instanceof HTMLButtonElement))){e.preventDefault();go(1)}
  else if(e.key==='ArrowLeft'){e.preventDefault();go(-1)}
 }
 function tap(e:MouseEvent){
  if((e.target as Element).closest('button'))return;
  const box=card.getBoundingClientRect();go(e.clientX<box.left+box.width/3?-1:1);
 }
 // Text only: drawing covers from other sites would stop the canvas being saved.
 async function download(){
  if(!data)return;
  const c=document.createElement('canvas');c.width=1080;c.height=1920;const g=c.getContext('2d')!;
  const face='"Google Sans Flex Variable"';await document.fonts.load(`600 60px ${face}`);
  g.fillStyle='#171112';g.fillRect(0,0,c.width,c.height);
  let y=190;
  const line=(text:string,size:number,colour='#f6eded',gap=size*1.35)=>{g.fillStyle=colour;g.font=`600 ${size}px ${face}, sans-serif`;let t=text;while(t.length>1&&g.measureText(t).width>900)t=t.slice(0,-2)+'…';g.fillText(t,90,y);y+=gap};
  line(`My ${data.year}`,80);line('Cadence Wrapped',80,accent,190);
  line('Minutes listened',38,'#c2adaf');line(count(data.minutes),130,accent,200);
  for(const [label,list] of [['Top songs',data.songs],['Top artists',data.artists]] as const){
   if(!list.length)continue;
   line(label,38,'#c2adaf',80);list.slice(0,label==='Top songs'?5:3).forEach((e,i)=>line(`${i+1}  ${e.name}`,48,'#f6eded',72));y+=60;
  }
  if(data.albums[0]){line('Top album',38,'#c2adaf');line(data.albums[0].name,48)}
  const name=`Cadence Wrapped ${data.year}.png`,url=c.toDataURL('image/png');
  if(android)await invoke('save_to_gallery',{name,data:url.slice(url.indexOf(',')+1)});
  else if(desktop){
   const path=await save({defaultPath:name,filters:[{name:'Picture',extensions:['png']}]});if(!path)return;
   await invoke('save_picture',{path,data:url.slice(url.indexOf(',')+1)});
  }else{const a=document.createElement('a');a.href=url;a.download=name;a.click()}
  notify('Picture saved');
 }
</script>
<svelte:window onkeydown={keys}/>
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="wrapped" role="dialog" aria-modal="true" aria-label="Cadence Wrapped" tabindex="-1" bind:this={card} onclick={tap} oncontextmenu={e=>{e.preventDefault();e.stopPropagation()}} style:--tint={accent} in:pop={{ms:320}} out:pop={{ms:200}}>
 {#if picture}<div class="bg" style:background-image={`url("${picture}")`}></div>{/if}
 <div class="panel">
  <div class="bars">{#each slides as _,i}<i class={{on:i<=step}}></i>{/each}</div>
  <button class="shut" title="Close Wrapped" onclick={close}><X size={20}/></button>
  {#if data}
   {#key slide}
   <div class="slide" aria-live="polite">
    {#if slide==='empty'}
     <div class="middle"><h2>Nothing to wrap yet</h2><p class="soft">Play some music and come back.</p></div>
    {:else if slide==='intro'}
     <div class="middle"><div class="art logo"><img src="./mark.svg" alt="Cadence logo"/></div><h2>Your {data.year}<br>Cadence Wrapped</h2></div><p class="soft centre">Tap to start</p>
    {:else if slide==='minutes'}
     <div class="middle"><p class="soft">You listened for</p><strong>{count(data.minutes)}</strong><h2>{data.minutes===1?'minute':'minutes'}</h2><p class="soft">{days(data.minutes)}</p></div>
    {:else if slide==='song'}
     {const top=$derived(data.songs[0])}
     <p class="soft">Your top song</p>
     <div class="middle"><div class="art">{#if top.art}<img src={top.art} alt=""/>{:else}<Music2 size={56}/>{/if}</div><h2>{top.name}</h2><p class="soft">{top.detail}</p><p>Played {count(top.plays)} {top.plays===1?'time':'times'}</p></div>
    {:else if slide==='songs'}
     <h2>Top songs</h2>
     <ol>{#each data.songs as e,i}<li><b>{i+1}</b><span class="thumb">{#if e.art}<img src={e.art} alt=""/>{/if}</span><span class="name">{e.name}<small>{e.detail}</small></span></li>{/each}</ol>
    {:else if slide==='artists'}
     <h2>Top artists</h2>
     <ol>{#each data.artists.slice(0,data.albums.length?4:5) as e,i}<li><b>{i+1}</b><span class="thumb round">{#if e.art}<img src={e.art} alt=""/>{/if}</span><span class="name">{e.name}<small>{count(minutes(e))} {minutes(e)===1?'minute':'minutes'}</small></span></li>{/each}</ol>
     {#if data.albums[0]}<p class="soft">Top album, from your files</p><ol><li><span class="thumb">{#if data.albums[0].art}<img src={data.albums[0].art} alt=""/>{/if}</span><span class="name">{data.albums[0].name}<small>{data.albums[0].detail}</small></span></li></ol>{/if}
    {:else if slide==='summary'}
     <h2>My {data.year} Wrapped</h2>
     <p class="soft">Minutes listened</p><strong class="small">{count(data.minutes)}</strong>
     {#if data.songs[0]}<p class="soft">Top song</p><p class="value">{data.songs[0].name}</p>{/if}
     {#if data.artists[0]}<p class="soft">Top artist</p><p class="value">{data.artists[0].name}</p>{/if}
     {#if data.albums[0]}<p class="soft">Top album</p><p class="value">{data.albums[0].name}</p>{/if}
     <button class="keep" onclick={()=>download().catch(e=>notify(String(e)))}><Download size={16}/>Save picture</button>
    {/if}
   </div>
   {/key}
  {/if}
 </div>
</div>
<style>
 .wrapped{--paper:color-mix(in oklab,var(--tint) 14%,#121012);--ink:#f8f5f6;--faint:color-mix(in oklab,var(--tint) 16%,#bdb7ba);--step:color-mix(in oklab,var(--tint) 18%,#454043);
  position:fixed;inset:0;z-index:29;display:grid;place-items:center;padding:calc(var(--title) + 8px) 16px 16px;overflow:hidden;background:var(--art-bg);outline:none}
 .bg{position:absolute;inset:-60px;background-size:cover;background-position:center;filter:blur(40px) brightness(.42)}
 .panel{position:relative;display:flex;flex-direction:column;width:min(400px,100%);height:min(680px,100%);padding:20px 28px 28px;border-radius:var(--r-xl);background:var(--paper);color:var(--ink);cursor:pointer;user-select:none}
 .bars{display:flex;gap:4px;height:4px}
 .bars i{flex:1;height:4px;border-radius:2px;background:var(--step);transition:background-color .3s}
 .bars i.on{background:var(--tint)}
 .shut{align-self:flex-end;width:36px;height:36px;margin:8px -8px 0 0;border-radius:var(--r-m);color:var(--faint)}
 .slide{flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto}
 :is(.slide,.middle)>:not(.middle),li{animation:enter .45s var(--ease) backwards;animation-delay:calc((sibling-index() - 1)*60ms)}
 .slide .art{animation:bump .6s var(--spring)}
 .middle{margin:auto 0}
 h2{margin-bottom:8px;font-size:28px;line-height:1.2;overflow-wrap:anywhere}
 strong{display:block;font-size:72px;font-weight:600;font-stretch:125%;letter-spacing:-.03em;line-height:1.1;color:var(--tint);font-variant-numeric:proportional-nums}
 strong.small{font-size:40px;margin-bottom:12px}
 p{margin:4px 0}
 .soft{color:var(--faint);font-size:13px}
 .value{margin:0 0 12px;font-size:17px;overflow-wrap:anywhere}
 .art{display:grid;place-items:center;width:min(220px,64%);aspect-ratio:1;margin-bottom:28px;background:var(--tint);color:var(--paper);clip-path:var(--scallop)}
 .art.logo{background:none;clip-path:none;width:96px}
 .art.logo img{object-fit:contain}
 img{width:100%;height:100%;object-fit:cover}
 ol{list-style:none;margin:8px 0 16px;padding:0}
 li{display:flex;align-items:center;gap:12px;padding:8px 0}
 b{width:16px;font-weight:500;color:var(--faint);font-variant-numeric:tabular-nums}
 .thumb{flex:none;width:44px;height:44px;border-radius:var(--r-s);overflow:hidden;background:var(--step)}
 .thumb.round{border-radius:22px}
 .name{min-width:0;font-size:15px;font-weight:500;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 small{display:block;color:var(--faint);font-weight:400;overflow:hidden;text-overflow:ellipsis}
 .keep{flex:none;align-self:flex-start;margin-top:auto;height:44px;padding:0 20px;border-radius:22px;background:var(--tint);color:var(--on-accent);font-weight:600}
</style>
