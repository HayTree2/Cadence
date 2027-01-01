<script lang="ts">
 import {onMount,tick,untrack} from 'svelte';
 import {ArrowUpDown,Clapperboard,Gift,House,LibraryBig,Radio,Heart,Plus,Settings,Search,FolderPlus,ChevronLeft,ChevronRight,ChevronDown,Play,Pause,Shuffle,Music2,ArrowDownWideNarrow,ListMusic,ListPlus,ListStart,Trash2,X,Ellipsis,RefreshCcw,Pencil,Palette,Pin,PinOff,CircleCheck,Link,ListEnd,ArrowLeft,ImagePlus,ImageOff,Upload,Download,ListChecks,SlidersHorizontal} from '@lucide/svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {listen} from '@tauri-apps/api/event';
 import {open} from '@tauri-apps/plugin-dialog';
 import {db,desktop,android,engine,query,one,init,getSetting,setting,ids,addTo,create,put,preview,drafted,forgetUnkept,removeSamples,albumOrder,art,type Track,type Filter,type Playlist} from './library';
 import {lookup,parseLink} from './youtube';
 import {searchSongs,linkTo,type Where} from './everywhere';
 import {found as sighted,keepLinks,marks,names,places,platforms,prepareLinks,type Platform} from './links.svelte';
 import Platforms from './Platforms.svelte';
 import Shelves from './Shelves.svelte';
 import {remember,recall} from './resume';
 import Tidy from './Tidy.svelte';
 import {downloads,loadDownloads,isDownloaded,downloadTrack,removeDownload,downloadList} from './downloads.svelte';
 import {Playback} from './playback.svelte';
 import Tracks from './Tracks.svelte';
 import Transport from './Transport.svelte';
 import Tabs from './Tabs.svelte';
 import Streaming from './Streaming.svelte';
 import {phone} from './gestures';
 import {onBackButtonPress} from '@tauri-apps/api/app';
 import Appearance from './Appearance.svelte';
 import ContextMenu,{type Item,type Head} from './ContextMenu.svelte';
 import Particles from './Particles.svelte';
 import Titlebar from './Titlebar.svelte';
 import {flip} from 'svelte/animate';
 import {calm,enter,pop,slideFrom} from './motion';
 import Updater from './Updater.svelte';
 import {updates,loadUpdates,setAutoUpdate} from './updates.svelte';
 import {look,tint,imageURL,loadLook,applyLook,glideLook,applyClear} from './look.svelte';
 import {loadCustom,paint} from './custom.svelte';
 import {loadLyrics} from './songtext.svelte';
 import {coverColor} from './tint';
 import Discord from './Discord.svelte';
 import {discord,loadDiscord,showOnDiscord} from './presence.svelte';
 import {findSongs,importList,locate,outside,saveList} from './importer';
 import Cropper from './Cropper.svelte';
 import Wrapped from './Wrapped.svelte';
 import EditDetails from './EditDetails.svelte';
 import Customize from './Customize.svelte';
 import Moving from './Moving.svelte';
 import {movable,prepareBanners} from './media.svelte';
 import Cards from './Cards.svelte';
 import Equalizer from './Equalizer.svelte';
 import WhatsNew from './WhatsNew.svelte';
 import LastFm from './LastFm.svelte';
 import {loadLastfm,scrobble} from './scrobbler.svelte';
 import {nowPlaying} from './nowplaying.svelte';
 import {loadEqualizer,tempo,altered} from './sound.svelte';
 import {browse,collection,uploads,type Card,type Kind} from './browse';
 import {appleCards,appleAlbumSongs,appleArtistSongs} from './apple';
 let equalizing=$state(false);let news=$state(false);let onboard=$state(false);
 function dismissStreaming(){onboard=false;void setting('streaming-onboarded','1').catch(error)}
 function openFromStreaming(id:string){dismissStreaming();go(id)}
 // Keep the source of the visible cards even if the next search uses a different service.
 type View={title:string,kind:'artist'|'album'|'playlist',image:string};
 type Shown={cards:Card[],cardKind:Kind,found:number[],view?:View,apple?:boolean};
 let where=$state<Where>('all'),online=$state(false),again=false,unsigned=false;
 const service=$derived(where==='all'?'every platform':names[where]);
 // Albums, artists and playlists are only looked for on these; the others have songs.
 const many=$derived(where==='all'||where==='youtube'||where==='apple');
 /** The same search, somewhere else. In the top bar a second press goes back to your own library. */
 function pickWhere(to:Where,bar=false){
  if(bar&&online&&where===to){online=false;ytQuery='';return}
  where=to;if(bar){online=true;ytQuery||=text;text=''}
  if(!ytQuery.trim()){if(bar)search.focus()}
  else if(busy)again=true;else void youtube();
 }
 let ytKind=$state<Kind>('songs'),result=$state.raw<Shown>({cards:[],cardKind:'songs',found:[]}),trail=$state.raw<Shown[]>([]),visit=0;
 function show(next:Shown){visit++;result=next;found=next.found;version++;if(pane)pane.scrollTop=0}
 function backResult(){const last=trail[trail.length-1];if(!last)return;trail=trail.slice(0,-1);show(last)}
 // Album releases come without pictures; they are filled in once the list is up.
 async function covers(){
  const token=visit,waiting=result.cards.filter(c=>!c.image);
  const work=async()=>{for(let c=waiting.shift();c&&token===visit;c=waiting.shift()){
   const [got]=await browse('cover',c.id).catch(()=>[]);if(!got||token!==visit)continue;
   result={...result,cards:result.cards.map(x=>x.id===got.id?{...x,image:got.image}:x)};
  }};
  await Promise.all([work(),work()]);
 }
 async function openCard(card:Card){
  if(busy)return;busy=true;
  try{
   const before={...result,found};
   if(result.apple){
    const artist=result.cardKind==='artists';
    const songs=artist?await appleArtistSongs(card.id,card.title):await appleAlbumSongs(card.id);
    if(!songs.length){notify('No songs found on Apple Music.');return}
    const ids=await preview(songs);
    trail=[...trail,before];show({cards:[],cardKind:'songs',found:ids,apple:true,view:{title:card.title,kind:artist?'artist':'album',image:card.image}});
   }else if(result.cardKind==='artists'){
    const [songs,albums]=await Promise.all([uploads(card.id,card.title),browse('releases',card.id)]);
    trail=[...trail,before];show({cards:albums,cardKind:'albums',found:await preview(songs),view:{title:card.title,kind:'artist',image:card.image}});void covers();
   }else{
    const album=result.cardKind==='albums';const songs=await collection(card.id,album?card.title:'');
    trail=[...trail,before];show({cards:[],cardKind:'songs',found:await preview(songs),view:{title:card.title,kind:album?'album':'playlist',image:card.image}});
   }
  }catch(e){error(e)}finally{busy=false}
 }
 async function saveCollection(){
  const view=result.view;if(!view||busy)return;busy=true;
  try{
   const playlist=await create(view.title),rows=await query<Track>('SELECT * FROM tracks WHERE id IN (SELECT value FROM json_each(?))',[JSON.stringify(found)]);
   const known=new Map(rows.map(t=>[t.id,t]));
   for(const id of found){const t=known.get(id)??drafted(id);if(t)await addTo(playlist,(await keep(t)).id)}
   await refresh();notify(`Saved ${view.title}`);
  }catch(e){error(e)}finally{busy=false}
 }
 import {prepareEdits} from './edits';
 let editing=$state.raw<Track[]>(),custom=$state.raw<Track>();
 async function editChosen(){editing=await query<Track>('SELECT * FROM tracks WHERE id IN (SELECT value FROM json_each(?))',[JSON.stringify([...chosen])])}
 async function edited(changed:boolean){
  const ids=editing?.map(t=>t.id)??(custom?[custom.id]:[]);editing=custom=undefined;if(!changed)return;
  const playing=player.current;
  if(playing&&ids.includes(playing.id)){const now=await one<Track>('SELECT * FROM tracks WHERE id=?',[playing.id]);if(now)Object.assign(playing,{title:now.title,artist:now.artist,album:now.album,art:now.art})}
  select(false);await refresh();notify('Details updated');
 }
 import {prepare,record,available} from './stats';
 import Week from './Week.svelte';
 let wrapped=$state(false),stopRecording:ReturnType<typeof record>|undefined,stopScrobbling:(()=>void)|undefined,stopRemembering:(()=>void)|undefined,stopDiscord:(()=>void)|undefined;
 let stopMedia:(()=>void)|undefined;
 const showWrapped=available();
 const navigation=[{id:'home',label:'Home',tab:'Home',icon:House},{id:'local',label:'Local Library',tab:'Library',icon:LibraryBig},{id:'youtube',label:'Search',tab:'Search',icon:Search},{id:'streaming',label:'Streaming',tab:'Streaming',icon:Radio},{id:'liked',label:'Liked Songs',tab:'Liked',icon:Heart}];
 type List=Playlist & {size:number;seconds:number};
 type Progress={found:number;unchanged:number;skipped:number};
 let lists=$state.raw<List[]>([]),folders=$state.raw<string[]>([]),ready=$state(false),version=$state(0),count=$state(0),total=$state(0);
 function lasts(s:number){const m=Math.round(s/60);return m>=60?`${Math.floor(m/60)} hr ${m%60} min`:s>=60?`${m} min`:`${Math.round(s)} sec`}
 let page=$state('home'), source=$state(''),sort=$state(''),text=$state(''),search:HTMLInputElement,navOpen=$state(false);
 let history=$state(['home']),cursor=$state(0),slide=$state(0),scroll=$state(0),height=$state(700),pane:HTMLElement;
 let dialog:HTMLDialogElement,mode=$state(''),name=$state(''),adding=$state<Track>(),apiKey=$state(''),draft=$state(''),ytQuery=$state(''),busy=$state(false),scanning=$state(''),samples=$state(false);
 let appearance=$state(false),toast=$state(''),toastTimer=0,menu=$state(''),target=$state<Track>(),mx=$state(0),my=$state(0);
 let picked=$state(0),pinned=$state.raw<number[]>([]);
 let found=$state.raw<number[]>([]),picker:HTMLInputElement,iconFor=0;
 let cropping=$state.raw<File>();
 let selecting=$state(false),chosen=$state.raw(new Set<number>());
 const player=new Playback(notify,()=>version++);
 $effect(applyLook);$effect(glideLook);$effect(applyClear);$effect(paint);
 // The accent follows the cover, when asked to. A song without one gets the chosen colour back.
 $effect(()=>{
  const cover=look.follow&&player.current?art(player.current):'';let stale=false;
  if(cover)void coverColor(cover).then(color=>{if(!stale)tint.color=color});else tint.color='';
  return ()=>{stale=true};
 });
 $effect(()=>player.retune(tempo(),altered()));
 const picture=$derived(imageURL(look.image));
 let connectHeight=$state(0),headHeight=$state(0);
 const list=$derived(lists.find(l=>l.id===Number(page)));
 // At the top a playlist has a large header; once its bar reaches the top edge, the bar takes over.
 // All Tracks, Local Library, Liked Songs and the Play Queue share the playlists' sticky bar.
 const headed=$derived(!!list||['home','liked','queue','local'].includes(page));
 let barhead=$state.raw<HTMLElement>(),docked=$state(false),collage=$state.raw<string[]>([]);
 $effect(()=>{scroll;height;page;list;docked=headed&&!!barhead&&barhead.getBoundingClientRect().top<=pane.getBoundingClientRect().top+1});
 // A first search shows placeholders where its results will land.
 const searching=$derived(page==='youtube'&&busy&&!found.length&&!result.cards.length&&!result.view);
 // With no picture of its own, a playlist shows the covers of its first four albums.
 $effect(()=>{
  version;const id=list?.id,own=list?.cover;let canceled=false;
  if(!id||own){collage=[];return}
  query<Track>("SELECT t.source,t.art FROM tracks t JOIN entries e ON e.track=t.id WHERE e.playlist=? AND t.art!='' GROUP BY t.album ORDER BY min(e.position) LIMIT 4",[id]).then(found=>{if(!canceled)collage=found.map(art)}).catch(error);
  return ()=>{canceled=true};
 });
  const subject=$derived(lists.find(l=>l.id===picked)??list);
 const sorted=$derived([...lists].sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id))));
 // Up to three featured playlists, filled from the left.
 const shown=$derived(Array.from({length:Math.min(3,sorted.length)},(_,i)=>sorted[(slide+i)%sorted.length]));
 const heading=$derived(list?.name||({home:'All Tracks',liked:'Liked Songs',queue:'Play Queue',local:'Local Library',youtube:'Search',streaming:'Streaming'}[page]??'All Tracks'));
 const filter:Filter=$derived({page,text,source,sort,found});
 function notify(msg:string){toast=msg;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>toast='',4800)}
 function error(e:unknown){notify(e instanceof Error?e.message:String(e))}
 async function refresh(){
  lists=await query<List>('SELECT p.*, count(t.id) size,coalesce(sum(t.duration),0) seconds FROM playlists p LEFT JOIN entries e ON e.playlist=p.id LEFT JOIN tracks t ON t.id=e.track GROUP BY p.id ORDER BY p.id');
  folders=(await query<{path:string}>('SELECT path FROM folders')).map(f=>f.path);version++;
 }
 onMount(()=>{
  const returns=android?onBackButtonPress(backButton):undefined;
  const progress=desktop?listen<Progress>('scan-progress',e=>{scanning=`Scanning, ${e.payload.found} found`;version++}):undefined;
  (async()=>{
   await init();await prepare();await prepareEdits();await prepareBanners();await prepareLinks();await loadEqualizer();await loadUpdates();await loadLook();await loadCustom();await loadLyrics();await refresh();samples=await getSetting('samples')==='present';apiKey=await getSetting('youtube-key')||'';pinned=JSON.parse(await getSetting('pinned')||'[]');
   const first=await one<Track>('SELECT * FROM tracks ORDER BY id DESC LIMIT 1');
   await loadDownloads().catch(error);
   await player.init(first);await recall(player).catch(()=>{});stopRemembering=remember(player);ready=true;stopRecording=record(player);
   await loadLastfm();if(desktop)stopScrobbling=scrobble(player);await loadDiscord();stopDiscord=showOnDiscord(player);if(android)stopMedia=nowPlaying(player);
   // Shown until it is closed once; a later list of features takes a new value here.
   news=await getSetting('whatsnew')!=='1.2';
   // First launch opens on the streaming sign-in page until it is skipped or finished once.
   onboard=await getSetting('streaming-onboarded')!=='1';
   // Songs added by an earlier version are read once more, to pick up their track numbers.
   if(desktop){
    const stale=await query<{locator:string}>("SELECT locator FROM tracks WHERE source='local' AND stamp=''");
    if(stale.length){scanning='Reading track numbers…';try{await invoke('scan',{folders:stale.map(t=>t.locator)});await refresh()}finally{scanning=''}}
   }
  })().catch(error);
  return ()=>{void progress?.then(off=>off());void returns?.then(off=>off.unregister());stopRecording?.stop();stopRemembering?.();stopScrobbling?.();stopDiscord?.();stopMedia?.();player.reset()};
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
  page=to;text=source=sort=menu='';if(to!=='youtube'){online=false;ytQuery=''}arranging=0;selecting=false;chosen=new Set();navOpen=false;player.expanded=false;pane.scrollTop=0;if(phone.current)appearance=false;
 }
 // The playlist being re-arranged. Dragging only makes sense on its own order, with nothing filtered out.
 let arranging=$state(0);
 const reorderable=$derived(!!list&&arranging===list.id&&!sort&&!source&&!text);
 function startArrange(id:number){if(page!==String(id))go(String(id));text=source=sort='';selecting=false;chosen=new Set();arranging=id}
 async function moveSong(from:number,to:number){
  const id=Number(page),order=(await query<{track:number}>('SELECT track FROM entries WHERE playlist=? ORDER BY position',[id])).map(r=>r.track);
  order.splice(to,0,...order.splice(from,1));
  // New places all sit past the old ones, so one statement can never collide halfway.
  const {last}=await one<{last:number}>('SELECT max(position) AS last FROM entries');
  await db.execute('UPDATE entries SET position=?+1+(SELECT key FROM json_each(?) WHERE value=entries.track) WHERE playlist=?',[last,JSON.stringify(order),id]);
  await refresh();
 }
 function back(n:number){cursor+=n;go(history[cursor],false)}
 // The phone's bottom bar. The next page comes in from the side its section is on.
 let way=0;
 function section(id:string){
  const at=(p:string)=>p==='lists'?navigation.length:navigation.findIndex(item=>item.id===p),was=navOpen||list?navigation.length:at(page);
  if(id==='lists'){navOpen=true;appearance=false;return}
  way=Math.sign(at(id)-was);go(id);
 }
 // Android's back button closes whatever is on top, then walks back through the pages, then leaves the music playing.
 function backButton(){
  const open=[...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
  const shut=document.querySelector<HTMLElement>('.closelyrics')??document.querySelector<HTMLElement>('.focusview>.icon,.dock.open [title="Hide video"]');
  if(open)open.close();else if(onboard)dismissStreaming();else if(menu)menu='';else if(wrapped)wrapped=false;else if(shut)shut.click();
  else if(appearance)appearance=false;else if(navOpen)navOpen=false;else if(selecting)select(false);else if(arranging)arranging=0;
  else if(page==='youtube'&&trail.length)backResult();else if(cursor)back(-1);else void invoke('to_back').catch(error);
 }
 function move(n:number){slide=(slide+n+sorted.length)%sorted.length;void tick().then(()=>enter(pane.querySelectorAll('.hero.lead>*'),{x:32*n,y:0}))}
 // A new page rises in, and the highlight in the sidebar slides over to it. The songs bring themselves in.
 let marked:Element|null=null;
 $effect(()=>{page;untrack(()=>{
  if(phone.current&&way)enter([pane],{x:36*way,y:0});else enter(pane.querySelectorAll('.plhero>:not(.wash),.connect,.sectionhead'));
  way=0;
  const now=document.querySelector('aside .selected');slideFrom(marked,now);marked=now;
 })});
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
 function headPlay(){
  if(!list)return;
  if(playingMix===list.id&&player.current)toggle();else{playingMix=list.id;void run(0).catch(error)}
 }
 function toggle(){if(player.order.length)player.toggle();else if(player.current&&player.position)void playFrom(player.current.id,player.position).catch(error);else void run(0)}
 // A place was picked in the song shown at launch: play that song from there, and the list after it.
 async function playFrom(id:number,at:number){
  const order=filter.page==='queue'?[]:await ids(filter),i=order.indexOf(id);
  player.start(i<0?[id]:order,Math.max(i,0));player.seek(at);
 }
 function startMix(mix:List,random=false){mixPlay(mix,random);playingMix=mix.id}
 // Gives a search result a place in the library the first time it is kept.
 async function keep(t:Track){
  if(t.id>0)return t;
  const saved=await put(t);await keepLinks(saved);found=found.map(id=>id===t.id?saved.id:id);player.rekey(t.id,saved.id);return saved;
 }
 async function like(row:Track){
  const t={...await keep(row),liked:row.liked};
  const liked=t.liked?0:1;
  await db.execute('UPDATE tracks SET liked=? WHERE id=?',[liked,t.id]);if(player.current?.id===t.id)player.current.liked=liked;version++;
 }
 // A scroll that ended just before the menu opened reports itself late, and must not close it.
 let openedAt=0;
 function popup(tag:string,e:MouseEvent,t?:Track,playlist=0){
  openedAt=pane.scrollTop;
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
 async function copyLink(t:Track,on:Platform){
  if(on==='youtube'&&t.source==='youtube'&&!await locate(t)){notify('This song was not found on YouTube.');return}
  if(!places(t).links[on])notify(`Looking for it on ${names[on]}…`);
  await navigator.clipboard.writeText(await linkTo(t,on));notify(`${names[on]} link copied`);
 }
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
 // Online songs taken out of a playlist leave the library too, unless something else keeps them.
 async function forget(ids:number[]){
  const gone=await forgetUnkept(ids,player.current?[player.current.id]:[],downloads.items);
  if(gone.length)player.drop(new Set(gone));
 }
 async function takeOut(){
  const out=[...chosen];
  await db.execute('DELETE FROM entries WHERE playlist=? AND track IN (SELECT value FROM json_each(?))',[Number(page),JSON.stringify(out)]);
  await forget(out);select(false);await refresh();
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
    ...(t.id>0?[{label:'Edit details',icon:Pencil,run:()=>{menu='';editing=[t]}}]:[]),
    {label:'Create playlist',icon:Plus,run:()=>void modal('Create playlist',t)},
    {label:'Add to playlist',icon:ListMusic,key:'P',sub:[{label:'Create playlist',icon:Plus,run:()=>void modal('Create playlist',t)},...sorted.map(l=>({label:l.name,icon:ListMusic,run:()=>void add(l,t).catch(error)}))]},
   ];
   if(list)out.push({label:'Remove from this playlist',icon:Trash2,run:()=>void remove(t).catch(error)});
   if(movable)out.push({label:'Customize',icon:Clapperboard,line:true,run:()=>{menu='';custom=t}});
   if(desktop||t.source==='youtube')out.push({label:'Copy link',icon:Link,line:true,sub:(desktop?platforms:['youtube'] as const).map(p=>({label:names[p],mark:marks[p],run:()=>void copyLink(t,p).catch(error)}))});
   if(desktop&&t.source==='youtube'){
    const offline=isDownloaded(t);
    out.push({label:offline?'Remove download':'Download',icon:offline?Trash2:Download,off:downloads.busy.has('youtube:'+t.locator),
     run:()=>void (offline?removeDownload(t,notify):keep(t).then(saved=>downloadTrack(saved,notify))).catch(error)});
   }
   return out;
  }
  if(menu==='list'&&subject){
   const l=subject,held=pinned.includes(l.id);
   return [
    {label:'Create playlist',icon:Plus,run:()=>void modal('Create playlist')},
    {label:'Rename playlist',icon:Pencil,run:()=>void modal('Rename playlist')},
    {label:'Re-arrange',icon:ArrowUpDown,off:l.size<2,run:()=>{menu='';startArrange(l.id)}},
    ...(desktop?[{label:'Download playlist',icon:Download,off:!l.size,run:()=>void playlistIds(l.id).then(ids=>downloadList(ids,l.name,notify)).catch(error)}]:[]),
    {label:'Delete playlist',icon:Trash2,run:()=>void modal('Delete playlist')},
    {label:'Change icon',icon:ImagePlus,line:true,run:()=>chooseIcon(l.id)},
    ...(l.cover?[{label:'Remove icon',icon:ImageOff,run:()=>void setIcon(l.id,'').catch(error)}]:[]),
    {label:'Add to other playlist',icon:ListMusic,key:'P',line:true,off:lists.length<2,sub:sorted.filter(x=>x.id!==l.id).map(x=>({label:x.name,icon:ListMusic,run:()=>void copyInto(l.id,x).catch(error)}))},
    {label:held?'Unpin playlist':'Pin playlist',icon:held?PinOff:Pin,run:()=>void pin(l.id).catch(error)},
   ];
  }
  return [
   {label:'Back',icon:ArrowLeft,off:!cursor,run:()=>back(-1)},
   {label:'Create playlist',icon:Plus,line:true,run:()=>void modal('Create playlist')},
   {label:'Add folder',icon:FolderPlus,off:!!scanning,run:()=>void scan()},
   {label:'Appearance',icon:Palette,line:true,run:()=>appearance=true},
   {label:'Settings',icon:Settings,run:()=>void modal('Settings')},
  ];
 }
 async function modal(kind:string,t?:Track){
  navOpen=false;menu='';adding=t;mode=kind;draft=apiKey;name=kind==='Rename playlist'?subject?.name||'':'';await tick();dialog.showModal();if(!phone.current||kind!=='Settings')dialog.querySelector('input')?.focus();
 }
 async function save(){
  if(mode==='Settings'){apiKey=draft.trim();await setting('youtube-key',apiKey)}
  else if(mode==='Remove samples'){player.reset();await removeSamples();samples=false;await refresh();go('home')}
  else if(mode==='Delete songs')await deleteChosen();
  else if(mode==='Delete playlist'&&subject){const open=page===String(subject.id);const held=(await query<{track:number}>('SELECT track FROM entries WHERE playlist=?',[subject.id])).map(e=>e.track);await db.execute('DELETE FROM playlists WHERE id=?',[subject.id]);await forget(held);await refresh();if(open){go('home');history=['home'];cursor=0}}
  else if(mode==='Rename playlist'&&subject){if(!name.trim())return;await db.execute('UPDATE playlists SET name=? WHERE id=?',[name.trim(),subject.id]);await refresh()}
  else if(mode==='Create playlist'){
   if(!name.trim())return;const id=await create(name.trim());if(adding)await addTo(id,(await keep(adding)).id);await refresh();go(String(id));
  }
  dialog.close();
 }
 async function add(list:List,t:Track){menu='';const result=await addTo(list.id,(await keep(t)).id);notify(result.rowsAffected?'Added to '+list.name:'Already in '+list.name);await refresh()}
 async function remove(t:Track){menu='';await db.execute('DELETE FROM entries WHERE playlist=? AND track=?',[Number(page),t.id]);await forget([t.id]);await refresh()}
 async function scan(rescan=false){
  if(scanning)return;
  if(!desktop){await modal('Local folders');return}
  try{
   const paths=rescan?folders:android?[await invoke<string>('pick_folder')]:await open({directory:true,multiple:true,title:'Select music folders'});if(!paths?.length)return;
   scanning='Scanning…';if(!rescan)await unhide(paths);const stats=await invoke<Progress>('scan',{folders:paths});
   await db.execute("DELETE FROM tracks WHERE source='local' AND locator IN (SELECT value FROM json_each(?))",[JSON.stringify([...await hidden()])]);await refresh();go('local');notify(`${stats.found} added or updated, ${stats.unchanged} unchanged, ${stats.skipped} skipped`);
  }catch(e){error(e)}finally{scanning=''}
 }
 // A list from another service. Its songs are looked for on YouTube when they are about to play.
 let bringing=$state(false);
 async function bring(link:string){
  bringing=true;
  try{
   const list=await importList(link),{playlist,done}=await saveList(list);await refresh();
   ytQuery='';if(page==='youtube')go(String(playlist));
   notify(`${done} added to ${list.title}${list.cut?'. Spotify only shows the first 100 songs of a list':''}`);
  }finally{bringing=false}
 }
 async function youtube(){
  const q=ytQuery.trim();if(!q||busy)return;busy=true;
  try{
   // An album link shows its songs without saving anything.
   if(outside(q)&&/\/album\//i.test(q)){
    bringing=true;
    const songs=await findSongs((await importList(q)).songs).finally(()=>bringing=false);
    if(!songs.length){notify('None of these songs were found on YouTube.');return}
    trail=[];show({cards:[],cardKind:'songs',found:await preview(songs)});go('youtube');ytQuery='';return;
   }
   if(outside(q)){await bring(q);return}
   if(desktop&&!parseLink(q)){
    const kind=many?ytKind:'songs',apple=where==='apple';
    if(apple&&kind==='playlists'){
     notify('Apple Music playlist search is unavailable. Import a playlist link in Streaming.');return;
    }
    if(kind!=='songs'){
     const cards=apple&&kind!=='playlists'?await appleCards(q,kind):await browse(kind,q);
     if(!cards.length){notify(`No ${kind} found.`);return}
     trail=[];show({cards,cardKind:kind,found:[],apple});go('youtube');return;
    }
    const {songs,missed}=await searchSongs(q,where);
    if(!songs.length){notify(`No songs found on ${service}.`);return}
    for(const s of songs)sighted(s,s.places);
    trail=[];show({cards:[],cardKind:'songs',found:await preview(songs),apple});go('youtube');
    // Not being signed in to Spotify is said once, not after every search.
    const silent=missed.filter(m=>!(unsigned&&m.why.startsWith('Sign in')));unsigned||=missed.some(m=>m.why.startsWith('Sign in'));
    if(silent.length)notify('Searched without '+silent.map(m=>`${names[m.on]} (${m.why.replace(/\.$/,'')})`).join(', '));
    return;
   }
   const {title,tracks}=await lookup(q,apiKey);
   if(!tracks.length){notify('No embeddable videos found.');return}
   // Importing a playlist link saves it as a playlist. Searches and single links are only shown.
   if(title){
    const playlist=await create(title);for(const video of tracks)await addTo(playlist,(await put(video)).id);
    await refresh();go(String(playlist));notify(`${tracks.length} added to ${title}`);
   }else{trail=[];show({cards:[],cardKind:'songs',found:await preview(tracks)});go('youtube')}
   ytQuery='';
  }catch(e){error(e)}finally{busy=false;if(again){again=false;void youtube()}}
 }
 function keys(e:KeyboardEvent){
  if(wrapped||editing||custom||equalizing||news)return;
  if(e.key==='Escape'){menu='';navOpen=appearance=false;return}
  if(dialog.open||menu||cropping)return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search.focus();return}
  const arrow=e.key==='ArrowRight'||e.key==='ArrowLeft';
  // The focused timeline would otherwise take the arrows and move by its 0.1s step.
  const timeline=arrow&&e.target instanceof HTMLInputElement&&!!e.target.closest('.timeline');
  if((e.target instanceof HTMLInputElement&&!timeline) || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLOptionElement || e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle()}
  else if(arrow){e.preventDefault();player.skip(e.key==='ArrowLeft'?-5:5)}
 }
</script>
<svelte:window onkeydown={keys} onclick={(e)=>{if(!e.composedPath().some(n=>n instanceof Element&&n.matches('.popup')))menu=''}} onresize={()=>menu=''} oncontextmenu={context} />
<!-- Only Windows gets its own caption buttons. Linux keeps the system title bar, and a phone needs none.
     Both desktops offer updates; a phone installs them by hand. -->
{#if desktop&&/Windows/i.test(navigator.userAgent)}<Titlebar/>{/if}
{#if onboard}<Streaming onboard refresh={refresh} close={dismissStreaming} go={openFromStreaming}/>{/if}
{#if desktop}<Updater playing={player.playing}/>{/if}
{#if look.video}<div class="backdrop" aria-hidden="true"><div style:filter={look.blur?`blur(${look.blur}px)`:'none'} style:inset={`-${look.blur*2}px`}><Moving file={look.video}/></div><i style:opacity={look.scheme==='light'?0:look.darken/100}></i></div>
{:else if picture}<div class="backdrop" aria-hidden="true"><div style:background-image={`url("${picture}")`} style:filter={look.blur?`blur(${look.blur}px)`:'none'} style:inset={`-${look.blur*2}px`}></div><i style:opacity={look.scheme==='light'?0:look.darken/100}></i></div>{/if}
{#if look.effect!=='None'&&look.strength}<Particles kind={look.effect} amount={look.strength}/>{/if}
{#if appearance}<Appearance close={()=>appearance=false}/>{/if}
{#if wrapped}<Wrapped close={()=>wrapped=false} {picture} accent={look.accent} {notify}/>{/if}
{#if navOpen}<button aria-label="Close sidebar" class="shade" onclick={()=>navOpen=false}></button>{/if}
{#snippet facts(size:number,seconds:number)}
 <p class="facts"><span>{size} {size===1?'song':'songs'}</span>{#if seconds}<span>{lasts(seconds)}</span>{/if}</p>
{/snippet}
<aside class={{visible:navOpen}}>
 <div class="brandrow" data-tauri-drag-region><button class="brand" onclick={()=>go('home')}><svg aria-hidden="true" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="var(--accent)"/><g fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"><path id="brand-arc" d="M19.2 14.4C18.9 10.4 20.1 7.14 23.02 7.87A12.5 12.5 0 0 1 32.49 19.56"/><use href="#brand-arc" transform="rotate(120 20 20)"/><use href="#brand-arc" transform="rotate(240 20 20)"/></g></svg>Cadence</button></div>
 <nav aria-label="Library">
  {#each navigation as item}
   <button class={{selected:page===item.id}} title={item.label} aria-current={page===item.id?'page':undefined} onclick={()=>go(item.id)}><item.icon size={18}/>{item.label}</button>
  {/each}
  {#if showWrapped}<button title="Wrapped" onclick={()=>{navOpen=false;void stopRecording?.flush().then(()=>wrapped=true)}}><Gift size={18}/>Wrapped</button>{/if}
 </nav>
 <div class="playlists">
  <div class="listhead"><h3>Playlists</h3><button class="icon" title="Create playlist" onclick={()=>modal('Create playlist')}><Plus size={18}/></button></div>
  <div class="lists">
  {#each sorted as l (l.id)}
   <button class={{selected:page===String(l.id)}} title={l.name} aria-current={page===String(l.id)?'page':undefined} animate:flip={{duration:calm()?0:280}} in:pop={{x:-12}} out:pop={{x:-12,ms:160}} onclick={()=>go(String(l.id))} oncontextmenu={e=>{e.preventDefault();popup('list',e,undefined,l.id)}}>
    <span class="cover">{#if l.cover}<img src={l.cover} alt=""/>{:else}<ListMusic size={18}/>{/if}</span><span class="cut">{l.name}<small>{l.size} {l.size===1?'song':'songs'}</small></span>{#if pinned.includes(l.id)}<Pin size={14} class="pinned" aria-label="Pinned"/>{/if}
   </button>
  {:else}
   {#if ready}<p>No playlists yet</p>{/if}
  {/each}
  </div>
 </div>
 <div class="settings"><button class="open" title="Settings" onclick={()=>modal('Settings')}><Settings size={18}/>Settings</button><button title="Appearance" class="icon" onclick={()=>{appearance=!appearance;navOpen=false}}><Palette size={18}/></button>{#if phone.current}<button title="Sound and effects" class="icon" onclick={()=>{equalizing=true;navOpen=false}}><SlidersHorizontal size={18}/></button>{/if}</div>
</aside>
<div class="workspace">
 <header data-tauri-drag-region>
  <div class="history"><button class="icon" disabled={!cursor} title="Back" onclick={()=>back(-1)}><ChevronLeft size={20}/></button><button class="icon" title="Forward" disabled={cursor===history.length-1} onclick={()=>back(1)}><ChevronRight size={20}/></button></div>
  <label class="search"><Search size={18}/><input bind:this={search} aria-label={online?'Search '+service:'Search your library'} placeholder={online?'Search '+service:'Search your library'} value={online?ytQuery:text} oninput={e=>{if(online){ytQuery=e.currentTarget.value;return}if(page==='queue')go('home');text=e.currentTarget.value;pane.scrollTop=0}} onkeydown={e=>{if(e.key!=='Enter')return;if(phone.current)e.currentTarget.blur();if(online)void youtube()}}/>
   {#if online?ytQuery:text}<button class="icon" title="Clear search" onclick={()=>{if(online)ytQuery='';else text='';search.focus()}}><X size={16}/></button>{:else}<kbd>Ctrl K</kbd>{/if}
  </label>
  {#if desktop&&!phone.current}<Platforms small at={online||page==='youtube'?where:''} pick={to=>pickWhere(to,true)}/>{/if}
  <button class="folder" title="Add folder" disabled={!!scanning} onclick={()=>scan()}><FolderPlus size={18}/><span aria-live="polite">{scanning||'Add folder'}</span></button>
 </header>
 <main bind:this={pane} style:--stick={page==='youtube'?`${connectHeight}px`:headed?`${headHeight}px`:'0px'} bind:clientHeight={height} onscroll={(e)=>{scroll=e.currentTarget.scrollTop;if(Math.abs(scroll-openedAt)>4)menu=''}}>
  {#if page==='streaming'}
   <Streaming refresh={refresh} close={dismissStreaming} go={openFromStreaming}/>
  {:else}
  {#if page==='home'&&!text&&sorted.length}
   <section class="featured" aria-label="Featured playlists">
    {#each shown as mix,i (mix.id)}
     <article class={['hero',{lead:!i}]}>
      {#if !i&&mix.cover}<span class="wash" aria-hidden="true"><img src={mix.cover} alt=""/></span>{/if}
      <span class="cover">{#if mix.cover}<img src={mix.cover} alt=""/>{:else}<ListMusic size={i?28:56}/>{/if}</span>
      <div class="words">
       <svelte:element this={i?'h2':'h1'}><button class="cut" onclick={()=>go(String(mix.id))}>{mix.name}</button></svelte:element>
       {@render facts(mix.size,mix.seconds)}
       {#if !i}
        <div class="actions"><button class="primary" onclick={()=>startMix(mix)}>{#if isPlaying(mix)}<Pause size={18} fill="currentColor"/>Pause{:else}<Play size={18} fill="currentColor"/>Play{/if}</button>
         <button class="round" title="Shuffle playlist" onclick={()=>startMix(mix,true)}><Shuffle size={18}/></button>
        </div>
       {/if}
      </div>
      {#if i}<div class="actions"><button class="round" title={(isPlaying(mix)?'Pause ':'Play ')+mix.name} onclick={()=>startMix(mix)}>{#if isPlaying(mix)}<Pause size={18} fill="currentColor"/>{:else}<Play size={18} fill="currentColor"/>{/if}</button></div>{/if}
     </article>
    {/each}
    {#if sorted.length>3}<div class="arrows"><button class="icon" title="Previous playlist" onclick={()=>move(-1)}><ChevronLeft size={20}/></button><button class="icon" title="Next playlist" onclick={()=>move(1)}><ChevronRight size={20}/></button></div>{/if}
   </section>
   <Week flush={()=>stopRecording?.flush()}/>
  {/if}
  {#if page==='home'&&!text&&ready&&desktop}<Shelves current={player.current} play={(ids,i)=>{playingMix=0;player.start(ids,i)}} menu={(e,t)=>popup('track',e,t)} flush={()=>stopRecording?.flush()} fail={error}/>{/if}
  {#if list}
   <section class="plhero">
    {#if list.cover||collage.length}<span class="wash" aria-hidden="true"><img src={list.cover||collage[0]} alt=""/></span>{/if}
    <button class="plcover" title="Change playlist picture" onclick={()=>list&&chooseIcon(list.id)}>
     {#if list.cover}<img src={list.cover} alt=""/>{:else if collage.length>3}<span class="four">{#each collage as picture,i (i)}<img src={picture} alt=""/>{/each}</span>{:else if collage.length}<img src={collage[0]} alt=""/>{:else}<Music2 size={56}/>{/if}
     <span class="choose"><Pencil size={24}/>Choose photo</span>
    </button>
    <div class="plwords"><h1 class="cut" title={list.name}>{list.name}</h1>{@render facts(count,total)}</div>
   </section>
  {/if}
  <div class={['top',{stick:page==='youtube'||headed}]}>
  {#if page==='youtube'}
   <section class={['connect',{raised:scroll>0}]} bind:offsetHeight={connectHeight}><h2>Search</h2>
    {#if desktop}
     {#if !desktop||phone.current}<div style:grid-column="1/-1" style:min-width="0"><Platforms at={where} pick={to=>pickWhere(to)}/></div>{/if}
     {#if many}<div class="group kinds" style:grid-column="1/-1" role="group" aria-label="Search for">{#each ['songs','albums','artists','playlists'] as kind (kind)}<button aria-pressed={ytKind===kind} onclick={()=>ytKind=kind as Kind}>{kind[0].toUpperCase()+kind.slice(1)}</button>{/each}</div>{/if}
    {/if}
    <form onsubmit={e=>{e.preventDefault();if(phone.current)(document.activeElement as HTMLElement).blur();youtube()}}><input aria-label={'Search '+service} placeholder={!desktop?'Search YouTube, or paste a video or playlist link':engine?`Search ${service}, or paste a YouTube, Spotify, Apple Music or Deezer link`:`Search ${service}, or paste a YouTube link`} bind:value={ytQuery} required/><button class="primary" disabled={busy}>{bringing?'Importing…':(busy?'Searching…':parseLink(ytQuery)?.list||outside(ytQuery)?'Import':'Search')}</button></form>
    {#if desktop&&where!=='youtube'&&where!=='ytmusic'}<p>Cadence plays the songs it finds from YouTube.</p>{/if}
    {#if !desktop}<p>Video links work without a key. Search and playlist imports need a <button class="accent" onclick={()=>modal('Settings')}>YouTube Data API key</button>.</p>{/if}
   </section>
  {/if}
  {#if page==='youtube'&&result.view}
   <div class="opened">
    <button class="chip" onclick={backResult}><ArrowLeft size={16}/>Results</button>
    {#if result.view.image}<img class={{person:result.view.kind==='artist'}} src={result.view.image} alt="" referrerpolicy="no-referrer"/>{/if}
    <h2>{result.view.title}</h2>
    {#if result.view.kind!=='artist'}<button class="chip" disabled={busy||!found.length} onclick={saveCollection}><Plus size={16}/>Save as playlist</button>{/if}
   </div>
  {/if}
  {#if page==='youtube'&&result.cards.length}
   {#if result.view}<h3>Albums</h3>{/if}
    <Cards cards={result.cards} kind={result.cardKind} apple={result.apple} open={card=>void openCard(card)}/>
  {/if}
  {#if searching}
    <div class={['waiting',{sleeves:ytKind!=='songs'}]} role="status" aria-label={'Searching '+service}>{#each {length:8}}<i></i>{/each}</div>
  {/if}
  <div class={['sectionhead',{gone:searching||page==='youtube'&&!found.length,plbar:headed,big:!!list,docked,raised:docked&&scroll>0}]} bind:offsetHeight={headHeight} bind:this={barhead}>
   {#if list}<button class="barplay primary" title={isPlaying(list)?'Pause':'Play playlist'} disabled={!count} onclick={headPlay}>{#if isPlaying(list)}<Pause size={18} fill="currentColor"/><span>Pause</span>{:else}<Play size={18} fill="currentColor"/><span>Play</span>{/if}</button>{/if}
   {#if list}<button class={['icon',{enabled:player.shuffle}]} title="Shuffle" aria-pressed={player.shuffle} onclick={()=>player.setShuffle()}><Shuffle size={18}/></button>{/if}
   {#if list}<button class="listicon" title="Change playlist icon" onclick={()=>list&&chooseIcon(list.id)}>{#if list.cover}<img src={list.cover} alt=""/>{:else}<ImagePlus size={18}/>{/if}</button>{/if}
   <h2 class="cut">{page==='youtube'?(result.view?'Songs':'Results'):heading}</h2><span class="count">{count}</span><span class="unit">{count===1?'song':'songs'}</span>{#if count&&total}<span class="total" title="Total time">{lasts(total)}</span>{/if}
   {#if list}<button class="icon" title="Playlist options" onclick={(e)=>{e.stopPropagation();popup('list',e)}}><Ellipsis size={18}/></button>{/if}
   {#if page==='local'&&folders.length}<button class="icon" title="Rescan folders" disabled={!!scanning} onclick={()=>scan(true)}><RefreshCcw size={18}/></button>{/if}
   {#if page!=='queue'&&page!=='youtube'}
    {#if selecting}
     <div class="filters">
      <button class="chip" onclick={()=>selectAll().catch(error)}>Select all</button>
      {#if list}<button class="chip" disabled={!chosen.size} onclick={()=>takeOut().catch(error)}>Remove from playlist</button>{/if}
      <button class="chip" disabled={!chosen.size} onclick={()=>editChosen().catch(error)}><Pencil size={16}/>Edit</button>
      <button class="chip danger" disabled={!chosen.size} onclick={()=>modal('Delete songs')}><Trash2 size={16}/>Delete {chosen.size||''}</button>
      <button class="chip" onclick={()=>select(false)}>Cancel</button>
     </div>
    {:else if reorderable}
    <div class="filters"><span class="total">Drag songs to move them</span><button class="chip" onclick={()=>arranging=0}>Done</button></div>
    {:else}
    <div class="filters">
     {#if list&&desktop}<button class="chip" disabled={!!scanning} onclick={()=>list&&addFiles(list.id)}><Upload size={16}/>Add files</button>{/if}
     <button class="chip" title="Select songs to edit or delete" disabled={!count} onclick={()=>select(true)}><ListChecks size={16}/>Select</button>
     {#if page!=='local'}<label><span>{source==='youtube'?'YouTube':source==='local'?'Local':'All sources'}</span><ChevronDown size={16}/><select aria-label="Source" bind:value={source} onchange={()=>pane.scrollTop=0}><option value="">All sources</option><option value="local">Local</option><option value="youtube">YouTube</option></select></label>{/if}
     <label class="sort"><ArrowDownWideNarrow size={16}/><span>{sort||(list?'Playlist order':page==='local'?'Oldest albums first':'Recently added')}</span><ChevronDown size={16}/><select aria-label="Sort by" bind:value={sort} onchange={()=>pane.scrollTop=0}><option value="">{list?'Playlist order':page==='local'?'Oldest albums first':'Recently added'}</option>{#each page==='local'?['Newest albums first','Recently added','Title','Artist','Duration']:['Title','Artist','Oldest albums first','Newest albums first','Duration'] as s}<option>{s}</option>{/each}</select></label>
    </div>
    {/if}
   {/if}
  </div>
  </div>
  {#snippet start()}
   {#if text||source}<button class="tonal" onclick={()=>text=source=''}>Clear filters</button>
   {:else if page==='home'||page==='local'}<button class="primary" disabled={!!scanning} onclick={()=>scan()}><FolderPlus size={18}/>Add folder</button><button class="tonal" onclick={()=>go('youtube')}>Search music</button>
   {:else if page!=='youtube'}<button class="tonal" onclick={()=>go('home')}>Browse all tracks</button>{/if}
  {/snippet}
  {#if ready&&!searching&&!(page==='youtube'&&!found.length&&(result.cards.length||result.view))}<Tracks {player} {start} arranging={reorderable} reorder={(a,b)=>void moveSong(a,b).catch(error)} {selecting} {chosen} {pick} {version} {filter} {scroll} {height} bind:count bind:total {like} {notify} play={(n)=>{playingMix=0;run(n)}} menu={(e,t)=>{e.stopPropagation();popup('track',e,t)}}/>{/if}
  {/if}
 </main>
</div>
<Transport {player} {like} {toggle} showEqualizer={()=>equalizing=true} queue={page==='queue'} showQueue={()=>page==='queue'&&cursor?back(-1):go('queue')}/>
<Tabs tabs={[...navigation,{id:'lists',label:'Playlists',tab:'Playlists',icon:ListMusic}]} at={navOpen||list?navigation.length:navigation.findIndex(item=>item.id===page)} choose={section}/>
{#if menu}<ContextMenu head={menuHead()} quick={quick()} items={entries()} x={mx} y={my} close={()=>menu=''}/>{/if}
{#if news}<WhatsNew close={()=>{news=false;setting('whatsnew','1.2').catch(error)}}/>{/if}
{#if equalizing}<Equalizer file={player.file} transcoding={player.transcoding} fail={error} close={()=>equalizing=false}/>{/if}
{#if custom}<Customize track={custom} keep={async t=>custom=await keep(t)} fail={error} done={changed=>void edited(changed).catch(error)}/>{/if}
{#if editing}<EditDetails tracks={editing} fail={error} done={changed=>void edited(changed).catch(error)}/>{/if}
<input type="file" accept="image/*" hidden bind:this={picker} onchange={upload}/>
{#if cropping}<Cropper file={cropping} fail={error} done={cover=>{cropping=undefined;if(cover)void setIcon(iconFor,cover).catch(error)}}/>{/if}
<dialog bind:this={dialog} aria-label={mode}>
 <form onsubmit={(e)=>{e.preventDefault();save().catch(error)}}>
  <h2>{mode}<button class="icon" title="Close" type="button" onclick={()=>dialog.close()}><X size={20}/></button></h2>
  {#if mode==='Settings'}
   <label>YouTube Data API v3 key<input type="password" autocomplete="off" bind:value={draft} placeholder="Optional"/></label>
   <p>Cadence searches without a key and uses this one only if that fails. It is stored on this device. Official embeds may show ads.</p>
   <LastFm/>
   {#if discord.ready}<Discord/>{/if}
   {#if desktop&&!android}<label class="switch"><span><strong>Auto updater</strong><small>Installs new releases from GitHub and restarts Cadence while no music is playing.</small></span><input type="checkbox" role="switch" checked={updates.auto} onchange={e=>void setAutoUpdate(e.currentTarget.checked).catch(error)}/></label>{/if}
   <Tidy downloaded={downloads.items} removed={ids=>{player.drop(new Set(ids));void refresh()}}/>
   {#if folders.length}<strong>Music folders</strong>{#each folders as folder}<p class="cut" title={folder}>{folder}</p>{/each}{/if}
   <div class="pair">
    <button class="chip" type="button" onclick={()=>{dialog.close();appearance=true}}><Palette size={16}/>Appearance</button>
    {#if samples}<button class="chip" type="button" onclick={()=>mode='Remove samples'}><Trash2 size={16}/>Remove sample library</button>{/if}
   </div>
  {:else if mode==='Local folders'}
   <p>Open Cadence in the desktop app to select music folders and scan MP3, FLAC, WAV, OGG and M4A files.</p>
  {:else if mode==='Delete playlist'}<p>Delete “{subject?.name}”? Tracks will stay in your library.</p>
  {:else if mode==='Delete songs'}<p>Delete {chosen.size} {chosen.size===1?'song':'songs'} from Cadence, including from your playlists? The original files are not touched.</p>
  {:else if mode==='Remove samples'}<p>Remove all bundled recordings and empty sample playlists? Your own tracks will stay in your library.</p>
  {:else}<label>Playlist name<input bind:value={name} required maxlength="80"/></label>{/if}
  <div class="dialogbuttons"><button class="primary">{mode==='Create playlist'?'Create':mode==='Delete playlist'||mode==='Delete songs'?'Delete':mode==='Remove samples'?'Remove':mode==='Settings'||mode==='Rename playlist'?'Save':'Done'}</button></div>
 </form>
</dialog>
{#if toast}<button class="toast" aria-live="polite" in:pop={{y:16,scale:.94,ms:320}} out:pop={{y:8,ms:180}} onclick={()=>toast=''}>{toast}<X size={16}/></button>{/if}
