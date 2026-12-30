// Android only: keeps the system's media controls in step with the player, and lets their
// buttons drive it. See src-tauri/android/MediaService.kt.
import {invoke} from '@tauri-apps/api/core';
import type {Playback} from './playback.svelte';

export function nowPlaying(player:Playback){
 let last='',expected=0,at=0;
 const control=(action:string,value:number)=>{
  if(action==='play'){if(!player.playing)player.toggle()}
  else if(action==='pause'){if(player.playing)player.toggle()}
  else if(action==='next')player.next();
  else if(action==='previous')player.previous();
  else if(action==='seek')player.seek(value);
 };
 (window as unknown as {__cadenceMedia?:typeof control}).__cadenceMedia=control;
 return $effect.root(()=>{
  $effect(()=>{
   const t=player.current,playing=player.playing,position=player.position,duration=player.duration;
   if(!t){if(last){last='';void invoke('now_playing',{info:{active:false}}).catch(()=>{})}return}
   // Android counts the seconds itself, so it only needs to hear of changes and jumps.
   const key=[t.id,t.title,t.artist,t.art,playing,Math.round(duration)].join('\n');
   const due=expected+(playing?(Date.now()-at)/1000:0);
   if(key===last&&Math.abs(position-due)<2)return;
   last=key;expected=position;at=Date.now();
   const art=t.source==='local'&&t.art&&!t.art.startsWith('data:')?t.art.replace(/\.jpg$/,'-full.jpg'):t.art;
   void invoke('now_playing',{info:{active:true,title:t.title,artist:t.artist,art,playing,position,duration}}).catch(e=>console.warn('[media]',e));
  });
 });
}
