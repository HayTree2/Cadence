<script lang="ts">
 import {onMount,tick} from 'svelte';
 import {House,LibraryBig,Youtube,Heart,Plus,Settings,Search,FolderPlus,ChevronLeft,ChevronRight,ChevronDown,Play,Pause,Shuffle,Music2,AudioLines,ArrowDownWideNarrow,ListMusic,ListPlus,ListStart,Trash2,X,Menu,Ellipsis,Keyboard,RefreshCcw,Pencil,Palette,Pin,PinOff,CircleCheck,Link,ListEnd,ArrowLeft,ImagePlus,ImageOff,Upload,ListChecks} from '@lucide/svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {listen} from '@tauri-apps/api/event';
 import {open} from '@tauri-apps/plugin-dialog';
 import {db,desktop,android,query,one,init,getSetting,setting,ids,addTo,create,put,preview,removeSamples,albumOrder,art,type Track,type Filter,type Playlist} from './library';
 import {lookup,parseLink} from './youtube';
 import {Playback} from './playback.svelte';
 import Tracks from './Tracks.svelte';
 import Transport from './Transport.svelte';
 import Appearance from './Appearance.svelte';
 import ContextMenu,{type Item,type Head} from './ContextMenu.svelte';
 import Particles from './Particles.svelte';
 import Titlebar from './Titlebar.svelte';
 import Updater from './Updater.svelte';
 import {look,imageURL,loadLook,applyLook} from './look.svelte';
 import Cropper from './Cropper.svelte';
 const navigation=[{id:'home',label:'Home',icon:House},{id:'local',label:'Local Library',icon:LibraryBig},{id:'youtube',label:'YouTube Search',icon:Youtube},{id:'liked',label:'Liked Songs',icon:Heart}];
 type List=Playlist & {size:number;seconds:number};
 type Progress={found:number;unchanged:number;skipped:number};
 let lists=$state.raw<List[]>([]),folders=$state.raw<string[]>([]),ready=$state(false),version=$state(0),count=$state(0);
 let page=$state('home'), source=$state(''),sort=$state(''),text=$state(''),search:HTMLInputElement,navOpen=$state(false);
 let history=$state(['home']),cursor=$state(0),slide=$state(0),scroll=$state(0),height=$state(700),pane:HTMLElement;
 let dialog:HTMLDialogElement,mode=$state(''),name=$state(''),adding=$state<Track>(),apiKey=$state(''),draft=$state(''),ytQuery=$state(''),busy=$state(false),scanning=$state(''),samples=$state(false);
 let appearance=$state(false),toast=$state(''),toastTimer=0,menu=$state(''),target=$state<Track>(),mx=$state(0),my=$state(0);
 let picked=$state(0),pinned=$state.raw<number[]>([]);
 let found=$state.raw<number[]>([]),picker:HTMLInputElement,iconFor=0;
 let cropping=$state.raw<File>();
 let selecting=$state(false),chosen=$state.raw(new Set<number>());
 const computer=desktop&&!/Android/i.test(navigator.userAgent);
 const player=new Playback(notify,()=>version++);
 $effect(applyLook);
 const picture=$derived(imageURL(look.image));
 const mixes=$derived(lists.filter(x=>x.cover));
 const list=$derived(lists.find(l=>l.id===Number(page)));
 const featured=$derived(page==='home'&&!text?mixes[slide%mixes.length]:undefined);
 const subject=$derived(lists.find(l=>l.id===picked)??list);
 const sorted=$derived([...lists].sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id))));
 const heading=$derived(list?.name||({home:'All Tracks',liked:'Liked Songs',queue:'Play Queue',local:'Local Library',youtube:'YouTube Search'}[page]??'All Tracks'));
 const filter:Filter=$derived({page,text,source,sort,found});
 function notify(msg:string){toast=msg;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>toast='',4800)}
 function error(e:unknown){notify(e instanceof Error?e.message:String(e))}
 async function refresh(){
  lists=await query<List>('SELECT p.*, count(t.id) size,coalesce(sum(t.duration),0) seconds FROM playlists p LEFT JOIN entries e ON e.playlist=p.id LEFT JOIN tracks t ON t.id=e.track GROUP BY p.id ORDER BY p.id');
  folders=(await query<{path:string}>('SELECT path FROM folders')).map(f=>f.path);version++;
 }
 onMount(()=>{
  const progress=desktop?listen<Progress>('scan-progress',e=>{scanning=`Scanning · ${e.payload.found}`;version++}):undefined;
  (async()=>{
   await init();await loadLook();await refresh();samples=await getSetting('samples')==='present';apiKey=await getSetting('youtube-key')||'';pinned=JSON.parse(await getSetting('pinned')||'[]');
   const first=await one<Track>('SELECT * FROM tracks ORDER BY id DESC LIMIT 1');
   await player.init(first);ready=true;
   // Songs added by an earlier version are read once more, to pick up their track numbers.
   if(desktop){
    const stale=await query<{locator:string}>("SELECT locator FROM tracks WHERE source='local' AND stamp=''");
    if(stale.length){scanning='Reading track numbers…';try{await invoke('scan',{folders:stale.map(t=>t.locator)});await refresh()}finally{scanning=''}}
   }
  })().catch(error);
  return ()=>{void progress?.then(off=>off());player.reset()};
 });
 // Warm the first YouTube tracks of a list the user is browsing (a saved playlist, Liked
 // Songs, All Tracks) so pressing Play starts from the session's audio cache. Debounced
 // so typing in the filter or flicking between pages doesn't resolve rows never settled on.
 $effect(()=>{
  const f=filter; void version;
  if(!ready||!(/^\d+$/.test(f.page)||f.page==='liked'||f.page==='home'))return;
  const timer=window.setTimeout(()=>{ids(f).then(order=>player.warm(order.slice(0,3))).catch(()=>{})},400);
  return ()=>clearTimeout(timer);
 });
 function go(to:string,push=true){
  if(push&&page!==to){history=history.slice(0,cursor+1);history.push(to);cursor++}
  page=to;text=source=sort=menu='';selecting=false;chosen=new Set();navOpen=false;player.expanded=false;pane.scrollTop=0;
 }
 function back(n:number){cursor+=n;go(history[cursor],false)}
 function move(n:number){slide=(slide+n+mixes.length)%mixes.length}
 async function run(index:number,options:Filter=filter,mix=player.shuffle){
  if(options.page==='queue'){player.select(index);return}
  const order=await ids(options); if(order.length)player.start(order,index,mix);else notify('There are no tracks to play.');
 }
 function mixPlay(mix:List,random=false){
  if(!random&&isPlaying(mix)){player.toggle();return}
  const f={page:String(mix.id),text:'',sort:'',source:''};
  void run(random?Math.floor(Math.random()*mix.size):0,f,random);
 }
 function isPlaying(mix:List){return playingMix===mix.id&&player.playing}
 let playingMix=$state(0);
 function toggle(){if(!player.order.length)void run(0);else player.toggle()}
 function startMix(mix:List,random=false){mixPlay(mix,random);playingMix=mix.id}
 // Gives a search result a place in the library the first time it is kept.
 async function keep(t:Track){
  if(t.id>0)return t;
  const saved=await put(t);found=found.map(id=>id===t.id?saved.id:id);player.rekey(t.id,saved.id);return saved;
 }
 async function like(row:Track){
  const t={...await keep(row),liked:row.liked};
  const liked=t.liked?0:1;
  await db.execute('UPDATE tracks SET liked=? WHERE id=?',[liked,t.id]);if(player.current?.id===t.id)player.current.liked=liked;version++;
 }
 function popup(tag:string,e:MouseEvent,t?:Track,playlist=0){
  target=t;picked=playlist;menu=tag;
  if(e.type==='contextmenu'){mx=e.clientX;my=e.clientY;return}
  const box=(e.currentTarget as HTMLElement).getBoundingClientRect();mx=box.right-220;my=box.bottom+6;
 }
 // Replaces the web view's own menu everywhere except text fields, which keep cut/copy/paste.
 function context(e:MouseEvent){
  const el=e.target as HTMLElement;
  if(e.defaultPrevented||el.closest('input,textarea'))return;
  e.preventDefault();
  if(el.closest('.popup')||dialog.open)return;
  if(el.closest('.now')&&player.current)popup('track',e,player.current);else popup('app',e);
 }
 const playlistIds=(id:number)=>ids({page:String(id),text:'',sort:'',source:''});
 async function playList(id:number,mix=false){
  const order=await playlistIds(id);if(!order.length){notify('There are no tracks to play.');return}
  player.start(order,mix?Math.floor(Math.random()*order.length):0,mix);
 }
 async function queueList(id:number){const order=await playlistIds(id);for(const t of order)player.append(t);notify(`${order.length} added to queue`)}
 async function copyInto(from:number,into:List){for(const t of await playlistIds(from))await addTo(into.id,t);await refresh();notify('Added to '+into.name)}
 async function pin(id:number){
  pinned=pinned.includes(id)?pinned.filter(x=>x!==id):[...pinned,id];await setting('pinned',JSON.stringify(pinned));
 }
 async function copyLink(t:Track){await navigator.clipboard.writeText('https://www.youtube.com/watch?v='+t.locator);notify('Link copied')}
 function chooseIcon(id:number){iconFor=id;picker.value='';picker.click()}
 async function setIcon(id:number,cover:string){await db.execute('UPDATE playlists SET cover=? WHERE id=?',[cover,id]);await refresh()}
 function upload(){cropping=picker.files?.[0]}
 function pick(id:number){const next=new Set(chosen);if(!next.delete(id))next.add(id);chosen=next}
 function select(on:boolean){selecting=on;chosen=new Set();menu=''}
 async function selectAll(){const all=await ids(filter);chosen=new Set(all.every(id=>chosen.has(id))?[]:all)}
 // Songs deleted from the library are remembered, so a folder rescan does not bring them back.
 async function hidden(){return new Set<string>(JSON.parse(await getSetting('hidden')||'[]'))}
 async function unhide(under:string[]){
  const kept=[...await hidden()].filter(p=>!under.some(u=>p===u||p.startsWith(u+'\\')||p.startsWith(u+'/')));
  await setting('hidden',JSON.stringify(kept));
 }
 async function deleteChosen(){
  const gone=JSON.stringify([...chosen]),list=await hidden();
  for(const t of await query<{locator:string}>("SELECT locator FROM tracks WHERE source='local' AND id IN (SELECT value FROM json_each(?))",[gone]))list.add(t.locator);
  await setting('hidden',JSON.stringify([...list]));
  player.drop(chosen);
  await db.execute('DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?))',[gone]);
  const n=chosen.size;select(false);await refresh();notify(`${n} removed from your library`);
 }
 async function takeOut(){
  await db.execute('DELETE FROM entries WHERE playlist=? AND track IN (SELECT value FROM json_each(?))',[Number(page),JSON.stringify([...chosen])]);
  select(false);await refresh();
 }
 async function addFiles(id:number){
  try{
   // Android has no file dialog in the dialog plugin: its own picker mirrors the chosen
  // songs into app storage and returns their paths, which the scanner reads like any file.
  const paths=android?await invoke<string[]>('pick_files'):await open({multiple:true,title:'Add music to this playlist',filters:[{name:'Music',extensions:['mp3','flac','ogg','wav','m4a']}]});if(!paths?.length)return;
   scanning='Adding…';await unhide(paths);await invoke<Progress>('scan',{folders:paths});
   const found=await query<{id:number}>("SELECT id FROM tracks WHERE source='local' AND locator IN (SELECT value FROM json_each(?)) ORDER BY "+albumOrder,[JSON.stringify(paths)]);
   for(const t of found)await addTo(id,t.id);
   await refresh();notify(`${found.length} added`);
  }catch(e){error(e)}finally{scanning=''}
 }
 function menuHead():Head|undefined{
  if(menu==='track'&&target)return {title:target.title,sub:target.artist,image:art(target)};
  if(menu==='list'&&subject)return {title:subject.name,sub:`${subject.size} tracks`,image:subject.cover};
 }
 function quick():Item[]{
  if(menu==='track'&&target){
   const t=target,liked=player.current?.id===t.id?player.current.liked:t.liked;
   return [
    {label:'Play next',short:'Next',icon:ListStart,run:()=>player.append(t.id,true)},
    {label:'Add to queue',short:'Queue',icon:ListPlus,key:'Q',run:()=>player.append(t.id)},
    {label:liked?'Remove from Liked Songs':'Save to Liked Songs',short:liked?'Liked':'Like',icon:liked?CircleCheck:Heart,key:'L',run:()=>void like({...t,liked}).catch(error)},
   ];
  }
  if(menu==='list'&&subject){
   const l=subject;
   return [
    {label:'Play',icon:Play,run:()=>void playList(l.id).catch(error)},
    {label:'Shuffle play',short:'Shuffle',icon:Shuffle,run:()=>void playList(l.id,true).catch(error)},
    {label:'Add to queue',short:'Queue',icon:ListEnd,key:'Q',run:()=>void queueList(l.id).catch(error)},
   ];
  }
  return [];
 }
 function entries():Item[]{
  if(menu==='track'&&target){
   const t=target,liked=player.current?.id===t.id?player.current.liked:t.liked;
   const out:Item[]=[
    {label:'Create playlist',icon:Plus,run:()=>void modal('Create Playlist',t)},
    {label:'Add to playlist',icon:ListMusic,key:'P',sub:[{label:'Create Playlist',icon:Plus,run:()=>void modal('Create Playlist',t)},...sorted.map(l=>({label:l.name,icon:ListMusic,run:()=>void add(l,t).catch(error)}))]},
   ];
   if(list)out.push({label:'Remove from this playlist',icon:Trash2,run:()=>void remove(t).catch(error)});
   if(t.source==='youtube')out.push({label:'Copy YouTube link',icon:Link,line:true,run:()=>void copyLink(t).catch(error)});
   return out;
  }
  if(menu==='list'&&subject){
   const l=subject,held=pinned.includes(l.id);
   return [
    {label:'Create playlist',icon:Plus,run:()=>void modal('Create Playlist')},
    {label:'Rename playlist',icon:Pencil,run:()=>void modal('Rename playlist')},
    {label:'Delete playlist',icon:Trash2,run:()=>void modal('Delete playlist')},
    {label:'Change icon',icon:ImagePlus,line:true,run:()=>chooseIcon(l.id)},
    ...(l.cover?[{label:'Remove icon',icon:ImageOff,run:()=>void setIcon(l.id,'').catch(error)}]:[]),
    {label:'Add to other playlist',icon:ListMusic,key:'P',line:true,off:lists.length<2,sub:sorted.filter(x=>x.id!==l.id).map(x=>({label:x.name,icon:ListMusic,run:()=>void copyInto(l.id,x).catch(error)}))},
    {label:held?'Unpin playlist':'Pin playlist',icon:held?PinOff:Pin,run:()=>void pin(l.id).catch(error)},
   ];
  }
  return [
   {label:'Back',icon:ArrowLeft,off:!cursor,run:()=>back(-1)},
   {label:'Create playlist',icon:Plus,line:true,run:()=>void modal('Create Playlist')},
   {label:'Add folder',icon:FolderPlus,off:!!scanning,run:()=>void scan()},
   {label:'Appearance',icon:Palette,line:true,run:()=>appearance=true},
   {label:'Settings',icon:Settings,run:()=>void modal('Settings')},
  ];
 }
 async function modal(kind:string,t?:Track){
  navOpen=false;menu='';adding=t;mode=kind;draft=apiKey;name=kind==='Rename playlist'?subject?.name||'':'';await tick();dialog.showModal();dialog.querySelector('input')?.focus();
 }
 async function save(){
  if(mode==='Settings'){apiKey=draft.trim();await setting('youtube-key',apiKey)}
  else if(mode==='Remove samples'){player.reset();await removeSamples();samples=false;await refresh();go('home')}
  else if(mode==='Delete songs')await deleteChosen();
  else if(mode==='Delete playlist'&&subject){const open=page===String(subject.id);await db.execute('DELETE FROM playlists WHERE id=?',[subject.id]);await refresh();if(open){go('home');history=['home'];cursor=0}}
  else if(mode==='Rename playlist'&&subject){if(!name.trim())return;await db.execute('UPDATE playlists SET name=? WHERE id=?',[name.trim(),subject.id]);await refresh()}
  else if(mode==='Create Playlist'){
   if(!name.trim())return;const id=await create(name.trim());if(adding)await addTo(id,(await keep(adding)).id);await refresh();go(String(id));
  }
  dialog.close();
 }
 async function add(list:List,t:Track){menu='';const result=await addTo(list.id,(await keep(t)).id);notify(result.rowsAffected?'Added to '+list.name:'Already in '+list.name);await refresh()}
 async function remove(t:Track){menu='';await db.execute('DELETE FROM entries WHERE playlist=? AND track=?',[Number(page),t.id]);await refresh()}
 async function scan(rescan=false){
  if(scanning)return;
  if(!desktop){await modal('Local folders');return}
  try{
   const paths=rescan?folders:android?[await invoke<string>('pick_folder')]:await open({directory:true,multiple:true,title:'Select music folders'});if(!paths?.length)return;
   scanning='Scanning…';if(!rescan)await unhide(paths);const stats=await invoke<Progress>('scan',{folders:paths});
   await db.execute("DELETE FROM tracks WHERE source='local' AND locator IN (SELECT value FROM json_each(?))",[JSON.stringify([...await hidden()])]);await refresh();go('local');notify(`${stats.found} added or updated · ${stats.unchanged} unchanged · ${stats.skipped} skipped`);
  }catch(e){error(e)}finally{scanning=''}
 }
 async function youtube(){
  const q=ytQuery.trim();if(!q||busy)return;busy=true;
  try{
   const {title,tracks}=await lookup(q,apiKey);
   if(!tracks.length){notify('No embeddable videos found.');return}
   // Importing a playlist link saves it as a playlist. Searches and single links are only shown.
   if(title){
    const playlist=await create(title);for(const video of tracks)await addTo(playlist,(await put(video)).id);
    await refresh();go(String(playlist));notify(`${tracks.length} added to ${title}`);
   }else{found=await preview(tracks);go('youtube');version++}
   ytQuery='';
  }catch(e){error(e)}finally{busy=false}
 }
 function keys(e:KeyboardEvent){
  if(e.key==='Escape'){menu='';navOpen=appearance=false;return}
  if(dialog.open||menu||cropping)return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search.focus();return}
  const arrow=e.key==='ArrowRight'||e.key==='ArrowLeft';
  // The focused timeline would otherwise take the arrows and move by its 0.1s step.
  const timeline=arrow&&e.target instanceof HTMLInputElement&&!!e.target.closest('.timeline');
  if((e.target instanceof HTMLInputElement&&!timeline) || e.target instanceof HTMLSelectElement || e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle()}
  else if(arrow){e.preventDefault();player.skip(e.key==='ArrowLeft'?-5:5)}
 }
</script>
<svelte:window onkeydown={keys} onclick={(e)=>{if(!e.composedPath().some(n=>n instanceof Element&&n.matches('.popup')))menu=''}} onresize={()=>menu=''} oncontextmenu={context} />
<!-- Only Windows gets the clear title bar. Linux keeps its system one, and a phone needs none. -->
{#if desktop&&/Windows/i.test(navigator.userAgent)}<Titlebar/><Updater/>{/if}
{#if picture}<div class="backdrop" aria-hidden="true"><div style:background-image={`url("${picture}")`} style:filter={look.blur?`blur(${look.blur}px)`:'none'} style:inset={`-${look.blur*2}px`}></div><i style:opacity={Math.max(look.darken,look.scheme==='light'?65:0)/100}></i></div>{/if}
{#if look.effect!=='None'&&look.strength}<Particles kind={look.effect} amount={look.strength} area="page"/>{/if}
{#if look.snow&&look.snowAmount}<Particles kind="Snow" amount={look.snowAmount} area="page"/>{/if}
{#if look.barSnow&&look.snowAmount}<Particles kind="Snow" amount={look.snowAmount} area="bar"/>{/if}
{#if appearance}<Appearance close={()=>appearance=false}/>{/if}
{#if navOpen}<button aria-label="Close sidebar" class="veil" onclick={()=>navOpen=false}></button>{/if}
<aside class={{visible:navOpen}}>
 <button class="brand" onclick={()=>go('home')}><img src="./mark.svg" alt=""/>Cadence</button>
 <nav>
  {#each navigation as item}
   <button class={{selected:page===item.id}} onclick={()=>go(item.id)}><item.icon size={20} strokeWidth={1.9}/>{item.label}</button>
  {/each}
 </nav>
 <div class="playlists">
  <h3>Playlists</h3>
  <button class="create" onclick={()=>modal('Create Playlist')}><Plus size={18}/>Create Playlist</button>
  <div class="lists">
  {#each sorted as l (l.id)}
   <button class={{selected:page===String(l.id)}} title={l.name} onclick={()=>go(String(l.id))} oncontextmenu={e=>{e.preventDefault();popup('list',e,undefined,l.id)}}>
    <span class="cover">{#if l.cover}<img src={l.cover} alt=""/>{:else}<ListMusic size={17}/>{/if}</span><span class="cut">{l.name}</span>{#if pinned.includes(l.id)}<Pin size={13} class="pinned"/>{/if}
   </button>
  {/each}
  </div>
 </div>
 <div class="settings"><button onclick={()=>modal('Settings')}><Settings size={20}/> Settings</button><button title="Appearance" class="icon" onclick={()=>{appearance=!appearance;navOpen=false}}><Palette size={20}/></button><button title="Keyboard shortcuts" class="icon" onclick={()=>modal('Keyboard shortcuts')}><Keyboard size={20}/></button></div>
</aside>
<div class="workspace">
 <header>
  <button class="icon hamburger" title="Show sidebar" onclick={()=>navOpen=true}><Menu/></button>
  <div class="history"><button class="icon" disabled={!cursor} title="Back" onclick={()=>back(-1)}><ChevronLeft size={21}/></button><button class="icon" title="Forward" disabled={cursor===history.length-1} onclick={()=>back(1)}><ChevronRight size={21}/></button></div>
  <label class="search"><Search size={19}/><input bind:this={search} aria-label="Filter tracks" placeholder="Search tracks, artists, albums..." value={text} oninput={e=>{if(page==='queue')go('home');text=e.currentTarget.value;pane.scrollTop=0}}/>
   {#if text}<button class="icon" title="Clear search" onclick={()=>{text='';search.focus()}}><X size={16}/></button>{:else}<kbd>Ctrl K</kbd>{/if}
  </label>
  <button class="folder" title="Add folder" disabled={!!scanning} onclick={()=>scan()}><FolderPlus size={18}/><span>{scanning||'Add Folder'}</span></button>
 </header>
 <main bind:this={pane} bind:clientHeight={height} onscroll={(e)=>{scroll=e.currentTarget.scrollTop;menu=''}}>
  {#if featured}
   {const mix=$derived(featured)}
   <section class="hero" style:background-image={`url('${mix.cover.replace('.jpg','-full.jpg')}')`} aria-label="Featured playlist">
    <div class="eyebrow"><AudioLines size={18} strokeWidth={2.5}/>Featured Playlist</div>
    <h1><button class="cut" onclick={()=>go(String(mix.id))}>{mix.name}</button></h1>
    <p>{mix.size} tracks <b>•</b> {Math.round(mix.seconds/60)} min</p>
    <div class="actions"><button class="primary" onclick={()=>startMix(mix)}>{#if isPlaying(mix)}<Pause size={16} fill="currentColor"/>Pause{:else}<Play size={16} fill="currentColor"/>Play All{/if}</button>
     <button class="round" title="Shuffle playlist" onclick={()=>startMix(mix,true)}><Shuffle size={18}/></button>
    </div>
    {#if mixes.length>1}<div class="slides">{#each mixes as m,i}<button aria-label={m.name} class={{here:m.id===mix.id}} onclick={()=>slide=i}></button>{/each}</div>
    <div class="arrows"><button class="round" title="Previous playlist" onclick={()=>move(-1)}><ChevronLeft size={18}/></button><button class="round" title="Next playlist" onclick={()=>move(1)}><ChevronRight size={18}/></button></div>{/if}
   </section>
  {/if}
  {#if page==='youtube'}
   <section class="connect"><h2><Youtube size={25}/>YouTube Search</h2>
    <form onsubmit={e=>{e.preventDefault();youtube()}}><input aria-label="Search YouTube" placeholder="Search YouTube or paste a video or playlist URL" bind:value={ytQuery} required/><button class="primary" disabled={busy}>{busy?'Searching…':parseLink(ytQuery)?.list?'Import':'Search'}</button></form>
    {#if !desktop}<p>Video links work without a key. Search and playlist imports require a <button class="accent" onclick={()=>modal('Settings')}>YouTube Data API key</button>.</p>{/if}
   </section>
  {/if}
  <div class="sectionhead">
   {#if list}<button class="listicon" title="Change playlist icon" onclick={()=>list&&chooseIcon(list.id)}>{#if list.cover}<img src={list.cover} alt=""/>{:else}<ImagePlus size={18}/>{/if}</button>{/if}
   <h2 class="cut">{page==='youtube'?'Results':heading}</h2><span class="count">{count}</span>
   {#if list}<button class="icon" title="Playlist options" onclick={(e)=>{e.stopPropagation();popup('list',e)}}><Ellipsis size={20}/></button>{/if}
   {#if page==='local'&&folders.length}<button class="icon" title="Rescan folders" disabled={!!scanning} onclick={()=>scan(true)}><RefreshCcw size={16}/></button>{/if}
   {#if page!=='queue'&&page!=='youtube'}
    {#if selecting}
     <div class="filters">
      <button class="chip" onclick={()=>selectAll().catch(error)}><ListChecks size={15}/>Select all</button>
      {#if list}<button class="chip" disabled={!chosen.size} onclick={()=>takeOut().catch(error)}>Remove from playlist</button>{/if}
      <button class="chip danger" disabled={!chosen.size} onclick={()=>modal('Delete songs')}><Trash2 size={15}/>Delete {chosen.size||''}</button>
      <button class="chip" onclick={()=>select(false)}>Cancel</button>
     </div>
    {:else}
    <div class="filters">
     {#if list&&computer}<button class="chip" disabled={!!scanning} onclick={()=>list&&addFiles(list.id)}><Upload size={15}/>Add files</button>{/if}
     <button class="chip" disabled={!count} onclick={()=>select(true)}><Trash2 size={15}/>Delete</button>
     {#if page!=='local'}<label><span>{source==='youtube'?'YouTube':source==='local'?'Local':'All sources'}</span><ChevronDown size={15}/><select aria-label="Source" bind:value={source} onchange={()=>pane.scrollTop=0}><option value="">All sources</option><option value="local">Local</option><option value="youtube">YouTube</option></select></label>{/if}
     <label class="sort"><ArrowDownWideNarrow size={17}/><span>{sort||(list?'Playlist order':page==='local'?'Album':'Recently added')}</span><ChevronDown size={15}/><select aria-label="Sort by" bind:value={sort} onchange={()=>pane.scrollTop=0}><option value="">{list?'Playlist order':page==='local'?'Album':'Recently added'}</option>{#each page==='local'?['Recently added','Title','Artist','Duration']:['Title','Artist','Album','Duration'] as s}<option>{s}</option>{/each}</select></label>
    </div>
    {/if}
   {/if}
  </div>
  {#if ready}<Tracks {player} {selecting} {chosen} {pick} {version} {filter} {scroll} {height} bind:count {like} {notify} play={(n)=>{playingMix=0;run(n)}} menu={(e,t)=>{e.stopPropagation();popup('track',e,t)}}/>{/if}
 </main>
</div>
<Transport {player} {like} {toggle} queue={page==='queue'} showQueue={()=>page==='queue'&&cursor?back(-1):go('queue')}/>
{#if menu}<ContextMenu head={menuHead()} quick={quick()} items={entries()} x={mx} y={my} close={()=>menu=''}/>{/if}
<input type="file" accept="image/*" hidden bind:this={picker} onchange={upload}/>
{#if cropping}<Cropper file={cropping} fail={error} done={cover=>{cropping=undefined;if(cover)void setIcon(iconFor,cover).catch(error)}}/>{/if}
<dialog bind:this={dialog} aria-label={mode}>
 <form onsubmit={(e)=>{e.preventDefault();save().catch(error)}}>
  <h2>{mode}<button class="icon" title="Close" type="button" onclick={()=>dialog.close()}><X size={21}/></button></h2>
  {#if mode==='Settings'}
   <label>YouTube Data API v3 key<input type="password" autocomplete="off" bind:value={draft} placeholder="Optional API key"/></label>
   <p>Optional in the desktop app: used only if keyless search fails. Stored locally in SQLite. Official embeds may show ads.</p>
   <button class="textbutton" type="button" onclick={()=>{dialog.close();appearance=true}}><Palette size={15}/>Appearance</button>
   {#if folders.length}<strong>Music folders</strong>{#each folders as folder}<p class="cut" title={folder}>{folder}</p>{/each}{/if}
   {#if samples}<button class="textbutton" type="button" onclick={()=>mode='Remove samples'}><Trash2 size={15}/>Remove sample library</button>{/if}
  {:else if mode==='Keyboard shortcuts'}
   {#each [['Play / pause','Space'],['Seek 5 seconds','← / →'],['Search','Ctrl K'],['Close panel','Esc']] as row}<p class="shortcut">{row[0]}<kbd>{row[1]}</kbd></p>{/each}
  {:else if mode==='Local folders'}
   <p>Open Cadence in the desktop app to select music folders and scan MP3, FLAC, WAV, OGG and M4A files.</p>
  {:else if mode==='Delete playlist'}<p>Delete “{subject?.name}”? Tracks will stay in your library.</p>
  {:else if mode==='Delete songs'}<p>Delete {chosen.size} {chosen.size===1?'song':'songs'} from Cadence, including from your playlists? The files on your computer are not touched.</p>
  {:else if mode==='Remove samples'}<p>Remove all bundled recordings and empty sample playlists? Your own tracks will stay in your library.</p>
  {:else}<label>Playlist name<input bind:value={name} required maxlength="80" placeholder="My playlist"/></label>{/if}
  <div class="dialogbuttons"><button class="primary">{mode==='Create Playlist'?'Create':mode==='Delete playlist'||mode==='Delete songs'?'Delete':mode==='Remove samples'?'Remove':mode==='Settings'||mode==='Rename playlist'?'Save':'Done'}</button></div>
 </form>
</dialog>
{#if toast}<button class="toast" aria-live="polite" onclick={()=>toast=''}>{toast}<X size={16}/></button>{/if}
