<script lang="ts">
 // Streaming sign-in and import screen. Shown on first launch and from the Streaming tab.
 import {onMount} from 'svelte';
 import {Check,ChevronRight,ExternalLink,Heart,ListMusic,Minus} from '@lucide/svelte';
 import {desktop} from './library';
 import {loadAccounts,signOut,openPage,spotifyBegin,spotifyPoll,entriesFor,songsFor,soundcloudConnect,deezerConnect,appleLink,ytmusicLink,importLoaded,type ProviderId,type Account,type Entry,type Loaded,type DeviceLogin} from './streaming';

 type Service={id:ProviderId,name:string,hosts:RegExp,mark:string,placeholder?:string,help?:string};
 const services:Service[]=[
  {id:'spotify',name:'Spotify',hosts:/(^|\.)spotify\.com$/,mark:`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1DB954"/><g fill="none" stroke="#fff" stroke-linecap="round"><path d="M6.1 9.3c3.8-1.15 8.1-.8 11.7 1.05" stroke-width="2.1"/><path d="M6.7 12.6c3.2-.9 6.8-.6 9.7.95" stroke-width="1.75"/><path d="M7.2 15.6c2.6-.65 5.2-.4 7.4.85" stroke-width="1.4"/></g></svg>`},
  {id:'ytmusic',name:'YouTube Music',hosts:/(^|\.)(youtube\.com|youtu\.be)$/,placeholder:'music.youtube.com/playlist?list=…',help:'Any public playlist or album',mark:`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FF0033"/><circle cx="12" cy="12" r="7.3" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M10 8.9v6.2l5.4-3.1z" fill="#fff"/></svg>`},
  {id:'soundcloud',name:'SoundCloud',hosts:/(^|\.)soundcloud\.com$/,placeholder:'soundcloud.com/your-name',help:'Your profile brings playlists, uploads and likes. One playlist works too.',mark:`<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FF5500"/><path d="M13 16h3.9a2.5 2.5 0 0 0 .45-4.95 3.9 3.9 0 0 0-7.2-1.25" fill="none" stroke="#fff" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.2 13.1v2.9M7.3 11.6v4.4M9.4 10.6v5.4" stroke="#fff" stroke-width="1.65" stroke-linecap="round"/></svg>`},
  {id:'apple',name:'Apple Music',hosts:/(^|\.)music\.apple\.com$/,placeholder:'music.apple.com/us/playlist/…',help:'Any public playlist or album',mark:`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="cadence-apple" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FA57C1"/><stop offset="1" stop-color="#FF2D55"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#cadence-apple)"/><g transform="translate(4.6 4.4) scale(.6)" fill="#fff"><path d="M9 18V5l12-2v13" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/><path d="M9 5l12-2v4L9 9z"/><circle cx="6.6" cy="18" r="3.4"/><circle cx="18.6" cy="16" r="3.4"/></g></svg>`},
  {id:'deezer',name:'Deezer',hosts:/(^|\.)deezer\.com$/,placeholder:'deezer.com/profile/…',help:'Your profile brings playlists and loved tracks. One playlist works too.',mark:`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="cadence-deezer" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF5FA2"/><stop offset="1" stop-color="#8B2BFF"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#cadence-deezer)"/><g fill="#fff"><rect x="4" y="10.5" width="2.2" height="7.5" rx="1.1"/><rect x="7.4" y="7.6" width="2.2" height="10.4" rx="1.1"/><rect x="10.8" y="5" width="2.2" height="13" rx="1.1"/><rect x="14.2" y="8.4" width="2.2" height="9.6" rx="1.1"/><rect x="17.6" y="11.2" width="2.2" height="6.8" rx="1.1"/></g></svg>`},
 ];

 let {onboard=false,close,go,refresh}:{onboard?:boolean,close:()=>void,go:(id:string)=>void,refresh:()=>Promise<void>}=$props();

 const sleep=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));
 const said=(e:unknown)=>e instanceof Error?e.message:String(e);
 const service=(id:ProviderId)=>services.find(s=>s.id===id)!;

 const songCount=(n:number)=>`${n} ${n===1?'song':'songs'}`;
 function serviceOf(text:string){
  try{const {hostname}=new URL(/^https?:\/\//i.test(text.trim())?text.trim():'https://'+text.trim());return services.find(s=>s.hosts.test(hostname))?.id}
  catch{return undefined}
 }

 let accounts=$state<Partial<Record<ProviderId,Account>>>({});
 let open=$state<ProviderId|null>(null);
 let view=$state<'intro'|'device'|'lists'|'loaded'|'importing'|'done'>('intro');
 let error=$state(''),busy=$state(false);
 let input=$state(''),picked=$state<ProviderId>();
 let entries=$state<Entry[]>([]);
 let chosen=$state<Set<string>>(new Set());
 let loaded=$state<Loaded|null>(null);
 let device=$state<DeviceLogin|null>(null);
 let progress=$state<{title:string,done:number,all:number,list:number,lists:number}|null>(null);
 let result=$state<{found:number,missed:number,solo?:number}|null>(null);
 let cover=$state(''),missing=$state<string[]>([]);
 let halt=$state(false),run=0;
 let root:HTMLElement,heading=$state<HTMLElement>(),field=$state<HTMLInputElement>();

 const current=$derived(open?service(open):null);
 const linked=$derived(services.filter(s=>accounts[s.id]));
 const from=$derived(serviceOf(input)??picked);
 const words=$derived.by(()=>{
  const name=open&&accounts[open]?.name;
  if(view==='device')return {title:'Approve the code on Spotify',line:'Your browser opened spotify.com/pair. The code there should match this one.'};
  if(view==='lists')return {title:'Choose your playlists',line:name&&name!==current?.name?`${name} on ${current?.name}`:current?.name};
  if(view==='loaded')return {title:'Ready to import',line:`From ${current?.name}`};
  if(view==='importing')return {title:'Importing your songs',line:'Stay on this screen until it finishes.'};
  if(view==='done'&&result)return result.found?{title:`${songCount(result.found)} imported`,line:result.missed?`${songCount(result.missed)} had no match on YouTube.`:''}:{title:'No songs were imported',line:result.missed?'None of them had a match on YouTube.':''};
  return {title:'Bring your playlists to Cadence',line:'Cadence finds each song on YouTube and plays it here.'};
 });

 onMount(()=>{
  void loadAccounts().then(found=>{accounts=found}).catch(()=>{});
  // The first-launch screen covers the app, so the keyboard must not reach what is under it.
  const under=onboard?[...root.parentElement!.querySelectorAll<HTMLElement>(':scope>:is(aside,.workspace,footer)')]:[];
  for(const part of under)part.inert=true;
  return ()=>{run++;for(const part of under)part.inert=false};
 });
 // A new step replaces the button that led to it, so the keyboard moves on to the new heading.
 let shown='intro';
 $effect(()=>{if(view!==shown){shown=view;heading?.focus()}});

 function clear(){
  error='';device=null;entries=[];chosen=new Set();loaded=null;progress=null;result=null;busy=false;cover='';
 }
 function back(){run++;halt=true;clear();view='intro'}
 function choose(id:ProviderId){
  halt=true;open=id;clear();
  void showLists(id,++run);
 }
 function pick(id:ProviderId){picked=id;if(serviceOf(input)!==id)input='';error='';field?.focus()}
 async function showLists(provider:ProviderId,my:number){
  busy=true;error='';view='lists';
  try{
   const list=await entriesFor(provider);
   if(my!==run)return;
   entries=list;chosen=new Set(list.map(e=>e.key));
  }catch(e){
   if(my!==run)return;
   error=said(e);
   if(provider==='spotify'&&/sign in/i.test(error)){await signOut('spotify').catch(()=>{});accounts=await loadAccounts();view='intro'}
  }finally{if(my===run)busy=false}
 }
 function reload(provider:ProviderId){halt=true;void showLists(provider,++run)}

 // Spotify: device code approved in the browser, polled until Spotify hands over the session.
 async function spotifySignIn(){
  const my=++run;halt=true;clear();open='spotify';busy=true;
  try{
   const started=await spotifyBegin();
   if(my!==run)return;
   device=started;view='device';busy=false;
   void openPage(started.url);
   let wait=Math.max(1,started.interval)*1000;
   while(my===run&&device?.device===started.device){
    await sleep(wait);
    if(my!==run||device?.device!==started.device)return;
    const answer=await spotifyPoll(started.device);
    if(my!==run||device?.device!==started.device)return;
    if(answer==='pending')continue;
    if(answer==='slow'){wait+=5000;continue}
    device=null;
    accounts=await loadAccounts();
    await showLists('spotify',my);
   }
  }catch(e){
   if(my!==run)return;
   device=null;busy=false;view='intro';error=said(e);
  }
 }
 function openDevice(){if(device)void openPage(device.url)}

 async function connectLink(){
  const text=input.trim(),site=serviceOf(text),provider=site??picked;
  const typed=site&&!/^https?:/i.test(text)?'https://'+text:text;
  if(!typed||!provider||provider==='spotify'){
   error=!typed?'Paste a link first.':provider==='spotify'?'Sign in with Spotify to import from it.':'That link is not from YouTube Music, SoundCloud, Apple Music or Deezer.';
   field?.focus();
   return;
  }
  const my=++run;halt=true;error='';busy=true;open=provider;
  try{
   let next:Loaded|undefined;
   if(provider==='soundcloud'||provider==='deezer'){
    const got=provider==='soundcloud'?await soundcloudConnect(typed):await deezerConnect(typed);
    if(my!==run)return;
    accounts=await loadAccounts();
    if(!got.loaded&&got.entries){
     entries=got.entries;chosen=new Set(got.entries.map(e=>e.key));view='lists';
     return;
    }
    next=got.loaded;
   }else if(provider==='apple')next=await appleLink(typed);
   else next=await ytmusicLink(typed);
   if(my!==run)return;
   if(!next||!next.songs.length)throw Error('There are no songs at that link.');
   loaded=next;cover=next.cover||'';view='loaded';
  }catch(e){if(my===run){error=said(e);field?.focus()}}
  finally{if(my===run)busy=false}
 }
 function again(){if(open&&accounts[open]&&!loaded)choose(open);else back()}
 async function out(){
  if(!open)return;
  await signOut(open).catch(()=>{});
  accounts=await loadAccounts();
  back();
 }
 function toggle(key:string){
  const next=new Set(chosen);
  if(next.has(key))next.delete(key);else next.add(key);
  chosen=next;
 }
 const toggleAll=()=>{chosen=new Set(chosen.size===entries.length?[]:entries.map(e=>e.key))};

 async function importChosen(){
  if(!open||!chosen.size)return;
  const provider=open,picked=entries.filter(e=>chosen.has(e.key));
  const my=++run;halt=false;error='';busy=true;view='importing';
  let total=0,missed=0,solo=0;const failures:string[]=[];
  try{
   for(let i=0;i<picked.length;i++){
    if(my!==run||halt)break;
    const entry=picked[i];
    cover=entry.image||'';progress={title:entry.title,done:0,all:0,list:i+1,lists:picked.length};
    try{
     const songs=await songsFor(provider,entry);
     if(my!==run||halt)break;
     cover=songs.cover||cover;
     const done=await importLoaded(songs,async state=>{
      if(my!==run)return;
      progress={title:songs.title,done:state.done,all:state.all,list:i+1,lists:picked.length};
      if(state.tracks.length)await refresh();
     },()=>my!==run||halt);
     total+=done.found;missed+=done.missed;if(done.found)solo=done.playlist;
    }catch(e){failures.push(`${entry.title}: ${said(e)}`)}
   }
   if(my!==run)return;
   result={found:total,missed,solo:picked.length===1?solo:undefined};
   error=failures.join('\n');
   view='done';busy=false;progress=null;
  }catch(e){if(my===run){error=said(e);busy=false;progress=null;view='lists'}}
 }
 async function importLoadedView(){
  if(!loaded)return;
  const songs=loaded,my=++run;
  halt=false;error='';busy=true;view='importing';
  progress={title:songs.title,done:0,all:songs.songs.length,list:1,lists:1};
  try{
   const done=await importLoaded(songs,async state=>{
    if(my!==run)return;
    progress={title:songs.title,done:state.done,all:state.all,list:1,lists:1};
    if(state.tracks.length)await refresh();
   },()=>my!==run||halt);
   if(my!==run)return;
   result={found:done.found,missed:done.missed,solo:done.playlist};
   view='done';busy=false;progress=null;
  }catch(e){if(my===run){error=said(e);busy=false;progress=null;view='loaded'}}
 }
 const stop=()=>{halt=true};
</script>

{#snippet art(image:string|undefined,liked=false)}
 <span class="cover">{#if image&&!missing.includes(image)}<img src={image} alt="" referrerpolicy="no-referrer" onerror={()=>missing=[...missing,image]}/>{:else if liked}<Heart size={20}/>{:else}<ListMusic size={20}/>{/if}</span>
{/snippet}

<div class={['stream',{onboard}]} bind:this={root}>
 <div class="split">
  {#key view}
   <div class="words">
    {#if onboard}<svg class={['mark',{turning:busy}]} viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="10" fill="var(--accent)"/><g fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"><path id="stream-arc" d="M19.2 14.4C18.9 10.4 20.1 7.14 23.02 7.87A12.5 12.5 0 0 1 32.49 19.56"/><use href="#stream-arc" transform="rotate(120 20 20)"/><use href="#stream-arc" transform="rotate(240 20 20)"/></g></svg>{/if}
    <h1 tabindex="-1" bind:this={heading}>{words.title}</h1>
    {#if words.line}<p>{words.line}</p>{/if}
    {#if view==='lists'}
     <div class="row"><button class="tonal" onclick={back}>Other services</button><button class="tonal" onclick={()=>void out()}>{open==='spotify'?'Sign out':'Disconnect'}</button></div>
    {/if}
   </div>
   <section class="panel" aria-label={words.title}>
    {#if !desktop}
     <p>Open the Cadence app to bring your playlists over.</p>
    {:else if view==='device'&&device}
     <strong class="code">{device.code}</strong>
     <p role="status">Waiting for your approval. The code works until {new Date(device.expires).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}.</p>
     <div class="row"><button class="primary" onclick={openDevice}>Open Spotify again<ExternalLink size={16}/></button><button class="tonal" onclick={back}>Cancel</button></div>
    {:else if view==='lists'}
     {#if entries.length}
      {#if entries.length>1}
       <button class="entry all" role="checkbox" aria-checked={chosen.size===entries.length||(chosen.size?'mixed':false)} onclick={toggleAll}><span class="tick">{#if chosen.size===entries.length}<Check size={14}/>{:else if chosen.size}<Minus size={14}/>{/if}</span><b>All playlists</b><span class="count">{chosen.size} of {entries.length}</span></button>
      {/if}
      <div class="entries">
       {#each entries as entry (entry.key)}
        <button class="entry" role="checkbox" aria-checked={chosen.has(entry.key)} onclick={()=>toggle(entry.key)}>
         <span class="tick">{#if chosen.has(entry.key)}<Check size={14}/>{/if}</span>{@render art(entry.image,/^(liked|loved)|:likes:/.test(entry.key))}<b class="cut">{entry.title}</b>{#if entry.count}<span class="count">{songCount(entry.count)}</span>{/if}
        </button>
       {/each}
      </div>
      <button class="primary wide" disabled={!chosen.size} onclick={()=>void importChosen()}>{chosen.size?`Import ${chosen.size} ${chosen.size===1?'playlist':'playlists'}`:'Choose a playlist to import'}</button>
     {:else if busy}
      <div class="entries" role="status" aria-label="Reading your playlists">{#each {length:5}}<div class="entry waiting"><span class="cover"></span><i></i></div>{/each}</div>
     {:else}
      <p class={{error}} role={error?'alert':undefined}>{error||'This account has no playlists yet.'}</p>
      <button class="tonal" onclick={()=>reload(open!)}>Try again</button>
     {/if}
    {:else if view==='loaded'&&loaded}
     <div class="big">{@render art(cover)}<div><h2>{loaded.title}</h2><p>{songCount(loaded.songs.length)}</p></div></div>
     <div class="row"><button class="primary" onclick={()=>void importLoadedView()}>Import {songCount(loaded.songs.length)}</button><button class="tonal" onclick={back}>Use another link</button></div>
    {:else if view==='importing'&&progress}
     <div class="big">{@render art(cover)}<div><h2>{progress.title}</h2>{#if progress.lists>1}<p>Playlist {progress.list} of {progress.lists}</p>{/if}</div></div>
     <div class="bar" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={Math.max(progress.all,1)} aria-valuenow={Math.min(progress.done,progress.all)}><i style:transform={`scaleX(${progress.all?progress.done/progress.all:0})`}></i></div>
     <div class="row"><button class="tonal" onclick={stop} disabled={halt}>{halt?'Stopping…':'Stop'}</button><span class="count">{progress.all?`${progress.done} of ${songCount(progress.all)}`:'Reading the playlist…'}</span></div>
    {:else if view==='done'&&result}
     {#if cover}<div class="big">{@render art(cover)}</div>{/if}
     {#if error}<p class="error" role="alert">{error}</p>{/if}
     <div class="row">
      {#if result.solo}<button class="primary" onclick={()=>go(String(result?.solo))}>Open playlist</button>{:else if result.found}<button class="primary" onclick={()=>go('home')}>Go to library</button>{/if}
      <button class={result.found?'tonal':'primary'} onclick={again}>Import more</button>
     </div>
    {:else}
     {#each linked as item (item.id)}
      <button class="account" onclick={()=>choose(item.id)}><span class="logo">{@html item.mark}</span><span class="who"><b class="cut">{accounts[item.id]?.name}</b><small>{item.name}</small></span><ChevronRight size={18}/></button>
     {/each}
     {#if !accounts.spotify}
      <button class="primary wide spotify" onclick={()=>void spotifySignIn()} disabled={busy}><span class="logo">{@html service('spotify').mark}</span>{busy&&open==='spotify'?'Asking Spotify…':'Sign in with Spotify'}</button>
     {/if}
     {#if error&&open==='spotify'}<p class="error" role="alert">{error}</p>{/if}
     <form onsubmit={e=>{e.preventDefault();void connectLink()}}>
      <label for="stream-link">Or paste a link from</label>
      <div class="tiles">
       {#each services as item (item.id)}{#if item.id!=='spotify'}<button type="button" aria-pressed={from===item.id} onclick={()=>pick(item.id)}><span class="logo">{@html item.mark}</span>{item.name}</button>{/if}{/each}
      </div>
      <div class="paste"><input id="stream-link" bind:this={field} bind:value={input} inputmode="url" enterkeyhint="go" autocomplete="off" spellcheck="false" placeholder={(from&&service(from).placeholder)||'https://'} aria-describedby="stream-help" aria-invalid={!!error&&open!=='spotify'}/><button class="tonal" disabled={busy}>{busy&&open!=='spotify'?'Looking…':'Find playlists'}</button></div>
      {#if error&&open!=='spotify'}<p class="error" id="stream-help" role="alert">{error}</p>{:else}<p class="help" id="stream-help">{(from&&service(from).help)||'Works with public playlists and albums, no account needed'}</p>{/if}
     </form>
     {#if onboard}<button class="textbutton" onclick={close}>Skip for now</button>{/if}
    {/if}
   </section>
  {/key}
 </div>
</div>

<style>
 .stream{--under:var(--stage);container:stream/inline-size;height:100%}
 .stream.onboard{--under:var(--frame);position:fixed;inset:0;z-index:25;overflow-y:auto;background:var(--frame)}
 .split{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr) minmax(0,480px);align-items:safe center;gap:clamp(40px,8cqi,96px);width:min(100%,1080px);height:100%;margin:0 auto;padding:24px 0}
 .onboard .split{width:min(100% - 64px,1080px);padding:calc(var(--title) + 24px) 0 40px}
 .words,.panel{animation:enter .35s var(--ease) backwards}
 .panel{animation-delay:.05s}
 .words{display:grid;justify-items:start;gap:16px}
 .words p{max-width:40ch;color:var(--soft);font-size:16px}
 h1{font-size:clamp(28px,4cqi,44px);overflow-wrap:break-word;max-width:14ch}
 .onboard h1{font-size:clamp(32px,4.8cqi,56px)}
 h1:focus{outline:0}
 .mark{width:64px;height:64px;margin-bottom:8px}
 .mark g{transform-origin:20px 20px}
 .mark.turning g{animation:turn 1.4s linear infinite}

 .panel{display:flex;flex-direction:column;gap:16px;min-width:0;max-height:100%}
 .panel>p{color:var(--soft);font-size:15px}
 .row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
 .row :is(.primary,.tonal),.panel>.tonal{height:44px;padding:0 20px;border-radius:22px;font-size:14px}
 .panel>.tonal,.panel>.textbutton{align-self:flex-start}
 .wide{flex:none;height:52px;border-radius:26px;font-size:16px}
 .logo{flex:none;display:block;width:32px;height:32px}
 .logo :global(svg){display:block;width:100%;height:100%}
 .spotify .logo{width:24px;height:24px}
 .spotify .logo :global(circle){fill:currentColor}
 .spotify .logo :global(g){stroke:var(--accent)}

 .account{justify-content:flex-start;gap:12px;height:64px;padding:0 16px;border-radius:var(--r-l);background:var(--well);color:var(--soft)}
 .who{flex:1;display:grid;min-width:0;color:var(--text)}
 .who b{font-size:16px;font-weight:500}
 .who small{color:var(--soft);font-size:13px}

 form{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:8px}
 label{font-size:14px;font-weight:500}
 .tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
 .tiles button{flex-direction:column;height:84px;border-radius:var(--r-m);border:1px solid var(--line);color:var(--soft);font-size:13px;font-weight:500}
 .tiles button[aria-pressed=true]{background:var(--tonal);border-color:transparent;color:var(--on-tonal)}
 .paste{display:flex;gap:8px}
 input{flex:1;height:48px;padding:0 16px;border-radius:var(--r-m);background:var(--well);border:1px solid var(--edge);font-size:16px}
 input:focus-visible{outline-offset:-1px}
 input[aria-invalid=true]{border-color:var(--error)}
 .paste .tonal{height:48px;padding:0 16px;font-size:14px}
 .help,form .error{min-height:20px;font-size:13px}
 .help{color:var(--soft)}
 .error{color:var(--error);white-space:pre-line}
 .textbutton{color:var(--soft)}

 .entries{display:flex;flex-direction:column;gap:2px;min-height:0;overflow-y:auto;margin-right:-8px;padding-right:8px}
 .entry{flex:none;justify-content:flex-start;gap:12px;width:100%;height:64px;padding:0 12px;border-radius:var(--r-m)}
 .entry b{flex:1;font-size:15px;font-weight:500}
 .entry.all{height:44px;color:var(--soft)}
 .entry .cover{width:48px}
 .entry[aria-checked=false]:not(.all) :is(b,.cover){opacity:.6}
 .count{color:var(--soft);font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
 .tick{flex:none;display:grid;place-items:center;width:20px;height:20px;border-radius:6px;border:1.5px solid var(--rail);color:var(--on-accent)}
 :is([aria-checked=true],[aria-checked=mixed]) .tick{background:var(--accent);border-color:transparent}
 .tick :global(svg){stroke-width:3}
 .waiting{display:flex;align-items:center;cursor:default}
 .waiting i{width:45%;height:14px;border-radius:7px;background:var(--high)}

 .code{font-size:clamp(36px,6cqi,56px);font-weight:600;font-stretch:125%;line-height:1.1;font-variant-numeric:tabular-nums;user-select:text}
 .big{display:grid;gap:16px}
 .big .cover{width:min(240px,60%);border-radius:var(--r-l)}
 .big p{margin-top:4px;color:var(--soft);font-size:15px}
 .big h2{overflow-wrap:anywhere}
 .bar{height:8px;border-radius:4px;background:var(--high);overflow:hidden}
 .bar i{display:block;height:100%;border-radius:4px;background:var(--accent);transform-origin:left;transition:transform .3s var(--ease)}

 @media(hover:hover){
  .account:hover{background:var(--high)}
  .entry:not(.waiting):hover,.tiles button:hover:not([aria-pressed=true]){background:var(--well)}
 }
 /* One column: the page scrolls as a whole and the import button stays at the bottom edge. */
 @container stream (max-width:760px){
  .split{grid-template:none/minmax(0,1fr);align-content:start;gap:32px;height:auto;max-width:480px}
  .onboard .split{width:calc(100% - 32px);padding-bottom:calc(env(safe-area-inset-bottom,0px) + 24px)}
  .mark{width:48px;height:48px}
  .panel{max-height:none}
  .entries{overflow:visible;margin-right:0;padding-right:0}
  .entries+.wide{position:sticky;bottom:12px;box-shadow:0 0 0 12px var(--under)}
 }
 @container stream (max-width:400px){
  .tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
  .tiles button{flex-direction:row;justify-content:flex-start;gap:12px;height:56px;padding:0 12px}
 }
</style>
