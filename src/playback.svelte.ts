import {sleep,setSleep} from './sleep.svelte';
import { invoke } from '@tauri-apps/api/core';
import { byId, db, one, setting, getSetting, desktop, engine, type Track } from './library';
import {isDownloaded} from './downloads.svelte';
import { loadAPI } from './youtube';
import {locate,others,type Offer} from './importer';
import {fromSoundcloud} from './everywhere';
import {soundcloudReady} from './streaming';
import {untrack} from 'svelte';
import {attachWebAudio,detachWebAudio,resumeWebAudio} from './webaudio';
import {effects,mixing,tempo} from './sound.svelte';

type AudioAction='load'|'pause'|'play'|'stop'|'seek'|'state'|'volume';
type Status={position:number,ended:boolean,paused:boolean,transcoding?:boolean};
type Stream={url:string,title:string,artist:string,duration:number};
const native=(action:AudioAction,value?:number,id?:number,path?:string,fade=0)=>invoke<Status>('audio',{action,id:id??null,value:value??null,path:path??null,fade});
// The sound always stays with Cadence's own player, so nothing about it changes when the video is
// opened: a muted video stream runs in step with it. Only a song that player does not have uses the
// official embed, on Windows, where its requests are filtered (native/src, src-tauri/src/adblock.rs).
const embedPlayer=!desktop||/Windows/i.test(navigator.userAgent);
// Native builds play a cached YouTube song through rodio, the same way local files
// are played. This also avoids WebView audio interruptions when Android is backgrounded.
// The WebView <audio> path below remains a fallback if native playback is unavailable.
const nativeYouTube=desktop;

// Keep only track IDs in the queue. Navigation away from the originating view
// never changes which songs are up next. Serialize native loads and stops.
export class Playback {
 current=$state<Track>();
 order=$state.raw<number[]>([]);
 index=$state(0);
 playing=$state(false);
 position=$state(0);
 duration=$state(0);
 volume=$state(.72);
 shuffle=$state(false);
 repeat=$state(0);
 own=$state(false);
 /** The file the native player is reading. */
 file=$state('');
 transcoding=$state(false);
 /** Whether YouTube's own player is what runs. */
 official=$state(false);
 videoHost!:HTMLDivElement;
 private _expanded=$state(false);
 private original:number[]=[];
 private remembered=.72;
 private loaded=false;
 private session=0;
 private revision=0;
 // Where to begin a song that was given a position before it was loaded.
 private wanted=0;
 private media?:HTMLAudioElement;
 private yt?:YT.Player;
 private vid?:HTMLVideoElement;
 private poll=0;
 private saveTimer=0;
 private stallTimer=0;
 private nativeLoaded=false;
 // Seconds the song before is to go on under this one, until this one has taken over.
 private blend=0;
 private prefetching=new Set<string>();
 private work=Promise.resolve();
 // Another upload of the song that plays in its place, when its own video may not.
 private stand?:Offer;
 private uploads?:Offer[];
 private tried=new Set<string>();
 // While YouTube turns this connection away nothing is fetched ahead: every question prolongs it.
 private refused=0;
 constructor(private notify:(message:string)=>void, private refresh:()=>void){}
 // The expanded view shows the song's video.
 // Audio normally streams straight from yt-dlp, which never serves ads. Setting this
 // mounts or removes the embed so it isn't even loaded while the dock is closed.
 get expanded(){return this._expanded}
 set expanded(value:boolean){
  if(value===this._expanded)return;
  this._expanded=value;
  if(value)this.showVideo();else this.hideVideo();
 }
 async init(first?:Track){
  // The Windows engine gets ready for the first song here. The Rust one frees its audio cache,
  // which only lives for one run of the page.
  await invoke('reset_audio_cache').catch(()=>{});
  if(engine)void soundcloudReady();
  const v=await getSetting('volume'); if(v!=null)this.volume=Number(v);
  this.repeat=Number(await getSetting('repeat')||0);this.shuffle=await getSetting('shuffle')==='true';
  this.current=first;this.duration=first?.duration||0;
 }
 private enqueue(job:()=>Promise<void>){
  const epoch=this.session;
  this.work=this.work.then(job).catch(e=>{if(this.session===epoch){this.settle();this.playing=false;this.loaded=false;this.notify(String(e))}});
  return this.work;
 }
 // The native player hears of effects by itself. A picture running beside it has to keep pace, and
 // YouTube's own player, which has no effects, hands over to Cadence's.
 retune(rate:number,changed:boolean){
  if(this.vid)this.vid.playbackRate=rate;
  if(this.media)this.pace(this.media);
  if(!this.yt)return;
  if(changed&&this.nativeLoaded&&embedPlayer){this.hideVideo();untrack(()=>this.showVideo())}
  else this.yt.setPlaybackRate?.(rate);
 }
 // The web player can change speed, with or without the pitch; reverb and semitones need the native one.
 private pace(audio:HTMLAudioElement){audio.preservesPitch=effects.tape===1;audio.defaultPlaybackRate=audio.playbackRate=tempo()}
 private rearrange(){
  const id=this.order[this.index];
  if(!this.shuffle){this.order=[...this.original];this.index=Math.max(0,this.order.indexOf(id));return}
  const bag=this.original.slice(); if(bag.length===0)return;
  bag.splice(bag.indexOf(id),1);
  for(let i=bag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]]}
  this.order=[id,...bag];this.index=0;
 }
 setShuffle(value=!this.shuffle){this.shuffle=value;this.rearrange();void setting('shuffle',String(value))}
 cycleRepeat(){this.repeat=(this.repeat+1)%3;void setting('repeat',String(this.repeat))}
 start(ids:number[],index=0,mix=this.shuffle){
  if(!ids.length)return;
  this.original=ids;this.order=ids;this.index=index;
  if(mix!==this.shuffle)this.setShuffle(mix);else if(mix)this.rearrange();
  this.select(this.index);
 }
 append(id:number,next=false){
  if(!this.order.length){if(!this.current){this.start([id]);return}this.original=this.order=[this.current.id]}
  const list=this.order.slice();const at=next?this.index+1:list.length;list.splice(at,0,id);this.order=list;
  this.original=[...this.original,id];this.notify(next?'Playing next':'Added to queue');
  if(next)void this.prefetchNext();
 }
 // Public: warm the first YouTube tracks of a list the user is only browsing (a saved
 // playlist, Liked Songs, All Tracks) so pressing Play starts from the session cache.
 warm(ids:number[]){void this.prefetchIds(ids)}
 // Resolve and download the next few YouTube entries while the current song plays, so
 // Next and auto-advance start from cache instead of waiting on yt-dlp. Each lookup
 // lands in the backend's URL cache + session audio cache; only failures retry later.
 private prefetchNext(){
  const n=this.order.length;if(!n)return;
  const wrap=this.repeat===1;const ids:number[]=[];
  for(let k=1;k<=3&&k<n;k++){
   const i=wrap?(this.index+k)%n:this.index+k;if(i>=n)break;
   const id=this.order[i];if(id!=null)ids.push(id);
  }
  void this.prefetchIds(ids);
 }
 private async prefetchIds(ids:number[]){
  let done=0;
  for(const id of ids){
   if(done>=3||!engine&&Date.now()<this.refused)break;
   const t=await byId(id).catch(()=>undefined);if(!t||t.source!=='youtube'||isDownloaded(t))continue;
   done++;
   const key=t.locator;if(this.prefetching.has(key))continue;
   this.prefetching.add(key);
   // One after another, so that a song that is clicked meanwhile does not have to share.
   try{const there=await locate(t).catch(e=>{if(engine)return false;throw e});if(engine&&(!there||Date.now()<this.refused)){if(!await invoke('download_file',{media:`youtube:${t.locator}`}).catch(()=>null))await fromSoundcloud(t)}
    else if(there){await invoke('youtube_audio',{id:t.locator,fresh:false});await invoke(engine?'youtube_cached_file':'youtube_cached_audio',{id:t.locator})}}
   catch(e){this.prefetching.delete(key);if(String(e).includes('refusing')){this.refused=Date.now()+6e5;if(engine)await fromSoundcloud(t).catch(()=>{})}}
  }
 }
 // A search result that has just been saved takes its library id everywhere it is queued.
 rekey(from:number,to:number){
  const swap=(ids:number[])=>ids.map(id=>id===from?to:id);
  this.order=swap(this.order);this.original=swap(this.original);if(this.current?.id===from)this.current.id=to;
 }
 // Puts back the song, queue and place from last time, without starting to play.
 restore(track:Track,order:number[],index:number,position:number){
  this.current=track;this.duration=track.duration;this.order=order;this.original=[...order];this.index=index;this.seek(position);
 }
 // Takes deleted songs out of the queue; stops if the one playing is among them.
 drop(gone:Set<number>){
  if(this.current&&gone.has(this.current.id)){this.reset();return}
  const before=this.order.slice(0,this.index).filter(id=>gone.has(id)).length;
  this.order=this.order.filter(id=>!gone.has(id));this.original=this.original.filter(id=>!gone.has(id));this.index-=before;
 }
 private release(blend=0){
  ++this.session;clearInterval(this.poll);this.loaded=false;this.playing=false;this.position=this.wanted=0;
  this.dropMedia();this.killVideo();this.file='';this.transcoding=false;
  const sounding=this.nativeLoaded||this.blend>0;this.nativeLoaded=false;this.blend=blend;
  if(sounding&&!blend)this.enqueue(async()=>{await native('stop')});
 }
 // The new song will not come from the native player, so nothing takes over from the old one.
 private settle(){if(!this.blend)return;this.blend=0;this.enqueue(async()=>{await native('stop')})}
 // How long to blend into the next song, once the end of this one is that near. Otherwise 0.
 private ending(){
  // No crossfade into a song the sleep timer may stop before.
  if(sleep.choice==='song'||sleep.choice==='album')return 0;
  if(!engine||!mixing.fade||!this.playing||this.yt||this.duration<10)return 0;
  if(this.repeat===0&&this.index+1>=this.order.length)return 0;
  const left=(this.duration-this.position)/tempo();
  return left<=Math.min(mixing.fade,this.duration/tempo()/3)?Math.max(.5,left):0;
 }
 private dropMedia(){
  clearTimeout(this.stallTimer);
  const audio=this.media;if(!audio)return;this.media=undefined;const url=audio.src;
  detachWebAudio(audio);
  audio.ontimeupdate=audio.onended=audio.onerror=audio.onloadedmetadata=audio.ondurationchange=audio.onplaying=null;
  audio.pause();audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);
 }
 // Tauri's asset protocol does not serve byte ranges, so an <audio> pointed straight at
 // a bundled recording cannot seek and restarts at 0:00. A blob URL is always seekable.
 private async attach(t:Track,token:number){
  const response=await fetch(t.locator);if(!response.ok)throw Error('Recording unavailable');
  const blob=await response.blob();if(token!==this.session)return;
  this.dropMedia();const audio=this.media=new Audio(URL.createObjectURL(blob));audio.volume=this.volume;
  attachWebAudio(audio);resumeWebAudio();this.pace(audio);
  audio.currentTime=this.position;
  audio.ontimeupdate=()=>{if(token===this.session){this.position=audio.currentTime;this.syncVideo()}};
  audio.onplaying=resumeWebAudio;
  audio.onended=()=>{if(token===this.session)this.finish()};
  audio.onerror=()=>{if(token===this.session){this.playing=false;this.loaded=false;this.notify('Recording unavailable')}};
  this.loaded=true;
 }
 reset(){this.release();this.current=undefined;this.order=this.original=[];this.index=0;this.duration=0}
 select(i:number,blend=0){
  const id=this.order[i];if(id==null)return;
  this.release(blend);this.index=i;const token=this.session;this.stand=this.uploads=undefined;this.tried.clear();
  this.enqueue(async()=>{
   if(token!==this.session)return;
   const t=await byId(id); if(token!==this.session)return;
   if(!t)throw Error('Track no longer in the library.');
   this.current=t;this.duration=t.duration;this.playing=true;
   if(t.duration&&this.wanted>=t.duration)this.position=this.wanted=0;
   // this.current is the reactive proxy (Svelte 5 $state); keep handing that same
   // reference around so identity checks and metadata updates hit the UI.
   if(t.source==='youtube'){const cur=this.current;void this.youtubeAudio(cur,token).catch(err=>{if(token===this.session){this.playing=false;this.loaded=false;this.notify(String(err))}});return}
   if(t.source==='sample'){
    this.settle();
    await this.attach(t,token);if(token!==this.session)return;
    resumeWebAudio();void this.media?.play().catch(e=>{if(token===this.session){this.playing=false;this.notify(String(e))}});void this.prefetchNext();return;
   }
   await native('load',this.volume,t.id,undefined,this.blend);if(token!==this.session)return;
   this.blend=0;this.nativeLoaded=true;this.loaded=true;this.file=t.locator;
   const from=this.wanted;this.wanted=0;
   if(from){await native('seek',from);if(token!==this.session)return}
   void this.prefetchNext();let pending=false;
   this.poll=window.setInterval(async()=>{
    if(pending||!this.playing)return;
    const rev=this.revision; pending=true;
    try{const s=await native('state');if(token!==this.session||rev!==this.revision)return;
     this.position=s.position;if(s.ended)this.finish();else{this.playing=!s.paused;const blend=this.ending();if(blend)this.finish(blend)}
    }catch(e){if(token===this.session){this.playing=false;this.notify(String(e))}}finally{pending=false}
   },320);
  });
 }
 // Spotify-style metadata refresh: adopt the title/artist/duration the backend learned.
 private adopt(t:Track,title:string,artist:string,duration:number){
  const d=Math.round(duration);if(!title||!d)return;
  const unnamed=t.title==='YouTube video';
  if(unnamed||Math.abs(t.duration-d)>1){
   // A song that has a name keeps it: an imported one is not called what its video is called.
   if(unnamed){t.title=title;t.artist=artist||t.artist}
   t.duration=d;
   if(t.id>0)void db.execute('UPDATE tracks SET title=?,artist=?,duration=? WHERE id=?',[t.title,t.artist,d,t.id]).then(this.refresh);
  }
 }
 // Normal YouTube playback: yt-dlp resolves and caches the audio for the native player,
 // with a plain <audio> element as fallback. No YouTube player, no ads. Stream URLs expire,
 // so one failed load is re-resolved (fresh) and resumes where it left off. If resolution
 // itself fails, fall back to the official embed so the track can still play.
 private async youtubeAudio(t:Track,token:number,fresh=false,resume=0,attempt=0):Promise<void>{
  let lost:unknown;const located=await locate(t).catch(e=>{lost=e;return false});
  if(token!==this.session)return;
  // SoundCloud often has a song that YouTube does not have, or does not give out now.
  let sought=false;const instead=()=>{sought=true;const long=t.duration;return engine?fromSoundcloud(t).then(s=>{if(s&&token===this.session&&!long)this.duration=s.duration;return s?.path??null}).catch(e=>{console.warn(`[sc] ${String(e).slice(0,140)}`);return null}):null};
  const spare=located?null:await instead();if(token!==this.session)return;
  if(!located&&!spare){
   this.settle();if(lost)throw lost;this.notify(`"${t.title}" was not found on YouTube.`);
   if(this.index+1<this.order.length)this.next();else this.playing=false;
   return;
  }
  const started=performance.now(),id=this.stand?.id??t.locator;
  if(this.stand?.duration)this.duration=this.stand.duration;
  if(desktop){
   const local=spare??await invoke<string|null>('download_file',{media:`youtube:${id}`}).catch(()=>null)??(Date.now()<this.refused?await instead():null);
   if(token!==this.session)return;
   if(local){
    try{
     const status=await native('load',this.volume,undefined,local,this.blend);if(token!==this.session)return;
     this.blend=0;this.nativeLoaded=true;this.loaded=true;this.file=local;this.transcoding=!!status.transcoding;
     resume=this.wanted||resume;this.wanted=0;
     if(resume>0)await native('seek',resume);
     if(token!==this.session)return;
     let sounded=false;
     const heard=()=>{if(sounded)return;sounded=true;console.log(`[yt] ${t.locator} offline file, native first sound ${Math.round(performance.now()-started)} ms`)};
     this.pollNative(t,token,heard);
     if(this._expanded)this.startVideo(t,token);
     void this.prefetchNext();
     return;
    }catch(e){
     if(token!==this.session)return;
     if(this.nativeLoaded){
      this.nativeLoaded=false;this.loaded=false;this.file='';this.transcoding=false;
      await native('stop').catch(()=>{});
      if(token!==this.session)return;
     }
     console.warn(`[yt] ${t.locator} offline file failed, streaming instead: ${String(e).slice(0,140)}`);
    }
   }
  }
  let info:Stream;
  try{info=await invoke<Stream>('youtube_audio',{id,fresh})}
  catch(e){
   if(token!==this.session)return;
   console.warn(`[yt] ${t.locator} resolve failed after ${Math.round(performance.now()-started)} ms: ${String(e)}`);
   // Any other answer means that YouTube does talk to this connection.
   // A song fetched ahead may have been refused meanwhile, so that alone does not mean it was looked for.
   const known=sought;
   this.refused=String(e).includes('refusing')?Date.now()+6e5:0;
   const found=known?null:await instead();if(token!==this.session)return;
   // It is on disk now, and is found there.
   if(found)return this.youtubeAudio(t,token,fresh,resume,attempt);
   this.settle();
   // Resolution failed: keep the track playable through the official embed, hidden
   // in the dock exactly like before. Opening the view later reveals it running.
   this.dropMedia();this.loaded=true;this.playing=true;
   void this.mountVideo(t,token,this.position,true).catch(err=>this.notify(String(err)));
   return;
  }
  this.refused=0;
  const resolved=performance.now();
  if(token!==this.session)return;
  if(!this.stand){this.adopt(t,info.title,info.artist,info.duration);if(t.duration>0)this.duration=t.duration}
  if(nativeYouTube){
   // Play the session's downloaded file through the native player. If the cache
   // or the player fails, fall through to the WebView <audio> path below.
   let path:string|undefined;
   try{path=await invoke<string>('youtube_cached_file',{id})}
   catch(e){
    console.warn(`[yt] ${t.locator} session cache unavailable: ${String(e).slice(0,140)}`);
    if(token!==this.session)return;
    // The page's own player has no pitch, reverb or bitrate, so SoundCloud's copy comes before it.
    const found=sought||attempt>1?null:await instead();if(token!==this.session)return;
    if(found)return this.youtubeAudio(t,token,fresh,resume,attempt+1);
   }
   if(token!==this.session)return;
   if(path){
    try{
     const status=await native('load',this.volume,undefined,path,this.blend);if(token!==this.session)return;
     this.blend=0;this.nativeLoaded=true;this.loaded=true;this.file=path;this.transcoding=!!status.transcoding;
     resume=this.wanted||resume;this.wanted=0;
     if(resume>0)await native('seek',resume);
     if(token!==this.session)return;
     const fetched=performance.now();let sounded=false;
     const heard=()=>{if(sounded)return;sounded=true;console.log(`[yt] ${t.locator} resolve ${Math.round(resolved-started)} ms, local file ${Math.round(fetched-resolved)} ms, native first sound ${Math.round(performance.now()-started)} ms`)};
     this.pollNative(t,token,heard);
     if(this._expanded)this.startVideo(t,token);
     void this.prefetchNext();
     return;
    }catch(e){
     if(token!==this.session)return;
     this.transcoding=false;this.file='';
     if(this.nativeLoaded){
      this.nativeLoaded=false;this.loaded=false;
      await native('stop').catch(()=>{});
      if(token!==this.session)return;
     }
     console.warn(`[yt] ${t.locator} native playback failed, streaming instead: ${String(e).slice(0,140)}`);
    }
   }
  }
  this.settle();
  // Preferred: the session's downloaded copy (already there for prefetched tracks),
  // played as a blob. Falls back to streaming the resolved URL if the download fails.
  let src=info.url,cached=false;
  try{
   const bytes=await invoke<ArrayBuffer>('youtube_cached_audio',{id});
   if(token!==this.session)return;
   src=URL.createObjectURL(new Blob([bytes],{type:'audio/mp4'}));cached=true;
  }catch(e){console.warn(`[yt] ${t.locator} session cache unavailable, streaming instead: ${String(e).slice(0,140)}`)}
  if(token!==this.session)return;
  const fetched=performance.now();
  this.dropMedia();const audio=this.media=new Audio(src);audio.volume=this.volume;
  attachWebAudio(audio);resumeWebAudio();this.pace(audio);
  // yt-dlp resolved the stream; now watch whether the audio element actually starts.
  // Logged so a slow resolver can be told apart from a stalled media pipeline.
  let sounded=false;
  const heard=()=>{clearTimeout(this.stallTimer);if(sounded)return;sounded=true;console.log(`[yt] ${t.locator} resolve ${Math.round(resolved-started)} ms, ${cached?'local copy':'stream'} ${Math.round(fetched-resolved)} ms, first sound ${Math.round(performance.now()-started)} ms${fresh?' (fresh URL)':''}`)};
  const ready=()=>{
   if(Number.isFinite(audio.duration)&&audio.duration>0)this.duration=audio.duration;
   if(resume>0)audio.currentTime=resume;
  };
  if(audio.readyState>=1)ready();else audio.onloadedmetadata=ready;
  audio.ondurationchange=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0)this.duration=audio.duration};
  audio.ontimeupdate=()=>{if(token===this.session){this.position=audio.currentTime;this.syncVideo();if(audio.currentTime>.05)heard()}};
  audio.onplaying=()=>{resumeWebAudio();if(token===this.session)heard()};
  audio.onended=()=>{if(token===this.session)this.finish()};
  audio.onerror=()=>{
   if(token!==this.session)return;
   console.warn(`[yt] ${t.locator} media error ${audio.error?.code}: ${audio.error?.message} (${Math.round(performance.now()-resolved)} ms after resolving)`);
   // A googlevideo URL is occasionally rejected by its edge node (403, which WebView
   // reports as a format error); a fresh resolve usually lands on a playable one.
   if(attempt<2){void this.youtubeAudio(t,token,true,this.position,attempt+1).catch(e=>{if(token===this.session){this.playing=false;this.loaded=false;this.notify(String(e))}});return}
   void this.another(t,token);
  };
  this.loaded=true;
  if(this.wanted){audio.currentTime=resume=this.wanted;this.wanted=0}
  resumeWebAudio();
  try{await audio.play()}
  catch(e){
   if(token!==this.session)return;
   // On Android WebView a tap's activation can expire while yt-dlp resolves; the track
   // stays loaded so pressing Play simply calls play() again instead of re-resolving.
   if((e as {name?:string})?.name==='NotAllowedError'){this.playing=false;this.notify('Tap play to start.');return}
   console.warn(`[yt] ${t.locator} play() rejected: ${String(e)}`);
  }
  if(token!==this.session||!this.loaded)return;
  this.watchStall(t,token,audio,fresh,attempt);
  if(this._expanded)this.startVideo(t,token);
  void this.prefetchNext();
 }
 // If a resolved stream never produces sound, say why in the log, nudge play() once,
 // and as a last resort re-resolve fresh (expired/blocked URL) instead of sitting at 0:00.
 private watchStall(t:Track,token:number,audio:HTMLAudioElement,fresh:boolean,attempt:number,second=false){
  clearTimeout(this.stallTimer);
  this.stallTimer=window.setTimeout(()=>{
   if(token!==this.session||this.media!==audio)return;
   const diag=`readyState=${audio.readyState} networkState=${audio.networkState} paused=${audio.paused} t=${audio.currentTime} err=${audio.error?.code??'-'}`;
   if(!this.playing||audio.currentTime>.05){console.warn(`[yt] ${t.locator} no sound ${second?'after retry':'yet'}: ${diag}`);return}
   console.warn(`[yt] ${t.locator} stalled at 0:00: ${diag}`);
   if(!second){if(audio.paused){resumeWebAudio();void audio.play().catch(()=>{})}this.watchStall(t,token,audio,fresh,attempt,true);return}
   if(attempt>=2){void this.another(t,token);return}
   void this.youtubeAudio(t,token,true,this.position,attempt+1).catch(e=>{if(token===this.session){this.playing=false;this.loaded=false;this.notify(String(e))}});
  },7000);
 }
 // This upload cannot be played here, so the next best one of the same song takes over.
 private async another(t:Track,token:number){
  this.tried.add(this.stand?.id??t.locator);
  if(Date.now()<this.refused){
   this.killVideo();this.playing=this.loaded=false;
   this.notify(`YouTube is refusing your connection right now, and ${engine?`SoundCloud does not have "${t.title}"`:`"${t.title}" cannot start`}. Try again in a few minutes.`);return;
  }
  const found=this.uploads??=await others(t).catch(()=>undefined);
  if(token!==this.session)return;
  this.killVideo();this.dropMedia();this.stand=found?.find(o=>!this.tried.has(o.id));
  if(this.stand){
   this.notify(`This upload of "${t.title}" is blocked. Playing another one.`);
   void this.youtubeAudio(t,token).catch(e=>{if(token===this.session){this.playing=this.loaded=false;this.notify(String(e))}});return;
  }
  this.playing=this.loaded=false;this.notify(`"${t.title}" could not be played. ${found?'YouTube blocks every upload of it here.':'Check your connection.'}`);
  if(found&&this.index+1<this.order.length)this.next();
 }
 // The embed reports an ad's duration while it runs, which never matches the track.
 private isAd(yt:YT.Player,t:Track){
  const {duration}=this.stand??t;
  try{const d=yt.getDuration();return !!(duration>2&&d>0&&Math.abs(d-duration)>2)}catch{return false}
 }
 // Position of the embedded video, or null when it is showing an ad (so the audio
 // position is kept instead of jumping to the ad's clock).
 private captureVideo(){
  const yt=this.yt,t=this.current;if(!yt||!t)return null;
  try{if(this.isAd(yt,t))return null;const p=yt.getCurrentTime();return Number.isFinite(p)?p:null}catch{return null}
 }
 private dropVid(){
  const el=this.vid;this.vid=undefined;if(!el)return;
  el.onloadedmetadata=el.onseeked=el.onerror=null;el.pause();el.removeAttribute('src');try{el.load()}catch{}
  el.remove();
 }
 private killVideo(){
  clearInterval(this.poll);const yt=this.yt;this.yt=undefined;this.official=false;
  if(yt){try{yt.destroy()}catch{}}
  this.dropVid();
  this.videoHost?.replaceChildren();
 }
 // Tracks the native player's progress (local files and cached YouTube songs) and
 // mirrors it onto the synced video element when the video view is open.
 private pollNative(t:Track,token:number,onSound?:()=>void){
  clearInterval(this.poll);let pending=false;
  this.poll=window.setInterval(async()=>{
   if(pending)return;
   const rev=this.revision;pending=true;
   try{const s=await native('state');if(token!==this.session||rev!==this.revision)return;
    this.position=s.position;this.syncVideo();if(s.position>.05)onSound?.();
    if(s.ended)this.finish();else{this.playing=!s.paused;const blend=this.ending();if(blend)this.finish(blend)}
   }catch(e){if(token===this.session){this.playing=false;this.notify(String(e))}}finally{pending=false}
  },320);
 }
 // Keeps the muted picture in step with whatever is playing: the
 // <audio> element when there is one, otherwise the native player's position.
 private syncVideo(){
  const el=this.vid;if(!el)return;
  const a=this.media;
  const t=a?a.currentTime:this.position, paused=a?a.paused:!this.playing;
  // Pausing during a jump can make the browser forget the jump. Some pictures end before their sound
  // does; the last frame stays then.
  if(el.readyState<1||el.seeking||t>el.duration-.5)return;
  // Loading takes a moment, so a jump goes a second ahead, where the picture waits for the sound.
  // Smaller gaps close by themselves at a slightly different speed.
  const gap=t-el.currentTime,lead=paused?0:tempo(),jump=Math.abs(gap)>lead+.4,hold=paused||jump||gap<-.16;
  if(!hold&&el.paused)void el.play().catch(()=>{});
  else if(hold&&!el.paused)el.pause();
  if(jump){try{el.currentTime=t+lead}catch{}}else if(!hold)el.playbackRate=tempo()*(1+gap);
 }
 // Shows the song's video: a picture in step with the audio, or the official player if there is no audio.
 private startVideo(t:Track,token:number){
  if(this.yt||this.vid)return;
  if(embedPlayer&&!this.nativeLoaded)void this.mountVideo(t,token,this.position).catch(e=>this.notify(String(e)));
  else void this.mountSync(t,token).catch(e=>this.notify(String(e)));
 }
 private async mountSync(t:Track,token:number,fresh=false){
  // Its picture would be refused as well.
  if(Date.now()<this.refused)return;
  let info:Stream;
  try{info=await invoke<Stream>('youtube_video',{id:this.stand?.id??t.locator,fresh})}
  catch(e){
   if(token!==this.session||!this._expanded||this.current!==t||this.yt||this.vid)return;
   // The official player would be refused as well, and the sound with it.
   if(String(e).includes('refusing')){this.refused=Date.now()+6e5;this.notify('YouTube is refusing your connection right now, so there is no video. The song plays on.');return}
   // No separate picture: show the official embed instead (may carry its ads).
   this.media?.pause();
   void this.mountVideo(t,token,this.position).catch(err=>this.notify(String(err)));
   return;
  }
  if(token!==this.session||!this._expanded||this.current!==t||!this.videoHost||this.yt||this.vid)return;
  this.videoHost.replaceChildren();
  const el=document.createElement('video');el.muted=true;el.playsInline=true;el.preload='auto';el.src=info.url;el.className='syncvideo';el.defaultPlaybackRate=el.playbackRate=tempo();
  el.onloadedmetadata=el.onseeked=()=>this.syncVideo();
  el.onloadeddata=()=>el.classList.add('seen');
  el.onerror=()=>{
   if(token!==this.session||this.vid!==el)return;
   this.dropVid();
   if(!fresh){void this.mountSync(t,token,true).catch(e=>this.notify(String(e)));return}
   this.media?.pause();
   void this.mountVideo(t,token,this.position).catch(e=>this.notify(String(e)));
  };
  this.vid=el;this.videoHost.append(el);
 }
 // Called when the expanded view opens.
 private showVideo(){
  const t=this.current;if(!t||t.source!=='youtube'||!this.loaded||this.yt||this.vid)return;
  this.startVideo(t,this.session);
 }
 // Called when the expanded view closes. The synced picture is simply dropped (the audio
 // never stopped); the embed is torn down and the audio stream resumes where it was. After
 // an ad the embed's clock is the ad's, so the audio stays where it was pre-expand.
 private hideVideo(){
  if(this.vid){this.dropVid();return}
  if(!this.yt)return;
  const t=this.current,a=this.media,pos=this.captureVideo();
  // Without any audio stream the embed is the only source of sound, so it keeps
  // playing hidden rather than being torn down.
  if(!a&&!this.nativeLoaded)return;
  this.killVideo();
  if(!t||t.source!=='youtube')return;
  const s=Math.max(0,Math.min(this.duration||t.duration||0,pos??this.position));
  this.position=s;
  if(a){a.currentTime=s;if(this.playing){resumeWebAudio();void a.play().catch(e=>{this.playing=false;this.notify(String(e))})}else a.pause();return}
  // Native audio was paused while the embed ran: seek back to where the
  // embed left off and carry on with the ad-free player.
  this.enqueue(async()=>{await native('seek',s);if(this.playing)await native('play');else await native('pause')});
  this.pollNative(t,this.session);
 }
 // YouTube's own controls (so an ad can be skipped) need a fresh embed; the clean
 // cropped view plays without them.
 setOwn(value:boolean){
  if(value===this.own)return;this.own=value;if(!this.yt)return;
  const t=this.current,pos=this.captureVideo();if(!t)return;
  const token=this.session;this.killVideo();
  void this.mountVideo(t,token,pos??this.position).catch(e=>this.notify(String(e)));
 }
 private async mountVideo(t:Track,token:number,start:number,hidden=false){
  await loadAPI();
  if(token!==this.session||(!this._expanded&&!hidden)||this.current!==t||this.yt||!this.videoHost)return;
  const wasPlaying=this.playing,own=this.own;
  this.media?.pause();
  // The ad-free song runs in the native player; hold it while the embed
  // (video + maybe ads) plays, and pick it up again when the view is closed.
  this.revision++;
  if(this.nativeLoaded)this.enqueue(async()=>{await native('pause')});
  this.videoHost.replaceChildren();const slot=document.createElement('div');this.videoHost.append(slot);
  let player:YT.Player,begun=!wasPlaying;const live=()=>this.yt===player&&token===this.session;
  player=new YT.Player(slot,{width:'100%',height:'100%',videoId:this.stand?.id??t.locator,playerVars:{origin:location.origin,playsinline:1,autoplay:1,controls:own?1:0,disablekb:own?0:1,fs:0,iv_load_policy:3,rel:0,start:Math.floor(start)},events:{
   onReady:({target})=>{
    if(!live())return;
    this.loaded=true;target.setVolume(this.volume*100);
    if(start>.5)target.seekTo(start,true);
    if(wasPlaying)target.playVideo();else target.pauseVideo();
    clearInterval(this.poll);
    this.poll=window.setInterval(()=>{if(!live())return;
     if(this.isAd(target,t))return;
     this.position=target.getCurrentTime()||0;this.duration=target.getDuration()||t.duration;
    },400);
   },
   onStateChange:({target,data})=>{
    if(!live())return;
    // An ad finishing is not the song finishing.
    if(data===YT.PlayerState.ENDED){if(!this.isAd(target,t))this.finish();return}
    this.playing=data===YT.PlayerState.PLAYING||data===YT.PlayerState.BUFFERING;
    if(data===YT.PlayerState.PLAYING||data===YT.PlayerState.PAUSED)begun=true;
    if(data===YT.PlayerState.PLAYING)(target as unknown as {unloadModule?:(name:string)=>void}).unloadModule?.('captions');
    if(data===YT.PlayerState.PLAYING&&!this.stand&&!this.isAd(target,t)){
     const meta=target.getVideoData();if(meta?.title)this.adopt(t,meta.title,meta.author||t.artist,target.getDuration());
    }
   },onAutoplayBlocked:()=>{if(live()){begun=true;this.playing=false;this.notify('Click the video to start it.')}},
   onError:({data})=>{if(!live())return;begun=true;console.warn(`[yt] ${this.stand?.id??t.locator} embed refused (${data})`);void this.another(t,token)}
  }});
  this.yt=player;this.official=true;
  window.setTimeout(()=>{if(!begun&&live())void this.another(t,token)},12000);
 }
 private finish(blend=0){
  if(sleep.choice==='song'){setSleep(null);this.rest();return}
  if(sleep.choice==='album'){void this.afterAlbum();return}
  this.onward(blend);
 }
 private onward(blend=0){
  if(this.repeat===2)this.select(this.index,blend);
  else if(this.index+1<this.order.length||this.repeat===1)this.next(blend);
  else this.rest();
 }
 private rest(){this.playing=false;this.loaded=false;this.position=0;clearInterval(this.poll)}
 // Carries on while the next song is from the same album.
 private async afterAlbum(){
  const token=this.session,album=this.current?.album,id=this.repeat===2?undefined:this.order[this.index+1];
  const next=id===undefined?undefined:await one<{album:string}>('SELECT album FROM tracks WHERE id=?',[id]);
  if(token!==this.session)return;
  if(album&&next?.album===album)this.onward();else{setSleep(null);this.rest()}
 }
 next(blend=0){if(this.order.length)this.select((this.index+1)%this.order.length,blend)}
 previous(){if(this.position>3)this.seek(0);else if(this.order.length)this.select((this.index+this.order.length-1)%this.order.length)}
 toggle(){
  if(!this.loaded){
   const at=this.wanted;
   if(this.order.length)this.select(this.index);else if(this.current)this.start([this.current.id]);
   this.position=this.wanted=at;return;
  }
  this.playing=!this.playing;const play=this.playing;this.revision++;
  if(this.yt){if(play)this.yt.playVideo();else this.yt.pauseVideo()}
  else if(this.media){
   if(play){resumeWebAudio();void this.media.play().catch(e=>{this.playing=false;this.notify(String(e))})}else this.media.pause();
   if(this.vid){if(play)void this.vid.play().catch(()=>{});else this.vid.pause()}
  }
  else{
   this.enqueue(async()=>{await native(play?'play':'pause')});
   if(this.vid){if(play)void this.vid.play().catch(()=>{});else this.vid.pause()}
  }
 }
 // Relative seek, read from the engine itself where it can be read synchronously.
 skip(delta:number){
  const t=this.current,yt=this.yt&&t&&!this.isAd(this.yt,t)?this.yt:undefined;
  const live=!this.loaded?undefined:yt?yt.getCurrentTime():this.media?.currentTime;
  this.seek((live??this.position)+delta);
 }
 seek(seconds:number){
  const t=this.current;if(!t)return;
  const s=Math.min(this.duration,Math.max(0,seconds)); this.position=s;
  // Not loaded yet: remember the place, and the song begins there.
  if(!this.loaded&&t.source!=='sample'){this.wanted=s;return}
  this.revision++;resumeWebAudio();
  if(!this.loaded&&t){const token=this.session;this.enqueue(async()=>{if(token!==this.session)return;if(!this.loaded)await this.attach(t,token);else if(this.media)this.media.currentTime=this.position});return}
  if(this.yt)this.yt.seekTo(s,true);
  else if(this.media){this.media.currentTime=s;this.syncVideo()}
  else{this.enqueue(async()=>{await native('seek',s)});this.syncVideo()}
 }
 setVolume(v:number){
  this.volume=v;
  if(this.media)this.media.volume=v;
  if(this.yt)try{this.yt.setVolume(v*100)}catch{}
  if(this.nativeLoaded)this.enqueue(async()=>{await native('volume',v)});
  clearTimeout(this.saveTimer);this.saveTimer=window.setTimeout(()=>void setting('volume',String(v)),200);
 }
 mute(){if(this.volume>0){this.remembered=this.volume;this.setVolume(0)}else this.setVolume(this.remembered)}
}
