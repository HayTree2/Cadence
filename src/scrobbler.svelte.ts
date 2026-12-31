// Scrobbles to Last.fm, for people who connect their account in Settings.
import {invoke} from '@tauri-apps/api/core';
import {query,one,setting,getSetting,desktop,type Track} from './library';
import {credit,billing,artists as knownArtists} from './credit';
import type {Playback} from './playback.svelte';
import {tempo} from './sound.svelte';

type Play={artist:string,track:string,album:string,duration:number,timestamp:number};
type Account={name:string,session:string};
export const lastfm=$state<{ready:boolean,account:Account|null,token:string}>({ready:false,account:null,token:''});

export async function loadLastfm(){
 if(!desktop)return;
 lastfm.ready=await invoke<boolean>('lastfm_ready');
 lastfm.account=JSON.parse(await getSetting('lastfm')||'null');
}
export async function connect(){lastfm.token=await invoke<string>('lastfm_start')}
export async function finish(){
 const [name,session]=await invoke<[string,string]>('lastfm_finish',{token:lastfm.token});
 lastfm.account={name,session};lastfm.token='';await setting('lastfm',JSON.stringify(lastfm.account));
}
export async function disconnect(){
 lastfm.account=null;lastfm.token='';queue=[];await setting('lastfm','null');await setting('lastfm-queue','[]');
}

// Plays wait here until Last.fm has them, so nothing is lost while offline.
let queue:Play[]=[],loaded=false,sending=false;
async function flush(){
 if(sending)return;sending=true;
 try{
  if(!loaded){queue=[...JSON.parse(await getSetting('lastfm-queue')||'[]'),...queue];loaded=true}
  while(queue.length&&lastfm.account){
   const batch=queue.slice(0,50);
   await setting('lastfm-queue',JSON.stringify(queue));
   try{await invoke('lastfm_send',{session:lastfm.account.session,now:false,plays:batch})}
   catch(e){
    if(e==='retry')break;
    if(e==='session'){await disconnect();break}
    console.warn('[lastfm] refused',e); // sending the same plays again would fail the same way
   }
   queue=queue.slice(batch.length);await setting('lastfm-queue',JSON.stringify(queue));
  }
 }finally{sending=false}
}

// The names to send: your own edits first, then the artist worked out from a video title.
export async function names(t:Track){
 const edit=await one<{title:string|null,artist:string|null,album:string|null}>('SELECT title,artist,album FROM edits WHERE source=? AND locator=?',[t.source,t.locator]);
 let read={song:t.title,artist:t.artist};
 if(t.source==='youtube'){
  const files=await query<{artist:string}>("SELECT DISTINCT artist FROM tracks WHERE source!='youtube'");
  read=credit(t.title,t.artist,knownArtists(files.map(f=>f.artist),[t.artist],[t.title]));
 }
 const artist=edit?.artist??read.artist,album=edit?.album??(t.source==='youtube'?'':t.album);
 if(!artist||/^unknown artist$/i.test(artist))return;
 return {artist:billing(artist).main.join(' & '),track:edit?.title??read.song,album:/^unknown album$/i.test(album)?'':album};
}

// Watches the player once a second. A song is scrobbled once half of it, or four minutes, has
// really played; songs of 30 seconds or less never are. These are Last.fm's own rules.
export function scrobble(player:Playback){
 let key='',position=0,clock=Date.now(),seconds=0,started=0,sent=false,announced=false;
 async function tick(){
  const now=Date.now(),passed=(now-clock)/1000;clock=now;
  const t=player.current,next=t?`${t.source}:${t.locator}`:'',at=player.position,moved=at-position;position=at;
  if(next!==key||(at<3&&moved<-10)){key=next;seconds=0;sent=announced=false;return}
  if(!t||!lastfm.account||!player.playing||moved<=0||moved>(passed+1.5)*tempo())return;
  if(!seconds)started=Math.floor(now/1000);
  seconds+=Math.min(moved,(passed+.5)*tempo());
  const length=Math.round(t.duration||0),due=!sent&&(!length||length>30)&&seconds>=(length?Math.min(length/2,240):240);
  if(announced&&!due)return;
  const first=!announced;announced=true;if(due)sent=true;
  const song=await names(t);
  if(!song||!lastfm.account)return;
  const play={...song,duration:length,timestamp:started};
  if(first)invoke('lastfm_send',{session:lastfm.account.session,now:true,plays:[play]}).catch(()=>{});
  if(due){queue.push(play);await flush()}
 }
 const timer=window.setInterval(()=>void tick().catch(e=>console.warn('[lastfm]',e)),1000);
 // Anything left from last time goes out now.
 void flush().catch(()=>{});
 return ()=>clearInterval(timer);
}
