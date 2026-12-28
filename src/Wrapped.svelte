<script lang="ts">
 import {onMount} from 'svelte';
 import {X,Music2,Download} from '@lucide/svelte';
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
  await document.fonts.load('600 60px Manrope');
  g.fillStyle='#171112';g.fillRect(0,0,c.width,c.height);
  let y=190;
  const line=(text:string,size:number,colour='#f6eded',gap=size*1.35)=>{g.fillStyle=colour;g.font=`600 ${size}px Manrope, sans-serif`;let t=text;while(t.length>1&&g.measureText(t).width>900)t=t.slice(0,-2)+'…';g.fillText(t,90,y);y+=gap};
  line(`My ${data.year}`,80);line('Cadence Wrapped',80,accent,190);
  line('Minutes listened',38,'#c2adaf');line(count(data.minutes),130,accent,200);
  for(const [label,list] of [['Top songs',data.songs],['Top artists',data.artists]] as const){
   if(!list.length)continue;
   line(label,38,'#c2adaf',80);list.slice(0,label==='Top songs'?5:3).forEach((e,i)=>line(`${i+1}  ${e.name}`,48,'#f6eded',72));y+=60;
  }
  if(data.albums[0]){line('Top album',38,'#c2adaf');line(data.albums[0].name,48)}
  const name=`Cadence Wrapped ${data.year}.png`,url=c.toDataURL('image/png');
  if(desktop){
   const path=await save({defaultPath:name,filters:[{name:'Picture',extensions:['png']}]});if(!path)return;
   await invoke('save_picture',{path,data:url.slice(url.indexOf(',')+1)});
  }else{const a=document.createElement('a');a.href=url;a.download=name;a.click()}
  notify('Picture saved');
 }
</script>
<svelte:window onkeydown={keys}/>
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="wrapped" role="dialog" aria-modal="true" aria-label="Cadence Wrapped" tabindex="-1" bind:this={card} onclick={tap} oncontextmenu={e=>{e.preventDefault();e.stopPropagation()}} style:--tint={accent}>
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
     <div class="middle"><div class="art logo"><img src="./mark.svg" alt="Cadence logo"/></div><h2>Your {data.year}<br><em>Cadence Wrapped</em></h2></div><p class="soft centre">Tap to start</p>
    {:else if slide==='minutes'}
     <div class="middle"><p class="soft">You listened for</p><strong>{count(data.minutes)}</strong><h2>{data.minutes===1?'minute':'minutes'}</h2><p class="soft">{days(data.minutes)}</p></div>
    {:else if slide==='song'}
     {const top=$derived(data.songs[0])}
     <p class="soft">Your top song</p>
     <div class="middle"><div class="art">{#if top.art}<img src={top.art} alt=""/>{:else}<Music2 size={56}/>{/if}</div><h2>{top.name}</h2><p class="soft">{top.detail}</p><p>Played <em>{count(top.plays)}</em> {top.plays===1?'time':'times'}</p></div>
    {:else if slide==='songs'}
     <h2>Top songs</h2>
     <ol>{#each data.songs as e,i}<li><b>{i+1}</b><span class="thumb">{#if e.art}<img src={e.art} alt=""/>{/if}</span><span class="name">{e.name}<small>{e.detail}</small></span></li>{/each}</ol>
    {:else if slide==='artists'}
     <h2>Top artists</h2>
     <ol>{#each data.artists.slice(0,data.albums.length?4:5) as e,i}<li><b>{i+1}</b><span class="thumb round">{#if e.art}<img src={e.art} alt=""/>{/if}</span><span class="name">{e.name}<small>{count(minutes(e))} {minutes(e)===1?'minute':'minutes'}</small></span></li>{/each}</ol>
     {#if data.albums[0]}<p class="soft">Top album, from your files</p><ol><li><span class="thumb">{#if data.albums[0].art}<img src={data.albums[0].art} alt=""/>{/if}</span><span class="name">{data.albums[0].name}<small>{data.albums[0].detail}</small></span></li></ol>{/if}
    {:else if slide==='summary'}
     <h2>My {data.year} <em>Wrapped</em></h2>
     <p class="soft">Minutes listened</p><strong class="small">{count(data.minutes)}</strong>
     {#if data.songs[0]}<p class="soft">Top song</p><p class="value">{data.songs[0].name}</p>{/if}
     {#if data.artists[0]}<p class="soft">Top artist</p><p class="value">{data.artists[0].name}</p>{/if}
     {#if data.albums[0]}<p class="soft">Top album</p><p class="value">{data.albums[0].name}</p>{/if}
     {#if !android}<button class="keep" onclick={()=>download().catch(e=>notify(String(e)))}><Download size={16}/>Save picture</button>{/if}
    {/if}
   </div>
   {/key}
  {/if}
 </div>
</div>
<style>
 .wrapped{position:fixed;inset:0;z-index:29;display:grid;place-items:center;padding:44px 16px 16px;background:#0d0909;overflow:hidden;outline:none}
 .bg{position:absolute;inset:-60px;background-size:cover;background-position:center;filter:blur(28px) brightness(.45)}
 .panel{position:relative;width:min(400px,100%);height:min(680px,100%);display:flex;flex-direction:column;padding:18px 24px 24px;border-radius:20px;background:#171112;color:#f6eded;cursor:pointer;user-select:none}
 .bars{display:flex;gap:4px}.bars i{flex:1;height:3px;border-radius:2px;background:#4a3a3c}.bars i.on{background:var(--tint)}
 .shut{align-self:flex-end;margin:8px -8px 0 0;padding:6px;border:0;background:none;color:#c2adaf;cursor:pointer}
 .slide{flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto;animation:rise .35s ease-out}
 @keyframes rise{from{opacity:0;transform:translateY(12px)}}
 @media(prefers-reduced-motion:reduce){.slide{animation:none}}
 .middle{margin:auto 0;text-align:center}.centre{text-align:center}
 h2{margin:0 0 6px;font-size:26px;line-height:1.3;overflow-wrap:anywhere}em{font-style:normal;color:var(--tint)}
 strong{display:block;font-size:60px;line-height:1.15;color:var(--tint)}strong.small{font-size:36px}
 p{margin:6px 0}.soft{color:#c2adaf;font-size:13px}.value{margin:0 0 8px;font-size:17px;overflow-wrap:anywhere}
 .art{width:min(180px,50%);aspect-ratio:1;margin:0 auto 18px;border-radius:14px;overflow:hidden;display:grid;place-items:center;background:var(--tint);color:#171112}
 .art.logo{background:none}.art.logo img{object-fit:contain}
 img{width:100%;height:100%;object-fit:cover}
 ol{list-style:none;margin:8px 0 14px;padding:0}li{display:flex;align-items:center;gap:12px;padding:8px 0}
 b{width:14px;color:var(--tint)}.thumb{flex:none;width:42px;height:42px;border-radius:8px;overflow:hidden;background:#3a2a2c}.thumb.round{border-radius:50%}
 .name{min-width:0;font-size:15px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}small{display:block;font-size:12px;color:#c2adaf;overflow:hidden;text-overflow:ellipsis}
 .keep{margin-top:auto;display:flex;align-items:center;justify-content:center;gap:8px;flex:none;padding:10px;border:1px solid var(--tint);border-radius:10px;background:none;color:inherit;cursor:pointer}
</style>
